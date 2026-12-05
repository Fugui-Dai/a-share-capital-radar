'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Compass,
  Globe,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { LhbRankItem } from '@/app/api/market/news/route';
import { evaluateWallStreetChiefOutlook } from '@/lib/capital-intelligence';
import type { MarketFlowPayload, ResonanceScore } from '@/lib/types';

interface WallStreetOutlookCardProps {
  marketFlow?: MarketFlowPayload | null;
  resonanceScore?: ResonanceScore;
  etfShares?: EtfSharesPayload | null;
  lhbList?: LhbRankItem[];
  holdingsIncreaseCount?: number;
  holdingsReduceCount?: number;
  holdingsNewCount?: number;
  defaultExpanded?: boolean;
}

export default function WallStreetOutlookCard({
  marketFlow,
  resonanceScore,
  etfShares,
  lhbList,
  holdingsIncreaseCount,
  holdingsReduceCount,
  holdingsNewCount,
  defaultExpanded = false,
}: WallStreetOutlookCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const outlook = useMemo(
    () =>
      evaluateWallStreetChiefOutlook({
        marketFlow,
        resonanceScore,
        etfShares,
        lhbList,
        holdingsIncreaseCount,
        holdingsReduceCount,
        holdingsNewCount,
      }),
    [
      marketFlow,
      resonanceScore,
      etfShares,
      lhbList,
      holdingsIncreaseCount,
      holdingsReduceCount,
      holdingsNewCount,
    ]
  );

  const toneCls = (tone: 'red' | 'amber' | 'emerald' | 'sky' | 'slate') =>
    tone === 'red'
      ? 'border-red-400/35 bg-red-500/15 text-red-200'
      : tone === 'amber'
        ? 'border-amber-400/35 bg-amber-500/15 text-amber-200'
        : tone === 'emerald'
          ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
          : tone === 'sky'
            ? 'border-sky-400/35 bg-sky-500/15 text-sky-200'
            : 'border-white/[0.1] bg-white/[0.05] text-slate-300';

  return (
    <section className="hud-frame rounded-2xl border p-3.5 text-xs tabular-nums">
      {/* Executive Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Globe className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-bold text-white">
              华尔街首席战略推演 · 世界格局 × 三路资金展望
            </h2>
          </div>
          <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${toneCls(outlook.globalTone)}`}>
            {outlook.globalRegimeTitle}
          </span>
          <span className="rounded border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-200">
            建议仓位 {outlook.suggestedPositionBand}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/[0.1] bg-[#0b1019] px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:border-sky-400/45 hover:text-white"
        >
          <span>{expanded ? '收起三情景推演' : '展开后续走势与证伪红线'}</span>
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Headline + Probability Bar */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#090d14] px-3 py-2">
        <div className="flex items-center gap-2 text-slate-100">
          <Compass className="h-3.5 w-3.5 shrink-0 text-sky-300" />
          <span className="font-semibold">{outlook.headline}</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px]">
          {outlook.scenarios.map((sc) => (
            <span
              key={sc.id}
              className={
                sc.tone === 'red'
                  ? 'text-red-300'
                  : sc.tone === 'emerald'
                    ? 'text-emerald-300'
                    : 'text-sky-300'
              }
            >
              {sc.id === 'BASE' ? '震荡基准' : sc.id === 'BULL' ? '突破乐观' : '回撤风险'}{' '}
              <strong>{sc.probabilityPct}%</strong>
            </span>
          ))}
        </div>
      </div>

      {/* 4-Pillar Live Evidence Strip (Always visible for instant clarity) */}
      <div className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
        {outlook.pillars.map((p) => (
          <div
            key={p.id}
            className="flex flex-col justify-between rounded-xl border border-white/[0.07] bg-[#090d14] p-2.5"
          >
            <div>
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-bold text-slate-200">{p.title}</span>
                <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold ${toneCls(p.tone)}`}>
                  {p.badge}
                </span>
              </div>
              <div className="mt-1 font-mono text-[10px] text-slate-400">{p.metricLine}</div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">{p.verdict}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Expanded Section: 3 Probability-Weighted Forward Scenarios + Invalidation Redlines */}
      {expanded && (
        <div className="mt-3 space-y-2.5 border-t border-white/[0.08] pt-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-white">
              <TrendingUp className="h-3.5 w-3.5 text-sky-400" />
              <span>未来 1~5 个交易日 · 概率加权三情景走势推演（非单边臆测）</span>
            </div>
            {(outlook.focusSectors.length > 0 || outlook.avoidSectors.length > 0) && (
              <div className="hidden flex-wrap items-center gap-2 text-[11px] md:flex">
                {outlook.focusSectors.length > 0 && (
                  <span className="text-red-300">
                    关注主线：{outlook.focusSectors.join(' · ')}
                  </span>
                )}
                {outlook.avoidSectors.length > 0 && (
                  <span className="text-emerald-300">
                    回避流出：{outlook.avoidSectors.join(' · ')}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-3">
            {outlook.scenarios.map((sc) => (
              <div
                key={sc.id}
                className="flex flex-col justify-between space-y-2 rounded-xl border border-white/[0.08] bg-[#0a0f18] p-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">{sc.label}</span>
                    <span className={`rounded border px-2 py-0.5 font-mono text-xs font-black ${toneCls(sc.tone)}`}>
                      {sc.probabilityPct}%
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-300">{sc.pathSummary}</p>
                  <div className="rounded bg-[#0f1624] px-2 py-1.5 text-[11px] text-slate-300">
                    <span className="font-semibold text-sky-300">触发条件：</span>
                    {sc.trigger}
                  </div>
                </div>
                <div className="rounded border border-white/[0.06] bg-[#080c13] px-2 py-1.5 text-[11px] text-amber-100">
                  <span className="font-semibold text-amber-300">应对策略：</span>
                  {sc.actionPlan}
                </div>
              </div>
            ))}
          </div>

          {/* Logic Invalidation Redlines */}
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 font-bold text-rose-200">
              <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
              <span>华尔街风控证伪红线（满足任一条即刻推翻原判、强制降仓）</span>
            </div>
            <ul className="space-y-1 text-[11px] text-rose-100/90">
              {outlook.invalidationTriggers.map((rule) => (
                <li key={rule} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-300" />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
