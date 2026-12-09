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
}): Map<string, number> {
  const { assets, grossBudgetLimit, riskAversion = 2.6, deadband = 0.015 } = params;
  const out = new Map<string, number>();
  const n = assets.length;
  if (n === 0 || grossBudgetLimit <= 0) return out;

  const hasAllDated = assets.every((a) => Array.isArray(a.datedReturns) && a.datedReturns.length >= 6);
  const sigma = computeLedoitWolfCovariance(
    assets.map((a) => a.dailyReturns),
    0.38,
    hasAllDated ? assets.map((a) => a.datedReturns!) : undefined
  );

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

  // Apply Rebalance Deadband BEFORE final simplex cap projection so gross budget is strictly respected
  for (let i = 0; i < n; i++) {
    const curSigned = assets[i].currentWeight;
    const sameSign =
      (assets[i].side === 'LONG' && curSigned > 0) ||
      (assets[i].side === 'SHORT' && curSigned < 0);
    if (sameSign && Math.abs(w[i] - curSigned) < deadband) {
      w[i] = curSigned;
    }
  }
  projectSimplex(w);

  for (let i = 0; i < n; i++) {
    out.set(assets[i].symbol, Number(Math.abs(w[i]).toFixed(4)));
  }
  return out;
}
