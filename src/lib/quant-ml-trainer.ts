import { getDataRoot } from './tenant-context';
import fs from 'fs';
import path from 'path';
import type { AllMarketTabId } from './global-markets';
import type { FeatureSnapshotRecord } from './feature-store';
import {
  ALPHA_FACTOR_KEYS,
  ALPHA_FACTOR_META,
  type AlphaFactorKey,
  spearmanRankCorr,
  winsorizeAndZScore,
} from './quant-alpha-engine';

export interface SingleFactorDecayRow {
  key: AlphaFactorKey;
  label: string;
  ic1d: number;
  ic3d: number;
  ic5d: number;
  icir: number;
  halfLifeDays: number | null;
  /** Two-sided p-value for factor IC significance */
  pValue?: number;
  /** Benjamini-Hochberg FDR adjusted q-value */
  qValue?: number;
  /** True when qValue <= 0.10 and positive directional IC */
  fdrSignificant?: boolean;
  status: 'ACTIVE' | 'DECAYING' | 'RETIRED';
}

export interface RidgeAlphaModelResult {
  weights: Record<AlphaFactorKey, number>;
  intercept: number;
  lambda: number;
  sampleCount: number;
  inSampleIC: number;
  oosIC: number;
  icDecay: {
    horizon1d: number;
    horizon3d: number;
    horizon5d: number;
  };
}

export interface MetaLabelerModel {
  weights: number[]; // [intercept, absPredBps, atrPct, regimeVol, directionSign, flowStrength]
  featureMeans?: number[];
  featureStds?: number[];
  aucProxy: number;
  brierScore: number;
  sampleCount: number;
}

export interface WalkForwardFoldSummary {
  fold: number;
  trainEndDate: string;
  oosStartDate: string;
  oosSamples: number;
  oosIC: number;
}

export interface GbdtNode {
  featureIdx: number;
  threshold: number;
  leftVal: number;
  rightVal: number;
}

export interface GbdtDepth2Tree {
  rootFeature: number;
  rootThreshold: number;
  leftChild: GbdtNode | null;
  rightChild: GbdtNode | null;
  leftLeaf: number;
  rightLeaf: number;
}

export interface GbdtAlphaModelResult {
  baseScore: number;
  learningRate: number;
  trees: GbdtDepth2Tree[];
  oosIC: number;
  ensembleOosIC: number;
  ensembleActive: boolean;
}

export interface QuantTrainedMarketModel {
  market: AllMarketTabId;
  trainedAt: string;
  sampleCount: number;
  dateCount: number;
  targetNeutralized?: boolean;
  selectedLambda?: number;
  foldSummaries?: WalkForwardFoldSummary[];
  psiDriftScore?: number;
  driftWarning?: boolean;
  factorDecayTable?: SingleFactorDecayRow[];
  ridge: RidgeAlphaModelResult;
  gbdt?: GbdtAlphaModelResult;
  metaLabeler: MetaLabelerModel;
  deflatedSharpe: number;
  pboProxy: number;
  validationPassed: boolean;
  validationSummary: string;
}

export interface QuantModelStore {
  version: number;
  updatedAt: string;
  models: Partial<Record<AllMarketTabId, QuantTrainedMarketModel>>;
}

const MODELS_FILE = path.join(getDataRoot(), 'quant-models.json');

function writeModelsAtomic(store: QuantModelStore): void {
  const dir = path.dirname(MODELS_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const tmpFile = `${MODELS_FILE}.${suffix}`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf-8');
  try {
    fs.renameSync(tmpFile, MODELS_FILE);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EPERM' || code === 'EACCES' || code === 'EXDEV') {
      fs.copyFileSync(tmpFile, MODELS_FILE);
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        // ignore temp cleanup error on Windows
      }
    } else {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore
      }
      throw err;
    }
  }
}

export function readQuantModelStore(): QuantModelStore {
  try {
    if (!fs.existsSync(MODELS_FILE)) {
      return { version: 1, updatedAt: new Date().toISOString(), models: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(MODELS_FILE, 'utf-8')) as Partial<QuantModelStore>;
    return {
      version: 1,
      updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      models: parsed?.models ?? {},
    };
  } catch {
    return { version: 1, updatedAt: new Date().toISOString(), models: {} };
  }
}

export function getActiveTrainedModel(market: AllMarketTabId): QuantTrainedMarketModel | null {
  const store = readQuantModelStore();
  const m = store.models[market];
  if (!m || !m.validationPassed) return null;
  return m;
}

/**
 * Evaluates true daily cross-sectional Spearman RankIC (averaging per-date RankIC where >=4 peers exist).
 * Falls back to pooled tie-aware RankIC only when all observations come from a single cross-section.
 */
export function computeDailyCrossSectionalIC(
  records: FeatureSnapshotRecord[],
  preds: number[],
  extractTarget: (r: FeatureSnapshotRecord) => number | null
): { meanIC: number; icir: number; datesUsed: number } {
  const byDate = new Map<string, { pred: number; y: number }[]>();
  for (let i = 0; i < records.length; i++) {
    const y = extractTarget(records[i]);
    const p = preds[i];
    if (y === null || !Number.isFinite(y) || !Number.isFinite(p)) continue;
    const arr = byDate.get(records[i].date) ?? [];
    arr.push({ pred: p, y });
    byDate.set(records[i].date, arr);
  }

  const dailyICs: number[] = [];
  for (const bucket of byDate.values()) {
    if (bucket.length < 4) continue;
    dailyICs.push(
      spearmanRankCorr(
        bucket.map((b) => b.pred),
        bucket.map((b) => b.y)
      )
    );
  }

  if (dailyICs.length >= 2) {
    const m = dailyICs.reduce((s, v) => s + v, 0) / dailyICs.length;
    const vr = dailyICs.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, dailyICs.length - 1);
    const sd = Math.sqrt(Math.max(1e-6, vr));
    return {
      meanIC: Number(m.toFixed(3)),
      icir: Number((m / sd).toFixed(2)),
      datesUsed: dailyICs.length,
    };
  }

  // Few distinct dates with large cross-section (e.g. unit test / single-date wide pool)
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < records.length; i++) {
    const y = extractTarget(records[i]);
    if (y !== null && Number.isFinite(y) && Number.isFinite(preds[i])) {
      xs.push(preds[i]);
      ys.push(y);
    }
  }
  if (xs.length >= 6) {
    const ic = spearmanRankCorr(xs, ys);
    return { meanIC: Number(ic.toFixed(3)), icir: Number(ic.toFixed(2)), datesUsed: byDate.size };
  }
  return { meanIC: 0, icir: 0, datesUsed: 0 };
}

/**
 * Computes genuine trapezoidal ROC-AUC from predicted probabilities and binary {0,1} labels.
 */
export function computeRocAuc(probs: number[], labels: number[]): number {
  const n = Math.min(probs.length, labels.length);
  const pairs = Array.from({ length: n }, (_, i) => ({ p: probs[i], y: labels[i] })).sort(
    (a, b) => b.p - a.p
  );
  const posTot = pairs.filter((x) => x.y === 1).length;
  const negTot = pairs.length - posTot;
  if (posTot === 0 || negTot === 0) return 0.5;
  let tp = 0;
  let fp = 0;
  let prevTp = 0;
  let prevFp = 0;
  let auc = 0;
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i].y === 1) tp++;
    else fp++;
    if (i + 1 === pairs.length || pairs[i + 1].p !== pairs[i].p) {
      auc += ((fp - prevFp) * (tp + prevTp)) / 2;
      prevTp = tp;
      prevFp = fp;
    }
  }
  return Number(Math.max(0.05, Math.min(0.99, auc / (posTot * negTot))).toFixed(3));
}

/**
 * Computes Population Stability Index (PSI) between baseline and recent numeric distributions
 * to alert on live feature/signal drift (>= 0.25 indicates meaningful regime shift).
 */
export function computePsiDrift(baseline: number[], recent: number[]): number {
  if (baseline.length < 15 || recent.length < 10) return 0;
  const bins = [-10, -1.5, -0.75, 0, 0.75, 1.5, 10];
  const bucketProbs = (arr: number[]) => {
    const counts = new Array<number>(bins.length - 1).fill(0);
    for (const v of arr) {
      let placed = false;
      for (let b = 0; b < bins.length - 1; b++) {
        if (v < bins[b + 1] || b === bins.length - 2) {
          counts[b] += 1;
          placed = true;
          break;
        }
      }
      if (!placed) counts[counts.length - 1] += 1;
    }
    const n = arr.length;
    return counts.map((c) => Math.max(0.005, c / n));
  };
  const p = bucketProbs(baseline);
  const q = bucketProbs(recent);
  let psi = 0;
  for (let i = 0; i < p.length; i++) {
    psi += (q[i] - p[i]) * Math.log(q[i] / p[i]);
  }
  return Number(Math.max(0, psi).toFixed(3));
}

/**
 * Solves A * x = b using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const mat = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let bestVal = Math.abs(mat[col][col]);
    for (let r = col + 1; r < n; r++) {
      const av = Math.abs(mat[r][col]);
      if (av > bestVal) {
        bestVal = av;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = mat[col];
      mat[col] = mat[pivotRow];
      mat[pivotRow] = tmp;
    }
    const diag = Math.abs(mat[col][col]) < 1e-9 ? 1e-9 : mat[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = mat[r][col] / diag;
      for (let c = col; c <= n; c++) {
        mat[r][c] -= factor * mat[col][c];
      }
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = mat[i][n];
    for (let j = i + 1; j < n; j++) {
      sum -= mat[i][j] * x[j];
    }
    const diag = Math.abs(mat[i][i]) < 1e-9 ? 1e-9 : mat[i][i];
    x[i] = sum / diag;
  }
  return x;
}

/**
 * L2-regularized Ridge Regression solving w = (X^T X + lambda * I)^{-1} X^T y.
 * Operates on cross-sectionally Z-scored features for well-conditioned weights.
 */
export function fitRidgeLinearModel(
  X: number[][],
  y: number[],
  lambda = 16
): { weights: number[]; intercept: number } {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  if (n < 8 || p === 0) {
    return { weights: new Array<number>(p).fill(1 / Math.max(1, p)), intercept: 0 };
  }
  const yMean = y.reduce((s, v) => s + v, 0) / n;
  const xMeans = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) xMeans[j] += X[i][j];
  }
  for (let j = 0; j < p; j++) xMeans[j] /= n;

  const xtx = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const xty = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    const dy = y[i] - yMean;
    for (let j = 0; j < p; j++) {
      const dxj = X[i][j] - xMeans[j];
      xty[j] += dxj * dy;
      for (let k = j; k < p; k++) {
        xtx[j][k] += dxj * (X[i][k] - xMeans[k]);
      }
    }
  }
  for (let j = 0; j < p; j++) {
    xtx[j][j] += lambda;
    for (let k = 0; k < j; k++) {
      xtx[j][k] = xtx[k][j];
    }
  }
  const rawW = solveLinearSystem(xtx, xty).map((v) =>
    Number.isFinite(v) ? Math.max(-2.2, Math.min(2.2, v)) : 0
  );
  const dotMeans = rawW.reduce((s, w, j) => s + w * xMeans[j], 0);
  return {
    weights: rawW,
    intercept: Number((yMean - dotMeans).toFixed(4)),
  };
}

function sigmoid(z: number): number {
  const clamped = Math.max(-20, Math.min(20, z));
  return 1 / (1 + Math.exp(-clamped));
}

/**
 * Calibrated Binary Logistic Regression via standardized L2-regularized gradient ascent
 * predicting P(win | absSignal, atrPct, regimeVol, dirSign, flowStrength) with out-of-fold evaluation.
 */
export function fitLogisticMetaLabeler(
  features: number[][],
  labels: number[], // 1 = cost-adjusted positive profitable trade, 0 = stop/loss
  l2 = 4.0,
  epochs = 160
): MetaLabelerModel {
  const n = features.length;
  const dim = features[0]?.length ?? 5;
  const w = new Array<number>(dim + 1).fill(0); // w[0] = intercept
  if (n < 12) {
    return {
      weights: [0.12, 0.35, -0.05, -0.03, 0.05, 0.08],
      aucProxy: 0.5,
      brierScore: 0.25,
      sampleCount: n,
    };
  }

  // Chronological 65% fit / 35% out-of-fold validation (with 3-sample gap)
  const splitIdx = n >= 24 ? Math.floor(n * 0.65) : n;
  const trainEnd = splitIdx;
  const evalStart = n >= 24 ? Math.min(n - 4, splitIdx + 2) : 0;

  // Standardize features strictly using training split mean & std
  const means = new Array<number>(dim).fill(0);
  const stds = new Array<number>(dim).fill(1);
  for (let j = 0; j < dim; j++) {
    let sm = 0;
    for (let i = 0; i < trainEnd; i++) sm += features[i][j] ?? 0;
    means[j] = sm / Math.max(1, trainEnd);
    let sv = 0;
    for (let i = 0; i < trainEnd; i++) {
      const d = (features[i][j] ?? 0) - means[j];
      sv += d * d;
    }
    stds[j] = Math.max(0.1, Math.sqrt(sv / Math.max(1, trainEnd - 1)));
  }

  const normRows = features.map((row) =>
    row.map((val, j) => Math.max(-4, Math.min(4, ((val ?? 0) - means[j]) / stds[j])))
  );

  const lr = 0.1;
  for (let ep = 0; ep < epochs; ep++) {
    const grads = new Array<number>(dim + 1).fill(0);
    for (let i = 0; i < trainEnd; i++) {
      let z = w[0];
      for (let j = 0; j < dim; j++) z += w[j + 1] * normRows[i][j];
      const p = sigmoid(z);
      const err = p - labels[i];
      grads[0] += err;
      for (let j = 0; j < dim; j++) {
        grads[j + 1] += err * normRows[i][j];
      }
    }
    w[0] -= (lr * grads[0]) / Math.max(1, trainEnd);
    for (let j = 1; j <= dim; j++) {
      w[j] -= lr * (grads[j] / Math.max(1, trainEnd) + (l2 / Math.max(1, trainEnd)) * w[j]);
      w[j] = Math.max(-3, Math.min(3, w[j]));
    }
  }

  const evalProbs: number[] = [];
  const evalLabels: number[] = [];
  let brier = 0;
  for (let i = evalStart; i < n; i++) {
    let z = w[0];
    for (let j = 0; j < dim; j++) z += w[j + 1] * normRows[i][j];
    const p = sigmoid(z);
    brier += (p - labels[i]) ** 2;
    evalProbs.push(p);
    evalLabels.push(labels[i]);
  }
  const evalN = Math.max(1, evalProbs.length);
  return {
    weights: w.map((v) => Number(v.toFixed(4))),
    featureMeans: means.map((v) => Number(v.toFixed(4))),
    featureStds: stds.map((v) => Number(v.toFixed(4))),
    aucProxy: computeRocAuc(evalProbs, evalLabels),
    brierScore: Number((brier / evalN).toFixed(4)),
    sampleCount: n,
  };
}

export function predictMetaWinProbability(
  model: MetaLabelerModel | null | undefined,
  input: {
    absSignalZ: number;
    atrPct: number;
    regimeVol: number;
    directionSign: 1 | -1;
    flowStrength: number;
  }
): number {
  if (!model || model.weights.length < 6) {
    // Baseline calibrated probability curve anchored at 0.52
    return Number(
      Math.max(
        0.38,
        Math.min(0.78, 0.48 + Math.min(2.5, Math.abs(input.absSignalZ)) * 0.1 - Math.max(0, input.atrPct - 5) * 0.015)
      ).toFixed(3)
    );
  }
  const rawVec = [
    Math.min(3, Math.abs(input.absSignalZ)),
    Math.min(12, Math.max(0.5, input.atrPct)) / 4,
    Math.min(12, Math.max(0.5, input.regimeVol)) / 4,
    input.directionSign,
    Math.max(-3, Math.min(3, input.flowStrength / 10)),
  ];
  let z = model.weights[0];
  for (let i = 0; i < 5; i++) {
    const mu = model.featureMeans?.[i] ?? 0;
    const sd = Math.max(0.1, model.featureStds?.[i] ?? 1);
    const xScaled = Math.max(-4, Math.min(4, (rawVec[i] - mu) / sd));
    z += model.weights[i + 1] * xScaled;
  }
  return Number(Math.max(0.08, Math.min(0.92, sigmoid(z))).toFixed(3));
}

function standardizeCrossSections(records: FeatureSnapshotRecord[]): number[][] {
  const byDate = new Map<string, { idx: number; rec: FeatureSnapshotRecord }[]>();
  records.forEach((rec, idx) => {
    const arr = byDate.get(rec.date) ?? [];
    arr.push({ idx, rec });
    byDate.set(rec.date, arr);
  });

  const out: number[][] = Array.from({ length: records.length }, () =>
    new Array<number>(ALPHA_FACTOR_KEYS.length).fill(0)
  );
  for (const group of byDate.values()) {
    for (let j = 0; j < ALPHA_FACTOR_KEYS.length; j++) {
      const k = ALPHA_FACTOR_KEYS[j];
      const raw = group.map((g) => g.rec.features[k] ?? 0);
      const z = group.length >= 3 ? winsorizeAndZScore(raw) : raw.map((v) => Math.max(-3, Math.min(3, v * 0.25)));
      for (let g = 0; g < group.length; g++) {
        out[group[g].idx][j] = z[g] ?? 0;
      }
    }
  }
  return out;
}

/**
 * Multi-Fold Purged Walk-Forward Training Pipeline (with Embargo + Hyperparameter Tuning):
 * 1) Standardizes historical feature panels cross-sectionally per date (zero future leakage)
 * 2) Evaluates chronological Purged Expanding Folds (5-bar purge + 2-bar embargo) over Ridge lambda grid
 * 3) Computes per-date Cross-Sectional RankIC & 1D/3D/5D IC decay strictly on OOS slices (no IS fallback)
 * 4) Fits standardized Meta-Labeler Logistic P(win) against cost-adjusted Triple-Barrier outcomes (OOF AUC/Brier)
 * 5) Computes Deflated Sharpe Ratio (overlap-adjusted), PBO gate & Feature PSI Drift alerts
 */
/**
 * Industry + market cross-sectional neutralization of 5d forward returns.
 * Removes daily market beta and sector beta (when a sector has >= 3 names on that date)
 * so both Ridge and GBDT learn pure cross-sectional Alpha ordering.
 */
export function neutralizeCrossSectionTarget(
  records: Pick<FeatureSnapshotRecord, 'date' | 'sector' | 'forwardReturn5d'>[]
): number[] {
  const byDate = new Map<string, number[]>();
  for (let i = 0; i < records.length; i++) {
    const list = byDate.get(records[i].date) ?? [];
    list.push(i);
    byDate.set(records[i].date, list);
  }

  const out = new Array<number>(records.length).fill(0);
  for (const idxs of byDate.values()) {
    const validIdxs = idxs.filter(
      (i) => typeof records[i].forwardReturn5d === 'number' && Number.isFinite(records[i].forwardReturn5d)
    );
    if (validIdxs.length === 0) continue;
    const marketMean =
      validIdxs.reduce((s, i) => s + (records[i].forwardReturn5d ?? 0), 0) / validIdxs.length;

    const bySector = new Map<string, number[]>();
    for (const i of validIdxs) {
      const sec = (records[i].sector ?? '').trim();
      if (!sec) continue;
      const list = bySector.get(sec) ?? [];
      list.push(i);
      bySector.set(sec, list);
    }

    const sectorMeanMap = new Map<string, number>();
    for (const [sec, sIdxs] of bySector.entries()) {
      if (sIdxs.length >= 3) {
        const sm = sIdxs.reduce((s, i) => s + (records[i].forwardReturn5d ?? 0), 0) / sIdxs.length;
        sectorMeanMap.set(sec, sm);
      }
    }

    for (const i of validIdxs) {
      const sec = (records[i].sector ?? '').trim();
      const benchmarkMean = sectorMeanMap.get(sec) ?? marketMean;
      out[i] = (records[i].forwardReturn5d ?? 0) - benchmarkMean;
    }
  }
  return out;
}

const GBDT_THRESHOLDS = [-0.85, 0, 0.85];

function findBestStumpSplit(
  X: number[][],
  residuals: number[],
  indices: number[],
  regLambda: number
): { featureIdx: number; threshold: number; leftVal: number; rightVal: number; gain: number; leftIdx: number[]; rightIdx: number[] } | null {
  if (indices.length < 6) return null;
  const p = X[0]?.length ?? 0;
  let totalSum = 0;
  for (const idx of indices) totalSum += residuals[idx];
  const parentScore = (totalSum * totalSum) / (indices.length + regLambda);

  let bestGain = 1e-6;
  let best: {
    featureIdx: number;
    threshold: number;
    leftVal: number;
    rightVal: number;
    gain: number;
    leftIdx: number[];
    rightIdx: number[];
  } | null = null;

  for (let f = 0; f < p; f++) {
    for (const thr of GBDT_THRESHOLDS) {
      let lSum = 0;
      let lCnt = 0;
      let rSum = 0;
      let rCnt = 0;
      for (const idx of indices) {
        if (X[idx][f] <= thr) {
          lSum += residuals[idx];
          lCnt++;
        } else {
          rSum += residuals[idx];
          rCnt++;
        }
      }
      if (lCnt < 3 || rCnt < 3) continue;
      const score = (lSum * lSum) / (lCnt + regLambda) + (rSum * rSum) / (rCnt + regLambda);
      const gain = score - parentScore;
      if (gain > bestGain) {
        bestGain = gain;
        const leftIdx: number[] = [];
        const rightIdx: number[] = [];
        for (const idx of indices) {
          if (X[idx][f] <= thr) leftIdx.push(idx);
          else rightIdx.push(idx);
        }
        best = {
          featureIdx: f,
          threshold: thr,
          leftVal: lSum / (lCnt + regLambda),
          rightVal: rSum / (rCnt + regLambda),
          gain,
          leftIdx,
          rightIdx,
        };
      }
    }
  }
  return best;
}

export function fitDepth2GbdtModel(
  X: number[][],
  y: number[],
  nEstimators = 16,
  learningRate = 0.12,
  regLambda = 4.0
): { baseScore: number; learningRate: number; trees: GbdtDepth2Tree[] } {
  const n = X.length;
  if (n < 12) {
    return { baseScore: 0, learningRate, trees: [] };
  }
  const baseScore = y.reduce((s, v) => s + v, 0) / n;
  const preds = new Array<number>(n).fill(baseScore);
  const allIndices = Array.from({ length: n }, (_, i) => i);
  const trees: GbdtDepth2Tree[] = [];

  for (let t = 0; t < nEstimators; t++) {
    const residuals = y.map((yi, i) => yi - preds[i]);
    let root = findBestStumpSplit(X, residuals, allIndices, regLambda);
    let leftSplit = root ? findBestStumpSplit(X, residuals, root.leftIdx, regLambda) : null;
    let rightSplit = root ? findBestStumpSplit(X, residuals, root.rightIdx, regLambda) : null;

    // If no 1D marginal split yields positive gain (e.g., pure 2-way XOR/quadrant interaction),
    // search Depth-2 lookahead splits on threshold 0 across features.
    if (!root) {
      const p = X[0]?.length ?? 0;
      let bestTwoLevelGain = 1e-6;
      for (let f = 0; f < p; f++) {
        const lIdx: number[] = [];
        const rIdx: number[] = [];
        let lSum = 0;
        let rSum = 0;
        for (const idx of allIndices) {
          if (X[idx][f] <= 0) {
            lIdx.push(idx);
            lSum += residuals[idx];
          } else {
            rIdx.push(idx);
            rSum += residuals[idx];
          }
        }
        if (lIdx.length < 6 || rIdx.length < 6) continue;
        const ls = findBestStumpSplit(X, residuals, lIdx, regLambda);
        const rs = findBestStumpSplit(X, residuals, rIdx, regLambda);
        const combinedGain = (ls?.gain ?? 0) + (rs?.gain ?? 0);
        if (combinedGain > bestTwoLevelGain) {
          bestTwoLevelGain = combinedGain;
          root = {
            featureIdx: f,
            threshold: 0,
            leftVal: lSum / (lIdx.length + regLambda),
            rightVal: rSum / (rIdx.length + regLambda),
            gain: combinedGain,
            leftIdx: lIdx,
            rightIdx: rIdx,
          };
          leftSplit = ls;
          rightSplit = rs;
        }
      }
    }

    if (!root) break;

    const tree: GbdtDepth2Tree = {
      rootFeature: root.featureIdx,
      rootThreshold: root.threshold,
      leftChild: leftSplit
        ? {
            featureIdx: leftSplit.featureIdx,
            threshold: leftSplit.threshold,
            leftVal: Number(leftSplit.leftVal.toFixed(5)),
            rightVal: Number(leftSplit.rightVal.toFixed(5)),
          }
        : null,
      rightChild: rightSplit
        ? {
            featureIdx: rightSplit.featureIdx,
            threshold: rightSplit.threshold,
            leftVal: Number(rightSplit.leftVal.toFixed(5)),
            rightVal: Number(rightSplit.rightVal.toFixed(5)),
          }
        : null,
      leftLeaf: Number(root.leftVal.toFixed(5)),
      rightLeaf: Number(root.rightVal.toFixed(5)),
    };

    for (let i = 0; i < n; i++) {
      const row = X[i];
      let leafVal: number;
      if (row[tree.rootFeature] <= tree.rootThreshold) {
        leafVal = tree.leftChild
          ? row[tree.leftChild.featureIdx] <= tree.leftChild.threshold
            ? tree.leftChild.leftVal
            : tree.leftChild.rightVal
          : tree.leftLeaf;
      } else {
        leafVal = tree.rightChild
          ? row[tree.rightChild.featureIdx] <= tree.rightChild.threshold
            ? tree.rightChild.leftVal
            : tree.rightChild.rightVal
          : tree.rightLeaf;
      }
      preds[i] += learningRate * leafVal;
    }

    trees.push(tree);
  }

  return { baseScore: Number(baseScore.toFixed(5)), learningRate, trees };
}

export function predictGbdtModel(
  model: { baseScore: number; learningRate: number; trees: GbdtDepth2Tree[] },
  row: number[]
): number {
  let score = model.baseScore;
  for (const tree of model.trees) {
    let leafVal: number;
    if ((row[tree.rootFeature] ?? 0) <= tree.rootThreshold) {
      leafVal = tree.leftChild
        ? (row[tree.leftChild.featureIdx] ?? 0) <= tree.leftChild.threshold
          ? tree.leftChild.leftVal
          : tree.leftChild.rightVal
        : tree.leftLeaf;
    } else {
      leafVal = tree.rightChild
        ? (row[tree.rightChild.featureIdx] ?? 0) <= tree.rightChild.threshold
          ? tree.rightChild.leftVal
          : tree.rightChild.rightVal
        : tree.rightLeaf;
    }
    score += model.learningRate * leafVal;
  }
  return score;
}

export function trainQuantModelOnSnapshots(
  market: AllMarketTabId,
  rawRecords: FeatureSnapshotRecord[]
): QuantTrainedMarketModel {
  const records = rawRecords
    .filter(
      (r) =>
        typeof r.forwardReturn5d === 'number' &&
        Number.isFinite(r.forwardReturn5d) &&
        r.tripleBarrierLabel !== null
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const distinctDates = Array.from(new Set(records.map((r) => r.date))).sort();
  const sampleCount = records.length;
  const fallbackWeights = Object.fromEntries(ALPHA_FACTOR_KEYS.map((k) => [k, 1])) as Record<
    AlphaFactorKey,
    number
  >;

  if (sampleCount < 30 || distinctDates.length < 12) {
    return {
      market,
      trainedAt: new Date().toISOString(),
      sampleCount,
      dateCount: distinctDates.length,
      selectedLambda: 18,
      foldSummaries: [],
      psiDriftScore: 0,
      driftWarning: false,
      ridge: {
        weights: fallbackWeights,
        intercept: 0,
        lambda: 18,
        sampleCount,
        inSampleIC: 0,
        oosIC: 0,
        icDecay: { horizon1d: 0, horizon3d: 0, horizon5d: 0 },
      },
      metaLabeler: {
        weights: [0.12, 0.35, -0.05, -0.03, 0.05, 0.08],
        aucProxy: 0.5,
        brierScore: 0.25,
        sampleCount: 0,
      },
      deflatedSharpe: 0,
      pboProxy: 0.5,
      validationPassed: false,
      validationSummary: `样本不足（仅 ${sampleCount} 条 / ${distinctDates.length} 截面日，需 ≥30 条且 ≥12 日）`,
    };
  }

  const XAll = standardizeCrossSections(records);
  const yAllNeutralized = neutralizeCrossSectionTarget(records);
  const purgeGap = 5;
  const embargoGap = 2;

  // Inner hyperparameter tuning over Ridge lambda grid on the final training split before final OOS
  const splitDateIdx = Math.max(6, Math.floor(distinctDates.length * 0.62));
  const trainEndDate = distinctDates[splitDateIdx - 1];
  const oosStartDate =
    distinctDates[Math.min(distinctDates.length - 1, splitDateIdx + purgeGap + embargoGap)];

  const XTrain: number[][] = [];
  const yTrain: number[] = [];
  const recTrain: FeatureSnapshotRecord[] = [];
  const XOos: number[][] = [];
  const yOos: number[] = [];
  const recOos: FeatureSnapshotRecord[] = [];

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r.date <= trainEndDate) {
      XTrain.push(XAll[i]);
      yTrain.push(yAllNeutralized[i]);
      recTrain.push(r);
    } else if (r.date >= oosStartDate) {
      XOos.push(XAll[i]);
      yOos.push(yAllNeutralized[i]);
      recOos.push(r);
    }
  }

  // Tune lambda via inner expanding chronological validation inside recTrain (never touches recOos)
  const lambdaGrid = [6, 18, 36, 72];
  let bestLambda = 18;
  let bestInnerScore = -Infinity;
  const trainDistinct = Array.from(new Set(recTrain.map((r) => r.date))).sort();
  if (trainDistinct.length >= 10) {
    const innerCut = Math.floor(trainDistinct.length * 0.65);
    const innerTrainEnd = trainDistinct[innerCut - 1];
    const innerValStart = trainDistinct[Math.min(trainDistinct.length - 1, innerCut + 3)];
    const xInTr: number[][] = [];
    const yInTr: number[] = [];
    const xInVal: number[][] = [];
    const recInVal: FeatureSnapshotRecord[] = [];
    for (let i = 0; i < recTrain.length; i++) {
      if (recTrain[i].date <= innerTrainEnd) {
        xInTr.push(XTrain[i]);
        yInTr.push(yTrain[i]);
      } else if (recTrain[i].date >= innerValStart) {
        xInVal.push(XTrain[i]);
        recInVal.push(recTrain[i]);
      }
    }
    if (xInTr.length >= 12 && xInVal.length >= 8) {
      for (const lam of lambdaGrid) {
        const fit = fitRidgeLinearModel(xInTr, yInTr, lam);
        const preds = xInVal.map(
          (row) => fit.intercept + row.reduce((s, v, j) => s + v * (fit.weights[j] ?? 0), 0)
        );
        const { meanIC } = computeDailyCrossSectionalIC(recInVal, preds, (r) => r.forwardReturn5d);
        if (meanIC > bestInnerScore) {
          bestInnerScore = meanIC;
          bestLambda = lam;
        }
      }
    }
  }

  // Evaluate 3 Purged Walk-Forward Expanding Folds for stability diagnostics
  const foldSummaries: WalkForwardFoldSummary[] = [];
  const foldFracs = [0.42, 0.56, 0.68];
  for (let fIdx = 0; fIdx < foldFracs.length; fIdx++) {
    const cut = Math.floor(distinctDates.length * foldFracs[fIdx]);
    const endCutNext =
      fIdx + 1 < foldFracs.length
        ? distinctDates[Math.min(distinctDates.length - 1, Math.floor(distinctDates.length * foldFracs[fIdx + 1]) + 4)]
        : distinctDates[distinctDates.length - 1];
    if (cut < 4 || cut + purgeGap >= distinctDates.length) continue;
    const fTrainEnd = distinctDates[cut - 1];
    const fOosStart = distinctDates[cut + purgeGap];
    const fXTr: number[][] = [];
    const fYTr: number[] = [];
    const fXOos: number[][] = [];
    const fRecOos: FeatureSnapshotRecord[] = [];
    for (let i = 0; i < records.length; i++) {
      const d = records[i].date;
      if (d <= fTrainEnd) {
        fXTr.push(XAll[i]);
        fYTr.push(yAllNeutralized[i]);
      } else if (d >= fOosStart && d <= endCutNext) {
        fXOos.push(XAll[i]);
        fRecOos.push(records[i]);
      }
    }
    if (fXTr.length >= 12 && fRecOos.length >= 6) {
      const fFit = fitRidgeLinearModel(fXTr, fYTr, bestLambda);
      const fPred = fXOos.map(
        (row) => fFit.intercept + row.reduce((s, v, j) => s + v * (fFit.weights[j] ?? 0), 0)
      );
      const { meanIC } = computeDailyCrossSectionalIC(fRecOos, fPred, (r) => r.forwardReturn5d);
      foldSummaries.push({
        fold: fIdx + 1,
        trainEndDate: fTrainEnd,
        oosStartDate: fOosStart,
        oosSamples: fRecOos.length,
        oosIC: meanIC,
      });
    }
  }

  const ridgeFit = fitRidgeLinearModel(XTrain, yTrain, bestLambda);
  const predictRidge = (row: number[]) =>
    ridgeFit.intercept + row.reduce((s, v, j) => s + v * (ridgeFit.weights[j] ?? 0), 0);

  const gbdtFit = fitDepth2GbdtModel(XTrain, yTrain, 16, 0.12, 4.0);
  const predRidgeTrain = XTrain.map(predictRidge);
  const predRidgeOos = XOos.map(predictRidge);
  const predGbdtTrain = XTrain.map((row) => predictGbdtModel(gbdtFit, row));
  const predGbdtOos = XOos.map((row) => predictGbdtModel(gbdtFit, row));

  const zNormalize = (vals: number[]): number[] => {
    if (vals.length === 0) return [];
    const m = vals.reduce((s, v) => s + v, 0) / vals.length;
    const sd = Math.sqrt(
      vals.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, vals.length)
    );
    return sd > 1e-6 ? vals.map((v) => (v - m) / sd) : vals.map(() => 0);
  };

  const zRidgeTrain = zNormalize(predRidgeTrain);
  const zGbdtTrain = zNormalize(predGbdtTrain);
  const zRidgeOos = zNormalize(predRidgeOos);
  const zGbdtOos = zNormalize(predGbdtOos);

  const predEnsTrain = zRidgeTrain.map((v, i) => 0.5 * v + 0.5 * (zGbdtTrain[i] ?? 0));
  const predEnsOos = zRidgeOos.map((v, i) => 0.5 * v + 0.5 * (zGbdtOos[i] ?? 0));

  const oosValid = recOos.length >= 8;
  const ridgeOosIC = oosValid
    ? computeDailyCrossSectionalIC(recOos, predRidgeOos, (r) => r.forwardReturn5d).meanIC
    : 0;
  const gbdtOosIC = oosValid
    ? computeDailyCrossSectionalIC(recOos, predGbdtOos, (r) => r.forwardReturn5d).meanIC
    : 0;
  const ensembleOosIC = oosValid
    ? computeDailyCrossSectionalIC(recOos, predEnsOos, (r) => r.forwardReturn5d).meanIC
    : 0;

  const ensembleActive = oosValid && gbdtFit.trees.length > 0 && ensembleOosIC > ridgeOosIC + 0.003;
  const predTrain = ensembleActive ? predEnsTrain : predRidgeTrain;
  const predOos = ensembleActive ? predEnsOos : predRidgeOos;

  const inSampleIC = computeDailyCrossSectionalIC(recTrain, predTrain, (r) => r.forwardReturn5d).meanIC;
  const oosIC = ensembleActive ? ensembleOosIC : ridgeOosIC;

  const horizon1d = oosValid
    ? computeDailyCrossSectionalIC(recOos, predOos, (r) => r.forwardReturn1d).meanIC
    : 0;
  const horizon3d = oosValid
    ? computeDailyCrossSectionalIC(recOos, predOos, (r) => r.forwardReturn3d).meanIC
    : 0;
  const horizon5d = oosIC;

  // PSI feature drift check between early training prediction spread vs most recent OOS slice
  const psiDriftScore = computePsiDrift(predTrain, predOos);
  const driftWarning = psiDriftScore >= 0.25;

  // Normalize weights to scale centered around 1.0 magnitude while preserving learned signs & magnitudes
  const absMeanW =
    ridgeFit.weights.reduce((s, v) => s + Math.abs(v), 0) / Math.max(1, ridgeFit.weights.length);
  const normScale = absMeanW > 1e-4 ? 1 / absMeanW : 1;
  const weightMap = {} as Record<AlphaFactorKey, number>;
  ALPHA_FACTOR_KEYS.forEach((k, idx) => {
    const raw = (ridgeFit.weights[idx] ?? 0) * normScale;
    weightMap[k] = Number(Math.max(-2.2, Math.min(2.2, raw)).toFixed(2));
  });

  // Meta-Labeling on OOS (or Train if OOS small) using cost-adjusted directional profit
  const roundTripCostPct =
    market === 'A' ? 0.24 : market === 'FUT' ? 0.08 : market === 'CRYPTO' ? 0.14 : 0.15;
  const metaSrcRecs = recOos.length >= 20 ? recOos : recTrain;
  const metaSrcPred = recOos.length >= 20 ? predOos : predTrain;
  const metaX: number[][] = [];
  const metaY: number[] = [];
  const oosStrategyRets: number[] = [];

  for (let i = 0; i < metaSrcRecs.length; i++) {
    const r = metaSrcRecs[i];
    const p = metaSrcPred[i];
    const dirSign: 1 | -1 = p >= 0 ? 1 : -1;
    const realRet = r.barrierReturnPct ?? r.forwardReturn5d ?? 0;
    const netRet = dirSign * realRet - roundTripCostPct;
    const directionalWin = netRet > 0.05 ? 1 : 0;
    oosStrategyRets.push(netRet);
    metaX.push([
      Math.min(3, Math.abs(p) / Math.max(0.5, r.atrPct)),
      Math.min(12, Math.max(0.5, r.atrPct)) / 4,
      Math.min(12, Math.max(0.5, r.regimeVol)) / 4,
      dirSign,
      Math.max(-3, Math.min(3, (r.features.flowContrarian ?? 0) / 10)),
    ]);
    metaY.push(directionalWin);
  }

  const metaModel = fitLogisticMetaLabeler(metaX, metaY, 4.0, 160);

  // Overlap-adjusted Deflated Sharpe Ratio (5-day returns carry ~sqrt(45) -> divide by autocorrelation factor sqrt(2.2))
  const mMean =
    oosStrategyRets.length > 0
      ? oosStrategyRets.reduce((s, v) => s + v, 0) / oosStrategyRets.length
      : 0;
  const mVar =
    oosStrategyRets.length > 1
      ? oosStrategyRets.reduce((s, v) => s + (v - mMean) ** 2, 0) / (oosStrategyRets.length - 1)
      : 1;
  const overlapAdj = Math.sqrt(50 / 2.2);
  const rawSharpe = mVar > 1e-6 ? (mMean / Math.sqrt(mVar)) * overlapAdj : 0;
  const srVariancePenalty = 0.28 * Math.sqrt(Math.log(Math.max(2, ALPHA_FACTOR_KEYS.length)));
  const deflatedSharpe = Number(Math.max(-3, Math.min(4, rawSharpe - srVariancePenalty)).toFixed(2));
  const icDegradation = inSampleIC > 0.02 ? Math.max(0, (inSampleIC - oosIC) / inSampleIC) : 0.45;
  const negFoldFrac =
    foldSummaries.length > 0
      ? foldSummaries.filter((f) => f.oosIC < 0).length / foldSummaries.length
      : 0.4;
  const pboProxy = Number(
    Math.max(0.05, Math.min(0.95, 0.18 + icDegradation * 0.45 + negFoldFrac * 0.3)).toFixed(2)
  );

  const validationPassed =
    oosValid && oosIC >= 0.01 && pboProxy <= 0.65 && metaModel.brierScore <= 0.34;
  const modelTag = ensembleActive ? 'Ridge+GBDT集成·中性化' : 'Ridge·中性化';
  const validationSummary = validationPassed
    ? `Purged WF通过(${modelTag} λ=${bestLambda})：OOS RankIC ${oosIC} · DSR ${deflatedSharpe} · OOF AUC ${metaModel.aucProxy} · PSI ${psiDriftScore}${driftWarning ? '(漂移预警)' : ''}`
    : `样本外检验偏弱(${modelTag} λ=${bestLambda} · OOS IC ${oosIC} · PBO ${(pboProxy * 100).toFixed(0)}%)，维持基线保守权重`;

  const factorDecayTable = computeFactorDecayTable(records);

  return {
    market,
    trainedAt: new Date().toISOString(),
    sampleCount,
    dateCount: distinctDates.length,
    targetNeutralized: true,
    selectedLambda: bestLambda,
    foldSummaries,
    psiDriftScore,
    driftWarning,
    factorDecayTable,
    ridge: {
      weights: weightMap,
      intercept: ridgeFit.intercept,
      lambda: bestLambda,
      sampleCount,
      inSampleIC,
      oosIC: ridgeOosIC,
      icDecay: { horizon1d, horizon3d, horizon5d },
    },
    gbdt: {
      baseScore: gbdtFit.baseScore,
      learningRate: gbdtFit.learningRate,
      trees: gbdtFit.trees,
      oosIC: gbdtOosIC,
      ensembleOosIC,
      ensembleActive,
    },
    metaLabeler: metaModel,
    deflatedSharpe,
    pboProxy,
    validationPassed,
    validationSummary,
  };
}

export interface NonlinearInteractionFeatures {
  /** Low bias (oversold) x orderbook buy imbalance */
  lowBiasXObi: number;
  /** Low volatility squeeze x net capital flow */
  lowVolSqueezeXFlow: number;
  /** Trend momentum x non-crowded funding */
  trendXFunding: number;
  /** Mean reversion x liquidity depth */
  reversionXLiquidity: number;
}

/**
 * Extracts 4 domain-specific nonlinear interaction features from standardized factor snapshots.
 */
export function extractInteractionFeatures(
  features: Partial<Record<AlphaFactorKey, number>>
): NonlinearInteractionFeatures {
  const num = (k: AlphaFactorKey): number => {
    const v = features[k];
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const clamp = (v: number) => Number(Math.max(-4, Math.min(4, v)).toFixed(4));

  const lowBias = -num('bbZ');
  const obi = num('obiMicro');
  const lowVolSqueeze = -num('idioVol');
  const flow = num('pvCorr');
  const trend = num('resMom20d');
  const funding = num('carryBasis');
  const reversion = num('revIntraday');
  const liq = num('amihudLiq');

  return {
    lowBiasXObi: clamp(lowBias * obi),
    lowVolSqueezeXFlow: clamp(lowVolSqueeze * flow),
    trendXFunding: clamp(trend * funding),
    reversionXLiquidity: clamp(reversion * liq),
  };
}

/**
 * Converts per-date cross-sectional forward returns into [-1, +1] rank percentile targets
 * so extreme single-day outliers do not dominate gradient updates.
 */
export function computeCrossSectionalRankTargets(records: FeatureSnapshotRecord[]): number[] {
  const byDate = new Map<string, number[]>();
  records.forEach((rec, idx) => {
    const arr = byDate.get(rec.date) ?? [];
    arr.push(idx);
    byDate.set(rec.date, arr);
  });

  const targets = new Array<number>(records.length).fill(0);
  for (const idxs of byDate.values()) {
    if (idxs.length <= 1) continue;
    const sorted = idxs
      .slice()
      .sort((a, b) => (records[a].forwardReturn5d ?? 0) - (records[b].forwardReturn5d ?? 0));
    const denom = Math.max(1, sorted.length - 1);
    sorted.forEach((origIdx, rankPos) => {
      targets[origIdx] = Number(((2 * rankPos) / denom - 1).toFixed(4));
    });
  }
  return targets;
}

export interface PairwiseLtrResult {
  weights: number[];
  rankIc: number;
  topBottomSpreadBps: number;
}

/**
 * Lightweight Pairwise Learning-to-Rank (RankNet-style L2 logistic gradient) over cross-sectional pairs.
 * Optimizes Top-vs-Bottom ordering directly for institutional long-short alpha separation.
 */
export function trainPairwiseRankWeights(
  X: number[][],
  rankTargets: number[],
  forwardReturnsPct: number[],
  l2 = 1.5,
  epochs = 28
): PairwiseLtrResult {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  if (n < 6 || p === 0) {
    return { weights: new Array<number>(p).fill(0), rankIc: 0, topBottomSpreadBps: 0 };
  }

  const w = new Array<number>(p).fill(0);
  const lr = 0.08;
  // Build deterministic informative pairs where |target_i - target_j| >= 0.45
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < n && pairs.length < 400; i++) {
    for (let j = i + 1; j < n && pairs.length < 400; j++) {
      const diff = (rankTargets[i] ?? 0) - (rankTargets[j] ?? 0);
      if (diff >= 0.45) pairs.push([i, j]);
      else if (diff <= -0.45) pairs.push([j, i]);
    }
  }

  if (pairs.length > 0) {
    for (let ep = 0; ep < epochs; ep++) {
      const grad = new Array<number>(p).fill(0);
      for (const [hi, lo] of pairs) {
        let dot = 0;
        for (let k = 0; k < p; k++) {
          dot += w[k] * ((X[hi][k] ?? 0) - (X[lo][k] ?? 0));
        }
        const probHiWins = 1 / (1 + Math.exp(-Math.max(-18, Math.min(18, dot))));
        const err = probHiWins - 1; // negative gradient pushes hi > lo
        for (let k = 0; k < p; k++) {
          grad[k] += err * ((X[hi][k] ?? 0) - (X[lo][k] ?? 0));
        }
      }
      const invM = 1 / pairs.length;
      for (let k = 0; k < p; k++) {
        w[k] -= lr * (grad[k] * invM + l2 * invM * w[k]);
        w[k] = Math.max(-2.5, Math.min(2.5, w[k]));
      }
    }
  }

  const scores = X.map((row) => row.reduce((s, v, k) => s + v * w[k], 0));
  const rankIc = Number(spearmanRankCorr(scores, forwardReturnsPct).toFixed(3));

  const order = scores.map((s, idx) => ({ s, r: forwardReturnsPct[idx] ?? 0 })).sort((a, b) => b.s - a.s);
  const qSize = Math.max(1, Math.floor(order.length * 0.25));
  const topAvg = order.slice(0, qSize).reduce((s, x) => s + x.r, 0) / qSize;
  const botAvg = order.slice(-qSize).reduce((s, x) => s + x.r, 0) / qSize;
  const topBottomSpreadBps = Number(((topAvg - botAvg) * 100).toFixed(1));

  return {
    weights: w.map((v) => Number(v.toFixed(4))),
    rankIc,
    topBottomSpreadBps,
  };
}

/**
 * Standard normal complementary CDF approximation (Abramowitz & Stegun 7.1.26)
 * used for two-sided factor IC significance p-values.
 */
function normalTwoSidedPValue(absZ: number): number {
  const z = Math.abs(Number.isFinite(absZ) ? absZ : 0);
  if (z >= 8) return 1e-15;
  const x = z / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erfc =
    t *
    (0.254829592 +
      t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
    Math.exp(-x * x);
  return Math.max(1e-15, Math.min(1, erfc));
}

/**
 * Benjamini-Hochberg False Discovery Rate (FDR) multiple-testing adjustment.
 * Returns monotonic adjusted q-values aligned to the input p-values array.
 */
export function applyBenjaminiHochbergFdr(
  pValues: number[],
  alpha = 0.1
): Array<{ pValue: number; qValue: number; significant: boolean }> {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, idx) => ({
    idx,
    p: Math.max(1e-15, Math.min(1, Number.isFinite(p) ? p : 1)),
  }));
  indexed.sort((a, b) => a.p - b.p);

  const qSorted = new Array<number>(m).fill(1);
  let runningMin = 1;
  for (let i = m - 1; i >= 0; i--) {
    const rank = i + 1;
    const rawQ = (indexed[i].p * m) / rank;
    runningMin = Math.min(runningMin, Math.min(1, rawQ));
    qSorted[i] = runningMin;
  }

  const out = new Array<{ pValue: number; qValue: number; significant: boolean }>(m);
  for (let i = 0; i < m; i++) {
    const orig = indexed[i].idx;
    const q = Number(qSorted[i].toFixed(4));
    out[orig] = {
      pValue: Number(indexed[i].p.toFixed(4)),
      qValue: q,
      significant: q <= alpha,
    };
  }
  return out;
}

export function computeFactorDecayTable(
  records: FeatureSnapshotRecord[]
): SingleFactorDecayRow[] {
  if (records.length < 10) return [];
  const rows: SingleFactorDecayRow[] = [];
  const rawPValues: number[] = [];

  for (const key of ALPHA_FACTOR_KEYS) {
    const vals: number[] = [];
    const r1: number[] = [];
    const r3: number[] = [];
    const r5: number[] = [];

    for (const rec of records) {
      const fVal = rec.features?.[key];
      if (typeof fVal !== 'number' || !Number.isFinite(fVal)) continue;
      if (typeof rec.forwardReturn1d === 'number' && Number.isFinite(rec.forwardReturn1d)) {
        vals.push(fVal);
        r1.push(rec.forwardReturn1d);
      }
      if (typeof rec.forwardReturn3d === 'number' && Number.isFinite(rec.forwardReturn3d)) {
        r3.push(rec.forwardReturn3d);
      }
      if (typeof rec.forwardReturn5d === 'number' && Number.isFinite(rec.forwardReturn5d)) {
        r5.push(rec.forwardReturn5d);
      }
    }

    const ic1d = vals.length >= 6 && r1.length >= 6 ? Number(spearmanRankCorr(vals.slice(0, r1.length), r1).toFixed(3)) : 0;
    const ic3d = vals.length >= 6 && r3.length >= 6 ? Number(spearmanRankCorr(vals.slice(0, r3.length), r3).toFixed(3)) : 0;
    const ic5d = vals.length >= 6 && r5.length >= 6 ? Number(spearmanRankCorr(vals.slice(0, r5.length), r5).toFixed(3)) : 0;
    const ics = [ic1d, ic3d, ic5d];
    const meanIc = (ic1d + ic3d + ic5d) / 3;
    const variance = ics.reduce((s, v) => s + (v - meanIc) * (v - meanIc), 0) / 3;
    const icir = Number((meanIc / Math.max(0.05, Math.sqrt(variance))).toFixed(2));

    // Effective sample size t-statistic for BH-FDR multiple testing control
    const nEff = Math.max(4, Math.min(vals.length, Math.max(r1.length, r5.length)));
    const dominantIc = Math.abs(ic5d) >= Math.abs(ic1d) ? ic5d : ic1d;
    const tStat = Math.abs(dominantIc) * Math.sqrt(Math.max(1, nEff - 2) / Math.max(1e-6, 1 - dominantIc * dominantIc));
    rawPValues.push(normalTwoSidedPValue(tStat));

    let halfLifeDays: number | null = null;
    if (Math.abs(ic1d) >= 0.03 && Math.abs(ic5d) > 0.005 && Math.abs(ic5d) < Math.abs(ic1d)) {
      const decayRate = Math.log(Math.abs(ic1d) / Math.abs(ic5d)) / 4;
      if (decayRate > 1e-4) {
        halfLifeDays = Number(Math.min(30, Math.max(0.5, Math.LN2 / decayRate)).toFixed(1));
      }
    }

    const status: SingleFactorDecayRow['status'] =
      meanIc <= -0.04 || (ic1d < 0.01 && ic3d < 0.01 && ic5d < 0.01)
        ? 'RETIRED'
        : Math.abs(ic5d) < Math.abs(ic1d) * 0.45 && Math.abs(ic1d) >= 0.04
          ? 'DECAYING'
          : 'ACTIVE';

    rows.push({
      key,
      label: ALPHA_FACTOR_META[key]?.shortLabel ?? key,
      ic1d,
      ic3d,
      ic5d,
      icir,
      halfLifeDays,
      status,
    });
  }

  const fdrAdjusted = applyBenjaminiHochbergFdr(rawPValues, 0.1);
  for (let i = 0; i < rows.length; i++) {
    const adj = fdrAdjusted[i];
    rows[i].pValue = adj.pValue;
    rows[i].qValue = adj.qValue;
    rows[i].fdrSignificant = adj.significant && (rows[i].ic1d > 0 || rows[i].ic5d > 0);
    if (!rows[i].fdrSignificant && rows[i].ic1d <= 0 && rows[i].ic5d <= 0) {
      rows[i].status = 'RETIRED';
    }
  }

  return rows.sort((a, b) => Math.abs(b.ic5d) - Math.abs(a.ic5d));
}

export function trainAndPersistMarketModel(
  market: AllMarketTabId,
  records: FeatureSnapshotRecord[]
): QuantTrainedMarketModel {
  const model = trainQuantModelOnSnapshots(market, records);
  const store = readQuantModelStore();
  store.models[market] = model;
  store.updatedAt = new Date().toISOString();
  writeModelsAtomic(store);
  return model;
}
