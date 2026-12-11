/**
 * Institutional Champion-Challenger Governance & 15% Canary Capital Promotion Engine.
 * Enforces owner-only writes to data/champion-challenger.json with atomic temp-rename persistence.
 */

import fs from 'fs';
import path from 'path';
import type { AllMarketTabId } from './global-markets';
import { isCurrentTenantOwner, getDataRoot } from './tenant-context';
import type { FactorMultiplierSet } from './strategy-playbook';

export type ChallengerStage = 'IDLE' | 'SHADOW' | 'CANARY_15';

export interface ModelTrackMetrics {
  trades: number;
  winRatePct: number | null;
  sharpeProxy: number;
  maxDrawdownPct: number;
  netPnlRmb: number;
}

export interface StrategyModelCandidate {
  id: string;
  label: string;
  createdAt: string;
  multipliers: FactorMultiplierSet;
  oosSharpe: number;
  oosIc: number;
  metrics: ModelTrackMetrics;
}

export interface MarketChampionChallengerState {
  market: AllMarketTabId;
  stage: ChallengerStage;
  canaryAllocationPct: number; // 0 in SHADOW/IDLE, 15 in CANARY_15
  champion: StrategyModelCandidate;
  challenger: StrategyModelCandidate | null;
  previousChampion: StrategyModelCandidate | null;
  history: Array<{
    time: string;
    action: 'REGISTER_SHADOW' | 'START_CANARY' | 'PROMOTE' | 'ROLLBACK';
    note: string;
  }>;
  updatedAt: string;
}

export interface ChampionChallengerStore {
  version: number;
  updatedAt: string;
  markets: Partial<Record<AllMarketTabId, MarketChampionChallengerState>>;
}

export interface PromotionGateDecision {
  eligible: boolean;
  reasons: string[];
}

const STORE_FILE = path.join(getDataRoot(), 'champion-challenger.json');

const DEFAULT_MULTS: FactorMultiplierSet = {
  trendScale: 1,
  momentumScale: 1,
  flowOrVolScale: 1,
  macroOrNewsScale: 1,
};

function createDefaultMarketState(market: AllMarketTabId): MarketChampionChallengerState {
  const now = new Date().toISOString();
  return {
    market,
    stage: 'IDLE',
    canaryAllocationPct: 0,
    champion: {
      id: `champ-${market}-base`,
      label: '现役冠军基线 (v1.0)',
      createdAt: now,
      multipliers: { ...DEFAULT_MULTS },
      oosSharpe: 0,
      oosIc: 0,
      metrics: { trades: 0, winRatePct: null, sharpeProxy: 0, maxDrawdownPct: 0, netPnlRmb: 0 },
    },
    challenger: null,
    previousChampion: null,
    history: [],
    updatedAt: now,
  };
}

export function readChampionChallengerStore(): ChampionChallengerStore {
  try {
    if (fs.existsSync(STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) as ChampionChallengerStore;
      if (parsed && typeof parsed === 'object' && parsed.markets) {
        return parsed;
      }
    }
  } catch {
    // fallback to clean store
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    markets: {},
  };
}

function writeChampionChallengerStoreAtomic(store: ChampionChallengerStore): void {
  if (!isCurrentTenantOwner()) return;
  const dir = path.dirname(STORE_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${STORE_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, STORE_FILE);
  } catch {
    fs.copyFileSync(tmp, STORE_FILE);
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
  }
}

export function getMarketChampionChallenger(market: AllMarketTabId): MarketChampionChallengerState {
  const store = readChampionChallengerStore();
  return store.markets[market] ?? createDefaultMarketState(market);
}

/**
 * Pure institutional promotion gate:
 * Requires >= 12 canary/shadow trades, Sharpe outperformance, and drawdown degradation <= 1.0%.
 */
export function evaluateChallengerPromotion(
  state: MarketChampionChallengerState,
  minTrades = 12
): PromotionGateDecision {
  const reasons: string[] = [];
  if (!state.challenger) {
    return { eligible: false, reasons: ['当前无待晋级挑战者模型'] };
  }
  const ch = state.challenger;
  const cp = state.champion;

  if (ch.metrics.trades < minTrades) {
    reasons.push(`灰度样本不足 (${ch.metrics.trades}/${minTrades} 笔)`);
  }
  if (ch.metrics.sharpeProxy <= cp.metrics.sharpeProxy) {
    reasons.push(
      `挑战者夏普(${ch.metrics.sharpeProxy.toFixed(2)})未优于现役冠军(${cp.metrics.sharpeProxy.toFixed(2)})`
    );
  }
  if (ch.metrics.maxDrawdownPct > cp.metrics.maxDrawdownPct + 1.0) {
    reasons.push(
      `挑战者回撤(${ch.metrics.maxDrawdownPct.toFixed(1)}%)高于冠军允许上限(${(cp.metrics.maxDrawdownPct + 1.0).toFixed(1)}%)`
    );
  }
  return { eligible: reasons.length === 0, reasons };
}

export function registerShadowChallenger(params: {
  market: AllMarketTabId;
  label: string;
  multipliers: FactorMultiplierSet;
  oosSharpe: number;
  oosIc: number;
  metrics?: Partial<ModelTrackMetrics>;
}): MarketChampionChallengerState {
  const store = readChampionChallengerStore();
  const state = store.markets[params.market] ?? createDefaultMarketState(params.market);
  const now = new Date().toISOString();
  state.stage = 'SHADOW';
  state.canaryAllocationPct = 0;
  state.challenger = {
    id: `chal-${params.market}-${Date.now().toString(36)}`,
    label: params.label,
    createdAt: now,
    multipliers: { ...params.multipliers },
    oosSharpe: Number(params.oosSharpe.toFixed(2)),
    oosIc: Number(params.oosIc.toFixed(3)),
    metrics: {
      trades: params.metrics?.trades ?? 0,
      winRatePct: params.metrics?.winRatePct ?? null,
      sharpeProxy: params.metrics?.sharpeProxy ?? params.oosSharpe,
      maxDrawdownPct: params.metrics?.maxDrawdownPct ?? 0,
      netPnlRmb: params.metrics?.netPnlRmb ?? 0,
    },
  };
  state.history.unshift({
    time: now,
    action: 'REGISTER_SHADOW',
    note: `注册影子挑战者 ${params.label} (OOS Sharpe ${params.oosSharpe.toFixed(2)}, IC ${params.oosIc.toFixed(3)})`,
  });
  state.history = state.history.slice(0, 20);
  state.updatedAt = now;
  store.markets[params.market] = state;
  store.updatedAt = now;
  writeChampionChallengerStoreAtomic(store);
  return state;
}

export function startCanary15Pct(market: AllMarketTabId): MarketChampionChallengerState {
  const store = readChampionChallengerStore();
  const state = store.markets[market] ?? createDefaultMarketState(market);
  if (!state.challenger) return state;
  const now = new Date().toISOString();
  state.stage = 'CANARY_15';
  state.canaryAllocationPct = 15;
  state.history.unshift({
    time: now,
    action: 'START_CANARY',
    note: `启动 15% 灰度资金赛马：${state.challenger.label}`,
  });
  state.history = state.history.slice(0, 20);
  state.updatedAt = now;
  store.markets[market] = state;
  store.updatedAt = now;
  writeChampionChallengerStoreAtomic(store);
  return state;
}

export function promoteChallengerToChampion(
  market: AllMarketTabId,
  forceOverride = false
): { ok: boolean; state: MarketChampionChallengerState; message: string } {
  const store = readChampionChallengerStore();
  const state = store.markets[market] ?? createDefaultMarketState(market);
  if (!state.challenger) {
    return { ok: false, state, message: '当前没有可晋级的挑战者模型' };
  }
  const gate = evaluateChallengerPromotion(state);
  if (!forceOverride && !gate.eligible) {
    return { ok: false, state, message: `晋级闸门拦截：${gate.reasons.join('；')}` };
  }
  const now = new Date().toISOString();
  state.previousChampion = state.champion;
  state.champion = state.challenger;
  state.challenger = null;
  state.stage = 'IDLE';
  state.canaryAllocationPct = 0;
  state.history.unshift({
    time: now,
    action: 'PROMOTE',
    note: `${forceOverride ? '[人工覆盖]' : '[通过闸门]'} 晋级新冠军：${state.champion.label}`,
  });
  state.history = state.history.slice(0, 20);
  state.updatedAt = now;
  store.markets[market] = state;
  store.updatedAt = now;
  writeChampionChallengerStoreAtomic(store);
  return { ok: true, state, message: `已将 ${state.champion.label} 晋级为 100% 现役冠军` };
}

export function rollbackChampionInstant(
  market: AllMarketTabId
): { ok: boolean; state: MarketChampionChallengerState; message: string } {
  const store = readChampionChallengerStore();
  const state = store.markets[market] ?? createDefaultMarketState(market);
  if (!state.previousChampion) {
    return { ok: false, state, message: '暂无可回滚的历史冠军快照' };
  }
  const now = new Date().toISOString();
  const rolledBack = state.champion;
  state.champion = state.previousChampion;
  state.previousChampion = rolledBack;
  state.stage = 'IDLE';
  state.canaryAllocationPct = 0;
  state.history.unshift({
    time: now,
    action: 'ROLLBACK',
    note: `秒级回滚至上一代冠军：${state.champion.label}`,
  });
  state.history = state.history.slice(0, 20);
  state.updatedAt = now;
  store.markets[market] = state;
  store.updatedAt = now;
  writeChampionChallengerStoreAtomic(store);
  return { ok: true, state, message: `已秒级回滚至 ${state.champion.label}` };
}
