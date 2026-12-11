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
import type {
  BacktestHorizonDays,
  BacktestResult,
  BacktestScreeningRules,
  BacktestUniverseMode,
} from '@/lib/backtest-engine';
import {
  evaluateCrossSectionalAlpha,
  type InstitutionalAlphaReport,
} from '@/lib/quant-alpha-engine';
import { ALL_MARKET_TABS, GLOBAL_MARKET_META, type AllMarketTabId } from '@/lib/global-markets';
import type { GlobalMarketFeedBundle, GlobalPaperStoreSummary } from '@/lib/global-paper-types';
import type { QuantTrainedMarketModel } from '@/lib/quant-ml-trainer';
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
import InstitutionalCockpitCard from './InstitutionalCockpitCard';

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
  'carry_basis',
  'stat_arb_pairs',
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
  const [labTab, setLabTab] = useState<'config' | 'backtest' | 'learning'>('config');
  const [matrixHoverCell, setMatrixHoverCell] = useState<{
    symbol: string;
    name: string;
    factorLabel: string;
    z: number;
    netAlphaBps: number;
  } | null>(null);
  const isA = activeMarket === 'A';
  const activeAccount = isA ? summaryA : globalSummaries?.[activeMarket] ?? null;

  // Live A-share quant pool for real 12-factor cross-sectional diagnostics (zero synthetic fallback)
  const [aPoolStocks, setAPoolStocks] = useState<ASharePoolStockItem[]>([]);
  useEffect(() => {
    if (!isA) return;
    let cancelled = false;
    fetch('/api/market/quant-pool', { signal: AbortSignal.timeout(8_000) })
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
              items: valid.slice(0, 60).map((s) => {
                const prevPx = s.price / (1 + (s.changePct || 0) / 100);
                const series =
                  Array.isArray(s.recentCloses) && s.recentCloses.length >= 15
                    ? s.recentCloses
                    : [prevPx > 0 ? prevPx : s.price, s.price];
                return {
                  symbol: s.tsCode,
                  closes: series,
                  changePct: s.changePct,
                  atr14Pct: s.atr14Pct ?? null,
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
    const seenSym = new Set<string>();
    const matrixAssets = [...sortedByZ.slice(0, 6), ...sortedByZ.slice(-4).reverse()].filter((a) => {
      if (seenSym.has(a.symbol)) return false;
      seenSym.add(a.symbol);
      return true;
    });

    return {
      totalAssets: assets.length,
      passTcaCount,
      passTcaPct: Math.round((passTcaCount / assets.length) * 100),
      avgNetAlphaBps: Math.round(sumNetAlpha / assets.length),
      avgRpScale: sumRp / assets.length,
      factorRows,
      topLongs,
      topShorts,
      matrixAssets,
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
      const defaults = createDefaultStrategySleeves();
      const s = activeAccount?.strategySleeves ?? defaults;
      setSleevesDraft({
        trend_cta: { ...defaults.trend_cta, ...s.trend_cta },
        breakout_momentum: { ...defaults.breakout_momentum, ...s.breakout_momentum },
        mean_reversion: { ...defaults.mean_reversion, ...s.mean_reversion },
        stealth_event: { ...defaults.stealth_event, ...s.stealth_event },
        carry_basis: { ...defaults.carry_basis, ...(s.carry_basis ?? defaults.carry_basis) },
        stat_arb_pairs: { ...defaults.stat_arb_pairs, ...(s.stat_arb_pairs ?? defaults.stat_arb_pairs) },
        manual: { ...defaults.manual, ...s.manual },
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
          signal: AbortSignal.timeout(30_000),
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
          signal: AbortSignal.timeout(30_000),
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
          ? '已同步策略权重与熔断参数至全部 7 大海外市场'
          : `已更新 ${isA ? 'A股' : GLOBAL_MARKET_META[activeMarket].shortLabel} 策略矩阵与风控参数`,
      });
    } catch (err) {
      setCfgNotice({ ok: false, text: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setSavingCfg(false);
    }
  };

  // Backtest State + Visual Rule Screener Builder
  const [horizon, setHorizon] = useState<BacktestHorizonDays>(180);
  const [universeMode, setUniverseMode] = useState<BacktestUniverseMode>('FIXED_BENCHMARK');
  const [btLoading, setBtLoading] = useState(false);
  const [btResult, setBtResult] = useState<BacktestResult | null>(null);
  const [btError, setBtError] = useState<string | null>(null);
  const [showRuleBuilder, setShowRuleBuilder] = useState(false);
  const [ruleDraft, setRuleDraft] = useState<{
    minRoePct: string;
    maxPeTtm: string;
    minMainNetYi: string;
    minMom20dPct: string;
    maxAtrPct: string;
    customStopLossPct: string;
  }>({
    minRoePct: '',
    maxPeTtm: '',
    minMainNetYi: '',
    minMom20dPct: '',
    maxAtrPct: '',
    customStopLossPct: '',
  });

  const runBacktest = useCallback(
    async (mkt: AllMarketTabId, days: BacktestHorizonDays) => {
      setBtLoading(true);
      setBtError(null);
      try {
        const parseOpt = (s: string): number | null => {
          const t = s.trim();
          if (!t) return null;
          const n = Number(t);
          return Number.isFinite(n) ? n : null;
        };
        const screeningRules: BacktestScreeningRules = {
          minRoePct: mkt === 'A' ? parseOpt(ruleDraft.minRoePct) : null,
          maxPeTtm: mkt === 'A' ? parseOpt(ruleDraft.maxPeTtm) : null,
          minMainNetYi: mkt === 'A' ? parseOpt(ruleDraft.minMainNetYi) : null,
          minMom20dPct: parseOpt(ruleDraft.minMom20dPct),
          maxAtrPct: parseOpt(ruleDraft.maxAtrPct),
          customStopLossPct: parseOpt(ruleDraft.customStopLossPct),
        };
        const hasAnyRule = Object.values(screeningRules).some((v) => v !== null);
        const res = await fetch('/api/paper/backtest', {
          signal: AbortSignal.timeout(60_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            market: mkt,
            horizonDays: days,
            ...(mkt === 'A' ? { universeMode } : {}),
            ...(hasAnyRule ? { screeningRules } : {}),
          }),
        });
        const json = await res.json();
        if (!res.ok || !json?.ok) throw new Error(json?.error || '回测执行失败');
        setBtResult(json.result as BacktestResult);
      } catch (err) {
        setBtError(err instanceof Error ? err.message : '回测请求异常');
      } finally {
        setBtLoading(false);
      }
    },
    [ruleDraft, universeMode]
  );

  // Walk-Forward ML Training & Calibration State
  const [trainedModels, setTrainedModels] = useState<Partial<Record<AllMarketTabId, QuantTrainedMarketModel>>>({});
  const [snapshotCounts, setSnapshotCounts] = useState<Partial<Record<AllMarketTabId, number>>>({});
  const [trainLoading, setTrainLoading] = useState(false);
  const [trainAllLoading, setTrainAllLoading] = useState(false);
  const [trainBatchSummary, setTrainBatchSummary] = useState<string | null>(null);
  const [trainError, setTrainError] = useState<string | null>(null);

  const loadTrainedModels = useCallback(async () => {
    try {
      const res = await fetch('/api/paper/train', { signal: AbortSignal.timeout(60_000), cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json?.ok) {
        setTrainedModels(json.models ?? {});
        setSnapshotCounts(json.snapshotCounts ?? {});
      }
    } catch {
      // ignore transient fetch errors
    }
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void loadTrainedModels();
    });
    return () => cancelAnimationFrame(raf);
  }, [loadTrainedModels]);

  const handleRunWalkForwardTrain = async (mkt: AllMarketTabId | 'ALL') => {
    if (mkt === 'ALL') setTrainAllLoading(true);
    else setTrainLoading(true);
    setTrainError(null);
    setTrainBatchSummary(null);
    try {
      const res = await fetch('/api/paper/train', {
        signal: AbortSignal.timeout(60_000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: mkt }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'Walk-Forward 训练失败');
      if (mkt === 'ALL') {
        const resList = Array.isArray(json.results)
          ? (json.results as { market: string; ok: boolean; validationPassed?: boolean }[])
          : [];
        const okCount = resList.filter((x) => x.ok).length;
        const passCount = resList.filter((x) => x.ok && x.validationPassed).length;
        setTrainBatchSummary(`8 市场齐训完成：${okCount}/8 已生成模型（其中 ${passCount} 个通过 OOS 严格验收并自动接管实盘权重）`);
      } else {
        setTrainedModels((prev) => ({ ...prev, [mkt]: json.model as QuantTrainedMarketModel }));
        setSnapshotCounts((prev) => ({ ...prev, [mkt]: Number(json.totalSnapshots ?? 0) }));
      }
      await loadTrainedModels();
    } catch (err) {
      setTrainError(err instanceof Error ? err.message : '训练异常');
    } finally {
      setTrainLoading(false);
      setTrainAllLoading(false);
    }
  };

  // Evolution State
  const [evoProfiles, setEvoProfiles] = useState<Record<AllMarketTabId, EvolvedMarketStrategyProfile> | null>(null);
  const [playbook, setPlaybook] = useState<StrategyPlaybookSpec | null>(null);
  const [evoBusy, setEvoBusy] = useState(false);
  const [evoNote, setEvoNote] = useState<string | null>(null);

  const loadEvolution = useCallback(async () => {
    try {
      const res = await fetch('/api/paper/evolution', { signal: AbortSignal.timeout(60_000), cache: 'no-store' });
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
        signal: AbortSignal.timeout(60_000),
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

  const loadCorrelation = useCallback(async (mkt: AllMarketTabId | 'ALL') => {
    setCorrLoading(true);
    try {
      const res = await fetch(`/api/paper/correlation?market=${encodeURIComponent(mkt)}`, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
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
        signal: AbortSignal.timeout(60_000),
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
        signal: AbortSignal.timeout(60_000),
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
    <section className="vfx-panel-enter space-y-3.5 text-[13px] tabular-nums">
      {/* Nano Banana Institutional Glassmorphism Hero Header */}
      <div className="relative overflow-hidden rounded-2xl border border-sky-400/25 bg-[#070c16] shadow-[0_18px_50px_-24px_rgba(56,189,248,0.4)]">
        {/* Top 1px Specular Rim Highlight matching generated artwork */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/70 to-transparent" />
        {/* Ambient Nano Banana Artwork Background（WebP 38KB，原 JPEG 477KB） */}
        <div
          className="pointer-events-none absolute inset-0 bg-cover bg-right bg-no-repeat opacity-45"
          style={{ backgroundImage: "url('/images/strategy-cockpit-hero.webp')" }}
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#060a13]/96 via-[#080f1d]/84 to-[#070c16]/55" />

        <div className="relative z-10 flex flex-col gap-3.5 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-400/35 bg-gradient-to-br from-sky-500/25 to-indigo-500/20 shadow-[0_0_20px_-4px_rgba(56,189,248,0.5)]">
                <Layers className="h-5 w-5 text-sky-300" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="whitespace-nowrap text-base font-black tracking-tight text-white sm:text-lg">
                    机构量化策略与风控实验室
                  </h2>
                  <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-300">
                    100分机构引擎
                  </span>
                </div>
                <p className="mt-0.5 text-[13px] text-slate-300/90">
                  Barra 正交因子 · 三柱风险平价 · VPIN/SOR 智能执行 · 6h 全自动闭环进化
                </p>
              </div>
            </div>

            <div className="inline-flex shrink-0 flex-nowrap rounded-xl border border-white/[0.12] bg-[#080e1a]/80 p-1 backdrop-blur-md">
              {(
                [
                  { id: 'config', label: '策略配权与风控' },
                  { id: 'backtest', label: '历史回测检验' },
                  { id: 'learning', label: '学习日志与模型' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setLabTab(t.id)}
                  className={`h-9 shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-4 text-[13px] font-bold transition-all ${
                    labTab === t.id
                      ? 'bg-gradient-to-r from-sky-500/35 to-indigo-500/35 text-white shadow-[0_0_16px_-4px_rgba(56,189,248,0.55)] ring-1 ring-sky-300/50'
                      : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-nowrap gap-1.5 overflow-x-auto rounded-xl border border-white/[0.1] bg-[#080e1a]/75 p-1.5 backdrop-blur-md">
            {ALL_MARKET_TABS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onMarketChange(m)}
                className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-3.5 text-[13px] font-semibold transition-all ${
                  activeMarket === m
                    ? 'bg-sky-500/25 text-white shadow-[0_0_14px_-4px_rgba(56,189,248,0.45)] ring-1 ring-sky-400/55'
                    : 'text-slate-300 hover:bg-white/[0.07] hover:text-white'
                }`}
              >
                {m === 'A' ? 'A股 现货' : GLOBAL_MARKET_META[m].shortLabel}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Tab 1: 6-Sleeve Allocation Matrix + Portfolio Risk Guardrails */}
      {labTab === 'config' && (
      <div className="space-y-3">
        <InstitutionalCockpitCard activeMarket={activeMarket} />
        {/* Institutional One-Click Strategy Style Presets */}
        <div className="relative flex flex-col gap-2.5 overflow-hidden rounded-2xl border border-white/[0.11] bg-[#0a1120]/85 px-4 py-3 text-[13px] backdrop-blur-md lg:flex-row lg:items-center lg:justify-between">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-300/40 to-transparent" />
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
            <span className="shrink-0 whitespace-nowrap font-bold text-white">机构策略模板一键套用：</span>
            <span className="hidden truncate text-slate-300/85 sm:inline">选中后自动重配 6 策略权重（点右侧「保存策略配置」生效）</span>
          </div>
          <div className="flex shrink-0 flex-nowrap gap-1.5 overflow-x-auto">
            {(
              [
                {
                  id: 'momentum',
                  label: '高频动量突破',
                  weights: {
                    trend_cta: { enabled: true, weightPct: 30 },
                    breakout_momentum: { enabled: true, weightPct: 35 },
                    mean_reversion: { enabled: true, weightPct: 10 },
                    stealth_event: { enabled: true, weightPct: 15 },
                    carry_basis: { enabled: false, weightPct: 0 },
                    stat_arb_pairs: { enabled: true, weightPct: 10 },
                  },
                },
                {
                  id: 'balanced',
                  label: '价值质量均衡',
                  weights: {
                    trend_cta: { enabled: true, weightPct: 25 },
                    breakout_momentum: { enabled: true, weightPct: 15 },
                    mean_reversion: { enabled: true, weightPct: 25 },
                    stealth_event: { enabled: true, weightPct: 15 },
                    carry_basis: { enabled: true, weightPct: 10 },
                    stat_arb_pairs: { enabled: true, weightPct: 10 },
                  },
                },
                {
                  id: 'defensive',
                  label: '全天候低波防御',
                  weights: {
                    trend_cta: { enabled: true, weightPct: 15 },
                    breakout_momentum: { enabled: false, weightPct: 0 },
                    mean_reversion: { enabled: true, weightPct: 25 },
                    stealth_event: { enabled: true, weightPct: 10 },
                    carry_basis: { enabled: true, weightPct: 25 },
                    stat_arb_pairs: { enabled: true, weightPct: 25 },
                  },
                },
              ] as {
                id: string;
                label: string;
                weights: Partial<Record<StrategySleeveId, { enabled: boolean; weightPct: number }>>;
              }[]
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setSleevesDraft((prev) => {
                    const next = { ...prev };
                    for (const k of SLEEVE_KEYS) {
                      const patch = preset.weights[k];
                      if (!patch) continue;
                      next[k] = {
                        ...prev[k],
                        enabled: patch.enabled,
                        weightPct: patch.weightPct,
                      };
                    }
                    return next;
                  });
                  setCfgNotice({
                    ok: true,
                    text: `已预装「${preset.label}」权重配比，请点击「保存策略配置」应用`,
                  });
                }}
                className="h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg border border-sky-400/35 bg-sky-500/14 px-3.5 text-[13px] font-semibold text-sky-100 transition-all hover:border-sky-300/60 hover:bg-sky-500/25 hover:text-white"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

      <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
        <div className="nb-vault-panel space-y-2.5 rounded-xl p-3.5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">策略开关与权重配比</h3>
                {(() => {
                  const enabledWeightSum = SLEEVE_KEYS.reduce(
                    (s, k) => s + (sleevesDraft[k]?.enabled ? sleevesDraft[k]?.weightPct ?? 0 : 0),
                    0
                  );
                  return (
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-xs font-bold ${
                        enabledWeightSum === 100
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-200'
                      }`}
                    >
                      启用合计 {enabledWeightSum}%
                    </span>
                  );
                })()}
              </div>
              <p className="mt-0.5 text-xs text-slate-400">
                可独立启停子策略或调整信号配权，AI 自动交易时按权重分配仓位
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const activeKeys = SLEEVE_KEYS.filter((k) => sleevesDraft[k]?.enabled);
                  const total = activeKeys.reduce((s, k) => s + (sleevesDraft[k]?.weightPct ?? 0), 0);
                  if (activeKeys.length === 0 || total <= 0) return;
                  setSleevesDraft((prev) => {
                    const next = { ...prev };
                    let acc = 0;
                    activeKeys.forEach((k, idx) => {
                      const val =
                        idx === activeKeys.length - 1
                          ? Math.max(5, 100 - acc)
                          : Math.max(5, Math.round(((prev[k].weightPct / total) * 100) / 5) * 5);
                      acc += val;
                      next[k] = { ...prev[k], weightPct: val };
                    });
                    return next;
                  });
                }}
                className="h-9 cursor-pointer rounded-lg border border-white/[0.14] bg-white/[0.05] px-3.5 text-[13px] font-semibold text-slate-100 transition-all hover:border-amber-400/50 hover:bg-amber-500/12"
              >
                归一化至100%
              </button>
              {!isA && (
                <button
                  type="button"
                  disabled={savingCfg}
                  onClick={() => handleSaveConfig(true)}
                  className="h-9 cursor-pointer rounded-lg border border-white/[0.14] bg-white/[0.05] px-3.5 text-[13px] font-semibold text-slate-100 transition-all hover:border-sky-400/50 hover:bg-sky-500/12"
                >
                  同步到全部海外池
                </button>
              )}
              <button
                type="button"
                disabled={savingCfg}
                onClick={() => handleSaveConfig(false)}
                className="h-9 cursor-pointer rounded-lg bg-gradient-to-r from-sky-500 to-indigo-500 px-4 text-[13px] font-bold text-white shadow-[0_0_18px_-4px_rgba(56,189,248,0.5)] ring-1 ring-sky-300/40 transition-all hover:brightness-110 disabled:opacity-50"
              >
                {savingCfg ? '保存中...' : '保存策略配置'}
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
                      className={`h-7 cursor-pointer rounded-full px-3 text-xs font-bold transition ${
                        s.enabled
                          ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {s.enabled ? '已开启' : '已停用'}
                    </button>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-slate-400">{s.desc}</p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <span className="text-[13px] text-slate-400">配权</span>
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
        <div className="holo-glass flex flex-col justify-between space-y-2.5 rounded-xl border p-3.5 xl:col-span-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-amber-300" />
                <h3 className="text-xs font-bold text-white">组合风控护栏与熔断总闸</h3>
              </div>
              <span
                className={`rounded px-2 py-0.5 text-[13px] font-bold ${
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
                  <span className="text-slate-300">最大回撤熔断线</span>
                  <span className="font-mono font-bold text-amber-300">
                    {riskDraft.maxDrawdownKillPct >= 100 ? '不限制' : `-${riskDraft.maxDrawdownKillPct}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={100}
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
                  <span className="text-slate-300">年化波动率调控</span>
                  <span className="font-mono font-bold text-sky-300">
                    {riskDraft.volTargetPct >= 100 ? '不限制' : `${riskDraft.volTargetPct}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={100}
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
                    {riskDraft.maxSingleWeightPct >= 100 ? '100% (不限)' : `${riskDraft.maxSingleWeightPct}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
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
                    {(riskDraft.dailyLossLimitPct ?? 8) >= 100
                      ? '不限制'
                      : `-${riskDraft.dailyLossLimitPct ?? 8}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={100}
                  step={1}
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
                    {(riskDraft.maxSingleOrderNotionalRmb ?? 1_500_000) >= 100_000_000
                      ? '不限制'
                      : `¥${Math.round((riskDraft.maxSingleOrderNotionalRmb ?? 1_500_000) / 10_000)}万`}
                  </span>
                </div>
                <input
                  type="range"
                  min={200_000}
                  max={100_000_000}
                  step={200_000}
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
            <div className="text-[13px] text-slate-300">
              {riskDraft.killSwitchActive
                ? riskDraft.killSwitchReason ?? '已触发组合回撤熔断，AI 已停止新开仓'
                : '当账户自高点回撤触及阈值时自动冻结 AI 开新仓'}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setRiskDraft((prev) => ({
                    ...prev,
                    killSwitchActive: !prev.killSwitchActive,
                    killSwitchReason: !prev.killSwitchActive ? '交易员手动触发紧急熔断' : null,
                  }))
                }
                className={`h-8 shrink-0 cursor-pointer rounded-lg border px-3 text-xs font-bold ${
                  riskDraft.killSwitchActive
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                    : 'border-red-400/40 bg-red-500/15 text-red-200'
                }`}
              >
                {riskDraft.killSwitchActive ? '解除熔断' : '手动熔断'}
              </button>
              <button
                type="button"
                disabled={savingCfg}
                onClick={() => handleSaveConfig(false)}
                className="h-8 shrink-0 cursor-pointer rounded-lg bg-amber-500/25 px-3 text-xs font-bold text-amber-100 ring-1 ring-amber-400/45 transition hover:bg-amber-500/35 disabled:opacity-50"
              >
                {savingCfg ? '保存中...' : '保存风控'}
              </button>
            </div>
          </div>
        </div>
      </div>
      </div>
      )}

      {/* Tab 2: Historical Backtest Engine & Parameter Sweep */}
      {labTab === 'backtest' && (
      <div className="space-y-3">
      <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-12">
        <div className="nb-vault-panel space-y-2.5 rounded-xl p-3.5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-bold text-white">历史实盘回测检验</h3>
            </div>
            <div className="flex min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto sm:shrink-0">
              {activeMarket === 'A' && (
                <button
                  type="button"
                  onClick={() =>
                    setUniverseMode((m) => (m === 'FIXED_BENCHMARK' ? 'LIVE_POOL' : 'FIXED_BENCHMARK'))
                  }
                  title="固定基准池杜绝用今日ROE/主力净流倒推历史的选股前视偏差"
                  className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition ${
                    universeMode === 'FIXED_BENCHMARK'
                      ? 'border-emerald-400/55 bg-emerald-500/18 text-emerald-200'
                      : 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                  }`}
                >
                  {universeMode === 'FIXED_BENCHMARK' ? '无前视基准池' : '实时池对照'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowRuleBuilder((v) => !v)}
                className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition ${
                  showRuleBuilder
                    ? 'border-amber-400/55 bg-amber-500/20 text-amber-200'
                    : 'border-white/[0.1] bg-[#090d14] text-slate-300 hover:text-white'
                }`}
              >
                条件构造器
              </button>
              {([90, 180, 250, 500, 750] as BacktestHorizonDays[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setHorizon(d)}
                  className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg border px-2.5 font-mono text-xs font-semibold ${
                    horizon === d
                      ? 'border-sky-400/60 bg-sky-500/20 text-white'
                      : 'border-white/[0.08] bg-[#090d14] text-slate-300 hover:text-white'
                  }`}
                >
                  {d}日
                </button>
              ))}
              <button
                type="button"
                disabled={btLoading}
                onClick={() => runBacktest(activeMarket, horizon)}
                className="inline-flex h-8 min-w-[112px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-sky-600 px-3 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {btLoading ? <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <Play className="h-3.5 w-3.5 shrink-0" />}
                <span>{btLoading ? '计算中...' : '运行回测'}</span>
              </button>
            </div>
          </div>

          {/* Visual Rule Screener Backtest Builder */}
          {showRuleBuilder && (
            <div className="space-y-2 rounded-xl border border-amber-400/25 bg-[#080c14] p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-amber-200">
                  可视化选股条件与风控公式（留空则使用默认多因子）
                </span>
                <div className="flex flex-wrap gap-1">
                  {isA && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setRuleDraft({
                            minRoePct: '15',
                            maxPeTtm: '25',
                            minMainNetYi: '0',
                            minMom20dPct: '0',
                            maxAtrPct: '5.5',
                            customStopLossPct: '6',
                          })
                        }
                        className="rounded border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-xs text-sky-200 hover:bg-sky-500/20"
                      >
                        蓝筹价值 (ROE≥15·PE≤25)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRuleDraft({
                            minRoePct: '10',
                            maxPeTtm: '',
                            minMainNetYi: '0.5',
                            minMom20dPct: '3',
                            maxAtrPct: '6.5',
                            customStopLossPct: '7',
                          })
                        }
                        className="rounded border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-xs text-red-200 hover:bg-red-500/20"
                      >
                        主力强动量 (净入≥0.5亿)
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setRuleDraft({
                        minRoePct: '',
                        maxPeTtm: '',
                        minMainNetYi: '',
                        minMom20dPct: '',
                        maxAtrPct: '',
                        customStopLossPct: '',
                      })
                    }
                    className="rounded border border-white/[0.1] px-2 py-0.5 text-xs text-slate-400 hover:text-white"
                  >
                    清空重置
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {isA && (
                  <>
                    <label className="space-y-0.5">
                      <span className="text-xs text-slate-400">ROE ≥ (%)</span>
                      <input
                        type="number"
                        step="1"
                        value={ruleDraft.minRoePct}
                        onChange={(e) => setRuleDraft((p) => ({ ...p, minRoePct: e.target.value }))}
                        placeholder="如 15"
                        className="w-full rounded border border-white/[0.1] bg-[#0b0f17] px-2 py-1 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-xs text-slate-400">PE(TTM) ≤</span>
                      <input
                        type="number"
                        step="1"
                        value={ruleDraft.maxPeTtm}
                        onChange={(e) => setRuleDraft((p) => ({ ...p, maxPeTtm: e.target.value }))}
                        placeholder="如 25"
                        className="w-full rounded border border-white/[0.1] bg-[#0b0f17] px-2 py-1 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-xs text-slate-400">主力净入 ≥ (亿)</span>
                      <input
                        type="number"
                        step="0.1"
                        value={ruleDraft.minMainNetYi}
                        onChange={(e) => setRuleDraft((p) => ({ ...p, minMainNetYi: e.target.value }))}
                        placeholder="如 0.3"
                        className="w-full rounded border border-white/[0.1] bg-[#0b0f17] px-2 py-1 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                      />
                    </label>
                  </>
                )}
                <label className="space-y-0.5">
                  <span className="text-xs text-slate-400">20日动量 ≥ (%)</span>
                  <input
                    type="number"
                    step="1"
                    value={ruleDraft.minMom20dPct}
                    onChange={(e) => setRuleDraft((p) => ({ ...p, minMom20dPct: e.target.value }))}
                    placeholder="如 0"
                    className="w-full rounded border border-white/[0.1] bg-[#0b0f17] px-2 py-1 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-xs text-slate-400">日均ATR ≤ (%)</span>
                  <input
                    type="number"
                    step="0.5"
                    value={ruleDraft.maxAtrPct}
                    onChange={(e) => setRuleDraft((p) => ({ ...p, maxAtrPct: e.target.value }))}
                    placeholder="如 5.5"
                    className="w-full rounded border border-white/[0.1] bg-[#0b0f17] px-2 py-1 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-xs text-slate-400">硬止损幅度 (%)</span>
                  <input
                    type="number"
                    step="0.5"
                    value={ruleDraft.customStopLossPct}
                    onChange={(e) =>
                      setRuleDraft((p) => ({ ...p, customStopLossPct: e.target.value }))
                    }
                    placeholder="默认ATR"
                    className="w-full rounded border border-white/[0.1] bg-[#0b0f17] px-2 py-1 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                  />
                </label>
              </div>
            </div>
          )}

          {btError && (
            <div className="rounded-lg border border-red-500/35 bg-red-500/10 p-2 text-xs text-red-200">
              {btError}
            </div>
          )}

          {btResult ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2">
                  <div className="text-[13px] text-slate-400">策略总收益 / Alpha</div>
                  <div className={`font-mono text-sm font-bold ${btResult.totalReturnPct >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                    {btResult.totalReturnPct >= 0 ? '+' : ''}
                    {btResult.totalReturnPct.toFixed(2)}%{' '}
                    <span className="text-[13px] text-sky-300">
                      (α {btResult.alphaPct >= 0 ? '+' : ''}{btResult.alphaPct.toFixed(1)}%)
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2">
                  <div className="text-[13px] text-slate-400">夏普 / 索提诺 / 卡玛</div>
                  <div className="font-mono text-sm font-bold text-white">
                    {btResult.sharpeRatio.toFixed(2)} / {btResult.sortinoRatio.toFixed(2)} / {btResult.calmarRatio.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2">
                  <div className="text-[13px] text-slate-400">最大回撤 / 空仓天数</div>
                  <div className="font-mono text-sm font-bold text-amber-300">
                    -{btResult.maxDrawdownPct.toFixed(2)}%{' '}
                    <span className="text-[13px] text-slate-400">({btResult.emptyCashDaysPct.toFixed(0)}%空仓)</span>
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#090d14] p-2">
                  <div className="text-[13px] text-slate-400">胜率 / 盈亏因子</div>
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
                    <span className="font-mono text-[13px] text-slate-400">切分日 {btResult.walkForward.splitDate}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[13px]">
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
                      <span className="rounded border border-white/[0.1] bg-[#090d14] px-2 py-0.5 font-mono text-xs text-slate-300">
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
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[13px] font-bold ${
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
                    <span className="text-[13px] text-slate-400">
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
                            className={`font-mono text-xs font-bold ${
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
                        <div className="mt-0.5 text-xs leading-relaxed text-slate-400">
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

              {/* Tier 3: Monthly Return Calendar Heatmap Matrix */}
              {btResult.monthlyMatrix && btResult.monthlyMatrix.length > 0 && (
                <div className="space-y-1.5 rounded-lg border border-white/[0.07] bg-[#080c13] p-2.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-bold text-slate-200">
                      月度收益日历热力矩阵 (Monthly Return %)
                    </span>
                    {btResult.screeningSummary && (
                      <span className="font-mono text-xs text-amber-200">
                        筛选条件: {btResult.screeningSummary}
                      </span>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse font-mono text-xs tabular-nums">
                      <thead>
                        <tr className="text-slate-400">
                          <th className="p-1 text-left font-semibold">年份</th>
                          {['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'].map(
                            (m) => (
                              <th key={m} className="p-1 text-center font-medium">
                                {m}
                              </th>
                            )
                          )}
                          <th className="p-1 text-right font-bold text-slate-200">年度</th>
                        </tr>
                      </thead>
                      <tbody>
                        {btResult.monthlyMatrix.map((row) => (
                          <tr key={row.year} className="border-t border-white/[0.05]">
                            <td className="p-1 font-bold text-slate-300">{row.year}</td>
                            {row.months.map((val, idx) => {
                              const cls =
                                val === null
                                  ? 'bg-white/[0.02] text-slate-600'
                                  : val >= 5
                                    ? 'bg-red-500/35 text-red-100 font-bold'
                                    : val > 0
                                      ? 'bg-red-500/18 text-red-200'
                                      : val <= -5
                                        ? 'bg-emerald-500/32 text-emerald-100 font-bold'
                                        : val < 0
                                          ? 'bg-emerald-500/16 text-emerald-200'
                                          : 'bg-slate-800/40 text-slate-300';
                              return (
                                <td key={`${row.year}-${idx}`} className="p-0.5 text-center">
                                  <div className={`rounded px-1 py-1 ${cls}`}>
                                    {val === null ? '--' : `${val > 0 ? '+' : ''}${val.toFixed(1)}`}
                                  </div>
                                </td>
                              );
                            })}
                            <td className="p-1 text-right font-bold">
                              <span
                                className={
                                  row.yearReturnPct === null
                                    ? 'text-slate-500'
                                    : row.yearReturnPct >= 0
                                      ? 'text-red-300'
                                      : 'text-emerald-300'
                                }
                              >
                                {row.yearReturnPct === null
                                  ? '--'
                                  : `${row.yearReturnPct >= 0 ? '+' : ''}${row.yearReturnPct.toFixed(1)}%`}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-[270px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.1] bg-[#090d14] text-xs text-slate-400">
              <Activity className="h-5 w-5 text-slate-500" />
              <span>点击右上角「运行历史回测」，在真实日 K 上检验策略夏普、回撤与 Alpha</span>
            </div>
          )}
        </div>

        {/* Self-Evolution Factor IC & Shadow Promotion */}
        <div className="holo-glass flex flex-col justify-between space-y-2.5 rounded-xl border p-3.5 xl:col-span-5">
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
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>90日影子晋级</span>
                </button>
                <button
                  type="button"
                  disabled={evoBusy}
                  onClick={handleRollback}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-white/[0.12] bg-[#131924] px-2.5 text-xs text-slate-300 hover:text-white disabled:opacity-50"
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
                  <div className="mt-1 flex items-center justify-between font-mono text-[13px] text-slate-400">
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
                  <div className="flex items-center gap-1 text-[13px] text-amber-300">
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
      </div>
      )}

      {/* Tab 3: Learning Journal, Correlation & Model Calibration */}
      {labTab === 'learning' && (
      <div className="space-y-3">
      {/* Portfolio Correlation Heatmap & Diversification Guard */}
      <div className="holo-glass space-y-2.5 rounded-xl border p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
          <div className="flex items-center gap-2">
            <Network className="h-4 w-4 text-sky-400" />
            <h3 className="text-xs font-bold text-white">
              持仓收益率相关性矩阵与风险分散护栏 ({isA ? 'A股' : GLOBAL_MARKET_META[activeMarket].shortLabel})
            </h3>
            <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-[13px] text-slate-300">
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
              onClick={() => void loadCorrelation('ALL')}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/10 px-2.5 text-xs text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"
            >
              <span>跨8池矩阵</span>
            </button>
            <button
              type="button"
              disabled={corrLoading}
              onClick={() => void loadCorrelation(activeMarket)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-white/[0.1] bg-[#0b1019] px-2.5 text-xs text-slate-200 hover:border-sky-400/40 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${corrLoading ? 'animate-spin' : ''}`} />
              <span>刷新当前</span>
            </button>
          </div>
        </div>

        {corrData && corrData.holdingCount >= 2 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr>
                  <th className="p-1.5 text-left text-[13px] font-medium text-slate-400">持仓标的</th>
                  {corrData.symbols.map((sym, idx) => (
                    <th key={sym} className="p-1.5 text-center text-[13px] font-semibold text-slate-300" title={corrData.names[idx] ?? sym}>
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
                      <span className="ml-1.5 font-mono text-xs text-slate-400">{rowSym}</span>
                    </td>
                    {corrData.symbols.map((colSym, c) => {
                      const val = corrData.matrix[r]?.[c] ?? 0;
                      const isDiag = r === c;
                      // Only high POSITIVE correlation duplicates Beta risk; negative correlation is a natural portfolio hedge (sky blue)
                      const cellCls = isDiag
                        ? 'bg-slate-800/70 text-slate-400'
                        : val >= 0.72
                          ? 'bg-red-500/25 text-red-200 font-bold'
                          : val >= 0.45
                            ? 'bg-amber-500/20 text-amber-200'
                            : val <= -0.15
                              ? 'bg-sky-500/20 text-sky-200 font-semibold'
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
      <div className="holo-glass space-y-2.5 rounded-xl border p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-amber-300" />
            <h3 className="text-xs font-bold text-white">
              VectorBT 风格 2D 参数高原扫描（均线周期 × 止损幅度）
            </h3>
            {sweepData && (
              <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-xs text-sky-200">
                {sweepData.symbol} · {sweepData.barCount}根日K ·{' '}
                {sweepData.engine === 'python-vectorbt-sidecar' ||
                sweepData.engine === 'builtin-numpy-sweep'
                  ? 'Python 研究 Sidecar'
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
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-amber-500/20 px-3 text-xs font-bold text-amber-200 ring-1 ring-amber-400/40 transition hover:bg-amber-500/30 disabled:opacity-50"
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
                  <th className="p-1.5 text-left text-[13px] font-medium text-slate-400">
                    均线 \ 止损
                  </th>
                  {sweepData.stopLosses.map((sl) => (
                    <th key={sl} className="p-1.5 text-center text-[13px] font-semibold text-slate-300">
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
                            <div className="text-xs opacity-80">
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
            点击右上角「运行 25 组参数高原扫描」，检验当前市场策略是否处于稳健参数高原（配置 QUANT_ENGINE_URL 时自动桥接 Python 研究 Sidecar）
          </div>
        )}
      </div>

      {/* High-Flyer Style Real 12-Factor Cross-Sectional Diagnostics & TCA Leaders */}
      <div className="holo-glass rounded-2xl p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-bold text-white">
              多因子截面诊断 & 幻方式风格暴露（{isA ? 'A股' : GLOBAL_MARKET_META[activeMarket].shortLabel}）
            </h3>
            <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono text-xs text-sky-200">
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
              <div className="mb-1 flex items-center justify-between font-mono text-xs text-slate-400">
                <span>因子维度（按 |截面均值 Z| 排序）</span>
                <span>多头占比 / 均值 Z</span>
              </div>
              {crossSectionalAlpha.factorRows.map((fr) => {
                const barWidth = Math.min(50, Math.round((Math.abs(fr.meanZ) / 1.5) * 50));
                const isPos = fr.meanZ >= 0;
                return (
                  <div
                    key={fr.key}
                    className="grid grid-cols-[96px_1fr_76px] items-center gap-2 text-xs sm:grid-cols-[120px_1fr_92px]"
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
                    <span className="text-right font-mono text-[13px]">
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
                <div className="mb-1.5 flex items-center justify-between border-b border-white/[0.06] pb-1 text-[13px] font-bold text-sky-300">
                  <span>TOP ALPHA 多头截面领跑</span>
                  <span className="font-mono text-xs text-slate-500">Z / 净Alpha</span>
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
                          <div className="font-mono text-xs text-slate-400">
                            {a.symbol} · {rep.passesTCA ? 'TCA通过' : 'Edge偏薄'}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono">
                          <div className="font-bold text-red-300">
                            {rep.compositeZ >= 0 ? '+' : ''}
                            {rep.compositeZ.toFixed(2)}σ
                          </div>
                          <div className="text-xs text-slate-400">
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
                <div className="mb-1.5 flex items-center justify-between border-b border-white/[0.06] pb-1 text-[13px] font-bold text-purple-300">
                  <span>BOTTOM ALPHA 空头/弱势截面</span>
                  <span className="font-mono text-xs text-slate-500">Z / 净Alpha</span>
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
                          <div className="font-mono text-xs text-slate-400">
                            {a.symbol} · {rep.passesTCA ? 'TCA通过' : 'Edge偏薄'}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono">
                          <div className="font-bold text-emerald-300">
                            {rep.compositeZ >= 0 ? '+' : ''}
                            {rep.compositeZ.toFixed(2)}σ
                          </div>
                          <div className="text-xs text-slate-400">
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

            {/* 12-Factor Neural Activation Matrix Heatmap (Video 2 Bottom-Right — 100% Real Cross-Sectional Z-Scores) */}
            {crossSectionalAlpha.matrixAssets.length > 0 && crossSectionalAlpha.factorRows.length > 0 && (
              <div
                onMouseLeave={() => setMatrixHoverCell(null)}
                className="rounded-lg border border-white/[0.07] bg-[#070b13] p-3 xl:col-span-12"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5 text-xs">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                    <span className="font-bold text-white">12因子神经激活发光矩阵</span>
                    <span className="font-mono text-xs text-slate-400">
                      NEURAL ACTIVATION MATRIX · {crossSectionalAlpha.matrixAssets.length} 标的 × {Math.min(12, crossSectionalAlpha.factorRows.length)} 因子
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-xs text-slate-300">
                    {matrixHoverCell ? (
                      <span className="rounded border border-sky-400/35 bg-sky-500/12 px-2 py-0.5 text-sky-100">
                        {matrixHoverCell.name} ({matrixHoverCell.symbol}) · {matrixHoverCell.factorLabel}:{' '}
                        <strong className={matrixHoverCell.z >= 0 ? 'text-red-300' : 'text-emerald-300'}>
                          {matrixHoverCell.z >= 0 ? '+' : ''}
                          {matrixHoverCell.z.toFixed(2)}σ
                        </strong>{' '}
                        (净Alpha {matrixHoverCell.netAlphaBps >= 0 ? '+' : ''}
                        {matrixHoverCell.netAlphaBps}bps)
                      </span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-[2px] bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)]" />
                          <span>强多 Z≥+1.2</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-[2px] bg-amber-400/80" />
                          <span>微多</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-[2px] bg-slate-700/70" />
                          <span>中性</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-[2px] bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]" />
                          <span>空头 Z≤-1.2</span>
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <div className="min-w-[640px] space-y-1 font-mono text-xs">
                    <div
                      className="grid items-center gap-1 text-slate-400"
                      style={{
                        gridTemplateColumns: `112px repeat(${Math.min(12, crossSectionalAlpha.factorRows.length)}, minmax(0, 1fr))`,
                      }}
                    >
                      <span>标的 / 因子</span>
                      {crossSectionalAlpha.factorRows.slice(0, 12).map((fr) => (
                        <span key={`hdr-${fr.key}`} className="truncate text-center" title={fr.label}>
                          {fr.label.slice(0, 4)}
                        </span>
                      ))}
                    </div>
                    {crossSectionalAlpha.matrixAssets.map((asset) => {
                      const rep = asset.alphaReport!;
                      const fMap = new Map<string, number>(rep.factors.map((f) => [f.key, f.zScore]));
                      return (
                        <div
                          key={`mat-${asset.symbol}`}
                          className="grid items-center gap-1"
                          style={{
                            gridTemplateColumns: `112px repeat(${Math.min(12, crossSectionalAlpha.factorRows.length)}, minmax(0, 1fr))`,
                          }}
                        >
                          <span className="truncate font-sans text-[13px] font-semibold text-slate-200" title={`${asset.name} (${asset.symbol})`}>
                            {asset.name}
                          </span>
                          {crossSectionalAlpha.factorRows.slice(0, 12).map((fr) => {
                            const z = fMap.get(fr.key) ?? 0;
                            const absZ = Math.abs(z);
                            const cellBg =
                              z >= 1.2
                                ? 'bg-red-500/85 text-white shadow-[0_0_10px_-2px_rgba(239,68,68,0.8)]'
                                : z >= 0.45
                                  ? 'bg-amber-400/65 text-slate-950'
                                  : z <= -1.2
                                    ? 'bg-emerald-400/80 text-slate-950 shadow-[0_0_10px_-2px_rgba(52,211,153,0.75)]'
                                    : z <= -0.45
                                      ? 'bg-sky-500/45 text-sky-100'
                                      : 'bg-slate-800/75 text-slate-400';
                            const isHotCell =
                              matrixHoverCell?.symbol === asset.symbol &&
                              matrixHoverCell?.factorLabel === fr.label;
                            return (
                              <div
                                key={`cell-${asset.symbol}-${fr.key}`}
                                onMouseEnter={() =>
                                  setMatrixHoverCell({
                                    symbol: asset.symbol,
                                    name: asset.name,
                                    factorLabel: fr.label,
                                    z,
                                    netAlphaBps: rep.netAlphaBps,
                                  })
                                }
                                title={`${asset.name} · ${fr.label}: ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`}
                                className={`flex h-5 cursor-crosshair items-center justify-center rounded-[3px] font-bold transition ${cellBg} ${
                                  isHotCell ? 'ring-1 ring-white' : absZ < 0.25 ? 'opacity-70' : ''
                                }`}
                              >
                                {absZ >= 0.35 ? `${z >= 0 ? '+' : ''}${z.toFixed(1)}` : '·'}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-white/[0.08] bg-[#090d14] text-xs text-slate-400">
            {isA
              ? '正在同步 A 股 18 因子实时横截面快照，或切换上方海外市场查看全球实时截面诊断'
              : '正在等待该市场实时行情因子采样（严禁展示模拟兜底数）'}
          </div>
        )}
      </div>
      {/* Walk-Forward Ridge Alpha + Triple-Barrier Meta-Labeling ML Training Panel */}
      {(() => {
        const mlModel = trainedModels[activeMarket];
        const snapCount = snapshotCounts[activeMarket] ?? mlModel?.sampleCount ?? 0;
        const sortedWeights = mlModel
          ? Object.entries(mlModel.ridge.weights).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
          : [];
        const maxAbsW = Math.max(
          0.5,
          ...sortedWeights.map(([, w]) => Math.abs(w))
        );
        return (
          <div className="holo-glass space-y-3 rounded-xl border p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-4 w-4 text-sky-400" />
                <h3 className="text-xs font-bold text-white">
                  Purged Walk-Forward ML 训练与因子正交验证（{isA ? 'A股' : GLOBAL_MARKET_META[activeMarket].shortLabel}）
                </h3>
                <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-xs text-slate-300">
                  特征库样本 {snapCount} 条
                </span>
                {mlModel?.selectedLambda && (
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-sky-200">
                    CV调优 λ={mlModel.selectedLambda}
                  </span>
                )}
                {typeof mlModel?.psiDriftScore === 'number' && (
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-xs ${
                      mlModel.driftWarning
                        ? 'bg-red-500/20 font-bold text-red-200'
                        : 'bg-white/[0.06] text-slate-300'
                    }`}
                  >
                    PSI 漂移 {mlModel.psiDriftScore.toFixed(3)}
                    {mlModel.driftWarning ? ' · 建议重训' : ''}
                  </span>
                )}
                {mlModel && (
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-xs font-bold ${
                      mlModel.validationPassed
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-200'
                    }`}
                  >
                    {mlModel.validationPassed ? 'OOS 验证通过 · 已接管打分权重' : 'OOS 偏弱 · 保持基线保守权重'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-xs text-slate-300">
                  全局已落盘 {Object.keys(trainedModels).length}/8 市场
                </span>
                <button
                  type="button"
                  disabled={trainLoading || trainAllLoading}
                  onClick={() => void handleRunWalkForwardTrain('ALL')}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-indigo-400/40 bg-indigo-500/20 px-2.5 text-xs font-bold text-indigo-100 transition hover:bg-indigo-500/30 disabled:opacity-50"
                >
                  {trainAllLoading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  <span>{trainAllLoading ? '8市场齐训中...' : '一键齐训全部 8 市场'}</span>
                </button>
                <button
                  type="button"
                  disabled={trainLoading || trainAllLoading}
                  onClick={() => void handleRunWalkForwardTrain(activeMarket)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-sky-600 px-3 text-xs font-bold text-white transition hover:bg-sky-500 disabled:opacity-50"
                >
                  {trainLoading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                  <span>{trainLoading ? 'Walk-Forward 训练中...' : '采集当前市场并训练'}</span>
                </button>
              </div>
            </div>

            {trainBatchSummary && (
              <div className="rounded-lg border border-indigo-400/35 bg-indigo-500/10 p-2 text-xs text-indigo-100">
                {trainBatchSummary}
              </div>
            )}

            {trainError && (
              <div className="rounded-lg border border-red-500/35 bg-red-500/10 p-2 text-xs text-red-200">
                {trainError}
              </div>
            )}

            {mlModel ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
                  <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2">
                    <div className="text-xs text-slate-400">IS / OOS RankIC</div>
                    <div className={`font-mono text-sm font-bold ${mlModel.ridge.oosIC >= 0.02 ? 'text-red-400' : 'text-amber-300'}`}>
                      {mlModel.ridge.inSampleIC} / {mlModel.ridge.oosIC >= 0 ? '+' : ''}
                      {mlModel.ridge.oosIC}
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2">
                    <div className="text-xs text-slate-400">IC 期限衰变 (1D / 3D / 5D)</div>
                    <div className="mt-1 flex items-end gap-1.5 font-mono text-xs">
                      {(
                        [
                          { label: '1D', val: mlModel.ridge.icDecay.horizon1d },
                          { label: '3D', val: mlModel.ridge.icDecay.horizon3d },
                          { label: '5D', val: mlModel.ridge.icDecay.horizon5d },
                        ] as const
                      ).map((h) => (
                        <div key={h.label} className="flex-1 text-center">
                          <div
                            className={`rounded-sm ${h.val >= 0 ? 'bg-red-400/75' : 'bg-emerald-400/75'}`}
                            style={{ height: `${Math.max(3, Math.min(18, Math.abs(h.val) * 90))}px` }}
                          />
                          <span className="text-[13px] text-slate-300">{h.label}:{h.val}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2">
                    <div className="text-xs text-slate-400">OOF ROC-AUC</div>
                    <div className="font-mono text-sm font-bold text-sky-300">{mlModel.metaLabeler.aucProxy}</div>
                  </div>
                  <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2">
                    <div className="text-xs text-slate-400">OOF Brier 误差</div>
                    <div className="font-mono text-sm font-bold text-slate-200">{mlModel.metaLabeler.brierScore}</div>
                  </div>
                  <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2">
                    <div className="text-xs text-slate-400">Deflated Sharpe</div>
                    <div className={`font-mono text-sm font-bold ${mlModel.deflatedSharpe >= 0.3 ? 'text-red-400' : 'text-amber-300'}`}>
                      {mlModel.deflatedSharpe}
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2">
                    <div className="text-xs text-slate-400">PBO 过拟合概率</div>
                    <div className={`font-mono text-sm font-bold ${mlModel.pboProxy <= 0.45 ? 'text-emerald-300' : 'text-amber-300'}`}>
                      {(mlModel.pboProxy * 100).toFixed(0)}%
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
                  {/* Full 18-Factor Ridge Importance Horizontal Bar Chart */}
                  <div className="space-y-1 rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-8">
                    <div className="mb-1 flex items-center justify-between font-mono text-xs text-slate-400">
                      <span>全部 {sortedWeights.length} 维 Ridge 模型学习权重分布（天蓝正向 · 紫曜负向）</span>
                      <span>{mlModel.validationSummary}</span>
                    </div>
                    <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                      {sortedWeights.map(([fk, fw]) => {
                        const pct = Math.min(50, Math.round((Math.abs(fw) / maxAbsW) * 50));
                        const pos = fw >= 0;
                        return (
                          <div key={fk} className="grid grid-cols-[84px_1fr_44px] items-center gap-2 text-[13px] sm:grid-cols-[100px_1fr_48px]">
                            <span className="truncate font-mono text-slate-300">{fk}</span>
                            <div className="relative h-2 overflow-hidden rounded bg-slate-800/80">
                              <div className="absolute left-1/2 top-0 h-full w-px bg-slate-600" />
                              <div
                                className={`absolute top-0 h-full ${pos ? 'bg-sky-400/80' : 'bg-purple-400/80'}`}
                                style={{
                                  left: pos ? '50%' : `${50 - pct}%`,
                                  width: `${Math.max(2, pct)}%`,
                                }}
                              />
                            </div>
                            <span className={`text-right font-mono font-bold ${pos ? 'text-sky-300' : 'text-purple-300'}`}>
                              {pos ? '+' : ''}
                              {fw.toFixed(2)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Multi-Fold Purged Walk-Forward Breakdown */}
                  <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#090d14] p-2.5 xl:col-span-4">
                    <div className="font-mono text-xs font-semibold text-slate-400">
                      Purged Walk-Forward 多折切片 OOS 稳定性
                    </div>
                    {(mlModel.foldSummaries ?? []).length > 0 ? (
                      <div className="space-y-1.5">
                        {mlModel.foldSummaries!.map((f) => (
                          <div
                            key={f.fold}
                            className="flex items-center justify-between rounded border border-white/[0.06] bg-[#0d121c] px-2 py-1 font-mono text-[13px]"
                          >
                            <span className="text-slate-300">
                              Fold {f.fold} <span className="text-xs text-slate-500">({f.oosStartDate}·{f.oosSamples}条)</span>
                            </span>
                            <span className={f.oosIC >= 0.01 ? 'font-bold text-red-400' : 'text-amber-300'}>
                              IC {f.oosIC >= 0 ? '+' : ''}
                              {f.oosIC}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="py-6 text-center text-[13px] text-slate-500">
                        随跨日样本累积，将展示 3 折扩展窗口 OOS IC 走势
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-16 items-center justify-center rounded-lg border border-dashed border-white/[0.08] bg-[#090d14] text-xs text-slate-400">
                点击右上角「采集当前市场并训练」，将基于真实历史 K 线生成 Point-in-Time 无未来函数特征矩阵并跑 Purged Walk-Forward 训练。
              </div>
            )}
          </div>
        );
      })()}
      {/* Continuous Quant Learning & Daily/Weekly Review Journal */}
      <QuantLearningJournalCard />
      </div>
      )}
    </section>
  );
}
