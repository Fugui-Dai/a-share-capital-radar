'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  CandlestickChart,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns2,
  ExternalLink,
  FileSpreadsheet,
  Flame,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { MarketNewsItem, UnusualAlertItem } from '@/app/api/market/news/route';
import type { OrderbookQuoteSnapshot } from '@/app/api/market/orderbook/route';
import type { ASharePoolStockItem } from '@/lib/eastmoney-etf';
import { formatArrowPct } from '@/lib/market-utils';
import {
  buildPlainAssetVerdict,
  computeAnalystIntelPacket,
  computeRealVolatilityCone,
  computeSignalEquilibriumTriangle,
} from '@/lib/plain-signal-translator';
import { computeFactorRadarProfile } from '@/lib/portfolio-telemetry';
import {
  buildThreeSecondDecision,
  detectStockTactics,
} from '@/lib/market-tactics-detector';
import type { ASharePreOpenPlan } from '@/lib/quant-trader';
import type { StockValuationResult } from '@/lib/stock-valuation';
import { LiveFlashNumber } from './LiveTickerValue';
import { ShimmerBlock } from './TelemetryLoader';
import TacticsGuideModal from './TacticsGuideModal';
import {
  QuantChartCanvas,
  type ChartExecutionMarker,
  type ChartFqt,
  type ChartPriceOverlay,
  type ChartTimeframe,
  type KlineBarInput,
} from './QuantChartCanvas';
import type { HoloTickerItem } from './HoloWatchlistRail';

interface HoloAnalysisStageProps {
  ticker: HoloTickerItem | null;
  onStepTicker?: (delta: -1 | 1) => void;
  isA: boolean;
  activeMarketTab?: string;
  focusChart?: boolean;
  onToggleFocusChart?: () => void;
  pricePulse: 'up' | 'down' | null;
  bars: KlineBarInput[];
  loadingBars: boolean;
  timeframe: ChartTimeframe;
  onTimeframeChange: (tf: ChartTimeframe) => void;
  fqt?: ChartFqt;
  onFqtChange?: (fqt: ChartFqt) => void;
  prevClose?: number | null;
  quoteSnapshot?: OrderbookQuoteSnapshot | null;
  onPickPriceFromChart?: (px: number) => void;
  onOpenAlertForTicker?: (ticker: HoloTickerItem) => void;
  markers: ChartExecutionMarker[];
  overlays?: ChartPriceOverlay;
  aStockFundamental?: ASharePoolStockItem | null;
  preOpenPlan?: ASharePreOpenPlan | null;
  globalMacroLine?: string;
  newsItems?: MarketNewsItem[];
  unusualAlerts?: UnusualAlertItem[];
  leverage?: number;
  onApplySuggestedExits: (slPrice: number, tpPrice: number) => void;
  onOpenDeepResearch: () => void;
  formatPrice: (px: number, dec: number) => string;
}

function fmtOptPct(v: number | null | undefined, digits = 1): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '--';
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

function fmtPlainPct(v: number | null | undefined, digits = 1): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '--';
  return `${v.toFixed(digits)}%`;
}

export default function HoloAnalysisStage({
  ticker,
  onStepTicker,
  isA,
  activeMarketTab = 'A',
  pricePulse,
  bars,
  loadingBars,
  timeframe,
  onTimeframeChange,
  fqt = 1,
  onFqtChange,
  prevClose = null,
  quoteSnapshot = null,
  onPickPriceFromChart,
  onOpenAlertForTicker,
  markers,
  overlays,
  aStockFundamental = null,
  preOpenPlan = null,
  globalMacroLine,
  newsItems = [],
  unusualAlerts = [],
  leverage = 1,
  onApplySuggestedExits,
  onOpenDeepResearch,
  formatPrice,
}: HoloAnalysisStageProps) {
  const [stageMode, setStageMode] = useState<'kline' | 'financials' | 'signals'>('kline');
  const [showTacticsGuide, setShowTacticsGuide] = useState(false);
  const [showQuantDetail, setShowQuantDetail] = useState(false);
  const [coneHoverIdx, setConeHoverIdx] = useState<number | null>(null);
  const [radarHoverAxis, setRadarHoverAxis] = useState<string | null>(null);
  const [finChartMetric, setFinChartMetric] = useState<'rev' | 'roe'>('rev');
  const [splitView, setSplitView] = useState(false);
  const defaultCompareSym = useMemo(() => {
    if (isA) return 'sh000300';
    if (activeMarketTab === 'CRYPTO') return 'ETH-USDT';
    if (activeMarketTab === 'HK') return '0700.HK';
    if (activeMarketTab === 'US') return 'QQQ';
    if (activeMarketTab === 'FUT') return 'NQ=F';
    return 'SPY';
  }, [isA, activeMarketTab]);
  const [compareSym, setCompareSym] = useState<string>('');
  const effectiveCompareSym = compareSym.trim() || defaultCompareSym;
  const [compareState, setCompareState] = useState<{
    key: string;
    bars: KlineBarInput[];
    loading: boolean;
  }>({ key: '', bars: [], loading: false });

  useEffect(() => {
    if (!splitView || stageMode !== 'kline' || !effectiveCompareSym) return;
    const reqKey = `${activeMarketTab}:${effectiveCompareSym}:${timeframe}`;
    const controller = new AbortController();
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      if (!cancelled) {
        setCompareState((prev) => ({ ...prev, key: reqKey, loading: true }));
      }
    });
    fetch(
      `/api/market/kline?market=${encodeURIComponent(activeMarketTab)}&symbol=${encodeURIComponent(
        effectiveCompareSym
      )}&tf=${timeframe}&fqt=1&limit=100`,
      { signal: controller.signal, cache: 'no-store' }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json?.ok && Array.isArray(json.bars)) {
          setCompareState({ key: reqKey, bars: json.bars as KlineBarInput[], loading: false });
        } else if (!cancelled) {
          setCompareState({ key: reqKey, bars: [], loading: false });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCompareState((prev) => ({ ...prev, loading: false }));
        }
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      controller.abort();
    };
  }, [splitView, stageMode, activeMarketTab, effectiveCompareSym, timeframe]);

  const [finState, setFinState] = useState<{
    tsCode: string;
    loading: boolean;
    valuation: StockValuationResult | null;
    error: string | null;
  }>({ tsCode: '', loading: false, valuation: null, error: null });

  const tickerSym = ticker?.symbol ?? '';
  const tickerPx = ticker?.price ?? 0;
  const tickerPxRef = useRef(tickerPx);
  const finCacheRef = useRef<Map<string, StockValuationResult | null>>(new Map());

  useEffect(() => {
    tickerPxRef.current = tickerPx;
  }, [tickerPx]);

  useEffect(() => {
    if (stageMode !== 'financials' || !isA || !tickerSym || ticker?.isAssetEtf) return;

    if (finCacheRef.current.has(tickerSym)) {
      const cached = finCacheRef.current.get(tickerSym) ?? null;
      const raf = requestAnimationFrame(() => {
        setFinState({ tsCode: tickerSym, loading: false, valuation: cached, error: null });
      });
      return () => cancelAnimationFrame(raf);
    }

    const controller = new AbortController();
    let cancelled = false;

    Promise.resolve().then(() => {
      if (!cancelled) {
        setFinState({ tsCode: tickerSym, loading: true, valuation: null, error: null });
      }
    });

    fetch(
      `/api/market/financials?tsCode=${encodeURIComponent(tickerSym)}&price=${encodeURIComponent(
        String(tickerPxRef.current)
      )}`,
      { signal: controller.signal }
    )
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || '财报获取失败');
        const val = (json.valuation as StockValuationResult | null) ?? null;
        if (val) finCacheRef.current.set(tickerSym, val);
        if (!cancelled) {
          setFinState({
            tsCode: tickerSym,
            loading: false,
            valuation: val,
            error: null,
          });
        }
      })
      .catch((err) => {
        if (cancelled || controller.signal.aborted) return;
        setFinState({
          tsCode: tickerSym,
          loading: false,
          valuation: null,
          error: err instanceof Error ? err.message : '暂无财报数据',
        });
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [stageMode, isA, tickerSym, ticker?.isAssetEtf]);

  const stockCatalysts = useMemo(() => {
    if (!ticker || !isA) {
      return { matchedAlerts: [] as UnusualAlertItem[], matchedNews: [] as MarketNewsItem[] };
    }
    const matchedAlerts = unusualAlerts
      .filter((a) => a.tsCode === ticker.symbol || a.name === ticker.name)
      .slice(0, 1);
    const matchedNews = newsItems
      .filter(
        (n) =>
          n.linkedTsCodes.includes(ticker.symbol) ||
          n.title.includes(ticker.name) ||
          n.summary.includes(ticker.name)
      )
      .slice(0, 1);
    return { matchedAlerts, matchedNews };
  }, [ticker, isA, unusualAlerts, newsItems]);

  const plainVerdict = useMemo(() => {
    if (!ticker) {
      return buildPlainAssetVerdict({ price: 0, dataHealthy: false });
    }
    return buildPlainAssetVerdict({
      price: ticker.price,
      changePct: ticker.changePct,
      rawScore: ticker.score,
      sideBias: ticker.sideBias,
      alphaReport: ticker.alphaReport,
      rsi14: ticker.rsi14,
      atr14Pct: ticker.atr14Pct,
      mainNetYi: aStockFundamental?.mainNetYi ?? ticker.mainNetYi ?? null,
      fundingRatePct: ticker.fundingRatePct,
      mlWinProbability: ticker.mlWinProbability,
      dataHealthy: ticker.dataHealthy,
      isAShare: isA,
      leverage,
    });
  }, [ticker, aStockFundamental, isA, leverage]);

  const intelPacket = useMemo(() => {
    if (!ticker) return null;
    const bullCat = stockCatalysts.matchedAlerts.filter((a) => a.direction === 'bull').length;
    const bearCat = stockCatalysts.matchedAlerts.filter((a) => a.direction === 'bear').length;
    return computeAnalystIntelPacket({
      price: ticker.price,
      changePct: ticker.changePct,
      score: ticker.score,
      sideBias: ticker.sideBias,
      bars,
      alphaReport: ticker.alphaReport,
      mainNetYi: aStockFundamental?.mainNetYi ?? ticker.mainNetYi ?? null,
      volumeRatio: aStockFundamental?.volumeRatio ?? null,
      peTtm: aStockFundamental?.peTtm ?? ticker.peTtm ?? null,
      roePct: aStockFundamental?.roePct ?? ticker.roePct ?? null,
      rsi14: ticker.rsi14,
      atr14Pct: ticker.atr14Pct,
      fundingRatePct: ticker.fundingRatePct,
      catalystCount: stockCatalysts.matchedAlerts.length + stockCatalysts.matchedNews.length,
      bullCatalystCount: bullCat + stockCatalysts.matchedNews.length,
      bearCatalystCount: bearCat,
      isHot: ticker.isHot,
      dataHealthy: ticker.dataHealthy,
    });
  }, [ticker, bars, aStockFundamental, stockCatalysts]);

  const volCone = useMemo(
    () =>
      computeRealVolatilityCone({
        bars,
        anchorPrice: ticker?.price ?? null,
        horizonSteps: 7,
      }),
    [bars, ticker?.price]
  );

  const threeSecDecision = useMemo(() => {
    if (!ticker || !ticker.dataHealthy || ticker.price <= 0) return null;
    const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
    const ma20 =
      bars.length >= 20
        ? bars.slice(-20).reduce((s, b) => s + b.close, 0) / 20
        : null;
    const hasSpikeAlert = stockCatalysts.matchedAlerts.some(
      (a) => a.typeCode === 8201 || a.typeCode === 8202 || a.typeCode === 8203
    );
    const tactic = detectStockTactics({
      price: ticker.price,
      open: quoteSnapshot?.open ?? latestBar?.open ?? null,
      high: quoteSnapshot?.high ?? latestBar?.high ?? null,
      low: quoteSnapshot?.low ?? latestBar?.low ?? null,
      prevClose: quoteSnapshot?.prevClose ?? prevClose ?? null,
      changePct: ticker.changePct,
      rangePositionPct: intelPacket?.priceStructure?.rangePositionPct ?? null,
      mainNetYi: aStockFundamental?.mainNetYi ?? ticker.mainNetYi ?? null,
      volumeRatio: aStockFundamental?.volumeRatio ?? null,
      hasSpikeAlert,
      aboveMa20: ma20 !== null ? ticker.price >= ma20 : ticker.changePct > 0,
    });
    const curLimitStatus = quoteSnapshot?.limitStatus ?? 'NORMAL';
    return buildThreeSecondDecision({
      price: ticker.price,
      supportPrice: intelPacket?.priceStructure?.support20d ?? null,
      resistancePrice: intelPacket?.priceStructure?.resistance20d ?? null,
      stopLossPrice: plainVerdict.stopLossPrice,
      takeProfitPrice: plainVerdict.takeProfitPrice,
      tactic,
      isLimitUp: curLimitStatus === 'ONE_WORD_UP' || curLimitStatus === 'LIMIT_UP',
      isLimitDown: curLimitStatus === 'ONE_WORD_DOWN' || curLimitStatus === 'LIMIT_DOWN',
    });
  }, [
    ticker,
    bars,
    quoteSnapshot,
    prevClose,
    intelPacket,
    aStockFundamental,
    stockCatalysts,
    plainVerdict,
  ]);

  const factorRadar = useMemo(
    () =>
      computeFactorRadarProfile({
        alphaReport: ticker?.alphaReport ?? null,
        fallback: {
          changePct: ticker?.changePct ?? null,
          roePct: aStockFundamental?.roePct ?? ticker?.roePct ?? null,
          mainNetYi: aStockFundamental?.mainNetYi ?? ticker?.mainNetYi ?? null,
          atr14Pct: ticker?.atr14Pct ?? null,
          peTtm: aStockFundamental?.peTtm ?? ticker?.peTtm ?? null,
          score: ticker?.score ?? null,
        },
      }),
    [ticker, aStockFundamental]
  );

  const signalTriangle = useMemo(() => {
    const axisMap = new Map(factorRadar.axes.map((ax) => [ax.key, ax.portfolioScore]));
    const flowScore = axisMap.get('flow') ?? 50;
    const trendScore = axisMap.get('momentum') ?? 50;
    const riskScore = Math.round(
      ((axisMap.get('stability') ?? 50) +
        (axisMap.get('quality') ?? 50) +
        (axisMap.get('valuation') ?? 50)) /
        3
    );
    return computeSignalEquilibriumTriangle({ flowScore, trendScore, riskScore });
  }, [factorRadar.axes]);

  const alphaReport = ticker?.alphaReport ?? null;
  const activeValuation = finState.tsCode === tickerSym ? finState.valuation : null;
  const finLoading = finState.tsCode === tickerSym && finState.loading;
  const fmtPx = (px: number) => (ticker ? formatPrice(px, ticker.decimals) : px.toFixed(2));
  const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
  const tapeOpen = quoteSnapshot?.open ?? latestBar?.open ?? null;
  const tapeHigh = quoteSnapshot?.high ?? latestBar?.high ?? null;
  const tapeLow = quoteSnapshot?.low ?? latestBar?.low ?? null;
  const tapeTurnover = quoteSnapshot?.turnoverRatePct ?? aStockFundamental?.turnoverRate ?? null;
  const tapeVolRatio = quoteSnapshot?.volumeRatio ?? aStockFundamental?.volumeRatio ?? null;
  const tapeCommittee = quoteSnapshot?.committeeRatioPct ?? null;
  const tapeTotalMv = quoteSnapshot?.totalMvYi ?? null;
  const tapeFloatMv = quoteSnapshot?.floatMvYi ?? aStockFundamental?.circMvYi ?? null;
  const limitStatus = quoteSnapshot?.limitStatus ?? 'NORMAL';

  return (
    <div className="v5-hud-panel relative flex min-h-[460px] flex-col overflow-hidden rounded-xl p-3 sm:p-3.5 xl:h-full xl:min-h-0">
      {/* Header Bar (Fixed 2-row structure: Row 1 Quote Identity, Row 2 View & Action Toolbar — zero squeeze/overlap) */}
      <div className="mb-1.5 flex shrink-0 flex-col gap-1.5 border-b border-white/[0.08] pb-2">
        {/* Row 1: Ticker Stepper + Name + Code + Badges + Live Price (Zero-CLS locked 32px height) */}
        <div className="flex min-h-[32px] min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {onStepTicker && (
              <div className="inline-flex shrink-0 items-center rounded-lg bg-white/[0.04] p-0.5">
                <button
                  type="button"
                  onClick={() => onStepTicker(-1)}
                  title="上一只 (方向键 ↑)"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onStepTicker(1)}
                  title="下一只 (方向键 ↓)"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                ticker?.dataHealthy ? 'bg-emerald-400' : 'bg-red-400'
              }`}
            />
            <h3 className="min-w-0 truncate text-base font-black tracking-tight text-white">
              {ticker?.name ?? '请选择标的'}
            </h3>
            <span className="shrink-0 whitespace-nowrap rounded bg-white/[0.07] px-2 py-0.5 font-mono text-xs text-slate-300">
              {ticker?.symbol ?? '--'}
            </span>
            {limitStatus === 'ONE_WORD_UP' || limitStatus === 'LIMIT_UP' ? (
              <span className="shrink-0 whitespace-nowrap rounded border border-amber-400/50 bg-red-500/30 px-1.5 py-0.5 text-xs font-black text-amber-200">
                {limitStatus === 'ONE_WORD_UP' ? '一字涨停' : '涨停板'}
              </span>
            ) : limitStatus === 'ONE_WORD_DOWN' || limitStatus === 'LIMIT_DOWN' ? (
              <span className="shrink-0 whitespace-nowrap rounded border border-emerald-400/50 bg-emerald-500/25 px-1.5 py-0.5 text-xs font-black text-emerald-200">
                {limitStatus === 'ONE_WORD_DOWN' ? '一字跌停' : '跌停板'}
              </span>
            ) : null}
            {intelPacket && (
              <span
                className={`hidden shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-xs font-bold sm:inline-block ${
                  intelPacket.actionTag.tone === 'hot'
                    ? 'bg-red-500/20 text-red-200'
                    : intelPacket.actionTag.tone === 'long'
                      ? 'bg-sky-500/20 text-sky-200'
                      : intelPacket.actionTag.tone === 'value'
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : intelPacket.actionTag.tone === 'short'
                          ? 'bg-purple-500/20 text-purple-200'
                          : 'bg-white/[0.07] text-slate-300'
                }`}
              >
                {intelPacket.actionTag.label}
              </span>
            )}
            {ticker?.isHot && <Flame className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
          </div>

          <div
            className={`flex shrink-0 items-baseline gap-2 whitespace-nowrap rounded px-1.5 font-mono transition ${
              pricePulse === 'up' ? 'vfx-tick-up' : pricePulse === 'down' ? 'vfx-tick-down' : ''
            }`}
          >
            <span className="text-lg font-black text-white tabular-nums">
              {ticker ? (
                <LiveFlashNumber
                  value={ticker.price}
                  format={(n) => formatPrice(n, ticker.decimals)}
                />
              ) : (
                '--'
              )}
            </span>
            <span
              className={`text-xs font-bold tabular-nums ${
                (ticker?.changePct ?? 0) >= 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {ticker ? formatArrowPct(ticker.changePct, 2) : '--'}
            </span>
          </div>
        </div>

        {/* Row 2: View Mode Tabs + Action Controls (Single-line non-wrapping) */}
        <div className="flex min-w-0 flex-nowrap items-center justify-between gap-1.5 overflow-x-auto">
          {/* 3 Clear View Tabs */}
          <div className="inline-flex shrink-0 flex-nowrap rounded-lg bg-white/[0.05] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setStageMode('kline')}
              className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 font-bold transition ${
                stageMode === 'kline' ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <CandlestickChart className="h-3.5 w-3.5 shrink-0" />
              <span>K线行情</span>
            </button>
            <button
              type="button"
              onClick={() => setStageMode('financials')}
              className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 font-bold transition ${
                stageMode === 'financials'
                  ? 'bg-amber-500/25 text-amber-200'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
              <span>财报分析</span>
            </button>
            <button
              type="button"
              onClick={() => setStageMode('signals')}
              className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 font-bold transition ${
                stageMode === 'signals' ? 'bg-sky-500/25 text-sky-200' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              <span>信号参考</span>
            </button>
          </div>

          <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowQuantDetail((v) => !v)}
              className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold transition ${
                showQuantDetail ? 'bg-sky-500/25 text-white' : 'bg-white/[0.05] text-slate-300 hover:text-white'
              }`}
              title="查看多因子量化明细"
            >
              <Activity className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              {showQuantDetail ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
            </button>

            <button
              type="button"
              onClick={() => setSplitView((v) => !v)}
              title="开启/关闭双图同屏对比 (对比大盘或第二标的)"
              className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition ${
                splitView ? 'bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/45' : 'bg-white/[0.05] text-slate-300 hover:text-white'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5 shrink-0" />
              <span>分屏</span>
            </button>

            {ticker && onOpenAlertForTicker && (
              <button
                type="button"
                onClick={() => onOpenAlertForTicker(ticker)}
                title="为当前标的设置价格/异动预警"
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
              >
                <Bell className="h-3.5 w-3.5 shrink-0" />
                <span>预警</span>
              </button>
            )}

            {isA && ticker && (
              <button
                type="button"
                onClick={onOpenDeepResearch}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-sky-500/18 px-2.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/28"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                <span>完整F10</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* High-Density Institutional Ticker Tape Header (Zero-CLS fixed 34px slot) */}
      <div className="mb-2 flex min-h-[34px] shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-white/[0.06] bg-[#080c13] px-2.5 py-1 font-mono text-[13px] tabular-nums">
        {ticker ? (
          <div className="v6-data-reveal flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              <span className="text-slate-500">今开 </span>
              <strong className="text-slate-200">{tapeOpen ? fmtPx(tapeOpen) : '--'}</strong>
            </span>
            <span>
              <span className="text-slate-500">最高 </span>
              <strong className="text-red-300">{tapeHigh ? fmtPx(tapeHigh) : '--'}</strong>
            </span>
            <span>
              <span className="text-slate-500">最低 </span>
              <strong className="text-emerald-300">{tapeLow ? fmtPx(tapeLow) : '--'}</strong>
            </span>
            {isA ? (
              <>
                <span>
                  <span className="text-slate-500">涨停 </span>
                  <strong className="text-red-400">
                    {quoteSnapshot?.limitUpPrice ? fmtPx(quoteSnapshot.limitUpPrice) : '--'}
                  </strong>
                </span>
                <span>
                  <span className="text-slate-500">跌停 </span>
                  <strong className="text-emerald-400">
                    {quoteSnapshot?.limitDownPrice ? fmtPx(quoteSnapshot.limitDownPrice) : '--'}
                  </strong>
                </span>
                <span>
                  <span className="text-slate-500">换手 </span>
                  <strong className="text-slate-200">
                    {tapeTurnover !== null ? `${tapeTurnover.toFixed(2)}%` : '--'}
                  </strong>
                </span>
                <span>
                  <span className="text-slate-500">量比 </span>
                  <strong className={(tapeVolRatio ?? 0) >= 1.5 ? 'text-amber-300' : 'text-slate-200'}>
                    {tapeVolRatio !== null ? `${tapeVolRatio.toFixed(2)}x` : '--'}
                  </strong>
                </span>
                <span className="hidden sm:inline">
                  <span className="text-slate-500">委比 </span>
                  <strong
                    className={
                      tapeCommittee === null
                        ? 'text-slate-400'
                        : tapeCommittee >= 0
                          ? 'text-red-300'
                          : 'text-emerald-300'
                    }
                  >
                    {tapeCommittee !== null ? `${tapeCommittee >= 0 ? '+' : ''}${tapeCommittee.toFixed(1)}%` : '--'}
                  </strong>
                </span>
                <span className="hidden md:inline">
                  <span className="text-slate-500">总/流 </span>
                  <strong className="text-slate-200">
                    {tapeTotalMv ? `${Math.round(tapeTotalMv)}亿` : '--'}/
                    {tapeFloatMv ? `${Math.round(tapeFloatMv)}亿` : '--'}
                  </strong>
                </span>
              </>
            ) : (
              <>
                <span>
                  <span className="text-slate-500">ATR14 </span>
                  <strong className="text-amber-300">
                    {typeof ticker.atr14Pct === 'number' ? `${ticker.atr14Pct.toFixed(2)}%` : '--'}
                  </strong>
                </span>
                <span>
                  <span className="text-slate-500">RSI14 </span>
                  <strong className="text-sky-200">
                    {typeof ticker.rsi14 === 'number' ? ticker.rsi14.toFixed(1) : '--'}
                  </strong>
                </span>
                {typeof ticker.fundingRatePct === 'number' && (
                  <span>
                    <span className="text-slate-500">资金费率 </span>
                    <strong className={ticker.fundingRatePct >= 0 ? 'text-red-300' : 'text-emerald-300'}>
                      {ticker.fundingRatePct >= 0 ? '+' : ''}
                      {ticker.fundingRatePct.toFixed(4)}%
                    </strong>
                  </span>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="flex w-full items-center gap-3 overflow-hidden">
            <ShimmerBlock className="h-3.5 w-20" />
            <ShimmerBlock className="h-3.5 w-20" delayMs={50} />
            <ShimmerBlock className="h-3.5 w-20" delayMs={100} />
            <ShimmerBlock className="h-3.5 w-20" delayMs={150} />
            <ShimmerBlock className="hidden h-3.5 w-24 sm:block" delayMs={200} />
          </div>
        )}
      </div>

      {stageMode === 'kline' ? (
        <>
          {splitView && (
            <div className="mb-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-400/25 bg-sky-500/[0.06] px-2.5 py-1 text-[13px]">
              <span className="font-semibold text-sky-200">双图对比标的：</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {(isA
                  ? [
                      { sym: 'sh000300', label: '沪深300' },
                      { sym: 'sh000001', label: '上证指数' },
                      { sym: 'sz399006', label: '创业板指' },
                    ]
                  : activeMarketTab === 'CRYPTO'
                    ? [
                        { sym: 'BTC-USDT', label: 'BTC' },
                        { sym: 'ETH-USDT', label: 'ETH' },
                      ]
                    : [
                        { sym: 'QQQ', label: 'QQQ' },
                        { sym: 'SPY', label: 'SPY' },
                      ]
                ).map((preset) => (
                  <button
                    key={preset.sym}
                    type="button"
                    onClick={() => setCompareSym(preset.sym)}
                    className={`cursor-pointer rounded px-2 py-0.5 font-mono text-xs font-semibold ${
                      effectiveCompareSym === preset.sym
                        ? 'bg-sky-500/30 text-white'
                        : 'bg-white/[0.05] text-slate-300 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
                <input
                  type="text"
                  value={compareSym}
                  onChange={(e) => setCompareSym(e.target.value)}
                  placeholder={defaultCompareSym}
                  className="h-6 w-24 rounded border border-white/[0.12] bg-[#070b12] px-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
              </div>
            </div>
          )}
          <div className={`min-h-[300px] flex-1 overflow-hidden sm:min-h-[420px] ${splitView ? 'grid grid-cols-1 gap-2 lg:grid-cols-2' : ''}`}>
            <div className="min-h-0 h-full overflow-hidden">
              <QuantChartCanvas
                symbol={ticker ? `${ticker.name} (${ticker.symbol})` : '--'}
                bars={bars}
                markers={markers}
                overlays={overlays}
                livePrice={ticker?.price ?? null}
                prevClose={quoteSnapshot?.prevClose ?? prevClose}
                decimals={ticker?.decimals ?? 2}
                height={478}
                fillHeight
                loading={loadingBars}
                isA={isA}
                timeframe={timeframe}
                onTimeframeChange={onTimeframeChange}
                fqt={fqt}
                onFqtChange={onFqtChange}
                onPickPriceFromChart={onPickPriceFromChart}
                showIndicatorBar={!splitView}
              />
            </div>
            {splitView && (
              <div className="min-h-0 h-full overflow-hidden border-t border-white/[0.08] pt-1.5 lg:border-t-0 lg:border-l lg:pl-2 lg:pt-0">
                <QuantChartCanvas
                  symbol={`对比 · ${effectiveCompareSym}`}
                  bars={
                    compareState.key === `${activeMarketTab}:${effectiveCompareSym}:${timeframe}`
                      ? compareState.bars
                      : []
                  }
                  decimals={isA ? 2 : 2}
                  height={478}
                  fillHeight
                  loading={compareState.loading}
                  isA={isA}
                  timeframe={timeframe}
                  showIndicatorBar={false}
                />
              </div>
            )}
          </div>

          {/* 3-Second Main-Force Tactic & Buy/Sell Decision Strip (Zero-CLS locked 46px height) */}
          {ticker && threeSecDecision ? (
            <div
              className={`v6-data-reveal mt-2 flex min-h-[46px] shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                threeSecDecision.tone === 'danger'
                  ? 'border-emerald-400/35 bg-emerald-500/[0.08]'
                  : threeSecDecision.tone === 'opportunity'
                    ? 'border-red-400/35 bg-red-500/[0.08]'
                    : threeSecDecision.tone === 'caution'
                      ? 'border-amber-400/35 bg-amber-500/[0.08]'
                      : threeSecDecision.tone === 'trend'
                        ? 'border-sky-400/35 bg-sky-500/[0.08]'
                        : 'border-white/[0.08] bg-white/[0.03]'
              }`}
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <span
                  className={`shrink-0 whitespace-nowrap rounded px-2 py-0.5 font-black ${
                    threeSecDecision.tone === 'danger'
                      ? 'bg-emerald-500/25 text-emerald-200'
                      : threeSecDecision.tone === 'opportunity'
                        ? 'bg-red-500/25 text-red-200'
                        : threeSecDecision.tone === 'caution'
                          ? 'bg-amber-500/25 text-amber-200'
                          : threeSecDecision.tone === 'trend'
                            ? 'bg-sky-500/25 text-sky-200'
                            : 'bg-white/[0.1] text-slate-200'
                  }`}
                >
                  {threeSecDecision.actionLabel}
                </span>
                <span className="shrink-0 whitespace-nowrap rounded border border-white/[0.12] bg-black/25 px-1.5 py-0.5 text-[13px] font-bold text-slate-200">
                  手法：{threeSecDecision.tactic.name}
                </span>
                <span className="min-w-0 truncate text-[13px] text-slate-200">
                  {threeSecDecision.tactic.evidence} · {threeSecDecision.tactic.counterMove}
                </span>
              </div>
              <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
                {threeSecDecision.suggestedEntryPrice !== null &&
                  threeSecDecision.stopLossPrice !== null &&
                  threeSecDecision.takeProfitPrice !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        onPickPriceFromChart?.(threeSecDecision.suggestedEntryPrice!);
                        onApplySuggestedExits(
                          threeSecDecision.stopLossPrice!,
                          threeSecDecision.takeProfitPrice!
                        );
                      }}
                      title="自动把建议低吸限价、止损价和止盈价填入右侧下单票"
                      className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-sky-500/25 px-2.5 text-[13px] font-bold text-sky-100 ring-1 ring-sky-400/45 transition hover:bg-sky-500/35"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        一键填单 {formatPrice(threeSecDecision.suggestedEntryPrice, ticker.decimals)}
                      </span>
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setShowTacticsGuide(true)}
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-lg border border-white/[0.12] bg-white/[0.05] px-2 text-[13px] font-semibold text-slate-300 transition hover:bg-white/[0.1] hover:text-white"
                >
                  8大套路图鉴
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex min-h-[46px] shrink-0 items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <ShimmerBlock className="h-5 w-16 rounded" />
                <ShimmerBlock className="h-5 w-24 rounded" delayMs={60} />
                <ShimmerBlock className="hidden h-4 w-48 rounded sm:block" delayMs={120} />
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <ShimmerBlock className="h-7 w-24 rounded-lg" delayMs={150} />
                <ShimmerBlock className="h-7 w-20 rounded-lg" delayMs={190} />
              </div>
            </div>
          )}

          {/* 20D Support / Resistance & 1-Click Stop-Loss/Take-Profit Fill (Zero-CLS locked 52px height) */}
          <div className="mt-2.5 flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-xl bg-white/[0.03] px-3 py-2.5">
            {ticker && intelPacket?.priceStructure ? (
              <div className="v6-data-reveal min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">
                    20日支撑{' '}
                    <strong className="font-mono text-emerald-300">
                      {formatPrice(intelPacket.priceStructure.support20d, ticker.decimals)}
                    </strong>
                  </span>
                  <span className="truncate font-semibold text-sky-200">
                    区间位置 {intelPacket.priceStructure.rangePositionPct}% ·{' '}
                    {intelPacket.priceStructure.positionNote}
                  </span>
                  <span className="text-slate-400">
                    20日压力{' '}
                    <strong className="font-mono text-red-300">
                      {formatPrice(intelPacket.priceStructure.resistance20d, ticker.decimals)}
                    </strong>
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-slate-800/90">
                  <div
                    className="vfx-bar-fill h-full rounded-full bg-gradient-to-r from-emerald-400/75 via-sky-400 to-red-400/80"
                    style={{ width: `${Math.max(4, intelPacket.priceStructure.rangePositionPct)}%` }}
                  />
                </div>
              </div>
            ) : (
              <span className="text-xs text-slate-300">{plainVerdict.actionSummary}</span>
            )}

            {ticker &&
              plainVerdict.stopLossPrice !== null &&
              plainVerdict.takeProfitPrice !== null && (
                <button
                  type="button"
                  onClick={() =>
                    onApplySuggestedExits(
                      plainVerdict.stopLossPrice!,
                      plainVerdict.takeProfitPrice!
                    )
                  }
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500/20 px-3 text-xs font-bold text-sky-100 ring-1 ring-sky-400/45 transition hover:bg-sky-500/30"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>
                    一键填入止损 {formatPrice(plainVerdict.stopLossPrice, ticker.decimals)} / 止盈{' '}
                    {formatPrice(plainVerdict.takeProfitPrice, ticker.decimals)}
                  </span>
                </button>
              )}
          </div>
        </>
      ) : stageMode === 'financials' ? (
        /* Real A-Share Financial Report & Multi-Model Valuation */
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
          {!isA || ticker?.isAssetEtf ? (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.02] p-6 text-center text-slate-400">
              <BarChart3 className="mb-2 h-7 w-7 text-sky-400" />
              <p className="text-sm font-bold text-white">
                {ticker?.isAssetEtf
                  ? `${ticker.name} 为场内 ETF 基金，无传统上市公司财报`
                  : '海外标的暂不支持季度财务报表'}
              </p>
              <p className="mt-1 text-xs">
                {ticker?.isAssetEtf
                  ? '请切换至 A 股上市公司查看 22 季财报与五大估值定价模型'
                  : '当前市场可在「K线行情」和「信号参考」查看技术面与波动预测'}
              </p>
            </div>
          ) : finLoading ? (
            <div className="space-y-2.5 pt-2">
              <ShimmerBlock className="h-20 rounded-xl border border-white/[0.05]" />
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <ShimmerBlock
                    key={idx}
                    className="h-16 rounded-xl border border-white/[0.05]"
                    delayMs={idx * 65}
                  />
                ))}
              </div>
              <ShimmerBlock className="h-32 rounded-xl border border-white/[0.05]" delayMs={180} />
            </div>
          ) : activeValuation ? (
            <div className="v6-data-reveal space-y-3">
              {/* Fair Value Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-500/[0.08] p-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-amber-500/25 px-2 py-0.5 text-xs font-bold text-amber-200">
                      {activeValuation.valuationType}
                    </span>
                    <span className="text-sm font-bold text-white">{activeValuation.verdict}</span>
                    {activeValuation.fundamentals?.reportDate && (
                      <span className="font-mono text-xs text-slate-400">
                        最新报告期 {activeValuation.fundamentals.reportDate}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-slate-200">
                    模型合理定价区间：{' '}
                    <strong className="font-mono text-sm text-white">
                      {activeValuation.fairPriceLow !== null && activeValuation.fairPriceHigh !== null
                        ? `¥${activeValuation.fairPriceLow.toFixed(2)} ~ ¥${activeValuation.fairPriceHigh.toFixed(2)}`
                        : '--'}
                    </strong>{' '}
                    {activeValuation.fairPriceMid !== null
                      ? `（估值中枢 ¥${activeValuation.fairPriceMid.toFixed(2)}）`
                      : ''}
                  </p>
                </div>

                {activeValuation.upsidePct !== null && (
                  <div className="text-right font-mono">
                    <div className="text-xs text-slate-400">相对估值中枢空间</div>
                    <div
                      className={`text-lg font-black ${
                        activeValuation.upsidePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {activeValuation.upsidePct >= 0 ? '+' : ''}
                      {activeValuation.upsidePct.toFixed(1)}%
                    </div>
                  </div>
                )}
              </div>

              {/* Company Listing, Partnership Ecosystem & Restricted-Share Lock-up Expiry */}
              {activeValuation.companyProfile && (
                <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/[0.08] bg-[#0a0f1a] p-2.5 lg:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                      <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-bold text-sky-200">
                        {activeValuation.companyProfile.exchange} · {activeValuation.companyProfile.board}
                      </span>
                      <span className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-slate-200">
                        ±{activeValuation.companyProfile.limitPct}% 涨跌幅
                      </span>
                      {activeValuation.companyProfile.listingDate && (
                        <span className="font-mono text-slate-400">
                          上市 {activeValuation.companyProfile.listingDate}
                        </span>
                      )}
                      {activeValuation.companyProfile.province && (
                        <span className="text-slate-400">
                          {activeValuation.companyProfile.province}
                        </span>
                      )}
                    </div>
                    {activeValuation.companyProfile.mainBusiness && (
                      <p className="line-clamp-2 text-[13px] leading-relaxed text-slate-300">
                        <span className="font-semibold text-slate-200">主营：</span>
                        {activeValuation.companyProfile.mainBusiness}
                      </p>
                    )}
                    {activeValuation.companyProfile.coreThemes.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {activeValuation.companyProfile.coreThemes.slice(0, 5).map((th) => (
                          <span
                            key={th.name}
                            title={th.reason}
                            className="rounded border border-sky-400/20 bg-sky-500/10 px-1.5 py-0.5 text-[13px] text-sky-200"
                          >
                            {th.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5 border-t border-white/[0.07] pt-2 lg:border-t-0 lg:border-l lg:pl-2.5 lg:pt-0">
                    {activeValuation.companyProfile.partnerHighlights.length > 0 && (
                      <div className="space-y-0.5">
                        <div className="text-[13px] font-bold text-amber-200">合作生态 / 产业链披露</div>
                        {activeValuation.companyProfile.partnerHighlights.slice(0, 2).map((line, i) => (
                          <p key={i} className="line-clamp-1 text-[13px] text-slate-300" title={line}>
                            · {line}
                          </p>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1">
                      <div className="text-[13px] font-bold text-slate-200">限售股解禁 / 锁定到期追踪</div>
                      {activeValuation.companyProfile.unlockEvents.length > 0 ? (
                        <div className="space-y-1">
                          {activeValuation.companyProfile.unlockEvents.slice(0, 3).map((ev, idx) => {
                            const isHot =
                              ev.status === 'EXPIRED_RECENT' || ev.status === 'UPCOMING_SOON';
                            return (
                              <div
                                key={`${ev.unlockDate}-${idx}`}
                                className={`flex flex-wrap items-center justify-between gap-1 rounded px-1.5 py-1 font-mono text-[13px] ${
                                  isHot
                                    ? 'border border-amber-400/30 bg-amber-500/12 text-amber-200'
                                    : 'bg-white/[0.03] text-slate-300'
                                }`}
                              >
                                <span className="flex items-center gap-1.5">
                                  <span>{ev.unlockDate}</span>
                                  <span className="font-sans text-slate-300">{ev.shareType}</span>
                                </span>
                                <span className="font-bold">
                                  {ev.status === 'EXPIRED_RECENT'
                                    ? '已到期可售'
                                    : ev.status === 'UPCOMING_SOON'
                                      ? `${ev.daysFromToday}天后解禁`
                                      : ev.daysFromToday < 0
                                        ? '已解禁'
                                        : `${ev.daysFromToday}天后`}
                                  {ev.unlockMarketCapYi !== null ? ` · ${ev.unlockMarketCapYi.toFixed(1)}亿` : ''}
                                  {ev.ratioOfFloatPct !== null ? ` (${ev.ratioOfFloatPct.toFixed(1)}%)` : ''}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-[13px] text-slate-400">暂无公开限售股解禁记录</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* 6 Real Profitability & Growth Metrics */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                  <div className="text-xs text-slate-400">ROE 净资产收益率</div>
                  <div className="mt-1 font-mono text-base font-black text-amber-300">
                    {fmtPlainPct(activeValuation.fundamentals?.roeTtmPct)}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                  <div className="text-xs text-slate-400">销售毛利率</div>
                  <div className="mt-1 font-mono text-base font-black text-sky-300">
                    {fmtPlainPct(activeValuation.fundamentals?.grossMarginPct)}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                  <div className="text-xs text-slate-400">销售净利率</div>
                  <div className="mt-1 font-mono text-base font-black text-white">
                    {fmtPlainPct(activeValuation.fundamentals?.netMarginPct)}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                  <div className="text-xs text-slate-400">营业收入同比</div>
                  <div
                    className={`mt-1 font-mono text-base font-black ${
                      (activeValuation.fundamentals?.revenueYoYPct ?? 0) >= 0
                        ? 'text-red-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {fmtOptPct(activeValuation.fundamentals?.revenueYoYPct)}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                  <div className="text-xs text-slate-400">归母净利润同比</div>
                  <div
                    className={`mt-1 font-mono text-base font-black ${
                      (activeValuation.fundamentals?.profitYoYPct ?? 0) >= 0
                        ? 'text-red-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {fmtOptPct(activeValuation.fundamentals?.profitYoYPct)}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                  <div className="text-xs text-slate-400">股息率 / 资产负债率</div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-200">
                    {fmtPlainPct(activeValuation.fundamentals?.dividendYieldPct, 2)} /{' '}
                    {fmtPlainPct(activeValuation.fundamentals?.debtRatioPct, 0)}
                  </div>
                </div>
              </div>

              {/* 4Y PE / PB Percentiles */}
              <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 sm:grid-cols-2">
                <div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">
                      市盈率 PE(TTM){' '}
                      <strong className="font-mono text-white">
                        {activeValuation.fundamentals?.peTtm?.toFixed(1) ?? '--'}
                      </strong>
                    </span>
                    <span className="font-mono text-sky-300">
                      近4年分位{' '}
                      {activeValuation.pe4yPercentile !== null
                        ? `${activeValuation.pe4yPercentile.toFixed(0)}%`
                        : '--'}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-sky-400"
                      style={{
                        width: `${Math.max(4, Math.min(100, activeValuation.pe4yPercentile ?? 50))}%`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">
                      市净率 PB(MRQ){' '}
                      <strong className="font-mono text-white">
                        {activeValuation.fundamentals?.pb?.toFixed(2) ?? '--'}
                      </strong>
                    </span>
                    <span className="font-mono text-amber-300">
                      近4年分位{' '}
                      {activeValuation.pb4yPercentile !== null
                        ? `${activeValuation.pb4yPercentile.toFixed(0)}%`
                        : '--'}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-amber-400"
                      style={{
                        width: `${Math.max(4, Math.min(100, activeValuation.pb4yPercentile ?? 50))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Valuation Pricing Models */}
              <div className="space-y-1.5">
                {activeValuation.models.slice(0, 4).map((m) => (
                  <div
                    key={m.name}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-3 py-2 text-xs"
                  >
                    <span className="font-semibold text-slate-200">{m.name}</span>
                    <span className="hidden truncate text-slate-400 sm:inline">{m.formulaNote}</span>
                    <span className="shrink-0 font-mono font-bold text-sky-300">
                      {m.fairPrice ? `¥${m.fairPrice.toFixed(2)}` : '--'}
                    </span>
                  </div>
                ))}
              </div>

              {/* Tier 3: 8-Quarter Financials Trend Bars & F10 Matrix */}
              {activeValuation.quarterlySeries && activeValuation.quarterlySeries.length > 0 && (
                <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#080c13] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-white">近 {activeValuation.quarterlySeries.length} 季 F10 财务趋势与质量矩阵</span>
                      {(() => {
                        const latestQ =
                          activeValuation.quarterlySeries[activeValuation.quarterlySeries.length - 1];
                        const ocfRatio =
                          latestQ?.ocfPerShare !== null &&
                          latestQ?.eps !== null &&
                          Math.abs(latestQ.eps) > 0.01
                            ? latestQ.ocfPerShare / latestQ.eps
                            : null;
                        if (ocfRatio === null) return null;
                        return (
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-xs font-bold ${
                              ocfRatio >= 1
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : ocfRatio >= 0.5
                                  ? 'bg-amber-500/20 text-amber-200'
                                  : 'bg-red-500/20 text-red-200'
                            }`}
                            title="每股经营现金流 / 每股收益（≥1.0 说明盈利现金含量极佳）"
                          >
                            现金含金量 {ocfRatio.toFixed(2)}x
                          </span>
                        );
                      })()}
                    </div>
                    <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setFinChartMetric('rev')}
                        className={`rounded px-2 py-0.5 font-semibold ${
                          finChartMetric === 'rev' ? 'bg-sky-500/25 text-white' : 'text-slate-400'
                        }`}
                      >
                        营收/净利 (亿)
                      </button>
                      <button
                        type="button"
                        onClick={() => setFinChartMetric('roe')}
                        className={`rounded px-2 py-0.5 font-semibold ${
                          finChartMetric === 'roe' ? 'bg-amber-500/25 text-amber-200' : 'text-slate-400'
                        }`}
                      >
                        ROE/毛利率 (%)
                      </button>
                    </div>
                  </div>

                  {/* Bar Comparison Strip */}
                  {(() => {
                    const qList = activeValuation.quarterlySeries;
                    const maxVal =
                      finChartMetric === 'rev'
                        ? Math.max(
                            1,
                            ...qList.map((q) => Math.max(Math.abs(q.revenueYi ?? 0), Math.abs(q.netProfitYi ?? 0)))
                          )
                        : Math.max(
                            10,
                            ...qList.map((q) => Math.max(Math.abs(q.grossMarginPct ?? 0), Math.abs(q.roePct ?? 0)))
                          );
                    return (
                      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                        {qList.map((q) => {
                          const v1 = finChartMetric === 'rev' ? q.revenueYi ?? 0 : q.grossMarginPct ?? 0;
                          const v2 = finChartMetric === 'rev' ? q.netProfitYi ?? 0 : q.roePct ?? 0;
                          const h1 = Math.max(6, Math.min(100, Math.round((Math.abs(v1) / maxVal) * 100)));
                          const h2 = Math.max(6, Math.min(100, Math.round((Math.abs(v2) / maxVal) * 100)));
                          return (
                            <div
                              key={q.reportDate}
                              className="flex flex-col items-center rounded-lg border border-white/[0.05] bg-[#0b1019] p-1.5"
                            >
                              <div className="flex h-16 w-full items-end justify-center gap-1">
                                <div
                                  className="w-2.5 rounded-t bg-sky-400/80"
                                  style={{ height: `${h1}%` }}
                                  title={`${finChartMetric === 'rev' ? '营收' : '毛利率'}: ${v1}`}
                                />
                                <div
                                  className={`w-2.5 rounded-t ${
                                    v2 >= 0 ? 'bg-amber-400/85' : 'bg-emerald-400/85'
                                  }`}
                                  style={{ height: `${h2}%` }}
                                  title={`${finChartMetric === 'rev' ? '归母净利' : 'ROE'}: ${v2}`}
                                />
                              </div>
                              <span className="mt-1 truncate font-mono text-xs text-slate-400">
                                {q.reportDate.slice(2, 7)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}

                  {/* Quarterly Financial Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse font-mono text-[13px] tabular-nums">
                      <thead>
                        <tr className="border-b border-white/[0.07] text-right text-xs text-slate-400">
                          <th className="py-1 pr-2 text-left font-sans">报告期</th>
                          <th className="px-1.5 py-1">营收(亿)</th>
                          <th className="px-1.5 py-1">同比</th>
                          <th className="px-1.5 py-1">净利(亿)</th>
                          <th className="px-1.5 py-1">同比</th>
                          <th className="px-1.5 py-1">毛利率</th>
                          <th className="px-1.5 py-1">ROE</th>
                          <th className="px-1.5 py-1">负债率</th>
                          <th className="pl-1.5 py-1">每股现金流</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...activeValuation.quarterlySeries].reverse().map((q) => (
                          <tr
                            key={`row-${q.reportDate}`}
                            className="border-b border-white/[0.04] text-right text-slate-200 hover:bg-white/[0.03]"
                          >
                            <td className="whitespace-nowrap py-1 pr-2 text-left font-sans text-slate-300">
                              {q.reportLabel}
                            </td>
                            <td className="px-1.5 py-1">
                              {q.revenueYi !== null ? q.revenueYi.toFixed(1) : '--'}
                            </td>
                            <td
                              className={`px-1.5 py-1 ${
                                (q.revenueYoYPct ?? 0) >= 0 ? 'text-red-300' : 'text-emerald-300'
                              }`}
                            >
                              {fmtOptPct(q.revenueYoYPct, 1)}
                            </td>
                            <td className="px-1.5 py-1 font-semibold text-white">
                              {q.netProfitYi !== null ? q.netProfitYi.toFixed(2) : '--'}
                            </td>
                            <td
                              className={`px-1.5 py-1 ${
                                (q.profitYoYPct ?? 0) >= 0 ? 'text-red-300' : 'text-emerald-300'
                              }`}
                            >
                              {fmtOptPct(q.profitYoYPct, 1)}
                            </td>
                            <td className="px-1.5 py-1 text-sky-300">
                              {fmtPlainPct(q.grossMarginPct, 1)}
                            </td>
                            <td className="px-1.5 py-1 text-amber-300">
                              {fmtPlainPct(q.roePct, 1)}
                            </td>
                            <td className="px-1.5 py-1 text-slate-400">
                              {fmtPlainPct(q.debtRatioPct, 0)}
                            </td>
                            <td
                              className={`pl-1.5 py-1 ${
                                (q.ocfPerShare ?? 0) >= 0 ? 'text-slate-200' : 'text-emerald-300'
                              }`}
                            >
                              {q.ocfPerShare !== null ? q.ocfPerShare.toFixed(2) : '--'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 text-center text-slate-400">
              {finState.error || '暂无该标的财报估值数据'}
            </div>
          )}
        </div>
      ) : (
        /* Plain-Language Signal Reference + 7-Day Volatility Range (Zero 3D Sphere Clutter) */
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto pr-1 lg:grid-cols-12">
          {/* Left 7 cols: 7D Volatility Cone + Action Verdict */}
          <div className="flex flex-col justify-between gap-2.5 lg:col-span-7">
            <div className="flex flex-1 flex-col justify-between rounded-xl border border-white/[0.08] bg-[#060911] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">未来 7 个交易日波动参考区间</span>
                {volCone && (
                  <span className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-2 py-0.5 font-mono text-xs font-bold text-sky-200">
                    <TrendingUp className="h-3.5 w-3.5" />
                    <span>偏多概率 {volCone.upProbPct}%</span>
                  </span>
                )}
              </div>

              {volCone ? (
                (() => {
                  const lo = volCone.lower2Sigma[volCone.lower2Sigma.length - 1];
                  const hi = volCone.upper2Sigma[volCone.upper2Sigma.length - 1];
                  const span = Math.max(0.0001, (hi - lo) * 1.18);
                  const yMin = lo - span * 0.08;
                  const toX = (idx: number) => 16 + (idx / volCone.horizonSteps) * 260;
                  const toY = (px: number) => 130 - ((px - yMin) / span) * 114;
                  const makePath = (pts: number[]) =>
                    pts.map((px, i) => `${toX(i).toFixed(1)},${toY(px).toFixed(1)}`).join(' ');
                  const upper2Pts = volCone.upper2Sigma.map(
                    (px, i) => `${toX(i).toFixed(1)},${toY(px).toFixed(1)}`
                  );
                  const lower2Rev = volCone.lower2Sigma
                    .map((px, i) => `${toX(i).toFixed(1)},${toY(px).toFixed(1)}`)
                    .reverse();
                  const upper1Pts = volCone.upper1Sigma.map(
                    (px, i) => `${toX(i).toFixed(1)},${toY(px).toFixed(1)}`
                  );
                  const lower1Rev = volCone.lower1Sigma
                    .map((px, i) => `${toX(i).toFixed(1)},${toY(px).toFixed(1)}`)
                    .reverse();
                  const rayColors = [
                    'rgba(56,189,248,0.85)',
                    'rgba(103,232,249,0.72)',
                    'rgba(125,211,252,0.78)',
                    'rgba(147,197,253,0.68)',
                    'rgba(186,230,253,0.62)',
                    '#fbbf24',
                    'rgba(196,181,253,0.64)',
                    'rgba(167,139,250,0.72)',
                    'rgba(251,146,60,0.72)',
                    'rgba(248,113,113,0.76)',
                    'rgba(244,63,94,0.86)',
                  ];
                  const inspectStep =
                    coneHoverIdx !== null
                      ? Math.max(0, Math.min(volCone.horizonSteps, coneHoverIdx))
                      : volCone.horizonSteps;
                  const inspectX = toX(inspectStep);
                  const inspectHi = volCone.upper1Sigma[inspectStep];
                  const inspectMid = volCone.medianPath[inspectStep];
                  const inspectLo = volCone.lower1Sigma[inspectStep];

                  return (
                    <>
                      <div className="my-1.5 min-h-[175px] flex-1" onMouseLeave={() => setConeHoverIdx(null)}>
                        <svg viewBox="0 0 368 144" className="h-full w-full overflow-visible">
                          <defs>
                            <linearGradient id="panConeOut" x1="0" y1="0" x2="1" y2="0">
                              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
                              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.03" />
                            </linearGradient>
                            <linearGradient id="panConeIn" x1="0" y1="0" x2="1" y2="0">
                              <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.24" />
                              <stop offset="65%" stopColor="#38bdf8" stopOpacity="0.12" />
                              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.08" />
                            </linearGradient>
                            <filter id="v6ConeGlow" x="-10%" y="-20%" width="120%" height="140%">
                              <feGaussianBlur stdDeviation="1.6" result="blur" />
                              <feMerge>
                                <feMergeNode in="blur" />
                                <feMergeNode in="SourceGraphic" />
                              </feMerge>
                            </filter>
                          </defs>
                          {[34, 72, 110].map((gy) => (
                            <line
                              key={gy}
                              x1="14"
                              y1={gy}
                              x2="280"
                              y2={gy}
                              stroke="rgba(148,163,184,0.12)"
                              strokeDasharray="2 4"
                            />
                          ))}
                          <polygon points={`${upper2Pts.join(' ')} ${lower2Rev.join(' ')}`} fill="url(#panConeOut)" />
                          <polygon points={`${upper1Pts.join(' ')} ${lower1Rev.join(' ')}`} fill="url(#panConeIn)" />
                          <polyline
                            points={makePath(volCone.upper2Sigma)}
                            fill="none"
                            stroke="rgba(56,189,248,0.9)"
                            strokeWidth="1.5"
                          />
                          <polyline
                            points={makePath(volCone.lower2Sigma)}
                            fill="none"
                            stroke="rgba(244,63,94,0.85)"
                            strokeWidth="1.5"
                          />
                          {volCone.rays.map((ray, rIdx) => (
                            <polyline
                              key={ray.id}
                              points={makePath(ray.points)}
                              fill="none"
                              filter={ray.id === 'p50' ? 'url(#v6ConeGlow)' : undefined}
                              stroke={rayColors[rIdx] ?? '#38bdf8'}
                              strokeWidth={ray.id === 'p50' ? '2.2' : '0.95'}
                              strokeDasharray={ray.zMult < 0 && ray.id !== 'p03' ? '2.5 3' : undefined}
                            />
                          ))}
                          <circle
                            cx={toX(0)}
                            cy={toY(volCone.anchorPrice)}
                            r="6.2"
                            fill="none"
                            stroke="#fbbf24"
                            strokeWidth="1.1"
                            className="v6-beacon-ring"
                          />
                          <circle cx={toX(0)} cy={toY(volCone.anchorPrice)} r="3.6" fill="#fbbf24" />
                          {coneHoverIdx !== null && (
                            <g>
                              <line
                                x1={inspectX}
                                y1="8"
                                x2={inspectX}
                                y2="134"
                                stroke="rgba(125,211,252,0.72)"
                                strokeWidth="1.1"
                                strokeDasharray="2 2"
                              />
                              <circle cx={inspectX} cy={toY(inspectHi)} r="2.8" fill="#7dd3fc" />
                              <circle cx={inspectX} cy={toY(inspectMid)} r="3.8" fill="#fde047" />
                              <circle cx={inspectX} cy={toY(inspectLo)} r="2.8" fill="#fb7185" />
                            </g>
                          )}
                          {(() => {
                            const rawHi = Math.max(16, Math.min(106, toY(inspectHi) + 3));
                            const rawMid = Math.max(30, Math.min(120, toY(inspectMid) + 3));
                            const rawLo = Math.max(44, Math.min(134, toY(inspectLo) + 3));
                            const yHi = rawHi;
                            const yMid = Math.max(yHi + 14, rawMid);
                            const yLo = Math.max(yMid + 14, rawLo);
                            const clampedLo = Math.min(134, yLo);
                            const clampedMid = Math.min(clampedLo - 14, yMid);
                            const clampedHi = Math.min(clampedMid - 14, yHi);
                            return (
                              <>
                                <text x="284" y={clampedHi} fill="#7dd3fc" fontSize="10" fontFamily="monospace">
                                  {fmtPx(inspectHi)}
                                </text>
                                <text x="284" y={clampedMid} fill="#fde68a" fontSize="10" fontFamily="monospace">
                                  {fmtPx(inspectMid)}
                                </text>
                                <text x="284" y={clampedLo} fill="#f87171" fontSize="10" fontFamily="monospace">
                                  {fmtPx(inspectLo)}
                                </text>
                              </>
                            );
                          })()}
                          {Array.from({ length: volCone.horizonSteps + 1 }, (_, step) => {
                            const colW = 260 / Math.max(1, volCone.horizonSteps);
                            return (
                              <rect
                                key={step}
                                x={Math.max(0, toX(step) - colW / 2)}
                                y="6"
                                width={colW}
                                height="130"
                                fill="transparent"
                                onMouseEnter={() => setConeHoverIdx(step)}
                              />
                            );
                          })}
                        </svg>
                      </div>
                      <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 font-mono text-xs text-slate-400">
                        <span>
                          年化波动率 <strong className="text-amber-300">{volCone.annualVolPct}%</strong>
                        </span>
                        <span>
                          {coneHoverIdx !== null ? `第 ${inspectStep} 日` : '第 7 日'} 参考区间{' '}
                          <strong className="text-sky-300">
                            {fmtPx(inspectLo)} ~ {fmtPx(inspectHi)}
                          </strong>
                        </span>
                      </div>
                    </>
                  );
                })()
              ) : (
                <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
                  需加载至少 10 根真实 K 线后生成历史波动参考区间
                </div>
              )}
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#060911] p-3.5 text-xs">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="font-bold text-white">AI 研判结论 · {plainVerdict.verdictLabel}</span>
                {preOpenPlan && (
                  <span className="rounded bg-white/[0.07] px-2 py-0.5 text-xs text-sky-200">
                    {preOpenPlan.regimeLabel}
                  </span>
                )}
              </div>
              <p className="leading-relaxed text-slate-300">{plainVerdict.actionSummary}</p>
            </div>
          </div>

          {/* Right 5 cols: Interactive 5-Axis Wall Street Factor Radar Polygon (Ticker vs Benchmark) */}
          <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#060911] p-3.5 lg:col-span-5">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
                <div>
                  <div className="text-xs font-bold text-white">信号平衡三角 & 五维因子雷达</div>
                  <div className="font-mono text-[13px] text-slate-400">
                    {factorRadar.hasLiveReport ? '18因子截面中性 Z 映射' : '实时行情因子体检'}
                  </div>
                </div>
                <div className="flex items-center gap-2 font-mono text-[13px]">
                  <span className="inline-flex items-center gap-1 text-sky-300">
                    <span className="h-2 w-2 rounded-full bg-sky-400" />
                    当前 {factorRadar.compositeScore}
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <span className="h-2 w-2 rounded-full bg-amber-400" />
                    基准 50
                  </span>
                </div>
              </div>

              {/* 3-Vertex Vector Signal Decider Triangle (Video 1 SIGNAL DECIDER Synthesis) */}
              <div className="flex items-center justify-between gap-2.5 rounded-lg border border-sky-400/20 bg-[#080d17] px-2.5 py-2">
                <svg viewBox="0 0 132 104" className="h-[88px] w-[114px] shrink-0 overflow-visible">
                  <defs>
                    <linearGradient id="v6TriGrad" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.08" />
                    </linearGradient>
                  </defs>
                  {(() => {
                    const fx = 0.5 * 132;
                    const fy = 0.14 * 104;
                    const tx = 0.14 * 132;
                    const ty = 0.84 * 104;
                    const rx = 0.86 * 132;
                    const ry = 0.84 * 104;
                    const ox = signalTriangle.normX * 132;
                    const oy = signalTriangle.normY * 104;
                    return (
                      <>
                        <polygon
                          points={`${fx},${fy} ${tx},${ty} ${rx},${ry}`}
                          fill="url(#v6TriGrad)"
                          stroke="rgba(56,189,248,0.45)"
                          strokeWidth="1.2"
                        />
                        <polygon
                          points={`${(fx + ox) / 2},${(fy + oy) / 2} ${(tx + ox) / 2},${(ty + oy) / 2} ${(rx + ox) / 2},${(ry + oy) / 2}`}
                          fill="none"
                          stroke="rgba(148,163,184,0.22)"
                          strokeDasharray="2 2"
                          strokeWidth="0.9"
                        />
                        <line x1={fx} y1={fy} x2={ox} y2={oy} stroke="rgba(251,113,133,0.65)" strokeWidth="1" />
                        <line x1={tx} y1={ty} x2={ox} y2={oy} stroke="rgba(56,189,248,0.65)" strokeWidth="1" />
                        <line x1={rx} y1={ry} x2={ox} y2={oy} stroke="rgba(52,211,153,0.65)" strokeWidth="1" />
                        <circle cx={fx} cy={fy} r="2.6" fill="#fb7185" />
                        <circle cx={tx} cy={ty} r="2.6" fill="#38bdf8" />
                        <circle cx={rx} cy={ry} r="2.6" fill="#34d399" />
                        <circle cx={ox} cy={oy} r="6.5" fill="none" stroke="#fde047" strokeWidth="1.1" className="v6-beacon-ring" />
                        <circle cx={ox} cy={oy} r="3.2" fill="#fde047" stroke="#060911" strokeWidth="1" />
                        <text x={fx} y={fy - 5} textAnchor="middle" fill="#fda4af" fontSize="9.5" fontWeight="700">
                          资金 {signalTriangle.flowScore}
                        </text>
                        <text x={tx - 2} y={ty + 11} textAnchor="middle" fill="#7dd3fc" fontSize="9.5" fontWeight="700">
                          动量 {signalTriangle.trendScore}
                        </text>
                        <text x={rx + 2} y={ry + 11} textAnchor="middle" fill="#6ee7b7" fontSize="9.5" fontWeight="700">
                          风控 {signalTriangle.riskScore}
                        </text>
                      </>
                    );
                  })()}
                </svg>

                <div className="min-w-0 flex-1 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-xs tracking-wider text-slate-400">SIGNAL DECIDER</span>
                    <span className="rounded bg-amber-500/18 px-1.5 py-0.5 font-mono text-xs font-bold text-amber-200">
                      {signalTriangle.dominantAxis}
                    </span>
                  </div>
                  <div className="font-mono text-lg font-black text-white">
                    {signalTriangle.convictionScore}{' '}
                    <span className="text-[13px] font-semibold text-sky-300">/ 100 合力分</span>
                  </div>
                  <div className="text-[13px] leading-snug text-slate-400">
                    光球偏向哪一顶点即代表当前主驱动因子
                  </div>
                </div>
              </div>

              {(() => {
                const cx = 135;
                const cy = 104;
                const maxR = 64;
                const n = factorRadar.axes.length;
                const angleAt = (i: number) => -Math.PI / 2 + (i * Math.PI * 2) / n;
                const ptAt = (i: number, pct: number) => {
                  const r = (pct / 100) * maxR;
                  const a = angleAt(i);
                  return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
                };
                const polyStr = (scores: number[]) =>
                  scores
                    .map((s, i) => {
                      const p = ptAt(i, s);
                      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                    })
                    .join(' ');
                const benchPoly = polyStr(factorRadar.axes.map((a) => a.benchmarkScore));
                const portPoly = polyStr(factorRadar.axes.map((a) => a.portfolioScore));
                const activeAxis =
                  factorRadar.axes.find((a) => a.key === radarHoverAxis) ?? null;

                return (
                  <div className="space-y-2" onMouseLeave={() => setRadarHoverAxis(null)}>
                    <svg viewBox="0 0 270 208" className="mx-auto h-[196px] w-full max-w-[270px] overflow-visible">
                      {[25, 50, 75, 100].map((lvl) => (
                        <polygon
                          key={lvl}
                          points={polyStr(factorRadar.axes.map(() => lvl))}
                          fill="none"
                          stroke={lvl === 50 ? 'rgba(251,191,36,0.22)' : 'rgba(148,163,184,0.14)'}
                          strokeDasharray={lvl === 50 ? '3 3' : undefined}
                          strokeWidth="1"
                        />
                      ))}
                      {factorRadar.axes.map((ax, i) => {
                        const outer = ptAt(i, 100);
                        const lblPt = ptAt(i, 122);
                        const portPt = ptAt(i, ax.portfolioScore);
                        const isHover = radarHoverAxis === ax.key;
                        return (
                          <g
                            key={ax.key}
                            onMouseEnter={() => setRadarHoverAxis(ax.key)}
                            className="cursor-pointer"
                          >
                            <line
                              x1={cx}
                              y1={cy}
                              x2={outer.x}
                              y2={outer.y}
                              stroke={isHover ? 'rgba(56,189,248,0.6)' : 'rgba(148,163,184,0.16)'}
                              strokeWidth="1"
                            />
                            <text
                              x={lblPt.x}
                              y={lblPt.y + 3}
                              textAnchor="middle"
                              fill={isHover ? '#7dd3fc' : '#cbd5e1'}
                              fontSize="11"
                              fontWeight={isHover ? '700' : '600'}
                            >
                              {ax.label}
                            </text>
                            <circle
                              cx={portPt.x}
                              cy={portPt.y}
                              r={isHover ? 5.2 : 3.6}
                              fill={ax.portfolioScore >= 50 ? '#38bdf8' : '#34d399'}
                              stroke="#060911"
                              strokeWidth="1.2"
                            />
                          </g>
                        );
                      })}
                      <polygon
                        points={benchPoly}
                        fill="rgba(251,191,36,0.06)"
                        stroke="#fbbf24"
                        strokeWidth="1.4"
                        strokeDasharray="3 3"
                      />
                      <polygon
                        points={portPoly}
                        fill="rgba(56,189,248,0.22)"
                        stroke="#38bdf8"
                        strokeWidth="2"
                      />
                    </svg>

                    {activeAxis && (
                      <div className="flex items-center justify-between rounded-lg border border-sky-400/35 bg-sky-500/10 px-2.5 py-1.5 text-xs">
                        <span className="font-semibold text-sky-200">
                          {activeAxis.label} ({activeAxis.enLabel})
                        </span>
                        <span className="font-mono font-bold text-white">
                          {activeAxis.portfolioScore} 分 · {activeAxis.zText}
                        </span>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      {factorRadar.axes.map((ax) => (
                        <div
                          key={`row-${ax.key}`}
                          onMouseEnter={() => setRadarHoverAxis(ax.key)}
                          className={`flex items-center justify-between rounded-lg px-2 py-1 text-xs transition ${
                            radarHoverAxis === ax.key ? 'bg-sky-500/15' : 'bg-white/[0.025]'
                          }`}
                        >
                          <span className="text-slate-200">{ax.label}</span>
                          <div className="flex items-center gap-2 font-mono">
                            <span
                              className={`text-[13px] font-semibold ${
                                ax.portfolioScore >= 55
                                  ? 'text-red-300'
                                  : ax.portfolioScore <= 42
                                    ? 'text-emerald-300'
                                    : 'text-slate-300'
                              }`}
                            >
                              {ax.zText}
                            </span>
                            <span className="w-8 text-right font-bold text-sky-300">
                              {ax.portfolioScore}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="mt-3 rounded-lg bg-white/[0.03] p-2.5 text-xs text-slate-300">
              {isA
                ? '基于实时行情、20日K线、主力净流与财报估值计算，无合成数据。'
                : globalMacroLine || '基于实时行情、K线波动率与海外市场因子计算。'}
            </div>
          </div>
        </div>
      )}

      {/* Expandable Floating Overlay for Deep Factor Breakdown */}
      {showQuantDetail && (
        <div className="absolute inset-x-3.5 bottom-3.5 z-30 rounded-xl border border-sky-400/35 bg-[#070c16]/96 p-3.5 text-xs shadow-2xl backdrop-blur-xl">
          <div className="mb-2.5 flex items-center justify-between border-b border-white/[0.08] pb-2">
            <div className="flex flex-wrap items-center gap-2 font-mono">
              <span className="font-sans text-sm font-bold text-white">多因子打分明细</span>
              {alphaReport ? (
                <>
                  <span className="rounded bg-sky-500/20 px-2 py-0.5 font-bold text-sky-200">
                    综合分 {alphaReport.compositeZ >= 0 ? '+' : ''}
                    {alphaReport.compositeZ.toFixed(2)}σ
                  </span>
                  <span className="text-slate-300">
                    预期超额 {alphaReport.expectedAlphaBps}bps / 成本 {alphaReport.estimatedCostBps}bps →{' '}
                    <strong className={alphaReport.passesTCA ? 'text-emerald-300' : 'text-amber-300'}>
                      净 {alphaReport.netAlphaBps}bps
                    </strong>
                  </span>
                </>
              ) : (
                <span className="font-sans text-slate-400">
                  {ticker?.signalNote ?? '等待实时 K 线采样'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowQuantDetail(false)}
              className="h-7 cursor-pointer rounded-md bg-white/[0.08] px-2.5 text-xs text-slate-200 hover:text-white"
            >
              收起
            </button>
          </div>
          {alphaReport && (
            <div className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
              {alphaReport.factors.map((f) => (
                <div
                  key={f.key}
                  className="flex items-center justify-between rounded-lg bg-white/[0.04] px-2.5 py-1.5 font-mono text-xs"
                >
                  <span className="truncate font-sans text-slate-300">{f.label}</span>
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
      )}
      <TacticsGuideModal open={showTacticsGuide} onClose={() => setShowTacticsGuide(false)} />
    </div>
  );
}
