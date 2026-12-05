import http from 'http';

export interface LiveQuoteSnapshot {
  tsCode: string;
  code: string;
  name: string;
  price: number;
  changePct: number;
  prevClose: number;
  mainNetYi: number | null;
  superLargeYi: number | null;
  mainNetPct: number | null;
}

export function isEtfTsCode(tsCode: string): boolean {
  const code = tsCode.split('.')[0] ?? '';
  return /^(51|56|58|15|16)/.test(code);
}

export function normalizeToTsCode(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  if (/^\d{6}\.(SH|SZ|BJ)$/.test(s)) return s;
  const pref = s.match(/^(SH|SZ|BJ)(\d{6})$/);
  if (pref) return `${pref[2]}.${pref[1]}`;
  if (/^\d{6}$/.test(s)) {
    if (s.startsWith('8') || s.startsWith('4') || s.startsWith('92')) {
      return `${s}.BJ`;
    }
    if (s.startsWith('6') || s.startsWith('5') || s.startsWith('9')) {
      return `${s}.SH`;
    }
    return `${s}.SZ`;
  }
  return null;
}

export function tsCodeToSecid(tsCode: string): string | null {
  const m = tsCode.trim().toUpperCase().match(/^(\d{6})\.(SH|SZ|BJ)$/);
  if (!m) return null;
  const market = m[2] === 'SH' ? '1' : '0';
  return `${market}.${m[1]}`;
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
          Connection: 'close',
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

function safeNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Batch fetches live price, changePct, prevClose, and main-force inflow from EastMoney
 * for any combination of A-share stocks and broad-based ETFs.
 */
export async function fetchBatchLiveQuotes(
  rawCodes: string[]
): Promise<Map<string, LiveQuoteSnapshot>> {
  const normalized = Array.from(
    new Set(
      rawCodes
        .map(normalizeToTsCode)
        .filter((s): s is string => Boolean(s))
    )
  );

  const map = new Map<string, LiveQuoteSnapshot>();
  if (normalized.length === 0) return map;

  for (let i = 0; i < normalized.length; i += 40) {
    const chunk = normalized.slice(i, i + 40);
    const secids = chunk
      .map(tsCodeToSecid)
      .filter((s): s is string => Boolean(s))
      .join(',');
    if (!secids) continue;

    const url = `http://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&secids=${secids}&fields=f12,f13,f14,f2,f3,f18,f62,f66,f184`;
    const json = await httpGetJson<{
      data?: {
        diff?: {
          f12?: string;
          f13?: number;
          f14?: string;
          f2?: number | string;
          f3?: number | string;
          f18?: number | string;
          f62?: number | string;
          f66?: number | string;
          f184?: number | string;
        }[];
      };
    }>(url);

    for (const row of json?.data?.diff ?? []) {
      const code = String(row.f12 ?? '').trim();
      if (!code) continue;
      const suffix =
        row.f13 === 1
          ? 'SH'
          : code.startsWith('8') || code.startsWith('4') || code.startsWith('92')
            ? 'BJ'
            : 'SZ';
      const tsCode = `${code}.${suffix}`;
      const price = safeNum(row.f2) ?? 0;
      const prevClose = safeNum(row.f18) ?? price;
      const changePct = safeNum(row.f3) ?? 0;
      const mainRaw = safeNum(row.f62);
      const superRaw = safeNum(row.f66);
      const pctRaw = safeNum(row.f184);

      map.set(tsCode, {
        tsCode,
        code,
        name: String(row.f14 ?? code),
        price,
        changePct,
        prevClose,
        mainNetYi: mainRaw !== null ? Number((mainRaw / 1e8).toFixed(2)) : null,
        superLargeYi: superRaw !== null ? Number((superRaw / 1e8).toFixed(2)) : null,
        mainNetPct: pctRaw !== null ? Number(pctRaw.toFixed(2)) : null,
      });
    }
  }

  return map;
}

export interface DailyTrendCheck {
  tsCode: string;
  barsCount: number;
  lastClose: number;
  ma5: number;
  ma10: number;
  ma20: number;
  ret5dPct: number;
  aboveMa10: boolean;
  aboveMa20: boolean;
  trendOk: boolean;
  note: string;
  hasExplosiveGene60d?: boolean;
  maxSingleDayPct60d?: number;
  range10dPct?: number;
}

function tsCodeToSinaSymbol(tsCode: string): string | null {
  const m = tsCode.trim().toUpperCase().match(/^(\d{6})\.(SH|SZ|BJ)$/);
  if (!m) return null;
  return `${m[2].toLowerCase()}${m[1]}`;
}

/**
 * Fetches ~25 daily bars from Sina to verify MA10 / MA20 structure before entering a position,
 * preventing catching falling knives in structural downtrends.
 */
export async function fetchDailyTrendCheck(
  tsCode: string,
  livePrice?: number
): Promise<DailyTrendCheck | null> {
  const sym = tsCodeToSinaSymbol(tsCode);
  if (!sym || sym.startsWith('bj')) return null;

  const url = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=60`;
  const rows = await httpGetJson<
    Array<{ day?: string; open?: string; high?: string; low?: string; close?: string }>
  >(url);
  if (!Array.isArray(rows) || rows.length < 10) return null;

  const parsedBars = rows
    .map((r) => ({
      high: Number(r?.high),
      low: Number(r?.low),
      close: Number(r?.close),
    }))
    .filter((b) => Number.isFinite(b.close) && b.close > 0);
  const closes = parsedBars.map((b) => b.close);
  if (closes.length < 10) return null;

  const current = livePrice && livePrice > 0 ? livePrice : closes[closes.length - 1];
  const avgLast = (n: number) => {
    const slice = closes.slice(-Math.min(n, closes.length));
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  };

  const ma5 = Number(avgLast(5).toFixed(3));
  const ma10 = Number(avgLast(10).toFixed(3));
  const ma20 = Number(avgLast(20).toFixed(3));
  const ref5 = closes.length >= 6 ? closes[closes.length - 6] : closes[0];
  const ret5dPct = ref5 > 0 ? Number((((current - ref5) / ref5) * 100).toFixed(2)) : 0;

  let maxSingleDayPct60d = 0;
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    if (prev > 0) {
      const chg = ((closes[i] - prev) / prev) * 100;
      if (chg > maxSingleDayPct60d) maxSingleDayPct60d = chg;
    }
  }
  maxSingleDayPct60d = Number(maxSingleDayPct60d.toFixed(1));
  const hasExplosiveGene60d = maxSingleDayPct60d >= 7.5;

  const last10 = parsedBars.slice(-Math.min(10, parsedBars.length));
  const hi10 = Math.max(...last10.map((b) => (b.high > 0 ? b.high : b.close)));
  const lo10 = Math.min(...last10.map((b) => (b.low > 0 ? b.low : b.close)));
  const range10dPct = lo10 > 0 ? Number((((hi10 - lo10) / lo10) * 100).toFixed(1)) : 0;

  const aboveMa10 = current >= ma10 * 0.99;
  const aboveMa20 = current >= ma20 * 0.985;
  const trendOk = aboveMa20 && (aboveMa10 || ma5 >= ma20 * 0.99);

  const note = trendOk
    ? `站稳均线 (MA5=${ma5} / MA20=${ma20} / 5日${ret5dPct >= 0 ? '+' : ''}${ret5dPct}%)`
    : `均线空头压制 (现价${current.toFixed(2)} 弱于 MA20=${ma20} / MA10=${ma10})`;

  return {
    tsCode,
    barsCount: closes.length,
    lastClose: current,
    ma5,
    ma10,
    ma20,
    ret5dPct,
    aboveMa10,
    aboveMa20,
    trendOk,
    note,
    hasExplosiveGene60d,
    maxSingleDayPct60d,
    range10dPct,
  };
}
