'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUp,
  BookOpen,
  Bot,
  FileSpreadsheet,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { IpoCalendarPayload } from '@/app/api/market/ipo/route';
import type { LongTrajectoryPayload } from '@/app/api/market/long-trajectory/route';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import type { WatchlistQuoteItem } from '@/app/api/market/quotes/route';
import type { StealthSleeperPayload } from '@/app/api/market/stealth/route';
import type { TrajectoryPayload } from '@/app/api/market/trajectory/route';
import { isAShareTradingSession } from '@/lib/ashare-time';
import { evaluateNationalTeamCaution } from '@/lib/caution-signal';
import { classifyLhbSignal, type LhbArchetype } from '@/lib/capital-intelligence';
import { evaluateMarketQuantAdvice } from '@/lib/quant-advisor';
import { matchHoldingsIndustry } from '@/lib/sector-map';
import {
  AggregateDailyBar,
  BenchmarkIndexItem,
  EtfRealtimeItem,
  HoldingChangeType,
  HoldingsSummary,
  InstitutionCategory,
  MarketFlowPayload,
  ResonanceScore,
} from '@/lib/types';
import CapitalSignalBar from './CapitalSignalBar';
import CapitalTraceCenter from './CapitalTraceCenter';
import CapitalTrajectoryCard from './CapitalTrajectoryCard';
import EtfDetailDrawer, { clearEtfDetailCache } from './EtfDetailDrawer';
import GlobalStockSearch from './GlobalStockSearch';
import IndustryDivergingHistogram from './IndustryDivergingHistogram';
import { IntelligenceRadarDeck } from './IpoSpotlightCard';
import LadderTraceCard from './LadderTraceCard';
import LhbBoardCard from './LhbBoardCard';
import MainForceBoardCard from './MainForceBoardCard';
import MarketDiagnosisCard from './MarketDiagnosisCard';
import {
  GlobalCrossMarketPanel,
  HeaderIndicesStrip,
} from './MarketIndicesOverlayCard';
import OmsBlotterWorkspace from './OmsBlotterWorkspace';
import QuantTradingWorkspace from './QuantTradingWorkspace';
import SectorParticleFlowCard from './SectorParticleFlowCard';
import {
  GLOBAL_MARKET_IDS,
  type AllMarketTabId,
  type GlobalMarketId,
} from '@/lib/global-markets';
import type {
  GlobalMarketFeedBundle,
  GlobalPaperStoreSummary,
} from '@/lib/global-paper-types';
import type { PaperAccountSummary } from '@/lib/paper-types';
import SectorRotation5dCard from './SectorRotation5dCard';
import CapitalResonancePanel from './CapitalResonancePanel';
import MarketHeatmapCard from './MarketHeatmapCard';
import StockDeepModal, { clearStockDeepCaches } from './StockDeepModal';
import StealthSleeperBoardCard from './StealthSleeperBoardCard';
import StrategyLabWorkspace from './StrategyLabWorkspace';
import StructureDonutCard from './StructureDonutCard';
import TermTip from './TermTip';
import WallStreetBriefModal from './WallStreetBriefModal';
import WallStreetOutlookCard from './WallStreetOutlookCard';
import WatchlistBar from './WatchlistBar';
import EtfDetailTable from './terminal/EtfDetailTable';
import HoldingsDetailTable from './terminal/HoldingsDetailTable';

type BoardDeckTab = 'main' | 'lhb' | 'stealth';
type WorkspacePageTab = 'radar' | 'trade' | 'strategy' | 'blotter';
type RadarSubTab = 'flow' | 'heatmap' | 'rotation' | 'archive';

interface EtfApiResponse {
  updatedAt: string;
  elapsedMins: number;
  tailWindow: boolean;
  threshold: number;
  totalTurnoverYi: number;
  alertCount: number;
  watchCount: number;
  resonanceScore?: ResonanceScore;
  benchmarks: BenchmarkIndexItem[];
  items: EtfRealtimeItem[];
}

interface AggregateApiResponse {
  aggregate20d: AggregateDailyBar[];
}

interface HoldingsWithQuarters extends HoldingsSummary {
  cachedQuarters?: {
    reportPeriod: string;
    totalMarketValueYi: number;
    totalStockCount: number;
  }[];
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return '--:--:--';
  }
}

function fmtAssetsCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`;
  return `${sign}${(abs / 10_000).toFixed(2)}万`;
}

export default function MonitorTerminal() {
  // ETF realtime + aggregate + market flow state
  const [etfData, setEtfData] = useState<EtfApiResponse | null>(null);
  const [aggData, setAggData] = useState<AggregateApiResponse>({
    aggregate20d: [],
  });
  const [marketFlow, setMarketFlow] = useState<MarketFlowPayload | null>(null);
  const [etfShares, setEtfShares] = useState<EtfSharesPayload | null>(null);
  const [trajectory, setTrajectory] = useState<TrajectoryPayload | null>(null);
  const [longTrajectory, setLongTrajectory] =
    useState<LongTrajectoryPayload | null>(null);
  const [marketNews, setMarketNews] = useState<MarketNewsPayload | null>(null);
  const [stealthData, setStealthData] = useState<StealthSleeperPayload | null>(null);
  const [ipoData, setIpoData] = useState<IpoCalendarPayload | null>(null);
  const [showBackTop, setShowBackTop] = useState(false);
  const [deepStockCode, setDeepStockCode] = useState<string | null>(null);
  const fastInFlightRef = useRef(false);
  const slowInFlightRef = useRef(false);
  const paperSeqRef = useRef(0);
  const globalSeqRef = useRef(0);

  const [etfLoading, setEtfLoading] = useState(true);
  const [etfError, setEtfError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [inTradingSession, setInTradingSession] = useState(true);
  const [tierFilter, setTierFilter] = useState<string>('ALL');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [selectedEtfCode, setSelectedEtfCode] = useState<string | null>(null);

  // Holdings state
  const [holdings, setHoldings] = useState<HoldingsWithQuarters | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [instFilter, setInstFilter] = useState<'ALL' | InstitutionCategory>(
    'ALL'
  );
  const [changeFilter, setChangeFilter] = useState<'ALL' | HoldingChangeType>(
    'ALL'
  );
  const [onlyCrossHeld, setOnlyCrossHeld] = useState(false);
  const [showAllHoldings, setShowAllHoldings] = useState(false);
  const [boardTab, setBoardTab] = useState<BoardDeckTab>('main');
  const [workspaceTab, setWorkspaceTab] = useState<WorkspacePageTab>('trade');
  const [radarSubTab, setRadarSubTab] = useState<RadarSubTab>('flow');
  const [paperMarketTab, setPaperMarketTab] = useState<AllMarketTabId>('A');
  const [pendingTradeSymbol, setPendingTradeSymbol] = useState<string | null>(null);
  const [traceSectorCode, setTraceSectorCode] = useState<string>('');
  const [configuredThreshold, setConfiguredThreshold] = useState(1.8);
  const [thresholdSaving, setThresholdSaving] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [initConfirmOpen, setInitConfirmOpen] = useState(false);
  const [initAck, setInitAck] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheResetSeq, setCacheResetSeq] = useState(0);
  const [cacheNotice, setCacheNotice] = useState<{
    id: number;
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);
  const cacheNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [watchedCodes, setWatchedCodes] = useState<string[]>([]);
  const [watchQuotes, setWatchQuotes] = useState<WatchlistQuoteItem[]>([]);

  // Persistent Wall Street Paper Trading state (A-share + 6 global markets)
  const [paperSummary, setPaperSummary] = useState<PaperAccountSummary | null>(null);
  const [paperLoading, setPaperLoading] = useState(false);
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const autopilotLockRef = useRef(false);
  const [globalFeeds, setGlobalFeeds] = useState<GlobalMarketFeedBundle | null>(null);
  const [globalSummaries, setGlobalSummaries] = useState<GlobalPaperStoreSummary | null>(null);
  const [globalAutopilotBusy, setGlobalAutopilotBusy] = useState(false);
  const globalAutopilotLockRef = useRef(false);
  const [nextAutoTickAt, setNextAutoTickAt] = useState<number>(0);
  const [autoIntervalSec, setAutoIntervalSec] = useState<30 | 60 | 180>(60);
  const autoIntervalSecRef = useRef<number>(60);

  useEffect(() => {
    autoIntervalSecRef.current = autoIntervalSec;
  }, [autoIntervalSec]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const saved = Number(window.localStorage.getItem('quant-auto-interval-sec-v1'));
        if (saved === 30 || saved === 60 || saved === 180) {
          setAutoIntervalSec(saved);
          autoIntervalSecRef.current = saved;
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const handleAutoIntervalChange = useCallback((sec: 30 | 60 | 180) => {
    setAutoIntervalSec(sec);
    autoIntervalSecRef.current = sec;
    setNextAutoTickAt(Date.now() + sec * 1000);
    try {
      window.localStorage.setItem('quant-auto-interval-sec-v1', String(sec));
    } catch {
      // ignore storage errors
    }
  }, []);
  const [ladderMeta, setLadderMeta] = useState<{
    cyclePhase?: string;
    sealRatePct?: number | null;
    limitDownCount?: number | null;
    promotionRatePct?: number | null;
  }>({});

  const applyEtfPayload = useCallback((data: EtfApiResponse) => {
    setEtfData(data);
    setEtfError(null);
  }, []);

  const activeThreshold = etfData?.threshold ?? configuredThreshold;
  const thresholdMarkerPct = Math.min(95, (activeThreshold / 3) * 100);

  // Personalized ETF alert flags using activeThreshold
  const effectiveEtfItems = useMemo(() => {
    const items = etfData?.items ?? [];
    const watchCut = Math.max(1.25, Number((activeThreshold * 0.8).toFixed(2)));
    return items.map((item) => {
      const signalLevel: EtfRealtimeItem['signalLevel'] =
        item.volumeRatio >= activeThreshold
          ? 'ALERT'
          : item.volumeRatio >= watchCut
          ? 'WATCH'
          : 'NORMAL';
      return { ...item, signalLevel };
    });
  }, [etfData, activeThreshold]);

  const effectiveAlertCount = useMemo(
    () => effectiveEtfItems.filter((i) => i.signalLevel === 'ALERT').length,
    [effectiveEtfItems]
  );

  // Fast tier (3s in-session / 60s off-hours): real-time ETF quotes + 48 sector flow + news
  const fetchFastRealtime = useCallback(async () => {
    if (fastInFlightRef.current) return;
    fastInFlightRef.current = true;
    try {
      const [rtRes, mktRes, newsRes] = await Promise.all([
        fetch('/api/etf/realtime', { cache: 'no-store' }),
        fetch('/api/market/flow', { cache: 'no-store' }),
        fetch('/api/market/news', { cache: 'no-store' }),
      ]);
      const rtJson = await rtRes.json();
      if (!rtRes.ok) throw new Error(rtJson.error || '获取实时行情失败');
      applyEtfPayload(rtJson);
      if (mktRes.ok) {
        const mktJson: MarketFlowPayload = await mktRes.json();
        setMarketFlow(mktJson);
      }
      if (newsRes.ok) {
        setMarketNews(await newsRes.json());
      }
    } catch (err) {
      setEtfError(err instanceof Error ? err.message : '行情获取失败');
    } finally {
      fastInFlightRef.current = false;
      setEtfLoading(false);
    }
  }, [applyEtfPayload]);

  // Mid/Slow tier (30s in-session / 120s off-hours): trajectories + ETF shares + IPO
  const fetchSlowAnalytics = useCallback(async () => {
    if (slowInFlightRef.current) return;
    slowInFlightRef.current = true;
    try {
      const [aggRes, sharesRes, trajRes, ipoRes, stealthRes] = await Promise.all([
        fetch('/api/etf/aggregate', { cache: 'no-store' }),
        fetch('/api/etf/shares', { cache: 'no-store' }),
        fetch('/api/market/trajectory', { cache: 'no-store' }),
        fetch('/api/market/ipo', { cache: 'no-store' }),
        fetch('/api/market/stealth', { cache: 'no-store' }),
      ]);
      if (aggRes.ok) setAggData(await aggRes.json());
      if (sharesRes.ok) setEtfShares(await sharesRes.json());
      if (trajRes.ok) setTrajectory(await trajRes.json());
      if (ipoRes.ok) setIpoData(await ipoRes.json());
      if (stealthRes.ok) setStealthData(await stealthRes.json());
    } catch {
      // ignore transient background refresh blip
    } finally {
      slowInFlightRef.current = false;
    }
  }, []);

  const switchWorkspaceTab = useCallback((next: WorkspacePageTab) => {
    setWorkspaceTab(next);
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  }, []);

  const jumpToDetailTable = useCallback(
    (tab?: 'etf' | 'holdings') => {
      const targetId = tab === 'etf' ? 'sec-etf' : 'holdings-detail-anchor';
      if (workspaceTab !== 'radar' || radarSubTab !== 'archive') {
        setWorkspaceTab('radar');
        setRadarSubTab('archive');
        setTimeout(() => {
          document
            .getElementById(targetId)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
        return;
      }
      document
        .getElementById(targetId)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [workspaceTab, radarSubTab]
  );

  const openDeepStock = useCallback((tsCode: string) => {
    setDeepStockCode(tsCode);
  }, []);

  const closeDeepStock = useCallback(() => {
    setDeepStockCode(null);
  }, []);

  const fetchPaperSummary = useCallback(async (): Promise<boolean> => {
    const seq = ++paperSeqRef.current;
    setPaperLoading(true);
    try {
      const res = await fetch('/api/paper', { cache: 'no-store' });
      if (res.ok && seq === paperSeqRef.current) {
        const json = await res.json();
        if (json?.summary && seq === paperSeqRef.current) setPaperSummary(json.summary);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      setPaperLoading(false);
    }
  }, []);

  const fetchGlobalPaper = useCallback(async (force = false): Promise<boolean> => {
    const seq = ++globalSeqRef.current;
    try {
      const res = await fetch(force ? '/api/paper/global?force=1' : '/api/paper/global', {
        cache: 'no-store',
      });
      if (res.ok && seq === globalSeqRef.current) {
        const json = await res.json();
        if (json?.feeds && seq === globalSeqRef.current) setGlobalFeeds(json.feeds);
        if (json?.summaries && seq === globalSeqRef.current) setGlobalSummaries(json.summaries);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  const handleManualRefresh = useCallback(async () => {
    setEtfLoading(true);
    await Promise.all([
      fetchFastRealtime(),
      fetchSlowAnalytics(),
      fetchPaperSummary(),
      fetchGlobalPaper(true),
    ]);
  }, [fetchFastRealtime, fetchSlowAnalytics, fetchPaperSummary, fetchGlobalPaper]);

  useEffect(() => {
    return () => {
      if (cacheNoticeTimerRef.current) {
        clearTimeout(cacheNoticeTimerRef.current);
      }
    };
  }, []);

  const showCacheNotice = useCallback((tone: 'ok' | 'err', text: string) => {
    if (cacheNoticeTimerRef.current) {
      clearTimeout(cacheNoticeTimerRef.current);
    }
    setCacheNotice({ id: Date.now(), tone, text });
    cacheNoticeTimerRef.current = setTimeout(() => {
      cacheNoticeTimerRef.current = null;
      setCacheNotice(null);
    }, 3600);
  }, []);

  const watchedCodesRef = useRef<string[]>([]);
  const syncHoldingsPeriodRef = useRef<string>('20260930');

  useEffect(() => {
    if (!initConfirmOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !clearingCache) {
        setInitConfirmOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [initConfirmOpen, clearingCache]);

  const handleFullSystemInit = useCallback(async () => {
    if (clearingCache) return;
    setClearingCache(true);
    setEtfLoading(true);
    try {
      const syncTargetPeriod = /^\d{8}$/.test(syncHoldingsPeriodRef.current)
        ? syncHoldingsPeriodRef.current
        : '20260930';

      clearEtfDetailCache();
      clearStockDeepCaches();
      setCacheResetSeq((n) => n + 1);
      setWatchedCodes([]);
      setWatchQuotes([]);
      setSyncMsg(null);
      setSearchTerm('');
      setInstFilter('ALL');
      setChangeFilter('ALL');
      setOnlyCrossHeld(false);

      let browserCacheCleared = 0;
      try {
        localStorage.clear();
        browserCacheCleared += 1;
      } catch {
        // ignore storage restrictions
      }
      try {
        sessionStorage.clear();
        browserCacheCleared += 1;
      } catch {
        // ignore storage restrictions
      }
      try {
        if (typeof window !== 'undefined' && 'caches' in window && window.caches) {
          const keys = await window.caches.keys();
          await Promise.all(keys.map((k) => window.caches.delete(k)));
          browserCacheCleared += keys.length;
        }
      } catch {
        // ignore cache storage restrictions
      }

      const clearRes = await fetch('/api/cache/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ resetAccounts: true }),
      });
      const clearJson = await clearRes.json().catch(() => null);
      if (!clearRes.ok) {
        throw new Error(clearJson?.error || '系统全盘初始化失败');
      }

      // Reset in-flight locks so fresh fetches bypass any pending throttling
      fastInFlightRef.current = false;
      slowInFlightRef.current = false;

      await Promise.all([
        fetchFastRealtime(),
        fetchSlowAnalytics(),
        fetch('/api/market/long-trajectory', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((lt: LongTrajectoryPayload | null) => {
            if (lt) setLongTrajectory(lt);
          })
          .catch(() => {}),
        fetch('/api/holdings/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ period: syncTargetPeriod, source: 'eastmoney' }),
        })
          .then(async () => {
            const hRes = await fetch(`/api/holdings?period=${syncTargetPeriod}`, {
              cache: 'no-store',
            });
            if (hRes.ok) {
              setHoldings((await hRes.json()) as HoldingsWithQuarters);
            }
          })
          .catch(() => {}),
        fetchPaperSummary(),
        fetchGlobalPaper(true),
      ]);

      setInitAck(false);
      setInitConfirmOpen(false);
      const memCount = Array.isArray(clearJson?.clearedMemoryModules)
        ? clearJson.clearedMemoryModules.length
        : 0;
      const diskCount = Array.isArray(clearJson?.clearedDiskFiles)
        ? clearJson.clearedDiskFiles.length
        : 0;
      showCacheNotice(
        'ok',
        `全盘初始化完成：7大市场已恢复 ¥100万 底仓（0持仓），并清零服务端 ${memCount} 个内存池 · ${diskCount} 个磁盘文件 · 浏览器 ${browserCacheCleared} 项缓存`
      );
    } catch (err) {
      showCacheNotice(
        'err',
        err instanceof Error ? err.message : '全盘初始化失败，请稍后重试'
      );
    } finally {
      setClearingCache(false);
      setEtfLoading(false);
    }
  }, [
    clearingCache,
    fetchFastRealtime,
    fetchGlobalPaper,
    fetchPaperSummary,
    fetchSlowAnalytics,
    showCacheNotice,
  ]);

  const buildAutopilotPayload = useCallback(
    (force: boolean) => {
      const sectorMapByTs = new Map<string, string>();
      const nationalTeamSet = new Set<string>();
      for (const r of holdings?.records ?? []) {
        nationalTeamSet.add(r.tsCode);
        if (!sectorMapByTs.has(r.tsCode) && r.industry) {
          sectorMapByTs.set(r.tsCode, r.industry);
        }
      }
      const lhbGeneByTs = new Map<string, LhbArchetype>();
      for (const lhb of marketNews?.lhbList ?? []) {
        if (lhb.tsCode) {
          lhbGeneByTs.set(lhb.tsCode, classifyLhbSignal(lhb).archetype);
        }
      }
      const breadth = marketFlow?.breadth;
      const upN = breadth?.allStocksUp ?? breadth?.upCount ?? 0;
      const downN = breadth?.allStocksDown ?? breadth?.downCount ?? 0;
      const totalBd = upN + downN;
      const breadthAdvancePct = totalBd > 0 ? (upN / totalBd) * 100 : null;
      const hs300Quote = marketFlow?.indices.find((i) => i.symbol === 'sh000300');
      const topInflowSectors = (marketFlow?.sectors ?? [])
        .filter((s) => s.mainNetInflowYi > 0)
        .sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi)
        .slice(0, 6)
        .map((s) => s.name);

      const etfCandidates = effectiveEtfItems.map((e) => ({
        tsCode: e.tsCode,
        code: e.code,
        name: e.name,
        indexName: e.indexName,
        tier: e.tier,
        price: e.price,
        changePct: e.changePct,
        volumeRatio: e.volumeRatio,
        signalLevel: e.signalLevel,
      }));

      const seenStockCodes = new Set<string>();
      const stockCandidates: {
        tsCode: string;
        code: string;
        name: string;
        sector: string;
        price: number;
        changePct: number;
        mainNetYi: number;
        superLargeYi: number;
        sourceTag: string;
        isStealthSleeper?: boolean;
        hasExplosiveGene60d?: boolean;
        stealthScore?: number;
        volumeRatio?: number;
        mainNetRatioPct?: number;
        circMvYi?: number;
        isNationalTeamHeld?: boolean;
        lhbArchetype?: LhbArchetype;
      }[] = [];

      // Inject discovered Cold Stealth Sleepers first so pre-breakout multi-board candidates get full evaluation
      for (const sl of stealthData?.items ?? []) {
        if (!sl.tsCode || seenStockCodes.has(sl.tsCode)) continue;
        seenStockCodes.add(sl.tsCode);
        stockCandidates.push({
          tsCode: sl.tsCode,
          code: sl.code,
          name: sl.name,
          sector: sl.sector || '冷门潜伏',
          price: sl.price,
          changePct: sl.changePct,
          mainNetYi: sl.mainNetYi,
          superLargeYi: sl.superLargeYi,
          sourceTag: '暗盘潜伏',
          isStealthSleeper: true,
          hasExplosiveGene60d: (sl as { hasExplosiveGene60d?: boolean }).hasExplosiveGene60d,
          stealthScore: sl.stealthScore,
          volumeRatio: sl.volumeRatio,
          mainNetRatioPct: sl.mainNetRatioPct,
          circMvYi: sl.circMvYi,
        });
      }

      for (const st of marketNews?.mainBuyList ?? []) {
        if (!st.tsCode || seenStockCodes.has(st.tsCode)) continue;
        seenStockCodes.add(st.tsCode);
        stockCandidates.push({
          tsCode: st.tsCode,
          code: st.code,
          name: st.name,
          sector: sectorMapByTs.get(st.tsCode) ?? topInflowSectors[0] ?? '主力净买榜',
          price: st.price,
          changePct: st.changePct,
          mainNetYi: st.mainNetYi,
          superLargeYi: st.superLargeYi,
          sourceTag: '今日主力净买前排',
        });
      }

      for (const lhb of marketNews?.lhbList ?? []) {
        if (!lhb.tsCode || seenStockCodes.has(lhb.tsCode) || lhb.netYi <= 0.15) continue;
        seenStockCodes.add(lhb.tsCode);
        stockCandidates.push({
          tsCode: lhb.tsCode,
          code: lhb.code,
          name: lhb.name,
          sector: sectorMapByTs.get(lhb.tsCode) ?? topInflowSectors[0] ?? '龙虎榜强股',
          price: lhb.close,
          changePct: lhb.changePct,
          mainNetYi: lhb.netYi,
          superLargeYi: Number((lhb.buyYi * 0.45).toFixed(2)),
          sourceTag: '龙虎榜净买入',
          isNationalTeamHeld: nationalTeamSet.has(lhb.tsCode),
          lhbArchetype: lhbGeneByTs.get(lhb.tsCode),
        });
      }

      // Attach National Team & LHB seat-gene tags across all discovered candidates
      for (const cand of stockCandidates) {
        if (cand.isNationalTeamHeld === undefined) {
          cand.isNationalTeamHeld = nationalTeamSet.has(cand.tsCode);
        }
        if (!cand.lhbArchetype) {
          cand.lhbArchetype = lhbGeneByTs.get(cand.tsCode);
        }
      }

      const caution = evaluateNationalTeamCaution(
        longTrajectory,
        trajectory?.dailyTrajectory,
        etfShares,
        marketFlow?.fourTierFlow
      );

      const usdcnhQuote = marketFlow?.globalWindvanes?.find(
        (g) => g.symbol === 'USDCNH'
      );
      const a50Quote = marketFlow?.globalWindvanes?.find(
        (g) => g.symbol === 'CHA50'
      );
      const sectorStreaks = (marketFlow?.sectorRotation5d?.rows ?? [])
        .filter((r) => r.streakInflowDays >= 2)
        .map((r) => ({
          name: r.name,
          streakDays: r.streakInflowDays,
          net5dYi: r.net5dYi,
        }));

      return {
        force,
        cautionLevel: caution.level,
        resonanceScore: etfData?.resonanceScore?.totalScore ?? 50,
        breadthAdvancePct,
        hs300ChangePct: hs300Quote?.changePct ?? null,
        cyclePhase: ladderMeta.cyclePhase,
        sealRatePct:
          marketFlow?.sentimentPool?.sealRatePct ?? ladderMeta.sealRatePct ?? null,
        limitDownCount:
          marketFlow?.sentimentPool?.limitDownCount ?? ladderMeta.limitDownCount ?? null,
        promotionRatePct: ladderMeta.promotionRatePct ?? null,
        usdcnhChangePct: usdcnhQuote?.changePct ?? null,
        a50ChangePct: a50Quote?.changePct ?? null,
        topInflowSectors,
        sectorStreaks,
        etfCandidates,
        stockCandidates,
        newsItems: (marketNews?.items ?? []).slice(0, 35).map((n) => ({
          title: n.title,
          summary: n.summary,
        })),
      };
    },
    [
      holdings?.records,
      marketFlow,
      effectiveEtfItems,
      marketNews?.mainBuyList,
      marketNews?.lhbList,
      marketNews?.items,
      stealthData?.items,
      etfShares,
      longTrajectory,
      trajectory?.dailyTrajectory,
      etfData?.resonanceScore?.totalScore,
      ladderMeta,
    ]
  );

  const buildAutopilotPayloadRef = useRef(buildAutopilotPayload);
  useEffect(() => {
    buildAutopilotPayloadRef.current = buildAutopilotPayload;
  }, [buildAutopilotPayload]);

  const getPreOpenPayload = useCallback(
    () => buildAutopilotPayloadRef.current(true),
    []
  );

  const runAutopilotCycle = useCallback(
    async (force = false): Promise<boolean> => {
      if (autopilotLockRef.current) return false;
      autopilotLockRef.current = true;
      const seq = ++paperSeqRef.current;
      if (force) setAutopilotBusy(true);
      try {
        const res = await fetch('/api/paper/autopilot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildAutopilotPayloadRef.current(force)),
        });
        if (!res.ok) return false;
        const json = await res.json();
        if (json?.summary && seq === paperSeqRef.current) setPaperSummary(json.summary);
        setNextAutoTickAt(Date.now() + autoIntervalSecRef.current * 1000);
        return true;
      } catch {
        return false;
      } finally {
        autopilotLockRef.current = false;
        if (force) setAutopilotBusy(false);
      }
    },
    []
  );

  const handlePaperConfig = useCallback(
    async (patch: { autoPilotEnabled?: boolean }): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++paperSeqRef.current;
      try {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'CONFIG', ...patch }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, error: json?.error ?? '切换 A 股 AI 托管状态失败' };
        }
        if (json?.summary && seq === paperSeqRef.current) setPaperSummary(json.summary);
        return { ok: true };
      } catch {
        return { ok: false, error: '网络请求失败，请稍后重试' };
      }
    },
    []
  );

  const handlePaperReset = useCallback(
    async (initialCapital: number): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++paperSeqRef.current;
      try {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'RESET', initialCapital }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, error: json?.error ?? '重置 A 股资金失败' };
        }
        if (json?.summary && seq === paperSeqRef.current) setPaperSummary(json.summary);
        return { ok: true };
      } catch {
        return { ok: false, error: '网络请求失败，请稍后重试' };
      }
    },
    []
  );

  const handlePaperAdjustCapital = useCallback(
    async (
      mode: 'deposit' | 'withdraw',
      amount: number
    ): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++paperSeqRef.current;
      try {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: mode === 'deposit' ? 'DEPOSIT' : 'WITHDRAW',
            amount,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          return { ok: false, error: json?.error ?? '资金调整失败' };
        }
        if (json?.summary && seq === paperSeqRef.current) setPaperSummary(json.summary);
        return { ok: true };
      } catch {
        return { ok: false, error: '网络请求失败，请稍后重试' };
      }
    },
    []
  );

  const newsRef = useRef(marketNews?.items);
  useEffect(() => {
    newsRef.current = marketNews?.items;
  }, [marketNews?.items]);

  const runGlobalAutopilotCycle = useCallback(
    async (target: GlobalMarketId | 'ALL', force: boolean): Promise<boolean> => {
      if (globalAutopilotLockRef.current) return false;
      globalAutopilotLockRef.current = true;
      const seq = ++globalSeqRef.current;
      setGlobalAutopilotBusy(true);
      try {
        const newsHeadlines = (newsRef.current ?? []).slice(0, 35).map((n) => ({
          title: n.title,
          summary: n.summary,
        }));
        const res = await fetch('/api/paper/global/autopilot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ market: target, force, newsHeadlines }),
        });
        if (!res.ok) return false;
        const json = await res.json();
        if (json?.feeds && seq === globalSeqRef.current) setGlobalFeeds(json.feeds);
        if (json?.summaries && seq === globalSeqRef.current) setGlobalSummaries(json.summaries);
        setNextAutoTickAt(Date.now() + autoIntervalSecRef.current * 1000);
        return true;
      } catch {
        return false;
      } finally {
        globalAutopilotLockRef.current = false;
        setGlobalAutopilotBusy(false);
      }
    },
    []
  );

  const handleGlobalToggleAutopilot = useCallback(
    async (
      market: GlobalMarketId,
      autoPilotEnabled: boolean
    ): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++globalSeqRef.current;
      try {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'TOGGLE_AUTOPILOT',
            market,
            autoPilotEnabled,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, error: json?.error ?? '切换 AI 托管状态失败' };
        }
        if (json?.feeds && seq === globalSeqRef.current) setGlobalFeeds(json.feeds);
        if (json?.summaries && seq === globalSeqRef.current) setGlobalSummaries(json.summaries);
        return { ok: true };
      } catch {
        return { ok: false, error: '网络请求失败，请稍后重试' };
      }
    },
    []
  );

  const handleGlobalReset = useCallback(
    async (
      target: GlobalMarketId | 'ALL',
      initialCapitalRmb: number
    ): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++globalSeqRef.current;
      try {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            target === 'ALL'
              ? { action: 'RESET_ALL', initialCapitalRmb }
              : { action: 'RESET_ONE', market: target, initialCapitalRmb }
          ),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, error: json?.error ?? '重置模拟盘资金失败' };
        }
        if (json?.feeds && seq === globalSeqRef.current) setGlobalFeeds(json.feeds);
        if (json?.summaries && seq === globalSeqRef.current) setGlobalSummaries(json.summaries);
        return { ok: true };
      } catch {
        return { ok: false, error: '网络请求失败，请稍后重试' };
      }
    },
    []
  );

  const handleGlobalAdjustCapital = useCallback(
    async (
      mode: 'deposit' | 'withdraw',
      market: GlobalMarketId,
      payload: {
        currency: 'CNY' | 'USD' | 'USDT';
        rawAmount: number;
        amountRmb: number;
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++globalSeqRef.current;
      try {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: mode === 'deposit' ? 'DEPOSIT_ONE' : 'WITHDRAW_ONE',
            market,
            currency: payload.currency,
            rawAmount: payload.rawAmount,
            amountRmb: payload.amountRmb,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          return { ok: false, error: json?.error ?? '海外账户资金调整失败' };
        }
        if (json?.feeds && seq === globalSeqRef.current) setGlobalFeeds(json.feeds);
        if (json?.summaries && seq === globalSeqRef.current) setGlobalSummaries(json.summaries);
        return { ok: true };
      } catch {
        return { ok: false, error: '网络请求失败，请稍后重试' };
      }
    },
    []
  );

  // Initial load inside async effect
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      try {
        const [etfRes, aggRes, mktRes, sharesRes, trajRes, holdRes, cfgRes] =
          await Promise.all([
            fetch('/api/etf/realtime', { cache: 'no-store' }),
            fetch('/api/etf/aggregate', { cache: 'no-store' }),
            fetch('/api/market/flow', { cache: 'no-store' }),
            fetch('/api/etf/shares', { cache: 'no-store' }),
            fetch('/api/market/trajectory', { cache: 'no-store' }),
            fetch('/api/holdings', { cache: 'no-store' }),
            fetch('/api/config', { cache: 'no-store' }),
          ]);

        if (!cancelled) {
          if (etfRes.ok) {
            const data: EtfApiResponse = await etfRes.json();
            applyEtfPayload(data);
          } else {
            const errJson = await etfRes.json().catch(() => null);
            setEtfError(errJson?.error || '初始化实时行情失败，请稍后刷新');
          }
        }
        if (!cancelled && aggRes.ok) {
          const aData: AggregateApiResponse = await aggRes.json();
          setAggData(aData);
        }
        if (!cancelled && mktRes.ok) {
          const mData: MarketFlowPayload = await mktRes.json();
          setMarketFlow(mData);
        }
        if (!cancelled && sharesRes.ok) {
          const sData: EtfSharesPayload = await sharesRes.json();
          setEtfShares(sData);
        }
        if (!cancelled && trajRes.ok) {
          const tData: TrajectoryPayload = await trajRes.json();
          setTrajectory(tData);
        }
        if (!cancelled && holdRes.ok) {
          const hData: HoldingsWithQuarters = await holdRes.json();
          setHoldings(hData);
        }
        if (!cancelled && cfgRes.ok) {
          const cData: {
            volumeRatioThreshold?: number;
          } = await cfgRes.json();
          if (
            typeof cData.volumeRatioThreshold === 'number' &&
            Number.isFinite(cData.volumeRatioThreshold)
          ) {
            setConfiguredThreshold(cData.volumeRatioThreshold);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setEtfError(err instanceof Error ? err.message : '初始化网络异常，请点击刷新重试');
        }
      } finally {
        if (!cancelled) setEtfLoading(false);
      }
    };
    init();
    fetch('/api/market/long-trajectory', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((lt: LongTrajectoryPayload | null) => {
        if (!cancelled && lt) setLongTrajectory(lt);
      })
      .catch(() => {});
    fetch('/api/market/news', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((nw: MarketNewsPayload | null) => {
        if (!cancelled && nw) setMarketNews(nw);
      })
      .catch(() => {});
    fetch('/api/market/ipo', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((ipo: IpoCalendarPayload | null) => {
        if (!cancelled && ipo) setIpoData(ipo);
      })
      .catch(() => {});
    fetch('/api/market/stealth', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((st: StealthSleeperPayload | null) => {
        if (!cancelled && st) setStealthData(st);
      })
      .catch(() => {});
    fetch('/api/paper', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((res: { summary?: PaperAccountSummary } | null) => {
        if (!cancelled && res?.summary) setPaperSummary(res.summary);
      })
      .catch(() => {});
    fetch('/api/paper/global', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          res: {
            feeds?: GlobalMarketFeedBundle;
            summaries?: GlobalPaperStoreSummary;
          } | null
        ) => {
          if (!cancelled && res?.feeds) setGlobalFeeds(res.feeds);
          if (!cancelled && res?.summaries) setGlobalSummaries(res.summaries);
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [applyEtfPayload]);

  // Watchlist localStorage load & quote polling
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      try {
        const raw = localStorage.getItem('ashare_watchlist_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            setWatchedCodes(
              parsed.filter((s): s is string => typeof s === 'string').slice(0, 20)
            );
          }
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const persistWatchlist = useCallback((next: string[]) => {
    setWatchedCodes(next);
    try {
      localStorage.setItem('ashare_watchlist_v1', JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  }, []);

  const toggleWatchCode = useCallback(
    (tsCode: string) => {
      if (watchedCodes.includes(tsCode)) {
        persistWatchlist(watchedCodes.filter((c) => c !== tsCode));
      } else {
        persistWatchlist([tsCode, ...watchedCodes].slice(0, 20));
      }
    },
    [watchedCodes, persistWatchlist]
  );

  const removeWatchCode = useCallback(
    (tsCode: string) => {
      persistWatchlist(watchedCodes.filter((c) => c !== tsCode));
    },
    [watchedCodes, persistWatchlist]
  );

  useEffect(() => {
    watchedCodesRef.current = watchedCodes;
  }, [watchedCodes]);

  useEffect(() => {
    if (holdings?.reportPeriod && /^\d{8}$/.test(holdings.reportPeriod)) {
      syncHoldingsPeriodRef.current = holdings.reportPeriod;
    }
  }, [holdings?.reportPeriod]);

  useEffect(() => {
    if (watchedCodes.length === 0) {
      const clearId = requestAnimationFrame(() => setWatchQuotes([]));
      return () => cancelAnimationFrame(clearId);
    }
    let cancelled = false;
    const pullQuotes = async () => {
      try {
        const res = await fetch(
          `/api/market/quotes?codes=${encodeURIComponent(watchedCodes.join(','))}`,
          { cache: 'no-store' }
        );
        if (!cancelled && res.ok) {
          const json = await res.json();
          if (Array.isArray(json?.items)) {
            setWatchQuotes(json.items);
          }
        }
      } catch {
        // ignore transient quote blip
      }
    };
    pullQuotes();
    if (!inTradingSession || !autoRefresh) return () => { cancelled = true; };
    const timer = setInterval(pullQuotes, 12_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [watchedCodes, inTradingSession, autoRefresh]);

  const handleThresholdChange = useCallback(async (nextVal: number) => {
    setConfiguredThreshold(nextVal);
    setThresholdSaving(true);
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ volumeRatioThreshold: nextVal }),
      });
      if (res.ok) {
        await fetchFastRealtime();
      }
    } catch {
      // ignore
    } finally {
      setThresholdSaving(false);
    }
  }, [fetchFastRealtime]);

  // Back-to-top scroll listener
  useEffect(() => {
    const onScroll = () => {
      setShowBackTop(window.scrollY > 420);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Keep trading-session state synced every 15s (auto-starts 3s polling on market open)
  useEffect(() => {
    const syncSessionFlag = () => setInTradingSession(isAShareTradingSession());
    const initId = requestAnimationFrame(syncSessionFlag);
    const clockTimer = setInterval(syncSessionFlag, 15000);
    return () => {
      cancelAnimationFrame(initId);
      clearInterval(clockTimer);
    };
  }, []);

  // Real-time polling ONLY during A-share trading hours (3s fast / 30s analytics);
  // completely stops background polling when market is closed (off-hours).
  useEffect(() => {
    if (!autoRefresh || !inTradingSession) return;
    const fastTimer = setInterval(() => {
      fetchFastRealtime();
    }, 3000);
    const slowTimer = setInterval(() => {
      fetchSlowAnalytics();
      fetchPaperSummary();
    }, 30000);
    return () => {
      clearInterval(fastTimer);
      clearInterval(slowTimer);
    };
  }, [autoRefresh, inTradingSession, fetchFastRealtime, fetchSlowAnalytics, fetchPaperSummary]);

  // Browser-open Zero-Intervention AI Autopilot:
  // 1) Runs immediately after initial telemetry loads (no waiting)
  // 2) Loops automatically every 30s across A-share (CST hours) & all active global markets (Crypto 24/7, Futures, US/JP/KR/TW sessions)
  // 3) Catches up immediately on tab refocus; closing the browser stops all operations while keeping persistent state on disk.
  useEffect(() => {
    if (!paperSummary?.autoPilotEnabled || !inTradingSession) return;
    const initTimer = setTimeout(() => {
      runAutopilotCycle(false);
    }, 1200);
    const timer = setInterval(() => {
      runAutopilotCycle(false);
    }, autoIntervalSec * 1000);
    return () => {
      clearTimeout(initTimer);
      clearInterval(timer);
    };
  }, [paperSummary?.autoPilotEnabled, inTradingSession, runAutopilotCycle, autoIntervalSec]);

  const globalAutoAnyOpenRef = useRef(true);
  useEffect(() => {
    if (!globalSummaries) {
      globalAutoAnyOpenRef.current = true;
      return;
    }
    globalAutoAnyOpenRef.current = GLOBAL_MARKET_IDS.some(
      (m) => globalSummaries[m]?.autoPilotEnabled && (globalFeeds?.drivers[m]?.sessionOpen ?? true)
    );
  }, [globalSummaries, globalFeeds]);

  useEffect(() => {
    const initTimer = setTimeout(() => {
      runGlobalAutopilotCycle('ALL', false);
    }, 1000);
    const timer = setInterval(() => {
      runGlobalAutopilotCycle('ALL', false);
    }, autoIntervalSec * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && globalAutoAnyOpenRef.current) {
        runGlobalAutopilotCycle('ALL', false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(initTimer);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [runGlobalAutopilotCycle, autoIntervalSec]);

  const handleSyncHoldings = async () => {
    const targetPeriod =
      holdings?.reportPeriod && /^\d{8}$/.test(holdings.reportPeriod)
        ? holdings.reportPeriod
        : '20260930';
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch('/api/holdings/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period: targetPeriod, source: 'eastmoney' }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || '同步失败');
      }
      // Re-fetch /api/holdings to also get updated cachedQuarters list
      const hRes = await fetch(`/api/holdings?period=${targetPeriod}`, {
        cache: 'no-store',
      });
      if (hRes.ok) {
        const full: HoldingsWithQuarters = await hRes.json();
        setHoldings(full);
      } else {
        setHoldings(data);
      }
      setSyncMsg({
        type: 'ok',
        text: `已同步 ${data.reportPeriod} 季报：共匹配汪汪队持股 ${data.records.length} 条记录`,
      });
    } catch (err) {
      setSyncMsg({
        type: 'err',
        text: err instanceof Error ? err.message : '同步失败',
      });
    } finally {
      setSyncing(false);
    }
  };

  const filteredEtfs = useMemo(() => {
    return effectiveEtfItems.filter((item) => {
      if (tierFilter !== 'ALL' && item.tier !== tierFilter) return false;
      if (onlyAlerts && item.signalLevel === 'NORMAL') return false;
      return true;
    });
  }, [effectiveEtfItems, tierFilter, onlyAlerts]);

  const selectedEtfItem = useMemo(() => {
    if (!selectedEtfCode) return null;
    const cleanCode = selectedEtfCode.replace(/\.(SH|SZ|BJ)$/i, '');
    return effectiveEtfItems.find((i) => i.code === cleanCode) ?? null;
  }, [selectedEtfCode, effectiveEtfItems]);

  const crossHeldMap = useMemo(() => {
    const map = new Map<string, Set<InstitutionCategory>>();
    if (!holdings) return map;
    for (const r of holdings.records) {
      const set = map.get(r.tsCode) ?? new Set<InstitutionCategory>();
      set.add(r.institution);
      map.set(r.tsCode, set);
    }
    return map;
  }, [holdings]);

  const filteredRecords = useMemo(() => {
    if (!holdings) return [];
    const q = searchTerm.trim().toLowerCase();
    return holdings.records.filter((r) => {
      if (instFilter !== 'ALL' && r.institution !== instFilter) return false;
      if (changeFilter !== 'ALL' && r.changeType !== changeFilter) return false;
      if (onlyCrossHeld) {
        const count = crossHeldMap.get(r.tsCode)?.size ?? 0;
        if (count < 2) return false;
      }
      if (q) {
        const hit =
          r.symbol.toLowerCase().includes(q) ||
          r.name.toLowerCase().includes(q) ||
          r.holderName.toLowerCase().includes(q) ||
          matchHoldingsIndustry(r.industry, searchTerm);
        if (!hit) return false;
      }
      return true;
    });
  }, [
    holdings,
    instFilter,
    changeFilter,
    onlyCrossHeld,
    crossHeldMap,
    searchTerm,
  ]);

  const isHoldingsFiltered =
    searchTerm.trim() !== '' ||
    instFilter !== 'ALL' ||
    changeFilter !== 'ALL' ||
    onlyCrossHeld;

  const displayedRecords = useMemo(() => {
    if (showAllHoldings || isHoldingsFiltered) return filteredRecords;
    return filteredRecords.slice(0, 20);
  }, [filteredRecords, showAllHoldings, isHoldingsFiltered]);

  const shareSnapshotMap = useMemo(
    () => new Map((etfShares?.snapshots ?? []).map((s) => [s.code, s])),
    [etfShares]
  );

  const stockMarketContext = useMemo(() => {
    const caution = evaluateNationalTeamCaution(
      longTrajectory,
      trajectory?.dailyTrajectory,
      etfShares,
      marketFlow?.fourTierFlow
    );
    const advice = evaluateMarketQuantAdvice({
      marketFlow,
      caution,
      resonanceScore: etfData?.resonanceScore,
      etfShares,
      dailyTrajectory: trajectory?.dailyTrajectory,
      longData: longTrajectory,
      alertCount: effectiveAlertCount,
      unusualAlerts: marketNews?.unusualAlerts,
    });
    const hs300Quote = marketFlow?.indices.find((i) => i.symbol === 'sh000300');
    return {
      trapStatus: advice.trapBottom.status,
      cautionLevel: caution.level,
      globalLevel: advice.globalMacro.level,
      cyclePhase: advice.macroDiagnosis.cyclePhase,
      hs300ChangePct: hs300Quote?.changePct ?? null,
    };
  }, [
    longTrajectory,
    trajectory?.dailyTrajectory,
    etfShares,
    marketFlow,
    etfData?.resonanceScore,
    effectiveAlertCount,
    marketNews?.unusualAlerts,
  ]);

  const totalPaperTickets =
    (paperSummary?.positions.length ?? 0) +
    GLOBAL_MARKET_IDS.reduce(
      (sum, m) => sum + (globalSummaries?.[m]?.positions.length ?? 0),
      0
    );
  const poolsHeaderReady = Boolean(paperSummary && globalSummaries);
  const headerCombinedAssets =
    (paperSummary?.totalAssets ?? 1_000_000) +
    GLOBAL_MARKET_IDS.reduce(
      (sum, m) => sum + (globalSummaries?.[m]?.totalEquityRmb ?? 1_000_000),
      0
    );
  const headerCombinedInitial =
    (paperSummary?.initialCapital ?? 1_000_000) +
    GLOBAL_MARKET_IDS.reduce(
      (sum, m) => sum + (globalSummaries?.[m]?.initialCapitalRmb ?? 1_000_000),
      0
    );
  const headerCombinedRetPct =
    headerCombinedInitial > 0
      ? ((headerCombinedAssets - headerCombinedInitial) / headerCombinedInitial) * 100
      : 0;
  const activeAiPoolsCount =
    (paperSummary?.autoPilotEnabled ? 1 : 0) +
    GLOBAL_MARKET_IDS.filter((m) => globalSummaries?.[m]?.autoPilotEnabled).length;

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-[#080a0f] text-slate-100">
      {/* Institutional Obsidian Pro Header Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#080a0f]/92 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-2.5 px-3 py-2 sm:px-5 sm:py-2.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/10 text-sky-300">
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-base font-bold tracking-tight text-white">
                <span>A股资金雷达</span>
                <span className="hidden rounded border border-white/[0.12] bg-[#111622] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300 sm:inline-block">
                  QUANT PRO
                </span>
              </div>
              <p className="hidden text-[11px] leading-none text-slate-400 xl:block">
                国家队ETF · 多策略量化 · 统一OMS台账
              </p>
            </div>
          </div>

          {/* Center Global A-Share Search */}
          <div className="order-3 w-full sm:order-none sm:w-auto">
            <GlobalStockSearch onSelectStock={openDeepStock} />
          </div>

          {/* Right Controls: 4 Institutional Workspaces + Telemetry (Streamlined Header) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              role="tablist"
              aria-label="机构工作区切换"
              className="bd-inset inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.1] p-0.5 tabular-nums"
            >
              <button
                type="button"
                role="tab"
                aria-selected={workspaceTab === 'trade'}
                onClick={() => switchWorkspaceTab('trade')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  workspaceTab === 'trade'
                    ? 'bg-sky-500/20 text-white ring-1 ring-sky-400/55'
                    : 'text-slate-200 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Bot className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                <span>量化交易台</span>
                <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[11px] font-bold text-sky-200">
                  {totalPaperTickets}仓
                </span>
                <strong className="hidden font-mono font-bold text-white md:inline">
                  {poolsHeaderReady ? fmtAssetsCompact(headerCombinedAssets) : '--'}
                </strong>
                {poolsHeaderReady && (
                  <span
                    className={`hidden font-mono font-bold xl:inline ${
                      headerCombinedRetPct >= 0 ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {headerCombinedRetPct >= 0 ? '+' : ''}
                    {headerCombinedRetPct.toFixed(2)}%
                  </span>
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={workspaceTab === 'radar'}
                onClick={() => switchWorkspaceTab('radar')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  workspaceTab === 'radar'
                    ? 'bg-sky-500/20 text-white ring-1 ring-sky-400/55'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Activity className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                <span>资金雷达</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={workspaceTab === 'strategy'}
                onClick={() => switchWorkspaceTab('strategy')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  workspaceTab === 'strategy'
                    ? 'bg-sky-500/20 text-white ring-1 ring-sky-400/55'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Layers className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                <span>策略实验室</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={workspaceTab === 'blotter'}
                onClick={() => switchWorkspaceTab('blotter')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  workspaceTab === 'blotter'
                    ? 'bg-sky-500/20 text-white ring-1 ring-sky-400/55'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                <span>OMS账单</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setBriefOpen(true)}
              title="打开华尔街首席战略台：牛熊周期、宏观四象限与变盘触发器"
              className="bd-card inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/[0.12] px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:border-sky-400/50 hover:text-white"
            >
              <BookOpen className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              <span className="hidden lg:inline">宏观简报</span>
            </button>

            {/* Unified Live Telemetry Status Capsule (Session + Auto-Refresh + Manual Sync) */}
            <div
              className={`bd-card flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${
                inTradingSession && !autoRefresh ? 'border-amber-400/40 bg-amber-500/10' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  const next = !autoRefresh;
                  setAutoRefresh(next);
                  showCacheNotice(
                    'ok',
                    next
                      ? '已恢复 A 股盘中 3s 自动刷新推送'
                      : '已暂停 A 股自动刷新（7池 AI 后台巡检独立保持运行）'
                  );
                }}
                aria-label="切换自动刷新"
                title={
                  !inTradingSession
                    ? '休市期间停止自动拉取，开盘自动恢复 3s 刷新'
                    : autoRefresh
                      ? '当前盘中实时 3s 自动刷新，点击暂停'
                      : '已暂停盘中自动刷新，点击恢复'
                }
                className="inline-flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 font-medium text-slate-300 transition hover:bg-white/[0.05] hover:text-white"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    autoRefresh && inTradingSession
                      ? 'bg-sky-400'
                      : 'bg-slate-400'
                  }`}
                />
                <span className="font-mono tabular-nums text-slate-100">
                  {etfData ? formatTime(etfData.updatedAt) : '连接中'}
                </span>
                <span className="hidden text-slate-500 sm:inline">·</span>
                {!inTradingSession ? (
                  <span className="hidden text-slate-400 sm:inline">休市</span>
                ) : autoRefresh ? (
                  <span className="hidden items-center gap-0.5 text-amber-300 sm:inline-flex">
                    <Pause className="h-2.5 w-2.5" aria-hidden="true" />
                    3s
                  </span>
                ) : (
                  <span className="hidden items-center gap-0.5 text-sky-300 sm:inline-flex">
                    <Play className="h-2.5 w-2.5" aria-hidden="true" />
                    暂停
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={handleManualRefresh}
                aria-label="立即刷新"
                title="立即强制刷新实时行情、持仓估值与动态扫描池"
                className="cursor-pointer rounded p-1 text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={`h-3 w-3 ${etfLoading ? 'animate-spin text-indigo-400' : ''}`}
                />
              </button>
            </div>

            <span className="mx-0.5 hidden h-4 w-px bg-white/[0.12] sm:inline-block" aria-hidden="true" />

            <button
              type="button"
              disabled={clearingCache}
              onClick={() => {
                setInitAck(false);
                setInitConfirmOpen(true);
              }}
              aria-label="系统全盘初始化"
              title="高危操作：重置全部持仓、盈亏流水与追加金额（7大市场恢复¥100万底仓）并清零所有前后端缓存（需弹窗勾选二次确认）"
              className="bd-card inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] px-2 py-1 text-xs font-medium text-rose-200/90 transition hover:border-rose-400/65 hover:bg-rose-500/15 hover:text-white disabled:cursor-wait disabled:opacity-60"
            >
              {clearingCache ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-rose-300" aria-hidden="true" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5 text-rose-300/85" aria-hidden="true" />
              )}
              <span className="hidden md:inline">{clearingCache ? '初始化中' : '系统初始化'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative mx-auto w-full max-w-[1920px] flex-1 space-y-2.5 px-3 pt-2 pb-8 sm:space-y-2.5 sm:px-4 sm:pt-2.5 sm:pb-8">
        {workspaceTab === 'radar' ? (
          <>
            {/* Persistent Compact Top: 6 Benchmarks + All-A Breadth + Global Ticker Bar */}
            <div id="sec-indices" className="scroll-mt-14 space-y-1.5">
              <HeaderIndicesStrip
                marketFlow={marketFlow}
                newsItems={marketNews?.items}
              />

              <CapitalSignalBar
                etfItems={effectiveEtfItems}
                totalTurnoverYi={etfData?.totalTurnoverYi}
                alertCount={effectiveAlertCount}
                resonanceScore={etfData?.resonanceScore}
                etfShares={etfShares}
                longData={longTrajectory}
                dailyTrajectory={trajectory?.dailyTrajectory}
                intradayTrajectory={trajectory?.intradayTrajectory}
                marketFlow={marketFlow}
                unusualAlerts={marketNews?.unusualAlerts}
                holdingsCount={holdings?.totalStockCount}
                onOpenArchive={jumpToDetailTable}
              />

              <WatchlistBar
                watchedCodes={watchedCodes}
                quotes={watchQuotes}
                onSelectStock={openDeepStock}
                onRemoveWatch={removeWatchCode}
              />
            </div>

            {/* Streamlined Radar Sub-View Switcher (Eliminates 4000px vertical marathon) */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b0f17] px-3 py-1.5">
              <div className="flex flex-wrap items-center gap-1 text-xs">
                {(
                  [
                    { id: 'flow', label: '全景资金流向 & 暗盘潜伏' },
                    { id: 'heatmap', label: '全市场面积热力图' },
                    { id: 'rotation', label: '连板天梯 · 5日轮动 & 全球风向' },
                    { id: 'archive', label: '国家队季报底仓 & 12只宽基ETF' },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setRadarSubTab(sub.id)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                      radarSubTab === sub.id
                        ? 'bg-sky-500/20 text-white ring-1 ring-sky-400/45'
                        : 'text-slate-400 hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    <span>{sub.label}</span>
                    {sub.id === 'archive' && (
                      <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-sky-200">
                        {holdings ? `${holdings.totalStockCount}重仓` : '--'}
                        {effectiveAlertCount > 0 ? ` · ${effectiveAlertCount}放量` : ''}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <label
                  title="自定义宽基 ETF 盘中放量报警阈值（同步保存至本地 config.json）"
                  className="bd-inset inline-flex items-center gap-1 rounded-lg border border-white/[0.08] px-2 py-1 text-xs text-slate-300"
                >
                  <SlidersHorizontal className="h-3 w-3 text-amber-300" aria-hidden="true" />
                  <span className="text-[11px] text-slate-400">ETF放量阈值</span>
                  <select
                    value={String(activeThreshold)}
                    disabled={thresholdSaving}
                    onChange={(e) => handleThresholdChange(Number(e.target.value))}
                    aria-label="放量报警阈值"
                    className="cursor-pointer bg-transparent font-mono text-xs font-bold text-amber-200 outline-none"
                  >
                    <option value="1.5" className="bg-[#0e1420] text-slate-100">1.5x</option>
                    <option value="1.8" className="bg-[#0e1420] text-slate-100">1.8x</option>
                    <option value="2.2" className="bg-[#0e1420] text-slate-100">2.2x</option>
                    <option value="2.5" className="bg-[#0e1420] text-slate-100">2.5x</option>
                  </select>
                </label>
                <span className="hidden font-mono text-[11px] text-slate-400 lg:inline">
                  AI 引擎 {activeAiPoolsCount}/7 在线
                </span>
              </div>
            </div>

            {radarSubTab === 'heatmap' && (
              <div className="vfx-panel-enter">
                <MarketHeatmapCard
                  sectors={marketFlow?.sectors ?? []}
                  onTradeStock={(tsCode) => {
                    setPaperMarketTab('A');
                    setPendingTradeSymbol(tsCode);
                    switchWorkspaceTab('trade');
                  }}
                  onSelectSector={(sectorName) => {
                    setSearchTerm(sectorName);
                    jumpToDetailTable('holdings');
                  }}
                />
              </div>
            )}

            {radarSubTab === 'flow' && (
              <div className="vfx-panel-enter space-y-2.5">
                {/* Wall Street Chief Strategist: World-Order x National Team x Main Force x LHB Outlook */}
                <WallStreetOutlookCard
                  marketFlow={marketFlow}
                  resonanceScore={etfData?.resonanceScore}
                  etfShares={etfShares}
                  lhbList={marketNews?.lhbList}
                  holdingsIncreaseCount={holdings?.increasedCount}
                  holdingsReduceCount={holdings?.reducedCount}
                  holdingsNewCount={holdings?.newCount}
                />

                {/* STAGE 1: Trajectory (6 cols) + Merged Market Diagnosis (3 cols) + Intelligence Center (3 cols) */}
                <section id="sec-decision" className="scroll-mt-16">
                  <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
                    <div className="h-[460px] min-h-[460px] max-h-[460px] min-w-0 overflow-hidden xl:col-span-6 xl:h-[510px] xl:min-h-[510px] xl:max-h-[510px]">
                      <CapitalTrajectoryCard
                        data={trajectory}
                        longData={longTrajectory}
                        todayMainNetYi={marketFlow?.totalSectorMainNetYi ?? null}
                        threshold={activeThreshold}
                        aggregate20d={aggData.aggregate20d}
                        cacheResetSeq={cacheResetSeq}
                      />
                    </div>
                    <div
                      id="sec-diagnosis"
                      className="h-[460px] min-h-[460px] max-h-[460px] min-w-0 overflow-hidden xl:col-span-3 xl:h-[510px] xl:min-h-[510px] xl:max-h-[510px]"
                    >
                      <MarketDiagnosisCard
                        etfItems={effectiveEtfItems}
                        alertCount={effectiveAlertCount}
                        resonanceScore={etfData?.resonanceScore}
                        etfShares={etfShares}
                        longData={longTrajectory}
                        dailyTrajectory={trajectory?.dailyTrajectory}
                        marketFlow={marketFlow}
                        unusualAlerts={marketNews?.unusualAlerts}
                      />
                    </div>
                    <div className="h-[440px] min-h-[440px] max-h-[440px] min-w-0 overflow-hidden xl:col-span-3 xl:h-[510px] xl:min-h-[510px] xl:max-h-[510px]">
                      <IntelligenceRadarDeck
                        ipoData={ipoData}
                        marketNews={marketNews}
                        onSelectStock={openDeepStock}
                      />
                    </div>
                  </div>
                </section>

                {/* STAGE 2: 48-Sector Capital Migration Sankey (8 cols) + Smart-Money Boards (4 cols) */}
                <section id="sec-radar" className="scroll-mt-16">
                  <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
                    <div className="min-w-0 overflow-hidden xl:col-span-8 xl:h-[750px] xl:min-h-[750px] xl:max-h-[750px]">
                      <SectorParticleFlowCard
                        marketFlow={marketFlow}
                        isLiveSession={inTradingSession && autoRefresh}
                        paused={Boolean(deepStockCode || selectedEtfCode)}
                        cacheResetSeq={cacheResetSeq}
                        onSelectStock={openDeepStock}
                        onTraceSectorCode={(code) => {
                          setTraceSectorCode(code);
                          setRadarSubTab('rotation');
                        }}
                        onSelectSector={(sectorName) => {
                          setSearchTerm(sectorName);
                          jumpToDetailTable('holdings');
                        }}
                      />
                    </div>

                    <div
                      id="sec-boards"
                      className="hud-frame flex h-[520px] min-w-0 flex-col overflow-hidden rounded-xl border p-3.5 xl:col-span-4 xl:h-[750px] xl:min-h-[750px] xl:max-h-[750px]"
                    >
                      <div className="bd-inset grid shrink-0 grid-cols-3 gap-1 rounded-lg border p-1 text-xs">
                        <button
                          type="button"
                          onClick={() => setBoardTab('main')}
                          className={`flex cursor-pointer items-center justify-center gap-1 rounded px-1.5 py-1.5 font-semibold transition ${
                            boardTab === 'main'
                              ? 'bg-[#1a2234] text-white ring-1 ring-sky-400/50'
                              : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                          }`}
                        >
                          <span>主力买卖</span>
                          <span className="rounded bg-[#111620] px-1 py-0.5 font-mono text-xs font-bold leading-none tabular-nums text-slate-200">
                            {marketNews?.mainBuyList?.length ?? 0}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBoardTab('lhb')}
                          className={`flex cursor-pointer items-center justify-center gap-1 rounded px-1.5 py-1.5 font-semibold transition ${
                            boardTab === 'lhb'
                              ? 'bg-[#1a2234] text-white ring-1 ring-sky-400/50'
                              : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                          }`}
                        >
                          <span>龙虎榜</span>
                          <span className="rounded bg-[#111620] px-1 py-0.5 font-mono text-xs font-bold leading-none tabular-nums text-slate-200">
                            {marketNews?.lhbList?.length ?? 0}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBoardTab('stealth')}
                          title="专门扫描今日平盘微跌但量比异动、主力暗买占比极高且底部企稳的冷门连板胚子"
                          className={`flex cursor-pointer items-center justify-center gap-1 rounded px-1.5 py-1.5 font-semibold transition ${
                            boardTab === 'stealth'
                              ? 'bg-[#211b10] text-amber-200 ring-1 ring-amber-400/50'
                              : 'text-amber-200/80 hover:bg-white/[0.05] hover:text-amber-100'
                          }`}
                        >
                          <span>暗盘潜伏</span>
                          <span className="rounded bg-[#111620] px-1 py-0.5 font-mono text-xs font-bold leading-none tabular-nums text-amber-300">
                            {stealthData?.items?.length ?? 0}
                          </span>
                        </button>
                      </div>

                      <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
                        {boardTab === 'main' && (
                          <MainForceBoardCard
                            compact
                            marketNews={marketNews}
                            onSelectStock={openDeepStock}
                          />
                        )}
                        {boardTab === 'lhb' && (
                          <LhbBoardCard
                            compact
                            marketNews={marketNews}
                            onSelectStock={openDeepStock}
                            onTradeStock={(tsCode) => {
                              setPaperMarketTab('A');
                              setPendingTradeSymbol(tsCode);
                              switchWorkspaceTab('trade');
                            }}
                          />
                        )}
                        {boardTab === 'stealth' && (
                          <StealthSleeperBoardCard
                            items={stealthData?.items ?? []}
                            onSelectStock={openDeepStock}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {radarSubTab === 'rotation' && (
              <div className="vfx-panel-enter space-y-2.5">
                <section className="grid grid-cols-1 items-stretch gap-2.5 xl:grid-cols-12">
                  <div className="min-w-0 overflow-hidden xl:col-span-6 xl:h-[550px]">
                    <SectorRotation5dCard
                      rotation={marketFlow?.sectorRotation5d}
                      activeSectorCode={traceSectorCode}
                      onSelectSector={(code, name) => {
                        setTraceSectorCode(code);
                        if (name) setSearchTerm(name);
                      }}
                    />
                  </div>

                  <div
                    id="sec-cycles"
                    className="hud-frame scroll-mt-16 flex min-w-0 flex-col overflow-hidden rounded-2xl border p-3 xl:col-span-6 xl:h-[550px]"
                  >
                    <CapitalTraceCenter
                      mode="sector"
                      cacheResetSeq={cacheResetSeq}
                      marketNews={marketNews}
                      holdingsRecords={holdings?.records ?? []}
                      controlledSectorCode={traceSectorCode}
                      onChangeSectorCode={(code, name) => {
                        setTraceSectorCode(code);
                        if (name) setSearchTerm(name);
                      }}
                      onOpenDeepStock={openDeepStock}
                    />
                  </div>
                </section>

                <LadderTraceCard
                  sentimentPool={marketFlow?.sentimentPool}
                  cacheResetSeq={cacheResetSeq}
                  onSelectStock={openDeepStock}
                  onTraceUpdated={setLadderMeta}
                />

                <GlobalCrossMarketPanel
                  marketFlow={marketFlow}
                  newsItems={marketNews?.items}
                />
              </div>
            )}

            {radarSubTab === 'archive' && (
              <div className="vfx-panel-enter space-y-2.5">
                {/* National Team Tactical Intent + 3-Way Capital Resonance Pool */}
                <CapitalResonancePanel
                  resonanceScore={etfData?.resonanceScore}
                  etfShares={etfShares}
                  marketFlow={marketFlow}
                  holdingsRecords={holdings?.records ?? []}
                  holdingsIncreaseCount={holdings?.increasedCount}
                  holdingsReduceCount={holdings?.reducedCount}
                  holdingsNewCount={holdings?.newCount}
                  lhbList={marketNews?.lhbList ?? []}
                  onSelectStock={openDeepStock}
                  onTradeStock={(tsCode) => {
                    setPaperMarketTab('A');
                    setPendingTradeSymbol(tsCode);
                    switchWorkspaceTab('trade');
                  }}
                />

                {/* STAGE 4: National Team Quarterly Archive */}
                <section id="sec-archive" className="scroll-mt-16">
                  <div className="hud-frame rounded-2xl border p-3">
                    <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar border-b border-slate-800 pb-2 whitespace-nowrap">
                      <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
                        <h2 className="shrink-0 text-[15px] font-bold text-white">
                          国家队季报重仓底仓
                        </h2>
                        <TermTip
                          term="季报重仓底仓"
                          desc="汇总汇金、证金、社保及四大行等大机构在上市公司前十大流通股东的官方季报持仓变动（新买/增持/减持）。"
                          tip="上方行业轮动联动筛选下方重仓明细并高亮左图对应行业；点击右图机构环可筛选对应机构持股。"
                          size="sm"
                        />
                        <span className="shrink-0 rounded bg-slate-800 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-200">
                          {holdings?.totalStockCount ?? '--'}只 · {holdings?.reportPeriod ?? '--'}
                        </span>
                        <button
                          type="button"
                          disabled={syncing}
                          onClick={() => handleSyncHoldings()}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-60"
                        >
                          <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                          <span>{syncing ? '同步中...' : '同步季报'}</span>
                        </button>
                        {syncMsg && (
                          <span
                            className={`shrink-0 rounded border px-2 py-0.5 text-xs ${
                              syncMsg.type === 'ok'
                                ? 'border-sky-500/35 bg-sky-500/10 text-sky-200'
                                : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                            }`}
                          >
                            {syncMsg.text}
                          </span>
                        )}
                      </div>

                      {holdings && (
                        <div className="flex shrink-0 flex-nowrap items-center divide-x divide-white/[0.08] whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#101520] text-xs tabular-nums">
                          <span className="shrink-0 px-2 py-0.5">
                            <span className="text-slate-400">总持仓 </span>
                            <strong className="font-mono text-sm font-black text-white">
                              {holdings.totalMarketValueYi.toLocaleString('zh-CN')}亿
                            </strong>
                          </span>
                          <span className="shrink-0 px-2 py-0.5">
                            <span className="text-slate-400">新买 </span>
                            <strong className="font-mono text-sm font-black text-sky-300">
                              {holdings.newCount}只
                            </strong>
                          </span>
                          <span className="shrink-0 px-2 py-0.5">
                            <span className="text-slate-400">加仓 </span>
                            <strong className="font-mono text-sm font-black text-red-400">
                              {holdings.increasedCount}只
                            </strong>
                          </span>
                          <span className="shrink-0 px-2 py-0.5">
                            <span className="text-slate-400">减仓 </span>
                            <strong className="font-mono text-sm font-black text-emerald-400">
                              {holdings.reducedCount}只
                            </strong>
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="mt-2.5 grid grid-cols-1 items-stretch gap-2.5 xl:h-[430px] xl:grid-cols-[345px_350px_minmax(0,1fr)] 2xl:grid-cols-[365px_370px_minmax(0,1fr)]">
                      {holdings ? (
                        <>
                          <div className="min-h-0 h-[340px] xl:h-full">
                            <IndustryDivergingHistogram
                              items={holdings.industryFlow ?? []}
                              reportPeriod={holdings.reportPeriod ?? '--'}
                              activeIndustry={searchTerm}
                              maxItems={11}
                              onSelectIndustry={(ind) => {
                                const next = searchTerm === ind ? '' : ind;
                                setSearchTerm(next);
                              }}
                            />
                          </div>
                          <div className="min-h-0 h-[340px] xl:h-full">
                            <StructureDonutCard
                              holdings={holdings}
                              onSelectInstitution={(inst) => {
                                setInstFilter((prev) => (prev === inst ? 'ALL' : inst));
                              }}
                            />
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="bd-inset flex h-[340px] items-center justify-center rounded-xl border border-white/[0.06] text-xs text-slate-400 xl:h-full">
                            <span className="animate-pulse">正在渲染行业增减持对称柱图...</span>
                          </div>
                          <div className="bd-inset flex h-[340px] items-center justify-center rounded-xl border border-white/[0.06] text-xs text-slate-400 xl:h-full">
                            <span className="animate-pulse">正在渲染机构持股结构与水位曲线...</span>
                          </div>
                        </>
                      )}

                      <div
                        id="holdings-detail-anchor"
                        className="bd-card flex h-[430px] min-h-0 min-w-0 scroll-mt-16 flex-col rounded-xl border p-2.5 xl:h-full"
                      >
                        <div className="mb-2 flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap">
                          <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap">
                            <h3 className="shrink-0 text-sm font-bold text-white">个股明细</h3>
                            {holdings && (
                              <span className="shrink-0 rounded bg-slate-800 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-200 tabular-nums">
                                匹配 {filteredRecords.length} 条
                              </span>
                            )}
                            {searchTerm.trim() !== '' && (
                              <button
                                type="button"
                                onClick={() => setSearchTerm('')}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/25"
                              >
                                <span>已联动行业/词：{searchTerm}</span>
                                <X className="h-3 w-3" />
                              </button>
                            )}
                            {instFilter !== 'ALL' && (
                              <button
                                type="button"
                                onClick={() => setInstFilter('ALL')}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-purple-500/40 bg-purple-500/15 px-2 py-0.5 text-xs font-medium text-purple-200 transition hover:bg-purple-500/25"
                              >
                                <span>已联动机构：{instFilter}</span>
                                <X className="h-3 w-3" />
                              </button>
                            )}
                            {changeFilter !== 'ALL' && (
                              <button
                                type="button"
                                onClick={() => setChangeFilter('ALL')}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25"
                              >
                                <span>动向：{changeFilter}</span>
                                <X className="h-3 w-3" />
                              </button>
                            )}
                            {onlyCrossHeld && (
                              <button
                                type="button"
                                onClick={() => setOnlyCrossHeld(false)}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25"
                              >
                                <span>仅看多路交叉重仓</span>
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="min-h-0 flex-1">
                          {holdings ? (
                            <HoldingsDetailTable
                              holdings={holdings}
                              displayedRecords={displayedRecords}
                              filteredRecordsCount={filteredRecords.length}
                              crossHeldMap={crossHeldMap}
                              selectedStockCode={null}
                              searchTerm={searchTerm}
                              onSearchTermChange={setSearchTerm}
                              instFilter={instFilter}
                              onInstFilterChange={setInstFilter}
                              changeFilter={changeFilter}
                              onChangeFilterChange={setChangeFilter}
                              onlyCrossHeld={onlyCrossHeld}
                              onToggleOnlyCrossHeld={() => setOnlyCrossHeld((v) => !v)}
                              isHoldingsFiltered={isHoldingsFiltered}
                              onResetFilters={() => {
                                setSearchTerm('');
                                setInstFilter('ALL');
                                setChangeFilter('ALL');
                                setOnlyCrossHeld(false);
                              }}
                              showAllHoldings={showAllHoldings}
                              onToggleShowAll={() => setShowAllHoldings((v) => !v)}
                              onSelectPeriod={async (period) => {
                                try {
                                  const r = await fetch(`/api/holdings?period=${encodeURIComponent(period)}`, {
                                    cache: 'no-store',
                                  });
                                  if (!r.ok) {
                                    throw new Error(`读取 ${period} 季报失败 (${r.status})`);
                                  }
                                  setHoldings(await r.json());
                                } catch (err) {
                                  setSyncMsg({
                                    type: 'err',
                                    text: err instanceof Error ? err.message : '切换季报周期失败',
                                  });
                                }
                              }}
                              onOpenDeepStock={openDeepStock}
                            />
                          ) : (
                            <div className="flex h-full flex-col gap-2">
                              <div className="h-[32px] shrink-0 animate-pulse rounded-lg border border-white/[0.06] bg-[#101520]" />
                              <div className="bd-inset flex min-h-0 flex-1 items-center justify-center rounded-xl border border-white/[0.06] text-xs text-slate-400">
                                正在读取国家队季报重仓明细...
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                {/* STAGE 5: 12 Broad-Based ETF Monitor */}
                <section id="sec-etf" className="scroll-mt-16">
                  <div id="etf-detail-anchor" className="hud-frame rounded-2xl border p-3">
                    <div className="mb-2 flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar border-b border-slate-700/80 pb-2 whitespace-nowrap">
                      <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
                        <h2 className="shrink-0 text-[15px] font-bold text-white">
                          12只宽基ETF实时监测
                        </h2>
                        <TermTip
                          term="宽基 ETF"
                          desc="追踪沪深300、上证50、中证500等大盘指数的基金，是国家队托市护盘最常用的大额通道。"
                          tip="盯紧「量比/放量倍数」≥1.5x 且翻红的品种，往往对应护盘资金出手。"
                          size="sm"
                        />
                        {effectiveAlertCount > 0 && (
                          <span className="rounded-full bg-rose-500/30 px-2.5 py-0.5 font-mono text-xs font-bold text-rose-100">
                            盘中放量 {effectiveAlertCount} 只
                          </span>
                        )}
                      </div>
                    </div>

                    <EtfDetailTable
                      items={filteredEtfs}
                      etfLoading={etfLoading}
                      elapsedMins={etfData?.elapsedMins ?? 240}
                      tierFilter={tierFilter}
                      onTierFilterChange={setTierFilter}
                      onlyAlerts={onlyAlerts}
                      onOnlyAlertsChange={setOnlyAlerts}
                      activeThreshold={activeThreshold}
                      thresholdMarkerPct={thresholdMarkerPct}
                      selectedEtfCode={selectedEtfCode}
                      shareSnapshotMap={shareSnapshotMap}
                      onSelectEtf={(code) => setSelectedEtfCode(code)}
                    />
                  </div>
                </section>
              </div>
            )}
          </>
        ) : workspaceTab === 'trade' ? (
          <QuantTradingWorkspace
            activeMarketTab={paperMarketTab}
            onMarketTabChange={setPaperMarketTab}
            initialSymbol={pendingTradeSymbol}
            summary={paperSummary}
            loading={paperLoading}
            autopilotBusy={autopilotBusy}
            inTradingSession={inTradingSession}
            onRefresh={fetchPaperSummary}
            onToggleAutopilot={(enabled) =>
              handlePaperConfig({ autoPilotEnabled: enabled })
            }
            onRunAutopilotOnce={() => runAutopilotCycle(true)}
            onResetAccount={handlePaperReset}
            onAdjustPaperCapital={handlePaperAdjustCapital}
            onOpenDeepStock={openDeepStock}
            onOpenEtfDrawer={(code) => setSelectedEtfCode(code)}
            globalFeeds={globalFeeds}
            globalSummaries={globalSummaries}
            globalAutopilotBusy={globalAutopilotBusy}
            nextAutoTickAt={nextAutoTickAt}
            autoIntervalSec={autoIntervalSec}
            onAutoIntervalChange={handleAutoIntervalChange}
            onRefreshGlobal={fetchGlobalPaper}
            onToggleGlobalAutopilot={handleGlobalToggleAutopilot}
            onRunGlobalAutopilot={(target) => runGlobalAutopilotCycle(target, true)}
            onResetGlobalAccount={handleGlobalReset}
            onAdjustGlobalCapital={handleGlobalAdjustCapital}
            getPreOpenPayload={getPreOpenPayload}
          />
        ) : workspaceTab === 'strategy' ? (
          <StrategyLabWorkspace
            activeMarket={paperMarketTab}
            onMarketChange={setPaperMarketTab}
            summaryA={paperSummary}
            globalSummaries={globalSummaries}
            globalFeeds={globalFeeds}
            onRefreshA={fetchPaperSummary}
            onRefreshGlobal={fetchGlobalPaper}
          />
        ) : (
          <OmsBlotterWorkspace
            summaryA={paperSummary}
            globalSummaries={globalSummaries}
            globalFeeds={globalFeeds}
            defaultMarket={paperMarketTab}
          />
        )}

        {/* Compact Institutional Status Footer (Zero duplicate tab bar) */}
        <footer className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#0b0f17] px-4 py-2 text-xs text-slate-400">
          <span>
            A股资金雷达 & 华尔街 7 市场自营量化终端 · Obsidian Pro · 本地模拟账本与真实市场行情直连
          </span>
          <span className="font-mono">
            AI 在线：{activeAiPoolsCount}/7 · 持仓总数：{totalPaperTickets}
          </span>
        </footer>
      </main>

      <StockDeepModal
        tsCode={deepStockCode}
        allRecords={holdings?.records ?? []}
        cacheResetSeq={cacheResetSeq}
        marketContext={stockMarketContext}
        isWatched={deepStockCode ? watchedCodes.includes(deepStockCode) : false}
        onToggleWatch={toggleWatchCode}
        onJumpHoldings={(q) => {
          setSearchTerm(q);
          jumpToDetailTable('holdings');
        }}
        onClose={closeDeepStock}
      />

      <WallStreetBriefModal
        open={briefOpen}
        marketFlow={marketFlow}
        etfItems={effectiveEtfItems}
        etfShares={etfShares}
        longData={longTrajectory}
        dailyTrajectory={trajectory?.dailyTrajectory}
        resonanceScore={etfData?.resonanceScore}
        alertCount={effectiveAlertCount}
        unusualAlerts={marketNews?.unusualAlerts}
        onClose={() => setBriefOpen(false)}
      />

      <EtfDetailDrawer
        item={selectedEtfItem}
        threshold={activeThreshold}
        cacheResetSeq={cacheResetSeq}
        onClose={() => setSelectedEtfCode(null)}
      />

      {initConfirmOpen && (
        <div
          onClick={() => {
            if (!clearingCache) {
              setInitAck(false);
              setInitConfirmOpen(false);
            }
          }}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="系统全盘初始化确认"
            onClick={(e) => e.stopPropagation()}
            className="bd-hero-frame w-full max-w-md space-y-3.5 rounded-2xl border border-rose-400/40 bg-[#0d121d] p-5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-rose-200">
                <RotateCcw className="h-4 w-4 text-rose-300" aria-hidden="true" />
                <span>系统全盘初始化确认</span>
              </div>
              <button
                type="button"
                disabled={clearingCache}
                onClick={() => {
                  setInitAck(false);
                  setInitConfirmOpen(false);
                }}
                aria-label="关闭全盘初始化弹窗"
                className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800/70 p-1 text-slate-200 hover:text-white disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-slate-200">
              <p className="font-semibold text-rose-200">
                警告：此操作不可恢复，将对系统执行彻底重建：
              </p>
              <ul className="list-disc space-y-1 pl-4 leading-relaxed text-slate-200">
                <li>
                  清空 A 股及海外 6 市场（美/日/韩/台/期货/加密）<strong>全部当前持仓、历史订单、决策日志与盈亏战绩</strong>；
                </li>
                <li>
                  抹除全部历史追加/减资变动，<strong>7 大账户本金与现金统一恢复初始 ¥100万 标准底仓（同步还原策略进化基线）</strong>；
                </li>
                <li>
                  清空<strong>服务端全部内存缓存、行情与季报磁盘文件、以及浏览器本地存储与自选股</strong>，并按新策略重新拉取实盘。
                </li>
              </ul>
            </div>

            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-white/[0.08] bg-[#101725] px-3 py-2 text-slate-200 hover:border-rose-400/40">
              <input
                type="checkbox"
                checked={initAck}
                disabled={clearingCache}
                onChange={(e) => setInitAck(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-rose-500"
              />
              <span className="leading-snug">
                我已知晓并将彻底清空全部 7 个市场持仓流水、策略自调基因及本地自选股
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={clearingCache}
                onClick={() => {
                  setInitAck(false);
                  setInitConfirmOpen(false);
                }}
                className="cursor-pointer rounded-lg border border-slate-600 px-3.5 py-1.5 font-medium text-slate-200 hover:text-white disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={clearingCache || !initAck}
                onClick={handleFullSystemInit}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-1.5 font-bold text-white shadow-lg transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {clearingCache && <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>{clearingCache ? '正在全盘初始化...' : '确认全盘初始化'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-Flow-Shifting Floating Alerts (Zero-CLS) */}
      {etfError && (
        <div className="fixed right-4 top-16 z-40 flex max-w-md items-center gap-2 rounded-xl border border-red-500/40 bg-[#180d12]/95 px-3.5 py-2 text-xs text-red-200 shadow-2xl backdrop-blur-md">
          <span className="min-w-0 flex-1">{etfError}</span>
          <button
            type="button"
            onClick={() => setEtfError(null)}
            aria-label="关闭报错提示"
            className="cursor-pointer rounded p-0.5 text-red-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {cacheNotice && (
        <div
          key={cacheNotice.id}
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 left-1/2 z-50 flex max-w-xl -translate-x-1/2 items-center gap-2.5 rounded-xl border px-4 py-2 text-xs font-medium shadow-2xl backdrop-blur-md ${
            cacheNotice.tone === 'ok'
              ? 'border-emerald-400/45 bg-[#0d1915]/95 text-emerald-100'
              : 'border-rose-400/45 bg-[#1b0e12]/95 text-rose-100'
          }`}
        >
          <span className="min-w-0 flex-1">{cacheNotice.text}</span>
          <button
            type="button"
            onClick={() => setCacheNotice(null)}
            aria-label="关闭缓存清理提示"
            className="cursor-pointer rounded p-0.5 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {holdings && holdings.records.length === 0 && (
        <div className="fixed bottom-4 left-4 z-40 flex max-w-md items-center gap-3 rounded-xl border border-amber-500/45 bg-[#19150d]/95 px-4 py-2.5 text-xs shadow-2xl backdrop-blur-md">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-semibold text-amber-200">
              首次运行提示：本地尚未拉取季报库
            </div>
            <div className="text-xs text-slate-300">
              点击右侧一键拉取东财最新季报实盘数据（免 Token）。
            </div>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={() => handleSyncHoldings()}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? '同步中...' : '立即同步'}</span>
          </button>
        </div>
      )}

      {showBackTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="回到顶部"
          title="回到顶部"
          className="bd-glass fixed right-4 bottom-4 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-indigo-400/35 text-slate-200 shadow-lg transition hover:border-indigo-300/65 hover:text-white"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
