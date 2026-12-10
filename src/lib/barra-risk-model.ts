/**
 * Institutional Simplified Barra 4-Factor Risk Model, Cross-Sectional OLS Residual Neutralization,
 * and Modified Gram-Schmidt Factor Orthogonalization Engine.
 */

export interface BarraStyleExposure {
  beta: number;
  sizeZ: number;
  volZ: number;
  sector: string;
}

export interface BarraAssetInput {
  symbol: string;
  sector?: string;
  beta?: number | null;
  logSize?: number | null;
  volPct?: number | null;
}

export interface BarraOrthogonalizationResult {
  /** Orthogonalized factor vectors keyed by factor name */
  matrix: Record<string, number[]>;
  avgPairwiseCorrBefore: number;
  avgPairwiseCorrAfter: number;
  barraNeutralized: boolean;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function std(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const v = arr.reduce((s, x) => s + (x - m) * (x - m), 0) / (arr.length - 1);
  return Math.sqrt(Math.max(0, v));
}

function zStandardize(arr: number[]): number[] {
  const m = mean(arr);
  const sd = std(arr);
  if (sd < 1e-9) return arr.map(() => 0);
  return arr.map((v) => Math.max(-3.5, Math.min(3.5, (v - m) / sd)));
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function pearsonAbs(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const denom = Math.sqrt(da * db);
  if (denom < 1e-12) return 0;
  return Math.min(1, Math.abs(num / denom));
}

/**
 * Solves (A) x = b via Gaussian elimination with partial pivoting for small symmetric PD matrices.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) continue;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }

  return M.map((row) => (Number.isFinite(row[n]) ? row[n] : 0));
}

/**
 * Builds simplified Barra 4-style design matrix: [1, betaZ, sizeZ, volZ, ...sectorDummies].
 */
export function buildBarraStyleMatrix(assets: BarraAssetInput[]): {
  exposures: BarraStyleExposure[];
  designMatrix: number[][];
} {
  const n = assets.length;
  const betas = assets.map((a) => (typeof a.beta === 'number' && Number.isFinite(a.beta) ? a.beta : 1.0));
  const sizes = assets.map((a) => (typeof a.logSize === 'number' && Number.isFinite(a.logSize) ? a.logSize : 0));
  const vols = assets.map((a) => (typeof a.volPct === 'number' && Number.isFinite(a.volPct) ? a.volPct : 2.2));

  const betaZ = zStandardize(betas);
  const sizeZ = zStandardize(sizes);
  const volZ = zStandardize(vols);

  // Include sector dummies only for sectors with >= 3 peers to avoid overfitting small universes
  const sectorCounts = new Map<string, number>();
  for (const a of assets) {
    const s = (a.sector ?? '').trim();
    if (s && s !== '未知' && s !== '全市场活跃') {
      sectorCounts.set(s, (sectorCounts.get(s) ?? 0) + 1);
    }
  }
  const activeSectors = Array.from(sectorCounts.entries())
    .filter(([, cnt]) => cnt >= 3)
    .map(([s]) => s)
    .slice(0, 8);

  const exposures: BarraStyleExposure[] = assets.map((a, i) => ({
    beta: Number(betas[i].toFixed(2)),
    sizeZ: Number(sizeZ[i].toFixed(2)),
    volZ: Number(volZ[i].toFixed(2)),
    sector: (a.sector ?? '其他').trim() || '其他',
  }));

  const designMatrix: number[][] = Array.from({ length: n }, (_, i) => {
    const row = [1, betaZ[i], sizeZ[i], volZ[i]];
    const sec = exposures[i].sector;
    for (const s of activeSectors) {
      row.push(sec === s ? 1 : 0);
    }
    return row;
  });

  return { exposures, designMatrix };
}

/**
 * Cross-sectional Ridge-OLS neutralization:
 * f_neutral = f - X (X^T X + lambda I)^(-1) X^T f, then re-standardized to Z-scores in [-3, +3].
 */
export function neutralizeVectorAgainstBarra(
  factorVec: number[],
  designMatrix: number[][],
  ridgeLambda = 1e-4
): number[] {
  const n = factorVec.length;
  if (n < 6 || designMatrix.length !== n || designMatrix[0].length === 0) {
    return factorVec.slice();
  }
  const p = designMatrix[0].length;
  // Normal equations: XtX (p x p) and Xtf (p)
  const XtX: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const Xtf = new Array<number>(p).fill(0);

  for (let i = 0; i < n; i++) {
    const row = designMatrix[i];
    const fi = Number.isFinite(factorVec[i]) ? factorVec[i] : 0;
    for (let j = 0; j < p; j++) {
      Xtf[j] += row[j] * fi;
      for (let k = j; k < p; k++) {
        XtX[j][k] += row[j] * row[k];
      }
    }
  }
  for (let j = 0; j < p; j++) {
    XtX[j][j] += j === 0 ? 1e-8 : ridgeLambda;
    for (let k = 0; k < j; k++) XtX[j][k] = XtX[k][j];
  }

  const coeff = solveLinearSystem(XtX, Xtf);
  const residuals = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let fitted = 0;
    for (let j = 0; j < p; j++) fitted += designMatrix[i][j] * coeff[j];
    residuals[i] = factorVec[i] - fitted;
  }

  const sd = std(residuals);
  if (sd < 1e-9) return residuals.map(() => 0);
  const m = mean(residuals);
  return residuals.map((v) => Number(Math.max(-3, Math.min(3, (v - m) / sd)).toFixed(3)));
}

/**
 * Modified Gram-Schmidt orthogonalization across a prioritized list of cross-sectional factor vectors.
 * Eliminates multicollinearity so composite Alpha does not double-count price momentum / Beta.
 */
export function orthogonalizeFactorMatrix(params: {
  factors: Record<string, number[]>;
  priorityOrder: string[];
  barraDesignMatrix?: number[][];
}): BarraOrthogonalizationResult {
  const keys = params.priorityOrder.filter((k) => Array.isArray(params.factors[k]));
  const out: Record<string, number[]> = {};
  if (keys.length === 0) {
    return { matrix: out, avgPairwiseCorrBefore: 0, avgPairwiseCorrAfter: 0, barraNeutralized: false };
  }

  const n = params.factors[keys[0]].length;
  const calcAvgPairCorr = (mat: Record<string, number[]>): number => {
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < keys.length; i++) {
      const vi = mat[keys[i]];
      if (!vi || std(vi) < 1e-6) continue;
      for (let j = i + 1; j < keys.length; j++) {
        const vj = mat[keys[j]];
        if (!vj || std(vj) < 1e-6) continue;
        sum += pearsonAbs(vi, vj);
        cnt++;
      }
    }
    return cnt > 0 ? Number((sum / cnt).toFixed(3)) : 0;
  };

  const avgPairwiseCorrBefore = calcAvgPairCorr(params.factors);
  const barraNeutralized = Boolean(params.barraDesignMatrix && n >= 8);

  // Step 1: Optional Barra 4-style OLS neutralization
  const working: Record<string, number[]> = {};
  for (const k of keys) {
    working[k] = barraNeutralized
      ? neutralizeVectorAgainstBarra(params.factors[k], params.barraDesignMatrix!)
      : params.factors[k].slice();
  }

  if (n < 6) {
    return {
      matrix: working,
      avgPairwiseCorrBefore,
      avgPairwiseCorrAfter: calcAvgPairCorr(working),
      barraNeutralized,
    };
  }

  // Step 2: Modified Gram-Schmidt on centered vectors
  const basis: number[][] = [];
  for (const k of keys) {
    const raw = working[k];
    const m = mean(raw);
    const v = raw.map((x) => x - m);
    if (std(v) < 1e-6) {
      out[k] = raw.map(() => 0);
      continue;
    }

    for (const q of basis) {
      const denom = dot(q, q);
      if (denom < 1e-12) continue;
      const proj = dot(v, q) / denom;
      for (let i = 0; i < n; i++) v[i] -= proj * q[i];
    }

    const sd = std(v);
    if (sd < 1e-4) {
      // Factor is almost fully spanned by higher-priority factors -> zero out redundant collinearity
      out[k] = v.map(() => 0);
    } else {
      const mv = mean(v);
      const standardized = v.map((x) => Number(Math.max(-3, Math.min(3, (x - mv) / sd)).toFixed(3)));
      basis.push(v);
      out[k] = standardized;
    }
  }

  return {
    matrix: out,
    avgPairwiseCorrBefore,
    avgPairwiseCorrAfter: calcAvgPairCorr(out),
    barraNeutralized,
  };
}
