/**
 * Institutional Market Data Firewall.
 * Protects factor scoring and automated execution against:
 * 1. Bad Ticks / Flash-Crash spikes (Rolling MAD deviation filter)
 * 2. Unadjusted Split / Reverse-Split / Ex-Dividend cliff gaps
 * 3. Primary vs Reference cross-feed divergence (> 3%)
 */

import type { AllMarketTabId } from './global-markets';
import { assertFinite, safeDiv } from './financial-math';

export type FirewallVerdict =
  | 'PASS'
  | 'INVALID_PRICE'
  | 'BAD_TICK'
  | 'SPLIT_SUSPECT'
  | 'CROSS_FEED_DIVERGENCE';

export interface FirewallCheckInput {
  symbol: string;
  market: AllMarketTabId;
  price: number;
  prevClose?: number | null;
  recentCloses?: number[];
  /** Optional secondary/reference feed price for cross-source verification */
  referencePrice?: number | null;
}

export interface FirewallCheckResult {
  symbol: string;
  market: AllMarketTabId;
  verdict: FirewallVerdict;
  quarantined: boolean;
  madZScore: number | null;
  priceJumpPct: number | null;
  crossFeedDiffPct: number | null;
  reason: string | null;
  checkedAt: string;
}

export interface MarketFirewallSummary {
  totalChecked: number;
  quarantinedCount: number;
  status: 'GREEN' | 'WARN' | 'ALERT';
  recentAlerts: FirewallCheckResult[];
  updatedAt: string;
}

const MARKET_JUMP_LIMIT_PCT: Record<AllMarketTabId, number> = {
  A: 22,
  HK: 38,
  US: 38,
  JP: 35,
  KR: 35,
  TW: 25,
  FUT: 28,
  CRYPTO: 68,
};

// Classic split / reverse-split ratios (e.g. 2:1 -> 0.5, 4:1 -> 0.25, 1:5 -> 5.0)
const SPLIT_RATIOS = [0.1, 0.2, 0.25, 0.3333, 0.5, 2.0, 3.0, 4.0, 5.0, 10.0];

// In-memory rolling quarantine log per market (read-only diagnostics, bounded)
const firewallAlertHistory = new Map<AllMarketTabId, Map<string, FirewallCheckResult>>();

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Evaluates a single live quote + recent K-line history through the 3-stage data firewall.
 */
export function evaluateMarketDataFirewall(input: FirewallCheckInput): FirewallCheckResult {
  const checkedAt = new Date().toISOString();
  const price = assertFinite(input.price, 0);

  if (price <= 0) {
    return recordFirewallResult({
      symbol: input.symbol,
      market: input.market,
      verdict: 'INVALID_PRICE',
      quarantined: true,
      madZScore: null,
      priceJumpPct: null,
      crossFeedDiffPct: null,
      reason: `行情防火墙拦截：${input.symbol} 报价无效(${String(input.price)})，已冻结交易`,
      checkedAt,
    });
  }

  const prevClose =
    typeof input.prevClose === 'number' && Number.isFinite(input.prevClose) && input.prevClose > 0
      ? input.prevClose
      : null;

  const priceJumpPct =
    prevClose !== null ? Number((safeDiv(price - prevClose, prevClose, 0) * 100).toFixed(2)) : null;

  // 1. Cross-Feed Divergence Check (Primary vs Reference > 3%)
  let crossFeedDiffPct: number | null = null;
  if (
    typeof input.referencePrice === 'number' &&
    Number.isFinite(input.referencePrice) &&
    input.referencePrice > 0
  ) {
    crossFeedDiffPct = Number(
      (Math.abs(safeDiv(price - input.referencePrice, input.referencePrice, 0)) * 100).toFixed(2)
    );
    if (crossFeedDiffPct > 3.0) {
      return recordFirewallResult({
        symbol: input.symbol,
        market: input.market,
        verdict: 'CROSS_FEED_DIVERGENCE',
        quarantined: true,
        madZScore: null,
        priceJumpPct,
        crossFeedDiffPct,
        reason: `主备数据源价差异常(${crossFeedDiffPct.toFixed(2)}% > 3%)，标的 ${input.symbol} 已隔离`,
        checkedAt,
      });
    }
  }

  // 2. Unadjusted Split / Reverse-Split Gap Detection (non-crypto equities)
  if (input.market !== 'CRYPTO' && prevClose !== null) {
    const ratio = safeDiv(price, prevClose, 1);
    const matchedSplit = SPLIT_RATIOS.find((sr) => Math.abs(ratio - sr) / sr <= 0.03);
    if (matchedSplit !== undefined) {
      return recordFirewallResult({
        symbol: input.symbol,
        market: input.market,
        verdict: 'SPLIT_SUSPECT',
        quarantined: true,
        madZScore: null,
        priceJumpPct,
        crossFeedDiffPct,
        reason: `疑似未复权除权/拆合股断层(价差比 ${ratio.toFixed(2)}x ≈ ${matchedSplit}x)，暂停自动开平仓`,
        checkedAt,
      });
    }
  }

  // 3. Rolling MAD Bad Tick / Flash-Crash Filter
  const validHistory = (input.recentCloses ?? []).filter((v) => Number.isFinite(v) && v > 0);
  let madZScore: number | null = null;
  if (validHistory.length >= 8) {
    const window = validHistory.slice(-20);
    const med = computeMedian(window);
    const absDevs = window.map((v) => Math.abs(v - med));
    const mad = computeMedian(absDevs);
    const scale = Math.max(mad, med * 0.005); // 0.5% floor prevents false positives on tight ranges
    madZScore = Number(((0.6745 * Math.abs(price - med)) / Math.max(1e-12, scale)).toFixed(2));

    const jumpLimit = MARKET_JUMP_LIMIT_PCT[input.market] ?? 35;
    const absJump = priceJumpPct !== null ? Math.abs(priceJumpPct) : Math.abs(safeDiv(price - med, med, 0)) * 100;

    if (madZScore > 8.5 && absJump > jumpLimit) {
      return recordFirewallResult({
        symbol: input.symbol,
        market: input.market,
        verdict: 'BAD_TICK',
        quarantined: true,
        madZScore,
        priceJumpPct,
        crossFeedDiffPct,
        reason: `Bad Tick/闪崩毛刺拦截：MAD Z=${madZScore.toFixed(1)} 且跳变 ${absJump.toFixed(1)}% > ${jumpLimit}%`,
        checkedAt,
      });
    }
  }

  return recordFirewallResult({
    symbol: input.symbol,
    market: input.market,
    verdict: 'PASS',
    quarantined: false,
    madZScore,
    priceJumpPct,
    crossFeedDiffPct,
    reason: null,
    checkedAt,
  });
}

function recordFirewallResult(res: FirewallCheckResult): FirewallCheckResult {
  let map = firewallAlertHistory.get(res.market);
  if (!map) {
    map = new Map<string, FirewallCheckResult>();
    firewallAlertHistory.set(res.market, map);
  }
  map.set(res.symbol, res);
  // Cap per-market cache size to 200 symbols
  if (map.size > 200) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  return res;
}

export function getMarketFirewallSummary(market: AllMarketTabId): MarketFirewallSummary {
  const map = firewallAlertHistory.get(market);
  if (!map || map.size === 0) {
    return {
      totalChecked: 0,
      quarantinedCount: 0,
      status: 'GREEN',
      recentAlerts: [],
      updatedAt: new Date().toISOString(),
    };
  }
  const all = Array.from(map.values());
  const quarantined = all.filter((r) => r.quarantined);
  return {
    totalChecked: all.length,
    quarantinedCount: quarantined.length,
    status: quarantined.length === 0 ? 'GREEN' : quarantined.length <= 2 ? 'WARN' : 'ALERT',
    recentAlerts: quarantined.slice(-8).reverse(),
    updatedAt: new Date().toISOString(),
  };
}
