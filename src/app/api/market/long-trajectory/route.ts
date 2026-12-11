import { withTenantRoute } from '@/lib/tenant-route';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { connection, NextResponse } from 'next/server';
import {
  NATIONAL_TEAM_ETFS,
  OverlayIndexKey,
  TRAJECTORY_OVERLAY_INDICES,
} from '@/lib/constants';
import { fetchEtfWeeklyBars } from '@/lib/eastmoney-etf';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';

export interface WeeklyTrajectoryPoint {
  date: string;
  weeklyNetYi: number;
  cumNetYi: number;
  totalSharesYi: number;
  totalMvYi: number;
  hs300Close: number;
  hs300ReturnPct: number;
  cumMainForceYi: number | null;
  indexReturnPct?: Partial<Record<OverlayIndexKey, number>>;
}

export interface QuarterlyScalePoint {
  quarter: string;
  netSubYiShares: number;
  totalSharesYi: number;
  totalMvYi: number;
  core300NetSubYiShares: number;
}

export interface HorizonSummary {
  horizon: '3m' | '6m' | '1y' | '2y' | '3y' | '10y';
  label: string;
  startDate: string;
  endDate: string;
  totalNetFlowYi: number;
  startMvYi: number;
  endMvYi: number;
  hs300ReturnPct: number;
  stance: '加仓周期' | '减仓周期' | '调仓均衡';
  points: WeeklyTrajectoryPoint[];
}

export interface MainForcePeriodSummary {
  startDate: string;
  endDate: string;
  tradingDaysCount: number;
  net6mYi: number;
  net3mYi: number;
}

export interface LongTrajectoryPayload {
  updatedAt: string;
  horizons: {
    '3m': HorizonSummary;
    '6m': HorizonSummary;
    '1y': HorizonSummary;
    '2y': HorizonSummary;
    '3y': HorizonSummary;
    '10y': HorizonSummary;
  };
  quarterlyScale: QuarterlyScalePoint[];
  mainForceSummary: MainForcePeriodSummary;
}

const SSE_ETFS = NATIONAL_TEAM_ETFS.filter((e) => e.market === 'sh');
const SSE_CODE_SET = new Set(SSE_ETFS.map((e) => e.code));
const CORE_CODES = new Set(['510300', '510310', '159919', '510330', '510050']);

const DATA_DIR = path.join(process.cwd(), 'data');
const SSE_CACHE_PATH = path.join(DATA_DIR, 'sse-shares-history.json');
const GMBD_CACHE_PATH = path.join(DATA_DIR, 'etf-quarterly-gmbd-v2.json');

let memPayloadCache: {
  expiresAt: number;
  payload: LongTrajectoryPayload | null;
} = {
  expiresAt: 0,
  payload: null,
};

registerServerCacheClearer('api-market-long-trajectory', () => {
  memPayloadCache = { expiresAt: 0, payload: null };
});

function httpGetJson<T>(url: string): Promise<T | null> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 9000 }, (res) => {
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

async function fetchJsonHeaders<T>(
  url: string,
  headers?: Record<string, string>
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        ...headers,
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function getIsoWeekKey(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function readSseDiskCache(): Record<string, Record<string, number>> {
  try {
    if (!fs.existsSync(SSE_CACHE_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(SSE_CACHE_PATH, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSseDiskCache(cache: Record<string, Record<string, number>>): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SSE_CACHE_PATH, JSON.stringify(cache), 'utf-8');
  } catch {
    // ignore
  }
}

interface RawGmbdRow {
  quarter: string;
  netSubYiShares: number;
  sharesYi: number;
  mvYi: number;
}

async function fetchQuarterlyGmbd(code: string): Promise<RawGmbdRow[]> {
  try {
    const res = await fetch(
      `https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=gmbd&code=${code}`,
      {
        cache: 'no-store',
        headers: {
          Referer: 'https://fundf10.eastmoney.com/',
          'User-Agent': 'Mozilla/5.0',
        },
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (!res.ok) return [];
    const text = await res.text();
    const regex =
      /<tr><td>(\d{4}-\d{2}-\d{2})<\/td><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td>/g;
    const rows: RawGmbdRow[] = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const quarter = match[1];
      // Standard quarter ends only (03-31, 06-30, 09-30, 12-31)
      if (!/-(03-31|06-30|09-30|12-31)$/.test(quarter)) continue;
      const parseNum = (s: string) => {
        const clean = s.replace(/,/g, '').trim();
        const n = Number(clean);
        return Number.isFinite(n) ? n : 0;
      };
      const sub = parseNum(match[2]);
      const red = parseNum(match[3]);
      const sharesYi = parseNum(match[4]);
      const mvYi = parseNum(match[5]);
      rows.push({
        quarter,
        netSubYiShares: Number((sub - red).toFixed(2)),
        sharesYi,
        mvYi,
      });
      if (rows.length >= 44) break;
    }
    return rows;
  } catch {
    return [];
  }
}

async function getQuarterlyScale(): Promise<QuarterlyScalePoint[]> {
  try {
    if (fs.existsSync(GMBD_CACHE_PATH)) {
      const stat = fs.statSync(GMBD_CACHE_PATH);
      if (Date.now() - stat.mtimeMs < 6 * 3600 * 1000) {
        const cached = JSON.parse(fs.readFileSync(GMBD_CACHE_PATH, 'utf-8'));
        if (Array.isArray(cached) && cached.length > 0) return cached;
      }
    }
  } catch {
    // ignore
  }

  const perEtf = await Promise.all(
    NATIONAL_TEAM_ETFS.map(async (etf) => ({
      code: etf.code,
      rows: await fetchQuarterlyGmbd(etf.code),
    }))
  );

  const byQuarter = new Map<
    string,
    { netSub: number; shares: number; mv: number; coreNetSub: number }
  >();

  for (const entry of perEtf) {
    const isCore = CORE_CODES.has(entry.code);
    for (const r of entry.rows) {
      const cur = byQuarter.get(r.quarter) ?? {
        netSub: 0,
        shares: 0,
        mv: 0,
        coreNetSub: 0,
      };
      cur.netSub += r.netSubYiShares;
      cur.shares += r.sharesYi;
      cur.mv += r.mvYi;
      if (isCore) cur.coreNetSub += r.netSubYiShares;
      byQuarter.set(r.quarter, cur);
    }
  }

  const list: QuarterlyScalePoint[] = Array.from(byQuarter.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-42)
    .map(([quarter, v]) => ({
      quarter,
      netSubYiShares: Number(v.netSub.toFixed(1)),
      totalSharesYi: Number(v.shares.toFixed(1)),
      totalMvYi: Number(v.mv.toFixed(1)),
      core300NetSubYiShares: Number(v.coreNetSub.toFixed(1)),
    }));

  if (list.length > 0) {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(GMBD_CACHE_PATH, JSON.stringify(list), 'utf-8');
    } catch {
      // ignore
    }
  }
  return list;
}

async function handleGET() {
  await connection();

  try {
    const now = Date.now();
    if (now < memPayloadCache.expiresAt && memPayloadCache.payload) {
      return NextResponse.json(memPayloadCache.payload);
    }

    // 1. Fetch ~2 years (500 trading days) of 6 benchmark indices + 9 SSE ETFs + ~6M main force flow
    const [shFlow, szFlow, overlayIdxRaws, etfKlines] = await Promise.all([
      fetchJsonHeaders<{ data?: { klines?: string[] } }>(
        'http://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=150&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=1.000001'
      ),
      fetchJsonHeaders<{ data?: { klines?: string[] } }>(
        'http://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=150&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&secid=0.399001'
      ),
      Promise.all(
        TRAJECTORY_OVERLAY_INDICES.map((meta) =>
          httpGetJson<{ day?: string; close?: string }[]>(
            `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${meta.symbol}&scale=240&ma=no&datalen=500`
          )
        )
      ),
      Promise.all(
        SSE_ETFS.map((etf) =>
          httpGetJson<{ day?: string; close?: string }[]>(
            `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${etf.market}${etf.code}&scale=240&ma=no&datalen=500`
          )
        )
      ),
    ]);

    const overlayCloseMaps = new Map<OverlayIndexKey, Map<string, number>>();
    TRAJECTORY_OVERLAY_INDICES.forEach((meta, idx) => {
      const m = new Map<string, number>();
      const rows = overlayIdxRaws[idx];
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const d = r.day || '';
          const c = Number(r.close) || 0;
          if (d && c > 0) m.set(d, c);
        }
      }
      overlayCloseMaps.set(meta.key, m);
    });

    const hs300CloseMap = overlayCloseMaps.get('hs300') ?? new Map<string, number>();
    const shIdxRows = overlayIdxRaws[0];
    const allDates: string[] = [];
    if (Array.isArray(shIdxRows)) {
      for (const r of shIdxRows) {
        const d = r.day || '';
        const c = Number(r.close) || 0;
        if (d && c > 0) allDates.push(d);
      }
    }

    const etfPriceMap = new Map<string, Map<string, number>>();
    SSE_ETFS.forEach((etf, idx) => {
      const m = new Map<string, number>();
      const rows = etfKlines[idx];
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const d = r.day || '';
          const c = Number(r.close) || 0;
          if (d && c > 0) m.set(d, c);
        }
      }
      etfPriceMap.set(etf.code, m);
    });

    // Cumulative main force flow map (covers recent ~6 months)
    const dailyMainMap = new Map<string, number>();
    for (const row of shFlow?.data?.klines ?? []) {
      const p = row.split(',');
      if (p[0]) dailyMainMap.set(p[0], (dailyMainMap.get(p[0]) ?? 0) + (Number(p[1]) || 0) / 1e8);
    }
    for (const row of szFlow?.data?.klines ?? []) {
      const p = row.split(',');
      if (p[0]) dailyMainMap.set(p[0], (dailyMainMap.get(p[0]) ?? 0) + (Number(p[1]) || 0) / 1e8);
    }

    // Group trading days into weekly checkpoints (last trading day of each week)
    const weekMap = new Map<string, string>();
    for (const d of allDates) {
      weekMap.set(getIsoWeekKey(d), d);
    }
    const weeklyDates = Array.from(weekMap.values()).sort();

    // 2. Load & increment SSE weekly shares disk cache
    const diskCache = readSseDiskCache();
    const missingDates = weeklyDates.filter((d) => !diskCache[d]);
    let cacheDirty = false;

    for (let i = 0; i < missingDates.length; i += 10) {
      const batch = missingDates.slice(i, i + 10);
      const responses = await Promise.all(
        batch.map((d) =>
          fetchJsonHeaders<{ result?: { SEC_CODE?: string; TOT_VOL?: string }[] }>(
            `https://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L&STAT_DATE=${d}&isPagination=true&pageHelp.pageSize=10000&pageHelp.pageNo=1&pageHelp.beginPage=1&pageHelp.cacheSize=1&pageHelp.endPage=1`,
            { Referer: 'https://www.sse.com.cn/' }
          )
        )
      );
      batch.forEach((d, idx) => {
        const rows = responses[idx]?.result ?? [];
        if (rows.length > 0) {
          const rec: Record<string, number> = {};
          for (const r of rows) {
            if (r.SEC_CODE && SSE_CODE_SET.has(r.SEC_CODE)) {
              const yiShares = (Number(r.TOT_VOL) || 0) / 10000;
              if (yiShares > 0) rec[r.SEC_CODE] = Number(yiShares.toFixed(4));
            }
          }
          if (Object.keys(rec).length > 0) {
            diskCache[d] = rec;
            cacheDirty = true;
          }
        }
      });
    }

    if (cacheDirty) {
      writeSseDiskCache(diskCache);
    }

    // 3. Build valid weekly checkpoints with SSE shares
    const settledWeeklyDates = weeklyDates.filter((d) => diskCache[d]);

    const buildHorizon = (
      horizon: '3m' | '6m' | '1y' | '2y',
      label: string,
      weeksCount: number
    ): HorizonSummary => {
      const sliceDates = settledWeeklyDates.slice(-weeksCount);
      if (sliceDates.length === 0) {
        return {
          horizon,
          label,
          startDate: '',
          endDate: '',
          totalNetFlowYi: 0,
          startMvYi: 0,
          endMvYi: 0,
          hs300ReturnPct: 0,
          stance: '调仓均衡',
          points: [],
        };
      }

      const baseIdxClose = hs300CloseMap.get(sliceDates[0]) || 0;
      const baseOverlayClose = new Map<OverlayIndexKey, number>();
      for (const meta of TRAJECTORY_OVERLAY_INDICES) {
        const m = overlayCloseMaps.get(meta.key);
        const bc = m?.get(sliceDates[0]) ?? 0;
        if (bc > 0) baseOverlayClose.set(meta.key, bc);
      }
      let cumNet = 0;

      // Compute cumulative main force flow across any week covered by dailyMainMap
      const mainDatesSorted = Array.from(dailyMainMap.keys()).sort();
      const mainStartDate = mainDatesSorted[0] ?? '9999-99-99';
      let runningMain = 0;

      const points: WeeklyTrajectoryPoint[] = sliceDates.map((d, idx) => {
        const sharesRec = diskCache[d];
        let totalSharesYi = 0;
        let totalMvYi = 0;
        let weeklyNetYi = 0;

        const prevSharesRec = idx > 0 ? diskCache[sliceDates[idx - 1]] : null;
        const prevDate = idx > 0 ? sliceDates[idx - 1] : '';

        for (const etf of SSE_ETFS) {
          const curShares = sharesRec[etf.code] ?? 0;
          const curPrice = etfPriceMap.get(etf.code)?.get(d) ?? 0;
          if (curShares > 0 && curPrice > 0) {
            totalSharesYi += curShares;
            totalMvYi += curShares * curPrice;

            if (prevSharesRec && prevDate) {
              const prevShares = prevSharesRec[etf.code] ?? 0;
              const prevPrice = etfPriceMap.get(etf.code)?.get(prevDate) ?? curPrice;
              if (prevShares > 0) {
                // Unit split guard: skip abnormal >1.85x or <0.52x structural split jumps
                const ratio = curShares / prevShares;
                const priceRatio = prevPrice > 0 ? curPrice / prevPrice : 1;
                const likelySplit =
                  (ratio > 1.85 && priceRatio < 0.65) ||
                  (ratio < 0.52 && priceRatio > 1.55);
                if (!likelySplit) {
                  weeklyNetYi += (curShares - prevShares) * curPrice;
                }
              }
            }
          }
        }

        if (idx > 0) {
          cumNet += weeklyNetYi;
        }

        // Accumulate daily main force between previous weekly checkpoint and current date
        let cumMainVal: number | null = null;
        if (d >= mainStartDate) {
          if (idx > 0) {
            const lowerBound =
              sliceDates[idx - 1] >= mainStartDate ? sliceDates[idx - 1] : '';
            for (const md of mainDatesSorted) {
              if (md > lowerBound && md <= d) {
                runningMain += dailyMainMap.get(md) ?? 0;
              }
            }
          }
          cumMainVal = Number(runningMain.toFixed(1));
        }

        const hsClose = hs300CloseMap.get(d) ?? baseIdxClose;
        const hsRet = baseIdxClose > 0 ? ((hsClose - baseIdxClose) / baseIdxClose) * 100 : 0;
        const indexReturnPct: Partial<Record<OverlayIndexKey, number>> = {};
        for (const meta of TRAJECTORY_OVERLAY_INDICES) {
          const bc = baseOverlayClose.get(meta.key);
          const cc = overlayCloseMaps.get(meta.key)?.get(d);
          if (bc && bc > 0 && cc && cc > 0) {
            indexReturnPct[meta.key] = Number((((cc - bc) / bc) * 100).toFixed(2));
          }
        }

        return {
          date: d,
          weeklyNetYi: Number(weeklyNetYi.toFixed(2)),
          cumNetYi: Number(cumNet.toFixed(2)),
          totalSharesYi: Number(totalSharesYi.toFixed(1)),
          totalMvYi: Number(totalMvYi.toFixed(1)),
          hs300Close: Number(hsClose.toFixed(2)),
          hs300ReturnPct: Number(hsRet.toFixed(2)),
          cumMainForceYi: cumMainVal,
          indexReturnPct,
        };
      });

      const first = points[0];
      const last = points[points.length - 1];
      const totalNet = last.cumNetYi;
      let stance: HorizonSummary['stance'] = '调仓均衡';
      if (totalNet >= 50) stance = '加仓周期';
      else if (totalNet <= -50) stance = '减仓周期';

      return {
        horizon,
        label,
        startDate: first.date,
        endDate: last.date,
        totalNetFlowYi: Number(totalNet.toFixed(1)),
        startMvYi: first.totalMvYi,
        endMvYi: last.totalMvYi,
        hs300ReturnPct: last.hs300ReturnPct,
        stance,
        points,
      };
    };

    const [quarterlyScale, weeklyOverlayIdxRaws] = await Promise.all([
      getQuarterlyScale(),
      Promise.all(
        TRAJECTORY_OVERLAY_INDICES.map((meta) =>
          fetchEtfWeeklyBars(meta.symbol, 540)
        )
      ),
    ]);

    // Helper: find nearest index close on or before target quarter-end date
    const findNearestClose = (
      bars: { date: string; close: number }[],
      targetDate: string
    ): number => {
      let best = 0;
      for (const b of bars) {
        if (b.date <= targetDate) best = b.close;
        else break;
      }
      return best;
    };

    const buildQuarterlyHorizon = (
      horizon: '3y' | '10y',
      label: string,
      quartersCount: number
    ): HorizonSummary => {
      const sliceQ = quarterlyScale.slice(-quartersCount);
      if (sliceQ.length === 0) {
        return {
          horizon,
          label,
          startDate: '',
          endDate: '',
          totalNetFlowYi: 0,
          startMvYi: 0,
          endMvYi: 0,
          hs300ReturnPct: 0,
          stance: '调仓均衡',
          points: [],
        };
      }

      const hs300IdxPos = TRAJECTORY_OVERLAY_INDICES.findIndex(
        (m) => m.key === 'hs300'
      );
      const hs300Weekly =
        hs300IdxPos >= 0 ? weeklyOverlayIdxRaws[hs300IdxPos] ?? [] : [];
      const baseHsClose = findNearestClose(hs300Weekly, sliceQ[0].quarter) || 1;
      const baseOverlay = new Map<OverlayIndexKey, number>();
      TRAJECTORY_OVERLAY_INDICES.forEach((meta, idx) => {
        const bc = findNearestClose(
          weeklyOverlayIdxRaws[idx] ?? [],
          sliceQ[0].quarter
        );
        if (bc > 0) baseOverlay.set(meta.key, bc);
      });

      let cumNet = 0;
      const points: WeeklyTrajectoryPoint[] = sliceQ.map((q, idx) => {
        const avgNav = q.totalSharesYi > 0 ? q.totalMvYi / q.totalSharesYi : 0;
        const qNetYi = avgNav > 0 ? Number((q.netSubYiShares * avgNav).toFixed(2)) : 0;
        if (idx > 0) cumNet += qNetYi;

        const hsClose = findNearestClose(hs300Weekly, q.quarter) || baseHsClose;
        const hsRet = baseHsClose > 0 ? ((hsClose - baseHsClose) / baseHsClose) * 100 : 0;
        const indexReturnPct: Partial<Record<OverlayIndexKey, number>> = {};
        TRAJECTORY_OVERLAY_INDICES.forEach((meta, mIdx) => {
          const bc = baseOverlay.get(meta.key);
          const cc = findNearestClose(
            weeklyOverlayIdxRaws[mIdx] ?? [],
            q.quarter
          );
          if (bc && bc > 0 && cc && cc > 0) {
            indexReturnPct[meta.key] = Number((((cc - bc) / bc) * 100).toFixed(2));
          }
        });

        return {
          date: q.quarter,
          weeklyNetYi: qNetYi,
          cumNetYi: Number(cumNet.toFixed(2)),
          totalSharesYi: q.totalSharesYi,
          totalMvYi: q.totalMvYi,
          hs300Close: Number(hsClose.toFixed(2)),
          hs300ReturnPct: Number(hsRet.toFixed(2)),
          cumMainForceYi: null,
          indexReturnPct,
        };
      });

      const first = points[0];
      const last = points[points.length - 1];
      const totalNet = last.cumNetYi;
      let stance: HorizonSummary['stance'] = '调仓均衡';
      if (totalNet >= 50) stance = '加仓周期';
      else if (totalNet <= -50) stance = '减仓周期';

      return {
        horizon,
        label,
        startDate: first.date,
        endDate: last.date,
        totalNetFlowYi: Number(totalNet.toFixed(1)),
        startMvYi: first.totalMvYi,
        endMvYi: last.totalMvYi,
        hs300ReturnPct: last.hs300ReturnPct,
        stance,
        points,
      };
    };

    const h3m = buildHorizon('3m', '近3个月', 14);
    const h6m = buildHorizon('6m', '近6个月', 27);
    const h1y = buildHorizon('1y', '近1年', 53);
    const h2y = buildHorizon('2y', '近2年', 105);
    const h3y = buildQuarterlyHorizon('3y', '近3年', 13);
    const h10y = buildQuarterlyHorizon('10y', '近10年', 41);

    const mainDatesSorted = Array.from(dailyMainMap.keys()).sort();
    let net6mYi = 0;
    let net3mYi = 0;
    for (const md of mainDatesSorted) {
      const mv = dailyMainMap.get(md) ?? 0;
      net6mYi += mv;
      if (h3m.startDate && md > h3m.startDate) {
        net3mYi += mv;
      }
    }

    const payload: LongTrajectoryPayload = {
      updatedAt: new Date().toISOString(),
      horizons: {
        '3m': h3m,
        '6m': h6m,
        '1y': h1y,
        '2y': h2y,
        '3y': h3y,
        '10y': h10y,
      },
      quarterlyScale,
      mainForceSummary: {
        startDate: mainDatesSorted[0] ?? '',
        endDate: mainDatesSorted[mainDatesSorted.length - 1] ?? '',
        tradingDaysCount: mainDatesSorted.length,
        net6mYi: Number(net6mYi.toFixed(1)),
        net3mYi: Number(net3mYi.toFixed(1)),
      },
    };

    if (h3m.points.length > 0 && quarterlyScale.length > 0) {
      memPayloadCache = {
        expiresAt: now + 60 * 60 * 1000,
        payload,
      };
    }

    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '长周期轨迹数据获取失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
