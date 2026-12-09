import { withTenantRoute } from '@/lib/tenant-route';
import http from 'http';
import { NextRequest, NextResponse } from 'next/server';

export interface WatchlistQuoteItem {
  tsCode: string;
  code: string;
  name: string;
  price: number;
  changePct: number;
  mainNetYi: number | null;
  superLargeYi: number | null;
  mainNetPct: number | null;
}

function httpGetJson<T>(url: string): Promise<T | null> {
  return new Promise((resolve) => {
    const req = http.get(
      url,
      {
        timeout: 5000,
        headers: {
          Referer: 'http://quote.eastmoney.com/',
          'User-Agent': 'Mozilla/5.0',
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')) as T);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

function tsCodeToSecid(tsCode: string): string | null {
  const m = tsCode.trim().toUpperCase().match(/^(\d{6})\.(SH|SZ|BJ)$/);
  if (!m) return null;
  const market = m[2] === 'SH' ? '1' : '0';
  return `${market}.${m[1]}`;
}

function safeNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

async function handleGET(req: NextRequest) {
  const codesParam = req.nextUrl.searchParams.get('codes') ?? '';
  const tsCodes = codesParam
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^\d{6}\.(SH|SZ|BJ)$/.test(s))
    .slice(0, 20);

  if (tsCodes.length === 0) {
    return NextResponse.json({ items: [] });
  }

  const secids = tsCodes
    .map(tsCodeToSecid)
    .filter((s): s is string => Boolean(s))
    .join(',');

  if (!secids) {
    return NextResponse.json({ items: [] });
  }

  const url = `http://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&secids=${secids}&fields=f12,f13,f14,f2,f3,f62,f66,f184`;
  const json = await httpGetJson<{
    data?: {
      diff?: {
        f12?: string;
        f13?: number;
        f14?: string;
        f2?: number | string;
        f3?: number | string;
        f62?: number | string;
        f66?: number | string;
        f184?: number | string;
      }[];
    };
  }>(url);

  const rawDiff = json?.data?.diff ?? [];
  const items: WatchlistQuoteItem[] = [];

  for (const row of rawDiff) {
    const code = String(row.f12 ?? '');
    if (!code) continue;
    const suffix =
      row.f13 === 1
        ? 'SH'
        : code.startsWith('8') || code.startsWith('4') || code.startsWith('92')
          ? 'BJ'
          : 'SZ';
    const tsCode = `${code}.${suffix}`;
    const price = safeNum(row.f2) ?? 0;
    const changePct = safeNum(row.f3) ?? 0;
    const mainRaw = safeNum(row.f62);
    const superRaw = safeNum(row.f66);
    const pctRaw = safeNum(row.f184);

    items.push({
      tsCode,
      code,
      name: String(row.f14 ?? code),
      price,
      changePct,
      mainNetYi: mainRaw !== null ? Number((mainRaw / 1e8).toFixed(2)) : null,
      superLargeYi: superRaw !== null ? Number((superRaw / 1e8).toFixed(2)) : null,
      mainNetPct: pctRaw !== null ? Number(pctRaw.toFixed(2)) : null,
    });
  }

  // Keep user's saved watchlist order
  const orderMap = new Map(tsCodes.map((c, idx) => [c, idx]));
  items.sort((a, b) => (orderMap.get(a.tsCode) ?? 999) - (orderMap.get(b.tsCode) ?? 999));

  return NextResponse.json({ items });
}

export const GET = withTenantRoute(handleGET);
