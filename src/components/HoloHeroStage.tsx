'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Bot,
  Cpu,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import {
  GLOBAL_MARKET_IDS,
  type AllMarketTabId,
} from '@/lib/global-markets';
import {
  formatRmbAsMarketNative,
  MARKET_CURRENCY_META,
} from '@/lib/currency-format';
import type {
  GlobalMarketFeedBundle,
  GlobalPaperStoreSummary,
} from '@/lib/global-paper-types';
import type { PaperAccountSummary } from '@/lib/paper-types';
import { computeMarketTemperatureGauge } from '@/lib/plain-signal-translator';
import {
  computeCurveSharpeRatio,
  computePortfolioAllocationBreakdown,
  computePortfolioExposureMatrix,
} from '@/lib/portfolio-telemetry';
import type { InstitutionalAlphaReport } from '@/lib/quant-alpha-engine';
import type { MarketFlowPayload } from '@/lib/types';
import { AnimatedNumber, LiveFlashNumber } from './LiveTickerValue';
import { ShimmerBlock } from './TelemetryLoader';

interface HoloHeroStageProps {
  activeMarketTab: AllMarketTabId;
  onMarketTabChange: (tab: AllMarketTabId) => void;
  summaryA: PaperAccountSummary | null;
  globalSummaries: GlobalPaperStoreSummary | null;
  globalFeeds: GlobalMarketFeedBundle | null;
  marketFlow?: MarketFlowPayload | null;
  inTradingSession: boolean;
  activeAutoEnabled: boolean;
  autopilotBusy: boolean;
  countdownSec: number;
  autoIntervalSec?: 30 | 60 | 180;
  onAutoIntervalChange?: (sec: 30 | 60 | 180) => void;
  focusedTicker?: {
    symbol: string;
    name: string;
    price: number;
    changePct: number;
    score: number;
    bias: 'LONG' | 'SHORT' | 'FLAT';
    alphaReport?: InstitutionalAlphaReport | null;
  } | null;
  klineBars?: { close: number }[];
  marketScanStats: {
    longCount: number;
    shortCount: number;
    neutralCount: number;
    totalCount: number;
  };
  onSelectSymbol?: (market: AllMarketTabId, symbol: string) => void;
  onPickSectorFilter?: (sectorName: string) => void;
  onToggleAutopilot: () => void;
  /** 当前已开启 AI 托管的市场数（含 A 股），用于「全市场」批量按钮 */
  autopilotOnCount?: number;
  /** 参与批量切换的市场总数（8） */
  autopilotTotal?: number;
  bulkAutopilotBusy?: boolean;
  onToggleAllAutopilot?: () => void;
  onRunSingleCycle: () => void;
  onRefreshAll: () => void;
  onOpenCapitalModal: () => void;
  onOpenOverviewModal: () => void;
  serverDaemon?: {
    running: boolean;
    intervalSec: number;
    tickCount: number;
  };
  onToggleDaemon?: () => void;
  formatPrice?: (px: number) => string;
}

const MARKET_SHORT: Record<AllMarketTabId, string> = {
  A: 'A股',
  HK: '港股',
  US: '美股',
  JP: '日股',
  KR: '韩股',
  TW: '台股',
  FUT: '期货',
  CRYPTO: '虚拟币',
};

const DISPLAY_MARKET_ORDER: AllMarketTabId[] = [
  'A',
  'HK',
  'US',
  'JP',
  'KR',
  'TW',
  'FUT',
  'CRYPTO',
];

function fmtRmbExact(v: number): string {
  if (!Number.isFinite(v)) return '--';
  return `¥${Math.round(v).toLocaleString('zh-CN')}`;
}

function fmtRmbCompact(v: number): string {
  if (!Number.isFinite(v)) return '--';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e8) return `${sign}¥${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 1_000_000) return `${sign}¥${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}¥${(abs / 10_000).toFixed(1)}万`;
  return `${sign}¥${Math.round(abs).toLocaleString('zh-CN')}`;
}

function fmtSignedRmb(v: number): string {
  if (!Number.isFinite(v)) return '--';
  const abs = Math.abs(Math.round(v)).toLocaleString('zh-CN');
  return v > 0 ? `+¥${abs}` : v < 0 ? `-¥${abs}` : '¥0';
}

function compressFlatRuns(values: number[], maxConsecutiveFlat = 2): number[] {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length <= 3) return clean;
  const out: number[] = [];
  let flatCount = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = clean[i];
    const prev = out[out.length - 1];
    if (prev !== undefined && Math.abs(v - prev) <= Math.max(1e-6, Math.abs(prev) * 1e-6)) {
      flatCount++;
      if (flatCount < maxConsecutiveFlat || i === clean.length - 1) {
        out.push(v);
      }
    } else {
      flatCount = 0;
      out.push(v);
    }
  }
  return out;
}

function countDistinctValues(values: number[]): number {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length === 0) return 0;
  let distinct = 1;
  let prev = clean[0];
  for (let i = 1; i < clean.length; i++) {
    if (Math.abs(clean[i] - prev) > Math.max(1e-6, Math.abs(prev) * 1e-5)) {
      distinct++;
      prev = clean[i];
    }
  }
  return distinct;
}

/**
 * 市场瓦片火花线只允许由「账户自身权益」驱动（日内权益轨迹 → 日净值曲线）。
 * 严禁回退到标的行情/指数分时：那是市场价格，不是账户净值。
 * 账户归零/初始化后净值走平，应如实画一条平线，而不是让人误以为还有历史业绩。
 */
function pickMeaningfulSparkSeries(
  intradayTrail: number[],
  dailyCurve: number[]
): number[] {
  const compactTrail = compressFlatRuns(intradayTrail, 2);
  if (compactTrail.length >= 4 && countDistinctValues(compactTrail) >= 3) {
    return compactTrail;
  }
  const compactCurve = compressFlatRuns(dailyCurve, 2);
  if (compactCurve.length >= 2 && countDistinctValues(compactCurve) >= 2) {
    return compactCurve;
  }
  if (compactTrail.length >= 2) return compactTrail;
  return dailyCurve;
}

/** 最小纵轴带宽（相对本金 0.8%）：防止 0.01% 的微盈被拉伸成"大阳线"。 */
const SPARK_MIN_BAND_REL = 8e-3;

/**
 * 账户权益火花线：始终用实线按真实比例绘制（涨则上、跌则下）。
 * 无波动时自然是一条居中水平实线；微小波动按比例轻微起伏，不做满高度归一化。
 */
function renderMiniSparkPath(values: number[], w = 92, h = 22): { line: string; area: string } | null {
  if (!Array.isArray(values) || values.length === 0) return null;
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return null;
  // 初始化后只有 1 个真实权益样本：按该值画水平实线（权益尚无变化），而不是留空
  const clean = finite.length === 1 ? [finite[0], finite[0]] : finite;
  const lo = Math.min(...clean);
  const hi = Math.max(...clean);
  const base = Math.max(Math.abs(hi), Math.abs(lo), 1);
  const band = Math.max(hi - lo, base * SPARK_MIN_BAND_REL);
  const center = (hi + lo) / 2;
  const plotLo = center - band / 2;
  const pts = clean.map((v, i) => {
    const x = (i / Math.max(1, clean.length - 1)) * w;
    const y = h - 3 - ((v - plotLo) / band) * (h - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return {
    line: `M ${pts.join(' L ')}`,
    area: `M 0,${h} L ${pts.join(' L ')} L ${w},${h} Z`,
  };
}

export default function HoloHeroStage({
  activeMarketTab,
  onMarketTabChange,
  summaryA,
  globalSummaries,
  globalFeeds,
  marketFlow = null,
  inTradingSession,
  activeAutoEnabled,
  autopilotBusy,
  countdownSec,
  autoIntervalSec = 60,
  onAutoIntervalChange,
  marketScanStats,
  onToggleAutopilot,
  autopilotOnCount = 0,
  autopilotTotal = 8,
  bulkAutopilotBusy = false,
  onToggleAllAutopilot,
  onRunSingleCycle,
  onRefreshAll,
  onOpenCapitalModal,
  onOpenOverviewModal,
  serverDaemon,
  onToggleDaemon,
}: HoloHeroStageProps) {
  // 资金配置条 hover 详情：鼠标悬浮显示该市场/现金的金额与占比
  const [allocHover, setAllocHover] = useState<{
    label: string;
    amountRmb: number;
    pct: number;
    leftPct: number;
  } | null>(null);

  const agg = useMemo(() => {
    let totalAssetsAll = summaryA?.totalAssets ?? 0;
    let totalInitAll = summaryA?.initialCapital ?? 0;
    let totalUnrealizedAll = summaryA?.unrealizedPnl ?? 0;
    let totalCashAll = summaryA?.cash ?? 0;
    let totalPositionsCount = summaryA?.positions.length ?? 0;
    let totalCommittedAll = summaryA?.marketValue ?? 0;

    const aTrail = (summaryA?.intradayEquityTrail ?? []).map((p) => p.totalAssets);
    const aCurve = (summaryA?.equityCurve ?? []).map((p) => p.totalAssets);
    const aSpark = pickMeaningfulSparkSeries(aTrail, aCurve);

    const globalBuckets: {
      market: string;
      label: string;
      equityRmb: number;
      cashRmb: number;
      committedRmb: number;
    }[] = [];

    const byMarket: Record<
      AllMarketTabId,
      {
        market: AllMarketTabId;
        label: string;
        equityRmb: number;
        cashRmb: number;
        returnPct: number;
        positionsCount: number;
        openNow: boolean;
        sparkValues: number[];
      }
    > = {
      A: {
        market: 'A',
        label: 'A股',
        equityRmb: summaryA?.totalAssets ?? 1_000_000,
        cashRmb: summaryA?.cash ?? 1_000_000,
        returnPct: summaryA?.totalReturnPct ?? 0,
        positionsCount: summaryA?.positions.length ?? 0,
        openNow: inTradingSession,
        sparkValues: aSpark,
      },
      HK: { market: 'HK', label: '港股', equityRmb: 1_000_000, cashRmb: 1_000_000, returnPct: 0, positionsCount: 0, openNow: false, sparkValues: [] },
      US: { market: 'US', label: '美股', equityRmb: 1_000_000, cashRmb: 1_000_000, returnPct: 0, positionsCount: 0, openNow: false, sparkValues: [] },
      JP: { market: 'JP', label: '日股', equityRmb: 1_000_000, cashRmb: 1_000_000, returnPct: 0, positionsCount: 0, openNow: false, sparkValues: [] },
      KR: { market: 'KR', label: '韩股', equityRmb: 1_000_000, cashRmb: 1_000_000, returnPct: 0, positionsCount: 0, openNow: false, sparkValues: [] },
      TW: { market: 'TW', label: '台股', equityRmb: 1_000_000, cashRmb: 1_000_000, returnPct: 0, positionsCount: 0, openNow: false, sparkValues: [] },
      FUT: { market: 'FUT', label: '期货', equityRmb: 1_000_000, cashRmb: 1_000_000, returnPct: 0, positionsCount: 0, openNow: false, sparkValues: [] },
      CRYPTO: { market: 'CRYPTO', label: '虚拟币', equityRmb: 1_000_000, cashRmb: 1_000_000, returnPct: 0, positionsCount: 0, openNow: true, sparkValues: [] },
    };

    for (const m of GLOBAL_MARKET_IDS) {
      const acc = globalSummaries?.[m];
      const driver = globalFeeds?.drivers[m];
      const acctMargin = acc
        ? acc.positions.reduce((s, p) => s + (p.marginUsedRmb ?? 0), 0)
        : 0;
      if (acc) {
        totalAssetsAll += acc.totalEquityRmb;
        totalInitAll += acc.initialCapitalRmb;
        totalUnrealizedAll += acc.unrealizedPnlRmb;
        totalCashAll += acc.cashRmb;
        totalPositionsCount += acc.positions.length;
        totalCommittedAll += Math.max(0, acctMargin);
        globalBuckets.push({
          market: m,
          label: MARKET_SHORT[m],
          equityRmb: acc.totalEquityRmb,
          cashRmb: acc.cashRmb,
          committedRmb: acctMargin,
        });
      }
      const mTrail = (acc?.intradayEquityTrail ?? []).map((p) => p.totalAssets);
      const mCurve = (acc?.equityCurve ?? []).map((p) => p.totalAssets);
      byMarket[m] = {
        market: m,
        label: MARKET_SHORT[m],
        equityRmb: acc?.totalEquityRmb ?? 1_000_000,
        cashRmb: acc?.cashRmb ?? 1_000_000,
        returnPct: acc?.totalReturnPct ?? 0,
        positionsCount: acc?.positions.length ?? 0,
        openNow: Boolean(driver?.sessionOpen),
        sparkValues: pickMeaningfulSparkSeries(mTrail, mCurve),
      };
    }

    const marketItems = DISPLAY_MARKET_ORDER.map((id) => byMarket[id]);
    const totalPnlAll = totalAssetsAll - totalInitAll;
    const totalReturnPctAll =
      totalInitAll > 0 ? (totalPnlAll / totalInitAll) * 100 : 0;

    const portfolioLoadPct =
      totalAssetsAll > 0
        ? Math.max(0, Math.min(100, Math.round((totalCommittedAll / totalAssetsAll) * 100)))
        : 0;

    const allocation = computePortfolioAllocationBreakdown({
      aShareEquityRmb: summaryA?.totalAssets ?? 0,
      aShareCashRmb: summaryA?.cash ?? 0,
      aShareMarketValueRmb: summaryA?.marketValue ?? 0,
      globalBuckets,
    });

    const activeIsA = activeMarketTab === 'A';
    const activeSummaryG = !activeIsA ? globalSummaries?.[activeMarketTab] : null;
    const activeInit = activeIsA
      ? summaryA?.initialCapital ?? 1_000_000
      : activeSummaryG?.initialCapitalRmb ?? 1_000_000;
    const activeEquity = activeIsA
      ? summaryA?.totalAssets ?? 1_000_000
      : activeSummaryG?.totalEquityRmb ?? 1_000_000;
    const activeCash = activeIsA
      ? summaryA?.cash ?? 1_000_000
      : activeSummaryG?.cashRmb ?? 1_000_000;
    const activeUnrealized = activeIsA
      ? summaryA?.unrealizedPnl ?? 0
      : activeSummaryG?.unrealizedPnlRmb ?? 0;

    const rawActiveCurve = activeIsA ? summaryA?.equityCurve ?? [] : activeSummaryG?.equityCurve ?? [];
    const activeSharpe = computeCurveSharpeRatio(rawActiveCurve);

    const multiDayPts = rawActiveCurve.map((p) => ({
      label: p.date.slice(5),
      equity: p.totalAssets,
    }));
    const intradayPts = activeIsA
      ? (summaryA?.intradayEquityTrail ?? []).map((p) => ({
          label: p.time.slice(11, 16),
          equity: p.totalAssets,
        }))
      : (activeSummaryG?.intradayEquityTrail ?? []).map((p) => ({
          label: p.time.slice(11, 16),
          equity: p.totalAssets,
        }));
    const chartPts = multiDayPts.length >= 2 ? multiDayPts : intradayPts;

    return {
      readinessReady: summaryA !== null || globalSummaries !== null,
      totalAssetsAll,
      totalInitAll,
      totalPnlAll,
      totalReturnPctAll,
      totalCashAll,
      totalUnrealizedAll,
      totalPositionsCount,
      portfolioLoadPct,
      allocation,
      activeSharpe,
      activeInit,
      activeEquity,
      activeCash,
      activeUnrealized,
      chartPts,
      marketItems,
    };
  }, [activeMarketTab, summaryA, globalSummaries, globalFeeds, inTradingSession]);

  // 资金配置条每段的累计起点 → 用于悬浮提示的水平定位
  const allocSegmentLayout = useMemo(() => {
    const segments = agg.allocation.segments;
    return segments.map((seg, index) => {
      const prefixPct = segments.slice(0, index).reduce((sum, item) => sum + item.pct, 0);
      return { ...seg, leftPct: prefixPct + seg.pct / 2 };
    });
  }, [agg.allocation.segments]);

  const isA = activeMarketTab === 'A';

  const tempGauge = useMemo(
    () =>
      computeMarketTemperatureGauge({
        isAShare: isA,
        upCount: marketFlow?.breadth.allStocksUp ?? marketFlow?.breadth.upCount,
        downCount: marketFlow?.breadth.allStocksDown ?? marketFlow?.breadth.downCount,
        limitUpCount: marketFlow?.breadth.limitUpCount,
        limitDownCount: marketFlow?.breadth.limitDownCount,
        scanLongCount: marketScanStats.longCount,
        scanShortCount: marketScanStats.shortCount,
      }),
    [isA, marketFlow, marketScanStats]
  );

  const exposureMatrix = useMemo(
    () =>
      computePortfolioExposureMatrix({
        aShareSummary: summaryA,
        globalSummaries: globalSummaries ?? null,
        sectorCapPct: 35,
      }),
    [summaryA, globalSummaries]
  );

  // Dual Ring Gauges: Risk Load % + Portfolio Sharpe
  const ringR = 29;
  const ringCirc = 2 * Math.PI * ringR;
  const loadOffset = ringCirc * (1 - agg.portfolioLoadPct / 100);
  const loadColor =
    agg.portfolioLoadPct >= 82
      ? '#f59e0b'
      : agg.portfolioLoadPct >= 50
        ? '#38bdf8'
        : '#34d399';

  const sharpeNormPct =
    agg.activeSharpe !== null
      ? Math.max(8, Math.min(100, ((agg.activeSharpe + 1) / 4.5) * 100))
      : 16;
  const sharpeOffset = ringCirc * (1 - sharpeNormPct / 100);
  const sharpeColor =
    agg.activeSharpe === null
      ? '#64748b'
      : agg.activeSharpe >= 1.5
        ? '#f59e0b'
        : agg.activeSharpe >= 0.5
          ? '#38bdf8'
          : '#34d399';

  const curveSvg = useMemo(() => {
    const pts = agg.chartPts;
    if (pts.length < 2) return null;
    const vals = pts.map((p) => p.equity);
    const minV = Math.min(agg.activeInit, ...vals);
    const maxV = Math.max(agg.activeInit, ...vals);
    const span = Math.max(100, (maxV - minV) * 1.18);
    const lo = minV - span * 0.06;
    const toY = (v: number) => 56 - ((v - lo) / span) * 46;
    const coords = pts.map((p, i) => {
      const x = 4 + (i / Math.max(1, pts.length - 1)) * 272;
      const y = toY(p.equity);
      return { x, y };
    });
    const polyStr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const lastCoord = coords[coords.length - 1];
    const baseY = toY(agg.activeInit);
    const isUp = pts[pts.length - 1].equity >= agg.activeInit;
    return { polyStr, lastCoord, baseY, isUp };
  }, [agg.chartPts, agg.activeInit]);

  const capScaleMax = 50;
  const capFillPct = Math.min(100, (exposureMatrix.maxConcentrationPct / capScaleMax) * 100);
  const capLinePct = (exposureMatrix.sectorCapPct / capScaleMax) * 100;

  return (
    <div className="v6-stage-enter grid grid-cols-1 items-stretch gap-3 lg:grid-cols-12">
      {/* LEFT 5 COLS: PORTFOLIO VAULT + Capital Allocation Stacked Bar + Dual KPI Rings (Zero-CLS locked min-h) */}
      <div className="v5-hud-panel flex h-full min-h-[268px] flex-col justify-between gap-2.5 rounded-2xl p-4 lg:col-span-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-xs bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]" />
            <span className="font-mono text-[11px] font-bold tracking-[0.14em] text-slate-400">
              PORTFOLIO VAULT
            </span>
            <span className="text-xs font-bold text-slate-200">全球总资产</span>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`rounded-md px-2 py-0.5 font-mono text-xs font-extrabold ${
                agg.totalPnlAll >= 0
                  ? 'bg-red-500/18 text-red-300 ring-1 ring-red-400/35'
                  : 'bg-emerald-500/18 text-emerald-300 ring-1 ring-emerald-400/35'
              }`}
            >
              {agg.readinessReady
                ? `${agg.totalReturnPctAll >= 0 ? '+' : ''}${agg.totalReturnPctAll.toFixed(2)}% ${
                    agg.totalPnlAll >= 0 ? '▲' : '▼'
                  }`
                : '--'}
            </span>
            <button
              type="button"
              onClick={onOpenOverviewModal}
              title="查看 8 市场收益归因与联合战绩"
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 text-[11px] font-semibold text-slate-200 transition hover:border-sky-400/50 hover:text-white"
            >
              <Award className="h-3.5 w-3.5 text-amber-300" />
              <span>归因</span>
            </button>
          </div>
        </div>

        {/* Hero Equity + Allocation Stacked Bar + Dual Rings */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <div className="min-h-[30px] font-mono text-2xl font-black tracking-tight text-white tabular-nums sm:text-[29px] sm:leading-none">
                {agg.readinessReady ? (
                  <span className="v6-data-reveal inline-block">
                    <LiveFlashNumber
                      value={agg.totalAssetsAll}
                      format={fmtRmbExact}
                      animateOnMount
                    />
                  </span>
                ) : (
                  <ShimmerBlock className="h-7 w-40 rounded-md" />
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                <span className="text-slate-400">
                  {MARKET_SHORT[activeMarketTab]}池({MARKET_CURRENCY_META[activeMarketTab].shortLabel}){' '}
                  <strong className="font-mono text-white">
                    {agg.readinessReady ? (
                      <AnimatedNumber
                        value={agg.activeEquity}
                        format={(v) =>
                          formatRmbAsMarketNative(v, activeMarketTab, globalFeeds?.fx, {
                            compact: true,
                          })
                        }
                      />
                    ) : (
                      '--'
                    )}
                  </strong>
                  {!isA && agg.readinessReady && (
                    <span className="ml-1 font-mono text-[11px] text-slate-500">
                      (≈{fmtRmbCompact(agg.activeEquity)})
                    </span>
                  )}
                </span>
                <span className="text-slate-400">
                  浮盈{' '}
                  <strong
                    className={`font-mono ${
                      agg.activeUnrealized >= 0 ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {agg.readinessReady ? (
                      <LiveFlashNumber
                        value={agg.activeUnrealized}
                        format={(v) =>
                          formatRmbAsMarketNative(v, activeMarketTab, globalFeeds?.fx, {
                            compact: true,
                            signed: true,
                          })
                        }
                        flashPill={false}
                      />
                    ) : (
                      '--'
                    )}
                  </strong>
                </span>
              </div>
            </div>

            {/* Real Multi-Market Allocation Stacked Bar (Zero-CLS locked height) */}
            <div className="relative min-h-[30px] space-y-1.5">
              {agg.readinessReady && allocHover && (
                <div
                  role="tooltip"
                  className="pointer-events-none absolute bottom-full z-30 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md border border-sky-400/35 bg-[#0a111c]/95 px-2 py-1 text-[11px] font-mono text-slate-100 shadow-[0_10px_28px_-10px_rgba(0,0,0,0.95)] backdrop-blur-sm"
                  style={{ left: `${Math.min(88, Math.max(12, allocHover.leftPct))}%` }}
                >
                  <span className="font-sans text-slate-300">{allocHover.label}</span>
                  <span className="mx-1 text-slate-500">·</span>
                  <span className="font-bold text-white">{fmtRmbExact(allocHover.amountRmb)}</span>
                  <span className="ml-1 text-sky-300">{allocHover.pct}%</span>
                </div>
              )}
              {agg.readinessReady ? (
                <div className="v6-data-reveal space-y-1.5">
                  <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-white/[0.05]">
                    {allocSegmentLayout.map((seg) => (
                      <div
                        key={seg.id}
                        role="img"
                        tabIndex={0}
                        aria-label={`${seg.label} ${fmtRmbExact(seg.valueRmb)} 占比 ${seg.pct}%`}
                        className={`h-full cursor-help transition-[width] duration-300 hover:brightness-125 focus:brightness-125 focus:outline-none ${seg.colorClass}`}
                        style={{ width: `${Math.max(2, seg.pct)}%` }}
                        onMouseEnter={() =>
                          setAllocHover({
                            label: seg.label,
                            amountRmb: seg.valueRmb,
                            pct: seg.pct,
                            leftPct: seg.leftPct,
                          })
                        }
                        onMouseLeave={() => setAllocHover(null)}
                        onFocus={() =>
                          setAllocHover({
                            label: seg.label,
                            amountRmb: seg.valueRmb,
                            pct: seg.pct,
                            leftPct: seg.leftPct,
                          })
                        }
                        onBlur={() => setAllocHover(null)}
                      />
                    ))}
                    {agg.allocation.cashPct > 0 && (
                      <div
                        role="img"
                        tabIndex={0}
                        aria-label={`现金备用 ${fmtRmbExact(agg.allocation.cashRmb)} 占比 ${agg.allocation.cashPct}%`}
                        className="h-full cursor-help bg-slate-600/65 transition-[width] duration-300 hover:brightness-125 focus:brightness-125 focus:outline-none"
                        style={{ width: `${agg.allocation.cashPct}%` }}
                        onMouseEnter={() =>
                          setAllocHover({
                            label: '现金备用',
                            amountRmb: agg.allocation.cashRmb,
                            pct: agg.allocation.cashPct,
                            leftPct: 100 - agg.allocation.cashPct / 2,
                          })
                        }
                        onMouseLeave={() => setAllocHover(null)}
                        onFocus={() =>
                          setAllocHover({
                            label: '现金备用',
                            amountRmb: agg.allocation.cashRmb,
                            pct: agg.allocation.cashPct,
                            leftPct: 100 - agg.allocation.cashPct / 2,
                          })
                        }
                        onBlur={() => setAllocHover(null)}
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-slate-300">
                    {allocSegmentLayout.slice(0, 4).map((seg) => (
                      <span
                        key={seg.id}
                        className="inline-flex cursor-help items-center gap-1"
                        onMouseEnter={() =>
                          setAllocHover({
                            label: seg.label,
                            amountRmb: seg.valueRmb,
                            pct: seg.pct,
                            leftPct: seg.leftPct,
                          })
                        }
                        onMouseLeave={() => setAllocHover(null)}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${seg.colorClass}`} />
                        <span className="font-sans text-slate-300">{seg.label}</span>
                        <span>{seg.pct}%</span>
                      </span>
                    ))}
                    <span
                      className="inline-flex cursor-help items-center gap-1"
                      onMouseEnter={() =>
                        setAllocHover({
                          label: '现金备用',
                          amountRmb: agg.allocation.cashRmb,
                          pct: agg.allocation.cashPct,
                          leftPct: 100 - agg.allocation.cashPct / 2,
                        })
                      }
                      onMouseLeave={() => setAllocHover(null)}
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
                      <span className="font-sans text-slate-300">现金</span>
                      <span>{agg.allocation.cashPct}%</span>
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <ShimmerBlock className="h-2 w-full rounded-full" />
                  <div className="flex items-center gap-3">
                    <ShimmerBlock className="h-3 w-14 rounded" delayMs={60} />
                    <ShimmerBlock className="h-3 w-14 rounded" delayMs={120} />
                    <ShimmerBlock className="h-3 w-12 rounded" delayMs={180} />
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Dual Circular Gauges (Load % + Sharpe Ratio) */}
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="flex flex-col items-center" title="全市场仓位资金负载率">
              <div className="relative h-[72px] w-[72px]">
                <svg viewBox="0 0 68 68" className="h-full w-full -rotate-90">
                  <circle cx="34" cy="34" r={ringR} fill="none" stroke="rgba(148,163,184,0.14)" strokeWidth="5.5" />
                  <circle
                    cx="34"
                    cy="34"
                    r={ringR}
                    fill="none"
                    stroke={loadColor}
                    strokeWidth="5.5"
                    strokeLinecap="round"
                    strokeDasharray={ringCirc}
                    strokeDashoffset={loadOffset}
                    className="holo-gauge-arc"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center font-mono leading-tight">
                  <span className="text-xs font-black text-white">
                    {agg.readinessReady ? (
                      <AnimatedNumber
                        value={agg.portfolioLoadPct}
                        format={(v) => `${Math.round(v)}%`}
                      />
                    ) : (
                      '--'
                    )}
                  </span>
                  <span className="text-[11px] text-slate-400">负载</span>
                </div>
              </div>
            </div>

            <div className="hidden flex-col items-center sm:flex" title="当前市场历史收益曲线年化夏普比率">
              <div className="relative h-[72px] w-[72px]">
                <svg viewBox="0 0 68 68" className="h-full w-full -rotate-90">
                  <circle cx="34" cy="34" r={ringR} fill="none" stroke="rgba(148,163,184,0.14)" strokeWidth="5.5" />
                  <circle
                    cx="34"
                    cy="34"
                    r={ringR}
                    fill="none"
                    stroke={sharpeColor}
                    strokeWidth="5.5"
                    strokeLinecap="round"
                    strokeDasharray={ringCirc}
                    strokeDashoffset={sharpeOffset}
                    className="holo-gauge-arc"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center font-mono leading-tight">
                  <span className="text-xs font-black text-white">
                    {agg.activeSharpe !== null ? (
                      <AnimatedNumber
                        value={agg.activeSharpe}
                        format={(v) => v.toFixed(2)}
                      />
                    ) : (
                      '--'
                    )}
                  </span>
                  <span className="text-[11px] text-slate-400">夏普</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width Embedded Phosphor Area Vault Curve + True-Circle Live Beacon (Zero-CLS locked 64px) */}
        <div className="space-y-1.5 border-t border-white/[0.07] pt-2">
          <div className="h-[64px] w-full overflow-visible rounded-lg bg-white/[0.015] px-1.5 py-1">
            {curveSvg ? (
              <div className="relative h-full w-full overflow-visible">
                <svg viewBox="0 0 280 58" preserveAspectRatio="none" className="v6-spark-draw h-full w-full overflow-visible">
                  <defs>
                    <linearGradient id="v4VaultGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopColor={curveSvg.isUp ? '#fb7185' : '#38bdf8'}
                        stopOpacity="0.32"
                      />
                      <stop
                        offset="65%"
                        stopColor={curveSvg.isUp ? '#ef4444' : '#38bdf8'}
                        stopOpacity="0.07"
                      />
                      <stop
                        offset="100%"
                        stopColor={curveSvg.isUp ? '#ef4444' : '#38bdf8'}
                        stopOpacity="0.0"
                      />
                    </linearGradient>
                  </defs>
                  {[16, 36].map((gy) => (
                    <line
                      key={gy}
                      x1="4"
                      y1={gy}
                      x2="276"
                      y2={gy}
                      stroke="rgba(148,163,184,0.08)"
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                  <line
                    x1="4"
                    y1={curveSvg.baseY.toFixed(1)}
                    x2="276"
                    y2={curveSvg.baseY.toFixed(1)}
                    stroke="rgba(148,163,184,0.28)"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <polygon points={`4,57 ${curveSvg.polyStr} 276,57`} fill="url(#v4VaultGrad)" />
                  <polyline
                    points={curveSvg.polyStr}
                    fill="none"
                    stroke={curveSvg.isUp ? '#fb7185' : '#38bdf8'}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                {/* True 1:1 circular live beacon overlay (never squashed by SVG preserveAspectRatio="none") */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                  style={{
                    left: `${(curveSvg.lastCoord.x / 280) * 100}%`,
                    top: `${(curveSvg.lastCoord.y / 58) * 100}%`,
                  }}
                >
                  <span
                    className={`absolute -inset-1 rounded-full opacity-20 animate-ping motion-reduce:hidden ${
                      curveSvg.isUp ? 'bg-rose-400' : 'bg-sky-400'
                    }`}
                  />
                  <span
                    className={`relative block h-2 w-2 rounded-full border-2 bg-slate-300/80 ${
                      curveSvg.isUp ? 'border-rose-500/80' : 'border-sky-400/80'
                    }`}
                  />
                </span>
              </div>
            ) : (
              <div className="relative flex h-full w-full items-center overflow-hidden rounded-lg border border-white/[0.05] bg-[#080c14]/70">
                <div className="v6-skeleton h-full w-full opacity-75" />
                <div className="pointer-events-none absolute inset-x-2 top-1/2 h-px border-t border-dashed border-slate-500/35" />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span>
                <span className="font-sans">可用 </span>
                <strong className="text-amber-300">
                  {agg.readinessReady
                    ? formatRmbAsMarketNative(agg.activeCash, activeMarketTab, globalFeeds?.fx, {
                        compact: true,
                      })
                    : '--'}
                </strong>
              </span>
              {isA && (summaryA?.totalMarginDebtRmb ?? 0) > 0 && (
                <span className="rounded bg-purple-500/18 px-1.5 py-0.5 text-[11px] text-purple-200">
                  两融负债 {fmtRmbCompact(summaryA?.totalMarginDebtRmb ?? 0)}
                  {summaryA?.collateralRatioPct != null ? ` · 担保${summaryA.collateralRatioPct}%` : ''}
                </span>
              )}
              <span>
                <span className="font-sans">持仓 </span>
                <strong className="text-slate-200">{agg.totalPositionsCount} 笔</strong>
              </span>
              <span>
                <span className="font-sans">温度 </span>
                <strong className="text-sky-300">{tempGauge.label}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenCapitalModal}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-amber-500/18 px-2.5 font-sans text-[11px] font-bold text-amber-200 transition hover:bg-amber-500/28"
            >
              <Wallet className="h-3.5 w-3.5 shrink-0" />
              <span>出入金</span>
            </button>
          </div>
        </div>
      </div>

      {/* RIGHT 7 COLS: 4x2 Anti-Clipping Market Cards + Citadel Portfolio Exposure & Risk Matrix (Zero-CLS locked min-h) */}
      <div className="v5-hud-panel flex min-h-[268px] flex-col justify-between gap-3 rounded-2xl p-4 lg:col-span-7">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {agg.marketItems.map((mk) => {
            const selected = activeMarketTab === mk.market;
            const spark = renderMiniSparkPath(mk.sparkValues, 96, 22);
            const up = mk.returnPct >= 0;
            const strokeCol = up ? '#f87171' : '#34d399';
            return (
              <button
                key={mk.market}
                type="button"
                onClick={() => onMarketTabChange(mk.market)}
                className={`relative flex min-h-[92px] cursor-pointer flex-col justify-between overflow-visible rounded-xl px-3.5 py-2.5 text-left ${
                  selected ? 'nb-market-tile-active' : 'nb-market-tile'
                }`}
              >
                <div className="relative z-10 flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="whitespace-nowrap text-xs font-extrabold text-white">{mk.label}</span>
                    <span className="shrink-0 whitespace-nowrap rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[11px] font-semibold leading-none text-slate-400">
                      {MARKET_CURRENCY_META[mk.market].shortLabel}
                    </span>
                    {mk.positionsCount > 0 && (
                      <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/22 px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none text-amber-200">
                        {mk.positionsCount}
                      </span>
                    )}
                  </div>
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      mk.openNow
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                        : 'bg-slate-600'
                    }`}
                    title={mk.openNow ? '当前处于交易时段' : '当前休市'}
                  />
                </div>

                <div className="relative z-10 mt-1 flex min-h-[18px] flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 font-mono">
                  {agg.readinessReady ? (
                    <>
                      <span className={`v6-data-reveal text-xs font-bold ${up ? 'text-red-400' : 'text-emerald-400'}`}>
                        <AnimatedNumber
                          value={mk.returnPct}
                          format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}% ${v >= 0 ? '▲' : '▼'}`}
                        />
                      </span>
                      <span
                        className="v6-data-reveal text-[11px] font-semibold text-slate-300"
                        title={
                          mk.market === 'A'
                            ? undefined
                            : `折合人民币 ≈ ${fmtRmbCompact(mk.equityRmb)}`
                        }
                      >
                        <AnimatedNumber
                          value={mk.equityRmb}
                          format={(v) =>
                            formatRmbAsMarketNative(v, mk.market, globalFeeds?.fx, {
                              compact: true,
                            })
                          }
                        />
                      </span>
                    </>
                  ) : (
                    <>
                      <ShimmerBlock className="h-3.5 w-14 rounded" />
                      <ShimmerBlock className="h-3.5 w-12 rounded" delayMs={60} />
                    </>
                  )}
                </div>

                {spark ? (
                  <svg viewBox="0 0 96 22" preserveAspectRatio="none" className="v6-spark-draw mt-1.5 h-[20px] w-full">
                    <path d={spark.area} fill={strokeCol} fillOpacity="0.12" />
                    <path
                      d={spark.line}
                      fill="none"
                      stroke={strokeCol}
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                ) : (
                  <div className="mt-1.5 h-[20px] border-b border-dashed border-white/[0.06]" />
                )}
              </button>
            );
          })}
        </div>

        {/* Citadel Institutional Portfolio Exposure & 35% Sector Concentration Risk Matrix */}
        <div className="rounded-xl border border-white/[0.08] bg-[#070b14]/85 px-3 py-2.5 text-xs">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-400">净敞口 / 总杠杆</div>
              <div className="flex items-baseline gap-1.5 font-mono">
                <strong
                  className={`text-sm font-black ${
                    exposureMatrix.netExposurePct >= 0 ? 'text-sky-300' : 'text-purple-300'
                  }`}
                >
                  {exposureMatrix.netExposurePct >= 0 ? '+' : ''}
                  {exposureMatrix.netExposurePct}%
                </strong>
                <span className="text-[11px] text-slate-400">
                  Gross {exposureMatrix.grossExposurePct}%
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">
                  集中度 · <span className="text-slate-200">{exposureMatrix.topBucketLabel}</span>
                </span>
                <strong
                  className={`font-mono font-bold ${
                    exposureMatrix.capBreached ? 'text-amber-300' : 'text-sky-300'
                  }`}
                >
                  {exposureMatrix.maxConcentrationPct}%
                </strong>
              </div>
              <div className="relative h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
                <div
                  className={`h-full rounded-full transition-all ${
                    exposureMatrix.capBreached ? 'bg-amber-400' : 'bg-sky-400'
                  }`}
                  style={{ width: `${Math.max(3, capFillPct)}%` }}
                />
                <div
                  className="absolute inset-y-0 w-0.5 bg-red-400/90"
                  style={{ left: `${capLinePct}%` }}
                  title="35% 单行业/市场集中度红线"
                />
              </div>
              <div className="flex items-center justify-between font-mono text-[11px] text-slate-400">
                <span>0%</span>
                <span className="text-red-300/90">35% CAP</span>
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-400">胜率 / 期望 R</div>
              <div className="flex items-baseline gap-1.5 font-mono">
                <strong className="text-sm font-black text-white">
                  {exposureMatrix.winRatePct !== null ? `${exposureMatrix.winRatePct}%` : '--'}
                </strong>
                <span
                  className={`text-[11px] font-bold ${
                    (exposureMatrix.expectancyR ?? 0) >= 0 ? 'text-red-300' : 'text-emerald-300'
                  }`}
                >
                  {exposureMatrix.expectancyR !== null
                    ? `${exposureMatrix.expectancyR >= 0 ? '+' : ''}${exposureMatrix.expectancyR.toFixed(2)}R`
                    : `${exposureMatrix.closedTradesCount}笔`}
                </span>
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-400">已实现 / 浮盈拆解</div>
              <div className="flex flex-wrap items-baseline gap-x-1.5 font-mono text-[11px]">
                <strong
                  className={exposureMatrix.realizedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'}
                >
                  实 {fmtSignedRmb(exposureMatrix.realizedPnlRmb)}
                </strong>
                <span
                  className={
                    exposureMatrix.unrealizedPnlRmb >= 0 ? 'text-red-300' : 'text-emerald-300'
                  }
                >
                  浮 {fmtSignedRmb(exposureMatrix.unrealizedPnlRmb)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Tactical Macro Status + Autopilot Control Rail (No-wrap locked buttons) */}
        <div className="flex flex-col gap-2 border-t border-white/[0.07] pt-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
            <Activity className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span className="truncate text-[11px] font-medium text-slate-300">
              {!isA && globalFeeds?.drivers[activeMarketTab]?.macroLine
                ? globalFeeds.drivers[activeMarketTab].macroLine
                : `${MARKET_SHORT[activeMarketTab]} · 扫描 ${marketScanStats.totalCount} 标的 (${marketScanStats.longCount} 多 / ${marketScanStats.shortCount} 空)`}
            </span>
          </div>

          <div className="flex min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto sm:shrink-0">
            {onToggleDaemon && (
              <button
                type="button"
                onClick={onToggleDaemon}
                title="切换后端 24h 守护巡检"
                className={`inline-flex h-8 min-w-[82px] shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-semibold tabular-nums transition ${
                  serverDaemon?.running
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                    : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:text-white'
                }`}
              >
                <Cpu className="h-3 w-3 shrink-0" />
                <span>{serverDaemon?.running ? `守护(${serverDaemon.tickCount})` : '后端守护'}</span>
              </button>
            )}

            {onToggleAllAutopilot && (
              <button
                type="button"
                onClick={onToggleAllAutopilot}
                disabled={bulkAutopilotBusy}
                title={
                  autopilotOnCount >= autopilotTotal
                    ? '一键暂停全部 8 个市场（A股/港股/美股/日股/韩股/台股/期货/加密）的 AI 托管'
                    : '一键开启全部 8 个市场的 AI 托管（各市场仍按自身时段与风控门控开仓）'
                }
                aria-label="一键切换全部市场 AI 自动托管"
                className={`inline-flex h-8 min-w-[92px] shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-semibold tabular-nums transition disabled:cursor-not-allowed disabled:opacity-60 ${
                  autopilotOnCount >= autopilotTotal
                    ? 'border-indigo-400/45 bg-indigo-500/18 text-indigo-100 hover:bg-indigo-500/26'
                    : 'border-white/[0.1] bg-white/[0.03] text-slate-300 hover:text-white'
                }`}
              >
                <Layers className="h-3 w-3 shrink-0" />
                <span>
                  {bulkAutopilotBusy
                    ? '切换中…'
                    : autopilotOnCount >= autopilotTotal
                      ? `全市场 全开 ${autopilotOnCount}/${autopilotTotal}`
                      : `全市场 ${autopilotOnCount}/${autopilotTotal}`}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleAutopilot}
              className={`inline-flex h-8 min-w-[118px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-bold tabular-nums transition ${
                activeAutoEnabled
                  ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/45 hover:bg-emerald-500/28'
                  : 'bg-sky-500/22 text-sky-100 ring-1 ring-sky-400/45 hover:bg-sky-500/32'
              }`}
            >
              {activeAutoEnabled ? <Pause className="h-3.5 w-3.5 shrink-0" /> : <Play className="h-3.5 w-3.5 shrink-0" />}
              <span>
                {activeAutoEnabled
                  ? autopilotBusy
                    ? 'AI 扫描中'
                    : `AI 自动 (${countdownSec}s)`
                  : '开启 AI 自动'}
              </span>
            </button>

            {onAutoIntervalChange && (
              <select
                value={String(autoIntervalSec)}
                onChange={(e) => onAutoIntervalChange(Number(e.target.value) as 30 | 60 | 180)}
                aria-label="AI 自动扫描周期"
                className="h-8 shrink-0 cursor-pointer rounded-lg border border-white/[0.1] bg-[#0a0f18] px-1.5 font-mono text-[11px] font-semibold text-slate-200 focus:border-sky-400 focus:outline-none"
              >
                <option value="30">30s</option>
                <option value="60">60s</option>
                <option value="180">180s</option>
              </select>
            )}

            <button
              type="button"
              disabled={autopilotBusy}
              onClick={onRunSingleCycle}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-white/[0.06] px-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.12] hover:text-white disabled:opacity-45"
            >
              <Bot className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              <span>扫一次</span>
            </button>

            <button
              type="button"
              onClick={onRefreshAll}
              title="刷新行情"
              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/[0.05] text-slate-300 transition hover:bg-white/[0.1] hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
