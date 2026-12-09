'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Compass,
  Gem,
  Globe,
  Layers,
  Radar,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { LongTrajectoryPayload } from '@/app/api/market/long-trajectory/route';
import type { MarketNewsPayload, UnusualAlertItem } from '@/app/api/market/news/route';
import type { StealthSleeperItem } from '@/app/api/market/stealth/route';
import type { DailyTrajectoryPoint } from '@/app/api/market/trajectory/route';
import { evaluateNationalTeamCaution } from '@/lib/caution-signal';
import type { PaperAccountSummary } from '@/lib/paper-types';
import {
  evaluateMarketQuantAdvice,
  evaluateWallStreetDesk,
} from '@/lib/quant-advisor';
import type {
  EtfRealtimeItem,
  HoldingsSummary,
  MarketFlowPayload,
  ResonanceScore,
} from '@/lib/types';
import FourCampWarRoomView from './FourCampWarRoomView';

interface WallStreetBriefModalProps {
  open: boolean;
  marketFlow: MarketFlowPayload | null;
  marketNews?: MarketNewsPayload | null;
  stealthItems?: StealthSleeperItem[];
  etfItems: EtfRealtimeItem[];
  etfShares: EtfSharesPayload | null;
  longData: LongTrajectoryPayload | null;
  dailyTrajectory?: DailyTrajectoryPoint[];
  resonanceScore?: ResonanceScore;
  holdings?: HoldingsSummary | null;
  paperSummary?: PaperAccountSummary | null;
  alertCount?: number;
  unusualAlerts?: UnusualAlertItem[];
  onSelectStock?: (tsCode: string) => void;
  onTradeStock?: (tsCode: string) => void;
  onClose: () => void;
}

function formatSignedPct(val: number | null, digits = 2): string {
  if (val === null || !Number.isFinite(val)) return '--';
  if (Math.abs(val) < 0.005) return `0.${'0'.repeat(digits)}%`;
  return `${val > 0 ? '↑' : '↓'}${Math.abs(val).toFixed(digits)}%`;
}

export default function WallStreetBriefModal(props: WallStreetBriefModalProps) {
  if (!props.open) return null;
  return <WallStreetBriefModalContent {...props} />;
}

function WallStreetBriefModalContent({
  open,
  marketFlow,
  marketNews = null,
  stealthItems = [],
  etfItems,
  etfShares,
  longData,
  dailyTrajectory,
  resonanceScore,
  holdings = null,
  paperSummary = null,
  alertCount = 0,
  unusualAlerts,
  onSelectStock,
  onTradeStock,
  onClose,
}: WallStreetBriefModalProps) {
  const [briefTab, setBriefTab] = useState<'warroom' | 'macro'>('warroom');
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const fourTier = marketFlow?.fourTierFlow;

  const caution = useMemo(
    () =>
      evaluateNationalTeamCaution(
        longData,
        dailyTrajectory,
        etfShares,
        fourTier
      ),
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

  if (!open) return null;

  return (
    <div
      className="vfx-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="华尔街聪明钱推演简报"
        className="bd-hero-frame vfx-modal-enter h5-safe-bottom flex h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border text-slate-100 sm:h-auto sm:max-h-[90vh] sm:rounded-2xl sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-gradient-to-r from-blue-500/[0.07] via-indigo-500/[0.05] to-[#0b0e14] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-300" />
            <h2 className="text-turbopack text-base font-bold tracking-tight">
              作战复盘与战略推演中心
            </h2>
            <div className="inline-flex rounded-lg border border-white/[0.1] bg-[#090d16] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setBriefTab('warroom')}
                className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition ${
                  briefTab === 'warroom'
                    ? 'bg-sky-500/25 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                四阵营作战复盘
              </button>
              <button
                type="button"
                onClick={() => setBriefTab('macro')}
                className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition ${
                  briefTab === 'macro'
                    ? 'bg-indigo-500/25 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                宏观风控与5灯
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭简报"
            className="rounded-lg p-1 text-slate-300 transition hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="space-y-4 overflow-y-auto p-4 text-[13px]">
          {briefTab === 'warroom' ? (
            <FourCampWarRoomView
              marketFlow={marketFlow}
              marketNews={marketNews}
              stealthItems={stealthItems}
              etfItems={etfItems}
              etfShares={etfShares}
              resonanceScore={resonanceScore}
              holdings={holdings}
              caution={caution}
              paperSummary={paperSummary}
              onSelectStock={(code) => {
                onClose();
                onSelectStock?.(code);
              }}
              onTradeStock={(code) => {
                onClose();
                onTradeStock?.(code);
              }}
            />
          ) : (
            <>
          {/* Top Verdict Banner */}
          <div className="bd-inset rounded-xl border px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">{desk.headline}</span>
              <span className="font-mono text-xs text-slate-300">
                量化分 {advice.score} · {desk.externalThesis}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-amber-200">
              {advice.macroDiagnosis.summaryVerdict} {advice.macroDiagnosis.actionInstruction}
            </p>
            {advice.factors.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-xs">
                {advice.factors.map((f) => (
                  <span
                    key={f.key}
                    className="rounded border border-white/[0.08] bg-[#131822] px-2 py-0.5 text-slate-300"
                  >
                    {f.label}{' '}
                    <strong
                      className={
                        f.score >= 65
                          ? 'text-rose-300'
                          : f.score <= 40
                            ? 'text-emerald-300'
                            : 'text-slate-100'
                      }
                    >
                      {f.score}
                    </strong>{' '}
                    <span className="text-slate-300">({f.note})</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 1. Microstructure Attribution */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="bd-inset rounded-xl border border-l-[3px] border-l-cyan-400 p-3.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-bold text-cyan-300">
                <Radar className="h-3.5 w-3.5" />
                <span>聪明钱与杠杆拆解</span>
              </div>
              <p className="text-[12.5px] leading-relaxed text-slate-100">
                {desk.smartMoneyThesis}
              </p>
            </div>

            <div className="bd-inset rounded-xl border border-l-[3px] border-l-rose-400 p-3.5">
              <div className="mb-1.5 flex items-center justify-between gap-1 text-[13px] font-bold text-rose-300">
                <span className="inline-flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5" />
                  汪汪队操作底牌
                </span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-100">
                  {desk.teamPatternLabel}
                </span>
              </div>
              <p className="text-[12.5px] leading-relaxed text-slate-100">
                {desk.teamPatternThesis}
              </p>
            </div>

            <div className="bd-inset rounded-xl border border-l-[3px] border-l-amber-400 p-3.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-bold text-amber-300">
                <Layers className="h-3.5 w-3.5" />
                <span>主线切换与盘口承接</span>
              </div>
              <p className="text-[12.5px] leading-relaxed text-slate-100">
                {desk.sectorRotationThesis}
              </p>
            </div>

            <div className="bd-inset rounded-xl border border-l-[3px] border-l-sky-400 p-3.5">
              <div className="mb-1.5 flex items-center justify-between gap-1 text-[13px] font-bold text-sky-300">
                <span className="inline-flex items-center gap-1.5">
                  <TrendingUp className="h-3.5 w-3.5" />
                  量化高频行为侧写
                </span>
                <span className="rounded bg-[#1a2230] px-1.5 py-0.5 font-mono text-xs text-slate-100">
                  {advice.quantAlgo.badge} · {advice.quantAlgo.score}分
                </span>
              </div>
              <p className="text-[12.5px] leading-relaxed text-slate-100">
                {desk.quantAlgoThesis}
              </p>
            </div>
          </div>

          {/* 1B. Bear-Market Bull Trap vs Bear Trap vs Crash Bottom + Global Macro Cross-Market */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div
              className={`rounded-xl border p-3 ${
                advice.trapBottom.status === 'bull_trap'
                  ? 'border-amber-500/50 bg-amber-950/20'
                  : advice.trapBottom.status === 'bear_trap'
                    ? 'border-sky-500/50 bg-sky-950/20'
                    : advice.trapBottom.status === 'bottom_window'
                      ? 'border-cyan-500/50 bg-cyan-950/20'
                      : 'bd-inset'
              }`}
            >
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-white">
                  诱多诱空 vs 恐慌抄底验证
                </span>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                  <span className="text-amber-300">
                    诱多 {advice.trapBottom.trapScore}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-sky-300">
                    诱空 {advice.trapBottom.bearTrapScore}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-cyan-300">
                    抄底 {advice.trapBottom.bottomScore}
                  </span>
                  <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-sans font-semibold text-white">
                    {advice.trapBottom.badge}
                  </span>
                </div>
              </div>
              <p className="text-slate-200">{advice.trapBottom.verdict}</p>
              {(advice.trapBottom.trapSignals.length > 0 ||
                advice.trapBottom.bearTrapSignals.length > 0 ||
                advice.trapBottom.bottomSignals.length > 0) && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                  {advice.trapBottom.trapSignals.map((sig) => (
                    <span
                      key={sig}
                      className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-amber-200"
                    >
                      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{sig}</span>
                    </span>
                  ))}
                  {advice.trapBottom.bearTrapSignals.map((sig) => (
                    <span
                      key={sig}
                      className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-2 py-0.5 text-sky-200"
                    >
                      <Gem className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{sig}</span>
                    </span>
                  ))}
                  {advice.trapBottom.bottomSignals.map((sig) => (
                    <span
                      key={sig}
                      className="inline-flex items-center gap-1 rounded bg-cyan-500/10 px-2 py-0.5 text-cyan-200"
                    >
                      <Gem className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{sig}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="bd-inset rounded-xl border p-3">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-cyan-300">
                  <Globe className="h-3.5 w-3.5" />
                  18 核心跨市场资产四象限
                </span>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-sans font-semibold text-white">
                    {advice.globalMacro.quadrantLabel} · {advice.globalMacro.score}分
                  </span>
                  {advice.globalMacro.positionCap !== null && (
                    <span className="text-amber-300">
                      外盘限仓 ≤{advice.globalMacro.positionCap}%
                    </span>
                  )}
                </div>
              </div>
              <p className="text-xs leading-relaxed text-slate-200">
                {advice.globalMacro.quadrantNote} {advice.globalMacro.summary}
              </p>
              {advice.globalMacro.ready && (
                <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-xs">
                  <div className="rounded border border-white/[0.05] bg-[#0b0f17] px-2 py-1">
                    <div className="font-sans text-xs text-slate-400">欧美风偏</div>
                    <div
                      className={`font-bold ${
                        (advice.globalMacro.buckets.usRiskPct ?? 0) >= 0
                          ? 'text-red-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {formatSignedPct(advice.globalMacro.buckets.usRiskPct)}
                    </div>
                  </div>
                  <div className="rounded border border-white/[0.05] bg-[#0b0f17] px-2 py-1">
                    <div className="font-sans text-xs text-slate-400">亚太科技链</div>
                    <div
                      className={`font-bold ${
                        (advice.globalMacro.buckets.asiaTechPct ?? 0) >= 0
                          ? 'text-red-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {formatSignedPct(advice.globalMacro.buckets.asiaTechPct)}
                    </div>
                  </div>
                  <div className="rounded border border-white/[0.05] bg-[#0b0f17] px-2 py-1">
                    <div className="font-sans text-xs text-slate-400">美元/RMB压力</div>
                    <div
                      className={`font-bold ${
                        (advice.globalMacro.buckets.fxPressurePct ?? 0) > 0.15
                          ? 'text-amber-300'
                          : 'text-sky-200'
                      }`}
                    >
                      {formatSignedPct(advice.globalMacro.buckets.fxPressurePct)}
                    </div>
                  </div>
                  <div className="rounded border border-white/[0.05] bg-[#0b0f17] px-2 py-1">
                    <div className="font-sans text-xs text-slate-400">WTI油 / 黄金</div>
                    <div className="flex items-center gap-1 font-bold">
                      <span
                        className={
                          (advice.globalMacro.buckets.oilPct ?? 0) >= 0
                            ? 'text-red-400'
                            : 'text-emerald-400'
                        }
                      >
                        {formatSignedPct(advice.globalMacro.buckets.oilPct, 1)}
                      </span>
                      <span className="text-slate-500">/</span>
                      <span
                        className={
                          (advice.globalMacro.buckets.goldPct ?? 0) >= 0
                            ? 'text-red-400'
                            : 'text-emerald-400'
                        }
                      >
                        {formatSignedPct(advice.globalMacro.buckets.goldPct, 1)}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 1C. Wall Street Chief Strategist Memo: Vol-Target, Dual Z-Score, Half-Kelly & Allocation Mix */}
          {desk.chiefMemo.allocationBuckets.length > 0 && (
            <div className="bd-inset space-y-2.5 rounded-xl border border-slate-700/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Compass className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span className="text-[13px] font-bold text-white">
                    华尔街首席配置备忘录 · {desk.chiefMemo.quadrantTitle}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                  <span className="rounded bg-[#1a2230] px-2 py-0.5 text-slate-200">
                    波动率{' '}
                    {advice.riskModel.realizedVol20dPct !== null
                      ? `${advice.riskModel.realizedVol20dPct}%`
                      : '--'}{' '}
                    · 波控上限 {advice.riskModel.volTargetCapPct}%
                  </span>
                  <span className="rounded bg-[#1a2230] px-2 py-0.5 text-sky-200">
                    趋势Z{' '}
                    {advice.riskModel.trendZScore20d !== null
                      ? `${advice.riskModel.trendZScore20d >= 0 ? '+' : ''}${advice.riskModel.trendZScore20d}σ`
                      : '--'}{' '}
                    / 5D脉冲{' '}
                    {advice.riskModel.momentumZScore !== null
                      ? `${advice.riskModel.momentumZScore >= 0 ? '+' : ''}${advice.riskModel.momentumZScore}σ`
                      : '--'}
                  </span>
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-200">
                    {advice.riskModel.halfKellyPct === 0
                      ? '战术凯利 0%(禁追攻)'
                      : `战术凯利 +${advice.riskModel.halfKellyPct}%`}{' '}
                    · 赔率 {advice.riskModel.rewardRiskRatio}:1
                  </span>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-slate-200">
                {desk.chiefMemo.chiefVerdict}
              </p>

              {/* Stacked 100% Portfolio Bar */}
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
                      className={`${bg} transition-all duration-300`}
                      title={`${b.label}: ${b.weightPct}%`}
                    />
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {desk.chiefMemo.allocationBuckets.map((b) => {
                  const textTone =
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
                      className="rounded-lg border border-white/[0.06] bg-[#0b0f17] px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between gap-1 text-xs">
                        <span className="font-semibold text-white">{b.label}</span>
                        <strong className={`font-mono ${textTone}`}>
                          {b.weightPct}%
                        </strong>
                      </div>
                      <p className="mt-1 text-xs leading-snug text-slate-300">
                        {b.rationale}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="rounded-lg border border-white/[0.05] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-amber-200">
                <span className="font-semibold text-amber-300">策略准则：</span>
                {desk.chiefMemo.wallStreetRuleOfThumb}
              </div>
            </div>
          )}

          {/* 2. Four Live Market Triggers */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-white">
                后续盯盘变盘触发器（实时计算）
              </h3>
              <span className="font-mono text-xs text-slate-300">
                当前 {desk.warnOrFiredCount} / {desk.triggers.length} 项处于观察或警戒
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {desk.triggers.map((t) => {
                const stCls =
                  t.status === 'fired'
                    ? 'border-rose-500/45 bg-[#150f14]'
                    : t.status === 'watch'
                      ? 'border-amber-500/40 bg-[#15120d]'
                      : 'border-slate-700/80 bg-[#131822]';
                const badgeCls =
                  t.status === 'fired'
                    ? 'bg-rose-500/20 text-rose-200'
                    : t.status === 'watch'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'bg-sky-500/15 text-sky-200';

                return (
                  <div
                    key={t.id}
                    className={`rounded-xl border p-3 ${stCls}`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-semibold text-white">
                        {t.title}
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
                        {t.statusLabel}
                      </span>
                    </div>
                    <div className="mt-1.5 rounded bg-[#0b0f17] px-2 py-1 font-mono text-xs text-slate-100">
                      {t.metricText}
                    </div>
                    <div className="mt-1 text-xs text-slate-300">
                      {t.thresholdText}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-200">
                      {t.meaning}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Probabilistic Scenarios */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="inline-flex items-center gap-1.5 font-semibold text-white">
                <TrendingUp className="h-3.5 w-3.5 text-cyan-300" />
                未来 1~5 个交易日情景剧本推演
              </h3>
              <span className="text-xs text-slate-300">
                动态概率随盘中资金与情绪实时重算
              </span>
            </div>

            <div className="space-y-2">
              {desk.scenarios.map((s) => {
                const barCls =
                  s.tone === 'rose'
                    ? 'bg-rose-400'
                    : s.tone === 'emerald'
                      ? 'bg-emerald-400'
                      : 'bg-cyan-400';
                const pctCls =
                  s.tone === 'rose'
                    ? 'text-rose-300'
                    : s.tone === 'emerald'
                      ? 'text-emerald-300'
                      : 'text-cyan-300';

                return (
                  <div
                    key={s.key}
                    className="bd-inset rounded-xl border p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        {s.title}
                      </span>
                      <div className="flex items-center gap-2 font-mono">
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full ${barCls}`}
                            style={{ width: `${s.probPct}%` }}
                          />
                        </div>
                        <strong className={`text-xs ${pctCls}`}>
                          {s.probPct}%
                        </strong>
                      </div>
                    </div>
                    <div className="mt-1.5 grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-3">
                      <div className="rounded bg-[#0b0f17] px-2.5 py-1.5 text-slate-200">
                        <span className="text-slate-300">触发条件：</span>
                        {s.triggerCondition}
                      </div>
                      <div className="rounded bg-[#0b0f17] px-2.5 py-1.5 text-slate-200">
                        <span className="text-slate-300">预计走法：</span>
                        {s.expectedPath}
                      </div>
                      <div className="rounded bg-[#0b0f17] px-2.5 py-1.5 text-slate-100">
                        <span className="font-semibold text-amber-300">应对纪要：</span>
                        {s.retailPlaybook}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-700/75 pt-2 text-xs text-slate-300">
            注：以上归因、触发器与情景概率均由公开资金流、两融与大盘ETF份额数据按量化模型实时计算，仅供研究观察，不构成保本或具体证券买卖建议。
          </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
