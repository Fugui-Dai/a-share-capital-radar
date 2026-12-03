import http from 'http';
import { NextResponse } from 'next/server';
import { isASharePreOpenAuction } from '@/lib/ashare-time';
import {
  fetchEtfDailyBars,
  fetchEtfMinuteTrends,
  getBeijingDateString,
} from '@/lib/eastmoney-etf';
import { getDynamicCacheTtlMs } from '@/lib/market-utils';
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

async function getGlobalWindvanes(): Promise<GlobalWindvaneItem[]> {
  const now = Date.now();
  if (now < globalWindvaneCache.expiresAt && globalWindvaneCache.items.length > 0) {
    return globalWindvaneCache.items;
  }
  try {
    const [res, twseRes] = await Promise.all([
      fetch(
        'https://hq.sinajs.cn/list=hf_CHA50CFD,rt_hkHSI,rt_hkHSTECH,b_NKY,b_KOSPI,fx_susdcnh,gb_ixic,gb_inx,hf_XAU,hf_CL,DINIW',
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
          signal: AbortSignal.timeout(5000),
        }
      ).catch(() => null),
    ]);
    if (!res || !res.ok) return globalWindvaneCache.items;
    const buf = await res.arrayBuffer();
    const text = new TextDecoder('gbk').decode(buf);
    const items: GlobalWindvaneItem[] = [];

    const parseLine = (key: string) => {
      const m = text.match(new RegExp(`hq_str_${key}="([^"]*)"`));
      return m ? m[1].split(',') : null;
    };

    const a50 = parseLine('hf_CHA50CFD');
    if (a50 && a50.length > 7) {
      const price = Number(a50[0]) || 0;
      const prev = Number(a50[7]) || 0;
      if (price > 0 && prev > 0) {
        items.push({
          symbol: 'CHA50',
          name: '富时A50',
          price: Number(price.toFixed(1)),
          changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
        });
      }
    }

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
            });
          }
        }
      } catch {
        // ignore transient TWSE parse error
      }
    }

    const cnh = parseLine('fx_susdcnh');
    if (cnh && cnh.length > 10) {
      const price = Number(cnh[1]) || 0;
      const pct = Number(cnh[10]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol: 'USDCNH',
          name: '离岸RMB',
          price: Number(price.toFixed(4)),
          changePct: Number(pct.toFixed(2)),
          invertColor: true,
        });
      }
    }

    const ixic = parseLine('gb_ixic');
    if (ixic && ixic.length > 3) {
      const price = Number(ixic[1]) || 0;
      const pct = Number(ixic[2]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol: 'IXIC',
          name: '纳斯达克',
          price: Number(price.toFixed(1)),
          changePct: Number(pct.toFixed(2)),
        });
      }
    }

    const spx = parseLine('gb_inx');
    if (spx && spx.length > 3) {
      const price = Number(spx[1]) || 0;
      const pct = Number(spx[2]);
      if (price > 0 && Number.isFinite(pct)) {
        items.push({
          symbol: 'SPX',
          name: '标普500',
          price: Number(price.toFixed(1)),
          changePct: Number(pct.toFixed(2)),
        });
      }
    }

    const xau = parseLine('hf_XAU');
    if (xau && xau.length > 7) {
      const price = Number(xau[0]) || 0;
      const prev = Number(xau[7]) || 0;
      if (price > 0 && prev > 0) {
        items.push({
          symbol: 'XAU',
          name: '现货黄金',
          price: Number(price.toFixed(1)),
          changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
        });
      }
    }

    const cl = parseLine('hf_CL');
    if (cl && cl.length > 7) {
      const price = Number(cl[0]) || 0;
      const prev = Number(cl[7]) || 0;
      if (price > 0 && prev > 0) {
        items.push({
          symbol: 'CL',
          name: 'WTI原油',
          price: Number(price.toFixed(2)),
          changePct: Number((((price - prev) / prev) * 100).toFixed(2)),
        });
      }
    }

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
    const req = http.get(url, { timeout: 8000 }, (res) => {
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

export async function GET() {
  try {
    const todayStr = getBeijingDateString();
    const qtSymbols = INDEX_DEFS.map((i) => i.txCode).join(',');
    const [
      qtRes,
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
      fetch(`https://qt.gtimg.cn/q=${qtSymbols}`, {
        cache: 'no-store',
        headers: { Referer: 'https://gu.qq.com/' },
      }),
      getDaily20dMap(),
      getIntradayMap(),
      getSinaSectors(),
      getAllAStockBreadth(),
      fetchEtfDailyBars('sh000001', 21),
      fetchEtfDailyBars('sz399001', 21),
      fetchTxIndexVolumeDeltaPct(todayStr),
      getGlobalWindvanes(),
      fetchFourTierCapitalFlow(),
      fetchMarginFlowSummary(),
    ]);

    const indices: MarketIndexQuote[] = [];
    let totalTurnoverYi = 0;

    if (qtRes.ok) {
      const buf = await qtRes.arrayBuffer();
      const text = new TextDecoder('gbk').decode(buf);
      const lines = text.split('\n').filter((l) => l.includes('="'));

      for (const def of INDEX_DEFS) {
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
    }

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
      ),
      fetchMarketSentimentPool(latestClosedShDate),
    ]);

    return NextResponse.json({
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
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '大盘与行业资金流获取失败' },
      { status: 500 }
    );
  }
}
