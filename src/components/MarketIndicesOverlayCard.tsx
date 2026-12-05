'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Globe } from 'lucide-react';
import type { MarketNewsItem } from '@/app/api/market/news/route';
import { formatHHMM, timeToTradingProgress } from '@/lib/ashare-time';
import { formatArrowPct } from '@/lib/market-utils';
import { evaluateCrossMarketBrief } from '@/lib/quant-advisor';
import { MarketFlowPayload } from '@/lib/types';

interface HeaderIndicesStripProps {
  marketFlow: MarketFlowPayload | null;
  newsItems?: MarketNewsItem[];
}

const GLOBAL_TICKER_SYMBOLS = new Set([
  'CHA50',
  'NQ',
  'IXIC',
  'HSI',
  'N225',
  'KOSPI',
  'BTC',
  'XAU',
  'XAG',
  'CL',
  'DXY',
  'USDCNH',
  'USDJPY',
  'EURUSD',
]);

const GLOBAL_WINDVANE_ORDER = [
  'CHA50',
  'NQ',
  'IF0',
  'HSI',
  'HSTECH',
  'N225',
  'KOSPI',
  'TWII',
  'IXIC',
  'SPX',
  'DJI',
  'BTC',
  'ETH',
  'XAU',
  'XAG',
  'CL',
  'CAD',
  'USDCNH',
  'DXY',
  'USDJPY',
  'EURUSD',
  'GBPUSD',
  'AU0',
  'CU0',
] as const;

const GLOBAL_SHORT_LABEL: Record<string, string> = {
  CHA50: 'A50',
  NQ: 'NQ',
  IF0: 'IF',
  HSI: '恒',
  HSTECH: '科',
  N225: '日',
  KOSPI: '韩',
  TWII: '台',
  IXIC: '纳',
  SPX: '标',
  DJI: '道',
  BTC: 'BTC',
  ETH: 'ETH',
  XAU: '金',
  XAG: '银',
  CL: '油',
  CAD: '铜',
  USDCNH: 'RMB',
  DXY: '美指',
  USDJPY: '日元',
  EURUSD: '欧',
  GBPUSD: '镑',
  AU0: '沪金',
  CU0: '沪铜',
};

type GlobalCategoryTab = 'all' | 'fx' | 'equity' | 'macro' | 'futures';

function useCrossMarketEvaluation(
  marketFlow: MarketFlowPayload | null,
  newsItems?: MarketNewsItem[]
) {
  const [clockNowTs, setClockNowTs] = useState<number | null>(null);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setClockNowTs(Date.now()));
    const timer = setInterval(() => setClockNowTs(Date.now()), 30000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(timer);
    };
  }, []);

  const rawGlobalWindvanes = marketFlow?.globalWindvanes;
  const sortedWindvanes = useMemo(() => {
    const raw = rawGlobalWindvanes ?? [];
    const orderMap = new Map<string, number>(
      GLOBAL_WINDVANE_ORDER.map((sym, idx) => [sym, idx])
    );
    return [...raw].sort((a, b) => {
      const ia = orderMap.get(a.symbol) ?? 99;
      const ib = orderMap.get(b.symbol) ?? 99;
      return ia - ib;
    });
  }, [rawGlobalWindvanes]);

  const crossMarket = useMemo(() => {
    const refDate =
      clockNowTs !== null
        ? new Date(clockNowTs)
        : marketFlow?.updatedAt
          ? new Date(marketFlow.updatedAt)
          : undefined;
    return evaluateCrossMarketBrief(rawGlobalWindvanes, refDate, {
      indices: marketFlow?.indices,
      breadth: marketFlow?.breadth,
      sectors: marketFlow?.sectors,
      mainNetYi:
        marketFlow?.fourTierFlow?.mainYi ?? marketFlow?.totalSectorMainNetYi,
      newsItems,
    });
  }, [rawGlobalWindvanes, marketFlow, newsItems, clockNowTs]);

  return { sortedWindvanes, crossMarket };
}

/**
 * Full-width 6-column benchmark pulse strip with fixed 09:30-15:00 intraday curves,
 * real All-A breadth + limit-up/down mood, and a single-line compact Global & FX ticker bar
 * so the primary A-share charts remain completely above the fold.
 */
export function HeaderIndicesStrip({
  marketFlow,
  newsItems,
}: HeaderIndicesStripProps) {
  const [hoverInfo, setHoverInfo] = useState<{
    symbol: string;
    idx: number;
  } | null>(null);

  const indices = marketFlow?.indices ?? [];
  const { sortedWindvanes, crossMarket } = useCrossMarketEvaluation(
    marketFlow,
    newsItems
  );
  const tickerItems = useMemo(
    () => sortedWindvanes.filter((item) => GLOBAL_TICKER_SYMBOLS.has(item.symbol)),
    [sortedWindvanes]
  );
  const sentiment = marketFlow?.sentimentPool;
  const seriesMap = useMemo(
    () => new Map((marketFlow?.indexSeries ?? []).map((s) => [s.symbol, s])),
    [marketFlow]
  );

  if (indices.length === 0) {
    return (
      <section aria-label="核心大盘指数实时走势" className="space-y-1.5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="bd-card flex h-[86px] flex-col justify-between rounded-xl border border-white/[0.07] bg-[#101520] px-2.5 py-1.5"
            >
              <div className="flex items-center justify-between">
                <div className="h-3.5 w-14 animate-pulse rounded bg-slate-800" />
                <div className="h-4 w-12 animate-pulse rounded bg-slate-800" />
              </div>
              <div className="h-[38px] w-full animate-pulse rounded bg-slate-900/80" />
              <div className="flex justify-between">
                <div className="h-2.5 w-8 animate-pulse rounded bg-slate-800/80" />
                <div className="h-2.5 w-10 animate-pulse rounded bg-slate-800/80" />
              </div>
            </div>
          ))}
        </div>
        <div className="bd-card flex h-[34px] items-center justify-between rounded-xl border border-white/[0.07] px-3">
          <div className="h-3 w-48 animate-pulse rounded bg-slate-800" />
          <div className="h-3 w-36 animate-pulse rounded bg-slate-800" />
        </div>
        <div className="bd-card flex h-9 items-center justify-between rounded-xl border border-white/[0.07] px-3">
          <div className="h-3 w-24 animate-pulse rounded bg-slate-800" />
          <div className="h-3 flex-1 mx-4 animate-pulse rounded bg-slate-800/70" />
          <div className="h-4 w-20 animate-pulse rounded bg-slate-800" />
        </div>
      </section>
    );
  }

  const breadth = marketFlow?.breadth;
  const allUp = breadth?.allStocksUp ?? 0;
  const allDown = breadth?.allStocksDown ?? 0;
  const allFlat = breadth?.allStocksFlat ?? 0;
  const allTotal = allUp + allDown + allFlat;
  const upPct = allTotal > 0 ? (allUp / allTotal) * 100 : 50;
  const downPct = allTotal > 0 ? (allDown / allTotal) * 100 : 50;
  const hs300Pct =
    indices.find((i) => i.symbol === 'sh000300')?.changePct ?? null;
  const zz1000Pct =
    indices.find((i) => i.symbol === 'sh000852')?.changePct ?? null;
  const twoEightDiff =
    hs300Pct !== null && zz1000Pct !== null
      ? Number((hs300Pct - zz1000Pct).toFixed(2))
      : null;

  return (
    <section
      aria-label="核心大盘指数实时走势"
      className="space-y-1.5"
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {indices.map((idx) => {
          const up = idx.changePct > 0;
          const down = idx.changePct < 0;
          const pts = seriesMap.get(idx.symbol)?.intraday ?? [];

          const w = 240;
          const h = 38;
          const padY = 4;
          let pathD = '';
          let areaD = '';
          let zeroY = h / 2;
          let lastX = 0;
          let coords: { x: number; y: number; prog: number; time: string; pct: number }[] = [];

          if (pts.length >= 2) {
            const vals = [0, ...pts.map((p) => p.pct)];
            const lo = Math.min(...vals);
            const hi = Math.max(...vals);
            const span = hi - lo || 0.2;
            const yOf = (pct: number) =>
              h - padY - ((pct - lo) / span) * (h - padY * 2);
            zeroY = yOf(0);
            coords = pts.map((pt) => {
              const prog = timeToTradingProgress(pt.time);
              return {
                x: prog * w,
                y: yOf(pt.pct),
                prog,
                time: pt.time,
                pct: pt.pct,
              };
            });
            pathD = coords
              .map(
                (c, i) =>
                  `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`
              )
              .join(' ');
            const firstX = coords[0].x;
            lastX = coords[coords.length - 1].x;
            areaD = `${pathD} L ${lastX.toFixed(1)} ${h} L ${firstX.toFixed(1)} ${h} Z`;
          }

          const hoveredCoord =
            hoverInfo && hoverInfo.symbol === idx.symbol
              ? coords[hoverInfo.idx] ?? null
              : null;
          const activeCoord = hoveredCoord ?? (coords.length > 0 ? coords[coords.length - 1] : null);
          const displayPct = hoveredCoord ? hoveredCoord.pct : idx.changePct;
          const displayUp = displayPct > 0;
          const displayDown = displayPct < 0;

          const strokeColor = up ? '#f87171' : down ? '#34d399' : '#94a3b8';
          const gradId = `idx-grad-${idx.symbol}`;

          return (
            <div
              key={idx.symbol}
              className={`bd-card flex flex-col justify-between rounded-xl border px-2.5 py-1.5 text-left tabular-nums transition ${
                up
                  ? `${Math.abs(idx.changePct) >= 0.8 ? 'vfx-profit-aura ' : ''}border-red-500/30 bg-gradient-to-b from-red-500/[0.07] to-transparent`
                  : down
                    ? `${Math.abs(idx.changePct) >= 0.8 ? 'vfx-loss-aura ' : ''}border-emerald-500/30 bg-gradient-to-b from-emerald-500/[0.07] to-transparent`
                    : ''
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 text-[12px]">
                <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: idx.color }}
                  />
                  {idx.name}
                </span>
                <span className="font-mono text-xs font-semibold text-slate-300">
                  {idx.turnoverYi >= 1000
                    ? `${idx.turnoverYi.toFixed(0)}亿`
                    : `${idx.turnoverYi.toFixed(1)}亿`}
                </span>
              </div>

              <div className="mt-0.5 flex items-baseline justify-between gap-1.5">
                <span className="font-mono text-lg sm:text-[19px] font-black tracking-tight text-white">
                  {idx.price.toFixed(2)}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[13px] font-extrabold ${
                    displayUp
                      ? 'bg-red-500/20 text-red-300'
                      : displayDown
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {displayUp ? '↑' : displayDown ? '↓' : ''}
                  {Math.abs(displayPct).toFixed(2)}%
                </span>
              </div>

              <div className="mt-1">
                {pathD ? (
                  <>
                    <div
                      className="relative h-7 w-full cursor-crosshair"
                      onMouseLeave={() => setHoverInfo(null)}
                      onMouseMove={(e) => {
                        if (coords.length === 0) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        const relProg = Math.max(
                          0,
                          Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
                        );
                        let bestI = 0;
                        let bestD = 999;
                        coords.forEach((c, ci) => {
                          const d = Math.abs(c.prog - relProg);
                          if (d < bestD) {
                            bestD = d;
                            bestI = ci;
                          }
                        });
                        setHoverInfo({ symbol: idx.symbol, idx: bestI });
                      }}
                    >
                      <svg
                        viewBox={`0 0 ${w} ${h}`}
                        preserveAspectRatio="none"
                        className="h-full w-full overflow-visible"
                      >
                        <defs>
                          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                            <stop
                              offset="0%"
                              stopColor={strokeColor}
                              stopOpacity={0.28}
                            />
                            <stop
                              offset="100%"
                              stopColor={strokeColor}
                              stopOpacity={0.02}
                            />
                          </linearGradient>
                        </defs>
                        {/* Vertical 11:30/13:00 midday session divider (fixed 50% time axis) */}
                        <line
                          x1={w * 0.5}
                          y1={0}
                          x2={w * 0.5}
                          y2={h}
                          stroke="#334155"
                          strokeWidth={0.8}
                          strokeDasharray="2 3"
                        />
                        {/* Open / 0% baseline across full 09:30 -> 15:00 width */}
                        <line
                          x1={0}
                          y1={zeroY}
                          x2={w}
                          y2={zeroY}
                          stroke="#475569"
                          strokeWidth={0.9}
                          strokeDasharray="3 3"
                        />
                        <path d={areaD} fill={`url(#${gradId})`} />
                        <path
                          d={pathD}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={1.7}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                        {hoveredCoord && (
                          <line
                            x1={hoveredCoord.x}
                            y1={0}
                            x2={hoveredCoord.x}
                            y2={h}
                            stroke="#94a3b8"
                            strokeWidth={0.9}
                            strokeDasharray="2 2"
                          />
                        )}
                      </svg>
                      {/* Live or Hovered Endpoint Dot anchored in true 09:30-15:00 % coordinates (zero flash) */}
                      {activeCoord && (
                        <span
                          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                          style={{
                            left: `${(activeCoord.x / w) * 100}%`,
                            top: `${(activeCoord.y / h) * 100}%`,
                          }}
                        >
                          <span
                            className="relative block h-2 w-2 rounded-full border border-[#0f131a]"
                            style={{ backgroundColor: strokeColor }}
                          />
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-1 font-mono text-xs leading-none text-slate-400">
                      <span>09:30</span>
                      <span
                        className={
                          hoveredCoord
                            ? 'font-semibold text-cyan-200'
                            : 'hidden text-slate-400 sm:inline'
                        }
                      >
                        {hoveredCoord ? formatHHMM(hoveredCoord.time) : '11:30/13:00'}
                      </span>
                      <span>15:00</span>
                    </div>
                  </>
                ) : (
                  <div className="flex h-9 items-center justify-center font-mono text-xs text-slate-300">
                    等待分时数据...
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* All-A Real Market Breadth + Limit-Up/Down Mood */}
      <div className="bd-card flex min-h-[34px] flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-xl border px-3 py-1.5 text-xs tabular-nums lg:h-[34px] lg:flex-nowrap lg:overflow-x-auto lg:py-0 lg:whitespace-nowrap no-scrollbar">
        {allTotal > 0 || breadth?.yesterdayTurnoverYi || sentiment ? (
          <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 lg:shrink-0 lg:flex-nowrap lg:whitespace-nowrap">
            {allTotal > 0 && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 lg:shrink-0 lg:flex-nowrap lg:whitespace-nowrap">
                <span className="shrink-0 font-medium text-slate-300">
                  全A涨跌 ({allTotal.toLocaleString('zh-CN')}只)
                </span>
                <span className="shrink-0 font-mono text-[13px] font-extrabold text-red-400">
                  涨 {allUp}
                </span>
                <div className="flex h-2 w-24 shrink-0 overflow-hidden rounded-full bg-slate-800 sm:w-32">
                  <div
                    className="bg-red-500 transition-all"
                    style={{ width: `${upPct}%` }}
                  />
                  <div
                    className="bg-slate-600 transition-all"
                    style={{
                      width: `${Math.max(0, 100 - upPct - downPct)}%`,
                    }}
                  />
                  <div
                    className="bg-emerald-500 transition-all"
                    style={{ width: `${downPct}%` }}
                  />
                </div>
                <span className="shrink-0 font-mono text-[13px] font-extrabold text-emerald-400">
                  跌 {allDown}
                </span>
                <span className="shrink-0 text-slate-300">
                  上涨占比 {upPct.toFixed(0)}%
                  {breadth?.averageRisePct !== undefined && (
                    <>
                      {' '}
                      · 均涨{' '}
                      <strong
                        className={
                          breadth.averageRisePct >= 0
                            ? 'text-red-400'
                            : 'text-emerald-400'
                        }
                      >
                        {formatArrowPct(breadth.averageRisePct, 2)}
                      </strong>
                    </>
                  )}
                  {twoEightDiff !== null && (
                    <>
                      {' '}
                      · 二八差{' '}
                      <strong
                        title="沪深300涨跌幅 - 中证1000涨跌幅，显著为正且上涨占比低时需防权重虚拉诱多"
                        className={
                          twoEightDiff > 0
                            ? 'text-red-400'
                            : twoEightDiff < 0
                              ? 'text-emerald-400'
                              : 'text-slate-200'
                        }
                      >
                        {formatArrowPct(twoEightDiff, 2)}
                      </strong>
                    </>
                  )}
                </span>
              </div>
            )}

            {sentiment && (
              <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap border-l border-slate-700/75 pl-3">
                <span className="shrink-0 text-slate-300">
                  短线情绪{sentiment.isPrevTradingDay ? `(${sentiment.date.slice(5)})` : ''}:
                </span>
                <span className="shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 font-mono font-semibold text-red-300">
                  涨停 {sentiment.limitUpCount}
                </span>
                <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono font-semibold text-emerald-300">
                  跌停 {sentiment.limitDownCount}
                </span>
                <span className="shrink-0 font-mono text-slate-300">
                  封板率 <strong className="text-amber-300">{sentiment.sealRatePct}%</strong>
                </span>
                {sentiment.maxStreak >= 2 && (
                  <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono font-semibold text-amber-200">
                    最高 {sentiment.maxStreak}连板
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap font-mono">
            {breadth && breadth.totalTurnoverYi > 0 && (
              <>
                <span className="text-slate-300">
                  两市成交{' '}
                  <strong className="text-sm font-black text-white">
                    {breadth.totalTurnoverYi.toLocaleString('zh-CN')}亿
                  </strong>
                </span>
                {breadth.yesterdayTurnoverYi !== undefined &&
                breadth.turnoverDeltaYi !== undefined &&
                breadth.turnoverDeltaPct !== undefined ? (
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold ${
                      breadth.turnoverDeltaYi >= 0
                        ? 'bg-red-500/15 text-red-300'
                        : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    较昨{breadth.turnoverDeltaYi >= 0 ? '放量 ↑' : '缩量 ↓'}
                    {Math.abs(breadth.turnoverDeltaYi).toFixed(0)}亿 (
                    {formatArrowPct(breadth.turnoverDeltaPct, 1)})
                  </span>
                ) : breadth.volumeDeltaPct !== undefined ? (
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold ${
                      breadth.volumeDeltaPct >= 0
                        ? 'bg-red-500/15 text-red-300'
                        : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    较昨{breadth.volumeDeltaPct >= 0 ? '放量+' : '缩量'}
                    {Math.abs(breadth.volumeDeltaPct).toFixed(1)}%
                  </span>
                ) : null}
              </>
            )}
          </div>
          </>
        ) : (
          <span className="text-slate-400">正在同步两市涨跌宽度与成交额对比...</span>
        )}
      </div>

      {/* Ultra-Slim Single-Line Global, FX & Commodities Ticker Bar (locked h-9 row) */}
      <div className="bd-card flex h-9 flex-nowrap items-center justify-between gap-2 rounded-xl border px-3 text-xs tabular-nums whitespace-nowrap">
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <Globe className="h-3.5 w-3.5 shrink-0 text-indigo-300" aria-hidden="true" />
          <span className="text-turbopack font-bold">全球外盘·外汇</span>
        </div>

        <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap">
          {tickerItems.length > 0 ? (
            tickerItems.map((g) => {
              const isPos = g.changePct > 0;
              const isNeg = g.changePct < 0;
              const toneCls = isPos
                ? 'text-red-400'
                : isNeg
                  ? 'text-emerald-400'
                  : 'text-slate-300';
              return (
                <span
                  key={`tick-${g.symbol}`}
                  title={`${g.name} 现价 ${g.price}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/[0.06] bg-[#101520] px-1.5 py-0.5 font-mono text-xs whitespace-nowrap"
                >
                  <span className="font-sans text-slate-300">{g.name}</span>
                  <strong className={toneCls}>{formatArrowPct(g.changePct, 2)}</strong>
                </span>
              );
            })
          ) : (
            <span className="text-slate-400">正在同步外盘股指、外汇与加密脉冲...</span>
          )}
        </div>

        {crossMarket.ready && (
          <span
            className={`hidden shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 font-semibold sm:inline-flex ${
              crossMarket.overallTone === 'rose'
                ? 'border-red-500/45 bg-red-500/15 text-red-200'
                : crossMarket.overallTone === 'emerald'
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                  : crossMarket.overallTone === 'amber'
                    ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                    : 'border-sky-500/45 bg-sky-500/15 text-sky-200'
            }`}
          >
            {crossMarket.overallBadge}
          </span>
        )}
      </div>
    </section>
  );
}

/**
 * Dedicated full-width Cross-Market, FX, Crypto, Precious Metals, Commodities & Futures Workbench
 * rendered cleanly in the lower dashboard stage without pushing A-share intraday charts below the fold.
 */
export function GlobalCrossMarketPanel({
  marketFlow,
  newsItems,
}: {
  marketFlow: MarketFlowPayload | null;
  newsItems?: MarketNewsItem[];
}) {
  const [hoverGlobalSymbol, setHoverGlobalSymbol] = useState<string | null>(
    null
  );
  const [catTab, setCatTab] = useState<GlobalCategoryTab>('all');
  const { sortedWindvanes, crossMarket } = useCrossMarketEvaluation(
    marketFlow,
    newsItems
  );

  const counts = useMemo(() => {
    let fx = 0;
    let equity = 0;
    let macro = 0;
    let futures = 0;
    for (const g of sortedWindvanes) {
      if (g.category === 'fx') fx++;
      else if (g.category === 'us' || g.category === 'asia') equity++;
      else if (g.category === 'crypto' || g.category === 'metal' || g.category === 'commodity') macro++;
      else if (g.category === 'futures') futures++;
    }
    return { total: sortedWindvanes.length, fx, equity, macro, futures };
  }, [sortedWindvanes]);

  const filteredWindvanes = useMemo(() => {
    if (catTab === 'all') return sortedWindvanes;
    if (catTab === 'fx') return sortedWindvanes.filter((g) => g.category === 'fx');
    if (catTab === 'equity')
      return sortedWindvanes.filter((g) => g.category === 'us' || g.category === 'asia');
    if (catTab === 'macro')
      return sortedWindvanes.filter(
        (g) => g.category === 'crypto' || g.category === 'metal' || g.category === 'commodity'
      );
    return sortedWindvanes.filter((g) => g.category === 'futures');
  }, [sortedWindvanes, catTab]);

  if (sortedWindvanes.length === 0) {
    return (
      <section
        id="sec-global-macro"
        className="hud-frame scroll-mt-16 flex min-h-[470px] flex-col justify-between gap-2.5 overflow-hidden rounded-2xl border p-3 text-xs"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-2">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-indigo-300" aria-hidden="true" />
            <h2 className="text-turbopack text-[15px] font-bold">
              全球跨市场与外汇归因台
            </h2>
          </div>
          <div className="h-5 w-48 animate-pulse rounded bg-slate-800" />
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 md:grid-cols-12">
          <div className="bd-inset animate-pulse rounded-lg border border-white/[0.06] md:col-span-4 xl:col-span-3" />
          <div className="grid auto-rows-fr grid-cols-2 gap-1.5 sm:grid-cols-4 md:col-span-8 md:grid-cols-5 xl:col-span-9 xl:grid-cols-8">
            {Array.from({ length: 24 }).map((_, i) => (
              <div
                key={i}
                className="bd-inset animate-pulse rounded-lg border border-white/[0.06] bg-[#101520]"
              />
            ))}
          </div>
        </div>
        <div className="grid h-[126px] shrink-0 grid-cols-2 gap-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="bd-inset animate-pulse rounded-lg border border-white/[0.06] bg-[#101520]"
            />
          ))}
        </div>
      </section>
    );
  }

  const histWindvanes = filteredWindvanes.slice(0, 16);
  const maxAbsPct = Math.max(
    1.2,
    ...histWindvanes.map((g) => Math.abs(g.changePct))
  );
  const upAssets = filteredWindvanes.filter((g) => g.changePct > 0).length;
  const downAssets = filteredWindvanes.filter((g) => g.changePct < 0).length;
  const activeGlobal = hoverGlobalSymbol
    ? filteredWindvanes.find((g) => g.symbol === hoverGlobalSymbol) ?? null
    : null;
  const overallCls =
    crossMarket.overallTone === 'rose'
      ? 'border-red-500/45 bg-red-500/15 text-red-200'
      : crossMarket.overallTone === 'emerald'
        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
        : crossMarket.overallTone === 'amber'
          ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
          : 'border-sky-500/45 bg-sky-500/15 text-sky-200';

  const coreTracks = crossMarket.tracks.filter((t) => t.key !== 'fx');
  const fxTrack = crossMarket.tracks.find((t) => t.key === 'fx') ?? null;

  return (
    <section
      id="sec-global-macro"
      className="hud-frame scroll-mt-16 flex min-h-[470px] flex-col gap-2.5 overflow-hidden rounded-2xl border p-3 text-[13px] tabular-nums"
    >
      {/* Top Bar: Title + Non-Wrapping Category Filter Strip */}
      <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar border-b border-slate-800 pb-2 whitespace-nowrap">
        <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
          <Globe className="h-4 w-4 shrink-0 text-indigo-300" aria-hidden="true" />
          <h2 className="text-turbopack shrink-0 text-[15px] font-bold">
            全球跨市场与外汇归因台
          </h2>
          {crossMarket.ready && (
            <span
              className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 font-semibold ${overallCls}`}
            >
              {crossMarket.overallBadge}
            </span>
          )}
          <span className="shrink-0 font-mono text-xs text-slate-300">
            <span className="text-red-400">{upAssets}红</span>
            {' / '}
            <span className="text-emerald-400">{downAssets}绿</span>
          </span>
        </div>

        <div className="bd-inset inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border p-0.5 text-xs">
          {(
            [
              { id: 'all', label: `全部 (${counts.total})` },
              { id: 'fx', label: `外汇 (${counts.fx})` },
              { id: 'equity', label: `外盘股指 (${counts.equity})` },
              { id: 'macro', label: `币/金银/油铜 (${counts.macro})` },
              { id: 'futures', label: `期货 (${counts.futures})` },
            ] as { id: GlobalCategoryTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCatTab(tab.id)}
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 font-semibold transition ${
                catTab === tab.id
                  ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Quotes Row: Zero-Centered Histogram (3 cols) + Full-Bleed Asset Matrix (9 cols) */}
      <div className="grid grid-cols-1 items-stretch gap-2 md:grid-cols-12">
        <div className="flex flex-col justify-between md:col-span-4 xl:col-span-3">
          <div className="flex h-5 flex-nowrap items-center justify-between gap-2 whitespace-nowrap text-[13px]">
            <span className="shrink-0 font-semibold text-slate-200">
              涨跌幅零轴分布
            </span>
            <div className="min-w-0 truncate font-mono text-xs">
              {activeGlobal ? (
                <span
                  className={
                    activeGlobal.changePct >= 0
                      ? 'font-semibold text-red-300'
                      : 'font-semibold text-emerald-300'
                  }
                >
                  {activeGlobal.name} {activeGlobal.price} (
                  {formatArrowPct(activeGlobal.changePct, 2)})
                </span>
              ) : (
                <span className="text-slate-400">悬停看现价</span>
              )}
            </div>
          </div>

          <div className="bd-inset relative mt-1 flex flex-1 min-h-[128px] flex-col overflow-hidden rounded-lg border px-1 py-1.5">
            <div
              className="relative grid flex-1 items-stretch gap-px"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, histWindvanes.length)}, minmax(0, 1fr))`,
              }}
              onMouseLeave={() => setHoverGlobalSymbol(null)}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-1 top-1/2 -translate-y-px border-t border-dashed border-slate-600/80"
              />
              {histWindvanes.map((g) => {
                const isUpBar = g.changePct >= 0;
                const barPct = Math.max(
                  16,
                  Math.min(100, (Math.abs(g.changePct) / maxAbsPct) * 100)
                );
                const isHov = hoverGlobalSymbol === g.symbol;

                return (
                  <div
                    key={`hist-bar-${g.symbol}`}
                    onMouseEnter={() => setHoverGlobalSymbol(g.symbol)}
                    title={`${g.name} 现价 ${g.price} (${isUpBar ? '+' : ''}${g.changePct.toFixed(2)}%)`}
                    className={`relative flex min-w-0 cursor-default flex-col items-center rounded px-0 transition ${
                      isHov ? 'bg-[#1a2234]' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex min-h-[72px] w-full flex-1 flex-col">
                      <div className="flex flex-1 items-end justify-center pb-[1px]">
                        {isUpBar && (
                          <div
                            style={{ height: `${barPct}%` }}
                            className={`w-full max-w-[9px] rounded-t-[2px] ${
                              isHov
                                ? 'bg-rose-400'
                                : 'bg-gradient-to-t from-red-500/85 to-rose-400'
                            }`}
                          />
                        )}
                      </div>
                      <div className="flex flex-1 items-start justify-center pt-[1px]">
                        {!isUpBar && (
                          <div
                            style={{ height: `${barPct}%` }}
                            className={`w-full max-w-[9px] rounded-b-[2px] ${
                              isHov
                                ? 'bg-emerald-300'
                                : 'bg-gradient-to-b from-emerald-500/85 to-emerald-400'
                            }`}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div
              className="mt-1 grid shrink-0 gap-px"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, histWindvanes.length)}, minmax(0, 1fr))`,
              }}
              onMouseLeave={() => setHoverGlobalSymbol(null)}
            >
              {histWindvanes.map((g) => {
                const isHov = hoverGlobalSymbol === g.symbol;
                const shortLbl =
                  GLOBAL_SHORT_LABEL[g.symbol] ?? g.name.slice(0, 2);
                return (
                  <span
                    key={`hist-lbl-${g.symbol}`}
                    onMouseEnter={() => setHoverGlobalSymbol(g.symbol)}
                    className={`w-full truncate text-center font-mono text-xs leading-none tracking-tighter ${
                      isHov ? 'font-bold text-white' : 'text-slate-300'
                    }`}
                  >
                    {shortLbl}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        <div
          className={`grid auto-rows-fr gap-1.5 md:col-span-8 xl:col-span-9 ${
            filteredWindvanes.length <= 4
              ? 'grid-cols-2 sm:grid-cols-4'
              : filteredWindvanes.length <= 8
                ? 'grid-cols-2 sm:grid-cols-4'
                : 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-8'
          }`}
        >
          {filteredWindvanes.map((g) => {
            const isPos = g.changePct > 0;
            const isNeg = g.changePct < 0;
            const strongMove = Math.abs(g.changePct) >= 1.5;
            const isHov = hoverGlobalSymbol === g.symbol;
            const toneCls = isPos
              ? 'text-red-400'
              : isNeg
                ? 'text-emerald-400'
                : 'text-slate-300';
            const formattedPrice =
              g.symbol === 'BTC' || g.symbol === 'ETH'
                ? `$${g.price.toLocaleString('en-US')}`
                : String(g.price);

            return (
              <div
                key={g.symbol}
                onMouseEnter={() => setHoverGlobalSymbol(g.symbol)}
                onMouseLeave={() => setHoverGlobalSymbol(null)}
                className={`bd-inset flex flex-col justify-between rounded-lg border px-2.5 py-1.5 transition ${
                  isHov
                    ? 'border-indigo-400/60 bg-[#1a2234]'
                    : strongMove && isPos
                      ? 'border-red-500/40 bg-red-950/15'
                      : strongMove && isNeg
                        ? 'border-emerald-500/40 bg-emerald-950/15'
                        : g.category === 'fx'
                          ? 'border-indigo-500/30 hover:border-indigo-400/50'
                          : 'hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[12.5px] font-semibold text-slate-200 2xl:text-[13px]">
                    {g.name}
                  </span>
                  <span className={`shrink-0 font-mono text-[14.5px] font-black ${toneCls}`}>
                    {formatArrowPct(g.changePct, 2)}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-1 font-mono text-[13.5px] font-bold text-slate-100">
                  <span className="truncate">{formattedPrice}</span>
                  {g.category === 'fx' && (
                    <span className="shrink-0 text-xs text-slate-400">
                      {g.invertColor
                        ? isNeg
                          ? '利好A股'
                          : isPos
                            ? '压制A股'
                            : '外汇'
                        : '汇率'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Summary Strip + Unified 7-Track Grid */}
      {crossMarket.ready && (
        <div className="shrink-0 space-y-2 border-t border-white/[0.07] pt-2">
          {crossMarket.summaryItems.length > 0 && (
            <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
              {crossMarket.summaryItems.map((item) => {
                const sCls =
                  item.tone === 'rose'
                    ? 'border-red-500/25 bg-[#151118]'
                    : item.tone === 'emerald'
                      ? 'border-emerald-500/25 bg-[#0e1614]'
                      : item.tone === 'amber'
                        ? 'border-amber-500/25 bg-[#15130d]'
                        : 'border-indigo-500/20 bg-[#101624]';
                return (
                  <div
                    key={item.key}
                    className={`rounded-lg border px-3 py-2 text-[13px] ${sCls}`}
                  >
                    <div className="text-turbopack whitespace-nowrap text-sm font-bold">
                      {item.title}
                    </div>
                    <p className="mt-1 leading-relaxed text-slate-200">
                      {item.content}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
            {coreTracks.map((track) => {
              const trackCls =
                track.tone === 'rose'
                  ? 'border-red-500/25 bg-[#141016]'
                  : track.tone === 'emerald'
                    ? 'border-emerald-500/25 bg-[#0e1513]'
                    : track.tone === 'amber'
                      ? 'border-amber-500/25 bg-[#15120d]'
                      : 'border-white/[0.08] bg-[#101520]';
              const badgeCls =
                track.tone === 'rose'
                  ? 'bg-red-500/20 text-red-200'
                  : track.tone === 'emerald'
                    ? 'bg-emerald-500/20 text-emerald-200'
                    : track.tone === 'amber'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'bg-sky-500/15 text-sky-200';

              return (
                <div
                  key={track.key}
                  className={`flex flex-col justify-between rounded-lg border px-3 py-2 text-[13px] ${trackCls}`}
                >
                  <div>
                    <div className="flex flex-nowrap items-center justify-between gap-1.5 whitespace-nowrap">
                      <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
                        <span className="shrink-0 text-sm font-bold text-white">
                          {track.title}
                        </span>
                        <span className="truncate text-xs text-slate-400">
                          · {track.sessionLabel}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${badgeCls}`}
                      >
                        {track.statusBadge}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[12.5px] text-slate-300">
                      {track.metricsText}
                    </div>
                    <p className="mt-1 leading-relaxed text-cyan-100">
                      <span className="font-semibold text-cyan-300">理由：</span>
                      {track.reason}
                    </p>
                    <p className="mt-1 leading-relaxed text-slate-200">
                      <span className="font-semibold text-slate-400">判断：</span>
                      {track.judgment}
                    </p>
                  </div>
                  <div className="mt-1.5 border-t border-white/[0.06] pt-1.5 leading-relaxed text-amber-200">
                    <span className="font-semibold text-amber-300">建议：</span>
                    {track.advice}
                  </div>
                </div>
              );
            })}

            {fxTrack && (
              <div
                className={`flex flex-col justify-between rounded-lg border px-3 py-2 text-[13px] md:col-span-2 xl:col-span-2 ${
                  fxTrack.tone === 'rose'
                    ? 'border-red-500/30 bg-[#151018]'
                    : fxTrack.tone === 'emerald'
                      ? 'border-emerald-500/30 bg-[#0e1614]'
                      : fxTrack.tone === 'amber'
                        ? 'border-amber-500/30 bg-[#16130d]'
                        : 'border-indigo-500/25 bg-[#101624]'
                }`}
              >
                <div>
                  <div className="flex flex-nowrap items-center justify-between gap-1.5 whitespace-nowrap">
                    <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
                      <span className="shrink-0 text-sm font-bold text-white">{fxTrack.title}</span>
                      <span className="truncate text-xs text-slate-400">
                        · {fxTrack.sessionLabel}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${
                        fxTrack.tone === 'rose'
                          ? 'bg-red-500/20 text-red-200'
                          : fxTrack.tone === 'emerald'
                            ? 'bg-emerald-500/20 text-emerald-200'
                            : fxTrack.tone === 'amber'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-sky-500/15 text-sky-200'
                      }`}
                    >
                      {fxTrack.statusBadge}
                    </span>
                  </div>
                  <div className="mt-1 truncate font-mono text-[12.5px] text-slate-300">
                    {fxTrack.metricsText}
                  </div>
                  <div className="mt-1 grid grid-cols-1 gap-x-3 gap-y-1 lg:grid-cols-2">
                    <p className="leading-relaxed text-cyan-100">
                      <span className="font-semibold text-cyan-300">理由：</span>
                      {fxTrack.reason}
                    </p>
                    <p className="leading-relaxed text-slate-200">
                      <span className="font-semibold text-slate-400">判断：</span>
                      {fxTrack.judgment}
                    </p>
                  </div>
                </div>
                <div className="mt-1.5 border-t border-white/[0.06] pt-1.5 leading-relaxed text-amber-200">
                  <span className="font-semibold text-amber-300">建议：</span>
                  {fxTrack.advice}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
