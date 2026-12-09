import type { MarketUnlockAlertItem } from './four-camp-warroom';
import { registerServerCacheClearer } from './server-cache-registry';

interface EmMarketLiftRow {
  SECURITY_CODE?: string;
  SECURITY_NAME_ABBR?: string;
  FREE_DATE?: string;
  FREE_MARKET_CAP?: number;
  FREE_RATIO?: number;
  SHARE_TYPE?: string;
}

export interface MarketUnlocksPayload {
  items: MarketUnlockAlertItem[];
  updatedAt: string;
  degraded?: boolean;
}

export interface UnlockBlackoutCheck {
  blocked: boolean;
  reason: string | null;
  alert: MarketUnlockAlertItem | null;
}

const unlockCacheKey = '__marketUnlocksCache__' as const;

registerServerCacheClearer('api-market-unlocks', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g[unlockCacheKey];
});

function toTsCode(code: string): string {
  const clean = code.trim();
  if (clean.startsWith('6')) return `${clean}.SH`;
  if (clean.startsWith('8') || clean.startsWith('4') || clean.startsWith('92')) {
    return `${clean}.BJ`;
  }
  return `${clean}.SZ`;
}

function fmtDateYmd(ms: number): string {
  const d = new Date(ms + 8 * 3600_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Pure pre-trade blackout check for A-share restricted-share lock-up expiry.
 * Blocks new entries when a major unlock (ratio >= 5%, or mv >= 15亿, or mv >= 5亿 & ratio >= 3%)
 * falls within [-3, +14] calendar days of today.
 */
export function checkStockUnlockBlackout(
  tsCode: string,
  unlocks: MarketUnlockAlertItem[]
): UnlockBlackoutCheck {
  if (!tsCode || !Array.isArray(unlocks) || unlocks.length === 0) {
    return { blocked: false, reason: null, alert: null };
  }
  const norm = tsCode.trim().toUpperCase();
  const codeOnly = norm.split('.')[0];

  const match = unlocks.find((u) => {
    const uNorm = u.tsCode.trim().toUpperCase();
    const uCode = uNorm.split('.')[0];
    if (uNorm !== norm && uCode !== codeOnly) return false;
    if (u.daysFromToday < -3 || u.daysFromToday > 14) return false;
    const ratio = u.ratioOfFloatPct ?? 0;
    const mv = u.unlockMarketCapYi ?? 0;
    return u.severity === 'HIGH' || ratio >= 5 || mv >= 15 || (mv >= 5 && ratio >= 3);
  });

  if (!match) {
    return { blocked: false, reason: null, alert: null };
  }

  const timing =
    match.daysFromToday <= 0
      ? `刚解禁(${match.unlockDate})`
      : `${match.daysFromToday}日后(${match.unlockDate})解禁`;
  const ratioStr =
    typeof match.ratioOfFloatPct === 'number' ? `占流通盘${match.ratioOfFloatPct.toFixed(1)}%` : '';
  return {
    blocked: true,
    reason: `限售股解禁排雷拦截：${match.name} ${timing} ${match.unlockMarketCapYi.toFixed(1)}亿${ratioStr ? `(${ratioStr})` : ''} [${match.shareType}]，禁止新开仓`,
    alert: match,
  };
}

/**
 * Fetches and caches real A-share restricted-share lock-up expiry schedule (-14d to +21d)
 * from public Eastmoney DataCenter RPT_LIFT_STAGE.
 */
export async function fetchMarketUnlockAlerts(forceRefresh = false): Promise<MarketUnlocksPayload> {
  const g = globalThis as unknown as Record<
    string,
    { expiresAt: number; payload: MarketUnlocksPayload } | undefined
  >;
  const cached = g[unlockCacheKey];
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached.payload;
  }

  try {
    const nowMs = Date.now();
    const startStr = fmtDateYmd(nowMs - 14 * 86_400_000);
    const endStr = fmtDateYmd(nowMs + 21 * 86_400_000);
    const filter = `(FREE_DATE>='${startStr}')(FREE_DATE<='${endStr}')`;
    const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_LIFT_STAGE&columns=SECURITY_CODE,SECURITY_NAME_ABBR,FREE_DATE,FREE_MARKET_CAP,FREE_RATIO,SHARE_TYPE&filter=${encodeURIComponent(
      filter
    )}&pageSize=40&sortColumns=FREE_MARKET_CAP&sortTypes=-1`;

    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://data.eastmoney.com/',
      },
      signal: AbortSignal.timeout(5500),
    });

    if (!res.ok) {
      throw new Error(`Eastmoney unlock feed HTTP ${res.status}`);
    }

    const json = (await res.json()) as { result?: { data?: EmMarketLiftRow[] } };
    const rows = json?.result?.data ?? [];
    const seen = new Set<string>();
    const items: MarketUnlockAlertItem[] = [];

    for (const r of rows) {
      const code = String(r.SECURITY_CODE ?? '').trim();
      const name = String(r.SECURITY_NAME_ABBR ?? '').trim();
      const unlockDate = String(r.FREE_DATE ?? '').slice(0, 10);
      if (!/^\d{6}$/.test(code) || !name || !unlockDate) continue;
      const key = `${code}-${unlockDate}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const mvYi = Number(((Number(r.FREE_MARKET_CAP) || 0) / 1e8).toFixed(2));
      if (mvYi < 1.0) continue;

      const rawRatio = Number(r.FREE_RATIO);
      const ratioPct =
        Number.isFinite(rawRatio) && rawRatio > 0
          ? Number((rawRatio <= 1 ? rawRatio * 100 : rawRatio).toFixed(2))
          : null;
      const dtMs = Date.parse(unlockDate);
      const daysFromToday = Number.isFinite(dtMs)
        ? Math.round((dtMs - nowMs) / 86_400_000)
        : 0;
      const status: MarketUnlockAlertItem['status'] =
        daysFromToday <= 0 ? 'EXPIRED_RECENT' : 'UPCOMING_SOON';
      const severity: MarketUnlockAlertItem['severity'] =
        mvYi >= 15 || (ratioPct !== null && ratioPct >= 5) ? 'HIGH' : 'MEDIUM';

      items.push({
        tsCode: toTsCode(code),
        name,
        unlockDate,
        daysFromToday,
        shareType: String(r.SHARE_TYPE ?? '限售股').trim() || '限售股',
        unlockMarketCapYi: mvYi,
        ratioOfFloatPct: ratioPct,
        status,
        severity,
      });
      if (items.length >= 24) break;
    }

    const payload: MarketUnlocksPayload = {
      items,
      updatedAt: new Date().toISOString(),
    };

    g[unlockCacheKey] = {
      expiresAt: Date.now() + 600_000,
      payload,
    };

    return payload;
  } catch {
    if (cached?.payload) {
      return cached.payload;
    }
    return {
      items: [],
      updatedAt: new Date().toISOString(),
      degraded: true,
    };
  }
}
