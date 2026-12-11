import { getDataRoot } from './tenant-context';
/**
 * Autonomous & One-Click Full-Market Quant Learning Orchestrator.
 * Connects:
 * 1. Real historical K-line collection -> Point-in-Time Feature Store
 * 2. Purged Walk-Forward ML training (Ridge + GBDT + Meta-Labeler + BH-FDR Factor Decay)
 * 3. Autonomous Champion-Challenger progression (Shadow -> 15% Canary -> Auto-Promote when gate passes)
 * 4. Daily Learning Journal auto-archiving
 * Runs automatically on a 6-hour schedule inside the 24h server autopilot daemon,
 * and can also be triggered immediately via one-click POST /api/paper/auto-learn.
 */

import fs from 'fs';
import path from 'path';
import { ALL_MARKET_TABS, type AllMarketTabId, type GlobalMarketId } from './global-markets';
import { fetchAShareQuantPool, fetchEtfDailyBars } from './eastmoney-etf';
import {
  buildPointInTimeSnapshotsFromSeries,
  readFeatureSnapshots,
  writeFeatureSnapshots,
} from './feature-store';
import { fetchGlobalMarketHistoricalBars, getGlobalMarketFeedBundle } from './global-market-feeds';
import { trainAndPersistMarketModel } from './quant-ml-trainer';
import {
  evaluateChallengerPromotion,
  getMarketChampionChallenger,
  promoteChallengerToChampion,
  registerShadowChallenger,
  startCanary15Pct,
} from './champion-challenger';
import { getStrategyPlaybook } from './strategy-playbook';
import { upsertLearningEntry } from './quant-learning-journal';

export interface AutoLearnMarketOutcome {
  market: AllMarketTabId;
  ok: boolean;
  sampleCount: number;
  oosIC: number | null;
  fdrSignificantCount: number;
  governanceAction: 'AUTO_PROMOTED' | 'CANARY_ACTIVE' | 'REGISTERED_CANARY' | 'KEEP_CHAMPION' | 'SKIPPED';
  note: string;
}

export interface AutoLearningState {
  version: number;
  enabled: boolean;
  intervalHours: number;
  inProgress: boolean;
  lastRunAt: string | null;
  lastSource: 'AUTO' | 'ONE_CLICK' | 'RESET' | null;
  nextScheduledAt: string | null;
  lastSummary: string;
  outcomes: AutoLearnMarketOutcome[];
}

const AUTO_LEARN_STATE_FILE = path.join(getDataRoot(), 'auto-learning-state.json');
const DEFAULT_INTERVAL_HOURS = 6;

const globalKey = '__autoLearningInFlight__' as const;

function isAutoLearningInFlight(): boolean {
  const g = globalThis as unknown as Record<string, boolean | undefined>;
  return Boolean(g[globalKey]);
}

function setAutoLearningInFlight(v: boolean): void {
  const g = globalThis as unknown as Record<string, boolean | undefined>;
  g[globalKey] = v;
}

export function readAutoLearningState(): AutoLearningState {
  try {
    if (fs.existsSync(AUTO_LEARN_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTO_LEARN_STATE_FILE, 'utf-8')) as Partial<AutoLearningState>;
      const intervalHours =
        typeof parsed.intervalHours === 'number' && parsed.intervalHours >= 1
          ? parsed.intervalHours
          : DEFAULT_INTERVAL_HOURS;
      const lastRunAt = typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null;
      const nextScheduledAt = lastRunAt
        ? new Date(Date.parse(lastRunAt) + intervalHours * 3600_000).toISOString()
        : null;
      return {
        version: 1,
        enabled: parsed.enabled !== false,
        intervalHours,
        inProgress: isAutoLearningInFlight(),
        lastRunAt,
        lastSource: parsed.lastSource ?? null,
        nextScheduledAt,
        lastSummary: parsed.lastSummary ?? '后台每 6 小时自动巡航学习，也可随时一键触发',
        outcomes: Array.isArray(parsed.outcomes) ? parsed.outcomes : [],
      };
    }
  } catch {
    // ignore corrupt state file
  }
  return {
    version: 1,
    enabled: true,
    intervalHours: DEFAULT_INTERVAL_HOURS,
    inProgress: isAutoLearningInFlight(),
    lastRunAt: null,
    lastSource: null,
    nextScheduledAt: null,
    lastSummary: '后台每 6 小时自动巡航学习，也可随时一键触发',
    outcomes: [],
  };
}

function writeAutoLearningState(state: AutoLearningState): void {
  if (process.env.VITEST) return;
  try {
    const dir = path.dirname(AUTO_LEARN_STATE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${AUTO_LEARN_STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...state, inProgress: false }, null, 2), 'utf-8');
    try {
      fs.renameSync(tmp, AUTO_LEARN_STATE_FILE);
    } catch {
      fs.copyFileSync(tmp, AUTO_LEARN_STATE_FILE);
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup error
      }
    }
  } catch {
    // ignore persistence errors
  }
}

/**
 * 全盘初始化后重启自动学习计时：
 * 状态文件被清空时 `lastRunAt` 为 null，调度器会把 `lastMs` 当作 0 而立刻跑一轮，
 * 结果刚清空的学习日志与模型会在 1 分钟内被重新写回。这里把计时起点设为当前时刻，
 * 保证「出厂态」能维持完整的 6 小时窗口，同时不改变用户对自动学习开关的选择。
 */
export function restartAutoLearningClock(reason = '系统全盘初始化'): AutoLearningState {
  const prev = readAutoLearningState();
  const intervalHours = prev.intervalHours || DEFAULT_INTERVAL_HOURS;
  const nowIso = new Date().toISOString();
  const next: AutoLearningState = {
    version: 1,
    enabled: prev.enabled,
    intervalHours,
    inProgress: false,
    lastRunAt: nowIso,
    lastSource: 'RESET',
    nextScheduledAt: new Date(Date.now() + intervalHours * 3600_000).toISOString(),
    lastSummary: `${reason}：自动学习计时已重置，下一轮将在 ${intervalHours} 小时后触发`,
    outcomes: [],
  };
  writeAutoLearningState(next);
  return next;
}

/**
 * Trains a single market on real Point-in-Time historical K-lines and automatically advances
 * its Champion-Challenger governance lifecycle when out-of-sample checks pass.
 */
export async function trainMarketAndAdvanceGovernance(
  market: AllMarketTabId
): Promise<AutoLearnMarketOutcome> {
  try {
    const seriesInputs: {
      symbol: string;
      sector?: string;
      bars: { date: string; high: number; low: number; close: number; volume?: number }[];
      flowSignal?: number;
      peTtm?: number | null;
      pb?: number | null;
      roePct?: number | null;
      fundingRatePct?: number | null;
      orderbookImbalance?: number | null;
      oiDeltaPct?: number | null;
      basisPct?: number | null;
      newsSentimentScore?: number | null;
      allowStaticOnLastBar?: boolean;
      marketBenchmarkSeries?: { date: string; close: number }[];
    }[] = [];

    if (market === 'A') {
      const [pool, hs300Bars] = await Promise.all([
        fetchAShareQuantPool(false),
        fetchEtfDailyBars('510300.SH', 180).catch(() => []),
      ]);
      const benchSeries = hs300Bars.map((b) => ({ date: b.date, close: b.close }));
      const picks = [...pool.etfs.slice(0, 4), ...pool.stocks.slice(0, 14)];
      const barLists = await Promise.all(
        picks.map((p) => fetchEtfDailyBars(p.tsCode, 180).catch(() => []))
      );
      picks.forEach((p, idx) => {
        const bars = barLists[idx];
        if (!bars || bars.length < 36) return;
        const isStock = 'mainNetRatioPct' in p;
        seriesInputs.push({
          symbol: p.tsCode,
          sector: isStock ? p.sector : 'ETF',
          bars: bars.map((b) => ({
            date: b.date,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.turnoverYuan ?? 0,
          })),
          flowSignal: isStock ? (p.mainNetRatioPct ?? p.changePct * 0.3) : 0,
          peTtm: isStock ? (p.peTtm ?? null) : null,
          pb: isStock ? (p.pb ?? null) : null,
          roePct: isStock ? (p.roePct ?? null) : null,
          allowStaticOnLastBar: true,
          marketBenchmarkSeries: benchSeries,
        });
      });
    } else {
      const [hist, liveFeed] = await Promise.all([
        fetchGlobalMarketHistoricalBars(market as GlobalMarketId),
        getGlobalMarketFeedBundle(false).catch(() => null),
      ]);
      const liveAssetMap = new Map(
        (liveFeed?.assets[market as GlobalMarketId] ?? []).map((a) => [a.symbol, a])
      );
      const benchSeries = hist.benchmarkBars.map((b) => ({ date: b.date, close: b.close }));
      for (const spec of hist.specs.slice(0, 18)) {
        const bars = hist.seriesBySymbol.get(spec.symbol);
        if (!bars || bars.length < 36) continue;
        const live = liveAssetMap.get(spec.symbol);
        seriesInputs.push({
          symbol: spec.symbol,
          sector: spec.category,
          bars,
          fundingRatePct: live?.fundingRatePct ?? null,
          orderbookImbalance: live?.orderbookImbalance ?? null,
          oiDeltaPct: live?.oiDeltaPct ?? null,
          basisPct: live?.basisPct ?? null,
          newsSentimentScore: live?.newsSentimentScore ?? null,
          allowStaticOnLastBar: true,
          marketBenchmarkSeries: benchSeries,
        });
      }
    }

    const built = buildPointInTimeSnapshotsFromSeries({
      series: seriesInputs,
      maxStepsPerSymbol: 60,
      horizon: 5,
    });
    const existing = readFeatureSnapshots(market);
    const mergedMap = new Map(existing.map((r) => [`${r.date}::${r.symbol}`, r]));
    for (const r of built) {
      const prev = mergedMap.get(`${r.date}::${r.symbol}`);
      mergedMap.set(
        `${r.date}::${r.symbol}`,
        prev && (prev.features.obiMicro !== 0 || prev.features.valYield !== 0 || prev.features.eventSentiment !== 0)
          ? {
              ...prev,
              forwardReturn1d: r.forwardReturn1d ?? prev.forwardReturn1d,
              forwardReturn3d: r.forwardReturn3d ?? prev.forwardReturn3d,
              forwardReturn5d: r.forwardReturn5d ?? prev.forwardReturn5d,
              tripleBarrierLabel: r.tripleBarrierLabel ?? prev.tripleBarrierLabel,
              barrierReturnPct: r.barrierReturnPct ?? prev.barrierReturnPct,
            }
          : r
      );
    }
    const snapshots = Array.from(mergedMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    if (snapshots.length > 0) {
      writeFeatureSnapshots(market, snapshots);
    }
    if (snapshots.length < 30) {
      return {
        market,
        ok: false,
        sampleCount: snapshots.length,
        oosIC: null,
        fdrSignificantCount: 0,
        governanceAction: 'SKIPPED',
        note: `样本仅 ${snapshots.length} 条，暂跳过`,
      };
    }

    const model = trainAndPersistMarketModel(market, snapshots);
    const fdrSignificantCount = (model.factorDecayTable ?? []).filter((f) => f.fdrSignificant).length;

    // Autonomous Champion-Challenger Governance Progression
    const ccBefore = getMarketChampionChallenger(market);
    const pbStore = getStrategyPlaybook();
    const candMults =
      pbStore.active.shadowValidations?.[market]?.candidateMultipliers ??
      pbStore.active.marketMultipliers[market];

    let governanceAction: AutoLearnMarketOutcome['governanceAction'] = 'KEEP_CHAMPION';
    let note = `OOS IC ${model.ridge.oosIC.toFixed(3)} · 真因子 ${fdrSignificantCount}`;

    if (ccBefore.stage === 'CANARY_15' && ccBefore.challenger) {
      const gate = evaluateChallengerPromotion(ccBefore);
      if (gate.eligible) {
        const prom = promoteChallengerToChampion(market, false);
        if (prom.ok) {
          governanceAction = 'AUTO_PROMOTED';
          note = `灰度达标自动晋级冠军 · OOS IC ${model.ridge.oosIC.toFixed(3)}`;
        }
      } else {
        governanceAction = 'CANARY_ACTIVE';
        note = `15% 灰度赛马跟踪中 · OOS IC ${model.ridge.oosIC.toFixed(3)}`;
      }
    } else if (model.validationPassed || model.ridge.oosIC >= 0.02) {
      registerShadowChallenger({
        market,
        label: `自动进化模型 (${new Date().toISOString().slice(5, 16).replace('T', ' ')})`,
        multipliers: candMults,
        oosSharpe: model.deflatedSharpe,
        oosIc: model.ridge.oosIC,
      });
      startCanary15Pct(market);
      governanceAction = 'REGISTERED_CANARY';
      note = `已自动注册并启动 15% 灰度 · OOS IC ${model.ridge.oosIC.toFixed(3)}`;
    }

    return {
      market,
      ok: true,
      sampleCount: snapshots.length,
      oosIC: model.ridge.oosIC,
      fdrSignificantCount,
      governanceAction,
      note,
    };
  } catch (err) {
    return {
      market,
      ok: false,
      sampleCount: 0,
      oosIC: null,
      fdrSignificantCount: 0,
      governanceAction: 'SKIPPED',
      note: err instanceof Error ? err.message : '训练异常',
    };
  }
}

/**
 * Executes a full closed-loop autonomous learning cycle across target markets (default all 8),
 * automatically updates ML models, advances Canary/Champion governance, and archives the daily journal.
 */
export async function runFullAutoLearningCycle(options?: {
  markets?: AllMarketTabId[];
  source?: 'AUTO' | 'ONE_CLICK';
}): Promise<AutoLearningState> {
  const prev = readAutoLearningState();
  if (isAutoLearningInFlight()) {
    return { ...prev, inProgress: true };
  }

  setAutoLearningInFlight(true);
  const source = options?.source ?? 'ONE_CLICK';
  const targetMarkets =
    options?.markets && options.markets.length > 0 ? options.markets : [...ALL_MARKET_TABS];

  try {
    const outcomes: AutoLearnMarketOutcome[] = [];
    for (const m of targetMarkets) {
      const out = await trainMarketAndAdvanceGovernance(m);
      outcomes.push(out);
    }

    // Automatically generate/refresh daily learning review archive
    await upsertLearningEntry('DAILY', source === 'AUTO' ? 'AUTO' : 'MANUAL').catch(() => undefined);

    const okCount = outcomes.filter((o) => o.ok).length;
    const canaryOrPromoted = outcomes.filter(
      (o) =>
        o.governanceAction === 'AUTO_PROMOTED' ||
        o.governanceAction === 'REGISTERED_CANARY' ||
        o.governanceAction === 'CANARY_ACTIVE'
    ).length;

    const nowIso = new Date().toISOString();
    const nextState: AutoLearningState = {
      version: 1,
      enabled: true,
      intervalHours: prev.intervalHours || DEFAULT_INTERVAL_HOURS,
      inProgress: false,
      lastRunAt: nowIso,
      lastSource: source,
      nextScheduledAt: new Date(Date.now() + (prev.intervalHours || DEFAULT_INTERVAL_HOURS) * 3600_000).toISOString(),
      lastSummary: `${source === 'AUTO' ? '后台自动学习' : '一键全市场学习'}完成：${okCount}/${targetMarkets.length} 市场训练成功，${canaryOrPromoted} 个进入灰度/冠军晋级，日度复盘已归档`,
      outcomes,
    };
    writeAutoLearningState(nextState);
    return nextState;
  } finally {
    setAutoLearningInFlight(false);
  }
}

/**
 * Non-blocking scheduled hook called inside the 24h server autopilot daemon.
 * Automatically triggers a full 8-market learning & evolution cycle every 6 hours.
 */
export async function maybeRunScheduledAutoLearning(): Promise<void> {
  if (process.env.VITEST) return;
  if (isAutoLearningInFlight()) return;
  const st = readAutoLearningState();
  if (!st.enabled) return;

  const intervalMs = Math.max(1, st.intervalHours) * 3600_000;
  const lastMs = st.lastRunAt ? Date.parse(st.lastRunAt) : 0;
  if (Number.isFinite(lastMs) && lastMs > 0 && Date.now() - lastMs < intervalMs) {
    return;
  }

  await runFullAutoLearningCycle({ source: 'AUTO' });
}
