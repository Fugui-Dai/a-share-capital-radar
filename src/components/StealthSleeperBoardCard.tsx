'use client';

import React from 'react';
import { Eye, Sparkles, Zap } from 'lucide-react';
import type { StealthSleeperItem } from '@/app/api/market/stealth/route';
import { formatArrowPct } from '@/lib/market-utils';
import { ShimmerBlock } from './TelemetryLoader';

interface StealthSleeperBoardCardProps {
  items: StealthSleeperItem[];
  loading?: boolean;
  error?: string;
  onSelectStock: (tsCode: string) => void;
  onTradeStock?: (tsCode: string) => void;
}

export default function StealthSleeperBoardCard({
  items,
  loading = false,
  error,
  onSelectStock,
  onTradeStock,
}: StealthSleeperBoardCardProps) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col pt-2">
      <div className="mb-2 flex shrink-0 items-center justify-between border-b border-slate-800/80 pb-2 text-xs text-slate-400">
        <span className="flex items-center gap-1.5 text-amber-200">
          <Eye className="h-3.5 w-3.5 text-amber-300" />
          <span>低位暗买未爆发潜力股</span>
        </span>
        <span className="font-mono text-slate-400">15~220亿流通</span>
      </div>

      {loading && items.length === 0 ? (
        <div className="min-h-0 flex-1 space-y-2 overflow-hidden pr-0.5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={`stealth-sk-${idx}`}
              className="flex h-[94px] flex-col justify-between rounded-xl border border-white/[0.06] bg-[#101521] px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <ShimmerBlock className="h-5 w-16" delayMs={idx * 50} />
                  <ShimmerBlock className="h-4 w-16" delayMs={idx * 50 + 25} />
                </div>
                <ShimmerBlock className="h-4 w-20" delayMs={idx * 50 + 40} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <ShimmerBlock className="h-3 w-28" delayMs={idx * 50 + 60} />
                <ShimmerBlock className="h-3 w-24" delayMs={idx * 50 + 80} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <ShimmerBlock className="h-3.5 w-44" delayMs={idx * 50 + 100} />
                <ShimmerBlock className="h-6 w-14 rounded-md" delayMs={idx * 50 + 120} />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center text-xs text-slate-400">
          <span>{error ? `扫描暂不可用：${error}` : '当前盘面暂无同时满足量价背离与暗买阈值的潜伏股'}</span>
          <span className="text-[11px] text-slate-500">需满足涨幅 -2.5%~+3.8%、量比 1.25~4.5x、主力净比 ≥ 5%</span>
        </div>
      ) : (
        <div className="v6-data-reveal min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
          {items.map((st, idx) => (
            <div
              key={st.tsCode}
              role="button"
              tabIndex={0}
              onClick={() => onSelectStock(st.tsCode)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectStock(st.tsCode);
                }
              }}
              className="group flex w-full cursor-pointer flex-col justify-between gap-1.5 rounded-xl border border-white/[0.07] bg-[#101521] px-3 py-2.5 text-left transition hover:border-amber-400/50 hover:bg-[#161c2c]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-xs font-bold text-amber-300">
                    #{idx + 1} · {st.stealthScore}分
                  </span>
                  <span className="truncate text-sm font-bold text-white group-hover:text-amber-200">
                    {st.name}
                  </span>
                  {st.hasExplosiveGene60d && (
                    <span className="shrink-0 rounded border border-rose-400/40 bg-rose-500/20 px-1.5 py-0.5 text-[11px] font-bold leading-none text-rose-200">
                      基因+{st.maxSingleDayPct60d}%
                    </span>
                  )}
                  <span className="font-mono text-xs text-slate-400">{st.code}</span>
                </div>
                <div className="shrink-0 font-mono text-xs tabular-nums">
                  <span className="mr-1.5 text-slate-200">
                    {Number.isFinite(st.price) ? st.price.toFixed(2) : '--'}
                  </span>
                  <span
                    className={`font-bold ${
                      st.changePct > 0
                        ? 'text-red-400'
                        : st.changePct < 0
                          ? 'text-emerald-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {formatArrowPct(st.changePct, 2)}
                  </span>
                </div>
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-xs text-slate-300 tabular-nums">
                <span className="truncate font-sans text-slate-400">
                  {st.sector} · 流通 {st.circMvYi}亿
                </span>
                <span className="shrink-0">
                  暗买 <strong className="text-red-300">+{st.mainNetRatioPct}%</strong> · 量比{' '}
                  <strong className="text-sky-300">{st.volumeRatio}x</strong>
                </span>
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-amber-200/85">
                <div className="flex min-w-0 items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className="truncate">{st.baseNote}</span>
                </div>
                {onTradeStock && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTradeStock(st.tsCode);
                    }}
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-sky-400/40 bg-sky-500/15 px-2.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/30"
                  >
                    <Zap className="h-3 w-3" />
                    <span>去交易</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
