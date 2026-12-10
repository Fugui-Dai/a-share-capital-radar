/**
 * Institutional Multi-Strategy Pod Exit Protocols, Online Bandit Capital Router,
 * Negative-IC Factor Circuit Breaker, and Four-Dimensional PnL Attribution Engine.
 */

import type { StrategySleeveId } from './paper-types';
import type { MarketFactorScorecard } from './strategy-playbook';

export type RouterMacroRegime = 'TREND' | 'CHOP' | 'RISK_OFF' | 'VOLATILE';

export interface PodExitProfile {
  sleeveId: StrategySleeveId;
  label: string;
  /** ATR multiplier for spot hard stop (1.8 ~ 2.5) */
  stopAtrMult: number;
  /** ATR multiplier for trailing callback */
  trailAtrMult: number;
  /** R-multiple threshold to arm breakeven stop */
  breakevenR: number;
  /** Minimum holding minutes before soft thesis-invalidation / flip exit can fire */
  minSoftExitMins: number;
  /** Minimum holding minutes before stale / dead-money eviction can fire */
  staleExitMins: number;
  /** Minimum margin loss % required for MA5 soft-break exit (prevents -0.6% spot noise whipsaws) */
  softBreakMinLossOnMarginPct: number;
  /** Maximum leverage cap multiplier for this Pod (e.g. mean reversion uses lower leverage) */
  leverageCapScale: number;
  /** Target take-profit margin % for fast pulse realization */
  pulseTakeProfitMarginPct: number;
}

const DEFAULT_POD_EXIT_PROFILES: Record<StrategySleeveId, PodExitProfile> = {
  trend_cta: {
    sleeveId: 'trend_cta',
    label: '趋势跟踪 CTA',
    stopAtrMult: 2.35,
    trailAtrMult: 1.75,
    breakevenR: 1.5,
    minSoftExitMins: 35,
    staleExitMins: 150,
    softBreakMinLossOnMarginPct: -6.5,
    leverageCapScale: 0.85,
    pulseTakeProfitMarginPct: 26,
  },
  breakout_momentum: {
    sleeveId: 'breakout_momentum',
    label: '动量突破',
    stopAtrMult: 1.9,
    trailAtrMult: 1.45,
    breakevenR: 1.4,
    minSoftExitMins: 16,
    staleExitMins: 60,
    softBreakMinLossOnMarginPct: -5.0,
    leverageCapScale: 0.9,
    pulseTakeProfitMarginPct: 20,
  },
  mean_reversion: {
    sleeveId: 'mean_reversion',
    label: '均值回归做T',
    stopAtrMult: 2.0,
    trailAtrMult: 1.3,
    breakevenR: 1.25,
    minSoftExitMins: 22,
    staleExitMins: 90,
    softBreakMinLossOnMarginPct: -5.5,
    leverageCapScale: 0.75,
    pulseTakeProfitMarginPct: 14,
  },
  stealth_event: {
    sleeveId: 'stealth_event',
    label: '暗盘潜伏 & 事件',
    stopAtrMult: 2.25,
    trailAtrMult: 1.65,
    breakevenR: 1.5,
    minSoftExitMins: 40,
    staleExitMins: 180,
    softBreakMinLossOnMarginPct: -7.0,
    leverageCapScale: 0.75,
    pulseTakeProfitMarginPct: 22,
  },
  carry_basis: {
    sleeveId: 'carry_basis',
    label: '费率 / 基差 Carry',
    stopAtrMult: 2.1,
    trailAtrMult: 1.5,
    breakevenR: 1.3,
    minSoftExitMins: 45,
    staleExitMins: 240,
    softBreakMinLossOnMarginPct: -6.0,
    leverageCapScale: 0.7,
    pulseTakeProfitMarginPct: 15,
  },
  stat_arb_pairs: {
    sleeveId: 'stat_arb_pairs',
    label: '协整配对套利',
    stopAtrMult: 2.1,
    trailAtrMult: 1.4,
    breakevenR: 1.2,
    minSoftExitMins: 30,
    staleExitMins: 24 * 60,
    softBreakMinLossOnMarginPct: -6.0,
    leverageCapScale: 0.8,
    pulseTakeProfitMarginPct: 12,
  },
  manual: {
    sleeveId: 'manual',
    label: '人工自主托管',
    stopAtrMult: 2.2,
    trailAtrMult: 1.6,
    breakevenR: 1.5,
    minSoftExitMins: 30,
    staleExitMins: 240,
    softBreakMinLossOnMarginPct: -6.0,
    leverageCapScale: 1.0,
    pulseTakeProfitMarginPct: 24,
  },
};

export function getPodExitProfile(sleeveId?: StrategySleeveId | null): PodExitProfile {
  if (!sleeveId) return DEFAULT_POD_EXIT_PROFILES.trend_cta;
  return DEFAULT_POD_EXIT_PROFILES[sleeveId] ?? DEFAULT_POD_EXIT_PROFILES.trend_cta;
}

/* ============================================================================
 * Negative-IC Factor Circuit Breaker
 * ============================================================================ */

export interface NegativeIcShieldResult {
  trendShieldScale: number;
  momentumShieldScale: number;
  flowShieldScale: number;
  preferMeanReversion: boolean;
  reversionBonusPoints: number;
  triggeredShields: string[];
}

const NEG_IC_MIN_SAMPLES = 10;

/**
 * Inspects realized factor IC scorecard for a market.
 * When a directional factor exhibits persistent negative IC (<= -0.15 with >= 10 fills),
 * automatically dampens its live score contribution and boosts mean-reversion confirmation.
 */
export function evaluateNegativeIcShield(
  scorecard?: MarketFactorScorecard | null
): NegativeIcShieldResult {
  let trendShieldScale = 1.0;
  let momentumShieldScale = 1.0;
  let flowShieldScale = 1.0;
  let preferMeanReversion = false;
  let reversionBonusPoints = 0;
  const triggeredShields: string[] = [];

  if (!scorecard) {
    return {
      trendShieldScale,
      momentumShieldScale,
      flowShieldScale,
      preferMeanReversion,
      reversionBonusPoints,
      triggeredShields,
    };
  }

  const check = (
    stat: { samples: number; icScore: number } | undefined,
    label: string
  ): number => {
    if (!stat || !Number.isFinite(stat.icScore) || stat.samples < NEG_IC_MIN_SAMPLES) {
      return 1.0;
    }
    if (stat.icScore <= -0.25) {
      triggeredShields.push(`${label} IC ${stat.icScore.toFixed(2)} (样本${stat.samples}笔) → 强熔断降权 0.50x`);
      return 0.5;
    }
    if (stat.icScore <= -0.15) {
      triggeredShields.push(`${label} IC ${stat.icScore.toFixed(2)} (样本${stat.samples}笔) → 降权 0.70x`);
      return 0.7;
    }
    return 1.0;
  };

  trendShieldScale = check(scorecard.trend, '趋势因子');
  momentumShieldScale = check(scorecard.momentum, '动量因子');
  flowShieldScale = check(scorecard.flowOrVol, '资金/费率因子');

  if (momentumShieldScale < 1.0 || trendShieldScale < 1.0) {
    preferMeanReversion = true;
    reversionBonusPoints = momentumShieldScale <= 0.5 || trendShieldScale <= 0.5 ? 7 : 4;
  }

  return {
    trendShieldScale,
    momentumShieldScale,
    flowShieldScale,
    preferMeanReversion,
    reversionBonusPoints,
    triggeredShields,
  };
}

/* ============================================================================
 * Online Exponential-Weights / Bandit Multi-Strategy Pod Router
 * ============================================================================ */

export interface PodTradeSample {
  strategyId?: StrategySleeveId | null;
  realizedPnlRmb: number;
  rMultiple?: number | null;
}

export interface PodBanditAllocationItem {
  sleeveId: StrategySleeveId;
  label: string;
  samples: number;
  winRatePct: number | null;
  expectancyR: number | null;
  realizedPnlRmb: number;
  /** Target normalized weight % across active AI pods (sums to 100%) */
  targetWeightPct: number;
  /** Live position-sizing multiplier (0.45x ~ 1.40x) applied at entry */
  sizingMultiplier: number;
  status: 'BOOST' | 'NEUTRAL' | 'THROTTLE';
  note: string;
}

export type StrategyPillarId = 'NEUTRAL_CARRY' | 'TREND_CTA' | 'REVERSION_EVENT';

export interface StrategyPillarBudget {
  id: StrategyPillarId;
  label: string;
  targetPct: number;
  actualPct: number;
  pods: StrategySleeveId[];
}

export interface BanditPodRoutingResult {
  regime: RouterMacroRegime;
  preferMeanReversion: boolean;
  allocations: Record<StrategySleeveId, PodBanditAllocationItem>;
  summaryList: PodBanditAllocationItem[];
  pillarBudgets: StrategyPillarBudget[];
  shieldNotes: string[];
}

const ACTIVE_AI_PODS: StrategySleeveId[] = [
  'trend_cta',
  'breakout_momentum',
  'mean_reversion',
  'stealth_event',
  'carry_basis',
  'stat_arb_pairs',
];

const BASE_PRIOR_WEIGHTS: Record<StrategySleeveId, number> = {
  trend_cta: 26,
  breakout_momentum: 22,
  mean_reversion: 20,
  stealth_event: 14,
  carry_basis: 9,
  stat_arb_pairs: 9,
  manual: 0,
};

const REGIME_MULTIPLIERS: Record<RouterMacroRegime, Record<StrategySleeveId, number>> = {
  TREND: {
    trend_cta: 1.25,
    breakout_momentum: 1.2,
    mean_reversion: 0.78,
    stealth_event: 1.0,
    carry_basis: 0.9,
    stat_arb_pairs: 0.9,
    manual: 1.0,
  },
  CHOP: {
    trend_cta: 0.72,
    breakout_momentum: 0.7,
    mean_reversion: 1.35,
    stealth_event: 1.05,
    carry_basis: 1.2,
    stat_arb_pairs: 1.3,
    manual: 1.0,
  },
  VOLATILE: {
    trend_cta: 0.8,
    breakout_momentum: 0.68,
    mean_reversion: 1.25,
    stealth_event: 1.0,
    carry_basis: 1.15,
    stat_arb_pairs: 1.35,
    manual: 1.0,
  },
  RISK_OFF: {
    trend_cta: 0.75,
    breakout_momentum: 0.55,
    mean_reversion: 1.15,
    stealth_event: 0.9,
    carry_basis: 1.25,
    stat_arb_pairs: 1.4,
    manual: 1.0,
  },
};

/**
 * Computes institutional Online Bandit capital allocation across the 6 AI strategy Pods.
 * Combines:
 *  1) Macro Regime prior (TREND / CHOP / VOLATILE / RISK_OFF)
 *  2) Negative-IC shield (suppresses trend/momentum Pods when realized IC <= -0.15)
 *  3) Realized Pod Expectancy (Exponential Weights with sample-size shrinkage & 5% exploration floor)
 */
export function computeBanditPodRouting(params: {
  trades: PodTradeSample[];
  regime?: RouterMacroRegime;
  scorecard?: MarketFactorScorecard | null;
}): BanditPodRoutingResult {
  const regime = params.regime ?? 'CHOP';
  const shield = evaluateNegativeIcShield(params.scorecard);
  const regimeMults = REGIME_MULTIPLIERS[regime];

  const statsMap = new Map<
    StrategySleeveId,
    { samples: number; wins: number; rSum: number; rCount: number; pnlRmb: number }
  >();
  for (const pod of ACTIVE_AI_PODS) {
    statsMap.set(pod, { samples: 0, wins: 0, rSum: 0, rCount: 0, pnlRmb: 0 });
  }

  // Use recent 80 trades per scope for responsive non-stationary adaptation
  const recent = params.trades.slice(0, 80);
  for (const t of recent) {
    const pod = t.strategyId;
    if (!pod || pod === 'manual' || !statsMap.has(pod)) continue;
    const st = statsMap.get(pod)!;
    st.samples += 1;
    if (t.realizedPnlRmb > 0) st.wins += 1;
    st.pnlRmb += Number.isFinite(t.realizedPnlRmb) ? t.realizedPnlRmb : 0;
    if (typeof t.rMultiple === 'number' && Number.isFinite(t.rMultiple)) {
      st.rSum += Math.max(-3, Math.min(5, t.rMultiple));
      st.rCount += 1;
    }
  }

  const rawWeights: Record<StrategySleeveId, number> = {
    trend_cta: 0,
    breakout_momentum: 0,
    mean_reversion: 0,
    stealth_event: 0,
    carry_basis: 0,
    stat_arb_pairs: 0,
    manual: 0,
  };

  const interim = new Map<
    StrategySleeveId,
    {
      samples: number;
      winRatePct: number | null;
      expectancyR: number | null;
      pnlRmb: number;
      banditMult: number;
      note: string;
    }
  >();

  for (const pod of ACTIVE_AI_PODS) {
    const st = statsMap.get(pod)!;
    const winRatePct = st.samples > 0 ? Number(((st.wins / st.samples) * 100).toFixed(1)) : null;
    const expectancyR =
      st.rCount >= 2
        ? Number((st.rSum / st.rCount).toFixed(2))
        : st.samples >= 3
          ? Number(((st.wins / st.samples - 0.5) * 1.4).toFixed(2))
          : null;

    let banditMult = regimeMults[pod];
    const reasons: string[] = [`体制:${regime}`];

    // Negative-IC shield redirects capital away from broken trend/momentum Pods toward reversion/neutral Pods
    if (shield.preferMeanReversion) {
      if (pod === 'breakout_momentum') {
        banditMult *= Math.max(0.55, shield.momentumShieldScale);
        reasons.push('负动量IC降权');
      } else if (pod === 'trend_cta') {
        banditMult *= Math.max(0.6, shield.trendShieldScale);
        reasons.push('负趋势IC降权');
      } else if (pod === 'mean_reversion' || pod === 'stat_arb_pairs') {
        banditMult *= 1.22;
        reasons.push('反转/套利增配');
      }
    }

    // Exponential Weights update with shrinkage (requires >= 4 samples to deviate materially)
    if (st.samples >= 4) {
      const shrinkage = Math.min(1, st.samples / 14);
      const expScore =
        expectancyR !== null
          ? Math.max(-1.2, Math.min(1.2, expectancyR))
          : ((winRatePct ?? 50) - 48) / 35;
      const perfFactor = Math.exp(0.35 * expScore * shrinkage);
      banditMult *= perfFactor;
      if (perfFactor >= 1.1) {
        reasons.push(`正期望增配(${expectancyR !== null ? `${expectancyR > 0 ? '+' : ''}${expectancyR}R` : `胜率${winRatePct}%`})`);
      } else if (perfFactor <= 0.88) {
        reasons.push(`回撤降权(${expectancyR !== null ? `${expectancyR}R` : `胜率${winRatePct}%`})`);
      }
    } else {
      reasons.push('样本累积期(先验探索)');
    }

    const clampedMult = Number(Math.max(0.45, Math.min(1.4, banditMult)).toFixed(2));
    rawWeights[pod] = Math.max(5, BASE_PRIOR_WEIGHTS[pod] * clampedMult);
    interim.set(pod, {
      samples: st.samples,
      winRatePct,
      expectancyR,
      pnlRmb: Number(st.pnlRmb.toFixed(0)),
      banditMult: clampedMult,
      note: reasons.join(' · '),
    });
  }

  const totalRaw = ACTIVE_AI_PODS.reduce((s, p) => s + rawWeights[p], 0) || 100;
  const allocations = {} as Record<StrategySleeveId, PodBanditAllocationItem>;
  const summaryList: PodBanditAllocationItem[] = [];

  for (const pod of ACTIVE_AI_PODS) {
    const info = interim.get(pod)!;
    const targetWeightPct = Number(((rawWeights[pod] / totalRaw) * 100).toFixed(1));
    const status: PodBanditAllocationItem['status'] =
      info.banditMult >= 1.12 ? 'BOOST' : info.banditMult <= 0.82 ? 'THROTTLE' : 'NEUTRAL';
    const item: PodBanditAllocationItem = {
      sleeveId: pod,
      label: DEFAULT_POD_EXIT_PROFILES[pod].label,
      samples: info.samples,
      winRatePct: info.winRatePct,
      expectancyR: info.expectancyR,
      realizedPnlRmb: info.pnlRmb,
      targetWeightPct,
      sizingMultiplier: info.banditMult,
      status,
      note: info.note,
    };
    allocations[pod] = item;
    summaryList.push(item);
  }

  allocations.manual = {
    sleeveId: 'manual',
    label: DEFAULT_POD_EXIT_PROFILES.manual.label,
    samples: 0,
    winRatePct: null,
    expectancyR: null,
    realizedPnlRmb: 0,
    targetWeightPct: 0,
    sizingMultiplier: 1.0,
    status: 'NEUTRAL',
    note: '人工独立仓位不受 Bandit 缩放',
  };

  summaryList.sort((a, b) => b.targetWeightPct - a.targetWeightPct);

  // Three-Pillar Institutional Risk Budgeting (Neutral/Carry + Trend CTA + Reversion/Event)
  const pillarTargets: Record<RouterMacroRegime, Record<StrategyPillarId, number>> = {
    TREND: { NEUTRAL_CARRY: 28, TREND_CTA: 44, REVERSION_EVENT: 28 },
    CHOP: { NEUTRAL_CARRY: 36, TREND_CTA: 28, REVERSION_EVENT: 36 },
    VOLATILE: { NEUTRAL_CARRY: 38, TREND_CTA: 28, REVERSION_EVENT: 34 },
    RISK_OFF: { NEUTRAL_CARRY: 44, TREND_CTA: 24, REVERSION_EVENT: 32 },
  };
  const pt = pillarTargets[regime];
  const sumPods = (pods: StrategySleeveId[]) =>
    Number(pods.reduce((s, id) => s + (allocations[id]?.targetWeightPct ?? 0), 0).toFixed(1));

  const pillarBudgets: StrategyPillarBudget[] = [
    {
      id: 'NEUTRAL_CARRY',
      label: '柱1 · 市场中性 & Carry（打底降回撤）',
      targetPct: pt.NEUTRAL_CARRY,
      actualPct: sumPods(['stat_arb_pairs', 'carry_basis']),
      pods: ['stat_arb_pairs', 'carry_basis'],
    },
    {
      id: 'TREND_CTA',
      label: '柱2 · 趋势突破 CTA（吃主波段）',
      targetPct: pt.TREND_CTA,
      actualPct: sumPods(['trend_cta', 'breakout_momentum']),
      pods: ['trend_cta', 'breakout_momentum'],
    },
    {
      id: 'REVERSION_EVENT',
      label: '柱3 · 均值回归 & 暗盘事件（超额增强）',
      targetPct: pt.REVERSION_EVENT,
      actualPct: sumPods(['mean_reversion', 'stealth_event']),
      pods: ['mean_reversion', 'stealth_event'],
    },
  ];

  return {
    regime,
    preferMeanReversion: shield.preferMeanReversion,
    allocations,
    summaryList,
    pillarBudgets,
    shieldNotes: shield.triggeredShields,
  };
}

/* ============================================================================
 * Institutional Four-Dimensional PnL Attribution (Post-Trade Review)
 * ============================================================================ */

export interface AttributionTradeInput {
  realizedPnlRmb: number;
  feeRmb: number;
  notionalRmb: number;
  side: 'LONG' | 'SHORT';
  mfePct?: number | null;
  maePct?: number | null;
  returnPct?: number | null;
  reason?: string;
}

export interface FourDimensionalAttributionReport {
  sampleCount: number;
  grossPnlRmb: number;
  netPnlRmb: number;
  /** Explicit fees + estimated slippage friction */
  executionFrictionRmb: number;
  frictionDragPctOfGross: number | null;
  /** Directional Beta tilt (Long vs Short PnL skew) */
  longPnlRmb: number;
  shortPnlRmb: number;
  directionalTiltLabel: string;
  /** MFE capture efficiency: realized return / max favorable excursion */
  avgMfeCapturePct: number | null;
  /** Share of losing trades with tight-stop whipsaw signature */
  whipsawLossRatePct: number | null;
  /** Pure alpha residual after stripping directional skew & friction */
  alphaQualityScore: number;
  diagnosis: string;
}

export function computeFourDimensionalAttribution(
  trades: AttributionTradeInput[]
): FourDimensionalAttributionReport {
  const n = trades.length;
  if (n === 0) {
    return {
      sampleCount: 0,
      grossPnlRmb: 0,
      netPnlRmb: 0,
      executionFrictionRmb: 0,
      frictionDragPctOfGross: null,
      longPnlRmb: 0,
      shortPnlRmb: 0,
      directionalTiltLabel: '待采样',
      avgMfeCapturePct: null,
      whipsawLossRatePct: null,
      alphaQualityScore: 50,
      diagnosis: '暂无已平仓样本，系统将在闭环成交后自动执行四维归因（Beta/Alpha/摩擦/止损效率）。',
    };
  }

  let netPnlRmb = 0;
  let explicitFees = 0;
  let estSlippage = 0;
  let longPnlRmb = 0;
  let shortPnlRmb = 0;
  let mfeCaptureSum = 0;
  let mfeCaptureCnt = 0;
  let lossCnt = 0;
  let whipsawLossCnt = 0;
  let winCnt = 0;

  for (const t of trades) {
    const pnl = Number.isFinite(t.realizedPnlRmb) ? t.realizedPnlRmb : 0;
    const fee = Number.isFinite(t.feeRmb) ? Math.max(0, t.feeRmb) : 0;
    const notional = Number.isFinite(t.notionalRmb) ? Math.max(0, t.notionalRmb) : 0;
    netPnlRmb += pnl;
    explicitFees += fee;
    // Conservative 3 bps one-way institutional slippage benchmark
    estSlippage += notional * 0.0003;

    if (t.side === 'LONG') longPnlRmb += pnl;
    else shortPnlRmb += pnl;

    if (pnl > 0) winCnt++;
    else if (pnl < 0) {
      lossCnt++;
      const reason = t.reason ?? '';
      const tightMae = typeof t.maePct === 'number' && Number.isFinite(t.maePct) && t.maePct > -2.0;
      const hadPositiveMfe = typeof t.mfePct === 'number' && Number.isFinite(t.mfePct) && t.mfePct >= 1.2;
      if (
        reason.includes('破位快退') ||
        reason.includes('紧凑短打止损') ||
        reason.includes('滞涨') ||
        tightMae ||
        hadPositiveMfe
      ) {
        whipsawLossCnt++;
      }
    }

    if (
      typeof t.mfePct === 'number' &&
      Number.isFinite(t.mfePct) &&
      t.mfePct >= 1.0 &&
      typeof t.returnPct === 'number' &&
      Number.isFinite(t.returnPct)
    ) {
      const cap = Math.max(-100, Math.min(100, (t.returnPct / t.mfePct) * 100));
      mfeCaptureSum += cap;
      mfeCaptureCnt++;
    }
  }

  const executionFrictionRmb = Number((explicitFees + estSlippage).toFixed(0));
  const grossPnlRmb = Number((netPnlRmb + executionFrictionRmb).toFixed(0));
  const frictionDragPctOfGross =
    Math.abs(grossPnlRmb) >= 100
      ? Number(((executionFrictionRmb / Math.abs(grossPnlRmb)) * 100).toFixed(1))
      : null;

  const avgMfeCapturePct =
    mfeCaptureCnt > 0 ? Number((mfeCaptureSum / mfeCaptureCnt).toFixed(1)) : null;
  const whipsawLossRatePct =
    lossCnt > 0 ? Number(((whipsawLossCnt / lossCnt) * 100).toFixed(1)) : 0;

  const directionalTiltLabel =
    longPnlRmb > 0 && shortPnlRmb > 0
      ? '多空双赢（低Beta纯Alpha）'
      : longPnlRmb > 0 && shortPnlRmb <= 0
        ? '多头驱动（空头拖累）'
        : shortPnlRmb > 0 && longPnlRmb <= 0
          ? '空头对冲贡献（多头承压）'
          : '双边承压（需降杠切震荡Pod）';

  const winRate = (winCnt / n) * 100;
  let alphaQualityScore = 50;
  if (netPnlRmb > 0) alphaQualityScore += 18;
  else alphaQualityScore -= 15;
  alphaQualityScore += Math.max(-15, Math.min(15, (winRate - 45) * 0.6));
  if (whipsawLossRatePct !== null && whipsawLossRatePct > 45) alphaQualityScore -= 12;
  if (avgMfeCapturePct !== null && avgMfeCapturePct >= 45) alphaQualityScore += 8;
  if (longPnlRmb > 0 && shortPnlRmb > 0) alphaQualityScore += 8;
  alphaQualityScore = Math.max(0, Math.min(100, Math.round(alphaQualityScore)));

  const diagParts: string[] = [];
  if (whipsawLossRatePct !== null && whipsawLossRatePct >= 40) {
    diagParts.push(`亏损单中 ${whipsawLossRatePct}% 属于短线噪波洗损/过早软退，已由 Pod 专属宽 ATR 协议抑制`);
  }
  if (frictionDragPctOfGross !== null && frictionDragPctOfGross >= 25) {
    diagParts.push(`手续费+估计滑点占毛收益 ${frictionDragPctOfGross}%，建议降低换手频率`);
  }
  if (avgMfeCapturePct !== null && avgMfeCapturePct < 30) {
    diagParts.push(`MFE 利润捕获率仅 ${avgMfeCapturePct}%，存在较多浮盈回吐`);
  }
  if (diagParts.length === 0) {
    diagParts.push(`${directionalTiltLabel}，执行摩擦与止损效率处于受控区间。`);
  }

  return {
    sampleCount: n,
    grossPnlRmb,
    netPnlRmb: Number(netPnlRmb.toFixed(0)),
    executionFrictionRmb,
    frictionDragPctOfGross,
    longPnlRmb: Number(longPnlRmb.toFixed(0)),
    shortPnlRmb: Number(shortPnlRmb.toFixed(0)),
    directionalTiltLabel,
    avgMfeCapturePct,
    whipsawLossRatePct,
    alphaQualityScore,
    diagnosis: diagParts.join('；'),
  };
}
