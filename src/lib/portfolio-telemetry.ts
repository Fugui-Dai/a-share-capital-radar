import { calcTradeRMultiple, summarizeRMultiples } from './quant-guardrails';
import type { InstitutionalAlphaReport } from './quant-alpha-engine';

export type PriceAlertCondition = 'ABOVE' | 'BELOW' | 'CHANGE_ABS_UP';

export interface PriceAlertRule {
  id: string;
  market: string;
  symbol: string;
  name: string;
  condition: PriceAlertCondition;
  threshold: number;
  enabled: boolean;
  createdAt: string;
  triggeredAt?: string | null;
  lastTriggeredPrice?: number | null;
}

export interface PortfolioAllocationSegment {
  id: string;
  label: string;
  valueRmb: number;
  pct: number;
  colorClass: string;
}

export interface PortfolioAllocationBreakdown {
  totalEquityRmb: number;
  cashRmb: number;
  cashPct: number;
  segments: PortfolioAllocationSegment[];
}

export interface DailyPnlCalendarCell {
  date: string;
  pnlRmb: number;
  tradesCount: number;
  /** 0 = no trade, 1..3 = win intensity, -1..-3 = loss intensity */
  level: -3 | -2 | -1 | 0 | 1 | 2 | 3;
}

export interface DailyPnlCalendarResult {
  cells: DailyPnlCalendarCell[];
  totalPnlRmb: number;
  winDays: number;
  lossDays: number;
  maxAbsDayPnlRmb: number;
}

/**
 * Computes live cross-market capital allocation (committed exposure by market bucket + cash reserve).
 */
export function computePortfolioAllocationBreakdown(input: {
  aShareEquityRmb: number;
  aShareCashRmb: number;
  aShareMarketValueRmb: number;
  globalBuckets: {
    market: string;
    label: string;
    equityRmb: number;
    cashRmb: number;
    committedRmb: number;
  }[];
}): PortfolioAllocationBreakdown {
  const totalEquity =
    Math.max(0, input.aShareEquityRmb) +
    input.globalBuckets.reduce((s, b) => s + Math.max(0, b.equityRmb), 0);
  const totalCash =
    Math.max(0, input.aShareCashRmb) +
    input.globalBuckets.reduce((s, b) => s + Math.max(0, b.cashRmb), 0);

  if (totalEquity <= 0) {
    return { totalEquityRmb: 0, cashRmb: 0, cashPct: 100, segments: [] };
  }

  const rawCommitted: { id: string; label: string; valueRmb: number; colorClass: string }[] = [];
  if (input.aShareMarketValueRmb > 0) {
    rawCommitted.push({
      id: 'A',
      label: 'A股',
      valueRmb: input.aShareMarketValueRmb,
      colorClass: 'bg-red-500',
    });
  }

  let usVal = 0;
  let hkVal = 0;
  let cryptoVal = 0;
  let otherVal = 0;

  for (const b of input.globalBuckets) {
    const c = Math.max(0, b.committedRmb);
    if (c <= 0) continue;
    if (b.market === 'US') usVal += c;
    else if (b.market === 'HK') hkVal += c;
    else if (b.market === 'CRYPTO') cryptoVal += c;
    else otherVal += c;
  }

  if (usVal > 0) rawCommitted.push({ id: 'US', label: '美股', valueRmb: usVal, colorClass: 'bg-sky-400' });
  if (hkVal > 0) rawCommitted.push({ id: 'HK', label: '港股', valueRmb: hkVal, colorClass: 'bg-amber-400' });
  if (cryptoVal > 0) {
    rawCommitted.push({ id: 'CRYPTO', label: '虚拟币', valueRmb: cryptoVal, colorClass: 'bg-purple-400' });
  }
  if (otherVal > 0) {
    rawCommitted.push({ id: 'OTHER', label: '日韩台期', valueRmb: otherVal, colorClass: 'bg-cyan-400' });
  }

  const committedSum = rawCommitted.reduce((s, x) => s + x.valueRmb, 0);
  const denom = Math.max(totalEquity, committedSum + totalCash);
  const segments: PortfolioAllocationSegment[] = rawCommitted.map((item) => ({
    ...item,
    pct: Number(((item.valueRmb / denom) * 100).toFixed(1)),
  }));

  const cashPct = Math.max(
    0,
    Number(((Math.max(0, denom - committedSum) / denom) * 100).toFixed(1))
  );

  return {
    totalEquityRmb: Math.round(totalEquity),
    cashRmb: Math.round(totalCash),
    cashPct,
    segments,
  };
}

/**
 * Computes annualized Sharpe Ratio from portfolio equity curve points.
 * Returns null if fewer than 4 valid curve steps or zero return variance.
 */
export function computeCurveSharpeRatio(
  points: { totalAssets: number }[],
  annualRf = 0.02
): number | null {
  if (!Array.isArray(points) || points.length < 4) return null;
  const returns: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]?.totalAssets;
    const curr = points[i]?.totalAssets;
    if (Number.isFinite(prev) && Number.isFinite(curr) && prev > 0) {
      returns.push((curr - prev) / prev);
    }
  }
  if (returns.length < 3) return null;
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  const rfDaily = annualRf / 252;
  const excess = mean - rfDaily;
  const variance =
    returns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / Math.max(1, returns.length - 1);
  const std = Math.sqrt(variance);
  if (!Number.isFinite(std) || std < 1e-7) return null;
  const sr = (excess / std) * Math.sqrt(252);
  return Number(Math.max(-9.99, Math.min(9.99, sr)).toFixed(2));
}

/**
 * Aggregates closed fills over the last N calendar days (default 84 days = 12 weeks)
 * for the Trading PnL Calendar Heatmap.
 */
export function buildDailyPnlCalendar(
  fills: { date: string; realizedPnlRmb: number | null }[],
  days = 84,
  anchorIsoDate?: string
): DailyPnlCalendarResult {
  const map = new Map<string, { pnl: number; count: number }>();
  for (const f of fills) {
    if (!f.date || f.realizedPnlRmb === null || !Number.isFinite(f.realizedPnlRmb)) continue;
    const key = f.date.slice(0, 10);
    const cur = map.get(key) ?? { pnl: 0, count: 0 };
    cur.pnl += f.realizedPnlRmb;
    cur.count += 1;
    map.set(key, cur);
  }

  let endMs: number;
  if (anchorIsoDate && /^\d{4}-\d{2}-\d{2}$/.test(anchorIsoDate)) {
    endMs = Date.parse(`${anchorIsoDate}T00:00:00Z`);
  } else {
    const dates = Array.from(map.keys()).sort();
    endMs =
      dates.length > 0
        ? Date.parse(`${dates[dates.length - 1]}T00:00:00Z`)
        : Date.parse('2026-12-09T00:00:00Z');
  }

  const totalDays = Math.max(14, Math.min(180, days));
  const rawDays: { date: string; pnlRmb: number; tradesCount: number }[] = [];
  let maxAbs = 0;
  let totalPnl = 0;
  let winDays = 0;
  let lossDays = 0;

  for (let i = totalDays - 1; i >= 0; i--) {
    const d = new Date(endMs - i * 86_400_000).toISOString().slice(0, 10);
    const hit = map.get(d);
    const pnl = hit ? Number(hit.pnl.toFixed(2)) : 0;
    const count = hit ? hit.count : 0;
    if (count > 0) {
      totalPnl += pnl;
      maxAbs = Math.max(maxAbs, Math.abs(pnl));
      if (pnl > 0) winDays += 1;
      else if (pnl < 0) lossDays += 1;
    }
    rawDays.push({ date: d, pnlRmb: pnl, tradesCount: count });
  }

  const cells: DailyPnlCalendarCell[] = rawDays.map((item) => {
    if (item.tradesCount === 0 || maxAbs <= 0 || Math.abs(item.pnlRmb) < 0.01) {
      return { ...item, level: 0 };
    }
    const ratio = Math.abs(item.pnlRmb) / maxAbs;
    const mag = ratio >= 0.66 ? 3 : ratio >= 0.3 ? 2 : 1;
    const level = (item.pnlRmb > 0 ? mag : -mag) as DailyPnlCalendarCell['level'];
    return { ...item, level };
  });

  return {
    cells,
    totalPnlRmb: Number(totalPnl.toFixed(2)),
    winDays,
    lossDays,
    maxAbsDayPnlRmb: Number(maxAbs.toFixed(2)),
  };
}

/**
 * Evaluates active client-side price / change% alerts against live quotes.
 * Marks triggered alerts so they don't repeatedly spam until re-enabled.
 */
export function evaluatePriceAlerts(
  rules: PriceAlertRule[],
  quoteLookup: Map<string, { price: number; changePct: number }>,
  nowIso: string
): {
  nextRules: PriceAlertRule[];
  firedAlerts: PriceAlertRule[];
} {
  const firedAlerts: PriceAlertRule[] = [];
  const nextRules = rules.map((r) => {
    if (!r.enabled || r.triggeredAt) return r;
    const key = `${r.market}:${r.symbol.toUpperCase()}`;
    const q = quoteLookup.get(key) ?? quoteLookup.get(r.symbol.toUpperCase());
    if (!q || !Number.isFinite(q.price) || q.price <= 0) return r;

    let hit = false;
    if (r.condition === 'ABOVE' && q.price >= r.threshold) hit = true;
    else if (r.condition === 'BELOW' && q.price <= r.threshold) hit = true;
    else if (r.condition === 'CHANGE_ABS_UP' && Math.abs(q.changePct) >= r.threshold) hit = true;

    if (!hit) return r;
    const updated: PriceAlertRule = {
      ...r,
      enabled: false,
      triggeredAt: nowIso,
      lastTriggeredPrice: q.price,
    };
    firedAlerts.push(updated);
    return updated;
  });

  return { nextRules, firedAlerts };
}

export interface PortfolioExposureMatrixInput {
  aShareSummary: {
    totalAssets: number;
    marketValue: number;
    realizedPnlTotal: number;
    unrealizedPnl: number;
    winTrades?: number;
    closedTrades?: number;
    positions: {
      tsCode: string;
      sector?: string;
      shares: number;
      lastPrice: number;
    }[];
    trades?: {
      realizedPnl: number | null;
      amount: number;
      initialRiskRmb?: number;
      rMultiple?: number | null;
    }[];
    equityCurve?: { date: string; totalAssets: number }[];
  } | null;
  globalSummaries: Record<
    string,
    | {
        totalEquityRmb: number;
        longNotionalRmb?: number;
        shortNotionalRmb?: number;
        realizedPnlTotalRmb?: number;
        realizedPnlRmb?: number;
        unrealizedPnlRmb: number;
        winTrades?: number;
        closedTrades?: number;
        positions: {
          symbol: string;
          category?: string;
          side: 'LONG' | 'SHORT';
          notionalRmb: number;
        }[];
        trades?: {
          realizedPnlRmb: number | null;
          notionalRmb: number;
          initialRiskRmb?: number;
          rMultiple?: number | null;
        }[];
        equityCurve?: { date: string; totalAssets: number }[];
      }
    | undefined
  > | null;
  sectorCapPct?: number;
}

export interface PortfolioExposureMatrix {
  totalEquityRmb: number;
  grossExposureRmb: number;
  grossExposurePct: number;
  netExposureRmb: number;
  netExposurePct: number;
  realizedPnlRmb: number;
  unrealizedPnlRmb: number;
  topBucketLabel: string;
  maxConcentrationPct: number;
  sectorCapPct: number;
  capBreached: boolean;
  winRatePct: number | null;
  expectancyR: number | null;
  closedTradesCount: number;
  activePositionsCount: number;
  maxDrawdownPct: number;
}

/**
 * Computes institutional Wall Street portfolio exposure, 35% sector/bucket concentration cap check,
 * realized vs unrealized attribution, combined win rate, and expectancy (R) from real live accounts.
 */
export function computePortfolioExposureMatrix(
  input: PortfolioExposureMatrixInput
): PortfolioExposureMatrix {
  const sectorCapPct = input.sectorCapPct ?? 35;
  let totalEquityRmb = 0;
  let grossExposureRmb = 0;
  let netExposureRmb = 0;
  let realizedPnlRmb = 0;
  let unrealizedPnlRmb = 0;
  let activePositionsCount = 0;
  let closedTradesCount = 0;
  let totalWinTrades = 0;

  const bucketNotional = new Map<string, number>();
  const rValues: number[] = [];
  const curveByDate = new Map<string, number>();

  const a = input.aShareSummary;
  if (a) {
    totalEquityRmb += Math.max(0, a.totalAssets);
    realizedPnlRmb += a.realizedPnlTotal || 0;
    unrealizedPnlRmb += a.unrealizedPnl || 0;
    for (const p of a.positions ?? []) {
      const mv = Math.max(0, p.shares * p.lastPrice);
      if (mv <= 0) continue;
      grossExposureRmb += mv;
      netExposureRmb += mv;
      activePositionsCount += 1;
      const bucket = (p.sector && p.sector.trim()) || 'A股现货';
      bucketNotional.set(bucket, (bucketNotional.get(bucket) ?? 0) + mv);
    }
    const aClosed = (a.trades ?? []).filter(
      (t) => t.realizedPnl !== null && Number.isFinite(t.realizedPnl)
    );
    if (aClosed.length > 0) {
      for (const t of aClosed) {
        closedTradesCount += 1;
        if ((t.realizedPnl ?? 0) > 0) totalWinTrades += 1;
        const r =
          typeof t.rMultiple === 'number' && Number.isFinite(t.rMultiple)
            ? t.rMultiple
            : calcTradeRMultiple({
                realizedPnlRmb: t.realizedPnl,
                notionalRmb: t.amount,
                initialRiskRmb: t.initialRiskRmb,
              }).rMultiple;
        if (typeof r === 'number' && Number.isFinite(r)) rValues.push(r);
      }
    } else if (typeof a.closedTrades === 'number' && a.closedTrades > 0) {
      closedTradesCount += a.closedTrades;
      totalWinTrades += a.winTrades ?? 0;
    }
    for (const pt of a.equityCurve ?? []) {
      if (pt.date && Number.isFinite(pt.totalAssets)) {
        curveByDate.set(pt.date, (curveByDate.get(pt.date) ?? 0) + pt.totalAssets);
      }
    }
  }

  if (input.globalSummaries) {
    for (const [mkt, acc] of Object.entries(input.globalSummaries)) {
      if (!acc) continue;
      totalEquityRmb += Math.max(0, acc.totalEquityRmb);
      realizedPnlRmb += (acc.realizedPnlTotalRmb ?? acc.realizedPnlRmb) || 0;
      unrealizedPnlRmb += acc.unrealizedPnlRmb || 0;
      for (const p of acc.positions ?? []) {
        const notional = Math.max(0, p.notionalRmb);
        if (notional <= 0) continue;
        grossExposureRmb += notional;
        netExposureRmb += p.side === 'SHORT' ? -notional : notional;
        activePositionsCount += 1;
        const bucket = (p.category && p.category.trim()) || mkt;
        bucketNotional.set(bucket, (bucketNotional.get(bucket) ?? 0) + notional);
      }
      const gClosed = (acc.trades ?? []).filter(
        (t) => t.realizedPnlRmb !== null && Number.isFinite(t.realizedPnlRmb)
      );
      if (gClosed.length > 0) {
        for (const t of gClosed) {
          closedTradesCount += 1;
          if ((t.realizedPnlRmb ?? 0) > 0) totalWinTrades += 1;
          const r =
            typeof t.rMultiple === 'number' && Number.isFinite(t.rMultiple)
              ? t.rMultiple
              : calcTradeRMultiple({
                  realizedPnlRmb: t.realizedPnlRmb,
                  notionalRmb: t.notionalRmb,
                  initialRiskRmb: t.initialRiskRmb,
                }).rMultiple;
          if (typeof r === 'number' && Number.isFinite(r)) rValues.push(r);
        }
      } else if (typeof acc.closedTrades === 'number' && acc.closedTrades > 0) {
        closedTradesCount += acc.closedTrades;
        totalWinTrades += acc.winTrades ?? 0;
      }
      for (const pt of acc.equityCurve ?? []) {
        if (pt.date && Number.isFinite(pt.totalAssets)) {
          curveByDate.set(pt.date, (curveByDate.get(pt.date) ?? 0) + pt.totalAssets);
        }
      }
    }
  }

  let topBucketLabel = '空仓';
  let topBucketVal = 0;
  for (const [label, val] of bucketNotional.entries()) {
    if (val > topBucketVal) {
      topBucketVal = val;
      topBucketLabel = label;
    }
  }

  const denom = totalEquityRmb > 0 ? totalEquityRmb : 0;
  const grossExposurePct =
    denom > 0 ? Number(((grossExposureRmb / denom) * 100).toFixed(1)) : 0;
  const netExposurePct =
    denom > 0 ? Number(((netExposureRmb / denom) * 100).toFixed(1)) : 0;
  const maxConcentrationPct =
    denom > 0 ? Number(((topBucketVal / denom) * 100).toFixed(1)) : 0;

  const winRatePct =
    closedTradesCount > 0
      ? Number(((totalWinTrades / closedTradesCount) * 100).toFixed(1))
      : null;
  const rSummary = summarizeRMultiples(rValues);

  let maxDrawdownPct = 0;
  const sortedDates = Array.from(curveByDate.keys()).sort();
  if (sortedDates.length >= 2) {
    let peak = -Infinity;
    for (const d of sortedDates) {
      const eq = curveByDate.get(d)!;
      if (eq > peak) peak = eq;
      if (peak > 0) {
        const dd = ((peak - eq) / peak) * 100;
        if (dd > maxDrawdownPct) maxDrawdownPct = dd;
      }
    }
  }

  return {
    totalEquityRmb: Math.round(totalEquityRmb),
    grossExposureRmb: Math.round(grossExposureRmb),
    grossExposurePct,
    netExposureRmb: Math.round(netExposureRmb),
    netExposurePct,
    realizedPnlRmb: Math.round(realizedPnlRmb),
    unrealizedPnlRmb: Math.round(unrealizedPnlRmb),
    topBucketLabel,
    maxConcentrationPct,
    sectorCapPct,
    capBreached: maxConcentrationPct > sectorCapPct,
    winRatePct,
    expectancyR: rSummary.expectancyR,
    closedTradesCount,
    activePositionsCount,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
  };
}

export interface FactorRadarAxis {
  key: 'momentum' | 'quality' | 'flow' | 'stability' | 'valuation';
  label: string;
  enLabel: string;
  portfolioScore: number;
  benchmarkScore: number;
  zText: string;
}

export interface FactorRadarProfile {
  axes: FactorRadarAxis[];
  compositeScore: number;
  hasLiveReport: boolean;
}

function clampRadarScore(v: number): number {
  return Math.max(8, Math.min(96, Math.round(v)));
}

/**
 * Projects a live InstitutionalAlphaReport (or ticker real-time metrics when bars < 15)
 * onto a 5-axis Wall Street Risk & Alpha Radar (Portfolio/Ticker vs Cross-Sectional Median Benchmark=50).
 */
export function computeFactorRadarProfile(input: {
  alphaReport?: InstitutionalAlphaReport | null;
  fallback?: {
    changePct?: number | null;
    roePct?: number | null;
    mainNetYi?: number | null;
    atr14Pct?: number | null;
    peTtm?: number | null;
    score?: number | null;
  };
}): FactorRadarProfile {
  const report = input.alphaReport ?? null;
  const fb = input.fallback;

  const avgZ = (keys: string[]): number | null => {
    if (!report || report.factors.length === 0) return null;
    const hits = report.factors.filter((f) => keys.includes(f.key));
    if (hits.length === 0) return null;
    return hits.reduce((s, f) => s + f.zScore, 0) / hits.length;
  };

  const fmtZ = (z: number): string => `${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`;

  const momZ = avgZ(['resMom5d', 'resMom20d', 'maDispersion', 'betaAdjMom', 'atrBreakout']);
  const qualZ = avgZ(['qualityRoe', 'amihudLiq']);
  const flowZ = avgZ(['flowContrarian', 'pvCorr', 'obiMicro', 'oiCrowding']);
  const stabZ = avgZ(['idioVol', 'volSkew']);
  const valZ = avgZ(['valYield', 'carryBasis']);

  const momScore =
    momZ !== null
      ? clampRadarScore(50 + momZ * 18)
      : typeof fb?.changePct === 'number'
        ? clampRadarScore(50 + fb.changePct * 7)
        : 50;
  const qualScore =
    qualZ !== null
      ? clampRadarScore(50 + qualZ * 18)
      : typeof fb?.roePct === 'number'
        ? clampRadarScore(35 + fb.roePct * 2)
        : 50;
  const flowScore =
    flowZ !== null
      ? clampRadarScore(50 + flowZ * 18)
      : typeof fb?.mainNetYi === 'number'
        ? clampRadarScore(50 + fb.mainNetYi * 15)
        : 50;
  const stabScore =
    stabZ !== null
      ? clampRadarScore(50 + stabZ * 18)
      : typeof fb?.atr14Pct === 'number'
        ? clampRadarScore(82 - fb.atr14Pct * 11)
        : 50;
  const valScore =
    valZ !== null
      ? clampRadarScore(50 + valZ * 18)
      : typeof fb?.peTtm === 'number' && fb.peTtm > 0
        ? clampRadarScore(88 - fb.peTtm * 1.2)
        : 50;

  const axes: FactorRadarAxis[] = [
    {
      key: 'momentum',
      label: '动量趋势',
      enLabel: 'Momentum',
      portfolioScore: momScore,
      benchmarkScore: 50,
      zText:
        momZ !== null
          ? fmtZ(momZ)
          : typeof fb?.changePct === 'number'
            ? `${fb.changePct >= 0 ? '+' : ''}${fb.changePct.toFixed(2)}%`
            : '--',
    },
    {
      key: 'quality',
      label: '盈利质量',
      enLabel: 'Quality',
      portfolioScore: qualScore,
      benchmarkScore: 50,
      zText:
        qualZ !== null
          ? fmtZ(qualZ)
          : typeof fb?.roePct === 'number'
            ? `ROE ${fb.roePct.toFixed(1)}%`
            : '--',
    },
    {
      key: 'flow',
      label: '资金流向',
      enLabel: 'Flow',
      portfolioScore: flowScore,
      benchmarkScore: 50,
      zText:
        flowZ !== null
          ? fmtZ(flowZ)
          : typeof fb?.mainNetYi === 'number'
            ? `${fb.mainNetYi >= 0 ? '+' : ''}${fb.mainNetYi.toFixed(2)}亿`
            : '--',
    },
    {
      key: 'stability',
      label: '低波稳定',
      enLabel: 'Stability',
      portfolioScore: stabScore,
      benchmarkScore: 50,
      zText:
        stabZ !== null
          ? fmtZ(stabZ)
          : typeof fb?.atr14Pct === 'number'
            ? `ATR ${fb.atr14Pct.toFixed(1)}%`
            : '--',
    },
    {
      key: 'valuation',
      label: '估值安全',
      enLabel: 'Valuation',
      portfolioScore: valScore,
      benchmarkScore: 50,
      zText:
        valZ !== null
          ? fmtZ(valZ)
          : typeof fb?.peTtm === 'number' && fb.peTtm > 0
            ? `PE ${fb.peTtm.toFixed(1)}`
            : '--',
    },
  ];

  const compositeScore =
    report !== null
      ? clampRadarScore(50 + report.compositeZ * 18)
      : typeof fb?.score === 'number'
        ? clampRadarScore(fb.score)
        : Math.round(axes.reduce((s, a) => s + a.portfolioScore, 0) / axes.length);

  return {
    axes,
    compositeScore,
    hasLiveReport: report !== null,
  };
}

export type GlobalRiskOverlayLevel = 'NORMAL' | 'CAUTION_DELEVER' | 'HARD_HALT';

export interface GlobalRiskOverlayResult {
  level: GlobalRiskOverlayLevel;
  allowNewEntry: boolean;
  leverageCapMultiplier: number;
  combinedEquityRmb: number;
  combinedPeakEquityRmb: number;
  combinedDrawdownPct: number;
  dailyCombinedReturnPct: number;
  reason: string;
}

/**
 * Cross-8-Market Unified Risk Overlay.
 * Prevents correlated global risk-off cascades from blowing up independent market buckets.
 */
export function evaluateGlobalRiskOverlay(input: {
  combinedEquityRmb: number;
  combinedPeakEquityRmb: number;
  dailyCombinedPnlRmb: number;
  dailyLossHaltPct?: number;
  maxDrawdownHaltPct?: number;
}): GlobalRiskOverlayResult {
  const equity = Math.max(0, input.combinedEquityRmb);
  const peak = Math.max(equity, input.combinedPeakEquityRmb, 1);
  const ddPct = Number((((equity - peak) / peak) * 100).toFixed(2)); // <= 0
  const startOfDayEq = Math.max(1, equity - input.dailyCombinedPnlRmb);
  const dailyRetPct = Number(((input.dailyCombinedPnlRmb / startOfDayEq) * 100).toFixed(2));

  const dailyHalt = -Math.abs(input.dailyLossHaltPct ?? 3.0);
  const ddHalt = -Math.abs(input.maxDrawdownHaltPct ?? 10.0);
  const dailyCaution = dailyHalt * 0.6;
  const ddCaution = ddHalt * 0.6;

  if (dailyRetPct <= dailyHalt || ddPct <= ddHalt) {
    return {
      level: 'HARD_HALT',
      allowNewEntry: false,
      leverageCapMultiplier: 0,
      combinedEquityRmb: Number(equity.toFixed(2)),
      combinedPeakEquityRmb: Number(peak.toFixed(2)),
      combinedDrawdownPct: ddPct,
      dailyCombinedReturnPct: dailyRetPct,
      reason: `全8市场统一风控熔断：合并日收益 ${dailyRetPct}% / 合并回撤 ${ddPct}%，禁止全球新开仓`,
    };
  }

  if (dailyRetPct <= dailyCaution || ddPct <= ddCaution) {
    return {
      level: 'CAUTION_DELEVER',
      allowNewEntry: true,
      leverageCapMultiplier: 0.5,
      combinedEquityRmb: Number(equity.toFixed(2)),
      combinedPeakEquityRmb: Number(peak.toFixed(2)),
      combinedDrawdownPct: ddPct,
      dailyCombinedReturnPct: dailyRetPct,
      reason: `全8市场风控降档：合并日收益 ${dailyRetPct}% / 合并回撤 ${ddPct}%，全球新仓杠杆折半 (0.5x)`,
    };
  }

  return {
    level: 'NORMAL',
    allowNewEntry: true,
    leverageCapMultiplier: 1.0,
    combinedEquityRmb: Number(equity.toFixed(2)),
    combinedPeakEquityRmb: Number(peak.toFixed(2)),
    combinedDrawdownPct: ddPct,
    dailyCombinedReturnPct: dailyRetPct,
    reason: `全8市场组合风控健康（合并回撤 ${ddPct}% · 今日 ${dailyRetPct >= 0 ? '+' : ''}${dailyRetPct}%）`,
  };
}

export interface FxAlphaAttributionResult {
  localAlphaRmb: number;
  fxImpactRmb: number;
  borrowFeeRmb: number;
  netPnlRmb: number;
  localReturnPct: number;
  fxReturnPct: number;
}

/**
 * Exact decomposition of cross-currency PnL into Local Asset Alpha + FX Translation Impact - Borrow Cost.
 * Identity: localAlphaRmb + fxImpactRmb - borrowFeeRmb === netPnlRmb.
 */
export function decomposeFxVsLocalAlpha(input: {
  side: 'LONG' | 'SHORT';
  qty: number;
  entryLocalPrice: number;
  exitLocalPrice: number;
  entryFxToCny: number;
  exitFxToCny: number;
  borrowFeeRmb?: number;
}): FxAlphaAttributionResult {
  const qty = Math.max(0, input.qty);
  const sideSign = input.side === 'LONG' ? 1 : -1;
  const borrowFee = Math.max(0, input.borrowFeeRmb ?? 0);

  const localAlphaRmb = qty * (input.exitLocalPrice - input.entryLocalPrice) * sideSign * input.entryFxToCny;
  const fxImpactRmb = qty * input.exitLocalPrice * (input.exitFxToCny - input.entryFxToCny) * sideSign;
  const netPnlRmb = localAlphaRmb + fxImpactRmb - borrowFee;

  const localReturnPct =
    input.entryLocalPrice > 0
      ? ((input.exitLocalPrice - input.entryLocalPrice) / input.entryLocalPrice) * 100 * sideSign
      : 0;
  const fxReturnPct =
    input.entryFxToCny > 0
      ? ((input.exitFxToCny - input.entryFxToCny) / input.entryFxToCny) * 100 * sideSign
      : 0;

  return {
    localAlphaRmb: Number(localAlphaRmb.toFixed(2)),
    fxImpactRmb: Number(fxImpactRmb.toFixed(2)),
    borrowFeeRmb: Number(borrowFee.toFixed(2)),
    netPnlRmb: Number(netPnlRmb.toFixed(2)),
    localReturnPct: Number(localReturnPct.toFixed(2)),
    fxReturnPct: Number(fxReturnPct.toFixed(2)),
  };
}
