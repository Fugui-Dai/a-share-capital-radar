import fs from 'fs';
import path from 'path';
import { isEtfTsCode, type LiveQuoteSnapshot } from './live-quotes';
import {
  calcTradeRMultiple,
  evaluatePreTradeGate,
} from './quant-guardrails';
import { appendTradeAuditLog } from './trade-audit-log';
import {
  createDefaultRiskControls,
  createDefaultStrategySleeves,
  getSellableShares,
  type AccountabilityPostMortem,
  type OmsOrder,
  type OmsOrderType,
  type PaperAccountState,
  type PaperAccountSummary,
  type PaperAssetType,
  type PaperDecisionLog,
  type PaperEquityPoint,
  type PaperTradeFill,
  type PortfolioRiskControls,
  type PostMortemVerdict,
  type StrategySleeveConfig,
  type StrategySleeveId,
  type TradeFactorSnapshot,
} from './paper-types';

export * from './paper-types';

const DATA_DIR = path.join(process.cwd(), 'data');
const PAPER_FILE = path.join(DATA_DIR, 'paper-account.json');
const PAPER_BAK_FILE = path.join(DATA_DIR, 'paper-account.bak.json');

const globalLockKey = '__paperAccountWriteQueue__' as const;

export function withPaperAccountLock<T>(task: () => Promise<T>): Promise<T> {
  const g = globalThis as unknown as Record<string, Promise<unknown> | undefined>;
  const prev = g[globalLockKey] ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => task());
  g[globalLockKey] = next;
  return next;
}

export function getShanghaiDateStr(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function createDefaultPaperAccount(initialCapital = 1_000_000): PaperAccountState {
  const nowIso = new Date().toISOString();
  const today = getShanghaiDateStr();
  return {
    version: 2,
    initialCapital,
    cash: initialCapital,
    peakAssets: initialCapital,
    autoPilotEnabled: true,
    riskProfile: 'balanced',
    lastAutopilotAt: null,
    positions: [],
    pendingOrders: [],
    orderHistory: [],
    trades: [],
    decisionLogs: [
      {
        id: `log-init-${Date.now()}`,
        time: nowIso,
        tag: 'MACRO',
        title: '华尔街 AI 操盘手已接管待命（4大策略簇 · 混合凯利 · OMS风控）',
        detail: `初始本金 ¥${initialCapital.toLocaleString('zh-CN')} 已落盘；AI 4 大策略簇协同人工限价/条件单执行全市场交易，并对每笔成交计算滑点与 MAE/MFE 归因。`,
        tone: 'indigo',
      },
    ],
    equityCurve: [
      {
        date: today,
        time: nowIso,
        totalAssets: initialCapital,
        cash: initialCapital,
        marketValue: 0,
        returnPct: 0,
      },
    ],
    strategySleeves: createDefaultStrategySleeves(),
    riskControls: createDefaultRiskControls(35),
    accountabilityScore: 100,
    consecutiveLosses: 0,
    consecutiveWins: 0,
    kellyMultiplier: 1.0,
    postMortems: [],
    updatedAt: nowIso,
  };
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function mergeStrategySleeves(
  raw?: Partial<Record<StrategySleeveId, StrategySleeveConfig>> | null
): Record<StrategySleeveId, StrategySleeveConfig> {
  const defaults = createDefaultStrategySleeves();
  if (!raw || typeof raw !== 'object') return defaults;
  return {
    trend_cta: { ...defaults.trend_cta, ...(raw.trend_cta ?? {}) },
    breakout_momentum: { ...defaults.breakout_momentum, ...(raw.breakout_momentum ?? {}) },
    mean_reversion: { ...defaults.mean_reversion, ...(raw.mean_reversion ?? {}) },
    stealth_event: { ...defaults.stealth_event, ...(raw.stealth_event ?? {}) },
    manual: { ...defaults.manual, ...(raw.manual ?? {}) },
  };
}

function mergeRiskControls(
  raw?: Partial<PortfolioRiskControls> | null,
  defaultSingleMax = 35
): PortfolioRiskControls {
  const d = createDefaultRiskControls(defaultSingleMax);
  if (!raw || typeof raw !== 'object') return d;
  return {
    maxDrawdownKillPct:
      typeof raw.maxDrawdownKillPct === 'number' && raw.maxDrawdownKillPct > 0
        ? raw.maxDrawdownKillPct
        : d.maxDrawdownKillPct,
    volTargetPct:
      typeof raw.volTargetPct === 'number' && raw.volTargetPct > 0
        ? raw.volTargetPct
        : d.volTargetPct,
    maxSingleWeightPct:
      typeof raw.maxSingleWeightPct === 'number' && raw.maxSingleWeightPct > 0
        ? raw.maxSingleWeightPct
        : d.maxSingleWeightPct,
    killSwitchActive: Boolean(raw.killSwitchActive),
    killSwitchReason: raw.killSwitchReason ?? null,
  };
}

function normalizeParsedAccount(parsed: Partial<PaperAccountState>): PaperAccountState | null {
  if (!parsed || typeof parsed.cash !== 'number' || !Number.isFinite(parsed.cash)) {
    return null;
  }
  const initialCap = parsed.initialCapital ?? 1_000_000;
  return {
    version: Math.max(2, parsed.version ?? 1),
    initialCapital: initialCap,
    cash: parsed.cash,
    peakAssets:
      typeof parsed.peakAssets === 'number' && parsed.peakAssets > 0
        ? parsed.peakAssets
        : initialCap,
    autoPilotEnabled: Boolean(parsed.autoPilotEnabled),
    riskProfile: parsed.riskProfile ?? 'balanced',
    lastAutopilotAt: parsed.lastAutopilotAt ?? null,
    positions: Array.isArray(parsed.positions) ? parsed.positions : [],
    pendingOrders: Array.isArray(parsed.pendingOrders) ? parsed.pendingOrders : [],
    orderHistory: Array.isArray(parsed.orderHistory) ? parsed.orderHistory : [],
    trades: Array.isArray(parsed.trades) ? parsed.trades : [],
    decisionLogs: Array.isArray(parsed.decisionLogs) ? parsed.decisionLogs : [],
    equityCurve: Array.isArray(parsed.equityCurve) ? parsed.equityCurve : [],
    strategySleeves: mergeStrategySleeves(parsed.strategySleeves),
    riskControls: mergeRiskControls(parsed.riskControls, 35),
    accountabilityScore:
      typeof parsed.accountabilityScore === 'number' ? parsed.accountabilityScore : 100,
    consecutiveLosses:
      typeof parsed.consecutiveLosses === 'number' ? parsed.consecutiveLosses : 0,
    consecutiveWins:
      typeof parsed.consecutiveWins === 'number' ? parsed.consecutiveWins : 0,
    kellyMultiplier:
      typeof parsed.kellyMultiplier === 'number' ? parsed.kellyMultiplier : 1.0,
    postMortems: Array.isArray(parsed.postMortems) ? parsed.postMortems : [],
    archivedRealizedPnl:
      typeof parsed.archivedRealizedPnl === 'number' && Number.isFinite(parsed.archivedRealizedPnl)
        ? parsed.archivedRealizedPnl
        : 0,
    archivedWinTrades:
      typeof parsed.archivedWinTrades === 'number' && Number.isFinite(parsed.archivedWinTrades)
        ? parsed.archivedWinTrades
        : 0,
    archivedClosedTrades:
      typeof parsed.archivedClosedTrades === 'number' && Number.isFinite(parsed.archivedClosedTrades)
        ? parsed.archivedClosedTrades
        : 0,
    updatedAt: parsed.updatedAt ?? new Date().toISOString(),
  };
}

function tryReadJsonFile(filePath: string): PaperAccountState | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as Partial<PaperAccountState>;
    return normalizeParsedAccount(parsed);
  } catch {
    return null;
  }
}

export function readPaperAccount(): PaperAccountState {
  ensureDataDir();
  const primary = tryReadJsonFile(PAPER_FILE);
  if (primary) return primary;

  // Recover from backup if primary was corrupted or transiently interrupted
  const backup = tryReadJsonFile(PAPER_BAK_FILE);
  if (backup) {
    try {
      fs.copyFileSync(PAPER_BAK_FILE, PAPER_FILE);
    } catch {
      // ignore restore copy error
    }
    return backup;
  }

  if (!fs.existsSync(PAPER_FILE)) {
    const fresh = createDefaultPaperAccount(1_000_000);
    writePaperAccount(fresh);
    return fresh;
  }

  return createDefaultPaperAccount(1_000_000);
}

function foldOverflowTrades(state: PaperAccountState): {
  trades: PaperTradeFill[];
  archivedRealizedPnl: number;
  archivedWinTrades: number;
  archivedClosedTrades: number;
} {
  let archivedRealizedPnl = state.archivedRealizedPnl ?? 0;
  let archivedWinTrades = state.archivedWinTrades ?? 0;
  let archivedClosedTrades = state.archivedClosedTrades ?? 0;
  if (state.trades.length > 120) {
    for (const old of state.trades.slice(120)) {
      if (old.side === 'SELL' && typeof old.realizedPnl === 'number') {
        archivedRealizedPnl += old.realizedPnl;
        archivedClosedTrades += 1;
        if (old.realizedPnl > 0) archivedWinTrades += 1;
      }
    }
  }
  return {
    trades: state.trades.slice(0, 120),
    archivedRealizedPnl: Number(archivedRealizedPnl.toFixed(2)),
    archivedWinTrades,
    archivedClosedTrades,
  };
}

export function writePaperAccount(state: PaperAccountState): PaperAccountState {
  ensureDataDir();
  const folded = foldOverflowTrades(state);
  const next: PaperAccountState = {
    version: Math.max(2, state.version ?? 1),
    initialCapital: state.initialCapital ?? 1_000_000,
    cash: Number(state.cash.toFixed(2)),
    peakAssets: state.peakAssets ?? state.initialCapital ?? 1_000_000,
    autoPilotEnabled: Boolean(state.autoPilotEnabled),
    riskProfile: state.riskProfile ?? 'balanced',
    lastAutopilotAt: state.lastAutopilotAt ?? null,
    positions: Array.isArray(state.positions) ? state.positions : [],
    pendingOrders: (state.pendingOrders ?? []).slice(0, 60),
    orderHistory: (state.orderHistory ?? []).slice(0, 120),
    trades: folded.trades,
    decisionLogs: state.decisionLogs.slice(0, 80),
    equityCurve: state.equityCurve.slice(-90),
    strategySleeves: mergeStrategySleeves(state.strategySleeves),
    riskControls: mergeRiskControls(state.riskControls, 35),
    accountabilityScore: state.accountabilityScore ?? 100,
    consecutiveLosses: state.consecutiveLosses ?? 0,
    consecutiveWins: state.consecutiveWins ?? 0,
    kellyMultiplier: state.kellyMultiplier ?? 1.0,
    postMortems: (state.postMortems ?? []).slice(0, 40),
    archivedRealizedPnl: folded.archivedRealizedPnl,
    archivedWinTrades: folded.archivedWinTrades,
    archivedClosedTrades: folded.archivedClosedTrades,
    updatedAt: new Date().toISOString(),
  };
  const payload = JSON.stringify(next, null, 2);

  if (fs.existsSync(PAPER_FILE)) {
    try {
      fs.copyFileSync(PAPER_FILE, PAPER_BAK_FILE);
    } catch {
      // non-fatal backup failure
    }
  }

  const tmpFile = `${PAPER_FILE}.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 6)}.tmp`;
  fs.writeFileSync(tmpFile, payload, 'utf-8');
  try {
    fs.renameSync(tmpFile, PAPER_FILE);
  } catch {
    fs.copyFileSync(tmpFile, PAPER_FILE);
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
  return next;
}

export function getLimitPct(code: string, name: string, assetType: PaperAssetType): number {
  if (assetType === 'etf') {
    if (
      code.startsWith('588') ||
      name.includes('科创') ||
      name.includes('创业') ||
      name.includes('双创')
    ) {
      return 20;
    }
    return 10;
  }
  if (code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) {
    return 30;
  }
  if (code.startsWith('300') || code.startsWith('301') || code.startsWith('688') || code.startsWith('689')) {
    return 20;
  }
  if (name.includes('ST')) return 5;
  return 10;
}

export function calcOrderFees(
  side: 'BUY' | 'SELL',
  assetType: PaperAssetType,
  amount: number
): { fee: number; stampDuty: number; totalCost: number } {
  const commission = Math.max(5, Number((amount * 0.00025).toFixed(2)));
  const transferFee =
    assetType === 'stock' ? Number((amount * 0.00001).toFixed(2)) : 0;
  const stampDuty =
    side === 'SELL' && assetType === 'stock'
      ? Number((amount * 0.0005).toFixed(2))
      : 0;
  const fee = Number((commission + transferFee).toFixed(2));
  return {
    fee,
    stampDuty,
    totalCost: Number((fee + stampDuty).toFixed(2)),
  };
}

export function appendDecisionLog(
  account: PaperAccountState,
  entry: Omit<PaperDecisionLog, 'id' | 'time'>
): PaperAccountState {
  const nowIso = new Date().toISOString();
  // Anti-spam deduplication for repeated HOLD / SCAN / MACRO cards with identical title
  if (entry.tag === 'HOLD' || entry.tag === 'SCAN' || entry.tag === 'MACRO') {
    const matchIdx = account.decisionLogs
      .slice(0, 4)
      .findIndex((l) => l.tag === entry.tag && l.title === entry.title);
    if (matchIdx >= 0) {
      const nextLogs = [...account.decisionLogs];
      nextLogs[matchIdx] = {
        ...nextLogs[matchIdx],
        time: nowIso,
        detail: entry.detail,
        tone: entry.tone,
      };
      return {
        ...account,
        decisionLogs: nextLogs,
      };
    }
  }

  const log: PaperDecisionLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: nowIso,
    ...entry,
  };
  return {
    ...account,
    decisionLogs: [log, ...account.decisionLogs].slice(0, 80),
  };
}

export function repricePaperAccount(
  account: PaperAccountState,
  quotesMap: Map<string, LiveQuoteSnapshot>
): PaperAccountSummary {
  const today = getShanghaiDateStr();
  let marketValue = 0;
  let unrealizedPnl = 0;

  const updatedPositions = account.positions.map((pos) => {
    const q = quotesMap.get(pos.tsCode);
    const lastPrice = q && q.price > 0 ? q.price : pos.lastPrice;
    const changePct = q ? q.changePct : pos.changePct;
    const name = q?.name || pos.name;
    const peakPrice = Math.max(pos.peakPrice || lastPrice, lastPrice);
    const curRetPct = pos.avgCost > 0 ? ((lastPrice - pos.avgCost) / pos.avgCost) * 100 : 0;
    const mfePct = Number(Math.max(pos.mfePct ?? 0, curRetPct, 0).toFixed(2));
    const maePct = Number(Math.min(pos.maePct ?? 0, curRetPct, 0).toFixed(2));
    const todayBoughtShares = pos.lastBuyDate === today ? pos.todayBoughtShares : 0;
    const posMv = lastPrice * pos.shares;
    const posCost = pos.avgCost * pos.shares;
    marketValue += posMv;
    unrealizedPnl += posMv - posCost;
    return {
      ...pos,
      name,
      lastPrice,
      changePct,
      peakPrice,
      mfePct,
      maePct,
      todayBoughtShares,
    };
  });

  const totalAssets = Number((account.cash + marketValue).toFixed(2));
  const peakAssets = Math.max(account.peakAssets ?? account.initialCapital, totalAssets);
  const totalPnl = Number((totalAssets - account.initialCapital).toFixed(2));
  const totalReturnPct =
    account.initialCapital > 0
      ? Number(((totalPnl / account.initialCapital) * 100).toFixed(2))
      : 0;
  const positionRatioPct =
    totalAssets > 0 ? Number(((marketValue / totalAssets) * 100).toFixed(1)) : 0;

  let realizedPnlTotal = account.archivedRealizedPnl ?? 0;
  let winTrades = account.archivedWinTrades ?? 0;
  let closedTrades = account.archivedClosedTrades ?? 0;
  for (const t of account.trades) {
    if (t.side === 'SELL' && typeof t.realizedPnl === 'number') {
      realizedPnlTotal += t.realizedPnl;
      closedTrades += 1;
      if (t.realizedPnl > 0) winTrades += 1;
    }
  }
  realizedPnlTotal = Number(realizedPnlTotal.toFixed(2));
  const winRatePct =
    closedTrades > 0 ? Number(((winTrades / closedTrades) * 100).toFixed(1)) : null;

  // Update today's point on the equity curve
  const nowIso = new Date().toISOString();
  const nextCurve = [...account.equityCurve];
  const latestPoint: PaperEquityPoint = {
    date: today,
    time: nowIso,
    totalAssets,
    cash: Number(account.cash.toFixed(2)),
    marketValue: Number(marketValue.toFixed(2)),
    returnPct: totalReturnPct,
  };
  if (nextCurve.length > 0 && nextCurve[nextCurve.length - 1].date === today) {
    nextCurve[nextCurve.length - 1] = latestPoint;
  } else {
    nextCurve.push(latestPoint);
  }

  return {
    ...account,
    peakAssets,
    todayDate: today,
    positions: updatedPositions,
    equityCurve: nextCurve.slice(-90),
    marketValue: Number(marketValue.toFixed(2)),
    totalAssets,
    totalPnl,
    totalReturnPct,
    unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
    realizedPnlTotal: Number(realizedPnlTotal.toFixed(2)),
    positionRatioPct,
    winTrades,
    closedTrades,
    winRatePct,
  };
}

export interface ExecuteOrderParams {
  account: PaperAccountState;
  actor: 'AI' | 'MANUAL';
  strategyId?: StrategySleeveId;
  orderType?: OmsOrderType;
  slippageBps?: number;
  side: 'BUY' | 'SELL';
  tsCode: string;
  name: string;
  sector?: string;
  price: number;
  changePct: number;
  requestedShares?: number;
  budgetYuan?: number;
  stopLossPct?: number;
  trailingDropPct?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  trailingCallbackPct?: number;
  reason: string;
  entrySnapshot?: TradeFactorSnapshot;
  preserveSnapshotOnAdd?: boolean;
}

export interface ExecuteOrderResult {
  ok: boolean;
  error?: string;
  account: PaperAccountState;
  fill?: PaperTradeFill;
}

export function executePaperOrder(params: ExecuteOrderParams): ExecuteOrderResult {
  const {
    account,
    actor,
    strategyId = actor === 'MANUAL' ? 'manual' : 'trend_cta',
    orderType = 'MARKET',
    slippageBps = orderType === 'LIMIT' ? 0 : 2,
    side,
    tsCode,
    name,
    sector = '--',
    price: rawPrice,
    changePct,
    requestedShares,
    budgetYuan,
    stopLossPct = 6,
    trailingDropPct = 3.5,
    stopLossPrice,
    takeProfitPrice,
    trailingCallbackPct,
    reason,
    entrySnapshot,
    preserveSnapshotOnAdd = false,
  } = params;

  if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
    return { ok: false, error: `${name}(${tsCode}) 暂无有效成交价`, account };
  }

  const code = tsCode.split('.')[0] ?? tsCode;
  const assetType: PaperAssetType = isEtfTsCode(tsCode) ? 'etf' : 'stock';
  const slipMult = side === 'BUY' ? 1 + slippageBps / 10_000 : 1 - slippageBps / 10_000;
  const price = Number((rawPrice * slipMult).toFixed(assetType === 'etf' ? 3 : 2));
  const limitPct = getLimitPct(code, name, assetType);
  const today = getShanghaiDateStr();
  const nowIso = new Date().toISOString();

  if (side === 'BUY') {
    if (changePct >= limitPct - 0.15) {
      return {
        ok: false,
        error: `${name}(${tsCode}) 接近涨停 (${changePct.toFixed(2)}%)，按实盘撮合规则无法买入`,
        account,
      };
    }

    let shares = 0;
    if (typeof requestedShares === 'number' && requestedShares > 0) {
      shares = Math.floor(requestedShares / 100) * 100;
    } else if (typeof budgetYuan === 'number' && budgetYuan > 0) {
      const safeBudget = Math.min(budgetYuan, account.cash * 0.996);
      shares = Math.floor(safeBudget / price / 100) * 100;
    }

    if (shares < 100) {
      return {
        ok: false,
        error: `可用资金不足购买 1 手(100股) ${name}（单手约 ¥${(price * 100).toFixed(0)}）`,
        account,
      };
    }

    let amount = Number((shares * price).toFixed(2));
    let fees = calcOrderFees('BUY', assetType, amount);
    while (shares >= 100 && amount + fees.totalCost > account.cash) {
      shares -= 100;
      amount = Number((shares * price).toFixed(2));
      fees = calcOrderFees('BUY', assetType, amount);
    }

    if (shares < 100) {
      return {
        ok: false,
        error: `扣除手续费后可用现金不足 1 手 ${name}`,
        account,
      };
    }

    const totalCashOut = Number((amount + fees.totalCost).toFixed(2));
    const totalEquityNow =
      account.cash + account.positions.reduce((s, p) => s + p.shares * p.lastPrice, 0);
    const todayRealizedNow = account.trades
      .filter((t) => t.date === today && typeof t.realizedPnl === 'number')
      .reduce((s, t) => s + (t.realizedPnl ?? 0), 0);
    const preTradeGate = evaluatePreTradeGate({
      actor,
      isRiskReducing: false,
      price,
      dataHealthy: true,
      orderNotionalRmb: amount,
      totalEquityRmb: totalEquityNow,
      todayRealizedPnlRmb: todayRealizedNow,
      stopLossPct,
      stopLossPrice,
      side: 'BUY',
      leverage: 1,
      riskControls: account.riskControls,
    });
    if (preTradeGate.verdict === 'NO_GO') {
      appendTradeAuditLog({
        event: 'ORDER_REJECTED',
        market: 'A',
        actor,
        symbol: tsCode,
        side: 'BUY',
        orderType,
        notionalRmb: amount,
        price,
        gateVerdict: 'NO_GO',
        lossAtStopRmb: preTradeGate.lossAtStopRmb,
        reason: preTradeGate.blockedReason ?? 'Pre-Trade 门控拦截',
      });
      return {
        ok: false,
        error: preTradeGate.blockedReason ?? 'Pre-Trade 门控拦截',
        account,
      };
    }

    const nextCash = Number((account.cash - totalCashOut).toFixed(2));
    const existingIdx = account.positions.findIndex((p) => p.tsCode === tsCode);
    const nextPositions = [...account.positions];

    if (existingIdx >= 0) {
      const prev = nextPositions[existingIdx];
      const totalShares = prev.shares + shares;
      const newAvgCost = Number(
        ((prev.avgCost * prev.shares + totalCashOut) / totalShares).toFixed(8)
      );
      const prevTodayBought = prev.lastBuyDate === today ? prev.todayBoughtShares : 0;
      const keepStealthTag = prev.entryReason.includes('冷门潜伏') || reason.includes('冷门潜伏');
      const nextReason =
        preserveSnapshotOnAdd && prev.entryReason
          ? prev.entryReason
          : keepStealthTag && !reason.includes('冷门潜伏')
            ? `[冷门潜伏底仓加仓] ${reason}`
            : reason;
      const nextSnapshot =
        preserveSnapshotOnAdd && prev.entrySnapshot
          ? prev.entrySnapshot
          : (entrySnapshot ?? prev.entrySnapshot);
      nextPositions[existingIdx] = {
        ...prev,
        name,
        shares: totalShares,
        todayBoughtShares: prevTodayBought + shares,
        lastBuyDate: today,
        avgCost: newAvgCost,
        lastPrice: price,
        changePct,
        peakPrice:
          price < prev.peakPrice * 0.99 ? Math.max(newAvgCost, price) : Math.max(prev.peakPrice, price),
        stopLossPct: keepStealthTag ? Math.max(prev.stopLossPct, 7.5, stopLossPct) : stopLossPct,
        trailingDropPct: keepStealthTag
          ? Math.min(prev.trailingDropPct, trailingDropPct)
          : trailingDropPct,
        stopLossPrice: stopLossPrice ?? prev.stopLossPrice,
        takeProfitPrice: takeProfitPrice ?? prev.takeProfitPrice,
        trailingCallbackPct: trailingCallbackPct ?? prev.trailingCallbackPct,
        owner: actor === 'MANUAL' ? 'MANUAL' : (prev.owner ?? 'AI'),
        strategyId: prev.strategyId ?? strategyId,
        entryReason: nextReason,
        entrySnapshot: nextSnapshot,
      };
    } else {
      const effectiveCost = Number((totalCashOut / shares).toFixed(8));
      nextPositions.push({
        tsCode,
        code,
        name,
        assetType,
        sector,
        shares,
        todayBoughtShares: shares,
        lastBuyDate: today,
        avgCost: effectiveCost,
        lastPrice: price,
        changePct,
        peakPrice: price,
        stopLossPct,
        trailingDropPct,
        stopLossPrice,
        takeProfitPrice,
        trailingCallbackPct,
        mfePct: 0,
        maePct: 0,
        owner: actor,
        strategyId,
        entryReason: reason,
        entrySnapshot,
        openedAt: nowIso,
      });
    }

    const fill: PaperTradeFill = {
      id: `fill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: nowIso,
      date: today,
      actor,
      strategyId,
      orderType,
      slippageBps,
      holdMinutes: null,
      mfePct: null,
      maePct: null,
      side: 'BUY',
      tsCode,
      name,
      assetType,
      shares,
      price,
      amount,
      fee: fees.fee,
      stampDuty: fees.stampDuty,
      realizedPnl: null,
      reason,
      entrySnapshot,
    };

    appendTradeAuditLog({
      event: 'ORDER_FILLED',
      market: 'A',
      actor,
      orderId: fill.id,
      symbol: tsCode,
      side: 'BUY',
      orderType,
      notionalRmb: amount,
      price,
      gateVerdict: 'GO',
      lossAtStopRmb: preTradeGate.lossAtStopRmb,
      reason,
    });

    const folded = foldOverflowTrades({
      ...account,
      trades: [fill, ...account.trades],
    });
    const nextAccount: PaperAccountState = {
      ...account,
      cash: nextCash,
      positions: nextPositions,
      trades: folded.trades,
      archivedRealizedPnl: folded.archivedRealizedPnl,
      archivedWinTrades: folded.archivedWinTrades,
      archivedClosedTrades: folded.archivedClosedTrades,
    };

    return { ok: true, account: nextAccount, fill };
  }

  // SELL flow
  const posIdx = account.positions.findIndex((p) => p.tsCode === tsCode);
  if (posIdx < 0) {
    return { ok: false, error: `未持有 ${name}(${tsCode})`, account };
  }
  const pos = account.positions[posIdx];
  if (changePct <= -limitPct + 0.15) {
    return {
      ok: false,
      error: `${name}(${tsCode}) 接近跌停 (${changePct.toFixed(2)}%)，按实盘规则封死无法卖出`,
      account,
    };
  }

  const sellable = getSellableShares(pos, today);
  if (sellable < 100 && pos.shares >= 100) {
    return {
      ok: false,
      error: `${name}(${tsCode}) 受 A 股 T+1 限制，今日新买 ${pos.todayBoughtShares} 股需下一交易日方可卖出`,
      account,
    };
  }

  let sharesToSell =
    typeof requestedShares === 'number' && requestedShares > 0
      ? Math.min(sellable, Math.floor(requestedShares / 100) * 100)
      : sellable;
  // Allow odd-lot full clearance if remaining sellable < 100
  if (sellable > 0 && sellable < 100) {
    sharesToSell = sellable;
  }
  if (sharesToSell <= 0) {
    return { ok: false, error: `${name}(${tsCode}) 当前无可卖份额`, account };
  }

  const amount = Number((sharesToSell * price).toFixed(2));
  const fees = calcOrderFees('SELL', assetType, amount);
  const netProceeds = Number((amount - fees.totalCost).toFixed(2));
  const costBasis = pos.avgCost * sharesToSell;
  const realizedPnl = Number((netProceeds - costBasis).toFixed(2));

  const nextPositions = [...account.positions];
  const remaining = pos.shares - sharesToSell;
  if (remaining <= 0) {
    nextPositions.splice(posIdx, 1);
  } else {
    nextPositions[posIdx] = {
      ...pos,
      shares: remaining,
      lastPrice: price,
      changePct,
    };
  }

  const openedMs = new Date(pos.openedAt).getTime();
  const holdMinutes = Number.isFinite(openedMs)
    ? Math.max(1, Math.round((Date.now() - openedMs) / 60_000))
    : null;
  const curRetPct = pos.avgCost > 0 ? ((price - pos.avgCost) / pos.avgCost) * 100 : 0;
  const finalMfe = Number(Math.max(pos.mfePct ?? 0, curRetPct, 0).toFixed(2));
  const finalMae = Number(Math.min(pos.maePct ?? 0, curRetPct, 0).toFixed(2));

  const rCalc = calcTradeRMultiple({
    realizedPnlRmb: realizedPnl,
    notionalRmb: costBasis,
    stopLossPct: pos.stopLossPct,
  });

  const fill: PaperTradeFill = {
    id: `fill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: nowIso,
    date: today,
    actor,
    strategyId: pos.strategyId ?? strategyId,
    orderType,
    slippageBps,
    holdMinutes,
    mfePct: finalMfe,
    maePct: finalMae,
    side: 'SELL',
    tsCode,
    name,
    assetType,
    shares: sharesToSell,
    price,
    amount,
    fee: fees.fee,
    stampDuty: fees.stampDuty,
    realizedPnl,
    initialRiskRmb: rCalc.initialRiskRmb,
    rMultiple: rCalc.rMultiple,
    reason,
    entrySnapshot: pos.entrySnapshot,
  };

  appendTradeAuditLog({
    event: 'ORDER_FILLED',
    market: 'A',
    actor,
    orderId: fill.id,
    symbol: tsCode,
    side: 'SELL',
    orderType,
    notionalRmb: amount,
    price,
    gateVerdict: 'GO',
    reason: `${reason}${rCalc.rMultiple != null ? ` · ${rCalc.rMultiple >= 0 ? '+' : ''}${rCalc.rMultiple}R` : ''}`,
  });

  const roePct = costBasis > 0 ? Number(((realizedPnl / costBasis) * 100).toFixed(1)) : 0;
  let nextScore = account.accountabilityScore ?? 100;
  let nextWins = account.consecutiveWins ?? 0;
  let nextLosses = account.consecutiveLosses ?? 0;
  let nextKelly = account.kellyMultiplier ?? 1.0;
  let verdict: PostMortemVerdict;
  let reflection: string;

  if (realizedPnl > 0) {
    nextWins += 1;
    nextLosses = 0;
    nextScore = Math.min(120, nextScore + (roePct >= 7 ? 5 : 3));
    nextKelly = nextWins >= 3 ? 1.15 : nextWins >= 2 ? 1.05 : Math.max(nextKelly, 0.9);
    verdict = roePct >= 7 ? 'TARGET_HIT' : 'TRAILING_WIN';
    reflection = `判断兑现，实现盈亏 +¥${Math.round(realizedPnl).toLocaleString('zh-CN')} (+${roePct}%)；当前连胜 ${nextWins} 笔，凯利权重 ${nextKelly}x。`;
  } else {
    nextLosses += 1;
    nextWins = 0;
    nextScore = Math.max(40, nextScore - (Math.abs(roePct) >= 5.5 ? 6 : 4));
    nextKelly = nextLosses >= 3 ? 0.55 : nextLosses === 2 ? 0.68 : 0.85;
    verdict = Math.abs(roePct) >= 5.5 ? 'THESIS_FAILED' : 'PROTECTED_STOP';
    reflection =
      nextLosses >= 2
        ? `连续 ${nextLosses} 笔止损 (${roePct}%)，自我问责触发：凯利权重缩减至 ${nextKelly}x，待连赢两笔重建仓位。`
        : `执行纪律止损 (${roePct}%)，控制回撤，问责微调权重至 ${nextKelly}x。`;
  }

  const pm: AccountabilityPostMortem = {
    id: `pm-A-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: nowIso,
    market: 'A',
    symbol: tsCode,
    name,
    sideLabel: '现货做多',
    leverage: 1,
    pnlRmb: realizedPnl,
    roePct,
    verdict,
    thesis: pos.entryReason,
    reflection,
  };

  const folded = foldOverflowTrades({
    ...account,
    trades: [fill, ...account.trades],
  });
  const nextAccount: PaperAccountState = {
    ...account,
    cash: Number((account.cash + netProceeds).toFixed(2)),
    positions: nextPositions,
    trades: folded.trades,
    archivedRealizedPnl: folded.archivedRealizedPnl,
    archivedWinTrades: folded.archivedWinTrades,
    archivedClosedTrades: folded.archivedClosedTrades,
    accountabilityScore: nextScore,
    consecutiveWins: nextWins,
    consecutiveLosses: nextLosses,
    kellyMultiplier: nextKelly,
    postMortems: [pm, ...(account.postMortems ?? [])].slice(0, 40),
  };

  return { ok: true, account: nextAccount, fill };
}

/**
 * Matches working LIMIT/BRACKET orders and open position SL/TP bracket triggers
 * against live A-share quotes.
 */
export function matchPendingPaperOrders(
  initialAccount: PaperAccountState,
  quotesMap: Map<string, LiveQuoteSnapshot>
): { account: PaperAccountState; filledCount: number } {
  let account = initialAccount;
  let filledCount = 0;
  const nowIso = new Date().toISOString();
  const working = [...(account.pendingOrders ?? [])];
  const stillWorking: OmsOrder[] = [];
  const nextHistory = [...(account.orderHistory ?? [])];

  for (const ord of working) {
    if (ord.status !== 'WORKING') {
      nextHistory.unshift(ord);
      continue;
    }
    const q = quotesMap.get(ord.symbol);
    const livePx = q?.price ?? 0;
    if (livePx <= 0) {
      stillWorking.push(ord);
      continue;
    }

    if (ord.orderType === 'TWAP') {
      const totalSlices = Math.max(2, ord.twapTotalSlices ?? 4);
      const filledSlices = ord.twapFilledSlices ?? 0;
      const remSlices = Math.max(1, totalSlices - filledSlices);
      const sliceBudget = ord.budgetYuan ? ord.budgetYuan / remSlices : undefined;
      const sliceQty = ord.qty ? Math.max(100, Math.floor(ord.qty / remSlices / 100) * 100) : undefined;
      const res = executePaperOrder({
        account,
        actor: ord.actor,
        strategyId: ord.strategyId,
        orderType: 'TWAP',
        slippageBps: 1,
        side: ord.side === 'SELL' ? 'SELL' : 'BUY',
        tsCode: ord.symbol,
        name: q?.name || ord.name,
        price: livePx,
        changePct: q?.changePct ?? 0,
        requestedShares: sliceQty,
        budgetYuan: sliceBudget,
        stopLossPrice: ord.stopLossPrice,
        takeProfitPrice: ord.takeProfitPrice,
        reason: `[TWAP拆单 ${filledSlices + 1}/${totalSlices}] ${ord.note ?? ''}`.trim(),
      });
      if (res.ok && res.fill) {
        account = res.account;
        filledCount += 1;
        const nextFilled = filledSlices + 1;
        if (nextFilled >= totalSlices) {
          nextHistory.unshift({
            ...ord,
            twapFilledSlices: nextFilled,
            status: 'FILLED',
            filledPrice: res.fill.price,
            filledAt: nowIso,
            updatedAt: nowIso,
          });
        } else {
          stillWorking.push({
            ...ord,
            twapFilledSlices: nextFilled,
            budgetYuan: ord.budgetYuan ? Math.max(0, ord.budgetYuan - (sliceBudget ?? 0)) : undefined,
            qty: ord.qty ? Math.max(0, ord.qty - res.fill.shares) : undefined,
            updatedAt: nowIso,
          });
        }
        account = appendDecisionLog(account, {
          tag: 'ORDER',
          title: `[TWAP拆单 ${nextFilled}/${totalSlices}] ${ord.name} ${res.fill.shares}股 @ ¥${res.fill.price}`,
          detail: `算法定时切片执行完成（${nextFilled >= totalSlices ? '全部拆单完结' : `剩余 ${totalSlices - nextFilled} 片`}）。`,
          tone: ord.side === 'BUY' ? 'rose' : 'emerald',
        });
      } else {
        stillWorking.push({ ...ord, updatedAt: nowIso, note: res.error ?? ord.note });
      }
      continue;
    }

    if (!ord.limitPrice) {
      stillWorking.push(ord);
      continue;
    }

    const shouldFill =
      (ord.side === 'BUY' && livePx <= ord.limitPrice) ||
      (ord.side === 'SELL' && livePx >= ord.limitPrice);

    if (!shouldFill) {
      stillWorking.push(ord);
      continue;
    }

    const res = executePaperOrder({
      account,
      actor: ord.actor,
      strategyId: ord.strategyId,
      orderType: ord.orderType,
      slippageBps: 0,
      side: ord.side === 'SELL' ? 'SELL' : 'BUY',
      tsCode: ord.symbol,
      name: q?.name || ord.name,
      price: livePx,
      changePct: q?.changePct ?? 0,
      requestedShares: ord.qty,
      budgetYuan: ord.budgetYuan,
      stopLossPrice: ord.stopLossPrice,
      takeProfitPrice: ord.takeProfitPrice,
      reason: `[OMS限价成交 @ ¥${ord.limitPrice}] ${ord.note ?? ''}`.trim(),
    });

    if (res.ok && res.fill) {
      account = res.account;
      filledCount += 1;
      nextHistory.unshift({
        ...ord,
        status: 'FILLED',
        filledPrice: res.fill.price,
        filledAt: nowIso,
        updatedAt: nowIso,
      });
      account = appendDecisionLog(account, {
        tag: 'ORDER',
        title: `[OMS限价触发] ${ord.side === 'BUY' ? '买入' : '卖出'} ${ord.name} ${res.fill.shares}股 @ ¥${res.fill.price}`,
        detail: `触及委托限价 ¥${ord.limitPrice} 自动撮合成交。`,
        tone: ord.side === 'BUY' ? 'rose' : 'emerald',
      });
    } else {
      stillWorking.push({ ...ord, updatedAt: nowIso, note: res.error ?? ord.note });
    }
  }

  account = {
    ...account,
    pendingOrders: stillWorking.slice(0, 60),
    orderHistory: nextHistory.slice(0, 120),
  };

  // Check manual/bracket SL, TP & Trailing Stop triggers on open positions
  for (const pos of [...account.positions]) {
    const q = quotesMap.get(pos.tsCode);
    const livePx = q?.price ?? pos.lastPrice;
    if (livePx <= 0) continue;
    const hitSL = typeof pos.stopLossPrice === 'number' && pos.stopLossPrice > 0 && livePx <= pos.stopLossPrice;
    const hitTP = typeof pos.takeProfitPrice === 'number' && pos.takeProfitPrice > 0 && livePx >= pos.takeProfitPrice;
    const peak = Math.max(pos.peakPrice || pos.avgCost, livePx);
    const trailDrawPct = peak > 0 ? ((peak - livePx) / peak) * 100 : 0;
    const hitTrail =
      typeof pos.trailingCallbackPct === 'number' &&
      pos.trailingCallbackPct > 0 &&
      trailDrawPct >= pos.trailingCallbackPct &&
      peak > pos.avgCost * 1.004;
    if (!hitSL && !hitTP && !hitTrail) continue;

    const triggerLabel = hitTP
      ? `触发条件止盈价 ¥${pos.takeProfitPrice}`
      : hitTrail
        ? `触发追踪止损(峰值回撤 ${trailDrawPct.toFixed(1)}% ≥ ${pos.trailingCallbackPct}%)`
        : `跌破条件止损价 ¥${pos.stopLossPrice}`;
    const res = executePaperOrder({
      account,
      actor: 'MANUAL',
      strategyId: pos.strategyId ?? 'manual',
      orderType: hitTrail ? 'TRAILING_STOP' : 'BRACKET',
      slippageBps: 2,
      side: 'SELL',
      tsCode: pos.tsCode,
      name: pos.name,
      price: livePx,
      changePct: q?.changePct ?? pos.changePct,
      reason: hitTrail ? `[追踪止损单] ${triggerLabel}` : `[Bracket条件单] ${triggerLabel}`,
    });
    if (res.ok && res.fill) {
      account = res.account;
      filledCount += 1;
      account = appendDecisionLog(account, {
        tag: hitTP ? 'ORDER' : 'RISK',
        title: `[条件单执行] ${pos.name} ${triggerLabel} @ ¥${res.fill.price}`,
        detail: `实现盈亏 ${(res.fill.realizedPnl ?? 0) >= 0 ? '+' : ''}¥${Math.round(res.fill.realizedPnl ?? 0).toLocaleString('zh-CN')}`,
        tone: (res.fill.realizedPnl ?? 0) >= 0 ? 'rose' : 'emerald',
      });
    }
  }

  return { account, filledCount };
}

export function evaluateAShareKillSwitch(summary: PaperAccountSummary): {
  triggered: boolean;
  reason: string | null;
} {
  const rc = summary.riskControls ?? createDefaultRiskControls(35);
  if (rc.killSwitchActive) {
    return { triggered: true, reason: rc.killSwitchReason ?? '组合回撤熔断已激活' };
  }
  const peak = Math.max(summary.peakAssets ?? summary.initialCapital, summary.initialCapital);
  const ddPct = peak > 0 ? ((peak - summary.totalAssets) / peak) * 100 : 0;
  if (ddPct >= rc.maxDrawdownKillPct) {
    return {
      triggered: true,
      reason: `A 股组合净值自峰值回撤 ${ddPct.toFixed(2)}% ≥ 熔断阈值 ${rc.maxDrawdownKillPct}%，已锁定新开仓`,
    };
  }
  return { triggered: false, reason: null };
}
