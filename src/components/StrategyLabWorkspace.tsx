'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Cpu,
  FlaskConical,
  Layers,
  Network,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { ParamSweepPayload } from '@/app/api/paper/param-sweep/route';
import type { ASharePoolStockItem } from '@/lib/eastmoney-etf';
import type { BacktestHorizonDays, BacktestResult } from '@/lib/backtest-engine';
import {
  evaluateCrossSectionalAlpha,
  type InstitutionalAlphaReport,
} from '@/lib/quant-alpha-engine';
import { ALL_MARKET_TABS, GLOBAL_MARKET_META, type AllMarketTabId } from '@/lib/global-markets';
import type { GlobalMarketFeedBundle, GlobalPaperStoreSummary } from '@/lib/global-paper-types';
import {
  createDefaultRiskControls,
  createDefaultStrategySleeves,
  type PaperAccountSummary,
  type PortfolioRiskControls,
  type StrategySleeveConfig,
  type StrategySleeveId,
} from '@/lib/paper-types';
import type { EvolvedMarketStrategyProfile } from '@/lib/strategy-evolution';
import type { StrategyPlaybookSpec } from '@/lib/strategy-playbook';
import { QuantEquityChartCanvas, QuantUnderwaterChartCanvas } from './QuantChartCanvas';
import QuantLearningJournalCard from './QuantLearningJournalCard';

interface StrategyLabWorkspaceProps {
  activeMarket: AllMarketTabId;
  onMarketChange: (m: AllMarketTabId) => void;
  summaryA: PaperAccountSummary | null;
  globalSummaries: GlobalPaperStoreSummary | null;
  globalFeeds?: GlobalMarketFeedBundle | null;
  onRefreshA: () => Promise<boolean | void>;
  onRefreshGlobal: (force?: boolean) => Promise<boolean | void>;
}

const SLEEVE_KEYS: StrategySleeveId[] = [
  'trend_cta',
  'breakout_momentum',
  'mean_reversion',
  'stealth_event',
];

export default function StrategyLabWorkspace({
  activeMarket,
  onMarketChange,
  summaryA,
  globalSummaries,
  globalFeeds = null,
  onRefreshA,
  onRefreshGlobal,
}: StrategyLabWorkspaceProps) {
  const isA = activeMarket === 'A';
  const activeAccount = isA ? summaryA : globalSummaries?.[activeMarket] ?? null;

  // Live A-share quant pool for real 12-factor cross-sectional diagnostics (zero synthetic fallback)
  const [aPoolStocks, setAPoolStocks] = useState<ASharePoolStockItem[]>([]);
  useEffect(() => {
    if (!isA) return;
    let cancelled = false;
    fetch('/api/market/quant-pool')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json && Array.isArray(json.stocks)) {
          setAPoolStocks(json.stocks as ASharePoolStockItem[]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isA]);

  // High-Flyer Style Real Cross-Sectional 12-Factor Attribution (A-Share + 6 Global Markets, 100% live data)
  const crossSectionalAlpha = useMemo(() => {
    const assets: {
      symbol: string;
      name: string;
      price: number;
      changePct: number;
      alphaReport?: InstitutionalAlphaReport;
    }[] =
      activeMarket === 'A'
        ? (() => {
            const valid = aPoolStocks.filter((s) => s.price > 0);
            if (valid.length < 3) return [];
            const alphaMap = evaluateCrossSectionalAlpha({
              items: valid.map((s) => {
                const prevPx = s.price / (1 + (s.changePct || 0) / 100);
                return {
                  symbol: s.tsCode,
                  closes: [prevPx > 0 ? prevPx : s.price, s.price],
                  changePct: s.changePct,
                  flowSignal: s.mainNetYi,
                  sector: s.sector,
                  peTtm: s.peTtm ?? null,
                  pb: s.pb ?? null,
                  roePct: s.roePct ?? null,
                  feeBps: 12,
                  carryBps: 0,
                };
              }),
            });
            return valid
              .map((s) => ({
                symbol: s.tsCode,
                name: s.name,
                price: s.price,
                changePct: s.changePct,
                alphaReport: alphaMap.get(s.tsCode),
              }))
              .filter((x) => Boolean(x.alphaReport));
          })()
        : (globalFeeds?.assets[activeMarket] ?? []).filter((a) => Boolean(a.alphaReport));
    if (assets.length === 0) {
      return null;
    }

    const factorBuckets = new Map<
      string,
      { label: string; sumZ: number; posCount: number; count: number }
    >();

    let passTcaCount = 0;
    let sumNetAlpha = 0;
    let sumRp = 0;

    for (const a of assets) {
      const rep = a.alphaReport;
      if (!rep) continue;
      if (rep.passesTCA) passTcaCount += 1;
      sumNetAlpha += rep.netAlphaBps;
      sumRp += rep.riskParityScale;
      for (const f of rep.factors) {
        const cur = factorBuckets.get(f.key) ?? {
          label: f.label,
          sumZ: 0,
          posCount: 0,
          count: 0,
        };
        cur.sumZ += f.zScore;
        if (f.zScore > 0) cur.posCount += 1;
        cur.count += 1;
        factorBuckets.set(f.key, cur);
      }
    }

    const factorRows = Array.from(factorBuckets.entries())
      .map(([key, b]) => ({
        key,
        label: b.label,
        meanZ: b.count > 0 ? b.sumZ / b.count : 0,
        posPct: b.count > 0 ? Math.round((b.posCount / b.count) * 100) : 0,
        sampleCount: b.count,
      }))
      .sort((a, b) => Math.abs(b.meanZ) - Math.abs(a.meanZ));

    const sortedByZ = [...assets].sort(
      (a, b) => (b.alphaReport?.compositeZ ?? 0) - (a.alphaReport?.compositeZ ?? 0)
    );
    const topLongs = sortedByZ.slice(0, 4);
    const topShorts = sortedByZ.slice(-4).reverse();

    return {
      totalAssets: assets.length,
      passTcaCount,
      passTcaPct: Math.round((passTcaCount / assets.length) * 100),
      avgNetAlphaBps: Math.round(sumNetAlpha / assets.length),
      avgRpScale: sumRp / assets.length,
      factorRows,
      topLongs,
      topShorts,
    };
  }, [activeMarket, globalFeeds, aPoolStocks]);

  const [sleevesDraft, setSleevesDraft] = useState<Record<StrategySleeveId, StrategySleeveConfig>>(
    () => createDefaultStrategySleeves()
  );
  const [riskDraft, setRiskDraft] = useState<PortfolioRiskControls>(() =>
    createDefaultRiskControls(isA ? 35 : 45)
  );
  const [savingCfg, setSavingCfg] = useState(false);
  const [cfgNotice, setCfgNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const s = activeAccount?.strategySleeves ?? createDefaultStrategySleeves();
      setSleevesDraft({
        trend_cta: { ...s.trend_cta },
        breakout_momentum: { ...s.breakout_momentum },
        mean_reversion: { ...s.mean_reversion },
        stealth_event: { ...s.stealth_event },
        manual: { ...s.manual },
      });
      const r = activeAccount?.riskControls ?? createDefaultRiskControls(isA ? 35 : 45);
      setRiskDraft({ ...r });
    });
    return () => cancelAnimationFrame(raf);
  }, [activeAccount, isA]);

  const handleSaveConfig = async (applyToAllGlobal = false) => {
    setSavingCfg(true);
    setCfgNotice(null);
    try {
      if (isA && !applyToAllGlobal) {
        const res = await fetch('/api/paper/trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'UPDATE_STRATEGY_CONFIG',
            strategySleeves: sleevesDraft,
            riskControls: riskDraft,
          }),
        });
        if (!res.ok) throw new Error('保存 A 股策略配置失败');
        await onRefreshA();
      } else {
        const res = await fetch('/api/paper/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'UPDATE_STRATEGY_CONFIG',
            market: applyToAllGlobal ? 'ALL' : activeMarket,
            strategySleeves: sleevesDraft,
            riskControls: riskDraft,
          }),
        });
        if (!res.ok) throw new Error('保存海外策略配置失败');
        await onRefreshGlobal(false);
      }
      setCfgNotice({
        ok: true,
        text: applyToAllGlobal
          ? '已同步策略权重与熔断参数至全部 6 大海外市场'
          : `已更新 ${isA ? 'A股' : GLOBAL_MARKET_META[activeMarket].shortLabel} 策略矩阵与风控参数`,
      });
    } catch (err) {
      setCfgNotice({ ok: false, text: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setSavingCfg(false);
    }
  };

  // Backtest State
  const [horizon, setHorizon] = useState<BacktestHorizonDays>(180);
  const [btLoading, setBtLoading] = useState(false);
  const [btResult, setBtResult] = useState<BacktestResult | null>(null);
  const [btError, setBtError] = useState<string | null>(null);

  const runBacktest = useCallback(async (mkt: AllMarketTabId, days: BacktestHorizonDays) => {
    setBtLoading(true);
    setBtError(null);
    try {
      const res = await fetch('/api/paper/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: mkt, horizonDays: days }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || '回测执行失败');
      setBtResult(json.result as BacktestResult);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : '回测请求异常');
    } finally {
      setBtLoading(false);
    }
  }, []);

  // Evolution State
  const [evoProfiles, setEvoProfiles] = useState<Record<AllMarketTabId, EvolvedMarketStrategyProfile> | null>(null);
  const [playbook, setPlaybook] = useState<StrategyPlaybookSpec | null>(null);
  const [evoBusy, setEvoBusy] = useState(false);
  const [evoNote, setEvoNote] = useState<string | null>(null);

  const loadEvolution = useCallback(async () => {
    try {
      const res = await fetch('/api/paper/evolution', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json?.ok) {
        setEvoProfiles(json.profiles);
        setPlaybook(json.playbook);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  // Portfolio Correlation Matrix State
  const [corrData, setCorrData] = useState<{
    holdingCount: number;
    symbols: string[];
    names: string[];
    matrix: number[][];
    avgPairwiseCorr: number;
    diversificationRatio: number;
  } | null>(null);
  const [corrLoading, setCorrLoading] = useState(false);

  // VectorBT-style 2D Parameter Plateau Sweep State
  const [sweepData, setSweepData] = useState<ParamSweepPayload | null>(null);
  const [sweepLoading, setSweepLoading] = useState(false);
  const [sweepError, setSweepError] = useState<string | null>(null);

  const runParamSweep = useCallback(async (mkt: AllMarketTabId) => {
    setSweepLoading(true);
    setSweepError(null);
    try {
      const res = await fetch('/api/paper/param-sweep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: mkt }),
      });
      const json = (await res.json()) as ParamSweepPayload & { error?: string };
      if (!res.ok || !json?.ok) throw new Error(json?.error || '参数矩阵扫描失败');
      setSweepData(json);
    } catch (err) {
      setSweepError(err instanceof Error ? err.message : '参数扫描异常');
    } finally {
      setSweepLoading(false);
    }
  }, []);

  const loadCorrelation = useCallback(async (mkt: AllMarketTabId) => {
    setCorrLoading(true);
    try {
      const res = await fetch(`/api/paper/correlation?market=${encodeURIComponent(mkt)}`, { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json?.ok) {
        setCorrData({
          holdingCount: Number(json.holdingCount ?? 0),
          symbols: Array.isArray(json.symbols) ? json.symbols : [],
          names: Array.isArray(json.names) ? json.names : [],
          matrix: Array.isArray(json.matrix) ? json.matrix : [],
          avgPairwiseCorr: Number(json.avgPairwiseCorr ?? 0),
          diversificationRatio: Number(json.diversificationRatio ?? 1),
        });
      }
    } catch {
      // ignore transient error
    } finally {
      setCorrLoading(false);
    }
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void loadEvolution();
      void loadCorrelation(activeMarket);
    });
    return () => cancelAnimationFrame(raf);
  }, [loadEvolution, loadCorrelation, activeMarket]);

  const handleShadowPromote = async () => {
    setEvoBusy(true);
    setEvoNote(null);
    try {
      const res = await fetch('/api/paper/evolution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SHADOW_PROMOTE', market: activeMarket }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || '影子比武检验失败');
      setEvoNote(json.shadowResult?.verdictNote || '已完成 90 日影子回测检验');
      await loadEvolution();
    } catch (err) {
      setEvoNote(err instanceof Error ? err.message : '检验异常');
    } finally {
      setEvoBusy(false);
    }
  };

  const handleRollback = async () => {
    setEvoBusy(true);
    setEvoNote(null);
    try {
      const res = await fetch('/api/paper/evolution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ROLLBACK', market: activeMarket }),
      });
      if (!res.ok) throw new Error('回滚基准参数失败');
      setEvoNote(`已将 ${activeMarket} 市场因子权重回滚至出厂基准`);
      await loadEvolution();
    } catch (err) {
      setEvoNote(err instanceof Error ? err.message : '回滚异常');
    } finally {
      setEvoBusy(false);
    }
  };

  const activeEvo = evoProfiles?.[activeMarket] ?? null;
  const activeMult = playbook?.marketMultipliers?.[activeMarket];
  const candMult = playbook?.candidateMultipliers?.[activeMarket];
  const scorecard = playbook?.factorScorecards?.[activeMarket];

  return (
    <section className="vfx-panel-enter space-y-3 text-[13px] tabular-nums">
      {/* Header + 7 Market Tabs */}
      <div className="hud-frame flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-bold text-white">多策略矩阵 · 风险引擎 · 历史回测实验室</h2>
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg border border-white/[0.08] bg-[#090d14] p-0.5 text-xs">
          {ALL_MARKET_TABS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onMarketChange(m)}
              className={`rounded-md px-2.5 py-1 font-semibold transition ${
                activeMarket === m
                  ? 'bg-sky-500/25 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {m === 'A' ? 'A股 现货' : GLOBAL_MARKET_META[m].shortLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Top Row: 4-Sleeve Allocation Matrix (7 cols) + Portfolio Risk Guardrails (5 cols) */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div className="hud-frame space-y-2.5 rounded-xl border p-3.5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
            <div>
              <h3 className="text-xs font-bold text-white">4 大量化策略簇仓位与开关矩阵</h3>
              <p className="text-[11px] text-slate-400">
                可独立启停子策略或调整信号配权，AI 自动巡检时将按策略权重与波动率目标定仓
              </p>
            </div>
            <div className="flex gap-1.5">
              {!isA && (
                <button
                  type="button"
                  disabled={savingCfg}
                  onClick={() => handleSaveConfig(true)}
                  className="rounded-lg border border-white/[0.12] bg-[#131924] px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-sky-400/50"
                >
                  同步到全部海外池
                </button>
              )}
              <button
                type="button"
                disabled={savingCfg}
                onClick={() => handleSaveConfig(false)}
                className="rounded-lg bg-sky-600 px-3 py-1 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {savingCfg ? '保存中...' : '应用策略配置'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {SLEEVE_KEYS.map((key) => {
              const s = sleevesDraft[key];
              return (
                <div
                  key={key}
                  className={`rounded-xl border p-3 transition ${
                    s.enabled
                      ? 'border-sky-400/30 bg-[#0d131f]'
                      : 'border-white/[0.06] bg-[#0a0e16] opacity-70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">{s.label}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSleevesDraft((prev) => ({
                          ...prev,
                          [key]: { ...prev[key], enabled: !prev[key].enabled },
                        }))
                      }
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        s.enabled
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {s.enabled ? '运行中' : '已停用'}
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-slate-400">{s.desc}</p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <span className="text-[11px] text-slate-400">配权</span>
                    <input
                      type="range"
                      min={5}
                      max={60}
                      step={5}
                      value={s.weightPct}
                      onChange={(e) =>
                        setSleevesDraft((prev) => ({
                          ...prev,
                          [key]: { ...prev[key], weightPct: Number(e.target.value) },
                        }))
                      }
                      className="flex-1 accent-sky-400"
                    />
                    <span className="w-9 text-right font-mono text-xs font-bold text-sky-300">
                      {s.weightPct}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {cfgNotice && (
            <div
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ${
                cfgNotice.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-red-500/35 bg-red-500/10 text-red-200'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{cfgNotice.text}</span>
            </div>
          )}
        </div>

        {/* Portfolio Risk Guardrails & Kill-Switch */}
        <div className="hud-frame flex flex-col justify-between space-y-2.5 rounded-xl border p-3.5 xl:col-span-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-amber-300" />
                <h3 className="text-xs font-bold text-white">组合风控护栏与 Kill-Switch 熔断</h3>
              </div>
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                  riskDraft.killSwitchActive
                    ? 'bg-red-500/20 text-red-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {riskDraft.killSwitchActive ? '熔断锁定' : '风控正常'}
              </span>
            </div>

            <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#090d14] p-3 text-xs">
              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-slate-300">净值峰值最大回撤熔断线</span>
                  <span className="font-mono font-bold text-amber-300">
                    -{riskDraft.maxDrawdownKillPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={35}
                  step={1}
                  value={riskDraft.maxDrawdownKillPct}
                  onChange={(e) =>
                    setRiskDraft((prev) => ({
                      ...prev,
                      maxDrawdownKillPct: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-amber-400"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-slate-300">组合年化目标波动率 (Vol-Target)</span>
                  <span className="font-mono font-bold text-sky-300">
                    {riskDraft.volTargetPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={40}
                  step={1}
                  value={riskDraft.volTargetPct}
                  onChange={(e) =>
                    setRiskDraft((prev) => ({
                      ...prev,
                      volTargetPct: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-sky-400"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-slate-300">单标的最大仓位硬顶</span>
                  <span className="font-mono font-bold text-slate-100">
                    {riskDraft.maxSingleWeightPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={55}
                  step={5}
                  value={riskDraft.maxSingleWeightPct}
                  onChange={(e) =>
                    setRiskDraft((prev) => ({
                      ...prev,
                      maxSingleWeightPct: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-slate-300"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-slate-300">日内最大亏损熔断线 (Daily Loss)</span>
                  <span className="font-mono font-bold text-rose-300">
                    -{riskDraft.dailyLossLimitPct ?? 8}%
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={20}
                  step={0.5}
                  value={riskDraft.dailyLossLimitPct ?? 8}
                  onChange={(e) =>
                    setRiskDraft((prev) => ({
                      ...prev,
                      dailyLossLimitPct: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-rose-400"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-slate-300">单笔委托名义上限 (Notional Cap)</span>
                  <span className="font-mono font-bold text-indigo-300">
                    ¥{Math.round((riskDraft.maxSingleOrderNotionalRmb ?? 1_500_000) / 10_000)}万
                  </span>
                </div>
                <input
                  type="range"
                  min={200_000}
                  max={5_000_000}
                  step={100_000}
                  value={riskDraft.maxSingleOrderNotionalRmb ?? 1_500_000}
                  onChange={(e) =>
                    setRiskDraft((prev) => ({
                      ...prev,
                      maxSingleOrderNotionalRmb: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-indigo-400"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b0f17] p-2.5">
            <div className="text-[11px] text-slate-300">
              {riskDraft.killSwitchActive
                ? riskDraft.killSwitchReason ?? '已触发组合回撤熔断，AI 已停止新开仓'
                : '当账户自高点回撤触及阈值时自动冻结 AI 开新仓'}
            </div>
            <button
              type="button"
              onClick={() =>
                setRiskDraft((prev) => ({
                  ...prev,
                  killSwitchActive: !prev.killSwitchActive,
                  killSwitchReason: !prev.killSwitchActive ? '交易员手动触发紧急熔断' : null,
                }))
              }
              className={`shrink-0 rounded-lg border px-2.5 py-1 text-xs font-bold ${
                riskDraft.killSwitchActive
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-red-400/40 bg-red-500/15 text-red-200'
              }`}
            >
              {riskDraft.killSwitchActive ? '解除熔断' : '手动熔断'}
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Row: Historical Backtest Engine (7 cols) + Self-Evolution Factor IC (5 cols) */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div className="hud-frame space-y-2.5 rounded-xl border p-3.5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-sky-400" />
              <h3 className="text-xs font-bold text-white">无未来函数历史回测引擎</h3>
            </div>
            <div className="flex items-center gap-1.5">
              {([90, 180, 250] as BacktestHorizonDays[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setHorizon(d)}
                  className={`rounded-md border px-2 py-0.5 font-mono text-xs ${
                    horizon === d
                      ? 'border-sky-400/60 bg-sky-500/20 text-white'
                      : 'border-white/[0.08] bg-[#090d14] text-slate-400'
                  }`}
                >
                  {d}D
                </button>
              ))}
              <button
                type="button"
                disabled={btLoading}
                onClick={() => runBacktest(activeMarket, horizon)}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {btLoading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                <span>{btLoading ? '回测中...' : '运行真实历史回测'}</span>
              </button>
            </div>
          </div>

          {btError && (
            <div className="rounded-lg border border-red-500/35 bg-red-500/10 p-2 text-xs text-red-200">
              {btError}
            </div>
          )}

          {btResult ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2">
                  <div className="text-[11px] text-slate-400">策略总收益 / Alpha</div>
                  <div className={`font-mono text-sm font-bold ${btResult.totalReturnPct >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                    {btResult.totalReturnPct >= 0 ? '+' : ''}
                    {btResult.totalReturnPct.toFixed(2)}%{' '}
                    <span className="text-[11px] text-sky-300">
                      (α {btResult.alphaPct >= 0 ? '+' : ''}{btResult.alphaPct.toFixed(1)}%)
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2">
                  <div className="text-[11px] text-slate-400">夏普 / 索提诺 / 卡玛</div>
                  <div className="font-mono text-sm font-bold text-white">
                    {btResult.sharpeRatio.toFixed(2)} / {btResult.sortinoRatio.toFixed(2)} / {btResult.calmarRatio.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2">
                  <div className="text-[11px] text-slate-400">最大回撤 / 空仓天数</div>
                  <div className="font-mono text-sm font-bold text-amber-300">
                    -{btResult.maxDrawdownPct.toFixed(2)}%{' '}
                    <span className="text-[11px] text-slate-400">({btResult.emptyCashDaysPct.toFixed(0)}%空仓)</span>
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2">
                  <div className="text-[11px] text-slate-400">胜率 / 盈亏因子</div>
                  <div className="font-mono text-sm font-bold text-white">
                    {btResult.winRatePct !== null ? `${btResult.winRatePct}%` : '--'} · PF{' '}
                    {btResult.profitFactor !== null ? btResult.profitFactor.toFixed(2) : '--'}
                  </div>
                </div>
              </div>

              {btResult.walkForward && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#0b1019] px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-200">Walk-Forward 样本内外切分</span>
                    <span className="font-mono text-[11px] text-slate-400">切分日 {btResult.walkForward.splitDate}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                    <span className="text-slate-300">
                      IS样本内:{' '}
                      <strong className={btResult.walkForward.inSampleReturnPct >= 0 ? 'text-red-300' : 'text-emerald-300'}>
                        {btResult.walkForward.inSampleReturnPct >= 0 ? '+' : ''}{btResult.walkForward.inSampleReturnPct.toFixed(2)}%
                      </strong>{' '}
                      (SR {btResult.walkForward.inSampleSharpe.toFixed(2)})
                    </span>
                    <span className="text-slate-300">
                      OOS样本外:{' '}
                      <strong className={btResult.walkForward.outOfSampleReturnPct >= 0 ? 'text-red-300' : 'text-emerald-300'}>
                        {btResult.walkForward.outOfSampleReturnPct >= 0 ? '+' : ''}{btResult.walkForward.outOfSampleReturnPct.toFixed(2)}%
                      </strong>{' '}
                      (SR {btResult.walkForward.outOfSampleSharpe.toFixed(2)})
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-sans font-semibold ${
                        btResult.walkForward.oosPass
                          ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                          : 'border-amber-400/35 bg-amber-500/15 text-amber-200'
                      }`}
                    >
                      {btResult.walkForward.oosPass ? <CheckCircle2 className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
                      <span>{btResult.walkForward.oosPass ? 'OOS 样本外鲁棒通过' : 'OOS 衰减警惕'}</span>
                    </span>
                    {btResult.executionGuards && (
                      <span className="rounded border border-white/[0.1] bg-[#090d14] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                        涨跌停拦 {btResult.executionGuards.limitBlockedCount} · 行业上限拦 {btResult.executionGuards.sectorCapBlockedCount}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {btResult.skepticAudit && (
                <div className="rounded-lg border border-white/[0.08] bg-[#0a0f18] p-2.5 text-xs">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-100">回测质疑体检 (Backtest Skeptic)</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${
                          btResult.skepticAudit.verdict === 'PASS'
                            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                            : btResult.skepticAudit.verdict === 'FIX'
                              ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                              : 'border-red-400/45 bg-red-500/15 text-red-200'
                        }`}
                      >
                        {btResult.skepticAudit.verdict === 'PASS' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" />
                        )}
                        <span>
                          {btResult.skepticAudit.verdict} · {btResult.skepticAudit.score}/100
                        </span>
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      {btResult.skepticAudit.summary}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2 xl:grid-cols-3">
                    {btResult.skepticAudit.checks.map((chk) => (
                      <div
                        key={chk.id}
                        className="rounded border border-white/[0.06] bg-[#080c13] px-2 py-1.5"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-semibold text-slate-200">{chk.label}</span>
                          <span
                            className={`font-mono text-[10px] font-bold ${
                              chk.status === 'PASS'
                                ? 'text-emerald-300'
                                : chk.status === 'FIX'
                                  ? 'text-amber-300'
                                  : 'text-red-300'
                            }`}
                          >
                            {chk.status}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px] leading-relaxed text-slate-400">
                          {chk.detail}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <QuantEquityChartCanvas
                points={btResult.curve.map((c) => ({
                  date: c.date,
                  equity: c.strategyEquity,
                  benchmark: c.benchmarkEquity,
                }))}
                height={200}
                primaryLabel={`${btResult.marketLabel}策略净值`}
                benchmarkLabel={btResult.benchmarkLabel}
              />

              <QuantUnderwaterChartCanvas
                points={btResult.curve.map((c) => ({
                  date: c.date,
                  equity: c.strategyEquity,
                }))}
                height={96}
              />
            </div>
          ) : (
            <div className="flex h-[270px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.1] bg-[#090d14] text-xs text-slate-400">
              <Activity className="h-5 w-5 text-slate-500" />
              <span>点击右上角「运行真实历史回测」，在真实日 K 上检验策略夏普、回撤与 Alpha</span>
            </div>
          )}
        </div>

        {/* Self-Evolution Factor IC & Shadow Promotion */}
        <div className="hud-frame flex flex-col justify-between space-y-2.5 rounded-xl border p-3.5 xl:col-span-5">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
              <div className="flex items-center gap-1.5">
                <Cpu className="h-4 w-4 text-emerald-400" />
                <h3 className="text-xs font-bold text-white">因子 IC 归因与影子回测晋级</h3>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={evoBusy}
                  onClick={handleShadowPromote}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>90日影子晋级</span>
                </button>
                <button
                  type="button"
                  disabled={evoBusy}
                  onClick={handleRollback}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#131924] px-2 py-1 text-xs text-slate-300 hover:text-white disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>回滚基线</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              {(
                [
                  { label: '趋势因子', prod: activeMult?.trendScale ?? 1, cand: candMult?.trendScale, stat: scorecard?.trend },
                  { label: '动量因子', prod: activeMult?.momentumScale ?? 1, cand: candMult?.momentumScale, stat: scorecard?.momentum },
                  { label: '资金/波动', prod: activeMult?.flowOrVolScale ?? 1, cand: candMult?.flowOrVolScale, stat: scorecard?.flowOrVol },
                  { label: '宏观/新闻', prod: activeMult?.macroOrNewsScale ?? 1, cand: candMult?.macroOrNewsScale, stat: scorecard?.macroOrNews },
                ] as const
              ).map((f) => (
                <div key={f.label} className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200">{f.label}</span>
                    <span className="font-mono font-bold text-sky-300">{f.prod.toFixed(2)}x</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-slate-400">
                    <span>候选 {f.cand ? `${f.cand.toFixed(2)}x` : '同生产'}</span>
                    <span className={(f.stat?.icScore ?? 0) >= 0 ? 'text-red-300' : 'text-emerald-300'}>
                      IC {f.stat?.samples ? f.stat.icScore.toFixed(2) : '--'}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {activeEvo && (
              <div className="space-y-1 rounded-xl border border-white/[0.07] bg-[#090d14] p-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                  <span className="text-slate-300">
                    实盘门槛修正 <strong className="text-white">+{activeEvo.minScoreDelta}分</strong> · 杠杆{' '}
                    <strong className="text-sky-300">{activeEvo.leverageScale}x</strong>
                  </span>
                  <span className="text-slate-400">
                    ATR硬顶 {activeEvo.atrHardCapPct}% · 最短持仓 {activeEvo.minHoldMinutes}m
                  </span>
                </div>
                {Object.keys(activeEvo.blockedSymbols).length > 0 && (
                  <div className="flex items-center gap-1 text-[11px] text-amber-300">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    <span>冷却黑名单：{Object.keys(activeEvo.blockedSymbols).join(', ')}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {evoNote && (
            <div className="rounded-lg border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
              {evoNote}
            </div>
          )}
        </div>
      </div>

      {/* Portfolio Correlation Heatmap & Diversification Guard */}
      <div className="hud-frame space-y-2.5 rounded-xl border p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
          <div className="flex items-center gap-2">
            <Network className="h-4 w-4 text-sky-400" />
            <h3 className="text-xs font-bold text-white">
              持仓收益率相关性矩阵与风险分散护栏 ({isA ? 'A股' : GLOBAL_MARKET_META[activeMarket].shortLabel})
            </h3>
            <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-slate-300">
              同源拦截阈值 ρ ≤ {isA ? '0.78' : '0.72'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-mono text-slate-300">
              平均相关系数:{' '}
              <strong
                className={
                  (corrData?.avgPairwiseCorr ?? 0) > 0.6
                    ? 'text-amber-300'
                    : 'text-emerald-300'
                }
              >
                {corrData ? corrData.avgPairwiseCorr.toFixed(2) : '--'}
              </strong>
            </span>
            <span className="font-mono text-slate-300">
              分散度比率:{' '}
              <strong className="text-sky-300">
                {corrData ? `${corrData.diversificationRatio.toFixed(2)}x` : '--'}
              </strong>
            </span>
            <button
              type="button"
              disabled={corrLoading}
              onClick={() => void loadCorrelation(activeMarket)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/[0.1] bg-[#0b1019] px-2.5 py-1 text-xs text-slate-200 hover:border-sky-400/40 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${corrLoading ? 'animate-spin' : ''}`} />
              <span>刷新矩阵</span>
            </button>
          </div>
        </div>

        {corrData && corrData.holdingCount >= 2 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr>
                  <th className="p-1.5 text-left text-[11px] font-medium text-slate-400">持仓标的</th>
                  {corrData.symbols.map((sym, idx) => (
                    <th key={sym} className="p-1.5 text-center text-[11px] font-semibold text-slate-300" title={corrData.names[idx] ?? sym}>
                      {sym.replace(/\.(SH|SZ|BJ|KS|KQ|TW|T)$/, '').slice(0, 8)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {corrData.symbols.map((rowSym, r) => (
                  <tr key={rowSym} className="border-t border-white/[0.05]">
                    <td className="whitespace-nowrap p-1.5 font-sans text-xs font-medium text-slate-200">
                      {corrData.names[r] ?? rowSym}
                      <span className="ml-1.5 font-mono text-[10px] text-slate-400">{rowSym}</span>
                    </td>
                    {corrData.symbols.map((colSym, c) => {
                      const val = corrData.matrix[r]?.[c] ?? 0;
                      const isDiag = r === c;
                      const cellCls = isDiag
                        ? 'bg-slate-800/70 text-slate-400'
                        : Math.abs(val) >= 0.72
                          ? 'bg-red-500/25 text-red-200 font-bold'
                          : Math.abs(val) >= 0.45
                            ? 'bg-amber-500/20 text-amber-200'
                            : val <= -0.15
                              ? 'bg-sky-500/20 text-sky-200'
                              : 'bg-emerald-500/15 text-emerald-200';
                      return (
                        <td key={colSym} className="p-1 text-center">
                          <div className={`rounded px-2 py-1 ${cellCls}`}>
                            {val.toFixed(2)}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-white/[0.08] bg-[#090d14] text-xs text-slate-400">
            {corrLoading
              ? '正在基于近 45 日真实收盘价序列计算收益率相关性矩阵...'
              : `当前 ${isA ? 'A股' : GLOBAL_MARKET_META[activeMarket].shortLabel} 持仓标的少于 2 只（${corrData?.holdingCount ?? 0} 只），AI 开仓超过 2 只后自动渲染 N×N 相关性矩阵`}
          </div>
        )}
      </div>

      {/* VectorBT-Style 2D Parameter Plateau Heatmap (MA Window x Stop-Loss %) */}
      <div className="hud-frame space-y-2.5 rounded-xl border p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-amber-300" />
            <h3 className="text-xs font-bold text-white">
              VectorBT 风格 2D 参数高原扫描（均线周期 × 止损幅度）
            </h3>
            {sweepData && (
              <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-sky-200">
                {sweepData.symbol} · {sweepData.barCount}根日K ·{' '}
                {sweepData.engine === 'python-vectorbt-sidecar'
                  ? 'Python VectorBT Sidecar'
                  : 'Native TS 向量引擎'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {sweepData && (
              <span className="font-mono text-xs text-slate-300">
                高原稳健率:{' '}
                <strong
                  className={
                    sweepData.plateauStabilityPct >= 45 ? 'text-red-300' : 'text-amber-300'
                  }
                >
                  {sweepData.plateauStabilityPct}%
                </strong>
                {' · '}最优 MA{sweepData.best.maWindow}/SL{sweepData.best.stopLossPct}% (SR{' '}
                {sweepData.best.sharpe.toFixed(2)})
              </span>
            )}
            <button
              type="button"
              disabled={sweepLoading}
              onClick={() => void runParamSweep(activeMarket)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-amber-500/20 px-3 py-1 text-xs font-bold text-amber-200 ring-1 ring-amber-400/40 transition hover:bg-amber-500/30 disabled:opacity-50"
            >
              {sweepLoading ? (
                <RefreshCw className="h-3 w-3 animate-spin" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              <span>{sweepLoading ? '扫描25组中...' : '运行 25 组参数高原扫描'}</span>
            </button>
          </div>
        </div>

        {sweepError && (
          <div className="rounded-lg border border-red-500/35 bg-red-500/10 p-2 text-xs text-red-200">
            {sweepError}
          </div>
        )}

        {sweepData ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr>
                  <th className="p-1.5 text-left text-[11px] font-medium text-slate-400">
                    均线 \ 止损
                  </th>
                  {sweepData.stopLosses.map((sl) => (
                    <th key={sl} className="p-1.5 text-center text-[11px] font-semibold text-slate-300">
                      SL -{sl}%
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sweepData.maWindows.map((maW) => (
                  <tr key={maW} className="border-t border-white/[0.05]">
                    <td className="whitespace-nowrap p-1.5 font-semibold text-slate-200">
                      MA{maW}
                    </td>
                    {sweepData.stopLosses.map((sl) => {
                      const cell = sweepData.cells.find(
                        (c) => c.maWindow === maW && c.stopLossPct === sl
                      );
                      const sr = cell?.sharpe ?? 0;
                      const isBest =
                        sweepData.best.maWindow === maW && sweepData.best.stopLossPct === sl;
                      const cellCls =
                        sr >= 1.2
                          ? 'bg-red-500/30 text-red-100 font-bold'
                          : sr >= 0.5
                            ? 'bg-red-500/18 text-red-200'
                            : sr >= 0.1
                              ? 'bg-sky-500/15 text-sky-200'
                              : sr <= -0.3
                                ? 'bg-emerald-500/22 text-emerald-200'
                                : 'bg-slate-800/60 text-slate-300';
                      return (
                        <td key={`${maW}-${sl}`} className="p-1 text-center">
                          <div
                            title={`夏普 ${sr.toFixed(2)} · 收益 ${cell?.returnPct ?? 0}% · 最大回撤 -${cell?.maxDrawdownPct ?? 0}% · 交易 ${cell?.trades ?? 0}笔`}
                            className={`rounded px-2 py-1.5 ${cellCls} ${
                              isBest ? 'ring-1 ring-amber-300' : ''
                            }`}
                          >
                            <div>SR {sr.toFixed(2)}</div>
                            <div className="text-[10px] opacity-80">
                              {(cell?.returnPct ?? 0) >= 0 ? '+' : ''}
                              {(cell?.returnPct ?? 0).toFixed(1)}%
                            </div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-white/[0.08] bg-[#090d14] text-xs text-slate-400">
            点击右上角「运行 25 组参数高原扫描」，检验当前市场策略是否处于稳健参数高原（配置 QUANT_ENGINE_URL 时自动桥接 Python VectorBT Sidecar）
          </div>
        )}
      </div>

      {/* High-Flyer Style Real 12-Factor Cross-Sectional Diagnostics & TCA Leaders */}
      <div className="hud-frame rounded-xl border p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-bold text-white">
              多因子截面诊断 & 幻方式风格暴露（{isA ? 'A股' : GLOBAL_MARKET_META[activeMarket].shortLabel}）
            </h3>
            <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] text-sky-200">
              100% 实盘实时截面 · MAD 去极值 + Z-Score
            </span>
          </div>
          {crossSectionalAlpha && (
            <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-slate-300">
              <span>
                覆盖 <strong className="text-white">{crossSectionalAlpha.totalAssets}</strong> 标的
              </span>
              <span>
                TCA 门控通过{' '}
                <strong className="text-emerald-300">
                  {crossSectionalAlpha.passTcaCount} ({crossSectionalAlpha.passTcaPct}%)
                </strong>
              </span>
              <span>
                截面均净 Alpha{' '}
                <strong
                  className={
                    crossSectionalAlpha.avgNetAlphaBps >= 8 ? 'text-red-300' : 'text-amber-300'
                  }
                >
                  {crossSectionalAlpha.avgNetAlphaBps >= 0 ? '+' : ''}
                  {crossSectionalAlpha.avgNetAlphaBps}bps
                </strong>
              </span>
              <span>
                均值 RP <strong className="text-sky-200">{crossSectionalAlpha.avgRpScale.toFixed(2)}x</strong>
              </span>
            </div>
          )}
        </div>

        {crossSectionalAlpha ? (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
            {/* Left: Per-Factor Diverging Z-Score Bars */}
            <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-6">
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                <span>因子维度（按 |截面均值 Z| 排序）</span>
                <span>多头占比 / 均值 Z</span>
              </div>
              {crossSectionalAlpha.factorRows.map((fr) => {
                const barWidth = Math.min(50, Math.round((Math.abs(fr.meanZ) / 1.5) * 50));
                const isPos = fr.meanZ >= 0;
                return (
                  <div
                    key={fr.key}
                    className="grid grid-cols-[120px_1fr_92px] items-center gap-2 text-xs"
                  >
                    <span className="truncate text-slate-200" title={`${fr.label} (${fr.sampleCount}标的)`}>
                      {fr.label}
                    </span>
                    <div className="relative h-2 overflow-hidden rounded bg-slate-800/80">
                      <div className="absolute left-1/2 top-0 h-full w-px bg-slate-600" />
                      <div
                        className={`absolute top-0 h-full ${isPos ? 'bg-red-400/80' : 'bg-emerald-400/80'}`}
                        style={{
                          left: isPos ? '50%' : `${50 - barWidth}%`,
                          width: `${Math.max(2, barWidth)}%`,
                        }}
                      />
                    </div>
                    <span className="text-right font-mono text-[11px]">
                      <span className="text-slate-400">{fr.posPct}% </span>
                      <strong className={isPos ? 'text-red-300' : 'text-emerald-300'}>
                        {isPos ? '+' : ''}
                        {fr.meanZ.toFixed(2)}σ
                      </strong>
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Right: Top Long & Top Short Cross-Sectional Alpha Leaders */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:col-span-6">
              <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5">
                <div className="mb-1.5 flex items-center justify-between border-b border-white/[0.06] pb-1 text-[11px] font-bold text-sky-300">
                  <span>TOP ALPHA 多头截面领跑</span>
                  <span className="font-mono text-[10px] text-slate-500">Z / 净Alpha</span>
                </div>
                <div className="space-y-1.5">
                  {crossSectionalAlpha.topLongs.map((a) => {
                    const rep = a.alphaReport!;
                    return (
                      <div
                        key={`long-${a.symbol}`}
                        className="flex items-center justify-between gap-2 rounded bg-[#0d121d] px-2 py-1 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-white">{a.name}</div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {a.symbol} · {rep.passesTCA ? 'TCA通过' : 'Edge偏薄'}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono">
                          <div className="font-bold text-red-300">
                            {rep.compositeZ >= 0 ? '+' : ''}
                            {rep.compositeZ.toFixed(2)}σ
                          </div>
                          <div className="text-[10px] text-slate-400">
                            净 {rep.netAlphaBps >= 0 ? '+' : ''}
                            {rep.netAlphaBps}bps
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5">
                <div className="mb-1.5 flex items-center justify-between border-b border-white/[0.06] pb-1 text-[11px] font-bold text-purple-300">
                  <span>BOTTOM ALPHA 空头/弱势截面</span>
                  <span className="font-mono text-[10px] text-slate-500">Z / 净Alpha</span>
                </div>
                <div className="space-y-1.5">
                  {crossSectionalAlpha.topShorts.map((a) => {
                    const rep = a.alphaReport!;
                    return (
                      <div
                        key={`short-${a.symbol}`}
                        className="flex items-center justify-between gap-2 rounded bg-[#0d121d] px-2 py-1 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-white">{a.name}</div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {a.symbol} · {rep.passesTCA ? 'TCA通过' : 'Edge偏薄'}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono">
                          <div className="font-bold text-emerald-300">
                            {rep.compositeZ >= 0 ? '+' : ''}
                            {rep.compositeZ.toFixed(2)}σ
                          </div>
                          <div className="text-[10px] text-slate-400">
                            净 {rep.netAlphaBps >= 0 ? '+' : ''}
                            {rep.netAlphaBps}bps
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-white/[0.08] bg-[#090d14] text-xs text-slate-400">
            {isA
              ? 'A 股截面多因子在「量化交易台」实时拉取 500 标的行情后展示，或切换上方美股 / 日股 / 韩股 / 台股 / 期货 / 加密查看全市场实时 12 因子截面诊断'
              : '正在等待该市场实时行情因子采样（严禁展示模拟兜底数）'}
          </div>
        )}
      </div>
      {/* Continuous Quant Learning & Daily/Weekly Review Journal */}
      <QuantLearningJournalCard />
    </section>
  );
}
