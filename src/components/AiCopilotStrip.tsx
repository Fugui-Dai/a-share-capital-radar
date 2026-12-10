'use client';

import React, { useMemo } from 'react';
import { AlertTriangle, ArrowUpRight, Sparkles, TrendingUp } from 'lucide-react';
import type { GlobalSubAccountSummary } from '@/lib/global-paper-types';
import type { PaperAccountSummary } from '@/lib/paper-types';
import type { HoloTickerItem } from './HoloWatchlistRail';
import { ShimmerBlock } from './TelemetryLoader';

interface AiCopilotStripProps {
  isA: boolean;
  scannerRows: HoloTickerItem[];
  summaryA: PaperAccountSummary | null;
  summaryG: GlobalSubAccountSummary | null;
  marketLabel: string;
  onSelectSymbol: (symbol: string) => void;
  onPrepareOrder?: (symbol: string, sideHint: 'LONG' | 'SHORT') => void;
}

/**
 * Compact AI Co-Pilot real-time signal & risk synthesis strip anchored beside/under the trading blotter.
 * Uses only live scanner alpha scores and real position exposure metrics.
 */
export default function AiCopilotStrip({
  isA,
  scannerRows,
  summaryA,
  summaryG,
  marketLabel,
  onSelectSymbol,
  onPrepareOrder,
}: AiCopilotStripProps) {
  const insights = useMemo(() => {
    const valid = scannerRows.filter((r) => r.price > 0 && r.dataHealthy);
    const bestLong = [...valid]
      .filter((r) => r.sideBias === 'LONG')
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0] ?? valid[0] ?? null;

    const topFlow = isA
      ? [...valid]
          .filter((r) => typeof r.mainNetYi === 'number' && r.mainNetYi > 0)
          .sort((a, b) => (b.mainNetYi ?? 0) - (a.mainNetYi ?? 0))[0] ?? null
      : [...valid]
          .filter((r) => r.sideBias === 'SHORT')
          .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0] ?? null;

    // Check highest single-position concentration or negative drawdown
    let riskNote: {
      symbol: string;
      name: string;
      headline: string;
      tone: 'warn' | 'safe';
    } | null = null;

    if (isA && summaryA && summaryA.totalAssets > 0 && summaryA.positions.length > 0) {
      const sorted = [...summaryA.positions].sort(
        (a, b) => b.lastPrice * b.shares - a.lastPrice * a.shares
      );
      const topPos = sorted[0];
      const weightPct = ((topPos.lastPrice * topPos.shares) / summaryA.totalAssets) * 100;
      if (weightPct >= 28) {
        riskNote = {
          symbol: topPos.tsCode,
          name: topPos.name,
          headline: `${topPos.name} 单票仓位 ${weightPct.toFixed(0)}% 偏重`,
          tone: 'warn',
        };
      } else {
        riskNote = {
          symbol: topPos.tsCode,
          name: topPos.name,
          headline: `持仓分散度健康 · 最大单票 ${weightPct.toFixed(0)}%`,
          tone: 'safe',
        };
      }
    } else if (!isA && summaryG && summaryG.totalEquityRmb > 0 && summaryG.positions.length > 0) {
      const nearest = [...summaryG.positions].sort((a, b) => {
        const da = a.liquidationPrice > 0 ? Math.abs(a.lastPrice - a.liquidationPrice) / a.lastPrice : 99;
        const db = b.liquidationPrice > 0 ? Math.abs(b.lastPrice - b.liquidationPrice) / b.lastPrice : 99;
        return da - db;
      })[0];
      const distPct =
        nearest.liquidationPrice > 0
          ? (Math.abs(nearest.lastPrice - nearest.liquidationPrice) / nearest.lastPrice) * 100
          : 99;
      riskNote = {
        symbol: nearest.symbol,
        name: nearest.name,
        headline:
          distPct < 12
            ? `${nearest.symbol} 距强平仅 ${distPct.toFixed(1)}%`
            : `${nearest.symbol} 强平安全垫 ${distPct.toFixed(1)}%`,
        tone: distPct < 12 ? 'warn' : 'safe',
      };
    }

    return { bestLong, topFlow, riskNote };
  }, [isA, scannerRows, summaryA, summaryG]);

  const hasInsights = Boolean(insights.bestLong || insights.topFlow || insights.riskNote);

  return (
    <div className="v4-luminous-card flex min-h-[56px] flex-wrap items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 text-xs">
      <div className="flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-sky-400/35 bg-sky-500/15 text-sky-300">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
        <div>
          <div className="font-bold text-white">AI Co-Pilot · {marketLabel}智能副驾驶</div>
          <div className="text-[11px] text-slate-400">基于截面多因子与账户风控实时演算</div>
        </div>
      </div>

      <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
        {!hasInsights ? (
          <div className="flex items-center gap-2 overflow-hidden">
            <ShimmerBlock className="h-8 w-40 rounded-xl" />
            <ShimmerBlock className="h-8 w-36 rounded-xl" delayMs={70} />
            <ShimmerBlock className="hidden h-8 w-44 rounded-xl sm:block" delayMs={140} />
          </div>
        ) : (
          <div className="v6-data-reveal flex flex-wrap items-center justify-end gap-2">
            {insights.bestLong && (
              <button
                type="button"
                onClick={() =>
                  onPrepareOrder
                    ? onPrepareOrder(insights.bestLong!.symbol, 'LONG')
                    : onSelectSymbol(insights.bestLong!.symbol)
                }
                className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-xl border border-sky-400/30 bg-sky-500/12 px-3 text-left transition hover:border-sky-400/60 hover:bg-sky-500/20"
              >
                <TrendingUp className="h-3.5 w-3.5 text-sky-300" />
                <span className="text-slate-300">
                  最强多头{' '}
                  <strong className="text-white">{insights.bestLong.name}</strong>
                </span>
                <span className="rounded bg-sky-500/25 px-1.5 py-0.5 font-mono text-[11px] font-bold text-sky-200">
                  {insights.bestLong.score}分
                </span>
                <ArrowUpRight className="h-3 w-3 text-sky-300" />
              </button>
            )}

            {insights.topFlow && (
              <button
                type="button"
                onClick={() =>
                  onPrepareOrder
                    ? onPrepareOrder(
                        insights.topFlow!.symbol,
                        isA ? 'LONG' : insights.topFlow!.sideBias === 'SHORT' ? 'SHORT' : 'LONG'
                      )
                    : onSelectSymbol(insights.topFlow!.symbol)
                }
                className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 transition hover:border-amber-400/45 hover:bg-white/[0.08]"
              >
                <span className="text-slate-300">
                  {isA ? '主力强入' : '精选做空'}{' '}
                  <strong className="text-white">{insights.topFlow.name}</strong>
                </span>
                <span
                  className={`font-mono text-[11px] font-bold ${
                    isA ? 'text-red-300' : 'text-purple-300'
                  }`}
                >
                  {isA && typeof insights.topFlow.mainNetYi === 'number'
                    ? `+${insights.topFlow.mainNetYi.toFixed(2)}亿`
                    : `${insights.topFlow.score}分`}
                </span>
              </button>
            )}

            {insights.riskNote && (
              <button
                type="button"
                onClick={() => onSelectSymbol(insights.riskNote!.symbol)}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border px-3 transition ${
                  insights.riskNote.tone === 'warn'
                    ? 'border-amber-400/40 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20'
                    : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/18'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{insights.riskNote.headline}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
