'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  LayoutGrid,
  SlidersHorizontal,
  Table2,
  Terminal,
  UserCheck,
  X,
} from 'lucide-react';
import type { GlobalSubAccountSummary } from '@/lib/global-paper-types';
import {
  getSellableShares,
  isManualOwnedPosition,
  type OmsOrder,
  type PaperAccountSummary,
} from '@/lib/paper-types';
import type { InstitutionalAlphaReport } from '@/lib/quant-alpha-engine';
import type { ASharePreOpenPlan } from '@/lib/quant-trader';
import { ShimmerBlock } from './TelemetryLoader';
import { AnimatedNumber } from './LiveTickerValue';

interface HoloBottomAnalyticsRowProps {
  isA: boolean;
  summaryA: PaperAccountSummary | null;
  summaryG: GlobalSubAccountSummary | null;
  activeSymbol: string | null;
  activeAlphaReport: InstitutionalAlphaReport | null;
  crossSectionZScores: number[];
  preOpenPlan?: ASharePreOpenPlan | null;
  liveAtr14Pct: number | null;
  orderBusy: boolean;
  confirmQuickKey: string | null;
  onArmQuickAction: (key: string, fn: () => void) => void;
  onSelectSymbol: (symbol: string) => void;
  onToggleOwner: (symbol: string, nextOwner: 'MANUAL' | 'AI') => void;
  onEditRisk: (target: { symbol: string; name: string; sl: string; tp: string; trail: string }) => void;
  onEditOrder?: (order: OmsOrder) => void;
  onAddPosition?: (symbol: string, sideHint?: 'LONG' | 'SHORT') => void;
  onClosePosition: (symbol: string, fraction: number, positionSide?: 'LONG' | 'SHORT') => void;
  onCancelOrder: (orderId: string) => void;
  onOpenFlattenConfirm: () => void;
  formatPrice: (px: number, dec?: number) => string;
  formatRmb?: (v: number) => string;
  formatSignedRmb: (v: number) => string;
}

function defaultFmtRmb(val: number): string {
  if (!Number.isFinite(val)) return '--';
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e8) return `${sign}¥${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 100_000) return `${sign}¥${(abs / 10_000).toFixed(2)}万`;
  return `${sign}¥${abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtHoldQty(qty: number): string {
  if (!Number.isFinite(qty)) return '--';
  if (Math.abs(qty) >= 100 && Math.abs(qty - Math.round(qty)) < 1e-6) {
    return Math.round(qty).toLocaleString('zh-CN');
  }
  if (Math.abs(qty) >= 1) {
    return Number(qty.toFixed(3)).toString();
  }
  return Number(qty.toFixed(6)).toString();
}

/**
 * Clean, plain-Chinese Bottom Blotter Dock:
 * Current Positions | Working Orders | Risk & Decision Logs
 */
export default function HoloBottomAnalyticsRow({
  isA,
  summaryA,
  summaryG,
  activeSymbol,
  orderBusy,
  confirmQuickKey,
  onArmQuickAction,
  onSelectSymbol,
  onToggleOwner,
  onEditRisk,
  onEditOrder,
  onAddPosition,
  onClosePosition,
  onCancelOrder,
  onOpenFlattenConfirm,
  formatPrice,
  formatRmb = defaultFmtRmb,
  formatSignedRmb,
}: HoloBottomAnalyticsRowProps) {
  const [dockTab, setDockTab] = useState<'positions' | 'orders' | 'logs'>('positions');
  const [posViewMode, setPosViewMode] = useState<'cards' | 'table'>('cards');

  const aPositions = summaryA?.positions ?? [];
  const gPositions = summaryG?.positions ?? [];
  const posCount = isA ? aPositions.length : gPositions.length;
  const totalEquityRmb = isA
    ? summaryA?.totalAssets ?? 0
    : summaryG?.totalEquityRmb ?? 0;
  const availableCashRmb = isA
    ? summaryA?.cash ?? 0
    : summaryG?.cashRmb ?? 0;
  const hasAccountReady = isA ? summaryA !== null : summaryG !== null;
  const totalHoldAmountRmb = isA
    ? aPositions.reduce((sum, p) => sum + p.lastPrice * p.shares, 0)
    : gPositions.reduce((sum, p) => sum + p.notionalRmb, 0);
  const totalMarginRmb = !isA
    ? gPositions.reduce((sum, p) => sum + p.marginUsedRmb, 0)
    : 0;
  const usedCapitalPct =
    totalEquityRmb > 0
      ? Math.max(0, Math.min(999, ((isA ? totalHoldAmountRmb : totalMarginRmb) / totalEquityRmb) * 100))
      : 0;
  const pendingOrders: OmsOrder[] = isA
    ? summaryA?.pendingOrders ?? []
    : summaryG?.pendingOrders ?? [];
  const logs = isA
    ? (summaryA?.decisionLogs ?? []).slice(0, 24)
    : (summaryG?.decisionLogs ?? []).slice(0, 24);

  return (
    <div className="v5-hud-panel flex min-h-[260px] flex-col justify-between rounded-2xl p-3.5">
      {/* Header Bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5 xl:flex-nowrap">
        <div className="flex min-w-0 max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-xl bg-white/[0.04] p-1 text-xs">
          {(
            [
              { id: 'positions', label: `当前持仓 (${posCount})` },
              { id: 'orders', label: `活动挂单 (${pendingOrders.length})` },
              { id: 'logs', label: `交易与风控记录 (${logs.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setDockTab(t.id)}
              className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-3.5 font-bold tabular-nums transition ${
                dockTab === t.id ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 xl:shrink-0 xl:flex-nowrap">
          {dockTab === 'positions' && posCount > 0 && (
            <div className="inline-flex shrink-0 flex-nowrap rounded-lg border border-white/[0.08] bg-[#080c13] p-0.5 text-[13px]">
              <button
                type="button"
                onClick={() => setPosViewMode('cards')}
                className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 font-semibold transition ${
                  posViewMode === 'cards' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                <span>卡片</span>
              </button>
              <button
                type="button"
                onClick={() => setPosViewMode('table')}
                className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 font-semibold transition ${
                  posViewMode === 'table' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Table2 className="h-3.5 w-3.5 shrink-0" />
                <span>矩阵表</span>
              </button>
            </div>
          )}
          {hasAccountReady ? (
            <div className="v6-data-reveal inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-amber-400/25 bg-amber-500/[0.06] px-3 font-mono text-xs text-slate-300">
              <span className="font-sans text-amber-200/80">可用余额</span>
              <strong className="text-amber-300">
                <AnimatedNumber value={availableCashRmb} format={formatRmb} />
              </strong>
              {posCount > 0 && (
                <>
                  <span className="text-slate-600">|</span>
                  <span className="font-sans text-slate-400">
                    {isA ? '持仓金额' : '名义持仓'}
                  </span>
                  <strong className="text-sky-200">
                    <AnimatedNumber value={totalHoldAmountRmb} format={formatRmb} />
                  </strong>
                  {!isA && totalMarginRmb > 0 && (
                    <>
                      <span className="text-slate-600">|</span>
                      <span className="font-sans text-slate-400">保证金</span>
                      <strong className="text-amber-200">
                        <AnimatedNumber value={totalMarginRmb} format={formatRmb} />
                      </strong>
                    </>
                  )}
                  <span className="text-slate-600">|</span>
                  <span className="font-sans text-slate-400">仓位</span>
                  <strong className="text-slate-200">
                    <AnimatedNumber value={usedCapitalPct} format={(v) => `${v.toFixed(1)}%`} />
                  </strong>
                </>
              )}
            </div>
          ) : (
            <ShimmerBlock className="h-8 w-52 shrink-0 rounded-lg" />
          )}

          {(posCount > 0 || pendingOrders.length > 0) && (
            <button
              type="button"
              onClick={onOpenFlattenConfirm}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-red-500/16 px-3.5 text-xs font-bold text-red-200 ring-1 ring-red-400/40 transition hover:bg-red-500/28"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>一键全平与撤单</span>
            </button>
          )}
        </div>
      </div>

      {/* Tab Contents */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-1 text-xs">
        {dockTab === 'positions' && (
          <>
            {!hasAccountReady ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div
                    key={`pos-sk-${idx}`}
                    className="flex h-[156px] flex-col justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <ShimmerBlock className="h-4 w-24" delayMs={idx * 50} />
                      <ShimmerBlock className="h-4 w-16" delayMs={idx * 50 + 25} />
                    </div>
                    <div className="space-y-2">
                      <ShimmerBlock className="h-3.5 w-full" delayMs={idx * 50 + 50} />
                      <ShimmerBlock className="h-3.5 w-3/4" delayMs={idx * 50 + 75} />
                    </div>
                    <div className="flex items-center justify-between gap-1.5 pt-1">
                      <ShimmerBlock className="h-7 flex-1 rounded-lg" delayMs={idx * 50 + 100} />
                      <ShimmerBlock className="h-7 flex-1 rounded-lg" delayMs={idx * 50 + 125} />
                      <ShimmerBlock className="h-7 flex-1 rounded-lg" delayMs={idx * 50 + 150} />
                    </div>
                  </div>
                ))}
              </div>
            ) : posCount === 0 ? (
              <div className="v6-data-reveal flex h-[156px] items-center justify-center rounded-xl border border-dashed border-white/[0.08] text-slate-400">
                当前市场暂无持仓，可在上方右侧快捷下单或开启 AI 自动托管
              </div>
            ) : posViewMode === 'table' ? (
              <div className="v6-data-reveal overflow-x-auto rounded-xl border border-white/[0.08] bg-[#080c13]/90">
                <table className="w-full min-w-[920px] border-collapse text-left text-xs tabular-nums">
                  <thead className="border-b border-white/[0.08] bg-[#0b101b] text-[13px] text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">标的 · 方向/托管</th>
                      <th className="px-3 py-2 font-semibold">组合权重 %</th>
                      <th className="px-3 py-2 text-right font-semibold">数量 / 名义金额</th>
                      <th className="px-3 py-2 text-right font-semibold">成本 → 现价</th>
                      <th className="px-3 py-2 font-semibold">止损 / 止盈标签</th>
                      <th className="px-3 py-2 text-right font-semibold">未实现盈亏</th>
                      <th className="px-3 py-2 text-right font-semibold">执行操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {isA
                      ? aPositions.map((pos) => {
                          const isMan = isManualOwnedPosition(pos);
                          const isShort = pos.positionSide === 'SHORT';
                          const hasDebt = (pos.borrowedRmb ?? 0) > 0;
                          const marketVal = pos.lastPrice * pos.shares;
                          const costVal = pos.avgCost * pos.shares;
                          const pnl = isShort ? costVal - marketVal : marketVal - costVal;
                          const pnlPct = costVal > 0 ? (pnl / costVal) * 100 : 0;
                          const weightPct =
                            totalEquityRmb > 0 ? (marketVal / totalEquityRmb) * 100 : 0;
                          const sellable = isShort
                            ? pos.shares
                            : getSellableShares(pos, summaryA?.todayDate ?? '');
                          const dec = pos.assetType === 'etf' ? 3 : 2;
                          const sl =
                            pos.stopLossPrice ??
                            (isShort
                              ? pos.avgCost * (1 + pos.stopLossPct / 100)
                              : pos.avgCost * (1 - pos.stopLossPct / 100));
                          const armedClose = confirmQuickKey === `close-${pos.tsCode}-${pos.positionSide ?? 'LONG'}-1`;
                          return (
                            <tr
                              key={`${pos.tsCode}-${pos.positionSide ?? 'LONG'}`}
                              onClick={() => onSelectSymbol(pos.tsCode)}
                              className={`cursor-pointer transition hover:bg-sky-500/[0.06] ${
                                activeSymbol === pos.tsCode ? 'bg-sky-500/[0.10]' : ''
                              }`}
                            >
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleOwner(pos.tsCode, isMan ? 'AI' : 'MANUAL');
                                    }}
                                    className={`inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-[13px] font-bold ${
                                      isMan
                                        ? 'bg-amber-500/20 text-amber-200'
                                        : 'bg-sky-500/20 text-sky-200'
                                    }`}
                                  >
                                    {isMan ? '人工' : 'AI'}
                                  </button>
                                  {isShort ? (
                                    <span className="rounded bg-purple-500/25 px-1.5 py-0.5 text-xs font-bold text-purple-200">
                                      融券空
                                    </span>
                                  ) : hasDebt ? (
                                    <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-xs font-bold text-amber-200">
                                      融资{pos.leverage ?? 2}x
                                    </span>
                                  ) : null}
                                  <span className="font-bold text-white">{pos.name}</span>
                                  <span className="font-mono text-[13px] text-slate-400">{pos.tsCode}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-2">
                                  <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-800">
                                    <div
                                      className={`h-full rounded-full ${
                                        weightPct > 35 ? 'bg-amber-400' : 'bg-sky-400'
                                      }`}
                                      style={{ width: `${Math.max(4, Math.min(100, weightPct * 2))}%` }}
                                    />
                                  </div>
                                  <span className="font-mono font-bold text-slate-200">
                                    {weightPct.toFixed(1)}%
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono">
                                <div className="font-bold text-white">
                                  {pos.shares.toLocaleString('zh-CN')}股
                                </div>
                                <div className="text-[13px] text-sky-200">{formatRmb(marketVal)}</div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono text-slate-200">
                                {pos.avgCost.toFixed(dec)} → <strong>{pos.lastPrice.toFixed(dec)}</strong>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[13px]">
                                  <span className="rounded bg-amber-500/18 px-1.5 py-0.5 text-amber-200">
                                    SL {sl.toFixed(dec)}
                                  </span>
                                  {pos.takeProfitPrice ? (
                                    <span className="rounded bg-red-500/18 px-1.5 py-0.5 text-red-200">
                                      TP {pos.takeProfitPrice.toFixed(dec)}
                                    </span>
                                  ) : (
                                    <span className="text-slate-500">TP --</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono">
                                <div className={`font-black ${pnl >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                                  {formatSignedRmb(pnl)}
                                </div>
                                <div
                                  className={`text-[13px] font-bold ${
                                    pnlPct >= 0 ? 'text-red-300' : 'text-emerald-300'
                                  }`}
                                >
                                  {pnlPct >= 0 ? '+' : ''}
                                  {pnlPct.toFixed(2)}%
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center gap-1 whitespace-nowrap">
                                  <button
                                    type="button"
                                    disabled={orderBusy}
                                    onClick={() => onToggleOwner(pos.tsCode, isMan ? 'AI' : 'MANUAL')}
                                    title={
                                      isMan
                                        ? '交由 AI 托管（启用自动止损、移动止盈与换仓）'
                                        : '收回人工保护（AI 将不再自动操作该仓位）'
                                    }
                                    className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded px-2 text-[13px] font-bold transition ${
                                      isMan
                                        ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/40 hover:bg-indigo-500/38'
                                        : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/35 hover:bg-amber-500/32'
                                    }`}
                                  >
                                    {isMan ? <Bot className="h-3 w-3 shrink-0" /> : <UserCheck className="h-3 w-3 shrink-0" />}
                                    <span>{isMan ? '交AI管' : '转人工'}</span>
                                  </button>
                                  {onAddPosition && (
                                    <button
                                      type="button"
                                      onClick={() => onAddPosition(pos.tsCode, isShort ? 'SHORT' : 'LONG')}
                                      className="h-7 shrink-0 cursor-pointer whitespace-nowrap rounded bg-sky-500/20 px-2 text-[13px] font-bold text-sky-200 hover:bg-sky-500/32"
                                    >
                                      加仓
                                    </button>
                                  )}
                                  {sellable >= 200 && (
                                    <button
                                      type="button"
                                      disabled={orderBusy}
                                      onClick={() => onClosePosition(pos.tsCode, 0.5, pos.positionSide)}
                                      className="h-7 cursor-pointer rounded bg-white/[0.08] px-2 text-[13px] font-semibold text-slate-200 hover:bg-white/[0.16]"
                                    >
                                      减半
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onEditRisk({
                                        symbol: pos.tsCode,
                                        name: pos.name,
                                        sl: pos.stopLossPrice ? String(pos.stopLossPrice) : '',
                                        tp: pos.takeProfitPrice ? String(pos.takeProfitPrice) : '',
                                        trail: pos.trailingCallbackPct ? String(pos.trailingCallbackPct) : '',
                                      })
                                    }
                                    className="h-7 cursor-pointer rounded bg-white/[0.08] px-2 text-[13px] font-semibold text-slate-200 hover:bg-white/[0.16]"
                                  >
                                    风控
                                  </button>
                                  <button
                                    type="button"
                                    disabled={orderBusy || sellable <= 0}
                                    onClick={() =>
                                      onArmQuickAction(`close-${pos.tsCode}-${pos.positionSide ?? 'LONG'}-1`, () =>
                                        onClosePosition(pos.tsCode, 1, pos.positionSide)
                                      )
                                    }
                                    className={`h-7 cursor-pointer rounded px-2.5 text-[13px] font-bold disabled:opacity-35 ${
                                      armedClose
                                        ? 'bg-red-500 text-white'
                                        : 'bg-red-500/20 text-red-200 hover:bg-red-500/35'
                                    }`}
                                  >
                                    {armedClose ? '确认' : '全平'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      : gPositions.map((pos) => {
                          const isMan = pos.owner === 'MANUAL';
                          const armedClose = confirmQuickKey === `close-${pos.symbol}-1`;
                          const weightPct =
                            totalEquityRmb > 0 ? (pos.marginUsedRmb / totalEquityRmb) * 100 : 0;
                          return (
                            <tr
                              key={`${pos.symbol}-${pos.side}`}
                              onClick={() => onSelectSymbol(pos.symbol)}
                              className={`cursor-pointer transition hover:bg-sky-500/[0.06] ${
                                activeSymbol === pos.symbol ? 'bg-sky-500/[0.10]' : ''
                              }`}
                            >
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[13px] font-bold ${
                                      pos.side === 'LONG'
                                        ? 'bg-sky-500/20 text-sky-200'
                                        : 'bg-purple-500/20 text-purple-200'
                                    }`}
                                  >
                                    {pos.side === 'LONG' ? '多' : '空'} {pos.leverage}x
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleOwner(pos.symbol, isMan ? 'AI' : 'MANUAL');
                                    }}
                                    className="h-6 cursor-pointer rounded bg-white/[0.08] px-1.5 text-[13px] font-semibold text-amber-200"
                                  >
                                    {isMan ? '人工' : 'AI'}
                                  </button>
                                  <span className="font-bold text-white">{pos.name}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-2">
                                  <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-800">
                                    <div
                                      className={`h-full rounded-full ${
                                        pos.side === 'LONG' ? 'bg-sky-400' : 'bg-purple-400'
                                      }`}
                                      style={{ width: `${Math.max(4, Math.min(100, weightPct * 2))}%` }}
                                    />
                                  </div>
                                  <span className="font-mono font-bold text-slate-200">
                                    {weightPct.toFixed(1)}%
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono">
                                <div className="font-bold text-white">{fmtHoldQty(pos.qty)}</div>
                                <div className="text-[13px] text-sky-200">{formatRmb(pos.notionalRmb)}</div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono text-slate-200">
                                {formatPrice(pos.avgEntryPrice)} → <strong>{formatPrice(pos.lastPrice)}</strong>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[13px]">
                                  {pos.stopLossPrice ? (
                                    <span className="rounded bg-amber-500/18 px-1.5 py-0.5 text-amber-200">
                                      SL {formatPrice(pos.stopLossPrice)}
                                    </span>
                                  ) : (
                                    <span className="text-slate-500">SL --</span>
                                  )}
                                  {pos.takeProfitPrice ? (
                                    <span className="rounded bg-red-500/18 px-1.5 py-0.5 text-red-200">
                                      TP {formatPrice(pos.takeProfitPrice)}
                                    </span>
                                  ) : pos.liquidationPrice > 0 ? (
                                    <span className="rounded bg-purple-500/18 px-1.5 py-0.5 text-purple-200">
                                      强平 {formatPrice(pos.liquidationPrice)}
                                    </span>
                                  ) : null}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono">
                                <div
                                  className={`font-black ${
                                    pos.unrealizedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                                  }`}
                                >
                                  {formatSignedRmb(pos.unrealizedPnlRmb)}
                                </div>
                                <div
                                  className={`text-[13px] font-bold ${
                                    pos.unrealizedPctOnMargin >= 0 ? 'text-red-300' : 'text-emerald-300'
                                  }`}
                                >
                                  {pos.unrealizedPctOnMargin >= 0 ? '+' : ''}
                                  {pos.unrealizedPctOnMargin.toFixed(1)}%
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center gap-1 whitespace-nowrap">
                                  <button
                                    type="button"
                                    disabled={orderBusy}
                                    onClick={() => onToggleOwner(pos.symbol, isMan ? 'AI' : 'MANUAL')}
                                    title={
                                      isMan
                                        ? '交由 AI 托管（启用自动止损、移动止盈与换仓）'
                                        : '收回人工保护（AI 将不再自动操作该仓位）'
                                    }
                                    className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded px-2 text-[13px] font-bold transition ${
                                      isMan
                                        ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/40 hover:bg-indigo-500/38'
                                        : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/35 hover:bg-amber-500/32'
                                    }`}
                                  >
                                    {isMan ? <Bot className="h-3 w-3 shrink-0" /> : <UserCheck className="h-3 w-3 shrink-0" />}
                                    <span>{isMan ? '交AI管' : '转人工'}</span>
                                  </button>
                                  {onAddPosition && (
                                    <button
                                      type="button"
                                      onClick={() => onAddPosition(pos.symbol, pos.side)}
                                      className="h-7 shrink-0 cursor-pointer whitespace-nowrap rounded bg-sky-500/20 px-2 text-[13px] font-bold text-sky-200 hover:bg-sky-500/32"
                                    >
                                      加仓
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={orderBusy}
                                    onClick={() => onClosePosition(pos.symbol, 0.5)}
                                    className="h-7 cursor-pointer rounded bg-white/[0.08] px-2 text-[13px] font-semibold text-slate-200 hover:bg-white/[0.16]"
                                  >
                                    减半
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onEditRisk({
                                        symbol: pos.symbol,
                                        name: pos.name,
                                        sl: pos.stopLossPrice ? String(pos.stopLossPrice) : '',
                                        tp: pos.takeProfitPrice ? String(pos.takeProfitPrice) : '',
                                        trail: pos.trailingCallbackPct ? String(pos.trailingCallbackPct) : '',
                                      })
                                    }
                                    className="h-7 cursor-pointer rounded bg-white/[0.08] px-2 text-[13px] font-semibold text-slate-200 hover:bg-white/[0.16]"
                                  >
                                    风控
                                  </button>
                                  <button
                                    type="button"
                                    disabled={orderBusy}
                                    onClick={() =>
                                      onArmQuickAction(`close-${pos.symbol}-1`, () =>
                                        onClosePosition(pos.symbol, 1)
                                      )
                                    }
                                    className={`h-7 cursor-pointer rounded px-2.5 text-[13px] font-bold ${
                                      armedClose
                                        ? 'bg-red-500 text-white'
                                        : 'bg-red-500/20 text-red-200 hover:bg-red-500/35'
                                    }`}
                                  >
                                    {armedClose ? '确认' : '全平'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {isA
                  ? aPositions.map((pos, idx) => {
                      const isMan = isManualOwnedPosition(pos);
                      const isShort = pos.positionSide === 'SHORT';
                      const hasDebt = (pos.borrowedRmb ?? 0) > 0;
                      const marketVal = pos.lastPrice * pos.shares;
                      const costVal = pos.avgCost * pos.shares;
                      const pnl = isShort ? costVal - marketVal : marketVal - costVal;
                      const pnlPct = costVal > 0 ? (pnl / costVal) * 100 : 0;
                      const weightPct =
                        totalEquityRmb > 0 ? (marketVal / totalEquityRmb) * 100 : null;
                      const sellable = isShort
                        ? pos.shares
                        : getSellableShares(pos, summaryA?.todayDate ?? '');
                      const dec = pos.assetType === 'etf' ? 3 : 2;
                      const sl =
                        pos.stopLossPrice ??
                        (isShort
                          ? pos.avgCost * (1 + pos.stopLossPct / 100)
                          : pos.avgCost * (1 - pos.stopLossPct / 100));
                      const armedClose = confirmQuickKey === `close-${pos.tsCode}-${pos.positionSide ?? 'LONG'}-1`;
                      return (
                        <div
                          key={`${pos.tsCode}-${pos.positionSide ?? 'LONG'}`}
                          onClick={() => onSelectSymbol(pos.tsCode)}
                          style={{ '--stagger': Math.min(idx, 6) } as React.CSSProperties}
                          className={`v6-stagger-item relative min-w-0 cursor-pointer overflow-hidden rounded-xl border p-3 transition ${
                            activeSymbol === pos.tsCode
                              ? 'border-sky-400/60 bg-sky-500/12 shadow-[0_0_20px_-10px_rgba(56,189,248,0.5)]'
                              : 'border-white/[0.08] bg-[#0a0f18]/90 hover:border-white/[0.18]'
                          }`}
                        >
                          {weightPct !== null && (
                            <div className="absolute inset-x-0 top-0 h-[2px] bg-white/[0.04]">
                              <div
                                className={`h-full ${
                                  isShort
                                    ? 'bg-gradient-to-r from-purple-400 to-fuchsia-400'
                                    : hasDebt
                                      ? 'bg-gradient-to-r from-amber-400 to-rose-400'
                                      : 'bg-gradient-to-r from-sky-400 to-cyan-300'
                                }`}
                                style={{ width: `${Math.max(4, Math.min(100, weightPct))}%` }}
                              />
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleOwner(pos.tsCode, isMan ? 'AI' : 'MANUAL');
                                }}
                                title="点击切换人工锁定或AI托管"
                                className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-bold ${
                                  isMan ? 'bg-amber-500/20 text-amber-200' : 'bg-sky-500/20 text-sky-200'
                                }`}
                              >
                                {isMan ? <UserCheck className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
                                <span>{isMan ? '人工' : 'AI'}</span>
                              </button>
                              {isShort ? (
                                <span className="shrink-0 rounded bg-purple-500/25 px-1.5 py-0.5 text-xs font-bold text-purple-200">
                                  融券空
                                </span>
                              ) : hasDebt ? (
                                <span className="shrink-0 rounded bg-amber-500/25 px-1.5 py-0.5 text-xs font-bold text-amber-200">
                                  融资{pos.leverage ?? 2}x
                                </span>
                              ) : null}
                              <strong className="truncate text-sm text-white">{pos.name}</strong>
                              <span className="shrink-0 font-mono text-[13px] text-slate-400">
                                {pos.tsCode}
                              </span>
                            </div>
                            <div className="shrink-0 text-right font-mono">
                              <span
                                className={`text-base font-black ${
                                  pnl >= 0 ? 'text-red-400' : 'text-emerald-400'
                                }`}
                              >
                                {formatSignedRmb(pnl)}
                              </span>
                              <span
                                className={`ml-1.5 text-xs font-bold ${
                                  pnlPct >= 0 ? 'text-red-300' : 'text-emerald-300'
                                }`}
                              >
                                {pnlPct >= 0 ? '+' : ''}
                                {pnlPct.toFixed(2)}%
                              </span>
                            </div>
                          </div>

                          <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg border border-white/[0.06] bg-[#080c13]/85 px-2.5 py-2">
                            <div>
                              <div className="text-[13px] text-slate-400">持仓金额</div>
                              <div className="mt-0.5 font-mono text-xs font-bold text-sky-200">
                                {formatRmb(marketVal)}
                              </div>
                              <div className="font-mono text-xs text-slate-400">
                                {weightPct !== null
                                  ? `仓位 ${weightPct.toFixed(1)}%`
                                  : `成本 ${formatRmb(costVal)}`}
                              </div>
                            </div>
                            <div>
                              <div className="text-[13px] text-slate-400">持股数量</div>
                              <div className="mt-0.5 font-mono text-xs font-bold text-white">
                                {pos.shares.toLocaleString('zh-CN')}股
                              </div>
                              <div className="font-mono text-xs text-slate-400">
                                {isShort
                                  ? '融券实时可还'
                                  : sellable < pos.shares
                                    ? `可卖 ${sellable.toLocaleString('zh-CN')}股 (T+1)`
                                    : '全额可卖'}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-[13px] text-slate-400">成本 / 现价</div>
                              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-200">
                                {pos.avgCost.toFixed(dec)} → {pos.lastPrice.toFixed(dec)}
                              </div>
                              <div className="font-mono text-xs text-slate-400">
                                止损 {sl.toFixed(dec)}
                              </div>
                            </div>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={orderBusy}
                              onClick={() => onToggleOwner(pos.tsCode, isMan ? 'AI' : 'MANUAL')}
                              title={
                                isMan
                                  ? '交由 AI 托管（启用自动止损、移动止盈与换仓）'
                                  : '收回人工保护（AI 将不再自动操作该仓位）'
                              }
                              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-bold transition ${
                                isMan
                                  ? 'bg-indigo-500/24 text-indigo-200 ring-1 ring-indigo-400/45 hover:bg-indigo-500/36'
                                  : 'bg-amber-500/18 text-amber-200 ring-1 ring-amber-400/35 hover:bg-amber-500/30'
                              }`}
                            >
                              {isMan ? <Bot className="h-3.5 w-3.5 shrink-0" /> : <UserCheck className="h-3.5 w-3.5 shrink-0" />}
                              <span>{isMan ? '交AI托管' : '收回人工'}</span>
                            </button>
                            {onAddPosition && (
                              <button
                                type="button"
                                onClick={() => onAddPosition(pos.tsCode, isShort ? 'SHORT' : 'LONG')}
                                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-sky-500/18 px-2.5 text-xs font-bold text-sky-200 ring-1 ring-sky-400/35 hover:bg-sky-500/30"
                              >
                                <span>加仓</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onEditRisk({
                                  symbol: pos.tsCode,
                                  name: pos.name,
                                  sl: pos.stopLossPrice ? String(pos.stopLossPrice) : '',
                                  tp: pos.takeProfitPrice ? String(pos.takeProfitPrice) : '',
                                  trail: pos.trailingCallbackPct ? String(pos.trailingCallbackPct) : '',
                                })
                              }
                              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.15]"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" />
                              <span>止盈损</span>
                            </button>
                            {sellable >= 200 && (
                              <button
                                type="button"
                                disabled={orderBusy}
                                onClick={() => onClosePosition(pos.tsCode, 0.5, pos.positionSide)}
                                className="h-8 cursor-pointer rounded-lg bg-white/[0.08] px-2.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.16]"
                              >
                                平半
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={orderBusy || sellable <= 0}
                              onClick={() =>
                                onArmQuickAction(`close-${pos.tsCode}-${pos.positionSide ?? 'LONG'}-1`, () =>
                                  onClosePosition(pos.tsCode, 1, pos.positionSide)
                                )
                              }
                              className={`h-8 cursor-pointer rounded-lg px-3 text-xs font-bold disabled:opacity-35 ${
                                armedClose
                                  ? 'bg-red-500 text-white'
                                  : 'bg-red-500/20 text-red-200 hover:bg-red-500/35'
                              }`}
                            >
                              {armedClose ? '点确认' : '全平'}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  : gPositions.map((pos, idx) => {
                      const isMan = pos.owner === 'MANUAL';
                      const armedClose = confirmQuickKey === `close-${pos.symbol}-1`;
                      const weightPct =
                        totalEquityRmb > 0 ? (pos.marginUsedRmb / totalEquityRmb) * 100 : null;
                      return (
                        <div
                          key={`${pos.symbol}-${pos.side}`}
                          onClick={() => onSelectSymbol(pos.symbol)}
                          style={{ '--stagger': Math.min(idx, 6) } as React.CSSProperties}
                          className={`v6-stagger-item relative min-w-0 cursor-pointer overflow-hidden rounded-xl border p-3 transition ${
                            activeSymbol === pos.symbol
                              ? 'border-sky-400/60 bg-sky-500/12 shadow-[0_0_20px_-10px_rgba(56,189,248,0.5)]'
                              : 'border-white/[0.08] bg-[#0a0f18]/90 hover:border-white/[0.18]'
                          }`}
                        >
                          {weightPct !== null && (
                            <div className="absolute inset-x-0 top-0 h-[2px] bg-white/[0.04]">
                              <div
                                className={`vfx-bar-fill h-full ${
                                  pos.side === 'LONG'
                                    ? 'bg-gradient-to-r from-sky-400 to-cyan-300'
                                    : 'bg-gradient-to-r from-purple-400 to-fuchsia-400'
                                }`}
                                style={{ width: `${Math.max(4, Math.min(100, weightPct))}%` }}
                              />
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={`shrink-0 rounded px-2 py-0.5 text-xs font-bold ${
                                  pos.side === 'LONG'
                                    ? 'bg-sky-500/20 text-sky-200'
                                    : 'bg-purple-500/20 text-purple-200'
                                }`}
                              >
                                {pos.side === 'LONG' ? '多' : '空'} {pos.leverage}x
                              </span>
                              <strong className="truncate text-sm text-white">{pos.name}</strong>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleOwner(pos.symbol, isMan ? 'AI' : 'MANUAL');
                                }}
                                className="h-7 shrink-0 cursor-pointer rounded-md bg-white/[0.08] px-2 text-xs font-semibold text-amber-200"
                              >
                                {isMan ? '人工' : 'AI'}
                              </button>
                            </div>
                            <div className="shrink-0 text-right font-mono">
                              <span
                                className={`text-base font-black ${
                                  pos.unrealizedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                                }`}
                              >
                                {formatSignedRmb(pos.unrealizedPnlRmb)}
                              </span>
                              <span
                                className={`ml-1.5 text-xs font-bold ${
                                  pos.unrealizedPctOnMargin >= 0 ? 'text-red-300' : 'text-emerald-300'
                                }`}
                              >
                                {pos.unrealizedPctOnMargin >= 0 ? '+' : ''}
                                {pos.unrealizedPctOnMargin.toFixed(1)}%
                              </span>
                            </div>
                          </div>

                          <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg border border-white/[0.06] bg-[#080c13]/85 px-2.5 py-2">
                            <div>
                              <div className="text-[13px] text-slate-400">持仓金额</div>
                              <div className="mt-0.5 font-mono text-xs font-bold text-sky-200">
                                {formatRmb(pos.notionalRmb)}
                              </div>
                              <div className="font-mono text-xs text-slate-400">
                                保证金 {formatRmb(pos.marginUsedRmb)}
                                {weightPct !== null ? ` (${weightPct.toFixed(1)}%)` : ''}
                              </div>
                            </div>
                            <div>
                              <div className="text-[13px] text-slate-400">持仓数量</div>
                              <div className="mt-0.5 font-mono text-xs font-bold text-white">
                                {fmtHoldQty(pos.qty)}
                              </div>
                              <div className="font-mono text-xs text-slate-400">
                                {pos.currency} · {pos.leverage}x
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-[13px] text-slate-400">开仓 / 现价</div>
                              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-200">
                                {formatPrice(pos.avgEntryPrice)} → {formatPrice(pos.lastPrice)}
                              </div>
                              <div className="font-mono text-xs text-slate-400">
                                {pos.liquidationPrice > 0
                                  ? `强平 ${formatPrice(pos.liquidationPrice)}`
                                  : `止损 ${pos.stopLossPrice ? formatPrice(pos.stopLossPrice) : '--'}`}
                              </div>
                            </div>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={orderBusy}
                              onClick={() => onToggleOwner(pos.symbol, isMan ? 'AI' : 'MANUAL')}
                              title={
                                isMan
                                  ? '交由 AI 托管（启用自动止损、移动止盈与换仓）'
                                  : '收回人工保护（AI 将不再自动操作该仓位）'
                              }
                              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-bold transition ${
                                isMan
                                  ? 'bg-indigo-500/24 text-indigo-200 ring-1 ring-indigo-400/45 hover:bg-indigo-500/36'
                                  : 'bg-amber-500/18 text-amber-200 ring-1 ring-amber-400/35 hover:bg-amber-500/30'
                              }`}
                            >
                              {isMan ? <Bot className="h-3.5 w-3.5 shrink-0" /> : <UserCheck className="h-3.5 w-3.5 shrink-0" />}
                              <span>{isMan ? '交AI托管' : '收回人工'}</span>
                            </button>
                            {onAddPosition && (
                              <button
                                type="button"
                                onClick={() => onAddPosition(pos.symbol, pos.side)}
                                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-sky-500/18 px-2.5 text-xs font-bold text-sky-200 ring-1 ring-sky-400/35 hover:bg-sky-500/30"
                              >
                                <span>加仓</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onEditRisk({
                                  symbol: pos.symbol,
                                  name: pos.name,
                                  sl: pos.stopLossPrice ? String(pos.stopLossPrice) : '',
                                  tp: pos.takeProfitPrice ? String(pos.takeProfitPrice) : '',
                                  trail: pos.trailingCallbackPct ? String(pos.trailingCallbackPct) : '',
                                })
                              }
                              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.15]"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" />
                              <span>止盈损</span>
                            </button>
                            <button
                              type="button"
                              disabled={orderBusy}
                              onClick={() => onClosePosition(pos.symbol, 0.5)}
                              className="h-8 cursor-pointer rounded-lg bg-white/[0.08] px-2.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.16]"
                            >
                              平半
                            </button>
                            <button
                              type="button"
                              disabled={orderBusy}
                              onClick={() =>
                                onArmQuickAction(`close-${pos.symbol}-1`, () =>
                                  onClosePosition(pos.symbol, 1)
                                )
                              }
                              className={`h-8 cursor-pointer rounded-lg px-3 text-xs font-bold ${
                                armedClose ? 'bg-red-500 text-white' : 'bg-red-500/20 text-red-200 hover:bg-red-500/35'
                              }`}
                            >
                              {armedClose ? '点确认' : '全平'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
              </div>
            )}
          </>
        )}

        {dockTab === 'orders' && (
          <div className="space-y-2">
            {pendingOrders.length === 0 ? (
              <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-white/[0.08] text-slate-400">
                暂无活动挂单
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                {pendingOrders.map((o) => (
                  <div
                    key={o.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white">
                        {o.name} <span className="font-mono text-xs text-sky-300">{o.orderType}</span>
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-slate-400">
                        {o.side} · 限价 {o.limitPrice ? formatPrice(o.limitPrice) : '--'}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {onEditOrder && (
                        <button
                          type="button"
                          disabled={orderBusy}
                          onClick={() => onEditOrder(o)}
                          className="h-8 cursor-pointer rounded-lg bg-white/[0.08] px-2.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.15]"
                        >
                          改单
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={orderBusy}
                        onClick={() => onCancelOrder(o.id)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-red-500/20 px-3 text-xs font-bold text-red-200 hover:bg-red-500/35"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>撤单</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {dockTab === 'logs' && (
          <div className="grid grid-cols-1 gap-2 font-mono text-xs md:grid-cols-2">
            {logs.length === 0 ? (
              <div className="col-span-full flex h-36 items-center justify-center text-slate-500">
                暂无风控与交易记录
              </div>
            ) : (
              logs.map((lg, idx) => (
                <div
                  key={`${lg.time}-${idx}`}
                  className="flex items-start gap-2 rounded-lg bg-[#05080f] px-3 py-2 text-slate-300"
                >
                  <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <div className="min-w-0 flex-1">
                    <span className="mr-2 text-amber-300">[{lg.time.slice(11, 19) || lg.time}]</span>
                    <span className="font-sans text-slate-200">
                      {lg.title}
                      {lg.detail ? ` · ${lg.detail}` : ''}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
