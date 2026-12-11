'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import TermTip from '@/components/TermTip';
import type {
  HorizonSummary,
  LongTrajectoryPayload,
  WeeklyTrajectoryPoint,
} from '@/app/api/market/long-trajectory/route';
import type {
  IntradayAnalysisSummary,
  IntradayBucketPoint,
  TrajectoryPayload,
} from '@/app/api/market/trajectory/route';
import { TRADING_HALF_HOUR_TICKS } from '@/lib/ashare-time';
import { formatArrowYiSmart, formatYiSmart } from '@/lib/market-utils';
import { getSvgIndexFromClientX } from '@/lib/popover-position';
import {
  DEFAULT_OVERLAY_INDEX_KEYS,
  OverlayIndexKey,
  OverlayIndexMeta,
  TRAJECTORY_OVERLAY_INDICES,
} from '@/lib/constants';
import type { AggregateDailyBar } from '@/lib/types';

export type TrajectoryMode =
  | 'intraday'
  | 'daily'
  | '6m'
  | '1y'
  | '3y'
  | '10y'
  | 'interval';

export type TrajectoryHorizon = Exclude<TrajectoryMode, 'interval'>;

function formatWanYi(yi: number): string {
  if (!Number.isFinite(yi) || yi <= 0) return '--';
  if (yi >= 10000) return `${(yi / 10000).toFixed(2)}万亿`;
  return `${Math.round(yi).toLocaleString('zh-CN')}亿`;
}

interface CapitalTrajectoryCardProps {
  data: TrajectoryPayload | null;
  longData?: LongTrajectoryPayload | null;
  todayMainNetYi?: number | null;
  horizon?: TrajectoryHorizon;
  onHorizonChange?: (mode: TrajectoryHorizon) => void;
  threshold?: number;
  aggregate20d?: AggregateDailyBar[];
  cacheResetSeq?: number;
}

const INDEX_PREF_KEY = 'ntm_traj_indices_v1';
const ETF_VOL_PREF_KEY = 'ntm_traj_etf_vol_v1';
const VALID_INDEX_KEYS = new Set<string>(
  TRAJECTORY_OVERLAY_INDICES.map((i) => i.key)
);

type IntervalPresetKey = '3m' | '6m' | '1y' | '2y' | '5y' | '10y';

interface IntervalSlicePoint {
  date: string;
  periodNetYi: number;
  cumIntervalYi: number;
  hs300RelPct: number;
  totalMvYi: number;
}

interface IntervalMetrics {
  startDate: string;
  endDate: string;
  periodsCount: number;
  unitLabel: '周' | '季';
  netFlowYi: number;
  netFlowPct: number;
  netSharesYi: number;
  hs300Pct: number;
  mainForceYi: number | null;
  endMvYi: number;
  inflowCount: number;
  outflowCount: number;
  maxBuyPt: IntervalSlicePoint | null;
  maxSellPt: IntervalSlicePoint | null;
  stanceLabel: string;
  series: IntervalSlicePoint[];
}

const INTERVAL_PRESETS: {
  key: IntervalPresetKey;
  label: string;
  granularity: 'weekly' | 'quarterly';
  backCount: number;
}[] = [
  { key: '3m', label: '3月', granularity: 'weekly', backCount: 14 },
  { key: '6m', label: '半年', granularity: 'weekly', backCount: 27 },
  { key: '1y', label: '1年', granularity: 'weekly', backCount: 53 },
  { key: '2y', label: '2年', granularity: 'weekly', backCount: 999 },
  { key: '5y', label: '5年(季)', granularity: 'quarterly', backCount: 21 },
  { key: '10y', label: '10年(季)', granularity: 'quarterly', backCount: 999 },
];

function calcIntervalMetrics(
  points: WeeklyTrajectoryPoint[],
  startIdx: number,
  endIdx: number,
  unitLabel: '周' | '季'
): IntervalMetrics | null {
  if (points.length < 2) return null;
  const s = Math.max(0, Math.min(startIdx, points.length - 2));
  const e = Math.max(s + 1, Math.min(endIdx, points.length - 1));
  const pStart = points[s];
  const pEnd = points[e];

  const slice = points.slice(s, e + 1);
  const baseCumNet = pStart.cumNetYi;
  const baseHs300 = pStart.hs300Close;

  const series: IntervalSlicePoint[] = slice.map((pt, idx) => ({
    date: pt.date,
    periodNetYi: idx === 0 ? 0 : pt.weeklyNetYi,
    cumIntervalYi: Number((pt.cumNetYi - baseCumNet).toFixed(2)),
    hs300RelPct:
      baseHs300 > 0 && pt.hs300Close > 0
        ? Number((((pt.hs300Close - baseHs300) / baseHs300) * 100).toFixed(2))
        : 0,
    totalMvYi: pt.totalMvYi,
  }));

  const netFlowYi = Number((pEnd.cumNetYi - pStart.cumNetYi).toFixed(1));
  const baseMv = pStart.totalMvYi > 0 ? pStart.totalMvYi : 1;
  const netFlowPct = Number(((netFlowYi / baseMv) * 100).toFixed(1));
  const netSharesYi = Number(
    (pEnd.totalSharesYi - pStart.totalSharesYi).toFixed(1)
  );
  const hs300Pct =
    baseHs300 > 0 && pEnd.hs300Close > 0
      ? Number((((pEnd.hs300Close - baseHs300) / baseHs300) * 100).toFixed(2))
      : 0;

  let mainForceYi: number | null = null;
  if (pStart.cumMainForceYi !== null && pEnd.cumMainForceYi !== null) {
    mainForceYi = Number(
      (pEnd.cumMainForceYi - pStart.cumMainForceYi).toFixed(1)
    );
  }

  const flowPeriods = series.slice(1);
  const inflowCount = flowPeriods.filter((x) => x.periodNetYi > 0).length;
  const outflowCount = flowPeriods.filter((x) => x.periodNetYi < 0).length;

  let maxBuyPt: IntervalSlicePoint | null = null;
  let maxSellPt: IntervalSlicePoint | null = null;
  for (const pt of flowPeriods) {
    if (!maxBuyPt || pt.periodNetYi > maxBuyPt.periodNetYi) maxBuyPt = pt;
    if (!maxSellPt || pt.periodNetYi < maxSellPt.periodNetYi) maxSellPt = pt;
  }

  let stanceLabel = '调仓均衡';
  if (netFlowYi >= 20 && hs300Pct < 0) stanceLabel = '逆势护盘抄底';
  else if (netFlowYi >= 20 && hs300Pct >= 0) stanceLabel = '顺势增持做多';
  else if (netFlowYi <= -20 && hs300Pct >= 0) stanceLabel = '逢高兑现减仓';
  else if (netFlowYi <= -20 && hs300Pct < 0) stanceLabel = '同向减仓离场';

  return {
    startDate: pStart.date,
    endDate: pEnd.date,
    periodsCount: flowPeriods.length,
    unitLabel,
    netFlowYi,
    netFlowPct,
    netSharesYi,
    hs300Pct,
    mainForceYi,
    endMvYi: pEnd.totalMvYi,
    inflowCount,
    outflowCount,
    maxBuyPt: maxBuyPt && maxBuyPt.periodNetYi > 0 ? maxBuyPt : null,
    maxSellPt: maxSellPt && maxSellPt.periodNetYi < 0 ? maxSellPt : null,
    stanceLabel,
    series,
  };
}

function buildOverlayScale(
  maps: (Partial<Record<OverlayIndexKey, number>> | undefined)[],
  metas: OverlayIndexMeta[],
  pT: number,
  pH: number
) {
  const vals: number[] = [0];
  for (const m of maps) {
    if (!m) continue;
    for (const meta of metas) {
      const v = m[meta.key];
      if (v !== undefined && Number.isFinite(v)) vals.push(v);
    }
  }
  const minRaw = Math.min(...vals);
  const maxRaw = Math.max(...vals);
  const pad = Math.max(0.35, (maxRaw - minRaw) * 0.14);
  const lo = minRaw - pad;
  const hi = maxRaw + pad;
  const span = hi - lo || 1;
  const yPct = (v: number) => pT + pH - ((v - lo) / span) * pH;
  return { lo, hi, yPct };
}

function buildOverlayPath<T>(
  list: T[],
  getMap: (item: T) => Partial<Record<OverlayIndexKey, number>> | undefined,
  key: OverlayIndexKey,
  xAt: (idx: number) => number,
  yPct: (val: number) => number
): { path: string; lastIdx: number; lastVal: number | null } {
  let d = '';
  let started = false;
  let lastIdx = -1;
  let lastVal: number | null = null;
  list.forEach((item, idx) => {
    const val = getMap(item)?.[key];
    if (val === undefined || !Number.isFinite(val)) return;
    d += `${started ? 'L' : 'M'} ${xAt(idx).toFixed(1)} ${yPct(val).toFixed(1)} `;
    started = true;
    lastIdx = idx;
    lastVal = val;
  });
  return { path: d.trim(), lastIdx, lastVal };
}

function findNearestProgressIdx(
  intraday: IntradayBucketPoint[],
  svgEl: SVGSVGElement,
  clientX: number,
  W: number,
  pL: number,
  pW: number
): number {
  const rect = svgEl.getBoundingClientRect();
  const relX = (clientX - rect.left) / Math.max(1, rect.width);
  const targetProg = Math.max(0, Math.min(1, (relX * W - pL) / pW));
  let bestIdx = 0;
  let bestDiff = 999;
  intraday.forEach((b, i) => {
    const d = Math.abs(b.progress - targetProg);
    if (d < bestDiff) {
      bestDiff = d;
      bestIdx = i;
    }
  });
  return bestIdx;
}

interface EtfVolPeriodStat {
  turnoverYi: number;
  volumeYiShares: number;
  core300Yi: number;
  midSmallYi: number;
  growthYi: number;
  ratio: number;
}

interface AlignedEtfOverlay {
  stats: (EtfVolPeriodStat | null)[];
  avgTurnoverYi: number;
  surgeThresholdYi: number;
  maxTurnoverYi: number;
  surgeCount: number;
  latestStat: EtfVolPeriodStat | null;
}

function getIsoWeekKey(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(
    ((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7
  );
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getQuarterEndKey(dateStr: string): string {
  const y = dateStr.slice(0, 4);
  const m = Number(dateStr.slice(5, 7));
  if (m <= 3) return `${y}-03-31`;
  if (m <= 6) return `${y}-06-30`;
  if (m <= 9) return `${y}-09-30`;
  return `${y}-12-31`;
}

function buildAlignedEtfOverlay(
  targetDates: string[],
  bars: AggregateDailyBar[],
  keyFn: (d: string) => string,
  threshold: number
): AlignedEtfOverlay {
  const bucketMap = new Map<
    string,
    {
      turnoverYi: number;
      volumeYiShares: number;
      core300Yi: number;
      midSmallYi: number;
      growthYi: number;
    }
  >();

  for (const b of bars) {
    const k = keyFn(b.date);
    const cur = bucketMap.get(k) ?? {
      turnoverYi: 0,
      volumeYiShares: 0,
      core300Yi: 0,
      midSmallYi: 0,
      growthYi: 0,
    };
    cur.turnoverYi += b.totalTurnoverYi;
    cur.volumeYiShares += b.totalVolumeYiShares;
    cur.core300Yi += b.core300Yi;
    cur.midSmallYi += b.mid500Yi + b.small1000Yi;
    cur.growthYi += b.growthYi;
    bucketMap.set(k, cur);
  }

  const rawMatched = targetDates.map((d) => bucketMap.get(keyFn(d)) ?? null);
  const valid = rawMatched.filter((x): x is NonNullable<typeof x> => x !== null && x.turnoverYi > 0);
  if (valid.length === 0) {
    return {
      stats: targetDates.map(() => null),
      avgTurnoverYi: 0,
      surgeThresholdYi: 0,
      maxTurnoverYi: 0,
      surgeCount: 0,
      latestStat: null,
    };
  }

  const hasShares = valid.some((v) => v.volumeYiShares > 0);
  const avgTurnoverYi =
    valid.reduce((s, v) => s + v.turnoverYi, 0) / valid.length;
  const avgMetric =
    (hasShares
      ? valid.reduce((s, v) => s + v.volumeYiShares, 0)
      : valid.reduce((s, v) => s + v.turnoverYi, 0)) / valid.length;

  let surgeCount = 0;
  let maxTurnoverYi = avgTurnoverYi * threshold;
  let latestStat: EtfVolPeriodStat | null = null;

  const stats: (EtfVolPeriodStat | null)[] = rawMatched.map((entry) => {
    if (!entry || entry.turnoverYi <= 0) return null;
    const metricVal = hasShares && entry.volumeYiShares > 0
      ? entry.volumeYiShares
      : entry.turnoverYi;
    const ratio = avgMetric > 0 ? metricVal / avgMetric : 1;
    if (ratio >= threshold) surgeCount += 1;
    if (entry.turnoverYi > maxTurnoverYi) maxTurnoverYi = entry.turnoverYi;
    const stat: EtfVolPeriodStat = {
      turnoverYi: entry.turnoverYi,
      volumeYiShares: entry.volumeYiShares,
      core300Yi: entry.core300Yi,
      midSmallYi: entry.midSmallYi,
      growthYi: entry.growthYi,
      ratio,
    };
    latestStat = stat;
    return stat;
  });

  return {
    stats,
    avgTurnoverYi,
    surgeThresholdYi: avgTurnoverYi * threshold,
    maxTurnoverYi,
    surgeCount,
    latestStat,
  };
}

function renderEtfTurnoverSvgOverlay(params: {
  overlay: AlignedEtfOverlay;
  xAt: (idx: number) => number;
  pL: number;
  pR: number;
  W: number;
  pT: number;
  pH: number;
  threshold: number;
  hoverIdx: number | null;
}) {
  const { overlay, xAt, pL, pR, W, pT, pH, threshold, hoverIdx } = params;
  const pts = overlay.stats
    .map((stat, idx) => (stat ? { stat, idx } : null))
    .filter((v): v is { stat: EtfVolPeriodStat; idx: number } => v !== null);
  if (pts.length < 2 || overlay.maxTurnoverYi <= 0) return null;

  // Sub-band in lower-middle canvas so it cleanly complements top net-flow lines
  const bandTop = pT + pH * 0.44;
  const bandBottom = pT + pH;
  const bandH = bandBottom - bandTop;
  const maxVal = overlay.maxTurnoverYi * 1.08;
  const yTurn = (v: number) =>
    bandBottom - Math.max(0, Math.min(1, v / maxVal)) * bandH;

  const linePath = pts
    .map(
      ({ stat, idx }, i) =>
        `${i === 0 ? 'M' : 'L'} ${xAt(idx).toFixed(1)} ${yTurn(
          stat.turnoverYi
        ).toFixed(1)}`
    )
    .join(' ');
  const firstX = xAt(pts[0].idx).toFixed(1);
  const lastX = xAt(pts[pts.length - 1].idx).toFixed(1);
  const areaPath = `${linePath} L ${lastX} ${bandBottom.toFixed(
    1
  )} L ${firstX} ${bandBottom.toFixed(1)} Z`;

  const yAvg = yTurn(overlay.avgTurnoverYi);
  const ySurge = yTurn(overlay.surgeThresholdYi);

  return (
    <g>
      <path d={areaPath} fill="#f59e0b" opacity={0.09} />
      <line
        x1={pL}
        y1={yAvg}
        x2={W - pR}
        y2={yAvg}
        stroke="#fbbf24"
        strokeDasharray="2 3"
        opacity={0.45}
      />
      <line
        x1={pL}
        y1={ySurge}
        x2={W - pR}
        y2={ySurge}
        stroke="#fb7185"
        strokeDasharray="3 3"
        opacity={0.55}
      />
      <text
        x={pL + 4}
        y={Math.max(bandTop + 8, ySurge - 3)}
        fill="#fda4af"
        fontSize="12"
        opacity={0.85}
        className="font-mono"
      >
        {threshold}x放量({formatYiSmart(overlay.surgeThresholdYi)})
      </text>
      <path
        d={linePath}
        fill="none"
        stroke="#f59e0b"
        strokeWidth={1.35}
        opacity={0.78}
      />
      {pts.map(({ stat, idx }) => {
        if (stat.ratio < threshold && hoverIdx !== idx) return null;
        const isSurge = stat.ratio >= threshold;
        return (
          <circle
            key={`etf-v-${idx}`}
            cx={xAt(idx)}
            cy={yTurn(stat.turnoverYi)}
            r={hoverIdx === idx ? 3.5 : 2.6}
            fill={isSurge ? '#fb7185' : '#fbbf24'}
            stroke="#fbbf24"
            strokeWidth={isSurge ? 1 : 0}
          />
        );
      })}
    </g>
  );
}

function buildIntradayAssessment(summary: IntradayAnalysisSummary | null | undefined) {
  if (!summary) return null;
  const main = summary.latestMainYi;
  const etf = summary.etfPulseYi ?? 0;

  let badge = '双线震荡拉锯';
  let badgeClass = 'border-amber-500/35 bg-amber-500/15 text-amber-200';
  let conclusion = '盘中宽基与两市主力分歧不大，整体呈窄幅拉锯结构。';

  if (main !== null) {
    if (main >= 30 && etf >= 5) {
      badge = '宽基×主力同步净流入';
      badgeClass = 'border-rose-500/40 bg-rose-500/15 text-rose-200';
      conclusion = `两市主力实盘净买 ${formatArrowYiSmart(main)}，核心宽基脉冲同步 ${formatArrowYiSmart(etf)}，资金呈合力做多特征。`;
    } else if (main <= -30 && etf >= 5) {
      badge = '主力净流出 × 宽基逆势托盘';
      badgeClass = 'border-amber-500/45 bg-amber-500/15 text-amber-200';
      conclusion = `两市主力净流出 ${formatArrowYiSmart(main)}，但核心宽基盘口保持正脉冲 ${formatArrowYiSmart(etf)}，大资金对权重大盘存在托底承接。`;
    } else if (main >= 30 && etf <= -5) {
      badge = '主力主动进攻 × 宽基温和兑现';
      badgeClass = 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200';
      conclusion = `两市主力净买 ${formatArrowYiSmart(main)}，成长/个股交投占优，核心大盘宽基脉冲 ${formatArrowYiSmart(etf)}。`;
    } else if (main <= -30 && etf <= -5) {
      badge = '宽基×主力双线同步净流出';
      badgeClass = 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200';
      conclusion = `两市主力净流 ${formatArrowYiSmart(main)}，核心宽基脉冲 ${formatArrowYiSmart(etf)}，日内承接偏弱需控仓观望。`;
    } else {
      conclusion = `两市主力实盘 ${formatArrowYiSmart(main)}，核心宽基盘口脉冲 ${formatArrowYiSmart(etf)}，沪深300日内 ${summary.hs300Pct >= 0 ? '↑' : '↓'}${Math.abs(summary.hs300Pct).toFixed(2)}%。`;
    }
  } else {
    conclusion = `核心宽基盘口脉冲 ${formatArrowYiSmart(etf)}（总成交 ${formatYiSmart(summary.totalEtfTurnoverYi)}），盘中暂无主力分时流返回。`;
  }

  return { badge, badgeClass, conclusion };
}

export default function CapitalTrajectoryCard({
  data,
  longData: longDataProp,
  todayMainNetYi,
  horizon,
  onHorizonChange,
  threshold = 1.5,
  aggregate20d = [],
  cacheResetSeq = 0,
}: CapitalTrajectoryCardProps) {
  const [internalMode, setInternalMode] = useState<TrajectoryMode>('intraday');
  const [subTab, setSubTab] = useState<'interval' | null>(null);

  const mode: TrajectoryMode = subTab ?? horizon ?? internalMode;

  const setMode = (next: TrajectoryMode) => {
    setHoverIdx(null);
    if (next === 'interval') {
      setSubTab(next);
      setInternalMode(next);
      return;
    }
    setSubTab(null);
    setInternalMode(next);
    onHorizonChange?.(next);
  };

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [internalLongData, setInternalLongData] =
    useState<LongTrajectoryPayload | null>(null);
  const [longLoading, setLongLoading] = useState(false);
  const [show510300, setShow510300] = useState(true);
  const [showEtfVolume, setShowEtfVolume] = useState(true);
  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const [chartSize, setChartSize] = useState<{ w: number; h: number }>({
    w: 960,
    h: 230,
  });

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 100) {
        const nw = Math.round(rect.width);
        const nh = Math.round(rect.height);
        setChartSize((prev) =>
          Math.abs(prev.w - nw) <= 2 && Math.abs(prev.h - nh) <= 2
            ? prev
            : { w: nw, h: nh }
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [aggExtraCache, setAggExtraCache] = useState<
    Partial<Record<'6m' | '1y' | '3y' | '10y', AggregateDailyBar[]>>
  >({});

  useEffect(() => {
    if (cacheResetSeq <= 0) return;
    const id = requestAnimationFrame(() => {
      setAggExtraCache({});
      setInternalLongData(null);
    });
    return () => cancelAnimationFrame(id);
  }, [cacheResetSeq]);
  const [selectedIndices, setSelectedIndices] = useState<OverlayIndexKey[]>(
    DEFAULT_OVERLAY_INDEX_KEYS
  );

  // Embedded Interval Calculator State
  const [granularity, setGranularity] = useState<'weekly' | 'quarterly'>(
    'weekly'
  );
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [activePreset, setActivePreset] = useState<IntervalPresetKey | ''>(
    '6m'
  );

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const raw = window.localStorage.getItem(INDEX_PREF_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const clean = parsed.filter(
              (k): k is OverlayIndexKey =>
                typeof k === 'string' && VALID_INDEX_KEYS.has(k)
            );
            setSelectedIndices(clean);
          }
        }
        const volRaw = window.localStorage.getItem(ETF_VOL_PREF_KEY);
        if (volRaw === '0') setShowEtfVolume(false);
      } catch {
        // ignore storage errors
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleEtfVolume = () => {
    setShowEtfVolume((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(ETF_VOL_PREF_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const updateSelectedIndices = (next: OverlayIndexKey[]) => {
    setSelectedIndices(next);
    try {
      window.localStorage.setItem(INDEX_PREF_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const toggleOverlayIndex = (key: OverlayIndexKey) => {
    const exists = selectedIndices.includes(key);
    updateSelectedIndices(
      exists
        ? selectedIndices.filter((k) => k !== key)
        : [...selectedIndices, key]
    );
  };

  const visibleMetas = useMemo(() => {
    const set = new Set(selectedIndices);
    return TRAJECTORY_OVERLAY_INDICES.filter((m) => set.has(m.key));
  }, [selectedIndices]);

  useEffect(() => {
    if (longDataProp !== undefined) return;
    let cancelled = false;
    const loadLong = async () => {
      setLongLoading(true);
      try {
        const res = await fetch('/api/market/long-trajectory', {
          signal: AbortSignal.timeout(8_000),
          cache: 'no-store',
        });
        if (res.ok && !cancelled) {
          const json: LongTrajectoryPayload = await res.json();
          setInternalLongData(json);
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLongLoading(false);
      }
    };
    loadLong();
    return () => {
      cancelled = true;
    };
  }, [longDataProp, cacheResetSeq]);

  useEffect(() => {
    if (
      mode !== '6m' &&
      mode !== '1y' &&
      mode !== '3y' &&
      mode !== '10y'
    ) {
      return;
    }
    if (aggExtraCache[mode]?.length) return;
    let cancelled = false;
    const loadAggRange = async () => {
      try {
        const res = await fetch(`/api/etf/aggregate?range=${mode}&onlyAgg=1`, {
          signal: AbortSignal.timeout(8_000),
          cache: 'no-store',
        });
        if (res.ok && !cancelled) {
          const json: { aggregate20d?: AggregateDailyBar[] } = await res.json();
          if (Array.isArray(json.aggregate20d) && json.aggregate20d.length > 0) {
            setAggExtraCache((prev) => ({
              ...prev,
              [mode]: json.aggregate20d!,
            }));
          }
        }
      } catch {
        // ignore network blip
      }
    };
    loadAggRange();
    return () => {
      cancelled = true;
    };
  }, [mode, aggExtraCache]);

  const longData = longDataProp ?? internalLongData;
  const daily = useMemo(() => data?.dailyTrajectory ?? [], [data]);
  const intraday = useMemo(() => data?.intradayTrajectory ?? [], [data]);
  const intradaySummary = data?.intradaySummary ?? null;

  // Embedded interval derived series
  const weeklyPoints = useMemo(
    () => longData?.horizons['2y']?.points ?? [],
    [longData]
  );
  const quarterlyPoints = useMemo(
    () => longData?.horizons['10y']?.points ?? [],
    [longData]
  );
  const intervalPoints =
    granularity === 'quarterly' && quarterlyPoints.length >= 2
      ? quarterlyPoints
      : weeklyPoints;
  const intervalUnit: '周' | '季' =
    granularity === 'quarterly' ? '季' : '周';

  const defaultStartIdx = Math.max(
    0,
    intervalPoints.length - (granularity === 'quarterly' ? 21 : 27)
  );
  const defaultEndIdx = Math.max(1, intervalPoints.length - 1);

  const startIdx = useMemo(() => {
    if (intervalPoints.length === 0) return 0;
    if (!customStartDate) return defaultStartIdx;
    const found = intervalPoints.findIndex((p) => p.date === customStartDate);
    return found >= 0 ? found : defaultStartIdx;
  }, [intervalPoints, customStartDate, defaultStartIdx]);

  const endIdx = useMemo(() => {
    if (intervalPoints.length === 0) return 0;
    if (!customEndDate) return defaultEndIdx;
    const found = intervalPoints.findIndex((p) => p.date === customEndDate);
    return found >= 0 ? found : defaultEndIdx;
  }, [intervalPoints, customEndDate, defaultEndIdx]);

  const intervalMetrics = useMemo(
    () => calcIntervalMetrics(intervalPoints, startIdx, endIdx, intervalUnit),
    [intervalPoints, startIdx, endIdx, intervalUnit]
  );

  const applyIntervalPreset = (p: (typeof INTERVAL_PRESETS)[number]) => {
    const targetPts =
      p.granularity === 'quarterly' && quarterlyPoints.length >= 2
        ? quarterlyPoints
        : weeklyPoints;
    if (targetPts.length < 2) return;
    const sIdx = Math.max(0, targetPts.length - p.backCount);
    const eIdx = targetPts.length - 1;
    setGranularity(p.granularity);
    setActivePreset(p.key);
    setCustomStartDate(targetPts[sIdx].date);
    setCustomEndDate(targetPts[eIdx].date);
    setHoverIdx(null);
  };

  // Dynamic SVG geometry sized to actual wrapper pixels so curves span 100% width with zero distortion
  const W = Math.max(480, chartSize.w);
  const H = Math.max(120, chartSize.h);
  const pL = 56;
  const pR = 58;
  const pT = 16;
  const pB = 24;
  const pW = W - pL - pR;
  const pH = H - pT - pB;

  // Daily 20D geometry (includes daily ETF real subscription bars)
  const mainCumVals = daily.map((d) => d.cumMainForceYi);
  const etfCumVals = daily
    .map((d) => d.cumEtfNetYi)
    .filter((v): v is number => v !== null);

  const minMain = mainCumVals.length ? Math.min(...mainCumVals, 0) : -500;
  const maxMain = mainCumVals.length ? Math.max(...mainCumVals, 0) : 500;
  const spanMain = maxMain - minMain || 1;
  const yMain = (v: number) => pT + pH - ((v - minMain) / spanMain) * pH;

  const minEtf = etfCumVals.length ? Math.min(...etfCumVals, 0) : -200;
  const maxEtf = etfCumVals.length ? Math.max(...etfCumVals, 0) : 200;
  const spanEtf = maxEtf - minEtf || 1;
  const yEtf = (v: number) => pT + pH - ((v - minEtf) / spanEtf) * pH;

  const maxAbsDailyEtfBar = Math.max(
    ...daily.map((d) => Math.abs(d.etfNetYi ?? 0)),
    15
  );
  const xDaily = (i: number) =>
    pL + (i / Math.max(1, daily.length - 1)) * pW;

  // Intraday geometry (National Team ETF pulse + Real Intraday Two-Market Main Force curve)
  const maxBarYi = Math.max(...intraday.map((b) => b.etfTurnoverYi), 1);
  const totalIntradayTurnoverYi = intraday.reduce(
    (s, b) => s + b.etfTurnoverYi,
    0
  );
  let peakBarIdx = -1;
  let peakBarVal = -1;
  intraday.forEach((b, i) => {
    if (b.etfTurnoverYi > peakBarVal) {
      peakBarVal = b.etfTurnoverYi;
      peakBarIdx = i;
    }
  });

  const signedVals = intraday.map((b) => b.cumEtfSignedYi);
  const minSig = signedVals.length ? Math.min(...signedVals, 0) : -10;
  const maxSig = signedVals.length ? Math.max(...signedVals, 0) : 10;
  const spanSig = maxSig - minSig || 1;
  const ySig = (v: number) => pT + pH - ((v - minSig) / spanSig) * pH;

  const intraMainVals = intraday
    .map((b) => b.cumMainForceYi)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const hasIntraMainCurve = intraMainVals.length >= 2;
  const minIntraMain = hasIntraMainCurve ? Math.min(...intraMainVals, 0) : -50;
  const maxIntraMain = hasIntraMainCurve ? Math.max(...intraMainVals, 0) : 50;
  const spanIntraMain = maxIntraMain - minIntraMain || 1;
  const yIntraMain = (v: number) =>
    pT + pH - ((v - minIntraMain) / spanIntraMain) * pH;

  const intraIdxScale = buildOverlayScale(
    intraday.map((b) =>
      show510300 && b.etf510300Pct !== undefined
        ? ({
            ...b.indexPct,
            __etf510300: b.etf510300Pct,
          } as Partial<Record<OverlayIndexKey, number>>)
        : b.indexPct
    ),
    show510300
      ? [
          ...visibleMetas,
          {
            key: '__etf510300' as OverlayIndexKey,
            label: '510300ETF',
            symbol: 'sh510300',
            color: '#e2e8f0',
            dash: '2 2',
            defaultOn: true,
          },
        ]
      : visibleMetas,
    pT,
    pH
  );

  const latestDaily = daily[daily.length - 1];
  const latestEtfCum = etfCumVals[etfCumVals.length - 1];
  const latestIntraday = intraday[intraday.length - 1];
  const todayDateStr =
    intradaySummary?.date ||
    latestDaily?.date ||
    (data?.updatedAt ? data.updatedAt.slice(0, 10) : '--');
  const displayTodayMainYi =
    intradaySummary?.latestMainYi ??
    (typeof todayMainNetYi === 'number' && todayMainNetYi !== 0
      ? todayMainNetYi
      : null);

  const isLongMode =
    mode === '6m' || mode === '1y' || mode === '3y' || mode === '10y';
  const activeHorizon: HorizonSummary | null =
    isLongMode && longData ? longData.horizons[mode] : null;
  const isQuarterlyMode = mode === '3y' || mode === '10y';

  const activeHorizonWaterlinePct = useMemo(() => {
    if (!activeHorizon || activeHorizon.points.length === 0) return null;
    const peakMv = Math.max(
      ...activeHorizon.points.map((p) => p.totalMvYi),
      0
    );
    if (peakMv <= 0 || activeHorizon.endMvYi <= 0) return null;
    return Math.min(100, Math.max(0, (activeHorizon.endMvYi / peakMv) * 100));
  }, [activeHorizon]);

  const dailyEtfOverlay = useMemo(
    () =>
      buildAlignedEtfOverlay(
        daily.map((d) => d.date),
        aggregate20d,
        (d) => d,
        threshold
      ),
    [daily, aggregate20d, threshold]
  );

  const activeAggLongBars = useMemo(() => {
    if (
      mode !== '6m' &&
      mode !== '1y' &&
      mode !== '3y' &&
      mode !== '10y'
    ) {
      return [] as AggregateDailyBar[];
    }
    return aggExtraCache[mode] ?? [];
  }, [mode, aggExtraCache]);

  const longEtfOverlay = useMemo(() => {
    const pts = activeHorizon?.points ?? [];
    if (pts.length === 0 || activeAggLongBars.length === 0) return null;
    return buildAlignedEtfOverlay(
      pts.map((p) => p.date),
      activeAggLongBars,
      isQuarterlyMode ? getQuarterEndKey : getIsoWeekKey,
      threshold
    );
  }, [activeHorizon, activeAggLongBars, isQuarterlyMode, threshold]);

  const avg5mTurnoverYi = useMemo(() => {
    if (aggregate20d.length === 0) return 0;
    const valid = aggregate20d.filter((b) => b.totalTurnoverYi > 0);
    if (valid.length === 0) return 0;
    const avgDaily =
      valid.reduce((s, b) => s + b.totalTurnoverYi, 0) / valid.length;
    return avgDaily / 48;
  }, [aggregate20d]);

  const intradayAssess = useMemo(
    () => buildIntradayAssessment(intradaySummary),
    [intradaySummary]
  );

  return (
    <section className="bd-card flex h-full flex-col justify-between overflow-hidden rounded-xl border p-4">
      <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-1.5">
        {/* Row 1: Unified Fixed Header + Horizon & Interval Tabs (strictly single-line, no wrap) */}
        <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap">
          <div className="flex min-w-0 shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap">
            <TrendingUp className="h-4 w-4 shrink-0 text-red-400" />
            <h2 className="text-turbopack shrink-0 whitespace-nowrap text-base font-bold">
              资金走势：国家队 vs 主力
            </h2>
            <TermTip
              term="汪汪队 vs 主力走势"
              desc="红线追踪汪汪队（国家队）通过大盘宽基ETF的资金流向；蓝线代表全市场主力大单净买卖趋势。"
              tip="分时页红线用宽基「5分钟涨跌脉冲」实时估测；20日及以上看上交所官方份额申赎。"
              size="sm"
            />
            <span className="hidden shrink-0 whitespace-nowrap rounded bg-slate-800/90 px-1.5 py-0.5 text-xs text-slate-300 sm:inline-flex">
              {mode === 'intraday'
                ? '今日分时'
                : mode === 'interval'
                ? '区间统计'
                : isQuarterlyMode
                ? '官方季报'
                : '盘后日更'}
            </span>
            <span className="hidden shrink-0 whitespace-nowrap rounded bg-slate-800/70 px-2 py-0.5 font-mono text-xs text-slate-300 2xl:inline-flex">
              {mode === 'daily'
                ? daily.length > 0
                  ? `${daily[0].date} ~ ${latestDaily?.date}`
                  : '近20日'
                : mode === 'intraday'
                ? `${todayDateStr} · 09:30→15:00`
                : mode === 'interval' && intervalMetrics
                ? `${intervalMetrics.startDate} ~ ${intervalMetrics.endDate}`
                : activeHorizon?.startDate
                ? `${activeHorizon.startDate} ~ ${activeHorizon.endDate}`
                : mode === '6m'
                ? '近6个月'
                : mode === '1y'
                ? '近1年'
                : mode === '3y'
                ? '近3年'
                : mode === '10y'
                ? '近10年'
                : '查区间'}
            </span>
          </div>

          <div className="bd-inset flex shrink-0 flex-nowrap items-center gap-0.5 whitespace-nowrap rounded-lg border p-1 text-xs">
            {(
              [
                { id: 'intraday', label: '分时' },
                { id: 'daily', label: daily.length >= 25 ? `${daily.length}日` : '20日' },
                { id: '6m', label: '6月' },
                { id: '1y', label: '1年' },
                { id: '3y', label: '3年' },
                { id: '10y', label: '10年' },
                { id: 'interval', label: '查区间' },
              ] as { id: TrajectoryMode; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 font-semibold transition ${
                  mode === tab.id
                    ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Fixed Single-Line Legend & KPI Pill Strip */}
        <div className="flex h-9 shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
          <div className="flex shrink-0 flex-nowrap items-center gap-3 whitespace-nowrap text-xs text-slate-300">
            <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
              <span className="h-2 w-2 shrink-0 rounded-full bg-red-400" />
              <span>{mode === 'intraday' ? '宽基脉冲估测' : '汪汪队(国家队)'}</span>
            </span>
            {(mode === 'intraday' || mode === 'daily' || mode === '6m') && (
              <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-400" />
                <span>全市场主力</span>
              </span>
            )}
            {mode !== 'interval' && showEtfVolume && (
              <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                <span className="h-2 w-2 shrink-0 rounded-xs bg-amber-400" />
                <span>ETF成交放量</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap text-xs tabular-nums">
            {mode === 'daily' && latestDaily && (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1">
                  <span className="text-xs text-slate-300">{`汪汪队${daily.length}日`}</span>
                  <strong
                    className={`font-mono text-[15px] font-black ${
                      (latestEtfCum ?? 0) >= 0 ? 'text-red-300' : 'text-emerald-300'
                    }`}
                  >
                    {latestEtfCum !== undefined
                      ? formatArrowYiSmart(latestEtfCum)
                      : '--'}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1">
                  <span className="text-xs text-slate-300">{`主力${daily.length}日`}</span>
                  <strong
                    className={`font-mono text-[15px] font-black ${
                      latestDaily.cumMainForceYi >= 0
                        ? 'text-red-300'
                        : 'text-emerald-300'
                    }`}
                  >
                    {formatArrowYiSmart(latestDaily.cumMainForceYi)}
                  </strong>
                </span>
              </>
            )}

            {mode === 'intraday' && (
              <>
                {intraday.length > 0 && (
                  <span className="bd-inset inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1">
                    <span className="text-xs text-slate-300">大盘ETF成交</span>
                    <strong className="font-mono text-[15px] font-black text-white">
                      {formatYiSmart(totalIntradayTurnoverYi)}
                    </strong>
                  </span>
                )}
                {latestIntraday && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1">
                    <span className="text-xs text-slate-300">ETF估测净流</span>
                    <strong
                      className={`font-mono text-[15px] font-black ${
                        latestIntraday.cumEtfSignedYi >= 0
                          ? 'text-red-300'
                          : 'text-emerald-300'
                      }`}
                    >
                      {formatArrowYiSmart(latestIntraday.cumEtfSignedYi)}
                    </strong>
                  </span>
                )}
                {displayTodayMainYi !== null && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1">
                    <span className="text-xs text-slate-300">今日主力</span>
                    <strong
                      className={`font-mono text-[15px] font-black ${
                        displayTodayMainYi >= 0 ? 'text-red-300' : 'text-emerald-300'
                      }`}
                    >
                      {formatArrowYiSmart(displayTodayMainYi)}
                    </strong>
                  </span>
                )}
              </>
            )}

            {activeHorizon && (
              <>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-semibold ${
                    activeHorizon.stance === '加仓周期'
                      ? 'bg-red-500/20 text-red-200 ring-1 ring-red-500/35'
                      : activeHorizon.stance === '减仓周期'
                      ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/35'
                      : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/35'
                  }`}
                >
                  <span className="text-xs">
                    {activeHorizon.stance === '加仓周期'
                      ? '增持周期'
                      : activeHorizon.stance}
                  </span>
                  <strong className="font-mono text-[13px] font-bold">
                    {formatArrowYiSmart(activeHorizon.totalNetFlowYi)}
                  </strong>
                </span>
                <span className="bd-inset inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1">
                  <span className="text-xs text-slate-300">
                    {isQuarterlyMode ? 'ETF存量' : '沪市ETF存量'}
                  </span>
                  <strong className="font-mono text-[13px] font-bold text-white">
                    {formatWanYi(activeHorizon.endMvYi)}
                  </strong>
                  {activeHorizonWaterlinePct !== null && (
                    <span
                      className={`rounded px-1 py-0.5 font-mono text-xs font-semibold ${
                        activeHorizonWaterlinePct >= 85
                          ? 'bg-rose-500/15 text-rose-300'
                          : activeHorizonWaterlinePct >= 65
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      水位{activeHorizonWaterlinePct.toFixed(0)}%
                    </span>
                  )}
                </span>
                {mode === '6m' && longData?.mainForceSummary && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1">
                    <span className="text-xs text-slate-300">两市主力</span>
                    <strong
                      className={`font-mono text-[13px] font-bold ${
                        longData.mainForceSummary.net6mYi >= 0
                          ? 'text-red-300'
                          : 'text-emerald-300'
                      }`}
                    >
                      {formatArrowYiSmart(longData.mainForceSummary.net6mYi)}
                    </strong>
                  </span>
                )}
              </>
            )}

            {mode === 'interval' && intervalMetrics && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-semibold ${
                  intervalMetrics.netFlowYi >= 0
                    ? 'bg-red-500/20 text-red-200 ring-1 ring-red-500/35'
                    : 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/35'
                }`}
              >
                <span className="text-xs">{intervalMetrics.stanceLabel}</span>
                <strong className="font-mono text-[13px] font-bold">
                  {formatArrowYiSmart(intervalMetrics.netFlowYi)}
                </strong>
              </span>
            )}
          </div>
        </div>

        {/* Row 3: Overlay Index Chips OR Custom Interval Picker (strictly locked 36px height, no wrap) */}
        {mode === 'interval' ? (
          <div className="bd-inset flex h-9 shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs">
            <div className="flex shrink-0 flex-nowrap items-center gap-1 whitespace-nowrap">
              {INTERVAL_PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => applyIntervalPreset(p)}
                  className={`shrink-0 whitespace-nowrap rounded px-2 py-0.5 font-semibold transition ${
                    activePreset === p.key
                      ? 'bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/50'
                      : 'text-slate-300 hover:bg-white/[0.1] hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap font-mono text-xs">
              <span className="text-slate-300">起</span>
              <select
                aria-label="起始日期"
                value={intervalPoints[startIdx]?.date ?? ''}
                onChange={(e) => {
                  setActivePreset('');
                  setCustomStartDate(e.target.value);
                  setHoverIdx(null);
                }}
                className="rounded border border-slate-700/80 bg-[#131822] px-2 py-0.5 text-slate-100 outline-none focus:border-amber-400/60"
              >
                {intervalPoints.slice(0, Math.max(1, endIdx)).map((pt) => (
                  <option key={pt.date} value={pt.date}>
                    {pt.date}
                  </option>
                ))}
              </select>
              <span className="text-slate-300">→</span>
              <span className="text-slate-300">止</span>
              <select
                aria-label="结束日期"
                value={intervalPoints[endIdx]?.date ?? ''}
                onChange={(e) => {
                  setActivePreset('');
                  setCustomEndDate(e.target.value);
                  setHoverIdx(null);
                }}
                className="rounded border border-slate-700/80 bg-[#131822] px-2 py-0.5 text-slate-100 outline-none focus:border-amber-400/60"
              >
                {intervalPoints.slice(startIdx + 1).map((pt) => (
                  <option key={pt.date} value={pt.date}>
                    {pt.date}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="flex h-9 shrink-0 flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
            <span className="shrink-0 whitespace-nowrap text-slate-300">叠加：</span>
            {TRAJECTORY_OVERLAY_INDICES.map((meta) => {
              const active = selectedIndices.includes(meta.key);
              return (
                <button
                  key={meta.key}
                  type="button"
                  onClick={() => toggleOverlayIndex(meta.key)}
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 transition ${
                    active
                      ? 'border-slate-600 bg-slate-800/90 text-slate-100'
                      : 'border-slate-700/80 bg-transparent text-slate-300 hover:border-slate-700 hover:text-slate-300'
                  }`}
                >
                  <span
                    className="h-0.5 w-2.5"
                    style={{
                      borderTop: `2px dashed ${active ? meta.color : '#64748b'}`,
                    }}
                  />
                  <span>{meta.label}</span>
                </button>
              );
            })}
            {mode === 'intraday' && (
              <button
                type="button"
                onClick={() => setShow510300((v) => !v)}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 transition ${
                  show510300
                    ? 'border-slate-500 bg-slate-800/90 text-white'
                    : 'border-slate-700/80 bg-transparent text-slate-300 hover:border-slate-700 hover:text-slate-300'
                }`}
              >
                <span
                  className="h-0.5 w-2.5"
                  style={{
                    borderTop: `2px dotted ${show510300 ? '#e2e8f0' : '#64748b'}`,
                  }}
                />
                <span>510300ETF</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleEtfVolume}
              title={`叠加宽基ETF成交额走势与 ${threshold}x 放量预警基准线`}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 transition ${
                showEtfVolume
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                  : 'border-slate-700/80 bg-transparent text-slate-300 hover:border-slate-700 hover:text-slate-300'
              }`}
            >
              <span
                className="h-2 w-2 rounded-xs"
                style={{
                  backgroundColor: showEtfVolume ? '#f59e0b' : '#64748b',
                }}
              />
              <span>ETF成交放量</span>
            </button>
            <button
              type="button"
              onClick={() =>
                updateSelectedIndices(
                  selectedIndices.length > 0 ? [] : DEFAULT_OVERLAY_INDEX_KEYS
                )
              }
              className="ml-auto shrink-0 rounded px-2 py-0.5 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-slate-200"
            >
              {selectedIndices.length > 0 ? '全部隐藏' : '恢复默认'}
            </button>
          </div>
        )}

        {/* Row 4: Fixed 2-Line Cursor Inspector Box (0px layout shift, all 6 indices visible) */}
        <div className="bd-inset flex h-[46px] shrink-0 flex-col justify-center gap-0.5 overflow-hidden rounded-lg border px-3 text-[12px] tabular-nums">
          {mode === 'daily' && hoverIdx !== null && daily[hoverIdx] ? (
            (() => {
              const d = daily[hoverIdx];
              const etfStat = dailyEtfOverlay.stats[hoverIdx] ?? null;
              const isSurge = etfStat !== null && etfStat.ratio >= threshold;
              const isDipBuy =
                d.etfNetYi !== null &&
                d.etfNetYi >= 15 &&
                (d.indexDayPct?.hs300 ?? 0) < 0;
              return (
                <>
                  <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar whitespace-nowrap">
                    <span className="font-mono font-semibold text-white">
                      {d.date}
                    </span>
                    {isDipBuy && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-xs leading-none text-amber-300">
                        ★逆势护盘
                      </span>
                    )}
                    {isSurge && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-xs leading-none text-rose-300">
                        放量{etfStat.ratio.toFixed(2)}x
                      </span>
                    )}
                    <span className="text-red-300">
                      汪汪队{' '}
                      {d.etfNetYi !== null
                        ? `${formatArrowYiSmart(d.etfNetYi)}(累${formatArrowYiSmart(
                            d.cumEtfNetYi!
                          )})`
                        : '未披露'}
                    </span>
                    <span className="text-cyan-300">
                      主力 {formatArrowYiSmart(d.mainForceNetYi)}(累
                      {formatArrowYiSmart(d.cumMainForceYi)})
                    </span>
                    {etfStat && (
                      <span className="text-amber-300">
                        ETF成 {formatYiSmart(etfStat.turnoverYi)}
                        <span className="text-slate-300">
                          ({etfStat.ratio.toFixed(2)}x · 300/50 {etfStat.core300Yi.toFixed(0)} · 500/1k {etfStat.midSmallYi.toFixed(0)})
                        </span>
                      </span>
                    )}
                  </div>
                  {visibleMetas.length > 0 && (
                    <div className="flex items-center gap-x-3 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
                      {visibleMetas.map((meta) => {
                        const cumV = d.indexCumPct?.[meta.key];
                        if (cumV === undefined) return null;
                        return (
                          <span key={meta.key} style={{ color: meta.color }}>
                            {meta.label} {cumV >= 0 ? '↑' : '↓'}
                            {Math.abs(cumV).toFixed(2)}%
                          </span>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()
          ) : mode === 'intraday' && hoverIdx !== null && intraday[hoverIdx] ? (
            (() => {
              const b = intraday[hoverIdx];
              const intraRatio =
                avg5mTurnoverYi > 0 ? b.etfTurnoverYi / avg5mTurnoverYi : null;
              return (
                <>
                  <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar whitespace-nowrap">
                    <span className="font-mono font-semibold text-white">
                      {todayDateStr} {b.time}
                    </span>
                    {intraRatio !== null && intraRatio >= threshold && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-xs leading-none text-rose-300">
                        5分放量{intraRatio.toFixed(1)}x
                      </span>
                    )}
                    <span className="text-red-300">
                      宽基脉冲 {formatArrowYiSmart(b.cumEtfSignedYi)}
                    </span>
                    {typeof b.cumMainForceYi === 'number' && (
                      <span className="text-cyan-300">
                        两市主力 {formatArrowYiSmart(b.cumMainForceYi)}
                        {typeof b.mainForceBarYi === 'number'
                          ? `(5分${formatArrowYiSmart(b.mainForceBarYi)})`
                          : ''}
                      </span>
                    )}
                    {typeof b.cumSuperLargeYi === 'number' && (
                      <span className="text-purple-300">
                        超大单 {formatArrowYiSmart(b.cumSuperLargeYi)}
                      </span>
                    )}
                    <span className="text-amber-300">
                      5分成 {b.etfTurnoverYi.toFixed(1)}亿
                      {intraRatio !== null ? `(${intraRatio.toFixed(2)}x)` : ''}
                    </span>
                  </div>
                  {(visibleMetas.length > 0 ||
                    (show510300 && b.etf510300Pct !== undefined)) && (
                    <div className="flex items-center gap-x-3 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
                      {visibleMetas.map((meta) => {
                        const pctV = b.indexPct?.[meta.key];
                        if (pctV === undefined) return null;
                        return (
                          <span key={meta.key} style={{ color: meta.color }}>
                            {meta.label} {pctV >= 0 ? '↑' : '↓'}
                            {Math.abs(pctV).toFixed(2)}%
                          </span>
                        );
                      })}
                      {show510300 && b.etf510300Pct !== undefined && (
                        <span className="text-slate-200">
                          510300ETF {b.etf510300Pct >= 0 ? '↑' : '↓'}
                          {Math.abs(b.etf510300Pct).toFixed(2)}%
                        </span>
                      )}
                    </div>
                  )}
                </>
              );
            })()
          ) : mode === 'interval' &&
            intervalMetrics &&
            hoverIdx !== null &&
            intervalMetrics.series[hoverIdx] ? (
            (() => {
              const pt = intervalMetrics.series[hoverIdx];
              return (
                <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar whitespace-nowrap">
                  <span className="font-mono font-semibold text-white">
                    {pt.date}
                  </span>
                  <span className="text-red-300">
                    当{intervalMetrics.unitLabel}{' '}
                    {formatArrowYiSmart(pt.periodNetYi)} · 累计{' '}
                    {formatArrowYiSmart(pt.cumIntervalYi)}
                  </span>
                  <span className="text-cyan-300">
                    沪深300 {pt.hs300RelPct >= 0 ? '↑' : '↓'}
                    {Math.abs(pt.hs300RelPct).toFixed(2)}%
                  </span>
                  <span className="text-slate-300">
                    存量 {pt.totalMvYi.toLocaleString('zh-CN')}亿
                  </span>
                </div>
              );
            })()
          ) : activeHorizon &&
            hoverIdx !== null &&
            activeHorizon.points[hoverIdx] ? (
            (() => {
              const p = activeHorizon.points[hoverIdx];
              const etfStat = longEtfOverlay?.stats[hoverIdx] ?? null;
              const isSurge = etfStat !== null && etfStat.ratio >= threshold;
              return (
                <>
                  <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar whitespace-nowrap">
                    <span className="font-mono font-semibold text-white">
                      {p.date}（{isQuarterlyMode ? '当季' : '当周'}）
                    </span>
                    {isSurge && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-xs leading-none text-rose-300">
                        放量{etfStat.ratio.toFixed(2)}x
                      </span>
                    )}
                    <span
                      className={
                        p.weeklyNetYi >= 0 ? 'text-red-400' : 'text-emerald-400'
                      }
                    >
                      {isQuarterlyMode ? '季流' : '周流'}{' '}
                      {formatArrowYiSmart(p.weeklyNetYi)}
                    </span>
                    <span className="text-red-300">
                      累计 {formatArrowYiSmart(p.cumNetYi)} · 存量{' '}
                      {p.totalMvYi.toLocaleString('zh-CN')}亿
                    </span>
                    {mode === '6m' && p.cumMainForceYi !== null && (
                      <span className="text-cyan-300">
                        主力累 {formatArrowYiSmart(p.cumMainForceYi)}
                      </span>
                    )}
                    {etfStat && (
                      <span className="text-amber-300">
                        ETF成 {formatYiSmart(etfStat.turnoverYi)}
                        <span className="text-slate-300">
                          ({etfStat.ratio.toFixed(2)}x · 300/50 {etfStat.core300Yi.toFixed(0)} · 500/1k {etfStat.midSmallYi.toFixed(0)})
                        </span>
                      </span>
                    )}
                  </div>
                  {visibleMetas.length > 0 && (
                    <div className="flex items-center gap-x-3 overflow-x-auto no-scrollbar whitespace-nowrap text-xs">
                      {visibleMetas.map((meta) => {
                        const rv = p.indexReturnPct?.[meta.key];
                        if (rv === undefined) return null;
                        return (
                          <span key={meta.key} style={{ color: meta.color }}>
                            {meta.label} {rv >= 0 ? '↑' : '↓'}
                            {Math.abs(rv).toFixed(1)}%
                          </span>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()
          ) : (
            <div className="flex w-full items-center justify-between gap-3 text-slate-400">
              <span className="truncate text-xs">
                {mode === 'intraday'
                  ? '移动鼠标或触摸曲线，查看每 5 分钟宽基脉冲与两市主力读数'
                  : '悬停图表任意节点查看当日宽基申赎、两市主力与指数涨跌'}
              </span>
              {mode === 'intraday' && peakBarIdx >= 0 && intraday[peakBarIdx] && (
                <span className="shrink-0 font-mono text-xs text-amber-300">
                  放量峰 {intraday[peakBarIdx].time} ·{' '}
                  {intraday[peakBarIdx].etfTurnoverYi.toFixed(1)}亿
                </span>
              )}
              {mode === 'daily' && dailyEtfOverlay.latestStat && (
                <span className="shrink-0 font-mono text-xs text-amber-300">
                  今日ETF成 {formatYiSmart(dailyEtfOverlay.latestStat.turnoverYi)} ({dailyEtfOverlay.latestStat.ratio.toFixed(2)}x)
                  {dailyEtfOverlay.surgeCount > 0 ? ` · 20日放量${dailyEtfOverlay.surgeCount}次` : ''}
                </span>
              )}
              {isLongMode && longEtfOverlay?.latestStat && (
                <span className="shrink-0 font-mono text-xs text-amber-300">
                  最新期ETF成 {formatYiSmart(longEtfOverlay.latestStat.turnoverYi)} ({longEtfOverlay.latestStat.ratio.toFixed(2)}x)
                  {longEtfOverlay.surgeCount > 0 ? ` · 放量${longEtfOverlay.surgeCount}期` : ''}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Main Chart Canvas */}
        <div
          ref={chartWrapRef}
          className="relative min-h-[210px] flex-1 flex flex-col justify-center"
        >
          {mode === 'daily' ? (
            daily.length > 1 ? (
              (() => {
                const idxScale = buildOverlayScale(
                  daily.map((d) => d.indexCumPct),
                  visibleMetas,
                  pT,
                  pH
                );
                const zeroBarY = pT + pH * 0.72;
                const maxBarH = pH * 0.24;
                const barW = Math.max(6, Math.min(18, (pW / daily.length) * 0.56));
                return (
                  <svg
                    viewBox={`0 0 ${W} ${H}`}
                    className="h-full w-full touch-pan-y overflow-visible select-none"
                    onMouseLeave={() => setHoverIdx(null)}
                    onMouseMove={(e) =>
                      setHoverIdx(
                        getSvgIndexFromClientX(
                          e.currentTarget,
                          e.clientX,
                          W,
                          pL,
                          pW,
                          daily.length,
                          'round'
                        )
                      )
                    }
                    onTouchStart={(e) => {
                      const t = e.touches[0];
                      if (t) {
                        setHoverIdx(
                          getSvgIndexFromClientX(
                            e.currentTarget,
                            t.clientX,
                            W,
                            pL,
                            pW,
                            daily.length,
                            'round'
                          )
                        );
                      }
                    }}
                    onTouchMove={(e) => {
                      const t = e.touches[0];
                      if (t) {
                        setHoverIdx(
                          getSvgIndexFromClientX(
                            e.currentTarget,
                            t.clientX,
                            W,
                            pL,
                            pW,
                            daily.length,
                            'round'
                          )
                        );
                      }
                    }}
                  >
                    <text x={pL - 6} y={pT + 6} textAnchor="end" fill="#22d3ee" fontSize="12">
                      {maxMain.toFixed(0)}亿
                    </text>
                    <text x={pL - 6} y={pT + pH} textAnchor="end" fill="#22d3ee" fontSize="12">
                      {minMain.toFixed(0)}亿
                    </text>
                    <text x={W - pR + 6} y={pT + 6} textAnchor="start" fill="#f87171" fontSize="12">
                      {maxEtf.toFixed(0)}亿
                    </text>
                    <text x={W - pR + 6} y={pT + pH} textAnchor="start" fill="#f87171" fontSize="12">
                      {minEtf.toFixed(0)}亿
                    </text>

                    <line
                      x1={pL}
                      y1={yMain(0)}
                      x2={W - pR}
                      y2={yMain(0)}
                      stroke="#334155"
                      strokeDasharray="4 4"
                    />

                    {daily.map((d, idx) => {
                      const showTick =
                        idx === 0 || idx === daily.length - 1 || idx % 3 === 0;
                      const gx = xDaily(idx);
                      const barVal = d.etfNetYi;
                      const barH =
                        barVal !== null
                          ? Math.max(
                              2,
                              (Math.abs(barVal) / maxAbsDailyEtfBar) * maxBarH
                            )
                          : 0;
                      const isPos = (barVal ?? 0) >= 0;
                      const isDipBuy =
                        barVal !== null &&
                        barVal >= 15 &&
                        (d.indexDayPct?.hs300 ?? 0) < 0;
                      return (
                        <g key={d.date}>
                          {showTick && (
                            <>
                              <line
                                x1={gx}
                                y1={pT}
                                x2={gx}
                                y2={pT + pH}
                                stroke="#1e293b"
                                strokeDasharray="2 4"
                              />
                              <text
                                x={gx}
                                y={H - 8}
                                textAnchor="middle"
                                fill={
                                  idx === daily.length - 1 ? '#e2e8f0' : '#64748b'
                                }
                                fontSize="12"
                                className="font-mono"
                              >
                                {d.date.slice(5)}
                              </text>
                            </>
                          )}
                          {barVal !== null && (
                            <>
                              <rect
                                x={gx - barW / 2}
                                y={isPos ? zeroBarY - barH : zeroBarY}
                                width={barW}
                                height={barH}
                                rx={1.5}
                                fill={isPos ? '#ef4444' : '#10b981'}
                                stroke={isDipBuy ? '#fbbf24' : 'none'}
                                strokeWidth={isDipBuy ? 1.4 : 0}
                                opacity={hoverIdx === idx ? 0.85 : 0.34}
                              />
                              {isDipBuy && (
                                <text
                                  x={gx}
                                  y={zeroBarY - barH - 3}
                                  textAnchor="middle"
                                  fill="#fbbf24"
                                  fontSize="12"
                                >
                                  ★
                                </text>
                              )}
                            </>
                          )}
                        </g>
                      );
                    })}

                    {showEtfVolume &&
                      renderEtfTurnoverSvgOverlay({
                        overlay: dailyEtfOverlay,
                        xAt: xDaily,
                        pL,
                        pR,
                        W,
                        pT,
                        pH,
                        threshold,
                        hoverIdx,
                      })}

                    <path
                      d={daily
                        .map(
                          (d, i) =>
                            `${i === 0 ? 'M' : 'L'} ${xDaily(i).toFixed(1)} ${yMain(
                              d.cumMainForceYi
                            ).toFixed(1)}`
                        )
                        .join(' ')}
                      fill="none"
                      stroke="#22d3ee"
                      strokeWidth={2}
                    />

                    {visibleMetas.map((meta) => {
                      const { path, lastIdx, lastVal } = buildOverlayPath(
                        daily,
                        (d) => d.indexCumPct,
                        meta.key,
                        xDaily,
                        idxScale.yPct
                      );
                      if (!path || lastIdx < 0 || lastVal === null) return null;
                      return (
                        <g key={meta.key} opacity={0.9}>
                          <path
                            d={path}
                            fill="none"
                            stroke={meta.color}
                            strokeWidth={1.5}
                            strokeDasharray={meta.dash}
                          />
                          <circle
                            cx={xDaily(lastIdx)}
                            cy={idxScale.yPct(lastVal)}
                            r={2.5}
                            fill={meta.color}
                          />
                        </g>
                      );
                    })}

                    {(() => {
                      const etfPts = daily
                        .map((d, i) => ({ d, i }))
                        .filter((x) => x.d.cumEtfNetYi !== null);
                      if (etfPts.length < 2) return null;
                      const pathD = etfPts
                        .map(
                          (pt, idx) =>
                            `${idx === 0 ? 'M' : 'L'} ${xDaily(pt.i).toFixed(1)} ${yEtf(
                              pt.d.cumEtfNetYi!
                            ).toFixed(1)}`
                        )
                        .join(' ');
                      const lastPt = etfPts[etfPts.length - 1];
                      return (
                        <g>
                          <path
                            d={pathD}
                            fill="none"
                            stroke="#f87171"
                            strokeWidth={2.4}
                          />
                          <circle
                            cx={xDaily(lastPt.i)}
                            cy={yEtf(lastPt.d.cumEtfNetYi!)}
                            r={4}
                            fill="#f87171"
                            className="animate-tip-ping"
                          />
                          <circle
                            cx={xDaily(lastPt.i)}
                            cy={yEtf(lastPt.d.cumEtfNetYi!)}
                            r={3}
                            fill="#fecaca"
                          />
                          <text
                            x={xDaily(lastPt.i) - 6}
                            y={yEtf(lastPt.d.cumEtfNetYi!) - 8}
                            textAnchor="end"
                            fill="#fca5a5"
                            fontSize="12"
                            fontWeight="600"
                            className="font-mono"
                          >
                            {lastPt.d.cumEtfNetYi! >= 0 ? '+' : ''}
                            {lastPt.d.cumEtfNetYi!.toFixed(0)}亿
                          </text>
                        </g>
                      );
                    })()}

                    {hoverIdx !== null && daily[hoverIdx] && (
                      <g>
                        <line
                          x1={xDaily(hoverIdx)}
                          y1={pT}
                          x2={xDaily(hoverIdx)}
                          y2={pT + pH}
                          stroke="#cbd5e1"
                          strokeDasharray="3 3"
                        />
                        <circle
                          cx={xDaily(hoverIdx)}
                          cy={yMain(daily[hoverIdx].cumMainForceYi)}
                          r={3.5}
                          fill="#22d3ee"
                        />
                        {daily[hoverIdx].cumEtfNetYi !== null && (
                          <circle
                            cx={xDaily(hoverIdx)}
                            cy={yEtf(daily[hoverIdx].cumEtfNetYi!)}
                            r={3.5}
                            fill="#f87171"
                          />
                        )}
                      </g>
                    )}
                  </svg>
                );
              })()
            ) : (
              <div className="py-12 text-center text-xs text-slate-300">
                正在加载近 20 日汪汪队与全市场主力走向...
              </div>
            )
          ) : mode === 'intraday' ? (
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-full w-full touch-pan-y overflow-visible select-none"
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                if (intraday.length === 0) return;
                setHoverIdx(
                  findNearestProgressIdx(
                    intraday,
                    e.currentTarget,
                    e.clientX,
                    W,
                    pL,
                    pW
                  )
                );
              }}
              onTouchStart={(e) => {
                const t = e.touches[0];
                if (!t || intraday.length === 0) return;
                setHoverIdx(
                  findNearestProgressIdx(
                    intraday,
                    e.currentTarget,
                    t.clientX,
                    W,
                    pL,
                    pW
                  )
                );
              }}
              onTouchMove={(e) => {
                const t = e.touches[0];
                if (!t || intraday.length === 0) return;
                setHoverIdx(
                  findNearestProgressIdx(
                    intraday,
                    e.currentTarget,
                    t.clientX,
                    W,
                    pL,
                    pW
                  )
                );
              }}
            >
              {/* Left Y-axis: Today Real Main Force Cumulative (Cyan) or 5-min Turnover */}
              {hasIntraMainCurve ? (
                <>
                  <text x={pL - 6} y={pT + 6} textAnchor="end" fill="#22d3ee" fontSize="12">
                    {maxIntraMain >= 0 ? '+' : ''}
                    {maxIntraMain.toFixed(0)}亿
                  </text>
                  <text x={pL - 6} y={pT + pH} textAnchor="end" fill="#22d3ee" fontSize="12">
                    {minIntraMain.toFixed(0)}亿
                  </text>
                </>
              ) : (
                <>
                  <text x={pL - 6} y={pT + pH} textAnchor="end" fill="#cbd5e1" fontSize="12">
                    0亿
                  </text>
                  <text
                    x={pL - 6}
                    y={pT + pH - pH * 0.45}
                    textAnchor="end"
                    fill="#cbd5e1"
                    fontSize="12"
                  >
                    {maxBarYi.toFixed(1)}亿
                  </text>
                </>
              )}

              {/* Right Y-axis: National Team Broad-Cap ETF Signed Pulse */}
              <text x={W - pR + 6} y={pT + 6} textAnchor="start" fill="#f87171" fontSize="12">
                {maxSig >= 0 ? '+' : ''}
                {maxSig.toFixed(0)}亿
              </text>
              <text x={W - pR + 6} y={pT + pH} textAnchor="start" fill="#34d399" fontSize="12">
                {minSig.toFixed(0)}亿
              </text>

              {TRADING_HALF_HOUR_TICKS.map((tk) => {
                const tx = pL + tk.progress * pW;
                return (
                  <g key={`${tk.label}-${tk.progress}`}>
                    <line
                      x1={tx}
                      y1={pT}
                      x2={tx}
                      y2={pT + pH}
                      stroke="#1e293b"
                      strokeDasharray="3 4"
                    />
                    <text
                      x={tx}
                      y={H - 8}
                      textAnchor="middle"
                      fill="#cbd5e1"
                      fontSize="12"
                      className="font-mono"
                    >
                      {tk.label}
                    </text>
                  </g>
                );
              })}

              {Array.from({ length: 48 }).map((_, sIdx) => {
                const slotProg = (sIdx + 0.5) / 48;
                const sx = pL + slotProg * pW;
                return (
                  <rect
                    key={sIdx}
                    x={sx - (pW / 48) * 0.35}
                    y={pT + pH - 4}
                    width={(pW / 48) * 0.7}
                    height={4}
                    fill="#1e293b"
                    opacity={0.45}
                  />
                );
              })}

              {showEtfVolume && (
                <g>
                  {avg5mTurnoverYi > 0 && (
                    <>
                      {(() => {
                        const maxIntradayRef = Math.max(
                          maxBarYi,
                          avg5mTurnoverYi * threshold * 1.05,
                          1
                        );
                        const y5mAvg =
                          pT +
                          pH -
                          Math.min(1, avg5mTurnoverYi / maxIntradayRef) *
                            (pH * 0.42);
                        const y5mSurge =
                          pT +
                          pH -
                          Math.min(
                            1,
                            (avg5mTurnoverYi * threshold) / maxIntradayRef
                          ) *
                            (pH * 0.42);
                        return (
                          <>
                            <line
                              x1={pL}
                              y1={y5mAvg}
                              x2={W - pR}
                              y2={y5mAvg}
                              stroke="#fbbf24"
                              strokeDasharray="2 3"
                              opacity={0.45}
                            />
                            <line
                              x1={pL}
                              y1={y5mSurge}
                              x2={W - pR}
                              y2={y5mSurge}
                              stroke="#fb7185"
                              strokeDasharray="3 3"
                              opacity={0.55}
                            />
                            <text
                              x={pL + 4}
                              y={Math.max(pT + 12, y5mSurge - 3)}
                              fill="#fda4af"
                              fontSize="12"
                              opacity={0.85}
                              className="font-mono"
                            >
                              {threshold}x5分({(avg5mTurnoverYi * threshold).toFixed(1)}亿)
                            </text>
                          </>
                        );
                      })()}
                    </>
                  )}
                  {intraday.map((b, i) => {
                    const maxIntradayScale = Math.max(
                      maxBarYi,
                      avg5mTurnoverYi > 0
                        ? avg5mTurnoverYi * threshold * 1.05
                        : 1,
                      1
                    );
                    const bx = pL + b.progress * pW;
                    const bw = Math.max(6, (pW / 48) * 0.65);
                    const bh = Math.max(
                      3,
                      (b.etfTurnoverYi / maxIntradayScale) * (pH * 0.42)
                    );
                    const by = pT + pH - bh;
                    const isPeak = i === peakBarIdx;
                    const isLast = i === intraday.length - 1;
                    const isIntraSurge =
                      avg5mTurnoverYi > 0 &&
                      b.etfTurnoverYi >= avg5mTurnoverYi * threshold;
                    return (
                      <g key={`${b.time}-${i}`}>
                        <rect
                          x={bx - bw / 2}
                          y={by}
                          width={bw}
                          height={bh}
                          rx={1.5}
                          fill={b.isUpBar ? '#ef4444' : '#10b981'}
                          stroke={isIntraSurge ? '#fbbf24' : 'none'}
                          strokeWidth={isIntraSurge ? 1.2 : 0}
                          opacity={hoverIdx === i ? 0.95 : isPeak || isLast ? 0.72 : 0.36}
                        />
                        {isPeak && (
                          <circle
                            cx={bx}
                            cy={Math.max(pT + 3, by - 4)}
                            r={2.2}
                            fill="#fbbf24"
                          />
                        )}
                      </g>
                    );
                  })}
                </g>
              )}

              <line
                x1={pL}
                y1={ySig(0)}
                x2={W - pR}
                y2={ySig(0)}
                stroke="#475569"
                strokeDasharray="4 3"
              />

              {intraday.length === 0 && (
                <text
                  x={pL + pW / 2}
                  y={pT + pH / 2}
                  textAnchor="middle"
                  fill="#cbd5e1"
                  fontSize="12"
                >
                  等待今日 09:30 开盘分时数据...
                </text>
              )}

              {/* Overlaid Intraday Dashed Benchmark Index Curves */}
              {intraday.length > 1 &&
                visibleMetas.map((meta) => {
                  const { path, lastIdx, lastVal } = buildOverlayPath(
                    intraday,
                    (b) => b.indexPct,
                    meta.key,
                    (idx) => pL + intraday[idx].progress * pW,
                    intraIdxScale.yPct
                  );
                  if (!path || lastIdx < 0 || lastVal === null) return null;
                  return (
                    <g key={meta.key} opacity={0.85}>
                      <path
                        d={path}
                        fill="none"
                        stroke={meta.color}
                        strokeWidth={1.4}
                        strokeDasharray={meta.dash}
                      />
                      <circle
                        cx={pL + intraday[lastIdx].progress * pW}
                        cy={intraIdxScale.yPct(lastVal)}
                        r={2.3}
                        fill={meta.color}
                      />
                    </g>
                  );
                })}

              {intraday.length > 1 && show510300 && (
                <path
                  d={intraday
                    .map((b, i) =>
                      b.etf510300Pct !== undefined
                        ? `${i === 0 ? 'M' : 'L'} ${(
                            pL +
                            b.progress * pW
                          ).toFixed(1)} ${intraIdxScale
                            .yPct(b.etf510300Pct)
                            .toFixed(1)}`
                        : ''
                    )
                    .filter(Boolean)
                    .join(' ')}
                  fill="none"
                  stroke="#e2e8f0"
                  strokeWidth={1.3}
                  strokeDasharray="2 2"
                  opacity={0.85}
                />
              )}

              {/* Real Intraday Two-Market Main Force Net Flow Curve (Cyan) */}
              {hasIntraMainCurve && (
                <g>
                  <path
                    d={intraday
                      .map((b, i) =>
                        typeof b.cumMainForceYi === 'number'
                          ? `${i === 0 ? 'M' : 'L'} ${(
                              pL +
                              b.progress * pW
                            ).toFixed(1)} ${yIntraMain(b.cumMainForceYi).toFixed(1)}`
                          : ''
                      )
                      .filter(Boolean)
                      .join(' ')}
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth={2.2}
                  />
                  {typeof intraday[intraday.length - 1]?.cumMainForceYi ===
                    'number' && (
                    <circle
                      cx={pL + intraday[intraday.length - 1].progress * pW}
                      cy={yIntraMain(
                        intraday[intraday.length - 1].cumMainForceYi!
                      )}
                      r={3.2}
                      fill="#22d3ee"
                      stroke="#080b11"
                      strokeWidth={1.2}
                    />
                  )}
                </g>
              )}

              {/* National Team Broad-Cap ETF Signed Pulse Curve (Red) */}
              {intraday.length > 1 && (
                <g>
                  <path
                    d={intraday
                      .map(
                        (b, i) =>
                          `${i === 0 ? 'M' : 'L'} ${(
                            pL +
                            b.progress * pW
                          ).toFixed(1)} ${ySig(b.cumEtfSignedYi).toFixed(1)}`
                      )
                      .join(' ')}
                    fill="none"
                    stroke="#f87171"
                    strokeWidth={2.2}
                  />
                  <circle
                    cx={pL + intraday[intraday.length - 1].progress * pW}
                    cy={ySig(intraday[intraday.length - 1].cumEtfSignedYi)}
                    r={4}
                    fill="#f87171"
                    className="animate-tip-ping"
                  />
                  <circle
                    cx={pL + intraday[intraday.length - 1].progress * pW}
                    cy={ySig(intraday[intraday.length - 1].cumEtfSignedYi)}
                    r={3}
                    fill="#fecaca"
                  />
                </g>
              )}

              {hoverIdx !== null && intraday[hoverIdx] && (
                <g>
                  <line
                    x1={pL + intraday[hoverIdx].progress * pW}
                    y1={pT}
                    x2={pL + intraday[hoverIdx].progress * pW}
                    y2={pT + pH}
                    stroke="#cbd5e1"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={pL + intraday[hoverIdx].progress * pW}
                    cy={ySig(intraday[hoverIdx].cumEtfSignedYi)}
                    r={3.5}
                    fill="#f87171"
                  />
                  {typeof intraday[hoverIdx].cumMainForceYi === 'number' && (
                    <circle
                      cx={pL + intraday[hoverIdx].progress * pW}
                      cy={yIntraMain(intraday[hoverIdx].cumMainForceYi!)}
                      r={3.5}
                      fill="#22d3ee"
                    />
                  )}
                </g>
              )}
            </svg>
          ) : mode === 'interval' ? (
            intervalMetrics && intervalMetrics.series.length > 1 ? (
              (() => {
                const sList = intervalMetrics.series;
                const cumVals = sList.map((s) => s.cumIntervalYi);
                const minC = Math.min(0, ...cumVals);
                const maxC = Math.max(0, ...cumVals);
                const spanC = maxC - minC || 1;
                const yC = (v: number) => pT + pH - ((v - minC) / spanC) * pH;

                const pctVals = sList.map((s) => s.hs300RelPct);
                const pPad = Math.max(
                  0.5,
                  (Math.max(0, ...pctVals) - Math.min(0, ...pctVals)) * 0.14
                );
                const pLo = Math.min(0, ...pctVals) - pPad;
                const pHi = Math.max(0, ...pctVals) + pPad;
                const pSpan = pHi - pLo || 1;
                const yR = (v: number) => pT + pH - ((v - pLo) / pSpan) * pH;

                const maxAbsP = Math.max(
                  ...sList.map((s) => Math.abs(s.periodNetYi)),
                  10
                );
                const zeroBarY = pT + pH * 0.56;
                const maxBarHalf = pH * 0.34;
                const xI = (i: number) =>
                  pL + (i / Math.max(1, sList.length - 1)) * pW;
                const bw = Math.max(
                  3,
                  Math.min(18, (pW / sList.length) * 0.6)
                );
                const tStep = Math.max(1, Math.ceil(sList.length / 7));

                return (
                  <svg
                    viewBox={`0 0 ${W} ${H}`}
                    className="h-full w-full touch-pan-y overflow-visible select-none"
                    onMouseLeave={() => setHoverIdx(null)}
                    onMouseMove={(e) =>
                      setHoverIdx(
                        getSvgIndexFromClientX(
                          e.currentTarget,
                          e.clientX,
                          W,
                          pL,
                          pW,
                          sList.length,
                          'round'
                        )
                      )
                    }
                    onTouchStart={(e) => {
                      const t = e.touches[0];
                      if (t) {
                        setHoverIdx(
                          getSvgIndexFromClientX(
                            e.currentTarget,
                            t.clientX,
                            W,
                            pL,
                            pW,
                            sList.length,
                            'round'
                          )
                        );
                      }
                    }}
                    onTouchMove={(e) => {
                      const t = e.touches[0];
                      if (t) {
                        setHoverIdx(
                          getSvgIndexFromClientX(
                            e.currentTarget,
                            t.clientX,
                            W,
                            pL,
                            pW,
                            sList.length,
                            'round'
                          )
                        );
                      }
                    }}
                  >
                    <text x={pL - 6} y={pT + 6} textAnchor="end" fill="#f87171" fontSize="12">
                      {maxC >= 0 ? '+' : ''}
                      {maxC.toFixed(0)}亿
                    </text>
                    <text x={pL - 6} y={pT + pH} textAnchor="end" fill="#fca5a5" fontSize="12">
                      {minC.toFixed(0)}亿
                    </text>
                    <text x={W - pR + 6} y={pT + 6} textAnchor="start" fill="#22d3ee" fontSize="12">
                      {pHi >= 0 ? '+' : ''}
                      {pHi.toFixed(1)}%
                    </text>
                    <text x={W - pR + 6} y={pT + pH} textAnchor="start" fill="#22d3ee" fontSize="12">
                      {pLo.toFixed(1)}%
                    </text>

                    <line
                      x1={pL}
                      y1={yC(0)}
                      x2={W - pR}
                      y2={yC(0)}
                      stroke="#334155"
                      strokeDasharray="4 4"
                    />

                    {sList.map((pt, i) => {
                      const showT =
                        i === 0 || i === sList.length - 1 || i % tStep === 0;
                      const gx = xI(i);
                      const bh = Math.max(
                        1.5,
                        (Math.abs(pt.periodNetYi) / maxAbsP) * maxBarHalf
                      );
                      const isPos = pt.periodNetYi >= 0;
                      return (
                        <g key={`${pt.date}-${i}`}>
                          {showT && (
                            <text
                              x={gx}
                              y={H - 7}
                              textAnchor="middle"
                              fill="#cbd5e1"
                              fontSize="12"
                              className="font-mono"
                            >
                              {sList.length > 24
                                ? pt.date.slice(2, 7)
                                : pt.date.slice(5)}
                            </text>
                          )}
                          {i > 0 && (
                            <rect
                              x={gx - bw / 2}
                              y={isPos ? zeroBarY - bh : zeroBarY}
                              width={bw}
                              height={bh}
                              rx={1}
                              fill={isPos ? '#ef4444' : '#10b981'}
                              opacity={hoverIdx === i ? 0.9 : 0.34}
                            />
                          )}
                        </g>
                      );
                    })}

                    <path
                      d={sList
                        .map(
                          (pt, i) =>
                            `${i === 0 ? 'M' : 'L'} ${xI(i).toFixed(1)} ${yR(
                              pt.hs300RelPct
                            ).toFixed(1)}`
                        )
                        .join(' ')}
                      fill="none"
                      stroke="#22d3ee"
                      strokeWidth={1.6}
                      strokeDasharray="4 3"
                    />

                    <path
                      d={sList
                        .map(
                          (pt, i) =>
                            `${i === 0 ? 'M' : 'L'} ${xI(i).toFixed(1)} ${yC(
                              pt.cumIntervalYi
                            ).toFixed(1)}`
                        )
                        .join(' ')}
                      fill="none"
                      stroke="#f87171"
                      strokeWidth={2.4}
                    />

                    {hoverIdx !== null && sList[hoverIdx] && (
                      <g>
                        <line
                          x1={xI(hoverIdx)}
                          y1={pT}
                          x2={xI(hoverIdx)}
                          y2={pT + pH}
                          stroke="#cbd5e1"
                          strokeDasharray="3 3"
                        />
                        <circle
                          cx={xI(hoverIdx)}
                          cy={yC(sList[hoverIdx].cumIntervalYi)}
                          r={3.5}
                          fill="#f87171"
                        />
                      </g>
                    )}
                  </svg>
                );
              })()
            ) : (
              <div className="py-12 text-center text-xs text-slate-300">
                正在同步历史区间数据...
              </div>
            )
          ) : activeHorizon && activeHorizon.points.length > 1 ? (
            (() => {
              const pts = activeHorizon.points;
              const cumVals = pts.map((p) => p.cumNetYi);
              const minCum = Math.min(...cumVals, 0);
              const maxCum = Math.max(...cumVals, 0);
              const spanCum = maxCum - minCum || 1;
              const yCum = (v: number) => pT + pH - ((v - minCum) / spanCum) * pH;

              const useMainForceRight =
                mode === '6m' && pts.some((p) => p.cumMainForceYi !== null);
              const longIdxScale = buildOverlayScale(
                pts.map((p) => p.indexReturnPct),
                visibleMetas,
                pT,
                pH
              );
              const rightVals = useMainForceRight
                ? pts
                    .filter((p) => p.cumMainForceYi !== null)
                    .map((p) => p.cumMainForceYi as number)
                : pts.map((p) => p.hs300ReturnPct);
              const minRight = useMainForceRight
                ? Math.min(...rightVals, 0)
                : visibleMetas.length > 0
                ? longIdxScale.lo
                : Math.min(...rightVals, 0);
              const maxRight = useMainForceRight
                ? Math.max(...rightVals, 0)
                : visibleMetas.length > 0
                ? longIdxScale.hi
                : Math.max(...rightVals, 0);
              const spanRight = maxRight - minRight || 1;
              const yRight = (v: number) =>
                pT + pH - ((v - minRight) / spanRight) * pH;

              const maxAbsWk = Math.max(
                ...pts.map((p) => Math.abs(p.weeklyNetYi)),
                10
              );
              const zeroBarY = pT + pH * 0.55;
              const maxBarHalfH = pH * 0.36;

              let maxBuyIdx = -1;
              let maxBuyVal = 0;
              let maxSellIdx = -1;
              let maxSellVal = 0;
              pts.forEach((p, i) => {
                if (p.weeklyNetYi > maxBuyVal) {
                  maxBuyVal = p.weeklyNetYi;
                  maxBuyIdx = i;
                }
                if (p.weeklyNetYi < maxSellVal) {
                  maxSellVal = p.weeklyNetYi;
                  maxSellIdx = i;
                }
              });

              const xPt = (i: number) =>
                pL + (i / Math.max(1, pts.length - 1)) * pW;
              const barW = Math.max(3, Math.min(18, (pW / pts.length) * 0.62));
              const tickStep =
                pts.length <= 16 ? 2 : pts.length <= 55 ? 7 : 13;

              return (
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="h-full w-full touch-pan-y overflow-visible select-none"
                  onMouseLeave={() => setHoverIdx(null)}
                  onMouseMove={(e) =>
                    setHoverIdx(
                      getSvgIndexFromClientX(
                        e.currentTarget,
                        e.clientX,
                        W,
                        pL,
                        pW,
                        pts.length,
                        'round'
                      )
                    )
                  }
                  onTouchStart={(e) => {
                    const t = e.touches[0];
                    if (t) {
                      setHoverIdx(
                        getSvgIndexFromClientX(
                          e.currentTarget,
                          t.clientX,
                          W,
                          pL,
                          pW,
                          pts.length,
                          'round'
                        )
                      );
                    }
                  }}
                  onTouchMove={(e) => {
                    const t = e.touches[0];
                    if (t) {
                      setHoverIdx(
                        getSvgIndexFromClientX(
                          e.currentTarget,
                          t.clientX,
                          W,
                          pL,
                          pW,
                          pts.length,
                          'round'
                        )
                      );
                    }
                  }}
                >
                  <text x={pL - 6} y={pT + 6} textAnchor="end" fill="#f87171" fontSize="12">
                    {maxCum >= 0 ? '+' : ''}
                    {maxCum.toFixed(0)}亿
                  </text>
                  <text x={pL - 6} y={pT + pH} textAnchor="end" fill="#fca5a5" fontSize="12">
                    {minCum.toFixed(0)}亿
                  </text>

                  <text
                    x={W - pR + 6}
                    y={pT + 6}
                    textAnchor="start"
                    fill={
                      useMainForceRight || visibleMetas.length === 0
                        ? '#22d3ee'
                        : '#94a3b8'
                    }
                    fontSize="12"
                  >
                    {useMainForceRight
                      ? `${maxRight >= 0 ? '+' : ''}${maxRight.toFixed(0)}亿`
                      : `${maxRight >= 0 ? '+' : ''}${maxRight.toFixed(1)}%`}
                  </text>
                  <text
                    x={W - pR + 6}
                    y={pT + pH}
                    textAnchor="start"
                    fill={
                      useMainForceRight || visibleMetas.length === 0
                        ? '#22d3ee'
                        : '#94a3b8'
                    }
                    fontSize="12"
                  >
                    {useMainForceRight
                      ? `${minRight.toFixed(0)}亿`
                      : `${minRight.toFixed(1)}%`}
                  </text>

                  <line
                    x1={pL}
                    y1={yCum(0)}
                    x2={W - pR}
                    y2={yCum(0)}
                    stroke="#334155"
                    strokeDasharray="4 4"
                  />

                  {pts.map((p, i) => {
                    const show =
                      i === 0 || i === pts.length - 1 || i % tickStep === 0;
                    if (!show) return null;
                    const gx = xPt(i);
                    return (
                      <g key={`t-${p.date}`}>
                        <line
                          x1={gx}
                          y1={pT}
                          x2={gx}
                          y2={pT + pH}
                          stroke="#1e293b"
                          strokeDasharray="2 4"
                        />
                        <text
                          x={gx}
                          y={H - 8}
                          textAnchor="middle"
                          fill={i === pts.length - 1 ? '#e2e8f0' : '#64748b'}
                          fontSize="12"
                          className="font-mono"
                        >
                          {mode === '6m'
                            ? p.date.slice(5)
                            : p.date.slice(2, 7)}
                        </text>
                      </g>
                    );
                  })}

                  {pts.map((p, i) => {
                    if (i === 0) return null;
                    const bx = xPt(i);
                    const bh = Math.max(
                      1.5,
                      (Math.abs(p.weeklyNetYi) / maxAbsWk) * maxBarHalfH
                    );
                    const isPos = p.weeklyNetYi >= 0;
                    const by = isPos ? zeroBarY - bh : zeroBarY;
                    const isPeakBar = i === maxBuyIdx || i === maxSellIdx;
                    return (
                      <g key={`wk-${p.date}`}>
                        <rect
                          x={bx - barW / 2}
                          y={by}
                          width={barW}
                          height={bh}
                          rx={1}
                          fill={isPos ? '#ef4444' : '#10b981'}
                          opacity={hoverIdx === i ? 0.95 : isPeakBar ? 0.72 : 0.35}
                        />
                        {isPeakBar && (
                          <text
                            x={bx}
                            y={isPos ? by - 3 : by + bh + 9}
                            textAnchor="middle"
                            fill={isPos ? '#fca5a5' : '#6ee7b7'}
                            fontSize="12"
                            fontWeight="600"
                            className="font-mono"
                          >
                            {isPos ? '+' : ''}
                            {p.weeklyNetYi.toFixed(0)}亿
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {showEtfVolume &&
                    longEtfOverlay &&
                    renderEtfTurnoverSvgOverlay({
                      overlay: longEtfOverlay,
                      xAt: xPt,
                      pL,
                      pR,
                      W,
                      pT,
                      pH,
                      threshold,
                      hoverIdx,
                    })}

                  {(useMainForceRight || visibleMetas.length === 0) && (
                    <path
                      d={
                        useMainForceRight
                          ? pts
                              .map((p, i) => ({ p, i }))
                              .filter(({ p }) => p.cumMainForceYi !== null)
                              .map(
                                ({ p, i }, idx) =>
                                  `${idx === 0 ? 'M' : 'L'} ${xPt(i).toFixed(1)} ${yRight(
                                    p.cumMainForceYi as number
                                  ).toFixed(1)}`
                              )
                              .join(' ')
                          : pts
                              .map(
                                (p, i) =>
                                  `${i === 0 ? 'M' : 'L'} ${xPt(i).toFixed(1)} ${yRight(
                                    p.hs300ReturnPct
                                  ).toFixed(1)}`
                              )
                              .join(' ')
                      }
                      fill="none"
                      stroke="#22d3ee"
                      strokeWidth={1.7}
                    />
                  )}

                  {visibleMetas.map((meta) => {
                    const yForLong = useMainForceRight
                      ? longIdxScale.yPct
                      : yRight;
                    const { path, lastIdx, lastVal } = buildOverlayPath(
                      pts,
                      (p) => p.indexReturnPct,
                      meta.key,
                      xPt,
                      yForLong
                    );
                    if (!path || lastIdx < 0 || lastVal === null) return null;
                    return (
                      <g key={meta.key} opacity={0.9}>
                        <path
                          d={path}
                          fill="none"
                          stroke={meta.color}
                          strokeWidth={1.5}
                          strokeDasharray={meta.dash}
                        />
                        <circle
                          cx={xPt(lastIdx)}
                          cy={yForLong(lastVal)}
                          r={2.5}
                          fill={meta.color}
                        />
                      </g>
                    );
                  })}

                  <path
                    d={pts
                      .map(
                        (p, i) =>
                          `${i === 0 ? 'M' : 'L'} ${xPt(i).toFixed(1)} ${yCum(
                            p.cumNetYi
                          ).toFixed(1)}`
                      )
                      .join(' ')}
                    fill="none"
                    stroke="#f87171"
                    strokeWidth={2.4}
                  />
                  <circle
                    cx={xPt(pts.length - 1)}
                    cy={yCum(pts[pts.length - 1].cumNetYi)}
                    r={4}
                    fill="#f87171"
                    className="animate-tip-ping"
                  />
                  <circle
                    cx={xPt(pts.length - 1)}
                    cy={yCum(pts[pts.length - 1].cumNetYi)}
                    r={3}
                    fill="#fecaca"
                  />
                  <text
                    x={xPt(pts.length - 1) - 12}
                    y={
                      yCum(pts[pts.length - 1].cumNetYi) <= pT + 15
                        ? yCum(pts[pts.length - 1].cumNetYi) + 4
                        : Math.min(
                            pT + pH - 6,
                            yCum(pts[pts.length - 1].cumNetYi) - 6
                          )
                    }
                    textAnchor="end"
                    fill="#fecaca"
                    fontSize="12"
                    fontWeight="600"
                    paintOrder="stroke"
                    stroke="#121212"
                    strokeWidth={3.5}
                    className="font-mono"
                  >
                    {pts[pts.length - 1].cumNetYi >= 0 ? '+' : ''}
                    {pts[pts.length - 1].cumNetYi.toFixed(0)}亿
                  </text>

                  {hoverIdx !== null && pts[hoverIdx] && (
                    <g>
                      <line
                        x1={xPt(hoverIdx)}
                        y1={pT}
                        x2={xPt(hoverIdx)}
                        y2={pT + pH}
                        stroke="#cbd5e1"
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={xPt(hoverIdx)}
                        cy={yCum(pts[hoverIdx].cumNetYi)}
                        r={3.5}
                        fill="#f87171"
                      />
                    </g>
                  )}
                </svg>
              );
            })()
          ) : (
            <div className="py-12 text-center text-xs text-slate-300">
              {longLoading
                ? '正在同步近 2 年上交所 ETF 份额与公募季报规模历史数据...'
                : '长周期历史数据加载中...'}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Compact Real-Data Footer (keeps Intraday chart area full-size like 40D) */}
      {mode === 'intraday' && intradaySummary && intradayAssess && (
        <div className="bd-inset mt-1.5 flex shrink-0 flex-nowrap items-center justify-between gap-3 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs tabular-nums">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold leading-none ${intradayAssess.badgeClass}`}
            >
              {intradayAssess.badge}
            </span>
            <span className="truncate text-xs text-slate-200">
              {intradayAssess.conclusion}
            </span>
          </div>
          <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap font-mono text-xs text-slate-300">
            {intradaySummary.morningEtfPulseYi !== null && (
              <span>早盘 {formatArrowYiSmart(intradaySummary.morningEtfPulseYi)}</span>
            )}
            {intradaySummary.afternoonEtfPulseYi !== null && (
              <span>
                午盘{' '}
                <strong
                  className={
                    intradaySummary.afternoonEtfPulseYi >= 0
                      ? 'text-red-300'
                      : 'text-emerald-300'
                  }
                >
                  {formatArrowYiSmart(intradaySummary.afternoonEtfPulseYi)}
                </strong>
              </span>
            )}
            {intradaySummary.tail30mMainYi !== null && (
              <span>
                尾盘30m{' '}
                <strong
                  className={
                    intradaySummary.tail30mMainYi >= 0
                      ? 'text-red-300'
                      : 'text-emerald-300'
                  }
                >
                  {formatArrowYiSmart(intradaySummary.tail30mMainYi)}
                </strong>
              </span>
            )}
          </div>
        </div>
      )}

      {mode === 'interval' && intervalMetrics && (
        <div className="mt-2 grid shrink-0 grid-cols-2 gap-2 border-t border-slate-700/80 pt-2.5 text-xs tabular-nums sm:grid-cols-4">
          <div className="bd-inset rounded-lg border px-2.5 py-1.5">
            <div className="text-xs text-slate-300">
              区间真实净申购 ({intervalMetrics.periodsCount}
              {intervalMetrics.unitLabel})
            </div>
            <div
              className={`font-mono text-sm font-bold ${
                intervalMetrics.netFlowYi >= 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {formatArrowYiSmart(intervalMetrics.netFlowYi)} (
              {intervalMetrics.netFlowPct >= 0 ? '+' : ''}
              {intervalMetrics.netFlowPct}%)
            </div>
          </div>
          <div className="bd-inset rounded-lg border px-2.5 py-1.5">
            <div className="text-xs text-slate-300">
              净买 / 净卖{intervalMetrics.unitLabel}数
            </div>
            <div className="font-mono text-sm font-bold text-slate-100">
              <span className="text-red-400">{intervalMetrics.inflowCount}</span>{' '}
              / <span className="text-emerald-400">{intervalMetrics.outflowCount}</span>{' '}
              {intervalMetrics.unitLabel}
            </div>
          </div>
          <div className="bd-inset rounded-lg border px-2.5 py-1.5">
            <div className="text-xs text-slate-300">
              {intervalMetrics.mainForceYi !== null
                ? '两市主力区间净流'
                : '期末沪市ETF存量'}
            </div>
            <div className="font-mono text-sm font-bold text-cyan-300">
              {intervalMetrics.mainForceYi !== null
                ? formatArrowYiSmart(intervalMetrics.mainForceYi)
                : `${intervalMetrics.endMvYi.toLocaleString('zh-CN')}亿`}
            </div>
          </div>
          <div className="bd-inset rounded-lg border px-2.5 py-1.5">
            <div className="text-xs text-slate-300">沪深300区间涨跌</div>
            <div
              className={`font-mono text-sm font-bold ${
                intervalMetrics.hs300Pct >= 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {intervalMetrics.hs300Pct >= 0 ? '↑' : '↓'}
              {Math.abs(intervalMetrics.hs300Pct).toFixed(2)}%
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
