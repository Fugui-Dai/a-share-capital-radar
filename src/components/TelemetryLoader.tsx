'use client';

import React from 'react';
import { Activity } from 'lucide-react';

interface ShimmerBlockProps {
  className?: string;
  /** Optional stagger delay in ms for smooth wave sweep */
  delayMs?: number;
}

/**
 * Directional titanium shimmer skeleton block (Zero-CLS replacement for animate-pulse).
 */
export function ShimmerBlock({ className = '', delayMs }: ShimmerBlockProps) {
  return (
    <div
      aria-hidden="true"
      className={`v6-skeleton rounded ${className}`}
      style={delayMs ? { animationDelay: `${delayMs}ms` } : undefined}
    />
  );
}

interface TopSyncBarProps {
  active: boolean;
  className?: string;
}

/**
 * Zero-height 2px hairline laser sync bar mounted on top edge of a relative panel.
 * Keeps existing data visible during symbol/timeframe switches without flashing.
 */
export function TopSyncBar({ active, className = '' }: TopSyncBarProps) {
  return (
    <div
      aria-hidden="true"
      className={`v6-top-sync-bar transition-opacity duration-200 ${
        active ? 'opacity-100' : 'opacity-0'
      } ${className}`}
    />
  );
}

interface ChartTelemetryVeilProps {
  loading: boolean;
  hasExistingBars: boolean;
  label: string;
}

const CANDLE_SILHOUETTES: ReadonlyArray<{
  x: number;
  wickTop: number;
  wickBot: number;
  bodyTop: number;
  bodyH: number;
  bull: boolean;
}> = [
  { x: 18, wickTop: 58, wickBot: 86, bodyTop: 64, bodyH: 14, bull: true },
  { x: 34, wickTop: 52, wickBot: 78, bodyTop: 58, bodyH: 12, bull: true },
  { x: 50, wickTop: 54, wickBot: 82, bodyTop: 60, bodyH: 15, bull: false },
  { x: 66, wickTop: 48, wickBot: 74, bodyTop: 53, bodyH: 13, bull: true },
  { x: 82, wickTop: 42, wickBot: 68, bodyTop: 47, bodyH: 14, bull: true },
  { x: 98, wickTop: 46, wickBot: 72, bodyTop: 52, bodyH: 11, bull: false },
  { x: 114, wickTop: 38, wickBot: 66, bodyTop: 43, bodyH: 15, bull: true },
  { x: 130, wickTop: 30, wickBot: 58, bodyTop: 35, bodyH: 16, bull: true },
  { x: 146, wickTop: 34, wickBot: 62, bodyTop: 40, bodyH: 13, bull: false },
  { x: 162, wickTop: 28, wickBot: 54, bodyTop: 33, bodyH: 14, bull: true },
  { x: 178, wickTop: 24, wickBot: 52, bodyTop: 29, bodyH: 15, bull: true },
  { x: 194, wickTop: 28, wickBot: 56, bodyTop: 34, bodyH: 12, bull: false },
  { x: 210, wickTop: 22, wickBot: 48, bodyTop: 26, bodyH: 14, bull: true },
  { x: 226, wickTop: 18, wickBot: 44, bodyTop: 22, bodyH: 15, bull: true },
];

/**
 * Non-flashing chart loading overlay:
 * - Cold load (no bars yet): subtle deterministic candlestick silhouette + horizontal scan beam.
 * - Warm switch (already has bars): keeps existing chart visible, shows only top 2px laser sync bar
 *   and a compact floating pill in the top-right corner.
 */
export function ChartTelemetryVeil({
  loading,
  hasExistingBars,
  label,
}: ChartTelemetryVeilProps) {
  if (hasExistingBars) {
    return (
      <>
        <TopSyncBar active={loading} />
        <div
          aria-live="polite"
          className={`pointer-events-none absolute right-3 top-2.5 z-20 inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-[#080d17]/90 px-2.5 py-1 text-[11px] font-medium text-sky-200 shadow-lg backdrop-blur-sm transition-opacity duration-200 ${
            loading ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <Activity className="h-3 w-3 text-sky-400" aria-hidden="true" />
          <span>{label}</span>
        </div>
      </>
    );
  }

  return (
    <div
      aria-live="polite"
      className={`pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center overflow-hidden bg-[#070a10]/92 transition-opacity duration-200 ${
        loading ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <TopSyncBar active={loading} />
      {loading && <div className="v6-scan-beam" aria-hidden="true" />}
      <div className="relative flex flex-col items-center gap-2.5 px-4">
        <svg
          viewBox="0 0 244 100"
          className="h-20 w-56 opacity-45"
          aria-hidden="true"
        >
          {[22, 48, 74].map((gy) => (
            <line
              key={gy}
              x1="6"
              y1={gy}
              x2="238"
              y2={gy}
              stroke="rgba(148,163,184,0.12)"
              strokeDasharray="3 3"
              strokeWidth="0.8"
            />
          ))}
          {CANDLE_SILHOUETTES.map((c) => (
            <g key={c.x}>
              <line
                x1={c.x}
                y1={c.wickTop}
                x2={c.x}
                y2={c.wickBot}
                stroke={c.bull ? 'rgba(248,113,113,0.45)' : 'rgba(52,211,153,0.45)'}
                strokeWidth="1.2"
              />
              <rect
                x={c.x - 3.5}
                y={c.bodyTop}
                width="7"
                height={c.bodyH}
                rx="1"
                fill={c.bull ? 'rgba(248,113,113,0.28)' : 'rgba(52,211,153,0.28)'}
                stroke={c.bull ? 'rgba(248,113,113,0.55)' : 'rgba(52,211,153,0.55)'}
                strokeWidth="0.8"
              />
            </g>
          ))}
        </svg>
        <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#0b111d]/90 px-3 py-1 text-xs text-slate-300">
          <Activity className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
          <span>{label}</span>
        </div>
      </div>
    </div>
  );
}
