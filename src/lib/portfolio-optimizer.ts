export interface MarketRegimePosterior {
  trendProb: number;
  chopProb: number;
  crisisProb: number;
  dominantRegime: 'TREND_ON' | 'CHOP_CAUTION' | 'PANIC_OFF';
  label: string;
}

/**
 * Soft 3-state probabilistic regime classifier (replaces hard discrete step jumps).
 * Smoothly outputs [P(Trend), P(Chop), P(Crisis)] summing to 1.0.
 */
export function computeMarketRegimePosterior(input: {
  avgAtrPct: number;
  trendSharePct: number; // % of universe in UP/STRONG_UP/DOWN/STRONG_DOWN vs CHOP
  vixPrice?: number | null;
  macroRiskOff?: boolean;
}): MarketRegimePosterior {
  const atr = Math.max(0.5, input.avgAtrPct);
  const trendShare = Math.max(0, Math.min(100, input.trendSharePct));
  const vix = input.vixPrice ?? 18;

  // Logit scores for 3 states
  const crisisLogit =
    (vix - 23) * 0.28 +
    Math.max(0, atr - 4.2) * 0.65 +
    (input.macroRiskOff ? 1.4 : 0) -
    1.1;
  const trendLogit =
    (trendShare - 46) * 0.065 -
    Math.max(0, vix - 24) * 0.12 -
    0.2;
  const chopLogit =
    (52 - trendShare) * 0.055 -
    Math.max(0, atr - 5.5) * 0.25 +
    0.15;

  const maxL = Math.max(crisisLogit, trendLogit, chopLogit);
  const eT = Math.exp(trendLogit - maxL);
  const eC = Math.exp(chopLogit - maxL);
  const eX = Math.exp(crisisLogit - maxL);
  const sum = Math.max(1e-9, eT + eC + eX);

  const trendProb = Number((eT / sum).toFixed(2));
  const chopProb = Number((eC / sum).toFixed(2));
  const crisisProb = Number(Math.max(0, 1 - trendProb - chopProb).toFixed(2));

  const dominantRegime: MarketRegimePosterior['dominantRegime'] =
    crisisProb >= trendProb && crisisProb >= chopProb
      ? 'PANIC_OFF'
      : trendProb >= chopProb
        ? 'TREND_ON'
        : 'CHOP_CAUTION';

  const label = `趋势${Math.round(trendProb * 100)}% · 震荡${Math.round(chopProb * 100)}% · 危机${Math.round(crisisProb * 100)}%`;

  return { trendProb, chopProb, crisisProb, dominantRegime, label };
}

export interface DatedReturnPoint {
  date: string;
  ret: number;
}

/**
 * Estimates annualized Ledoit-Wolf shrinkage covariance matrix S_shrunk = delta * Diag(S) + (1 - delta) * S
 * from either date-aligned return series (preferred) or tail-aligned log-return arrays.
 */
export function computeLedoitWolfCovariance(
  returnSeries: number[][],
  shrinkage = 0.35,
  datedSeries?: DatedReturnPoint[][]
): number[][] {
  const n = returnSeries.length;
  if (n === 0) return [];

  let aligned: number[][] = [];
  let tLen = 0;

  if (datedSeries && datedSeries.length === n) {
    // Align strictly on common date intersection when >= 6 overlapping dates exist across universe
    const dateCounts = new Map<string, number>();
    for (const ser of datedSeries) {
      const seen = new Set<string>();
      for (const pt of ser) {
        if (pt.date && Number.isFinite(pt.ret) && !seen.has(pt.date)) {
          seen.add(pt.date);
          dateCounts.set(pt.date, (dateCounts.get(pt.date) ?? 0) + 1);
        }
      }
    }
    const commonDates = Array.from(dateCounts.entries())
      .filter(([, cnt]) => cnt === n)
      .map(([d]) => d)
      .sort()
      .slice(-60);
    if (commonDates.length >= 6) {
      tLen = commonDates.length;
      aligned = datedSeries.map((ser) => {
        const m = new Map(ser.map((pt) => [pt.date, pt.ret]));
        return commonDates.map((d) => m.get(d) ?? 0);
      });
    }
  }

  if (tLen < 6) {
    tLen = Math.min(...returnSeries.map((r) => r.length));
    if (tLen < 5) {
      return Array.from({ length: n }, (_, i) =>
        Array.from({ length: n }, (__, j) => (i === j ? 0.04 : 0))
      );
    }
    aligned = returnSeries.map((r) => r.slice(-tLen));
  }

  const means = aligned.map((r) => r.reduce((s, v) => s + v, 0) / tLen);
  const cov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const delta = Math.max(0.05, Math.min(0.85, shrinkage));
  const annualizeFactor = 252;

  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let s = 0;
      for (let t = 0; t < tLen; t++) {
        s += (aligned[i][t] - means[i]) * (aligned[j][t] - means[j]);
      }
      const sampleCov = (s / Math.max(1, tLen - 1)) * annualizeFactor;
      if (i === j) {
        const floorVar = Math.max(0.004, sampleCov);
        cov[i][i] = floorVar;
      } else {
        const shrunk = (1 - delta) * sampleCov;
        cov[i][j] = shrunk;
        cov[j][i] = shrunk;
      }
    }
  }
  return cov;
}

export interface OptimizerAssetInput {
  symbol: string;
  expectedAlphaBps: number;
  currentWeight: number; // signed (-1..+1) relative to capital budget
  maxAbsWeight: number;
  side: 'LONG' | 'SHORT';
  dailyReturns: number[];
  datedReturns?: DatedReturnPoint[];
  /** Asset market Beta (defaults to 1.0) */
  beta?: number;
  /** Sector / industry bucket for sector-neutral cap */
  sector?: string;
  /** Estimated round-trip transaction cost in bps (fee + spread + impact) */
  estimatedCostBps?: number;
}

export interface TcaRebalanceGateResult {
  allowed: boolean;
  alphaToCostRatio: number;
  reason: string | null;
}

/**
 * Institutional TCA No-Trade Buffer:
 * Only permits voluntary rebalancing when Expected Alpha > 2.2 * Round-Trip Cost (unless reducing risk).
 */
export function evaluateTcaRebalanceGate(params: {
  expectedAlphaBps: number;
  estimatedRoundTripCostBps: number;
  isRiskReduction?: boolean;
  costMultiplier?: number;
}): TcaRebalanceGateResult {
  const mult = params.costMultiplier ?? 2.2;
  const cost = Math.max(1, Number.isFinite(params.estimatedRoundTripCostBps) ? params.estimatedRoundTripCostBps : 12);
  const alpha = Math.max(0, Number.isFinite(params.expectedAlphaBps) ? params.expectedAlphaBps : 0);
  const ratio = Number((alpha / cost).toFixed(2));
  if (params.isRiskReduction) {
    return { allowed: true, alphaToCostRatio: ratio, reason: null };
  }
  if (alpha <= mult * cost) {
    return {
      allowed: false,
      alphaToCostRatio: ratio,
      reason: `TCA换手门槛拦截：预期Alpha(${Math.round(alpha)}bps) <= ${mult}x 预估成本(${Math.round(cost)}bps)`,
    };
  }
  return { allowed: true, alphaToCostRatio: ratio, reason: null };
}

export interface BlackSwanStressResult {
  /** Annualized stress-regime volatility (%) */
  stressVolAnnPct: number;
  /** Simulated portfolio loss (%) under corr -> 0.90 and -2.5 sigma shock */
  blackSwan25SigmaLossPct: number;
  /** Account drawdown budget (%) used for breach evaluation */
  drawdownBudgetPct: number;
  /** True when simulated stress loss exceeds drawdown budget */
  breached: boolean;
  /** Position cap multiplier from bid-ask spread expansion (0.45 ~ 1.00) */
  liquidityMultiplier: number;
  /** Recommended portfolio leverage scaling factor when breached (0.35 ~ 1.00) */
  recommendedDeleverageScale: number;
  /** Suggested tail-hedge notional % (e.g. Gold GLD/GC=F or inverse index leg) */
  suggestedTailHedgePct: number;
  summary: string;
}

export interface PortfolioRiskDiagnostics {
  netBeta: number;
  grossExposurePct: number;
  netExposurePct: number;
  exAnteVolPct: number;
  var95DailyPct: number;
  cvar95DailyPct: number;
  topSectorExposures: Array<{ sector: string; netPct: number; grossPct: number }>;
  correlatedClusterWarnings: string[];
  stressTest?: BlackSwanStressResult;
}

/**
 * Liquidity Dry-Up Multiplier: compresses single-name max position weight
 * whenever live bid-ask spread widens >= 2.5x normal baseline.
 */
export function computeLiquidityDryUpMultiplier(
  spreadBps: number | null | undefined,
  normalSpreadBps = 6.0
): number {
  if (typeof spreadBps !== 'number' || !Number.isFinite(spreadBps) || spreadBps <= 0) {
    return 1.0;
  }
  const base = Math.max(1, normalSpreadBps);
  const ratio = spreadBps / base;
  if (ratio >= 4.0 || spreadBps >= 40) return 0.45;
  if (ratio >= 2.5 || spreadBps >= 22) return 0.65;
  if (ratio >= 1.8 || spreadBps >= 15) return 0.85;
  return 1.0;
}

/**
 * Stress-Regime Covariance Estimator:
 * Extracts the worst 10% volatility days (at least 5 days) to estimate tail covariance,
 * and floors off-diagonal stress correlations toward stressCorrFloor (default 0.90).
 */
export function computeStressCovariance(
  returnSeries: number[][],
  stressCorrFloor = 0.9
): number[][] {
  const n = returnSeries.length;
  if (n === 0) return [];
  const tLen = Math.min(...returnSeries.map((r) => r.length));
  const floorCorr = Math.max(0.5, Math.min(0.98, stressCorrFloor));

  let baseSigma: number[][];
  if (tLen >= 20) {
    const aligned = returnSeries.map((r) => r.slice(-tLen));
    const scoredDays = Array.from({ length: tLen }, (_, t) => {
      let absSum = 0;
      for (let i = 0; i < n; i++) absSum += Math.abs(aligned[i][t] ?? 0);
      return { t, mag: absSum / n };
    }).sort((a, b) => b.mag - a.mag);

    const stressCount = Math.max(5, Math.ceil(tLen * 0.1));
    const stressIdx = scoredDays.slice(0, stressCount).map((d) => d.t);
    const stressSeries = aligned.map((ser) => stressIdx.map((idx) => ser[idx]));
    baseSigma = computeLedoitWolfCovariance(stressSeries, 0.2);
  } else {
    baseSigma = computeLedoitWolfCovariance(returnSeries, 0.35).map((row) =>
      row.map((v) => v * 1.45 * 1.45)
    );
  }

  // Project off-diagonal correlations to at least stressCorrFloor for same-sign panic co-movement
  const out: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    const varI = Math.max(0.008, baseSigma[i]?.[i] ?? 0.06);
    out[i][i] = varI;
    const sdI = Math.sqrt(varI);
    for (let j = i + 1; j < n; j++) {
      const varJ = Math.max(0.008, baseSigma[j]?.[j] ?? 0.06);
      const sdJ = Math.sqrt(varJ);
      const rawCorr = (baseSigma[i]?.[j] ?? 0) / Math.max(1e-9, sdI * sdJ);
      const stressCorr = Math.max(floorCorr, Math.min(0.98, rawCorr));
      const covIJ = stressCorr * sdI * sdJ;
      out[i][j] = covIJ;
      out[j][i] = covIJ;
    }
  }
  return out;
}

/**
 * Evaluates portfolio impact under a synchronized Black-Swan scenario
 * (all-market correlation spiking to 0.90 with a -2.5 sigma market shock).
 */
export function computeBlackSwanStressTest(params: {
  assets: Array<{
    symbol: string;
    signedWeight: number;
    dailyReturns?: number[];
    volPct?: number;
  }>;
  annualizedSigma?: number[][];
  drawdownBudgetPct?: number;
  avgSpreadBps?: number | null;
}): BlackSwanStressResult {
  const drawdownBudgetPct = Math.max(2, params.drawdownBudgetPct ?? 8.0);
  const liquidityMultiplier = computeLiquidityDryUpMultiplier(params.avgSpreadBps);
  const n = params.assets.length;
  if (n === 0) {
    return {
      stressVolAnnPct: 0,
      blackSwan25SigmaLossPct: 0,
      drawdownBudgetPct,
      breached: false,
      liquidityMultiplier,
      recommendedDeleverageScale: 1.0,
      suggestedTailHedgePct: 0,
      summary: '当前空仓，压力情景回撤 0.0%，无需尾部对冲',
    };
  }

  const weights = params.assets.map((a) => (Number.isFinite(a.signedWeight) ? a.signedWeight : 0));
  const hasReturns = params.assets.every((a) => Array.isArray(a.dailyReturns) && a.dailyReturns.length >= 6);

  let stressSigma: number[][];
  if (hasReturns) {
    stressSigma = computeStressCovariance(
      params.assets.map((a) => a.dailyReturns!),
      0.9
    );
  } else {
    const diagVars = params.assets.map((a, idx) => {
      const fromSigma = params.annualizedSigma?.[idx]?.[idx];
      if (typeof fromSigma === 'number' && Number.isFinite(fromSigma) && fromSigma > 0) {
        return fromSigma * 1.45 * 1.45;
      }
      const dailyVol = Math.max(0.01, (a.volPct ?? 2.4) / 100) * 1.45;
      return dailyVol * dailyVol * 252;
    });
    stressSigma = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (__, j) =>
        i === j ? diagVars[i] : 0.9 * Math.sqrt(diagVars[i] * diagVars[j])
      )
    );
  }

  const stressVolAnnPct = computePortfolioExAnteVolPct(weights, stressSigma);
  const stressDailyVolPct = stressVolAnnPct / Math.sqrt(252);
  const blackSwan25SigmaLossPct = Number((stressDailyVolPct * 2.5).toFixed(2));
  const breached = blackSwan25SigmaLossPct > drawdownBudgetPct;
  const recommendedDeleverageScale = breached
    ? Number(Math.max(0.35, Math.min(0.95, drawdownBudgetPct / Math.max(0.1, blackSwan25SigmaLossPct))).toFixed(2))
    : 1.0;
  const excessLossPct = Math.max(0, blackSwan25SigmaLossPct - drawdownBudgetPct);
  const suggestedTailHedgePct = breached
    ? Number(Math.min(35, Math.max(8, excessLossPct * 3.5)).toFixed(1))
    : 0;

  const summary = breached
    ? `压力情景(相关性0.90·-2.5σ)预估回撤 ${blackSwan25SigmaLossPct.toFixed(1)}% 超过预算 ${drawdownBudgetPct.toFixed(1)}%，建议降杠至 ${Math.round(recommendedDeleverageScale * 100)}% 或配置 ${suggestedTailHedgePct.toFixed(0)}% 黄金/反向指数尾部对冲腿`
    : `压力情景(相关性0.90·-2.5σ)预估回撤 ${blackSwan25SigmaLossPct.toFixed(1)}% ≤ 预算 ${drawdownBudgetPct.toFixed(1)}%，尾险可控`;

  return {
    stressVolAnnPct,
    blackSwan25SigmaLossPct,
    drawdownBudgetPct,
    breached,
    liquidityMultiplier,
    recommendedDeleverageScale,
    suggestedTailHedgePct,
    summary,
  };
}

/**
 * Computes institutional portfolio risk diagnostics including Net Beta, sector concentration,
 * ex-ante volatility, parametric 95% VaR & 95% CVaR (Expected Shortfall), and high-correlation cluster alerts.
 */
export function computePortfolioRiskDiagnostics(params: {
  assets: Array<{
    symbol: string;
    signedWeight: number;
    beta?: number;
    sector?: string;
    dailyReturns?: number[];
    volPct?: number;
  }>;
  annualizedSigma?: number[][];
}): PortfolioRiskDiagnostics {
  const { assets } = params;
  const n = assets.length;
  if (n === 0) {
    return {
      netBeta: 0,
      grossExposurePct: 0,
      netExposurePct: 0,
      exAnteVolPct: 0,
      var95DailyPct: 0,
      cvar95DailyPct: 0,
      topSectorExposures: [],
      correlatedClusterWarnings: [],
    };
  }

  const weights = assets.map((a) => (Number.isFinite(a.signedWeight) ? a.signedWeight : 0));
  let netBeta = 0;
  let gross = 0;
  let net = 0;
  const sectorMap = new Map<string, { net: number; gross: number }>();

  for (let i = 0; i < n; i++) {
    const w = weights[i];
    const beta = typeof assets[i].beta === 'number' && Number.isFinite(assets[i].beta) ? assets[i].beta! : 1.0;
    netBeta += w * beta;
    gross += Math.abs(w);
    net += w;
    const sec = (assets[i].sector ?? '其他').trim() || '其他';
    const cur = sectorMap.get(sec) ?? { net: 0, gross: 0 };
    cur.net += w;
    cur.gross += Math.abs(w);
    sectorMap.set(sec, cur);
  }

  let sigma = params.annualizedSigma;
  if (!sigma || sigma.length !== n) {
    const hasReturns = assets.every((a) => Array.isArray(a.dailyReturns) && a.dailyReturns.length >= 6);
    if (hasReturns) {
      sigma = computeLedoitWolfCovariance(assets.map((a) => a.dailyReturns!), 0.35);
    } else {
      sigma = Array.from({ length: n }, (_, i) =>
        Array.from({ length: n }, (__, j) => {
          if (i !== j) return 0;
          const dailyVol = Math.max(0.008, (assets[i].volPct ?? 2.2) / 100);
          return dailyVol * dailyVol * 252;
        })
      );
    }
  }

  const exAnteVolPct = computePortfolioExAnteVolPct(weights, sigma);
  const dailyVolPct = exAnteVolPct / Math.sqrt(252);
  // Gaussian 95% VaR (z = 1.6449) and 95% CVaR / Expected Shortfall (phi(z) / 0.05 = 2.0627)
  const var95DailyPct = Number((dailyVolPct * 1.6449).toFixed(2));
  const cvar95DailyPct = Number((dailyVolPct * 2.0627).toFixed(2));

  const correlatedClusterWarnings: string[] = [];
  for (let i = 0; i < n; i++) {
    if (Math.abs(weights[i]) < 0.03) continue;
    const vi = Math.sqrt(Math.max(1e-9, sigma[i]?.[i] ?? 0.04));
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(weights[j]) < 0.03) continue;
      if (Math.sign(weights[i]) !== Math.sign(weights[j])) continue;
      const vj = Math.sqrt(Math.max(1e-9, sigma[j]?.[j] ?? 0.04));
      const corr = (sigma[i]?.[j] ?? 0) / (vi * vj);
      if (corr >= 0.75) {
        correlatedClusterWarnings.push(
          `${assets[i].symbol} & ${assets[j].symbol} 同向相关性 ${corr.toFixed(2)} (合并敞口 ${((Math.abs(weights[i]) + Math.abs(weights[j])) * 100).toFixed(1)}%)`
        );
      }
    }
  }

  const topSectorExposures = Array.from(sectorMap.entries())
    .map(([sector, v]) => ({
      sector,
      netPct: Number((v.net * 100).toFixed(1)),
      grossPct: Number((v.gross * 100).toFixed(1)),
    }))
    .sort((a, b) => b.grossPct - a.grossPct)
    .slice(0, 5);

  const stressTest = computeBlackSwanStressTest({
    assets,
    annualizedSigma: sigma,
    drawdownBudgetPct: 8.0,
  });

  return {
    netBeta: Number(netBeta.toFixed(2)),
    grossExposurePct: Number((gross * 100).toFixed(1)),
    netExposurePct: Number((net * 100).toFixed(1)),
    exAnteVolPct,
    var95DailyPct,
    cvar95DailyPct,
    topSectorExposures,
    correlatedClusterWarnings: correlatedClusterWarnings.slice(0, 5),
    stressTest,
  };
}

export function computePortfolioExAnteVolPct(
  weights: number[],
  annualizedSigma: number[][]
): number {
  let varAnn = 0;
  for (let i = 0; i < weights.length; i++) {
    for (let j = 0; j < weights.length; j++) {
      varAnn += weights[i] * (annualizedSigma[i]?.[j] ?? 0) * weights[j];
    }
  }
  return Number((Math.sqrt(Math.max(0, varAnn)) * 100).toFixed(2));
}

/**
 * Constrained Projected Gradient Ascent Mean-Variance Portfolio Optimizer (Annualized Units):
 * maximizes w^T mu_ann - (riskAversion / 2) * w^T Sigma_ann * w with adaptive Lipschitz step,
 * box bounds, L1 gross leverage simplex projection, and deadband re-projection so gross budget is never violated.
 */
export function optimizePortfolioWeights(params: {
  assets: OptimizerAssetInput[];
  grossBudgetLimit: number; // e.g. 0.85 for 85% margin allocation
  riskAversion?: number;
  deadband?: number;
  /** Optional portfolio net beta ceiling (e.g. 0.35 in CHOP/RISK_OFF, 0.85 in TREND) */
  maxNetBeta?: number;
  /** Optional single-sector gross exposure cap (default 0.35) */
  maxSectorExposure?: number;
  /** Optional correlation clustering cap for pairs with |rho| > 0.75 */
  correlationClusterThreshold?: number;
  /** Optional TCA alpha/cost threshold multiplier (default 2.2 when estimatedCostBps is provided) */
  tcaCostMultiplier?: number;
}): Map<string, number> {
  const {
    assets,
    grossBudgetLimit,
    riskAversion = 2.6,
    deadband = 0.015,
    maxNetBeta,
    maxSectorExposure = 0.35,
    correlationClusterThreshold = 0.75,
    tcaCostMultiplier = 2.2,
  } = params;
  const out = new Map<string, number>();
  const n = assets.length;
  if (n === 0 || grossBudgetLimit <= 0) return out;

  const hasAllDated = assets.every((a) => Array.isArray(a.datedReturns) && a.datedReturns.length >= 6);
  const sigma = computeLedoitWolfCovariance(
    assets.map((a) => a.dailyReturns),
    0.38,
    hasAllDated ? assets.map((a) => a.datedReturns!) : undefined
  );

  // Identify high-correlation pairs (rho > threshold) on the same side for cluster risk cap
  const highCorrPairs: Array<{ i: number; j: number; clusterCap: number }> = [];
  for (let i = 0; i < n; i++) {
    const vi = Math.sqrt(Math.max(1e-9, sigma[i][i] ?? 0.04));
    for (let j = i + 1; j < n; j++) {
      if (assets[i].side !== assets[j].side) continue;
      const vj = Math.sqrt(Math.max(1e-9, sigma[j][j] ?? 0.04));
      const corr = (sigma[i][j] ?? 0) / (vi * vj);
      if (corr >= correlationClusterThreshold) {
        const pairCap = Math.max(assets[i].maxAbsWeight, assets[j].maxAbsWeight) * 1.35;
        highCorrPairs.push({ i, j, clusterCap: pairCap });
      }
    }
  }

  // Convert expected 5-bar alpha bps into annualized expected excess return (matching Sigma_ann scale)
  const mu = assets.map((a) => {
    const sign = a.side === 'LONG' ? 1 : -1;
    return sign * Math.max(0, a.expectedAlphaBps) * 1e-4 * (252 / 5);
  });

  const w = assets.map((a) => {
    const sign = a.side === 'LONG' ? 1 : -1;
    return sign * Math.min(a.maxAbsWeight, Math.abs(a.currentWeight) || grossBudgetLimit / n);
  });

  // Spectral-norm bound for guaranteed stable gradient step
  let maxRowNorm = 0.05;
  for (let i = 0; i < n; i++) {
    let rowSum = 0;
    for (let j = 0; j < n; j++) rowSum += Math.abs(sigma[i][j] ?? 0);
    if (rowSum > maxRowNorm) maxRowNorm = rowSum;
  }
  const stepSize = Math.min(0.45, 0.85 / Math.max(0.1, riskAversion * maxRowNorm));

  const projectSimplex = (vec: number[]) => {
    for (let i = 0; i < n; i++) {
      if (assets[i].side === 'LONG') {
        vec[i] = Math.max(0, Math.min(assets[i].maxAbsWeight, vec[i]));
      } else {
        vec[i] = Math.min(0, Math.max(-assets[i].maxAbsWeight, vec[i]));
      }
    }

    // Correlation cluster cap (prevents holding 2+ highly correlated names as disguised concentrated bet)
    for (const pair of highCorrPairs) {
      const comb = Math.abs(vec[pair.i]) + Math.abs(vec[pair.j]);
      if (comb > pair.clusterCap && comb > 1e-9) {
        const sc = pair.clusterCap / comb;
        vec[pair.i] *= sc;
        vec[pair.j] *= sc;
      }
    }

    // Single-sector exposure cap
    if (maxSectorExposure > 0 && maxSectorExposure < 1) {
      const secSums = new Map<string, number[]>();
      for (let i = 0; i < n; i++) {
        const sec = (assets[i].sector ?? '').trim();
        if (!sec || sec === '其他' || sec === '未知') continue;
        const arr = secSums.get(sec) ?? [];
        arr.push(i);
        secSums.set(sec, arr);
      }
      for (const indices of secSums.values()) {
        if (indices.length < 2) continue;
        const secGross = indices.reduce((s, idx) => s + Math.abs(vec[idx]), 0);
        if (secGross > maxSectorExposure && secGross > 1e-9) {
          const sc = maxSectorExposure / secGross;
          for (const idx of indices) vec[idx] *= sc;
        }
      }
    }

    // Portfolio Net Beta ceiling projection
    if (typeof maxNetBeta === 'number' && Number.isFinite(maxNetBeta) && maxNetBeta > 0) {
      const netBetaVal = vec.reduce((s, v, idx) => {
        const b = typeof assets[idx].beta === 'number' && Number.isFinite(assets[idx].beta) ? assets[idx].beta! : 1.0;
        return s + v * b;
      }, 0);
      if (Math.abs(netBetaVal) > maxNetBeta) {
        const dominantSign = Math.sign(netBetaVal);
        const dominantBetaSum = vec.reduce((s, v, idx) => {
          const b = typeof assets[idx].beta === 'number' && Number.isFinite(assets[idx].beta) ? assets[idx].beta! : 1.0;
          return Math.sign(v * b) === dominantSign ? s + Math.abs(v * b) : s;
        }, 0);
        if (dominantBetaSum > 1e-9) {
          const excess = Math.abs(netBetaVal) - maxNetBeta;
          const trimScale = Math.max(0, 1 - excess / dominantBetaSum);
          for (let i = 0; i < n; i++) {
            const b = typeof assets[i].beta === 'number' && Number.isFinite(assets[i].beta) ? assets[i].beta! : 1.0;
            if (Math.sign(vec[i] * b) === dominantSign) {
              vec[i] *= trimScale;
            }
          }
        }
      }
    }

    const grossSum = vec.reduce((s, v) => s + Math.abs(v), 0);
    if (grossSum > grossBudgetLimit && grossSum > 1e-9) {
      const scale = grossBudgetLimit / grossSum;
      for (let i = 0; i < n; i++) vec[i] *= scale;
    }
  };

  for (let iter = 0; iter < 90; iter++) {
    const grad = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      let riskTerm = 0;
      for (let j = 0; j < n; j++) {
        riskTerm += (sigma[i][j] ?? 0) * w[j];
      }
      grad[i] = mu[i] - riskAversion * riskTerm;
    }

    for (let i = 0; i < n; i++) {
      w[i] = w[i] + stepSize * grad[i];
    }
    projectSimplex(w);
  }

  // Apply Rebalance Deadband + TCA 2.2x Cost Gate BEFORE final simplex cap projection
  for (let i = 0; i < n; i++) {
    const curSigned = assets[i].currentWeight;
    const sameSign =
      (assets[i].side === 'LONG' && curSigned > 0) ||
      (assets[i].side === 'SHORT' && curSigned < 0);
    if (sameSign && Math.abs(w[i] - curSigned) < deadband) {
      w[i] = curSigned;
      continue;
    }
    if (typeof assets[i].estimatedCostBps === 'number' && assets[i].estimatedCostBps! > 0) {
      const isRiskReduction = Math.abs(w[i]) < Math.abs(curSigned);
      const tca = evaluateTcaRebalanceGate({
        expectedAlphaBps: assets[i].expectedAlphaBps,
        estimatedRoundTripCostBps: assets[i].estimatedCostBps!,
        isRiskReduction,
        costMultiplier: tcaCostMultiplier,
      });
      if (!tca.allowed) {
        w[i] = curSigned;
      }
    }
  }
  projectSimplex(w);

  for (let i = 0; i < n; i++) {
    out.set(assets[i].symbol, Number(Math.abs(w[i]).toFixed(4)));
  }
  return out;
}
