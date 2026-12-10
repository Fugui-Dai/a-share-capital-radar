import { describe, expect, it } from 'vitest';
import { evaluateMarketDataFirewall } from '../market-data-firewall';

describe('market-data-firewall', () => {
  it('passes healthy normal quotes', () => {
    const res = evaluateMarketDataFirewall({
      symbol: 'AAPL',
      market: 'US',
      price: 214.5,
      prevClose: 212.0,
      recentCloses: [208, 209, 210, 211, 210.5, 211.2, 212.1, 211.8, 212.0],
      referencePrice: 214.2,
    });
    expect(res.quarantined).toBe(false);
    expect(res.verdict).toBe('PASS');
  });

  it('quarantines MAD flash-crash bad ticks', () => {
    const res = evaluateMarketDataFirewall({
      symbol: 'NVDA',
      market: 'US',
      price: 45.0,
      prevClose: 120.0,
      recentCloses: [118, 119, 120, 121, 119.5, 120.2, 120.8, 119.9, 120.0],
    });
    expect(res.quarantined).toBe(true);
    expect(res.verdict).toBe('BAD_TICK');
  });

  it('detects unadjusted 2:1 stock split cliffs', () => {
    const res = evaluateMarketDataFirewall({
      symbol: '0700.HK',
      market: 'HK',
      price: 200.0,
      prevClose: 400.0,
      recentCloses: [395, 398, 401, 399, 400, 402, 401, 400],
    });
    expect(res.quarantined).toBe(true);
    expect(res.verdict).toBe('SPLIT_SUSPECT');
  });

  it('quarantines cross-feed price divergence > 3%', () => {
    const res = evaluateMarketDataFirewall({
      symbol: 'BTC-USDT',
      market: 'CRYPTO',
      price: 95000,
      prevClose: 91000,
      referencePrice: 90000,
    });
    expect(res.quarantined).toBe(true);
    expect(res.verdict).toBe('CROSS_FEED_DIVERGENCE');
  });
});
