'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Flame, History, Layers, RotateCcw, Zap } from 'lucide-react';
import type {
  LadderHistoryPoint,
  LadderTracePayload,
} from '@/app/api/trace/ladder/route';
import { getSvgIndexFromClientX } from '@/lib/popover-position';
import { formatArrowPct } from '@/lib/market-utils';
import type { LimitUpStockItem, MarketSentimentPool } from '@/lib/types';

interface LadderTraceCardProps {
  sentimentPool?: MarketSentimentPool | null;
  compact?: boolean;
  cacheResetSeq?: number;
  onSelectStock: (tsCode: string) => void;
  onTradeStock?: (tsCode: string) => void;
  onTraceUpdated?: (info: {
    cyclePhase: string;
    sealRatePct: number | null;
    limitDownCount: number | null;
    promotionRatePct: number | null;
  }) => void;
}

type TierFilter = 'all' | '4plus' | '3' | '2' | '1';

const TIER_GROUPS: {
  key: '4plus' | '3' | '2' | '1';
  title: string;
  match: (s: number) => boolean;
  pillClass: string;
}[] = [
  {
    key: '4plus',
    title: '空间高标（4板及以上）',
    match: (s) => s >= 4,
    pillClass: 'border-rose-400/60 bg-rose-500/25 text-rose-100',
  },
  {
    key: '3',
    title: '中位卡位（3连板）',
    match: (s) => s === 3,
    pillClass: 'border-amber-400/60 bg-amber-500/25 text-amber-100',
  },
  {
    key: '2',
    title: '二板孵化（2连板）',
    match: (s) => s === 2,
    pillClass: 'border-purple-400/60 bg-purple-500/25 text-purple-100',
  },
  {
    key: '1',
    title: '首板试错（1板）',
    match: (s) => s === 1,
    pillClass: 'border-slate-500/70 bg-slate-700/70 text-slate-100',
  },
];

function cycleBadgeClass(phase: string): string {
  if (phase.includes('主升')) {
    return 'border-rose-400/60 bg-rose-500/25 text-rose-100';
  }
  if (phase.includes('退潮')) {
    return 'border-emerald-400/60 bg-emerald-500/25 text-emerald-100';
  }
  if (phase.includes('高低')) {
    return 'border-amber-400/60 bg-amber-500/25 text-amber-100';
  }
  return 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100';
}

function formatSealYi(sealYi: number): string {
  if (sealYi >= 1) return `${sealYi.toFixed(2)}亿`;
  return `${Math.round(sealYi * 10000)}万`;
}

export default function LadderTraceCard({
  sentimentPool,
  compact = false,
  cacheResetSeq = 0,
  onSelectStock,
  onTradeStock,
  onTraceUpdated,
}: LadderTraceCardProps) {
  const onTraceUpdatedRef = useRef(onTraceUpdated);
  useEffect(() => {
    onTraceUpdatedRef.current = onTraceUpdated;
  }, [onTraceUpdated]);
  const [traceData, setTraceData] = useState<LadderTracePayload | null>(null);
  const [requestedDate, setRequestedDate] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [selectedIndustry, setSelectedIndustry] = useState<string>('');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const svgWrapRef = useRef<HTMLDivElement | null>(null);
  const [svgSize, setSvgSize] = useState({ w: 560, h: 240 });

  useEffect(() => {
    const el = svgWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 80) {
        const nw = Math.round(rect.width);
        const nh = Math.round(rect.height);
        setSvgSize((p) =>
          Math.abs(p.w - nw) <= 2 && Math.abs(p.h - nh) <= 2
            ? p
            : { w: nw, h: nh }
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [traceData]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const qs = requestedDate
          ? `?date=${encodeURIComponent(requestedDate)}`
          : '';
        const res = await fetch(`/api/trace/ladder${qs}`, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
        if (res.ok && !cancelled) {
          const json = (await res.json()) as LadderTracePayload;
          setTraceData(json);
          setSelectedIndustry('');
          const latestPt = json.history?.[json.history.length - 1];
          onTraceUpdatedRef.current?.({
            cyclePhase: json.cyclePhase,
            sealRatePct: latestPt?.sealRatePct ?? null,
            limitDownCount: latestPt?.limitDownCount ?? null,
            promotionRatePct: latestPt?.promotionRatePct ?? null,
          });
        }
      } catch {
        // Keep last valid snapshot on transient blip
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [requestedDate, cacheResetSeq]);

  const history = useMemo(() => traceData?.history ?? [], [traceData]);
  const latestDate = traceData?.latestDate ?? '';
  const activeDate = traceData?.selectedDate ?? latestDate;
  const isReplay = Boolean(
    requestedDate && latestDate && requestedDate !== latestDate
  );

  const activeLadder: LimitUpStockItem[] = useMemo(() => {
    if (traceData && traceData.ladder.length > 0) {
      return traceData.ladder;
    }
    return sentimentPool?.ladder ?? [];
  }, [traceData, sentimentPool]);

  const sectorBreakdown = useMemo(() => {
    if (traceData?.sectorBreakdown && traceData.sectorBreakdown.length > 0) {
      return traceData.sectorBreakdown;
    }
    return [];
  }, [traceData]);

  const filteredLadder = useMemo(() => {
    let list = activeLadder;
    if (selectedIndustry) {
      list = list.filter((s) => s.industry === selectedIndustry);
    }
    if (tierFilter === '4plus') return list.filter((s) => s.streak >= 4);
    if (tierFilter === '3') return list.filter((s) => s.streak === 3);
    if (tierFilter === '2') return list.filter((s) => s.streak === 2);
    if (tierFilter === '1') return list.filter((s) => s.streak === 1);
    return list;
  }, [activeLadder, tierFilter, selectedIndustry]);

  const groupedTiers = useMemo(() => {
    return TIER_GROUPS.map((g) => ({
      ...g,
      items: filteredLadder.filter((s) => g.match(s.streak)),
    })).filter((g) => g.items.length > 0);
  }, [filteredLadder]);

  const tierCounts = useMemo(() => {
    let p4 = 0;
    let b3 = 0;
    let b2 = 0;
    let b1 = 0;
    for (const s of activeLadder) {
      if (s.streak >= 4) p4++;
      else if (s.streak === 3) b3++;
      else if (s.streak === 2) b2++;
      else b1++;
    }
    return { p4, b3, b2, b1 };
  }, [activeLadder]);

  const summary = useMemo<LadderHistoryPoint | null>(() => {
    if (traceData?.selectedSummary) return traceData.selectedSummary;
    if (history.length > 0) return history[history.length - 1];
    return null;
  }, [traceData, history]);

  const displayLimitUp =
    summary?.limitUpCount ?? sentimentPool?.limitUpCount ?? 0;
  const displayLimitDown =
    summary?.limitDownCount ?? sentimentPool?.limitDownCount ?? 0;
  const displaySealRate =
    summary?.sealRatePct ?? sentimentPool?.sealRatePct ?? 0;
  const displayMaxStreak =
    summary?.maxStreak ?? sentimentPool?.maxStreak ?? 0;

  const inspectedPt =
    hoverIdx !== null
      ? history[hoverIdx]
      : summary ?? history[history.length - 1] ?? null;

  // SVG chart dimensions
  const W = Math.max(400, svgSize.w);
  const H = Math.max(200, svgSize.h);
  const pL = 44;
  const pR = 46;
  const pT = 22;
  const pB = 26;
  const pW = W - pL - pR;
  const pH = H - pT - pB;

  const maxSt = Math.max(...history.map((h) => h.maxStreak), 5);
  const maxZt = Math.max(...history.map((h) => h.limitUpCount), 40);
  const activeBarW = Math.max(
    6,
    Math.min(20, (pW / Math.max(1, history.length)) * 0.45)
  );
  const edgePad = Math.max(14, Math.ceil(activeBarW * 0.8));
  const innerW = Math.max(1, pW - edgePad * 2);
  const xPt = (i: number) => pL + edgePad + (i / Math.max(1, history.length - 1)) * innerW;
  const yStreak = (v: number) => pT + pH - (v / maxSt) * pH;
  const yPromo = (pct: number) => pT + pH - (pct / 100) * pH;
  const dateStep = Math.max(2, Math.ceil(history.length / 5));

  return (
    <section
      id={compact ? undefined : 'sec-sentiment'}
      className={
        compact
          ? 'flex h-full min-h-0 flex-col overflow-hidden'
          : 'hud-frame scroll-mt-16 rounded-2xl border p-3'
      }
    >
      {/* Header */}
      <div
        className={`flex shrink-0 flex-wrap items-center justify-between gap-2 ${
          compact ? 'pb-2' : 'items-start gap-3'
        }`}
      >
        {!compact && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Flame className="h-4 w-4 text-rose-400" />
              <h2 className="text-turbopack text-[15px] font-bold">
                连板天梯与 {history.length || 14} 日情绪周期溯源
              </h2>
              {traceData?.cyclePhase && (
                <span
                  className={`rounded-md border px-2 py-0.5 text-xs font-bold ${cycleBadgeClass(
                    traceData.cyclePhase
                  )}`}
                >
                  {traceData.cyclePhase}
                </span>
              )}
              {isReplay && (
                <button
                  type="button"
                  onClick={() => setRequestedDate('')}
                  className="inline-flex items-center gap-1 rounded-md border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-0.5 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-500/35"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>返回最新 ({latestDate.slice(5)})</span>
                </button>
              )}
            </div>
            <p className="text-xs text-slate-200">
              {traceData?.cycleSummary ??
                '正在加载涨停池高度、次日晋级率与情绪周期轨迹...'}
            </p>
          </div>
        )}

        {/* Summary KPI Strip */}
        <div
          className={`flex flex-wrap items-center gap-1.5 text-xs tabular-nums ${
            compact ? 'w-full justify-between' : 'gap-2'
          }`}
        >
          {compact && (
            <div className="flex items-center gap-1.5">
              {traceData?.cyclePhase && (
                <span
                  className={`rounded border px-1.5 py-0.5 text-xs font-bold ${cycleBadgeClass(
                    traceData.cyclePhase
                  )}`}
                >
                  {traceData.cyclePhase}
                </span>
              )}
              {isReplay && (
                <button
                  type="button"
                  onClick={() => setRequestedDate('')}
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-cyan-400/50 bg-cyan-500/20 px-1.5 py-0.5 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-500/35"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>最新</span>
                </button>
              )}
            </div>
          )}
          <div className={compact ? 'flex flex-wrap items-center gap-1.5' : 'grid grid-cols-2 gap-1.5 sm:grid-cols-4'}>
            <div
              className={`rounded-lg border border-white/[0.08] bg-[#101520] ${
                compact ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5'
              }`}
            >
              <span className="block text-xs text-slate-400">
                {compact ? '板' : '涨跌停家数'}
              </span>
              <span className="font-mono text-xs font-bold">
                <strong className="text-red-400">{displayLimitUp}</strong>
                <span className="mx-0.5 text-slate-500">/</span>
                <strong className="text-emerald-400">{displayLimitDown}</strong>
              </span>
            </div>
            <div
              className={`rounded-lg border border-amber-500/20 bg-[#101520] ${
                compact ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5'
              }`}
            >
              <span className="block text-xs text-slate-400">
                {compact ? '封' : '涨停封板率'}
              </span>
              <strong className="font-mono text-xs font-bold text-amber-300">
                {displaySealRate}%
              </strong>
            </div>
            <div
              className={`rounded-lg border border-rose-500/20 bg-[#101520] ${
                compact ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5'
              }`}
            >
              <span className="block text-xs text-slate-400">
                {compact ? '高' : '最高连板'}
              </span>
              <strong className="font-mono text-xs font-bold text-rose-300">
                {displayMaxStreak > 0 ? `${displayMaxStreak}板` : '--'}
              </strong>
            </div>
            <div
              className={`rounded-lg border border-cyan-500/20 bg-[#101520] ${
                compact ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5'
              }`}
            >
              <span className="block text-xs text-slate-400">
                {compact ? '晋' : '次日晋级率'}
              </span>
              <strong className="font-mono text-xs font-bold text-cyan-200">
                {summary?.promotionRatePct !== null &&
                summary?.promotionRatePct !== undefined
                  ? `${summary.promotionRatePct}%`
                  : '--'}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* Scrollable Body in Compact Mode */}
      <div
        className={
          compact
            ? 'min-h-0 flex-1 space-y-2 overflow-y-auto pr-1'
            : 'mt-2 space-y-2'
        }
      >
      {/* Mainline Sector Concentration Strip (locked horizontal strip, never jumps height across dates) */}
      <div className="flex h-8 shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/75 bg-[#131822] px-2.5 text-xs">
        <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-slate-200">
          <Layers className="h-3.5 w-3.5 text-cyan-300" />
          涨停题材梯队分布：
        </span>
        {sectorBreakdown.length === 0 ? (
          <span className="text-slate-400">正在同步当日涨停主线题材分布...</span>
        ) : (
          <>
            {selectedIndustry && (
              <button
                type="button"
                onClick={() => setSelectedIndustry('')}
                className="shrink-0 rounded border border-slate-500 bg-slate-800 px-2 py-0.5 font-semibold text-white hover:bg-slate-700"
              >
                全部板块
              </button>
            )}
            {sectorBreakdown.map((sec) => {
              const active = selectedIndustry === sec.industry;
              return (
                <button
                  key={sec.industry}
                  type="button"
                  onClick={() =>
                    setSelectedIndustry(active ? '' : sec.industry)
                  }
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 transition ${
                    active
                      ? 'border-rose-400 bg-rose-500/25 text-white'
                      : 'border-slate-700 bg-[#0b0f17] text-slate-200 hover:border-cyan-400/60'
                  }`}
                >
                  <span className="font-semibold">{sec.industry}</span>
                  <span className="font-mono text-cyan-200">
                    {sec.count}家
                    {sec.multiCount > 0 ? `(${sec.multiCount}连)` : ''}
                  </span>
                  <span className="font-mono text-rose-300">
                    高{sec.maxStreak}板
                  </span>
                </button>
              );
            })}
          </>
        )}
      </div>

      {/* Body Split: Left Tiered Ladder (7 cols) + Right Cycle History Replay Chart (5 cols) */}
      <div
        className={`grid grid-cols-1 items-stretch gap-2.5 ${
          compact ? '' : 'xl:grid-cols-12'
        }`}
      >
        {/* LEFT: Tiered Ladder List */}
        <div
          className={`bd-inset flex min-w-0 flex-col rounded-xl border p-2.5 ${
            compact ? 'max-h-[290px]' : 'xl:col-span-7 xl:h-[390px]'
          }`}
        >
          <div className="mb-2 flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
            <div className="inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border border-slate-700 bg-[#0b0f17] p-0.5">
              {(
                [
                  { id: 'all', label: `全部 (${activeLadder.length})` },
                  { id: '4plus', label: `4板+ (${tierCounts.p4})` },
                  { id: '3', label: `3板 (${tierCounts.b3})` },
                  { id: '2', label: `2板 (${tierCounts.b2})` },
                  { id: '1', label: `首板 (${tierCounts.b1})` },
                ] as { id: TierFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setTierFilter(f.id)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 font-semibold transition ${
                    tierFilter === f.id
                      ? 'bg-rose-500/25 text-rose-100 ring-1 ring-rose-400/50'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <span className="shrink-0 whitespace-nowrap font-mono text-xs font-semibold text-slate-300">
              交易日 {activeDate}
            </span>
          </div>

          <div className="h-[360px] space-y-3 overflow-y-auto pr-1 text-[13px] xl:h-auto xl:min-h-0 xl:flex-1">
            {loading && activeLadder.length === 0 ? (
              <div className="flex h-full items-center justify-center gap-2 text-slate-300">
                <Activity className="h-4 w-4 animate-spin text-rose-400" />
                <span>正在加载连板天梯实盘数据...</span>
              </div>
            ) : groupedTiers.length > 0 ? (
              groupedTiers.map((group) => (
                <div key={group.key} className="space-y-1.5">
                  <div className="sticky top-0 z-10 flex items-center justify-between rounded-md border border-slate-700/70 bg-[#0b0f17]/95 px-2.5 py-1 text-xs backdrop-blur">
                    <span className="font-bold text-slate-100">
                      {group.title}
                    </span>
                    <span className="font-mono font-semibold text-slate-300">
                      {group.items.length} 只
                    </span>
                  </div>
                  <div
                    className={`grid gap-1.5 ${
                      compact
                        ? 'grid-cols-2'
                        : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                    }`}
                  >
                    {group.items.map((row) => (
                      <div
                        key={`${activeDate}-${row.tsCode}`}
                        onClick={() => onSelectStock(row.tsCode)}
                        className="group flex cursor-pointer flex-col justify-between gap-1 rounded-lg border border-white/[0.08] bg-[#101520] p-2 tabular-nums transition hover:border-rose-400/55 hover:bg-[#141b29]"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex min-w-0 flex-1 items-center gap-1 text-left">
                            <span
                              className={`shrink-0 rounded border px-1 py-0.5 font-mono text-xs font-bold leading-none ${group.pillClass}`}
                            >
                              {row.streak >= 2 ? `${row.streak}板` : '首板'}
                            </span>
                            <span className="truncate text-[13px] font-bold text-white group-hover:text-cyan-200">
                              {row.name}
                            </span>
                          </div>

                          <span
                            className={`shrink-0 rounded px-1 py-0.5 font-mono text-xs font-bold leading-none ${
                              row.changePct >= 0
                                ? 'bg-red-500/15 text-red-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {formatArrowPct(row.changePct, 1)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-1 text-xs text-slate-300">
                          <span className="truncate rounded bg-cyan-500/15 px-1.5 py-0.5 font-medium text-cyan-200">
                            {row.industry}
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-mono">
                            封{' '}
                            <strong className="text-white">
                              {formatSealYi(row.sealYi)}
                            </strong>
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-1 border-t border-white/[0.06] pt-1 text-xs text-slate-400">
                          <span className="truncate font-mono">
                            首{row.firstTime}
                            {row.stats ? ` · ${row.stats}` : ''}
                            {row.zbCount > 0 ? ` · 炸${row.zbCount}` : ''}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {onTradeStock && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onTradeStock(row.tsCode);
                                }}
                                title="去交易台下单"
                                className="inline-flex items-center gap-0.5 rounded border border-sky-400/40 bg-sky-500/15 px-1 py-0.5 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/30"
                              >
                                <Zap className="h-2.5 w-2.5" />
                              </button>
                            )}
                            <span className="font-mono text-slate-300">
                              {row.code}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-300">
                当前筛选层级下暂无涨停标的
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: Multi-Day Sentiment & Promotion History Chart + Date Replay */}
        <div
          className={`bd-inset flex min-w-0 flex-col rounded-xl border p-2.5 ${
            compact ? 'h-[260px]' : 'xl:col-span-5 xl:h-[390px]'
          }`}
        >
          <div className="mb-1.5 flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
            <div className="flex shrink-0 items-center gap-1.5 text-sm font-bold text-white">
              <History className="h-4 w-4 shrink-0 text-cyan-300" />
              <span>连板高度与晋级率溯源</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-xs font-semibold">
              <span className="text-rose-300">— 最高连板</span>
              <span className="text-cyan-200">-- 晋级率%</span>
              <span className="text-slate-200">▮ 涨停数</span>
            </div>
          </div>

          {/* Clickable Date Strip */}
          <div className="mb-1.5 flex h-7 shrink-0 flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap">
            {history.length > 0 ? (
              history.map((h) => {
                const selected = h.date === activeDate;
                return (
                  <button
                    key={h.date}
                    type="button"
                    onClick={() =>
                      setRequestedDate(h.date === latestDate ? '' : h.date)
                    }
                    className={`shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-xs font-medium transition ${
                      selected
                        ? 'border-rose-400 bg-rose-500/25 text-white'
                        : 'border-slate-700 bg-[#0b0f17] text-slate-200 hover:border-slate-500'
                    }`}
                  >
                    {h.date.slice(5)} · {h.maxStreak}板
                  </button>
                );
              })
            ) : (
              <span className="text-xs text-slate-400">正在加载近14日交易日期序列...</span>
            )}
          </div>

          {/* Hover / Selected Snapshot Callout */}
          <div className="mb-1.5 flex h-7 shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-slate-700/80 bg-[#0b0f17] px-2.5 text-xs tabular-nums">
            {inspectedPt ? (
              <>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono font-bold text-white">
                    {inspectedPt.date}
                  </span>
                  <span className="rounded bg-rose-500/25 px-1.5 py-0.5 font-mono font-bold text-rose-100">
                    {inspectedPt.maxStreak}板 · {inspectedPt.topLeaderName}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 font-mono font-semibold">
                  <span className="text-red-300">
                    涨停{inspectedPt.limitUpCount}
                  </span>
                  <span className="text-amber-300">
                    封率{inspectedPt.sealRatePct}%
                  </span>
                  <span className="text-cyan-200">
                    晋级
                    {inspectedPt.promotionRatePct !== null
                      ? `${inspectedPt.promotionRatePct}%`
                      : '--'}
                  </span>
                </div>
              </>
            ) : (
              <span className="text-slate-400">正在同步连板情绪节点数据...</span>
            )}
          </div>

          {/* Adaptive Multi-Series SVG */}
          <div ref={svgWrapRef} className="min-h-[160px] w-full flex-1">
            {history.length > 1 ? (
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="h-full w-full cursor-pointer overflow-visible select-none"
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) =>
                  setHoverIdx(
                    getSvgIndexFromClientX(
                      e.currentTarget,
                      e.clientX,
                      W,
                      pL + edgePad,
                      innerW,
                      history.length
                    )
                  )
                }
                onClick={(e) => {
                  const idx = getSvgIndexFromClientX(
                    e.currentTarget,
                    e.clientX,
                    W,
                    pL + edgePad,
                    innerW,
                    history.length
                  );
                  const pt = history[idx];
                  if (pt) {
                    setRequestedDate(pt.date === latestDate ? '' : pt.date);
                  }
                }}
              >
                {/* Left Y-axis: Streak */}
                <text
                  x={pL - 6}
                  y={pT + 7}
                  textAnchor="end"
                  fill="#fda4af"
                  fontSize="12"
                  className="font-mono"
                >
                  {maxSt}板
                </text>
                <text
                  x={pL - 6}
                  y={pT + pH}
                  textAnchor="end"
                  fill="#cbd5e1"
                  fontSize="12"
                  className="font-mono"
                >
                  0板
                </text>

                {/* Right Y-axis: Promotion % */}
                <text
                  x={W - pR + 6}
                  y={pT + 7}
                  textAnchor="start"
                  fill="#67e8f9"
                  fontSize="12"
                  className="font-mono"
                >
                  100%
                </text>
                <text
                  x={W - pR + 6}
                  y={pT + pH}
                  textAnchor="start"
                  fill="#cbd5e1"
                  fontSize="12"
                  className="font-mono"
                >
                  0%
                </text>

                {/* Horizontal 50% grid */}
                <line
                  x1={pL}
                  y1={yPromo(50)}
                  x2={W - pR}
                  y2={yPromo(50)}
                  stroke="#334155"
                  strokeDasharray="3 4"
                />

                {/* Daily Limit-Up Count Bars */}
                {history.map((h, i) => {
                  const bx = xPt(i);
                  const bh = Math.max(4, (h.limitUpCount / maxZt) * (pH * 0.48));
                  const isSel = h.date === activeDate;
                  const showDateLabel =
                    i === 0 ||
                    i === history.length - 1 ||
                    (i % dateStep === 0 &&
                      i >= Math.ceil(dateStep * 0.6) &&
                      history.length - 1 - i >= Math.ceil(dateStep * 0.6));
                  return (
                    <g key={h.date}>
                      <rect
                        x={bx - activeBarW / 2}
                        y={pT + pH - bh}
                        width={activeBarW}
                        height={bh}
                        rx={2}
                        fill={isSel ? '#f43f5e' : '#ef4444'}
                        opacity={isSel || hoverIdx === i ? 0.78 : 0.38}
                      />
                      {showDateLabel && (
                        <text
                          x={bx}
                          y={H - 5}
                          textAnchor="middle"
                          fill={isSel ? '#fecdd3' : '#cbd5e1'}
                          fontSize="12"
                          className="font-mono"
                        >
                          {h.date.slice(5)}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Promotion Rate Dashed Cyan Curve */}
                <path
                  d={history
                    .map((h, i) =>
                      h.promotionRatePct !== null
                        ? `${i === 0 || history[i - 1]?.promotionRatePct === null ? 'M' : 'L'} ${xPt(i).toFixed(1)} ${yPromo(h.promotionRatePct).toFixed(1)}`
                        : ''
                    )
                    .filter(Boolean)
                    .join(' ')}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={2}
                  strokeDasharray="5 3"
                />

                {/* Max Streak Rose Curve */}
                <path
                  d={history
                    .map(
                      (h, i) =>
                        `${i === 0 ? 'M' : 'L'} ${xPt(i).toFixed(1)} ${yStreak(h.maxStreak).toFixed(1)}`
                    )
                    .join(' ')}
                  fill="none"
                  stroke="#fb7185"
                  strokeWidth={2.5}
                />

                {/* Streak Dots */}
                {history.map((h, i) => {
                  const cx = xPt(i);
                  const cy = yStreak(h.maxStreak);
                  const isSel = h.date === activeDate;
                  return (
                    <g key={`dot-${h.date}`}>
                      {i === history.length - 1 && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={6}
                          fill="none"
                          stroke="#fb7185"
                          strokeWidth={1.6}
                          className="animate-tip-ping"
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isSel ? 4.8 : 3.2}
                        fill={isSel ? '#fecdd3' : '#fb7185'}
                        stroke="#0d1424"
                        strokeWidth={1.4}
                      />
                      {(isSel || i === history.length - 1) && (
                        <text
                          x={cx}
                          y={Math.max(11, cy - 10)}
                          textAnchor="middle"
                          fill="#ffe4e6"
                          fontSize="12"
                          fontWeight="700"
                          className="font-mono"
                        >
                          {h.maxStreak}板
                        </text>
                      )}
                    </g>
                  );
                })}

                {hoverIdx !== null && history[hoverIdx] && (
                  <line
                    x1={xPt(hoverIdx)}
                    y1={pT}
                    x2={xPt(hoverIdx)}
                    y2={pT + pH}
                    stroke="#f8fafc"
                    strokeDasharray="3 3"
                    opacity={0.75}
                  />
                )}
              </svg>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-300">
                正在构建连板高度与晋级率溯源曲线...
              </div>
            )}
          </div>

          <div className="mt-2 text-xs text-slate-300">
            点击上方日期或折线图任意交易日，回放当日题材梯队分布与连板高标，复盘资金高低切换轨迹。
          </div>
        </div>
      </div>
      </div>
    </section>
  );
}
