import { connection, NextRequest, NextResponse } from 'next/server';
import {
  runMarketHistoricalBacktest,
  type BacktestHorizonDays,
} from '@/lib/backtest-engine';
import { ALL_MARKET_TABS, type AllMarketTabId } from '@/lib/global-markets';

export async function POST(req: NextRequest) {
  await connection();
  try {
    const body = await req.json().catch(() => null);
    const marketRaw = String(body?.market ?? 'US').toUpperCase();
    const market: AllMarketTabId = (ALL_MARKET_TABS as string[]).includes(marketRaw)
      ? (marketRaw as AllMarketTabId)
      : 'US';
    const rawDays = Number(body?.horizonDays);
    const horizonDays: BacktestHorizonDays =
      rawDays === 90 || rawDays === 180 || rawDays === 250 ? rawDays : 180;

    const result = await runMarketHistoricalBacktest(market, horizonDays);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '历史回测推演失败' },
      { status: 503 }
    );
  }
}
