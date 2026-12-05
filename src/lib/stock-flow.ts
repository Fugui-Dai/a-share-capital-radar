import { isAShareTradingDay } from './ashare-time';
import { getBeijingDateString } from './eastmoney-etf';
import { HoldingRecord } from './types';

export interface OrderBookLevel {
  price: number;
  lots: number;
}

export interface StockRealtimeQuote {
  tsCode: string;
  name: string;
  price: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  avgPrice: number;
  changePct: number;
  turnoverYi: number;
  turnoverRate: number;
  amplitudePct: number;
  peTtm: number | null;
  pb: number | null;
  circMvYi: number | null;
  totalMvYi: number | null;
  outerVol: number;
  innerVol: number;
  orderBook: {
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
  };
}

export interface StockIntradayVwapPoint {
  time: string;
  price: number;
  vwap: number;
  cumLots: number;
}

export interface StockDailyMainFlowPoint {
  date: string;
  mainNetYi: number;
  superLargeNetYi: number;
  largeNetYi: number;
  mainNetPct: number;
  close: number;
}

export function tsCodeToPrefixSymbol(tsCode: string): string | null {
  const m = tsCode.match(/^(\d{6})\.(SH|SZ|BJ)$/i);
  if (!m) return null;
  const code = m[1];
  const mkt = m[2].toLowerCase();
  if (mkt === 'sh') return `sh${code}`;
  if (mkt === 'sz') return `sz${code}`;
  return `bj${code}`;
}

export function tsCodeToEmSecid(tsCode: string): string | null {
  const m = tsCode.match(/^(\d{6})\.(SH|SZ|BJ)$/i);
  if (!m) return null;
  const mktNum = m[2].toUpperCase() === 'SH' ? '1' : '0';
  return `${mktNum}.${m[1]}`;
}

/**
 * Batch-fetches real-time quotes from Tencent Finance for up to ~60 symbols per request.
 */
export async function fetchBatchStockQuotes(
  tsCodes: string[]
): Promise<Map<string, StockRealtimeQuote>> {
  const result = new Map<string, StockRealtimeQuote>();
  const pairs = tsCodes
    .map((tsCode) => ({ tsCode, sym: tsCodeToPrefixSymbol(tsCode) }))
    .filter((p): p is { tsCode: string; sym: string } => Boolean(p.sym));

  for (let i = 0; i < pairs.length; i += 45) {
    const chunk = pairs.slice(i, i + 45);
    try {
      const q = chunk.map((p) => p.sym).join(',');
      const res = await fetch(`https://qt.gtimg.cn/q=${q}`, {
        cache: 'no-store',
        headers: { Referer: 'https://gu.qq.com/' },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      const text = new TextDecoder('gbk').decode(buf);
      const lines = text.split('\n');
      for (const pair of chunk) {
        const line = lines.find((l) => l.startsWith(`v_${pair.sym}=`));
        if (!line) continue;
        const match = line.match(/="([^"]*)"/);
        if (!match) continue;
        const fields = match[1].split('~');
        if (fields.length < 40) continue;
        const name = fields[1]?.trim() || pair.tsCode;
        const price = Number(fields[3]) || 0;
        const prevClose = Number(fields[4]) || 0;
        const open = Number(fields[5]) || 0;
        const outerVol = Number(fields[7]) || 0;
        const innerVol = Number(fields[8]) || 0;
        const bids: OrderBookLevel[] = [];
        const asks: OrderBookLevel[] = [];
        for (let lv = 0; lv < 5; lv++) {
          const bp = Number(fields[9 + lv * 2]) || 0;
          const bv = Number(fields[10 + lv * 2]) || 0;
          if (bp > 0 || bv > 0) bids.push({ price: bp, lots: bv });
          const ap = Number(fields[19 + lv * 2]) || 0;
          const av = Number(fields[20 + lv * 2]) || 0;
          if (ap > 0 || av > 0) asks.push({ price: ap, lots: av });
        }
        const changePct = Number(fields[32]) || 0;
        const high = Number(fields[33]) || 0;
        const low = Number(fields[34]) || 0;
        const turnoverYi = Number(((Number(fields[37]) || 0) / 10000).toFixed(2));
        const turnoverRate = Number(fields[38]) || 0;
        const peRaw = Number(fields[39]);
        const amplitudePct = Number(fields[43]) || 0;
        const circRaw = Number(fields[44]);
        const totRaw = Number(fields[45]);
        const pbRaw = Number(fields[46]);
        const avgPrice = Number(fields[51]) || 0;

        result.set(pair.tsCode, {
          tsCode: pair.tsCode,
          name,
          price,
          prevClose,
          open,
          high,
          low,
          avgPrice,
          changePct,
          turnoverYi,
          turnoverRate,
          amplitudePct,
          peTtm: Number.isFinite(peRaw) && peRaw > 0 ? peRaw : null,
          pb: Number.isFinite(pbRaw) && pbRaw > 0 ? pbRaw : null,
          circMvYi: Number.isFinite(circRaw) && circRaw > 0 ? circRaw : null,
          totalMvYi: Number.isFinite(totRaw) && totRaw > 0 ? totRaw : null,
          outerVol,
          innerVol,
          orderBook: { bids, asks },
        });
      }
    } catch {
      // Ignore transient network errors for individual chunk
    }
  }
  return result;
}

/**
 * Fetches real 1-minute intraday prices & running VWAP for any A-share stock.
 */
export async function fetchStockIntradayVwap(
  tsCode: string
): Promise<StockIntradayVwapPoint[]> {
  const sym = tsCodeToPrefixSymbol(tsCode);
  if (!sym) return [];
  try {
    const res = await fetch(
      `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${sym}`,
      {
        cache: 'no-store',
        headers: { Referer: 'https://gu.qq.com/' },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Record<string, { data?: { date?: string; data?: string[] } }>;
    };
    const dataDate = String(json?.data?.[sym]?.data?.date ?? '').replace(
      /-/g,
      ''
    );
    const todayYmd = getBeijingDateString().replace(/-/g, '');
    if (isAShareTradingDay() && dataDate && dataDate !== todayYmd) {
      return [];
    }
    const rows = json?.data?.[sym]?.data?.data ?? [];
    const out: StockIntradayVwapPoint[] = [];
    for (let i = 0; i < rows.length; i++) {
      // Compact every 2 minutes if > 140 points for crisp SVG performance
      if (rows.length > 140 && i % 2 === 1 && i !== rows.length - 1) continue;
      const parts = rows[i].split(' ');
      if (parts.length < 4) continue;
      const rawT = parts[0];
      const time =
        rawT.length === 4 ? `${rawT.slice(0, 2)}:${rawT.slice(2, 4)}` : rawT;
      const price = Number(parts[1]) || 0;
      const cumLots = Number(parts[2]) || 0;
      const cumAmt = Number(parts[3]) || 0;
      const vwap =
        cumLots > 0 && cumAmt > 0
          ? Number((cumAmt / (cumLots * 100)).toFixed(3))
          : price;
      if (price > 0) {
        out.push({ time, price, vwap, cumLots });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Fetches real daily main-force & super-large order flow (in Yi RMB) from Eastmoney push2his.
 */
export async function fetchStockDailyMainFlow(
  tsCode: string,
  days = 10
): Promise<StockDailyMainFlowPoint[]> {
  const secid = tsCodeToEmSecid(tsCode);
  if (!secid) return [];
  try {
    const url = `http://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=${days}&klt=101&fields1=f1,f2,f3,f6,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f62,f64&secid=${secid}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: { klines?: string[] } };
    const klines = json?.data?.klines ?? [];
    return klines
      .map((row) => {
        const p = row.split(',');
        return {
          date: p[0] || '',
          mainNetYi: Number(((Number(p[1]) || 0) / 1e8).toFixed(3)),
          largeNetYi: Number(((Number(p[4]) || 0) / 1e8).toFixed(3)),
          superLargeNetYi: Number(((Number(p[5]) || 0) / 1e8).toFixed(3)),
          mainNetPct: Number(p[6]) || 0,
          close: Number(p[8]) || 0,
        };
      })
      .filter((pt) => Boolean(pt.date));
  } catch {
    return [];
  }
}

export interface AggregatedNationalStock {
  tsCode: string;
  symbol: string;
  name: string;
  industry: string;
  reportPeriod: string;
  institutions: string[];
  crossCount: number;
  totalMvYi: number;
  totalFloatRatio: number;
  hasNew: boolean;
  hasIncrease: boolean;
  changeLabel: string;
}

/**
 * Collapses multiple institutional seats for the same stock into per-stock summaries.
 */
export function aggregateHoldingsByStock(
  records: HoldingRecord[]
): Map<string, AggregatedNationalStock> {
  const map = new Map<string, AggregatedNationalStock>();
  for (const r of records) {
    const cur = map.get(r.tsCode);
    const isNew = r.changeType === '新进';
    const isInc = r.changeType === '增持';
    if (!cur) {
      map.set(r.tsCode, {
        tsCode: r.tsCode,
        symbol: r.symbol,
        name: r.name,
        industry: r.industry,
        reportPeriod: r.reportPeriod,
        institutions: [r.institution],
        crossCount: 1,
        totalMvYi: Number(r.marketValueYi.toFixed(2)),
        totalFloatRatio: Number(r.holdFloatRatio.toFixed(2)),
        hasNew: isNew,
        hasIncrease: isInc,
        changeLabel: r.changeType,
      });
    } else {
      if (!cur.institutions.includes(r.institution)) {
        cur.institutions.push(r.institution);
        cur.crossCount = cur.institutions.length;
      }
      cur.totalMvYi = Number((cur.totalMvYi + r.marketValueYi).toFixed(2));
      cur.totalFloatRatio = Number(
        (cur.totalFloatRatio + r.holdFloatRatio).toFixed(2)
      );
      if (isNew) {
        cur.hasNew = true;
        cur.changeLabel = '新进';
      } else if (isInc) {
        cur.hasIncrease = true;
        if (!cur.hasNew) cur.changeLabel = '增持';
      }
    }
  }
  return map;
}
