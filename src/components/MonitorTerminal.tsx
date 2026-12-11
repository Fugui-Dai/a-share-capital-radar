'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUp,
  Bell,
  BookOpen,
  Bot,
  Command,
  FileSpreadsheet,
  Landmark,
  Layers,
  LayoutGrid,
  Palette,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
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
import { diagnoseDailyMarketScript } from '@/lib/market-tactics-detector';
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
import CommandPaletteModal, { type PaletteCommandAction } from './CommandPaletteModal';
import EtfDetailDrawer, { clearEtfDetailCache } from './EtfDetailDrawer';
import GlobalStockSearch from './GlobalStockSearch';
import IndustryDivergingHistogram from './IndustryDivergingHistogram';
import { IntelligenceRadarDeck } from './IpoSpotlightCard';
import LadderTraceCard from './LadderTraceCard';
import LhbBoardCard from './LhbBoardCard';
import MainForceBoardCard from './MainForceBoardCard';
import MarketDiagnosisCard from './MarketDiagnosisCard';
import TacticsGuideModal from './TacticsGuideModal';
import {
  GlobalCrossMarketPanel,
  HeaderIndicesStrip,
} from './MarketIndicesOverlayCard';
import OmsBlotterWorkspace from './OmsBlotterWorkspace';
import LiveTickerTape from './LiveTickerTape';
import PriceAlertDrawer from './PriceAlertDrawer';
import QuantTradingWorkspace from './QuantTradingWorkspace';
import {
  evaluatePriceAlerts,
  type PriceAlertRule,
} from '@/lib/portfolio-telemetry';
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
import StockDeepModal, { clearStockDeepCaches } from './StockDeepModal';
import StealthSleeperBoardCard from './StealthSleeperBoardCard';
import StrategyLabWorkspace from './StrategyLabWorkspace';
import StructureDonutCard from './StructureDonutCard';
import TermTip from './TermTip';
import TerminalStatusFooter from './TerminalStatusFooter';
import WallStreetBriefModal from './WallStreetBriefModal';
import WatchlistBar from './WatchlistBar';
import EtfDetailTable from './terminal/EtfDetailTable';
import HoldingsDetailTable from './terminal/HoldingsDetailTable';

type BoardDeckTab = 'main' | 'lhb' | 'stealth';
type WorkspacePageTab = 'radar' | 'trade' | 'strategy' | 'blotter';
type RadarSubTab = 'flow' | 'rotation' | 'archive';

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
  const calendarWarnedRef = useRef(false);
  const lastSkipReasonRef = useRef<string | null>(null);
  const showCacheNoticeRef = useRef<(tone: 'ok' | 'err', text: string) => void>(() => {});

  const [etfLoading, setEtfLoading] = useState(true);
  const [etfError, setEtfError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [inTradingSession, setInTradingSession] = useState(true);
  // 交易日历未覆盖当年 → 服务端 fail-closed 暂停 AI 开仓，前端必须让用户看见
  const [calendarPaused, setCalendarPaused] = useState(false);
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
  const [opsModalOpen, setOpsModalOpen] = useState(false);
  const [tacticsGuideOpen, setTacticsGuideOpen] = useState(false);
  const [serverDaemon, setServerDaemon] = useState<{
    running: boolean;
    intervalSec: number;
    lastTickAt: string | null;
    tickCount: number;
    lastError: string | null;
  }>({
    running: false,
    intervalSec: 45,
    lastTickAt: null,
    tickCount: 0,
    lastError: null,
  });
  const [daemonBusy, setDaemonBusy] = useState(false);
  const [feedFailCount, setFeedFailCount] = useState(0);
  const [syncLatencyMs, setSyncLatencyMs] = useState<number | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteSeed, setPaletteSeed] = useState('');
  const [theme, setTheme] = useState<'obsidian' | 'bloomberg'>('obsidian');
  const [density, setDensity] = useState<'normal' | 'compact'>('normal');
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [alertDraftSeed, setAlertDraftSeed] = useState<{
    market: string;
    symbol: string;
    name: string;
    currentPrice: number;
  } | null>(null);
  const [alertRules, setAlertRules] = useState<PriceAlertRule[]>([]);
  const [alertSoundEnabled, setAlertSoundEnabled] = useState(true);
  const alertRulesRef = useRef<PriceAlertRule[]>([]);
  const [initAck, setInitAck] = useState(false);
  const [initWipeAll, setInitWipeAll] = useState(true);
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
  const [guestSandbox, setGuestSandbox] = useState(false);
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const autopilotLockRef = useRef(false);
  const [globalFeeds, setGlobalFeeds] = useState<GlobalMarketFeedBundle | null>(null);
  const [globalSummaries, setGlobalSummaries] = useState<GlobalPaperStoreSummary | null>(null);
  const [globalAutopilotBusy, setGlobalAutopilotBusy] = useState(false);
  const globalAutopilotLockRef = useRef(false);
  const [bulkAutopilotBusy, setBulkAutopilotBusy] = useState(false);
  const bulkAutopilotLockRef = useRef(false);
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
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      const [rtRes, mktRes, newsRes] = await Promise.all([
        fetch('/api/etf/realtime', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
        fetch('/api/market/flow', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
        fetch('/api/market/news', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
      ]);
      const rtJson = await rtRes.json();
      if (!rtRes.ok) throw new Error(rtJson.error || '获取实时行情失败');
      applyEtfPayload(rtJson);
      if (t0 > 0) {
        setSyncLatencyMs(Math.round(performance.now() - t0));
      }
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
        fetch('/api/etf/aggregate', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
        fetch('/api/etf/shares', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
        fetch('/api/market/trajectory', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
        fetch('/api/market/ipo', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
        fetch('/api/market/stealth', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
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

  const syncUrlParams = useCallback(
    (tab: WorkspacePageTab, mkt: AllMarketTabId) => {
      if (typeof window === 'undefined') return;
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', tab);
        url.searchParams.set('market', mkt);
        window.history.replaceState({}, '', url.toString());
      } catch {
        // ignore URL sync errors
      }
    },
    []
  );

  const switchWorkspaceTab = useCallback(
    (next: WorkspacePageTab) => {
      setWorkspaceTab(next);
      syncUrlParams(next, paperMarketTab);
      requestAnimationFrame(() => {
        window.scrollTo({ top: 0, behavior: 'auto' });
      });
    },
    [paperMarketTab, syncUrlParams]
  );

  const handleMarketTabChange = useCallback(
    (nextMarket: AllMarketTabId) => {
      setPaperMarketTab(nextMarket);
      syncUrlParams(workspaceTab, nextMarket);
    },
    [workspaceTab, syncUrlParams]
  );

  const jumpToAShareTrade = useCallback(
    (tsCode: string) => {
      setPaperMarketTab('A');
      setPendingTradeSymbol(tsCode);
      setWorkspaceTab('trade');
      syncUrlParams('trade', 'A');
      requestAnimationFrame(() => {
        window.scrollTo({ top: 0, behavior: 'auto' });
      });
    },
    [syncUrlParams]
  );

  // Restore workspace & market deep-link from URL params on client hydration
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const sp = new URLSearchParams(window.location.search);
        const tabRaw = sp.get('tab');
        if (tabRaw === 'command') {
          setWorkspaceTab('trade');
        } else if (
          tabRaw === 'trade' ||
          tabRaw === 'radar' ||
          tabRaw === 'strategy' ||
          tabRaw === 'blotter'
        ) {
          setWorkspaceTab(tabRaw);
        }
        const mktRaw = sp.get('market')?.toUpperCase();
        if (
          mktRaw &&
          (['A', ...GLOBAL_MARKET_IDS] as string[]).includes(mktRaw)
        ) {
          setPaperMarketTab(mktRaw as AllMarketTabId);
        }
        const symRaw = sp.get('symbol');
        if (symRaw) setPendingTradeSymbol(symRaw);
      } catch {
        // ignore invalid query params
      }
    });
    return () => cancelAnimationFrame(raf);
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
      const res = await fetch('/api/paper', { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
      if (res.ok && seq === paperSeqRef.current) {
        const json = await res.json();
        if (json?.summary && seq === paperSeqRef.current) setPaperSummary(json.summary);
        if (seq === paperSeqRef.current) setGuestSandbox(json?.tenantMode === 'GUEST_SANDBOX');
        if (seq === paperSeqRef.current) setCalendarPaused(Boolean(json?.calendarPaused));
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
        // 服务端最多等 12s（force 20s）后降级到上一份快照，客户端要留出余量，否则会先掐断
        signal: AbortSignal.timeout(25_000),
        cache: 'no-store',
      });
      if (res.ok && seq === globalSeqRef.current) {
        const json = await res.json();
        if (json?.feeds && seq === globalSeqRef.current) setGlobalFeeds(json.feeds);
        if (json?.summaries && seq === globalSeqRef.current) setGlobalSummaries(json.summaries);
        setFeedFailCount(0);
        return true;
      }
      setFeedFailCount((c) => c + 1);
      return false;
    } catch {
      setFeedFailCount((c) => c + 1);
      return false;
    }
  }, []);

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

  // 供早期定义的 useCallback（自动巡检）调用，避免声明顺序导致的 TDZ
  useEffect(() => {
    showCacheNoticeRef.current = showCacheNotice;
  }, [showCacheNotice]);

  // 日历未覆盖当年的提示：数据到达后提示一次，避免用户以为「AI 坏了」
  useEffect(() => {
    if (!calendarPaused || calendarWarnedRef.current) return;
    calendarWarnedRef.current = true;
    showCacheNotice(
      'err',
      '交易日历未覆盖当年官方休市安排，AI 自动开仓已暂停（仅支持人工限价挂单）'
    );
  }, [calendarPaused, showCacheNotice]);

  const refreshServerDaemonStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/paper/server-daemon', { signal: AbortSignal.timeout(60_000), cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json?.status) setServerDaemon(json.status);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const toggleServerDaemon = useCallback(async () => {
    if (daemonBusy) return;
    setDaemonBusy(true);
    try {
      const nextAction = serverDaemon.running ? 'STOP' : 'START';
      const res = await fetch('/api/paper/server-daemon', {
        signal: AbortSignal.timeout(60_000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: nextAction,
          intervalSec: autoIntervalSec,
          runNow: nextAction === 'START',
        }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.status) {
        setServerDaemon(json.status);
        showCacheNotice(
          'ok',
          json.status.running
            ? `服务端独立守护已启动（${json.status.intervalSec}s 心跳，关闭浏览器亦保持风控巡检）`
            : '服务端独立守护已停止'
        );
      }
    } catch {
      showCacheNotice('err', '切换服务端守护失败');
    } finally {
      setDaemonBusy(false);
    }
  }, [daemonBusy, serverDaemon.running, autoIntervalSec, showCacheNotice]);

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
    const raf = requestAnimationFrame(() => {
      try {
        const savedTheme = window.localStorage.getItem('quant-terminal-theme-v1');
        if (savedTheme === 'bloomberg' || savedTheme === 'obsidian') {
          setTheme(savedTheme);
          document.documentElement.dataset.theme = savedTheme;
        }
        const savedDensity = window.localStorage.getItem('quant-terminal-density-v1');
        if (savedDensity === 'compact' || savedDensity === 'normal') {
          setDensity(savedDensity);
          document.documentElement.dataset.density = savedDensity;
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'obsidian' ? 'bloomberg' : 'obsidian';
      document.documentElement.dataset.theme = next;
      try {
        window.localStorage.setItem('quant-terminal-theme-v1', next);
      } catch {
        // ignore
      }
      showCacheNotice(
        'ok',
        next === 'bloomberg' ? '已切换至 Bloomberg Amber 高对比主题' : '已切换至 Obsidian Pro 默认主题'
      );
      return next;
    });
  }, [showCacheNotice]);

  const toggleDensity = useCallback(() => {
    setDensity((prev) => {
      const next = prev === 'normal' ? 'compact' : 'normal';
      document.documentElement.dataset.density = next;
      try {
        window.localStorage.setItem('quant-terminal-density-v1', next);
      } catch {
        // ignore
      }
      showCacheNotice(
        'ok',
        next === 'compact' ? '已启用紧凑专业看盘密度' : '已恢复标准分析视图密度'
      );
      return next;
    });
  }, [showCacheNotice]);

  useEffect(() => {
    alertRulesRef.current = alertRules;
  }, [alertRules]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const raw = window.localStorage.getItem('quant-price-alerts-v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setAlertRules(parsed as PriceAlertRule[]);
        }
        const snd = window.localStorage.getItem('quant-alert-sound-v1');
        if (snd === '0') setAlertSoundEnabled(false);
      } catch {
        // ignore storage read error
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const persistAlertRules = useCallback((next: PriceAlertRule[]) => {
    setAlertRules(next);
    try {
      window.localStorage.setItem('quant-price-alerts-v1', JSON.stringify(next));
    } catch {
      // ignore storage write error
    }
  }, []);

  const playAlertChime = useCallback(() => {
    if (!alertSoundEnabled || typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1174, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.26);
    } catch {
      // ignore WebAudio restrictions
    }
  }, [alertSoundEnabled]);

  useEffect(() => {
    const activeCount = alertRulesRef.current.filter((r) => r.enabled && !r.triggeredAt).length;
    if (activeCount === 0) return;

    const quoteMap = new Map<string, { price: number; changePct: number }>();
    for (const p of paperSummary?.positions ?? []) {
      quoteMap.set(`A:${p.tsCode.toUpperCase()}`, { price: p.lastPrice, changePct: p.changePct });
    }
    for (const m of GLOBAL_MARKET_IDS) {
      for (const a of globalFeeds?.assets[m] ?? []) {
        quoteMap.set(`${m}:${a.symbol.toUpperCase()}`, { price: a.price, changePct: a.changePct });
      }
    }
    for (const u of marketNews?.mainBuyList ?? []) {
      if (!quoteMap.has(`A:${u.tsCode.toUpperCase()}`)) {
        quoteMap.set(`A:${u.tsCode.toUpperCase()}`, { price: u.price, changePct: u.changePct });
      }
    }
    if (quoteMap.size === 0) return;

    const { nextRules, firedAlerts } = evaluatePriceAlerts(
      alertRulesRef.current,
      quoteMap,
      new Date().toISOString()
    );
    if (firedAlerts.length === 0) return;

    const raf = requestAnimationFrame(() => {
      persistAlertRules(nextRules);
      playAlertChime();
      const first = firedAlerts[0];
      showCacheNotice(
        'ok',
        `预警触发：${first.name} (${first.symbol}) 现价 ${first.lastTriggeredPrice ?? '--'}`
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [paperSummary, globalFeeds, marketNews, persistAlertRules, playAlertChime, showCacheNotice]);

  const handlePaletteExecute = useCallback(
    (action: PaletteCommandAction) => {
      if (action.type === 'WORKSPACE') {
        switchWorkspaceTab(action.tab);
      } else if (action.type === 'TRADE_SYMBOL') {
        setPaperMarketTab(action.market);
        setPendingTradeSymbol(action.symbol);
        setWorkspaceTab('trade');
        syncUrlParams('trade', action.market);
        requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
      } else if (action.type === 'DEEP_STOCK') {
        openDeepStock(action.tsCode);
      } else if (action.type === 'TOGGLE_THEME') {
        toggleTheme();
      } else if (action.type === 'TOGGLE_DENSITY') {
        toggleDensity();
      } else if (action.type === 'OPEN_BRIEF') {
        setBriefOpen(true);
      } else if (action.type === 'REFRESH_ALL') {
        void handleManualRefresh();
      }
    },
    [switchWorkspaceTab, syncUrlParams, openDeepStock, toggleTheme, toggleDensity, handleManualRefresh]
  );

  // Global Ctrl+K Command Palette & Tonghuashun Type-Anywhere Keyboard Sprite
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteSeed('');
        setPaletteOpen((v) => !v);
        return;
      }

      if (
        paletteOpen ||
        briefOpen ||
        opsModalOpen ||
        initConfirmOpen ||
        deepStockCode ||
        selectedEtfCode ||
        (typeof document !== 'undefined' && document.querySelector('[role="dialog"]'))
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        setPaletteSeed('');
        setPaletteOpen(true);
        return;
      }

      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        setPaletteSeed(e.key);
        setPaletteOpen(true);
        return;
      }

      if (/^[a-zA-Z]$/.test(e.key)) {
        const lower = e.key.toLowerCase();
        // Preserve B/S/F execution hotkeys when on trade desk
        if (workspaceTab === 'trade' && (lower === 'b' || lower === 's' || lower === 'f')) {
          return;
        }
        e.preventDefault();
        setPaletteSeed(e.key);
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, briefOpen, opsModalOpen, initConfirmOpen, deepStockCode, selectedEtfCode, workspaceTab]);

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
        signal: AbortSignal.timeout(60_000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ resetAccounts: true, wipeAll: initWipeAll }),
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
        fetch('/api/market/long-trajectory', { signal: AbortSignal.timeout(8_000), cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((lt: LongTrajectoryPayload | null) => {
            if (lt) setLongTrajectory(lt);
          })
          .catch(() => {}),
        fetch('/api/holdings/sync', {
          signal: AbortSignal.timeout(60_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ period: syncTargetPeriod, source: 'eastmoney' }),
        })
          .then(async () => {
            const hRes = await fetch(`/api/holdings?period=${syncTargetPeriod}`, {
              signal: AbortSignal.timeout(8_000),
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
      const archiveCount = Array.isArray(clearJson?.fullReset?.removedFiles)
        ? clearJson.fullReset.removedFiles.length
        : 0;
      const dirCount = Array.isArray(clearJson?.fullReset?.removedDirs)
        ? clearJson.fullReset.removedDirs.length
        : 0;
      const freedMb =
        typeof clearJson?.fullReset?.freedBytes === 'number'
          ? (clearJson.fullReset.freedBytes / 1024 / 1024).toFixed(1)
          : null;
      const archivePart = clearJson?.fullReset
        ? ` · 已删除 ${archiveCount} 份持久化数据 / ${dirCount} 个目录${freedMb ? `（释放 ${freedMb}MB）` : ''}`
        : ' · 历史数据保留';
      showCacheNotice(
        'ok',
        `全盘初始化完成：8大市场已恢复 ¥100万 底仓（0持仓）· AI 托管已暂停待确认${archivePart} · 服务端 ${memCount} 个内存池 · ${diskCount} 个磁盘文件 · 浏览器 ${browserCacheCleared} 项缓存`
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
    initWipeAll,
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
          signal: AbortSignal.timeout(60_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildAutopilotPayloadRef.current(force)),
        });
        if (!res.ok) return false;
        const json = await res.json();
        if (json?.summary && seq === paperSeqRef.current) setPaperSummary(json.summary);
        // 休市 / 非盘中 / 日历未覆盖时的跳过原因必须让用户看见，否则像「AI 坏了」
        if (json?.skipped && typeof json.skipReason === 'string' && json.skipReason !== lastSkipReasonRef.current) {
          lastSkipReasonRef.current = json.skipReason;
          showCacheNoticeRef.current('err', json.skipReason);
        }
        if (!json?.skipped) lastSkipReasonRef.current = null;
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
          signal: AbortSignal.timeout(30_000),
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
          signal: AbortSignal.timeout(30_000),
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
          signal: AbortSignal.timeout(30_000),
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
          signal: AbortSignal.timeout(60_000),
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
          signal: AbortSignal.timeout(30_000),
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

  // 一键切换 8 个市场（A 股 + 7 个全球市场）的 AI 托管：单次请求、服务端单锁内完成
  const handleToggleAllAutopilot = useCallback(
    async (enabled: boolean): Promise<{ ok: boolean; error?: string }> => {
      if (bulkAutopilotLockRef.current) {
        return { ok: false, error: '正在切换全市场 AI 托管，请稍候' };
      }
      bulkAutopilotLockRef.current = true;
      setBulkAutopilotBusy(true);
      try {
        const res = await fetch('/api/paper/autopilot-all', {
          signal: AbortSignal.timeout(60_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, error: json?.error ?? '全市场 AI 托管切换失败' };
        }
        await Promise.all([fetchPaperSummary(), fetchGlobalPaper()]);
        return { ok: true };
      } catch {
        return { ok: false, error: '网络请求失败，请稍后重试' };
      } finally {
        bulkAutopilotLockRef.current = false;
        setBulkAutopilotBusy(false);
      }
    },
    [fetchPaperSummary, fetchGlobalPaper]
  );

  const handleGlobalReset = useCallback(
    async (
      target: GlobalMarketId | 'ALL',
      initialCapitalRmb: number
    ): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++globalSeqRef.current;
      try {
        const res = await fetch('/api/paper/global', {
          signal: AbortSignal.timeout(30_000),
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
        currency: 'CNY' | 'HKD' | 'USD' | 'USDT' | 'JPY' | 'KRW' | 'TWD';
        rawAmount: number;
        amountRmb: number;
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++globalSeqRef.current;
      try {
        const res = await fetch('/api/paper/global', {
          signal: AbortSignal.timeout(30_000),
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
            fetch('/api/etf/realtime', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
            fetch('/api/etf/aggregate', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
            fetch('/api/market/flow', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
            fetch('/api/etf/shares', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
            fetch('/api/market/trajectory', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
            fetch('/api/holdings', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
            fetch('/api/config', { signal: AbortSignal.timeout(8_000), cache: 'no-store' }),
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
    fetch('/api/market/long-trajectory', { signal: AbortSignal.timeout(8_000), cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((lt: LongTrajectoryPayload | null) => {
        if (!cancelled && lt) setLongTrajectory(lt);
      })
      .catch(() => {});
    fetch('/api/market/news', { signal: AbortSignal.timeout(8_000), cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((nw: MarketNewsPayload | null) => {
        if (!cancelled && nw) setMarketNews(nw);
      })
      .catch(() => {});
    fetch('/api/market/ipo', { signal: AbortSignal.timeout(8_000), cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((ipo: IpoCalendarPayload | null) => {
        if (!cancelled && ipo) setIpoData(ipo);
      })
      .catch(() => {});
    fetch('/api/market/stealth', { signal: AbortSignal.timeout(8_000), cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((st: StealthSleeperPayload | null) => {
        if (!cancelled && st) setStealthData(st);
      })
      .catch(() => {});
    fetch('/api/paper', { signal: AbortSignal.timeout(8_000), cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((res: { summary?: PaperAccountSummary; tenantMode?: string } | null) => {
        if (!cancelled && res?.summary) setPaperSummary(res.summary);
        if (!cancelled && res) setGuestSandbox(res.tenantMode === 'GUEST_SANDBOX');
      })
      .catch(() => {});
    fetch('/api/paper/global', { signal: AbortSignal.timeout(25_000), cache: 'no-store' })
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
          { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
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
        signal: AbortSignal.timeout(30_000),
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
      (m) =>
        (globalSummaries[m]?.autoPilotEnabled ||
          (globalSummaries[m]?.pendingOrders?.length ?? 0) > 0 ||
          (globalSummaries[m]?.positions?.length ?? 0) > 0) &&
        (globalFeeds?.drivers[m]?.sessionOpen ?? true)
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

  // Keep global quotes/positions fresh in real time (8s when visible) & daemon status every 30s
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void refreshServerDaemonStatus();
    });
    const quoteTimer = setInterval(() => {
      if (autoRefresh && document.visibilityState === 'visible') {
        void fetchGlobalPaper(false);
        if (inTradingSession) {
          void fetchPaperSummary();
        }
      }
    }, 8_000);
    const daemonTimer = setInterval(() => {
      void refreshServerDaemonStatus();
    }, 30_000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(quoteTimer);
      clearInterval(daemonTimer);
    };
  }, [autoRefresh, inTradingSession, fetchGlobalPaper, fetchPaperSummary, refreshServerDaemonStatus]);

  const handleSyncHoldings = async () => {
    const targetPeriod =
      holdings?.reportPeriod && /^\d{8}$/.test(holdings.reportPeriod)
        ? holdings.reportPeriod
        : '20260930';
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch('/api/holdings/sync', {
        signal: AbortSignal.timeout(60_000),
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
        signal: AbortSignal.timeout(8_000),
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
  const headerCombinedAssets =
    (paperSummary?.totalAssets ?? 1_000_000) +
    GLOBAL_MARKET_IDS.reduce(
      (sum, m) => sum + (globalSummaries?.[m]?.totalEquityRmb ?? 1_000_000),
      0
    );
  const activeAiPoolsCount =
    (paperSummary?.autoPilotEnabled ? 1 : 0) +
    GLOBAL_MARKET_IDS.filter((m) => globalSummaries?.[m]?.autoPilotEnabled).length;

  const combinedNetNotionalHeader =
    (paperSummary?.marketValue ?? 0) +
    GLOBAL_MARKET_IDS.reduce(
      (sum, m) =>
        sum +
        ((globalSummaries?.[m]?.longNotionalRmb ?? 0) -
          (globalSummaries?.[m]?.shortNotionalRmb ?? 0)),
      0
    );
  const combinedNetExposurePct =
    headerCombinedAssets > 0
      ? Number(((combinedNetNotionalHeader / headerCombinedAssets) * 100).toFixed(0))
      : 0;

  const activeAlertsCount = alertRules.filter((r) => r.enabled && !r.triggeredAt).length;
  const triggeredAlertsCount = alertRules.filter((r) => Boolean(r.triggeredAt)).length;

  return (
    <div className="terminal-shell relative flex min-h-screen overflow-x-clip bg-[var(--background)] text-slate-100">
      {/* LEFT 68PX SLIM WORKSTATION TACTICAL RAIL (lg+) */}
      <aside
        aria-label="桌面工作站侧边导航轨"
        className="v4-rail-shell sticky top-0 z-40 hidden h-screen w-[68px] shrink-0 flex-col items-center justify-between py-3 lg:flex"
      >
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => switchWorkspaceTab('trade')}
            title="QUANTUM RADAR · 返回交易驾驶舱"
            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-[#070b14] shadow-[0_0_22px_-6px_rgba(114,229,255,0.45)] transition hover:scale-105 hover:border-pink-300/40"
          >
            <svg viewBox="0 0 36 36" className="h-7 w-7" aria-hidden="true">
              <defs>
                <linearGradient id="qrStarGradRail" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#ff7eb3" />
                  <stop offset="28%" stopColor="#ffae85" />
                  <stop offset="52%" stopColor="#fff1a8" />
                  <stop offset="76%" stopColor="#98f5c4" />
                  <stop offset="100%" stopColor="#58b4ff" />
                </linearGradient>
                <linearGradient id="qrOrbitGradRail" x1="100%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#58b4ff" stopOpacity="0.85" />
                  <stop offset="50%" stopColor="#ff7eb3" stopOpacity="0.7" />
                  <stop offset="100%" stopColor="#98f5c4" stopOpacity="0.8" />
                </linearGradient>
              </defs>
              <ellipse cx="18" cy="18" rx="14.5" ry="6.2" transform="rotate(-24 18 18)" fill="none" stroke="url(#qrOrbitGradRail)" strokeWidth="1.25" opacity="0.85" />
              <ellipse cx="18" cy="18" rx="12.5" ry="4.8" transform="rotate(18 18 18)" fill="none" stroke="url(#qrStarGradRail)" strokeWidth="0.9" opacity="0.55" />
              <path d="M18 3.5 C19.3 13 23 16.7 32.5 18 C23 19.3 19.3 23 18 32.5 C16.7 23 13 19.3 3.5 18 C13 16.7 16.7 13 18 3.5 Z" fill="url(#qrStarGradRail)" />
            </svg>
          </button>

          <nav className="flex flex-col items-center gap-1.5 pt-2">
            {(
              [
                {
                  id: 'trade',
                  label: '驾驶舱',
                  icon: Bot,
                  active: workspaceTab === 'trade',
                  badge: totalPaperTickets > 0 ? totalPaperTickets : null,
                  onClick: () => switchWorkspaceTab('trade'),
                },
                {
                  id: 'radar',
                  label: '星图',
                  icon: Activity,
                  active: workspaceTab === 'radar' && radarSubTab !== 'archive',
                  badge: null,
                  onClick: () => {
                    setRadarSubTab('flow');
                    switchWorkspaceTab('radar');
                  },
                },
                {
                  id: 'strategy',
                  label: '策略',
                  icon: Layers,
                  active: workspaceTab === 'strategy',
                  badge: null,
                  onClick: () => switchWorkspaceTab('strategy'),
                },
                {
                  id: 'blotter',
                  label: '账单',
                  icon: FileSpreadsheet,
                  active: workspaceTab === 'blotter',
                  badge: null,
                  onClick: () => switchWorkspaceTab('blotter'),
                },
                {
                  id: 'archive',
                  label: '国家队',
                  icon: Landmark,
                  active: workspaceTab === 'radar' && radarSubTab === 'archive',
                  badge: null,
                  onClick: () => jumpToDetailTable('etf'),
                },
                {
                  id: 'alerts',
                  label: '预警',
                  icon: Bell,
                  active: alertsDrawerOpen,
                  badge: triggeredAlertsCount > 0 ? triggeredAlertsCount : activeAlertsCount > 0 ? activeAlertsCount : null,
                  onClick: () => setAlertsDrawerOpen(true),
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  title={item.label}
                  className={`relative flex h-12 w-12 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border transition ${
                    item.active
                      ? 'border-sky-400/60 bg-sky-500/20 text-white shadow-[0_0_18px_-6px_rgba(56,189,248,0.6)]'
                      : 'border-transparent text-slate-400 hover:border-white/[0.08] hover:bg-white/[0.05] hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span className="text-[11px] font-bold leading-none">{item.label}</span>
                  {item.badge !== null && (
                    <span className="absolute -right-0.5 -top-0.5 rounded-full bg-amber-500 px-1.5 py-0.2 font-mono text-[11px] font-black leading-tight text-slate-950">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-2">
          <div
            title={serverDaemon.running ? `24h 守护在线 (${serverDaemon.tickCount}次)` : '后台守护待机'}
            className="flex flex-col items-center gap-1"
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                serverDaemon.running
                  ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
                  : 'bg-slate-600'
              }`}
            />
            <span className="font-mono text-[11px] font-bold tracking-wider text-slate-400">
              {serverDaemon.running ? 'RUN' : 'IDLE'}
            </span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            title="切换 Obsidian / Bloomberg 主题"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-white/[0.08] text-slate-400 transition hover:border-amber-400/50 hover:text-amber-200"
          >
            <Palette className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setOpsModalOpen(true)}
            title="系统运维与后台守护设置"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-white/[0.08] text-slate-400 transition hover:border-sky-400/50 hover:text-white"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* RIGHT WORKSTATION VIEWPORT */}
      <div className="flex min-w-0 flex-1 flex-col">
      {/* Slim Top Command Header (Desktop + Compact H5 Top Bar) */}
      <header className="h5-safe-top sticky top-0 z-30 border-b border-white/[0.08] bg-[#050810]/94 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-5 xl:flex-nowrap xl:gap-2.5">
          <div className="flex shrink-0 items-center gap-2">
            <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-[#070b14] shadow-[0_0_16px_-6px_rgba(114,229,255,0.45)] lg:hidden">
              <svg viewBox="0 0 36 36" className="h-6 w-6" aria-hidden="true">
                <defs>
                  <linearGradient id="qrStarGradMob" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#ff7eb3" />
                    <stop offset="30%" stopColor="#ffae85" />
                    <stop offset="55%" stopColor="#fff1a8" />
                    <stop offset="78%" stopColor="#98f5c4" />
                    <stop offset="100%" stopColor="#58b4ff" />
                  </linearGradient>
                </defs>
                <ellipse cx="18" cy="18" rx="14.5" ry="6.2" transform="rotate(-24 18 18)" fill="none" stroke="url(#qrStarGradMob)" strokeWidth="1.2" opacity="0.75" />
                <path d="M18 3.5 C19.3 13 23 16.7 32.5 18 C23 19.3 19.3 23 18 32.5 C16.7 23 13 19.3 3.5 18 C13 16.7 16.7 13 18 3.5 Z" fill="url(#qrStarGradMob)" />
              </svg>
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="holo-iridescent-text font-mono text-xs font-black tracking-tight sm:text-sm">
                  QUANTUM RADAR
                </span>
              </div>
              <div className="hidden whitespace-nowrap font-mono text-[11px] font-semibold tracking-[0.1em] text-slate-400 xl:block">
                量化交易雷达 · INSTITUTIONAL WORKSTATION
              </div>
            </div>
          </div>

          {/* Search + Command Palette Pill */}
          <div className="order-4 flex w-full flex-nowrap items-center gap-2 xl:order-none xl:w-auto xl:min-w-0">
            <GlobalStockSearch
              onSelectStock={openDeepStock}
              onTradeStock={jumpToAShareTrade}
            />
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              title="打开快速命令面板 (Ctrl+K)"
              className="bd-card hidden h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] px-2.5 text-xs text-slate-300 transition hover:border-sky-400/55 hover:text-white md:inline-flex"
            >
              <Command className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
              <span>指令</span>
              <kbd className="rounded border border-white/[0.14] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
                Ctrl+K
              </kbd>
            </button>
          </div>

          {/* Right Controls: Price Alerts + Macro Brief + Live Telemetry + Theme/Density + System Settings */}
          <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAlertsDrawerOpen(true)}
              title="打开跨市场价格预警雷达"
              className={`bd-card relative inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition ${
                triggeredAlertsCount > 0
                  ? 'border-amber-400/55 bg-amber-500/18 text-amber-100'
                  : 'border-white/[0.12] text-slate-200 hover:border-amber-400/50 hover:text-white'
              }`}
            >
              <Bell className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
              <span className="hidden sm:inline">预警</span>
              {(activeAlertsCount > 0 || triggeredAlertsCount > 0) && (
                <span className="rounded bg-amber-500/25 px-1.5 py-0.2 font-mono text-[11px] font-bold tabular-nums text-amber-200">
                  {triggeredAlertsCount > 0 ? `${triggeredAlertsCount}触发` : activeAlertsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setBriefOpen(true)}
              title="查看四大阵营意图、抄底/低吸/排雷清单、限售解禁与收盘复盘"
              className="bd-card inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] px-3 text-xs font-semibold text-slate-200 transition hover:border-sky-400/50 hover:text-white"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
              <span className="hidden sm:inline">作战复盘</span>
              {!inTradingSession && (
                <span className="hidden h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 sm:inline-block" />
              )}
            </button>

            <div
              className={`bd-card flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2 text-xs ${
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
                      ? '已恢复盘中 3s 自动刷新'
                      : '已暂停自动刷新'
                  );
                }}
                aria-label="切换自动刷新"
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2 font-medium text-slate-200 transition hover:bg-white/[0.06] hover:text-white"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    autoRefresh && inTradingSession
                      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                      : 'bg-slate-500'
                  }`}
                />
                <span className="font-mono tabular-nums text-slate-100">
                  {etfData ? formatTime(etfData.updatedAt) : '连接中'}
                </span>
                {syncLatencyMs !== null && (
                  <span className="hidden font-mono text-[11px] text-emerald-300 2xl:inline">
                    {syncLatencyMs}ms
                  </span>
                )}
                <span className="hidden text-slate-500 sm:inline">·</span>
                {!inTradingSession ? (
                  <span className="hidden text-slate-400 sm:inline">休市</span>
                ) : autoRefresh ? (
                  <span className="hidden items-center gap-1 text-amber-300 sm:inline-flex">
                    <Pause className="h-3 w-3" aria-hidden="true" />
                    3s
                  </span>
                ) : (
                  <span className="hidden items-center gap-1 text-sky-300 sm:inline-flex">
                    <Play className="h-3 w-3" aria-hidden="true" />
                    暂停
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={handleManualRefresh}
                aria-label="立即刷新"
                title="立即刷新最新行情与数据"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 ${etfLoading ? 'animate-spin text-sky-400' : ''}`}
                />
              </button>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              title={`切换终端配色主题（当前：${theme === 'obsidian' ? 'Obsidian Pro' : 'Bloomberg Amber'}）`}
              className="bd-card inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-white/[0.12] text-slate-300 transition hover:border-amber-400/50 hover:text-amber-200 lg:hidden"
              aria-label="切换终端主题"
            >
              <Palette className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={toggleDensity}
              title={`切换显示密度（当前：${density === 'normal' ? '标准' : '紧凑'}）`}
              className={`bd-card hidden h-9 w-9 cursor-pointer items-center justify-center rounded-xl border transition sm:inline-flex ${
                density === 'compact'
                  ? 'border-sky-400/45 bg-sky-500/15 text-sky-200'
                  : 'border-white/[0.12] text-slate-300 hover:border-sky-400/50 hover:text-white'
              }`}
              aria-label="切换界面密度"
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setOpsModalOpen(true)}
              aria-label="系统设置与后台守护"
              title="管理服务端后台风控守护与系统初始化"
              className={`bd-card inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                serverDaemon.running
                  ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-200'
                  : 'border-white/[0.12] bg-[#121722] text-slate-200 hover:border-sky-400/50 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{serverDaemon.running ? '守护中' : '设置'}</span>
            </button>
          </div>
        </div>
        <LiveTickerTape
          marketFlow={marketFlow}
          unusualAlerts={marketNews?.unusualAlerts}
          onSelectAShareStock={jumpToAShareTrade}
          onJumpGlobalMarket={() => {
            setPaperMarketTab('US');
            switchWorkspaceTab('trade');
          }}
        />
      </header>

      <main className="desk-density-target relative mx-auto w-full max-w-[1920px] flex-1 space-y-2.5 px-2.5 pt-2 pb-24 sm:space-y-2.5 sm:px-4 sm:pt-2.5 lg:pb-4">
        {workspaceTab === 'radar' ? (
          <>
            {/* Persistent Compact Top: 6 Benchmarks + All-A Breadth + Global Ticker Bar */}
            <div id="sec-indices" className="scroll-mt-14 space-y-1.5">
              <HeaderIndicesStrip
                marketFlow={marketFlow}
                newsItems={marketNews?.items}
              />

              {/* 2-Second Daily Market Script Strip + Tactics Encyclopedia Trigger */}
              {(() => {
                const breadth = marketFlow?.breadth;
                const upCnt = breadth ? (breadth.allStocksUp ?? breadth.upCount) : 0;
                const downCnt = breadth ? (breadth.allStocksDown ?? breadth.downCount) : 0;
                const flatCnt = breadth ? (breadth.allStocksFlat ?? breadth.flatCount) : 0;
                const totalBreadth = upCnt + downCnt + flatCnt;
                const breadthAdvancePct =
                  breadth && totalBreadth > 0 ? (upCnt / totalBreadth) * 100 : null;
                const hs300Bench = marketFlow?.indices?.find(
                  (b) => b.symbol.includes('000300') || b.name.includes('沪深300')
                );
                const script = diagnoseDailyMarketScript({
                  breadthAdvancePct,
                  hs300ChangePct: hs300Bench?.changePct ?? null,
                  sealRatePct: marketFlow?.sentimentPool?.sealRatePct ?? null,
                  nationalTeamSupport: (etfData?.resonanceScore?.totalScore ?? 0) >= 65,
                });
                return (
                  <div
                    className={`flex flex-col gap-1.5 rounded-xl border px-3 py-2 text-xs lg:flex-row lg:items-center lg:justify-between ${
                      script.tone === 'danger'
                        ? 'border-emerald-400/35 bg-emerald-500/[0.07]'
                        : script.tone === 'caution'
                          ? 'border-amber-400/35 bg-amber-500/[0.07]'
                          : script.tone === 'trend'
                            ? 'border-red-400/35 bg-red-500/[0.07]'
                            : 'border-white/[0.08] bg-[#0b0f17]'
                    }`}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="shrink-0 whitespace-nowrap rounded bg-white/[0.1] px-2 py-0.5 font-black text-white">
                        今日大盘剧本 · {script.scriptTag}
                      </span>
                      <span className="min-w-0 truncate text-slate-200">{script.headline}</span>
                      <span className="hidden whitespace-nowrap text-sky-200 xl:inline">
                        宜：{script.doAction}
                      </span>
                      <span className="hidden whitespace-nowrap text-amber-200 2xl:inline">
                        忌：{script.dontAction}
                      </span>
                    </div>
                    <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTacticsGuideOpen(true)}
                        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 text-[11px] font-bold text-amber-100 transition hover:bg-amber-500/25"
                      >
                        <BookOpen className="h-3.5 w-3.5 shrink-0" />
                        <span>主力8大套路图鉴</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBriefOpen(true)}
                        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 text-[11px] font-bold text-sky-100 transition hover:bg-sky-500/25"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                        <span>业绩 & 利好利空</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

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

              {watchedCodes.length > 0 && (
                <WatchlistBar
                  watchedCodes={watchedCodes}
                  quotes={watchQuotes}
                  onSelectStock={openDeepStock}
                  onRemoveWatch={removeWatchCode}
                />
              )}
            </div>

            {/* Clean 3-Tab Radar Sub-View Switcher (Heatmap unified into StarMap toggle) */}
            <div className="holo-glass flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 sm:flex-nowrap">
              <div className="flex min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto text-xs">
                {(
                  [
                    { id: 'flow', label: '星图与榜单' },
                    { id: 'rotation', label: '5日轮动与连板' },
                    { id: 'archive', label: '国家队与宽基ETF' },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setRadarSubTab(sub.id)}
                    className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 font-semibold transition ${
                      radarSubTab === sub.id
                        ? 'bg-sky-500/24 text-white ring-1 ring-sky-400/50'
                        : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <span>{sub.label}</span>
                    {sub.id === 'archive' && (
                      <span className="rounded bg-white/[0.1] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-sky-200">
                        {holdings ? `${holdings.totalStockCount}只` : '--'}
                        {effectiveAlertCount > 0 ? ` · ${effectiveAlertCount}放量` : ''}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <label
                  title="自定义宽基 ETF 盘中放量报警阈值（同步保存至本地 config.json）"
                  className="bd-inset inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.1] px-2.5 text-xs text-slate-300"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  <span className="text-slate-400">ETF放量阈值</span>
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
              </div>
            </div>

            {radarSubTab === 'flow' && (
              <div className="vfx-panel-enter space-y-2.5">
                {/* HERO STAGE: Polar 48-Sector Capital Radar (8 cols) + Smart-Money Boards (4 cols) */}
                <section id="sec-radar" className="scroll-mt-16">
                  <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
                    <div className="h-[440px] min-w-0 overflow-hidden sm:h-[580px] xl:col-span-8 xl:h-[740px]">
                      <SectorParticleFlowCard
                        marketFlow={marketFlow}
                        isLiveSession={inTradingSession && autoRefresh}
                        paused={Boolean(deepStockCode || selectedEtfCode)}
                        cacheResetSeq={cacheResetSeq}
                        onSelectStock={openDeepStock}
                        onTradeStock={jumpToAShareTrade}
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
                      className="v5-hud-panel flex h-[480px] min-w-0 flex-col overflow-hidden rounded-xl p-3.5 xl:col-span-4 xl:h-[740px]"
                    >
                      <div className="bd-inset grid shrink-0 grid-cols-3 gap-1 rounded-xl border p-1 text-xs">
                        <button
                          type="button"
                          onClick={() => setBoardTab('main')}
                          className={`flex h-9 min-w-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 font-bold transition ${
                            boardTab === 'main'
                              ? 'bg-[#1a2234] text-white ring-1 ring-sky-400/50'
                              : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                          }`}
                        >
                          <span>主力买卖</span>
                          <span className="shrink-0 rounded bg-[#111620] px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none tabular-nums text-slate-200">
                            {marketNews?.mainBuyList?.length ?? 0}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBoardTab('lhb')}
                          className={`flex h-9 min-w-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 font-bold transition ${
                            boardTab === 'lhb'
                              ? 'bg-[#1a2234] text-white ring-1 ring-sky-400/50'
                              : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                          }`}
                        >
                          <span>龙虎榜</span>
                          <span className="shrink-0 rounded bg-[#111620] px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none tabular-nums text-slate-200">
                            {marketNews?.lhbList?.length ?? 0}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBoardTab('stealth')}
                          title="低位暗买未爆发潜力股"
                          className={`flex h-9 min-w-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 font-bold transition ${
                            boardTab === 'stealth'
                              ? 'bg-[#211b10] text-amber-200 ring-1 ring-amber-400/50'
                              : 'text-amber-200/80 hover:bg-white/[0.05] hover:text-amber-100'
                          }`}
                        >
                          <span>暗盘潜伏</span>
                          <span className="shrink-0 rounded bg-[#111620] px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none tabular-nums text-amber-300">
                            {stealthData?.items?.length ?? 0}
                          </span>
                        </button>
                      </div>

                      <div className="mt-2.5 flex min-h-0 flex-1 flex-col overflow-hidden">
                        {boardTab === 'main' && (
                          <MainForceBoardCard
                            compact
                            marketNews={marketNews}
                            onSelectStock={openDeepStock}
                            onTradeStock={jumpToAShareTrade}
                          />
                        )}
                        {boardTab === 'lhb' && (
                          <LhbBoardCard
                            compact
                            marketNews={marketNews}
                            onSelectStock={openDeepStock}
                            onTradeStock={jumpToAShareTrade}
                          />
                        )}
                        {boardTab === 'stealth' && (
                          <StealthSleeperBoardCard
                            items={stealthData?.items ?? []}
                            loading={stealthData === null}
                            error={stealthData?.error}
                            onSelectStock={openDeepStock}
                            onTradeStock={jumpToAShareTrade}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                {/* STAGE 2: Trajectory (6 cols) + Market Diagnosis (3 cols) + Intelligence Center (3 cols) */}
                <section id="sec-decision" className="scroll-mt-16">
                  <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
                    <div className="min-h-[380px] min-w-0 overflow-hidden xl:col-span-6 xl:h-[500px]">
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
                      className="min-h-[380px] min-w-0 overflow-hidden xl:col-span-3 xl:h-[500px]"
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
                    <div className="min-h-[380px] min-w-0 overflow-hidden xl:col-span-3 xl:h-[500px]">
                      <IntelligenceRadarDeck
                        ipoData={ipoData}
                        marketNews={marketNews}
                        onSelectStock={openDeepStock}
                      />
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
                  onTradeStock={jumpToAShareTrade}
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
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                      <div className="flex flex-wrap items-center gap-2">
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
                        <div className="flex flex-wrap items-center divide-x divide-white/[0.08] rounded-lg border border-white/[0.08] bg-[#101520] text-xs tabular-nums">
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
                          <div className="min-h-0 h-[300px] xl:h-full">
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
                          <div className="min-h-0 h-[300px] xl:h-full">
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
                          <div className="bd-inset flex h-[300px] items-center justify-center rounded-xl border border-white/[0.06] text-xs text-slate-400 xl:h-full">
                            <span className="animate-pulse">正在渲染行业增减持对称柱图...</span>
                          </div>
                          <div className="bd-inset flex h-[300px] items-center justify-center rounded-xl border border-white/[0.06] text-xs text-slate-400 xl:h-full">
                            <span className="animate-pulse">正在渲染机构持股结构与水位曲线...</span>
                          </div>
                        </>
                      )}

                      <div
                        id="holdings-detail-anchor"
                        className="holo-glass flex h-[400px] min-h-0 min-w-0 scroll-mt-16 flex-col rounded-2xl p-2.5 xl:h-full"
                      >
                        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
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
                                    signal: AbortSignal.timeout(8_000),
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
                  <div id="etf-detail-anchor" className="holo-glass rounded-2xl p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 pb-2">
                      <div className="flex flex-wrap items-center gap-2">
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
            onMarketTabChange={handleMarketTabChange}
            initialSymbol={pendingTradeSymbol}
            onConsumeInitialSymbol={() => setPendingTradeSymbol(null)}
            summary={paperSummary}
            loading={paperLoading}
            autopilotBusy={autopilotBusy}
            inTradingSession={inTradingSession}
            onRefresh={fetchPaperSummary}
            onToggleAutopilot={(enabled) =>
              handlePaperConfig({ autoPilotEnabled: enabled })
            }
            onToggleAllAutopilot={handleToggleAllAutopilot}
            bulkAutopilotBusy={bulkAutopilotBusy}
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
            marketFlow={marketFlow}
            marketNews={marketNews}
            serverDaemon={serverDaemon}
            onToggleDaemon={toggleServerDaemon}
            onOpenOpsModal={() => setOpsModalOpen(true)}
            onOpenAlertDrawer={(seed) => {
              setAlertDraftSeed(seed);
              setAlertsDrawerOpen(true);
            }}
            feedFailCount={feedFailCount}
          />
        ) : workspaceTab === 'strategy' ? (
          <StrategyLabWorkspace
            activeMarket={paperMarketTab}
            onMarketChange={handleMarketTabChange}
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

        {/* Global Institutional Cockpit Status Footer */}
        <TerminalStatusFooter
          activeAiPoolsCount={activeAiPoolsCount}
          totalPositionsCount={totalPaperTickets}
          combinedAssetsText={fmtAssetsCompact(headerCombinedAssets)}
          netExposurePct={combinedNetExposurePct}
          syncLatencyMs={syncLatencyMs}
          feedFailCount={feedFailCount}
          serverDaemonRunning={serverDaemon.running}
          theme={theme}
          density={density}
          onToggleTheme={toggleTheme}
          onToggleDensity={toggleDensity}
          onOpenPalette={() => {
            setPaletteSeed('');
            setPaletteOpen(true);
          }}
          onOpenOpsModal={() => setOpsModalOpen(true)}
          guestSandbox={guestSandbox}
        />
      </main>

      <CommandPaletteModal
        open={paletteOpen}
        initialQuery={paletteSeed}
        globalFeeds={globalFeeds}
        theme={theme}
        density={density}
        onClose={() => setPaletteOpen(false)}
        onExecute={handlePaletteExecute}
      />

      <PriceAlertDrawer
        open={alertsDrawerOpen}
        onClose={() => setAlertsDrawerOpen(false)}
        rules={alertRules}
        soundEnabled={alertSoundEnabled}
        onToggleSound={() => {
          setAlertSoundEnabled((prev) => {
            const next = !prev;
            try {
              window.localStorage.setItem('quant-alert-sound-v1', next ? '1' : '0');
            } catch {
              // ignore
            }
            return next;
          });
        }}
        draftSeed={alertDraftSeed}
        onAddRule={(rule) => {
          const id = `alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const next = [
            {
              ...rule,
              id,
              createdAt: new Date().toISOString(),
              triggeredAt: null,
            },
            ...alertRules,
          ].slice(0, 40);
          persistAlertRules(next);
          showCacheNotice('ok', `已添加价格预警：${rule.name} (${rule.symbol})`);
        }}
        onToggleRule={(id) => {
          const next = alertRules.map((r) =>
            r.id === id
              ? {
                  ...r,
                  enabled: r.triggeredAt ? true : !r.enabled,
                  triggeredAt: r.triggeredAt ? null : r.triggeredAt,
                }
              : r
          );
          persistAlertRules(next);
        }}
        onDeleteRule={(id) => {
          persistAlertRules(alertRules.filter((r) => r.id !== id));
        }}
        onJumpSymbol={(mkt, sym) => {
          setPaperMarketTab(mkt as AllMarketTabId);
          setPendingTradeSymbol(sym);
          switchWorkspaceTab('trade');
          setAlertsDrawerOpen(false);
        }}
      />

      <StockDeepModal
        tsCode={deepStockCode}
        allRecords={holdings?.records ?? []}
        cacheResetSeq={cacheResetSeq}
        marketContext={stockMarketContext}
        isWatched={deepStockCode ? watchedCodes.includes(deepStockCode) : false}
        onToggleWatch={toggleWatchCode}
        onTradeStock={jumpToAShareTrade}
        onJumpHoldings={(q) => {
          setSearchTerm(q);
          jumpToDetailTable('holdings');
        }}
        onClose={closeDeepStock}
      />

      <WallStreetBriefModal
        open={briefOpen}
        marketFlow={marketFlow}
        marketNews={marketNews}
        stealthItems={stealthData?.items ?? []}
        etfItems={effectiveEtfItems}
        etfShares={etfShares}
        longData={longTrajectory}
        dailyTrajectory={trajectory?.dailyTrajectory}
        resonanceScore={etfData?.resonanceScore}
        holdings={holdings}
        paperSummary={paperSummary}
        alertCount={effectiveAlertCount}
        unusualAlerts={marketNews?.unusualAlerts}
        onSelectStock={openDeepStock}
        onTradeStock={jumpToAShareTrade}
        onClose={() => setBriefOpen(false)}
      />

      <EtfDetailDrawer
        item={selectedEtfItem}
        threshold={activeThreshold}
        cacheResetSeq={cacheResetSeq}
        onTradeStock={jumpToAShareTrade}
        onClose={() => setSelectedEtfCode(null)}
      />

      <TacticsGuideModal
        open={tacticsGuideOpen}
        onClose={() => setTacticsGuideOpen(false)}
      />

      {opsModalOpen && (
        <div
          onClick={() => setOpsModalOpen(false)}
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="运维中心与服务端风控守护"
            onClick={(e) => e.stopPropagation()}
            className="bd-hero-frame w-full max-w-md space-y-3.5 rounded-2xl border border-white/[0.12] bg-[#0d121d] p-5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <SlidersHorizontal className="h-4 w-4 text-sky-300" />
                <span>量化运维与风控守护中心</span>
              </div>
              <button
                type="button"
                onClick={() => setOpsModalOpen(false)}
                className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800/70 p-1 text-slate-200 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#090d14] p-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-bold text-white">服务端后台独立巡检 Daemon</div>
                  <div className="text-[11px] text-slate-400">
                    脱离浏览器休眠锁，开市期间按 {autoIntervalSec}s 周期执行止损/TWAP/行情校验
                  </div>
                </div>
                <button
                  type="button"
                  disabled={daemonBusy}
                  onClick={() => void toggleServerDaemon()}
                  className={`shrink-0 cursor-pointer rounded-lg border px-3 py-1 font-bold transition ${
                    serverDaemon.running
                      ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                      : 'border-sky-400/45 bg-sky-500/20 text-sky-200'
                  }`}
                >
                  {daemonBusy ? '切换中...' : serverDaemon.running ? '停止守护' : '启动守护'}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2 font-mono text-[11px] text-slate-400">
                <span>状态: {serverDaemon.running ? '运行中' : '待机'} (已执行 {serverDaemon.tickCount} 次)</span>
                <span>最近心跳: {serverDaemon.lastTickAt ? formatTime(serverDaemon.lastTickAt) : '--'}</span>
              </div>
              {serverDaemon.lastError && (
                <div className="rounded bg-red-500/15 px-2 py-1 text-[11px] text-red-200">
                  异常: {serverDaemon.lastError}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#090d14] p-3 font-mono text-[11px] text-slate-300">
              <div className="flex items-center justify-between">
                <span className="font-sans font-bold text-white">行情数据源连续性诊断</span>
                <span className={feedFailCount > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                  {feedFailCount > 0 ? `连续超时 ${feedFailCount} 次` : '全源健康连通'}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                全 8 池总权益 {fmtAssetsCompact(headerCombinedAssets)} · 净多空敞口 {combinedNetExposurePct >= 0 ? '+' : ''}{combinedNetExposurePct}%
              </div>
            </div>

            <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.06] p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-rose-200">危险区：全盘清空初始化</div>
                  <div className="text-[11px] text-slate-400">
                    重置 8 大市场持仓与盈亏至初始 ¥100 万底仓（不可恢复）
                  </div>
                </div>
                <button
                  type="button"
                  disabled={clearingCache}
                  onClick={() => {
                    setOpsModalOpen(false);
                    setInitAck(false);
                    setInitConfirmOpen(true);
                  }}
                  className="shrink-0 cursor-pointer rounded-lg border border-rose-400/50 bg-rose-500/20 px-3 py-1.5 font-bold text-rose-100 hover:bg-rose-500/35"
                >
                  系统初始化
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
                  清空 A 股及海外 7 市场（港/美/日/韩/台/期货/加密）<strong>全部当前持仓、历史订单、决策日志与盈亏战绩</strong>；
                </li>
                <li>
                  抹除全部历史追加/减资变动，<strong>8 大账户本金与现金统一恢复初始 ¥100万 标准底仓（同步还原策略进化基线）</strong>；
                </li>
                <li>
                  <strong>AI 托管默认切换为暂停态</strong>，需在顶栏人工确认后才恢复自动巡检，避免初始化后被立即重新开仓；
                </li>
                <li>
                  清空<strong>服务端全部内存缓存、行情与季报磁盘文件、以及浏览器本地存储与自选股</strong>，并按新策略重新拉取实盘。
                </li>
                <li>
                  勾选下方选项时，<strong>data/ 下所有持久化数据与旧业绩报告一并删除</strong>（含访客沙箱目录），系统回到出厂态。
                </li>
              </ul>
            </div>

            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-white/[0.08] bg-[#101725] px-3 py-2 text-slate-200 hover:border-rose-400/40">
              <input
                type="checkbox"
                checked={initWipeAll}
                disabled={clearingCache}
                onChange={(e) => setInitWipeAll(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-rose-500"
              />
              <span className="min-w-0 leading-snug">
                <span className="font-semibold text-slate-100">同时清空全部持久化数据</span>
                <span className="text-slate-400">
                  ：data/ 下审计流水、学习日志、ML 模型、赛马档案、自学习状态、行情与季报缓存、
                  特征快照、访客沙箱目录，以及 docs/ 旧业绩报告。
                  不勾选则仅重置账户与持仓，历史账单和学习记录继续保留。
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-white/[0.08] bg-[#101725] px-3 py-2 text-slate-200 hover:border-rose-400/40">
              <input
                type="checkbox"
                checked={initAck}
                disabled={clearingCache}
                onChange={(e) => setInitAck(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-rose-500"
              />
              <span className="leading-snug">
                我已知晓并将彻底清空全部 8 个市场持仓流水、策略自调基因及本地自选股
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
          className={`fixed bottom-20 left-1/2 z-50 flex w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 items-center gap-2.5 rounded-xl border px-4 py-2 text-xs font-medium shadow-2xl backdrop-blur-md lg:bottom-5 ${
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
        <div className="fixed bottom-20 left-3 right-3 z-40 flex max-w-md items-center gap-3 rounded-xl border border-amber-500/45 bg-[#19150d]/95 px-4 py-2.5 text-xs shadow-2xl backdrop-blur-md sm:right-auto lg:bottom-4 lg:left-4">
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
          className="bd-glass fixed right-3 bottom-20 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-indigo-400/35 text-slate-200 shadow-lg transition hover:border-indigo-300/65 hover:text-white lg:bottom-4 lg:right-4 lg:h-9 lg:w-9"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      )}

      {/* H5 Mobile Thumb-Zone Fixed Bottom Tab Bar (< lg) */}
      <nav
        aria-label="H5 移动端底部导航"
        className="h5-safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-white/[0.1] bg-[#060912]/96 px-1 pt-1 backdrop-blur-xl lg:hidden"
      >
        {(
          [
            {
              id: 'trade',
              label: '交易台',
              icon: Bot,
              active: workspaceTab === 'trade',
              badge: totalPaperTickets > 0 ? totalPaperTickets : null,
              onClick: () => switchWorkspaceTab('trade'),
            },
            {
              id: 'radar',
              label: '资金雷达',
              icon: Activity,
              active: workspaceTab === 'radar',
              badge: null,
              onClick: () => switchWorkspaceTab('radar'),
            },
            {
              id: 'strategy',
              label: '策略风控',
              icon: Layers,
              active: workspaceTab === 'strategy',
              badge: null,
              onClick: () => switchWorkspaceTab('strategy'),
            },
            {
              id: 'blotter',
              label: '账单复盘',
              icon: FileSpreadsheet,
              active: workspaceTab === 'blotter',
              badge: null,
              onClick: () => switchWorkspaceTab('blotter'),
            },
            {
              id: 'brief',
              label: '作战复盘',
              icon: BookOpen,
              active: briefOpen,
              badge: null,
              onClick: () => setBriefOpen(true),
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={tab.onClick}
              className={`relative flex min-h-[50px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold transition active:scale-95 ${
                tab.active
                  ? 'text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="relative">
                <Icon className="h-5 w-5" aria-hidden="true" />
                {tab.badge !== null && (
                  <span className="absolute -right-2.5 -top-1 rounded-full bg-amber-500 px-1 py-0.2 font-mono text-[11px] font-black leading-tight text-slate-950">
                    {tab.badge}
                  </span>
                )}
              </div>
              <span className="whitespace-nowrap leading-none">{tab.label}</span>
              {tab.active && (
                <span className="mt-0.5 h-0.5 w-5 rounded-full bg-sky-400" />
              )}
            </button>
          );
        })}
      </nav>
      </div>
    </div>
  );
}
