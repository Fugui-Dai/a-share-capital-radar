'use client';

import React from 'react';
import { Star, X } from 'lucide-react';
import type { WatchlistQuoteItem } from '@/app/api/market/quotes/route';
import { formatArrowPct, formatArrowYiSmart } from '@/lib/market-utils';

interface WatchlistBarProps {
  watchedCodes: string[];
  quotes: WatchlistQuoteItem[];
  onSelectStock: (tsCode: string) => void;
  onRemoveWatch: (tsCode: string) => void;
}

export default function WatchlistBar({
  watchedCodes,
  quotes,
  onSelectStock,
  onRemoveWatch,
}: WatchlistBarProps) {
  if (watchedCodes.length === 0) return null;

  const quoteMap = new Map(quotes.map((q) => [q.tsCode, q]));

  return (
    <div
      aria-label="我的自选实时盯盘"
      className="bd-card flex flex-wrap items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs tabular-nums"
    >
      <div className="flex shrink-0 items-center gap-1 font-semibold text-amber-300">
        <Star className="h-3 w-3" fill="currentColor" />
        <span>自选({watchedCodes.length})</span>
      </div>

      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {watchedCodes.map((tsCode) => {
          const q = quoteMap.get(tsCode);
          const up = (q?.changePct ?? 0) > 0;
          const down = (q?.changePct ?? 0) < 0;
          const mainNet = q?.mainNetYi ?? null;

          return (
            <div
              key={tsCode}
              className="bd-inset group flex items-center gap-1 rounded-md border border-white/[0.08] pl-2 pr-1 py-0.5 transition hover:border-cyan-500/40"
            >
              <button
                type="button"
                onClick={() => onSelectStock(tsCode)}
                className="flex items-center gap-1.5 text-left"
              >
                <span className="font-medium text-white group-hover:text-cyan-200">
                  {q?.name ?? tsCode.split('.')[0]}
                </span>
                {q && q.price > 0 && (
                  <span
                    className={`font-mono font-semibold ${
                      up
                        ? 'text-red-400'
                        : down
                          ? 'text-emerald-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {formatArrowPct(q.changePct, 2)}
                  </span>
                )}
                {mainNet !== null && (
                  <span
                    className={`font-mono text-xs ${
                      mainNet >= 0 ? 'text-rose-300' : 'text-emerald-300'
                    }`}
                  >
                    主力{formatArrowYiSmart(mainNet)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => onRemoveWatch(tsCode)}
                title="移出自选"
                aria-label={`移出 ${q?.name ?? tsCode}`}
                className="rounded p-0.5 text-slate-300 transition hover:bg-white/[0.08] hover:text-slate-200"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
