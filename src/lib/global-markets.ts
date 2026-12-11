import { roundPriceExact } from './financial-math';

export type AllMarketTabId = 'A' | 'HK' | 'US' | 'JP' | 'KR' | 'TW' | 'FUT' | 'CRYPTO';
export type GlobalMarketId = Exclude<AllMarketTabId, 'A'>;

export const ALL_MARKET_TABS: AllMarketTabId[] = [
  'A',
  'HK',
  'US',
  'JP',
  'KR',
  'TW',
  'FUT',
  'CRYPTO',
];

export const GLOBAL_MARKET_IDS: GlobalMarketId[] = [
  'HK',
  'US',
  'JP',
  'KR',
  'TW',
  'FUT',
  'CRYPTO',
];

export type InstrumentCurrency = 'USD' | 'HKD' | 'JPY' | 'KRW' | 'TWD' | 'USDT';

export interface GlobalInstrumentSpec {
  symbol: string;
  name: string;
  market: GlobalMarketId;
  category: string;
  currency: InstrumentCurrency;
  source: 'yahoo' | 'sina_fut' | 'okx_swap';
  sourceSymbol: string;
  sinaQuoteKey?: string;
  twseExCh?: string;
  decimals: number;
  tickSize?: number;
  lotSize?: number;
  maintenanceMarginRate: number;
  maxLeverage?: number;
  defaultStopPct: number;
  defaultTrailingPct: number;
}

export interface GlobalMarketMeta {
  id: GlobalMarketId;
  label: string;
  shortLabel: string;
  badgeText: string;
  benchmarkLabel: string;
  currencyLabel: string;
  maxLeverage: number;
  allowShort: boolean;
  settlementNote: string;
  feeRate: number;
}

export const GLOBAL_MARKET_META: Record<GlobalMarketId, GlobalMarketMeta> = {
  HK: {
    id: 'HK',
    label: '港股全市场旗舰',
    shortLabel: '港股',
    badgeText: 'HK',
    benchmarkLabel: '腾讯/阿里/美团/小米/中芯 + 恒指/恒科ETF',
    currencyLabel: 'HKD 计价 · 折算 CNY',
    maxLeverage: 5,
    allowShort: true,
    settlementNote: 'T+0 无限多空 · 港股通科技/红利/ETF全覆盖 · 最高 5x 融资杠杆',
    feeRate: 0.0008,
  },
  US: {
    id: 'US',
    label: '美股全市场龙头',
    shortLabel: '美股',
    badgeText: 'US',
    benchmarkLabel: '美股七姐妹 / 3x半导体 / 宽基ETF / VIX',
    currencyLabel: 'USD 计价 · 折算 CNY',
    maxLeverage: 5,
    allowShort: true,
    settlementNote: 'T+0 无限多空 · 个股/ETF全覆盖 · 最高 5x 机构融资杠杆',
    feeRate: 0.0005,
  },
  JP: {
    id: 'JP',
    label: '日股旗舰全池',
    shortLabel: '日股',
    badgeText: 'JP',
    benchmarkLabel: '丰田/东京电子/索尼/软银 + 日经东证ETF',
    currencyLabel: 'JPY & USD · 折算 CNY',
    maxLeverage: 5,
    allowShort: true,
    settlementNote: 'T+0 无限多空 · 日本龙头+ETF · 最高 5x 融资杠杆',
    feeRate: 0.0006,
  },
  KR: {
    id: 'KR',
    label: '韩股旗舰全池',
    shortLabel: '韩股',
    badgeText: 'KR',
    benchmarkLabel: '三星/SK海力士/现代 + KOSPI/半导体ETF',
    currencyLabel: 'KRW & USD · 折算 CNY',
    maxLeverage: 5,
    allowShort: true,
    settlementNote: 'T+0 无限多空 · 韩国核心财阀+ETF · 最高 5x 杠杆',
    feeRate: 0.0006,
  },
  TW: {
    id: 'TW',
    label: '台股旗舰全池',
    shortLabel: '台股',
    badgeText: 'TW',
    benchmarkLabel: '台积电/鸿海/联发科 + 台湾50/高息ETF',
    currencyLabel: 'TWD & USD · 折算 CNY',
    maxLeverage: 5,
    allowShort: true,
    settlementNote: 'T+0 无限多空 · 台积电链+ETF · 最高 5x 杠杆',
    feeRate: 0.0006,
  },
  FUT: {
    id: 'FUT',
    label: '全球期货全品种',
    shortLabel: '期货',
    badgeText: 'FUT',
    benchmarkLabel: 'A50 / 纳指标普道指罗素 / 金银铜油气',
    currencyLabel: 'USD 保证金 · 折算 CNY',
    maxLeverage: 20,
    allowShort: true,
    settlementNote: 'T+0 保证金多空 · 覆盖CME/NYMEX/COMEX全品种 · 按交易所保证金率最高 20x',
    feeRate: 0.0003,
  },
  CRYPTO: {
    id: 'CRYPTO',
    label: '虚拟币全币种永续',
    shortLabel: '虚拟币',
    badgeText: '24/7',
    benchmarkLabel: 'BTC/ETH/SOL 等旗舰锚定 + 全OKX USDT永续动态扫雷池',
    currencyLabel: 'USDT 保证金 · 折算 CNY',
    maxLeverage: 100,
    allowShort: true,
    settlementNote: '24×7 多空永续 · 实时同步 OKX 各合约交易所杠杆上限（最高 100x）· 紧凑止损防强平',
    feeRate: 0.0005,
  },
};

export const GLOBAL_INSTRUMENTS: GlobalInstrumentSpec[] = [
  // HK Core ETFs & Flagship Leaders
  { symbol: '2800.HK', name: '盈富基金 (恒指ETF)', market: 'HK', category: '港股宽基ETF', currency: 'HKD', source: 'yahoo', sourceSymbol: '2800.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.5 },
  { symbol: '3033.HK', name: '南方恒生科技 ETF', market: 'HK', category: '恒生科技ETF', currency: 'HKD', source: 'yahoo', sourceSymbol: '3033.HK', decimals: 3, maintenanceMarginRate: 0.22, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '0700.HK', name: '腾讯控股', market: 'HK', category: '港股核心互联网', currency: 'HKD', source: 'yahoo', sourceSymbol: '0700.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '9988.HK', name: '阿里巴巴-W', market: 'HK', category: '电商云计算AI', currency: 'HKD', source: 'yahoo', sourceSymbol: '9988.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: '3690.HK', name: '美团-W', market: 'HK', category: '本地生活消费', currency: 'HKD', source: 'yahoo', sourceSymbol: '3690.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: '1810.HK', name: '小米集团-W', market: 'HK', category: '消费电子与智能电车', currency: 'HKD', source: 'yahoo', sourceSymbol: '1810.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 6.5, defaultTrailingPct: 4.5 },
  { symbol: '0981.HK', name: '中芯国际 (港股)', market: 'HK', category: '国产晶圆代工', currency: 'HKD', source: 'yahoo', sourceSymbol: '0981.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '9618.HK', name: '京东集团-SW', market: 'HK', category: '自营电商物流', currency: 'HKD', source: 'yahoo', sourceSymbol: '9618.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: '9999.HK', name: '网易-S', market: 'HK', category: '游戏研发龙头', currency: 'HKD', source: 'yahoo', sourceSymbol: '9999.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '1211.HK', name: '比亚迪股份 (H)', market: 'HK', category: '新能源整车龙头', currency: 'HKD', source: 'yahoo', sourceSymbol: '1211.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '0941.HK', name: '中国移动 (H)', market: 'HK', category: '中特估高股息', currency: 'HKD', source: 'yahoo', sourceSymbol: '0941.HK', decimals: 2, maintenanceMarginRate: 0.18, defaultStopPct: 4.2, defaultTrailingPct: 3.0 },
  { symbol: '0005.HK', name: '汇丰控股', market: 'HK', category: '港股高息金融', currency: 'HKD', source: 'yahoo', sourceSymbol: '0005.HK', decimals: 2, maintenanceMarginRate: 0.18, defaultStopPct: 4.5, defaultTrailingPct: 3.2 },
  { symbol: '0388.HK', name: '香港交易所', market: 'HK', category: '港股成交Beta', currency: 'HKD', source: 'yahoo', sourceSymbol: '0388.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '0939.HK', name: '建设银行 (H)', market: 'HK', category: '国有大行高股息', currency: 'HKD', source: 'yahoo', sourceSymbol: '0939.HK', decimals: 2, maintenanceMarginRate: 0.18, defaultStopPct: 4.2, defaultTrailingPct: 3.0 },
  { symbol: '1398.HK', name: '工商银行 (H)', market: 'HK', category: '国有大行高股息', currency: 'HKD', source: 'yahoo', sourceSymbol: '1398.HK', decimals: 2, maintenanceMarginRate: 0.18, defaultStopPct: 4.2, defaultTrailingPct: 3.0 },
  { symbol: '2318.HK', name: '中国平安 (H)', market: 'HK', category: '保险顺周期', currency: 'HKD', source: 'yahoo', sourceSymbol: '2318.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '1299.HK', name: '友邦保险', market: 'HK', category: '亚太寿险蓝筹', currency: 'HKD', source: 'yahoo', sourceSymbol: '1299.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '0883.HK', name: '中国海洋石油', market: 'HK', category: '上游油气高分红', currency: 'HKD', source: 'yahoo', sourceSymbol: '0883.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '0857.HK', name: '中国石油股份', market: 'HK', category: '能源红利权重', currency: 'HKD', source: 'yahoo', sourceSymbol: '0857.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.2, defaultTrailingPct: 3.8 },
  { symbol: '1088.HK', name: '中国神华 (H)', market: 'HK', category: '煤炭电力高息', currency: 'HKD', source: 'yahoo', sourceSymbol: '1088.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.2, defaultTrailingPct: 3.8 },
  { symbol: '2899.HK', name: '紫金矿业 (H)', market: 'HK', category: '黄金铜矿资源', currency: 'HKD', source: 'yahoo', sourceSymbol: '2899.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 6.5, defaultTrailingPct: 4.5 },
  { symbol: '2015.HK', name: '理想汽车-W', market: 'HK', category: '增程智能新势力', currency: 'HKD', source: 'yahoo', sourceSymbol: '2015.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '9868.HK', name: '小鹏汽车-W', market: 'HK', category: '智驾纯电新势力', currency: 'HKD', source: 'yahoo', sourceSymbol: '9868.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 7.8, defaultTrailingPct: 5.4 },
  { symbol: '9888.HK', name: '百度集团-SW', market: 'HK', category: '大模型与Robotaxi', currency: 'HKD', source: 'yahoo', sourceSymbol: '9888.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: '1024.HK', name: '快手-W', market: 'HK', category: '短视频与可灵AI', currency: 'HKD', source: 'yahoo', sourceSymbol: '1024.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: '9626.HK', name: '哔哩哔哩-W', market: 'HK', category: 'Z世代内容游戏', currency: 'HKD', source: 'yahoo', sourceSymbol: '9626.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: '2269.HK', name: '药明生物', market: 'HK', category: 'CXO生物医药', currency: 'HKD', source: 'yahoo', sourceSymbol: '2269.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: '6160.HK', name: '百济神州', market: 'HK', category: '全球创新药出海', currency: 'HKD', source: 'yahoo', sourceSymbol: '6160.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: '2020.HK', name: '安踏体育', market: 'HK', category: '体育运动消费', currency: 'HKD', source: 'yahoo', sourceSymbol: '2020.HK', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '9992.HK', name: '泡泡玛特', market: 'HK', category: '潮玩出海新消费', currency: 'HKD', source: 'yahoo', sourceSymbol: '9992.HK', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },

  // US Core ETFs & Macro Proxies
  {
    symbol: 'SPY',
    name: '标普500 ETF',
    market: 'US',
    category: '大盘宽基',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'SPY',
    sinaQuoteKey: 'gb_spy',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 4.5,
    defaultTrailingPct: 3.5,
  },
  {
    symbol: 'QQQ',
    name: '纳指100 ETF',
    market: 'US',
    category: '科技成长',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'QQQ',
    sinaQuoteKey: 'gb_qqq',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.2,
  },
  {
    symbol: 'DIA',
    name: '道琼斯 ETF',
    market: 'US',
    category: '蓝筹价值',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'DIA',
    sinaQuoteKey: 'gb_dia',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 4.2,
    defaultTrailingPct: 3.2,
  },
  {
    symbol: 'IWM',
    name: '罗素2000 ETF',
    market: 'US',
    category: '小盘弹性',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'IWM',
    sinaQuoteKey: 'gb_iwm',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 6.0,
    defaultTrailingPct: 4.5,
  },
  {
    symbol: 'SOXX',
    name: '费城半导体 ETF',
    market: 'US',
    category: '芯片算力',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'SOXX',
    sinaQuoteKey: 'gb_soxx',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 7.0,
    defaultTrailingPct: 5.0,
  },
  {
    symbol: 'XLK',
    name: '美股科技 ETF',
    market: 'US',
    category: '软件硬件',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'XLK',
    sinaQuoteKey: 'gb_xlk',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },
  {
    symbol: 'XLF',
    name: '美国金融 ETF',
    market: 'US',
    category: '银行金融',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'XLF',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.0,
    defaultTrailingPct: 3.8,
  },
  {
    symbol: 'XLE',
    name: '美国能源 ETF',
    market: 'US',
    category: '油气周期',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'XLE',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.8,
    defaultTrailingPct: 4.2,
  },
  {
    symbol: 'GLD',
    name: '黄金现货 ETF',
    market: 'US',
    category: '贵金属避险',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'GLD',
    sinaQuoteKey: 'gb_gld',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 4.5,
    defaultTrailingPct: 3.5,
  },
  {
    symbol: 'TLT',
    name: '20Y+美债 ETF',
    market: 'US',
    category: '长端美债',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'TLT',
    sinaQuoteKey: 'gb_tlt',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 4.5,
    defaultTrailingPct: 3.2,
  },

  // Japan Core ETFs
  {
    symbol: '1321.T',
    name: '日经225联接 ETF',
    market: 'JP',
    category: '东证旗舰',
    currency: 'JPY',
    source: 'yahoo',
    sourceSymbol: '1321.T',
    decimals: 1,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.0,
    defaultTrailingPct: 3.8,
  },
  {
    symbol: '1306.T',
    name: '东证TOPIX ETF',
    market: 'JP',
    category: '日本全市场',
    currency: 'JPY',
    source: 'yahoo',
    sourceSymbol: '1306.T',
    decimals: 1,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 4.8,
    defaultTrailingPct: 3.6,
  },
  {
    symbol: '1489.T',
    name: '日经高股息50 ETF',
    market: 'JP',
    category: '红利防御',
    currency: 'JPY',
    source: 'yahoo',
    sourceSymbol: '1489.T',
    decimals: 1,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 4.5,
    defaultTrailingPct: 3.5,
  },
  {
    symbol: 'EWJ',
    name: 'MSCI日本 ETF',
    market: 'JP',
    category: '美元计价日本',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'EWJ',
    sinaQuoteKey: 'gb_ewj',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.0,
    defaultTrailingPct: 3.8,
  },
  {
    symbol: 'DXJ',
    name: '日本汇率对冲 ETF',
    market: 'JP',
    category: '日股汇兑对冲',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'DXJ',
    sinaQuoteKey: 'gb_dxj',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.0,
    defaultTrailingPct: 3.8,
  },

  // Korea Core ETFs
  {
    symbol: '069500.KS',
    name: 'KODEX 200 ETF',
    market: 'KR',
    category: '韩股核心宽基',
    currency: 'KRW',
    source: 'yahoo',
    sourceSymbol: '069500.KS',
    decimals: 0,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },
  {
    symbol: '091160.KS',
    name: 'KODEX 半导体 ETF',
    market: 'KR',
    category: '存储芯片权重',
    currency: 'KRW',
    source: 'yahoo',
    sourceSymbol: '091160.KS',
    decimals: 0,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 7.0,
    defaultTrailingPct: 5.0,
  },
  {
    symbol: '229200.KS',
    name: 'KOSDAQ 150 ETF',
    market: 'KR',
    category: '韩国中小创',
    currency: 'KRW',
    source: 'yahoo',
    sourceSymbol: '229200.KS',
    decimals: 0,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 6.8,
    defaultTrailingPct: 4.8,
  },
  {
    symbol: 'EWY',
    name: 'MSCI韩国 ETF',
    market: 'KR',
    category: '美元计价韩国',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'EWY',
    sinaQuoteKey: 'gb_ewy',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.8,
    defaultTrailingPct: 4.2,
  },

  // Taiwan Core ETFs
  {
    symbol: '0050.TW',
    name: '元大台湾50 ETF',
    market: 'TW',
    category: '台股旗舰权重',
    currency: 'TWD',
    source: 'yahoo',
    sourceSymbol: '0050.TW',
    twseExCh: 'tse_0050.tw',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },
  {
    symbol: '006208.TW',
    name: '富邦台50 ETF',
    market: 'TW',
    category: '台积电高权重',
    currency: 'TWD',
    source: 'yahoo',
    sourceSymbol: '006208.TW',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },
  {
    symbol: '0056.TW',
    name: '元大高股息 ETF',
    market: 'TW',
    category: '高股息防御',
    currency: 'TWD',
    source: 'yahoo',
    sourceSymbol: '0056.TW',
    twseExCh: 'tse_0056.tw',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 4.5,
    defaultTrailingPct: 3.4,
  },
  {
    symbol: '00878.TW',
    name: '国泰永续高股息',
    market: 'TW',
    category: '低波红利',
    currency: 'TWD',
    source: 'yahoo',
    sourceSymbol: '00878.TW',
    twseExCh: 'tse_00878.tw',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 4.2,
    defaultTrailingPct: 3.2,
  },
  {
    symbol: 'EWT',
    name: 'MSCI台湾 ETF',
    market: 'TW',
    category: '美元计价台湾',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'EWT',
    sinaQuoteKey: 'gb_ewt',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },

  // Global Futures (Continuous CFDs / Main Contracts)
  {
    symbol: 'CHA50',
    name: '富时A50期指',
    market: 'FUT',
    category: '中国离岸股指',
    currency: 'USD',
    source: 'sina_fut',
    sourceSymbol: 'CHA50CFD',
    sinaQuoteKey: 'hf_CHA50CFD',
    decimals: 1,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 3.5,
    defaultTrailingPct: 2.5,
  },
  {
    symbol: 'NQ=F',
    name: '纳斯达克100期货',
    market: 'FUT',
    category: '美股指数期货',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'NQ=F',
    sinaQuoteKey: 'hf_NQ',
    decimals: 1,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 3.8,
    defaultTrailingPct: 2.6,
  },
  {
    symbol: 'ES=F',
    name: '标普500期货',
    market: 'FUT',
    category: '美股指数期货',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'ES=F',
    sinaQuoteKey: 'hf_ES',
    decimals: 1,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 3.2,
    defaultTrailingPct: 2.2,
  },
  {
    symbol: 'GC=F',
    name: 'COMEX黄金期货',
    market: 'FUT',
    category: '贵金属避险',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'GC=F',
    sinaQuoteKey: 'hf_GC',
    decimals: 1,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 3.5,
    defaultTrailingPct: 2.4,
  },
  {
    symbol: 'SI=F',
    name: 'COMEX白银期货',
    market: 'FUT',
    category: '工业贵金属',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'SI=F',
    sinaQuoteKey: 'hf_SI',
    decimals: 2,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 4.8,
    defaultTrailingPct: 3.2,
  },
  {
    symbol: 'CL=F',
    name: 'WTI纽约原油期货',
    market: 'FUT',
    category: '能源大宗',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'CL=F',
    sinaQuoteKey: 'hf_CL',
    decimals: 2,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 4.5,
    defaultTrailingPct: 3.2,
  },
  {
    symbol: 'HG=F',
    name: 'COMEX期铜',
    market: 'FUT',
    category: '宏观工业金属',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'HG=F',
    decimals: 3,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 4.0,
    defaultTrailingPct: 2.8,
  },
  {
    symbol: 'NG=F',
    name: '美国天然气期货',
    market: 'FUT',
    category: '高波能源',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'NG=F',
    sinaQuoteKey: 'hf_NG',
    decimals: 3,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 6.0,
    defaultTrailingPct: 4.0,
  },

  // Crypto Perpetual Swaps (OKX Real-time + Funding Rate)
  {
    symbol: 'BTC-USDT',
    name: 'BTC 永续合约',
    market: 'CRYPTO',
    category: '数字黄金旗舰',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'BTC-USDT-SWAP',
    decimals: 1,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 4.5,
    defaultTrailingPct: 3.2,
  },
  {
    symbol: 'ETH-USDT',
    name: 'ETH 永续合约',
    market: 'CRYPTO',
    category: '公链龙头',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'ETH-USDT-SWAP',
    decimals: 2,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 5.5,
    defaultTrailingPct: 3.8,
  },
  {
    symbol: 'SOL-USDT',
    name: 'SOL 永续合约',
    market: 'CRYPTO',
    category: '高Beta生态',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'SOL-USDT-SWAP',
    decimals: 2,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 6.5,
    defaultTrailingPct: 4.5,
  },
  {
    symbol: 'BNB-USDT',
    name: 'BNB 永续合约',
    market: 'CRYPTO',
    category: '平台大盘币',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'BNB-USDT-SWAP',
    decimals: 2,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 5.0,
    defaultTrailingPct: 3.5,
  },
  {
    symbol: 'XRP-USDT',
    name: 'XRP 永续合约',
    market: 'CRYPTO',
    category: '跨境主流币',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'XRP-USDT-SWAP',
    decimals: 4,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 6.5,
    defaultTrailingPct: 4.5,
  },
  {
    symbol: 'DOGE-USDT',
    name: 'DOGE 永续合约',
    market: 'CRYPTO',
    category: '情绪风向标',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'DOGE-USDT-SWAP',
    decimals: 5,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 7.5,
    defaultTrailingPct: 5.0,
  },
  {
    symbol: 'AVAX-USDT',
    name: 'AVAX 永续合约',
    market: 'CRYPTO',
    category: 'Layer1 轮动',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'AVAX-USDT-SWAP',
    decimals: 2,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 7.0,
    defaultTrailingPct: 4.8,
  },
  {
    symbol: 'LINK-USDT',
    name: 'LINK 永续合约',
    market: 'CRYPTO',
    category: '预言机基础设施',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'LINK-USDT-SWAP',
    decimals: 3,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 6.5,
    defaultTrailingPct: 4.5,
  },
  // Expanded US Tech Giants & 3x Leveraged ETFs
  {
    symbol: 'NVDA',
    name: '英伟达 NVIDIA',
    market: 'US',
    category: 'AI算力总龙头',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'NVDA',
    decimals: 2,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6.5,
    defaultTrailingPct: 4.5,
  },
  {
    symbol: 'TSLA',
    name: '特斯拉 Tesla',
    market: 'US',
    category: '电车智驾龙头',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'TSLA',
    decimals: 2,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 7.5,
    defaultTrailingPct: 5.0,
  },
  {
    symbol: 'AAPL',
    name: '苹果 Apple',
    market: 'US',
    category: '消费电子巨头',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'AAPL',
    decimals: 2,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 5.0,
    defaultTrailingPct: 3.6,
  },
  {
    symbol: 'MSFT',
    name: '微软 Microsoft',
    market: 'US',
    category: '企业软件/AI云',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'MSFT',
    decimals: 2,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 5.0,
    defaultTrailingPct: 3.6,
  },
  {
    symbol: 'META',
    name: 'Meta 平台',
    market: 'US',
    category: '社交/AI开源',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'META',
    decimals: 2,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6.0,
    defaultTrailingPct: 4.2,
  },
  {
    symbol: 'AMZN',
    name: '亚马逊 Amazon',
    market: 'US',
    category: '云与零售巨头',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'AMZN',
    decimals: 2,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },
  {
    symbol: 'AMD',
    name: 'AMD 超威半导体',
    market: 'US',
    category: '芯片替代算力',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'AMD',
    decimals: 2,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 7.5,
    defaultTrailingPct: 5.0,
  },
  {
    symbol: 'TQQQ',
    name: '3x做多纳指 ETF',
    market: 'US',
    category: '3倍杠杆多纳指',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'TQQQ',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 9.0,
    defaultTrailingPct: 6.0,
  },
  {
    symbol: 'SOXL',
    name: '3x做多半导体 ETF',
    market: 'US',
    category: '3倍杠杆半导体',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'SOXL',
    decimals: 2,
    maintenanceMarginRate: 0.25,
    defaultStopPct: 10.0,
    defaultTrailingPct: 6.8,
  },
  // Expanded JP Flagship Equities
  {
    symbol: '7203.T',
    name: '丰田汽车',
    market: 'JP',
    category: '日股制造权重',
    currency: 'JPY',
    source: 'yahoo',
    sourceSymbol: '7203.T',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },
  {
    symbol: '8035.T',
    name: '东京电子',
    market: 'JP',
    category: '日本光刻设备',
    currency: 'JPY',
    source: 'yahoo',
    sourceSymbol: '8035.T',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 7.0,
    defaultTrailingPct: 4.8,
  },
  {
    symbol: '6758.T',
    name: '索尼 Sony',
    market: 'JP',
    category: '消费电子娱乐',
    currency: 'JPY',
    source: 'yahoo',
    sourceSymbol: '6758.T',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },
  {
    symbol: '9984.T',
    name: '软银集团',
    market: 'JP',
    category: 'AI科技风投巨头',
    currency: 'JPY',
    source: 'yahoo',
    sourceSymbol: '9984.T',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 7.5,
    defaultTrailingPct: 5.0,
  },
  {
    symbol: '8306.T',
    name: '三菱UFJ金融',
    market: 'JP',
    category: '日元利率主线',
    currency: 'JPY',
    source: 'yahoo',
    sourceSymbol: '8306.T',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 5.0,
    defaultTrailingPct: 3.6,
  },
  // Expanded KR Flagship Equities
  {
    symbol: '005930.KS',
    name: '三星电子',
    market: 'KR',
    category: '韩国第一权重',
    currency: 'KRW',
    source: 'yahoo',
    sourceSymbol: '005930.KS',
    decimals: 0,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 5.5,
    defaultTrailingPct: 4.0,
  },
  {
    symbol: '000660.KS',
    name: 'SK海力士',
    market: 'KR',
    category: 'HBM存储之王',
    currency: 'KRW',
    source: 'yahoo',
    sourceSymbol: '000660.KS',
    decimals: 0,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 7.5,
    defaultTrailingPct: 5.2,
  },
  {
    symbol: '005380.KS',
    name: '现代汽车',
    market: 'KR',
    category: '韩系整车出海',
    currency: 'KRW',
    source: 'yahoo',
    sourceSymbol: '005380.KS',
    decimals: 0,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6.0,
    defaultTrailingPct: 4.2,
  },
  {
    symbol: '035420.KS',
    name: 'NAVER 韩国科技',
    market: 'KR',
    category: '韩股互联网龙头',
    currency: 'KRW',
    source: 'yahoo',
    sourceSymbol: '035420.KS',
    decimals: 0,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6.0,
    defaultTrailingPct: 4.2,
  },
  // Expanded TW Flagship Equities
  {
    symbol: '2330.TW',
    name: '台积电 TSMC',
    market: 'TW',
    category: '全球晶圆霸主',
    currency: 'TWD',
    source: 'yahoo',
    sourceSymbol: '2330.TW',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6.0,
    defaultTrailingPct: 4.2,
  },
  {
    symbol: '2317.TW',
    name: '鸿海精密',
    market: 'TW',
    category: 'AI服务器代工',
    currency: 'TWD',
    source: 'yahoo',
    sourceSymbol: '2317.TW',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6.5,
    defaultTrailingPct: 4.5,
  },
  {
    symbol: '2454.TW',
    name: '联发科',
    market: 'TW',
    category: '芯片IC设计王',
    currency: 'TWD',
    source: 'yahoo',
    sourceSymbol: '2454.TW',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6.5,
    defaultTrailingPct: 4.5,
  },
  {
    symbol: '2308.TW',
    name: '台达电',
    market: 'TW',
    category: 'AI电源散热链',
    currency: 'TWD',
    source: 'yahoo',
    sourceSymbol: '2308.TW',
    decimals: 1,
    maintenanceMarginRate: 0.2,
    defaultStopPct: 6.0,
    defaultTrailingPct: 4.2,
  },
  // Expanded Global Futures
  {
    symbol: 'YM=F',
    name: '道琼斯指数期货',
    market: 'FUT',
    category: '美股蓝筹期指',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'YM=F',
    sinaQuoteKey: 'hf_YM',
    decimals: 1,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 3.5,
    defaultTrailingPct: 2.4,
  },
  {
    symbol: 'RTY=F',
    name: '罗素2000期货',
    market: 'FUT',
    category: '美股小盘高波',
    currency: 'USD',
    source: 'yahoo',
    sourceSymbol: 'RTY=F',
    decimals: 1,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 4.5,
    defaultTrailingPct: 3.2,
  },
  // Expanded High-Beta OKX Crypto Perps
  {
    symbol: 'SUI-USDT',
    name: 'SUI 永续合约',
    market: 'CRYPTO',
    category: '高性能公链黑马',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'SUI-USDT-SWAP',
    decimals: 4,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 7.5,
    defaultTrailingPct: 5.0,
  },
  {
    symbol: 'PEPE-USDT',
    name: 'PEPE 永续合约',
    market: 'CRYPTO',
    category: 'Meme高弹龙头',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'PEPE-USDT-SWAP',
    decimals: 7,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 9.0,
    defaultTrailingPct: 6.0,
  },
  {
    symbol: 'ADA-USDT',
    name: 'ADA 永续合约',
    market: 'CRYPTO',
    category: '老牌公链轮动',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'ADA-USDT-SWAP',
    decimals: 4,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 7.0,
    defaultTrailingPct: 4.8,
  },
  {
    symbol: 'NEAR-USDT',
    name: 'NEAR 永续合约',
    market: 'CRYPTO',
    category: 'AI+公链概念',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'NEAR-USDT-SWAP',
    decimals: 3,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 7.5,
    defaultTrailingPct: 5.0,
  },
  {
    symbol: 'WIF-USDT',
    name: 'WIF 永续合约',
    market: 'CRYPTO',
    category: 'Solana生态Meme',
    currency: 'USDT',
    source: 'okx_swap',
    sourceSymbol: 'WIF-USDT-SWAP',
    decimals: 4,
    maintenanceMarginRate: 0.08,
    defaultStopPct: 9.0,
    defaultTrailingPct: 6.0,
  },

  // --- Expanded US Core Equities & Sector ETFs (+19) ---
  { symbol: 'SMH', name: 'VanEck 半导体 ETF', market: 'US', category: '芯片设备', currency: 'USD', source: 'yahoo', sourceSymbol: 'SMH', decimals: 2, maintenanceMarginRate: 0.25, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: 'XBI', name: '美股生物科技 ETF', market: 'US', category: '医药创新', currency: 'USD', source: 'yahoo', sourceSymbol: 'XBI', decimals: 2, maintenanceMarginRate: 0.25, defaultStopPct: 6.5, defaultTrailingPct: 4.5 },
  { symbol: 'KWEB', name: '中概互联网 ETF', market: 'US', category: '中概科技', currency: 'USD', source: 'yahoo', sourceSymbol: 'KWEB', decimals: 2, maintenanceMarginRate: 0.25, defaultStopPct: 7.0, defaultTrailingPct: 5.0 },
  { symbol: 'XLV', name: '美国医疗健康 ETF', market: 'US', category: '防守医药', currency: 'USD', source: 'yahoo', sourceSymbol: 'XLV', decimals: 2, maintenanceMarginRate: 0.25, defaultStopPct: 4.8, defaultTrailingPct: 3.6 },
  { symbol: 'XLI', name: '美国工业制造业 ETF', market: 'US', category: '工业周期', currency: 'USD', source: 'yahoo', sourceSymbol: 'XLI', decimals: 2, maintenanceMarginRate: 0.25, defaultStopPct: 5.0, defaultTrailingPct: 3.8 },
  { symbol: 'XLY', name: '美国可选消费 ETF', market: 'US', category: '消费龙头', currency: 'USD', source: 'yahoo', sourceSymbol: 'XLY', decimals: 2, maintenanceMarginRate: 0.25, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: 'GOOGL', name: 'Alphabet 谷歌', market: 'US', category: 'AI搜索云', currency: 'USD', source: 'yahoo', sourceSymbol: 'GOOGL', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: 'NFLX', name: 'Netflix 奈飞', market: 'US', category: '流媒体龙头', currency: 'USD', source: 'yahoo', sourceSymbol: 'NFLX', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.8 },
  { symbol: 'AVGO', name: 'Broadcom 博通', market: 'US', category: 'AI网络芯片', currency: 'USD', source: 'yahoo', sourceSymbol: 'AVGO', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: 'MU', name: 'Micron 美光科技', market: 'US', category: 'HBM存储', currency: 'USD', source: 'yahoo', sourceSymbol: 'MU', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: 'ORCL', name: 'Oracle 甲骨文', market: 'US', category: 'AI云数据库', currency: 'USD', source: 'yahoo', sourceSymbol: 'ORCL', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.4 },
  { symbol: 'CRM', name: 'Salesforce 赛富时', market: 'US', category: '企业SaaS', currency: 'USD', source: 'yahoo', sourceSymbol: 'CRM', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.4 },
  { symbol: 'PLTR', name: 'Palantir 帕兰蒂尔', market: 'US', category: 'AI军工软件', currency: 'USD', source: 'yahoo', sourceSymbol: 'PLTR', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 8.5, defaultTrailingPct: 5.8 },
  { symbol: 'ARM', name: 'Arm Holdings', market: 'US', category: '芯片架构IP', currency: 'USD', source: 'yahoo', sourceSymbol: 'ARM', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 8.5, defaultTrailingPct: 5.8 },
  { symbol: 'LLY', name: 'Eli Lilly 礼来', market: 'US', category: '减肥药龙头', currency: 'USD', source: 'yahoo', sourceSymbol: 'LLY', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: 'JPM', name: 'JPMorgan 摩根大通', market: 'US', category: '华尔街大行', currency: 'USD', source: 'yahoo', sourceSymbol: 'JPM', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.0, defaultTrailingPct: 3.8 },
  { symbol: 'BRK-B', name: '伯克希尔哈撒韦 B', market: 'US', category: '价值压舱石', currency: 'USD', source: 'yahoo', sourceSymbol: 'BRK-B', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.2, defaultTrailingPct: 3.2 },
  { symbol: 'COIN', name: 'Coinbase 交易所', market: 'US', category: '加密合规股', currency: 'USD', source: 'yahoo', sourceSymbol: 'COIN', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 9.0, defaultTrailingPct: 6.2 },
  { symbol: 'MSTR', name: 'Strategy 比特币代理', market: 'US', category: '高Beta算力', currency: 'USD', source: 'yahoo', sourceSymbol: 'MSTR', decimals: 2, maintenanceMarginRate: 0.25, defaultStopPct: 9.5, defaultTrailingPct: 6.5 },

  // --- Expanded JP Blue Chips & Leaders (+12) ---
  { symbol: '6857.T', name: '爱德万测试 (Advantest)', market: 'JP', category: 'AI芯片测试', currency: 'JPY', source: 'yahoo', sourceSymbol: '6857.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: '6501.T', name: '日立制作所 (Hitachi)', market: 'JP', category: '电网工业', currency: 'JPY', source: 'yahoo', sourceSymbol: '6501.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '8058.T', name: '三菱商事', market: 'JP', category: '巴菲特五大商社', currency: 'JPY', source: 'yahoo', sourceSymbol: '8058.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '8001.T', name: '伊藤忠商事', market: 'JP', category: '综合商社龙头', currency: 'JPY', source: 'yahoo', sourceSymbol: '8001.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.2, defaultTrailingPct: 3.8 },
  { symbol: '7011.T', name: '三菱重工', market: 'JP', category: '防务能源装备', currency: 'JPY', source: 'yahoo', sourceSymbol: '7011.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: '9983.T', name: '迅销 (优衣库)', market: 'JP', category: '日经权重消费', currency: 'JPY', source: 'yahoo', sourceSymbol: '9983.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '7974.T', name: '任天堂 (Nintendo)', market: 'JP', category: '娱乐主机IP', currency: 'JPY', source: 'yahoo', sourceSymbol: '7974.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '6861.T', name: '基恩士 (Keyence)', market: 'JP', category: '工业自动化', currency: 'JPY', source: 'yahoo', sourceSymbol: '6861.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '4063.T', name: '信越化学', market: 'JP', category: '硅晶圆材料', currency: 'JPY', source: 'yahoo', sourceSymbol: '4063.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '8316.T', name: '三井住友金融', market: 'JP', category: '日本银行利率', currency: 'JPY', source: 'yahoo', sourceSymbol: '8316.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '6723.T', name: '瑞萨电子', market: 'JP', category: '车规MCU芯片', currency: 'JPY', source: 'yahoo', sourceSymbol: '6723.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '9432.T', name: '日本电报电话 (NTT)', market: 'JP', category: '高息公用电信', currency: 'JPY', source: 'yahoo', sourceSymbol: '9432.T', decimals: 1, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.2 },

  // --- Expanded KR Core Leaders (+10) ---
  { symbol: '000270.KS', name: '起亚汽车 (Kia)', market: 'KR', category: '整车出海', currency: 'KRW', source: 'yahoo', sourceSymbol: '000270.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.4 },
  { symbol: '373220.KS', name: 'LG新能源', market: 'KR', category: '动力电池龙头', currency: 'KRW', source: 'yahoo', sourceSymbol: '373220.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '006400.KS', name: '三星SDI', market: 'KR', category: '储能锂电', currency: 'KRW', source: 'yahoo', sourceSymbol: '006400.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '005490.KS', name: 'POSCO 浦项制铁', market: 'KR', category: '锂矿材料钢铁', currency: 'KRW', source: 'yahoo', sourceSymbol: '005490.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.5 },
  { symbol: '207940.KS', name: '三星生物制剂', market: 'KR', category: 'CXO医药龙头', currency: 'KRW', source: 'yahoo', sourceSymbol: '207940.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '068270.KS', name: 'Celltrion 塞特瑞恩', market: 'KR', category: '生物相似药', currency: 'KRW', source: 'yahoo', sourceSymbol: '068270.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.5 },
  { symbol: '105560.KS', name: 'KB金融集团', market: 'KR', category: '韩股价值金融', currency: 'KRW', source: 'yahoo', sourceSymbol: '105560.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '055550.KS', name: '新韩金融集团', market: 'KR', category: '银行高息板块', currency: 'KRW', source: 'yahoo', sourceSymbol: '055550.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '035720.KS', name: 'Kakao 移动互联网', market: 'KR', category: '韩国AI平台', currency: 'KRW', source: 'yahoo', sourceSymbol: '035720.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: '012450.KS', name: '韩华宇航', market: 'KR', category: '军工出口牛股', currency: 'KRW', source: 'yahoo', sourceSymbol: '012450.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 8.0, defaultTrailingPct: 5.5 },

  // --- Expanded TW AI Supply Chain & Leaders (+11) ---
  { symbol: '2382.TW', name: '广达电脑 (AI服务器)', market: 'TW', category: 'AI算力ODM', currency: 'TWD', source: 'yahoo', sourceSymbol: '2382.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: '3231.TW', name: '纬创资通', market: 'TW', category: 'GPU基板代工', currency: 'TWD', source: 'yahoo', sourceSymbol: '3231.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: '6669.TW', name: '纬颖 (Wiwynn)', market: 'TW', category: 'AI整机柜高价股', currency: 'TWD', source: 'yahoo', sourceSymbol: '6669.TW', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '3017.TW', name: '奇鋐 (液冷散热)', market: 'TW', category: 'AI液冷龙头', currency: 'TWD', source: 'yahoo', sourceSymbol: '3017.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: '2303.TW', name: '联电 (UMC)', market: 'TW', category: '成熟制程晶圆', currency: 'TWD', source: 'yahoo', sourceSymbol: '2303.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '3711.TW', name: '日月光投控', market: 'TW', category: 'CoWoS封测', currency: 'TWD', source: 'yahoo', sourceSymbol: '3711.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '2603.TW', name: '长荣海运', market: 'TW', category: '航运周期高息', currency: 'TWD', source: 'yahoo', sourceSymbol: '2603.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: '2881.TW', name: '富邦金控', market: 'TW', category: '台湾金融权重', currency: 'TWD', source: 'yahoo', sourceSymbol: '2881.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.5 },
  { symbol: '2882.TW', name: '国泰金控', market: 'TW', category: '寿险金控龙头', currency: 'TWD', source: 'yahoo', sourceSymbol: '2882.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.5 },
  { symbol: '2345.TW', name: '智邦科技', market: 'TW', category: '800G交换机', currency: 'TWD', source: 'yahoo', sourceSymbol: '2345.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: '2301.TW', name: '光宝科技', market: 'TW', category: 'AI电源管理', currency: 'TWD', source: 'yahoo', sourceSymbol: '2301.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },

  // --- Expanded Global Futures (+10) ---
  { symbol: 'BZ=F', name: 'ICE 布伦特原油期货', market: 'FUT', category: '国际能源定价', currency: 'USD', source: 'yahoo', sourceSymbol: 'BZ=F', sinaQuoteKey: 'hf_OIL', decimals: 2, maintenanceMarginRate: 0.1, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: 'ZB=F', name: 'CBOT 30年期美债期货', market: 'FUT', category: '长端利率对冲', currency: 'USD', source: 'yahoo', sourceSymbol: 'ZB=F', decimals: 2, maintenanceMarginRate: 0.08, defaultStopPct: 4.2, defaultTrailingPct: 3.0 },
  { symbol: 'ZN=F', name: 'CBOT 10年期美债期货', market: 'FUT', category: '基准利率期货', currency: 'USD', source: 'yahoo', sourceSymbol: 'ZN=F', decimals: 2, maintenanceMarginRate: 0.08, defaultStopPct: 3.2, defaultTrailingPct: 2.4 },
  { symbol: 'PL=F', name: 'NYMEX 纽约铂金期货', market: 'FUT', category: '贵金属工业品', currency: 'USD', source: 'yahoo', sourceSymbol: 'PL=F', decimals: 2, maintenanceMarginRate: 0.1, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: 'PA=F', name: 'NYMEX 纽约钯金期货', market: 'FUT', category: '汽车催化金属', currency: 'USD', source: 'yahoo', sourceSymbol: 'PA=F', decimals: 2, maintenanceMarginRate: 0.12, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: 'ZC=F', name: 'CBOT 美玉米主力', market: 'FUT', category: '农产品通胀', currency: 'USD', source: 'yahoo', sourceSymbol: 'ZC=F', sinaQuoteKey: 'hf_C', decimals: 2, maintenanceMarginRate: 0.1, defaultStopPct: 5.0, defaultTrailingPct: 3.6 },
  { symbol: 'ZS=F', name: 'CBOT 美大豆主力', market: 'FUT', category: '大宗粮油主力', currency: 'USD', source: 'yahoo', sourceSymbol: 'ZS=F', sinaQuoteKey: 'hf_S', decimals: 2, maintenanceMarginRate: 0.1, defaultStopPct: 5.0, defaultTrailingPct: 3.6 },
  { symbol: 'ZW=F', name: 'CBOT 美小麦主力', market: 'FUT', category: '粮食避险周期', currency: 'USD', source: 'yahoo', sourceSymbol: 'ZW=F', sinaQuoteKey: 'hf_W', decimals: 2, maintenanceMarginRate: 0.1, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '6E=F', name: 'CME 欧元外汇期货', market: 'FUT', category: 'G10外汇主力', currency: 'USD', source: 'yahoo', sourceSymbol: '6E=F', decimals: 4, maintenanceMarginRate: 0.06, defaultStopPct: 3.0, defaultTrailingPct: 2.2 },
  { symbol: '6J=F', name: 'CME 日元外汇期货', market: 'FUT', category: '套息货币锚', currency: 'USD', source: 'yahoo', sourceSymbol: '6J=F', decimals: 6, maintenanceMarginRate: 0.06, defaultStopPct: 3.5, defaultTrailingPct: 2.5 },

  // --- Expanded OKX Crypto Core Perpetuals (+9) ---
  { symbol: 'XLM-USDT', name: 'XLM 永续合约', market: 'CRYPTO', category: '跨境支付老牌', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'XLM-USDT-SWAP', decimals: 4, maintenanceMarginRate: 0.08, defaultStopPct: 8.0, defaultTrailingPct: 5.5 },
  { symbol: 'TRX-USDT', name: 'TRX 永续合约', market: 'CRYPTO', category: '稳定币结算链', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'TRX-USDT-SWAP', decimals: 4, maintenanceMarginRate: 0.08, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: 'LTC-USDT', name: 'LTC 永续合约', market: 'CRYPTO', category: 'PoW经典主流', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'LTC-USDT-SWAP', decimals: 2, maintenanceMarginRate: 0.08, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: 'BCH-USDT', name: 'BCH 永续合约', market: 'CRYPTO', category: '大区块高弹', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'BCH-USDT-SWAP', decimals: 2, maintenanceMarginRate: 0.08, defaultStopPct: 8.0, defaultTrailingPct: 5.5 },
  { symbol: 'ARB-USDT', name: 'ARB 永续合约', market: 'CRYPTO', category: 'ETH L2生态', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'ARB-USDT-SWAP', decimals: 4, maintenanceMarginRate: 0.08, defaultStopPct: 8.5, defaultTrailingPct: 5.8 },
  { symbol: 'OP-USDT', name: 'OP 永续合约', market: 'CRYPTO', category: 'Superchain L2', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'OP-USDT-SWAP', decimals: 4, maintenanceMarginRate: 0.08, defaultStopPct: 8.5, defaultTrailingPct: 5.8 },
  { symbol: 'APT-USDT', name: 'APT 永续合约', market: 'CRYPTO', category: 'Move系新公链', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'APT-USDT-SWAP', decimals: 3, maintenanceMarginRate: 0.08, defaultStopPct: 8.5, defaultTrailingPct: 5.8 },
  { symbol: 'UNI-USDT', name: 'UNI 永续合约', market: 'CRYPTO', category: 'DeFi DEX龙头', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'UNI-USDT-SWAP', decimals: 3, maintenanceMarginRate: 0.08, defaultStopPct: 8.2, defaultTrailingPct: 5.5 },
  { symbol: 'AAVE-USDT', name: 'AAVE 永续合约', market: 'CRYPTO', category: '链上借贷龙头', currency: 'USDT', source: 'okx_swap', sourceSymbol: 'AAVE-USDT-SWAP', decimals: 2, maintenanceMarginRate: 0.08, defaultStopPct: 8.2, defaultTrailingPct: 5.5 },

  // --- Stage-2 Breadth Expansion: US S&P100 & Tech Leaders (+20 -> 58 core) ---
  { symbol: 'V', name: 'Visa 维萨卡', market: 'US', category: '支付清算巨头', currency: 'USD', source: 'yahoo', sourceSymbol: 'V', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.4 },
  { symbol: 'MA', name: 'Mastercard 万事达', market: 'US', category: '全球支付网络', currency: 'USD', source: 'yahoo', sourceSymbol: 'MA', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.4 },
  { symbol: 'HD', name: 'Home Depot 家得宝', market: 'US', category: '美国地产消费', currency: 'USD', source: 'yahoo', sourceSymbol: 'HD', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.0, defaultTrailingPct: 3.8 },
  { symbol: 'UNH', name: '联合健康集团', market: 'US', category: '医疗保险权重', currency: 'USD', source: 'yahoo', sourceSymbol: 'UNH', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: 'PG', name: 'Procter & Gamble 宝洁', market: 'US', category: '必选消费防守', currency: 'USD', source: 'yahoo', sourceSymbol: 'PG', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.0, defaultTrailingPct: 3.0 },
  { symbol: 'WMT', name: 'Walmart 沃尔玛', market: 'US', category: '零售现金牛', currency: 'USD', source: 'yahoo', sourceSymbol: 'WMT', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.4 },
  { symbol: 'DIS', name: 'Disney 迪士尼', market: 'US', category: '传媒娱乐IP', currency: 'USD', source: 'yahoo', sourceSymbol: 'DIS', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: 'BAC', name: '美国银行', market: 'US', category: '商业银行龙头', currency: 'USD', source: 'yahoo', sourceSymbol: 'BAC', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: 'GS', name: 'Goldman Sachs 高盛', market: 'US', category: '华尔街投行锚', currency: 'USD', source: 'yahoo', sourceSymbol: 'GS', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: 'UBER', name: 'Uber 优步', market: 'US', category: '出行平台垄断', currency: 'USD', source: 'yahoo', sourceSymbol: 'UBER', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: 'NOW', name: 'ServiceNow', market: 'US', category: 'AI工作流SaaS', currency: 'USD', source: 'yahoo', sourceSymbol: 'NOW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: 'SHOP', name: 'Shopify', market: 'US', category: '独立站电商SaaS', currency: 'USD', source: 'yahoo', sourceSymbol: 'SHOP', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: 'APP', name: 'AppLovin', market: 'US', category: 'AI广告算法牛股', currency: 'USD', source: 'yahoo', sourceSymbol: 'APP', decimals: 2, maintenanceMarginRate: 0.22, defaultStopPct: 9.0, defaultTrailingPct: 6.0 },
  { symbol: 'SMCI', name: 'Super Micro 超微电脑', market: 'US', category: 'AI液冷服务器', currency: 'USD', source: 'yahoo', sourceSymbol: 'SMCI', decimals: 2, maintenanceMarginRate: 0.25, defaultStopPct: 9.5, defaultTrailingPct: 6.5 },
  { symbol: 'MRVL', name: 'Marvell 美满电子', market: 'US', category: 'ASIC定制芯片', currency: 'USD', source: 'yahoo', sourceSymbol: 'MRVL', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: 'ANET', name: 'Arista Networks', market: 'US', category: 'AI数据中心交换机', currency: 'USD', source: 'yahoo', sourceSymbol: 'ANET', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 5.0 },
  { symbol: 'TSM', name: '台积电 ADR', market: 'US', category: '全球晶圆代工', currency: 'USD', source: 'yahoo', sourceSymbol: 'TSM', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: 'ASML', name: '阿斯麦 ADR', market: 'US', category: 'EUV光刻机垄断', currency: 'USD', source: 'yahoo', sourceSymbol: 'ASML', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: 'QCOM', name: '高通公司', market: 'US', category: '端侧AI芯片', currency: 'USD', source: 'yahoo', sourceSymbol: 'QCOM', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: 'INTC', name: 'Intel 英特尔', market: 'US', category: '老牌x86芯片', currency: 'USD', source: 'yahoo', sourceSymbol: 'INTC', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },

  // --- Stage-2 Breadth Expansion: JP Topix Core (+14 -> 36 core) ---
  { symbol: '4502.T', name: '武田药品工业', market: 'JP', category: '日本医药权重', currency: 'JPY', source: 'yahoo', sourceSymbol: '4502.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.5 },
  { symbol: '4568.T', name: '第一三共制药', market: 'JP', category: 'ADC创新药龙头', currency: 'JPY', source: 'yahoo', sourceSymbol: '4568.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.2, defaultTrailingPct: 4.5 },
  { symbol: '6098.T', name: 'Recruit Holdings', market: 'JP', category: '日本人力科技', currency: 'JPY', source: 'yahoo', sourceSymbol: '6098.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '6367.T', name: '大金工业 (Daikin)', market: 'JP', category: '全球暖通设备', currency: 'JPY', source: 'yahoo', sourceSymbol: '6367.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '6503.T', name: '三菱电机', market: 'JP', category: '工控与防务机电', currency: 'JPY', source: 'yahoo', sourceSymbol: '6503.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '6594.T', name: '日本电产 (Nidec)', market: 'JP', category: '精密伺服电机', currency: 'JPY', source: 'yahoo', sourceSymbol: '6594.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: '6902.T', name: '电装 (Denso)', market: 'JP', category: '丰田系汽零龙头', currency: 'JPY', source: 'yahoo', sourceSymbol: '6902.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '6954.T', name: '发那科 (Fanuc)', market: 'JP', category: '工业机器人巨头', currency: 'JPY', source: 'yahoo', sourceSymbol: '6954.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '6981.T', name: '村田制作所', market: 'JP', category: 'MLCC电容垄断', currency: 'JPY', source: 'yahoo', sourceSymbol: '6981.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '7741.T', name: 'HOYA 豪雅光学', market: 'JP', category: 'EUV掩膜基板', currency: 'JPY', source: 'yahoo', sourceSymbol: '7741.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '8031.T', name: '三井物产', market: 'JP', category: '五大商社资源', currency: 'JPY', source: 'yahoo', sourceSymbol: '8031.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '8766.T', name: '东京海上日动', market: 'JP', category: '日本财险金融', currency: 'JPY', source: 'yahoo', sourceSymbol: '8766.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '9433.T', name: 'KDDI 电信', market: 'JP', category: '高息电信巨头', currency: 'JPY', source: 'yahoo', sourceSymbol: '9433.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.2 },
  { symbol: '4661.T', name: '东方乐园 (迪士尼)', market: 'JP', category: '日本文旅消费', currency: 'JPY', source: 'yahoo', sourceSymbol: '4661.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },

  // --- Stage-2 Breadth Expansion: KR KOSPI Core (+15 -> 33 core) ---
  { symbol: '000810.KS', name: '三星火灾海保', market: 'KR', category: '韩国财险价值', currency: 'KRW', source: 'yahoo', sourceSymbol: '000810.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '003550.KS', name: 'LG 控股集团', market: 'KR', category: '韩国财阀控股', currency: 'KRW', source: 'yahoo', sourceSymbol: '003550.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '009150.KS', name: '三星电机', market: 'KR', category: 'AI封装基板', currency: 'KRW', source: 'yahoo', sourceSymbol: '009150.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: '012330.KS', name: '现代摩比斯', market: 'KR', category: '汽车电子零件', currency: 'KRW', source: 'yahoo', sourceSymbol: '012330.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '015760.KS', name: '韩国电力公社', market: 'KR', category: '核电公用事业', currency: 'KRW', source: 'yahoo', sourceSymbol: '015760.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: '017670.KS', name: 'SK 电讯', market: 'KR', category: '韩国AI算力电信', currency: 'KRW', source: 'yahoo', sourceSymbol: '017670.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.2 },
  { symbol: '018260.KS', name: '三星 SDS', market: 'KR', category: '企业云与AIIT', currency: 'KRW', source: 'yahoo', sourceSymbol: '018260.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '028260.KS', name: '三星物产', market: 'KR', category: '三星核心控股', currency: 'KRW', source: 'yahoo', sourceSymbol: '028260.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '032830.KS', name: '三星生命保险', market: 'KR', category: '寿险高股息', currency: 'KRW', source: 'yahoo', sourceSymbol: '032830.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '033780.KS', name: 'KT&G 烟草消费', market: 'KR', category: '防守高分红', currency: 'KRW', source: 'yahoo', sourceSymbol: '033780.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.2 },
  { symbol: '034730.KS', name: 'SK 控股', market: 'KR', category: '半导体能源集团', currency: 'KRW', source: 'yahoo', sourceSymbol: '034730.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.4 },
  { symbol: '042700.KS', name: '韩美半导体', market: 'KR', category: 'HBM热压键合机', currency: 'KRW', source: 'yahoo', sourceSymbol: '042700.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 8.5, defaultTrailingPct: 5.8 },
  { symbol: '051910.KS', name: 'LG 化学', market: 'KR', category: '电池正极材料', currency: 'KRW', source: 'yahoo', sourceSymbol: '051910.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: '066570.KS', name: 'LG 电子', market: 'KR', category: '家电汽电平台', currency: 'KRW', source: 'yahoo', sourceSymbol: '066570.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '086790.KS', name: '韩亚金融集团', market: 'KR', category: '韩国银行金融', currency: 'KRW', source: 'yahoo', sourceSymbol: '086790.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '096770.KS', name: 'SK Innovation', market: 'KR', category: '炼油与储能电池', currency: 'KRW', source: 'yahoo', sourceSymbol: '096770.KS', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },

  // --- Stage-2 Breadth Expansion: TW50 Core Leaders (+22 -> 42 core) ---
  { symbol: '1216.TW', name: '统一企业', market: 'TW', category: '台湾食品消费', currency: 'TWD', source: 'yahoo', sourceSymbol: '1216.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.2 },
  { symbol: '1301.TW', name: '台塑企业', market: 'TW', category: '化工石化权重', currency: 'TWD', source: 'yahoo', sourceSymbol: '1301.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.2, defaultTrailingPct: 3.8 },
  { symbol: '1303.TW', name: '南亚塑料', market: 'TW', category: '铜箔基板玻纤', currency: 'TWD', source: 'yahoo', sourceSymbol: '1303.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '2002.TW', name: '中国钢铁', market: 'TW', category: '基础材料周期', currency: 'TWD', source: 'yahoo', sourceSymbol: '2002.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.0, defaultTrailingPct: 3.6 },
  { symbol: '2327.TW', name: '国巨 (被动元件)', market: 'TW', category: 'MLCC电阻龙头', currency: 'TWD', source: 'yahoo', sourceSymbol: '2327.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: '2357.TW', name: '华硕电脑', market: 'TW', category: 'AIPC主板龙头', currency: 'TWD', source: 'yahoo', sourceSymbol: '2357.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '2379.TW', name: '瑞昱半导体', market: 'TW', category: '网通音频IC', currency: 'TWD', source: 'yahoo', sourceSymbol: '2379.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '2395.TW', name: '研华科技', market: 'TW', category: '边缘AI工业电脑', currency: 'TWD', source: 'yahoo', sourceSymbol: '2395.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '2412.TW', name: '中华电信', market: 'TW', category: '台湾公用高息', currency: 'TWD', source: 'yahoo', sourceSymbol: '2412.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 3.8, defaultTrailingPct: 2.8 },
  { symbol: '2609.TW', name: '阳明海运', market: 'TW', category: '集运周期波段', currency: 'TWD', source: 'yahoo', sourceSymbol: '2609.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '2615.TW', name: '万海航运', market: 'TW', category: '近洋货柜龙头', currency: 'TWD', source: 'yahoo', sourceSymbol: '2615.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '2884.TW', name: '玉山金控', market: 'TW', category: '台湾民营银行', currency: 'TWD', source: 'yahoo', sourceSymbol: '2884.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.5, defaultTrailingPct: 3.2 },
  { symbol: '2885.TW', name: '元大金控', market: 'TW', category: '台股券商ETF龙头', currency: 'TWD', source: 'yahoo', sourceSymbol: '2885.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.0, defaultTrailingPct: 3.6 },
  { symbol: '2886.TW', name: '兆丰金控', market: 'TW', category: '官股外汇金融', currency: 'TWD', source: 'yahoo', sourceSymbol: '2886.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.2, defaultTrailingPct: 3.0 },
  { symbol: '2891.TW', name: '中信金控', market: 'TW', category: '消金财富金控', currency: 'TWD', source: 'yahoo', sourceSymbol: '2891.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.4 },
  { symbol: '3008.TW', name: '大立光电', market: 'TW', category: '光学镜头之王', currency: 'TWD', source: 'yahoo', sourceSymbol: '3008.TW', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: '3034.TW', name: '联咏科技', market: 'TW', category: '显示驱动ASIC', currency: 'TWD', source: 'yahoo', sourceSymbol: '3034.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '3037.TW', name: '欣兴电子', market: 'TW', category: 'ABF载板龙头', currency: 'TWD', source: 'yahoo', sourceSymbol: '3037.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '3045.TW', name: '台湾大哥大', market: 'TW', category: '防守高股息电信', currency: 'TWD', source: 'yahoo', sourceSymbol: '3045.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 4.0, defaultTrailingPct: 3.0 },
  { symbol: '3661.TW', name: '世芯-KY (AI ASIC)', market: 'TW', category: '云端AI定制芯片', currency: 'TWD', source: 'yahoo', sourceSymbol: '3661.TW', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 8.5, defaultTrailingPct: 5.8 },
  { symbol: '4938.TW', name: '和硕联合', market: 'TW', category: '电子组装与AI边缘', currency: 'TWD', source: 'yahoo', sourceSymbol: '4938.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '5871.TW', name: '中租-KY', market: 'TW', category: '亚太租赁金融', currency: 'TWD', source: 'yahoo', sourceSymbol: '5871.TW', decimals: 2, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.5 },

  // --- Stage-3 Liquidity Expansion: JP Nikkei/TOPIX Bluechips (+48 -> 84 core) ---
  { symbol: '6752.T', name: '松下控股 (Panasonic)', market: 'JP', category: '储能车载电池', currency: 'JPY', source: 'yahoo', sourceSymbol: '6752.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '7267.T', name: '本田技研 (Honda)', market: 'JP', category: '混动汽车整车', currency: 'JPY', source: 'yahoo', sourceSymbol: '7267.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '7269.T', name: '铃木汽车 (Suzuki)', market: 'JP', category: '印度汽车龙头', currency: 'JPY', source: 'yahoo', sourceSymbol: '7269.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '7270.T', name: '斯巴鲁 (Subaru)', market: 'JP', category: '北美出口整车', currency: 'JPY', source: 'yahoo', sourceSymbol: '7270.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '7201.T', name: '日产汽车 (Nissan)', market: 'JP', category: '日系汽车周期', currency: 'JPY', source: 'yahoo', sourceSymbol: '7201.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: '6702.T', name: '富士通 (Fujitsu)', market: 'JP', category: '日本IT与云服务', currency: 'JPY', source: 'yahoo', sourceSymbol: '6702.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '6701.T', name: '日本电气 (NEC)', market: 'JP', category: '通信国防IT', currency: 'JPY', source: 'yahoo', sourceSymbol: '6701.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '6762.T', name: 'TDK 东电化', market: 'JP', category: '硅负极电池电感', currency: 'JPY', source: 'yahoo', sourceSymbol: '6762.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: '6971.T', name: '京瓷 (Kyocera)', market: 'JP', category: '陶瓷半导体封装', currency: 'JPY', source: 'yahoo', sourceSymbol: '6971.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '6920.T', name: 'Lasertec 激光技术', market: 'JP', category: 'EUV光罩检测霸主', currency: 'JPY', source: 'yahoo', sourceSymbol: '6920.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 8.5, defaultTrailingPct: 5.8 },
  { symbol: '6146.T', name: 'DISCO 迪思科', market: 'JP', category: 'HBM晶圆划片磨抛', currency: 'JPY', source: 'yahoo', sourceSymbol: '6146.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 8.2, defaultTrailingPct: 5.5 },
  { symbol: '7735.T', name: 'SCREEN 迪恩士', market: 'JP', category: '晶圆清洗设备', currency: 'JPY', source: 'yahoo', sourceSymbol: '7735.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: '7751.T', name: '佳能 (Canon)', market: 'JP', category: '压印光刻与影像', currency: 'JPY', source: 'yahoo', sourceSymbol: '7751.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.2, defaultTrailingPct: 3.8 },
  { symbol: '4901.T', name: '富士胶片控股', market: 'JP', category: '光刻胶与医药CDMO', currency: 'JPY', source: 'yahoo', sourceSymbol: '4901.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '4519.T', name: '中外制药', market: 'JP', category: '罗氏系创新药', currency: 'JPY', source: 'yahoo', sourceSymbol: '4519.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '4503.T', name: '安斯泰来制药', market: 'JP', category: '日本抗癌药龙头', currency: 'JPY', source: 'yahoo', sourceSymbol: '4503.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '4578.T', name: '大冢控股', market: 'JP', category: '中枢神经医药', currency: 'JPY', source: 'yahoo', sourceSymbol: '4578.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.2, defaultTrailingPct: 3.8 },
  { symbol: '4523.T', name: '卫材 (Eisai)', market: 'JP', category: '阿尔茨海默新药', currency: 'JPY', source: 'yahoo', sourceSymbol: '4523.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: '2914.T', name: '日本烟草 (JT)', market: 'JP', category: '日本超高股息消费', currency: 'JPY', source: 'yahoo', sourceSymbol: '2914.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.2, defaultTrailingPct: 3.0 },
  { symbol: '3382.T', name: 'Seven & I (7-11)', market: 'JP', category: '连锁便利零售', currency: 'JPY', source: 'yahoo', sourceSymbol: '3382.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '8053.T', name: '住友商事', market: 'JP', category: '巴菲特五大商社', currency: 'JPY', source: 'yahoo', sourceSymbol: '8053.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '8002.T', name: '丸红商事', market: 'JP', category: '巴菲特五大商社', currency: 'JPY', source: 'yahoo', sourceSymbol: '8002.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '8015.T', name: '丰田通商', market: 'JP', category: '丰田系供应链商社', currency: 'JPY', source: 'yahoo', sourceSymbol: '8015.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '8411.T', name: '瑞穗金融集团', market: 'JP', category: '日本三大银行', currency: 'JPY', source: 'yahoo', sourceSymbol: '8411.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '8604.T', name: '野村控股 (Nomura)', market: 'JP', category: '日本头部投行券商', currency: 'JPY', source: 'yahoo', sourceSymbol: '8604.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: '8725.T', name: 'MS&AD 保险集团', market: 'JP', category: '日本财险金融', currency: 'JPY', source: 'yahoo', sourceSymbol: '8725.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '8750.T', name: '第一生命控股', market: 'JP', category: '日本寿险利率弹性', currency: 'JPY', source: 'yahoo', sourceSymbol: '8750.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '8591.T', name: '欧力士 (ORIX)', market: 'JP', category: '金融租赁与清洁能源', currency: 'JPY', source: 'yahoo', sourceSymbol: '8591.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.2, defaultTrailingPct: 3.8 },
  { symbol: '8801.T', name: '三井不动产', market: 'JP', category: '东京核心地产REIT', currency: 'JPY', source: 'yahoo', sourceSymbol: '8801.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '8802.T', name: '三菱地所', market: 'JP', category: '丸之内核心写字楼', currency: 'JPY', source: 'yahoo', sourceSymbol: '8802.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '9020.T', name: 'JR东日本铁道', market: 'JP', category: '日本旅游出行交通', currency: 'JPY', source: 'yahoo', sourceSymbol: '9020.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.5 },
  { symbol: '9022.T', name: 'JR东海铁道', market: 'JP', category: '新干线商旅干线', currency: 'JPY', source: 'yahoo', sourceSymbol: '9022.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.5 },
  { symbol: '9101.T', name: '日本邮船 (NYK)', market: 'JP', category: '全球集运航运龙头', currency: 'JPY', source: 'yahoo', sourceSymbol: '9101.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '9104.T', name: '商船三井', market: 'JP', category: 'LNG船东航运周期', currency: 'JPY', source: 'yahoo', sourceSymbol: '9104.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.2, defaultTrailingPct: 5.0 },
  { symbol: '9107.T', name: '川崎汽船', market: 'JP', category: '高分红汽车船航运', currency: 'JPY', source: 'yahoo', sourceSymbol: '9107.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: '9501.T', name: '东京电力控股', market: 'JP', category: 'AI数据中心电力重启', currency: 'JPY', source: 'yahoo', sourceSymbol: '9501.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 8.0, defaultTrailingPct: 5.5 },
  { symbol: '9503.T', name: '关西电力', market: 'JP', category: '核电公用电力权重', currency: 'JPY', source: 'yahoo', sourceSymbol: '9503.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '6301.T', name: '小松制作所 (Komatsu)', market: 'JP', category: '工程机械矿山装备', currency: 'JPY', source: 'yahoo', sourceSymbol: '6301.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '6326.T', name: '久保田 (Kubota)', market: 'JP', category: '北美农机与水处理', currency: 'JPY', source: 'yahoo', sourceSymbol: '6326.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '6273.T', name: 'SMC 气动自动化', market: 'JP', category: '半导体气动阀霸主', currency: 'JPY', source: 'yahoo', sourceSymbol: '6273.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '6869.T', name: '希森美康 (Sysmex)', market: 'JP', category: '体外诊断器械龙头', currency: 'JPY', source: 'yahoo', sourceSymbol: '6869.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
  { symbol: '4689.T', name: 'LY Corp (雅虎日本)', market: 'JP', category: '日本移动互联网', currency: 'JPY', source: 'yahoo', sourceSymbol: '4689.T', decimals: 1, maintenanceMarginRate: 0.2, defaultStopPct: 6.0, defaultTrailingPct: 4.2 },
  { symbol: '4755.T', name: '乐天集团 (Rakuten)', market: 'JP', category: '电商金融通信弹性', currency: 'JPY', source: 'yahoo', sourceSymbol: '4755.T', decimals: 1, maintenanceMarginRate: 0.2, defaultStopPct: 7.0, defaultTrailingPct: 4.8 },
  { symbol: '2413.T', name: 'M3 医疗平台', market: 'JP', category: '数字医疗互联网', currency: 'JPY', source: 'yahoo', sourceSymbol: '2413.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.8, defaultTrailingPct: 4.8 },
  { symbol: '2802.T', name: '味之素 (Ajinomoto)', market: 'JP', category: 'ABF芯片载板膜巨头', currency: 'JPY', source: 'yahoo', sourceSymbol: '2802.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: '2502.T', name: '朝日集团 (Asahi)', market: 'JP', category: '日本必选啤酒消费', currency: 'JPY', source: 'yahoo', sourceSymbol: '2502.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.5 },
  { symbol: '4452.T', name: '花王 (Kao)', market: 'JP', category: '日化美妆消费权重', currency: 'JPY', source: 'yahoo', sourceSymbol: '4452.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 4.8, defaultTrailingPct: 3.5 },
  { symbol: '4911.T', name: '资生堂 (Shiseido)', market: 'JP', category: '免税美妆复苏线', currency: 'JPY', source: 'yahoo', sourceSymbol: '4911.T', decimals: 0, maintenanceMarginRate: 0.2, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },

  // --- Stage-3 Breadth Expansion: CME/ICE Global Futures (+14 -> 34 core) ---
  { symbol: '6B=F', name: 'CME 英镑外汇期货', market: 'FUT', category: 'G10外汇主力', currency: 'USD', source: 'yahoo', sourceSymbol: '6B=F', decimals: 4, maintenanceMarginRate: 0.06, defaultStopPct: 3.2, defaultTrailingPct: 2.4 },
  { symbol: '6A=F', name: 'CME 澳元商品货币期货', market: 'FUT', category: '资源货币锚', currency: 'USD', source: 'yahoo', sourceSymbol: '6A=F', decimals: 4, maintenanceMarginRate: 0.06, defaultStopPct: 3.6, defaultTrailingPct: 2.6 },
  { symbol: '6C=F', name: 'CME 加元北美能源货币', market: 'FUT', category: '原油汇率联动', currency: 'USD', source: 'yahoo', sourceSymbol: '6C=F', decimals: 4, maintenanceMarginRate: 0.06, defaultStopPct: 3.0, defaultTrailingPct: 2.2 },
  { symbol: '6S=F', name: 'CME 瑞郎避险货币期货', market: 'FUT', category: '欧洲避险货币', currency: 'USD', source: 'yahoo', sourceSymbol: '6S=F', decimals: 4, maintenanceMarginRate: 0.06, defaultStopPct: 3.2, defaultTrailingPct: 2.4 },
  { symbol: 'ZT=F', name: 'CBOT 2年期短端美债', market: 'FUT', category: '美联储降息风向', currency: 'USD', source: 'yahoo', sourceSymbol: 'ZT=F', decimals: 3, maintenanceMarginRate: 0.05, defaultStopPct: 2.2, defaultTrailingPct: 1.6 },
  { symbol: 'ZF=F', name: 'CBOT 5年期中端美债', market: 'FUT', category: '中端国债期货', currency: 'USD', source: 'yahoo', sourceSymbol: 'ZF=F', decimals: 3, maintenanceMarginRate: 0.06, defaultStopPct: 2.6, defaultTrailingPct: 1.9 },
  { symbol: 'RB=F', name: 'NYMEX RBOB 汽油期货', market: 'FUT', category: '下游成品油裂解', currency: 'USD', source: 'yahoo', sourceSymbol: 'RB=F', decimals: 3, maintenanceMarginRate: 0.1, defaultStopPct: 6.5, defaultTrailingPct: 4.6 },
  { symbol: 'HO=F', name: 'NYMEX 取暖油/柴油期货', market: 'FUT', category: '工业能源运输', currency: 'USD', source: 'yahoo', sourceSymbol: 'HO=F', sinaQuoteKey: 'hf_HO', decimals: 3, maintenanceMarginRate: 0.1, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: 'KC=F', name: 'ICE 阿拉比卡咖啡期货', market: 'FUT', category: '软商品气候炒作', currency: 'USD', source: 'yahoo', sourceSymbol: 'KC=F', sinaQuoteKey: 'hf_KC', decimals: 2, maintenanceMarginRate: 0.12, defaultStopPct: 7.5, defaultTrailingPct: 5.2 },
  { symbol: 'SB=F', name: 'ICE 11号原糖主力期货', market: 'FUT', category: '农产品乙醇周期', currency: 'USD', source: 'yahoo', sourceSymbol: 'SB=F', decimals: 2, maintenanceMarginRate: 0.1, defaultStopPct: 6.2, defaultTrailingPct: 4.4 },
  { symbol: 'CC=F', name: 'ICE 可可主力期货', market: 'FUT', category: '高波动软商品', currency: 'USD', source: 'yahoo', sourceSymbol: 'CC=F', sinaQuoteKey: 'hf_CC', decimals: 0, maintenanceMarginRate: 0.14, defaultStopPct: 9.0, defaultTrailingPct: 6.2 },
  { symbol: 'CT=F', name: 'ICE 2号美棉花期货', market: 'FUT', category: '纺织服装周期', currency: 'USD', source: 'yahoo', sourceSymbol: 'CT=F', sinaQuoteKey: 'hf_CT', decimals: 2, maintenanceMarginRate: 0.1, defaultStopPct: 5.5, defaultTrailingPct: 4.0 },
  { symbol: 'LE=F', name: 'CME 活牛主力期货', market: 'FUT', category: '美国蛋白通胀', currency: 'USD', source: 'yahoo', sourceSymbol: 'LE=F', decimals: 2, maintenanceMarginRate: 0.08, defaultStopPct: 4.2, defaultTrailingPct: 3.0 },
  { symbol: 'HE=F', name: 'CME 瘦肉猪期货', market: 'FUT', category: '畜牧生猪周期', currency: 'USD', source: 'yahoo', sourceSymbol: 'HE=F', sinaQuoteKey: 'hf_LHC', decimals: 2, maintenanceMarginRate: 0.1, defaultStopPct: 5.8, defaultTrailingPct: 4.2 },
];

export const INSTRUMENT_MAP = new Map<string, GlobalInstrumentSpec>(
  GLOBAL_INSTRUMENTS.map((item) => [item.symbol, item])
);

/**
 * Minimal Index & Flagship Anchors (10~14 core leaders per market).
 * Live factor scanning reserves 85%~90% of pool capacity for real-time
 * dual-dimension dynamic discoveries across all 6 global markets.
 */
export const MINIMAL_ANCHOR_SYMBOLS = new Set<string>([
  // HK (12): Hang Seng / Tech ETFs + Flagship Tech & High-Dividend Leaders
  '2800.HK', '3033.HK', '0700.HK', '9988.HK', '3690.HK', '1810.HK', '0981.HK', '9618.HK', '9999.HK', '1211.HK', '0941.HK', '0005.HK',
  // US (14): Major Index ETFs, VIX/Bond/Gold proxies & mega-cap benchmarks
  'SPY', 'QQQ', 'IWM', 'DIA', 'TLT', 'GLD', 'NVDA', 'AAPL', 'MSFT', 'AMZN', 'META', 'GOOGL', 'TSLA', 'AMD',
  // JP (10): TOPIX/Nikkei ETFs + flagship exporters/semis
  '1306.T', '1321.T', '7203.T', '6758.T', '9984.T', '8306.T', '8035.T', '6857.T', '6501.T', '9983.T',
  // KR (10): KOSPI/KOSDAQ mega-cap anchors
  '005930.KS', '000660.KS', '373220.KS', '005380.KS', '035420.KS', '207940.KS', '068270.KS', '005490.KS', '105560.KS', '035720.KS',
  // TW (10): Taiwan 50 + semiconductor/server anchors
  '0050.TW', '2330.TW', '2317.TW', '2454.TW', '2382.TW', '2308.TW', '2881.TW', '2603.TW', '3711.TW', '3008.TW',
  // FUT (12): Index, China A50, Metals, Energy, Rates, FX macro anchors
  'ES=F', 'NQ=F', 'YM=F', 'RTY=F', 'CHA50', 'GC=F', 'SI=F', 'CL=F', 'NG=F', 'HG=F', 'ZB=F', '6E=F',
  // CRYPTO (10): Core Layer-1 & DeFi liquidity benchmarks
  'BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'BNB-USDT', 'XRP-USDT', 'DOGE-USDT', 'ADA-USDT', 'AVAX-USDT', 'LINK-USDT', 'SUI-USDT',
]);

export const GLOBAL_ANCHOR_INSTRUMENTS: GlobalInstrumentSpec[] = GLOBAL_INSTRUMENTS.filter((item) =>
  MINIMAL_ANCHOR_SYMBOLS.has(item.symbol)
);

const FUT_HIGH_VOL_10X = new Set(['SI=F', 'NG=F', 'PA=F', 'KC=F', 'CC=F', 'HE=F']);
const FUT_COMMODITY_15X = new Set([
  'GC=F',
  'HG=F',
  'PL=F',
  'CL=F',
  'BZ=F',
  'RB=F',
  'HO=F',
  'ZC=F',
  'ZS=F',
  'ZW=F',
  'SB=F',
  'CT=F',
  'LE=F',
]);
const CRYPTO_FLAGSHIP_100X = new Set(['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'XRP-USDT']);

/**
 * Resolves realistic exchange maximum leverage for an instrument when not overridden by live exchange metadata:
 * - CRYPTO (OKX SWAP): 100x for tier-1 benchmarks, 50x fallback for other swaps (overridden by live OKX `lever`)
 * - FUT (CME/NYMEX/COMEX/CBOT/ICE/SGX): 20x for index/FX/rates, 15x for metals/energy/ags, 10x for high-vol commodities
 * - Equities (HK/US/JP/KR/TW): market broker margin ceiling (5x)
 */
export function resolveExchangeMaxLeverage(
  spec: Pick<GlobalInstrumentSpec, 'symbol' | 'market' | 'maintenanceMarginRate' | 'maxLeverage'>
): number {
  const marketCap = GLOBAL_MARKET_META[spec.market].maxLeverage;
  if (typeof spec.maxLeverage === 'number' && Number.isFinite(spec.maxLeverage) && spec.maxLeverage >= 1) {
    return Math.min(marketCap, Math.floor(spec.maxLeverage));
  }
  if (spec.market === 'CRYPTO') {
    return CRYPTO_FLAGSHIP_100X.has(spec.symbol.toUpperCase()) ? 100 : 50;
  }
  if (spec.market === 'FUT') {
    const sym = spec.symbol.toUpperCase();
    if (FUT_HIGH_VOL_10X.has(sym)) return 10;
    if (FUT_COMMODITY_15X.has(sym)) return 15;
    if (spec.maintenanceMarginRate >= 0.12) return 10;
    if (spec.maintenanceMarginRate >= 0.09) return 15;
    return 20;
  }
  return marketCap;
}

const FUT_TICK_OVERRIDES: Record<string, number> = {
  'ES=F': 0.25,
  'NQ=F': 0.25,
  'YM=F': 1,
  'RTY=F': 0.1,
  CHA50: 1,
  'GC=F': 0.1,
  'SI=F': 0.005,
  'CL=F': 0.01,
  'BZ=F': 0.01,
  'HG=F': 0.0005,
  'NG=F': 0.001,
};

const HK_BOARD_LOT_OVERRIDES: Record<string, number> = {
  '0005.HK': 400,
  '0388.HK': 100,
  '0700.HK': 100,
  '0857.HK': 2000,
  '0883.HK': 1000,
  '0939.HK': 1000,
  '0941.HK': 500,
  '0981.HK': 500,
  '1024.HK': 100,
  '1088.HK': 500,
  '1211.HK': 500,
  '1299.HK': 200,
  '1398.HK': 1000,
  '1810.HK': 200,
  '2015.HK': 100,
  '2020.HK': 200,
  '2269.HK': 500,
  '2318.HK': 500,
  '2800.HK': 500,
  '2899.HK': 2000,
  '3033.HK': 200,
  '3690.HK': 100,
  '6160.HK': 100,
  '9618.HK': 50,
  '9626.HK': 20,
  '9868.HK': 100,
  '9888.HK': 50,
  '9988.HK': 100,
  '9992.HK': 200,
  '9999.HK': 100,
};

function inferDecimalsFromPrice(priceHint?: number): number {
  if (typeof priceHint !== 'number' || !Number.isFinite(priceHint) || priceHint <= 0) {
    return 2;
  }
  if (priceHint < 0.0001) return 8;
  if (priceHint < 0.001) return 7;
  if (priceHint < 0.01) return 6;
  if (priceHint < 0.1) return 5;
  if (priceHint < 1) return 4;
  if (priceHint < 10) return 3;
  return 2;
}

export function resolveInstrumentMicrostructure(params: {
  symbol: string;
  market: GlobalMarketId;
  decimals?: number;
  priceHint?: number;
  tickSize?: number;
  lotSize?: number;
}): { tickSize: number; lotSize: number } {
  const sym = params.symbol.toUpperCase();
  const spec = INSTRUMENT_MAP.get(params.symbol) ?? INSTRUMENT_MAP.get(sym);
  const inferredDecimals = inferDecimalsFromPrice(params.priceHint);
  const decimals = Math.max(
    0,
    Math.min(8, params.decimals ?? spec?.decimals ?? inferredDecimals)
  );
  const defaultTick = Number(Math.pow(10, -decimals).toFixed(decimals));

  let tickSize = params.tickSize ?? spec?.tickSize ?? defaultTick;
  if (params.market === 'FUT' && !params.tickSize && !spec?.tickSize && FUT_TICK_OVERRIDES[sym]) {
    tickSize = FUT_TICK_OVERRIDES[sym];
  }
  if (!Number.isFinite(tickSize) || tickSize <= 0) {
    tickSize = defaultTick > 0 ? defaultTick : 0.01;
  }
  // Safety guard: never allow a coarse tickSize (>= 10% of asset price) to clamp sub-cent tokens to 0.01
  if (
    typeof params.priceHint === 'number' &&
    Number.isFinite(params.priceHint) &&
    params.priceHint > 0 &&
    tickSize >= params.priceHint * 0.1
  ) {
    tickSize = Number(Math.pow(10, -inferredDecimals).toFixed(inferredDecimals));
  }

  let lotSize = params.lotSize ?? spec?.lotSize;
  if (typeof lotSize !== 'number' || !Number.isFinite(lotSize) || lotSize <= 0) {
    if (params.market === 'FUT') {
      lotSize = 1;
    } else if (params.market === 'JP') {
      lotSize = 100;
    } else if (params.market === 'HK') {
      lotSize = HK_BOARD_LOT_OVERRIDES[sym] ?? 100;
    } else if (params.market === 'CRYPTO') {
      const px = params.priceHint ?? 0;
      if (px >= 10_000) lotSize = 0.0001;
      else if (px >= 100) lotSize = 0.001;
      else if (px >= 5) lotSize = 0.01;
      else if (px >= 0.2) lotSize = 1;
      else lotSize = 100;
    } else {
      // US / KR / TW support integer 1-share execution
      lotSize = 1;
    }
  }

  return { tickSize, lotSize };
}

export function roundToTickSize(price: number, tickSize: number): number {
  if (!Number.isFinite(price) || price <= 0) return price;
  if (!Number.isFinite(tickSize) || tickSize <= 0) return roundPriceExact(price);
  // Never clamp sub-cent prices up to a coarse tick (e.g. 0.004 -> 0.01)
  if (tickSize >= price * 0.05) {
    return roundPriceExact(price);
  }
  const ticks = Math.round(price / tickSize);
  const snapped = Math.max(tickSize, ticks * tickSize);
  const precision = tickSize < 1 ? Math.min(8, Math.ceil(-Math.log10(tickSize)) + 1) : 2;
  return Number(snapped.toFixed(precision));
}

export function snapQtyToLotSize(rawQty: number, lotSize: number): number {
  if (!Number.isFinite(rawQty) || rawQty <= 0) return 0;
  if (!Number.isFinite(lotSize) || lotSize <= 0) return rawQty;
  const lots = Math.floor((rawQty + 1e-12) / lotSize);
  if (lots <= 0) return 0;
  const qty = lots * lotSize;
  const precision = lotSize < 1 ? Math.min(8, Math.ceil(-Math.log10(lotSize)) + 1) : 0;
  return Number(qty.toFixed(precision));
}

export interface MarketSessionStatus {
  open: boolean;
  label: string;
  sessionKind: 'LIVE' | '24H' | 'EXTENDED' | 'CLOSED';
}

function getTzClock(timeZone: string, now: Date): { weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const wdStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return { weekday: map[wdStr] ?? 1, minutes: h * 60 + m };
}

/**
 * Returns real local exchange trading status for each of the 6 overseas/derivative markets.
 */
export function getGlobalMarketSessionStatus(
  market: GlobalMarketId,
  now: Date = new Date()
): MarketSessionStatus {
  if (market === 'CRYPTO') {
    return { open: true, label: '24H永续', sessionKind: '24H' };
  }
  if (market === 'FUT') {
    const et = getTzClock('America/New_York', now);
    // CME/Globex & A50: closed Saturday and Sunday before 18:00 ET, daily 17:00-18:00 ET break
    if (et.weekday === 6 || (et.weekday === 5 && et.minutes >= 17 * 60) || (et.weekday === 0 && et.minutes < 18 * 60)) {
      return { open: false, label: '周末休市', sessionKind: 'CLOSED' };
    }
    if (et.minutes >= 17 * 60 && et.minutes < 18 * 60) {
      return { open: false, label: '日结暂停', sessionKind: 'CLOSED' };
    }
    return { open: true, label: '期货交易中', sessionKind: 'EXTENDED' };
  }
  if (market === 'HK') {
    const ht = getTzClock('Asia/Hong_Kong', now);
    if (ht.weekday === 0 || ht.weekday === 6) return { open: false, label: '周末休市', sessionKind: 'CLOSED' };
    if (
      (ht.minutes >= 9 * 60 + 30 && ht.minutes <= 12 * 60) ||
      (ht.minutes >= 13 * 60 && ht.minutes <= 16 * 60)
    ) {
      return { open: true, label: '港股盘中', sessionKind: 'LIVE' };
    }
    if (ht.minutes > 12 * 60 && ht.minutes < 13 * 60) {
      return { open: false, label: '港股午休', sessionKind: 'CLOSED' };
    }
    return { open: false, label: '港股收盘', sessionKind: 'CLOSED' };
  }
  if (market === 'US') {
    const et = getTzClock('America/New_York', now);
    if (et.weekday === 0 || et.weekday === 6) {
      return { open: false, label: '周末休市', sessionKind: 'CLOSED' };
    }
    if (et.minutes >= 9 * 60 + 30 && et.minutes < 16 * 60) {
      return { open: true, label: '美股盘中', sessionKind: 'LIVE' };
    }
    if (et.minutes >= 4 * 60 && et.minutes < 9 * 60 + 30) {
      return { open: true, label: '盘前联动', sessionKind: 'EXTENDED' };
    }
    if (et.minutes >= 16 * 60 && et.minutes < 20 * 60) {
      return { open: true, label: '盘后交易', sessionKind: 'EXTENDED' };
    }
    return { open: false, label: '美股休市', sessionKind: 'CLOSED' };
  }
  if (market === 'JP') {
    const jt = getTzClock('Asia/Tokyo', now);
    if (jt.weekday === 0 || jt.weekday === 6) return { open: false, label: '周末休市', sessionKind: 'CLOSED' };
    if (
      (jt.minutes >= 9 * 60 && jt.minutes <= 11 * 60 + 30) ||
      (jt.minutes >= 12 * 60 + 30 && jt.minutes <= 15 * 60 + 30)
    ) {
      return { open: true, label: '东证盘中', sessionKind: 'LIVE' };
    }
    return { open: false, label: '东证收盘', sessionKind: 'CLOSED' };
  }
  if (market === 'KR') {
    const kt = getTzClock('Asia/Seoul', now);
    if (kt.weekday === 0 || kt.weekday === 6) return { open: false, label: '周末休市', sessionKind: 'CLOSED' };
    if (kt.minutes >= 9 * 60 && kt.minutes <= 15 * 60 + 30) {
      return { open: true, label: '韩交所盘中', sessionKind: 'LIVE' };
    }
    return { open: false, label: '韩股收盘', sessionKind: 'CLOSED' };
  }
  // TW: 09:00 - 13:30 Asia/Taipei
  const tt = getTzClock('Asia/Taipei', now);
  if (tt.weekday === 0 || tt.weekday === 6) return { open: false, label: '周末休市', sessionKind: 'CLOSED' };
  if (tt.minutes >= 9 * 60 && tt.minutes <= 13 * 60 + 30) {
    return { open: true, label: '台股盘中', sessionKind: 'LIVE' };
  }
  return { open: false, label: '台股收盘', sessionKind: 'CLOSED' };
}

export function formatNativePrice(price: number, currency: InstrumentCurrency, decimals = 2): string {
  const prefix =
    currency === 'HKD'
      ? 'HK$'
      : currency === 'JPY'
        ? '¥'
        : currency === 'KRW'
          ? '₩'
          : currency === 'TWD'
            ? 'NT$'
            : currency === 'USDT'
              ? '$'
              : '$';
  if (!Number.isFinite(price)) return '--';
  return `${prefix}${price.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(decimals, 2),
    maximumFractionDigits: decimals,
  })}`;
}
