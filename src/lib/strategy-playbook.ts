import { getDataRoot } from './tenant-context';
import fs from 'fs';
import path from 'path';
import type { GlobalMarketId } from './global-markets';
import { registerServerCacheClearer } from './server-cache-registry';

export type PlaybookMarketId = 'A' | GlobalMarketId;
export type RegimeBucketKey = 'TREND_ON' | 'CHOP_CAUTION' | 'PANIC_OFF';

export interface FactorMultiplierSet {
  trendScale: number;
  momentumScale: number;
  flowOrVolScale: number;
  macroOrNewsScale: number;
}

export interface ExitCalibrationState {
  trailingDropAdjustPct: number; // + widens trailing lock to stop premature "卖飞", - tightens
  stopLossAdjustPct: number;     // - tightens hard stop, + slightly widens
  sellTooEarlyCount: number;
  goodEscapeCount: number;
  updatedAt: string | null;
}

export interface FactorPerformanceStat {
  samples: number;
  winRatePct: number | null;
  avgPnlRmb: number;
  icScore: number; // normalized [-1, +1] edge indicator: positive = factor adds alpha
}

export interface MarketFactorScorecard {
  trend: FactorPerformanceStat;
  momentum: FactorPerformanceStat;
  flowOrVol: FactorPerformanceStat;
  macroOrNews: FactorPerformanceStat;
  highAtr: FactorPerformanceStat;
  updatedAt: string | null;
}

export interface ShadowValidationSummary {
  lastCheckedAt: string;
  horizonDays: number;
  promoted: boolean;
  baselineSharpe: number;
  candidateSharpe: number;
  baselineReturnPct: number;
  candidateReturnPct: number;
  baselineMaxDD: number;
  candidateMaxDD: number;
  candidateMultipliers: FactorMultiplierSet;
  verdictNote: string;
}

export interface AShareEtfFactorWeights {
  baseScore: number;
  volumeRatioMult: number;
  volumeRatioCap: number;
  alertBonus: number;
  watchBonus: number;
  sweetSpotBonus: number;
  weakPullbackPenalty: number;
  chasePenalty: number;
  resonanceBonus: number;
}

export interface AShareStockFactorWeights {
  baseScore: number;
  mainNetSqrtMult: number;
  mainNetCap: number;
  noMainFlowPenalty: number;
  superLargeMult: number;
  superLargeCap: number;
  lhbBonus: number;
  streakPerDayMult: number;
  streakBaseBonus: number;
  streakCap: number;
  topSectorBonus: number;
  sweetSpotBonus: number;
  sharpDropPenalty: number;
  mildDropPenalty: number;
}

export interface AShareRegimeGuardrails {
  limitDownVetoCount: number;
  minSealRatePct: number;
  minBreadthPct: number;
  defaultStopLossPct: number;
  defaultTrailingDropPct: number;
}

export interface GlobalAssetFactorWeights {
  baseScore: number;
  strongTrendBonus: number;
  strongTrendCounterPenalty: number;
  mildTrendBonus: number;
  mildTrendCounterPenalty: number;
  chopPenalty: number;
  ret5dBonus: number;
  ret5dOverextendedPenalty: number;
  ret20dBonus: number;
  intradayConfirmBonus: number;
  intradayCounterPenalty: number;
  pullbackSupportBonus: number;
  rsiSweetBonus: number;
  rsiExtremePenalty: number;
  fundingCrowdedLongPenalty: number;
  fundingCrowdedShortBonus: number;
  vixHighLongPenalty: number;
  vixHighShortBonus: number;
}

export interface EvolutionGuardrails {
  minSampleCount: number;
  maxSingleFactorDelta: number;
  factorScaleMin: number;
  factorScaleMax: number;
  minHoldMinutesBase: number;
  deleverageHysteresisPct: number;
}

export interface StrategyPlaybookSpec {
  aShareEtf: AShareEtfFactorWeights;
  aShareStock: AShareStockFactorWeights;
  aShareRegime: AShareRegimeGuardrails;
  globalAsset: GlobalAssetFactorWeights;
  guardrails: EvolutionGuardrails;
  marketMultipliers: Record<PlaybookMarketId, FactorMultiplierSet>;
  candidateMultipliers?: Record<PlaybookMarketId, FactorMultiplierSet>;
  regimeMemory: Record<PlaybookMarketId, Record<RegimeBucketKey, FactorMultiplierSet>>;
  exitCalibrations: Record<PlaybookMarketId, ExitCalibrationState>;
  factorScorecards: Record<PlaybookMarketId, MarketFactorScorecard>;
  shadowValidations: Record<PlaybookMarketId, ShadowValidationSummary | null>;
}

export interface StrategyPlaybookFile {
  version: number;
  docsFile: string;
  baseline: StrategyPlaybookSpec;
  active: StrategyPlaybookSpec;
  updatedAt: string;
}

export interface EvolutionDocProfileSnapshot {
  market: PlaybookMarketId;
  strategyFile: string;
  minScoreDelta: number;
  longPenalty: number;
  shortPenalty: number;
  leverageScale: number;
  maxLongRsi: number;
  minShortRsi: number;
  atrHardCapPct: number;
  minHoldMinutes: number;
  blockedSymbols: Record<string, { untilIso: string; losses: number; netPnlRmb: number; reason: string }>;
  recentSampleCount: number;
  recentWinRatePct: number | null;
  recentProfitFactor: number | null;
  recentRealizedRmb: number;
  lastEvolvedAt: string | null;
  evolutionHistory: {
    id: string;
    time: string;
    trigger: string;
    changes: string[];
    sampleCount: number;
    winRatePct: number | null;
  }[];
}

const DATA_DIR = getDataRoot();
const DOCS_DIR = path.join(process.cwd(), 'docs');
const PLAYBOOK_FILE = path.join(DATA_DIR, 'strategy-playbook.json');
const STRATEGY_DOCS_FILE = path.join(DOCS_DIR, 'STRATEGY_FACTORS.md');
const EVOLUTION_JSON_FILE = path.join(DATA_DIR, 'strategy-evolution.json');

const ALL_MARKETS: PlaybookMarketId[] = ['A', 'HK', 'US', 'JP', 'KR', 'TW', 'FUT', 'CRYPTO'];

export const DEFAULT_MULTIPLIER: FactorMultiplierSet = {
  trendScale: 1.0,
  momentumScale: 1.0,
  flowOrVolScale: 1.0,
  macroOrNewsScale: 1.0,
};

function emptyFactorStat(): FactorPerformanceStat {
  return { samples: 0, winRatePct: null, avgPnlRmb: 0, icScore: 0 };
}

function emptyScorecard(): MarketFactorScorecard {
  return {
    trend: emptyFactorStat(),
    momentum: emptyFactorStat(),
    flowOrVol: emptyFactorStat(),
    macroOrNews: emptyFactorStat(),
    highAtr: emptyFactorStat(),
    updatedAt: null,
  };
}

function defaultExitCalibration(): ExitCalibrationState {
  return {
    trailingDropAdjustPct: 0,
    stopLossAdjustPct: 0,
    sellTooEarlyCount: 0,
    goodEscapeCount: 0,
    updatedAt: null,
  };
}

export function createBaselinePlaybookSpec(): StrategyPlaybookSpec {
  const marketMultipliers = {} as Record<PlaybookMarketId, FactorMultiplierSet>;
  const candidateMultipliers = {} as Record<PlaybookMarketId, FactorMultiplierSet>;
  const regimeMemory = {} as Record<PlaybookMarketId, Record<RegimeBucketKey, FactorMultiplierSet>>;
  const exitCalibrations = {} as Record<PlaybookMarketId, ExitCalibrationState>;
  const factorScorecards = {} as Record<PlaybookMarketId, MarketFactorScorecard>;
  const shadowValidations = {} as Record<PlaybookMarketId, ShadowValidationSummary | null>;

  for (const m of ALL_MARKETS) {
    marketMultipliers[m] = { ...DEFAULT_MULTIPLIER };
    candidateMultipliers[m] = { ...DEFAULT_MULTIPLIER };
    regimeMemory[m] = {
      TREND_ON: { ...DEFAULT_MULTIPLIER },
      CHOP_CAUTION: { ...DEFAULT_MULTIPLIER },
      PANIC_OFF: { ...DEFAULT_MULTIPLIER },
    };
    exitCalibrations[m] = defaultExitCalibration();
    factorScorecards[m] = emptyScorecard();
    shadowValidations[m] = null;
  }

  return {
    aShareEtf: {
      baseScore: 42,
      volumeRatioMult: 18,
      volumeRatioCap: 22,
      alertBonus: 16,
      watchBonus: 7,
      sweetSpotBonus: 10,
      weakPullbackPenalty: -10,
      chasePenalty: -14,
      resonanceBonus: 6,
    },
    aShareStock: {
      baseScore: 40,
      mainNetSqrtMult: 8.0,
      mainNetCap: 22,
      noMainFlowPenalty: -14,
      superLargeMult: 2.5,
      superLargeCap: 12,
      lhbBonus: 4,
      streakPerDayMult: 4,
      streakBaseBonus: 4,
      streakCap: 14,
      topSectorBonus: 8,
      sweetSpotBonus: 10,
      sharpDropPenalty: -16,
      mildDropPenalty: -8,
    },
    aShareRegime: {
      limitDownVetoCount: 18,
      minSealRatePct: 55,
      minBreadthPct: 32,
      defaultStopLossPct: 5.5,
      defaultTrailingDropPct: 3.5,
    },
    globalAsset: {
      baseScore: 46,
      strongTrendBonus: 16,
      strongTrendCounterPenalty: -20,
      mildTrendBonus: 8,
      mildTrendCounterPenalty: -10,
      chopPenalty: -12,
      ret5dBonus: 6,
      ret5dOverextendedPenalty: -10,
      ret20dBonus: 6,
      intradayConfirmBonus: 5,
      intradayCounterPenalty: -10,
      pullbackSupportBonus: 4,
      rsiSweetBonus: 5,
      rsiExtremePenalty: -14,
      fundingCrowdedLongPenalty: -15,
      fundingCrowdedShortBonus: 5,
      vixHighLongPenalty: -12,
      vixHighShortBonus: 10,
    },
    guardrails: {
      minSampleCount: 6,
      maxSingleFactorDelta: 0.08,
      factorScaleMin: 0.65,
      factorScaleMax: 1.35,
      minHoldMinutesBase: 5,
      deleverageHysteresisPct: 8,
    },
    marketMultipliers,
    candidateMultipliers,
    regimeMemory,
    exitCalibrations,
    factorScorecards,
    shadowValidations,
  };
}

const gPlaybook = globalThis as unknown as {
  __strategyPlaybookCache?: { expiresAt: number; data: StrategyPlaybookFile };
};

registerServerCacheClearer('strategy-playbook', () => {
  gPlaybook.__strategyPlaybookCache = undefined;
});

function atomicWriteTextFile(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const tmpFile = `${targetPath}.${suffix}`;
  fs.writeFileSync(tmpFile, content, 'utf-8');
  try {
    fs.renameSync(tmpFile, targetPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EPERM' || code === 'EACCES' || code === 'EXDEV') {
      fs.copyFileSync(tmpFile, targetPath);
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        // ignore temp cleanup errors on Windows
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

export function readStrategyFactorsMarkdown(): string {
  try {
    if (fs.existsSync(STRATEGY_DOCS_FILE)) {
      return fs.readFileSync(STRATEGY_DOCS_FILE, 'utf-8');
    }
  } catch {
    // ignore read error
  }
  return '';
}

function clampScaleVal(v: unknown, guard: EvolutionGuardrails): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 1.0;
  return Number(Math.max(guard.factorScaleMin, Math.min(guard.factorScaleMax, n)).toFixed(2));
}

function normalizeMultipliers(
  raw: Partial<Record<PlaybookMarketId, Partial<FactorMultiplierSet>>> | undefined,
  guard: EvolutionGuardrails
): Record<PlaybookMarketId, FactorMultiplierSet> {
  const out = {} as Record<PlaybookMarketId, FactorMultiplierSet>;
  for (const m of ALL_MARKETS) {
    const src = raw?.[m];
    out[m] = {
      trendScale: clampScaleVal(src?.trendScale, guard),
      momentumScale: clampScaleVal(src?.momentumScale, guard),
      flowOrVolScale: clampScaleVal(src?.flowOrVolScale, guard),
      macroOrNewsScale: clampScaleVal(src?.macroOrNewsScale, guard),
    };
  }
  return out;
}

function normalizeRegimeMemory(
  raw:
    | Partial<Record<PlaybookMarketId, Partial<Record<RegimeBucketKey, Partial<FactorMultiplierSet>>>>>
    | undefined,
  guard: EvolutionGuardrails
): Record<PlaybookMarketId, Record<RegimeBucketKey, FactorMultiplierSet>> {
  const out = {} as Record<PlaybookMarketId, Record<RegimeBucketKey, FactorMultiplierSet>>;
  const keys: RegimeBucketKey[] = ['TREND_ON', 'CHOP_CAUTION', 'PANIC_OFF'];
  for (const m of ALL_MARKETS) {
    out[m] = {} as Record<RegimeBucketKey, FactorMultiplierSet>;
    for (const k of keys) {
      const src = raw?.[m]?.[k];
      out[m][k] = {
        trendScale: clampScaleVal(src?.trendScale, guard),
        momentumScale: clampScaleVal(src?.momentumScale, guard),
        flowOrVolScale: clampScaleVal(src?.flowOrVolScale, guard),
        macroOrNewsScale: clampScaleVal(src?.macroOrNewsScale, guard),
      };
    }
  }
  return out;
}

function createDefaultPlaybookFile(): StrategyPlaybookFile {
  const base = createBaselinePlaybookSpec();
  return {
    version: 1,
    docsFile: 'docs/STRATEGY_FACTORS.md',
    baseline: base,
    active: createBaselinePlaybookSpec(),
    updatedAt: new Date().toISOString(),
  };
}

export function getStrategyPlaybook(forceRead = false): StrategyPlaybookFile {
  if (!forceRead && gPlaybook.__strategyPlaybookCache && Date.now() < gPlaybook.__strategyPlaybookCache.expiresAt) {
    return gPlaybook.__strategyPlaybookCache.data;
  }
  const base = createBaselinePlaybookSpec();
  try {
    if (!fs.existsSync(PLAYBOOK_FILE)) {
      const def = createDefaultPlaybookFile();
      writeStrategyPlaybookFile(def);
      syncStrategyFactorsMarkdown(def);
      return def;
    }
    const parsed = JSON.parse(fs.readFileSync(PLAYBOOK_FILE, 'utf-8')) as Partial<StrategyPlaybookFile>;
    const rawActive = parsed?.active;
    const guardrails: EvolutionGuardrails = {
      ...base.guardrails,
      ...(rawActive?.guardrails ?? {}),
    };
    const exitCalibrations = { ...base.exitCalibrations };
    const factorScorecards = { ...base.factorScorecards };
    const shadowValidations = { ...base.shadowValidations };
    for (const m of ALL_MARKETS) {
      if (rawActive?.exitCalibrations?.[m]) {
        exitCalibrations[m] = { ...defaultExitCalibration(), ...rawActive.exitCalibrations[m] };
      }
      if (rawActive?.factorScorecards?.[m]) {
        factorScorecards[m] = { ...emptyScorecard(), ...rawActive.factorScorecards[m] };
      }
      if (rawActive?.shadowValidations?.[m]) {
        shadowValidations[m] = rawActive.shadowValidations[m] ?? null;
      }
    }

    const fileData: StrategyPlaybookFile = {
      version: 1,
      docsFile: 'docs/STRATEGY_FACTORS.md',
      baseline: base,
      active: {
        aShareEtf: { ...base.aShareEtf, ...(rawActive?.aShareEtf ?? {}) },
        aShareStock: { ...base.aShareStock, ...(rawActive?.aShareStock ?? {}) },
        aShareRegime: { ...base.aShareRegime, ...(rawActive?.aShareRegime ?? {}) },
        globalAsset: { ...base.globalAsset, ...(rawActive?.globalAsset ?? {}) },
        guardrails,
        marketMultipliers: normalizeMultipliers(rawActive?.marketMultipliers, guardrails),
        candidateMultipliers: normalizeMultipliers(
          rawActive?.candidateMultipliers ?? rawActive?.marketMultipliers,
          guardrails
        ),
        regimeMemory: normalizeRegimeMemory(rawActive?.regimeMemory, guardrails),
        exitCalibrations,
        factorScorecards,
        shadowValidations,
      },
      updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
    gPlaybook.__strategyPlaybookCache = { expiresAt: Date.now() + 15_000, data: fileData };
    return fileData;
  } catch {
    return gPlaybook.__strategyPlaybookCache?.data ?? createDefaultPlaybookFile();
  }
}

export function writeStrategyPlaybookFile(fileData: StrategyPlaybookFile): void {
  const next: StrategyPlaybookFile = {
    ...fileData,
    version: 1,
    docsFile: 'docs/STRATEGY_FACTORS.md',
    updatedAt: new Date().toISOString(),
  };
  atomicWriteTextFile(PLAYBOOK_FILE, JSON.stringify(next, null, 2));
  gPlaybook.__strategyPlaybookCache = { expiresAt: Date.now() + 15_000, data: next };
}

/**
 * Computes selective candidate factor multipliers from IC & win-rate attribution scorecard.
 * Factors with positive IC are reinforced; factors with negative IC are damped within ±0.08/step.
 */
export function proposeCandidateMultipliersFromScorecard(
  current: FactorMultiplierSet,
  guard: EvolutionGuardrails,
  stats: { sampleCount: number; winRatePct: number | null; profitFactor: number | null },
  scorecard: MarketFactorScorecard
): FactorMultiplierSet {
  if (
    stats.sampleCount < guard.minSampleCount ||
    stats.winRatePct === null ||
    stats.profitFactor === null
  ) {
    return current;
  }

  const next = { ...current };
  const step = Math.min(guard.maxSingleFactorDelta, 0.06);
  const clampScale = (v: number) =>
    Number(Math.max(guard.factorScaleMin, Math.min(guard.factorScaleMax, v)).toFixed(2));

  const tuneByIc = (
    curVal: number,
    stat: FactorPerformanceStat,
    fallbackDelta: number
  ): number => {
    if (stat.samples >= 4) {
      if (stat.icScore <= -0.15 || (stat.winRatePct !== null && stat.winRatePct < 38)) {
        return clampScale(curVal - step);
      }
      if (stat.icScore >= 0.15 && stat.winRatePct !== null && stat.winRatePct >= 55) {
        return clampScale(curVal + Math.min(step, 0.05));
      }
    }
    return clampScale(curVal + fallbackDelta);
  };

  const losingBias = stats.winRatePct < 42 || stats.profitFactor < 0.85;
  const winningBias = stats.winRatePct >= 60 && stats.profitFactor >= 1.35;

  next.trendScale = tuneByIc(
    next.trendScale,
    scorecard.trend,
    losingBias ? 0.04 : winningBias ? 0.04 : 0
  );
  next.momentumScale = tuneByIc(
    next.momentumScale,
    scorecard.momentum,
    losingBias ? -step : winningBias ? 0.04 : 0
  );
  next.flowOrVolScale = tuneByIc(
    next.flowOrVolScale,
    scorecard.flowOrVol,
    losingBias ? -0.03 : winningBias ? 0.04 : 0
  );
  next.macroOrNewsScale = tuneByIc(
    next.macroOrNewsScale,
    scorecard.macroOrNews,
    losingBias ? 0.05 : 0
  );

  return next;
}

export function evolvePlaybookFactorMultipliers(
  market: PlaybookMarketId,
  stats: {
    sampleCount: number;
    winRatePct: number | null;
    profitFactor: number | null;
    regimeBucket?: RegimeBucketKey;
  },
  scorecard?: MarketFactorScorecard,
  exitCal?: ExitCalibrationState,
  evoProfiles?: Record<PlaybookMarketId, EvolutionDocProfileSnapshot>
): { playbook: StrategyPlaybookFile; deltaNote: string | null } {
  const playbook = getStrategyPlaybook(true);
  const guard = playbook.active.guardrails;
  if (scorecard) playbook.active.factorScorecards[market] = scorecard;
  if (exitCal) playbook.active.exitCalibrations[market] = exitCal;

  const activeCard = playbook.active.factorScorecards[market];
  const prevCand = {
    ...(playbook.active.candidateMultipliers?.[market] ?? playbook.active.marketMultipliers[market]),
  };
  const curCand = proposeCandidateMultipliersFromScorecard(prevCand, guard, stats, activeCard);

  const changed =
    curCand.trendScale !== prevCand.trendScale ||
    curCand.momentumScale !== prevCand.momentumScale ||
    curCand.flowOrVolScale !== prevCand.flowOrVolScale ||
    curCand.macroOrNewsScale !== prevCand.macroOrNewsScale;

  if (changed || scorecard || exitCal) {
    // Only record candidate multipliers here — production marketMultipliers promote ONLY after passing 90D Shadow Backtest Gate
    if (!playbook.active.candidateMultipliers) {
      playbook.active.candidateMultipliers = { ...playbook.active.marketMultipliers };
    }
    playbook.active.candidateMultipliers[market] = curCand;
    if (stats.regimeBucket && playbook.active.regimeMemory[market]) {
      playbook.active.regimeMemory[market][stats.regimeBucket] = {
        ...playbook.active.marketMultipliers[market],
      };
    }
    writeStrategyPlaybookFile(playbook);
  }
  syncStrategyFactorsMarkdown(playbook, evoProfiles);

  const deltaNote = changed
    ? `生成待晋级候选因子权重(需90日影子回测通过才入生产): 趋势 ${prevCand.trendScale}→${curCand.trendScale} · 动量 ${prevCand.momentumScale}→${curCand.momentumScale} · 资金/波动 ${prevCand.flowOrVolScale}→${curCand.flowOrVolScale} · 宏观新闻 ${prevCand.macroOrNewsScale}→${curCand.macroOrNewsScale}`
    : null;
  return { playbook, deltaNote };
}

export function recordShadowValidationOutcome(
  market: PlaybookMarketId,
  summary: ShadowValidationSummary,
  evoProfiles?: Record<PlaybookMarketId, EvolutionDocProfileSnapshot>
): StrategyPlaybookFile {
  const playbook = getStrategyPlaybook(true);
  playbook.active.shadowValidations[market] = summary;
  if (summary.promoted) {
    playbook.active.marketMultipliers[market] = { ...summary.candidateMultipliers };
    if (!playbook.active.candidateMultipliers) {
      playbook.active.candidateMultipliers = { ...playbook.active.marketMultipliers };
    }
    playbook.active.candidateMultipliers[market] = { ...summary.candidateMultipliers };
    for (const bucket of ['TREND_ON', 'CHOP_CAUTION', 'PANIC_OFF'] as RegimeBucketKey[]) {
      playbook.active.regimeMemory[market][bucket] = { ...summary.candidateMultipliers };
    }
  }
  writeStrategyPlaybookFile(playbook);
  syncStrategyFactorsMarkdown(playbook, evoProfiles);
  return playbook;
}

export function rollbackPlaybookToBaseline(market: PlaybookMarketId | 'ALL'): StrategyPlaybookFile {
  const playbook = getStrategyPlaybook(true);
  if (market === 'ALL') {
    playbook.active = createBaselinePlaybookSpec();
  } else {
    playbook.active.marketMultipliers[market] = { ...playbook.baseline.marketMultipliers[market] };
    if (playbook.active.candidateMultipliers) {
      playbook.active.candidateMultipliers[market] = { ...playbook.baseline.marketMultipliers[market] };
    }
    playbook.active.regimeMemory[market] = {
      TREND_ON: { ...DEFAULT_MULTIPLIER },
      CHOP_CAUTION: { ...DEFAULT_MULTIPLIER },
      PANIC_OFF: { ...DEFAULT_MULTIPLIER },
    };
    playbook.active.exitCalibrations[market] = defaultExitCalibration();
    playbook.active.factorScorecards[market] = emptyScorecard();
    playbook.active.shadowValidations[market] = null;
  }
  writeStrategyPlaybookFile(playbook);
  syncStrategyFactorsMarkdown(playbook);
  return playbook;
}

function readEvolutionSnapshotsFallback(): Record<PlaybookMarketId, EvolutionDocProfileSnapshot> | null {
  try {
    if (!fs.existsSync(EVOLUTION_JSON_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(EVOLUTION_JSON_FILE, 'utf-8')) as {
      profiles?: Record<PlaybookMarketId, EvolutionDocProfileSnapshot>;
    };
    return raw?.profiles ?? null;
  } catch {
    return null;
  }
}

export function syncStrategyFactorsMarkdown(
  playbookInput?: StrategyPlaybookFile,
  evoProfilesInput?: Record<PlaybookMarketId, EvolutionDocProfileSnapshot>
): void {
  try {
    if (!fs.existsSync(DOCS_DIR)) {
      fs.mkdirSync(DOCS_DIR, { recursive: true });
    }
    const playbook = playbookInput ?? getStrategyPlaybook(false);
    const evoProfiles = evoProfilesInput ?? readEvolutionSnapshotsFallback();
    const {
      aShareEtf,
      aShareStock,
      aShareRegime,
      globalAsset,
      guardrails,
      marketMultipliers,
      candidateMultipliers,
      exitCalibrations,
      factorScorecards,
      shadowValidations,
    } = playbook.active;

    const multRows = ALL_MARKETS.map((m) => {
      const mm = marketMultipliers[m];
      const cm = candidateMultipliers?.[m] ?? mm;
      const ep = evoProfiles?.[m];
      const ex = exitCalibrations[m];
      const blockedCount = ep ? Object.keys(ep.blockedSymbols ?? {}).length : 0;
      const trailAdjStr = ex
        ? `${ex.trailingDropAdjustPct >= 0 ? '+' : ''}${ex.trailingDropAdjustPct.toFixed(1)}% / ${ex.stopLossAdjustPct >= 0 ? '+' : ''}${ex.stopLossAdjustPct.toFixed(1)}%`
        : '--';
      const hasCandDiff =
        Math.abs(cm.trendScale - mm.trendScale) > 0.005 ||
        Math.abs(cm.momentumScale - mm.momentumScale) > 0.005 ||
        Math.abs(cm.flowOrVolScale - mm.flowOrVolScale) > 0.005 ||
        Math.abs(cm.macroOrNewsScale - mm.macroOrNewsScale) > 0.005;
      const candStr = hasCandDiff
        ? `${cm.trendScale.toFixed(2)}/${cm.momentumScale.toFixed(2)}/${cm.flowOrVolScale.toFixed(2)}/${cm.macroOrNewsScale.toFixed(2)}`
        : '同生产';
      return `| ${m} | ${mm.trendScale.toFixed(2)}x | ${mm.momentumScale.toFixed(2)}x | ${mm.flowOrVolScale.toFixed(2)}x | ${mm.macroOrNewsScale.toFixed(2)}x | ${candStr} | ${ep ? `${ep.minScoreDelta >= 0 ? '+' : ''}${ep.minScoreDelta}分` : '+0分'} | +${ep?.longPenalty ?? 0} / +${ep?.shortPenalty ?? 0} | ${(ep?.leverageScale ?? 1).toFixed(2)}x | ${trailAdjStr} | ${ep?.minHoldMinutes ?? guardrails.minHoldMinutesBase}m | ${blockedCount}只 |`;
    }).join('\n');

    const fmtStat = (s: FactorPerformanceStat) =>
      s.samples > 0
        ? `${s.samples}笔 · 胜率${s.winRatePct ?? '--'}% · 均¥${Math.round(s.avgPnlRmb)} · IC ${s.icScore >= 0 ? '+' : ''}${s.icScore.toFixed(2)}`
        : '待新平仓采样';

    const icRows = ALL_MARKETS.map((m) => {
      const sc = factorScorecards[m];
      const ex = exitCalibrations[m];
      const sh = shadowValidations[m];
      const exitStr =
        ex && (ex.sellTooEarlyCount > 0 || ex.goodEscapeCount > 0)
          ? `卖飞 ${ex.sellTooEarlyCount} / 逃顶 ${ex.goodEscapeCount}`
          : '待采样';
      const shadowStr = sh
        ? `${sh.promoted ? '[晋级]' : '[拦截]'} (夏普 ${sh.baselineSharpe.toFixed(2)}->${sh.candidateSharpe.toFixed(2)} · 收益 ${sh.baselineReturnPct}%->${sh.candidateReturnPct}%)`
        : '待验证';
      return `| ${m} | ${fmtStat(sc.trend)} | ${fmtStat(sc.momentum)} | ${fmtStat(sc.flowOrVol)} | ${fmtStat(sc.highAtr)} | ${exitStr} | ${shadowStr} |`;
    }).join('\n');

    const mutBlocks: string[] = [];
    if (evoProfiles) {
      for (const m of ALL_MARKETS) {
        const ep = evoProfiles[m];
        if (!ep) continue;
        const blocked = Object.entries(ep.blockedSymbols ?? {});
        const sc = factorScorecards[m];
        const ex = exitCalibrations[m];
        const sh = shadowValidations[m];
        if (ep.evolutionHistory.length > 0 || blocked.length > 0 || sh) {
          mutBlocks.push(
            `### ${m} 市场实盘归因与进化记忆（样本 ${ep.recentSampleCount} 笔 · 胜率 ${ep.recentWinRatePct ?? '--'}% · 盈亏比 ${ep.recentProfitFactor ?? '--'}）`
          );
          if (blocked.length > 0) {
            mutBlocks.push(
              `- **自动熔断拉黑标的**：${blocked
                .map(([sym, b]) => `\`${sym}\`（连亏${b.losses}笔/净亏¥${Math.abs(b.netPnlRmb)}）`)
                .join('、')}`
            );
          }
          if (sc.highAtr.samples >= 3 && (sc.highAtr.winRatePct ?? 100) < 40) {
            mutBlocks.push(
              `- **高波动踩坑总结**：高 ATR 标的近 ${sc.highAtr.samples} 笔胜率仅 ${sc.highAtr.winRatePct}%（均盈亏 ¥${Math.round(sc.highAtr.avgPnlRmb)}），已自动收紧 ATR 硬顶并削减杠杆。`
            );
          }
          if (ex && ex.sellTooEarlyCount >= 2) {
            mutBlocks.push(
              `- **卖点校准（防卖飞）**：最近追踪到 ${ex.sellTooEarlyCount} 笔清仓卖飞 vs ${ex.goodEscapeCount} 笔逃顶，移动止盈回撤容忍已自动放宽 \`${ex.trailingDropAdjustPct >= 0 ? '+' : ''}${ex.trailingDropAdjustPct}%\`。`
            );
          }
          if (sh) {
            mutBlocks.push(
              `- **影子 90 日历史回测检验（${sh.lastCheckedAt.slice(0, 19).replace('T', ' ')}）**：${sh.verdictNote}`
            );
          }
          for (const h of ep.evolutionHistory.slice(0, 5)) {
            mutBlocks.push(`- **${h.time.slice(0, 19).replace('T', ' ')}**｜${h.trigger} → ${h.changes.join('；')}`);
          }
        }
      }
    }

    const md = `# 华尔街 8 市场量化策略因子与自学习手册（自动双向同步）

> **单一真实来源（Single Source of Truth）**：本手册由 \`data/strategy-playbook.json\` 与 \`data/strategy-evolution.json\` 自动同步渲染。每笔新交易都会附带结构化因子快照 \`entrySnapshot\`，系统据此计算各因子真实 IC、结合「卖飞 vs 逃顶」卖点追踪校准止盈止损，并在升级权重前使用 90 日无未来函数历史回测进行影子比武验证，保证越学越强不退步。

- **因子配置文件**：\`data/strategy-playbook.json\`（含不可变 \`baseline\`、分市场与分宏观体制权重、卖点校准、因子 IC 计分卡与影子回测记录）
- **自进化归因档案**：\`data/strategy-evolution.json\`（门槛修正、黑名单冷却、方向惩罚与参数变更记录）
- **核心策略源码**：
  - A 股执行引擎：\`src/lib/quant-trader.ts\` + \`src/lib/paper-trading.ts\` + \`src/lib/eastmoney-etf.ts\`
  - 海外 7 市场执行引擎：\`src/lib/global-quant-trader.ts\` + \`src/lib/global-market-feeds.ts\` + \`src/lib/global-paper-trading.ts\`
  - 因子剧本与回测晋级：\`src/lib/strategy-playbook.ts\` + \`src/lib/strategy-evolution.ts\` + \`src/lib/backtest-engine.ts\`
- **最近同步时间**：\`${playbook.updatedAt}\`

---

## 一、自进化安全护栏（防过拟合 & 影子回测晋级）

| 护栏参数 | 当前生效值 | 作用说明 |
| --- | --- | --- |
| 最小统计样本门槛 \`minSampleCount\` | ${guardrails.minSampleCount} 笔平仓 | 样本不足时不轻易改写基准权重 |
| 单轮因子权重最大步长 \`maxSingleFactorDelta\` | ±${guardrails.maxSingleFactorDelta} | 每次只按 IC 正负贡献微调权重 |
| 因子乘数安全区间 \`[min, max]\` | ${guardrails.factorScaleMin}x ~ ${guardrails.factorScaleMax}x | 避免单次极值破坏整体框架 |
| 最短持仓保护 \`minHoldMinutesBase\` | ${guardrails.minHoldMinutesBase} 分钟（高频误砍连发最高升至12m） | 防止开仓即被自身体制/席位调整误杀，同时放行 3~5m+ 高换手短线脉冲兑现与换强 |
| 降压滞回缓冲 \`deleverageHysteresisPct\` | +${guardrails.deleverageHysteresisPct}% | 阻止保证金边界高频抽搐 |
| 影子历史回测晋级闸门 | 夏普不退步且最大回撤增幅 ≤1.5% | 被动自进化仅更新 \`candidateMultipliers\`；候选参数只有跑赢90日基准才晋级写入生产 |
| 基线回滚水印与黑名单冷却 | \`resetWatermarkIso\` 水印 + 4H独立到期 | 一键还原默认基因后通过水印过滤旧单不反弹；连续止损满 4 小时自动解封不滑移续期 |
| 激进狙击重仓与焦点席位 | 常规 6~10 只 / 极看好狙击聚焦 2~4 只 | 信号 ≥85 分极看好时，单只王牌保证金占比最高 42%~45%（杠杆仍受机构红线封顶：股票 ≤3x / 期货 ≤4x / 加密 ≤5x，动态热点 ≤3x，ATR≥5.5% 压至 ≤2x），无极品时分散 6~10 只 |
| 高换手短线脉冲与多模式做T | 保证金 +8%~+15% 快止盈 / -6% 紧凑止损 / 5m 冷却 | 主仓重仓同样纳入短线脉冲（A股峰+3.2%或海外+8%~+15% / 分时破位快退），同步支持弱换强与保留原始因子快照的回踩低吸接回 |
| 全市场动态扫雷与90s洗牌 | 极简留底 10~14 只 + 85%~90% 双维异动动态池（A股5500+ Top500 / 东证4401 / CME8291 / OKX等） | 按放量换手×涨跌异动双维排序每90s（或手动强制）洗牌换血至约100~140精算席位，保留已持仓动态标的追踪防脱轨 |

---

## 二、8 市场当前自进化因子乘数与卖点校准总表

| 市场 | 趋势因子 | 动量因子 | 资金/波动因子 | 宏观/新闻因子 | 待晋级候选 (趋/动/资/宏) | 门槛修正 | 多/空惩罚 | 杠杆缩放 | 止盈/止损校准 | 最短持仓 | 拉黑标的 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${multRows}

---

## 三、各因子真实 IC 贡献、卖飞/逃顶校准与影子回测计分卡

| 市场 | 趋势因子表现 (IC) | 动量因子表现 (IC) | 资金/费率因子表现 | 高ATR风险表现 | 卖飞/逃顶统计 | 90日影子回测检验 |
| --- | --- | --- | --- | --- | --- | --- |
${icRows}

---

## 四、A 股全市场量化因子权重基准（对应 \`src/lib/quant-trader.ts\`）

### 1. 宏观与情绪一票否决阈值（\`aShareRegime\`）
- **跌停恐慌熔断线**：两市跌停 ≥ \`${aShareRegime.limitDownVetoCount}\` 只 → 目标仓位压至 \`0%\`，禁开新仓；
- **涨停封板率底线**：\`< ${aShareRegime.minSealRatePct}%\`（且大于 0）→ 触发退潮防炸板预警；
- **赚钱效应广度底线**：全市场上涨家数占比 \`< ${aShareRegime.minBreadthPct}%\` → 收紧开仓；
- **默认止损 / 峰回撤止盈**：\`-${aShareRegime.defaultStopLossPct}%\` 硬止损 / 高点回撤 \`${aShareRegime.defaultTrailingDropPct}%\` 止盈（叠加 \`exitCalibrations.A\` \`stopLossAdjustPct\` / \`trailingDropAdjustPct\` 动态微调）。
- **连续竞价与短线狙击护栏**：仅在 \`09:30-11:30\`、\`13:00-15:00\` 执行实盘撮合，新建仓避开开盘/尾盘噪波窗（\`09:42-11:30\` 与 \`13:00-14:55\`；冷门潜伏 \`14:35\` 后接力）；评分 \`≥85\` 触发「SS级重仓狙击」（首笔 \`24%~36%\` / ETF \`40%\`、单票上限 \`38%~45%\`，聚拢 \`4\` 席）；持有隔夜仓支持峰值 \`≥+3.2%\` 回撤「短线脉冲止盈」、\`[分时破位快退]\` 及回踩 \`0.6%~1.2%\`「盘中正T低吸接回」（保留原开仓因子快照）。

### 2. A 股 ETF 与个股评分基准
- ETF 基分 \`${aShareEtf.baseScore}\`：量比最高 \`+${aShareEtf.volumeRatioCap}\` · ALERT \`+${aShareEtf.alertBonus}\` / WATCH \`+${aShareEtf.watchBonus}\` · 甜区 \`+${aShareEtf.sweetSpotBonus}\` · 追高 \`${aShareEtf.chasePenalty}\` · 共振 \`+${aShareEtf.resonanceBonus}\`
- 个股基分 \`${aShareStock.baseScore}\`：主力流入最高 \`+${aShareStock.mainNetCap}\`（无流入 \`${aShareStock.noMainFlowPenalty}\`）· 超大单最高 \`+${aShareStock.superLargeCap}\` · 龙虎榜 \`+${aShareStock.lhbBonus}\` · 行业连买最高 \`+${aShareStock.streakCap}\` · 甜区 \`+${aShareStock.sweetSpotBonus}\` · 急跌 \`${aShareStock.sharpDropPenalty}\`

---

## 五、海外 6 市场多空评分因子基准（对应 \`src/lib/global-market-feeds.ts\`）

- **均线趋势（基分 \`${globalAsset.baseScore}\` × \`trendScale\`）**：\`STRONG_UP\` 多 \`+${globalAsset.strongTrendBonus}\`/空 \`${globalAsset.strongTrendCounterPenalty}\`，\`UP\` 多 \`+${globalAsset.mildTrendBonus}\`/空 \`${globalAsset.mildTrendCounterPenalty}\`，\`CHOP\` 多空各 \`${globalAsset.chopPenalty}\`，MA20 顺势回踩 \`+${globalAsset.pullbackSupportBonus}\`
- **动量与结构（× \`momentumScale\`）**：5D 甜区 \`+${globalAsset.ret5dBonus}\` / 过热 \`${globalAsset.ret5dOverextendedPenalty}\`，20D \`+${globalAsset.ret20dBonus}\`，日内确认 \`+${globalAsset.intradayConfirmBonus}\` / 逆向急冲 \`${globalAsset.intradayCounterPenalty}\`，RSI14 甜区 \`+${globalAsset.rsiSweetBonus}\` / 极值 \`${globalAsset.rsiExtremePenalty}\`
- **拥挤度与宏观风险（× \`macroOrNewsScale\`）**：永续资金费率过热 多 \`${globalAsset.fundingCrowdedLongPenalty}\`/空 \`+${globalAsset.fundingCrowdedShortBonus}\`；美股 VIX ≥ 26 多 \`${globalAsset.vixHighLongPenalty}\`/空 \`+${globalAsset.vixHighShortBonus}\`
- **准入盈亏比、杠杆安全线与动态池**：常规准入 **R:R ≥ 1.45:1（≥80分高确信可放宽）**，历史回测引擎已同步该门槛；\`≥84\` 分高确信标的杠杆上限为港/美/日/韩/台 \`3x\`、期货 \`4x\`、加密旗舰 \`5x\`（常规分别 \`2x\` / \`3x\` / \`3.5x\`，动态热点 \`≤3x\`，ATR ≥5.5% 压至 \`≤2x\`、≥8% 压至 \`≤1.5x\`），触发紧凑 \`-6%\` 保证金止损与 \`+8%~+15%+\` 脉冲兑现；动态热点池由极简 \`66\` 锚定与各市场 \`90s\` 双维异动扫雷组成（落榜持仓自动维持 \`isDynamicHot\` 与专属 MMR 跟踪）。

---

## 六、实盘归因教训、踩坑黑名单与自我进步记录

${mutBlocks.length > 0 ? mutBlocks.join('\n') : '- 当前各市场待积累更多附带因子快照的平仓样本；后续每笔成交与清仓追踪都将持续写入本章节作为跨会话永久经验库。'}
`;

    atomicWriteTextFile(STRATEGY_DOCS_FILE, md);
  } catch {
    // Non-fatal documentation sync
  }
}
