import fs from 'fs';
import path from 'path';
import { isAShareAutoTradingSession } from './ashare-time';
import { fetchAShareQuantPool } from './eastmoney-etf';
import { getGlobalMarketFeedBundle } from './global-market-feeds';
import { GLOBAL_MARKET_IDS } from './global-markets';
import {
  readGlobalPaperStore,
  withGlobalPaperLock,
  writeGlobalPaperStore,
} from './global-paper-trading';
import { runGlobalMarketQuantCycle } from './global-quant-trader';
import { fetchBatchLiveQuotes } from './live-quotes';
import {
  fetchAShareMarketBreadth,
  fetchFourTierCapitalFlow,
  fetchMarketSentimentPool,
} from './market-sentiment';
import { fetchMarketUnlockAlerts } from './market-unlocks';
import { maybeRunScheduledAutoLearning } from './auto-learning-orchestrator';
import { getCachedNewsHeadlines } from './news-catalyst';
import { OWNER_TENANT_ID, runWithTenant, getDataRoot } from './tenant-context';
import type { CautionLevel } from './caution-signal';
import {
  readPaperAccount,
  withPaperAccountLock,
  writePaperAccount,
} from './paper-trading';
import {
  runWallStreetQuantCycle,
  type QuantEtfCandidate,
  type QuantStockCandidate,
  type TraderTelemetryInput,
} from './quant-trader';

export interface ServerAutopilotDaemonStatus {
  running: boolean;
  intervalSec: number;
  startedAt: string | null;
  lastTickAt: string | null;
  lastError: string | null;
  tickCount: number;
  lastExecutedCount: number;
}

interface DaemonState extends ServerAutopilotDaemonStatus {
  timer: ReturnType<typeof setInterval> | null;
  inFlight: boolean;
}

const daemonKey = '__quantServerAutopilotDaemon__' as const;
const DAEMON_STATE_FILE = path.join(getDataRoot(), 'server-daemon-state.json');

export function loadPersistedDaemonState(filePath = DAEMON_STATE_FILE): Partial<ServerAutopilotDaemonStatus> | null {
  try {
    if (!fs.existsSync(/*turbopackIgnore: true*/ filePath)) return null;
    const raw = JSON.parse(
      fs.readFileSync(/*turbopackIgnore: true*/ filePath, 'utf-8')
    ) as Partial<ServerAutopilotDaemonStatus>;
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

export function savePersistedDaemonState(
  status: ServerAutopilotDaemonStatus,
  filePath = DAEMON_STATE_FILE
): void {
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(/*turbopackIgnore: true*/ tmp, JSON.stringify(status, null, 2), 'utf-8');
    fs.renameSync(/*turbopackIgnore: true*/ tmp, /*turbopackIgnore: true*/ filePath);
  } catch {
    // non-fatal telemetry write error
  }
}

function snapshotDaemonStatus(st: DaemonState): ServerAutopilotDaemonStatus {
  return {
    running: st.running,
    intervalSec: st.intervalSec,
    startedAt: st.startedAt,
    lastTickAt: st.lastTickAt,
    lastError: st.lastError,
    tickCount: st.tickCount,
    lastExecutedCount: st.lastExecutedCount,
  };
}

function getDaemonState(): DaemonState {
  const g = globalThis as unknown as Record<string, DaemonState | undefined>;
  if (!g[daemonKey]) {
    const saved =
      process.env.VITEST || process.env.NEXT_PHASE === 'phase-production-build'
        ? null
        : loadPersistedDaemonState();
    const safeSec =
      typeof saved?.intervalSec === 'number' && saved.intervalSec >= 20
        ? Math.max(20, Math.min(300, Math.round(saved.intervalSec)))
        : 45;
    const st: DaemonState = {
      running: Boolean(saved?.running),
      intervalSec: safeSec,
      startedAt: typeof saved?.startedAt === 'string' ? saved.startedAt : null,
      lastTickAt: typeof saved?.lastTickAt === 'string' ? saved.lastTickAt : null,
      lastError: typeof saved?.lastError === 'string' ? saved.lastError : null,
      tickCount: typeof saved?.tickCount === 'number' ? saved.tickCount : 0,
      lastExecutedCount: typeof saved?.lastExecutedCount === 'number' ? saved.lastExecutedCount : 0,
      timer: null,
      inFlight: false,
    };
    g[daemonKey] = st;

    // Auto-resume background heartbeat cleanly after process restart if daemon was active
    if (
      st.running &&
      !process.env.VITEST &&
      process.env.NEXT_PHASE !== 'phase-production-build' &&
      typeof setInterval === 'function'
    ) {
      st.timer = setInterval(() => {
        void runAuthoritativeServerTick();
      }, safeSec * 1000);
    }
  }
  return g[daemonKey]!;
}

export function getServerAutopilotStatus(): ServerAutopilotDaemonStatus {
  return snapshotDaemonStatus(getDaemonState());
}

export function deriveServerCautionLevel(params: {
  breadthAdvancePct: number | null;
  limitDownCount: number | null;
  sealRatePct: number | null;
  cyclePhase?: string;
  mainFlowYi: number | null;
  hs300ChangePct: number | null;
}): CautionLevel {
  const {
    breadthAdvancePct,
    limitDownCount,
    sealRatePct,
    cyclePhase,
    mainFlowYi,
    hs300ChangePct,
  } = params;
  if (
    (typeof limitDownCount === 'number' && limitDownCount >= 38) ||
    (typeof hs300ChangePct === 'number' && hs300ChangePct <= -2.2) ||
    (breadthAdvancePct !== null &&
      breadthAdvancePct < 18 &&
      typeof mainFlowYi === 'number' &&
      mainFlowYi <= -400)
  ) {
    return 'evacuate';
  }
  if (
    (breadthAdvancePct !== null && breadthAdvancePct < 30) ||
    (typeof limitDownCount === 'number' && limitDownCount >= 16) ||
    (typeof sealRatePct === 'number' && sealRatePct > 0 && sealRatePct < 55) ||
    Boolean(cyclePhase?.includes('退潮')) ||
    (typeof mainFlowYi === 'number' && mainFlowYi <= -350)
  ) {
    return 'caution';
  }
  return 'safe';
}

/**
 * Authoritative server-side quant cycle (does not trust client React telemetry).
 * Safely executes live session monitoring, SL/TP/Trailing/Liquidation, clock-gated TWAP,
 * and AI rebalancing independently of browser tab visibility.
 * 多租户：服务端守护永远只操作主机账户（即使定时器在访客请求上下文中被创建）。
 */
export function runAuthoritativeServerTick(): Promise<{
  ok: boolean;
  executedCount: number;
  error: string | null;
}> {
  return runWithTenant(OWNER_TENANT_ID, () => runAuthoritativeServerTickForOwner());
}

async function runAuthoritativeServerTickForOwner(): Promise<{
  ok: boolean;
  executedCount: number;
  error: string | null;
}> {
  const st = getDaemonState();
  if (st.inFlight) {
    return { ok: true, executedCount: 0, error: st.lastError };
  }
  st.inFlight = true;
  let totalExecuted = 0;

  try {
    // 1. Global 7 Markets authoritative server tick
    const feeds = await getGlobalMarketFeedBundle(false);
    const headlines = getCachedNewsHeadlines();
    const globalRes = await withGlobalPaperLock(async () => {
      const store = readGlobalPaperStore();
      let execCnt = 0;
      for (const m of GLOBAL_MARKET_IDS) {
        const acc = store.accounts[m];
        const driver = feeds.drivers[m];
        if (!driver?.sessionOpen) continue;
        if (!acc.autoPilotEnabled && acc.positions.length === 0 && (acc.pendingOrders?.length ?? 0) === 0) {
          continue;
        }
        const out = runGlobalMarketQuantCycle(acc, m, feeds, {
          force: false,
          newsHeadlines: headlines,
        });
        execCnt += out.executedCount;
      }
      writeGlobalPaperStore(store);
      return execCnt;
    });
    totalExecuted += globalRes;

    // 2. A-Share authoritative server tick when CST session is active
    if (isAShareAutoTradingSession()) {
      const [poolSnap, wholeBreadth, sentimentPool, fourTier, unlocksPayload] = await Promise.all([
        fetchAShareQuantPool().catch(() => ({ etfs: [], stocks: [] })),
        fetchAShareMarketBreadth().catch(() => undefined),
        fetchMarketSentimentPool().catch(() => undefined),
        fetchFourTierCapitalFlow().catch(() => undefined),
        fetchMarketUnlockAlerts(false).catch(() => ({ items: [], updatedAt: '' })),
      ]);
      const aAccSnap = readPaperAccount();
      const allCodes = Array.from(
        new Set([
          'sh000300',
          '510300.SH',
          ...aAccSnap.positions.map((p) => p.tsCode),
          ...poolSnap.etfs.slice(0, 20).map((e) => e.tsCode),
          ...poolSnap.stocks.slice(0, 60).map((s) => s.tsCode),
        ])
      );
      const quotesMap = await fetchBatchLiveQuotes(allCodes);
      // Prefer true whole-market SH+SZ+BJ breadth (~5,300 stocks) over biased active-pool breadth
      const fallbackAdvance = poolSnap.stocks.filter((s) => s.changePct > 0).length;
      const breadthAdvancePct =
        wholeBreadth?.advancePct ??
        (poolSnap.stocks.length > 0 ? Math.round((fallbackAdvance / poolSnap.stocks.length) * 100) : null);
      const hs300Quote = quotesMap.get('sh000300') ?? quotesMap.get('510300.SH');
      const etfAlerts = poolSnap.etfs.filter((e) => e.volumeRatio >= 1.8).length;
      const derivedCyclePhase = sentimentPool
        ? sentimentPool.limitDownCount >= 28 || (sentimentPool.sealRatePct > 0 && sentimentPool.sealRatePct < 52)
          ? '退潮期'
          : sentimentPool.limitUpCount >= 75 && sentimentPool.sealRatePct >= 72 && sentimentPool.maxStreak >= 4
            ? '主升期'
            : sentimentPool.limitDownCount >= 14
              ? '分歧期'
              : '震荡期'
        : undefined;
      const serverCaution = deriveServerCautionLevel({
        breadthAdvancePct,
        limitDownCount: sentimentPool?.limitDownCount ?? null,
        sealRatePct: sentimentPool?.sealRatePct ?? null,
        cyclePhase: derivedCyclePhase,
        mainFlowYi: fourTier?.mainYi ?? null,
        hs300ChangePct: hs300Quote?.changePct ?? null,
      });

      const etfCandidates: QuantEtfCandidate[] = poolSnap.etfs.map((pe) => ({
        tsCode: pe.tsCode,
        code: pe.code,
        name: pe.name,
        indexName: '全市场高流动ETF',
        tier: '核心宽基',
        price: quotesMap.get(pe.tsCode)?.price ?? pe.price,
        changePct: quotesMap.get(pe.tsCode)?.changePct ?? pe.changePct,
        volumeRatio: pe.volumeRatio,
        signalLevel: pe.volumeRatio >= 1.8 ? 'ALERT' : pe.volumeRatio >= 1.4 ? 'WATCH' : 'NORMAL',
      }));

      const stockCandidates: QuantStockCandidate[] = poolSnap.stocks.map((ps) => ({
        tsCode: ps.tsCode,
        code: ps.code,
        name: ps.name,
        sector: ps.sector || '全市场核心',
        price: quotesMap.get(ps.tsCode)?.price ?? ps.price,
        changePct: quotesMap.get(ps.tsCode)?.changePct ?? ps.changePct,
        mainNetYi: quotesMap.get(ps.tsCode)?.mainNetYi ?? ps.mainNetYi,
        superLargeYi: quotesMap.get(ps.tsCode)?.superLargeYi ?? ps.superLargeYi,
        sourceTag: '服务端直采池',
        volumeRatio: ps.volumeRatio,
        mainNetRatioPct: ps.mainNetRatioPct,
        circMvYi: ps.circMvYi,
        peTtm: ps.peTtm ?? null,
        pb: ps.pb ?? null,
        roePct: ps.roePct ?? null,
      }));

      const sectorSum = new Map<string, number>();
      for (const ps of poolSnap.stocks) {
        const secName = ps.sector || '全市场核心';
        sectorSum.set(secName, (sectorSum.get(secName) ?? 0) + ps.mainNetYi);
      }
      const topInflowSectors = Array.from(sectorSum.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([sec]) => sec);

      const telemetry: TraderTelemetryInput = {
        force: false,
        cautionLevel: serverCaution,
        resonanceScore: Math.min(90, 45 + etfAlerts * 6 + ((breadthAdvancePct ?? 50) >= 55 ? 12 : 0)),
        breadthAdvancePct,
        hs300ChangePct: hs300Quote?.changePct ?? null,
        cyclePhase: derivedCyclePhase,
        sealRatePct: sentimentPool?.sealRatePct ?? null,
        limitDownCount: sentimentPool?.limitDownCount ?? null,
        promotionRatePct: null,
        topInflowSectors,
        etfCandidates,
        stockCandidates,
        newsItems: headlines,
        unlockAlerts: unlocksPayload.items,
      };

      const aExec = await withPaperAccountLock(async () => {
        const latest = readPaperAccount();
        // 托管暂停时守护进程不得越权开仓（与 /api/paper/autopilot 的守卫保持一致）
        if (!latest.autoPilotEnabled) return 0;
        const cycleRes = await runWallStreetQuantCycle(latest, quotesMap, telemetry);
        writePaperAccount({
          ...cycleRes.summary,
          positions: cycleRes.summary.positions,
          trades: cycleRes.summary.trades,
          decisionLogs: cycleRes.summary.decisionLogs,
          equityCurve: cycleRes.summary.equityCurve,
          intradayEquityTrail: cycleRes.summary.intradayEquityTrail,
        });
        return cycleRes.executedCount;
      });
      totalExecuted += aExec;
    }

    st.lastTickAt = new Date().toISOString();
    st.lastError = null;
    st.tickCount += 1;
    st.lastExecutedCount = totalExecuted;
    if (!process.env.VITEST) {
      savePersistedDaemonState(snapshotDaemonStatus(st));
      // Fire-and-forget 6-hour autonomous full-market ML training + governance + journal cycle
      void maybeRunScheduledAutoLearning().catch(() => undefined);
    }
    return { ok: true, executedCount: totalExecuted, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '服务端守护巡检异常';
    st.lastError = msg;
    st.lastTickAt = new Date().toISOString();
    if (!process.env.VITEST) savePersistedDaemonState(snapshotDaemonStatus(st));
    return { ok: false, executedCount: totalExecuted, error: msg };
  } finally {
    st.inFlight = false;
  }
}

export function startServerAutopilotDaemon(intervalSec = 45): ServerAutopilotDaemonStatus {
  const st = getDaemonState();
  const safeSec = Math.max(20, Math.min(300, Math.round(intervalSec)));
  if (st.timer) {
    clearInterval(st.timer);
    st.timer = null;
  }
  st.intervalSec = safeSec;
  st.running = true;
  if (!st.startedAt) st.startedAt = new Date().toISOString();
  st.timer = setInterval(() => {
    void runAuthoritativeServerTick();
  }, safeSec * 1000);
  const snap = snapshotDaemonStatus(st);
  if (!process.env.VITEST) savePersistedDaemonState(snap);
  return snap;
}

export function stopServerAutopilotDaemon(): ServerAutopilotDaemonStatus {
  const st = getDaemonState();
  if (st.timer) {
    clearInterval(st.timer);
    st.timer = null;
  }
  st.running = false;
  const snap = snapshotDaemonStatus(st);
  if (!process.env.VITEST) savePersistedDaemonState(snap);
  return snap;
}
