import { describe, expect, it } from 'vitest';
import { reconcileGlobalSubAccount, verifyTradeDeltaInvariant } from '../ledger-reconciler';
import type { GlobalSubAccountState } from '../global-paper-types';

function makeAccount(overrides: Partial<GlobalSubAccountState> = {}): GlobalSubAccountState {
  return {
    market: 'US',
    initialCapitalRmb: 1_000_000,
    cashRmb: 1_000_000,
    autoPilotEnabled: true,
    peakEquityRmb: 1_000_000,
    circuitLockedReason: null,
    lastAutopilotAt: null,
    positions: [],
    trades: [],
    decisionLogs: [],
    equityCurve: [],
    cumulativeCarryRmb: 0,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('ledger-reconciler double-entry guard', () => {
  it('marks a balanced global sub-account as BALANCED', () => {
    const acc = makeAccount({
      cashRmb: 900_000,
      positions: [
        {
          symbol: 'AAPL',
          name: 'Apple',
          market: 'US',
          category: 'Tech',
          currency: 'USD',
          side: 'LONG',
          leverage: 2,
          qty: 100,
          avgEntryPrice: 200,
          lastPrice: 210,
          fxToCny: 7.2,
          changePct: 5,
          marginUsedRmb: 100_000,
          entryFeeRmb: 0,
          notionalRmb: 151_200,
          unrealizedPnlRmb: 7_200,
          unrealizedPctOnMargin: 7.2,
          liquidationPrice: 120,
          maintenanceMarginRate: 0.1,
          peakPrice: 210,
          troughPrice: 200,
          stopLossPct: 6,
          trailingDropPct: 4,
          entryReason: 'test',
          openedAt: new Date().toISOString(),
        },
      ],
    });
    const row = reconcileGlobalSubAccount(acc);
    expect(row.status).toBe('BALANCED');
    expect(row.aiEntryPaused).toBe(false);
  });

  it('triggers RECONCILE_BREACH and pauses AI entry when cash is tampered', () => {
    const tampered = makeAccount({ cashRmb: 1_850_000 });
    const row = reconcileGlobalSubAccount(tampered);
    expect(row.status).toBe('RECONCILE_BREACH');
    expect(row.aiEntryPaused).toBe(true);
  });

  it('verifies single-fill delta invariant within 0.05 RMB tolerance', () => {
    const ok = verifyTradeDeltaInvariant({
      beforeEquityRmb: 100_000,
      afterEquityRmb: 99_985.5,
      expectedDeltaRmb: -14.5,
    });
    expect(ok.passed).toBe(true);

    const bad = verifyTradeDeltaInvariant({
      beforeEquityRmb: 100_000,
      afterEquityRmb: 101_000,
      expectedDeltaRmb: -14.5,
    });
    expect(bad.passed).toBe(false);
    expect(bad.reason).toContain('RECONCILE_BREACH');
  });
});
