'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import type { StockSearchResultItem } from '@/app/api/market/search/route';

interface GlobalStockSearchProps {
  onSelectStock: (tsCode: string) => void;
}

export default function GlobalStockSearch({
  onSelectStock,
}: GlobalStockSearchProps) {
  const [query, setQuery] = useState('');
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
      if (!cancelled) setLoading(true);
      try {
        const res = await fetch(
          `/api/market/search?q=${encodeURIComponent(q)}`,
          { cache: 'no-store' }
        );
        if (!cancelled && res.ok) {
          const json = await res.json();
          setItems(Array.isArray(json.items) ? json.items : []);
        }
      } catch {
        if (!cancelled) setItems([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <div ref={boxRef} className="relative w-full max-w-[440px] sm:w-[340px] lg:w-[420px]">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-300" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            if (!val.trim()) {
              setItems([]);
              setLoading(false);
            }
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
            } else if (e.key === 'Enter' && items.length > 0) {
              e.preventDefault();
              onSelectStock(items[0].tsCode);
              setOpen(false);
            }
          }}
          placeholder="搜全A股代码/简称 · 估值/筹码/主力诊股"
          className="w-full rounded-lg border border-slate-700/80 bg-[#131822] py-1.5 pr-7 pl-8 text-xs text-slate-100 placeholder:text-slate-400 outline-none transition focus:border-amber-400/60 focus:bg-[#171e2b]"
        />
        {loading ? (
          <Loader2 className="absolute right-2.5 h-3.5 w-3.5 animate-spin text-amber-400" />
        ) : query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setItems([]);
              setOpen(false);
            }}
            aria-label="清空搜索"
            className="absolute right-2 rounded p-0.5 text-slate-300 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>

      {open && query.trim() && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 overflow-hidden rounded-xl border border-slate-600/80 bg-[#0f131a]/98 shadow-2xl backdrop-blur-xl">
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
