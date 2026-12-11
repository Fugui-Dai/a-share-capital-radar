/**
 * 全市场「AI 自动托管」批量开关。
 *
 * 8 个市场（A 股 + 7 个全球市场）各自持有独立的 `autoPilotEnabled`，
 * 原本只能逐个市场点击开启；这里提供纯函数，供批量接口在【同一把锁内】一次性切换，
 * 避免「逐个调用 → 中途失败 → 部分开启」的中间态。
 *
 * 纯函数不带 IO，便于单测；锁与落盘由调用方（API 路由）负责。
 */
import { GLOBAL_MARKET_IDS, type GlobalMarketId } from './global-markets';
import type { GlobalPaperStoreState } from './global-paper-types';
import type { PaperAccountState } from './paper-types';

/** 参与批量切换的全部市场：A 股 + 7 个全球市场，共 8 个。 */
export const ALL_AUTOPILOT_MARKET_IDS: readonly (GlobalMarketId | 'A')[] = [
  'A',
  ...GLOBAL_MARKET_IDS,
];

export function applyAutopilotToAShareAccount(
  account: PaperAccountState,
  enabled: boolean
): PaperAccountState {
  return account.autoPilotEnabled === enabled ? account : { ...account, autoPilotEnabled: enabled };
}

export function applyAutopilotToGlobalStore(
  store: GlobalPaperStoreState,
  enabled: boolean
): GlobalPaperStoreState {
  const accounts = { ...store.accounts };
  for (const market of GLOBAL_MARKET_IDS) {
    const account = accounts[market];
    if (!account) continue;
    if (account.autoPilotEnabled !== enabled) {
      accounts[market] = { ...account, autoPilotEnabled: enabled };
    }
  }
  return { ...store, accounts };
}

/** 统计当前已开启 AI 托管的市场数量（含 A 股）。既接受摘要对象，也接受布尔映射。 */
export function countEnabledAutopilotMarkets(
  aShareEnabled: boolean,
  global:
    | Partial<Record<GlobalMarketId, { autoPilotEnabled?: boolean } | boolean>>
    | null
    | undefined
): number {
  let count = aShareEnabled ? 1 : 0;
  for (const market of GLOBAL_MARKET_IDS) {
    const entry = global?.[market];
    const enabled = typeof entry === 'boolean' ? entry : Boolean(entry?.autoPilotEnabled);
    if (enabled) count += 1;
  }
  return count;
}
