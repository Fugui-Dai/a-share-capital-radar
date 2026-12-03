import http from 'http';
import https from 'https';
import { isAShareTradingDay } from './ashare-time';
import { getDynamicCacheTtlMs } from './market-utils';
import { EtfDailyBar } from './types';

export interface EastmoneyDailyEntry extends EtfDailyBar {
  turnoverYuan: number;
}

export interface EastmoneyMinuteTrend {
  prevClose: number;
  points: { time: string; price: number }[];
}

const dailyCache = new Map<
  string,
  { expiresAt: number; bars: EastmoneyDailyEntry[] }
>();
const dailyInflight = new Map<string, Promise<EastmoneyDailyEntry[]>>();

const minuteCache = new Map<
  string,
  { expiresAt: number; date: string; data: EastmoneyMinuteTrend }
>();
const minuteInflight = new Map<string, Promise<EastmoneyMinuteTrend>>();

export function toEastmoneySecid(symbol: string): string {
  const clean = symbol.trim().toLowerCase();
  const code = clean.replace(/^(sh|sz)/, '');
  const prefix = clean.startsWith('sh') ? '1' : '0';
  return `${prefix}.${code}`;
}

export function getBeijingDateString(now: Date = new Date()): string {
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const bj = new Date(utcMs + 8 * 3600 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function httpGetJsonOnce<T>(url: string, timeoutMs = 6000): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const client = url.startsWith('https://') ? https : http;
      const req = client.get(
        url,
        {
          agent: false,
          timeout: timeoutMs,
          headers: {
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
    } catch {
      resolve(null);
    }
  });
}

export async function httpGetJsonWithRetry<T>(
  url: string,
  retries = 2
): Promise<T | null> {
  for (let i = 0; i <= retries; i++) {
    const res = await httpGetJsonOnce<T>(url);
    if (res !== null) return res;
    if (i < retries) {
      await new Promise((r) => setTimeout(r, 120 * (i + 1)));
    }
  }
  return null;
}

async function fetchSinaDailyFallback(
  symbol: string,
  limit: number
): Promise<EastmoneyDailyEntry[]> {
  if (!/^(sh|sz)\d{6}$/i.test(symbol)) return [];
  const url = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${symbol.toLowerCase()}&scale=240&ma=no&datalen=${limit}`;
  const rows = await httpGetJsonWithRetry<
    {
      day?: string;
      open?: string;
      close?: string;
      high?: string;
      low?: string;
      volume?: string;
    }[]
  >(url, 1);
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const bars: EastmoneyDailyEntry[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const date = r.day || '';
    const open = Number(r.open) || 0;
    const close = Number(r.close) || 0;
    const high = Number(r.high) || 0;
    const low = Number(r.low) || 0;
    const volShares = Number(r.volume) || 0;
    const turnoverYuan = close * volShares;
    const prevClose = i > 0 ? bars[i - 1].close || open : open;
    const changePct =
      prevClose > 0
        ? Number((((close - prevClose) / prevClose) * 100).toFixed(2))
        : 0;
    if (date && close > 0) {
      bars.push({
        date,
        open,
        close,
        high,
        low,
        turnoverYi: Number((turnoverYuan / 1e8).toFixed(2)),
        turnoverYuan,
        volumeShares: volShares,
        changePct,
      });
    }
  }
  return bars;
}

/**
 * Fetches daily klines for a stock/ETF from Eastmoney push2his API with
 * per-symbol deduplication, retry, and automatic Sina Kline fallback.
 */
export async function fetchEtfDailyBars(
  symbolOrSecid: string,
  limit = 21
): Promise<EastmoneyDailyEntry[]> {
  const secid = symbolOrSecid.includes('.')
    ? symbolOrSecid
    : toEastmoneySecid(symbolOrSecid);
  const key = `${secid}:${limit}`;
  const now = Date.now();
  const cached = dailyCache.get(key);
  if (cached && now < cached.expiresAt && cached.bars.length > 0) {
    return cached.bars;
  }

  const inflight = dailyInflight.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<EastmoneyDailyEntry[]> => {
    try {
      const url = `http://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=${limit}`;
      const json = await httpGetJsonWithRetry<{ data?: { klines?: string[] } }>(
        url,
        2
      );
      const klines = json?.data?.klines ?? [];
      let bars: EastmoneyDailyEntry[] = [];

      if (Array.isArray(klines) && klines.length > 0) {
        for (let i = 0; i < klines.length; i++) {
          const parts = String(klines[i]).split(',');
          const date = parts[0] || '';
          const open = Number(parts[1]) || 0;
          const close = Number(parts[2]) || 0;
          const high = Number(parts[3]) || 0;
          const low = Number(parts[4]) || 0;
          const rawVol = Number(parts[5]) || 0;
          const turnoverYuan = Number(parts[6]) || 0;
          const volShares =
            rawVol > 0 && close > 0 && turnoverYuan > 0
              ? Math.abs(rawVol * 100 * close - turnoverYuan) <
                Math.abs(rawVol * close - turnoverYuan)
                ? rawVol * 100
                : rawVol
              : rawVol * 100;
          const prevClose = i > 0 ? bars[i - 1].close || open : open;
          const changePct =
            prevClose > 0
              ? Number((((close - prevClose) / prevClose) * 100).toFixed(2))
              : 0;
          if (date && close > 0) {
            bars.push({
              date,
              open,
              close,
              high,
              low,
              turnoverYi: Number((turnoverYuan / 1e8).toFixed(2)),
              turnoverYuan,
              volumeShares: volShares,
              changePct,
            });
          }
        }
      }

      if (bars.length === 0 && !symbolOrSecid.includes('.')) {
        bars = await fetchSinaDailyFallback(symbolOrSecid, limit);
      }

      if (bars.length > 0) {
        dailyCache.set(key, {
          expiresAt: Date.now() + 5 * 60 * 1000,
          bars,
        });
      }
      return bars;
    } finally {
      dailyInflight.delete(key);
    }
  })();

  dailyInflight.set(key, task);
  return task;
}

/**
 * Fetches weekly klines (klt=102) for multi-year horizons (3Y / 10Y) from Eastmoney push2his.
 * 520 weekly bars cover ~10 full years in a single lightweight request.
 */
export async function fetchEtfWeeklyBars(
  symbolOrSecid: string,
  limit = 530
): Promise<EastmoneyDailyEntry[]> {
  const secid = symbolOrSecid.includes('.')
    ? symbolOrSecid
    : toEastmoneySecid(symbolOrSecid);
  const key = `w:${secid}:${limit}`;
  const now = Date.now();
  const cached = dailyCache.get(key);
  if (cached && now < cached.expiresAt && cached.bars.length > 0) {
    return cached.bars;
  }

  const inflight = dailyInflight.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<EastmoneyDailyEntry[]> => {
    try {
      const url = `http://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=102&fqt=1&end=20500101&lmt=${limit}`;
      const json = await httpGetJsonWithRetry<{ data?: { klines?: string[] } }>(
        url,
        2
      );
      const klines = json?.data?.klines ?? [];
      const bars: EastmoneyDailyEntry[] = [];

      if (Array.isArray(klines) && klines.length > 0) {
        for (let i = 0; i < klines.length; i++) {
          const parts = String(klines[i]).split(',');
          const date = parts[0] || '';
          const open = Number(parts[1]) || 0;
          const close = Number(parts[2]) || 0;
          const high = Number(parts[3]) || 0;
          const low = Number(parts[4]) || 0;
          const rawVol = Number(parts[5]) || 0;
          const turnoverYuan = Number(parts[6]) || 0;
          const volShares =
            rawVol > 0 && close > 0 && turnoverYuan > 0
              ? Math.abs(rawVol * 100 * close - turnoverYuan) <
                Math.abs(rawVol * close - turnoverYuan)
                ? rawVol * 100
                : rawVol
              : rawVol * 100;
          const prevClose = i > 0 ? bars[i - 1].close || open : open;
          const changePct =
            prevClose > 0
              ? Number((((close - prevClose) / prevClose) * 100).toFixed(2))
              : 0;
          if (date && close > 0) {
            bars.push({
              date,
              open,
              close,
              high,
              low,
              turnoverYi: Number((turnoverYuan / 1e8).toFixed(2)),
              turnoverYuan,
              volumeShares: volShares,
              changePct,
            });
          }
        }
      }

      if (bars.length > 0) {
        dailyCache.set(key, {
          expiresAt: Date.now() + 15 * 60 * 1000,
          bars,
        });
      }
      return bars;
    } finally {
      dailyInflight.delete(key);
    }
  })();

  dailyInflight.set(key, task);
  return task;
}

/**
 * Fetches 1-day intraday minute trend points from Eastmoney with retry,
 * deduplication, and automatic Sina 5-min bar fallback.
 */
export async function fetchEtfMinuteTrends(
  symbolOrSecid: string
): Promise<EastmoneyMinuteTrend> {
  const secid = symbolOrSecid.includes('.')
    ? symbolOrSecid
    : toEastmoneySecid(symbolOrSecid);
  const symbol = symbolOrSecid.includes('.')
    ? `${secid.startsWith('1.') ? 'sh' : 'sz'}${secid.split('.')[1]}`
    : symbolOrSecid.toLowerCase();

  const now = Date.now();
  const todayStr = getBeijingDateString();
  const requireToday = isAShareTradingDay();
  const cached = minuteCache.get(secid);
  if (
    cached &&
    now < cached.expiresAt &&
    cached.data.points.length > 0 &&
    (!requireToday || cached.date === todayStr)
  ) {
    return cached.data;
  }

  const inflight = minuteInflight.get(secid);
  if (inflight) return inflight;

  const task = (async (): Promise<EastmoneyMinuteTrend> => {
    try {
      const url = `http://push2his.eastmoney.com/api/qt/stock/trends2/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58&iscr=0&ndays=1&secid=${secid}`;
      const json = await httpGetJsonWithRetry<{
        data?: { preClose?: number; trends?: string[] };
      }>(url, 1);

      let prevClose = Number(json?.data?.preClose) || 0;
      const rows = json?.data?.trends ?? [];
      const points: { time: string; price: number }[] = [];
      let hasStaleOnly = false;
      for (const row of rows) {
        const parts = String(row).split(',');
        const rowDate = (parts[0] || '').slice(0, 10);
        if (requireToday && rowDate && rowDate !== todayStr) {
          hasStaleOnly = true;
          continue;
        }
        const hhmm = ((parts[0] || '').split(' ')[1] || '').replace(':', '');
        const price = Number(parts[2]) || Number(parts[1]) || 0;
        if (hhmm && price > 0) {
          points.push({ time: hhmm, price });
        }
      }

      // Sina 5-minute K-line fallback when push2his drops connections (not when Eastmoney explicitly returned only yesterday's bars pre-open)
      if (points.length === 0 && !hasStaleOnly && /^(sh|sz)\d{6}$/.test(symbol)) {
        const sinaUrl = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${symbol}&scale=5&ma=no&datalen=55`;
        const sinaRows = await httpGetJsonWithRetry<
          { day?: string; close?: string }[]
        >(sinaUrl, 1);
        if (Array.isArray(sinaRows) && sinaRows.length > 0) {
          const latestDate = String(sinaRows[sinaRows.length - 1].day || '').slice(
            0,
            10
          );
          if (!requireToday || latestDate === todayStr) {
            for (const sr of sinaRows) {
              const ds = String(sr.day || '');
              if (ds.startsWith(latestDate)) {
                const hhmm = ds.slice(11, 16).replace(':', '');
                const price = Number(sr.close) || 0;
                if (hhmm && price > 0) {
                  points.push({ time: hhmm, price });
                }
              }
            }
            if (prevClose <= 0) {
              const daily = await fetchEtfDailyBars(symbol, 5);
              const prevBar = daily.findLast((b) => b.date < latestDate);
              if (prevBar) prevClose = prevBar.close;
            }
          }
        }
      }

      const data: EastmoneyMinuteTrend = { prevClose, points };
      if (points.length > 0) {
        minuteCache.set(secid, {
          expiresAt: Date.now() + getDynamicCacheTtlMs(8_000, 30_000),
          date: todayStr,
          data,
        });
      }
      return data;
    } finally {
      minuteInflight.delete(secid);
    }
  })();

  minuteInflight.set(secid, task);
  return task;
}
