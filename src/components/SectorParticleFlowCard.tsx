'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  LayoutGrid,
  Radar,
  X,
} from 'lucide-react';
import type { SectorStockFlowItem } from '@/app/api/market/sector-detail/route';
import { isASharePreOpenAuction } from '@/lib/ashare-time';
import { formatArrowPct, formatArrowYiSmart, formatYiSmart } from '@/lib/market-utils';
import type { MarketFlowPayload, SectorCapitalFlowItem } from '@/lib/types';
import SectorSankeyFlowStage, { type SectorStageItem } from './SectorSankeyFlowStage';
import TermTip from './TermTip';

interface TreemapRect<T> {
  item: T;
  x: number;
  y: number;
  w: number;
  h: number;
}

function layoutTreemap<T extends { weight: number }>(
  items: T[],
  x: number,
  y: number,
  w: number,
  h: number
): TreemapRect<T>[] {
  if (items.length === 0 || w <= 0 || h <= 0) return [];
  if (items.length === 1) {
    return [{ item: items[0], x, y, w, h }];
  }
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return [];

  let acc = 0;
  let splitIdx = 1;
  for (let i = 0; i < items.length - 1; i++) {
    acc += items[i].weight;
    splitIdx = i + 1;
    if (acc >= total * 0.48) break;
  }
  const first = items.slice(0, splitIdx);
  const second = items.slice(splitIdx);
  const ratio = Math.min(0.85, Math.max(0.15, acc / total));

  if (w >= h) {
    const w1 = w * ratio;
    return [
      ...layoutTreemap(first, x, y, w1, h),
      ...layoutTreemap(second, x + w1, y, w - w1, h),
    ];
  } else {
    const h1 = h * ratio;
    return [
      ...layoutTreemap(first, x, y, w, h1),
      ...layoutTreemap(second, x, y + h1, w, h - h1),
    ];
  }
}

function getHeatmapCellColors(
  changePct: number,
  netYi: number
): { bg: string; border: string } {
  const v = changePct !== 0 ? changePct : netYi >= 0 ? 0.4 : -0.4;
  if (v >= 3) {
    return {
      bg: 'bg-gradient-to-br from-red-700/95 via-rose-800/90 to-red-950/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]',
      border: 'border-red-400/45',
    };
  }
  if (v >= 1.5) {
    return {
      bg: 'bg-gradient-to-br from-red-800/90 via-rose-900/85 to-[#3d0e15] shadow-[inset_0_1px_0_rgba(255,255,255,0.20)]',
      border: 'border-red-400/35',
    };
  }
  if (v >= 0.3) {
    return {
      bg: 'bg-gradient-to-br from-[#6b1a20] via-[#4c1319] to-[#2d0c11] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]',
      border: 'border-red-500/28',
    };
  }
  if (v > 0) {
    return {
      bg: 'bg-gradient-to-br from-[#42171d] via-[#2e1116] to-[#1b0c10] shadow-[inset_0_1px_0_rgba(255,255,255,0.10)]',
      border: 'border-red-500/22',
    };
  }
  if (v <= -3) {
    return {
      bg: 'bg-gradient-to-br from-emerald-700/95 via-emerald-800/90 to-emerald-950/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]',
      border: 'border-emerald-400/45',
    };
  }
  if (v <= -1.5) {
    return {
      bg: 'bg-gradient-to-br from-emerald-800/90 via-emerald-900/85 to-[#062d24] shadow-[inset_0_1px_0_rgba(255,255,255,0.20)]',
      border: 'border-emerald-400/35',
    };
  }
  if (v <= -0.3) {
    return {
      bg: 'bg-gradient-to-br from-[#0b4536] via-[#083227] to-[#051e18] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]',
      border: 'border-emerald-500/28',
    };
  }
  return {
    bg: 'bg-gradient-to-br from-[#0e2d26] via-[#0a211c] to-[#071613] shadow-[inset_0_1px_0_rgba(255,255,255,0.10)]',
    border: 'border-emerald-500/22',
  };
}

interface SectorDrilldownData {
  leadStocks: {
    symbol: string;
    tsCode: string;
    name: string;
    price: number;
    changePct: number;
    amountYi: number;
    netYi: number | null;
    superYi: number | null;
    netRatioPct: number | null;
    turnoverRate: number;
  }[];
  netInflowStocks: SectorStockFlowItem[];
  netOutflowStocks: SectorStockFlowItem[];
}

interface SectorParticleFlowCardProps {
  marketFlow: MarketFlowPayload | null;
  isLiveSession?: boolean;
  paused?: boolean;
  cacheResetSeq?: number;
  externalSectorPick?: { code: string; seq: number } | null;
  onSelectStock?: (tsCode: string) => void;
  onSelectSector?: (sectorName: string) => void;
  onTraceSectorCode?: (sectorCode: string) => void;
}

export default function SectorParticleFlowCard({
  marketFlow,
  isLiveSession = false,
  paused = false,
  cacheResetSeq = 0,
  externalSectorPick,
  onSelectStock,
  onSelectSector,
  onTraceSectorCode,
}: SectorParticleFlowCardProps) {
  void paused;

  const [hoveredSectorCode, setHoveredSectorCode] = useState<string | null>(null);
  const [selectedSectorCode, setSelectedSectorCode] = useState<string | null>(null);

  useEffect(() => {
    if (!externalSectorPick?.code) return;
    const id = requestAnimationFrame(() => {
      setSelectedSectorCode(externalSectorPick.code);
    });
    return () => cancelAnimationFrame(id);
  }, [externalSectorPick]);

  const [stockTab, setStockTab] = useState<'inflow' | 'amount' | 'outflow'>('inflow');
  const [drilldownMap, setDrilldownMap] = useState<Record<string, SectorDrilldownData>>({});
  const [loadingSectorCode, setLoadingSectorCode] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'radar' | 'heatmap'>('radar');
  const [preOpenAuction, setPreOpenAuction] = useState(false);

  const handleSectorPick = (code: string) => {
    setSelectedSectorCode((prev) => (prev === code ? null : code));
    onTraceSectorCode?.(code);
  };

  useEffect(() => {
    if (cacheResetSeq <= 0) return;
    const id = requestAnimationFrame(() => setDrilldownMap({}));
    return () => cancelAnimationFrame(id);
  }, [cacheResetSeq]);

  useEffect(() => {
    if (!selectedSectorCode) return;
    let cancelled = false;
    const loadStocks = async () => {
      setLoadingSectorCode(selectedSectorCode);
      try {
        const res = await fetch(
          `/api/market/sector-detail?code=${encodeURIComponent(selectedSectorCode)}`,
          { cache: 'no-store' }
        );
        if (res.ok && !cancelled) {
          const json: SectorDrilldownData = await res.json();
          setDrilldownMap((prev) => ({ ...prev, [selectedSectorCode]: json }));
        }
      } catch {
        // ignore transient network blip
      } finally {
        if (!cancelled) setLoadingSectorCode(null);
      }
    };
    loadStocks();
    return () => {
      cancelled = true;
    };
  }, [selectedSectorCode, cacheResetSeq]);

  useEffect(() => {
    const sync = () => setPreOpenAuction(isASharePreOpenAuction());
    const rafId = requestAnimationFrame(sync);
    const timer = setInterval(sync, 15000);
    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(timer);
    };
  }, []);

  const {
    inflowNodes,
    outflowNodes,
    allNodesMap,
    totalInflowSumYi,
    totalOutflowSumYi,
    upCount,
    downCount,
  } = useMemo(() => {
    const all = marketFlow?.sectors ?? [];
    const inflows = all
      .filter((s) => s.mainNetInflowYi >= 0)
      .sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi);
    const outflows = all
      .filter((s) => s.mainNetInflowYi < 0)
      .sort((a, b) => a.mainNetInflowYi - b.mainNetInflowYi);

    const sumIn = inflows.reduce((s, x) => s + x.mainNetInflowYi, 0);
    const sumOut = outflows.reduce((s, x) => s + Math.abs(x.mainNetInflowYi), 0);

    const toStage = (list: SectorCapitalFlowItem[], sideTotal: number): SectorStageItem[] => {
      const denom = Math.max(1, sideTotal);
      return list.map((s) => {
        const amt = Math.abs(s.mainNetInflowYi);
        return {
          code: s.code,
          label: s.name,
          amountYi: amt,
          signedNetYi: s.mainNetInflowYi,
          changePct: s.changePct,
          ratio: amt / denom,
          leadStock: s.leadStock || '',
        };
      });
    };

    const iNodes = toStage(inflows, sumIn);
    const oNodes = toStage(outflows, sumOut);
    const map = new Map<string, SectorStageItem>();
    for (const n of iNodes) map.set(n.code, n);
    for (const n of oNodes) map.set(n.code, n);

    return {
      inflowNodes: iNodes,
      outflowNodes: oNodes,
      allNodesMap: map,
      totalInflowSumYi: sumIn,
      totalOutflowSumYi: sumOut,
      upCount: marketFlow?.breadth.upCount ?? 0,
      downCount: marketFlow?.breadth.downCount ?? 0,
    };
  }, [marketFlow]);

  const totalSectorsCount = inflowNodes.length + outflowNodes.length;
  const hasData = totalSectorsCount > 0;

  const heatmapRects = useMemo(() => {
    const all = [...inflowNodes, ...outflowNodes].sort((a, b) => b.amountYi - a.amountYi);
    const list = all.map((n) => ({
      ...n,
      weight: Math.max(0.6, Math.pow(n.amountYi, 0.72)),
    }));
    return layoutTreemap(list, 0, 0, 100, 100);
  }, [inflowNodes, outflowNodes]);

  return (
    <section className="hud-frame flex h-full flex-col overflow-hidden rounded-xl border p-3.5">
      {/* Clean Fixed Header */}
      <div className="relative z-10 flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar border-b border-slate-800 pb-2 whitespace-nowrap">
        <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
          {viewMode === 'radar' ? (
            <Radar className="h-4 w-4 shrink-0 text-amber-400" />
          ) : (
            <LayoutGrid className="h-4 w-4 shrink-0 text-amber-400" />
          )}
          <h2 className="text-turbopack shrink-0 whitespace-nowrap text-[15px] font-bold">
            板块资金雷达
          </h2>
          <TermTip
            term="板块资金流向图谱 & 面积热力图"
            desc="上方用流光航道直观展示「最大撤离板块 ─▶ 中央枢纽 ─▶ 最强吸金板块」的真实主力流向；下方高清阵营矩阵一次展示全部 48 个行业强弱进度（彻底告别小字拥挤）。"
            tip="悬停任意行业自动点亮主航道并更新中栏详情；点击行业下钻成分股并联动下方 5 日轮动与五周期。"
            size="sm"
          />
          <span
            className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium ${
              isLiveSession ? 'bg-sky-500/15 text-sky-300' : 'bg-[#171d28] text-slate-400'
            }`}
          >
            {isLiveSession ? '3s实时' : '休市静态'}
          </span>
          {totalSectorsCount > 0 && (
            <span className="hidden shrink-0 whitespace-nowrap rounded bg-[#171d28] px-1.5 py-0.5 font-mono text-xs text-slate-300 2xl:inline-flex">
              {totalSectorsCount} 行业
            </span>
          )}
          <div className="bd-inset inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('radar')}
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 font-semibold transition ${
                viewMode === 'radar'
                  ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              资金流向
            </button>
            <button
              type="button"
              onClick={() => setViewMode('heatmap')}
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 font-semibold transition ${
                viewMode === 'heatmap'
                  ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              面积热力图
            </button>
          </div>
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap text-xs tabular-nums">
          <span className="shrink-0 whitespace-nowrap text-emerald-300">
            {outflowNodes.length}出
            <strong className="ml-0.5 font-mono text-[13.5px] font-black text-emerald-400">
              {totalOutflowSumYi.toFixed(1)}亿
            </strong>
          </span>
          <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
          <span className="shrink-0 whitespace-nowrap text-red-300">
            {inflowNodes.length}入
            <strong className="ml-0.5 font-mono text-[13.5px] font-black text-red-400">
              {totalInflowSumYi.toFixed(1)}亿
            </strong>
          </span>
          <span className="hidden shrink-0 whitespace-nowrap font-mono font-bold text-slate-100 2xl:inline">
            {upCount}涨/{downCount}跌
          </span>
        </div>
      </div>

      {/* Main Content Area */}
      {!hasData ? (
        <div className="mt-2 flex flex-1 flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#0b0f17] px-4 py-10 text-center text-xs">
          <Radar className="h-5 w-5 text-slate-300" />
          <div className="font-medium text-slate-200">
            {preOpenAuction ? '集合竞价中，09:30 开盘自动点亮' : '正在同步板块资金流...'}
          </div>
        </div>
      ) : (
        <div className="relative mt-2 min-h-[700px] xl:min-h-[600px] flex-1 overflow-hidden rounded-xl border border-white/[0.08] bg-[#090d14]">
          <SectorSankeyFlowStage
            inflowSectors={inflowNodes}
            outflowSectors={outflowNodes}
            hoveredCode={hoveredSectorCode}
            selectedCode={selectedSectorCode}
            onHoverChange={setHoveredSectorCode}
            onSelectSector={handleSectorPick}
          />

          {/* Moomoo-style Area Treemap Heatmap Overlay */}
          {viewMode === 'heatmap' && (
            <div className="absolute inset-0 z-20 bg-[#0b0f17] p-1">
              <div className="relative h-full w-full">
                {heatmapRects.map(({ item, x, y, w, h }) => {
                  const palette = getHeatmapCellColors(item.changePct, item.signedNetYi);
                  const isLarge = w >= 12 && h >= 14;
                  const isMedium = w >= 7 && h >= 9;
                  const isSelectedCell = selectedSectorCode === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      title={`${item.label} | 涨跌幅 ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(2)}% | 主力净流 ${formatArrowYiSmart(item.signedNetYi)}${item.leadStock ? ` | 领涨：${item.leadStock}` : ''}（点击查看板块个股）`}
                      onClick={() => handleSectorPick(item.code)}
                      style={{
                        left: `${x}%`,
                        top: `${y}%`,
                        width: `${w}%`,
                        height: `${h}%`,
                      }}
                      className="group absolute overflow-hidden p-0.5 text-left transition-transform hover:z-30"
                    >
                      <div
                        className={`flex h-full w-full flex-col items-center justify-center rounded-[4px] border px-1 text-center transition group-hover:border-white/70 group-hover:brightness-115 ${palette.bg} ${
                          isSelectedCell
                            ? 'border-cyan-400 ring-1 ring-cyan-400/70'
                            : palette.border
                        }`}
                      >
                        <span
                          className={`max-w-full truncate font-bold text-white drop-shadow-sm ${
                            isLarge ? 'text-[13px] sm:text-sm' : 'text-xs'
                          }`}
                        >
                          {item.label}
                        </span>
                        {isMedium && (
                          <span
                            className={`mt-0.5 font-mono font-extrabold text-white/95 tabular-nums ${
                              isLarge ? 'text-sm' : 'text-xs'
                            }`}
                          >
                            {formatArrowPct(item.changePct, 2)}
                          </span>
                        )}
                        {isLarge && (
                          <span className="mt-0.5 font-mono text-xs font-semibold text-white/85 tabular-nums">
                            {formatArrowYiSmart(item.signedNetYi)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Floating In-Place Sector Constituent Stocks Drawer */}
          {selectedSectorCode &&
            (() => {
              const sectorMeta = allNodesMap.get(selectedSectorCode);
              const drill = drilldownMap[selectedSectorCode];
              const isLoading = loadingSectorCode === selectedSectorCode && !drill;
              const rows =
                stockTab === 'inflow'
                  ? (drill?.netInflowStocks ?? [])
                  : stockTab === 'outflow'
                    ? (drill?.netOutflowStocks ?? [])
                    : (drill?.leadStocks ?? []);

              return (
                <div className="absolute inset-x-2 bottom-2 z-30 flex max-h-[72%] flex-col overflow-hidden rounded-xl border border-indigo-400/35 bg-[#10141e]/96 p-3 shadow-2xl backdrop-blur-md">
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar border-b border-slate-700/80 pb-2 whitespace-nowrap">
                    <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap text-xs">
                      <span className="shrink-0 whitespace-nowrap rounded bg-cyan-500/15 px-2 py-0.5 font-semibold text-cyan-300">
                        {sectorMeta?.label ?? selectedSectorCode}
                      </span>
                      {sectorMeta && (
                        <>
                          <span
                            className={`shrink-0 whitespace-nowrap font-mono font-semibold tabular-nums ${
                              sectorMeta.changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {sectorMeta.changePct >= 0 ? '↑' : '↓'}
                            {Math.abs(sectorMeta.changePct).toFixed(2)}%
                          </span>
                          <span
                            className={`shrink-0 whitespace-nowrap font-mono font-semibold tabular-nums ${
                              sectorMeta.signedNetYi >= 0 ? 'text-red-300' : 'text-emerald-300'
                            }`}
                          >
                            主力 {formatArrowYiSmart(sectorMeta.signedNetYi)}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap text-xs">
                      <div className="bd-inset inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border p-0.5 text-xs">
                        {(
                          [
                            ['inflow', '净买'],
                            ['amount', '成交额'],
                            ['outflow', '流出'],
                          ] as const
                        ).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setStockTab(k)}
                            className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 transition ${
                              stockTab === k
                                ? 'bg-slate-800 font-semibold text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>

                      {onSelectSector && sectorMeta && (
                        <button
                          type="button"
                          onClick={() => onSelectSector(sectorMeta.label)}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 text-xs text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-300"
                        >
                          <span>查重仓</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setSelectedSectorCode(null)}
                        aria-label="收起板块个股"
                        className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs text-slate-300 transition hover:text-white"
                      >
                        <X className="h-3 w-3" />
                        <span>收起</span>
                      </button>
                    </div>
                  </div>

                  {isLoading ? (
                    <div className="mt-2.5 flex h-[140px] items-center justify-center gap-2 text-xs text-slate-300">
                      <Activity className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                      <span>正在拉取板块实时领涨与资金净买个股...</span>
                    </div>
                  ) : rows.length === 0 ? (
                    <div className="mt-2.5 flex h-[120px] items-center justify-center text-xs text-slate-300">
                      {stockTab === 'outflow'
                        ? '该板块当前无明显净流出个股'
                        : '暂无该板块实时个股明细'}
                    </div>
                  ) : (
                    <div className="mt-2.5 grid min-h-0 flex-1 auto-rows-max grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                      {rows.map((st) => {
                        const isUp = st.changePct >= 0;
                        const netPositive = (st.netYi ?? 0) >= 0;
                        return (
                          <div
                            key={`${stockTab}-${st.tsCode}`}
                            onClick={() => onSelectStock?.(st.tsCode)}
                            className="group cursor-pointer rounded-lg border border-slate-700/80 bg-[#131822] px-2.5 py-2 transition hover:border-amber-400/50 hover:bg-[#19202c]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-white group-hover:text-cyan-300">
                                  {st.name}
                                </span>
                                <span className="font-mono text-xs text-slate-300">
                                  {st.tsCode.slice(0, 6)}
                                </span>
                              </div>

                              <div className="shrink-0 font-mono text-xs tabular-nums">
                                <span className="mr-1.5 text-slate-200">
                                  {st.price.toFixed(2)}
                                </span>
                                <span
                                  className={`font-semibold ${
                                    isUp ? 'text-red-400' : 'text-emerald-400'
                                  }`}
                                >
                                  {formatArrowPct(st.changePct, 2)}
                                </span>
                              </div>
                            </div>

                            <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-xs tabular-nums text-slate-400">
                              <span>
                                主力{' '}
                                {st.netYi !== null ? (
                                  <strong
                                    className={
                                      netPositive ? 'text-red-300' : 'text-emerald-300'
                                    }
                                  >
                                    {formatArrowYiSmart(st.netYi)}
                                  </strong>
                                ) : (
                                  '--'
                                )}
                                {st.netRatioPct !== null && (
                                  <span className="ml-1 text-xs text-slate-300">
                                    ({st.netRatioPct >= 0 ? '+' : ''}
                                    {st.netRatioPct.toFixed(1)}%)
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0">额 {formatYiSmart(st.amountYi)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
        </div>
      )}

      {/* Bottom Single-Line Institutional Top Duel Strip */}
      {hasData &&
        (() => {
          const topIn = inflowNodes[0] ?? null;
          const topOut = outflowNodes[0] ?? null;
          const sumTotal = Math.max(1, totalInflowSumYi + totalOutflowSumYi);
          const inShare = Math.round((totalInflowSumYi / sumTotal) * 100);
          const outShare = 100 - inShare;
          return (
            <div className="bd-inset mt-2 flex h-8 shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap rounded-lg border px-2.5 text-xs tabular-nums">
              <button
                type="button"
                disabled={!topOut}
                onClick={() => topOut && handleSectorPick(topOut.code)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap transition hover:brightness-125 disabled:cursor-default"
              >
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-xs font-bold text-emerald-300">
                  最大撤离
                </span>
                <span className="font-bold text-white">{topOut?.label ?? '--'}</span>
                <strong className="font-mono text-[13px] font-black text-emerald-400">
                  {topOut ? formatArrowYiSmart(topOut.signedNetYi) : '--'}
                </strong>
              </button>

              <div className="hidden min-w-[120px] max-w-[220px] flex-1 items-center gap-1.5 sm:flex">
                <span className="font-mono text-xs font-bold text-emerald-300">
                  {outShare}%
                </span>
                <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all"
                    style={{ width: `${outShare}%` }}
                  />
                  <div
                    className="bg-gradient-to-r from-rose-500 to-red-400 transition-all"
                    style={{ width: `${inShare}%` }}
                  />
                </div>
                <span className="font-mono text-xs font-bold text-red-300">
                  {inShare}%
                </span>
              </div>

              <button
                type="button"
                disabled={!topIn}
                onClick={() => topIn && handleSectorPick(topIn.code)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap transition hover:brightness-125 disabled:cursor-default"
              >
                <strong className="font-mono text-[13px] font-black text-red-400">
                  {topIn ? formatArrowYiSmart(topIn.signedNetYi) : '--'}
                </strong>
                <span className="font-bold text-white">{topIn?.label ?? '--'}</span>
                <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-xs font-bold text-red-300">
                  吸金榜首
                </span>
              </button>
            </div>
          );
        })()}
    </section>
  );
}
