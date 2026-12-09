import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchAShareQuantPool, fetchEtfDailyBars } from '@/lib/eastmoney-etf';
import { getGlobalMarketFeedBundle } from '@/lib/global-market-feeds';
import { GLOBAL_MARKET_IDS, type AllMarketTabId, type GlobalMarketId } from '@/lib/global-markets';
import { readGlobalPaperStore } from '@/lib/global-paper-trading';
import { readPaperAccount } from '@/lib/paper-trading';
import { buildCorrelationMatrix } from '@/lib/quant-alpha-engine';

function isGlobalMarketId(v: string): v is GlobalMarketId {
  return (GLOBAL_MARKET_IDS as string[]).includes(v);
}

async function handleGET(req: NextRequest) {
  await connection();
  try {
    const marketRaw = (req.nextUrl.searchParams.get('market') ?? 'A').toUpperCase();
    if (marketRaw === 'ALL') {
      const accountA = readPaperAccount();
      const store = readGlobalPaperStore();
      const feeds = await getGlobalMarketFeedBundle(false);
      const targets: { symbol: string; name: string; closes: number[] }[] = [];

      const aHeld = accountA.positions.slice(0, 4);
      const aBars = await Promise.all(
        aHeld.map((p) => fetchEtfDailyBars(p.tsCode, 32).catch(() => []))
      );
      aHeld.forEach((p, idx) => {
        const closes = aBars[idx].map((b) => b.close);
        if (closes.length >= 10) {
          targets.push({ symbol: p.tsCode, name: `[A] ${p.name}`, closes });
        }
      });

      for (const m of GLOBAL_MARKET_IDS) {
        const acc = store.accounts[m];
        const assetMap = new Map((feeds.assets[m] ?? []).map((a) => [a.symbol, a]));
        for (const p of acc.positions.slice(0, 2)) {
          const a = assetMap.get(p.symbol);
          if (a?.recentCloses && a.recentCloses.length >= 10 && targets.length < 10) {
            targets.push({ symbol: p.symbol, name: `[${m}] ${p.name}`, closes: a.recentCloses });
          }
        }
      }

      if (targets.length < 4) {
        const hs300 = await fetchEtfDailyBars('510300.SH', 32).catch(() => []);
        if (hs300.length >= 10) {
          targets.push({ symbol: '510300.SH', name: '[A] 沪深300', closes: hs300.map((b) => b.close) });
        }
        for (const [m, sym] of [
          ['US', 'SPY'],
          ['HK', '2800.HK'],
          ['JP', '1306.T'],
          ['FUT', 'GC=F'],
          ['CRYPTO', 'BTC-USDT'],
        ] as const) {
          if (targets.length >= 8) break;
          const hit = (feeds.assets[m] ?? []).find((a) => a.symbol === sym);
          if (hit?.recentCloses && hit.recentCloses.length >= 10 && !targets.some((t) => t.symbol === sym)) {
            targets.push({ symbol: hit.symbol, name: `[${m}] ${hit.name}`, closes: hit.recentCloses });
          }
        }
      }

      const totalHoldingCount =
        accountA.positions.length +
        GLOBAL_MARKET_IDS.reduce((s, m) => s + store.accounts[m].positions.length, 0);

      return NextResponse.json({
        ok: true,
        market: 'ALL',
        holdingCount: totalHoldingCount,
        ...buildCorrelationMatrix(targets.slice(0, 10)),
      });
    }

    const market: AllMarketTabId =
      marketRaw === 'A' || isGlobalMarketId(marketRaw) ? (marketRaw as AllMarketTabId) : 'A';

    if (market === 'A') {
      const account = readPaperAccount();
      const targets = account.positions.map((p) => ({ symbol: p.tsCode, name: p.name }));
      if (targets.length < 3) {
        const pool = await fetchAShareQuantPool().catch(() => ({ etfs: [], stocks: [] }));
        for (const st of pool.stocks.slice(0, 6)) {
          if (targets.length >= 6) break;
          if (!targets.some((t) => t.symbol === st.tsCode)) {
            targets.push({ symbol: st.tsCode, name: st.name });
          }
        }
      }
      const barsList = await Promise.all(
        targets.slice(0, 8).map((t) => fetchEtfDailyBars(t.symbol, 32).catch(() => []))
      );
      const series = targets
        .slice(0, 8)
        .map((t, idx) => ({
          symbol: t.symbol,
          name: t.name,
          closes: barsList[idx].map((b) => b.close),
        }))
        .filter((s) => s.closes.length >= 10);

      return NextResponse.json({
        ok: true,
        market,
        holdingCount: account.positions.length,
        ...buildCorrelationMatrix(series),
      });
    }

    const store = readGlobalPaperStore();
    const acc = store.accounts[market];
    const feeds = await getGlobalMarketFeedBundle(false);
    const assetMap = new Map((feeds.assets[market] ?? []).map((a) => [a.symbol, a]));
    const targets: { symbol: string; name: string; closes: number[] }[] = [];

    for (const pos of acc.positions) {
      const a = assetMap.get(pos.symbol);
      if (a?.recentCloses && a.recentCloses.length >= 10) {
        targets.push({ symbol: pos.symbol, name: pos.name, closes: a.recentCloses });
      }
    }
    if (targets.length < 3) {
      for (const a of (feeds.assets[market] ?? []).slice(0, 8)) {
        if (targets.length >= 6) break;
        if (
          a.dataHealthy &&
          a.recentCloses &&
          a.recentCloses.length >= 10 &&
          !targets.some((t) => t.symbol === a.symbol)
        ) {
          targets.push({ symbol: a.symbol, name: a.name, closes: a.recentCloses });
        }
      }
    }

    return NextResponse.json({
      ok: true,
      market,
      holdingCount: acc.positions.length,
      ...buildCorrelationMatrix(targets.slice(0, 8)),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '计算持仓相关性矩阵失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
