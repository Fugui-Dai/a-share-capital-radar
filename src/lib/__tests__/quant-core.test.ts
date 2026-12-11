import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { renderLearningEntryMarkdown } from '../quant-learning-journal';
import {
  buildRoundTripTrades,
  computeTcaBreakdown,
  summarizeRoundTrips,
  summarizeRoundTripTca,
} from '../round-trip-analytics';
import {
  fitDepth2GbdtModel,
  neutralizeCrossSectionTarget,
  predictGbdtModel,
} from '../quant-ml-trainer';
import { checkEarningsBlackout } from '@/lib/earnings-calendar';
import {
  checkCatalystToxicVeto,
  classifyAnnouncementCatalyst,
  classifyEarningsVerdict,
} from '@/lib/earnings-catalyst';
import {
  buildThreeSecondDecision,
  detectStockTactics,
  diagnoseDailyMarketScript,
  TACTICS_ENCYCLOPEDIA,
} from '@/lib/market-tactics-detector';
import {
  calcTradeRMultiple,
  computePortfolioRiskReport,
  evaluateBacktestSkeptic,
  evaluatePreTradeGate,
  runBlackSwanStressTest,
  summarizeRMultiples,
} from '../quant-guardrails';
import {
  deriveServerCautionLevel,
  loadPersistedDaemonState,
  savePersistedDaemonState,
} from '@/lib/server-autopilot';
import { checkStockUnlockBlackout } from '@/lib/market-unlocks';
import { evaluateAutonomousRegime } from '@/lib/quant-trader';
import {
  formatRmbAsMarketNative,
  MARKET_CURRENCY_META,
  marketNativeToRmb,
  rmbToMarketNative,
} from '@/lib/currency-format';
import { estimateAShareDynamicSlippageBps, repricePaperAccount } from '@/lib/paper-trading';
import {
  buildThreeWayResonancePool,
  classifyLhbSignal,
  evaluateNationalTeamIntent,
  evaluateWallStreetChiefOutlook,
} from '@/lib/capital-intelligence';
import {
  buildWarRoomPromptText,
  detectListingBoard,
  evaluateFourCampWarRoom,
} from '@/lib/four-camp-warroom';
import {
  buildFixedBenchmarkAShareUniverse,
  buildStatArbBacktestPairOrders,
  calcCausalCrypto8hFundingRatePct,
  calcMarketImpactBps,
  computeMonthlyReturnMatrix,
} from '@/lib/backtest-engine';
import {
  buildDailyPnlCalendar,
  computeCurveSharpeRatio,
  computeFactorRadarProfile,
  computePortfolioAllocationBreakdown,
  computePortfolioExposureMatrix,
  decomposeFxVsLocalAlpha,
  evaluateGlobalRiskOverlay,
  evaluatePriceAlerts,
  type PriceAlertRule,
} from '@/lib/portfolio-telemetry';
import {
  closeStatArbPairWithPartner,
  openAtomicStatArbPair,
} from '@/lib/global-quant-trader';
import {
  calcLiquidationPrice,
  closeGlobalMarginPosition,
  createDefaultGlobalSubAccount,
  matchPendingGlobalOrders,
  openGlobalMarginPosition,
  settleCarryAndFunding,
} from '@/lib/global-paper-trading';
import {
  ALL_MARKET_TABS,
  GLOBAL_MARKET_META,
  getGlobalMarketSessionStatus,
  resolveExchangeMaxLeverage,
  resolveInstrumentMicrostructure,
  roundToTickSize,
  snapQtyToLotSize,
} from '@/lib/global-markets';
import { getFxToCny, type GlobalMarketAssetFactor } from '@/lib/global-paper-types';
import {
  createDefaultPaperAccount,
  executePaperOrder,
  matchPendingPaperOrders,
} from '@/lib/paper-trading';
import {
  buildPlainAssetVerdict,
  computeAnalystIntelPacket,
  computeMarketTemperatureGauge,
  computePortfolioConcentrationAdvice,
  computeRealVolatilityCone,
  computeSignalEquilibriumTriangle,
  translatePreTradeGatePlain,
} from '../plain-signal-translator';
import {
  appendIntradayEquityPoint,
  getSellableShares,
  isManualOwnedPosition,
  type OmsOrder,
} from '@/lib/paper-types';
import {
  buildPointInTimeSnapshotsFromSeries,
  labelTripleBarrier,
} from '@/lib/feature-store';
import {
  evaluateStockNewsImpact,
  scanMacroNewsTape,
} from '@/lib/news-catalyst';
import {
  computeMarketRegimePosterior,
  optimizePortfolioWeights,
} from '@/lib/portfolio-optimizer';
import {
  computeCrossMarketRiskSummary,
} from '@/lib/quant-guardrails';
import {
  spearmanRankCorr,
} from '@/lib/quant-alpha-engine';
import {
  localExecutionAdapter,
} from '@/lib/execution-adapter';
import {
  predictMetaWinProbability,
  trainQuantModelOnSnapshots,
} from '@/lib/quant-ml-trainer';
import {
  evaluateCarryBasisSignals,
  evaluateStatArbPairsSignals,
} from '@/lib/stat-arb-engine';
import {
  buildCorrelationMatrix,
  checkPortfolioCorrelationRisk,
  checkSectorExposureCap,
  computeAdaptiveExitLevels,
  computeRawFactorVector,
  evaluateCrossSectionalAlpha,
  evaluateTrailingStopTrigger,
  getASharePriceLimitPct,
  industryNeutralZScore,
  isASharePriceLimitBlocked,
  resolveInstitutionalLeverageCap,
  winsorizeAndZScore,
} from '@/lib/quant-alpha-engine';

describe('Institutional Quant Alpha Engine', () => {
  it('winsorizeAndZScore clips extreme outliers within [-3, +3]', () => {
    const z = winsorizeAndZScore([1, 2, 3, 4, 5, 1000]);
    expect(z).toHaveLength(6);
    for (const v of z) {
      expect(v).toBeGreaterThanOrEqual(-3);
      expect(v).toBeLessThanOrEqual(3);
    }
    expect(z[5]).toBeGreaterThan(z[0]);
  });

  it('industryNeutralZScore normalizes within sectors of >= 3 peers', () => {
    // Bank stocks have lower raw values (1..3), Tech stocks have much higher raw values (100..300)
    // Within each sector, the lowest peer should get negative Z and highest peer positive Z
    const vals = [1, 2, 3, 100, 200, 300];
    const secs = ['银行', '银行', '银行', '半导体', '半导体', '半导体'];
    const { zScores, neutralizedFlags } = industryNeutralZScore(vals, secs);
    expect(neutralizedFlags.every(Boolean)).toBe(true);
    expect(zScores[2]).toBeGreaterThan(0.5); // best bank is positive despite raw value 3 << 100
    expect(zScores[3]).toBeLessThan(-0.5); // worst semi is negative despite raw value 100 >> 3
  });

  it('computeRawFactorVector extracts 12 factors including fundamental valYield & qualityRoe', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 10 + i * 0.25);
    const vec = computeRawFactorVector({
      closes,
      changePct: 1.4,
      flowSignal: 5.5,
      peTtm: 12,
      pb: 1.5,
      roePct: 18.5,
    });
    expect(vec.resMom5d).toBeGreaterThan(0);
    expect(vec.valYield).toBeGreaterThan(5);
    expect(vec.qualityRoe).toBeCloseTo(18.5, 2);
  });

  it('evaluateCrossSectionalAlpha computes ICIR synthesis, TCA pass/fail, and risk-parity scale', () => {
    const mkTrend = (slope: number) =>
      Array.from({ length: 30 }, (_, i) => Number((20 * Math.pow(1 + slope, i)).toFixed(3)));
    const items = [
      { symbol: 'A1', closes: mkTrend(0.015), changePct: 1.5, sector: '科技', peTtm: 15, pb: 2, roePct: 22 },
      { symbol: 'A2', closes: mkTrend(0.008), changePct: 0.7, sector: '科技', peTtm: 22, pb: 3, roePct: 15 },
      { symbol: 'A3', closes: mkTrend(-0.012), changePct: -1.4, sector: '科技', peTtm: 80, pb: 9, roePct: 2 },
      { symbol: 'B1', closes: mkTrend(0.012), changePct: 1.1, sector: '医药', peTtm: 18, pb: 2.2, roePct: 19 },
      { symbol: 'B2', closes: mkTrend(0.002), changePct: 0.1, sector: '医药', peTtm: 30, pb: 3.5, roePct: 10 },
      { symbol: 'B3', closes: mkTrend(-0.01), changePct: -1.2, sector: '医药', peTtm: 95, pb: 8, roePct: 1 },
    ];
    const map = evaluateCrossSectionalAlpha({ items, targetVolPct: 18 });
    const a1 = map.get('A1')!;
    const a3 = map.get('A3')!;
    expect(a1.sectorNeutralized).toBe(true);
    expect(a1.factors).toHaveLength(18);
    expect(a1.compositeZ).toBeGreaterThan(a3.compositeZ);
    expect(a1.riskParityScale).toBeGreaterThanOrEqual(0.45);
    expect(a1.riskParityScale).toBeLessThanOrEqual(1.45);
  });

  it('checkPortfolioCorrelationRisk blocks highly correlated assets (rho > 0.72) and allows uncorrelated ones', () => {
    const base = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i * 0.7) * 8 + i * 0.5);
    const twin = base.map((p) => p * 1.15); // identical returns -> rho = 1.0
    const inverse = base.map((p) => 300 - p); // negatively correlated

    const blockedRes = checkPortfolioCorrelationRisk(
      twin,
      [{ symbol: 'NVDA', closes: base }],
      0.72
    );
    expect(blockedRes.blocked).toBe(true);
    expect(blockedRes.maxCorr).toBeGreaterThan(0.95);

    const safeRes = checkPortfolioCorrelationRisk(
      inverse,
      [{ symbol: 'NVDA', closes: base }],
      0.72
    );
    expect(safeRes.blocked).toBe(false);
  });

  it('buildCorrelationMatrix returns symmetric NxN matrix with unit diagonal', () => {
    const s1 = Array.from({ length: 25 }, (_, i) => 10 + Math.sin(i) * 2 + i * 0.2);
    const s2 = Array.from({ length: 25 }, (_, i) => 50 + Math.cos(i) * 4 + i * 0.1);
    const mat = buildCorrelationMatrix([
      { symbol: 'S1', name: 'Asset1', closes: s1 },
      { symbol: 'S2', name: 'Asset2', closes: s2 },
    ]);
    expect(mat.matrix[0][0]).toBe(1);
    expect(mat.matrix[1][1]).toBe(1);
    expect(mat.matrix[0][1]).toBe(mat.matrix[1][0]);
    expect(mat.diversificationRatio).toBeGreaterThanOrEqual(1);
  });

  it('checkSectorExposureCap blocks single-sector concentration exceeding 35%', () => {
    const res = checkSectorExposureCap({
      candidateSector: '半导体',
      candidateBudget: 180_000,
      existingPositions: [{ sector: '半导体', marketValue: 220_000 }],
      totalEquity: 1_000_000,
      maxSectorWeightPct: 35,
    });
    expect(res.blocked).toBe(true);
    expect(res.projectedWeightPct).toBeCloseTo(40, 1);

    const okRes = checkSectorExposureCap({
      candidateSector: '煤炭',
      candidateBudget: 180_000,
      existingPositions: [{ sector: '半导体', marketValue: 220_000 }],
      totalEquity: 1_000_000,
      maxSectorWeightPct: 35,
    });
    expect(okRes.blocked).toBe(false);
  });

  it('enforces A-share board-specific price limits (10%/20%/30%/5% ST)', () => {
    expect(getASharePriceLimitPct('600519.SH', '贵州茅台', 'stock')).toBe(10);
    expect(getASharePriceLimitPct('300750.SZ', '宁德时代', 'stock')).toBe(20);
    expect(getASharePriceLimitPct('688981.SH', '中芯国际', 'stock')).toBe(20);
    expect(getASharePriceLimitPct('600001.SH', '*ST测试', 'stock')).toBe(5);

    expect(
      isASharePriceLimitBlocked({
        side: 'BUY',
        tsCode: '600519.SH',
        name: '贵州茅台',
        changePct: 9.95,
      }).blocked
    ).toBe(true);

    expect(
      isASharePriceLimitBlocked({
        side: 'SELL',
        tsCode: '300750.SZ',
        name: '宁德时代',
        changePct: -19.95,
      }).blocked
    ).toBe(true);

    expect(
      isASharePriceLimitBlocked({
        side: 'BUY',
        tsCode: '300750.SZ',
        name: '宁德时代',
        changePct: 10.5,
      }).blocked
    ).toBe(false);
  });
});

describe('A-Share Paper OMS, T+1 & TWAP Slicing', () => {
  it('enforces 100-share lots, limit-up rejection, and T+1 sell lock', () => {
    const acc = createDefaultPaperAccount(1_000_000);

    // Locked limit-up buy must be rejected
    const blockedBuy = executePaperOrder({
      account: acc,
      actor: 'MANUAL',
      side: 'BUY',
      tsCode: '600519.SH',
      name: '贵州茅台',
      price: 1500,
      changePct: 10.0,
      requestedShares: 100,
      reason: 'limit-up test',
    });
    expect(blockedBuy.ok).toBe(false);

    // Valid buy executes in 100-share lots
    const buyRes = executePaperOrder({
      account: acc,
      actor: 'MANUAL',
      side: 'BUY',
      tsCode: '600519.SH',
      name: '贵州茅台',
      price: 100,
      changePct: 1.2,
      requestedShares: 350, // rounds down to 300
      reason: 'lot test',
    });
    expect(buyRes.ok).toBe(true);
    expect(buyRes.fill?.shares).toBe(300);

    const pos = buyRes.account.positions[0];
    expect(pos.owner).toBe('MANUAL');
    expect(isManualOwnedPosition(pos)).toBe(true);
    expect(isManualOwnedPosition({ owner: 'AI', strategyId: 'trend_cta' })).toBe(false);
    // Backward compatibility: legacy positions with strategyId='manual' but no owner are treated as MANUAL
    expect(isManualOwnedPosition({ strategyId: 'manual' })).toBe(true);
    // Same-day T+1 sellable shares = 0; next-day sellable = 300
    expect(getSellableShares(pos, pos.lastBuyDate)).toBe(0);
    expect(getSellableShares(pos, '2099-12-31')).toBe(300);

    const sameDaySell = executePaperOrder({
      account: buyRes.account,
      actor: 'MANUAL',
      side: 'SELL',
      tsCode: '600519.SH',
      name: '贵州茅台',
      price: 102,
      changePct: 2.0,
      requestedShares: 300,
      reason: 't+1 lock test',
    });
    expect(sameDaySell.ok).toBe(false);
  });

  it('advances TWAP orders slice-by-slice with >=30s clock gating and blocks passive GET refresh', () => {
    let acc = createDefaultPaperAccount(1_000_000);
    const t0 = Date.parse('2026-12-08T02:00:00.000Z');
    const twapOrder: OmsOrder = {
      id: 'twap-test-1',
      createdAt: new Date(t0).toISOString(),
      updatedAt: new Date(t0).toISOString(),
      market: 'A',
      actor: 'MANUAL',
      strategyId: 'manual',
      symbol: '510300.SH',
      name: '沪深300ETF',
      side: 'BUY',
      orderType: 'TWAP',
      budgetYuan: 200_000,
      twapTotalSlices: 4,
      twapFilledSlices: 1,
      twapIntervalSec: 30,
      lastSliceFilledAt: new Date(t0).toISOString(),
      status: 'WORKING',
    };
    acc = { ...acc, pendingOrders: [twapOrder] };
    const quotes = new Map([
      [
        '510300.SH',
        {
          tsCode: '510300.SH',
          code: '510300',
          name: '沪深300ETF',
          price: 4.0,
          prevClose: 3.98,
          changePct: 0.5,
          volume: 1_000_000,
          amount: 4_000_000,
          mainNetYi: 0,
          superLargeYi: 0,
          mainNetPct: 0,
        },
      ],
    ]);

    // Refreshing within 5s must NOT consume a slice
    const tooEarly = matchPendingPaperOrders(acc, quotes, { nowMs: t0 + 5_000 });
    expect(tooEarly.filledCount).toBe(0);
    acc = tooEarly.account;

    // Passive GET (allowTwap: false) even after 60s must NOT consume a slice
    const passiveGet = matchPendingPaperOrders(acc, quotes, { nowMs: t0 + 60_000, allowTwap: false });
    expect(passiveGet.filledCount).toBe(0);
    acc = passiveGet.account;

    // Advancing clock >= 30s per tick fills remaining 3 slices cleanly
    for (let tick = 1; tick <= 3; tick++) {
      const m = matchPendingPaperOrders(acc, quotes, { nowMs: t0 + tick * 31_000 });
      expect(m.filledCount).toBe(1);
      acc = m.account;
    }
    expect(acc.pendingOrders).toHaveLength(0);
    expect(acc.orderHistory?.[0]?.status).toBe('FILLED');
    expect(acc.orderHistory?.[0]?.twapFilledSlices).toBe(4);
  });
});

describe('Global Margin Liquidation Safety Invariant', () => {
  it('maintains safe liquidation price below entry for LONG and above entry for SHORT across 1x..20x', () => {
    const entry = 100;
    expect(calcLiquidationPrice('LONG', entry, 1, 0.08)).toBe(0);

    for (const lev of [2, 5, 10, 20]) {
      const effectiveMmr = Math.min(0.08, 0.35 / lev);
      const longLiq = calcLiquidationPrice('LONG', entry, lev, effectiveMmr);
      const shortLiq = calcLiquidationPrice('SHORT', entry, lev, effectiveMmr);
      expect(longLiq).toBeGreaterThan(0);
      expect(longLiq).toBeLessThan(entry);
      expect(shortLiq).toBeGreaterThan(entry);
    }
  });
});

describe('LHB Seat-Gene & National Team Capital Intelligence', () => {
  it('classifies institutional main-force vs quant churn vs retail baghold correctly', () => {
    const inst = classifyLhbSignal({
      code: '000001',
      tsCode: '000001.SZ',
      name: '机构测试',
      tradeDate: '2026-12-05',
      close: 15,
      changePct: 8.2,
      netYi: 1.6,
      buyYi: 2.1,
      sellYi: 0.5,
      reason: '连续三个交易日内涨幅偏离值累计达20%',
    });
    expect(inst.archetype).toBe('INST_MAIN');
    expect(inst.scoreDelta).toBeGreaterThan(0);

    const quant = classifyLhbSignal({
      code: '000002',
      tsCode: '000002.SZ',
      name: '量化对倒测试',
      tradeDate: '2026-12-05',
      close: 25,
      changePct: 9.9,
      netYi: 0.08,
      buyYi: 1.4,
      sellYi: 1.32,
      reason: '日换手率达到35%',
    });
    expect(quant.archetype).toBe('QUANT_CHURN');
    expect(quant.scoreDelta).toBeLessThan(0);
  });

  it('evaluates National Team tactical intent and builds 3-way resonance pool excluding traps', () => {
    const intent = evaluateNationalTeamIntent({
      resonanceScore: {
        totalScore: 76,
        level: '强力护盘',
        volumeFactor: 35,
        divergenceFactor: 20,
        synergyFactor: 21,
        summary: 'test',
      },
      etfShares: {
        updatedAt: '2026-12-05T07:00:00Z',
        latestDate: '2026-12-05',
        latestTotalNetFlowYi: 12,
        period5dNetFlowYi: 30,
        period10dNetFlowYi: 65,
        snapshots: [],
        dailyFlowBars: [],
      },
      holdingsIncreaseCount: 60,
      holdingsReduceCount: 20,
      holdingsNewCount: 15,
    });
    expect(intent.stance).toBe('TRUE_SUPPORT');

    const pool = buildThreeWayResonancePool({
      holdingsRecords: [
        {
          tsCode: '600519.SH',
          name: '共振测试',
          industry: '半导体',
          marketValueYi: 50,
          changeType: '增持',
        } as unknown as Parameters<typeof buildThreeWayResonancePool>[0]['holdingsRecords'][number],
      ],
      lhbList: [
        {
          code: '600519',
          tsCode: '600519.SH',
          name: '共振测试',
          tradeDate: '2026-12-05',
          close: 100,
          changePct: 7.5,
          netYi: 1.5,
          buyYi: 2.0,
          sellYi: 0.5,
          reason: '连续三个交易日涨幅偏离',
        },
      ],
      topInflowSectors: ['半导体'],
    });
    expect(pool).toHaveLength(1);
    expect(pool[0].resonanceLevel).toBe(3);
  });

  it('produces probability-weighted Wall Street scenarios summing to 100% across global regimes', () => {
    const squeeze = evaluateWallStreetChiefOutlook({
      marketFlow: {
        updatedAt: '2026-12-05T07:00:00Z',
        indices: [],
        breadth: { totalTurnoverYi: 15000, upCount: 15, downCount: 30, flatCount: 3, breadthLabel: '' },
        indexSeries: [],
        sectors: [],
        totalSectorMainNetYi: -210,
        globalWindvanes: [
          { symbol: 'USDCNH', name: '离岸RMB', price: 7.31, changePct: 0.48, category: 'fx' },
          { symbol: 'DXY', name: '美元指数', price: 106.5, changePct: 0.55, category: 'fx' },
          { symbol: 'CHA50', name: '富时A50', price: 13100, changePct: -0.9 },
        ],
      },
    });
    expect(squeeze.globalRegimeId).toBe('DOLLAR_SQUEEZE');
    expect(squeeze.pillars).toHaveLength(4);
    expect(squeeze.invalidationTriggers.length).toBeGreaterThanOrEqual(3);
    const sumProb = squeeze.scenarios.reduce((s, sc) => s + sc.probabilityPct, 0);
    expect(sumProb).toBe(100);
    const bear = squeeze.scenarios.find((s) => s.id === 'BEAR')!;
    const bull = squeeze.scenarios.find((s) => s.id === 'BULL')!;
    expect(bear.probabilityPct).toBeGreaterThan(bull.probabilityPct);
  });
});

describe('quants.md Guardrails: Backtest Skeptic, Pre-Trade Gate, R-Multiple & VaR', () => {
  it('evaluates Backtest Skeptic PASS, FIX, and REJECT verdicts accurately', () => {
    const passAudit = evaluateBacktestSkeptic({
      closedTrades: 18,
      initialCapitalRmb: 1_000_000,
      totalFeesRmb: 12_000,
      totalCarryRmb: 3_000,
      maxDrawdownPct: 10.5,
      sharpeRatio: 1.45,
      walkForward: {
        inSampleReturnPct: 12,
        outOfSampleReturnPct: 7.5,
        inSampleSharpe: 1.5,
        outOfSampleSharpe: 1.1,
        oosPass: true,
      },
    });
    expect(passAudit.verdict).toBe('PASS');
    expect(passAudit.score).toBeGreaterThanOrEqual(85);

    const rejectAudit = evaluateBacktestSkeptic({
      closedTrades: 3,
      initialCapitalRmb: 1_000_000,
      totalFeesRmb: 5_000,
      totalCarryRmb: 0,
      maxDrawdownPct: 32,
      sharpeRatio: -1.2,
      walkForward: {
        inSampleReturnPct: 15,
        outOfSampleReturnPct: -11,
        inSampleSharpe: 1.8,
        outOfSampleSharpe: -1.1,
        oosPass: false,
      },
    });
    expect(rejectAudit.verdict).toBe('REJECT');
    expect(rejectAudit.checks.some((c) => c.id === 'sample_size' && c.status === 'REJECT')).toBe(true);
    expect(rejectAudit.checks.some((c) => c.id === 'oos_walkforward' && c.status === 'REJECT')).toBe(true);
  });

  it('enforces graded Pre-Trade Gate (blocks risky opens, always allows risk-reducing exits)', () => {
    const blockedDailyLoss = evaluatePreTradeGate({
      isRiskReducing: false,
      price: 100,
      dataHealthy: true,
      orderNotionalRmb: 200_000,
      totalEquityRmb: 1_000_000,
      todayRealizedPnlRmb: -85_000, // -8.5% exceeds default -8%
      stopLossPct: 5,
    });
    expect(blockedDailyLoss.verdict).toBe('NO_GO');
    expect(blockedDailyLoss.blockedReason).toContain('日内亏损熔断');

    const blockedNotional = evaluatePreTradeGate({
      isRiskReducing: false,
      price: 100,
      dataHealthy: true,
      orderNotionalRmb: 1_800_000, // exceeds default 1.5M cap
      totalEquityRmb: 2_000_000,
      todayRealizedPnlRmb: 0,
      stopLossPct: 5,
    });
    expect(blockedNotional.verdict).toBe('NO_GO');
    expect(blockedNotional.blockedReason).toContain('单笔名义上限');

    const manualLargeNotional = evaluatePreTradeGate({
      actor: 'MANUAL',
      isRiskReducing: false,
      price: 100,
      dataHealthy: true,
      orderNotionalRmb: 10_367_650,
      totalEquityRmb: 2_000_000,
      todayRealizedPnlRmb: 0,
      stopLossPct: 5,
    });
    expect(manualLargeNotional.verdict).toBe('GO');
    expect(manualLargeNotional.checks.some((c) => c.id === 'order_notional_cap' && c.status === 'WARN')).toBe(true);

    const exitAlwaysGo = evaluatePreTradeGate({
      isRiskReducing: true,
      price: 100,
      dataHealthy: true,
      orderNotionalRmb: 3_000_000,
      totalEquityRmb: 1_000_000,
      todayRealizedPnlRmb: -120_000,
      riskControls: { killSwitchActive: true, killSwitchReason: 'test kill' },
    });
    expect(exitAlwaysGo.verdict).toBe('GO');

    const unrestrictedGo = evaluatePreTradeGate({
      isRiskReducing: false,
      price: 100,
      dataHealthy: true,
      orderNotionalRmb: 50_000_000,
      totalEquityRmb: 1_000_000,
      todayRealizedPnlRmb: -500_000,
      stopLossPct: 5,
      riskControls: {
        maxDrawdownKillPct: 100,
        dailyLossLimitPct: 100,
        maxSingleOrderNotionalRmb: 100_000_000,
      },
    });
    expect(unrestrictedGo.verdict).toBe('GO');
  });

  it('computes R-Multiples with 5% fallback and historical VaR / stress tests', () => {
    const exactR = calcTradeRMultiple({
      realizedPnlRmb: 20_000,
      notionalRmb: 200_000,
      stopLossPct: 5,
    });
    expect(exactR.initialRiskRmb).toBe(10_000);
    expect(exactR.rMultiple).toBe(2);
    expect(exactR.estimated).toBe(false);

    const legacyR = calcTradeRMultiple({
      realizedPnlRmb: -5_000,
      notionalRmb: 100_000,
    });
    expect(legacyR.rMultiple).toBe(-1);
    expect(legacyR.estimated).toBe(true);

    const rSum = summarizeRMultiples([2, -1, 1.5, -0.5]);
    expect(rSum.count).toBe(4);
    expect(rSum.expectancyR).toBe(0.5);
    expect(rSum.winRatePct).toBe(50);

    const riskReport = computePortfolioRiskReport({
      totalEquityRmb: 1_000_000,
      dailyEquitySeries: [
        1_000_000, 990_000, 1_010_000, 975_000, 985_000, 960_000, 995_000, 1_020_000,
      ],
      positions: [
        {
          market: 'US',
          symbol: 'NVDA',
          name: 'NVIDIA',
          side: 'LONG',
          notionalRmb: 600_000,
          marginRmb: 200_000,
          leverage: 3,
        },
        {
          market: 'CRYPTO',
          symbol: 'BTC-USDT',
          name: 'Bitcoin',
          side: 'SHORT',
          notionalRmb: 200_000,
          marginRmb: 50_000,
          leverage: 4,
        },
      ],
    });
    expect(riskReport.grossExposureRmb).toBe(800_000);
    expect(riskReport.netExposureRmb).toBe(400_000);
    expect(riskReport.var95Pct).toBeGreaterThan(0);
    expect(riskReport.stressScenarios).toHaveLength(4);
    const drop10 = riskReport.stressScenarios.find((s) => s.id === 'market_drop_10');
    expect(drop10?.estimatedPnlRmb).toBe(-40_000);
  });
});

describe('Continuous Quant Learning Journal Export', () => {
  it('renders honest zero-sample markdown without fabricating metrics', () => {
    const md = renderLearningEntryMarkdown({
      id: 'DAILY-2026-12-05',
      cadence: 'DAILY',
      periodKey: '2026-12-05',
      periodLabel: '日度复盘 2026-12-05',
      generatedAt: '2026-12-05T07:10:00.000Z',
      source: 'MANUAL',
      totalClosedTrades: 0,
      overallWinRatePct: null,
      totalRealizedPnlRmb: 0,
      soldTooEarlyTotal: 0,
      dodgedDropTotal: 0,
      marketBreakdown: [],
      sleeveBreakdown: [],
      mistakeBook: [],
      factorIcRank: [],
      actionChecklist: ['本周期（2026-12-05）尚无已平仓成交样本；保持当前基准权重。'],
    });
    expect(md).toContain('# 日度复盘 2026-12-05');
    expect(md).toContain('综合胜率**：--');
    expect(md).toContain('尚无已平仓成交样本');
  });
});

describe('Institutional ATR-Adaptive Risk, Trailing Stop & Round-Trip Analytics', () => {
  it('enforces institutional leverage caps by asset class and ATR volatility', () => {
    expect(resolveInstitutionalLeverageCap({ market: 'US', atr14Pct: 2.0, convictionScore: 88, marketMaxLeverage: 10 })).toBe(3.0);
    expect(resolveInstitutionalLeverageCap({ market: 'FUT', atr14Pct: 2.0, convictionScore: 88, marketMaxLeverage: 10 })).toBe(4.0);
    expect(resolveInstitutionalLeverageCap({ market: 'CRYPTO', atr14Pct: 3.0, convictionScore: 88, marketMaxLeverage: 10 })).toBe(5.0);
    expect(resolveInstitutionalLeverageCap({ market: 'CRYPTO', atr14Pct: 3.0, isDynamicHot: true, marketMaxLeverage: 10 })).toBe(3.0);
    // Extreme ATR compresses leverage to <= 1.5x
    expect(resolveInstitutionalLeverageCap({ market: 'CRYPTO', atr14Pct: 9.0, convictionScore: 90, marketMaxLeverage: 10 })).toBe(1.5);
  });

  it('computes ATR-adaptive stop-loss and 1.5R breakeven trailing triggers', () => {
    const levels = computeAdaptiveExitLevels({
      entryPrice: 100,
      side: 'LONG',
      atr14Pct: 2.5,
      leverage: 3,
    });
    expect(levels.stopLossSpotPct).toBe(5);
    expect(levels.marginHardStopPct).toBe(-15);
    expect(levels.breakevenArmSpotPct).toBe(7.5);
    expect(levels.stopLossPrice).toBe(95);

    // Peak +8% (> 1.5R), live retraces to 104 (4% drop > 3.75% callback) -> triggers breakeven/trailing win
    const trailHit = evaluateTrailingStopTrigger({
      side: 'LONG',
      entryPrice: 100,
      peakPrice: 108,
      troughPrice: 99,
      livePrice: 103.5,
      callbackPct: 3.75,
      initialStopPct: 5,
    });
    expect(trailHit.breakevenArmed).toBe(true);
    expect(trailHit.triggered).toBe(true);
    expect(trailHit.reason).toContain('1.5R');
  });

  it('pairs A-share entry and exit fills into Round-Trip analytics with capture efficiency', () => {
    const mockSummary = {
      ...createDefaultPaperAccount(1_000_000),
      todayDate: '2026-12-05',
      marketValue: 0,
      totalAssets: 1_010_000,
      totalPnl: 10_000,
      totalReturnPct: 1,
      unrealizedPnl: 0,
      realizedPnlTotal: 10_000,
      positionRatioPct: 0,
      winTrades: 1,
      closedTrades: 1,
      winRatePct: 100,
      trades: [
        {
          id: 't-sell',
          time: '2026-12-05T14:30:00.000Z',
          date: '2026-12-05',
          actor: 'AI' as const,
          strategyId: 'trend_cta' as const,
          orderType: 'TRAILING_STOP' as const,
          slippageBps: 2,
          holdMinutes: 180,
          mfePct: 12,
          maePct: -1.5,
          side: 'SELL' as const,
          tsCode: '600519.SH',
          name: '贵州茅台',
          assetType: 'stock' as const,
          shares: 100,
          price: 1650,
          amount: 165_000,
          fee: 41.25,
          stampDuty: 82.5,
          realizedPnl: 14_800,
          initialRiskRmb: 7_500,
          rMultiple: 1.97,
          reason: '触发追踪止盈',
        },
        {
          id: 't-buy',
          time: '2026-12-05T11:30:00.000Z',
          date: '2026-12-05',
          actor: 'AI' as const,
          strategyId: 'trend_cta' as const,
          orderType: 'MARKET' as const,
          slippageBps: 2,
          side: 'BUY' as const,
          tsCode: '600519.SH',
          name: '贵州茅台',
          assetType: 'stock' as const,
          shares: 100,
          price: 1500,
          amount: 150_000,
          fee: 37.5,
          stampDuty: 0,
          realizedPnl: null,
          reason: '趋势CTA主升入场',
        },
      ],
    };

    const rounds = buildRoundTripTrades(mockSummary, null);
    expect(rounds).toHaveLength(1);
    expect(rounds[0].entryPrice).toBe(1500);
    expect(rounds[0].exitPrice).toBe(1650);
    expect(rounds[0].returnPct).toBe(10);
    expect(rounds[0].captureEfficiencyPct).toBeCloseTo(83.3, 1);
    expect(rounds[0].holdMinutes).toBe(180);

    const summary = summarizeRoundTrips(rounds);
    expect(summary.totalRounds).toBe(1);
    expect(summary.winRatePct).toBe(100);
    expect(summary.sleeveMatrix[0].strategyId).toBe('trend_cta');
  });
});

describe('HK Stock Paper Trading Integration', () => {
  it('registers HK market metadata, HKD FX conversion, and HKEX trading hours', () => {
    expect(ALL_MARKET_TABS).toContain('HK');
    expect(GLOBAL_MARKET_META.HK.shortLabel).toBe('港股');
    expect(GLOBAL_MARKET_META.HK.allowShort).toBe(true);
    expect(
      getFxToCny('HKD', {
        USD_CNY: 7.25,
        HKD_CNY: 0.93,
        JPY_CNY: 0.048,
        KRW_CNY: 0.0052,
        TWD_CNY: 0.22,
        USDT_CNY: 7.25,
        usdcnhChgPct: null,
        usdhkd: 7.8,
        usdhkdChgPct: null,
        usdjpy: null,
        usdjpyChgPct: null,
        usdkrw: null,
        usdkrwChgPct: null,
        usdtwd: null,
        usdtwdChgPct: null,
        updatedAt: '2026-12-07T08:00:00Z',
      })
    ).toBe(0.93);

    // Monday 10:30 HKT -> open
    expect(getGlobalMarketSessionStatus('HK', new Date('2026-12-07T10:30:00+08:00')).open).toBe(true);
    // Monday 12:30 HKT -> midday lunch break
    const lunch = getGlobalMarketSessionStatus('HK', new Date('2026-12-07T12:30:00+08:00'));
    expect(lunch.open).toBe(false);
    expect(lunch.label).toBe('港股午休');
    // Monday 14:30 HKT -> open
    expect(getGlobalMarketSessionStatus('HK', new Date('2026-12-07T14:30:00+08:00')).open).toBe(true);
  });

  it('opens and closes HKD margin positions with CNY conversion and R-multiple tracking', () => {
    const acc = createDefaultGlobalSubAccount('HK', 1_000_000);
    const asset: GlobalMarketAssetFactor = {
      symbol: '0700.HK',
      name: '腾讯控股',
      market: 'HK',
      category: '港股核心互联网',
      currency: 'HKD',
      price: 400,
      prevClose: 395,
      changePct: 1.27,
      fxToCny: 0.92,
      volume24hUsd: null,
      fundingRatePct: null,
      ma5: 396,
      ma20: 385,
      ma60: 370,
      ret5dPct: 2.5,
      ret20dPct: 6.1,
      atr14Pct: 2.3,
      rsi14: 58,
      trendRegime: 'STRONG_UP',
      longScore: 82,
      shortScore: 22,
      recommendedAction: 'LONG',
      recommendedLeverage: 2.5,
      signalNote: '恒生科技趋势共振',
      klineBars: 60,
      dataHealthy: true,
      decimals: 2,
    };

    const openRes = openGlobalMarginPosition(acc, {
      asset,
      side: 'LONG',
      leverage: 2,
      marginBudgetRmb: 150_000,
      reason: '港股核心龙头做多测试',
      actor: 'MANUAL',
      strategyId: 'manual',
    });
    expect(openRes.ok).toBe(true);
    expect(acc.positions).toHaveLength(1);
    expect(acc.positions[0].currency).toBe('HKD');

    const closeRes = closeGlobalMarginPosition(acc, {
      symbol: '0700.HK',
      price: 420,
      fxToCny: 0.92,
      fraction: 1,
      reason: '港股止盈平仓测试',
      actor: 'MANUAL',
      strategyId: 'manual',
    });
    expect(closeRes.ok).toBe(true);
    expect(acc.positions).toHaveLength(0);
    expect(closeRes.fill?.realizedPnlRmb).toBeGreaterThan(0);
    expect(typeof closeRes.fill?.rMultiple).toBe('number');
  });

  it('honors per-instrument exchange max leverage up to 100x with safe liquidation bounds', () => {
    expect(GLOBAL_MARKET_META.CRYPTO.maxLeverage).toBe(100);
    expect(GLOBAL_MARKET_META.FUT.maxLeverage).toBe(20);
    expect(
      resolveExchangeMaxLeverage({ symbol: 'BTC-USDT', market: 'CRYPTO', maintenanceMarginRate: 0.08 })
    ).toBe(100);
    expect(
      resolveExchangeMaxLeverage({ symbol: 'DOGE-USDT', market: 'CRYPTO', maintenanceMarginRate: 0.08 })
    ).toBe(50);
    expect(
      resolveExchangeMaxLeverage({ symbol: 'ES=F', market: 'FUT', maintenanceMarginRate: 0.08 })
    ).toBe(20);
    expect(
      resolveExchangeMaxLeverage({ symbol: 'SI=F', market: 'FUT', maintenanceMarginRate: 0.08 })
    ).toBe(10);

    const acc = createDefaultGlobalSubAccount('CRYPTO', 1_000_000);
    const btc: GlobalMarketAssetFactor = {
      symbol: 'BTC-USDT',
      name: 'BTC 永续合约',
      market: 'CRYPTO',
      category: '数字黄金旗舰',
      currency: 'USDT',
      price: 100_000,
      prevClose: 99_000,
      changePct: 1.01,
      fxToCny: 7.2,
      volume24hUsd: 1_000_000_000,
      fundingRatePct: 0.01,
      ma5: 99_500,
      ma20: 98_000,
      ma60: 95_000,
      ret5dPct: 3.0,
      ret20dPct: 8.0,
      atr14Pct: 3.0,
      rsi14: 60,
      trendRegime: 'UP',
      longScore: 80,
      shortScore: 25,
      recommendedAction: 'LONG',
      recommendedLeverage: 5,
      exchangeMaxLeverage: 100,
      signalNote: 'BTC 100x test',
      klineBars: 60,
      dataHealthy: true,
      decimals: 1,
    };

    const res100 = openGlobalMarginPosition(acc, {
      asset: btc,
      side: 'LONG',
      leverage: 100,
      marginBudgetRmb: 50_000,
      reason: '100x 实盘级杠杆测试',
      actor: 'MANUAL',
      strategyId: 'manual',
    });
    expect(res100.ok).toBe(true);
    expect(acc.positions[0].leverage).toBe(100);
    expect(acc.positions[0].liquidationPrice).toBeGreaterThan(0);
    expect(acc.positions[0].liquidationPrice).toBeLessThan(100_000);
    expect(acc.positions[0].stopLossPct).toBeLessThan(0.65);

    const lvl = computeAdaptiveExitLevels({
      entryPrice: 100_000,
      side: 'LONG',
      atr14Pct: 3.0,
      leverage: 100,
    });
    expect(lvl.stopLossSpotPct).toBeLessThanOrEqual(0.62);
    expect(lvl.stopLossPrice).toBeGreaterThan(acc.positions[0].liquidationPrice);

    const doge: GlobalMarketAssetFactor = {
      ...btc,
      symbol: 'DOGE-USDT',
      name: 'DOGE 永续合约',
      price: 0.4,
      prevClose: 0.39,
      exchangeMaxLeverage: 50,
    };
    const resDoge = openGlobalMarginPosition(acc, {
      asset: doge,
      side: 'SHORT',
      leverage: 100,
      marginBudgetRmb: 50_000,
      reason: 'DOGE 交易所上限 50x 钳制测试',
      actor: 'MANUAL',
      strategyId: 'manual',
    });
    expect(resDoge.ok).toBe(true);
    expect(acc.positions[1].leverage).toBe(50);
    expect(acc.positions[1].liquidationPrice).toBeGreaterThan(0.4);
  });

  it('builds leakage-free Point-in-Time snapshots & trains Purged Walk-Forward Ridge + Meta-Labeler', () => {
    const mkBars = (sym: string, drift: number) =>
      Array.from({ length: 85 }, (_, i) => {
        const px = Number((100 * Math.pow(1 + drift + Math.sin(i * 0.45) * 0.008, i)).toFixed(3));
        return {
          date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
          high: Number((px * 1.015).toFixed(3)),
          low: Number((px * 0.985).toFixed(3)),
          close: px,
          volume: 1_000_000 + i * 10_000,
        };
      });

    const snaps = buildPointInTimeSnapshotsFromSeries({
      series: [
        { symbol: 'A_BULL', sector: 'Tech', bars: mkBars('A_BULL', 0.004) },
        { symbol: 'B_MILD', sector: 'Tech', bars: mkBars('B_MILD', 0.001) },
        { symbol: 'C_BEAR', sector: 'Energy', bars: mkBars('C_BEAR', -0.003) },
      ],
      maxStepsPerSymbol: 35,
      horizon: 5,
    });
    expect(snaps.length).toBeGreaterThanOrEqual(90);

    const tb = labelTripleBarrier({
      entryPrice: 100,
      futureBars: [
        { high: 101, low: 99, close: 100.5 },
        { high: 106, low: 100, close: 105 },
      ],
      atrPct: 2.0,
      upMult: 2.0,
      dnMult: 1.2,
      horizon: 5,
    });
    expect(tb.label).toBe(1);
    expect(tb.barrierReturnPct).toBeCloseTo(4.0, 1);

    const model = trainQuantModelOnSnapshots('US', snaps);
    expect(model.sampleCount).toBe(snaps.length);
    expect(model.metaLabeler.brierScore).toBeLessThanOrEqual(0.5);
    const pWin = predictMetaWinProbability(model.metaLabeler, {
      absSignalZ: 1.5,
      atrPct: 2.2,
      regimeVol: 2.2,
      directionSign: 1,
      flowStrength: 4,
    });
    expect(pWin).toBeGreaterThan(0);
    expect(pWin).toBeLessThan(1);
  });

  it('scores bilingual time-decayed news, Carry/StatArb signals, and Ledoit-Wolf optimizer weights', () => {
    const enVeto = evaluateStockNewsImpact('Tesla', 'TSLA', 'Auto', [
      { title: 'SEC charges Tesla executive with accounting fraud', publishedAt: new Date().toISOString() },
    ]);
    expect(enVeto.vetoReason).not.toBeNull();

    const staleTime = new Date(Date.now() - 48 * 3600_000).toISOString();
    const freshTime = new Date().toISOString();
    const freshScan = scanMacroNewsTape([{ title: 'Fed signals dovish pivot and rate cut', publishedAt: freshTime }]);
    const staleScan = scanMacroNewsTape([{ title: 'Fed signals dovish pivot and rate cut', publishedAt: staleTime }]);
    expect(freshScan.macroSentimentScore).toBeGreaterThan(staleScan.macroSentimentScore);

    const regime = computeMarketRegimePosterior({ avgAtrPct: 2.1, trendSharePct: 68, vixPrice: 16 });
    expect(regime.trendProb + regime.chopProb + regime.crisisProb).toBeCloseTo(1.0, 2);
    expect(regime.dominantRegime).toBe('TREND_ON');

    const base = Array.from({ length: 28 }, (_, i) =>
      Number((100 * Math.pow(1.004, i) * (1 + Math.sin(i * 0.7) * 0.035)).toFixed(2))
    );
    const rich = base.map((v, i) =>
      Number((v * (i === 27 ? 1.045 : 1 + Math.sin(i * 0.5) * 0.004)).toFixed(2))
    );
    const baseAsset: GlobalMarketAssetFactor = {
      symbol: 'BTC-USDT',
      name: 'BTC',
      market: 'CRYPTO',
      category: 'L1',
      currency: 'USDT',
      price: rich[27],
      prevClose: rich[26],
      changePct: 12,
      fxToCny: 7.2,
      volume24hUsd: 1e9,
      fundingRatePct: 0.04,
      basisPct: 0.25,
      ma5: rich[25],
      ma20: rich[15],
      ma60: rich[5],
      ret5dPct: 4,
      ret20dPct: 10,
      atr14Pct: 2.8,
      rsi14: 64,
      trendRegime: 'UP',
      longScore: 76,
      shortScore: 28,
      recommendedAction: 'LONG',
      recommendedLeverage: 3,
      signalNote: 'test',
      klineBars: 60,
      recentCloses: rich,
      dataHealthy: true,
      decimals: 2,
    };
    const carryList = evaluateCarryBasisSignals([baseAsset]);
    expect(carryList).toHaveLength(1);
    expect(carryList[0].side).toBe('SHORT');

    const pairAssetB: GlobalMarketAssetFactor = {
      ...baseAsset,
      symbol: 'ETH-USDT',
      name: 'ETH',
      price: base[27],
      recentCloses: base,
    };
    const pairs = evaluateStatArbPairsSignals('CRYPTO', [baseAsset, pairAssetB]);
    expect(pairs.length).toBeGreaterThanOrEqual(1);
    expect(pairs[0].shortSymbol).toBe('BTC-USDT');
    expect(pairs[0].longSymbol).toBe('ETH-USDT');

    const opt = optimizePortfolioWeights({
      assets: [
        { symbol: 'A', expectedAlphaBps: 80, currentWeight: 0, maxAbsWeight: 0.35, side: 'LONG', dailyReturns: [0.01, -0.005, 0.012, 0.008, -0.003] },
        { symbol: 'B', expectedAlphaBps: 40, currentWeight: 0, maxAbsWeight: 0.35, side: 'SHORT', dailyReturns: [-0.008, 0.004, -0.01, -0.005, 0.002] },
      ],
      grossBudgetLimit: 0.5,
    });
    const sumW = (opt.get('A') ?? 0) + (opt.get('B') ?? 0);
    expect(sumW).toBeLessThanOrEqual(0.5001);
    expect(opt.get('A')).toBeGreaterThan(0);
  });
});

describe('Phase 1 Truth & Integrity Fixes: StatArb Symmetry, Microstructure, 100x Carry, TWAP & PreTrade Gate', () => {
  it('builds symmetric dual-leg StatArb backtest orders and executes/rolls back live pairs atomically', () => {
    const specL = {
      symbol: 'ETH-USDT',
      name: 'ETH',
      market: 'CRYPTO' as const,
      category: 'L1',
      currency: 'USDT' as const,
      source: 'okx_swap' as const,
      sourceSymbol: 'ETH-USDT-SWAP',
      decimals: 2,
      maintenanceMarginRate: 0.08,
      defaultStopPct: 5.5,
      defaultTrailingPct: 3.8,
    };
    const specS = { ...specL, symbol: 'BTC-USDT', name: 'BTC', sourceSymbol: 'BTC-USDT-SWAP', decimals: 1 };
    const orders = buildStatArbBacktestPairOrders({
      pairPick: {
        market: 'CRYPTO',
        longSymbol: 'ETH-USDT',
        shortSymbol: 'BTC-USDT',
        hedgeBeta: 0.8,
        shortHedgeRatio: 1.25,
        spreadZ: 2.1,
        correlation: 0.85,
        halfLifeBars: 8,
        expectedEdgeBps: 90,
        reason: 'pair test',
      },
      specL,
      specS,
      atrL: 3.0,
      atrS: 2.4,
      equity: 1_000_000,
      cashRmb: 900_000,
      pairGroupId: 'pg-1',
    });
    expect(orders).toHaveLength(2);
    expect(orders[0].side).toBe('LONG');
    expect(orders[1].side).toBe('SHORT');
    expect(orders[0].pairGroupId).toBe('pg-1');
    expect(orders[1].pairGroupId).toBe('pg-1');
    expect(orders[1].marginBudgetRmb).toBeCloseTo(orders[0].marginBudgetRmb * 1.25, 0);

    // Live atomic pair open & rollback test
    const acc = createDefaultGlobalSubAccount('CRYPTO', 1_000_000);
    const makeCrypto = (sym: string, px: number, healthy = true): GlobalMarketAssetFactor => ({
      symbol: sym,
      name: sym,
      market: 'CRYPTO',
      category: 'L1',
      currency: 'USDT',
      price: px,
      prevClose: px * 0.99,
      changePct: 1,
      fxToCny: 7.2,
      volume24hUsd: 1e9,
      fundingRatePct: 0.01,
      ma5: px,
      ma20: px,
      ma60: px,
      ret5dPct: 2,
      ret20dPct: 5,
      atr14Pct: 2.5,
      rsi14: 55,
      trendRegime: 'CHOP',
      longScore: 60,
      shortScore: 55,
      recommendedAction: 'FLAT',
      recommendedLeverage: 2,
      exchangeMaxLeverage: 100,
      signalNote: 'test',
      klineBars: 60,
      dataHealthy: healthy,
      decimals: 2,
    });

    // Unhealthy short leg must roll back long leg cleanly leaving 0 positions and intact cash
    const failedPair = openAtomicStatArbPair(acc, {
      longAsset: makeCrypto('ETH-USDT', 3000, true),
      shortAsset: makeCrypto('BTC-USDT', 90000, false),
      longMarginRmb: 50_000,
      shortMarginRmb: 62_500,
      reason: 'rollback test',
    });
    expect(failedPair.ok).toBe(false);
    expect(acc.positions).toHaveLength(0);
    expect(acc.cashRmb).toBe(1_000_000);

    // Healthy pair opens both legs with shared pairGroupId and linked close cleans both
    const okPair = openAtomicStatArbPair(acc, {
      longAsset: makeCrypto('ETH-USDT', 3000, true),
      shortAsset: makeCrypto('BTC-USDT', 90000, true),
      longMarginRmb: 50_000,
      shortMarginRmb: 62_500,
      reason: 'atomic pair ok',
    });
    expect(okPair.ok).toBe(true);
    expect(acc.positions).toHaveLength(2);
    expect(acc.positions[0].pairGroupId).toBe(okPair.pairGroupId);
    expect(acc.positions[1].pairGroupId).toBe(okPair.pairGroupId);

    const closedCnt = closeStatArbPairWithPartner(acc, {
      pos: acc.positions[0],
      assetMap: new Map([
        ['ETH-USDT', makeCrypto('ETH-USDT', 3050, true)],
        ['BTC-USDT', makeCrypto('BTC-USDT', 89500, true)],
      ]),
      fraction: 1,
      reason: 'linked close',
    });
    expect(closedCnt).toBe(2);
    expect(acc.positions).toHaveLength(0);
  });

  it('enforces exchange tickSize/lotSize microstructure (integer FUT contracts & 100-share JP lots)', () => {
    const futMicro = resolveInstrumentMicrostructure({ symbol: 'ES=F', market: 'FUT', decimals: 1, priceHint: 6000 });
    expect(futMicro.lotSize).toBe(1);
    expect(futMicro.tickSize).toBe(0.25);
    expect(roundToTickSize(6000.38, futMicro.tickSize)).toBe(6000.5);
    expect(snapQtyToLotSize(2.87, futMicro.lotSize)).toBe(2);

    const jpMicro = resolveInstrumentMicrostructure({ symbol: '7203.T', market: 'JP', decimals: 1, priceHint: 2800 });
    expect(jpMicro.lotSize).toBe(100);
    expect(snapQtyToLotSize(385, jpMicro.lotSize)).toBe(300);

    const acc = createDefaultGlobalSubAccount('FUT', 1_000_000);
    const esAsset: GlobalMarketAssetFactor = {
      symbol: 'ES=F',
      name: '标普500期货',
      market: 'FUT',
      category: '美股指数期货',
      currency: 'USD',
      price: 6000.12,
      prevClose: 5990,
      changePct: 0.17,
      fxToCny: 7.2,
      volume24hUsd: 1e9,
      fundingRatePct: null,
      ma5: 5995,
      ma20: 5950,
      ma60: 5850,
      ret5dPct: 1,
      ret20dPct: 3,
      atr14Pct: 1.5,
      rsi14: 58,
      trendRegime: 'UP',
      longScore: 80,
      shortScore: 20,
      recommendedAction: 'LONG',
      recommendedLeverage: 4,
      exchangeMaxLeverage: 20,
      signalNote: 'ES integer lot test',
      klineBars: 60,
      dataHealthy: true,
      decimals: 2,
    };
    const res = openGlobalMarginPosition(acc, {
      asset: esAsset,
      side: 'LONG',
      leverage: 4,
      marginBudgetRmb: 40_000, // 40k * 4 = 160k RMB / (6000 * 7.2 = 43.2k RMB/contract) => 3.7 contracts -> snaps to 3
      reason: 'integer futures test',
      actor: 'MANUAL',
    });
    expect(res.ok).toBe(true);
    expect(Number.isInteger(acc.positions[0].qty)).toBe(true);
    expect(acc.positions[0].qty).toBe(3);

    // Budget too small for 1 contract must reject cleanly
    const tooSmall = openGlobalMarginPosition(acc, {
      asset: { ...esAsset, symbol: 'NQ=F', price: 21000 },
      side: 'LONG',
      leverage: 2,
      marginBudgetRmb: 20_000,
      reason: 'sub-lot reject',
      actor: 'MANUAL',
    });
    expect(tooSmall.ok).toBe(false);
  });

  it('recalculates 100x leverage without 20x clamping on carry shortfall & gates global TWAP by clock', () => {
    const acc = createDefaultGlobalSubAccount('CRYPTO', 1_000_000);
    const btc: GlobalMarketAssetFactor = {
      symbol: 'BTC-USDT',
      name: 'BTC 永续合约',
      market: 'CRYPTO',
      category: '数字黄金旗舰',
      currency: 'USDT',
      price: 100_000,
      prevClose: 99_500,
      changePct: 0.5,
      fxToCny: 7.2,
      volume24hUsd: 1e9,
      fundingRatePct: 0.05,
      ma5: 99_800,
      ma20: 99_000,
      ma60: 97_000,
      ret5dPct: 2,
      ret20dPct: 6,
      atr14Pct: 2.5,
      rsi14: 58,
      trendRegime: 'UP',
      longScore: 80,
      shortScore: 20,
      recommendedAction: 'LONG',
      recommendedLeverage: 80,
      exchangeMaxLeverage: 100,
      signalNote: '100x funding shortfall test',
      klineBars: 60,
      dataHealthy: true,
      decimals: 1,
    };
    const openRes = openGlobalMarginPosition(acc, {
      asset: btc,
      side: 'LONG',
      leverage: 80,
      marginBudgetRmb: 50_000,
      reason: '80x carry test',
      actor: 'MANUAL',
    });
    expect(openRes.ok).toBe(true);

    // Force cash to 0 and advance lastCarrySettledAt past one 8h boundary so shortfall deducts from margin
    acc.cashRmb = 0;
    acc.lastCarrySettledAt = new Date(Date.now() - 9 * 3600_000).toISOString();
    const settled = settleCarryAndFunding(acc, new Map([['BTC-USDT', btc]]));
    expect(settled.periods).toBeGreaterThanOrEqual(1);
    // Resulting adjusted leverage > 20 must NOT be clamped down to 20x
    expect(acc.positions[0].leverage).toBeGreaterThan(75);
    expect(acc.positions[0].liquidationPrice).toBeGreaterThan(90_000);

    // Global TWAP clock gating
    const t0 = Date.parse('2026-12-08T04:00:00.000Z');
    acc.cashRmb = 500_000;
    acc.pendingOrders = [
      {
        id: 'gtwap-test-1',
        createdAt: new Date(t0).toISOString(),
        updatedAt: new Date(t0).toISOString(),
        market: 'CRYPTO',
        actor: 'MANUAL',
        strategyId: 'manual',
        symbol: 'BTC-USDT',
        name: 'BTC 永续合约',
        side: 'BUY_LONG',
        orderType: 'TWAP',
        marginBudgetRmb: 90_000,
        leverage: 3,
        twapTotalSlices: 3,
        twapFilledSlices: 1,
        twapIntervalSec: 30,
        lastSliceFilledAt: new Date(t0).toISOString(),
        status: 'WORKING',
      },
    ];
    const fxStub = {
      USD_CNY: 7.2,
      HKD_CNY: 0.92,
      JPY_CNY: 0.048,
      KRW_CNY: 0.0052,
      TWD_CNY: 0.22,
      USDT_CNY: 7.2,
      usdcnhChgPct: null,
      usdhkd: null,
      usdhkdChgPct: null,
      usdjpy: null,
      usdjpyChgPct: null,
      usdkrw: null,
      usdkrwChgPct: null,
      usdtwd: null,
      usdtwdChgPct: null,
      updatedAt: new Date(t0).toISOString(),
    };
    const gMap = new Map([['BTC-USDT', btc]]);
    expect(matchPendingGlobalOrders(acc, gMap, fxStub, { nowMs: t0 + 10_000 })).toBe(0);
    expect(matchPendingGlobalOrders(acc, gMap, fxStub, { nowMs: t0 + 60_000, allowTwap: false })).toBe(0);
    expect(matchPendingGlobalOrders(acc, gMap, fxStub, { nowMs: t0 + 35_000 })).toBe(1);
  });

  it('includes intraday unrealized losses in Pre-Trade daily loss limit & models impact/funding', () => {
    const blockedByUnrealized = evaluatePreTradeGate({
      isRiskReducing: false,
      price: 100,
      dataHealthy: true,
      orderNotionalRmb: 100_000,
      totalEquityRmb: 1_000_000,
      todayRealizedPnlRmb: -10_000,
      todayUnrealizedPnlRmb: -75_000, // combined -85k = -8.5% >= -8% limit
      stopLossPct: 4,
    });
    expect(blockedByUnrealized.verdict).toBe('NO_GO');
    expect(blockedByUnrealized.blockedReason).toContain('日内亏损熔断');

    expect(calcMarketImpactBps(10_000_000, 100_000_000, 4)).toBeGreaterThan(4);
    expect(calcCausalCrypto8hFundingRatePct([100, 102, 105, 108, 112])).toBeGreaterThan(0.01);
  });
});

describe('Phase 2 & 3 Quant Rigor: PIT Feature Store, Tie-Aware RankIC, MVO Convergence & Cross-Market VaR', () => {
  it('enforces zero future-bar leakage in PIT snapshots, aligns benchmark by date, and avoids spurious constant-factor IC', () => {
    const mkBars = (bumpFuture: boolean) =>
      Array.from({ length: 42 }, (_, i) => {
        const base = 100 + i * 0.6 + Math.sin(i * 0.4) * 2;
        const px = bumpFuture && i >= 36 ? base * 1.45 : base;
        return {
          date: new Date(Date.UTC(2026, 1, 1 + i)).toISOString().slice(0, 10),
          high: Number((px * 1.01).toFixed(3)),
          low: Number((px * 0.99).toFixed(3)),
          close: Number(px.toFixed(3)),
          volume: 500_000 + i * 2000,
        };
      });
    const bench = Array.from({ length: 42 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 1, 1 + i)).toISOString().slice(0, 10),
      close: Number((3000 + i * 5).toFixed(2)),
    }));

    const snapsClean = buildPointInTimeSnapshotsFromSeries({
      series: [{ symbol: 'AAA', sector: 'Tech', bars: mkBars(false), peTtm: 18, marketBenchmarkSeries: bench }],
      maxStepsPerSymbol: 20,
      horizon: 5,
    });
    const snapsFutureShocked = buildPointInTimeSnapshotsFromSeries({
      series: [{ symbol: 'AAA', sector: 'Tech', bars: mkBars(true), peTtm: 99, marketBenchmarkSeries: bench }],
      maxStepsPerSymbol: 20,
      horizon: 5,
    });

    const targetDate = snapsClean[5].date;
    const rowA = snapsClean.find((r) => r.date === targetDate)!;
    const rowB = snapsFutureShocked.find((r) => r.date === targetDate)!;
    expect(rowA.features).toEqual(rowB.features);
    // Static present-day fundamentals must NOT leak backward into historical bars
    expect(rowA.features.valYield).toBe(0);

    // Constant vector with ties must return exact 0 Spearman correlation
    expect(spearmanRankCorr([0, 0, 0, 0, 0, 0], [1, 2, 3, 4, 5, 6])).toBe(0);

    // Bilingual news sentiment score continuity
    const cat = evaluateStockNewsImpact('NVIDIA', 'NVDA', 'Semis', [
      { title: 'NVIDIA beats estimates and raises guidance', publishedAt: new Date().toISOString() },
    ]);
    expect(cat.sentimentScore).toBeGreaterThan(2);
    expect(cat.vetoReason).toBeNull();
  });

  it('converges annualized MVO toward higher alpha while respecting gross budget, aligns 5d/7d VaR calendars & exposes ExecutionAdapter', async () => {
    const opt = optimizePortfolioWeights({
      assets: [
        { symbol: 'HIGH_A', expectedAlphaBps: 180, currentWeight: 0, maxAbsWeight: 0.45, side: 'LONG', dailyReturns: [0.01, 0.008, -0.004, 0.012, 0.009, 0.011] },
        { symbol: 'LOW_B', expectedAlphaBps: 15, currentWeight: 0, maxAbsWeight: 0.45, side: 'LONG', dailyReturns: [0.015, -0.02, 0.022, -0.018, 0.019, -0.015] },
      ],
      grossBudgetLimit: 0.6,
    });
    expect((opt.get('HIGH_A') ?? 0)).toBeGreaterThan(opt.get('LOW_B') ?? 0);
    expect((opt.get('HIGH_A') ?? 0) + (opt.get('LOW_B') ?? 0)).toBeLessThanOrEqual(0.6001);

    // Calendar-aligned cross-market VaR: 5-day US equity missing weekends must NOT create weekend crashes when combined with 7-day Crypto
    const riskSummary = computeCrossMarketRiskSummary({
      curvesByMarket: [
        {
          market: 'US',
          initialCapitalRmb: 1_000_000,
          points: [
            { date: '2026-12-04', totalAssets: 1_000_000 },
            { date: '2026-12-07', totalAssets: 1_005_000 },
            { date: '2026-12-08', totalAssets: 1_010_000 },
          ],
        },
        {
          market: 'CRYPTO',
          initialCapitalRmb: 1_000_000,
          points: [
            { date: '2026-12-04', totalAssets: 1_000_000 },
            { date: '2026-12-05', totalAssets: 1_002_000 },
            { date: '2026-12-06', totalAssets: 1_004_000 },
            { date: '2026-12-07', totalAssets: 1_006_000 },
            { date: '2026-12-08', totalAssets: 1_008_000 },
          ],
        },
      ],
      positions: [
        { market: 'US', symbol: 'NVDA', name: 'NVDA', side: 'LONG', notionalRmb: 250_000, marginRmb: 125_000, leverage: 2, currency: 'USD' },
        { market: 'CRYPTO', symbol: 'BTC-USDT', name: 'BTC', side: 'SHORT', notionalRmb: 150_000, marginRmb: 50_000, leverage: 3, currency: 'USDT' },
      ],
    });
    expect(riskSummary.calendarDatesAligned).toBe(5);
    expect(riskSummary.combinedDrawdownPct).toBe(0);
    expect(riskSummary.fxExposures).toHaveLength(2);
    expect(localExecutionAdapter.mode).toBe('LOCAL_PAPER_SIM');
    expect(await localExecutionAdapter.getPositionsCount('US')).toBeGreaterThanOrEqual(0);
  });

  it('models 8-market black-swan liquidation breaches, short hedges, and daemon persistence cleanly', () => {
    const stress = runBlackSwanStressTest({
      marketEquitiesRmb: [
        { market: 'A', equityRmb: 1_000_000 },
        { market: 'US', equityRmb: 1_000_000 },
        { market: 'CRYPTO', equityRmb: 1_000_000 },
      ],
      positions: [
        {
          market: 'CRYPTO',
          symbol: 'BTC-USDT',
          name: 'BTC 20x Long',
          side: 'LONG',
          notionalRmb: 400_000,
          marginRmb: 20_000,
          leverage: 20,
          currency: 'USDT',
          lastPrice: 100_000,
          liquidationPrice: 95_500,
        },
        {
          market: 'US',
          symbol: 'SPY',
          name: 'SPY Hedge Short',
          side: 'SHORT',
          notionalRmb: 200_000,
          marginRmb: 100_000,
          leverage: 2,
          currency: 'USD',
          lastPrice: 600,
          liquidationPrice: 880,
        },
      ],
      shock: {
        label: 'Systemic Crash',
        equityShockPct: -10,
        cryptoShockPct: -25,
        futShockPct: -8,
        fxForeignShockPct: 2,
      },
    });
    expect(stress.liquidatedCount).toBe(1);
    expect(stress.totalClawbackRiskRmb).toBeGreaterThan(0);
    const btcImpact = stress.atRiskPositions.find((p) => p.symbol === 'BTC-USDT');
    const spyImpact = stress.atRiskPositions.find((p) => p.symbol === 'SPY');
    expect(btcImpact?.status).toBe('LIQUIDATED');
    expect(btcImpact?.estimatedPnlRmb).toBe(-20_000); // capped at isolated margin in portfolio PnL
    expect(spyImpact?.status).toBe('SAFE');
    expect((spyImpact?.estimatedPnlRmb ?? 0)).toBeGreaterThan(15_000); // SHORT profits + FX translation

    const tmpFile = path.join(os.tmpdir(), `quant-daemon-test-${Date.now()}.json`);
    try {
      savePersistedDaemonState(
        {
          running: true,
          intervalSec: 45,
          startedAt: '2026-12-08T04:00:00.000Z',
          lastTickAt: '2026-12-08T04:01:00.000Z',
          lastError: null,
          tickCount: 7,
          lastExecutedCount: 2,
        },
        tmpFile
      );
      const reloaded = loadPersistedDaemonState(tmpFile);
      expect(reloaded?.running).toBe(true);
      expect(reloaded?.intervalSec).toBe(45);
      expect(reloaded?.tickCount).toBe(7);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }

    // Intraday equity trail 60s throttle & rolling cap verification
    const tBase = Date.parse('2026-12-08T05:00:00.000Z');
    let trail = appendIntradayEquityPoint(undefined, '2026-12-08', 1_000_000, tBase, 60_000, 3);
    expect(trail).toHaveLength(1);
    trail = appendIntradayEquityPoint(trail, '2026-12-08', 1_002_500, tBase + 20_000, 60_000, 3);
    expect(trail).toHaveLength(1); // Updated in place inside 60s window
    expect(trail[0].totalAssets).toBe(1_002_500);
    trail = appendIntradayEquityPoint(trail, '2026-12-08', 1_005_000, tBase + 75_000, 60_000, 3);
    expect(trail).toHaveLength(2);
    trail = appendIntradayEquityPoint(trail, '2026-12-08', 1_008_000, tBase + 145_000, 60_000, 3);
    trail = appendIntradayEquityPoint(trail, '2026-12-08', 1_010_000, tBase + 215_000, 60_000, 3);
    expect(trail).toHaveLength(3); // Capped cleanly at maxPoints = 3
    expect(trail[2].totalAssets).toBe(1_010_000);
  });

  it('translates institutional signals and pre-trade gate into plain Chinese without fabricated quotes', () => {
    const emptyVerdict = buildPlainAssetVerdict({ price: 0, dataHealthy: false });
    expect(emptyVerdict.score).toBeNull();
    expect(emptyVerdict.stopLossPrice).toBeNull();
    expect(emptyVerdict.riskLevelLabel).toBe('--');

    const bullVerdict = buildPlainAssetVerdict({
      price: 200,
      changePct: 2.8,
      rawScore: 81,
      sideBias: 'LONG',
      atr14Pct: 2.6,
      mainNetYi: 1.85,
      mlWinProbability: 0.67,
      dataHealthy: true,
      isAShare: true,
    });
    expect(bullVerdict.bias).toBe('STRONG_LONG');
    expect(bullVerdict.score).toBe(81);
    expect(bullVerdict.stopLossPrice).not.toBeNull();
    expect(bullVerdict.stopLossPrice!).toBeLessThan(200);
    expect(bullVerdict.takeProfitPrice!).toBeGreaterThan(200);
    expect(bullVerdict.reasons.some((r) => r.headline.includes('主力资金净流入'))).toBe(true);
    expect(bullVerdict.winProbPct).toBe(67);

    const t1Blocked = translatePreTradeGatePlain({
      gate: null,
      hasActiveTicker: true,
      isClosingMode: true,
      availableCashRmb: 500_000,
      estOrderRmb: 50_000,
      isAShare: true,
      aSellableShares: 0,
      aTotalShares: 1_000,
    });
    expect(t1Blocked.canTrade).toBe(false);
    expect(t1Blocked.headline).toContain('T+1');

    const cashLow = translatePreTradeGatePlain({
      gate: null,
      hasActiveTicker: true,
      isClosingMode: false,
      availableCashRmb: 10_000,
      estOrderRmb: 50_000,
      isAShare: true,
    });
    expect(cashLow.canTrade).toBe(false);
    expect(cashLow.headline).toContain('余额不足');
  });

  it('computes genuine 5-axis analyst radar, 20D key price ruler, concentration guard, and temperature dial', () => {
    expect(computeAnalystIntelPacket({ price: 0, dataHealthy: false })).toBeNull();

    const sampleBars = Array.from({ length: 20 }, (_, i) => ({
      high: 105 + i * 0.5,
      low: 95 + i * 0.4,
      close: 98 + i * 0.5,
    }));
    const intel = computeAnalystIntelPacket({
      price: 102,
      changePct: 2.4,
      score: 79,
      sideBias: 'LONG',
      bars: sampleBars,
      mainNetYi: 1.6,
      peTtm: 16.5,
      roePct: 18,
      atr14Pct: 2.3,
      catalystCount: 2,
      bullCatalystCount: 2,
      isHot: true,
      dataHealthy: true,
    });
    expect(intel).not.toBeNull();
    expect(intel!.actionTag.label).toBe('主力扫货');
    expect(intel!.priceStructure).not.toBeNull();
    expect(intel!.priceStructure!.support20d).toBe(95);
    expect(intel!.priceStructure!.resistance20d).toBe(114.5);
    expect(intel!.priceStructure!.rangePositionPct).toBeGreaterThanOrEqual(0);
    expect(intel!.priceStructure!.rangePositionPct).toBeLessThanOrEqual(100);
    expect(intel!.radar.flow).toBeGreaterThanOrEqual(70);
    expect(intel!.radar.value).toBeGreaterThanOrEqual(70);

    const concAlert = computePortfolioConcentrationAdvice({
      totalEquityRmb: 1_000_000,
      cashRmb: 300_000,
      holdings: [{ symbol: '688981.SH', sector: '半导体', notionalRmb: 620_000 }],
      candidateSector: '半导体',
    });
    expect(concAlert.status).toBe('ALERT');
    expect(concAlert.topSectorPct).toBe(62);

    const concOk = computePortfolioConcentrationAdvice({
      totalEquityRmb: 1_000_000,
      cashRmb: 700_000,
      holdings: [{ symbol: '600519.SH', sector: '酿酒行业', notionalRmb: 250_000 }],
      candidateSector: '新能源',
    });
    expect(concOk.status).toBe('HEALTHY');

    const tempA = computeMarketTemperatureGauge({
      isAShare: true,
      upCount: 3600,
      downCount: 1400,
      limitUpCount: 95,
      limitDownCount: 5,
    });
    expect(tempA.score).not.toBeNull();
    expect(tempA.score!).toBeGreaterThan(70);
    expect(computeMarketTemperatureGauge({ isAShare: false }).score).toBeNull();
  });

  it('computes deterministic geometric Price Path Volatility Cones from real bars and refuses sparse history', () => {
    expect(computeRealVolatilityCone({ bars: [{ close: 10 }, { close: 10.2 }] })).toBeNull();
    expect(computeRealVolatilityCone({ bars: Array.from({ length: 15 }, () => ({ close: 0 })) })).toBeNull();

    const realBars = Array.from({ length: 30 }, (_, i) => ({
      close: Number((100 * Math.pow(1.003, i) * (1 + (i % 2 === 0 ? 0.004 : -0.003))).toFixed(2)),
    }));
    const cone = computeRealVolatilityCone({
      bars: realBars,
      anchorPrice: 112.5,
      horizonSteps: 7,
    });
    expect(cone).not.toBeNull();
    expect(cone!.anchorPrice).toBe(112.5);
    expect(cone!.upper2Sigma).toHaveLength(8);
    expect(cone!.lower2Sigma).toHaveLength(8);
    expect(cone!.rays).toHaveLength(11);
    expect(cone!.upper2Sigma[7]).toBeGreaterThan(cone!.upper1Sigma[7]);
    expect(cone!.upper1Sigma[7]).toBeGreaterThan(cone!.target7dMid);
    expect(cone!.target7dMid).toBeGreaterThan(cone!.lower1Sigma[7]);
    expect(cone!.lower1Sigma[7]).toBeGreaterThan(cone!.lower2Sigma[7]);
    expect(cone!.upProbPct).toBeGreaterThanOrEqual(12);
    expect(cone!.upProbPct).toBeLessThanOrEqual(88);

    // Identical input must produce identical deterministic rays
    const coneRepeat = computeRealVolatilityCone({
      bars: realBars,
      anchorPrice: 112.5,
      horizonSteps: 7,
    });
    expect(coneRepeat).toEqual(cone);
  });

  it('computes accurate multi-year monthly return calendar matrix from equity curve', () => {
    expect(computeMonthlyReturnMatrix([])).toEqual([]);
    expect(computeMonthlyReturnMatrix([{ date: '2026-01-05', strategyEquity: 100 }])).toEqual([]);

    const matrix = computeMonthlyReturnMatrix([
      { date: '2025-11-01', strategyEquity: 1_000_000 },
      { date: '2025-11-28', strategyEquity: 1_050_000 }, // Nov 2025: +5.00%
      { date: '2025-12-10', strategyEquity: 1_020_000 },
      { date: '2025-12-31', strategyEquity: 997_500 }, // Dec 2025: (997500 - 1050000) / 1050000 = -5.00%
      { date: '2026-01-15', strategyEquity: 1_050_000 },
      { date: '2026-01-30', strategyEquity: 1_097_250 }, // Jan 2026: (1097250 - 997500) / 997500 = +10.00%
    ]);

    expect(matrix).toHaveLength(2);
    expect(matrix[0].year).toBe('2025');
    expect(matrix[0].months[10]).toBe(5);
    expect(matrix[0].months[11]).toBe(-5);
    expect(matrix[0].months[0]).toBeNull();
    expect(matrix[0].yearReturnPct).toBe(-0.25);

    expect(matrix[1].year).toBe('2026');
    expect(matrix[1].months[0]).toBe(10);
    expect(matrix[1].yearReturnPct).toBe(10);

    // Unsorted dates & invalid equity entries should still normalize cleanly
    const unsorted = computeMonthlyReturnMatrix([
      { date: '2026-02-27', strategyEquity: 1_100_000 },
      { date: '2026-01-30', strategyEquity: 1_000_000 },
      { date: '2026-02-02', strategyEquity: 1_020_000 },
      { date: '', strategyEquity: 999_999 },
      { date: '2026-02-15', strategyEquity: -10 },
    ]);
    expect(unsorted).toHaveLength(1);
    expect(unsorted[0].year).toBe('2026');
    expect(unsorted[0].months[0]).toBe(0);
    expect(unsorted[0].months[1]).toBe(10);
    expect(unsorted[0].yearReturnPct).toBe(10);
  });

  it('computes cross-market allocation, curve Sharpe, daily PnL calendar, and price alerts', () => {
    const alloc = computePortfolioAllocationBreakdown({
      aShareEquityRmb: 1_000_000,
      aShareCashRmb: 400_000,
      aShareMarketValueRmb: 600_000,
      globalBuckets: [
        { market: 'US', label: '美股', equityRmb: 1_000_000, cashRmb: 600_000, committedRmb: 400_000 },
        { market: 'CRYPTO', label: '虚拟币', equityRmb: 500_000, cashRmb: 250_000, committedRmb: 250_000 },
      ],
    });
    expect(alloc.totalEquityRmb).toBe(2_500_000);
    expect(alloc.segments.find((s) => s.id === 'A')?.pct).toBe(24);
    expect(alloc.segments.find((s) => s.id === 'US')?.pct).toBe(16);
    expect(alloc.segments.find((s) => s.id === 'CRYPTO')?.pct).toBe(10);
    expect(alloc.cashPct).toBe(50);

    expect(computeCurveSharpeRatio([{ totalAssets: 100 }, { totalAssets: 102 }])).toBeNull();
    const sr = computeCurveSharpeRatio([
      { totalAssets: 1_000_000 },
      { totalAssets: 1_012_000 },
      { totalAssets: 1_009_000 },
      { totalAssets: 1_025_000 },
      { totalAssets: 1_038_000 },
      { totalAssets: 1_046_000 },
    ]);
    expect(sr).not.toBeNull();
    expect(sr!).toBeGreaterThan(2);

    const cal = buildDailyPnlCalendar(
      [
        { date: '2026-12-07', realizedPnlRmb: 12_000 },
        { date: '2026-12-07', realizedPnlRmb: 3_000 },
        { date: '2026-12-08', realizedPnlRmb: -5_000 },
        { date: '2026-12-09', realizedPnlRmb: 30_000 },
      ],
      28,
      '2026-12-09'
    );
    expect(cal.cells).toHaveLength(28);
    expect(cal.totalPnlRmb).toBe(40_000);
    expect(cal.winDays).toBe(2);
    expect(cal.lossDays).toBe(1);
    expect(cal.cells[cal.cells.length - 1]?.level).toBe(3);
    expect(cal.cells[cal.cells.length - 2]?.level).toBe(-1);

    const rules: PriceAlertRule[] = [
      {
        id: 'r1',
        market: 'A',
        symbol: '600519.SH',
        name: '贵州茅台',
        condition: 'ABOVE',
        threshold: 1700,
        enabled: true,
        createdAt: '2026-12-09T09:30:00Z',
      },
      {
        id: 'r2',
        market: 'CRYPTO',
        symbol: 'BTC-USDT',
        name: 'BTC',
        condition: 'BELOW',
        threshold: 90000,
        enabled: true,
        createdAt: '2026-12-09T09:30:00Z',
      },
    ];
    const quotes = new Map<string, { price: number; changePct: number }>([
      ['A:600519.SH', { price: 1708.5, changePct: 1.5 }],
      ['CRYPTO:BTC-USDT', { price: 96500, changePct: 2.1 }],
    ]);
    const evalOut = evaluatePriceAlerts(rules, quotes, '2026-12-09T10:00:00Z');
    expect(evalOut.firedAlerts).toHaveLength(1);
    expect(evalOut.firedAlerts[0]?.id).toBe('r1');
    expect(evalOut.nextRules[0]?.enabled).toBe(false);
    expect(evalOut.nextRules[1]?.enabled).toBe(true);
  });

  it('computes Wall Street portfolio exposure matrix, 35% sector cap breach, R-expectancy, and 5-axis factor radar', () => {
    const empty = computePortfolioExposureMatrix({
      aShareSummary: null,
      globalSummaries: null,
    });
    expect(empty.totalEquityRmb).toBe(0);
    expect(empty.grossExposurePct).toBe(0);
    expect(empty.netExposurePct).toBe(0);
    expect(empty.winRatePct).toBeNull();
    expect(empty.expectancyR).toBeNull();
    expect(empty.capBreached).toBe(false);

    const matrix = computePortfolioExposureMatrix({
      aShareSummary: {
        totalAssets: 1_000_000,
        marketValue: 400_000,
        realizedPnlTotal: 35_000,
        unrealizedPnl: 12_000,
        positions: [
          { tsCode: '688981.SH', sector: '半导体', shares: 4_000, lastPrice: 100 }, // 400k
        ],
        trades: [
          { realizedPnl: 20_000, amount: 200_000, rMultiple: 2.0 },
          { realizedPnl: -5_000, amount: 100_000, rMultiple: -0.5 },
        ],
        equityCurve: [
          { date: '2026-12-01', totalAssets: 1_000_000 },
          { date: '2026-12-02', totalAssets: 950_000 },
          { date: '2026-12-03', totalAssets: 1_035_000 },
        ],
      },
      globalSummaries: {
        US: {
          totalEquityRmb: 1_000_000,
          realizedPnlTotalRmb: 15_000,
          unrealizedPnlRmb: -3_000,
          positions: [
            { symbol: 'NVDA', category: '半导体', side: 'LONG', notionalRmb: 500_000 },
            { symbol: 'QQQ', category: '美股指数', side: 'SHORT', notionalRmb: 300_000 },
          ],
          trades: [
            { realizedPnlRmb: 15_000, notionalRmb: 300_000, rMultiple: 1.5 },
          ],
          equityCurve: [
            { date: '2026-12-01', totalAssets: 1_000_000 },
            { date: '2026-12-02', totalAssets: 1_020_000 },
            { date: '2026-12-03', totalAssets: 1_015_000 },
          ],
        },
      },
      sectorCapPct: 35,
    });

    // Total equity = 2,000,000; Gross = 400k + 500k + 300k = 1,200,000 (60.0%)
    // Net = 400k + 500k - 300k = 600,000 (30.0%)
    // '半导体' bucket = 400k + 500k = 900k = 45.0% > 35% CAP
    expect(matrix.totalEquityRmb).toBe(2_000_000);
    expect(matrix.grossExposurePct).toBe(60);
    expect(matrix.netExposurePct).toBe(30);
    expect(matrix.realizedPnlRmb).toBe(50_000);
    expect(matrix.unrealizedPnlRmb).toBe(9_000);
    expect(matrix.topBucketLabel).toBe('半导体');
    expect(matrix.maxConcentrationPct).toBe(45);
    expect(matrix.capBreached).toBe(true);
    expect(matrix.closedTradesCount).toBe(3);
    expect(matrix.winRatePct).toBeCloseTo(66.7, 1);
    expect(matrix.expectancyR).toBe(1);
    expect(matrix.activePositionsCount).toBe(3);
    expect(matrix.maxDrawdownPct).toBeCloseTo(1.5, 1); // 2,000,000 -> 1,970,000

    // Factor Radar Profile from live alphaReport
    const mkTrend = (slope: number) =>
      Array.from({ length: 30 }, (_, i) => Number((20 * Math.pow(1 + slope, i)).toFixed(3)));
    const alphaMap = evaluateCrossSectionalAlpha({
      items: [
        { symbol: 'A1', closes: mkTrend(0.015), changePct: 1.5, sector: '科技', peTtm: 14, pb: 2, roePct: 24, flowSignal: 6 },
        { symbol: 'A2', closes: mkTrend(0.005), changePct: 0.4, sector: '科技', peTtm: 25, pb: 3, roePct: 12, flowSignal: 1 },
        { symbol: 'A3', closes: mkTrend(-0.012), changePct: -1.4, sector: '科技', peTtm: 90, pb: 9, roePct: 2, flowSignal: -4 },
      ],
    });
    const radarLive = computeFactorRadarProfile({ alphaReport: alphaMap.get('A1') ?? null });
    expect(radarLive.hasLiveReport).toBe(true);
    expect(radarLive.axes).toHaveLength(5);
    expect(radarLive.axes.every((a) => a.portfolioScore >= 8 && a.portfolioScore <= 96 && a.benchmarkScore === 50)).toBe(true);
    expect(radarLive.axes.find((a) => a.key === 'quality')?.portfolioScore).toBeGreaterThan(50);

    const radarFallback = computeFactorRadarProfile({
      alphaReport: null,
      fallback: { changePct: 2.5, roePct: 20, mainNetYi: 1.8, atr14Pct: 2.0, peTtm: 15, score: 82 },
    });
    expect(radarFallback.hasLiveReport).toBe(false);
    expect(radarFallback.compositeScore).toBe(82);
    expect(radarFallback.axes.find((a) => a.key === 'momentum')?.zText).toBe('+2.50%');

    // 3-Vertex Vector Signal Equilibrium Triangle barycentric coordinates
    const triBalanced = computeSignalEquilibriumTriangle({
      flowScore: 50,
      trendScore: 50,
      riskScore: 50,
    });
    expect(triBalanced.dominantAxis).toBe('三轴均衡');
    expect(triBalanced.convictionScore).toBe(50);
    expect(triBalanced.normX).toBeCloseTo(0.5, 2);

    const triFlowLead = computeSignalEquilibriumTriangle({
      flowScore: 95,
      trendScore: 30,
      riskScore: 40,
    });
    expect(triFlowLead.dominantAxis).toBe('资金主导');
    expect(triFlowLead.normY).toBeLessThan(triBalanced.normY);
  });

  it('evaluates Four-Camp War Room intent, 5-bucket stock actions, T+1 portfolio sellability, lock-up unlocks, and prompt export', () => {
    expect(detectListingBoard('688981.SH').board).toBe('科创板');
    expect(detectListingBoard('688981.SH').limitPct).toBe(20);
    expect(detectListingBoard('300750.SZ').board).toBe('创业板');
    expect(detectListingBoard('832566.BJ').limitPct).toBe(30);

    const report = evaluateFourCampWarRoom({
      sessionPhase: 'POST_CLOSE',
      marketFlow: {
        updatedAt: '2026-12-09T07:05:00Z',
        indices: [
          { symbol: 'sh000300', name: '沪深300', price: 3900, changePct: -0.65, turnoverYi: 3200, color: '#38bdf8' },
          { symbol: 'sh000852', name: '中证1000', price: 6100, changePct: -0.9, turnoverYi: 2100, color: '#a855f7' },
        ],
        breadth: {
          totalTurnoverYi: 14800,
          upCount: 1650,
          downCount: 3450,
          flatCount: 120,
          breadthLabel: '偏弱',
          allStocksUp: 1650,
          allStocksDown: 3450,
        },
        indexSeries: [],
        sectors: [
          { code: 'BK01', name: '半导体', changePct: 1.8, mainNetInflowYi: 38.5, inAmountYi: 200, outAmountYi: 161.5, mainNetRatio: 8.2, leadStock: '中芯国际' },
          { code: 'BK02', name: '房地产', changePct: -2.1, mainNetInflowYi: -24.2, inAmountYi: 80, outAmountYi: 104.2, mainNetRatio: -6.5, leadStock: '万科A' },
        ],
        totalSectorMainNetYi: 85,
        fourTierFlow: {
          date: '2026-12-09',
          isLiveToday: true,
          mainYi: 85,
          superLargeYi: 68,
          largeYi: 17,
          mediumYi: -10,
          smallYi: -75,
        },
      },
      marketNews: {
        updatedAt: '2026-12-09T07:05:00Z',
        items: [],
        unusualAlerts: [],
        lhbDate: '2026-12-09',
        lhbList: [
          {
            tsCode: '688981.SH',
            code: '688981',
            name: '中芯国际',
            tradeDate: '2026-12-09',
            close: 95.5,
            changePct: 6.2,
            netYi: 2.1,
            buyYi: 4.5,
            sellYi: 2.4,
            reason: '连续三个交易日内涨幅偏离值累计达20%',
          },
          {
            tsCode: '002999.SZ',
            code: '002999',
            name: '派发样本',
            tradeDate: '2026-12-09',
            close: 22.1,
            changePct: -4.2,
            netYi: -1.4,
            buyYi: 1.2,
            sellYi: 2.6,
            reason: '日换手率达35%',
          },
        ],
        mainBuyList: [
          {
            tsCode: '300750.SZ',
            code: '300750',
            name: '宁德时代',
            price: 265,
            changePct: -0.8,
            mainNetYi: 3.2,
            superLargeYi: 2.6,
            mainNetPct: 9.5,
          },
        ],
        mainSellList: [
          {
            tsCode: '600001.SH',
            code: '600001',
            name: '诱多样本',
            price: 18.5,
            changePct: 3.6,
            mainNetYi: -1.8,
            superLargeYi: -1.2,
            mainNetPct: -8.4,
          },
        ],
      },
      stealthItems: [],
      etfItems: [],
      etfShares: null,
      unlockAlerts: [
        {
          tsCode: '300888.SZ',
          name: '解禁测试',
          unlockDate: '2026-12-08',
          daysFromToday: -1,
          shareType: '定向增发机构配售股份',
          unlockMarketCapYi: 28.5,
          ratioOfFloatPct: 12.4,
          status: 'EXPIRED_RECENT',
          severity: 'HIGH',
        },
      ],
    });

    expect(report.camps).toHaveLength(4);
    expect(report.regimeBadge).toBe('分批抄底');
    expect(report.capitalPlan.primaryAction).toBe('BOTTOM_FISH_BATCH');
    expect(report.capitalPlan.primaryActionLabel).toBe('分批抄底');
    expect(report.capitalPlan.canOpenNewPosition).toBe(true);
    expect(report.buckets.find((b) => b.id === 'BOTTOM_FISH')?.items.some((i) => i.tsCode === '300750.SZ')).toBe(true);
    expect(report.buckets.find((b) => b.id === 'TAKE_PROFIT')?.items.some((i) => i.tsCode === '600001.SH')).toBe(true);
    expect(report.buckets.find((b) => b.id === 'DANGER_AVOID')?.items.some((i) => i.tsCode === '300888.SZ')).toBe(true);
    expect(report.playbook.phase).toBe('POST_CLOSE');
    expect(report.playbook.scenarios).toHaveLength(3);

    const promptText = buildWarRoomPromptText(report);
    expect(promptText).toContain('国家队');
    expect(promptText).toContain('血汗钱');
    expect(promptText).toContain('分批抄底');
    expect(promptText).toContain('解禁测试');
    expect(promptText).toContain('在哪里上市');
    expect(promptText).not.toContain('NaN');
  });

  it('enforces Phase P0 institutional guardrails: daemon caution, unlock blackout, war-room veto & dynamic slippage', () => {
    // 1. Server daemon caution level matches multi-factor crash / divergence / safe rules
    expect(
      deriveServerCautionLevel({
        breadthAdvancePct: 14,
        limitDownCount: 45,
        sealRatePct: 48,
        cyclePhase: '退潮期',
        mainFlowYi: -520,
        hs300ChangePct: -2.5,
      })
    ).toBe('evacuate');
    expect(
      deriveServerCautionLevel({
        breadthAdvancePct: 26,
        limitDownCount: 18,
        sealRatePct: 60,
        cyclePhase: '分歧期',
        mainFlowYi: -180,
        hs300ChangePct: -0.6,
      })
    ).toBe('caution');
    expect(
      deriveServerCautionLevel({
        breadthAdvancePct: 64,
        limitDownCount: 3,
        sealRatePct: 82,
        cyclePhase: '主升期',
        mainFlowYi: 210,
        hs300ChangePct: 1.2,
      })
    ).toBe('safe');

    // 2. Restricted-share unlock blackout blocks major upcoming/recent unlocks within [-3, +14]d
    const unlocks = [
      {
        tsCode: '300888.SZ',
        name: '解禁雷样本',
        unlockDate: '2026-12-15',
        daysFromToday: 6,
        shareType: '首发原股东限售股份',
        unlockMarketCapYi: 22.4,
        ratioOfFloatPct: 11.2,
        status: 'UPCOMING_SOON' as const,
        severity: 'HIGH' as const,
      },
      {
        tsCode: '600519.SH',
        name: '远期解禁样本',
        unlockDate: '2027-01-10',
        daysFromToday: 32,
        shareType: '股权激励限售股份',
        unlockMarketCapYi: 20,
        ratioOfFloatPct: 6.0,
        status: 'UPCOMING_SOON' as const,
        severity: 'HIGH' as const,
      },
    ];
    const blockedRes = checkStockUnlockBlackout('300888.SZ', unlocks);
    expect(blockedRes.blocked).toBe(true);
    expect(blockedRes.reason).toContain('解禁排雷拦截');
    expect(checkStockUnlockBlackout('600519.SH', unlocks).blocked).toBe(false);
    expect(checkStockUnlockBlackout('000001.SZ', unlocks).blocked).toBe(false);

    // 3. Four-Camp War Room directive caps or vetoes autonomous regime exposure
    const baseTelemetry = {
      cautionLevel: 'safe' as const,
      resonanceScore: 78,
      breadthAdvancePct: 65,
      hs300ChangePct: 1.1,
      cyclePhase: '主升期',
      topInflowSectors: ['半导体'],
      etfCandidates: [],
      stockCandidates: [],
    };
    const emptyRegime = evaluateAutonomousRegime({
      ...baseTelemetry,
      warRoomDirective: 'EMPTY_CASH',
    });
    expect(emptyRegime.allowNewEntry).toBe(false);
    expect(emptyRegime.targetExposurePct).toBe(0);
    expect(emptyRegime.vetoReasons.some((r) => r.includes('空仓避险'))).toBe(true);

    const waitRegime = evaluateAutonomousRegime({
      ...baseTelemetry,
      warRoomDirective: 'WAIT_AND_SEE',
    });
    expect(waitRegime.allowNewEntry).toBe(true);
    expect(waitRegime.targetExposurePct).toBeLessThanOrEqual(30);

    // 4. Almgren-Chriss dynamic liquidity slippage scales with participation & returns 0 for LIMIT
    expect(
      estimateAShareDynamicSlippageBps({
        orderType: 'LIMIT',
        estNotionalRmb: 500_000,
        avgDailyTurnoverRmb: 20_000_000,
        assetType: 'stock',
      })
    ).toBe(0);
    const liquidEtfBps = estimateAShareDynamicSlippageBps({
      orderType: 'MARKET',
      estNotionalRmb: 100_000,
      avgDailyTurnoverRmb: 2_000_000_000,
      assetType: 'etf',
    });
    const illiquidSmallCapBps = estimateAShareDynamicSlippageBps({
      orderType: 'MARKET',
      estNotionalRmb: 1_200_000,
      avgDailyTurnoverRmb: 15_000_000,
      assetType: 'stock',
    });
    expect(illiquidSmallCapBps).toBeGreaterThan(liquidEtfBps);
    expect(illiquidSmallCapBps).toBeGreaterThanOrEqual(6);
  });

  it('Phase P1: target neutralization, Depth-2 GBDT, fixed-benchmark universe, TCA, Global Risk/FX, and earnings blackout', () => {
    // 1. Industry + market cross-sectional neutralization removes daily sector beta
    const neut = neutralizeCrossSectionTarget([
      { date: '2026-12-01', sector: '半导体', forwardReturn5d: 10 },
      { date: '2026-12-01', sector: '半导体', forwardReturn5d: 12 },
      { date: '2026-12-01', sector: '半导体', forwardReturn5d: 14 },
      { date: '2026-12-01', sector: '银行', forwardReturn5d: 1 },
    ]);
    expect(neut[0]).toBeCloseTo(-2, 5);
    expect(neut[1]).toBeCloseTo(0, 5);
    expect(neut[2]).toBeCloseTo(2, 5);
    // Sector with < 3 names falls back to daily market mean ((10+12+14+1)/4 = 9.25)
    expect(neut[3]).toBeCloseTo(1 - 9.25, 5);

    // 2. Depth-2 GBDT captures 2-way nonlinear interaction (x0 * x1 > 0 => +4, else -4)
    const X: number[][] = [];
    const y: number[] = [];
    for (let i = 0; i < 40; i++) {
      const a = i % 2 === 0 ? 1.2 : -1.2;
      const b = i % 4 < 2 ? 1.2 : -1.2;
      X.push([a, b, (i % 5) * 0.1]);
      y.push(a * b > 0 ? 4.0 : -4.0);
    }
    const gbdt = fitDepth2GbdtModel(X, y, 16, 0.2, 1.0);
    expect(gbdt.trees.length).toBeGreaterThan(0);
    expect(predictGbdtModel(gbdt, [1.2, 1.2, 0])).toBeGreaterThan(1.5);
    expect(predictGbdtModel(gbdt, [1.2, -1.2, 0])).toBeLessThan(-1.5);

    // 3. Look-ahead-free fixed A-share benchmark universe has zero live-screened individual stocks
    const fixedUniv = buildFixedBenchmarkAShareUniverse();
    expect(fixedUniv.length).toBeGreaterThanOrEqual(15);
    expect(fixedUniv.every((u) => !u.isStock)).toBe(true);

    // 4. Institutional 3-stage TCA exact identity (Delay + Impact + Explicit === Total)
    const tca = computeTcaBreakdown({
      side: 'BUY',
      decisionPrice: 100,
      arrivalPrice: 100.1,
      fillPrice: 100.25,
      notionalRmb: 100_000,
      feeRmb: 30,
    });
    expect(tca.delayCostBps).toBeCloseTo(10, 1);
    expect(tca.marketImpactBps).toBeCloseTo(14.99, 1);
    expect(tca.explicitFeeBps).toBeCloseTo(3, 1);
    expect(tca.totalCostBps).toBeCloseTo(
      tca.delayCostBps + tca.marketImpactBps + tca.explicitFeeBps,
      2
    );
    const tcaAgg = summarizeRoundTripTca([
      {
        id: 'rt-1',
        market: 'A',
        symbol: '510300.SH',
        name: '沪深300ETF',
        direction: 'LONG',
        actor: 'AI',
        strategyId: 'trend_cta',
        leverage: 1,
        entryTime: '2026-12-01T09:35:00Z',
        exitTime: '2026-12-03T14:50:00Z',
        exitDate: '2026-12-03',
        holdMinutes: 2880,
        entryPrice: 4.0,
        exitPrice: 4.01,
        qtyLabel: '100000',
        notionalRmb: 400_000,
        feeRmb: 400,
        slippageCostRmb: 600,
        netPnlRmb: -200,
        returnPct: -0.05,
        rMultiple: -0.1,
        mfePct: 0.5,
        maePct: -0.2,
        captureEfficiencyPct: 0,
        verdict: 'LOSS',
        entryReason: 'test',
        exitReason: 'test',
      },
    ]);
    expect(tcaAgg.grossAlphaRmb).toBe(800);
    expect(tcaAgg.diagnosis).toContain('毛 Alpha 为正');

    // 5. Cross-8-Market Global Risk Overlay & exact FX vs Local Alpha decomposition
    const halt = evaluateGlobalRiskOverlay({
      combinedEquityRmb: 7_700_000,
      combinedPeakEquityRmb: 8_000_000,
      dailyCombinedPnlRmb: -280_000,
    });
    expect(halt.level).toBe('HARD_HALT');
    expect(halt.allowNewEntry).toBe(false);
    expect(halt.leverageCapMultiplier).toBe(0);

    const fxDecomp = decomposeFxVsLocalAlpha({
      side: 'LONG',
      qty: 100,
      entryLocalPrice: 200,
      exitLocalPrice: 220,
      entryFxToCny: 7.2,
      exitFxToCny: 7.0,
      borrowFeeRmb: 0,
    });
    expect(fxDecomp.localAlphaRmb).toBeCloseTo(14_400, 1);
    expect(fxDecomp.fxImpactRmb).toBeCloseTo(-4_400, 1);
    expect(fxDecomp.netPnlRmb).toBeCloseTo(
      fxDecomp.localAlphaRmb + fxDecomp.fxImpactRmb - fxDecomp.borrowFeeRmb,
      2
    );

    // 6. Earnings blackout window blocks [0, 2]d ahead and passes > 2d ahead
    const schedule = [
      {
        tsCode: '600519.SH',
        name: '贵州茅台',
        reportPeriod: '2026-09-30',
        appointDate: '2026-12-10',
        daysFromToday: 1,
      },
      {
        tsCode: '000858.SZ',
        name: '五粮液',
        reportPeriod: '2026-09-30',
        appointDate: '2026-12-16',
        daysFromToday: 7,
      },
    ];
    const blockedEarnings = checkEarningsBlackout('600519.SH', schedule, 2);
    expect(blockedEarnings.blocked).toBe(true);
    expect(blockedEarnings.reason).toContain('EARNINGS_BLACKOUT');
    expect(checkEarningsBlackout('000858.SZ', schedule, 2).blocked).toBe(false);
  });

  it('Earnings & Catalyst Radar: classifies earnings verdicts, bullish/bearish filings, and triggers AI toxic veto', () => {
    expect(
      classifyEarningsVerdict({ netProfitYoyPct: 82, revenueYoyPct: 31, netProfitYi: 12.5 }).verdict
    ).toBe('BEAT_HIGH');
    expect(
      classifyEarningsVerdict({ netProfitYoyPct: 18, revenueYoyPct: 9, netProfitYi: 5.0 }).verdict
    ).toBe('SOLID');
    expect(
      classifyEarningsVerdict({ netProfitYoyPct: -58, revenueYoyPct: -12, netProfitYi: 1.2 }).verdict
    ).toBe('LOSS_ALERT');
    expect(
      classifyEarningsVerdict({ netProfitYoyPct: 5, revenueYoyPct: 2, netProfitYi: -0.8 }).verdict
    ).toBe('LOSS_ALERT');

    const bullRepurchase = classifyAnnouncementCatalyst('关于以集中竞价交易方式回购公司股份方案的公告');
    expect(bullRepurchase.sentiment).toBe('BULL');
    expect(bullRepurchase.category).toBe('回购/增持');

    const bearInvestigation = classifyAnnouncementCatalyst('关于收到中国证监会立案调查告知书的公告');
    expect(bearInvestigation.sentiment).toBe('BEAR');
    expect(bearInvestigation.severity).toBe('S');

    const vetoRes = checkCatalystToxicVeto('300999.SZ', {
      releases: [],
      forecasts: [],
      bearishNotices: [
        {
          id: 'n-1',
          tsCode: '300999.SZ',
          name: '测试暴雷股',
          title: '关于收到中国证监会立案调查告知书的公告',
          noticeDate: '2026-12-09',
          category: '立案/退市红线',
          sentiment: 'BEAR',
          severity: 'S',
          url: null,
        },
      ],
    });
    expect(vetoRes.blocked).toBe(true);
    expect(vetoRes.reason).toContain('CATALYST_TOXIC_VETO');

    expect(
      checkCatalystToxicVeto('600519.SH', {
        releases: [],
        forecasts: [],
        bearishNotices: [],
      }).blocked
    ).toBe(false);
  });

  it('Market Tactics Detector & 3-Second Decision Engine: detects traps, builds safe plan, and diagnoses daily market script', () => {
    expect(TACTICS_ENCYCLOPEDIA).toHaveLength(8);

    // 1. Lure & Distribution (拉高诱多派发)
    const lure = detectStockTactics({
      price: 25.8,
      open: 25.0,
      high: 26.2,
      low: 24.9,
      changePct: 3.6,
      rangePositionPct: 86,
      mainNetYi: -0.65,
    });
    expect(lure.id).toBe('LURE_DISTRIBUTION');
    expect(lure.tone).toBe('danger');

    // 2. Low-level Suppress & Accumulate (低位压盘暗吸)
    const suppress = detectStockTactics({
      price: 12.1,
      changePct: -0.8,
      rangePositionPct: 22,
      mainNetYi: 0.45,
      orderbookImbalancePct: -28,
    });
    expect(suppress.id).toBe('SUPPRESS_ACCUMULATE');
    expect(suppress.tone).toBe('opportunity');

    // 3. 3-second decision card blocks entry on toxic notice & offers dip buy on suppress
    const avoidCard = buildThreeSecondDecision({
      price: 25.8,
      tactic: lure,
      hasToxicNotice: true,
    });
    expect(avoidCard.action).toBe('AVOID_RISK');
    expect(avoidCard.suggestedEntryPrice).toBeNull();

    const dipCard = buildThreeSecondDecision({
      price: 12.1,
      supportPrice: 11.7,
      resistancePrice: 13.5,
      tactic: suppress,
    });
    expect(dipCard.action).toBe('BUY_DIP');
    expect(dipCard.suggestedEntryPrice).not.toBeNull();
    expect(dipCard.stopLossPrice).toBeLessThan(12.1);

    // 4. Daily market script catches National-Team index distortion trap
    const script = diagnoseDailyMarketScript({
      breadthAdvancePct: 26,
      hs300ChangePct: 0.65,
      nationalTeamSupport: true,
    });
    expect(script.scriptTag).toContain('托指数');
    expect(script.tone).toBe('caution');
  });

  it('Multi-market currency formatting matches market rules & preserves FX roundtrip', () => {
    expect(MARKET_CURRENCY_META.A.code).toBe('CNY');
    expect(MARKET_CURRENCY_META.HK.code).toBe('HKD');
    expect(MARKET_CURRENCY_META.US.code).toBe('USD');
    expect(MARKET_CURRENCY_META.CRYPTO.code).toBe('USD');
    expect(MARKET_CURRENCY_META.JP.code).toBe('JPY');
    expect(MARKET_CURRENCY_META.KR.code).toBe('KRW');

    const mockFx = {
      USD_CNY: 7.2,
      USDT_CNY: 7.2,
      HKD_CNY: 0.92,
      JPY_CNY: 0.048,
      KRW_CNY: 0.0052,
      TWD_CNY: 0.225,
      usdcnhChgPct: 0,
      usdhkd: 7.8,
      usdhkdChgPct: 0,
      usdjpy: 150,
      usdjpyChgPct: 0,
      usdkrw: 1385,
      usdkrwChgPct: 0,
      usdtwd: 32,
      usdtwdChgPct: 0,
      fxLive: true,
      updatedAt: '2026-12-09T12:00:00Z',
    };

    expect(formatRmbAsMarketNative(720_000, 'US', mockFx, { compact: true })).toBe('$100.0K');
    expect(formatRmbAsMarketNative(720_000, 'CRYPTO', mockFx, { compact: true })).toBe('$100.0K');
    expect(formatRmbAsMarketNative(920_000, 'HK', mockFx, { compact: true })).toBe('HK$100.0万');
    expect(formatRmbAsMarketNative(480_000, 'JP', mockFx, { compact: true })).toBe('JP¥1000.0万');
    expect(formatRmbAsMarketNative(520_000, 'KR', mockFx, { compact: true })).toBe('₩1.00亿');

    const roundTripRmb = marketNativeToRmb(
      rmbToMarketNative(1_000_000, 'KR', mockFx),
      'KR',
      mockFx
    );
    expect(roundTripRmb).toBeCloseTo(1_000_000, 4);
  });

  it('A-share margin financing (融资买入/卖券还款) and securities lending (融券做空/买券还券) reconcile equity cleanly', () => {
    let acc = createDefaultPaperAccount(1_000_000);

    // 1. 融资买入 2x: spend 100k cash margin to buy ~200k stock at ¥20 -> 10,000 shares
    const buyFin = executePaperOrder({
      account: acc,
      actor: 'MANUAL',
      orderType: 'LIMIT',
      slippageBps: 0,
      side: 'BUY',
      marginMode: 'FINANCING',
      leverage: 2,
      tsCode: '600519.SH',
      name: '贵州茅台测试',
      price: 20,
      changePct: 1,
      budgetYuan: 100_000,
      reason: '融资测试',
    });
    expect(buyFin.ok).toBe(true);
    expect(buyFin.fill?.shares).toBe(10_000);
    expect(buyFin.fill?.marginMode).toBe('FINANCING');
    expect(buyFin.fill?.leverage).toBe(2);
    acc = buyFin.account;
    expect(acc.positions[0]?.borrowedRmb).toBeCloseTo(100_000, 1);

    // Simulate T+1 so position is sellable, price rises +10% to ¥22
    acc.positions[0] = {
      ...acc.positions[0],
      lastBuyDate: '2026-12-01',
      todayBoughtShares: 0,
    };
    const quotesUp = new Map([
      [
        '600519.SH',
        {
          tsCode: '600519.SH',
          code: '600519',
          name: '贵州茅台测试',
          price: 22,
          prevClose: 20,
          changePct: 10,
          open: 20,
          high: 22,
          low: 20,
          turnoverYi: 10,
          mainNetYi: 0.5,
          superLargeYi: 0.3,
          mainNetPct: 5,
        },
      ],
    ]);
    const repricedFin = repricePaperAccount(acc, quotesUp);
    expect(repricedFin.financingDebtRmb).toBeCloseTo(100_000, 1);
    // 200k -> 220k (+20k gain minus fees ~52) => ~1,019,948
    expect(repricedFin.totalAssets).toBeGreaterThan(1_019_500);
    expect(repricedFin.totalAssets).toBeLessThan(1_020_000);

    // Close financing long: repays 100k debt + 1-day interest, leaves net ~1,019,700 cash
    const sellFin = executePaperOrder({
      account: acc,
      actor: 'MANUAL',
      orderType: 'LIMIT',
      slippageBps: 0,
      side: 'SELL',
      tsCode: '600519.SH',
      name: '贵州茅台测试',
      price: 22,
      changePct: 10,
      requestedShares: 10_000,
      reason: '卖券还款',
    });
    expect(sellFin.ok).toBe(true);
    expect(sellFin.account.positions).toHaveLength(0);
    expect(sellFin.account.cash).toBeGreaterThan(1_019_500);
    expect(sellFin.account.cash).toBeLessThan(1_020_000);

    // 2. 融券做空 1x -> 5,000 shares @ ¥20 (notional 100k), price drops to ¥18 (+10k gross profit)
    let shortAcc = createDefaultPaperAccount(1_000_000);
    const shortOpen = executePaperOrder({
      account: shortAcc,
      actor: 'MANUAL',
      orderType: 'LIMIT',
      slippageBps: 0,
      side: 'SHORT_OPEN',
      marginMode: 'SHORT_LENDING',
      leverage: 1,
      tsCode: '000001.SZ',
      name: '平安测试',
      price: 20,
      changePct: -1,
      budgetYuan: 100_000,
      reason: '融券测试',
    });
    expect(shortOpen.ok).toBe(true);
    expect(shortOpen.fill?.shares).toBe(5_000);
    shortAcc = shortOpen.account;

    const quotesDown = new Map([
      [
        '000001.SZ',
        {
          tsCode: '000001.SZ',
          code: '000001',
          name: '平安测试',
          price: 18,
          prevClose: 20,
          changePct: -10,
          open: 20,
          high: 20,
          low: 18,
          turnoverYi: 5,
          mainNetYi: -0.4,
          superLargeYi: -0.2,
          mainNetPct: -4,
        },
      ],
    ]);
    const repricedShort = repricePaperAccount(shortAcc, quotesDown);
    expect(repricedShort.shortLiabilityRmb).toBeCloseTo(90_000, 1);
    expect(repricedShort.totalAssets).toBeGreaterThan(1_009_800);

    const coverShort = executePaperOrder({
      account: shortAcc,
      actor: 'MANUAL',
      orderType: 'LIMIT',
      slippageBps: 0,
      side: 'COVER_SHORT',
      tsCode: '000001.SZ',
      name: '平安测试',
      price: 18,
      changePct: -10,
      requestedShares: 5_000,
      reason: '买券还券',
    });
    expect(coverShort.ok).toBe(true);
    expect(coverShort.account.positions).toHaveLength(0);
    expect(coverShort.account.cash).toBeGreaterThan(1_009_700);
  });
});
