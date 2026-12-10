'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Layers, RefreshCw } from 'lucide-react';
import type { OrderbookPayload } from '@/app/api/market/orderbook/route';
import type { AllMarketTabId } from '@/lib/global-markets';
import { LiveFlashNumber } from './LiveTickerValue';
import { ShimmerBlock, TopSyncBar } from './TelemetryLoader';

interface OrderbookLadderPanelProps {
  market: AllMarketTabId;
  symbol: string;
  lastPrice: number;
  changePct: number;
  decimals: number;
  atrPct?: number | null;
  entryPrice?: number | null;
  canSellForT?: boolean;
  inTradingSession?: boolean;
  onBookUpdate?: (payload: OrderbookPayload) => void;
  onPickLimitPrice: (price: number, sideHint: 'BUY' | 'SELL') => void;
  onQuickSwingT: (mode: 'HIGH_SELL' | 'LOW_BUY', price: number) => void;
}

type PanelMode = 'SPLIT' | 'BOOK' | 'TAPE';

function fmtPx(v: number, decimals: number): string {
  if (!Number.isFinite(v) || v <= 0) return '--';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(decimals, 2),
    maximumFractionDigits: decimals,
  });
}

function fmtSize(sz: number): string {
  if (!Number.isFinite(sz) || sz <= 0) return '--';
  if (sz >= 10000) return `${(sz / 10000).toFixed(1)}万`;
  if (sz >= 1000) return `${(sz / 1000).toFixed(1)}k`;
  return sz < 10 ? sz.toFixed(2) : Math.round(sz).toLocaleString('en-US');
}

export default function OrderbookLadderPanel({
  market,
  symbol,
  lastPrice,
  changePct,
  decimals,
  atrPct,
  entryPrice,
  canSellForT = false,
  inTradingSession = true,
  onBookUpdate,
  onPickLimitPrice,
  onQuickSwingT,
}: OrderbookLadderPanelProps) {
  const [book, setBook] = useState<OrderbookPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<PanelMode>('SPLIT');
  const [freshTradeIds, setFreshTradeIds] = useState<Set<string>>(() => new Set());
  const seenTradeIdsRef = useRef<Set<string>>(new Set());
  const lastSymbolRef = useRef<string>('');
  const onBookUpdateRef = useRef(onBookUpdate);
  const lastPriceRef = useRef(lastPrice);
  const atrPctRef = useRef(atrPct);
  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onBookUpdateRef.current = onBookUpdate;
  }, [onBookUpdate]);

  useEffect(() => {
    lastPriceRef.current = lastPrice;
  }, [lastPrice]);

  useEffect(() => {
    atrPctRef.current = atrPct;
  }, [atrPct]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  const loadBook = useCallback(async () => {
    const px = lastPriceRef.current;
    if (!symbol || px <= 0) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const url = `/api/market/orderbook?market=${encodeURIComponent(market)}&symbol=${encodeURIComponent(symbol)}&price=${encodeURIComponent(String(px))}&atrPct=${encodeURIComponent(String(atrPctRef.current ?? 2.0))}`;
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (res.ok && seq === reqSeqRef.current) {
        const json = (await res.json()) as OrderbookPayload;
        if (json?.ok && seq === reqSeqRef.current) {
          setBook(json);
          onBookUpdateRef.current?.(json);
          const symKey = `${market}:${symbol}`;
          if (lastSymbolRef.current !== symKey) {
            lastSymbolRef.current = symKey;
            seenTradeIdsRef.current = new Set((json.trades ?? []).map((t) => t.id));
            setFreshTradeIds(new Set());
          } else {
            const newlyArrived = new Set<string>();
            for (const t of json.trades ?? []) {
              if (!seenTradeIdsRef.current.has(t.id)) {
                newlyArrived.add(t.id);
                seenTradeIdsRef.current.add(t.id);
              }
            }
            if (seenTradeIdsRef.current.size > 160) {
              seenTradeIdsRef.current = new Set((json.trades ?? []).map((t) => t.id));
            }
            setFreshTradeIds(newlyArrived);
            if (newlyArrived.size > 0) {
              if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
              flashTimerRef.current = setTimeout(() => {
                setFreshTradeIds(new Set());
              }, 820);
            }
          }
        }
      }
    } catch {
      // keep previous ladder on transient error / abort
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [market, symbol]);

  useEffect(() => {
    const pollMs = market === 'CRYPTO' || inTradingSession ? 3000 : 15000;
    const raf = requestAnimationFrame(() => {
      void loadBook();
    });
    const timer = setInterval(() => {
      void loadBook();
    }, pollMs);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [loadBook, market, inTradingSession]);

  const spreadMult = Math.max(0.012, Math.min(0.025, ((atrPct ?? 2.0) * 0.7) / 100));
  const tSellPx = Number((lastPrice * (1 + spreadMult)).toFixed(decimals));
  const tBuyPx = Number((lastPrice * (1 - spreadMult)).toFixed(decimals));
  const spreadPctText = (spreadMult * 100).toFixed(1);

  const slotCount = viewMode === 'SPLIT' ? 4 : 5;
  const asksList =
    viewMode === 'SPLIT' ? (book?.asks ?? []).slice(-4) : (book?.asks ?? []);
  const bidsList =
    viewMode === 'SPLIT' ? (book?.bids ?? []).slice(0, 4) : (book?.bids ?? []);
  const tradesList = book?.trades ?? [];
  const committeePct = book?.quoteSnapshot?.committeeRatioPct ?? null;
  const isWarmSync = loading && Boolean(book);

  return (
    <div className="hud-frame relative flex h-full flex-col justify-between overflow-hidden rounded-xl border p-2.5 text-xs tabular-nums">
      <TopSyncBar active={loading} />
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        {/* Header + Mode Switcher (Fixed 2-row layout for 240px column — zero vertical wrap) */}
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-white/[0.07] pb-2">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span className="truncate whitespace-nowrap text-xs font-bold text-white">
                {book?.mode === 'LIVE_BOOK' ? '盘口·逐笔' : '价位梯阵'}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <span className="whitespace-nowrap rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {market === 'CRYPTO' || inTradingSession ? '3s' : '15s'}
              </span>
              <button
                type="button"
                onClick={() => void loadBook()}
                title="刷新买卖盘口与逐笔成交"
                className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-slate-400 hover:bg-white/[0.06] hover:text-white"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin text-sky-300' : ''}`} />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-0.5 rounded-md border border-white/[0.08] bg-[#080b12] p-0.5 text-[11px]">
            {(
              [
                { id: 'SPLIT', label: '分屏' },
                { id: 'BOOK', label: '盘口' },
                { id: 'TAPE', label: '逐笔' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setViewMode(m.id)}
                className={`cursor-pointer whitespace-nowrap rounded py-0.5 text-center font-semibold transition ${
                  viewMode === m.id
                    ? 'bg-sky-500/25 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* ORDERBOOK SECTION */}
        {(viewMode === 'SPLIT' || viewMode === 'BOOK') && (
          <div className="shrink-0 space-y-1">
            <div className="flex items-center justify-between px-1 text-[10px] text-slate-500">
              <span>档位</span>
              <span>
                价格
                {book?.spreadBps !== null && book?.spreadBps !== undefined
                  ? ` (${book.spreadBps}bp)`
                  : ''}
              </span>
              <span>{book?.mode === 'LIVE_BOOK' ? '量' : '强度'}</span>
            </div>

            {/* Asks (Zero-CLS locked slot height) */}
            <div className={`space-y-0.5 transition-opacity duration-200 ${isWarmSync ? 'opacity-75' : 'opacity-100'}`}>
              {asksList.length > 0
                ? asksList.map((lv) => (
                    <button
                      key={`ask-${lv.label}-${lv.price}`}
                      type="button"
                      onClick={() => onPickLimitPrice(lv.price, 'SELL')}
                      className="v6-data-reveal group relative flex h-7 w-full cursor-pointer items-center justify-between overflow-hidden rounded px-2 text-xs transition hover:bg-white/[0.08]"
                    >
                      <div
                        className="vfx-depth-bar v6-laser-ask pointer-events-none absolute inset-y-0 right-0"
                        style={{ width: '100%', transform: `scaleX(${lv.depthPct / 100})` }}
                      />
                      <span className="relative z-10 font-mono text-[11px] text-slate-400 group-hover:text-white">
                        {lv.label}
                      </span>
                      <span className="relative z-10 font-mono font-semibold text-emerald-300">
                        {fmtPx(lv.price, decimals)}
                      </span>
                      <span className="relative z-10 font-mono text-[11px] text-slate-300">
                        {book?.mode === 'LIVE_BOOK' ? fmtSize(lv.size) : `${lv.depthPct}%`}
                      </span>
                    </button>
                  ))
                : Array.from({ length: slotCount }).map((_, idx) => (
                    <div
                      key={`ask-sk-${idx}`}
                      className="flex h-7 w-full items-center justify-between rounded bg-white/[0.015] px-2"
                    >
                      <ShimmerBlock className="h-3 w-7" delayMs={idx * 55} />
                      <ShimmerBlock className="h-3 w-14" delayMs={idx * 55 + 30} />
                      <ShimmerBlock className="h-3 w-9" delayMs={idx * 55 + 60} />
                    </div>
                  ))}
            </div>

            {/* Mid-Price Hero Flash Strip */}
            <div className="flex items-center justify-between gap-1.5 rounded-lg border border-white/[0.09] bg-[#0f1522] px-2 py-1.5">
              <div className="flex min-w-0 items-baseline gap-1 whitespace-nowrap">
                <LiveFlashNumber
                  value={lastPrice}
                  format={(n) => fmtPx(n, decimals)}
                  className={`text-sm font-black ${
                    changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                />
                <span
                  className={`font-mono text-[11px] font-bold ${
                    changePct >= 0 ? 'text-red-300' : 'text-emerald-300'
                  }`}
                >
                  {changePct >= 0 ? '+' : ''}
                  {changePct.toFixed(2)}%
                </span>
              </div>
              {entryPrice && entryPrice > 0 ? (
                <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                  成本 {fmtPx(entryPrice, decimals)}
                </span>
              ) : (
                <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-slate-400">
                  点选填限价
                </span>
              )}
            </div>

            {/* Bids (Zero-CLS locked slot height) */}
            <div className={`space-y-0.5 transition-opacity duration-200 ${isWarmSync ? 'opacity-75' : 'opacity-100'}`}>
              {bidsList.length > 0
                ? bidsList.map((lv) => (
                    <button
                      key={`bid-${lv.label}-${lv.price}`}
                      type="button"
                      onClick={() => onPickLimitPrice(lv.price, 'BUY')}
                      className="v6-data-reveal group relative flex h-7 w-full cursor-pointer items-center justify-between overflow-hidden rounded px-2 text-xs transition hover:bg-white/[0.08]"
                    >
                      <div
                        className="vfx-depth-bar v6-laser-bid pointer-events-none absolute inset-y-0 right-0"
                        style={{ width: '100%', transform: `scaleX(${lv.depthPct / 100})` }}
                      />
                      <span className="relative z-10 font-mono text-[11px] text-slate-400 group-hover:text-white">
                        {lv.label}
                      </span>
                      <span className="relative z-10 font-mono font-semibold text-red-300">
                        {fmtPx(lv.price, decimals)}
                      </span>
                      <span className="relative z-10 font-mono text-[11px] text-slate-300">
                        {book?.mode === 'LIVE_BOOK' ? fmtSize(lv.size) : `${lv.depthPct}%`}
                      </span>
                    </button>
                  ))
                : Array.from({ length: slotCount }).map((_, idx) => (
                    <div
                      key={`bid-sk-${idx}`}
                      className="flex h-7 w-full items-center justify-between rounded bg-white/[0.015] px-2"
                    >
                      <ShimmerBlock className="h-3 w-7" delayMs={idx * 55} />
                      <ShimmerBlock className="h-3 w-14" delayMs={idx * 55 + 30} />
                      <ShimmerBlock className="h-3 w-9" delayMs={idx * 55 + 60} />
                    </div>
                  ))}
            </div>

            {/* Bid / Ask Imbalance & 委比 Tug-of-War Bar (Zero-CLS locked 26px) */}
            <div className="min-h-[26px] space-y-0.5 pt-0.5">
              {book ? (
                <div className="v6-data-reveal space-y-0.5">
                  <div className="flex items-center justify-between gap-1 whitespace-nowrap font-mono text-[10px]">
                    <span className="text-red-300">买力 {book.bidRatioPct}%</span>
                    {committeePct !== null && (
                      <span
                        className={`font-bold ${
                          committeePct >= 0 ? 'text-red-300' : 'text-emerald-300'
                        }`}
                      >
                        委比 {committeePct >= 0 ? '+' : ''}
                        {committeePct.toFixed(1)}%
                      </span>
                    )}
                    <span className="text-emerald-300">卖压 {100 - book.bidRatioPct}%</span>
                  </div>
                  <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded bg-[#141a26]">
                    <div
                      className="h-full bg-red-500 transition-all duration-300"
                      style={{ width: `${book.bidRatioPct}%` }}
                    />
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${100 - book.bidRatioPct}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <ShimmerBlock className="h-2.5 w-12" />
                    <ShimmerBlock className="h-2.5 w-12" delayMs={80} />
                  </div>
                  <ShimmerBlock className="h-1.5 w-full rounded" delayMs={40} />
                </div>
              )}
            </div>
          </div>
        )}

        {/* REAL-TIME TIME & SALES TAPE (逐笔成交明细 with Flash Sweep) */}
        {(viewMode === 'SPLIT' || viewMode === 'TAPE') && (
          <div className="flex min-h-0 flex-1 flex-col border-t border-white/[0.07] pt-1.5">
            <div className="mb-1 flex shrink-0 items-center justify-between px-1 text-[10px] text-slate-400">
              <span className="font-semibold text-slate-200">逐笔成交明细</span>
              <span className="font-mono text-slate-500">时间 · 价格 · 手/量</span>
            </div>
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5 font-mono text-[10px]">
              {tradesList.length > 0 ? (
                tradesList.map((tr) => {
                  const isFresh = freshTradeIds.has(tr.id);
                  const isSuperWhale =
                    tr.isWhale &&
                    (market === 'A'
                      ? tr.price * tr.size * 100 >= 1_200_000 || tr.size >= 1000
                      : market === 'CRYPTO'
                        ? tr.price * tr.size >= 250_000
                        : false);
                  const flashClass = isFresh
                    ? tr.isWhale
                      ? 'vfx-tape-flash-whale'
                      : tr.side === 'BUY'
                        ? 'vfx-tape-flash-buy'
                        : tr.side === 'SELL'
                          ? 'vfx-tape-flash-sell'
                          : ''
                    : '';

                  return (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() =>
                        onPickLimitPrice(tr.price, tr.side === 'SELL' ? 'SELL' : 'BUY')
                      }
                      className={`flex w-full cursor-pointer items-center justify-between rounded px-1.5 py-0.5 transition hover:bg-white/[0.06] ${flashClass} ${
                        isSuperWhale
                          ? 'border border-amber-400/50 bg-amber-500/15'
                          : tr.isWhale
                            ? tr.side === 'BUY'
                              ? 'border border-red-500/30 bg-red-500/12'
                              : 'border border-emerald-500/30 bg-emerald-500/12'
                            : ''
                      }`}
                    >
                      <span className="text-slate-400">{tr.time}</span>
                      <span
                        className={`font-semibold ${
                          tr.side === 'BUY'
                            ? 'text-red-300'
                            : tr.side === 'SELL'
                              ? 'text-emerald-300'
                              : 'text-slate-200'
                        }`}
                      >
                        {fmtPx(tr.price, decimals)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-0.5 font-semibold ${
                          isSuperWhale
                            ? 'text-amber-200'
                            : tr.isWhale
                              ? 'text-amber-300'
                              : 'text-slate-300'
                        }`}
                      >
                        {tr.isWhale && (
                          <span
                            className={`rounded px-1 text-[11px] ${
                              isSuperWhale
                                ? 'bg-amber-400/30 font-black text-amber-100'
                                : 'bg-amber-500/20 text-amber-200'
                            }`}
                          >
                            {isSuperWhale ? '特大' : '大'}
                          </span>
                        )}
                        {fmtSize(tr.size)}
                        <span
                          className={
                            tr.side === 'BUY'
                              ? 'text-red-400'
                              : tr.side === 'SELL'
                                ? 'text-emerald-400'
                                : 'text-slate-500'
                          }
                        >
                          {tr.side === 'BUY' ? 'B' : tr.side === 'SELL' ? 'S' : '·'}
                        </span>
                      </span>
                    </button>
                  );
                })
              ) : loading ? (
                <div className="space-y-1 py-0.5">
                  {Array.from({ length: 5 }).map((_, idx) => (
                    <div key={`tape-sk-${idx}`} className="flex h-5 items-center justify-between px-1.5">
                      <ShimmerBlock className="h-2.5 w-11" delayMs={idx * 50} />
                      <ShimmerBlock className="h-2.5 w-12" delayMs={idx * 50 + 30} />
                      <ShimmerBlock className="h-2.5 w-9" delayMs={idx * 50 + 60} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex h-full min-h-[56px] items-center justify-center rounded bg-[#090d14] px-2 text-center font-sans text-[10px] text-slate-500">
                  {market === 'A' || market === 'CRYPTO'
                    ? '当前休市或等待最新逐笔成交...'
                    : '海外权益/期货暂由上方 ATR 梯阵提供档位'}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Intraday T+0 (做T) Quick Spread Buttons */}
      <div className="mt-2 shrink-0 space-y-1.5 border-t border-white/[0.07] pt-2">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="font-semibold text-slate-200">做 T 价差快挂</span>
          <span className="font-mono">±{spreadPctText}%</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onQuickSwingT('HIGH_SELL', tSellPx)}
            title={
              canSellForT
                ? '一键按高抛价挂限价卖单（做T降本）'
                : '按高抛价填入限价卖出/做空委托'
            }
            className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-purple-400/35 bg-purple-500/15 px-2 font-mono text-xs font-bold text-purple-200 transition hover:bg-purple-500/25"
          >
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">T卖 {fmtPx(tSellPx, decimals)}</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickSwingT('LOW_BUY', tBuyPx)}
            title="一键按低吸价挂限价买单（做T回补）"
            className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 font-mono text-xs font-bold text-sky-200 transition hover:bg-sky-500/25"
          >
            <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">T买 {fmtPx(tBuyPx, decimals)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
