'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Search, X, Zap } from 'lucide-react';
import type { StockSearchResultItem } from '@/app/api/market/search/route';

interface GlobalStockSearchProps {
  onSelectStock: (tsCode: string) => void;
  onTradeStock?: (tsCode: string) => void;
}

export default function GlobalStockSearch({
  onSelectStock,
  onTradeStock,
}: GlobalStockSearchProps) {
  const [query, setQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [items, setItems] = useState<StockSearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/market/search?q=${encodeURIComponent(q)}`,
          { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
        );
        if (!cancelled && res.ok) {
          const json = await res.json();
          setItems(Array.isArray(json.items) ? json.items : []);
          setSearchedQuery(q);
        }
      } catch {
        if (!cancelled) {
          setItems([]);
          setSearchedQuery(q);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const trimmedQuery = query.trim();
  const canSubmitFirst =
    !loading && searchedQuery === trimmedQuery && items.length > 0;

  return (
    <div ref={boxRef} className="relative w-full max-w-[440px] sm:w-[220px] xl:w-[270px] 2xl:w-[300px]">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
        <input
          type="text"
          role="combobox"
          aria-label="搜全A股代码或简称"
          aria-controls="global-stock-search-listbox"
          aria-expanded={Boolean(open && trimmedQuery)}
          aria-autocomplete="list"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const val = e.target.value;
            const trimmed = val.trim();
            setQuery(val);
            if (!trimmed) {
              setItems([]);
              setSearchedQuery('');
              setLoading(false);
            } else {
              setLoading(true);
            }
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
            } else if (e.key === 'Enter' && canSubmitFirst) {
              e.preventDefault();
              onSelectStock(items[0].tsCode);
              setOpen(false);
            }
          }}
          placeholder="搜全A股代码/简称 · 估值/筹码/主力诊股"
          className="h-9 w-full rounded-xl border border-slate-700/80 bg-[#131822] pr-7 pl-8 text-xs text-slate-100 placeholder:text-slate-400 outline-none transition focus:border-amber-400/60 focus:bg-[#171e2b]"
        />
        {loading ? (
          <Loader2 className="absolute right-2.5 h-3.5 w-3.5 animate-spin text-amber-400" aria-hidden="true" />
        ) : query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setSearchedQuery('');
              setItems([]);
              setLoading(false);
              setOpen(false);
            }}
            aria-label="清空搜索"
            className="absolute right-2 rounded p-1 text-slate-300 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>

      {open && query.trim() && (
        <div
          id="global-stock-search-listbox"
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 overflow-hidden rounded-xl border border-slate-600/80 bg-[#0f131a]/98 shadow-2xl backdrop-blur-xl"
        >
          {items.length > 0 ? (
            <div className="divide-y divide-white/[0.05]">
              {items.map((item) => (
                <div
                  key={item.tsCode}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs transition hover:bg-white/[0.06]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectStock(item.tsCode);
                      setOpen(false);
                    }}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-semibold text-white">
                        {item.name}
                      </span>
                      <span className="font-mono text-xs text-slate-400">
                        {item.code}
                      </span>
                    </div>
                    <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-xs text-cyan-300">
                      {item.marketLabel} · 研判
                    </span>
                  </button>
                  {onTradeStock && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTradeStock(item.tsCode);
                        setOpen(false);
                      }}
                      title="直达交易台下单"
                      className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/30"
                    >
                      <Zap className="h-3 w-3" />
                      <span>交易</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="px-3 py-3 text-center text-xs text-slate-300">
              {loading ? '正在检索沪深京A股...' : '未找到匹配的A股代码或简称'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
