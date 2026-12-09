import {
  computeAdaptiveExitLevels,
  type InstitutionalAlphaReport,
} from '@/lib/quant-alpha-engine';
import type { PreTradeGateResult } from '@/lib/quant-guardrails';

export type PlainAttitudeBias = 'STRONG_LONG' | 'MILD_LONG' | 'NEUTRAL' | 'MILD_SHORT' | 'STRONG_SHORT';

export interface PlainReasonBadge {
  dimension: '趋势面' | '资金面' | '风控与情绪';
  tone: 'positive' | 'negative' | 'neutral';
  headline: string;
}

export interface PlainAssetVerdict {
  score: number | null;
  bias: PlainAttitudeBias;
  sideHint: 'LONG' | 'SHORT' | 'FLAT';
  verdictLabel: string;
  actionSummary: string;
  reasons: PlainReasonBadge[];
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  stopRiskPct: number | null;
  takeRewardPct: number | null;
  riskLevelLabel: '较低波动' | '中等波动' | '波动较大' | '--';
  winProbPct: number | null;
}

export interface PlainGateAdvice {
  canTrade: boolean;
  headline: string;
  detail: string | null;
}

export interface BuildPlainAssetVerdictInput {
  price: number;
  changePct?: number | null;
  rawScore?: number | null;
  sideBias?: 'LONG' | 'SHORT' | 'FLAT';
  alphaReport?: InstitutionalAlphaReport | null;
  rsi14?: number | null;
  atr14Pct?: number | null;
  mainNetYi?: number | null;
  fundingRatePct?: number | null;
  mlWinProbability?: number | null;
  dataHealthy?: boolean;
  isAShare?: boolean;
  leverage?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Translates institutional quant factor vectors and risk metrics into crisp,
 * honest plain-Chinese decision cards without ever inventing synthetic quotes.
 */
export function buildPlainAssetVerdict(
  input: BuildPlainAssetVerdictInput
): PlainAssetVerdict {
  const hasLivePrice = Number.isFinite(input.price) && input.price > 0;
  if (!hasLivePrice || input.dataHealthy === false) {
    return {
      score: null,
      bias: 'NEUTRAL',
      sideHint: 'FLAT',
      verdictLabel: '等待实时行情',
      actionSummary: '当前标的暂无有效实时成交价，暂不做多空方向判断。',
      reasons: [
        { dimension: '趋势面', tone: 'neutral', headline: '等待 K 线与报价同步' },
        { dimension: '资金面', tone: 'neutral', headline: '暂无最新资金统计' },
        { dimension: '风控与情绪', tone: 'neutral', headline: '行情未就绪，禁止盲买' },
      ],
      stopLossPrice: null,
      takeProfitPrice: null,
      stopRiskPct: null,
      takeRewardPct: null,
      riskLevelLabel: '--',
      winProbPct: null,
    };
  }

  const z = input.alphaReport?.compositeZ ?? 0;
  const derivedScore =
    typeof input.rawScore === 'number' && Number.isFinite(input.rawScore)
      ? Math.round(clamp(input.rawScore, 5, 98))
      : input.alphaReport
        ? Math.round(clamp(50 + z * 22, 10, 96))
        : null;

  const sideHint: 'LONG' | 'SHORT' | 'FLAT' =
    input.alphaReport?.directionBias ??
    input.sideBias ??
    (derivedScore !== null
      ? derivedScore >= 60
        ? 'LONG'
        : derivedScore <= 40
          ? 'SHORT'
          : 'FLAT'
      : 'FLAT');

  let bias: PlainAttitudeBias = 'NEUTRAL';
  let verdictLabel = '震荡观望';
  let actionSummary = '当前多空力量接近，建议先观察关键价位突破再出手。';

  if (sideHint === 'LONG') {
    if ((derivedScore ?? 65) >= 74 || z >= 0.85) {
      bias = 'STRONG_LONG';
      verdictLabel = '偏多 · 值得重点关注';
      actionSummary = input.isAShare
        ? '趋势与资金共振向上，可考虑分批低吸或关注突破节奏。'
        : '多头共振较强，可考虑顺势做多并挂好自适应止损保护。';
    } else {
      bias = 'MILD_LONG';
      verdictLabel = '温和偏多';
      actionSummary = input.isAShare
        ? '走势温和占优，适合轻仓试探并严格守住下方止损线。'
        : '短线偏多但力度中等，建议低倍分批顺势布局。';
    }
  } else if (sideHint === 'SHORT') {
    if ((derivedScore ?? 32) <= 28 || z <= -0.85) {
      bias = 'STRONG_SHORT';
      verdictLabel = input.isAShare ? '走弱 · 注意回避风险' : '偏空 · 注意下跌风险';
      actionSummary = input.isAShare
        ? 'A 股不支持直接做空，若已持有建议严格设止损或逢高减仓。'
        : '空头信号占优，可轻仓考虑反向对冲或先回避抄底。';
    } else {
      bias = 'MILD_SHORT';
      verdictLabel = input.isAShare ? '短线偏弱' : '温和偏空';
      actionSummary = input.isAShare
        ? '短期走势偏弱，新开多单建议多等企稳信号。'
        : '上攻动能略显不足，切勿重仓追高。';
    }
  }

  // Extract factor groups transparently if alphaReport is present
  const findFactorZ = (keys: string[]): number | null => {
    if (!input.alphaReport) return null;
    const matched = input.alphaReport.factors.filter((f) => keys.includes(f.key));
    if (matched.length === 0) return null;
    return matched.reduce((s, f) => s + f.zScore, 0) / matched.length;
  };

  const momZ = findFactorZ(['resMom5d', 'resMom20d', 'maDispersion', 'betaAdjMom']);
  const flowZ = findFactorZ(['flowContrarian', 'obiMicro', 'pvCorr']);
  const rsi = typeof input.rsi14 === 'number' && Number.isFinite(input.rsi14) ? input.rsi14 : null;
  const chg = typeof input.changePct === 'number' && Number.isFinite(input.changePct) ? input.changePct : null;

  // Reason 1: 趋势面
  let trendReason: PlainReasonBadge;
  if (momZ !== null) {
    if (momZ >= 0.45) {
      trendReason = { dimension: '趋势面', tone: 'positive', headline: '短中期均线偏强，趋势保持向上' };
    } else if (momZ <= -0.45) {
      trendReason = { dimension: '趋势面', tone: 'negative', headline: '均线承压偏弱，尚未完全止跌' };
    } else {
      trendReason = { dimension: '趋势面', tone: 'neutral', headline: '价格处于区间拉锯震荡中' };
    }
  } else if (chg !== null) {
    trendReason =
      chg >= 1.5
        ? { dimension: '趋势面', tone: 'positive', headline: `今日走强 +${chg.toFixed(2)}%，买盘活跃` }
        : chg <= -1.5
          ? { dimension: '趋势面', tone: 'negative', headline: `今日回落 ${chg.toFixed(2)}%，短线承压` }
          : { dimension: '趋势面', tone: 'neutral', headline: '日内涨跌温和，延续窄幅整理' };
  } else {
    trendReason = { dimension: '趋势面', tone: 'neutral', headline: '趋势方向暂未拉开明显差距' };
  }

  // Reason 2: 资金面
  let flowReason: PlainReasonBadge;
  if (typeof input.mainNetYi === 'number' && Number.isFinite(input.mainNetYi)) {
    if (input.mainNetYi >= 0.3) {
      flowReason = {
        dimension: '资金面',
        tone: 'positive',
        headline: `主力资金净流入 +${input.mainNetYi.toFixed(2)} 亿元`,
      };
    } else if (input.mainNetYi <= -0.3) {
      flowReason = {
        dimension: '资金面',
        tone: 'negative',
        headline: `主力资金净流出 ${input.mainNetYi.toFixed(2)} 亿元`,
      };
    } else {
      flowReason = { dimension: '资金面', tone: 'neutral', headline: '主力资金进出基本平衡' };
    }
  } else if (flowZ !== null) {
    if (flowZ >= 0.35) {
      flowReason = { dimension: '资金面', tone: 'positive', headline: '盘口主动买单占优，承接有力' };
    } else if (flowZ <= -0.35) {
      flowReason = { dimension: '资金面', tone: 'negative', headline: '上方抛压偏重，资金偏谨慎' };
    } else {
      flowReason = { dimension: '资金面', tone: 'neutral', headline: '买卖盘口力量大致均衡' };
    }
  } else if (typeof input.fundingRatePct === 'number' && Number.isFinite(input.fundingRatePct)) {
    if (input.fundingRatePct >= 0.03) {
      flowReason = { dimension: '资金面', tone: 'negative', headline: '多头拥挤度偏高，追高需防回踩' };
    } else if (input.fundingRatePct <= -0.02) {
      flowReason = { dimension: '资金面', tone: 'positive', headline: '空头费率偏负，存在轧空弹性' };
    } else {
      flowReason = { dimension: '资金面', tone: 'neutral', headline: '合约资金费率处于健康中性区' };
    }
  } else {
    flowReason = { dimension: '资金面', tone: 'neutral', headline: '量能常态波动，无异常出逃迹象' };
  }

  // Reason 3: 风控与情绪
  const atr =
    typeof input.atr14Pct === 'number' && Number.isFinite(input.atr14Pct) && input.atr14Pct > 0
      ? input.atr14Pct
      : null;
  let riskLevelLabel: PlainAssetVerdict['riskLevelLabel'] = '--';
  if (atr !== null) {
    riskLevelLabel = atr >= 4.5 ? '波动较大' : atr >= 2.2 ? '中等波动' : '较低波动';
  }

  let riskReason: PlainReasonBadge;
  if (rsi !== null && rsi >= 76) {
    riskReason = { dimension: '风控与情绪', tone: 'negative', headline: '短线偏热可能随时回踩，别盲目满仓追涨' };
  } else if (rsi !== null && rsi <= 26) {
    riskReason = { dimension: '风控与情绪', tone: 'positive', headline: '连续下跌进入超卖区，留意反弹修复机会' };
  } else if (atr !== null && atr >= 5.0) {
    riskReason = { dimension: '风控与情绪', tone: 'negative', headline: `近期日常振幅约 ${atr.toFixed(1)}%，建议轻仓配宽止损` };
  } else if (input.alphaReport && !input.alphaReport.passesTCA) {
    riskReason = { dimension: '风控与情绪', tone: 'neutral', headline: '预期收益与手续费接近，频繁换手不划算' };
  } else if (atr !== null) {
    riskReason = { dimension: '风控与情绪', tone: 'neutral', headline: `日常振幅约 ${atr.toFixed(1)}%（${riskLevelLabel}），适合按计划止损` };
  } else {
    riskReason = { dimension: '风控与情绪', tone: 'neutral', headline: '情绪平稳，可按风控规则分批执行' };
  }

  // Real exit levels using existing institutional exit calculator (only LONG/SHORT)
  const exitSide = sideHint === 'SHORT' && !input.isAShare ? 'SHORT' : 'LONG';
  const exits = computeAdaptiveExitLevels({
    entryPrice: input.price,
    side: exitSide,
    atr14Pct: atr ?? 2.4,
    leverage: input.isAShare ? 1 : Math.max(1, input.leverage ?? 2),
  });

  const stopRiskPct = Number((Math.abs((input.price - exits.stopLossPrice) / input.price) * 100).toFixed(1));
  const takeRewardPct = Number((Math.abs((exits.takeProfitPrice - input.price) / input.price) * 100).toFixed(1));
  const winProbPct =
    typeof input.mlWinProbability === 'number' && Number.isFinite(input.mlWinProbability)
      ? Math.round(clamp(input.mlWinProbability * 100, 5, 95))
      : null;

  return {
    score: derivedScore,
    bias,
    sideHint,
    verdictLabel,
    actionSummary,
    reasons: [trendReason, flowReason, riskReason],
    stopLossPrice: exits.stopLossPrice,
    takeProfitPrice: exits.takeProfitPrice,
    stopRiskPct,
    takeRewardPct,
    riskLevelLabel,
    winProbPct,
  };
}

/**
 * Translates institutional PreTradeGateResult & spot constraints into plain Chinese guidance.
 */
export function translatePreTradeGatePlain(input: {
  gate: PreTradeGateResult | null;
  hasActiveTicker: boolean;
  isClosingMode: boolean;
  availableCashRmb: number;
  estOrderRmb: number;
  isAShare: boolean;
  aSellableShares?: number;
  aTotalShares?: number;
}): PlainGateAdvice {
  if (!input.hasActiveTicker) {
    return {
      canTrade: false,
      headline: '请先在左侧选择一只标的',
      detail: '点选任意股票、ETF 或虚拟币后即可查看 AI 建议并下单。',
    };
  }

  if (input.isAShare && input.isClosingMode) {
    const sellable = input.aSellableShares ?? 0;
    const total = input.aTotalShares ?? 0;
    if (total <= 0) {
      return {
        canTrade: false,
        headline: '你当前还没有这只股票的持仓',
        detail: 'A 股无法直接融券裸卖空，请先买入或切换其他已持有标的。',
      };
    }
    if (sellable <= 0) {
      return {
        canTrade: false,
        headline: '今日买入受 T+1 限制，明天才能卖出',
        detail: `当前持有 ${total} 股，均在今日锁仓期内。`,
      };
    }
  }

  if (!input.isClosingMode && input.estOrderRmb > input.availableCashRmb + 1) {
    return {
      canTrade: false,
      headline: '可用余额不足',
      detail: `当前可用 ¥${Math.round(input.availableCashRmb).toLocaleString('zh-CN')}，建议降低仓位比例。`,
    };
  }

  if (input.gate && input.gate.verdict === 'NO_GO') {
    const firstBlocking = input.gate.checks.find((c) => c.status === 'BLOCK');
    const rawReason = input.gate.blockedReason ?? '';
    if (rawReason.includes('数据源') || rawReason.includes('Data')) {
      return {
        canTrade: false,
        headline: '行情尚未同步完成，暂时禁止盲买',
        detail: '请等待实时报价变绿后再点击下单。',
      };
    }
    if (rawReason.includes('当日') || rawReason.includes('回撤') || rawReason.includes('Drawdown')) {
      return {
        canTrade: false,
        headline: '触发今日风险熔断保护',
        detail: firstBlocking?.detail ?? '为防止连续亏损扩大，系统已暂时锁定开新仓（平仓不受限制）。',
      };
    }
    return {
      canTrade: false,
      headline: firstBlocking?.label ? `风控拦截：${firstBlocking.label}` : '当前暂不建议开新仓',
      detail: firstBlocking?.detail ?? rawReason,
    };
  }

  return {
    canTrade: true,
    headline: input.isClosingMode ? '持仓可正常卖出 / 平仓' : '资金与风控校验通过，可立即下单',
    detail: null,
  };
}

export interface AnalystRadarAxes {
  trend: number;
  flow: number;
  value: number;
  safety: number;
  catalyst: number;
}

export interface KeyPriceStructure {
  support20d: number;
  resistance20d: number;
  ma20: number;
  rangePositionPct: number;
  positionNote: string;
}

export interface AnalystIntelPacket {
  radar: AnalystRadarAxes;
  priceStructure: KeyPriceStructure | null;
  actionTag: {
    label: string;
    tone: 'long' | 'short' | 'hot' | 'value' | 'neutral';
  };
}

export interface ComputeAnalystIntelInput {
  price: number;
  changePct?: number | null;
  score?: number | null;
  sideBias?: 'LONG' | 'SHORT' | 'FLAT';
  bars?: { high: number; low: number; close: number; volume?: number }[];
  alphaReport?: InstitutionalAlphaReport | null;
  mainNetYi?: number | null;
  volumeRatio?: number | null;
  peTtm?: number | null;
  roePct?: number | null;
  rsi14?: number | null;
  atr14Pct?: number | null;
  fundingRatePct?: number | null;
  catalystCount?: number;
  bullCatalystCount?: number;
  bearCatalystCount?: number;
  isHot?: boolean;
  dataHealthy?: boolean;
}

/**
 * Derives 5-axis analyst radar scores, real 20D support/resistance range ruler,
 * and plain-Chinese action tags strictly from live market & OHLC data.
 */
export function computeAnalystIntelPacket(
  input: ComputeAnalystIntelInput
): AnalystIntelPacket | null {
  if (!Number.isFinite(input.price) || input.price <= 0 || input.dataHealthy === false) {
    return null;
  }

  const bars = Array.isArray(input.bars) ? input.bars : [];
  let priceStructure: KeyPriceStructure | null = null;
  if (bars.length >= 5) {
    const windowBars = bars.slice(-20);
    const low20 = Math.min(...windowBars.map((b) => b.low));
    const high20 = Math.max(...windowBars.map((b) => b.high));
    const ma20 = windowBars.reduce((s, b) => s + b.close, 0) / windowBars.length;
    const span = high20 - low20;
    const rangePct =
      span > 1e-9 ? Math.round(clamp(((input.price - low20) / span) * 100, 0, 100)) : 50;
    const positionNote =
      rangePct <= 25
        ? '贴近近20日低位支撑区，向下空间相对有限'
        : rangePct >= 82
          ? '逼近近20日前高压力带，短线追高需谨慎'
          : rangePct >= 55
            ? '处于20日强势中上沿，趋势延续结构良好'
            : '处于20日区间中下沿，等待放量突破信号';
    priceStructure = {
      support20d: low20,
      resistance20d: high20,
      ma20,
      rangePositionPct: rangePct,
      positionNote,
    };
  }

  // 1. Trend axis (0..100)
  const rawMomZ =
    input.alphaReport?.factors
      .filter((f) => ['resMom5d', 'resMom20d', 'maDispersion', 'betaAdjMom'].includes(f.key))
      .reduce((s, f, _, arr) => s + f.zScore / arr.length, 0) ?? null;
  const trendScore =
    rawMomZ !== null
      ? Math.round(clamp(55 + rawMomZ * 22, 10, 96))
      : typeof input.score === 'number'
        ? Math.round(clamp(input.score, 15, 95))
        : Math.round(clamp(50 + (input.changePct ?? 0) * 6, 15, 92));

  // 2. Flow / Liquidity support axis
  let flowScore = 50;
  if (typeof input.mainNetYi === 'number' && Number.isFinite(input.mainNetYi)) {
    flowScore = Math.round(clamp(52 + input.mainNetYi * 18, 12, 96));
  } else if (typeof input.volumeRatio === 'number' && Number.isFinite(input.volumeRatio)) {
    flowScore = Math.round(clamp(45 + (input.volumeRatio - 1) * 28, 15, 92));
  } else if (input.alphaReport) {
    const flowZ = input.alphaReport.factors
      .filter((f) => ['flowContrarian', 'obiMicro', 'pvCorr'].includes(f.key))
      .reduce((s, f, _, arr) => s + f.zScore / arr.length, 0);
    flowScore = Math.round(clamp(52 + flowZ * 20, 14, 95));
  }

  // 3. Valuation / Position性价比 axis
  let valueScore = 52;
  if (typeof input.peTtm === 'number' && Number.isFinite(input.peTtm) && input.peTtm > 0) {
    const roeBonus = typeof input.roePct === 'number' ? clamp((input.roePct - 10) * 1.4, -10, 22) : 0;
    const peScore = input.peTtm <= 18 ? 76 : input.peTtm <= 35 ? 60 : input.peTtm <= 65 ? 44 : 28;
    valueScore = Math.round(clamp(peScore + roeBonus, 15, 95));
  } else if (priceStructure) {
    // Low percentile + healthy RSI scores higher for value hunters
    valueScore = Math.round(clamp(82 - priceStructure.rangePositionPct * 0.45, 20, 90));
  } else if (typeof input.rsi14 === 'number' && Number.isFinite(input.rsi14)) {
    valueScore = Math.round(clamp(85 - input.rsi14 * 0.55, 18, 92));
  }

  // 4. Volatility safety axis (lower ATR = calmer / safer score)
  const atr = typeof input.atr14Pct === 'number' && Number.isFinite(input.atr14Pct) ? input.atr14Pct : 2.6;
  const safetyScore = Math.round(clamp(88 - atr * 7.5, 18, 94));

  // 5. Catalyst / Event heat axis
  const bullCat = input.bullCatalystCount ?? 0;
  const bearCat = input.bearCatalystCount ?? 0;
  const totalCat = input.catalystCount ?? bullCat + bearCat;
  const catalystScore =
    totalCat > 0
      ? Math.round(clamp(54 + bullCat * 16 - bearCat * 14, 15, 96))
      : input.isHot
        ? 74
        : 48;

  // Analyst practical badge
  let actionTag: AnalystIntelPacket['actionTag'] = { label: '观察等待', tone: 'neutral' };
  if ((input.mainNetYi ?? 0) >= 0.5 || flowScore >= 72) {
    actionTag = { label: '主力扫货', tone: 'long' };
  } else if (input.isHot && (input.changePct ?? 0) >= 1.5) {
    actionTag = { label: '放量突破', tone: 'hot' };
  } else if (
    (typeof input.rsi14 === 'number' && input.rsi14 <= 34) ||
    (valueScore >= 70 && priceStructure && priceStructure.rangePositionPct <= 30)
  ) {
    actionTag = { label: '低位修复', tone: 'value' };
  } else if (input.sideBias === 'LONG' && (input.score ?? 50) >= 65) {
    actionTag = { label: '趋势偏多', tone: 'long' };
  } else if (input.sideBias === 'SHORT' || (input.changePct ?? 0) <= -3) {
    actionTag = { label: '抛压警示', tone: 'short' };
  }

  return {
    radar: {
      trend: trendScore,
      flow: flowScore,
      value: valueScore,
      safety: safetyScore,
      catalyst: catalystScore,
    },
    priceStructure,
    actionTag,
  };
}

export interface PortfolioConcentrationAdvice {
  status: 'HEALTHY' | 'WARN' | 'ALERT';
  headline: string;
  topSectorLabel: string | null;
  topSectorPct: number;
  cashRatioPct: number;
}

/**
 * Checks open portfolio concentration across sectors/symbols and available cash ratio.
 */
export function computePortfolioConcentrationAdvice(input: {
  totalEquityRmb: number;
  cashRmb: number;
  holdings: { symbol: string; sector: string; notionalRmb: number }[];
  candidateSector?: string | null;
}): PortfolioConcentrationAdvice {
  const safeEquity = Math.max(1, input.totalEquityRmb);
  const cashRatioPct = Math.round(clamp((input.cashRmb / safeEquity) * 100, 0, 100));
  if (input.holdings.length === 0) {
    return {
      status: 'HEALTHY',
      headline: `空仓蓄力中，可用现金 ${cashRatioPct}%，可安心挑选优质机会`,
      topSectorLabel: null,
      topSectorPct: 0,
      cashRatioPct,
    };
  }

  const sectorTotals = new Map<string, number>();
  for (const h of input.holdings) {
    const sec = (h.sector || '未分类').trim();
    sectorTotals.set(sec, (sectorTotals.get(sec) ?? 0) + Math.abs(h.notionalRmb));
  }
  let topSectorLabel: string | null = null;
  let topNotional = 0;
  for (const [sec, amt] of sectorTotals.entries()) {
    if (amt > topNotional) {
      topNotional = amt;
      topSectorLabel = sec;
    }
  }
  const topSectorPct = Math.round(clamp((topNotional / safeEquity) * 100, 0, 100));
  const candidateMatchesTop =
    Boolean(input.candidateSector && topSectorLabel && input.candidateSector === topSectorLabel);

  if (topSectorPct >= 55 || (candidateMatchesTop && topSectorPct >= 38)) {
    return {
      status: 'ALERT',
      headline: `注意分散：「${topSectorLabel}」同类仓位已占 ${topSectorPct}%，谨防板块一起回撤`,
      topSectorLabel,
      topSectorPct,
      cashRatioPct,
    };
  }
  if (cashRatioPct <= 18) {
    return {
      status: 'WARN',
      headline: `仓位偏重：现金仅剩 ${cashRatioPct}%，加仓前建议先设好止损线`,
      topSectorLabel,
      topSectorPct,
      cashRatioPct,
    };
  }
  return {
    status: 'HEALTHY',
    headline: `仓位结构健康（现金储备 ${cashRatioPct}%${
      topSectorLabel ? ` · 最大板块「${topSectorLabel}」占 ${topSectorPct}%` : ''
    }）`,
    topSectorLabel,
    topSectorPct,
    cashRatioPct,
  };
}

export function computeMarketTemperatureGauge(input: {
  isAShare: boolean;
  upCount?: number;
  downCount?: number;
  limitUpCount?: number;
  limitDownCount?: number;
  scanLongCount?: number;
  scanShortCount?: number;
}): { score: number | null; label: string; subLabel: string } {
  if (
    input.isAShare &&
    typeof input.upCount === 'number' &&
    typeof input.downCount === 'number' &&
    input.upCount + input.downCount > 0
  ) {
    const total = input.upCount + input.downCount;
    const advPct = (input.upCount / total) * 100;
    const lu = input.limitUpCount ?? 0;
    const ld = input.limitDownCount ?? 0;
    const limitAdj = Math.max(-12, Math.min(12, (lu - ld) * 0.18));
    const score = Math.round(clamp(advPct + limitAdj, 5, 96));
    const label =
      score >= 68
        ? '多头升温'
        : score >= 52
          ? '偏暖活跃'
          : score >= 36
            ? '震荡分化'
            : '冰点谨慎';
    return {
      score,
      label,
      subLabel: `全市场 ${Math.round(advPct)}% 上涨`,
    };
  }

  const sl = input.scanLongCount ?? 0;
  const ss = input.scanShortCount ?? 0;
  if (sl + ss > 0) {
    const score = Math.round(clamp((sl / (sl + ss)) * 100, 10, 92));
    const label = score >= 62 ? '偏强多头' : score <= 38 ? '偏空警戒' : '多空均衡';
    return {
      score,
      label,
      subLabel: `多 ${sl} vs 空 ${ss}`,
    };
  }

  return { score: null, label: '等待同步', subLabel: '暂无广度样本' };
}

export interface VolatilityConePath {
  id: string;
  label: string;
  zMult: number;
  points: number[];
}

export interface RealVolatilityConeResult {
  anchorPrice: number;
  sampleSize: number;
  dailyDriftPct: number;
  dailyVolPct: number;
  annualVolPct: number;
  upProbPct: number;
  horizonSteps: number;
  upper2Sigma: number[];
  upper1Sigma: number[];
  medianPath: number[];
  lower1Sigma: number[];
  lower2Sigma: number[];
  rays: VolatilityConePath[];
  target7dLow: number;
  target7dHigh: number;
  target7dMid: number;
}

/**
 * Normal CDF approximation (Abramowitz & Stegun) for deterministic directional drift probability.
 */
function standardNormalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/**
 * Computes a deterministic multi-horizon Price Path Trajectory Cone from real K-line closes.
 * Returns null honestly when fewer than 10 valid K-line bars exist or price is invalid.
 */
export function computeRealVolatilityCone(input: {
  bars: { close: number }[];
  anchorPrice?: number | null;
  horizonSteps?: number;
}): RealVolatilityConeResult | null {
  const validCloses = input.bars
    .map((b) => b.close)
    .filter((c) => typeof c === 'number' && Number.isFinite(c) && c > 0);
  if (validCloses.length < 10) return null;

  const tail = validCloses.slice(-31);
  const anchorPrice =
    typeof input.anchorPrice === 'number' && Number.isFinite(input.anchorPrice) && input.anchorPrice > 0
      ? input.anchorPrice
      : tail[tail.length - 1];
  if (!Number.isFinite(anchorPrice) || anchorPrice <= 0) return null;

  const logRets: number[] = [];
  for (let i = 1; i < tail.length; i += 1) {
    const r = Math.log(tail[i] / tail[i - 1]);
    if (Number.isFinite(r)) logRets.push(clamp(r, -0.25, 0.25));
  }
  if (logRets.length < 8) return null;

  const meanLog = logRets.reduce((s, r) => s + r, 0) / logRets.length;
  const variance =
    logRets.reduce((s, r) => s + (r - meanLog) * (r - meanLog), 0) /
    Math.max(1, logRets.length - 1);
  const dailySigma = Math.max(0.0025, Math.sqrt(Math.max(0, variance)));
  const horizonSteps = Math.max(4, Math.min(14, input.horizonSteps ?? 7));

  const projectAt = (t: number, zMult: number): number => {
    if (t === 0) return anchorPrice;
    const projected = anchorPrice * Math.exp(meanLog * t + zMult * dailySigma * Math.sqrt(t));
    return Number(projected.toFixed(4));
  };

  const buildCurve = (zMult: number): number[] =>
    Array.from({ length: horizonSteps + 1 }, (_, t) => projectAt(t, zMult));

  const upper2Sigma = buildCurve(2);
  const upper1Sigma = buildCurve(1);
  const medianPath = buildCurve(0);
  const lower1Sigma = buildCurve(-1);
  const lower2Sigma = buildCurve(-2);

  const rays: VolatilityConePath[] = [
    { id: 'p97', label: '+1.95σ 极端上沿', zMult: 1.95, points: buildCurve(1.95) },
    { id: 'p94', label: '+1.60σ 加速突破', zMult: 1.6, points: buildCurve(1.6) },
    { id: 'p90', label: '+1.25σ 强趋势', zMult: 1.25, points: buildCurve(1.25) },
    { id: 'p80', label: '+0.90σ 多头推进', zMult: 0.9, points: buildCurve(0.9) },
    { id: 'p68', label: '+0.50σ 温和上沿', zMult: 0.5, points: buildCurve(0.5) },
    { id: 'p50', label: '预期中枢', zMult: 0.15, points: buildCurve(0.15) },
    { id: 'p40', label: '-0.25σ 震荡下沿', zMult: -0.25, points: buildCurve(-0.25) },
    { id: 'p32', label: '-0.65σ 回踩通道', zMult: -0.65, points: buildCurve(-0.65) },
    { id: 'p20', label: '-1.05σ 弱势支撑', zMult: -1.05, points: buildCurve(-1.05) },
    { id: 'p10', label: '-1.45σ 防守警示', zMult: -1.45, points: buildCurve(-1.45) },
    { id: 'p03', label: '-1.85σ 尾部防守', zMult: -1.85, points: buildCurve(-1.85) },
  ];

  // Blend empirical positive-return share and drift/vol Z probability
  const posShare = logRets.filter((r) => r > 0).length / logRets.length;
  const driftProb = standardNormalCdf((meanLog * Math.sqrt(horizonSteps)) / dailySigma);
  const upProbPct = Math.round(clamp((posShare * 0.45 + driftProb * 0.55) * 100, 12, 88));

  return {
    anchorPrice,
    sampleSize: logRets.length + 1,
    dailyDriftPct: Number((meanLog * 100).toFixed(2)),
    dailyVolPct: Number((dailySigma * 100).toFixed(2)),
    annualVolPct: Number((dailySigma * Math.sqrt(252) * 100).toFixed(1)),
    upProbPct,
    horizonSteps,
    upper2Sigma,
    upper1Sigma,
    medianPath,
    lower1Sigma,
    lower2Sigma,
    rays,
    target7dLow: lower1Sigma[horizonSteps],
    target7dHigh: upper1Sigma[horizonSteps],
    target7dMid: medianPath[horizonSteps],
  };
}

export interface SignalEquilibriumTriangleResult {
  flowScore: number;
  trendScore: number;
  riskScore: number;
  convictionScore: number;
  dominantAxis: '资金主导' | '趋势主导' | '风控优选' | '三轴均衡';
  /** Normalized coordinate (0..1) inside the SVG viewBox proportional to equilateral triangle vertices */
  normX: number;
  normY: number;
}

/**
 * Computes barycentric equilibrium coordinates inside a 3-vertex Signal Decider Triangle:
 * Top (0.50, 0.14) = 资金流 (Capital Flow)
 * Bottom-Left (0.14, 0.84) = 趋势动能 (Trend Momentum)
 * Bottom-Right (0.86, 0.84) = 风控赔率 (Risk / Expectancy)
 */
export function computeSignalEquilibriumTriangle(input: {
  flowScore: number;
  trendScore: number;
  riskScore: number;
}): SignalEquilibriumTriangleResult {
  const f = Math.round(clamp(Number.isFinite(input.flowScore) ? input.flowScore : 50, 0, 100));
  const t = Math.round(clamp(Number.isFinite(input.trendScore) ? input.trendScore : 50, 0, 100));
  const r = Math.round(clamp(Number.isFinite(input.riskScore) ? input.riskScore : 50, 0, 100));

  // Add slight smoothing floor so balanced signals settle cleanly in centroid
  const wf = f + 12;
  const wt = t + 12;
  const wr = r + 12;
  const wSum = wf + wt + wr;

  const pFlow = { x: 0.5, y: 0.14 };
  const pTrend = { x: 0.14, y: 0.84 };
  const pRisk = { x: 0.86, y: 0.84 };

  const normX = (wf * pFlow.x + wt * pTrend.x + wr * pRisk.x) / wSum;
  const normY = (wf * pFlow.y + wt * pTrend.y + wr * pRisk.y) / wSum;
  const convictionScore = Math.round(f * 0.36 + t * 0.34 + r * 0.3);

  const maxAxis = Math.max(f, t, r);
  const minAxis = Math.min(f, t, r);
  let dominantAxis: SignalEquilibriumTriangleResult['dominantAxis'] = '三轴均衡';
  if (maxAxis - minAxis >= 10) {
    if (f >= t && f >= r) dominantAxis = '资金主导';
    else if (t >= f && t >= r) dominantAxis = '趋势主导';
    else dominantAxis = '风控优选';
  }

  return {
    flowScore: f,
    trendScore: t,
    riskScore: r,
    convictionScore,
    dominantAxis,
    normX: Number(normX.toFixed(4)),
    normY: Number(normY.toFixed(4)),
  };
}
