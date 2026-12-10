import { describe, expect, it } from 'vitest';
import { mergeMultiChannelCandidates } from '@/lib/global-market-feeds';
import type { GlobalInstrumentSpec } from '@/lib/global-markets';

function makeSpec(symbol: string, category: string): GlobalInstrumentSpec {
  return {
    symbol,
    name: symbol,
    market: 'US',
    category,
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: symbol,
    decimals: 2,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6,
    defaultTrailingPct: 4,
  };
}

describe('mergeMultiChannelCandidates (Quota-Protected Stealth Discovery)', () => {
  it('guarantees stealth breakout quota even when primary day-gainers have higher raw scores', () => {
    const primary = Array.from({ length: 10 }, (_, i) => ({
      score: 100 - i,
      spec: makeSpec(`MOVER${i}`, '美股领涨动能'),
    }));
    const stealth = Array.from({ length: 5 }, (_, i) => ({
      score: 20 - i,
      spec: makeSpec(`STEALTH${i}`, '美股潜伏放量突破'),
    }));

    const merged = mergeMultiChannelCandidates(primary, stealth, 8, 3);
    expect(merged).toHaveLength(8);

    const stealthPicked = merged.filter((m) => m.symbol.startsWith('STEALTH'));
    const primaryPicked = merged.filter((m) => m.symbol.startsWith('MOVER'));
    expect(stealthPicked).toHaveLength(3);
    expect(primaryPicked).toHaveLength(5);
    expect(stealthPicked.map((s) => s.symbol)).toEqual(['STEALTH0', 'STEALTH1', 'STEALTH2']);
  });

  it('deduplicates overlapping symbols and backfills remaining capacity from primary', () => {
    const primary = [
      { score: 95, spec: makeSpec('NVDA', '美股放量活跃') },
      { score: 90, spec: makeSpec('AMD', '美股领涨动能') },
      { score: 85, spec: makeSpec('AVGO', '美股科技成长') },
      { score: 80, spec: makeSpec('MSFT', '美股大盘价值') },
      { score: 75, spec: makeSpec('AAPL', '美股大盘价值') },
    ];
    const stealth = [
      { score: 40, spec: makeSpec('NVDA', '美股潜伏放量突破') }, // overlaps primary
      { score: 35, spec: makeSpec('MU', '美股低估高ROE潜伏') },
    ];

    const merged = mergeMultiChannelCandidates(primary, stealth, 5, 2);
    const symbols = merged.map((m) => m.symbol);
    expect(merged).toHaveLength(5);
    expect(new Set(symbols).size).toBe(5);
    expect(symbols).toContain('NVDA');
    expect(symbols).toContain('MU');
    expect(symbols).toContain('MSFT');
  });
});
