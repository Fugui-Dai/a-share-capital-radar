'use client';

import React, { useEffect, useState } from 'react';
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
  const quoteMap = new Map(quotes.map((q) => [q.tsCode, q]));
  const [armedCode, setArmedCode] = useState<string | null>(null);

  useEffect(() => {
    if (!armedCode) return;
    const t = setTimeout(() => setArmedCode(null), 3000);
    return () => clearTimeout(t);
  }, [armedCode]);

  return (
    <div
      aria-label="我的自选实时盯盘"
      className="bd-card flex h-9 flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar rounded-xl border px-3 text-xs tabular-nums whitespace-nowrap"
    >
      <div className="flex shrink-0 items-center gap-1 font-semibold text-amber-300">
        <Star className="h-3 w-3" fill="currentColor" />
        <span>自选({watchedCodes.length})</span>
      </div>

      <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar">
        {watchedCodes.length === 0 ? (
          <span className="text-slate-400">
            暂未添加自选股 — 顶部搜索或点击任意个股，在详情窗右上角点击「★ 加自选」即可固定在此实时盯盘（增删不挤压页面）
          </span>
        ) : (
          watchedCodes.map((tsCode) => {
            const q = quoteMap.get(tsCode);
            const up = (q?.changePct ?? 0) > 0;
            const down = (q?.changePct ?? 0) < 0;
            const mainNet = q?.mainNetYi ?? null;
            const isArmed = armedCode === tsCode;

            return (
              <div
                key={tsCode}
                className="bd-inset group flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.08] py-0.5 pl-2 pr-1 transition hover:border-cyan-500/40"
              >
                <button
                  type="button"
                  onClick={() => onSelectStock(tsCode)}
                  className="flex cursor-pointer items-center gap-1.5 text-left"
                >
                  <span className="font-medium text-white group-hover:text-cyan-200">
                    {q?.name ?? tsCode.split('.')[0]}
                  </span>
                  {q && q.price > 0 && (
                    <>
                      <span className="font-mono text-slate-200">
                        ¥{q.price.toFixed(2)}
                      </span>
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
                    </>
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
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!isArmed) {
                      setArmedCode(tsCode);
                      return;
                    }
                    setArmedCode(null);
                    onRemoveWatch(tsCode);
                  }}
                  title={isArmed ? '再次点击确认移出自选' : '移出自选（需点击两次防误触）'}
                  aria-label={`移出 ${q?.name ?? tsCode}`}
                  className={`cursor-pointer rounded px-1 py-0.5 transition ${
                    isArmed
                      ? 'bg-rose-500/25 text-xs font-semibold text-rose-200'
                      : 'text-slate-400 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  {isArmed ? '删?' : <X className="h-3 w-3" />}
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
