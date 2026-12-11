'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  AShareFunnelStats,
  ASharePoolEtfItem,
  ASharePoolStockItem,
} from '@/lib/eastmoney-etf';
import {
  GLOBAL_MARKET_IDS,
  GLOBAL_MARKET_META,
  type AllMarketTabId,
  type GlobalMarketId,
} from '@/lib/global-markets';
import { countEnabledAutopilotMarkets } from '@/lib/autopilot-batch';
import { readClientSwrCache, writeClientSwrCache } from '@/lib/client-swr-cache';
import {
  formatNativeMoney,
  formatRmbAsMarketNative,
  getCurrencySymbolByCode,
  getMarketFxToCny,
  MARKET_CURRENCY_META,
  marketNativeToRmb,
} from '@/lib/currency-format';
import type {
  GlobalMarketAssetFactor,
  GlobalMarketFeedBundle,
  GlobalPaperStoreSummary,
} from '@/lib/global-paper-types';
import { evaluatePreTradeGate } from '@/lib/quant-guardrails';
import {
  getSellableShares,
  type AShareMarginMode,
  type OmsOrderType,
  type PaperAccountSummary,
} from '@/lib/paper-types';
import {
  evaluateCrossSectionalAlpha,
  type InstitutionalAlphaReport,
} from '@/lib/quant-alpha-engine';
import type { ASharePreOpenPlan } from '@/lib/quant-trader';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import type { OrderbookQuoteSnapshot } from '@/app/api/market/orderbook/route';
import type { MarketFlowPayload } from '@/lib/types';
import GlobalPerformanceOverview from './GlobalPerformanceOverview';
import AiCopilotStrip from './AiCopilotStrip';
import HoloAnalysisStage from './HoloAnalysisStage';
import HoloBottomAnalyticsRow from './HoloBottomAnalyticsRow';
import HoloHeroStage from './HoloHeroStage';
import HoloOrderTicket from './HoloOrderTicket';
import OrderbookLadderPanel from './OrderbookLadderPanel';
import HoloWatchlistRail, {
  type HoloTickerItem,
  type WatchFilterId,
} from './HoloWatchlistRail';
import {
  type ChartExecutionMarker,
  type ChartFqt,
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
  onConsumeInitialSymbol?: () => void;
  onRefresh: () => Promise<boolean | void>;
  onToggleAutopilot: (enabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  /** 一键切换 A 股 + 7 个全球市场的 AI 托管 */
  onToggleAllAutopilot?: (enabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  bulkAutopilotBusy?: boolean;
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
    payload: {
      currency: 'CNY' | 'HKD' | 'USD' | 'USDT' | 'JPY' | 'KRW' | 'TWD';
      rawAmount: number;
      amountRmb: number;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  getPreOpenPayload?: () => Record<string, unknown>;
  marketFlow?: MarketFlowPayload | null;
  marketNews?: MarketNewsPayload | null;
  serverDaemon?: {
    running: boolean;
    intervalSec: number;
    lastTickAt: string | null;
    tickCount: number;
    lastError: string | null;
  };
  onToggleDaemon?: () => Promise<void> | void;
  onOpenOpsModal?: () => void;
  onOpenAlertDrawer?: (seed: {
    market: string;
    symbol: string;
    name: string;
    currentPrice: number;
  }) => void;
  feedFailCount?: number;
}

type UnifiedTickerRow = HoloTickerItem;

function fmtRmb(val: number): string {
  if (!Number.isFinite(val)) return '--';
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e8) return `${sign}¥${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 100_000) return `${sign}¥${(abs / 10_000).toFixed(2)}万`;
  return `${sign}¥${abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtSmartPx(px: number, decimals = 2): string {
  if (!Number.isFinite(px)) return '--';
  const d =
    decimals > 2 ? decimals : px < 0.001 ? 7 : px < 0.1 ? 5 : px < 1 ? 4 : 2;
  return px.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(d, 2),
    maximumFractionDigits: d,
  });
}

function fmtCompactQty(qty: number): string {
  if (!Number.isFinite(qty)) return '0';
  const abs = Math.abs(qty);
  if (abs >= 1_000_000) return `${(qty / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(qty / 1_000).toFixed(1)}K`;
  if (abs >= 100) return Math.round(qty).toLocaleString('zh-CN');
  if (abs >= 1) return Number(qty.toFixed(2)).toString();
  return Number(qty.toFixed(4)).toString();
}

function createClientOrderId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function QuantTradingWorkspace({
  summary,
  autopilotBusy,
  inTradingSession,
  activeMarketTab,
  onMarketTabChange,
  initialSymbol,
  onConsumeInitialSymbol,
  onRefresh,
  onToggleAutopilot,
  onToggleAllAutopilot,
  bulkAutopilotBusy = false,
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
  marketFlow = null,
  marketNews = null,
  serverDaemon,
  onToggleDaemon,
  onOpenAlertDrawer,
}: QuantTradingWorkspaceProps) {
  const isA = activeMarketTab === 'A';
  const activeGlobalSummary = !isA && globalSummaries ? globalSummaries[activeMarketTab] : null;
  const activeAutoEnabled = isA
    ? Boolean(summary?.autoPilotEnabled)
    : Boolean(activeGlobalSummary?.autoPilotEnabled);
  const autopilotTotal = 1 + GLOBAL_MARKET_IDS.length;
  const autopilotOnCount = countEnabledAutopilotMarkets(
    Boolean(summary?.autoPilotEnabled),
    globalSummaries
  );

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

  const refreshQuantPool = useCallback(async (force = false) => {
    try {
      const r = await fetch(`/api/market/quant-pool${force ? '?force=1' : ''}`, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
      if (!r.ok) return;
      const json = await r.json();
      if (json?.ok) {
        const nextPool = { stats: json.stats, etfs: json.etfs ?? [], stocks: json.stocks ?? [] };
        setQuantPool(nextPool);
        writeClientSwrCache('a-quant-pool', {
          stats: nextPool.stats,
          etfs: nextPool.etfs.slice(0, 60),
          stocks: nextPool.stocks.slice(0, 180),
        });
      }
    } catch {
      // ignore transient quant-pool errors
    }
  }, []);

  useEffect(() => {
    if (!isA) return;
    let cancelled = false;
    const swrHit = readClientSwrCache<{
      stats: AShareFunnelStats;
      etfs: ASharePoolEtfItem[];
      stocks: ASharePoolStockItem[];
    }>('a-quant-pool', 30 * 60_000);
    const initRaf = requestAnimationFrame(() => {
      if (cancelled) return;
      if (swrHit?.data) {
        setQuantPool((prev) => prev ?? swrHit.data);
      }
      void refreshQuantPool(false);
    });
    const timer = setInterval(() => {
      if (!cancelled && document.visibilityState === 'visible') {
        void refreshQuantPool(false);
      }
    }, inTradingSession ? 15_000 : 60_000);
    return () => {
      cancelled = true;
      cancelAnimationFrame(initRaf);
      clearInterval(timer);
    };
  }, [isA, inTradingSession, refreshQuantPool]);

  useEffect(() => {
    if (!isA || preOpenPlan) return;
    let cancelled = false;
    fetch('/api/paper/preopen-plan', {
      signal: AbortSignal.timeout(60_000),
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
  const [scanFilter, setScanFilter] = useState<WatchFilterId>('ALL');
  const [pinnedSymbols, setPinnedSymbols] = useState<string[]>([]);
  const [scannerVisibleLimit, setScannerVisibleLimit] = useState<number>(200);
  const [customInjectedRows, setCustomInjectedRows] = useState<Record<string, UnifiedTickerRow>>({});
  const [fullSearchLoading, setFullSearchLoading] = useState(false);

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

  const fmtMarketMoney = useCallback(
    (valRmb: number) =>
      formatRmbAsMarketNative(valRmb, activeMarketTab, globalFeeds?.fx, { compact: false }),
    [activeMarketTab, globalFeeds?.fx]
  );
  const fmtMarketSignedMoney = useCallback(
    (valRmb: number) =>
      formatRmbAsMarketNative(valRmb, activeMarketTab, globalFeeds?.fx, {
        compact: false,
        signed: true,
      }),
    [activeMarketTab, globalFeeds?.fx]
  );
  // Build Unified Scanner List
  const scannerRows: UnifiedTickerRow[] = useMemo(() => {
    if (isA) {
      const heldSet = new Set((summary?.positions ?? []).map((p) => p.tsCode));
      const rows: UnifiedTickerRow[] = [];
      const seen = new Set<string>();
      for (const p of summary?.positions ?? []) {
        seen.add(p.tsCode);
        const matched = quantPool?.stocks.find((s) => s.tsCode === p.tsCode);
        rows.push({
          symbol: p.tsCode,
          name: p.name,
          subLabel: p.sector || matched?.sector || (p.assetType === 'etf' ? 'ETF' : 'A股'),
          price: p.lastPrice,
          changePct: p.changePct,
          score: p.entrySnapshot?.scoreTotal ?? matched?.funnelScore ?? 78,
          sideBias: p.positionSide === 'SHORT' ? 'SHORT' : 'LONG',
          decimals: p.assetType === 'etf' ? 3 : 2,
          isAssetEtf: p.assetType === 'etf',
          isHot: matched ? matched.volumeRatio >= 1.6 : false,
          isHeld: true,
          heldQtyText: `${p.shares.toLocaleString('zh-CN')}股${
            p.positionSide === 'SHORT'
              ? ' (融券)'
              : (p.borrowedRmb ?? 0) > 0
                ? ` (${p.leverage ?? 2}x)`
                : ''
          }`,
          heldAmountText: fmtRmb(p.lastPrice * p.shares),
          atr14Pct: matched?.atr14Pct ?? null,
          rsi14: matched?.rsi14 ?? null,
          fxToCny: 1,
          dataHealthy: p.lastPrice > 0,
          signalNote: p.entryReason,
          sparkline: matched?.recentCloses?.slice(-18),
          peTtm: matched?.peTtm ?? null,
          pb: matched?.pb ?? null,
          roePct: matched?.roePct ?? null,
          revenueYoYPct: matched?.revenueYoYPct ?? null,
          profitYoYPct: matched?.profitYoYPct ?? null,
          grossMarginPct: matched?.grossMarginPct ?? null,
          mainNetYi: matched?.mainNetYi ?? null,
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
          atr14Pct: st.atr14Pct ?? null,
          rsi14: st.rsi14 ?? null,
          fxToCny: 1,
          dataHealthy: st.price > 0,
          signalNote: `量比 ${st.volumeRatio.toFixed(2)}x · 换手 ${st.turnoverRate ?? 0}%`,
          sparkline: st.recentCloses?.slice(-18),
          peTtm: st.peTtm ?? null,
          pb: st.pb ?? null,
          roePct: st.roePct ?? null,
          revenueYoYPct: st.revenueYoYPct ?? null,
          profitYoYPct: st.profitYoYPct ?? null,
          grossMarginPct: st.grossMarginPct ?? null,
          mainNetYi: st.mainNetYi,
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
          atr14Pct: etf.atr14Pct ?? null,
          rsi14: etf.rsi14 ?? null,
          fxToCny: 1,
          dataHealthy: etf.price > 0,
          signalNote: `ETF 量比 ${etf.volumeRatio.toFixed(2)}x`,
          sparkline: etf.recentCloses?.slice(-18),
        });
      }
      for (const extra of Object.values(customInjectedRows)) {
        if (seen.has(extra.symbol)) continue;
        seen.add(extra.symbol);
        rows.push({
          ...extra,
          isHeld: heldSet.has(extra.symbol),
        });
      }
      return rows;
    }

    const heldMap = new Map(
      (activeGlobalSummary?.positions ?? []).map((p) => [p.symbol, p])
    );
    const assets: GlobalMarketAssetFactor[] = globalFeeds?.assets[activeMarketTab] ?? [];
    return assets.map((a) => {
      const heldPos = heldMap.get(a.symbol);
      return {
        symbol: a.symbol,
        name: a.name,
        subLabel: `${a.category}${a.isDynamicHot ? ' · 热点' : ''}`,
        price: a.price,
        changePct: a.changePct,
        score: Math.max(a.longScore, a.shortScore),
        sideBias: a.recommendedAction,
        decimals: a.decimals,
        isHot: Boolean(a.isDynamicHot),
        isHeld: Boolean(heldPos),
        heldQtyText: heldPos
          ? `${fmtCompactQty(heldPos.qty)} (${heldPos.leverage}x)`
          : undefined,
        heldAmountText: heldPos
          ? formatRmbAsMarketNative(heldPos.notionalRmb, activeMarketTab, globalFeeds?.fx, {
              compact: true,
            })
          : undefined,
        rsi14: a.rsi14,
        atr14Pct: a.atr14Pct,
        fundingRatePct: a.fundingRatePct,
        fxToCny: a.fxToCny,
        dataHealthy: a.dataHealthy,
        exchangeMaxLeverage: a.exchangeMaxLeverage,
        mlWinProbability: a.mlWinProbability ?? null,
        mlPredictedReturnBps: a.mlPredictedReturnBps ?? null,
        signalNote: a.signalNote,
        alphaReport: a.alphaReport,
        sparkline: a.recentCloses?.slice(-18),
      };
    });
  }, [isA, summary, quantPool, customInjectedRows, activeGlobalSummary, globalFeeds, activeMarketTab]);

  const filteredScannerRows = useMemo(() => {
    const q = scanQuery.trim().toLowerCase();
    const pinSet = new Set(pinnedSymbols);
    return scannerRows
      .filter((r) => {
        if (scanFilter === 'ACTIONABLE' && r.sideBias === 'FLAT') return false;
        if (scanFilter === 'HIGH_GROWTH') {
          if (isA) {
            const roeOk = typeof r.roePct === 'number' && r.roePct >= 12;
            const growthOk =
              (typeof r.profitYoYPct === 'number' && r.profitYoYPct >= 10) ||
              (typeof r.revenueYoYPct === 'number' && r.revenueYoYPct >= 10) ||
              (typeof r.roePct === 'number' && r.roePct >= 18);
            if (!roeOk || !growthOk) return false;
          } else if (r.score < 70 || r.sideBias !== 'LONG') {
            return false;
          }
        }
        if (scanFilter === 'VALUE') {
          if (isA) {
            const peOk = typeof r.peTtm === 'number' && r.peTtm > 0 && r.peTtm <= 22;
            const pbOk = r.pb === null || r.pb === undefined || r.pb <= 2.8;
            if (!peOk || !pbOk) return false;
          } else if (r.sideBias !== 'LONG') {
            return false;
          }
        }
        if (scanFilter === 'MAIN_FLOW') {
          if (isA) {
            if (typeof r.mainNetYi !== 'number' || r.mainNetYi < 0.3) return false;
          } else if (!r.isHot) {
            return false;
          }
        }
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
        if (scanFilter === 'HIGH_GROWTH') {
          return (b.profitYoYPct ?? b.roePct ?? 0) - (a.profitYoYPct ?? a.roePct ?? 0);
        }
        if (scanFilter === 'MAIN_FLOW') {
          return (b.mainNetYi ?? 0) - (a.mainNetYi ?? 0);
        }
        return 0;
      });
  }, [scannerRows, scanQuery, scanFilter, pinnedSymbols, isA]);

  const activeSymbol =
    selectedSymbolByMarket[activeMarketTab] &&
    scannerRows.some((r) => r.symbol === selectedSymbolByMarket[activeMarketTab])
      ? selectedSymbolByMarket[activeMarketTab]!
      : scannerRows.find((r) => r.isHeld)?.symbol ?? scannerRows[0]?.symbol ?? '';

  const handleStepTicker = useCallback(
    (delta: -1 | 1) => {
      if (filteredScannerRows.length === 0) return;
      const curIdx = filteredScannerRows.findIndex((r) => r.symbol === activeSymbol);
      const nextIdx =
        curIdx < 0
          ? 0
          : (curIdx + delta + filteredScannerRows.length) % filteredScannerRows.length;
      const next = filteredScannerRows[nextIdx];
      if (next) {
        setSelectedSymbolByMarket((prev) => ({
          ...prev,
          [activeMarketTab]: next.symbol,
        }));
      }
    },
    [filteredScannerRows, activeSymbol, activeMarketTab]
  );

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

  // Multi-Timeframe Real K-line & Intraday Data for TradingView lightweight-charts
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('1d');
  const [fqt, setFqt] = useState<ChartFqt>(1);
  const [klineState, setKlineState] = useState<{
    key: string;
    bars: KlineBarInput[];
    prevClose: number | null;
    loading: boolean;
  }>({ key: '', bars: [], prevClose: null, loading: false });
  const [quoteSnapshotState, setQuoteSnapshotState] = useState<{
    key: string;
    snap: OrderbookQuoteSnapshot | null;
  }>({ key: '', snap: null });

  const activeMarketSessionOpen =
    activeMarketTab === 'A'
      ? inTradingSession
      : activeMarketTab === 'CRYPTO'
        ? true
        : Boolean(globalFeeds?.drivers[activeMarketTab]?.sessionOpen);

  useEffect(() => {
    if (!activeSymbol) return;
    const reqKey = `${activeMarketTab}:${activeSymbol}:${timeframe}:${fqt}`;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      setKlineState((prev) => ({
        key: reqKey,
        bars: prev.key === reqKey ? prev.bars : [],
        prevClose: prev.key === reqKey ? prev.prevClose : null,
        loading: true,
      }));
    });
    const fetchKline = () => {
      if (document.visibilityState === 'hidden') return;
      fetch(
        `/api/market/kline?market=${encodeURIComponent(activeMarketTab)}&symbol=${encodeURIComponent(activeSymbol)}&tf=${timeframe}&fqt=${fqt}&limit=120`,
        { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (!cancelled) {
            const incomingBars = Array.isArray(json?.bars) ? json.bars : [];
            setKlineState((prev) => {
              if (incomingBars.length === 0 && prev.key === reqKey && prev.bars.length > 0) {
                return { ...prev, loading: false };
              }
              return {
                key: reqKey,
                bars: incomingBars,
                prevClose:
                  typeof json?.prevClose === 'number'
                    ? json.prevClose
                    : prev.key === reqKey
                      ? prev.prevClose
                      : null,
                loading: false,
              };
            });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setKlineState((prev) =>
              prev.key === reqKey && prev.bars.length > 0
                ? { ...prev, loading: false }
                : { key: reqKey, bars: [], prevClose: null, loading: false }
            );
          }
        });
    };
    fetchKline();
    // Refresh active market chart live across all markets (A-share / US / HK / JP / KR / TW / FUT / CRYPTO)
    const pollMs = !activeMarketSessionOpen
      ? 0
      : timeframe === 'intraday'
        ? 5_000
        : timeframe === '5m' || timeframe === '15m' || timeframe === '30m' || timeframe === '1h'
          ? 15_000
          : 30_000;
    const timer = pollMs > 0 ? setInterval(fetchKline, pollMs) : null;
    return () => {
      cancelAnimationFrame(raf);
      if (timer) clearInterval(timer);
      cancelled = true;
    };
  }, [activeMarketTab, activeSymbol, timeframe, fqt, activeMarketSessionOpen]);

  // Real Quote Tape Snapshot for active A-share ticker (今开/最高/最低/涨跌停/换手/量比/委比/市值)
  useEffect(() => {
    if (!isA || !activeSymbol) return;
    const symKey = `${activeMarketTab}:${activeSymbol}`;
    let cancelled = false;
    const fetchSnap = () => {
      fetch(
        `/api/market/orderbook?market=A&symbol=${encodeURIComponent(activeSymbol)}`,
        { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (!cancelled && json?.ok && json.quoteSnapshot) {
            setQuoteSnapshotState({ key: symKey, snap: json.quoteSnapshot });
          }
        })
        .catch(() => {});
    };
    const raf = requestAnimationFrame(fetchSnap);
    const timer = setInterval(fetchSnap, inTradingSession ? 4000 : 20000);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      clearInterval(timer);
    };
  }, [isA, activeMarketTab, activeSymbol, inTradingSession]);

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

  // Order Ticket State
  const [focusChart, setFocusChart] = useState<boolean>(false);
  const [mobilePane, setMobilePane] = useState<'chart' | 'ticket' | 'watch' | 'book'>('chart');
  const [orderType, setOrderType] = useState<OmsOrderType>('MARKET');
  const [aSide, setASide] = useState<'BUY' | 'SELL'>('BUY');
  const [aMarginMode, setAMarginMode] = useState<AShareMarginMode>('CASH');
  const [aLeverage, setALeverage] = useState<number>(2);
  const [gSide, setGSide] = useState<'LONG' | 'SHORT'>('LONG');

  const activePositionA = useMemo(() => {
    if (!isA) return null;
    const matches = (summary?.positions ?? []).filter((p) => p.tsCode === activeSymbol);
    if (matches.length === 0) return null;
    if (aMarginMode === 'SHORT_LENDING') {
      return matches.find((p) => p.positionSide === 'SHORT') ?? matches[0];
    }
    return matches.find((p) => p.positionSide !== 'SHORT') ?? matches[0];
  }, [isA, summary, activeSymbol, aMarginMode]);
  const activePositionGlobal = useMemo(
    () =>
      !isA
        ? (activeGlobalSummary?.positions ?? []).find((p) => p.symbol === activeSymbol) ?? null
        : null,
    [isA, activeGlobalSummary, activeSymbol]
  );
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

  const selectTickerClean = useCallback(
    (nextSym: string) => {
      setSelectedSymbolByMarket((prev) => ({
        ...prev,
        [activeMarketTab]: nextSym,
      }));
      setLimitPriceInput('');
      setSlPriceInput('');
      setTpPriceInput('');
      setExactSharesInput('');
    },
    [activeMarketTab]
  );

  // On-demand A-share full-market search & jump injection into scannerRows
  const injectAShareCodes = useCallback(async (tsCodes: string[], extraSubLabel?: string) => {
    const clean = tsCodes
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^\d{6}\.(SH|SZ|BJ)$/.test(s))
      .slice(0, 12);
    if (clean.length === 0) return;
    try {
      const qRes = await fetch(`/api/market/quotes?codes=${encodeURIComponent(clean.join(','))}`, {
        signal: AbortSignal.timeout(8_000),
        cache: 'no-store',
      });
      if (!qRes.ok) return;
      const qJson = (await qRes.json()) as {
        items?: {
          tsCode: string;
          name: string;
          price: number;
          changePct: number;
          mainNetYi: number | null;
          mainNetPct: number | null;
        }[];
      };
      const items = qJson?.items ?? [];
      if (items.length === 0) return;
      setCustomInjectedRows((prev) => {
        const next = { ...prev };
        for (const it of items) {
          if (it.price <= 0) continue;
          const netText =
            it.mainNetYi !== null
              ? ` · 主力${it.mainNetYi >= 0 ? '+' : ''}${it.mainNetYi.toFixed(2)}亿`
              : '';
          next[it.tsCode] = {
            symbol: it.tsCode,
            name: it.name,
            subLabel: `${extraSubLabel || '全市场直查'}${netText}`,
            price: it.price,
            changePct: it.changePct,
            score: it.changePct >= 2 && (it.mainNetYi ?? 0) > 0 ? 76 : 66,
            sideBias: it.changePct >= 2 && (it.mainNetYi ?? 0) > 0 ? 'LONG' : 'FLAT',
            decimals: 2,
            isAssetEtf: false,
            isHot: Math.abs(it.changePct) >= 3.5,
            isHeld: false,
            fxToCny: 1,
            dataHealthy: true,
            signalNote: '全市场按需实时接入（点选自动加载K线）',
          };
        }
        return next;
      });
    } catch {
      // ignore transient quote inject failures
    }
  }, []);

  const scannerRowsRef = useRef<UnifiedTickerRow[]>([]);
  useEffect(() => {
    scannerRowsRef.current = scannerRows;
  }, [scannerRows]);

  const lastSearchedQueryRef = useRef('');
  useEffect(() => {
    if (!isA) return;
    const q = scanQuery.trim();
    if (q.length < 2) {
      lastSearchedQueryRef.current = '';
      return;
    }
    if (lastSearchedQueryRef.current === q) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      lastSearchedQueryRef.current = q;
      setFullSearchLoading(true);
      try {
        const sRes = await fetch(`/api/market/search?q=${encodeURIComponent(q)}`, {
          signal: AbortSignal.timeout(8_000),
          cache: 'no-store',
        });
        if (!sRes.ok || cancelled) return;
        const sJson = (await sRes.json()) as { items?: { tsCode: string }[] };
        const existingSet = new Set(scannerRowsRef.current.map((r) => r.symbol));
        const matchedCodes = (sJson?.items ?? [])
          .map((x) => x.tsCode)
          .filter((code) => !existingSet.has(code));
        if (matchedCodes.length > 0 && !cancelled) {
          await injectAShareCodes(matchedCodes, '全市场搜索');
        }
      } finally {
        if (!cancelled) setFullSearchLoading(false);
      }
    }, 320);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isA, scanQuery, injectAShareCodes]);

  // Sync external symbol jump (e.g., from Radar/Heatmap) and auto-inject A-share ticker if outside top funnel
  useEffect(() => {
    if (!initialSymbol) return;
    const normalized = initialSymbol.trim().toUpperCase();
    const raf = requestAnimationFrame(() => {
      if (isA && /^\d{6}\.(SH|SZ|BJ)$/.test(normalized) && !scannerRows.some((r) => r.symbol === normalized)) {
        void injectAShareCodes([normalized], '雷达直达');
      }
      selectTickerClean(normalized);
      onConsumeInitialSymbol?.();
    });
    return () => cancelAnimationFrame(raf);
  }, [isA, initialSymbol, scannerRows, injectAShareCodes, selectTickerClean, onConsumeInitialSymbol]);

  // Pro Keyboard Hotkeys: F = Focus K-line, B = Buy/Long, S = Sell/Short, ArrowUp/Down = Scanner Nav, Esc = Reset
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }
      if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]')) {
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
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (filteredScannerRows.length > 0) {
          e.preventDefault();
          const curIdx = filteredScannerRows.findIndex((r) => r.symbol === activeSymbol);
          const step = e.key === 'ArrowDown' ? 1 : -1;
          const nextIdx =
            curIdx < 0
              ? 0
              : (curIdx + step + filteredScannerRows.length) % filteredScannerRows.length;
          selectTickerClean(filteredScannerRows[nextIdx].symbol);
        }
      } else if (key === 'escape') {
        setFocusChart(false);
        setLimitPriceInput('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isA, filteredScannerRows, activeSymbol, selectTickerClean]);
  const [editRiskTarget, setEditRiskTarget] = useState<{
    symbol: string;
    name: string;
    sl: string;
    tp: string;
    trail: string;
  } | null>(null);
  const [editOrderTarget, setEditOrderTarget] = useState<{
    id: string;
    symbol: string;
    name: string;
    limitPrice: string;
    sl: string;
    tp: string;
  } | null>(null);
  const [confirmQuickKey, setConfirmQuickKey] = useState<string | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armQuickAction = useCallback((key: string, action: () => void) => {
    if (confirmQuickKey === key) {
      setConfirmQuickKey(null);
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      action();
      return;
    }
    setConfirmQuickKey(key);
    if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    confirmTimerRef.current = setTimeout(() => setConfirmQuickKey(null), 4000);
  }, [confirmQuickKey]);

  const liveAtr14Pct = useMemo(() => {
    if (typeof activeTicker?.atr14Pct === 'number' && activeTicker.atr14Pct > 0) {
      return activeTicker.atr14Pct;
    }
    if (klineState.bars.length < 15) return null;
    const tail = klineState.bars.slice(-15);
    const refPx = activeTicker?.price && activeTicker.price > 0 ? activeTicker.price : tail[tail.length - 1].close;
    if (refPx <= 0) return null;
    let trSum = 0;
    for (let i = 1; i < tail.length; i++) {
      const prevC = tail[i - 1].close;
      const tr = Math.max(tail[i].high - tail[i].low, Math.abs(tail[i].high - prevC), Math.abs(tail[i].low - prevC));
      trSum += tr;
    }
    return Number((((trSum / 14) / refPx) * 100).toFixed(2));
  }, [activeTicker, klineState.bars]);

  const chartOverlays = useMemo(() => {
    const pLim = orderType === 'LIMIT' ? Number(limitPriceInput) : 0;
    const pSl = Number(slPriceInput);
    const pTp = Number(tpPriceInput);
    const curOrders = (isA ? summary?.pendingOrders : activeGlobalSummary?.pendingOrders) ?? [];
    const workingLines = curOrders
      .filter((o) => o.symbol === activeSymbol && o.status === 'WORKING' && typeof o.limitPrice === 'number' && o.limitPrice > 0)
      .map((o) => ({
        price: o.limitPrice!,
        label: o.side === 'BUY' || o.side === 'BUY_LONG' || o.side === 'COVER_SHORT' ? '挂买' : '挂卖',
        isBuy: o.side === 'BUY' || o.side === 'BUY_LONG' || o.side === 'COVER_SHORT',
      }));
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
      workingOrders: workingLines,
    };
  }, [isA, summary?.pendingOrders, activeGlobalSummary?.pendingOrders, activeSymbol, activePositionA, activePositionGlobal, orderType, limitPriceInput, slPriceInput, tpPriceInput]);

  // Signal Inspector & Real Cross-Sectional Z-Score Distribution
  const alphaPack = useMemo<{
    report: InstitutionalAlphaReport | null;
    zScores: number[];
  }>(() => {
    if (activeTicker?.alphaReport) {
      const zList = scannerRows
        .map((r) => r.alphaReport?.compositeZ)
        .filter((z): z is number => typeof z === 'number' && Number.isFinite(z));
      return { report: activeTicker.alphaReport, zScores: zList };
    }
    if (!activeTicker || klineState.bars.length < 15) {
      return { report: null, zScores: [] };
    }
    const stockInfo = quantPool?.stocks.find((s) => s.tsCode === activeTicker.symbol);
    const activeCloses = klineState.bars.map((b) => b.close);
    const activeVols = klineState.bars.map((b) => b.volume ?? 0);
    const peerItems = (quantPool?.stocks ?? [])
      .filter((s) => s.tsCode !== activeTicker.symbol && s.price > 0)
      .slice(0, 48)
      .map((s) => {
        const prevPx = s.price / (1 + (s.changePct || 0) / 100);
        const series =
          Array.isArray(s.recentCloses) && s.recentCloses.length >= 15
            ? s.recentCloses
            : [prevPx > 0 ? prevPx : s.price, s.price];
        return {
          symbol: s.tsCode,
          closes: series,
          changePct: s.changePct,
          atr14Pct: s.atr14Pct ?? null,
          flowSignal: s.mainNetYi,
          sector: s.sector,
          peTtm: s.peTtm ?? null,
          pb: s.pb ?? null,
          roePct: s.roePct ?? null,
          feeBps: 10,
          carryBps: 0,
        };
      });
    const map = evaluateCrossSectionalAlpha({
      items: [
        {
          symbol: activeTicker.symbol,
          closes: activeCloses,
          volumes: activeVols,
          changePct: activeTicker.changePct,
          atr14Pct: liveAtr14Pct,
          flowSignal: stockInfo?.mainNetYi ?? 0,
          sector: stockInfo?.sector ?? activeTicker.subLabel,
          peTtm: stockInfo?.peTtm ?? null,
          pb: stockInfo?.pb ?? null,
          roePct: stockInfo?.roePct ?? null,
          feeBps: 10,
          carryBps: 0,
        },
        ...peerItems,
      ],
    });
    const zList = Array.from(map.values())
      .map((rep) => rep.compositeZ)
      .filter((z) => Number.isFinite(z));
    return {
      report: map.get(activeTicker.symbol) ?? null,
      zScores: zList,
    };
  }, [activeTicker, klineState.bars, quantPool, liveAtr14Pct, scannerRows]);
  const activeAlphaReport = alphaPack.report;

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
  const [capitalCurrency, setCapitalCurrency] = useState<
    'CNY' | 'HKD' | 'USD' | 'USDT' | 'JPY' | 'KRW' | 'TWD'
  >('CNY');
  const [resetAck, setResetAck] = useState(false);
  const [flattenConfirm, setFlattenConfirm] = useState(false);

  // Market Scan Temperature Stats for Holo Hero HUD
  const marketScanStats = useMemo(() => {
    let longCount = 0;
    let shortCount = 0;
    let neutralCount = 0;
    for (const r of scannerRows) {
      if (r.sideBias === 'LONG') longCount += 1;
      else if (r.sideBias === 'SHORT') shortCount += 1;
      else neutralCount += 1;
    }
    return {
      longCount,
      shortCount,
      neutralCount,
      totalCount: scannerRows.length,
    };
  }, [scannerRows]);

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
        const resolvedSide =
          aMarginMode === 'SHORT_LENDING'
            ? aSide === 'SELL'
              ? 'COVER_SHORT'
              : 'SHORT_OPEN'
            : aSide;
        const resolvedLev =
          aMarginMode === 'FINANCING'
            ? Math.max(1, Math.min(2, aLeverage))
            : aMarginMode === 'SHORT_LENDING'
              ? Math.max(1, Math.min(1.5, aLeverage))
              : 1;
        const isOpeningA = resolvedSide === 'BUY' || resolvedSide === 'SHORT_OPEN';
        const hasExplicit = hasInputText && Number.isFinite(explicitShares) && explicitShares >= 100;
        const budgetYuan = hasExplicit ? undefined : (cash * allocPct) / 100;
        const closeable = activePositionA
          ? activePositionA.positionSide === 'SHORT'
            ? activePositionA.shares
            : getSellableShares(activePositionA, summary?.todayDate ?? '')
          : 0;
        const closeShares = hasExplicit
          ? explicitShares
          : allocPct >= 99
            ? closeable
            : Math.max(100, Math.floor((closeable * allocPct) / 100 / 100) * 100);

        const clientOrderId = createClientOrderId('cli-A');
        const res = await fetch('/api/paper/trade', {
          signal: AbortSignal.timeout(30_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'PLACE_ORDER',
            clientOrderId,
            tsCode: activeTicker.symbol,
            side: resolvedSide,
            marginMode: aMarginMode,
            leverage: resolvedLev,
            orderType,
            twapSlices,
            trailingCallbackPct:
              orderType === 'TRAILING_STOP' ? Number(trailingCallbackInput) || 2.5 : undefined,
            budgetYuan: isOpeningA && !hasExplicit ? budgetYuan : undefined,
            shares: !isOpeningA || hasExplicit ? closeShares : undefined,
            limitPrice: orderType === 'LIMIT' ? limitPx : undefined,
            stopLossPrice: Number.isFinite(slPx) && slPx > 0 ? slPx : undefined,
            takeProfitPrice: Number.isFinite(tpPx) && tpPx > 0 ? tpPx : undefined,
            sector: activeTicker.subLabel,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '委托提交失败');
        const execVerb =
          resolvedSide === 'SHORT_OPEN'
            ? '融券卖出'
            : resolvedSide === 'COVER_SHORT'
              ? '买券还券'
              : resolvedSide === 'SELL'
                ? '卖出'
                : aMarginMode === 'FINANCING'
                  ? `融资买入(${resolvedLev}x)`
                  : '买入';
        pushToast(
          true,
          json.queued
            ? orderType === 'TWAP'
              ? `TWAP 拆单已启动（首片已成交，共 ${twapSlices} 片）：${activeTicker.name}`
              : `限价单已挂入 OMS 队列：${activeTicker.name} @ ¥${limitPx}`
            : `成交执行：${execVerb} ${activeTicker.name}`
        );
        setOrderFlashSeq((n) => n + 1);
        await onRefresh();
      } else {
        const cashRmb = activeGlobalSummary?.cashRmb ?? 0;
        const hasInputText = exactSharesInput.trim() !== '';
        const explicitMarginNative = Number(exactSharesInput);
        const explicitMarginRmb = marketNativeToRmb(
          explicitMarginNative,
          activeMarketTab,
          globalFeeds?.fx
        );
        const minGlobalMarginRmb = Math.min(2000, Math.max(500, cashRmb * 0.08));
        if (hasInputText && (!Number.isFinite(explicitMarginNative) || explicitMarginRmb < minGlobalMarginRmb)) {
          pushToast(
            false,
            `保证金金额需 ≥ ${fmtMarketMoney(minGlobalMarginRmb)}（留空则按上方比例下单）`
          );
          setOrderBusy(false);
          return;
        }
        const hasExplicitMargin =
          hasInputText && Number.isFinite(explicitMarginNative) && explicitMarginRmb >= minGlobalMarginRmb;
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

        const clientOrderId = createClientOrderId(`cli-${activeMarketTab}`);
        const res = await fetch('/api/paper/global', {
          signal: AbortSignal.timeout(30_000),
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
            leverage: effectiveLeverage,
            marginBudgetRmb: !isClosingOpp
              ? hasExplicitMargin
                ? explicitMarginRmb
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
          signal: AbortSignal.timeout(30_000),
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
          signal: AbortSignal.timeout(30_000),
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

  const handleEditOrderSave = async () => {
    if (!editOrderTarget || orderBusy) return;
    setOrderBusy(true);
    try {
      const lim = Number(editOrderTarget.limitPrice);
      const sl = Number(editOrderTarget.sl);
      const tp = Number(editOrderTarget.tp);
      const res = await fetch(isA ? '/api/paper/trade' : '/api/paper/global', {
        signal: AbortSignal.timeout(30_000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'EDIT_ORDER',
          ...(isA ? {} : { market: activeMarketTab }),
          orderId: editOrderTarget.id,
          ...(Number.isFinite(lim) && lim > 0 ? { limitPrice: lim } : {}),
          stopLossPrice: Number.isFinite(sl) && sl > 0 ? sl : 0,
          takeProfitPrice: Number.isFinite(tp) && tp > 0 ? tp : 0,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '改单失败');
      if (isA) await onRefresh();
      else await onRefreshGlobal(false);
      pushToast(true, `已完成委托改单：${editOrderTarget.name}`);
      setEditOrderTarget(null);
    } catch (err) {
      pushToast(false, err instanceof Error ? err.message : '改单失败');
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
          signal: AbortSignal.timeout(30_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'TOGGLE_POSITION_OWNER', tsCode: symbol, owner: nextOwner }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '切换托管状态失败');
        await onRefresh();
      } else {
        const res = await fetch('/api/paper/global', {
          signal: AbortSignal.timeout(30_000),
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

  const handleClosePositionForMarket = async (
    targetMarket: AllMarketTabId,
    symbol: string,
    fraction: number,
    positionSide?: 'LONG' | 'SHORT'
  ) => {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      if (targetMarket === 'A') {
        const res = await fetch('/api/paper/trade', {
          signal: AbortSignal.timeout(30_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'CLOSE_POSITION', tsCode: symbol, fraction, positionSide }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '平仓失败');
        pushToast(true, `已提交平仓 ${symbol} (${Math.round(fraction * 100)}%)`);
        setOrderFlashSeq((n) => n + 1);
        await onRefresh();
      } else {
        const res = await fetch('/api/paper/global', {
          signal: AbortSignal.timeout(30_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'CLOSE_POSITION',
            market: targetMarket,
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

  const handleClosePosition = (symbol: string, fraction: number, positionSide?: 'LONG' | 'SHORT') =>
    handleClosePositionForMarket(activeMarketTab, symbol, fraction, positionSide);

  const handleReverseGlobal = async (symbol: string) => {
    if (isA || orderBusy) return;
    setOrderBusy(true);
    try {
      const res = await fetch('/api/paper/global', {
        signal: AbortSignal.timeout(30_000),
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

  const handleCancelOrderForMarket = async (
    targetMarket: AllMarketTabId,
    orderId: string
  ) => {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      if (targetMarket === 'A') {
        const res = await fetch('/api/paper/trade', {
          signal: AbortSignal.timeout(30_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'CANCEL_ORDER', orderId }),
        });
        if (!res.ok) throw new Error('撤单失败');
        await onRefresh();
      } else {
        const res = await fetch('/api/paper/global', {
          signal: AbortSignal.timeout(30_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'CANCEL_ORDER',
            market: targetMarket,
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

  const handleCancelOrder = (orderId: string) =>
    handleCancelOrderForMarket(activeMarketTab, orderId);

  const handleFlattenAll = async () => {
    if (orderBusy) return;
    setOrderBusy(true);
    setFlattenConfirm(false);
    try {
      if (isA) {
        const res = await fetch('/api/paper/trade', {
          signal: AbortSignal.timeout(30_000),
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
          signal: AbortSignal.timeout(30_000),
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

  const getCurrencyRateToCny = (cur: string): number => {
    switch (cur) {
      case 'USDT':
        return globalFeeds?.fx.USDT_CNY ?? 7.25;
      case 'USD':
        return globalFeeds?.fx.USD_CNY ?? 7.25;
      case 'HKD':
        return globalFeeds?.fx.HKD_CNY ?? 0.92;
      case 'JPY':
        return globalFeeds?.fx.JPY_CNY ?? 0.048;
      case 'KRW':
        return globalFeeds?.fx.KRW_CNY ?? 0.0052;
      case 'TWD':
        return globalFeeds?.fx.TWD_CNY ?? 0.225;
      default:
        return 1;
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
      const rate = isA ? 1 : getCurrencyRateToCny(capitalCurrency);
      const rawAmount = Math.round(val * 10_000);
      const amountRmb = Math.round(rawAmount * rate);

      if (capitalModal === 'reset') {
        const capRmb = isA ? rawAmount : amountRmb;
        const res = isA
          ? await onResetAccount(capRmb)
          : await onResetGlobalAccount(activeMarketTab, capRmb);
        if (!res.ok) throw new Error(res.error || '重置失败');
        pushToast(
          true,
          `账户本金已重置为 ${isA ? fmtRmb(capRmb) : `${getCurrencySymbolByCode(capitalCurrency)}${rawAmount.toLocaleString('en-US')}`}`
        );
      } else if (capitalModal === 'deposit' || capitalModal === 'withdraw') {
        if (isA && onAdjustPaperCapital) {
          const res = await onAdjustPaperCapital(capitalModal, rawAmount);
          if (!res.ok) throw new Error(res.error || '资金调整失败');
        } else if (!isA && onAdjustGlobalCapital) {
          const res = await onAdjustGlobalCapital(capitalModal, activeMarketTab, {
            currency: capitalCurrency,
            rawAmount,
            amountRmb,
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
  const curKillSwitch = isA
    ? summary?.riskControls?.killSwitchActive
    : activeGlobalSummary?.riskControls?.killSwitchActive;

  const maxLevForMarket = isA
    ? aMarginMode === 'FINANCING'
      ? 2
      : aMarginMode === 'SHORT_LENDING'
        ? 1.5
        : 1
    : Math.max(
        1,
        activeTicker?.exchangeMaxLeverage ?? GLOBAL_MARKET_META[activeMarketTab].maxLeverage
      );
  const effectiveLeverage = isA
    ? aMarginMode === 'FINANCING'
      ? Math.max(1, Math.min(2, aLeverage))
      : aMarginMode === 'SHORT_LENDING'
        ? Math.max(1, Math.min(1.5, aLeverage))
        : 1
    : Math.max(1, Math.min(maxLevForMarket, leverage));
  const leveragePresets = useMemo(() => {
    if (isA) return aMarginMode === 'FINANCING' ? [1, 1.5, 2] : aMarginMode === 'SHORT_LENDING' ? [1, 1.5] : [1];
    const base =
      maxLevForMarket <= 5
        ? [1, 2, 3, maxLevForMarket]
        : maxLevForMarket <= 20
          ? [1, 3, 5, 10, maxLevForMarket]
          : [1, 5, 10, 20, 50, maxLevForMarket];
    return Array.from(new Set(base.filter((v) => v >= 1 && v <= maxLevForMarket))).sort(
      (a, b) => a - b
    );
  }, [isA, aMarginMode, maxLevForMarket]);
  const isClosingMode = isA
    ? aSide === 'SELL'
    : Boolean(activePositionGlobal && activePositionGlobal.side !== gSide);
  const explicitNum = Number(exactSharesInput);
  const hasExplicitNum = exactSharesInput.trim() !== '' && Number.isFinite(explicitNum) && explicitNum > 0;
  const estOrderRmb = isClosingMode
    ? isA
      ? (() => {
          if (!activePositionA || !activeTicker) return 0;
          const closeable =
            activePositionA.positionSide === 'SHORT'
              ? activePositionA.shares
              : getSellableShares(activePositionA, summary?.todayDate ?? '');
          const sh = hasExplicitNum
            ? Math.min(closeable, explicitNum)
            : allocPct >= 99
              ? closeable
              : Math.max(0, Math.floor((closeable * allocPct) / 100 / 100) * 100);
          return sh * activeTicker.price;
        })()
      : activePositionGlobal
        ? (activePositionGlobal.marginUsedRmb * allocPct) / 100
        : 0
    : hasExplicitNum
      ? isA
        ? explicitNum * (activeTicker?.price ?? 0)
        : marketNativeToRmb(explicitNum, activeMarketTab, globalFeeds?.fx)
      : (curCash * allocPct) / 100;

  const activeOrderGate = useMemo(() => {
    if (!activeTicker) return null;
    const px = activeTicker.price;
    const slNum = Number(slPriceInput);
    const hasSl = Number.isFinite(slNum) && slNum > 0;
    const estNotional = isClosingMode ? estOrderRmb : estOrderRmb * effectiveLeverage;
    const todayDateStr = summary?.todayDate ?? '';
    const todayRealized = isA
      ? (summary?.trades ?? [])
          .filter((t) => (!todayDateStr || t.date === todayDateStr) && typeof t.realizedPnl === 'number')
          .reduce((s, t) => s + (t.realizedPnl ?? 0), 0)
      : (activeGlobalSummary?.trades ?? [])
          .filter((t) => (!todayDateStr || t.date === todayDateStr) && typeof t.realizedPnlRmb === 'number')
          .reduce((s, t) => s + (t.realizedPnlRmb ?? 0), 0);
    return evaluatePreTradeGate({
      actor: 'MANUAL',
      isRiskReducing: isClosingMode,
      price: px,
      dataHealthy: activeTicker.dataHealthy ?? px > 0,
      orderNotionalRmb: estNotional,
      totalEquityRmb: curEquity || 1_000_000,
      todayRealizedPnlRmb: todayRealized,
      stopLossPrice: hasSl ? slNum : undefined,
      side: isA ? (aMarginMode === 'SHORT_LENDING' ? (aSide === 'SELL' ? 'BUY' : 'SHORT') : aSide) : gSide,
      leverage: effectiveLeverage,
      riskControls: isA ? summary?.riskControls : activeGlobalSummary?.riskControls,
    });
  }, [activeTicker, slPriceInput, isClosingMode, estOrderRmb, isA, aMarginMode, effectiveLeverage, summary, activeGlobalSummary, curEquity, aSide, gSide]);
  const estMmr =
    !isA && effectiveLeverage > 1
      ? Math.min(
          activeMarketTab === 'CRYPTO' || activeMarketTab === 'FUT' ? 0.08 : 0.15,
          0.35 / effectiveLeverage
        )
      : 0;
  const estLiqPx =
    !isA && activeTicker && activeTicker.price > 0 && effectiveLeverage > 1
      ? gSide === 'LONG'
        ? Math.max(0, activeTicker.price * (1 - 1 / effectiveLeverage + estMmr))
        : Math.max(
            activeTicker.price * 1.004,
            activeTicker.price * (1 + 1 / effectiveLeverage - estMmr)
          )
      : null;

  const tickerForStage = activeTicker
    ? { ...activeTicker, alphaReport: activeAlphaReport ?? activeTicker.alphaReport }
    : null;

  return (
    <section className="v6-stage-enter space-y-3 text-[13px] tabular-nums">
      {curKillSwitch && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/45 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200">
          <span>注意：当前市场已触发风控回撤熔断保护，系统暂停开新仓（你可以平仓或前往「策略与风控」解除）</span>
        </div>
      )}

      {/* Row 1: Video-Grade Tactical Command Strip + Bankroll / Curve / Price Cone */}
      <HoloHeroStage
        activeMarketTab={activeMarketTab}
        onMarketTabChange={onMarketTabChange}
        summaryA={summary}
        globalSummaries={globalSummaries}
        globalFeeds={globalFeeds}
        marketFlow={marketFlow}
        inTradingSession={inTradingSession}
        activeAutoEnabled={activeAutoEnabled}
        autopilotBusy={autopilotBusy || globalAutopilotBusy}
        countdownSec={countdownSec}
        autoIntervalSec={autoIntervalSec}
        onAutoIntervalChange={onAutoIntervalChange}
        focusedTicker={
          tickerForStage
            ? {
                symbol: tickerForStage.symbol,
                name: tickerForStage.name,
                price: tickerForStage.price,
                changePct: tickerForStage.changePct,
                score: tickerForStage.score,
                bias: tickerForStage.sideBias,
                alphaReport: tickerForStage.alphaReport ?? null,
              }
            : null
        }
        klineBars={klineState.bars}
        marketScanStats={marketScanStats}
        onSelectSymbol={(mkt, sym) => {
          if (mkt !== activeMarketTab) onMarketTabChange(mkt);
          selectTickerClean(sym);
        }}
        onPickSectorFilter={(sectorName) => {
          setScanFilter('ALL');
          setScanQuery(sectorName);
          pushToast(true, `已在左侧选股栏聚焦领涨板块「${sectorName}」`);
        }}
        onToggleAutopilot={() =>
          isA
            ? onToggleAutopilot(!activeAutoEnabled)
            : onToggleGlobalAutopilot(activeMarketTab, !activeAutoEnabled)
        }
        autopilotOnCount={autopilotOnCount}
        autopilotTotal={autopilotTotal}
        bulkAutopilotBusy={bulkAutopilotBusy}
        onToggleAllAutopilot={
          onToggleAllAutopilot
            ? () => {
                void onToggleAllAutopilot(autopilotOnCount < autopilotTotal);
              }
            : undefined
        }
        onRunSingleCycle={() =>
          isA ? onRunAutopilotOnce() : onRunGlobalAutopilot(activeMarketTab)
        }
        onRefreshAll={() => {
          if (isA) {
            void onRefresh();
            void refreshQuantPool(true);
          } else {
            void onRefreshGlobal(true);
          }
        }}
        onOpenCapitalModal={() => {
          const mktMeta = MARKET_CURRENCY_META[activeMarketTab];
          setCapitalCurrency(mktMeta.code);
          const defNative = mktMeta.depositPresetsNative[1] ?? mktMeta.depositPresetsNative[0] ?? 100_000;
          setCapitalWan(String(defNative / 10_000));
          setResetAck(false);
          setCapitalModal('deposit');
        }}
        onOpenOverviewModal={() => setShowOverview(true)}
        serverDaemon={serverDaemon}
        onToggleDaemon={onToggleDaemon}
        formatPrice={(px) => fmtSmartPx(px, activeTicker?.decimals ?? 2)}
      />

      {/* H5 Mobile Trading Sub-View Switcher (< xl) — Zero-CLS locked header slot */}
      <div className="v5-hud-panel space-y-2 rounded-xl p-2.5 xl:hidden">
        <div className="flex min-h-[24px] items-center justify-between gap-2 px-1">
          {tickerForStage ? (
            <>
              <div className="v6-data-reveal flex min-w-0 items-center gap-1.5">
                <strong className="truncate text-sm font-black text-white">
                  {tickerForStage.name}
                </strong>
                <span className="shrink-0 rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                  {tickerForStage.symbol}
                </span>
              </div>
              <div className="v6-data-reveal flex shrink-0 items-baseline gap-1.5 font-mono">
                <span className="text-sm font-black text-white">
                  {fmtSmartPx(tickerForStage.price, tickerForStage.decimals)}
                </span>
                <span
                  className={`text-xs font-bold ${
                    tickerForStage.changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {tickerForStage.changePct >= 0 ? '+' : ''}
                  {tickerForStage.changePct.toFixed(2)}%
                </span>
              </div>
            </>
          ) : (
            <div className="flex w-full items-center justify-between gap-2">
              <div className="h-4 w-32 rounded v6-skeleton" />
              <div className="h-4 w-24 rounded v6-skeleton" />
            </div>
          )}
        </div>
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#070b14] p-1 text-xs">
          {(
            [
              { id: 'chart', label: 'K线决策' },
              { id: 'ticket', label: '委托下单' },
              { id: 'watch', label: `选股(${filteredScannerRows.length})` },
              { id: 'book', label: '盘口逐笔' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobilePane(tab.id)}
              className={`h-9 cursor-pointer whitespace-nowrap rounded-lg px-1 font-bold transition ${
                mobilePane === tab.id
                  ? 'bg-sky-500/28 text-white ring-1 ring-sky-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main 3/4-Column Execution Workbench (1280px 3-Col spacious chart | 1536px+ 4-Col with L2 Orderbook) */}
      <div
        className={`grid grid-cols-1 items-stretch gap-3 ${
          focusChart
            ? 'xl:grid-cols-[minmax(0,1fr)_300px] 2xl:grid-cols-[minmax(0,1fr)_256px_316px]'
            : 'xl:grid-cols-[272px_minmax(0,1fr)_296px] 2xl:grid-cols-[296px_minmax(0,1fr)_248px_310px]'
        }`}
      >
        {!focusChart && (
          <div
            className={`v5-hud-panel min-w-0 overflow-hidden rounded-xl p-3.5 ${
              mobilePane === 'watch' ? 'block h-[66dvh] min-h-[420px]' : 'hidden'
            } xl:block xl:h-[760px]`}
          >
            <HoloWatchlistRail
              rows={filteredScannerRows}
              totalUniverseCount={quantPool?.stats?.rawUniverseCount ?? null}
              healthyCount={scannerRows.filter((r) => r.dataHealthy).length}
              isA={isA}
              activeSymbol={activeSymbol}
              pinnedSymbols={pinnedSymbols}
              scanQuery={scanQuery}
              onScanQueryChange={setScanQuery}
              scanFilter={scanFilter}
              onScanFilterChange={setScanFilter}
              visibleLimit={scannerVisibleLimit}
              onExpandMore={() => setScannerVisibleLimit((n) => n + 200)}
              onExpandAll={() => setScannerVisibleLimit(filteredScannerRows.length)}
              loading={isA ? !quantPool : !globalFeeds}
              fullSearchLoading={fullSearchLoading}
              onSelectSymbol={(sym) => {
                selectTickerClean(sym);
                setMobilePane('chart');
              }}
              onTogglePin={togglePinSymbol}
              formatPrice={fmtSmartPx}
              docked
            />
          </div>
        )}

        <div
          className={`min-w-0 overflow-hidden ${
            mobilePane === 'chart' ? 'block min-h-[480px]' : 'hidden'
          } xl:block xl:h-[760px]`}
        >
          <HoloAnalysisStage
            ticker={tickerForStage}
            onStepTicker={handleStepTicker}
            isA={isA}
            activeMarketTab={activeMarketTab}
            focusChart={focusChart}
            onToggleFocusChart={() => setFocusChart((v) => !v)}
            pricePulse={pricePulse}
            bars={klineState.bars}
            loadingBars={klineState.loading}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            fqt={fqt}
            onFqtChange={setFqt}
            prevClose={klineState.prevClose}
            quoteSnapshot={
              isA && quoteSnapshotState.key === `${activeMarketTab}:${activeSymbol}`
                ? quoteSnapshotState.snap
                : null
            }
            onPickPriceFromChart={(px) => {
              setOrderType('LIMIT');
              setLimitPriceInput(String(px));
              setMobilePane('ticket');
              pushToast(true, `已从主图点选价位 ${fmtSmartPx(px, activeTicker?.decimals ?? 2)} 填入限价`);
            }}
            onOpenAlertForTicker={(t) =>
              onOpenAlertDrawer?.({
                market: activeMarketTab,
                symbol: t.symbol,
                name: t.name,
                currentPrice: t.price,
              })
            }
            markers={chartMarkers}
            overlays={chartOverlays}
            aStockFundamental={
              isA && activeTicker
                ? quantPool?.stocks.find((s) => s.tsCode === activeTicker.symbol) ?? null
                : null
            }
            preOpenPlan={preOpenPlan}
            globalMacroLine={!isA ? globalFeeds?.drivers[activeMarketTab]?.macroLine : undefined}
            newsItems={marketNews?.items}
            unusualAlerts={marketNews?.unusualAlerts}
            leverage={effectiveLeverage}
            onApplySuggestedExits={(sl, tp) => {
              setSlPriceInput(String(sl));
              setTpPriceInput(String(tp));
              if (orderType === 'MARKET') setOrderType('BRACKET');
              setMobilePane('ticket');
              pushToast(true, '已将建议止损止盈价填入右侧下单台');
            }}
            onOpenDeepResearch={() => {
              if (!activeTicker) return;
              if (activeTicker.isAssetEtf && onOpenEtfDrawer) {
                onOpenEtfDrawer(activeTicker.symbol);
              } else {
                onOpenDeepStock(activeTicker.symbol);
              }
            }}
            formatPrice={fmtSmartPx}
          />
        </div>

        {/* Dedicated Column 3: Standalone Full-Height L2 Orderbook & Large-Order Tape (2xl+ or mobile book tab) */}
        <div
          className={`min-w-0 overflow-hidden ${
            mobilePane === 'book' ? 'block h-[62dvh] min-h-[420px]' : 'hidden'
          } 2xl:block 2xl:h-[760px]`}
        >
          <OrderbookLadderPanel
            market={activeMarketTab}
            symbol={tickerForStage?.symbol ?? ''}
            lastPrice={tickerForStage?.price ?? 0}
            changePct={tickerForStage?.changePct ?? 0}
            decimals={tickerForStage?.decimals ?? 2}
            atrPct={liveAtr14Pct}
            entryPrice={
              activePositionA?.avgCost ?? activePositionGlobal?.avgEntryPrice ?? null
            }
            canSellForT={Boolean(activePositionA || activePositionGlobal)}
            inTradingSession={activeMarketSessionOpen}
            onBookUpdate={(payload) => {
              if (
                payload.quoteSnapshot &&
                (!payload.symbol || payload.symbol.toUpperCase() === activeSymbol.toUpperCase())
              ) {
                setQuoteSnapshotState({
                  key: `${activeMarketTab}:${activeSymbol}`,
                  snap: payload.quoteSnapshot,
                });
              }
            }}
            onPickLimitPrice={(px, sideHint) => {
              setOrderType('LIMIT');
              setLimitPriceInput(String(px));
              if (isA) {
                setASide(sideHint === 'SELL' ? 'SELL' : 'BUY');
              } else {
                setGSide(sideHint === 'SELL' ? 'SHORT' : 'LONG');
              }
              setMobilePane('ticket');
              pushToast(true, `已填入限价 ${fmtSmartPx(px, tickerForStage?.decimals ?? 2)}`);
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
              setMobilePane('ticket');
              pushToast(
                true,
                mode === 'HIGH_SELL'
                  ? `已设半仓高抛价 ${fmtSmartPx(px, tickerForStage?.decimals ?? 2)}`
                  : `已设半仓低吸价 ${fmtSmartPx(px, tickerForStage?.decimals ?? 2)}`
              );
            }}
          />
        </div>

        {/* Dedicated Column 4: Clean Order Ticket */}
        <div
          className={`min-w-0 overflow-hidden ${
            mobilePane === 'ticket' ? 'block min-h-[480px]' : 'hidden'
          } xl:block xl:h-[760px]`}
        >
          <HoloOrderTicket
            activeMarketTab={activeMarketTab}
            isA={isA}
            ticker={tickerForStage}
            orderFlashSeq={orderFlashSeq}
            orderType={orderType}
            onOrderTypeChange={setOrderType}
            aSide={aSide}
            onASideChange={setASide}
            aMarginMode={aMarginMode}
            onAMarginModeChange={setAMarginMode}
            aLeverage={aLeverage}
            onALeverageChange={setALeverage}
            gSide={gSide}
            onGSideChange={setGSide}
            limitPriceInput={limitPriceInput}
            onLimitPriceChange={setLimitPriceInput}
            allocPct={allocPct}
            onAllocPctChange={setAllocPct}
            exactSharesInput={exactSharesInput}
            onExactSharesChange={setExactSharesInput}
            twapSlices={twapSlices}
            onTwapSlicesChange={setTwapSlices}
            leverage={effectiveLeverage}
            maxLevForMarket={maxLevForMarket}
            leveragePresets={leveragePresets}
            onLeverageChange={setLeverage}
            slPriceInput={slPriceInput}
            onSlPriceChange={setSlPriceInput}
            tpPriceInput={tpPriceInput}
            onTpPriceChange={setTpPriceInput}
            trailingCallbackInput={trailingCallbackInput}
            onTrailingCallbackChange={setTrailingCallbackInput}
            liveAtr14Pct={liveAtr14Pct}
            curCash={curCash}
            curEquity={curEquity}
            estOrderRmb={estOrderRmb}
            estLiqPx={estLiqPx}
            isClosingMode={isClosingMode}
            summaryA={summary}
            summaryG={activeGlobalSummary}
            activePositionA={activePositionA}
            activePositionGlobal={activePositionGlobal}
            activeOrderGate={activeOrderGate}
            orderBusy={orderBusy}
            inTradingSession={inTradingSession}
            confirmQuickKey={confirmQuickKey}
            onArmQuickAction={armQuickAction}
            onClosePosition={handleClosePosition}
            onReverseGlobal={handleReverseGlobal}
            onPlaceOrder={handlePlaceOrder}
            onPushToast={pushToast}
            hideEmbeddedOrderbook
            formatPrice={fmtSmartPx}
            formatRmb={fmtMarketMoney}
            formatSignedRmb={fmtMarketSignedMoney}
          />
        </div>
      </div>

      {/* Row 3: AI Co-Pilot Real-Time Insights + Expanded Active-Position Blotter */}
      <AiCopilotStrip
        isA={isA}
        scannerRows={scannerRows}
        summaryA={summary}
        summaryG={activeGlobalSummary}
        marketLabel={isA ? 'A股' : GLOBAL_MARKET_META[activeMarketTab].shortLabel}
        onSelectSymbol={selectTickerClean}
        onPrepareOrder={(sym, sideHint) => {
          selectTickerClean(sym);
          if (isA) setASide('BUY');
          else setGSide(sideHint);
          setMobilePane('ticket');
          pushToast(true, `AI 副驾驶已聚焦 ${sym}，请在下单台核对参数`);
        }}
      />

      <HoloBottomAnalyticsRow
        isA={isA}
        summaryA={summary}
        summaryG={activeGlobalSummary}
        activeSymbol={activeSymbol}
        activeAlphaReport={activeAlphaReport}
        crossSectionZScores={alphaPack.zScores}
        preOpenPlan={preOpenPlan}
        liveAtr14Pct={liveAtr14Pct}
        orderBusy={orderBusy}
        confirmQuickKey={confirmQuickKey}
        onArmQuickAction={armQuickAction}
        onSelectSymbol={selectTickerClean}
        onAddPosition={(sym, sideHint) => {
          selectTickerClean(sym);
          if (isA) {
            if (sideHint === 'SHORT') {
              setAMarginMode('SHORT_LENDING');
            }
            setASide('BUY');
          } else {
            setGSide(sideHint === 'SHORT' ? 'SHORT' : 'LONG');
          }
          setOrderType('MARKET');
          setMobilePane('ticket');
          pushToast(true, `已选定 ${sym} 准备加仓委托，可在右上方下单台微调仓位`);
        }}
        onToggleOwner={handleTogglePositionOwner}
        onEditRisk={setEditRiskTarget}
        onEditOrder={(o) =>
          setEditOrderTarget({
            id: o.id,
            symbol: o.symbol,
            name: o.name,
            limitPrice: o.limitPrice ? String(o.limitPrice) : '',
            sl: o.stopLossPrice ? String(o.stopLossPrice) : '',
            tp: o.takeProfitPrice ? String(o.takeProfitPrice) : '',
          })
        }
        onClosePosition={handleClosePosition}
        onCancelOrder={handleCancelOrder}
        onOpenFlattenConfirm={() => setFlattenConfirm(true)}
        formatPrice={fmtSmartPx}
        formatRmb={fmtMarketMoney}
        formatSignedRmb={fmtMarketSignedMoney}
      />

      {/* 7-Pool Global Performance Overview Modal */}
      {showOverview &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setShowOverview(false)}
            className="vfx-modal-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="华尔街 8 市场联合战绩与净值归因"
              onClick={(e) => e.stopPropagation()}
              className="vfx-modal-enter max-h-[88vh] w-full max-w-6xl overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#0b0f17] p-4 shadow-2xl"
            >
              <div className="mb-3 flex items-center justify-between border-b border-white/[0.08] pb-2">
                <span className="text-sm font-bold text-white">华尔街 8 市场联合战绩与净值归因</span>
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
                fx={globalFeeds?.fx ?? null}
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
              role="dialog"
              aria-modal="true"
              aria-label="账户资金与本金管理"
              onClick={(e) => e.stopPropagation()}
              className="vfx-modal-enter max-h-[90dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#0d121c] p-4 text-xs shadow-2xl sm:p-5"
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

              {!isA && (
                <div className="flex flex-wrap gap-1.5">
                  {(
                    Array.from(
                      new Set([
                        MARKET_CURRENCY_META[activeMarketTab].code,
                        'CNY',
                        'USD',
                        'HKD',
                        'JPY',
                        'KRW',
                      ])
                    ) as Array<'CNY' | 'HKD' | 'USD' | 'USDT' | 'JPY' | 'KRW' | 'TWD'>
                  ).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCapitalCurrency(c)}
                      className={`min-w-[52px] flex-1 cursor-pointer rounded border py-1 font-mono ${
                        capitalCurrency === c
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-slate-300">
                  <label>
                    金额（单位：万 {isA ? 'CNY' : capitalCurrency}）
                  </label>
                  {!isA && Number(capitalWan) > 0 && (
                    <span className="font-mono text-[11px] text-amber-300">
                      折合 ≈ {fmtRmb(Number(capitalWan) * 10_000 * getCurrencyRateToCny(capitalCurrency))}
                    </span>
                  )}
                </div>
                <input
                  type="number"
                  value={capitalWan}
                  onChange={(e) => setCapitalWan(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-3 py-2 font-mono text-sm text-white focus:border-sky-400 focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {MARKET_CURRENCY_META[activeMarketTab].depositPresetsNative.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setCapitalCurrency(MARKET_CURRENCY_META[activeMarketTab].code);
                        setCapitalWan(String(preset / 10_000));
                      }}
                      className="cursor-pointer rounded border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-slate-300 hover:border-sky-400/50 hover:text-white"
                    >
                      {formatNativeMoney(preset, activeMarketTab, { compact: true })}
                    </button>
                  ))}
                  {!isA && Number(getMarketFxToCny(activeMarketTab, globalFeeds?.fx)) > 0 && (
                    <span className="ml-auto self-center font-mono text-[11px] text-slate-500">
                      1 {MARKET_CURRENCY_META[activeMarketTab].shortLabel} ≈ ¥
                      {getMarketFxToCny(activeMarketTab, globalFeeds?.fx).toFixed(4)}
                    </span>
                  )}
                </div>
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
              role="dialog"
              aria-modal="true"
              aria-label="确认紧急一键全平与撤单"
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
              role="dialog"
              aria-modal="true"
              aria-label="调整持仓条件止盈止损"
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

      {/* Edit Pending Working Order Modal */}
      {editOrderTarget &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setEditOrderTarget(null)}
            className="vfx-modal-backdrop fixed inset-0 z-[85] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="修改活动委托"
              onClick={(e) => e.stopPropagation()}
              className="vfx-modal-enter w-full max-w-sm space-y-3 rounded-2xl border border-white/[0.12] bg-[#0d121c] p-5 text-xs shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                <span className="text-sm font-bold text-white">
                  修改活动委托：{editOrderTarget.name} ({editOrderTarget.symbol})
                </span>
                <button
                  type="button"
                  onClick={() => setEditOrderTarget(null)}
                  className="rounded p-1 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div>
                <label className="mb-1 block text-sky-300">委托限价 (留空不改)</label>
                <input
                  type="number"
                  step="any"
                  value={editOrderTarget.limitPrice}
                  onChange={(e) =>
                    setEditOrderTarget((prev) => (prev ? { ...prev, limitPrice: e.target.value } : null))
                  }
                  placeholder="输入新的委托限价"
                  className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 py-1.5 font-mono text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-amber-300">附带止损 (SL)</label>
                  <input
                    type="number"
                    step="any"
                    value={editOrderTarget.sl}
                    onChange={(e) =>
                      setEditOrderTarget((prev) => (prev ? { ...prev, sl: e.target.value } : null))
                    }
                    placeholder="留空取消"
                    className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 py-1.5 font-mono text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-red-300">附带止盈 (TP)</label>
                  <input
                    type="number"
                    step="any"
                    value={editOrderTarget.tp}
                    onChange={(e) =>
                      setEditOrderTarget((prev) => (prev ? { ...prev, tp: e.target.value } : null))
                    }
                    placeholder="留空取消"
                    className="w-full rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 py-1.5 font-mono text-white focus:border-red-400 focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditOrderTarget(null)}
                  className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-slate-300"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={orderBusy}
                  onClick={handleEditOrderSave}
                  className="rounded-lg bg-sky-600 px-4 py-1.5 font-bold text-white hover:bg-sky-500"
                >
                  确认改单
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
          className={`vfx-toast-enter fixed bottom-20 left-3 right-3 z-[95] flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold shadow-2xl backdrop-blur-md sm:left-auto sm:right-5 lg:bottom-5 ${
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
