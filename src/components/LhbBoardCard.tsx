'use client';

import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Flame, Sparkles } from 'lucide-react';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import { classifyLhbSignal } from '@/lib/capital-intelligence';
import { formatArrowPct, formatArrowYiSmart } from '@/lib/market-utils';

interface LhbBoardCardProps {
  marketNews: MarketNewsPayload | null;
  compact?: boolean;
  onSelectStock: (tsCode: string) => void;
  onTradeStock?: (tsCode: string) => void;
}

type LhbFilterMode = 'all' | 'inst' | 'quant' | 'buy' | 'sell' | 'limitup';

export default function LhbBoardCard({
  marketNews,
  compact = false,
  onSelectStock,
  onTradeStock,
}: LhbBoardCardProps) {
  const [filterMode, setFilterMode] = useState<LhbFilterMode>('all');

  const allLhb = useMemo(
    () => marketNews?.lhbList ?? [],
    [marketNews?.lhbList]
  );

  const enrichedLhb = useMemo(
    () => allLhb.map((row) => ({ row, gene: classifyLhbSignal(row) })),
    [allLhb]
  );

  const stats = useMemo(() => {
    let buyCount = 0;
    let sellCount = 0;
    let limitUpCount = 0;
    let instCount = 0;
    let quantWarnCount = 0;
    let buySumYi = 0;
    let sellSumYi = 0;
    let maxAbsYi = 1;
    for (const { row: r, gene } of enrichedLhb) {
      if (r.netYi >= 0) {
        buyCount++;
        buySumYi += r.netYi;
      } else {
        sellCount++;
        sellSumYi += r.netYi;
      }
      if (r.changePct >= 9.5) limitUpCount++;
      if (gene.archetype === 'INST_MAIN') instCount++;
      if (gene.archetype === 'QUANT_CHURN' || gene.archetype === 'RETAIL_BAGHOLD') quantWarnCount++;
      maxAbsYi = Math.max(maxAbsYi, Math.abs(r.netYi));
    }
    return {
      buyCount,
      sellCount,
      limitUpCount,
      instCount,
      quantWarnCount,
      buySumYi,
      sellSumYi,
      netSumYi: buySumYi + sellSumYi,
      maxAbsYi,
    };
  }, [enrichedLhb]);

  const filtered = useMemo(() => {
    const base =
      filterMode === 'inst'
        ? enrichedLhb.filter((x) => x.gene.archetype === 'INST_MAIN' || x.gene.archetype === 'HOT_MONEY')
        : filterMode === 'quant'
          ? enrichedLhb.filter((x) => x.gene.archetype === 'QUANT_CHURN' || x.gene.archetype === 'RETAIL_BAGHOLD')
          : filterMode === 'buy'
            ? enrichedLhb.filter((x) => x.row.netYi > 0)
            : filterMode === 'sell'
              ? enrichedLhb.filter((x) => x.row.netYi < 0)
              : filterMode === 'limitup'
                ? enrichedLhb.filter((x) => x.row.changePct >= 9.5)
                : enrichedLhb;
    if (filterMode === 'buy' || filterMode === 'inst') {
      return [...base].sort((a, b) => b.row.netYi - a.row.netYi);
    }
    if (filterMode === 'sell' || filterMode === 'quant') {
      return [...base].sort((a, b) => a.row.netYi - b.row.netYi);
    }
    return base;
  }, [enrichedLhb, filterMode]);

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
          className={`flex flex-nowrap items-center justify-between gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap text-xs tabular-nums ${
            compact ? 'w-full' : ''
          }`}
        >
          <div className="bd-inset inline-flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-1 font-mono text-xs">
            {compact && (
              <span className="shrink-0 text-purple-200">
                {marketNews?.lhbDate?.slice(5) ?? '--'}
              </span>
            )}
            <span className="shrink-0 text-slate-300">净额</span>
            <span
              className={`shrink-0 font-bold ${
                stats.netSumYi >= 0 ? 'text-red-300' : 'text-emerald-300'
              }`}
            >
              {formatArrowYiSmart(stats.netSumYi)}
            </span>
          </div>

          <div className="bd-inset inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-1.5 py-0.5 font-semibold transition ${
                filterMode === 'all'
                  ? 'bg-white/[0.15] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              全({allLhb.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('inst')}
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-1.5 py-0.5 font-semibold transition ${
                filterMode === 'inst'
                  ? 'bg-sky-500/25 text-sky-200'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              机构({stats.instCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('quant')}
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-1.5 py-0.5 font-semibold transition ${
                filterMode === 'quant'
                  ? 'bg-amber-500/25 text-amber-200'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              避雷({stats.quantWarnCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('buy')}
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-1.5 py-0.5 font-semibold transition ${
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
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-1.5 py-0.5 font-semibold transition ${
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
              className={`inline-flex shrink-0 cursor-pointer items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 font-semibold transition ${
                filterMode === 'limitup'
                  ? 'bg-amber-500/25 text-amber-100'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Flame className="h-3 w-3 shrink-0" />
              <span>板({stats.limitUpCount})</span>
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
            {filtered.map(({ row, gene }, idx) => {
              const isNetBuy = row.netYi >= 0;
              const buyRatioPct =
                row.buyYi + row.sellYi > 0
                  ? Math.round((row.buyYi / (row.buyYi + row.sellYi)) * 100)
                  : 50;
              const barPct = Math.max(
                4,
                Math.min(100, (Math.abs(row.netYi) / stats.maxAbsYi) * 100)
              );
              const geneBadgeCls =
                gene.tone === 'sky'
                  ? 'border-sky-400/35 bg-sky-500/15 text-sky-200'
                  : gene.tone === 'red'
                    ? 'border-red-400/35 bg-red-500/15 text-red-200'
                    : gene.tone === 'amber'
                      ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                      : gene.tone === 'emerald'
                        ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/[0.1] bg-white/[0.05] text-slate-300';

              return (
                <div
                  key={`lhb-${row.tsCode}`}
                  onClick={() => onSelectStock(row.tsCode)}
                  title={gene.summary}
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
                        className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded font-mono text-xs font-bold ${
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
                      <span
                        className={`shrink-0 rounded border px-1 py-0.5 text-[10px] font-semibold ${geneBadgeCls}`}
                      >
                        {gene.shortTag}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-xs font-bold ${
                          row.changePct >= 0
                            ? 'bg-red-500/15 text-red-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {formatArrowPct(row.changePct, 2)}
                      </span>
                      {onTradeStock && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onTradeStock(row.tsCode);
                          }}
                          title="直达量化交易台"
                          className="cursor-pointer rounded border border-sky-400/30 bg-sky-500/10 p-0.5 text-sky-200 transition hover:bg-sky-500/25"
                        >
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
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
                    <div className="flex items-center gap-1 font-mono text-xs">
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
                      {Number.isFinite(row.close) ? `¥${row.close.toFixed(2)}` : '--'}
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
