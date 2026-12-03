'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { IpoCalendarPayload } from '@/app/api/market/ipo/route';
import type { LongTrajectoryPayload } from '@/app/api/market/long-trajectory/route';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import type { TrajectoryPayload } from '@/app/api/market/trajectory/route';
import { isAShareTradingSession } from '@/lib/ashare-time';
import { evaluateNationalTeamCaution } from '@/lib/caution-signal';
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
import EtfDetailDrawer from './EtfDetailDrawer';
import IndustryDivergingHistogram from './IndustryDivergingHistogram';
import { IntelligenceRadarDeck } from './IpoSpotlightCard';
import LadderTraceCard from './LadderTraceCard';
import LhbBoardCard from './LhbBoardCard';
import MainForceBoardCard from './MainForceBoardCard';
import MarketDiagnosisCard from './MarketDiagnosisCard';
import { HeaderIndicesStrip } from './MarketIndicesOverlayCard';
import SectorParticleFlowCard from './SectorParticleFlowCard';
import SectorRotation5dCard from './SectorRotation5dCard';
import SessionOutlookCard from './SessionOutlookCard';
import StockDeepModal from './StockDeepModal';
import StructureDonutCard from './StructureDonutCard';
import TermTip from './TermTip';
import EtfDetailTable from './terminal/EtfDetailTable';
import HoldingsDetailTable from './terminal/HoldingsDetailTable';

type BoardDeckTab = 'main' | 'lhb';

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
  const [ipoData, setIpoData] = useState<IpoCalendarPayload | null>(null);
  const [showBackTop, setShowBackTop] = useState(false);
  const [deepStockCode, setDeepStockCode] = useState<string | null>(null);
  const fastInFlightRef = useRef(false);
  const slowInFlightRef = useRef(false);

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
  const [traceSectorCode, setTraceSectorCode] = useState<string>('');
  const [configuredThreshold, setConfiguredThreshold] = useState(1.8);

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
      const [aggRes, sharesRes, trajRes, ipoRes] = await Promise.all([
        fetch('/api/etf/aggregate', { cache: 'no-store' }),
        fetch('/api/etf/shares', { cache: 'no-store' }),
        fetch('/api/market/trajectory', { cache: 'no-store' }),
        fetch('/api/market/ipo', { cache: 'no-store' }),
      ]);
      if (aggRes.ok) setAggData(await aggRes.json());
      if (sharesRes.ok) setEtfShares(await sharesRes.json());
      if (trajRes.ok) setTrajectory(await trajRes.json());
      if (ipoRes.ok) setIpoData(await ipoRes.json());
    } catch {
      // ignore transient background refresh blip
    } finally {
      slowInFlightRef.current = false;
    }
  }, []);

  const jumpToDetailTable = useCallback((tab?: 'etf' | 'holdings') => {
    const targetId = tab === 'etf' ? 'sec-etf' : 'holdings-detail-anchor';
    document
      .getElementById(targetId)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const openDeepStock = useCallback((tsCode: string) => {
    setDeepStockCode(tsCode);
  }, []);

  const closeDeepStock = useCallback(() => {
    setDeepStockCode(null);
  }, []);

  const handleManualRefresh = useCallback(async () => {
    setEtfLoading(true);
    await Promise.all([fetchFastRealtime(), fetchSlowAnalytics()]);
  }, [fetchFastRealtime, fetchSlowAnalytics]);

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

        if (!cancelled && etfRes.ok) {
          const data: EtfApiResponse = await etfRes.json();
          applyEtfPayload(data);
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
      } catch {
        // ignore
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
    return () => {
      cancelled = true;
    };
  }, [applyEtfPayload]);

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
    }, 30000);
    return () => {
      clearInterval(fastTimer);
      clearInterval(slowTimer);
    };
  }, [autoRefresh, inTradingSession, fetchFastRealtime, fetchSlowAnalytics]);

  const handleSyncHoldings = async () => {
    const targetPeriod = holdings?.reportPeriod || '20260930';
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
    return effectiveEtfItems.find((i) => i.code === selectedEtfCode) ?? null;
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

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-[#080a0f] text-slate-100">
      {/* Subtle Google Gemini Deep-Space Atmospheric Top Halo (zero harsh neon or grid dots) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-0 h-80 bg-[radial-gradient(ellipse_78%_55%_at_50%_-12%,rgba(99,102,241,0.11),transparent_72%),radial-gradient(ellipse_48%_38%_at_22%_0%,rgba(56,189,248,0.06),transparent_68%)]"
      />
      {/* Precision Gemini Institutional Header Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#080a0f]/88 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-2.5 px-3 py-2 sm:px-5 sm:py-2.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-indigo-400/35 bg-gradient-to-br from-blue-500/20 via-indigo-500/20 to-violet-500/15 text-indigo-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-base font-bold tracking-tight text-white">
                <span className="text-turbopack">A股资金雷达</span>
                <span className="hidden items-center gap-1 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-2 py-0.5 text-xs font-semibold text-indigo-200 sm:inline-flex">
                  <Sparkles className="h-3 w-3 text-indigo-300" aria-hidden="true" />
                  智算监测台
                </span>
              </div>
              <p className="hidden text-xs leading-none text-slate-400 xl:block">
                国家队ETF · 四维主力 · 宏观风控
              </p>
            </div>
          </div>

          {/* Right Controls: Live Telemetry Capsule */}
          <div className="flex items-center gap-1.5">
            {/* Unified Live Telemetry Status Capsule (Session + Auto-Refresh + Manual Sync) */}
            <div className="bd-card flex items-center gap-1 rounded-lg border px-2 py-1 text-xs">
              <button
                type="button"
                onClick={() => setAutoRefresh((v) => !v)}
                aria-label="切换自动刷新"
                title={
                  !inTradingSession
                    ? '休市期间停止自动拉取，开盘自动恢复 3s 刷新'
                    : autoRefresh
                      ? '当前盘中实时 3s 自动刷新，点击暂停'
                      : '已暂停盘中自动刷新，点击恢复'
                }
                className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 font-medium text-slate-300 transition hover:bg-white/[0.05] hover:text-white"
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
                title="立即刷新最新数据"
                className="rounded p-1 text-slate-400 transition hover:bg-white/[0.07] hover:text-white"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={`h-3 w-3 ${etfLoading ? 'animate-spin text-indigo-400' : ''}`}
                />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-[1920px] flex-1 space-y-3 px-3 pt-2.5 pb-10 sm:space-y-3.5 sm:px-5 sm:pt-3 sm:pb-10">
        {/* Persistent Compact Top: 6 Benchmarks + Compact 3-Col Command Deck + Single-Line Verdict */}
        <div id="sec-indices" className="scroll-mt-14 space-y-1.5">
          <HeaderIndicesStrip marketFlow={marketFlow} />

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
          />
        </div>

        {/* Cold-Start Guidance Banner when local data/ cache is empty */}
        {holdings && holdings.records.length === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-amber-200">
                首次运行提示：本地尚未拉取季报重仓数据库
              </div>
              <div className="text-slate-300">
                点击右侧一键拉取东方财富最新公开十大流通股东实盘数据（免 Token，约 8 秒即可点亮全部分析图与共振雷达）。
              </div>
            </div>
            <button
              type="button"
              disabled={syncing}
              onClick={() => handleSyncHoldings()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? '正在同步季报...' : '立即同步最新季报'}</span>
            </button>
          </div>
        )}

        {etfError && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
            {etfError}
          </div>
        )}

        {/* STAGE 1: Trajectory (6 cols) + Plain Session Outlook (3 cols) + 3-in-1 Intelligence Center (3 cols) */}
        <section id="sec-decision" className="scroll-mt-16">
          <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
            <div className="h-[460px] min-h-[460px] max-h-[460px] min-w-0 overflow-hidden xl:col-span-6 xl:h-[500px] xl:min-h-[500px] xl:max-h-[500px]">
              <CapitalTrajectoryCard
                data={trajectory}
                longData={longTrajectory}
                todayMainNetYi={marketFlow?.totalSectorMainNetYi ?? null}
                threshold={activeThreshold}
                aggregate20d={aggData.aggregate20d}
              />
            </div>
            <div className="h-[460px] min-h-[460px] max-h-[460px] min-w-0 overflow-hidden xl:col-span-3 xl:h-[500px] xl:min-h-[500px] xl:max-h-[500px]">
              <SessionOutlookCard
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
            <div className="h-[440px] min-h-[440px] max-h-[440px] min-w-0 overflow-hidden xl:col-span-3 xl:h-[500px] xl:min-h-[500px] xl:max-h-[500px]">
              <IntelligenceRadarDeck
                ipoData={ipoData}
                marketNews={marketNews}
                onSelectStock={openDeepStock}
              />
            </div>
          </div>
        </section>

        {/* STAGE 2: 48-Sector Particle Flow (6 cols) + Plain Market Diagnosis (3 cols) + Smart-Money Boards (3 cols) */}
        <section id="sec-radar" className="scroll-mt-16">
          <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
            <div className="min-w-0 xl:col-span-6 xl:h-[560px] xl:min-h-[560px] xl:max-h-[560px]">
              <SectorParticleFlowCard
                marketFlow={marketFlow}
                isLiveSession={inTradingSession && autoRefresh}
                paused={Boolean(deepStockCode || selectedEtfCode)}
                onSelectStock={openDeepStock}
                onTraceSectorCode={(code) => setTraceSectorCode(code)}
                onSelectSector={(sectorName) => {
                  setSearchTerm(sectorName);
                  jumpToDetailTable('holdings');
                }}
              />
            </div>

            <div
              id="sec-diagnosis"
              className="h-[480px] min-h-[480px] max-h-[480px] min-w-0 overflow-hidden xl:col-span-3 xl:h-[560px] xl:min-h-[560px] xl:max-h-[560px]"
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

            <div
              id="sec-boards"
              className="hud-frame flex h-[480px] min-w-0 flex-col overflow-hidden rounded-xl border p-3.5 xl:col-span-3 xl:h-[560px] xl:min-h-[560px] xl:max-h-[560px]"
            >
              <div className="bd-inset grid shrink-0 grid-cols-2 gap-1 rounded-lg border p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setBoardTab('main')}
                  className={`flex cursor-pointer items-center justify-center gap-1 rounded px-2 py-1.5 font-semibold transition ${
                    boardTab === 'main'
                      ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                      : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  <span>主力买卖</span>
                  <span className="rounded bg-[#111620] px-1.5 py-0.5 font-mono text-xs font-bold leading-none tabular-nums text-slate-200">
                    {marketNews?.mainBuyList?.length ?? 0}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setBoardTab('lhb')}
                  className={`flex cursor-pointer items-center justify-center gap-1 rounded px-2 py-1.5 font-semibold transition ${
                    boardTab === 'lhb'
                      ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                      : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  <span>龙虎榜</span>
                  <TermTip
                    term="龙虎榜"
                    desc="沪深交易所每日盘后公布的异常波动股票及买卖金额前5大机构/游资席位明细。"
                  />
                  <span className="rounded bg-[#111620] px-1.5 py-0.5 font-mono text-xs font-bold leading-none tabular-nums text-slate-200">
                    {marketNews?.lhbList?.length ?? 0}
                  </span>
                </button>
              </div>

              <div className="mt-2 min-h-0 flex-1 overflow-hidden">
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
                  />
                )}
              </div>
            </div>
          </div>
        </section>

        {/* STAGE 3A: Side-by-Side (5-Day Rotation Matrix vs 48-Sector 5-Cycle Tactics & Divergence) */}
        <section className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
          <div className="min-w-0 xl:col-span-6 xl:h-[620px]">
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
            className="hud-frame scroll-mt-16 flex min-w-0 flex-col rounded-2xl border p-4 xl:col-span-6 xl:h-[620px]"
          >
            <CapitalTraceCenter
              mode="sector"
              marketNews={null}
              holdingsRecords={[]}
              controlledSectorCode={traceSectorCode}
              onChangeSectorCode={(code, name) => {
                setTraceSectorCode(code);
                if (name) setSearchTerm(name);
              }}
              onOpenDeepStock={openDeepStock}
            />
          </div>
        </section>

        {/* STAGE 3B: National Team Quarterly Archive (Industry Flow + Structure Side-by-Side) & Detail Table */}
        <section id="sec-archive" className="scroll-mt-16 space-y-3">
          <div className="hud-frame rounded-2xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 pb-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className="text-turbopack text-[15px] font-bold">
                  国家队季报重仓底仓
                </h2>
                <TermTip
                  term="季报重仓底仓"
                  desc="汇总汇金、证金、社保及四大行等大机构在上市公司前十大流通股东的官方季报持仓变动（新买/增持/减持）。"
                  tip="上方行业轮动联动筛选下方重仓明细并高亮左图对应行业；点击右图机构环可筛选对应机构持股。"
                  size="sm"
                />
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-200">
                  {holdings?.totalStockCount ?? '--'}只 · {holdings?.reportPeriod ?? '--'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {holdings && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                    <span className="rounded-lg border border-white/[0.08] bg-[#101520] px-2 py-1">
                      <span className="text-slate-400">总持仓 </span>
                      <strong className="font-mono text-white">
                        {holdings.totalMarketValueYi.toLocaleString('zh-CN')}亿
                      </strong>
                    </span>
                    <span className="rounded-lg border border-indigo-500/20 bg-[#101520] px-2 py-1">
                      <span className="text-slate-400">新买 </span>
                      <strong className="font-mono text-indigo-300">
                        {holdings.newCount} 只
                      </strong>
                    </span>
                    <span className="rounded-lg border border-red-500/20 bg-[#101520] px-2 py-1">
                      <span className="text-slate-400">加仓 </span>
                      <strong className="font-mono text-red-400">
                        {holdings.increasedCount} 只
                      </strong>
                    </span>
                    <span className="rounded-lg border border-emerald-500/20 bg-[#101520] px-2 py-1">
                      <span className="text-slate-400">减仓 </span>
                      <strong className="font-mono text-emerald-400">
                        {holdings.reducedCount} 只
                      </strong>
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleSyncHoldings()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.1] bg-[#151a25] px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:border-indigo-400/50 hover:text-white disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin text-indigo-300' : ''}`} />
                  <span>{syncing ? '同步中' : '同步季报'}</span>
                </button>
              </div>
            </div>

            {syncMsg && (
              <div
                className={`mt-2.5 rounded-lg border px-3 py-1.5 text-xs ${
                  syncMsg.type === 'ok'
                    ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-200'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                }`}
              >
                {syncMsg.text}
              </div>
            )}

            <div className="mt-3">
              {holdings ? (
                <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-12 lg:h-[385px]">
                  <div className="min-h-0 lg:col-span-7">
                    <IndustryDivergingHistogram
                      items={holdings.industryFlow ?? []}
                      reportPeriod={holdings.reportPeriod ?? '--'}
                      activeIndustry={searchTerm}
                      maxItems={9}
                      onSelectIndustry={(ind) => {
                        const next = searchTerm === ind ? '' : ind;
                        setSearchTerm(next);
                      }}
                    />
                  </div>
                  <div className="min-h-0 lg:col-span-5">
                    <StructureDonutCard
                      holdings={holdings}
                      onSelectInstitution={(inst) => {
                        setInstFilter(inst);
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-center py-12 text-sm text-slate-300">
                  正在读取国家队季报重仓档案...
                </div>
              )}
            </div>
          </div>

          {/* Full-width Quarterly Holdings Detail Table */}
          <div
            id="holdings-detail-anchor"
            className="hud-frame scroll-mt-16 rounded-2xl border p-4"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-turbopack text-[15px] font-bold">
                  国家队季报重仓个股明细
                </h3>
                {holdings && (
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-200">
                    {holdings.reportPeriod} · 匹配 {filteredRecords.length} 条
                  </span>
                )}
                {searchTerm.trim() !== '' && (
                  <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-xs font-medium text-cyan-200">
                    已联动筛选：{searchTerm}
                  </span>
                )}
              </div>
            </div>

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
                  const r = await fetch(`/api/holdings?period=${period}`, {
                    cache: 'no-store',
                  });
                  if (r.ok) setHoldings(await r.json());
                }}
                onOpenDeepStock={openDeepStock}
              />
            ) : (
              <div className="py-10 text-center text-sm text-slate-300">
                正在读取国家队季报重仓明细...
              </div>
            )}
          </div>
        </section>

        {/* STAGE 4: Full-Width Short-Term Risk Appetite & Limit-Up Promotion Cycle */}
        <LadderTraceCard
          sentimentPool={marketFlow?.sentimentPool}
          onSelectStock={openDeepStock}
        />

        {/* STAGE 5: 12 Broad-Based ETF Monitor */}
        <section id="sec-etf" className="scroll-mt-16">
          <div id="etf-detail-anchor" className="hud-frame rounded-2xl border p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-turbopack text-base font-bold">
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
      </main>

      <StockDeepModal
        tsCode={deepStockCode}
        allRecords={holdings?.records ?? []}
        marketContext={stockMarketContext}
        onJumpHoldings={(q) => {
          setSearchTerm(q);
          jumpToDetailTable('holdings');
        }}
        onClose={closeDeepStock}
      />

      <EtfDetailDrawer
        item={selectedEtfItem}
        threshold={activeThreshold}
        onJumpArchive={() => jumpToDetailTable('etf')}
        onClose={() => setSelectedEtfCode(null)}
      />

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
