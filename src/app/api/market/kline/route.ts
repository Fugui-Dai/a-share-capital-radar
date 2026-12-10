import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchEtfDailyBars, httpGetJsonWithRetry } from '@/lib/eastmoney-etf';
import { fetchSymbolHistoryForChart } from '@/lib/global-market-feeds';
import { GLOBAL_MARKET_IDS, type AllMarketTabId, type GlobalMarketId } from '@/lib/global-markets';
import { normalizeToTsCode, tsCodeToSecid } from '@/lib/live-quotes';

export type KlineTimeframe = 'intraday' | '5m' | '15m' | '30m' | '1h' | '1d' | '1w';
export type KlineFqt = 0 | 1 | 2;

export interface MultiTfBar {
  time: string | number; // string YYYY-MM-DD for 1d/1w; unix sec for intraday/5m/15m/30m/1h
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  vwap?: number;
}

function isGlobalMarketId(v: string): v is GlobalMarketId {
  return (GLOBAL_MARKET_IDS as string[]).includes(v);
}

function normalizeTf(raw: string | null): KlineTimeframe {
  const s = (raw ?? '1d').toLowerCase();
  if (
    s === 'intraday' ||
    s === '5m' ||
    s === '15m' ||
    s === '30m' ||
    s === '1h' ||
    s === '1w'
  ) {
    return s;
  }
  return '1d';
}

function normalizeFqt(raw: string | null): KlineFqt {
  const n = Number(raw);
  if (n === 0 || n === 2) return n;
  return 1;
}

function parseEmBarTimeToUnixSec(rawDateTime: string): number {
  // Eastmoney intraday format: "2026-12-04 14:45" (Asia/Shanghai UTC+8)
  const m = rawDateTime.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return 0;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

async function fetchTencentAShareIntraday(
  tsCode: string
): Promise<{ bars: MultiTfBar[]; prevClose: number | null }> {
  const m = /^(\d{6})\.(SH|SZ|BJ)$/i.exec(tsCode);
  if (!m) return { bars: [], prevClose: null };
  const txCode = `${m[2].toLowerCase()}${m[1]}`;
  try {
    const res = await fetch(
      `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${encodeURIComponent(txCode)}`,
      { cache: 'no-store', signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return { bars: [], prevClose: null };
    const json = (await res.json()) as {
      data?: Record<
        string,
        {
          data?: { date?: string; data?: string[] };
          qt?: Record<string, string[]>;
        }
      >;
    };
    const node = json?.data?.[txCode];
    const rawDate = String(node?.data?.date ?? '');
    const rows = node?.data?.data ?? [];
    if (!/^\d{8}$/.test(rawDate) || rows.length === 0) {
      return { bars: [], prevClose: null };
    }
    const dayStr = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
    const prevRaw = Number(node?.qt?.[txCode]?.[4]);
    const prevClose = Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : null;
    const out: MultiTfBar[] = [];
    let prevCumVol = 0;
    for (const line of rows) {
      const parts = String(line).trim().split(/\s+/);
      const hhmm = parts[0] ?? '';
      const px = Number(parts[1]);
      const cumVol = Number(parts[2]) || 0;
      const cumAmt = Number(parts[3]) || 0;
      if (hhmm.length !== 4 || !Number.isFinite(px) || px <= 0) continue;
      const dt = `${dayStr} ${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`;
      const ts = parseEmBarTimeToUnixSec(dt);
      if (ts === 0) continue;
      const barVol = Math.max(0, cumVol - prevCumVol);
      prevCumVol = Math.max(prevCumVol, cumVol);
      const vwap = cumVol > 0 && cumAmt > 0 ? cumAmt / cumVol : px;
      out.push({
        time: ts,
        date: dt,
        open: px,
        high: px,
        low: px,
        close: px,
        volume: barVol,
        vwap,
      });
    }
    return { bars: out, prevClose };
  } catch {
    return { bars: [], prevClose: null };
  }
}

async function fetchAShareIntraday(
  symbol: string
): Promise<{ bars: MultiTfBar[]; prevClose: number | null }> {
  const tsCode = normalizeToTsCode(symbol) ?? symbol;
  const secid = tsCodeToSecid(tsCode);
  if (!secid) return { bars: [], prevClose: null };

  try {
    const url = `https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=${encodeURIComponent(
      secid
    )}&fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1&iscr=0`;
    const json = await httpGetJsonWithRetry<{
      data?: { preClose?: number; prePrice?: number; trends?: string[] };
    }>(url, 1);

    const rawPre = Number(json?.data?.preClose ?? json?.data?.prePrice);
    const prevClose = Number.isFinite(rawPre) && rawPre > 0 ? rawPre : null;
    const trends = json?.data?.trends ?? [];
    const out: MultiTfBar[] = [];

    for (const row of trends) {
      const parts = String(row).split(',');
      const dt = parts[0] ?? '';
      const o = Number(parts[1]) || 0;
      const c = Number(parts[2]) || 0;
      const h = Number(parts[3]) || 0;
      const l = Number(parts[4]) || 0;
      const turnover = Number(parts[6]) || Number(parts[5]) || 0;
      const avgPx = Number(parts[7]) || 0;
      if (!dt || c <= 0) continue;
      const ts = parseEmBarTimeToUnixSec(dt);
      if (ts === 0) continue;
      out.push({
        time: ts,
        date: dt,
        open: o > 0 ? o : c,
        high: h > 0 ? h : c,
        low: l > 0 ? l : c,
        close: c,
        volume: turnover,
        vwap: avgPx > 0 ? avgPx : c,
      });
    }

    if (out.length > 0) {
      return { bars: out, prevClose };
    }
  } catch {
    // Fallback to Tencent minute feed below
  }

  return fetchTencentAShareIntraday(tsCode);
}

async function fetchAShareMultiTf(
  symbol: string,
  tf: KlineTimeframe,
  fqt: KlineFqt,
  limit: number
): Promise<{ bars: MultiTfBar[]; prevClose: number | null }> {
  if (tf === 'intraday') {
    return fetchAShareIntraday(symbol);
  }

  if (tf === '1d' && fqt === 1) {
    const bars = await fetchEtfDailyBars(symbol, limit);
    return {
      bars: bars.map((b) => ({
        time: b.date,
        date: b.date,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.turnoverYuan ?? 0,
      })),
      prevClose: bars.length >= 2 ? bars[bars.length - 2].close : null,
    };
  }

  const tsCode = normalizeToTsCode(symbol) ?? symbol;
  const secid = tsCodeToSecid(tsCode);
  if (!secid) return { bars: [], prevClose: null };

  const klt =
    tf === '5m'
      ? 5
      : tf === '15m'
        ? 15
        : tf === '30m'
          ? 30
          : tf === '1h'
            ? 60
            : tf === '1d'
              ? 101
              : 102;
  const url = `http://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=${klt}&fqt=${fqt}&end=20500101&lmt=${limit}`;
  let json: { data?: { klines?: string[] } } | null = null;
  try {
    json = await httpGetJsonWithRetry<{ data?: { klines?: string[] } }>(url, 1);
  } catch {
    json = null;
  }
  const klines = json?.data?.klines ?? [];
  const out: MultiTfBar[] = [];
  const isIntraday = tf === '5m' || tf === '15m' || tf === '30m' || tf === '1h';

  for (const line of klines) {
    const parts = String(line).split(',');
    const dt = parts[0] ?? '';
    const o = Number(parts[1]) || 0;
    const c = Number(parts[2]) || 0;
    const h = Number(parts[3]) || 0;
    const l = Number(parts[4]) || 0;
    const turnover = Number(parts[6]) || 0;
    if (!dt || c <= 0) continue;
    const timeVal: string | number = isIntraday ? parseEmBarTimeToUnixSec(dt) : dt.slice(0, 10);
    if (isIntraday && timeVal === 0) continue;
    out.push({
      time: timeVal,
      date: dt,
      open: o > 0 ? o : c,
      high: h > 0 ? h : c,
      low: l > 0 ? l : c,
      close: c,
      volume: turnover,
    });
  }
  return {
    bars: out,
    prevClose: out.length >= 2 ? out[out.length - 2].close : null,
  };
}

function parseUsEasternToUnixSec(rawDateTime: string): number {
  const m = rawDateTime.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return 0;
  const month = Number(m[2]);
  const offset = month >= 4 && month <= 10 ? '-04:00' : '-05:00';
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}${offset}`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

function aggregateDailyToWeekly(bars: MultiTfBar[]): MultiTfBar[] {
  const buckets = new Map<string, MultiTfBar>();
  for (const b of bars) {
    const d = new Date(`${b.date.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) continue;
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - day + 1);
    const weekKey = d.toISOString().slice(0, 10);
    const cur = buckets.get(weekKey);
    if (!cur) {
      buckets.set(weekKey, { ...b, time: b.date.slice(0, 10), date: b.date.slice(0, 10) });
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
      cur.time = b.date.slice(0, 10);
      cur.date = b.date.slice(0, 10);
    }
  }
  return Array.from(buckets.values());
}

/** 新浪美股全周期 K 线（直连国内 200ms 级响应，规避 Yahoo 403/限流） */
async function fetchSinaUsKline(
  symbol: string,
  tf: KlineTimeframe,
  limit: number
): Promise<{ bars: MultiTfBar[]; prevClose: number | null }> {
  const sinaSym = symbol.toLowerCase().replace(/-/g, '.');
  try {
    if (tf === '1d' || tf === '1w') {
      const res = await fetch(
        `https://stock.finance.sina.com.cn/usstock/api/json_v2.php/US_MinKService.getDailyK?symbol=${encodeURIComponent(
          sinaSym
        )}`,
        {
          cache: 'no-store',
          headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://finance.sina.com.cn/' },
          signal: AbortSignal.timeout(6000),
        }
      );
      if (!res.ok) return { bars: [], prevClose: null };
      const raw = (await res.json()) as {
        d?: string;
        o?: string;
        h?: string;
        l?: string;
        c?: string;
        v?: string;
      }[];
      if (!Array.isArray(raw) || raw.length === 0) return { bars: [], prevClose: null };
      const daily: MultiTfBar[] = [];
      for (const row of raw) {
        const dt = String(row?.d ?? '').slice(0, 10);
        const c = Number(row?.c);
        if (!dt || !Number.isFinite(c) || c <= 0) continue;
        const o = Number(row?.o);
        const h = Number(row?.h);
        const l = Number(row?.l);
        const v = Number(row?.v);
        daily.push({
          time: dt,
          date: dt,
          open: Number.isFinite(o) && o > 0 ? o : c,
          high: Number.isFinite(h) && h > 0 ? h : c,
          low: Number.isFinite(l) && l > 0 ? l : c,
          close: c,
          volume: Number.isFinite(v) && v >= 0 ? v : 0,
        });
      }
      const series = tf === '1w' ? aggregateDailyToWeekly(daily) : daily;
      const sliced = series.slice(-limit);
      return {
        bars: sliced,
        prevClose: sliced.length >= 2 ? sliced[sliced.length - 2].close : null,
      };
    }

    const typeParam =
      tf === 'intraday' || tf === '5m'
        ? '5'
        : tf === '15m'
          ? '15'
          : tf === '30m'
            ? '30'
            : '60';
    const res = await fetch(
      `https://stock.finance.sina.com.cn/usstock/api/json_v2.php/US_MinKService.getMinK?symbol=${encodeURIComponent(
        sinaSym
      )}&type=${typeParam}`,
      {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://finance.sina.com.cn/' },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return { bars: [], prevClose: null };
    const raw = (await res.json()) as {
      d?: string;
      o?: string;
      h?: string;
      l?: string;
      c?: string;
      v?: string;
    }[];
    if (!Array.isArray(raw) || raw.length === 0) return { bars: [], prevClose: null };

    const allBars: MultiTfBar[] = [];
    for (const row of raw) {
      const dt = String(row?.d ?? '');
      const c = Number(row?.c);
      const ts = parseUsEasternToUnixSec(dt);
      if (!ts || !Number.isFinite(c) || c <= 0) continue;
      const o = Number(row?.o);
      const h = Number(row?.h);
      const l = Number(row?.l);
      const v = Number(row?.v);
      allBars.push({
        time: ts,
        date: dt.slice(0, 16),
        open: Number.isFinite(o) && o > 0 ? o : c,
        high: Number.isFinite(h) && h > 0 ? h : c,
        low: Number.isFinite(l) && l > 0 ? l : c,
        close: c,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
    if (allBars.length === 0) return { bars: [], prevClose: null };

    if (tf === 'intraday') {
      const latestDay = allBars[allBars.length - 1].date.slice(0, 10);
      const dayBars = allBars.filter((b) => b.date.startsWith(latestDay));
      const priorIdx = allBars.length - dayBars.length - 1;
      const prevClose = priorIdx >= 0 ? allBars[priorIdx].close : dayBars[0]?.open ?? null;
      let cumPV = 0;
      let cumV = 0;
      for (const b of dayBars) {
        const typ = (b.high + b.low + b.close) / 3;
        cumPV += typ * Math.max(0, b.volume);
        cumV += Math.max(0, b.volume);
        b.vwap = cumV > 0 ? cumPV / cumV : b.close;
      }
      return { bars: dayBars, prevClose };
    }

    const sliced = allBars.slice(-limit);
    return {
      bars: sliced,
      prevClose: sliced.length >= 2 ? sliced[sliced.length - 2].close : null,
    };
  } catch {
    return { bars: [], prevClose: null };
  }
}

/** 腾讯港股日线 / 周线 / 分时兜底 */
async function fetchTencentHkKline(
  symbol: string,
  tf: KlineTimeframe,
  limit: number
): Promise<{ bars: MultiTfBar[]; prevClose: number | null }> {
  const m = /^(\d{1,5})\.HK$/i.exec(symbol);
  if (!m) return { bars: [], prevClose: null };
  const hkCode = `hk${m[1].padStart(5, '0')}`;
  try {
    if (tf === 'intraday') {
      const res = await fetch(
        `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${encodeURIComponent(hkCode)}`,
        { cache: 'no-store', signal: AbortSignal.timeout(5000) }
      );
      if (!res.ok) return { bars: [], prevClose: null };
      const json = (await res.json()) as {
        data?: Record<string, { data?: { date?: string; data?: string[] }; qt?: Record<string, string[]> }>;
      };
      const node = json?.data?.[hkCode];
      const rawDate = String(node?.data?.date ?? '');
      const rows = node?.data?.data ?? [];
      if (!/^\d{8}$/.test(rawDate) || rows.length === 0) return { bars: [], prevClose: null };
      const dayStr = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
      const prevRaw = Number(node?.qt?.[hkCode]?.[4]);
      const prevClose = Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : null;
      const out: MultiTfBar[] = [];
      let prevCumVol = 0;
      for (const line of rows) {
        const parts = String(line).trim().split(/\s+/);
        const hhmm = parts[0] ?? '';
        const px = Number(parts[1]);
        const cumVol = Number(parts[2]) || 0;
        const cumAmt = Number(parts[3]) || 0;
        if (hhmm.length !== 4 || !Number.isFinite(px) || px <= 0) continue;
        const dt = `${dayStr} ${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`;
        const ts = parseEmBarTimeToUnixSec(dt);
        if (!ts) continue;
        const barVol = Math.max(0, cumVol - prevCumVol);
        prevCumVol = Math.max(prevCumVol, cumVol);
        out.push({
          time: ts,
          date: dt,
          open: px,
          high: px,
          low: px,
          close: px,
          volume: barVol,
          vwap: cumVol > 0 && cumAmt > 0 ? cumAmt / cumVol : px,
        });
      }
      return { bars: out, prevClose };
    }

    const period = tf === '1w' ? 'week' : 'day';
    const res = await fetch(
      `https://web.ifzq.gtimg.cn/appstock/app/hkfqkline/get?param=${encodeURIComponent(
        hkCode
      )},${period},,,${limit},qfq`,
      { cache: 'no-store', signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return { bars: [], prevClose: null };
    const json = (await res.json()) as {
      data?: Record<string, Record<string, unknown>>;
    };
    const node = json?.data?.[hkCode];
    const rows = (node?.[`qfq${period}`] ?? node?.[period]) as unknown[];
    if (!Array.isArray(rows) || rows.length === 0) return { bars: [], prevClose: null };
    const out: MultiTfBar[] = [];
    for (const r of rows) {
      if (!Array.isArray(r) || r.length < 6) continue;
      const dt = String(r[0] ?? '').slice(0, 10);
      const o = Number(r[1]);
      const c = Number(r[2]);
      const h = Number(r[3]);
      const l = Number(r[4]);
      const v = Number(r[5]);
      if (!dt || !Number.isFinite(c) || c <= 0) continue;
      out.push({
        time: dt,
        date: dt,
        open: Number.isFinite(o) && o > 0 ? o : c,
        high: Number.isFinite(h) && h > 0 ? h : c,
        low: Number.isFinite(l) && l > 0 ? l : c,
        close: c,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
    return {
      bars: out.slice(-limit),
      prevClose: out.length >= 2 ? out[out.length - 2].close : null,
    };
  } catch {
    return { bars: [], prevClose: null };
  }
}

async function fetchGlobalMultiTf(
  market: GlobalMarketId,
  symbol: string,
  tf: KlineTimeframe,
  limit: number
): Promise<{ bars: MultiTfBar[]; prevClose: number | null }> {
  if (symbol === 'CHA50' && tf === 'intraday') {
    return { bars: [], prevClose: null };
  }
  if (market === 'US') {
    const sinaRes = await fetchSinaUsKline(symbol, tf, limit);
    if (sinaRes.bars.length >= 2) return sinaRes;
  }
  if (market === 'HK' && (tf === '1d' || tf === '1w' || tf === 'intraday')) {
    const hkRes = await fetchTencentHkKline(symbol, tf, limit);
    if (hkRes.bars.length >= 2) return hkRes;
  }
  if ((tf === '1d' || symbol === 'CHA50') && tf !== 'intraday' && market !== 'CRYPTO') {
    const bars = await fetchSymbolHistoryForChart(market, symbol);
    const sliced = bars.slice(-limit).map((b) => ({
      time: b.date,
      date: b.date,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: 0,
    }));
    return {
      bars: sliced,
      prevClose: sliced.length >= 2 ? sliced[sliced.length - 2].close : null,
    };
  }

  if (market === 'CRYPTO') {
    const instId = symbol.endsWith('-SWAP') ? symbol : `${symbol}-SWAP`;
    const okxBar =
      tf === 'intraday'
        ? '1m'
        : tf === '5m'
          ? '5m'
          : tf === '15m'
            ? '15m'
            : tf === '30m'
              ? '30m'
              : tf === '1h'
                ? '1H'
                : tf === '1d'
                  ? '1D'
                  : '1W';
    const effLimit = tf === 'intraday' ? 240 : limit;
    try {
      const res = await fetch(
        `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(
          instId
        )}&bar=${okxBar}&limit=${effLimit}`,
        { cache: 'no-store', signal: AbortSignal.timeout(5000) }
      );
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as { data?: string[][] } | null;
        const raw = json?.data ?? [];
        const out: MultiTfBar[] = [];
        let cumPV = 0;
        let cumV = 0;
        for (let i = raw.length - 1; i >= 0; i--) {
          const row = raw[i];
          const ms = Number(row?.[0]);
          const o = Number(row?.[1]);
          const h = Number(row?.[2]);
          const l = Number(row?.[3]);
          const c = Number(row?.[4]);
          const vol = Number(row?.[7] ?? row?.[5]) || 0;
          if (!Number.isFinite(ms) || !Number.isFinite(c) || c <= 0) continue;
          const dateIso = new Date(ms + 8 * 3600_000).toISOString();
          const typical = ((o > 0 ? o : c) + (h > 0 ? h : c) + (l > 0 ? l : c) + c) / 4;
          const vSafe = Math.max(0, vol);
          cumPV += typical * vSafe;
          cumV += vSafe;
          out.push({
            time: tf === '1w' || tf === '1d' ? dateIso.slice(0, 10) : Math.floor(ms / 1000),
            date:
              tf === '1w' || tf === '1d'
                ? dateIso.slice(0, 10)
                : dateIso.slice(0, 16).replace('T', ' '),
            open: o > 0 ? o : c,
            high: h > 0 ? h : c,
            low: l > 0 ? l : c,
            close: c,
            volume: vol,
            vwap: tf === 'intraday' ? (cumV > 0 ? cumPV / cumV : c) : undefined,
          });
        }
        if (out.length >= 2) {
          return {
            bars: out,
            prevClose: out[0].open,
          };
        }
      }
    } catch {
      // OKX timeout/failure: fall through to Gate.io candlesticks
    }

    // Gate.io 永续合约 K 线兜底（国内直连稳定）
    try {
      const clean = symbol.toUpperCase().replace(/-SWAP$/, '');
      const contract = clean.includes('-USDT')
        ? clean.replace('-USDT', '_USDT')
        : `${clean}_USDT`;
      const gateInterval =
        tf === 'intraday'
          ? '1m'
          : tf === '5m'
            ? '5m'
            : tf === '15m'
              ? '15m'
              : tf === '30m'
                ? '30m'
                : tf === '1h'
                  ? '1h'
                  : tf === '1d'
                    ? '1d'
                    : '7d';
      const gRes = await fetch(
        `https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=${encodeURIComponent(
          contract
        )}&interval=${gateInterval}&limit=${Math.min(effLimit, 300)}`,
        {
          cache: 'no-store',
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (gRes.ok) {
        const rows = (await gRes.json().catch(() => null)) as
          | { t?: number; o?: string; h?: string; l?: string; c?: string; v?: number; sum?: string }[]
          | null;
        const out: MultiTfBar[] = [];
        let cumPV = 0;
        let cumV = 0;
        for (const row of Array.isArray(rows) ? rows : []) {
          const sec = Number(row.t);
          const o = Number(row.o);
          const h = Number(row.h);
          const l = Number(row.l);
          const c = Number(row.c);
          const vol = Number(row.sum ?? row.v) || 0;
          if (!Number.isFinite(sec) || !Number.isFinite(c) || c <= 0) continue;
          const dateIso = new Date(sec * 1000 + 8 * 3600_000).toISOString();
          const typical = ((o > 0 ? o : c) + (h > 0 ? h : c) + (l > 0 ? l : c) + c) / 4;
          const vSafe = Math.max(0, vol);
          cumPV += typical * vSafe;
          cumV += vSafe;
          out.push({
            time: tf === '1w' || tf === '1d' ? dateIso.slice(0, 10) : sec,
            date:
              tf === '1w' || tf === '1d'
                ? dateIso.slice(0, 10)
                : dateIso.slice(0, 16).replace('T', ' '),
            open: o > 0 ? o : c,
            high: h > 0 ? h : c,
            low: l > 0 ? l : c,
            close: c,
            volume: vol,
            vwap: tf === 'intraday' ? (cumV > 0 ? cumPV / cumV : c) : undefined,
          });
        }
        if (out.length > 0) {
          return {
            bars: out,
            prevClose: out[0].open,
          };
        }
      }
    } catch {
      // non-fatal
    }
    return { bars: [], prevClose: null };
  }

  // Yahoo Finance multi-timeframe & intraday
  const yInterval =
    tf === 'intraday'
      ? '2m'
      : tf === '5m'
        ? '5m'
        : tf === '15m'
          ? '15m'
          : tf === '30m'
            ? '30m'
            : tf === '1h'
              ? '1h'
              : '1wk';
  const yRange =
    tf === 'intraday'
      ? '1d'
      : tf === '5m'
        ? '5d'
        : tf === '15m'
          ? '5d'
          : tf === '30m'
            ? '1mo'
            : tf === '1h'
              ? '1mo'
              : '2y';
  let res: Response;
  try {
    res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        symbol
      )}?range=${yRange}&interval=${yInterval}`,
      {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(5000),
      }
    );
  } catch {
    return { bars: [], prevClose: null };
  }
  if (!res.ok) return { bars: [], prevClose: null };
  const json = (await res.json()) as {
    chart?: {
      result?: {
        meta?: { chartPreviousClose?: number; previousClose?: number };
        timestamp?: number[];
        indicators?: {
          quote?: {
            open?: (number | null)[];
            high?: (number | null)[];
            low?: (number | null)[];
            close?: (number | null)[];
            volume?: (number | null)[];
          }[];
        };
      }[];
    };
  };
  const r = json?.chart?.result?.[0];
  const prevRaw = Number(r?.meta?.previousClose ?? r?.meta?.chartPreviousClose);
  const prevClose = Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : null;
  const tsList = r?.timestamp ?? [];
  const q = r?.indicators?.quote?.[0];
  const out: MultiTfBar[] = [];
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < (q?.close?.length ?? 0); i++) {
    const ts = tsList[i];
    const c = q?.close?.[i];
    if (!ts || typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const o = typeof q?.open?.[i] === 'number' && q.open[i]! > 0 ? q.open[i]! : c;
    const h = typeof q?.high?.[i] === 'number' && q.high[i]! > 0 ? q.high[i]! : c;
    const l = typeof q?.low?.[i] === 'number' && q.low[i]! > 0 ? q.low[i]! : c;
    const vol = typeof q?.volume?.[i] === 'number' ? q.volume[i]! : 0;
    const typical = (h + l + c) / 3;
    cumPV += typical * Math.max(0, vol);
    cumV += Math.max(0, vol);
    const dateIso = new Date(ts * 1000).toISOString();
    out.push({
      time: tf === '1w' ? dateIso.slice(0, 10) : ts,
      date: tf === '1w' ? dateIso.slice(0, 10) : dateIso.slice(0, 16).replace('T', ' '),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: vol,
      vwap: tf === 'intraday' ? (cumV > 0 ? cumPV / cumV : c) : undefined,
    });
  }
  return {
    bars: tf === 'intraday' ? out : out.slice(-limit),
    prevClose,
  };
}

async function handleGET(req: NextRequest) {
  await connection();
  try {
    const marketRaw = (req.nextUrl.searchParams.get('market') ?? 'A').toUpperCase();
    const symbol = (req.nextUrl.searchParams.get('symbol') ?? '').trim();
    const tf = normalizeTf(req.nextUrl.searchParams.get('tf'));
    const fqt = normalizeFqt(req.nextUrl.searchParams.get('fqt'));
    const limit = Math.min(240, Math.max(20, Number(req.nextUrl.searchParams.get('limit') ?? 120) || 120));

    if (!symbol) {
      return NextResponse.json({ error: '缺少 symbol 参数' }, { status: 400 });
    }

    const market: AllMarketTabId =
      marketRaw === 'A' || isGlobalMarketId(marketRaw) ? (marketRaw as AllMarketTabId) : 'A';

    const data =
      market === 'A'
        ? await fetchAShareMultiTf(symbol, tf, fqt, limit)
        : await fetchGlobalMultiTf(market, symbol, tf, limit);

    return NextResponse.json({
      ok: true,
      market,
      symbol,
      tf,
      fqt,
      prevClose: data.prevClose,
      bars: data.bars,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '多周期 K 线数据拉取失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
