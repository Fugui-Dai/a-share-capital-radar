'use client';

import React, { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, TrendingUp, Zap } from 'lucide-react';
import type {
  MainForceStockRankItem,
  MarketNewsPayload,
} from '@/app/api/market/news/route';
import { formatArrowPct, formatArrowYiSmart } from '@/lib/market-utils';

interface MainForceBoardCardProps {
  marketNews: MarketNewsPayload | null;
  compact?: boolean;
  onSelectStock: (tsCode: string) => void;
  onTradeStock?: (tsCode: string) => void;
}

type BoardMode = 'split' | 'buy' | 'sell';

function MainForceColumn({
  title,
  side,
  rows,
  maxAbsYi,
  compact = false,
  onSelectStock,
  onTradeStock,
}: {
  title: string;
  side: 'buy' | 'sell';
  rows: MainForceStockRankItem[];
  maxAbsYi: number;
  compact?: boolean;
  onSelectStock: (tsCode: string) => void;
  onTradeStock?: (tsCode: string) => void;
}) {
  const isBuy = side === 'buy';
  return (
    <div className="bd-inset flex h-full min-h-0 flex-col rounded-xl border p-3">
      <div className="mb-2 flex items-center justify-between border-b border-slate-700/75 pb-2 text-xs">
        <div className="flex items-center gap-1.5 text-sm font-bold">
          {isBuy ? (
            <ArrowUpRight className="h-4 w-4 text-red-400" />
          ) : (
            <ArrowDownRight className="h-4 w-4 text-emerald-400" />
          )}
          <span className={isBuy ? 'text-red-300' : 'text-emerald-300'}>
            {title}
          </span>
        </div>
        <span className="font-mono text-xs font-semibold text-slate-300">
          {rows.length}只
        </span>
      </div>

      <div className="h-[370px] overflow-y-auto pr-1 text-[12.5px] xl:h-auto xl:min-h-0 xl:flex-1">
        {rows.length > 0 ? (
          <div
            className={`${
              compact
                ? 'grid grid-cols-1 gap-1.5 2xl:grid-cols-2'
                : 'grid grid-cols-1 gap-1.5 sm:grid-cols-2'
            } ${rows.length <= 6 ? 'min-h-full auto-rows-fr' : ''}`}
          >
          {rows.map((row, idx) => {
            const absYi = Math.abs(row.mainNetYi);
            const barPct = Math.max(4, Math.min(100, (absYi / maxAbsYi) * 100));
            const divergenceTag =
              !isBuy && row.changePct >= 2 && row.mainNetYi <= -1.5
                ? '诱多'
                : isBuy &&
                    row.superLargeYi > 0 &&
                    row.superLargeYi >= row.mainNetYi * 0.72
                  ? '锁筹'
                  : null;

            return (
              <div
                key={`${side}-${row.tsCode}`}
                onClick={() => onSelectStock(row.tsCode)}
                className={`group relative flex cursor-pointer flex-col justify-between gap-1.5 overflow-hidden rounded-lg border bg-[#101520] p-2.5 tabular-nums transition ${
                  isBuy
                    ? 'border-red-500/20 hover:border-red-400/55 hover:bg-[#141b29]'
                    : 'border-emerald-500/20 hover:border-emerald-400/55 hover:bg-[#141b29]'
                }`}
              >
                <div
                  className={`pointer-events-none absolute inset-x-0 bottom-0 h-0.5 opacity-80 ${
                    isBuy ? 'bg-red-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${barPct}%` }}
                />

                <div className="relative flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                    <span
                      className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded font-mono text-xs font-bold ${
                        idx < 3
                          ? isBuy
                            ? 'bg-red-500/30 text-red-100'
                            : 'bg-emerald-500/30 text-emerald-100'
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

                <div className="relative flex items-baseline justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className={`shrink-0 font-mono text-sm font-bold ${
                        isBuy ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {formatArrowYiSmart(row.mainNetYi)}
                    </span>
                    <div className="h-1.5 min-w-[36px] flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                      <div
                        className={`h-full rounded-full ${
                          isBuy
                            ? 'bg-gradient-to-r from-red-500 to-rose-400'
                            : 'bg-gradient-to-r from-emerald-500 to-teal-400'
                        }`}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs text-slate-300">
                    超大{' '}
                    <strong
                      className={
                        row.superLargeYi >= 0 ? 'text-red-300' : 'text-emerald-300'
                      }
                    >
                      {formatArrowYiSmart(row.superLargeYi)}
                    </strong>
                  </span>
                </div>

                <div className="relative flex items-center justify-between gap-1 border-t border-white/[0.06] pt-1 text-xs text-slate-300">
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="font-mono text-slate-400">{row.code}</span>
                    {divergenceTag ? (
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-semibold leading-none ${
                          !isBuy
                            ? 'bg-amber-500/20 text-amber-200'
                            : 'bg-rose-500/20 text-rose-200'
                        }`}
                      >
                        {divergenceTag}
                      </span>
                    ) : (
                      <span
                        className={`font-mono ${
                          row.mainNetPct >= 0 ? 'text-red-300' : 'text-emerald-300'
                        }`}
                      >
                        {formatArrowPct(row.mainNetPct, 1)}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {onTradeStock && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTradeStock(row.tsCode);
                        }}
                        title="直达交易台下单"
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-sky-400/40 bg-sky-500/15 px-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/30"
                      >
                        <Zap className="h-3 w-3" />
                        <span>交易</span>
                      </button>
                    )}
                    <span className="shrink-0 font-mono font-medium text-slate-200">
                      {Number.isFinite(row.price) ? `¥${row.price.toFixed(2)}` : '--'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-slate-300">
            正在同步全A主力{isBuy ? '净买入' : '净卖出'}实盘榜单...
          </div>
        )}
      </div>
    </div>
  );
}

export default function MainForceBoardCard({
  marketNews,
  compact = false,
  onSelectStock,
  onTradeStock,
}: MainForceBoardCardProps) {
  const [mode, setMode] = useState<BoardMode>(compact ? 'buy' : 'split');
  const buyList = useMemo(
    () => marketNews?.mainBuyList ?? [],
    [marketNews?.mainBuyList]
  );
  const sellList = useMemo(
    () => marketNews?.mainSellList ?? [],
    [marketNews?.mainSellList]
  );

  const summary = useMemo(() => {
    const buySum = buyList.reduce((s, r) => s + r.mainNetYi, 0);
    const sellSum = sellList.reduce((s, r) => s + r.mainNetYi, 0);
    const distCount = sellList.filter(
      (r) => r.changePct >= 2 && r.mainNetYi <= -1.5
    ).length;
    const maxAbsYi = Math.max(
      1,
      ...buyList.map((r) => Math.abs(r.mainNetYi)),
      ...sellList.map((r) => Math.abs(r.mainNetYi))
    );
    return { buySum, sellSum, distCount, netDiff: buySum + sellSum, maxAbsYi };
  }, [buyList, sellList]);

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
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-red-500/35 bg-red-500/15 text-red-300">
              <TrendingUp className="h-3.5 w-3.5" />
            </div>
            <div>
              <h2 className="text-turbopack text-base font-bold tracking-tight">
                全A主力买卖排行
              </h2>
              <p className="text-xs text-slate-300">
                实时机构大单扫货 vs 砸盘派发 · 点击个股卡片直达120日建仓成本与席位追踪
              </p>
            </div>
          </div>
        )}

        <div
          className={`flex flex-wrap items-center justify-between gap-1.5 text-xs tabular-nums ${
            compact ? 'w-full' : ''
          }`}
        >
          <div className="bd-inset inline-flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-1 font-mono text-xs">
            <span className="shrink-0 font-semibold text-red-300">
              买 +{summary.buySum.toFixed(0)}亿
            </span>
            <span className="text-slate-500">|</span>
            <span className="shrink-0 font-semibold text-emerald-300">
              卖 {summary.sellSum.toFixed(0)}亿
            </span>
            {!compact && summary.distCount > 0 && (
              <span
                title="涨幅≥2%但主力净流出超1.5亿，疑似冲高派发诱多"
                className="shrink-0 whitespace-nowrap rounded bg-amber-500/20 px-1.5 py-0.5 font-sans font-semibold text-amber-200"
              >
                拉高派发 {summary.distCount}只
              </span>
            )}
          </div>

          <div className="bd-inset inline-flex shrink-0 rounded-lg border p-1 text-xs">
            {(
              (compact
                ? [
                    { id: 'buy', label: '净买榜' },
                    { id: 'sell', label: '净卖榜' },
                  ]
                : [
                    { id: 'split', label: '买卖对照' },
                    { id: 'buy', label: '净买榜' },
                    { id: 'sell', label: '净卖榜' },
                  ]) as { id: BoardMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`h-7 shrink-0 cursor-pointer rounded-md px-3 font-semibold transition ${
                  mode === opt.id
                    ? 'bg-sky-500/25 text-white ring-1 ring-sky-400/50'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        className={`grid min-h-0 flex-1 gap-3 ${
          compact ? 'mt-0' : 'mt-3'
        } ${mode === 'split' && !compact ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}
      >
        {(mode === 'split' || mode === 'buy') && (
          <MainForceColumn
            title="主力净买入 Top 25"
            side="buy"
            rows={buyList}
            maxAbsYi={summary.maxAbsYi}
            compact={compact}
            onSelectStock={onSelectStock}
            onTradeStock={onTradeStock}
          />
        )}
        {(mode === 'split' || mode === 'sell') && (
          <MainForceColumn
            title="主力净卖出 Top 25"
            side="sell"
            rows={sellList}
            maxAbsYi={summary.maxAbsYi}
            compact={compact}
            onSelectStock={onSelectStock}
            onTradeStock={onTradeStock}
          />
        )}
      </div>
    </section>
  );
}
