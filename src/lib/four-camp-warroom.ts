import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { MarketNewsPayload } from '@/app/api/market/news/route';
import type { StealthSleeperItem } from '@/app/api/market/stealth/route';
import {
  classifyLhbSignal,
  evaluateNationalTeamIntent,
} from './capital-intelligence';
import type { CautionEvaluation } from './caution-signal';
import { scanMacroNewsTape } from './news-catalyst';
import { getSellableShares, type PaperAccountSummary } from './paper-types';
import type {
  EtfRealtimeItem,
  HoldingsSummary,
  MarketFlowPayload,
  ResonanceScore,
} from './types';

export type WarRoomSessionPhase = 'PRE_OPEN' | 'INTRADAY' | 'POST_CLOSE';

export type CampId = 'national_team' | 'main_force' | 'inst_hotmoney' | 'retail_sentiment';

export type WarRoomTone = 'red' | 'emerald' | 'sky' | 'amber' | 'purple' | 'slate';

export type PrimaryStrategyAction =
  | 'EMPTY_CASH'
  | 'WAIT_AND_SEE'
  | 'DIP_BUY'
  | 'BOTTOM_FISH_BATCH'
  | 'RIDE_TREND'
  | 'TAKE_PROFIT_TRIM';

export interface FiduciaryCapitalPlan {
  primaryAction: PrimaryStrategyAction;
  primaryActionLabel:
    | '空仓避险'
    | '轻仓观望'
    | '回踩低吸'
    | '分批抄底'
    | '持股主升'
    | '逢高兑现';
  actionTone: WarRoomTone;
  canOpenNewPosition: boolean;
  maxTotalPositionPct: number;
  maxSingleOrderRmb: number | null;
  maxDailyLossRmb: number | null;
  fiduciaryOath: string;
  vetoCondition: string;
}

export interface CampIntentCard {
  id: CampId;
  name: string;
  roleTag: string;
  stanceLabel: string;
  tone: WarRoomTone;
  confidencePct: number;
  summary: string;
  buyingFocus: string[];
  sellingFocus: string[];
  metrics: { label: string; value: string; tone: WarRoomTone }[];
}

export type ActionBucketId =
  | 'BOTTOM_FISH'
  | 'LOW_SUCK'
  | 'HOLD_TREND'
  | 'TAKE_PROFIT'
  | 'DANGER_AVOID';

export interface WarRoomActionStock {
  tsCode: string;
  name: string;
  boardTag: string;
  price: number;
  changePct: number;
  bucket: ActionBucketId;
  tag: string;
  reason: string;
  metricText: string;
}

export interface ActionBucketSummary {
  id: ActionBucketId;
  title: string;
  subtitle: string;
  tone: WarRoomTone;
  emptyHint: string;
  items: WarRoomActionStock[];
}

export interface PortfolioPositionAction {
  tsCode: string;
  name: string;
  boardTag: string;
  shares: number;
  sellableShares: number;
  lockedTodayShares: number;
  pnlPct: number;
  pnlYuan: number;
  verdict: '格局持股' | '冲高减仓' | '止损防守' | 'T+1锁定观望' | '做T降本';
  tone: WarRoomTone;
  reason: string;
}

export interface MarketUnlockAlertItem {
  tsCode: string;
  name: string;
  unlockDate: string;
  daysFromToday: number;
  shareType: string;
  unlockMarketCapYi: number;
  ratioOfFloatPct: number | null;
  status: 'EXPIRED_RECENT' | 'UPCOMING_SOON';
  severity: 'HIGH' | 'MEDIUM';
}

export interface SessionPlaybook {
  phase: WarRoomSessionPhase;
  phaseLabel: string;
  headline: string;
  todayAttribution: string;
  scenarios: {
    id: 'GAP_UP' | 'FLAT_CHOP' | 'GAP_DOWN';
    title: string;
    trigger: string;
    action: string;
    tone: WarRoomTone;
  }[];
  ironRules: string[];
}

export interface FourCampWarRoomReport {
  sessionPhase: WarRoomSessionPhase;
  regimeTitle: string;
  regimeBadge: string;
  regimeTone: WarRoomTone;
  positionRangeText: string;
  oneLineVerdict: string;
  capitalPlan: FiduciaryCapitalPlan;
  camps: CampIntentCard[];
  buckets: ActionBucketSummary[];
  portfolioActions: PortfolioPositionAction[];
  unlockAlerts: MarketUnlockAlertItem[];
  playbook: SessionPlaybook;
}

export interface ListingBoardInfo {
  exchange: string;
  board: string;
  limitPct: number;
  shortTag: string;
}

export function detectListingBoard(tsCode: string): ListingBoardInfo {
  const clean = tsCode.trim().toUpperCase();
  const code = clean.split('.')[0] ?? '';
  if (code.startsWith('688') || code.startsWith('689')) {
    return { exchange: '上交所', board: '科创板', limitPct: 20, shortTag: '科创·20%' };
  }
  if (code.startsWith('300') || code.startsWith('301')) {
    return { exchange: '深交所', board: '创业板', limitPct: 20, shortTag: '创业·20%' };
  }
  if (clean.endsWith('.BJ') || code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) {
    return { exchange: '北交所', board: '北交所', limitPct: 30, shortTag: '北交·30%' };
  }
  if (clean.endsWith('.SH') || code.startsWith('6')) {
    return { exchange: '上交所', board: '沪市主板', limitPct: 10, shortTag: '沪主·10%' };
  }
  return { exchange: '深交所', board: '深市主板', limitPct: 10, shortTag: '深主·10%' };
}

function fmtYi(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '--';
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}亿`;
}

export interface FourCampWarRoomInput {
  sessionPhase: WarRoomSessionPhase;
  marketFlow: MarketFlowPayload | null;
  marketNews: MarketNewsPayload | null;
  stealthItems: StealthSleeperItem[];
  etfItems: EtfRealtimeItem[];
  etfShares: EtfSharesPayload | null;
  resonanceScore?: ResonanceScore;
  holdings?: HoldingsSummary | null;
  caution?: CautionEvaluation | null;
  paperSummary?: PaperAccountSummary | null;
  unlockAlerts?: MarketUnlockAlertItem[];
}

export function evaluateFourCampWarRoom(
  input: FourCampWarRoomInput
): FourCampWarRoomReport {
  const {
    sessionPhase,
    marketFlow,
    marketNews,
    stealthItems,
    etfItems,
    etfShares,
    resonanceScore,
    holdings,
    caution,
    paperSummary,
    unlockAlerts = [],
  } = input;

  const fourTier = marketFlow?.fourTierFlow ?? null;
  const breadth = marketFlow?.breadth ?? null;
  const sentiment = marketFlow?.sentimentPool ?? null;
  const margin = marketFlow?.marginFlow ?? null;
  const sectors = marketFlow?.sectors ?? [];

  const sortedSectors = [...sectors].sort(
    (a, b) => b.mainNetInflowYi - a.mainNetInflowYi
  );
  const topInSectors = sortedSectors
    .filter((s) => s.mainNetInflowYi > 0)
    .slice(0, 3);
  const topOutSectors = [...sortedSectors]
    .reverse()
    .filter((s) => s.mainNetInflowYi < 0)
    .slice(0, 3);

  // =========================================================================
  // 1. 国家队阵营
  // =========================================================================
  const ntIntent = evaluateNationalTeamIntent({
    resonanceScore,
    etfShares,
    marketFlow,
    holdingsIncreaseCount: holdings?.increasedCount,
    holdingsReduceCount: holdings?.reducedCount,
    holdingsNewCount: holdings?.newCount,
  });

  const activeEtfs = [...etfItems]
    .filter((e) => e.volumeRatio >= 1.35 || e.signalLevel !== 'NORMAL')
    .sort((a, b) => b.volumeRatio - a.volumeRatio)
    .slice(0, 3)
    .map((e) => `${e.name} (${e.volumeRatio.toFixed(1)}x)`);

  const ntSelling =
    caution?.level === 'evacuate' || ntIntent.stance === 'QUIET_DISTRIBUTE'
      ? [`宽基ETF10日净赎回 ${fmtYi(etfShares?.period10dNetFlowYi)}`]
      : [];

  const nationalTeamCamp: CampIntentCard = {
    id: 'national_team',
    name: '国家队（汇金 / 宽基ETF）',
    roleTag: '护盘与风格定调',
    stanceLabel: ntIntent.badge,
    tone: ntIntent.tone,
    confidencePct: ntIntent.confidencePct,
    summary: ntIntent.summary,
    buyingFocus:
      activeEtfs.length > 0
        ? activeEtfs
        : ntIntent.stance === 'TRUE_SUPPORT'
          ? ['沪深300 / 中证500 / 上证50 宽基']
          : ['暂未出现异常放量护盘动作'],
    sellingFocus: ntSelling,
    metrics: ntIntent.metrics.slice(0, 3).map((m) => ({
      label: m.label,
      value: m.value,
      tone: m.tone,
    })),
  };

  // =========================================================================
  // 2. 主力资金阵营（超大单 + 大单 + 暗盘潜伏）
  // =========================================================================
  const mainYi = fourTier?.mainYi ?? marketFlow?.totalSectorMainNetYi ?? 0;
  const superLargeYi = fourTier?.superLargeYi ?? 0;
  const smallYi = fourTier?.smallYi ?? 0;
  const hs300Pct =
    marketFlow?.indices.find((i) => i.symbol === 'sh000300')?.changePct ?? 0;
  const mainDivergeTrap = hs300Pct >= 0.45 && mainYi <= -180;
  const mainBottomBuy = hs300Pct <= -0.35 && mainYi >= 60;

  let mainStance = '震荡调仓';
  let mainTone: WarRoomTone = 'sky';
  let mainSummary = `主力净流 ${fmtYi(mainYi)}（超大单 ${fmtYi(superLargeYi)}），资金以结构性板块轮动为主，宜低吸主攻方向、不追后排。`;
  if (mainBottomBuy) {
    mainStance = '逆势抄底抢筹';
    mainTone = 'red';
    mainSummary = `大盘回调 (${hs300Pct.toFixed(2)}%) 但主力逆势净流入 ${fmtYi(mainYi)}，超大单趁恐慌吃货特征明显。`;
  } else if (mainYi >= 120) {
    mainStance = '主升进攻抢筹';
    mainTone = 'red';
    mainSummary = `主力大幅净买入 ${fmtYi(mainYi)}（超大单 ${fmtYi(superLargeYi)}），真金白银推升主线。`;
  } else if (mainDivergeTrap) {
    mainStance = '拉高诱多派发';
    mainTone = 'amber';
    mainSummary = `指数红盘 (+${hs300Pct.toFixed(2)}%) 但主力净流出 ${fmtYi(mainYi)}，典型「指数掩护出货」，警惕追高接盘。`;
  } else if (mainYi <= -180) {
    mainStance = '持续撤退避险';
    mainTone = 'emerald';
    mainSummary = `主力大幅净卖出 ${fmtYi(mainYi)}（超大单 ${fmtYi(superLargeYi)}），大资金主动收缩风险敞口。`;
  }

  const mainForceCamp: CampIntentCard = {
    id: 'main_force',
    name: '主力资金（超大单 / 暗盘）',
    roleTag: '趋势与主线方向',
    stanceLabel: mainStance,
    tone: mainTone,
    confidencePct: fourTier ? 84 : 62,
    summary: mainSummary,
    buyingFocus: [
      ...topInSectors.map((s) => `${s.name} ${fmtYi(s.mainNetInflowYi)}`),
      ...(stealthItems.length > 0 ? [`暗盘低位吸筹 ${stealthItems.length} 只`] : []),
    ].slice(0, 4),
    sellingFocus: topOutSectors.map((s) => `${s.name} ${fmtYi(s.mainNetInflowYi)}`),
    metrics: [
      {
        label: '主力净流',
        value: fmtYi(mainYi),
        tone: mainYi >= 30 ? 'red' : mainYi <= -80 ? 'emerald' : 'slate',
      },
      {
        label: '超大单',
        value: fmtYi(superLargeYi),
        tone: superLargeYi >= 20 ? 'red' : superLargeYi <= -60 ? 'emerald' : 'slate',
      },
      {
        label: '暗盘潜伏',
        value: `${stealthItems.length}只`,
        tone: stealthItems.length >= 4 ? 'amber' : 'slate',
      },
    ],
  };

  // =========================================================================
  // 3. 机构与游资阵营（龙虎榜席位基因）
  // =========================================================================
  const lhbList = marketNews?.lhbList ?? [];
  const lhbDiag = lhbList.map((item) => ({
    item,
    diag: classifyLhbSignal(item),
  }));
  const instMainList = lhbDiag.filter((x) => x.diag.archetype === 'INST_MAIN');
  const hotMoneyList = lhbDiag.filter((x) => x.diag.archetype === 'HOT_MONEY');
  const quantChurnList = lhbDiag.filter((x) => x.diag.archetype === 'QUANT_CHURN');
  const bagholdList = lhbDiag.filter((x) => x.diag.archetype === 'RETAIL_BAGHOLD');
  const totalLhbNetYi = lhbList.reduce((acc, x) => acc + (x.netYi ?? 0), 0);

  let instStance = '分歧博弈';
  let instTone: WarRoomTone = 'slate';
  let instSummary = '龙虎榜多空席位均衡，聚焦有真实净买的前排核心。';
  if (lhbList.length === 0) {
    instStance = '待盘后榜单';
    instTone = 'slate';
    instSummary = '当前暂未同步最新龙虎榜席位数据，可先参考主力净买榜与暗盘潜伏池。';
  } else if (quantChurnList.length + bagholdList.length >= Math.max(3, instMainList.length + hotMoneyList.length)) {
    instStance = '量化对倒 / 派发偏重';
    instTone = 'amber';
    instSummary = `榜单中量化一日游 (${quantChurnList.length}只) 与高位净卖 (${bagholdList.length}只) 占主导，接力容错率低，切忌次日盲追高开。`;
  } else if (instMainList.length >= 2 && totalLhbNetYi > 0) {
    instStance = '机构锁仓主升';
    instTone = 'sky';
    instSummary = `龙虎榜出现 ${instMainList.length} 只机构合力净买标的（榜单总净额 ${fmtYi(totalLhbNetYi)}），中线趋势承接良好。`;
  } else if (hotMoneyList.length >= 2) {
    instStance = '游资合力连板';
    instTone = 'red';
    instSummary = `活跃游资封板 ${hotMoneyList.length} 只，短线赚钱效应活跃，宜在分歧回踩低吸前排核心。`;
  }

  const instHotmoneyCamp: CampIntentCard = {
    id: 'inst_hotmoney',
    name: '机构与游资（龙虎榜基因）',
    roleTag: '接力质量与量化排雷',
    stanceLabel: instStance,
    tone: instTone,
    confidencePct: lhbList.length > 0 ? 82 : 45,
    summary: instSummary,
    buyingFocus: [...instMainList, ...hotMoneyList]
      .slice(0, 3)
      .map((x) => `${x.item.name} (${x.diag.shortTag} ${fmtYi(x.item.netYi)})`),
    sellingFocus: [...bagholdList, ...quantChurnList]
      .slice(0, 3)
      .map((x) => `${x.item.name} (${x.diag.shortTag})`),
    metrics: [
      {
        label: '机构主升',
        value: `${instMainList.length}只`,
        tone: instMainList.length >= 2 ? 'sky' : 'slate',
      },
      {
        label: '游资合力',
        value: `${hotMoneyList.length}只`,
        tone: hotMoneyList.length >= 2 ? 'red' : 'slate',
      },
      {
        label: '量化/派发雷',
        value: `${quantChurnList.length + bagholdList.length}只`,
        tone: quantChurnList.length + bagholdList.length >= 2 ? 'amber' : 'slate',
      },
    ],
  };

  // =========================================================================
  // 4. 散户与市场情绪阵营（小单 + 广度 + 封板率 + 融资）
  // =========================================================================
  const upCount = breadth?.allStocksUp ?? breadth?.upCount ?? 0;
  const downCount = breadth?.allStocksDown ?? breadth?.downCount ?? 0;
  const totalBreadth = upCount + downCount;
  const upRatioPct = totalBreadth > 0 ? Math.round((upCount / totalBreadth) * 100) : 50;
  const sealRate = sentiment?.sealRatePct ?? null;
  const limitUp = sentiment?.limitUpCount ?? breadth?.limitUpCount ?? 0;
  const limitDown = sentiment?.limitDownCount ?? breadth?.limitDownCount ?? 0;

  let retailStance = '情绪中性';
  let retailTone: WarRoomTone = 'slate';
  let retailSummary = `全市场上涨占比 ${upRatioPct}%，小单净流 ${fmtYi(smallYi)}，筹码交换相对平和。`;
  if (smallYi <= -60 && mainYi >= 40) {
    retailStance = '恐慌割肉交筹码（反向看多）';
    retailTone = 'red';
    retailSummary = `散户小单净卖出 ${fmtYi(smallYi)} 而主力逆势承接 ${fmtYi(mainYi)}，典型「散户交筹码、主力捡便宜」黄金洗盘结构。`;
  } else if (smallYi >= 80 && mainYi <= -100) {
    retailStance = '高位追涨接盘（反向预警）';
    retailTone = 'emerald';
    retailSummary = `散户小单净买入 ${fmtYi(smallYi)} 却遭遇主力大额净卖 ${fmtYi(mainYi)}，散户正在接主力派发的筹码，严防高位套牢。`;
  } else if (upRatioPct <= 25 || limitDown >= 25) {
    retailStance = '情绪冰点出清';
    retailTone = 'sky';
    retailSummary = `全市场仅 ${upRatioPct}% 个股上涨（跌停 ${limitDown} 家），情绪逼近冰点，急杀后往往孕育错杀反抽机会。`;
  } else if (upRatioPct >= 75 && (sealRate ?? 75) >= 75) {
    retailStance = '普涨亢奋 / 防次日分化';
    retailTone = 'amber';
    retailSummary = `上涨家数占比达 ${upRatioPct}%（涨停 ${limitUp} 家），短期一致偏强，次日谨防前排兑现分化。`;
  }

  const retailSentimentCamp: CampIntentCard = {
    id: 'retail_sentiment',
    name: '散户与情绪（小单 / 广度 / 融资）',
    roleTag: '反向情绪温度计',
    stanceLabel: retailStance,
    tone: retailTone,
    confidencePct: breadth ? 85 : 50,
    summary: retailSummary,
    buyingFocus:
      smallYi > 30
        ? [`小单净流入 ${fmtYi(smallYi)}`, ...(margin && margin.netBuyYi > 0 ? [`融资净买 ${fmtYi(margin.netBuyYi)}`] : [])]
        : ['小单观望，未见盲目追高'],
    sellingFocus:
      smallYi < -30 ? [`小单净流出 ${fmtYi(smallYi)}（恐慌/割肉筹码）`] : [],
    metrics: [
      {
        label: '小单净流',
        value: fmtYi(smallYi),
        tone: smallYi <= -50 ? 'sky' : smallYi >= 80 ? 'amber' : 'slate',
      },
      {
        label: '上涨占比',
        value: totalBreadth > 0 ? `${upRatioPct}%` : '--',
        tone: upRatioPct >= 60 ? 'red' : upRatioPct <= 32 ? 'emerald' : 'slate',
      },
      {
        label: '封板率',
        value: sealRate !== null ? `${sealRate.toFixed(0)}%` : '--',
        tone:
          sealRate !== null
            ? sealRate >= 72
              ? 'red'
              : sealRate < 58
                ? 'emerald'
                : 'amber'
            : 'slate',
      },
    ],
  };

  // =========================================================================
  // 5. 四方交叉博弈定性（Regime + 视同自有资金的唯一策略指令）
  // =========================================================================
  let regimeTitle = '结构轮动震荡 · 控仓低吸主线';
  let regimeBadge = '结构博弈';
  let regimeTone: WarRoomTone = 'sky';
  let positionRangeText = '35% ~ 55%';
  let oneLineVerdict = '指数震荡分化，严守「回踩低吸暗盘主攻、远离量化一日游与高位派发」纪律。';

  let primaryAction: PrimaryStrategyAction = 'DIP_BUY';
  let primaryActionLabel: FiduciaryCapitalPlan['primaryActionLabel'] = '回踩低吸';
  let actionTone: WarRoomTone = 'sky';
  let canOpenNewPosition = true;
  let maxTotalPositionPct = 55;
  let fiduciaryOath =
    '把每一笔资金当成自己的血汗钱：当前只允许在主线分歧回踩或暗盘低位分批低吸，绝不追高抬轿，单票严格带止损。';
  let vetoCondition =
    '若盘中主力净流出扩大至 -150 亿以上或封板率跌破 60%，立刻暂停一切新开仓，转为轻仓观望。';

  if (caution?.level === 'evacuate' || (mainYi <= -260 && smallYi >= 60)) {
    regimeTitle = '主力重仓派发 + 散户高位接盘 · 系统性退潮';
    regimeBadge = '空仓避险';
    regimeTone = 'emerald';
    positionRangeText = '0% ~ 10%';
    oneLineVerdict = '大资金与宽基出现撤离共振且散户在接盘，本金安全第一，坚决空仓避险、绝不伸手接飞刀！';
    primaryAction = 'EMPTY_CASH';
    primaryActionLabel = '空仓避险';
    actionTone = 'emerald';
    canOpenNewPosition = false;
    maxTotalPositionPct = 10;
    fiduciaryOath =
      '自有资金铁律：宁可踏空十次，绝不接一次主跌浪飞刀。当前赔率极差，现金为王、管住手不开新仓，已解锁盈利/破位仓位优先逢反抽清仓。';
    vetoCondition =
      '禁止任何左侧抄底或补仓摊薄成本，直至主力净流转正且跌停家数明显收敛再重新评估。';
  } else if (ntIntent.stance === 'INDEX_ONLY_DRAIN' || mainDivergeTrap || mainYi <= -180) {
    regimeTitle = '权重护盘掩护出货 · 警惕指数虚胖抽血';
    regimeBadge = '轻仓观望';
    regimeTone = 'amber';
    positionRangeText = '15% ~ 30%';
    oneLineVerdict = '指数失真或主力持续失血，市场赚钱效应偏弱，多看少动、轻仓观望为主，切勿手痒追高。';
    primaryAction = 'WAIT_AND_SEE';
    primaryActionLabel = '轻仓观望';
    actionTone = 'amber';
    canOpenNewPosition = false;
    maxTotalPositionPct = 30;
    fiduciaryOath =
      '自有资金铁律：看不懂、没胜算的行情坚决空手观望。不因为指数翻红就焦虑上车，保住本金等待主力真正回流再出手。';
    vetoCondition =
      '主力资金未停止大幅流出前，禁止追涨日内涨幅超过 +3% 的任何个股。';
  } else if (upRatioPct >= 75 && (sealRate ?? 75) >= 75 && mainYi < 80) {
    regimeTitle = '普涨情绪一致过热 · 防次日获利盘兑现';
    regimeBadge = '逢高兑现';
    regimeTone = 'amber';
    positionRangeText = '25% ~ 40%';
    oneLineVerdict = '情绪短期一致偏热而主力未同步大幅加码，趁冲高分批兑现利润、落袋为安，不接最后一棒。';
    primaryAction = 'TAKE_PROFIT_TRIM';
    primaryActionLabel = '逢高兑现';
    actionTone = 'amber';
    canOpenNewPosition = false;
    maxTotalPositionPct = 40;
    fiduciaryOath =
      '自有资金铁律：浮盈不是钱，落袋才是自己的钱。情绪一致高潮期优先分批止盈减半，把利润锁进安全垫。';
    vetoCondition =
      '严禁在普涨高潮后追买后排跟风票与高位放量滞涨票。';
  } else if (mainBottomBuy || (smallYi <= -60 && mainYi >= 30)) {
    regimeTitle = '主力逆势抄底 + 散户交筹码 · 黄金错杀坑';
    regimeBadge = '分批抄底';
    regimeTone = 'red';
    positionRangeText = '45% ~ 65%';
    oneLineVerdict = '主力真金白银逆势承接恐慌盘，正是分 2~3 笔低吸错杀核心与暗盘潜伏股的高赔率窗口。';
    primaryAction = 'BOTTOM_FISH_BATCH';
    primaryActionLabel = '分批抄底';
    actionTone = 'red';
    canOpenNewPosition = true;
    maxTotalPositionPct = 65;
    fiduciaryOath =
      '自有资金铁律：即便出现黄金抄底信号也绝不一把梭哈！严格分 2~3 笔在支撑位挂单低吸，每笔预设硬止损，防止二次探底伤及本金。';
    vetoCondition =
      '若抄底标的跌破近 20 日箱体下沿或主力次日反手大卖，按止损线果断纠错绝不死扛。';
  } else if (mainYi >= 100 && (ntIntent.stance === 'TRUE_SUPPORT' || instMainList.length >= 2)) {
    regimeTitle = '国家队/主力/机构多方共振 · 主升进攻期';
    regimeBadge = '持股主升';
    regimeTone = 'red';
    positionRangeText = '65% ~ 80%';
    oneLineVerdict = '大资金合力向上、筹码锁定良好，以持股享受主升为主，回调围绕前排核心适度低吸加仓。';
    primaryAction = 'RIDE_TREND';
    primaryActionLabel = '持股主升';
    actionTone = 'red';
    canOpenNewPosition = true;
    maxTotalPositionPct = 80;
    fiduciaryOath =
      '自有资金铁律：顺风期拿稳前排核心让利润奔跑，盈利超 1.5R 后立刻把止损上移至保本线以上，绝不让大赚变亏损。';
    vetoCondition =
      '只做前排核心与机构锁仓方向，绝不因为踏空去买无量杂毛跟风股。';
  } else if (upRatioPct <= 25 && mainYi > -150) {
    regimeTitle = '情绪冰点临近 · 轻仓观望待企稳';
    regimeBadge = '轻仓观望';
    regimeTone = 'sky';
    positionRangeText = '15% ~ 30%';
    oneLineVerdict = '杀跌情绪逼近冰点但右侧尚未确认，先轻仓观望，只对逆势主力强买标的做极小仓位试错。';
    primaryAction = 'WAIT_AND_SEE';
    primaryActionLabel = '轻仓观望';
    actionTone = 'sky';
    canOpenNewPosition = false;
    maxTotalPositionPct = 30;
    fiduciaryOath =
      '自有资金铁律：冰点期最容易抄在半山腰。先管住手轻仓观望，等第一批资金打出赚钱效应再动手，绝不拿本金去赌最低点。';
    vetoCondition =
      '市场跌停家数未明显减少前，严禁动用超过 30% 总仓位。';
  }

  const totalAssetsRmb =
    paperSummary && Number.isFinite(paperSummary.totalAssets) && paperSummary.totalAssets > 0
      ? paperSummary.totalAssets
      : null;
  const maxSingleOrderRmb =
    totalAssetsRmb !== null
      ? canOpenNewPosition
        ? Math.round(totalAssetsRmb * Math.min(0.18, (maxTotalPositionPct / 100) * 0.35))
        : 0
      : null;
  const maxDailyLossRmb =
    totalAssetsRmb !== null ? Math.round(totalAssetsRmb * 0.015) : null;

  const capitalPlan: FiduciaryCapitalPlan = {
    primaryAction,
    primaryActionLabel,
    actionTone,
    canOpenNewPosition,
    maxTotalPositionPct,
    maxSingleOrderRmb,
    maxDailyLossRmb,
    fiduciaryOath,
    vetoCondition,
  };

  // =========================================================================
  // 6. 五档实盘作战清单（100% 实盘标的驱动，自动去重）
  // =========================================================================
  const mainBuyList = marketNews?.mainBuyList ?? [];
  const mainSellList = marketNews?.mainSellList ?? [];
  const unusualAlerts = marketNews?.unusualAlerts ?? [];
  const newsItems = marketNews?.items ?? [];

  const bottomFishItems: WarRoomActionStock[] = [];
  const lowSuckItems: WarRoomActionStock[] = [];
  const holdTrendItems: WarRoomActionStock[] = [];
  const takeProfitItems: WarRoomActionStock[] = [];
  const dangerAvoidItems: WarRoomActionStock[] = [];

  const usedCodes = new Set<string>();

  // (a) 黄金抄底：主力净买榜中当日下跌或平盘低位（changePct <= 1.2%）但主力超大单强力逆势净买
  for (const st of mainBuyList) {
    if (bottomFishItems.length >= 6) break;
    if (st.changePct <= 1.2 && st.mainNetYi >= 0.4 && st.mainNetPct >= 4) {
      usedCodes.add(st.tsCode);
      bottomFishItems.push({
        tsCode: st.tsCode,
        name: st.name,
        boardTag: detectListingBoard(st.tsCode).shortTag,
        price: st.price,
        changePct: st.changePct,
        bucket: 'BOTTOM_FISH',
        tag: st.changePct < 0 ? '逆势抄底' : '低位抢筹',
        reason: `股价${st.changePct < 0 ? '回调' : '低位'}但主力逆势净买 ${fmtYi(st.mainNetYi)}（超大单 ${fmtYi(st.superLargeYi)}）`,
        metricText: `净买 ${fmtYi(st.mainNetYi)} · 净比 ${st.mainNetPct.toFixed(1)}%`,
      });
    }
  }
  // 补充暗盘潜伏中回调负涨幅但高分吸筹的标的
  for (const st of stealthItems) {
    if (bottomFishItems.length >= 6) break;
    if (usedCodes.has(st.tsCode)) continue;
    if (st.changePct <= 0 && st.stealthScore >= 72) {
      usedCodes.add(st.tsCode);
      bottomFishItems.push({
        tsCode: st.tsCode,
        name: st.name,
        boardTag: detectListingBoard(st.tsCode).shortTag,
        price: st.price,
        changePct: st.changePct,
        bucket: 'BOTTOM_FISH',
        tag: '错杀低吸',
        reason: `绿盘压价吸筹（潜伏${st.stealthScore}分），${st.baseNote}`,
        metricText: `暗买 +${st.mainNetRatioPct}% · 量比 ${st.volumeRatio}x`,
      });
    }
  }

  // (b) 主力低吸 / 暗盘潜伏：来自暗盘潜伏池高分标的 + 主力净买中涨幅克制未爆拉标的
  for (const st of stealthItems) {
    if (lowSuckItems.length >= 8) break;
    if (usedCodes.has(st.tsCode)) continue;
    usedCodes.add(st.tsCode);
    lowSuckItems.push({
      tsCode: st.tsCode,
      name: st.name,
      boardTag: detectListingBoard(st.tsCode).shortTag,
      price: st.price,
      changePct: st.changePct,
      bucket: 'LOW_SUCK',
      tag: st.hasExplosiveGene60d ? `潜伏·基因+${st.maxSingleDayPct60d}%` : '暗盘低吸',
      reason: st.baseNote,
      metricText: `评分 ${st.stealthScore} · 暗买 +${st.mainNetRatioPct}%`,
    });
  }
  for (const st of mainBuyList) {
    if (lowSuckItems.length >= 8) break;
    if (usedCodes.has(st.tsCode)) continue;
    if (st.changePct > 1.2 && st.changePct <= 4.5 && st.mainNetYi >= 0.5) {
      usedCodes.add(st.tsCode);
      lowSuckItems.push({
        tsCode: st.tsCode,
        name: st.name,
        boardTag: detectListingBoard(st.tsCode).shortTag,
        price: st.price,
        changePct: st.changePct,
        bucket: 'LOW_SUCK',
        tag: '温和放量吸筹',
        reason: `涨幅克制未过热，主力净买 ${fmtYi(st.mainNetYi)}，回踩分时均线可低吸`,
        metricText: `净买 ${fmtYi(st.mainNetYi)} · 净比 ${st.mainNetPct.toFixed(1)}%`,
      });
    }
  }

  // (c) 主升持股 / 机构锁仓：龙虎榜 INST_MAIN / HOT_MONEY + 主力净买前排主升标的
  for (const x of [...instMainList, ...hotMoneyList]) {
    if (holdTrendItems.length >= 6) break;
    if (usedCodes.has(x.item.tsCode)) continue;
    usedCodes.add(x.item.tsCode);
    holdTrendItems.push({
      tsCode: x.item.tsCode,
      name: x.item.name,
      boardTag: detectListingBoard(x.item.tsCode).shortTag,
      price: x.item.close,
      changePct: x.item.changePct,
      bucket: 'HOLD_TREND',
      tag: x.diag.shortTag,
      reason: x.diag.summary,
      metricText: `龙虎净买 ${fmtYi(x.item.netYi)}`,
    });
  }
  for (const st of mainBuyList) {
    if (holdTrendItems.length >= 6) break;
    if (usedCodes.has(st.tsCode)) continue;
    if (st.changePct > 4.5 && st.mainNetYi >= 1.0 && st.mainNetPct >= 6) {
      usedCodes.add(st.tsCode);
      holdTrendItems.push({
        tsCode: st.tsCode,
        name: st.name,
        boardTag: detectListingBoard(st.tsCode).shortTag,
        price: st.price,
        changePct: st.changePct,
        bucket: 'HOLD_TREND',
        tag: '主力锁仓主升',
        reason: `主力大额净买 ${fmtYi(st.mainNetYi)} 且净占比 ${st.mainNetPct.toFixed(1)}%，沿5日线格局持有`,
        metricText: `净买 ${fmtYi(st.mainNetYi)} · 超大单 ${fmtYi(st.superLargeYi)}`,
      });
    }
  }

  // (d) 逢高减仓 / 止盈落袋：价涨主力净卖（诱多背离）+ 高位炸板 + 用户盈利丰厚持仓
  for (const st of mainSellList) {
    if (takeProfitItems.length >= 6) break;
    if (st.changePct >= 2.0 && st.mainNetYi <= -0.8) {
      usedCodes.add(st.tsCode);
      takeProfitItems.push({
        tsCode: st.tsCode,
        name: st.name,
        boardTag: detectListingBoard(st.tsCode).shortTag,
        price: st.price,
        changePct: st.changePct,
        bucket: 'TAKE_PROFIT',
        tag: '价涨主力派发',
        reason: `拉涨 +${st.changePct.toFixed(2)}% 却遭遇主力净卖 ${fmtYi(st.mainNetYi)}，典型诱多派发，宜逢高落袋`,
        metricText: `净卖 ${fmtYi(st.mainNetYi)} · 净比 ${st.mainNetPct.toFixed(1)}%`,
      });
    }
  }
  for (const alert of unusualAlerts) {
    if (takeProfitItems.length >= 6) break;
    if (usedCodes.has(alert.tsCode)) continue;
    if (alert.typeCode === 32 || alert.typeCode === 8203) {
      usedCodes.add(alert.tsCode);
      takeProfitItems.push({
        tsCode: alert.tsCode,
        name: alert.name,
        boardTag: detectListingBoard(alert.tsCode).shortTag,
        price: 0,
        changePct: 0,
        bucket: 'TAKE_PROFIT',
        tag: alert.typeLabel,
        reason: `盘中触发「${alert.typeLabel}」(${alert.time})，筹码松动宜趁反抽减仓`,
        metricText: alert.detail || alert.typeLabel,
      });
    }
  }

  // (e) 高危排雷 / 严禁接盘：龙虎榜派发/量化一日游 + 主力大幅净卖 + 大额限售解禁 + 利空快讯
  for (const x of [...bagholdList, ...quantChurnList]) {
    if (dangerAvoidItems.length >= 8) break;
    if (usedCodes.has(x.item.tsCode)) continue;
    usedCodes.add(x.item.tsCode);
    dangerAvoidItems.push({
      tsCode: x.item.tsCode,
      name: x.item.name,
      boardTag: detectListingBoard(x.item.tsCode).shortTag,
      price: x.item.close,
      changePct: x.item.changePct,
      bucket: 'DANGER_AVOID',
      tag: x.diag.shortTag,
      reason: x.diag.summary,
      metricText: `龙虎净额 ${fmtYi(x.item.netYi)}`,
    });
  }
  for (const u of unlockAlerts) {
    if (dangerAvoidItems.length >= 8) break;
    if (u.severity !== 'HIGH' || usedCodes.has(u.tsCode)) continue;
    usedCodes.add(u.tsCode);
    dangerAvoidItems.push({
      tsCode: u.tsCode,
      name: u.name,
      boardTag: detectListingBoard(u.tsCode).shortTag,
      price: 0,
      changePct: 0,
      bucket: 'DANGER_AVOID',
      tag: u.status === 'EXPIRED_RECENT' ? '限售已到期可售' : '即将大额解禁',
      reason: `${u.unlockDate} ${u.shareType}解禁 ${u.unlockMarketCapYi.toFixed(1)}亿${
        u.ratioOfFloatPct !== null ? `（占流通 ${u.ratioOfFloatPct.toFixed(1)}%）` : ''
      }，严防锁定到期兑现砸盘`,
      metricText: `解禁 ${u.unlockMarketCapYi.toFixed(1)}亿`,
    });
  }
  for (const st of mainSellList) {
    if (dangerAvoidItems.length >= 8) break;
    if (usedCodes.has(st.tsCode)) continue;
    if (st.mainNetYi <= -1.2) {
      usedCodes.add(st.tsCode);
      dangerAvoidItems.push({
        tsCode: st.tsCode,
        name: st.name,
        boardTag: detectListingBoard(st.tsCode).shortTag,
        price: st.price,
        changePct: st.changePct,
        bucket: 'DANGER_AVOID',
        tag: '主力重仓出逃',
        reason: `主力大幅净卖出 ${fmtYi(st.mainNetYi)}（超大单 ${fmtYi(st.superLargeYi)}），承接乏力切勿接飞刀`,
        metricText: `净卖 ${fmtYi(st.mainNetYi)} · 净比 ${st.mainNetPct.toFixed(1)}%`,
      });
    }
  }
  // 突发利空排雷快讯联动标的
  for (const n of newsItems) {
    if (dangerAvoidItems.length >= 8) break;
    if (!n.linkedTsCodes || n.linkedTsCodes.length === 0) continue;
    const scan = scanMacroNewsTape([{ title: n.title, summary: n.summary }]);
    if (scan.blackSwanHits.length > 0) {
      const code = n.linkedTsCodes[0];
      if (usedCodes.has(code)) continue;
      usedCodes.add(code);
      dangerAvoidItems.push({
        tsCode: code,
        name: code,
        boardTag: detectListingBoard(code).shortTag,
        price: 0,
        changePct: 0,
        bucket: 'DANGER_AVOID',
        tag: '利空排雷',
        reason: `快讯触发风险词「${scan.vetoKeywordsMatched[0] ?? '黑天鹅'}」：${n.title.slice(0, 42)}`,
        metricText: n.timeShort || '快讯预警',
      });
    }
  }

  const buckets: ActionBucketSummary[] = [
    {
      id: 'BOTTOM_FISH',
      title: '黄金抄底 / 错杀反抽',
      subtitle: '股价低位回调 + 主力超大单逆势净买',
      tone: 'red',
      emptyHint: '当前盘面暂无同时满足「回调低位 + 主力逆势强买」的严格抄底标的，切勿盲目接飞刀。',
      items: bottomFishItems,
    },
    {
      id: 'LOW_SUCK',
      title: '主力低吸 / 暗盘潜伏',
      subtitle: '涨幅克制未爆拉 + 温和放量暗买吸筹',
      tone: 'sky',
      emptyHint: '当前暂无满足暗盘低位吸筹阈值的标的，建议等待分时回踩均线信号。',
      items: lowSuckItems,
    },
    {
      id: 'HOLD_TREND',
      title: '主升持股 / 机构锁仓',
      subtitle: '机构龙虎榜主升 + 主力净买前排无背离',
      tone: 'purple',
      emptyHint: '当前暂无明显机构锁仓主升样本，短线宜快进快出。',
      items: holdTrendItems,
    },
    {
      id: 'TAKE_PROFIT',
      title: '逢高减仓 / 止盈落袋',
      subtitle: '价涨主力净卖背离 / 盘中炸板跳水',
      tone: 'amber',
      emptyHint: '当前未扫描到明显高位诱多派发或炸板失血样本。',
      items: takeProfitItems,
    },
    {
      id: 'DANGER_AVOID',
      title: '高危排雷 / 严禁接盘',
      subtitle: '主力大额出逃 / 量化一日游 / 限售到期解禁 / 突发利空',
      tone: 'emerald',
      emptyHint: '当前未触发高危排雷告警（仍须关注个股公告与大盘风控灯）。',
      items: dangerAvoidItems,
    },
  ];

  // =========================================================================
  // 7. 用户当前 A 股模拟持仓逐只诊断（含 T+1 解锁可卖状态）
  // =========================================================================
  const sellMap = new Map(mainSellList.map((s) => [s.tsCode, s]));
  const buyMap = new Map(mainBuyList.map((s) => [s.tsCode, s]));
  const unlockMap = new Map(unlockAlerts.map((u) => [u.tsCode, u]));

  const portfolioActions: PortfolioPositionAction[] = (paperSummary?.positions ?? []).map(
    (pos) => {
      const sellableShares = getSellableShares(pos, paperSummary?.todayDate ?? '');
      const lockedTodayShares = Math.max(0, pos.shares - sellableShares);
      const pnlPct =
        pos.avgCost > 0 ? ((pos.lastPrice - pos.avgCost) / pos.avgCost) * 100 : 0;
      const pnlYuan = (pos.lastPrice - pos.avgCost) * pos.shares;
      const onSell = sellMap.get(pos.tsCode);
      const onBuy = buyMap.get(pos.tsCode);
      const unlockHit = unlockMap.get(pos.tsCode);
      const boardTag = detectListingBoard(pos.tsCode).shortTag;

      if (sellableShares <= 0 && lockedTodayShares > 0) {
        return {
          tsCode: pos.tsCode,
          name: pos.name,
          boardTag,
          shares: pos.shares,
          sellableShares,
          lockedTodayShares,
          pnlPct,
          pnlYuan,
          verdict: 'T+1锁定观望',
          tone: 'slate',
          reason: `今日新买 ${lockedTodayShares} 股处于 T+1 锁定，明日开盘解锁可售；${
            pnlPct <= -3 ? '若明日低开破位优先止损控制回撤' : '明日关注竞价承接再定去留'
          }。`,
        };
      }

      if (unlockHit?.severity === 'HIGH') {
        return {
          tsCode: pos.tsCode,
          name: pos.name,
          boardTag,
          shares: pos.shares,
          sellableShares,
          lockedTodayShares,
          pnlPct,
          pnlYuan,
          verdict: '冲高减仓',
          tone: 'amber',
          reason: `已解锁可售 ${sellableShares} 股，注意 ${unlockHit.unlockDate} 有 ${unlockHit.unlockMarketCapYi.toFixed(1)} 亿限售股解禁抛压，建议逢反抽减仓避险。`,
        };
      }

      if (pnlPct <= -5.5 || (onSell && onSell.mainNetYi <= -1.0 && pnlPct < 0)) {
        return {
          tsCode: pos.tsCode,
          name: pos.name,
          boardTag,
          shares: pos.shares,
          sellableShares,
          lockedTodayShares,
          pnlPct,
          pnlYuan,
          verdict: '止损防守',
          tone: 'emerald',
          reason: `已解锁可售 ${sellableShares} 股，当前浮亏 ${pnlPct.toFixed(2)}%${
            onSell ? `且主力净卖 ${fmtYi(onSell.mainNetYi)}` : ''
          }，严守止损纪律切勿死扛补仓。`,
        };
      }

      if (pnlPct >= 8 || (onSell && pnlPct >= 2)) {
        return {
          tsCode: pos.tsCode,
          name: pos.name,
          boardTag,
          shares: pos.shares,
          sellableShares,
          lockedTodayShares,
          pnlPct,
          pnlYuan,
          verdict: '冲高减仓',
          tone: 'amber',
          reason: `已解锁可售 ${sellableShares} 股，浮盈 +${pnlPct.toFixed(2)}%${
            onSell ? `且出现主力净卖 ${fmtYi(onSell.mainNetYi)}` : ''
          }，建议分批落袋并上移追踪止盈至保本线上方。`,
        };
      }

      if (onBuy && onBuy.mainNetYi >= 0.5) {
        return {
          tsCode: pos.tsCode,
          name: pos.name,
          boardTag,
          shares: pos.shares,
          sellableShares,
          lockedTodayShares,
          pnlPct,
          pnlYuan,
          verdict: '格局持股',
          tone: 'red',
          reason: `已解锁可售 ${sellableShares} 股，主力净买 ${fmtYi(onBuy.mainNetYi)} 加持，趋势健康可继续格局持有。`,
        };
      }

      return {
        tsCode: pos.tsCode,
        name: pos.name,
        boardTag,
        shares: pos.shares,
        sellableShares,
        lockedTodayShares,
        pnlPct,
        pnlYuan,
        verdict: '做T降本',
        tone: 'sky',
        reason: `已解锁可售 ${sellableShares} 股，当前震荡期可依托五档盘口「做T快挂」高抛低吸摊薄成本。`,
      };
    }
  );

  // =========================================================================
  // 8. 盘中 / 收盘自动复盘与次日三情景作战剧本
  // =========================================================================
  const leadBuySec = topInSectors.map((s) => s.name).join('、') || '暂无明显主攻板块';
  const leadSellSec = topOutSectors.map((s) => s.name).join('、') || '暂无集中失血板块';

  const phaseLabel =
    sessionPhase === 'POST_CLOSE'
      ? '收盘自动复盘 · 次日作战计划'
      : sessionPhase === 'PRE_OPEN'
        ? '盘前竞价推演 · 今日作战预案'
        : '盘中实时博弈 · 动态操作指引';

  const headline =
    sessionPhase === 'POST_CLOSE'
      ? `今日收盘定性：${regimeTitle}（建议明日仓位 ${positionRangeText}）`
      : `当前盘面定性：${regimeTitle}（建议总仓位 ${positionRangeText}）`;

  const todayAttribution = `主力净流 ${fmtYi(mainYi)}，散户小单 ${fmtYi(smallYi)}，全市场上涨占比 ${
    totalBreadth > 0 ? `${upRatioPct}%` : '--'
  }；资金主攻【${leadBuySec}】，集中撤离【${leadSellSec}】。`;

  const playbook: SessionPlaybook = {
    phase: sessionPhase,
    phaseLabel,
    headline,
    todayAttribution,
    scenarios: [
      {
        id: 'GAP_UP',
        title: '情景 A · 次日高开 / 强势延续',
        trigger: '集合竞价主线领涨板块高开 1%~3% 且量能同比放大',
        action:
          regimeTone === 'emerald' || regimeTone === 'amber'
            ? `大资金前期偏派发，高开超过 +2.5% 严禁追高，优先趁早盘冲高兑现已解锁盈利仓位（主攻防兑现）。`
            : `不追一字与高位缩量板，等待开盘 15 分钟回踩分时均线低吸【${leadBuySec}】前排或暗盘潜伏高分股。`,
        tone: 'red',
      },
      {
        id: 'FLAT_CHOP',
        title: '情景 B · 次日平开 / 震荡分化',
        trigger: '指数平开窄幅震荡，两市成交额与前一日持平',
        action: `聚焦「主力低吸」与「黄金抄底」两档清单分批挂单；已有持仓在冲高 +3%~5% 缩量时做正 T 降本，总仓位控制在 ${positionRangeText}。`,
        tone: 'sky',
      },
      {
        id: 'GAP_DOWN',
        title: '情景 C · 次日低开 / 情绪下杀',
        trigger: '外盘走弱或竞价恐慌低开、封板率跌破 60% 或跌停激增',
        action: `开盘前 30 分钟严禁盲目抄底，先看国家队宽基 ETF 是否放量托底及主力超大单是否转正；破位持仓按止损位果断离场，待恐慌盘出清再轻仓试错错杀核心。`,
        tone: 'emerald',
      },
    ],
    ironRules: [
      `总仓位纪律：严格控制在 ${positionRangeText}，单只个股不超过组合 20%，单一行业不超过 35% 红线。`,
      '排雷铁律：严禁接盘龙虎榜「量化一日游」「大额净卖派发」及近 30 天有大额限售股解禁到期可售的标的。',
      '执行纪律：买在分歧低吸、卖在一致高潮；新买 A 股受 T+1 锁定约束，尾盘未确认企稳前不重仓博弈。',
    ],
  };

  return {
    sessionPhase,
    regimeTitle,
    regimeBadge,
    regimeTone,
    positionRangeText,
    oneLineVerdict,
    capitalPlan,
    camps: [
      nationalTeamCamp,
      mainForceCamp,
      instHotmoneyCamp,
      retailSentimentCamp,
    ],
    buckets,
    portfolioActions,
    unlockAlerts,
    playbook,
  };
}

/**
 * Generates a battle-ready, live-data-populated expert prompt covering:
 * Four-Camp Intent + 5-Bucket Stock Actions + F10 Earnings/Listing/Partnership/Lock-up Expiry + Post-Close Playbook.
 */
export function buildWarRoomPromptText(report: FourCampWarRoomReport): string {
  const campLines = report.camps
    .map(
      (c, i) =>
        `${i + 1}. **${c.name}**｜立场：【${c.stanceLabel}】（置信度 ${c.confidencePct}%）\n` +
        `   - 核心指标：${c.metrics.map((m) => `${m.label} ${m.value}`).join(' / ')}\n` +
        `   - 意图解读：${c.summary}\n` +
        `   - 买入方向：${c.buyingFocus.join('、') || '暂无'}\n` +
        `   - 卖出/警惕：${c.sellingFocus.join('、') || '暂无'}`
    )
    .join('\n');

  const bucketLines = report.buckets
    .map((b) => {
      const list =
        b.items.length > 0
          ? b.items
              .slice(0, 5)
              .map(
                (x) =>
                  `  - ${x.name} (${x.tsCode} · ${x.boardTag}) [${x.tag}]：${x.metricText}｜${x.reason}`
              )
              .join('\n')
          : `  - ${b.emptyHint}`;
      return `【${b.title}】\n${list}`;
    })
    .join('\n');

  const holdLines =
    report.portfolioActions.length > 0
      ? report.portfolioActions
          .map(
            (p) =>
              `- ${p.name} (${p.tsCode} · ${p.boardTag})：持有 ${p.shares} 股（可售 ${p.sellableShares} 股 / T+1锁定 ${p.lockedTodayShares} 股），浮盈亏 ${p.pnlPct >= 0 ? '+' : ''}${p.pnlPct.toFixed(2)}% → 建议【${p.verdict}】：${p.reason}`
          )
          .join('\n')
      : '- 当前模拟账户暂无 A 股持仓。';

  const unlockLines =
    report.unlockAlerts.length > 0
      ? report.unlockAlerts
          .slice(0, 6)
          .map(
            (u) =>
              `- ${u.name} (${u.tsCode})：${u.unlockDate}（${
                u.status === 'EXPIRED_RECENT' ? '已锁定到期可售' : `${u.daysFromToday}天后解禁`
              }）｜${u.shareType}｜解禁市值 ${u.unlockMarketCapYi.toFixed(1)}亿${
                u.ratioOfFloatPct !== null ? `（占流通 ${u.ratioOfFloatPct.toFixed(1)}%）` : ''
              }`
          )
          .join('\n')
      : '- 暂未获取到近期大额限售解禁排雷样本。';

  return [
    `请你扮演 15 年实战经验的 A 股首席买方策略师与游资盘口专家。**最高原则：请你把账户里的每一分资金都当成你自己的血汗钱来对待，本金安全第一、严控回撤、宁可踏空十次绝不盲目接刀！** 严格基于以下 100% 实盘数据（严禁编造数据），给出毫不模棱两可的策略指令与深度复盘：`,
    ``,
    `## 一、当前核心策略指令与四阵营实时底牌（${report.playbook.phaseLabel}）`,
    `- **唯一策略指令**：【${report.capitalPlan.primaryActionLabel}】（${report.capitalPlan.canOpenNewPosition ? '允许按纪律分批开新仓' : '暂停新开仓，防守优先'}｜仓位区间 ${report.positionRangeText}）`,
    `- **盘面定性**：${report.regimeTitle}`,
    `- **本金风控红线**：${report.capitalPlan.fiduciaryOath}${
      report.capitalPlan.maxSingleOrderRmb !== null
        ? `（单笔封顶 ¥${report.capitalPlan.maxSingleOrderRmb.toLocaleString('zh-CN')}｜单日最大止损红线 ¥${(report.capitalPlan.maxDailyLossRmb ?? 0).toLocaleString('zh-CN')}）`
        : ''
    }`,
    `- **强制观望/停手条件**：${report.capitalPlan.vetoCondition}`,
    `- **核心归因**：${report.playbook.todayAttribution}`,
    campLines,
    ``,
    `## 二、系统初筛五档实盘候选清单`,
    bucketLines,
    ``,
    `## 三、我当前持仓与 T+1 可售状态`,
    holdLines,
    ``,
    `## 四、近期限售股锁定到期/即将解禁排雷清单`,
    unlockLines,
    ``,
    `## 五、请你进一步深度追问并输出（缺数据请诚实标注“暂无公开披露”）`,
    `1. **四阵营博弈深挖**：主力、国家队、机构游资、散户之间是否存在「拉权重掩护出货」或「散户恐慌送筹码」？明日资金最可能切向哪个主线？`,
    `2. **标的筛选与买卖点**：从上述抄底/低吸/持股清单中精选 2~3 只高赔率标的，给出具体低吸区间、止损位与止盈目标；并明确点出必须回避或立刻卖出的危险标的。`,
    `3. **基本面硬核体检（重点标的必答）**：`,
    `   - 在哪里上市（上交所主板/科创板/深交所主板/创业板/北交所及涨跌幅规则）、主营业务与核心壁垒；`,
    `   - 最新财报业绩分析（营收/扣非净利增速、毛利率与 ROE 趋势、现金流含金量排雷）；`,
    `   - 和谁合作（公开披露的大客户、战略伙伴、供应链卡位及近期重大合同/公告催化）；`,
    `   - 限售股锁定到期与减持窗口排雷（近期有无定增机构/原始股解禁可抛售）。`,
    `4. **收盘总复盘与明日三情景剧本**：给出明日高开 / 平开 / 低开三种竞价情景下的具体操作动作、持仓逐只处置顺序与明日 3 条交易铁律。`,
  ].join('\n');
}
