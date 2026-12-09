import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import {
  getBeijingDateString,
  httpGetJsonWithRetry,
} from '@/lib/eastmoney-etf';
import { getDynamicCacheTtlMs } from '@/lib/market-utils';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';

export type SectorTraceRange = '1d' | '1m' | '6m' | '1y' | '3y';

export type SectorTacticStyle =
  | '阶梯建仓吸筹'
  | '底部回补蓄势'
  | '脉冲诱多派发'
  | '持续失血阴跌'
  | '多空震荡换手';

interface SinaBkRow {
  category?: string;
  name?: string;
  avg_changeratio?: string;
  netamount?: string;
  r0_net?: string;
  inamount?: string;
}

interface SinaDayHistRow {
  opendate?: string;
  avg_changeratio?: string;
  netamount?: string;
  r0_net?: string;
}

export interface SectorRankTraceItem {
  code: string;
  name: string;
  todayPct: number;
  todayNetYi: number;
  net1mYi: number;
  net6mYi: number;
  net1yYi: number;
  net3yYi: number;
  ret1mPct: number;
  ret6mPct: number;
  ret1yPct: number;
  ret3yPct: number;
  posDaysRatio1mPct: number;
  posDaysRatio6mPct: number;
  posDaysRatio1yPct: number;
  posDaysRatio3yPct: number;
  tacticStyle: SectorTacticStyle;
}

export interface SectorSeriesPoint {
  date: string;
  netYi: number;
  r0NetYi: number;
  cumNetYi: number;
  changePct: number;
  cumPricePct: number;
}

interface CachedSectorHistory {
  dateStr: string;
  expiresAt: number;
  rawMap: Map<string, { name: string; rows: SinaDayHistRow[] }>;
}

let histCache: CachedSectorHistory = {
  dateStr: '',
  expiresAt: 0,
  rawMap: new Map(),
};
let lastValidSectors: SinaBkRow[] = [];
let histInflight: Promise<void> | null = null;

registerServerCacheClearer('api-trace-sector', () => {
  histCache = { dateStr: '', expiresAt: 0, rawMap: new Map() };
  lastValidSectors = [];
});

function calcWindowStats(
  rows: { date: string; netYi: number; r0NetYi: number; changePct: number }[],
  limit: number
) {
  const sub = rows.slice(-limit);
  const netYi = Number(sub.reduce((s, r) => s + r.netYi, 0).toFixed(2));
  const posCount = sub.filter((r) => r.netYi > 0).length;
  const posRatio =
    sub.length > 0 ? Math.round((posCount / sub.length) * 100) : 50;
  let idx = 100;
  for (const r of sub) {
    idx *= 1 + r.changePct / 100;
  }
  const retPct = Number((idx - 100).toFixed(2));
  return { netYi, posRatio, retPct };
}

function classifySectorTactic(params: {
  net1mYi: number;
  net6mYi: number;
  ret1mPct: number;
  ret6mPct: number;
  posRatio1m: number;
}): SectorTacticStyle {
  const { net1mYi, net6mYi, ret1mPct, ret6mPct, posRatio1m } = params;
  if (net1mYi > 0 && net6mYi > 0 && posRatio1m >= 52) {
    return '阶梯建仓吸筹';
  }
  if (net6mYi < -10 && net1mYi > 0) {
    return '底部回补蓄势';
  }
  if ((net1mYi < -10 && ret1mPct >= 1.5) || (net6mYi < -40 && ret6mPct >= 5)) {
    return '脉冲诱多派发';
  }
  if (net1mYi < 0 && net6mYi < 0 && ret1mPct < 0) {
    return '持续失血阴跌';
  }
  return '多空震荡换手';
}

async function handleGET(req: NextRequest) {
  const rangeParam = (req.nextUrl.searchParams.get('range') || '1m') as SectorTraceRange;
  const range: SectorTraceRange = ['1d', '1m', '6m', '1y', '3y'].includes(rangeParam)
    ? rangeParam
    : '1m';
  const reqCode = (req.nextUrl.searchParams.get('bankuai') || '').trim();

  try {
    const todayStr = getBeijingDateString();
    const listUrl =
      'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_bk?page=1&num=100&sort=netamount&asc=0&fenlei=0';
    const fetchedSectors =
      (await httpGetJsonWithRetry<SinaBkRow[]>(listUrl, 2)) ?? [];
    const rawSectors =
      fetchedSectors.length > 0 ? fetchedSectors : lastValidSectors;

    const validSectors = rawSectors.filter((s) => Boolean(s.category));
    if (validSectors.length === 0) {
      return NextResponse.json(
        { error: '板块列表暂时无法读取' },
        { status: 502 }
      );
    }
    if (fetchedSectors.length > 0) {
      lastValidSectors = fetchedSectors;
    }

    // Cover ALL 48 Sina sectors sorted by |netamount| + turnover, ensuring reqCode first if present
    const sortedActive = [...validSectors].sort(
      (a, b) =>
        Math.abs(Number(b.netamount) || 0) +
        (Number(b.inamount) || 0) * 0.1 -
        (Math.abs(Number(a.netamount) || 0) + (Number(a.inamount) || 0) * 0.1)
    );

    if (
      reqCode &&
      !sortedActive.some((s) => s.category === reqCode)
    ) {
      const found = validSectors.find((s) => s.category === reqCode);
      if (found) sortedActive.unshift(found);
    }

    const now = Date.now();
    const needRefresh =
      now >= histCache.expiresAt ||
      histCache.dateStr !== todayStr ||
      sortedActive.some((s) => !histCache.rawMap.has(String(s.category)));

    if (needRefresh) {
      if (!histInflight) {
        histInflight = (async () => {
          const nextMap = new Map(
            histCache.dateStr === todayStr ? histCache.rawMap : []
          );
          const toFetch = sortedActive.filter(
            (s) => !nextMap.has(String(s.category)) || now >= histCache.expiresAt
          );

          for (let i = 0; i < toFetch.length; i += 8) {
            const batch = toFetch.slice(i, i + 8);
            const results = await Promise.all(
              batch.map((sec) =>
                httpGetJsonWithRetry<SinaDayHistRow[]>(
                  `http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_zjlrqs?page=1&num=750&sort=opendate&asc=0&bankuai=${encodeURIComponent(
                    String(sec.category)
                  )}`,
                  1
                )
              )
            );
            batch.forEach((sec, idx) => {
              const rows = results[idx];
              if (Array.isArray(rows) && rows.length > 0) {
                nextMap.set(String(sec.category), {
                  name: String(sec.name ?? sec.category),
                  rows,
                });
              }
            });
          }

          histCache = {
            dateStr: todayStr,
            expiresAt: Date.now() + getDynamicCacheTtlMs(240_000, 1_800_000),
            rawMap: nextMap,
          };
        })().finally(() => {
          histInflight = null;
        });
      }
      await histInflight;
    }

    const buildNormalizedRows = (sec: SinaBkRow) => {
      const code = String(sec.category || '');
      const cached = histCache.rawMap.get(code)?.rows ?? [];
      const sorted = [...cached]
        .filter((r) => Boolean(r.opendate))
        .sort((a, b) =>
          String(a.opendate ?? '').localeCompare(String(b.opendate ?? ''))
        )
        .map((r) => ({
          date: String(r.opendate),
          netYi: Number(((Number(r.netamount) || 0) / 1e8).toFixed(2)),
          r0NetYi: Number(((Number(r.r0_net) || 0) / 1e8).toFixed(2)),
          changePct: Number(((Number(r.avg_changeratio) || 0) * 100).toFixed(2)),
        }));

      const liveNetYi = Number(((Number(sec.netamount) || 0) / 1e8).toFixed(2));
      const liveR0Yi = Number(((Number(sec.r0_net) || 0) / 1e8).toFixed(2));
      const livePct = Number(((Number(sec.avg_changeratio) || 0) * 100).toFixed(2));

      if (sorted.length > 0 && sorted[sorted.length - 1].date === todayStr) {
        sorted[sorted.length - 1] = {
          date: todayStr,
          netYi: liveNetYi,
          r0NetYi: liveR0Yi,
          changePct: livePct,
        };
      } else if (Math.abs(liveNetYi) > 0 || Math.abs(livePct) > 0) {
        sorted.push({
          date: todayStr,
          netYi: liveNetYi,
          r0NetYi: liveR0Yi,
          changePct: livePct,
        });
      }
      return sorted;
    };

    const ranks: SectorRankTraceItem[] = [];
    const seriesByCode = new Map<
      string,
      ReturnType<typeof buildNormalizedRows>
    >();

    for (const sec of sortedActive) {
      const code = String(sec.category || '');
      const name = String(sec.name ?? code);
      const norm = buildNormalizedRows(sec);
      if (norm.length === 0) continue;
      seriesByCode.set(code, norm);

      const m1 = calcWindowStats(norm, 20);
      const m6 = calcWindowStats(norm, 120);
      const y1 = calcWindowStats(norm, 240);
      const y3 = calcWindowStats(norm, 750);

      const todayNetYi = Number(((Number(sec.netamount) || 0) / 1e8).toFixed(2));
      const todayPct = Number(((Number(sec.avg_changeratio) || 0) * 100).toFixed(2));

      ranks.push({
        code,
        name,
        todayPct,
        todayNetYi,
        net1mYi: m1.netYi,
        net6mYi: m6.netYi,
        net1yYi: y1.netYi,
        net3yYi: y3.netYi,
        ret1mPct: m1.retPct,
        ret6mPct: m6.retPct,
        ret1yPct: y1.retPct,
        ret3yPct: y3.retPct,
        posDaysRatio1mPct: m1.posRatio,
        posDaysRatio6mPct: m6.posRatio,
        posDaysRatio1yPct: y1.posRatio,
        posDaysRatio3yPct: y3.posRatio,
        tacticStyle: classifySectorTactic({
          net1mYi: m1.netYi,
          net6mYi: m6.netYi,
          ret1mPct: m1.retPct,
          ret6mPct: m6.retPct,
          posRatio1m: m1.posRatio,
        }),
      });
    }

    // Sort ranks according to selected range
    ranks.sort((a, b) => {
      if (range === '1d') return b.todayNetYi - a.todayNetYi;
      if (range === '1m') return b.net1mYi - a.net1mYi;
      if (range === '6m') return b.net6mYi - a.net6mYi;
      if (range === '1y') return b.net1yYi - a.net1yYi;
      return b.net3yYi - a.net3yYi;
    });

    const activeCode =
      (reqCode && seriesByCode.has(reqCode) ? reqCode : ranks[0]?.code) || '';
    const activeRank = ranks.find((r) => r.code === activeCode) ?? null;
    const rawActiveSeries = seriesByCode.get(activeCode) ?? [];

    const sliceCount =
      range === '1d'
        ? 15
        : range === '1m'
          ? 20
          : range === '6m'
            ? 120
            : range === '1y'
              ? 240
              : 750;
    const sliced = rawActiveSeries.slice(-sliceCount);

    let cumNet = 0;
    let cumIdx = 100;
    const series: SectorSeriesPoint[] = sliced.map((pt) => {
      cumNet += pt.netYi;
      cumIdx *= 1 + pt.changePct / 100;
      return {
        date: pt.date,
        netYi: pt.netYi,
        r0NetYi: pt.r0NetYi,
        cumNetYi: Number(cumNet.toFixed(2)),
        changePct: pt.changePct,
        cumPricePct: Number((cumIdx - 100).toFixed(2)),
      };
    });

    return NextResponse.json({
      updatedAt: new Date().toISOString(),
      range,
      activeCode,
      activeName: activeRank?.name ?? activeCode,
      activeRank,
      ranks,
      series,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '板块历史溯源失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
