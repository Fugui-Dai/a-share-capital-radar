'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ExternalLink,
  FileSpreadsheet,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  EarningsCatalystDigest,
  EarningsForecastItem,
  EarningsReleaseItem,
  StockCatalystNotice,
} from '@/lib/earnings-catalyst';

interface EarningsCatalystPanelProps {
  /** Codes of current paper positions + watchlist to highlight holdings hits */
  highlightTsCodes?: string[];
  onSelectStock?: (tsCode: string, name: string) => void;
}

type PanelSubTab = 'earnings' | 'notices' | 'holdings';
type SentimentFilter = 'ALL' | 'BULL' | 'BEAR';

function normCode(c: string): string {
  return c.trim().toUpperCase().split('.')[0];
}

function fmtSignedPct(v: number | null): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '--';
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
}

function verdictBadgeClass(verdict: EarningsReleaseItem['verdict']): string {
  switch (verdict) {
    case 'BEAT_HIGH':
      return 'border-red-400/40 bg-red-500/20 text-red-200';
    case 'SOLID':
      return 'border-amber-400/35 bg-amber-500/15 text-amber-200';
    case 'LOSS_ALERT':
      return 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200';
    default:
      return 'border-white/[0.1] bg-white/[0.06] text-slate-300';
  }
}

export default function EarningsCatalystPanel({
  highlightTsCodes = [],
  onSelectStock,
}: EarningsCatalystPanelProps) {
  const [digest, setDigest] = useState<EarningsCatalystDigest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<PanelSubTab>('earnings');
  const [sentimentFilter, setSentimentFilter] = useState<SentimentFilter>('ALL');
  const [query, setQuery] = useState('');

  const highlightSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of highlightTsCodes) {
      if (c) s.add(normCode(c));
    }
    return s;
  }, [highlightTsCodes]);

  const fetchDigest = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/market/earnings-catalyst${force ? '?refresh=1' : ''}`,
        { cache: 'no-store' }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as EarningsCatalystDigest;
      setDigest(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载业绩与公告数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch('/api/market/earnings-catalyst', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as EarningsCatalystDigest;
        if (active) {
          setDigest(json);
          setLoading(false);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : '加载业绩与公告数据失败');
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const q = query.trim().toLowerCase();
  const matchQuery = useCallback(
    (tsCode: string, name: string, extra = '') => {
      if (!q) return true;
      return (
        tsCode.toLowerCase().includes(q) ||
        name.toLowerCase().includes(q) ||
        extra.toLowerCase().includes(q)
      );
    },
    [q]
  );

  const filteredReleases = useMemo(() => {
    const list = digest?.releases ?? [];
    return list.filter((r) => {
      if (!matchQuery(r.tsCode, r.name, r.summary)) return false;
      if (sentimentFilter === 'BULL') return r.verdict === 'BEAT_HIGH' || r.verdict === 'SOLID';
      if (sentimentFilter === 'BEAR') return r.verdict === 'LOSS_ALERT' || r.verdict === 'MISS_DROP';
      return true;
    });
  }, [digest, matchQuery, sentimentFilter]);

  const filteredForecasts = useMemo(() => {
    const list = digest?.forecasts ?? [];
    return list.filter((f) => {
      if (!matchQuery(f.tsCode, f.name, `${f.predictType} ${f.reason}`)) return false;
      if (sentimentFilter === 'BULL') return f.sentiment === 'BULL';
      if (sentimentFilter === 'BEAR') return f.sentiment === 'BEAR';
      return true;
    });
  }, [digest, matchQuery, sentimentFilter]);

  const filteredBullNotices = useMemo(() => {
    const list = digest?.bullishNotices ?? [];
    return list.filter((n) => matchQuery(n.tsCode, n.name, `${n.category} ${n.title}`));
  }, [digest, matchQuery]);

  const filteredBearNotices = useMemo(() => {
    const list = digest?.bearishNotices ?? [];
    return list.filter((n) => matchQuery(n.tsCode, n.name, `${n.category} ${n.title}`));
  }, [digest, matchQuery]);

  const holdingsHits = useMemo(() => {
    if (!digest || highlightSet.size === 0) {
      return {
        releases: [] as EarningsReleaseItem[],
        forecasts: [] as EarningsForecastItem[],
        notices: [] as StockCatalystNotice[],
      };
    }
    return {
      releases: digest.releases.filter((r) => highlightSet.has(normCode(r.tsCode))),
      forecasts: digest.forecasts.filter((f) => highlightSet.has(normCode(f.tsCode))),
      notices: digest.allNotices.filter(
        (n) => highlightSet.has(normCode(n.tsCode)) && n.sentiment !== 'NEUTRAL'
      ),
    };
  }, [digest, highlightSet]);

  const totalHoldingsHits =
    holdingsHits.releases.length + holdingsHits.forecasts.length + holdingsHits.notices.length;

  return (
    <div className="space-y-3 text-xs tabular-nums">
      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0b0f17] p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] text-slate-400">
            <span className="truncate">最新正式业绩报告</span>
            <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono">
            <span className="text-lg font-black text-white">
              {digest?.summaryStats.releaseCount ?? '--'}
            </span>
            <span className="whitespace-nowrap text-[11px] text-red-300">
              高增 {digest?.summaryStats.beatHighCount ?? 0}
            </span>
            <span className="whitespace-nowrap text-[11px] text-emerald-300">
              暴雷 {digest?.summaryStats.lossAlertCount ?? 0}
            </span>
          </div>
        </div>

        <div className="min-w-0 rounded-xl border border-red-400/20 bg-red-500/[0.06] p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] text-red-200/80">
            <span className="truncate">业绩预增 / 扭亏 (利好)</span>
            <TrendingUp className="h-3.5 w-3.5 shrink-0 text-red-400" />
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono">
            <span className="text-lg font-black text-red-300">
              {digest?.summaryStats.forecastBullCount ?? '--'}
            </span>
            <span className="whitespace-nowrap text-[11px] text-slate-300">
              利好公告 {digest?.summaryStats.bullNoticeCount ?? 0} 条
            </span>
          </div>
        </div>

        <div className="min-w-0 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.06] p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] text-emerald-200/80">
            <span className="truncate">业绩预亏 / 暴雷 (利空)</span>
            <TrendingDown className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono">
            <span className="text-lg font-black text-emerald-300">
              {digest?.summaryStats.forecastBearCount ?? '--'}
            </span>
            <span className="whitespace-nowrap text-[11px] text-slate-300">
              利空公告 {digest?.summaryStats.bearNoticeCount ?? 0} 条
            </span>
          </div>
        </div>

        <div className="min-w-0 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] text-amber-200/80">
            <span className="truncate">5日内待披露 & 持仓命中</span>
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono">
            <span className="text-lg font-black text-amber-200">
              {digest?.summaryStats.upcomingCount ?? '--'}
            </span>
            <span className="whitespace-nowrap text-[11px] text-slate-300">
              命中持仓/自选 {totalHoldingsHits} 条
            </span>
          </div>
        </div>
      </div>

      {/* Single-Line Non-Wrapping Toolbar */}
      <div className="flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-[#0b0f17] px-3 py-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto">
          <div className="inline-flex shrink-0 flex-nowrap rounded-lg border border-white/[0.08] bg-[#080b12] p-0.5">
            {(
              [
                { id: 'earnings', label: '最新业绩报告 & 预告' },
                { id: 'notices', label: '重大利好 vs 利空公告' },
                { id: 'holdings', label: `我的持仓/自选命中 (${totalHoldingsHits})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`h-7 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3 font-semibold transition ${
                  subTab === t.id
                    ? 'bg-sky-500/25 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {subTab === 'earnings' && (
            <div className="inline-flex shrink-0 flex-nowrap rounded-lg border border-white/[0.08] bg-[#080b12] p-0.5">
              {(
                [
                  { id: 'ALL', label: '全部' },
                  { id: 'BULL', label: '仅看利好' },
                  { id: 'BEAR', label: '仅看利空' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSentimentFilter(f.id)}
                  className={`h-7 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2.5 font-semibold transition ${
                    sentimentFilter === f.id
                      ? f.id === 'BULL'
                        ? 'bg-red-500/25 text-red-200'
                        : f.id === 'BEAR'
                          ? 'bg-emerald-500/25 text-emerald-200'
                          : 'bg-white/[0.12] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜代码/名称/关键词..."
              className="h-7 w-44 rounded-lg border border-white/[0.1] bg-[#080b12] pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchDigest(true)}
            className="inline-flex h-7 min-w-[78px] shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 font-semibold text-slate-200 transition hover:bg-white/[0.1] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${loading ? 'animate-spin text-sky-300' : ''}`} />
            <span>{loading ? '刷新中' : '刷新'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* SubTab 1: Official Releases + Forecasts & Upcoming Appointments */}
      {subTab === 'earnings' && (
        <div className="grid grid-cols-1 items-stretch gap-3 xl:h-[520px] xl:grid-cols-12">
          {/* Left 7 Cols: Official Financial Releases */}
          <div className="flex min-h-0 flex-col rounded-xl border border-white/[0.08] bg-[#0b0f17] p-3 xl:col-span-7">
            <div className="mb-2 flex shrink-0 items-center justify-between border-b border-white/[0.07] pb-2">
              <div className="flex items-center gap-1.5 font-bold text-white">
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-sky-400" />
                <span className="whitespace-nowrap">最新正式业绩报告 ({filteredReleases.length})</span>
              </div>
              <span className="whitespace-nowrap text-[11px] text-slate-400">
                点击标的直达深度 F10
              </span>
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              {loading && !digest ? (
                <div className="space-y-2 py-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="v6-skeleton h-9 rounded-lg" />
                  ))}
                </div>
              ) : filteredReleases.length === 0 ? (
                <div className="flex h-full items-center justify-center text-slate-400">
                  暂无符合条件的正式业绩报告
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-[#0b0f17] text-[11px] text-slate-400">
                    <tr className="border-b border-white/[0.08]">
                      <th className="whitespace-nowrap py-1.5 pr-2 font-medium">标的</th>
                      <th className="whitespace-nowrap py-1.5 px-2 text-right font-medium">归母净利</th>
                      <th className="whitespace-nowrap py-1.5 px-2 text-right font-medium">净利同比</th>
                      <th className="whitespace-nowrap py-1.5 px-2 text-right font-medium">营收同比</th>
                      <th className="whitespace-nowrap py-1.5 px-2 text-right font-medium">ROE</th>
                      <th className="whitespace-nowrap py-1.5 pl-2 text-right font-medium">评级 / 公告日</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredReleases.map((r) => {
                      const isHit = highlightSet.has(normCode(r.tsCode));
                      return (
                        <tr
                          key={`${r.tsCode}-${r.reportPeriod}`}
                          onClick={() => onSelectStock?.(r.tsCode, r.name)}
                          className={`cursor-pointer transition hover:bg-white/[0.04] ${
                            isHit ? 'bg-amber-500/[0.08]' : ''
                          }`}
                        >
                          <td className="whitespace-nowrap py-2 pr-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-white">{r.name}</span>
                              <span className="font-mono text-[10px] text-slate-400">{r.tsCode}</span>
                              {isHit && (
                                <span className="rounded bg-amber-500/25 px-1 text-[10px] font-bold text-amber-200">
                                  持仓/自选
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right font-mono text-slate-200">
                            {r.netProfitYi !== null ? `${r.netProfitYi.toFixed(2)}亿` : '--'}
                          </td>
                          <td
                            className={`whitespace-nowrap px-2 py-2 text-right font-mono font-bold ${
                              (r.netProfitYoyPct ?? 0) >= 0 ? 'text-red-300' : 'text-emerald-300'
                            }`}
                          >
                            {fmtSignedPct(r.netProfitYoyPct)}
                          </td>
                          <td
                            className={`whitespace-nowrap px-2 py-2 text-right font-mono ${
                              (r.revenueYoyPct ?? 0) >= 0 ? 'text-red-300/90' : 'text-emerald-300/90'
                            }`}
                          >
                            {fmtSignedPct(r.revenueYoyPct)}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right font-mono text-slate-300">
                            {r.roePct !== null ? `${r.roePct.toFixed(1)}%` : '--'}
                          </td>
                          <td className="whitespace-nowrap py-2 pl-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${verdictBadgeClass(
                                  r.verdict
                                )}`}
                              >
                                {r.verdictLabel}
                              </span>
                              <span className="font-mono text-[10px] text-slate-500">
                                {r.noticeDate.slice(5)}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Right 5 Cols: Earnings Forecasts + Upcoming 5d Calendar */}
          <div className="flex min-h-0 flex-col gap-3 xl:col-span-5">
            <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-white/[0.08] bg-[#0b0f17] p-3">
              <div className="mb-2 flex shrink-0 items-center justify-between border-b border-white/[0.07] pb-2">
                <div className="flex items-center gap-1.5 font-bold text-white">
                  <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
                  <span className="whitespace-nowrap">最新业绩预告 ({filteredForecasts.length})</span>
                </div>
                <span className="whitespace-nowrap text-[11px] text-slate-400">预增/扭亏 vs 预亏</span>
              </div>
              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
                {filteredForecasts.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-slate-400">
                    暂无符合条件的业绩预告
                  </div>
                ) : (
                  filteredForecasts.map((f) => {
                    const isBull = f.sentiment === 'BULL';
                    const isBear = f.sentiment === 'BEAR';
                    return (
                      <div
                        key={`${f.tsCode}-${f.predictType}-${f.noticeDate}`}
                        onClick={() => onSelectStock?.(f.tsCode, f.name)}
                        className="cursor-pointer rounded-lg border border-white/[0.06] bg-[#080c14] px-2.5 py-2 transition hover:border-sky-400/35"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-bold text-white">{f.name}</span>
                            <span className="shrink-0 font-mono text-[10px] text-slate-400">
                              {f.tsCode}
                            </span>
                            <span
                              className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                isBull
                                  ? 'bg-red-500/20 text-red-200'
                                  : isBear
                                    ? 'bg-emerald-500/20 text-emerald-200'
                                    : 'bg-white/[0.08] text-slate-300'
                              }`}
                            >
                              {f.predictType}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 whitespace-nowrap font-mono text-[11px] font-bold ${
                              isBull ? 'text-red-300' : isBear ? 'text-emerald-300' : 'text-slate-300'
                            }`}
                          >
                            {f.profitChangeMinPct !== null || f.profitChangeMaxPct !== null
                              ? `${fmtSignedPct(f.profitChangeMinPct)} ~ ${fmtSignedPct(
                                  f.profitChangeMaxPct
                                )}`
                              : f.noticeDate.slice(5)}
                          </span>
                        </div>
                        {f.reason && (
                          <p className="mt-1 line-clamp-1 text-[11px] text-slate-400">{f.reason}</p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex h-[150px] shrink-0 flex-col rounded-xl border border-amber-400/20 bg-[#0b0f17] p-3">
              <div className="mb-1.5 flex shrink-0 items-center justify-between">
                <div className="flex items-center gap-1.5 font-bold text-amber-200">
                  <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                  <span className="whitespace-nowrap">
                    未来 5 日即将披露财报 ({digest?.upcomingAppointments.length ?? 0})
                  </span>
                </div>
                <span className="whitespace-nowrap text-[10px] text-slate-400">
                  AI 前2日自动静默排雷
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {(digest?.upcomingAppointments.length ?? 0) === 0 ? (
                  <div className="flex h-full items-center justify-center text-[11px] text-slate-500">
                    未来 5 个自然日暂无预约披露财报
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {digest?.upcomingAppointments.slice(0, 24).map((u) => (
                      <button
                        key={`${u.tsCode}-${u.appointDate}`}
                        type="button"
                        onClick={() => onSelectStock?.(u.tsCode, u.name)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-100 hover:bg-amber-500/20"
                      >
                        <span className="font-semibold">{u.name}</span>
                        <span className="font-mono text-[10px] text-amber-300">
                          {u.appointDate.slice(5)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SubTab 2: Bullish vs Bearish Major Announcements */}
      {subTab === 'notices' && (
        <div className="grid grid-cols-1 items-stretch gap-3 xl:h-[520px] xl:grid-cols-2">
          {/* Left: Bullish Notices */}
          <div className="flex min-h-0 flex-col rounded-xl border border-red-400/25 bg-[#0b0f17] p-3">
            <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-white/[0.07] pb-2">
              <div className="flex min-w-0 items-center gap-1.5 font-bold text-red-200">
                <TrendingUp className="h-4 w-4 shrink-0 text-red-400" />
                <span className="whitespace-nowrap">重大利好公告墙 ({filteredBullNotices.length})</span>
              </div>
              <span className="hidden truncate text-[11px] text-slate-400 sm:inline">
                回购 / 增持 / 重大合同 / 并购 / 预增
              </span>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {filteredBullNotices.length === 0 ? (
                <div className="flex h-full items-center justify-center text-slate-400">
                  近期暂无命中关键词的重大利好公告
                </div>
              ) : (
                filteredBullNotices.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-lg border border-red-400/20 bg-red-500/[0.05] p-2.5 transition hover:border-red-400/45"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectStock?.(n.tsCode, n.name)}
                        className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left"
                      >
                        <span className="shrink-0 rounded bg-red-500/25 px-1.5 py-0.5 font-mono text-[10px] font-black text-red-200">
                          {n.severity}级
                        </span>
                        <span className="truncate font-bold text-white hover:text-sky-300">
                          {n.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                          {n.tsCode}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded border border-red-400/30 px-1.5 py-0.5 text-[10px] text-red-200">
                          {n.category}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[10px] text-slate-400">
                          {n.noticeDate.slice(5)}
                        </span>
                        {n.url && (
                          <a
                            href={n.url}
                            target="_blank"
                            rel="noreferrer"
                            title="查看原文公告"
                            className="text-slate-400 hover:text-sky-300"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-200">{n.title}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: Bearish / Toxic Notices */}
          <div className="flex min-h-0 flex-col rounded-xl border border-emerald-400/25 bg-[#0b0f17] p-3">
            <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-white/[0.07] pb-2">
              <div className="flex min-w-0 items-center gap-1.5 font-bold text-emerald-200">
                <ShieldAlert className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="whitespace-nowrap">重大利空 / 排雷公告墙 ({filteredBearNotices.length})</span>
              </div>
              <span className="hidden truncate text-[11px] text-slate-400 sm:inline">
                立案 / 减持 / 问询 / 首亏 / 退市 (S级AI拦截)
              </span>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {filteredBearNotices.length === 0 ? (
                <div className="flex h-full items-center justify-center text-slate-400">
                  近期暂无命中关键词的重大利空公告
                </div>
              ) : (
                filteredBearNotices.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-lg border border-emerald-400/20 bg-emerald-500/[0.05] p-2.5 transition hover:border-emerald-400/45"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectStock?.(n.tsCode, n.name)}
                        className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left"
                      >
                        <span className="shrink-0 rounded bg-emerald-500/25 px-1.5 py-0.5 font-mono text-[10px] font-black text-emerald-200">
                          {n.severity}级
                        </span>
                        <span className="truncate font-bold text-white hover:text-sky-300">
                          {n.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                          {n.tsCode}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded border border-emerald-400/30 px-1.5 py-0.5 text-[10px] text-emerald-200">
                          {n.category}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[10px] text-slate-400">
                          {n.noticeDate.slice(5)}
                        </span>
                        {n.url && (
                          <a
                            href={n.url}
                            target="_blank"
                            rel="noreferrer"
                            title="查看原文公告"
                            className="text-slate-400 hover:text-sky-300"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-200">{n.title}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* SubTab 3: Holdings & Watchlist Hits */}
      {subTab === 'holdings' && (
        <div className="rounded-xl border border-amber-400/25 bg-[#0b0f17] p-4">
          {totalHoldingsHits === 0 ? (
            <div className="py-10 text-center text-slate-400">
              当前持仓与自选池（共 {highlightSet.size} 只标的）在最新业绩报告与重大利好/利空公告中暂未命中异动。
            </div>
          ) : (
            <div className="space-y-3">
              {holdingsHits.releases.map((r) => (
                <div
                  key={`hr-${r.tsCode}`}
                  onClick={() => onSelectStock?.(r.tsCode, r.name)}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#080c14] px-3 py-2 hover:border-sky-400/40"
                >
                  <div className="flex items-center gap-2">
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${verdictBadgeClass(r.verdict)}`}>
                      正式财报 · {r.verdictLabel}
                    </span>
                    <span className="font-bold text-white">{r.name}</span>
                    <span className="font-mono text-[11px] text-slate-400">{r.tsCode}</span>
                  </div>
                  <span className="font-mono text-xs text-slate-200">{r.summary}</span>
                </div>
              ))}
              {holdingsHits.forecasts.map((f) => (
                <div
                  key={`hf-${f.tsCode}-${f.predictType}`}
                  onClick={() => onSelectStock?.(f.tsCode, f.name)}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#080c14] px-3 py-2 hover:border-sky-400/40"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        f.sentiment === 'BULL'
                          ? 'bg-red-500/20 text-red-200'
                          : 'bg-emerald-500/20 text-emerald-200'
                      }`}
                    >
                      业绩预告 · {f.predictType}
                    </span>
                    <span className="font-bold text-white">{f.name}</span>
                    <span className="font-mono text-[11px] text-slate-400">{f.tsCode}</span>
                  </div>
                  <span className="truncate text-xs text-slate-300">{f.reason || f.noticeDate}</span>
                </div>
              ))}
              {holdingsHits.notices.map((n) => (
                <div
                  key={`hn-${n.id}`}
                  onClick={() => onSelectStock?.(n.tsCode, n.name)}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#080c14] px-3 py-2 hover:border-sky-400/40"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        n.sentiment === 'BULL'
                          ? 'bg-red-500/20 text-red-200'
                          : 'bg-emerald-500/20 text-emerald-200'
                      }`}
                    >
                      {n.severity}级{n.sentiment === 'BULL' ? '利好' : '利空'} · {n.category}
                    </span>
                    <span className="shrink-0 font-bold text-white">{n.name}</span>
                    <span className="truncate text-xs text-slate-300">{n.title}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">
                    {n.noticeDate}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
