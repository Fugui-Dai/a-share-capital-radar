import { describe, expect, it } from 'vitest';
import { renderLearningEntryMarkdown } from '../quant-learning-journal';
import { buildRoundTripTrades, summarizeRoundTrips } from '../round-trip-analytics';
import {
  calcTradeRMultiple,
  computePortfolioRiskReport,
  evaluateBacktestSkeptic,
  evaluatePreTradeGate,
  summarizeRMultiples,
} from '../quant-guardrails';
import {
  buildThreeWayResonancePool,
  classifyLhbSignal,
  evaluateNationalTeamIntent,
  evaluateWallStreetChiefOutlook,
} from '@/lib/capital-intelligence';
import { calcLiquidationPrice } from '@/lib/global-paper-trading';
import {
  createDefaultPaperAccount,
  executePaperOrder,
  matchPendingPaperOrders,
} from '@/lib/paper-trading';
import {
  getSellableShares,
  isManualOwnedPosition,
  type OmsOrder,
} from '@/lib/paper-types';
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
    expect(a1.factors).toHaveLength(12);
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

  it('advances TWAP orders slice-by-slice in matchPendingPaperOrders until FILLED', () => {
    let acc = createDefaultPaperAccount(1_000_000);
    const twapOrder: OmsOrder = {
      id: 'twap-test-1',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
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

    for (let tick = 0; tick < 3; tick++) {
      const m = matchPendingPaperOrders(acc, quotes);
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
