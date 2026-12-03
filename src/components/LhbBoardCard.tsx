'use client';

import React, { useMemo, useState } from 'react';
import { Flame, Sparkles } from 'lucide-react';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import { formatArrowPct, formatArrowYiSmart } from '@/lib/market-utils';

interface LhbBoardCardProps {
  marketNews: MarketNewsPayload | null;
  compact?: boolean;
  onSelectStock: (tsCode: string) => void;
}

type LhbFilterMode = 'all' | 'buy' | 'sell' | 'limitup';

export default function LhbBoardCard({
  marketNews,
  compact = false,
  onSelectStock,
}: LhbBoardCardProps) {
  const [filterMode, setFilterMode] = useState<LhbFilterMode>('all');

  const allLhb = useMemo(
    () => marketNews?.lhbList ?? [],
    [marketNews?.lhbList]
  );

  const stats = useMemo(() => {
    let buyCount = 0;
    let sellCount = 0;
    let limitUpCount = 0;
    let buySumYi = 0;
    let sellSumYi = 0;
    let maxAbsYi = 1;
    for (const r of allLhb) {
      if (r.netYi >= 0) {
        buyCount++;
        buySumYi += r.netYi;
      } else {
        sellCount++;
        sellSumYi += r.netYi;
      }
      if (r.changePct >= 9.5) limitUpCount++;
      maxAbsYi = Math.max(maxAbsYi, Math.abs(r.netYi));
    }
    return {
      buyCount,
      sellCount,
      limitUpCount,
      buySumYi,
      sellSumYi,
      netSumYi: buySumYi + sellSumYi,
      maxAbsYi,
    };
  }, [allLhb]);

  const filtered = useMemo(() => {
    const base =
      filterMode === 'buy'
        ? allLhb.filter((x) => x.netYi > 0)
        : filterMode === 'sell'
          ? allLhb.filter((x) => x.netYi < 0)
          : filterMode === 'limitup'
            ? allLhb.filter((x) => x.changePct >= 9.5)
            : allLhb;
    if (filterMode === 'buy') return [...base].sort((a, b) => b.netYi - a.netYi);
    if (filterMode === 'sell') return [...base].sort((a, b) => a.netYi - b.netYi);
    return base;
  }, [allLhb, filterMode]);

  return (
    <section
      className={
        compact
          ? 'flex h-full min-h-0 flex-col overflow-hidden'
          : 'hud-frame flex h-full flex-col overflow-hidden rounded-xl border p-4'
      }
    >
      <div
        className={`flex shrink-0 flex-wrap items-center justify-between gap-2 ${
          compact ? 'pb-2' : 'border-b border-cyan-500/15 pb-3'
        }`}
      >
        {!compact && (
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-purple-500/35 bg-purple-500/15 text-purple-300">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-turbopack text-base font-bold tracking-tight">
                  交易所龙虎榜
                </h2>
                <span className="rounded border border-purple-400/50 bg-purple-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-purple-100">
                  {marketNews?.lhbDate ?? '--'}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                游资·机构·北向席位净额榜 · 点击个股卡片直达近60次上榜席位进出与留存
              </p>
            </div>
          </div>
        )}

        <div
          className={`flex flex-wrap items-center justify-between gap-1.5 text-xs tabular-nums ${
            compact ? 'w-full' : ''
          }`}
        >
          <div className="bd-inset inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-xs">
            {compact && (
              <span className="text-purple-200">
                {marketNews?.lhbDate?.slice(5) ?? '--'}
              </span>
            )}
            <span className="text-slate-300">净额</span>
            <span
              className={`font-bold ${
                stats.netSumYi >= 0 ? 'text-red-300' : 'text-emerald-300'
              }`}
            >
              {formatArrowYiSmart(stats.netSumYi)}
            </span>
          </div>

          <div className="bd-inset inline-flex rounded-lg border p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`cursor-pointer rounded-md px-2 py-0.5 font-semibold transition ${
                filterMode === 'all'
                  ? 'bg-white/[0.15] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              全({allLhb.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('buy')}
              className={`cursor-pointer rounded-md px-2 py-0.5 font-semibold transition ${
                filterMode === 'buy'
                  ? 'bg-red-500/25 text-red-200'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              买({stats.buyCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('sell')}
              className={`cursor-pointer rounded-md px-2 py-0.5 font-semibold transition ${
                filterMode === 'sell'
                  ? 'bg-emerald-500/25 text-emerald-200'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              卖({stats.sellCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('limitup')}
              className={`inline-flex cursor-pointer items-center gap-0.5 rounded-md px-2 py-0.5 font-semibold transition ${
                filterMode === 'limitup'
                  ? 'bg-amber-500/25 text-amber-100'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Flame className="h-3 w-3" />
              板({stats.limitUpCount})
            </button>
          </div>
        </div>
      </div>

      <div
        className={`bd-inset flex min-h-0 flex-1 flex-col rounded-xl border p-2.5 ${
          compact ? 'mt-0' : 'mt-3 p-3'
        }`}
      >
        <div className="h-[370px] overflow-y-auto pr-1 text-[12.5px] xl:h-auto xl:min-h-0 xl:flex-1">
          {filtered.length > 0 ? (
            <div className={compact ? 'grid grid-cols-1 gap-1.5 2xl:grid-cols-2' : 'grid grid-cols-1 gap-1.5 sm:grid-cols-2'}>
            {filtered.map((row, idx) => {
              const isNetBuy = row.netYi >= 0;
              const buyRatioPct =
                row.buyYi + row.sellYi > 0
                  ? Math.round((row.buyYi / (row.buyYi + row.sellYi)) * 100)
                  : 50;
              const barPct = Math.max(
                4,
                Math.min(100, (Math.abs(row.netYi) / stats.maxAbsYi) * 100)
              );

              return (
                <div
                  key={`lhb-${row.tsCode}`}
                  onClick={() => onSelectStock(row.tsCode)}
                  className={`group relative flex cursor-pointer flex-col justify-between gap-1.5 overflow-hidden rounded-lg border bg-[#101520] p-2.5 tabular-nums transition ${
                    isNetBuy
                      ? 'border-purple-500/25 hover:border-purple-400/60 hover:bg-[#141b29]'
                      : 'border-emerald-500/25 hover:border-emerald-400/60 hover:bg-[#141b29]'
                  }`}
                >
                  <div
                    className={`pointer-events-none absolute inset-x-0 bottom-0 h-0.5 opacity-80 ${
                      isNetBuy ? 'bg-purple-400' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${barPct}%` }}
                  />

                  <div className="relative flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                      <span
                        className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold ${
                          idx < 3
                            ? 'bg-purple-500/30 text-purple-100'
                            : 'bg-slate-800 text-slate-200'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="truncate text-[13px] font-bold text-white group-hover:text-cyan-200">
                        {row.name}
                      </span>
                    </div>

                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-xs font-bold ${
                        row.changePct >= 0
                          ? 'bg-red-500/15 text-red-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {formatArrowPct(row.changePct, 2)}
                    </span>
                  </div>

                  <div className="relative flex items-center justify-between gap-2">
                    <span
                      className={`font-mono text-sm font-bold ${
                        isNetBuy ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {isNetBuy ? '净买 ' : '净卖 '}
                      {formatArrowYiSmart(row.netYi)}
                    </span>
                    <div className="flex items-center gap-1 font-mono text-[11px]">
                      <span className="text-red-300">{row.buyYi.toFixed(1)}</span>
                      <span className="h-1.5 w-8 overflow-hidden rounded-xs bg-emerald-500/45">
                        <span
                          className="block h-full bg-red-400"
                          style={{ width: `${buyRatioPct}%` }}
                        />
                      </span>
                      <span className="text-emerald-300">{row.sellYi.toFixed(1)}</span>
                    </div>
                  </div>

                  <div className="relative flex items-center justify-between gap-1.5 border-t border-white/[0.06] pt-1 text-xs text-slate-300">
                    <span className="min-w-0 truncate text-slate-400">
                      {row.reason || '龙虎榜异动'}
                    </span>
                    <span className="shrink-0 font-mono text-slate-200">
                      ¥{row.close.toFixed(2)}
                    </span>
                  </div>
                </div>
              );
            })}
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-slate-300">
              暂无符合筛选条件的交易所龙虎榜记录
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
