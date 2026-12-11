'use client';

import React, { useEffect, useState } from 'react';
import { Activity, X, Zap } from 'lucide-react';
import { TRADING_AXIS_TICKS, timeToTradingProgress } from '@/lib/ashare-time';
import { EtfDailyBar, EtfRealtimeItem } from '@/lib/types';

interface EtfDetailDrawerProps {
  item: EtfRealtimeItem | null;
  threshold: number;
  cacheResetSeq?: number;
  onClose: () => void;
  onTradeStock?: (tsCode: string) => void;
}

interface DetailPayload {
  dailyBars: EtfDailyBar[];
  minutePoints: { time: string; price: number }[];
}

const ETF_DETAIL_TTL_MS = 60_000;
const etfDetailCache = new Map<string, { data: DetailPayload; expiresAt: number }>();

export function clearEtfDetailCache(): void {
  etfDetailCache.clear();
}

export default function EtfDetailDrawer({
  item,
  threshold,
  cacheResetSeq = 0,
  onClose,
  onTradeStock,
}: EtfDetailDrawerProps) {
  const [loadedDetail, setLoadedDetail] = useState<{
    symbol: string;
    data: DetailPayload;
  } | null>(null);
  const [loadingSymbol, setLoadingSymbol] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [hoverBarIdx, setHoverBarIdx] = useState<number | null>(null);

  const symbol = item ? `${item.market}${item.code}` : '';

  useEffect(() => {
    if (!symbol) {
      const id = requestAnimationFrame(() => setLoadedDetail(null));
      return () => cancelAnimationFrame(id);
    }
    const cached = etfDetailCache.get(symbol);
    if (cached && Date.now() < cached.expiresAt) {
      const id = requestAnimationFrame(() => {
        setLoadedDetail({ symbol, data: cached.data });
        setDetailError(null);
      });
      return () => cancelAnimationFrame(id);
    }
    let cancelled = false;
    const load = async () => {
      setLoadingSymbol(symbol);
      setDetailError(null);
      try {
        const res = await fetch(`/api/etf/detail?symbol=${symbol}`, {
          signal: AbortSignal.timeout(8_000),
          cache: 'no-store',
        });
        if (res.ok) {
          const data: DetailPayload = await res.json();
          etfDetailCache.set(symbol, { data, expiresAt: Date.now() + ETF_DETAIL_TTL_MS });
          if (!cancelled) {
            setLoadedDetail({ symbol, data });
          }
        } else if (!cancelled) {
          setDetailError('加载 ETF 近20日与分时数据失败，已展示基础实时估值');
        }
      } catch {
        if (!cancelled) {
          setDetailError('网络波动导致 ETF 详情拉取超时，稍后重开可重试');
        }
      } finally {
        if (!cancelled) {
          setLoadingSymbol((prev) => (prev === symbol ? null : prev));
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [symbol, cacheResetSeq]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const detail = loadedDetail?.symbol === symbol ? loadedDetail.data : null;
  const loading = loadingSymbol === symbol && !detail;

  const avgYi = item.avg20dTurnoverYuan / 1e8;
  const alertYi = avgYi * threshold;
  const bars = detail?.dailyBars ?? [];
  const maxBarYi = Math.max(
    alertYi * 1.15,
    ...bars.map((b) => b.turnoverYi),
    item.turnoverYuan / 1e8,
    1
  );

  const barW = 280;
  const barH = 115;
  const padL = 28;
  const padR = 8;
  const padT = 14;
  const padB = 20;
  const plotW = barW - padL - padR;
  const plotH = barH - padT - padB;

  const yForTurnover = (yi: number) =>
    padT + plotH - Math.min(1, yi / maxBarYi) * plotH;

  const mins = detail?.minutePoints ?? [];
  const minW = 250;
  const minH = 115;
  const minPlotH = minH - 22;
  const minPrices = mins.map((m) => m.price).filter((p) => p > 0);
  const allMinVals = [...minPrices, item.prevClose].filter((p) => p > 0);
  const minLow = allMinVals.length ? Math.min(...allMinVals) : item.low;
  const minHigh = allMinVals.length ? Math.max(...allMinVals) : item.high;
  const minSpan = minHigh - minLow || item.prevClose * 0.005 || 0.01;
  const yForPrice = (p: number) =>
    8 + minPlotH - ((p - minLow) / minSpan) * minPlotH;

  return (
    <div
      onClick={onClose}
      className="vfx-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/82 p-0 sm:items-center sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${item.name} 实时量能与分时工作台`}
        onClick={(e) => e.stopPropagation()}
        className="bd-hero-frame vfx-modal-enter max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-t-2xl border p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl sm:p-5"
      >
        <div className="flex flex-nowrap items-center justify-between gap-2 border-b border-slate-800 pb-3 whitespace-nowrap">
          <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-2.5 overflow-x-auto no-scrollbar whitespace-nowrap">
            <h2 className="text-turbopack shrink-0 whitespace-nowrap text-lg font-extrabold tracking-tight">{item.name}</h2>
            <span className="shrink-0 whitespace-nowrap rounded bg-slate-800 px-2 py-0.5 font-mono text-xs font-semibold text-slate-200">
              {item.tsCode}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded border border-slate-600/70 bg-slate-800/70 px-2 py-0.5 text-xs font-medium text-slate-200">
              {item.tier}
            </span>
            <span
              className={`shrink-0 whitespace-nowrap font-mono text-base font-extrabold tabular-nums ${
                item.changePct >= 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {item.price.toFixed(3)} ({item.changePct >= 0 ? '↑' : '↓'}
              {Math.abs(item.changePct).toFixed(2)}%)
            </span>
          </div>
          <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
            {onTradeStock && (
              <button
                type="button"
                onClick={() => {
                  onTradeStock(item.tsCode);
                  onClose();
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-sky-400/45 bg-sky-500/20 px-2.5 py-1 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/35"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>去交易</span>
              </button>
            )}
            <button
              type="button"
              aria-label="关闭宽基ETF详情"
              onClick={onClose}
              className="shrink-0 rounded-lg border border-slate-700/80 bg-slate-800/60 p-1.5 text-slate-200 transition hover:border-slate-500 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="bd-inset mt-3 flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap rounded-xl border px-3.5 py-2.5 text-[13px] tabular-nums">
          <span className="text-slate-200">
            实时成交{' '}
            <strong className="font-mono text-sm font-bold text-white">
              {(item.turnoverYuan / 1e8).toFixed(2)}亿
            </strong>
            <span className="mx-1.5 text-slate-300">/</span>
            20日同时段均量{' '}
            <strong className="font-mono font-semibold text-slate-100">
              {avgYi.toFixed(2)}亿
            </strong>
          </span>
          <span className="text-slate-200">
            同时段量比{' '}
            <strong
              className={`font-mono text-base font-extrabold ${
                item.signalLevel === 'ALERT'
                  ? 'text-rose-400'
                  : item.signalLevel === 'WATCH'
                  ? 'text-amber-300'
                  : 'text-white'
              }`}
            >
              {item.volumeRatio.toFixed(2)}x
            </strong>
            <span className="ml-2 text-xs text-slate-300">
              (您的预警线 {threshold}x)
            </span>
          </span>
        </div>

        {loading && (
          <div className="mt-3 flex items-center gap-2 text-xs text-slate-300">
            <Activity className="h-3.5 w-3.5 animate-spin text-cyan-400" />
            <span>加载近20日成交柱状与实时分时...</span>
          </div>
        )}

        {detailError && !detail && (
          <div className="mt-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            {detailError}
          </div>
        )}

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="bd-inset relative rounded-xl border p-3 sm:col-span-6">
          <div className="flex h-6 flex-nowrap items-center justify-between gap-2 whitespace-nowrap text-xs">
            <span className="min-w-0 truncate font-semibold text-slate-100">
              {hoverBarIdx !== null && bars[hoverBarIdx]
                ? `${bars[hoverBarIdx].date.slice(5)} · ${bars[hoverBarIdx].turnoverYi.toFixed(1)}亿 (${bars[hoverBarIdx].changePct >= 0 ? '↑' : '↓'}${Math.abs(bars[hoverBarIdx].changePct).toFixed(2)}%)`
                : '近20日成交额(亿)'}
            </span>
            <span className="shrink-0 text-slate-300">{threshold}x线 {alertYi.toFixed(0)}亿</span>
          </div>
          <svg
            viewBox={`0 0 ${barW} ${barH}`}
            className="mt-1.5 w-full overflow-visible select-none"
            onMouseLeave={() => setHoverBarIdx(null)}
          >
            <line
              x1={padL}
              y1={yForTurnover(avgYi)}
              x2={barW - padR}
              y2={yForTurnover(avgYi)}
              stroke="#fbbf24"
              strokeWidth={1}
              strokeDasharray="4 2"
            />
            <line
              x1={padL}
              y1={yForTurnover(alertYi)}
              x2={barW - padR}
              y2={yForTurnover(alertYi)}
              stroke="#ef4444"
              strokeWidth={1}
              strokeDasharray="4 2"
            />
            {bars.map((b, idx) => {
              const slotW = plotW / Math.max(1, bars.length);
              const bw = Math.max(4, slotW * 0.65);
              const x = padL + idx * slotW + (slotW - bw) / 2;
              const y = yForTurnover(b.turnoverYi);
              const h = Math.max(2, padT + plotH - y);
              const isLast = idx === bars.length - 1;
              const fillColor = isLast
                ? '#38bdf8'
                : b.changePct >= 0
                ? '#ef4444'
                : '#10b981';
              return (
                <rect
                  key={b.date}
                  x={x}
                  y={y}
                  width={bw}
                  height={h}
                  rx={1.5}
                  fill={fillColor}
                  opacity={hoverBarIdx === idx ? 1 : 0.8}
                  onMouseEnter={() => setHoverBarIdx(idx)}
                />
              );
            })}
            <text x={padL - 4} y={padT + 8} textAnchor="end" fill="#cbd5e1" fontSize="12">
              {maxBarYi.toFixed(0)}
            </text>
            <text x={padL - 4} y={padT + plotH} textAnchor="end" fill="#cbd5e1" fontSize="12">
              0
            </text>
            {bars.length > 0 && (
              <>
                <text x={padL} y={barH - 4} fill="#cbd5e1" fontSize="12">
                  {bars[0].date.slice(5)}
                </text>
                <text x={barW - padR} y={barH - 4} textAnchor="end" fill="#e2e8f0" fontSize="12">
                  {bars[bars.length - 1].date.slice(5)}
                </text>
              </>
            )}
          </svg>
        </div>

        <div className="bd-inset rounded-xl border p-3 sm:col-span-6">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-100">当日分时走势</span>
            <span className="text-slate-300">昨收 {item.prevClose.toFixed(3)}</span>
          </div>
          {mins.length > 1 ? (
            <svg viewBox={`0 0 ${minW} ${minH}`} className="mt-1.5 w-full overflow-visible">
              {TRADING_AXIS_TICKS.map((tk) => {
                const tx = tk.progress * minW;
                return (
                  <g key={tk.label}>
                    <line
                      x1={tx}
                      y1={0}
                      x2={tx}
                      y2={minH - 16}
                      stroke="#1e293b"
                      strokeDasharray="2 2"
                    />
                    <text
                      x={tx}
                      y={minH - 3}
                      textAnchor={
                        tk.progress === 0
                          ? 'start'
                          : tk.progress === 1
                          ? 'end'
                          : 'middle'
                      }
                      fill="#94a3b8"
                      fontSize="12"
                    >
                      {tk.label}
                    </text>
                  </g>
                );
              })}
              <line
                x1={0}
                y1={yForPrice(item.prevClose)}
                x2={minW}
                y2={yForPrice(item.prevClose)}
                stroke="#64748b"
                strokeDasharray="3 2"
                strokeWidth={1}
              />
              <path
                d={mins
                  .map(
                    (m, idx) =>
                      `${idx === 0 ? 'M' : 'L'} ${(
                        timeToTradingProgress(m.time) * minW
                      ).toFixed(1)} ${yForPrice(m.price).toFixed(1)}`
                  )
                  .join(' ')}
                fill="none"
                stroke={item.changePct >= 0 ? '#f87171' : '#34d399'}
                strokeWidth={1.6}
              />
            </svg>
          ) : (
            <div className="py-6 text-center text-xs text-slate-300">暂无分时</div>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
