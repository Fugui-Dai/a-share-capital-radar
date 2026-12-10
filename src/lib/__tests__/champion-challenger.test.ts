import { describe, expect, it } from 'vitest';
import {
  evaluateChallengerPromotion,
  type MarketChampionChallengerState,
} from '../champion-challenger';
import { computeFactorDecayTable } from '../quant-ml-trainer';
import type { FeatureSnapshotRecord } from '../feature-store';

describe('champion-challenger & factor-decay (Phase 4)', () => {
  it('blocks promotion when sample count < 12 or Sharpe/DD fails gate, and passes when all criteria are met', () => {
    const baseState: MarketChampionChallengerState = {
      market: 'US',
      stage: 'CANARY_15',
      canaryAllocationPct: 15,
      champion: {
        id: 'champ-1',
        label: 'Champion v1',
        createdAt: '2026-12-01T00:00:00Z',
        multipliers: { trendScale: 1, momentumScale: 1, flowOrVolScale: 1, macroOrNewsScale: 1 },
        oosSharpe: 1.1,
        oosIc: 0.04,
        metrics: { trades: 40, winRatePct: 52, sharpeProxy: 1.1, maxDrawdownPct: 6.0, netPnlRmb: 25000 },
      },
      challenger: {
        id: 'chal-1',
        label: 'Challenger v2',
        createdAt: '2026-12-08T00:00:00Z',
        multipliers: { trendScale: 0.85, momentumScale: 0.75, flowOrVolScale: 1.1, macroOrNewsScale: 1.15 },
        oosSharpe: 1.45,
        oosIc: 0.06,
        metrics: { trades: 8, winRatePct: 58, sharpeProxy: 1.45, maxDrawdownPct: 5.5, netPnlRmb: 12000 },
      },
      previousChampion: null,
      history: [],
      updatedAt: '2026-12-10T00:00:00Z',
    };

    const blocked = evaluateChallengerPromotion(baseState);
    expect(blocked.eligible).toBe(false);

    const passed = evaluateChallengerPromotion({
      ...baseState,
      challenger: {
        ...baseState.challenger!,
        metrics: { ...baseState.challenger!.metrics, trades: 15 },
      },
    });
    expect(passed.eligible).toBe(true);
    expect(passed.reasons).toHaveLength(0);
  });

  it('computes 1d/3d/5d Rank IC decay table and flags negative-IC factors as RETIRED', () => {
    const records: FeatureSnapshotRecord[] = Array.from({ length: 24 }, (_, i) => {
      const good = (i - 12) / 6;
      const bad = -good;
      return {
        market: 'A',
        date: `2026-11-${String((i % 20) + 1).padStart(2, '0')}`,
        symbol: `0000${i}.SZ`,
        close: 10 + i * 0.1,
        atrPct: 2.0,
        regimeVol: 2.0,
        tripleBarrierLabel: good >= 0 ? 1 : -1,
        barrierReturnPct: good * 2.0,
        features: {
          resMom5d: bad,
          resMom20d: good,
          revIntraday: good * 0.8,
          volSkew: 0,
          pvCorr: 0,
          amihudLiq: 0,
          maDispersion: 0,
          bbZ: 0,
          atrBreakout: 0,
          flowContrarian: 0,
          valYield: 0,
          qualityRoe: 0,
          idioVol: 0,
          betaAdjMom: 0,
          obiMicro: 0,
          oiCrowding: 0,
          carryBasis: 0,
          eventSentiment: 0,
        },
        forwardReturn1d: good * 0.02,
        forwardReturn3d: good * 0.03,
        forwardReturn5d: good * 0.04,
      };
    });

    const table = computeFactorDecayTable(records);
    const badRow = table.find((r) => r.key === 'resMom5d');
    const goodRow = table.find((r) => r.key === 'resMom20d');
    expect(badRow?.status).toBe('RETIRED');
    expect(goodRow?.status).toBe('ACTIVE');
    expect(goodRow!.ic5d).toBeGreaterThan(0.8);
  });
});
