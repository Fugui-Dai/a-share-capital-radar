import type { GlobalMarketId, InstrumentCurrency } from './global-markets';
import type { InstitutionalAlphaReport } from './quant-alpha-engine';
import type {
  AccountabilityPostMortem,
  IntradayEquityPoint,
  OmsOrder,
  OmsOrderType,
  PaperDecisionLog,
  PaperEquityPoint,
  PortfolioRiskControls,
  StrategySleeveConfig,
  StrategySleeveId,
  TradeFactorSnapshot,
} from './paper-types';

export type GlobalPositionSide = 'LONG' | 'SHORT';
export type GlobalTradeSide =
  | 'BUY_LONG'
  | 'SELL_LONG'
  | 'SHORT_OPEN'
  | 'COVER_SHORT'
  | 'LIQUIDATE';

export interface GlobalFxRates {
  USD_CNY: number;
  HKD_CNY: number;
  JPY_CNY: number;
  KRW_CNY: number;
  TWD_CNY: number;
  USDT_CNY: number;
  usdcnhChgPct: number | null;
  usdhkd: number | null;
  usdhkdChgPct: number | null;
  usdjpy: number | null;
  usdjpyChgPct: number | null;
  usdkrw: number | null;
  usdkrwChgPct: number | null;
  usdtwd: number | null;
  usdtwdChgPct: number | null;
  fxLive?: boolean;
  updatedAt: string;
}

export interface GlobalMarketAssetFactor {
  symbol: string;
  name: string;
  market: GlobalMarketId;
  category: string;
  currency: InstrumentCurrency;
  price: number;
  prevClose: number;
  changePct: number;
  fxToCny: number;
  volume24hUsd: number | null;
  fundingRatePct: number | null;
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
  ret5dPct: number | null;
  ret20dPct: number | null;
  atr14Pct: number | null;
  rsi14: number | null;
  trendRegime: 'STRONG_UP' | 'UP' | 'CHOP' | 'DOWN' | 'STRONG_DOWN';
  longScore: number;
  shortScore: number;
  recommendedAction: 'LONG' | 'SHORT' | 'FLAT';
  recommendedLeverage: number;
  /** Real exchange / broker maximum leverage for this specific instrument (e.g. 100x BTC-USDT, 50x DOGE-USDT, 20x ES=F) */
  exchangeMaxLeverage?: number;
  /** Live L2 order book imbalance (-1..+1) when available */
  orderbookImbalance?: number | null;
  /** Live top-of-book bid/ask spread in bps */
  spreadBps?: number | null;
  /** Perpetual vs Spot index basis % */
  basisPct?: number | null;
  /** Exchange Open Interest in USD (crypto swaps) */
  oiUsd?: number | null;
  /** Rolling Open Interest delta % */
  oiDeltaPct?: number | null;
  /** Time-decayed bilingual news sentiment score [-10, +10] */
  newsSentimentScore?: number | null;
  /** Walk-forward Ridge model predicted forward return (bps) */
  mlPredictedReturnBps?: number | null;
  /** Meta-Labeler calibrated win probability [0, 1] */
  mlWinProbability?: number | null;
  signalNote: string;
  klineBars: number;
  recentCloses?: number[];
  dataHealthy: boolean;
  isDynamicHot?: boolean;
  decimals: number;
  factorBreakdown?: TradeFactorSnapshot;
  alphaReport?: InstitutionalAlphaReport;
}

export interface GlobalMarketDriverSummary {
  market: GlobalMarketId;
  sessionOpen: boolean;
  sessionLabel: string;
  indexName: string;
  indexPrice: number | null;
  indexChangePct: number | null;
  macroLine: string;
  macroBias: 'RISK_ON' | 'NEUTRAL' | 'RISK_OFF';
  vixPrice: number | null;
  us10yYield: number | null;
  avgFundingRatePct: number | null;
  fxPairLabel: string | null;
  fxPrice: number | null;
  fxChangePct: number | null;
  healthyCount: number;
  totalCount: number;
  rawScreenedCount?: number;
  anchorCount?: number;
  dynamicCount?: number;
  dynamicAddedCount?: number;
  dynamicTurnoverPct?: number;
}

export interface GlobalMarketFeedBundle {
  generatedAt: string;
  fx: GlobalFxRates;
  drivers: Record<GlobalMarketId, GlobalMarketDriverSummary>;
  assets: Record<GlobalMarketId, GlobalMarketAssetFactor[]>;
}

export interface GlobalPaperPosition {
  symbol: string;
  name: string;
  market: GlobalMarketId;
  category: string;
  currency: InstrumentCurrency;
  side: GlobalPositionSide;
  leverage: number;
  qty: number;
  avgEntryPrice: number;
  lastPrice: number;
  fxToCny: number;
  changePct: number;
  marginUsedRmb: number;
  entryFeeRmb?: number;
  notionalRmb: number;
  unrealizedPnlRmb: number;
  unrealizedPctOnMargin: number;
  liquidationPrice: number;
  maintenanceMarginRate: number;
  peakPrice: number;
  troughPrice: number;
  stopLossPct: number;
  trailingDropPct: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  trailingCallbackPct?: number;
  mfePct?: number;
  maePct?: number;
  owner?: 'AI' | 'MANUAL';
  strategyId?: StrategySleeveId;
  pairGroupId?: string;
  pairPartnerSymbol?: string;
  entryReason: string;
  entrySnapshot?: TradeFactorSnapshot;
  openedAt: string;
}

export interface GlobalPaperTradeFill {
  id: string;
  time: string;
  date: string;
  market: GlobalMarketId;
  actor?: 'AI' | 'MANUAL';
  strategyId?: StrategySleeveId;
  orderType?: OmsOrderType;
  slippageBps?: number;
  holdMinutes?: number | null;
  mfePct?: number | null;
  maePct?: number | null;
  side: GlobalTradeSide;
  positionSide: GlobalPositionSide;
  symbol: string;
  name: string;
  currency: InstrumentCurrency;
  qty: number;
  price: number;
  leverage: number;
  marginDeltaRmb: number;
  notionalRmb: number;
  feeRmb: number;
  realizedPnlRmb: number | null;
  initialRiskRmb?: number;
  rMultiple?: number | null;
  arrivalPrice?: number;
  implementationShortfallBps?: number;
  executionAlgo?: 'MARKET' | 'LIMIT_MAKER' | 'TWAP' | 'TOXIC_FLOW_DEFER';
  makerSavedRmb?: number;
  reason: string;
  entrySnapshot?: TradeFactorSnapshot;
}

export interface GlobalSubAccountState {
  market: GlobalMarketId;
  initialCapitalRmb: number;
  cashRmb: number;
  autoPilotEnabled: boolean;
  peakEquityRmb: number;
  circuitLockedReason: string | null;
  lastAutopilotAt: string | null;
  positions: GlobalPaperPosition[];
  pendingOrders?: OmsOrder[];
  orderHistory?: OmsOrder[];
  trades: GlobalPaperTradeFill[];
  decisionLogs: PaperDecisionLog[];
  equityCurve: PaperEquityPoint[];
  intradayEquityTrail?: IntradayEquityPoint[];
  strategySleeves?: Record<StrategySleeveId, StrategySleeveConfig>;
  riskControls?: PortfolioRiskControls;
  accountabilityScore?: number;
  consecutiveLosses?: number;
  consecutiveWins?: number;
  kellyMultiplier?: number;
  postMortems?: AccountabilityPostMortem[];
  lastCarrySettledAt?: string | null;
  cumulativeCarryRmb?: number;
  archivedRealizedPnlRmb?: number;
  archivedWinTrades?: number;
  archivedClosedTrades?: number;
  updatedAt: string;
}

export interface GlobalSubAccountSummary extends GlobalSubAccountState {
  todayDate: string;
  marginLockedRmb: number;
  grossNotionalRmb: number;
  longNotionalRmb: number;
  shortNotionalRmb: number;
  unrealizedPnlRmb: number;
  realizedPnlTotalRmb: number;
  totalEquityRmb: number;
  totalPnlRmb: number;
  totalReturnPct: number;
  grossLeverage: number;
  marginUtilizationPct: number;
  winTrades: number;
  closedTrades: number;
  winRatePct: number | null;
  cumulativeCarryRmb: number;
}

export interface GlobalPaperStoreState {
  version: number;
  accounts: Record<GlobalMarketId, GlobalSubAccountState>;
  updatedAt: string;
}

export type GlobalPaperStoreSummary = Record<GlobalMarketId, GlobalSubAccountSummary>;

export function getFxToCny(currency: InstrumentCurrency, fx: GlobalFxRates): number {
  switch (currency) {
    case 'HKD':
      return fx.HKD_CNY;
    case 'JPY':
      return fx.JPY_CNY;
    case 'KRW':
      return fx.KRW_CNY;
    case 'TWD':
      return fx.TWD_CNY;
    case 'USDT':
      return fx.USDT_CNY;
    default:
      return fx.USD_CNY;
  }
}

/**
 * Computes the underlying spot move % aligned with the quant engine's profit-taking /
 * trailing activation rules so the Battle Price Bar target matches backend execution.
 */
export function getGlobalTargetSpotMovePct(leverage: number, stopLossPct: number): number {
  const lev = Math.max(1, leverage);
  const stop = Math.max(0.5, stopLossPct);
  if (lev <= 1.05) {
    return Number(Math.max(5.5, stop * 1.1).toFixed(2));
  }
  const swingTrimRoeSpot = Math.min(10, 18 / lev);
  const trailingTriggerSpot = stop * 0.9;
  return Number(Math.max(0.5, swingTrimRoeSpot, trailingTriggerSpot).toFixed(2));
}
