import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchAShareQuantPool, fetchEtfDailyBars } from '@/lib/eastmoney-etf';
import { fetchBatchLiveQuotes } from '@/lib/live-quotes';

function calcBarsTechMetrics(bars: { high: number; low: number; close: number }[], livePrice: number): {
  recentCloses: number[];
  atr14Pct: number | null;
  rsi14: number | null;
} {
  const closes = bars.map((b) => b.close).filter((c) => Number.isFinite(c) && c > 0);
  if (livePrice > 0 && closes.length > 0 && Math.abs(closes[closes.length - 1] - livePrice) / livePrice > 0.0005) {
    closes[closes.length - 1] = livePrice;
  }
  let atr14Pct: number | null = null;
  if (bars.length >= 15 && livePrice > 0) {
    let trSum = 0;
    const start = bars.length - 14;
    for (let i = start; i < bars.length; i++) {
      const prevC = bars[i - 1].close;
      const tr = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - prevC), Math.abs(bars[i].low - prevC));
      trSum += tr;
    }
    atr14Pct = Number((((trSum / 14) / livePrice) * 100).toFixed(2));
  }
  let rsi14: number | null = null;
  if (closes.length >= 15) {
    let gains = 0;
    let losses = 0;
    const start = closes.length - 14;
    for (let i = start; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gains += diff;
      else losses += -diff;
    }
    rsi14 = losses === 0 ? (gains === 0 ? 50 : 100) : Number((100 - 100 / (1 + gains / losses)).toFixed(1));
  }
  return { recentCloses: closes.slice(-32), atr14Pct, rsi14 };
}

async function handleGET(req: NextRequest) {
  await connection();
  try {
    const force = req.nextUrl.searchParams.get('force') === '1';
    const snap = await fetchAShareQuantPool(force);

    // 30s lightweight live reprice on Top 360 promoted finalists & 15m cached daily K-lines on Top 120
    const topCodes = [
      ...snap.stocks.slice(0, 300).map((s) => s.tsCode),
      ...snap.etfs.slice(0, 60).map((e) => e.tsCode),
    ];
    const barTargetCodes = [
      ...snap.stocks.slice(0, 96).map((s) => s.tsCode),
      ...snap.etfs.slice(0, 24).map((e) => e.tsCode),
    ];
    const fetchBarsInWaves = async (codes: string[]) => {
      const entries: (readonly [string, Awaited<ReturnType<typeof fetchEtfDailyBars>>])[] = [];
      for (let i = 0; i < codes.length; i += 32) {
        if (i > 0) await new Promise((r) => setTimeout(r, 90));
        const wave = codes.slice(i, i + 32);
        const res = await Promise.all(
          wave.map(async (c) => {
            const bars = await fetchEtfDailyBars(c, 34).catch(() => []);
            return [c, bars] as const;
          })
        );
        entries.push(...res);
      }
      return entries;
    };
    const [quotesMap, barsEntries] = await Promise.all([
      fetchBatchLiveQuotes(topCodes).catch(() => new Map()),
      fetchBarsInWaves(barTargetCodes),
    ]);
    const barsMap = new Map(barsEntries);

    const stocks = snap.stocks.map((s) => {
      const q = quotesMap.get(s.tsCode);
      const px = q && q.price > 0 ? q.price : s.price;
      const dailyBars = barsMap.get(s.tsCode) ?? [];
      const tech = dailyBars.length >= 5 ? calcBarsTechMetrics(dailyBars, px) : null;
      return {
        ...s,
        price: px,
        changePct: q && q.price > 0 ? q.changePct : s.changePct,
        mainNetYi: q && q.price > 0 ? (q.mainNetYi ?? s.mainNetYi) : s.mainNetYi,
        superLargeYi: q && q.price > 0 ? (q.superLargeYi ?? s.superLargeYi) : s.superLargeYi,
        ...(tech ?? {}),
      };
    });

    const etfs = snap.etfs.map((e) => {
      const q = quotesMap.get(e.tsCode);
      const px = q && q.price > 0 ? q.price : e.price;
      const dailyBars = barsMap.get(e.tsCode) ?? [];
      const tech = dailyBars.length >= 5 ? calcBarsTechMetrics(dailyBars, px) : null;
      return {
        ...e,
        price: px,
        changePct: q && q.price > 0 ? q.changePct : e.changePct,
        ...(tech ?? {}),
      };
    });

    return NextResponse.json({
      ok: true,
      stats: snap.stats ?? {
        rawUniverseCount: stocks.length + etfs.length,
        etfRawCount: etfs.length,
        eligibleCount: stocks.length,
        promotedCount: stocks.length + etfs.length,
        scanMs: 0,
        updatedAt: new Date().toISOString(),
      },
      etfs,
      stocks,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '全市场A股量化漏斗扫盘失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
