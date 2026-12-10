import { describe, expect, it } from 'vitest';
import {
  computeBanditPodRouting,
  computeFourDimensionalAttribution,
  evaluateNegativeIcShield,
  getPodExitProfile,
} from '../pod-bandit-router';

describe('pod-bandit-router', () => {
  it('returns differentiated Pod exit profiles with anti-whipsaw protection', () => {
    const trend = getPodExitProfile('trend_cta');
    const mom = getPodExitProfile('breakout_momentum');
    const rev = getPodExitProfile('mean_reversion');

    expect(trend.stopAtrMult).toBeGreaterThan(mom.stopAtrMult);
    expect(trend.minSoftExitMins).toBeGreaterThanOrEqual(30);
    expect(rev.leverageCapScale).toBeLessThan(1.0);
    expect(trend.staleExitMins).toBeGreaterThan(mom.staleExitMins);
    expect(mom.softBreakMinLossOnMarginPct).toBeLessThanOrEqual(-5.0);
  });

  it('triggers negative-IC factor shield and enables mean-reversion boost when IC <= -0.15', () => {
    const shield = evaluateNegativeIcShield({
      trend: { samples: 54, winRatePct: 13, avgPnlRmb: -1000, icScore: -0.3 },
      momentum: { samples: 60, winRatePct: 5, avgPnlRmb: -800, icScore: -0.37 },
      flowOrVol: { samples: 41, winRatePct: 9.8, avgPnlRmb: -200, icScore: -0.8 },
      macroOrNews: { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 },
      highAtr: { samples: 28, winRatePct: 3.6, avgPnlRmb: -500, icScore: -0.5 },
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    expect(shield.trendShieldScale).toBe(0.5);
    expect(shield.momentumShieldScale).toBe(0.5);
    expect(shield.flowShieldScale).toBe(0.5);
    expect(shield.preferMeanReversion).toBe(true);
    expect(shield.reversionBonusPoints).toBe(7);
    expect(shield.triggeredShields.length).toBe(3);
  });

  it('does not trigger negative-IC shield when sample size is below threshold', () => {
    const shield = evaluateNegativeIcShield({
      trend: { samples: 5, winRatePct: 0, avgPnlRmb: -300, icScore: -0.6 },
      momentum: { samples: 4, winRatePct: 0, avgPnlRmb: -200, icScore: -0.5 },
      flowOrVol: { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 },
      macroOrNews: { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 },
      highAtr: { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 },
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    expect(shield.trendShieldScale).toBe(1.0);
    expect(shield.momentumShieldScale).toBe(1.0);
    expect(shield.preferMeanReversion).toBe(false);
    expect(shield.triggeredShields).toHaveLength(0);
  });

  it('routes capital away from losing momentum Pod toward winning mean-reversion Pod', () => {
    const trades = [
      ...Array.from({ length: 10 }, () => ({
        strategyId: 'breakout_momentum' as const,
        realizedPnlRmb: -1500,
        rMultiple: -1.0,
      })),
      ...Array.from({ length: 10 }, () => ({
        strategyId: 'mean_reversion' as const,
        realizedPnlRmb: 2400,
        rMultiple: 1.4,
      })),
    ];

    const routing = computeBanditPodRouting({
      trades,
      regime: 'CHOP',
      scorecard: {
        trend: { samples: 20, winRatePct: 20, avgPnlRmb: -250, icScore: -0.22 },
        momentum: { samples: 20, winRatePct: 10, avgPnlRmb: -450, icScore: -0.35 },
        flowOrVol: { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 },
        macroOrNews: { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 },
        highAtr: { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 },
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
    });

    const revAlloc = routing.allocations.mean_reversion;
    const momAlloc = routing.allocations.breakout_momentum;
    expect(revAlloc.sizingMultiplier).toBeGreaterThan(momAlloc.sizingMultiplier);
    expect(revAlloc.status).toBe('BOOST');
    expect(momAlloc.status).toBe('THROTTLE');

    const totalWeight = routing.summaryList.reduce((s, p) => s + p.targetWeightPct, 0);
    expect(totalWeight).toBeGreaterThan(99.5);
    expect(totalWeight).toBeLessThan(100.5);
  });

  it('computes 4-dimensional PnL attribution with friction, directional skew, and whipsaw rate', () => {
    const report = computeFourDimensionalAttribution([
      {
        realizedPnlRmb: 5000,
        feeRmb: 120,
        notionalRmb: 100000,
        side: 'LONG',
        mfePct: 6.0,
        maePct: -1.0,
        returnPct: 4.5,
        reason: '动态移动止盈锁利',
      },
      {
        realizedPnlRmb: -1800,
        feeRmb: 90,
        notionalRmb: 80000,
        side: 'SHORT',
        mfePct: 1.8,
        maePct: -1.2,
        returnPct: -1.2,
        reason: '[分时破位快退] 跌破MA5',
      },
    ]);

    expect(report.sampleCount).toBe(2);
    expect(report.netPnlRmb).toBe(3200);
    expect(report.executionFrictionRmb).toBeGreaterThan(210);
    expect(report.grossPnlRmb).toBe(report.netPnlRmb + report.executionFrictionRmb);
    expect(report.longPnlRmb).toBe(5000);
    expect(report.shortPnlRmb).toBe(-1800);
    expect(report.whipsawLossRatePct).toBe(100);
    expect(report.avgMfeCapturePct).not.toBeNull();
  });
});
