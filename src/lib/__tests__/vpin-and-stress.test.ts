import { describe, expect, it } from 'vitest';
import { extractMicrostructureFeatures } from '../microstructure-features';
import { selectSmartOrderRoute } from '../smart-order-router';
import {
  computeBlackSwanStressTest,
  computeLiquidityDryUpMultiplier,
} from '../portfolio-optimizer';

describe('Stage B VPIN toxicity & Stage C stress-regime risk', () => {
  it('computes high VPIN on one-sided sell sweep and blocks passive knife-catching', () => {
    const micro = extractMicrostructureFeatures({
      mode: 'LIVE_BOOK',
      bids: [{ price: 99.9, size: 100 }],
      asks: [{ price: 100.1, size: 120 }],
      trades: [
        { price: 100.0, size: 50, side: 'SELL', isWhale: true },
        { price: 99.95, size: 60, side: 'SELL', isWhale: true },
        { price: 99.9, size: 55, side: 'SELL', isWhale: true },
        { price: 99.85, size: 70, side: 'SELL', isWhale: true },
        { price: 99.8, size: 45, side: 'SELL', isWhale: true },
        { price: 99.75, size: 65, side: 'SELL', isWhale: true },
      ],
    });
    expect(micro.vpin).toBeGreaterThanOrEqual(0.9);
    expect(micro.toxicFlowSide).toBe('SELL_SWEEP');

    const buyRoute = selectSmartOrderRoute({
      side: 'BUY',
      urgency: 'NORMAL_ENTRY',
      notionalRmb: 50_000,
      lastPrice: 99.75,
      spreadBps: 20,
      vpin: micro.vpin,
      toxicFlowSide: micro.toxicFlowSide,
    });
    expect(buyRoute.executionAlgo).toBe('TOXIC_FLOW_DEFER');
    expect(buyRoute.shouldDefer).toBe(true);

    // Stop-loss urgency still overrides VPIN and exits immediately via MARKET
    const stopRoute = selectSmartOrderRoute({
      side: 'SELL',
      urgency: 'STOP_LOSS',
      notionalRmb: 50_000,
      lastPrice: 99.75,
      spreadBps: 20,
      vpin: micro.vpin,
      toxicFlowSide: micro.toxicFlowSide,
    });
    expect(stopRoute.executionAlgo).toBe('MARKET');
    expect(stopRoute.shouldDefer).toBe(false);
  });

  it('compresses liquidity multiplier on spread dry-up and flags 2.5-sigma stress breach', () => {
    expect(computeLiquidityDryUpMultiplier(6, 6)).toBe(1.0);
    expect(computeLiquidityDryUpMultiplier(24, 6)).toBe(0.45);

    const stress = computeBlackSwanStressTest({
      assets: [
        { symbol: 'BTC-USDT', signedWeight: 0.75, volPct: 4.5 },
        { symbol: 'ETH-USDT', signedWeight: 0.75, volPct: 5.0 },
      ],
      drawdownBudgetPct: 8.0,
      avgSpreadBps: 26,
    });
    expect(stress.breached).toBe(true);
    expect(stress.recommendedDeleverageScale).toBeLessThan(1.0);
    expect(stress.suggestedTailHedgePct).toBeGreaterThan(0);
    expect(stress.liquidityMultiplier).toBeLessThan(1.0);
  });
});
