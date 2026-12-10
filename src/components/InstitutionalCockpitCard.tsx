'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  GitBranch,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type { AllMarketTabId } from '@/lib/global-markets';
import type { PortfolioRiskDiagnostics } from '@/lib/portfolio-optimizer';
import type { StrategyPillarBudget } from '@/lib/pod-bandit-router';
import type { SorExecutionStatsSummary } from '@/lib/smart-order-router';
import type { SingleFactorDecayRow } from '@/lib/quant-ml-trainer';
import type {
  MarketChampionChallengerState,
  PromotionGateDecision,
} from '@/lib/champion-challenger';
import type { FullLedgerReconciliationReport } from '@/lib/ledger-reconciler';
import type { MarketFirewallSummary } from '@/lib/market-data-firewall';

interface AlphaLeakageFunnel {
  grossSignalBps: number;
  feeDragBps: number;
  slippageDragBps: number;
  realizedNetBps: number;
  retentionPct: number | null;
  makerSavedRmb: number;
  vpinDeferredCount: number;
}

interface DiagnosticsPayload {
  ok: boolean;
  market: AllMarketTabId;
  isOwner: boolean;
  portfolioRisk: PortfolioRiskDiagnostics;
  sorStats: SorExecutionStatsSummary;
  pillarBudgets: StrategyPillarBudget[];
  shieldNotes: string[];
  factorDecayTable: SingleFactorDecayRow[];
  fdrSummary?: {
    totalFactors: number;
    significantCount: number;
    retiredCount: number;
  };
  ledgerReconciliation?: FullLedgerReconciliationReport;
  firewallSummary?: MarketFirewallSummary;
  alphaLeakageFunnel?: AlphaLeakageFunnel;
  championChallenger: MarketChampionChallengerState;
  promotionGate: PromotionGateDecision;
  updatedAt: string;
}

export default function InstitutionalCockpitCard({
  activeMarket,
}: {
  activeMarket: AllMarketTabId;
}) {
  const [data, setData] = useState<DiagnosticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/paper/institutional-diagnostics?market=${activeMarket}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const json = (await res.json()) as DiagnosticsPayload;
        if (json.ok) setData(json);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoading(false);
    }
  }, [activeMarket]);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const runAction = async (
    action: 'REGISTER_SHADOW' | 'START_CANARY' | 'PROMOTE' | 'ROLLBACK',
    forceOverride = false
  ) => {
    setBusyAction(action);
    setToast(null);
    try {
      const res = await fetch('/api/paper/institutional-diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: activeMarket, action, forceOverride }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      setToast(json.message ?? json.error ?? (json.ok ? '操作成功' : '操作未通过'));
      await loadDiagnostics();
    } catch {
      setToast('请求失败，请检查服务连接');
    } finally {
      setBusyAction(null);
    }
  };

  const risk = data?.portfolioRisk;
  const sor = data?.sorStats;
  const cc = data?.championChallenger;
  const gate = data?.promotionGate;

  return (
    <div className="min-w-0 max-w-full rounded-xl border border-indigo-400/20 bg-[#0b1019] p-3 text-xs text-slate-200">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-indigo-400" />
          <span className="whitespace-nowrap font-bold text-white">
            机构级风险求解 · SOR 执行落差 · 冠军/挑战者灰度驾驶舱
          </span>
          <span className="shrink-0 whitespace-nowrap rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-200">
            Barra + CVaR + SOR + VPIN + FDR
          </span>
        </div>
        <button
          type="button"
          onClick={() => void loadDiagnostics()}
          disabled={loading}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-white/[0.06] px-2 text-[11px] font-medium text-slate-200 transition hover:bg-white/[0.12] disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 shrink-0 ${loading ? 'animate-spin' : ''}`} />
          <span>刷新诊断</span>
        </button>
      </div>

      {toast && (
        <div className="mb-2.5 rounded-md border border-sky-400/25 bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-200">
          {toast}
        </div>
      )}

      {data && risk && sor && cc ? (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
          {/* Card 1: Portfolio Risk & 3-Pillar Risk Budgeting */}
          <div className="min-w-0 max-w-full rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 xl:col-span-4">
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5">
              <span className="flex items-center gap-1.5 whitespace-nowrap font-bold text-indigo-200">
                <Activity className="h-3.5 w-3.5 shrink-0" />
                <span>组合风险模型 & 三柱预算</span>
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-slate-400">
                事前波 {risk.exAnteVolPct.toFixed(1)}%
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
              <div className="rounded bg-[#0d121d] px-2 py-1.5">
                <div className="font-sans text-[10px] text-slate-400">组合净 Beta</div>
                <div
                  className={`mt-0.5 font-bold ${
                    Math.abs(risk.netBeta) > 0.75 ? 'text-amber-300' : 'text-sky-200'
                  }`}
                >
                  {risk.netBeta >= 0 ? '+' : ''}
                  {risk.netBeta.toFixed(2)}
                </div>
              </div>
              <div className="rounded bg-[#0d121d] px-2 py-1.5">
                <div className="font-sans text-[10px] text-slate-400">95% 日度 CVaR</div>
                <div
                  className={`mt-0.5 font-bold ${
                    risk.cvar95DailyPct >= 3.5 ? 'text-rose-300' : 'text-emerald-300'
                  }`}
                >
                  -{risk.cvar95DailyPct.toFixed(2)}%
                </div>
              </div>
            </div>

            <div className="mt-2 space-y-1">
              {data.pillarBudgets.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded bg-[#0d121d] px-2 py-1 text-[11px]"
                >
                  <span className="truncate text-slate-300">{p.label}</span>
                  <span className="shrink-0 whitespace-nowrap font-mono text-sky-200">
                    {p.actualPct.toFixed(0)}% / 目{p.targetPct}%
                  </span>
                </div>
              ))}
            </div>

            {risk.correlatedClusterWarnings.length > 0 && (
              <div className="mt-2 rounded border border-amber-400/20 bg-amber-500/[0.06] px-2 py-1 text-[10px] text-amber-200">
                聚类告警：{risk.correlatedClusterWarnings[0]}
              </div>
            )}
          </div>

          {/* Card 2: SOR Execution & Implementation Shortfall */}
          <div className="min-w-0 max-w-full rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 xl:col-span-4">
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5">
              <span className="flex items-center gap-1.5 whitespace-nowrap font-bold text-emerald-200">
                <Zap className="h-3.5 w-3.5 shrink-0" />
                <span>SOR 智能执行路由 & 滑点归因</span>
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-slate-400">
                {sor.totalTaggedFills} 笔统计
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[11px]">
              <div className="rounded bg-[#0d121d] px-1.5 py-1.5">
                <div className="font-sans text-[10px] text-slate-400">LIMIT Maker</div>
                <div className="mt-0.5 font-bold text-emerald-300">{sor.makerCount}</div>
              </div>
              <div className="rounded bg-[#0d121d] px-1.5 py-1.5">
                <div className="font-sans text-[10px] text-slate-400">TWAP 拆单</div>
                <div className="mt-0.5 font-bold text-sky-300">{sor.twapCount}</div>
              </div>
              <div className="rounded bg-[#0d121d] px-1.5 py-1.5">
                <div className="font-sans text-[10px] text-slate-400">MARKET 市价</div>
                <div className="mt-0.5 font-bold text-amber-300">{sor.marketCount}</div>
              </div>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[11px]">
              <div className="rounded bg-[#0d121d] px-2 py-1.5">
                <div className="font-sans text-[10px] text-slate-400">平均执行落差 (IS)</div>
                <div className="mt-0.5 font-bold text-white">
                  {sor.avgShortfallBps !== null
                    ? `${sor.avgShortfallBps > 0 ? '+' : ''}${sor.avgShortfallBps.toFixed(1)} bps`
                    : '--'}
                </div>
              </div>
              <div className="rounded bg-[#0d121d] px-2 py-1.5">
                <div className="font-sans text-[10px] text-slate-400">Maker 累计省滑点</div>
                <div className="mt-0.5 font-bold text-emerald-300">
                  ¥{Math.round(sor.totalMakerSavedRmb).toLocaleString('zh-CN')}
                </div>
              </div>
            </div>

            {data.factorDecayTable.length > 0 && (
              <div className="mt-2 rounded bg-[#0d121d] px-2 py-1.5 text-[10px]">
                <div className="mb-1 flex items-center justify-between text-slate-400">
                  <span>单因子 1d/3d/5d IC 衰减监测</span>
                  <span className="font-mono">
                    活跃 {data.factorDecayTable.filter((r) => r.status === 'ACTIVE').length} / 淘汰{' '}
                    {data.factorDecayTable.filter((r) => r.status === 'RETIRED').length}
                  </span>
                </div>
                <div className="space-y-0.5 font-mono">
                  {data.factorDecayTable.slice(0, 3).map((r) => (
                    <div key={r.key} className="flex items-center justify-between gap-2">
                      <span className="truncate font-sans text-slate-200">{r.label}</span>
                      <span className="shrink-0 whitespace-nowrap text-slate-300">
                        {r.ic1d.toFixed(2)} / {r.ic3d.toFixed(2)} / {r.ic5d.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Card 3: Champion vs Challenger Canary Governance */}
          <div className="min-w-0 max-w-full rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 xl:col-span-4">
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5">
              <span className="flex items-center gap-1.5 whitespace-nowrap font-bold text-amber-200">
                <GitBranch className="h-3.5 w-3.5 shrink-0" />
                <span>Champion vs Challenger 灰度赛马</span>
              </span>
              <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                {cc.stage === 'CANARY_15'
                  ? '15% 灰度赛马中'
                  : cc.stage === 'SHADOW'
                    ? '影子验证中'
                    : '100% 现役冠军'}
              </span>
            </div>

            <div className="space-y-1.5 text-[11px]">
              <div className="rounded bg-[#0d121d] px-2 py-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-white">冠军：{cc.champion.label}</span>
                  <span className="shrink-0 whitespace-nowrap font-mono text-sky-300">
                    SR {cc.champion.metrics.sharpeProxy.toFixed(2)}
                  </span>
                </div>
              </div>
              <div className="rounded bg-[#0d121d] px-2 py-1.5">
                {cc.challenger ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-amber-200">
                      挑战者：{cc.challenger.label}
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-emerald-300">
                      SR {cc.challenger.metrics.sharpeProxy.toFixed(2)}
                    </span>
                  </div>
                ) : (
                  <div className="text-slate-400">暂无待赛马挑战者，可注册当前候选参数进入影子/灰度期</div>
                )}
              </div>
            </div>

            {gate && !gate.eligible && cc.challenger && (
              <div className="mt-1.5 text-[10px] text-slate-400">
                自动晋级条件：{gate.reasons[0]}
              </div>
            )}

            {data.isOwner && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runAction('REGISTER_SHADOW')}
                  className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded bg-white/[0.08] px-2 text-[10px] font-semibold text-slate-200 hover:bg-white/[0.15] disabled:opacity-50"
                >
                  <span>注册影子挑战者</span>
                </button>
                {cc.challenger && cc.stage !== 'CANARY_15' && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction('START_CANARY')}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded bg-amber-500/20 px-2 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                  >
                    <span>启动 15% 灰度</span>
                  </button>
                )}
                {cc.challenger && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction('PROMOTE', true)}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded bg-emerald-500/20 px-2 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
                  >
                    <ArrowUpRight className="h-3 w-3 shrink-0" />
                    <span>晋级冠军</span>
                  </button>
                )}
                {cc.previousChampion && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction('ROLLBACK')}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded bg-rose-500/20 px-2 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3 w-3 shrink-0" />
                    <span>秒级回滚</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Stage A~D 100-Score Health Strip: Double-Entry Reconciler + Firewall + Alpha Funnel + Stress 2.5σ */}
          <div className="min-w-0 max-w-full rounded-lg border border-emerald-400/20 bg-[#090d14] p-2.5 xl:col-span-12">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5">
              <span className="flex items-center gap-1.5 whitespace-nowrap font-bold text-emerald-200">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>100 分机构暗层防线：8 市场复式对账 · 行情防火墙 · Alpha 漏斗 · 2.5σ 压力测试</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                {data.firewallSummary && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-bold ${
                      data.firewallSummary.status === 'GREEN'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    防火墙：{data.firewallSummary.quarantinedCount === 0 ? '绿灯 0 隔离' : `隔离 ${data.firewallSummary.quarantinedCount} 标的`}
                  </span>
                )}
                {data.fdrSummary && (
                  <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-bold text-indigo-200">
                    BH-FDR 真因子 {data.fdrSummary.significantCount}/{data.fdrSummary.totalFactors}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
              {/* 8-Market Double-Entry Ledger Reconciler Matrix */}
              <div className="min-w-0 rounded bg-[#0d121d] p-2">
                <div className="mb-1.5 flex items-center justify-between text-[10px]">
                  <span className="font-semibold text-slate-300">8 市场复式记账恒等式</span>
                  <span
                    className={`font-mono font-bold ${
                      data.ledgerReconciliation?.breachCount === 0
                        ? 'text-emerald-300'
                        : 'text-rose-300'
                    }`}
                  >
                    {data.ledgerReconciliation?.breachCount === 0
                      ? '全市场结构平账'
                      : `异常 ${data.ledgerReconciliation?.breachCount} 市场`}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 font-mono text-[10px]">
                  {(data.ledgerReconciliation?.rows ?? []).map((row) => (
                    <div
                      key={row.market}
                      title={row.diagnostics.join('；') || '复式对账平账'}
                      className={`flex items-center justify-between rounded px-1.5 py-1 ${
                        row.status === 'BALANCED'
                          ? 'bg-emerald-500/10 text-emerald-300'
                          : row.status === 'MINOR_DRIFT'
                            ? 'bg-amber-500/15 text-amber-200'
                            : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      <span className="font-bold">{row.market}</span>
                      <span>
                        {row.status === 'BALANCED'
                          ? '平'
                          : row.status === 'MINOR_DRIFT'
                            ? '漂'
                            : '警'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Alpha Leakage Funnel */}
              <div className="min-w-0 rounded bg-[#0d121d] p-2">
                <div className="mb-1.5 flex items-center justify-between text-[10px]">
                  <span className="font-semibold text-slate-300">Alpha 实盘转化漏斗 (bps)</span>
                  <span className="font-mono text-sky-300">
                    VPIN 避险 {data.alphaLeakageFunnel?.vpinDeferredCount ?? 0} 次
                  </span>
                </div>
                {data.alphaLeakageFunnel ? (
                  <div className="grid grid-cols-4 gap-1 font-mono text-[10px]">
                    <div className="rounded bg-white/[0.04] px-1.5 py-1">
                      <div className="font-sans text-[9px] text-slate-400">理论信号</div>
                      <div className="font-bold text-slate-200">
                        {data.alphaLeakageFunnel.grossSignalBps >= 0 ? '+' : ''}
                        {data.alphaLeakageFunnel.grossSignalBps.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded bg-white/[0.04] px-1.5 py-1">
                      <div className="font-sans text-[9px] text-slate-400">费率磨损</div>
                      <div className="font-bold text-amber-300">
                        -{data.alphaLeakageFunnel.feeDragBps.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded bg-white/[0.04] px-1.5 py-1">
                      <div className="font-sans text-[9px] text-slate-400">执行滑点</div>
                      <div
                        className={`font-bold ${
                          data.alphaLeakageFunnel.slippageDragBps <= 0
                            ? 'text-emerald-300'
                            : 'text-rose-300'
                        }`}
                      >
                        {data.alphaLeakageFunnel.slippageDragBps > 0 ? '-' : '+'}
                        {Math.abs(data.alphaLeakageFunnel.slippageDragBps).toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded bg-white/[0.04] px-1.5 py-1">
                      <div className="font-sans text-[9px] text-slate-400">实盘净收</div>
                      <div
                        className={`font-bold ${
                          data.alphaLeakageFunnel.realizedNetBps >= 0
                            ? 'text-emerald-300'
                            : 'text-rose-300'
                        }`}
                      >
                        {data.alphaLeakageFunnel.realizedNetBps >= 0 ? '+' : ''}
                        {data.alphaLeakageFunnel.realizedNetBps.toFixed(1)}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-[10px] text-slate-500">暂无成交归因数据</div>
                )}
              </div>

              {/* Black-Swan 2.5-Sigma Stress & Tail Hedge */}
              <div className="min-w-0 rounded bg-[#0d121d] p-2">
                <div className="mb-1.5 flex items-center justify-between text-[10px]">
                  <span className="font-semibold text-slate-300">压力情景 (相关性 0.90 · -2.5σ)</span>
                  <span
                    className={`font-mono font-bold ${
                      risk.stressTest?.breached ? 'text-rose-300' : 'text-emerald-300'
                    }`}
                  >
                    -{risk.stressTest?.blackSwan25SigmaLossPct.toFixed(2) ?? '0.00'}%
                  </span>
                </div>
                <div className="text-[10px] leading-relaxed text-slate-400">
                  {risk.stressTest?.summary ?? '压力情景正常'}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="py-4 text-center text-slate-400">
          {loading ? '正在加载机构级风控与 SOR 执行诊断...' : '暂无诊断数据'}
        </div>
      )}
    </div>
  );
}
