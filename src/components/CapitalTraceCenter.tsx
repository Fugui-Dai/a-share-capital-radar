'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  ExternalLink,
  History,
  Layers,
  Search,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import type {
  BlockTradeTraceItem,
  Flow120dPoint,
  LhbAppearanceItem,
  NationalQuarterTracePoint,
  Price3yPoint,
  SeatCategory,
  SeatTraceItem,
  TraceVerdict,
} from '@/app/api/trace/stock/route';
import type {
  SectorRankTraceItem,
  SectorSeriesPoint,
  SectorTraceRange,
} from '@/app/api/trace/sector/route';
import type { CautionLevel } from '@/lib/caution-signal';
import { formatArrowPct, formatArrowYiSmart } from '@/lib/market-utils';
import { getSvgIndexFromClientX } from '@/lib/popover-position';
import {
  evaluateStockTrendProjection,
  type GlobalMacroLevel,
  type MacroCyclePhase,
  type TrapBottomStatus,
} from '@/lib/quant-advisor';
import type { HoldingRecord, MarketSentimentPool } from '@/lib/types';
import TermTip from './TermTip';

interface StockTracePayload {
  tsCode: string;
  name: string;
  price: number;
  changePct: number;
  flow120d: Flow120dPoint[];
  flowStats: {
    daysCount: number;
    startDate: string | null;
    endDate: string | null;
    net5dMainYi: number;
    net20dMainYi: number;
    net120dMainYi: number;
    net120dSuperYi: number;
    inflowDays: number;
    outflowDays: number;
    currentStreakDays: number;
    maxInStreak: number;
    maxOutStreak: number;
    estCost20d: number | null;
    estCost120d: number | null;
    costDev20Pct: number | null;
    costDev120Pct: number | null;
  };
  traceVerdict?: TraceVerdict;
  priceHistory3y?: Price3yPoint[];
  blockTrades?: BlockTradeTraceItem[];
  lhbSummary: {
    appearancesCount: number;
    appearances: LhbAppearanceItem[];
    categoryTotals: {
      instWan: number;
      northWan: number;
      lasaWan: number;
      hotMoneyWan: number;
    };
    seatTraces: SeatTraceItem[];
  };
  nationalSummary: {
    quartersHeld: number;
    approxDaysHeld: number;
    firstEntryPeriod: string | null;
    latestPeriod: string | null;
    latestHoldWan: number;
    latestMvYi: number;
    quarters: NationalQuarterTracePoint[];
  };
}

interface SectorTracePayload {
  updatedAt: string;
  range: SectorTraceRange;
  activeCode: string;
  activeName: string;
  activeRank: SectorRankTraceItem | null;
  ranks: SectorRankTraceItem[];
  series: SectorSeriesPoint[];
}

interface SuggestItem {
  code: string;
  tsCode: string;
  name: string;
  marketLabel: string;
}

type StockChartWindow = '20d' | '60d' | '120d' | '3y';

interface CapitalTraceCenterProps {
  mode: 'stock' | 'sector';
  embedded?: boolean;
  cacheResetSeq?: number;
  marketNews: MarketNewsPayload | null;
  holdingsRecords: HoldingRecord[];
  sentimentPool?: MarketSentimentPool | null;
  controlledTsCode?: string;
  onChangeTsCode?: (tsCode: string) => void;
  controlledSectorCode?: string;
  onChangeSectorCode?: (code: string, name?: string) => void;
  onOpenDeepStock: (tsCode: string) => void;
  marketContext?: {
    cyclePhase?: MacroCyclePhase;
    trapStatus?: TrapBottomStatus;
    cautionLevel?: CautionLevel;
    globalLevel?: GlobalMacroLevel;
    hs300ChangePct?: number | null;
  };
}

const SEAT_BADGE: Record<SeatCategory, string> = {
  机构专用: 'border-rose-400/50 bg-rose-500/20 text-rose-100',
  北向资金: 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100',
  拉萨散户营: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100',
  '游资/营业部': 'border-amber-400/50 bg-amber-500/20 text-amber-100',
};

const TACTIC_BADGE: Record<string, string> = {
  阶梯建仓吸筹: 'border-rose-400/50 bg-rose-500/20 text-rose-100',
  底部回补蓄势: 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100',
  脉冲诱多派发: 'border-amber-400/50 bg-amber-500/20 text-amber-100',
  持续失血阴跌: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100',
  多空震荡换手: 'border-slate-600 bg-slate-800 text-slate-200',
};

function verdictTone(phaseTag: string): {
  border: string;
  badge: string;
} {
  if (phaseTag.includes('吸筹') || phaseTag.includes('锁筹')) {
    return {
      border: 'border-l-4 border-l-rose-500',
      badge: 'border-rose-400/50 bg-rose-500/20 text-rose-100',
    };
  }
  if (phaseTag.includes('回补') || phaseTag.includes('回踩')) {
    return {
      border: 'border-l-4 border-l-cyan-400',
      badge: 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100',
    };
  }
  if (phaseTag.includes('派发') || phaseTag.includes('兑现')) {
    return {
      border: 'border-l-4 border-l-amber-400',
      badge: 'border-amber-400/50 bg-amber-500/20 text-amber-100',
    };
  }
  if (phaseTag.includes('撤离')) {
    return {
      border: 'border-l-4 border-l-emerald-400',
      badge: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100',
    };
  }
  return {
    border: 'border-l-4 border-l-slate-400',
    badge: 'border-slate-500 bg-slate-800 text-slate-100',
  };
}

export default function CapitalTraceCenter({
  mode,
  embedded = false,
  cacheResetSeq = 0,
  marketNews,
  holdingsRecords,
  sentimentPool,
  controlledTsCode,
  onChangeTsCode,
  controlledSectorCode,
  onChangeSectorCode,
  onOpenDeepStock,
  marketContext,
}: CapitalTraceCenterProps) {
  // ---- Stock Trace State ----
  const quickCandidates = useMemo(() => {
    const seen = new Set<string>();
    const list: { tsCode: string; name: string; tag: string }[] = [];
    for (const s of sentimentPool?.ladder ?? []) {
      if (s.streak >= 2 && !seen.has(s.tsCode)) {
        seen.add(s.tsCode);
        list.push({ tsCode: s.tsCode, name: s.name, tag: `${s.streak}连板` });
      }
      if (list.length >= 2) break;
    }
    for (const s of marketNews?.mainBuyList ?? []) {
      if (!seen.has(s.tsCode)) {
        seen.add(s.tsCode);
        list.push({ tsCode: s.tsCode, name: s.name, tag: '主力买' });
      }
      if (list.length >= 4) break;
    }
    for (const s of marketNews?.mainSellList ?? []) {
      if (!seen.has(s.tsCode)) {
        seen.add(s.tsCode);
        list.push({ tsCode: s.tsCode, name: s.name, tag: '主力卖' });
      }
      if (list.length >= 6) break;
    }
    for (const s of marketNews?.lhbList ?? []) {
      if (!seen.has(s.tsCode)) {
        seen.add(s.tsCode);
        list.push({ tsCode: s.tsCode, name: s.name, tag: '龙虎榜' });
      }
      if (list.length >= 9) break;
    }
    for (const r of holdingsRecords) {
      if (r.changeType === '新进' || r.changeType === '增持') {
        if (!seen.has(r.tsCode)) {
          seen.add(r.tsCode);
          list.push({ tsCode: r.tsCode, name: r.name, tag: '国家队' });
        }
        if (list.length >= 11) break;
      }
    }
    if (list.length === 0) {
      list.push(
        { tsCode: '600519.SH', name: '贵州茅台', tag: '核心' },
        { tsCode: '300750.SZ', name: '宁德时代', tag: '核心' }
      );
    }
    return list;
  }, [marketNews, holdingsRecords, sentimentPool]);

  const [internalTsCode, setInternalTsCode] = useState<string>('');
  const selectStockCode = (code: string) => {
    if (onChangeTsCode) onChangeTsCode(code);
    else setInternalTsCode(code);
  };
  const activeTsCode =
    (controlledTsCode !== undefined ? controlledTsCode : internalTsCode) ||
    quickCandidates[0]?.tsCode ||
    '600519.SH';
  const [stockTrace, setStockTrace] = useState<StockTracePayload | null>(null);
  const [stockLoading, setStockLoading] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);
  const [stockHoverIdx, setStockHoverIdx] = useState<number | null>(null);
  const [stockWindow, setStockWindow] = useState<StockChartWindow>('120d');
  const [natHoverIdx, setNatHoverIdx] = useState<number | null>(null);

  const [searchQ, setSearchQ] = useState('');
  const [suggestions, setSuggestions] = useState<SuggestItem[]>([]);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (suggestions.length === 0) return;
    const onDocDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSuggestions([]);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSuggestions([]);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [suggestions.length]);

  // ---- Sector Trace State ----
  const [sectorRange, setSectorRange] = useState<SectorTraceRange>('1m');
  const [selectedSectorCode, setSelectedSectorCode] = useState<string>('');
  const activeSectorCode =
    controlledSectorCode !== undefined && controlledSectorCode !== ''
      ? controlledSectorCode
      : selectedSectorCode;
  const selectSectorCode = (code: string, name?: string) => {
    setSelectedSectorCode(code);
    onChangeSectorCode?.(code, name);
  };
  const [sectorSearch, setSectorSearch] = useState('');
  const [sectorTrace, setSectorTrace] = useState<SectorTracePayload | null>(null);
  const [sectorLoading, setSectorLoading] = useState(false);
  const [sectorError, setSectorError] = useState<string | null>(null);
  const [sectorHoverIdx, setSectorHoverIdx] = useState<number | null>(null);

  // Adaptive SVG size trackers
  const stockSvgRef = useRef<HTMLDivElement | null>(null);
  const [stockSvgSize, setStockSvgSize] = useState({ w: 860, h: 245 });
  const sectorSvgRef = useRef<HTMLDivElement | null>(null);
  const [sectorSvgSize, setSectorSvgSize] = useState({ w: 640, h: 175 });

  useEffect(() => {
    const el = mode === 'stock' ? stockSvgRef.current : sectorSvgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 80) {
        const nw = Math.round(rect.width);
        const nh = Math.round(rect.height);
        if (mode === 'stock') {
          setStockSvgSize((p) =>
            Math.abs(p.w - nw) <= 2 && Math.abs(p.h - nh) <= 2
              ? p
              : { w: nw, h: nh }
          );
        } else {
          setSectorSvgSize((p) =>
            Math.abs(p.w - nw) <= 2 && Math.abs(p.h - nh) <= 2
              ? p
              : { w: nw, h: nh }
          );
        }
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  useEffect(() => {
    const q = searchQ.trim();
    if (!q) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/market/search?q=${encodeURIComponent(q)}`, {
          signal: AbortSignal.timeout(8_000),
          cache: 'no-store',
        });
        if (r.ok && !cancelled) {
          const json = (await r.json()) as { items?: SuggestItem[] };
          setSuggestions(json.items ?? []);
        }
      } catch {
        // ignore
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [searchQ]);

  useEffect(() => {
    if (mode !== 'stock' || !activeTsCode) return;
    let cancelled = false;
    const load = async () => {
      setStockLoading(true);
      setStockError(null);
      try {
        const r = await fetch(
          `/api/trace/stock?tsCode=${encodeURIComponent(activeTsCode)}`,
          { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
        );
        const body = await r.json().catch(() => null);
        if (!cancelled) {
          if (r.ok && body) {
            setStockTrace(body as StockTracePayload);
            setStockHoverIdx(null);
            setNatHoverIdx(null);
          } else {
            setStockError(
              (body as { error?: string } | null)?.error ||
                `溯源接口返回异常 (${r.status})`
            );
          }
        }
      } catch (e) {
        if (!cancelled) {
          setStockError(e instanceof Error ? e.message : '个股溯源加载失败');
        }
      } finally {
        if (!cancelled) setStockLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [mode, activeTsCode, cacheResetSeq]);

  useEffect(() => {
    if (mode !== 'sector') return;
    let cancelled = false;
    const load = async () => {
      setSectorLoading(true);
      setSectorError(null);
      try {
        const qs = new URLSearchParams({ range: sectorRange });
        if (activeSectorCode) qs.set('bankuai', activeSectorCode);
        const r = await fetch(`/api/trace/sector?${qs.toString()}`, {
          signal: AbortSignal.timeout(8_000),
          cache: 'no-store',
        });
        const body = await r.json().catch(() => null);
        if (!cancelled) {
          if (r.ok && body) {
            setSectorTrace(body as SectorTracePayload);
            setSectorHoverIdx(null);
          } else {
            setSectorError(
              (body as { error?: string } | null)?.error ||
                `行业战法接口返回异常 (${r.status})`
            );
          }
        }
      } catch (e) {
        if (!cancelled) {
          setSectorError(e instanceof Error ? e.message : '行业周期加载失败');
        }
      } finally {
        if (!cancelled) setSectorLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [mode, sectorRange, activeSectorCode, cacheResetSeq]);

  // Filtered flow window for stock trace (always must compute hooks cleanly before early returns)
  const displayedFlow = useMemo(() => {
    const raw = stockTrace?.flow120d ?? [];
    if (raw.length === 0) return [] as Flow120dPoint[];
    const count =
      stockWindow === '20d' ? 20 : stockWindow === '60d' ? 60 : raw.length;
    const slice = raw.slice(-count);
    let cumM = 0;
    let cumS = 0;
    return slice.map((pt) => {
      cumM += pt.mainNetYi;
      cumS += pt.superLargeNetYi;
      return {
        ...pt,
        cumMainYi: Number(cumM.toFixed(2)),
        cumSuperYi: Number(cumS.toFixed(2)),
      };
    });
  }, [stockTrace, stockWindow]);

  if (mode === 'sector') {
    const allRanks = sectorTrace?.ranks ?? [];
    const ranks = sectorSearch.trim()
      ? allRanks.filter((r) =>
          r.name.toLowerCase().includes(sectorSearch.trim().toLowerCase())
        )
      : allRanks;
    const series = sectorTrace?.series ?? [];
    const activeRank = sectorTrace?.activeRank ?? null;

    const W = Math.max(400, sectorSvgSize.w);
    const H = Math.max(150, sectorSvgSize.h);
    const pL = 50;
    const pR = 50;
    const pT = 16;
    const pB = 22;
    const pW = W - pL - pR;
    const pH = H - pT - pB;

    const cumNets = series.map((s) => s.cumNetYi);
    const minN = cumNets.length ? Math.min(0, ...cumNets) : -10;
    const maxN = cumNets.length ? Math.max(0, ...cumNets) : 10;
    const spanN = maxN - minN || 1;
    const yNet = (v: number) => pT + pH - ((v - minN) / spanN) * pH;

    const pcts = series.map((s) => s.cumPricePct);
    const minP = pcts.length ? Math.min(0, ...pcts) : -5;
    const maxP = pcts.length ? Math.max(0, ...pcts) : 5;
    const spanP = maxP - minP || 1;
    const yPct = (v: number) => pT + pH - ((v - minP) / spanP) * pH;

    const maxAbsDay = Math.max(...series.map((s) => Math.abs(s.netYi)), 1);
    const xPt = (i: number) => pL + (i / Math.max(1, series.length - 1)) * pW;
    const zeroBarY = pT + pH * 0.72;
    const maxBarH = pH * 0.24;
    const barW = Math.max(
      1.8,
      Math.min(12, (pW / Math.max(1, series.length)) * 0.65)
    );
    const activePt =
      sectorHoverIdx !== null
        ? series[sectorHoverIdx]
        : series[series.length - 1];

    return (
      <div className="flex h-full min-h-0 flex-col gap-2.5 text-[13px]">
        <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5 whitespace-nowrap">
          <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-2">
            <Layers className="h-4 w-4 shrink-0 text-indigo-300" aria-hidden="true" />
            <h2 className="text-turbopack truncate text-[15px] font-bold">
              {allRanks.length || 48}行业五周期操盘手法与资金背离
            </h2>
            <TermTip
              term="五周期手法"
              desc="把各行业今日及近 1月/6月/1年/3年 的资金流入和涨幅做对比，识别是在悄悄吸筹还是拉高诱多。"
              tip="点击左侧5日轮动矩阵行或下方行业方阵即可实时切换 1月~3年 累计资金轨迹，并同步筛选下方季报重仓明细。"
              size="sm"
            />
          </div>

          <div className="bd-inset inline-flex shrink-0 flex-nowrap items-center gap-0.5 whitespace-nowrap rounded-lg border p-0.5 text-xs">
            {(
              [
                { id: '1d', label: '今日' },
                { id: '1m', label: '1月' },
                { id: '6m', label: '6月' },
                { id: '1y', label: '1年' },
                { id: '3y', label: '3年' },
              ] as { id: SectorTraceRange; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSectorRange(tab.id)}
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 font-semibold transition ${
                  sectorRange === tab.id
                    ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {sectorError && (
          <div className="shrink-0 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {sectorError}
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col gap-2.5">
          {/* Top Full-Width Hero: Cumulative Sector Flow & Price Trajectory + 4 Cycle KPIs */}
          <div className="bd-inset flex h-[255px] shrink-0 min-h-0 flex-col justify-between rounded-xl border p-2.5">
            <div className="shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Layers className="h-4 w-4 shrink-0 text-cyan-300" />
                  <span className="truncate text-sm font-bold text-white">
                    {sectorTrace?.activeName ?? '--'} · 累计主力与板块涨跌时间图
                  </span>
                </div>
                {activeRank && (
                  <span
                    className={`shrink-0 rounded border px-2 py-0.5 text-xs font-semibold ${
                      TACTIC_BADGE[activeRank.tacticStyle] ??
                      TACTIC_BADGE['多空震荡换手']
                    }`}
                  >
                    {activeRank.tacticStyle}
                  </span>
                )}
              </div>

              {/* Dedicated Fixed-Height Telemetry Strip (never wraps on hover) */}
              <div className="mt-1.5 flex h-7 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-white/[0.06] bg-[#0b0f17] px-2.5 font-mono text-xs tabular-nums">
                {activePt ? (
                  <>
                    <span className="shrink-0 font-semibold text-slate-200">
                      {activePt.date}
                    </span>
                    <span
                      className={`shrink-0 font-semibold ${
                        activePt.netYi >= 0 ? 'text-red-300' : 'text-emerald-300'
                      }`}
                    >
                      当日 {formatArrowYiSmart(activePt.netYi)}
                    </span>
                    <span
                      className={`shrink-0 font-bold ${
                        activePt.cumNetYi >= 0
                          ? 'text-rose-300'
                          : 'text-emerald-300'
                      }`}
                    >
                      累计 {formatArrowYiSmart(activePt.cumNetYi)}
                    </span>
                    <span
                      className={`shrink-0 font-semibold ${
                        activePt.cumPricePct > 0
                          ? 'text-red-300'
                          : activePt.cumPricePct < 0
                            ? 'text-emerald-300'
                            : 'text-slate-200'
                      }`}
                    >
                      累涨 {formatArrowPct(activePt.cumPricePct, 2)}
                    </span>
                  </>
                ) : (
                  <span className="text-slate-400">
                    移动鼠标查看板块逐日净流与累计涨跌
                  </span>
                )}
              </div>
            </div>

            <div
              ref={sectorSvgRef}
              className="mt-1.5 min-h-0 flex-1 flex items-center"
            >
              {series.length > 1 ? (
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="h-full w-full touch-pan-y overflow-visible select-none"
                  onMouseLeave={() => setSectorHoverIdx(null)}
                  onMouseMove={(e) =>
                    setSectorHoverIdx(
                      getSvgIndexFromClientX(
                        e.currentTarget,
                        e.clientX,
                        W,
                        pL,
                        pW,
                        series.length,
                        'round'
                      )
                    )
                  }
                >
                  <text
                    x={pL - 6}
                    y={pT + 9}
                    textAnchor="end"
                    fill="#fda4af"
                    fontSize="12"
                    className="font-mono"
                  >
                    {maxN.toFixed(0)}亿
                  </text>
                  <text
                    x={pL - 6}
                    y={pT + pH}
                    textAnchor="end"
                    fill="#6ee7b7"
                    fontSize="12"
                    className="font-mono"
                  >
                    {minN.toFixed(0)}亿
                  </text>
                  <text
                    x={W - pR + 6}
                    y={pT + 9}
                    textAnchor="start"
                    fill="#67e8f9"
                    fontSize="12"
                    className="font-mono"
                  >
                    {maxP >= 0 ? '+' : ''}
                    {maxP.toFixed(1)}%
                  </text>
                  <text
                    x={W - pR + 6}
                    y={pT + pH}
                    textAnchor="start"
                    fill="#cbd5e1"
                    fontSize="12"
                    className="font-mono"
                  >
                    {minP.toFixed(1)}%
                  </text>

                  <line
                    x1={pL}
                    y1={yNet(0)}
                    x2={W - pR}
                    y2={yNet(0)}
                    stroke="#475569"
                    strokeDasharray="3 3"
                  />

                  {series.map((s, i) => {
                    const h = Math.max(
                      1.5,
                      (Math.abs(s.netYi) / maxAbsDay) * maxBarH
                    );
                    const y = s.netYi >= 0 ? zeroBarY - h : zeroBarY;
                    return (
                      <rect
                        key={s.date}
                        x={xPt(i) - barW / 2}
                        y={y}
                        width={barW}
                        height={h}
                        fill={s.netYi >= 0 ? '#f43f5e' : '#10b981'}
                        opacity={sectorHoverIdx === i ? 0.98 : 0.65}
                      />
                    );
                  })}

                  <path
                    d={series
                      .map(
                        (s, i) =>
                          `${i === 0 ? 'M' : 'L'} ${xPt(i).toFixed(1)} ${yPct(
                            s.cumPricePct
                          ).toFixed(1)}`
                      )
                      .join(' ')}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                  />

                  <path
                    d={series
                      .map(
                        (s, i) =>
                          `${i === 0 ? 'M' : 'L'} ${xPt(i).toFixed(1)} ${yNet(
                            s.cumNetYi
                          ).toFixed(1)}`
                      )
                      .join(' ')}
                    fill="none"
                    stroke="#fb7185"
                    strokeWidth={2.5}
                  />

                  {[0, Math.floor((series.length - 1) / 2), series.length - 1].map(
                    (idx) => (
                      <text
                        key={idx}
                        x={xPt(idx)}
                        y={H - 4}
                        textAnchor={
                          idx === 0
                            ? 'start'
                            : idx === series.length - 1
                              ? 'end'
                              : 'middle'
                        }
                        fill="#cbd5e1"
                        fontSize="12"
                        className="font-mono"
                      >
                        {series[idx]?.date}
                      </text>
                    )
                  )}

                  {sectorHoverIdx !== null && series[sectorHoverIdx] && (
                    <line
                      x1={xPt(sectorHoverIdx)}
                      y1={pT}
                      x2={xPt(sectorHoverIdx)}
                      y2={pT + pH}
                      stroke="#e2e8f0"
                      strokeDasharray="3 3"
                    />
                  )}
                </svg>
              ) : (
                <div className="flex w-full items-center justify-center text-slate-300">
                  {sectorLoading ? '加载时间图中...' : '暂无板块历史走势'}
                </div>
              )}
            </div>

            {activeRank && (
              <div className="mt-1.5 grid shrink-0 grid-cols-2 gap-1.5 border-t border-slate-700/70 pt-1.5 font-mono text-xs tabular-nums sm:grid-cols-4">
                {[
                  { label: '近1月', net: activeRank.net1mYi, ret: activeRank.ret1mPct },
                  { label: '近6月', net: activeRank.net6mYi, ret: activeRank.ret6mPct },
                  { label: '近1年', net: activeRank.net1yYi, ret: activeRank.ret1yPct },
                  { label: '近3年', net: activeRank.net3yYi, ret: activeRank.ret3yPct },
                ].map((box) => (
                  <div
                    key={box.label}
                    className={`rounded-lg border px-2 py-1 ${
                      box.net >= 0
                        ? 'border-red-500/20 bg-[#101520]'
                        : 'border-emerald-500/20 bg-[#101520]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span className="font-sans">{box.label}</span>
                      <span
                        className={
                          box.ret > 0
                            ? 'text-red-300'
                            : box.ret < 0
                              ? 'text-emerald-300'
                              : 'text-slate-300'
                        }
                      >
                        {formatArrowPct(box.ret, 1)}
                      </span>
                    </div>
                    <div
                      className={`mt-0.5 text-xs font-bold ${
                        box.net >= 0 ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {formatArrowYiSmart(box.net)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Bottom: Full 48-Sector Ranked Bento Grid + Search */}
          <div className="bd-inset flex h-[260px] min-h-0 flex-col rounded-xl border p-2.5 xl:h-auto xl:flex-1">
            <div className="relative mb-2 shrink-0">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-300" />
              <input
                type="text"
                value={sectorSearch}
                onChange={(e) => setSectorSearch(e.target.value)}
                placeholder="筛选48行业（如：半导体、银行、酿酒）..."
                className="w-full rounded-lg border border-slate-600/80 bg-[#0b0f17] py-1.5 pr-3 pl-8 text-xs text-white placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
              {sectorLoading && ranks.length === 0 ? (
                <div className="flex h-full items-center justify-center gap-2 text-slate-300">
                  <Activity className="h-4 w-4 animate-spin text-cyan-400" />
                  <span>正在拉取48全行业 3 年资金历史...</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {ranks.map((r) => {
                    const isActive = r.code === (sectorTrace?.activeCode ?? '');
                    const netVal =
                      sectorRange === '1d'
                        ? r.todayNetYi
                        : sectorRange === '1m'
                          ? r.net1mYi
                          : sectorRange === '6m'
                            ? r.net6mYi
                            : sectorRange === '1y'
                              ? r.net1yYi
                              : r.net3yYi;
                    const retVal =
                      sectorRange === '1d'
                        ? r.todayPct
                        : sectorRange === '1m'
                          ? r.ret1mPct
                          : sectorRange === '6m'
                            ? r.ret6mPct
                            : sectorRange === '1y'
                              ? r.ret1yPct
                              : r.ret3yPct;
                    const posRatio =
                      sectorRange === '3y'
                        ? r.posDaysRatio3yPct
                        : sectorRange === '1y'
                          ? r.posDaysRatio1yPct
                          : sectorRange === '6m'
                            ? r.posDaysRatio6mPct
                            : r.posDaysRatio1mPct;

                    const shortTactic =
                      r.tacticStyle === '阶梯建仓吸筹'
                        ? '吸筹'
                        : r.tacticStyle === '底部回补蓄势'
                          ? '回补'
                          : r.tacticStyle === '脉冲诱多派发'
                            ? '诱多'
                            : r.tacticStyle === '持续失血阴跌'
                              ? '失血'
                              : '震荡';

                    const fiveCells = [
                      { k: '今', v: r.todayNetYi },
                      { k: '1月', v: r.net1mYi },
                      { k: '6月', v: r.net6mYi },
                      { k: '1年', v: r.net1yYi },
                      { k: '3年', v: r.net3yYi },
                    ];

                    return (
                      <button
                        key={r.code}
                        type="button"
                        title={`${r.name} · ${r.tacticStyle} | 正流天占比 ${posRatio}%`}
                        onClick={() => selectSectorCode(r.code, r.name)}
                        className={`flex w-full flex-col justify-between gap-1 rounded-lg border p-2 text-left transition ${
                          isActive
                            ? 'border-cyan-400/70 bg-cyan-500/15 shadow-sm ring-1 ring-cyan-400/30'
                            : netVal >= 0
                              ? 'border-red-500/20 bg-[#101520] hover:border-red-400/50 hover:bg-[#151c2a]'
                              : 'border-emerald-500/20 bg-[#101520] hover:border-emerald-400/50 hover:bg-[#151c2a]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-[12px] font-bold text-white">
                            {r.name}
                          </span>
                          <span
                            className={`shrink-0 font-mono text-xs font-bold tabular-nums ${
                              netVal >= 0 ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {formatArrowYiSmart(netVal)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-1 text-xs">
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-semibold leading-none ${
                              TACTIC_BADGE[r.tacticStyle] ??
                              TACTIC_BADGE['多空震荡换手']
                            }`}
                          >
                            {shortTactic}
                          </span>
                          <span
                            className={`font-mono font-semibold tabular-nums ${
                              retVal > 0
                                ? 'text-red-300'
                                : retVal < 0
                                  ? 'text-emerald-300'
                                  : 'text-slate-300'
                            }`}
                          >
                            {formatArrowPct(retVal, 1)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-1.5 pt-0.5">
                          <div
                            className="flex flex-1 items-center gap-0.5"
                            title={fiveCells
                              .map((c) => `${c.k}:${formatArrowYiSmart(c.v)}`)
                              .join(' | ')}
                          >
                            {fiveCells.map((c) => (
                              <span
                                key={c.k}
                                className={`h-1.5 flex-1 rounded-[2px] ${
                                  c.v > 0
                                    ? 'bg-red-500/85'
                                    : c.v < 0
                                      ? 'bg-emerald-500/80'
                                      : 'bg-slate-700'
                                }`}
                              />
                            ))}
                          </div>
                          <span className="shrink-0 font-mono text-xs text-slate-400 tabular-nums">
                            {posRatio}%
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---- Mode: Stock / LHB / National Team / Block Trade Trace ----
  const flow = displayedFlow;
  const stats = stockTrace?.flowStats;
  const verdict = stockTrace?.traceVerdict;
  const price3y = stockTrace?.priceHistory3y ?? [];
  const blockTrades = stockTrace?.blockTrades ?? [];
  const lhb = stockTrace?.lhbSummary;
  const nat = stockTrace?.nationalSummary;
  const quarters = nat?.quarters ?? [];

  const stockProjection = (() => {
    if (!stockTrace || !stats || stockTrace.price <= 0) return null;
    const f120 = stockTrace.flow120d ?? [];
    const last5 = f120.slice(-5);
    const last20 = f120.slice(-20);
    const latestClose = stockTrace.price;
    const base5 = last5.length > 0 ? last5[0].close : 0;
    const base20 = last20.length > 0 ? last20[0].close : 0;
    const ret5dPct =
      base5 > 0 ? Number((((latestClose - base5) / base5) * 100).toFixed(2)) : null;
    const ret20dPct =
      base20 > 0 ? Number((((latestClose - base20) / base20) * 100).toFixed(2)) : null;
    const net5dSuperYi = last5.reduce((s, p) => s + (p.superLargeNetYi || 0), 0);
    const closes20 = last20.map((p) => p.close).filter((c) => c > 0);
    const avg20Close =
      closes20.length > 0
        ? closes20.reduce((s, c) => s + c, 0) / closes20.length
        : stats.estCost20d ?? latestClose;
    const high20 = closes20.length > 0 ? Math.max(...closes20) : latestClose;
    const low20 = closes20.length > 0 ? Math.min(...closes20) : latestClose;

    return evaluateStockTrendProjection({
      latestPrice: latestClose,
      changePct: stockTrace.changePct,
      ret5dPct,
      ret20dPct,
      net5dMainYi: stats.net5dMainYi,
      net5dSuperYi,
      net20dMainYi: stats.net20dMainYi,
      tacticPattern: verdict?.phaseTag,
      levels20d: {
        avg20Close: Number(avg20Close.toFixed(2)),
        high20: Number(high20.toFixed(2)),
        low20: Number(low20.toFixed(2)),
      },
      marketContext,
    });
  })();

  const is3yMode = stockWindow === '3y';
  const W = Math.max(500, stockSvgSize.w);
  const H = Math.max(200, stockSvgSize.h);
  const pL = 56;
  const pR = 56;
  const pT = 16;
  const pB = 24;
  const pW = W - pL - pR;
  const pH = H - pT - pB;

  const closes = is3yMode
    ? price3y.map((p) => p.close).filter((c) => c > 0)
    : flow.map((f) => f.close).filter((c) => c > 0);
  if (!is3yMode && stats?.estCost120d && stats.estCost120d > 0) {
    closes.push(stats.estCost120d);
  }
  const minC = closes.length ? Math.min(...closes) * 0.97 : 0;
  const maxC = closes.length ? Math.max(...closes) * 1.03 : 10;
  const spanC = maxC - minC || 1;
  const hasTurnBars3y = price3y.some((p) => p.turnoverYi > 0);
  const priceH = is3yMode ? (hasTurnBars3y ? pH * 0.72 : pH * 0.94) : pH * 0.56;
  const yClose = (c: number) => pT + priceH - ((c - minC) / spanC) * priceH;

  const cumMains = flow.map((f) => f.cumMainYi);
  const minM = cumMains.length ? Math.min(0, ...cumMains) : -1;
  const maxM = cumMains.length ? Math.max(0, ...cumMains) : 1;
  const spanM = maxM - minM || 1;
  const flowTop = pT + priceH + 10;
  const flowH = pH - priceH - 10;
  const yCumM = (v: number) => flowTop + flowH - ((v - minM) / spanM) * flowH;

  const maxDayM = Math.max(...flow.map((f) => Math.abs(f.mainNetYi)), 0.1);
  const xFlow = (i: number) => pL + (i / Math.max(1, flow.length - 1)) * pW;
  const fBarW = Math.max(
    1.8,
    Math.min(10, (pW / Math.max(1, flow.length)) * 0.65)
  );
  const zeroFlowY = flowTop + flowH * 0.55;
  const activeFlowPt =
    stockHoverIdx !== null ? flow[stockHoverIdx] : flow[flow.length - 1];

  const x3y = (i: number) => pL + (i / Math.max(1, price3y.length - 1)) * pW;
  const maxTurn3y = Math.max(...price3y.map((p) => p.turnoverYi), 1);
  const active3yPt =
    stockHoverIdx !== null ? price3y[stockHoverIdx] : price3y[price3y.length - 1];

  // Buy vs sell ratio bar calculation
  const grossBuy = verdict?.grossBuy120Yi ?? 0;
  const grossSell = verdict?.grossSell120Yi ?? 0;
  const grossTotal = grossBuy + grossSell;
  const buySharePct =
    grossTotal > 0 ? Math.round((grossBuy / grossTotal) * 100) : 50;

  // National Team multi-quarter SVG dimensions
  const nW = 460;
  const nH = 122;
  const npL = 42;
  const npR = 14;
  const npT = 14;
  const npB = 20;
  const npW = nW - npL - npR;
  const npH = nH - npT - npB;
  const maxQHold = Math.max(...quarters.map((q) => q.totalHoldWan), 1);
  const nSlotW = quarters.length > 0 ? npW / quarters.length : npW;
  const nBarW = Math.max(4, Math.min(20, nSlotW * 0.66));
  const hoveredQuarter =
    natHoverIdx !== null ? quarters[natHoverIdx] : quarters[quarters.length - 1];

  const vTone = verdictTone(verdict?.phaseTag ?? '');

  return (
    <div className={embedded ? 'space-y-3.5 text-[13px]' : 'mt-3 space-y-3.5 text-[13px]'}>
      {/* Top Quick-Pick & Search Bar */}
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-300">快速溯源:</span>
            {quickCandidates.map((c) => {
              const active = c.tsCode === activeTsCode;
              return (
                <button
                  key={c.tsCode}
                  type="button"
                  onClick={() => selectStockCode(c.tsCode)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                    active
                      ? 'border-indigo-400/60 bg-[#1a2234] text-white shadow-sm'
                      : 'border-slate-700/80 bg-[#131822] text-slate-200 hover:border-indigo-400/40 hover:bg-[#19202e]'
                  }`}
                >
                  <span className="font-semibold">{c.name}</span>
                  <span className="rounded bg-[#0b0f17] px-1 py-0.5 text-xs font-medium text-indigo-200">
                    {c.tag}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative flex flex-wrap items-center gap-2">
            <div ref={searchWrapRef} className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-300" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => {
                  setSearchQ(e.target.value);
                  if (!e.target.value.trim()) setSuggestions([]);
                }}
                placeholder="输入代码/名称溯源..."
                className="w-56 rounded-lg border border-slate-700/80 bg-[#131822] py-1.5 pr-3 pl-8 text-xs text-white placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none"
              />
              {suggestions.length > 0 && (
                <div className="absolute right-0 z-30 mt-1 w-68 rounded-xl border border-slate-700 bg-[#10141d] p-1.5 shadow-2xl">
                  {suggestions.map((s) => (
                    <button
                      key={s.tsCode}
                      type="button"
                      onClick={() => {
                        selectStockCode(s.tsCode);
                        setSearchQ('');
                        setSuggestions([]);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[#1a2234]"
                    >
                      <span className="font-semibold text-white">{s.name}</span>
                      <span className="font-mono text-slate-300">{s.tsCode}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onOpenDeepStock(activeTsCode)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-400/45 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-500/25"
            >
              <span>完整体检 / 推演筹码弹窗</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Crystal-Clear "一目了然" Trace Narrative Banner */}
      {stockError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {stockError}
        </div>
      )}
      {verdict && (
        <div
          className={`bd-inset rounded-xl border p-3.5 ${vTone.border}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold text-white">
                  {stockTrace?.name ?? activeTsCode}
                </span>
                <span className="font-mono text-xs text-slate-300">
                  {activeTsCode} · ¥{stockTrace?.price.toFixed(2)}{' '}
                  <span
                    className={
                      (stockTrace?.changePct ?? 0) > 0
                        ? 'font-semibold text-red-400'
                        : (stockTrace?.changePct ?? 0) < 0
                          ? 'font-semibold text-emerald-400'
                          : 'text-slate-300'
                    }
                  >
                    ({formatArrowPct(stockTrace?.changePct ?? 0, 2)})
                  </span>
                </span>
                <span
                  className={`rounded-md border px-2 py-0.5 text-xs font-bold ${vTone.badge}`}
                >
                  筹码结论：{verdict.phaseTag}
                </span>
              </div>
              <p className="text-[13.5px] leading-relaxed text-slate-100">
                {verdict.headline}
              </p>
            </div>

            {/* Buy vs Sell & 3Y Position Visual Bars */}
            <div className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2 lg:w-[440px]">
              <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="font-semibold text-red-300">
                    120日买 {grossBuy.toFixed(1)}亿
                  </span>
                  <span className="font-bold text-white">
                    留存 {verdict.retentionPct >= 0 ? '+' : ''}
                    {verdict.retentionPct}%
                  </span>
                  <span className="font-semibold text-emerald-300">
                    卖 {grossSell.toFixed(1)}亿
                  </span>
                </div>
                <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-red-500 transition-all"
                    style={{ width: `${buySharePct}%` }}
                  />
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${100 - buySharePct}%` }}
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-700/80 bg-[#0b0f17] px-3 py-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-slate-300">
                    3年低 ¥{verdict.low3y?.toFixed(1) ?? '--'}
                  </span>
                  <span className="font-bold text-cyan-200">
                    现价分位 {verdict.pricePos3yPct ?? '--'}%
                  </span>
                  <span className="text-slate-300">
                    高 ¥{verdict.high3y?.toFixed(1) ?? '--'}
                  </span>
                </div>
                <div className="relative mt-1.5 h-2 w-full rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-cyan-400 to-rose-500"
                    style={{ width: `${verdict.pricePos3yPct ?? 0}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4 High-Contrast KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="bd-inset rounded-xl border px-3.5 py-2.5">
          <div className="text-xs font-medium text-slate-300">
            近120日主力净买卖（{stockTrace?.name ?? activeTsCode}）
          </div>
          <div className="mt-1.5 flex items-baseline justify-between font-mono">
            <strong
              className={`text-lg font-bold ${
                (stats?.net120dMainYi ?? 0) >= 0
                  ? 'text-red-400'
                  : 'text-emerald-400'
              }`}
            >
              {stats ? formatArrowYiSmart(stats.net120dMainYi) : '--'}
            </strong>
            <span className="text-xs font-semibold text-slate-200">
              买{stats?.inflowDays ?? '--'}天 / 卖{stats?.outflowDays ?? '--'}天
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-300">
            当前连
            {stats && stats.currentStreakDays > 0
              ? `买 ${stats.currentStreakDays} 天`
              : stats && stats.currentStreakDays < 0
                ? `卖 ${Math.abs(stats.currentStreakDays)} 天`
                : '平衡'}{' '}
            · 20日 {stats ? formatArrowYiSmart(stats.net20dMainYi) : '--'}
          </div>
        </div>

        <div className="bd-inset rounded-xl border px-3.5 py-2.5">
          <div className="text-xs font-medium text-slate-300">
            主力建仓估算成本 vs 现价乖离
          </div>
          <div className="mt-1.5 flex items-baseline justify-between font-mono">
            <strong className="text-lg font-bold text-amber-300">
              {stats?.estCost120d ? `¥${stats.estCost120d.toFixed(2)}` : '--'}
            </strong>
            <span
              className={`text-xs font-bold ${
                (stats?.costDev120Pct ?? 0) >= 20
                  ? 'text-amber-300'
                  : (stats?.costDev120Pct ?? 0) <= -8
                    ? 'text-cyan-200'
                    : 'text-slate-100'
              }`}
            >
              现价偏离{' '}
              {stats?.costDev120Pct !== null &&
              stats?.costDev120Pct !== undefined
                ? `${stats.costDev120Pct >= 0 ? '+' : ''}${stats.costDev120Pct}%`
                : '--'}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-300">
            20日成本 {stats?.estCost20d ? `¥${stats.estCost20d.toFixed(2)}` : '--'} ·{' '}
            {(stats?.costDev120Pct ?? 0) >= 20
              ? '获利丰厚防派发'
              : (stats?.costDev120Pct ?? 0) <= -5
                ? '回踩主力成本下方'
                : '贴近主力成本区'}
          </div>
        </div>

        <div className="bd-inset rounded-xl border px-3.5 py-2.5">
          <div className="text-xs font-medium text-slate-300">
            龙虎榜席位画像（最深回溯近60次）
          </div>
          <div className="mt-1.5 flex items-baseline justify-between font-mono">
            <strong className="text-lg font-bold text-white">
              上榜 {lhb?.appearancesCount ?? 0} 次
            </strong>
            <span className="text-xs font-bold text-rose-300">
              机构{' '}
              {lhb
                ? `${lhb.categoryTotals.instWan >= 0 ? '+' : ''}${lhb.categoryTotals.instWan}万`
                : '--'}
            </span>
          </div>
          <div className="mt-1 truncate text-xs text-slate-300">
            游资 {lhb?.categoryTotals.hotMoneyWan ?? 0}万 · 拉萨散户{' '}
            <span
              className={
                (lhb?.categoryTotals.lasaWan ?? 0) > 2000
                  ? 'font-semibold text-emerald-300'
                  : 'text-slate-200'
              }
            >
              {lhb?.categoryTotals.lasaWan ?? 0}万
            </span>
          </div>
        </div>

        <div className="bd-inset rounded-xl border px-3.5 py-2.5">
          <div className="text-xs font-medium text-slate-300">
            国家队季报持仓溯源（官方十大流通）
          </div>
          <div className="mt-1.5 flex items-baseline justify-between font-mono">
            <strong className="text-lg font-bold text-purple-200">
              {nat && nat.quartersHeld > 0
                ? `已持 ${nat.quartersHeld} 季 (约${nat.approxDaysHeld}天)`
                : '未入季报前十'}
            </strong>
            <span className="text-xs font-bold text-slate-100">
              {nat && nat.latestMvYi > 0 ? `${nat.latestMvYi.toFixed(1)}亿` : '--'}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-300">
            {nat?.firstEntryPeriod
              ? `首现 ${nat.firstEntryPeriod} → ${nat.latestPeriod}`
              : '属于主力/游资主导交易标的'}
          </div>
        </div>
      </div>

      {/* Single-Stock 1~5D Trend Projection & Market-Linkage Pre-Judgment */}
      {stockProjection && (
        <div className="rounded-xl border border-indigo-500/35 bg-[#0e182e] p-3.5 shadow-inner">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-indigo-400/50 bg-indigo-500/20 px-2 py-0.5 text-xs font-bold text-indigo-100">
                未来 1~5 日走势推演 × 大盘联动预判
              </span>
              <span
                className={`rounded-md border px-2 py-0.5 text-xs font-bold ${
                  stockProjection.tone === 'rose'
                    ? 'border-rose-400/50 bg-rose-500/20 text-rose-100'
                    : stockProjection.tone === 'emerald'
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                      : stockProjection.tone === 'cyan'
                        ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                        : 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                }`}
              >
                {stockProjection.stanceBadge}
              </span>
              <span
                className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${
                  stockProjection.marketCouplingBadge.includes('逆势')
                    ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                    : stockProjection.marketCouplingBadge.includes('承压') ||
                        stockProjection.marketCouplingBadge.includes('诱多')
                      ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                      : 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
                }`}
              >
                {stockProjection.marketCouplingBadge}
              </span>
            </div>
          </div>

          <p className="mt-2 text-xs leading-relaxed text-slate-200">
            <strong className="text-indigo-200">【大盘联动】</strong>
            {stockProjection.marketCouplingText}
          </p>

          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/25 px-2.5 py-1.5">
              <div className="text-xs text-emerald-200/80">破位防守线</div>
              <div className="font-mono text-sm font-bold text-emerald-300">
                {stockProjection.priceLadder.defensePrice.toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg border border-cyan-500/35 bg-cyan-950/25 px-2.5 py-1.5">
              <div className="text-xs text-cyan-200/80">强支撑/成本锚</div>
              <div className="font-mono text-sm font-bold text-cyan-200">
                {stockProjection.priceLadder.supportPrice.toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-500/40 bg-slate-900/80 px-2.5 py-1.5">
              <div className="text-xs text-slate-300">当前基准价</div>
              <div className="font-mono text-sm font-bold text-white">
                {stockProjection.priceLadder.currentPrice.toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 px-2.5 py-1.5">
              <div className="text-xs text-amber-200/80">放量突破触发</div>
              <div className="font-mono text-sm font-bold text-amber-200">
                {stockProjection.priceLadder.breakoutPrice.toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg border border-rose-500/35 bg-rose-950/25 px-2.5 py-1.5">
              <div className="text-xs text-rose-200/80">第一目标/压力</div>
              <div className="font-mono text-sm font-bold text-rose-300">
                {stockProjection.priceLadder.targetPrice.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-3">
            {stockProjection.scenarios.map((sc) => {
              const toneCls =
                sc.tone === 'rose'
                  ? 'border-rose-500/35 bg-rose-950/20 text-rose-100'
                  : sc.tone === 'emerald'
                    ? 'border-emerald-500/35 bg-emerald-950/20 text-emerald-100'
                    : 'border-cyan-500/35 bg-cyan-950/20 text-cyan-100';
              return (
                <div key={sc.key} className={`rounded-lg border px-2.5 py-2 ${toneCls}`}>
                  <div className="flex items-center justify-between gap-2 text-xs font-bold">
                    <span>{sc.title}</span>
                    <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-xs">
                      {sc.probPct}%
                    </span>
                  </div>
                  <div className="mt-1 text-xs leading-snug text-slate-300">
                    触发: {sc.triggerCondition}
                  </div>
                  <div className="mt-0.5 text-xs leading-snug text-slate-200">
                    {sc.expectedPath}
                  </div>
                  <div className="mt-1 text-xs font-semibold text-white/95">
                    策略: {sc.actionRule}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Multi-Horizon Stock Trajectory Chart (20D / 60D / 120D / 3Y Price) */}
      <div className="bd-inset rounded-xl border p-3.5">
        <div className="flex flex-nowrap items-center justify-between gap-2 whitespace-nowrap">
          <div className="flex min-w-0 items-center gap-2">
            <TrendingUp className="h-4 w-4 shrink-0 text-cyan-300" />
            <span className="text-turbopack truncate text-sm font-bold">
              {is3yMode
                ? '近3年（750个交易日）股价走势与国家队季度落点'
                : '主力买入/卖出时间图 & 估算建仓成本线'}
            </span>
            {stockLoading && (
              <Activity className="h-4 w-4 shrink-0 animate-spin text-cyan-400" />
            )}
          </div>

          <div className="inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border border-slate-700 bg-[#0b0f17] p-0.5 text-xs">
            {(
              [
                { id: '20d', label: '20日' },
                { id: '60d', label: '60日' },
                { id: '120d', label: '120日' },
                { id: '3y', label: '3年股价' },
              ] as { id: StockChartWindow; label: string }[]
            ).map((wTab) => (
              <button
                key={wTab.id}
                type="button"
                onClick={() => {
                  setStockWindow(wTab.id);
                  setStockHoverIdx(null);
                }}
                className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 font-semibold transition ${
                  stockWindow === wTab.id
                    ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {wTab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Dedicated Fixed-Height Telemetry Strip (strictly single-line, zero height jump on mousemove) */}
        <div className="mt-2 flex h-8 flex-nowrap items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border border-white/[0.06] bg-[#0b0f17] px-3 font-mono text-xs tabular-nums">
          {!is3yMode ? (
            activeFlowPt ? (
              <>
                <span className="inline-block w-[78px] shrink-0 font-semibold text-slate-200">
                  {activeFlowPt.date}
                </span>
                <span className="inline-block min-w-[74px] shrink-0 font-semibold text-white">
                  ¥{activeFlowPt.close.toFixed(2)}
                </span>
                <span
                  className={`inline-block min-w-[104px] shrink-0 font-semibold ${
                    activeFlowPt.mainNetYi >= 0
                      ? 'text-red-300'
                      : 'text-emerald-300'
                  }`}
                >
                  当日 {formatArrowYiSmart(activeFlowPt.mainNetYi)}
                </span>
                <span className="inline-block min-w-[128px] shrink-0 font-bold text-cyan-200">
                  区间累计 {formatArrowYiSmart(activeFlowPt.cumMainYi)}
                </span>
              </>
            ) : (
              <span className="text-slate-400">
                移动鼠标查看逐日主力买卖与区间累计净流
              </span>
            )
          ) : active3yPt ? (
            <>
              <span className="inline-block w-[78px] shrink-0 font-semibold text-slate-200">
                {active3yPt.date}
              </span>
              <span className="inline-block min-w-[74px] shrink-0 font-bold text-white">
                ¥{active3yPt.close.toFixed(2)}
              </span>
              <span className="inline-block min-w-[112px] shrink-0 text-cyan-200">
                成交 {active3yPt.turnoverYi.toFixed(2)}亿
              </span>
            </>
          ) : (
            <span className="text-slate-400">
              移动鼠标查看近3年每日收盘价与成交额
            </span>
          )}
        </div>

        <div ref={stockSvgRef} className="mt-2.5 h-[245px] w-full">
          {!is3yMode && flow.length > 1 ? (
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-full w-full touch-pan-y overflow-visible select-none"
              onMouseLeave={() => setStockHoverIdx(null)}
              onMouseMove={(e) =>
                setStockHoverIdx(
                  getSvgIndexFromClientX(
                    e.currentTarget,
                    e.clientX,
                    W,
                    pL,
                    pW,
                    flow.length,
                    'round'
                  )
                )
              }
            >
              <text
                x={pL - 6}
                y={pT + 9}
                textAnchor="end"
                fill="#f8fafc"
                fontSize="12"
                className="font-mono"
              >
                {maxC.toFixed(1)}
              </text>
              <text
                x={pL - 6}
                y={pT + priceH}
                textAnchor="end"
                fill="#cbd5e1"
                fontSize="12"
                className="font-mono"
              >
                {minC.toFixed(1)}
              </text>
              <text
                x={W - pR + 6}
                y={flowTop + 10}
                textAnchor="start"
                fill="#67e8f9"
                fontSize="12"
                className="font-mono"
              >
                {maxM.toFixed(1)}亿
              </text>
              <text
                x={W - pR + 6}
                y={flowTop + flowH}
                textAnchor="start"
                fill="#6ee7b7"
                fontSize="12"
                className="font-mono"
              >
                {minM.toFixed(1)}亿
              </text>

              {stats?.estCost120d && (
                <>
                  <line
                    x1={pL}
                    y1={yClose(stats.estCost120d)}
                    x2={W - pR}
                    y2={yClose(stats.estCost120d)}
                    stroke="#fbbf24"
                    strokeDasharray="4 3"
                    strokeWidth={1.3}
                    opacity={0.9}
                  />
                  <text
                    x={pL + 6}
                    y={Math.max(pT + 12, yClose(stats.estCost120d) - 5)}
                    fill="#fde68a"
                    fontSize="12"
                    fontWeight="600"
                    className="font-mono"
                  >
                    120日建仓均线 ¥{stats.estCost120d.toFixed(2)}
                  </text>
                </>
              )}

              <path
                d={flow
                  .map((f, i) =>
                    f.close > 0
                      ? `${i === 0 ? 'M' : 'L'} ${xFlow(i).toFixed(1)} ${yClose(
                          f.close
                        ).toFixed(1)}`
                      : ''
                  )
                  .filter(Boolean)
                  .join(' ')}
                fill="none"
                stroke="#f8fafc"
                strokeWidth={2}
              />

              <line
                x1={pL}
                y1={zeroFlowY}
                x2={W - pR}
                y2={zeroFlowY}
                stroke="#475569"
                strokeDasharray="3 3"
              />

              {flow.map((f, i) => {
                const bh = Math.max(
                  2,
                  (Math.abs(f.mainNetYi) / maxDayM) * (flowH * 0.44)
                );
                const by = f.mainNetYi >= 0 ? zeroFlowY - bh : zeroFlowY;
                return (
                  <rect
                    key={f.date}
                    x={xFlow(i) - fBarW / 2}
                    y={by}
                    width={fBarW}
                    height={bh}
                    fill={f.mainNetYi >= 0 ? '#f43f5e' : '#10b981'}
                    opacity={stockHoverIdx === i ? 1 : 0.72}
                  />
                );
              })}

              <path
                d={flow
                  .map(
                    (f, i) =>
                      `${i === 0 ? 'M' : 'L'} ${xFlow(i).toFixed(1)} ${yCumM(
                        f.cumMainYi
                      ).toFixed(1)}`
                  )
                  .join(' ')}
                fill="none"
                stroke="#38bdf8"
                strokeWidth={2.3}
              />

              {[0, Math.floor((flow.length - 1) / 2), flow.length - 1].map(
                (idx) => (
                  <text
                    key={idx}
                    x={xFlow(idx)}
                    y={H - 4}
                    textAnchor={
                      idx === 0
                        ? 'start'
                        : idx === flow.length - 1
                          ? 'end'
                          : 'middle'
                    }
                    fill="#cbd5e1"
                    fontSize="12"
                    className="font-mono"
                  >
                    {flow[idx]?.date}
                  </text>
                )
              )}

              {stockHoverIdx !== null && flow[stockHoverIdx] && (
                <line
                  x1={xFlow(stockHoverIdx)}
                  y1={pT}
                  x2={xFlow(stockHoverIdx)}
                  y2={pT + pH}
                  stroke="#e2e8f0"
                  strokeDasharray="3 3"
                />
              )}
            </svg>
          ) : is3yMode && price3y.length > 1 ? (
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-full w-full touch-pan-y overflow-visible select-none"
              onMouseLeave={() => setStockHoverIdx(null)}
              onMouseMove={(e) =>
                setStockHoverIdx(
                  getSvgIndexFromClientX(
                    e.currentTarget,
                    e.clientX,
                    W,
                    pL,
                    pW,
                    price3y.length,
                    'round'
                  )
                )
              }
            >
              <text
                x={pL - 6}
                y={pT + 9}
                textAnchor="end"
                fill="#fda4af"
                fontSize="12"
                className="font-mono"
              >
                {maxC.toFixed(1)}
              </text>
              <text
                x={pL - 6}
                y={pT + priceH}
                textAnchor="end"
                fill="#6ee7b7"
                fontSize="12"
                className="font-mono"
              >
                {minC.toFixed(1)}
              </text>

              {hasTurnBars3y &&
                price3y.map((pt, i) => {
                  const tH = Math.max(
                    1.5,
                    (pt.turnoverYi / maxTurn3y) * (pH * 0.22)
                  );
                  const bw = Math.max(1.5, (pW / price3y.length) * 0.68);
                  return (
                    <rect
                      key={pt.date}
                      x={x3y(i) - bw / 2}
                      y={pT + pH - tH}
                      width={bw}
                      height={tH}
                      fill="#38bdf8"
                      opacity={stockHoverIdx === i ? 0.95 : 0.45}
                    />
                  );
                })}

              <path
                d={price3y
                  .map(
                    (pt, i) =>
                      `${i === 0 ? 'M' : 'L'} ${x3y(i).toFixed(1)} ${yClose(
                        pt.close
                      ).toFixed(1)}`
                  )
                  .join(' ')}
                fill="none"
                stroke="#f8fafc"
                strokeWidth={2.2}
              />

              {/* Overlay National Team Quarterly Entry/Add/Trim dots on 3Y Price Curve */}
              {quarters.map((q) => {
                const nearestIdx = price3y.findIndex((pt) => pt.date >= q.period);
                const idx =
                  nearestIdx >= 0 ? nearestIdx : price3y.length - 1;
                const pt = price3y[idx];
                if (!pt) return null;
                const dotColor =
                  q.deltaWan > 0
                    ? '#f43f5e'
                    : q.deltaWan < 0
                      ? '#10b981'
                      : '#c084fc';
                return (
                  <circle
                    key={`qdot-${q.period}`}
                    cx={x3y(idx)}
                    cy={yClose(pt.close)}
                    r={4.2}
                    fill={dotColor}
                    stroke="#0d1424"
                    strokeWidth={1.4}
                  />
                );
              })}

              {[0, Math.floor((price3y.length - 1) / 2), price3y.length - 1].map(
                (idx) => (
                  <text
                    key={idx}
                    x={x3y(idx)}
                    y={H - 4}
                    textAnchor={
                      idx === 0
                        ? 'start'
                        : idx === price3y.length - 1
                          ? 'end'
                          : 'middle'
                    }
                    fill="#cbd5e1"
                    fontSize="12"
                    className="font-mono"
                  >
                    {price3y[idx]?.date}
                  </text>
                )
              )}

              {stockHoverIdx !== null && price3y[stockHoverIdx] && (
                <line
                  x1={x3y(stockHoverIdx)}
                  y1={pT}
                  x2={x3y(stockHoverIdx)}
                  y2={pT + pH}
                  stroke="#e2e8f0"
                  strokeDasharray="3 3"
                />
              )}
            </svg>
          ) : (
            <div className="flex h-full items-center justify-center text-slate-300">
              {stockLoading ? '正在加载主力买卖与长周期时间图...' : '暂无对应周期日线数据'}
            </div>
          )}
        </div>
      </div>

      {/* Bottom 2-Col: LHB Seat Traces & National Team Multi-Year Quarter Timeline */}
      <div className="grid grid-cols-1 items-stretch gap-3.5 lg:grid-cols-2">
        {/* LHB Seat Lifecycle Trace */}
        <div className="bd-inset flex flex-col rounded-xl border p-3.5 lg:h-[440px]">
          <div className="mb-2.5 flex shrink-0 items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-white">
              <History className="h-4 w-4 text-amber-300" />
              龙虎榜席位轨迹溯源（进出时间 · 留存状态）
            </span>
            <span className="font-mono text-xs font-semibold text-slate-300">
              {lhb?.seatTraces.length ?? 0} 个活跃席位
            </span>
          </div>

          {lhb && lhb.seatTraces.length > 0 ? (
            <div className="h-[340px] space-y-2 overflow-y-auto pr-1 lg:h-auto lg:min-h-0 lg:flex-1">
              {lhb.seatTraces.map((s) => (
                <div
                  key={s.deptName}
                  className="rounded-lg border border-slate-700/75 bg-[#0b0f17] px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-semibold ${
                          SEAT_BADGE[s.category]
                        }`}
                      >
                        {s.category}
                      </span>
                      <span
                        title={s.deptName}
                        className="truncate text-[13px] font-semibold text-white"
                      >
                        {s.deptName}
                      </span>
                    </div>
                    <strong
                      className={`shrink-0 font-mono text-[13px] tabular-nums ${
                        s.netRetentionWan >= 0
                          ? 'text-red-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      净{s.netRetentionWan >= 0 ? '买' : '卖'}{' '}
                      {Math.abs(s.netRetentionWan)}万
                    </strong>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-slate-300">
                    <span>
                      {s.firstDate === s.lastDate
                        ? `上榜 ${s.firstDate}`
                        : `${s.firstDate} → ${s.lastDate} (跨${s.spanDays}天 · ${s.appearances}次)`}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-sans text-xs font-semibold text-cyan-200">
                      {s.statusTag}
                    </span>
                    <span>
                      买 {s.totalBuyWan}万 / 卖 {s.totalSellWan}万
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center py-12 text-center text-sm text-slate-300">
              该标的近期未触发交易所龙虎榜异动披露
            </div>
          )}
        </div>

        {/* National Team Multi-Quarter Visual Bar + Timeline */}
        <div className="bd-inset flex flex-col rounded-xl border p-3.5 lg:h-[440px]">
          <div className="mb-2 flex shrink-0 items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-white">
              <ShieldCheck className="h-4 w-4 text-purple-300" />
              国家队跨年季报持仓时间轴（官方十大流通）
            </span>
            <span className="font-mono text-xs font-semibold text-slate-300">
              {nat?.quartersHeld ?? 0} 期
            </span>
          </div>

          {nat && quarters.length > 0 ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              {/* Mini Cross-Quarter SVG Bar Chart */}
              <div className="shrink-0 rounded-lg border border-slate-700/75 bg-[#0b0f17] p-2.5">
                {hoveredQuarter && (
                  <div className="mb-1 flex h-6 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap font-mono text-xs tabular-nums">
                    <span className="shrink-0 font-bold text-purple-200">
                      {hoveredQuarter.period}
                    </span>
                    <span className="shrink-0 text-white">
                      {hoveredQuarter.totalHoldWan.toFixed(0)}万股 ·{' '}
                      {hoveredQuarter.totalMvYi.toFixed(2)}亿
                    </span>
                    <span
                      className={`shrink-0 font-semibold ${
                        hoveredQuarter.deltaWan >= 0
                          ? 'text-red-300'
                          : 'text-emerald-300'
                      }`}
                    >
                      环比 {hoveredQuarter.deltaWan >= 0 ? '+' : ''}
                      {hoveredQuarter.deltaWan.toFixed(0)}万股
                    </span>
                  </div>
                )}
                <svg
                  viewBox={`0 0 ${nW} ${nH}`}
                  className="h-[115px] w-full overflow-visible select-none"
                  onMouseLeave={() => setNatHoverIdx(null)}
                >
                  <text
                    x={npL - 4}
                    y={npT + 8}
                    textAnchor="end"
                    fill="#cbd5e1"
                    fontSize="12"
                    className="font-mono"
                  >
                    {maxQHold >= 10000
                      ? `${(maxQHold / 10000).toFixed(1)}亿股`
                      : `${Math.round(maxQHold)}万`}
                  </text>
                  <line
                    x1={npL}
                    y1={npT + npH}
                    x2={nW - npR}
                    y2={npT + npH}
                    stroke="#475569"
                  />
                  {quarters.map((q, idx) => {
                    const cx = npL + idx * nSlotW + nSlotW / 2;
                    const bh = Math.max(4, (q.totalHoldWan / maxQHold) * npH);
                    const fill =
                      q.deltaWan > 0
                        ? '#f43f5e'
                        : q.deltaWan < 0
                          ? '#10b981'
                          : '#a855f7';
                    const isH = natHoverIdx === idx;
                    return (
                      <g
                        key={q.period}
                        onMouseEnter={() => setNatHoverIdx(idx)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={cx - nBarW / 2}
                          y={npT + npH - bh}
                          width={nBarW}
                          height={bh}
                          rx={2}
                          fill={fill}
                          opacity={isH ? 1 : 0.8}
                        />
                        {(idx === 0 ||
                          idx === quarters.length - 1 ||
                          idx % Math.max(1, Math.floor(quarters.length / 4)) ===
                            0) && (
                          <text
                            x={cx}
                            y={nH - 4}
                            textAnchor="middle"
                            fill="#cbd5e1"
                            fontSize="12"
                            className="font-mono"
                          >
                            {q.period.slice(2, 7)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="h-[220px] space-y-1.5 overflow-y-auto pr-1 lg:h-auto lg:min-h-0 lg:flex-1">
                {[...quarters].reverse().map((q, idx) => (
                  <div
                    key={q.period}
                    className="rounded-lg border border-slate-700/75 bg-[#0b0f17] px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
                      <span className="font-bold text-white">
                        {q.period}{' '}
                        {idx === quarters.length - 1 && (
                          <span className="ml-1 rounded bg-purple-500/25 px-1.5 py-0.5 font-sans text-xs font-semibold text-purple-100">
                            首次进入
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-2.5 tabular-nums">
                        <span className="text-slate-200">
                          {q.totalHoldWan.toFixed(0)}万股 ({q.totalFloatRatio}%)
                        </span>
                        <span
                          className={
                            q.deltaWan >= 0
                              ? 'font-semibold text-red-300'
                              : 'font-semibold text-emerald-300'
                          }
                        >
                          {q.deltaWan >= 0 ? '+' : ''}
                          {q.deltaWan.toFixed(0)}万股
                        </span>
                        <strong className="text-white">
                          {q.totalMvYi.toFixed(2)}亿
                        </strong>
                      </div>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1.5 text-xs text-slate-300">
                      {q.holders.map((h) => (
                        <span
                          key={h.holderName}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200"
                        >
                          {h.institution} · {h.state}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center py-12 text-center text-sm text-slate-300">
              A股法规仅季报披露前十大流通股东，该股暂未进入国家队季报重仓名单
            </div>
          )}
        </div>
      </div>

      {/* Block Trades Disclosure (大宗交易大额筹码转手) */}
      {blockTrades.length > 0 && (
        <div className="bd-inset rounded-xl border p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-white">
              <ArrowLeftRight className="h-4 w-4 text-cyan-300" />
              大宗交易大额筹码转手追踪（折价接盘 vs 溢价抢筹）
            </span>
            <span className="font-mono text-xs text-slate-300">
              近 {blockTrades.length} 笔成交
            </span>
          </div>
          <div
            className={`grid max-h-60 gap-2 overflow-y-auto pr-1 ${
              blockTrades.length === 1
                ? 'grid-cols-1'
                : blockTrades.length === 2
                  ? 'grid-cols-1 md:grid-cols-2'
                  : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
            }`}
          >
            {blockTrades.map((b, i) => (
              <div
                key={`${b.tradeDate}-${i}`}
                className="rounded-lg border border-slate-700/75 bg-[#0b0f17] px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between font-mono">
                  <span className="font-semibold text-slate-200">
                    {b.tradeDate}
                  </span>
                  <span className="font-bold text-white">
                    ¥{b.dealPrice.toFixed(2)}{' '}
                    <span
                      className={
                        b.premiumPct >= 0 ? 'text-red-300' : 'text-emerald-300'
                      }
                    >
                      ({b.premiumPct >= 0 ? '+' : ''}
                      {b.premiumPct}%)
                    </span>
                  </span>
                  <span className="font-bold text-cyan-200">
                    {b.dealAmtWan}万
                  </span>
                </div>
                <div className="mt-1 truncate text-slate-300">
                  买：{b.buyerName}
                </div>
                <div className="truncate text-slate-300">
                  卖：{b.sellerName}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
