import type { GlobalMarketId } from './global-markets';
import type { GlobalMarketAssetFactor } from './global-paper-types';
import { computeReturnCorrelation } from './quant-alpha-engine';

export interface CarryBasisOpportunity {
  symbol: string;
  side: 'LONG' | 'SHORT';
  fundingRatePct: number;
  basisPct: number;
  annualizedYieldPct: number;
  edgeScore: number;
  reason: string;
}

export interface StatArbPairCandidate {
  market: GlobalMarketId;
  longSymbol: string;
  shortSymbol: string;
  hedgeBeta: number;
  shortHedgeRatio: number;
  spreadZ: number;
  correlation: number;
  halfLifeBars: number;
  expectedEdgeBps: number;
  reason: string;
}

const KNOWN_COINTEGRATED_PAIRS: Record<GlobalMarketId, [string, string][]> = {
  HK: [
    ['2800.HK', '3033.HK'],
    ['0939.HK', '1398.HK'],
    ['0700.HK', '9988.HK'],
  ],
  US: [
    ['SPY', 'QQQ'],
    ['NVDA', 'AMD'],
    ['MSFT', 'AAPL'],
  ],
  JP: [
    ['1306.T', '1321.T'],
    ['8035.T', '6857.T'],
  ],
  KR: [['005930.KS', '000660.KS']],
  TW: [['2330.TW', '3711.TW']],
  FUT: [
    ['GC=F', 'SI=F'],
    ['NQ=F', 'ES=F'],
    ['CL=F', 'BZ=F'],
  ],
  CRYPTO: [
    ['BTC-USDT', 'ETH-USDT'],
    ['SOL-USDT', 'AVAX-USDT'],
    ['ARB-USDT', 'OP-USDT'],
  ],
};

/**
 * Extracts funding-rate & spot-perp basis carry harvesting opportunities,
 * active especially during sideways / CHOP regimes where directional trend models sit flat.
 */
export function evaluateCarryBasisSignals(
  assets: GlobalMarketAssetFactor[]
): CarryBasisOpportunity[] {
  const out: CarryBasisOpportunity[] = [];
  for (const a of assets) {
    if (!a.dataHealthy || a.price <= 0) continue;
    const fr = a.fundingRatePct;
    const basis = a.basisPct ?? 0;
    if (typeof fr !== 'number' || !Number.isFinite(fr)) continue;
    // Annualized carry on 8h funding periods (3 * 365 = 1095 periods/yr)
    const annYieldPct = Math.abs(fr) * 1095;
    if (annYieldPct < 14) continue;

    // Positive crowded funding + elevated basis -> collect funding via controlled short carry when RSI not oversold
    if (fr >= 0.015 && (a.rsi14 ?? 50) <= 72 && a.trendRegime !== 'STRONG_UP') {
      out.push({
        symbol: a.symbol,
        side: 'SHORT',
        fundingRatePct: fr,
        basisPct: basis,
        annualizedYieldPct: Number(annYieldPct.toFixed(1)),
        edgeScore: Number(Math.min(92, 68 + annYieldPct * 0.25 + Math.max(0, basis) * 8).toFixed(1)),
        reason: `[费率基差套利·收租] 8H资金费率 +${fr.toFixed(3)}% (年化 ${annYieldPct.toFixed(0)}%)${basis > 0 ? ` · 溢价基差 +${basis.toFixed(2)}%` : ''}，反向做空赚取正Carry`,
      });
    } else if (fr <= -0.015 && (a.rsi14 ?? 50) >= 28 && a.trendRegime !== 'STRONG_DOWN') {
      out.push({
        symbol: a.symbol,
        side: 'LONG',
        fundingRatePct: fr,
        basisPct: basis,
        annualizedYieldPct: Number(annYieldPct.toFixed(1)),
        edgeScore: Number(Math.min(92, 68 + annYieldPct * 0.25 + Math.max(0, -basis) * 8).toFixed(1)),
        reason: `[费率基差套利·收租] 8H负费率 ${fr.toFixed(3)}% (年化 ${annYieldPct.toFixed(0)}%)，做多吸纳空头贴水费率`,
      });
    }
  }
  return out.sort((a, b) => b.edgeScore - a.edgeScore);
}

/**
 * Rolling log-price cointegration / spread Z-score statistical arbitrage scanner.
 * Pairs strong positive correlation pairs whose log spread deviates beyond +-1.85 sigma.
 */
export function evaluateStatArbPairsSignals(
  market: GlobalMarketId,
  assets: GlobalMarketAssetFactor[]
): StatArbPairCandidate[] {
  const pairs = KNOWN_COINTEGRATED_PAIRS[market] ?? [];
  if (pairs.length === 0) return [];
  const assetMap = new Map(assets.map((a) => [a.symbol, a]));
  const candidates: StatArbPairCandidate[] = [];

  for (const [symA, symB] of pairs) {
    const a = assetMap.get(symA);
    const b = assetMap.get(symB);
    if (!a || !b || !a.dataHealthy || !b.dataHealthy) continue;
    const cA = (a.recentCloses ?? []).filter((v) => v > 0);
    const cB = (b.recentCloses ?? []).filter((v) => v > 0);
    const len = Math.min(28, cA.length, cB.length);
    if (len < 16) continue;

    const corr = computeReturnCorrelation(cA.slice(-len), cB.slice(-len));
    if (corr < 0.55) continue;

    const logA = cA.slice(-len).map((p) => Math.log(p));
    const logB = cB.slice(-len).map((p) => Math.log(p));
    const mA = logA.reduce((s, v) => s + v, 0) / len;
    const mB = logB.reduce((s, v) => s + v, 0) / len;
    let num = 0;
    let den = 0;
    for (let i = 0; i < len; i++) {
      num += (logA[i] - mA) * (logB[i] - mB);
      den += (logB[i] - mB) ** 2;
    }
    const beta = den > 1e-8 ? Math.max(0.25, Math.min(2.5, num / den)) : 1;
    const spreads = logA.map((la, i) => la - beta * logB[i]);
    const meanSp = spreads.reduce((s, v) => s + v, 0) / len;
    const varSp = spreads.reduce((s, v) => s + (v - meanSp) ** 2, 0) / Math.max(1, len - 1);
    const sdSp = Math.sqrt(Math.max(1e-10, varSp));
    const zLatest = (spreads[len - 1] - meanSp) / sdSp;

    if (Math.abs(zLatest) < 1.85) continue;

    // Estimate mean-reversion AR(1) speed on residual spread
    let arNum = 0;
    let arDen = 0;
    for (let i = 1; i < len; i++) {
      const ePrev = spreads[i - 1] - meanSp;
      const eCur = spreads[i] - meanSp;
      arNum += ePrev * eCur;
      arDen += ePrev * ePrev;
    }
    const phi = arDen > 1e-10 ? Math.max(0.2, Math.min(0.96, arNum / arDen)) : 0.85;
    const halfLifeBars = Number((-Math.LN2 / Math.log(phi)).toFixed(1));
    if (halfLifeBars > 25) continue;

    const aOvervalued = zLatest > 0;
    const longSymbol = aOvervalued ? symB : symA;
    const shortSymbol = aOvervalued ? symA : symB;
    const shortHedgeRatio = Number(
      Math.max(0.4, Math.min(2.5, aOvervalued ? 1 / beta : beta)).toFixed(3)
    );
    const expectedEdgeBps = Math.round(Math.min(350, Math.abs(zLatest) * sdSp * 10_000 * 0.55));

    candidates.push({
      market,
      longSymbol,
      shortSymbol,
      hedgeBeta: Number(beta.toFixed(2)),
      shortHedgeRatio,
      spreadZ: Number(zLatest.toFixed(2)),
      correlation: corr,
      halfLifeBars,
      expectedEdgeBps,
      reason: `[协整配对StatArb] ${symA}/${symB} 相关性 ${corr} · 价差Z=${zLatest.toFixed(2)}σ (半衰期 ${halfLifeBars}B)，多 ${longSymbol} 空 ${shortSymbol} (对冲比 1:${shortHedgeRatio})`,
    });
  }

  return candidates.sort((a, b) => Math.abs(b.spreadZ) - Math.abs(a.spreadZ));
}
