import { describe, expect, it } from 'vitest';
import {
  applyBenjaminiHochbergFdr,
  extractInteractionFeatures,
  trainPairwiseRankWeights,
} from '../quant-ml-trainer';

describe('Stage D nonlinear interactions, Pairwise LTR & BH-FDR', () => {
  it('computes bounded nonlinear interaction features', () => {
    const inter = extractInteractionFeatures({
      bbZ: -1.5,
      obiMicro: 0.8,
      idioVol: -1.2,
      pvCorr: 1.5,
      resMom20d: 1.0,
      carryBasis: 0.5,
      revIntraday: 1.2,
      amihudLiq: 1.0,
    });
    expect(inter.lowBiasXObi).toBeCloseTo(1.2, 3);
    expect(inter.lowVolSqueezeXFlow).toBeCloseTo(1.8, 3);
    expect(inter.trendXFunding).toBeCloseTo(0.5, 3);
    expect(inter.reversionXLiquidity).toBeCloseTo(1.2, 3);
  });

  it('learns positive top-bottom ordering via Pairwise LTR', () => {
    const X = [
      [2.0, -0.5],
      [1.5, 0.2],
      [0.8, 0.1],
      [0.1, 0.0],
      [-0.7, 0.3],
      [-1.4, -0.2],
      [-2.1, 0.4],
      [-2.5, -0.1],
    ];
    const rankTargets = [1, 0.71, 0.43, 0.14, -0.14, -0.43, -0.71, -1];
    const fwdRets = [5.2, 3.8, 2.1, 0.5, -0.8, -2.4, -4.1, -5.5];
    const res = trainPairwiseRankWeights(X, rankTargets, fwdRets);
    expect(res.weights[0]).toBeGreaterThan(0);
    expect(res.rankIc).toBeGreaterThan(0.8);
    expect(res.topBottomSpreadBps).toBeGreaterThan(500);
  });

  it('enforces monotonic Benjamini-Hochberg FDR q-values and filters false positives', () => {
    const adjusted = applyBenjaminiHochbergFdr([0.001, 0.02, 0.45, 0.82, 0.91], 0.1);
    expect(adjusted[0].significant).toBe(true);
    expect(adjusted[1].significant).toBe(true);
    expect(adjusted[2].significant).toBe(false);
    expect(adjusted[0].qValue).toBeLessThanOrEqual(adjusted[1].qValue);
    expect(adjusted[1].qValue).toBeLessThanOrEqual(adjusted[2].qValue);
  });
});
