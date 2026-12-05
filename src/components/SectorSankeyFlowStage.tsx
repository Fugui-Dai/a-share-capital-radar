'use client';

import React, { useMemo } from 'react';
import { formatArrowYiSmart } from '@/lib/market-utils';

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
  onHoverChange: (code: string | null) => void;
  onSelectSector: (code: string) => void;
}

const SANKEY_SLOTS = 6;
const SVG_HEIGHT = 228;

function getSlotY(index: number, count: number): number {
  const n = Math.max(1, count);
  const step = SVG_HEIGHT / n;
  return step * index + step / 2;
}

export default function SectorSankeyFlowStage({
  inflowSectors,
  outflowSectors,
  hoveredCode,
  selectedCode,
  onHoverChange,
  onSelectSector,
}: SectorSankeyFlowStageProps) {
  const topOut = useMemo(() => outflowSectors.slice(0, SANKEY_SLOTS), [outflowSectors]);
  const topIn = useMemo(() => inflowSectors.slice(0, SANKEY_SLOTS), [inflowSectors]);

  const maxOutTop = Math.max(0.1, topOut[0]?.amountYi ?? 0.1);
  const maxInTop = Math.max(0.1, topIn[0]?.amountYi ?? 0.1);
  const maxOutAll = Math.max(0.1, outflowSectors[0]?.amountYi ?? 0.1);
  const maxInAll = Math.max(0.1, inflowSectors[0]?.amountYi ?? 0.1);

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
      return { kind: '流入' as const, rank: idx + 1 };
    }
    const idx = outflowSectors.findIndex((s) => s.code === focusedItem.code);
    return { kind: '撤离' as const, rank: idx + 1 };
  }, [focusedItem, inflowSectors, outflowSectors]);

  const activeCode = hoveredCode ?? selectedCode;
  const hubY = SVG_HEIGHT / 2;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-1.5 bg-[#090d14] p-2 select-none">
      {/* UPPER TIER: Crisp Top-6 Outflow ═══▶ Central Hub ═══▶ Top-6 Inflow Sankey Stage */}
      <div className="flex h-[232px] shrink-0 items-stretch gap-0 rounded-lg border border-white/[0.06] bg-[#0b1019]/85 p-1.5">
        {/* Left: Top Outflow Sources */}
        <div className="flex w-[38%] flex-col justify-between gap-1">
          {topOut.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded border border-dashed border-emerald-500/20 text-xs text-emerald-400/70">
              今日无主力净流出板块
            </div>
          ) : (
            topOut.map((item, idx) => {
              const barPct = Math.max(14, Math.min(100, (item.amountYi / maxOutTop) * 100));
              const isFocus = activeCode === item.code;
              const isDim = Boolean(activeCode) && !isFocus;
              return (
                <button
                  key={item.code}
                  type="button"
                  onMouseEnter={() => onHoverChange(item.code)}
                  onMouseLeave={() => onHoverChange(null)}
                  onClick={() => onSelectSector(item.code)}
                  className={`group relative flex h-[32px] w-full cursor-pointer items-center justify-between overflow-hidden rounded-md border px-2 text-left transition ${
                    isFocus
                      ? 'border-emerald-400 bg-[#10261f] shadow-[0_0_12px_rgba(16,185,129,0.28)]'
                      : isDim
                        ? 'border-emerald-500/15 bg-[#0c1419] opacity-55'
                        : 'border-emerald-500/30 bg-[#0d181b] hover:border-emerald-400/70'
                  }`}
                >
                  {/* Right-anchored draining fill bar */}
                  <div
                    className="pointer-events-none absolute inset-y-0 right-0 bg-gradient-to-l from-emerald-500/26 to-emerald-500/5 transition-all"
                    style={{ width: `${barPct}%` }}
                  />
                  <div className="relative z-10 flex min-w-0 items-center gap-1">
                    <span className="font-mono text-xs font-bold text-emerald-400/80">
                      #{idx + 1}
                    </span>
                    <span className="truncate text-xs font-bold text-white">
                      {item.label}
                    </span>
                  </div>
                  <div className="relative z-10 flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums">
                    <strong className="font-black text-emerald-400">
                      {item.signedNetYi.toFixed(1)}亿
                    </strong>
                  </div>
                  <span className="relative z-10 ml-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
                </button>
              );
            })
          )}
        </div>

        {/* Center: Smooth Animated SVG Sankey Flow Corridor */}
        <div className="relative flex w-[24%] items-center justify-center">
          <svg
            viewBox={`0 0 120 ${SVG_HEIGHT}`}
            preserveAspectRatio="none"
            className="h-full w-full overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="sankeyOutGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#10b981" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.7" />
              </linearGradient>
              <linearGradient id="sankeyInGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#818cf8" stopOpacity="0.75" />
                <stop offset="100%" stopColor="#fb7185" stopOpacity="0.92" />
              </linearGradient>
            </defs>

            {/* Left Outflow -> Center Hub Paths */}
            {topOut.map((item, idx) => {
              const y1 = getSlotY(idx, topOut.length);
              const d = `M 0 ${y1} C 32 ${y1}, 28 ${hubY}, 56 ${hubY}`;
              const ratio = item.amountYi / maxOutTop;
              const strokeW = Math.max(2, Math.min(9.5, 2 + ratio * 7.5));
              const isFocus = activeCode === item.code;
              const op = !activeCode ? 0.34 + ratio * 0.44 : isFocus ? 0.96 : 0.11;
              return (
                <g key={`out-river-${item.code}`}>
                  <path
                    d={d}
                    fill="none"
                    stroke="url(#sankeyOutGrad)"
                    strokeWidth={isFocus ? strokeW + 1.5 : strokeW}
                    strokeLinecap="round"
                    opacity={op}
                  />
                  {(!activeCode || isFocus) && idx < 4 && (
                    <circle r={isFocus ? 2.8 : 2} fill="#6ee7b7" opacity={0.95}>
                      <animateMotion
                        dur={`${1.9 + idx * 0.25}s`}
                        repeatCount="indefinite"
                        path={d}
                      />
                    </circle>
                  )}
                </g>
              );
            })}

            {/* Center Hub -> Right Inflow Paths */}
            {topIn.map((item, idx) => {
              const y2 = getSlotY(idx, topIn.length);
              const d = `M 64 ${hubY} C 92 ${hubY}, 88 ${y2}, 120 ${y2}`;
              const ratio = item.amountYi / maxInTop;
              const strokeW = Math.max(2.2, Math.min(9.5, 2.2 + ratio * 7.3));
              const isFocus = activeCode === item.code;
              const op = !activeCode ? 0.38 + ratio * 0.48 : isFocus ? 0.96 : 0.12;
              return (
                <g key={`in-river-${item.code}`}>
                  <path
                    d={d}
                    fill="none"
                    stroke="url(#sankeyInGrad)"
                    strokeWidth={isFocus ? strokeW + 1.5 : strokeW}
                    strokeLinecap="round"
                    opacity={op}
                  />
                  {(!activeCode || isFocus) && idx < 4 && (
                    <circle r={isFocus ? 2.8 : 2} fill="#fda4af" opacity={0.95}>
                      <animateMotion
                        dur={`${1.7 + idx * 0.22}s`}
                        repeatCount="indefinite"
                        path={d}
                      />
                    </circle>
                  )}
                </g>
              );
            })}

            {/* Central Transfer Prism Ring */}
            <circle
              cx="60"
              cy={hubY}
              r="11"
              fill="#0b101b"
              stroke="#6366f1"
              strokeOpacity="0.65"
              strokeWidth="1.5"
            />
            <circle cx="60" cy={hubY} r="4.5" fill="#a5b4fc" opacity="0.9" />
          </svg>
        </div>

        {/* Right: Top Inflow Destinations */}
        <div className="flex w-[38%] flex-col justify-between gap-1">
          {topIn.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded border border-dashed border-red-500/20 text-xs text-red-400/70">
              今日暂无主力净流入板块
            </div>
          ) : (
            topIn.map((item, idx) => {
              const barPct = Math.max(16, Math.min(100, (item.amountYi / maxInTop) * 100));
              const isFocus = activeCode === item.code;
              const isDim = Boolean(activeCode) && !isFocus;
              return (
                <button
                  key={item.code}
                  type="button"
                  onMouseEnter={() => onHoverChange(item.code)}
                  onMouseLeave={() => onHoverChange(null)}
                  onClick={() => onSelectSector(item.code)}
                  className={`group relative flex h-[32px] w-full cursor-pointer items-center justify-between overflow-hidden rounded-md border px-2 text-left transition ${
                    isFocus
                      ? 'border-rose-400 bg-[#29131c] shadow-[0_0_12px_rgba(244,63,94,0.3)]'
                      : isDim
                        ? 'border-red-500/15 bg-[#150e14] opacity-55'
                        : 'border-red-500/35 bg-[#1a1017] hover:border-rose-400/80'
                  }`}
                >
                  {/* Left-anchored receiving fill bar */}
                  <div
                    className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-rose-500/28 to-rose-500/5 transition-all"
                    style={{ width: `${barPct}%` }}
                  />
                  <span className="relative z-10 mr-1 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-400 shadow-[0_0_6px_#fb7185]" />
                  <div className="relative z-10 flex min-w-0 flex-1 items-center gap-1">
                    <span className="truncate text-xs font-bold text-white">
                      {item.label}
                    </span>
                  </div>
                  <div className="relative z-10 flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums">
                    <strong className="font-black text-red-400">
                      +{item.signedNetYi.toFixed(1)}亿
                    </strong>
                    <span className="text-xs text-slate-400">#{idx + 1}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* MIDDLE INLINE TELEMETRY BAR (Fixed height, zero card occlusion) */}
      <div className="flex h-[30px] shrink-0 items-center justify-between gap-2 rounded-md border border-white/[0.06] bg-[#0e1421] px-2.5 text-xs tabular-nums">
        {focusedItem && focusedIdxInfo ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap">
            <span
              className={`rounded px-1.5 py-0 font-bold ${
                focusedItem.signedNetYi >= 0
                  ? 'bg-red-500/20 text-red-300'
                  : 'bg-emerald-500/20 text-emerald-300'
              }`}
            >
              {focusedIdxInfo.kind} #{focusedIdxInfo.rank}
            </span>
            <strong className="text-white">{focusedItem.label}</strong>
            <span
              className={`font-mono font-bold ${
                focusedItem.signedNetYi >= 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {formatArrowYiSmart(focusedItem.signedNetYi)}
            </span>
            <span
              className={`font-mono ${
                focusedItem.changePct >= 0 ? 'text-red-300' : 'text-emerald-300'
              }`}
            >
              {focusedItem.changePct >= 0 ? '↑' : '↓'}
              {Math.abs(focusedItem.changePct).toFixed(2)}%
            </span>
            {focusedItem.leadStock && (
              <span className="truncate text-indigo-200">
                领涨：{focusedItem.leadStock}
              </span>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center justify-between text-slate-400">
            <span>
              上方：<strong className="text-emerald-300">撤离资金源</strong> ─▶{' '}
              <strong className="text-rose-300">承接目的行业</strong>
            </span>
            <span className="hidden sm:inline">下方：48 行业全览（悬停联动 · 点击下钻个股）</span>
          </div>
        )}
      </div>

      {/* LOWER TIER: All-48 High-Density Crisp Native Pill Matrix (Zero Scroll on Desktop) */}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
        {inflowSectors.length > 0 && (
          <div>
            <div className="mb-1 flex items-center justify-between px-0.5 text-xs">
              <span className="font-semibold text-red-300">
                ● 净流入阵营 ({inflowSectors.length})
              </span>
              <span className="text-slate-500">点击查看主力净买入前排个股</span>
            </div>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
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
                    className={`relative flex h-[23px] cursor-pointer items-center justify-between overflow-hidden rounded border-l-2 border px-1.5 text-left transition ${
                      isFocus
                        ? 'border-rose-400 border-l-rose-400 bg-rose-500/20'
                        : 'border-white/[0.06] border-l-rose-500/80 bg-[#121622] hover:border-rose-400/50'
                    }`}
                  >
                    <div
                      className="pointer-events-none absolute inset-y-0 left-0 bg-red-500/15"
                      style={{ width: `${barW}%` }}
                    />
                    <span className="relative z-10 truncate text-xs font-medium text-slate-100">
                      {item.label}
                    </span>
                    <span className="relative z-10 ml-1 shrink-0 font-mono text-xs font-bold text-red-400 tabular-nums">
                      +{item.signedNetYi.toFixed(1)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {outflowSectors.length > 0 && (
          <div>
            <div className="mb-1 flex items-center justify-between px-0.5 text-xs">
              <span className="font-semibold text-emerald-300">
                ● 净流出阵营 ({outflowSectors.length})
              </span>
              <span className="text-slate-500">按净流出金额降序全市场展示</span>
            </div>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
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
                    className={`relative flex h-[23px] cursor-pointer items-center justify-between overflow-hidden rounded border-l-2 border px-1.5 text-left transition ${
                      isFocus
                        ? 'border-emerald-400 border-l-emerald-400 bg-emerald-500/20'
                        : 'border-white/[0.06] border-l-emerald-500/75 bg-[#0e141e] hover:border-emerald-400/50'
                    }`}
                  >
                    <div
                      className="pointer-events-none absolute inset-y-0 right-0 bg-emerald-500/14"
                      style={{ width: `${barW}%` }}
                    />
                    <span className="relative z-10 truncate text-xs font-medium text-slate-200">
                      {item.label}
                    </span>
                    <span className="relative z-10 ml-1 shrink-0 font-mono text-xs font-bold text-emerald-400 tabular-nums">
                      {item.signedNetYi.toFixed(1)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
