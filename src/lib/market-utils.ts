import { isAShareTradingSession } from './ashare-time';

/**
 * Convert a 6-digit A-share code to standard TS code (e.g., 600519 -> 600519.SH).
 */
export function codeToTsCode(code6: string): string {
  const c = code6.trim();
  if (c.startsWith('8') || c.startsWith('4') || c.startsWith('92')) {
    return `${c}.BJ`;
  }
  if (c.startsWith('6') || c.startsWith('5') || c.startsWith('9')) {
    return `${c}.SH`;
  }
  return `${c}.SZ`;
}

/**
 * Normalize raw user input (6-digit or 600519.SH) into standard TS code or null.
 */
export function normalizeWatchCode(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  if (/^\d{6}\.(SH|SZ|BJ)$/.test(s)) return s;
  const m = s.match(/^(\d{6})$/);
  if (!m) return null;
  return codeToTsCode(m[1]);
}

/**
 * Smart precision formatter for monetary values in 亿元.
 * Never rounds a non-zero value down to "0亿":
 * - |val| >= 100 -> integer (e.g. "128亿")
 * - 1 <= |val| < 100 -> 1 decimal (e.g. "22.4亿")
 * - 0.01 <= |val| < 1 -> 2 decimals (e.g. "0.38亿")
 * - 0 < |val| < 0.01 -> 万元 (e.g. "45万")
 */
export function formatYiSmart(val: number): string {
  const abs = Math.abs(val);
  if (abs === 0 || !Number.isFinite(abs)) return '0亿';
  if (abs >= 100) return `${Math.round(abs)}亿`;
  if (abs >= 1) return `${Number(abs.toFixed(1))}亿`;
  if (abs >= 0.01) return `${Number(abs.toFixed(2))}亿`;
  const wan = Math.round(abs * 10000);
  return wan > 0 ? `${wan}万` : '0亿';
}

/**
 * Signed version of formatYiSmart with directional arrow (↑ / ↓).
 */
export function formatArrowYiSmart(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '0亿';
  const arrow = val > 0 ? '↑' : '↓';
  return `${arrow}${formatYiSmart(val)}`;
}

/**
 * Format signed monetary value in 亿元 with directional arrow (↑ / ↓).
 */
export function formatArrowYi(val: number, digits = 2): string {
  const arrow = val >= 0 ? '↑' : '↓';
  return `${arrow}${Math.abs(val).toFixed(digits)}亿`;
}

/**
 * Format signed percentage with directional arrow (↑ / ↓).
 */
export function formatArrowPct(val: number, digits = 2): string {
  const arrow = val > 0 ? '↑' : val < 0 ? '↓' : '';
  return `${arrow}${Math.abs(val).toFixed(digits)}%`;
}

/**
 * Dynamic server-side cache TTL: ultra-fresh during A-share trading sessions,
 * conservative during off-hours to avoid wasting upstream quota.
 */
export function getDynamicCacheTtlMs(
  inSessionMs: number,
  offHoursMs: number
): number {
  return isAShareTradingSession() ? inSessionMs : offHoursMs;
}

/**
 * Determine whether an IPO item is already listed A-share stock that supports deep stock modal.
 * Uses server-provided `today` (YYYY-MM-DD) to stay pure under Next.js cacheComponents.
 */
export function isIpoTradableStock(
  item: { kind: 'stock' | 'bond'; status: string; listingDate: string | null },
  today?: string | null
): boolean {
  if (item.kind !== 'stock') return false;
  if (item.status === 'list_today') return true;
  if (item.listingDate && today && item.listingDate <= today) return true;
  return false;
}

/**
 * Official Eastmoney detail page for unlisted IPO stocks or convertible bonds.
 */
export function getIpoExternalUrl(item: {
  kind: 'stock' | 'bond';
  code: string;
}): string {
  return item.kind === 'bond'
    ? `https://data.eastmoney.com/kzz/detail/${item.code}.html`
    : `https://data.eastmoney.com/xg/xg/detail/${item.code}.html`;
}
