'use client';

import React from 'react';
import { Eye, Sparkles } from 'lucide-react';
import type { StealthSleeperItem } from '@/app/api/market/stealth/route';
import { formatArrowPct } from '@/lib/market-utils';

interface StealthSleeperBoardCardProps {
  items: StealthSleeperItem[];
  onSelectStock: (tsCode: string) => void;
}

export default function StealthSleeperBoardCard({
  items,
  onSelectStock,
}: StealthSleeperBoardCardProps) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col pt-2">
      <div className="mb-1.5 flex shrink-0 items-center justify-between border-b border-slate-800/80 pb-1.5 text-xs text-slate-400">
        <span className="flex items-center gap-1 text-amber-200">
          <Eye className="h-3.5 w-3.5 text-amber-300" />
          <span>不追高 · 专挖低位暗买未爆发连板胚子</span>
        </span>
        <span className="font-mono text-slate-400">20~220亿弹性</span>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
          正在全市场扫描量价背离潜伏股...
        </div>
      ) : (
        <div
          className={`min-h-0 flex-1 overflow-y-auto pr-0.5 ${
            items.length <= 5 ? 'grid auto-rows-fr gap-1.5' : 'space-y-1.5'
          }`}
        >
          {items.map((st, idx) => (
            <button
              key={st.tsCode}
              type="button"
              onClick={() => onSelectStock(st.tsCode)}
              className="group flex h-full w-full cursor-pointer flex-col justify-between rounded-lg border border-white/[0.06] bg-[#101521] px-2.5 py-2 text-left transition hover:border-amber-400/50 hover:bg-[#161c2c]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="rounded bg-amber-500/20 px-1 py-0.5 font-mono text-xs font-bold text-amber-300">
                    #{idx + 1} · {st.stealthScore}分
                  </span>
                  <span className="truncate font-bold text-white group-hover:text-amber-200">
                    {st.name}
                  </span>
                  {st.hasExplosiveGene60d && (
                    <span className="shrink-0 rounded border border-rose-400/40 bg-rose-500/20 px-1 py-0 text-xs font-bold text-rose-200">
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

              <div className="mt-1 flex items-center justify-between gap-2 font-mono text-xs text-slate-300 tabular-nums">
                <span className="truncate text-slate-400">
                  {st.sector} · 流通 {st.circMvYi}亿
                </span>
                <span className="shrink-0">
                  暗买 <strong className="text-red-300">+{st.mainNetRatioPct}%</strong> · 量比{' '}
                  <strong className="text-cyan-300">{st.volumeRatio}x</strong>
                </span>
              </div>

              <div className="mt-1 flex items-center gap-1 truncate text-xs text-amber-200/80">
                <Sparkles className="h-3 w-3 shrink-0 text-amber-300" />
                <span className="truncate">{st.baseNote}</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
