import { withTenantRoute } from '@/lib/tenant-route';
import http from 'http';
import { connection, NextResponse } from 'next/server';
import { isASharePreOpenAuction } from '@/lib/ashare-time';
import {
  fetchEtfDailyBars,
  fetchEtfMinuteTrends,
  getBeijingDateString,
} from '@/lib/eastmoney-etf';
import { getDynamicCacheTtlMs } from '@/lib/market-utils';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';
import {
  fetchFourTierCapitalFlow,
  fetchMarginFlowSummary,
  fetchMarketSentimentPool,
} from '@/lib/market-sentiment';
import {
  GlobalWindvaneItem,
  MarketBreadth,
  MarketIndexQuote,
  MultiIndexSeries,
  SectorCapitalFlowItem,
  SectorRotation5dPayload,
  SectorRotationRow,
} from '@/lib/types';

const INDEX_DEFS = [
  {
    secid: '1.000001',
    txCode: 'sh000001',
    name: '上证指数',
    color: '#f87171',
  },
  {
    secid: '0.399001',
    txCode: 'sz399001',
    name: '深证成指',
    color: '#fbbf24',
  },
  {
    secid: '0.399006',
    txCode: 'sz399006',
    name: '创业板指',
    color: '#22d3ee',
  },
  {
    secid: '1.000688',
    txCode: 'sh000688',
    name: '科创50',
    color: '#a855f7',
  },
  {
    secid: '1.000300',
    txCode: 'sh000300',
    name: '沪深300',
    color: '#3b82f6',
  },
  {
    secid: '1.000852',
    txCode: 'sh000852',
    name: '中证1000',
    color: '#ec4899',
  },
];

interface SinaSectorRow {
  category?: string;
  name?: string;
  avg_changeratio?: string;
  inamount?: string;
  outamount?: string;
  netamount?: string;
  ratioamount?: string;
  ts_name?: string;
}

let daily20dCache: {
  expiresAt: number;
  map: Map<string, { date: string; pct: number }[]>;
} = {
  expiresAt: 0,
  map: new Map(),
};

let intradayCache: {
  expiresAt: number;
  map: Map<string, { time: string; pct: number }[]>;
} = {
  expiresAt: 0,
  map: new Map(),
};

let sectorCache: {
  expiresAt: number;
  rows: SinaSectorRow[];
} = {
  expiresAt: 0,
  rows: [],
};

let stockBreadthCache: {
  expiresAt: number;
  up: number;
  down: number;
  flat: number;
  avgRisePct?: number;
  limitUpCount?: number;
  limitDownCount?: number;
} = {
  expiresAt: 0,
  up: 0,
  down: 0,
  flat: 0,
};

let globalWindvaneCache: {
  expiresAt: number;
  items: GlobalWindvaneItem[];
} = {
  expiresAt: 0,
  items: [],
};

let sectorRotationCache: {
  expiresAt: number;
  payload: SectorRotation5dPayload | null;
} = {
  expiresAt: 0,
  payload: null,
};

let lastGoodFlowPayload: Record<string, unknown> | null = null;
let flowInflight: Promise<Record<string, unknown>> | null = null;

registerServerCacheClearer('api-market-flow', () => {
  daily20dCache = { expiresAt: 0, map: new Map() };
  intradayCache = { expiresAt: 0, map: new Map() };
  sectorCache = { expiresAt: 0, rows: [] };
  stockBreadthCache = { expiresAt: 0, up: 0, down: 0, flat: 0 };
  globalWindvaneCache = { expiresAt: 0, items: [] };
  sectorRotationCache = { expiresAt: 0, payload: null };
  lastGoodFlowPayload = null;
  flowInflight = null;
});

async function fetchIndexQuotesResilient(
  defs: typeof INDEX_DEFS
): Promise<{ indices: MarketIndexQuote[]; totalTurnoverYi: number }> {
  const qtSymbols = defs.map((i) => i.txCode).join(',');
  for (const url of [
    `https://qt.gtimg.cn/q=${qtSymbols}`,
    `http://qt.gtimg.cn/q=${qtSymbols}`,
  ]) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: { Referer: 'https://gu.qq.com/', 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      const text = new TextDecoder('gbk').decode(buf);
      const lines = text.split('\n').filter((l) => l.includes('="'));
      const indices: MarketIndexQuote[] = [];
      let totalTurnoverYi = 0;
      for (const def of defs) {
        const line = lines.find((l) => l.startsWith(`v_${def.txCode}=`));
        if (!line) continue;
        const match = line.match(/="([^"]*)"/);
        if (!match) continue;
        const fields = match[1].split('~');
        if (fields.length < 38) continue;
        const price = Number(fields[3]) || 0;
        const changePct = Number(fields[32]) || 0;
        const turnoverYi = Number(((Number(fields[37]) || 0) / 10000).toFixed(2));
        indices.push({
          symbol: def.txCode,
          name: def.name,
          price,
          changePct,
          turnoverYi,
          color: def.color,
        });
        if (def.txCode === 'sh000001' || def.txCode === 'sz399001') {
          totalTurnoverYi += turnoverYi;
        }
      }
      if (indices.length > 0) return { indices, totalTurnoverYi };
    } catch {
      // try next URL
    }
  }

  // Fallback to Eastmoney ulist.np/get real-time index quotes
  try {
    const secids = defs.map((d) => d.secid).join(',');
    const res = await fetch(
      `http://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f2,f3,f6,f12,f13&secids=${encodeURIComponent(secids)}`,
      { cache: 'no-store', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4500) }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        data?: { diff?: { f2?: number; f3?: number; f6?: number; f12?: string; f13?: number }[] };
      };
      const bySecid = new Map<string, { f2?: number; f3?: number; f6?: number }>();
      for (const r of json?.data?.diff ?? []) {
        bySecid.set(`${r.f13}.${r.f12}`, r);
      }
      const indices: MarketIndexQuote[] = [];
      let totalTurnoverYi = 0;
      for (const def of defs) {
        const r = bySecid.get(def.secid);
        if (!r || !r.f2) continue;
        const turnoverYi = Number(((Number(r.f6) || 0) / 1e8).toFixed(2));
        indices.push({
          symbol: def.txCode,
          name: def.name,
          price: Number(r.f2) || 0,
          changePct: Number(r.f3) || 0,
          turnoverYi,
          color: def.color,
        });
        if (def.txCode === 'sh000001' || def.txCode === 'sz399001') {
          totalTurnoverYi += turnoverYi;
        }
      }
      if (indices.length > 0) return { indices, totalTurnoverYi };
    }
  } catch {
    // ignore
  }
  return { indices: [], totalTurnoverYi: 0 };
}

interface SinaSectorDayRow {
  opendate?: string;
  avg_changeratio?: string;
  netamount?: string;
}

async function getSectorRotation5d(
  sectors: SectorCapitalFlowItem[],
  todayStr: string,
  preOpenAuction: boolean
): Promise<SectorRotation5dPayload | undefined> {
  if (sectors.length === 0 || preOpenAuction) return undefined;
  const now = Date.now();
  if (now < sectorRotationCache.expiresAt && sectorRotationCache.payload) {
    // Overlay fresh today live column if last column is today
    const cached = sectorRotationCache.payload;
    const secMap = new Map(sectors.map((s) => [s.code, s]));
    const lastDate = cached.dates[cached.dates.length - 1];
    if (lastDate === todayStr) {
      const updatedRows: SectorRotationRow[] = cached.rows.map((r) => {
        const live = secMap.get(r.code);
        if (!live || r.days.length === 0) return r;
        const nextDays = r.days.map((d, idx) =>
          idx === r.days.length - 1
            ? {
                date: todayStr,
                netYi: live.mainNetInflowYi,
                changePct: live.changePct,
              }
            : d
        );
        const net5dYi = Number(
          nextDays.reduce((sum, d) => sum + d.netYi, 0).toFixed(2)
        );
        let streak = 0;
        for (let i = nextDays.length - 1; i >= 0; i--) {
          if (nextDays[i].netYi > 0) streak++;
          else break;
        }
        return { ...r, net5dYi, streakInflowDays: streak, days: nextDays };
      });
      updatedRows.sort((a, b) => b.net5dYi - a.net5dYi);
      return { dates: cached.dates, rows: updatedRows };
    }
    return cached;
  }

  try {
    // Pick top 16 active sectors by absolute main-force magnitude
    const candidates = [...sectors]
      .sort(
        (a, b) =>
          Math.abs(b.mainNetInflowYi) +
          b.inAmountYi * 0.1 -
          (Math.abs(a.mainNetInflowYi) + a.inAmountYi * 0.1)
      )
      .slice(0, 16);

    const histLists = await Promise.all(
      candidates.map((c) =>
        httpGetJson<SinaSectorDayRow[]>(
          `http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_zjlrqs?page=1&num=5&sort=opendate&asc=0&bankuai=${encodeURIComponent(
            c.code
          )}`
        )
      )
    );

    const rows: SectorRotationRow[] = [];
    let canonicalDates: string[] = [];

    candidates.forEach((sec, idx) => {
      const raw = histLists[idx];
      if (!Array.isArray(raw) || raw.length === 0) return;
      const sorted = [...raw]
        .filter((r) => Boolean(r.opendate))
        .sort((a, b) =>
          String(a.opendate ?? '').localeCompare(String(b.opendate ?? ''))
        );
      if (sorted.length === 0) return;

      const histHasToday = sorted[sorted.length - 1].opendate === todayStr;
      const days = histHasToday
        ? sorted.slice(-5).map((r) => ({
            date: String(r.opendate),
            netYi: Number(((Number(r.netamount) || 0) / 1e8).toFixed(2)),
            changePct: Number(((Number(r.avg_changeratio) || 0) * 100).toFixed(2)),
          }))
        : [
            ...sorted.slice(-4).map((r) => ({
              date: String(r.opendate),
              netYi: Number(((Number(r.netamount) || 0) / 1e8).toFixed(2)),
              changePct: Number(
                ((Number(r.avg_changeratio) || 0) * 100).toFixed(2)
              ),
            })),
            {
              date: todayStr,
              netYi: sec.mainNetInflowYi,
              changePct: sec.changePct,
            },
          ];

      if (days.length > canonicalDates.length) {
        canonicalDates = days.map((d) => d.date);
      }
      const net5dYi = Number(
        days.reduce((s, d) => s + d.netYi, 0).toFixed(2)
      );
      let streak = 0;
      for (let i = days.length - 1; i >= 0; i--) {
        if (days[i].netYi > 0) streak++;
        else break;
      }
      rows.push({
        code: sec.code,
        name: sec.name,
        net5dYi,
        streakInflowDays: streak,
        days,
      });
    });

    if (rows.length === 0) return undefined;
    rows.sort((a, b) => b.net5dYi - a.net5dYi);
    const payload: SectorRotation5dPayload = {
      dates: canonicalDates,
      rows,
    };
    sectorRotationCache = {
      expiresAt: now + getDynamicCacheTtlMs(180_000, 1_800_000),
      payload,
    };
    return payload;
  } catch {
    return sectorRotationCache.payload ?? undefined;
  }
}

async function fetchCryptoWindvanes(): Promise<GlobalWindvaneItem[]> {
  // Primary: OKX spot tickers (low latency, reliable 24h open benchmark)
  try {
    const [btcRes, ethRes] = await Promise.all([
      fetch('https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT', {
        cache: 'no-store',
        signal: AbortSignal.timeout(3500),
      }).catch(() => null),
      fetch('https://www.okx.com/api/v5/market/ticker?instId=ETH-USDT', {
        cache: 'no-store',
        signal: AbortSignal.timeout(3500),
      }).catch(() => null),
    ]);

    const parseOkx = async (
      res: Response | null,
      symbol: string,
      name: string,
      decimals: number
    ): Promise<GlobalWindvaneItem | null> => {
      if (!res || !res.ok) return null;
      const json = (await res.json()) as {
        code?: string;
        data?: { last?: string; open24h?: string }[];
      };
      const row = json?.data?.[0];
      if (!row) return null;
      const last = Number(row.last) || 0;
      const open24h = Number(row.open24h) || 0;
      if (last <= 0 || open24h <= 0) return null;
      const pct = ((last - open24h) / open24h) * 100;
      return {
        symbol,
        name,
        price: Number(last.toFixed(decimals)),
        changePct: Number(pct.toFixed(2)),
        category: 'crypto',
      };
    };

    const [btc, eth] = await Promise.all([
      parseOkx(btcRes, 'BTC', '比特币', 0),
      parseOkx(ethRes, 'ETH', '以太坊', 1),
    ]);
    const list = [btc, eth].filter(
      (item): item is GlobalWindvaneItem => item !== null
    );
    if (list.length > 0) return list;
  } catch {
    // fall through to CoinGecko backup
  }

  // Backup: CoinGecko simple price API
  try {
    const cgRes = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true',
      {
        cache: 'no-store',
        signal: AbortSignal.timeout(3500),
      }
    );
    if (!cgRes.ok) return [];
    const cg = (await cgRes.json()) as {
      bitcoin?: { usd?: number; usd_24h_change?: number };
      ethereum?: { usd?: number; usd_24h_change?: number };
    };
    const out: GlobalWindvaneItem[] = [];
    if (cg.bitcoin?.usd && Number.isFinite(cg.bitcoin.usd_24h_change)) {
      out.push({
        symbol: 'BTC',
        name: '比特币',
        price: Number(cg.bitcoin.usd.toFixed(0)),
        changePct: Number((cg.bitcoin.usd_24h_change ?? 0).toFixed(2)),
        category: 'crypto',
      });
    }
    if (cg.ethereum?.usd && Number.isFinite(cg.ethereum.usd_24h_change)) {
      out.push({
        symbol: 'ETH',
        name: '以太坊',
        price: Number(cg.ethereum.usd.toFixed(1)),
        changePct: Number((cg.ethereum.usd_24h_change ?? 0).toFixed(2)),
        category: 'crypto',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function getGlobalWindvanes(): Promise<GlobalWindvaneItem[]> {
  const now = Date.now();
  if (now < globalWindvaneCache.expiresAt && globalWindvaneCache.items.length > 0) {
    return globalWindvaneCache.items;
  }
  try {
    const [res, twseRes, cryptoItems] = await Promise.all([
      fetch(
        'https://hq.sinajs.cn/list=hf_CHA50CFD,hf_NQ,nf_IF0,nf_AU0,nf_CU0,rt_hkHSI,rt_hkHSTECH,b_NKY,b_KOSPI,fx_susdcnh,fx_seurusd,fx_susdjpy,fx_sgbpusd,gb_ixic,gb_inx,gb_dji,hf_XAU,hf_XAG,hf_CL,hf_CAD,DINIW',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://finance.sina.com.cn/',
          },
          signal: AbortSignal.timeout(4000),
        }
      ).catch(() => null),
      fetch(
        'https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0',
        {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://mis.twse.com.tw/stock/index.jsp',
          },
          signal: AbortSignal.timeout(4000),
        }
      ).catch(() => null),
      fetchCryptoWindvanes(),
    ]);
    const items: GlobalWindvaneItem[] = [];
    const text =
      res && res.ok ? new TextDecoder('gbk').decode(await res.arrayBuffer()) : '';
    const parseLine = (key: string) => {
      if (!text) return null;
      const m = text.match(new RegExp(`hq_str_${key}="([^"]*)"`));
      return m ? m[1].split(',') : null;
    };

    const pushHfQuote = (
      key: string,
      symbol: string,
      name: string,
      decimals: number,
      category: GlobalWindvaneItem['category']
    ) => {
      const arr = parseLine(key);
      if (!arr || arr.length <= 7) return;
      const price = Number(arr[0]) || 0;
      const prev = Number(arr[7]) || 0;
      if (price > 0 && prev > 0) {
        items.push({
          symbol,
          name,
          price: Number(price.toFixed(decimals)),
          changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
          category,
        });
      }
    };

    const pushShfeQuote = (
      key: string,
      symbol: string,
      name: string,
      decimals: number
    ) => {
      const arr = parseLine(key);
      if (!arr || arr.length <= 10) return;
      const price = Number(arr[8]) || 0;
      const prev = Number(arr[10]) || 0;
      if (price > 0 && prev > 0) {
        items.push({
          symbol,
          name,
          price: Number(price.toFixed(decimals)),
          changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
          category: 'futures',
        });
      }
    };

    const pushUsCashQuote = (key: string, symbol: string, name: string) => {
      const arr = parseLine(key);
      if (!arr || arr.length <= 3) return;
      const price = Number(arr[1]) || 0;
      const pct = Number(arr[2]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol,
          name,
          price: Number(price.toFixed(1)),
          changePct: Number(pct.toFixed(2)),
          category: 'us',
        });
      }
    };

    pushHfQuote('hf_CHA50CFD', 'CHA50', '富时A50', 1, 'futures');
    pushHfQuote('hf_NQ', 'NQ', '纳指期货', 1, 'futures');

    const if0 = parseLine('nf_IF0');
    if (if0 && if0.length > 14) {
      const price = Number(if0[3]) || 0;
      const prev = Number(if0[14]) || Number(if0[13]) || 0;
      if (price > 0 && prev > 0) {
        items.push({
          symbol: 'IF0',
          name: '沪深期指',
          price: Number(price.toFixed(1)),
          changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
          category: 'futures',
        });
      }
    }
    pushShfeQuote('nf_AU0', 'AU0', '沪金期货', 2);
    pushShfeQuote('nf_CU0', 'CU0', '沪铜期货', 0);

    const hsi = parseLine('rt_hkHSI');
    if (hsi && hsi.length > 8) {
      const price = Number(hsi[6]) || 0;
      const pct = Number(hsi[8]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol: 'HSI',
          name: '恒生指数',
          price: Number(price.toFixed(1)),
          changePct: Number(pct.toFixed(2)),
          category: 'asia',
        });
      }
    }

    const hstech = parseLine('rt_hkHSTECH');
    if (hstech && hstech.length > 8) {
      const price = Number(hstech[6]) || 0;
      const pct = Number(hstech[8]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol: 'HSTECH',
          name: '恒生科技',
          price: Number(price.toFixed(1)),
          changePct: Number(pct.toFixed(2)),
          category: 'asia',
        });
      }
    }

    const nky = parseLine('b_NKY');
    if (nky && nky.length > 3) {
      const price = Number(nky[1]) || 0;
      const pct = Number(nky[3]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol: 'N225',
          name: '日经225',
          price: Number(price.toFixed(1)),
          changePct: Number(pct.toFixed(2)),
          category: 'asia',
        });
      }
    }

    const kospi = parseLine('b_KOSPI');
    if (kospi && kospi.length > 3) {
      const price = Number(kospi[1]) || 0;
      const pct = Number(kospi[3]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol: 'KOSPI',
          name: '韩国KOSPI',
          price: Number(price.toFixed(1)),
          changePct: Number(pct.toFixed(2)),
          category: 'asia',
        });
      }
    }

    if (twseRes && twseRes.ok) {
      try {
        const twJson = (await twseRes.json()) as {
          msgArray?: { z?: string; y?: string; o?: string }[];
        };
        const row = twJson?.msgArray?.[0];
        if (row) {
          const prev = Number(row.y) || 0;
          const rawPrice = Number(row.z);
          const price =
            Number.isFinite(rawPrice) && rawPrice > 0
              ? rawPrice
              : Number(row.o) || prev;
          if (price > 0 && prev > 0) {
            items.push({
              symbol: 'TWII',
              name: '台湾加权',
              price: Number(price.toFixed(1)),
              changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
              category: 'asia',
            });
          }
        }
      } catch {
        // ignore transient TWSE parse error
      }
    }

    pushUsCashQuote('gb_ixic', 'IXIC', '纳斯达克');
    pushUsCashQuote('gb_inx', 'SPX', '标普500');
    pushUsCashQuote('gb_dji', 'DJI', '道琼斯');

    for (const c of cryptoItems) {
      items.push(c);
    }

    pushHfQuote('hf_XAU', 'XAU', '现货黄金', 1, 'metal');
    pushHfQuote('hf_XAG', 'XAG', '现货白银', 2, 'metal');
    pushHfQuote('hf_CL', 'CL', 'WTI原油', 2, 'commodity');
    pushHfQuote('hf_CAD', 'CAD', '伦铜', 0, 'commodity');

    const pushFxQuote = (
      key: string,
      symbol: string,
      name: string,
      decimals: number,
      invertColor = false
    ) => {
      const arr = parseLine(key);
      if (!arr || arr.length <= 10) return;
      const price = Number(arr[1]) || 0;
      const pct = Number(arr[10]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol,
          name,
          price: Number(price.toFixed(decimals)),
          changePct: Number(pct.toFixed(2)),
          invertColor,
          category: 'fx',
        });
      }
    };

    pushFxQuote('fx_susdcnh', 'USDCNH', '离岸RMB', 4, true);
    pushFxQuote('fx_susdjpy', 'USDJPY', '美元/日元', 2, true);
    pushFxQuote('fx_seurusd', 'EURUSD', '欧元/美元', 4, false);
    pushFxQuote('fx_sgbpusd', 'GBPUSD', '英镑/美元', 4, false);

    const dxy = parseLine('DINIW');
    if (dxy && dxy.length > 4) {
      const price = Number(dxy[1]) || 0;
      const prev = Number(dxy[3]) || 0;
      if (price > 0 && prev > 0) {
        items.push({
          symbol: 'DXY',
          name: '美元指数',
          price: Number(price.toFixed(2)),
          changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
          invertColor: true,
          category: 'fx',
        });
      }
    }

    if (items.length > 0) {
      globalWindvaneCache = {
        expiresAt: now + getDynamicCacheTtlMs(3_000, 30_000),
        items,
      };
    }
    return items;
  } catch {
    return globalWindvaneCache.items;
  }
}

async function getAllAStockBreadth() {
  const now = Date.now();
  if (
    now < stockBreadthCache.expiresAt &&
    stockBreadthCache.up + stockBreadthCache.down > 0
  ) {
    return stockBreadthCache;
  }
  // Primary: reliable HTTPS Cailianpress real all-A up/down distribution
  try {
    const res = await fetch(
      'https://x-quote.cls.cn/quote/index/home?app=CailianpressWeb&os=web&sv=7.7.5',
      {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          up_down_dis?: {
            up_num?: number;
            down_num?: number;
            rise_num?: number;
            fall_num?: number;
            flat_num?: number;
            average_rise?: number;
          };
        };
      };
      const dis = json?.data?.up_down_dis;
      const up = Number(dis?.rise_num) || 0;
      const down = Number(dis?.fall_num) || 0;
      const flat = Number(dis?.flat_num) || 0;
      const avgRisePct =
        dis?.average_rise !== undefined
          ? Number((Number(dis.average_rise) * 100).toFixed(2))
          : undefined;
      const limitUpCount =
        dis?.up_num !== undefined ? Number(dis.up_num) : undefined;
      const limitDownCount =
        dis?.down_num !== undefined ? Number(dis.down_num) : undefined;
      if (up + down > 0) {
        stockBreadthCache = {
          expiresAt: now + getDynamicCacheTtlMs(3_000, 30_000),
          up,
          down,
          flat,
          avgRisePct,
          limitUpCount,
          limitDownCount,
        };
        return stockBreadthCache;
      }
    }
  } catch {
    // Fallback below
  }

  // Fallback: Eastmoney ulist
  const url =
    'http://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&secids=1.000001,0.399001,0.899050&fields=f12,f104,f105,f106';
  const json = await httpGetJson<{
    data?: { diff?: { f104?: number; f105?: number; f106?: number }[] };
  }>(url);
  const diff = json?.data?.diff ?? [];
  if (Array.isArray(diff) && diff.length > 0) {
    let up = 0;
    let down = 0;
    let flat = 0;
    for (const d of diff) {
      up += Number(d.f104) || 0;
      down += Number(d.f105) || 0;
      flat += Number(d.f106) || 0;
    }
    if (up + down > 0) {
      stockBreadthCache = {
        expiresAt: now + getDynamicCacheTtlMs(3_000, 30_000),
        up,
        down,
        flat,
      };
    }
  }
  return stockBreadthCache;
}

async function fetchTxIndexVolumeDeltaPct(todayStr: string): Promise<number | undefined> {
  try {
    const [rSh, rSz] = await Promise.all([
      fetch('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh000001,day,,,5,qfq', {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      }).then((r) => (r.ok ? r.json() : null)),
      fetch('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sz399001,day,,,5,qfq', {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      }).then((r) => (r.ok ? r.json() : null)),
    ]);
    const shDays: string[][] = rSh?.data?.sh000001?.day ?? [];
    const szDays: string[][] = rSz?.data?.sz399001?.day ?? [];
    if (shDays.length < 2 || szDays.length < 2) return undefined;
    const latestSh = shDays[shDays.length - 1];
    const prevSh =
      shDays.filter((d) => d[0] < (latestSh[0] || todayStr)).slice(-1)[0] ??
      shDays[shDays.length - 2];
    const latestSz = szDays[szDays.length - 1];
    const prevSz =
      szDays.filter((d) => d[0] < (latestSz[0] || todayStr)).slice(-1)[0] ??
      szDays[szDays.length - 2];
    const todayVol = (Number(latestSh[5]) || 0) + (Number(latestSz[5]) || 0);
    const yestVol = (Number(prevSh[5]) || 0) + (Number(prevSz[5]) || 0);
    if (todayVol > 0 && yestVol > 0) {
      return Number((((todayVol - yestVol) / yestVol) * 100).toFixed(1));
    }
  } catch {
    // ignore
  }
  return undefined;
}

function httpGetJson<T>(url: string): Promise<T | null> {
  return new Promise((resolve) => {
    const req = http.get(
      url,
      {
        timeout: 8000,
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Referer: 'http://vip.stock.finance.sina.com.cn/',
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
          const raw = Buffer.concat(chunks).toString('utf-8');
          resolve(JSON.parse(raw) as T);
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function fetchIndexDaily20d(
  txCode: string
): Promise<{ date: string; pct: number }[]> {
  const bars = await fetchEtfDailyBars(txCode, 21);
  const slice = bars.slice(-20);
  if (slice.length === 0) return [];
  const baseClose = slice[0].open || slice[0].close || 1;
  return slice.map((b) => ({
    date: b.date,
    pct: Number((((b.close - baseClose) / baseClose) * 100).toFixed(2)),
  }));
}

async function getDaily20dMap() {
  const now = Date.now();
  if (now < daily20dCache.expiresAt && daily20dCache.map.size > 0) {
    return daily20dCache.map;
  }
  const map = new Map<string, { date: string; pct: number }[]>();
  const entries = await Promise.all(
    INDEX_DEFS.map(async (idx) => [idx.txCode, await fetchIndexDaily20d(idx.txCode)] as const)
  );
  for (const [k, v] of entries) map.set(k, v);
  if (Array.from(map.values()).some((v) => v.length > 0)) {
    daily20dCache = { expiresAt: now + 5 * 60 * 1000, map };
  }
  return map;
}

async function fetchIndexIntraday(
  txCode: string
): Promise<{ time: string; pct: number }[]> {
  const { prevClose, points } = await fetchEtfMinuteTrends(txCode);
  if (!prevClose || points.length === 0) return [];
  const step = Math.max(1, Math.floor(points.length / 55));
  const pts: { time: string; pct: number }[] = [];
  for (let i = 0; i < points.length; i += step) {
    const pt = points[i];
    pts.push({
      time: pt.time,
      pct: Number((((pt.price - prevClose) / prevClose) * 100).toFixed(2)),
    });
  }
  const last = points[points.length - 1];
  if (last && pts[pts.length - 1]?.time !== last.time) {
    pts.push({
      time: last.time,
      pct: Number((((last.price - prevClose) / prevClose) * 100).toFixed(2)),
    });
  }
  return pts;
}

async function getIntradayMap() {
  const now = Date.now();
  if (now < intradayCache.expiresAt && intradayCache.map.size > 0) {
    return intradayCache.map;
  }
  const map = new Map<string, { time: string; pct: number }[]>();
  const entries = await Promise.all(
    INDEX_DEFS.map(async (idx) => [idx.txCode, await fetchIndexIntraday(idx.txCode)] as const)
  );
  for (const [k, v] of entries) map.set(k, v);
  if (Array.from(map.values()).some((v) => v.length > 0)) {
    intradayCache = {
      expiresAt: now + getDynamicCacheTtlMs(8_000, 45_000),
      map,
    };
  }
  return map;
}

async function getSinaSectors(): Promise<SinaSectorRow[]> {
  if (isASharePreOpenAuction()) {
    return [];
  }
  const now = Date.now();
  if (now < sectorCache.expiresAt && sectorCache.rows.length > 0) {
    return sectorCache.rows;
  }
  const url =
    'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_bk?page=1&num=60&sort=netamount&asc=0&fenlei=0';
  const rows = await httpGetJson<SinaSectorRow[]>(url);
  if (Array.isArray(rows) && rows.length > 0) {
    sectorCache = {
      expiresAt: now + getDynamicCacheTtlMs(3_000, 30_000),
      rows,
    };
    return rows;
  }
  return sectorCache.rows;
}

async function handleGET() {
  await connection();
  try {
    if (flowInflight) {
      const shared = await flowInflight;
      return NextResponse.json(shared);
    }

    const task = (async (): Promise<Record<string, unknown>> => {
      const todayStr = getBeijingDateString();
      const [
        indexQuoteRes,
        dailyMap,
        intradayMap,
        rawSectors,
        allABreadth,
        shBars,
        szBars,
        volumeDeltaPct,
        globalWindvanes,
        fourTierFlow,
        marginFlow,
      ] = await Promise.all([
        fetchIndexQuotesResilient(INDEX_DEFS),
        getDaily20dMap().catch(() => new Map<string, { date: string; pct: number }[]>()),
        getIntradayMap().catch(() => new Map<string, { time: string; pct: number }[]>()),
        getSinaSectors().catch(() => sectorCache.rows),
        getAllAStockBreadth().catch(() => stockBreadthCache),
        fetchEtfDailyBars('sh000001', 21).catch(() => []),
        fetchEtfDailyBars('sz399001', 21).catch(() => []),
        fetchTxIndexVolumeDeltaPct(todayStr).catch(() => undefined),
        getGlobalWindvanes().catch(() => globalWindvaneCache.items),
        fetchFourTierCapitalFlow().catch(() => undefined),
        fetchMarginFlowSummary().catch(() => undefined),
      ]);

      const { indices, totalTurnoverYi } = indexQuoteRes;

    const sectors: SectorCapitalFlowItem[] = [];
    let upCount = 0;
    let downCount = 0;
    let flatCount = 0;

    for (const s of rawSectors) {
      const code = String(s.category ?? '');
      if (!code) continue;
      const changePct = Number(((Number(s.avg_changeratio) || 0) * 100).toFixed(2));
      const netAmountYi = Number(((Number(s.netamount) || 0) / 1e8).toFixed(2));
      const inAmountYi = Number(((Number(s.inamount) || 0) / 1e8).toFixed(2));
      const outAmountYi = Number(((Number(s.outamount) || 0) / 1e8).toFixed(2));
      const mainNetRatio = Number(((Number(s.ratioamount) || 0) * 100).toFixed(2));

      if (changePct > 0) upCount++;
      else if (changePct < 0) downCount++;
      else flatCount++;

      sectors.push({
        code,
        name: String(s.name ?? code),
        changePct,
        mainNetInflowYi: netAmountYi,
        inAmountYi,
        outAmountYi,
        mainNetRatio,
        leadStock: String(s.ts_name ?? ''),
      });
    }

    const yestSh =
      shBars.filter((b) => b.date < todayStr).slice(-1)[0] ??
      shBars.slice(-2, -1)[0];
    const yestSz =
      szBars.filter((b) => b.date < todayStr).slice(-1)[0] ??
      szBars.slice(-2, -1)[0];
    const rawYestTurnover =
      yestSh && yestSz && yestSh.turnoverYi > 0 && yestSz.turnoverYi > 0
        ? Number((yestSh.turnoverYi + yestSz.turnoverYi).toFixed(2))
        : undefined;
    // Guard against Sina daily fallback returning indexPoints * shares instead of true Yuan turnover
    const yesterdayTurnoverYi =
      rawYestTurnover &&
      totalTurnoverYi > 0 &&
      rawYestTurnover > totalTurnoverYi * 0.25 &&
      rawYestTurnover < totalTurnoverYi * 4
        ? rawYestTurnover
        : undefined;
    const turnoverDeltaYi =
      yesterdayTurnoverYi && totalTurnoverYi > 0
        ? Number((totalTurnoverYi - yesterdayTurnoverYi).toFixed(2))
        : undefined;
    const turnoverDeltaPct =
      yesterdayTurnoverYi && turnoverDeltaYi !== undefined
        ? Number(((turnoverDeltaYi / yesterdayTurnoverYi) * 100).toFixed(1))
        : undefined;

    const breadth: MarketBreadth = {
      totalTurnoverYi: Number(totalTurnoverYi.toFixed(2)),
      upCount,
      downCount,
      flatCount,
      breadthLabel: '全市场48大行业涨跌分布',
      allStocksUp: allABreadth.up > 0 ? allABreadth.up : undefined,
      allStocksDown: allABreadth.down > 0 ? allABreadth.down : undefined,
      allStocksFlat: allABreadth.flat > 0 ? allABreadth.flat : undefined,
      averageRisePct: allABreadth.avgRisePct,
      limitUpCount: allABreadth.limitUpCount,
      limitDownCount: allABreadth.limitDownCount,
      yesterdayTurnoverYi,
      turnoverDeltaYi,
      turnoverDeltaPct,
      volumeDeltaPct,
    };

    const indexSeries: MultiIndexSeries[] = INDEX_DEFS.map((def) => ({
      symbol: def.txCode,
      name: def.name,
      color: def.color,
      intraday: intradayMap.get(def.txCode) ?? [],
      daily20d: dailyMap.get(def.txCode) ?? [],
    }));

    const totalSectorMainNetYi = Number(
      sectors.reduce((acc, s) => acc + s.mainNetInflowYi, 0).toFixed(2)
    );

    const latestClosedShDate =
      shBars.filter((b) => b.date < todayStr).slice(-1)[0]?.date ??
      shBars.slice(-1)[0]?.date;

      const [sectorRotation5d, sentimentPool] = await Promise.all([
        getSectorRotation5d(
          sectors,
          todayStr,
          isASharePreOpenAuction()
        ).catch(() => undefined),
        fetchMarketSentimentPool(latestClosedShDate).catch(() => undefined),
      ]);

      const payload: Record<string, unknown> = {
        updatedAt: new Date().toISOString(),
        indices,
        breadth,
        indexSeries,
        sectors,
        totalSectorMainNetYi,
        globalWindvanes,
        sectorRotation5d,
        sentimentPool,
        fourTierFlow,
        marginFlow,
      };
      if (indices.length > 0 || sectors.length > 0) {
        lastGoodFlowPayload = payload;
      }
      return payload;
    })();

    flowInflight = task;
    try {
      const payload = await task;
      return NextResponse.json(payload);
    } finally {
      if (flowInflight === task) flowInflight = null;
    }
  } catch (err) {
    if (lastGoodFlowPayload) {
      return NextResponse.json({ ...lastGoodFlowPayload, stale: true });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '大盘与行业资金流获取失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
