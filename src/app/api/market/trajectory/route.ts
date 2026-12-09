import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextResponse } from 'next/server';
import {
  NATIONAL_TEAM_ETFS,
  OverlayIndexKey,
  TRAJECTORY_OVERLAY_INDICES,
} from '@/lib/constants';
import {
  isAShareTradingDay,
  timeToTradingProgress,
} from '@/lib/ashare-time';
import {
  fetchEtfDailyBars,
  fetchEtfMinuteTrends,
  getBeijingDateString,
  httpGetJsonWithRetry,
} from '@/lib/eastmoney-etf';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';

export interface DailyTrajectoryPoint {
  date: string;
  mainForceNetYi: number;
  cumMainForceYi: number;
  etfNetYi: number | null;
  cumEtfNetYi: number | null;
  indexCumPct?: Partial<Record<OverlayIndexKey, number>>;
  indexDayPct?: Partial<Record<OverlayIndexKey, number>>;
}

export interface IntradayBucketPoint {
  time: string;
  progress: number;
  etfTurnoverYi: number;
  isUpBar: boolean;
  cumEtfSignedYi: number;
  cumMainForceYi?: number;
  mainForceBarYi?: number;
  cumSuperLargeYi?: number;
  hs300Pct: number;
  etf510300Pct?: number;
  indexPct?: Partial<Record<OverlayIndexKey, number>>;
}

export interface IntradayAnalysisSummary {
  date: string;
  hasMainForceCurve: boolean;
  latestMainYi: number | null;
  shMainYi: number | null;
  szMainYi: number | null;
  superLargeYi: number | null;
  opening30mMainYi: number | null;
  morningMainYi: number | null;
  afternoonMainYi: number | null;
  tail30mMainYi: number | null;
  etfPulseYi: number | null;
  morningEtfPulseYi: number | null;
  afternoonEtfPulseYi: number | null;
  totalEtfTurnoverYi: number;
  etfPeakTime: string | null;
  etfPeakTurnoverYi: number;
  hs300Pct: number;
}

export interface TrajectoryPayload {
  updatedAt: string;
  dailyTrajectory: DailyTrajectoryPoint[];
  intradayTrajectory: IntradayBucketPoint[];
  intradaySummary?: IntradayAnalysisSummary | null;
}

const CORE_TRAJECTORY_ETFS = ['510300', '510310', '510050', '512100'];
const SSE_CODES = new Set(
  NATIONAL_TEAM_ETFS.filter((e) => e.market === 'sh').map((e) => e.code)
);

let trajCache: {
  expiresAt: number;
  daily: DailyTrajectoryPoint[];
} = {
  expiresAt: 0,
  daily: [],
};

// In-memory cache for settled historical SSE daily ETF share snapshots
const sseDailySharesCache = new Map<string, Map<string, number>>();

registerServerCacheClearer('api-market-trajectory', () => {
  trajCache = { expiresAt: 0, daily: [] };
  sseDailySharesCache.clear();
});

async function fetchJsonSafe<T>(url: string, headers?: Record<string, string>) {
  if (!headers) {
    return httpGetJsonWithRetry<T>(url, 2);
  }
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        ...headers,
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function getDailyTrajectory(
  liveTodayMain?: { date: string; mainYi: number } | null
): Promise<DailyTrajectoryPoint[]> {
  const now = Date.now();
  if (now < trajCache.expiresAt && trajCache.daily.length > 0) {
    if (
      liveTodayMain?.date &&
      Number.isFinite(liveTodayMain.mainYi) &&
      trajCache.daily[trajCache.daily.length - 1]?.date === liveTodayMain.date
    ) {
      const next = [...trajCache.daily];
      next[next.length - 1] = {
        ...next[next.length - 1],
        mainForceNetYi: Number(liveTodayMain.mainYi.toFixed(1)),
      };
      return next;
    }
    return trajCache.daily;
  }

  const sseCodesArr = Array.from(SSE_CODES);

  // 1. Fetch 40d SH + SZ main force daily net flow & all SSE ETF daily closes in parallel
  const [shFlow, szFlow, ...sseBarsList] = await Promise.all([
    fetchJsonSafe<{ data?: { klines?: string[] } }>(
      'http://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=40&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=1.000001'
    ),
    fetchJsonSafe<{ data?: { klines?: string[] } }>(
      'http://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=40&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=0.399001'
    ),
    ...sseCodesArr.map((code) => fetchEtfDailyBars(`sh${code}`, 48)),
  ]);

  const mainByDate = new Map<string, number>();
  for (const row of shFlow?.data?.klines ?? []) {
    const p = row.split(',');
    const d = p[0];
    const netYi = (Number(p[1]) || 0) / 1e8;
    if (d) mainByDate.set(d, (mainByDate.get(d) ?? 0) + netYi);
  }
  for (const row of szFlow?.data?.klines ?? []) {
    const p = row.split(',');
    const d = p[0];
    const netYi = (Number(p[1]) || 0) / 1e8;
    if (d) mainByDate.set(d, (mainByDate.get(d) ?? 0) + netYi);
  }
  if (
    liveTodayMain &&
    liveTodayMain.date &&
    Number.isFinite(liveTodayMain.mainYi) &&
    !mainByDate.has(liveTodayMain.date)
  ) {
    mainByDate.set(liveTodayMain.date, liveTodayMain.mainYi);
  }

  // 2. Map exact daily closing prices per SSE ETF & fetch official SSE daily shares for all 20 trading days (+ baseline day)
  const etfPriceByCode = new Map<string, Map<string, number>>();
  sseCodesArr.forEach((code, idx) => {
    const m = new Map<string, number>();
    for (const bar of sseBarsList[idx] ?? []) {
      if (bar.date && bar.close > 0) m.set(bar.date, bar.close);
    }
    etfPriceByCode.set(code, m);
  });

  const base300Map = etfPriceByCode.get('510300') ?? new Map<string, number>();
  const all300Dates = Array.from(base300Map.keys()).sort();
  const mainDates = Array.from(mainByDate.keys()).sort();
  const datePool = Array.from(
    new Set([...all300Dates.slice(-40), ...mainDates])
  )
    .sort()
    .slice(-40);
  const earliestPlotDate = datePool[0] ?? '';
  const prevBaselineDate = earliestPlotDate
    ? all300Dates.filter((d) => d < earliestPlotDate).pop()
    : undefined;
  const dates = prevBaselineDate
    ? [prevBaselineDate, ...datePool]
    : all300Dates.slice(-41);

  const sseShares = new Map<string, Map<string, number>>();
  const missingSseDates: string[] = [];
  for (const d of dates) {
    const cachedDay = sseDailySharesCache.get(d);
    if (cachedDay && cachedDay.size > 0) {
      sseShares.set(d, cachedDay);
    } else {
      missingSseDates.push(d);
    }
  }

  for (let i = 0; i < missingSseDates.length; i += 6) {
    const batch = missingSseDates.slice(i, i + 6);
    const list = await Promise.all(
      batch.map((d) =>
        fetchJsonSafe<{ result?: { SEC_CODE?: string; TOT_VOL?: string }[] }>(
          `https://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L&STAT_DATE=${d}&isPagination=true&pageHelp.pageSize=10000&pageHelp.pageNo=1&pageHelp.beginPage=1&pageHelp.cacheSize=1&pageHelp.endPage=1`,
          { Referer: 'https://www.sse.com.cn/' }
        )
      )
    );
    batch.forEach((d, idx) => {
      const rows = list[idx]?.result ?? [];
      if (rows.length > 0) {
        const m = new Map<string, number>();
        for (const r of rows) {
          if (r.SEC_CODE && SSE_CODES.has(r.SEC_CODE)) {
            m.set(r.SEC_CODE, (Number(r.TOT_VOL) || 0) / 10000);
          }
        }
        if (m.size > 0) {
          sseShares.set(d, m);
          sseDailySharesCache.set(d, m);
        }
      }
    });
  }

  const etfNetByDate = new Map<string, number>();
  const validShareDates = dates.filter((d) => sseShares.has(d));
  for (let i = 1; i < validShareDates.length; i++) {
    const prevD = validShareDates[i - 1];
    const currD = validShareDates[i];
    const prevM = sseShares.get(prevD)!;
    const currM = sseShares.get(currD)!;
    let sumYi = 0;
    for (const code of SSE_CODES) {
      const p = prevM.get(code) ?? 0;
      const c = currM.get(code) ?? 0;
      if (p > 0 && c > 0) {
        const codePrices = etfPriceByCode.get(code);
        const currPrice = codePrices?.get(currD) ?? codePrices?.get(prevD) ?? 0;
        const prevPrice = codePrices?.get(prevD) ?? currPrice;
        if (currPrice <= 0) continue;
        // Skip structural split distortions (>1.85x or <0.52x with matching price drop/jump)
        const ratio = c / p;
        const priceRatio = prevPrice > 0 ? currPrice / prevPrice : 1;
        const likelySplit =
          (ratio > 1.85 && priceRatio < 0.65) ||
          (ratio < 0.52 && priceRatio > 1.55);
        if (!likelySplit) {
          sumYi += (c - p) * currPrice;
        }
      }
    }
    etfNetByDate.set(currD, Number(sumYi.toFixed(2)));
  }

  // 3. Fetch 48-day bars for 6 benchmark indices to compute daily & cumulative %
  const idxBarList = await Promise.all(
    TRAJECTORY_OVERLAY_INDICES.map((meta) => fetchEtfDailyBars(meta.symbol, 48))
  );
  const idxCloseByKey = new Map<
    OverlayIndexKey,
    Map<string, { close: number; changePct: number }>
  >();
  TRAJECTORY_OVERLAY_INDICES.forEach((meta, i) => {
    const m = new Map<string, { close: number; changePct: number }>();
    for (const b of idxBarList[i]) {
      m.set(b.date, { close: b.close, changePct: b.changePct });
    }
    idxCloseByKey.set(meta.key, m);
  });

  const allDates = datePool;
  const baseIdxClose = new Map<OverlayIndexKey, number>();
  for (const meta of TRAJECTORY_OVERLAY_INDICES) {
    const m = idxCloseByKey.get(meta.key)!;
    for (const d of allDates) {
      const c = m.get(d)?.close ?? 0;
      if (c > 0) {
        baseIdxClose.set(meta.key, c);
        break;
      }
    }
  }

  let cumMain = 0;
  let cumEtf = 0;
  let hasEtf = false;

  const daily: DailyTrajectoryPoint[] = allDates.map((d) => {
    const mainForceNetYi = Number((mainByDate.get(d) ?? 0).toFixed(2));
    cumMain = Number((cumMain + mainForceNetYi).toFixed(2));

    const etfVal = etfNetByDate.has(d) ? etfNetByDate.get(d)! : null;
    if (etfVal !== null) {
      hasEtf = true;
      cumEtf = Number((cumEtf + etfVal).toFixed(2));
    }

    const indexCumPct: Partial<Record<OverlayIndexKey, number>> = {};
    const indexDayPct: Partial<Record<OverlayIndexKey, number>> = {};
    for (const meta of TRAJECTORY_OVERLAY_INDICES) {
      const info = idxCloseByKey.get(meta.key)?.get(d);
      const baseC = baseIdxClose.get(meta.key) ?? 0;
      if (info && info.close > 0 && baseC > 0) {
        indexCumPct[meta.key] = Number(
          (((info.close - baseC) / baseC) * 100).toFixed(2)
        );
        indexDayPct[meta.key] = info.changePct;
      }
    }

    return {
      date: d,
      mainForceNetYi,
      cumMainForceYi: cumMain,
      etfNetYi: etfVal,
      cumEtfNetYi: hasEtf ? cumEtf : null,
      indexCumPct,
      indexDayPct,
    };
  });

  if (daily.length > 0) {
    trajCache = { expiresAt: now + 10 * 60 * 1000, daily };
  }
  return daily;
}

function parseIntradayMainFlowBuckets(
  klines: string[] | undefined,
  requireToday: boolean,
  todayStr: string
): {
  date: string | null;
  buckets: Map<string, { mainYi: number; superYi: number }>;
} {
  const buckets = new Map<string, { mainYi: number; superYi: number }>();
  let actualDate: string | null = null;
  for (const row of klines ?? []) {
    const p = row.split(',');
    const dt = p[0] || '';
    const rowDate = dt.slice(0, 10);
    if (!rowDate) continue;
    if (requireToday && rowDate !== todayStr) continue;
    actualDate = rowDate;
    const hhmm = (dt.split(' ')[1] || '').replace(':', '');
    if (!hhmm || hhmm.length < 4) continue;
    const totalMins = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(2, 4));
    const bucketMins = Math.ceil(totalMins / 5) * 5;
    const bKey = `${String(Math.floor(bucketMins / 60)).padStart(2, '0')}${String(
      bucketMins % 60
    ).padStart(2, '0')}`;
    const mainYi = (Number(p[1]) || 0) / 1e8;
    const superYi = (Number(p[5]) || 0) / 1e8;
    buckets.set(bKey, { mainYi, superYi });
  }
  return { date: actualDate, buckets };
}

async function getIntradayTrajectory(): Promise<{
  points: IntradayBucketPoint[];
  summary: IntradayAnalysisSummary | null;
}> {
  const todayStr = getBeijingDateString();
  const requireToday = isAShareTradingDay();
  const [idxTrends, shMainRes, szMainRes, ...etfTrends] = await Promise.all([
    fetchJsonSafe<{ data?: { preClose?: number; trends?: string[] } }>(
      'http://push2his.eastmoney.com/api/qt/stock/trends2/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58&iscr=0&ndays=1&secid=1.000300'
    ),
    fetchJsonSafe<{ data?: { klines?: string[] } }>(
      'http://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=0&klt=1&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=1.000001'
    ),
    fetchJsonSafe<{ data?: { klines?: string[] } }>(
      'http://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=0&klt=1&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=0.399001'
    ),
    ...CORE_TRAJECTORY_ETFS.map((code) =>
      fetchJsonSafe<{ data?: { preClose?: number; trends?: string[] } }>(
        `http://push2his.eastmoney.com/api/qt/stock/trends2/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58&iscr=0&ndays=1&secid=1.${code}`
      )
    ),
  ]);

  const shParsed = parseIntradayMainFlowBuckets(
    shMainRes?.data?.klines,
    requireToday,
    todayStr
  );
  const szParsed = parseIntradayMainFlowBuckets(
    szMainRes?.data?.klines,
    requireToday,
    todayStr
  );

  const idxPreClose = Number(idxTrends?.data?.preClose) || 0;
  const idxMap = new Map<string, number>();
  let hasStaleOnly = false;
  for (const row of idxTrends?.data?.trends ?? []) {
    const p = row.split(',');
    const rowDate = (p[0] || '').slice(0, 10);
    if (requireToday && rowDate && rowDate !== todayStr) {
      hasStaleOnly = true;
      continue;
    }
    const hhmm = ((p[0] || '').split(' ')[1] || '').replace(':', '');
    const price = Number(p[2]) || Number(p[1]) || 0;
    if (hhmm && price > 0 && idxPreClose > 0) {
      idxMap.set(
        hhmm,
        Number((((price - idxPreClose) / idxPreClose) * 100).toFixed(2))
      );
    }
  }

  // Group ETF minute bars into 5-minute buckets along 09:30 -> 15:00
  const bucketMap = new Map<
    string,
    { turnoverYi: number; signedYi: number; progress: number }
  >();

  for (const etfRes of etfTrends) {
    const rows = etfRes?.data?.trends ?? [];
    let prevPrice = Number(etfRes?.data?.preClose) || 0;
    for (const row of rows) {
      const p = row.split(',');
      const rowDate = (p[0] || '').slice(0, 10);
      if (requireToday && rowDate && rowDate !== todayStr) {
        hasStaleOnly = true;
        continue;
      }
      const hhmm = ((p[0] || '').split(' ')[1] || '').replace(':', '');
      const price = Number(p[2]) || Number(p[1]) || 0;
      const turnoverYi = (Number(p[6]) || 0) / 1e8;
      if (!hhmm || hhmm.length < 4) continue;

      const hh = Number(hhmm.slice(0, 2));
      const mm = Number(hhmm.slice(2, 4));
      const totalMins = hh * 60 + mm;
      const bucketMins = Math.ceil(totalMins / 5) * 5;
      const bHh = String(Math.floor(bucketMins / 60)).padStart(2, '0');
      const bMm = String(bucketMins % 60).padStart(2, '0');
      const bKey = `${bHh}${bMm}`;

      const entry = bucketMap.get(bKey) ?? {
        turnoverYi: 0,
        signedYi: 0,
        progress: timeToTradingProgress(bKey),
      };
      entry.turnoverYi += turnoverYi;
      entry.signedYi += price >= prevPrice ? turnoverYi : -turnoverYi;
      bucketMap.set(bKey, entry);
      if (price > 0) prevPrice = price;
    }
  }

  // Fallback to Sina 5-minute Klines when Eastmoney trends2 drops connections
  if (bucketMap.size === 0 && !hasStaleOnly) {
    const [sinaIdx, ...sinaEtfs] = await Promise.all([
      fetchJsonSafe<{ day?: string; close?: string }[]>(
        'http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh000300&scale=5&ma=no&datalen=55'
      ),
      ...CORE_TRAJECTORY_ETFS.map((code) =>
        fetchJsonSafe<{ day?: string; close?: string; volume?: string }[]>(
          `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh${code}&scale=5&ma=no&datalen=55`
        )
      ),
    ]);

    if (Array.isArray(sinaIdx) && sinaIdx.length > 0) {
      const latestDate = String(sinaIdx[sinaIdx.length - 1].day || '').slice(
        0,
        10
      );
      if (requireToday && latestDate !== todayStr) {
        return { points: [], summary: null };
      }
      let baseIdxClose = Number(sinaIdx[0].close) || 0;
      const idxDaily = await fetchEtfDailyBars('sh000300', 5);
      const prevIdxBar = idxDaily.findLast((b) => b.date < latestDate);
      if (prevIdxBar && prevIdxBar.close > 0) {
        baseIdxClose = prevIdxBar.close;
      }

      for (const r of sinaIdx) {
        const ds = String(r.day || '');
        if (!ds.startsWith(latestDate)) continue;
        const hhmm = ds.slice(11, 16).replace(':', '');
        const c = Number(r.close) || 0;
        if (hhmm && c > 0 && baseIdxClose > 0) {
          idxMap.set(
            hhmm,
            Number((((c - baseIdxClose) / baseIdxClose) * 100).toFixed(2))
          );
        }
      }

      for (const rows of sinaEtfs) {
        if (!Array.isArray(rows) || rows.length === 0) continue;
        let prevPrice = 0;
        for (const r of rows) {
          const ds = String(r.day || '');
          const c = Number(r.close) || 0;
          if (!ds.startsWith(latestDate)) {
            if (c > 0) prevPrice = c;
            continue;
          }
          const hhmm = ds.slice(11, 16).replace(':', '');
          const volShares = Number(r.volume) || 0;
          const turnoverYi = (c * volShares) / 1e8;
          if (!hhmm || c <= 0) continue;
          if (prevPrice <= 0) prevPrice = c;

          const entry = bucketMap.get(hhmm) ?? {
            turnoverYi: 0,
            signedYi: 0,
            progress: timeToTradingProgress(hhmm),
          };
          entry.turnoverYi += turnoverYi;
          entry.signedYi += c >= prevPrice ? turnoverYi : -turnoverYi;
          bucketMap.set(hhmm, entry);
          prevPrice = c;
        }
      }
    }
  }

  // Fetch intraday minute series for all 6 overlay indices + 510300 ETF in parallel
  const [overlayTrendList, etf510300Trend] = await Promise.all([
    Promise.all(
      TRAJECTORY_OVERLAY_INDICES.map((meta) => fetchEtfMinuteTrends(meta.symbol))
    ),
    fetchEtfMinuteTrends('sh510300'),
  ]);
  const etf510300Map = new Map<string, number>();
  if (etf510300Trend.prevClose > 0) {
    for (const pt of etf510300Trend.points) {
      if (pt.price > 0) {
        etf510300Map.set(
          pt.time,
          Number(
            (
              ((pt.price - etf510300Trend.prevClose) / etf510300Trend.prevClose) *
              100
            ).toFixed(2)
          )
        );
      }
    }
  }
  const overlayMapByKey = new Map<OverlayIndexKey, Map<string, number>>();
  TRAJECTORY_OVERLAY_INDICES.forEach((meta, i) => {
    const { prevClose, points } = overlayTrendList[i];
    const m = new Map<string, number>();
    if (prevClose > 0) {
      for (const pt of points) {
        if (pt.price > 0) {
          m.set(
            pt.time,
            Number((((pt.price - prevClose) / prevClose) * 100).toFixed(2))
          );
        }
      }
    }
    overlayMapByKey.set(meta.key, m);
  });

  const etf510300Keys = Array.from(etf510300Map.keys()).sort();
  const keys = Array.from(bucketMap.keys()).sort();
  const mainKeys = Array.from(
    new Set([...shParsed.buckets.keys(), ...szParsed.buckets.keys()])
  ).sort();
  const hasMainForceCurve = mainKeys.length > 0;

  let curShMain = 0;
  let curSzMain = 0;
  let curShSuper = 0;
  let curSzSuper = 0;
  const combinedMainMap = new Map<
    string,
    { cumMainYi: number; cumSuperYi: number; shYi: number; szYi: number }
  >();
  for (const mk of mainKeys) {
    const shV = shParsed.buckets.get(mk);
    const szV = szParsed.buckets.get(mk);
    if (shV) {
      curShMain = shV.mainYi;
      curShSuper = shV.superYi;
    }
    if (szV) {
      curSzMain = szV.mainYi;
      curSzSuper = szV.superYi;
    }
    combinedMainMap.set(mk, {
      cumMainYi: Number((curShMain + curSzMain).toFixed(2)),
      cumSuperYi: Number((curShSuper + curSzSuper).toFixed(2)),
      shYi: Number(curShMain.toFixed(2)),
      szYi: Number(curSzMain.toFixed(2)),
    });
  }

  let cumSigned = 0;
  let prevMainCum: number | null = null;
  const points: IntradayBucketPoint[] = keys.map((k) => {
    const b = bucketMap.get(k)!;
    cumSigned += b.signedYi;
    // Find nearest index %
    let hs300Pct = idxMap.get(k) ?? 0;
    if (!idxMap.has(k) && idxMap.size > 0) {
      const idxKeys = Array.from(idxMap.keys()).sort();
      const nearest = idxKeys.filter((ik) => ik <= k).pop() ?? idxKeys[0];
      hs300Pct = idxMap.get(nearest) ?? 0;
    }

    let etf510300Pct: number | undefined;
    if (etf510300Map.size > 0) {
      if (etf510300Map.has(k)) {
        etf510300Pct = etf510300Map.get(k);
      } else {
        const nearest = etf510300Keys.filter((ik) => ik <= k).pop() ?? etf510300Keys[0];
        etf510300Pct = etf510300Map.get(nearest);
      }
    }

    const indexPct: Partial<Record<OverlayIndexKey, number>> = {};
    for (const meta of TRAJECTORY_OVERLAY_INDICES) {
      const m = overlayMapByKey.get(meta.key);
      if (m && m.size > 0) {
        if (m.has(k)) {
          indexPct[meta.key] = m.get(k)!;
        } else {
          const allK = Array.from(m.keys()).sort();
          const nearest = allK.filter((ik) => ik <= k).pop() ?? allK[0];
          indexPct[meta.key] = m.get(nearest) ?? 0;
        }
      }
    }
    if (indexPct.hs300 === undefined && hs300Pct !== 0) {
      indexPct.hs300 = hs300Pct;
    }

    let cumMainForceYi: number | undefined;
    let mainForceBarYi: number | undefined;
    let cumSuperLargeYi: number | undefined;
    if (hasMainForceCurve) {
      const nearestMainKey =
        mainKeys.filter((mk) => mk <= k).pop() ?? mainKeys[0];
      const mainSnap = combinedMainMap.get(nearestMainKey);
      if (mainSnap) {
        cumMainForceYi = mainSnap.cumMainYi;
        cumSuperLargeYi = mainSnap.cumSuperYi;
        mainForceBarYi = Number(
          (
            cumMainForceYi - (prevMainCum !== null ? prevMainCum : 0)
          ).toFixed(2)
        );
        prevMainCum = cumMainForceYi;
      }
    }

    return {
      time: `${k.slice(0, 2)}:${k.slice(2, 4)}`,
      progress: b.progress,
      etfTurnoverYi: Number(b.turnoverYi.toFixed(2)),
      isUpBar: b.signedYi >= 0,
      cumEtfSignedYi: Number(cumSigned.toFixed(2)),
      cumMainForceYi,
      mainForceBarYi,
      cumSuperLargeYi,
      hs300Pct,
      etf510300Pct,
      indexPct,
    };
  });

  if (points.length === 0 && !hasMainForceCurve) {
    return { points: [], summary: null };
  }

  const lastMainKey = mainKeys[mainKeys.length - 1];
  const lastMainSnap = lastMainKey ? combinedMainMap.get(lastMainKey) : undefined;
  const findMainAtOrBefore = (hhmm: string): number | null => {
    if (!hasMainForceCurve) return null;
    const mk = mainKeys.filter((x) => x <= hhmm).pop();
    return mk ? combinedMainMap.get(mk)?.cumMainYi ?? null : null;
  };
  const morningMainYi = findMainAtOrBefore('1130');
  const opening30mMainYi = findMainAtOrBefore('1000');
  const mainAt1430 = findMainAtOrBefore('1430');
  const latestMainYi = lastMainSnap?.cumMainYi ?? null;
  const hasAfternoonMain =
    hasMainForceCurve && mainKeys.some((x) => x > '1200');
  const hasTailMain = hasMainForceCurve && mainKeys.some((x) => x > '1430');

  const morningEtfPts = points.filter((p) => p.time <= '11:30');
  const morningEtfPulseYi =
    morningEtfPts.length > 0
      ? morningEtfPts[morningEtfPts.length - 1].cumEtfSignedYi
      : null;
  const lastPt = points[points.length - 1];
  const hasAfternoonEtf = points.some((p) => p.time > '12:00');
  let peakPt: IntradayBucketPoint | null = null;
  let totalEtfTurnoverYi = 0;
  for (const pt of points) {
    totalEtfTurnoverYi += pt.etfTurnoverYi;
    if (!peakPt || pt.etfTurnoverYi > peakPt.etfTurnoverYi) {
      peakPt = pt;
    }
  }

  const summary: IntradayAnalysisSummary = {
    date: shParsed.date ?? szParsed.date ?? todayStr,
    hasMainForceCurve,
    latestMainYi,
    shMainYi: lastMainSnap?.shYi ?? null,
    szMainYi: lastMainSnap?.szYi ?? null,
    superLargeYi: lastMainSnap?.cumSuperYi ?? null,
    opening30mMainYi,
    morningMainYi,
    afternoonMainYi:
      hasAfternoonMain && latestMainYi !== null && morningMainYi !== null
        ? Number((latestMainYi - morningMainYi).toFixed(2))
        : null,
    tail30mMainYi:
      hasTailMain && latestMainYi !== null && mainAt1430 !== null
        ? Number((latestMainYi - mainAt1430).toFixed(2))
        : null,
    etfPulseYi: lastPt ? lastPt.cumEtfSignedYi : null,
    morningEtfPulseYi,
    afternoonEtfPulseYi:
      hasAfternoonEtf && lastPt && morningEtfPulseYi !== null
        ? Number((lastPt.cumEtfSignedYi - morningEtfPulseYi).toFixed(2))
        : null,
    totalEtfTurnoverYi: Number(totalEtfTurnoverYi.toFixed(2)),
    etfPeakTime: peakPt?.time ?? null,
    etfPeakTurnoverYi: peakPt?.etfTurnoverYi ?? 0,
    hs300Pct: lastPt?.hs300Pct ?? 0,
  };

  return { points, summary };
}

async function handleGET() {
  await connection();
  try {
    const intraday = await getIntradayTrajectory();
    const liveTodayMain =
      intraday.summary?.latestMainYi !== null &&
      intraday.summary?.latestMainYi !== undefined
        ? {
            date: intraday.summary.date,
            mainYi: intraday.summary.latestMainYi,
          }
        : null;
    const dailyTrajectory = await getDailyTrajectory(liveTodayMain);

    return NextResponse.json({
      updatedAt: new Date().toISOString(),
      dailyTrajectory,
      intradayTrajectory: intraday.points,
      intradaySummary: intraday.summary,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '资金走向获取失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
