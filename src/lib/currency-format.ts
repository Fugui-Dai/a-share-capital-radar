import type { AllMarketTabId, InstrumentCurrency } from './global-markets';
import type { GlobalFxRates } from './global-paper-types';

export type MarketCurrencyCode = 'CNY' | 'HKD' | 'USD' | 'JPY' | 'KRW' | 'TWD';

export interface MarketCurrencyMeta {
  market: AllMarketTabId;
  code: MarketCurrencyCode;
  symbol: string;
  label: string;
  shortLabel: string;
  decimals: number;
  compactStyle: 'zh_wan' | 'intl_k';
  fxKey: keyof Pick<
    GlobalFxRates,
    'HKD_CNY' | 'USD_CNY' | 'JPY_CNY' | 'KRW_CNY' | 'TWD_CNY' | 'USDT_CNY'
  > | null;
  fallbackFxToCny: number;
  /** Default quick deposit presets in native currency units */
  depositPresetsNative: number[];
}

export const MARKET_CURRENCY_META: Record<AllMarketTabId, MarketCurrencyMeta> = {
  A: {
    market: 'A',
    code: 'CNY',
    symbol: '¥',
    label: '人民币 (CNY)',
    shortLabel: 'CNY',
    decimals: 2,
    compactStyle: 'zh_wan',
    fxKey: null,
    fallbackFxToCny: 1,
    depositPresetsNative: [100_000, 500_000, 1_000_000, 5_000_000],
  },
  HK: {
    market: 'HK',
    code: 'HKD',
    symbol: 'HK$',
    label: '港币 (HKD)',
    shortLabel: 'HKD',
    decimals: 2,
    compactStyle: 'zh_wan',
    fxKey: 'HKD_CNY',
    fallbackFxToCny: 0.92,
    depositPresetsNative: [100_000, 500_000, 1_000_000, 5_000_000],
  },
  US: {
    market: 'US',
    code: 'USD',
    symbol: '$',
    label: '美元 (USD)',
    shortLabel: 'USD',
    decimals: 2,
    compactStyle: 'intl_k',
    fxKey: 'USD_CNY',
    fallbackFxToCny: 7.25,
    depositPresetsNative: [10_000, 50_000, 100_000, 500_000],
  },
  CRYPTO: {
    market: 'CRYPTO',
    code: 'USD',
    symbol: '$',
    label: '美元 (USD/USDT)',
    shortLabel: 'USD',
    decimals: 2,
    compactStyle: 'intl_k',
    fxKey: 'USDT_CNY',
    fallbackFxToCny: 7.25,
    depositPresetsNative: [10_000, 50_000, 100_000, 500_000],
  },
  JP: {
    market: 'JP',
    code: 'JPY',
    symbol: 'JP¥',
    label: '日元 (JPY)',
    shortLabel: 'JPY',
    decimals: 0,
    compactStyle: 'zh_wan',
    fxKey: 'JPY_CNY',
    fallbackFxToCny: 0.048,
    depositPresetsNative: [1_000_000, 5_000_000, 10_000_000, 50_000_000],
  },
  KR: {
    market: 'KR',
    code: 'KRW',
    symbol: '₩',
    label: '韩元 (KRW)',
    shortLabel: 'KRW',
    decimals: 0,
    compactStyle: 'zh_wan',
    fxKey: 'KRW_CNY',
    fallbackFxToCny: 0.0052,
    depositPresetsNative: [10_000_000, 50_000_000, 100_000_000, 500_000_000],
  },
  TW: {
    market: 'TW',
    code: 'TWD',
    symbol: 'NT$',
    label: '新台币 (TWD)',
    shortLabel: 'TWD',
    decimals: 0,
    compactStyle: 'zh_wan',
    fxKey: 'TWD_CNY',
    fallbackFxToCny: 0.225,
    depositPresetsNative: [500_000, 1_000_000, 5_000_000, 10_000_000],
  },
  FUT: {
    market: 'FUT',
    code: 'USD',
    symbol: '$',
    label: '美元 (USD)',
    shortLabel: 'USD',
    decimals: 2,
    compactStyle: 'intl_k',
    fxKey: 'USD_CNY',
    fallbackFxToCny: 7.25,
    depositPresetsNative: [10_000, 50_000, 100_000, 500_000],
  },
};

export function getCurrencySymbolByCode(
  currency: InstrumentCurrency | MarketCurrencyCode | string | undefined
): string {
  switch (currency) {
    case 'CNY':
    case 'RMB':
      return '¥';
    case 'HKD':
      return 'HK$';
    case 'USD':
    case 'USDT':
      return '$';
    case 'JPY':
      return 'JP¥';
    case 'KRW':
      return '₩';
    case 'TWD':
      return 'NT$';
    default:
      return '¥';
  }
}

/**
 * Returns how many CNY equals 1 unit of the given market's native settlement currency.
 */
export function getMarketFxToCny(
  market: AllMarketTabId,
  fx?: GlobalFxRates | null
): number {
  const meta = MARKET_CURRENCY_META[market];
  if (!meta.fxKey) return 1;
  const live = fx?.[meta.fxKey];
  if (typeof live === 'number' && Number.isFinite(live) && live > 0) {
    return live;
  }
  return meta.fallbackFxToCny;
}

/** Convert an RMB ledger value into the market's native settlement currency. */
export function rmbToMarketNative(
  amountRmb: number,
  market: AllMarketTabId,
  fx?: GlobalFxRates | null
): number {
  if (!Number.isFinite(amountRmb)) return 0;
  if (market === 'A') return amountRmb;
  const rate = getMarketFxToCny(market, fx);
  return rate > 0 ? amountRmb / rate : amountRmb;
}

/** Convert a native currency amount into RMB for backend ledger submission. */
export function marketNativeToRmb(
  amountNative: number,
  market: AllMarketTabId,
  fx?: GlobalFxRates | null
): number {
  if (!Number.isFinite(amountNative)) return 0;
  if (market === 'A') return amountNative;
  const rate = getMarketFxToCny(market, fx);
  return amountNative * rate;
}

/** Format a native currency value directly (no FX conversion). */
export function formatNativeMoney(
  amountNative: number,
  market: AllMarketTabId,
  opts?: { compact?: boolean; signed?: boolean; showCode?: boolean }
): string {
  const meta = MARKET_CURRENCY_META[market];
  const compact = opts?.compact ?? false;
  const signed = opts?.signed ?? false;
  const showCode = opts?.showCode ?? false;
  const safe = Number.isFinite(amountNative) ? amountNative : 0;
  const abs = Math.abs(safe);
  const sign = safe < 0 ? '-' : signed && safe > 0 ? '+' : '';
  const suffix = showCode ? ` ${meta.shortLabel}` : '';

  if (compact) {
    if (meta.compactStyle === 'intl_k') {
      if (abs >= 1e9) return `${sign}${meta.symbol}${(abs / 1e9).toFixed(2)}B${suffix}`;
      if (abs >= 1e6) return `${sign}${meta.symbol}${(abs / 1e6).toFixed(2)}M${suffix}`;
      if (abs >= 1e4) return `${sign}${meta.symbol}${(abs / 1e3).toFixed(1)}K${suffix}`;
      return `${sign}${meta.symbol}${Math.round(abs).toLocaleString('en-US')}${suffix}`;
    }
    if (abs >= 1e8) return `${sign}${meta.symbol}${(abs / 1e8).toFixed(2)}亿${suffix}`;
    if (abs >= 1e4) return `${sign}${meta.symbol}${(abs / 1e4).toFixed(1)}万${suffix}`;
    return `${sign}${meta.symbol}${Math.round(abs).toLocaleString('zh-CN')}${suffix}`;
  }

  const locale = meta.compactStyle === 'intl_k' ? 'en-US' : 'zh-CN';
  const rounded = meta.decimals === 0 ? Math.round(abs) : Math.round(abs);
  return `${sign}${meta.symbol}${rounded.toLocaleString(locale)}${suffix}`;
}

/**
 * Format an RMB ledger value in the selected market's native settlement currency.
 */
export function formatRmbAsMarketNative(
  amountRmb: number,
  market: AllMarketTabId,
  fx?: GlobalFxRates | null,
  opts?: { compact?: boolean; signed?: boolean; showCode?: boolean }
): string {
  const nativeVal = rmbToMarketNative(amountRmb, market, fx);
  return formatNativeMoney(nativeVal, market, opts);
}

/** Format an instrument price with its own currency symbol. */
export function formatInstrumentPriceWithSymbol(
  price: number,
  currency: InstrumentCurrency | MarketCurrencyCode | string | undefined,
  decimals = 2
): string {
  if (!Number.isFinite(price)) return '--';
  const sym = getCurrencySymbolByCode(currency);
  const d = Math.max(0, Math.min(6, decimals));
  return `${sym}${price.toLocaleString('en-US', {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  })}`;
}
