'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  TickMarkType,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import { Minus, MousePointer, Ruler, Trash2, TrendingUp } from 'lucide-react';
import { ChartTelemetryVeil } from './TelemetryLoader';

export type ChartTimeframe = 'intraday' | '5m' | '15m' | '30m' | '1h' | '1d' | '1w';
export type ChartFqt = 0 | 1 | 2;
type DrawToolMode = 'cursor' | 'hline' | 'trend' | 'ruler';

export interface KlineBarInput {
  time?: string | number;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  vwap?: number;
}

export interface ChartExecutionMarker {
  date: string;
  side: 'B' | 'S' | 'T+' | 'T-';
  price: number;
  label?: string;
}

export interface ChartPriceOverlay {
  entryPrice?: number | null;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  liquidationPrice?: number | null;
  previewLimitPrice?: number | null;
  previewStopLossPrice?: number | null;
  previewTakeProfitPrice?: number | null;
  workingOrders?: { price: number; label: string; isBuy: boolean }[];
}

interface DrawAnchor {
  time: Time;
  price: number;
  barIdx: number;
}

interface TrendDrawing {
  id: string;
  p1: DrawAnchor;
  p2: DrawAnchor;
}

interface HLineDrawing {
  id: string;
  price: number;
}

interface QuantChartCanvasProps {
  symbol: string;
  bars: KlineBarInput[];
  markers?: ChartExecutionMarker[];
  overlays?: ChartPriceOverlay;
  livePrice?: number | null;
  prevClose?: number | null;
  decimals?: number;
  height?: number;
  fillHeight?: boolean;
  loading?: boolean;
  isA?: boolean;
  timeframe?: ChartTimeframe;
  onTimeframeChange?: (tf: ChartTimeframe) => void;
  fqt?: ChartFqt;
  onFqtChange?: (fqt: ChartFqt) => void;
  onPickPriceFromChart?: (price: number) => void;
  showIndicatorBar?: boolean;
}

function fmtPx(v: number, decimals: number): string {
  if (!Number.isFinite(v)) return '--';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(decimals, 2),
    maximumFractionDigits: decimals,
  });
}

function barKey(b: KlineBarInput): Time {
  return (b.time ?? b.date) as Time;
}

function computeSma(bars: KlineBarInput[], period: number): { time: Time; value: number }[] {
  const out: { time: Time; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) {
      out.push({ time: barKey(bars[i]), value: Number((sum / period).toFixed(6)) });
    }
  }
  return out;
}

function computeEma(bars: KlineBarInput[], period: number): { time: Time; value: number }[] {
  if (bars.length === 0) return [];
  const k = 2 / (period + 1);
  let ema = bars[0].close;
  const out: { time: Time; value: number }[] = [];
  for (let i = 0; i < bars.length; i++) {
    ema = bars[i].close * k + ema * (1 - k);
    if (i >= period - 1) {
      out.push({ time: barKey(bars[i]), value: Number(ema.toFixed(6)) });
    }
  }
  return out;
}

function computeBollinger(
  bars: KlineBarInput[],
  period = 20,
  mult = 2
): {
  upper: { time: Time; value: number }[];
  lower: { time: Time; value: number }[];
} {
  const upper: { time: Time; value: number }[] = [];
  const lower: { time: Time; value: number }[] = [];
  for (let i = period - 1; i < bars.length; i++) {
    const slice = bars.slice(i - period + 1, i + 1).map((b) => b.close);
    const mean = slice.reduce((s, v) => s + v, 0) / period;
    const variance = slice.reduce((s, v) => s + (v - mean) ** 2, 0) / period;
    const sd = Math.sqrt(Math.max(0, variance));
    upper.push({ time: barKey(bars[i]), value: Number((mean + mult * sd).toFixed(6)) });
    lower.push({ time: barKey(bars[i]), value: Number((mean - mult * sd).toFixed(6)) });
  }
  return { upper, lower };
}

function computeVwapSeries(bars: KlineBarInput[]): { time: Time; value: number }[] {
  const out: { time: Time; value: number }[] = [];
  let cumPV = 0;
  let cumV = 0;
  let lastSessionDay = '';
  for (let i = 0; i < bars.length; i++) {
    if (typeof bars[i].vwap === 'number' && bars[i].vwap! > 0) {
      out.push({ time: barKey(bars[i]), value: Number(bars[i].vwap!.toFixed(6)) });
      continue;
    }
    const day = bars[i].date.slice(0, 10);
    if (bars[i].date.length > 10 && day !== lastSessionDay) {
      cumPV = 0;
      cumV = 0;
      lastSessionDay = day;
    }
    const typical = (bars[i].high + bars[i].low + bars[i].close) / 3;
    const vol = Math.max(1, bars[i].volume ?? 1);
    cumPV += typical * vol;
    cumV += vol;
    if (cumV > 0) {
      out.push({ time: barKey(bars[i]), value: Number((cumPV / cumV).toFixed(6)) });
    }
  }
  return out;
}

function computeRsiSeries(bars: KlineBarInput[], period = 14): { time: Time; value: number }[] {
  if (bars.length <= period) return [];
  const out: { time: Time; value: number }[] = [];
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    if (diff >= 0) avgGain += diff;
    else avgLoss += -diff;
  }
  avgGain /= period;
  avgLoss /= period;
  const firstRsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  out.push({ time: barKey(bars[period]), value: Number(firstRsi.toFixed(2)) });

  for (let i = period + 1; i < bars.length; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push({ time: barKey(bars[i]), value: Number(rsi.toFixed(2)) });
  }
  return out;
}

function computeMacdHistogram(bars: KlineBarInput[]): {
  hist: { time: Time; value: number; color: string }[];
  dif: { time: Time; value: number }[];
  dea: { time: Time; value: number }[];
} {
  if (bars.length < 26) return { hist: [], dif: [], dea: [] };
  const k12 = 2 / 13;
  const k26 = 2 / 27;
  const k9 = 2 / 10;
  let ema12 = bars[0].close;
  let ema26 = bars[0].close;
  let deaVal = 0;
  const hist: { time: Time; value: number; color: string }[] = [];
  const dif: { time: Time; value: number }[] = [];
  const dea: { time: Time; value: number }[] = [];

  for (let i = 0; i < bars.length; i++) {
    ema12 = bars[i].close * k12 + ema12 * (1 - k12);
    ema26 = bars[i].close * k26 + ema26 * (1 - k26);
    const difVal = ema12 - ema26;
    deaVal = i === 0 ? difVal : difVal * k9 + deaVal * (1 - k9);
    if (i >= 25) {
      const m = (difVal - deaVal) * 2;
      const t = barKey(bars[i]);
      dif.push({ time: t, value: Number(difVal.toFixed(5)) });
      dea.push({ time: t, value: Number(deaVal.toFixed(5)) });
      hist.push({
        time: t,
        value: Number(m.toFixed(5)),
        color: m >= 0 ? 'rgba(239, 68, 68, 0.55)' : 'rgba(16, 185, 129, 0.55)',
      });
    }
  }
  return { hist, dif, dea };
}

export function QuantChartCanvas({
  symbol,
  bars,
  markers = [],
  overlays,
  livePrice = null,
  prevClose = null,
  decimals = 2,
  height = 360,
  fillHeight = false,
  loading = false,
  isA = false,
  timeframe = '1d',
  onTimeframeChange,
  fqt = 1,
  onFqtChange,
  onPickPriceFromChart,
  showIndicatorBar = true,
}: QuantChartCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<'Candlestick'> | ISeriesApi<'Area'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const savedRangeRef = useRef<{ key: string; from: number; to: number } | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [overlayFlags, setOverlayFlags] = useState<{
    MA: boolean;
    EMA: boolean;
    BOLL: boolean;
    VWAP: boolean;
  }>({ MA: true, EMA: false, BOLL: false, VWAP: false });
  const [showVolPane, setShowVolPane] = useState<boolean>(true);
  const [showRsiPane, setShowRsiPane] = useState<boolean>(false);
  const [showMacdPane, setShowMacdPane] = useState<boolean>(false);

  // Drawing Tools State
  const [drawTool, setDrawTool] = useState<DrawToolMode>('cursor');
  const drawToolRef = useRef<DrawToolMode>('cursor');
  const [hlines, setHlines] = useState<HLineDrawing[]>([]);
  const [trends, setTrends] = useState<TrendDrawing[]>([]);
  const [rulers, setRulers] = useState<TrendDrawing[]>([]);
  const [pendingAnchor, setPendingAnchor] = useState<DrawAnchor | null>(null);
  const pendingAnchorRef = useRef<DrawAnchor | null>(null);
  const onPickPriceRef = useRef(onPickPriceFromChart);

  const [beaconPos, setBeaconPos] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const [projectedVectors, setProjectedVectors] = useState<{
    trends: { id: string; x1: number; y1: number; x2: number; y2: number }[];
    rulers: {
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      pct: number;
      barDelta: number;
    }[];
    pending: { x: number; y: number } | null;
  }>({ trends: [], rulers: [], pending: null });

  const syncVectors = useCallback(() => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series) {
      setProjectedVectors({ trends: [], rulers: [], pending: null });
      return;
    }
    const projectAnchor = (a: DrawAnchor) => {
      const x = chart.timeScale().timeToCoordinate(a.time);
      const y = series.priceToCoordinate(a.price);
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x, y };
    };
    const projTrends = trends
      .map((t) => {
        const p1 = projectAnchor(t.p1);
        const p2 = projectAnchor(t.p2);
        if (!p1 || !p2) return null;
        return { id: t.id, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const projRulers = rulers
      .map((r) => {
        const p1 = projectAnchor(r.p1);
        const p2 = projectAnchor(r.p2);
        if (!p1 || !p2) return null;
        const pct = r.p1.price > 0 ? ((r.p2.price - r.p1.price) / r.p1.price) * 100 : 0;
        const barDelta = Math.abs(r.p2.barIdx - r.p1.barIdx) + 1;
        return { id: r.id, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, pct, barDelta };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const pending = pendingAnchor ? projectAnchor(pendingAnchor) : null;
    setProjectedVectors({ trends: projTrends, rulers: projRulers, pending });
  }, [trends, rulers, pendingAnchor]);

  const syncVectorsRef = useRef(syncVectors);
  useEffect(() => {
    syncVectorsRef.current = syncVectors;
    const raf = requestAnimationFrame(() => syncVectors());
    return () => cancelAnimationFrame(raf);
  }, [syncVectors]);

  useEffect(() => {
    drawToolRef.current = drawTool;
  }, [drawTool]);
  useEffect(() => {
    pendingAnchorRef.current = pendingAnchor;
  }, [pendingAnchor]);
  useEffect(() => {
    onPickPriceRef.current = onPickPriceFromChart;
  }, [onPickPriceFromChart]);

  // Clear horizontal alert lines when symbol or fqt changes (persist across timeframes on same price scale)
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      setHlines([]);
    });
    return () => cancelAnimationFrame(raf);
  }, [symbol, fqt]);

  // Clear time-anchored drawings when symbol, timeframe, or fqt changes
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      setTrends([]);
      setRulers([]);
      setPendingAnchor(null);
      setHoverIdx(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [symbol, timeframe, fqt]);

  const isIntradayChart = timeframe === 'intraday';
  const isIntraday =
    timeframe === 'intraday' ||
    timeframe === '5m' ||
    timeframe === '15m' ||
    timeframe === '30m' ||
    timeframe === '1h';
  const viewKey = `${symbol}::${timeframe}::${fqt}`;

  const cleanBars = useMemo(() => {
    const map = new Map<string | number, KlineBarInput>();
    for (const b of bars) {
      if (
        !b.date ||
        !Number.isFinite(b.open) ||
        !Number.isFinite(b.high) ||
        !Number.isFinite(b.low) ||
        !Number.isFinite(b.close) ||
        b.close <= 0
      ) {
        continue;
      }
      map.set(b.time ?? b.date, b);
    }
    return [...map.values()].sort((a, b) => {
      const ka = a.time ?? a.date;
      const kb = b.time ?? b.date;
      if (typeof ka === 'number' && typeof kb === 'number') return ka - kb;
      return String(ka).localeCompare(String(kb));
    });
  }, [bars]);

  const activeIdx = hoverIdx !== null ? hoverIdx : cleanBars.length - 1;
  const activeBar = cleanBars[activeIdx] ?? null;
  const prevBar = activeIdx > 0 ? cleanBars[activeIdx - 1] ?? null : null;

  const ma20Map = useMemo(() => {
    const m = new Map<Time, number>();
    for (const pt of computeSma(cleanBars, 20)) m.set(pt.time, pt.value);
    return m;
  }, [cleanBars]);

  const isBackAdjusted = !isIntradayChart && fqt === 2;

  const syncBeacon = useCallback(() => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    const el = containerRef.current;
    if (!chart || !series || !el || cleanBars.length === 0) {
      setBeaconPos(null);
      return;
    }
    const lastBar = cleanBars[cleanBars.length - 1];
    const px = !isBackAdjusted && livePrice && livePrice > 0 ? livePrice : lastBar.close;
    const x = chart.timeScale().timeToCoordinate(barKey(lastBar));
    const y = series.priceToCoordinate(px);
    const maxPlotX = Math.max(40, el.clientWidth - 52);
    if (
      x === null ||
      y === null ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      x > maxPlotX ||
      y < 0 ||
      y > el.clientHeight
    ) {
      setBeaconPos(null);
      return;
    }
    const refPx =
      isIntradayChart && prevClose && prevClose > 0 ? prevClose : lastBar.open;
    setBeaconPos({ x, y, up: px >= refPx });
  }, [cleanBars, livePrice, isIntradayChart, isBackAdjusted, prevClose]);

  const syncBeaconRef = useRef(syncBeacon);
  useEffect(() => {
    syncBeaconRef.current = syncBeacon;
  }, [syncBeacon]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || cleanBars.length < 2) return;

    const initHeight = el.clientHeight > 40 ? el.clientHeight : height;
    const hasVol = showVolPane && cleanBars.some((b) => (b.volume ?? 0) > 0);
    const hasRsi = !isIntradayChart && showRsiPane && cleanBars.length > 15;
    const hasMacd = !isIntradayChart && showMacdPane && cleanBars.length >= 26;

    // Allocate clean vertical bands so main + VOL + RSI + MACD never overlap
    const macdBand = hasMacd ? 0.16 : 0;
    const rsiBand = hasRsi ? 0.15 : 0;
    const volBand = hasVol ? 0.16 : 0;
    const mainBottomMargin = Math.min(0.55, 0.06 + macdBand + rsiBand + volBand);

    const chart = createChart(el, {
      width: Math.max(120, el.clientWidth),
      height: initHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#070a10' },
        textColor: '#94a3b8',
        fontFamily: 'var(--font-jetbrains-mono), ui-monospace, monospace',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.06)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(56, 189, 248, 0.35)', width: 1, style: LineStyle.Dashed },
        horzLine: { color: 'rgba(56, 189, 248, 0.35)', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
        scaleMargins: { top: 0.12, bottom: mainBottomMargin },
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
        timeVisible: isIntraday,
        secondsVisible: false,
        tickMarkFormatter: isIntraday
          ? (t: Time, tickMarkType: TickMarkType) => {
              if (typeof t !== 'number') return String(t);
              const d = new Date(t * 1000);
              if (tickMarkType <= TickMarkType.DayOfMonth) {
                return d.toLocaleDateString('zh-CN', {
                  month: '2-digit',
                  day: '2-digit',
                  timeZone: 'Asia/Shanghai',
                });
              }
              return d.toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
                timeZone: 'Asia/Shanghai',
              });
            }
          : undefined,
      },
      localization: {
        priceFormatter: (p: number) => fmtPx(p, decimals),
        timeFormatter: isIntraday
          ? (t: Time) => {
              if (typeof t === 'number') {
                const d = new Date(t * 1000);
                const hhmm = d.toLocaleTimeString('zh-CN', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                  timeZone: 'Asia/Shanghai',
                });
                if (isIntradayChart) return hhmm;
                const md = d.toLocaleDateString('zh-CN', {
                  month: '2-digit',
                  day: '2-digit',
                  timeZone: 'Asia/Shanghai',
                });
                return `${md} ${hhmm}`;
              }
              return String(t);
            }
          : undefined,
      },
    });

    let mainSeries: ISeriesApi<'Candlestick'> | ISeriesApi<'Area'>;

    if (isIntradayChart) {
      const lastClose = cleanBars[cleanBars.length - 1].close;
      const refPrev = prevClose && prevClose > 0 ? prevClose : cleanBars[0].open;
      const isUpDay = lastClose >= refPrev;
      const areaSeries = chart.addSeries(AreaSeries, {
        lineColor: isUpDay ? '#f87171' : '#34d399',
        topColor: isUpDay ? 'rgba(248, 113, 113, 0.24)' : 'rgba(52, 211, 153, 0.22)',
        bottomColor: 'rgba(7, 10, 16, 0.0)',
        lineWidth: 2,
        priceFormat: {
          type: 'price',
          precision: Math.min(7, Math.max(2, decimals)),
          minMove: Number(Math.pow(10, -Math.min(7, Math.max(2, decimals))).toFixed(7)),
        },
      });
      areaSeries.setData(
        cleanBars.map((b) => ({
          time: barKey(b),
          value: b.close,
        }))
      );

      // Yellow Intraday VWAP Line (分时均价线)
      const vwapPts = computeVwapSeries(cleanBars);
      if (vwapPts.length > 0) {
        const vwapS = chart.addSeries(LineSeries, {
          color: '#fbbf24',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: true,
          title: '均价',
        });
        vwapS.setData(vwapPts);
      }

      if (prevClose && prevClose > 0) {
        areaSeries.createPriceLine({
          price: prevClose,
          color: 'rgba(148, 163, 184, 0.55)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '昨收',
        });
      }

      mainSeries = areaSeries;
      markersPluginRef.current = null;
    } else {
      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#ef4444',
        downColor: '#10b981',
        borderVisible: false,
        wickUpColor: '#ef4444',
        wickDownColor: '#10b981',
        priceFormat: {
          type: 'price',
          precision: Math.min(7, Math.max(2, decimals)),
          minMove: Number(Math.pow(10, -Math.min(7, Math.max(2, decimals))).toFixed(7)),
        },
      });

      candleSeries.setData(
        cleanBars.map((b) => ({
          time: barKey(b),
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );
      mainSeries = candleSeries;
      markersPluginRef.current = createSeriesMarkers(candleSeries, []);

      // Combinable Overlay Indicators (MA + EMA + BOLL + VWAP)
      if (overlayFlags.MA) {
        const ma5 = computeSma(cleanBars, 5);
        const ma20 = computeSma(cleanBars, 20);
        if (ma5.length > 0) {
          chart
            .addSeries(LineSeries, {
              color: '#f59e0b',
              lineWidth: 1,
              priceLineVisible: false,
              lastValueVisible: false,
            })
            .setData(ma5);
        }
        if (ma20.length > 0) {
          chart
            .addSeries(LineSeries, {
              color: '#38bdf8',
              lineWidth: 1,
              priceLineVisible: false,
              lastValueVisible: false,
            })
            .setData(ma20);
        }
      }
      if (overlayFlags.EMA) {
        const e12 = computeEma(cleanBars, 12);
        const e26 = computeEma(cleanBars, 26);
        if (e12.length > 0) {
          chart
            .addSeries(LineSeries, {
              color: '#fb7185',
              lineWidth: 1,
              priceLineVisible: false,
              lastValueVisible: false,
            })
            .setData(e12);
        }
        if (e26.length > 0) {
          chart
            .addSeries(LineSeries, {
              color: '#818cf8',
              lineWidth: 1,
              priceLineVisible: false,
              lastValueVisible: false,
            })
            .setData(e26);
        }
      }
      if (overlayFlags.BOLL) {
        const mid = computeSma(cleanBars, 20);
        const boll = computeBollinger(cleanBars, 20, 2);
        if (mid.length > 0 && !overlayFlags.MA) {
          chart
            .addSeries(LineSeries, {
              color: '#94a3b8',
              lineWidth: 1,
              priceLineVisible: false,
              lastValueVisible: false,
            })
            .setData(mid);
        }
        if (boll.upper.length > 0) {
          chart
            .addSeries(LineSeries, {
              color: 'rgba(56, 189, 248, 0.75)',
              lineWidth: 1,
              lineStyle: LineStyle.Dotted,
              priceLineVisible: false,
              lastValueVisible: false,
            })
            .setData(boll.upper);
          chart
            .addSeries(LineSeries, {
              color: 'rgba(56, 189, 248, 0.75)',
              lineWidth: 1,
              lineStyle: LineStyle.Dotted,
              priceLineVisible: false,
              lastValueVisible: false,
            })
            .setData(boll.lower);
        }
      }
      if (overlayFlags.VWAP) {
        const vwap = computeVwapSeries(cleanBars);
        if (vwap.length > 0) {
          chart
            .addSeries(LineSeries, {
              color: '#e879f9',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              priceLineVisible: false,
              lastValueVisible: false,
            })
            .setData(vwap);
        }
      }
    }

    mainSeriesRef.current = mainSeries;

    // Independent Stackable Sub-Panes: VOL + RSI + MACD
    let cursorBottom = 0.01;
    if (hasMacd) {
      const macd = computeMacdHistogram(cleanBars);
      if (macd.hist.length > 0) {
        const topMargin = Math.max(0.5, 1 - cursorBottom - macdBand + 0.02);
        const histS = chart.addSeries(HistogramSeries, {
          priceScaleId: 'macdsub',
          priceLineVisible: false,
          lastValueVisible: false,
        });
        histS.priceScale().applyOptions({ scaleMargins: { top: topMargin, bottom: cursorBottom } });
        histS.setData(macd.hist);
        chart
          .addSeries(LineSeries, {
            color: '#38bdf8',
            lineWidth: 1,
            priceScaleId: 'macdsub',
            priceLineVisible: false,
            lastValueVisible: false,
          })
          .setData(macd.dif);
        chart
          .addSeries(LineSeries, {
            color: '#f59e0b',
            lineWidth: 1,
            priceScaleId: 'macdsub',
            priceLineVisible: false,
            lastValueVisible: false,
          })
          .setData(macd.dea);
      }
      cursorBottom += macdBand;
    }

    if (hasRsi) {
      const rsiData = computeRsiSeries(cleanBars, 14);
      if (rsiData.length > 0) {
        const topMargin = Math.max(0.45, 1 - cursorBottom - rsiBand + 0.02);
        const rsiSeries = chart.addSeries(LineSeries, {
          color: '#c084fc',
          lineWidth: 1,
          priceScaleId: 'rsisub',
          priceLineVisible: false,
          lastValueVisible: true,
        });
        rsiSeries.priceScale().applyOptions({ scaleMargins: { top: topMargin, bottom: cursorBottom } });
        rsiSeries.setData(rsiData);
      }
      cursorBottom += rsiBand;
    }

    if (hasVol) {
      const topMargin = Math.max(0.42, 1 - cursorBottom - volBand + 0.02);
      const maxVol = cleanBars.reduce(
        (m, b) => Math.max(m, Number.isFinite(b.volume) ? Math.abs(b.volume ?? 0) : 0),
        0
      );
      // lightweight-charts asserts |value| <= 90071992547409.91 (Number.MAX_SAFE_INTEGER / 100);
      // index bars such as sh000300 can exceed 1e14, so scale down cleanly without losing histogram shape.
      let volDivisor = 1;
      while (maxVol / volDivisor > 1e12) {
        volDivisor *= 1e4;
      }
      const volSeries = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: 'volsub',
      });
      volSeries.priceScale().applyOptions({
        scaleMargins: { top: topMargin, bottom: cursorBottom },
      });
      volSeries.setData(
        cleanBars.map((b, idx) => {
          const prevC = idx > 0 ? cleanBars[idx - 1].close : prevClose ?? b.open;
          const up = isIntradayChart ? b.close >= prevC : b.close >= b.open;
          const rawVol = Number.isFinite(b.volume) ? Math.max(0, b.volume ?? 0) : 0;
          return {
            time: barKey(b),
            value: rawVol / volDivisor,
            color: up ? 'rgba(239, 68, 68, 0.34)' : 'rgba(16, 185, 129, 0.32)',
          };
        })
      );
    }

    chartRef.current = chart;
    const saved = savedRangeRef.current;
    if (saved && saved.key === viewKey && Number.isFinite(saved.from) && Number.isFinite(saved.to)) {
      try {
        chart.timeScale().setVisibleLogicalRange({ from: saved.from, to: saved.to });
      } catch {
        chart.timeScale().fitContent();
      }
    } else {
      chart.timeScale().fitContent();
    }

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (range && Number.isFinite(range.from) && Number.isFinite(range.to)) {
        savedRangeRef.current = { key: viewKey, from: range.from, to: range.to };
      }
      syncVectorsRef.current();
      syncBeaconRef.current();
    });

    const barIndexLookup = new Map<string | number, number>(
      cleanBars.map((b, idx) => [b.time ?? b.date, idx])
    );

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoverIdx(null);
        return;
      }
      const key =
        typeof param.time === 'string' || typeof param.time === 'number' ? param.time : '';
      const idx = barIndexLookup.get(key);
      setHoverIdx(typeof idx === 'number' ? idx : null);
    });

    // Interactive Drawing Tool Click Handler
    chart.subscribeClick((param) => {
      const mode = drawToolRef.current;
      if (mode === 'cursor' || !param.point) return;
      const clickedPrice = mainSeries.coordinateToPrice(param.point.y);
      if (clickedPrice === null || !Number.isFinite(clickedPrice) || clickedPrice <= 0) return;

      if (mode === 'hline') {
        setHlines((prev) => [
          ...prev.slice(-7),
          { id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, price: clickedPrice },
        ]);
        setDrawTool('cursor');
        return;
      }

      const logical = chart.timeScale().coordinateToLogical(param.point.x);
      const rawIdx =
        logical !== null && Number.isFinite(logical)
          ? Math.max(0, Math.min(cleanBars.length - 1, Math.round(logical)))
          : cleanBars.length - 1;
      const anchorTime = param.time ?? barKey(cleanBars[rawIdx]);
      const anchor: DrawAnchor = { time: anchorTime, price: clickedPrice, barIdx: rawIdx };

      if (!pendingAnchorRef.current) {
        setPendingAnchor(anchor);
      } else {
        const first = pendingAnchorRef.current;
        const item: TrendDrawing = {
          id: `${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          p1: first,
          p2: anchor,
        };
        if (mode === 'trend') {
          setTrends((prev) => [...prev.slice(-7), item]);
        } else if (mode === 'ruler') {
          setRulers((prev) => [...prev.slice(-3), item]);
        }
        setPendingAnchor(null);
        setDrawTool('cursor');
      }
    });

    // Double-click chart to populate limit order price in cursor mode (skip on back-adjusted fqt=2 scale)
    chart.subscribeDblClick((param) => {
      if (isBackAdjusted || drawToolRef.current !== 'cursor' || !param.point || !onPickPriceRef.current) return;
      const px = mainSeries.coordinateToPrice(param.point.y);
      if (px !== null && Number.isFinite(px) && px > 0) {
        onPickPriceRef.current(Number(px.toFixed(decimals)));
      }
    });

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0) {
        const nextH = rect.height > 40 ? Math.floor(rect.height) : undefined;
        chart.applyOptions(
          nextH
            ? { width: Math.floor(rect.width), height: nextH }
            : { width: Math.floor(rect.width) }
        );
        syncVectorsRef.current();
        syncBeaconRef.current();
      }
    });
    ro.observe(el);

    const initBeaconRaf = requestAnimationFrame(() => {
      syncBeaconRef.current();
      syncVectorsRef.current();
    });

    return () => {
      cancelAnimationFrame(initBeaconRaf);
      ro.disconnect();
      priceLinesRef.current = [];
      markersPluginRef.current = null;
      mainSeriesRef.current = null;
      if (chartRef.current === chart) chartRef.current = null;
      chart.remove();
    };
  }, [
    cleanBars,
    decimals,
    height,
    overlayFlags,
    showVolPane,
    showRsiPane,
    showMacdPane,
    isIntraday,
    isIntradayChart,
    isBackAdjusted,
    prevClose,
    viewKey,
  ]);

  // Live last-bar breathing update without rebuilding chart (skip overwrite on fqt=2 back-adjusted prices)
  useEffect(() => {
    const series = mainSeriesRef.current;
    if (!series || cleanBars.length === 0 || !livePrice || livePrice <= 0 || isBackAdjusted) return;
    const last = cleanBars[cleanBars.length - 1];
    try {
      if (isIntradayChart) {
        (series as ISeriesApi<'Area'>).update({
          time: barKey(last),
          value: livePrice,
        });
      } else {
        (series as ISeriesApi<'Candlestick'>).update({
          time: barKey(last),
          open: last.open,
          high: Math.max(last.high, livePrice),
          low: Math.min(last.low, livePrice),
          close: livePrice,
        });
      }
      const raf = requestAnimationFrame(() => syncBeaconRef.current());
      return () => cancelAnimationFrame(raf);
    } catch {
      // ignore if chart unmounted
    }
  }, [cleanBars, livePrice, isIntradayChart, isBackAdjusted]);

  // Execution Markers (skip in intraday area chart unless candle mode)
  useEffect(() => {
    const plugin = markersPluginRef.current;
    if (!plugin || cleanBars.length === 0 || isIntradayChart) return;
    const exactLookup = new Map<string, Time>();
    const dayFirstLookup = new Map<string, Time>();
    const dayBarsMap = new Map<string, { ms: number; time: Time }[]>();
    for (const b of cleanBars) {
      const t = barKey(b);
      exactLookup.set(b.date, t);
      const day = b.date.slice(0, 10);
      if (!dayFirstLookup.has(day)) {
        dayFirstLookup.set(day, t);
      }
      const parsedMs =
        typeof b.time === 'number' ? b.time * 1000 : Date.parse(b.date.replace(' ', 'T'));
      if (Number.isFinite(parsedMs)) {
        const list = dayBarsMap.get(day) ?? [];
        list.push({ ms: parsedMs, time: t });
        dayBarsMap.set(day, list);
      }
    }
    // 同一根 K 线同一方向（上方/下方）的多次分批成交/TWAP 拆单合并为一个清晰角标（如 AI·平×18），
    // 避免几十个箭头竖向叠成高楼遮挡价格轴与 K 线。
    const grouped = new Map<
      string,
      { marker: SeriesMarker<Time>; count: number; baseLabel: string }
    >();
    for (const m of markers) {
      const day = m.date.slice(0, 10);
      let targetTime: Time | undefined = exactLookup.get(m.date);
      if (targetTime === undefined && isIntraday && m.date.length > 10) {
        const mMs = Date.parse(m.date.replace(' ', 'T'));
        const sameDayBars = dayBarsMap.get(day);
        if (Number.isFinite(mMs) && sameDayBars && sameDayBars.length > 0) {
          let best = sameDayBars[0];
          let bestDiff = Math.abs(sameDayBars[0].ms - mMs);
          for (const item of sameDayBars) {
            const diff = Math.abs(item.ms - mMs);
            if (diff < bestDiff) {
              bestDiff = diff;
              best = item;
            }
          }
          targetTime = best.time;
        }
      }
      if (targetTime === undefined) {
        targetTime = dayFirstLookup.get(day);
      }
      if (targetTime === undefined) continue;
      const isBuyLike = m.side === 'B' || m.side === 'T+';
      const isSwingT = m.side === 'T+' || m.side === 'T-';
      const position: 'belowBar' | 'aboveBar' = isBuyLike ? 'belowBar' : 'aboveBar';
      const baseLabel = m.label ?? m.side;
      const groupKey = `${String(targetTime)}::${position}`;
      const existing = grouped.get(groupKey);
      if (existing) {
        existing.count += 1;
        existing.baseLabel = baseLabel;
        existing.marker = {
          time: targetTime,
          position,
          color: isSwingT ? '#f59e0b' : isBuyLike ? '#38bdf8' : '#c084fc',
          shape: isBuyLike ? 'arrowUp' : 'arrowDown',
          text: `${baseLabel}×${existing.count}`,
        };
      } else {
        grouped.set(groupKey, {
          count: 1,
          baseLabel,
          marker: {
            time: targetTime,
            position,
            color: isSwingT ? '#f59e0b' : isBuyLike ? '#38bdf8' : '#c084fc',
            shape: isBuyLike ? 'arrowUp' : 'arrowDown',
            text: baseLabel,
          },
        });
      }
    }
    const sortedMarkers: SeriesMarker<Time>[] = Array.from(grouped.values()).map((g) => g.marker);
    sortedMarkers.sort((a, b) => {
      if (typeof a.time === 'number' && typeof b.time === 'number') return a.time - b.time;
      return String(a.time).localeCompare(String(b.time));
    });
    try {
      plugin.setMarkers(sortedMarkers);
    } catch {
      // ignore stale plugin during teardown
    }
  }, [cleanBars, markers, isIntraday, isIntradayChart]);

  // Position COST/SL/TP/LIQ + Preview + Working Orders + User Horizontal Alert Lines
  useEffect(() => {
    const series = mainSeriesRef.current;
    if (!series) return;
    for (const pl of priceLinesRef.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        // ignore removed
      }
    }
    const nextLines: IPriceLine[] = [];
    const addLine = (
      price: number | null | undefined,
      color: string,
      lineStyle: LineStyle,
      title: string
    ) => {
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return;
      nextLines.push(
        series.createPriceLine({
          price,
          color,
          lineWidth: 1,
          lineStyle,
          axisLabelVisible: true,
          title,
        })
      );
    };

    if (!isBackAdjusted) {
      addLine(overlays?.entryPrice, '#e2e8f0', LineStyle.Dashed, 'COST');
      addLine(overlays?.takeProfitPrice, '#ef4444', LineStyle.Dotted, 'TP');
      addLine(overlays?.stopLossPrice, '#f59e0b', LineStyle.Dotted, 'SL');
      addLine(overlays?.liquidationPrice, '#c084fc', LineStyle.Solid, 'LIQ');
      addLine(overlays?.previewLimitPrice, '#38bdf8', LineStyle.LargeDashed, 'LIMIT');
      addLine(overlays?.previewStopLossPrice, '#fbbf24', LineStyle.Dashed, '预SL');
      addLine(overlays?.previewTakeProfitPrice, '#f87171', LineStyle.Dashed, '预TP');
      for (const wo of overlays?.workingOrders ?? []) {
        addLine(wo.price, wo.isBuy ? '#38bdf8' : '#c084fc', LineStyle.SparseDotted, wo.label);
      }
    }
    for (const hl of hlines) {
      addLine(hl.price, '#fbbf24', LineStyle.Dashed, '预警线');
    }
    priceLinesRef.current = nextLines;
  }, [
    overlays,
    hlines,
    cleanBars,
    overlayFlags,
    showVolPane,
    showRsiPane,
    showMacdPane,
    decimals,
    height,
    isIntraday,
    isIntradayChart,
    isBackAdjusted,
    viewKey,
  ]);

  const refBasePx =
    isIntradayChart && prevClose && prevClose > 0
      ? prevClose
      : prevBar?.close ?? activeBar?.open ?? 0;
  const barRetPct =
    activeBar && refBasePx > 0 ? ((activeBar.close - refBasePx) / refBasePx) * 100 : 0;
  const barAmpPct =
    activeBar && refBasePx > 0 ? ((activeBar.high - activeBar.low) / refBasePx) * 100 : 0;
  const activeVwapOrMa =
    isIntradayChart && typeof activeBar?.vwap === 'number' && activeBar.vwap > 0
      ? activeBar.vwap
      : activeBar
        ? ma20Map.get(barKey(activeBar)) ?? null
        : null;
  const devPct =
    activeBar && activeVwapOrMa && activeVwapOrMa > 0
      ? ((activeBar.close - activeVwapOrMa) / activeVwapOrMa) * 100
      : null;

  const hasAnyDrawing = hlines.length > 0 || trends.length > 0 || rulers.length > 0 || Boolean(pendingAnchor);

  return (
    <div
      className="flex h-full max-h-full flex-col gap-1.5"
      style={fillHeight ? undefined : { height }}
    >
      {/* Top Toolbar: Timeframes + FQT + Indicator Toggles + Drawing Tools */}
      {(onTimeframeChange || showIndicatorBar) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {onTimeframeChange ? (
              <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5 font-mono">
                {(
                  [
                    { id: 'intraday', label: '分时' },
                    { id: '5m', label: '5m' },
                    { id: '15m', label: '15m' },
                    { id: '30m', label: '30m' },
                    { id: '1h', label: '1H' },
                    { id: '1d', label: '日线' },
                    { id: '1w', label: '周线' },
                  ] as const
                ).map((tf) => (
                  <button
                    key={tf.id}
                    type="button"
                    onClick={() => onTimeframeChange(tf.id)}
                    className={`rounded px-1.5 py-0.5 font-semibold transition ${
                      timeframe === tf.id
                        ? tf.id === 'intraday'
                          ? 'bg-amber-500/25 text-amber-200'
                          : 'bg-sky-500/25 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tf.label}
                  </button>
                ))}
              </div>
            ) : (
              <span className="font-mono text-slate-400">{symbol}</span>
            )}

            {/* FQT Adjustment Switcher for A-share K-line */}
            {isA && onFqtChange && !isIntradayChart && (
              <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5 text-[11px]">
                {(
                  [
                    { id: 1, label: '前复权' },
                    { id: 2, label: '后复权' },
                    { id: 0, label: '不复权' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onFqtChange(item.id)}
                    className={`rounded px-1.5 py-0.5 font-semibold transition ${
                      fqt === item.id
                        ? 'bg-slate-700/80 text-sky-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {showIndicatorBar && (
            <div className="flex flex-wrap items-center gap-1.5 font-mono">
              {!isIntradayChart && (
                <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5">
                  {(['MA', 'EMA', 'BOLL', 'VWAP'] as const).map((ind) => (
                    <button
                      key={ind}
                      type="button"
                      onClick={() =>
                        setOverlayFlags((prev) => ({ ...prev, [ind]: !prev[ind] }))
                      }
                      className={`rounded px-1.5 py-0.5 transition ${
                        overlayFlags[ind]
                          ? 'bg-slate-700/80 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {ind}
                    </button>
                  ))}
                </div>
              )}

              {/* Independent Stackable Sub-Panes (VOL + RSI + MACD) */}
              <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5">
                <button
                  type="button"
                  onClick={() => setShowVolPane((v) => !v)}
                  className={`rounded px-1.5 py-0.5 transition ${
                    showVolPane
                      ? 'bg-slate-700/80 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  VOL
                </button>
                {!isIntradayChart && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowRsiPane((v) => !v)}
                      className={`rounded px-1.5 py-0.5 transition ${
                        showRsiPane
                          ? 'bg-slate-700/80 text-purple-300'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      RSI
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMacdPane((v) => !v)}
                      className={`rounded px-1.5 py-0.5 transition ${
                        showMacdPane
                          ? 'bg-slate-700/80 text-sky-300'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      MACD
                    </button>
                  </>
                )}
              </div>

              {/* Lightweight Drawing Tools */}
              <div className="inline-flex items-center rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5">
                <button
                  type="button"
                  title="指针模式（双击价位可填限价单）"
                  onClick={() => {
                    setDrawTool('cursor');
                    setPendingAnchor(null);
                  }}
                  className={`rounded px-1.5 py-0.5 transition ${
                    drawTool === 'cursor'
                      ? 'bg-slate-700/80 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <MousePointer className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="画水平价格预警线（点击图表放置）"
                  onClick={() => {
                    setDrawTool((d) => (d === 'hline' ? 'cursor' : 'hline'));
                    setPendingAnchor(null);
                  }}
                  className={`rounded px-1.5 py-0.5 transition ${
                    drawTool === 'hline'
                      ? 'bg-amber-500/25 text-amber-200'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Minus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="画两点趋势连线（依次点击起点与终点）"
                  onClick={() => {
                    setDrawTool((d) => (d === 'trend' ? 'cursor' : 'trend'));
                    setPendingAnchor(null);
                  }}
                  className={`rounded px-1.5 py-0.5 transition ${
                    drawTool === 'trend'
                      ? 'bg-sky-500/25 text-sky-200'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <TrendingUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="涨跌幅与周期测距尺（依次点击两点）"
                  onClick={() => {
                    setDrawTool((d) => (d === 'ruler' ? 'cursor' : 'ruler'));
                    setPendingAnchor(null);
                  }}
                  className={`rounded px-1.5 py-0.5 transition ${
                    drawTool === 'ruler'
                      ? 'bg-purple-500/25 text-purple-200'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Ruler className="h-3 w-3" />
                </button>
                {hasAnyDrawing && (
                  <button
                    type="button"
                    title="清除图上全部画线"
                    onClick={() => {
                      setHlines([]);
                      setTrends([]);
                      setRulers([]);
                      setPendingAnchor(null);
                    }}
                    className="rounded px-1.5 py-0.5 text-rose-300 transition hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  savedRangeRef.current = null;
                  chartRef.current?.timeScale().fitContent();
                }}
                title="重置 K 线缩放至全览视野"
                className="cursor-pointer rounded-md border border-white/[0.08] bg-[#0b0f17] px-2 py-0.5 font-sans text-[11px] text-slate-300 transition hover:border-sky-400/45 hover:text-white"
              >
                重置视野
              </button>
            </div>
          )}
        </div>
      )}

      {/* Chart Viewport */}
      <div
        className={`relative min-h-0 flex-1 overflow-hidden rounded-lg border border-white/[0.11] bg-[#070a10] ${
          drawTool !== 'cursor' ? 'cursor-crosshair' : ''
        }`}
      >
        {/* Crosshair Telemetry HUD */}
        <div className="pointer-events-none absolute left-2.5 top-2 z-10 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded bg-[#090d14]/88 px-2 py-0.5 font-mono text-[11px] backdrop-blur-sm">
          <span className="font-bold text-slate-200">{symbol || '--'}</span>
          {activeBar ? (
            <>
              <span className="text-slate-400">{activeBar.date}</span>
              {isIntradayChart ? (
                <>
                  <span>
                    现价{' '}
                    <strong className={barRetPct >= 0 ? 'text-red-400' : 'text-emerald-400'}>
                      {fmtPx(activeBar.close, decimals)} ({barRetPct >= 0 ? '+' : ''}
                      {barRetPct.toFixed(2)}%)
                    </strong>
                  </span>
                  {typeof activeBar.vwap === 'number' && activeBar.vwap > 0 && (
                    <span>
                      均价 <strong className="text-amber-300">{fmtPx(activeBar.vwap, decimals)}</strong>
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span>
                    O <strong className="text-slate-200">{fmtPx(activeBar.open, decimals)}</strong>
                  </span>
                  <span>
                    H <strong className="text-slate-200">{fmtPx(activeBar.high, decimals)}</strong>
                  </span>
                  <span>
                    L <strong className="text-slate-200">{fmtPx(activeBar.low, decimals)}</strong>
                  </span>
                  <span>
                    C{' '}
                    <strong className={barRetPct >= 0 ? 'text-red-400' : 'text-emerald-400'}>
                      {fmtPx(activeBar.close, decimals)} ({barRetPct >= 0 ? '+' : ''}
                      {barRetPct.toFixed(2)}%)
                    </strong>
                  </span>
                  <span className="hidden text-slate-400 sm:inline">
                    振幅 {barAmpPct.toFixed(2)}%
                  </span>
                </>
              )}
              {devPct !== null && (
                <span className="hidden text-sky-300 md:inline">
                  距{isIntradayChart ? 'VWAP' : 'MA20'} {devPct >= 0 ? '+' : ''}
                  {devPct.toFixed(2)}%
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-500">暂无 K 线数据</span>
          )}
        </div>

        {/* Drawing Mode Helper Prompt */}
        {drawTool !== 'cursor' && (
          <div className="pointer-events-none absolute right-14 top-2 z-20 rounded border border-amber-400/40 bg-[#0d1320]/95 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
            {drawTool === 'hline'
              ? '点击图上任意价位放置水平预警线'
              : pendingAnchor
                ? '请点击第 2 个锚点完成绘制'
                : drawTool === 'trend'
                  ? '请点击趋势线起点'
                  : '请点击测距起点'}
          </div>
        )}

        {/* Vector Overlay for Trend Lines & Price/Bar Rulers */}
        {(projectedVectors.trends.length > 0 ||
          projectedVectors.rulers.length > 0 ||
          projectedVectors.pending) && (
          <svg className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible">
            {projectedVectors.trends.map((t) => (
              <g key={t.id}>
                <line
                  x1={t.x1}
                  y1={t.y1}
                  x2={t.x2}
                  y2={t.y2}
                  stroke="#38bdf8"
                  strokeWidth={1.6}
                />
                <circle cx={t.x1} cy={t.y1} r={3} fill="#38bdf8" />
                <circle cx={t.x2} cy={t.y2} r={3} fill="#38bdf8" />
              </g>
            ))}

            {projectedVectors.rulers.map((r) => {
              const rx = Math.min(r.x1, r.x2);
              const ry = Math.min(r.y1, r.y2);
              const rw = Math.max(2, Math.abs(r.x2 - r.x1));
              const rh = Math.max(2, Math.abs(r.y2 - r.y1));
              const isUp = r.pct >= 0;
              const midX = Math.max(58, (r.x1 + r.x2) / 2);
              const midY = Math.max(16, (r.y1 + r.y2) / 2);
              return (
                <g key={r.id}>
                  <rect
                    x={rx}
                    y={ry}
                    width={rw}
                    height={rh}
                    fill={isUp ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)'}
                    stroke={isUp ? 'rgba(248, 113, 113, 0.65)' : 'rgba(52, 211, 153, 0.65)'}
                    strokeDasharray="3 3"
                  />
                  <line
                    x1={r.x1}
                    y1={r.y1}
                    x2={r.x2}
                    y2={r.y2}
                    stroke={isUp ? '#f87171' : '#34d399'}
                    strokeWidth={1.4}
                  />
                  <rect
                    x={midX - 52}
                    y={midY - 11}
                    width={104}
                    height={20}
                    rx={4}
                    fill="rgba(7, 11, 20, 0.92)"
                    stroke={isUp ? '#f87171' : '#34d399'}
                  />
                  <text
                    x={midX}
                    y={midY + 3}
                    textAnchor="middle"
                    fill={isUp ? '#fecaca' : '#a7f3d0'}
                    fontSize={10}
                    fontFamily="monospace"
                    fontWeight="bold"
                  >
                    {r.pct >= 0 ? '+' : ''}
                    {r.pct.toFixed(2)}% · {r.barDelta}根
                  </text>
                </g>
              );
            })}

            {projectedVectors.pending && (
              <circle
                cx={projectedVectors.pending.x}
                cy={projectedVectors.pending.y}
                r={4}
                fill="#fbbf24"
                stroke="#ffffff"
                strokeWidth={1}
              />
            )}
          </svg>
        )}

        {/* Live Last-Price Pulsing Beacon */}
        {beaconPos && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2"
            style={{ left: beaconPos.x, top: beaconPos.y }}
          >
            <span
              className={`vfx-live-beacon block h-2.5 w-2.5 rounded-full ring-2 ${
                beaconPos.up
                  ? 'bg-red-400 ring-red-400/35'
                  : 'bg-emerald-400 ring-emerald-400/35'
              }`}
            />
          </div>
        )}

        <ChartTelemetryVeil
          loading={loading}
          hasExistingBars={cleanBars.length >= 2}
          label={`同步 ${isIntradayChart ? '分时' : timeframe.toUpperCase()} 实盘行情...`}
        />

        {!loading && cleanBars.length < 2 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            {isIntradayChart
              ? '当前标的暂无分时采样数据，请切换日线或选择其他标的'
              : '当前周期暂无足够 K 线样本，请切换日线或选择其他标的'}
          </div>
        ) : (
          <div ref={containerRef} className="h-full w-full" />
        )}
      </div>
    </div>
  );
}

export interface EquitySeriesPoint {
  date: string;
  equity: number;
  benchmark?: number;
}

export function QuantEquityChartCanvas({
  points,
  height = 240,
  primaryLabel = '策略净值',
  benchmarkLabel = '基准指数',
}: {
  points: EquitySeriesPoint[];
  height?: number;
  primaryLabel?: string;
  benchmarkLabel?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const cleanPts = useMemo(() => {
    const map = new Map<string, EquitySeriesPoint>();
    for (const p of points) {
      if (!p.date || !Number.isFinite(p.equity)) continue;
      map.set(p.date, p);
    }
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [points]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || cleanPts.length < 2) return;

    const initHeight = el.clientHeight > 40 ? el.clientHeight : height;
    const chart = createChart(el, {
      width: Math.max(120, el.clientWidth),
      height: initHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#070a10' },
        textColor: '#94a3b8',
        fontFamily: 'var(--font-jetbrains-mono), ui-monospace, monospace',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.06)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
      },
      rightPriceScale: { borderColor: 'rgba(148, 163, 184, 0.14)' },
      timeScale: { borderColor: 'rgba(148, 163, 184, 0.14)' },
    });

    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: '#38bdf8',
      topColor: 'rgba(56, 189, 248, 0.24)',
      bottomColor: 'rgba(56, 189, 248, 0.01)',
      lineWidth: 2,
      title: primaryLabel,
    });
    areaSeries.setData(
      cleanPts.map((p) => ({
        time: p.date as Time,
        value: Number(p.equity.toFixed(2)),
      }))
    );

    const hasBench = cleanPts.some((p) => typeof p.benchmark === 'number');
    if (hasBench) {
      const benchSeries = chart.addSeries(LineSeries, {
        color: '#94a3b8',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        title: benchmarkLabel,
      });
      benchSeries.setData(
        cleanPts
          .filter((p) => typeof p.benchmark === 'number')
          .map((p) => ({
            time: p.date as Time,
            value: Number((p.benchmark ?? 0).toFixed(2)),
          }))
      );
    }

    chart.timeScale().fitContent();

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0) {
        const nextH = rect.height > 40 ? Math.floor(rect.height) : undefined;
        chart.applyOptions(
          nextH
            ? { width: Math.floor(rect.width), height: nextH }
            : { width: Math.floor(rect.width) }
        );
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [cleanPts, height, primaryLabel, benchmarkLabel]);

  return (
    <div
      className="relative w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#090d14]"
      style={{ height }}
    >
      {cleanPts.length < 2 ? (
        <div className="flex h-full items-center justify-center text-xs text-slate-400">
          净值样本不足 2 个交易日，运行推演或回测后自动绘制曲线
        </div>
      ) : (
        <div ref={containerRef} className="h-full w-full" />
      )}
    </div>
  );
}

interface UnderwaterChartProps {
  points: { date: string; equity: number }[];
  height?: number;
}

export function QuantUnderwaterChartCanvas({
  points,
  height = 104,
}: UnderwaterChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const ddPts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of points) {
      if (p.date && Number.isFinite(p.equity) && p.equity > 0) {
        map.set(p.date, p.equity);
      }
    }
    const sorted = Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const out: { date: string; ddPct: number }[] = [];
    let peak = 0;
    for (const [date, eq] of sorted) {
      if (eq > peak) peak = eq;
      const ddPct = peak > 0 ? ((eq - peak) / peak) * 100 : 0;
      out.push({ date, ddPct: Number(ddPct.toFixed(2)) });
    }
    return out;
  }, [points]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || ddPts.length < 2) return;

    const chart = createChart(el, {
      width: el.clientWidth || 600,
      height,
      layout: {
        background: { type: ColorType.Solid, color: '#090d14' },
        textColor: '#94a3b8',
        fontFamily: 'var(--font-mono), ui-monospace, monospace',
        fontSize: 10,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.05)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
        timeVisible: false,
      },
      localization: {
        priceFormatter: (p: number) => `${p.toFixed(1)}%`,
      },
    });

    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: '#f43f5e',
      topColor: 'rgba(244, 63, 94, 0.02)',
      bottomColor: 'rgba(244, 63, 94, 0.32)',
      lineWidth: 1,
      title: '水下回撤%',
    });
    areaSeries.setData(
      ddPts.map((p) => ({
        time: p.date as Time,
        value: p.ddPct,
      }))
    );

    chart.timeScale().fitContent();

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0) {
        const nextH = rect.height > 40 ? Math.floor(rect.height) : undefined;
        chart.applyOptions(
          nextH
            ? { width: Math.floor(rect.width), height: nextH }
            : { width: Math.floor(rect.width) }
        );
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [ddPts, height]);

  if (ddPts.length < 2) return null;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between px-1 text-[11px] text-slate-400">
        <span className="font-semibold text-slate-300">水下回撤曲线 (Underwater Drawdown %)</span>
        <span className="font-mono text-rose-300">
          最大回撤 {Math.min(...ddPts.map((d) => d.ddPct)).toFixed(2)}%
        </span>
      </div>
      <div
        className="relative w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#090d14]"
        style={{ height }}
      >
        <div ref={containerRef} className="h-full w-full" />
      </div>
    </div>
  );
}
