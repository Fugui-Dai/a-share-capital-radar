import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextResponse } from 'next/server';
import { getBeijingDateString } from '@/lib/eastmoney-etf';
import { codeToTsCode } from '@/lib/market-utils';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';

export interface IpoCalendarItem {
  id: string;
  kind: 'stock' | 'bond';
  code: string;
  tsCode: string;
  name: string;
  applyCode: string;
  applyDate: string | null;
  listingDate: string | null;
  issuePrice: number | null;
  issuePe: number | null;
  industryPe: number | null;
  topApplyMarketCapWan: number | null;
  market: string;
  status: 'apply_today' | 'list_today' | 'upcoming_apply' | 'upcoming_list' | 'recent_list';
  statusLabel: string;
}

export interface IpoCalendarPayload {
  updatedAt: string;
  today: string;
  todayApplyCount: number;
  todayListCount: number;
  items: IpoCalendarItem[];
  degraded?: boolean;
}

let ipoCache: {
  expiresAt: number;
  payload: IpoCalendarPayload | null;
} = {
  expiresAt: 0,
  payload: null,
};

registerServerCacheClearer('api-market-ipo', () => {
  ipoCache = { expiresAt: 0, payload: null };
});

function shortDate(val: unknown): string | null {
  const s = String(val ?? '').trim();
  if (!s || s === 'null' || s === 'undefined') return null;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function daysBetween(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00+08:00`);
  const tb = Date.parse(`${b}T00:00:00+08:00`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 999;
  return Math.round((ta - tb) / 86400000);
}

function classifyStatus(
  today: string,
  applyDate: string | null,
  listingDate: string | null
): { status: IpoCalendarItem['status']; statusLabel: string } | null {
  if (applyDate === today) {
    return { status: 'apply_today', statusLabel: '今日申购' };
  }
  if (listingDate === today) {
    return { status: 'list_today', statusLabel: '今日上市' };
  }
  if (applyDate && applyDate > today && daysBetween(applyDate, today) <= 30) {
    return { status: 'upcoming_apply', statusLabel: '即将申购' };
  }
  if (listingDate && listingDate > today && daysBetween(listingDate, today) <= 30) {
    return { status: 'upcoming_list', statusLabel: '即将上市' };
  }
  if (listingDate && listingDate < today && daysBetween(today, listingDate) <= 14) {
    return { status: 'recent_list', statusLabel: '近期上市' };
  }
  if (
    applyDate &&
    applyDate < today &&
    (!listingDate || listingDate > today) &&
    daysBetween(today, applyDate) <= 45
  ) {
    return { status: 'recent_list', statusLabel: '待上市' };
  }
  return null;
}

const STATUS_ORDER: Record<IpoCalendarItem['status'], number> = {
  apply_today: 0,
  list_today: 1,
  upcoming_apply: 2,
  upcoming_list: 3,
  recent_list: 4,
};

async function handleGET() {
  await connection();
  const now = Date.now();
  const today = getBeijingDateString();
  if (
    now < ipoCache.expiresAt &&
    ipoCache.payload &&
    ipoCache.payload.today === today
  ) {
    return NextResponse.json(ipoCache.payload);
  }

  try {
    const [stockApplyRes, stockListRes, bondRes, bondListRes] = await Promise.all([
      fetch(
        'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_APP_IPOAPPLY&columns=SECUCODE,SECURITY_CODE,SECURITY_NAME,APPLY_CODE,APPLY_DATE,LISTING_DATE,ISSUE_PRICE,AFTER_ISSUE_PE,INDUSTRY_PE_NEW,TOP_APPLY_MARKETCAP,TRADE_MARKET&sortColumns=APPLY_DATE&sortTypes=-1&pageNumber=1&pageSize=50',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://data.eastmoney.com/',
          },
          signal: AbortSignal.timeout(6500),
        }
      ).catch(() => null),
      fetch(
        'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_APP_IPOAPPLY&columns=SECUCODE,SECURITY_CODE,SECURITY_NAME,APPLY_CODE,APPLY_DATE,LISTING_DATE,ISSUE_PRICE,AFTER_ISSUE_PE,INDUSTRY_PE_NEW,TOP_APPLY_MARKETCAP,TRADE_MARKET&sortColumns=LISTING_DATE&sortTypes=-1&pageNumber=1&pageSize=50',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://data.eastmoney.com/',
          },
          signal: AbortSignal.timeout(6500),
        }
      ).catch(() => null),
      fetch(
        'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BOND_CB_LIST&columns=SECURITY_CODE,SECURITY_NAME_ABBR,PUBLIC_START_DATE,LISTING_DATE,TRADE_MARKET&sortColumns=PUBLIC_START_DATE&sortTypes=-1&pageNumber=1&pageSize=50',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://data.eastmoney.com/',
          },
          signal: AbortSignal.timeout(6500),
        }
      ).catch(() => null),
      fetch(
        'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BOND_CB_LIST&columns=SECURITY_CODE,SECURITY_NAME_ABBR,PUBLIC_START_DATE,LISTING_DATE,TRADE_MARKET&sortColumns=LISTING_DATE&sortTypes=-1&pageNumber=1&pageSize=50',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://data.eastmoney.com/',
          },
          signal: AbortSignal.timeout(6500),
        }
      ).catch(() => null),
    ]);

    const itemMap = new Map<string, IpoCalendarItem>();

    const parseStocks = async (res: Response | null) => {
      if (!res || !res.ok) return;
      const json = (await res.json().catch(() => null)) as {
        result?: { data?: Record<string, unknown>[] };
      } | null;
      for (const row of json?.result?.data ?? []) {
        const code = String(row.SECURITY_CODE || '').trim();
        const name = String(row.SECURITY_NAME || '').trim();
        if (!code || !name) continue;
        const applyDate = shortDate(row.APPLY_DATE);
        const listingDate = shortDate(row.LISTING_DATE);
        const cls = classifyStatus(today, applyDate, listingDate);
        if (!cls) continue;

        const tsCode = String(row.SECUCODE || '').trim() || codeToTsCode(code);
        const issuePrice = Number(row.ISSUE_PRICE);
        const issuePe = Number(row.AFTER_ISSUE_PE);
        const industryPe = Number(row.INDUSTRY_PE_NEW);
        const topCap = Number(row.TOP_APPLY_MARKETCAP);

        itemMap.set(`stock-${code}`, {
          id: `stock-${code}`,
          kind: 'stock',
          code,
          tsCode,
          name,
          applyCode: String(row.APPLY_CODE || code),
          applyDate,
          listingDate,
          issuePrice: Number.isFinite(issuePrice) && issuePrice > 0 ? issuePrice : null,
          issuePe: Number.isFinite(issuePe) && issuePe > 0 ? issuePe : null,
          industryPe: Number.isFinite(industryPe) && industryPe > 0 ? industryPe : null,
          topApplyMarketCapWan:
            Number.isFinite(topCap) && topCap > 0 ? topCap : null,
          market: String(row.TRADE_MARKET || '').replace('证券交易所', ''),
          status: cls.status,
          statusLabel: cls.statusLabel,
        });
      }
    };

    await Promise.all([parseStocks(stockApplyRes), parseStocks(stockListRes)]);

    const parseBonds = async (res: Response | null) => {
      if (!res || !res.ok) return;
      const json = (await res.json().catch(() => null)) as {
        result?: { data?: Record<string, unknown>[] };
      } | null;
      for (const row of json?.result?.data ?? []) {
        const code = String(row.SECURITY_CODE || '').trim();
        const name = String(row.SECURITY_NAME_ABBR || '').trim();
        if (!code || !name) continue;
        const applyDate = shortDate(row.PUBLIC_START_DATE);
        const listingDate = shortDate(row.LISTING_DATE);
        const cls = classifyStatus(today, applyDate, listingDate);
        if (!cls) continue;

        itemMap.set(`bond-${code}`, {
          id: `bond-${code}`,
          kind: 'bond',
          code,
          tsCode: code,
          name,
          applyCode: code,
          applyDate,
          listingDate,
          issuePrice: 100,
          issuePe: null,
          industryPe: null,
          topApplyMarketCapWan: null,
          market: '可转债',
          status: cls.status,
          statusLabel: cls.statusLabel,
        });
      }
    };

    await Promise.all([parseBonds(bondRes), parseBonds(bondListRes)]);

    const items = Array.from(itemMap.values()).sort((a, b) => {
      const d = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      if (d !== 0) return d;
      const dateA = a.applyDate ?? a.listingDate ?? '';
      const dateB = b.applyDate ?? b.listingDate ?? '';
      return dateA.localeCompare(dateB);
    });

    const allFailed = !stockApplyRes && !stockListRes && !bondRes && !bondListRes;
    if (allFailed && ipoCache.payload) {
      return NextResponse.json({ ...ipoCache.payload, degraded: true });
    }

    const payload: IpoCalendarPayload = {
      updatedAt: new Date().toISOString(),
      today,
      todayApplyCount: items.filter((i) => i.status === 'apply_today').length,
      todayListCount: items.filter((i) => i.status === 'list_today').length,
      items,
      ...(allFailed ? { degraded: true } : {}),
    };

    if (items.length > 0) {
      ipoCache = { expiresAt: now + 10 * 60 * 1000, payload };
    }
    return NextResponse.json(payload);
  } catch {
    if (ipoCache.payload) {
      return NextResponse.json({ ...ipoCache.payload, degraded: true });
    }
    return NextResponse.json({
      updatedAt: new Date().toISOString(),
      today,
      todayApplyCount: 0,
      todayListCount: 0,
      items: [],
      degraded: true,
    });
  }
}

export const GET = withTenantRoute(handleGET);
