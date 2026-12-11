import {
  GLOBAL_ANCHOR_INSTRUMENTS,
  GLOBAL_INSTRUMENTS,
  GLOBAL_MARKET_IDS,
  GLOBAL_MARKET_META,
  getGlobalMarketSessionStatus,
  resolveExchangeMaxLeverage,
  type GlobalInstrumentSpec,
  type GlobalMarketId,
} from './global-markets';
import {
  getFxToCny,
  type GlobalFxRates,
  type GlobalMarketAssetFactor,
  type GlobalMarketDriverSummary,
  type GlobalMarketFeedBundle,
} from './global-paper-types';
import { readGlobalPaperStore } from './global-paper-trading';
import { getGlobalKlineDiskCache } from './disk-cache';
import { getDataRoot, isCurrentTenantOwner, OWNER_TENANT_ID, runWithTenant } from './tenant-context';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALPHA_FACTOR_KEYS,
  computeRawFactorVector,
  evaluateCrossSectionalAlpha,
  type RawFactorVector,
} from './quant-alpha-engine';
import { recordLiveCrossSectionSnapshot } from './feature-store';
import { evaluateStockNewsImpact, getCachedNewsHeadlines } from './news-catalyst';
import { getActiveTrainedModel, predictMetaWinProbability } from './quant-ml-trainer';
import { registerServerCacheClearer } from './server-cache-registry';
import { getStrategyPlaybook, type FactorMultiplierSet } from './strategy-playbook';
import { evaluateNegativeIcShield } from './pod-bandit-router';

export interface DailyBar {
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface DatedDailyBar extends DailyBar {
  date: string;
  open: number;
  volume?: number;
}

interface CachedBundle {
  expiresAt: number;
  data: GlobalMarketFeedBundle;
}

interface CachedKlines {
  expiresAt: number;
  bars: DailyBar[];
  latestPrice?: number;
  prevClose?: number;
}

const BUNDLE_TTL_MS = 6_000;
const KLINE_TTL_MS = 60_000;

const globalFeedCacheKey = '__globalMarketFeedCache__' as const;
const globalKlineCacheKey = '__globalMarketKlineCache__' as const;
const globalLastFxKey = '__globalLastGoodFx__' as const;

function getLastGoodFx(): GlobalFxRates | null {
  const g = globalThis as unknown as Record<string, GlobalFxRates | undefined>;
  return g[globalLastFxKey] ?? null;
}

function setLastGoodFx(fx: GlobalFxRates) {
  const g = globalThis as unknown as Record<string, GlobalFxRates | undefined>;
  g[globalLastFxKey] = fx;
}

function getBundleCache(): CachedBundle | null {
  const g = globalThis as unknown as Record<string, CachedBundle | undefined>;
  const c = g[globalFeedCacheKey];
  if (c && Date.now() < c.expiresAt) return c;
  return null;
}

function setBundleCache(data: GlobalMarketFeedBundle) {
  const g = globalThis as unknown as Record<string, CachedBundle | undefined>;
  g[globalFeedCacheKey] = { expiresAt: Date.now() + BUNDLE_TTL_MS, data };
  persistBundleSnapshot(data);
}

function getKlineMap(): Map<string, CachedKlines> {
  const g = globalThis as unknown as Record<string, Map<string, CachedKlines> | undefined>;
  if (!g[globalKlineCacheKey]) {
    g[globalKlineCacheKey] = new Map<string, CachedKlines>();
  }
  return g[globalKlineCacheKey]!;
}

registerServerCacheClearer('global-market-feeds', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g[globalFeedCacheKey];
  delete g['__globalHotYahooCache__'];
  delete g['__globalOkxDiscoveryCache__'];
  delete g['__globalPrevDynamicSymbols__'];
  delete g[prevDynamicSymbolsKey];
  delete g[globalLastFxKey];
  const klineMap = g[globalKlineCacheKey];
  if (klineMap instanceof Map) {
    klineMap.clear();
  }
  const histMap = g['__globalBacktestHistCache__'];
  if (histMap instanceof Map) {
    histMap.clear();
  }
});

const YAHOO_BLOCKED_TTL_MS = 5 * 60_000;
const yahooBlockKey = '__yahooBlockedUntilMs__' as const;

function isYahooBlocked(): boolean {
  const g = globalThis as unknown as Record<string, number | undefined>;
  return typeof g[yahooBlockKey] === 'number' && Date.now() < g[yahooBlockKey]!;
}

function tripYahooBlocked(): void {
  const g = globalThis as unknown as Record<string, number | undefined>;
  g[yahooBlockKey] = Date.now() + YAHOO_BLOCKED_TTL_MS;
}

async function fetchYahooBars(
  symbol: string,
  forceRefresh = false
): Promise<{ bars: DailyBar[]; price: number | null; prevClose: number | null; stale?: boolean }> {
  const cache = getKlineMap();
  const cached = cache.get(`yahoo:${symbol}`);
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return {
      bars: cached.bars,
      price: cached.latestPrice ?? null,
      prevClose: cached.prevClose ?? null,
    };
  }
  if (isYahooBlocked()) {
    return {
      bars: cached?.bars ?? [],
      price: cached?.latestPrice ?? null,
      prevClose: cached?.prevClose ?? null,
      stale: true,
    };
  }

  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        symbol
      )}?range=3mo&interval=1d&includePrePost=true`,
      {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!res.ok) {
      if (res.status === 403 || res.status === 429) tripYahooBlocked();
      return {
        bars: cached?.bars ?? [],
        price: cached?.latestPrice ?? null,
        prevClose: cached?.prevClose ?? null,
        stale: true,
      };
    }
    const json = (await res.json()) as {
      chart?: {
        result?: {
          meta?: {
            marketState?: string;
            regularMarketPrice?: number;
            preMarketPrice?: number;
            postMarketPrice?: number;
            previousClose?: number;
          };
          indicators?: {
            quote?: {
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
    const q = r?.indicators?.quote?.[0];
    const highs = q?.high ?? [];
    const lows = q?.low ?? [];
    const closes = q?.close ?? [];
    const volumes = q?.volume ?? [];
    const bars: DailyBar[] = [];

    for (let i = 0; i < closes.length; i++) {
      const c = closes[i];
      if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
      const h = typeof highs[i] === 'number' && Number.isFinite(highs[i]!) ? highs[i]! : c;
      const l = typeof lows[i] === 'number' && Number.isFinite(lows[i]!) ? lows[i]! : c;
      const v =
        typeof volumes[i] === 'number' && Number.isFinite(volumes[i]!) && volumes[i]! >= 0
          ? volumes[i]!
          : undefined;
      bars.push({ high: h, low: l, close: c, volume: v });
    }

    const mktState = r?.meta?.marketState ?? '';
    const extPrice =
      (mktState === 'PRE' || mktState === 'PREPRE') &&
      typeof r?.meta?.preMarketPrice === 'number' &&
      r.meta.preMarketPrice > 0
        ? r.meta.preMarketPrice
        : (mktState === 'POST' || mktState === 'POSTPOST') &&
            typeof r?.meta?.postMarketPrice === 'number' &&
            r.meta.postMarketPrice > 0
          ? r.meta.postMarketPrice
          : null;

    const metaPrice =
      extPrice ??
      (typeof r?.meta?.regularMarketPrice === 'number' && r.meta.regularMarketPrice > 0
        ? r.meta.regularMarketPrice
        : bars[bars.length - 1]?.close ?? null);
    const prevClose =
      extPrice && typeof r?.meta?.regularMarketPrice === 'number' && r.meta.regularMarketPrice > 0
        ? r.meta.regularMarketPrice
        : bars.length >= 2
          ? bars[bars.length - 2].close
          : typeof r?.meta?.previousClose === 'number'
            ? r.meta.previousClose
            : metaPrice;

    if (bars.length > 0) {
      const entry: CachedKlines = {
        expiresAt: Date.now() + KLINE_TTL_MS,
        bars,
        latestPrice: metaPrice ?? undefined,
        prevClose: prevClose ?? undefined,
      };
      cache.set(`yahoo:${symbol}`, entry);
      getGlobalKlineDiskCache<CachedKlines>().set(`yahoo:${symbol}`, entry);
    }
    return { bars, price: metaPrice, prevClose };
  } catch {
    const diskHit = cached ?? getGlobalKlineDiskCache<CachedKlines>().get(`yahoo:${symbol}`);
    return {
      bars: diskHit?.bars ?? [],
      price: diskHit?.latestPrice ?? null,
      prevClose: diskHit?.prevClose ?? null,
      stale: true,
    };
  }
}

/**
 * Stage-1 high-throughput Yahoo /v8/finance/spark batch loader (20 symbols per HTTP call)
 * so 200+ global stocks load 3mo daily closes & live prices in ~1s without triggering 429 limits.
 */
async function fetchYahooSparkBatch(
  symbols: string[],
  forceRefresh = false
): Promise<Map<string, { bars: DailyBar[]; price: number | null; prevClose: number | null; stale?: boolean }>> {
  const cache = getKlineMap();
  const out = new Map<
    string,
    { bars: DailyBar[]; price: number | null; prevClose: number | null; stale?: boolean }
  >();
  // 磁盘快照超过该时长即视为过期现价：仍可提供 K 线指标，但不得冒充实时报价
  const SPARK_PRICE_LIVE_MS = 3 * 60_000;
  const toFetch: string[] = [];

  const diskCache = getGlobalKlineDiskCache<CachedKlines>();
  const SPARK_DISK_FRESH_MS = 20 * 60_000;

  for (const sym of symbols) {
    const cached = cache.get(`spark:${sym}`);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt && cached.bars.length > 0) {
      out.set(sym, {
        bars: cached.bars,
        price: cached.latestPrice ?? null,
        prevClose: cached.prevClose ?? null,
      });
    } else {
      const diskMeta = !forceRefresh ? diskCache.getMeta(`spark:${sym}`) : null;
      if (
        diskMeta &&
        diskMeta.value.bars.length > 0 &&
        (Date.now() - diskMeta.savedAt < SPARK_DISK_FRESH_MS || isYahooBlocked())
      ) {
        out.set(sym, {
          bars: diskMeta.value.bars,
          price: diskMeta.value.latestPrice ?? null,
          prevClose: diskMeta.value.prevClose ?? null,
          stale: Date.now() - diskMeta.savedAt > SPARK_PRICE_LIVE_MS,
        });
        if (Date.now() - diskMeta.savedAt <= SPARK_PRICE_LIVE_MS) {
          cache.set(`spark:${sym}`, {
            ...diskMeta.value,
            expiresAt: Date.now() + 90_000,
          });
        }
      } else {
        toFetch.push(sym);
      }
    }
  }

  if (isYahooBlocked()) {
    for (const sym of toFetch) {
      const diskHit = diskCache.get(`spark:${sym}`);
      if (diskHit && diskHit.bars.length > 0) {
        out.set(sym, {
          bars: diskHit.bars,
          price: diskHit.latestPrice ?? null,
          prevClose: diskHit.prevClose ?? null,
          stale: true,
        });
      }
    }
    return out;
  }

  for (let i = 0; i < toFetch.length; i += 80) {
    if (isYahooBlocked()) break;
    const wave = toFetch.slice(i, i + 80);
    const chunkCalls: Promise<void>[] = [];
    for (let j = 0; j < wave.length; j += 20) {
      const chunk = wave.slice(j, j + 20);
      chunkCalls.push(
        (async () => {
          if (isYahooBlocked()) return;
          try {
            const url = `https://query1.finance.yahoo.com/v8/finance/spark?symbols=${encodeURIComponent(
              chunk.join(',')
            )}&range=3mo&interval=1d`;
            const res = await fetch(url, {
              cache: 'no-store',
              headers: { 'User-Agent': 'Mozilla/5.0' },
              signal: AbortSignal.timeout(5000),
            });
            if (!res.ok) {
              if (res.status === 403 || res.status === 429) tripYahooBlocked();
              return;
            }
            const json = (await res.json()) as Record<
              string,
              {
                previousClose?: number;
                chartPreviousClose?: number;
                fulldayPrice?: number;
                close?: (number | null)[];
              }
            >;
            for (const sym of chunk) {
              const item = json?.[sym];
              const rawCloses = item?.close ?? [];
              const bars: DailyBar[] = [];
              for (const c of rawCloses) {
                if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
                  bars.push({ high: c, low: c, close: c });
                }
              }
              if (bars.length === 0) continue;
              const price =
                typeof item?.fulldayPrice === 'number' && item.fulldayPrice > 0
                  ? item.fulldayPrice
                  : bars[bars.length - 1].close;
              const prevClose =
                typeof item?.previousClose === 'number' && item.previousClose > 0
                  ? item.previousClose
                  : bars.length >= 2
                    ? bars[bars.length - 2].close
                    : price;
              const entry = { bars, price, prevClose };
              out.set(sym, entry);
              const cachedObj: CachedKlines = {
                expiresAt: Date.now() + 180_000,
                bars,
                latestPrice: price,
                prevClose,
              };
              cache.set(`spark:${sym}`, cachedObj);
              diskCache.set(`spark:${sym}`, cachedObj);
            }
          } catch {
            // fallback to stale spark cache if any
          }
        })()
      );
    }
    await Promise.all(chunkCalls);
  }

  return out;
}

async function fetchSinaCha50Bars(forceRefresh = false): Promise<DailyBar[]> {
  const cache = getKlineMap();
  const cached = cache.get('sina:CHA50CFD');
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) return cached.bars;

  try {
    const res = await fetch(
      'https://stock2.finance.sina.com.cn/futures/api/json.php/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=CHA50CFD',
      {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://finance.sina.com.cn/' },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!res.ok) return cached?.bars ?? [];
    const arr = (await res.json()) as { high?: string; low?: string; close?: string }[];
    if (!Array.isArray(arr)) return cached?.bars ?? [];
    const bars: DailyBar[] = [];
    for (const row of arr.slice(-80)) {
      const c = Number(row.close);
      const h = Number(row.high) || c;
      const l = Number(row.low) || c;
      if (Number.isFinite(c) && c > 0) bars.push({ high: h, low: l, close: c });
    }
    cache.set('sina:CHA50CFD', { expiresAt: Date.now() + KLINE_TTL_MS, bars });
    return bars;
  } catch {
    return cached?.bars ?? [];
  }
}

/** OKX 不可达时的日 K 兜底：Gate.io USDT 永续（BTC-USDT-SWAP → BTC_USDT），国内直连可用。 */
async function fetchGateCandles(instId: string): Promise<DailyBar[]> {
  const contract = instId.replace(/-SWAP$/, '').replace('-', '_');
  try {
    const res = await fetch(
      `https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=${encodeURIComponent(
        contract
      )}&interval=1d&limit=75`,
      {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as { h?: string; l?: string; c?: string }[];
    const bars: DailyBar[] = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const c = Number(row?.c);
      const h = Number(row?.h);
      const l = Number(row?.l);
      if (Number.isFinite(c) && c > 0) {
        bars.push({
          high: Number.isFinite(h) && h > 0 ? h : c,
          low: Number.isFinite(l) && l > 0 ? l : c,
          close: c,
        });
      }
    }
    return bars;
  } catch {
    return [];
  }
}

async function fetchOkxCandles(instId: string, forceRefresh = false): Promise<DailyBar[]> {
  const cache = getKlineMap();
  const cached = cache.get(`okx:${instId}`);
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) return cached.bars;
  const bars = await fetchOkxCandlesRaw(instId);
  if (bars.length > 0) {
    cache.set(`okx:${instId}`, { expiresAt: Date.now() + KLINE_TTL_MS, bars });
    return bars;
  }
  const gateBars = await fetchGateCandles(instId);
  if (gateBars.length > 0) {
    cache.set(`okx:${instId}`, { expiresAt: Date.now() + KLINE_TTL_MS, bars: gateBars });
    return gateBars;
  }
  return cached?.bars ?? [];
}

async function fetchOkxCandlesRaw(instId: string): Promise<DailyBar[]> {
  try {
    const url = `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(
      instId
    )}&bar=1D&limit=75`;
    let res = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4500),
    });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 450));
      res = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(4500),
      });
    }
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: string[][] };
    const raw = json?.data ?? [];
    // OKX returns newest first -> reverse to chronological oldest->newest
    const bars: DailyBar[] = [];
    for (let i = raw.length - 1; i >= 0; i--) {
      const row = raw[i];
      const h = Number(row?.[2]);
      const l = Number(row?.[3]);
      const c = Number(row?.[4]);
      if (Number.isFinite(c) && c > 0) {
        bars.push({
          high: Number.isFinite(h) ? h : c,
          low: Number.isFinite(l) ? l : c,
          close: c,
        });
      }
    }
    return bars;
  } catch {
    return [];
  }
}

interface SinaLivePacket {
  fx: GlobalFxRates;
  usEtfQuotes: Map<string, { price: number; changePct: number }>;
  hfFutures: Map<string, { price: number; prevClose: number; changePct: number }>;
  indexQuotes: Map<string, { price: number; changePct: number }>;
}

async function fetchYahooFxFallback(): Promise<GlobalFxRates | null> {
  try {
    const [usdcny, usdhkd, usdjpy, usdkrw, usdtwd] = await Promise.all([
      fetchYahooBars('USDCNY=X'),
      fetchYahooBars('HKD=X'),
      fetchYahooBars('JPY=X'),
      fetchYahooBars('KRW=X'),
      fetchYahooBars('TWD=X'),
    ]);
    if (!usdcny.price || usdcny.price <= 0) return null;
    const usdCny = Number(usdcny.price.toFixed(4));
    const hkdRate = usdhkd.price && usdhkd.price > 0 ? usdhkd.price : null;
    const jpyRate = usdjpy.price && usdjpy.price > 0 ? usdjpy.price : null;
    const krwRate = usdkrw.price && usdkrw.price > 0 ? usdkrw.price : null;
    const twdRate = usdtwd.price && usdtwd.price > 0 ? usdtwd.price : null;
    return {
      USD_CNY: usdCny,
      HKD_CNY: hkdRate ? usdCny / hkdRate : 0,
      JPY_CNY: jpyRate ? usdCny / jpyRate : 0,
      KRW_CNY: krwRate ? usdCny / krwRate : 0,
      TWD_CNY: twdRate ? usdCny / twdRate : 0,
      USDT_CNY: usdCny,
      usdcnhChgPct:
        usdcny.prevClose && usdcny.prevClose > 0
          ? Number((((usdcny.price - usdcny.prevClose) / usdcny.prevClose) * 100).toFixed(2))
          : null,
      usdhkd: hkdRate,
      usdhkdChgPct: null,
      usdjpy: jpyRate,
      usdjpyChgPct: null,
      usdkrw: krwRate,
      usdkrwChgPct: null,
      usdtwd: twdRate,
      usdtwdChgPct: null,
      fxLive: true,
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function fetchSinaLivePacket(): Promise<SinaLivePacket> {
  const prevGood = getLastGoodFx();
  const unavailableFx: GlobalFxRates = prevGood
    ? { ...prevGood, fxLive: true, updatedAt: new Date().toISOString() }
    : {
        USD_CNY: 0,
        HKD_CNY: 0,
        JPY_CNY: 0,
        KRW_CNY: 0,
        TWD_CNY: 0,
        USDT_CNY: 0,
        usdcnhChgPct: null,
        usdhkd: null,
        usdhkdChgPct: null,
        usdjpy: null,
        usdjpyChgPct: null,
        usdkrw: null,
        usdkrwChgPct: null,
        usdtwd: null,
        usdtwdChgPct: null,
        fxLive: false,
        updatedAt: new Date().toISOString(),
      };

  const usEtfQuotes = new Map<string, { price: number; changePct: number }>();
  const hfFutures = new Map<string, { price: number; prevClose: number; changePct: number }>();
  const indexQuotes = new Map<string, { price: number; changePct: number }>();

  const keys = [
    'fx_susdcnh',
    'fx_susdhkd',
    'fx_shkdcny',
    'fx_susdjpy',
    'fx_susdkrw',
    'fx_susdtwd',
    'rt_hkHSI',
    'b_NKY',
    'b_KOSPI',
    'gb_spy',
    'gb_qqq',
    'gb_dia',
    'gb_iwm',
    'gb_soxx',
    'gb_xlk',
    'gb_gld',
    'gb_tlt',
    'gb_ewj',
    'gb_dxj',
    'gb_ewy',
    'gb_ewt',
    'hf_CHA50CFD',
    'hf_NQ',
    'hf_ES',
    'hf_GC',
    'hf_CL',
    'hf_NG',
  ];
  // 目录中所有带新浪外盘期货代码 (hf_*) 的合约一并拉取，避免 Yahoo 403 时非核心期货全部无价
  for (const spec of GLOBAL_INSTRUMENTS) {
    const k = spec.sinaQuoteKey;
    if (k && k.startsWith('hf_') && !keys.includes(k)) keys.push(k);
  }

  try {
    const res = await fetch(`https://hq.sinajs.cn/list=${keys.join(',')}`, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://finance.sina.com.cn/',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      const yahooFx = !prevGood ? await fetchYahooFxFallback() : null;
      return { fx: yahooFx ?? unavailableFx, usEtfQuotes, hfFutures, indexQuotes };
    }

    const buf = await res.arrayBuffer();
    const text = new TextDecoder('gbk').decode(buf);
    const parseLine = (key: string) => {
      const m = text.match(new RegExp(`hq_str_${key}="([^"]*)"`));
      return m ? m[1].split(',') : null;
    };

    const parseFx = (key: string) => {
      const arr = parseLine(key);
      if (!arr || arr.length <= 10) return { price: null, chgPct: null };
      const price = Number(arr[1]);
      const prev = Number(arr[5]) || Number(arr[3]);
      if (Number.isFinite(price) && price > 0) {
        const chgPct =
          Number.isFinite(prev) && prev > 0
            ? Number((((price - prev) / prev) * 100).toFixed(2))
            : null;
        return { price, chgPct };
      }
      return { price: null, chgPct: null };
    };

    const usdcnh = parseFx('fx_susdcnh');
    const usdhkd = parseFx('fx_susdhkd');
    const hkdcny = parseFx('fx_shkdcny');
    const usdjpy = parseFx('fx_susdjpy');
    const usdkrw = parseFx('fx_susdkrw');
    const usdtwd = parseFx('fx_susdtwd');

    let fx: GlobalFxRates = unavailableFx;
    if (usdcnh.price) {
      const usdCny = usdcnh.price;
      const resolvedHkdCny =
        hkdcny.price && hkdcny.price > 0
          ? hkdcny.price
          : usdhkd.price && usdhkd.price > 0
            ? usdCny / usdhkd.price
            : prevGood?.HKD_CNY ?? 0;
      fx = {
        USD_CNY: usdCny,
        HKD_CNY: resolvedHkdCny,
        JPY_CNY: usdjpy.price ? usdCny / usdjpy.price : prevGood?.JPY_CNY ?? 0,
        KRW_CNY: usdkrw.price ? usdCny / usdkrw.price : prevGood?.KRW_CNY ?? 0,
        TWD_CNY: usdtwd.price ? usdCny / usdtwd.price : prevGood?.TWD_CNY ?? 0,
        USDT_CNY: usdCny,
        usdcnhChgPct: usdcnh.chgPct,
        usdhkd: usdhkd.price ?? prevGood?.usdhkd ?? null,
        usdhkdChgPct: usdhkd.chgPct ?? prevGood?.usdhkdChgPct ?? null,
        usdjpy: usdjpy.price ?? prevGood?.usdjpy ?? null,
        usdjpyChgPct: usdjpy.chgPct ?? prevGood?.usdjpyChgPct ?? null,
        usdkrw: usdkrw.price ?? prevGood?.usdkrw ?? null,
        usdkrwChgPct: usdkrw.chgPct ?? prevGood?.usdkrwChgPct ?? null,
        usdtwd: usdtwd.price ?? prevGood?.usdtwd ?? null,
        usdtwdChgPct: usdtwd.chgPct ?? prevGood?.usdtwdChgPct ?? null,
        fxLive: true,
        updatedAt: new Date().toISOString(),
      };
      setLastGoodFx(fx);
    } else if (!prevGood) {
      const yahooFx = await fetchYahooFxFallback();
      if (yahooFx) {
        fx = yahooFx;
        setLastGoodFx(fx);
      }
    }

    for (const key of keys.filter((k) => k.startsWith('gb_'))) {
      const arr = parseLine(key);
      if (!arr || arr.length < 4) continue;
      const price = Number(arr[1]);
      const pct = Number(arr[2]);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(pct)) {
        usEtfQuotes.set(key, { price, changePct: Number(pct.toFixed(2)) });
      }
    }

    for (const key of keys.filter((k) => k.startsWith('hf_'))) {
      const arr = parseLine(key);
      if (!arr || arr.length <= 7) continue;
      const price = Number(arr[0]);
      const prevClose = Number(arr[7]);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(prevClose) && prevClose > 0) {
        hfFutures.set(key, {
          price,
          prevClose,
          changePct: Number((((price - prevClose) / prevClose) * 100).toFixed(2)),
        });
      }
    }

    for (const [key, sym] of [
      ['b_NKY', 'N225'],
      ['b_KOSPI', 'KOSPI'],
    ] as const) {
      const arr = parseLine(key);
      if (!arr || arr.length < 4) continue;
      const price = Number(arr[1]);
      const pct = Number(arr[3]);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(pct)) {
        indexQuotes.set(sym, { price, changePct: Number(pct.toFixed(2)) });
      }
    }

    const hsiArr = parseLine('rt_hkHSI');
    if (hsiArr && hsiArr.length > 8) {
      const price = Number(hsiArr[6]);
      const pct = Number(hsiArr[8]);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(pct)) {
        indexQuotes.set('HSI', { price, changePct: Number(pct.toFixed(2)) });
      }
    }

    return { fx, usEtfQuotes, hfFutures, indexQuotes };
  } catch {
    const yahooFx = !prevGood ? await fetchYahooFxFallback() : null;
    return { fx: yahooFx ?? unavailableFx, usEtfQuotes, hfFutures, indexQuotes };
  }
}

/**
 * 批量拉取美股 (gb_*) 与港股 (rt_hk*) 的新浪秒级实时现价，
 * 覆盖所有自选/持仓/热门动态标的，解决 Yahoo 行情延迟或卡在昨收价的问题。
 */
async function fetchSinaBatchSpotQuotes(
  specs: GlobalInstrumentSpec[]
): Promise<Map<string, { price: number; prevClose: number; changePct: number }>> {
  const out = new Map<string, { price: number; prevClose: number; changePct: number }>();
  const keyToSym = new Map<string, { symbol: string; kind: 'US' | 'HK' }>();

  for (const spec of specs) {
    if (spec.market === 'US' && /^[A-Za-z0-9.-]{1,12}$/.test(spec.symbol)) {
      const sinaKey = `gb_${spec.symbol.toLowerCase().replace(/-/g, '.')}`;
      keyToSym.set(sinaKey, { symbol: spec.symbol, kind: 'US' });
    } else if (spec.market === 'HK') {
      const m = /^(\d{1,5})\.HK$/i.exec(spec.symbol);
      if (m) {
        const sinaKey = `rt_hk${m[1].padStart(5, '0')}`;
        keyToSym.set(sinaKey, { symbol: spec.symbol, kind: 'HK' });
      }
    }
  }

  const allKeys = Array.from(keyToSym.keys());
  if (allKeys.length === 0) return out;

  const chunks: string[][] = [];
  for (let i = 0; i < allKeys.length; i += 60) {
    chunks.push(allKeys.slice(i, i + 60));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const res = await fetch(`https://hq.sinajs.cn/list=${chunk.join(',')}`, {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://finance.sina.com.cn/',
          },
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        const text = new TextDecoder('gbk').decode(buf);
        for (const key of chunk) {
          const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const altEscaped = key.includes('.') ? key.replace(/\./g, '\\$') : null;
          const m =
            text.match(new RegExp(`hq_str_${escaped}="([^"]*)"`)) ??
            (altEscaped ? text.match(new RegExp(`hq_str_${altEscaped}="([^"]*)"`)) : null);
          if (!m || !m[1]) continue;
          const arr = m[1].split(',');
          const meta = keyToSym.get(key);
          if (!meta) continue;
          if (meta.kind === 'US' && arr.length >= 27) {
            const price = Number(arr[1]);
            const pct = Number(arr[2]);
            const prev = Number(arr[26]);
            if (Number.isFinite(price) && price > 0 && Number.isFinite(pct)) {
              const prevClose =
                Number.isFinite(prev) && prev > 0
                  ? prev
                  : pct > -99.9
                    ? price / (1 + pct / 100)
                    : price;
              out.set(meta.symbol, {
                price,
                prevClose,
                changePct: Number(pct.toFixed(2)),
              });
            }
          } else if (meta.kind === 'HK' && arr.length >= 9) {
            const price = Number(arr[6]);
            const prev = Number(arr[3]);
            const pct = Number(arr[8]);
            if (Number.isFinite(price) && price > 0 && Number.isFinite(pct)) {
              const prevClose =
                Number.isFinite(prev) && prev > 0
                  ? prev
                  : pct > -99.9
                    ? price / (1 + pct / 100)
                    : price;
              out.set(meta.symbol, {
                price,
                prevClose,
                changePct: Number(pct.toFixed(2)),
              });
            }
          }
        }
      } catch {
        // non-fatal; Yahoo quote stays as fallback
      }
    })
  );

  return out;
}

/**
 * 批量拉取日股 (.T) 与韩股 (.KS/.KQ) 的 Naver Finance 实时现价（国内直连 ~250ms）。
 */
async function fetchNaverJpKrSpotQuotes(
  specs: GlobalInstrumentSpec[]
): Promise<Map<string, { price: number; prevClose: number; changePct: number }>> {
  const out = new Map<string, { price: number; prevClose: number; changePct: number }>();
  const targets = specs.filter(
    (s) =>
      (s.market === 'JP' && /^[0-9A-Z]{4}\.T$/i.test(s.symbol)) ||
      (s.market === 'KR' && /^\d{6}\.(KS|KQ)$/i.test(s.symbol))
  );
  if (targets.length === 0) return out;

  const parseNum = (v: unknown) => {
    const n = Number(String(v ?? '').replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : NaN;
  };

  const batchSize = 25;
  for (let i = 0; i < targets.length; i += batchSize) {
    const slice = targets.slice(i, i + batchSize);
    await Promise.all(
      slice.map(async (spec) => {
        try {
          const url =
            spec.market === 'JP'
              ? `https://api.stock.naver.com/stock/${encodeURIComponent(spec.symbol)}/basic`
              : `https://m.stock.naver.com/api/stock/${encodeURIComponent(
                  spec.symbol.split('.')[0]
                )}/basic`;
          const res = await fetch(url, {
            cache: 'no-store',
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(4000),
          });
          if (!res.ok) return;
          const json = (await res.json()) as {
            closePrice?: string | number;
            compareToPreviousClosePrice?: string | number;
            fluctuationsRatio?: string | number;
          };
          const price = parseNum(json?.closePrice);
          const pct = parseNum(json?.fluctuationsRatio);
          const delta = parseNum(json?.compareToPreviousClosePrice);
          if (!Number.isFinite(price) || price <= 0) return;
          const changePct = Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0;
          const prevClose =
            Number.isFinite(delta) && price - delta > 0
              ? price - delta
              : changePct > -99.9
                ? price / (1 + changePct / 100)
                : price;
          out.set(spec.symbol, { price, prevClose, changePct });
        } catch {
          // non-fatal
        }
      })
    );
  }
  return out;
}

/**
 * 批量拉取全部台股 (.TW / .TWO) 的台湾证交所官方实时现价（分批防超限，支持撮合间隙回退最优买一/卖一）。
 */
async function fetchTwseBatchSpotQuotes(
  specs: GlobalInstrumentSpec[]
): Promise<Map<string, { price: number; prevClose: number; changePct: number }>> {
  const out = new Map<string, { price: number; prevClose: number; changePct: number }>();
  const codeToSym = new Map<string, string>();
  const channels: string[] = [];
  for (const spec of specs) {
    if (spec.market !== 'TW') continue;
    const m = /^(\d{4,6})\.(TW|TWO)$/i.exec(spec.symbol);
    if (!m) continue;
    const code = m[1];
    const exPrefix = m[2].toUpperCase() === 'TWO' ? 'otc' : 'tse';
    if (!codeToSym.has(code)) {
      codeToSym.set(code, spec.symbol);
      channels.push(`${exPrefix}_${code}.tw`);
    }
  }
  if (channels.length === 0) return out;
  const firstLevel = (raw?: string) => {
    const n = Number(String(raw ?? '').split('_')[0]);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const chunks: string[][] = [];
  for (let i = 0; i < channels.length; i += 40) {
    chunks.push(channels.slice(i, i + 40));
  }
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const res = await fetch(
          `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(
            chunk.join('|')
          )}&json=1&delay=0`,
          {
            cache: 'no-store',
            headers: {
              'User-Agent': 'Mozilla/5.0',
              Referer: 'https://mis.twse.com.tw/stock/index.jsp',
            },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          msgArray?: { c?: string; z?: string; y?: string; o?: string; b?: string; a?: string }[];
        };
        for (const row of json?.msgArray ?? []) {
          const code = String(row.c ?? '').trim();
          const sym = codeToSym.get(code);
          if (!sym) continue;
          const prev = Number(row.y) || 0;
          const rawZ = Number(row.z);
          const price =
            (Number.isFinite(rawZ) && rawZ > 0 ? rawZ : 0) ||
            firstLevel(row.b) ||
            firstLevel(row.a) ||
            Number(row.o) ||
            prev;
          if (price > 0 && prev > 0) {
            out.set(sym, {
              price,
              prevClose: prev,
              changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
            });
          }
        }
      } catch {
        // non-fatal
      }
    })
  );
  return out;
}

async function fetchTwseLiveQuotes(): Promise<
  Map<string, { price: number; prevClose: number; changePct: number }>
> {
  const out = new Map<string, { price: number; prevClose: number; changePct: number }>();
  try {
    const res = await fetch(
      'https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw|tse_0050.tw|tse_0056.tw|tse_00878.tw&json=1&delay=0',
      {
        cache: 'no-store',
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Referer: 'https://mis.twse.com.tw/stock/index.jsp',
        },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) return out;
    const json = (await res.json()) as {
      msgArray?: { c?: string; z?: string; y?: string; o?: string }[];
    };
    for (const row of json?.msgArray ?? []) {
      const code = String(row.c ?? '').trim();
      const prev = Number(row.y) || 0;
      const rawZ = Number(row.z);
      const price = Number.isFinite(rawZ) && rawZ > 0 ? rawZ : Number(row.o) || prev;
      if (code && price > 0 && prev > 0) {
        out.set(`tse_${code}.tw`, {
          price,
          prevClose: prev,
          changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
        });
      }
    }
  } catch {
    // ignore transient TWSE errors
  }
  return out;
}

interface OkxTickerInfo {
  price: number;
  prev24h: number;
  changePct: number;
  volume24hUsd: number;
}

interface DynamicHotOkxCandidate {
  instId: string;
  symbol: string;
  coinName: string;
  ticker: OkxTickerInfo;
}

const hotYahooCacheKey = '__globalHotYahooCache__' as const;
const okxDiscoveryCacheKey = '__globalOkxDiscoveryCache__' as const;
const prevDynamicSymbolsKey = '__globalPrevDynamicSymbols_v2__' as const;
const DISCOVERY_TTL_MS = 90_000;

/**
 * Quota-protected multi-channel candidate merger:
 * Guarantees stealth breakout / low-PE high-ROE sleepers are never crowded out
 * by high-volatility day gainers, while strictly deduplicating by symbol.
 */
export function mergeMultiChannelCandidates<T extends { spec: GlobalInstrumentSpec; score: number }>(
  primary: T[],
  stealth: T[],
  totalCap: number,
  minStealthQuota: number
): GlobalInstrumentSpec[] {
  const sortedPrimary = [...primary].sort((a, b) => b.score - a.score);
  const sortedStealth = [...stealth].sort((a, b) => b.score - a.score);
  const out: GlobalInstrumentSpec[] = [];
  const seen = new Set<string>();

  const stealthQuota = Math.min(minStealthQuota, sortedStealth.length, totalCap);
  const primaryQuota = Math.max(0, totalCap - stealthQuota);

  for (const item of sortedPrimary) {
    if (out.length >= primaryQuota) break;
    if (seen.has(item.spec.symbol)) continue;
    seen.add(item.spec.symbol);
    out.push(item.spec);
  }

  for (const item of sortedStealth) {
    if (out.length >= totalCap) break;
    if (seen.has(item.spec.symbol)) continue;
    seen.add(item.spec.symbol);
    out.push(item.spec);
  }

  // Backfill any remaining capacity from primary if stealth had duplicates
  for (const item of sortedPrimary) {
    if (out.length >= totalCap) break;
    if (seen.has(item.spec.symbol)) continue;
    seen.add(item.spec.symbol);
    out.push(item.spec);
  }

  return out;
}

async function fetchYahooDynamicHotSpecs(
  anchorSet: Set<string>,
  forceRefresh = false
): Promise<{
  specs: GlobalInstrumentSpec[];
  rawHkCount: number;
  rawUsCount: number;
  rawJpCount: number;
  rawTwCount: number;
  rawKrCount: number;
  rawFutCount: number;
}> {
  const g = globalThis as unknown as Record<
    string,
    | {
        expiresAt: number;
        specs: GlobalInstrumentSpec[];
        rawHkCount: number;
        rawUsCount: number;
        rawJpCount: number;
        rawTwCount: number;
        rawKrCount: number;
        rawFutCount: number;
      }
    | undefined
  >;
  const cached = g[hotYahooCacheKey];
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return {
      specs: cached.specs,
      rawHkCount: cached.rawHkCount ?? 0,
      rawUsCount: cached.rawUsCount,
      rawJpCount: cached.rawJpCount,
      rawTwCount: cached.rawTwCount,
      rawKrCount: cached.rawKrCount,
      rawFutCount: cached.rawFutCount,
    };
  }

  const specs: GlobalInstrumentSpec[] = [];
  let rawHkCount = 0;
  let rawUsCount = 0;
  let rawJpCount = 0;
  let rawTwCount = 0;
  let rawKrCount = 0;
  let rawFutCount = 0;
  try {
    const yf = (scrId: string, count: number) => {
      if (isYahooBlocked()) return Promise.resolve(null);
      return fetch(
        `https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?formatted=false&scrIds=${scrId}&count=${count}`,
        {
          cache: 'no-store',
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(4500),
        }
      )
        .then((r) => {
          if (r.status === 403 || r.status === 429) tripYahooBlocked();
          return r.ok ? r.json() : null;
        })
        .catch(() => null);
    };

    const nv = (path: string) =>
      fetch(`https://m.stock.naver.com/api/stocks/${path}?page=1&pageSize=100`, {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

    const tvScan = (mkt: string, body: Record<string, unknown>) =>
      fetch(`https://scanner.tradingview.com/${mkt}/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(4800),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

    const [
      activesRes,
      growthRes,
      gainersRes,
      losersRes,
      smallCapRes,
      valueRes,
      twTrendRes,
      twseAllRes,
      krKospiMv,
      krKospiUp,
      krKosdaqMv,
      krKosdaqUp,
      jpTvRes,
      hkTvRes,
      futTvRes,
      usTvBreakoutRes,
      usTvValueGrowthRes,
      hkTvStealthRes,
      jpTvStealthRes,
      krTvStealthRes,
      twTvStealthRes,
    ] = await Promise.all([
      yf('most_actives', 100),
      yf('growth_technology_stocks', 100),
      yf('day_gainers', 80),
      yf('day_losers', 60),
      yf('aggressive_small_caps', 80),
      yf('undervalued_large_caps', 60),
      fetch('https://query1.finance.yahoo.com/v1/finance/trending/TW?count=40', {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch('https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL', {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(5000),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      nv('marketValue/KOSPI'),
      nv('up/KOSPI'),
      nv('marketValue/KOSDAQ'),
      nv('up/KOSDAQ'),
      tvScan('japan', {
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'Value.Traded'],
        sort: { sortBy: 'Value.Traded', sortOrder: 'desc' },
        range: [0, 220],
      }),
      tvScan('hongkong', {
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'Value.Traded'],
        sort: { sortBy: 'Value.Traded', sortOrder: 'desc' },
        range: [0, 220],
      }),
      tvScan('futures', {
        filter: [
          {
            left: 'exchange',
            operation: 'in_range',
            right: ['CME_MINI', 'CBOT_MINI', 'CBOT', 'NYMEX', 'COMEX', 'ICEUS'],
          },
        ],
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc'],
        sort: { sortBy: 'volume', sortOrder: 'desc' },
        range: [0, 200],
      }),
      // Stealth Breakout & Value-Growth Full-Market Channels (eliminates quiet-sleeper blind spots)
      tvScan('america', {
        filter: [
          { left: 'close', operation: 'greater', right: 5 },
          { left: 'Value.Traded', operation: 'greater', right: 15_000_000 },
          { left: 'relative_volume_10d_calc', operation: 'greater', right: 1.5 },
          { left: 'change', operation: 'in_range', right: [-2, 12] },
          { left: 'close', operation: 'egreater', right: 'SMA20' },
        ],
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'Value.Traded'],
        sort: { sortBy: 'relative_volume_10d_calc', sortOrder: 'desc' },
        range: [0, 90],
      }),
      tvScan('america', {
        filter: [
          { left: 'close', operation: 'greater', right: 8 },
          { left: 'Value.Traded', operation: 'greater', right: 10_000_000 },
          { left: 'price_earnings_ttm', operation: 'in_range', right: [3, 28] },
          { left: 'return_on_equity', operation: 'greater', right: 12 },
          { left: 'close', operation: 'egreater', right: 'SMA20' },
        ],
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'Value.Traded'],
        sort: { sortBy: 'return_on_equity', sortOrder: 'desc' },
        range: [0, 70],
      }),
      tvScan('hongkong', {
        filter: [
          { left: 'close', operation: 'greater', right: 1.2 },
          { left: 'Value.Traded', operation: 'greater', right: 10_000_000 },
          { left: 'relative_volume_10d_calc', operation: 'greater', right: 1.4 },
          { left: 'close', operation: 'egreater', right: 'SMA20' },
        ],
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'Value.Traded'],
        sort: { sortBy: 'relative_volume_10d_calc', sortOrder: 'desc' },
        range: [0, 90],
      }),
      tvScan('japan', {
        filter: [
          { left: 'close', operation: 'greater', right: 100 },
          { left: 'Value.Traded', operation: 'greater', right: 200_000_000 },
          { left: 'relative_volume_10d_calc', operation: 'greater', right: 1.4 },
          { left: 'close', operation: 'egreater', right: 'SMA20' },
        ],
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'Value.Traded'],
        sort: { sortBy: 'relative_volume_10d_calc', sortOrder: 'desc' },
        range: [0, 90],
      }),
      tvScan('korea', {
        filter: [
          { left: 'close', operation: 'greater', right: 2000 },
          { left: 'Value.Traded', operation: 'greater', right: 3_000_000_000 },
          { left: 'relative_volume_10d_calc', operation: 'greater', right: 1.4 },
          { left: 'close', operation: 'egreater', right: 'SMA20' },
        ],
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'Value.Traded'],
        sort: { sortBy: 'relative_volume_10d_calc', sortOrder: 'desc' },
        range: [0, 80],
      }),
      tvScan('taiwan', {
        filter: [
          { left: 'close', operation: 'greater', right: 15 },
          { left: 'Value.Traded', operation: 'greater', right: 40_000_000 },
          { left: 'relative_volume_10d_calc', operation: 'greater', right: 1.4 },
          { left: 'close', operation: 'egreater', right: 'SMA20' },
        ],
        columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'Value.Traded'],
        sort: { sortBy: 'relative_volume_10d_calc', sortOrder: 'desc' },
        range: [0, 80],
      }),
    ]);

    type YahooScreenerQuote = {
      symbol?: string;
      shortName?: string;
      regularMarketPrice?: number;
      regularMarketChangePercent?: number;
      regularMarketVolume?: number;
    };
    const extractQuotes = (raw: unknown): YahooScreenerQuote[] =>
      (
        raw as {
          finance?: { result?: { quotes?: YahooScreenerQuote[] }[] };
        } | null
      )?.finance?.result?.[0]?.quotes ?? [];

    // 1. US Discovery: Dual-Dimension Rank (|Change%| + log10(Volume)) across 6 Yahoo screeners -> Top 115
    const combinedUs: { q: YahooScreenerQuote; tag: string }[] = [
      ...extractQuotes(gainersRes).map((q) => ({ q, tag: '美股领涨动能' })),
      ...extractQuotes(losersRes).map((q) => ({ q, tag: '美股异动空头' })),
      ...extractQuotes(activesRes).map((q) => ({ q, tag: '美股放量活跃' })),
      ...extractQuotes(growthRes).map((q) => ({ q, tag: '美股科技成长' })),
      ...extractQuotes(smallCapRes).map((q) => ({ q, tag: '美股高弹中小盘' })),
      ...extractQuotes(valueRes).map((q) => ({ q, tag: '美股大盘价值' })),
    ];
    rawUsCount = combinedUs.length;
    const usBestMap = new Map<string, { spec: GlobalInstrumentSpec; score: number }>();
    for (const { q, tag } of combinedUs) {
      const sym = String(q.symbol ?? '').trim().toUpperCase();
      if (!/^[A-Z]{2,5}(-[A-Z])?$/.test(sym) || anchorSet.has(sym)) continue;
      if (typeof q.regularMarketPrice === 'number' && q.regularMarketPrice < 5) continue;
      const vol = typeof q.regularMarketVolume === 'number' ? q.regularMarketVolume : 0;
      if (vol > 0 && vol < 350_000) continue;
      const absChg = Math.abs(Number(q.regularMarketChangePercent ?? 0));
      const score = absChg * 1.6 + Math.log10(Math.max(1e5, vol || 500_000)) * 1.2;
      const prev = usBestMap.get(sym);
      if (!prev || score > prev.score) {
        usBestMap.set(sym, {
          score,
          spec: {
            symbol: sym,
            name: String(q.shortName || sym).slice(0, 14),
            market: 'US',
            category: tag,
            currency: 'USD',
            source: 'yahoo',
            sourceSymbol: sym,
            decimals: 2,
            maintenanceMarginRate: 0.2,
            defaultStopPct: 6.0,
            defaultTrailingPct: 4.0,
          },
        });
      }
    }
    type TvScanRes = {
      totalCount?: number;
      data?: { s?: string; d?: (string | number | null)[] }[];
    } | null;

    // 1. US Discovery: Yahoo 6 Screeners + TradingView Full-Market Stealth Breakout & Value-Growth -> Top 220 (50 stealth quota)
    const usStealthScored: { spec: GlobalInstrumentSpec; score: number }[] = [];
    const seenUsStealth = new Set<string>();
    const ingestUsTvStealth = (raw: unknown, category: string) => {
      const tv = raw as TvScanRes;
      for (const row of tv?.data ?? []) {
        const full = String(row.s ?? '');
        const d = row.d ?? [];
        const sym = String(d[0] ?? full.split(':')[1] ?? '').trim().toUpperCase();
        if (!/^[A-Z]{2,5}(-[A-Z])?$/.test(sym) || anchorSet.has(sym) || seenUsStealth.has(sym)) continue;
        const close = Number(d[2] ?? 0);
        const relVol = Number(d[5] ?? 1);
        const valTraded = Number(d[6] ?? 0);
        if (!Number.isFinite(close) || close < 5) continue;
        seenUsStealth.add(sym);
        usStealthScored.push({
          score: Math.min(5, Math.max(0.5, relVol)) * 2.2 + Math.log10(Math.max(1e6, valTraded)) * 1.1,
          spec: {
            symbol: sym,
            name: String(d[1] || sym).slice(0, 14),
            market: 'US',
            category,
            currency: 'USD',
            source: 'yahoo',
            sourceSymbol: sym,
            decimals: 2,
            maintenanceMarginRate: 0.2,
            defaultStopPct: 6.0,
            defaultTrailingPct: 4.0,
          },
        });
      }
      if ((tv?.totalCount ?? 0) > rawUsCount) rawUsCount = tv?.totalCount ?? rawUsCount;
    };
    ingestUsTvStealth(usTvBreakoutRes, '美股潜伏放量突破');
    ingestUsTvStealth(usTvValueGrowthRes, '美股低估高ROE潜伏');

    // Yahoo 403 / TradingView 超时（国内直连常态）时退回内置非锚定目录，
    // 价格仍由新浪美股批量实时报价驱动，无报价的标的会在装配阶段被剔除。
    if (usBestMap.size === 0 && usStealthScored.length === 0) {
      for (const fallbackSpec of GLOBAL_INSTRUMENTS) {
        if (fallbackSpec.market === 'US' && !anchorSet.has(fallbackSpec.symbol)) {
          usBestMap.set(fallbackSpec.symbol, { score: 1, spec: fallbackSpec });
        }
      }
      rawUsCount = Math.max(rawUsCount, usBestMap.size);
    }

    specs.push(
      ...mergeMultiChannelCandidates([...usBestMap.values()], usStealthScored, 220, 50)
    );

    // 2. JP Discovery: TradingView Tokyo Stock Exchange Full-Market Dynamic Radar + Stealth Breakout -> Top 220 (45 stealth quota)
    const jpTv = jpTvRes as TvScanRes;
    const jpRows = jpTv?.data ?? [];
    rawJpCount = jpTv?.totalCount ?? jpRows.length;
    const jpScored: { spec: GlobalInstrumentSpec; score: number }[] = [];
    const seenJp = new Set<string>();
    for (const row of jpRows) {
      const full = String(row.s ?? '');
      const d = row.d ?? [];
      const code = String(d[0] ?? full.split(':')[1] ?? '').trim();
      if (!/^[0-9A-Z]{4}$/.test(code)) continue;
      const sym = `${code}.T`;
      if (anchorSet.has(sym) || seenJp.has(sym)) continue;
      const close = Number(d[2] ?? 0);
      const chg = Number(d[3] ?? 0);
      const vol = Number(d[4] ?? 0);
      const relVol = Number(d[5] ?? 1);
      const valTraded = Number(d[6] ?? 0);
      if (!Number.isFinite(close) || close < 100 || vol < 80_000) continue;
      seenJp.add(sym);
      const anomalyScore =
        Math.abs(chg) * 1.6 +
        Math.min(4.5, Math.max(0.5, relVol)) * 1.3 +
        Math.log10(Math.max(1e6, valTraded)) * 1.1;
      const desc = String(d[1] ?? code).slice(0, 14);
      jpScored.push({
        score: anomalyScore,
        spec: {
          symbol: sym,
          name: `${desc} (${code})`.slice(0, 16),
          market: 'JP',
          category: Math.abs(chg) >= 2.2 ? '日股强波动异动' : '东证活跃成交',
          currency: 'JPY',
          source: 'yahoo',
          sourceSymbol: sym,
          decimals: 0,
          maintenanceMarginRate: 0.2,
          defaultStopPct: 6.0,
          defaultTrailingPct: 4.0,
        },
      });
    }
    if (jpScored.length === 0) {
      // Graceful fallback to non-anchor JP catalog if TradingView scanner is temporarily throttled
      for (const fallbackSpec of GLOBAL_INSTRUMENTS) {
        if (fallbackSpec.market === 'JP' && !anchorSet.has(fallbackSpec.symbol)) {
          jpScored.push({ score: 1, spec: fallbackSpec });
        }
      }
      rawJpCount = jpScored.length;
    }
    const jpStealthScored: { spec: GlobalInstrumentSpec; score: number }[] = [];
    const seenJpStealth = new Set<string>();
    for (const row of ((jpTvStealthRes as TvScanRes)?.data ?? [])) {
      const full = String(row.s ?? '');
      const d = row.d ?? [];
      const code = String(d[0] ?? full.split(':')[1] ?? '').trim();
      if (!/^[0-9A-Z]{4}$/.test(code)) continue;
      const sym = `${code}.T`;
      if (anchorSet.has(sym) || seenJpStealth.has(sym)) continue;
      const close = Number(d[2] ?? 0);
      const relVol = Number(d[5] ?? 1);
      const valTraded = Number(d[6] ?? 0);
      if (!Number.isFinite(close) || close < 100) continue;
      seenJpStealth.add(sym);
      const desc = String(d[1] ?? code).slice(0, 14);
      jpStealthScored.push({
        score: Math.min(5, Math.max(0.5, relVol)) * 2.1 + Math.log10(Math.max(1e6, valTraded)) * 1.1,
        spec: {
          symbol: sym,
          name: `${desc} (${code})`.slice(0, 16),
          market: 'JP',
          category: '日股潜伏放量突破',
          currency: 'JPY',
          source: 'yahoo',
          sourceSymbol: sym,
          decimals: 0,
          maintenanceMarginRate: 0.2,
          defaultStopPct: 6.0,
          defaultTrailingPct: 4.0,
        },
      });
    }
    specs.push(...mergeMultiChannelCandidates(jpScored, jpStealthScored, 220, 45));

    // 2.5 HK Discovery: TradingView HKEX Full-Market Dynamic Radar (3,000+ universe) -> Top 115
    const hkTv = hkTvRes as TvScanRes;
    const hkRows = hkTv?.data ?? [];
    rawHkCount = hkTv?.totalCount ?? hkRows.length;
    const hkScored: { spec: GlobalInstrumentSpec; score: number }[] = [];
    const seenHk = new Set<string>();
    for (const row of hkRows) {
      const full = String(row.s ?? '');
      const d = row.d ?? [];
      const rawCode = String(d[0] ?? full.split(':')[1] ?? '').trim();
      if (!/^\d{1,5}$/.test(rawCode)) continue;
      const padded = rawCode.length <= 4 ? rawCode.padStart(4, '0') : rawCode;
      const sym = `${padded}.HK`;
      if (anchorSet.has(sym) || seenHk.has(sym)) continue;
      const close = Number(d[2] ?? 0);
      const chg = Number(d[3] ?? 0);
      const vol = Number(d[4] ?? 0);
      const relVol = Number(d[5] ?? 1);
      const valTraded = Number(d[6] ?? 0);
      if (!Number.isFinite(close) || close < 1.2 || valTraded < 15_000_000 || vol < 150_000) continue;
      seenHk.add(sym);
      const anomalyScore =
        Math.abs(chg) * 1.6 +
        Math.min(4.5, Math.max(0.5, relVol)) * 1.3 +
        Math.log10(Math.max(1e6, valTraded)) * 1.1;
      const desc = String(d[1] ?? padded).slice(0, 14);
      hkScored.push({
        score: anomalyScore,
        spec: {
          symbol: sym,
          name: `${desc} (${padded})`.slice(0, 16),
          market: 'HK',
          category: Math.abs(chg) >= 2.5 ? '港股强波动异动' : '港交所活跃成交',
          currency: 'HKD',
          source: 'yahoo',
          sourceSymbol: sym,
          decimals: close < 10 ? 3 : 2,
          maintenanceMarginRate: 0.2,
          defaultStopPct: 6.2,
          defaultTrailingPct: 4.2,
        },
      });
    }
    if (hkScored.length === 0) {
      for (const fallbackSpec of GLOBAL_INSTRUMENTS) {
        if (fallbackSpec.market === 'HK' && !anchorSet.has(fallbackSpec.symbol)) {
          hkScored.push({ score: 1, spec: fallbackSpec });
        }
      }
      rawHkCount = hkScored.length;
    }
    const hkStealthScored: { spec: GlobalInstrumentSpec; score: number }[] = [];
    const seenHkStealth = new Set<string>();
    for (const row of ((hkTvStealthRes as TvScanRes)?.data ?? [])) {
      const full = String(row.s ?? '');
      const d = row.d ?? [];
      const rawCode = String(d[0] ?? full.split(':')[1] ?? '').trim();
      if (!/^\d{1,5}$/.test(rawCode)) continue;
      const padded = rawCode.length <= 4 ? rawCode.padStart(4, '0') : rawCode;
      const sym = `${padded}.HK`;
      if (anchorSet.has(sym) || seenHkStealth.has(sym)) continue;
      const close = Number(d[2] ?? 0);
      const relVol = Number(d[5] ?? 1);
      const valTraded = Number(d[6] ?? 0);
      if (!Number.isFinite(close) || close < 1.2) continue;
      seenHkStealth.add(sym);
      const desc = String(d[1] ?? padded).slice(0, 14);
      hkStealthScored.push({
        score: Math.min(5, Math.max(0.5, relVol)) * 2.1 + Math.log10(Math.max(1e6, valTraded)) * 1.1,
        spec: {
          symbol: sym,
          name: `${desc} (${padded})`.slice(0, 16),
          market: 'HK',
          category: '港股潜伏放量突破',
          currency: 'HKD',
          source: 'yahoo',
          sourceSymbol: sym,
          decimals: close < 10 ? 3 : 2,
          maintenanceMarginRate: 0.2,
          defaultStopPct: 6.2,
          defaultTrailingPct: 4.2,
        },
      });
    }
    specs.push(...mergeMultiChannelCandidates(hkScored, hkStealthScored, 220, 45));

    // 3. TW Discovery: Merge TWSE Full-Exchange Dual-Dimension (Intraday Move × Turnover) + Yahoo Trending TW -> Top 110
    type TwseAllRow = {
      Code?: string;
      Name?: string;
      TradeValue?: string;
      OpeningPrice?: string;
      ClosingPrice?: string;
      Change?: string;
    };
    const twseRows: TwseAllRow[] = Array.isArray(twseAllRes) ? twseAllRes : [];
    const twBestMap = new Map<string, { spec: GlobalInstrumentSpec; score: number }>();
    for (const r of twseRows) {
      const code = String(r.Code ?? '').trim();
      if (!/^\d{4}$/.test(code)) continue;
      const sym = `${code}.TW`;
      if (anchorSet.has(sym)) continue;
      const tradeValue = Number(r.TradeValue) || 0;
      const close = Number(r.ClosingPrice) || 0;
      const open = Number(r.OpeningPrice) || close;
      const rawChg = Number(r.Change);
      if (tradeValue < 40_000_000 || close < 10) continue;
      const prevApprox = Number.isFinite(rawChg) && close > rawChg ? close - rawChg : open;
      const chgPct = prevApprox > 0 ? Math.abs(((close - prevApprox) / prevApprox) * 100) : 0;
      const score = chgPct * 1.6 + Math.log10(Math.max(1e7, tradeValue)) * 1.2;
      twBestMap.set(sym, {
        score,
        spec: {
          symbol: sym,
          name: r.Name ? `${String(r.Name).trim().slice(0, 8)} (${code})` : `台股活跃 ${code}`,
          market: 'TW',
          category: chgPct >= 2.5 ? '台交所动量异动' : '台交所成交龙头',
          currency: 'TWD',
          source: 'yahoo',
          sourceSymbol: sym,
          decimals: 2,
          maintenanceMarginRate: 0.2,
          defaultStopPct: 6.0,
          defaultTrailingPct: 4.2,
        },
      });
    }
    const twList = extractQuotes(twTrendRes);
    rawTwCount = Math.max(twList.length, twseRows.length);
    for (const q of twList) {
      const sym = String(q.symbol ?? '').trim().toUpperCase();
      if (!/^\d{4}\.(TW|TWO)$/.test(sym) || anchorSet.has(sym) || twBestMap.has(sym)) continue;
      const absChg = Math.abs(Number(q.regularMarketChangePercent ?? 1.5));
      twBestMap.set(sym, {
        score: absChg * 1.5 + 8,
        spec: {
          symbol: sym,
          name: `台股热 ${sym.split('.')[0]}`,
          market: 'TW',
          category: '台股热点雷达',
          currency: 'TWD',
          source: 'yahoo',
          sourceSymbol: sym,
          decimals: 2,
          maintenanceMarginRate: 0.2,
          defaultStopPct: 6.0,
          defaultTrailingPct: 4.2,
        },
      });
    }
    const twStealthScored: { spec: GlobalInstrumentSpec; score: number }[] = [];
    const seenTwStealth = new Set<string>();
    for (const row of ((twTvStealthRes as TvScanRes)?.data ?? [])) {
      const full = String(row.s ?? '');
      const d = row.d ?? [];
      const code = String(d[0] ?? full.split(':')[1] ?? '').trim();
      if (!/^\d{4}$/.test(code)) continue;
      const sym = `${code}.TW`;
      if (anchorSet.has(sym) || seenTwStealth.has(sym)) continue;
      const close = Number(d[2] ?? 0);
      const relVol = Number(d[5] ?? 1);
      const valTraded = Number(d[6] ?? 0);
      if (!Number.isFinite(close) || close < 15) continue;
      seenTwStealth.add(sym);
      const desc = String(d[1] ?? code).slice(0, 10);
      twStealthScored.push({
        score: Math.min(5, Math.max(0.5, relVol)) * 2.1 + Math.log10(Math.max(1e6, valTraded)) * 1.1,
        spec: {
          symbol: sym,
          name: `${desc} (${code})`.slice(0, 16),
          market: 'TW',
          category: '台股潜伏放量突破',
          currency: 'TWD',
          source: 'yahoo',
          sourceSymbol: sym,
          decimals: 2,
          maintenanceMarginRate: 0.2,
          defaultStopPct: 6.0,
          defaultTrailingPct: 4.2,
        },
      });
    }
    // TWSE openapi / Yahoo / TradingView 均不可达时退回内置非锚定目录（价格由 TWSE mis 实时批量报价驱动）
    if (twBestMap.size === 0 && twStealthScored.length === 0) {
      for (const fallbackSpec of GLOBAL_INSTRUMENTS) {
        if (fallbackSpec.market === 'TW' && !anchorSet.has(fallbackSpec.symbol)) {
          twBestMap.set(fallbackSpec.symbol, { score: 1, spec: fallbackSpec });
        }
      }
      rawTwCount = Math.max(rawTwCount, twBestMap.size);
    }
    specs.push(...mergeMultiChannelCandidates([...twBestMap.values()], twStealthScored, 190, 40));

    // 4. KR Discovery: Naver Finance KOSPI + KOSDAQ Movers & Liquidity Leaders -> Top 110
    type NaverStockRow = {
      itemCode?: string;
      stockName?: string;
      sosok?: string;
      fluctuationsRatio?: string | number;
      accumulatedTradingValue?: string | number;
    };
    const extractNaver = (raw: unknown): NaverStockRow[] =>
      (raw as { stocks?: NaverStockRow[] } | null)?.stocks ?? [];
    const naverCombined = [
      ...extractNaver(krKospiUp).map((s) => ({ s, tag: 'KOSPI强势动量', boost: 2.5 })),
      ...extractNaver(krKosdaqUp).map((s) => ({ s, tag: 'KOSDAQ高波热点', boost: 2.5 })),
      ...extractNaver(krKospiMv).map((s) => ({ s, tag: 'KOSPI放量主力', boost: 1.0 })),
      ...extractNaver(krKosdaqMv).map((s) => ({ s, tag: 'KOSDAQ科斯达克龙头', boost: 1.0 })),
    ];
    rawKrCount = naverCombined.length;
    const krBestMap = new Map<string, { spec: GlobalInstrumentSpec; score: number }>();
    for (const { s, tag, boost } of naverCombined) {
      const code = String(s.itemCode ?? '').trim();
      if (!/^\d{6}$/.test(code)) continue;
      const suffix = s.sosok === '1' ? 'KQ' : 'KS';
      const sym = `${code}.${suffix}`;
      if (anchorSet.has(sym)) continue;
      const absChg = Math.abs(Number(String(s.fluctuationsRatio ?? '0').replace(/,/g, '')) || 0);
      const tvNum = Number(String(s.accumulatedTradingValue ?? '0').replace(/,/g, '')) || 0;
      const score = absChg * 1.5 + boost + Math.log10(Math.max(100, tvNum)) * 1.1;
      const prev = krBestMap.get(sym);
      if (!prev || score > prev.score) {
        krBestMap.set(sym, {
          score,
          spec: {
            symbol: sym,
            name: String(s.stockName || code).slice(0, 12),
            market: 'KR',
            category: tag,
            currency: 'KRW',
            source: 'yahoo',
            sourceSymbol: sym,
            decimals: 0,
            maintenanceMarginRate: 0.2,
            defaultStopPct: 6.0,
            defaultTrailingPct: 4.2,
          },
        });
      }
    }
    const krStealthScored: { spec: GlobalInstrumentSpec; score: number }[] = [];
    const seenKrStealth = new Set<string>();
    for (const row of ((krTvStealthRes as TvScanRes)?.data ?? [])) {
      const full = String(row.s ?? '');
      const d = row.d ?? [];
      const code = String(d[0] ?? full.split(':')[1] ?? '').trim();
      if (!/^\d{6}$/.test(code)) continue;
      const exch = full.split(':')[0]?.toUpperCase();
      const suffix = exch === 'KOSDAQ' ? 'KQ' : 'KS';
      const sym = `${code}.${suffix}`;
      if (anchorSet.has(sym) || seenKrStealth.has(sym)) continue;
      const close = Number(d[2] ?? 0);
      const relVol = Number(d[5] ?? 1);
      const valTraded = Number(d[6] ?? 0);
      if (!Number.isFinite(close) || close < 2000) continue;
      seenKrStealth.add(sym);
      const desc = String(d[1] ?? code).slice(0, 12);
      krStealthScored.push({
        score: Math.min(5, Math.max(0.5, relVol)) * 2.1 + Math.log10(Math.max(1e6, valTraded)) * 1.1,
        spec: {
          symbol: sym,
          name: desc,
          market: 'KR',
          category: '韩股潜伏放量突破',
          currency: 'KRW',
          source: 'yahoo',
          sourceSymbol: sym,
          decimals: 0,
          maintenanceMarginRate: 0.2,
          defaultStopPct: 6.0,
          defaultTrailingPct: 4.2,
        },
      });
    }
    specs.push(...mergeMultiChannelCandidates([...krBestMap.values()], krStealthScored, 190, 40));

    // 5. FUT Discovery: TradingView CME/CBOT/NYMEX/COMEX/ICEUS Continuous Contracts + Dynamic Softs/FX Pool
    const futTv = futTvRes as TvScanRes;
    const futRows = futTv?.data ?? [];
    const futBestMap = new Map<string, { spec: GlobalInstrumentSpec; score: number }>();
    rawFutCount = futTv?.totalCount ?? futRows.length;
    for (const row of futRows) {
      const full = String(row.s ?? '');
      if (!full.endsWith('1!')) continue;
      const rawName = full.split(':')[1] ?? '';
      const root = rawName.replace(/1!$/, '');
      if (!/^[A-Z0-9]{1,5}$/.test(root)) continue;
      const ySym = `${root}=F`;
      if (anchorSet.has(ySym)) continue;
      const d = row.d ?? [];
      const chg = Number(d[3] ?? 0);
      const vol = Number(d[4] ?? 0);
      const relVol = Number(d[5] ?? 1);
      const score =
        Math.abs(chg) * 1.8 +
        Math.min(4, Math.max(0.5, relVol)) * 1.2 +
        Math.log10(Math.max(100, vol));
      const prev = futBestMap.get(ySym);
      if (!prev || score > prev.score) {
        futBestMap.set(ySym, {
          score,
          spec: {
            symbol: ySym,
            name: String(d[1] || `${root} 期货`).slice(0, 16),
            market: 'FUT',
            category: Math.abs(chg) >= 1.5 ? '全球期货动量异动' : '活跃主力连续合约',
            currency: 'USD',
            source: 'yahoo',
            sourceSymbol: ySym,
            decimals: Number(d[2] ?? 0) < 10 ? 3 : 2,
            maintenanceMarginRate: 0.08,
            defaultStopPct: 5.5,
            defaultTrailingPct: 3.8,
          },
        });
      }
    }
    // Include verified non-anchor commodities/rates/FX contracts from extended catalog so agriculture/softs/FX rotate cleanly too
    for (const extFut of GLOBAL_INSTRUMENTS) {
      if (extFut.market !== 'FUT' || anchorSet.has(extFut.symbol) || futBestMap.has(extFut.symbol)) {
        continue;
      }
      futBestMap.set(extFut.symbol, {
        score: 2.5,
        spec: { ...extFut, category: `热点·${extFut.category}` },
      });
    }
    specs.push(
      ...[...futBestMap.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, 110)
        .map((x) => x.spec)
    );
  } catch {
    // ignore transient screener fetch errors
  }

  if (specs.length > 0) {
    g[hotYahooCacheKey] = {
      expiresAt: Date.now() + DISCOVERY_TTL_MS,
      specs,
      rawHkCount,
      rawUsCount,
      rawJpCount,
      rawTwCount,
      rawKrCount,
      rawFutCount,
    };
  }
  return { specs, rawHkCount, rawUsCount, rawJpCount, rawTwCount, rawKrCount, rawFutCount };
}

const okxInstLeverCacheKey = '__globalOkxInstrumentsLeverCache__' as const;
const OKX_LEVER_TTL_MS = 60 * 60_000;

async function fetchOkxSwapMaxLeverages(forceRefresh = false): Promise<Map<string, number>> {
  const g = globalThis as unknown as Record<
    string,
    { expiresAt: number; levers: Map<string, number> } | undefined
  >;
  const cached = g[okxInstLeverCacheKey];
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached.levers;
  }

  const levers = new Map<string, number>();
  try {
    const res = await fetch('https://www.okx.com/api/v5/public/instruments?instType=SWAP', {
      cache: 'no-store',
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: { instId?: string; settleCcy?: string; lever?: string }[];
      };
      for (const row of json?.data ?? []) {
        const id = row.instId ?? '';
        if (!id.endsWith('-USDT-SWAP')) continue;
        const lv = Math.floor(Number(row.lever));
        if (Number.isFinite(lv) && lv >= 1) {
          levers.set(id, lv);
        }
      }
      if (levers.size > 0) {
        g[okxInstLeverCacheKey] = {
          expiresAt: Date.now() + OKX_LEVER_TTL_MS,
          levers,
        };
      }
    }
  } catch {
    if (cached) return cached.levers;
  }
  return levers.size > 0 ? levers : (cached?.levers ?? levers);
}

type GateFuturesTickerRow = {
  contract?: string;
  last?: string;
  change_percentage?: string;
  volume_24h_quote?: string;
  volume_24h_settle?: string;
  funding_rate?: string;
  index_price?: string;
  highest_bid?: string;
  lowest_ask?: string;
  highest_size?: string;
  lowest_size?: string;
};

const gateTickerCacheKey = '__globalGateFuturesTickers__' as const;
/** 新鲜期内直接复用；超过新鲜期先返回旧快照并后台刷新；超过最大陈旧期视为不可用（不拿过期价交易）。 */
const GATE_TICKER_FRESH_MS = 45_000;
const GATE_TICKER_MAX_STALE_MS = 5 * 60_000;

/**
 * Gate.io 全量 USDT 永续行情（OKX 不可达时的兜底源）。
 * 全量 1000+ 合约约 500KB，国内直连实测完整传输 15~27s：若每轮同步等待会拖慢整个海外行情汇总，
 * 因此采用 stale-while-revalidate：仅在完全没有快照时同步等待一次，其余时候后台刷新。
 */
async function getGateFuturesTickerRows(forceRefresh = false): Promise<GateFuturesTickerRow[] | null> {
  const g = globalThis as unknown as Record<
    string,
    | { rows: GateFuturesTickerRow[] | null; fetchedAt: number; inFlight: Promise<void> | null }
    | undefined
  >;
  const st = (g[gateTickerCacheKey] ??= { rows: null, fetchedAt: 0, inFlight: null });

  const refresh = () => {
    if (!st.inFlight) {
      st.inFlight = fetch('https://api.gateio.ws/api/v4/futures/usdt/tickers', {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(45_000),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const json = (await res.json()) as unknown;
          if (Array.isArray(json) && json.length > 0) {
            st.rows = json as GateFuturesTickerRow[];
            st.fetchedAt = Date.now();
          }
        })
        .catch(() => undefined)
        .finally(() => {
          st.inFlight = null;
        });
    }
    return st.inFlight;
  };

  const age = Date.now() - st.fetchedAt;
  if (st.rows && age <= GATE_TICKER_MAX_STALE_MS) {
    if (forceRefresh || age > GATE_TICKER_FRESH_MS) void refresh();
    return st.rows;
  }
  await refresh();
  return st.rows && Date.now() - st.fetchedAt <= GATE_TICKER_MAX_STALE_MS ? st.rows : null;
}

const okxPrevOiCacheKey = '__globalOkxPrevOiCache__' as const;

async function fetchOkxPerpMarket(
  instIds: string[],
  forceRefresh = false
): Promise<{
  tickers: Map<string, OkxTickerInfo>;
  fundingRates: Map<string, number>;
  maxLeverages: Map<string, number>;
  oiMap: Map<string, { oiUsd: number; oiDeltaPct: number | null }>;
  basisMap: Map<string, number>;
  bookMap: Map<string, { obi: number; spreadBps: number }>;
  hotDiscoveries: DynamicHotOkxCandidate[];
  totalUsdtSwaps: number;
}> {
  const tickers = new Map<string, OkxTickerInfo>();
  const fundingRates = new Map<string, number>();
  let maxLeverages = new Map<string, number>();
  const oiMap = new Map<string, { oiUsd: number; oiDeltaPct: number | null }>();
  const basisMap = new Map<string, number>();
  const bookMap = new Map<string, { obi: number; spreadBps: number }>();
  let hotDiscoveries: DynamicHotOkxCandidate[] = [];
  let totalUsdtSwaps = instIds.length;

  try {
    const gOkx = globalThis as unknown as Record<
      string,
      | {
          expiresAt: number;
          specs: { instId: string; symbol: string; coinName: string }[];
          totalUsdtSwaps: number;
        }
      | undefined
    >;
    const cachedDisc = gOkx[okxDiscoveryCacheKey];
    const useCachedHot = Boolean(!forceRefresh && cachedDisc && Date.now() < cachedDisc.expiresAt);
    const cachedHotMap = new Map(
      (cachedDisc?.specs ?? []).map((s) => [s.instId, s])
    );

    const [tickRes, fetchedLevers, oiRes, idxRes] = await Promise.all([
      fetch('https://www.okx.com/api/v5/market/tickers?instType=SWAP', {
        cache: 'no-store',
        signal: AbortSignal.timeout(4500),
      }),
      fetchOkxSwapMaxLeverages(forceRefresh),
      fetch('https://www.okx.com/api/v5/public/open-interest?instType=SWAP', {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      }).catch(() => null),
      fetch('https://www.okx.com/api/v5/market/index-tickers?quoteCcy=USD', {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      }).catch(() => null),
    ]);
    maxLeverages = fetchedLevers;

    const indexPriceByCoin = new Map<string, number>();
    if (idxRes && idxRes.ok) {
      const idxJson = (await idxRes.json().catch(() => null)) as {
        data?: { instId?: string; idxPx?: string }[];
      } | null;
      for (const row of idxJson?.data ?? []) {
        const coin = (row.instId ?? '').replace(/-USD$/i, '');
        const px = Number(row.idxPx);
        if (coin && Number.isFinite(px) && px > 0) {
          indexPriceByCoin.set(coin, px);
        }
      }
    }

    if (tickRes.ok) {
      const json = (await tickRes.json()) as {
        data?: {
          instId?: string;
          last?: string;
          open24h?: string;
          volCcy24h?: string;
        }[];
      };
      const wanted = new Set(instIds);
      const hotPool: (DynamicHotOkxCandidate & { score: number })[] = [];
      const cachedHotCandidates: DynamicHotOkxCandidate[] = [];
      let usdtCount = 0;

      for (const row of json?.data ?? []) {
        const id = row.instId ?? '';
        if (!id.endsWith('-USDT-SWAP')) continue;
        usdtCount++;
        const last = Number(row.last);
        const open24 = Number(row.open24h);
        const volCcy = Number(row.volCcy24h);
        if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(open24) || open24 <= 0) continue;

        const chg = Number((((last - open24) / open24) * 100).toFixed(2));
        const volUsd = Number.isFinite(volCcy) ? Math.round(volCcy * last) : 0;
        const info: OkxTickerInfo = {
          price: last,
          prev24h: open24,
          changePct: chg,
          volume24hUsd: volUsd,
        };

        if (wanted.has(id)) {
          tickers.set(id, info);
        }
        const coinKey = id.replace('-USDT-SWAP', '');
        const spotIdxPx = indexPriceByCoin.get(coinKey);
        if (spotIdxPx && spotIdxPx > 0) {
          const basisPct = Number((((last - spotIdxPx) / spotIdxPx) * 100).toFixed(3));
          basisMap.set(id, basisPct);
        }
        if (useCachedHot) {
          const cachedItem = cachedHotMap.get(id);
          if (cachedItem && !wanted.has(id)) {
            cachedHotCandidates.push({
              instId: cachedItem.instId,
              symbol: cachedItem.symbol,
              coinName: cachedItem.coinName,
              ticker: info,
            });
          }
        } else if (!wanted.has(id) && volUsd >= 2_000_000) {
          const baseCoin = id.replace('-USDT-SWAP', '');
          const momentumScore = Math.abs(chg) * Math.log10(Math.max(10, volUsd));
          hotPool.push({
            instId: id,
            symbol: `${baseCoin}-USDT`,
            coinName: `${baseCoin} 热点永续`,
            ticker: info,
            score: momentumScore,
          });
        }
      }
      if (usdtCount > 0) totalUsdtSwaps = usdtCount;

      if (useCachedHot) {
        hotDiscoveries = cachedHotCandidates;
      } else {
        hotPool.sort((a, b) => b.score - a.score);
        hotDiscoveries = hotPool.slice(0, 180).map(({ instId, symbol, coinName, ticker }) => ({
          instId,
          symbol,
          coinName,
          ticker,
        }));
        if (hotDiscoveries.length > 0) {
          gOkx[okxDiscoveryCacheKey] = {
            expiresAt: Date.now() + DISCOVERY_TTL_MS,
            specs: hotDiscoveries.map(({ instId, symbol, coinName }) => ({
              instId,
              symbol,
              coinName,
            })),
            totalUsdtSwaps,
          };
        }
      }
    }

    const allFundingIds = [...instIds, ...hotDiscoveries.slice(0, 60).map((h) => h.instId)];
    for (let i = 0; i < allFundingIds.length; i += 15) {
      if (i > 0) await new Promise((r) => setTimeout(r, 180));
      const chunk = allFundingIds.slice(i, i + 15);
      const fundResults = await Promise.all(
        chunk.map((id) =>
          fetch(`https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(id)}`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(4000),
          })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        )
      );
      chunk.forEach((id, idx) => {
        const fJson = fundResults[idx] as { data?: { fundingRate?: string }[] } | null;
        const fr = Number(fJson?.data?.[0]?.fundingRate);
        if (Number.isFinite(fr)) {
          fundingRates.set(id, Number((fr * 100).toFixed(4)));
        }
      });
    }

    if (oiRes && oiRes.ok) {
      const oiJson = (await oiRes.json().catch(() => null)) as {
        data?: { instId?: string; oiCcy?: string }[];
      } | null;
      const gOi = globalThis as unknown as Record<string, Map<string, number> | undefined>;
      const prevOiMap = gOi[okxPrevOiCacheKey] ?? new Map<string, number>();
      const nextPrevOi = new Map<string, number>(prevOiMap);
      for (const row of oiJson?.data ?? []) {
        const id = row.instId ?? '';
        if (!id.endsWith('-USDT-SWAP')) continue;
        const oiCoin = Number(row.oiCcy);
        const px = tickers.get(id)?.price ?? 0;
        if (Number.isFinite(oiCoin) && oiCoin > 0) {
          const oiUsd = px > 0 ? Math.round(oiCoin * px) : Math.round(oiCoin);
          const prev = prevOiMap.get(id);
          const oiDeltaPct =
            prev && prev > 0 ? Number((((oiCoin - prev) / prev) * 100).toFixed(2)) : null;
          oiMap.set(id, { oiUsd, oiDeltaPct });
          nextPrevOi.set(id, oiCoin);
        }
      }
      gOi[okxPrevOiCacheKey] = nextPrevOi;
    }

    const l2Ids = instIds.slice(0, 10);
    const bookResults = await Promise.all(
      l2Ids.map((id) =>
        fetch(`https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(id)}&sz=5`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(3000),
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      )
    );
    l2Ids.forEach((id, idx) => {
      const bJson = bookResults[idx] as {
        data?: { asks?: string[][]; bids?: string[][] }[];
      } | null;
      const top = bJson?.data?.[0];
      const asks = top?.asks ?? [];
      const bids = top?.bids ?? [];
      if (asks.length > 0 && bids.length > 0) {
        const ask1 = Number(asks[0][0]);
        const bid1 = Number(bids[0][0]);
        const mid = (ask1 + bid1) / 2;
        const spreadBps = mid > 0 ? Number((((ask1 - bid1) / mid) * 10_000).toFixed(2)) : 0;
        const bidVol = bids.reduce((s, r) => s + (Number(r[1]) || 0), 0);
        const askVol = asks.reduce((s, r) => s + (Number(r[1]) || 0), 0);
        const tot = bidVol + askVol;
        const obi = tot > 0 ? Number(((bidVol - askVol) / tot).toFixed(3)) : 0;
        bookMap.set(id, { obi, spreadBps });
      }
    });
  } catch {
    // ignore transient OKX errors
  }

  // OKX 不可达时，自动无缝切换 Gate.io USDT 永续合约全量实时行情（国内直连 200 OK）
  if (tickers.size === 0) {
    try {
      const rows = await getGateFuturesTickerRows(forceRefresh);
      if (rows) {
        const wanted = new Set(instIds);
        const gateHotCandidates: {
          instId: string;
          symbol: string;
          coinName: string;
          ticker: OkxTickerInfo;
          score: number;
        }[] = [];
        let usdtCount = 0;
        for (const row of Array.isArray(rows) ? rows : []) {
          const c = String(row.contract ?? '');
          if (!c.endsWith('_USDT')) continue;
          usdtCount++;
          const base = c.replace('_USDT', '');
          const id = `${base}-USDT-SWAP`;
          const last = Number(row.last);
          const pct = Number(row.change_percentage);
          if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(pct)) continue;
          const volUsd = Math.round(Number(row.volume_24h_quote ?? row.volume_24h_settle) || 0);
          const isWanted = wanted.has(id);
          if (!isWanted && volUsd < 2_000_000) continue;
          const open24 = pct > -99.9 ? last / (1 + pct / 100) : last;
          const tickerInfo: OkxTickerInfo = {
            price: last,
            prev24h: open24,
            changePct: Number(pct.toFixed(2)),
            volume24hUsd: volUsd,
          };
          tickers.set(id, tickerInfo);
          const fr = Number(row.funding_rate);
          if (Number.isFinite(fr)) {
            fundingRates.set(id, Number((fr * 100).toFixed(4)));
          }
          const idxPx = Number(row.index_price);
          if (Number.isFinite(idxPx) && idxPx > 0) {
            basisMap.set(id, Number((((last - idxPx) / idxPx) * 100).toFixed(3)));
          }
          const bid1 = Number(row.highest_bid);
          const ask1 = Number(row.lowest_ask);
          if (Number.isFinite(bid1) && bid1 > 0 && Number.isFinite(ask1) && ask1 > 0) {
            const mid = (bid1 + ask1) / 2;
            const spreadBps = mid > 0 ? Number((((ask1 - bid1) / mid) * 10_000).toFixed(2)) : 0;
            const bSz = Number(row.highest_size) || 0;
            const aSz = Number(row.lowest_size) || 0;
            const obi = bSz + aSz > 0 ? Number(((bSz - aSz) / (bSz + aSz)).toFixed(3)) : 0;
            bookMap.set(id, { obi, spreadBps });
          }
          if (!isWanted && /^[A-Z0-9]{2,12}$/.test(base) && !['USDC', 'FDUSD', 'DAI', 'USDE', 'TUSD'].includes(base)) {
            gateHotCandidates.push({
              instId: id,
              symbol: `${base}-USDT`,
              coinName: `${base} 热点永续`,
              ticker: tickerInfo,
              score: Math.log10(Math.max(10, volUsd)) * 2 + Math.abs(pct) * 0.45,
            });
          }
        }
        if (hotDiscoveries.length === 0 && gateHotCandidates.length > 0) {
          gateHotCandidates.sort((a, b) => b.score - a.score);
          for (const hc of gateHotCandidates.slice(0, 180)) {
            hotDiscoveries.push({
              instId: hc.instId,
              symbol: hc.symbol,
              coinName: hc.coinName,
              ticker: hc.ticker,
            });
          }
        }
        if (usdtCount > 0) totalUsdtSwaps = usdtCount;
      }
    } catch {
      // ignore Gate.io fallback error
    }
  }

  return { tickers, fundingRates, maxLeverages, oiMap, basisMap, bookMap, hotDiscoveries, totalUsdtSwaps };
}

function calcSma(values: number[], window: number): number | null {
  if (values.length < window) return null;
  let sum = 0;
  for (let i = values.length - window; i < values.length; i++) sum += values[i];
  return Number((sum / window).toFixed(4));
}

function calcAtr14Pct(bars: DailyBar[], refPrice: number): number | null {
  if (bars.length < 15 || refPrice <= 0) return null;
  const start = bars.length - 14;
  let trSum = 0;
  let flatCount = 0;
  for (let i = start; i < bars.length; i++) {
    const prevC = bars[i - 1].close;
    const h = bars[i].high;
    const l = bars[i].low;
    if (Math.abs(h - l) < 1e-9) flatCount += 1;
    const tr = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    trSum += tr;
  }
  const rawAtr = trSum / 14;
  // Stage-1 Yahoo Spark carries close-only bars (high === low); adjust by Garman-Klass range ratio (~1.35x)
  const atr = flatCount === 14 ? rawAtr * 1.35 : rawAtr;
  return Number(((atr / refPrice) * 100).toFixed(2));
}

function calcRsi14(closes: number[]): number | null {
  if (closes.length < 15) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses += Math.abs(diff);
  }
  if (gains === 0 && losses === 0) return 50;
  if (losses === 0) return 100;
  const rs = gains / losses;
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

export function buildAssetFactor(
  spec: GlobalInstrumentSpec,
  params: {
    price: number;
    prevClose: number;
    changePct: number;
    bars: DailyBar[];
    fx: GlobalFxRates;
    volume24hUsd?: number | null;
    fundingRatePct?: number | null;
    vixPrice?: number | null;
    isDynamicHot?: boolean;
    exchangeMaxLeverage?: number | null;
    orderbookImbalance?: number | null;
    spreadBps?: number | null;
    basisPct?: number | null;
    oiUsd?: number | null;
    oiDeltaPct?: number | null;
    overrideMultipliers?: FactorMultiplierSet;
    /** 现价仅来自过期缓存/上一根 K 线收盘：可展示，但禁止据此开仓或下单 */
    quoteStale?: boolean;
  }
): GlobalMarketAssetFactor {
  const fxToCny = getFxToCny(spec.currency, params.fx);
  const { price, prevClose, changePct, bars } = params;
  const exchangeMaxLeverage = Math.max(
    1,
    Math.floor(
      typeof params.exchangeMaxLeverage === 'number' &&
        Number.isFinite(params.exchangeMaxLeverage) &&
        params.exchangeMaxLeverage >= 1
        ? params.exchangeMaxLeverage
        : resolveExchangeMaxLeverage(spec)
    )
  );

  const closes = bars.map((b) => b.close);
  if (price > 0 && closes.length > 0 && Math.abs(closes[closes.length - 1] - price) / price > 0.0005) {
    closes[closes.length - 1] = price;
  }

  const ma5 = calcSma(closes, 5);
  const ma20 = calcSma(closes, 20);
  const ma60 = calcSma(closes, Math.min(60, closes.length >= 45 ? closes.length : 60));
  const ret5dPct =
    closes.length >= 6 && closes[closes.length - 6] > 0
      ? Number((((price - closes[closes.length - 6]) / closes[closes.length - 6]) * 100).toFixed(2))
      : null;
  const ret20dPct =
    closes.length >= 21 && closes[closes.length - 21] > 0
      ? Number((((price - closes[closes.length - 21]) / closes[closes.length - 21]) * 100).toFixed(2))
      : null;
  const atr14Pct = calcAtr14Pct(bars, price);
  const rsi14 = calcRsi14(closes);

  // 只要真实实时现货价与实时汇率有效即允许行情健康与人工下单，不因 Yahoo 历史 K 线 403 熔断导致全市场停摆
  const dataHealthy =
    params.quoteStale !== true &&
    price > 0 &&
    prevClose > 0 &&
    params.fx.fxLive !== false &&
    fxToCny > 0;

  let trendRegime: GlobalMarketAssetFactor['trendRegime'] = 'CHOP';
  if (ma5 !== null && ma20 !== null && ma60 !== null) {
    if (price > ma5 && ma5 > ma20 && ma20 > ma60) trendRegime = 'STRONG_UP';
    else if (price > ma20 && (ret20dPct ?? 0) > 0) trendRegime = 'UP';
    else if (price < ma5 && ma5 < ma20 && ma20 < ma60) trendRegime = 'STRONG_DOWN';
    else if (price < ma20 && (ret20dPct ?? 0) < 0) trendRegime = 'DOWN';
  }

  // Multi-factor Quantitative Long / Short Scoring driven by data/strategy-playbook.json
  const pbStore = getStrategyPlaybook();
  const pb = pbStore.active;
  const gf = pb.globalAsset;
  const mult = params.overrideMultipliers ?? pb.marketMultipliers[spec.market];
  // Negative-IC Circuit Breaker: automatically dampens trend/momentum factors when realized IC <= -0.15
  const icShield = params.overrideMultipliers
    ? null
    : evaluateNegativeIcShield(pb.factorScorecards?.[spec.market]);
  const tW = (mult?.trendScale ?? 1) * (icShield?.trendShieldScale ?? 1);
  const mW = (mult?.momentumScale ?? 1) * (icShield?.momentumShieldScale ?? 1);
  const flowShieldW = icShield?.flowShieldScale ?? 1;
  const macW = mult?.macroOrNewsScale ?? 1;

  let longScore = gf.baseScore;
  let shortScore = gf.baseScore;
  let trendLong = 0;
  let trendShort = 0;
  let momLong = 0;
  let momShort = 0;
  let flowLong = 0;
  let flowShort = 0;
  let macLong = 0;
  let macShort = 0;

  if (trendRegime === 'STRONG_UP') {
    trendLong += gf.strongTrendBonus * tW;
    trendShort += gf.strongTrendCounterPenalty * tW;
  } else if (trendRegime === 'UP') {
    trendLong += gf.mildTrendBonus * tW;
    trendShort += gf.mildTrendCounterPenalty * tW;
  } else if (trendRegime === 'STRONG_DOWN') {
    trendShort += gf.strongTrendBonus * tW;
    trendLong += gf.strongTrendCounterPenalty * tW;
  } else if (trendRegime === 'DOWN') {
    trendShort += gf.mildTrendBonus * tW;
    trendLong += gf.mildTrendCounterPenalty * tW;
  } else {
    // CHOP (均线纠缠震荡期): explicit institutional penalty so tangled charts stay FLAT
    trendLong += gf.chopPenalty;
    trendShort += gf.chopPenalty;
  }

  if (ret5dPct !== null) {
    if (ret5dPct >= 1.0 && ret5dPct <= 7.5) momLong += gf.ret5dBonus * mW;
    else if (ret5dPct <= -1.0 && ret5dPct >= -7.5) momShort += gf.ret5dBonus * mW;
    if (ret5dPct > 11) momLong += gf.ret5dOverextendedPenalty; // overextended chase penalty
    if (ret5dPct < -11) momShort += gf.ret5dOverextendedPenalty; // panic bounce risk
  }

  if (ret20dPct !== null) {
    if (ret20dPct >= 3.0) momLong += gf.ret20dBonus * mW;
    else if (ret20dPct <= -3.0) momShort += gf.ret20dBonus * mW;
  }

  // Intraday confirmation vs falling-knife / squeeze penalty
  if (changePct >= 0.25 && changePct <= 3.2) momLong += gf.intradayConfirmBonus * mW;
  else if (changePct <= -2.8) momLong += gf.intradayCounterPenalty;
  if (changePct <= -0.25 && changePct >= -3.2) momShort += gf.intradayConfirmBonus * mW;
  else if (changePct >= 2.2) momShort += gf.intradayCounterPenalty;

  // 高阶因子 1：MA20 乖离过热拦截与缩量回踩加分（防追高接盘）
  const ma20BiasPct = ma20 !== null && ma20 > 0 ? ((price - ma20) / ma20) * 100 : null;
  if (ma20BiasPct !== null) {
    if (ma20BiasPct > 12) {
      momLong -= Math.min(8, (ma20BiasPct - 12) * 0.8);
    } else if (ma20BiasPct < -12) {
      momShort -= Math.min(8, (Math.abs(ma20BiasPct) - 12) * 0.8);
    } else if (trendRegime === 'STRONG_UP' && ma20BiasPct >= -1.5 && ma20BiasPct <= 3.5) {
      trendLong += 3.0 * tW;
    } else if (trendRegime === 'STRONG_DOWN' && ma20BiasPct <= 1.5 && ma20BiasPct >= -3.5) {
      trendShort += 3.0 * tW;
    }
  }

  // 负动量/负趋势 IC 市场自动启用「均值回归反转确认」补偿（治好震荡扫损市场追涨送人头）
  if (icShield?.preferMeanReversion) {
    const revPts = icShield.reversionBonusPoints;
    const oversoldPullback =
      (rsi14 !== null && rsi14 <= 36) || (ma20BiasPct !== null && ma20BiasPct <= -3.5);
    const overboughtStretch =
      (rsi14 !== null && rsi14 >= 66) || (ma20BiasPct !== null && ma20BiasPct >= 4.5);
    if (oversoldPullback && changePct >= -1.0 && changePct <= 3.5) {
      flowLong += revPts;
    }
    if (overboughtStretch && changePct <= 1.0 && changePct >= -3.5) {
      flowShort += revPts;
    }
  }

  // 高阶因子 2：布林带宽度挤压蓄势突破（20日带宽相对60日带宽压缩 < 0.72 且方向确认）
  if (closes.length >= 40 && ma20 !== null && ma20 > 0) {
    const calcStd = (slice: number[], mean: number) => {
      if (slice.length === 0) return 0;
      const variance = slice.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / slice.length;
      return Math.sqrt(variance);
    };
    const std20 = calcStd(closes.slice(-20), ma20);
    const bw20 = (4 * std20) / ma20;
    const baseSlice = closes.slice(-Math.min(60, closes.length));
    const baseMean = baseSlice.reduce((a, b) => a + b, 0) / baseSlice.length;
    const bwBase = baseMean > 0 ? (4 * calcStd(baseSlice, baseMean)) / baseMean : 0;
    if (bwBase > 0 && bw20 / bwBase < 0.72) {
      if (changePct >= 0.8 && price > ma20) {
        flowLong += 3.5;
      } else if (changePct <= -0.8 && price < ma20) {
        flowShort += 3.5;
      }
    }
  }

  // Institutional pullback-with-support near rising MA20
  if (
    ma20 !== null &&
    ma60 !== null &&
    ma20 > ma60 &&
    price >= ma20 * 0.995 &&
    price <= ma20 * 1.032
  ) {
    trendLong += gf.pullbackSupportBonus * tW;
  } else if (
    ma20 !== null &&
    ma60 !== null &&
    ma20 < ma60 &&
    price <= ma20 * 1.005 &&
    price >= ma20 * 0.968
  ) {
    trendShort += gf.pullbackSupportBonus * tW;
  }

  if (rsi14 !== null) {
    if (rsi14 >= 50 && rsi14 <= 66) momLong += gf.rsiSweetBonus * mW;
    else if (rsi14 > 74) momLong += gf.rsiExtremePenalty;
    if (rsi14 <= 50 && rsi14 >= 34) momShort += gf.rsiSweetBonus * mW;
    else if (rsi14 < 26) momShort += gf.rsiExtremePenalty;
  }

  // Crypto Perpetual Funding Rate Crowd Guard (respects negative-IC flow shield)
  if (typeof params.fundingRatePct === 'number') {
    if (params.fundingRatePct > 0.04) {
      flowLong += gf.fundingCrowdedLongPenalty * macW * flowShieldW; // Retail long leverage too crowded
      flowShort += gf.fundingCrowdedShortBonus * macW * flowShieldW;
    } else if (params.fundingRatePct < -0.025) {
      flowShort += gf.fundingCrowdedLongPenalty * macW * flowShieldW; // Squeeze risk
      flowLong += (gf.fundingCrowdedShortBonus + 1) * macW * flowShieldW;
    } else if (params.fundingRatePct >= -0.005 && params.fundingRatePct <= 0.02) {
      flowLong += 3 * flowShieldW;
    }
  }

  // High VIX dampens equity longs & favors hedges/shorts
  if (spec.market === 'US' && typeof params.vixPrice === 'number' && spec.symbol !== 'GLD' && spec.symbol !== 'TLT') {
    if (params.vixPrice >= 26) {
      macLong += gf.vixHighLongPenalty * macW;
      macShort += gf.vixHighShortBonus * macW;
    } else if (params.vixPrice >= 21) {
      macLong += Math.round(gf.vixHighLongPenalty * 0.5 * macW);
    }
  }

  longScore += trendLong + momLong + flowLong + macLong;
  shortScore += trendShort + momShort + flowShort + macShort;

  longScore = Math.max(0, Math.min(100, Math.round(longScore)));
  shortScore = Math.max(0, Math.min(100, Math.round(shortScore)));

  let recommendedAction: 'LONG' | 'SHORT' | 'FLAT' = 'FLAT';
  let signalNote = '均线纠缠震荡，等待明确方向';

  if (!dataHealthy) {
    recommendedAction = 'FLAT';
    signalNote = '实时行情或K线样本不足，禁止盲目开仓';
  } else if (trendRegime === 'CHOP') {
    recommendedAction = 'FLAT';
    signalNote = `均线纠缠震荡 (${trendRegime}, RSI ${rsi14 ?? '--'})，按机构纪律空仓不乱摸顶底`;
  } else if (longScore >= 68 && longScore >= shortScore + 10) {
    recommendedAction = 'LONG';
    signalNote = `多头趋势共振 (${trendRegime}, RSI ${rsi14 ?? '--'}, 5D ${ret5dPct !== null ? `${ret5dPct > 0 ? '+' : ''}${ret5dPct}%` : '--'})`;
  } else if (shortScore >= 68 && shortScore >= longScore + 10) {
    recommendedAction = 'SHORT';
    signalNote = `空头趋势共振 (${trendRegime}, RSI ${rsi14 ?? '--'}, 5D ${ret5dPct ?? '--'}%)`;
  }

  // Institutional Safety-Capped Adaptive Leverage (AI 推荐杠杆受风控保护；手工区可选至 exchangeMaxLeverage)
  const vol = atr14Pct ?? 2.5;
  const edgeScore =
    recommendedAction === 'LONG' ? longScore : recommendedAction === 'SHORT' ? shortScore : 50;
  let lev = 1;
  if (recommendedAction !== 'FLAT') {
    if (spec.market !== 'FUT' && spec.market !== 'CRYPTO') {
      if (edgeScore >= 82 && vol <= 3.5) lev = 3.5;
      else if (edgeScore >= 75 && vol <= 4.5) lev = 2.5;
      else if (edgeScore >= 70) lev = 1.8;
      else lev = 1.4;
    } else if (spec.market === 'FUT') {
      const volScale = vol <= 1.8 ? 1.0 : vol <= 3.2 ? 0.72 : 0.45;
      const base =
        edgeScore >= 82 ? 6 : edgeScore >= 76 ? 4.5 : edgeScore >= 70 ? 3.0 : 2.0;
      lev = Math.max(1.5, Math.min(6, Math.round(base * volScale * 10) / 10));
    } else {
      const volScale = vol <= 4.5 ? 1.0 : vol <= 7.2 ? 0.72 : 0.45;
      const base =
        params.isDynamicHot
          ? 2.5
          : edgeScore >= 82
            ? 8
            : edgeScore >= 76
              ? 5.5
              : edgeScore >= 70
                ? 3.5
                : 2.0;
      lev = Math.max(1.5, Math.min(params.isDynamicHot ? 2.5 : 8, Number((base * volScale).toFixed(1))));
    }
    lev = Math.max(1, Math.min(exchangeMaxLeverage, lev));
  }

  const recentPrecision = spec.decimals >= 5 ? 7 : Math.max(2, spec.decimals);
  const recentCloses = closes
    .slice(-30)
    .filter((v) => Number.isFinite(v) && v > 0)
    .map((v) => Number(v.toFixed(recentPrecision)));

  return {
    symbol: spec.symbol,
    name: spec.name,
    market: spec.market,
    category: spec.category,
    currency: spec.currency,
    price,
    prevClose,
    changePct,
    fxToCny,
    volume24hUsd: params.volume24hUsd ?? null,
    fundingRatePct: params.fundingRatePct ?? null,
    ma5,
    ma20,
    ma60,
    ret5dPct,
    ret20dPct,
    atr14Pct,
    rsi14,
    trendRegime,
    longScore,
    shortScore,
    recommendedAction,
    recommendedLeverage: lev,
    exchangeMaxLeverage,
    orderbookImbalance: params.orderbookImbalance ?? null,
    spreadBps: params.spreadBps ?? null,
    basisPct: params.basisPct ?? null,
    oiUsd: params.oiUsd ?? null,
    oiDeltaPct: params.oiDeltaPct ?? null,
    signalNote,
    klineBars: bars.length,
    recentCloses,
    dataHealthy,
    isDynamicHot: params.isDynamicHot,
    decimals: spec.decimals,
    factorBreakdown: {
      trendScore: Number((recommendedAction === 'SHORT' ? trendShort : trendLong).toFixed(1)),
      momentumScore: Number((recommendedAction === 'SHORT' ? momShort : momLong).toFixed(1)),
      flowOrVolScore: Number((recommendedAction === 'SHORT' ? flowShort : flowLong).toFixed(1)),
      macroOrNewsScore: Number((recommendedAction === 'SHORT' ? macShort : macLong).toFixed(1)),
      rsi14,
      atr14Pct,
      ret5dPct,
      regimeLabel: trendRegime,
      scoreTotal: recommendedAction === 'SHORT' ? shortScore : longScore,
    },
  };
}

/**
 * Fetches live multi-asset real quotes, K-line indicators, FX rates, and macro drivers
 * across all 6 overseas/derivative markets (US, JP, KR, TW, FUT, CRYPTO).
 */
const bundleInflightKey = '__globalMarketFeedInflight__' as const;

/** 读取任意已有快照（过期也返回），供「超时降级」使用。内存没有时回退到磁盘快照。 */
function getAnyBundleCache(): CachedBundle | null {
  const g = globalThis as unknown as Record<string, CachedBundle | undefined>;
  const mem = g[globalFeedCacheKey];
  if (mem) return mem;
  const disk = loadBundleSnapshot();
  if (disk) {
    // 只作展示兜底（expiresAt=0 表示已过期），调用方会拿到 degraded=true
    g[globalFeedCacheKey] = disk;
    return disk;
  }
  return null;
}

const DISK_BUNDLE_MIN_INTERVAL_MS = 60_000;
const diskPersistAtKey = '__globalFeedDiskPersistAt__' as const;

function bundleDiskPath(): string {
  return path.join(getDataRoot(), 'cache', 'global-feed-bundle.json');
}

/** 把最近一次行情快照落盘：进程重启后首屏可立即拿到（标记为降级），不用等 30s+ 冷启动。 */
function persistBundleSnapshot(data: GlobalMarketFeedBundle): void {
  if (!isCurrentTenantOwner()) return;
  const g = globalThis as unknown as Record<string, number | undefined>;
  const last = g[diskPersistAtKey] ?? 0;
  if (Date.now() - last < DISK_BUNDLE_MIN_INTERVAL_MS) return;
  g[diskPersistAtKey] = Date.now();
  try {
    const target = bundleDiskPath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), data }), 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    // 落盘失败不影响行情主链路
  }
}

function loadBundleSnapshot(): CachedBundle | null {
  try {
    const raw = fs.readFileSync(bundleDiskPath(), 'utf8');
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: GlobalMarketFeedBundle };
    if (!parsed?.data || typeof parsed.savedAt !== 'number') return null;
    return { expiresAt: 0, data: parsed.data };
  } catch {
    return null;
  }
}

/**
 * 供**只读展示**路径使用的取数：最多等 `maxWaitMs`，超时后回退到上一份快照并标记 `degraded`。
 *
 * 为什么要这个：7 个海外市场的行情源偶尔会有 8–40s 的网络长尾，而前端轮询不可能等这么久；
 * 没有降级时页面会一直显示旧数据（用户观感就是「右侧 8 个资金盘不更新」）。
 * 调用方必须在 `degraded=true` 时**跳过撮合**，只用快照做展示/重估，避免用陈旧报价成交。
 */
export async function getGlobalMarketFeedBundleWithFallback(
  maxWaitMs = 5_000
): Promise<{ bundle: GlobalMarketFeedBundle; degraded: boolean }> {
  const task = getGlobalMarketFeedBundle(false);
  const settled = task.then(
    (bundle) => ({ ok: true as const, bundle }),
    (error: unknown) => ({ ok: false as const, error })
  );

  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), maxWaitMs);
  });

  const raced = await Promise.race([settled, timeout]);
  if (timer) clearTimeout(timer);

  if (raced !== 'timeout') {
    if (raced.ok) return { bundle: raced.bundle, degraded: false };
    throw raced.error;
  }

  const stale = getAnyBundleCache();
  if (stale) return { bundle: stale.data, degraded: true };
  // 没有任何历史快照时只能继续等原始任务（宁可慢，也不能返回空行情）
  const final = await settled;
  if (final.ok) return { bundle: final.bundle, degraded: false };
  throw final.error;
}

export async function getGlobalMarketFeedBundle(
  forceRefresh = false
): Promise<GlobalMarketFeedBundle> {
  if (!forceRefresh) {
    const cached = getBundleCache();
    if (cached) return cached.data;
  }

  const g = globalThis as unknown as Record<
    string,
    Promise<GlobalMarketFeedBundle> | undefined
  >;
  if (!forceRefresh && g[bundleInflightKey]) {
    return g[bundleInflightKey]!;
  }

  const task = computeGlobalMarketFeedBundle(forceRefresh);
  if (!forceRefresh) {
    g[bundleInflightKey] = task;
    task
      .finally(() => {
        if (g[bundleInflightKey] === task) delete g[bundleInflightKey];
      })
      .catch(() => undefined);
  }
  return task;
}

async function computeGlobalMarketFeedBundle(
  forceRefresh: boolean
): Promise<GlobalMarketFeedBundle> {

  const okxInstIds = GLOBAL_ANCHOR_INSTRUMENTS.filter((s) => s.source === 'okx_swap').map(
    (s) => s.sourceSymbol
  );
  const baseYahooSpecs = GLOBAL_ANCHOR_INSTRUMENTS.filter((s) => s.source === 'yahoo');
  const knownSymbols = new Set(GLOBAL_ANCHOR_INSTRUMENTS.map((s) => s.symbol));

  // Ensure ALL open dynamic-hot positions keep live feeds & candles even if they fall out of Top-5 screeners
  // 多租户：主机持仓 + 当前访客沙箱持仓的并集（仅用于拉取行情，不改任何账户数据）
  const heldStores = isCurrentTenantOwner()
    ? [readGlobalPaperStore()]
    : [readGlobalPaperStore(), runWithTenant(OWNER_TENANT_ID, () => readGlobalPaperStore())];
  const heldDynamicSpecs: GlobalInstrumentSpec[] = [];
  const heldDynamicCryptoIds: { instId: string; symbol: string; name: string }[] = [];
  for (const heldStore of heldStores)
  for (const m of GLOBAL_MARKET_IDS) {
    for (const pos of heldStore.accounts[m]?.positions ?? []) {
      if (knownSymbols.has(pos.symbol)) continue;
      if (m === 'CRYPTO' && pos.symbol.endsWith('-USDT')) {
        const instId = `${pos.symbol}-SWAP`;
        if (!okxInstIds.includes(instId) && !heldDynamicCryptoIds.some((d) => d.instId === instId)) {
          heldDynamicCryptoIds.push({ instId, symbol: pos.symbol, name: pos.name });
          okxInstIds.push(instId);
        }
      } else if (!heldDynamicSpecs.some((s) => s.symbol === pos.symbol)) {
        heldDynamicSpecs.push({
          symbol: pos.symbol,
          name: pos.name,
          market: m,
          category: '持仓实时跟踪',
          currency: pos.currency,
          source: 'yahoo',
          sourceSymbol: pos.symbol,
          decimals: m === 'JP' || m === 'KR' ? 0 : pos.lastPrice < 10 ? 3 : 2,
          maintenanceMarginRate: m === 'CRYPTO' || m === 'FUT' ? 0.08 : 0.2,
          defaultStopPct: 6.5,
          defaultTrailingPct: 4.5,
        });
      }
    }
  }

  const [
    sinaPacket,
    twseQuotes,
    okxPerps,
    cha50Bars,
    vixRes,
    tnxRes,
    hsiRes,
    n225Res,
    ks11Res,
    twiiRes,
    hotYahooMeta,
  ] = await Promise.all([
    fetchSinaLivePacket(),
    fetchTwseLiveQuotes(),
    fetchOkxPerpMarket(okxInstIds, forceRefresh),
    fetchSinaCha50Bars(forceRefresh),
    fetchYahooBars('^VIX', forceRefresh),
    fetchYahooBars('^TNX', forceRefresh),
    fetchYahooBars('^HSI', forceRefresh),
    fetchYahooBars('^N225', forceRefresh),
    fetchYahooBars('^KS11', forceRefresh),
    fetchYahooBars('^TWII', forceRefresh),
    fetchYahooDynamicHotSpecs(knownSymbols, forceRefresh),
  ]);

  const hotYahooSpecs = hotYahooMeta.specs;
  const hotYahooSet = new Set(hotYahooSpecs.map((s) => s.symbol));
  const extraHeldYahooSpecs = heldDynamicSpecs.filter((s) => !hotYahooSet.has(s.symbol));
  const yahooSpecs = [...baseYahooSpecs, ...hotYahooSpecs, ...extraHeldYahooSpecs];

  // Stage-1 fast batch /v8/finance/spark + parallel real-time spot overlays (Sina US/HK + Naver JP/KR + TWSE TW)
  const [sparkMap, sinaBatchSpotMap, naverSpotMap, twseBatchSpotMap] = await Promise.all([
    fetchYahooSparkBatch(
      yahooSpecs.map((s) => s.sourceSymbol),
      forceRefresh
    ),
    fetchSinaBatchSpotQuotes(yahooSpecs),
    fetchNaverJpKrSpotQuotes(yahooSpecs),
    fetchTwseBatchSpotQuotes(yahooSpecs),
  ]);

  // Stage-2 high-precision /v8/finance/chart (full OHLC for ATR14) on held + core ETF/futures + top 16 movers per market
  const chartPrioritySet = new Set<string>();
  for (const s of extraHeldYahooSpecs) chartPrioritySet.add(s.sourceSymbol);
  const perMarketCount: Record<string, number> = {};
  const rankedYahoo = [...yahooSpecs].sort((a, b) => {
    const sa = sparkMap.get(a.sourceSymbol);
    const sb = sparkMap.get(b.sourceSymbol);
    const aChg = sa?.price && sa?.prevClose ? Math.abs((sa.price - sa.prevClose) / Math.max(1e-6, sa.prevClose)) : 0;
    const bChg = sb?.price && sb?.prevClose ? Math.abs((sb.price - sb.prevClose) / Math.max(1e-6, sb.prevClose)) : 0;
    return bChg - aChg;
  });
  for (const spec of yahooSpecs) {
    if (spec.market === 'FUT' || spec.category === '大盘宽基' || spec.category === '科技成长') {
      chartPrioritySet.add(spec.sourceSymbol);
    }
  }
  for (const spec of rankedYahoo) {
    const c = perMarketCount[spec.market] ?? 0;
    if (c < 32) {
      chartPrioritySet.add(spec.sourceSymbol);
      perMarketCount[spec.market] = c + 1;
    }
  }

  const chartSpecs = yahooSpecs.filter((s) => chartPrioritySet.has(s.sourceSymbol));
  const chartMap = new Map<
    string,
    { bars: DailyBar[]; price: number | null; prevClose: number | null }
  >();
  for (let i = 0; i < chartSpecs.length; i += 20) {
    const chunk = chartSpecs.slice(i, i + 20);
    const chunkRes = await Promise.all(
      chunk.map((spec) => fetchYahooBars(spec.sourceSymbol, forceRefresh))
    );
    chunk.forEach((spec, idx) => chartMap.set(spec.symbol, chunkRes[idx]));
  }

  const allOkxIds = [...okxInstIds, ...okxPerps.hotDiscoveries.map((h) => h.instId)];
  const okxCandleList: DailyBar[][] = [];
  for (let i = 0; i < allOkxIds.length; i += 15) {
    if (i > 0) await new Promise((r) => setTimeout(r, 220));
    const chunk = allOkxIds.slice(i, i + 15);
    const chunkRes = await Promise.all(chunk.map((id) => fetchOkxCandles(id, forceRefresh)));
    okxCandleList.push(...chunkRes);
  }
  const okxCandleMap = new Map<string, DailyBar[]>();
  allOkxIds.forEach((id, i) => okxCandleMap.set(id, okxCandleList[i]));

  const yahooMap = new Map<
    string,
    { bars: DailyBar[]; price: number | null; prevClose: number | null; stale?: boolean }
  >();
  for (const spec of yahooSpecs) {
    const cRes = chartMap.get(spec.symbol);
    const sRes = sparkMap.get(spec.sourceSymbol);
    if (cRes && cRes.bars.length >= 20) {
      yahooMap.set(spec.symbol, cRes);
    } else if (sRes && sRes.bars.length > 0) {
      yahooMap.set(spec.symbol, sRes);
    } else if (cRes) {
      yahooMap.set(spec.symbol, cRes);
    }
  }

  const vixPrice = vixRes.price;
  const us10yYield = tnxRes.price ? Number(tnxRes.price.toFixed(2)) : null;

  const assetsByMarket = {} as Record<GlobalMarketId, GlobalMarketAssetFactor[]>;
  for (const m of GLOBAL_MARKET_IDS) assetsByMarket[m] = [];

  const dynamicHotOkxSet = new Set(okxPerps.hotDiscoveries.map((h) => h.instId));
  const extraHeldCryptoSpecs: GlobalInstrumentSpec[] = heldDynamicCryptoIds
    .filter((h) => !dynamicHotOkxSet.has(h.instId))
    .map((h) => ({
      symbol: h.symbol,
      name: h.name,
      market: 'CRYPTO',
      category: '持仓实时跟踪',
      currency: 'USDT',
      source: 'okx_swap',
      sourceSymbol: h.instId,
      decimals: 3,
      maintenanceMarginRate: 0.08,
      defaultStopPct: 8.0,
      defaultTrailingPct: 5.5,
    }));

  const extraHeldCryptoSet = new Set(extraHeldCryptoSpecs.map((s) => s.symbol));
  const extraHeldYahooSet = new Set(extraHeldYahooSpecs.map((s) => s.symbol));

  for (const spec of [...GLOBAL_ANCHOR_INSTRUMENTS, ...hotYahooSpecs, ...extraHeldYahooSpecs, ...extraHeldCryptoSpecs]) {
    if (spec.source === 'okx_swap') {
      const tick = okxPerps.tickers.get(spec.sourceSymbol);
      const bars = okxCandleMap.get(spec.sourceSymbol) ?? [];
      const fr = okxPerps.fundingRates.get(spec.sourceSymbol) ?? null;
      const okxLev = okxPerps.maxLeverages.get(spec.sourceSymbol) ?? null;
      const oiInfo = okxPerps.oiMap.get(spec.sourceSymbol);
      const basisPct = okxPerps.basisMap.get(spec.sourceSymbol) ?? null;
      const bookInfo = okxPerps.bookMap.get(spec.sourceSymbol);
      const price = tick?.price ?? bars[bars.length - 1]?.close ?? 0;
      const prevClose = tick?.prev24h ?? bars[bars.length - 2]?.close ?? price;
      const changePct =
        tick?.changePct ??
        (prevClose > 0 ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : 0);

      assetsByMarket[spec.market].push(
        buildAssetFactor(spec, {
          price,
          prevClose,
          changePct,
          bars,
          fx: sinaPacket.fx,
          volume24hUsd: tick?.volume24hUsd ?? null,
          fundingRatePct: fr,
          vixPrice,
          isDynamicHot: extraHeldCryptoSet.has(spec.symbol),
          exchangeMaxLeverage: okxLev,
          orderbookImbalance: bookInfo?.obi ?? null,
          spreadBps: bookInfo?.spreadBps ?? null,
          basisPct,
          oiUsd: oiInfo?.oiUsd ?? null,
          oiDeltaPct: oiInfo?.oiDeltaPct ?? null,
        })
      );
      continue;
    }

    if (spec.source === 'sina_fut') {
      const hf = spec.sinaQuoteKey ? sinaPacket.hfFutures.get(spec.sinaQuoteKey) : undefined;
      const price = hf?.price ?? cha50Bars[cha50Bars.length - 1]?.close ?? 0;
      const prevClose = hf?.prevClose ?? cha50Bars[cha50Bars.length - 2]?.close ?? price;
      const changePct =
        hf?.changePct ??
        (prevClose > 0 ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : 0);
      assetsByMarket[spec.market].push(
        buildAssetFactor(spec, {
          price,
          prevClose,
          changePct,
          bars: cha50Bars,
          fx: sinaPacket.fx,
          vixPrice,
        })
      );
      continue;
    }

    // Yahoo-backed ETF / Global Futures (plus Sina / TWSE ultra-fresh spot override when available)
    const y = yahooMap.get(spec.symbol);
    const bars = y?.bars ?? [];
    const twLive =
      twseBatchSpotMap.get(spec.symbol) ??
      (spec.twseExCh ? twseQuotes.get(spec.twseExCh) : undefined);
    const sinaBatchLive = sinaBatchSpotMap.get(spec.symbol);
    const naverLive = naverSpotMap.get(spec.symbol);
    const sinaUsLive = spec.sinaQuoteKey ? sinaPacket.usEtfQuotes.get(spec.sinaQuoteKey) : undefined;
    const sinaHfLive = spec.sinaQuoteKey ? sinaPacket.hfFutures.get(spec.sinaQuoteKey) : undefined;

    let price = y?.price ?? bars[bars.length - 1]?.close ?? 0;
    let prevClose = y?.prevClose ?? bars[bars.length - 2]?.close ?? price;
    let changePct =
      prevClose > 0 && price > 0
        ? Number((((price - prevClose) / prevClose) * 100).toFixed(2))
        : 0;

    if (twLive) {
      price = twLive.price;
      prevClose = twLive.prevClose;
      changePct = twLive.changePct;
    } else if (sinaHfLive) {
      price = sinaHfLive.price;
      prevClose = sinaHfLive.prevClose;
      changePct = sinaHfLive.changePct;
    } else if (sinaBatchLive) {
      price = sinaBatchLive.price;
      prevClose = sinaBatchLive.prevClose;
      changePct = sinaBatchLive.changePct;
    } else if (naverLive) {
      price = naverLive.price;
      prevClose = naverLive.prevClose;
      changePct = naverLive.changePct;
    } else if (sinaUsLive) {
      price = sinaUsLive.price;
      changePct = sinaUsLive.changePct;
      if (prevClose <= 0 && price > 0 && changePct > -99.9) {
        prevClose = price / (1 + changePct / 100);
      }
    }

    const built = buildAssetFactor(spec, {
      price,
      prevClose,
      changePct,
      bars,
      fx: sinaPacket.fx,
      vixPrice,
      isDynamicHot: hotYahooSet.has(spec.symbol) || extraHeldYahooSet.has(spec.symbol),
      quoteStale:
        !(twLive || sinaHfLive || sinaBatchLive || naverLive || sinaUsLive) &&
        (y?.stale === true || typeof y?.price !== 'number' || !(y.price > 0)),
    });
    // Admit dynamically screened equities if live quote exists; AI autopilot still strictly filters on a.dataHealthy
    if (hotYahooSet.has(spec.symbol) && !built.dataHealthy && built.price <= 0) continue;
    assetsByMarket[spec.market].push(built);
  }

  // Inject verified OKX 562-pool dynamic hot discoveries into CRYPTO
  for (const hot of okxPerps.hotDiscoveries) {
    const bars = okxCandleMap.get(hot.instId) ?? [];
    const fr = okxPerps.fundingRates.get(hot.instId) ?? null;
    const okxLev = okxPerps.maxLeverages.get(hot.instId) ?? null;
    const oiInfo = okxPerps.oiMap.get(hot.instId);
    const basisPct = okxPerps.basisMap.get(hot.instId) ?? null;
    const bookInfo = okxPerps.bookMap.get(hot.instId);
    const decimals =
      hot.ticker.price < 0.001 ? 7 : hot.ticker.price < 0.1 ? 5 : hot.ticker.price < 10 ? 3 : 2;
    const dynamicSpec: GlobalInstrumentSpec = {
      symbol: hot.symbol,
      name: hot.coinName,
      market: 'CRYPTO',
      category: '全网24H异动',
      currency: 'USDT',
      source: 'okx_swap',
      sourceSymbol: hot.instId,
      decimals,
      maintenanceMarginRate: 0.08,
      defaultStopPct: 8.0,
      defaultTrailingPct: 5.5,
    };
    const built = buildAssetFactor(dynamicSpec, {
      price: hot.ticker.price,
      prevClose: hot.ticker.prev24h,
      changePct: hot.ticker.changePct,
      bars,
      fx: sinaPacket.fx,
      volume24hUsd: hot.ticker.volume24hUsd,
      fundingRatePct: fr,
      vixPrice,
      isDynamicHot: true,
      exchangeMaxLeverage: okxLev,
      orderbookImbalance: bookInfo?.obi ?? null,
      spreadBps: bookInfo?.spreadBps ?? null,
      basisPct,
      oiUsd: oiInfo?.oiUsd ?? null,
      oiDeltaPct: oiInfo?.oiDeltaPct ?? null,
    });
    if (built.dataHealthy || built.price > 0) {
      assetsByMarket.CRYPTO.push(built);
    }
  }

  // Build Tailored Macro Drivers per Market
  const spy = assetsByMarket.US.find((a) => a.symbol === 'SPY');
  const qqq = assetsByMarket.US.find((a) => a.symbol === 'QQQ');
  const hsiSina = sinaPacket.indexQuotes.get('HSI');
  const n225Sina = sinaPacket.indexQuotes.get('N225');
  const kospiSina = sinaPacket.indexQuotes.get('KOSPI');
  const twiiTwse = twseQuotes.get('tse_t00.tw');

  const hsiPrice = hsiSina?.price ?? hsiRes.price ?? null;
  const hsiChg =
    hsiSina?.changePct ??
    (hsiRes.price && hsiRes.prevClose
      ? Number((((hsiRes.price - hsiRes.prevClose) / hsiRes.prevClose) * 100).toFixed(2))
      : null);

  const n225Price = n225Sina?.price ?? n225Res.price ?? null;
  const n225Chg =
    n225Sina?.changePct ??
    (n225Res.price && n225Res.prevClose
      ? Number((((n225Res.price - n225Res.prevClose) / n225Res.prevClose) * 100).toFixed(2))
      : null);

  const kospiPrice = kospiSina?.price ?? ks11Res.price ?? null;
  const kospiChg =
    kospiSina?.changePct ??
    (ks11Res.price && ks11Res.prevClose
      ? Number((((ks11Res.price - ks11Res.prevClose) / ks11Res.prevClose) * 100).toFixed(2))
      : null);

  const twiiPrice = twiiTwse?.price ?? twiiRes.price ?? null;
  const twiiChg =
    twiiTwse?.changePct ??
    (twiiRes.price && twiiRes.prevClose
      ? Number((((twiiRes.price - twiiRes.prevClose) / twiiRes.prevClose) * 100).toFixed(2))
      : null);

  type DynTurnoverSnap = { symSet: Set<string>; addedCount: number };
  const gPrev = globalThis as unknown as Record<
    string,
    Partial<Record<GlobalMarketId, DynTurnoverSnap>> | undefined
  >;
  const prevDynMap = gPrev[prevDynamicSymbolsKey] ?? {};

  // Cross-sectional 18 Orthogonal Factors + ML Trained Weights + Dynamic Liquidity TCA + Meta-Labeling P(win)
  const cachedHeadlines = getCachedNewsHeadlines();
  const benchSymbolByMarket: Record<GlobalMarketId, string> = {
    HK: '2800.HK',
    US: 'SPY',
    JP: '1306.T',
    KR: '005930.KS',
    TW: '2330.TW',
    FUT: 'ES=F',
    CRYPTO: 'BTC-USDT',
  };
  const todayIso = new Date().toISOString().slice(0, 10);
  for (const m of GLOBAL_MARKET_IDS) {
    if (cachedHeadlines.length > 0) {
      for (const a of assetsByMarket[m]) {
        if (!a.dataHealthy) continue;
        a.newsSentimentScore = evaluateStockNewsImpact(
          a.name,
          a.symbol,
          a.category,
          cachedHeadlines
        ).sentimentScore;
      }
    }
    const feeBps = Math.round(GLOBAL_MARKET_META[m].feeRate * 20_000);
    const trained = getActiveTrainedModel(m);
    const benchCloses =
      assetsByMarket[m].find((x) => x.symbol === benchSymbolByMarket[m])?.recentCloses ?? [];
    const alphaMap = evaluateCrossSectionalAlpha({
      items: assetsByMarket[m]
        .filter((a) => a.dataHealthy && (a.recentCloses?.length ?? 0) >= 12)
        .map((a) => ({
          symbol: a.symbol,
          closes: a.recentCloses ?? [],
          changePct: a.changePct,
          atr14Pct: a.atr14Pct,
          flowSignal:
            typeof a.fundingRatePct === 'number'
              ? -a.fundingRatePct * 100
              : a.changePct * 0.4,
          orderbookImbalance: a.orderbookImbalance ?? null,
          spreadBps: a.spreadBps ?? null,
          oiDeltaPct: a.oiDeltaPct ?? null,
          fundingRatePct: a.fundingRatePct ?? null,
          basisPct: a.basisPct ?? null,
          newsSentimentScore: a.newsSentimentScore ?? null,
          benchmarkCloses: benchCloses,
          advUsd: a.volume24hUsd ?? null,
          sector: a.category,
          feeBps,
          carryBps: m === 'CRYPTO' ? 4 : m === 'FUT' ? 1 : 3,
        })),
      learnedWeights: trained?.ridge.weights,
    });

    const marketAtrs = assetsByMarket[m]
      .map((x) => x.atr14Pct)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    const regimeVol =
      marketAtrs.length > 0
        ? marketAtrs.reduce((s, v) => s + v, 0) / marketAtrs.length
        : 2.4;

    const liveSnapRows: {
      date: string;
      symbol: string;
      sector?: string;
      close: number;
      atrPct: number;
      regimeVol: number;
      features: RawFactorVector;
    }[] = [];

    for (const a of assetsByMarket[m]) {
      const rep = alphaMap.get(a.symbol);
      if (!rep) continue;
      a.alphaReport = rep;
      const zAdj = Math.max(-14, Math.min(14, Math.round(rep.compositeZ * 7.0)));
      a.longScore = Math.max(0, Math.min(100, a.longScore + zAdj));
      a.shortScore = Math.max(0, Math.min(100, a.shortScore - zAdj));
      const dirSign: 1 | -1 = rep.compositeZ >= 0 ? 1 : -1;
      a.mlPredictedReturnBps = Math.round(rep.compositeZ * Math.max(1, a.atr14Pct ?? 2.2) * 52);
      // Unified Train-Serve Meta-Labeler feature #5: exact same flowContrarian rawValue unit as training
      const flowRawVal = rep.factors.find((f) => f.key === 'flowContrarian')?.rawValue ?? 0;
      a.mlWinProbability = predictMetaWinProbability(trained?.metaLabeler, {
        absSignalZ: Math.abs(rep.compositeZ),
        atrPct: a.atr14Pct ?? 2.4,
        regimeVol,
        directionSign: dirSign,
        flowStrength: flowRawVal,
      });

      const baseDirScore = Math.max(a.longScore, a.shortScore);
      if (!rep.passesTCA && baseDirScore < 82) {
        a.recommendedAction = 'FLAT';
        a.signalNote = `${a.signalNote} · TCA净Alpha(${rep.netAlphaBps}bps)不足，主动规避摩擦`;
      } else if (a.mlWinProbability < 0.44 && a.recommendedAction !== 'FLAT') {
        a.recommendedAction = 'FLAT';
        a.signalNote = `${a.signalNote} · Meta胜率(${Math.round(a.mlWinProbability * 100)}%)偏低空仓观望`;
      }

      if (a.dataHealthy && (a.recentCloses?.length ?? 0) >= 12) {
        const rawVec = computeRawFactorVector({
          closes: a.recentCloses ?? [a.price],
          changePct: a.changePct,
          atr14Pct: a.atr14Pct,
          flowSignal: flowRawVal,
          fundingRatePct: a.fundingRatePct ?? null,
          orderbookImbalance: a.orderbookImbalance ?? null,
          oiDeltaPct: a.oiDeltaPct ?? null,
          basisPct: a.basisPct ?? null,
          newsSentimentScore: a.newsSentimentScore ?? null,
          benchmarkCloses: benchCloses,
        });
        for (const fk of ALPHA_FACTOR_KEYS) {
          if (!Number.isFinite(rawVec[fk])) rawVec[fk] = 0;
        }
        liveSnapRows.push({
          date: todayIso,
          symbol: a.symbol,
          sector: a.category,
          close: a.price,
          atrPct: a.atr14Pct ?? regimeVol,
          regimeVol,
          features: rawVec,
        });
      }
    }
    if (liveSnapRows.length > 0) {
      recordLiveCrossSectionSnapshot(m, liveSnapRows);
    }

    assetsByMarket[m].sort((a, b) => {
      if (a.dataHealthy !== b.dataHealthy) return a.dataHealthy ? -1 : 1;
      const aRank = Math.max(a.longScore, a.shortScore) + (a.isDynamicHot ? 6 : 0) + Math.abs(a.changePct) * 0.8;
      const bRank = Math.max(b.longScore, b.shortScore) + (b.isDynamicHot ? 6 : 0) + Math.abs(b.changePct) * 0.8;
      return bRank - aRank;
    });
  }

  const calcBias = (chg: number | null, vix?: number | null): GlobalMarketDriverSummary['macroBias'] => {
    if (typeof vix === 'number' && vix >= 25) return 'RISK_OFF';
    if (chg !== null && chg >= 0.4) return 'RISK_ON';
    if (chg !== null && chg <= -1.0) return 'RISK_OFF';
    return 'NEUTRAL';
  };

  const now = new Date();
  const nextPrevDynMap: Partial<Record<GlobalMarketId, DynTurnoverSnap>> = { ...prevDynMap };
  const makeSummary = (
    market: GlobalMarketId,
    opts: Omit<
      GlobalMarketDriverSummary,
      'market' | 'sessionOpen' | 'sessionLabel' | 'healthyCount' | 'totalCount' | 'anchorCount' | 'dynamicCount' | 'dynamicAddedCount' | 'dynamicTurnoverPct'
    >
  ): GlobalMarketDriverSummary => {
    const session = getGlobalMarketSessionStatus(market, now);
    const list = assetsByMarket[market];
    const dynSyms = list.filter((a) => a.isDynamicHot).map((a) => a.symbol);
    const curSet = new Set(dynSyms);
    const rawPrev = prevDynMap[market] as DynTurnoverSnap | Set<string> | undefined;
    const prevSymSet =
      rawPrev instanceof Set
        ? rawPrev
        : rawPrev && rawPrev.symSet instanceof Set
          ? rawPrev.symSet
          : null;
    const setChanged =
      !prevSymSet ||
      prevSymSet.size !== curSet.size ||
      dynSyms.some((s) => !prevSymSet.has(s));

    let addedCount =
      rawPrev && !(rawPrev instanceof Set) && typeof rawPrev.addedCount === 'number'
        ? rawPrev.addedCount
        : dynSyms.length;
    if (setChanged) {
      addedCount =
        prevSymSet && prevSymSet.size > 0
          ? dynSyms.filter((s) => !prevSymSet.has(s)).length
          : dynSyms.length;
      if (dynSyms.length > 0) {
        nextPrevDynMap[market] = { symSet: curSet, addedCount };
      }
    }
    const turnoverPct =
      dynSyms.length > 0 ? Number(((addedCount / dynSyms.length) * 100).toFixed(1)) : 0;
    return {
      market,
      sessionOpen: session.open,
      sessionLabel: session.label,
      healthyCount: list.filter((a) => a.dataHealthy).length,
      totalCount: list.length,
      anchorCount: list.length - dynSyms.length,
      dynamicCount: dynSyms.length,
      dynamicAddedCount: addedCount,
      dynamicTurnoverPct: turnoverPct,
      ...opts,
    };
  };
  gPrev[prevDynamicSymbolsKey] = nextPrevDynMap;

  const nqFut = assetsByMarket.FUT.find((a) => a.symbol === 'NQ=F');
  const gcFut = assetsByMarket.FUT.find((a) => a.symbol === 'GC=F');
  const btcPerp = assetsByMarket.CRYPTO.find((a) => a.symbol === 'BTC-USDT');
  const cryptoFunds = assetsByMarket.CRYPTO
    .map((c) => c.fundingRatePct)
    .filter((x): x is number => typeof x === 'number');
  const avgCryptoFunding =
    cryptoFunds.length > 0
      ? Number((cryptoFunds.reduce((a, b) => a + b, 0) / cryptoFunds.length).toFixed(4))
      : null;

  const drivers: Record<GlobalMarketId, GlobalMarketDriverSummary> = {
    HK: makeSummary('HK', {
      indexName: '恒生指数 HSI',
      indexPrice: hsiPrice,
      indexChangePct: hsiChg,
      macroLine: `港元汇率 HKD/CNY ${sinaPacket.fx.HKD_CNY > 0 ? sinaPacket.fx.HKD_CNY.toFixed(4) : '--'} · 港交所3000+全池动态扫雷`,
      macroBias: calcBias(hsiChg, vixPrice),
      vixPrice,
      us10yYield: null,
      avgFundingRatePct: null,
      fxPairLabel: 'HKD/CNY',
      fxPrice: sinaPacket.fx.HKD_CNY > 0 ? Number(sinaPacket.fx.HKD_CNY.toFixed(4)) : null,
      fxChangePct: sinaPacket.fx.usdhkdChgPct,
      rawScreenedCount:
        hotYahooMeta.rawHkCount +
        GLOBAL_ANCHOR_INSTRUMENTS.filter((s) => s.market === 'HK').length,
    }),
    US: makeSummary('US', {
      indexName: '纳指100 / 标普500',
      indexPrice: qqq?.price ?? spy?.price ?? null,
      indexChangePct: qqq?.changePct ?? spy?.changePct ?? null,
      macroLine: `VIX ${vixPrice?.toFixed(2) ?? '--'} · 10Y美债 ${us10yYield ?? '--'}% · 科技半导体动量领航`,
      macroBias: calcBias(qqq?.changePct ?? null, vixPrice),
      vixPrice,
      us10yYield,
      avgFundingRatePct: null,
      fxPairLabel: 'USD/CNH',
      fxPrice: sinaPacket.fx.USD_CNY,
      fxChangePct: sinaPacket.fx.usdcnhChgPct,
      rawScreenedCount:
        hotYahooMeta.rawUsCount +
        GLOBAL_ANCHOR_INSTRUMENTS.filter((s) => s.market === 'US').length,
    }),
    JP: makeSummary('JP', {
      indexName: '日经225 N225',
      indexPrice: n225Price,
      indexChangePct: n225Chg,
      macroLine: `日元汇率 USD/JPY ${sinaPacket.fx.usdjpy?.toFixed(2) ?? '--'} · 东证4300+全池动态扫雷`,
      macroBias: calcBias(n225Chg, vixPrice),
      vixPrice,
      us10yYield: null,
      avgFundingRatePct: null,
      fxPairLabel: 'USD/JPY',
      fxPrice: sinaPacket.fx.usdjpy,
      fxChangePct: sinaPacket.fx.usdjpyChgPct,
      rawScreenedCount:
        hotYahooMeta.rawJpCount +
        GLOBAL_ANCHOR_INSTRUMENTS.filter((s) => s.market === 'JP').length,
    }),
    KR: makeSummary('KR', {
      indexName: '韩国 KOSPI',
      indexPrice: kospiPrice,
      indexChangePct: kospiChg,
      macroLine: `韩元 USD/KRW ${sinaPacket.fx.usdkrw?.toFixed(1) ?? '--'} · KOSPI/KOSDAQ 动量异动动态捕捉`,
      macroBias: calcBias(kospiChg, vixPrice),
      vixPrice,
      us10yYield: null,
      avgFundingRatePct: null,
      fxPairLabel: 'USD/KRW',
      fxPrice: sinaPacket.fx.usdkrw,
      fxChangePct: sinaPacket.fx.usdkrwChgPct,
      rawScreenedCount:
        hotYahooMeta.rawKrCount +
        GLOBAL_ANCHOR_INSTRUMENTS.filter((s) => s.market === 'KR').length,
    }),
    TW: makeSummary('TW', {
      indexName: '台湾加权 TWII',
      indexPrice: twiiPrice,
      indexChangePct: twiiChg,
      macroLine: `新台币 USD/TWD ${sinaPacket.fx.usdtwd?.toFixed(2) ?? '--'} · 台交所全量成交×动量双维换血`,
      macroBias: calcBias(twiiChg, vixPrice),
      vixPrice,
      us10yYield: null,
      avgFundingRatePct: null,
      fxPairLabel: 'USD/TWD',
      fxPrice: sinaPacket.fx.usdtwd,
      fxChangePct: sinaPacket.fx.usdtwdChgPct,
      rawScreenedCount:
        hotYahooMeta.rawTwCount +
        GLOBAL_ANCHOR_INSTRUMENTS.filter((s) => s.market === 'TW').length,
    }),
    FUT: makeSummary('FUT', {
      indexName: '纳指期货 / COMEX金',
      indexPrice: nqFut?.price ?? gcFut?.price ?? null,
      indexChangePct: nqFut?.changePct ?? null,
      macroLine: `股指期货(${nqFut ? `${nqFut.changePct > 0 ? '+' : ''}${nqFut.changePct}%` : '--'}) vs 黄金(${gcFut ? `${gcFut.changePct > 0 ? '+' : ''}${gcFut.changePct}%` : '--'}) CME/COMEX 全合约动态轮动`,
      macroBias: calcBias(nqFut?.changePct ?? null, vixPrice),
      vixPrice,
      us10yYield,
      avgFundingRatePct: null,
      fxPairLabel: 'USD/CNH',
      fxPrice: sinaPacket.fx.USD_CNY,
      fxChangePct: sinaPacket.fx.usdcnhChgPct,
      rawScreenedCount:
        hotYahooMeta.rawFutCount +
        GLOBAL_ANCHOR_INSTRUMENTS.filter((s) => s.market === 'FUT').length,
    }),
    CRYPTO: makeSummary('CRYPTO', {
      indexName: 'BTC 永续合约',
      indexPrice: btcPerp?.price ?? null,
      indexChangePct: btcPerp?.changePct ?? null,
      macroLine: `全网均值资金费率 ${avgCryptoFunding !== null ? `${avgCryptoFunding > 0 ? '+' : ''}${avgCryptoFunding}%` : '--'} · 24H多空情绪监控`,
      macroBias: calcBias(btcPerp?.changePct ?? null, null),
      vixPrice: null,
      us10yYield: null,
      avgFundingRatePct: avgCryptoFunding,
      fxPairLabel: 'USDT/CNY',
      fxPrice: sinaPacket.fx.USDT_CNY,
      fxChangePct: sinaPacket.fx.usdcnhChgPct,
      rawScreenedCount: okxPerps.totalUsdtSwaps,
    }),
  };

  const bundle: GlobalMarketFeedBundle = {
    generatedAt: new Date().toISOString(),
    fx: sinaPacket.fx,
    drivers,
    assets: assetsByMarket,
  };
  if (GLOBAL_MARKET_IDS.some((m) => assetsByMarket[m].some((a) => a.dataHealthy))) {
    setBundleCache(bundle);
  }
  return bundle;
}

const histSeriesCacheKey = '__globalBacktestHistCache__' as const;

function getHistSeriesCache(): Map<string, { expiresAt: number; bars: DatedDailyBar[] }> {
  const g = globalThis as unknown as Record<
    string,
    Map<string, { expiresAt: number; bars: DatedDailyBar[] }> | undefined
  >;
  if (!g[histSeriesCacheKey]) {
    g[histSeriesCacheKey] = new Map();
  }
  return g[histSeriesCacheKey]!;
}

async function fetchYahooDatedBars(symbol: string): Promise<DatedDailyBar[]> {
  const cache = getHistSeriesCache();
  const cached = cache.get(`y:${symbol}`);
  if (cached && Date.now() < cached.expiresAt && cached.bars.length > 0) {
    return cached.bars;
  }
  if (isYahooBlocked()) return cached?.bars ?? [];
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        symbol
      )}?range=2y&interval=1d`,
      {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) {
      if (res.status === 403 || res.status === 429) tripYahooBlocked();
      return cached?.bars ?? [];
    }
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
    const opens = q?.open ?? [];
    const highs = q?.high ?? [];
    const lows = q?.low ?? [];
    const closes = q?.close ?? [];
    const volumes = q?.volume ?? [];
    const out: DatedDailyBar[] = [];
    for (let i = 0; i < closes.length; i++) {
      const ts = tsList[i];
      const c = closes[i];
      if (!ts || typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
      const d = new Date(ts * 1000).toISOString().slice(0, 10);
      const o =
        typeof opens[i] === 'number' && Number.isFinite(opens[i]!) && opens[i]! > 0
          ? opens[i]!
          : c;
      const h =
        typeof highs[i] === 'number' && Number.isFinite(highs[i]!) && highs[i]! > 0
          ? highs[i]!
          : Math.max(o, c);
      const l =
        typeof lows[i] === 'number' && Number.isFinite(lows[i]!) && lows[i]! > 0
          ? lows[i]!
          : Math.min(o, c);
      const v =
        typeof volumes[i] === 'number' && Number.isFinite(volumes[i]!) && volumes[i]! >= 0
          ? volumes[i]!
          : undefined;
      out.push({ date: d, open: o, high: h, low: l, close: c, volume: v });
    }
    if (out.length > 0) {
      cache.set(`y:${symbol}`, { expiresAt: Date.now() + 60_000, bars: out });
    }
    return out;
  } catch {
    return cached?.bars ?? [];
  }
}

async function fetchOkxDatedBars(instId: string): Promise<DatedDailyBar[]> {
  const cache = getHistSeriesCache();
  const cached = cache.get(`okx:${instId}`);
  if (cached && Date.now() < cached.expiresAt && cached.bars.length > 0) {
    return cached.bars;
  }
  try {
    const res = await fetch(
      `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(
        instId
      )}&bar=1D&limit=300`,
      {
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return cached?.bars ?? [];
    const json = (await res.json()) as { data?: string[][] };
    const raw = json?.data ?? [];
    const out: DatedDailyBar[] = [];
    for (let i = raw.length - 1; i >= 0; i--) {
      const row = raw[i];
      const ms = Number(row?.[0]);
      const o = Number(row?.[1]);
      const h = Number(row?.[2]);
      const l = Number(row?.[3]);
      const c = Number(row?.[4]);
      const v = Number(row?.[5]);
      if (Number.isFinite(ms) && Number.isFinite(c) && c > 0) {
        out.push({
          date: new Date(ms).toISOString().slice(0, 10),
          open: Number.isFinite(o) && o > 0 ? o : c,
          high: Number.isFinite(h) && h > 0 ? h : c,
          low: Number.isFinite(l) && l > 0 ? l : c,
          close: c,
          volume: Number.isFinite(v) && v >= 0 ? v : undefined,
        });
      }
    }
    if (out.length > 0) {
      cache.set(`okx:${instId}`, { expiresAt: Date.now() + 60_000, bars: out });
    }
    return out;
  } catch {
    return cached?.bars ?? [];
  }
}

async function fetchSinaCha50DatedBars(): Promise<DatedDailyBar[]> {
  const cache = getHistSeriesCache();
  const cached = cache.get('sina:CHA50CFD');
  if (cached && Date.now() < cached.expiresAt && cached.bars.length > 0) {
    return cached.bars;
  }
  try {
    const res = await fetch(
      'https://stock2.finance.sina.com.cn/futures/api/json.php/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=CHA50CFD',
      {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://finance.sina.com.cn/' },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return cached?.bars ?? [];
    const arr = (await res.json()) as {
      date?: string;
      open?: string;
      high?: string;
      low?: string;
      close?: string;
    }[];
    if (!Array.isArray(arr)) return cached?.bars ?? [];
    const out: DatedDailyBar[] = [];
    for (const row of arr.slice(-320)) {
      const c = Number(row.close);
      const o = Number(row.open) || c;
      const h = Number(row.high) || Math.max(o, c);
      const l = Number(row.low) || Math.min(o, c);
      const d = String(row.date ?? '').slice(0, 10);
      if (d && Number.isFinite(c) && c > 0) {
        out.push({ date: d, open: o, high: h, low: l, close: c });
      }
    }
    if (out.length > 0) {
      cache.set('sina:CHA50CFD', { expiresAt: Date.now() + 60_000, bars: out });
    }
    return out;
  } catch {
    return cached?.bars ?? [];
  }
}

export async function fetchGlobalMarketHistoricalBars(market: GlobalMarketId): Promise<{
  fx: GlobalFxRates;
  specs: GlobalInstrumentSpec[];
  seriesBySymbol: Map<string, DatedDailyBar[]>;
  benchmarkBars: DatedDailyBar[];
  benchmarkLabel: string;
}> {
  const specs = GLOBAL_INSTRUMENTS.filter((s) => s.market === market).slice(0, 36);
  const benchSymbol =
    market === 'HK'
      ? '^HSI'
      : market === 'US'
        ? '^GSPC'
        : market === 'JP'
          ? '^N225'
          : market === 'KR'
            ? '^KS11'
            : market === 'TW'
              ? '^TWII'
              : market === 'FUT'
                ? 'GC=F'
                : 'BTC-USDT-SWAP';
  const benchmarkLabel =
    market === 'HK'
      ? '恒生指数 (^HSI)'
      : market === 'US'
        ? '标普500 (^GSPC)'
        : market === 'JP'
          ? '日经225 (^N225)'
          : market === 'KR'
            ? '韩国 KOSPI (^KS11)'
            : market === 'TW'
              ? '台湾加权 (^TWII)'
              : market === 'FUT'
                ? 'COMEX 黄金 (GC=F)'
                : 'BTC 永续合约';

  const [sinaPacket, benchmarkBars] = await Promise.all([
    fetchSinaLivePacket(),
    market === 'CRYPTO' ? fetchOkxDatedBars(benchSymbol) : fetchYahooDatedBars(benchSymbol),
  ]);

  const specSeries: DatedDailyBar[][] = [];
  for (let i = 0; i < specs.length; i += 16) {
    const chunk = specs.slice(i, i + 16);
    const chunkRes = await Promise.all(
      chunk.map((spec) =>
        spec.source === 'okx_swap'
          ? fetchOkxDatedBars(spec.sourceSymbol)
          : spec.source === 'sina_fut'
            ? fetchSinaCha50DatedBars()
            : fetchYahooDatedBars(spec.sourceSymbol)
      )
    );
    specSeries.push(...chunkRes);
  }

  const seriesBySymbol = new Map<string, DatedDailyBar[]>();
  specs.forEach((s, i) => {
    if (specSeries[i].length > 0) {
      seriesBySymbol.set(s.symbol, specSeries[i]);
    }
  });

  return {
    fx: sinaPacket.fx,
    specs,
    seriesBySymbol,
    benchmarkBars,
    benchmarkLabel,
  };
}

/**
 * Fetches dated daily OHLC bars for any single global symbol (used for THS B/S chart overlay
 * and cleared-position post-exit tracking).
 */
export async function fetchSymbolHistoryForChart(
  market: GlobalMarketId,
  symbol: string
): Promise<DatedDailyBar[]> {
  if (symbol === 'CHA50') {
    return fetchSinaCha50DatedBars();
  }
  if (market === 'CRYPTO') {
    const instId = symbol.endsWith('-SWAP') ? symbol : `${symbol}-SWAP`;
    return fetchOkxDatedBars(instId);
  }
  return fetchYahooDatedBars(symbol);
}

/**
 * Fetches real latest spot prices for arbitrary global symbols (including exited/cleared tickers
 * that are no longer in active positions).
 */
export async function fetchClearedSymbolsLivePricesGlobal(
  market: GlobalMarketId,
  symbols: string[],
  forceRefresh = false
): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  if (symbols.length === 0) return prices;

  const cachedBundle = forceRefresh ? null : getBundleCache();
  const missing: string[] = [];
  for (const sym of symbols) {
    const match = cachedBundle?.data.assets[market]?.find((a) => a.symbol === sym);
    if (match && match.price > 0) {
      prices.set(sym, match.price);
    } else {
      missing.push(sym);
    }
  }
  if (missing.length === 0) return prices;

  if (market === 'CRYPTO') {
    try {
      const res = await fetch('https://www.okx.com/api/v5/market/tickers?instType=SWAP', {
        cache: 'no-store',
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const json = (await res.json()) as { data?: { instId?: string; last?: string }[] };
        const wanted = new Map(
          missing.map((s) => [s.endsWith('-SWAP') ? s : `${s}-SWAP`, s])
        );
        for (const row of json?.data ?? []) {
          const sym = row.instId ? wanted.get(row.instId) : undefined;
          const p = Number(row.last);
          if (sym && Number.isFinite(p) && p > 0) prices.set(sym, p);
        }
      }
    } catch {
      // ignore transient errors
    }
    return prices;
  }

  const yahooSyms = missing.filter((s) => s !== 'CHA50');
  if (yahooSyms.length > 0) {
    const spark = await fetchYahooSparkBatch(yahooSyms, forceRefresh);
    for (const sym of yahooSyms) {
      const p = spark.get(sym)?.price;
      if (typeof p === 'number' && p > 0) prices.set(sym, p);
    }
  }
  if (missing.includes('CHA50')) {
    const pkt = await fetchSinaLivePacket();
    const cha = pkt.hfFutures.get('hf_CHA50CFD')?.price;
    if (typeof cha === 'number' && cha > 0) prices.set('CHA50', cha);
  }
  return prices;
}
