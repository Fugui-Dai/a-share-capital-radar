import http from 'http';
import https from 'https';
import { isAShareTradingDay } from './ashare-time';
import { getDynamicCacheTtlMs } from './market-utils';
import { registerServerCacheClearer } from './server-cache-registry';
import { getAShareDailyDiskCache } from './disk-cache';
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

export interface ASharePoolEtfItem {
  tsCode: string;
  code: string;
  market: 'sh' | 'sz';
  name: string;
  price: number;
  changePct: number;
  turnoverYi: number;
  volumeRatio: number;
  recentCloses?: number[];
  atr14Pct?: number | null;
  rsi14?: number | null;
}

export interface ASharePoolStockItem {
  tsCode: string;
  code: string;
  name: string;
  price: number;
  changePct: number;
  turnoverYi: number;
  mainNetYi: number;
  superLargeYi: number;
  volumeRatio: number;
  sector?: string;
  turnoverRate?: number;
  circMvYi?: number;
  mainNetRatioPct?: number;
  peTtm?: number | null;
  pb?: number | null;
  roePct?: number | null;
  revenueYoYPct?: number | null;
  profitYoYPct?: number | null;
  grossMarginPct?: number | null;
  funnelScore?: number;
  recentCloses?: number[];
  atr14Pct?: number | null;
  rsi14?: number | null;
}

export interface AShareFunnelStats {
  rawUniverseCount: number;
  etfRawCount: number;
  eligibleCount: number;
  promotedCount: number;
  scanMs: number;
  updatedAt: string;
}

export interface AShareQuantPoolSnapshot {
  etfs: ASharePoolEtfItem[];
  stocks: ASharePoolStockItem[];
  stats?: AShareFunnelStats;
}

let aSharePoolCache: { expiresAt: number; data: AShareQuantPoolSnapshot } | null = null;
let aSharePoolInflight: Promise<AShareQuantPoolSnapshot> | null = null;
let aSharePoolSeq = 0;

interface FinSnapshotEntry {
  expiresAt: number;
  roePct: number | null;
  revenueYoYPct: number | null;
  profitYoYPct: number | null;
  grossMarginPct: number | null;
}

const finSnapshotCache = new Map<string, FinSnapshotEntry>();

async function enrichStocksWithFinancialSnapshot(stocks: ASharePoolStockItem[]): Promise<void> {
  const now = Date.now();
  const missingCodes: string[] = [];
  for (const s of stocks) {
    const cached = finSnapshotCache.get(s.code);
    if (!cached || cached.expiresAt <= now) {
      missingCodes.push(s.code);
    }
  }

  if (missingCodes.length > 0) {
    const cutoffDate = `${new Date().getFullYear() - 1}-01-01`;
    const chunks: string[][] = [];
    for (let i = 0; i < Math.min(missingCodes.length, 320); i += 80) {
      chunks.push(missingCodes.slice(i, i + 80));
    }

    type FinRow = {
      SECURITY_CODE?: string;
      ROEJQ?: number | null;
      TOTALOPERATEREVETZ?: number | null;
      PARENTNETPROFITTZ?: number | null;
      XSMLL?: number | null;
    };

    const results = await Promise.allSettled(
      chunks.map(async (chunk) => {
        const quoted = chunk.map((c) => `"${c}"`).join(',');
        const filter = `(SECURITY_CODE in (${quoted}))(REPORT_DATE>='${cutoffDate}')`;
        const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_F10_FINANCE_MAINFINADATA&columns=SECURITY_CODE,REPORT_DATE,ROEJQ,TOTALOPERATEREVETZ,PARENTNETPROFITTZ,XSMLL&filter=${encodeURIComponent(
          filter
        )}&sortColumns=REPORT_DATE&sortTypes=-1&pageSize=300&pageNumber=1`;
        const res = await fetch(url, {
          cache: 'no-store',
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(2500),
        });
        if (!res.ok) return [] as FinRow[];
        const json = (await res.json()) as { result?: { data?: FinRow[] } };
        return json?.result?.data ?? [];
      })
    );

    const ttlMs = 30 * 60 * 1000;
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const row of r.value) {
        const code = String(row.SECURITY_CODE ?? '').trim();
        if (!code || (finSnapshotCache.get(code)?.expiresAt ?? 0) > now) continue;
        const toClean = (v: unknown) =>
          typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(2)) : null;
        finSnapshotCache.set(code, {
          expiresAt: now + ttlMs,
          roePct: toClean(row.ROEJQ),
          revenueYoYPct: toClean(row.TOTALOPERATEREVETZ),
          profitYoYPct: toClean(row.PARENTNETPROFITTZ),
          grossMarginPct: toClean(row.XSMLL),
        });
      }
    }
  }

  for (const s of stocks) {
    const snap = finSnapshotCache.get(s.code);
    if (!snap) continue;
    if ((s.roePct === null || s.roePct === undefined) && snap.roePct !== null) {
      s.roePct = snap.roePct;
    }
    s.revenueYoYPct = snap.revenueYoYPct;
    s.profitYoYPct = snap.profitYoYPct;
    s.grossMarginPct = snap.grossMarginPct;
  }
}

registerServerCacheClearer('eastmoney-etf', () => {
  dailyCache.clear();
  minuteCache.clear();
  finSnapshotCache.clear();
  aSharePoolCache = null;
});

export function toEastmoneySecid(symbol: string): string {
  const clean = symbol.trim().toLowerCase();
  const code = clean.replace(/^(sh|sz)/, '');
  const prefix = clean.startsWith('sh') ? '1' : '0';
  return `${prefix}.${code}`;
}

function resolveEastmoneySecidAndSina(symbolOrSecid: string): {
  secid: string;
  sinaSymbol: string | null;
} {
  const trimmed = symbolOrSecid.trim();
  const tsMatch = trimmed.match(/^(\d{6})\.(SH|SZ|BJ)$/i);
  if (tsMatch) {
    const [, code, mktRaw] = tsMatch;
    const mkt = mktRaw.toUpperCase();
    return {
      secid: `${mkt === 'SH' ? '1' : '0'}.${code}`,
      sinaSymbol: mkt === 'BJ' ? null : `${mkt === 'SH' ? 'sh' : 'sz'}${code}`,
    };
  }
  if (trimmed.includes('.')) {
    const [prefix, code] = trimmed.split('.');
    return {
      secid: trimmed,
      sinaSymbol:
        code && (prefix === '1' || prefix === '0')
          ? `${prefix === '1' ? 'sh' : 'sz'}${code}`
          : null,
    };
  }
  return {
    secid: toEastmoneySecid(trimmed),
    sinaSymbol: trimmed.toLowerCase(),
  };
}

export function getBeijingDateString(now: Date = new Date()): string {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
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
  const { secid, sinaSymbol } = resolveEastmoneySecidAndSina(symbolOrSecid);
  const key = `${secid}:${limit}`;
  const now = Date.now();
  const cached = dailyCache.get(key);
  if (cached && now < cached.expiresAt && cached.bars.length > 0) {
    return cached.bars;
  }

  const diskCache = getAShareDailyDiskCache<EastmoneyDailyEntry[]>();
  const diskMeta = diskCache.getMeta(key);
  if (diskMeta && diskMeta.value.length > 0 && now - diskMeta.savedAt < 15 * 60_000) {
    dailyCache.set(key, {
      expiresAt: now + 5 * 60 * 1000,
      bars: diskMeta.value,
    });
    return diskMeta.value;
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

      if (bars.length === 0 && sinaSymbol) {
        bars = await fetchSinaDailyFallback(sinaSymbol, limit);
      }

      if (bars.length > 0) {
        dailyCache.set(key, {
          expiresAt: Date.now() + 5 * 60 * 1000,
          bars,
        });
        diskCache.set(key, bars);
      } else if (diskMeta && diskMeta.value.length > 0) {
        return diskMeta.value;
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
  const { secid } = resolveEastmoneySecidAndSina(symbolOrSecid);
  const key = `w:${secid}:${limit}`;
  const now = Date.now();
  const cached = dailyCache.get(key);
  if (cached && now < cached.expiresAt && cached.bars.length > 0) {
    return cached.bars;
  }

  const diskCache = getAShareDailyDiskCache<EastmoneyDailyEntry[]>();
  const diskMeta = diskCache.getMeta(key);
  if (diskMeta && diskMeta.value.length > 0 && now - diskMeta.savedAt < 15 * 60_000) {
    dailyCache.set(key, {
      expiresAt: now + 5 * 60 * 1000,
      bars: diskMeta.value,
    });
    return diskMeta.value;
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
  const resolved = resolveEastmoneySecidAndSina(symbolOrSecid);
  const secid = resolved.secid;
  const symbol =
    resolved.sinaSymbol ??
    `${secid.startsWith('1.') ? 'sh' : 'sz'}${secid.split('.')[1] ?? ''}`;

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

const SKIP_BOND_MONEY_ETF_RE = /日利|添益|货币|快线|财富宝|保证金|国债|政金|城投|信用债|短融|存单|可转债|转债|地方债/;

/**
 * Two-stage anti-ban institutional A-share quant funnel:
 * Stage 1 uses Sina Finance (getHQNodeStockCount + 10 turnover pages + 3 gainer pages + 1 loser page + 2 ETF pages)
 * plus 2 gentle Eastmoney main-force net-flow pages (avoiding 56-page burst IP bans),
 * covering the full ~5,580 A-share universe and promoting Top 500 (80 ETFs + 420 stocks).
 */
export async function fetchAShareQuantPool(
  forceRefresh = false
): Promise<AShareQuantPoolSnapshot> {
  if (!forceRefresh && aSharePoolCache && Date.now() < aSharePoolCache.expiresAt) {
    return aSharePoolCache.data;
  }
  if (!forceRefresh && aSharePoolInflight) return aSharePoolInflight;

  const seq = ++aSharePoolSeq;
  const runPromise = (async (): Promise<AShareQuantPoolSnapshot> => {
    const t0 = Date.now();
    try {
      type SinaNodeRow = {
        symbol?: string;
        code?: string;
        name?: string;
        trade?: string | number;
        changepercent?: number;
        amount?: number;
        nmc?: number;
        turnoverratio?: number;
      };
      type EmRow = {
        f2?: number;
        f3?: number;
        f6?: number;
        f8?: number;
        f9?: number;
        f10?: number;
        f12?: string;
        f13?: number;
        f14?: string;
        f21?: number;
        f23?: number;
        f37?: number;
        f62?: number;
        f66?: number;
        f100?: string;
        f184?: number;
      };

      const fetchJson = async <T>(url: string, timeoutMs = 4500): Promise<T | null> => {
        try {
          const res = await fetch(url, {
            cache: 'no-store',
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(timeoutMs),
          });
          return res.ok ? ((await res.json()) as T) : null;
        } catch {
          return null;
        }
      };

      const [
        rawCountVal,
        sinaEtfP1,
        sinaEtfP2,
        sinaAmtP1,
        sinaAmtP2,
        sinaAmtP3,
        sinaAmtP4,
        sinaAmtP5,
        sinaAmtP6,
        sinaAmtP7,
        sinaAmtP8,
        sinaAmtP9,
        sinaAmtP10,
        sinaGainP1,
        sinaGainP2,
        sinaGainP3,
        sinaLossP1,
        emMainNetP1,
        emMainNetP2,
        emEtfJson,
      ] = await Promise.all([
        fetchJson<string>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeStockCount?node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=100&sort=amount&asc=0&node=etf_hq_fund'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=2&num=100&sort=amount&asc=0&node=etf_hq_fund'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=2&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=3&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=4&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=5&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=6&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=7&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=8&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=9&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=10&num=100&sort=amount&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=100&sort=changepercent&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=2&num=100&sort=changepercent&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=3&num=100&sort=changepercent&asc=0&node=hs_a'
        ),
        fetchJson<SinaNodeRow[]>(
          'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=100&sort=changepercent&asc=1&node=hs_a'
        ),
        httpGetJsonWithRetry<{ data?: { total?: number; diff?: EmRow[] } }>(
          'http://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=100&po=1&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281&fltt=2&invt=2&fid=f62&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f12,f13,f14,f2,f3,f6,f8,f9,f10,f21,f23,f37,f62,f66,f100,f184',
          0
        ).catch(() => null),
        httpGetJsonWithRetry<{ data?: { total?: number; diff?: EmRow[] } }>(
          'http://push2.eastmoney.com/api/qt/clist/get?pn=2&pz=100&po=1&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281&fltt=2&invt=2&fid=f62&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f12,f13,f14,f2,f3,f6,f8,f9,f10,f21,f23,f37,f62,f66,f100,f184',
          0
        ).catch(() => null),
        httpGetJsonWithRetry<{ data?: { total?: number; diff?: EmRow[] } }>(
          'http://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=100&po=1&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281&fltt=2&invt=2&fid=f6&fs=b:MK0021,b:MK0022,b:MK0023,b:MK0024&fields=f12,f13,f14,f2,f3,f6,f10',
          0
        ).catch(() => null),
      ]);

      const emByCode = new Map<string, EmRow>();
      for (const r of [
        ...(emMainNetP1?.data?.diff ?? []),
        ...(emMainNetP2?.data?.diff ?? []),
      ]) {
        const c = String(r.f12 ?? '').trim();
        if (c && !emByCode.has(c)) emByCode.set(c, r);
      }

      // 东方财富 push2 断连时，用新浪全 A 资金流向接口补齐主力净流入 / 超大单 / 净占比
      if (emByCode.size === 0) {
        interface SinaMfFallbackRow {
          symbol?: string;
          name?: string;
          trade?: string | number;
          changeratio?: string | number;
          amount?: string | number;
          netamount?: string | number;
          r0_net?: string | number;
          ratioamount?: string | number;
        }
        const [mfP1, mfP2] = await Promise.all([
          fetchJson<SinaMfFallbackRow[]>(
            'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_ssggzj?page=1&num=80&sort=netamount&asc=0&bankuai=&shichang='
          ),
          fetchJson<SinaMfFallbackRow[]>(
            'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_ssggzj?page=2&num=80&sort=netamount&asc=0&bankuai=&shichang='
          ),
        ]);
        for (const r of [
          ...(Array.isArray(mfP1) ? mfP1 : []),
          ...(Array.isArray(mfP2) ? mfP2 : []),
        ]) {
          const sym = String(r.symbol ?? '').trim().toLowerCase();
          const m = /^(sh|sz)(\d{6})$/.exec(sym);
          if (!m) continue;
          const prefix = m[1];
          const code = m[2];
          if (
            !(
              (prefix === 'sh' && (code.startsWith('60') || code.startsWith('68'))) ||
              (prefix === 'sz' && (code.startsWith('00') || code.startsWith('30')))
            )
          ) {
            continue;
          }
          if (emByCode.has(code)) continue;
          emByCode.set(code, {
            f12: code,
            f13: prefix === 'sh' ? 1 : 0,
            f14: String(r.name ?? '').trim(),
            f2: Number(r.trade) || 0,
            f3: Number(((Number(r.changeratio) || 0) * 100).toFixed(2)),
            f6: Number(r.amount) || 0,
            f62: Number(r.netamount) || 0,
            f66: Number(r.r0_net) || 0,
            f184: Number(((Number(r.ratioamount) || 0) * 100).toFixed(2)),
          });
        }
      }

      const etfs: ASharePoolEtfItem[] = [];
      const etfSeen = new Set<string>();
      for (const r of emEtfJson?.data?.diff ?? []) {
        const code = String(r.f12 ?? '').trim();
        const name = String(r.f14 ?? '').trim();
        const price = Number(r.f2) || 0;
        if (!/^\d{6}$/.test(code) || !name || price <= 0 || etfSeen.has(code)) continue;
        if (SKIP_BOND_MONEY_ETF_RE.test(name)) continue;
        etfSeen.add(code);
        const mkt: 'sh' | 'sz' = r.f13 === 1 ? 'sh' : 'sz';
        etfs.push({
          tsCode: `${code}.${mkt === 'sh' ? 'SH' : 'SZ'}`,
          code,
          market: mkt,
          name,
          price,
          changePct: Number((Number(r.f3) || 0).toFixed(2)),
          turnoverYi: Number(((Number(r.f6) || 0) / 1e8).toFixed(2)),
          volumeRatio: Number((Number(r.f10) || 1).toFixed(2)),
        });
        if (etfs.length >= 80) break;
      }
      const sinaEtfRows = [
        ...(Array.isArray(sinaEtfP1) ? sinaEtfP1 : []),
        ...(Array.isArray(sinaEtfP2) ? sinaEtfP2 : []),
      ];
      if (etfs.length < 80 && sinaEtfRows.length > 0) {
        for (const r of sinaEtfRows) {
          const code = String(r.code ?? '').trim();
          const sym = String(r.symbol ?? '').toLowerCase();
          const name = String(r.name ?? '').trim();
          const price = Number(r.trade) || 0;
          if (!/^\d{6}$/.test(code) || !name || price <= 0 || etfSeen.has(code)) continue;
          if (SKIP_BOND_MONEY_ETF_RE.test(name)) continue;
          etfSeen.add(code);
          const mkt: 'sh' | 'sz' = sym.startsWith('sh') ? 'sh' : 'sz';
          etfs.push({
            tsCode: `${code}.${mkt === 'sh' ? 'SH' : 'SZ'}`,
            code,
            market: mkt,
            name,
            price,
            changePct: Number((Number(r.changepercent) || 0).toFixed(2)),
            turnoverYi: Number(((Number(r.amount) || 0) / 1e8).toFixed(2)),
            volumeRatio: 1.0,
          });
          if (etfs.length >= 80) break;
        }
      }

      const eligibleStocks: ASharePoolStockItem[] = [];
      const seenCodes = new Set<string>();
      const pushStock = (item: ASharePoolStockItem) => {
        if (seenCodes.has(item.code)) return;
        seenCodes.add(item.code);
        eligibleStocks.push(item);
      };

      const scoreStock = (p: {
        turnoverYi: number;
        mainNetYi: number;
        mainNetRatioPct: number;
        superLargeYi: number;
        volumeRatio: number;
        changePct: number;
      }) => {
        let fScore = 34;
        fScore += Math.min(20, Math.log10(1 + Math.max(0, p.turnoverYi)) * 11);
        if (p.mainNetYi > 0) fScore += Math.min(20, Math.sqrt(p.mainNetYi) * 7.2);
        else if (p.mainNetYi < 0) fScore += Math.max(-14, p.mainNetYi * 2.2);
        if (p.mainNetRatioPct > 0) fScore += Math.min(12, p.mainNetRatioPct * 0.65);
        if (p.superLargeYi > 0.2) fScore += Math.min(8, p.superLargeYi * 2.2);
        if (p.volumeRatio >= 1.15 && p.volumeRatio <= 4.2) {
          fScore += Math.min(8, (p.volumeRatio - 1) * 4.5);
        }
        if (p.changePct >= 0.2 && p.changePct <= 6.2) fScore += 8;
        else if (p.changePct <= -4.5) fScore -= 8;
        else if (p.changePct >= 9.5) fScore -= 3;
        return Number(Math.max(1, Math.min(99, fScore)).toFixed(1));
      };

      const combinedSinaStocks: SinaNodeRow[] = [
        ...(Array.isArray(sinaAmtP1) ? sinaAmtP1 : []),
        ...(Array.isArray(sinaAmtP2) ? sinaAmtP2 : []),
        ...(Array.isArray(sinaAmtP3) ? sinaAmtP3 : []),
        ...(Array.isArray(sinaAmtP4) ? sinaAmtP4 : []),
        ...(Array.isArray(sinaAmtP5) ? sinaAmtP5 : []),
        ...(Array.isArray(sinaAmtP6) ? sinaAmtP6 : []),
        ...(Array.isArray(sinaAmtP7) ? sinaAmtP7 : []),
        ...(Array.isArray(sinaAmtP8) ? sinaAmtP8 : []),
        ...(Array.isArray(sinaAmtP9) ? sinaAmtP9 : []),
        ...(Array.isArray(sinaAmtP10) ? sinaAmtP10 : []),
        ...(Array.isArray(sinaGainP1) ? sinaGainP1 : []),
        ...(Array.isArray(sinaGainP2) ? sinaGainP2 : []),
        ...(Array.isArray(sinaGainP3) ? sinaGainP3 : []),
        ...(Array.isArray(sinaLossP1) ? sinaLossP1 : []),
      ];

      for (const sRow of combinedSinaStocks) {
        const code = String(sRow.code ?? '').trim();
        const name = String(sRow.name ?? '').trim();
        const price = Number(sRow.trade) || 0;
        if (!/^\d{6}$/.test(code) || seenCodes.has(code) || !name || price <= 1.2) continue;
        if (name.includes('ST') || name.includes('退') || code.startsWith('92')) continue;

        const em = emByCode.get(code);
        const turnoverYi = Number(((Number(sRow.amount) || Number(em?.f6) || 0) / 1e8).toFixed(2));
        if (turnoverYi < 0.35) continue;

        const changePct = Number((Number(sRow.changepercent) || Number(em?.f3) || 0).toFixed(2));
        const mainNetYi = em ? Number(((Number(em.f62) || 0) / 1e8).toFixed(2)) : 0;
        const superLargeYi = em ? Number(((Number(em.f66) || 0) / 1e8).toFixed(2)) : 0;
        const volumeRatio = em ? Number((Number(em.f10) || 1).toFixed(2)) : 1.0;
        const turnoverRate = Number((Number(sRow.turnoverratio) || Number(em?.f8) || 0).toFixed(2));
        const circMvYi = Number(((Number(sRow.nmc) || 0) / 1e4 || (Number(em?.f21) || 0) / 1e8).toFixed(1));
        const mainNetRatioPct = em ? Number((Number(em.f184) || 0).toFixed(2)) : 0;
        const peTtm = em && typeof em.f9 === 'number' && Number.isFinite(em.f9) ? Number(em.f9.toFixed(2)) : null;
        const pb = em && typeof em.f23 === 'number' && Number.isFinite(em.f23) ? Number(em.f23.toFixed(2)) : null;
        const roePct = em && typeof em.f37 === 'number' && Number.isFinite(em.f37) ? Number(em.f37.toFixed(2)) : null;
        const sector = String(em?.f100 ?? '').trim() || '全市场活跃';

        const symLower = String(sRow.symbol ?? '').toLowerCase();
        const suffix = symLower.startsWith('sh') || code.startsWith('6') ? 'SH' : 'SZ';

        pushStock({
          tsCode: `${code}.${suffix}`,
          code,
          name,
          price,
          changePct,
          turnoverYi,
          mainNetYi,
          superLargeYi,
          volumeRatio,
          sector,
          turnoverRate,
          circMvYi,
          mainNetRatioPct,
          peTtm,
          pb,
          roePct,
          funnelScore: scoreStock({
            turnoverYi,
            mainNetYi,
            mainNetRatioPct,
            superLargeYi,
            volumeRatio,
            changePct,
          }),
        });
      }

      for (const r of emByCode.values()) {
        const code = String(r.f12 ?? '').trim();
        const name = String(r.f14 ?? '').trim();
        const price = Number(r.f2) || 0;
        if (!/^\d{6}$/.test(code) || seenCodes.has(code) || !name || price <= 1.2) continue;
        if (name.includes('ST') || name.includes('退') || code.startsWith('92')) continue;
        const turnoverYi = Number(((Number(r.f6) || 0) / 1e8).toFixed(2));
        if (turnoverYi < 0.35) continue;
        const changePct = Number((Number(r.f3) || 0).toFixed(2));
        const mainNetYi = Number(((Number(r.f62) || 0) / 1e8).toFixed(2));
        const superLargeYi = Number(((Number(r.f66) || 0) / 1e8).toFixed(2));
        const volumeRatio = Number((Number(r.f10) || 1).toFixed(2));
        const turnoverRate = Number((Number(r.f8) || 0).toFixed(2));
        const circMvYi = Number(((Number(r.f21) || 0) / 1e8).toFixed(1));
        const mainNetRatioPct = Number((Number(r.f184) || 0).toFixed(2));
        const peTtm = typeof r.f9 === 'number' && Number.isFinite(r.f9) ? Number(r.f9.toFixed(2)) : null;
        const pb = typeof r.f23 === 'number' && Number.isFinite(r.f23) ? Number(r.f23.toFixed(2)) : null;
        const roePct = typeof r.f37 === 'number' && Number.isFinite(r.f37) ? Number(r.f37.toFixed(2)) : null;
        const sector = String(r.f100 ?? '').trim() || '主力净买榜';
        const suffix = r.f13 === 1 ? 'SH' : 'SZ';

        pushStock({
          tsCode: `${code}.${suffix}`,
          code,
          name,
          price,
          changePct,
          turnoverYi,
          mainNetYi,
          superLargeYi,
          volumeRatio,
          sector,
          turnoverRate,
          circMvYi,
          mainNetRatioPct,
          peTtm,
          pb,
          roePct,
          funnelScore: scoreStock({
            turnoverYi,
            mainNetYi,
            mainNetRatioPct,
            superLargeYi,
            volumeRatio,
            changePct,
          }),
        });
      }

      eligibleStocks.sort((a, b) => (b.funnelScore ?? 0) - (a.funnelScore ?? 0));
      const promotedStocks = eligibleStocks.slice(0, 600);
      await enrichStocksWithFinancialSnapshot(promotedStocks).catch(() => undefined);
      const scanMs = Date.now() - t0;

      const parsedRawCount = Number(String(rawCountVal ?? '').replace(/[^\d]/g, '')) || 0;
      const rawUniverseCount = Math.max(
        parsedRawCount,
        emMainNetP1?.data?.total ?? 0,
        eligibleStocks.length
      );

      const data: AShareQuantPoolSnapshot = {
        etfs,
        stocks: promotedStocks,
        stats: {
          rawUniverseCount,
          etfRawCount: emEtfJson?.data?.total ?? (sinaEtfRows.length || etfs.length),
          eligibleCount: eligibleStocks.length,
          promotedCount: etfs.length + promotedStocks.length,
          scanMs,
          updatedAt: new Date().toISOString(),
        },
      };
      if (etfs.length > 0 || promotedStocks.length > 0) {
        aSharePoolCache = {
          expiresAt: Date.now() + getDynamicCacheTtlMs(180_000, 600_000),
          data,
        };
      }
      return data;
    } finally {
      if (aSharePoolSeq === seq) {
        aSharePoolInflight = null;
      }
    }
  })();

  aSharePoolInflight = runPromise;
  return runPromise;
}
