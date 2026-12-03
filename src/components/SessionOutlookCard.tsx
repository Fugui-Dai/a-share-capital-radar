'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Compass, Sparkles } from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { LongTrajectoryPayload } from '@/app/api/market/long-trajectory/route';
import type { UnusualAlertItem } from '@/app/api/market/news/route';
import type { DailyTrajectoryPoint } from '@/app/api/market/trajectory/route';
import {
  getAShareSessionPhase,
  type AShareSessionPhase,
} from '@/lib/ashare-time';
import { evaluateNationalTeamCaution } from '@/lib/caution-signal';
import {
  evaluateMarketQuantAdvice,
  evaluateWallStreetDesk,
  evaluateWallStreetSessionNote,
} from '@/lib/quant-advisor';
import type {
  EtfRealtimeItem,
  MarketFlowPayload,
  ResonanceScore,
} from '@/lib/types';

interface SessionOutlookCardProps {
  etfItems: EtfRealtimeItem[];
  alertCount?: number;
  resonanceScore?: ResonanceScore;
  etfShares: EtfSharesPayload | null;
  longData?: LongTrajectoryPayload | null;
  dailyTrajectory?: DailyTrajectoryPoint[];
  marketFlow: MarketFlowPayload | null;
  unusualAlerts?: UnusualAlertItem[];
}

export default function SessionOutlookCard({
  etfItems,
  alertCount = 0,
  resonanceScore,
  etfShares,
  longData,
  dailyTrajectory,
  marketFlow,
  unusualAlerts,
}: SessionOutlookCardProps) {
  const [sessionPhase, setSessionPhase] =
    useState<AShareSessionPhase>('day_close');

  useEffect(() => {
    const sync = () => setSessionPhase(getAShareSessionPhase());
    const rafId = requestAnimationFrame(sync);
    const timer = setInterval(sync, 15000);
    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(timer);
    };
  }, []);

  const fourTier = marketFlow?.fourTierFlow;

  const caution = useMemo(
    () =>
      evaluateNationalTeamCaution(longData, dailyTrajectory, etfShares, fourTier),
    [longData, dailyTrajectory, etfShares, fourTier]
  );

  const advice = useMemo(
    () =>
      evaluateMarketQuantAdvice({
        marketFlow,
        caution,
        resonanceScore,
        etfShares,
        dailyTrajectory,
        longData,
        alertCount,
        unusualAlerts,
      }),
    [
      marketFlow,
      caution,
      resonanceScore,
      etfShares,
      dailyTrajectory,
      longData,
      alertCount,
      unusualAlerts,
    ]
  );

  const deskBrief = useMemo(
    () =>
      evaluateWallStreetDesk({
        marketFlow,
        caution,
        advice,
        etfShares,
        etfItems,
      }),
    [marketFlow, caution, advice, etfShares, etfItems]
  );

  const sessionNote = useMemo(
    () =>
      evaluateWallStreetSessionNote({
        sessionPhase,
        marketFlow,
        caution,
        advice,
        desk: deskBrief,
        etfItems,
        etfShares,
      }),
    [
      sessionPhase,
      marketFlow,
      caution,
      advice,
      deskBrief,
      etfItems,
      etfShares,
    ]
  );

  const stanceCls =
    sessionNote.stanceTone === 'rose'
      ? 'border-red-500/45 bg-red-500/15 text-red-200'
      : sessionNote.stanceTone === 'emerald'
        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
        : sessionNote.stanceTone === 'amber'
          ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
          : 'border-sky-500/45 bg-sky-500/15 text-sky-200';

  return (
    <section
      aria-label="收盘总结与后市怎么看"
      className="hud-frame flex h-full flex-col overflow-hidden rounded-xl border p-3.5 tabular-nums"
    >
      {/* Fixed Compact Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-amber-500/35 bg-amber-500/10 text-amber-300">
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <h2 className="text-turbopack truncate text-sm font-bold tracking-tight">
            {sessionNote.phaseBadge}
          </h2>
        </div>

        <span
          className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-bold ${stanceCls}`}
        >
          {sessionNote.stanceLabel}
        </span>
      </div>

      {/* Plain-Language Scrollable Content */}
      {sessionNote.ready ? (
        <div className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5 text-xs">
          {/* 1-Sentence Plain Verdict */}
          <div className="rounded-lg border border-amber-500/25 bg-[#121723] px-2.5 py-2 leading-relaxed text-slate-100">
            {sessionNote.headline}
          </div>

          {/* 3 Simple Facts */}
          <div className="space-y-1.5">
            {sessionNote.recapTiles.map((tile) => {
              const toneCls =
                tile.metricTone === 'red'
                  ? 'text-red-400'
                  : tile.metricTone === 'emerald'
                    ? 'text-emerald-400'
                    : tile.metricTone === 'amber'
                      ? 'text-amber-300'
                      : tile.metricTone === 'sky'
                        ? 'text-sky-300'
                        : 'text-slate-200';
              return (
                <div
                  key={tile.key}
                  className="bd-inset rounded-lg border px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">
                      {tile.title}
                    </span>
                    <span
                      className={`shrink-0 font-mono text-xs font-bold ${toneCls}`}
                    >
                      {tile.metric}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                    {tile.summary}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Plain-Language Next Move Paths */}
          <div className="space-y-1.5 border-t border-white/[0.07] pt-2">
            <div className="flex items-center gap-1.5 font-bold text-amber-200">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              <span>{sessionNote.outlookTitle}</span>
            </div>

            <div className="space-y-1.5">
              {sessionNote.outlookBranches.map((b) => {
                const borderCls =
                  b.tone === 'rose'
                    ? 'border-red-500/30 bg-[#141118]'
                    : b.tone === 'emerald'
                      ? 'border-emerald-500/30 bg-[#0f1615]'
                      : 'border-sky-500/30 bg-[#101520]';
                const pctCls =
                  b.tone === 'rose'
                    ? 'text-red-400'
                    : b.tone === 'emerald'
                      ? 'text-emerald-400'
                      : 'text-sky-300';
                const barCls =
                  b.tone === 'rose'
                    ? 'bg-red-500'
                    : b.tone === 'emerald'
                      ? 'bg-emerald-500'
                      : 'bg-sky-400';

                return (
                  <div
                    key={b.key}
                    className={`rounded-lg border px-2.5 py-2 ${borderCls}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{b.title}</span>
                      <div className="flex items-center gap-1.5 font-mono">
                        <div className="h-1.5 w-10 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full ${barCls}`}
                            style={{ width: `${b.probPct}%` }}
                          />
                        </div>
                        <strong className={pctCls}>{b.probPct}%</strong>
                      </div>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-300">
                      {b.expectation}
                    </p>
                    <div className="mt-1 rounded border border-white/[0.06] bg-[#0b0f17] px-2 py-1 text-xs text-amber-200">
                      <span className="font-semibold text-amber-300">操作：</span>
                      {b.action}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border border-amber-500/20 bg-[#0b0f17] px-2.5 py-1.5 text-xs leading-relaxed text-amber-100">
            {sessionNote.analystQuote}
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center px-3 text-center text-xs text-slate-300">
          {sessionNote.headline}
        </div>
      )}
    </section>
  );
}
