import { withTenantRoute } from '@/lib/tenant-route';
import { isCurrentTenantOwner } from '@/lib/tenant-context';
import { connection, NextRequest, NextResponse } from 'next/server';
import { runMarketHistoricalBacktest, type BacktestHorizonDays } from '@/lib/backtest-engine';
import {
  fetchClearedSymbolsLivePricesGlobal,
  getGlobalMarketFeedBundle,
} from '@/lib/global-market-feeds';
import { GLOBAL_MARKET_IDS, type GlobalMarketId } from '@/lib/global-markets';
import { buildAllGlobalSummaries, readGlobalPaperStore } from '@/lib/global-paper-trading';
import { fetchBatchLiveQuotes } from '@/lib/live-quotes';
import { readPaperAccount, repricePaperAccount } from '@/lib/paper-trading';
import {
  rollbackEvolutionToBaseline,
  runShadowBacktestPromotion,
  syncAShareEvolution,
  syncGlobalMarketEvolution,
  withEvolutionLock,
  type EvolutionMarketId,
} from '@/lib/strategy-evolution';
import {
  getStrategyPlaybook,
  readStrategyFactorsMarkdown,
  syncStrategyFactorsMarkdown,
  type FactorMultiplierSet,
} from '@/lib/strategy-playbook';
import { buildBillAttribution } from '@/lib/ths-analytics';

async function handleGET() {
  await connection();
  try {
    const { profiles, playbook } = await withEvolutionLock(async () => {
      const aAcc = readPaperAccount();
      const gStore = readGlobalPaperStore();
      const aProfile = syncAShareEvolution(aAcc);
      const allProfiles = {
        A: aProfile,
        ...Object.fromEntries(
          GLOBAL_MARKET_IDS.map((m) => [m, syncGlobalMarketEvolution(m, gStore.accounts[m])])
        ),
      };
      const pb = getStrategyPlaybook(true);
      if (isCurrentTenantOwner()) {
        syncStrategyFactorsMarkdown(pb, allProfiles as Record<EvolutionMarketId, typeof aProfile>);
      }
      return { profiles: allProfiles, playbook: pb };
    });

    return NextResponse.json({
      ok: true,
      dataFile: 'data/strategy-evolution.json',
      playbookFile: 'data/strategy-playbook.json',
      docsFile: 'docs/STRATEGY_FACTORS.md',
      docsMarkdown: readStrategyFactorsMarkdown(),
      profiles,
      playbook: playbook.active,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '读取策略自进化档案失败' },
      { status: 500 }
    );
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: '无效的 JSON 请求体' }, { status: 400 });
    }
    const action = String(body?.action ?? '');
    const marketRaw = String(body?.market ?? 'A');
    const validMarkets = ['ALL', 'A', ...GLOBAL_MARKET_IDS];
    if (!validMarkets.includes(marketRaw)) {
      return NextResponse.json({ error: '无效的市场标识' }, { status: 400 });
    }

    if (action === 'ROLLBACK') {
      const { store } = await withEvolutionLock(() =>
        rollbackEvolutionToBaseline(marketRaw as EvolutionMarketId | 'ALL')
      );
      const playbook = getStrategyPlaybook(true);
      return NextResponse.json({
        ok: true,
        profiles: store.profiles,
        playbook: playbook.active,
        docsFile: 'docs/STRATEGY_FACTORS.md',
        docsMarkdown: readStrategyFactorsMarkdown(),
      });
    }

    if (action === 'SHADOW_PROMOTE' && marketRaw !== 'ALL') {
      const targetMarket = marketRaw as EvolutionMarketId;
      let profile;
      if (targetMarket === 'A') {
        const aAcc = readPaperAccount();
        const aSum = repricePaperAccount(aAcc, new Map());
        const heldSet = new Set(aAcc.positions.map((p) => p.tsCode));
        const clearedCodes = Array.from(
          new Set(aAcc.trades.filter((t) => t.side === 'SELL' && !heldSet.has(t.tsCode)).map((t) => t.tsCode))
        );
        const qMap = await fetchBatchLiveQuotes(clearedCodes).catch(() => new Map());
        const liveMap: Record<string, number> = {};
        for (const c of clearedCodes) {
          const q = qMap.get(c);
          if (q && q.price > 0) liveMap[c] = q.price;
        }
        const attr = buildBillAttribution({
          market: 'A',
          summaryA: aSum,
          livePricesMap: liveMap,
        });
        profile = await withEvolutionLock(() =>
          syncAShareEvolution(aAcc, { exitVerdicts: attr.clearedItems })
        );
      } else {
        const gStore = readGlobalPaperStore();
        const m = targetMarket as GlobalMarketId;
        const acc = gStore.accounts[m];
        const heldSet = new Set(acc.positions.map((p) => p.symbol));
        const clearedSyms = Array.from(
          new Set(acc.trades.filter((t) => t.realizedPnlRmb !== null && !heldSet.has(t.symbol)).map((t) => t.symbol))
        );
        const [liveMap, feedBundle] = await Promise.all([
          fetchClearedSymbolsLivePricesGlobal(m, clearedSyms).catch(() => new Map<string, number>()),
          getGlobalMarketFeedBundle(false),
        ]);
        const summaries = buildAllGlobalSummaries(gStore, feedBundle.assets, feedBundle.fx);
        const attr = buildBillAttribution({
          market: m,
          globalSummary: summaries[m],
          globalAssets: feedBundle.assets[m],
          fx: feedBundle.fx,
          livePricesMap: liveMap,
        });
        profile = await withEvolutionLock(() =>
          syncGlobalMarketEvolution(m, acc, { exitVerdicts: attr.clearedItems })
        );
      }

      const { summary, profiles } = await runShadowBacktestPromotion(
        targetMarket,
        profile,
        (m, horizon: 90, opts?: { overrideMultipliers?: FactorMultiplierSet }) =>
          runMarketHistoricalBacktest(m, horizon as BacktestHorizonDays, opts)
      );
      const playbook = getStrategyPlaybook(true);
      return NextResponse.json({
        ok: true,
        shadowValidation: summary,
        profiles,
        playbook: playbook.active,
        docsFile: 'docs/STRATEGY_FACTORS.md',
        docsMarkdown: readStrategyFactorsMarkdown(),
      });
    }

    return NextResponse.json({ error: '不支持的操作类型' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '操作策略进化失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
export const POST = withTenantRoute(handlePOST);
