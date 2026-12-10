'use client';

import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Flame, Search, Sparkles, Star, X } from 'lucide-react';
import { formatArrowPct } from '@/lib/market-utils';
import type { InstitutionalAlphaReport } from '@/lib/quant-alpha-engine';
import { MiniSparkline } from './MiniSparkline';
import { ShimmerBlock, TopSyncBar } from './TelemetryLoader';

export interface HoloTickerItem {
  symbol: string;
  name: string;
  subLabel: string;
  price: number;
  changePct: number;
  score: number;
  sideBias: 'LONG' | 'SHORT' | 'FLAT';
  decimals: number;
  isAssetEtf?: boolean;
  isHot?: boolean;
  isHeld: boolean;
  rsi14?: number | null;
  atr14Pct?: number | null;
  fundingRatePct?: number | null;
  fxToCny: number;
  dataHealthy?: boolean;
  exchangeMaxLeverage?: number;
  mlWinProbability?: number | null;
  mlPredictedReturnBps?: number | null;
  signalNote: string;
  alphaReport?: InstitutionalAlphaReport;
  sparkline?: number[];
  peTtm?: number | null;
  pb?: number | null;
  roePct?: number | null;
  revenueYoYPct?: number | null;
  profitYoYPct?: number | null;
  grossMarginPct?: number | null;
  mainNetYi?: number | null;
  heldQtyText?: string;
  heldAmountText?: string;
}

export type WatchFilterId =
  | 'ACTIONABLE'
  | 'HIGH_GROWTH'
  | 'VALUE'
  | 'MAIN_FLOW'
  | 'HELD'
  | 'HOT'
  | 'ALL';

interface HoloWatchlistRailProps {
  rows: HoloTickerItem[];
  totalUniverseCount?: number | null;
  healthyCount?: number;
  isA: boolean;
  activeSymbol: string | null;
  pinnedSymbols: string[];
  scanQuery: string;
  onScanQueryChange: (q: string) => void;
  scanFilter: WatchFilterId;
  onScanFilterChange: (f: WatchFilterId) => void;
  visibleLimit: number;
  onExpandMore: () => void;
  onExpandAll: () => void;
  loading?: boolean;
  fullSearchLoading: boolean;
  onSelectSymbol: (symbol: string) => void;
  onTogglePin: (symbol: string) => void;
  onClose?: () => void;
  docked?: boolean;
  formatPrice: (px: number, dec: number) => string;
}

function getAnalystTag(row: HoloTickerItem): { text: string; cls: string } {
  if (
    typeof row.roePct === 'number' &&
    row.roePct >= 12 &&
    typeof row.profitYoYPct === 'number' &&
    row.profitYoYPct >= 15
  ) {
    return {
      text: `高成长 ${row.score}`,
      cls: 'bg-amber-500/20 text-amber-200',
    };
  }
  if (row.isHot && row.changePct >= 1.5 && row.sideBias === 'LONG') {
    return {
      text: `突破 ${row.score}`,
      cls: 'bg-red-500/18 text-red-200',
    };
  }
  if (typeof row.rsi14 === 'number' && row.rsi14 <= 34 && row.sideBias !== 'SHORT') {
    return {
      text: `低吸 ${row.score}`,
      cls: 'bg-emerald-500/18 text-emerald-200',
    };
  }
  if (row.sideBias === 'LONG') {
    return {
      text: row.score >= 75 ? `强多 ${row.score}` : `偏多 ${row.score}`,
      cls: 'bg-sky-500/18 text-sky-200',
    };
  }
  if (row.sideBias === 'SHORT') {
    return {
      text: `偏空 ${row.score}`,
      cls: 'bg-purple-500/18 text-purple-200',
    };
  }
  return {
    text: `观望 ${row.score}`,
    cls: 'bg-white/[0.06] text-slate-400',
  };
}

export default function HoloWatchlistRail({
  rows,
  totalUniverseCount,
  healthyCount,
  isA,
  activeSymbol,
  pinnedSymbols,
  scanQuery,
  onScanQueryChange,
  scanFilter,
  onScanFilterChange,
  visibleLimit,
  onExpandMore,
  onExpandAll,
  loading = false,
  fullSearchLoading,
  onSelectSymbol,
  onTogglePin,
  onClose,
  docked = false,
  formatPrice,
}: HoloWatchlistRailProps) {
  const [sortBy, setSortBy] = useState<'default' | 'score' | 'chg' | 'flow'>('default');

  const sortedRows = useMemo(() => {
    if (sortBy === 'default') return rows;
    const pinnedSet = new Set(pinnedSymbols);
    return [...rows].sort((a, b) => {
      const aPin = pinnedSet.has(a.symbol) ? 1 : 0;
      const bPin = pinnedSet.has(b.symbol) ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      if (sortBy === 'score') return (b.score ?? 0) - (a.score ?? 0);
      if (sortBy === 'chg') return (b.changePct ?? 0) - (a.changePct ?? 0);
      if (sortBy === 'flow') return (b.mainNetYi ?? -999) - (a.mainNetYi ?? -999);
      return 0;
    });
  }, [rows, sortBy, pinnedSymbols]);

  const displayRows = scanQuery.trim() ? sortedRows : sortedRows.slice(0, visibleLimit);

  const filters: { id: WatchFilterId; label: string }[] = isA
    ? [
        { id: 'HIGH_GROWTH', label: '高盈利高成长' },
        { id: 'ACTIONABLE', label: '精选信号' },
        { id: 'VALUE', label: '低估值' },
        { id: 'MAIN_FLOW', label: '主力抢筹' },
        { id: 'HELD', label: '当前持仓' },
        { id: 'ALL', label: '全部标的' },
      ]
    : [
        { id: 'ACTIONABLE', label: '精选' },
        { id: 'HOT', label: '热门' },
        { id: 'HELD', label: '持仓' },
        { id: 'ALL', label: '全部' },
      ];

  return (
    <div
      className={`relative flex h-full flex-col overflow-hidden ${
        docked ? 'bg-transparent' : 'tac-panel rounded-2xl bg-[#070b14] p-3.5 shadow-2xl'
      }`}
    >
      <TopSyncBar active={loading || fullSearchLoading} />
      {/* Header + Interactive Sort (Zero-wrap fixed geometry across filter counts) */}
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Sparkles className="h-4 w-4 shrink-0 text-sky-400" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate whitespace-nowrap text-[13px] font-bold text-white">
              智能选股雷达
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap">
              <span className="shrink-0 font-mono text-[11px] tracking-wider text-slate-400">
                SCANNER
              </span>
              <span className="truncate rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none tabular-nums text-slate-200">
                {rows.length}
                {isA && totalUniverseCount
                  ? `/${totalUniverseCount}`
                  : !isA && healthyCount
                    ? `·${healthyCount}`
                    : ''}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <label className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#080c13] px-1.5 text-[11px] text-slate-300">
            <ArrowUpDown className="h-3 w-3 text-sky-400" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'default' | 'score' | 'chg' | 'flow')}
              aria-label="选股排序方式"
              className="cursor-pointer bg-transparent font-semibold text-slate-200 focus:outline-none"
            >
              <option value="default" className="bg-[#0b1019]">默认</option>
              <option value="score" className="bg-[#0b1019]">高评分</option>
              <option value="chg" className="bg-[#0b1019]">涨幅榜</option>
              {isA && <option value="flow" className="bg-[#0b1019]">主力入</option>}
            </select>
          </label>
          {!docked && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-white/[0.1] text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
              aria-label="关闭选股抽屉"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Adaptive Wrapping Filter Chips (Zero truncation / ellipsis) */}
      <div className="mb-2.5 flex shrink-0 flex-wrap gap-1.5 rounded-xl bg-white/[0.03] p-1.5 text-xs">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => onScanFilterChange(f.id)}
            className={`h-8 cursor-pointer whitespace-nowrap rounded-lg px-2.5 font-semibold transition ${
              scanFilter === f.id
                ? f.id === 'HIGH_GROWTH'
                  ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
                  : 'bg-sky-500/25 text-white ring-1 ring-sky-400/50'
                : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative mb-2.5 shrink-0">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-sky-400/80" />
        <input
          type="text"
          value={scanQuery}
          onChange={(e) => onScanQueryChange(e.target.value)}
          placeholder={isA ? '输入代码、名称或行业搜索...' : '输入代码或名称搜索...'}
          className="h-9 w-full rounded-xl border border-white/[0.08] bg-[#080c13] pl-8 pr-8 text-xs text-white placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
        />
        {scanQuery && (
          <button
            type="button"
            onClick={() => onScanQueryChange('')}
            aria-label="清空搜索"
            className="absolute right-2 top-2 flex h-5 w-5 cursor-pointer items-center justify-center rounded text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Spacious Ticker Rows */}
      <div className="min-h-0 flex-1 max-h-[560px] xl:max-h-[600px] space-y-1.5 overflow-y-auto pr-1">
        {loading && rows.length === 0 ? (
          <div className="space-y-1.5">
            {Array.from({ length: 7 }).map((_, idx) => (
              <div
                key={`wl-sk-${idx}`}
                className="flex h-[76px] items-center justify-between gap-2 rounded-xl border border-white/[0.05] bg-white/[0.02] px-2.5 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <ShimmerBlock className="h-6 w-6 shrink-0 rounded-md" delayMs={idx * 45} />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center gap-1.5">
                      <ShimmerBlock className="h-3.5 w-20" delayMs={idx * 45 + 20} />
                      <ShimmerBlock className="h-3 w-12" delayMs={idx * 45 + 40} />
                    </div>
                    <ShimmerBlock className="h-1 w-28 rounded-full" delayMs={idx * 45 + 60} />
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <ShimmerBlock className="h-3.5 w-14" delayMs={idx * 45 + 30} />
                  <ShimmerBlock className="h-3 w-12" delayMs={idx * 45 + 50} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="v6-data-reveal space-y-1.5">
          {displayRows.map((row) => {
          const selected = row.symbol === activeSymbol;
          const isPinned = pinnedSymbols.includes(row.symbol);
          const tag = getAnalystTag(row);
          return (
            <div
              key={row.symbol}
              role="button"
              tabIndex={0}
              onClick={() => onSelectSymbol(row.symbol)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSymbol(row.symbol);
                }
              }}
              className={`relative flex cursor-pointer flex-col gap-1.5 overflow-hidden rounded-xl border px-2.5 transition ${
                row.isHeld ? 'pt-5 pb-2' : 'py-2'
              } ${
                selected
                  ? row.isHeld
                    ? 'border-sky-400/75 border-l-[3px] border-l-amber-400 bg-gradient-to-br from-sky-500/20 via-sky-500/12 to-amber-500/12'
                    : 'border-sky-400/60 bg-sky-500/18'
                  : row.isHeld
                    ? 'border-amber-400/35 border-l-[3px] border-l-amber-400 bg-gradient-to-br from-amber-500/[0.12] via-[#121622] to-orange-500/[0.06] hover:border-amber-300/55 hover:from-amber-500/[0.17]'
                    : isPinned
                      ? 'border-amber-400/25 bg-amber-500/[0.06] hover:bg-amber-500/[0.1]'
                      : 'border-white/[0.05] bg-white/[0.025] hover:border-white/[0.14] hover:bg-white/[0.06]'
              }`}
            >
              {/* Top-Right Corner Ribbon Badge (THS-style) for Held Positions */}
              {row.isHeld && (
                <span className="pointer-events-none absolute right-0 top-0 rounded-bl-lg border-b border-l border-amber-300/45 bg-gradient-to-r from-amber-500/90 to-orange-500/85 px-2 py-0.5 text-[11px] font-bold leading-none tracking-wide text-slate-950 shadow-sm">
                  持仓
                </span>
              )}

              {/* Row 1: Pin + Name + Hot | Live Price */}
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(row.symbol);
                    }}
                    title={isPinned ? '取消置顶' : '置顶盯盘'}
                    className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-slate-500 transition hover:bg-white/[0.08] hover:text-amber-300"
                  >
                    <Star className={`h-3.5 w-3.5 ${isPinned ? 'fill-amber-400 text-amber-400' : ''}`} />
                  </button>
                  <span
                    className={`truncate text-[13px] font-bold ${
                      row.isHeld ? 'text-amber-100' : 'text-white'
                    }`}
                    title={row.name}
                  >
                    {row.name}
                  </span>
                  {row.isHot && <Flame className="h-3 w-3 shrink-0 text-amber-400" />}
                </div>
                <div
                  className={`shrink-0 whitespace-nowrap font-mono text-[13px] font-bold tabular-nums ${
                    row.isHeld ? 'text-amber-50' : 'text-white'
                  }`}
                >
                  {formatPrice(row.price, row.decimals)}
                </div>
              </div>

              {/* Row 2: Symbol + Signal Tag | Change % */}
              <div className="flex min-w-0 items-center justify-between gap-2 text-[11px]">
                <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                  <span
                    className={`truncate font-mono ${
                      row.isHeld ? 'text-amber-200/75' : 'text-slate-400'
                    }`}
                    title={row.symbol}
                  >
                    {row.symbol}
                  </span>
                  <span className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold leading-none ${tag.cls}`}>
                    {tag.text}
                  </span>
                  {isA && (typeof row.roePct === 'number' || typeof row.profitYoYPct === 'number') && (
                    <span className="hidden truncate font-mono text-[11px] text-slate-300 2xl:inline">
                      {typeof row.roePct === 'number' ? `ROE ${row.roePct.toFixed(0)}%` : ''}
                      {typeof row.roePct === 'number' && typeof row.profitYoYPct === 'number' ? ' · ' : ''}
                      {typeof row.profitYoYPct === 'number'
                        ? `净利${row.profitYoYPct >= 0 ? '+' : ''}${row.profitYoYPct.toFixed(0)}%`
                        : ''}
                    </span>
                  )}
                </div>
                <div
                  className={`shrink-0 whitespace-nowrap font-mono text-xs font-semibold tabular-nums ${
                    row.changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {formatArrowPct(row.changePct, 2)}
                </div>
              </div>

              {/* Row 3 (Full-Width Held Strip): Qty(Lev) | Market Value — THS warm gold accent */}
              {row.isHeld && row.heldQtyText && row.heldAmountText && (
                <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-amber-400/25 bg-amber-500/[0.12] px-2 py-1 font-mono text-[11px] font-semibold">
                  <span className="truncate text-amber-200" title={row.heldQtyText}>
                    {row.heldQtyText}
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-bold text-amber-50 tabular-nums">
                    {row.heldAmountText}
                  </span>
                </div>
              )}

              {/* Row 4: Full-Width Score Bar + Optional Sparkline */}
              <div className="flex items-center gap-2 pt-0.5">
                <div className="nb-score-track min-w-0 flex-1">
                  <div
                    className={`nb-score-fill ${
                      row.score >= 76
                        ? 'bg-gradient-to-r from-sky-400 to-cyan-300'
                        : row.score >= 60
                          ? 'bg-amber-400/85'
                          : 'bg-slate-500/70'
                    }`}
                    style={{ width: `${Math.max(12, Math.min(100, row.score))}%` }}
                  />
                </div>
                {row.sparkline && row.sparkline.length >= 4 && (
                  <div className="shrink-0">
                    <MiniSparkline
                      values={row.sparkline}
                      positive={row.changePct >= 0}
                      width={48}
                      height={14}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
          </div>
        )}

        {!scanQuery.trim() && rows.length > visibleLimit && (
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onExpandMore}
              className="h-8 flex-1 cursor-pointer rounded-xl bg-sky-500/15 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25"
            >
              展开更多（还剩 {rows.length - visibleLimit} 只）
            </button>
            <button
              type="button"
              onClick={onExpandAll}
              className="h-8 cursor-pointer rounded-xl bg-white/[0.06] px-3 text-xs font-semibold text-slate-200 hover:bg-white/[0.12]"
            >
              全部
            </button>
          </div>
        )}

        {fullSearchLoading && (
          <div className="space-y-1.5 py-1">
            <div className="flex h-[68px] items-center justify-between rounded-xl border border-sky-400/15 bg-sky-500/[0.04] px-3">
              <div className="space-y-2">
                <ShimmerBlock className="h-3.5 w-24" />
                <ShimmerBlock className="h-2.5 w-32" delayMs={60} />
              </div>
              <ShimmerBlock className="h-4 w-14" delayMs={90} />
            </div>
          </div>
        )}

        {rows.length === 0 && !loading && !fullSearchLoading && (
          <div className="py-16 text-center text-xs text-slate-400">当前筛选暂无匹配标的</div>
        )}
      </div>
    </div>
  );
}
