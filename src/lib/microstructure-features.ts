/**
 * Real-Time L2 Orderbook & Tick Tape Microstructure Feature Extractor.
 * Strictly zero synthetic fabrication: returns available=false when only technical ladder exists.
 */

export interface MicrostructureBookLevel {
  price: number;
  size: number;
}

export interface MicrostructureTick {
  price: number;
  size: number;
  side: 'BUY' | 'SELL' | 'NEUTRAL';
  isWhale?: boolean;
}

export interface MicrostructureFeatureSnapshot {
  available: boolean;
  /** Depth-weighted 5-level Orderbook Imbalance in [-1, +1] */
  obi5: number | null;
  /** Active Buy vs Sell Cumulative Volume Delta ratio in [-1, +1] */
  cvdRatio: number | null;
  /** Live Best Ask - Best Bid spread in bps */
  spreadBps: number | null;
  /** Whale aggressive buy-sell imbalance in [-1, +1] */
  whaleAggression: number | null;
  /** Combined microstructure directional signal in [-1, +1] */
  microAlphaSignal: number | null;
  /** Volume-Synchronized Probability of Informed Trading (VPIN) proxy in [0, 1] */
  vpin: number | null;
  /** Adverse selection risk score in [0, 100] */
  adverseSelectionRisk: number | null;
  /** Dominant aggressive sweep side when order flow is directional */
  toxicFlowSide: 'BUY_SWEEP' | 'SELL_SWEEP' | 'BALANCED' | null;
  bid1Price: number | null;
  ask1Price: number | null;
}

export function extractMicrostructureFeatures(params: {
  mode: 'LIVE_BOOK' | 'TECH_LADDER';
  bids: MicrostructureBookLevel[];
  asks: MicrostructureBookLevel[];
  trades: MicrostructureTick[];
}): MicrostructureFeatureSnapshot {
  if (params.mode !== 'LIVE_BOOK') {
    return {
      available: false,
      obi5: null,
      cvdRatio: null,
      spreadBps: null,
      whaleAggression: null,
      microAlphaSignal: null,
      vpin: null,
      adverseSelectionRisk: null,
      toxicFlowSide: null,
      bid1Price: null,
      ask1Price: null,
    };
  }

  // Bids sorted highest -> lowest (Bid1 at index 0); asks sorted highest -> lowest (Ask1 at last index)
  const validBids = params.bids.filter((b) => Number.isFinite(b.price) && b.price > 0 && b.size >= 0);
  const validAsks = params.asks
    .filter((a) => Number.isFinite(a.price) && a.price > 0 && a.size >= 0)
    .slice()
    .sort((a, b) => a.price - b.price); // Ask1 first

  const bid1Price = validBids[0]?.price ?? null;
  const ask1Price = validAsks[0]?.price ?? null;

  let spreadBps: number | null = null;
  if (bid1Price && ask1Price && ask1Price >= bid1Price) {
    const mid = (bid1Price + ask1Price) / 2;
    if (mid > 0) {
      spreadBps = Number((((ask1Price - bid1Price) / mid) * 10000).toFixed(2));
    }
  }

  // Weighted 5-level OBI (weight w_k = 1 / k so top-of-book matters most)
  const levels = Math.min(5, Math.max(validBids.length, validAsks.length));
  let wBid = 0;
  let wAsk = 0;
  for (let k = 0; k < levels; k++) {
    const w = 1 / (k + 1);
    wBid += (validBids[k]?.size ?? 0) * w;
    wAsk += (validAsks[k]?.size ?? 0) * w;
  }
  const obi5 =
    wBid + wAsk > 0 ? Number(Math.max(-1, Math.min(1, (wBid - wAsk) / (wBid + wAsk))).toFixed(4)) : null;

  // Tick Tape CVD & Whale Aggression
  let buyVol = 0;
  let sellVol = 0;
  let whaleBuy = 0;
  let whaleSell = 0;
  for (const t of params.trades) {
    const sz = Number.isFinite(t.size) && t.size > 0 ? t.size : 0;
    if (sz <= 0) continue;
    if (t.side === 'BUY') {
      buyVol += sz;
      if (t.isWhale) whaleBuy += sz;
    } else if (t.side === 'SELL') {
      sellVol += sz;
      if (t.isWhale) whaleSell += sz;
    }
  }

  const cvdRatio =
    buyVol + sellVol > 0
      ? Number(Math.max(-1, Math.min(1, (buyVol - sellVol) / (buyVol + sellVol))).toFixed(4))
      : null;
  const whaleAggression =
    whaleBuy + whaleSell > 0
      ? Number(Math.max(-1, Math.min(1, (whaleBuy - whaleSell) / (whaleBuy + whaleSell))).toFixed(4))
      : null;

  let weightedSig = 0;
  let weightSum = 0;
  if (obi5 !== null) {
    weightedSig += obi5 * 0.45;
    weightSum += 0.45;
  }
  if (cvdRatio !== null) {
    weightedSig += cvdRatio * 0.35;
    weightSum += 0.35;
  }
  if (whaleAggression !== null) {
    weightedSig += whaleAggression * 0.2;
    weightSum += 0.2;
  }
  const microAlphaSignal =
    weightSum > 0 ? Number(Math.max(-1, Math.min(1, weightedSig / weightSum)).toFixed(4)) : null;

  // Volume-Bucketed VPIN (strictly computed only when >= 6 real directional ticks exist)
  const directionalTicks = params.trades.filter(
    (t) => Number.isFinite(t.size) && t.size > 0 && (t.side === 'BUY' || t.side === 'SELL')
  );
  let vpin: number | null = null;
  let adverseSelectionRisk: number | null = null;
  let toxicFlowSide: 'BUY_SWEEP' | 'SELL_SWEEP' | 'BALANCED' | null = null;

  if (directionalTicks.length >= 6 && buyVol + sellVol > 0) {
    const numBuckets = Math.min(5, Math.max(2, Math.floor(directionalTicks.length / 2)));
    const bucketTargetVol = (buyVol + sellVol) / numBuckets;
    let curBuy = 0;
    let curSell = 0;
    let curVol = 0;
    let imbalanceSum = 0;
    let completedBuckets = 0;

    for (const t of directionalTicks) {
      let rem = t.size;
      while (rem > 1e-9 && completedBuckets < numBuckets) {
        const space = Math.max(1e-9, bucketTargetVol - curVol);
        const take = Math.min(rem, space);
        if (t.side === 'BUY') curBuy += take;
        else curSell += take;
        curVol += take;
        rem -= take;
        if (curVol >= bucketTargetVol - 1e-6) {
          imbalanceSum += Math.abs(curBuy - curSell) / Math.max(1e-9, curBuy + curSell);
          completedBuckets++;
          curBuy = 0;
          curSell = 0;
          curVol = 0;
        }
      }
    }
    if (curVol > bucketTargetVol * 0.25 && completedBuckets < numBuckets) {
      imbalanceSum += Math.abs(curBuy - curSell) / Math.max(1e-9, curBuy + curSell);
      completedBuckets++;
    }
    if (completedBuckets > 0) {
      vpin = Number(Math.max(0, Math.min(1, imbalanceSum / completedBuckets)).toFixed(4));
      const spreadPenalty = spreadBps !== null ? Math.min(25, spreadBps * 0.8) : 0;
      adverseSelectionRisk = Math.round(Math.max(0, Math.min(100, vpin * 75 + spreadPenalty)));
      const netFlowRatio = (buyVol - sellVol) / (buyVol + sellVol);
      toxicFlowSide =
        netFlowRatio >= 0.35 ? 'BUY_SWEEP' : netFlowRatio <= -0.35 ? 'SELL_SWEEP' : 'BALANCED';
    }
  }

  return {
    available: obi5 !== null || cvdRatio !== null,
    obi5,
    cvdRatio,
    spreadBps,
    whaleAggression,
    microAlphaSignal,
    vpin,
    adverseSelectionRisk,
    toxicFlowSide,
    bid1Price,
    ask1Price,
  };
}
