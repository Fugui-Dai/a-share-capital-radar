import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextResponse } from 'next/server';
import { NATIONAL_TEAM_ETFS } from '@/lib/constants';
import {
  fetchEtfDailyBars,
  fetchEtfMinuteTrends,
  getBeijingDateString,
} from '@/lib/eastmoney-etf';
import { readConfig } from '@/lib/storage';
import { getDynamicCacheTtlMs } from '@/lib/market-utils';
import { registerServerCacheClearer } from '@/lib/server-cache-registry';
import {
  BenchmarkIndexItem,
  EtfRealtimeItem,
  ResonanceScore,
} from '@/lib/types';

const BENCHMARK_INDICES = [
  { symbol: 'sh000001', name: '上证指数' },
  { symbol: 'sh000300', name: '沪深300' },
  { symbol: 'sh000852', name: '中证1000' },
];

// In-memory 10-minute cache for 20-day average turnover baseline
let baselineCache: {
  expiresAt: number;
  map: Map<string, number>;
} = {
  expiresAt: 0,
  map: new Map(),
};

// In-memory 30-second cache for intraday minute sparklines
let sparklineCache: {
  expiresAt: number;
  map: Map<string, number[]>;
} = {
  expiresAt: 0,
  map: new Map(),
};

let lastGoodRealtimePayload: Record<string, unknown> | null = null;
let realtimeInflight: Promise<Record<string, unknown>> | null = null;

registerServerCacheClearer('api-etf-realtime', () => {
  baselineCache = { expiresAt: 0, map: new Map() };
  sparklineCache = { expiresAt: 0, map: new Map() };
  lastGoodRealtimePayload = null;
  realtimeInflight = null;
});

async function fetchTencentQuoteText(symbolsCsv: string): Promise<string | null> {
  const urls = [
    `https://qt.gtimg.cn/q=${symbolsCsv}`,
    `http://qt.gtimg.cn/q=${symbolsCsv}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: { Referer: 'https://gu.qq.com/', 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        const text = new TextDecoder('gbk').decode(buf);
        if (text.includes('="')) return text;
      }
    } catch {
      // try next endpoint
    }
  }
  return null;
}

async function fetchEastmoneyFallbackQuotes(
  symbols: string[]
): Promise<Map<string, { price: number; prevClose: number; changePct: number; turnoverYuan: number; volume: number }>> {
  const map = new Map<string, { price: number; prevClose: number; changePct: number; turnoverYuan: number; volume: number }>();
  const secids = symbols
    .map((s) => {
      const m = s.startsWith('sh') ? '1' : '0';
      const code = s.slice(2);
      return `${m}.${code}`;
    })
    .join(',');
  try {
    const res = await fetch(
      `http://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f2,f3,f5,f6,f12,f13,f18&secids=${encodeURIComponent(secids)}`,
      { cache: 'no-store', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4500) }
    );
    if (!res.ok) return map;
    const json = (await res.json()) as {
      data?: { diff?: { f2?: number; f3?: number; f5?: number; f6?: number; f12?: string; f13?: number; f18?: number }[] };
    };
    for (const r of json?.data?.diff ?? []) {
      const code = String(r.f12 ?? '').trim();
      if (!code) continue;
      const sym = `${r.f13 === 1 ? 'sh' : 'sz'}${code}`;
      const price = Number(r.f2) || 0;
      if (price <= 0) continue;
      map.set(sym, {
        price,
        prevClose: Number(r.f18) || price,
        changePct: Number(r.f3) || 0,
        turnoverYuan: Number(r.f6) || 0,
        volume: Number(r.f5) || 0,
      });
    }
  } catch {
    // ignore
  }
  return map;
}

function getAshareElapsedMinutes(now: Date): number {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();

  const morningStart = 9 * 60 + 30;
  const morningEnd = 11 * 60 + 30;
  const afternoonStart = 13 * 60;
  const afternoonEnd = 15 * 60;

  if (mins < morningStart) return 240;
  if (mins <= morningEnd) return Math.max(5, mins - morningStart);
  if (mins < afternoonStart) return 120;
  if (mins <= afternoonEnd) return 120 + (mins - afternoonStart);
  return 240;
}

function isTailSession(now: Date): boolean {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return mins >= 14 * 60 + 30 && mins <= 15 * 60 + 5;
}

async function fetch20dAvgTurnover(symbol: string): Promise<number> {
  const bars = await fetchEtfDailyBars(symbol, 21);
  if (bars.length === 0) return 0;
  const todayBj = getBeijingDateString();
  const completed =
    bars[bars.length - 1].date === todayBj && bars.length > 1
      ? bars.slice(0, -1).slice(-20)
      : bars.slice(-20);
  if (completed.length === 0) return 0;
  const sumTurnover = completed.reduce((acc, b) => acc + b.turnoverYuan, 0);
  return sumTurnover / completed.length;
}

async function fetchSparkline(symbol: string): Promise<number[]> {
  const { points } = await fetchEtfMinuteTrends(symbol);
  if (points.length === 0) return [];

  // Sample down to ~40 points for crisp inline SVG sparkline
  const step = Math.max(1, Math.floor(points.length / 40));
  const prices: number[] = [];
  for (let i = 0; i < points.length; i += step) {
    prices.push(points[i].price);
  }
  const lastP = points[points.length - 1].price;
  if (prices[prices.length - 1] !== lastP) {
    prices.push(lastP);
  }
  return prices;
}

async function getBaselines(): Promise<Map<string, number>> {
  const now = Date.now();
  if (now < baselineCache.expiresAt && baselineCache.map.size > 0) {
    return baselineCache.map;
  }
  const map = new Map<string, number>();
  for (let i = 0; i < NATIONAL_TEAM_ETFS.length; i += 6) {
    const batch = NATIONAL_TEAM_ETFS.slice(i, i + 6);
    const entries = await Promise.all(
      batch.map(async (etf) => {
        const sym = `${etf.market}${etf.code}`;
        const avg = await fetch20dAvgTurnover(sym).catch(() => 0);
        return [sym, avg] as const;
      })
    );
    for (const [k, v] of entries) map.set(k, v);
  }
  const validCount = Array.from(map.values()).filter((v) => v > 0).length;
  if (validCount >= 6) {
    baselineCache = { expiresAt: now + 10 * 60 * 1000, map };
  }
  return map;
}

async function getSparklines(): Promise<Map<string, number[]>> {
  const now = Date.now();
  if (now < sparklineCache.expiresAt && sparklineCache.map.size > 0) {
    return sparklineCache.map;
  }
  const map = new Map<string, number[]>();
  for (let i = 0; i < NATIONAL_TEAM_ETFS.length; i += 6) {
    const batch = NATIONAL_TEAM_ETFS.slice(i, i + 6);
    const entries = await Promise.all(
      batch.map(async (etf) => {
        const sym = `${etf.market}${etf.code}`;
        const pts = await fetchSparkline(sym).catch(() => [] as number[]);
        return [sym, pts] as const;
      })
    );
    for (const [k, v] of entries) map.set(k, v);
  }
  const validCount = Array.from(map.values()).filter((v) => v.length > 0).length;
  if (validCount >= 6) {
    sparklineCache = {
      expiresAt: now + getDynamicCacheTtlMs(10_000, 60_000),
      map,
    };
  }
  return map;
}

async function handleGET() {
  await connection();
  try {
    if (realtimeInflight) {
      const shared = await realtimeInflight;
      return NextResponse.json(shared);
    }

    const task = (async (): Promise<Record<string, unknown>> => {
      const config = readConfig();
      const threshold = config.volumeRatioThreshold || 1.8;
      const etfSymbols = NATIONAL_TEAM_ETFS.map((e) => `${e.market}${e.code}`);
      const allSymbolList = [
        ...BENCHMARK_INDICES.map((b) => b.symbol),
        ...etfSymbols,
      ];
      const allSymbols = allSymbolList.join(',');

      const [txText, baselines, sparklines] = await Promise.all([
        fetchTencentQuoteText(allSymbols),
        getBaselines().catch(() => new Map<string, number>()),
        getSparklines().catch(() => new Map<string, number[]>()),
      ]);

      const emFallback = txText ? null : await fetchEastmoneyFallbackQuotes(allSymbolList);
      if (!txText && (!emFallback || emFallback.size === 0)) {
        if (lastGoodRealtimePayload) {
          return { ...lastGoodRealtimePayload, stale: true };
        }
        throw new Error('腾讯与东财实时宽基行情均暂时超时');
      }

      const lines = txText ? txText.split('\n').filter((l) => l.includes('="')) : [];

      const parseLine = (sym: string): string[] | null => {
        const line = lines.find((l) => l.startsWith(`v_${sym}=`));
        if (!line) return null;
        const match = line.match(/="([^"]*)"/);
        if (!match) return null;
        const fields = match[1].split('~');
        return fields.length >= 38 ? fields : null;
      };

      const benchmarks: BenchmarkIndexItem[] = [];
      for (const b of BENCHMARK_INDICES) {
        const fields = parseLine(b.symbol);
        if (fields) {
          benchmarks.push({
            symbol: b.symbol,
            name: b.name,
            price: Number(fields[3]) || 0,
            changePct: Number(fields[32]) || 0,
          });
        } else {
          const fb = emFallback?.get(b.symbol);
          if (fb) {
            benchmarks.push({
              symbol: b.symbol,
              name: b.name,
              price: fb.price,
              changePct: fb.changePct,
            });
          }
        }
      }

    const now = new Date();
    const elapsedMins = getAshareElapsedMinutes(now);
    const tailWindow = isTailSession(now);

    const items: EtfRealtimeItem[] = [];

    for (const etf of NATIONAL_TEAM_ETFS) {
      const sym = `${etf.market}${etf.code}`;
      const fields = parseLine(sym);
      const fb = !fields ? emFallback?.get(sym) : undefined;
      if (!fields && !fb) continue;

      const price = fields ? Number(fields[3]) || 0 : fb!.price;
      const prevClose = fields ? Number(fields[4]) || 0 : fb!.prevClose;
      const open = fields ? Number(fields[5]) || 0 : fb!.price;
      const volumeShares = fields ? (Number(fields[6]) || 0) * 100 : fb!.volume * 100;
      const changePct = fields ? Number(fields[32]) || 0 : fb!.changePct;
      const high = fields ? Number(fields[33]) || 0 : fb!.price;
      const low = fields ? Number(fields[34]) || 0 : fb!.price;
      const turnoverYuan = fields ? (Number(fields[37]) || 0) * 10000 : fb!.turnoverYuan;

      const baselineVal = baselines.get(sym) ?? 0;
      const avg20dTurnoverYuan = baselineVal;
      const expectedSoFar = baselineVal > 0 ? baselineVal * (elapsedMins / 240) : 0;
      const volumeRatio =
        expectedSoFar > 0 ? Number((turnoverYuan / expectedSoFar).toFixed(2)) : 1;

      let signalLevel: 'NORMAL' | 'WATCH' | 'ALERT' = 'NORMAL';
      let signalReason = baselineVal > 0 ? '量能平稳' : '20日基准待补充';

      if (baselineVal > 0 && (volumeRatio >= threshold || turnoverYuan >= baselineVal * 1.5)) {
        signalLevel = 'ALERT';
        signalReason = tailWindow
          ? `尾盘放量 ${volumeRatio}x，疑似护盘资金介入`
          : `盘中显著放量 ${volumeRatio}x，重点关注`;
      } else if (baselineVal > 0 && volumeRatio >= 1.3) {
        signalLevel = 'WATCH';
        signalReason = tailWindow
          ? `尾盘温和放量 ${volumeRatio}x`
          : `量能温和放大 ${volumeRatio}x`;
      }

      items.push({
        ...etf,
        price,
        prevClose,
        open,
        high,
        low,
        changePct,
        volumeShares,
        turnoverYuan,
        avg20dTurnoverYuan,
        volumeRatio,
        signalLevel,
        signalReason,
        sparkline: sparklines.get(sym) ?? [],
        updatedAt: now.toISOString(),
      });
    }

    const totalTurnoverYi = Number(
      (items.reduce((acc, item) => acc + item.turnoverYuan, 0) / 1e8).toFixed(2)
    );
    const alertCount = items.filter((i) => i.signalLevel === 'ALERT').length;
    const watchCount = items.filter((i) => i.signalLevel === 'WATCH').length;

    // Three-factor Resonance Score (0-100)
    const coreEtfs = items.filter(
      (i) => i.tier === '核心主力' || i.tier === '小盘流动性'
    );
    const avgCoreRatio =
      coreEtfs.length > 0
        ? coreEtfs.reduce((s, i) => s + i.volumeRatio, 0) / coreEtfs.length
        : 1;
    // Factor 1: Volume Pulse (0 - 50)
    const volumeFactor = Math.round(
      Math.max(0, Math.min(50, ((avgCoreRatio - 0.6) / 1.4) * 50))
    );

    // Factor 2: Counter-trend Divergence (0 - 25)
    const hs300 = benchmarks.find((b) => b.symbol === 'sh000300');
    const etf300 = items.find((i) => i.code === '510300');
    let divergenceFactor = 0;
    if (hs300 && etf300) {
      divergenceFactor = 6;
      const spread = etf300.changePct - hs300.changePct;
      if (hs300.changePct < 0 && avgCoreRatio >= 1.1) {
        divergenceFactor = Math.round(
          Math.min(25, 12 + Math.abs(hs300.changePct) * 5 + Math.max(0, spread) * 6)
        );
      } else if (spread > 0.1) {
        divergenceFactor = Math.round(Math.min(22, 10 + spread * 12));
      }
    }

    // Factor 3: Synergy & Tail Window (0 - 25)
    const activeSynergy = alertCount * 6 + watchCount * 2.5 + (tailWindow ? 6 : 0);
    const synergyFactor = Math.round(Math.min(25, activeSynergy));

    const totalScore = Math.min(
      100,
      volumeFactor + divergenceFactor + synergyFactor
    );
    let level: ResonanceScore['level'] = '静默潜伏';
    let summary = '各宽基量能平稳，暂未观测到明显护盘共振信号';
    if (totalScore >= 75) {
      level = '强力护盘';
      summary = '多只核心宽基同步放量共振，疑似大资金强力托底';
    } else if (totalScore >= 52) {
      level = '积极托底';
      summary = '核心宽基出现明显放量或抗跌背离，资金托底意愿增强';
    } else if (totalScore >= 30) {
      level = '温和关注';
      summary = '部分宽基量能温和放大，建议留意尾盘动向';
    }

    const resonanceScore: ResonanceScore = {
      totalScore,
      level,
      volumeFactor,
      divergenceFactor,
      synergyFactor,
      summary,
    };

      const payload: Record<string, unknown> = {
        updatedAt: now.toISOString(),
        elapsedMins,
        tailWindow,
        threshold,
        totalTurnoverYi,
        alertCount,
        watchCount,
        resonanceScore,
        benchmarks,
        items,
      };
      if (items.length > 0) {
        lastGoodRealtimePayload = payload;
      }
      return payload;
    })();

    realtimeInflight = task;
    try {
      const payload = await task;
      return NextResponse.json(payload);
    } finally {
      if (realtimeInflight === task) realtimeInflight = null;
    }
  } catch (err) {
    if (lastGoodRealtimePayload) {
      return NextResponse.json({ ...lastGoodRealtimePayload, stale: true });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '获取实时行情异常' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
