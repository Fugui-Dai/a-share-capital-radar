import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { GLOBAL_MARKET_IDS, type GlobalMarketId } from '@/lib/global-markets';
import { getGlobalMarketFeedBundle } from '@/lib/global-market-feeds';
import {
  buildAllGlobalSummaries,
  readGlobalPaperStore,
  withGlobalPaperLock,
  writeGlobalPaperStore,
} from '@/lib/global-paper-trading';
import { runAllGlobalMarketsQuantCycle } from '@/lib/global-quant-trader';

function resolveTarget(raw: unknown): GlobalMarketId | 'ALL' {
  if (typeof raw === 'string' && (GLOBAL_MARKET_IDS as string[]).includes(raw)) {
    return raw as GlobalMarketId;
  }
  return 'ALL';
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const force = Boolean(body?.force);
    const targetMarket = resolveTarget(body?.market);
    const newsHeadlines = Array.isArray(body?.newsHeadlines) ? body.newsHeadlines : [];

    const feeds = await getGlobalMarketFeedBundle(force);

    const result = await withGlobalPaperLock(async () => {
      const store = readGlobalPaperStore();
      const outcomes = runAllGlobalMarketsQuantCycle(store.accounts, feeds, {
        targetMarket,
        force,
        newsHeadlines,
      });
      writeGlobalPaperStore(store);
      const summaries = buildAllGlobalSummaries(store, feeds.assets, feeds.fx);

      let totalExecuted = 0;
      const executedByMarket: Partial<Record<GlobalMarketId, number>> = {};
      for (const m of GLOBAL_MARKET_IDS) {
        executedByMarket[m] = outcomes[m].executedCount;
        totalExecuted += outcomes[m].executedCount;
      }
      return { summaries, totalExecuted, executedByMarket };
    });

    return NextResponse.json({
      ok: true,
      feeds,
      summaries: result.summaries,
      totalExecuted: result.totalExecuted,
      executedByMarket: result.executedByMarket,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '全球量化引擎巡检失败' },
      { status: 500 }
    );
  }
}

export const POST = withTenantRoute(handlePOST);
