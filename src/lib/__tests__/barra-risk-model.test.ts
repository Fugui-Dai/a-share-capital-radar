import { describe, expect, it } from 'vitest';
import {
  buildBarraStyleMatrix,
  neutralizeVectorAgainstBarra,
  orthogonalizeFactorMatrix,
} from '../barra-risk-model';
import { extractMicrostructureFeatures } from '../microstructure-features';

describe('barra-risk-model & microstructure-features', () => {
  it('strips Barra style exposure (Beta/Size/Vol) and orthogonalizes collinear factors below 0.05 avg corr', () => {
    const n = 24;
    const assets = Array.from({ length: n }, (_, i) => ({
      symbol: `SYM${i}`,
      sector: i % 3 === 0 ? '科技' : i % 3 === 1 ? '消费' : '金融',
      beta: 0.7 + (i % 6) * 0.15,
      logSize: 15 + (i % 5) * 0.6,
      volPct: 1.5 + (i % 4) * 0.7,
    }));

    const { designMatrix } = buildBarraStyleMatrix(assets);
    // Construct two highly collinear factors contaminated by Beta and Vol
    const f1 = assets.map((a, i) => a.beta * 2.5 + Math.sin(i) * 0.8);
    const f2 = f1.map((v, i) => v * 0.92 + Math.cos(i * 1.7) * 0.35);
    const f3 = assets.map((a, i) => a.volPct * 1.8 + Math.sin(i * 2.3) * 0.9);

    const ortho = orthogonalizeFactorMatrix({
      factors: { f1, f2, f3 },
      priorityOrder: ['f1', 'f2', 'f3'],
      barraDesignMatrix: designMatrix,
    });

    expect(ortho.barraNeutralized).toBe(true);
    expect(ortho.avgPairwiseCorrBefore).toBeGreaterThan(0.3);
    expect(ortho.avgPairwiseCorrAfter).toBeLessThan(0.05);

    // Check residual is orthogonal to beta column
    const neutral = neutralizeVectorAgainstBarra(f1, designMatrix);
    const betaCol = designMatrix.map((r) => r[1]);
    const dotVal = neutral.reduce((s, v, idx) => s + v * betaCol[idx], 0) / n;
    expect(Math.abs(dotVal)).toBeLessThan(0.05);
  });

  it('extracts OBI5, CVD, spreadBps, and whale aggression from LIVE_BOOK and returns unavailable on TECH_LADDER', () => {
    const live = extractMicrostructureFeatures({
      mode: 'LIVE_BOOK',
      bids: [
        { price: 100.0, size: 500 },
        { price: 99.9, size: 400 },
      ],
      asks: [
        { price: 100.2, size: 100 },
        { price: 100.1, size: 150 },
      ],
      trades: [
        { price: 100.1, size: 300, side: 'BUY', isWhale: true },
        { price: 100.0, size: 50, side: 'SELL', isWhale: false },
      ],
    });
    expect(live.available).toBe(true);
    expect(live.obi5).toBeGreaterThan(0.3);
    expect(live.cvdRatio).toBeGreaterThan(0.5);
    expect(live.spreadBps).toBeCloseTo(10.0, 0);
    expect(live.whaleAggression).toBe(1);

    const tech = extractMicrostructureFeatures({
      mode: 'TECH_LADDER',
      bids: [],
      asks: [],
      trades: [],
    });
    expect(tech.available).toBe(false);
    expect(tech.obi5).toBeNull();
  });
});
