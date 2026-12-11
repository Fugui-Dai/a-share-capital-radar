import {
  GLOBAL_MARKET_IDS,
  GLOBAL_MARKET_META,
  type GlobalMarketId,
} from './global-markets';
import {
  appendGlobalLog,
  closeGlobalMarginPosition,
  evaluateGlobalKillSwitch,
  matchPendingGlobalOrders,
  openGlobalMarginPosition,
  repriceGlobalSubAccount,
  settleCarryAndFunding,
} from './global-paper-trading';
import {
  createDefaultStrategySleeves,
  isManualOwnedPosition,
  type StrategySleeveId,
} from './paper-types';
import {
  checkPortfolioCorrelationRisk,
  checkSectorExposureCap,
  computeAdaptiveExitLevels,
  evaluateTrailingStopTrigger,
  resolveInstitutionalLeverageCap,
} from './quant-alpha-engine';
import {
  evaluateStockNewsImpact,
  scanMacroNewsTape,
  type NewsHeadlineInput,
} from './news-catalyst';
import {
  computeMarketRegimePosterior,
  optimizePortfolioWeights,
} from './portfolio-optimizer';
import {
  evaluateCarryBasisSignals,
  evaluateStatArbPairsSignals,
} from './stat-arb-engine';
import type {
  GlobalMarketAssetFactor,
  GlobalMarketDriverSummary,
  GlobalMarketFeedBundle,
  GlobalSubAccountState,
  GlobalSubAccountSummary,
} from './global-paper-types';
import { syncGlobalMarketEvolution } from './strategy-evolution';
import { getStrategyPlaybook } from './strategy-playbook';
import {
  computeBanditPodRouting,
  getPodExitProfile,
  type RouterMacroRegime,
} from './pod-bandit-router';
import {
  computeImplementationShortfallBps,
  selectSmartOrderRoute,
} from './smart-order-router';
import { evaluateMarketDataFirewall } from './market-data-firewall';
import { reconcileGlobalSubAccount } from './ledger-reconciler';

export interface GlobalCycleOutcome {
  market: GlobalMarketId;
  executedCount: number;
  skipped: boolean;
  skipReason?: string;
  summary: GlobalSubAccountSummary;
}

interface PositionHealthAssessment {
  ownScore: number;
  oppScore: number;
  vol: number;
  underlyingMovePct: number;
  peakRetPct: number;
  trailDrawPct: number;
  ageMins: number;
  ma5Lost: boolean;
  maBroken: boolean;
  healthScore: number;
}

/**
 * Evaluates live multi-factor thesis integrity (MA structure, momentum score decay,
 * volatility-normalized excursion, and funding crowding) for an open T+0 margin position.
 */
function assessPositionThesis(
  pos: GlobalSubAccountState['positions'][number],
  live: GlobalMarketAssetFactor
): PositionHealthAssessment {
  const isLong = pos.side === 'LONG';
  const ownScore = isLong ? live.longScore : live.shortScore;
  const oppScore = isLong ? live.shortScore : live.longScore;
  const vol = Math.max(0.8, live.atr14Pct ?? 2.2);

  const underlyingMovePct = isLong
    ? ((live.price - pos.avgEntryPrice) / pos.avgEntryPrice) * 100
    : ((pos.avgEntryPrice - live.price) / pos.avgEntryPrice) * 100;

  const peakRetPct = isLong
    ? ((pos.peakPrice - pos.avgEntryPrice) / pos.avgEntryPrice) * 100
    : ((pos.avgEntryPrice - pos.troughPrice) / pos.avgEntryPrice) * 100;

  const trailDrawPct =
    isLong && pos.peakPrice > 0
      ? ((pos.peakPrice - live.price) / pos.peakPrice) * 100
      : !isLong && pos.troughPrice > 0
        ? ((live.price - pos.troughPrice) / pos.troughPrice) * 100
        : 0;

  const openedMs = new Date(pos.openedAt).getTime();
  const ageMins = Number.isFinite(openedMs) ? Math.max(0, (Date.now() - openedMs) / 60_000) : 0;

  const ma5Lost =
    live.ma5 !== null &&
    (isLong ? live.price < live.ma5 * 0.997 : live.price > live.ma5 * 1.003);
  const ma20Lost =
    live.ma20 !== null &&
    (isLong ? live.price < live.ma20 * 0.996 : live.price > live.ma20 * 1.004);
  const maBroken = ma5Lost && ma20Lost;

  let healthScore = ownScore;
  if (oppScore > ownScore) healthScore -= (oppScore - ownScore) * 0.5;
  if (maBroken) healthScore -= 14;
  else if (ma5Lost) healthScore -= 6;
  if (typeof live.fundingRatePct === 'number') {
    if (isLong && live.fundingRatePct > 0.04) healthScore -= 8;
    if (!isLong && live.fundingRatePct < -0.025) healthScore -= 8;
  }
  if (ageMins >= 25 && pos.unrealizedPctOnMargin < -5) healthScore -= 6;

  return {
    ownScore,
    oppScore,
    vol,
    underlyingMovePct,
    peakRetPct,
    trailDrawPct,
    ageMins,
    ma5Lost,
    maBroken,
    healthScore: Math.max(0, Math.min(100, Math.round(healthScore))),
  };
}

function resolveMaxSymWeight(convScore: number): number {
  if (convScore >= 90) return 0.45;
  if (convScore >= 85) return 0.42;
  if (convScore >= 78) return 0.24;
  return 0.15;
}

function resolveSafeLeverage(
  market: GlobalMarketId,
  pick: GlobalMarketAssetFactor,
  maxLeverage: number,
  kellyMult: number,
  evoLevScale = 1.0,
  atrHardCapPct = 8
): number {
  const vol = pick.atr14Pct ?? 2.4;
  const convScore = Math.max(pick.longScore, pick.shortScore);
  let hardCap = resolveInstitutionalLeverageCap({
    market,
    atr14Pct: vol,
    convictionScore: convScore,
    isDynamicHot: Boolean(pick.isDynamicHot),
    marketMaxLeverage: maxLeverage,
  });
  if (vol >= atrHardCapPct) {
    hardCap = Math.min(hardCap, 1.5);
  }
  const raw = Math.min(hardCap, Math.max(1, pick.recommendedLeverage));
  const adjusted = raw * (kellyMult < 0.85 ? kellyMult : 1) * evoLevScale;
  return Math.max(1, Math.min(hardCap, Number(adjusted.toFixed(1))));
}

function computeConvictionSlice(
  _market: GlobalMarketId,
  convScore: number,
  vol: number,
  isDynamicHot: boolean,
  kellyMult: number,
  cautionMode = false
): { slicePct: number; betTier: string } {
  const minBar = isDynamicHot ? 74 : 66;
  if (convScore < minBar) return { slicePct: 0, betTier: '观望不达标' };

  const volParityScale = Math.max(0.65, Math.min(1.15, 2.5 / Math.max(1.5, vol)));
  let basePct: number;
  let betTier: string;
  let maxCapPct: number;

  if (convScore >= 85 && !cautionMode) {
    basePct = (0.26 + Math.min(0.14, ((convScore - 85) / 15) * 0.14)) * Math.max(0.8, volParityScale);
    betTier = 'SS级重仓狙击';
    maxCapPct = convScore >= 90 ? 0.45 : 0.4;
  } else if (convScore >= 78 && !isDynamicHot) {
    basePct = (0.11 + Math.min(0.05, ((convScore - 78) / 7) * 0.05)) * volParityScale;
    betTier = 'S级强主干重仓';
    maxCapPct = 0.22;
  } else if (convScore >= 72 && !isDynamicHot) {
    basePct = (0.068 + Math.min(0.025, ((convScore - 72) / 6) * 0.025)) * volParityScale;
    betTier = 'A级波段短攻';
    maxCapPct = 0.16;
  } else if (isDynamicHot) {
    basePct = 0.042 + Math.max(0, (convScore - 74) / 26) * 0.03;
    betTier = '短线热点脉冲';
    maxCapPct = 0.12;
  } else {
    basePct = (0.04 + Math.max(0, (convScore - 66) / 6) * 0.022) * volParityScale;
    betTier = 'B级稳健机动仓';
    maxCapPct = 0.12;
  }

  if (cautionMode) {
    basePct = Math.min(basePct, convScore >= 85 ? 0.15 : 0.08);
    maxCapPct = Math.min(maxCapPct, convScore >= 85 ? 0.15 : 0.09);
  }

  return {
    slicePct: Math.max(0.032, Math.min(maxCapPct, basePct * kellyMult)),
    betTier,
  };
}

/**
 * Autonomous Wall Street Multi-Asset PM cycle for one overseas/derivative sub-account.
 * Handles liquidation protection, drawdown circuit-breakers, trailing stops,
 * trend-flip closes, volatility-scaled leverage sizing, and long/short diversification.
 */
function classifyGlobalSleeve(
  pick: GlobalMarketAssetFactor,
  side: 'LONG' | 'SHORT',
  isMacroEvent: boolean
): StrategySleeveId {
  if (isMacroEvent) return 'stealth_event';
  const rsi = pick.rsi14 ?? 50;
  if ((side === 'LONG' && rsi <= 38) || (side === 'SHORT' && rsi >= 65)) {
    return 'mean_reversion';
  }
  if (pick.isDynamicHot || Math.max(pick.longScore, pick.shortScore) >= 85) {
    return 'breakout_momentum';
  }
  return 'trend_cta';
}

export function openAtomicStatArbPair(
  account: GlobalSubAccountState,
  params: {
    longAsset: GlobalMarketAssetFactor;
    shortAsset: GlobalMarketAssetFactor;
    longMarginRmb: number;
    shortMarginRmb: number;
    leverage?: number;
    reason: string;
    actor?: 'AI' | 'MANUAL';
  }
): { ok: boolean; executedCount: number; pairGroupId?: string; message: string } {
  const {
    longAsset,
    shortAsset,
    longMarginRmb,
    shortMarginRmb,
    leverage = 2,
    reason,
    actor = 'AI',
  } = params;

  if (longAsset.symbol === shortAsset.symbol) {
    return { ok: false, executedCount: 0, message: '配对双腿标的不能相同' };
  }
  if (
    account.positions.some(
      (p) => p.symbol === longAsset.symbol || p.symbol === shortAsset.symbol
    )
  ) {
    return { ok: false, executedCount: 0, message: '配对标的已存在持仓，跳过重复开仓' };
  }

  // Scale budgets proportionally if combined margin + fee exceeds available cash
  const feeRate = GLOBAL_MARKET_META[longAsset.market].feeRate;
  const maxSafeBudget = account.cashRmb * 0.92;
  const combinedNeed = (longMarginRmb + shortMarginRmb) * (1 + leverage * feeRate);
  const scale = combinedNeed > maxSafeBudget && combinedNeed > 0 ? maxSafeBudget / combinedNeed : 1;
  const adjLongMargin = Number((longMarginRmb * scale).toFixed(2));
  const adjShortMargin = Number((shortMarginRmb * scale).toFixed(2));
  if (adjLongMargin < 15_000 || adjShortMargin < 15_000) {
    return { ok: false, executedCount: 0, message: '配对双腿可用保证金不足 ¥1.5万' };
  }

  // Snapshot state for atomic rollback if either leg fails Pre-Trade Gate or microstructure check
  const snapCash = account.cashRmb;
  const snapPositions = account.positions.map((p) => ({ ...p }));
  const snapTrades = [...account.trades];
  const snapArchivedPnl = account.archivedRealizedPnlRmb;
  const snapArchivedWins = account.archivedWinTrades;
  const snapArchivedClosed = account.archivedClosedTrades;
  const snapPostMortems = account.postMortems ? [...account.postMortems] : undefined;
  const snapLogs = [...account.decisionLogs];

  const pairGroupId = `pair-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const rL = openGlobalMarginPosition(account, {
    asset: longAsset,
    side: 'LONG',
    leverage,
    marginBudgetRmb: adjLongMargin,
    reason,
    actor,
    strategyId: 'stat_arb_pairs',
    pairGroupId,
    pairPartnerSymbol: shortAsset.symbol,
  });
  const rS = rL.ok
    ? openGlobalMarginPosition(account, {
        asset: shortAsset,
        side: 'SHORT',
        leverage,
        marginBudgetRmb: adjShortMargin,
        reason,
        actor,
        strategyId: 'stat_arb_pairs',
        pairGroupId,
        pairPartnerSymbol: longAsset.symbol,
      })
    : { ok: false, message: rL.message };

  if (!rL.ok || !rS.ok) {
    account.cashRmb = snapCash;
    account.positions = snapPositions;
    account.trades = snapTrades;
    account.archivedRealizedPnlRmb = snapArchivedPnl;
    account.archivedWinTrades = snapArchivedWins;
    account.archivedClosedTrades = snapArchivedClosed;
    account.postMortems = snapPostMortems;
    account.decisionLogs = snapLogs;
    return {
      ok: false,
      executedCount: 0,
      message: `StatArb 双腿原子校验未通过已回滚: ${!rL.ok ? rL.message : rS.message}`,
    };
  }

  return {
    ok: true,
    executedCount: 2,
    pairGroupId,
    message: `StatArb 配对双腿原子建仓成功 (${longAsset.symbol} / ${shortAsset.symbol})`,
  };
}

export function closeStatArbPairWithPartner(
  account: GlobalSubAccountState,
  params: {
    pos: GlobalSubAccountState['positions'][number];
    assetMap: Map<string, GlobalMarketAssetFactor>;
    fraction: number;
    reason: string;
    closedSet?: Set<string>;
    trimmedSet?: Set<string>;
  }
): number {
  const { pos, assetMap, fraction, reason, closedSet, trimmedSet } = params;
  const live = assetMap.get(pos.symbol);
  const price = live && live.price > 0 ? live.price : pos.lastPrice;
  const fxToCny = live && live.fxToCny > 0 ? live.fxToCny : pos.fxToCny;
  let count = 0;

  const res = closeGlobalMarginPosition(account, {
    symbol: pos.symbol,
    price,
    fxToCny,
    fraction,
    reason,
  });
  if (res.ok) {
    count += 1;
    if (fraction >= 0.99) closedSet?.add(pos.symbol);
    else trimmedSet?.add(pos.symbol);
  }

  if (pos.pairGroupId) {
    const partner = account.positions.find(
      (p) => p.pairGroupId === pos.pairGroupId && p.symbol !== pos.symbol
    );
    if (partner) {
      const pLive = assetMap.get(partner.symbol);
      const pPrice = pLive && pLive.price > 0 ? pLive.price : partner.lastPrice;
      const pFx = pLive && pLive.fxToCny > 0 ? pLive.fxToCny : partner.fxToCny;
      const pRes = closeGlobalMarginPosition(account, {
        symbol: partner.symbol,
        price: pPrice,
        fxToCny: pFx,
        fraction,
        reason: `[StatArb双腿联动] ${reason}`,
      });
      if (pRes.ok) {
        count += 1;
        if (fraction >= 0.99) closedSet?.add(partner.symbol);
        else trimmedSet?.add(partner.symbol);
      }
    }
  }
  return count;
}

export function runGlobalMarketQuantCycle(
  account: GlobalSubAccountState,
  market: GlobalMarketId,
  feedBundle: GlobalMarketFeedBundle,
  options: { force?: boolean; newsHeadlines?: NewsHeadlineInput[] } = {}
): GlobalCycleOutcome {
  const meta = GLOBAL_MARKET_META[market];
  const driver: GlobalMarketDriverSummary = feedBundle.drivers[market];
  const assets: GlobalMarketAssetFactor[] = feedBundle.assets[market] ?? [];
  const assetMap = new Map(assets.map((a) => [a.symbol, a]));

  if (!options.force && !driver.sessionOpen) {
    return {
      market,
      executedCount: 0,
      skipped: true,
      skipReason: 'SESSION_CLOSED',
      summary: repriceGlobalSubAccount(account, assetMap, feedBundle.fx),
    };
  }

  // Always maintain live repricing, Carry/Funding, OMS matching (LIMIT / TWAP / manual SL-TP-Trailing),
  // and hard forced-liquidation checks during open sessions, even when AI Autopilot is paused.
  const preCarrySnap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);
  account.positions = preCarrySnap.positions;
  settleCarryAndFunding(account, assetMap);

  let executedCount = matchPendingGlobalOrders(account, assetMap, feedBundle.fx);
  let snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);

  for (const pos of [...account.positions]) {
    const live = assetMap.get(pos.symbol);
    if (!live || live.price <= 0) continue;
    const hitLiq =
      (pos.side === 'LONG' && pos.liquidationPrice > 0 && live.price <= pos.liquidationPrice) ||
      (pos.side === 'SHORT' && pos.liquidationPrice > 0 && live.price >= pos.liquidationPrice);

    if (hitLiq) {
      const closed = closeGlobalMarginPosition(account, {
        symbol: pos.symbol,
        price: live.price,
        fxToCny: live.fxToCny,
        fraction: 1,
        reason: `触及强平警戒线 (${pos.liquidationPrice}) 强制平仓保护剩余保证金`,
        isLiquidation: true,
      });
      if (closed.ok && closed.fill) {
        executedCount++;
        appendGlobalLog(account, {
          tag: 'RISK',
          title: `触发强平斩仓：${pos.symbol}（${pos.side === 'LONG' ? '多' : '空'} ${pos.leverage}x）`,
          detail: `现价 ${live.price} 触及强平线 ${pos.liquidationPrice}，已强制平仓防穿仓。`,
          tone: 'emerald',
        });
      }
    }
  }

  snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);

  if (!options.force && !account.autoPilotEnabled) {
    return {
      market,
      executedCount,
      skipped: true,
      skipReason: 'AUTO_PAUSED',
      summary: snap,
    };
  }

  // Cooldown 25s on 30s background AI rebalancing ticks (OMS & liquidation above already ran)
  if (!options.force && account.lastAutopilotAt) {
    const elapsed = Date.now() - new Date(account.lastAutopilotAt).getTime();
    if (elapsed < 25_000) {
      return {
        market,
        executedCount,
        skipped: true,
        skipReason: 'COOLDOWN',
        summary: snap,
      };
    }
  }

  account.lastAutopilotAt = new Date().toISOString();
  const sleeves = account.strategySleeves ?? createDefaultStrategySleeves();

  // Sync self-evolving policy parameters learned from realized fills & loss attribution
  const evoBefore = syncGlobalMarketEvolution(market, account);
  const pbStore = getStrategyPlaybook();
  const pbActive = pbStore.active;
  const exitCal = pbActive.exitCalibrations[market];
  const evoLatestMutId = evoBefore.evolutionHistory[0]?.id ?? null;

  // Institutional Online Bandit Multi-Strategy Pod Router
  const routerRegime: RouterMacroRegime =
    driver.macroBias === 'RISK_OFF'
      ? 'RISK_OFF'
      : driver.macroBias === 'RISK_ON'
        ? 'TREND'
        : 'CHOP';
  const closedGlobalSamples = account.trades
    .filter((t) => typeof t.realizedPnlRmb === 'number')
    .slice(0, 80)
    .map((t) => ({
      strategyId: t.strategyId ?? 'trend_cta',
      realizedPnlRmb: t.realizedPnlRmb ?? 0,
      rMultiple: t.rMultiple ?? null,
    }));
  const banditRouting = computeBanditPodRouting({
    trades: closedGlobalSamples,
    regime: routerRegime,
    scorecard: pbActive.factorScorecards?.[market],
  });

  // Check real-time news headlines for black-swan alerts or strong macro catalysts
  const newsHeadlines = options.newsHeadlines ?? [];
  const macroNews = scanMacroNewsTape(newsHeadlines);

  // 2. Soft Adaptive Deleveraging if equity drops sharply (never permanently locks account)
  const drawdownPct =
    snap.peakEquityRmb > 0
      ? ((snap.totalEquityRmb - snap.peakEquityRmb) / snap.peakEquityRmb) * 100
      : 0;

  account.circuitLockedReason = null;
  if (drawdownPct <= -28) {
    for (const pos of [...account.positions]) {
      // 人工单受保护：AI 回撤降杠只处理 AI 自有头寸
      if (isManualOwnedPosition(pos)) continue;
      const live = assetMap.get(pos.symbol);
      if (!live || live.price <= 0) continue;
      if (pos.unrealizedPctOnMargin <= -35) {
        const res = closeGlobalMarginPosition(account, {
          symbol: pos.symbol,
          price: live.price,
          fxToCny: live.fxToCny,
          fraction: 0.5,
          reason: `账户回撤 ${drawdownPct.toFixed(1)}% 动态减半降杠保护`,
        });
        if (res.ok) executedCount++;
      }
    }
    appendGlobalLog(account, {
      tag: 'RISK',
      title: `动态减杠护栏触发 (${drawdownPct.toFixed(1)}%)`,
      detail: '对深度浮亏头寸减半释放保证金，保留反击与调仓自由度。',
      tone: 'amber',
    });
  }

  // 3. Dynamic T+0 Position Thesis Audit: Black-Swan Veto / ATR Stop / Thesis Decay / Trailing Lock / Intraday T-Trim
  const closedThisCycleSymbols = new Set<string>();
  const trimmedThisCycleSymbols = new Set<string>();
  const bestActionableScore = assets
    .filter((a) => a.dataHealthy && a.recommendedAction !== 'FLAT')
    .reduce((best, a) => Math.max(best, a.longScore, a.shortScore), 0);
  const heldPreExitSet = new Set(snap.positions.map((p) => p.symbol));
  const bestFreshHotTarget = assets
    .filter((a) => a.dataHealthy && a.recommendedAction !== 'FLAT' && !heldPreExitSet.has(a.symbol))
    .sort((a, b) => Math.max(b.longScore, b.shortScore) - Math.max(a.longScore, a.shortScore))[0];
  const bestFreshHotScore = bestFreshHotTarget
    ? Math.max(bestFreshHotTarget.longScore, bestFreshHotTarget.shortScore)
    : 0;
  const preRiskMaxUtilPct =
    driver.macroBias === 'RISK_OFF' && meta.allowShort
      ? 88
      : driver.macroBias === 'RISK_ON'
        ? 92
        : 85;

  for (const pos of [...snap.positions]) {
    // Manual positions are strictly protected from AI exits/trims (hard liquidation & user's own Bracket SL/TP still run separately)
    if (isManualOwnedPosition(pos)) continue;
    if (closedThisCycleSymbols.has(pos.symbol)) continue;
    const live = assetMap.get(pos.symbol);
    if (!live || !live.dataHealthy || live.price <= 0) continue;

    // Pair-hedged StatArb positions are managed symmetrically as a spread unit rather than directional trend exits
    if (pos.pairGroupId) {
      const partner = account.positions.find(
        (p) => p.pairGroupId === pos.pairGroupId && p.symbol !== pos.symbol
      );
      const partnerLive = partner ? assetMap.get(partner.symbol) : undefined;
      const combinedPnl =
        pos.unrealizedPnlRmb + (partner?.unrealizedPnlRmb ?? 0);
      const combinedMargin =
        pos.marginUsedRmb + (partner?.marginUsedRmb ?? 0);
      const combinedRoePct =
        combinedMargin > 0 ? (combinedPnl / combinedMargin) * 100 : 0;
      const openedMsPair = new Date(pos.openedAt).getTime();
      const pairAgeMins = Number.isFinite(openedMsPair)
        ? Math.max(0, (Date.now() - openedMsPair) / 60_000)
        : 0;
      const pairMissingPartner = !partner;
      const pairHardStop = combinedRoePct <= -14 || pos.unrealizedPctOnMargin <= -18;
      const pairTakeProfit = pairAgeMins >= 15 && combinedRoePct >= 6.5;
      const pairStaleExit = pairAgeMins >= 24 * 60 && combinedRoePct <= 0.5;
      if (pairMissingPartner || pairHardStop || pairTakeProfit || pairStaleExit) {
        const pairReason = pairMissingPartner
          ? '[StatArb对冲孤腿保护] 另一腿已离场，同步平掉剩余单边敞口'
          : pairHardStop
            ? `[StatArb组合止损] 双腿合并保证金亏 ${combinedRoePct.toFixed(1)}%，同步平仓控制基差发散风险`
            : pairTakeProfit
              ? `[StatArb均值回归兑现] 双腿合并收益 +${combinedRoePct.toFixed(1)}%，同步落袋`
              : '[StatArb超时清理] 价差超24H未收敛，平仓释放保证金';
        const closedPairCnt = closeStatArbPairWithPartner(account, {
          pos,
          assetMap,
          fraction: 1,
          reason: pairReason,
          closedSet: closedThisCycleSymbols,
          trimmedSet: trimmedThisCycleSymbols,
        });
        if (closedPairCnt > 0) {
          executedCount += closedPairCnt;
          appendGlobalLog(account, {
            tag: pairHardStop || pairMissingPartner ? 'RISK' : 'ORDER',
            title: `[StatArb配对平仓] ${pos.symbol}${partnerLive ? ` / ${partnerLive.symbol}` : ''}`,
            detail: pairReason,
            tone: combinedPnl >= 0 ? 'rose' : 'amber',
          });
        }
      }
      continue;
    }

    const assess = assessPositionThesis(pos, live);
    const {
      ownScore,
      oppScore,
      vol,
      underlyingMovePct,
      peakRetPct,
      trailDrawPct,
      ageMins,
      ma5Lost,
      maBroken,
    } = assess;

    const posNews =
      newsHeadlines.length > 0
        ? evaluateStockNewsImpact(pos.name, pos.symbol, pos.category, newsHeadlines)
        : { vetoReason: null, catalystBonus: 0, catalystNote: null };

    // Institutional Pod-Specific ATR-Adaptive Stop + Breakeven Ratchet + ATR Trailing Lock
    const podProfile = getPodExitProfile(pos.strategyId);
    const adjStop = exitCal?.stopLossAdjustPct ?? 0;
    const adjTrail = exitCal?.trailingDropAdjustPct ?? 0;
    const adaptiveLevels = computeAdaptiveExitLevels({
      entryPrice: pos.avgEntryPrice,
      side: pos.side,
      atr14Pct: vol,
      leverage: pos.leverage,
      stopAtrMult: podProfile.stopAtrMult,
      trailAtrMult: podProfile.trailAtrMult,
      breakevenR: podProfile.breakevenR,
    });
    const atrSpotStop = Math.max(2.2, Math.min(11.0, adaptiveLevels.stopLossSpotPct + adjStop));
    const levMarginCap = adaptiveLevels.marginHardStopPct; // -11% to -22% scaled by leverage (eliminates -6% noise whipsaw)
    const stopTriggered =
      underlyingMovePct <= -atrSpotStop || pos.unrealizedPctOnMargin <= levMarginCap;

    const prevUnboughtTTrim = account.trades.find(
      (t) =>
        t.symbol === pos.symbol &&
        t.time >= pos.openedAt &&
        (t.reason.includes('做T高抛') ||
          t.reason.includes('回踩低吸') ||
          t.reason.includes('反弹降本'))
    );
    const awaitingBuybackFromPrice =
      prevUnboughtTTrim &&
      (prevUnboughtTTrim.side === 'SELL_LONG' || prevUnboughtTTrim.side === 'COVER_SHORT')
        ? prevUnboughtTTrim.price
        : null;
    const expectingTDipBuyback = awaitingBuybackFromPrice !== null && ownScore >= 74;

    const effTrailCallback = Math.max(
      expectingTDipBuyback ? 2.4 : 1.6,
      adaptiveLevels.trailingCallbackSpotPct + adjTrail
    );
    const trailEval = evaluateTrailingStopTrigger({
      side: pos.side,
      entryPrice: pos.avgEntryPrice,
      peakPrice: pos.peakPrice,
      troughPrice: pos.troughPrice,
      livePrice: live.price,
      callbackPct: effTrailCallback,
      initialStopPct: atrSpotStop,
      breakevenR: podProfile.breakevenR,
    });

    const peakMarginPct = peakRetPct * Math.max(1, pos.leverage);
    const pulseTakeProfit =
      ageMins >= Math.max(10, Math.round(podProfile.minSoftExitMins * 0.5)) &&
      pos.unrealizedPctOnMargin >= podProfile.pulseTakeProfitMarginPct &&
      (ownScore < 58 ||
        (bestFreshHotScore >= 86 &&
          pos.unrealizedPctOnMargin >= podProfile.pulseTakeProfitMarginPct + 4 &&
          trailDrawPct >= effTrailCallback * 0.75) ||
        pos.unrealizedPctOnMargin >= Math.max(32, podProfile.pulseTakeProfitMarginPct * 1.6));

    const trailingTriggered =
      trailEval.triggered ||
      pulseTakeProfit ||
      (peakRetPct >= adaptiveLevels.breakevenArmSpotPct && trailDrawPct >= effTrailCallback);

    // Pod-aware anti-whipsaw protection: trend/reversion Pods are never killed by 8m intraday noise
    const minSoftExitAge = Math.max(podProfile.minSoftExitMins, evoBefore.minHoldMinutes);
    const flipTriggered =
      ageMins >= minSoftExitAge &&
      ((pos.side === 'LONG' && live.recommendedAction === 'SHORT' && live.shortScore >= 68) ||
        (pos.side === 'SHORT' && live.recommendedAction === 'LONG' && live.longScore >= 68));

    const thesisInvalidated =
      ageMins >= minSoftExitAge &&
      ((maBroken && (ownScore < 55 || pos.unrealizedPctOnMargin <= -2.5)) ||
        (ma5Lost && ownScore < 48 && pos.unrealizedPctOnMargin <= podProfile.softBreakMinLossOnMarginPct) ||
        ownScore < 38 ||
        (oppScore >= ownScore + 14 && pos.unrealizedPctOnMargin <= podProfile.softBreakMinLossOnMarginPct));

    // Pod-aware Opportunity-Cost Dead-Money Evacuation (60m~180m by Pod instead of 18m churn)
    const deadMoneyStale =
      ageMins >= Math.max(podProfile.staleExitMins, evoBefore.minHoldMinutes + 20) &&
      pos.unrealizedPctOnMargin < 2.5 &&
      ownScore <= 54 &&
      (bestActionableScore - ownScore >= 14 || snap.marginUtilizationPct >= preRiskMaxUtilPct - 8);

    if (
      posNews.vetoReason ||
      stopTriggered ||
      trailingTriggered ||
      flipTriggered ||
      thesisInvalidated ||
      deadMoneyStale
    ) {
      const reason = posNews.vetoReason
        ? posNews.vetoReason
        : stopTriggered
          ? `触发紧凑短打止损（标的 ${underlyingMovePct.toFixed(1)}% / 保证金 ${pos.unrealizedPctOnMargin.toFixed(1)}% · 硬线 ${levMarginCap}%）`
          : pulseTakeProfit
            ? `[高换手短线止盈] 保证金获利 +${pos.unrealizedPctOnMargin.toFixed(1)}% 落袋兑现（峰值 +${peakMarginPct.toFixed(1)}%），立即切换下一热点`
            : flipTriggered
              ? `趋势模型反向翻牌（切换 ${live.recommendedAction} ${Math.max(live.longScore, live.shortScore)} 分）`
              : thesisInvalidated
                ? `[分时破位快退] ${maBroken ? '失守MA5/MA20均线 · ' : ma5Lost ? '跌破MA5分时支撑 · ' : ''}评分 ${ownScore} 分 (反向 ${oppScore} 分)，立即兑现换强`
                : deadMoneyStale
                  ? `[T+0 腾笼换鸟] 持仓 ${Math.round(ageMins)} 分钟滞涨(评分 ${ownScore})，全池最高机会 ${bestActionableScore} 分，释放资金换更强标的`
                  : `动态移动止盈锁利（峰值浮盈 +${peakRetPct.toFixed(1)}% 回撤 ${trailDrawPct.toFixed(1)}%）`;

      const closed = closeGlobalMarginPosition(account, {
        symbol: pos.symbol,
        price: live.price,
        fxToCny: live.fxToCny,
        fraction: 1,
        reason,
      });
      if (closed.ok && closed.fill) {
        executedCount++;
        closedThisCycleSymbols.add(pos.symbol);
        const pnl = closed.fill.realizedPnlRmb ?? 0;
        appendGlobalLog(account, {
          tag: posNews.vetoReason || stopTriggered || thesisInvalidated ? 'RISK' : 'ORDER',
          title: `全平 ${pos.symbol} (${pos.side === 'LONG' ? '买涨' : '买跌'} ${pos.leverage}x) · ${pnl >= 0 ? '获利' : '止损'} ¥${Math.round(pnl).toLocaleString('zh-CN')}`,
          detail: reason,
          tone:
            posNews.vetoReason || stopTriggered || thesisInvalidated
              ? 'emerald'
              : pnl >= 0
                ? 'rose'
                : 'amber',
        });
      }
      continue;
    }

    // Active T+0 Intraday Volatility-Stretch High-Sell Trim + Rescue Bounce Trim (高抛做T落袋 / 反弹减亏等回踩)
    const fiveMinAgo = Date.now() - 5 * 60_000;
    const trimmedRecently = account.trades.some(
      (t) =>
        t.symbol === pos.symbol &&
        (t.side === 'SELL_LONG' || t.side === 'COVER_SHORT') &&
        (t.reason.includes('做T') || t.reason.includes('走弱先减半') || t.reason.includes('反弹降本')) &&
        new Date(t.time).getTime() >= fiveMinAgo
    );
    const strictlyHigherThanLastTrim =
      awaitingBuybackFromPrice === null ||
      (pos.side === 'LONG'
        ? live.price >= awaitingBuybackFromPrice * (1 + Math.max(0.012, (vol * 0.6) / 100))
        : live.price <= awaitingBuybackFromPrice * (1 - Math.max(0.012, (vol * 0.6) / 100)));

    const dirMoveToday = pos.side === 'LONG' ? live.changePct : -live.changePct;
    const atrStretch = dirMoveToday / vol;
    const overheated =
      dirMoveToday > 0 &&
      (atrStretch >= 1.05 ||
        (pos.side === 'LONG' ? (live.rsi14 ?? 50) >= 66 : (live.rsi14 ?? 50) <= 34));
    const deepProfitExhaustion =
      pos.unrealizedPctOnMargin >= 12 &&
      dirMoveToday >= 0.5 &&
      (atrStretch >= 0.65 || ownScore < 76 || overheated);
    const swingTrimTriggered =
      !trimmedRecently &&
      strictlyHigherThanLastTrim &&
      dirMoveToday >= 0.4 &&
      pos.marginUsedRmb >= 14_000 &&
      ((pos.unrealizedPctOnMargin >= 4.5 && overheated) || deepProfitExhaustion);

    const rescueBounceTrim =
      !trimmedRecently &&
      ageMins >= evoBefore.minHoldMinutes &&
      pos.marginUsedRmb >= 16_000 &&
      pos.unrealizedPctOnMargin <= -4.5 &&
      dirMoveToday >= Math.max(0.6, vol * 0.45) &&
      ownScore < 62;

    // Early Warning Trim: weakening drift before hitting hard stop
    const earlyWeakTrim =
      !trimmedRecently &&
      ageMins >= evoBefore.minHoldMinutes &&
      pos.marginUsedRmb >= 20_000 &&
      ownScore < 54 &&
      pos.unrealizedPctOnMargin <= -6;

    if (swingTrimTriggered || earlyWeakTrim || rescueBounceTrim) {
      const fraction = earlyWeakTrim ? 0.5 : rescueBounceTrim ? 0.35 : 0.4;
      const reason = earlyWeakTrim
        ? `[T+0 走弱先减半] 持仓偏弱(${ownScore}分 · 浮亏 ${pos.unrealizedPctOnMargin.toFixed(1)}%)，主动减仓 50% 压缩风险敞口`
        : rescueBounceTrim
          ? `[T+0 反弹降本减亏] 浮亏仓日内借反抽(+${dirMoveToday.toFixed(2)}%)先减 35% 释放资金并拉低持仓成本，回落再接回`
          : `[T+0 做T高抛减仓] 保证金浮盈 +${pos.unrealizedPctOnMargin.toFixed(1)}% 且日内动能偏热(${live.changePct >= 0 ? '+' : ''}${live.changePct}% · ATR拉伸 ${atrStretch.toFixed(2)}x · RSI ${live.rsi14 ?? '--'})，先抛 40% 落袋留现金等回踩低吸`;
      const trimmed = closeGlobalMarginPosition(account, {
        symbol: pos.symbol,
        price: live.price,
        fxToCny: live.fxToCny,
        fraction,
        reason,
      });
      if (trimmed.ok && trimmed.fill) {
        executedCount++;
        trimmedThisCycleSymbols.add(pos.symbol);
        const pnl = trimmed.fill.realizedPnlRmb ?? 0;
        appendGlobalLog(account, {
          tag: earlyWeakTrim ? 'RISK' : 'ORDER',
          title: `${earlyWeakTrim ? '[T+0 走弱减半]' : rescueBounceTrim ? '[T+0 反弹降本]' : '[T+0 做T高抛]'} ${pos.symbol} 减持 · ${pnl >= 0 ? '+' : ''}¥${Math.round(pnl).toLocaleString('zh-CN')}`,
          detail: reason,
          tone: earlyWeakTrim ? 'amber' : pnl >= 0 ? 'rose' : 'amber',
        });
      }
    }
  }

  snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);

  const healthyAssets = assets.filter((a) => a.dataHealthy);
  const trendingCount = healthyAssets.filter((a) => a.trendRegime !== 'CHOP').length;
  const highConvCount = healthyAssets.filter(
    (a) => a.trendRegime !== 'CHOP' && Math.max(a.longScore, a.shortScore) >= 74
  ).length;
  const trendBreadthRatio = trendingCount / Math.max(1, healthyAssets.length);
  const avgHealthyAtr =
    healthyAssets.length > 0
      ? healthyAssets.reduce((s, a) => s + (a.atr14Pct ?? 2.4), 0) / healthyAssets.length
      : 2.4;
  const regimePosterior = computeMarketRegimePosterior({
    avgAtrPct: avgHealthyAtr,
    trendSharePct: trendBreadthRatio * 100,
    vixPrice: driver.vixPrice,
    macroRiskOff: macroNews.macroRiskOff,
  });
  const kellyMult = Math.max(0.55, Math.min(1.15, account.kellyMultiplier ?? 1.0));
  const panicChaosVeto =
    market === 'US' &&
    typeof driver.vixPrice === 'number' &&
    driver.vixPrice >= 32 &&
    highConvCount < 2;
  const severeLossDefenseVeto = kellyMult <= 0.62 && drawdownPct <= -10;
  const regimeChopVeto =
    healthyAssets.length < 3 ||
    (trendBreadthRatio < 0.35 && highConvCount < 2) ||
    panicChaosVeto ||
    severeLossDefenseVeto;

  const regimeCautionMode =
    !regimeChopVeto &&
    (kellyMult < 0.78 ||
      highConvCount <= 1 ||
      trendBreadthRatio < 0.5 ||
      regimePosterior.crisisProb >= 0.45 ||
      (macroNews.macroRiskOff && !macroNews.macroRiskOn));

  const regimeAttackMode =
    !regimeChopVeto &&
    !regimeCautionMode &&
    kellyMult >= 0.95 &&
    highConvCount >= 3 &&
    trendBreadthRatio >= 0.62 &&
    regimePosterior.trendProb >= 0.48 &&
    driver.macroBias !== 'RISK_OFF' &&
    !macroNews.macroRiskOff;

  const sniperSignalsCount = healthyAssets.filter(
    (a) => a.recommendedAction !== 'FLAT' && Math.max(a.longScore, a.shortScore) >= 85
  ).length;
  const heavyCoreHeldCount = snap.positions.filter((p) => {
    const live = assetMap.get(p.symbol);
    const sc = live ? (p.side === 'LONG' ? live.longScore : live.shortScore) : 0;
    const w = p.marginUsedRmb / Math.max(1, snap.totalEquityRmb);
    return sc >= 85 || w >= 0.22;
  }).length;
  const sniperFocusMode = !regimeCautionMode && (sniperSignalsCount >= 1 || heavyCoreHeldCount >= 1);

  const nonDirNeutralEnabled =
    !severeLossDefenseVeto &&
    !panicChaosVeto &&
    Boolean(sleeves.carry_basis?.enabled || sleeves.stat_arb_pairs?.enabled);

  // Sniper Heavy-Bet / Diversified Ceiling: 0% Empty (or 28% Carry/StatArb neutral in CHOP) | 42% Caution | 78% Normal | 86%~88% Attack
  const activeMaxMarginPct = regimeChopVeto
    ? nonDirNeutralEnabled
      ? 28
      : 0
    : regimeCautionMode
      ? 42
      : regimeAttackMode
        ? driver.macroBias === 'RISK_ON'
          ? 88
          : 84
        : 78;

  // Enforce smooth de-leveraging with +8% hysteresis buffer & minHoldMinutes grace (prevents opening -> immediate self-cut churn)
  if (healthyAssets.length > 0 && snap.marginUtilizationPct > activeMaxMarginPct + 8 && snap.positions.length > 0) {
    const rankedExcess = [...snap.positions]
      .map((p) => {
        const live = assetMap.get(p.symbol);
        const health = live ? assessPositionThesis(p, live).healthScore : 38;
        const openedMs = new Date(p.openedAt).getTime();
        const ageMins = Number.isFinite(openedMs) ? Math.max(0, (Date.now() - openedMs) / 60_000) : 99;
        return { pos: p, live, health, ageMins };
      })
      .filter((item) => item.ageMins >= evoBefore.minHoldMinutes)
      .sort((a, b) => a.health - b.health || a.pos.unrealizedPctOnMargin - b.pos.unrealizedPctOnMargin);

    for (const item of rankedExcess) {
      if (isManualOwnedPosition(item.pos)) continue;
      if (closedThisCycleSymbols.has(item.pos.symbol)) continue;
      if (snap.marginUtilizationPct <= activeMaxMarginPct + 2) break;
      if (!item.live || item.live.price <= 0) continue;
      if (activeMaxMarginPct > 0 && item.health >= 76 && item.pos.unrealizedPctOnMargin >= 5) continue;
      const frac = activeMaxMarginPct === 0 || item.health < 56 ? 1 : 0.5;
      const cnt = closeStatArbPairWithPartner(account, {
        pos: item.pos,
        assetMap,
        fraction: frac,
        reason: `[严控体制降压] 组合保证金 ${snap.marginUtilizationPct.toFixed(0)}% 超出当前体制安全上限(${activeMaxMarginPct}%)，平滑减仓守住现金`,
        closedSet: closedThisCycleSymbols,
        trimmedSet: trimmedThisCycleSymbols,
      });
      if (cnt > 0) {
        executedCount += cnt;
        appendGlobalLog(account, {
          tag: 'RISK',
          title: `[体制降仓] ${item.pos.symbol} ${frac >= 1 ? '清仓' : '减半'}至安全水位`,
          detail: `当前体制保证金上限为 ${activeMaxMarginPct}%，主动压缩风险敞口。`,
          tone: 'amber',
        });
        snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);
      }
    }
  }

  // Focus into 2~4 sniper cores when >=85 conviction hits; otherwise flexible 6~10 seats
  const maxPositions = regimeCautionMode ? 6 : sniperFocusMode ? 4 : regimeAttackMode ? 10 : 8;

  // 3B. Institutional Ant-Position Cleanup & Focus Slot Pruning (清理 <1.5% 占坑小仓 / 集中火力于最强 5~6 只标的)
  const excessCount = Math.max(0, snap.positions.length - maxPositions);
  if (snap.positions.length > 0) {
    const scoredHeld = [...snap.positions].map((pos) => {
      const live = assetMap.get(pos.symbol);
      const assess = live ? assessPositionThesis(pos, live) : null;
      const weight = pos.marginUsedRmb / Math.max(1, snap.totalEquityRmb);
      const sameDir =
        Boolean(live) &&
        ((pos.side === 'LONG' && live!.recommendedAction === 'LONG') ||
          (pos.side === 'SHORT' && live!.recommendedAction === 'SHORT'));
      return {
        pos,
        live,
        health: assess?.healthScore ?? 45,
        ownScore: assess?.ownScore ?? 45,
        weight,
        sameDir,
      };
    });

    // First evict low-conviction AI ant positions (<1.5% weight and not top conviction)
    for (const item of scoredHeld) {
      if (isManualOwnedPosition(item.pos)) continue;
      if (item.pos.pairGroupId) continue; // never break one leg of a StatArb pair
      if (closedThisCycleSymbols.has(item.pos.symbol)) continue;
      if (!item.live || item.live.price <= 0) continue;
      if (item.weight < 0.015 && (!item.sameDir || item.ownScore < 74)) {
        const res = closeGlobalMarginPosition(account, {
          symbol: item.pos.symbol,
          price: item.live.price,
          fxToCny: item.live.fxToCny,
          fraction: 1,
          reason: `[清退蚂蚁杂仓腾席位] 占净资产仅 ${(item.weight * 100).toFixed(2)}% 且评分 ${item.ownScore} 分未达核心重仓线，集中资金到更强标的`,
        });
        if (res.ok && res.fill) {
          executedCount++;
          closedThisCycleSymbols.add(item.pos.symbol);
          appendGlobalLog(account, {
            tag: 'ORDER',
            title: `[清退蚂蚁仓] 平仓 ${item.pos.symbol} 腾出核心席位`,
            detail: `仅占 ${(item.weight * 100).toFixed(2)}% 资金的弱势旧仓已清理，集中兵力于高信念核心。`,
            tone: 'amber',
          });
        }
      }
    }

    snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);

    // If still above focused maxPositions, trim weakest excess mature positions (>= minHoldMinutes) so fresh buys are never killed 30s later
    if (snap.positions.length > maxPositions && excessCount > 0) {
      const remaining = [...snap.positions]
        .map((p) => {
          const live = assetMap.get(p.symbol);
          const health = live ? assessPositionThesis(p, live).healthScore : 40;
          const weight = p.marginUsedRmb / Math.max(1, snap.totalEquityRmb);
          const openedMs = new Date(p.openedAt).getTime();
          const ageMins = Number.isFinite(openedMs) ? Math.max(0, (Date.now() - openedMs) / 60_000) : 99;
          return { pos: p, live, health, weight, ageMins };
        })
        .filter((item) => item.ageMins >= evoBefore.minHoldMinutes)
        .sort((a, b) => a.health - b.health || a.weight - b.weight);

      for (const item of remaining) {
        if (isManualOwnedPosition(item.pos)) continue;
        if (item.pos.pairGroupId) continue;
        if (snap.positions.length <= maxPositions) break;
        if (!item.live || item.live.price <= 0) continue;
        const res = closeGlobalMarginPosition(account, {
          symbol: item.pos.symbol,
          price: item.live.price,
          fxToCny: item.live.fxToCny,
          fraction: 1,
          reason: `[精选聚焦淘汰] 超出 ${maxPositions} 席聚焦上限（体检 ${item.health} 分），淘汰最弱仓位提高资金效率`,
        });
        if (res.ok && res.fill) {
          executedCount++;
          closedThisCycleSymbols.add(item.pos.symbol);
          appendGlobalLog(account, {
            tag: 'ORDER',
            title: `[聚焦淘汰] 清仓 ${item.pos.symbol} (${item.health}分)`,
            detail: `收拢持仓至最强 ${maxPositions} 只高胜率标的。`,
            tone: 'amber',
          });
          snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);
        }
      }
    }
  }

  // 4. Market-Wide Regime & Empty-Cash Discipline ("不一定要买卖，看不好就空仓")
  if (healthyAssets.length === 0) {
    appendGlobalLog(account, {
      tag: 'HOLD',
      title: `${meta.label}暂无完整实时K线源，冻结开仓`,
      detail: '坚持“无真行情与历史因子绝不盲买”纪律，继续保留当前保证金。',
      tone: 'slate',
    });
    return {
      market,
      executedCount,
      skipped: false,
      summary: snap,
    };
  }

  const actionable = healthyAssets
    .filter((a) => a.recommendedAction !== 'FLAT')
    .sort(
      (a, b) =>
        Math.max(b.longScore, b.shortScore) - Math.max(a.longScore, a.shortScore)
    );

  if (regimeChopVeto || actionable.length === 0) {
    // Market-Neutral & Carry Sleeve Rescue in CHOP / Sideways Regime (StatArb Pairs + Funding/Basis Carry)
    const killPre = evaluateGlobalKillSwitch(account, snap);
    if (!killPre.triggered && nonDirNeutralEnabled && snap.marginUtilizationPct < 24 && account.cashRmb >= 30_000) {
      if (sleeves.stat_arb_pairs?.enabled && snap.positions.length + 2 <= maxPositions + 2) {
        const pairPick = evaluateStatArbPairsSignals(market, healthyAssets)[0];
        if (pairPick) {
          const legLong = assetMap.get(pairPick.longSymbol);
          const legShort = assetMap.get(pairPick.shortSymbol);
          if (
            legLong &&
            legShort &&
            !snap.positions.some((p) => p.symbol === legLong.symbol || p.symbol === legShort.symbol) &&
            !evoBefore.blockedSymbols[legLong.symbol] &&
            !evoBefore.blockedSymbols[legShort.symbol]
          ) {
            const pairSliceRmb = Math.min(snap.totalEquityRmb * 0.08, account.cashRmb * 0.35);
            const shortRatio = pairPick.shortHedgeRatio ?? Math.max(0.4, Math.min(2.5, pairPick.hedgeBeta));
            if (pairSliceRmb >= 16_000) {
              const pairRes = openAtomicStatArbPair(account, {
                longAsset: legLong,
                shortAsset: legShort,
                longMarginRmb: pairSliceRmb,
                shortMarginRmb: Number((pairSliceRmb * shortRatio).toFixed(2)),
                leverage: 2,
                reason: pairPick.reason,
                actor: 'AI',
              });
              if (pairRes.ok) {
                executedCount += pairRes.executedCount;
                appendGlobalLog(account, {
                  tag: 'ORDER',
                  title: `[协整配对对冲] 多 ${pairPick.longSymbol} / 空 ${pairPick.shortSymbol} (1:${shortRatio})`,
                  detail: `${pairPick.reason} · 体制 [${regimePosterior.label}]`,
                  tone: 'indigo',
                });
                snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);
              }
            }
          }
        }
      }

      if (sleeves.carry_basis?.enabled && snap.marginUtilizationPct < 24 && snap.positions.length < maxPositions) {
        const carryPick = evaluateCarryBasisSignals(healthyAssets).find(
          (c) =>
            !snap.positions.some((p) => p.symbol === c.symbol) &&
            !evoBefore.blockedSymbols[c.symbol]
        );
        const carryAsset = carryPick ? assetMap.get(carryPick.symbol) : undefined;
        if (carryPick && carryAsset) {
          const carryBudget = Math.min(snap.totalEquityRmb * 0.09, account.cashRmb * 0.4);
          if (carryBudget >= 16_000) {
            const rC = openGlobalMarginPosition(account, {
              asset: carryAsset,
              side: carryPick.side,
              leverage: 2,
              marginBudgetRmb: carryBudget,
              reason: carryPick.reason,
              actor: 'AI',
              strategyId: 'carry_basis',
            });
            if (rC.ok) {
              executedCount += 1;
              appendGlobalLog(account, {
                tag: 'ORDER',
                title: `[Carry费率收租] ${carryPick.side === 'LONG' ? '做多' : '做空'} ${carryPick.symbol} (年化 ${carryPick.annualizedYieldPct}%)`,
                detail: `${carryPick.reason} · 体制 [${regimePosterior.label}]`,
                tone: 'indigo',
              });
              snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);
            }
          }
        }
      }
    }

    if (executedCount === 0) {
      appendGlobalLog(account, {
        tag: 'HOLD',
        title: severeLossDefenseVeto
          ? `${meta.label}触发连亏冷静防御 · 严守现金（0%新开仓）`
          : `${meta.label}震荡观望 · 体制[${regimePosterior.label}]（0%趋势新仓）`,
        detail: `${driver.macroLine}；有效趋势占比仅 ${(trendBreadthRatio * 100).toFixed(0)}%（强信念 ${highConvCount} 只 · 凯利 ${kellyMult.toFixed(2)}x），按华尔街 PM 铁律不勉强找票，静卧现金 ¥${Math.round(snap.cashRmb).toLocaleString('zh-CN')}。`,
        tone: 'slate',
      });
    }
    return {
      market,
      executedCount,
      skipped: false,
      summary: snap,
    };
  }

  const maxMarginUtilPct = activeMaxMarginPct;
  // Reserve ~10% agile T+0 cash buffer below activeMaxMarginPct
  const coreEntryMaxUtilPct = regimeCautionMode
    ? 36
    : regimeAttackMode
      ? Math.max(72, activeMaxMarginPct - 8)
      : 68;
  const effectiveMaxPositions = maxPositions;
  const minTradeSliceRmb = Math.max(12_000, Math.round(snap.totalEquityRmb * 0.008));

  // 4-Pre. Smart Weak-to-Strong Capital Reallocation (卖出滞涨低分持仓 → 立即释放现金/席位加仓强主升/重仓狙击)
  const heldWinnerTargets = [...snap.positions]
    .map((p) => {
      const live = assetMap.get(p.symbol);
      const score = live ? (p.side === 'LONG' ? live.longScore : live.shortScore) : 0;
      const curWeight = p.marginUsedRmb / Math.max(1, snap.totalEquityRmb);
      const maxW = resolveMaxSymWeight(score);
      const sameDir =
        Boolean(live) &&
        ((p.side === 'LONG' && live!.recommendedAction === 'LONG') ||
          (p.side === 'SHORT' && live!.recommendedAction === 'SHORT'));
      return { symbol: p.symbol, score, sameDir, curWeight, maxW, pnlMargin: p.unrealizedPctOnMargin };
    })
    .filter((w) => w.sameDir && w.score >= 75 && w.pnlMargin >= 2.0 && w.curWeight < w.maxW * 0.88)
    .sort((a, b) => b.score - a.score);
  const freshTopTarget = actionable.find(
    (a) =>
      !snap.positions.some((p) => p.symbol === a.symbol) &&
      !evoBefore.blockedSymbols[a.symbol] &&
      Math.max(a.longScore, a.shortScore) >= 76
  );
  const bestUpgradeTarget = heldWinnerTargets[0]
    ? { symbol: heldWinnerTargets[0].symbol, score: heldWinnerTargets[0].score, kind: 'PYRAMID' as const }
    : freshTopTarget
      ? {
          symbol: freshTopTarget.symbol,
          score: Math.max(freshTopTarget.longScore, freshTopTarget.shortScore),
          kind: 'NEW' as const,
        }
      : null;

  const needCapitalForUpgrade =
    Boolean(bestUpgradeTarget) &&
    (snap.marginUtilizationPct >= coreEntryMaxUtilPct - 5 ||
      snap.positions.length >= effectiveMaxPositions ||
      account.cashRmb < minTradeSliceRmb * 2);

  if (needCapitalForUpgrade && bestUpgradeTarget && snap.positions.length > 0) {
    const swapCandidates = [...snap.positions]
      .filter(
        (p) =>
          p.symbol !== bestUpgradeTarget.symbol &&
          !closedThisCycleSymbols.has(p.symbol) &&
          !trimmedThisCycleSymbols.has(p.symbol)
      )
      .map((p) => {
        const live = assetMap.get(p.symbol);
        const assess = live ? assessPositionThesis(p, live) : null;
        return {
          pos: p,
          live,
          ownScore: assess?.ownScore ?? 45,
          healthScore: assess?.healthScore ?? 45,
          ageMins: assess?.ageMins ?? 0,
        };
      })
      .filter(
        (item) =>
          !isManualOwnedPosition(item.pos) &&
          !item.pos.pairGroupId &&
          item.ageMins >= evoBefore.minHoldMinutes &&
          item.ownScore <= 62 &&
          item.healthScore <= bestUpgradeTarget.score - 16
      )
      .sort((a, b) => a.healthScore - b.healthScore || a.pos.unrealizedPctOnMargin - b.pos.unrealizedPctOnMargin);

    for (const weak of swapCandidates.slice(0, 2)) {
      if (!weak.live || weak.live.price <= 0) continue;
      if (snap.marginUtilizationPct < coreEntryMaxUtilPct - 8 && snap.positions.length < effectiveMaxPositions) {
        break;
      }
      const frac = weak.healthScore < 52 || weak.ownScore < 54 || snap.positions.length >= effectiveMaxPositions ? 1 : 0.5;
      const swapReason = `[智能换强调仓] 卖出低动能 ${weak.pos.symbol}(${weak.ownScore}分) → 释放资金${bestUpgradeTarget.kind === 'PYRAMID' ? '加仓赢家' : '换入强主升'} ${bestUpgradeTarget.symbol}(${bestUpgradeTarget.score}分)`;
      const swRes = closeGlobalMarginPosition(account, {
        symbol: weak.pos.symbol,
        price: weak.live.price,
        fxToCny: weak.live.fxToCny,
        fraction: frac,
        reason: swapReason,
      });
      if (swRes.ok && swRes.fill) {
        executedCount++;
        if (frac >= 1) closedThisCycleSymbols.add(weak.pos.symbol);
        else trimmedThisCycleSymbols.add(weak.pos.symbol);
        const pnl = swRes.fill.realizedPnlRmb ?? 0;
        appendGlobalLog(account, {
          tag: 'ORDER',
          title: `[智能换强] ${weak.pos.symbol} ${frac >= 1 ? '全平换仓' : '减半腾资'} · 盈亏 ¥${Math.round(pnl).toLocaleString('zh-CN')}`,
          detail: swapReason,
          tone: pnl >= 0 ? 'rose' : 'amber',
        });
        snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);
      }
    }
  }

  // 4A. High-Conviction Core Weight Scale-Up + T+0 Pullback Re-Entry & Winner Pyramiding
  if (snap.marginUtilizationPct < maxMarginUtilPct - 3 && kellyMult >= 0.55) {
    const fiveMinActionAgo = Date.now() - 5 * 60_000;
    for (const pos of [...snap.positions]) {
      if (isManualOwnedPosition(pos)) continue;
      if (trimmedThisCycleSymbols.has(pos.symbol) || closedThisCycleSymbols.has(pos.symbol)) {
        continue;
      }
      const live = assetMap.get(pos.symbol);
      if (!live || !live.dataHealthy) continue;
      const recentActionOnSymbol = account.trades.some(
        (t) => t.symbol === pos.symbol && new Date(t.time).getTime() >= fiveMinActionAgo
      );
      if (recentActionOnSymbol) continue;

      const vol = Math.max(0.8, live.atr14Pct ?? 2.2);
      const convScore = pos.side === 'LONG' ? live.longScore : live.shortScore;
      const sameDir =
        (pos.side === 'LONG' && live.recommendedAction === 'LONG') ||
        (pos.side === 'SHORT' && live.recommendedAction === 'SHORT');
      const curWeight = pos.marginUsedRmb / Math.max(1, snap.totalEquityRmb);
      const maxSymWeight = resolveMaxSymWeight(convScore);
      const { slicePct: targetWeightPct } = computeConvictionSlice(
        market,
        convScore,
        vol,
        Boolean(live.isDynamicHot),
        kellyMult,
        regimeCautionMode
      );

      // Condition A: Genuine high-conviction core position (or >=85 sniper) is under-sized -> scale up cleanly
      const needsCoreScaleUp =
        sameDir &&
        (!live.isDynamicHot || convScore >= 85) &&
        convScore >= 74 &&
        targetWeightPct > 0 &&
        curWeight < targetWeightPct * 0.65 &&
        snap.marginUtilizationPct < coreEntryMaxUtilPct;

      // Check higher-timeframe MA20 or fast MA5 support intact before buying dips
      const ma20Intact =
        live.ma20 === null ||
        (pos.side === 'LONG'
          ? live.price >= live.ma20 * 0.992
          : live.price <= live.ma20 * 1.008);
      const ma5Intact =
        live.ma5 !== null &&
        (pos.side === 'LONG'
          ? live.price >= live.ma5 * 0.992
          : live.price <= live.ma5 * 1.008);

      // Did we recently trim this symbol on T+0 high-sell or rescue-bounce trim since opening (and not yet bought back)?
      const latestSymTTrade = account.trades.find(
        (t) =>
          t.symbol === pos.symbol &&
          t.time >= pos.openedAt &&
          (t.reason.includes('做T高抛') ||
            t.reason.includes('回踩低吸') ||
            t.reason.includes('反弹降本'))
      );
      const lastTrimTrade =
        latestSymTTrade &&
        (latestSymTTrade.side === 'SELL_LONG' || latestSymTTrade.side === 'COVER_SHORT')
          ? latestSymTTrade
          : undefined;
      const dippedBelowTrim =
        Boolean(lastTrimTrade) &&
        lastTrimTrade!.price > 0 &&
        (pos.side === 'LONG'
          ? live.price <= lastTrimTrade!.price * (1 - Math.max(0.0025, (vol * 0.22) / 100))
          : live.price >= lastTrimTrade!.price * (1 + Math.max(0.0025, (vol * 0.22) / 100)));

      const intradayDip =
        pos.side === 'LONG'
          ? live.changePct <= -Math.max(0.4, vol * 0.28)
          : live.changePct >= Math.max(0.4, vol * 0.28);

      // No-Falling-Knife / No-Short-Squeeze Gate for Pullback Re-Entries
      const knifeVeto =
        (pos.side === 'LONG' && live.changePct <= -2.8) ||
        (pos.side === 'SHORT' && live.changePct >= 1.8);

      const maSupportIntact = ma20Intact || (dippedBelowTrim && (ma5Intact || convScore >= 70));

      const isPullbackDipT =
        sameDir &&
        maSupportIntact &&
        !knifeVeto &&
        convScore >= 66 &&
        (dippedBelowTrim || intradayDip) &&
        curWeight < maxSymWeight;
      const isWinnerPyramid =
        sameDir &&
        convScore >= 73 &&
        pos.unrealizedPctOnMargin >= 3.0 &&
        curWeight < maxSymWeight;

      if ((needsCoreScaleUp || isPullbackDipT || isWinnerPyramid) && account.cashRmb >= minTradeSliceRmb) {
        const prioritizeDipT = isPullbackDipT && dippedBelowTrim;
        const capPctCeiling = needsCoreScaleUp && !prioritizeDipT ? coreEntryMaxUtilPct : maxMarginUtilPct;
        const maxAllowRmb = (snap.totalEquityRmb * capPctCeiling) / 100 - snap.marginLockedRmb;
        const rawDeltaPct = needsCoreScaleUp && !prioritizeDipT
          ? Math.max(0.06, targetWeightPct - curWeight)
          : convScore >= 85
            ? (0.12 + ((convScore - 85) / 15) * 0.08) * kellyMult
            : (0.07 + Math.max(0, (convScore - 68) / 32) * 0.08) * kellyMult;
        const desiredMargin = Math.min(
          snap.totalEquityRmb * rawDeltaPct,
          snap.totalEquityRmb * Math.max(0, maxSymWeight - curWeight),
          maxAllowRmb,
          account.cashRmb * 0.72
        );
        if (desiredMargin >= minTradeSliceRmb) {
          const tag = prioritizeDipT
            ? 'T+0 回踩低吸接回'
            : isPullbackDipT
              ? 'T+0 回踩低吸接回'
              : isWinnerPyramid
                ? '顺势滚雪球加仓'
                : '看好核心补足重仓';
          const safeLev = resolveSafeLeverage(
            market,
            live,
            live.exchangeMaxLeverage ?? meta.maxLeverage,
            kellyMult,
            evoBefore.leverageScale,
            evoBefore.atrHardCapPct
          );
          const appliedLev = needsCoreScaleUp && !prioritizeDipT ? Math.min(pos.leverage, safeLev) : pos.leverage;
          const pyrRes = openGlobalMarginPosition(account, {
            asset: live,
            side: pos.side,
            leverage: appliedLev,
            marginBudgetRmb: desiredMargin,
            reason: `[${tag}] 趋势模型 ${convScore}分 (日内${live.changePct >= 0 ? '+' : ''}${live.changePct}% · ATR ${vol.toFixed(1)}%) · 凯利 ${kellyMult.toFixed(2)}x`,
          });
          if (pyrRes.ok && pyrRes.fill) {
            executedCount++;
            appendGlobalLog(account, {
              tag: 'ORDER',
              title: `[${tag}] ${pos.symbol} 补仓 ¥${Math.round(pyrRes.fill.marginDeltaRmb).toLocaleString('zh-CN')} (${pos.side === 'LONG' ? '买涨' : '买跌'} ${appliedLev}x)`,
              detail: prioritizeDipT
                ? `跌破前高抛做T成交价，动用预留机动现金低吸摊薄成本。`
                : isPullbackDipT
                  ? `日内回踩均线未破位，动用预留机动现金低吸摊薄成本。`
                  : isWinnerPyramid
                    ? `原持仓浮盈 +${pos.unrealizedPctOnMargin.toFixed(1)}% 且趋势继续强化，顺势加码。`
                    : `标的评分高达 ${convScore} 分但原持仓占比仅 ${(curWeight * 100).toFixed(1)}%，按新净值补足核心信念仓位。`,
              tone: pos.side === 'LONG' ? 'rose' : 'emerald',
            });
            snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);
          }
        }
      }
    }
  }

  // 4B. Strict Institutional High-Conviction Entry Sizing (看好才重仓、短线快攻灵活切换)
  const heldSet = new Set(snap.positions.map((p) => p.symbol));
  const fiveMinExitAgo = Date.now() - 5 * 60_000;
  const recentClosedSet = new Set(
    account.trades
      .filter(
        (t) =>
          (t.side === 'SELL_LONG' || t.side === 'COVER_SHORT' || t.side === 'LIQUIDATE') &&
          new Date(t.time).getTime() >= fiveMinExitAgo
      )
      .map((t) => t.symbol)
  );
  const candidates = actionable.filter((a) => {
    if (heldSet.has(a.symbol)) return false;
    if (closedThisCycleSymbols.has(a.symbol) || recentClosedSet.has(a.symbol)) return false;
    if (evoBefore.blockedSymbols[a.symbol]) return false;
    if (newsHeadlines.length > 0) {
      const nImpact = evaluateStockNewsImpact(a.name, a.symbol, a.category, newsHeadlines);
      if (nImpact.vetoReason) return false;
    }
    return true;
  });
  let buysThisCycle = 0;
  let guardSkipNote = '';
  const killCheck = evaluateGlobalKillSwitch(account, snap);
  if (killCheck.triggered) {
    guardSkipNote = killCheck.reason ?? '组合回撤熔断已激活，暂停新开仓';
    if (account.riskControls && !account.riskControls.killSwitchActive) {
      account.riskControls.killSwitchActive = true;
      account.riskControls.killSwitchReason = killCheck.reason;
    }
  }

  // Joint Ledoit-Wolf MVO across BOTH held positions + top new candidates (prevents hidden leverage clustering)
  const toDailyLogRets = (closes: number[] | undefined): number[] => {
    const arr = (closes ?? []).filter((c) => c > 0);
    const out: number[] = [];
    for (let i = 1; i < arr.length; i++) out.push(Math.log(arr[i] / arr[i - 1]));
    return out;
  };
  const mvoInputs = [
    ...snap.positions.slice(0, 6).map((p) => {
      const live = assetMap.get(p.symbol);
      const signedW = (p.side === 'LONG' ? 1 : -1) * (p.marginUsedRmb / Math.max(1, snap.totalEquityRmb));
      const winProb = live?.mlWinProbability ?? 0.54;
      const alphaEdge = Math.max(5, (live?.alphaReport?.netAlphaBps ?? 15) * (0.5 + winProb));
      return {
        symbol: p.symbol,
        expectedAlphaBps: alphaEdge,
        currentWeight: signedW,
        maxAbsWeight: Math.min(0.45, (account.riskControls?.maxSingleWeightPct ?? 35) / 100),
        side: p.side,
        dailyReturns: toDailyLogRets(live?.recentCloses),
      };
    }),
    ...candidates.slice(0, 8).map((c) => {
      const s: 'LONG' | 'SHORT' = c.recommendedAction === 'SHORT' ? 'SHORT' : 'LONG';
      const winProb = c.mlWinProbability ?? 0.55;
      const alphaEdge = Math.max(0, (c.alphaReport?.netAlphaBps ?? 15) * (0.5 + winProb));
      return {
        symbol: c.symbol,
        expectedAlphaBps: alphaEdge,
        currentWeight: 0,
        maxAbsWeight: Math.min(0.45, (account.riskControls?.maxSingleWeightPct ?? 35) / 100),
        side: s,
        dailyReturns: toDailyLogRets(c.recentCloses),
      };
    }),
  ];
  const optWeights = optimizePortfolioWeights({
    assets: mvoInputs,
    grossBudgetLimit: Math.max(0.15, coreEntryMaxUtilPct / 100),
  });

  if (
    !killCheck.triggered &&
    snap.positions.length < effectiveMaxPositions &&
    snap.marginUtilizationPct < coreEntryMaxUtilPct
  ) {
    for (const pick of candidates) {
      if (snap.positions.length >= effectiveMaxPositions || buysThisCycle >= 6) break;
      const maxCoreMarginRmb = (snap.totalEquityRmb * coreEntryMaxUtilPct) / 100;
      const remainingMarginCapacity = maxCoreMarginRmb - snap.marginLockedRmb;
      if (remainingMarginCapacity < minTradeSliceRmb || account.cashRmb < minTradeSliceRmb) break;

      const side = pick.recommendedAction === 'SHORT' ? 'SHORT' : 'LONG';
      const vol = pick.atr14Pct ?? 2.5;
      const sleeveId = classifyGlobalSleeve(
        pick,
        side,
        Boolean(macroNews.macroRiskOn || macroNews.macroRiskOff)
      );
      const sleeveCfg = sleeves[sleeveId];
      if (sleeveCfg && !sleeveCfg.enabled) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol} 匹配策略簇「${sleeveCfg.label}」当前已关闭`;
        }
        continue;
      }

      // Guard 0: Evolved Volatility Ceiling & Direction Penalty Gate (capped smoothly so markets don't starve at 0 trades)
      const dirPenalty = side === 'LONG' ? evoBefore.longPenalty : evoBefore.shortPenalty;
      const evolvedHurdle = Math.min(
        80,
        (regimeCautionMode ? 70 : 66) + Math.min(6, evoBefore.minScoreDelta) + Math.min(4, dirPenalty)
      );
      const baseDirScore = side === 'LONG' ? pick.longScore : pick.shortScore;
      if (vol > evoBefore.atrHardCapPct && baseDirScore < 80) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol}(ATR ${vol.toFixed(1)}%) 超出当前自进化波动硬顶 ${evoBefore.atrHardCapPct}%，过滤高波洗盘风险`;
        }
        continue;
      }

      // Guard A: Correlation & Sector Dispersion Caps (同板块 ≤3~4席 · 单市场同向 ≤5~11席)
      const maxPerSectorSide = regimeAttackMode ? 4 : 3;
      const sameCategorySideCount = snap.positions.filter(
        (p) => p.category === pick.category && p.side === side
      ).length;
      if (sameCategorySideCount >= maxPerSectorSide) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol} 因同板块「${pick.category}」已达 ${maxPerSectorSide} 席同向相关性上限而跳过`;
        }
        continue;
      }
      const sameMarketSideCount = snap.positions.filter((p) => p.side === side).length;
      const maxSameMarketSide = regimeCautionMode ? 5 : regimeAttackMode ? 11 : 8;
      if (sameMarketSideCount >= maxSameMarketSide) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol} 因本市场同向(${side === 'LONG' ? '做多' : '做空'})已达 ${maxSameMarketSide} 席大盘 Beta 保护上限而跳过`;
        }
        continue;
      }

      // Guard A2: Institutional Pairwise Return Correlation Guard (rho <= 0.72) & Pre-Trade TCA Gate
      const heldCloseSeries = snap.positions
        .map((p) => ({
          symbol: p.symbol,
          closes: assetMap.get(p.symbol)?.recentCloses ?? [],
        }))
        .filter((h) => h.closes.length >= 10);
      const corrCheck = checkPortfolioCorrelationRisk(
        pick.recentCloses ?? [],
        heldCloseSeries,
        0.72
      );
      if (corrCheck.blocked) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol} 与现有持仓 ${corrCheck.correlatedSymbol} 日收益相关性达 ${corrCheck.maxCorr.toFixed(2)} (>0.72)，避免重复集中 Beta 风险`;
        }
        continue;
      }
      if (pick.alphaReport && !pick.alphaReport.passesTCA && baseDirScore < 82) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol} 事前 TCA 净预期 Alpha (${pick.alphaReport.netAlphaBps}bps) 不足以覆盖交易摩擦 (${pick.alphaReport.estimatedCostBps}bps)`;
        }
        continue;
      }

      // Guard A3: Single-sector concentration cap (<= 35% of equity) for global equity markets
      if (market === 'HK' || market === 'US' || market === 'JP' || market === 'KR' || market === 'TW') {
        const secCap = checkSectorExposureCap({
          candidateSector: pick.category,
          candidateBudget: snap.totalEquityRmb * 0.18,
          existingPositions: snap.positions.map((p) => ({
            sector: assetMap.get(p.symbol)?.category,
            marketValue: p.marginUsedRmb,
          })),
          totalEquity: snap.totalEquityRmb,
          maxSectorWeightPct: 35,
        });
        if (secCap.blocked) {
          if (!guardSkipNote) {
            guardSkipNote = `${pick.symbol} 所属板块「${secCap.sector}」敞口将达 ${secCap.projectedWeightPct}% (>35%上限)，已由行业风控拦截`;
          }
          continue;
        }
      }

      // Guard B: Strict Anti-Chase, No-Falling-Knife/Squeeze & R:R >= 1.45:1 (<80 fallback) Guard
      const dirIntradayMove = side === 'LONG' ? pick.changePct : -pick.changePct;
      const ma5StretchPct =
        pick.ma5 !== null && pick.ma5 > 0
          ? side === 'LONG'
            ? ((pick.price - pick.ma5) / pick.ma5) * 100
            : ((pick.ma5 - pick.price) / pick.ma5) * 100
          : 0;
      const rsiExhausted =
        (side === 'LONG' && (pick.rsi14 ?? 50) >= evoBefore.maxLongRsi) ||
        (side === 'SHORT' && (pick.rsi14 ?? 50) <= evoBefore.minShortRsi);
      const knifeOrSqueezeEntry =
        (side === 'LONG' && pick.changePct <= -2.5) ||
        (side === 'SHORT' && pick.changePct >= 1.8);
      if (
        dirIntradayMove > Math.max(2.2, vol * 1.25) ||
        ma5StretchPct > Math.max(3.8, vol * 1.9) ||
        rsiExhausted ||
        knifeOrSqueezeEntry
      ) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol} 虽具方向分，但${
            knifeOrSqueezeEntry
              ? '日内正遭遇暴跌/反抽不接飞刀'
              : `日内顺向涨幅/偏离均线已过大(RSI ${pick.rsi14 ?? '--'})，按华尔街防追高纪律空仓等回踩`
          }`;
        }
        continue;
      }

      const convScoreRaw =
        pick.recommendedAction === 'LONG' ? pick.longScore : pick.shortScore;
      const nImpact =
        newsHeadlines.length > 0
          ? evaluateStockNewsImpact(pick.name, pick.symbol, pick.category, newsHeadlines)
          : { vetoReason: null, catalystBonus: 0, catalystNote: null };
      const convScore = Math.max(
        0,
        Math.min(
          100,
          convScoreRaw +
            nImpact.catalystBonus +
            (macroNews.macroRiskOn && sideHint(pick) === 'LONG' ? 3 : 0) +
            (macroNews.macroRiskOff ? (sideHint(pick) === 'LONG' ? -6 : 4) : 0)
        )
      );
      if (convScore < evolvedHurdle) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol}(${convScore}分) 低于自进化开仓门槛 ${evolvedHurdle} 分（基准+${evoBefore.minScoreDelta}${dirPenalty > 0 ? `+方向惩罚${dirPenalty}` : ''}），保留现金`;
        }
        continue;
      }

      // Pre-Trade Institutional Reward-to-Risk Ratio Check (R:R >= 1.45 : 1 unless convScore >= 80)
      const estRiskSpotPct = Math.max(1.4, Math.min(6.0, vol * 1.5));
      const estRewardSpotPct = Math.max(
        0,
        (convScore - 58) * 0.16 + vol * 1.15 - Math.max(0, ma5StretchPct - 1.5) * 0.5
      );
      const rewardRiskRatio = estRewardSpotPct / Math.max(0.5, estRiskSpotPct);
      if (rewardRiskRatio < 1.45 && convScore < 80) {
        if (!guardSkipNote) {
          guardSkipNote = `${pick.symbol}(${convScore}分) 预期盈亏比仅 ${rewardRiskRatio.toFixed(2)}:1 (< 1.45:1 短打底线)，宁缺毋滥放弃`;
        }
        continue;
      }
      const { slicePct: adjSlicePct, betTier } = computeConvictionSlice(
        market,
        convScore,
        vol,
        Boolean(pick.isDynamicHot),
        kellyMult,
        regimeCautionMode
      );
      if (adjSlicePct <= 0) continue;

      const volDiscount = vol >= evoBefore.atrHardCapPct ? 0.55 : 1.0;
      const sleeveScale = sleeveCfg ? Math.max(0.5, Math.min(1.5, sleeveCfg.weightPct / 25)) : 1;
      const banditAlloc = banditRouting.allocations[sleeveId];
      const banditScale = banditAlloc?.sizingMultiplier ?? 1.0;
      const podExitCfg = getPodExitProfile(sleeveId);
      const metaWinProb = pick.mlWinProbability ?? 0.56;
      const metaProbScale = Math.max(0.45, Math.min(1.25, 0.55 + (metaWinProb - 0.5) * 2.2));
      const optW = optWeights.get(pick.symbol);
      const effectiveSlicePct =
        typeof optW === 'number' && optW > 0
          ? Number(((adjSlicePct * 0.5 + optW * 0.5) * metaProbScale).toFixed(4))
          : Number((adjSlicePct * metaProbScale).toFixed(4));
      // Single unified ex-ante annualized volatility target (removes double volTargetFactor * riskParityScale penalty)
      const annAssetVolPct = Math.max(8, vol * Math.sqrt(252) * 0.65);
      const singleVolScale = Math.max(
        0.55,
        Math.min(1.3, (account.riskControls?.volTargetPct ?? 18) / annAssetVolPct)
      );
      const desiredMarginRmb = Math.min(
        snap.totalEquityRmb *
          effectiveSlicePct *
          evoBefore.leverageScale *
          volDiscount *
          sleeveScale *
          banditScale *
          singleVolScale,
        remainingMarginCapacity,
        account.cashRmb * 0.9
      );

      if (desiredMarginRmb < minTradeSliceRmb) continue;

      const lev = resolveSafeLeverage(
        market,
        pick,
        pick.exchangeMaxLeverage ?? meta.maxLeverage,
        kellyMult,
        evoBefore.leverageScale * podExitCfg.leverageCapScale,
        evoBefore.atrHardCapPct
      );
      const styleTag =
        lev >= 7
          ? '主攻高赔率档'
          : lev >= 3.5
            ? '机构趋势档'
            : lev >= 2
              ? '稳健波段档'
              : '轻仓试探档';
      const maxRiskBudget = Math.round(desiredMarginRmb * 0.24);
      const expectedTargetPct = Number((Math.max(6, lev * 3.8)).toFixed(1));
      const fwCheck = evaluateMarketDataFirewall({
        symbol: pick.symbol,
        market,
        price: pick.price,
        prevClose: pick.prevClose,
        recentCloses: pick.recentCloses,
      });
      if (fwCheck.quarantined) {
        appendGlobalLog(account, {
          tag: 'RISK',
          title: `[行情防火墙拦截] ${pick.symbol} 已隔离暂停开仓`,
          detail: fwCheck.reason ?? '行情异常触发防火墙保护',
          tone: 'amber',
        });
        continue;
      }
      const reconCheck = reconcileGlobalSubAccount(account);
      if (reconCheck.aiEntryPaused) {
        appendGlobalLog(account, {
          tag: 'RISK',
          title: `[复式对账熔断] ${market} 子账户暂停 AI 新开仓`,
          detail: reconCheck.diagnostics[0] ?? '账户复式恒等式未平账',
          tone: 'amber',
        });
        break;
      }

      const sorRoute = selectSmartOrderRoute({
        side: side === 'LONG' ? 'LONG' : 'SHORT',
        urgency: 'NORMAL_ENTRY',
        notionalRmb: desiredMarginRmb * lev,
        lastPrice: pick.price,
        spreadBps: pick.spreadBps ?? (pick.atr14Pct ? Math.max(2.5, Math.min(14, pick.atr14Pct * 1.4)) : 4.5),
      });
      if (sorRoute.shouldDefer) {
        appendGlobalLog(account, {
          tag: 'RISK',
          title: `[VPIN 逆向选择保护] ${pick.symbol} 延迟入场`,
          detail: sorRoute.reason,
          tone: 'amber',
        });
        continue;
      }
      const charter = `[${sleeveCfg?.label ?? '量化'}·${styleTag}·${betTier}·SOR:${sorRoute.executionAlgo}] ${convScore}分｜Bandit路由${banditScale.toFixed(2)}x(${routerRegime})｜重仓比例${(adjSlicePct * 100).toFixed(1)}%(ATR ${vol.toFixed(1)}% · 凯利${kellyMult.toFixed(2)}x)｜赔率预期+${expectedTargetPct}%/单笔风控上限¥${maxRiskBudget.toLocaleString('zh-CN')}｜${pick.signalNote}`;

      const res = openGlobalMarginPosition(account, {
        asset: pick,
        side,
        leverage: lev,
        marginBudgetRmb: desiredMarginRmb,
        reason: charter,
        actor: 'AI',
        strategyId: sleeveId,
        orderType: sorRoute.orderType,
        slippageBps: Math.max(0, sorRoute.expectedSlippageBps),
      });
      if (res.ok && res.fill) {
        res.fill.arrivalPrice = pick.price;
        res.fill.executionAlgo = sorRoute.executionAlgo;
        res.fill.implementationShortfallBps = computeImplementationShortfallBps({
          side: side === 'LONG' ? 'LONG' : 'SHORT',
          arrivalPrice: pick.price,
          execPrice: res.fill.price,
        });
        res.fill.makerSavedRmb =
          sorRoute.estimatedMakerSavingBps > 0
            ? Number(((res.fill.notionalRmb * sorRoute.estimatedMakerSavingBps) / 10000).toFixed(1))
            : 0;
      }

      if (res.ok && res.fill) {
        executedCount++;
        buysThisCycle++;
        appendGlobalLog(account, {
          tag: 'ORDER',
          title: `[${styleTag}·${betTier}] ${side === 'LONG' ? '做多' : '做空'} ${pick.symbol} (${pick.name}) · ${lev}x`,
          detail: `保证金 ¥${Math.round(res.fill.marginDeltaRmb).toLocaleString('zh-CN')} (${(adjSlicePct * 100).toFixed(1)}%)｜名义 ¥${Math.round(res.fill.notionalRmb).toLocaleString('zh-CN')}｜聚焦${effectiveMaxPositions}席上限·动态预留机动做T空间`,
          tone: side === 'LONG' ? 'rose' : 'emerald',
        });
        snap = repriceGlobalSubAccount(account, assetMap, feedBundle.fx);
      }
    }
  }

  if (executedCount === 0) {
    const topPick = actionable[0];
    appendGlobalLog(account, {
      tag: snap.positions.length === 0 ? 'HOLD' : 'SCAN',
      title:
        snap.positions.length === 0
          ? `${meta.label}宁缺毋滥空仓待命中（现金 100%）`
          : `${meta.label}巡检维持持仓（保证金 ${snap.marginUtilizationPct.toFixed(0)}% · 净杠杆 ${snap.grossLeverage}x）`,
      detail:
        guardSkipNote ||
        `最强信号 ${topPick.symbol}(${topPick.recommendedAction} ${Math.max(topPick.longScore, topPick.shortScore)}分)，当前持仓 ${snap.positions.length}/${effectiveMaxPositions} 只${regimeCautionMode ? '（谨慎控仓体制≤42%）' : ''}，不勉强开单。`,
      tone: snap.positions.length === 0 ? 'slate' : 'indigo',
    });
  }

  const regimeBucket = regimeChopVeto ? 'PANIC_OFF' : regimeAttackMode ? 'TREND_ON' : 'CHOP_CAUTION';
  const evoAfter = syncGlobalMarketEvolution(market, account, { regimeBucket });
  const newestMut = evoAfter.evolutionHistory[0];
  if (newestMut && newestMut.id !== evoLatestMutId) {
    appendGlobalLog(account, {
      tag: 'MACRO',
      title: `策略自进化触发：已自动改写 ${meta.shortLabel} 规则参数`,
      detail: `${newestMut.trigger} → ${newestMut.changes.join('；')}`,
      tone: 'amber',
    });
  }

  return {
    market,
    executedCount,
    skipped: false,
    summary: repriceGlobalSubAccount(account, assetMap, feedBundle.fx),
  };
}

export function runAllGlobalMarketsQuantCycle(
  accounts: Record<GlobalMarketId, GlobalSubAccountState>,
  feedBundle: GlobalMarketFeedBundle,
  options: {
    targetMarket?: GlobalMarketId | 'ALL';
    force?: boolean;
    newsHeadlines?: NewsHeadlineInput[];
  } = {}
): Record<GlobalMarketId, GlobalCycleOutcome> {
  const outcomes = {} as Record<GlobalMarketId, GlobalCycleOutcome>;
  for (const m of GLOBAL_MARKET_IDS) {
    if (options.targetMarket && options.targetMarket !== 'ALL' && options.targetMarket !== m) {
      const factorMap = new Map((feedBundle.assets[m] ?? []).map((a) => [a.symbol, a]));
      outcomes[m] = {
        market: m,
        executedCount: 0,
        skipped: true,
        skipReason: 'OTHER_TARGET',
        summary: repriceGlobalSubAccount(accounts[m], factorMap, feedBundle.fx),
      };
      continue;
    }
    outcomes[m] = runGlobalMarketQuantCycle(accounts[m], m, feedBundle, {
      force: options.force,
      newsHeadlines: options.newsHeadlines,
    });
  }
  return outcomes;
}

function sideHint(pick: GlobalMarketAssetFactor): 'LONG' | 'SHORT' {
  return pick.recommendedAction === 'SHORT' ? 'SHORT' : 'LONG';
}
