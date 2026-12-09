import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { NATIONAL_TEAM_ETFS } from '@/lib/constants';
import { fetchEtfDailyBars, fetchEtfWeeklyBars } from '@/lib/eastmoney-etf';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';
import { AggregateDailyBar } from '@/lib/types';

type AggRange = '20d' | '3m' | '6m' | '1y' | '3y' | '10y';

const RANGE_DAYS: Record<Exclude<AggRange, '3y' | '10y'>, number> = {
  '20d': 20,
  '3m': 62,
  '6m': 125,
  '1y': 245,
};

const RANGE_WEEKS: Record<'3y' | '10y', number> = {
  '3y': 156,
  '10y': 520,
};

const aggCacheMap = new Map<
  'short' | 'full' | 'weekly10y',
  { expiresAt: number; bars: AggregateDailyBar[] }
>();

registerServerCacheClearer('api-etf-aggregate', () => {
  aggCacheMap.clear();
});

interface DailyVolTurnover {
  turnoverYi: number;
  volumeShares: number;
}

async function fetchEtfDailyMap(
  symbol: string,
  limit: number,
  weekly = false
): Promise<Map<string, DailyVolTurnover>> {
  const map = new Map<string, DailyVolTurnover>();
  const bars = weekly
    ? await fetchEtfWeeklyBars(symbol, limit)
    : await fetchEtfDailyBars(symbol, limit);
  for (const bar of bars) {
    map.set(bar.date, {
      turnoverYi: bar.turnoverYi,
      volumeShares: bar.volumeShares ?? 0,
    });
  }
  return map;
}

async function buildAggregateSeries(
  fetchLimit: number,
  sliceLen: number,
  weekly = false
): Promise<AggregateDailyBar[]> {
  const perEtf: {
    etf: (typeof NATIONAL_TEAM_ETFS)[number];
    map: Map<string, DailyVolTurnover>;
  }[] = [];
  for (let i = 0; i < NATIONAL_TEAM_ETFS.length; i += 4) {
    const batch = NATIONAL_TEAM_ETFS.slice(i, i + 4);
    const resBatch = await Promise.all(
      batch.map(async (etf) => ({
        etf,
        map: await fetchEtfDailyMap(`${etf.market}${etf.code}`, fetchLimit, weekly),
      }))
    );
    perEtf.push(...resBatch);
  }

  const hs300Bars = weekly
    ? await fetchEtfWeeklyBars('sh000300', fetchLimit + 5)
    : await fetchEtfDailyBars('sh000300', fetchLimit + 5);
  const hs300Map = new Map<string, { close: number; changePct: number }>();
  for (const b of hs300Bars) {
    hs300Map.set(b.date, { close: b.close, changePct: b.changePct });
  }

  const dateSet = new Set<string>();
  for (const entry of perEtf) {
    for (const d of entry.map.keys()) dateSet.add(d);
  }
  const dates = Array.from(dateSet).sort().slice(-sliceLen);

  let lastKnownClose = 0;
  for (const d of dates) {
    const c = hs300Map.get(d)?.close ?? 0;
    if (c > 0) {
      lastKnownClose = c;
      break;
    }
  }
  const baseClose = lastKnownClose;

  return dates.map((date) => {
    let core300Yi = 0;
    let mid500Yi = 0;
    let small1000Yi = 0;
    let growthYi = 0;
    let totalVolShares = 0;

    for (const { etf, map } of perEtf) {
      const entry = map.get(date);
      const val = entry?.turnoverYi ?? 0;
      totalVolShares += entry?.volumeShares ?? 0;
      if (etf.tier === '核心主力') core300Yi += val;
      else if (etf.tier === '中盘托底') mid500Yi += val;
      else if (etf.tier === '小盘流动性') small1000Yi += val;
      else growthYi += val;
    }

    const totalTurnoverYi = core300Yi + mid500Yi + small1000Yi + growthYi;
    const idxInfo = hs300Map.get(date);
    const hs300Close = idxInfo?.close ?? lastKnownClose;
    if (hs300Close > 0) lastKnownClose = hs300Close;
    const hs300ChangePct = idxInfo?.changePct ?? 0;
    const hs300CumPct =
      baseClose > 0 && hs300Close > 0
        ? Number((((hs300Close - baseClose) / baseClose) * 100).toFixed(2))
        : 0;

    return {
      date,
      totalTurnoverYi: Number(totalTurnoverYi.toFixed(2)),
      totalVolumeYiShares: Number((totalVolShares / 1e8).toFixed(2)),
      core300Yi: Number(core300Yi.toFixed(2)),
      mid500Yi: Number(mid500Yi.toFixed(2)),
      small1000Yi: Number(small1000Yi.toFixed(2)),
      growthYi: Number(growthYi.toFixed(2)),
      hs300Close: Number(hs300Close.toFixed(2)),
      hs300ChangePct,
      hs300CumPct,
    };
  });
}

function rebaseSlice(bars: AggregateDailyBar[], days: number): AggregateDailyBar[] {
  const sliced = bars.slice(-days);
  if (sliced.length === 0) return [];
  const baseClose = sliced.find((b) => b.hs300Close > 0)?.hs300Close ?? 0;
  if (baseClose <= 0) return sliced;
  return sliced.map((b) => ({
    ...b,
    hs300CumPct:
      b.hs300Close > 0
        ? Number((((b.hs300Close - baseClose) / baseClose) * 100).toFixed(2))
        : 0,
  }));
}

async function handleGET(req: NextRequest) {
  try {
    const now = Date.now();
    const { searchParams } = new URL(req.url);
    const rawRange = (searchParams.get('range') || '20d') as AggRange;
    const isWeeklyRange = rawRange === '3y' || rawRange === '10y';
    const range: AggRange =
      isWeeklyRange || rawRange in RANGE_DAYS ? rawRange : '20d';

    let aggregate20d: AggregateDailyBar[];
    if (range === '20d') {
      const cached = aggCacheMap.get('short');
      if (cached && now < cached.expiresAt && cached.bars.length > 0) {
        aggregate20d = cached.bars;
      } else {
        aggregate20d = await buildAggregateSeries(22, 20, false);
        aggCacheMap.set('short', {
          expiresAt: now + 5 * 60 * 1000,
          bars: aggregate20d,
        });
      }
    } else if (range === '3y' || range === '10y') {
      const cachedW = aggCacheMap.get('weekly10y');
      let fullWeekly: AggregateDailyBar[];
      if (cachedW && now < cachedW.expiresAt && cachedW.bars.length > 0) {
        fullWeekly = cachedW.bars;
      } else {
        fullWeekly = await buildAggregateSeries(530, 520, true);
        aggCacheMap.set('weekly10y', {
          expiresAt: now + 15 * 60 * 1000,
          bars: fullWeekly,
        });
      }
      aggregate20d = rebaseSlice(fullWeekly, RANGE_WEEKS[range]);
    } else {
      const cachedFull = aggCacheMap.get('full');
      let fullBars: AggregateDailyBar[];
      if (cachedFull && now < cachedFull.expiresAt && cachedFull.bars.length > 0) {
        fullBars = cachedFull.bars;
      } else {
        fullBars = await buildAggregateSeries(252, 245, false);
        aggCacheMap.set('full', {
          expiresAt: now + 5 * 60 * 1000,
          bars: fullBars,
        });
      }
      aggregate20d = rebaseSlice(fullBars, RANGE_DAYS[range]);
    }

    return NextResponse.json({
      range,
      aggregate20d,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '聚合数据获取失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
