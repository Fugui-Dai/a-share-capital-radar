'use client';

import React, { useMemo, useState } from 'react';
import { Globe } from 'lucide-react';
import { formatHHMM, timeToTradingProgress } from '@/lib/ashare-time';
import { formatArrowPct } from '@/lib/market-utils';
import { MarketFlowPayload } from '@/lib/types';

interface HeaderIndicesStripProps {
  marketFlow: MarketFlowPayload | null;
}

const GLOBAL_WINDVANE_ORDER = [
  'CHA50',
  'HSI',
  'HSTECH',
  'N225',
  'KOSPI',
  'TWII',
  'IXIC',
  'SPX',
  'XAU',
  'CL',
  'USDCNH',
  'DXY',
] as const;

const GLOBAL_SHORT_LABEL: Record<string, string> = {
  CHA50: 'A50',
  HSI: '恒指',
  HSTECH: '恒科',
  N225: '日经',
  KOSPI: '韩',
  TWII: '台',
  IXIC: '纳指',
  SPX: '标普',
  XAU: '金',
  CL: '油',
  USDCNH: 'RMB',
  DXY: '美元',
};

/**
 * Full-width 6-column benchmark pulse strip with fixed 09:30-15:00 intraday curves,
 * real All-A breadth + limit-up/down mood, and permanently expanded compact global histogram bar.
 */
export function HeaderIndicesStrip({ marketFlow }: HeaderIndicesStripProps) {
  const [hoverGlobalSymbol, setHoverGlobalSymbol] = useState<string | null>(
    null
  );
  const [hoverInfo, setHoverInfo] = useState<{
    symbol: string;
    idx: number;
  } | null>(null);
  const indices = marketFlow?.indices ?? [];
  const rawGlobalWindvanes = marketFlow?.globalWindvanes;
  const globalWindvanes = useMemo(() => {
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
  const sentiment = marketFlow?.sentimentPool;
  const seriesMap = useMemo(
    () => new Map((marketFlow?.indexSeries ?? []).map((s) => [s.symbol, s])),
    [marketFlow]
  );

  if (indices.length === 0) return null;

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
              className="bd-card flex flex-col justify-between rounded-xl border px-2.5 py-1.5 text-left tabular-nums"
            >
              <div className="flex items-center justify-between gap-1.5 text-[12px]">
                <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: idx.color }}
                  />
                  {idx.name}
                </span>
                <span className="font-mono text-xs text-slate-300">
                  {idx.turnoverYi >= 1000
                    ? `${idx.turnoverYi.toFixed(0)}亿`
                    : `${idx.turnoverYi.toFixed(1)}亿`}
                </span>
              </div>

              <div className="mt-0.5 flex items-baseline justify-between gap-1.5">
                <span className="font-mono text-[15px] font-bold tracking-tight text-white">
                  {idx.price.toFixed(2)}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[12px] font-semibold ${
                    displayUp
                      ? 'bg-red-500/15 text-red-400'
                      : displayDown
                        ? 'bg-emerald-500/15 text-emerald-400'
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
                    <div className="mt-0.5 flex items-center justify-between font-mono text-[11px] leading-none text-slate-400">
                      <span>09:30</span>
                      <span className={hoveredCoord ? 'font-semibold text-cyan-200' : 'text-slate-400'}>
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

      {/* All-A Real Market Breadth + Limit-Up/Down Mood + Collapsible Global Trigger */}
      {(allTotal > 0 || breadth?.yesterdayTurnoverYi || sentiment) && (
        <div className="bd-card flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {allTotal > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-300">
                  全A涨跌 ({allTotal.toLocaleString('zh-CN')}只)
                </span>
                <span className="font-mono font-semibold text-red-400">
                  涨 {allUp}
                </span>
                <div className="flex h-2 w-24 overflow-hidden rounded-full bg-slate-800 sm:w-32">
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
                <span className="font-mono font-semibold text-emerald-400">
                  跌 {allDown}
                </span>
                <span className="text-slate-300">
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
              <div className="flex flex-wrap items-center gap-1.5 border-l border-slate-700/75 pl-3">
                <span className="text-slate-300">
                  短线情绪{sentiment.isPrevTradingDay ? `(${sentiment.date.slice(5)})` : ''}:
                </span>
                <span className="rounded bg-red-500/15 px-1.5 py-0.5 font-mono font-semibold text-red-300">
                  涨停 {sentiment.limitUpCount}
                </span>
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono font-semibold text-emerald-300">
                  跌停 {sentiment.limitDownCount}
                </span>
                <span className="font-mono text-slate-300">
                  封板率 <strong className="text-amber-300">{sentiment.sealRatePct}%</strong>
                </span>
                {sentiment.maxStreak >= 2 && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono font-semibold text-amber-200">
                    最高 {sentiment.maxStreak}连板
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono">
            {breadth && breadth.totalTurnoverYi > 0 && (
              <>
                <span className="text-slate-300">
                  两市成交{' '}
                  <strong className="text-white">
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
        </div>
      )}

      {/* Permanently Expanded Compact Global Windvanes: Left Diverging Histogram + Right 6x2 Live Grid */}
      {globalWindvanes.length > 0 &&
        (() => {
          const maxAbsPct = Math.max(
            1.2,
            ...globalWindvanes.map((g) => Math.abs(g.changePct))
          );
          const upAssets = globalWindvanes.filter((g) => g.changePct > 0).length;
          const downAssets = globalWindvanes.filter((g) => g.changePct < 0).length;
          const activeGlobal = hoverGlobalSymbol
            ? globalWindvanes.find((g) => g.symbol === hoverGlobalSymbol) ?? null
            : null;

          return (
            <div className="bd-card rounded-xl border px-3 py-2 text-[12px] tabular-nums">
              <div className="grid grid-cols-1 items-stretch gap-2.5 lg:grid-cols-12">
                {/* Left 33%: Compact Zero-Centered Diverging Histogram */}
                <div className="flex flex-col justify-between lg:col-span-4">
                  <div className="flex h-5 flex-nowrap items-center justify-between gap-2 whitespace-nowrap text-xs">
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Globe className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                      <span className="text-turbopack font-bold">
                        外盘与大宗({globalWindvanes.length})
                      </span>
                      <span className="rounded bg-[#131822] px-1.5 py-0.5 font-mono text-xs text-slate-300">
                        <span className="text-red-400">{upAssets}红</span>
                        {' / '}
                        <span className="text-emerald-400">{downAssets}绿</span>
                      </span>
                    </div>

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
                        <span className="text-slate-400">零轴直方分布</span>
                      )}
                    </div>
                  </div>

                  <div
                    className="bd-inset relative mt-1 flex h-[56px] items-stretch gap-0.5 rounded-lg border px-1.5 py-1"
                    onMouseLeave={() => setHoverGlobalSymbol(null)}
                  >
                    {/* Center Zero Baseline */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-1.5 top-[22px] border-t border-dashed border-slate-600/80"
                    />
                    {globalWindvanes.map((g) => {
                      const isUpBar = g.changePct >= 0;
                      const barPct = Math.max(
                        16,
                        Math.min(100, (Math.abs(g.changePct) / maxAbsPct) * 100)
                      );
                      const isHov = hoverGlobalSymbol === g.symbol;
                      const shortLbl =
                        GLOBAL_SHORT_LABEL[g.symbol] ?? g.name.slice(0, 2);

                      return (
                        <div
                          key={`hist-${g.symbol}`}
                          onMouseEnter={() => setHoverGlobalSymbol(g.symbol)}
                          title={`${g.name} 现价 ${g.price} (${isUpBar ? '+' : ''}${g.changePct.toFixed(2)}%)`}
                          className={`relative flex flex-1 cursor-default flex-col items-center rounded px-0.5 transition ${
                            isHov ? 'bg-[#1a2234]' : 'hover:bg-white/[0.04]'
                          }`}
                        >
                          {/* Upper + Lower Diverging Bar Canvas (38px height) */}
                          <div className="flex h-[36px] w-full flex-col">
                            {/* Upper half (positive) */}
                            <div className="flex flex-1 items-end justify-center pb-[1px]">
                              {isUpBar && (
                                <div
                                  style={{ height: `${barPct}%` }}
                                  className={`w-full max-w-[11px] rounded-t-[2px] ${
                                    isHov
                                      ? 'bg-rose-400'
                                      : 'bg-gradient-to-t from-red-500/85 to-rose-400'
                                  }`}
                                />
                              )}
                            </div>
                            {/* Lower half (negative) */}
                            <div className="flex flex-1 items-start justify-center pt-[1px]">
                              {!isUpBar && (
                                <div
                                  style={{ height: `${barPct}%` }}
                                  className={`w-full max-w-[11px] rounded-b-[2px] ${
                                    isHov
                                      ? 'bg-emerald-300'
                                      : 'bg-gradient-to-b from-emerald-500/85 to-emerald-400'
                                  }`}
                                />
                              )}
                            </div>
                          </div>
                          <span
                            className={`mt-0.5 w-full truncate text-center font-mono text-[11px] leading-none ${
                              isHov ? 'font-bold text-white' : 'text-slate-400'
                            }`}
                          >
                            {shortLbl}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Right 67%: Compact 6x2 Live Asset Tiles */}
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 lg:col-span-8">
                  {globalWindvanes.map((g) => {
                    const isPos = g.changePct > 0;
                    const isNeg = g.changePct < 0;
                    const isHov = hoverGlobalSymbol === g.symbol;
                    const toneCls = isPos
                      ? 'text-red-400'
                      : isNeg
                        ? 'text-emerald-400'
                        : 'text-slate-400';

                    return (
                      <div
                        key={g.symbol}
                        onMouseEnter={() => setHoverGlobalSymbol(g.symbol)}
                        onMouseLeave={() => setHoverGlobalSymbol(null)}
                        className={`bd-inset flex flex-col justify-between rounded-lg border px-2 py-1 transition ${
                          isHov
                            ? 'border-indigo-400/60 bg-[#1a2234]'
                            : 'hover:border-white/[0.14]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate font-medium text-slate-200">
                            {g.name}
                          </span>
                          <span className={`shrink-0 font-mono text-xs font-bold ${toneCls}`}>
                            {formatArrowPct(g.changePct, 2)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-1 font-mono text-xs text-slate-400">
                          <span>{g.price}</span>
                          {g.invertColor && (
                            <span className="text-[11px] text-slate-500">
                              {isNeg ? '利好A股' : isPos ? '压制A股' : ''}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}
    </section>
  );
}
