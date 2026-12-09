import { withTenantRoute } from '@/lib/tenant-route';
import http from 'http';
import { NextRequest, NextResponse } from 'next/server';

export interface StockSearchResultItem {
  code: string;
  tsCode: string;
  name: string;
  marketLabel: string;
  pinYin: string;
}

interface EastmoneySuggestRow {
  Code?: string;
  Name?: string;
  PinYin?: string;
  Classify?: string;
  MktNum?: string;
  SecurityTypeName?: string;
}

function httpGetJson<T>(url: string): Promise<T | null> {
  return new Promise((resolve) => {
    const req = http.get(
      url,
      {
        timeout: 4500,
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

function toTsCode(code: string, mktNum?: string, typeName?: string): string {
  if (mktNum === '1' || typeName?.includes('沪')) return `${code}.SH`;
  if (typeName?.includes('京') || code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) {
    return `${code}.BJ`;
  }
  return `${code}.SZ`;
}

async function handleGET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q')?.trim() ?? '';
  if (!q) {
    return NextResponse.json({ items: [] });
  }

  const url = `http://searchapi.eastmoney.com/api/suggest/get?input=${encodeURIComponent(
    q
  )}&type=14&count=12`;

  const json = await httpGetJson<{
    QuotationCodeTable?: { Data?: EastmoneySuggestRow[] };
  }>(url);

  const rawList = json?.QuotationCodeTable?.Data ?? [];
  const seen = new Set<string>();
  const items: StockSearchResultItem[] = [];

  for (const row of rawList) {
    if (row.Classify !== 'AStock' || !row.Code || !row.Name) continue;
    const code = String(row.Code).trim();
    if (!/^\d{6}$/.test(code)) continue;
    const tsCode = toTsCode(code, row.MktNum, row.SecurityTypeName);
    if (seen.has(tsCode)) continue;
    seen.add(tsCode);
    items.push({
      code,
      tsCode,
      name: String(row.Name).trim(),
      marketLabel: String(row.SecurityTypeName || (tsCode.endsWith('.SH') ? '沪A' : '深A')),
      pinYin: String(row.PinYin || '').trim(),
    });
    if (items.length >= 8) break;
  }

  return NextResponse.json({ items });
}

export const GET = withTenantRoute(handleGET);
