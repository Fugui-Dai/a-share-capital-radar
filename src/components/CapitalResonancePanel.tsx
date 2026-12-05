'use client';

import React, { useMemo } from 'react';
import {
  ArrowUpRight,
  Compass,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { LhbRankItem } from '@/app/api/market/news/route';
import {
  buildThreeWayResonancePool,
  evaluateNationalTeamIntent,
} from '@/lib/capital-intelligence';
import type {
  HoldingRecord,
  MarketFlowPayload,
  ResonanceScore,
} from '@/lib/types';

interface CapitalResonancePanelProps {
  resonanceScore?: ResonanceScore;
  etfShares?: EtfSharesPayload | null;
  marketFlow?: MarketFlowPayload | null;
  holdingsRecords: HoldingRecord[];
  holdingsIncreaseCount?: number;
  holdingsReduceCount?: number;
  holdingsNewCount?: number;
  lhbList: LhbRankItem[];
  onSelectStock: (tsCode: string) => void;
  onTradeStock: (tsCode: string) => void;
}

export default function CapitalResonancePanel({
  resonanceScore,
  etfShares,
  marketFlow,
  holdingsRecords,
  holdingsIncreaseCount,
  holdingsReduceCount,
  holdingsNewCount,
  lhbList,
  onSelectStock,
  onTradeStock,
}: CapitalResonancePanelProps) {
  const intent = useMemo(
    () =>
      evaluateNationalTeamIntent({
        resonanceScore,
        etfShares,
        marketFlow,
        holdingsIncreaseCount,
        holdingsReduceCount,
        holdingsNewCount,
      }),
    [
      resonanceScore,
      etfShares,
      marketFlow,
      holdingsIncreaseCount,
      holdingsReduceCount,
      holdingsNewCount,
    ]
  );

  const topInflowSectors = useMemo(
    () =>
      (marketFlow?.sectors ?? [])
        .filter((s) => s.mainNetInflowYi > 0)
        .sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi)
        .slice(0, 12)
        .map((s) => s.name),
    [marketFlow?.sectors]
  );

  const resonancePool = useMemo(
    () =>
      buildThreeWayResonancePool({
        holdingsRecords,
        lhbList,
        topInflowSectors,
      }),
    [holdingsRecords, lhbList, topInflowSectors]
  );

  const toneBadge =
    intent.tone === 'red'
      ? 'border-red-400/40 bg-red-500/15 text-red-200'
      : intent.tone === 'amber'
        ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
        : intent.tone === 'emerald'
          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
          : 'border-sky-400/40 bg-sky-500/15 text-sky-200';

  return (
    <section className="grid grid-cols-1 gap-3 xl:grid-cols-12 tabular-nums">
      {/* Left 5 cols: National Team 4-Dimension Tactical Intent Dashboard */}
      <div className="hud-frame flex flex-col justify-between space-y-2.5 rounded-2xl border p-3.5 xl:col-span-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
            <div className="flex items-center gap-2">
              {intent.tone === 'emerald' || intent.tone === 'amber' ? (
                <ShieldAlert className="h-4 w-4 text-amber-400" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-sky-400" />
              )}
              <h3 className="text-sm font-bold text-white">国家队作战意图四维总判定</h3>
            </div>
            <div className="flex items-center gap-1.5">
              <span className={`rounded border px-2 py-0.5 text-xs font-bold ${toneBadge}`}>
                {intent.badge}
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                置信 {intent.confidencePct}%
              </span>
            </div>
          </div>

          <div className="text-sm font-bold text-white">{intent.title}</div>
          <p className="text-xs leading-relaxed text-slate-300">{intent.summary}</p>

          <div className="grid grid-cols-2 gap-1.5 pt-1">
            {intent.metrics.map((m) => (
              <div
                key={m.label}
                className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#090d14] px-2.5 py-1.5 text-xs"
              >
                <span className="text-slate-400">{m.label}</span>
                <strong
                  className={`font-mono font-bold ${
                    m.tone === 'red'
                      ? 'text-red-400'
                      : m.tone === 'emerald'
                        ? 'text-emerald-400'
                        : m.tone === 'amber'
                          ? 'text-amber-300'
                          : m.tone === 'sky'
                            ? 'text-sky-300'
                            : 'text-slate-200'
                  }`}
                >
                  {m.value}
                </strong>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-lg border border-sky-400/20 bg-sky-500/[0.07] px-2.5 py-2 text-xs text-sky-100">
          <Compass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
          <span>{intent.actionGuide}</span>
        </div>
      </div>

      {/* Right 7 cols: 3-Way Capital Resonance Pool (National Team x Main Force x LHB) */}
      <div className="hud-frame flex flex-col rounded-2xl border p-3.5 xl:col-span-7">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-300" />
            <h3 className="text-sm font-bold text-white">
              国家队 × 主力 × 龙虎榜 · 三路资金共振池
            </h3>
            <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-sky-200">
              {resonancePool.length} 只共振（已自动剔除量化一日游/派发陷阱）
            </span>
          </div>
          <span className="text-[11px] text-slate-400">同步加权至 A 股 AI 量化引擎</span>
        </div>

        {resonancePool.length > 0 ? (
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {resonancePool.slice(0, 9).map((item) => (
              <div
                key={item.tsCode}
                className="flex flex-col justify-between rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 transition hover:border-sky-400/40"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectStock(item.tsCode)}
                    className="min-w-0 cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-black ${
                          item.resonanceLevel === 3
                            ? 'bg-red-500/25 text-red-200'
                            : 'bg-sky-500/20 text-sky-200'
                        }`}
                      >
                        {item.resonanceLevel}路共振
                      </span>
                      <span className="truncate text-xs font-bold text-white hover:text-sky-300">
                        {item.name}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                      {item.tsCode} · {item.sector}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onTradeStock(item.tsCode)}
                    title="直达量化交易台看K线与挂单"
                    className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-200 transition hover:bg-sky-500/25"
                  >
                    <span>交易</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap gap-1">
                  {item.tags.map((tg) => (
                    <span
                      key={tg}
                      className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-200"
                    >
                      {tg}
                    </span>
                  ))}
                </div>

                <div className="mt-1.5 flex items-center justify-between border-t border-white/[0.05] pt-1 font-mono text-[10px] text-slate-400">
                  <span>国家队 {item.nationalTeamValueYi}亿</span>
                  <span className="font-bold text-amber-300">共振 {item.score}分</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-1 min-h-[140px] items-center justify-center rounded-xl border border-dashed border-white/[0.08] bg-[#090d14] text-xs text-slate-400">
            等待国家队季报重仓与当日行业资金/龙虎榜完成交叉计算...
          </div>
        )}
      </div>
    </section>
  );
}
