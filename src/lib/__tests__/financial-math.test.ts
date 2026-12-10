import { describe, expect, it } from 'vitest';
import {
  addMoneyExact,
  computeExactPositionPnl,
  inferSignificantDecimals,
  roundMoney,
  roundPriceExact,
  safeDiv,
  sumMoneyExact,
} from '../financial-math';

describe('financial-math precision kernel', () => {
  it('eliminates IEEE-754 floating-point drift on cent arithmetic', () => {
    expect(addMoneyExact(0.1, 0.2)).toBe(0.3);
    expect(sumMoneyExact([0.1, 0.2, 0.3, 1.005, -0.605])).toBe(1);
    expect(roundMoney(1.005)).toBe(1.01);
    expect(safeDiv(100, 0, -1)).toBe(-1);
    expect(safeDiv(Number.NaN, 10, 0)).toBe(0);
  });

  it('preserves >= 4 significant digits on sub-cent crypto prices and never clamps $0.004 to $0.01', () => {
    expect(inferSignificantDecimals(0.004, 2)).toBeGreaterThanOrEqual(6);
    expect(roundPriceExact(0.004012, 2)).toBeCloseTo(0.004012, 6);
    expect(roundPriceExact(0.00004215, 2)).toBeCloseTo(0.00004215, 8);
    expect(roundPriceExact(190_000_000, 0)).toBe(190_000_000);
  });

  it('computes exact multi-currency PnL and rejects invalid zero/NaN inputs', () => {
    const longRes = computeExactPositionPnl({
      side: 'LONG',
      qty: 100_000,
      entryPrice: 0.004,
      exitPrice: 0.0042,
      fxToCny: 7.2,
      entryFeeRmb: 1.44,
      exitFeeRmb: 1.51,
    });
    expect(longRes.valid).toBe(true);
    expect(longRes.grossPnlRmb).toBe(144);
    expect(longRes.netPnlRmb).toBe(141.05);

    const invalid = computeExactPositionPnl({
      side: 'SHORT',
      qty: 10,
      entryPrice: 100,
      exitPrice: Number.NaN,
      fxToCny: 7.2,
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.netPnlRmb).toBe(0);
  });
});
