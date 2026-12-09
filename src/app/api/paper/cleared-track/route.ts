import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { fetchEtfDailyBars } from '@/lib/eastmoney-etf';
import {
  fetchClearedSymbolsLivePricesGlobal,
  fetchSymbolHistoryForChart,
} from '@/lib/global-market-feeds';
import { GLOBAL_MARKET_IDS, type AllMarketTabId, type GlobalMarketId } from '@/lib/global-markets';
import { readGlobalPaperStore } from '@/lib/global-paper-trading';
import { fetchBatchLiveQuotes } from '@/lib/live-quotes';
import { readPaperAccount } from '@/lib/paper-trading';

function isGlobalMarketId(val: unknown): val is GlobalMarketId {
  return typeof val === 'string' && (GLOBAL_MARKET_IDS as string[]).includes(val);
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawMarket = body?.market;
    const market: AllMarketTabId =
      rawMarket === 'A' || isGlobalMarketId(rawMarket) ? rawMarket : 'A';
    const requestedSymbol =
      typeof body?.symbolForChart === 'string' ? body.symbolForChart.trim() : '';

    if (market === 'A') {
      const account = readPaperAccount();
      const heldSet = new Set(account.positions.map((p) => p.tsCode));
      const clearedCodes = Array.from(
        new Set(
          account.trades
            .filter((t) => t.side === 'SELL' && !heldSet.has(t.tsCode))
            .map((t) => t.tsCode)
        )
      );
      const quotesMap = await fetchBatchLiveQuotes(clearedCodes).catch(() => new Map());
      const livePrices: Record<string, number> = {};
      for (const code of clearedCodes) {
        const q = quotesMap.get(code);
        if (q && q.price > 0) livePrices[code] = q.price;
      }

      const fallbackSym =
        clearedCodes[0] ?? account.positions[0]?.tsCode ?? account.trades[0]?.tsCode ?? '';
      const chartSymbol = requestedSymbol || fallbackSym;

      const [chartRaw, benchRaw] = await Promise.all([
        chartSymbol
          ? fetchEtfDailyBars(chartSymbol, 90).catch(() => [])
          : Promise.resolve([]),
        fetchEtfDailyBars('sh000300', 65).catch(() => []),
      ]);

      return NextResponse.json({
        ok: true,
        market,
        livePrices,
        chartSymbol,
        chartBars: chartRaw.map((b) => ({
          date: b.date,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        })),
        benchmarkLabel: '沪深300',
        benchmarkBars: benchRaw.map((b) => ({ date: b.date, close: b.close })),
      });
    }

    const store = readGlobalPaperStore();
    const acc = store.accounts[market];
    const heldSet = new Set(acc.positions.map((p) => p.symbol));
    const clearedSymbols = Array.from(
      new Set(
        acc.trades
          .filter((t) => t.realizedPnlRmb !== null && !heldSet.has(t.symbol))
          .map((t) => t.symbol)
      )
    );

    const benchSymbol =
      market === 'HK'
        ? '^HSI'
        : market === 'US'
          ? '^GSPC'
          : market === 'JP'
            ? '^N225'
            : market === 'KR'
              ? '^KS11'
              : market === 'TW'
                ? '^TWII'
                : market === 'FUT'
                  ? 'GC=F'
                  : 'BTC-USDT-SWAP';
    const benchmarkLabel =
      market === 'HK'
        ? '恒生指数'
        : market === 'US'
          ? '标普500'
          : market === 'JP'
            ? '日经225'
            : market === 'KR'
              ? '韩国KOSPI'
              : market === 'TW'
                ? '台湾加权'
                : market === 'FUT'
                  ? 'COMEX黄金'
                  : 'BTC永续';

    const fallbackSym =
      clearedSymbols[0] ?? acc.positions[0]?.symbol ?? acc.trades[0]?.symbol ?? '';
    const chartSymbol = requestedSymbol || fallbackSym;

    const [pricesMap, chartBars, benchBars] = await Promise.all([
      fetchClearedSymbolsLivePricesGlobal(market, clearedSymbols),
      chartSymbol
        ? fetchSymbolHistoryForChart(market, chartSymbol).catch(() => [])
        : Promise.resolve([]),
      fetchSymbolHistoryForChart(market, benchSymbol).catch(() => []),
    ]);

    const livePrices: Record<string, number> = {};
    for (const [k, v] of pricesMap.entries()) livePrices[k] = v;

    return NextResponse.json({
      ok: true,
      market,
      livePrices,
      chartSymbol,
      chartBars: chartBars.slice(-90),
      benchmarkLabel,
      benchmarkBars: benchBars.slice(-65).map((b) => ({ date: b.date, close: b.close })),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '清仓追踪数据拉取失败' },
      { status: 500 }
    );
  }
}

export const POST = withTenantRoute(handlePOST);
