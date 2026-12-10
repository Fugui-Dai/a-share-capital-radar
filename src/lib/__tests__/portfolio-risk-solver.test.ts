import { describe, expect, it } from 'vitest';
import {
  computePortfolioRiskDiagnostics,
  evaluateTcaRebalanceGate,
  optimizePortfolioWeights,
} from '../portfolio-optimizer';

describe('portfolio-risk-solver (Phase 2)', () => {
  it('enforces TCA 2.2x cost no-trade buffer on voluntary rebalances but allows risk reductions', () => {
    const blocked = evaluateTcaRebalanceGate({
      expectedAlphaBps: 20,
      estimatedRoundTripCostBps: 12,
      isRiskReduction: false,
    });
    expect(blocked.allowed).toBe(false);

    const allowed = evaluateTcaRebalanceGate({
      expectedAlphaBps: 32,
      estimatedRoundTripCostBps: 12,
      isRiskReduction: false,
    });
    expect(allowed.allowed).toBe(true);

    const riskTrim = evaluateTcaRebalanceGate({
      expectedAlphaBps: 5,
      estimatedRoundTripCostBps: 12,
      isRiskReduction: true,
    });
    expect(riskTrim.allowed).toBe(true);
  });

  it('caps highly correlated cluster weights and portfolio Net Beta while computing CVaR >= VaR', () => {
    const baseRet = [0.01, -0.02, 0.015, 0.02, -0.01, 0.008, -0.012, 0.018, -0.005, 0.011];
    const corrRet = baseRet.map((r) => r * 0.98 + 0.0005);
    const hedges = baseRet.map((r) => -r * 0.8);

    const weights = optimizePortfolioWeights({
      assets: [
        {
          symbol: 'TECH_A',
          expectedAlphaBps: 140,
          currentWeight: 0,
          maxAbsWeight: 0.3,
          side: 'LONG',
          dailyReturns: baseRet,
          beta: 1.4,
          sector: '科技',
          estimatedCostBps: 12,
        },
        {
          symbol: 'TECH_B',
          expectedAlphaBps: 135,
          currentWeight: 0,
          maxAbsWeight: 0.3,
          side: 'LONG',
          dailyReturns: corrRet,
          beta: 1.35,
          sector: '科技',
          estimatedCostBps: 12,
        },
        {
          symbol: 'HEDGE_S',
          expectedAlphaBps: 90,
          currentWeight: 0,
          maxAbsWeight: 0.25,
          side: 'SHORT',
          dailyReturns: hedges,
          beta: 1.0,
          sector: '指数',
          estimatedCostBps: 10,
        },
      ],
      grossBudgetLimit: 0.85,
      maxNetBeta: 0.35,
      maxSectorExposure: 0.35,
      correlationClusterThreshold: 0.75,
    });

    const wA = weights.get('TECH_A') ?? 0;
    const wB = weights.get('TECH_B') ?? 0;
    const wH = weights.get('HEDGE_S') ?? 0;
    // Sector & cluster cap strictly respected
    expect(wA + wB).toBeLessThanOrEqual(0.36);

    const diag = computePortfolioRiskDiagnostics({
      assets: [
        { symbol: 'TECH_A', signedWeight: wA, beta: 1.4, sector: '科技', dailyReturns: baseRet },
        { symbol: 'TECH_B', signedWeight: wB, beta: 1.35, sector: '科技', dailyReturns: corrRet },
        { symbol: 'HEDGE_S', signedWeight: -wH, beta: 1.0, sector: '指数', dailyReturns: hedges },
      ],
    });

    expect(Math.abs(diag.netBeta)).toBeLessThanOrEqual(0.36);
    expect(diag.cvar95DailyPct).toBeGreaterThanOrEqual(diag.var95DailyPct);
  });
});
