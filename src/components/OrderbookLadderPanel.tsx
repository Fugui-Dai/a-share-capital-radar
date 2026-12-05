'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Layers, RefreshCw } from 'lucide-react';
import type { OrderbookPayload } from '@/app/api/market/orderbook/route';
import type { AllMarketTabId } from '@/lib/global-markets';
import { LiveFlashNumber } from './LiveTickerValue';

interface OrderbookLadderPanelProps {
  market: AllMarketTabId;
  symbol: string;
  lastPrice: number;
  changePct: number;
  decimals: number;
  atrPct?: number | null;
  entryPrice?: number | null;
  canSellForT?: boolean;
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
  onPickLimitPrice,
  onQuickSwingT,
}: OrderbookLadderPanelProps) {
  const [book, setBook] = useState<OrderbookPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<PanelMode>('SPLIT');

  const loadBook = useCallback(async () => {
    if (!symbol || lastPrice <= 0) return;
    setLoading(true);
    try {
      const url = `/api/market/orderbook?market=${encodeURIComponent(market)}&symbol=${encodeURIComponent(symbol)}&price=${encodeURIComponent(String(lastPrice))}&atrPct=${encodeURIComponent(String(atrPct ?? 2.0))}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as OrderbookPayload;
        if (json?.ok) setBook(json);
      }
    } catch {
      // keep previous ladder
    } finally {
      setLoading(false);
    }
  }, [market, symbol, lastPrice, atrPct]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void loadBook();
    });
    const timer = setInterval(() => {
      void loadBook();
    }, 8000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(timer);
    };
  }, [loadBook]);

  const spreadMult = Math.max(0.012, Math.min(0.025, ((atrPct ?? 2.0) * 0.7) / 100));
  const tSellPx = Number((lastPrice * (1 + spreadMult)).toFixed(decimals));
  const tBuyPx = Number((lastPrice * (1 - spreadMult)).toFixed(decimals));
  const spreadPctText = (spreadMult * 100).toFixed(1);

  const asksList =
    viewMode === 'SPLIT' ? (book?.asks ?? []).slice(-4) : (book?.asks ?? []);
  const bidsList =
    viewMode === 'SPLIT' ? (book?.bids ?? []).slice(0, 4) : (book?.bids ?? []);
  const tradesList = book?.trades ?? [];

  return (
    <div className="hud-frame flex h-full flex-col justify-between rounded-xl border p-2.5 text-xs tabular-nums">
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        {/* Header + Mode Switcher (分屏 | 盘口 | 逐笔) */}
        <div className="flex shrink-0 items-center justify-between gap-1 border-b border-white/[0.07] pb-1.5">
          <div className="flex items-center gap-1">
            <Layers className="h-3.5 w-3.5 text-sky-400" />
            <span className="font-bold text-white">
              {book?.mode === 'LIVE_BOOK' ? '盘口·逐笔' : '价位梯阵'}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <div className="flex rounded-md border border-white/[0.08] bg-[#080b12] p-0.5 text-[10px]">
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
                  className={`cursor-pointer rounded px-1.5 py-0.5 font-semibold transition ${
                    viewMode === m.id
                      ? 'bg-sky-500/25 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void loadBook()}
              title="刷新买卖盘口与逐笔成交"
              className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin text-sky-300' : ''}`} />
            </button>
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

            {/* Asks */}
            <div className="space-y-0.5">
              {asksList.map((lv) => (
                <button
                  key={`ask-${lv.label}-${lv.price}`}
                  type="button"
                  onClick={() => onPickLimitPrice(lv.price, 'SELL')}
                  className="group relative flex w-full cursor-pointer items-center justify-between overflow-hidden rounded px-1.5 py-0.5 text-[11px] transition hover:bg-white/[0.06]"
                >
                  <div
                    className="vfx-depth-bar pointer-events-none absolute inset-y-0 right-0 bg-emerald-500/14"
                    style={{ width: '100%', transform: `scaleX(${lv.depthPct / 100})` }}
                  />
                  <span className="relative z-10 font-mono text-[10px] text-slate-400 group-hover:text-white">
                    {lv.label}
                  </span>
                  <span className="relative z-10 font-mono font-semibold text-emerald-300">
                    {fmtPx(lv.price, decimals)}
                  </span>
                  <span className="relative z-10 font-mono text-[10px] text-slate-300">
                    {book?.mode === 'LIVE_BOOK' ? fmtSize(lv.size) : `${lv.depthPct}%`}
                  </span>
                </button>
              ))}
            </div>

            {/* Mid-Price Hero Flash Strip */}
            <div className="flex items-center justify-between rounded-lg border border-white/[0.09] bg-[#0f1522] px-2 py-1">
              <div className="flex items-baseline gap-1.5">
                <LiveFlashNumber
                  value={lastPrice}
                  format={(n) => fmtPx(n, decimals)}
                  className={`text-sm font-black ${
                    changePct >= 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                />
                <span
                  className={`font-mono text-[10px] font-bold ${
                    changePct >= 0 ? 'text-red-300' : 'text-emerald-300'
                  }`}
                >
                  {changePct >= 0 ? '+' : ''}
                  {changePct.toFixed(2)}%
                </span>
              </div>
              {entryPrice && entryPrice > 0 ? (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                  成本 {fmtPx(entryPrice, decimals)}
                </span>
              ) : (
                <span className="font-mono text-[10px] text-slate-500">点选填限价</span>
              )}
            </div>

            {/* Bids */}
            <div className="space-y-0.5">
              {bidsList.map((lv) => (
                <button
                  key={`bid-${lv.label}-${lv.price}`}
                  type="button"
                  onClick={() => onPickLimitPrice(lv.price, 'BUY')}
                  className="group relative flex w-full cursor-pointer items-center justify-between overflow-hidden rounded px-1.5 py-0.5 text-[11px] transition hover:bg-white/[0.06]"
                >
                  <div
                    className="vfx-depth-bar pointer-events-none absolute inset-y-0 right-0 bg-red-500/16"
                    style={{ width: '100%', transform: `scaleX(${lv.depthPct / 100})` }}
                  />
                  <span className="relative z-10 font-mono text-[10px] text-slate-400 group-hover:text-white">
                    {lv.label}
                  </span>
                  <span className="relative z-10 font-mono font-semibold text-red-300">
                    {fmtPx(lv.price, decimals)}
                  </span>
                  <span className="relative z-10 font-mono text-[10px] text-slate-300">
                    {book?.mode === 'LIVE_BOOK' ? fmtSize(lv.size) : `${lv.depthPct}%`}
                  </span>
                </button>
              ))}
            </div>

            {/* Bid / Ask Imbalance Tug-of-War Bar */}
            {book && (
              <div className="space-y-0.5 pt-0.5">
                <div className="flex items-center justify-between font-mono text-[10px]">
                  <span className="text-red-300">买力 {book.bidRatioPct}%</span>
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
            )}
          </div>
        )}

        {/* REAL-TIME TIME & SALES TAPE (逐笔成交明细) */}
        {(viewMode === 'SPLIT' || viewMode === 'TAPE') && (
          <div className="flex min-h-0 flex-1 flex-col border-t border-white/[0.07] pt-1.5">
            <div className="mb-1 flex shrink-0 items-center justify-between px-1 text-[10px] text-slate-400">
              <span className="font-semibold text-slate-200">逐笔成交明细</span>
              <span className="font-mono text-slate-500">时间 · 价格 · 手/量</span>
            </div>
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5 font-mono text-[10px]">
              {tradesList.length > 0 ? (
                tradesList.map((tr) => (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() =>
                      onPickLimitPrice(tr.price, tr.side === 'SELL' ? 'SELL' : 'BUY')
                    }
                    className={`flex w-full cursor-pointer items-center justify-between rounded px-1.5 py-0.5 transition hover:bg-white/[0.06] ${
                      tr.isWhale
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
                        tr.isWhale ? 'text-amber-300' : 'text-slate-300'
                      }`}
                    >
                      {tr.isWhale && (
                        <span className="rounded bg-amber-500/20 px-1 text-[9px] text-amber-200">
                          大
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
                ))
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
      <div className="mt-1.5 shrink-0 space-y-1 border-t border-white/[0.07] pt-1.5">
        <div className="flex items-center justify-between text-[10px] text-slate-400">
          <span className="font-semibold text-slate-200">做 T 价差快挂</span>
          <span className="font-mono">±{spreadPctText}%</span>
        </div>
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => onQuickSwingT('HIGH_SELL', tSellPx)}
            title={
              canSellForT
                ? '一键按高抛价挂限价卖单（做T降本）'
                : '按高抛价填入限价卖出/做空委托'
            }
            className="inline-flex cursor-pointer items-center justify-center gap-0.5 rounded-md border border-purple-400/35 bg-purple-500/12 px-1 py-1 font-mono text-[10px] font-bold text-purple-200 transition hover:bg-purple-500/22"
          >
            <ArrowUpRight className="h-3 w-3 shrink-0" />
            <span className="truncate">T卖 {fmtPx(tSellPx, decimals)}</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickSwingT('LOW_BUY', tBuyPx)}
            title="一键按低吸价挂限价买单（做T回补）"
            className="inline-flex cursor-pointer items-center justify-center gap-0.5 rounded-md border border-sky-400/35 bg-sky-500/12 px-1 py-1 font-mono text-[10px] font-bold text-sky-200 transition hover:bg-sky-500/22"
          >
            <ArrowDownRight className="h-3 w-3 shrink-0" />
            <span className="truncate">T买 {fmtPx(tBuyPx, decimals)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
