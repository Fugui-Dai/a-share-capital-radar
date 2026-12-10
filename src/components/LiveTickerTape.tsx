'use client';

import React, { useMemo } from 'react';
import { Flame, Radio } from 'lucide-react';
import type { UnusualAlertItem } from '@/app/api/market/news/route';
import type { MarketFlowPayload } from '@/lib/types';
import { ShimmerBlock } from './TelemetryLoader';

interface LiveTickerTapeProps {
  marketFlow: MarketFlowPayload | null;
  unusualAlerts?: UnusualAlertItem[];
  onSelectAShareStock?: (tsCode: string) => void;
  onJumpGlobalMarket?: () => void;
}

interface TickerTapeChip {
  id: string;
  label: string;
  priceText: string;
  changePct: number;
  kind: 'index' | 'global' | 'unusual';
  tsCode?: string;
}

/**
 * Always-live horizontal global ticker & unusual surge pulse tape below the command header.
 * Driven strictly by real /api/market/flow & /api/market/news data.
 */
export default function LiveTickerTape({
  marketFlow,
  unusualAlerts = [],
  onSelectAShareStock,
  onJumpGlobalMarket,
}: LiveTickerTapeProps) {
  const chips = useMemo<TickerTapeChip[]>(() => {
    const out: TickerTapeChip[] = [];

    for (const idx of marketFlow?.indices ?? []) {
      out.push({
        id: `idx-${idx.symbol}`,
        label: idx.name,
        priceText: idx.price.toFixed(2),
        changePct: idx.changePct,
        kind: 'index',
      });
    }

    for (const g of (marketFlow?.globalWindvanes ?? []).slice(0, 10)) {
      const decimals = g.price < 10 ? 4 : g.price < 200 ? 2 : 1;
      out.push({
        id: `glb-${g.symbol}`,
        label: g.name || g.symbol,
        priceText: g.price.toFixed(decimals),
        changePct: g.changePct,
        kind: 'global',
      });
    }

    for (const u of unusualAlerts.slice(0, 6)) {
      out.push({
        id: `unusual-${u.id}-${u.time}`,
        label: `${u.name} · ${u.typeLabel}`,
        priceText: u.detail || u.typeLabel,
        changePct: u.direction === 'bull' ? 1 : -1,
        kind: 'unusual',
        tsCode: u.tsCode,
      });
    }

    return out;
  }, [marketFlow, unusualAlerts]);

  const isColdLoading = chips.length === 0;

  const renderChip = (chip: TickerTapeChip, copyKey: string) => {
    const isUp = chip.changePct >= 0;
    return (
      <button
        key={copyKey}
        type="button"
        onClick={() => {
          if (chip.tsCode && onSelectAShareStock) {
            onSelectAShareStock(chip.tsCode);
          } else if (chip.kind === 'global' && onJumpGlobalMarket) {
            onJumpGlobalMarket();
          }
        }}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-white/[0.06] bg-white/[0.025] px-2.5 py-1 text-[11px] transition hover:border-sky-400/45 hover:bg-sky-500/10"
      >
        {chip.kind === 'unusual' && (
          <Flame className="h-3 w-3 shrink-0 text-amber-400" aria-hidden="true" />
        )}
        <span className="font-semibold text-slate-200">{chip.label}</span>
        {chip.kind !== 'unusual' && (
          <span className="font-mono text-slate-300">{chip.priceText}</span>
        )}
        <span
          className={`font-mono font-bold ${
            isUp ? 'text-red-400' : 'text-emerald-400'
          }`}
        >
          {chip.kind === 'unusual'
            ? chip.priceText
            : `${isUp ? '+' : ''}${chip.changePct.toFixed(2)}%`}{' '}
          {isUp ? '▲' : '▼'}
        </span>
      </button>
    );
  };

  return (
    <div className="relative flex h-8 w-full items-center overflow-hidden border-b border-white/[0.06] bg-[#04070d]/90 px-3">
      <div className="z-10 mr-2.5 inline-flex shrink-0 items-center gap-1.5 rounded bg-sky-500/12 px-2 py-0.5 text-[11px] font-bold text-sky-300 ring-1 ring-sky-400/25">
        <Radio className="h-3 w-3 text-sky-400" aria-hidden="true" />
        <span>LIVE PULSE</span>
      </div>

      <div className="relative min-w-0 flex-1 overflow-hidden">
        {isColdLoading ? (
          <div className="flex items-center gap-2 overflow-hidden">
            {[96, 112, 88, 120, 100, 108].map((w, idx) => (
              <ShimmerBlock
                key={idx}
                className="h-5 shrink-0 rounded-md border border-white/[0.04]"
                delayMs={idx * 70}
              />
            )).map((node, idx) => (
              <div
                key={idx}
                className="shrink-0"
                style={{ width: `${[96, 112, 88, 120, 100, 108][idx]}px` }}
              >
                {node}
              </div>
            ))}
          </div>
        ) : (
          <div
            className="v4-ticker-track v6-data-reveal items-center gap-2"
            style={{ animationDuration: `${Math.max(90, chips.length * 6)}s` }}
          >
            {chips.map((c) => renderChip(c, `a-${c.id}`))}
            {chips.map((c) => renderChip(c, `b-${c.id}`))}
          </div>
        )}
      </div>
    </div>
  );
}
