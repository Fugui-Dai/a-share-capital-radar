import { isAShareTradingSession } from './ashare-time';
import type { LhbArchetype } from './capital-intelligence';
import { fetchEtfDailyBars } from './eastmoney-etf';
import type { MarketUnlockAlertItem, PrimaryStrategyAction } from './four-camp-warroom';
import { checkStockUnlockBlackout, fetchMarketUnlockAlerts } from './market-unlocks';
import {
  checkEarningsBlackout,
  fetchUpcomingEarningsSchedule,
  type EarningsScheduleItem,
} from './earnings-calendar';
import {
  checkCatalystToxicVeto,
  fetchEarningsCatalystDigest,
  type EarningsCatalystDigest,
} from './earnings-catalyst';
import { evaluateStockNewsImpact, type NewsHeadlineInput } from './news-catalyst';
import type { CautionLevel } from './caution-signal';
import { optimizePortfolioWeights, type OptimizerAssetInput } from './portfolio-optimizer';
import {
  fetchDailyTrendCheck,
  type LiveQuoteSnapshot,
} from './live-quotes';
import {
  ALPHA_FACTOR_KEYS,
  checkPortfolioCorrelationRisk,
  checkSectorExposureCap,
  computeRawFactorVector,
  evaluateCrossSectionalAlpha,
  isASharePriceLimitBlocked,
  type RawFactorVector,
} from './quant-alpha-engine';
import { recordLiveCrossSectionSnapshot } from './feature-store';
import { getActiveTrainedModel, predictMetaWinProbability } from './quant-ml-trainer';
import {
  appendDecisionLog,
  createDefaultStrategySleeves,
  evaluateAShareKillSwitch,
  executePaperOrder,
  getLimitPct,
  getSellableShares,
  getShanghaiDateStr,
  matchPendingPaperOrders,
  repricePaperAccount,
  type PaperAccountState,
  type PaperAccountSummary,
  type StrategySleeveId,
  type TradeFactorSnapshot,
} from './paper-trading';
import { isManualOwnedPosition } from './paper-types';
import { syncAShareEvolution } from './strategy-evolution';
import { getStrategyPlaybook } from './strategy-playbook';
import { computeBanditPodRouting, type RouterMacroRegime } from './pod-bandit-router';
import {
  computeImplementationShortfallBps,
  selectSmartOrderRoute,
} from './smart-order-router';
import { evaluateMarketDataFirewall } from './market-data-firewall';
import { reconcileAShareAccount } from './ledger-reconciler';

export interface QuantEtfCandidate {
  tsCode: string;
  code: string;
  name: string;
  indexName: string;
  tier: string;
  price: number;
  changePct: number;
  volumeRatio: number;
  signalLevel: 'ALERT' | 'WATCH' | 'NORMAL';
}

export interface QuantStockCandidate {
  tsCode: string;
  code: string;
  name: string;
  sector: string;
  price: number;
  changePct: number;
  mainNetYi: number;
  superLargeYi: number;
  sourceTag: string;
  isStealthSleeper?: boolean;
  stealthScore?: number;
  hasExplosiveGene60d?: boolean;
  volumeRatio?: number;
  mainNetRatioPct?: number;
  circMvYi?: number;
  peTtm?: number | null;
  pb?: number | null;
  roePct?: number | null;
  isNationalTeamHeld?: boolean;
  lhbArchetype?: LhbArchetype;
}

export interface QuantSectorStreakItem {
  name: string;
  streakDays: number;
  net5dYi: number;
}

export interface TraderTelemetryInput {
  force?: boolean;
  cautionLevel: CautionLevel;
  resonanceScore: number;
  breadthAdvancePct: number | null;
  hs300ChangePct: number | null;
  cyclePhase?: string;
  sealRatePct?: number | null;
  limitDownCount?: number | null;
  promotionRatePct?: number | null;
  usdcnhChangePct?: number | null;
  a50ChangePct?: number | null;
  topInflowSectors: string[];
  sectorStreaks?: QuantSectorStreakItem[];
  etfCandidates: QuantEtfCandidate[];
  stockCandidates: QuantStockCandidate[];
  newsItems?: NewsHeadlineInput[];
  /** Restricted-share lock-up expiry alerts for pre-trade blackout veto */
  unlockAlerts?: MarketUnlockAlertItem[];
  earningsSchedule?: EarningsScheduleItem[];
  catalystDigest?: Pick<EarningsCatalystDigest, 'releases' | 'forecasts' | 'bearishNotices'>;
  /** Fiduciary Four-Camp War Room primary directive */
  warRoomDirective?: PrimaryStrategyAction;
}

interface AutonomousRegime {
  regimeLabel: string;
  targetExposurePct: number;
  allowNewEntry: boolean;
  vetoReasons: string[];
  maxPositions: number;
  maxBuysPerDay: number;
  maxEtfWeightPct: number;
  maxStockWeightPct: number;
  stopLossPct: number;
  trailingTriggerPct: number;
  trailingDropPct: number;
  maxChasePct: number;
  minEntryScore: number;
}

interface ScoredCandidate {
  tsCode: string;
  name: string;
  assetType: 'etf' | 'stock';
  sector: string;
  price: number;
  changePct: number;
  score: number;
  reason: string;
  strategyId: StrategySleeveId;
  isStealthSleeper?: boolean;
  factorSnapshot?: TradeFactorSnapshot;
}

function classifyAShareSleeve(params: {
  isStealthSleeper?: boolean;
  changePct: number;
  volumeRatio?: number;
  score: number;
  isTDipBuyback?: boolean;
}): StrategySleeveId {
  if (params.isTDipBuyback || params.changePct < 0.2) return 'mean_reversion';
  if (params.isStealthSleeper) return 'stealth_event';
  if ((params.volumeRatio ?? 1) >= 1.8 || params.score >= 84 || params.changePct >= 3.2) {
    return 'breakout_momentum';
  }
  return 'trend_cta';
}

function getBeijingMinutesOfDay(now: Date = new Date()): number {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  return bj.getUTCHours() * 60 + bj.getUTCMinutes();
}

/**
 * Self-adapts risk posture, target gross exposure, stop/trailing bands, and entry hurdle
 * strictly from live macro, sentiment, FX, and caution telemetry (zero manual switches).
 */
export function evaluateAutonomousRegime(input: TraderTelemetryInput): AutonomousRegime {
  const regPb = getStrategyPlaybook().active.aShareRegime;
  const vetoReasons: string[] = [];
  let targetExposurePct = input.cautionLevel === 'evacuate' ? 0 : input.cautionLevel === 'caution' ? 48 : 76;

  if (input.warRoomDirective === 'EMPTY_CASH') {
    vetoReasons.push('四阵营作战复盘触发「空仓避险」(视同自有资金风控红线)');
    targetExposurePct = 0;
  } else if (input.warRoomDirective === 'WAIT_AND_SEE') {
    targetExposurePct = Math.min(targetExposurePct, 30);
  } else if (input.warRoomDirective === 'TAKE_PROFIT_TRIM') {
    targetExposurePct = Math.min(targetExposurePct, 42);
  }

  if (input.cautionLevel === 'evacuate') {
    vetoReasons.push('国家队风控处于「撤退警戒」');
  }
  if (input.cyclePhase?.includes('退潮')) {
    vetoReasons.push(`短线情绪周期处于「${input.cyclePhase}」`);
    targetExposurePct = Math.min(targetExposurePct, 10);
  }
  if (typeof input.limitDownCount === 'number' && input.limitDownCount >= regPb.limitDownVetoCount) {
    vetoReasons.push(`两市跌停达 ${input.limitDownCount} 只（恐慌杀跌）`);
    targetExposurePct = 0;
  }
  if (typeof input.sealRatePct === 'number' && input.sealRatePct > 0 && input.sealRatePct < regPb.minSealRatePct) {
    vetoReasons.push(`涨停封板率仅 ${input.sealRatePct}%（炸板风险高）`);
    targetExposurePct = Math.min(targetExposurePct, 15);
  }
  if (input.breadthAdvancePct !== null && input.breadthAdvancePct < regPb.minBreadthPct) {
    vetoReasons.push(`全市场上涨广度仅 ${input.breadthAdvancePct.toFixed(0)}%（赚钱效应不足）`);
    targetExposurePct = Math.min(targetExposurePct, 15);
  }
  if (
    typeof input.usdcnhChangePct === 'number' &&
    input.usdcnhChangePct >= 0.45 &&
    typeof input.a50ChangePct === 'number' &&
    input.a50ChangePct <= -0.8
  ) {
    vetoReasons.push(
      `离岸人民币走弱(+${input.usdcnhChangePct.toFixed(2)}%)共振A50下跌(${input.a50ChangePct.toFixed(2)}%)`
    );
    targetExposurePct = Math.min(targetExposurePct, 18);
  }

  if (vetoReasons.length > 0 || targetExposurePct <= 0) {
    return {
      regimeLabel: '空仓防御体制',
      targetExposurePct,
      allowNewEntry: false,
      vetoReasons,
      maxPositions: 4,
      maxBuysPerDay: 0,
      maxEtfWeightPct: 20,
      maxStockWeightPct: 12,
      stopLossPct: 4.5,
      trailingTriggerPct: 5.0,
      trailingDropPct: 2.5,
      maxChasePct: 4.0,
      minEntryScore: 78,
    };
  }

  const warRoomCap =
    input.warRoomDirective === 'WAIT_AND_SEE'
      ? 30
      : input.warRoomDirective === 'TAKE_PROFIT_TRIM'
        ? 42
        : 100;

  const breadthStrong = input.breadthAdvancePct === null || input.breadthAdvancePct >= 52;
  if (
    warRoomCap > 42 &&
    input.cautionLevel === 'safe' &&
    ((input.cyclePhase?.includes('主升') && input.resonanceScore >= 62 && breadthStrong) ||
      (input.resonanceScore >= 72 && (input.breadthAdvancePct ?? 50) >= 58))
  ) {
    return {
      regimeLabel: '主升共振强攻（可满仓）',
      targetExposurePct: Math.min(100, warRoomCap),
      allowNewEntry: true,
      vetoReasons,
      maxPositions: 15,
      maxBuysPerDay: 9,
      maxEtfWeightPct: 35,
      maxStockWeightPct: 16,
      stopLossPct: 7.0,
      trailingTriggerPct: 8.0,
      trailingDropPct: 4.2,
      maxChasePct: 8.5,
      minEntryScore: 70,
    };
  }

  if (
    warRoomCap <= 42 ||
    input.cautionLevel === 'caution' ||
    input.cyclePhase?.includes('分歧')
  ) {
    return {
      regimeLabel:
        input.warRoomDirective === 'WAIT_AND_SEE'
          ? '四阵营轻仓观望'
          : input.warRoomDirective === 'TAKE_PROFIT_TRIM'
            ? '四阵营逢高兑现'
            : '震荡分化试探',
      targetExposurePct: Math.min(48, warRoomCap),
      allowNewEntry: true,
      vetoReasons,
      maxPositions: 6,
      maxBuysPerDay: 4,
      maxEtfWeightPct: 18,
      maxStockWeightPct: 9,
      stopLossPct: 4.8,
      trailingTriggerPct: 5.5,
      trailingDropPct: 2.8,
      maxChasePct: 5.2,
      minEntryScore: 75,
    };
  }

  return {
    regimeLabel: '标准趋势配置',
    targetExposurePct: Math.min(74, warRoomCap),
    allowNewEntry: true,
    vetoReasons,
    maxPositions: 10,
    maxBuysPerDay: 6,
    maxEtfWeightPct: 24,
    maxStockWeightPct: 12,
    stopLossPct: 5.5,
    trailingTriggerPct: 6.5,
    trailingDropPct: 3.5,
    maxChasePct: 6.0,
    minEntryScore: 73,
  };
}

function computeConvictionAllocation(
  cand: ScoredCandidate,
  regime: AutonomousRegime,
  sparePct: number,
  existingWeight: number,
  kellyMult = 1.0
): { allocPct: number; tierLabel: string } {
  let baseSlicePct: number;
  let tierLabel: string;

  if (cand.score >= 85 && regime.targetExposurePct >= 70) {
    // 极看好狙击重仓：单票最高 35%~45%，首笔直接切入 24%~36%
    baseSlicePct =
      cand.assetType === 'etf'
        ? Math.min(40, 28 + Math.max(0, cand.score - 85) * 0.9)
        : Math.min(36, 24 + Math.max(0, cand.score - 85) * 0.9);
    tierLabel = 'SS级重仓狙击';
  } else if (cand.isStealthSleeper) {
    // Dedicated balanced stealth sleeper allocation (7% ~ 12% across multi-stock basket)
    baseSlicePct = Math.min(14, 8 + Math.max(0, cand.score - 74) * 0.55);
    tierLabel = '冷门潜伏主仓';
  } else if (cand.score >= 80) {
    baseSlicePct = cand.assetType === 'etf' ? 16 : 12;
    tierLabel = 'S级强主干仓';
  } else if (cand.score >= 75) {
    baseSlicePct = cand.assetType === 'etf' ? 10 : 7.5;
    tierLabel = 'A级趋势短攻';
  } else {
    baseSlicePct = cand.assetType === 'etf' ? 6 : 4.8;
    tierLabel = 'B级短线机动仓';
  }

  let targetSlicePct = baseSlicePct * Math.max(0.55, Math.min(1.15, kellyMult));
  if (regime.regimeLabel === '震荡分化试探') {
    targetSlicePct = Math.min(targetSlicePct, cand.score >= 85 ? 16 : cand.assetType === 'etf' ? 10 : 7);
  }

  const maxWeight =
    cand.score >= 85 && regime.targetExposurePct >= 70
      ? cand.assetType === 'etf'
        ? 45
        : cand.score >= 90
          ? 42
          : 38
      : cand.assetType === 'etf'
        ? regime.maxEtfWeightPct
        : regime.maxStockWeightPct;
  const allocPct = Math.max(
    0,
    Math.min(targetSlicePct, sparePct, maxWeight - existingWeight)
  );
  return { allocPct: Number(allocPct.toFixed(1)), tierLabel };
}

function scoreCandidates(
  input: TraderTelemetryInput,
  regime: AutonomousRegime,
  account: PaperAccountSummary,
  soldTodaySet: Set<string>
): ScoredCandidate[] {
  const pb = getStrategyPlaybook().active;
  const etfW = pb.aShareEtf;
  const stkW = pb.aShareStock;
  const aMult = pb.marketMultipliers.A;
  const flowW = aMult?.flowOrVolScale ?? 1;
  const momW = aMult?.momentumScale ?? 1;
  const trendW = aMult?.trendScale ?? 1;
  const macW = aMult?.macroOrNewsScale ?? 1;

  const sectorBonusSet = new Set(input.topInflowSectors.slice(0, 6));
  const streakMap = new Map<string, QuantSectorStreakItem>(
    (input.sectorStreaks ?? []).map((s) => [s.name, s])
  );
  const candidates: ScoredCandidate[] = [];

  for (const etf of input.etfCandidates) {
    if (!Number.isFinite(etf.price) || etf.price <= 0) continue;
    if (soldTodaySet.has(etf.tsCode)) continue;
    const limitPct = getLimitPct(etf.code, etf.name, 'etf');
    if (etf.changePct >= limitPct - 0.2 || etf.changePct <= -limitPct + 0.2) continue;

    const existing = account.positions.find((p) => p.tsCode === etf.tsCode);
    const curWeight =
      existing && account.totalAssets > 0
        ? ((existing.shares * etf.price) / account.totalAssets) * 100
        : 0;
    if (curWeight >= regime.maxEtfWeightPct - 2) continue;

    let score = etfW.baseScore;
    let etfFlow = 0;
    let etfMom = 0;
    let etfMacro = 0;
    if (etf.volumeRatio >= 1.2) {
      etfFlow += Math.min(etfW.volumeRatioCap, (etf.volumeRatio - 1.0) * etfW.volumeRatioMult) * flowW;
    }
    if (etf.signalLevel === 'ALERT') etfFlow += etfW.alertBonus * flowW;
    else if (etf.signalLevel === 'WATCH') etfFlow += etfW.watchBonus * flowW;

    if (etf.changePct >= 0.15 && etf.changePct <= 2.6) etfMom += etfW.sweetSpotBonus * momW;
    else if (etf.changePct < -0.8 && etf.volumeRatio < 1.5) etfMom += etfW.weakPullbackPenalty;
    else if (etf.changePct > regime.maxChasePct) etfMom += etfW.chasePenalty;

    if (input.resonanceScore >= 60) etfMacro += etfW.resonanceBonus * macW;
    score += etfFlow + etfMom + etfMacro;

    candidates.push({
      tsCode: etf.tsCode,
      name: etf.name,
      assetType: 'etf',
      sector: etf.indexName || etf.tier,
      price: etf.price,
      changePct: etf.changePct,
      score: Math.round(score),
      strategyId: classifyAShareSleeve({
        changePct: etf.changePct,
        volumeRatio: etf.volumeRatio,
        score: Math.round(score),
      }),
      reason: `宽基核心：量比${etf.volumeRatio.toFixed(2)}x (${
        etf.signalLevel === 'ALERT' ? '放量护盘警报' : etf.indexName
      })`,
      factorSnapshot: {
        trendScore: 0,
        momentumScore: Number(etfMom.toFixed(1)),
        flowOrVolScore: Number(etfFlow.toFixed(1)),
        macroOrNewsScore: Number(etfMacro.toFixed(1)),
        regimeLabel: regime.regimeLabel,
        scoreTotal: Math.round(score),
      },
    });
  }

  // Deduplicate candidates by tsCode, merging Stealth Sleeper traits so a ticker appears once
  const mergedStockMap = new Map<string, QuantStockCandidate>();
  for (const st of input.stockCandidates) {
    if (!st?.tsCode) continue;
    const prev = mergedStockMap.get(st.tsCode);
    if (!prev) {
      mergedStockMap.set(st.tsCode, st);
    } else {
      mergedStockMap.set(st.tsCode, {
        ...prev,
        ...st,
        isStealthSleeper: Boolean(prev.isStealthSleeper || st.isStealthSleeper),
        hasExplosiveGene60d: Boolean(prev.hasExplosiveGene60d || st.hasExplosiveGene60d),
        stealthScore:
          typeof prev.stealthScore === 'number' || typeof st.stealthScore === 'number'
            ? Math.max(prev.stealthScore ?? 0, st.stealthScore ?? 0)
            : undefined,
        sourceTag: prev.sourceTag.includes('冷门') ? prev.sourceTag : st.sourceTag,
      });
    }
  }

  for (const st of mergedStockMap.values()) {
    if (!Number.isFinite(st.price) || st.price <= 0) continue;
    if (st.name.includes('ST')) continue;
    if (soldTodaySet.has(st.tsCode)) continue;

    const limitPct = getLimitPct(st.code, st.name, 'stock');
    if (st.changePct >= limitPct - 0.35 || st.changePct <= -limitPct + 0.35) continue;
    const boardChaseCap =
      limitPct >= 20 ? Math.min(11.5, regime.maxChasePct * 1.75) : regime.maxChasePct;
    if (st.changePct > boardChaseCap) continue; // strict board-aware anti-chase veto

    const existing = account.positions.find((p) => p.tsCode === st.tsCode);
    const curWeight =
      existing && account.totalAssets > 0
        ? ((existing.shares * st.price) / account.totalAssets) * 100
        : 0;
    if (curWeight >= regime.maxStockWeightPct - 2) continue;

    let score = stkW.baseScore;
    let stFlow = 0;
    let stTrend = 0;
    let stMom = 0;
    let stMacro = 0;
    let reason = `主线强股：${st.sourceTag} · 主力+${st.mainNetYi.toFixed(2)}亿 · ${st.sector}`;
    const streak = streakMap.get(st.sector);

    if (st.isStealthSleeper) {
      // Stealth Pre-Breakout Sleeper Scoring: rewards flat/suppressed price + heavy dark-pool absorption + agile cap
      score = (st.stealthScore ?? 72) + (st.hasExplosiveGene60d ? 5 : 0);
      stFlow = score - stkW.baseScore;
      if (streak && streak.streakDays >= 1) stTrend += 4 * trendW;
      score += stTrend;
      reason = `冷门潜伏胚子：暗买净比+${(st.mainNetRatioPct ?? 0).toFixed(1)}% · 量比${(st.volumeRatio ?? 1.5).toFixed(2)}x · 流通${(st.circMvYi ?? 50).toFixed(0)}亿 (${st.sector})`;
    } else {
      if (st.mainNetYi > 0.25) {
        stFlow += Math.min(stkW.mainNetCap, Math.sqrt(st.mainNetYi) * stkW.mainNetSqrtMult) * flowW;
      } else {
        stFlow += stkW.noMainFlowPenalty;
      }
      if (st.superLargeYi > 0.35) {
        stFlow += Math.min(stkW.superLargeCap, st.superLargeYi * stkW.superLargeMult) * flowW;
      }
      if (st.sourceTag.includes('龙虎榜')) {
        stFlow += stkW.lhbBonus * flowW;
      }

      if (streak && streak.streakDays >= 2) {
        stTrend += Math.min(stkW.streakCap, streak.streakDays * stkW.streakPerDayMult + stkW.streakBaseBonus) * trendW;
      } else if (sectorBonusSet.has(st.sector)) {
        stTrend += stkW.topSectorBonus * trendW;
      }

      if (st.changePct >= 0.5 && st.changePct <= Math.min(5.2, boardChaseCap)) {
        stMom += stkW.sweetSpotBonus * momW;
      } else if (st.changePct <= -2.5) {
        stMom += stkW.sharpDropPenalty; // No falling-knife momentum entry on sharp selloffs
      } else if (st.changePct < -1.2) {
        stMom += stkW.mildDropPenalty;
      }
      score += stFlow + stTrend + stMom;
      reason = `主线强股：${st.sourceTag} · 主力+${st.mainNetYi.toFixed(2)}亿 · ${st.sector}${
        streak && streak.streakDays >= 2 ? `(${streak.streakDays}连买)` : ''
      }`;
    }

    const newsCheck = evaluateStockNewsImpact(
      st.name,
      st.code,
      st.sector,
      input.newsItems ?? []
    );
    if (newsCheck.vetoReason) {
      continue; // Instant black-swan rejection from live news alerts
    }
    if (newsCheck.catalystBonus > 0 && newsCheck.catalystNote) {
      stMacro += newsCheck.catalystBonus * macW;
      score += stMacro;
      reason = `${reason} · ${newsCheck.catalystNote}`;
    }

    // National Team Holdings x Main-Force Resonance & LHB Seat-Gene Alpha Adjustment
    if (st.isNationalTeamHeld && st.mainNetYi > 0) {
      score += 5;
      reason = `${reason} · 国家队重仓共振`;
    }
    if (st.lhbArchetype === 'INST_MAIN') {
      score += 6;
      reason = `${reason} · 龙虎榜机构合力`;
    } else if (st.lhbArchetype === 'HOT_MONEY') {
      score += 3;
      reason = `${reason} · 游资动量`;
    } else if (st.lhbArchetype === 'QUANT_CHURN') {
      score -= 8;
      reason = `${reason} · 警惕量化一日游`;
    } else if (st.lhbArchetype === 'RETAIL_BAGHOLD') {
      score -= 10;
      reason = `${reason} · 警惕高位派发`;
    }

    candidates.push({
      tsCode: st.tsCode,
      name: st.name,
      assetType: 'stock',
      sector: st.sector,
      price: st.price,
      changePct: st.changePct,
      score: Math.round(score),
      strategyId: classifyAShareSleeve({
        isStealthSleeper: st.isStealthSleeper,
        changePct: st.changePct,
        volumeRatio: st.volumeRatio,
        score: Math.round(score),
      }),
      reason,
      isStealthSleeper: st.isStealthSleeper,
      factorSnapshot: {
        trendScore: Number(stTrend.toFixed(1)),
        momentumScore: Number(stMom.toFixed(1)),
        flowOrVolScore: Number(stFlow.toFixed(1)),
        macroOrNewsScore: Number(stMacro.toFixed(1)),
        regimeLabel: regime.regimeLabel,
        scoreTotal: Math.round(score),
      },
    });
  }

  return candidates.sort((a, b) => b.score - a.score);
}

/**
 * Executes one disciplined 5-Gate Wall Street Quant PM cycle:
 * Gate 1: Intraday session timing window (avoids opening 12m & closing 5m noise).
 * Gate 2: Macro / Sentiment / FX veto -> freely stays 100% cash when odds are poor.
 * Gate 3: Existing T+1 position stop-loss, trailing take-profit, & deleveraging audit.
 * Gate 4: Strict multi-factor scoring (>= 74 entry bar) + daily churn cap (<= 2 buys/day).
 * Gate 5: Server-side 25-day K-line MA10/MA20 structure check on finalist before fill.
 */
export async function runWallStreetQuantCycle(
  baseAccount: PaperAccountState,
  quotesMap: Map<string, LiveQuoteSnapshot>,
  input: TraderTelemetryInput
): Promise<{ summary: PaperAccountSummary; executedCount: number }> {
  let account: PaperAccountState = repricePaperAccount(baseAccount, quotesMap);
  const matchedOrders = matchPendingPaperOrders(account, quotesMap);
  account = matchedOrders.account;
  const bjMins = getBeijingMinutesOfDay();
  const inContinuousAuctionHours =
    (bjMins >= 9 * 60 + 30 && bjMins <= 11 * 60 + 30) ||
    (bjMins >= 13 * 60 && bjMins <= 15 * 60);
  if (!input.force && (!isAShareTradingSession() || !inContinuousAuctionHours)) {
    return { summary: repricePaperAccount(account, quotesMap), executedCount: matchedOrders.filledCount };
  }
  const today = getShanghaiDateStr();
  const sleeves = account.strategySleeves ?? createDefaultStrategySleeves();

  const pbStore = getStrategyPlaybook();
  const pbActive = pbStore.active;
  const exitCalA = pbActive.exitCalibrations.A;
  const evoBefore = syncAShareEvolution(account);
  const evoMutIdBefore = evoBefore.evolutionHistory[0]?.id ?? null;

  // Institutional Online Bandit Multi-Strategy Pod Router for A-Share
  const aRouterRegime: RouterMacroRegime =
    input.cautionLevel === 'evacuate' || input.cyclePhase?.includes('退潮')
      ? 'RISK_OFF'
      : input.resonanceScore >= 65 && (input.breadthAdvancePct ?? 50) >= 55
        ? 'TREND'
        : 'CHOP';
  const aClosedSamples = account.trades
    .filter((t) => typeof t.realizedPnl === 'number')
    .slice(0, 80)
    .map((t) => ({
      strategyId: t.strategyId ?? 'trend_cta',
      realizedPnlRmb: t.realizedPnl ?? 0,
      rMultiple: t.rMultiple ?? null,
    }));
  const aBanditRouting = computeBanditPodRouting({
    trades: aClosedSamples,
    regime: aRouterRegime,
    scorecard: pbActive.factorScorecards?.A,
  });

  const rawRegime = evaluateAutonomousRegime(input);
  const kellyMultPre = Math.max(0.55, Math.min(1.15, baseAccount.kellyMultiplier ?? 1.0));
  const evoAdjustedEntry = Math.min(
    86,
    Math.max(66, rawRegime.minEntryScore + evoBefore.minScoreDelta + evoBefore.longPenalty)
  );
  const baseWithEvo: AutonomousRegime =
    evoAdjustedEntry !== rawRegime.minEntryScore
      ? { ...rawRegime, minEntryScore: evoAdjustedEntry }
      : rawRegime;
  const regime: AutonomousRegime =
    kellyMultPre < 0.72 && baseWithEvo.targetExposurePct > 25
      ? {
          ...baseWithEvo,
          regimeLabel: `${baseWithEvo.regimeLabel} · 连亏缩仓防守`,
          targetExposurePct: 25,
          maxPositions: Math.min(3, baseWithEvo.maxPositions),
          minEntryScore: Math.max(baseWithEvo.minEntryScore, 78),
        }
      : baseWithEvo;
  const preSummary = repricePaperAccount(account, quotesMap);
  const killCheck = evaluateAShareKillSwitch(preSummary);
  if (killCheck.triggered) {
    regime.allowNewEntry = false;
    regime.vetoReasons.unshift(killCheck.reason ?? '组合回撤熔断保护');
    if (account.riskControls && !account.riskControls.killSwitchActive) {
      account.riskControls.killSwitchActive = true;
      account.riskControls.killSwitchReason = killCheck.reason;
    }
  }

  account = appendDecisionLog(account, {
    tag: 'MACRO',
    title: regime.allowNewEntry
      ? `AI 自适应 · ${regime.regimeLabel}（目标总仓上限 ${regime.targetExposurePct}%）`
      : `AI 自适应 · ${regime.regimeLabel}（上限 ${regime.targetExposurePct}%）`,
    detail: regime.allowNewEntry
      ? `情绪「${input.cyclePhase ?? '观察中'}」· 共振分 ${input.resonanceScore} · 上涨广度 ${
          input.breadthAdvancePct !== null ? `${input.breadthAdvancePct.toFixed(0)}%` : '--'
        } → 当前仓位 ${preSummary.positionRatioPct}%，AI 自主在 0% 空仓至 ${regime.targetExposurePct}% 上限间动态调仓。`
      : `一票否决项：${regime.vetoReasons.join('；')} → 当前仓位 ${preSummary.positionRatioPct}%，禁止新开高风险头寸。`,
    tone: !regime.allowNewEntry
      ? 'emerald'
      : input.cautionLevel === 'caution'
        ? 'amber'
        : 'indigo',
  });

  let executedCount = matchedOrders.filledCount;
  let runningMarketValue = preSummary.marketValue;

  // Gate 3: Audit existing sellable AI positions (Manual positions are hands-off for AI; only user's own Bracket SL/TP applies)
  for (const pos of preSummary.positions) {
    if (isManualOwnedPosition(pos)) continue;
    const sellable = getSellableShares(pos, preSummary.todayDate);
    if (sellable <= 0) continue;
    const runningPositionRatioPct =
      preSummary.totalAssets > 0 ? (runningMarketValue / preSummary.totalAssets) * 100 : 0;

    const pnlPct =
      pos.avgCost > 0 ? ((pos.lastPrice - pos.avgCost) / pos.avgCost) * 100 : 0;
    const peakPnlPct =
      pos.avgCost > 0 ? ((pos.peakPrice - pos.avgCost) / pos.avgCost) * 100 : 0;
    const drawdownFromPeakPct =
      pos.peakPrice > 0
        ? ((pos.peakPrice - pos.lastPrice) / pos.peakPrice) * 100
        : 0;

    const isStealthHolding = pos.entryReason.includes('冷门潜伏');
    const calStop = (pos.stopLossPct || pbActive.aShareRegime.defaultStopLossPct) + (exitCalA?.stopLossAdjustPct ?? 0);
    const calTrailDrop = Math.max(
      1.6,
      (pos.trailingDropPct || pbActive.aShareRegime.defaultTrailingDropPct) +
        (exitCalA?.trailingDropAdjustPct ?? 0)
    );
    const effStopPct = isStealthHolding
      ? Math.max(calStop, 7.5)
      : Math.max(3.2, Math.min(calStop, 6.0));
    const effTrailTrigger = isStealthHolding
      ? Math.max(regime.trailingTriggerPct, 14.0)
      : Math.min(regime.trailingTriggerPct, 4.2);

    let sellReason: string | null = null;
    let sellRatio = 1;
    const limitPct = getLimitPct(pos.code, pos.name, pos.assetType);
    const tSurgeBar = limitPct >= 20 ? 3.8 : pos.assetType === 'etf' ? 1.6 : 2.3;
    const pulseTrailDrop = Math.max(1.0, (limitPct >= 20 ? 2.0 : pos.assetType === 'etf' ? 1.0 : 1.4) + (exitCalA?.trailingDropAdjustPct ?? 0) * 0.5);

    const newsExit = evaluateStockNewsImpact(
      pos.name,
      pos.code,
      pos.sector,
      input.newsItems ?? []
    );

    if (newsExit.vetoReason) {
      sellReason = newsExit.vetoReason;
    } else if (pnlPct <= -effStopPct) {
      sellReason = `触发硬止损线（浮亏 ${pnlPct.toFixed(2)}% ≤ -${effStopPct.toFixed(1)}%），果断斩仓止损`;
    } else if (
      !isStealthHolding &&
      ((peakPnlPct >= 3.2 && drawdownFromPeakPct >= pulseTrailDrop) ||
        (pnlPct >= 2.8 && pos.changePct <= -0.8 && drawdownFromPeakPct >= 0.9))
    ) {
      sellReason = `[A股短线脉冲止盈] 隔日/波段获利兑现（峰值 +${peakPnlPct.toFixed(1)}% 回撤 ${drawdownFromPeakPct.toFixed(1)}%），即刻换股追击新热点`;
    } else if (
      peakPnlPct >= effTrailTrigger &&
      drawdownFromPeakPct >= calTrailDrop
    ) {
      sellReason = `触发移动止盈（峰值盈利+${peakPnlPct.toFixed(1)}%，回撤 ${drawdownFromPeakPct.toFixed(1)}% ≥ 阈值 ${calTrailDrop.toFixed(1)}%），锁住战果`;
    } else if (
      !isStealthHolding &&
      !regime.allowNewEntry &&
      runningPositionRatioPct > regime.targetExposurePct + 8
    ) {
      sellReason = `市场进入空仓防御体制（${regime.vetoReasons[0] ?? '风控收紧'}），主动落袋降仓`;
      sellRatio = regime.targetExposurePct === 0 ? 1 : 0.5;
    } else if (
      !isStealthHolding &&
      (pnlPct <= -1.4 || (pos.changePct <= -1.3 && pnlPct <= -0.3))
    ) {
      const liveTrend = await fetchDailyTrendCheck(pos.tsCode, pos.lastPrice);
      if (liveTrend && !liveTrend.trendOk) {
        sellRatio = pnlPct <= -2.2 ? 1 : 0.5;
        sellReason = `[分时破位快退] 日K与分时走弱 ${liveTrend.note}（日内 ${pos.changePct.toFixed(1)}% · 浮亏 ${pnlPct.toFixed(1)}%），不等深套先行${sellRatio === 1 ? '全清' : '减半'}换强`;
      }
    }

    if (
      !sellReason &&
      sellable >= 200 &&
      pos.changePct >= tSurgeBar * 0.85 &&
      (pnlPct >= 0.5 || pnlPct <= -1.8) &&
      !preSummary.trades.some((t) => t.date === today && t.side === 'SELL' && t.tsCode === pos.tsCode)
    ) {
      // Active A-share T+1 Positive-T High-Sell (profit-lock T or cost-reduction rescue bounce T)
      sellReason =
        pnlPct <= -1.8
          ? `[盘中正T·反弹减亏] 昨日被套仓位急拉 +${pos.changePct.toFixed(2)}%，先高抛 40% 等回落接回降成本`
          : `[盘中正T·高抛落袋] 昨日底仓今日急拉 +${pos.changePct.toFixed(2)}%（浮盈 +${pnlPct.toFixed(1)}%），先抛 40% 等回踩接回降成本`;
      sellRatio = 0.4;
    }

    if (sellReason) {
      const reqShares =
        sellRatio < 1
          ? Math.max(100, Math.floor((sellable * sellRatio) / 100) * 100)
          : sellable;
      const res = executePaperOrder({
        account,
        actor: 'AI',
        side: 'SELL',
        tsCode: pos.tsCode,
        name: pos.name,
        price: pos.lastPrice,
        changePct: pos.changePct,
        requestedShares: Math.min(sellable, reqShares),
        reason: sellReason,
      });
      if (res.ok && res.fill) {
        account = res.account;
        executedCount += 1;
        runningMarketValue = Math.max(0, runningMarketValue - res.fill.shares * pos.lastPrice);
        account = appendDecisionLog(account, {
          tag: 'RISK',
          title: `风控卖出 ${pos.name} ${res.fill.shares}股 @ ¥${res.fill.price.toFixed(3)}`,
          detail: `${sellReason}；实现盈亏 ${(res.fill.realizedPnl ?? 0) >= 0 ? '+' : ''}¥${(res.fill.realizedPnl ?? 0).toFixed(2)}。`,
          tone: (res.fill.realizedPnl ?? 0) >= 0 ? 'rose' : 'emerald',
        });
      }
    }
  }

  // Gate 1 & Gate 2 & Gate 4: Evaluate new entries ONLY if inside stable continuous trading window
  const midSummary = repricePaperAccount(account, quotesMap);
  const inNoisyWindow =
    !input.force &&
    (bjMins < 9 * 60 + 42 ||
      (bjMins > 11 * 60 + 30 && bjMins < 13 * 60) ||
      bjMins >= 14 * 60 + 55);

  const todayBuyCount = midSummary.trades.filter(
    (t) => t.date === today && t.side === 'BUY' && t.actor === 'AI'
  ).length;
  const soldTodaySet = new Set(
    midSummary.trades
      .filter((t) => t.date === today && t.side === 'SELL' && !t.reason.includes('正T'))
      .map((t) => t.tsCode)
  );
  // Allow positive-T buyback once today if price dipped >= 0.6%~1.2% below intraday T-sell price.
  // Because `trades` is newest-first, ignore T-sells already paired with a subsequent `正T低吸` buyback.
  const tSellPriceMap = new Map<string, number>();
  const completedTSyms = new Set<string>();
  for (const t of midSummary.trades) {
    if (t.date !== today) continue;
    if (t.side === 'BUY' && t.reason.includes('正T低吸')) {
      completedTSyms.add(t.tsCode);
      soldTodaySet.add(t.tsCode);
    } else if (
      t.side === 'SELL' &&
      t.reason.includes('正T') &&
      !completedTSyms.has(t.tsCode) &&
      !tSellPriceMap.has(t.tsCode)
    ) {
      tSellPriceMap.set(t.tsCode, t.price);
    }
  }

  // Ensure held positions eligible for intraday Positive-T dip buyback stay in candidate pool
  const buybackInput: TraderTelemetryInput = {
    ...input,
    stockCandidates: [...(input.stockCandidates ?? [])],
    etfCandidates: [...(input.etfCandidates ?? [])],
  };
  for (const tsCode of tSellPriceMap.keys()) {
    const heldPos = midSummary.positions.find((p) => p.tsCode === tsCode);
    if (!heldPos) continue;
    if (
      heldPos.assetType === 'etf' &&
      !buybackInput.etfCandidates.some((e) => e.tsCode === tsCode)
    ) {
      buybackInput.etfCandidates.push({
        tsCode: heldPos.tsCode,
        code: heldPos.code,
        name: heldPos.name,
        indexName: heldPos.sector || heldPos.name,
        tier: '核心主力',
        price: heldPos.lastPrice,
        changePct: heldPos.changePct,
        volumeRatio: 1.4,
        signalLevel: 'WATCH',
      });
    } else if (
      heldPos.assetType === 'stock' &&
      !buybackInput.stockCandidates.some((s) => s.tsCode === tsCode)
    ) {
      buybackInput.stockCandidates.push({
        tsCode: heldPos.tsCode,
        code: heldPos.code,
        name: heldPos.name,
        sector: heldPos.sector,
        price: heldPos.lastPrice,
        changePct: heldPos.changePct,
        mainNetYi: 0.4,
        superLargeYi: 0.2,
        sourceTag: '正T回踩接回池',
      });
    }
  }

  const scored = scoreCandidates(buybackInput, regime, midSummary, soldTodaySet);
  const topPreview = scored
    .slice(0, 3)
    .map((c) => `${c.name}(${c.score}分)`)
    .join(' / ');

  if (topPreview) {
    account = appendDecisionLog(account, {
      tag: 'SCAN',
      title: `严选雷达 Top3（开仓门槛 ${regime.minEntryScore}分）`,
      detail: `${topPreview}；严格过滤追高（>${regime.maxChasePct}%）与弱势分流品种。`,
      tone: 'slate',
    });
  }

  // Gate 3.5: Smart Weak-to-Strong T+1 Reallocation (卖出滞涨弱势昨日底仓 → 加仓主升强股)
  let postSwapSummary = repricePaperAccount(account, quotesMap);
  const scoreMapByCode = new Map(scored.map((c) => [c.tsCode, c]));
  const sniperSignalsCount = scored.filter(
    (c) => c.score >= 85 && !evoBefore.blockedSymbols[c.tsCode]
  ).length;
  const effectiveMaxPositions =
    sniperSignalsCount >= 1 && regime.targetExposurePct >= 70
      ? 4
      : regime.maxPositions;
  const bestReallocTarget = scored.find(
    (c) =>
      c.score >= Math.max(regime.minEntryScore, 78) &&
      !evoBefore.blockedSymbols[c.tsCode] &&
      !tSellPriceMap.has(c.tsCode)
  );
  const preSparePct = regime.targetExposurePct - postSwapSummary.positionRatioPct;
  if (
    regime.allowNewEntry &&
    !inNoisyWindow &&
    bestReallocTarget &&
    (preSparePct < 10 || postSwapSummary.positions.length >= effectiveMaxPositions)
  ) {
    const weakHoldings = postSwapSummary.positions
      .filter((p) => {
        if (isManualOwnedPosition(p)) return false;
        if (p.tsCode === bestReallocTarget.tsCode) return false;
        if (getSellableShares(p, postSwapSummary.todayDate) < 100) return false;
        const pPnl = p.avgCost > 0 ? ((p.lastPrice - p.avgCost) / p.avgCost) * 100 : 0;
        const curSc = scoreMapByCode.get(p.tsCode)?.score ?? 45;
        return curSc <= bestReallocTarget.score - 16 && pPnl >= -4.5 && pPnl <= 2.8;
      })
      .sort((a, b) => (scoreMapByCode.get(a.tsCode)?.score ?? 45) - (scoreMapByCode.get(b.tsCode)?.score ?? 45));

    const weakPos = weakHoldings[0];
    if (weakPos) {
      const sellableQty = getSellableShares(weakPos, postSwapSummary.todayDate);
      const swapShares =
        postSwapSummary.positions.length >= effectiveMaxPositions
          ? sellableQty
          : Math.max(100, Math.floor((sellableQty * 0.6) / 100) * 100);
      const weakSc = scoreMapByCode.get(weakPos.tsCode)?.score ?? 45;
      const swapReason = `[智能调仓·换强加码] 卖出弱势滞涨 ${weakPos.name}(${weakSc}分) → 释放资金加仓强主线 ${bestReallocTarget.name}(${bestReallocTarget.score}分)`;
      const swRes = executePaperOrder({
        account,
        actor: 'AI',
        side: 'SELL',
        tsCode: weakPos.tsCode,
        name: weakPos.name,
        price: weakPos.lastPrice,
        changePct: weakPos.changePct,
        requestedShares: Math.min(sellableQty, swapShares),
        reason: swapReason,
      });
      if (swRes.ok && swRes.fill) {
        account = swRes.account;
        executedCount += 1;
        soldTodaySet.add(weakPos.tsCode);
        account = appendDecisionLog(account, {
          tag: 'ORDER',
          title: `智能调仓卖出 ${weakPos.name} ${swRes.fill.shares}股 → 同日切换强龙`,
          detail: `${swapReason}；实现盈亏 ${(swRes.fill.realizedPnl ?? 0) >= 0 ? '+' : ''}¥${(swRes.fill.realizedPnl ?? 0).toFixed(2)}。`,
          tone: (swRes.fill.realizedPnl ?? 0) >= 0 ? 'rose' : 'amber',
        });
        postSwapSummary = repricePaperAccount(account, quotesMap);
      }
    }
  }

  const sleeperQualifies = (c: ScoredCandidate) =>
    Boolean(
      c.isStealthSleeper &&
        (c.score >= 85 || c.score >= Math.min(regime.minEntryScore, 72))
    );
  // Reserve 1 buy slot + 15% exposure headroom prior to 14:35 on auto cycles so afternoon Stealth Sleepers aren't crowded out
  const reserveSleeperQuota =
    !input.force &&
    regime.allowNewEntry &&
    bjMins < 14 * 60 + 35 &&
    scored.some((c) => sleeperQualifies(c));
  const effectiveMaxBuys = reserveSleeperQuota
    ? Math.max(1, regime.maxBuysPerDay - 1)
    : regime.maxBuysPerDay;
  const effectiveTargetExposurePct = reserveSleeperQuota
    ? Math.max(25, regime.targetExposurePct - 15)
    : regime.targetExposurePct;
  const sparePct = effectiveTargetExposurePct - postSwapSummary.positionRatioPct;

  let vetoOrHoldReason = '';
  if (!regime.allowNewEntry) {
    vetoOrHoldReason = `战略空仓/防御期（${regime.vetoReasons.join('；')}），现金为王、耐心等待下一波结构性机会。`;
  } else if (inNoisyWindow) {
    vetoOrHoldReason =
      bjMins < 9 * 60 + 45
        ? '早盘前 12 分钟（09:30–09:42）集合竞价余波剧烈，按纪律暂不开新仓，等待日内承接确认。'
        : '尾盘最后 5 分钟（14:55 后）波动失真，停止新开仓留现金过夜。';
  } else if (todayBuyCount >= effectiveMaxBuys) {
    vetoOrHoldReason = reserveSleeperQuota
      ? `今日已完成 ${todayBuyCount} 笔常规建仓，已为 14:35 冷门潜伏胚子预留 1 个建仓配额，暂不占用尾盘指标。`
      : `今日已完成 ${todayBuyCount} 笔主动建仓，达到当前体制单日建仓节奏上限（≤${regime.maxBuysPerDay}笔），保持纪律静待复利。`;
  } else if (sparePct < 2) {
    vetoOrHoldReason = reserveSleeperQuota
      ? `当前仓位 ${postSwapSummary.positionRatioPct}% 已达常规预留上限 ${effectiveTargetExposurePct}%，剩余 15% 现金专留 14:35 冷门潜伏突袭窗口。`
      : `当前仓位 ${postSwapSummary.positionRatioPct}% 已达本轮目标总仓上限 ${regime.targetExposurePct}%，${postSwapSummary.positionRatioPct >= 95 ? '进入满仓运行态势' : '保留现金缓冲'}。`;
  } else {
      // Separate top qualified stocks & ETFs; in >=85 Sniper Focus Mode, sort highest conviction first
      const qualifiedStocks = scored
        .filter((c) => c.assetType === 'stock' && (c.score >= regime.minEntryScore || sleeperQualifies(c)))
        .slice(0, 14);
      const qualifiedEtfs = scored
        .filter((c) => c.assetType === 'etf' && c.score >= regime.minEntryScore)
        .slice(0, 6);

      const shortlist: ScoredCandidate[] = [];
      // Prioritize intraday Positive-T dip buybacks first so T+1 cost-reduction re-entries aren't crowded out
      for (const st of qualifiedStocks) {
        if (tSellPriceMap.has(st.tsCode)) shortlist.push(st);
      }
      for (const etf of qualifiedEtfs) {
        if (tSellPriceMap.has(etf.tsCode)) shortlist.push(etf);
      }
      if (sniperSignalsCount >= 1) {
        const mergedTop = [...qualifiedStocks, ...qualifiedEtfs]
          .filter((c) => !tSellPriceMap.has(c.tsCode))
          .sort((a, b) => b.score - a.score);
        shortlist.push(...mergedTop);
      } else {
        const maxLen = Math.max(qualifiedStocks.length, qualifiedEtfs.length);
        for (let i = 0; i < maxLen; i++) {
          if (qualifiedStocks[i * 2] && !tSellPriceMap.has(qualifiedStocks[i * 2].tsCode)) {
            shortlist.push(qualifiedStocks[i * 2]);
          }
          if (qualifiedStocks[i * 2 + 1] && !tSellPriceMap.has(qualifiedStocks[i * 2 + 1].tsCode)) {
            shortlist.push(qualifiedStocks[i * 2 + 1]);
          }
          if (qualifiedEtfs[i] && !tSellPriceMap.has(qualifiedEtfs[i].tsCode)) {
            shortlist.push(qualifiedEtfs[i]);
          }
        }
      }

      const maxFillsThisCycle = Math.min(6, Math.max(1, effectiveMaxBuys - todayBuyCount));
      let runningSummary = postSwapSummary;
      let runningSparePct = sparePct;
      let buyFillsThisCycle = 0;
      let trendNote = '';
      const boughtSectorsThisCycle = new Set<string>();

      // Batch cross-sectional 18-Factor Alpha + Learned Ridge Weights + Meta-Labeling P(win) + Pre-Trade TCA on top 24 shortlist
      const trainedA = getActiveTrainedModel('A');
      const stockMetaMap = new Map(input.stockCandidates.map((s) => [s.tsCode, s]));
      const topEvalList = shortlist.slice(0, 24);
      const [topBarsList, hs300BarsA] = await Promise.all([
        Promise.all(topEvalList.map((c) => fetchEtfDailyBars(c.tsCode, 32).catch(() => []))),
        fetchEtfDailyBars('510300.SH', 32).catch(() => []),
      ]);
      const shortlistBarsMap = new Map(
        topEvalList.map((c, idx) => [c.tsCode, topBarsList[idx] ?? []])
      );
      const hs300ClosesA = hs300BarsA.map((b) => b.close);
      const shortlistAlphaMap = evaluateCrossSectionalAlpha({
        items: topEvalList
          .map((c) => {
            const bars = shortlistBarsMap.get(c.tsCode) ?? [];
            const stMeta = stockMetaMap.get(c.tsCode);
            const newsScore =
              input.newsItems && input.newsItems.length > 0
                ? evaluateStockNewsImpact(c.name, c.tsCode.split('.')[0], c.sector, input.newsItems)
                    .sentimentScore
                : 0;
            return {
              symbol: c.tsCode,
              closes: bars.map((b) => b.close),
              volumes: bars.map((b) => b.turnoverYuan ?? 0),
              changePct: c.changePct,
              flowSignal: stMeta?.mainNetRatioPct ?? c.changePct * 0.3,
              newsSentimentScore: newsScore,
              benchmarkCloses: hs300ClosesA,
              sector: c.sector,
              peTtm: stMeta?.peTtm ?? null,
              pb: stMeta?.pb ?? null,
              roePct: stMeta?.roePct ?? null,
              feeBps: 10,
              carryBps: 0,
            };
          })
          .filter((it) => it.closes.length >= 12),
        learnedWeights: trainedA?.ridge.weights,
        targetVolPct: account.riskControls?.volTargetPct ?? 18,
      });

      const aLiveSnapRows: {
        date: string;
        symbol: string;
        sector?: string;
        close: number;
        atrPct: number;
        regimeVol: number;
        features: RawFactorVector;
      }[] = [];
      const aWinProbMap = new Map<string, number>();

      for (const cand of topEvalList) {
        const rep = shortlistAlphaMap.get(cand.tsCode);
        if (!rep) continue;
        const zBoost = Math.max(-10, Math.min(10, Math.round(rep.compositeZ * 5.5)));
        cand.score = Math.max(0, Math.min(100, cand.score + zBoost));
        const stMeta = stockMetaMap.get(cand.tsCode);
        const bars = shortlistBarsMap.get(cand.tsCode) ?? [];
        const pWin = predictMetaWinProbability(trainedA?.metaLabeler, {
          absSignalZ: Math.abs(rep.compositeZ),
          atrPct: Math.max(1.0, Math.abs(cand.changePct) + 1.2),
          regimeVol: 2.2,
          directionSign: rep.compositeZ >= 0 ? 1 : -1,
          flowStrength: stMeta?.mainNetRatioPct ?? cand.changePct * 0.3,
        });
        aWinProbMap.set(cand.tsCode, pWin);
        if (cand.factorSnapshot) {
          cand.factorSnapshot.scoreTotal = cand.score;
          cand.factorSnapshot.mlWinProbability = pWin;
        }
        if (bars.length >= 15) {
          const vec = computeRawFactorVector({
            closes: bars.map((b) => b.close),
            volumes: bars.map((b) => b.turnoverYuan ?? 0),
            changePct: cand.changePct,
            flowSignal: stMeta?.mainNetRatioPct ?? cand.changePct * 0.3,
            peTtm: stMeta?.peTtm ?? null,
            pb: stMeta?.pb ?? null,
            roePct: stMeta?.roePct ?? null,
            benchmarkCloses: hs300ClosesA,
          });
          for (const fk of ALPHA_FACTOR_KEYS) {
            if (!Number.isFinite(vec[fk])) vec[fk] = 0;
          }
          aLiveSnapRows.push({
            date: runningSummary.todayDate,
            symbol: cand.tsCode,
            sector: cand.sector,
            close: cand.price,
            atrPct: 2.2,
            regimeVol: 2.2,
            features: vec,
          });
        }
      }
      if (aLiveSnapRows.length > 0) {
        recordLiveCrossSectionSnapshot('A', aLiveSnapRows);
      }
      shortlist.sort((a, b) => {
        const at = tSellPriceMap.has(a.tsCode) ? 1 : 0;
        const bt = tSellPriceMap.has(b.tsCode) ? 1 : 0;
        if (at !== bt) return bt - at;
        return b.score - a.score;
      });

      // Resolve restricted-share lock-up expiry, upcoming earnings blackout & toxic catalyst digest
      const [activeUnlockAlerts, activeEarningsSchedule, activeCatalystDigest] = await Promise.all([
        input.unlockAlerts
          ? Promise.resolve(input.unlockAlerts)
          : fetchMarketUnlockAlerts(false).then((r) => r.items).catch(() => []),
        input.earningsSchedule
          ? Promise.resolve(input.earningsSchedule)
          : fetchUpcomingEarningsSchedule(false).then((r) => r.items).catch(() => []),
        input.catalystDigest
          ? Promise.resolve(input.catalystDigest)
          : fetchEarningsCatalystDigest(false).catch(() => ({
              releases: [],
              forecasts: [],
              bearishNotices: [],
            })),
      ]);

      // Covariance-aware Ledoit-Wolf MVO portfolio weight optimizer for A-share candidates
      const mvoAssets: OptimizerAssetInput[] = [];
      for (const c of shortlist.slice(0, 12)) {
        const bars = shortlistBarsMap.get(c.tsCode) ?? [];
        if (bars.length < 8) continue;
        const dailyReturns: number[] = [];
        const datedReturns: { date: string; ret: number }[] = [];
        for (let i = 1; i < bars.length; i++) {
          const prevC = bars[i - 1].close;
          const curC = bars[i].close;
          if (prevC > 0 && curC > 0) {
            const r = Math.log(curC / prevC);
            dailyReturns.push(r);
            if (bars[i].date) datedReturns.push({ date: bars[i].date, ret: r });
          }
        }
        if (dailyReturns.length < 6) continue;
        const exPos = runningSummary.positions.find((p) => p.tsCode === c.tsCode);
        const curW =
          exPos && runningSummary.totalAssets > 0
            ? (exPos.shares * c.price) / runningSummary.totalAssets
            : 0;
        const cAlpha = shortlistAlphaMap.get(c.tsCode);
        mvoAssets.push({
          symbol: c.tsCode,
          expectedAlphaBps: cAlpha?.expectedAlphaBps ?? Math.max(25, (c.score - 60) * 6),
          currentWeight: curW,
          maxAbsWeight: (c.assetType === 'etf' ? regime.maxEtfWeightPct : regime.maxStockWeightPct) / 100,
          side: 'LONG',
          dailyReturns,
          datedReturns: datedReturns.length >= 6 ? datedReturns : undefined,
        });
      }
      const aMvoWeights =
        mvoAssets.length >= 2
          ? optimizePortfolioWeights({
              assets: mvoAssets,
              grossBudgetLimit: Math.max(0.15, effectiveTargetExposurePct / 100),
              riskAversion: 2.8,
              deadband: 0.015,
            })
          : new Map<string, number>();

      for (const cand of shortlist) {
        if (buyFillsThisCycle >= maxFillsThisCycle || runningSparePct < 2) break;
        if (evoBefore.blockedSymbols[cand.tsCode]) continue;
        if (soldTodaySet.has(cand.tsCode)) continue;

        // Pre-trade restricted-share lock-up expiry & earnings blackout veto
        if (cand.assetType === 'stock') {
          const unlockGuard = checkStockUnlockBlackout(cand.tsCode, activeUnlockAlerts);
          if (unlockGuard.blocked) {
            if (!trendNote) trendNote = unlockGuard.reason ?? `${cand.name} 触发限售股解禁排雷拦截`;
            continue;
          }
          const earningsGuard = checkEarningsBlackout(cand.tsCode, activeEarningsSchedule, 2);
          if (earningsGuard.blocked) {
            if (!trendNote) trendNote = earningsGuard.reason ?? `${cand.name} 触发财报静默窗拦截`;
            continue;
          }
          const toxicCatalystGuard = checkCatalystToxicVeto(cand.tsCode, activeCatalystDigest);
          if (toxicCatalystGuard.blocked) {
            if (!trendNote) trendNote = toxicCatalystGuard.reason ?? `${cand.name} 触发重大利空/业绩暴雷拦截`;
            continue;
          }
        }

        const priceLimitGuard = isASharePriceLimitBlocked({
          side: 'BUY',
          tsCode: cand.tsCode,
          name: cand.name,
          changePct: cand.changePct,
          assetType: cand.assetType,
        });
        if (priceLimitGuard.blocked) {
          if (!trendNote) trendNote = `${cand.name} ${priceLimitGuard.reason}`;
          continue;
        }

        const candAlpha = shortlistAlphaMap.get(cand.tsCode);
        if (candAlpha && !candAlpha.passesTCA && cand.score < 84) {
          if (!trendNote) {
            trendNote = `${cand.name} 18因子行业中性化事前TCA净预期(${candAlpha.netAlphaBps}bps)偏薄，暂不追单`;
          }
          continue;
        }
        const aWinProb = aWinProbMap.get(cand.tsCode) ?? 0.55;
        if (!tSellPriceMap.has(cand.tsCode) && aWinProb < 0.43 && cand.score < 84) {
          if (!trendNote) {
            trendNote = `${cand.name} Meta胜率估计仅 ${Math.round(aWinProb * 100)}% (<43%)，主动放弃低置信开仓`;
          }
          continue;
        }

        const isTDipCheck = tSellPriceMap.has(cand.tsCode);
        const effSleeveId: StrategySleeveId = isTDipCheck ? 'mean_reversion' : cand.strategyId;
        const sleeveCfg = sleeves[effSleeveId];
        if (sleeveCfg && !sleeveCfg.enabled) continue;

        // 人工单受保护：AI 不得向人工持仓加仓（加仓会改变人工仓成本与规模）
        if (runningSummary.positions.some((p) => p.tsCode === cand.tsCode && isManualOwnedPosition(p))) {
          continue;
        }
        const hasExisting = runningSummary.positions.some((p) => p.tsCode === cand.tsCode);
        const canAddSlot = runningSummary.positions.length < effectiveMaxPositions;
        if (!canAddSlot && !hasExisting) continue;

        const tSellPx = tSellPriceMap.get(cand.tsCode);
        const candCode = cand.tsCode.split('.')[0];
        const candLimit = getLimitPct(candCode, cand.name, cand.assetType);
        const reqBuybackFactor = candLimit >= 20 ? 0.988 : cand.assetType === 'etf' ? 0.994 : 0.992;
        if (typeof tSellPx === 'number' && cand.price > tSellPx * reqBuybackFactor) {
          continue; // Wait for board-aware intraday pullback (>= 0.6%~1.2%) before T+1 buyback
        }
        const isTDipBuyback = typeof tSellPx === 'number';
        const isWinnerPyramid =
          Boolean(hasExisting) &&
          !isTDipBuyback &&
          cand.score >= 76;
        const candReasonFull = isTDipBuyback
          ? `[正T低吸接回] 较日内高抛价 ¥${tSellPx.toFixed(2)} 回落 ${(((tSellPx - cand.price) / tSellPx) * 100).toFixed(1)}% · ${cand.reason}`
          : isWinnerPyramid
            ? `[顺势浮盈加仓] 底仓趋势延续强化 (${cand.score}分) · ${cand.reason}`
            : cand.reason;

        // Cold Stealth Sleeper Guard: prefer 14:35~14:57 late-session window on auto cycles to prevent intraday T+1 fakeouts
        if (
          cand.isStealthSleeper &&
          !input.force &&
          !(bjMins >= 14 * 60 + 35 && bjMins < 14 * 60 + 57)
        ) {
          if (!trendNote) {
            trendNote = `${cand.name} 已锁定冷门潜伏高分(${cand.score}分)，按纪律等待 14:35 尾盘确认未破位后再重仓接入防 T+1 骗炮`;
          }
          continue;
        }

        // Avoid doubling into the exact same narrow theme within a single cycle when other themes qualify
        if (
          cand.assetType === 'stock' &&
          !hasExisting &&
          boughtSectorsThisCycle.has(cand.sector) &&
          qualifiedStocks.some((other) => !boughtSectorsThisCycle.has(other.sector))
        ) {
          continue;
        }

        const trend = await fetchDailyTrendCheck(cand.tsCode, cand.price);
        if (trend && !trend.trendOk) {
          if (!trendNote) {
            trendNote = `${cand.name} 虽盘中评分达标(${cand.score}分)，但日K处于${trend.note}，已触发「不接飞刀」技术否决`;
          }
          continue;
        }
        const candTrendNote = trend ? trend.note : '盘口结构稳健';

        // Pairwise return correlation guard (rho <= 0.78) against existing A-share holdings
        if (!hasExisting && runningSummary.positions.length > 0 && cand.score < 88) {
          const cachedCandBars = shortlistBarsMap.get(cand.tsCode);
          const [candBars, ...heldBarsList] = await Promise.all([
            cachedCandBars
              ? Promise.resolve(cachedCandBars)
              : fetchEtfDailyBars(cand.tsCode, 30).catch(() => []),
            ...runningSummary.positions
              .slice(0, 8)
              .map((p) => fetchEtfDailyBars(p.tsCode, 30).catch(() => [])),
          ]);
          const heldSeries = runningSummary.positions.slice(0, 8).map((p, idx) => ({
            symbol: p.name,
            closes: (heldBarsList[idx] ?? []).map((b) => b.close),
          }));
          const corrCheck = checkPortfolioCorrelationRisk(
            candBars.map((b) => b.close),
            heldSeries,
            0.78
          );
          if (corrCheck.blocked) {
            if (!trendNote) {
              trendNote = `${cand.name} 与现有持仓「${corrCheck.correlatedSymbol}」日收益相关性高达 ${corrCheck.maxCorr.toFixed(2)}，已由相关性风控矩阵拦截`;
            }
            continue;
          }
        }

        const existing = runningSummary.positions.find((p) => p.tsCode === cand.tsCode);
        const existingWeight =
          existing && runningSummary.totalAssets > 0
            ? ((existing.shares * cand.price) / runningSummary.totalAssets) * 100
            : 0;
        const { allocPct: rawAllocPct, tierLabel } = computeConvictionAllocation(
          cand,
          regime,
          runningSparePct,
          existingWeight,
          (account.kellyMultiplier ?? 1.0) * evoBefore.leverageScale
        );
        const sleeveScale = sleeveCfg ? Math.max(0.5, Math.min(1.5, sleeveCfg.weightPct / 25)) : 1;
        const aBanditScale = aBanditRouting.allocations[effSleeveId]?.sizingMultiplier ?? 1.0;
        const rpScale = candAlpha ? candAlpha.riskParityScale : 1;
        const metaProbScale = Math.max(0.55, Math.min(1.25, 0.55 + (aWinProb - 0.5) * 2.0));
        const heuristicAllocPct = Math.round(
          rawAllocPct * sleeveScale * aBanditScale * rpScale * metaProbScale
        );
        const mvoTargetW = aMvoWeights.get(cand.tsCode);
        const mvoAllocPct =
          typeof mvoTargetW === 'number' && mvoTargetW > 0
            ? Math.max(2, Math.round(mvoTargetW * 100))
            : null;
        // Blend heuristic conviction with Ledoit-Wolf MVO covariance allocation (60% MVO / 40% conviction)
        const allocPct =
          mvoAllocPct !== null
            ? Math.min(
                cand.assetType === 'etf' ? regime.maxEtfWeightPct : regime.maxStockWeightPct,
                Math.round(mvoAllocPct * 0.6 + heuristicAllocPct * 0.4)
              )
            : heuristicAllocPct;
        const budgetYuan = (runningSummary.totalAssets * allocPct) / 100;

        // Single-sector exposure cap (<= 35% of total equity)
        if (cand.assetType === 'stock') {
          const secCap = checkSectorExposureCap({
            candidateSector: cand.sector,
            candidateBudget: budgetYuan,
            existingPositions: runningSummary.positions.map((p) => ({
              sector: p.sector,
              marketValue: p.shares * (p.lastPrice || p.avgCost),
            })),
            totalEquity: runningSummary.totalAssets,
            maxSectorWeightPct: 35,
          });
          if (secCap.blocked) {
            if (!trendNote) {
              trendNote = `${cand.name} 所属「${secCap.sector}」行业敞口将达 ${secCap.projectedWeightPct}% (>35%上限)，触发行业集中度护栏`;
            }
            continue;
          }
        }

        const minOneLotCost = Math.max(cand.price * 100 * 1.003, cand.price * 100 + 6);
        if (
          allocPct >= 2 &&
          budgetYuan >= minOneLotCost &&
          account.cash >= minOneLotCost
        ) {
          const appliedStopPct = cand.isStealthSleeper
            ? 7.5
            : Math.max(3.5, regime.stopLossPct + (exitCalA?.stopLossAdjustPct ?? 0));
          const appliedTrailPct = cand.isStealthSleeper
            ? 4.5
            : Math.max(1.8, regime.trailingDropPct + (exitCalA?.trailingDropAdjustPct ?? 0));
          const appliedFloor = sleeperQualifies(cand)
            ? Math.min(regime.minEntryScore, 72)
            : regime.minEntryScore;
          const candBarsForAdv = shortlistBarsMap.get(cand.tsCode) ?? [];
          const advSamples = candBarsForAdv
            .slice(-20)
            .map((b) => b.turnoverYuan ?? 0)
            .filter((v) => v > 0);
          const avgDailyTurnoverRmb =
            advSamples.length > 0
              ? advSamples.reduce((s, v) => s + v, 0) / advSamples.length
              : undefined;
          const fwA = evaluateMarketDataFirewall({
            symbol: cand.tsCode,
            market: 'A',
            price: cand.price,
            recentCloses: candBarsForAdv.map((b) => b.close),
          });
          if (fwA.quarantined) {
            appendDecisionLog(account, {
              tag: 'RISK',
              title: `[行情防火墙拦截] ${cand.name}(${cand.tsCode}) 已隔离`,
              detail: fwA.reason ?? '异常报价触发防火墙隔离',
              tone: 'amber',
            });
            continue;
          }
          const reconA = reconcileAShareAccount(runningSummary);
          if (reconA.aiEntryPaused) {
            appendDecisionLog(account, {
              tag: 'RISK',
              title: `[复式对账熔断] A 股账户暂停 AI 新开仓`,
              detail: reconA.diagnostics[0] ?? 'A 股账户结构恒等式不平',
              tone: 'amber',
            });
            break;
          }
          const sorRouteA = selectSmartOrderRoute({
            side: 'BUY',
            urgency: 'NORMAL_ENTRY',
            notionalRmb: budgetYuan,
            lastPrice: cand.price,
            avgDailyTurnoverRmb,
            spreadBps: cand.assetType === 'etf' ? 2.5 : 4.5,
          });
          if (sorRouteA.shouldDefer) {
            appendDecisionLog(account, {
              tag: 'RISK',
              title: `[VPIN 逆向选择保护] ${cand.name} 延迟入场`,
              detail: sorRouteA.reason,
              tone: 'amber',
            });
            continue;
          }
          const orderRes = executePaperOrder({
            account,
            actor: 'AI',
            strategyId: effSleeveId,
            orderType: sorRouteA.orderType,
            avgDailyTurnoverRmb,
            side: 'BUY',
            tsCode: cand.tsCode,
            name: cand.name,
            sector: cand.sector,
            price: cand.price,
            changePct: cand.changePct,
            budgetYuan,
            stopLossPct: appliedStopPct,
            trailingDropPct: appliedTrailPct,
            reason: `[${sleeveCfg?.label ?? '量化'}·${tierLabel}·SOR:${sorRouteA.executionAlgo}·${mvoAllocPct !== null ? 'MVO' : '自主'}定仓${allocPct}%] ${candReasonFull} · ${candTrendNote} [分:${cand.score}]`,
            entrySnapshot: isTDipBuyback ? undefined : cand.factorSnapshot,
            preserveSnapshotOnAdd: isTDipBuyback,
          });

          if (orderRes.ok && orderRes.fill) {
            orderRes.fill.arrivalPrice = cand.price;
            orderRes.fill.executionAlgo = sorRouteA.executionAlgo;
            orderRes.fill.implementationShortfallBps = computeImplementationShortfallBps({
              side: 'BUY',
              arrivalPrice: cand.price,
              execPrice: orderRes.fill.price,
            });
            orderRes.fill.makerSavedRmb =
              sorRouteA.estimatedMakerSavingBps > 0
                ? Number(((orderRes.fill.amount * sorRouteA.estimatedMakerSavingBps) / 10000).toFixed(1))
                : 0;
            account = orderRes.account;
            executedCount += 1;
            buyFillsThisCycle += 1;
            boughtSectorsThisCycle.add(cand.sector);
            runningSummary = repricePaperAccount(account, quotesMap);
            runningSparePct = effectiveTargetExposurePct - runningSummary.positionRatioPct;
            account = appendDecisionLog(account, {
              tag: 'ORDER',
              title: `${isTDipBuyback ? '[A股正T接回]' : isWinnerPyramid ? '[A股顺势加仓]' : 'AI 自主建仓'} ${cand.name} ${orderRes.fill.shares}股 (${allocPct}%·${tierLabel}) @ ¥${orderRes.fill.price.toFixed(3)}`,
              detail: `${candReasonFull} · ${candTrendNote}（评分 ${cand.score} ≥ 门槛 ${appliedFloor}，体制「${regime.regimeLabel}」自主分配约 ${allocPct}% 资金 ¥${Math.round(orderRes.fill.amount).toLocaleString('zh-CN')}），硬止损 -${appliedStopPct}% / 峰回撤 ${appliedTrailPct}% 止盈。`,
              tone: 'rose',
            });
          }
        }
      }

      if (executedCount === 0) {
        const bestScore = scored[0]?.score ?? '--';
        vetoOrHoldReason =
          trendNote ||
          `全市场最优候选仅 ${bestScore} 分（未达严选开仓门槛 ${regime.minEntryScore} 分），宁缺毋滥，继续${
            postSwapSummary.positions.length === 0 ? '保持 100% 空仓观望' : '持仓不动'
          }。`;
      }
  }

  if (executedCount === 0 && vetoOrHoldReason) {
    const emptyState = midSummary.positions.length === 0;
    account = appendDecisionLog(account, {
      tag: 'HOLD',
      title: emptyState ? '策略空仓等待中（100% 现金安全）' : '维持现有头寸静默观望',
      detail: vetoOrHoldReason,
      tone: 'slate',
    });
  }

  const aRegimeBucket = !regime.allowNewEntry
    ? 'PANIC_OFF'
    : regime.targetExposurePct >= 75
      ? 'TREND_ON'
      : 'CHOP_CAUTION';
  const evoAfter = syncAShareEvolution(account, { regimeBucket: aRegimeBucket });
  const latestMut = evoAfter.evolutionHistory[0];
  if (latestMut && latestMut.id !== evoMutIdBefore) {
    account = appendDecisionLog(account, {
      tag: 'MACRO',
      title: 'A股策略自进化触发：已自动调整实盘阈值',
      detail: `${latestMut.trigger} → ${latestMut.changes.join('；')}`,
      tone: 'amber',
    });
  }

  account.lastAutopilotAt = new Date().toISOString();
  const finalSummary = repricePaperAccount(account, quotesMap);
  return { summary: finalSummary, executedCount };
}

export interface ASharePreOpenPick {
  tsCode: string;
  name: string;
  assetType: 'etf' | 'stock';
  sector: string;
  price: number;
  changePct: number;
  score: number;
  suggestedAllocPct: number;
  tierLabel: string;
  stopLossPrice: number;
  takeProfitRefPrice: number;
  trendNote: string;
  reason: string;
}

export interface ASharePreOpenWatch {
  tsCode: string;
  name: string;
  assetType: 'etf' | 'stock';
  sector: string;
  price: number;
  changePct: number;
  score: number;
  watchKind: 'PULLBACK' | 'NEAR_SCORE' | 'TREND_WAIT' | 'QUEUE_WAIT';
  watchCondition: string;
  reason: string;
}

export interface ASharePreOpenHolding {
  tsCode: string;
  name: string;
  assetType: 'etf' | 'stock';
  shares: number;
  lastPrice: number;
  pnlPct: number;
  stopLossPrice: number;
  trailingTriggerPrice: number;
  actionHint: string;
}

export interface ASharePreOpenPlan {
  generatedAt: string;
  scannedCount: number;
  regimeLabel: string;
  allowNewEntry: boolean;
  targetExposurePct: number;
  minEntryScore: number;
  maxChasePct: number;
  vetoReasons: string[];
  buyCandidates: ASharePreOpenPick[];
  watchCandidates: ASharePreOpenWatch[];
  holdingPlans: ASharePreOpenHolding[];
}

/**
 * Pure read-only A-share closed-market / pre-open research analyzer:
 * evaluates which tickers qualify to buy at next open and which hot/near-miss
 * candidates belong on the focused watchlist waiting for pullback or confirmation.
 */
export async function buildASharePreOpenPlan(
  baseAccount: PaperAccountState,
  quotesMap: Map<string, LiveQuoteSnapshot>,
  input: TraderTelemetryInput
): Promise<ASharePreOpenPlan> {
  const summary = repricePaperAccount(baseAccount, quotesMap);
  const rawRegime = evaluateAutonomousRegime(input);
  const kellyMult = Math.max(0.55, Math.min(1.15, baseAccount.kellyMultiplier ?? 1.0));
  const regime: AutonomousRegime =
    kellyMult < 0.72 && rawRegime.targetExposurePct > 25
      ? {
          ...rawRegime,
          regimeLabel: `${rawRegime.regimeLabel} · 连亏缩仓防守`,
          targetExposurePct: 25,
          maxPositions: Math.min(3, rawRegime.maxPositions),
          minEntryScore: Math.max(rawRegime.minEntryScore, 78),
        }
      : rawRegime;

  const scored = scoreCandidates(input, regime, summary, new Set());
  const topScored = scored.slice(0, 12);
  const trendResults = await Promise.all(
    topScored.map((c) => fetchDailyTrendCheck(c.tsCode, c.price).catch(() => null))
  );

  const buyCandidates: ASharePreOpenPick[] = [];
  const watchCandidates: ASharePreOpenWatch[] = [];
  const watchSeen = new Set<string>();

  topScored.forEach((cand, idx) => {
    const trend = trendResults[idx];
    const trendOk = trend ? trend.trendOk : true;
    const trendNote = trend?.note ?? '日K多头结构待开盘量价二次确认';
    const qualifies =
      cand.score >= regime.minEntryScore ||
      (cand.isStealthSleeper && cand.score >= Math.min(regime.minEntryScore, 72));

    if (qualifies && trendOk && buyCandidates.length < 5) {
      const sparePct = Math.max(8, regime.targetExposurePct - summary.positionRatioPct);
      const { allocPct, tierLabel } = computeConvictionAllocation(
        cand,
        regime,
        sparePct,
        0,
        kellyMult
      );
      const stopPct = cand.isStealthSleeper ? Math.max(regime.stopLossPct, 7.5) : regime.stopLossPct;
      const tpPct = cand.isStealthSleeper
        ? Math.max(regime.trailingTriggerPct, 14)
        : regime.trailingTriggerPct;
      buyCandidates.push({
        tsCode: cand.tsCode,
        name: cand.name,
        assetType: cand.assetType,
        sector: cand.sector,
        price: cand.price,
        changePct: cand.changePct,
        score: cand.score,
        suggestedAllocPct: allocPct > 0 ? allocPct : 8,
        tierLabel,
        stopLossPrice: Number((cand.price * (1 - stopPct / 100)).toFixed(3)),
        takeProfitRefPrice: Number((cand.price * (1 + tpPct / 100)).toFixed(3)),
        trendNote,
        reason: cand.reason,
      });
    } else if (!watchSeen.has(cand.tsCode) && cand.score >= Math.max(58, regime.minEntryScore - 15)) {
      watchSeen.add(cand.tsCode);
      const alreadyHeld = summary.positions.some((p) => p.tsCode === cand.tsCode);
      if (alreadyHeld) return;
      const limitPct = getLimitPct(cand.tsCode.split('.')[0], cand.name, cand.assetType);
      const boardChaseCap =
        limitPct >= 20 ? Math.min(11.5, regime.maxChasePct * 1.75) : regime.maxChasePct;
      const overExtended = cand.changePct > boardChaseCap;
      const scoreReached = cand.score >= regime.minEntryScore;
      watchCandidates.push({
        tsCode: cand.tsCode,
        name: cand.name,
        assetType: cand.assetType,
        sector: cand.sector,
        price: cand.price,
        changePct: cand.changePct,
        score: cand.score,
        watchKind: !trendOk
          ? 'TREND_WAIT'
          : overExtended
            ? 'PULLBACK'
            : scoreReached
              ? 'QUEUE_WAIT'
              : 'NEAR_SCORE',
        watchCondition: !trendOk
          ? `${trendNote}，观察开盘站稳 MA10/MA20 且量比放大后再接入`
          : overExtended
            ? `日内涨幅 +${cand.changePct.toFixed(1)}% 超出防追高上限(+${boardChaseCap.toFixed(1)}%)，回踩均线不破再低吸`
            : scoreReached
              ? `评分(${cand.score}分)与均线均已达标(≥${regime.minEntryScore}分)，因前5席位顺位优先暂列候补，盘中空仓/换强自动递补`
              : `距开仓门槛(${regime.minEntryScore}分)仅差 ${regime.minEntryScore - cand.score} 分，观察开盘资金净流入与板块共振`,
        reason: cand.reason,
      });
    }
  });

  // Also capture high-liquidity stocks filtered purely by anti-chase (> boardChaseCap) for pullback watchlist
  for (const st of input.stockCandidates) {
    if (watchCandidates.length >= 6) break;
    if (!st?.tsCode || watchSeen.has(st.tsCode) || st.name.includes('ST')) continue;
    const limitPct = getLimitPct(st.code, st.name, 'stock');
    const boardChaseCap =
      limitPct >= 20 ? Math.min(11.5, regime.maxChasePct * 1.75) : regime.maxChasePct;
    if (st.changePct > boardChaseCap && st.changePct < limitPct - 0.35 && st.mainNetYi > 0.35) {
      watchSeen.add(st.tsCode);
      watchCandidates.push({
        tsCode: st.tsCode,
        name: st.name,
        assetType: 'stock',
        sector: st.sector,
        price: st.price,
        changePct: st.changePct,
        score: Math.min(82, Math.round(62 + Math.min(15, Math.sqrt(st.mainNetYi) * 6))),
        watchKind: 'PULLBACK',
        watchCondition: `今日大涨 +${st.changePct.toFixed(1)}% 触发防追高纪律(>${boardChaseCap.toFixed(1)}%)，明日若低开/回踩均线不破再低吸`,
        reason: `主力净买 +${st.mainNetYi.toFixed(2)}亿 · ${st.sector}（强动能等待回踩）`,
      });
    }
  }

  const holdingPlans: ASharePreOpenHolding[] = summary.positions.map((pos) => {
    const pnlPct = pos.avgCost > 0 ? ((pos.lastPrice - pos.avgCost) / pos.avgCost) * 100 : 0;
    const stopLossPrice = Number((pos.avgCost * (1 - pos.stopLossPct / 100)).toFixed(3));
    const trailingTriggerPrice = Number(
      (pos.avgCost * (1 + regime.trailingTriggerPct / 100)).toFixed(3)
    );
    const actionHint =
      pnlPct >= regime.trailingTriggerPct
        ? `已达追踪区(+${pnlPct.toFixed(1)}%)：峰值回撤 -${pos.trailingDropPct}% 自动止盈落袋`
        : pnlPct <= -pos.stopLossPct * 0.7
          ? `接近硬止损警戒线：跌破 ¥${stopLossPrice.toFixed(2)} 果断斩仓`
          : `持有盯盘中：破 ¥${stopLossPrice.toFixed(2)} 止损，急拉 +${pos.assetType === 'etf' ? '1.6' : '2.3'}% 考虑正T高抛`;
    return {
      tsCode: pos.tsCode,
      name: pos.name,
      assetType: pos.assetType,
      shares: pos.shares,
      lastPrice: pos.lastPrice,
      pnlPct: Number(pnlPct.toFixed(2)),
      stopLossPrice,
      trailingTriggerPrice,
      actionHint,
    };
  });

  const distinctCodes = new Set([
    ...input.etfCandidates.map((e) => e.tsCode),
    ...input.stockCandidates.map((s) => s.tsCode),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    scannedCount: distinctCodes.size,
    regimeLabel: regime.regimeLabel,
    allowNewEntry: regime.allowNewEntry,
    targetExposurePct: regime.targetExposurePct,
    minEntryScore: regime.minEntryScore,
    maxChasePct: regime.maxChasePct,
    vetoReasons: regime.vetoReasons,
    buyCandidates,
    watchCandidates: watchCandidates.slice(0, 6),
    holdingPlans,
  };
}
