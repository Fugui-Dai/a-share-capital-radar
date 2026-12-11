import fs from 'fs';
import path from 'path';
import { getCurrentTenantId, getTenantDataDir, isCurrentTenantOwner } from './tenant-context';
import { withFileLock, isLockHeldByCurrentContext, FileLockReentrancyError } from './file-lock';
import type { GlobalMarketId } from './global-markets';
import type { GlobalPaperTradeFill, GlobalSubAccountState } from './global-paper-types';
import type { PaperAccountState, PaperTradeFill, TradeFactorSnapshot } from './paper-types';
import {
  DEFAULT_MULTIPLIER,
  evolvePlaybookFactorMultipliers as evolvePlaybookFactorMultipliersShared,
  getStrategyPlaybook,
  proposeCandidateMultipliersFromScorecard,
  recordShadowValidationOutcome as recordShadowValidationOutcomeShared,
  rollbackPlaybookToBaseline as rollbackPlaybookToBaselineShared,
  syncStrategyFactorsMarkdown as syncStrategyFactorsMarkdownShared,
  type ExitCalibrationState,
  type FactorPerformanceStat,
  type MarketFactorScorecard,
  type RegimeBucketKey,
  type ShadowValidationSummary,
} from './strategy-playbook';

export type EvolutionMarketId = 'A' | GlobalMarketId;

// 多租户：strategy-playbook.json 与 docs/STRATEGY_FACTORS.md 为主机共享生产参数，
// 访客沙箱只演化自己的 strategy-evolution.json，绝不改写主机共享策略文件。
function evolvePlaybookFactorMultipliers(
  ...args: Parameters<typeof evolvePlaybookFactorMultipliersShared>
): ReturnType<typeof evolvePlaybookFactorMultipliersShared> {
  if (!isCurrentTenantOwner()) return { playbook: getStrategyPlaybook(), deltaNote: null };
  return evolvePlaybookFactorMultipliersShared(...args);
}
function recordShadowValidationOutcome(
  ...args: Parameters<typeof recordShadowValidationOutcomeShared>
): void {
  if (!isCurrentTenantOwner()) return;
  recordShadowValidationOutcomeShared(...args);
}
function rollbackPlaybookToBaseline(
  ...args: Parameters<typeof rollbackPlaybookToBaselineShared>
): ReturnType<typeof rollbackPlaybookToBaselineShared> {
  if (!isCurrentTenantOwner()) return getStrategyPlaybook();
  return rollbackPlaybookToBaselineShared(...args);
}
function syncStrategyFactorsMarkdown(
  ...args: Parameters<typeof syncStrategyFactorsMarkdownShared>
): void {
  if (!isCurrentTenantOwner()) return;
  syncStrategyFactorsMarkdownShared(...args);
}

export interface SymbolCooldownEntry {
  untilIso: string;
  losses: number;
  netPnlRmb: number;
  reason: string;
}

export interface EvolutionMutationLog {
  id: string;
  time: string;
  trigger: string;
  changes: string[];
  sampleCount: number;
  winRatePct: number | null;
}

export interface EvolvedMarketStrategyProfile {
  market: EvolutionMarketId;
  strategyFile: string;
  minScoreDelta: number;
  longPenalty: number;
  shortPenalty: number;
  leverageScale: number;
  maxLongRsi: number;
  minShortRsi: number;
  atrHardCapPct: number;
  minHoldMinutes: number;
  resetWatermarkIso?: string | null;
  blockedSymbols: Record<string, SymbolCooldownEntry>;
  recentSampleCount: number;
  recentWinRatePct: number | null;
  recentProfitFactor: number | null;
  recentRealizedRmb: number;
  lastEvolvedAt: string | null;
  evolutionHistory: EvolutionMutationLog[];
}

export interface StrategyEvolutionStore {
  version: number;
  dataFile: string;
  profiles: Record<EvolutionMarketId, EvolvedMarketStrategyProfile>;
  updatedAt: string;
}

// 多租户：主机 → data/；访客 → data/users/<qr_uid>/
const evolutionFile = () => path.join(getTenantDataDir(), 'strategy-evolution.json');
const ALL_MARKET_IDS: EvolutionMarketId[] = ['A', 'HK', 'US', 'JP', 'KR', 'TW', 'FUT', 'CRYPTO'];

const STRATEGY_SOURCE_MAP: Record<EvolutionMarketId, string> = {
  A: 'src/lib/quant-trader.ts + src/lib/paper-trading.ts',
  HK: 'src/lib/global-quant-trader.ts + src/lib/global-paper-trading.ts',
  US: 'src/lib/global-quant-trader.ts + src/lib/global-paper-trading.ts',
  JP: 'src/lib/global-quant-trader.ts + src/lib/global-paper-trading.ts',
  KR: 'src/lib/global-quant-trader.ts + src/lib/global-paper-trading.ts',
  TW: 'src/lib/global-quant-trader.ts + src/lib/global-paper-trading.ts',
  FUT: 'src/lib/global-quant-trader.ts + src/lib/global-paper-trading.ts',
  CRYPTO: 'src/lib/global-quant-trader.ts + src/lib/global-paper-trading.ts',
};

export function createDefaultMarketProfile(
  market: EvolutionMarketId
): EvolvedMarketStrategyProfile {
  return {
    market,
    strategyFile: STRATEGY_SOURCE_MAP[market],
    minScoreDelta: 0,
    longPenalty: 0,
    shortPenalty: 0,
    leverageScale: 1.0,
    maxLongRsi: 70,
    minShortRsi: 30,
    atrHardCapPct: market === 'CRYPTO' ? 16 : 12,
    minHoldMinutes: 5,
    resetWatermarkIso: null,
    blockedSymbols: {},
    recentSampleCount: 0,
    recentWinRatePct: null,
    recentProfitFactor: null,
    recentRealizedRmb: 0,
    lastEvolvedAt: null,
    evolutionHistory: [],
  };
}

function createDefaultStore(): StrategyEvolutionStore {
  const profiles = {} as Record<EvolutionMarketId, EvolvedMarketStrategyProfile>;
  for (const m of ALL_MARKET_IDS) {
    profiles[m] = createDefaultMarketProfile(m);
  }
  return {
    version: 1,
    dataFile: 'data/strategy-evolution.json',
    profiles,
    updatedAt: new Date().toISOString(),
  };
}

function normalizeProfile(
  market: EvolutionMarketId,
  raw: Partial<EvolvedMarketStrategyProfile> | undefined
): EvolvedMarketStrategyProfile {
  const base = createDefaultMarketProfile(market);
  if (!raw || typeof raw !== 'object') return base;
  const nowMs = Date.now();
  const cleanBlocked: Record<string, SymbolCooldownEntry> = {};
  if (raw.blockedSymbols && typeof raw.blockedSymbols === 'object') {
    for (const [sym, entry] of Object.entries(raw.blockedSymbols)) {
      if (!entry || typeof entry !== 'object') continue;
      const untilMs = new Date(entry.untilIso).getTime();
      if (Number.isFinite(untilMs) && untilMs > nowMs) {
        cleanBlocked[sym] = entry;
      }
    }
  }
  return {
    ...base,
    strategyFile: STRATEGY_SOURCE_MAP[market],
    minScoreDelta: typeof raw.minScoreDelta === 'number' ? raw.minScoreDelta : base.minScoreDelta,
    longPenalty: typeof raw.longPenalty === 'number' ? raw.longPenalty : base.longPenalty,
    shortPenalty: typeof raw.shortPenalty === 'number' ? raw.shortPenalty : base.shortPenalty,
    leverageScale: typeof raw.leverageScale === 'number' ? raw.leverageScale : base.leverageScale,
    maxLongRsi: typeof raw.maxLongRsi === 'number' ? raw.maxLongRsi : base.maxLongRsi,
    minShortRsi: typeof raw.minShortRsi === 'number' ? raw.minShortRsi : base.minShortRsi,
    atrHardCapPct: typeof raw.atrHardCapPct === 'number' ? raw.atrHardCapPct : base.atrHardCapPct,
    minHoldMinutes: typeof raw.minHoldMinutes === 'number' ? raw.minHoldMinutes : base.minHoldMinutes,
    resetWatermarkIso: typeof raw.resetWatermarkIso === 'string' ? raw.resetWatermarkIso : null,
    blockedSymbols: cleanBlocked,
    recentSampleCount: typeof raw.recentSampleCount === 'number' ? raw.recentSampleCount : 0,
    recentWinRatePct: typeof raw.recentWinRatePct === 'number' ? raw.recentWinRatePct : null,
    recentProfitFactor: typeof raw.recentProfitFactor === 'number' ? raw.recentProfitFactor : null,
    recentRealizedRmb: typeof raw.recentRealizedRmb === 'number' ? raw.recentRealizedRmb : 0,
    lastEvolvedAt: typeof raw.lastEvolvedAt === 'string' ? raw.lastEvolvedAt : null,
    evolutionHistory: Array.isArray(raw.evolutionHistory) ? raw.evolutionHistory.slice(0, 15) : [],
  };
}

export function readStrategyEvolutionStore(): StrategyEvolutionStore {
  try {
    const file = evolutionFile();
    if (!fs.existsSync(file)) return createDefaultStore();
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<StrategyEvolutionStore>;
    const profiles = {} as Record<EvolutionMarketId, EvolvedMarketStrategyProfile>;
    for (const m of ALL_MARKET_IDS) {
      profiles[m] = normalizeProfile(m, parsed?.profiles?.[m]);
    }
    return {
      version: 1,
      dataFile: 'data/strategy-evolution.json',
      profiles,
      updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return gEvo.__evoLastGoodStores?.get(getCurrentTenantId()) ?? createDefaultStore();
  }
}

const gEvo = globalThis as unknown as {
  __evoLastGoodStores?: Map<string, StrategyEvolutionStore>;
  __evoLockQueues?: Map<string, Promise<unknown>>;
};

export async function withEvolutionLock<T>(fn: () => Promise<T> | T): Promise<T> {
  // 同上下文重入会在 await prev 处永久自锁，直接拒绝
  if (isLockHeldByCurrentContext('strategy-evolution')) {
    throw new FileLockReentrancyError('strategy-evolution');
  }
  const tenantId = getCurrentTenantId();
  const queues = (gEvo.__evoLockQueues ??= new Map());
  const prev = queues.get(tenantId) ?? Promise.resolve();
  let resolveNext!: () => void;
  const barrier = new Promise<void>((res) => {
    resolveNext = res;
  });
  const chained = prev.then(() => barrier);
  queues.set(tenantId, chained);
  await prev;
  const lockDir = getTenantDataDir();
  try {
    return await withFileLock('strategy-evolution', fn, lockDir);
  } finally {
    resolveNext();
  }
}

export function writeStrategyEvolutionStore(store: StrategyEvolutionStore): void {
  const file = evolutionFile();
  const next: StrategyEvolutionStore = {
    version: 1,
    dataFile: 'data/strategy-evolution.json',
    profiles: store.profiles,
    updatedAt: new Date().toISOString(),
  };
  (gEvo.__evoLastGoodStores ??= new Map()).set(getCurrentTenantId(), next);
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const tmpFile = `${file}.${suffix}`;
  fs.writeFileSync(tmpFile, JSON.stringify(next, null, 2), 'utf-8');
  try {
    fs.renameSync(tmpFile, file);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EPERM' || code === 'EACCES' || code === 'EXDEV') {
      fs.copyFileSync(tmpFile, file);
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        // ignore temp cleanup error on Windows
      }
    } else {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore
      }
      throw err;
    }
  }
}

interface ClosedTradeObs {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  pnlRmb: number;
  time: string;
  reason: string;
  snapshot?: TradeFactorSnapshot;
}

function parseLegacyAtrFromReason(reason: string): number | null {
  const m = reason.match(/ATR\s*([\d.]+)%/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function buildFactorPerformanceStat(
  items: { signal: number; pnlRmb: number }[]
): FactorPerformanceStat {
  if (items.length === 0) {
    return { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 };
  }
  let wins = 0;
  let sumPnl = 0;
  for (const it of items) {
    if (it.pnlRmb > 0) wins += 1;
    sumPnl += it.pnlRmb;
  }
  const winRatePct = Number(((wins / items.length) * 100).toFixed(1));
  const avgPnlRmb = Number((sumPnl / items.length).toFixed(2));

  // Pearson correlation between factor intensity & signed return outcome as IC proxy
  let icScore = 0;
  if (items.length >= 4) {
    const meanX = items.reduce((s, x) => s + x.signal, 0) / items.length;
    const meanY = items.reduce((s, x) => s + Math.sign(x.pnlRmb), 0) / items.length;
    let num = 0;
    let denX = 0;
    let denY = 0;
    for (const x of items) {
      const dx = x.signal - meanX;
      const dy = Math.sign(x.pnlRmb) - meanY;
      num += dx * dy;
      denX += dx * dx;
      denY += dy * dy;
    }
    const den = Math.sqrt(denX * denY);
    if (den > 1e-6) {
      icScore = Number(Math.max(-1, Math.min(1, num / den)).toFixed(2));
    } else {
      icScore = Number(Math.max(-1, Math.min(1, (winRatePct - 50) / 50)).toFixed(2));
    }
  } else {
    icScore = Number(Math.max(-1, Math.min(1, (winRatePct - 50) / 50)).toFixed(2));
  }

  return { samples: items.length, winRatePct, avgPnlRmb, icScore };
}

export function computeFactorScorecard(closed: ClosedTradeObs[]): MarketFactorScorecard {
  const recent = closed.slice(0, 60);
  const trendObs: { signal: number; pnlRmb: number }[] = [];
  const momObs: { signal: number; pnlRmb: number }[] = [];
  const flowObs: { signal: number; pnlRmb: number }[] = [];
  const macObs: { signal: number; pnlRmb: number }[] = [];
  const highAtrObs: { signal: number; pnlRmb: number }[] = [];

  for (const t of recent) {
    const sn = t.snapshot;
    if (sn) {
      if (typeof sn.trendScore === 'number' && sn.trendScore !== 0) {
        trendObs.push({ signal: sn.trendScore, pnlRmb: t.pnlRmb });
      }
      if (typeof sn.momentumScore === 'number' && sn.momentumScore !== 0) {
        momObs.push({ signal: sn.momentumScore, pnlRmb: t.pnlRmb });
      }
      if (typeof sn.flowOrVolScore === 'number' && sn.flowOrVolScore !== 0) {
        flowObs.push({ signal: sn.flowOrVolScore, pnlRmb: t.pnlRmb });
      }
      if (typeof sn.macroOrNewsScore === 'number' && sn.macroOrNewsScore !== 0) {
        macObs.push({ signal: sn.macroOrNewsScore, pnlRmb: t.pnlRmb });
      }
    }
    const atr = sn?.atr14Pct ?? parseLegacyAtrFromReason(t.reason);
    if (atr !== null && atr >= 7.0) {
      highAtrObs.push({ signal: atr, pnlRmb: t.pnlRmb });
    }
  }

  return {
    trend: buildFactorPerformanceStat(trendObs),
    momentum: buildFactorPerformanceStat(momObs),
    flowOrVol: buildFactorPerformanceStat(flowObs),
    macroOrNews: buildFactorPerformanceStat(macObs),
    highAtr: buildFactorPerformanceStat(highAtrObs),
    updatedAt: new Date().toISOString(),
  };
}

export function computeExitCalibrationFromVerdicts(
  prev: ExitCalibrationState | undefined,
  verdicts: { verdict: 'GOOD_ESCAPE' | 'MISSED_RALLY' | 'FLAT_EXIT' | null }[]
): ExitCalibrationState {
  let sellTooEarlyCount = 0;
  let goodEscapeCount = 0;
  for (const v of verdicts) {
    if (v.verdict === 'MISSED_RALLY') sellTooEarlyCount += 1;
    else if (v.verdict === 'GOOD_ESCAPE') goodEscapeCount += 1;
  }
  const total = sellTooEarlyCount + goodEscapeCount;
  let trailingDropAdjustPct = prev?.trailingDropAdjustPct ?? 0;
  let stopLossAdjustPct = prev?.stopLossAdjustPct ?? 0;

  if (total >= 3) {
    const missRate = sellTooEarlyCount / total;
    if (missRate >= 0.6) {
      trailingDropAdjustPct = 1.2;
      stopLossAdjustPct = 0.4;
    } else if (missRate >= 0.45 && sellTooEarlyCount > goodEscapeCount) {
      trailingDropAdjustPct = 0.6;
    } else if (goodEscapeCount >= sellTooEarlyCount + 2) {
      trailingDropAdjustPct = Math.max(-0.5, trailingDropAdjustPct - 0.3);
    }
  }

  return {
    trailingDropAdjustPct: Number(trailingDropAdjustPct.toFixed(2)),
    stopLossAdjustPct: Number(stopLossAdjustPct.toFixed(2)),
    sellTooEarlyCount,
    goodEscapeCount,
    updatedAt: new Date().toISOString(),
  };
}

function computeNextProfile(
  market: EvolutionMarketId,
  prev: EvolvedMarketStrategyProfile,
  closed: ClosedTradeObs[]
): { next: EvolvedMarketStrategyProfile; mutated: boolean } {
  const recent = closed.slice(0, 45);
  if (recent.length === 0) {
    if (prev.minHoldMinutes !== 5 && prev.recentSampleCount === 0) {
      return {
        next: { ...prev, minHoldMinutes: 5 },
        mutated: true,
      };
    }
    return { next: prev, mutated: false };
  }

  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let netTotal = 0;
  let longWins = 0;
  let longTotal = 0;
  let longNet = 0;
  let shortWins = 0;
  let shortTotal = 0;
  let shortNet = 0;
  let churnCount = 0;

  const bySymbol = new Map<string, { losses: number; net: number; latestTime: string }>();
  const nowMs = Date.now();
  const dayAgoMs = nowMs - 24 * 3600_000;

  for (const t of recent) {
    netTotal += t.pnlRmb;
    if (t.pnlRmb > 0) {
      wins += 1;
      grossWin += t.pnlRmb;
    } else if (t.pnlRmb < 0) {
      grossLoss += Math.abs(t.pnlRmb);
    }

    if (t.direction === 'LONG') {
      longTotal += 1;
      longNet += t.pnlRmb;
      if (t.pnlRmb > 0) longWins += 1;
    } else {
      shortTotal += 1;
      shortNet += t.pnlRmb;
      if (t.pnlRmb > 0) shortWins += 1;
    }

    if (t.reason.includes('聚焦淘汰') || t.reason.includes('体制降压')) {
      churnCount += 1;
    }

    const tMs = new Date(t.time).getTime();
    if (Number.isFinite(tMs) && tMs >= dayAgoMs) {
      const cur = bySymbol.get(t.symbol) ?? { losses: 0, net: 0, latestTime: t.time };
      if (t.pnlRmb < 0) cur.losses += 1;
      cur.net += t.pnlRmb;
      if (t.time > cur.latestTime) cur.latestTime = t.time;
      bySymbol.set(t.symbol, cur);
    }
  }

  const sampleCount = recent.length;
  const winRatePct = Number(((wins / sampleCount) * 100).toFixed(1));
  const profitFactor =
    grossLoss > 0
      ? Number((grossWin / grossLoss).toFixed(2))
      : grossWin > 0
        ? 3.0
        : 0;

  // Deterministic policy mutation from realized trade attribution
  let minScoreDelta = 0;
  let leverageScale = 1.0;
  let maxLongRsi = 70;
  let minShortRsi = 30;
  let atrHardCapPct = market === 'CRYPTO' ? 16 : 12;
  let minHoldMinutes = 5;

  if (sampleCount >= 6) {
    if (winRatePct < 36 || profitFactor < 0.7) {
      minScoreDelta = 8;
      leverageScale = 0.68;
      maxLongRsi = 66;
      minShortRsi = 34;
      atrHardCapPct = market === 'CRYPTO' ? 12 : 8.5;
    } else if (winRatePct < 46 || profitFactor < 0.95) {
      minScoreDelta = 4;
      leverageScale = 0.82;
      maxLongRsi = 68;
      minShortRsi = 32;
      atrHardCapPct = market === 'CRYPTO' ? 14 : 10;
    } else if (winRatePct >= 62 && profitFactor >= 1.45) {
      minScoreDelta = -2;
      leverageScale = 1.08;
      maxLongRsi = 72;
      minShortRsi = 28;
    }
  }

  if (churnCount >= 4) {
    minHoldMinutes = Math.min(12, 5 + Math.min(7, churnCount));
  }

  let longPenalty = 0;
  if (longTotal >= 4 && longWins / longTotal < 0.35 && longNet < 0) {
    longPenalty = longWins / longTotal < 0.25 ? 8 : 5;
  }

  let shortPenalty = 0;
  if (shortTotal >= 4 && shortWins / shortTotal < 0.35 && shortNet < 0) {
    shortPenalty = shortWins / shortTotal < 0.25 ? 8 : 5;
  }

  const nextBlocked: Record<string, SymbolCooldownEntry> = { ...prev.blockedSymbols };
  for (const [sym, info] of bySymbol.entries()) {
    if (info.losses >= 2 && info.net < -200) {
      const latestMs = new Date(info.latestTime).getTime();
      const cooldownUntilMs = (Number.isFinite(latestMs) ? latestMs : nowMs) + 4 * 3600_000;
      if (cooldownUntilMs > nowMs) {
        nextBlocked[sym] = {
          untilIso: new Date(cooldownUntilMs).toISOString(),
          losses: info.losses,
          netPnlRmb: Math.round(info.net),
          reason: `24H内连续止损 ${info.losses} 笔（净亏 ¥${Math.round(Math.abs(info.net))}），自动熔断拉黑4小时`,
        };
      }
    }
  }

  const changes: string[] = [];
  if (minScoreDelta !== prev.minScoreDelta) {
    changes.push(
      `开仓评分修正 ${prev.minScoreDelta >= 0 ? `+${prev.minScoreDelta}` : prev.minScoreDelta} → ${minScoreDelta >= 0 ? `+${minScoreDelta}` : minScoreDelta}分`
    );
  }
  if (longPenalty !== prev.longPenalty) {
    changes.push(`做多方向惩罚 ${prev.longPenalty} → ${longPenalty}分`);
  }
  if (shortPenalty !== prev.shortPenalty) {
    changes.push(`做空方向惩罚 ${prev.shortPenalty} → ${shortPenalty}分`);
  }
  if (Math.abs(leverageScale - prev.leverageScale) >= 0.04) {
    changes.push(`自适应杠杆缩放 ${prev.leverageScale.toFixed(2)}x → ${leverageScale.toFixed(2)}x`);
  }
  if (atrHardCapPct !== prev.atrHardCapPct) {
    changes.push(`高波动ATR警戒线 ${prev.atrHardCapPct}% → ${atrHardCapPct}%`);
  }
  if (minHoldMinutes !== prev.minHoldMinutes) {
    changes.push(`防高频自杀最短持仓保护 ${prev.minHoldMinutes}m → ${minHoldMinutes}m`);
  }
  const newlyBlocked = Object.keys(nextBlocked).filter((s) => !prev.blockedSymbols[s]);
  if (newlyBlocked.length > 0) {
    changes.push(`自动拉黑连续亏损标的: ${newlyBlocked.slice(0, 6).join(', ')}`);
  }

  const nextHistory = [...prev.evolutionHistory];
  const nowIso = new Date().toISOString();
  if (changes.length > 0) {
    nextHistory.unshift({
      id: `evo-${market}-${Date.now()}`,
      time: nowIso,
      trigger: `近 ${sampleCount} 笔平仓归因：胜率 ${winRatePct}% · 盈亏比 ${profitFactor} · 净盈亏 ¥${Math.round(netTotal)}`,
      changes,
      sampleCount,
      winRatePct,
    });
  }

  const next: EvolvedMarketStrategyProfile = {
    market,
    strategyFile: STRATEGY_SOURCE_MAP[market],
    minScoreDelta,
    longPenalty,
    shortPenalty,
    leverageScale,
    maxLongRsi,
    minShortRsi,
    atrHardCapPct,
    minHoldMinutes,
    resetWatermarkIso: prev.resetWatermarkIso ?? null,
    blockedSymbols: nextBlocked,
    recentSampleCount: sampleCount,
    recentWinRatePct: winRatePct,
    recentProfitFactor: profitFactor,
    recentRealizedRmb: Number(netTotal.toFixed(2)),
    lastEvolvedAt: changes.length > 0 ? nowIso : prev.lastEvolvedAt ?? nowIso,
    evolutionHistory: nextHistory.slice(0, 15),
  };

  return {
    next,
    mutated:
      changes.length > 0 ||
      prev.recentSampleCount !== next.recentSampleCount ||
      prev.lastEvolvedAt === null,
  };
}

export function syncGlobalMarketEvolution(
  market: GlobalMarketId,
  account: GlobalSubAccountState,
  options?: {
    regimeBucket?: RegimeBucketKey;
    exitVerdicts?: { verdict: 'GOOD_ESCAPE' | 'MISSED_RALLY' | 'FLAT_EXIT' | null }[];
  }
): EvolvedMarketStrategyProfile {
  const store = readStrategyEvolutionStore();
  const prev = store.profiles[market] ?? createDefaultMarketProfile(market);
  const openReasonBySym = new Map<string, string>();
  const openSnapBySym = new Map<string, TradeFactorSnapshot>();
  for (const t of account.trades ?? []) {
    if (t.realizedPnlRmb === null) {
      if (!openReasonBySym.has(t.symbol)) openReasonBySym.set(t.symbol, t.reason);
      if (t.entrySnapshot && !openSnapBySym.has(t.symbol)) openSnapBySym.set(t.symbol, t.entrySnapshot);
    }
  }
  const wm = prev.resetWatermarkIso;
  const closed: ClosedTradeObs[] = (account.trades ?? [])
    .filter(
      (t: GlobalPaperTradeFill) =>
        t.realizedPnlRmb !== null && (!wm || t.time >= wm)
    )
    .map((t) => ({
      symbol: t.symbol,
      direction: t.positionSide,
      pnlRmb: t.realizedPnlRmb ?? 0,
      time: t.time,
      reason: `${t.reason} ${openReasonBySym.get(t.symbol) ?? ''}`,
      snapshot: t.entrySnapshot ?? openSnapBySym.get(t.symbol),
    }));
  const scorecard = computeFactorScorecard(closed);
  const pbNow = getStrategyPlaybook().active;
  const exitCal = options?.exitVerdicts
    ? computeExitCalibrationFromVerdicts(pbNow.exitCalibrations[market], options.exitVerdicts)
    : undefined;

  const { next, mutated } = computeNextProfile(market, prev, closed);
  if (mutated || options?.exitVerdicts) {
    const { deltaNote } = evolvePlaybookFactorMultipliers(
      market,
      {
        sampleCount: next.recentSampleCount,
        winRatePct: next.recentWinRatePct,
        profitFactor: next.recentProfitFactor,
        regimeBucket: options?.regimeBucket,
      },
      scorecard,
      exitCal,
      { ...store.profiles, [market]: next }
    );
    if (deltaNote) {
      if (next.evolutionHistory[0]) {
        next.evolutionHistory[0] = {
          ...next.evolutionHistory[0],
          changes: [...next.evolutionHistory[0].changes, deltaNote],
        };
      } else {
        next.evolutionHistory.unshift({
          id: `evo-pb-${market}-${Date.now()}`,
          time: new Date().toISOString(),
          trigger: `近 ${next.recentSampleCount} 笔闭环因子权重微调`,
          changes: [deltaNote],
          sampleCount: next.recentSampleCount,
          winRatePct: next.recentWinRatePct,
        });
      }
    }
    store.profiles[market] = next;
    writeStrategyEvolutionStore(store);
    syncStrategyFactorsMarkdown(undefined, store.profiles);
  }
  return next;
}

export function syncAShareEvolution(
  account: PaperAccountState,
  options?: {
    regimeBucket?: RegimeBucketKey;
    exitVerdicts?: { verdict: 'GOOD_ESCAPE' | 'MISSED_RALLY' | 'FLAT_EXIT' | null }[];
  }
): EvolvedMarketStrategyProfile {
  const store = readStrategyEvolutionStore();
  const prev = store.profiles.A ?? createDefaultMarketProfile('A');
  const wm = prev.resetWatermarkIso;
  const closed: ClosedTradeObs[] = (account.trades ?? [])
    .filter(
      (t: PaperTradeFill) =>
        t.side === 'SELL' && t.realizedPnl !== null && (!wm || t.time >= wm)
    )
    .map((t) => ({
      symbol: t.tsCode,
      direction: 'LONG' as const,
      pnlRmb: t.realizedPnl ?? 0,
      time: t.time,
      reason: t.reason,
      snapshot: t.entrySnapshot,
    }));
  const scorecard = computeFactorScorecard(closed);
  const pbNow = getStrategyPlaybook().active;
  const exitCal = options?.exitVerdicts
    ? computeExitCalibrationFromVerdicts(pbNow.exitCalibrations.A, options.exitVerdicts)
    : undefined;

  const { next, mutated } = computeNextProfile('A', prev, closed);
  if (mutated || options?.exitVerdicts) {
    const { deltaNote } = evolvePlaybookFactorMultipliers(
      'A',
      {
        sampleCount: next.recentSampleCount,
        winRatePct: next.recentWinRatePct,
        profitFactor: next.recentProfitFactor,
        regimeBucket: options?.regimeBucket,
      },
      scorecard,
      exitCal,
      { ...store.profiles, A: next }
    );
    if (deltaNote) {
      if (next.evolutionHistory[0]) {
        next.evolutionHistory[0] = {
          ...next.evolutionHistory[0],
          changes: [...next.evolutionHistory[0].changes, deltaNote],
        };
      } else {
        next.evolutionHistory.unshift({
          id: `evo-pb-A-${Date.now()}`,
          time: new Date().toISOString(),
          trigger: `近 ${next.recentSampleCount} 笔闭环因子权重候选更新`,
          changes: [deltaNote],
          sampleCount: next.recentSampleCount,
          winRatePct: next.recentWinRatePct,
        });
      }
    }
    store.profiles.A = next;
    writeStrategyEvolutionStore(store);
    syncStrategyFactorsMarkdown(undefined, store.profiles);
  }
  return next;
}

/**
 * Shadow Backtest Promotion Gate:
 * Compares 90D risk-adjusted performance between Baseline (1.0x) and Evolved Candidate Multipliers.
 * Only promotes the candidate multipliers into active playbook if Sharpe & MaxDrawdown clear the bar.
 */
export async function runShadowBacktestPromotion(
  market: EvolutionMarketId,
  profile: EvolvedMarketStrategyProfile,
  backtestRunner: (
    m: EvolutionMarketId,
    horizon: 90,
    opts?: { overrideMultipliers?: typeof DEFAULT_MULTIPLIER }
  ) => Promise<{
    sharpeRatio: number;
    totalReturnPct: number;
    maxDrawdownPct: number;
    winRatePct: number | null;
    skepticAudit?: {
      verdict: 'PASS' | 'FIX' | 'REJECT';
      score: number;
      summary: string;
    };
  }>
): Promise<{
  summary: ShadowValidationSummary;
  profiles: Record<EvolutionMarketId, EvolvedMarketStrategyProfile>;
}> {
  const playbook = getStrategyPlaybook(true);
  const seedMult =
    playbook.active.candidateMultipliers?.[market] ?? playbook.active.marketMultipliers[market];
  const scorecard = playbook.active.factorScorecards[market];
  const candidate = proposeCandidateMultipliersFromScorecard(
    seedMult,
    playbook.active.guardrails,
    {
      sampleCount: profile.recentSampleCount,
      winRatePct: profile.recentWinRatePct,
      profitFactor: profile.recentProfitFactor,
    },
    scorecard
  );

  // If current multipliers equal default 1.0x and no candidate mutation exists, still nudge test candidate gently if sample >= 6
  const hasDiff =
    candidate.trendScale !== DEFAULT_MULTIPLIER.trendScale ||
    candidate.momentumScale !== DEFAULT_MULTIPLIER.momentumScale ||
    candidate.flowOrVolScale !== DEFAULT_MULTIPLIER.flowOrVolScale ||
    candidate.macroOrNewsScale !== DEFAULT_MULTIPLIER.macroOrNewsScale;
  const evalCandidate = hasDiff ? candidate : seedMult;

  const [baseRes, candRes] = await Promise.all([
    backtestRunner(market, 90, { overrideMultipliers: DEFAULT_MULTIPLIER }),
    backtestRunner(market, 90, { overrideMultipliers: evalCandidate }),
  ]);

  const sharpeOk = candRes.sharpeRatio >= baseRes.sharpeRatio - 0.05;
  const ddOk = candRes.maxDrawdownPct <= baseRes.maxDrawdownPct + 1.5;
  const skepticVerdict = candRes.skepticAudit?.verdict;
  const skepticHardReject = skepticVerdict === 'REJECT';
  const skepticFixImproved =
    candRes.sharpeRatio >= baseRes.sharpeRatio + 0.1 ||
    candRes.maxDrawdownPct <= baseRes.maxDrawdownPct - 1.0;

  const promoted =
    !skepticHardReject &&
    sharpeOk &&
    ddOk &&
    (skepticVerdict !== 'FIX' || skepticFixImproved);

  const verdictNote = skepticHardReject
    ? `[质疑拦截·REJECT] ${candRes.skepticAudit?.summary ?? '样本或样本外未达标'}（候选夏普 ${candRes.sharpeRatio.toFixed(2)} / 回撤 ${candRes.maxDrawdownPct}%），硬拦截晋级。`
    : promoted
      ? `${skepticVerdict === 'FIX' ? '[标黄晋级·FIX]' : '[晋级通过·PASS]'} 影子90日回测：夏普 ${baseRes.sharpeRatio.toFixed(2)}->${candRes.sharpeRatio.toFixed(2)} · 收益 ${baseRes.totalReturnPct}%->${candRes.totalReturnPct}% · 最大回撤 ${baseRes.maxDrawdownPct}%->${candRes.maxDrawdownPct}%，已晋级新权重。`
      : `[风控拦截] 影子90日回测未晋级：候选夏普 ${candRes.sharpeRatio.toFixed(2)}(基准 ${baseRes.sharpeRatio.toFixed(2)}) · 回撤 ${candRes.maxDrawdownPct}%(基准 ${baseRes.maxDrawdownPct}%)${skepticVerdict === 'FIX' ? ' · 体检为FIX且相对基准改善不足' : ''}，拒绝盲调，保持稳健旧参数。`;

  const summary: ShadowValidationSummary = {
    lastCheckedAt: new Date().toISOString(),
    horizonDays: 90,
    promoted,
    baselineSharpe: baseRes.sharpeRatio,
    candidateSharpe: candRes.sharpeRatio,
    baselineReturnPct: baseRes.totalReturnPct,
    candidateReturnPct: candRes.totalReturnPct,
    baselineMaxDD: baseRes.maxDrawdownPct,
    candidateMaxDD: candRes.maxDrawdownPct,
    candidateMultipliers: evalCandidate,
    verdictNote,
  };

  return await withEvolutionLock(async () => {
    const store = readStrategyEvolutionStore();
    const target = store.profiles[market] ?? profile;
    target.evolutionHistory.unshift({
      id: `shadow-${market}-${Date.now()}`,
      time: summary.lastCheckedAt,
      trigger: '90日影子历史回测比武校验',
      changes: [verdictNote],
      sampleCount: profile.recentSampleCount,
      winRatePct: profile.recentWinRatePct,
    });
    target.evolutionHistory = target.evolutionHistory.slice(0, 15);
    store.profiles[market] = target;
    writeStrategyEvolutionStore(store);
    recordShadowValidationOutcome(market, summary, store.profiles);

    return { summary, profiles: store.profiles };
  });
}

export function resetEvolutionMarket(market: EvolutionMarketId): void {
  const store = readStrategyEvolutionStore();
  const fresh = createDefaultMarketProfile(market);
  fresh.resetWatermarkIso = new Date().toISOString();
  store.profiles[market] = fresh;
  writeStrategyEvolutionStore(store);
  rollbackPlaybookToBaseline(market);
  syncStrategyFactorsMarkdown(undefined, store.profiles);
}

export function rollbackEvolutionToBaseline(
  market: EvolutionMarketId | 'ALL'
): { store: StrategyEvolutionStore } {
  const store = readStrategyEvolutionStore();
  const targets = market === 'ALL' ? ALL_MARKET_IDS : [market];
  const nowIso = new Date().toISOString();
  for (const m of targets) {
    const fresh = createDefaultMarketProfile(m);
    fresh.resetWatermarkIso = nowIso;
    fresh.evolutionHistory.unshift({
      id: `rollback-${m}-${Date.now()}`,
      time: nowIso,
      trigger: '手动触发「恢复默认基准基因」',
      changes: ['已重置所有因子权重乘数至 1.00x、清空拉黑榜并还原基准开仓门槛与杠杆缩放'],
      sampleCount: 0,
      winRatePct: null,
    });
    store.profiles[m] = fresh;
  }
  writeStrategyEvolutionStore(store);
  const pb = rollbackPlaybookToBaseline(market);
  syncStrategyFactorsMarkdown(pb, store.profiles);
  return { store };
}

export function getAllEvolutionProfiles(): Record<EvolutionMarketId, EvolvedMarketStrategyProfile> {
  return readStrategyEvolutionStore().profiles;
}
