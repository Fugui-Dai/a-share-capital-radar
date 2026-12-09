/**
 * A-Share & Multi-Market Main-Force / Quant Tactics Detector & 3-Second Decision Engine.
 * Pure, browser-and-server-safe deterministic module built strictly from real market telemetry
 * (OHLCV bars, five-level orderbook imbalance, main-force capital flow, intraday alerts,
 * market breadth, and catalysts). Never fabricates synthetic quotes.
 */

export type MarketTacticId =
  | 'LURE_DISTRIBUTION'
  | 'SUPPRESS_ACCUMULATE'
  | 'SHAKEOUT_WASH'
  | 'CHURN_DUMP'
  | 'QUANT_SPIKE_FADE'
  | 'SELL_THE_NEWS'
  | 'LATE_RAID'
  | 'MAIN_FORCE_TREND'
  | 'NEUTRAL_RANGE';

export type TacticTone = 'danger' | 'opportunity' | 'caution' | 'trend' | 'neutral';

export interface TacticEncyclopediaItem {
  id: Exclude<MarketTacticId, 'NEUTRAL_RANGE'>;
  name: string;
  shortTag: string;
  tone: TacticTone;
  orderbookSign: string;
  klineSign: string;
  whyRetailFalls: string;
  counterMove: string;
}

export const TACTICS_ENCYCLOPEDIA: TacticEncyclopediaItem[] = [
  {
    id: 'LURE_DISTRIBUTION',
    name: '拉高诱多派发',
    shortTag: '诱多出货',
    tone: 'danger',
    orderbookSign: '股价急拉翻红，但主力超大单/大单持续净流出，买盘多为散户跟风单',
    klineSign: '高位（20日区间 > 80%）放量冲高回落或长上影线',
    whyRetailFalls: '看到分时直线拉升怕踏空，追在日内最高点接了主力派发筹码',
    counterMove: '严禁追高！持仓者趁盘中拉升分批高抛落袋，空仓者管住手',
  },
  {
    id: 'SUPPRESS_ACCUMULATE',
    name: '低位压盘暗吸',
    shortTag: '压盘吸筹',
    tone: 'opportunity',
    orderbookSign: '卖一至卖五频繁挂出吓人大单压盘（委比偏负），但主力资金逆势持续净流入',
    klineSign: '处于 20 日相对低位（< 35%），股价横盘微跌、缩量抗跌不破前低',
    whyRetailFalls: '看到上方大压单以为涨不动了，失去耐心在起爆前夜割肉交出筹码',
    counterMove: '主力在吓唬散户交筹码，可沿 20 日支撑位分批低吸潜伏，破支撑再止损',
  },
  {
    id: 'SHAKEOUT_WASH',
    name: '假摔挖坑洗盘',
    shortTag: '挖坑洗盘',
    tone: 'opportunity',
    orderbookSign: '盘中快速砸盘制造恐慌，但砸盘量能萎缩，低位迅速出现大单承接回补',
    klineSign: '长下影线（下影占比 > 40%），回踩均线或前低未有效跌破',
    whyRetailFalls: '盘中急跌触发情绪恐慌，一刀割在日内地板价',
    counterMove: '不破关键支撑不盲目杀跌，等放量企稳或反包分时均线时低吸',
  },
  {
    id: 'CHURN_DUMP',
    name: '对倒放量出货',
    shortTag: '放量滞涨',
    tone: 'danger',
    orderbookSign: '成交额与量比突然放大（> 2.2x），但股价滞涨甚至收阴，主力净流明显为负',
    klineSign: '巨量阴线或放量十字星，换手率飙升但收盘推不动价格',
    whyRetailFalls: '误把「放量」当成「资金抢筹启动」，忽略了放量不涨背后的筹码交换',
    counterMove: '典型对倒派发信号，反抽即是离场机会，严禁越跌越补仓',
  },
  {
    id: 'QUANT_SPIKE_FADE',
    name: '量化脉冲一日游',
    shortTag: '量化抽血',
    tone: 'caution',
    orderbookSign: '异动频繁触发「火箭发射」后迅速撤单回落，高点回撤 > 2.5%，无持续锁仓买盘',
    klineSign: '分时呈尖刺脉冲「心电图」，冲高回落留长上影',
    whyRetailFalls: '被量化高频点火算法触发的涨幅榜吸引，打板/半路追进瞬间被砸',
    counterMove: '量化电风扇轮动绝不追第一波脉冲，只看回踩承接或直接放弃',
  },
  {
    id: 'SELL_THE_NEWS',
    name: '借利好兑现出货',
    shortTag: '利好兑现',
    tone: 'danger',
    orderbookSign: '刚出业绩预增/重大合同等利好，竞价大幅高开但开盘主力资金迅速净流出',
    klineSign: '高开低走大阴线，收盘低于开盘价且放量',
    whyRetailFalls: '看到昨晚重磅利好开盘无脑市价追进，正好接住潜伏资金的兑现盘',
    counterMove: '明牌利好高开绝不竞价追高，观察 2~3 日回踩承接后再做二次判断',
  },
  {
    id: 'LATE_RAID',
    name: '尾盘偷袭做线',
    shortTag: '尾盘偷袭',
    tone: 'caution',
    orderbookSign: '全天横盘低迷、资金平淡，14:30 后突然用较少资金脉冲拉升做漂亮收盘价',
    klineSign: '日内前 3.5 小时缩量，尾盘 30 分钟放量直线拉起',
    whyRetailFalls: '收盘前看到 K 线形态漂亮跟风买入，次日早盘直接低开闷杀',
    counterMove: '弱市尾盘偷袭多为诱多出货，等次日开盘竞价与前 15 分钟承接确认',
  },
  {
    id: 'MAIN_FORCE_TREND',
    name: '主力锁仓主升',
    shortTag: '锁仓主升',
    tone: 'trend',
    orderbookSign: '主力资金稳步净流入，买盘托单扎实，换手良性不过热',
    klineSign: '站稳 5/20 日均线，沿均线温和放量推升（涨幅 +1% ~ +5.5%）',
    whyRetailFalls: '涨一点就拿不住早早卖飞，或者涨飞了高位才敢追',
    counterMove: '沿 5 日均线顺势持有吃鱼身，回踩均线低吸，有效跌破止损线果断止盈',
  },
];

export interface StockTacticInput {
  price: number;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  prevClose?: number | null;
  changePct: number;
  rangePositionPct?: number | null; // 0..100 within 20D range
  mainNetYi?: number | null;
  volumeRatio?: number | null;
  orderbookImbalancePct?: number | null; // -100..+100 (bid - ask)/(bid + ask)
  hasBullishCatalyst?: boolean;
  hasSpikeAlert?: boolean;
  isLateSession?: boolean;
  aboveMa20?: boolean;
}

export interface DetectedStockTactic {
  id: MarketTacticId;
  name: string;
  shortTag: string;
  tone: TacticTone;
  evidence: string;
  counterMove: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
}

export function detectStockTactics(input: StockTacticInput): DetectedStockTactic {
  const {
    price,
    open = null,
    high = null,
    low = null,
    changePct,
    rangePositionPct = null,
    mainNetYi = null,
    volumeRatio = null,
    orderbookImbalancePct = null,
    hasBullishCatalyst = false,
    hasSpikeAlert = false,
    isLateSession = false,
    aboveMa20 = false,
  } = input;

  const dayRange =
    typeof high === 'number' && typeof low === 'number' && high > low ? high - low : 0;
  const bodyTop = typeof open === 'number' ? Math.max(open, price) : price;
  const bodyBot = typeof open === 'number' ? Math.min(open, price) : price;
  const upperShadowRatio =
    dayRange > 0 && typeof high === 'number' ? (high - bodyTop) / dayRange : 0;
  const lowerShadowRatio =
    dayRange > 0 && typeof low === 'number' ? (bodyBot - low) / dayRange : 0;
  const pullbackFromHighPct =
    typeof high === 'number' && high > 0 && price > 0 ? ((high - price) / high) * 100 : 0;

  // 1. Sell the news (利好兑现高开低走)
  if (
    hasBullishCatalyst &&
    typeof open === 'number' &&
    price < open * 0.992 &&
    (mainNetYi === null || mainNetYi < -0.1)
  ) {
    return {
      id: 'SELL_THE_NEWS',
      name: '借利好兑现出货',
      shortTag: '利好兑现',
      tone: 'danger',
      evidence: `利好落地但高开低走（现价低于开盘 ${(((open - price) / open) * 100).toFixed(1)}%${
        mainNetYi !== null ? `，主力净流 ${mainNetYi.toFixed(2)}亿` : ''
      }）`,
      counterMove: '明牌利好高开低走勿接飞刀，等 2~3 日回踩企稳再观察',
      confidence: 'HIGH',
    };
  }

  // 2. Lure & Distribution (拉高诱多派发)
  if (
    (changePct >= 2.5 && typeof mainNetYi === 'number' && mainNetYi <= -0.25) ||
    (typeof rangePositionPct === 'number' &&
      rangePositionPct >= 80 &&
      upperShadowRatio >= 0.42 &&
      typeof mainNetYi === 'number' &&
      mainNetYi < 0)
  ) {
    return {
      id: 'LURE_DISTRIBUTION',
      name: '拉高诱多派发',
      shortTag: '诱多出货',
      tone: 'danger',
      evidence: `涨幅 ${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%，但主力净流出 ${
        mainNetYi !== null ? `${mainNetYi.toFixed(2)}亿` : '明显'
      }${rangePositionPct !== null ? `（20日区间 ${Math.round(rangePositionPct)}% 高位）` : ''}`,
      counterMove: '严禁追高接盘！持仓者逢冲高分批落袋',
      confidence: 'HIGH',
    };
  }

  // 3. Churn & Dump (对倒放量出货)
  if (
    typeof volumeRatio === 'number' &&
    volumeRatio >= 2.2 &&
    changePct <= 1.5 &&
    typeof mainNetYi === 'number' &&
    mainNetYi <= -0.2
  ) {
    return {
      id: 'CHURN_DUMP',
      name: '对倒放量出货',
      shortTag: '放量滞涨',
      tone: 'danger',
      evidence: `量比飙升至 ${volumeRatio.toFixed(1)}x 但涨幅仅 ${changePct.toFixed(2)}%，主力净流出 ${mainNetYi.toFixed(2)}亿`,
      counterMove: '典型放量滞涨派发，反抽即减仓，严禁越跌越补',
      confidence: 'HIGH',
    };
  }

  // 4. Quant Spike & Fade (量化脉冲一日游)
  if (hasSpikeAlert && pullbackFromHighPct >= 2.5) {
    return {
      id: 'QUANT_SPIKE_FADE',
      name: '量化脉冲一日游',
      shortTag: '量化抽血',
      tone: 'caution',
      evidence: `触发盘中脉冲异动后快速回落 ${pullbackFromHighPct.toFixed(1)}%，上方承接不足`,
      counterMove: '高频脉冲绝不追首波，防止成为量化 T+0 对手盘',
      confidence: 'HIGH',
    };
  }

  // 5. Low-level Suppress & Accumulate (低位压盘暗吸)
  if (
    typeof rangePositionPct === 'number' &&
    rangePositionPct <= 38 &&
    changePct >= -3.0 &&
    changePct <= 2.0 &&
    typeof mainNetYi === 'number' &&
    mainNetYi >= 0.2
  ) {
    const askPress =
      typeof orderbookImbalancePct === 'number' && orderbookImbalancePct <= -12
        ? ` + 卖盘压单(委比 ${orderbookImbalancePct.toFixed(0)}%)`
        : '';
    return {
      id: 'SUPPRESS_ACCUMULATE',
      name: '低位压盘暗吸',
      shortTag: '压盘吸筹',
      tone: 'opportunity',
      evidence: `处于 20日低位(${Math.round(rangePositionPct)}%) 股价横盘，主力逆势净流入 +${mainNetYi.toFixed(2)}亿${askPress}`,
      counterMove: '主力压价吸筹特征明显，可沿支撑位分批低吸潜伏',
      confidence: 'HIGH',
    };
  }

  // 6. Shakeout Wash (假摔挖坑洗盘)
  if (
    lowerShadowRatio >= 0.42 &&
    changePct >= -1.2 &&
    (mainNetYi === null || mainNetYi >= -0.05)
  ) {
    return {
      id: 'SHAKEOUT_WASH',
      name: '假摔挖坑洗盘',
      shortTag: '挖坑洗盘',
      tone: 'opportunity',
      evidence: `盘中下探后拉出长下影（下影占比 ${(lowerShadowRatio * 100).toFixed(0)}%），低位承接有力`,
      counterMove: '别被急跌吓交带血筹码，企稳站回均线时择机低吸',
      confidence: 'MEDIUM',
    };
  }

  // 7. Late Raid (尾盘偷袭)
  if (isLateSession && changePct >= 2.2 && (mainNetYi === null || mainNetYi < 0.15)) {
    return {
      id: 'LATE_RAID',
      name: '尾盘偷袭做线',
      shortTag: '尾盘偷袭',
      tone: 'caution',
      evidence: `尾盘拉升至 +${changePct.toFixed(2)}%，但全天主力净流平淡`,
      counterMove: '谨防尾盘诱多做线，等次日竞价承接强弱再决定',
      confidence: 'MEDIUM',
    };
  }

  // 8. Main Force Trend (主力锁仓主升)
  if (
    aboveMa20 &&
    changePct >= 0.8 &&
    changePct <= 6.5 &&
    upperShadowRatio < 0.38 &&
    (mainNetYi === null || mainNetYi >= 0.15)
  ) {
    return {
      id: 'MAIN_FORCE_TREND',
      name: '主力锁仓主升',
      shortTag: '锁仓主升',
      tone: 'trend',
      evidence: `站稳 20 日趋势线，涨幅 +${changePct.toFixed(2)}% 走势健康${
        mainNetYi !== null ? `，主力净流入 +${mainNetYi.toFixed(2)}亿` : ''
      }`,
      counterMove: '顺势沿 5 日线持有吃鱼身，回踩不破支撑可轻仓低吸',
      confidence: 'HIGH',
    };
  }

  return {
    id: 'NEUTRAL_RANGE',
    name: '常规震荡博弈',
    shortTag: '震荡观望',
    tone: 'neutral',
    evidence: `暂未出现极端诱多或砸盘异动（涨跌幅 ${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%）`,
    counterMove: '按支撑/压力区间高抛低吸，等待放量方向选择',
    confidence: 'LOW',
  };
}

export type ThreeSecondAction =
  | 'BUY_DIP'
  | 'HOLD_TREND'
  | 'TRIM_HIGH'
  | 'WAIT_NO_CHASE'
  | 'AVOID_RISK';

export interface ThreeSecondDecisionCard {
  action: ThreeSecondAction;
  actionLabel: string;
  tone: TacticTone;
  tactic: DetectedStockTactic;
  suggestedEntryPrice: number | null;
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  riskRewardRatio: number | null;
  redFlags: string[];
  oneLinePlan: string;
}

export function buildThreeSecondDecision(input: {
  price: number;
  supportPrice?: number | null;
  resistancePrice?: number | null;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  tactic: DetectedStockTactic;
  hasUnlockRisk?: boolean;
  hasEarningsBlackout?: boolean;
  hasToxicNotice?: boolean;
  isLimitUp?: boolean;
  isLimitDown?: boolean;
}): ThreeSecondDecisionCard {
  const { price, tactic } = input;
  const redFlags: string[] = [];
  if (input.hasUnlockRisk) redFlags.push('临近大额解禁');
  if (input.hasEarningsBlackout) redFlags.push('2日内发财报');
  if (input.hasToxicNotice) redFlags.push('重大利空公告');
  if (input.isLimitUp) redFlags.push('涨停难买进');
  if (input.isLimitDown) redFlags.push('跌停禁接飞刀');

  const safeSupport =
    typeof input.supportPrice === 'number' && input.supportPrice > 0 && input.supportPrice < price
      ? input.supportPrice
      : Number((price * 0.975).toFixed(2));
  const suggestedEntryPrice =
    price > 0
      ? Number(Math.max(safeSupport, price * 0.985).toFixed(2))
      : null;
  const stopLossPrice =
    typeof input.stopLossPrice === 'number' && input.stopLossPrice > 0
      ? input.stopLossPrice
      : price > 0
        ? Number((price * 0.94).toFixed(2))
        : null;
  const takeProfitPrice =
    typeof input.takeProfitPrice === 'number' && input.takeProfitPrice > 0
      ? input.takeProfitPrice
      : typeof input.resistancePrice === 'number' && input.resistancePrice > price * 1.02
        ? input.resistancePrice
        : price > 0
          ? Number((price * 1.09).toFixed(2))
          : null;

  const risk =
    suggestedEntryPrice && stopLossPrice && suggestedEntryPrice > stopLossPrice
      ? suggestedEntryPrice - stopLossPrice
      : 0;
  const reward =
    suggestedEntryPrice && takeProfitPrice && takeProfitPrice > suggestedEntryPrice
      ? takeProfitPrice - suggestedEntryPrice
      : 0;
  const riskRewardRatio = risk > 0 && reward > 0 ? Number((reward / risk).toFixed(1)) : null;

  if (
    input.hasToxicNotice ||
    input.isLimitDown ||
    (input.hasUnlockRisk && tactic.tone === 'danger')
  ) {
    return {
      action: 'AVOID_RISK',
      actionLabel: '排雷回避 · 严禁开仓',
      tone: 'danger',
      tactic,
      suggestedEntryPrice: null,
      stopLossPrice,
      takeProfitPrice,
      riskRewardRatio,
      redFlags,
      oneLinePlan: `命中硬风控红线（${redFlags.join(' / ')}），先保本金绝不抄底。`,
    };
  }

  if (tactic.tone === 'danger') {
    return {
      action: 'TRIM_HIGH',
      actionLabel: '逢高减仓 · 严禁追高',
      tone: 'danger',
      tactic,
      suggestedEntryPrice: null,
      stopLossPrice,
      takeProfitPrice,
      riskRewardRatio,
      redFlags,
      oneLinePlan: `${tactic.name}：${tactic.counterMove}`,
    };
  }

  if (input.isLimitUp || tactic.tone === 'caution' || redFlags.length > 0) {
    return {
      action: 'WAIT_NO_CHASE',
      actionLabel: '观望不追 · 等回踩',
      tone: 'caution',
      tactic,
      suggestedEntryPrice,
      stopLossPrice,
      takeProfitPrice,
      riskRewardRatio,
      redFlags,
      oneLinePlan:
        redFlags.length > 0
          ? `存在风险提示（${redFlags.join(' / ')}），建议控仓观望或等回踩 ${suggestedEntryPrice ?? '--'}。`
          : `${tactic.name}：${tactic.counterMove}`,
    };
  }

  if (tactic.tone === 'opportunity') {
    return {
      action: 'BUY_DIP',
      actionLabel: '可分批低吸潜伏',
      tone: 'opportunity',
      tactic,
      suggestedEntryPrice,
      stopLossPrice,
      takeProfitPrice,
      riskRewardRatio,
      redFlags,
      oneLinePlan: `建议挂单 ${suggestedEntryPrice ?? '--'} 分批低吸，破 ${stopLossPrice ?? '--'} 严格止损，目标 ${takeProfitPrice ?? '--'}。`,
    };
  }

  if (tactic.tone === 'trend') {
    return {
      action: 'HOLD_TREND',
      actionLabel: '顺势持有 / 回踩低吸',
      tone: 'trend',
      tactic,
      suggestedEntryPrice,
      stopLossPrice,
      takeProfitPrice,
      riskRewardRatio,
      redFlags,
      oneLinePlan: `趋势健康可沿均线持有，新仓不追高，回踩 ${suggestedEntryPrice ?? '--'} 附近更安全。`,
    };
  }

  return {
    action: 'WAIT_NO_CHASE',
    actionLabel: '震荡观望 · 区间应对',
    tone: 'neutral',
    tactic,
    suggestedEntryPrice,
    stopLossPrice,
    takeProfitPrice,
    riskRewardRatio,
    redFlags,
    oneLinePlan: `无明显主力异动，可在 ${suggestedEntryPrice ?? '--'} 支撑位轻仓试错或继续观望。`,
  };
}

export interface DailyMarketScriptResult {
  scriptTag: string;
  tone: TacticTone;
  headline: string;
  doAction: string;
  dontAction: string;
}

/**
 * Translates whole-market breadth, HS300 index move, national-team ETF support,
 * and limit-up seal rate into a 2-second plain-Chinese daily market script.
 */
export function diagnoseDailyMarketScript(input: {
  breadthAdvancePct: number | null;
  hs300ChangePct: number | null;
  sealRatePct?: number | null;
  nationalTeamSupport?: boolean;
  mainForceNetYi?: number | null;
}): DailyMarketScriptResult {
  const breadth = input.breadthAdvancePct;
  const hs300 = input.hs300ChangePct;
  const seal = input.sealRatePct ?? null;

  if (breadth === null && hs300 === null) {
    return {
      scriptTag: '等待盘面数据',
      tone: 'neutral',
      headline: '正在聚合全市场涨跌家数与主力流向...',
      doAction: '耐心等待实时盘面信号就绪',
      dontAction: '数据未齐前切忌凭感觉盲目下单',
    };
  }

  // Classic A-share trap: HS300 green / National Team pushing index, but >68% stocks falling
  if (
    ((hs300 !== null && hs300 >= 0.25) || input.nationalTeamSupport) &&
    breadth !== null &&
    breadth <= 35
  ) {
    return {
      scriptTag: '国家队托指数 · 权重吸血',
      tone: 'caution',
      headline: `指数红盘失真，但全市场仅 ${breadth.toFixed(0)}% 个股上涨，小微盘普遍失血`,
      doAction: '只守核心权重/宽基ETF或轻仓观望',
      dontAction: '严禁看大盘红盘就去追高题材小票',
    };
  }

  // Broad rally / Resonance
  if (breadth !== null && breadth >= 68 && (hs300 === null || hs300 >= 0.4)) {
    return {
      scriptTag: '全市场普涨 · 资金共振',
      tone: 'trend',
      headline: `全市场 ${breadth.toFixed(0)}% 个股上涨，做多情绪回暖，主线承接有力`,
      doAction: '顺势持有主线核心，回踩均线分批低吸',
      dontAction: '切忌频繁换股把主线龙头卖飞',
    };
  }

  // Ice point / Broad panic
  if (breadth !== null && breadth <= 22) {
    return {
      scriptTag: '情绪冰点 · 泥沙俱下',
      tone: 'danger',
      headline: `全市场仅 ${breadth.toFixed(0)}% 个股上涨，恐慌盘集中宣泄，极易出现核按钮`,
      doAction: '控仓护本金，仅在放量反包企稳后试错核心抗跌股',
      dontAction: '严禁满仓接飞刀或盲目加杠杆抄底',
    };
  }

  // High bust rate / Quant fan rotation
  if (seal !== null && seal < 58 && breadth !== null && breadth > 22 && breadth < 60) {
    return {
      scriptTag: '量化电风扇轮动 · 炸板频发',
      tone: 'caution',
      headline: `涨停封板率偏低(${seal.toFixed(0)}%)，题材快速切换，拉升即兑现`,
      doAction: '坚持低吸潜伏 + 冲高就卖的套利节奏',
      dontAction: '严禁盘中追脉冲拉升板，追高极易次日被埋',
    };
  }

  return {
    scriptTag: '结构性分化 · 精选个股',
    tone: 'neutral',
    headline: `全市场上涨占比 ${breadth !== null ? `${breadth.toFixed(0)}%` : '--'}，资金聚焦局部强势主线`,
    doAction: '围绕主力净流入前排板块做低吸，严格设止损',
    dontAction: '不碰无量阴跌杂毛股与临近解禁/暴雷票',
  };
}
