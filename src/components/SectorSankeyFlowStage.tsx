'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { formatArrowYiSmart } from '@/lib/market-utils';
import SectorCapitalRadarCanvas from './SectorCapitalRadarCanvas';

export interface SectorStageItem {
  code: string;
  label: string;
  signedNetYi: number;
  amountYi: number;
  changePct: number;
  ratio: number;
  leadStock: string;
}

interface SectorSankeyFlowStageProps {
  inflowSectors: SectorStageItem[];
  outflowSectors: SectorStageItem[];
  hoveredCode: string | null;
  selectedCode: string | null;
  paused?: boolean;
  onHoverChange: (code: string | null) => void;
  onSelectSector: (code: string) => void;
}

export default function SectorSankeyFlowStage({
  inflowSectors,
  outflowSectors,
  hoveredCode,
  selectedCode,
  paused = false,
  onHoverChange,
  onSelectSector,
}: SectorSankeyFlowStageProps) {
  const [showAllMatrix, setShowAllMatrix] = useState(false);
  const maxOutAll = Math.max(0.1, outflowSectors[0]?.amountYi ?? 0.1);
  const maxInAll = Math.max(0.1, inflowSectors[0]?.amountYi ?? 0.1);

  const sentimentSummary = useMemo(() => {
    const sumIn = inflowSectors.reduce((s, x) => s + x.amountYi, 0);
    const sumOut = outflowSectors.reduce((s, x) => s + x.amountYi, 0);
    const totAmt = sumIn + sumOut;
    const totCnt = inflowSectors.length + outflowSectors.length;
    const inflowRatio = totAmt > 0 ? (sumIn / totAmt) * 100 : 50;
    const breadthRatio = totCnt > 0 ? (inflowSectors.length / totCnt) * 100 : 50;
    const score = Math.max(2, Math.min(98, Math.round(inflowRatio * 0.65 + breadthRatio * 0.35)));
    const label =
      score >= 70
        ? '资金积极抢筹'
        : score >= 55
          ? '结构偏多吸金'
          : score >= 42
            ? '多空均衡拉锯'
            : score >= 28
              ? '资金偏谨防守'
              : '资金明显撤离';
    return { score, label, sumIn, sumOut };
  }, [inflowSectors, outflowSectors]);

  const topRankBars = useMemo(() => {
    const topIn = inflowSectors.slice(0, 3);
    const topOut = outflowSectors.slice(0, 2);
    const combined = [...topIn, ...topOut];
    const maxAbs = Math.max(0.1, ...combined.map((x) => x.amountYi));
    return { combined, maxAbs };
  }, [inflowSectors, outflowSectors]);

  const focusedItem = useMemo(() => {
    const code = hoveredCode ?? selectedCode;
    if (!code) return null;
    return (
      inflowSectors.find((s) => s.code === code) ??
      outflowSectors.find((s) => s.code === code) ??
      null
    );
  }, [hoveredCode, selectedCode, inflowSectors, outflowSectors]);

  const focusedIdxInfo = useMemo(() => {
    if (!focusedItem) return null;
    if (focusedItem.signedNetYi >= 0) {
      const idx = inflowSectors.findIndex((s) => s.code === focusedItem.code);
      return { kind: '净流入' as const, rank: idx + 1 };
    }
    const idx = outflowSectors.findIndex((s) => s.code === focusedItem.code);
    return { kind: '净流出' as const, rank: idx + 1 };
  }, [focusedItem, inflowSectors, outflowSectors]);

  const activeCode = hoveredCode ?? selectedCode;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-2 bg-[#04070e] p-2.5 select-none">
      {/* UPPER TIER: Full-Market 3-Orbit Polar Capital Galaxy Stage */}
      <div className="h-[410px] shrink-0">
        <SectorCapitalRadarCanvas
          inflowSectors={inflowSectors}
          outflowSectors={outflowSectors}
          hoveredCode={hoveredCode}
          selectedCode={selectedCode}
          paused={paused}
          onHoverChange={onHoverChange}
          onSelectSector={onSelectSector}
        />
      </div>

      {/* MIDDLE TELEMETRY BAR */}
      <div className="flex min-h-[38px] shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b101b]/95 px-3 py-1.5 text-xs tabular-nums">
        {focusedItem && focusedIdxInfo ? (
          <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
            <span
              className={`shrink-0 rounded px-2 py-0.5 font-bold ${
                focusedItem.signedNetYi >= 0
                  ? 'bg-red-500/20 text-red-300'
                  : 'bg-emerald-500/20 text-emerald-300'
              }`}
            >
              {focusedIdxInfo.kind} #{focusedIdxInfo.rank}
            </span>
            <strong className="shrink-0 text-sm text-white">{focusedItem.label}</strong>
            <span
              className={`shrink-0 font-mono font-bold ${
                focusedItem.signedNetYi >= 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {formatArrowYiSmart(focusedItem.signedNetYi)}
            </span>
            <span
              className={`shrink-0 font-mono font-semibold ${
                focusedItem.changePct >= 0 ? 'text-red-300' : 'text-emerald-300'
              }`}
            >
              {focusedItem.changePct >= 0 ? '↑' : '↓'}
              {Math.abs(focusedItem.changePct).toFixed(2)}%
            </span>
            {focusedItem.leadStock && (
              <span className="truncate text-sky-200">
                领涨：{focusedItem.leadStock}
              </span>
            )}
            <button
              type="button"
              onClick={() => onSelectSector(focusedItem.code)}
              className="ml-auto shrink-0 cursor-pointer rounded-md bg-sky-500/20 px-2.5 py-0.5 text-[11px] font-bold text-sky-200 ring-1 ring-sky-400/40 transition hover:bg-sky-500/32"
            >
              看成分股 →
            </button>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2 text-slate-300">
            <span>
              雷达流向：<strong className="text-emerald-300">左侧撤离星区</strong> →{' '}
              <strong className="text-rose-300">右侧吸金星区</strong>
            </span>
            <button
              type="button"
              onClick={() => setShowAllMatrix((v) => !v)}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.04] px-2.5 text-[11px] font-semibold text-slate-200 transition hover:border-sky-400/50 hover:text-white"
            >
              <span>{showAllMatrix ? '收起全部板块' : `展开全部 ${inflowSectors.length + outflowSectors.length} 板块`}</span>
              {showAllMatrix ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        )}
      </div>

      {/* LOWER TIER: Concept C Market Sentiment Thermometer + Top-5 Net Flow Bars (+ Optional 48-Sector Matrix) */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
          {/* Semicircle Market Sentiment Thermometer (0-100) */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0b101b]/90 px-3.5 py-2.5 lg:col-span-5">
            {(() => {
              const r = 42;
              const semiCirc = Math.PI * r;
              const offset = semiCirc * (1 - sentimentSummary.score / 100);
              const needleDeg = -90 + (sentimentSummary.score / 100) * 180;
              const toneCol =
                sentimentSummary.score >= 60
                  ? '#f87171'
                  : sentimentSummary.score <= 40
                    ? '#34d399'
                    : '#fbbf24';
              return (
                <>
                  <div className="relative h-[68px] w-[114px] shrink-0">
                    <svg viewBox="0 0 114 68" className="h-full w-full overflow-visible">
                      <defs>
                        <linearGradient id="cStageThermoGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#10b981" />
                          <stop offset="50%" stopColor="#fbbf24" />
                          <stop offset="100%" stopColor="#ef4444" />
                        </linearGradient>
                      </defs>
                      <path
                        d="M 15 58 A 42 42 0 0 1 99 58"
                        fill="none"
                        stroke="rgba(148,163,184,0.16)"
                        strokeWidth="8"
                        strokeLinecap="round"
                      />
                      <path
                        d="M 15 58 A 42 42 0 0 1 99 58"
                        fill="none"
                        stroke="url(#cStageThermoGrad)"
                        strokeWidth="8"
                        strokeLinecap="round"
                        strokeDasharray={semiCirc}
                        strokeDashoffset={offset}
                        className="holo-gauge-arc"
                      />
                      <g transform={`translate(57, 58) rotate(${needleDeg})`}>
                        <line x1="0" y1="0" x2="0" y2="-32" stroke="#f8fafc" strokeWidth="2" strokeLinecap="round" />
                        <circle cx="0" cy="0" r="3.5" fill={toneCol} />
                      </g>
                    </svg>
                    <div className="absolute inset-x-0 bottom-0 text-center font-mono text-base font-black text-white">
                      {sentimentSummary.score}
                    </div>
                  </div>

                  <div className="min-w-0 flex-1 space-y-1 text-xs">
                    <div className="text-[11px] font-semibold text-slate-400">市场资金温度计</div>
                    <div className="text-sm font-black" style={{ color: toneCol }}>
                      {sentimentSummary.label}
                    </div>
                    <div className="font-mono text-[11px] text-slate-300">
                      红盘 {inflowSectors.length} / 绿盘 {outflowSectors.length}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>

          {/* Top 5 Sector Inflow / Outflow Horizontal Bars */}
          <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#0b101b]/90 px-3.5 py-2.5 lg:col-span-7">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-bold text-white">TOP 5 板块资金净流排行</span>
              <span className="text-slate-400">点击直达龙头成分股</span>
            </div>
            <div className="space-y-1.5">
              {topRankBars.combined.map((item) => {
                const isIn = item.signedNetYi >= 0;
                const pct = Math.max(8, Math.round((item.amountYi / topRankBars.maxAbs) * 100));
                const isFocus = activeCode === item.code;
                return (
                  <button
                    key={`top-${item.code}`}
                    type="button"
                    onMouseEnter={() => onHoverChange(item.code)}
                    onMouseLeave={() => onHoverChange(null)}
                    onClick={() => onSelectSector(item.code)}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 text-xs transition ${
                      isFocus ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <span
                      className={`w-16 shrink-0 text-right font-mono text-[11px] font-bold ${
                        isIn ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {isIn ? '+' : ''}
                      {item.signedNetYi.toFixed(1)}亿
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800/90">
                      <div
                        className={`h-full rounded-full ${isIn ? 'bg-red-500' : 'bg-emerald-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-24 shrink-0 truncate text-left text-[11px] font-semibold text-slate-200">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {showAllMatrix && (
          <div className="max-h-[240px] space-y-2.5 overflow-y-auto pr-1 pt-1">
            {inflowSectors.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between px-0.5 text-xs">
                  <span className="font-bold text-red-300">
                    净流入板块 ({inflowSectors.length})
                  </span>
                  <span className="text-slate-400">按净流入金额降序</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
                  {inflowSectors.map((item) => {
                    const barW = Math.max(8, Math.min(100, (item.amountYi / maxInAll) * 100));
                    const isFocus = activeCode === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onMouseEnter={() => onHoverChange(item.code)}
                        onMouseLeave={() => onHoverChange(null)}
                        onClick={() => onSelectSector(item.code)}
                        className={`relative flex h-9 cursor-pointer items-center justify-between overflow-hidden rounded-lg border border-l-2 px-2.5 text-left transition ${
                          isFocus
                            ? 'border-rose-400 border-l-rose-400 bg-rose-500/20'
                            : 'border-white/[0.08] border-l-rose-500/80 bg-[#121622] hover:border-rose-400/50'
                        }`}
                      >
                        <div
                          className="pointer-events-none absolute inset-y-0 left-0 bg-red-500/15"
                          style={{ width: `${barW}%` }}
                        />
                        <span className="relative z-10 truncate text-xs font-semibold text-slate-100">
                          {item.label}
                        </span>
                        <span className="relative z-10 ml-1.5 shrink-0 font-mono text-xs font-bold text-red-400 tabular-nums">
                          +{item.signedNetYi.toFixed(1)}亿
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {outflowSectors.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between px-0.5 text-xs">
                  <span className="font-bold text-emerald-300">
                    净流出板块 ({outflowSectors.length})
                  </span>
                  <span className="text-slate-400">按净流出金额降序</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
                  {outflowSectors.map((item) => {
                    const barW = Math.max(6, Math.min(100, (item.amountYi / maxOutAll) * 100));
                    const isFocus = activeCode === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onMouseEnter={() => onHoverChange(item.code)}
                        onMouseLeave={() => onHoverChange(null)}
                        onClick={() => onSelectSector(item.code)}
                        className={`relative flex h-9 cursor-pointer items-center justify-between overflow-hidden rounded-lg border border-l-2 px-2.5 text-left transition ${
                          isFocus
                            ? 'border-emerald-400 border-l-emerald-400 bg-emerald-500/20'
                            : 'border-white/[0.08] border-l-emerald-500/75 bg-[#0e141e] hover:border-emerald-400/50'
                        }`}
                      >
                        <div
                          className="pointer-events-none absolute inset-y-0 right-0 bg-emerald-500/14"
                          style={{ width: `${barW}%` }}
                        />
                        <span className="relative z-10 truncate text-xs font-semibold text-slate-200">
                          {item.label}
                        </span>
                        <span className="relative z-10 ml-1.5 shrink-0 font-mono text-xs font-bold text-emerald-400 tabular-nums">
                          {item.signedNetYi.toFixed(1)}亿
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
