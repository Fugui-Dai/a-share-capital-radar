'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  Award,
  Bot,
  CheckCircle2,
  ExternalLink,
  Flame,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AShareFunnelStats,
  ASharePoolEtfItem,
  ASharePoolStockItem,
} from '@/lib/eastmoney-etf';
import {
  ALL_MARKET_TABS,
  GLOBAL_MARKET_IDS,
  GLOBAL_MARKET_META,
  type AllMarketTabId,
  type GlobalMarketId,
} from '@/lib/global-markets';
import type {
  GlobalMarketAssetFactor,
  GlobalMarketFeedBundle,
  GlobalPaperStoreSummary,
} from '@/lib/global-paper-types';
import { evaluatePreTradeGate } from '@/lib/quant-guardrails';
import { formatArrowPct } from '@/lib/market-utils';
import {
  getSellableShares,
  isManualOwnedPosition,
  type OmsOrderType,
  type PaperAccountSummary,
  type PaperDecisionTag,
  type StrategySleeveId,
} from '@/lib/paper-types';
import {
  computeAdaptiveExitLevels,
  evaluateCrossSectionalAlpha,
  type InstitutionalAlphaReport,
} from '@/lib/quant-alpha-engine';
import type { ASharePreOpenPlan } from '@/lib/quant-trader';
import GlobalPerformanceOverview from './GlobalPerformanceOverview';
import { LiveFlashNumber } from './LiveTickerValue';
import { MiniSparkline } from './MiniSparkline';
import OrderbookLadderPanel from './OrderbookLadderPanel';
import {
  QuantChartCanvas,
  type ChartExecutionMarker,
  type ChartTimeframe,
  type KlineBarInput,
} from './QuantChartCanvas';

interface QuantTradingWorkspaceProps {
  summary: PaperAccountSummary | null;
  loading: boolean;
  autopilotBusy: boolean;
  inTradingSession: boolean;
  activeMarketTab: AllMarketTabId;
  onMarketTabChange: (tab: AllMarketTabId) => void;
  initialSymbol?: string | null;
  onRefresh: () => Promise<boolean | void>;
  onToggleAutopilot: (enabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  onRunAutopilotOnce: () => Promise<boolean>;
  onResetAccount: (initialCapital: number) => Promise<{ ok: boolean; error?: string }>;
  onAdjustPaperCapital?: (
    mode: 'deposit' | 'withdraw',
    amountRmb: number
  ) => Promise<{ ok: boolean; error?: string }>;
  onOpenDeepStock: (tsCode: string) => void;
  onOpenEtfDrawer?: (tsCode: string) => void;
  globalFeeds: GlobalMarketFeedBundle | null;
  globalSummaries: GlobalPaperStoreSummary | null;
  globalAutopilotBusy: boolean;
  nextAutoTickAt: number;
  autoIntervalSec?: 30 | 60 | 180;
  onAutoIntervalChange?: (sec: 30 | 60 | 180) => void;
  onRefreshGlobal: (force?: boolean) => Promise<boolean | void>;
  onToggleGlobalAutopilot: (
    market: GlobalMarketId,
    enabled: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  onRunGlobalAutopilot: (target: GlobalMarketId | 'ALL') => Promise<boolean>;
  onResetGlobalAccount: (
    target: GlobalMarketId | 'ALL',
    initialCapitalRmb: number
  ) => Promise<{ ok: boolean; error?: string }>;
  onAdjustGlobalCapital?: (
    mode: 'deposit' | 'withdraw',
    market: GlobalMarketId,
    payload: { currency: 'CNY' | 'USD' | 'USDT'; rawAmount: number; amountRmb: number }
  ) => Promise<{ ok: boolean; error?: string }>;
  getPreOpenPayload?: () => Record<string, unknown>;
}

interface UnifiedTickerRow {
  symbol: string;
  name: string;
  subLabel: string;
  price: number;
  changePct: number;
  score: number;
  sideBias: 'LONG' | 'SHORT' | 'FLAT';
  decimals: number;
  isAssetEtf?: boolean;
  isHot?: boolean;
  isHeld: boolean;
  rsi14?: number | null;
  atr14Pct?: number | null;
  fundingRatePct?: number | null;
  fxToCny: number;
  signalNote: string;
  alphaReport?: InstitutionalAlphaReport;
  sparkline?: number[];
}

const SLEEVE_LABELS: Record<StrategySleeveId, string> = {
  trend_cta: '趋势CTA',
  breakout_momentum: '动量突破',
  mean_reversion: '均值做T',
  stealth_event: '事件潜伏',
  manual: '手工委托',
};

const LOG_TAG_META: Record<PaperDecisionTag, { label: string; cls: string }> = {
  MACRO: { label: '宏观风控', cls: 'border-indigo-400/40 bg-indigo-500/15 text-indigo-200' },
  SCAN: { label: '因子扫盘', cls: 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200' },
  ORDER: { label: '成交执行', cls: 'border-sky-400/40 bg-sky-500/15 text-sky-200' },
  RISK: { label: '止损熔断', cls: 'border-amber-400/40 bg-amber-500/15 text-amber-200' },
  HOLD: { label: '持仓观望', cls: 'border-slate-600/60 bg-slate-800/80 text-slate-300' },
};

function fmtRmb(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e8) return `${sign}¥${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 100_000) return `${sign}¥${(abs / 10_000).toFixed(2)}万`;
  return `${sign}¥${abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtSignedRmb(val: number): string {
  return `${val > 0 ? '+' : ''}${fmtRmb(val)}`;
}

function fmtSmartPx(px: number, decimals = 2): string {
  if (!Number.isFinite(px)) return '--';
  const d =
    decimals > 2 ? decimals : px < 0.001 ? 7 : px < 0.1 ? 5 : px < 10 ? 3 : 2;
  return px.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(d, 2),
    maximumFractionDigits: d,
  });
}

function fmtClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

export default function QuantTradingWorkspace({
  summary,
  loading,
  autopilotBusy,
  inTradingSession,
  activeMarketTab,
  onMarketTabChange,
  initialSymbol,
  onRefresh,
  onToggleAutopilot,
  onRunAutopilotOnce,
  onResetAccount,
  onAdjustPaperCapital,
  onOpenDeepStock,
  onOpenEtfDrawer,
  globalFeeds,
  globalSummaries,
  globalAutopilotBusy,
  nextAutoTickAt,
  autoIntervalSec = 60,
  onAutoIntervalChange,
  onRefreshGlobal,
  onToggleGlobalAutopilot,
  onRunGlobalAutopilot,
  onResetGlobalAccount,
  onAdjustGlobalCapital,
  getPreOpenPayload,
}: QuantTradingWorkspaceProps) {
  const isA = activeMarketTab === 'A';
  const activeGlobalSummary = !isA && globalSummaries ? globalSummaries[activeMarketTab] : null;
  const activeAutoEnabled = isA
    ? Boolean(summary?.autoPilotEnabled)
    : Boolean(activeGlobalSummary?.autoPilotEnabled);
  const activeSessionOpen = isA
    ? inTradingSession
    : Boolean(globalFeeds?.drivers[activeMarketTab]?.sessionOpen);

  // Countdown without Date.now in render
  const [countdownSec, setCountdownSec] = useState(60);
  useEffect(() => {
    const sync = () => {
      if (nextAutoTickAt <= 0) {
        setCountdownSec(autoIntervalSec);
        return;
      }
      setCountdownSec(Math.max(0, Math.ceil((nextAutoTickAt - Date.now()) / 1000)));
    };
    const raf = requestAnimationFrame(sync);
    const id = setInterval(sync, 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(id);
    };
  }, [nextAutoTickAt, autoIntervalSec]);

  // A-Share Quant Pool & Pre-open Plan
  const [quantPool, setQuantPool] = useState<{
    stats: AShareFunnelStats;
    etfs: ASharePoolEtfItem[];
    stocks: ASharePoolStockItem[];
  } | null>(null);
  const [preOpenPlan, setPreOpenPlan] = useState<ASharePreOpenPlan | null>(null);

  useEffect(() => {
    if (!isA || quantPool) return;
    let cancelled = false;
    fetch('/api/market/quant-pool', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json?.ok) {
          setQuantPool({ stats: json.stats, etfs: json.etfs ?? [], stocks: json.stocks ?? [] });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isA, quantPool]);

  useEffect(() => {
    if (!isA || preOpenPlan) return;
    let cancelled = false;
    fetch('/api/paper/preopen-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(getPreOpenPayload ? getPreOpenPayload() : {}),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json?.plan) setPreOpenPlan(json.plan);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isA, preOpenPlan, getPreOpenPayload]);

  // Unified Scanner Filter State
  const [scanQuery, setScanQuery] = useState('');
  const [scanFilter, setScanFilter] = useState<'ALL' | 'ACTIONABLE' | 'HELD' | 'HOT'>('ALL');
  const [pinnedSymbols, setPinnedSymbols] = useState<string[]>([]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const raw = window.localStorage.getItem('quant-pinned-symbols-v1');
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) setPinnedSymbols(arr.map(String).slice(0, 40));
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const togglePinSymbol = useCallback((sym: string) => {
    setPinnedSymbols((prev) => {
      const next = prev.includes(sym) ? prev.filter((x) => x !== sym) : [sym, ...prev].slice(0, 40);
      try {
        window.localStorage.setItem('quant-pinned-symbols-v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [selectedSymbolByMarket, setSelectedSymbolByMarket] = useState<Partial<Record<AllMarketTabId, string>>>({});

  // Build Unified Scanner List
  const scannerRows: UnifiedTickerRow[] = useMemo(() => {
    if (isA) {
      const heldSet = new Set((summary?.positions ?? []).map((p) => p.tsCode));
      const rows: UnifiedTickerRow[] = [];
      const seen = new Set<string>();
      for (const p of summary?.positions ?? []) {
        seen.add(p.tsCode);
        rows.push({
          symbol: p.tsCode,
          name: p.name,
          subLabel: p.sector || (p.assetType === 'etf' ? 'ETF' : 'A股'),
          price: p.lastPrice,
          changePct: p.changePct,
          score: p.entrySnapshot?.scoreTotal ?? 78,
          sideBias: 'LONG',
          decimals: p.assetType === 'etf' ? 3 : 2,
          isAssetEtf: p.assetType === 'etf',
          isHeld: true,
          fxToCny: 1,
          signalNote: p.entryReason,
        });
      }
      for (const st of quantPool?.stocks ?? []) {
        if (seen.has(st.tsCode)) continue;
        seen.add(st.tsCode);
        rows.push({
          symbol: st.tsCode,
          name: st.name,
          subLabel: `${st.sector || '个股'} · 主力${st.mainNetYi >= 0 ? '+' : ''}${st.mainNetYi.toFixed(1)}亿`,
          price: st.price,
          changePct: st.changePct,
          score: st.funnelScore ?? 70,
          sideBias: (st.funnelScore ?? 0) >= 73 ? 'LONG' : 'FLAT',
          decimals: 2,
          isAssetEtf: false,
          isHot: st.volumeRatio >= 1.6,
          isHeld: heldSet.has(st.tsCode),
          fxToCny: 1,
          signalNote: `量比 ${st.volumeRatio.toFixed(2)}x · 换手 ${st.turnoverRate ?? 0}%`,
        });
      }
      for (const etf of quantPool?.etfs ?? []) {
        if (seen.has(etf.tsCode)) continue;
        seen.add(etf.tsCode);
        rows.push({
          symbol: etf.tsCode,
          name: etf.name,
          subLabel: `ETF · 成交${etf.turnoverYi.toFixed(1)}亿`,
          price: etf.price,
          changePct: etf.changePct,
          score: etf.volumeRatio >= 1.5 ? 78 : 65,
          sideBias: etf.volumeRatio >= 1.5 && etf.changePct > 0 ? 'LONG' : 'FLAT',
          decimals: 3,
          isAssetEtf: true,
          isHot: etf.volumeRatio >= 1.5,
          isHeld: heldSet.has(etf.tsCode),
          fxToCny: 1,
          signalNote: `ETF 量比 ${etf.volumeRatio.toFixed(2)}x`,
        });
      }
      return rows;
    }

    const heldSet = new Set((activeGlobalSummary?.positions ?? []).map((p) => p.symbol));
    const assets: GlobalMarketAssetFactor[] = globalFeeds?.assets[activeMarketTab] ?? [];
    return assets.map((a) => ({
      symbol: a.symbol,
      name: a.name,
      subLabel: `${a.category}${a.isDynamicHot ? ' · 热点' : ''}`,
      price: a.price,
      changePct: a.changePct,
      score: Math.max(a.longScore, a.shortScore),
      sideBias: a.recommendedAction,
      decimals: a.decimals,
      isHot: Boolean(a.isDynamicHot),
      isHeld: heldSet.has(a.symbol),
      rsi14: a.rsi14,
      atr14Pct: a.atr14Pct,
      fundingRatePct: a.fundingRatePct,
      fxToCny: a.fxToCny,
      signalNote: a.signalNote,
      alphaReport: a.alphaReport,
      sparkline: a.recentCloses?.slice(-18),
    }));
  }, [isA, summary, quantPool, activeGlobalSummary, globalFeeds, activeMarketTab]);

  const filteredScannerRows = useMemo(() => {
    const q = scanQuery.trim().toLowerCase();
    const pinSet = new Set(pinnedSymbols);
    return scannerRows
      .filter((r) => {
        if (scanFilter === 'ACTIONABLE' && r.sideBias === 'FLAT') return false;
        if (scanFilter === 'HELD' && !r.isHeld) return false;
        if (scanFilter === 'HOT' && !r.isHot && !r.isAssetEtf) return false;
        if (q) {
          return (
            r.symbol.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q) ||
            r.subLabel.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        const ap = pinSet.has(a.symbol) ? 1 : 0;
        const bp = pinSet.has(b.symbol) ? 1 : 0;
        if (ap !== bp) return bp - ap;
        return 0;
      });
  }, [scannerRows, scanQuery, scanFilter, pinnedSymbols]);

  const activeSymbol =
    selectedSymbolByMarket[activeMarketTab] &&
    scannerRows.some((r) => r.symbol === selectedSymbolByMarket[activeMarketTab])
      ? selectedSymbolByMarket[activeMarketTab]!
      : scannerRows.find((r) => r.isHeld)?.symbol ?? scannerRows[0]?.symbol ?? '';

  const activeTicker = useMemo(
    () => scannerRows.find((r) => r.symbol === activeSymbol) ?? null,
    [scannerRows, activeSymbol]
  );

  // Price Tick Flash Animation State
  const prevPriceRef = useRef<{ sym: string; price: number }>({ sym: '', price: 0 });
  const [pricePulse, setPricePulse] = useState<'up' | 'down' | null>(null);
  useEffect(() => {
    if (!activeTicker) return;
    const prev = prevPriceRef.current;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const raf = requestAnimationFrame(() => {
      if (prev.sym === activeTicker.symbol && prev.price > 0 && activeTicker.price !== prev.price) {
        setPricePulse(activeTicker.price > prev.price ? 'up' : 'down');
        timer = setTimeout(() => setPricePulse(null), 550);
      }
      prevPriceRef.current = { sym: activeTicker.symbol, price: activeTicker.price };
    });
    return () => {
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [activeTicker]);

  // Multi-Timeframe Real K-line Data for TradingView lightweight-charts
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('1d');
  const [klineState, setKlineState] = useState<{
    key: string;
    bars: KlineBarInput[];
    loading: boolean;
  }>({ key: '', bars: [], loading: false });

  useEffect(() => {
    if (!activeSymbol) return;
    const reqKey = `${activeMarketTab}:${activeSymbol}:${timeframe}`;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      setKlineState((prev) => ({ key: reqKey, bars: prev.key === reqKey ? prev.bars : [], loading: true }));
    });
    fetch(
      `/api/market/kline?market=${encodeURIComponent(activeMarketTab)}&symbol=${encodeURIComponent(activeSymbol)}&tf=${timeframe}&limit=120`,
      { cache: 'no-store' }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled) {
          setKlineState({
            key: reqKey,
            bars: Array.isArray(json?.bars) ? json.bars : [],
            loading: false,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setKlineState({ key: reqKey, bars: [], loading: false });
      });
    return () => {
      cancelAnimationFrame(raf);
      cancelled = true;
    };
  }, [activeMarketTab, activeSymbol, timeframe]);

  // Chart Execution Markers & Position Price Overlays
  const chartMarkers: ChartExecutionMarker[] = useMemo(() => {
    if (!activeSymbol) return [];
    if (isA) {
      return (summary?.trades ?? [])
        .filter((t) => t.tsCode === activeSymbol)
        .map((t) => ({
          date: t.date,
          side: (() => {
            const isT = /做T|正T|高抛|低吸/.test(t.reason ?? '');
            if (t.side === 'BUY') return isT ? ('T+' as const) : ('B' as const);
            return isT ? ('T-' as const) : ('S' as const);
          })(),
          price: t.price,
          label: `${t.actor === 'MANUAL' ? 'M' : 'AI'}·${
            /做T|正T|高抛|低吸/.test(t.reason ?? '')
              ? t.side === 'BUY'
                ? 'T+'
                : 'T-'
              : t.side === 'BUY'
                ? 'B'
                : 'S'
          }`,
        }));
    }
    return (activeGlobalSummary?.trades ?? [])
      .filter((t) => t.symbol === activeSymbol)
      .map((t) => ({
        date: t.date,
        side: t.side === 'BUY_LONG' || t.side === 'SHORT_OPEN' ? 'B' : 'S',
        price: t.price,
        label: `${t.actor === 'MANUAL' ? 'M' : 'AI'}·${t.side === 'BUY_LONG' ? '多' : t.side === 'SHORT_OPEN' ? '空' : '平'}`,
      }));
  }, [activeSymbol, isA, summary, activeGlobalSummary]);

  const activePositionA = useMemo(
    () => (isA ? (summary?.positions ?? []).find((p) => p.tsCode === activeSymbol) ?? null : null),
    [isA, summary, activeSymbol]
  );
  const activePositionGlobal = useMemo(
    () =>
      !isA
        ? (activeGlobalSummary?.positions ?? []).find((p) => p.symbol === activeSymbol) ?? null
        : null,
    [isA, activeGlobalSummary, activeSymbol]
  );

  // Order Ticket State
  const [focusChart, setFocusChart] = useState<boolean>(false);
  const [orderType, setOrderType] = useState<OmsOrderType>('MARKET');
  const [aSide, setASide] = useState<'BUY' | 'SELL'>('BUY');
  const [gSide, setGSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [allocPct, setAllocPct] = useState<number>(25);
  const [exactSharesInput, setExactSharesInput] = useState<string>('');
  const [twapSlices, setTwapSlices] = useState<number>(4);
  const [trailingCallbackInput, setTrailingCallbackInput] = useState<string>('2.5');
  const [orderFlashSeq, setOrderFlashSeq] = useState<number>(0);
  const [leverage, setLeverage] = useState<number>(2);
  const [limitPriceInput, setLimitPriceInput] = useState<string>('');
  const [slPriceInput, setSlPriceInput] = useState<string>('');
  const [tpPriceInput, setTpPriceInput] = useState<string>('');
  const [orderBusy, setOrderBusy] = useState(false);

  // Sync external symbol jump (e.g., from Finviz Heatmap)
  useEffect(() => {
    if (!initialSymbol) return;
    const raf = requestAnimationFrame(() => {
      setSelectedSymbolByMarket((prev) => ({
        ...prev,
        [activeMarketTab]: initialSymbol,
      }));
    });
    return () => cancelAnimationFrame(raf);
  }, [initialSymbol, activeMarketTab]);

  // Pro Keyboard Hotkeys: F = Focus K-line, B = Buy/Long, S = Sell/Short, Esc = Reset
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'f') {
        e.preventDefault();
        setFocusChart((v) => !v);
      } else if (key === 'b') {
        if (isA) setASide('BUY');
        else setGSide('LONG');
      } else if (key === 's') {
        if (isA) setASide('SELL');
        else setGSide('SHORT');
      } else if (key === 'escape') {
        setFocusChart(false);
        setLimitPriceInput('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isA]);
  const [editRiskTarget, setEditRiskTarget] = useState<{
    symbol: string;
    name: string;
    sl: string;
    tp: string;
    trail: string;
  } | null>(null);

  const chartOverlays = useMemo(() => {
    const pLim = orderType === 'LIMIT' ? Number(limitPriceInput) : 0;
    const pSl = Number(slPriceInput);
    const pTp = Number(tpPriceInput);
    const base = activePositionA
      ? {
          entryPrice: activePositionA.avgCost,
          stopLossPrice:
            activePositionA.stopLossPrice ??
            Number((activePositionA.avgCost * (1 - activePositionA.stopLossPct / 100)).toFixed(3)),
          takeProfitPrice: activePositionA.takeProfitPrice ?? null,
        }
      : activePositionGlobal
        ? {
            entryPrice: activePositionGlobal.avgEntryPrice,
            stopLossPrice: activePositionGlobal.stopLossPrice ?? null,
            takeProfitPrice: activePositionGlobal.takeProfitPrice ?? null,
            liquidationPrice: activePositionGlobal.liquidationPrice || null,
          }
        : {};
    return {
      ...base,
      previewLimitPrice: Number.isFinite(pLim) && pLim > 0 ? pLim : null,
      previewStopLossPrice: Number.isFinite(pSl) && pSl > 0 ? pSl : null,
      previewTakeProfitPrice: Number.isFinite(pTp) && pTp > 0 ? pTp : null,
    };
  }, [activePositionA, activePositionGlobal, orderType, limitPriceInput, slPriceInput, tpPriceInput]);

  // Signal Inspector: use server alphaReport for global, or compute real single-asset factor vector for A-share
  const activeAlphaReport: InstitutionalAlphaReport | null = useMemo(() => {
    if (activeTicker?.alphaReport) return activeTicker.alphaReport;
    if (!activeTicker || klineState.bars.length < 15) return null;
    const stockInfo = quantPool?.stocks.find((s) => s.tsCode === activeTicker.symbol);
    const map = evaluateCrossSectionalAlpha({
      items: [
        {
          symbol: activeTicker.symbol,
          closes: klineState.bars.map((b) => b.close),
          volumes: klineState.bars.map((b) => b.volume ?? 0),
          changePct: activeTicker.changePct,
          sector: stockInfo?.sector ?? activeTicker.subLabel,
          peTtm: stockInfo?.peTtm ?? null,
          pb: stockInfo?.pb ?? null,
          roePct: stockInfo?.roePct ?? null,
          feeBps: 10,
          carryBps: 0,
        },
      ],
    });
    return map.get(activeTicker.symbol) ?? null;
  }, [activeTicker, klineState.bars, quantPool]);

  // Toast Notification
  const [toast, setToast] = useState<{ id: number; ok: boolean; text: string } | null>(null);
  const toastSeqRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushToast = useCallback((ok: boolean, text: string) => {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, ok, text });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  // Modals State
  const [showOverview, setShowOverview] = useState(false);
  const [capitalModal, setCapitalModal] = useState<'deposit' | 'withdraw' | 'reset' | null>(null);
  const [capitalWan, setCapitalWan] = useState('100');
  const [capitalCurrency, setCapitalCurrency] = useState<'CNY' | 'USD' | 'USDT'>('CNY');
  const [resetAck, setResetAck] = useState(false);
  const [flattenConfirm, setFlattenConfirm] = useState(false);

  // Bottom OMS Blotter Tabs
  const [blotterTab, setBlotterTab] = useState<'positions' | 'orders' | 'fills' | 'logs'>('positions');
  const [posOwnerFilter, setPosOwnerFilter] = useState<'ALL' | 'MANUAL' | 'AI'>('ALL');
  const [logSubTab, setLogSubTab] = useState<'logs' | 'postmortems'>('logs');

  // Combined 7-Market Stats
  const poolsReady = Boolean(summary && globalSummaries);
  const combinedTotalRmb =
    (summary?.totalAssets ?? 1_000_000) +
    GLOBAL_MARKET_IDS.reduce((s, m) => s + (globalSummaries?.[m]?.totalEquityRmb ?? 1_000_000), 0);
  const combinedInitialRmb =
    (summary?.initialCapital ?? 1_000_000) +
    GLOBAL_MARKET_IDS.reduce((s, m) => s + (globalSummaries?.[m]?.initialCapitalRmb ?? 1_000_000), 0);
  const combinedPnlRmb = combinedTotalRmb - combinedInitialRmb;
  const combinedReturnPct = combinedInitialRmb > 0 ? (combinedPnlRmb / combinedInitialRmb) * 100 : 0;

  // Submit Order Handler
  const handlePlaceOrder = async () => {
    if (!activeTicker || orderBusy) return;
    setOrderBusy(true);
    try {
      const limitPx = Number(limitPriceInput);
      const slPx = Number(slPriceInput);
      const tpPx = Number(tpPriceInput);

      if (isA) {
        const cash = summary?.cash ?? 0;
        const hasInputText = exactSharesInput.trim() !== '';
        const explicitShares = Number(exactSharesInput);
        if (hasInputText && (!Number.isFinite(explicitShares) || explicitShares < 100)) {
          pushToast(false, 'A 股精确委托数量需 ≥ 100 股（留空则按上方比例下单）');
          setOrderBusy(false);
          return;
        }
        const hasExplicit = hasInputText && Number.isFinite(explicitShares) && explicitShares >= 100;
        const budgetYuan = hasExplicit ? undefined : (cash * allocPct) / 100;
        const sellable = activePositionA
          ? getSellableShares(activePositionA, summary?.todayDate ?? '')
          : 0;
        const sellShares = hasExplicit
          ? explicitShares
          : allocPct >= 99
            ? sellable
            : Math.max(100, Math.floor((sellable * allocPct) / 100 / 100) * 100);

        const clientOrderId = `cli-A-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'PLACE_ORDER',
            clientOrderId,
            tsCode: activeTicker.symbol,
            side: aSide,
            orderType,
            twapSlices,
            trailingCallbackPct:
              orderType === 'TRAILING_STOP' ? Number(trailingCallbackInput) || 2.5 : undefined,
            budgetYuan: aSide === 'BUY' ? budgetYuan : undefined,
            shares: aSide === 'SELL' || hasExplicit ? sellShares : undefined,
            limitPrice: orderType === 'LIMIT' ? limitPx : undefined,
            stopLossPrice: Number.isFinite(slPx) && slPx > 0 ? slPx : undefined,
            takeProfitPrice: Number.isFinite(tpPx) && tpPx > 0 ? tpPx : undefined,
            sector: activeTicker.subLabel,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '委托提交失败');
        pushToast(
          true,
          json.queued
            ? orderType === 'TWAP'
              ? `TWAP 拆单已启动（首片已成交，共 ${twapSlices} 片）：${activeTicker.name}`
              : `限价单已挂入 OMS 队列：${activeTicker.name} @ ¥${limitPx}`
            : `成交执行：${aSide === 'BUY' ? '买入' : '卖出'} ${activeTicker.name}`
        );
        setOrderFlashSeq((n) => n + 1);
        await onRefresh();
      } else {
        const cashRmb = activeGlobalSummary?.cashRmb ?? 0;
        const hasInputText = exactSharesInput.trim() !== '';
        const explicitMargin = Number(exactSharesInput);
        if (hasInputText && (!Number.isFinite(explicitMargin) || explicitMargin < 15000)) {
          pushToast(false, '海外保证金金额需 ≥ ¥15,000（留空则按上方比例下单）');
          setOrderBusy(false);
          return;
        }
        const hasExplicitMargin = hasInputText && Number.isFinite(explicitMargin) && explicitMargin >= 15000;
        const heldSide = activePositionGlobal?.side;
        const isClosingOpp =
          heldSide && ((heldSide === 'LONG' && gSide === 'SHORT') || (heldSide === 'SHORT' && gSide === 'LONG'));
        const side = isClosingOpp
          ? heldSide === 'LONG'
            ? 'SELL_LONG'
            : 'COVER_SHORT'
          : gSide === 'LONG'
            ? 'BUY_LONG'
            : 'SHORT_OPEN';

        const clientOrderId = `cli-${activeMarketTab}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'PLACE_ORDER',
            clientOrderId,
            market: activeMarketTab,
            symbol: activeTicker.symbol,
            side,
            orderType,
            twapSlices,
            trailingCallbackPct:
              orderType === 'TRAILING_STOP' ? Number(trailingCallbackInput) || 2.5 : undefined,
            leverage,
            marginBudgetRmb: !isClosingOpp
              ? hasExplicitMargin
                ? explicitMargin
                : (cashRmb * allocPct) / 100
              : undefined,
            closeFraction: isClosingOpp ? allocPct / 100 : undefined,
            limitPrice: orderType === 'LIMIT' ? limitPx : undefined,
            stopLossPrice: Number.isFinite(slPx) && slPx > 0 ? slPx : undefined,
            takeProfitPrice: Number.isFinite(tpPx) && tpPx > 0 ? tpPx : undefined,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '海外委托提交失败');
        pushToast(
          true,
          json.queued
            ? orderType === 'TWAP'
              ? `TWAP 拆单已启动（共 ${twapSlices} 片）：${activeTicker.symbol}`
              : `限价单已挂入 OMS：${activeTicker.symbol} @ ${limitPx}`
            : `成交执行：${side} ${activeTicker.symbol}`
        );
        setOrderFlashSeq((n) => n + 1);
        await onRefreshGlobal(false);
      }
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '下单失败');
    } finally {
      setOrderBusy(false);
    }
  };

  const handleModifyRiskSave = async () => {
    if (!editRiskTarget || orderBusy) return;
    setOrderBusy(true);
    try {
      const sl = Number(editRiskTarget.sl);
      const tp = Number(editRiskTarget.tp);
      const trail = Number(editRiskTarget.trail);
      if (isA) {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'MODIFY_POSITION_RISK',
            tsCode: editRiskTarget.symbol,
            stopLossPrice: Number.isFinite(sl) && sl > 0 ? sl : undefined,
            takeProfitPrice: Number.isFinite(tp) && tp > 0 ? tp : undefined,
            trailingCallbackPct: Number.isFinite(trail) && trail > 0 ? trail : undefined,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '修改止盈止损失败');
        await onRefresh();
      } else {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'MODIFY_POSITION_RISK',
            market: activeMarketTab,
            symbol: editRiskTarget.symbol,
            stopLossPrice: Number.isFinite(sl) && sl > 0 ? sl : undefined,
            takeProfitPrice: Number.isFinite(tp) && tp > 0 ? tp : undefined,
            trailingCallbackPct: Number.isFinite(trail) && trail > 0 ? trail : undefined,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '修改止盈止损失败');
        await onRefreshGlobal(false);
      }
      pushToast(true, `已更新 ${editRiskTarget.name} 止盈止损与追踪线`);
      setEditRiskTarget(null);
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '修改失败');
    } finally {
      setOrderBusy(false);
    }
  };

  const handleTogglePositionOwner = async (symbol: string, nextOwner: 'AI' | 'MANUAL') => {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      if (isA) {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'TOGGLE_POSITION_OWNER', tsCode: symbol, owner: nextOwner }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '切换托管状态失败');
        await onRefresh();
      } else {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'TOGGLE_POSITION_OWNER',
            market: activeMarketTab,
            symbol,
            owner: nextOwner,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '切换托管状态失败');
        await onRefreshGlobal(false);
      }
      pushToast(
        true,
        nextOwner === 'MANUAL'
          ? `${symbol} 已锁定为「人工持仓」，AI 不再自动平仓/减仓`
          : `${symbol} 已移交「AI 自动托管」`
      );
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '托管切换异常');
    } finally {
      setOrderBusy(false);
    }
  };

  const handleClosePosition = async (symbol: string, fraction: number) => {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      if (isA) {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'CLOSE_POSITION', tsCode: symbol, fraction }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '平仓失败');
        pushToast(true, `已提交平仓 ${symbol} (${Math.round(fraction * 100)}%)`);
        setOrderFlashSeq((n) => n + 1);
        await onRefresh();
      } else {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'CLOSE_POSITION',
            market: activeMarketTab,
            symbol,
            fraction,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '平仓失败');
        pushToast(true, `已平仓 ${symbol} (${Math.round(fraction * 100)}%)`);
        setOrderFlashSeq((n) => n + 1);
        await onRefreshGlobal(false);
      }
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '平仓异常');
    } finally {
      setOrderBusy(false);
    }
  };

  const handleReverseGlobal = async (symbol: string) => {
    if (isA || orderBusy) return;
    setOrderBusy(true);
    try {
      const res = await fetch('/api/paper/global', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REVERSE_POSITION',
          market: activeMarketTab,
          symbol,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '反手失败');
      pushToast(true, `已完成一键反手：${symbol}`);
      setOrderFlashSeq((n) => n + 1);
      await onRefreshGlobal(false);
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '反手失败');
    } finally {
      setOrderBusy(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      if (isA) {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'CANCEL_ORDER', orderId }),
        });
        if (!res.ok) throw new Error('撤单失败');
        await onRefresh();
      } else {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'CANCEL_ORDER',
            market: activeMarketTab,
            orderId,
          }),
        });
        if (!res.ok) throw new Error('撤单失败');
        await onRefreshGlobal(false);
      }
      pushToast(true, '委托单已撤回');
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '撤单失败');
    } finally {
      setOrderBusy(false);
    }
  };

  const handleFlattenAll = async () => {
    if (orderBusy) return;
    setOrderBusy(true);
    setFlattenConfirm(false);
    try {
      if (isA) {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'FLATTEN_ALL' }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '全平失败');
        pushToast(
          true,
          `A股一键全平：平仓 ${json.closedCount ?? 0} 只${json.blockedT1 ? `（${json.blockedT1}只受T+1锁仓）` : ''}`
        );
        setOrderFlashSeq((n) => n + 1);
        await onRefresh();
      } else {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'FLATTEN_ALL', market: activeMarketTab }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '全平失败');
        pushToast(true, `${GLOBAL_MARKET_META[activeMarketTab].shortLabel} 已执行紧急全平与撤单`);
        setOrderFlashSeq((n) => n + 1);
        await onRefreshGlobal(false);
      }
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '一键全平失败');
    } finally {
      setOrderBusy(false);
    }
  };

  const handleCapitalConfirm = async () => {
    const val = Number(capitalWan);
    if (!Number.isFinite(val) || val <= 0) {
      pushToast(false, '请输入有效金额');
      return;
    }
    setOrderBusy(true);
    try {
      if (capitalModal === 'reset') {
        const capRmb = Math.round(val * 10_000);
        const res = isA
          ? await onResetAccount(capRmb)
          : await onResetGlobalAccount(activeMarketTab, capRmb);
        if (!res.ok) throw new Error(res.error || '重置失败');
        pushToast(true, `账户本金已重置为 ¥${val} 万`);
      } else if (capitalModal === 'deposit' || capitalModal === 'withdraw') {
        if (isA && onAdjustPaperCapital) {
          const res = await onAdjustPaperCapital(capitalModal, Math.round(val * 10_000));
          if (!res.ok) throw new Error(res.error || '资金调整失败');
        } else if (!isA && onAdjustGlobalCapital) {
          const rawAmount = Math.round(val * 10_000);
          const rate =
            capitalCurrency === 'USDT'
              ? globalFeeds?.fx.USDT_CNY ?? 7.2
              : capitalCurrency === 'USD'
                ? globalFeeds?.fx.USD_CNY ?? 7.2
                : 1;
          const res = await onAdjustGlobalCapital(capitalModal, activeMarketTab, {
            currency: capitalCurrency,
            rawAmount,
            amountRmb: Math.round(rawAmount * rate),
          });
          if (!res.ok) throw new Error(res.error || '资金调整失败');
        }
        pushToast(true, capitalModal === 'deposit' ? '追加入金成功' : '减资出金成功');
      }
      setCapitalModal(null);
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '操作失败');
    } finally {
      setOrderBusy(false);
    }
  };

  // Current Market Metrics
  const curEquity = isA ? summary?.totalAssets ?? 1_000_000 : activeGlobalSummary?.totalEquityRmb ?? 1_000_000;
  const curCash = isA ? summary?.cash ?? 1_000_000 : activeGlobalSummary?.cashRmb ?? 1_000_000;
  const curPnl = isA ? summary?.totalPnl ?? 0 : activeGlobalSummary?.totalPnlRmb ?? 0;
  const curRetPct = isA ? summary?.totalReturnPct ?? 0 : activeGlobalSummary?.totalReturnPct ?? 0;
  const curWinRate = isA ? summary?.winRatePct : activeGlobalSummary?.winRatePct;
  const curKillSwitch = isA
    ? summary?.riskControls?.killSwitchActive
    : activeGlobalSummary?.riskControls?.killSwitchActive;

  const workingOrders = isA ? summary?.pendingOrders ?? [] : activeGlobalSummary?.pendingOrders ?? [];
  const aPositions = summary?.positions ?? [];
  const gPositions = activeGlobalSummary?.positions ?? [];
  const posCount = isA ? aPositions.length : gPositions.length;

  const maxLevForMarket = isA ? 1 : GLOBAL_MARKET_META[activeMarketTab].maxLeverage;
  const estOrderRmb = isA
    ? (curCash * allocPct) / 100
    : (curCash * allocPct) / 100;
  const estLiqPx =
    !isA && activeTicker && activeTicker.price > 0 && leverage > 1
      ? gSide === 'LONG'
        ? activeTicker.price * (1 - 1 / leverage + 0.08)
        : activeTicker.price * (1 + 1 / leverage - 0.08)
      : null;

  return (
    <section className="vfx-panel-enter space-y-2.5 text-[13px] tabular-nums">
      {/* Top Bar: Unified 7-Pool Control & Telemetry */}
      <div className="hud-frame flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h2 className="text-sm font-bold tracking-tight text-white">
              华尔街 7 市场统一量化交易台
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setShowOverview(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0b1019] px-2.5 py-1 font-mono text-xs text-slate-200 transition hover:border-sky-400/50 hover:text-white"
          >
            <Award className="h-3.5 w-3.5 text-amber-300" />
            <span>7池联合净值</span>
            <strong className="text-white">{poolsReady ? fmtRmb(combinedTotalRmb) : '--'}</strong>
            {poolsReady && (
              <span className={combinedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'}>
                {combinedReturnPct >= 0 ? '+' : ''}
                {combinedReturnPct.toFixed(2)}%
              </span>
            )}
          </button>

          {curKillSwitch && (
            <span className="inline-flex items-center gap-1 rounded border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-200">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>回撤熔断中（请至策略矩阵解除）</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs ${
              activeAutoEnabled
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-slate-700 bg-[#0c111a] text-slate-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                !activeAutoEnabled
                  ? 'bg-slate-400'
                  : autopilotBusy || globalAutopilotBusy
                    ? 'animate-ping bg-sky-400'
                    : 'bg-emerald-400'
              }`}
            />
            <span className="font-sans">
              {!activeAutoEnabled
                ? 'AI 已暂停'
                : !activeSessionOpen
                  ? '休市待机'
                  : autopilotBusy || globalAutopilotBusy
                    ? '引擎扫描中'
                    : countdownSec >= 60
                      ? `AI托管 · ${Math.floor(countdownSec / 60)}m${String(countdownSec % 60).padStart(2, '0')}s`
                      : `AI托管 · ${String(Math.max(1, countdownSec)).padStart(2, '0')}s`}
            </span>
          </span>

          {onAutoIntervalChange && (
            <div
              className="inline-flex items-center rounded-lg border border-white/[0.1] bg-[#0b0f17] p-0.5 font-mono text-[11px]"
              title="AI 自动巡检与风控心跳周期：30s 敏锐(加密/期货) · 60s 标准(推荐) · 3m 稳健(A股波段)"
            >
              {(
                [
                  { sec: 30, label: '30s' },
                  { sec: 60, label: '60s' },
                  { sec: 180, label: '3m' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.sec}
                  type="button"
                  onClick={() => onAutoIntervalChange(opt.sec)}
                  className={`cursor-pointer rounded px-1.5 py-0.5 font-semibold transition ${
                    autoIntervalSec === opt.sec
                      ? 'bg-sky-500/25 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              isA
                ? onToggleAutopilot(!activeAutoEnabled)
                : onToggleGlobalAutopilot(activeMarketTab, !activeAutoEnabled)
            }
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
              activeAutoEnabled
                ? 'border-amber-400/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
            }`}
          >
            {activeAutoEnabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{activeAutoEnabled ? '暂停当前' : '恢复AI'}</span>
          </button>

          <button
            type="button"
            disabled={autopilotBusy || globalAutopilotBusy}
            onClick={() => (isA ? onRunAutopilotOnce() : onRunGlobalAutopilot(activeMarketTab))}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#141a24] px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-sky-400/50 hover:text-white disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3 text-sky-300" />
            <span>单池推演</span>
          </button>

          <button
            type="button"
            disabled={autopilotBusy || globalAutopilotBusy}
            onClick={async () => {
              await Promise.all([onRunAutopilotOnce(), onRunGlobalAutopilot('ALL')]);
              pushToast(true, '全 7 市场策略周期已完成推演');
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-50"
          >
            <span>全7池联演</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => (isA ? onRefresh() : onRefreshGlobal(true))}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#141a24] px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCapitalWan('100');
              setResetAck(false);
              setCapitalModal('deposit');
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#141a24] px-2.5 py-1 text-xs font-semibold text-amber-200 transition hover:border-amber-400/50"
          >
            <Wallet className="h-3 w-3 text-amber-300" />
            <span>资金管理</span>
          </button>

          <button
            type="button"
            onClick={() => setFlattenConfirm(true)}
            disabled={posCount === 0 && workingOrders.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1 text-xs font-semibold text-red-200 transition hover:bg-red-500/20 disabled:opacity-40"
          >
            <AlertTriangle className="h-3 w-3" />
            <span>一键全平</span>
          </button>
        </div>
      </div>

      {/* 7-Market Strip */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
        {ALL_MARKET_TABS.map((tab) => {
          const tabIsA = tab === 'A';
          const selected = activeMarketTab === tab;
          const label = tabIsA ? 'A股 现货' : GLOBAL_MARKET_META[tab].shortLabel;
          const eq = tabIsA
            ? summary?.totalAssets ?? 1_000_000
            : globalSummaries?.[tab]?.totalEquityRmb ?? 1_000_000;
          const ret = tabIsA
            ? summary?.totalReturnPct ?? 0
            : globalSummaries?.[tab]?.totalReturnPct ?? 0;
          const pCount = tabIsA
            ? summary?.positions.length ?? 0
            : globalSummaries?.[tab]?.positions.length ?? 0;
          const openNow = tabIsA
            ? inTradingSession
            : Boolean(globalFeeds?.drivers[tab]?.sessionOpen);

          return (
            <button
              key={tab}
              type="button"
              onClick={() => onMarketTabChange(tab)}
              className={`flex flex-col justify-between rounded-xl border px-2.5 py-2 text-left transition ${
                selected
                  ? 'border-sky-400/70 bg-sky-500/12 shadow-[inset_0_1px_0_rgba(56,189,248,0.25)]'
                  : 'border-white/[0.08] bg-[#0e131c] hover:border-white/20 hover:bg-[#131926]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-white">{label}</span>
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    openNow ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${openNow ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                  {openNow ? '交易中' : '休市'}
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-1 font-mono">
                <span className="text-sm font-bold text-white">{fmtRmb(eq)}</span>
                <span className={`text-xs font-bold ${ret >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                  {ret >= 0 ? '+' : ''}
                  {ret.toFixed(2)}%
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between font-mono text-[11px] text-slate-400">
                <span>{tabIsA ? 'T+1 现货' : `最高${GLOBAL_MARKET_META[tab].maxLeverage}x`}</span>
                <span className={pCount > 0 ? 'text-sky-300' : 'text-slate-500'}>
                  {pCount > 0 ? `${pCount} 持仓` : '空仓'}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Active Account Telemetry Strip */}
      <div className="vfx-kpi-vault has-spotlight grid grid-cols-2 divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">
            {isA ? 'A股账户总资产' : `${GLOBAL_MARKET_META[activeMarketTab].label}总权益`}
          </div>
          <div className="mt-0.5 text-xl font-bold text-white">
            <LiveFlashNumber value={curEquity} format={fmtRmb} />
          </div>
        </div>
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">累计净盈亏 / 收益率</div>
          <div className={`mt-0.5 text-xl font-bold ${curPnl >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            <LiveFlashNumber value={curPnl} format={fmtSignedRmb} />{' '}
            <span className="font-mono text-xs">({curRetPct >= 0 ? '+' : ''}{curRetPct.toFixed(2)}%)</span>
          </div>
        </div>
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">可用现金 / 保证金余额</div>
          <div className="mt-0.5 text-xl font-bold text-amber-300">
            <LiveFlashNumber value={curCash} format={fmtRmb} />
          </div>
        </div>
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">持仓数 / 历史胜率</div>
          <div className="mt-0.5 font-mono text-xl font-bold text-slate-100">
            {posCount} 标{' '}
            <span className="text-xs font-normal text-slate-300">
              · 胜率 {curWinRate !== null && curWinRate !== undefined ? `${curWinRate}%` : '--'}
            </span>
          </div>
        </div>
      </div>

      {/* Main 4-Panel Pro Trading Terminal: Scanner (2) | Chart + Signal (5 or 7 in Focus) | Orderbook & 做T (2) | Order Ticket (3) */}
      <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-12">
        {/* LEFT: Scanner & Watchlist (collapsible via Focus Mode / F hotkey) */}
        {!focusChart && (
          <div className="hud-frame flex h-[480px] flex-col rounded-xl border p-2.5 xl:col-span-2 xl:h-[600px]">
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <span className="text-xs font-bold text-white">
              扫盘标的池 ({filteredScannerRows.length})
            </span>
            <div className="flex rounded-lg border border-white/[0.08] bg-[#090d14] p-0.5 text-[11px]">
              {(
                [
                  { id: 'ALL', label: '全部' },
                  { id: 'ACTIONABLE', label: '信号' },
                  { id: 'HELD', label: '持仓' },
                  { id: 'HOT', label: isA ? '放量' : '热点' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setScanFilter(f.id)}
                  className={`rounded px-1.5 py-0.5 font-medium transition ${
                    scanFilter === f.id
                      ? 'bg-sky-500/25 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative mb-2 shrink-0">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={scanQuery}
              onChange={(e) => setScanQuery(e.target.value)}
              placeholder="输入代码、名称或板块..."
              className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
            {filteredScannerRows.slice(0, 80).map((row) => {
              const selected = row.symbol === activeSymbol;
              const isPinned = pinnedSymbols.includes(row.symbol);
              return (
                <div
                  key={row.symbol}
                  onClick={() =>
                    setSelectedSymbolByMarket((prev) => ({
                      ...prev,
                      [activeMarketTab]: row.symbol,
                    }))
                  }
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedSymbolByMarket((prev) => ({
                        ...prev,
                        [activeMarketTab]: row.symbol,
                      }));
                    }
                  }}
                  className={`w-full cursor-pointer rounded-lg border px-2 py-1.5 text-left transition ${
                    selected
                      ? 'border-sky-400/60 bg-sky-500/15'
                      : isPinned
                        ? 'border-amber-400/30 bg-amber-500/[0.06] hover:border-amber-400/50'
                        : 'border-white/[0.05] bg-[#0b0f17] hover:border-white/15 hover:bg-[#111724]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex min-w-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePinSymbol(row.symbol);
                        }}
                        title={isPinned ? '取消星标置顶' : '星标锁定在顶部（刷新不跳位）'}
                        className="shrink-0 cursor-pointer p-0.5 text-slate-500 hover:text-amber-300"
                      >
                        <Star
                          className={`h-3 w-3 ${
                            isPinned ? 'fill-amber-400 text-amber-400' : ''
                          }`}
                        />
                      </button>
                      <span
                        className={`shrink-0 rounded px-1 py-0.5 font-mono text-[10px] font-bold ${
                          row.sideBias === 'LONG'
                            ? 'bg-sky-500/20 text-sky-200'
                            : row.sideBias === 'SHORT'
                              ? 'bg-purple-500/20 text-purple-200'
                              : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {row.score}
                      </span>
                      <span className="truncate font-semibold text-white">{row.name}</span>
                      {row.isHeld && (
                        <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[10px] font-semibold text-amber-300">
                          持
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-xs font-bold text-white">
                      {fmtSmartPx(row.price, row.decimals)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="truncate text-slate-400">
                      {row.symbol}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {row.sparkline && row.sparkline.length >= 4 && (
                        <MiniSparkline
                          values={row.sparkline}
                          positive={row.changePct >= 0}
                          width={38}
                          height={14}
                        />
                      )}
                      <span
                        className={`font-mono font-semibold ${
                          row.changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {formatArrowPct(row.changePct, 2)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
            {filteredScannerRows.length === 0 && (
              <div className="py-12 text-center text-xs text-slate-400">
                暂无匹配标的，请调整筛选条件或点击右上角刷新
              </div>
            )}
          </div>
        </div>
        )}

        {/* CENTER: Interactive TradingView Chart + Tiger-Style F10 Strip + Signal Inspector */}
        <div
          className={`hud-frame flex h-[560px] flex-col rounded-xl border p-3 xl:h-[600px] ${
            focusChart ? 'xl:col-span-7' : 'xl:col-span-5'
          }`}
        >
          <div className="mb-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-base font-bold text-white">
                    {activeTicker?.name ?? '未选择标的'}
                  </span>
                  <span className="font-mono text-xs text-slate-400">
                    {activeTicker?.symbol ?? '--'}
                  </span>
                  {activeTicker?.isHot && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      <Flame className="h-3 w-3" />
                      异动
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                  <span>{activeTicker?.subLabel ?? '--'}</span>
                  {typeof activeTicker?.rsi14 === 'number' && (
                    <span className="font-mono">RSI14 {activeTicker.rsi14.toFixed(1)}</span>
                  )}
                  {typeof activeTicker?.atr14Pct === 'number' && (
                    <span className="font-mono">ATR {activeTicker.atr14Pct.toFixed(2)}%</span>
                  )}
                  {typeof activeTicker?.fundingRatePct === 'number' && (
                    <span className="font-mono">
                      费率 {activeTicker.fundingRatePct >= 0 ? '+' : ''}
                      {activeTicker.fundingRatePct.toFixed(4)}%
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div
                className={`rounded-lg px-2 py-0.5 text-right font-mono transition ${
                  pricePulse === 'up'
                    ? 'vfx-tick-up'
                    : pricePulse === 'down'
                      ? 'vfx-tick-down'
                      : ''
                }`}
              >
                <div className="text-lg font-bold text-white">
                  {activeTicker ? (
                    <LiveFlashNumber
                      value={activeTicker.price}
                      format={(n) => fmtSmartPx(n, activeTicker.decimals)}
                    />
                  ) : (
                    '--'
                  )}
                </div>
                <div
                  className={`text-xs font-semibold ${
                    (activeTicker?.changePct ?? 0) >= 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {activeTicker ? formatArrowPct(activeTicker.changePct, 2) : '--'}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setFocusChart((v) => !v)}
                title="切换 K 线专注大视野模式（快捷键 F）"
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                  focusChart
                    ? 'border-sky-400/60 bg-sky-500/20 text-white'
                    : 'border-white/[0.12] bg-[#131924] text-slate-300 hover:border-sky-400/50 hover:text-white'
                }`}
              >
                {focusChart ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{focusChart ? '恢复池' : '大视野'}</span>
                <kbd className="rounded bg-white/[0.08] px-1 font-mono text-[10px] text-slate-300">F</kbd>
              </button>

              {isA && activeTicker && (
                <button
                  type="button"
                  onClick={() =>
                    activeTicker.isAssetEtf && onOpenEtfDrawer
                      ? onOpenEtfDrawer(activeTicker.symbol)
                      : onOpenDeepStock(activeTicker.symbol)
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/[0.12] bg-[#131924] px-2.5 py-1.5 text-xs font-medium text-sky-200 transition hover:border-sky-400/50"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>筹码研报</span>
                </button>
              )}
            </div>
          </div>

          {/* Tiger-Style Compact F10 Valuation & Flow Telemetry Strip */}
          {(() => {
            const st = isA ? quantPool?.stocks.find((s) => s.tsCode === activeTicker?.symbol) : null;
            if (!st) return null;
            return (
              <div className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-white/[0.06] bg-[#0a0e16] px-2.5 py-1 font-mono text-[11px] text-slate-300">
                <span>
                  <span className="font-sans text-slate-500">PE </span>
                  <strong className="text-white">{st.peTtm != null ? st.peTtm.toFixed(1) : '--'}</strong>
                </span>
                <span>
                  <span className="font-sans text-slate-500">PB </span>
                  <strong className="text-white">{st.pb != null ? st.pb.toFixed(2) : '--'}</strong>
                </span>
                <span>
                  <span className="font-sans text-slate-500">ROE </span>
                  <strong className={(st.roePct ?? 0) >= 12 ? 'text-amber-300' : 'text-white'}>
                    {st.roePct != null ? `${st.roePct.toFixed(1)}%` : '--'}
                  </strong>
                </span>
                <span>
                  <span className="font-sans text-slate-500">流值 </span>
                  <strong className="text-slate-100">{st.circMvYi ? `${st.circMvYi.toFixed(0)}亿` : '--'}</strong>
                </span>
                <span>
                  <span className="font-sans text-slate-500">主力净 </span>
                  <strong className={st.mainNetYi >= 0 ? 'text-red-400' : 'text-emerald-400'}>
                    {st.mainNetYi >= 0 ? '+' : ''}
                    {st.mainNetYi.toFixed(2)}亿
                  </strong>
                </span>
                <span>
                  <span className="font-sans text-slate-500">换手 </span>
                  <strong className="text-sky-200">{st.turnoverRate ? `${st.turnoverRate.toFixed(1)}%` : '--'}</strong>
                </span>
                <span className="ml-auto hidden font-sans text-[10px] text-slate-500 lg:inline">
                  热键: F大视野 · B买 · S卖
                </span>
              </div>
            );
          })()}

          <div className="min-h-0 flex-1">
            <QuantChartCanvas
              symbol={activeTicker ? `${activeTicker.name} (${activeTicker.symbol})` : '--'}
              bars={klineState.bars}
              markers={chartMarkers}
              overlays={chartOverlays}
              decimals={activeTicker?.decimals ?? 2}
              height={focusChart ? 378 : 348}
              loading={klineState.loading}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              showIndicatorBar
            />
          </div>

          {/* Institutional Signal Inspector (10-Factor Z-Score + Rank ICIR + Pre-Trade TCA) */}
          <div className="mt-2 shrink-0 rounded-lg border border-white/[0.07] bg-[#0b0f17] px-2.5 py-2 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-3.5 w-3.5 text-sky-400" />
                <span className="font-bold text-slate-200">信号透视</span>
                {activeAlphaReport ? (
                  <>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono font-bold ${
                        activeAlphaReport.compositeZ >= 0.35
                          ? 'bg-sky-500/20 text-sky-200'
                          : activeAlphaReport.compositeZ <= -0.35
                            ? 'bg-purple-500/20 text-purple-200'
                            : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      综合Z {activeAlphaReport.compositeZ >= 0 ? '+' : ''}
                      {activeAlphaReport.compositeZ.toFixed(2)}σ
                    </span>
                    <span className="font-mono text-slate-300">
                      预期Alpha <strong className="text-white">{activeAlphaReport.expectedAlphaBps}bps</strong>
                      {' / '}成本 {activeAlphaReport.estimatedCostBps}bps
                      {' → '}
                      <strong className={activeAlphaReport.passesTCA ? 'text-emerald-300' : 'text-amber-300'}>
                        净{activeAlphaReport.netAlphaBps}bps ({activeAlphaReport.passesTCA ? 'TCA通过' : 'Edge偏薄'})
                      </strong>
                    </span>
                  </>
                ) : (
                  <span className="text-slate-400">
                    {isA
                      ? preOpenPlan
                        ? `体制「${preOpenPlan.regimeLabel}」· 上限 ${preOpenPlan.targetExposurePct}%`
                        : activeTicker?.signalNote ?? 'A股量化待命中'
                      : globalFeeds?.drivers[activeMarketTab]?.macroLine ?? '全球量化监测中'}
                  </span>
                )}
              </div>
              {activeAlphaReport && (
                <div className="flex items-center gap-2 font-mono text-slate-400">
                  {activeAlphaReport.sectorNeutralized && (
                    <span className="rounded border border-sky-400/30 bg-sky-500/10 px-1.5 py-0.5 font-sans text-[10px] text-sky-200">
                      行业中性化
                    </span>
                  )}
                  <span>风险平价 {activeAlphaReport.riskParityScale}x</span>
                </div>
              )}
            </div>

            {activeAlphaReport && (
              <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                {activeAlphaReport.factors.slice(0, 5).map((f) => (
                  <div
                    key={f.key}
                    className="flex items-center justify-between rounded border border-white/[0.05] bg-[#090d14] px-1.5 py-0.5 font-mono"
                  >
                    <span className="truncate font-sans text-[10px] text-slate-400">{f.label}</span>
                    <span
                      className={`font-bold ${
                        f.zScore >= 0.2
                          ? 'text-red-300'
                          : f.zScore <= -0.2
                            ? 'text-emerald-300'
                            : 'text-slate-300'
                      }`}
                    >
                      {f.zScore >= 0 ? '+' : ''}
                      {f.zScore.toFixed(1)}σ
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* CENTER-RIGHT: Live 5-Level Orderbook / Price Ladder + Intraday T+0 (做T) Quick Panel */}
        <div className="h-[560px] xl:col-span-2 xl:h-[600px]">
          <OrderbookLadderPanel
            market={activeMarketTab}
            symbol={activeTicker?.symbol ?? ''}
            lastPrice={activeTicker?.price ?? 0}
            changePct={activeTicker?.changePct ?? 0}
            decimals={activeTicker?.decimals ?? 2}
            atrPct={activeTicker?.atr14Pct}
            entryPrice={
              activePositionA?.avgCost ?? activePositionGlobal?.avgEntryPrice ?? null
            }
            canSellForT={Boolean(activePositionA || activePositionGlobal)}
            onPickLimitPrice={(px, sideHint) => {
              setOrderType('LIMIT');
              setLimitPriceInput(String(px));
              if (isA) {
                setASide(sideHint === 'SELL' ? 'SELL' : 'BUY');
              } else {
                setGSide(sideHint === 'SELL' ? 'SHORT' : 'LONG');
              }
              pushToast(true, `已填入限价档位 ${fmtSmartPx(px, activeTicker?.decimals ?? 2)}，K线预览线已更新`);
            }}
            onQuickSwingT={(mode, px) => {
              setOrderType('LIMIT');
              setLimitPriceInput(String(px));
              setAllocPct(50);
              setExactSharesInput('');
              if (isA) {
                setASide(mode === 'HIGH_SELL' ? 'SELL' : 'BUY');
              } else {
                setGSide(mode === 'HIGH_SELL' ? 'SHORT' : 'LONG');
              }
              pushToast(
                true,
                mode === 'HIGH_SELL'
                  ? `已预设 50% 高抛做T限价 @ ${fmtSmartPx(px, activeTicker?.decimals ?? 2)}（点右侧提交挂单）`
                  : `已预设 50% 低吸做T限价 @ ${fmtSmartPx(px, activeTicker?.decimals ?? 2)}（点右侧提交挂单）`
              );
            }}
          />
        </div>

        {/* RIGHT: Standardized Institutional Order Ticket (Binance Pro + IBKR + QMT) */}
        <div
          key={`ticket-${orderFlashSeq}`}
          className={`hud-frame flex h-[560px] flex-col justify-between rounded-xl border p-3 xl:col-span-3 xl:h-[600px] ${
            orderFlashSeq > 0 ? 'vfx-order-flash' : ''
          }`}
        >
          <div className="space-y-2.5 overflow-y-auto pr-0.5">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-white">机构量化下单台</span>
                <span className="hidden rounded border border-white/[0.08] bg-[#090d14] px-1 py-0.5 font-mono text-[9px] text-slate-400 sm:inline">
                  B/S/F/Esc
                </span>
              </div>
              <span className="font-mono text-[11px] font-semibold text-sky-300">
                {activeTicker?.symbol ?? '--'}
              </span>
            </div>

            {/* Order Type Tabs (5 Institutional Modes) */}
            <div className="grid grid-cols-5 gap-0.5 rounded-lg border border-white/[0.08] bg-[#080b12] p-0.5 text-[11px]">
              {(
                [
                  { id: 'MARKET', label: '市价' },
                  { id: 'LIMIT', label: '限价' },
                  { id: 'BRACKET', label: '止盈损' },
                  { id: 'TRAILING_STOP', label: '追踪' },
                  { id: 'TWAP', label: 'TWAP' },
                ] as const
              ).map((ot) => (
                <button
                  key={ot.id}
                  type="button"
                  onClick={() => setOrderType(ot.id)}
                  className={`rounded-md py-1 font-semibold transition ${
                    orderType === ot.id
                      ? 'bg-sky-500/25 text-white ring-1 ring-sky-400/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {ot.label}
                </button>
              ))}
            </div>

            {/* Direction Toggle (Color Decoupled: Sky=Long, Purple=Short) */}
            {isA ? (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setASide('BUY')}
                  className={`flex items-center justify-center gap-1 rounded-lg border py-2 text-xs font-bold transition ${
                    aSide === 'BUY'
                      ? 'border-sky-400 bg-sky-500/25 text-sky-100'
                      : 'border-white/[0.08] bg-[#0b0f17] text-slate-400 hover:text-white'
                  }`}
                >
                  <TrendingUp className="h-3.5 w-3.5" />
                  <span>买入做多</span>
                </button>
                <button
                  type="button"
                  onClick={() => setASide('SELL')}
                  className={`flex items-center justify-center gap-1 rounded-lg border py-2 text-xs font-bold transition ${
                    aSide === 'SELL'
                      ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                      : 'border-white/[0.08] bg-[#0b0f17] text-slate-400 hover:text-white'
                  }`}
                >
                  <TrendingDown className="h-3.5 w-3.5" />
                  <span>卖出平仓</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setGSide('LONG')}
                  className={`flex items-center justify-center gap-1 rounded-lg border py-2 text-xs font-bold transition ${
                    gSide === 'LONG'
                      ? 'border-sky-400 bg-sky-500/25 text-sky-100'
                      : 'border-white/[0.08] bg-[#0b0f17] text-slate-400 hover:text-white'
                  }`}
                >
                  <TrendingUp className="h-3.5 w-3.5" />
                  <span>做多 · 买涨</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGSide('SHORT')}
                  className={`flex items-center justify-center gap-1 rounded-lg border py-2 text-xs font-bold transition ${
                    gSide === 'SHORT'
                      ? 'border-purple-400 bg-purple-500/25 text-purple-100'
                      : 'border-white/[0.08] bg-[#0b0f17] text-slate-400 hover:text-white'
                  }`}
                >
                  <TrendingDown className="h-3.5 w-3.5" />
                  <span>做空 · 买跌</span>
                </button>
              </div>
            )}

            {/* Limit Price Input */}
            {orderType === 'LIMIT' && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                  <span>委托限价</span>
                  {activeTicker && (
                    <button
                      type="button"
                      onClick={() => setLimitPriceInput(String(activeTicker.price))}
                      className="font-mono text-[11px] text-sky-300 hover:underline"
                    >
                      填现价 {fmtSmartPx(activeTicker.price, activeTicker.decimals)}
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  step="any"
                  value={limitPriceInput}
                  onChange={(e) => setLimitPriceInput(e.target.value)}
                  placeholder={activeTicker ? String(activeTicker.price) : '输入委托价格'}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 py-1.5 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
            )}

            {/* Quick Allocation Presets + Explicit Qty/Margin Input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>{isA && aSide === 'SELL' ? '卖出持仓比例' : '资金分配比例'}</span>
                <span className="font-mono font-bold text-white">{allocPct}%</span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {[10, 25, 50, 75, 100].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      setAllocPct(pct);
                      setExactSharesInput('');
                    }}
                    className={`rounded-md border py-1 font-mono text-xs font-semibold transition ${
                      allocPct === pct && !exactSharesInput
                        ? 'border-sky-400 bg-sky-500/20 text-white'
                        : 'border-white/[0.08] bg-[#090d14] text-slate-300 hover:border-white/20'
                    }`}
                  >
                    {pct === 100 ? '全仓' : `${pct}%`}
                  </button>
                ))}
              </div>
              <input
                type="number"
                value={exactSharesInput}
                onChange={(e) => setExactSharesInput(e.target.value)}
                placeholder={isA ? '可选：精确股数 (100整数倍)' : '可选：精确保证金 (¥, ≥15000)'}
                className="w-full rounded-lg border border-white/[0.09] bg-[#090d14] px-2.5 py-1 font-mono text-[11px] text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            </div>

            {orderType === 'TWAP' && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                  <span>TWAP 自动切片数（每轮巡检执行1片）</span>
                  <span className="font-mono font-bold text-sky-300">{twapSlices} 片</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={8}
                  step={1}
                  value={twapSlices}
                  onChange={(e) => setTwapSlices(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </div>
            )}

            {/* Global Leverage Slider */}
            {!isA && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                  <span>机构安全杠杆</span>
                  <span className="font-mono font-bold text-sky-300">{leverage}x</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={maxLevForMarket}
                  step={0.5}
                  value={leverage}
                  onChange={(e) => setLeverage(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
                <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
                  <span>1x 现货</span>
                  <span>{Math.round(maxLevForMarket / 2)}x</span>
                  <span>{maxLevForMarket}x 上限</span>
                </div>
              </div>
            )}

            {/* Trailing Stop Callback Input */}
            {orderType === 'TRAILING_STOP' && (
              <div className="space-y-1.5 rounded-lg border border-sky-400/25 bg-sky-500/[0.05] p-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-sky-200">追踪止损回撤幅度 (%)</span>
                  <div className="flex items-center gap-1">
                    {[1.5, 2.5, 4.0].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setTrailingCallbackInput(String(v))}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                          Number(trailingCallbackInput) === v
                            ? 'bg-sky-500/30 text-white'
                            : 'bg-[#090d14] text-slate-400 hover:text-white'
                        }`}
                      >
                        {v}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  step="0.1"
                  min="0.5"
                  max="20"
                  value={trailingCallbackInput}
                  onChange={(e) => setTrailingCallbackInput(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 py-1 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                />
                <p className="text-[10px] leading-snug text-slate-400">
                  价格创高/创低后自动上移止损线，回撤达设定百分比即市价锁利平仓。
                </p>
              </div>
            )}

            {/* Bracket SL / TP Inputs + One-Click ATR Auto-Fill + Live R:R Bar */}
            {(orderType === 'BRACKET' || orderType === 'LIMIT' || orderType === 'TRAILING_STOP') && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-300">止损 / 止盈保护线</span>
                  {activeTicker && activeTicker.price > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const sideDir = isA ? 'LONG' : gSide;
                        const lvl = computeAdaptiveExitLevels({
                          entryPrice:
                            orderType === 'LIMIT' && Number(limitPriceInput) > 0
                              ? Number(limitPriceInput)
                              : activeTicker.price,
                          side: sideDir,
                          atr14Pct: activeTicker.atr14Pct ?? 2.4,
                          leverage: isA ? 1 : leverage,
                        });
                        setSlPriceInput(String(lvl.stopLossPrice));
                        setTpPriceInput(String(lvl.takeProfitPrice));
                        setTrailingCallbackInput(String(lvl.trailingCallbackSpotPct));
                        pushToast(
                          true,
                          `已按 2.0×ATR 自动填入 SL ${lvl.stopLossPrice} / TP ${lvl.takeProfitPrice} (R:R 2.2:1)`
                        );
                      }}
                      className="rounded border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-200 transition hover:bg-sky-500/25"
                    >
                      ATR 智能填价
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="mb-0.5 block text-[10px] text-amber-300">止损价 (SL)</label>
                    <input
                      type="number"
                      step="any"
                      value={slPriceInput}
                      onChange={(e) => setSlPriceInput(e.target.value)}
                      placeholder="可选"
                      className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2 py-1 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-0.5 block text-[10px] text-red-300">止盈价 (TP)</label>
                    <input
                      type="number"
                      step="any"
                      value={tpPriceInput}
                      onChange={(e) => setTpPriceInput(e.target.value)}
                      placeholder="可选"
                      className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2 py-1 font-mono text-xs text-white focus:border-red-400 focus:outline-none"
                    />
                  </div>
                </div>
                {(() => {
                  const refPx =
                    orderType === 'LIMIT' && Number(limitPriceInput) > 0
                      ? Number(limitPriceInput)
                      : activeTicker?.price ?? 0;
                  const slN = Number(slPriceInput);
                  const tpN = Number(tpPriceInput);
                  if (refPx <= 0 || !Number.isFinite(slN) || slN <= 0 || !Number.isFinite(tpN) || tpN <= 0) {
                    return null;
                  }
                  const riskPct = Math.abs(((refPx - slN) / refPx) * 100);
                  const rewardPct = Math.abs(((tpN - refPx) / refPx) * 100);
                  const rr = riskPct > 0.01 ? rewardPct / riskPct : 0;
                  const rewardShare = riskPct + rewardPct > 0 ? (rewardPct / (riskPct + rewardPct)) * 100 : 50;
                  return (
                    <div className="rounded-lg border border-white/[0.07] bg-[#080c13] px-2 py-1.5 font-mono text-[10px]">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-emerald-300">风险 -{riskPct.toFixed(1)}%</span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-bold ${
                            rr >= 1.8
                              ? 'bg-red-500/20 text-red-200'
                              : rr >= 1.2
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'bg-slate-700/70 text-slate-300'
                          }`}
                        >
                          R:R 1 : {rr.toFixed(2)}
                        </span>
                        <span className="text-red-300">收益 +{rewardPct.toFixed(1)}%</span>
                      </div>
                      <div className="flex h-1.5 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="vfx-bar-fill bg-emerald-500/80"
                          style={{ width: `${Math.max(8, 100 - rewardShare)}%` }}
                        />
                        <div
                          className="vfx-bar-fill bg-red-500/85"
                          style={{ width: `${Math.max(8, rewardShare)}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Pre-Trade Risk Summary */}
            <div className="space-y-1 rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 font-mono text-xs">
              <div className="flex justify-between text-slate-400">
                <span>可用购买力</span>
                <span className="text-amber-300">{fmtRmb(curCash)}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>预估投入本金</span>
                <span className="text-white">{fmtRmb(estOrderRmb)}</span>
              </div>
              {!isA && (
                <>
                  <div className="flex justify-between text-slate-400">
                    <span>名义合约价值</span>
                    <span className="text-slate-200">{fmtRmb(estOrderRmb * leverage)}</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>预估强平线</span>
                    <span className="text-purple-300">
                      {estLiqPx && activeTicker
                        ? fmtSmartPx(estLiqPx, activeTicker.decimals)
                        : '无强平 (1x)'}
                    </span>
                  </div>
                  {estLiqPx && activeTicker && activeTicker.price > 0 && (() => {
                    const distPct = Math.abs(((activeTicker.price - estLiqPx) / activeTicker.price) * 100);
                    const safeWidth = Math.min(100, Math.max(6, (distPct / 40) * 100));
                    return (
                      <div className="space-y-0.5 pt-0.5">
                        <div className="flex justify-between text-[10px]">
                          <span className="text-slate-500">强平安全缓冲</span>
                          <span
                            className={
                              distPct < 12
                                ? 'font-bold text-red-400'
                                : distPct < 22
                                  ? 'text-amber-300'
                                  : 'text-sky-300'
                            }
                          >
                            {distPct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="h-1 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`vfx-bar-fill h-full ${
                              distPct < 12
                                ? 'bg-red-500'
                                : distPct < 22
                                  ? 'bg-amber-400'
                                  : 'bg-sky-400'
                            }`}
                            style={{ width: `${safeWidth}%` }}
                          />
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}
              {isA && activePositionA && (() => {
                const sellable = getSellableShares(activePositionA, summary?.todayDate ?? '');
                const locked = Math.max(0, activePositionA.shares - sellable);
                const sellablePct =
                  activePositionA.shares > 0 ? Math.round((sellable / activePositionA.shares) * 100) : 0;
                return (
                  <div className="space-y-0.5 border-t border-white/[0.06] pt-1.5">
                    <div className="flex justify-between text-[10px]">
                      <span className="text-slate-400">T+1 可卖 / 锁仓</span>
                      <span className="text-sky-300">
                        可卖 {sellable}股 · 锁 {locked}股
                      </span>
                    </div>
                    <div className="flex h-1 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="vfx-bar-fill bg-sky-400"
                        style={{ width: `${sellablePct}%` }}
                      />
                      <div
                        className="vfx-bar-fill bg-amber-500/70"
                        style={{ width: `${100 - sellablePct}%` }}
                      />
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Active Position Quick Actions */}
            {(activePositionA || activePositionGlobal) && (
              <div className="rounded-lg border border-sky-500/25 bg-sky-500/[0.06] p-2 text-xs">
                <div className="mb-1.5 flex items-center justify-between font-mono">
                  <span className="text-slate-300">当前持仓速控</span>
                  <span
                    className={
                      (activePositionA
                        ? (activePositionA.lastPrice - activePositionA.avgCost) * activePositionA.shares
                        : activePositionGlobal?.unrealizedPnlRmb ?? 0) >= 0
                        ? 'font-bold text-red-400'
                        : 'font-bold text-emerald-400'
                    }
                  >
                    {fmtSignedRmb(
                      activePositionA
                        ? (activePositionA.lastPrice - activePositionA.avgCost) * activePositionA.shares
                        : activePositionGlobal?.unrealizedPnlRmb ?? 0
                    )}
                  </span>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={orderBusy}
                    onClick={() => handleClosePosition(activeSymbol, 0.5)}
                    className="flex-1 rounded border border-white/[0.12] bg-[#101622] py-1 font-semibold text-slate-200 transition hover:border-amber-400/50"
                  >
                    平半仓
                  </button>
                  <button
                    type="button"
                    disabled={orderBusy}
                    onClick={() => handleClosePosition(activeSymbol, 1)}
                    className="flex-1 rounded border border-red-400/35 bg-red-500/15 py-1 font-semibold text-red-200 transition hover:bg-red-500/25"
                  >
                    全平
                  </button>
                  {!isA && (
                    <button
                      type="button"
                      disabled={orderBusy}
                      onClick={() => handleReverseGlobal(activeSymbol)}
                      className="flex items-center justify-center gap-1 rounded border border-purple-400/35 bg-purple-500/15 px-2.5 py-1 font-semibold text-purple-200 transition hover:bg-purple-500/25"
                    >
                      <ArrowDownUp className="h-3 w-3" />
                      <span>反手</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {(() => {
            if (!activeTicker) return null;
            const px = activeTicker.price;
            const slNum = Number(slPriceInput);
            const hasSl = Number.isFinite(slNum) && slNum > 0;
            const isClosingA = isA && aSide === 'SELL';
            const heldSide = activePositionGlobal?.side;
            const isClosingG =
              !isA &&
              Boolean(
                heldSide &&
                  ((heldSide === 'LONG' && gSide === 'SHORT') ||
                    (heldSide === 'SHORT' && gSide === 'LONG'))
              );
            const isRiskReducing = isClosingA || isClosingG;
            const estNotional = isA
              ? exactSharesInput.trim() !== '' && Number(exactSharesInput) > 0
                ? Number(exactSharesInput) * px
                : ((summary?.cash ?? 0) * allocPct) / 100
              : (exactSharesInput.trim() !== '' && Number(exactSharesInput) > 0
                  ? Number(exactSharesInput)
                  : ((activeGlobalSummary?.cashRmb ?? 0) * allocPct) / 100) * leverage;
            const totalEq = isA
              ? summary?.totalAssets ?? 1_000_000
              : activeGlobalSummary?.totalEquityRmb ?? 1_000_000;
            const todayDateStr = summary?.todayDate ?? '';
            const todayRealized = isA
              ? (summary?.trades ?? [])
                  .filter((t) => (!todayDateStr || t.date === todayDateStr) && typeof t.realizedPnl === 'number')
                  .reduce((s, t) => s + (t.realizedPnl ?? 0), 0)
              : (activeGlobalSummary?.trades ?? [])
                  .filter((t) => (!todayDateStr || t.date === todayDateStr) && typeof t.realizedPnlRmb === 'number')
                  .reduce((s, t) => s + (t.realizedPnlRmb ?? 0), 0);
            const gate = evaluatePreTradeGate({
              actor: 'MANUAL',
              isRiskReducing,
              price: px,
              dataHealthy: true,
              orderNotionalRmb: estNotional,
              totalEquityRmb: totalEq,
              todayRealizedPnlRmb: todayRealized,
              stopLossPrice: hasSl ? slNum : undefined,
              side: isA ? aSide : gSide,
              leverage: isA ? 1 : leverage,
              riskControls: isA ? summary?.riskControls : activeGlobalSummary?.riskControls,
            });
            return (
              <div
                className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                  gate.verdict === 'GO'
                    ? 'border-white/[0.08] bg-[#0a0f18]'
                    : 'border-red-500/40 bg-red-500/10'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-300">Pre-Trade 门控</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                      gate.verdict === 'GO'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-red-500/25 text-red-200'
                    }`}
                  >
                    {gate.verdict === 'GO' ? 'GO · 允许提交' : 'NO-GO · 拦截'}
                  </span>
                </div>
                {!isRiskReducing && (
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <span>触止损最大亏损 ({gate.effectiveStopPct}%)</span>
                    <span
                      className={
                        gate.lossAtStopEquityPct > 4
                          ? 'font-bold text-amber-300'
                          : 'text-slate-200'
                      }
                    >
                      -¥{Math.round(gate.lossAtStopRmb).toLocaleString('zh-CN')} ({gate.lossAtStopEquityPct}%)
                    </span>
                  </div>
                )}
                {gate.blockedReason && (
                  <div className="mt-1 text-[10px] leading-snug text-red-300">
                    {gate.blockedReason}
                  </div>
                )}
              </div>
            );
          })()}

          <button
            type="button"
            disabled={!activeTicker || orderBusy}
            onClick={handlePlaceOrder}
            className={`mt-2 w-full rounded-lg py-2.5 text-xs font-bold text-white shadow transition disabled:opacity-50 ${
              isA
                ? aSide === 'BUY'
                  ? 'bg-sky-600 hover:bg-sky-500'
                  : 'bg-amber-600 hover:bg-amber-500'
                : gSide === 'LONG'
                  ? 'bg-sky-600 hover:bg-sky-500'
                  : 'bg-purple-600 hover:bg-purple-500'
            }`}
          >
            {orderBusy
              ? '撮合执行中...'
              : isA
                ? `${aSide === 'BUY' ? '提交买入委托' : '提交卖出委托'} (${orderType})`
                : `${gSide === 'LONG' ? '做多买涨开/平仓' : '做空买跌开/平仓'} · ${leverage}x`}
          </button>
        </div>
      </div>

      {/* BOTTOM FULL-WIDTH OMS BLOTTER */}
      <div className="hud-frame flex h-[320px] flex-col rounded-xl border p-3">
        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.08] bg-[#090d14] p-0.5 text-xs">
            {(
              [
                { id: 'positions', label: `当前持仓 (${posCount})` },
                { id: 'orders', label: `活动委托 (${workingOrders.length})` },
                {
                  id: 'fills',
                  label: `成交明细 (${isA ? summary?.trades.length ?? 0 : activeGlobalSummary?.trades.length ?? 0})`,
                },
                {
                  id: 'logs',
                  label: `AI 引擎日志 & 复盘 (${isA ? summary?.decisionLogs.length ?? 0 : activeGlobalSummary?.decisionLogs.length ?? 0})`,
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setBlotterTab(t.id)}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  blotterTab === t.id
                    ? 'bg-sky-500/25 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {blotterTab === 'logs' && (
            <div className="flex rounded-lg border border-white/[0.08] bg-[#090d14] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setLogSubTab('logs')}
                className={`rounded px-2 py-0.5 ${
                  logSubTab === 'logs' ? 'bg-slate-800 text-white' : 'text-slate-400'
                }`}
              >
                实时决策流
              </button>
              <button
                type="button"
                onClick={() => setLogSubTab('postmortems')}
                className={`rounded px-2 py-0.5 ${
                  logSubTab === 'postmortems' ? 'bg-slate-800 text-white' : 'text-slate-400'
                }`}
              >
                问责复盘 ({isA ? summary?.postMortems?.length ?? 0 : activeGlobalSummary?.postMortems?.length ?? 0})
              </button>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {blotterTab === 'positions' && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-0.5 text-[11px]">
                <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#090d14] p-0.5">
                  {(
                    [
                      { id: 'ALL', label: '全部持仓' },
                      { id: 'MANUAL', label: '人工持仓 (AI免平)' },
                      { id: 'AI', label: 'AI 自动托管' },
                    ] as const
                  ).map((ft) => (
                    <button
                      key={ft.id}
                      type="button"
                      onClick={() => setPosOwnerFilter(ft.id)}
                      className={`cursor-pointer rounded-md px-2 py-0.5 font-semibold transition ${
                        posOwnerFilter === ft.id
                          ? ft.id === 'MANUAL'
                            ? 'bg-amber-500/25 text-amber-100'
                            : 'bg-sky-500/25 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {ft.label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-slate-400">
                  人工下单默认锁定「人工持仓」，AI 不会误平；点右侧「交AI / 转人工」可随时移交托管
                </span>
              </div>

              <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#0b0f17] text-slate-400">
                <tr>
                  <th className="py-2 pr-2 font-semibold">标的 · 托管归属</th>
                  <th className="py-2 text-right font-semibold">方向 / 数量</th>
                  <th className="py-2 text-right font-semibold">成本 / 现价</th>
                  <th className="py-2 text-right font-semibold">净浮盈亏</th>
                  <th className="py-2 text-right font-semibold">MFE / MAE</th>
                  <th className="py-2 text-right font-semibold">止损 / 止盈 / 强平</th>
                  <th className="py-2 pl-2 text-right font-semibold">快捷操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {isA
                  ? aPositions
                      .filter((pos) => {
                        const isMan = isManualOwnedPosition(pos);
                        if (posOwnerFilter === 'MANUAL') return isMan;
                        if (posOwnerFilter === 'AI') return !isMan;
                        return true;
                      })
                      .map((pos) => {
                      const isMan = isManualOwnedPosition(pos);
                      const pnl = (pos.lastPrice - pos.avgCost) * pos.shares;
                      const pnlPct = pos.avgCost > 0 ? ((pos.lastPrice - pos.avgCost) / pos.avgCost) * 100 : 0;
                      const sellable = getSellableShares(pos, summary?.todayDate ?? '');
                      const sl = pos.stopLossPrice ?? pos.avgCost * (1 - pos.stopLossPct / 100);
                      return (
                        <tr
                          key={pos.tsCode}
                          onClick={() =>
                            setSelectedSymbolByMarket((prev) => ({ ...prev, A: pos.tsCode }))
                          }
                          className="cursor-pointer transition hover:bg-white/[0.03]"
                        >
                          <td className="py-2 pr-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                  isMan
                                    ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                                    : 'border-sky-400/35 bg-sky-500/15 text-sky-200'
                                }`}
                              >
                                {isMan ? '人工' : 'AI'}
                              </span>
                              <span className="font-bold text-white">{pos.name}</span>
                              <span className="font-mono text-slate-400">{pos.tsCode}</span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                {SLEEVE_LABELS[pos.strategyId ?? 'trend_cta']}
                              </span>
                            </div>
                          </td>
                          <td className="py-2 text-right font-mono">
                            <span className="mr-1 rounded bg-sky-500/20 px-1 py-0.5 text-[10px] font-bold text-sky-200">
                              现货多
                            </span>
                            <span className="text-white">{pos.shares.toLocaleString('zh-CN')}股</span>
                            <div className="text-[11px] text-slate-400">
                              {sellable > 0 ? `可卖 ${sellable}` : 'T+1 锁定'}
                            </div>
                          </td>
                          <td className="py-2 text-right font-mono">
                            <div className="text-slate-300">{pos.avgCost.toFixed(pos.assetType === 'etf' ? 3 : 2)}</div>
                            <div className="font-bold text-white">{pos.lastPrice.toFixed(pos.assetType === 'etf' ? 3 : 2)}</div>
                          </td>
                          <td className={`py-2 text-right font-mono font-bold ${pnl >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                            <div>{fmtSignedRmb(pnl)}</div>
                            <div className="text-[11px]">{pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(2)}%</div>
                          </td>
                          <td className="py-2 text-right font-mono text-[11px]">
                            <span className="text-red-300">+{(pos.mfePct ?? 0).toFixed(1)}%</span>
                            {' / '}
                            <span className="text-emerald-300">{(pos.maePct ?? 0).toFixed(1)}%</span>
                          </td>
                          <td className="py-2 text-right font-mono text-[11px] text-slate-300">
                            <div>SL {sl.toFixed(2)}</div>
                            {pos.takeProfitPrice ? (
                              <div className="text-red-300">TP {pos.takeProfitPrice}</div>
                            ) : pos.trailingCallbackPct ? (
                              <div className="text-sky-300">追踪 -{pos.trailingCallbackPct}%</div>
                            ) : (
                              <div className="text-slate-500">回撤 -{pos.trailingDropPct}%</div>
                            )}
                          </td>
                          <td className="py-2 pl-2 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                disabled={orderBusy}
                                onClick={() =>
                                  handleTogglePositionOwner(pos.tsCode, isMan ? 'AI' : 'MANUAL')
                                }
                                title={isMan ? '移交给 AI 自动管理止盈止损' : '锁定为人工持仓，防止 AI 自动平仓'}
                                className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] font-semibold transition ${
                                  isMan
                                    ? 'border-sky-400/35 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20'
                                    : 'border-amber-400/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                                }`}
                              >
                                {isMan ? '交AI' : '转人工'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditRiskTarget({
                                    symbol: pos.tsCode,
                                    name: pos.name,
                                    sl: pos.stopLossPrice ? String(pos.stopLossPrice) : '',
                                    tp: pos.takeProfitPrice ? String(pos.takeProfitPrice) : '',
                                    trail: pos.trailingCallbackPct ? String(pos.trailingCallbackPct) : '',
                                  })
                                }
                                className="rounded border border-white/[0.1] bg-[#131924] px-2 py-0.5 text-[11px] text-sky-200 hover:border-sky-400/50"
                              >
                                SL/TP
                              </button>
                              <button
                                type="button"
                                disabled={sellable <= 0 || orderBusy}
                                onClick={() => handleClosePosition(pos.tsCode, 0.5)}
                                className="rounded border border-white/[0.1] bg-[#131924] px-2 py-0.5 text-[11px] text-slate-200 hover:border-amber-400/50 disabled:opacity-40"
                              >
                                50%
                              </button>
                              <button
                                type="button"
                                disabled={sellable <= 0 || orderBusy}
                                onClick={() => handleClosePosition(pos.tsCode, 1)}
                                className="rounded border border-red-400/35 bg-red-500/15 px-2 py-0.5 text-[11px] text-red-200 hover:bg-red-500/25 disabled:opacity-40"
                              >
                                全平
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  : gPositions
                      .filter((pos) => {
                        const isMan = isManualOwnedPosition(pos);
                        if (posOwnerFilter === 'MANUAL') return isMan;
                        if (posOwnerFilter === 'AI') return !isMan;
                        return true;
                      })
                      .map((pos) => {
                      const isMan = isManualOwnedPosition(pos);
                      const isLong = pos.side === 'LONG';
                      return (
                        <tr
                          key={pos.symbol}
                          onClick={() =>
                            setSelectedSymbolByMarket((prev) => ({
                              ...prev,
                              [activeMarketTab]: pos.symbol,
                            }))
                          }
                          className="cursor-pointer transition hover:bg-white/[0.03]"
                        >
                          <td className="py-2 pr-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                  isMan
                                    ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                                    : 'border-sky-400/35 bg-sky-500/15 text-sky-200'
                                }`}
                              >
                                {isMan ? '人工' : 'AI'}
                              </span>
                              <span className="font-bold text-white">{pos.symbol}</span>
                              <span className="text-slate-400">{pos.name}</span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                {SLEEVE_LABELS[pos.strategyId ?? 'trend_cta']}
                              </span>
                            </div>
                          </td>
                          <td className="py-2 text-right font-mono">
                            <span
                              className={`mr-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                isLong ? 'bg-sky-500/20 text-sky-200' : 'bg-purple-500/20 text-purple-200'
                              }`}
                            >
                              {isLong ? '做多' : '做空'} {pos.leverage}x
                            </span>
                            <span className="text-white">{fmtRmb(pos.notionalRmb)}</span>
                            <div className="text-[11px] text-slate-400">保 {fmtRmb(pos.marginUsedRmb)}</div>
                          </td>
                          <td className="py-2 text-right font-mono">
                            <div className="text-slate-300">{fmtSmartPx(pos.avgEntryPrice)}</div>
                            <div className="font-bold text-white">{fmtSmartPx(pos.lastPrice)}</div>
                          </td>
                          <td
                            className={`py-2 text-right font-mono font-bold ${
                              pos.unrealizedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            <div>{fmtSignedRmb(pos.unrealizedPnlRmb)}</div>
                            <div className="text-[11px]">
                              {pos.unrealizedPctOnMargin >= 0 ? '+' : ''}
                              {pos.unrealizedPctOnMargin.toFixed(1)}%
                            </div>
                          </td>
                          <td className="py-2 text-right font-mono text-[11px]">
                            <span className="text-red-300">+{(pos.mfePct ?? 0).toFixed(1)}%</span>
                            {' / '}
                            <span className="text-emerald-300">{(pos.maePct ?? 0).toFixed(1)}%</span>
                          </td>
                          <td className="py-2 text-right font-mono text-[11px] text-slate-300">
                            <div>
                              SL {pos.stopLossPrice ? fmtSmartPx(pos.stopLossPrice) : `-${pos.stopLossPct}%`}
                              {pos.trailingCallbackPct ? (
                                <span className="ml-1 rounded bg-sky-500/20 px-1 text-[10px] text-sky-200">
                                  追踪{pos.trailingCallbackPct}%
                                </span>
                              ) : null}
                            </div>
                            <div className="text-purple-300">
                              LIQ {pos.liquidationPrice > 0 ? fmtSmartPx(pos.liquidationPrice) : '--'}
                            </div>
                          </td>
                          <td className="py-2 pl-2 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                disabled={orderBusy}
                                onClick={() =>
                                  handleTogglePositionOwner(pos.symbol, isMan ? 'AI' : 'MANUAL')
                                }
                                title={isMan ? '移交给 AI 自动管理止盈止损' : '锁定为人工持仓，防止 AI 自动平仓'}
                                className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] font-semibold transition ${
                                  isMan
                                    ? 'border-sky-400/35 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20'
                                    : 'border-amber-400/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                                }`}
                              >
                                {isMan ? '交AI' : '转人工'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditRiskTarget({
                                    symbol: pos.symbol,
                                    name: pos.name,
                                    sl: pos.stopLossPrice ? String(pos.stopLossPrice) : '',
                                    tp: pos.takeProfitPrice ? String(pos.takeProfitPrice) : '',
                                    trail: pos.trailingCallbackPct ? String(pos.trailingCallbackPct) : '',
                                  })
                                }
                                className="rounded border border-white/[0.1] bg-[#131924] px-2 py-0.5 text-[11px] text-sky-200 hover:border-sky-400/50"
                              >
                                SL/TP
                              </button>
                              <button
                                type="button"
                                disabled={orderBusy}
                                onClick={() => handleClosePosition(pos.symbol, 0.5)}
                                className="rounded border border-white/[0.1] bg-[#131924] px-2 py-0.5 text-[11px] text-slate-200 hover:border-amber-400/50"
                              >
                                50%
                              </button>
                              <button
                                type="button"
                                disabled={orderBusy}
                                onClick={() => handleClosePosition(pos.symbol, 1)}
                                className="rounded border border-red-400/35 bg-red-500/15 px-2 py-0.5 text-[11px] text-red-200 hover:bg-red-500/25"
                              >
                                全平
                              </button>
                              <button
                                type="button"
                                disabled={orderBusy}
                                onClick={() => handleReverseGlobal(pos.symbol)}
                                className="rounded border border-purple-400/35 bg-purple-500/15 px-2 py-0.5 text-[11px] text-purple-200 hover:bg-purple-500/25"
                              >
                                反手
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                {posCount === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      当前市场暂无持仓，AI 正在监控开仓信号，也可在右侧下单面板自主提交市价/限价委托。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          )}

          {blotterTab === 'orders' && (
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#0b0f17] text-slate-400">
                <tr>
                  <th className="py-2 pr-2 font-semibold">委托时间</th>
                  <th className="py-2 font-semibold">标的</th>
                  <th className="py-2 font-semibold">方向 / 类型</th>
                  <th className="py-2 text-right font-semibold">委托限价</th>
                  <th className="py-2 text-right font-semibold">止损 / 止盈</th>
                  <th className="py-2 text-right font-semibold">状态</th>
                  <th className="py-2 pl-2 text-right font-semibold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {workingOrders.map((o) => (
                  <tr key={o.id} className="hover:bg-white/[0.03]">
                    <td className="py-2 pr-2 font-mono text-slate-400">{fmtClock(o.createdAt)}</td>
                    <td className="py-2 font-bold text-white">
                      {o.name} <span className="font-mono font-normal text-slate-400">{o.symbol}</span>
                    </td>
                    <td className="py-2 font-mono">
                      <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                        {o.side} · {o.orderType}
                      </span>
                    </td>
                    <td className="py-2 text-right font-mono text-white">
                      {o.limitPrice ? fmtSmartPx(o.limitPrice) : '市价'}
                    </td>
                    <td className="py-2 text-right font-mono text-slate-300">
                      {o.stopLossPrice ?? '--'} / {o.takeProfitPrice ?? '--'}
                    </td>
                    <td className="py-2 text-right text-amber-300">{o.status}</td>
                    <td className="py-2 pl-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleCancelOrder(o.id)}
                        className="rounded border border-white/[0.12] bg-[#131924] px-2 py-0.5 text-[11px] text-slate-200 hover:border-red-400/50"
                      >
                        撤单
                      </button>
                    </td>
                  </tr>
                ))}
                {workingOrders.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      暂无活动限价挂单（在右侧下单面板选择「限价单」可提交挂单等待实盘触价自动成交）
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {blotterTab === 'fills' && (
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#0b0f17] text-slate-400">
                <tr>
                  <th className="py-2 pr-2 font-semibold">成交时间</th>
                  <th className="py-2 font-semibold">标的</th>
                  <th className="py-2 font-semibold">来源 · 策略</th>
                  <th className="py-2 font-semibold">方向</th>
                  <th className="py-2 text-right font-semibold">数量 / 成交价</th>
                  <th className="py-2 text-right font-semibold">滑点 / 费用</th>
                  <th className="py-2 text-right font-semibold">已实现盈亏</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {(isA ? summary?.trades ?? [] : activeGlobalSummary?.trades ?? []).slice(0, 50).map((t) => {
                  const sym = 'tsCode' in t ? t.tsCode : t.symbol;
                  const qtyText = 'shares' in t ? `${t.shares}股` : `${t.qty}`;
                  const feeVal = 'stampDuty' in t ? t.fee + t.stampDuty : t.feeRmb;
                  const realized = 'realizedPnl' in t ? t.realizedPnl : t.realizedPnlRmb;
                  const actor = t.actor ?? 'AI';
                  return (
                    <tr key={t.id} className="hover:bg-white/[0.03]">
                      <td className="py-2 pr-2 font-mono text-slate-400">
                        {t.date} {fmtClock(t.time)}
                      </td>
                      <td className="py-2">
                        <span className="font-bold text-white">{t.name}</span>{' '}
                        <span className="font-mono text-slate-400">{sym}</span>
                      </td>
                      <td className="py-2">
                        <span
                          className={`mr-1 rounded px-1 py-0.5 text-[10px] font-bold ${
                            actor === 'MANUAL'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-indigo-500/20 text-indigo-200'
                          }`}
                        >
                          {actor === 'MANUAL' ? '人工' : 'AI'}
                        </span>
                        <span className="text-[11px] text-slate-300">
                          {SLEEVE_LABELS[t.strategyId ?? 'trend_cta']}
                        </span>
                      </td>
                      <td className="py-2 font-mono text-slate-200">{t.side}</td>
                      <td className="py-2 text-right font-mono">
                        <span className="text-slate-200">{qtyText}</span> @{' '}
                        <strong className="text-white">{fmtSmartPx(t.price)}</strong>
                      </td>
                      <td className="py-2 text-right font-mono text-slate-400">
                        {t.slippageBps ?? 2}bps · ¥{feeVal.toFixed(1)}
                      </td>
                      <td
                        className={`py-2 text-right font-mono font-bold ${
                          realized === null
                            ? 'text-slate-500'
                            : realized >= 0
                              ? 'text-red-400'
                              : 'text-emerald-400'
                        }`}
                      >
                        {realized === null ? '开仓' : fmtSignedRmb(realized)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {blotterTab === 'logs' && (
            <div className="space-y-1.5">
              {logSubTab === 'logs'
                ? (isA ? summary?.decisionLogs ?? [] : activeGlobalSummary?.decisionLogs ?? []).map((log) => {
                    const meta = LOG_TAG_META[log.tag] ?? LOG_TAG_META.HOLD;
                    return (
                      <div
                        key={log.id}
                        className="rounded-lg border border-white/[0.06] bg-[#0b0f17] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold ${meta.cls}`}>
                              {meta.label}
                            </span>
                            <span className="truncate font-semibold text-white">{log.title}</span>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-slate-400">
                            {fmtClock(log.time)}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-300">{log.detail}</p>
                      </div>
                    );
                  })
                : (isA ? summary?.postMortems ?? [] : activeGlobalSummary?.postMortems ?? []).map((pm) => (
                    <div
                      key={pm.id}
                      className="rounded-lg border border-white/[0.06] bg-[#0b0f17] px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">
                          {pm.symbol} · {pm.sideLabel} · {pm.verdict}
                        </span>
                        <span className={`font-mono font-bold ${pm.pnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                          {fmtSignedRmb(pm.pnlRmb)} ({pm.roePct >= 0 ? '+' : ''}
                          {pm.roePct}%)
                        </span>
                      </div>
                      <p className="mt-1 text-slate-300">{pm.reflection}</p>
                    </div>
                  ))}
            </div>
          )}
        </div>
      </div>

      {/* 7-Pool Global Performance Overview Modal */}
      {showOverview &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setShowOverview(false)}
            className="vfx-modal-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="vfx-modal-enter max-h-[88vh] w-full max-w-6xl overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#0b0f17] p-4 shadow-2xl"
            >
              <div className="mb-3 flex items-center justify-between border-b border-white/[0.08] pb-2">
                <span className="text-sm font-bold text-white">华尔街 7 市场联合战绩与净值归因</span>
                <button
                  type="button"
                  onClick={() => setShowOverview(false)}
                  className="rounded-lg border border-white/[0.1] p-1 text-slate-300 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <GlobalPerformanceOverview
                aShareSummary={summary}
                globalSummaries={globalSummaries}
                onSelectTab={(m: AllMarketTabId) => {
                  onMarketTabChange(m);
                  setShowOverview(false);
                }}
              />
            </div>
          </div>,
          document.body
        )}

      {/* Capital Deposit / Withdraw / Reset Modal */}
      {capitalModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setCapitalModal(null)}
            className="vfx-modal-backdrop fixed inset-0 z-[85] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="vfx-modal-enter w-full max-w-md space-y-3 rounded-2xl border border-white/[0.12] bg-[#0d121c] p-5 text-xs shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                <span className="text-sm font-bold text-white">
                  账户资金与本金管理（{isA ? 'A股' : GLOBAL_MARKET_META[activeMarketTab].shortLabel}）
                </span>
                <button
                  type="button"
                  onClick={() => setCapitalModal(null)}
                  className="rounded p-1 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/[0.08] bg-[#090d14] p-1">
                {(
                  [
                    { id: 'deposit', label: '追加入金' },
                    { id: 'withdraw', label: '减资出金' },
                    { id: 'reset', label: '重置账户' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCapitalModal(m.id)}
                    className={`rounded py-1 font-semibold ${
                      capitalModal === m.id ? 'bg-sky-500/25 text-white' : 'text-slate-400'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {!isA && capitalModal !== 'reset' && (
                <div className="flex gap-1.5">
                  {(['CNY', 'USD', 'USDT'] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCapitalCurrency(c)}
                      className={`flex-1 rounded border py-1 font-mono ${
                        capitalCurrency === c
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/[0.08] text-slate-400'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}

              <div>
                <label className="mb-1 block text-slate-300">
                  金额（单位：万 {isA || capitalModal === 'reset' ? 'CNY' : capitalCurrency}）
                </label>
                <input
                  type="number"
                  value={capitalWan}
                  onChange={(e) => setCapitalWan(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-3 py-2 font-mono text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              {capitalModal === 'reset' && (
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-red-200">
                  <input
                    type="checkbox"
                    checked={resetAck}
                    onChange={(e) => setResetAck(e.target.checked)}
                    className="accent-red-500"
                  />
                  <span>确认清空当前市场持仓与历史流水并重置本金</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCapitalModal(null)}
                  className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-slate-300 hover:text-white"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={orderBusy || (capitalModal === 'reset' && !resetAck)}
                  onClick={handleCapitalConfirm}
                  className="rounded-lg bg-sky-600 px-4 py-1.5 font-bold text-white hover:bg-sky-500 disabled:opacity-40"
                >
                  确认执行
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Flatten All Confirm Modal */}
      {flattenConfirm &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setFlattenConfirm(false)}
            className="vfx-modal-backdrop fixed inset-0 z-[85] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="vfx-modal-enter w-full max-w-sm space-y-3 rounded-2xl border border-red-500/35 bg-[#0d121c] p-5 text-xs shadow-2xl"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-red-200">
                <AlertTriangle className="h-4 w-4 text-red-400" />
                <span>确认紧急一键全平与撤单？</span>
              </div>
              <p className="text-slate-300">
                将按实时市价平掉当前市场所有可平仓头寸并撤销全部活动限价委托。
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFlattenConfirm(false)}
                  className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-slate-300"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleFlattenAll}
                  className="rounded-lg bg-red-600 px-4 py-1.5 font-bold text-white hover:bg-red-500"
                >
                  确认全平
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modify Position SL / TP Modal */}
      {editRiskTarget &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setEditRiskTarget(null)}
            className="vfx-modal-backdrop fixed inset-0 z-[85] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="vfx-modal-enter w-full max-w-sm space-y-3 rounded-2xl border border-white/[0.12] bg-[#0d121c] p-5 text-xs shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                <span className="text-sm font-bold text-white">
                  调整持仓条件止盈止损：{editRiskTarget.name}
                </span>
                <button
                  type="button"
                  onClick={() => setEditRiskTarget(null)}
                  className="rounded p-1 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-amber-300">止损价 (SL)</label>
                  <input
                    type="number"
                    step="any"
                    value={editRiskTarget.sl}
                    onChange={(e) =>
                      setEditRiskTarget((prev) => (prev ? { ...prev, sl: e.target.value } : null))
                    }
                    placeholder="留空则取消"
                    className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 py-1.5 font-mono text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-red-300">止盈价 (TP)</label>
                  <input
                    type="number"
                    step="any"
                    value={editRiskTarget.tp}
                    onChange={(e) =>
                      setEditRiskTarget((prev) => (prev ? { ...prev, tp: e.target.value } : null))
                    }
                    placeholder="留空则取消"
                    className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 py-1.5 font-mono text-white focus:border-red-400 focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-sky-300">追踪止损回撤幅度 (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0.5"
                  max="20"
                  value={editRiskTarget.trail}
                  onChange={(e) =>
                    setEditRiskTarget((prev) => (prev ? { ...prev, trail: e.target.value } : null))
                  }
                  placeholder="可选，如 2.5（留空则取消追踪）"
                  className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 py-1.5 font-mono text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditRiskTarget(null)}
                  className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-slate-300"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={orderBusy}
                  onClick={handleModifyRiskSave}
                  className="rounded-lg bg-sky-600 px-4 py-1.5 font-bold text-white hover:bg-sky-500"
                >
                  保存风控线
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Floating Toast */}
      {toast && (
        <div
          key={toast.id}
          className={`vfx-toast-enter fixed bottom-5 right-5 z-[95] flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold shadow-2xl backdrop-blur-md ${
            toast.ok
              ? 'border-sky-400/45 bg-[#0b1320]/95 text-sky-100'
              : 'border-red-400/45 bg-[#1a0d12]/95 text-red-100'
          }`}
        >
          {toast.ok ? (
            <CheckCircle2 className="h-4 w-4 text-sky-400" />
          ) : (
            <ShieldCheck className="h-4 w-4 text-red-400" />
          )}
          <span>{toast.text}</span>
        </div>
      )}
    </section>
  );
}
