import { withTenantRoute } from '@/lib/tenant-route';
import { connection, NextRequest, NextResponse } from 'next/server';
import { fetchAShareQuantPool, fetchEtfDailyBars } from '@/lib/eastmoney-etf';
import {
  buildPointInTimeSnapshotsFromSeries,
  readFeatureSnapshots,
  writeFeatureSnapshots,
} from '@/lib/feature-store';
import { fetchGlobalMarketHistoricalBars, getGlobalMarketFeedBundle } from '@/lib/global-market-feeds';
import { ALL_MARKET_TABS, type AllMarketTabId, type GlobalMarketId } from '@/lib/global-markets';
import {
  readQuantModelStore,
  trainAndPersistMarketModel,
} from '@/lib/quant-ml-trainer';

function isValidMarket(v: unknown): v is AllMarketTabId {
  return typeof v === 'string' && (ALL_MARKET_TABS as string[]).includes(v);
}

async function handleGET() {
  await connection();
  try {
    const store = readQuantModelStore();
    const snapshotCounts: Record<string, number> = {};
    for (const m of ALL_MARKET_TABS) {
      snapshotCounts[m] = readFeatureSnapshots(m).length;
    }
    return NextResponse.json({
      ok: true,
      modelsFile: 'data/quant-models.json',
      models: store.models,
      snapshotCounts,
      updatedAt: store.updatedAt,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '读取量化训练模型库失败' },
      { status: 500 }
    );
  }
}

async function trainSingleMarket(market: AllMarketTabId) {
  const seriesInputs: {
    symbol: string;
    sector?: string;
    bars: { date: string; high: number; low: number; close: number; volume?: number }[];
    flowSignal?: number;
    peTtm?: number | null;
    pb?: number | null;
    roePct?: number | null;
    fundingRatePct?: number | null;
    orderbookImbalance?: number | null;
    oiDeltaPct?: number | null;
    basisPct?: number | null;
    newsSentimentScore?: number | null;
    allowStaticOnLastBar?: boolean;
    marketBenchmarkSeries?: { date: string; close: number }[];
  }[] = [];

  if (market === 'A') {
    const [pool, hs300Bars] = await Promise.all([
      fetchAShareQuantPool(false),
      fetchEtfDailyBars('510300.SH', 180).catch(() => []),
    ]);
    const benchSeries = hs300Bars.map((b) => ({ date: b.date, close: b.close }));
    const picks = [...pool.etfs.slice(0, 4), ...pool.stocks.slice(0, 14)];
    const barLists = await Promise.all(
      picks.map((p) => fetchEtfDailyBars(p.tsCode, 180).catch(() => []))
    );
    picks.forEach((p, idx) => {
      const bars = barLists[idx];
      if (!bars || bars.length < 36) return;
      const isStock = 'mainNetRatioPct' in p;
      seriesInputs.push({
        symbol: p.tsCode,
        sector: isStock ? p.sector : 'ETF',
        bars: bars.map((b) => ({
          date: b.date,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.turnoverYuan ?? 0,
        })),
        // Unified percentage flow unit matching live quant-trader (applied only to live bar, never leaked backward)
        flowSignal: isStock ? (p.mainNetRatioPct ?? p.changePct * 0.3) : 0,
        peTtm: isStock ? (p.peTtm ?? null) : null,
        pb: isStock ? (p.pb ?? null) : null,
        roePct: isStock ? (p.roePct ?? null) : null,
        allowStaticOnLastBar: true,
        marketBenchmarkSeries: benchSeries,
      });
    });
  } else {
    const [hist, liveFeed] = await Promise.all([
      fetchGlobalMarketHistoricalBars(market as GlobalMarketId),
      getGlobalMarketFeedBundle(false).catch(() => null),
    ]);
    const liveAssetMap = new Map(
      (liveFeed?.assets[market as GlobalMarketId] ?? []).map((a) => [a.symbol, a])
    );
    const benchSeries = hist.benchmarkBars.map((b) => ({ date: b.date, close: b.close }));
    for (const spec of hist.specs.slice(0, 18)) {
      const bars = hist.seriesBySymbol.get(spec.symbol);
      if (!bars || bars.length < 36) continue;
      const live = liveAssetMap.get(spec.symbol);
      seriesInputs.push({
        symbol: spec.symbol,
        sector: spec.category,
        bars,
        fundingRatePct: live?.fundingRatePct ?? null,
        orderbookImbalance: live?.orderbookImbalance ?? null,
        oiDeltaPct: live?.oiDeltaPct ?? null,
        basisPct: live?.basisPct ?? null,
        newsSentimentScore: live?.newsSentimentScore ?? null,
        allowStaticOnLastBar: true,
        marketBenchmarkSeries: benchSeries,
      });
    }
  }

  const freshSnapshots = buildPointInTimeSnapshotsFromSeries({
    series: seriesInputs,
    maxStepsPerSymbol: 60,
    horizon: 5,
  });

  const existing = readFeatureSnapshots(market);
  const mergedMap = new Map(existing.map((r) => [`${r.date}::${r.symbol}`, r]));
  for (const r of freshSnapshots) {
    const prev = mergedMap.get(`${r.date}::${r.symbol}`);
    // Preserve authentic previously-recorded live micro/fundamental features if fresh backfill lacks them
    mergedMap.set(
      `${r.date}::${r.symbol}`,
      prev && (prev.features.obiMicro !== 0 || prev.features.valYield !== 0 || prev.features.eventSentiment !== 0)
        ? {
            ...prev,
            forwardReturn1d: r.forwardReturn1d ?? prev.forwardReturn1d,
            forwardReturn3d: r.forwardReturn3d ?? prev.forwardReturn3d,
            forwardReturn5d: r.forwardReturn5d ?? prev.forwardReturn5d,
            tripleBarrierLabel: r.tripleBarrierLabel ?? prev.tripleBarrierLabel,
            barrierReturnPct: r.barrierReturnPct ?? prev.barrierReturnPct,
          }
        : r
    );
  }
  const mergedRecords = Array.from(mergedMap.values());
  writeFeatureSnapshots(market, mergedRecords);

  const model = trainAndPersistMarketModel(market, mergedRecords);
  return {
    market,
    model,
    newSnapshots: freshSnapshots.length,
    totalSnapshots: mergedRecords.length,
  };
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const marketRaw = body?.market;

    if (marketRaw === 'ALL') {
      const results: {
        market: AllMarketTabId;
        ok: boolean;
        totalSnapshots?: number;
        validationPassed?: boolean;
        oosIC?: number;
        error?: string;
      }[] = [];

      // Stagger in waves of 2 to respect free market API rate limits
      for (let i = 0; i < ALL_MARKET_TABS.length; i += 2) {
        if (i > 0) await new Promise((r) => setTimeout(r, 150));
        const wave = ALL_MARKET_TABS.slice(i, i + 2);
        const waveOut = await Promise.all(
          wave.map(async (m) => {
            try {
              const out = await trainSingleMarket(m);
              return {
                market: m,
                ok: true,
                totalSnapshots: out.totalSnapshots,
                validationPassed: out.model.validationPassed,
                oosIC: out.model.ridge.oosIC,
              };
            } catch (err) {
              return {
                market: m,
                ok: false,
                error: err instanceof Error ? err.message : '训练失败',
              };
            }
          })
        );
        results.push(...waveOut);
      }

      const store = readQuantModelStore();
      const snapshotCounts: Record<string, number> = {};
      for (const m of ALL_MARKET_TABS) {
        snapshotCounts[m] = readFeatureSnapshots(m).length;
      }
      return NextResponse.json({
        ok: true,
        all: true,
        results,
        models: store.models,
        snapshotCounts,
        updatedAt: store.updatedAt,
      });
    }

    if (!isValidMarket(marketRaw)) {
      return NextResponse.json({ error: '无效的训练目标市场' }, { status: 400 });
    }
    const out = await trainSingleMarket(marketRaw);
    return NextResponse.json({
      ok: true,
      ...out,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Walk-Forward 训练失败' },
      { status: 500 }
    );
  }
}

export const GET = withTenantRoute(handleGET);
export const POST = withTenantRoute(handlePOST, { ownerOnly: true });
