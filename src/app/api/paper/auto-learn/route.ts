import { connection, NextRequest, NextResponse } from 'next/server';
import { withTenantRoute } from '@/lib/tenant-route';
import { isCurrentTenantOwner } from '@/lib/tenant-context';
import { ALL_MARKET_TABS, type AllMarketTabId } from '@/lib/global-markets';
import {
  readAutoLearningState,
  runFullAutoLearningCycle,
} from '@/lib/auto-learning-orchestrator';

export const GET = withTenantRoute(async () => {
  await connection();
  const state = readAutoLearningState();
  return NextResponse.json({
    ok: true,
    isOwner: isCurrentTenantOwner(),
    state,
  });
});

export const POST = withTenantRoute(async (req: NextRequest) => {
  await connection();
  if (!isCurrentTenantOwner()) {
    return NextResponse.json(
      { ok: false, error: '仅主机管理员可触发全市场一键学习进化' },
      { status: 403 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    markets?: string[];
  };
  const markets = Array.isArray(body.markets)
    ? (body.markets.filter((m): m is AllMarketTabId =>
        (ALL_MARKET_TABS as readonly string[]).includes(m)
      ))
    : undefined;

  const state = await runFullAutoLearningCycle({
    markets: markets && markets.length > 0 ? markets : undefined,
    source: 'ONE_CLICK',
  });

  return NextResponse.json({
    ok: true,
    state,
  });
});
