import fs from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { getTenantDataDir, tenantScopedKey } from './tenant-context';
import { atomicReplaceFile, quarantineCorruptLedger } from './ledger-file-io';
import {
  GLOBAL_MARKET_IDS,
  GLOBAL_MARKET_META,
  INSTRUMENT_MAP,
  resolveExchangeMaxLeverage,
  resolveInstrumentMicrostructure,
  roundToTickSize,
  snapQtyToLotSize,
  type GlobalMarketId,
} from './global-markets';
import {
  getFxToCny,
  type GlobalFxRates,
  type GlobalMarketAssetFactor,
  type GlobalPaperPosition,
  type GlobalPaperStoreState,
  type GlobalPaperStoreSummary,
  type GlobalPaperTradeFill,
  type GlobalPositionSide,
  type GlobalSubAccountState,
  type GlobalSubAccountSummary,
} from './global-paper-types';
import { getShanghaiDateStr } from './paper-trading';
import { withFileLock, isLockHeldByCurrentContext, FileLockReentrancyError } from './file-lock';
import {
  calcTradeRMultiple,
  evaluatePreTradeGate,
} from './quant-guardrails';
import { appendTradeAuditLog } from './trade-audit-log';
import {
  appendIntradayEquityPoint,
  createDefaultRiskControls,
  createDefaultStrategySleeves,
  DEFAULT_TWAP_INTERVAL_SEC,
  type AccountabilityPostMortem,
  type OmsOrder,
  type OmsOrderType,
  type PaperDecisionLog,
  type PortfolioRiskControls,
  type PostMortemVerdict,
  type StrategySleeveConfig,
  type StrategySleeveId,
} from './paper-types';

// 多租户：主机 → data/；访客 → data/users/<qr_uid>/（见 tenant-context.ts）
const globalPaperFile = () => path.join(getTenantDataDir(), 'global-paper-accounts.json');
const globalPaperBakFile = () => path.join(getTenantDataDir(), 'global-paper-accounts.bak.json');
const DEFAULT_GLOBAL_CAPITAL_RMB = 1_000_000;

const globalPaperLockKey = '__globalPaperWriteQueue__' as const;

export function withGlobalPaperLock<T>(task: () => Promise<T>): Promise<T> {
  if (isLockHeldByCurrentContext('global-paper')) {
    return Promise.reject(new FileLockReentrancyError('global-paper'));
  }
  const g = globalThis as unknown as Record<string, Promise<unknown> | undefined>;
  const key = tenantScopedKey(globalPaperLockKey);
  const prev = g[key] ?? Promise.resolve();
  // 进程内队列 + 跨进程文件锁（与 A 股账本同样防止双进程覆盖）
  const lockDir = getTenantDataDir();
  const next = prev.catch(() => undefined).then(() => withFileLock('global-paper', task, lockDir));
  g[key] = next;
  next.finally(() => {
    if (g[key] === next) delete g[key];
  }).catch(() => undefined);
  return next;
}

export function createDefaultGlobalSubAccount(
  market: GlobalMarketId,
  initialCapitalRmb = DEFAULT_GLOBAL_CAPITAL_RMB,
  options?: { autoPilotEnabled?: boolean }
): GlobalSubAccountState {
  const meta = GLOBAL_MARKET_META[market];
  const nowIso = new Date().toISOString();
  const today = getShanghaiDateStr();
  const autoPilotEnabled = options?.autoPilotEnabled ?? true;
  return {
    market,
    initialCapitalRmb,
    cashRmb: initialCapitalRmb,
    autoPilotEnabled,
    peakEquityRmb: initialCapitalRmb,
    circuitLockedReason: null,
    lastAutopilotAt: null,
    positions: [],
    pendingOrders: [],
    orderHistory: [],
    trades: [],
    decisionLogs: [
      {
        id: `glog-init-${market}-${Date.now()}`,
        time: nowIso,
        tag: 'MACRO',
        title: `${meta.label}独立自营仓已初始化（本金 ¥${(initialCapitalRmb / 10_000).toFixed(0)}万）${autoPilotEnabled ? '' : ' · 托管暂停待人工确认'}`,
        detail: `${meta.settlementNote}；${autoPilotEnabled ? 'AI 4 大策略簇协同人工限价/条件单执行交易，并对每笔盈亏进行滑点与 MAE/MFE 问责复盘。' : '托管默认暂停，避免初始化后数秒内被自动开仓覆盖；人工确认后再恢复巡检。'}`,
        tone: 'indigo',
      },
    ],
    equityCurve: [
      {
        date: today,
        time: nowIso,
        totalAssets: initialCapitalRmb,
        cash: initialCapitalRmb,
        marketValue: 0,
        returnPct: 0,
      },
    ],
    intradayEquityTrail: [{ time: nowIso, date: today, totalAssets: initialCapitalRmb }],
    strategySleeves: createDefaultStrategySleeves(),
    riskControls: createDefaultRiskControls(45),
    accountabilityScore: 100,
    consecutiveLosses: 0,
    consecutiveWins: 0,
    kellyMultiplier: 1.0,
    postMortems: [],
    lastCarrySettledAt: nowIso,
    cumulativeCarryRmb: 0,
    updatedAt: nowIso,
  };
}

export function createDefaultGlobalPaperStore(
  initialCapitalRmb = DEFAULT_GLOBAL_CAPITAL_RMB,
  options?: { autoPilotEnabled?: boolean }
): GlobalPaperStoreState {
  const accounts = {} as Record<GlobalMarketId, GlobalSubAccountState>;
  for (const m of GLOBAL_MARKET_IDS) {
    accounts[m] = createDefaultGlobalSubAccount(m, initialCapitalRmb, options);
  }
  return {
    version: 1,
    accounts,
    updatedAt: new Date().toISOString(),
  };
}

function ensureDataDir() {
  getTenantDataDir();
}

function inferLegacyEntryFeeRmb(
  market: GlobalMarketId,
  pos: GlobalPaperPosition,
  trades: GlobalPaperTradeFill[]
): number {
  if (typeof pos.entryFeeRmb === 'number' && Number.isFinite(pos.entryFeeRmb)) {
    return Number(Math.max(0, pos.entryFeeRmb).toFixed(2));
  }
  const chronological = [...trades].reverse();
  let runningQty = 0;
  let runningFeeRmb = 0;
  for (const t of chronological) {
    if (t.symbol !== pos.symbol) continue;
    if (t.side === 'BUY_LONG' || t.side === 'SHORT_OPEN') {
      runningQty += t.qty;
      runningFeeRmb += t.feeRmb;
    } else if (runningQty > 0) {
      const ratio = Math.min(1, t.qty / runningQty);
      if (ratio >= 0.99 || t.qty >= runningQty - 1e-6) {
        runningQty = 0;
        runningFeeRmb = 0;
      } else {
        runningFeeRmb *= 1 - ratio;
        runningQty -= t.qty;
      }
    }
  }
  if (
    runningQty > 0 &&
    Math.abs(runningQty - pos.qty) <= Math.max(1e-4, pos.qty * 0.02)
  ) {
    return Number(runningFeeRmb.toFixed(2));
  }
  const feeRate = GLOBAL_MARKET_META[market].feeRate;
  return Number((pos.marginUsedRmb * pos.leverage * feeRate).toFixed(2));
}

function mergeGlobalSleeves(
  raw?: Partial<Record<StrategySleeveId, StrategySleeveConfig>> | null
): Record<StrategySleeveId, StrategySleeveConfig> {
  const defaults = createDefaultStrategySleeves();
  if (!raw || typeof raw !== 'object') return defaults;
  return {
    trend_cta: { ...defaults.trend_cta, ...(raw.trend_cta ?? {}) },
    breakout_momentum: { ...defaults.breakout_momentum, ...(raw.breakout_momentum ?? {}) },
    mean_reversion: { ...defaults.mean_reversion, ...(raw.mean_reversion ?? {}) },
    stealth_event: { ...defaults.stealth_event, ...(raw.stealth_event ?? {}) },
    carry_basis: { ...defaults.carry_basis, ...(raw.carry_basis ?? {}) },
    stat_arb_pairs: { ...defaults.stat_arb_pairs, ...(raw.stat_arb_pairs ?? {}) },
    manual: { ...defaults.manual, ...(raw.manual ?? {}) },
  };
}

function mergeGlobalRiskControls(
  raw?: Partial<PortfolioRiskControls> | null
): PortfolioRiskControls {
  const d = createDefaultRiskControls(45);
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
    dailyLossLimitPct:
      typeof raw.dailyLossLimitPct === 'number' && raw.dailyLossLimitPct > 0
        ? raw.dailyLossLimitPct
        : d.dailyLossLimitPct,
    maxSingleOrderNotionalRmb:
      typeof raw.maxSingleOrderNotionalRmb === 'number' && raw.maxSingleOrderNotionalRmb > 0
        ? raw.maxSingleOrderNotionalRmb
        : d.maxSingleOrderNotionalRmb,
    killSwitchActive: Boolean(raw.killSwitchActive),
    killSwitchReason: raw.killSwitchReason ?? null,
  };
}

function normalizeSubAccount(
  market: GlobalMarketId,
  raw?: Partial<GlobalSubAccountState> | null
): GlobalSubAccountState {
  if (!raw || typeof raw.cashRmb !== 'number' || !Number.isFinite(raw.cashRmb)) {
    return createDefaultGlobalSubAccount(market, DEFAULT_GLOBAL_CAPITAL_RMB);
  }
  const cap =
    typeof raw.initialCapitalRmb === 'number' && raw.initialCapitalRmb > 0
      ? raw.initialCapitalRmb
      : DEFAULT_GLOBAL_CAPITAL_RMB;
  const trades = Array.isArray(raw.trades) ? raw.trades : [];
  const positions = Array.isArray(raw.positions)
    ? raw.positions.map((pos) => ({
        ...pos,
        entryFeeRmb: inferLegacyEntryFeeRmb(market, pos, trades),
      }))
    : [];
  return {
    market,
    initialCapitalRmb: cap,
    cashRmb: raw.cashRmb,
    autoPilotEnabled: raw.autoPilotEnabled !== false,
    peakEquityRmb:
      typeof raw.peakEquityRmb === 'number' && raw.peakEquityRmb > 0
        ? raw.peakEquityRmb
        : cap,
    circuitLockedReason: raw.circuitLockedReason ?? null,
    lastAutopilotAt: raw.lastAutopilotAt ?? null,
    positions,
    pendingOrders: Array.isArray(raw.pendingOrders) ? raw.pendingOrders : [],
    orderHistory: Array.isArray(raw.orderHistory) ? raw.orderHistory : [],
    trades,
    decisionLogs: Array.isArray(raw.decisionLogs) ? raw.decisionLogs : [],
    equityCurve: Array.isArray(raw.equityCurve) ? raw.equityCurve : [],
    intradayEquityTrail: Array.isArray(raw.intradayEquityTrail) ? raw.intradayEquityTrail : [],
    strategySleeves: mergeGlobalSleeves(raw.strategySleeves),
    riskControls: mergeGlobalRiskControls(raw.riskControls),
    accountabilityScore:
      typeof raw.accountabilityScore === 'number' ? raw.accountabilityScore : 100,
    consecutiveLosses:
      typeof raw.consecutiveLosses === 'number' ? raw.consecutiveLosses : 0,
    consecutiveWins:
      typeof raw.consecutiveWins === 'number' ? raw.consecutiveWins : 0,
    kellyMultiplier:
      typeof raw.kellyMultiplier === 'number' ? raw.kellyMultiplier : 1.0,
    postMortems: Array.isArray(raw.postMortems) ? raw.postMortems : [],
    lastCarrySettledAt: raw.lastCarrySettledAt ?? null,
    cumulativeCarryRmb:
      typeof raw.cumulativeCarryRmb === 'number' ? raw.cumulativeCarryRmb : 0,
    archivedRealizedPnlRmb:
      typeof raw.archivedRealizedPnlRmb === 'number' && Number.isFinite(raw.archivedRealizedPnlRmb)
        ? raw.archivedRealizedPnlRmb
        : 0,
    archivedWinTrades:
      typeof raw.archivedWinTrades === 'number' && Number.isFinite(raw.archivedWinTrades)
        ? raw.archivedWinTrades
        : 0,
    archivedClosedTrades:
      typeof raw.archivedClosedTrades === 'number' && Number.isFinite(raw.archivedClosedTrades)
        ? raw.archivedClosedTrades
        : 0,
    updatedAt: raw.updatedAt ?? new Date().toISOString(),
  };
}

function tryReadGlobalStore(filePath: string): GlobalPaperStoreState | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as Partial<GlobalPaperStoreState>;
    if (!parsed || typeof parsed.accounts !== 'object' || !parsed.accounts) return null;
    const accounts = {} as Record<GlobalMarketId, GlobalSubAccountState>;
    for (const m of GLOBAL_MARKET_IDS) {
      accounts[m] = normalizeSubAccount(m, parsed.accounts[m]);
    }
    return {
      version: parsed.version ?? 1,
      accounts,
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function readGlobalPaperStore(): GlobalPaperStoreState {
  ensureDataDir();
  const primary = tryReadGlobalStore(globalPaperFile());
  if (primary) return primary;

  const backup = tryReadGlobalStore(globalPaperBakFile());
  if (backup) {
    try {
      fs.copyFileSync(globalPaperBakFile(), globalPaperFile());
    } catch {
      // ignore restore failure
    }
    return backup;
  }

  // 主文件与备份都无法解析：先隔离留档损坏现场，再写新账本，杜绝静默清零后无据可查。
  quarantineCorruptLedger([globalPaperFile(), globalPaperBakFile()]);
  const fresh = createDefaultGlobalPaperStore();
  writeGlobalPaperStore(fresh);
  return fresh;
}

function foldGlobalOverflowTrades(acc: GlobalSubAccountState): {
  trades: GlobalPaperTradeFill[];
  archivedRealizedPnlRmb: number;
  archivedWinTrades: number;
  archivedClosedTrades: number;
} {
  let archivedRealizedPnlRmb = acc.archivedRealizedPnlRmb ?? 0;
  let archivedWinTrades = acc.archivedWinTrades ?? 0;
  let archivedClosedTrades = acc.archivedClosedTrades ?? 0;
  if (acc.trades.length > 120) {
    for (const old of acc.trades.slice(120)) {
      if (old.realizedPnlRmb !== null) {
        archivedRealizedPnlRmb += old.realizedPnlRmb;
        archivedClosedTrades += 1;
        if (old.realizedPnlRmb > 0) archivedWinTrades += 1;
      }
    }
  }
  return {
    trades: acc.trades.slice(0, 120),
    archivedRealizedPnlRmb: Number(archivedRealizedPnlRmb.toFixed(2)),
    archivedWinTrades,
    archivedClosedTrades,
  };
}

function pushGlobalTrade(acc: GlobalSubAccountState, fill: GlobalPaperTradeFill): void {
  acc.trades.unshift(fill);
  const folded = foldGlobalOverflowTrades(acc);
  acc.trades = folded.trades;
  acc.archivedRealizedPnlRmb = folded.archivedRealizedPnlRmb;
  acc.archivedWinTrades = folded.archivedWinTrades;
  acc.archivedClosedTrades = folded.archivedClosedTrades;
}

export function writeGlobalPaperStore(state: GlobalPaperStoreState): GlobalPaperStoreState {
  ensureDataDir();
  const trimmedAccounts = {} as Record<GlobalMarketId, GlobalSubAccountState>;
  const nowIso = new Date().toISOString();
  for (const m of GLOBAL_MARKET_IDS) {
    const acc = state.accounts[m] ?? createDefaultGlobalSubAccount(m);
    const folded = foldGlobalOverflowTrades(acc);
    trimmedAccounts[m] = {
      market: acc.market ?? m,
      initialCapitalRmb: acc.initialCapitalRmb ?? DEFAULT_GLOBAL_CAPITAL_RMB,
      cashRmb: Number((acc.cashRmb ?? 0).toFixed(2)),
      autoPilotEnabled: acc.autoPilotEnabled !== false,
      peakEquityRmb: acc.peakEquityRmb ?? acc.initialCapitalRmb ?? DEFAULT_GLOBAL_CAPITAL_RMB,
      circuitLockedReason: acc.circuitLockedReason ?? null,
      lastAutopilotAt: acc.lastAutopilotAt ?? null,
      positions: Array.isArray(acc.positions) ? acc.positions : [],
      pendingOrders: (acc.pendingOrders ?? []).slice(0, 60),
      orderHistory: (acc.orderHistory ?? []).slice(0, 120),
      trades: folded.trades,
      decisionLogs: acc.decisionLogs.slice(0, 80),
      equityCurve: acc.equityCurve.slice(-90),
      intradayEquityTrail: (acc.intradayEquityTrail ?? []).slice(-96),
      strategySleeves: mergeGlobalSleeves(acc.strategySleeves),
      riskControls: mergeGlobalRiskControls(acc.riskControls),
      accountabilityScore: acc.accountabilityScore ?? 100,
      consecutiveLosses: acc.consecutiveLosses ?? 0,
      consecutiveWins: acc.consecutiveWins ?? 0,
      kellyMultiplier: acc.kellyMultiplier ?? 1.0,
      postMortems: (acc.postMortems ?? []).slice(0, 40),
      lastCarrySettledAt: acc.lastCarrySettledAt ?? null,
      cumulativeCarryRmb: Number((acc.cumulativeCarryRmb ?? 0).toFixed(2)),
      archivedRealizedPnlRmb: folded.archivedRealizedPnlRmb,
      archivedWinTrades: folded.archivedWinTrades,
      archivedClosedTrades: folded.archivedClosedTrades,
      updatedAt: nowIso,
    };
  }
  const next: GlobalPaperStoreState = {
    version: state.version ?? 1,
    accounts: trimmedAccounts,
    updatedAt: nowIso,
  };
  const payload = JSON.stringify(next, null, 2);

  if (fs.existsSync(globalPaperFile())) {
    try {
      fs.copyFileSync(globalPaperFile(), globalPaperBakFile());
    } catch {
      // non-fatal
    }
  }

  const tmpFile = `${globalPaperFile()}.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 8)}.tmp`;
  fs.writeFileSync(tmpFile, payload, 'utf-8');
  atomicReplaceFile(tmpFile, globalPaperFile());
  return next;
}

export function calcLiquidationPrice(
  side: GlobalPositionSide,
  entryPrice: number,
  leverage: number,
  mmr: number
): number {
  const lev = Math.max(1, leverage);
  if (side === 'LONG') {
    if (lev <= 1.05) return 0;
    const raw = entryPrice * (1 - 1 / lev + mmr);
    return Number(Math.max(0, raw).toPrecision(6));
  }
  // SHORT: liquidated if price rises past buffer (symmetric with LONG ~65% margin loss at 50x)
  const raw = entryPrice * (1 + 1 / lev - mmr);
  return Number(Math.max(entryPrice * 1.004, raw).toPrecision(6));
}

export function appendGlobalLog(
  acc: GlobalSubAccountState,
  entry: Omit<PaperDecisionLog, 'id' | 'time'>
): void {
  const latest = acc.decisionLogs[0];
  if (latest && latest.title === entry.title && latest.detail === entry.detail) {
    return;
  }
  acc.decisionLogs.unshift({
    id: `glog-${acc.market}-${Date.now()}-${randomUUID().slice(0, 8)}`,
    time: new Date().toISOString(),
    ...entry,
  });
  acc.decisionLogs = acc.decisionLogs.slice(0, 80);
}

export function repriceGlobalSubAccount(
  acc: GlobalSubAccountState,
  assetMap: Map<string, GlobalMarketAssetFactor>,
  fx: GlobalFxRates
): GlobalSubAccountSummary {
  const today = getShanghaiDateStr();
  let marginLockedRmb = 0;
  let grossNotionalRmb = 0;
  let longNotionalRmb = 0;
  let shortNotionalRmb = 0;
  let grossUnrealizedRmb = 0;
  let netUnrealizedRmb = 0;

  const updatedPositions: GlobalPaperPosition[] = acc.positions.map((pos) => {
    const live = assetMap.get(pos.symbol);
    const lastPrice = live && live.price > 0 ? live.price : pos.lastPrice;
    const rawFx = live ? live.fxToCny : getFxToCny(pos.currency, fx);
    const fxToCny = rawFx > 0 ? rawFx : pos.fxToCny;
    const changePct = live ? live.changePct : pos.changePct;
    const notionalRmb = Number((pos.qty * lastPrice * fxToCny).toFixed(2));
    const pnlPerUnit =
      pos.side === 'LONG' ? lastPrice - pos.avgEntryPrice : pos.avgEntryPrice - lastPrice;
    const posGrossUnrealizedRmb = pnlPerUnit * pos.qty * fxToCny;
    const entryFeeRmb = inferLegacyEntryFeeRmb(acc.market, pos, acc.trades);
    // Deduct already-paid opening commission from position unrealized PnL so
    // realizedPnlTotalRmb + unrealizedPnlRmb + cumulativeCarryRmb === totalPnlRmb (to <= ¥0.01)
    const posNetUnrealizedRmb = Number((posGrossUnrealizedRmb - entryFeeRmb).toFixed(2));
    const unrealizedPctOnMargin =
      pos.marginUsedRmb > 0
        ? Number(((posNetUnrealizedRmb / pos.marginUsedRmb) * 100).toFixed(2))
        : 0;
    const peakPrice = Math.max(pos.peakPrice || pos.avgEntryPrice, lastPrice);
    const troughPrice = Math.min(pos.troughPrice || pos.avgEntryPrice, lastPrice);
    const mfePct = Number(Math.max(pos.mfePct ?? 0, unrealizedPctOnMargin, 0).toFixed(2));
    const maePct = Number(Math.min(pos.maePct ?? 0, unrealizedPctOnMargin, 0).toFixed(2));

    marginLockedRmb += pos.marginUsedRmb;
    grossNotionalRmb += notionalRmb;
    if (pos.side === 'LONG') longNotionalRmb += notionalRmb;
    else shortNotionalRmb += notionalRmb;
    grossUnrealizedRmb += posGrossUnrealizedRmb;
    netUnrealizedRmb += posNetUnrealizedRmb;

    return {
      ...pos,
      entryFeeRmb,
      lastPrice,
      fxToCny,
      changePct,
      notionalRmb,
      unrealizedPnlRmb: posNetUnrealizedRmb,
      unrealizedPctOnMargin,
      peakPrice,
      troughPrice,
      mfePct,
      maePct,
    };
  });

  // Total equity uses cash (which already paid entry fees) + locked margin + gross unrealized price PnL
  const totalEquityRmb = Number(
    Math.max(0, acc.cashRmb + marginLockedRmb + grossUnrealizedRmb).toFixed(2)
  );
  const peakEquityRmb = Math.max(acc.peakEquityRmb || acc.initialCapitalRmb, totalEquityRmb);
  const totalPnlRmb = Number((totalEquityRmb - acc.initialCapitalRmb).toFixed(2));
  const totalReturnPct =
    acc.initialCapitalRmb > 0
      ? Number(((totalPnlRmb / acc.initialCapitalRmb) * 100).toFixed(2))
      : 0;

  let realizedPnlTotalRmb = acc.archivedRealizedPnlRmb ?? 0;
  let winTrades = acc.archivedWinTrades ?? 0;
  let closedTrades = acc.archivedClosedTrades ?? 0;
  for (const t of acc.trades) {
    if (t.realizedPnlRmb !== null) {
      realizedPnlTotalRmb += t.realizedPnlRmb;
      closedTrades++;
      if (t.realizedPnlRmb > 0) winTrades++;
    }
  }

  const nowIso = new Date().toISOString();
  const nextCurve = [...acc.equityCurve];
  const point = {
    date: today,
    time: nowIso,
    totalAssets: totalEquityRmb,
    cash: Number(acc.cashRmb.toFixed(2)),
    marketValue: Number((marginLockedRmb + grossUnrealizedRmb).toFixed(2)),
    returnPct: totalReturnPct,
  };
  const lastPt = nextCurve[nextCurve.length - 1];
  if (!lastPt || lastPt.date !== today) {
    nextCurve.push(point);
  } else {
    nextCurve[nextCurve.length - 1] = point;
  }

  const grossLeverage =
    totalEquityRmb > 0 ? Number((grossNotionalRmb / totalEquityRmb).toFixed(2)) : 0;
  const marginUtilizationPct =
    totalEquityRmb > 0
      ? Number(((marginLockedRmb / Math.max(1, totalEquityRmb)) * 100).toFixed(1))
      : 0;

  return {
    ...acc,
    peakEquityRmb,
    positions: updatedPositions,
    equityCurve: nextCurve.slice(-90),
    intradayEquityTrail: appendIntradayEquityPoint(
      acc.intradayEquityTrail,
      today,
      totalEquityRmb
    ),
    todayDate: today,
    marginLockedRmb: Number(marginLockedRmb.toFixed(2)),
    grossNotionalRmb: Number(grossNotionalRmb.toFixed(2)),
    longNotionalRmb: Number(longNotionalRmb.toFixed(2)),
    shortNotionalRmb: Number(shortNotionalRmb.toFixed(2)),
    unrealizedPnlRmb: Number(netUnrealizedRmb.toFixed(2)),
    realizedPnlTotalRmb: Number(realizedPnlTotalRmb.toFixed(2)),
    totalEquityRmb,
    totalPnlRmb,
    totalReturnPct,
    grossLeverage,
    marginUtilizationPct,
    winTrades,
    closedTrades,
    winRatePct: closedTrades > 0 ? Number(((winTrades / closedTrades) * 100).toFixed(1)) : null,
    cumulativeCarryRmb: Number((acc.cumulativeCarryRmb ?? 0).toFixed(2)),
  };
}

function countElapsedUtc8hBoundaries(fromMs: number, toMs: number): number {
  if (toMs <= fromMs) return 0;
  const stepMs = 8 * 3600 * 1000;
  return Math.max(0, Math.floor(toMs / stepMs) - Math.floor(fromMs / stepMs));
}

/**
 * Settles authentic 8-hour OKX Perpetual Funding payments (Shorts collect positive funding,
 * Longs pay positive funding) and overnight institutional margin carry (~5.5% APR on borrowed leverage > 1x).
 */
export function settleCarryAndFunding(
  acc: GlobalSubAccountState,
  assetMap: Map<string, GlobalMarketAssetFactor>
): { settledRmb: number; periods: number } {
  const nowMs = Date.now();
  const prevMs = acc.lastCarrySettledAt
    ? new Date(acc.lastCarrySettledAt).getTime()
    : nowMs;
  const safePrevMs = Number.isFinite(prevMs) && prevMs > 0 ? prevMs : nowMs;

  if (acc.positions.length === 0) {
    acc.lastCarrySettledAt = new Date(nowMs).toISOString();
    return { settledRmb: 0, periods: 0 };
  }

  let settledRmb = 0;
  let periods = 0;

  if (acc.market === 'CRYPTO') {
    periods = Math.min(9, countElapsedUtc8hBoundaries(safePrevMs, nowMs));
    if (periods <= 0) return { settledRmb: 0, periods: 0 };
    acc.lastCarrySettledAt = new Date(nowMs).toISOString();
    for (const pos of acc.positions) {
      const frPct = assetMap.get(pos.symbol)?.fundingRatePct;
      if (typeof frPct !== 'number' || !Number.isFinite(frPct)) continue;
      // Positive funding: LONG pays, SHORT receives
      const directionSign = pos.side === 'SHORT' ? 1 : -1;
      const delta = pos.notionalRmb * (frPct / 100) * periods * directionSign;
      settledRmb += delta;
    }
  } else if (acc.market === 'FUT') {
    // Futures post initial margin collateral without equity cash loan interest
    acc.lastCarrySettledAt = new Date(nowMs).toISOString();
    return { settledRmb: 0, periods: 0 };
  } else {
    const dayMs = 24 * 3600 * 1000;
    periods = Math.min(7, Math.floor(Math.max(0, nowMs - safePrevMs) / dayMs));
    if (periods <= 0) return { settledRmb: 0, periods: 0 };
    acc.lastCarrySettledAt = new Date(safePrevMs + periods * dayMs).toISOString();
    // Institutional margin carry ~ 5.5% APR => ~0.01507% per continuous 24h day on borrowed notional
    const dailyRate = 0.055 / 365;
    for (const pos of acc.positions) {
      if (pos.leverage <= 1.05 && pos.side === 'LONG') continue;
      const borrowedNotional =
        pos.side === 'SHORT'
          ? pos.notionalRmb
          : Math.max(0, pos.notionalRmb - pos.marginUsedRmb);
      settledRmb -= borrowedNotional * dailyRate * periods;
    }
  }

  settledRmb = Number(settledRmb.toFixed(2));
  if (Math.abs(settledRmb) < 0.01) {
    return { settledRmb: 0, periods };
  }

  let actualAppliedRmb = settledRmb;
  if (acc.cashRmb + settledRmb >= 0) {
    acc.cashRmb = Number((acc.cashRmb + settledRmb).toFixed(2));
  } else {
    // Absorb negative funding/carry shortfall from open margin collateral so totalEquity stays exact
    const remainingShortfall = Number((-(acc.cashRmb + settledRmb)).toFixed(2));
    acc.cashRmb = 0;
    const totalMargin = acc.positions.reduce((s, p) => s + p.marginUsedRmb, 0);
    let absorbedFromMargin = 0;
    if (totalMargin > 0) {
      for (let i = 0; i < acc.positions.length; i++) {
        const pos = acc.positions[i];
        const share =
          i === acc.positions.length - 1
            ? Math.max(0, Number((remainingShortfall - absorbedFromMargin).toFixed(2)))
            : Number(((pos.marginUsedRmb / totalMargin) * remainingShortfall).toFixed(2));
        const take = Math.min(pos.marginUsedRmb, share);
        pos.marginUsedRmb = Number((pos.marginUsedRmb - take).toFixed(2));
        if (pos.marginUsedRmb > 1 && pos.notionalRmb > 0) {
          const spec = INSTRUMENT_MAP.get(pos.symbol);
          const maxExchangeLev = spec
            ? resolveExchangeMaxLeverage(spec)
            : GLOBAL_MARKET_META[acc.market].maxLeverage;
          const adjLev = Number(
            Math.max(1, Math.min(maxExchangeLev, pos.notionalRmb / pos.marginUsedRmb)).toFixed(2)
          );
          pos.leverage = adjLev;
          pos.liquidationPrice = calcLiquidationPrice(
            pos.side,
            pos.avgEntryPrice,
            adjLev,
            pos.maintenanceMarginRate
          );
        }
        absorbedFromMargin = Number((absorbedFromMargin + take).toFixed(2));
      }
    }
    const unabsorbed = Math.max(0, remainingShortfall - absorbedFromMargin);
    actualAppliedRmb = Number((settledRmb + unabsorbed).toFixed(2));
  }
  acc.cumulativeCarryRmb = Number(((acc.cumulativeCarryRmb ?? 0) + actualAppliedRmb).toFixed(2));
  if (Math.abs(actualAppliedRmb) >= 0.5) {
    appendGlobalLog(acc, {
      tag: 'SCAN',
      title:
        acc.market === 'CRYPTO'
          ? `8H 永续资金费率结算 (${periods}期) · ${actualAppliedRmb >= 0 ? '净赚' : '净支'} ¥${Math.abs(actualAppliedRmb).toFixed(2)}`
          : `过夜杠杆融资利息结算 (${periods}日) · ${actualAppliedRmb >= 0 ? '+' : '-'}¥${Math.abs(actualAppliedRmb).toFixed(2)}`,
      detail: `按实盘持仓名义金额精确结算资金费/融资息，累计账本 Carry 净额 ${(acc.cumulativeCarryRmb ?? 0) >= 0 ? '+' : ''}¥${(acc.cumulativeCarryRmb ?? 0).toFixed(2)}。`,
      tone: actualAppliedRmb >= 0 ? 'rose' : 'amber',
    });
  }
  return { settledRmb: actualAppliedRmb, periods };
}

export function computeRiskBoundsForLeverage(
  symbol: string,
  leverage: number,
  marketHint?: GlobalMarketId
): { mmr: number; stopLossPct: number; trailingDropPct: number } {
  const spec = INSTRUMENT_MAP.get(symbol);
  const lev = Math.max(1, leverage);
  const defaultMmr =
    spec?.maintenanceMarginRate ??
    (marketHint === 'CRYPTO' || marketHint === 'FUT' ? 0.08 : 0.15);
  const mmr = Number(
    Math.min(defaultMmr, 0.35 / Math.max(1, lev)).toFixed(4)
  );
  const rawStopPct = spec?.defaultStopPct ?? 5;
  const minStopFloor = lev >= 50 ? 0.35 : lev >= 20 ? 0.55 : 0.85;
  const stopLossPct =
    lev >= 2
      ? Number(Math.max(minStopFloor, Math.min(rawStopPct, 42 / lev)).toFixed(2))
      : rawStopPct;
  const minTrailFloor = lev >= 50 ? 0.25 : lev >= 20 ? 0.45 : 0.65;
  const trailingDropPct =
    lev >= 2
      ? Number(Math.max(minTrailFloor, Math.min(spec?.defaultTrailingPct ?? 3.8, 25 / lev)).toFixed(2))
      : (spec?.defaultTrailingPct ?? 3.8);
  return { mmr, stopLossPct, trailingDropPct };
}

export function openGlobalMarginPosition(
  acc: GlobalSubAccountState,
  params: {
    asset: GlobalMarketAssetFactor;
    side: GlobalPositionSide;
    leverage: number;
    marginBudgetRmb: number;
    reason: string;
    actor?: 'AI' | 'MANUAL';
    strategyId?: StrategySleeveId;
    orderType?: OmsOrderType;
    slippageBps?: number;
    stopLossPrice?: number;
    takeProfitPrice?: number;
    trailingCallbackPct?: number;
    pairGroupId?: string;
    pairPartnerSymbol?: string;
  }
): { ok: boolean; fill?: GlobalPaperTradeFill; message: string } {
  const {
    asset,
    side,
    marginBudgetRmb,
    reason,
    actor = 'AI',
    strategyId = actor === 'MANUAL' ? 'manual' : 'trend_cta',
    orderType = 'MARKET',
    slippageBps = orderType === 'LIMIT' ? 0 : 2,
    stopLossPrice: rawStopLossPrice,
    takeProfitPrice: rawTakeProfitPrice,
    trailingCallbackPct,
    pairGroupId,
    pairPartnerSymbol,
  } = params;
  const meta = GLOBAL_MARKET_META[asset.market];
  if (!meta.allowShort && side === 'SHORT') {
    return { ok: false, message: `${meta.label} 不支持做空` };
  }
  if (!asset.dataHealthy || asset.price <= 0 || asset.fxToCny <= 0) {
    return { ok: false, message: `${asset.symbol} 实时行情不可用，严禁盲买` };
  }

  const micro = resolveInstrumentMicrostructure({
    symbol: asset.symbol,
    market: asset.market,
    decimals: asset.decimals,
    priceHint: asset.price,
  });

  const rawExecPrice =
    asset.price * (side === 'LONG' ? 1 + slippageBps / 10_000 : 1 - slippageBps / 10_000);
  const snappedExec = roundToTickSize(rawExecPrice, micro.tickSize);
  const execPrice =
    rawExecPrice > 0 && Math.abs(snappedExec - rawExecPrice) / rawExecPrice <= 0.05
      ? snappedExec
      : Number(rawExecPrice.toPrecision(6));
  const stopLossPrice =
    typeof rawStopLossPrice === 'number' && Number.isFinite(rawStopLossPrice) && rawStopLossPrice > 0
      ? roundToTickSize(rawStopLossPrice, micro.tickSize)
      : undefined;
  const takeProfitPrice =
    typeof rawTakeProfitPrice === 'number' && Number.isFinite(rawTakeProfitPrice) && rawTakeProfitPrice > 0
      ? roundToTickSize(rawTakeProfitPrice, micro.tickSize)
      : undefined;

  const spec = INSTRUMENT_MAP.get(asset.symbol);
  const exchangeMaxLev = Math.max(
    1,
    asset.exchangeMaxLeverage ??
      (spec ? resolveExchangeMaxLeverage(spec) : meta.maxLeverage)
  );
  const safeRequestedLev =
    typeof params.leverage === 'number' && Number.isFinite(params.leverage) && params.leverage > 0
      ? params.leverage
      : 1;
  const lev = Math.max(1, Math.min(exchangeMaxLev, Number(safeRequestedLev.toFixed(2))));
  const feeRate = meta.feeRate;
  const maxSafeMargin = acc.cashRmb * 0.985;
  const targetMarginRmb = Number(Math.min(marginBudgetRmb, maxSafeMargin).toFixed(2));
  if (targetMarginRmb < 15_000) {
    return { ok: false, message: '可用保证金不足 ¥1.5万' };
  }

  const targetNotionalRmb = targetMarginRmb * lev;
  const rawQty = targetNotionalRmb / (execPrice * asset.fxToCny);
  const qty = snapQtyToLotSize(rawQty, micro.lotSize);
  if (qty <= 0) {
    return {
      ok: false,
      message: `${asset.symbol} 保证金不足最小成交单位 (${micro.lotSize} ${asset.market === 'FUT' ? '手' : '股/张'})`,
    };
  }

  const notionalRmb = Number((qty * execPrice * asset.fxToCny).toFixed(2));
  const marginUsedRmb = Number((notionalRmb / lev).toFixed(2));
  const feeRmb = Number((notionalRmb * feeRate).toFixed(2));
  const totalCashOut = Number((marginUsedRmb + feeRmb).toFixed(2));
  if (totalCashOut > acc.cashRmb) {
    return { ok: false, message: '保证金加手续费超出可用现金' };
  }

  const { mmr, stopLossPct, trailingDropPct } = computeRiskBoundsForLeverage(
    asset.symbol,
    lev,
    asset.market
  );

  const todayStr = getShanghaiDateStr();
  const todayUnrealizedNow = acc.positions.reduce((s, p) => s + p.unrealizedPnlRmb, 0);
  const totalEquityNow =
    acc.cashRmb +
    acc.positions.reduce((s, p) => s + p.marginUsedRmb + p.unrealizedPnlRmb, 0);
  const todayRealizedNow = acc.trades
    .filter((t) => t.date === todayStr && typeof t.realizedPnlRmb === 'number')
    .reduce((s, t) => s + (t.realizedPnlRmb ?? 0), 0);
  const preTradeGate = evaluatePreTradeGate({
    actor,
    isRiskReducing: false,
    price: execPrice,
    dataHealthy: asset.dataHealthy,
    orderNotionalRmb: notionalRmb,
    totalEquityRmb: totalEquityNow,
    todayRealizedPnlRmb: todayRealizedNow,
    todayUnrealizedPnlRmb: todayUnrealizedNow,
    stopLossPct,
    stopLossPrice,
    side,
    leverage: lev,
    riskControls: acc.riskControls,
  });
  if (preTradeGate.verdict === 'NO_GO') {
    appendTradeAuditLog({
      event: 'ORDER_REJECTED',
      market: asset.market,
      actor,
      symbol: asset.symbol,
      side: side === 'LONG' ? 'BUY_LONG' : 'SHORT_OPEN',
      orderType,
      notionalRmb,
      price: execPrice,
      gateVerdict: 'NO_GO',
      lossAtStopRmb: preTradeGate.lossAtStopRmb,
      reason: preTradeGate.blockedReason ?? 'Pre-Trade 门控拦截',
    });
    return {
      ok: false,
      message: preTradeGate.blockedReason ?? 'Pre-Trade 门控拦截',
    };
  }

  // Reject opposing same-symbol position until closed
  const existing = acc.positions.find((p) => p.symbol === asset.symbol);
  if (existing && existing.side !== side) {
    return { ok: false, message: `${asset.symbol} 已持有相反方向头寸，需先平仓再反手` };
  }

  acc.cashRmb = Number((acc.cashRmb - totalCashOut).toFixed(2));

  if (existing) {
    const newQty = Number((existing.qty + qty).toFixed(existing.qty + qty < 10 ? 8 : 6));
    const weightedEntry =
      (existing.avgEntryPrice * existing.qty + execPrice * qty) / Math.max(1e-9, newQty);
    const totalMargin = Number((existing.marginUsedRmb + marginUsedRmb).toFixed(2));
    const totalNotional = Number((newQty * execPrice * asset.fxToCny).toFixed(2));
    const entryCostNotional = newQty * weightedEntry * asset.fxToCny;
    const blendedLev = Number(
      Math.max(1, Math.min(exchangeMaxLev, entryCostNotional / Math.max(1, totalMargin))).toFixed(2)
    );
    const blendedBounds = computeRiskBoundsForLeverage(
      asset.symbol,
      blendedLev,
      asset.market
    );
    existing.qty = newQty;
    existing.avgEntryPrice = Number(weightedEntry.toPrecision(8));
    existing.lastPrice = execPrice;
    existing.fxToCny = asset.fxToCny;
    existing.marginUsedRmb = totalMargin;
    existing.entryFeeRmb = Number(((existing.entryFeeRmb ?? 0) + feeRmb).toFixed(2));
    existing.notionalRmb = totalNotional;
    existing.leverage = blendedLev;
    existing.maintenanceMarginRate = blendedBounds.mmr;
    existing.stopLossPct = blendedBounds.stopLossPct;
    existing.trailingDropPct = blendedBounds.trailingDropPct;
    existing.stopLossPrice = stopLossPrice ?? existing.stopLossPrice;
    existing.takeProfitPrice = takeProfitPrice ?? existing.takeProfitPrice;
    existing.trailingCallbackPct = trailingCallbackPct ?? existing.trailingCallbackPct;
    existing.owner = actor === 'MANUAL' ? 'MANUAL' : (existing.owner ?? 'AI');
    existing.strategyId = existing.strategyId ?? strategyId;
    existing.pairGroupId = pairGroupId ?? existing.pairGroupId;
    existing.pairPartnerSymbol = pairPartnerSymbol ?? existing.pairPartnerSymbol;
    existing.peakPrice =
      side === 'LONG' && execPrice < existing.peakPrice * 0.99
        ? Math.max(existing.avgEntryPrice, execPrice)
        : Math.max(existing.peakPrice, execPrice);
    existing.troughPrice =
      side === 'SHORT' && execPrice > existing.troughPrice * 1.01
        ? Math.min(existing.avgEntryPrice, execPrice)
        : Math.min(existing.troughPrice, execPrice);
    existing.liquidationPrice = calcLiquidationPrice(
      side,
      existing.avgEntryPrice,
      blendedLev,
      blendedBounds.mmr
    );
    existing.entryReason = reason;
    existing.entrySnapshot = asset.factorBreakdown ?? existing.entrySnapshot;
  } else {
    acc.positions.push({
      symbol: asset.symbol,
      name: asset.name,
      market: asset.market,
      category: asset.category,
      currency: asset.currency,
      side,
      leverage: lev,
      qty,
      avgEntryPrice: execPrice,
      lastPrice: execPrice,
      fxToCny: asset.fxToCny,
      changePct: asset.changePct,
      marginUsedRmb,
      entryFeeRmb: feeRmb,
      notionalRmb,
      unrealizedPnlRmb: Number((-feeRmb).toFixed(2)),
      unrealizedPctOnMargin:
        marginUsedRmb > 0 ? Number(((-feeRmb / marginUsedRmb) * 100).toFixed(2)) : 0,
      liquidationPrice: calcLiquidationPrice(side, execPrice, lev, mmr),
      maintenanceMarginRate: mmr,
      peakPrice: execPrice,
      troughPrice: execPrice,
      stopLossPct,
      trailingDropPct,
      stopLossPrice,
      takeProfitPrice,
      trailingCallbackPct,
      mfePct: 0,
      maePct: 0,
      owner: actor,
      strategyId,
      pairGroupId,
      pairPartnerSymbol,
      entryReason: reason,
      entrySnapshot: asset.factorBreakdown,
      openedAt: new Date().toISOString(),
    });
  }

  const nowIso = new Date().toISOString();
  const fill: GlobalPaperTradeFill = {
    id: `gfill-${asset.market}-${Date.now()}-${randomUUID().slice(0, 8)}`,
    time: nowIso,
    date: getShanghaiDateStr(),
    market: asset.market,
    actor,
    strategyId,
    orderType,
    slippageBps,
    holdMinutes: null,
    mfePct: null,
    maePct: null,
    side: side === 'LONG' ? 'BUY_LONG' : 'SHORT_OPEN',
    positionSide: side,
    symbol: asset.symbol,
    name: asset.name,
    currency: asset.currency,
    qty,
    price: execPrice,
    leverage: lev,
    marginDeltaRmb: marginUsedRmb,
    notionalRmb,
    feeRmb,
    realizedPnlRmb: null,
    reason,
    entrySnapshot: asset.factorBreakdown,
  };
  pushGlobalTrade(acc, fill);
  appendTradeAuditLog({
    event: 'ORDER_FILLED',
    market: asset.market,
    actor,
    orderId: fill.id,
    symbol: asset.symbol,
    side: fill.side,
    orderType,
    notionalRmb,
    price: execPrice,
    gateVerdict: 'GO',
    lossAtStopRmb: preTradeGate.lossAtStopRmb,
    reason,
  });
  return { ok: true, fill, message: '建仓成交' };
}

export function closeGlobalMarginPosition(
  acc: GlobalSubAccountState,
  params: {
    symbol: string;
    price: number;
    fxToCny: number;
    fraction?: number;
    reason: string;
    isLiquidation?: boolean;
    actor?: 'AI' | 'MANUAL';
    strategyId?: StrategySleeveId;
    orderType?: OmsOrderType;
    slippageBps?: number;
  }
): { ok: boolean; fill?: GlobalPaperTradeFill; message: string } {
  const {
    symbol,
    price: rawPrice,
    fxToCny,
    reason,
    isLiquidation,
    actor = 'AI',
    strategyId,
    orderType = 'MARKET',
    slippageBps = orderType === 'LIMIT' ? 0 : 2,
  } = params;
  const frac = Math.max(0.1, Math.min(1, params.fraction ?? 1));
  const idx = acc.positions.findIndex((p) => p.symbol === symbol);
  if (idx < 0) return { ok: false, message: '无持仓' };
  const pos = acc.positions[idx];
  const meta = GLOBAL_MARKET_META[pos.market];
  if (rawPrice <= 0 || fxToCny <= 0) {
    return { ok: false, message: '无效平仓价' };
  }
  const micro = resolveInstrumentMicrostructure({
    symbol: pos.symbol,
    market: pos.market,
    priceHint: rawPrice,
  });
  const rawClosePrice =
    rawPrice * (pos.side === 'LONG' ? 1 - slippageBps / 10_000 : 1 + slippageBps / 10_000);
  const snappedClose = roundToTickSize(rawClosePrice, micro.tickSize);
  const price =
    rawClosePrice > 0 && Math.abs(snappedClose - rawClosePrice) / rawClosePrice <= 0.05
      ? snappedClose
      : Number(rawClosePrice.toPrecision(6));

  const rawCloseQty = frac >= 0.99 ? pos.qty : pos.qty * frac;
  const snappedCloseQty = frac >= 0.99 ? pos.qty : snapQtyToLotSize(rawCloseQty, micro.lotSize);
  const fullClose =
    frac >= 0.99 ||
    pos.qty - snappedCloseQty < micro.lotSize - 1e-9 ||
    snappedCloseQty <= 0;
  const closeQty = fullClose ? pos.qty : snappedCloseQty;
  const ratio = fullClose ? 1 : closeQty / Math.max(1e-9, pos.qty);
  const releasedMargin = fullClose
    ? Number(pos.marginUsedRmb.toFixed(2))
    : Number((pos.marginUsedRmb * ratio).toFixed(2));
  const posEntryFee = inferLegacyEntryFeeRmb(pos.market, pos, acc.trades);
  const releasedEntryFee = fullClose
    ? Number(posEntryFee.toFixed(2))
    : Number((posEntryFee * ratio).toFixed(2));
  const notionalRmb = Number((closeQty * price * fxToCny).toFixed(2));
  const feeRmb = Number((notionalRmb * meta.feeRate).toFixed(2));
  const rawPnlPerUnit =
    pos.side === 'LONG' ? price - pos.avgEntryPrice : pos.avgEntryPrice - price;
  const grossPnlRmb = rawPnlPerUnit * closeQty * fxToCny;
  const cashProceedsOnClose = Number((releasedMargin + grossPnlRmb - feeRmb).toFixed(2));
  // Round-trip realized PnL includes both closing fee and the proportional opening fee already paid at entry
  const netRealizedRmb = Number((grossPnlRmb - feeRmb - releasedEntryFee).toFixed(2));

  // Cross-margin absorbs shortfall against cashRmb down to 0 floor; cap recorded realized loss if bankrupted
  const rawCashAfter = acc.cashRmb + cashProceedsOnClose;
  const bankruptcyExcess = rawCashAfter < 0 ? -rawCashAfter : 0;
  acc.cashRmb = Number(Math.max(0, rawCashAfter).toFixed(2));
  const recordedRealizedRmb = Number((netRealizedRmb + bankruptcyExcess).toFixed(2));

  if (fullClose) {
    acc.positions.splice(idx, 1);
  } else {
    const remQty = Number((pos.qty - closeQty).toFixed(pos.qty < 10 ? 8 : 6));
    pos.qty = remQty;
    pos.marginUsedRmb = Number(Math.max(0, pos.marginUsedRmb - releasedMargin).toFixed(2));
    pos.entryFeeRmb = Number(Math.max(0, posEntryFee - releasedEntryFee).toFixed(2));
    pos.notionalRmb = Number((pos.qty * price * fxToCny).toFixed(2));
  }

  const nowIso = new Date().toISOString();
  const tradeSide = isLiquidation
    ? 'LIQUIDATE'
    : pos.side === 'LONG'
      ? 'SELL_LONG'
      : 'COVER_SHORT';

  const openedMs = new Date(pos.openedAt).getTime();
  const holdMinutes = Number.isFinite(openedMs)
    ? Math.max(1, Math.round((Date.now() - openedMs) / 60_000))
    : null;
  const roePctLive =
    releasedMargin > 0 ? Number(((recordedRealizedRmb / releasedMargin) * 100).toFixed(2)) : 0;
  const finalMfe = Number(Math.max(pos.mfePct ?? 0, roePctLive, 0).toFixed(2));
  const finalMae = Number(Math.min(pos.maePct ?? 0, roePctLive, 0).toFixed(2));

  const rCalc = calcTradeRMultiple({
    realizedPnlRmb: recordedRealizedRmb,
    notionalRmb,
    stopLossPct: pos.stopLossPct,
  });

  const fill: GlobalPaperTradeFill = {
    id: `gfill-${pos.market}-${Date.now()}-${randomUUID().slice(0, 8)}`,
    time: nowIso,
    date: getShanghaiDateStr(),
    market: pos.market,
    actor,
    strategyId: pos.strategyId ?? strategyId ?? 'trend_cta',
    orderType,
    slippageBps,
    holdMinutes,
    mfePct: finalMfe,
    maePct: finalMae,
    side: tradeSide,
    positionSide: pos.side,
    symbol: pos.symbol,
    name: pos.name,
    currency: pos.currency,
    qty: closeQty,
    price,
    leverage: pos.leverage,
    marginDeltaRmb: -releasedMargin,
    notionalRmb,
    feeRmb,
    realizedPnlRmb: recordedRealizedRmb,
    initialRiskRmb: rCalc.initialRiskRmb,
    rMultiple: rCalc.rMultiple,
    reason,
    entrySnapshot: pos.entrySnapshot,
  };
  pushGlobalTrade(acc, fill);
  appendTradeAuditLog({
    event: 'ORDER_FILLED',
    market: pos.market,
    actor,
    orderId: fill.id,
    symbol: pos.symbol,
    side: tradeSide,
    orderType,
    notionalRmb,
    price,
    gateVerdict: 'GO',
    reason: `${reason}${rCalc.rMultiple != null ? ` · ${rCalc.rMultiple >= 0 ? '+' : ''}${rCalc.rMultiple}R` : ''}`,
  });

  // Wall Street Accountability Post-Mortem & Self-Correction Update
  const roePct =
    releasedMargin > 0 ? Number(((recordedRealizedRmb / releasedMargin) * 100).toFixed(1)) : 0;
  const materialTrade =
    isLiquidation ||
    (Math.abs(roePct) >= 1.5 && Math.abs(recordedRealizedRmb) >= Math.max(500, acc.initialCapitalRmb * 0.0005));
  let verdict: PostMortemVerdict;
  let reflection: string;

  if (recordedRealizedRmb > 0) {
    if (materialTrade) {
      acc.consecutiveWins = (acc.consecutiveWins ?? 0) + 1;
      acc.consecutiveLosses = 0;
      acc.accountabilityScore = Math.min(
        120,
        (acc.accountabilityScore ?? 100) + (roePct >= 20 ? 6 : 3)
      );
      acc.kellyMultiplier =
        acc.consecutiveWins >= 3
          ? 1.15
          : acc.consecutiveWins >= 2
            ? 1.05
            : Math.max(acc.kellyMultiplier ?? 0.85, 0.9);
    }
    verdict = roePct >= 20 ? 'TARGET_HIT' : 'TRAILING_WIN';
    reflection = `判断兑现，收益 ${roePct >= 0 ? '+' : ''}${roePct}%（${recordedRealizedRmb >= 0 ? '+' : ''}¥${Math.round(recordedRealizedRmb).toLocaleString('zh-CN')}）；当前连胜 ${acc.consecutiveWins} 笔，凯利置信乘数维持 ${acc.kellyMultiplier}x。`;
  } else if (!materialTrade) {
    // Minor scratch/reversal exit: keep Kelly intact rather than locking out future sizing
    verdict = 'PROTECTED_STOP';
    reflection = `微幅反转/轮动切换平仓（${roePct}% / ¥${Math.round(recordedRealizedRmb).toLocaleString('zh-CN')}），属正常微调，不影响凯利置信乘数(${acc.kellyMultiplier ?? 1}x)。`;
  } else {
    acc.consecutiveLosses = (acc.consecutiveLosses ?? 0) + 1;
    acc.consecutiveWins = 0;
    const penalty = isLiquidation ? 15 : Math.abs(roePct) >= 25 ? 7 : 4;
    acc.accountabilityScore = Math.max(40, (acc.accountabilityScore ?? 100) - penalty);
    acc.kellyMultiplier =
      acc.consecutiveLosses >= 3 ? 0.65 : acc.consecutiveLosses === 2 ? 0.78 : 0.9;
    verdict = isLiquidation
      ? 'LIQUIDATED'
      : Math.abs(roePct) >= 25
        ? 'THESIS_FAILED'
        : 'PROTECTED_STOP';
    reflection = isLiquidation
      ? `严重失误触及强平（${roePct}%），问责扣 15 分！强制触发凯利缩仓乘数至 ${acc.kellyMultiplier}x，杜绝盲目高倍扛单。`
      : acc.consecutiveLosses >= 2
        ? `连续 ${acc.consecutiveLosses} 笔失误亏损（本次 ${roePct}%），主动问责下调凯利仓位至 ${acc.kellyMultiplier}x 并收缩杠杆，待连赢两笔再恢复权重。`
        : `执行纪律止损控制尾部损失（${roePct}%），问责微调乘数至 ${acc.kellyMultiplier}x。`;
  }

  const postMortem: AccountabilityPostMortem = {
    id: `pm-${pos.market}-${Date.now()}-${randomUUID().slice(0, 8)}`,
    time: nowIso,
    market: pos.market,
    symbol: pos.symbol,
    name: pos.name,
    sideLabel: `${pos.side === 'LONG' ? '做多' : '做空'} ${pos.leverage}x`,
    leverage: pos.leverage,
    pnlRmb: recordedRealizedRmb,
    roePct,
    verdict,
    thesis: pos.entryReason,
    reflection,
  };
  acc.postMortems = [postMortem, ...(acc.postMortems ?? [])].slice(0, 40);

  return { ok: true, fill, message: '平仓成交' };
}

export function buildAllGlobalSummaries(
  store: GlobalPaperStoreState,
  assetsByMarket: Record<GlobalMarketId, GlobalMarketAssetFactor[]>,
  fx: GlobalFxRates
): GlobalPaperStoreSummary {
  const summaries = {} as GlobalPaperStoreSummary;
  for (const m of GLOBAL_MARKET_IDS) {
    const factorMap = new Map((assetsByMarket[m] ?? []).map((a) => [a.symbol, a]));
    summaries[m] = repriceGlobalSubAccount(store.accounts[m], factorMap, fx);
  }
  return summaries;
}

/**
 * Matches working LIMIT orders and open position SL/TP bracket triggers for a global market account.
 */
export function matchPendingGlobalOrders(
  acc: GlobalSubAccountState,
  assetMap: Map<string, GlobalMarketAssetFactor>,
  fx: GlobalFxRates,
  options?: { nowMs?: number; allowTwap?: boolean }
): number {
  let filledCount = 0;
  const nowMs = options?.nowMs ?? Date.now();
  const allowTwap = options?.allowTwap !== false;
  const nowIso = new Date(nowMs).toISOString();
  const working = [...(acc.pendingOrders ?? [])];
  const stillWorking: OmsOrder[] = [];
  const nextHistory = [...(acc.orderHistory ?? [])];

  for (const ord of working) {
    if (ord.status !== 'WORKING') {
      nextHistory.unshift(ord);
      continue;
    }
    const asset = assetMap.get(ord.symbol);
    if (!asset || !asset.dataHealthy || asset.price <= 0) {
      stillWorking.push(ord);
      continue;
    }

    const livePx = asset.price;
    if (ord.orderType === 'TWAP') {
      if (!allowTwap) {
        stillWorking.push(ord);
        continue;
      }
      const intervalMs = Math.max(10, ord.twapIntervalSec ?? DEFAULT_TWAP_INTERVAL_SEC) * 1000;
      const lastSliceMs = ord.lastSliceFilledAt ? Date.parse(ord.lastSliceFilledAt) : NaN;
      if (Number.isFinite(lastSliceMs) && nowMs - lastSliceMs < intervalMs) {
        stillWorking.push(ord);
        continue;
      }
      const totalSlices = Math.max(2, ord.twapTotalSlices ?? 4);
      const filledSlices = ord.twapFilledSlices ?? 0;
      const remSlices = Math.max(1, totalSlices - filledSlices);
      const sliceMargin = (ord.marginBudgetRmb ?? 50_000) / remSlices;
      let ok = false;
      let filledPx = livePx;
      let errMsg = '';
      if (ord.side === 'BUY_LONG' || ord.side === 'SHORT_OPEN') {
        const res = openGlobalMarginPosition(acc, {
          asset,
          side: ord.side === 'BUY_LONG' ? 'LONG' : 'SHORT',
          leverage: ord.leverage ?? 2,
          marginBudgetRmb: sliceMargin,
          reason: `[TWAP拆单 ${filledSlices + 1}/${totalSlices}] ${ord.note ?? ''}`.trim(),
          actor: ord.actor,
          strategyId: ord.strategyId,
          orderType: 'TWAP',
          slippageBps: 1,
          stopLossPrice: ord.stopLossPrice,
          takeProfitPrice: ord.takeProfitPrice,
        });
        ok = res.ok;
        filledPx = res.fill?.price ?? livePx;
        errMsg = res.message;
      } else {
        const targetTotalFrac = Math.max(0.1, Math.min(1, ord.closeFraction ?? 1));
        const stepFrac = targetTotalFrac / totalSlices;
        const remainingInitFrac = Math.max(stepFrac, 1 - filledSlices * stepFrac);
        const sliceFrac = Math.min(1, stepFrac / remainingInitFrac);
        const res = closeGlobalMarginPosition(acc, {
          symbol: ord.symbol,
          price: livePx,
          fxToCny: asset.fxToCny > 0 ? asset.fxToCny : getFxToCny(asset.currency, fx),
          fraction: sliceFrac,
          reason: `[TWAP平仓拆单 ${filledSlices + 1}/${totalSlices}] ${ord.note ?? ''}`.trim(),
          actor: ord.actor,
          strategyId: ord.strategyId,
          orderType: 'TWAP',
          slippageBps: 1,
        });
        ok = res.ok;
        filledPx = res.fill?.price ?? livePx;
        errMsg = res.message;
      }
      if (ok) {
        filledCount += 1;
        const nextFilled = filledSlices + 1;
        if (nextFilled >= totalSlices) {
          nextHistory.unshift({
            ...ord,
            twapFilledSlices: nextFilled,
            lastSliceFilledAt: nowIso,
            status: 'FILLED',
            filledPrice: filledPx,
            filledAt: nowIso,
            updatedAt: nowIso,
          });
        } else {
          stillWorking.push({
            ...ord,
            twapFilledSlices: nextFilled,
            lastSliceFilledAt: nowIso,
            marginBudgetRmb: ord.marginBudgetRmb
              ? Math.max(0, ord.marginBudgetRmb - sliceMargin)
              : undefined,
            updatedAt: nowIso,
          });
        }
        appendGlobalLog(acc, {
          tag: 'ORDER',
          title: `[TWAP拆单 ${nextFilled}/${totalSlices}] ${ord.side} ${ord.symbol} @ ${filledPx}`,
          detail: `定时分片撮合完成（${nextFilled >= totalSlices ? '全部完结' : `剩余 ${totalSlices - nextFilled} 片`}）。`,
          tone: 'indigo',
        });
      } else {
        stillWorking.push({ ...ord, updatedAt: nowIso, note: errMsg || ord.note });
      }
      continue;
    }

    if (!ord.limitPrice) {
      stillWorking.push(ord);
      continue;
    }
    const shouldFill =
      (ord.side === 'BUY_LONG' && livePx <= ord.limitPrice) ||
      (ord.side === 'SELL_LONG' && livePx >= ord.limitPrice) ||
      (ord.side === 'SHORT_OPEN' && livePx >= ord.limitPrice) ||
      (ord.side === 'COVER_SHORT' && livePx <= ord.limitPrice);

    if (!shouldFill) {
      stillWorking.push(ord);
      continue;
    }

    let ok = false;
    let filledPx = livePx;
    let errMsg = '';
    if (ord.side === 'BUY_LONG' || ord.side === 'SHORT_OPEN') {
      const res = openGlobalMarginPosition(acc, {
        asset,
        side: ord.side === 'BUY_LONG' ? 'LONG' : 'SHORT',
        leverage: ord.leverage ?? 2,
        marginBudgetRmb: ord.marginBudgetRmb ?? 50_000,
        reason: `[OMS限价成交 @ ${ord.limitPrice}] ${ord.note ?? ''}`.trim(),
        actor: ord.actor,
        strategyId: ord.strategyId,
        orderType: ord.orderType,
        slippageBps: 0,
        stopLossPrice: ord.stopLossPrice,
        takeProfitPrice: ord.takeProfitPrice,
      });
      ok = res.ok;
      filledPx = res.fill?.price ?? livePx;
      errMsg = res.message;
    } else {
      const res = closeGlobalMarginPosition(acc, {
        symbol: ord.symbol,
        price: livePx,
        fxToCny: asset.fxToCny > 0 ? asset.fxToCny : getFxToCny(asset.currency, fx),
        fraction: ord.closeFraction ?? 1,
        reason: `[OMS限价平仓 @ ${ord.limitPrice}] ${ord.note ?? ''}`.trim(),
        actor: ord.actor,
        strategyId: ord.strategyId,
        orderType: ord.orderType,
        slippageBps: 0,
      });
      ok = res.ok;
      filledPx = res.fill?.price ?? livePx;
      errMsg = res.message;
    }

    if (ok) {
      filledCount += 1;
      nextHistory.unshift({
        ...ord,
        status: 'FILLED',
        filledPrice: filledPx,
        filledAt: nowIso,
        updatedAt: nowIso,
      });
      appendGlobalLog(acc, {
        tag: 'ORDER',
        title: `[OMS限价触发] ${ord.side} ${ord.symbol} @ ${filledPx}`,
        detail: `触及限价 ${ord.limitPrice} 自动成交。`,
        tone: 'indigo',
      });
    } else {
      stillWorking.push({ ...ord, updatedAt: nowIso, note: errMsg || ord.note });
    }
  }

  acc.pendingOrders = stillWorking.slice(0, 60);
  acc.orderHistory = nextHistory.slice(0, 120);

  // Check manual/bracket SL & TP triggers on open positions
  for (const pos of [...acc.positions]) {
    const asset = assetMap.get(pos.symbol);
    const livePx = asset && asset.price > 0 ? asset.price : pos.lastPrice;
    const fxToCny = asset && asset.fxToCny > 0 ? asset.fxToCny : pos.fxToCny;
    if (livePx <= 0 || fxToCny <= 0) continue;

    const hitSL =
      typeof pos.stopLossPrice === 'number' &&
      pos.stopLossPrice > 0 &&
      (pos.side === 'LONG' ? livePx <= pos.stopLossPrice : livePx >= pos.stopLossPrice);
    const hitTP =
      typeof pos.takeProfitPrice === 'number' &&
      pos.takeProfitPrice > 0 &&
      (pos.side === 'LONG' ? livePx >= pos.takeProfitPrice : livePx <= pos.takeProfitPrice);

    const peak = Math.max(pos.peakPrice || pos.avgEntryPrice, livePx);
    const trough = Math.min(pos.troughPrice || pos.avgEntryPrice, livePx);
    const trailDrawPct =
      pos.side === 'LONG'
        ? peak > 0
          ? ((peak - livePx) / peak) * 100
          : 0
        : trough > 0
          ? ((livePx - trough) / trough) * 100
          : 0;
    const hitTrail =
      typeof pos.trailingCallbackPct === 'number' &&
      pos.trailingCallbackPct > 0 &&
      trailDrawPct >= pos.trailingCallbackPct &&
      (pos.side === 'LONG' ? peak > pos.avgEntryPrice * 1.004 : trough < pos.avgEntryPrice * 0.996);

    if (!hitSL && !hitTP && !hitTrail) continue;

    const triggerLabel = hitTP
      ? `触发条件止盈价 ${pos.takeProfitPrice}`
      : hitTrail
        ? `触发追踪止损(回撤 ${trailDrawPct.toFixed(1)}% ≥ ${pos.trailingCallbackPct}%)`
        : `跌破条件止损价 ${pos.stopLossPrice}`;
    const res = closeGlobalMarginPosition(acc, {
      symbol: pos.symbol,
      price: livePx,
      fxToCny,
      fraction: 1,
      reason: hitTrail ? `[追踪止损单] ${triggerLabel}` : `[Bracket条件单] ${triggerLabel}`,
      actor: 'MANUAL',
      strategyId: pos.strategyId ?? 'manual',
      orderType: hitTrail ? 'TRAILING_STOP' : 'BRACKET',
      slippageBps: 2,
    });
    if (res.ok && res.fill) {
      filledCount += 1;
      appendGlobalLog(acc, {
        tag: hitTP ? 'ORDER' : 'RISK',
        title: `[条件单执行] ${pos.symbol} ${triggerLabel} @ ${res.fill.price}`,
        detail: `实现净盈亏 ${(res.fill.realizedPnlRmb ?? 0) >= 0 ? '+' : ''}¥${Math.round(res.fill.realizedPnlRmb ?? 0).toLocaleString('zh-CN')}`,
        tone: (res.fill.realizedPnlRmb ?? 0) >= 0 ? 'rose' : 'emerald',
      });
    }
  }

  return filledCount;
}

export function evaluateGlobalKillSwitch(
  acc: GlobalSubAccountState,
  summary: GlobalSubAccountSummary
): { triggered: boolean; reason: string | null } {
  const rc = acc.riskControls ?? createDefaultRiskControls(45);
  if (rc.killSwitchActive) {
    return { triggered: true, reason: rc.killSwitchReason ?? '组合回撤熔断已激活' };
  }
  if (rc.maxDrawdownKillPct >= 100) {
    return { triggered: false, reason: null };
  }
  const peak = Math.max(summary.peakEquityRmb, summary.initialCapitalRmb);
  const ddPct = peak > 0 ? ((peak - summary.totalEquityRmb) / peak) * 100 : 0;
  if (ddPct >= rc.maxDrawdownKillPct) {
    return {
      triggered: true,
      reason: `组合净值自峰值回撤 ${ddPct.toFixed(2)}% ≥ 熔断线 ${rc.maxDrawdownKillPct}%，已暂停新开仓`,
    };
  }
  return { triggered: false, reason: null };
}
