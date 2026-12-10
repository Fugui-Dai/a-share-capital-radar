/**
 * Institutional Smart Order Router (SOR) & Implementation Shortfall (IS) TCA Engine.
 * Routes normal entries to passive LIMIT_MAKER, large orders to TWAP slicing,
 * and risk/stop-loss exits strictly to MARKET execution.
 */

import type { OmsOrderType } from './paper-types';

export type SorUrgency = 'STOP_LOSS' | 'BLACK_SWAN' | 'NORMAL_ENTRY' | 'REBALANCE';
export type SorExecutionAlgo = 'MARKET' | 'LIMIT_MAKER' | 'TWAP' | 'TOXIC_FLOW_DEFER';

export interface SorRoutingInput {
  side: 'BUY' | 'SELL' | 'LONG' | 'SHORT';
  urgency: SorUrgency;
  notionalRmb: number;
  lastPrice: number;
  avgDailyTurnoverRmb?: number | null;
  spreadBps?: number | null;
  bid1Price?: number | null;
  ask1Price?: number | null;
  /** Live VPIN order-flow toxicity in [0, 1] when available */
  vpin?: number | null;
  /** Dominant aggressive sweep side when VPIN is elevated */
  toxicFlowSide?: 'BUY_SWEEP' | 'SELL_SWEEP' | 'BALANCED' | null;
}

export interface SorRoutingDecision {
  orderType: OmsOrderType;
  executionAlgo: SorExecutionAlgo;
  /** True when VPIN adverse selection guard defers passive entry */
  shouldDefer?: boolean;
  /** Passive maker limit price when routed to LIMIT_MAKER */
  limitPrice: number | null;
  /** Number of TWAP slices when routed to TWAP */
  twapSlices: number;
  /** Effective expected execution slippage in bps (negative = maker spread capture) */
  expectedSlippageBps: number;
  /** Estimated bps saved vs naive taker market execution */
  estimatedMakerSavingBps: number;
  reason: string;
}

export function selectSmartOrderRoute(input: SorRoutingInput): SorRoutingDecision {
  const px = Math.max(0, Number.isFinite(input.lastPrice) ? input.lastPrice : 0);
  const notional = Math.max(0, Number.isFinite(input.notionalRmb) ? input.notionalRmb : 0);
  const adv =
    typeof input.avgDailyTurnoverRmb === 'number' &&
    Number.isFinite(input.avgDailyTurnoverRmb) &&
    input.avgDailyTurnoverRmb > 0
      ? input.avgDailyTurnoverRmb
      : null;
  const spreadBps =
    typeof input.spreadBps === 'number' && Number.isFinite(input.spreadBps) && input.spreadBps > 0
      ? input.spreadBps
      : 4.0;
  const isBuy = input.side === 'BUY' || input.side === 'LONG';

  // 1. Risk & Black-Swan Protection -> immediate MARKET execution
  if (input.urgency === 'STOP_LOSS' || input.urgency === 'BLACK_SWAN') {
    return {
      orderType: 'MARKET',
      executionAlgo: 'MARKET',
      shouldDefer: false,
      limitPrice: null,
      twapSlices: 1,
      expectedSlippageBps: Number((Math.max(2, spreadBps * 0.55)).toFixed(2)),
      estimatedMakerSavingBps: 0,
      reason: '风控止损/黑天鹅紧急平仓，优先保命走市价立即成交',
    };
  }

  // 1B. VPIN Adverse Selection Defense -> never catch a falling knife with passive LIMIT_MAKER
  const vpin =
    typeof input.vpin === 'number' && Number.isFinite(input.vpin)
      ? Math.max(0, Math.min(1, input.vpin))
      : null;
  const isAgainstSweep =
    (isBuy && input.toxicFlowSide === 'SELL_SWEEP') ||
    (!isBuy && input.toxicFlowSide === 'BUY_SWEEP');

  if (vpin !== null && ((vpin >= 0.72 && isAgainstSweep) || vpin >= 0.85)) {
    const savedKnifeBps = Number(Math.min(35, Math.max(8, spreadBps * 1.2 + vpin * 18)).toFixed(2));
    return {
      orderType: 'LIMIT',
      executionAlgo: 'TOXIC_FLOW_DEFER',
      shouldDefer: true,
      limitPrice: null,
      twapSlices: 0,
      expectedSlippageBps: 0,
      estimatedMakerSavingBps: savedKnifeBps,
      reason: `VPIN 订单流毒性极高(${(vpin * 100).toFixed(0)}%${isAgainstSweep ? ' · 逆向扫盘' : ''})，禁止被动挂单接飞刀，触发延迟入场保护`,
    };
  }

  // 2. Large order or high POV (>= 0.8% ADV or >= ¥250,000) -> TWAP slicing
  const povRatio = adv ? notional / adv : 0;
  if (notional >= 250_000 || povRatio >= 0.008) {
    const slices = notional >= 600_000 || povRatio >= 0.02 ? 5 : 3;
    const savedBps = Number(Math.min(12, Math.max(2.5, spreadBps * 0.45 + povRatio * 180)).toFixed(2));
    return {
      orderType: 'TWAP',
      executionAlgo: 'TWAP',
      limitPrice: null,
      twapSlices: slices,
      expectedSlippageBps: Number(Math.max(1.0, spreadBps * 0.35).toFixed(2)),
      estimatedMakerSavingBps: savedBps,
      reason: `大额委托(¥${Math.round(notional).toLocaleString('zh-CN')})自动拆分为 ${slices} 片 TWAP 降低冲击成本`,
    };
  }

  // 3. Normal entry / rebalance with non-trivial spread (>= 3 bps) -> Passive LIMIT_MAKER
  if (spreadBps >= 3.0 && px > 0) {
    const halfSpreadRatio = Math.min(0.0025, (spreadBps * 0.45) / 10000);
    const passiveLimit = isBuy
      ? input.bid1Price && input.bid1Price > 0
        ? input.bid1Price
        : Number((px * (1 - halfSpreadRatio)).toPrecision(6))
      : input.ask1Price && input.ask1Price > 0
        ? input.ask1Price
        : Number((px * (1 + halfSpreadRatio)).toPrecision(6));
    const savedBps = Number(Math.min(15, spreadBps * 0.5).toFixed(2));
    return {
      orderType: 'LIMIT',
      executionAlgo: 'LIMIT_MAKER',
      limitPrice: passiveLimit,
      twapSlices: 1,
      expectedSlippageBps: Number((-savedBps * 0.4).toFixed(2)),
      estimatedMakerSavingBps: savedBps,
      reason: `盘口价差 ${spreadBps.toFixed(1)}bps，采用被动 LIMIT Maker 贴盘口挂单节省约 ${savedBps.toFixed(1)}bps 滑点`,
    };
  }

  // 4. Tight spread small order -> direct MARKET
  return {
    orderType: 'MARKET',
    executionAlgo: 'MARKET',
    limitPrice: null,
    twapSlices: 1,
    expectedSlippageBps: Number((Math.max(1.0, spreadBps * 0.5)).toFixed(2)),
    estimatedMakerSavingBps: 0,
    reason: `盘口极窄(${spreadBps.toFixed(1)}bps)小额单，市价直撮确保成交率`,
  };
}

/**
 * Computes Implementation Shortfall (IS) in basis points.
 * Positive IS = adverse slippage (paid more / sold lower than arrivalPrice).
 * Negative IS = price improvement (Maker spread capture).
 */
export function computeImplementationShortfallBps(params: {
  side: 'BUY' | 'SELL' | 'LONG' | 'SHORT';
  arrivalPrice: number;
  execPrice: number;
}): number {
  const { side, arrivalPrice, execPrice } = params;
  if (!Number.isFinite(arrivalPrice) || !Number.isFinite(execPrice) || arrivalPrice <= 0) {
    return 0;
  }
  const sign = side === 'BUY' || side === 'LONG' ? 1 : -1;
  return Number((sign * ((execPrice - arrivalPrice) / arrivalPrice) * 10000).toFixed(2));
}

export interface SorExecutionStatsSummary {
  totalTaggedFills: number;
  makerCount: number;
  twapCount: number;
  marketCount: number;
  toxicDeferredCount: number;
  avgShortfallBps: number | null;
  totalMakerSavedRmb: number;
}

export function summarizeSorExecutionStats(
  fills: Array<{
    executionAlgo?: SorExecutionAlgo;
    implementationShortfallBps?: number;
    makerSavedRmb?: number;
  }>
): SorExecutionStatsSummary {
  let makerCount = 0;
  let twapCount = 0;
  let marketCount = 0;
  let toxicDeferredCount = 0;
  let isSum = 0;
  let isCnt = 0;
  let totalMakerSavedRmb = 0;

  for (const f of fills) {
    if (f.executionAlgo === 'LIMIT_MAKER') makerCount++;
    else if (f.executionAlgo === 'TWAP') twapCount++;
    else if (f.executionAlgo === 'MARKET') marketCount++;
    else if (f.executionAlgo === 'TOXIC_FLOW_DEFER') toxicDeferredCount++;

    if (typeof f.implementationShortfallBps === 'number' && Number.isFinite(f.implementationShortfallBps)) {
      isSum += f.implementationShortfallBps;
      isCnt++;
    }
    if (typeof f.makerSavedRmb === 'number' && Number.isFinite(f.makerSavedRmb)) {
      totalMakerSavedRmb += f.makerSavedRmb;
    }
  }

  return {
    totalTaggedFills: makerCount + twapCount + marketCount + toxicDeferredCount,
    makerCount,
    twapCount,
    marketCount,
    toxicDeferredCount,
    avgShortfallBps: isCnt > 0 ? Number((isSum / isCnt).toFixed(2)) : null,
    totalMakerSavedRmb: Number(totalMakerSavedRmb.toFixed(0)),
  };
}
