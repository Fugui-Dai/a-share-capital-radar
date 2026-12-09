import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import {
  runMarketHistoricalBacktest,
  type BacktestHorizonDays,
  type BacktestScreeningRules,
  type BacktestUniverseMode,
} from '@/lib/backtest-engine';
import { ALL_MARKET_TABS, type AllMarketTabId } from '@/lib/global-markets';

function optFiniteNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

async function handlePOST(req: NextRequest) {
  await connection();
  try {
    const body = await req.json().catch(() => null);
    const marketRaw = String(body?.market ?? 'US').toUpperCase();
    const market: AllMarketTabId = (ALL_MARKET_TABS as string[]).includes(marketRaw)
      ? (marketRaw as AllMarketTabId)
      : 'US';
    const rawDays = Number(body?.horizonDays);
    const horizonDays: BacktestHorizonDays =
      rawDays === 90 || rawDays === 180 || rawDays === 250 || rawDays === 500 || rawDays === 750
        ? rawDays
        : 180;
    const universeMode: BacktestUniverseMode | undefined =
      body?.universeMode === 'FIXED_BENCHMARK' || body?.universeMode === 'LIVE_POOL'
        ? body.universeMode
        : undefined;

    const rawRules = body?.screeningRules as Record<string, unknown> | undefined;
    const screeningRules: BacktestScreeningRules | undefined = rawRules
      ? {
          minRoePct: optFiniteNum(rawRules.minRoePct),
          maxPeTtm: optFiniteNum(rawRules.maxPeTtm),
          minMainNetYi: optFiniteNum(rawRules.minMainNetYi),
          minMom20dPct: optFiniteNum(rawRules.minMom20dPct),
          maxAtrPct: optFiniteNum(rawRules.maxAtrPct),
          customStopLossPct: optFiniteNum(rawRules.customStopLossPct),
          customTrailingDropPct: optFiniteNum(rawRules.customTrailingDropPct),
        }
      : undefined;

    const result = await runMarketHistoricalBacktest(market, horizonDays, {
      screeningRules,
      universeMode,
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '历史回测推演失败' },
      { status: 503 }
    );
  }
}

export const POST = withTenantRoute(handlePOST);
