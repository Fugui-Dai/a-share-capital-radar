/**
 * Institutional Quantitative Alpha, Cross-Sectional Z-Score, Rank ICIR Learning,
 * Pairwise Correlation Risk, and Pre-Trade Transaction Cost Analysis (TCA) Core.
 */

import {
  buildBarraStyleMatrix,
  orthogonalizeFactorMatrix,
  type BarraStyleExposure,
} from './barra-risk-model';
import type { MicrostructureFeatureSnapshot } from './microstructure-features';

export type AlphaFactorKey =
  | 'resMom5d'
  | 'resMom20d'
  | 'revIntraday'
  | 'volSkew'
  | 'pvCorr'
  | 'amihudLiq'
  | 'maDispersion'
  | 'bbZ'
  | 'atrBreakout'
  | 'flowContrarian'
  | 'valYield'
  | 'qualityRoe'
  | 'idioVol'
  | 'betaAdjMom'
  | 'obiMicro'
  | 'oiCrowding'
  | 'carryBasis'
  | 'eventSentiment';

export const ALPHA_FACTOR_META: Record<
  AlphaFactorKey,
  {
    label: string;
    shortLabel: string;
    category: 'Momentum' | 'MeanRev' | 'Volatility' | 'Flow' | 'Fundamental' | 'Microstructure' | 'Event';
  }
> = {
  resMom5d: { label: '5日残差动量', shortLabel: '残差5D', category: 'Momentum' },
  resMom20d: { label: '20日中期动量', shortLabel: '动量20D', category: 'Momentum' },
  revIntraday: { label: '日内过度偏离反转', shortLabel: '反转修正', category: 'MeanRev' },
  volSkew: { label: '上下行波动偏度', shortLabel: '波动偏度', category: 'Volatility' },
  pvCorr: { label: '量价协同相关性', shortLabel: '量价相关', category: 'Flow' },
  amihudLiq: { label: 'Amihud 流动性效率', shortLabel: '流动性', category: 'Flow' },
  maDispersion: { label: '多周期均线离散度', shortLabel: '均线结构', category: 'Momentum' },
  bbZ: { label: '布林带偏离度 Z', shortLabel: '布林Z', category: 'MeanRev' },
  atrBreakout: { label: '波动率归一化突破', shortLabel: 'ATR突破', category: 'Volatility' },
  flowContrarian: { label: '资金流 / 拥挤度逆向', shortLabel: '资金拥挤', category: 'Flow' },
  valYield: { label: '估值盈利收益率 (E/P·B/P)', shortLabel: '估值收益', category: 'Fundamental' },
  qualityRoe: { label: '净资产盈利质量 (ROE)', shortLabel: '盈利质量', category: 'Fundamental' },
  idioVol: { label: '低特质波动率异象', shortLabel: '低波异象', category: 'Volatility' },
  betaAdjMom: { label: 'Beta剥离纯Alpha动量', shortLabel: '纯α动量', category: 'Momentum' },
  obiMicro: { label: 'L2盘口买卖失衡 OBI', shortLabel: '盘口OBI', category: 'Microstructure' },
  oiCrowding: { label: '持仓量(OI)拥挤背离', shortLabel: 'OI背离', category: 'Microstructure' },
  carryBasis: { label: '资金费率/基差 Carry', shortLabel: '费率基差', category: 'Microstructure' },
  eventSentiment: { label: '半衰期事件情绪分', shortLabel: '事件情绪', category: 'Event' },
};

export const ALPHA_FACTOR_KEYS: AlphaFactorKey[] = Object.keys(
  ALPHA_FACTOR_META
) as AlphaFactorKey[];

export type RawFactorVector = Record<AlphaFactorKey, number>;

export interface AlphaFactorDetail {
  key: AlphaFactorKey;
  label: string;
  rawValue: number;
  zScore: number;
  icirWeight: number;
  contribution: number;
}

export interface InstitutionalAlphaReport {
  compositeZ: number;
  directionBias: 'LONG' | 'SHORT' | 'FLAT';
  expectedAlphaBps: number;
  estimatedCostBps: number;
  netAlphaBps: number;
  passesTCA: boolean;
  riskParityScale: number;
  maxHoldingCorr: number;
  correlatedWith: string | null;
  sectorNeutralized?: boolean;
  barraNeutralized?: boolean;
  collinearityBefore?: number;
  collinearityAfter?: number;
  barraStyle?: BarraStyleExposure;
  gateReason: string | null;
  factors: AlphaFactorDetail[];
}

export interface SimpleOhlcvBar {
  close: number;
  high?: number;
  low?: number;
  volume?: number;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function stdDev(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const v = arr.reduce((s, x) => s + (x - m) * (x - m), 0) / (arr.length - 1);
  return Math.sqrt(Math.max(0, v));
}

export function pearsonCorr(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 5) return 0;
  const ax = xs.slice(-n);
  const ay = ys.slice(-n);
  const mx = mean(ax);
  const my = mean(ay);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const vx = ax[i] - mx;
    const vy = ay[i] - my;
    num += vx * vy;
    dx += vx * vx;
    dy += vy * vy;
  }
  const denom = Math.sqrt(dx * dy);
  if (denom < 1e-12) return 0;
  return Math.max(-1, Math.min(1, num / denom));
}

/**
 * Tie-aware Spearman rank correlation using average fractional ranks for ties.
 * Constant vectors (zero rank variance) cleanly return 0 rather than spurious correlation.
 */
export function spearmanRankCorr(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 5) return 0;
  const toAvgRanks = (arr: number[]): number[] => {
    const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const ranks = new Array<number>(arr.length).fill(0);
    let i = 0;
    while (i < indexed.length) {
      let j = i;
      while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) {
        j++;
      }
      const avgRank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) {
        ranks[indexed[k].i] = avgRank;
      }
      i = j + 1;
    }
    return ranks;
  };
  return pearsonCorr(toAvgRanks(xs.slice(0, n)), toAvgRanks(ys.slice(0, n)));
}

/**
 * MAD-winsorizes and standardizes a cross-sectional vector to Z-scores in [-3, +3].
 */
export function winsorizeAndZScore(values: number[]): number[] {
  if (values.length === 0) return [];
  if (values.length === 1) return [0];
  const med = median(values);
  const devs = values.map((v) => Math.abs(v - med));
  const mad = Math.max(1e-6, 1.4826 * median(devs));
  const upper = med + 3.2 * mad;
  const lower = med - 3.2 * mad;
  const clipped = values.map((v) => Math.max(lower, Math.min(upper, v)));
  const m = mean(clipped);
  const sd = stdDev(clipped);
  if (sd < 1e-9) return clipped.map(() => 0);
  return clipped.map((v) => Number(Math.max(-3, Math.min(3, (v - m) / sd)).toFixed(3)));
}

const GENERIC_SECTORS = new Set(['', '全市场活跃', '主力净买榜', '未知', '宽基ETF', 'ETF']);

/**
 * Industry-neutralized Z-Score: when a sector has >= 3 peers, MAD-winsorizes & standardizes
 * within that sector; sparse/unclassified instruments fall back to cross-market Z-Score.
 */
export function industryNeutralZScore(
  values: number[],
  sectors?: (string | undefined)[]
): { zScores: number[]; neutralizedFlags: boolean[] } {
  const universeZ = winsorizeAndZScore(values);
  if (!sectors || sectors.length !== values.length) {
    return { zScores: universeZ, neutralizedFlags: values.map(() => false) };
  }

  const buckets = new Map<string, number[]>();
  for (let i = 0; i < sectors.length; i++) {
    const sec = String(sectors[i] ?? '').trim();
    if (!sec || GENERIC_SECTORS.has(sec)) continue;
    const list = buckets.get(sec) ?? [];
    list.push(i);
    buckets.set(sec, list);
  }

  const out = [...universeZ];
  const flags = values.map(() => false);
  for (const indices of buckets.values()) {
    if (indices.length < 3) continue;
    const subVals = indices.map((idx) => values[idx]);
    const subZ = winsorizeAndZScore(subVals);
    for (let k = 0; k < indices.length; k++) {
      out[indices[k]] = subZ[k];
      flags[indices[k]] = true;
    }
  }
  return { zScores: out, neutralizedFlags: flags };
}

/**
 * Computes A-share board-specific daily price-limit percentage.
 */
export function getASharePriceLimitPct(
  tsCode: string,
  name = '',
  assetType: 'stock' | 'etf' = 'stock'
): number {
  const code = tsCode.split('.')[0] ?? '';
  if (assetType === 'etf') {
    if (code.startsWith('588') || code.startsWith('159915') || code.startsWith('159949')) {
      return 20;
    }
    return 10;
  }
  if (/ST/i.test(name)) return 5;
  if (code.startsWith('300') || code.startsWith('301') || code.startsWith('688') || code.startsWith('689')) {
    return 20;
  }
  if (code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) {
    return 30;
  }
  return 10;
}

/**
 * Enforces realistic A-share limit-up (cannot BUY) and limit-down (cannot SELL) execution guards.
 */
export function isASharePriceLimitBlocked(params: {
  side: 'BUY' | 'SELL';
  tsCode: string;
  name?: string;
  changePct: number;
  assetType?: 'stock' | 'etf';
}): { blocked: boolean; limitPct: number; reason: string | null } {
  const limitPct = getASharePriceLimitPct(params.tsCode, params.name ?? '', params.assetType ?? 'stock');
  const threshold = limitPct - 0.15;
  if (params.side === 'BUY' && params.changePct >= threshold) {
    return {
      blocked: true,
      limitPct,
      reason: `触及 +${limitPct}% 涨停封板 (${params.changePct.toFixed(2)}%)，实盘无法买入`,
    };
  }
  if (params.side === 'SELL' && params.changePct <= -threshold) {
    return {
      blocked: true,
      limitPct,
      reason: `触及 -${limitPct}% 跌停封板 (${params.changePct.toFixed(2)}%)，实盘无法卖出`,
    };
  }
  return { blocked: false, limitPct, reason: null };
}

/**
 * Enforces portfolio single-sector concentration limit (default <= 35% of total equity).
 */
export function checkSectorExposureCap(params: {
  candidateSector?: string;
  candidateBudget: number;
  existingPositions: { sector?: string; marketValue: number }[];
  totalEquity: number;
  maxSectorWeightPct?: number;
}): { blocked: boolean; currentWeightPct: number; projectedWeightPct: number; sector: string } {
  const sector = String(params.candidateSector ?? '').trim();
  const cap = params.maxSectorWeightPct ?? 35;
  if (!sector || GENERIC_SECTORS.has(sector) || params.totalEquity <= 0) {
    return { blocked: false, currentWeightPct: 0, projectedWeightPct: 0, sector };
  }
  const existingSecVal = params.existingPositions
    .filter((p) => String(p.sector ?? '').trim() === sector)
    .reduce((sum, p) => sum + Math.max(0, p.marketValue), 0);
  const currentWeightPct = Number(((existingSecVal / params.totalEquity) * 100).toFixed(1));
  const projectedWeightPct = Number(
    (((existingSecVal + Math.max(0, params.candidateBudget)) / params.totalEquity) * 100).toFixed(1)
  );
  return {
    blocked: projectedWeightPct > cap,
    currentWeightPct,
    projectedWeightPct,
    sector,
  };
}

/**
 * Extracts 18 institutional alpha factors across Momentum, MeanRev, Volatility, Flow,
 * Fundamental, Exchange Microstructure (OBI / OI / Carry), and Time-Decayed Event Sentiment.
 */
export function computeRawFactorVector(params: {
  closes: number[];
  volumes?: number[];
  changePct: number;
  atr14Pct?: number | null;
  flowSignal?: number; // e.g., mainNetRatioPct or -fundingRatePct * 100
  peTtm?: number | null;
  pb?: number | null;
  roePct?: number | null;
  orderbookImbalance?: number | null;
  oiDeltaPct?: number | null;
  fundingRatePct?: number | null;
  basisPct?: number | null;
  newsSentimentScore?: number | null;
  benchmarkCloses?: number[];
}): RawFactorVector {
  const closes = params.closes.filter((c) => Number.isFinite(c) && c > 0);
  const n = closes.length;
  const last = n > 0 ? closes[n - 1] : 1;

  const ret = (days: number): number => {
    if (n <= days) return 0;
    const prev = closes[n - 1 - days];
    return prev > 0 ? ((last - prev) / prev) * 100 : 0;
  };

  const sma = (p: number): number => {
    if (n === 0) return last;
    const sl = closes.slice(-Math.min(p, n));
    return mean(sl);
  };

  const resMom5d = ret(5);
  const resMom20d = ret(20);
  // Short-term intraday reversion: penalizes >3.5% intraday spike, rewards controlled dip in trend
  const revIntraday =
    Math.abs(params.changePct) > 3.5
      ? -Math.sign(params.changePct) * (Math.abs(params.changePct) - 2.0)
      : -params.changePct * 0.35;

  // Daily log returns for volatility skewness, PV correlation & liquidity
  const logRets: number[] = [];
  for (let i = Math.max(1, n - 20); i < n; i++) {
    if (closes[i - 1] > 0) {
      logRets.push(Math.log(closes[i] / closes[i - 1]) * 100);
    }
  }
  const upRets = logRets.filter((r) => r > 0);
  const dnRets = logRets.filter((r) => r < 0).map((r) => Math.abs(r));
  const upVol = upRets.length > 1 ? mean(upRets) : 0;
  const dnVol = dnRets.length > 1 ? mean(dnRets) : 0;
  const volSkew =
    upVol + dnVol > 0 ? ((upVol - dnVol) / (upVol + dnVol)) * 10 : 0;

  const vols = (params.volumes ?? []).slice(-logRets.length);
  const pvCorr =
    vols.length >= 6 && vols.some((v) => v > 0)
      ? pearsonCorr(closes.slice(-vols.length), vols) * 2
      : pearsonCorr(
          closes.slice(-Math.min(14, n)),
          closes.slice(-Math.min(14, n)).map((_, idx) => idx + 1)
        );

  const avgVol = vols.length > 0 ? Math.max(1, mean(vols)) : 1;
  const avgAbsRet = logRets.length > 0 ? mean(logRets.map((r) => Math.abs(r))) : 1;
  const amihudLiq =
    vols.length > 0 && vols.some((v) => v > 0)
      ? Math.log10(1 + avgVol / Math.max(0.1, avgAbsRet * 100))
      : 1 / (1 + Math.max(0.2, avgAbsRet));

  const ma5 = sma(5);
  const ma20 = sma(20);
  const ma60 = sma(60);
  const maDispersion =
    ((last / Math.max(1e-6, ma5) - 1) +
      (ma5 / Math.max(1e-6, ma20) - 1) +
      (ma20 / Math.max(1e-6, ma60) - 1)) *
    100;

  const sl20 = closes.slice(-Math.min(20, n));
  const sd20 = Math.max(last * 0.005, stdDev(sl20));
  const bbZ = (last - ma20) / sd20;

  const atr = Math.max(0.8, params.atr14Pct ?? Math.max(1.0, avgAbsRet * 1.4));
  const atrBreakout = resMom5d / atr;
  const flowContrarian = params.flowSignal ?? 0;

  // Fundamental Value Yield (Earnings Yield + Book-to-Price proxy) & Quality (ROE%)
  const pe = typeof params.peTtm === 'number' && Number.isFinite(params.peTtm) ? params.peTtm : null;
  const pb = typeof params.pb === 'number' && Number.isFinite(params.pb) ? params.pb : null;
  const epScore =
    pe !== null ? (pe > 0 && pe < 250 ? Math.min(18, 100 / pe) : pe < 0 ? -4 : 0) : 0;
  const bpScore =
    pb !== null ? (pb > 0 && pb < 40 ? Math.min(10, 10 / pb) : pb < 0 ? -3 : 0) : 0;
  const valYield = pe !== null || pb !== null ? epScore * 0.65 + bpScore * 0.35 : 0;
  const qualityRoe =
    typeof params.roePct === 'number' && Number.isFinite(params.roePct)
      ? Math.max(-25, Math.min(45, params.roePct))
      : 0;

  // Low Idiosyncratic Volatility anomaly + Market-Beta Adjusted Momentum
  const benchCloses = (params.benchmarkCloses ?? []).filter((c) => Number.isFinite(c) && c > 0);
  let beta = 1.0;
  let benchRet10 = 0;
  if (benchCloses.length >= 12 && n >= 12) {
    const mLen = Math.min(20, n, benchCloses.length);
    const aSlice = closes.slice(-mLen);
    const bSlice = benchCloses.slice(-mLen);
    const aR: number[] = [];
    const bR: number[] = [];
    for (let i = 1; i < mLen; i++) {
      aR.push((aSlice[i] - aSlice[i - 1]) / aSlice[i - 1]);
      bR.push((bSlice[i] - bSlice[i - 1]) / bSlice[i - 1]);
    }
    const mb = mean(bR);
    const varB = bR.reduce((s, r) => s + (r - mb) * (r - mb), 0);
    if (varB > 1e-10) {
      const ma = mean(aR);
      const covAB = aR.reduce((s, r, idx) => s + (r - ma) * (bR[idx] - mb), 0);
      beta = Math.max(0.1, Math.min(2.8, covAB / varB));
    }
    const baseB = bSlice[Math.max(0, bSlice.length - 10)];
    if (baseB > 0) benchRet10 = ((bSlice[bSlice.length - 1] - baseB) / baseB) * 100;
  }
  const ret10 = ret(10);
  const betaAdjMom = benchCloses.length >= 12 ? ret10 - beta * benchRet10 : ret10 * 0.7;
  const retSd20 = stdDev(logRets);
  const idioVol = -retSd20; // Lower idiosyncratic volatility earns higher cross-sectional preference

  // Microstructure & Derivatives Positioning Factors
  const obiMicro =
    typeof params.orderbookImbalance === 'number' && Number.isFinite(params.orderbookImbalance)
      ? Math.max(-1, Math.min(1, params.orderbookImbalance)) * 10
      : 0;
  const oiDelta = typeof params.oiDeltaPct === 'number' && Number.isFinite(params.oiDeltaPct)
    ? params.oiDeltaPct
    : 0;
  // Positive OI expansion with controlled positive drift = institutional build; extreme +OI + crowded funding = exhaustion
  const oiCrowding =
    oiDelta !== 0
      ? Math.max(-10, Math.min(10, oiDelta * Math.sign(params.changePct || 1) * 0.45 - Math.max(0, Math.abs(oiDelta) - 18) * 0.4))
      : 0;
  const frCarry =
    typeof params.fundingRatePct === 'number' && Number.isFinite(params.fundingRatePct)
      ? -params.fundingRatePct * 120 // negative or low funding gives long carry edge; crowded positive favors short carry
      : 0;
  const basisEdge =
    typeof params.basisPct === 'number' && Number.isFinite(params.basisPct)
      ? -params.basisPct * 4
      : 0;
  const carryBasis = Math.max(-12, Math.min(12, frCarry + basisEdge));
  const eventSentiment =
    typeof params.newsSentimentScore === 'number' && Number.isFinite(params.newsSentimentScore)
      ? Math.max(-10, Math.min(10, params.newsSentimentScore))
      : 0;

  return {
    resMom5d,
    resMom20d,
    revIntraday,
    volSkew,
    pvCorr,
    amihudLiq,
    maDispersion,
    bbZ,
    atrBreakout,
    flowContrarian,
    valYield,
    qualityRoe,
    idioVol,
    betaAdjMom,
    obiMicro,
    oiCrowding,
    carryBasis,
    eventSentiment,
  };
}

/**
 * Residualizes collinear factor columns via cross-sectional OLS projection so trend/momentum
 * features do not double-count common market movement.
 */
export function orthogonalizeVectorAgainst(target: number[], basis: number[]): number[] {
  const n = Math.min(target.length, basis.length);
  if (n < 4) return target;
  const mt = mean(target);
  const mb = mean(basis);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const db = basis[i] - mb;
    num += (target[i] - mt) * db;
    den += db * db;
  }
  if (den < 1e-8) return target;
  const slope = num / den;
  const out = target.map((v, i) => Number((v - slope * (basis[i] - mb)).toFixed(3)));
  return winsorizeAndZScore(out);
}

/**
 * Computes rolling Cross-Sectional Rank IC & ICIR weights across a universe of instruments
 * with historical bars (>= 25 bars each). Factors with positive predictive ICIR get higher weight.
 */
export function computeCrossSectionalICIR(
  universe: { closes: number[]; volumes?: number[]; changePct?: number }[]
): Record<AlphaFactorKey, { ic: number; icir: number; weight: number }> {
  const defaultOut = Object.fromEntries(
    ALPHA_FACTOR_KEYS.map((k) => [k, { ic: 0.05, icir: 0.5, weight: 1 }])
  ) as Record<AlphaFactorKey, { ic: number; icir: number; weight: number }>;

  const valid = universe.filter((u) => u.closes.length >= 26);
  if (valid.length < 6) return defaultOut;

  // Evaluate 3 rolling 5-bar forward horizons: t-15 -> t-10, t-10 -> t-5, t-5 -> t
  const offsets = [15, 10, 5];
  const icSamples: Record<AlphaFactorKey, number[]> = Object.fromEntries(
    ALPHA_FACTOR_KEYS.map((k) => [k, []])
  ) as unknown as Record<AlphaFactorKey, number[]>;

  for (const off of offsets) {
    const fwdRets: number[] = [];
    const vecs: RawFactorVector[] = [];
    for (const item of valid) {
      const cutIdx = item.closes.length - off;
      if (cutIdx < 16) continue;
      const past = item.closes.slice(0, cutIdx);
      const future = item.closes[cutIdx + 4] ?? item.closes[item.closes.length - 1];
      const base = past[past.length - 1];
      if (base <= 0 || future <= 0) continue;
      fwdRets.push((future - base) / base);
      vecs.push(
        computeRawFactorVector({
          closes: past,
          volumes: item.volumes ? item.volumes.slice(0, cutIdx) : undefined,
          changePct: past.length >= 2 ? ((past[past.length - 1] - past[past.length - 2]) / past[past.length - 2]) * 100 : 0,
        })
      );
    }
    if (fwdRets.length < 5) continue;
    for (const k of ALPHA_FACTOR_KEYS) {
      const ic = spearmanRankCorr(
        vecs.map((v) => v[k]),
        fwdRets
      );
      icSamples[k].push(ic);
    }
  }

  const out = { ...defaultOut };
  let weightSum = 0;
  for (const k of ALPHA_FACTOR_KEYS) {
    const arr = icSamples[k];
    if (arr.length === 0) continue;
    const mIc = mean(arr);
    const sdIc = Math.max(0.08, stdDev(arr));
    const icir = mIc / sdIc;
    // Adaptive bounded weight: positive ICIR gets boosted up to 2.0x, negative dampened to 0.25x
    const w = Math.max(0.25, Math.min(2.0, 1 + icir * 0.45));
    out[k] = {
      ic: Number(mIc.toFixed(3)),
      icir: Number(icir.toFixed(2)),
      weight: w,
    };
    weightSum += w;
  }

  if (weightSum > 0) {
    const scale = ALPHA_FACTOR_KEYS.length / weightSum;
    for (const k of ALPHA_FACTOR_KEYS) {
      out[k] = {
        ...out[k],
        weight: Number((out[k].weight * scale).toFixed(2)),
      };
    }
  }
  return out;
}

/**
 * Computes pairwise daily log-return correlation between two price series.
 */
export function computeReturnCorrelation(closesA: number[], closesB: number[]): number {
  const toRets = (c: number[]) => {
    const r: number[] = [];
    const slice = c.slice(-26);
    for (let i = 1; i < slice.length; i++) {
      if (slice[i - 1] > 0 && slice[i] > 0) {
        r.push(Math.log(slice[i] / slice[i - 1]));
      }
    }
    return r;
  };
  return Number(pearsonCorr(toRets(closesA), toRets(closesB)).toFixed(3));
}

export function checkPortfolioCorrelationRisk(
  candidateCloses: number[],
  heldAssets: { symbol: string; closes: number[] }[],
  maxAllowedCorr = 0.72
): {
  maxCorr: number;
  correlatedSymbol: string | null;
  blocked: boolean;
  riskPenalty: number;
} {
  if (candidateCloses.length < 10 || heldAssets.length === 0) {
    return { maxCorr: 0, correlatedSymbol: null, blocked: false, riskPenalty: 0 };
  }
  let maxCorr = -1;
  let correlatedSymbol: string | null = null;
  for (const h of heldAssets) {
    if (h.closes.length < 10) continue;
    // Only high positive correlation duplicates same-direction Beta; negative correlation acts as a natural hedge
    const c = computeReturnCorrelation(candidateCloses, h.closes);
    if (c > maxCorr) {
      maxCorr = c;
      correlatedSymbol = h.symbol;
    }
  }
  if (maxCorr < 0) return { maxCorr: 0, correlatedSymbol: null, blocked: false, riskPenalty: 0 };
  const blocked = maxCorr > maxAllowedCorr;
  const riskPenalty = maxCorr > 0.55 ? Number(((maxCorr - 0.55) * 18).toFixed(1)) : 0;
  return {
    maxCorr: Number(maxCorr.toFixed(2)),
    correlatedSymbol,
    blocked,
    riskPenalty,
  };
}

export interface CorrelationMatrixResult {
  symbols: string[];
  names: string[];
  matrix: number[][];
  avgPairwiseCorr: number;
  diversificationRatio: number;
}

export function buildCorrelationMatrix(
  items: { symbol: string; name: string; closes: number[] }[]
): CorrelationMatrixResult {
  const n = items.length;
  const matrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  let sumPair = 0;
  let pairCount = 0;
  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      const c = computeReturnCorrelation(items[i].closes, items[j].closes);
      matrix[i][j] = c;
      matrix[j][i] = c;
      sumPair += Math.abs(c);
      pairCount += 1;
    }
  }
  const avgPairwiseCorr = pairCount > 0 ? Number((sumPair / pairCount).toFixed(2)) : 0;
  // Diversification ratio ~ sqrt(N / (1 + (N-1)*rho))
  const denom = 1 + Math.max(0, n - 1) * avgPairwiseCorr;
  const diversificationRatio =
    n > 0 && denom > 0 ? Number(Math.sqrt(n / denom).toFixed(2)) : 1;
  return {
    symbols: items.map((x) => x.symbol),
    names: items.map((x) => x.name),
    matrix,
    avgPairwiseCorr,
    diversificationRatio,
  };
}

/**
 * Cross-sectionally scores an entire asset universe, computing Z-Scores, ICIR synthesis,
 * and Pre-Trade Transaction Cost Analysis (TCA).
 */
export function evaluateCrossSectionalAlpha(params: {
  items: {
    symbol: string;
    closes: number[];
    volumes?: number[];
    changePct: number;
    atr14Pct?: number | null;
    flowSignal?: number;
    peTtm?: number | null;
    pb?: number | null;
    roePct?: number | null;
    orderbookImbalance?: number | null;
    spreadBps?: number | null;
    microstructure?: MicrostructureFeatureSnapshot | null;
    beta?: number | null;
    oiDeltaPct?: number | null;
    fundingRatePct?: number | null;
    basisPct?: number | null;
    newsSentimentScore?: number | null;
    benchmarkCloses?: number[];
    advUsd?: number | null;
    orderNotionalUsd?: number;
    sector?: string;
    feeBps?: number;
    carryBps?: number;
  }[];
  learnedWeights?: Partial<Record<AlphaFactorKey, number>>;
  targetVolPct?: number;
  enableBarraNeutralization?: boolean;
  enableOrthogonalization?: boolean;
}): Map<string, InstitutionalAlphaReport> {
  const {
    items,
    learnedWeights,
    targetVolPct = 18,
    enableBarraNeutralization = true,
    enableOrthogonalization = true,
  } = params;
  const resultMap = new Map<string, InstitutionalAlphaReport>();
  if (items.length === 0) return resultMap;

  const icirMap = computeCrossSectionalICIR(items);
  const rawVecs = items.map((it) => {
    const micro = it.microstructure?.available ? it.microstructure : null;
    const effObi = micro?.microAlphaSignal ?? micro?.obi5 ?? it.orderbookImbalance;
    const effFlow =
      micro?.cvdRatio !== null && micro?.cvdRatio !== undefined
        ? (it.flowSignal ?? 0) + micro.cvdRatio * 2.0
        : it.flowSignal;
    return computeRawFactorVector({
      closes: it.closes,
      volumes: it.volumes,
      changePct: it.changePct,
      atr14Pct: it.atr14Pct,
      flowSignal: effFlow,
      peTtm: it.peTtm,
      pb: it.pb,
      roePct: it.roePct,
      orderbookImbalance: effObi,
      oiDeltaPct: it.oiDeltaPct,
      fundingRatePct: it.fundingRatePct,
      basisPct: it.basisPct,
      newsSentimentScore: it.newsSentimentScore,
      benchmarkCloses: it.benchmarkCloses,
    });
  });

  // Subtract cross-sectional median momentum so resMom5d / resMom20d are true residual alpha
  const med5d = median(rawVecs.map((v) => v.resMom5d));
  const med20d = median(rawVecs.map((v) => v.resMom20d));
  for (const v of rawVecs) {
    v.resMom5d -= med5d;
    v.resMom20d -= med20d;
  }

  // Industry-neutralized Z-score across the universe (falls back to market-wide MAD Z-score when sector < 3 peers)
  const sectors = items.map((it) => it.sector);
  const zByFactor = {} as Record<AlphaFactorKey, number[]>;
  let neutralizedFlags = items.map(() => false);
  for (const k of ALPHA_FACTOR_KEYS) {
    const res = industryNeutralZScore(
      rawVecs.map((v) => v[k]),
      sectors
    );
    zByFactor[k] = res.zScores;
    if (k === 'resMom5d') neutralizedFlags = res.neutralizedFlags;
  }

  // Simplified Barra 4-style neutralization + Modified Gram-Schmidt orthogonalization across universe
  const barraCtx = buildBarraStyleMatrix(
    items.map((it) => ({
      symbol: it.symbol,
      sector: it.sector,
      beta: it.beta ?? 1.0,
      logSize: it.advUsd && it.advUsd > 0 ? Math.log(it.advUsd) : 0,
      volPct: it.atr14Pct ?? 2.2,
    }))
  );

  let barraNeutralized = false;
  let collinearityBefore = 0;
  let collinearityAfter = 0;

  if (enableOrthogonalization && items.length >= 6) {
    // Prioritize factors by absolute live ICIR so the highest-signal factors keep full variance
    const priorityOrder = [...ALPHA_FACTOR_KEYS].sort(
      (a, b) => Math.abs(icirMap[b]?.icir ?? 0) - Math.abs(icirMap[a]?.icir ?? 0)
    );
    const ortho = orthogonalizeFactorMatrix({
      factors: zByFactor,
      priorityOrder,
      barraDesignMatrix: enableBarraNeutralization && items.length >= 8 ? barraCtx.designMatrix : undefined,
    });
    for (const k of ALPHA_FACTOR_KEYS) {
      if (ortho.matrix[k]) zByFactor[k] = ortho.matrix[k];
    }
    barraNeutralized = ortho.barraNeutralized;
    collinearityBefore = ortho.avgPairwiseCorrBefore;
    collinearityAfter = ortho.avgPairwiseCorrAfter;
  }

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const details: AlphaFactorDetail[] = [];
    let weightedSum = 0;
    let weightTot = 0;

    for (const k of ALPHA_FACTOR_KEYS) {
      const z = zByFactor[k][i] ?? 0;
      const baseW = icirMap[k]?.weight ?? 1;
      const mlMult =
        learnedWeights && typeof learnedWeights[k] === 'number' && Number.isFinite(learnedWeights[k])
          ? Math.max(-2.5, Math.min(2.5, learnedWeights[k]!))
          : 1;
      const effW = learnedWeights ? mlMult : baseW;
      const contrib = Number((z * effW).toFixed(3));
      weightedSum += contrib;
      weightTot += Math.abs(effW);
      details.push({
        key: k,
        label: ALPHA_FACTOR_META[k].shortLabel,
        rawValue: Number(rawVecs[i][k].toFixed(2)),
        zScore: z,
        icirWeight: Number(effW.toFixed(2)),
        contribution: contrib,
      });
    }

    const compositeZ = Number((weightTot > 0 ? weightedSum / weightTot : 0).toFixed(3));
    const atr = Math.max(0.9, it.atr14Pct ?? 2.2);
    // Expected 5D alpha in bps scaled by asset volatility and composite Z-score
    const expectedAlphaBps = Math.round(Math.abs(compositeZ) * atr * 52);
    const feeBps = it.feeBps ?? 10; // round-trip commission ~10 bps
    const liveSpreadBps =
      it.microstructure?.available && typeof it.microstructure.spreadBps === 'number'
        ? it.microstructure.spreadBps
        : it.spreadBps;
    const halfSpreadBps =
      typeof liveSpreadBps === 'number' && Number.isFinite(liveSpreadBps) && liveSpreadBps > 0
        ? Math.min(35, liveSpreadBps * 0.5)
        : 2.5;
    const advUsd = Math.max(250_000, it.advUsd ?? 25_000_000);
    const orderUsd = Math.max(10_000, it.orderNotionalUsd ?? 40_000);
    const impactBps = Math.min(35, atr * Math.sqrt(orderUsd / advUsd) * 85);
    const slippageBps = Number((halfSpreadBps + impactBps).toFixed(1));
    const carryBps = it.carryBps ?? 3;
    const estimatedCostBps = Math.round(feeBps + slippageBps + carryBps);
    const netAlphaBps = expectedAlphaBps - estimatedCostBps;
    const passesTCA = netAlphaBps > 8;

    const annualizedVol = atr * Math.sqrt(252);
    const riskParityScale = Number(
      Math.max(0.45, Math.min(1.45, targetVolPct / Math.max(8, annualizedVol))).toFixed(2)
    );

    const directionBias: 'LONG' | 'SHORT' | 'FLAT' =
      compositeZ >= 0.35 && passesTCA
        ? 'LONG'
        : compositeZ <= -0.35 && passesTCA
          ? 'SHORT'
          : 'FLAT';

    resultMap.set(it.symbol, {
      compositeZ,
      directionBias,
      expectedAlphaBps,
      estimatedCostBps,
      netAlphaBps,
      passesTCA,
      riskParityScale,
      maxHoldingCorr: 0,
      correlatedWith: null,
      sectorNeutralized: neutralizedFlags[i] ?? false,
      barraNeutralized,
      collinearityBefore,
      collinearityAfter,
      barraStyle: barraCtx.exposures[i],
      gateReason: !passesTCA
        ? `净预期Alpha(${netAlphaBps}bps)不足以覆盖交易成本(${estimatedCostBps}bps)`
        : null,
      factors: details.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
    });
  }

  return resultMap;
}

/* ============================================================================
 * Institutional ATR-Adaptive Risk, Leverage Cap & Trailing Profit Engine
 * ============================================================================ */

export interface AdaptiveExitLevels {
  /** Volatility-normalized spot stop-loss % (e.g. 3.6 means -3.6% underlying move) */
  stopLossSpotPct: number;
  /** Margin-level hard stop % (e.g. -12.0 means -12% on margin) */
  marginHardStopPct: number;
  /** Spot gain % required to arm 1.5R breakeven ratchet */
  breakevenArmSpotPct: number;
  /** Spot retracement % from peak/trough for ATR trailing profit lock */
  trailingCallbackSpotPct: number;
  /** Suggested stop-loss price */
  stopLossPrice: number;
  /** Suggested initial take-profit price (2.2R baseline) */
  takeProfitPrice: number;
}

/**
 * Institutional leverage ceiling by asset class & live ATR volatility:
 * - Equities (US/JP/KR/TW): <= 3.0x
 * - Futures (FUT): <= 4.0x
 * - Crypto (CRYPTO): <= 5.0x (dynamic hot tokens <= 3.0x)
 * - High-volatility regime (ATR >= 6%): automatically compressed to <= 2.0x
 */
export function resolveInstitutionalLeverageCap(params: {
  market: 'HK' | 'US' | 'JP' | 'KR' | 'TW' | 'FUT' | 'CRYPTO';
  atr14Pct?: number | null;
  convictionScore?: number;
  isDynamicHot?: boolean;
  marketMaxLeverage?: number;
}): number {
  const { market, atr14Pct, convictionScore = 70, isDynamicHot = false, marketMaxLeverage = 5 } = params;
  const vol = Math.max(0.6, atr14Pct ?? 2.4);
  const isHighConviction = convictionScore >= 84;

  let cap =
    market === 'CRYPTO'
      ? isDynamicHot
        ? 3.0
        : isHighConviction
          ? 5.0
          : 3.5
      : market === 'FUT'
        ? isHighConviction
          ? 4.0
          : 3.0
        : isHighConviction
          ? 3.0
          : 2.0;

  cap = Math.min(cap, Math.max(1, marketMaxLeverage));

  if (vol >= 8.0) {
    cap = Math.min(cap, 1.5);
  } else if (vol >= 5.5) {
    cap = Math.min(cap, 2.0);
  } else if (vol >= 4.0 && market !== 'CRYPTO') {
    cap = Math.min(cap, 2.5);
  }

  return Number(Math.max(1, cap).toFixed(1));
}

/**
 * Computes volatility-normalized (1.8x~2.5x ATR) stop-loss, 1.5R breakeven arm,
 * and ATR trailing callback distances to eliminate tight-stop whipsaws and early sell-offs.
 */
export function computeAdaptiveExitLevels(params: {
  entryPrice: number;
  side: 'LONG' | 'SHORT';
  atr14Pct?: number | null;
  leverage?: number;
  stopAtrMult?: number;
  trailAtrMult?: number;
  breakevenR?: number;
}): AdaptiveExitLevels {
  const {
    entryPrice,
    side,
    atr14Pct,
    leverage = 1,
    stopAtrMult = 2.0,
    trailAtrMult = 1.5,
    breakevenR = 1.5,
  } = params;

  const vol = Math.max(0.9, Math.min(12, atr14Pct ?? 2.3));
  const lev = Math.max(1, leverage);

  // 1.8x~2.5x ATR stop, capped safely below high-leverage liquidation boundary
  const liqSafeCapPct = lev > 8 ? Number((62 / lev).toFixed(2)) : 11.0;
  const minStopPct = Math.min(2.2, Number((liqSafeCapPct * 0.55).toFixed(2)));
  const stopLossSpotPct = Number(
    Math.max(minStopPct, Math.min(liqSafeCapPct, vol * Math.max(1.8, Math.min(2.5, stopAtrMult)))).toFixed(2)
  );
  // Margin hard stop scales cleanly with leverage (never tighter than -11% to avoid noise whipsaw, capped at -22% or -55% for ultra-high leverage)
  const marginHardStopPct = Number(
    (-Math.max(11.0, Math.min(lev > 20 ? 55.0 : 22.0, stopLossSpotPct * lev))).toFixed(2)
  );
  const breakevenArmSpotPct = Number((stopLossSpotPct * breakevenR).toFixed(2));
  const trailingCallbackSpotPct = Number(
    Math.max(Math.min(1.6, liqSafeCapPct * 0.6), Math.min(7.5, liqSafeCapPct, vol * trailAtrMult)).toFixed(2)
  );

  const px = Math.max(0, entryPrice);
  const stopLossPrice =
    px > 0
      ? Number(
          (side === 'LONG' ? px * (1 - stopLossSpotPct / 100) : px * (1 + stopLossSpotPct / 100)).toPrecision(6)
        )
      : 0;
  const tpSpotPct = stopLossSpotPct * 2.2;
  const takeProfitPrice =
    px > 0
      ? Number(
          (side === 'LONG' ? px * (1 + tpSpotPct / 100) : px * (1 - tpSpotPct / 100)).toPrecision(6)
        )
      : 0;

  return {
    stopLossSpotPct,
    marginHardStopPct,
    breakevenArmSpotPct,
    trailingCallbackSpotPct,
    stopLossPrice,
    takeProfitPrice,
  };
}

export interface TrailingStopEvaluation {
  triggered: boolean;
  breakevenArmed: boolean;
  effectiveStopPrice: number;
  reason: string | null;
}

/**
 * Evaluates both manual Trailing Stop orders and AI 1.5R breakeven + ATR trailing ratchets.
 */
export function evaluateTrailingStopTrigger(params: {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  peakPrice: number;
  troughPrice: number;
  livePrice: number;
  callbackPct: number;
  initialStopPct?: number;
  breakevenR?: number;
}): TrailingStopEvaluation {
  const {
    side,
    entryPrice,
    peakPrice,
    troughPrice,
    livePrice,
    callbackPct,
    initialStopPct = 4.0,
    breakevenR = 1.5,
  } = params;

  const cb = Math.max(0.4, Math.min(25, callbackPct));
  const initStop = Math.max(1.0, initialStopPct);
  const armSpotPct = initStop * breakevenR;

  if (side === 'LONG') {
    const peak = Math.max(entryPrice, peakPrice, livePrice);
    const peakGainPct = entryPrice > 0 ? ((peak - entryPrice) / entryPrice) * 100 : 0;
    const breakevenArmed = peakGainPct >= armSpotPct;
    const trailStopPx = peak * (1 - cb / 100);
    // Once 1.5R reached, stop floor ratchets to at least entry + 0.25% (breakeven + fees)
    const breakevenFloor = entryPrice * 1.0025;
    const effectiveStopPrice = breakevenArmed ? Math.max(trailStopPx, breakevenFloor) : trailStopPx;

    if (livePrice <= effectiveStopPrice && peakGainPct > cb * 0.4) {
      const drawFromPeak = peak > 0 ? ((peak - livePrice) / peak) * 100 : 0;
      return {
        triggered: true,
        breakevenArmed,
        effectiveStopPrice: Number(effectiveStopPrice.toPrecision(6)),
        reason: breakevenArmed
          ? `触发 1.5R 阶梯保本/追踪止盈（峰值 +${peakGainPct.toFixed(1)}%，回撤 ${drawFromPeak.toFixed(1)}% ≤ 回调线 ${cb.toFixed(1)}%）`
          : `触发追踪止损（自高点回撤 ${drawFromPeak.toFixed(1)}% ≥ 设定 ${cb.toFixed(1)}%）`,
      };
    }
    return {
      triggered: false,
      breakevenArmed,
      effectiveStopPrice: Number(effectiveStopPrice.toPrecision(6)),
      reason: null,
    };
  }

  // SHORT side
  const trough = Math.min(
    entryPrice > 0 ? entryPrice : livePrice,
    troughPrice > 0 ? troughPrice : livePrice,
    livePrice
  );
  const peakGainPct = entryPrice > 0 ? ((entryPrice - trough) / entryPrice) * 100 : 0;
  const breakevenArmed = peakGainPct >= armSpotPct;
  const trailStopPx = trough * (1 + cb / 100);
  const breakevenCeil = entryPrice * 0.9975;
  const effectiveStopPrice = breakevenArmed ? Math.min(trailStopPx, breakevenCeil) : trailStopPx;

  if (livePrice >= effectiveStopPrice && peakGainPct > cb * 0.4) {
    const reboundFromTrough = trough > 0 ? ((livePrice - trough) / trough) * 100 : 0;
    return {
      triggered: true,
      breakevenArmed,
      effectiveStopPrice: Number(effectiveStopPrice.toPrecision(6)),
      reason: breakevenArmed
        ? `触发 1.5R 空头阶梯保本/追踪止盈（峰值 +${peakGainPct.toFixed(1)}%，反弹 ${reboundFromTrough.toFixed(1)}%）`
        : `触发空头追踪止损（自低点反弹 ${reboundFromTrough.toFixed(1)}% ≥ 设定 ${cb.toFixed(1)}%）`,
    };
  }
  return {
    triggered: false,
    breakevenArmed,
    effectiveStopPrice: Number(effectiveStopPrice.toPrecision(6)),
    reason: null,
  };
}
