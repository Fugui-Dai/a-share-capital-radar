import { withTenantRoute } from '@/lib/tenant-route';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { connection, NextResponse } from 'next/server';
import { NATIONAL_TEAM_ETFS } from '@/lib/constants';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';

const DATA_DIR = path.join(process.cwd(), 'data');
const DAILY_SHARES_CACHE_PATH = path.join(DATA_DIR, 'sse-daily-shares-cache.json');

function loadDailySharesDiskCache(): Record<string, Record<string, number>> {
  try {
    if (fs.existsSync(DAILY_SHARES_CACHE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(DAILY_SHARES_CACHE_PATH, 'utf-8'));
      if (raw && typeof raw === 'object') {
        return raw as Record<string, Record<string, number>>;
      }
    }
  } catch {
    // ignore corrupted cache
  }
  return {};
}

function saveDailySharesDiskCache(cache: Record<string, Record<string, number>>) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    // Keep most recent 140 trading dates to keep cache lean
    const sortedKeys = Object.keys(cache).sort().slice(-140);
    const trimmed: Record<string, Record<string, number>> = {};
    for (const k of sortedKeys) trimmed[k] = cache[k];
    fs.writeFileSync(DAILY_SHARES_CACHE_PATH, JSON.stringify(trimmed), 'utf-8');
  } catch {
    // ignore disk write errors
  }
}

export interface DailyNetFlowBar {
  date: string;
  netFlowYi: number;
  core300Yi: number;
  otherYi: number;
  hs300ChangePct: number;
  isDipBuy: boolean;
}

export interface EtfShareSnapshot {
  code: string;
  name: string;
  tier: string;
  latestDate: string;
  latestSharesYi: number;
  sharePeriodType: 'daily' | 'quarterly';
  dailyShareChangeYi: number;
  dailyNetFlowYi: number;
  instRatioPct: number | null;
  instReportDate: string;
  qtrNetSubYiShares: number | null;
  qtrReportDate: string;
}

export interface EtfSharesPayload {
  updatedAt: string;
  latestDate: string;
  dailyFlowBars: DailyNetFlowBar[];
  snapshots: EtfShareSnapshot[];
  latestTotalNetFlowYi: number;
  period5dNetFlowYi: number;
  period10dNetFlowYi: number;
}

let sharesCache: {
  expiresAt: number;
  payload: EtfSharesPayload | null;
} = {
  expiresAt: 0,
  payload: null,
};

registerServerCacheClearer('api-etf-shares', () => {
  sharesCache = { expiresAt: 0, payload: null };
});

const SSE_ETFS = NATIONAL_TEAM_ETFS.filter((e) => e.market === 'sh');
const SSE_CODE_SET = new Set(SSE_ETFS.map((e) => e.code));

function httpGetJson<T>(url: string): Promise<T | null> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 8000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(null);
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')) as T);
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

async function getRecentTradingDates(count = 12): Promise<{
  dates: string[];
  priceMap: Map<string, Map<string, number>>;
  hs300ChangeMap: Map<string, number>;
}> {
  const priceMap = new Map<string, Map<string, number>>();
  const hs300ChangeMap = new Map<string, number>();
  let dates: string[] = [];

  const fetchSinaKline = async (sym: string) => {
    const url = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=${
      count + 3
    }`;
    const rows = await httpGetJson<{ day?: string; close?: string }[]>(url);
    return Array.isArray(rows) ? rows : [];
  };

  await Promise.all([
    ...SSE_ETFS.map(async (etf) => {
      const klines = await fetchSinaKline(`${etf.market}${etf.code}`);
      const map = new Map<string, number>();
      for (const row of klines) {
        const d = row.day || '';
        const c = Number(row.close) || 0;
        if (d && c > 0) map.set(d, c);
      }
      priceMap.set(etf.code, map);
      if (etf.code === '510300') {
        dates = klines
          .map((r) => r.day || '')
          .filter(Boolean)
          .slice(-(count + 1));
      }
    }),
    (async () => {
      const idxKlines = await fetchSinaKline('sh000300');
      for (let i = 1; i < idxKlines.length; i++) {
        const d = idxKlines[i].day || '';
        const prevC = Number(idxKlines[i - 1].close) || 0;
        const currC = Number(idxKlines[i].close) || 0;
        if (d && prevC > 0 && currC > 0) {
          hs300ChangeMap.set(
            d,
            Number((((currC - prevC) / prevC) * 100).toFixed(2))
          );
        }
      }
    })(),
  ]);

  return { dates, priceMap, hs300ChangeMap };
}

async function fetchSseSharesForDate(
  date: string
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const u = `https://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L&STAT_DATE=${date}&isPagination=true&pageHelp.pageSize=10000&pageHelp.pageNo=1&pageHelp.beginPage=1&pageHelp.cacheSize=1&pageHelp.endPage=1`;
    const res = await fetch(u, {
      cache: 'no-store',
      headers: {
        Referer: 'https://www.sse.com.cn/',
        'User-Agent': 'Mozilla/5.0',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return map;
    const json = await res.json();
    const rows: { SEC_CODE?: string; TOT_VOL?: string }[] = json?.result ?? [];
    for (const r of rows) {
      if (r.SEC_CODE && SSE_CODE_SET.has(r.SEC_CODE)) {
        const wanShares = Number(r.TOT_VOL) || 0;
        if (wanShares > 0) map.set(r.SEC_CODE, wanShares / 10000);
      }
    }
  } catch {
    // ignore
  }
  return map;
}

async function fetchSzseFallbackShare(
  code: string
): Promise<{ sharesYi: number; date: string }> {
  try {
    const res = await fetch(
      `https://fundmobapi.eastmoney.com/FundMNewApi/FundMNBasicInformation?FCODE=${code}&deviceid=123&plat=Android&product=EFund&version=6.5.5`,
      { cache: 'no-store', signal: AbortSignal.timeout(8_000) }
    );
    if (!res.ok) return { sharesYi: 0, date: '' };
    const json = await res.json();
    const sharesYi = Number(
      ((Number(json?.Datas?.FEGM) || 0) / 1e8).toFixed(2)
    );
    const date = String(json?.Datas?.FEGMRQ ?? '');
    return { sharesYi, date };
  } catch {
    return { sharesYi: 0, date: '' };
  }
}

async function fetchPingzhongMeta(code: string): Promise<{
  instRatioPct: number | null;
  instReportDate: string;
  qtrNetSubYiShares: number | null;
  qtrReportDate: string;
}> {
  try {
    const res = await fetch(
      `https://fund.eastmoney.com/pingzhongdata/${code}.js`,
      { cache: 'no-store', signal: AbortSignal.timeout(8_000) }
    );
    if (!res.ok) {
      return {
        instRatioPct: null,
        instReportDate: '',
        qtrNetSubYiShares: null,
        qtrReportDate: '',
      };
    }
    const text = await res.text();
    let instRatioPct: number | null = null;
    let instReportDate = '';
    const hsMatch = text.match(/Data_holderStructure\s*=\s*(\{[\s\S]*?\});/);
    if (hsMatch) {
      const hs = JSON.parse(hsMatch[1]);
      const cats: string[] = hs.categories ?? [];
      const instSeries = (hs.series ?? []).find(
        (s: { name: string }) => s.name === '机构持有比例'
      );
      if (cats.length && instSeries?.data?.length) {
        instReportDate = cats[cats.length - 1];
        instRatioPct = Number(instSeries.data[instSeries.data.length - 1]);
      }
    }

    let qtrNetSubYiShares: number | null = null;
    let qtrReportDate = '';
    const bsMatch = text.match(/Data_buySedemption\s*=\s*(\{[\s\S]*?\});/);
    if (bsMatch) {
      const bs = JSON.parse(bsMatch[1]);
      const cats: string[] = bs.categories ?? [];
      const buySeries = (bs.series ?? []).find(
        (s: { name: string }) => s.name === '期间申购'
      );
      const sellSeries = (bs.series ?? []).find(
        (s: { name: string }) => s.name === '期间赎回'
      );
      if (cats.length && buySeries?.data?.length && sellSeries?.data?.length) {
        const last = cats.length - 1;
        qtrReportDate = cats[last];
        const buy = Number(buySeries.data[last]) || 0;
        const sell = Number(sellSeries.data[last]) || 0;
        qtrNetSubYiShares = Number((buy - sell).toFixed(2));
      }
    }

    return { instRatioPct, instReportDate, qtrNetSubYiShares, qtrReportDate };
  } catch {
    return {
      instRatioPct: null,
      instReportDate: '',
      qtrNetSubYiShares: null,
      qtrReportDate: '',
    };
  }
}

async function handleGET() {
  await connection();
  const now = Date.now();
  if (now < sharesCache.expiresAt && sharesCache.payload) {
    return NextResponse.json(sharesCache.payload);
  }

  try {
    const { dates, priceMap, hs300ChangeMap } = await getRecentTradingDates(62);
    const diskCache = loadDailySharesDiskCache();
    let diskDirty = false;

    const shareByDate = new Map<string, Map<string, number>>();
    const datesToFetch: string[] = [];
    const recentTailSet = new Set(dates.slice(-2));

    for (const d of dates) {
      const cachedRow = diskCache[d];
      if (cachedRow && Object.keys(cachedRow).length >= 5 && !recentTailSet.has(d)) {
        const m = new Map<string, number>();
        for (const [k, v] of Object.entries(cachedRow)) {
          if (typeof v === 'number' && v > 0) m.set(k, v);
        }
        shareByDate.set(d, m);
      } else {
        datesToFetch.push(d);
      }
    }

    for (let i = 0; i < datesToFetch.length; i += 6) {
      const batch = datesToFetch.slice(i, i + 6);
      const resList = await Promise.all(
        batch.map((d) => fetchSseSharesForDate(d))
      );
      batch.forEach((d, idx) => {
        if (resList[idx].size > 0) {
          shareByDate.set(d, resList[idx]);
          diskCache[d] = Object.fromEntries(resList[idx].entries());
          diskDirty = true;
        } else if (diskCache[d]) {
          // Fallback to disk cache if SSE temporarily fails for latest date
          const m = new Map<string, number>();
          for (const [k, v] of Object.entries(diskCache[d])) {
            if (typeof v === 'number' && v > 0) m.set(k, v);
          }
          if (m.size > 0) shareByDate.set(d, m);
        }
      });
    }

    if (diskDirty) {
      saveDailySharesDiskCache(diskCache);
    }

    const validDates = dates.filter((d) => shareByDate.has(d));
    const dailyFlowBars: DailyNetFlowBar[] = [];

    for (let i = 1; i < validDates.length; i++) {
      const prevD = validDates[i - 1];
      const currD = validDates[i];
      const prevMap = shareByDate.get(prevD)!;
      const currMap = shareByDate.get(currD)!;

      let core300Yi = 0;
      let otherYi = 0;

      for (const etf of SSE_ETFS) {
        const pShare = prevMap.get(etf.code) ?? 0;
        const cShare = currMap.get(etf.code) ?? 0;
        if (pShare <= 0 || cShare <= 0) continue;
        const pPrice = priceMap.get(etf.code)?.get(prevD) ?? 0;
        const cPrice = priceMap.get(etf.code)?.get(currD) ?? 0;
        const price = cPrice > 0 ? cPrice : pPrice;
        if (price <= 0) continue;
        const ratio = cShare / pShare;
        const priceRatio = pPrice > 0 && cPrice > 0 ? cPrice / pPrice : 1;
        const likelySplit =
          (ratio > 1.85 && priceRatio < 0.65) ||
          (ratio < 0.52 && priceRatio > 1.55);
        if (likelySplit) continue;
        const deltaShareYi = cShare - pShare;
        const flowYi = deltaShareYi * price;
        if (etf.tier === '核心主力') core300Yi += flowYi;
        else otherYi += flowYi;
      }

      const netFlowYi = Number((core300Yi + otherYi).toFixed(2));
      const hs300ChangePct = hs300ChangeMap.get(currD) ?? 0;
      dailyFlowBars.push({
        date: currD,
        netFlowYi,
        core300Yi: Number(core300Yi.toFixed(2)),
        otherYi: Number(otherYi.toFixed(2)),
        hs300ChangePct,
        isDipBuy: hs300ChangePct < -0.2 && netFlowYi >= 15,
      });
    }

    const latestDate = validDates[validDates.length - 1] ?? '';
    const prevDate =
      validDates.length >= 2 ? validDates[validDates.length - 2] : '';

    const szseEtfs = NATIONAL_TEAM_ETFS.filter((e) => e.market === 'sz');
    const [pzList, szseShareList] = await Promise.all([
      Promise.all(NATIONAL_TEAM_ETFS.map((e) => fetchPingzhongMeta(e.code))),
      Promise.all(szseEtfs.map((e) => fetchSzseFallbackShare(e.code))),
    ]);

    const szseShareMap = new Map(
      szseEtfs.map((e, i) => [e.code, szseShareList[i]])
    );

    const snapshots: EtfShareSnapshot[] = NATIONAL_TEAM_ETFS.map((etf, idx) => {
      const pz = pzList[idx];
      if (etf.market === 'sz') {
        const sz = szseShareMap.get(etf.code);
        return {
          code: etf.code,
          name: etf.name,
          tier: etf.tier,
          latestDate: sz?.date || pz.qtrReportDate || '',
          latestSharesYi: sz?.sharesYi ?? 0,
          sharePeriodType: 'quarterly',
          dailyShareChangeYi: 0,
          dailyNetFlowYi: 0,
          instRatioPct: pz.instRatioPct,
          instReportDate: pz.instReportDate,
          qtrNetSubYiShares: pz.qtrNetSubYiShares,
          qtrReportDate: pz.qtrReportDate,
        };
      }

      const latestMap = shareByDate.get(latestDate);
      const prevMap = shareByDate.get(prevDate);
      const latestSharesYi = latestMap?.get(etf.code) ?? 0;
      const prevSharesYi = prevMap?.get(etf.code) ?? 0;
      const dailyShareChangeYi =
        latestSharesYi > 0 && prevSharesYi > 0
          ? Number((latestSharesYi - prevSharesYi).toFixed(2))
          : 0;
      const price = priceMap.get(etf.code)?.get(latestDate) ?? 0;
      const dailyNetFlowYi = Number((dailyShareChangeYi * price).toFixed(2));

      return {
        code: etf.code,
        name: etf.name,
        tier: etf.tier,
        latestDate,
        latestSharesYi: Number(latestSharesYi.toFixed(2)),
        sharePeriodType: 'daily',
        dailyShareChangeYi,
        dailyNetFlowYi,
        instRatioPct: pz.instRatioPct,
        instReportDate: pz.instReportDate,
        qtrNetSubYiShares: pz.qtrNetSubYiShares,
        qtrReportDate: pz.qtrReportDate,
      };
    });

    const latestTotalNetFlowYi =
      dailyFlowBars.length > 0
        ? dailyFlowBars[dailyFlowBars.length - 1].netFlowYi
        : 0;
    const period5dNetFlowYi = Number(
      dailyFlowBars
        .slice(-5)
        .reduce((s, b) => s + b.netFlowYi, 0)
        .toFixed(2)
    );
    const period10dNetFlowYi = Number(
      dailyFlowBars
        .slice(-10)
        .reduce((s, b) => s + b.netFlowYi, 0)
        .toFixed(2)
    );

    const payload: EtfSharesPayload = {
      updatedAt: new Date().toISOString(),
      latestDate,
      dailyFlowBars,
      snapshots,
      latestTotalNetFlowYi,
      period5dNetFlowYi,
      period10dNetFlowYi,
    };

    if (dailyFlowBars.length > 0) {
      sharesCache = { expiresAt: now + 15 * 60 * 1000, payload };
    }

    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '获取 ETF 份额数据失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
