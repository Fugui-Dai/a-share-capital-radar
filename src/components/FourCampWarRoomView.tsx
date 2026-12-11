'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Lock,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Unlock,
  Zap,
} from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import type { StealthSleeperItem } from '@/app/api/market/stealth/route';
import type { MarketUnlocksPayload } from '@/app/api/market/unlocks/route';
import type { CautionEvaluation } from '@/lib/caution-signal';
import {
  buildWarRoomPromptText,
  evaluateFourCampWarRoom,
  type ActionBucketId,
  type MarketUnlockAlertItem,
  type WarRoomSessionPhase,
  type WarRoomTone,
} from '@/lib/four-camp-warroom';
import { formatArrowPct } from '@/lib/market-utils';
import type { PaperAccountSummary } from '@/lib/paper-types';
import type {
  EtfRealtimeItem,
  HoldingsSummary,
  MarketFlowPayload,
  ResonanceScore,
} from '@/lib/types';
import { ShimmerBlock } from './TelemetryLoader';
import EarningsCatalystPanel from './EarningsCatalystPanel';

interface FourCampWarRoomViewProps {
  marketFlow: MarketFlowPayload | null;
  marketNews?: MarketNewsPayload | null;
  stealthItems?: StealthSleeperItem[];
  etfItems: EtfRealtimeItem[];
  etfShares: EtfSharesPayload | null;
  resonanceScore?: ResonanceScore;
  holdings?: HoldingsSummary | null;
  caution?: CautionEvaluation | null;
  paperSummary?: PaperAccountSummary | null;
  onSelectStock?: (tsCode: string) => void;
  onTradeStock?: (tsCode: string) => void;
}

function toneBadgeCls(tone: WarRoomTone): string {
  switch (tone) {
    case 'red':
      return 'border-red-400/40 bg-red-500/18 text-red-200';
    case 'emerald':
      return 'border-emerald-400/40 bg-emerald-500/18 text-emerald-200';
    case 'amber':
      return 'border-amber-400/40 bg-amber-500/18 text-amber-200';
    case 'sky':
      return 'border-sky-400/40 bg-sky-500/18 text-sky-200';
    case 'purple':
      return 'border-purple-400/40 bg-purple-500/18 text-purple-200';
    default:
      return 'border-white/[0.12] bg-white/[0.06] text-slate-200';
  }
}

function toneTextCls(tone: WarRoomTone): string {
  switch (tone) {
    case 'red':
      return 'text-red-300';
    case 'emerald':
      return 'text-emerald-300';
    case 'amber':
      return 'text-amber-300';
    case 'sky':
      return 'text-sky-300';
    case 'purple':
      return 'text-purple-300';
    default:
      return 'text-slate-200';
  }
}

/**
 * Greedy shortest-column Two-Column Masonry distributor.
 * Keeps two independent vertical columns with consistent gap and automatically places
 * each item into whichever column is currently shorter, eliminating uniform-row whitespace.
 */
function distributeTwoColumnMasonry<T>(
  items: readonly T[],
  estimateHeight: (item: T) => number
): [T[], T[]] {
  const left: T[] = [];
  const right: T[] = [];
  let leftH = 0;
  let rightH = 0;
  for (const item of items) {
    const h = Math.max(40, estimateHeight(item));
    if (leftH <= rightH) {
      left.push(item);
      leftH += h;
    } else {
      right.push(item);
      rightH += h;
    }
  }
  return [left, right];
}

export default function FourCampWarRoomView({
  marketFlow,
  marketNews = null,
  stealthItems = [],
  etfItems,
  etfShares,
  resonanceScore,
  holdings = null,
  caution = null,
  paperSummary = null,
  onSelectStock,
  onTradeStock,
}: FourCampWarRoomViewProps) {
  const [sessionPhase, setSessionPhase] = useState<WarRoomSessionPhase>('INTRADAY');
  const [warRoomMode, setWarRoomMode] = useState<'warroom' | 'earnings'>('warroom');
  const [activeBucket, setActiveBucket] = useState<'ALL' | ActionBucketId>('ALL');
  const [unlocks, setUnlocks] = useState<MarketUnlockAlertItem[]>([]);
  const [unlocksLoading, setUnlocksLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  // Detect Beijing session phase safely on client after hydration (Next.js 16 compliant)
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const bj = new Date(Date.now() + 8 * 3600_000);
      const day = bj.getUTCDay();
      const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
      if (day === 0 || day === 6 || mins >= 15 * 60) {
        setSessionPhase('POST_CLOSE');
      } else if (mins < 9 * 60 + 15) {
        setSessionPhase('PRE_OPEN');
      } else {
        setSessionPhase('INTRADAY');
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  // Fetch live A-share restricted-share lock-up expiry schedule
  useEffect(() => {
    let cancelled = false;
    fetch('/api/market/unlocks', { signal: AbortSignal.timeout(8_000), cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<MarketUnlocksPayload>) : null))
      .then((json) => {
        if (!cancelled && json?.items) {
          setUnlocks(json.items);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setUnlocksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const report = useMemo(
    () =>
      evaluateFourCampWarRoom({
        sessionPhase,
        marketFlow,
        marketNews,
        stealthItems,
        etfItems,
        etfShares,
        resonanceScore,
        holdings,
        caution,
        paperSummary,
        unlockAlerts: unlocks,
      }),
    [
      sessionPhase,
      marketFlow,
      marketNews,
      stealthItems,
      etfItems,
      etfShares,
      resonanceScore,
      holdings,
      caution,
      paperSummary,
      unlocks,
    ]
  );

  const handleCopyPrompt = async () => {
    const text = buildWarRoomPromptText(report);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback ignored if clipboard permission denied
    }
  };

  const visibleBuckets =
    activeBucket === 'ALL'
      ? report.buckets
      : report.buckets.filter((b) => b.id === activeBucket);

  const [campLeftCol, campRightCol] = useMemo(
    () =>
      distributeTwoColumnMasonry(
        report.camps,
        (c) =>
          150 +
          Math.ceil(c.summary.length / 26) * 20 +
          c.buyingFocus.length * 16 +
          c.sellingFocus.length * 16
      ),
    [report.camps]
  );

  const [bucketLeftCol, bucketRightCol] = useMemo(
    () =>
      distributeTwoColumnMasonry(
        visibleBuckets,
        (b) => 96 + (b.items.length === 0 ? 52 : b.items.length * 64)
      ),
    [visibleBuckets]
  );

  const highlightTsCodes = useMemo(() => {
    const codes: string[] = [];
    for (const pos of paperSummary?.positions ?? []) {
      if (pos.tsCode) codes.push(pos.tsCode);
    }
    return codes;
  }, [paperSummary]);

  return (
    <div className="v6-data-reveal space-y-4">
      {/* Top Sub-View Switcher: Four-Camp War Room vs Earnings & Catalyst Radar */}
      <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0b0f17] px-3 py-2">
        <div className="inline-flex shrink-0 flex-nowrap rounded-lg border border-white/[0.08] bg-[#080b12] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setWarRoomMode('warroom')}
            className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 font-bold transition ${
              warRoomMode === 'warroom'
                ? 'bg-sky-500/25 text-white ring-1 ring-sky-400/40'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            四阵营意图与复盘
          </button>
          <button
            type="button"
            onClick={() => setWarRoomMode('earnings')}
            className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3.5 font-bold transition ${
              warRoomMode === 'earnings'
                ? 'bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/40'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            业绩报告 & 利好/利空雷达
          </button>
        </div>
        <span className="hidden shrink-0 whitespace-nowrap text-[13px] text-slate-400 md:inline">
          实时联动东财正式财报 · 业绩预告 · 重大利好/利空公告 · AI 事前排雷
        </span>
      </div>

      {warRoomMode === 'earnings' ? (
        <EarningsCatalystPanel
          highlightTsCodes={highlightTsCodes}
          onSelectStock={(tsCode) => onSelectStock?.(tsCode)}
        />
      ) : (
      <>
      {/* 1. Fiduciary Strategy Directive + Copy Live Prompt Bar */}
      <div className="bd-inset rounded-xl border border-white/[0.1] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-md border px-2.5 py-0.5 text-sm font-black tracking-wide ${toneBadgeCls(
                report.capitalPlan.actionTone
              )}`}
            >
              策略指令：{report.capitalPlan.primaryActionLabel}
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                report.capitalPlan.canOpenNewPosition
                  ? 'bg-sky-500/18 text-sky-200 ring-1 ring-sky-400/35'
                  : 'bg-emerald-500/18 text-emerald-200 ring-1 ring-emerald-400/35'
              }`}
            >
              {report.capitalPlan.canOpenNewPosition ? '可按纪律分批开仓' : '暂停开新仓·护本金'}
            </span>
            <span className="rounded-md bg-white/[0.07] px-2 py-0.5 font-mono text-xs font-bold text-amber-200">
              目标仓位 {report.positionRangeText}
            </span>
            <span className="rounded-md border border-white/[0.09] bg-white/[0.04] px-2 py-0.5 text-[13px] font-semibold text-slate-300">
              {report.playbook.phaseLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyPrompt()}
            className="inline-flex h-8 min-w-[164px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-sky-400/45 bg-sky-500/18 px-3 text-xs font-bold text-sky-100 transition hover:bg-sky-500/30"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span>已复制实盘提示词</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 shrink-0" />
                <span>一键复制实盘提示词</span>
              </>
            )}
          </button>
        </div>

        <h3 className="mt-2.5 text-sm font-black text-white">{report.playbook.headline}</h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-300">
          {report.playbook.todayAttribution}
        </p>

        {/* Fiduciary Money-First Discipline Box */}
        <div className="mt-2.5 grid grid-cols-1 gap-2 rounded-lg border border-amber-400/25 bg-amber-500/[0.06] p-2.5 text-xs md:grid-cols-12">
          <div className="space-y-1 md:col-span-8">
            <div className="font-bold text-amber-200">自有资金本金纪律（视同真金白银）</div>
            <p className="leading-relaxed text-slate-200">{report.capitalPlan.fiduciaryOath}</p>
            <p className="text-[13px] text-amber-200/85">
              强制停手条件：{report.capitalPlan.vetoCondition}
            </p>
          </div>
          <div className="flex flex-col justify-center gap-1.5 border-t border-amber-400/20 pt-2 font-mono text-[13px] tabular-nums md:col-span-4 md:border-t-0 md:border-l md:pl-3 md:pt-0">
            <div className="flex items-center justify-between">
              <span className="font-sans text-slate-400">总仓位红线</span>
              <span className="font-bold text-white">≤ {report.capitalPlan.maxTotalPositionPct}%</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-slate-400">单笔建议上限</span>
              <span className="font-bold text-sky-200">
                {report.capitalPlan.maxSingleOrderRmb !== null
                  ? report.capitalPlan.maxSingleOrderRmb > 0
                    ? `¥${report.capitalPlan.maxSingleOrderRmb.toLocaleString('zh-CN')}`
                    : '¥0（禁开新仓）'
                  : '--'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-slate-400">单日最大止损</span>
              <span className="font-bold text-emerald-300">
                {report.capitalPlan.maxDailyLossRmb !== null
                  ? `-¥${report.capitalPlan.maxDailyLossRmb.toLocaleString('zh-CN')}`
                  : '--'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Four-Camp Intent Matrix (Two-Column Masonry) */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
            <Sparkles className="h-3.5 w-3.5 text-sky-400" />
            <span>四大阵营真实意图拆解（国家队 / 主力 / 机构游资 / 散户情绪）</span>
          </span>
        </div>
        <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
          {[campLeftCol, campRightCol].map((col, colIdx) => (
            <div key={`camp-col-${colIdx}`} className="flex min-w-0 flex-col gap-3">
              {col.map((camp, cardIdx) => (
                <div
                  key={camp.id}
                  style={{ '--stagger': Math.min(colIdx + cardIdx * 2, 5) } as React.CSSProperties}
                  className="v6-stagger-item flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-[#0b101a] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-white">{camp.name}</div>
                      <div className="text-[13px] text-slate-400">{camp.roleTag}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[13px] font-bold ${toneBadgeCls(
                        camp.tone
                      )}`}
                    >
                      {camp.stanceLabel}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-white/[0.03] px-2 py-1.5 font-mono text-[13px] tabular-nums">
                    {camp.metrics.map((m) => (
                      <div key={m.label}>
                        <div className="font-sans text-xs text-slate-400">{m.label}</div>
                        <div className={`font-bold ${toneTextCls(m.tone)}`}>{m.value}</div>
                      </div>
                    ))}
                  </div>

                  <p className="text-xs leading-relaxed text-slate-300">{camp.summary}</p>

                  <div className="space-y-1 border-t border-white/[0.06] pt-1.5 text-[13px]">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-semibold text-red-300">买入/主攻：</span>
                      {camp.buyingFocus.map((tag, i) => (
                        <span
                          key={i}
                          className="rounded bg-red-500/12 px-1.5 py-0.5 text-red-200"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                    {camp.sellingFocus.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="font-semibold text-emerald-300">撤离/警惕：</span>
                        {camp.sellingFocus.map((tag, i) => (
                          <span
                            key={i}
                            className="rounded bg-emerald-500/12 px-1.5 py-0.5 text-emerald-200"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* 3. Five-Bucket Actionable Stock Lists */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
            <TrendingUp className="h-3.5 w-3.5 text-amber-300" />
            <span>五档实盘作战清单（100% 实盘数据初筛 · 点击直达诊股/交易）</span>
          </span>
          <div className="flex flex-wrap gap-1 text-[13px]">
            {(
              [
                { id: 'ALL', label: '全部' },
                { id: 'BOTTOM_FISH', label: '抄底' },
                { id: 'LOW_SUCK', label: '低吸' },
                { id: 'HOLD_TREND', label: '持股' },
                { id: 'TAKE_PROFIT', label: '减仓' },
                { id: 'DANGER_AVOID', label: '高危排雷' },
              ] as const
            ).map((tab) => {
              const count =
                tab.id === 'ALL'
                  ? report.buckets.reduce((s, b) => s + b.items.length, 0)
                  : report.buckets.find((b) => b.id === tab.id)?.items.length ?? 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveBucket(tab.id)}
                  className={`cursor-pointer rounded-md px-2 py-1 font-semibold transition ${
                    activeBucket === tab.id
                      ? 'bg-sky-500/25 text-white ring-1 ring-sky-400/50'
                      : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]'
                  }`}
                >
                  {tab.label} ({count})
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
          {[bucketLeftCol, bucketRightCol].map((col, colIdx) => (
            <div key={`bucket-col-${colIdx}`} className="flex min-w-0 flex-col gap-3">
              {col.map((bucket) => (
                <div
                  key={bucket.id}
                  className="rounded-xl border border-white/[0.08] bg-[#0b101a] p-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/[0.07] pb-1.5">
                    <div>
                      <div className={`text-xs font-bold ${toneTextCls(bucket.tone)}`}>
                        {bucket.title}
                      </div>
                      <div className="text-[13px] text-slate-400">{bucket.subtitle}</div>
                    </div>
                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[13px] text-slate-300">
                      {bucket.items.length}只
                    </span>
                  </div>

                  {bucket.items.length === 0 ? (
                    <div className="py-4 text-center text-[13px] text-slate-400">
                      {bucket.emptyHint}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {bucket.items.map((st) => (
                        <div
                          key={`${bucket.id}-${st.tsCode}`}
                          onClick={() => onSelectStock?.(st.tsCode)}
                          className="flex cursor-pointer flex-col gap-1 rounded-lg border border-white/[0.06] bg-[#101624] px-2.5 py-2 transition hover:border-sky-400/45"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-white">
                                {st.name}
                              </span>
                              <span className="font-mono text-[13px] text-slate-400">
                                {st.tsCode}
                              </span>
                              <span className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-xs text-slate-300">
                                {st.boardTag}
                              </span>
                              <span
                                className={`rounded border px-1.5 py-0.5 text-xs font-bold ${toneBadgeCls(
                                  bucket.tone
                                )}`}
                              >
                                {st.tag}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5 font-mono text-[13px] tabular-nums">
                              {st.price > 0 && (
                                <span className="text-slate-200">{st.price.toFixed(2)}</span>
                              )}
                              {st.price > 0 && (
                                <span
                                  className={
                                    st.changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                                  }
                                >
                                  {formatArrowPct(st.changePct, 2)}
                                </span>
                              )}
                              {onTradeStock && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onTradeStock(st.tsCode);
                                  }}
                                  className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded border border-sky-400/35 bg-sky-500/15 px-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/30"
                                >
                                  <Zap className="h-2.5 w-2.5" />
                                  <span>交易</span>
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[13px] text-slate-300">
                            <span className="truncate">{st.reason}</span>
                            <span className="shrink-0 font-mono text-slate-400">
                              {st.metricText}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* 4. Restricted-Share Lock-up Expiry Alert + Current Holdings T+1 Sellable Diagnosis */}
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {/* Market Lock-up Expiry List */}
        <div className="rounded-xl border border-amber-400/25 bg-[#0b101a] p-3">
          <div className="mb-2 flex items-center justify-between border-b border-white/[0.07] pb-1.5">
            <span className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
              <Unlock className="h-3.5 w-3.5 text-amber-300" />
              <span>限售股锁定到期 / 近期解禁可售排雷榜</span>
            </span>
            <span className="font-mono text-[13px] text-slate-400">±21日大额解禁</span>
          </div>

          {unlocksLoading ? (
            <div className="space-y-1.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <ShimmerBlock key={i} className="h-9 w-full rounded-lg" delayMs={i * 60} />
              ))}
            </div>
          ) : unlocks.length === 0 ? (
            <div className="py-5 text-center text-xs text-slate-400">
              暂未获取到近期大额限售股解禁数据
            </div>
          ) : (
            <div className="max-h-[220px] space-y-1.5 overflow-y-auto pr-0.5">
              {unlocks.slice(0, 10).map((u) => (
                <div
                  key={`${u.tsCode}-${u.unlockDate}`}
                  onClick={() => onSelectStock?.(u.tsCode)}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#101624] px-2.5 py-1.5 text-[13px] transition hover:border-amber-400/45"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-white">{u.name}</span>
                      <span className="font-mono text-slate-400">{u.tsCode}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-bold ${
                          u.status === 'EXPIRED_RECENT'
                            ? 'bg-red-500/20 text-red-200'
                            : 'bg-amber-500/20 text-amber-200'
                        }`}
                      >
                        {u.status === 'EXPIRED_RECENT'
                          ? '已锁定到期可售'
                          : `${u.daysFromToday}天后解禁`}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-slate-400">
                      {u.unlockDate} · {u.shareType}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="font-bold text-amber-200">
                      {u.unlockMarketCapYi.toFixed(1)}亿
                    </div>
                    {u.ratioOfFloatPct !== null && (
                      <div className="text-xs text-slate-400">
                        占流通 {u.ratioOfFloatPct.toFixed(1)}%
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* User Holdings T+1 Sellable & Action Verdict */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0b101a] p-3">
          <div className="mb-2 flex items-center justify-between border-b border-white/[0.07] pb-1.5">
            <span className="flex items-center gap-1.5 text-xs font-bold text-sky-200">
              <Lock className="h-3.5 w-3.5 text-sky-400" />
              <span>当前 A 股持仓逐只诊断 & T+1 可售状态</span>
            </span>
            <span className="font-mono text-[13px] text-slate-400">
              {report.portfolioActions.length}只持仓
            </span>
          </div>

          {report.portfolioActions.length === 0 ? (
            <div className="py-5 text-center text-xs text-slate-400">
              当前模拟盘暂无 A 股持仓，可参考上方抄底/低吸清单逢低布局。
            </div>
          ) : (
            <div className="max-h-[220px] space-y-1.5 overflow-y-auto pr-0.5">
              {report.portfolioActions.map((pos) => (
                <div
                  key={pos.tsCode}
                  onClick={() => onSelectStock?.(pos.tsCode)}
                  className="cursor-pointer rounded-lg border border-white/[0.06] bg-[#101624] px-2.5 py-2 text-[13px] transition hover:border-sky-400/45"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-white">{pos.name}</span>
                      <span className="font-mono text-slate-400">{pos.boardTag}</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-xs font-bold ${toneBadgeCls(
                          pos.tone
                        )}`}
                      >
                        {pos.verdict}
                      </span>
                    </div>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        pos.pnlPct >= 0 ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {pos.pnlPct >= 0 ? '+' : ''}
                      {pos.pnlPct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-300">
                    <span>可售 {pos.sellableShares} 股</span>
                    {pos.lockedTodayShares > 0 && (
                      <span className="text-amber-300">
                        T+1锁定 {pos.lockedTodayShares} 股
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-slate-300">{pos.reason}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 5. Post-Close & Next-Day 3-Scenario Playbook + Iron Rules */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0b101a] p-3.5">
        <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-white">
          <ShieldAlert className="h-4 w-4 text-amber-300" />
          <span>次日竞价三情景作战剧本与交易铁律</span>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
          {report.playbook.scenarios.map((sc) => (
            <div
              key={sc.id}
              className="rounded-lg border border-white/[0.07] bg-[#101624] p-2.5 text-xs"
            >
              <div className={`font-bold ${toneTextCls(sc.tone)}`}>{sc.title}</div>
              <div className="mt-1 text-[13px] text-slate-400">触发：{sc.trigger}</div>
              <p className="mt-1.5 leading-relaxed text-slate-200">{sc.action}</p>
            </div>
          ))}
        </div>
        <div className="mt-2.5 space-y-1 border-t border-white/[0.07] pt-2 text-xs text-amber-200/90">
          {report.playbook.ironRules.map((rule, i) => (
            <div key={i} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{rule}</span>
            </div>
          ))}
        </div>
      </div>
      </>
      )}
    </div>
  );
}
