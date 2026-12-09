import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { getDynamicCacheTtlMs } from '@/lib/market-utils';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';
import type { LimitUpStockItem } from '@/lib/types';

export interface LadderHistoryPoint {
  date: string;
  compactDate: string;
  limitUpCount: number;
  limitDownCount: number;
  zbCount: number;
  sealRatePct: number;
  maxStreak: number;
  multiBoardCount: number;
  firstBoardCount: number;
  promotionRatePct: number | null;
  highBoardPromotedCount: number;
  topLeaderName: string;
  topLeaderTsCode: string;
}

export interface LadderSectorStat {
  industry: string;
  count: number;
  multiCount: number;
  maxStreak: number;
  topName: string;
  topTsCode: string;
}

export interface LadderTracePayload {
  updatedAt: string;
  selectedDate: string;
  latestDate: string;
  cyclePhase: string;
  cycleSummary: string;
  history: LadderHistoryPoint[];
  selectedSummary: LadderHistoryPoint | null;
  sectorBreakdown: LadderSectorStat[];
  ladder: LimitUpStockItem[];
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

interface DaySnapshot {
  date: string;
  compactDate: string;
  limitUpCount: number;
  limitDownCount: number;
  zbCount: number;
  sealRatePct: number;
  maxStreak: number;
  multiBoardCount: number;
  firstBoardCount: number;
  topLeaderName: string;
  topLeaderTsCode: string;
  codesSet: Set<string>;
  multiCodesSet: Set<string>;
  ladder: LimitUpStockItem[];
  fetchedAt: number;
}

const daySnapshotCache = new Map<string, DaySnapshot>();
const dayPoolInFlight = new Map<string, Promise<DaySnapshot | null>>();
let historyResponseCache: {
  expiresAt: number;
  latestDate: string;
  dates: string[];
} = {
  expiresAt: 0,
  latestDate: '',
  dates: [],
};
let datesInFlight: Promise<string[]> | null = null;

registerServerCacheClearer('api-trace-ladder', () => {
  daySnapshotCache.clear();
  historyResponseCache = { expiresAt: 0, latestDate: '', dates: [] };
});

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

function buildRecentWeekdays(count: number): string[] {
  const out: string[] = [];
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  });
  let cursor = new Date();
  for (let i = 0; i < count * 2 + 14 && out.length < count; i++) {
    const parts = fmt.formatToParts(cursor);
    const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
    const y = parts.find((p) => p.type === 'year')?.value ?? '';
    const m = parts.find((p) => p.type === 'month')?.value ?? '';
    const d = parts.find((p) => p.type === 'day')?.value ?? '';
    if (weekday !== 'Sat' && weekday !== 'Sun' && y && m && d) {
      out.push(`${y}-${m}-${d}`);
    }
    cursor = new Date(cursor.getTime() - 24 * 3600 * 1000);
  }
  return out.reverse();
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const referer = url.includes('eastmoney.com')
      ? 'https://quote.eastmoney.com/'
      : url.includes('sina.com.cn')
        ? 'https://finance.sina.com.cn/'
        : 'https://gu.qq.com/';
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: referer,
        Connection: 'close',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function getRecentTradingDates(count = 10): Promise<string[]> {
  const now = Date.now();
  if (now < historyResponseCache.expiresAt && historyResponseCache.dates.length >= count) {
    return historyResponseCache.dates.slice(-count);
  }

  if (datesInFlight) {
    const shared = await datesInFlight;
    return shared.slice(-count);
  }

  const reqCount = Math.max(count, 16);
  datesInFlight = (async () => {
    let dates: string[] = [];

    // Primary: Sina daily K-line (reliable HTTP 200 without EastMoney socket drop or Tencent WAF)
    const sinaUrl = `http://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh000001&scale=240&ma=no&datalen=${reqCount + 4}`;
    const sinaJson = await fetchJson<Array<{ day?: string }>>(sinaUrl);
    if (Array.isArray(sinaJson) && sinaJson.length > 0) {
      dates = sinaJson
        .map((r) => String(r?.day || '').trim())
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    }

    // Fallback 1: EastMoney push2his
    if (dates.length === 0) {
      const emUrl = `http://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000001&fields1=f1&fields2=f51&klt=101&fqt=0&end=20500101&lmt=${reqCount + 2}`;
      const emJson = await fetchJson<{ data?: { klines?: string[] } }>(emUrl);
      const klines = emJson?.data?.klines ?? [];
      dates = klines
        .map((line) => String(line).split(',')[0].trim())
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    }

    // Fallback 2: Tencent daily K-line
    if (dates.length === 0) {
      const txUrl = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh000001,day,,,${reqCount + 4},qfq`;
      const txJson = await fetchJson<{
        data?: { sh000001?: { qfqday?: unknown[][]; day?: unknown[][] } };
      }>(txUrl);
      const txRows =
        txJson?.data?.sh000001?.qfqday ?? txJson?.data?.sh000001?.day ?? [];
      if (Array.isArray(txRows) && txRows.length > 0) {
        dates = txRows
          .map((r) => (Array.isArray(r) ? String(r[0] || '').trim() : ''))
          .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
      }
    }

    if (dates.length > 0) {
      historyResponseCache = {
        expiresAt: Date.now() + getDynamicCacheTtlMs(60_000, 300_000),
        latestDate: dates[dates.length - 1],
        dates,
      };
      return dates;
    }

    if (historyResponseCache.dates.length > 0) {
      return historyResponseCache.dates;
    }

    return buildRecentWeekdays(reqCount);
  })();

  try {
    const resolved = await datesInFlight;
    return resolved.slice(-count);
  } finally {
    datesInFlight = null;
  }
}

async function fetchDayPool(
  date: string,
  latestDate: string
): Promise<DaySnapshot | null> {
  const compactDate = date.replace(/-/g, '');
  const now = Date.now();
  const cached = daySnapshotCache.get(compactDate);
  const isLatest = date === latestDate;
  const ttl = isLatest ? getDynamicCacheTtlMs(15_000, 120_000) : 12 * 3600 * 1000;
  if (cached && now - cached.fetchedAt < ttl) {
    return cached;
  }

  const inflight = dayPoolInFlight.get(compactDate);
  if (inflight) {
    return inflight;
  }

  const job = (async () => {
    const base = 'https://push2ex.eastmoney.com';
    const ut = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt';
    const [zt, dt, zb] = await Promise.all([
      fetchJson<ZtPoolResponse>(
        `${base}/getTopicZTPool?${ut}&Pageindex=0&pagesize=150&sort=lbc%3Adesc&date=${compactDate}`
      ),
      fetchJson<ZtPoolResponse>(
        `${base}/getTopicDTPool?${ut}&Pageindex=0&pagesize=5&sort=fund%3Adesc&date=${compactDate}`
      ),
      fetchJson<ZtPoolResponse>(
        `${base}/getTopicZBPool?${ut}&Pageindex=0&pagesize=5&sort=zdp%3Adesc&date=${compactDate}`
      ),
    ]);

    const rawPool = Array.isArray(zt?.data?.pool) ? zt.data.pool : [];
    const limitUpCount = Number(zt?.data?.tc) || rawPool.length;
    const limitDownCount = Number(dt?.data?.tc) || 0;
    const zbCount = Number(zb?.data?.tc) || 0;
    if (limitUpCount === 0 && limitDownCount === 0 && zbCount === 0) {
      return cached ?? null;
    }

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

    const codesSet = new Set(ladder.map((s) => s.code));
    const multiCodesSet = new Set(
      ladder.filter((s) => s.streak >= 2).map((s) => s.code)
    );
    const multiBoardCount = multiCodesSet.size;
    const firstBoardCount = Math.max(0, limitUpCount - multiBoardCount);
    const sealDenom = limitUpCount + zbCount;
    const sealRatePct =
      sealDenom > 0 ? Math.round((limitUpCount / sealDenom) * 100) : 100;
    const maxStreak = ladder.reduce((m, s) => Math.max(m, s.streak), 0);
    const topLeader = ladder[0];

    const snapshot: DaySnapshot = {
      date,
      compactDate,
      limitUpCount,
      limitDownCount,
      zbCount,
      sealRatePct,
      maxStreak,
      multiBoardCount,
      firstBoardCount,
      topLeaderName: topLeader?.name ?? '--',
      topLeaderTsCode: topLeader?.tsCode ?? '',
      codesSet,
      multiCodesSet,
      ladder,
      fetchedAt: now,
    };

    daySnapshotCache.set(compactDate, snapshot);
    return snapshot;
  })();

  dayPoolInFlight.set(compactDate, job);
  try {
    return await job;
  } finally {
    dayPoolInFlight.delete(compactDate);
  }
}

function classifyCyclePhase(history: LadderHistoryPoint[]): {
  cyclePhase: string;
  cycleSummary: string;
} {
  const latest = history[history.length - 1];
  const prev = history[history.length - 2];
  if (!latest) {
    return { cyclePhase: '观察期', cycleSummary: '等待交易日涨停池数据载入' };
  }
  const streakDelta = prev ? latest.maxStreak - prev.maxStreak : 0;
  if (latest.limitDownCount >= 20 || (latest.sealRatePct < 58 && streakDelta < 0)) {
    return {
      cyclePhase: '退潮核按钮期',
      cycleSummary: `最高板 ${latest.maxStreak} 板、封板率 ${latest.sealRatePct}% 且跌停 ${latest.limitDownCount} 只，警惕高位接力退潮风险`,
    };
  }
  if (latest.maxStreak >= 5 && latest.sealRatePct >= 68 && latest.limitDownCount <= 10) {
    return {
      cyclePhase: '主升扩张期',
      cycleSummary: `空间打开至 ${latest.maxStreak} 连板，封板成功率 ${latest.sealRatePct}%，短线容错率偏高`,
    };
  }
  if (streakDelta < 0 && latest.firstBoardCount >= 35) {
    return {
      cyclePhase: '高低切换期',
      cycleSummary: `高标高度小幅回落至 ${latest.maxStreak} 板，但首板活跃达 ${latest.firstBoardCount} 只，资金正切向低位新题材`,
    };
  }
  return {
    cyclePhase: '分歧震荡期',
    cycleSummary: `最高 ${latest.maxStreak} 连板 · 封板率 ${latest.sealRatePct}% · 连板晋级率 ${latest.promotionRatePct ?? '--'}%，宜去弱留强`,
  };
}

async function handleGET(req: NextRequest) {
  try {
    const requestedDate = req.nextUrl.searchParams.get('date')?.trim() || '';
    const dates = await getRecentTradingDates(16);
    if (dates.length === 0) {
      return NextResponse.json(
        { error: '暂未获取到近期交易日历' },
        { status: 503 }
      );
    }

    const latestDate = dates[dates.length - 1];
    const snapshotsRaw = await Promise.all(
      dates.map((d) => fetchDayPool(d, latestDate))
    );
    const snapshots = snapshotsRaw.filter((s): s is DaySnapshot => s !== null);

    // If today has not produced limit-ups yet (e.g. 09:28 pre-open), latest active date falls back to last valid snapshot
    const effectiveLatestDate =
      snapshots[snapshots.length - 1]?.date ?? latestDate;
    const targetSnap =
      snapshots.find((s) => s.date === requestedDate) ??
      snapshots[snapshots.length - 1] ??
      null;

    const history: LadderHistoryPoint[] = snapshots.map((s, idx) => {
      const prev = idx > 0 ? snapshots[idx - 1] : null;
      let promotionRatePct: number | null = null;
      let highBoardPromotedCount = 0;

      if (prev && prev.limitUpCount > 0) {
        let promotedFromPrevZt = 0;
        for (const item of s.ladder) {
          if (item.streak >= 2 && prev.codesSet.has(item.code)) {
            promotedFromPrevZt++;
            if (item.streak >= 3 && prev.multiCodesSet.has(item.code)) {
              highBoardPromotedCount++;
            }
          }
        }
        promotionRatePct = Math.min(
          100,
          Math.round((promotedFromPrevZt / prev.limitUpCount) * 100)
        );
      }

      return {
        date: s.date,
        compactDate: s.compactDate,
        limitUpCount: s.limitUpCount,
        limitDownCount: s.limitDownCount,
        zbCount: s.zbCount,
        sealRatePct: s.sealRatePct,
        maxStreak: s.maxStreak,
        multiBoardCount: s.multiBoardCount,
        firstBoardCount: s.firstBoardCount,
        promotionRatePct,
        highBoardPromotedCount,
        topLeaderName: s.topLeaderName,
        topLeaderTsCode: s.topLeaderTsCode,
      };
    });

    const selectedSummary =
      history.find((h) => h.date === targetSnap?.date) ??
      history[history.length - 1] ??
      null;
    const { cyclePhase, cycleSummary } = classifyCyclePhase(history);

    // Sector concentration statistics inside the selected day's limit-up ladder
    const sectorMap = new Map<string, LadderSectorStat>();
    for (const item of targetSnap?.ladder ?? []) {
      const ind = item.industry && item.industry !== '--' ? item.industry : '未分类';
      const cur = sectorMap.get(ind);
      if (!cur) {
        sectorMap.set(ind, {
          industry: ind,
          count: 1,
          multiCount: item.streak >= 2 ? 1 : 0,
          maxStreak: item.streak,
          topName: item.name,
          topTsCode: item.tsCode,
        });
      } else {
        cur.count += 1;
        if (item.streak >= 2) cur.multiCount += 1;
        if (item.streak > cur.maxStreak) {
          cur.maxStreak = item.streak;
          cur.topName = item.name;
          cur.topTsCode = item.tsCode;
        }
      }
    }
    const sectorBreakdown = Array.from(sectorMap.values())
      .sort(
        (a, b) =>
          b.multiCount - a.multiCount ||
          b.count - a.count ||
          b.maxStreak - a.maxStreak
      )
      .slice(0, 8);

    const payload: LadderTracePayload = {
      updatedAt: new Date().toISOString(),
      selectedDate: targetSnap?.date ?? effectiveLatestDate,
      latestDate: effectiveLatestDate,
      cyclePhase,
      cycleSummary,
      history,
      selectedSummary,
      sectorBreakdown,
      ladder: targetSnap?.ladder ?? [],
    };

    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : '连板历史溯源接口请求失败',
      },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
