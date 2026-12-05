export type InstitutionCategory =
  | '汇金系'
  | '证金系'
  | '外管局'
  | '社保基金'
  | '养老基金'
  | '国新诚通';

export type HoldingChangeType = '新进' | '增持' | '减持' | '不变';

export interface EtfDefinition {
  code: string;
  market: 'sh' | 'sz';
  tsCode: string;
  name: string;
  indexName: string;
  tier: '核心主力' | '中盘托底' | '小盘流动性' | '成长/央企';
}

export interface BenchmarkIndexItem {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
}

export interface ResonanceScore {
  totalScore: number; // 0 - 100
  level: '静默潜伏' | '温和关注' | '积极托底' | '强力护盘';
  volumeFactor: number; // 0 - 50
  divergenceFactor: number; // 0 - 25
  synergyFactor: number; // 0 - 25
  summary: string;
}

export interface EtfRealtimeItem extends EtfDefinition {
  price: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  changePct: number;
  volumeShares: number;
  turnoverYuan: number;
  avg20dTurnoverYuan: number;
  volumeRatio: number;
  signalLevel: 'NORMAL' | 'WATCH' | 'ALERT';
  signalReason: string;
  sparkline: number[];
  updatedAt: string;
}

export interface EtfDailyBar {
  date: string;
  open: number;
  close: number;
  high: number;
  low: number;
  turnoverYi: number;
  volumeShares?: number;
  changePct: number;
}

export interface AggregateDailyBar {
  date: string;
  totalTurnoverYi: number;
  totalVolumeYiShares: number;
  core300Yi: number;
  mid500Yi: number;
  small1000Yi: number;
  growthYi: number;
  hs300Close: number;
  hs300ChangePct: number;
  hs300CumPct: number;
}

export interface HoldingRecord {
  tsCode: string;
  symbol: string;
  name: string;
  industry: string;
  reportPeriod: string;
  annDate: string;
  holderName: string;
  institution: InstitutionCategory;
  holdAmount: number;
  holdFloatRatio: number;
  marketValueYi: number;
  changeAmount: number;
  changeType: HoldingChangeType;
}

export interface IndustryFlowItem {
  industry: string;
  addMvYi: number;
  reduceMvYi: number;
  netMvYi: number;
  stockCount: number;
}

export interface MarketIndexQuote {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
  turnoverYi: number;
  color: string;
}

export interface MultiIndexSeries {
  symbol: string;
  name: string;
  color: string;
  intraday: { time: string; pct: number }[];
  daily20d: { date: string; pct: number }[];
}

export type GlobalAssetCategory =
  | 'futures'
  | 'us'
  | 'asia'
  | 'crypto'
  | 'metal'
  | 'commodity'
  | 'fx';

export interface GlobalWindvaneItem {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
  invertColor?: boolean;
  category?: GlobalAssetCategory;
}

export interface MarketBreadth {
  totalTurnoverYi: number;
  upCount: number;
  downCount: number;
  flatCount: number;
  breadthLabel: string;
  allStocksUp?: number;
  allStocksDown?: number;
  allStocksFlat?: number;
  averageRisePct?: number;
  limitUpCount?: number;
  limitDownCount?: number;
  yesterdayTurnoverYi?: number;
  turnoverDeltaYi?: number;
  turnoverDeltaPct?: number;
  volumeDeltaPct?: number;
}

export interface SectorCapitalFlowItem {
  code: string;
  name: string;
  changePct: number;
  mainNetInflowYi: number;
  inAmountYi: number;
  outAmountYi: number;
  mainNetRatio: number;
  leadStock: string;
}

export interface SectorRotationDayCell {
  date: string;
  netYi: number;
  changePct: number;
}

export interface SectorRotationRow {
  code: string;
  name: string;
  net5dYi: number;
  streakInflowDays: number;
  days: SectorRotationDayCell[];
}

export interface SectorRotation5dPayload {
  dates: string[];
  rows: SectorRotationRow[];
}

export interface LimitUpStockItem {
  code: string;
  tsCode: string;
  name: string;
  streak: number;
  industry: string;
  changePct: number;
  sealYi: number;
  firstTime: string;
  zbCount: number;
  stats: string;
}

export interface MarketSentimentPool {
  date: string;
  isPrevTradingDay: boolean;
  limitUpCount: number;
  limitDownCount: number;
  zbCount: number;
  sealRatePct: number;
  maxStreak: number;
  ladder: LimitUpStockItem[];
}

export interface FourTierCapitalFlow {
  date: string;
  isLiveToday: boolean;
  mainYi: number;
  superLargeYi: number;
  largeYi: number;
  mediumYi: number;
  smallYi: number;
}

export interface MarginFlowSummary {
  date: string;
  balanceWanYi: number;
  netBuyYi: number;
}

export interface MarketFlowPayload {
  updatedAt: string;
  indices: MarketIndexQuote[];
  breadth: MarketBreadth;
  indexSeries: MultiIndexSeries[];
  sectors: SectorCapitalFlowItem[];
  totalSectorMainNetYi: number;
  globalWindvanes?: GlobalWindvaneItem[];
  sectorRotation5d?: SectorRotation5dPayload;
  sentimentPool?: MarketSentimentPool;
  fourTierFlow?: FourTierCapitalFlow;
  marginFlow?: MarginFlowSummary;
}

export interface HoldingsSummary {
  reportPeriod: string;
  updatedAt: string;
  isDemo: boolean;
  totalMarketValueYi: number;
  totalStockCount: number;
  newCount: number;
  increasedCount: number;
  reducedCount: number;
  unchangedCount: number;
  byInstitution: {
    institution: InstitutionCategory;
    stockCount: number;
    marketValueYi: number;
  }[];
  byIndustry: {
    industry: string;
    stockCount: number;
    marketValueYi: number;
  }[];
  industryFlow: IndustryFlowItem[];
  records: HoldingRecord[];
}
