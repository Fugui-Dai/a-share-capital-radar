'use client';

import React from 'react';
import { formatArrowYiSmart } from '@/lib/market-utils';
import { matchHoldingsIndustry } from '@/lib/sector-map';
import { IndustryFlowItem } from '@/lib/types';

interface IndustryDivergingHistogramProps {
  items: IndustryFlowItem[];
  reportPeriod?: string;
  activeIndustry?: string;
  maxItems?: number;
  onSelectIndustry?: (industry: string) => void;
}

export default function IndustryDivergingHistogram({
  items,
  reportPeriod,
  activeIndustry,
  maxItems = 10,
  onSelectIndustry,
}: IndustryDivergingHistogramProps) {
  const topItems = items.slice(0, maxItems);
  const maxSide = Math.max(
    ...topItems.flatMap((i) => [i.addMvYi, i.reduceMvYi]),
    1
  );

  return (
    <div className="bd-card flex h-full flex-col justify-between rounded-xl border p-3.5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-turbopack text-[15px] font-bold">
              行业增减持 (亿)
            </h3>
            {reportPeriod && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-300">
                {reportPeriod}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-xs bg-emerald-500" />
              减持
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-xs bg-red-500" />
              增持
            </span>
          </div>
        </div>

        <div className="mt-2 flex items-center gap-1.5 border-b border-slate-700/80 pb-1.5 text-xs text-slate-300">
          <span className="w-[116px] shrink-0">行业</span>
          <span className="flex-1 whitespace-nowrap text-center text-xs">
            减持 ← 0 → 增持
          </span>
          <span className="w-11 shrink-0 text-right">变动</span>
          <span className="w-[60px] shrink-0 text-right">净变动</span>
        </div>
      </div>

      {topItems.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-10 text-xs text-slate-400">
          当期暂无显著行业增减持变动记录
        </div>
      ) : (
        <div className="relative mt-2 flex flex-1 flex-col justify-between gap-1.5">
          <div className="pointer-events-none absolute top-0 bottom-0 left-[126px] right-[115px] z-10">
            <div
              className="h-full border-l border-dashed border-slate-500/80"
              style={{ marginLeft: '48%' }}
            />
          </div>
          {topItems.map((item) => {
            const leftPct = Math.min(48, (item.reduceMvYi / maxSide) * 48);
            const rightPct = Math.min(44, (item.addMvYi / maxSide) * 44);
            const totalTurnoverMvYi = item.addMvYi + item.reduceMvYi;
            const isSelected = Boolean(
              activeIndustry?.trim() &&
                matchHoldingsIndustry(item.industry, activeIndustry)
            );
            return (
              <button
                key={item.industry}
                type="button"
                onClick={() => onSelectIndustry?.(item.industry)}
                className={`flex h-7 w-full items-center gap-1.5 rounded px-1 text-left text-xs transition ${
                  isSelected
                    ? 'bg-blue-500/20 ring-1 ring-blue-500/40'
                    : 'hover:bg-slate-800/60'
                }`}
              >
                <span
                  title={item.industry}
                  className="w-[116px] shrink-0 truncate font-medium text-slate-200"
                >
                  {item.industry}
                </span>

                <div className="relative flex h-4 flex-1 items-center">
                  <div className="flex w-[48%] justify-end pr-1">
                    {item.reduceMvYi > 0 && (
                      <div
                        className="h-2.5 rounded-l-xs bg-emerald-500/85"
                        style={{
                          width: `${Math.max(4, (leftPct / 48) * 100)}%`,
                        }}
                      />
                    )}
                  </div>

                  <div className="flex w-[52%] justify-start pl-1">
                    {item.addMvYi > 0 && (
                      <div
                        className="h-2.5 rounded-r-xs bg-red-500/85"
                        style={{
                          width: `${Math.max(4, (rightPct / 44) * 100)}%`,
                        }}
                      />
                    )}
                  </div>
                </div>

                <span className="w-11 shrink-0 text-right font-mono text-xs tabular-nums text-slate-300">
                  {totalTurnoverMvYi.toFixed(0)}亿
                </span>

                <span
                  className={`w-[64px] shrink-0 text-right font-mono text-xs tabular-nums ${
                    item.netMvYi > 0
                      ? 'text-red-400'
                      : item.netMvYi < 0
                      ? 'text-emerald-400'
                      : 'text-slate-300'
                  }`}
                >
                  {formatArrowYiSmart(item.netMvYi)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
