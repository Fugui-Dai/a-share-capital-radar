export type PaperRiskProfile = 'conservative' | 'balanced' | 'aggressive';
export type PaperAssetType = 'etf' | 'stock';
export type PaperDecisionTag = 'MACRO' | 'SCAN' | 'ORDER' | 'RISK' | 'HOLD';
export type PaperDecisionTone = 'rose' | 'emerald' | 'amber' | 'indigo' | 'slate';
export type StrategySleeveId =
  | 'trend_cta'
  | 'mean_reversion'
  | 'breakout_momentum'
  | 'stealth_event'
  | 'manual';
export type OmsOrderType = 'MARKET' | 'LIMIT' | 'BRACKET' | 'TRAILING_STOP' | 'TWAP';
export type OmsOrderStatus = 'WORKING' | 'FILLED' | 'CANCELLED' | 'REJECTED';
export type OmsOrderSide =
  | 'BUY'
  | 'SELL'
  | 'BUY_LONG'
  | 'SELL_LONG'
  | 'SHORT_OPEN'
  | 'COVER_SHORT';

export interface StrategySleeveConfig {
  id: StrategySleeveId;
  label: string;
  desc: string;
  enabled: boolean;
  weightPct: number;
}

export interface PortfolioRiskControls {
  maxDrawdownKillPct: number;
  volTargetPct: number;
  maxSingleWeightPct: number;
  dailyLossLimitPct?: number;
  maxSingleOrderNotionalRmb?: number;
  killSwitchActive: boolean;
  killSwitchReason: string | null;
}

export interface OmsOrder {
  id: string;
  clientOrderId?: string;
  createdAt: string;
  updatedAt: string;
  market: string;
  actor: 'AI' | 'MANUAL';
  strategyId: StrategySleeveId;
  symbol: string;
  name: string;
  side: OmsOrderSide;
  orderType: OmsOrderType;
  qty?: number;
  budgetYuan?: number;
  marginBudgetRmb?: number;
  closeFraction?: number;
  leverage?: number;
  limitPrice?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  trailingCallbackPct?: number;
  twapTotalSlices?: number;
  twapFilledSlices?: number;
  status: OmsOrderStatus;
  filledPrice?: number;
  filledAt?: string;
  note?: string;
}

export function createDefaultStrategySleeves(): Record<StrategySleeveId, StrategySleeveConfig> {
  return {
    trend_cta: {
      id: 'trend_cta',
      label: '趋势跟踪 CTA',
      desc: '均线多空排列、主浪顺势推进与移动回撤止盈',
      enabled: true,
      weightPct: 35,
    },
    breakout_momentum: {
      id: 'breakout_momentum',
      label: '动量突破',
      desc: '高量比放量突破、热点异动脉冲与 SS 级集中狙击',
      enabled: true,
      weightPct: 30,
    },
    mean_reversion: {
      id: 'mean_reversion',
      label: '均值回归做 T',
      desc: 'RSI 偏离修复、MA20 回踩低吸与日内正 T 降本',
      enabled: true,
      weightPct: 20,
    },
    stealth_event: {
      id: 'stealth_event',
      label: '暗盘潜伏 & 宏观事件',
      desc: '窄幅压缩暗买吸筹、快讯催化与极端情绪反转',
      enabled: true,
      weightPct: 15,
    },
    manual: {
      id: 'manual',
      label: '自主委托席位',
      desc: '交易员手工市价、限价与 Bracket 止盈止损指令',
      enabled: true,
      weightPct: 100,
    },
  };
}

export function createDefaultRiskControls(maxSingleWeightPct = 35): PortfolioRiskControls {
  return {
    maxDrawdownKillPct: 14,
    volTargetPct: 18,
    maxSingleWeightPct,
    dailyLossLimitPct: 8,
    maxSingleOrderNotionalRmb: 1_500_000,
    killSwitchActive: false,
    killSwitchReason: null,
  };
}

export type PostMortemVerdict =
  | 'TARGET_HIT'
  | 'TRAILING_WIN'
  | 'PROTECTED_STOP'
  | 'THESIS_FAILED'
  | 'LIQUIDATED';

export interface AccountabilityPostMortem {
  id: string;
  time: string;
  market: string;
  symbol: string;
  name: string;
  sideLabel: string;
  leverage: number;
  pnlRmb: number;
  roePct: number;
  verdict: PostMortemVerdict;
  thesis: string;
  reflection: string;
}

export interface TradeFactorSnapshot {
  trendScore?: number;
  momentumScore?: number;
  flowOrVolScore?: number;
  macroOrNewsScore?: number;
  rsi14?: number | null;
  atr14Pct?: number | null;
  ret5dPct?: number | null;
  regimeLabel?: string;
  scoreTotal: number;
}

export interface PaperPosition {
  tsCode: string;
  code: string;
  name: string;
  assetType: PaperAssetType;
  sector: string;
  shares: number;
  todayBoughtShares: number;
  lastBuyDate: string;
  avgCost: number;
  lastPrice: number;
  changePct: number;
  peakPrice: number;
  stopLossPct: number;
  trailingDropPct: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  trailingCallbackPct?: number;
  mfePct?: number;
  maePct?: number;
  owner?: 'AI' | 'MANUAL';
  strategyId?: StrategySleeveId;
  entryReason: string;
  entrySnapshot?: TradeFactorSnapshot;
  openedAt: string;
}

export interface PaperTradeFill {
  id: string;
  time: string;
  date: string;
  actor: 'AI' | 'MANUAL';
  strategyId?: StrategySleeveId;
  orderType?: OmsOrderType;
  slippageBps?: number;
  holdMinutes?: number | null;
  mfePct?: number | null;
  maePct?: number | null;
  side: 'BUY' | 'SELL';
  tsCode: string;
  name: string;
  assetType: PaperAssetType;
  shares: number;
  price: number;
  amount: number;
  fee: number;
  stampDuty: number;
  realizedPnl: number | null;
  initialRiskRmb?: number;
  rMultiple?: number | null;
  reason: string;
  entrySnapshot?: TradeFactorSnapshot;
}

export interface PaperDecisionLog {
  id: string;
  time: string;
  tag: PaperDecisionTag;
  title: string;
  detail: string;
  tone: PaperDecisionTone;
}

export interface PaperEquityPoint {
  date: string;
  time: string;
  totalAssets: number;
  cash: number;
  marketValue: number;
  returnPct: number;
}

export interface PaperAccountState {
  version: number;
  initialCapital: number;
  cash: number;
  peakAssets?: number;
  autoPilotEnabled: boolean;
  riskProfile: PaperRiskProfile;
  lastAutopilotAt: string | null;
  positions: PaperPosition[];
  pendingOrders?: OmsOrder[];
  orderHistory?: OmsOrder[];
  trades: PaperTradeFill[];
  decisionLogs: PaperDecisionLog[];
  equityCurve: PaperEquityPoint[];
  strategySleeves?: Record<StrategySleeveId, StrategySleeveConfig>;
  riskControls?: PortfolioRiskControls;
  accountabilityScore?: number;
  consecutiveLosses?: number;
  consecutiveWins?: number;
  kellyMultiplier?: number;
  postMortems?: AccountabilityPostMortem[];
  archivedRealizedPnl?: number;
  archivedWinTrades?: number;
  archivedClosedTrades?: number;
  updatedAt: string;
}

export interface PaperAccountSummary extends PaperAccountState {
  todayDate: string;
  marketValue: number;
  totalAssets: number;
  totalPnl: number;
  totalReturnPct: number;
  unrealizedPnl: number;
  realizedPnlTotal: number;
  positionRatioPct: number;
  winTrades: number;
  closedTrades: number;
  winRatePct: number | null;
}

export function getSellableShares(pos: PaperPosition, today: string): number {
  if (pos.lastBuyDate === today) {
    return Math.max(0, pos.shares - pos.todayBoughtShares);
  }
  return pos.shares;
}

/**
 * Returns true if a position is owned/managed manually by the human trader
 * (protected from AI autopilot exits, trims, swaps, and deleveraging).
 */
export function isManualOwnedPosition(pos: {
  owner?: 'AI' | 'MANUAL';
  strategyId?: StrategySleeveId;
}): boolean {
  return pos.owner === 'MANUAL' || (!pos.owner && pos.strategyId === 'manual');
}
