'use client';

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  ShieldAlert,
} from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { LongTrajectoryPayload } from '@/app/api/market/long-trajectory/route';
import type { UnusualAlertItem } from '@/app/api/market/news/route';
import type { DailyTrajectoryPoint } from '@/app/api/market/trajectory/route';
import { evaluateNationalTeamCaution } from '@/lib/caution-signal';
import {
  evaluateMarketQuantAdvice,
  evaluateWallStreetDesk,
} from '@/lib/quant-advisor';
import type {
  EtfRealtimeItem,
  MarketFlowPayload,
  ResonanceScore,
} from '@/lib/types';

interface MarketDiagnosisCardProps {
  etfItems: EtfRealtimeItem[];
  alertCount?: number;
  resonanceScore?: ResonanceScore;
  etfShares: EtfSharesPayload | null;
  longData?: LongTrajectoryPayload | null;
  dailyTrajectory?: DailyTrajectoryPoint[];
  marketFlow: MarketFlowPayload | null;
  unusualAlerts?: UnusualAlertItem[];
}

const PLAIN_TRIGGER_LABELS: Record<
  string,
  { title: string; rule: string }
> = {
  smart_money: {
    title: '1. 大资金撤退灯',
    rule: '大单净流出超150亿或封板率跌破70%亮红灯',
  },
  sector_handoff: {
    title: '2. 热点熄火灯',
    rule: '近5日热门板块集体流出且无新板块接棒亮红灯',
  },
  team_retreat: {
    title: '3. 国家队撤离灯',
    rule: '大盘ETF连续多日大额赎回亮红灯',
  },
  quant_churn: {
    title: '4. 短线收割灯',
    rule: '盘中急拉急砸、炸板明显增多时亮红灯',
  },
  cross_market: {
    title: '5. 外盘与大宗扰动灯',
    rule: '美股/A50/比特币大跌或黄金原油避险飙升时亮灯',
  },
};

function simplifyBucketLabel(key: string, fallback: string): string {
  if (key === 'core') return '蓝筹底仓';
  if (key === 'growth') return '热点进攻';
  if (key === 'hedge') return '避险对冲';
  if (key === 'cash') return '现金防守';
  return fallback;
}

export default function MarketDiagnosisCard({
  etfItems,
  alertCount = 0,
  resonanceScore,
  etfShares,
  longData,
  dailyTrajectory,
  marketFlow,
  unusualAlerts,
}: MarketDiagnosisCardProps) {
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

  const desk = useMemo(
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

  const plainStyleText =
    advice.styleBias === '偏权重蓝筹'
      ? '买大盘股更稳'
      : advice.styleBias === '偏中小成长'
        ? '中小题材机会多'
        : advice.styleBias === '防御控仓为主'
          ? '少买多留现金'
          : '大盘与题材均衡';

  const trapToneCls =
    advice.trapBottom.status === 'bull_trap'
      ? 'border-amber-500/45 bg-amber-950/20 text-amber-200'
      : advice.trapBottom.status === 'bear_trap' ||
          advice.trapBottom.status === 'bottom_window'
        ? 'border-cyan-500/45 bg-cyan-950/20 text-cyan-200'
        : 'border-white/[0.08] bg-[#101520] text-slate-200';

  return (
    <section
      aria-label="大盘体检与风险预警"
      className="hud-frame flex h-full flex-col overflow-hidden rounded-xl border p-3.5 tabular-nums"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-rose-400/35 bg-rose-500/10 text-rose-300">
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <h2 className="text-turbopack truncate text-sm font-bold tracking-tight">
            大盘体检 · 风险警报灯
          </h2>
        </div>

        <span className="shrink-0 whitespace-nowrap rounded-md border border-indigo-400/40 bg-indigo-500/15 px-2.5 py-0.5 font-mono text-[13px] font-black text-indigo-100">
          建议 {advice.positionMin}~{advice.positionMax}% 仓
        </span>
      </div>

      {desk.ready && advice.ready ? (
        <div className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5 text-xs">
          {/* 1. Overall Diagnosis + 4 Scores */}
          <div className="bd-inset rounded-lg border p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-bold text-white">
                当前定位：{advice.macroDiagnosis.cyclePhase}
              </span>
              <span className="rounded bg-[#1a2234] px-1.5 py-0.5 text-xs font-semibold text-cyan-200">
                {plainStyleText}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-amber-200">
              {advice.macroDiagnosis.summaryVerdict}{' '}
              {advice.macroDiagnosis.actionInstruction}
            </p>
            {advice.factors.length > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs">
                {advice.factors.map((f) => (
                  <div
                    key={f.key}
                    className="flex items-center justify-between rounded border border-white/[0.06] bg-[#0b0f17] px-2 py-1 text-slate-300"
                  >
                    <span className="truncate font-sans text-xs">
                      {f.label}
                    </span>
                    <strong
                      className={`text-[14px] font-black ${
                        f.score >= 65
                          ? 'text-red-400'
                          : f.score <= 40
                            ? 'text-emerald-400'
                            : 'text-slate-100'
                      }`}
                    >
                      {f.score}分
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2. Position Split Bar */}
          {desk.chiefMemo.allocationBuckets.length > 0 && (
            <div className="bd-inset space-y-1.5 rounded-lg border p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">仓位怎么分配</span>
                <span className="text-xs text-slate-400">
                  总分 {advice.score}/100
                </span>
              </div>
              <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-[3px] bg-[#0b0f17]">
                {desk.chiefMemo.allocationBuckets.map((b) => {
                  const bg =
                    b.tone === 'rose'
                      ? 'bg-red-500'
                      : b.tone === 'amber'
                        ? 'bg-amber-400'
                        : b.tone === 'slate'
                          ? 'bg-slate-400'
                          : b.tone === 'emerald'
                            ? 'bg-emerald-500'
                            : 'bg-sky-400';
                  return (
                    <div
                      key={b.key}
                      style={{ width: `${b.weightPct}%` }}
                      className={bg}
                      title={`${simplifyBucketLabel(b.key, b.label)}: ${b.weightPct}%`}
                    />
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-1 font-mono text-xs">
                {desk.chiefMemo.allocationBuckets.map((b) => {
                  const toneCls =
                    b.tone === 'rose'
                      ? 'text-red-400'
                      : b.tone === 'amber'
                        ? 'text-amber-300'
                        : b.tone === 'slate'
                          ? 'text-slate-200'
                          : b.tone === 'emerald'
                            ? 'text-emerald-400'
                            : 'text-sky-300';
                  return (
                    <div
                      key={b.key}
                      className="flex items-center justify-between gap-1 rounded border border-white/[0.05] bg-[#0b0f17] px-2 py-1"
                    >
                      <span className="truncate font-sans text-xs text-slate-200">
                        {simplifyBucketLabel(b.key, b.label)}
                      </span>
                      <strong className={`shrink-0 text-[13px] font-black ${toneCls}`}>
                        {b.weightPct}%
                      </strong>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. Fake Rally / Bottom Check */}
          <div className={`rounded-lg border p-2.5 ${trapToneCls}`}>
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-bold text-white">防坑检查（假涨/抄底）</span>
              <span className="rounded bg-white/[0.1] px-1.5 py-0.5 text-xs font-semibold text-white">
                {advice.trapBottom.badge}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed">
              {advice.trapBottom.verdict}
            </p>
          </div>

          {/* 4. Five Live Risk Warning Lamps */}
          <div className="space-y-1.5 border-t border-white/[0.07] pt-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">五大风险警报灯</span>
              <span className="font-mono text-xs text-slate-300">
                {desk.warnOrFiredCount} / 5 项预警
              </span>
            </div>
            {desk.triggers.map((t) => {
              const meta = PLAIN_TRIGGER_LABELS[t.id];
              const stCls =
                t.status === 'fired'
                  ? 'border-rose-500/45 bg-[#150f14]'
                  : t.status === 'watch'
                    ? 'border-amber-500/40 bg-[#15120d]'
                    : 'border-white/[0.07] bg-[#101520]';
              const badgeCls =
                t.status === 'fired'
                  ? 'bg-rose-500/20 text-rose-200'
                  : t.status === 'watch'
                    ? 'bg-amber-500/20 text-amber-200'
                    : 'bg-sky-500/15 text-sky-200';
              const plainStatus =
                t.status === 'fired'
                  ? '已亮红灯'
                  : t.status === 'watch'
                    ? '留意观察'
                    : '安全正常';

              return (
                <div key={t.id} className={`rounded-lg border px-2.5 py-2 ${stCls}`}>
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-semibold text-white">
                      {meta?.title ?? t.title}
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold ${badgeCls}`}
                    >
                      {t.status === 'fired' ? (
                        <ShieldAlert className="h-3 w-3" />
                      ) : t.status === 'watch' ? (
                        <AlertTriangle className="h-3 w-3" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3 text-sky-300" />
                      )}
                      {plainStatus}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-xs text-slate-300">
                    {t.metricText}
                  </div>
                  <p className="mt-1 text-xs leading-snug text-slate-300">
                    {t.meaning}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center px-3 text-center text-xs text-slate-300">
          正在拉取两市资金与宽基数据，生成大白话大盘体检...
        </div>
      )}
    </section>
  );
}
