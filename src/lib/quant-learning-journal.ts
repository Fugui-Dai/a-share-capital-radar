import fs from 'fs';
import path from 'path';
import { getCurrentTenantId, getTenantDataDir, isCurrentTenantOwner } from './tenant-context';
import {
  buildTradeAutopsyReport,
  type TradeAutopsyReport,
} from './trade-autopsy-engine';
import {
  computeBanditPodRouting,
  computeFourDimensionalAttribution,
  evaluateNegativeIcShield,
  type BanditPodRoutingResult,
  type FourDimensionalAttributionReport,
} from './pod-bandit-router';
import {
  ALL_MARKET_TABS,
  GLOBAL_MARKET_IDS,
  GLOBAL_MARKET_META,
  type AllMarketTabId,
} from './global-markets';
import { readGlobalPaperStore } from './global-paper-trading';
import { readPaperAccount, repricePaperAccount } from './paper-trading';
import type { StrategySleeveId } from './paper-types';
import { readStrategyEvolutionStore } from './strategy-evolution';
import { getStrategyPlaybook } from './strategy-playbook';

export type LearningCadence = 'DAILY' | 'WEEKLY';

export interface LearningMarketStat {
  market: AllMarketTabId;
  label: string;
  closedCount: number;
  winRatePct: number | null;
  realizedPnlRmb: number;
  equityReturnPct: number;
  openPositions: number;
}

export interface LearningSleeveStat {
  sleeveId: StrategySleeveId;
  label: string;
  closedCount: number;
  winRatePct: number | null;
  realizedPnlRmb: number;
  avgRMultiple: number | null;
}

export interface LearningMistakeItem {
  id: string;
  category: 'PROFIT_GIVEBACK' | 'HEAVY_DRAWDOWN' | 'CHOPPY_WHIPSAW';
  categoryLabel: string;
  marketLabel: string;
  symbol: string;
  name: string;
  realizedPnlRmb: number;
  detail: string;
}

export interface LearningFactorIcItem {
  market: AllMarketTabId;
  marketLabel: string;
  factorName: string;
  ic: number;
  samples: number;
  winRatePct: number;
  avgPnlRmb: number;
}

export interface QuantLearningEntry {
  id: string;
  cadence: LearningCadence;
  periodKey: string; // YYYY-MM-DD or YYYY-Wxx
  periodLabel: string;
  generatedAt: string;
  source: 'AUTO' | 'MANUAL';
  totalClosedTrades: number;
  overallWinRatePct: number | null;
  totalRealizedPnlRmb: number;
  soldTooEarlyTotal: number;
  dodgedDropTotal: number;
  marketBreakdown: LearningMarketStat[];
  sleeveBreakdown: LearningSleeveStat[];
  mistakeBook: LearningMistakeItem[];
  factorIcRank: LearningFactorIcItem[];
  actionChecklist: string[];
  autopsyReport?: TradeAutopsyReport;
  attribution4D?: FourDimensionalAttributionReport;
  banditRouting?: BanditPodRoutingResult;
  negativeIcShields?: Array<{ market: AllMarketTabId; marketLabel: string; shields: string[] }>;
}

export interface QuantLearningJournalStore {
  version: number;
  updatedAt: string;
  entries: QuantLearningEntry[];
}

// 多租户：主机 → data/；访客 → data/users/<qr_uid>/
const journalFile = () => path.join(getTenantDataDir(), 'quant-learning-log.json');

const SLEEVE_LABELS: Record<StrategySleeveId, string> = {
  trend_cta: '趋势跟踪 CTA',
  breakout_momentum: '动量突破',
  mean_reversion: '均值回归做T',
  stealth_event: '暗盘事件潜伏',
  carry_basis: '费率基差套利',
  stat_arb_pairs: '协整配对套利',
  manual: '人工自主委托',
};

const globalForJournal = globalThis as unknown as {
  __quantLearningJournalLocks?: Map<string, Promise<void>>;
};

async function withJournalLock<T>(fn: () => Promise<T>): Promise<T> {
  const tenantId = getCurrentTenantId();
  const locks = (globalForJournal.__quantLearningJournalLocks ??= new Map());
  const prev = locks.get(tenantId) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(tenantId, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function getBeijingDateParts(date = new Date()): {
  dateStr: string;
  weekKey: string;
  hour: number;
  minute: number;
  dayOfWeek: number;
} {
  const bjMs = date.getTime() + 8 * 3600 * 1000;
  const bj = new Date(bjMs);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  const dateStr = `${y}-${m}-${d}`;

  // ISO week number
  const tmp = new Date(Date.UTC(y, bj.getUTCMonth(), bj.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const weekKey = `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;

  return {
    dateStr,
    weekKey,
    hour: bj.getUTCHours(),
    minute: bj.getUTCMinutes(),
    dayOfWeek: bj.getUTCDay(),
  };
}

function isoDateToWeekKey(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return getBeijingDateParts(new Date(dt.getTime() - 8 * 3600 * 1000)).weekKey;
}

export function loadLearningJournal(): QuantLearningJournalStore {
  try {
    const file = journalFile();
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as QuantLearningJournalStore;
      if (raw && Array.isArray(raw.entries)) {
        return raw;
      }
    }
  } catch {
    // ignore corrupt/missing file
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    entries: [],
  };
}

function saveLearningJournal(store: QuantLearningJournalStore): void {
  const file = journalFile();
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

interface UnifiedClosedTrade {
  id: string;
  market: AllMarketTabId;
  marketLabel: string;
  date: string;
  symbol: string;
  name: string;
  side: 'LONG' | 'SHORT';
  feeRmb: number;
  notionalRmb: number;
  actor: 'AI' | 'MANUAL';
  sleeveId: StrategySleeveId;
  realizedPnlRmb: number;
  rMultiple: number | null;
  holdMinutes: number | null;
  mfePct: number | null;
  maePct: number | null;
  reason: string;
}

function collectRealClosedTrades(): {
  trades: UnifiedClosedTrade[];
  marketMeta: Record<AllMarketTabId, { equityReturnPct: number; openPositions: number }>;
} {
  const summaryA = repricePaperAccount(readPaperAccount(), new Map());
  const globalStore = readGlobalPaperStore();

  const trades: UnifiedClosedTrade[] = [];
  const marketMeta = {} as Record<AllMarketTabId, { equityReturnPct: number; openPositions: number }>;

  marketMeta.A = {
    equityReturnPct: summaryA.totalReturnPct,
    openPositions: summaryA.positions.length,
  };

  for (const t of summaryA.trades ?? []) {
    if (
      (t.side === 'SELL' || t.side === 'COVER_SHORT') &&
      typeof t.realizedPnl === 'number' &&
      Number.isFinite(t.realizedPnl)
    ) {
      trades.push({
        id: `A-${t.id}`,
        market: 'A',
        marketLabel: 'A股',
        date: t.date || t.time.slice(0, 10),
        symbol: t.tsCode,
        name: t.name,
        side: t.side === 'COVER_SHORT' ? 'SHORT' : 'LONG',
        feeRmb: (t.fee ?? 0) + (t.stampDuty ?? 0),
        notionalRmb: t.amount ?? 0,
        actor: t.actor ?? 'AI',
        sleeveId: t.actor === 'MANUAL' ? 'manual' : t.strategyId ?? 'trend_cta',
        realizedPnlRmb: t.realizedPnl,
        rMultiple: typeof t.rMultiple === 'number' ? t.rMultiple : null,
        holdMinutes: typeof t.holdMinutes === 'number' ? t.holdMinutes : null,
        mfePct: typeof t.mfePct === 'number' ? t.mfePct : null,
        maePct: typeof t.maePct === 'number' ? t.maePct : null,
        reason: t.reason,
      });
    }
  }

  for (const m of GLOBAL_MARKET_IDS) {
    const g = globalStore.accounts[m];
    const eqRmb = g
      ? g.cashRmb +
        g.positions.reduce((s, p) => s + p.marginUsedRmb + p.unrealizedPnlRmb, 0)
      : 0;
    const retPct =
      g && g.initialCapitalRmb > 0
        ? ((eqRmb - g.initialCapitalRmb) / g.initialCapitalRmb) * 100
        : 0;
    marketMeta[m] = {
      equityReturnPct: retPct,
      openPositions: g?.positions.length ?? 0,
    };
    for (const tr of g?.trades ?? []) {
      if (
        (tr.side === 'SELL_LONG' || tr.side === 'COVER_SHORT') &&
        typeof tr.realizedPnlRmb === 'number' &&
        Number.isFinite(tr.realizedPnlRmb)
      ) {
        trades.push({
          id: `${m}-${tr.id}`,
          market: m,
          marketLabel: GLOBAL_MARKET_META[m].shortLabel,
          date: tr.date || tr.time.slice(0, 10),
          symbol: tr.symbol,
          name: tr.name,
          side: tr.side === 'COVER_SHORT' ? 'SHORT' : 'LONG',
          feeRmb: tr.feeRmb ?? 0,
          notionalRmb: tr.notionalRmb ?? 0,
          actor: tr.actor ?? 'AI',
          sleeveId: tr.actor === 'MANUAL' ? 'manual' : tr.strategyId ?? 'trend_cta',
          realizedPnlRmb: tr.realizedPnlRmb,
          rMultiple: typeof tr.rMultiple === 'number' ? tr.rMultiple : null,
          holdMinutes: typeof tr.holdMinutes === 'number' ? tr.holdMinutes : null,
          mfePct: typeof tr.mfePct === 'number' ? tr.mfePct : null,
          maePct: typeof tr.maePct === 'number' ? tr.maePct : null,
          reason: tr.reason,
        });
      }
    }
  }

  return { trades, marketMeta };
}

export async function generateQuantLearningEntry(
  cadence: LearningCadence,
  source: 'AUTO' | 'MANUAL' = 'MANUAL',
  overridePeriodKey?: string
): Promise<QuantLearningEntry> {
  const nowParts = getBeijingDateParts();
  const periodKey =
    overridePeriodKey ?? (cadence === 'DAILY' ? nowParts.dateStr : nowParts.weekKey);
  const periodLabel =
    cadence === 'DAILY' ? `日度复盘 ${periodKey}` : `周度复盘 ${periodKey}`;

  const { trades: allClosed, marketMeta } = collectRealClosedTrades();
  const playbook = getStrategyPlaybook();
  const evoStore = readStrategyEvolutionStore();

  const periodTrades = allClosed.filter((t) =>
    cadence === 'DAILY' ? t.date === periodKey : isoDateToWeekKey(t.date) === periodKey
  );

  // 1. 7-Market Breakdown
  const marketBreakdown: LearningMarketStat[] = ALL_MARKET_TABS.map((m) => {
    const mt = periodTrades.filter((t) => t.market === m);
    const wins = mt.filter((t) => t.realizedPnlRmb > 0).length;
    const pnl = mt.reduce((s, t) => s + t.realizedPnlRmb, 0);
    return {
      market: m,
      label: m === 'A' ? 'A股' : GLOBAL_MARKET_META[m].shortLabel,
      closedCount: mt.length,
      winRatePct: mt.length > 0 ? Math.round((wins / mt.length) * 100) : null,
      realizedPnlRmb: Math.round(pnl),
      equityReturnPct: Number((marketMeta[m]?.equityReturnPct ?? 0).toFixed(2)),
      openPositions: marketMeta[m]?.openPositions ?? 0,
    };
  });

  // 2. Strategy Sleeve Attribution
  const sleeveOrder: StrategySleeveId[] = [
    'trend_cta',
    'breakout_momentum',
    'mean_reversion',
    'stealth_event',
    'carry_basis',
    'stat_arb_pairs',
    'manual',
  ];
  const sleeveBreakdown: LearningSleeveStat[] = sleeveOrder.map((sid) => {
    const st = periodTrades.filter((t) => t.sleeveId === sid);
    const wins = st.filter((t) => t.realizedPnlRmb > 0).length;
    const pnl = st.reduce((s, t) => s + t.realizedPnlRmb, 0);
    const rVals = st.map((t) => t.rMultiple).filter((v): v is number => v !== null);
    const avgR =
      rVals.length > 0 ? Number((rVals.reduce((a, b) => a + b, 0) / rVals.length).toFixed(2)) : null;
    return {
      sleeveId: sid,
      label: SLEEVE_LABELS[sid],
      closedCount: st.length,
      winRatePct: st.length > 0 ? Math.round((wins / st.length) * 100) : null,
      realizedPnlRmb: Math.round(pnl),
      avgRMultiple: avgR,
    };
  });

  // 3. Mistake Book (MFE Giveback / Heavy MAE / Whipsaw)
  const mistakeBook: LearningMistakeItem[] = [];
  for (const t of periodTrades) {
    if (t.mfePct !== null && t.mfePct >= 3 && t.realizedPnlRmb <= 0) {
      mistakeBook.push({
        id: `gb-${t.id}`,
        category: 'PROFIT_GIVEBACK',
        categoryLabel: '高位利润回吐',
        marketLabel: t.marketLabel,
        symbol: t.symbol,
        name: t.name,
        realizedPnlRmb: Math.round(t.realizedPnlRmb),
        detail: `盘中浮盈曾达 +${t.mfePct.toFixed(1)}%，最终反亏 ¥${Math.abs(Math.round(t.realizedPnlRmb)).toLocaleString('zh-CN')}，建议收紧移动止盈回撤阈值`,
      });
    } else if (t.maePct !== null && t.maePct <= -4 && t.realizedPnlRmb < 0) {
      mistakeBook.push({
        id: `dd-${t.id}`,
        category: 'HEAVY_DRAWDOWN',
        categoryLabel: '深度扛单止损',
        marketLabel: t.marketLabel,
        symbol: t.symbol,
        name: t.name,
        realizedPnlRmb: Math.round(t.realizedPnlRmb),
        detail: `持仓最大不利偏离 MAE ${t.maePct.toFixed(1)}%，止损触发较晚（${t.reason.slice(0, 32)}）`,
      });
    } else if (t.holdMinutes !== null && t.holdMinutes < 10 && t.realizedPnlRmb < 0) {
      mistakeBook.push({
        id: `ws-${t.id}`,
        category: 'CHOPPY_WHIPSAW',
        categoryLabel: '高频震荡磨损',
        marketLabel: t.marketLabel,
        symbol: t.symbol,
        name: t.name,
        realizedPnlRmb: Math.round(t.realizedPnlRmb),
        detail: `仅持仓 ${t.holdMinutes} 分钟即亏损平仓，疑似在震荡区间频繁追涨杀跌`,
      });
    }
  }
  mistakeBook.sort((a, b) => a.realizedPnlRmb - b.realizedPnlRmb);

  // 4. Real Factor IC Ranking & Exit Calibration from Strategy Playbook
  const factorIcRank: LearningFactorIcItem[] = [];
  let soldTooEarlyTotal = 0;
  let dodgedDropTotal = 0;

  for (const m of ALL_MARKET_TABS) {
    const cal = playbook.active.exitCalibrations?.[m];
    if (cal) {
      soldTooEarlyTotal += cal.sellTooEarlyCount ?? 0;
      dodgedDropTotal += cal.goodEscapeCount ?? 0;
    }
    const sc = playbook.active.factorScorecards?.[m];
    if (!sc) continue;
    const mLabel = m === 'A' ? 'A股' : GLOBAL_MARKET_META[m].shortLabel;
    const pairs: [
      string,
      { samples: number; winRatePct: number | null; avgPnlRmb: number; icScore: number } | undefined,
    ][] = [
      ['趋势因子', sc.trend],
      ['动量因子', sc.momentum],
      ['资金/费率因子', sc.flowOrVol],
      ['宏观/快讯因子', sc.macroOrNews],
      ['高ATR风险因子', sc.highAtr],
    ];
    for (const [fName, stat] of pairs) {
      if (stat && stat.samples > 0) {
        factorIcRank.push({
          market: m,
          marketLabel: mLabel,
          factorName: fName,
          ic: Number(stat.icScore.toFixed(2)),
          samples: stat.samples,
          winRatePct: Number((stat.winRatePct ?? 0).toFixed(1)),
          avgPnlRmb: Math.round(stat.avgPnlRmb),
        });
      }
    }
  }
  factorIcRank.sort((a, b) => Math.abs(b.ic) - Math.abs(a.ic));

  // 5. Data-Driven Actionable Discipline Checklist (zero generic fluff)
  const totalClosedTrades = periodTrades.length;
  const totalWins = periodTrades.filter((t) => t.realizedPnlRmb > 0).length;
  const overallWinRatePct =
    totalClosedTrades > 0 ? Math.round((totalWins / totalClosedTrades) * 100) : null;
  const totalRealizedPnlRmb = Math.round(
    periodTrades.reduce((s, t) => s + t.realizedPnlRmb, 0)
  );

  const actionChecklist: string[] = [];
  if (totalClosedTrades === 0) {
    actionChecklist.push(
      `本周期（${periodKey}）尚无已平仓成交样本；保持当前基准权重，待积累真实平仓样本后再评估调参。`
    );
  } else {
    const worstSleeve = sleeveBreakdown
      .filter((s) => s.sleeveId !== 'manual' && s.closedCount >= 2 && s.realizedPnlRmb < 0)
      .sort((a, b) => a.realizedPnlRmb - b.realizedPnlRmb)[0];
    if (worstSleeve) {
      actionChecklist.push(
        `策略簇「${worstSleeve.label}」本周期 ${worstSleeve.closedCount} 笔净亏 ¥${Math.abs(worstSleeve.realizedPnlRmb).toLocaleString('zh-CN')}（胜率 ${worstSleeve.winRatePct ?? '--'}%），建议在策略矩阵将其权重下调 5%~10% 或提高入场阈值。`
      );
    }

    const bestSleeve = sleeveBreakdown
      .filter((s) => s.closedCount >= 2 && s.realizedPnlRmb > 0)
      .sort((a, b) => b.realizedPnlRmb - a.realizedPnlRmb)[0];
    if (bestSleeve) {
      actionChecklist.push(
        `优势策略簇「${bestSleeve.label}」本周期净赚 +¥${bestSleeve.realizedPnlRmb.toLocaleString('zh-CN')}（胜率 ${bestSleeve.winRatePct ?? '--'}%），下一周期优先保障其仓位预算。`
      );
    }

    const givebacks = mistakeBook.filter((x) => x.category === 'PROFIT_GIVEBACK').length;
    if (givebacks > 0) {
      actionChecklist.push(
        `检测到 ${givebacks} 笔高位浮盈回吐转亏单，建议对浮盈 ≥ +3% 的仓位启用保本移动止损（Breakeven Trailing Stop）。`
      );
    }

    const whipsaws = mistakeBook.filter((x) => x.category === 'CHOPPY_WHIPSAW').length;
    if (whipsaws > 0) {
      actionChecklist.push(
        `检测到 ${whipsaws} 笔 10 分钟内高频震荡止损单，建议维持最短持仓防误杀冷却（≥10m）并过滤窄幅震荡信号。`
      );
    }
  }

  if (soldTooEarlyTotal >= 4 && soldTooEarlyTotal > dodgedDropTotal * 1.6) {
    actionChecklist.push(
      `全局清仓追踪显示「卖飞 ${soldTooEarlyTotal} 次 vs 逃顶 ${dodgedDropTotal} 次」，止盈偏早，建议趋势主升阶段放宽跟踪回撤容忍度 +0.5%~1.0%。`
    );
  }

  const negIc = factorIcRank.find((f) => f.samples >= 4 && f.ic <= -0.25);
  if (negIc) {
    actionChecklist.push(
      `${negIc.marketLabel}「${negIc.factorName}」实盘 IC 为 ${negIc.ic.toFixed(2)}（${negIc.samples} 笔样本），存在明显负贡献，请等待 90 日影子回测确认后降权。`
    );
  }

  const blockedTotal = ALL_MARKET_TABS.reduce(
    (s, m) => s + Object.keys(evoStore.profiles?.[m]?.blockedSymbols ?? {}).length,
    0
  );
  if (blockedTotal > 0) {
    actionChecklist.push(
      `当前全市场共有 ${blockedTotal} 只标的处于连续止损 4H 黑名单冷却期，冷却到期前禁止重复追单。`
    );
  }

  const marketLabelsMap: Record<AllMarketTabId, string> = {
    A: 'A股',
    HK: GLOBAL_MARKET_META.HK.shortLabel,
    US: GLOBAL_MARKET_META.US.shortLabel,
    JP: GLOBAL_MARKET_META.JP.shortLabel,
    KR: GLOBAL_MARKET_META.KR.shortLabel,
    TW: GLOBAL_MARKET_META.TW.shortLabel,
    FUT: GLOBAL_MARKET_META.FUT.shortLabel,
    CRYPTO: GLOBAL_MARKET_META.CRYPTO.shortLabel,
  };
  const autopsyReport = buildTradeAutopsyReport({
    trades: periodTrades.map((t) => ({
      id: t.id,
      market: t.market,
      marketLabel: t.marketLabel,
      symbol: t.symbol,
      name: t.name,
      realizedPnlRmb: t.realizedPnlRmb,
      returnPct:
        t.realizedPnlRmb >= 0
          ? (t.mfePct ?? 0)
          : (t.maePct ?? 0),
      rMultiple: t.rMultiple,
      mfePct: t.mfePct,
      maePct: t.maePct,
      holdMinutes: t.holdMinutes,
      exitReason: t.reason,
    })),
    scorecards: playbook.active.factorScorecards,
    marketLabels: marketLabelsMap,
  });

  const attribution4D = computeFourDimensionalAttribution(
    periodTrades.map((t) => ({
      realizedPnlRmb: t.realizedPnlRmb,
      feeRmb: t.feeRmb,
      notionalRmb: t.notionalRmb,
      side: t.side,
      mfePct: t.mfePct,
      maePct: t.maePct,
      returnPct: t.realizedPnlRmb >= 0 ? (t.mfePct ?? null) : (t.maePct ?? null),
      reason: t.reason,
    }))
  );

  const negativeIcShields: Array<{
    market: AllMarketTabId;
    marketLabel: string;
    shields: string[];
  }> = [];
  for (const m of ALL_MARKET_TABS) {
    const sh = evaluateNegativeIcShield(playbook.active.factorScorecards?.[m]);
    if (sh.triggeredShields.length > 0) {
      negativeIcShields.push({
        market: m,
        marketLabel: marketLabelsMap[m],
        shields: sh.triggeredShields,
      });
    }
  }

  const banditRouting = computeBanditPodRouting({
    trades: periodTrades.map((t) => ({
      strategyId: t.sleeveId,
      realizedPnlRmb: t.realizedPnlRmb,
      rMultiple: t.rMultiple,
    })),
    regime: overallWinRatePct !== null && overallWinRatePct < 35 ? 'CHOP' : 'TREND',
  });

  return {
    id: `${cadence}-${periodKey}`,
    cadence,
    periodKey,
    periodLabel,
    generatedAt: new Date().toISOString(),
    source,
    totalClosedTrades,
    overallWinRatePct,
    totalRealizedPnlRmb,
    soldTooEarlyTotal,
    dodgedDropTotal,
    marketBreakdown,
    sleeveBreakdown,
    mistakeBook: mistakeBook.slice(0, 8),
    factorIcRank: factorIcRank.slice(0, 8),
    actionChecklist,
    autopsyReport,
    attribution4D,
    banditRouting,
    negativeIcShields,
  };
}

export async function upsertLearningEntry(
  cadence: LearningCadence,
  source: 'AUTO' | 'MANUAL' = 'MANUAL',
  overridePeriodKey?: string
): Promise<{ entry: QuantLearningEntry; store: QuantLearningJournalStore }> {
  return withJournalLock(async () => {
    const store = loadLearningJournal();
    const entry = await generateQuantLearningEntry(cadence, source, overridePeriodKey);
    const idx = store.entries.findIndex((e) => e.id === entry.id);
    if (idx >= 0) {
      store.entries[idx] = entry;
    } else {
      store.entries.unshift(entry);
    }
    store.entries = store.entries
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))
      .slice(0, 60);
    store.updatedAt = new Date().toISOString();
    saveLearningJournal(store);
    // 仅主机同步输出周期性《策略进阶诊断与代码升级建议书》，访客沙箱不碰主机 docs/
    if (isCurrentTenantOwner()) {
      try {
        const docsDir = path.join(process.cwd(), 'docs');
        if (!fs.existsSync(docsDir)) fs.mkdirSync(docsDir, { recursive: true });
        fs.writeFileSync(
          path.join(docsDir, 'STRATEGY_UPGRADE_BRIEF.md'),
          renderLearningEntryMarkdown(entry),
          'utf8'
        );
      } catch {
        // non-fatal
      }
    }
    return { entry, store };
  });
}

/**
 * Automatically archives today's Daily summary after A-share close (15:05+ BJT)
 * or current week's Weekly summary on Friday evening / weekend when real trades exist.
 */
export async function maybeAutoArchiveLearningJournal(): Promise<QuantLearningJournalStore> {
  const parts = getBeijingDateParts();
  const store = loadLearningJournal();

  const afterClose = parts.hour > 15 || (parts.hour === 15 && parts.minute >= 5);
  const dailyId = `DAILY-${parts.dateStr}`;
  const hasTodayDaily = store.entries.some((e) => e.id === dailyId);

  if (afterClose && !hasTodayDaily) {
    const { trades } = collectRealClosedTrades();
    if (trades.some((t) => t.date === parts.dateStr)) {
      const res = await upsertLearningEntry('DAILY', 'AUTO', parts.dateStr);
      return res.store;
    }
  }

  const isWeekendOrFriClose =
    parts.dayOfWeek === 0 || parts.dayOfWeek === 6 || (parts.dayOfWeek === 5 && afterClose);
  const weeklyId = `WEEKLY-${parts.weekKey}`;
  const hasThisWeek = store.entries.some((e) => e.id === weeklyId);

  if (isWeekendOrFriClose && !hasThisWeek) {
    const { trades } = collectRealClosedTrades();
    if (trades.some((t) => isoDateToWeekKey(t.date) === parts.weekKey)) {
      const res = await upsertLearningEntry('WEEKLY', 'AUTO', parts.weekKey);
      return res.store;
    }
  }

  return store;
}

export function renderLearningEntryMarkdown(entry: QuantLearningEntry): string {
  const lines: string[] = [
    `# ${entry.periodLabel} · 量化持续学习复盘报告`,
    '',
    `- **生成时间**：${entry.generatedAt}`,
    `- **触发来源**：${entry.source === 'AUTO' ? '收盘自动归档' : '手动触发复盘'}`,
    `- **平仓样本数**：${entry.totalClosedTrades} 笔`,
    `- **综合胜率**：${entry.overallWinRatePct !== null ? `${entry.overallWinRatePct}%` : '--'}`,
    `- **已实现净盈亏**：${entry.totalRealizedPnlRmb >= 0 ? '+' : ''}¥${entry.totalRealizedPnlRmb.toLocaleString('zh-CN')}`,
    `- **清仓校准统计**：卖飞 ${entry.soldTooEarlyTotal} 次 / 逃顶 ${entry.dodgedDropTotal} 次`,
    '',
    '## 一、8 市场真实战绩拆解',
    '| 市场 | 平仓数 | 胜率 | 已实现盈亏 | 累计收益率 | 当前持仓 |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...entry.marketBreakdown.map(
      (m) =>
        `| ${m.label} | ${m.closedCount} | ${m.winRatePct !== null ? `${m.winRatePct}%` : '--'} | ${m.realizedPnlRmb >= 0 ? '+' : ''}¥${m.realizedPnlRmb.toLocaleString('zh-CN')} | ${m.equityReturnPct >= 0 ? '+' : ''}${m.equityReturnPct.toFixed(2)}% | ${m.openPositions} |`
    ),
    '',
    '## 二、策略簇归因（AI 策略 vs 人工自主）',
    '| 策略簇 | 平仓数 | 胜率 | 已实现盈亏 | 均 R 倍数 |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...entry.sleeveBreakdown.map(
      (s) =>
        `| ${s.label} | ${s.closedCount} | ${s.winRatePct !== null ? `${s.winRatePct}%` : '--'} | ${s.realizedPnlRmb >= 0 ? '+' : ''}¥${s.realizedPnlRmb.toLocaleString('zh-CN')} | ${s.avgRMultiple !== null ? `${s.avgRMultiple}R` : '--'} |`
    ),
    '',
    '## 三、实盘错题本（利润回吐 / 扛单 / 震荡磨损）',
    ...(entry.mistakeBook.length > 0
      ? entry.mistakeBook.map(
          (mk) =>
            `- **[${mk.categoryLabel}] ${mk.marketLabel} ${mk.name} (${mk.symbol})**：¥${mk.realizedPnlRmb.toLocaleString('zh-CN')} — ${mk.detail}`
        )
      : ['- 本周期未触发高位回吐、重度扛单或高频震荡错题记录。']),
    '',
    '## 四、真实因子 IC 贡献排行',
    ...(entry.factorIcRank.length > 0
      ? [
          '| 市场 | 因子 | 样本数 | 真实 IC | 胜率 | 笔均盈亏 |',
          '| --- | --- | ---: | ---: | ---: | ---: |',
          ...entry.factorIcRank.map(
            (f) =>
              `| ${f.marketLabel} | ${f.factorName} | ${f.samples} | ${f.ic >= 0 ? '+' : ''}${f.ic.toFixed(2)} | ${f.winRatePct}% | ${f.avgPnlRmb >= 0 ? '+' : ''}¥${f.avgPnlRmb.toLocaleString('zh-CN')} |`
          ),
        ]
      : ['- 当前尚无足够实盘平仓因子 IC 样本。']),
    '',
    '## 五、下一阶段可执行纪律清单',
    ...entry.actionChecklist.map((item, idx) => `${idx + 1}. ${item}`),
    '',
    ...(entry.autopsyReport
      ? [
          '## 六、6 维错题归因与双层升级提案',
          '| 归因标签 | 笔数 | 占比 | 净盈亏 |',
          '| --- | ---: | ---: | ---: |',
          ...entry.autopsyReport.buckets.map(
            (b) =>
              `| ${b.label} | ${b.count} | ${b.sharePct}% | ${b.netPnlRmb >= 0 ? '+' : ''}¥${b.netPnlRmb.toLocaleString('zh-CN')} |`
          ),
          '',
          '### 分层升级建议（Layer 1 自动参数调优 vs Layer 2 代码/新因子迭代）',
          ...entry.autopsyReport.proposals.map(
            (p) =>
              `- **[${p.priority} · ${p.layer === 'LAYER2_CODE' ? 'Layer 2 代码升级' : 'Layer 1 参数调优'}] ${p.title}**：${p.evidence} → ${p.action}`
          ),
          '',
          '### 可直接发给 AI 程序员的下一轮升级提示词',
          '```text',
          entry.autopsyReport.aiUpgradePrompt,
          '```',
          '',
        ]
      : []),
    ...(entry.attribution4D
      ? [
          '## 七、华尔街四维机构归因与 Online Bandit 多策略路由',
          `- **方向 Beta 拆解**：多头 ¥${entry.attribution4D.longPnlRmb.toLocaleString('zh-CN')} / 空头 ¥${entry.attribution4D.shortPnlRmb.toLocaleString('zh-CN')}（${entry.attribution4D.directionalTiltLabel}）`,
          `- **执行摩擦损耗**：手续费+滑点估算 ¥${entry.attribution4D.executionFrictionRmb.toLocaleString('zh-CN')}${entry.attribution4D.frictionDragPctOfGross !== null ? `（占毛收益 ${entry.attribution4D.frictionDragPctOfGross}%）` : ''}`,
          `- **止盈止损效率**：MFE 捕获率 ${entry.attribution4D.avgMfeCapturePct !== null ? `${entry.attribution4D.avgMfeCapturePct}%` : '--'} · 噪波洗损占比 ${entry.attribution4D.whipsawLossRatePct !== null ? `${entry.attribution4D.whipsawLossRatePct}%` : '--'} · 纯 Alpha 质量分 ${entry.attribution4D.alphaQualityScore}/100`,
          `- **诊断结论**：${entry.attribution4D.diagnosis}`,
          '',
        ]
      : []),
    ...(entry.banditRouting
      ? [
          '### Online Bandit 子策略 Pod 实时资金路由权重',
          '| 策略 Pod | 样本 | 胜率 | 均R期望 | 建议权重 | 实时缩放 | 路由说明 |',
          '| --- | ---: | ---: | ---: | ---: | ---: | --- |',
          ...entry.banditRouting.summaryList.map(
            (p) =>
              `| ${p.label} | ${p.samples} | ${p.winRatePct !== null ? `${p.winRatePct}%` : '--'} | ${p.expectancyR !== null ? `${p.expectancyR}R` : '--'} | ${p.targetWeightPct}% | ${p.sizingMultiplier.toFixed(2)}x | ${p.note} |`
          ),
          '',
        ]
      : []),
    ...(entry.negativeIcShields && entry.negativeIcShields.length > 0
      ? [
          '### 负 IC 因子自动熔断保护（实时降权）',
          ...entry.negativeIcShields.map(
            (s) => `- **${s.marketLabel}**：${s.shields.join('；')}`
          ),
          '',
        ]
      : []),
  ];
  return lines.join('\n');
}
