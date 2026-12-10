import { describe, expect, it } from 'vitest';
import {
  computeImplementationShortfallBps,
  selectSmartOrderRoute,
  summarizeSorExecutionStats,
} from '../smart-order-router';
import { resolveInstrumentMicrostructure, roundToTickSize } from '../global-markets';

describe('smart-order-router (Phase 3)', () => {
  it('routes STOP_LOSS / BLACK_SWAN strictly to MARKET', () => {
    const r = selectSmartOrderRoute({
      side: 'SELL',
      urgency: 'STOP_LOSS',
      notionalRmb: 500_000,
      lastPrice: 50,
      spreadBps: 12,
    });
    expect(r.orderType).toBe('MARKET');
    expect(r.executionAlgo).toBe('MARKET');
  });

  it('routes large orders (>= 250k RMB) to TWAP slicing', () => {
    const r = selectSmartOrderRoute({
      side: 'BUY',
      urgency: 'NORMAL_ENTRY',
      notionalRmb: 320_000,
      lastPrice: 25,
      spreadBps: 6,
    });
    expect(r.orderType).toBe('TWAP');
    expect(r.executionAlgo).toBe('TWAP');
    expect(r.twapSlices).toBeGreaterThanOrEqual(3);
  });

  it('routes normal entries with spread >= 3 bps to passive LIMIT_MAKER with positive maker saving', () => {
    const r = selectSmartOrderRoute({
      side: 'BUY',
      urgency: 'NORMAL_ENTRY',
      notionalRmb: 60_000,
      lastPrice: 100,
      spreadBps: 8,
    });
    expect(r.orderType).toBe('LIMIT');
    expect(r.executionAlgo).toBe('LIMIT_MAKER');
    expect(r.limitPrice).not.toBeNull();
    expect(r.limitPrice!).toBeLessThan(100);
    expect(r.estimatedMakerSavingBps).toBeGreaterThan(0);

    const isBps = computeImplementationShortfallBps({
      side: 'BUY',
      arrivalPrice: 100,
      execPrice: r.limitPrice!,
    });
    expect(isBps).toBeLessThan(0); // negative IS = price improvement
  });

  it('summarizes SOR execution algo mix and total saved slippage', () => {
    const stats = summarizeSorExecutionStats([
      { executionAlgo: 'LIMIT_MAKER', implementationShortfallBps: -3.2, makerSavedRmb: 120 },
      { executionAlgo: 'TWAP', implementationShortfallBps: 1.4, makerSavedRmb: 200 },
      { executionAlgo: 'MARKET', implementationShortfallBps: 4.2, makerSavedRmb: 0 },
    ]);
    expect(stats.totalTaggedFills).toBe(3);
    expect(stats.makerCount).toBe(1);
    expect(stats.twapCount).toBe(1);
    expect(stats.marketCount).toBe(1);
    expect(stats.totalMakerSavedRmb).toBe(320);
  });

  it('never clamps sub-cent dynamic crypto tokens (e.g. IOTX $0.004) up to $0.01 on close', () => {
    const micro = resolveInstrumentMicrostructure({
      symbol: 'IOTX-USDT',
      market: 'CRYPTO',
      priceHint: 0.004,
    });
    expect(micro.tickSize).toBeLessThanOrEqual(0.00001);
    const snapped = roundToTickSize(0.003992, micro.tickSize);
    expect(snapped).toBeCloseTo(0.003992, 5);
    // Even if a coarse tickSize=0.01 is passed directly, roundToTickSize refuses to clamp 0.004 -> 0.01
    expect(roundToTickSize(0.004, 0.01)).toBeCloseTo(0.004, 5);
    expect(roundToTickSize(0.00001234, 0.01)).toBeCloseTo(0.00001234, 7);
  });
});
