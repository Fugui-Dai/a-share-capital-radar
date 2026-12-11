'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Flame, Grid2X2, RefreshCw } from 'lucide-react';
import type { ASharePoolStockItem } from '@/lib/eastmoney-etf';
import type { SectorCapitalFlowItem } from '@/lib/types';

interface MarketHeatmapCardProps {
  sectors: SectorCapitalFlowItem[];
  onTradeStock: (tsCode: string) => void;
  onSelectSector?: (sectorName: string) => void;
}

function getHeatTone(chg: number): { bg: string; border: string; text: string } {
  if (chg >= 3.5) {
    return {
      bg: 'bg-gradient-to-br from-red-600/85 to-rose-700/90',
      border: 'border-red-400/50',
      text: 'text-white',
    };
  }
  if (chg >= 1.5) {
    return {
      bg: 'bg-gradient-to-br from-red-600/60 to-red-800/65',
      border: 'border-red-400/35',
      text: 'text-red-50',
    };
  }
  if (chg > 0.15) {
    return {
      bg: 'bg-red-500/25',
      border: 'border-red-500/25',
      text: 'text-red-100',
    };
  }
  if (chg <= -3.5) {
    return {
      bg: 'bg-gradient-to-br from-emerald-600/85 to-teal-800/90',
      border: 'border-emerald-400/50',
      text: 'text-white',
    };
  }
  if (chg <= -1.5) {
    return {
      bg: 'bg-gradient-to-br from-emerald-600/55 to-emerald-900/65',
      border: 'border-emerald-400/35',
      text: 'text-emerald-50',
    };
  }
  if (chg < -0.15) {
    return {
      bg: 'bg-emerald-500/22',
      border: 'border-emerald-500/25',
      text: 'text-emerald-100',
    };
  }
  return {
    bg: 'bg-slate-800/65',
    border: 'border-white/[0.1]',
    text: 'text-slate-200',
  };
}

export default function MarketHeatmapCard({
  sectors,
  onTradeStock,
  onSelectSector,
}: MarketHeatmapCardProps) {
  const [mode, setMode] = useState<'SECTORS' | 'STOCKS'>('SECTORS');
  const [stocks, setStocks] = useState<ASharePoolStockItem[]>([]);
  const [loadingStocks, setLoadingStocks] = useState(false);

  useEffect(() => {
    if (mode !== 'STOCKS' || stocks.length > 0) return;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      setLoadingStocks(true);
      fetch('/api/market/quant-pool', { signal: AbortSignal.timeout(8_000), cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (!cancelled && Array.isArray(json?.stocks)) {
            setStocks(json.stocks as ASharePoolStockItem[]);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoadingStocks(false);
        });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [mode, stocks.length]);

  const sortedSectors = useMemo(() => {
    return [...sectors]
      .sort((a, b) => (b.inAmountYi + b.outAmountYi) - (a.inAmountYi + a.outAmountYi))
      .slice(0, 36);
  }, [sectors]);

  const sortedStocks = useMemo(() => {
    return [...stocks]
      .sort((a, b) => b.turnoverYi - a.turnoverYi)
      .slice(0, 36);
  }, [stocks]);

  const maxSecVol = useMemo(
    () => Math.max(1, ...sortedSectors.map((s) => s.inAmountYi + s.outAmountYi)),
    [sortedSectors]
  );

  const maxStockVol = useMemo(
    () => Math.max(1, ...sortedStocks.map((s) => s.turnoverYi)),
    [sortedStocks]
  );

  return (
    <section className="hud-frame rounded-2xl border p-3.5 tabular-nums">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
        <div className="flex items-center gap-2">
          <Grid2X2 className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-bold text-white">
            Finviz 风格全市场面积热力图
          </h2>
          <span className="rounded bg-white/[0.06] px-2 py-0.5 text-[11px] text-slate-300">
            面积 = 成交活跃度 · 色深 = 涨跌幅 · 点击直达交易台
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-white/[0.08] bg-[#090d14] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode('SECTORS')}
              className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition ${
                mode === 'SECTORS'
                  ? 'bg-sky-500/25 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              48大行业热力
            </button>
            <button
              type="button"
              onClick={() => setMode('STOCKS')}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                mode === 'STOCKS'
                  ? 'bg-sky-500/25 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Flame className="h-3 w-3 text-amber-300" />
              <span>核心龙头个股</span>
            </button>
          </div>

          <div className="hidden items-center gap-1 font-mono text-[11px] text-slate-400 md:flex">
            <span className="rounded bg-emerald-600/80 px-1.5 py-0.5 text-white">-3%+</span>
            <span className="rounded bg-emerald-500/30 px-1.5 py-0.5 text-emerald-100">-1%</span>
            <span className="rounded bg-slate-700 px-1.5 py-0.5 text-slate-200">0%</span>
            <span className="rounded bg-red-500/30 px-1.5 py-0.5 text-red-100">+1%</span>
            <span className="rounded bg-red-600/85 px-1.5 py-0.5 text-white">+3%+</span>
          </div>
        </div>
      </div>

      {mode === 'SECTORS' ? (
        sortedSectors.length > 0 ? (
          <div className="grid auto-rows-[76px] grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8 xl:grid-cols-12">
            {sortedSectors.map((sec, idx) => {
              const vol = sec.inAmountYi + sec.outAmountYi;
              const ratio = vol / maxSecVol;
              const spanCls =
                idx < 4 || ratio >= 0.55
                  ? 'col-span-2 row-span-2'
                  : idx < 12 || ratio >= 0.28
                    ? 'col-span-2 row-span-1'
                    : 'col-span-1 row-span-1';
              const tone = getHeatTone(sec.changePct);

              return (
                <button
                  key={sec.code}
                  type="button"
                  onClick={() => onSelectSector?.(sec.name)}
                  className={`vfx-heat-tile group flex cursor-pointer flex-col justify-between rounded-lg border p-2 text-left ${spanCls} ${tone.bg} ${tone.border} ${tone.text}`}
                >
                  <div className="flex items-start justify-between gap-1">
                    <span className="truncate text-xs font-bold leading-tight">
                      {sec.name}
                    </span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-100" />
                  </div>
                  <div>
                    <div className="font-mono text-sm font-black leading-none">
                      {sec.changePct >= 0 ? '+' : ''}
                      {sec.changePct.toFixed(2)}%
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[11px] opacity-85">
                      <span>
                        净{sec.mainNetInflowYi >= 0 ? '+' : ''}
                        {sec.mainNetInflowYi.toFixed(1)}亿
                      </span>
                      {sec.leadStock && <span className="truncate pl-1">{sec.leadStock}</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex h-[320px] items-center justify-center rounded-xl border border-dashed border-white/[0.08] bg-[#090d14] text-xs text-slate-400">
            正在加载 48 行业实时资金面积热力图...
          </div>
        )
      ) : loadingStocks ? (
        <div className="flex h-[360px] items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.08] bg-[#090d14] text-xs text-slate-400">
          <RefreshCw className="h-4 w-4 animate-spin text-sky-400" />
          <span>正在拉取两市高流动性龙头个股热力矩阵...</span>
        </div>
      ) : (
        <div className="grid auto-rows-[78px] grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8 xl:grid-cols-12">
          {sortedStocks.map((st, idx) => {
            const ratio = st.turnoverYi / maxStockVol;
            const spanCls =
              idx < 4 || ratio >= 0.55
                ? 'col-span-2 row-span-2'
                : idx < 12 || ratio >= 0.28
                  ? 'col-span-2 row-span-1'
                  : 'col-span-1 row-span-1';
            const tone = getHeatTone(st.changePct);

            return (
              <button
                key={st.tsCode}
                type="button"
                onClick={() => onTradeStock(st.tsCode)}
                className={`vfx-heat-tile group flex cursor-pointer flex-col justify-between rounded-lg border p-2 text-left ${spanCls} ${tone.bg} ${tone.border} ${tone.text}`}
              >
                <div className="flex items-start justify-between gap-1">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold leading-tight">{st.name}</div>
                    <div className="font-mono text-[11px] opacity-80">{st.code}</div>
                  </div>
                  <ArrowUpRight className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-100" />
                </div>
                <div>
                  <div className="font-mono text-sm font-black leading-none">
                    {st.changePct >= 0 ? '+' : ''}
                    {st.changePct.toFixed(2)}%
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] opacity-85">
                    <span>¥{st.price.toFixed(2)}</span>
                    <span>{st.turnoverYi.toFixed(1)}亿</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
