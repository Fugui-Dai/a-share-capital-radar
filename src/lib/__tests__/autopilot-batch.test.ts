import { describe, expect, it } from 'vitest';
import {
  ALL_AUTOPILOT_MARKET_IDS,
  applyAutopilotToAShareAccount,
  applyAutopilotToGlobalStore,
  countEnabledAutopilotMarkets,
} from '@/lib/autopilot-batch';
import { GLOBAL_MARKET_IDS } from '@/lib/global-markets';
import { createDefaultGlobalPaperStore } from '@/lib/global-paper-trading';
import { createDefaultPaperAccount } from '@/lib/paper-trading';

describe('全市场 AI 托管批量开关', () => {
  it('覆盖 A 股 + 全部 7 个全球市场，共 8 个', () => {
    expect(ALL_AUTOPILOT_MARKET_IDS).toHaveLength(8);
    expect(ALL_AUTOPILOT_MARKET_IDS[0]).toBe('A');
    for (const m of GLOBAL_MARKET_IDS) {
      expect(ALL_AUTOPILOT_MARKET_IDS).toContain(m);
    }
  });

  it('批量开启：A 股与 7 个全球市场全部置为 true，且不修改入参', () => {
    const account = createDefaultPaperAccount(1_000_000, { autoPilotEnabled: false });
    const store = createDefaultGlobalPaperStore(1_000_000, { autoPilotEnabled: false });

    const nextAccount = applyAutopilotToAShareAccount(account, true);
    const nextStore = applyAutopilotToGlobalStore(store, true);

    expect(account.autoPilotEnabled).toBe(false);
    expect(store.accounts.HK.autoPilotEnabled).toBe(false);
    expect(nextAccount.autoPilotEnabled).toBe(true);
    for (const m of GLOBAL_MARKET_IDS) {
      expect(nextStore.accounts[m].autoPilotEnabled).toBe(true);
    }
  });

  it('批量关闭：全部置为 false，且保留各自资金与持仓字段', () => {
    const account = createDefaultPaperAccount(1_000_000, { autoPilotEnabled: true });
    const store = createDefaultGlobalPaperStore(1_000_000, { autoPilotEnabled: true });

    const nextAccount = applyAutopilotToAShareAccount(account, false);
    const nextStore = applyAutopilotToGlobalStore(store, false);

    expect(nextAccount.autoPilotEnabled).toBe(false);
    expect(nextAccount.cash).toBe(account.cash);
    expect(nextAccount.initialCapital).toBe(account.initialCapital);
    for (const m of GLOBAL_MARKET_IDS) {
      expect(nextStore.accounts[m].autoPilotEnabled).toBe(false);
      expect(nextStore.accounts[m].initialCapitalRmb).toBe(store.accounts[m].initialCapitalRmb);
    }
  });

  it('计数：部分开启时只统计已开启的市场（含 A 股）', () => {
    expect(countEnabledAutopilotMarkets(false, null)).toBe(0);
    expect(countEnabledAutopilotMarkets(true, null)).toBe(1);
    expect(
      countEnabledAutopilotMarkets(true, { HK: true, US: true, JP: false, CRYPTO: true })
    ).toBe(4);
    expect(
      countEnabledAutopilotMarkets(
        true,
        Object.fromEntries(GLOBAL_MARKET_IDS.map((m) => [m, true]))
      )
    ).toBe(8);
  });
});
