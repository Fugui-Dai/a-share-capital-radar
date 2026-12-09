import type { AllMarketTabId, GlobalMarketId } from './global-markets';
import type { GlobalMarketAssetFactor } from './global-paper-types';
import {
  closeGlobalMarginPosition,
  openGlobalMarginPosition,
  readGlobalPaperStore,
  withGlobalPaperLock,
  writeGlobalPaperStore,
} from './global-paper-trading';
import {
  executePaperOrder,
  readPaperAccount,
  withPaperAccountLock,
  writePaperAccount,
} from './paper-trading';
import type { OmsOrderType, StrategySleeveId } from './paper-types';

export type ExecutionLedgerMode = 'LOCAL_PAPER_SIM';

export interface ExecutionSubmitRequest {
  market: AllMarketTabId;
  symbol: string;
  side: 'BUY' | 'SELL' | 'LONG' | 'SHORT';
  orderType: OmsOrderType;
  actor: 'AI' | 'MANUAL';
  strategyId?: StrategySleeveId;
  budgetRmb?: number;
  leverage?: number;
  assetFactor?: GlobalMarketAssetFactor;
  aShareMeta?: {
    name: string;
    assetType: 'etf' | 'stock';
    sector: string;
    price: number;
    changePct: number;
    avgDailyTurnoverRmb?: number;
  };
  reason: string;
}

export interface ExecutionSubmitReceipt {
  ok: boolean;
  mode: ExecutionLedgerMode;
  message: string;
  orderId?: string;
}

/**
 * Clean ExecutionAdapter port isolating strategy/OMS order dispatch from storage details.
 * Enforces AGENTS.md redline: strictly local atomic JSON simulation ledger (zero real-money broker APIs).
 */
export interface ExecutionAdapter {
  readonly mode: ExecutionLedgerMode;
  submitOrder(req: ExecutionSubmitRequest): Promise<ExecutionSubmitReceipt>;
  getPositionsCount(market: AllMarketTabId): Promise<number>;
}

export class LocalPaperSimExecutionAdapter implements ExecutionAdapter {
  readonly mode: ExecutionLedgerMode = 'LOCAL_PAPER_SIM';

  async submitOrder(req: ExecutionSubmitRequest): Promise<ExecutionSubmitReceipt> {
    if (req.market === 'A') {
      if (!req.aShareMeta || req.side === 'LONG' || req.side === 'SHORT') {
        return { ok: false, mode: this.mode, message: 'A股适配器需要 BUY/SELL 现货与行情快照' };
      }
      const meta = req.aShareMeta;
      return withPaperAccountLock(async () => {
        const account = readPaperAccount();
        const res = executePaperOrder({
          account,
          actor: req.actor,
          side: req.side === 'SELL' ? 'SELL' : 'BUY',
          tsCode: req.symbol,
          name: meta.name,
          sector: meta.sector,
          price: meta.price,
          changePct: meta.changePct,
          budgetYuan: req.budgetRmb ?? 50_000,
          avgDailyTurnoverRmb: meta.avgDailyTurnoverRmb,
          reason: req.reason,
          strategyId: req.strategyId,
          orderType: req.orderType,
        });
        if (res.ok) writePaperAccount(account);
        return {
          ok: res.ok,
          mode: this.mode,
          message: res.ok ? '委托成交' : (res.error ?? '委托失败'),
          orderId: res.fill?.id,
        };
      });
    }

    const asset = req.assetFactor;
    if (!asset) {
      return { ok: false, mode: this.mode, message: '海外适配器缺少标的行情因子快照' };
    }
    const gMarket = req.market as GlobalMarketId;
    return withGlobalPaperLock(async () => {
      const store = readGlobalPaperStore();
      const acc = store.accounts[gMarket];
      if (req.side === 'SELL') {
        const res = closeGlobalMarginPosition(acc, {
          symbol: req.symbol,
          price: asset.price,
          fxToCny: asset.fxToCny,
          reason: req.reason,
          actor: req.actor,
          strategyId: req.strategyId,
          orderType: req.orderType,
        });
        if (res.ok) writeGlobalPaperStore(store);
        return { ok: res.ok, mode: this.mode, message: res.message, orderId: res.fill?.id };
      }
      const res = openGlobalMarginPosition(acc, {
        asset,
        side: req.side === 'SHORT' ? 'SHORT' : 'LONG',
        leverage: req.leverage ?? 1,
        marginBudgetRmb: req.budgetRmb ?? 40_000,
        reason: req.reason,
        actor: req.actor,
        strategyId: req.strategyId,
        orderType: req.orderType,
      });
      if (res.ok) writeGlobalPaperStore(store);
      return { ok: res.ok, mode: this.mode, message: res.message, orderId: res.fill?.id };
    });
  }

  async getPositionsCount(market: AllMarketTabId): Promise<number> {
    if (market === 'A') {
      return readPaperAccount().positions.length;
    }
    return readGlobalPaperStore().accounts[market]?.positions.length ?? 0;
  }
}

export const localExecutionAdapter: ExecutionAdapter = new LocalPaperSimExecutionAdapter();
