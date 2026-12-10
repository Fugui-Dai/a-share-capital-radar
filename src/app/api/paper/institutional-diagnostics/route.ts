import { connection, NextRequest, NextResponse } from 'next/server';
import { withTenantRoute } from '@/lib/tenant-route';
import { isCurrentTenantOwner } from '@/lib/tenant-context';
import { ALL_MARKET_TABS, type AllMarketTabId, type GlobalMarketId } from '@/lib/global-markets';
import { readPaperAccount, repricePaperAccount } from '@/lib/paper-trading';
import { readGlobalPaperStore } from '@/lib/global-paper-trading';
import { computePortfolioRiskDiagnostics } from '@/lib/portfolio-optimizer';
import { computeBanditPodRouting } from '@/lib/pod-bandit-router';
import { summarizeSorExecutionStats } from '@/lib/smart-order-router';
import { getStrategyPlaybook } from '@/lib/strategy-playbook';
import { readQuantModelStore } from '@/lib/quant-ml-trainer';
import { reconcileAllEightMarkets } from '@/lib/ledger-reconciler';
import { getMarketFirewallSummary } from '@/lib/market-data-firewall';
import { readAutoLearningState } from '@/lib/auto-learning-orchestrator';
import { safeDiv } from '@/lib/financial-math';
import {
  evaluateChallengerPromotion,
  getMarketChampionChallenger,
  promoteChallengerToChampion,
  registerShadowChallenger,
  rollbackChampionInstant,
  startCanary15Pct,
} from '@/lib/champion-challenger';

function parseMarket(raw: string | null): AllMarketTabId {
  if (raw && (ALL_MARKET_TABS as readonly string[]).includes(raw)) {
    return raw as AllMarketTabId;
  }
  return 'A';
}

export const GET = withTenantRoute(async (req: NextRequest) => {
  await connection();
  const market = parseMarket(req.nextUrl.searchParams.get('market'));
  const pbStore = getStrategyPlaybook();
  const modelStore = readQuantModelStore();
  const trained = modelStore.models[market] ?? null;

  let riskAssets: Array<{
    symbol: string;
    signedWeight: number;
    beta?: number;
    sector?: string;
    volPct?: number;
  }> = [];
  let sorFills: Array<{
    executionAlgo?: 'MARKET' | 'LIMIT_MAKER' | 'TWAP' | 'TOXIC_FLOW_DEFER';
    implementationShortfallBps?: number;
    makerSavedRmb?: number;
  }> = [];
  let banditTrades: Array<{
    strategyId?: Parameters<typeof computeBanditPodRouting>[0]['trades'][number]['strategyId'];
    realizedPnlRmb: number;
    rMultiple?: number | null;
  }> = [];

  const summaryA = repricePaperAccount(readPaperAccount(), new Map());
  const gStore = readGlobalPaperStore();
  const ledgerReconciliation = reconcileAllEightMarkets(summaryA, gStore);
  const firewallSummary = getMarketFirewallSummary(market);

  let totalRealizedRmb = 0;
  let totalFeesRmb = 0;
  let totalNotionalRmb = 0;

  if (market === 'A') {
    const equity = Math.max(1, summaryA.totalAssets);
    riskAssets = summaryA.positions.map((p) => ({
      symbol: p.tsCode,
      signedWeight:
        ((p.positionSide === 'SHORT' ? -1 : 1) * (p.shares * p.lastPrice)) / equity,
      beta: 1.0,
      sector: p.sector || '其他',
      volPct: 2.4,
    }));
    const recentA = (summaryA.trades ?? []).slice(0, 120);
    sorFills = recentA.map((t) => ({
      executionAlgo: t.executionAlgo,
      implementationShortfallBps: t.implementationShortfallBps,
      makerSavedRmb: t.makerSavedRmb,
    }));
    for (const t of recentA) {
      totalFeesRmb += t.fee ?? 0;
      totalNotionalRmb += t.amount ?? 0;
      if (typeof t.realizedPnl === 'number') totalRealizedRmb += t.realizedPnl;
    }
    banditTrades = (summaryA.trades ?? [])
      .filter((t) => typeof t.realizedPnl === 'number')
      .slice(0, 80)
      .map((t) => ({
        strategyId: t.strategyId ?? 'trend_cta',
        realizedPnlRmb: t.realizedPnl ?? 0,
        rMultiple: t.rMultiple ?? null,
      }));
  } else {
    const acc = gStore.accounts[market as GlobalMarketId];
    if (acc) {
      const eq = Math.max(
        1,
        acc.cashRmb + acc.positions.reduce((s, p) => s + p.marginUsedRmb + p.unrealizedPnlRmb, 0)
      );
      riskAssets = acc.positions.map((p) => ({
        symbol: p.symbol,
        signedWeight: ((p.side === 'SHORT' ? -1 : 1) * p.notionalRmb) / eq,
        beta: 1.0,
        sector: p.category || '其他',
        volPct: Math.max(1.2, p.stopLossPct / 2 || 2.5),
      }));
      const recentG = (acc.trades ?? []).slice(0, 120);
      sorFills = recentG.map((t) => ({
        executionAlgo: t.executionAlgo,
        implementationShortfallBps: t.implementationShortfallBps,
        makerSavedRmb: t.makerSavedRmb,
      }));
      for (const t of recentG) {
        totalFeesRmb += t.feeRmb ?? 0;
        totalNotionalRmb += t.notionalRmb ?? 0;
        if (typeof t.realizedPnlRmb === 'number') totalRealizedRmb += t.realizedPnlRmb;
      }
      banditTrades = (acc.trades ?? [])
        .filter((t) => typeof t.realizedPnlRmb === 'number')
        .slice(0, 80)
        .map((t) => ({
          strategyId: t.strategyId ?? 'trend_cta',
          realizedPnlRmb: t.realizedPnlRmb ?? 0,
          rMultiple: t.rMultiple ?? null,
        }));
    }
  }

  const portfolioRisk = computePortfolioRiskDiagnostics({ assets: riskAssets });
  const sorStats = summarizeSorExecutionStats(sorFills);
  const banditRouting = computeBanditPodRouting({
    trades: banditTrades,
    regime: portfolioRisk.cvar95DailyPct >= 3.5 ? 'VOLATILE' : 'CHOP',
    scorecard: pbStore.active.factorScorecards?.[market],
  });
  const ccState = getMarketChampionChallenger(market);
  const promotionGate = evaluateChallengerPromotion(ccState);

  // Alpha Leakage Funnel (computed strictly from real ledger fills & SOR metrics)
  const feeDragBps = totalNotionalRmb > 0 ? Number((safeDiv(totalFeesRmb, totalNotionalRmb, 0) * 10000).toFixed(2)) : 0;
  const slippageDragBps = sorStats.avgShortfallBps ?? 0;
  const realizedNetBps =
    totalNotionalRmb > 0 ? Number((safeDiv(totalRealizedRmb, totalNotionalRmb, 0) * 10000).toFixed(2)) : 0;
  const grossSignalBps = Number((realizedNetBps + feeDragBps + Math.max(0, slippageDragBps)).toFixed(2));
  const retentionPct =
    grossSignalBps > 0
      ? Number(Math.max(0, Math.min(100, safeDiv(realizedNetBps, grossSignalBps, 0) * 100)).toFixed(1))
      : null;

  const factorDecayTable = trained?.factorDecayTable ?? [];
  const fdrSummary = {
    totalFactors: factorDecayTable.length,
    significantCount: factorDecayTable.filter((f) => f.fdrSignificant).length,
    retiredCount: factorDecayTable.filter((f) => f.status === 'RETIRED').length,
  };

  return NextResponse.json({
    ok: true,
    market,
    isOwner: isCurrentTenantOwner(),
    portfolioRisk,
    sorStats,
    pillarBudgets: banditRouting.pillarBudgets,
    shieldNotes: banditRouting.shieldNotes,
    factorDecayTable,
    fdrSummary,
    ledgerReconciliation,
    firewallSummary,
    alphaLeakageFunnel: {
      grossSignalBps,
      feeDragBps,
      slippageDragBps,
      realizedNetBps,
      retentionPct,
      makerSavedRmb: sorStats.totalMakerSavedRmb,
      vpinDeferredCount: sorStats.toxicDeferredCount,
    },
    championChallenger: ccState,
    promotionGate,
    autoLearning: readAutoLearningState(),
    updatedAt: new Date().toISOString(),
  });
});

export const POST = withTenantRoute(async (req: NextRequest) => {
  await connection();
  if (!isCurrentTenantOwner()) {
    return NextResponse.json(
      { ok: false, error: '仅主机管理员可执行 Champion-Challenger 模型灰度与晋级操作' },
      { status: 403 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    market?: string;
    action?: 'REGISTER_SHADOW' | 'START_CANARY' | 'PROMOTE' | 'ROLLBACK';
    forceOverride?: boolean;
  };
  const market = parseMarket(body.market ?? null);
  const pbStore = getStrategyPlaybook();

  if (body.action === 'REGISTER_SHADOW') {
    const candMults =
      pbStore.active.shadowValidations?.[market]?.candidateMultipliers ??
      pbStore.active.marketMultipliers[market];
    const model = readQuantModelStore().models[market];
    const state = registerShadowChallenger({
      market,
      label: `候选挑战者 (${new Date().toISOString().slice(5, 16).replace('T', ' ')})`,
      multipliers: candMults,
      oosSharpe: model?.deflatedSharpe ?? 0.45,
      oosIc: model?.ridge.oosIC ?? 0.03,
    });
    return NextResponse.json({
      ok: true,
      message: '已注册最新影子挑战者模型',
      championChallenger: state,
      promotionGate: evaluateChallengerPromotion(state),
    });
  }

  if (body.action === 'START_CANARY') {
    const state = startCanary15Pct(market);
    return NextResponse.json({
      ok: true,
      message: '已启动 15% 灰度资金赛马',
      championChallenger: state,
      promotionGate: evaluateChallengerPromotion(state),
    });
  }

  if (body.action === 'PROMOTE') {
    const res = promoteChallengerToChampion(market, Boolean(body.forceOverride));
    return NextResponse.json({
      ok: res.ok,
      message: res.message,
      championChallenger: res.state,
      promotionGate: evaluateChallengerPromotion(res.state),
    });
  }

  if (body.action === 'ROLLBACK') {
    const res = rollbackChampionInstant(market);
    return NextResponse.json({
      ok: res.ok,
      message: res.message,
      championChallenger: res.state,
      promotionGate: evaluateChallengerPromotion(res.state),
    });
  }

  return NextResponse.json({ ok: false, error: '不支持的操作类型' }, { status: 400 });
});
