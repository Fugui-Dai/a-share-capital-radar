'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';

export type ChartTimeframe = '15m' | '1h' | '1d' | '1w';

export interface KlineBarInput {
  time?: string | number;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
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
}

interface QuantChartCanvasProps {
  symbol: string;
  bars: KlineBarInput[];
  markers?: ChartExecutionMarker[];
  overlays?: ChartPriceOverlay;
  decimals?: number;
  height?: number;
  loading?: boolean;
  timeframe?: ChartTimeframe;
  onTimeframeChange?: (tf: ChartTimeframe) => void;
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
  decimals = 2,
  height = 360,
  loading = false,
  timeframe = '1d',
  onTimeframeChange,
  showIndicatorBar = true,
}: QuantChartCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);
  const savedRangeRef = useRef<{ key: string; from: number; to: number } | null>(null);
  const [hoverBar, setHoverBar] = useState<KlineBarInput | null>(null);
  const [overlayInd, setOverlayInd] = useState<'MA' | 'EMA' | 'BOLL'>('MA');
  const [subPane, setSubPane] = useState<'VOL' | 'RSI' | 'MACD'>('VOL');

  const isIntraday = timeframe === '15m' || timeframe === '1h';
  const viewKey = `${symbol}::${timeframe}`;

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

  const activeBar = hoverBar ?? cleanBars[cleanBars.length - 1] ?? null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || cleanBars.length < 2) return;

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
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
        scaleMargins: { top: 0.14, bottom: 0.25 },
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
        timeVisible: isIntraday,
        secondsVisible: false,
      },
      localization: {
        priceFormatter: (p: number) => fmtPx(p, decimals),
      },
    });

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

    // Overlay Indicator
    if (overlayInd === 'MA') {
      const ma5 = computeSma(cleanBars, 5);
      const ma20 = computeSma(cleanBars, 20);
      if (ma5.length > 0) {
        const s = chart.addSeries(LineSeries, {
          color: '#f59e0b',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.setData(ma5);
      }
      if (ma20.length > 0) {
        const s = chart.addSeries(LineSeries, {
          color: '#38bdf8',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.setData(ma20);
      }
    } else if (overlayInd === 'EMA') {
      const e12 = computeEma(cleanBars, 12);
      const e26 = computeEma(cleanBars, 26);
      if (e12.length > 0) {
        const s = chart.addSeries(LineSeries, {
          color: '#fb7185',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.setData(e12);
      }
      if (e26.length > 0) {
        const s = chart.addSeries(LineSeries, {
          color: '#818cf8',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.setData(e26);
      }
    } else if (overlayInd === 'BOLL') {
      const mid = computeSma(cleanBars, 20);
      const boll = computeBollinger(cleanBars, 20, 2);
      if (mid.length > 0) {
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

    // Sub-pane Indicator (VOL / RSI14 / MACD)
    if (subPane === 'VOL') {
      const hasVol = cleanBars.some((b) => (b.volume ?? 0) > 0);
      if (hasVol) {
        const volSeries = chart.addSeries(HistogramSeries, {
          priceFormat: { type: 'volume' },
          priceScaleId: 'sub',
        });
        volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
        volSeries.setData(
          cleanBars.map((b) => ({
            time: barKey(b),
            value: b.volume ?? 0,
            color:
              b.close >= b.open
                ? 'rgba(239, 68, 68, 0.28)'
                : 'rgba(16, 185, 129, 0.28)',
          }))
        );
      }
    } else if (subPane === 'RSI') {
      const rsiData = computeRsiSeries(cleanBars, 14);
      if (rsiData.length > 0) {
        const rsiSeries = chart.addSeries(LineSeries, {
          color: '#c084fc',
          lineWidth: 1,
          priceScaleId: 'sub',
          priceLineVisible: false,
          lastValueVisible: true,
        });
        rsiSeries.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0.02 } });
        rsiSeries.setData(rsiData);
      }
    } else if (subPane === 'MACD') {
      const macd = computeMacdHistogram(cleanBars);
      if (macd.hist.length > 0) {
        const histS = chart.addSeries(HistogramSeries, {
          priceScaleId: 'sub',
          priceLineVisible: false,
          lastValueVisible: false,
        });
        histS.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0.02 } });
        histS.setData(macd.hist);
        const difS = chart.addSeries(LineSeries, {
          color: '#38bdf8',
          lineWidth: 1,
          priceScaleId: 'sub',
          priceLineVisible: false,
          lastValueVisible: false,
        });
        difS.setData(macd.dif);
        const deaS = chart.addSeries(LineSeries, {
          color: '#f59e0b',
          lineWidth: 1,
          priceScaleId: 'sub',
          priceLineVisible: false,
          lastValueVisible: false,
        });
        deaS.setData(macd.dea);
      }
    }

    // B/S & Intraday T+/T- Execution Markers (on daily bars)
    if (!isIntraday) {
      const barDates = new Set(cleanBars.map((b) => b.date));
      const sortedMarkers: SeriesMarker<Time>[] = markers
        .filter((m) => barDates.has(m.date))
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((m) => {
          const isBuyLike = m.side === 'B' || m.side === 'T+';
          const isSwingT = m.side === 'T+' || m.side === 'T-';
          return {
            time: m.date as Time,
            position: isBuyLike ? 'belowBar' : 'aboveBar',
            color: isSwingT ? '#f59e0b' : isBuyLike ? '#38bdf8' : '#c084fc',
            shape: isBuyLike ? 'arrowUp' : 'arrowDown',
            text: m.label ?? m.side,
          };
        });
      if (sortedMarkers.length > 0) {
        createSeriesMarkers(candleSeries, sortedMarkers);
      }
    }

    // Position Lines + Live Order Ticket Preview Lines
    if (overlays?.entryPrice && overlays.entryPrice > 0) {
      candleSeries.createPriceLine({
        price: overlays.entryPrice,
        color: '#e2e8f0',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'COST',
      });
    }
    if (overlays?.takeProfitPrice && overlays.takeProfitPrice > 0) {
      candleSeries.createPriceLine({
        price: overlays.takeProfitPrice,
        color: '#ef4444',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: 'TP',
      });
    }
    if (overlays?.stopLossPrice && overlays.stopLossPrice > 0) {
      candleSeries.createPriceLine({
        price: overlays.stopLossPrice,
        color: '#f59e0b',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: 'SL',
      });
    }
    if (overlays?.liquidationPrice && overlays.liquidationPrice > 0) {
      candleSeries.createPriceLine({
        price: overlays.liquidationPrice,
        color: '#c084fc',
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: 'LIQ',
      });
    }
    if (overlays?.previewLimitPrice && overlays.previewLimitPrice > 0) {
      candleSeries.createPriceLine({
        price: overlays.previewLimitPrice,
        color: '#38bdf8',
        lineWidth: 1,
        lineStyle: LineStyle.LargeDashed,
        axisLabelVisible: true,
        title: 'LIMIT',
      });
    }
    if (overlays?.previewStopLossPrice && overlays.previewStopLossPrice > 0) {
      candleSeries.createPriceLine({
        price: overlays.previewStopLossPrice,
        color: '#fbbf24',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '预SL',
      });
    }
    if (overlays?.previewTakeProfitPrice && overlays.previewTakeProfitPrice > 0) {
      candleSeries.createPriceLine({
        price: overlays.previewTakeProfitPrice,
        color: '#f87171',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '预TP',
      });
    }

    chartRef.current = chart;
    // Preserve user zoom & pan across auto-refreshes and preview line edits for the same symbol+timeframe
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
    });

    const barLookup = new Map<string | number, KlineBarInput>(
      cleanBars.map((b) => [b.time ?? b.date, b])
    );
    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoverBar(null);
        return;
      }
      const key =
        typeof param.time === 'string' || typeof param.time === 'number'
          ? param.time
          : '';
      setHoverBar(barLookup.get(key) ?? null);
    });

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0) {
        chart.applyOptions({ width: Math.floor(rect.width) });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      if (chartRef.current === chart) chartRef.current = null;
      chart.remove();
    };
  }, [cleanBars, markers, overlays, decimals, height, overlayInd, subPane, isIntraday, viewKey]);

  const barRetPct =
    activeBar && activeBar.open > 0
      ? ((activeBar.close - activeBar.open) / activeBar.open) * 100
      : 0;

  return (
    <div className="flex flex-col gap-1.5" style={{ height }}>
      {/* Top Toolbar: Timeframes + Indicator Toggles */}
      {(onTimeframeChange || showIndicatorBar) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 text-[11px]">
          {onTimeframeChange ? (
            <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5 font-mono">
              {(
                [
                  { id: '15m', label: '15m' },
                  { id: '1h', label: '1H' },
                  { id: '1d', label: '日线' },
                  { id: '1w', label: '周线' },
                ] as const
              ).map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() => onTimeframeChange(tf.id)}
                  className={`rounded px-2 py-0.5 font-semibold transition ${
                    timeframe === tf.id
                      ? 'bg-sky-500/25 text-white'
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

          {showIndicatorBar && (
            <div className="flex flex-wrap items-center gap-1.5 font-mono">
              <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5">
                {(['MA', 'EMA', 'BOLL'] as const).map((ind) => (
                  <button
                    key={ind}
                    type="button"
                    onClick={() => setOverlayInd(ind)}
                    className={`rounded px-1.5 py-0.5 transition ${
                      overlayInd === ind
                        ? 'bg-slate-700/80 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {ind}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0f17] p-0.5">
                {(['VOL', 'RSI', 'MACD'] as const).map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => setSubPane(sub)}
                    className={`rounded px-1.5 py-0.5 transition ${
                      subPane === sub
                        ? 'bg-slate-700/80 text-sky-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {sub}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  savedRangeRef.current = null;
                  chartRef.current?.timeScale().fitContent();
                }}
                title="重置 K 线缩放至全览视野"
                className="cursor-pointer rounded-md border border-white/[0.08] bg-[#0b0f17] px-2 py-0.5 font-sans text-[10px] text-slate-300 transition hover:border-sky-400/45 hover:text-white"
              >
                重置视野
              </button>
            </div>
          )}
        </div>
      )}

      {/* Chart Viewport */}
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-white/[0.11] bg-[#070a10]">
        <div className="pointer-events-none absolute left-2.5 top-2 z-10 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded bg-[#090d14]/85 px-2 py-0.5 font-mono text-[11px] backdrop-blur-sm">
          <span className="font-bold text-slate-200">{symbol || '--'}</span>
          {activeBar ? (
            <>
              <span className="text-slate-400">{activeBar.date}</span>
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
            </>
          ) : (
            <span className="text-slate-500">暂无 K 线数据</span>
          )}
        </div>

        {loading && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#090d14]/75 text-xs text-slate-300 backdrop-blur-[1px]">
            正在同步 TradingView {timeframe.toUpperCase()} 实盘行情...
          </div>
        )}

        {!loading && cleanBars.length < 2 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            当前周期暂无足够 K 线样本，请切换日线或选择其他标的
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

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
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
        chart.applyOptions({ width: Math.floor(rect.width) });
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

/**
 * Institutional Underwater Drawdown Curve (percentage drawdown from running peak equity).
 */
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
        chart.applyOptions({ width: Math.floor(rect.width) });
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
      <div className="flex items-center justify-between px-1 text-[10px] text-slate-400">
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
