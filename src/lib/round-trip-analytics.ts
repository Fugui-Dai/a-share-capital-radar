/**
 * Institutional Round-Trip Trade Aggregator & Performance Analytics.
 * Pairs raw entry and exit fills across A-Share and 6 Global markets into
 * complete trade cycles with Hold Duration, R-Multiple, MFE/MAE Capture Efficiency,
 * Slippage + Fee Cost Drag, and Strategy Sleeve Expectancy Matrix.
 *
 * Pure browser-and-server-safe module (no Node fs imports).
 */

import { GLOBAL_MARKET_IDS, type AllMarketTabId } from './global-markets';
import type { GlobalPaperStoreSummary } from './global-paper-types';
import type { PaperAccountSummary, StrategySleeveId } from './paper-types';
import { calcTradeRMultiple } from './quant-guardrails';

export type RoundTripVerdict = 'BIG_WIN' | 'WIN' | 'BREAKEVEN' | 'LOSS' | 'STOP_OUT';

export interface RoundTripTrade {
  id: string;
  market: AllMarketTabId;
  symbol: string;
  name: string;
  direction: 'LONG' | 'SHORT';
  actor: 'AI' | 'MANUAL';
  strategyId: StrategySleeveId;
  leverage: number;
  entryTime: string;
  exitTime: string;
  exitDate: string;
  holdMinutes: number;
  entryPrice: number;
  exitPrice: number;
  qtyLabel: string;
  notionalRmb: number;
  feeRmb: number;
  slippageCostRmb: number;
  netPnlRmb: number;
  returnPct: number;
  rMultiple: number | null;
  mfePct: number | null;
  maePct: number | null;
  /** % of MFE captured at exit (null when MFE <= 0) */
  captureEfficiencyPct: number | null;
  verdict: RoundTripVerdict;
  entryReason: string;
  exitReason: string;
}

export interface StrategySleeveStat {
  strategyId: StrategySleeveId;
  trades: number;
  wins: number;
  winRatePct: number;
  netPnlRmb: number;
  profitFactor: number | null;
  avgR: number | null;
  avgHoldMinutes: number;
}

export interface RoundTripSummary {
  totalRounds: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlRmb: number;
  grossProfitRmb: number;
  grossLossRmb: number;
  profitFactor: number | null;
  expectancyR: number | null;
  avgWinRmb: number;
  avgLossRmb: number;
  payoffRatio: number | null;
  avgHoldMinutes: number;
  totalFeeRmb: number;
  totalSlippageCostRmb: number;
  avgCaptureEfficiencyPct: number | null;
  rBuckets: { label: string; count: number; tone: 'loss' | 'flat' | 'win' }[];
  sleeveMatrix: StrategySleeveStat[];
}

function classifyVerdict(netPnlRmb: number, rMultiple: number | null, exitReason: string): RoundTripVerdict {
  if (rMultiple !== null) {
    if (rMultiple >= 2.0) return 'BIG_WIN';
    if (rMultiple > 0.15) return 'WIN';
    if (rMultiple >= -0.15) return 'BREAKEVEN';
    if (rMultiple <= -1.2 || exitReason.includes('止损') || exitReason.includes('强平')) return 'STOP_OUT';
    return 'LOSS';
  }
  if (netPnlRmb > 500) return 'WIN';
  if (netPnlRmb < -500) {
    return exitReason.includes('止损') || exitReason.includes('强平') ? 'STOP_OUT' : 'LOSS';
  }
  return 'BREAKEVEN';
}

function computeHoldMinutes(entryIso: string, exitIso: string, fallback: number | null): number {
  if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback >= 0) {
    return Math.round(fallback);
  }
  const a = new Date(entryIso).getTime();
  const b = new Date(exitIso).getTime();
  if (Number.isFinite(a) && Number.isFinite(b) && b >= a) {
    return Math.round((b - a) / 60_000);
  }
  return 0;
}

/**
 * Reconstructs closed Round-Trip trades from A-Share and Global paper fills.
 */
export function buildRoundTripTrades(
  summaryA: PaperAccountSummary | null,
  globalSummaries: GlobalPaperStoreSummary | null
): RoundTripTrade[] {
  const rounds: RoundTripTrade[] = [];

  // 1. A-Share fills (chronological ascending to match BUY -> SELL)
  if (summaryA?.trades?.length) {
    const chronoA = [...summaryA.trades].sort(
      (a, b) => new Date(a.time).getTime() - new Date(b.time).getTime()
    );
    const openByCode = new Map<
      string,
      {
        entryTime: string;
        avgPrice: number;
        shares: number;
        reason: string;
        feeAccum: number;
        slippageBps: number;
        actor: 'AI' | 'MANUAL';
        strategyId: StrategySleeveId;
      }
    >();

    for (const fill of chronoA) {
      if (fill.side === 'BUY') {
        const prev = openByCode.get(fill.tsCode);
        if (prev && prev.shares > 0) {
          const totalSh = prev.shares + fill.shares;
          prev.avgPrice =
            totalSh > 0 ? (prev.avgPrice * prev.shares + fill.price * fill.shares) / totalSh : fill.price;
          prev.shares = totalSh;
          prev.feeAccum += fill.fee + fill.stampDuty;
        } else {
          openByCode.set(fill.tsCode, {
            entryTime: fill.time,
            avgPrice: fill.price,
            shares: fill.shares,
            reason: fill.reason,
            feeAccum: fill.fee + fill.stampDuty,
            slippageBps: fill.slippageBps ?? 2,
            actor: fill.actor ?? 'AI',
            strategyId: fill.strategyId ?? 'trend_cta',
          });
        }
      } else if (fill.side === 'SELL') {
        const open = openByCode.get(fill.tsCode);
        const entryPrice = open?.avgPrice ?? (fill.realizedPnl !== null && fill.shares > 0
          ? Math.max(0.01, fill.price - fill.realizedPnl / fill.shares)
          : fill.price);
        const entryTime = open?.entryTime ?? fill.time;
        const holdMinutes = computeHoldMinutes(entryTime, fill.time, fill.holdMinutes ?? null);
        const totalFee = Number(((open?.feeAccum ?? 0) + fill.fee + fill.stampDuty).toFixed(2));
        const slipBps = (open?.slippageBps ?? 2) + (fill.slippageBps ?? 2);
        const slippageCostRmb = Number(((fill.amount * slipBps) / 10_000).toFixed(2));
        const netPnl = fill.realizedPnl ?? 0;
        const retPct = entryPrice > 0 ? Number((((fill.price - entryPrice) / entryPrice) * 100).toFixed(2)) : 0;
        const rInfo = calcTradeRMultiple({
          realizedPnlRmb: netPnl,
          notionalRmb: fill.amount,
          initialRiskRmb: fill.initialRiskRmb,
        });
        const rMultiple = fill.rMultiple ?? rInfo.rMultiple;
        const mfePct = typeof fill.mfePct === 'number' ? fill.mfePct : null;
        const maePct = typeof fill.maePct === 'number' ? fill.maePct : null;
        const captureEfficiencyPct =
          mfePct !== null && mfePct > 0.2
            ? Number(Math.max(-100, Math.min(100, (retPct / mfePct) * 100)).toFixed(1))
            : null;

        rounds.push({
          id: `rt-A-${fill.id}`,
          market: 'A',
          symbol: fill.tsCode,
          name: fill.name,
          direction: 'LONG',
          actor: fill.actor ?? open?.actor ?? 'AI',
          strategyId: fill.strategyId ?? open?.strategyId ?? 'trend_cta',
          leverage: 1,
          entryTime,
          exitTime: fill.time,
          exitDate: fill.date,
          holdMinutes,
          entryPrice: Number(entryPrice.toFixed(3)),
          exitPrice: fill.price,
          qtyLabel: `${fill.shares}股`,
          notionalRmb: fill.amount,
          feeRmb: totalFee,
          slippageCostRmb,
          netPnlRmb: Number(netPnl.toFixed(2)),
          returnPct: retPct,
          rMultiple,
          mfePct,
          maePct,
          captureEfficiencyPct,
          verdict: classifyVerdict(netPnl, rMultiple, fill.reason),
          entryReason: open?.reason ?? '历史持仓建仓',
          exitReason: fill.reason,
        });

        if (open) {
          open.shares = Math.max(0, open.shares - fill.shares);
          open.feeAccum = 0;
          if (open.shares <= 0) openByCode.delete(fill.tsCode);
        }
      }
    }
  }

  // 2. Global 6 markets fills
  for (const m of GLOBAL_MARKET_IDS) {
    const acc = globalSummaries?.[m];
    if (!acc?.trades?.length) continue;
    const chronoG = [...acc.trades].sort(
      (a, b) => new Date(a.time).getTime() - new Date(b.time).getTime()
    );
    const openBySym = new Map<
      string,
      {
        entryTime: string;
        avgPrice: number;
        qty: number;
        side: 'LONG' | 'SHORT';
        leverage: number;
        reason: string;
        feeAccum: number;
        slippageBps: number;
        actor: 'AI' | 'MANUAL';
        strategyId: StrategySleeveId;
      }
    >();

    for (const fill of chronoG) {
      const isOpen = fill.side === 'BUY_LONG' || fill.side === 'SHORT_OPEN';
      if (isOpen) {
        const prev = openBySym.get(fill.symbol);
        if (prev && prev.side === fill.positionSide && prev.qty > 0) {
          const totalQty = prev.qty + fill.qty;
          prev.avgPrice =
            totalQty > 0 ? (prev.avgPrice * prev.qty + fill.price * fill.qty) / totalQty : fill.price;
          prev.qty = totalQty;
          prev.feeAccum += fill.feeRmb;
        } else {
          openBySym.set(fill.symbol, {
            entryTime: fill.time,
            avgPrice: fill.price,
            qty: fill.qty,
            side: fill.positionSide,
            leverage: fill.leverage,
            reason: fill.reason,
            feeAccum: fill.feeRmb,
            slippageBps: fill.slippageBps ?? 2,
            actor: fill.actor ?? 'AI',
            strategyId: fill.strategyId ?? 'trend_cta',
          });
        }
      } else {
        const open = openBySym.get(fill.symbol);
        const dir = fill.positionSide;
        const entryPrice = open?.avgPrice ?? fill.price;
        const entryTime = open?.entryTime ?? fill.time;
        const holdMinutes = computeHoldMinutes(entryTime, fill.time, fill.holdMinutes ?? null);
        const totalFee = Number(((open?.feeAccum ?? 0) + fill.feeRmb).toFixed(2));
        const slipBps = (open?.slippageBps ?? 2) + (fill.slippageBps ?? 2);
        const slippageCostRmb = Number(((fill.notionalRmb * slipBps) / 10_000).toFixed(2));
        const netPnl = fill.realizedPnlRmb ?? 0;
        const spotMovePct =
          entryPrice > 0
            ? dir === 'LONG'
              ? ((fill.price - entryPrice) / entryPrice) * 100
              : ((entryPrice - fill.price) / entryPrice) * 100
            : 0;
        const retPct = Number((spotMovePct * Math.max(1, fill.leverage)).toFixed(2));
        const rInfo = calcTradeRMultiple({
          realizedPnlRmb: netPnl,
          notionalRmb: fill.notionalRmb,
          initialRiskRmb: fill.initialRiskRmb,
        });
        const rMultiple = fill.rMultiple ?? rInfo.rMultiple;
        const mfePct = typeof fill.mfePct === 'number' ? fill.mfePct : null;
        const maePct = typeof fill.maePct === 'number' ? fill.maePct : null;
        const captureEfficiencyPct =
          mfePct !== null && mfePct > 0.2
            ? Number(Math.max(-100, Math.min(100, (spotMovePct / mfePct) * 100)).toFixed(1))
            : null;

        rounds.push({
          id: `rt-${m}-${fill.id}`,
          market: m,
          symbol: fill.symbol,
          name: fill.name,
          direction: dir,
          actor: fill.actor ?? open?.actor ?? 'AI',
          strategyId: fill.strategyId ?? open?.strategyId ?? 'trend_cta',
          leverage: fill.leverage,
          entryTime,
          exitTime: fill.time,
          exitDate: fill.date,
          holdMinutes,
          entryPrice: Number(entryPrice.toPrecision(6)),
          exitPrice: fill.price,
          qtyLabel: `${fill.qty.toFixed(fill.qty >= 10 ? 1 : 4)} · ${fill.leverage}x`,
          notionalRmb: fill.notionalRmb,
          feeRmb: totalFee,
          slippageCostRmb,
          netPnlRmb: Number(netPnl.toFixed(2)),
          returnPct: retPct,
          rMultiple,
          mfePct,
          maePct,
          captureEfficiencyPct,
          verdict: classifyVerdict(netPnl, rMultiple, fill.reason),
          entryReason: open?.reason ?? '历史头寸开仓',
          exitReason: fill.reason,
        });

        if (open) {
          open.qty = Math.max(0, open.qty - fill.qty);
          open.feeAccum = 0;
          if (open.qty <= 1e-8) openBySym.delete(fill.symbol);
        }
      }
    }
  }

  return rounds.sort(
    (a, b) => new Date(b.exitTime).getTime() - new Date(a.exitTime).getTime()
  );
}

export function summarizeRoundTrips(rounds: RoundTripTrade[]): RoundTripSummary {
  const totalRounds = rounds.length;
  let wins = 0;
  let losses = 0;
  let grossProfitRmb = 0;
  let grossLossRmb = 0;
  let netPnlRmb = 0;
  let totalHold = 0;
  let totalFeeRmb = 0;
  let totalSlippageCostRmb = 0;
  const rVals: number[] = [];
  const capVals: number[] = [];

  const buckets = [
    { label: '≤ -1.5R', count: 0, tone: 'loss' as const },
    { label: '-1.5~0R', count: 0, tone: 'loss' as const },
    { label: '0~+1R', count: 0, tone: 'win' as const },
    { label: '+1~+2R', count: 0, tone: 'win' as const },
    { label: '≥ +2R', count: 0, tone: 'win' as const },
  ];

  const sleeveMap = new Map<
    StrategySleeveId,
    {
      trades: number;
      wins: number;
      netPnlRmb: number;
      grossProfit: number;
      grossLoss: number;
      rSum: number;
      rCount: number;
      holdSum: number;
    }
  >();

  for (const r of rounds) {
    netPnlRmb += r.netPnlRmb;
    totalHold += r.holdMinutes;
    totalFeeRmb += r.feeRmb;
    totalSlippageCostRmb += r.slippageCostRmb;

    if (r.netPnlRmb > 0) {
      wins += 1;
      grossProfitRmb += r.netPnlRmb;
    } else if (r.netPnlRmb < 0) {
      losses += 1;
      grossLossRmb += Math.abs(r.netPnlRmb);
    }

    if (r.rMultiple !== null && Number.isFinite(r.rMultiple)) {
      rVals.push(r.rMultiple);
      if (r.rMultiple <= -1.5) buckets[0].count += 1;
      else if (r.rMultiple < 0) buckets[1].count += 1;
      else if (r.rMultiple < 1) buckets[2].count += 1;
      else if (r.rMultiple < 2) buckets[3].count += 1;
      else buckets[4].count += 1;
    }

    if (r.captureEfficiencyPct !== null && Number.isFinite(r.captureEfficiencyPct)) {
      capVals.push(r.captureEfficiencyPct);
    }

    const s = sleeveMap.get(r.strategyId) ?? {
      trades: 0,
      wins: 0,
      netPnlRmb: 0,
      grossProfit: 0,
      grossLoss: 0,
      rSum: 0,
      rCount: 0,
      holdSum: 0,
    };
    s.trades += 1;
    if (r.netPnlRmb > 0) {
      s.wins += 1;
      s.grossProfit += r.netPnlRmb;
    } else if (r.netPnlRmb < 0) {
      s.grossLoss += Math.abs(r.netPnlRmb);
    }
    s.netPnlRmb += r.netPnlRmb;
    s.holdSum += r.holdMinutes;
    if (r.rMultiple !== null) {
      s.rSum += r.rMultiple;
      s.rCount += 1;
    }
    sleeveMap.set(r.strategyId, s);
  }

  const avgWinRmb = wins > 0 ? grossProfitRmb / wins : 0;
  const avgLossRmb = losses > 0 ? grossLossRmb / losses : 0;
  const payoffRatio = avgLossRmb > 0 ? Number((avgWinRmb / avgLossRmb).toFixed(2)) : null;
  const profitFactor =
    grossLossRmb > 0
      ? Number((grossProfitRmb / grossLossRmb).toFixed(2))
      : grossProfitRmb > 0
        ? 9.99
        : null;
  const expectancyR =
    rVals.length > 0
      ? Number((rVals.reduce((a, b) => a + b, 0) / rVals.length).toFixed(2))
      : null;
  const avgCaptureEfficiencyPct =
    capVals.length > 0
      ? Number((capVals.reduce((a, b) => a + b, 0) / capVals.length).toFixed(1))
      : null;

  const sleeveMatrix: StrategySleeveStat[] = Array.from(sleeveMap.entries())
    .map(([strategyId, s]) => ({
      strategyId,
      trades: s.trades,
      wins: s.wins,
      winRatePct: s.trades > 0 ? Number(((s.wins / s.trades) * 100).toFixed(1)) : 0,
      netPnlRmb: Number(s.netPnlRmb.toFixed(2)),
      profitFactor:
        s.grossLoss > 0
          ? Number((s.grossProfit / s.grossLoss).toFixed(2))
          : s.grossProfit > 0
            ? 9.99
            : null,
      avgR: s.rCount > 0 ? Number((s.rSum / s.rCount).toFixed(2)) : null,
      avgHoldMinutes: s.trades > 0 ? Math.round(s.holdSum / s.trades) : 0,
    }))
    .sort((a, b) => b.netPnlRmb - a.netPnlRmb);

  return {
    totalRounds,
    wins,
    losses,
    winRatePct: totalRounds > 0 ? Number(((wins / totalRounds) * 100).toFixed(1)) : 0,
    netPnlRmb: Number(netPnlRmb.toFixed(2)),
    grossProfitRmb: Number(grossProfitRmb.toFixed(2)),
    grossLossRmb: Number(grossLossRmb.toFixed(2)),
    profitFactor,
    expectancyR,
    avgWinRmb: Number(avgWinRmb.toFixed(2)),
    avgLossRmb: Number(avgLossRmb.toFixed(2)),
    payoffRatio,
    avgHoldMinutes: totalRounds > 0 ? Math.round(totalHold / totalRounds) : 0,
    totalFeeRmb: Number(totalFeeRmb.toFixed(2)),
    totalSlippageCostRmb: Number(totalSlippageCostRmb.toFixed(2)),
    avgCaptureEfficiencyPct,
    rBuckets: buckets,
    sleeveMatrix,
  };
}

export interface TcaOrderBreakdownInput {
  side: 'BUY' | 'SELL' | 'LONG' | 'SHORT';
  decisionPrice: number;
  arrivalPrice: number;
  fillPrice: number;
  notionalRmb: number;
  feeRmb: number;
}

export interface TcaOrderBreakdown {
  /** Execution latency drag between signal generation and order arrival (bps) */
  delayCostBps: number;
  /** Market impact / slippage between order arrival and actual fill (bps) */
  marketImpactBps: number;
  /** Explicit commission + stamp duty + borrow/carry cost (bps) */
  explicitFeeBps: number;
  /** Exact sum: delayCostBps + marketImpactBps + explicitFeeBps */
  totalCostBps: number;
  implementationShortfallRmb: number;
}

/**
 * Institutional 3-stage Transaction Cost Analysis (Implementation Shortfall decomposition).
 * Positive bps represents cost drag against the trader; negative bps represents price improvement.
 */
export function computeTcaBreakdown(input: TcaOrderBreakdownInput): TcaOrderBreakdown {
  const sideSign = input.side === 'BUY' || input.side === 'LONG' ? 1 : -1;
  const dec = Math.max(1e-9, input.decisionPrice);
  const arr = Math.max(1e-9, input.arrivalPrice);
  const fill = Math.max(1e-9, input.fillPrice);
  const notional = Math.max(1e-9, input.notionalRmb);

  const delayCostBps = Number((((arr - dec) / dec) * 10_000 * sideSign).toFixed(2));
  const marketImpactBps = Number((((fill - arr) / arr) * 10_000 * sideSign).toFixed(2));
  const explicitFeeBps = Number(((Math.max(0, input.feeRmb) / notional) * 10_000).toFixed(2));
  const totalCostBps = Number((delayCostBps + marketImpactBps + explicitFeeBps).toFixed(2));
  const implementationShortfallRmb = Number(((totalCostBps / 10_000) * notional).toFixed(2));

  return {
    delayCostBps,
    marketImpactBps,
    explicitFeeBps,
    totalCostBps,
    implementationShortfallRmb,
  };
}

export interface RoundTripTcaSummary {
  totalNotionalRmb: number;
  grossAlphaRmb: number;
  totalFeeRmb: number;
  totalSlippageRmb: number;
  totalFrictionRmb: number;
  avgExplicitFeeBps: number;
  avgImpactSlippageBps: number;
  avgTotalFrictionBps: number;
  diagnosis: string;
}

export function summarizeRoundTripTca(rounds: RoundTripTrade[]): RoundTripTcaSummary {
  let totalNotional = 0;
  let totalFee = 0;
  let totalSlip = 0;
  let netPnl = 0;
  for (const r of rounds) {
    totalNotional += Math.max(0, r.notionalRmb);
    totalFee += Math.max(0, r.feeRmb);
    totalSlip += Math.max(0, r.slippageCostRmb);
    netPnl += r.netPnlRmb;
  }
  const totalFriction = totalFee + totalSlip;
  const grossAlpha = netPnl + totalFriction;
  const denom = Math.max(1, totalNotional);
  const avgExplicitFeeBps = Number(((totalFee / denom) * 10_000).toFixed(2));
  const avgImpactSlippageBps = Number(((totalSlip / denom) * 10_000).toFixed(2));
  const avgTotalFrictionBps = Number((avgExplicitFeeBps + avgImpactSlippageBps).toFixed(2));

  let diagnosis = '样本不足，暂无 TCA 归因结论';
  if (rounds.length > 0) {
    if (grossAlpha > 0 && netPnl <= 0) {
      diagnosis = `策略毛 Alpha 为正 (+¥${Math.round(grossAlpha).toLocaleString('zh-CN')})，但被 ¥${Math.round(totalFriction).toLocaleString('zh-CN')} 摩擦成本反噬，建议降频或改挂被动限价单`;
    } else if (grossAlpha <= 0) {
      diagnosis = `策略毛 Alpha 为负 (¥${Math.round(grossAlpha).toLocaleString('zh-CN')})，核心瓶颈在选股/择时信号而非滑点，建议收紧入场阈值`;
    } else {
      const frictionRatio = (totalFriction / Math.max(1, grossAlpha)) * 100;
      diagnosis = `净收益跑赢全部摩擦成本（费税+滑点占毛利 ${frictionRatio.toFixed(1)}%，综合冲击 ${avgTotalFrictionBps} bps）`;
    }
  }

  return {
    totalNotionalRmb: Number(totalNotional.toFixed(2)),
    grossAlphaRmb: Number(grossAlpha.toFixed(2)),
    totalFeeRmb: Number(totalFee.toFixed(2)),
    totalSlippageRmb: Number(totalSlip.toFixed(2)),
    totalFrictionRmb: Number(totalFriction.toFixed(2)),
    avgExplicitFeeBps,
    avgImpactSlippageBps,
    avgTotalFrictionBps,
    diagnosis,
  };
}
