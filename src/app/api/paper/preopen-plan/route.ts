import { withTenantRoute } from '@/lib/tenant-route';
import { NextRequest, NextResponse } from 'next/server';
import { isAShareTradingSession } from '@/lib/ashare-time';
import { NATIONAL_TEAM_ETFS } from '@/lib/constants';
import { fetchAShareQuantPool } from '@/lib/eastmoney-etf';
import { fetchBatchLiveQuotes } from '@/lib/live-quotes';
import { readPaperAccount } from '@/lib/paper-trading';
import {
  buildASharePreOpenPlan,
  type QuantEtfCandidate,
  type QuantStockCandidate,
  type TraderTelemetryInput,
} from '@/lib/quant-trader';

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const clientEtfs: QuantEtfCandidate[] = Array.isArray(body?.etfCandidates)
      ? body.etfCandidates
      : [];
    const clientStocks: QuantStockCandidate[] = Array.isArray(body?.stockCandidates)
      ? body.stockCandidates
      : [];

    const poolSnap = await fetchAShareQuantPool().catch(() => ({ etfs: [], stocks: [] }));

    const etfSeen = new Set(clientEtfs.map((e) => e.tsCode));
    const etfCandidates: QuantEtfCandidate[] = [...clientEtfs];
    for (const def of NATIONAL_TEAM_ETFS) {
      if (etfSeen.has(def.tsCode)) continue;
      etfSeen.add(def.tsCode);
      etfCandidates.push({
        tsCode: def.tsCode,
        code: def.code,
        name: def.name,
        indexName: def.indexName,
        tier: def.tier,
        price: 0,
        changePct: 0,
        volumeRatio: 1,
        signalLevel: 'NORMAL',
      });
    }
    for (const pe of poolSnap.etfs) {
      if (etfSeen.has(pe.tsCode)) continue;
      etfSeen.add(pe.tsCode);
      etfCandidates.push({
        tsCode: pe.tsCode,
        code: pe.code,
        name: pe.name,
        indexName: '全市场高流动ETF',
        tier: '高流动行业',
        price: pe.price,
        changePct: pe.changePct,
        volumeRatio: pe.volumeRatio,
        signalLevel: pe.volumeRatio >= 1.5 && pe.changePct > 0 ? 'WATCH' : 'NORMAL',
      });
    }

    const stockSeen = new Set(clientStocks.map((s) => s.tsCode));
    const stockCandidates: QuantStockCandidate[] = [...clientStocks];
    for (const ps of poolSnap.stocks) {
      if (stockSeen.has(ps.tsCode)) continue;
      stockSeen.add(ps.tsCode);
      stockCandidates.push({
        tsCode: ps.tsCode,
        code: ps.code,
        name: ps.name,
        sector: ps.sector || '全市场核心',
        price: ps.price,
        changePct: ps.changePct,
        mainNetYi: ps.mainNetYi,
        superLargeYi: ps.superLargeYi,
        sourceTag: '全市场漏斗300强',
        volumeRatio: ps.volumeRatio,
      });
    }

    const account = readPaperAccount();
    const allCodes = [
      ...account.positions.map((p) => p.tsCode),
      ...clientEtfs.map((e) => e.tsCode),
      ...clientStocks.map((s) => s.tsCode),
      ...poolSnap.etfs.slice(0, 20).map((e) => e.tsCode),
      ...poolSnap.stocks.slice(0, 65).map((s) => s.tsCode),
    ];
    const quotesMap = await fetchBatchLiveQuotes(allCodes);

    const hydratedEtfs = etfCandidates.map((e) => {
      const live = quotesMap.get(e.tsCode);
      return live && live.price > 0
        ? { ...e, price: live.price, changePct: live.changePct, name: live.name || e.name }
        : e;
    });

    const hydratedStocks = stockCandidates.map((s) => {
      const live = quotesMap.get(s.tsCode);
      return live && live.price > 0
        ? {
            ...s,
            price: live.price,
            changePct: live.changePct,
            name: live.name || s.name,
            mainNetYi: live.mainNetYi ?? s.mainNetYi,
            superLargeYi: live.superLargeYi ?? s.superLargeYi,
          }
        : s;
    });

    // Compute approximate HS300 proxy change from 510300.SH if caller omitted it
    const hs300Etf = hydratedEtfs.find((e) => e.code === '510300');
    const upStocks = hydratedStocks.filter((s) => s.changePct > 0).length;
    const fallbackBreadth =
      hydratedStocks.length > 0 ? Math.round((upStocks / hydratedStocks.length) * 100) : null;

    const telemetry: TraderTelemetryInput = {
      force: true,
      cautionLevel:
        body?.cautionLevel === 'evacuate' || body?.cautionLevel === 'caution'
          ? body.cautionLevel
          : 'safe',
      resonanceScore: typeof body?.resonanceScore === 'number' ? body.resonanceScore : 52,
      breadthAdvancePct:
        typeof body?.breadthAdvancePct === 'number' ? body.breadthAdvancePct : fallbackBreadth,
      hs300ChangePct:
        typeof body?.hs300ChangePct === 'number'
          ? body.hs300ChangePct
          : hs300Etf && hs300Etf.price > 0
            ? hs300Etf.changePct
            : null,
      cyclePhase: typeof body?.cyclePhase === 'string' ? body.cyclePhase : undefined,
      sealRatePct: typeof body?.sealRatePct === 'number' ? body.sealRatePct : null,
      limitDownCount: typeof body?.limitDownCount === 'number' ? body.limitDownCount : null,
      promotionRatePct:
        typeof body?.promotionRatePct === 'number' ? body.promotionRatePct : null,
      usdcnhChangePct:
        typeof body?.usdcnhChangePct === 'number' ? body.usdcnhChangePct : null,
      a50ChangePct: typeof body?.a50ChangePct === 'number' ? body.a50ChangePct : null,
      topInflowSectors: Array.isArray(body?.topInflowSectors) ? body.topInflowSectors : [],
      sectorStreaks: Array.isArray(body?.sectorStreaks) ? body.sectorStreaks : [],
      etfCandidates: hydratedEtfs,
      stockCandidates: hydratedStocks,
      newsItems: Array.isArray(body?.newsItems) ? body.newsItems : [],
    };

    const plan = await buildASharePreOpenPlan(account, quotesMap, telemetry);
    return NextResponse.json({
      ok: true,
      inTradingSession: isAShareTradingSession(),
      plan,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '生成休市开盘预备战方案失败' },
      { status: 500 }
    );
  }
}

export const POST = withTenantRoute(handlePOST);
