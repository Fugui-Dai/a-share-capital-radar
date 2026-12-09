import http from 'http';
import { isASharePreOpenAuction, isAShareTradingDay } from './ashare-time';
import { getBeijingDateString } from './eastmoney-etf';
import { getDynamicCacheTtlMs } from './market-utils';
import { registerServerCacheClearer } from './server-cache-registry';
import type {
  FourTierCapitalFlow,
  LimitUpStockItem,
  MarginFlowSummary,
  MarketSentimentPool,
} from './types';

function httpGetJson<T>(url: string, referer = 'http://quote.eastmoney.com/'): Promise<T | null> {
  return new Promise((resolve) => {
    const req = http.get(
      url,
      {
        timeout: 6500,
        headers: {
          Referer: referer,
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

function toTsCode(code: string, marketNum?: number): string {
  if (marketNum === 1) return `${code}.SH`;
  if (code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) {
    return `${code}.BJ`;
  }
  if (code.startsWith('6') || code.startsWith('9')) return `${code}.SH`;
  return `${code}.SZ`;
}

function fmtHhmmss(raw: number | string | undefined): string {
  const s = String(raw ?? '').padStart(6, '0');
  if (s.length < 4) return '--:--';
  return `${s.slice(0, 2)}:${s.slice(2, 4)}`;
}

function formatDashedDate(compact: string): string {
  if (compact.length !== 8) return compact;
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

interface RawZtItem {
  c?: string;
  m?: number;
  n?: string;
  zdp?: number;
  lbc?: number;
  hybk?: string;
  fund?: number;
  fbt?: number;
  zbc?: number;
  zttj?: { days?: number; ct?: number };
}

interface ZtPoolResponse {
  data?: {
    tc?: number;
    qdate?: number;
    pool?: RawZtItem[];
  };
}

let sentimentCache: {
  expiresAt: number;
  payload: MarketSentimentPool | undefined;
} = { expiresAt: 0, payload: undefined };

let fourTierCache: {
  expiresAt: number;
  payload: FourTierCapitalFlow | undefined;
} = { expiresAt: 0, payload: undefined };

let marginCache: {
  expiresAt: number;
  payload: MarginFlowSummary | undefined;
} = { expiresAt: 0, payload: undefined };

let breadthCache: {
  expiresAt: number;
  payload: { advance: number; decline: number; flat: number; advancePct: number } | undefined;
} = { expiresAt: 0, payload: undefined };

registerServerCacheClearer('market-sentiment', () => {
  sentimentCache = { expiresAt: 0, payload: undefined };
  fourTierCache = { expiresAt: 0, payload: undefined };
  marginCache = { expiresAt: 0, payload: undefined };
  breadthCache = { expiresAt: 0, payload: undefined };
});

/**
 * Fetches true whole-market A-share breadth (SH + SZ + BJ ~5,300 stocks) from Eastmoney ulist.
 * Prevents skewed breadth readings when computed from a small active quant pool.
 */
export async function fetchAShareMarketBreadth(): Promise<
  { advance: number; decline: number; flat: number; advancePct: number } | undefined
> {
  const now = Date.now();
  if (now < breadthCache.expiresAt && breadthCache.payload) {
    return breadthCache.payload;
  }
  const url =
    'http://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&secids=1.000001,0.399001,0.899050&fields=f12,f104,f105,f106';
  const json = await httpGetJson<{
    data?: { diff?: { f104?: number; f105?: number; f106?: number }[] };
  }>(url);
  const diff = json?.data?.diff ?? [];
  if (Array.isArray(diff) && diff.length > 0) {
    let advance = 0;
    let decline = 0;
    let flat = 0;
    for (const d of diff) {
      advance += Number(d.f104) || 0;
      decline += Number(d.f105) || 0;
      flat += Number(d.f106) || 0;
    }
    const total = advance + decline;
    if (total > 0) {
      const payload = {
        advance,
        decline,
        flat,
        advancePct: Number(((advance / total) * 100).toFixed(1)),
      };
      breadthCache = {
        expiresAt: now + getDynamicCacheTtlMs(10_000, 60_000),
        payload,
      };
      return payload;
    }
  }
  return breadthCache.payload;
}

async function queryPoolForDate(compactDate: string) {
  const base = 'http://push2ex.eastmoney.com';
  const ut = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt';
  const [zt, dt, zb] = await Promise.all([
    httpGetJson<ZtPoolResponse>(
      `${base}/getTopicZTPool?${ut}&Pageindex=0&pagesize=35&sort=lbc%3Adesc&date=${compactDate}`
    ),
    httpGetJson<ZtPoolResponse>(
      `${base}/getTopicDTPool?${ut}&Pageindex=0&pagesize=5&sort=fund%3Adesc&date=${compactDate}`
    ),
    httpGetJson<ZtPoolResponse>(
      `${base}/getTopicZBPool?${ut}&Pageindex=0&pagesize=5&sort=zdp%3Adesc&date=${compactDate}`
    ),
  ]);
  return { zt, dt, zb };
}

export async function fetchMarketSentimentPool(
  fallbackClosedDate?: string
): Promise<MarketSentimentPool | undefined> {
  const now = Date.now();
  if (now < sentimentCache.expiresAt && sentimentCache.payload) {
    return sentimentCache.payload;
  }

  const todayStr = getBeijingDateString();
  const todayCompact = todayStr.replace(/-/g, '');
  const preOpen = isASharePreOpenAuction();
  const tradingDay = isAShareTradingDay();
  const prevCompact = fallbackClosedDate?.replace(/-/g, '') || todayCompact;

  // Before 09:30 continuous open or on non-trading day, fetch latest closed trading day directly
  let targetCompact = tradingDay && !preOpen ? todayCompact : prevCompact;
  let isPrevTradingDay = targetCompact !== todayCompact;

  let res = await queryPoolForDate(targetCompact);
  let ztCount = Number(res.zt?.data?.tc) || 0;
  let dtCount = Number(res.dt?.data?.tc) || 0;
  let zbCount = Number(res.zb?.data?.tc) || 0;

  // Early 09:30-09:32 before first board hits, or on market holiday fallback
  if (
    ztCount === 0 &&
    dtCount === 0 &&
    zbCount === 0 &&
    prevCompact &&
    prevCompact !== targetCompact
  ) {
    const prevRes = await queryPoolForDate(prevCompact);
    if ((Number(prevRes.zt?.data?.tc) || 0) > 0) {
      res = prevRes;
      targetCompact = prevCompact;
      isPrevTradingDay = true;
      ztCount = Number(res.zt?.data?.tc) || 0;
      dtCount = Number(res.dt?.data?.tc) || 0;
      zbCount = Number(res.zb?.data?.tc) || 0;
    }
  }

  if (!res.zt?.data) {
    return sentimentCache.payload;
  }

  const rawPool = Array.isArray(res.zt.data.pool) ? res.zt.data.pool : [];
  const ladder: LimitUpStockItem[] = rawPool
    .filter((item) => item.c && item.n)
    .map((item) => {
      const code = String(item.c);
      const streak = Math.max(1, Number(item.lbc) || 1);
      const days = Number(item.zttj?.days) || 0;
      const ct = Number(item.zttj?.ct) || 0;
      return {
        code,
        tsCode: toTsCode(code, item.m),
        name: String(item.n),
        streak,
        industry: String(item.hybk || '--'),
        changePct: Number((Number(item.zdp) || 0).toFixed(2)),
        sealYi: Number(((Number(item.fund) || 0) / 1e8).toFixed(2)),
        firstTime: fmtHhmmss(item.fbt),
        zbCount: Number(item.zbc) || 0,
        stats: days > 1 && ct > 1 ? `${days}天${ct}板` : '',
      };
    })
    .sort((a, b) => b.streak - a.streak || b.sealYi - a.sealYi);

  const sealDenom = ztCount + zbCount;
  const sealRatePct =
    sealDenom > 0 ? Math.round((ztCount / sealDenom) * 100) : 100;
  const maxStreak = ladder.reduce((m, s) => Math.max(m, s.streak), 0);

  const payload: MarketSentimentPool = {
    date: formatDashedDate(targetCompact),
    isPrevTradingDay,
    limitUpCount: ztCount,
    limitDownCount: dtCount,
    zbCount,
    sealRatePct,
    maxStreak,
    ladder,
  };

  sentimentCache = {
    expiresAt: now + getDynamicCacheTtlMs(10_000, 120_000),
    payload,
  };
  return payload;
}

function parseFlowLine(line: string): {
  date: string;
  mainYi: number;
  smallYi: number;
  mediumYi: number;
  largeYi: number;
  superLargeYi: number;
} | null {
  const p = line.split(',');
  if (p.length < 6) return null;
  const date = (p[0] || '').slice(0, 10);
  if (!date) return null;
  return {
    date,
    mainYi: (Number(p[1]) || 0) / 1e8,
    smallYi: (Number(p[2]) || 0) / 1e8,
    mediumYi: (Number(p[3]) || 0) / 1e8,
    largeYi: (Number(p[4]) || 0) / 1e8,
    superLargeYi: (Number(p[5]) || 0) / 1e8,
  };
}

export async function fetchFourTierCapitalFlow(): Promise<
  FourTierCapitalFlow | undefined
> {
  const now = Date.now();
  if (now < fourTierCache.expiresAt && fourTierCache.payload) {
    return fourTierCache.payload;
  }

  const todayStr = getBeijingDateString();
  const preOpen = isASharePreOpenAuction();
  const tradingDay = isAShareTradingDay();

  // Try live 1-minute cumulative tail first when market is open or post-close
  if (!(tradingDay && preOpen)) {
    const [shLive, szLive] = await Promise.all([
      httpGetJson<{ data?: { klines?: string[] } }>(
        'http://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=1&klt=1&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=1.000001'
      ),
      httpGetJson<{ data?: { klines?: string[] } }>(
        'http://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=1&klt=1&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=0.399001'
      ),
    ]);
    const shRow = shLive?.data?.klines?.slice(-1)[0];
    const szRow = szLive?.data?.klines?.slice(-1)[0];
    const shParsed = shRow ? parseFlowLine(shRow) : null;
    const szParsed = szRow ? parseFlowLine(szRow) : null;
    if (shParsed && szParsed && (!tradingDay || shParsed.date === todayStr)) {
      const payload: FourTierCapitalFlow = {
        date: shParsed.date,
        isLiveToday: shParsed.date === todayStr,
        mainYi: Number((shParsed.mainYi + szParsed.mainYi).toFixed(2)),
        superLargeYi: Number(
          (shParsed.superLargeYi + szParsed.superLargeYi).toFixed(2)
        ),
        largeYi: Number((shParsed.largeYi + szParsed.largeYi).toFixed(2)),
        mediumYi: Number((shParsed.mediumYi + szParsed.mediumYi).toFixed(2)),
        smallYi: Number((shParsed.smallYi + szParsed.smallYi).toFixed(2)),
      };
      fourTierCache = {
        expiresAt: now + getDynamicCacheTtlMs(5_000, 60_000),
        payload,
      };
      return payload;
    }
  }

  // Fallback to latest closed daily fflow bar
  const [shDay, szDay] = await Promise.all([
    httpGetJson<{ data?: { klines?: string[] } }>(
      'http://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=1&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=1.000001'
    ),
    httpGetJson<{ data?: { klines?: string[] } }>(
      'http://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=1&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=0.399001'
    ),
  ]);
  const shRow = shDay?.data?.klines?.slice(-1)[0];
  const szRow = szDay?.data?.klines?.slice(-1)[0];
  const shParsed = shRow ? parseFlowLine(shRow) : null;
  const szParsed = szRow ? parseFlowLine(szRow) : null;
  if (shParsed && szParsed) {
    const payload: FourTierCapitalFlow = {
      date: shParsed.date,
      isLiveToday: shParsed.date === todayStr,
      mainYi: Number((shParsed.mainYi + szParsed.mainYi).toFixed(2)),
      superLargeYi: Number(
        (shParsed.superLargeYi + szParsed.superLargeYi).toFixed(2)
      ),
      largeYi: Number((shParsed.largeYi + szParsed.largeYi).toFixed(2)),
      mediumYi: Number((shParsed.mediumYi + szParsed.mediumYi).toFixed(2)),
      smallYi: Number((shParsed.smallYi + szParsed.smallYi).toFixed(2)),
    };
    fourTierCache = {
      expiresAt: now + getDynamicCacheTtlMs(10_000, 120_000),
      payload,
    };
    return payload;
  }

  return fourTierCache.payload;
}

export async function fetchMarginFlowSummary(): Promise<
  MarginFlowSummary | undefined
> {
  const now = Date.now();
  if (now < marginCache.expiresAt && marginCache.payload) {
    return marginCache.payload;
  }

  const res = await httpGetJson<{
    result?: {
      data?: {
        DIM_DATE?: string;
        RZYE?: number;
        RZJME?: number;
      }[];
    };
  }>(
    'http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_RZRQ_LSHJ&columns=DIM_DATE,RZYE,RZJME&sortColumns=DIM_DATE&sortTypes=-1&pageNumber=1&pageSize=1',
    'http://data.eastmoney.com/'
  );
  const row = res?.result?.data?.[0];
  if (row?.DIM_DATE && typeof row.RZYE === 'number') {
    const payload: MarginFlowSummary = {
      date: String(row.DIM_DATE).slice(0, 10),
      balanceWanYi: Number((row.RZYE / 1e12).toFixed(2)),
      netBuyYi: Number(((Number(row.RZJME) || 0) / 1e8).toFixed(2)),
    };
    marginCache = {
      expiresAt: now + 15 * 60 * 1000,
      payload,
    };
    return payload;
  }
  return marginCache.payload;
}
