import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchAShareQuantPool } from '@/lib/eastmoney-etf';
import { fetchBatchLiveQuotes } from '@/lib/live-quotes';

export async function GET(req: NextRequest) {
  await connection();
  try {
    const force = req.nextUrl.searchParams.get('force') === '1';
    const snap = await fetchAShareQuantPool(force);

    // 30s lightweight live reprice on Top 90 promoted finalists
    const topCodes = [
      ...snap.stocks.slice(0, 70).map((s) => s.tsCode),
      ...snap.etfs.slice(0, 20).map((e) => e.tsCode),
    ];
    const quotesMap = await fetchBatchLiveQuotes(topCodes).catch(() => new Map());

    const stocks = snap.stocks.map((s) => {
      const q = quotesMap.get(s.tsCode);
      return q && q.price > 0
        ? {
            ...s,
            price: q.price,
            changePct: q.changePct,
            mainNetYi: q.mainNetYi ?? s.mainNetYi,
            superLargeYi: q.superLargeYi ?? s.superLargeYi,
          }
        : s;
    });

    const etfs = snap.etfs.map((e) => {
      const q = quotesMap.get(e.tsCode);
      return q && q.price > 0 ? { ...e, price: q.price, changePct: q.changePct } : e;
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
