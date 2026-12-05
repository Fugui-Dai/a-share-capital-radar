import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchEtfDailyBars, httpGetJsonWithRetry } from '@/lib/eastmoney-etf';
import { fetchSymbolHistoryForChart } from '@/lib/global-market-feeds';
import { GLOBAL_MARKET_IDS, type AllMarketTabId, type GlobalMarketId } from '@/lib/global-markets';
import { normalizeToTsCode, tsCodeToSecid } from '@/lib/live-quotes';

type KlineTimeframe = '15m' | '1h' | '1d' | '1w';

interface MultiTfBar {
  time: string | number; // string YYYY-MM-DD for 1d/1w; unix sec for 15m/1h
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function isGlobalMarketId(v: string): v is GlobalMarketId {
  return (GLOBAL_MARKET_IDS as string[]).includes(v);
}

function normalizeTf(raw: string | null): KlineTimeframe {
  const s = (raw ?? '1d').toLowerCase();
  if (s === '15m' || s === '1h' || s === '1w') return s;
  return '1d';
}

function parseEmBarTimeToUnixSec(rawDateTime: string): number {
  // Eastmoney intraday format: "2026-12-04 14:45" (Asia/Shanghai UTC+8)
  const m = rawDateTime.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return 0;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

async function fetchAShareMultiTf(
  symbol: string,
  tf: KlineTimeframe,
  limit: number
): Promise<MultiTfBar[]> {
  if (tf === '1d') {
    const bars = await fetchEtfDailyBars(symbol, limit);
    return bars.map((b) => ({
      time: b.date,
      date: b.date,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.turnoverYuan ?? 0,
    }));
  }

  const tsCode = normalizeToTsCode(symbol) ?? symbol;
  const secid = tsCodeToSecid(tsCode);
  if (!secid) return [];

  const klt = tf === '15m' ? 15 : tf === '1h' ? 60 : 102;
  const url = `http://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=${klt}&fqt=1&end=20500101&lmt=${limit}`;
  const json = await httpGetJsonWithRetry<{ data?: { klines?: string[] } }>(url, 1);
  const klines = json?.data?.klines ?? [];
  const out: MultiTfBar[] = [];
  for (const line of klines) {
    const parts = String(line).split(',');
    const dt = parts[0] ?? '';
    const o = Number(parts[1]) || 0;
    const c = Number(parts[2]) || 0;
    const h = Number(parts[3]) || 0;
    const l = Number(parts[4]) || 0;
    const turnover = Number(parts[6]) || 0;
    if (!dt || c <= 0) continue;
    const isIntraday = tf === '15m' || tf === '1h';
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
  return out;
}

async function fetchGlobalMultiTf(
  market: GlobalMarketId,
  symbol: string,
  tf: KlineTimeframe,
  limit: number
): Promise<MultiTfBar[]> {
  if (tf === '1d' || symbol === 'CHA50') {
    const bars = await fetchSymbolHistoryForChart(market, symbol);
    return bars.slice(-limit).map((b) => ({
      time: b.date,
      date: b.date,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: 0,
    }));
  }

  if (market === 'CRYPTO') {
    const instId = symbol.endsWith('-SWAP') ? symbol : `${symbol}-SWAP`;
    const okxBar = tf === '15m' ? '15m' : tf === '1h' ? '1H' : '1W';
    const res = await fetch(
      `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${okxBar}&limit=${limit}`,
      { cache: 'no-store', signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: string[][] };
    const raw = json?.data ?? [];
    const out: MultiTfBar[] = [];
    for (let i = raw.length - 1; i >= 0; i--) {
      const row = raw[i];
      const ms = Number(row?.[0]);
      const o = Number(row?.[1]);
      const h = Number(row?.[2]);
      const l = Number(row?.[3]);
      const c = Number(row?.[4]);
      const vol = Number(row?.[7] ?? row?.[5]) || 0;
      if (!Number.isFinite(ms) || !Number.isFinite(c) || c <= 0) continue;
      const dateIso = new Date(ms).toISOString();
      out.push({
        time: tf === '1w' ? dateIso.slice(0, 10) : Math.floor(ms / 1000),
        date: tf === '1w' ? dateIso.slice(0, 10) : dateIso.slice(0, 16).replace('T', ' '),
        open: o > 0 ? o : c,
        high: h > 0 ? h : c,
        low: l > 0 ? l : c,
        close: c,
        volume: vol,
      });
    }
    return out;
  }

  // Yahoo Finance multi-timeframe
  const yInterval = tf === '15m' ? '15m' : tf === '1h' ? '1h' : '1wk';
  const yRange = tf === '15m' ? '5d' : tf === '1h' ? '1mo' : '2y';
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol
    )}?range=${yRange}&interval=${yInterval}`,
    {
      cache: 'no-store',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(6000),
    }
  );
  if (!res.ok) return [];
  const json = (await res.json()) as {
    chart?: {
      result?: {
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
  const tsList = r?.timestamp ?? [];
  const q = r?.indicators?.quote?.[0];
  const out: MultiTfBar[] = [];
  for (let i = 0; i < (q?.close?.length ?? 0); i++) {
    const ts = tsList[i];
    const c = q?.close?.[i];
    if (!ts || typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const dateIso = new Date(ts * 1000).toISOString();
    out.push({
      time: tf === '1w' ? dateIso.slice(0, 10) : ts,
      date: tf === '1w' ? dateIso.slice(0, 10) : dateIso.slice(0, 16).replace('T', ' '),
      open: typeof q?.open?.[i] === 'number' && q.open[i]! > 0 ? q.open[i]! : c,
      high: typeof q?.high?.[i] === 'number' && q.high[i]! > 0 ? q.high[i]! : c,
      low: typeof q?.low?.[i] === 'number' && q.low[i]! > 0 ? q.low[i]! : c,
      close: c,
      volume: typeof q?.volume?.[i] === 'number' ? q.volume[i]! : 0,
    });
  }
  return out.slice(-limit);
}

export async function GET(req: NextRequest) {
  await connection();
  try {
    const marketRaw = (req.nextUrl.searchParams.get('market') ?? 'A').toUpperCase();
    const symbol = (req.nextUrl.searchParams.get('symbol') ?? '').trim();
    const tf = normalizeTf(req.nextUrl.searchParams.get('tf'));
    const limit = Math.min(240, Math.max(20, Number(req.nextUrl.searchParams.get('limit') ?? 120) || 120));

    if (!symbol) {
      return NextResponse.json({ error: '缺少 symbol 参数' }, { status: 400 });
    }

    const market: AllMarketTabId =
      marketRaw === 'A' || isGlobalMarketId(marketRaw) ? (marketRaw as AllMarketTabId) : 'A';

    const bars =
      market === 'A'
        ? await fetchAShareMultiTf(symbol, tf, limit)
        : await fetchGlobalMultiTf(market, symbol, tf, limit);

    return NextResponse.json({
      ok: true,
      market,
      symbol,
      tf,
      bars,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '多周期 K 线数据拉取失败' },
      { status: 500 }
    );
  }
}
