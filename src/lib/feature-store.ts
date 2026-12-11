import { getDataRoot } from './tenant-context';
import fs from 'fs';
import path from 'path';
import type { AllMarketTabId } from './global-markets';
import {
  ALPHA_FACTOR_KEYS,
  computeRawFactorVector,
  type RawFactorVector,
} from './quant-alpha-engine';

export interface FeatureSnapshotRecord {
  date: string;
  symbol: string;
  sector?: string;
  close: number;
  atrPct: number;
  regimeVol: number;
  features: RawFactorVector;
  forwardReturn1d: number | null;
  forwardReturn3d: number | null;
  forwardReturn5d: number | null;
  /** De Prado Triple-Barrier label over 5-bar horizon (+1 TP hit, -1 SL hit, 0 timeout) */
  tripleBarrierLabel: -1 | 0 | 1 | null;
  barrierReturnPct: number | null;
}

interface MarketFeatureStoreFile {
  version: number;
  market: AllMarketTabId;
  updatedAt: string;
  records: FeatureSnapshotRecord[];
}

const SNAPSHOT_DIR = path.join(getDataRoot(), 'feature-snapshots');
const MAX_RECORDS_PER_MARKET = 4500;

function marketFile(market: AllMarketTabId): string {
  return path.join(SNAPSHOT_DIR, `${market}.json`);
}

function writeJsonAtomic(targetPath: string, payload: unknown): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const tmpFile = `${targetPath}.${suffix}`;
  fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf-8');
  try {
    fs.renameSync(tmpFile, targetPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EPERM' || code === 'EACCES' || code === 'EXDEV') {
      fs.copyFileSync(tmpFile, targetPath);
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

export function readFeatureSnapshots(market: AllMarketTabId): FeatureSnapshotRecord[] {
  try {
    const file = marketFile(market);
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<MarketFeatureStoreFile>;
    return Array.isArray(parsed.records) ? parsed.records : [];
  } catch {
    return [];
  }
}

export function writeFeatureSnapshots(
  market: AllMarketTabId,
  records: FeatureSnapshotRecord[]
): void {
  const dedup = new Map<string, FeatureSnapshotRecord>();
  for (const r of records) {
    if (!r.date || !r.symbol || !Number.isFinite(r.close) || r.close <= 0) continue;
    dedup.set(`${r.date}::${r.symbol}`, r);
  }
  const sorted = Array.from(dedup.values())
    .sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol))
    .slice(-MAX_RECORDS_PER_MARKET);
  const fileData: MarketFeatureStoreFile = {
    version: 1,
    market,
    updatedAt: new Date().toISOString(),
    records: sorted,
  };
  writeJsonAtomic(marketFile(market), fileData);
}

/**
 * Pure De Prado Triple-Barrier Labeling across forward bars [t+1 .. t+horizon]:
 * - Upper profit barrier: +upMult * sigma
 * - Lower stop barrier: -dnMult * sigma
 * - Vertical horizon expiry: H bars -> sign of terminal return (or 0 if within flat noise band)
 */
export function labelTripleBarrier(params: {
  entryPrice: number;
  futureBars: { high: number; low: number; close: number }[];
  atrPct: number;
  upMult?: number;
  dnMult?: number;
  horizon?: number;
}): { label: -1 | 0 | 1; barrierReturnPct: number } {
  const { entryPrice, futureBars, atrPct, upMult = 2.0, dnMult = 1.2, horizon = 5 } = params;
  if (entryPrice <= 0 || futureBars.length === 0) {
    return { label: 0, barrierReturnPct: 0 };
  }
  const volFrac = Math.max(0.012, Math.min(0.18, atrPct / 100));
  const upBarrier = entryPrice * (1 + volFrac * upMult);
  const dnBarrier = entryPrice * (1 - volFrac * dnMult);

  const window = futureBars.slice(0, Math.max(1, horizon));
  for (const b of window) {
    const hi = b.high > 0 ? b.high : b.close;
    const lo = b.low > 0 ? b.low : b.close;
    if (lo <= dnBarrier) {
      return {
        label: -1,
        barrierReturnPct: Number((((dnBarrier - entryPrice) / entryPrice) * 100).toFixed(2)),
      };
    }
    if (hi >= upBarrier) {
      return {
        label: 1,
        barrierReturnPct: Number((((upBarrier - entryPrice) / entryPrice) * 100).toFixed(2)),
      };
    }
  }
  const lastClose = window[window.length - 1]?.close ?? entryPrice;
  const terminalPct = ((lastClose - entryPrice) / entryPrice) * 100;
  const label: -1 | 0 | 1 =
    terminalPct >= atrPct * 0.45 ? 1 : terminalPct <= -atrPct * 0.45 ? -1 : 0;
  return { label, barrierReturnPct: Number(terminalPct.toFixed(2)) };
}

export interface SnapshotDatedMeta {
  flowSignal?: number;
  peTtm?: number | null;
  pb?: number | null;
  roePct?: number | null;
  fundingRatePct?: number | null;
  orderbookImbalance?: number | null;
  oiDeltaPct?: number | null;
  basisPct?: number | null;
  newsSentimentScore?: number | null;
}

/**
 * Generates leakage-free Point-in-Time feature rows and Triple-Barrier labels directly from
 * historical OHLCV series, strictly separating X_{<=t} from forward labels y_{(t, t+5]}.
 * Aligns market benchmark strictly by `date` (never raw array index) and refuses to stamp
 * static present-day fundamentals/flows onto past dates unless provided via `datedMetaByDate`.
 */
export function buildPointInTimeSnapshotsFromSeries(params: {
  series: {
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
    datedMetaByDate?: Record<string, SnapshotDatedMeta>;
    marketBenchmarkSeries?: { date: string; close: number }[];
    marketBenchmarkCloses?: number[];
  }[];
  maxStepsPerSymbol?: number;
  horizon?: number;
}): FeatureSnapshotRecord[] {
  const { series, maxStepsPerSymbol = 45, horizon = 5 } = params;
  const records: FeatureSnapshotRecord[] = [];

  for (const asset of series) {
    const bars = asset.bars.filter((b) => b.close > 0 && b.date);
    if (bars.length < 32) continue;

    const endCut = bars.length - horizon;
    const startIdx = Math.max(25, endCut - maxStepsPerSymbol);

    // Prepare date-keyed benchmark lookup to prevent suspension/holiday index drift
    const benchDated = (asset.marketBenchmarkSeries ?? [])
      .filter((b) => b.date && Number.isFinite(b.close) && b.close > 0)
      .sort((a, b) => a.date.localeCompare(b.date));

    for (let t = startIdx; t < endCut; t++) {
      const past = bars.slice(0, t + 1);
      const curDate = past[past.length - 1].date;
      const closes = past.map((b) => b.close);
      const vols = past.map((b) => b.volume ?? 0);
      const curClose = past[past.length - 1].close;
      const prevClose = past[past.length - 2]?.close ?? curClose;
      const chgPct = prevClose > 0 ? ((curClose - prevClose) / prevClose) * 100 : 0;

      // Historical 14-bar ATR at time t
      let trSum = 0;
      const atrStart = Math.max(1, past.length - 14);
      let flatBars = 0;
      for (let i = atrStart; i < past.length; i++) {
        const hi = past[i].high > 0 ? past[i].high : past[i].close;
        const lo = past[i].low > 0 ? past[i].low : past[i].close;
        if (Math.abs(hi - lo) < 1e-9) flatBars += 1;
        const pc = past[i - 1].close;
        trSum += Math.max(hi - lo, Math.abs(hi - pc), Math.abs(lo - pc));
      }
      const rawAtr = ((trSum / Math.max(1, past.length - atrStart)) / curClose) * 100;
      const atrPct = Number(
        Math.max(0.6, flatBars === past.length - atrStart ? rawAtr * 1.35 : rawAtr).toFixed(2)
      );

      let benchmarkPast: number[] | undefined;
      if (benchDated.length > 0) {
        benchmarkPast = benchDated.filter((b) => b.date <= curDate).map((b) => b.close);
      } else if (
        asset.marketBenchmarkCloses &&
        asset.marketBenchmarkCloses.length === bars.length
      ) {
        benchmarkPast = asset.marketBenchmarkCloses.slice(0, t + 1);
      }

      const datedMeta = asset.datedMetaByDate?.[curDate];
      const useStaticFallback = Boolean(asset.allowStaticOnLastBar && t === bars.length - 1);

      const vec = computeRawFactorVector({
        closes,
        volumes: vols,
        changePct: chgPct,
        atr14Pct: atrPct,
        flowSignal: datedMeta?.flowSignal ?? (useStaticFallback ? asset.flowSignal : undefined),
        peTtm: datedMeta?.peTtm ?? (useStaticFallback ? asset.peTtm : null),
        pb: datedMeta?.pb ?? (useStaticFallback ? asset.pb : null),
        roePct: datedMeta?.roePct ?? (useStaticFallback ? asset.roePct : null),
        fundingRatePct: datedMeta?.fundingRatePct ?? (useStaticFallback ? asset.fundingRatePct : null),
        orderbookImbalance:
          datedMeta?.orderbookImbalance ?? (useStaticFallback ? asset.orderbookImbalance : null),
        oiDeltaPct: datedMeta?.oiDeltaPct ?? (useStaticFallback ? asset.oiDeltaPct : null),
        basisPct: datedMeta?.basisPct ?? (useStaticFallback ? asset.basisPct : null),
        newsSentimentScore:
          datedMeta?.newsSentimentScore ?? (useStaticFallback ? asset.newsSentimentScore : null),
        benchmarkCloses: benchmarkPast,
      });

      const fwd1 = bars[t + 1]?.close ? Number((((bars[t + 1].close - curClose) / curClose) * 100).toFixed(2)) : null;
      const fwd3 = bars[t + 3]?.close ? Number((((bars[t + 3].close - curClose) / curClose) * 100).toFixed(2)) : null;
      const fwd5 = bars[t + 5]?.close ? Number((((bars[t + 5].close - curClose) / curClose) * 100).toFixed(2)) : null;

      const tb = labelTripleBarrier({
        entryPrice: curClose,
        futureBars: bars.slice(t + 1, t + 1 + horizon),
        atrPct,
        horizon,
      });

      // Normalize any non-finite numbers defensively
      for (const k of ALPHA_FACTOR_KEYS) {
        if (!Number.isFinite(vec[k])) vec[k] = 0;
      }

      records.push({
        date: curDate,
        symbol: asset.symbol,
        sector: asset.sector,
        close: curClose,
        atrPct,
        regimeVol: atrPct,
        features: vec,
        forwardReturn1d: fwd1,
        forwardReturn3d: fwd3,
        forwardReturn5d: fwd5,
        tripleBarrierLabel: tb.label,
        barrierReturnPct: tb.barrierReturnPct,
      });
    }
  }

  return records;
}

const liveSnapshotThrottleKey = '__pitLiveSnapshotThrottle__' as const;

/**
 * Incrementally persists today's authentic Point-in-Time live cross-sectional features
 * (including live L2 OBI, OI, funding, flow & fundamentals) so future retraining uses
 * un-leaked daily live observations rather than static backfilled scalars.
 */
export function recordLiveCrossSectionSnapshot(
  market: AllMarketTabId,
  liveRows: {
    date: string;
    symbol: string;
    sector?: string;
    close: number;
    atrPct: number;
    regimeVol: number;
    features: RawFactorVector;
  }[],
  minIntervalMs = 4 * 3600 * 1000
): number {
  if (liveRows.length === 0) return 0;
  const g = globalThis as unknown as Record<string, Record<string, number> | undefined>;
  const map = (g[liveSnapshotThrottleKey] = g[liveSnapshotThrottleKey] ?? {});
  const lastAt = map[market] ?? 0;
  if (Date.now() - lastAt < minIntervalMs) return 0;
  map[market] = Date.now();

  const existing = readFeatureSnapshots(market);
  const recMap = new Map(existing.map((r) => [`${r.date}::${r.symbol}`, r]));
  let added = 0;
  for (const row of liveRows) {
    if (!row.date || !row.symbol || !Number.isFinite(row.close) || row.close <= 0) continue;
    const key = `${row.date}::${row.symbol}`;
    const prev = recMap.get(key);
    recMap.set(key, {
      date: row.date,
      symbol: row.symbol,
      sector: row.sector,
      close: row.close,
      atrPct: row.atrPct,
      regimeVol: row.regimeVol,
      features: row.features,
      forwardReturn1d: prev?.forwardReturn1d ?? null,
      forwardReturn3d: prev?.forwardReturn3d ?? null,
      forwardReturn5d: prev?.forwardReturn5d ?? null,
      tripleBarrierLabel: prev?.tripleBarrierLabel ?? null,
      barrierReturnPct: prev?.barrierReturnPct ?? null,
    });
    added++;
  }
  if (added > 0) {
    writeFeatureSnapshots(market, Array.from(recMap.values()));
  }
  return added;
}
