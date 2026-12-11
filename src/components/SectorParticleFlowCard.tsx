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
import MarketHeatmapCard from './MarketHeatmapCard';
import SectorSankeyFlowStage, { type SectorStageItem } from './SectorSankeyFlowStage';
import TermTip from './TermTip';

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
  onTradeStock?: (tsCode: string) => void;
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
  onTradeStock,
  onSelectSector,
  onTraceSectorCode,
}: SectorParticleFlowCardProps) {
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
  const [flowFilter, setFlowFilter] = useState<'all' | 'inflow' | 'outflow'>('all');
  const [preOpenAuction, setPreOpenAuction] = useState(false);

  const handleSectorPick = (code: string) => {
    setSelectedSectorCode((prev) => (prev === code ? null : code));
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
          { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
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
    };
  }, [marketFlow]);

  const totalSectorsCount = inflowNodes.length + outflowNodes.length;
  const hasData = totalSectorsCount > 0;

  const filteredInflowNodes = flowFilter === 'outflow' ? [] : inflowNodes;
  const filteredOutflowNodes = flowFilter === 'inflow' ? [] : outflowNodes;

  return (
    <section className="v5-hud-panel flex h-full flex-col overflow-hidden rounded-xl p-3.5">
      {/* Clean Responsive Header */}
      <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'radar' ? (
            <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400 shadow-[0_0_8px_#38bdf8]" />
          ) : (
            <LayoutGrid className="h-4 w-4 shrink-0 text-amber-400" />
          )}
          <h2 className="text-turbopack text-[15px] font-bold">板块资金极坐标雷达</h2>
          <TermTip
            term="板块资金雷达"
            desc="上方雷达实时展示资金撤离最多与吸金最多的板块流向；下方列出全部板块主力净流，点击任意板块即可查看领涨及主力净买入前排个股。"
            size="sm"
          />
          <span
            className={`rounded px-2 py-0.5 text-xs font-medium ${
              isLiveSession ? 'bg-sky-500/15 text-sky-300' : 'bg-[#171d28] text-slate-400'
            }`}
          >
            {isLiveSession ? '盘中实时' : '休市静态'}
          </span>

          <div className="bd-inset inline-flex rounded-lg border p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('radar')}
              className={`h-7 cursor-pointer rounded-md px-2.5 font-semibold transition ${
                viewMode === 'radar'
                  ? 'bg-[#1a2234] text-white ring-1 ring-sky-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              资金雷达
            </button>
            <button
              type="button"
              onClick={() => setViewMode('heatmap')}
              className={`h-7 cursor-pointer rounded-md px-2.5 font-semibold transition ${
                viewMode === 'heatmap'
                  ? 'bg-[#1a2234] text-white ring-1 ring-sky-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              面积热力图
            </button>
          </div>

          <div className="bd-inset hidden rounded-lg border p-0.5 text-[11px] sm:inline-flex">
            {(
              [
                { id: 'all', label: '双向' },
                { id: 'inflow', label: '只看流入' },
                { id: 'outflow', label: '只看流出' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFlowFilter(f.id)}
                className={`h-7 cursor-pointer rounded-md px-2 font-semibold transition ${
                  flowFilter === f.id
                    ? f.id === 'inflow'
                      ? 'bg-red-500/20 text-red-200'
                      : f.id === 'outflow'
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : 'bg-sky-500/20 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs tabular-nums">
          <span className="text-emerald-300">
            流出 {outflowNodes.length}板块{' '}
            <strong className="font-mono font-bold text-emerald-400">
              {totalOutflowSumYi.toFixed(1)}亿
            </strong>
          </span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
          <span className="text-red-300">
            流入 {inflowNodes.length}板块{' '}
            <strong className="font-mono font-bold text-red-400">
              {totalInflowSumYi.toFixed(1)}亿
            </strong>
          </span>
        </div>
      </div>

      {/* Main Content */}
      {!hasData ? (
        <div className="mt-2.5 flex flex-1 flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#0b0f17] px-4 py-10 text-center text-xs">
          <Radar className="h-5 w-5 text-slate-300" />
          <div className="font-medium text-slate-200">
            {preOpenAuction ? '集合竞价中，09:30 开盘自动点亮' : '正在同步板块资金流...'}
          </div>
        </div>
      ) : (
        <div className="relative mt-2.5 min-h-[520px] flex-1 overflow-hidden rounded-xl border border-white/[0.08] bg-[#090d14] xl:min-h-0">
          <SectorSankeyFlowStage
            inflowSectors={filteredInflowNodes}
            outflowSectors={filteredOutflowNodes}
            hoveredCode={hoveredSectorCode}
            selectedCode={selectedSectorCode}
            paused={paused}
            onHoverChange={setHoveredSectorCode}
            onSelectSector={handleSectorPick}
          />

          {/* Unified Finviz-Style Area Heatmap (Supports 48 Sectors + Lead Stocks Drilldown) */}
          {viewMode === 'heatmap' && (
            <div className="absolute inset-0 z-20 overflow-y-auto bg-[#070b14] p-2">
              <MarketHeatmapCard
                sectors={marketFlow?.sectors ?? []}
                onTradeStock={(tsCode) => (onTradeStock ?? onSelectStock)?.(tsCode)}
                onSelectSector={(sectorName) => {
                  const hit = [...inflowNodes, ...outflowNodes].find((n) => n.label === sectorName);
                  if (hit) {
                    setViewMode('radar');
                    handleSectorPick(hit.code);
                  } else {
                    onSelectSector?.(sectorName);
                  }
                }}
              />
            </div>
          )}

          {/* Sector Constituent Stocks Drawer */}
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
                <div className="absolute inset-x-2.5 bottom-2.5 z-30 flex max-h-[72%] flex-col overflow-hidden rounded-xl border border-sky-400/35 bg-[#0e131e]/98 p-3.5 shadow-2xl backdrop-blur-md">
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 pb-2.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="rounded bg-sky-500/20 px-2.5 py-1 font-bold text-sky-200">
                        {sectorMeta?.label ?? selectedSectorCode}
                      </span>
                      {sectorMeta && (
                        <>
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              sectorMeta.changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {sectorMeta.changePct >= 0 ? '↑' : '↓'}
                            {Math.abs(sectorMeta.changePct).toFixed(2)}%
                          </span>
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              sectorMeta.signedNetYi >= 0 ? 'text-red-300' : 'text-emerald-300'
                            }`}
                          >
                            主力 {formatArrowYiSmart(sectorMeta.signedNetYi)}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <div className="bd-inset inline-flex rounded-lg border p-0.5">
                        {(
                          [
                            ['inflow', '主力净买'],
                            ['amount', '成交额'],
                            ['outflow', '主力流出'],
                          ] as const
                        ).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setStockTab(k)}
                            className={`h-7 cursor-pointer rounded-md px-2.5 font-semibold transition ${
                              stockTab === k
                                ? 'bg-sky-500/25 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>

                      {onTraceSectorCode && (
                        <button
                          type="button"
                          onClick={() => onTraceSectorCode(selectedSectorCode)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25"
                        >
                          <span>5日轮动</span>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {onSelectSector && sectorMeta && (
                        <button
                          type="button"
                          onClick={() => onSelectSector(sectorMeta.label)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-semibold text-slate-200 transition hover:border-sky-400/50 hover:text-sky-200"
                        >
                          <span>查重仓</span>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setSelectedSectorCode(null)}
                        aria-label="收起板块个股"
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-semibold text-slate-200 transition hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>收起</span>
                      </button>
                    </div>
                  </div>

                  {isLoading ? (
                    <div className="mt-2.5 flex h-[150px] items-center justify-center gap-2 text-xs text-slate-300">
                      <Activity className="h-4 w-4 animate-spin text-sky-400" />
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
                          <button
                            key={`${stockTab}-${st.tsCode}`}
                            type="button"
                            onClick={() => onSelectStock?.(st.tsCode)}
                            className="group cursor-pointer rounded-lg border border-slate-700/80 bg-[#131822] px-3 py-2.5 text-left transition hover:border-sky-400/50 hover:bg-[#19202c]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="truncate text-xs font-bold text-white group-hover:text-sky-300">
                                  {st.name}
                                </span>
                                <span className="font-mono text-xs text-slate-400">
                                  {st.tsCode.slice(0, 6)}
                                </span>
                              </div>

                              <div className="shrink-0 font-mono text-xs tabular-nums">
                                <span className="mr-2 text-slate-200">{st.price.toFixed(2)}</span>
                                <span
                                  className={`font-bold ${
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
                                    className={netPositive ? 'text-red-300' : 'text-emerald-300'}
                                  >
                                    {formatArrowYiSmart(st.netYi)}
                                  </strong>
                                ) : (
                                  '--'
                                )}
                              </span>
                              <span className="shrink-0">成交额 {formatYiSmart(st.amountYi)}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
        </div>
      )}

      {/* Bottom Summary Strip */}
      {hasData &&
        (() => {
          const topIn = inflowNodes[0] ?? null;
          const topOut = outflowNodes[0] ?? null;
          const sumTotal = Math.max(1, totalInflowSumYi + totalOutflowSumYi);
          const inShare = Math.round((totalInflowSumYi / sumTotal) * 100);
          const outShare = 100 - inShare;
          return (
            <div className="bd-inset mt-2.5 flex h-10 shrink-0 items-center justify-between gap-3 rounded-lg border px-3 text-xs tabular-nums">
              <button
                type="button"
                disabled={!topOut}
                onClick={() => topOut && handleSectorPick(topOut.code)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 transition hover:brightness-125 disabled:cursor-default"
              >
                <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-bold text-emerald-300">
                  流出榜首
                </span>
                <span className="font-bold text-white">{topOut?.label ?? '--'}</span>
                <strong className="font-mono font-bold text-emerald-400">
                  {topOut ? formatArrowYiSmart(topOut.signedNetYi) : '--'}
                </strong>
              </button>

              <div className="hidden min-w-[140px] max-w-[240px] flex-1 items-center gap-2 sm:flex">
                <span className="font-mono font-bold text-emerald-300">{outShare}%</span>
                <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="bg-emerald-500 transition-all"
                    style={{ width: `${outShare}%` }}
                  />
                  <div
                    className="bg-red-500 transition-all"
                    style={{ width: `${inShare}%` }}
                  />
                </div>
                <span className="font-mono font-bold text-red-300">{inShare}%</span>
              </div>

              <button
                type="button"
                disabled={!topIn}
                onClick={() => topIn && handleSectorPick(topIn.code)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 transition hover:brightness-125 disabled:cursor-default"
              >
                <strong className="font-mono font-bold text-red-400">
                  {topIn ? formatArrowYiSmart(topIn.signedNetYi) : '--'}
                </strong>
                <span className="font-bold text-white">{topIn?.label ?? '--'}</span>
                <span className="rounded bg-red-500/20 px-2 py-0.5 font-bold text-red-300">
                  流入榜首
                </span>
              </button>
            </div>
          );
        })()}
    </section>
  );
}
