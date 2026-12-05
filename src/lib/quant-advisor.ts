import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type { LongTrajectoryPayload } from '@/app/api/market/long-trajectory/route';
import type { MarketNewsItem, UnusualAlertItem } from '@/app/api/market/news/route';
import type {
  DailyTrajectoryPoint,
  IntradayBucketPoint,
} from '@/app/api/market/trajectory/route';
import type { AShareSessionPhase } from '@/lib/ashare-time';
import { formatArrowPct, formatArrowYiSmart } from '@/lib/market-utils';
import type {
  StockCapitalDistribution,
  StockChipProfile60d,
  StockStructure60d,
} from '@/app/api/holdings/history/route';
import type { CautionEvaluation, CautionLevel } from '@/lib/caution-signal';
import type { StockValuationResult } from '@/lib/stock-valuation';
import type {
  EtfRealtimeItem,
  GlobalWindvaneItem,
  HoldingRecord,
  MarketFlowPayload,
  ResonanceScore,
} from '@/lib/types';

export type MarketRegime =
  | '积极做多'
  | '结构轮动'
  | '控仓防守'
  | '撤退避险';

export type StyleBias =
  | '偏权重蓝筹'
  | '偏中小成长'
  | '均衡轮动'
  | '防御控仓为主';

export interface QuantFactorBreakdown {
  key: string;
  label: string;
  score: number;
  note: string;
}

export type GlobalMacroLevel = 'tailwind' | 'neutral' | 'headwind' | 'shock';

export type MacroQuadrantKey =
  | 'goldilocks'
  | 'asia_decouple'
  | 'tightening'
  | 'stagflation'
  | 'neutral';

export type CrossMarketTrackKey =
  | 'us'
  | 'asia'
  | 'crypto'
  | 'metals'
  | 'commodities'
  | 'futures'
  | 'fx';

export type CrossMarketTone = 'rose' | 'emerald' | 'amber' | 'sky';

export interface CrossMarketSignalTrack {
  key: CrossMarketTrackKey;
  title: string;
  sessionLabel: string;
  tone: CrossMarketTone;
  statusBadge: string;
  metricsText: string;
  reason: string;
  judgment: string;
  advice: string;
}

export interface CrossMarketSummaryItem {
  key: string;
  title: string;
  content: string;
  tone?: CrossMarketTone;
}

export interface CrossMarketContextInput {
  indices?: MarketFlowPayload['indices'];
  breadth?: MarketFlowPayload['breadth'];
  sectors?: MarketFlowPayload['sectors'];
  mainNetYi?: number;
  newsItems?: MarketNewsItem[];
}

export interface CrossMarketBrief {
  ready: boolean;
  overallTone: CrossMarketTone;
  overallBadge: string;
  overallVerdict: string;
  summaryItems: CrossMarketSummaryItem[];
  tracks: CrossMarketSignalTrack[];
}

export interface GlobalMacroSignal {
  ready: boolean;
  level: GlobalMacroLevel;
  quadrant: MacroQuadrantKey;
  quadrantLabel: string;
  quadrantNote: string;
  label: string;
  score: number;
  positionCap: number | null;
  summary: string;
  reasons: string[];
  buckets: {
    usRiskPct: number | null;
    asiaTechPct: number | null;
    fxPressurePct: number | null;
    oilPct: number | null;
    goldPct: number | null;
    silverPct: number | null;
    copperPct: number | null;
    btcPct: number | null;
    ethPct: number | null;
    nqPct: number | null;
    dxyPct: number | null;
    cnhPct: number | null;
  };
  crossMarket: CrossMarketBrief;
}

export interface WallStreetRiskModel {
  realizedVol20dPct: number | null;
  volRegime: '低波稳态' | '常态波动' | '高波警报';
  volTargetCapPct: number;
  trendZScore20d: number | null;
  momentumZScore: number | null;
  winProbPct: number;
  rewardRiskRatio: number;
  halfKellyPct: number;
  guardrailSummary: string;
}

export interface AllocationBucketItem {
  key: 'core' | 'growth' | 'hedge' | 'cash';
  label: string;
  weightPct: number;
  tone: 'rose' | 'cyan' | 'amber' | 'emerald' | 'slate';
  rationale: string;
}

export interface ChiefMacroMemo {
  quadrantTitle: string;
  chiefVerdict: string;
  allocationBuckets: AllocationBucketItem[];
  wallStreetRuleOfThumb: string;
}

export type TrapBottomStatus =
  | 'bull_trap'
  | 'bear_trap'
  | 'trap_watch'
  | 'bottom_window'
  | 'normal';

export interface MarketTrapBottomEvaluation {
  status: TrapBottomStatus;
  badge: string;
  trapScore: number;
  bearTrapScore: number;
  bottomScore: number;
  verdict: string;
  trapSignals: string[];
  bearTrapSignals: string[];
  bottomSignals: string[];
}

export type QuantAlgoLevel = 'calm' | 'rotating' | 'churn_alert';

export interface QuantAlgoEvaluation {
  level: QuantAlgoLevel;
  score: number;
  badge: string;
  headline: string;
  signals: string[];
  metrics: {
    zbCount: number;
    sealRatePct: number;
    surgeCount: number;
    plungeCount: number;
    hotPullbackCount: number;
    twoEightAbsPct: number;
  };
}

export type MacroCyclePhase =
  | '股灾踩踏'
  | '阴跌熊市'
  | '磨底筑底'
  | '结构震荡'
  | '牛市多头';

export interface MacroMarketDiagnosis {
  cyclePhase: MacroCyclePhase;
  cycleTone: 'rose' | 'cyan' | 'amber' | 'emerald' | 'purple';
  tacticalBadge: string;
  isBullTrap: boolean;
  isBearTrap: boolean;
  isCrash: boolean;
  isBearMarket: boolean;
  isBottomWindow: boolean;
  hs300Ret5dPct: number | null;
  hs300Ret20dPct: number | null;
  hs300Ret40dPct: number | null;
  drawdownFromHighPct: number | null;
  vsMa20Pct: number | null;
  mainForce20dYi: number | null;
  mainForce40dYi: number | null;
  twoEightSpreadPct: number;
  summaryVerdict: string;
  actionInstruction: string;
  doList: string[];
  dontList: string[];
  reversalWatch: string;
}

export interface MarketQuantAdvice {
  ready: boolean;
  score: number;
  regime: MarketRegime;
  positionMin: number;
  positionMax: number;
  positionMid: number;
  styleBias: StyleBias;
  headline: string;
  actionRules: string[];
  factors: QuantFactorBreakdown[];
  globalMacro: GlobalMacroSignal;
  trapBottom: MarketTrapBottomEvaluation;
  quantAlgo: QuantAlgoEvaluation;
  riskModel: WallStreetRiskModel;
  macroDiagnosis: MacroMarketDiagnosis;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function avgDefined(vals: (number | undefined | null)[]): number | null {
  const valid = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return Number((valid.reduce((s, v) => s + v, 0) / valid.length).toFixed(2));
}

function fmtPct(v: number | undefined | null, digits = 2): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '--';
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

function getZonedDayMinutes(now: Date, timeZone: string): { isWeekday: boolean; mins: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const wd = parts.find((p) => p.type === 'weekday')?.value ?? '';
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return {
      isWeekday: wd !== 'Sat' && wd !== 'Sun',
      mins: hh * 60 + mm,
    };
  } catch {
    const bj = new Date(now.getTime() + 8 * 3600 * 1000);
    const day = bj.getUTCDay();
    return {
      isWeekday: day !== 0 && day !== 6,
      mins: bj.getUTCHours() * 60 + bj.getUTCMinutes(),
    };
  }
}

interface CrossMarketSessionClocks {
  usLabel: string;
  usIsOpen: boolean;
  usIsPreMarket: boolean;
  asiaLabel: string;
  asiaIsPreAShare: boolean;
  asiaIsClosed: boolean;
  futuresLabel: string;
  futuresIsNight: boolean;
}

function getCrossMarketSessionClocks(now?: Date): CrossMarketSessionClocks {
  if (!now) {
    return {
      usLabel: '美股与期指实时联动',
      usIsOpen: false,
      usIsPreMarket: false,
      asiaLabel: '日韩与亚太联动',
      asiaIsPreAShare: false,
      asiaIsClosed: true,
      futuresLabel: '国内外期指接力',
      futuresIsNight: false,
    };
  }
  const et = getZonedDayMinutes(now, 'America/New_York');
  const bjt = getZonedDayMinutes(now, 'Asia/Shanghai');

  let usLabel = '美股休市(看期指)';
  let usIsOpen = false;
  let usIsPreMarket = false;
  if (et.isWeekday) {
    if (et.mins >= 9 * 60 + 30 && et.mins < 16 * 60) {
      usLabel = '美股盘中交易中';
      usIsOpen = true;
    } else if (et.mins >= 4 * 60 && et.mins < 9 * 60 + 30) {
      usLabel = '美股盘前期指';
      usIsPreMarket = true;
    } else {
      usLabel = '美股已收盘';
    }
  } else if (bjt.isWeekday && bjt.mins < 9 * 60) {
    usLabel = '美股已收盘';
  }

  let asiaLabel = '日韩休市';
  let asiaIsPreAShare = false;
  let asiaIsClosed = true;
  if (bjt.isWeekday) {
    if (bjt.mins >= 8 * 60 && bjt.mins < 9 * 60 + 30) {
      asiaLabel = '日韩早盘领先A股';
      asiaIsPreAShare = true;
      asiaIsClosed = false;
    } else if (bjt.mins >= 9 * 60 + 30 && bjt.mins <= 14 * 60 + 30) {
      asiaLabel = '日韩与A股同步';
      asiaIsClosed = false;
    } else if (bjt.mins > 14 * 60 + 30) {
      asiaLabel = '日韩已收盘定调';
    } else {
      asiaLabel = '昨日日韩收盘';
    }
  }

  const futuresIsNight = bjt.mins >= 21 * 60 || bjt.mins < 5 * 60 + 30;
  const futuresLabel = futuresIsNight
    ? '夜盘紧盯明日开盘'
    : bjt.isWeekday && bjt.mins >= 9 * 60 && bjt.mins <= 15 * 60 + 15
      ? '期货日盘联动'
      : '外盘期指接力';

  return {
    usLabel,
    usIsOpen,
    usIsPreMarket,
    asiaLabel,
    asiaIsPreAShare,
    asiaIsClosed,
    futuresLabel,
    futuresIsNight,
  };
}

function findCrossMarketHeadline(
  newsItems: MarketNewsItem[] | undefined,
  patterns: RegExp
): string | null {
  if (!newsItems || newsItems.length === 0) return null;
  for (const item of newsItems) {
    const raw = (item.title || item.summary || '').replace(/\s+/g, ' ').trim();
    if (!raw || !patterns.test(raw)) continue;
    const clean = raw.replace(/^【[^】]{1,18}】/, '').trim() || raw;
    return clean.length > 44 ? `${clean.slice(0, 44)}…` : clean;
  }
  return null;
}

/**
 * Evaluates all 6 cross-market categories (US Equities, JP/KR/Asia Tech, 24/7 Crypto,
 * Gold & Silver, Commodities Oil/Copper, Domestic & Offshore Futures + FX) with live timezone
 * session states, explicit rise/fall reasons, overall synthesis summary, and A-share guidance.
 */
export function evaluateCrossMarketBrief(
  windvanes?: GlobalWindvaneItem[],
  now?: Date,
  context?: CrossMarketContextInput
): CrossMarketBrief {
  const items = windvanes ?? [];
  if (items.length === 0) {
    return {
      ready: false,
      overallTone: 'sky',
      overallBadge: '跨市场连接中',
      overallVerdict: '正在拉取美股、日韩、虚拟币、黄金白银、原油伦铜与期货实时报价...',
      summaryItems: [],
      tracks: [],
    };
  }

  const bySym = new Map(items.map((i) => [i.symbol, i]));
  const clocks = getCrossMarketSessionClocks(now);
  const newsItems = context?.newsItems;

  const a50 = bySym.get('CHA50');
  const nq = bySym.get('NQ');
  const if0 = bySym.get('IF0');
  const au0 = bySym.get('AU0');
  const cu0 = bySym.get('CU0');

  const ixic = bySym.get('IXIC');
  const spx = bySym.get('SPX');
  const dji = bySym.get('DJI');

  const n225 = bySym.get('N225');
  const kospi = bySym.get('KOSPI');
  const twii = bySym.get('TWII');
  const hsi = bySym.get('HSI');
  const hstech = bySym.get('HSTECH');

  const btc = bySym.get('BTC');
  const eth = bySym.get('ETH');

  const xau = bySym.get('XAU');
  const xag = bySym.get('XAG');
  const cl = bySym.get('CL');
  const cad = bySym.get('CAD');
  const dxy = bySym.get('DXY');
  const usdcnh = bySym.get('USDCNH');
  const usdjpy = bySym.get('USDJPY');
  const eurusd = bySym.get('EURUSD');
  const gbpusd = bySym.get('GBPUSD');

  const dxyPct = dxy?.changePct ?? 0;
  const cnhPct = usdcnh?.changePct ?? 0;
  const jpyPct = usdjpy?.changePct ?? 0;
  const eurPct = eurusd?.changePct ?? 0;

  // 1. US Equities & Index Futures
  const usRefPct = clocks.usIsPreMarket && nq
    ? nq.changePct
    : avgDefined([ixic?.changePct, spx?.changePct, nq?.changePct]) ?? 0;
  const usSpreadTechVsDow =
    ixic && dji ? Number((ixic.changePct - dji.changePct).toFixed(2)) : 0;
  const usNews = findCrossMarketHeadline(
    newsItems,
    /(?:美股|纳斯达克|纳指|标普500|道琼斯|道指|美联储|美债收益率|非农)/
  );
  let usReasonCore = '';
  if (usSpreadTechVsDow >= 0.45) {
    usReasonCore = `纳指跑赢道指 ${usSpreadTechVsDow.toFixed(2)}%${
      dxyPct <= -0.12 ? '叠加美元指数走弱减轻估值压制' : ''
    }，华尔街资金集中流向AI算力与成长科技、传统蓝筹偏稳。`;
  } else if (usSpreadTechVsDow <= -0.45) {
    usReasonCore = `道指强于纳指 ${Math.abs(usSpreadTechVsDow).toFixed(2)}%，美股资金高切低从高估值科技流向金融、工业等防御蓝筹。`;
  } else if (usRefPct >= 0.45) {
    usReasonCore = dxyPct <= -0.12
      ? `美元指数回落(${fmtPct(dxyPct)})缓解无风险利率压力，带动美股科技与大盘同步修复走强。`
      : `隔夜/期指风险偏好抬升，增量买盘推动纳指与标普权重同步回暖。`;
  } else if (usRefPct <= -0.45) {
    usReasonCore = dxyPct >= 0.18
      ? `美元指数走强(${fmtPct(dxyPct)})抬高融资与估值分母，触发美股高位科技与指数获利回吐。`
      : `前期获利盘兑现与避险情绪升温，导致纳指/标普及期指重心下移。`;
  } else {
    usReasonCore = `美元指数(${fmtPct(dxyPct)})平稳且科技/蓝筹无剧烈剪刀差，美股处于温和换手整理。`;
  }
  const usReason = usNews ? `${usReasonCore}（快讯：${usNews}）` : usReasonCore;

  let usTone: CrossMarketTone = 'sky';
  let usBadge = '震荡分化';
  let usJudgment = '美股涨跌温和，科技与传统蓝筹暂未出现单边破位或共振暴涨。';
  let usAdvice = '美股暂不构成强拖累，A股按自身主线轮动低吸即可。';
  if (ixic && dji && ixic.changePct >= 0.45 && dji.changePct <= -0.25) {
    usTone = 'amber';
    usBadge = '科技强于蓝筹';
    usJudgment = `${clocks.usLabel}，纳指与科技期指明显跑赢道指，华尔街资金仍在抱团AI与算力科技。`;
    usAdvice = '明天A股科技/算力/CPO板块开盘有情绪催化，但大盘蓝筹权重大概率偏稳。';
  } else if (usRefPct >= 0.85) {
    usTone = 'rose';
    usBadge = '偏暖风偏';
    usJudgment = `${clocks.usLabel}，美股风险偏好显著回暖，科技与大盘同步走强。`;
    usAdvice = '利好A股次日开盘风险偏好与成长科技修复，适合顺势关注领涨硬件与软件。';
  } else if (usRefPct <= -0.95) {
    usTone = 'emerald';
    usBadge = '美股承压防联动';
    usJudgment = `${clocks.usLabel}，美股/纳指期指走弱释放避险情绪，易对亚太科技估值形成压制。`;
    usAdvice = '明日A股成长科技开盘防低开分歧，早盘前15分钟先观察承接、切忌急着追高。';
  }
  const usTrack: CrossMarketSignalTrack = {
    key: 'us',
    title: '① 美股与美期指',
    sessionLabel: clocks.usLabel,
    tone: usTone,
    statusBadge: usBadge,
    metricsText: [
      ixic ? `纳指 ${fmtPct(ixic.changePct)}` : null,
      spx ? `标普 ${fmtPct(spx.changePct)}` : null,
      dji ? `道指 ${fmtPct(dji.changePct)}` : null,
      nq ? `纳期 ${fmtPct(nq.changePct)}` : null,
    ].filter(Boolean).join(' · ') || '--',
    reason: usReason,
    judgment: usJudgment,
    advice: usAdvice,
  };

  // 2. JP / KR / HK / TW Asia Tech Chain
  const jpKrAvg = avgDefined([n225?.changePct, kospi?.changePct]) ?? 0;
  const asiaAllAvg = avgDefined([n225?.changePct, kospi?.changePct, hstech?.changePct, twii?.changePct]) ?? jpKrAvg;
  const asiaVals = [n225?.changePct, kospi?.changePct, hstech?.changePct, twii?.changePct].filter(
    (v): v is number => typeof v === 'number'
  );
  const asiaSpread =
    asiaVals.length >= 2 ? Math.max(...asiaVals) - Math.min(...asiaVals) : 0;
  const asiaNews = findCrossMarketHeadline(
    newsItems,
    /(?:日经|日本央行|韩国股市|KOSPI|恒生指数|恒生科技|港股|亚太股市|台股)/
  );
  let asiaReasonCore = '';
  if (asiaAllAvg >= 0.7) {
    asiaReasonCore =
      usRefPct >= 0.35
        ? '受隔夜美股走强外溢带动，东亚半导体、存储与高端制造链迎来外资顺周期加仓。'
        : '港股/日韩迎来区域外资独立回流与估值修复，亚太风偏强于欧美基准。';
  } else if (asiaAllAvg <= -0.7) {
    asiaReasonCore =
      usRefPct <= -0.35
        ? '受隔夜美股/纳指走弱传导，亚太半导体与外资重仓科技股同步承压回调。'
        : '区域外资兑现获利筹码叠加汇率波动扰动，日韩港台权重买盘阶段性收缩。';
  } else if (asiaSpread >= 1.4) {
    asiaReasonCore =
      '亚太内部冷热分化明显：日韩半导体链与港股内需科技各走本地产业景气逻辑，尚未共振。';
  } else {
    asiaReasonCore =
      '隔夜外盘波动可控叠加亚太汇率平稳，日经、韩国与港股以窄幅震荡整固为主。';
  }
  const asiaReason = asiaNews ? `${asiaReasonCore}（快讯：${asiaNews}）` : asiaReasonCore;

  let asiaTone: CrossMarketTone = 'sky';
  let asiaBadge = '东亚平稳';
  let asiaJudgment = `${clocks.asiaLabel}，日韩港股市波动温和，亚太外资资金面正常。`;
  let asiaAdvice = '关注恒生科技与日韩半导体的日内切仓方向，A股跟谁强就偏向哪条线。';
  if (jpKrAvg >= 1.2 || asiaAllAvg >= 1.1) {
    asiaTone = 'rose';
    asiaBadge = '半导体/科技领涨';
    asiaJudgment = `${clocks.asiaLabel}，日韩股市强势领涨（日经${fmtPct(n225?.changePct, 1)} / 韩${fmtPct(kospi?.changePct, 1)}），东亚芯片与高端制造风险偏好活跃。`;
    asiaAdvice = clocks.asiaIsPreAShare
      ? '日韩早盘提前打样走强，利好A股今天竞价与半导体、存储芯片、消费电子板块表现！'
      : '亚太制造与半导体链形成正反馈，回调的A股芯片/AI硬件更值得留意低吸。';
  } else if (jpKrAvg <= -1.2 || asiaAllAvg <= -1.1) {
    asiaTone = 'emerald';
    asiaBadge = '亚太回调谨慎';
    asiaJudgment = `${clocks.asiaLabel}，日韩股市与港股科技偏弱，东亚外资出现阶段性风险回避。`;
    asiaAdvice = clocks.asiaIsPreAShare
      ? '日韩早上率先低开走弱，A股开盘易受外资联动拖累，先防守少接飞刀。'
      : '外资整体风险偏好偏低，A股权重股及外资重仓成长股注意防补跌。';
  }
  const asiaTrack: CrossMarketSignalTrack = {
    key: 'asia',
    title: '② 日韩与亚太盘',
    sessionLabel: clocks.asiaLabel,
    tone: asiaTone,
    statusBadge: asiaBadge,
    metricsText: [
      n225 ? `日经 ${fmtPct(n225.changePct)}` : null,
      kospi ? `韩 ${fmtPct(kospi.changePct)}` : null,
      hstech ? `恒科 ${fmtPct(hstech.changePct)}` : null,
      hsi ? `恒指 ${fmtPct(hsi.changePct)}` : null,
    ].filter(Boolean).join(' · ') || '--',
    reason: asiaReason,
    judgment: asiaJudgment,
    advice: asiaAdvice,
  };

  // 3. Crypto (24/7 Liquidity & Speculation Canary)
  const btcPct = btc?.changePct ?? null;
  const ethPct = eth?.changePct ?? null;
  const cryptoNews = findCrossMarketHeadline(
    newsItems,
    /(?:比特币|以太坊|\bBTC\b|\bETH\b|加密货币|虚拟货币)/
  );
  let cryptoReasonCore = '';
  if ((btcPct ?? 0) <= -2.2) {
    cryptoReasonCore =
      dxyPct >= 0.15
        ? `美元走强(${fmtPct(dxyPct)})收紧美元边际流动性，引发24H高杠杆多头连锁止损去杠杆。`
        : usRefPct <= -0.35
          ? '与纳指风险偏好降温共振，全球最敏感的24小时投机资金率先降仓撤离。'
          : '冲高后缺乏新增合规买盘承接，高位多头获利兑现引发程序化杠杆清理。';
  } else if ((btcPct ?? 0) >= 2.0) {
    cryptoReasonCore =
      dxyPct <= -0.12
        ? `美元走弱(${fmtPct(dxyPct)})放大宽松流动性预期，高敏感资金做多叠加空头回补推升币价。`
        : '全球风险偏好升温，BTC与ETH现货买盘活跃带动高弹性投机资产领涨。';
  } else if (btcPct !== null && ethPct !== null && Math.abs(ethPct - btcPct) >= 1.8) {
    cryptoReasonCore =
      '比特币主仓横盘蓄势、以太坊高Beta弹性放大，属币圈场内高低切换轮动。';
  } else {
    cryptoReasonCore =
      '美元利率预期稳定且未现集中爆仓清算，24H投机流动性保持均衡换手。';
  }
  const cryptoReason = cryptoNews
    ? `${cryptoReasonCore}（快讯：${cryptoNews}）`
    : cryptoReasonCore;

  let cryptoTone: CrossMarketTone = 'sky';
  let cryptoBadge = '情绪温和';
  let cryptoJudgment = '比特币与以太坊波动在常规区间，全球24小时高风险流动性暂未抽血。';
  let cryptoAdvice = '虚拟币未对高弹性资金形成踩踏传导，A股题材与游资可按常态节奏观察。';
  if (btcPct !== null && btcPct <= -4.5) {
    cryptoTone = 'emerald';
    cryptoBadge = '去杠杆降温警报';
    cryptoJudgment = `比特币24H大跌 ${fmtPct(btcPct)}${ethPct !== null ? `（以太坊同步 ${fmtPct(ethPct)}）` : ''}，代表全球最敏感的高风险资金正在主动去杠杆收缩。`;
    cryptoAdvice = '历史经验看，币圈暴跌次日易拖累高估值成长与A股高位纯题材小票：少追连板、控仓防高波。';
  } else if (btcPct !== null && btcPct <= -2.2) {
    cryptoTone = 'amber';
    cryptoBadge = '风险偏好偏谨慎';
    cryptoJudgment = `比特币走弱(${fmtPct(btcPct)}${ethPct !== null ? ` / 以太坊 ${fmtPct(ethPct)}` : ''})，说明夜间美元高风险投机盘偏向谨慎。`;
    cryptoAdvice = '对高估值小票题材少一点激进追涨，优先看有业绩或有主力真买的板块。';
  } else if (btcPct !== null && btcPct >= 3.5) {
    cryptoTone = 'rose';
    cryptoBadge = '全球风偏亢奋';
    cryptoJudgment = `比特币大涨 ${fmtPct(btcPct)}${ethPct !== null ? `（以太坊 ${fmtPct(ethPct)}）` : ''}，全球投机与宽松流动性预期偏热。`;
    cryptoAdvice = '利于全球高风险资产情绪回暖，A股AI算力、数字经济与活跃题材股易受带动。';
  } else if (ethPct !== null && Math.abs(ethPct) >= 5.0) {
    cryptoTone = ethPct > 0 ? 'rose' : 'amber';
    cryptoBadge = ethPct > 0 ? '山寨/风险偏暖' : '边缘风险回落';
    cryptoJudgment = `以太坊大幅波动(${fmtPct(ethPct)})而比特币相对平稳，关注风偏是否由点及面扩散。`;
  }
  const cryptoTrack: CrossMarketSignalTrack = {
    key: 'crypto',
    title: '③ 虚拟币 (流动性哨兵)',
    sessionLabel: '24H全天候温度计',
    tone: cryptoTone,
    statusBadge: cryptoBadge,
    metricsText: [
      btc ? `BTC $${btc.price.toLocaleString('en-US')} (${fmtPct(btc.changePct)})` : null,
      eth ? `ETH $${eth.price.toLocaleString('en-US')} (${fmtPct(eth.changePct)})` : null,
    ].filter(Boolean).join(' · ') || '--',
    reason: cryptoReason,
    judgment: cryptoJudgment,
    advice: cryptoAdvice,
  };

  // 4. Gold & Silver (Safe Haven vs Rate Cuts / Industrial Silver)
  const goldPct = xau?.changePct ?? null;
  const silverPct = xag?.changePct ?? null;
  const metalNews = findCrossMarketHeadline(
    newsItems,
    /(?:现货黄金|伦敦金|COMEX黄金|黄金价格|金价|现货白银|伦敦银|COMEX白银|白银价格|银价)/
  );
  let metalReasonCore = '';
  if ((goldPct ?? 0) >= 0.7 || (silverPct ?? 0) >= 1.1) {
    const reasonsArr: string[] = [];
    if (dxyPct <= -0.12) reasonsArr.push(`美元指数走弱(${fmtPct(dxyPct)})直接抬升计价估值`);
    if ((btcPct ?? 0) <= -2.2 || usRefPct <= -0.45) {
      reasonsArr.push('股市/币圈走弱催化避险抢筹买盘');
    }
    if ((silverPct ?? 0) - (goldPct ?? 0) >= 0.6) {
      reasonsArr.push('白银兼具工业补涨弹性吸引顺周期资金跟进');
    }
    if (reasonsArr.length === 0) {
      reasonsArr.push('央行购金与通胀/降息对冲配置资金持续流入');
    }
    metalReasonCore = `${reasonsArr.join('，')}。`;
  } else if ((goldPct ?? 0) <= -0.7 || (silverPct ?? 0) <= -1.1) {
    const reasonsArr: string[] = [];
    if (dxyPct >= 0.15) reasonsArr.push(`美元反弹(${fmtPct(dxyPct)})压制贵金属估值`);
    if (usRefPct >= 0.5) reasonsArr.push('美股风偏回暖分流避险资金');
    if (reasonsArr.length === 0) reasonsArr.push('前期多头获利回吐导致避险溢价小幅回撤');
    metalReasonCore = `${reasonsArr.join('，')}。`;
  } else {
    metalReasonCore = `美元(${fmtPct(dxyPct)})与避险情绪暂处平衡区，金银窄幅震荡消化前高浮筹。`;
  }
  const metalReason = metalNews
    ? `${metalReasonCore}（快讯：${metalNews}）`
    : metalReasonCore;

  let metalTone: CrossMarketTone = 'sky';
  let metalBadge = '金银平稳';
  let metalJudgment = '黄金白银波动不大，未见极端避险恐慌或抢跑交易。';
  let metalAdvice = '贵金属板块暂以震荡看待，不必因为避险情绪刻意削减权益仓位。';
  if ((goldPct ?? 0) >= 1.2 || (silverPct ?? 0) >= 2.0) {
    const silverLeading = (silverPct ?? 0) > (goldPct ?? 0) + 0.8;
    const marketWeak = (btcPct ?? 0) <= -3 || usRefPct <= -0.6;
    metalTone = marketWeak ? 'amber' : 'rose';
    metalBadge = silverLeading ? '金银齐飙 · 白银领涨' : '避险抢筹升温';
    metalJudgment = `金 ${fmtPct(goldPct)} / 银 ${fmtPct(silverPct)}${
      silverLeading ? '（白银弹性显著跑赢黄金，兼具宽松+工业补涨预期）' : '（资金大举涌入实物贵金属避险）'
    }。`;
    metalAdvice = marketWeak
      ? '大盘防震荡的同时，明天A股【黄金、白银、贵金属】板块直接高看一线，可作对冲抓手！'
      : '直接催化明天A股【黄金/白银/有色金属及光伏白银耗材】情绪走强，注意早盘别顶一字追高，看回踩承接。';
  } else if ((goldPct ?? 0) <= -1.2 && (silverPct ?? 0) <= -1.5) {
    metalTone = 'sky';
    metalBadge = '避险退潮';
    metalJudgment = `黄金(${fmtPct(goldPct)})、白银(${fmtPct(silverPct)})同步回落，避险与抗通胀溢价消退。`;
    metalAdvice = '暂避A股黄金股冲高回落风险，资金更容易回流成长制造与泛科技。';
  }
  const metalsTrack: CrossMarketSignalTrack = {
    key: 'metals',
    title: '④ 黄金与白银',
    sessionLabel: au0 ? `沪金夜盘 ${fmtPct(au0.changePct)}` : '避险与宽松交易',
    tone: metalTone,
    statusBadge: metalBadge,
    metricsText: [
      xau ? `伦敦金 ${fmtPct(xau.changePct)}` : null,
      xag ? `伦敦银 ${fmtPct(xag.changePct)}` : null,
      au0 ? `沪金 ${fmtPct(au0.changePct)}` : null,
    ].filter(Boolean).join(' · ') || '--',
    reason: metalReason,
    judgment: metalJudgment,
    advice: metalAdvice,
  };

  // 5. Commodities (WTI Oil + Copper "Dr. Copper")
  const oilPct = cl?.changePct ?? null;
  const copperPct = cad?.changePct ?? cu0?.changePct ?? null;
  const commNews = findCrossMarketHeadline(
    newsItems,
    /(?:WTI原油|布伦特原油|国际油价|美油|布油|OPEC|LME铜|伦铜|沪铜)/
  );
  let commReasonCore = '';
  if ((oilPct ?? 0) >= 1.2 && (copperPct ?? 0) >= 0.4) {
    commReasonCore = '油铜共振上行，源于全球制造业补库与再通胀交易同步升温。';
  } else if ((oilPct ?? 0) >= 1.2 && (copperPct ?? 0) < 0) {
    commReasonCore = '原油独涨而铜走弱，主要由供给端扰动或地缘风险溢价推升油价，并非需求全面复苏。';
  } else if ((oilPct ?? 0) <= -1.2 && (copperPct ?? 0) >= 0.3) {
    commReasonCore = '油价回落缓和通胀担心、伦铜走坚印证电网与制造工业需求韧性，宏观组合偏良性。';
  } else if ((oilPct ?? 0) <= -1.2 && (copperPct ?? 0) <= -0.5) {
    commReasonCore = '油铜双双回落，主因市场担忧全球工业需求放缓及上游累库压制大宗估值。';
  } else if ((oilPct ?? 0) <= -1.2) {
    commReasonCore = '原油供应宽松预期压低能源成本，工业金属铜暂稳，通胀输入压力明显减轻。';
  } else if ((copperPct ?? 0) >= 0.9) {
    commReasonCore = '伦铜/沪铜单独领涨，受益于电网投资、AI电力基建及美元回落带动有色补涨。';
  } else if ((copperPct ?? 0) <= -0.9) {
    commReasonCore = '工业铜承压回落，反映顺周期补库力度减弱及美元压制基本金属价格。';
  } else {
    commReasonCore = '原油供需博弈与工业金属需求均在稳态区间，上游通胀与成本冲击可控。';
  }
  const commReason = commNews
    ? `${commReasonCore}（快讯：${commNews}）`
    : commReasonCore;

  let commTone: CrossMarketTone = 'sky';
  let commBadge = '商品均衡';
  let commJudgment = '原油与工业金属铜波动温和，大宗通胀或需求压力可控。';
  let commAdvice = '资源周期与下游制造业成本两端平衡，按A股各自板块景气度选股即可。';
  if ((oilPct ?? 0) >= 1.8 && (copperPct ?? 0) >= 0.6) {
    commTone = 'amber';
    commBadge = '油铜齐涨 · 再通胀';
    commJudgment = `原油(${fmtPct(oilPct)})与伦铜(${fmtPct(copperPct)})齐涨，显示上游大宗再通胀交易升温。`;
    commAdvice = '利于A股【煤炭/油气/有色资源】顺周期表现，但高油价会略微压制航空运输与高估值成长。';
  } else if ((oilPct ?? 0) >= 1.8 && (copperPct ?? 0) < 0) {
    commTone = 'emerald';
    commBadge = '油涨滞胀压力';
    commJudgment = `原油急涨(${fmtPct(oilPct)})但铜偏弱(${fmtPct(copperPct)})，偏供给或地缘推高成本而非真需求复苏。`;
    commAdvice = '防范滞胀避险，远离航空与高估值长久期成长，偏向油气、黄金或高股息红利。';
  } else if ((oilPct ?? 0) <= -1.3 && (copperPct ?? 0) >= 0.4) {
    commTone = 'rose';
    commBadge = '油跌铜涨 · 温和偏多';
    commJudgment = `原油回落(${fmtPct(oilPct)})减轻通胀压制，同时“铜博士”上涨(${fmtPct(copperPct)})验证工业制造韧性！`;
    commAdvice = '较舒服的宏观组合：减油气追高，重点关注A股【有色铜、电网设备、制造与成长科技】！';
  } else if ((oilPct ?? 0) <= -1.5 && (copperPct ?? 0) <= -0.8) {
    commTone = 'emerald';
    commBadge = '需求降温信号';
    commJudgment = `原油(${fmtPct(oilPct)})与铜(${fmtPct(copperPct)})同步下跌，市场担忧全球工业需求走弱。`;
    commAdvice = '顺周期强资源股注意避险回吐，配置更偏向内需政策、消费或红利稳健板块。';
  }
  const commoditiesTrack: CrossMarketSignalTrack = {
    key: 'commodities',
    title: '⑤ 大宗商品 (油/铜)',
    sessionLabel: cu0 ? `沪铜夜盘 ${fmtPct(cu0.changePct)}` : '通胀与需求晴雨表',
    tone: commTone,
    statusBadge: commBadge,
    metricsText: [
      cl ? `WTI原油 ${fmtPct(cl.changePct)}` : null,
      cad ? `伦铜 ${fmtPct(cad.changePct)}` : null,
      cu0 ? `沪铜 ${fmtPct(cu0.changePct)}` : null,
    ].filter(Boolean).join(' · ') || '--',
    reason: commReason,
    judgment: commJudgment,
    advice: commAdvice,
  };

  // 6. Index, Domestic Futures & FX (A50, NQ, IF0, DXY, USDCNH)
  const a50Pct = a50?.changePct ?? 0;
  const nqPct = nq?.changePct ?? 0;
  const futNews = findCrossMarketHeadline(
    newsItems,
    /(?:富时A50|A50期指|沪深300期指|离岸人民币|在岸人民币|美元指数|DXY|中国央行|人民银行|降准|LPR)/
  );
  let futReasonCore = '';
  if (a50Pct >= 0.35) {
    futReasonCore =
      cnhPct <= -0.08
        ? `离岸人民币走强(${fmtPct(cnhPct)})叠加外围偏暖，外资通过A50期指主动溢价定价。`
        : '海外风险情绪改善叠加对A股政策与权重估值修复预期，推动A50期指领涨。';
  } else if (a50Pct <= -0.35) {
    futReasonCore =
      cnhPct >= 0.08 || dxyPct >= 0.15
        ? `美元走强(${fmtPct(dxyPct)})带动人民币承压(${fmtPct(cnhPct)})，外资通过A50期指对冲汇率及隔夜风险。`
        : '受外盘偏弱与国内权重获利兑现影响，A50期指隔夜定价小幅折价收敛。';
  } else if ((au0?.changePct ?? 0) >= 1.2 || (cu0?.changePct ?? 0) >= 1.0) {
    futReasonCore = `美元(${fmtPct(dxyPct)})与人民币(${fmtPct(cnhPct)})平稳使指数期指A50维持平盘，夜盘投机资金主要聚焦国内沪金/沪铜商品期货。`;
  } else {
    futReasonCore = `美元(${fmtPct(dxyPct)})与离岸人民币(${fmtPct(cnhPct)})波动不大，外资对A股次日开盘暂无单边升贴水指引。`;
  }
  const futReason = futNews
    ? `${futReasonCore}（快讯：${futNews}）`
    : futReasonCore;

  let futTone: CrossMarketTone = 'sky';
  let futBadge = '明早大概率平开';
  let futJudgment = `富时A50(${fmtPct(a50?.changePct)})幅度平缓，外资对A股次日开盘定价暂未大幅偏离。`;
  let futAdvice = `重点看早盘9:15–9:25集合竞价与沪深300/A50方向确认；${
    au0 && au0.changePct >= 1.2 ? '国内夜盘沪金/资源强，资源板块有望早盘率先活跃。' : '维持计划仓位按节奏低吸。'
  }`;
  if (a50Pct >= 0.45 && nqPct >= 0.3) {
    futTone = 'rose';
    futBadge = '高开风向占优';
    futJudgment = `富时A50(${fmtPct(a50Pct)})与纳指期指(${fmtPct(nqPct)})携手走强，外资隔夜对A股与科技资产定价积极。`;
    futAdvice = '明日A股有望高开或强承接，持有主线可耐心拿住等冲高检验成交量，别急于开盘就卖飞。';
  } else if (a50Pct <= -0.45) {
    futTone = 'emerald';
    futBadge = '谨防低开震荡';
    futJudgment = `富时A50期指承压(${fmtPct(a50Pct)})，反映外资盘后定价偏向谨慎。`;
    futAdvice = '明天A股早盘大概率小幅低开消化抛压：开盘不乱抄底也不慌着割，等9:45后看主力是否回流承接。';
  } else if (au0 && au0.changePct >= 1.5) {
    futTone = 'amber';
    futBadge = '资源夜盘躁动 · 指数平开';
    futJudgment = `A50期指(${fmtPct(a50Pct)})稳住指数平盘，而国内期货夜盘贵金属/金属(${fmtPct(au0.changePct)})明显走强。`;
    futAdvice = '明天指数整体平开震荡概率大，结构机会偏向前排有色、黄金白银及科技局部补涨。';
  }
  const futuresTrack: CrossMarketSignalTrack = {
    key: 'futures',
    title: '⑥ 国内外期货风向',
    sessionLabel: clocks.futuresLabel,
    tone: futTone,
    statusBadge: futBadge,
    metricsText: [
      a50 ? `A50 ${fmtPct(a50.changePct)}` : null,
      nq ? `纳期 ${fmtPct(nq.changePct)}` : null,
      if0 ? `IF期指 ${fmtPct(if0.changePct)}` : null,
      au0 ? `沪金 ${fmtPct(au0.changePct)}` : null,
    ].filter(Boolean).join(' · ') || '--',
    reason: futReason,
    judgment: futJudgment,
    advice: futAdvice,
  };

  // 7. Global FX (DXY, USDCNH, USDJPY, EURUSD, GBPUSD)
  const fxNews = findCrossMarketHeadline(
    newsItems,
    /(?:美元指数|离岸人民币|在岸人民币|汇率|人民币兑美元|日元汇率|欧元兑美元|日本央行|美联储)/
  );
  let fxReasonCore = '';
  if (dxyPct >= 0.2 || cnhPct >= 0.15) {
    fxReasonCore = `美元指数走强(${fmtPct(dxyPct)})叠加欧系(${fmtPct(eurPct)})承压，非美货币与人民币(${fmtPct(cnhPct)})小幅受压。`;
  } else if (dxyPct <= -0.2 || cnhPct <= -0.15) {
    fxReasonCore = `美元指数回落(${fmtPct(dxyPct)})带动非美及离岸人民币(${fmtPct(cnhPct)})走强，海外资金汇兑阻力下降。`;
  } else if (Math.abs(jpyPct) >= 0.45) {
    fxReasonCore = jpyPct <= -0.45
      ? `日元快速升值(${fmtPct(jpyPct)})引发套息资金平仓警觉，波动主要集中在美元/日元汇率端。`
      : `日元走贬(${fmtPct(jpyPct)})配合温和美元，利好日本出口与套息风偏维持稳定。`;
  } else {
    fxReasonCore = `美元指数(${fmtPct(dxyPct)})与人民币(${fmtPct(cnhPct)})、欧元/日元波动均窄，全球外汇交叉盘处于均衡整理。`;
  }
  const fxReason = fxNews ? `${fxReasonCore}（快讯：${fxNews}）` : fxReasonCore;

  let fxTone: CrossMarketTone = 'sky';
  let fxBadge = '汇率平稳';
  let fxJudgment = `美元指数(${dxy?.price ?? '--'})与离岸人民币(${usdcnh?.price ?? '--'})平稳，暂未触发外资流出警报。`;
  let fxAdvice = '汇率不对A股构成额外抽血或刺激，维持正常仓位按板块轮动节奏低吸。';
  if (cnhPct >= 0.25 || dxyPct >= 0.35 || jpyPct <= -0.8) {
    fxTone = 'emerald';
    fxBadge = cnhPct >= 0.25 || dxyPct >= 0.35 ? '强美元/RMB承压' : '日元骤升防套息平仓';
    fxJudgment = cnhPct >= 0.25 || dxyPct >= 0.35
      ? `美元(${fmtPct(dxyPct)})与离岸RMB(${fmtPct(cnhPct)})偏强压制外资风险偏好，需防北向与外资重仓股阶段性抛压。`
      : `美元/日元急跌(${fmtPct(jpyPct)})触发套息平仓警示，历史上易连带日韩与亚太科技权益去杠杆。`;
    fxAdvice = '避免盲目重仓外资高控盘消费/权重大票与高位小票，等待人民币或美元回落企稳后再加仓。';
  } else if (cnhPct <= -0.2 || dxyPct <= -0.3) {
    fxTone = 'rose';
    fxBadge = '人民币升值 · 利好外资';
    fxJudgment = `离岸人民币升值(${fmtPct(cnhPct)})配合美元走软(${fmtPct(dxyPct)})，外资增配人民币核心资产动力增强！`;
    fxAdvice = '明显利好A股外资权重、港股恒生科技及核心资产蓝筹（白酒/大金融/核心科技龙头）。';
  }

  const fxTrack: CrossMarketSignalTrack = {
    key: 'fx',
    title: '⑦ 全球外汇市场',
    sessionLabel: '24H宏观估值总阀门',
    tone: fxTone,
    statusBadge: fxBadge,
    metricsText: [
      usdcnh ? `离岸RMB ${usdcnh.price} (${fmtPct(usdcnh.changePct)})` : null,
      dxy ? `美元 ${dxy.price} (${fmtPct(dxy.changePct)})` : null,
      usdjpy ? `日元 ${usdjpy.price} (${fmtPct(usdjpy.changePct)})` : null,
      eurusd ? `欧元 ${eurusd.price} (${fmtPct(eurusd.changePct)})` : null,
      gbpusd ? `英镑 ${gbpusd.price} (${fmtPct(gbpusd.changePct)})` : null,
    ].filter(Boolean).join(' · ') || '--',
    reason: fxReason,
    judgment: fxJudgment,
    advice: fxAdvice,
  };

  const tracks = [
    usTrack,
    asiaTrack,
    cryptoTrack,
    metalsTrack,
    commoditiesTrack,
    futuresTrack,
    fxTrack,
  ];

  const roseCount = tracks.filter((t) => t.tone === 'rose').length;
  const emeraldCount = tracks.filter((t) => t.tone === 'emerald').length;
  const amberCount = tracks.filter((t) => t.tone === 'amber').length;

  let overallTone: CrossMarketTone = 'sky';
  let overallBadge = '跨市场平稳分化';
  if (emeraldCount >= 2 || (btcPct !== null && btcPct <= -5 && a50Pct < 0)) {
    overallTone = 'emerald';
    overallBadge = '外盘承压 · 防控波动';
  } else if (roseCount >= 3 && emeraldCount === 0) {
    overallTone = 'rose';
    overallBadge = '全球多路共振偏暖';
  } else if (amberCount >= 2 || (roseCount >= 1 && emeraldCount >= 1)) {
    overallTone = 'amber';
    overallBadge = '冷热分化 · 做结构少追高';
  } else if (roseCount >= 2) {
    overallTone = 'rose';
    overallBadge = '外盘偏暖 · 利好修复';
  }

  const parts: string[] = [];
  if (a50) parts.push(`A50${fmtPct(a50.changePct, 2)}`);
  if (ixic) parts.push(`纳指${fmtPct(ixic.changePct, 2)}`);
  if (kospi || n225) {
    parts.push(`日韩${fmtPct(jpKrAvg, 1)}`);
  }
  if (btc) parts.push(`BTC${fmtPct(btc.changePct, 1)}`);
  if (xau || xag) {
    parts.push(`金${fmtPct(goldPct, 1)}/银${fmtPct(silverPct, 1)}`);
  }
  const summarySnapshot = parts.join(' · ');

  let overallAction = '明天/盘中A股指数预期震荡轮动，顺着大资金流入主线低吸为主。';
  if (overallTone === 'emerald') {
    overallAction = '外盘或虚拟币发出高波降温信号，次日别追高高位纯题材，控好仓位等早盘分歧落地再说。';
  } else if (overallTone === 'amber') {
    overallAction = `当前呈现典型跨市场冷热分化（${summarySnapshot}）：避险资源/科技各有催化，切忌乱追高，重点围绕有资金承接的结构主线（${
      (goldPct ?? 0) >= 1.2 || (silverPct ?? 0) >= 2 ? '贵金属/有色资源' : '景气科技/核心权重'
    }）低吸。`;
  } else if (overallTone === 'rose') {
    overallAction = `跨市场多数风向偏暖（${summarySnapshot}），外部不拖累甚至添柴加火，A股重点聚焦主力增仓前排。`;
  }

  // Synthesize A-share + Global summary bullets (涨跌全貌 / 共性原因 / 综合建议)
  const shIdx = context?.indices?.find((i) => i.symbol === 'sh000001');
  const cybIdx = context?.indices?.find((i) => i.symbol === 'sz399006');
  const breadth = context?.breadth;
  const allUp = breadth?.allStocksUp ?? 0;
  const allTotal = allUp + (breadth?.allStocksDown ?? 0) + (breadth?.allStocksFlat ?? 0);
  const upPct = allTotal > 0 ? Math.round((allUp / allTotal) * 100) : null;
  const sortedSectors = [...(context?.sectors ?? [])].sort(
    (a, b) => b.mainNetInflowYi - a.mainNetInflowYi
  );
  const topSector = sortedSectors[0];
  const botSector = sortedSectors[sortedSectors.length - 1];
  const mainNet = context?.mainNetYi;

  const sortedByMove = [...items]
    .filter((i) => !i.invertColor)
    .sort((a, b) => b.changePct - a.changePct);
  const strongestGlobal = sortedByMove[0];
  const weakestGlobal = sortedByMove[sortedByMove.length - 1];

  let overviewContent = '';
  if (shIdx || cybIdx) {
    const ashareHead = `A股：上证${fmtPct(shIdx?.changePct, 2)}${cybIdx ? ` · 创业板${fmtPct(cybIdx.changePct, 2)}` : ''}${upPct !== null ? `（${upPct}%个股上涨）` : ''}`;
    const flowPart =
      typeof mainNet === 'number'
        ? `，主力${formatArrowYiSmart(mainNet)}`
        : '';
    const secPart = topSector
      ? `，领涨流入【${topSector.name}】、流出【${botSector?.name ?? '--'}】`
      : '';
    const extPart = strongestGlobal && weakestGlobal
      ? `；外盘领涨【${strongestGlobal.name} ${fmtPct(strongestGlobal.changePct)}】、领跌【${weakestGlobal.name} ${fmtPct(weakestGlobal.changePct)}】。`
      : '。';
    overviewContent = `${ashareHead}${flowPart}${secPart}${extPart}`;
  } else {
    overviewContent = `全球${items.length}项资产中${items.filter((i) => i.changePct > 0).length}项收红、${items.filter((i) => i.changePct < 0).length}项收绿：领涨【${strongestGlobal?.name ?? '--'} ${fmtPct(strongestGlobal?.changePct)}】，最弱【${weakestGlobal?.name ?? '--'} ${fmtPct(weakestGlobal?.changePct)}】。`;
  }

  let macroDriverReason = '';
  const upReasons: string[] = [];
  if (dxyPct <= -0.15) upReasons.push(`美元走弱(${fmtPct(dxyPct)})抬升全球资产与金属估值`);
  else if (dxyPct >= 0.2) upReasons.push(`美元走强(${fmtPct(dxyPct)})抽紧非美与高波风险偏好`);
  if ((btcPct ?? 0) <= -2.5) upReasons.push('币圈主动去杠杆提示高波投机降温');
  else if ((btcPct ?? 0) >= 2.5) upReasons.push('币圈大涨释放高风险投机流动性外溢');
  if ((goldPct ?? 0) >= 1.0 || (silverPct ?? 0) >= 1.5) upReasons.push('金银走强印证避险/抗通胀买盘抢筹');
  if ((oilPct ?? 0) <= -1.2 && (copperPct ?? 0) >= 0.3) upReasons.push('油跌铜涨降低滞胀焦虑、利好制造');
  if (typeof mainNet === 'number' && breadth?.turnoverDeltaPct !== undefined) {
    const volVerb = breadth.turnoverDeltaPct >= 3 ? '放量' : breadth.turnoverDeltaPct <= -3 ? '缩量' : '平量';
    upReasons.push(`A股内部呈「${volVerb}${mainNet >= 0 ? '主力净买' : '主力偏流出'}」结构轮动`);
  }
  macroDriverReason =
    upReasons.length > 0
      ? `${upReasons.slice(0, 3).join('；')}。`
      : `当前美元(${fmtPct(dxyPct)})与商品波动温和，全球股市与A股主受各自板块轮动与获利消化驱动，未现单边系统性冲击。`;

  const summaryItems: CrossMarketSummaryItem[] = [
    {
      key: 'overview',
      title: '1. 各大市场涨跌全貌',
      content: overviewContent,
      tone: overallTone,
    },
    {
      key: 'drivers',
      title: '2. 涨跌核心原因归因',
      content: macroDriverReason,
      tone: 'amber',
    },
    {
      key: 'conclusion',
      title: '3. 综合总结与A股策略',
      content: overallAction,
      tone: overallTone,
    },
  ];

  return {
    ready: true,
    overallTone,
    overallBadge,
    overallVerdict: overallAction,
    summaryItems,
    tracks,
  };
}

/**
 * Cross-Market Global Macro Quadrant Engine (Bridgewater All-Weather Inspired):
 * Synthesizes US stocks & futures, JP/KR/HK/TW Asia tech chain, 24/7 Crypto liquidity,
 * Gold & Silver precious metals, Crude Oil & Copper commodities, FX, and A50/domestic futures.
 */
export function evaluateGlobalMacroSignal(
  windvanes?: GlobalWindvaneItem[]
): GlobalMacroSignal {
  const items = windvanes ?? [];
  const crossMarket = evaluateCrossMarketBrief(items);
  if (items.length === 0) {
    return {
      ready: false,
      level: 'neutral',
      quadrant: 'neutral',
      quadrantLabel: '外盘连接中',
      quadrantNote: '正在聚合美股、日韩、虚拟币、黄金白银、大宗商品与期货实时报价',
      label: '外盘连接中',
      score: 60,
      positionCap: null,
      summary: '等待富时A50、纳指期货、日韩亚太、比特币、金银与原油伦铜实时行情',
      reasons: [],
      buckets: {
        usRiskPct: null,
        asiaTechPct: null,
        fxPressurePct: null,
        oilPct: null,
        goldPct: null,
        silverPct: null,
        copperPct: null,
        btcPct: null,
        ethPct: null,
        nqPct: null,
        dxyPct: null,
        cnhPct: null,
      },
      crossMarket,
    };
  }

  const bySym = new Map(items.map((i) => [i.symbol, i]));
  const a50 = bySym.get('CHA50');
  const nq = bySym.get('NQ');
  const hsi = bySym.get('HSI');
  const hstech = bySym.get('HSTECH');
  const n225 = bySym.get('N225');
  const kospi = bySym.get('KOSPI');
  const twii = bySym.get('TWII');
  const spx = bySym.get('SPX');
  const ixic = bySym.get('IXIC');
  const dji = bySym.get('DJI');
  const xau = bySym.get('XAU');
  const xag = bySym.get('XAG');
  const cl = bySym.get('CL');
  const cad = bySym.get('CAD');
  const btc = bySym.get('BTC');
  const eth = bySym.get('ETH');
  const dxy = bySym.get('DXY');
  const cnh = bySym.get('USDCNH');

  const usRiskPct = avgDefined([spx?.changePct, ixic?.changePct, dji?.changePct, nq?.changePct]);
  const asiaSemiAvg = avgDefined([n225?.changePct, kospi?.changePct, twii?.changePct]);
  const hkA50Avg = avgDefined([a50?.changePct, hsi?.changePct, hstech?.changePct]);
  const asiaTechPct =
    hkA50Avg !== null && asiaSemiAvg !== null
      ? Number((hkA50Avg * 0.65 + asiaSemiAvg * 0.35).toFixed(2))
      : hkA50Avg ?? asiaSemiAvg;
  const fxPressurePct =
    cnh || dxy
      ? Number(
          (((cnh?.changePct ?? 0) * 0.6 + (dxy?.changePct ?? 0) * 0.4)).toFixed(2)
        )
      : null;

  const eqWeighted =
    (a50?.changePct ?? 0) * 0.32 +
    (((hsi?.changePct ?? 0) + (hstech?.changePct ?? 0)) / 2) * 0.25 +
    (asiaSemiAvg ?? 0) * 0.18 +
    (usRiskPct ?? 0) * 0.25;

  let score = 60 + clamp(eqWeighted * 14, -26, 22);
  const reasons: string[] = [];

  if (a50 && a50.changePct <= -0.8) {
    reasons.push(`A50期指承压(${a50.changePct.toFixed(2)}%)`);
  } else if (a50 && a50.changePct >= 0.8) {
    reasons.push(`A50偏强(${a50.changePct >= 0 ? '+' : ''}${a50.changePct.toFixed(2)}%)`);
  }

  if (asiaSemiAvg !== null) {
    if (asiaSemiAvg >= 1.1) {
      score += 5;
      reasons.push(`亚太日韩台制造/半导体链走强(+${asiaSemiAvg.toFixed(2)}%)`);
    } else if (asiaSemiAvg <= -1.3) {
      score -= 6;
      reasons.push(`亚太外围科技链回调(${asiaSemiAvg.toFixed(2)}%)`);
    }
  }

  if (usRiskPct !== null) {
    if (usRiskPct <= -1.2) {
      score -= 10;
      reasons.push(
        `美股/期指走弱(标普${spx?.changePct.toFixed(2) ?? '--'}%/纳指${ixic?.changePct.toFixed(2) ?? '--'}%)`
      );
    } else if (usRiskPct >= 1.0) {
      reasons.push(`美股风偏回暖(+${usRiskPct.toFixed(2)}%)`);
    }
  }

  if (btc) {
    if (btc.changePct <= -5.0) {
      score -= 6;
      reasons.push(`比特币大跌(${btc.changePct.toFixed(1)}%)预警高风偏去杠杆`);
    } else if (btc.changePct >= 4.0) {
      score += 3;
      reasons.push(`比特币大涨(+${btc.changePct.toFixed(1)}%)反映风险偏好偏强`);
    }
  }

  if (cnh && cnh.changePct >= 0.28) {
    score -= 12;
    reasons.push(`离岸RMB走贬(+${cnh.changePct.toFixed(2)}%)压制外资`);
  } else if (cnh && cnh.changePct <= -0.25) {
    score += 5;
    reasons.push(`离岸RMB升值(${cnh.changePct.toFixed(2)}%)吸引北向`);
  }
  if (dxy && dxy.changePct >= 0.45) {
    score -= 8;
    reasons.push(`美元指数走强(+${dxy.changePct.toFixed(2)}%)`);
  }

  if (cl && cl.changePct >= 2.2 && eqWeighted < 0) {
    score -= 9;
    reasons.push(`WTI原油急涨(+${cl.changePct.toFixed(2)}%)引发通胀/地缘担忧`);
  } else if (cl && cl.changePct <= -2.8 && eqWeighted < -0.3) {
    score -= 5;
    reasons.push(`WTI原油大跌(${cl.changePct.toFixed(2)}%)折射需求担忧`);
  }
  if (cad && cad.changePct >= 1.0 && (cl?.changePct ?? 0) <= 0.5) {
    score += 3;
    reasons.push(`伦铜走强(+${cad.changePct.toFixed(2)}%)支撑全球工业景气`);
  }

  if (xau && xau.changePct >= 1.2 && eqWeighted < -0.25) {
    score -= 10;
    reasons.push(`黄金避险急涨(+${xau.changePct.toFixed(2)}%)`);
  } else if (xau && xag && (xau.changePct >= 1.5 || xag.changePct >= 2.5)) {
    reasons.push(`金银贵金属走强(金+${xau.changePct.toFixed(1)}%/银+${xag.changePct.toFixed(1)}%)`);
  }

  score = Math.round(clamp(score, 10, 96));

  // Classify Cross-Asset Macro Quadrant
  let quadrant: MacroQuadrantKey = 'neutral';
  let quadrantLabel = '跨市场均衡';
  let quadrantNote = '美股日韩、汇率、虚拟币与金银商品暂无单边极值共振，外盘不构成硬约束。';

  if (
    ((cl && cl.changePct >= 1.8) || (xau && xau.changePct >= 1.2)) &&
    (eqWeighted <= -0.15 || (btc && btc.changePct <= -4.5))
  ) {
    quadrant = 'stagflation';
    quadrantLabel = '避险抗通胀占优';
    quadrantNote = '金银或能源飙升叠加风险资产/高波筹码回落，资金偏向防守与黄金资源对冲，追高题材需谨慎。';
  } else if (
    ((cnh && cnh.changePct >= 0.25) || (dxy && dxy.changePct >= 0.42)) &&
    eqWeighted <= 0.2
  ) {
    quadrant = 'tightening';
    quadrantLabel = '强美元抽血';
    quadrantNote = '美元走强/人民币承压形成新兴市场流动性逆风，外资易减仓权重蓝筹，需严控总仓位。';
  } else if (
    (usRiskPct ?? 0) >= 0.35 &&
    (asiaTechPct ?? 0) >= 0.25 &&
    (fxPressurePct ?? 0) <= 0.15
  ) {
    quadrant = 'goldilocks';
    quadrantLabel = '全球顺风做多';
    quadrantNote = '欧美与亚太风险资产同步走强且汇率温和，全球流动性偏宽松，利于进攻弹性主线。';
  } else if (
    (asiaTechPct ?? 0) >= 0.45 &&
    (usRiskPct ?? 0) < 0.25 &&
    (fxPressurePct ?? 0) <= 0.25
  ) {
    quadrant = 'asia_decouple';
    quadrantLabel = '亚太独立修复';
    quadrantNote = '欧美表现平平但A50/恒科与日韩台科技链领涨，东亚风险偏好独立回暖。';
  }

  let level: GlobalMacroLevel = 'neutral';
  let label = quadrant === 'neutral' ? '外盘平稳' : quadrantLabel;
  let positionCap: number | null = null;
  if (score <= 34) {
    level = 'shock';
    label = quadrant === 'stagflation' ? '避险动荡预警' : '全球避险动荡';
    positionCap = 45;
  } else if (score <= 48) {
    level = 'headwind';
    label = quadrant === 'tightening' ? '强美元抽血' : '外盘风险承压';
    positionCap = 65;
  } else if (score >= 70) {
    level = 'tailwind';
    label = quadrant === 'asia_decouple' ? '亚太独立修复' : '全球顺风配合';
  }

  const keyBrief = [
    a50 ? `A50 ${fmtPct(a50.changePct)}` : null,
    asiaSemiAvg !== null ? `日韩台 ${fmtPct(asiaSemiAvg)}` : null,
    ixic ? `纳指 ${fmtPct(ixic.changePct)}` : null,
    btc ? `BTC ${fmtPct(btc.changePct, 1)}` : null,
    xau ? `金 ${fmtPct(xau.changePct, 1)}` : null,
    xag ? `银 ${fmtPct(xag.changePct, 1)}` : null,
    cl ? `油 ${fmtPct(cl.changePct, 1)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    ready: true,
    level,
    quadrant,
    quadrantLabel,
    quadrantNote,
    label,
    score,
    positionCap,
    summary: reasons.length > 0 ? `${reasons.join('；')}（${keyBrief}）` : keyBrief,
    reasons,
    buckets: {
      usRiskPct,
      asiaTechPct,
      fxPressurePct,
      oilPct: cl ? Number(cl.changePct.toFixed(2)) : null,
      goldPct: xau ? Number(xau.changePct.toFixed(2)) : null,
      silverPct: xag ? Number(xag.changePct.toFixed(2)) : null,
      copperPct: cad ? Number(cad.changePct.toFixed(2)) : null,
      btcPct: btc ? Number(btc.changePct.toFixed(2)) : null,
      ethPct: eth ? Number(eth.changePct.toFixed(2)) : null,
      nqPct: nq ? Number(nq.changePct.toFixed(2)) : null,
      dxyPct: dxy ? Number(dxy.changePct.toFixed(2)) : null,
      cnhPct: cnh ? Number(cnh.changePct.toFixed(2)) : null,
    },
    crossMarket,
  };
}

/**
 * Dual Trap vs Crash-Bottom Confirmation Model:
 * Detects:
 * 1) Bull-trap / distribution rallies (20-80 split, institutional dump while retail buys, low seal rate)
 * 2) Crash / capitulation bottom windows (extreme oversold + National Team real dip-buy + smart money reversal)
 */
export function evaluateMarketTrapOrBottom(params: {
  marketFlow: MarketFlowPayload;
  caution: CautionEvaluation;
  etfShares?: EtfSharesPayload | null;
  alertCount?: number;
  globalMacro: GlobalMacroSignal;
}): MarketTrapBottomEvaluation {
  const {
    marketFlow,
    caution,
    etfShares,
    alertCount = 0,
    globalMacro,
  } = params;

  const breadth = marketFlow.breadth;
  const fourTier = marketFlow.fourTierFlow;
  const sentiment = marketFlow.sentimentPool;
  const hs300 = marketFlow.indices.find((i) => i.symbol === 'sh000300')?.changePct ?? 0;
  const zz1000 = marketFlow.indices.find((i) => i.symbol === 'sh000852')?.changePct ?? 0;

  const totalCount =
    (breadth?.allStocksUp ?? 0) +
    (breadth?.allStocksDown ?? 0) +
    (breadth?.allStocksFlat ?? 0);
  const upRatio = totalCount > 0 ? ((breadth?.allStocksUp ?? 0) / totalCount) * 100 : 50;
  const downCount = breadth?.allStocksDown ?? 0;
  const superYi = fourTier?.superLargeYi ?? 0;
  const mainYi = fourTier?.mainYi ?? marketFlow.totalSectorMainNetYi ?? 0;
  const smallYi = fourTier?.smallYi ?? 0;
  const sealRate = sentiment?.sealRatePct ?? 80;
  const limitDown = sentiment?.limitDownCount ?? 0;
  const limitUp = sentiment?.limitUpCount ?? 0;

  // --- A. Bull Trap Scoring ---
  let trapScore = 0;
  const trapSignals: string[] = [];

  if (hs300 >= 0.25 && (upRatio < 40 || hs300 - zz1000 >= 1.15)) {
    trapScore += 32;
    trapSignals.push(
      `二八虚拉掩护：沪深300(${hs300 >= 0 ? '+' : ''}${hs300.toFixed(2)}%)偏强但全A仅${upRatio.toFixed(0)}%上涨`
    );
  }

  if ((hs300 >= 0.1 || upRatio >= 50) && superYi <= -35 && smallYi >= 40) {
    trapScore += 30;
    trapSignals.push(
      `借势派发：超大单净卖${Math.abs(superYi).toFixed(0)}亿而散户小单接盘+${smallYi.toFixed(0)}亿`
    );
  } else if (hs300 >= 0.3 && mainYi <= -100) {
    trapScore += 22;
    trapSignals.push(`指数翻红但主力大幅流出(${mainYi.toFixed(0)}亿)`);
  }

  if (sentiment && sealRate < 62 && limitUp >= 20) {
    trapScore += 20;
    trapSignals.push(`炸板诱多：封板率跌至 ${sealRate.toFixed(0)}%`);
  }

  if (
    caution.stealthDistribution ||
    ((etfShares?.period5dNetFlowYi ?? 0) <= -50 && hs300 >= 0.3) ||
    (globalMacro.level === 'shock' && hs300 >= 0.2)
  ) {
    trapScore += 24;
    trapSignals.push(
      caution.stealthDistribution
        ? '护盘暗撤背离：近5日大盘ETF与超大单暗中流出'
        : globalMacro.level === 'shock'
          ? '外盘动荡下的逆势虚拉，防补跌'
          : '大盘ETF近5日逢反弹净赎回'
    );
  }
  trapScore = Math.round(clamp(trapScore, 0, 100));

  // --- B. Panic / Crash Bottom Window Scoring ---
  let bottomScore = 0;
  const bottomSignals: string[] = [];

  const recentDipBuyYi = (etfShares?.dailyFlowBars ?? [])
    .slice(-3)
    .filter((b) => b.isDipBuy || (b.hs300ChangePct <= -0.5 && b.netFlowYi >= 60))
    .reduce((s, b) => s + b.netFlowYi, 0);

  if (upRatio <= 22 || limitDown >= 25 || (hs300 <= -1.2 && downCount >= 3800)) {
    bottomScore += 30;
    bottomSignals.push(
      `情绪冰点超跌：全A仅${upRatio.toFixed(0)}%上涨（跌停 ${limitDown} 只）`
    );
  }

  if ((alertCount >= 2 && hs300 < 0.1) || recentDipBuyYi >= 100) {
    bottomScore += 35;
    bottomSignals.push(
      recentDipBuyYi >= 100
        ? `汪汪队真金白银逆势扫货：近3日大跌日累计申购+${recentDipBuyYi.toFixed(0)}亿`
        : `盘中 ${alertCount} 只核心大盘ETF逆势放量托底`
    );
  }

  if (superYi >= 30 && smallYi <= -30) {
    bottomScore += 25;
    bottomSignals.push(
      `聪明钱先于散户止跌：散户割肉(${smallYi.toFixed(0)}亿)而机构超大单扫货+${superYi.toFixed(0)}亿`
    );
  }

  if (recentDipBuyYi >= 100 && upRatio >= 62 && limitDown <= 5 && sealRate >= 75) {
    bottomScore += 16;
    bottomSignals.push('大跌抄底后赚钱效应快速修复（封板稳）');
  }
  bottomScore = Math.round(clamp(bottomScore, 0, 100));

  // --- C. Bear Trap / Shakeout Wash Scoring (Index dip & retail panic while smart money absorbs) ---
  let bearTrapScore = 0;
  const bearTrapSignals: string[] = [];

  if ((hs300 <= -0.2 || upRatio < 40) && smallYi <= -20) {
    bearTrapScore += 28;
    bearTrapSignals.push(
      `恐慌交筹：盘面走弱(全A涨 ${upRatio.toFixed(0)}%)且散户小单流出 ${Math.abs(smallYi).toFixed(0)}亿`
    );
  }
  if (superYi >= 25 || (alertCount >= 1 && hs300 < 0.05)) {
    bearTrapScore += 32;
    bearTrapSignals.push(
      superYi >= 25
        ? `逆势吸筹：机构超大单逢绿盘净买入 +${superYi.toFixed(0)}亿`
        : `宽基脉冲护盘：${alertCount} 只核心大盘ETF趁回踩放量承接`
    );
  }
  if (limitDown <= 8 && sealRate >= 72) {
    bearTrapScore += 18;
    bearTrapSignals.push(`非踩踏环境：跌停仅 ${limitDown} 只且封板率 ${sealRate.toFixed(0)}% 维持韧性`);
  }
  bearTrapScore = Math.round(clamp(bearTrapScore, 0, 100));

  let status: TrapBottomStatus = 'normal';
  let badge = '多空常态震荡';
  let verdict = '盘面暂未出现极端的“刻意诱多派发”“诱空洗盘”或“恐慌出清抄底”极值信号。';

  if (trapScore >= 55) {
    status = 'bull_trap';
    badge = '诱多陷阱警报';
    verdict = `疑似拉升诱骗接盘（诱多得分 ${trapScore}/100），量价与大资金背离明显，严禁冲动追高接盘。`;
  } else if (bottomScore >= 55) {
    status = 'bottom_window';
    badge = '恐慌抄底观察窗';
    verdict = `具备恐慌出清与机构真金白银承接特征（抄底得分 ${bottomScore}/100），可分批左侧低吸试错。`;
  } else if (bearTrapScore >= 52 && trapScore < 40 && caution.level !== 'evacuate') {
    status = 'bear_trap';
    badge = '诱空洗盘吸筹';
    verdict = `疑似借绿盘恐慌洗盘（诱空得分 ${bearTrapScore}/100），筹码向大资金集中，勿在地板恐慌割肉。`;
  } else if (trapScore >= 30) {
    status = 'trap_watch';
    badge = '留意诱多苗头';
    verdict = `盘中出现大资金分歧兑现迹象（诱多得分 ${trapScore}/100），重点盯防尾盘机构是否回流。`;
  }

  return {
    status,
    badge,
    trapScore,
    bearTrapScore,
    bottomScore,
    verdict,
    trapSignals,
    bearTrapSignals,
    bottomSignals,
  };
}

const SURGE_ALERT_CODES = new Set([8201, 8202, 4, 8193, 64]);
const PLUNGE_ALERT_CODES = new Set([8203, 8204, 32, 8194, 128]);

/**
 * High-Frequency Quant / Algo Activity & "Electric Fan" Rotation Evaluator:
 * Infers programmatic fast-in/fast-out churning from observable tape micro-signals
 * (unusual intraday surge/plunge burst ratio, broken limit-ups, 5D hot sector pullbacks,
 * HS300-vs-ZZ1000 spread, and medium-order divergence) without fabricating proprietary seat tags.
 */
export function evaluateQuantAlgoActivity(params: {
  marketFlow: MarketFlowPayload | null;
  unusualAlerts?: UnusualAlertItem[];
}): QuantAlgoEvaluation {
  const { marketFlow, unusualAlerts = [] } = params;
  if (!marketFlow) {
    return {
      level: 'calm',
      score: 0,
      badge: '量化脉搏监测中',
      headline: '等待盘口异动、涨跌停炸板率与板块轮动数据就绪...',
      signals: [],
      metrics: {
        zbCount: 0,
        sealRatePct: 0,
        surgeCount: 0,
        plungeCount: 0,
        hotPullbackCount: 0,
        twoEightAbsPct: 0,
      },
    };
  }

  const sentiment = marketFlow.sentimentPool;
  const fourTier = marketFlow.fourTierFlow;
  const zbCount = sentiment?.zbCount ?? 0;
  const sealRatePct = sentiment?.sealRatePct ?? 80;
  const limitUp = sentiment?.limitUpCount ?? 0;

  let surgeCount = 0;
  let plungeCount = 0;
  for (const item of unusualAlerts) {
    if (SURGE_ALERT_CODES.has(item.typeCode)) surgeCount++;
    else if (PLUNGE_ALERT_CODES.has(item.typeCode)) plungeCount++;
  }

  const sectorMap = new Map((marketFlow.sectors ?? []).map((s) => [s.code, s]));
  const rotTop = (marketFlow.sectorRotation5d?.rows ?? []).slice(0, 6);
  const hotPullbackCount = rotTop.filter((r) => {
    const live = sectorMap.get(r.code);
    return r.net5dYi >= 35 && live && live.mainNetInflowYi <= -3;
  }).length;

  const hs300Chg = marketFlow.indices.find((i) => i.symbol === 'sh000300')?.changePct ?? 0;
  const zz1000Chg = marketFlow.indices.find((i) => i.symbol === 'sh000852')?.changePct ?? 0;
  const twoEightAbsPct = Number(Math.abs(hs300Chg - zz1000Chg).toFixed(2));

  let score = 12;
  const signals: string[] = [];

  if (sentiment && (zbCount >= 22 || (sealRatePct < 66 && limitUp >= 15))) {
    score += 26;
    signals.push(
      `炸板脉冲频繁：炸板 ${zbCount} 只（封板率 ${sealRatePct.toFixed(0)}%），追板容错率偏低`
    );
  } else if (sentiment && zbCount >= 14) {
    score += 14;
    signals.push(`盘中炸板增至 ${zbCount} 只，短线封板分歧抬头`);
  }

  if (hotPullbackCount >= 2) {
    score += 26;
    signals.push(
      `电风扇高切低：近5日 ${hotPullbackCount} 个吸金热门主线今日转头净流出`
    );
  } else if (hotPullbackCount === 1) {
    score += 12;
    signals.push('前期领涨主线出现分歧回吐与高切低切换');
  }

  if (surgeCount >= 12 && plungeCount >= 12) {
    score += 22;
    signals.push(
      `高频多空拉锯：盘中急拉异动 ${surgeCount} 次与跳水/开板 ${plungeCount} 次高频交织`
    );
  } else if (plungeCount >= 18 && plungeCount > surgeCount * 1.3) {
    score += 20;
    signals.push(
      `程序化集中兑现：高台跳水/炸板异动(${plungeCount}次)显著多于主动扫货(${surgeCount}次)`
    );
  } else if (surgeCount >= 20 && plungeCount >= 6) {
    score += 10;
    signals.push(`盘口高频脉冲点火活跃（急拉 ${surgeCount} 次 / 回落 ${plungeCount} 次）`);
  }

  if (twoEightAbsPct >= 1.1) {
    score += 15;
    signals.push(`大小盘撕裂：沪深300与中证1000日内剪刀差达 ${twoEightAbsPct.toFixed(2)}%`);
  }

  if (
    fourTier &&
    Math.abs(fourTier.mediumYi) >= 35 &&
    Math.sign(fourTier.mediumYi) !== Math.sign(fourTier.superLargeYi)
  ) {
    score += 12;
    signals.push(
      `中单拆单反向对敲（中单 ${fourTier.mediumYi >= 0 ? '+' : ''}${fourTier.mediumYi.toFixed(0)}亿 vs 超大单 ${fourTier.superLargeYi >= 0 ? '+' : ''}${fourTier.superLargeYi.toFixed(0)}亿）`
    );
  }

  score = Math.round(clamp(score, 0, 100));

  let level: QuantAlgoLevel = 'calm';
  let badge = '量化节奏平稳';
  let headline = '盘口炸板与主线高切低换手温和，主线持仓容错度较高。';

  if (score >= 58) {
    level = 'churn_alert';
    badge = '量化高频收割警报';
    headline = `电风扇快切与冲高跳水异动密集（强度 ${score}/100），极易追高吃面，只埋伏回踩低位分支。`;
  } else if (score >= 34) {
    level = 'rotating';
    badge = '量化高频轮动';
    headline = `板块高切低与盘中脉冲换手加快（强度 ${score}/100），少追直线急拉脉冲、重低吸轮动。`;
  }

  return {
    level,
    score,
    badge,
    headline,
    signals,
    metrics: {
      zbCount,
      sealRatePct,
      surgeCount,
      plungeCount,
      hotPullbackCount,
      twoEightAbsPct,
    },
  };
}

/**
 * Institutional Two-Layer Risk Budgeting Model (Vol-Target Core + Tactical Half-Kelly):
 * 1) Computes 20D realized annualized volatility and derives an institutional 11% Vol-Target cap.
 * 2) Computes BOTH 20D Trend Z-Score (price vs MA20) and 5D Short-Term Momentum Z-Score.
 * 3) Computes Tactical Half-Kelly active alpha overlay (0% means zero momentum-chasing edge).
 */
function evaluateWallStreetRiskModel(params: {
  dailyFactors: number[];
  composite: number;
  trapBottom: MarketTrapBottomEvaluation;
  globalMacro: GlobalMacroSignal;
  caution: CautionEvaluation;
}): WallStreetRiskModel {
  const { dailyFactors, composite, trapBottom, globalMacro, caution } = params;

  const dailyReturns: number[] = [];
  for (let i = 1; i < dailyFactors.length; i++) {
    const prev = dailyFactors[i - 1];
    const curr = dailyFactors[i];
    if (prev > 0 && curr > 0) {
      dailyReturns.push((curr - prev) / prev);
    }
  }

  const recentRets = dailyReturns.slice(-20);
  let realizedVol20dPct: number | null = null;
  let dailyVolDecimal: number | null = null;
  if (recentRets.length >= 5) {
    const mean = recentRets.reduce((s, r) => s + r, 0) / recentRets.length;
    const variance =
      recentRets.reduce((s, r) => s + (r - mean) ** 2, 0) /
      Math.max(1, recentRets.length - 1);
    dailyVolDecimal = Math.sqrt(variance);
    realizedVol20dPct = Number((dailyVolDecimal * Math.sqrt(252) * 100).toFixed(1));
  }

  let volRegime: WallStreetRiskModel['volRegime'] = '常态波动';
  if (realizedVol20dPct !== null) {
    if (realizedVol20dPct >= 23) volRegime = '高波警报';
    else if (realizedVol20dPct < 15) volRegime = '低波稳态';
  }

  // Layer 1 Institutional Vol-Target Ceiling (target 11% annualized vol / realized vol)
  const volTargetCapPct =
    realizedVol20dPct !== null
      ? Math.round(clamp((11 / Math.max(10, realizedVol20dPct)) * 100, 25, 90))
      : 60;

  // 20D Trend Z-Score: Price vs MA20 normalized by 20D expected volatility band
  let trendZScore20d: number | null = null;
  if (dailyFactors.length >= 15 && dailyVolDecimal && dailyVolDecimal > 1e-5) {
    const win20 = dailyFactors.slice(-20);
    const ma20 = win20.reduce((s, v) => s + v, 0) / win20.length;
    const latest = dailyFactors[dailyFactors.length - 1];
    const devRatio = (latest - ma20) / ma20;
    const band20 = dailyVolDecimal * Math.sqrt(20);
    if (band20 > 1e-5) {
      trendZScore20d = Number(clamp(devRatio / band20, -3.5, 3.5).toFixed(2));
    }
  }

  // Rolling 5D short-term pulse Z-Score against available window
  let momentumZScore: number | null = null;
  if (dailyFactors.length >= 12) {
    const roll5: number[] = [];
    for (let i = 5; i < dailyFactors.length; i++) {
      if (dailyFactors[i - 5] > 0) {
        roll5.push((dailyFactors[i] - dailyFactors[i - 5]) / dailyFactors[i - 5]);
      }
    }
    if (roll5.length >= 6) {
      const latest5 = roll5[roll5.length - 1];
      const mean5 = roll5.reduce((s, r) => s + r, 0) / roll5.length;
      const std5 = Math.sqrt(
        roll5.reduce((s, r) => s + (r - mean5) ** 2, 0) /
          Math.max(1, roll5.length - 1)
      );
      if (std5 > 1e-5) {
        momentumZScore = Number(clamp((latest5 - mean5) / std5, -3, 3).toFixed(2));
      }
    }
  }

  // Win probability & reward/risk ratio calibrated from composite, macro, & trap/bottom state
  let winProb = 0.38 + ((composite - 30) / 70) * 0.28;
  if (globalMacro.level === 'shock') winProb -= 0.06;
  else if (globalMacro.level === 'tailwind') winProb += 0.04;
  if (trapBottom.status === 'bull_trap') winProb -= 0.07;
  else if (trapBottom.status === 'bottom_window' || trapBottom.status === 'bear_trap') {
    winProb += 0.04;
  }
  if (caution.level === 'evacuate') winProb -= 0.08;
  winProb = clamp(winProb, 0.3, 0.68);

  let rewardRiskRatio = 1.25 + ((composite - 50) / 50) * 0.45;
  if (trapBottom.status === 'bottom_window' || trapBottom.status === 'bear_trap') {
    rewardRiskRatio += 0.35;
  }
  if (trapBottom.status === 'bull_trap') rewardRiskRatio -= 0.35;
  if (volRegime === '高波警报') rewardRiskRatio -= 0.18;
  rewardRiskRatio = Number(clamp(rewardRiskRatio, 0.85, 2.35).toFixed(2));

  // Layer 2 Tactical Half-Kelly f* = 0.5 * (p * b - (1 - p)) / b
  const rawKelly = (winProb * rewardRiskRatio - (1 - winProb)) / rewardRiskRatio;
  let halfKellyPct = Math.round(clamp(rawKelly * 0.5 * 100, 0, 80));
  if (caution.level === 'evacuate') halfKellyPct = Math.min(halfKellyPct, 25);

  const winProbPct = Math.round(winProb * 100);
  const parts = [
    realizedVol20dPct !== null
      ? `20日波动率 ${realizedVol20dPct}% (${volRegime} · 波控上限 ${volTargetCapPct}%)`
      : `波控上限 ${volTargetCapPct}%`,
    trendZScore20d !== null
      ? `20日趋势Z ${trendZScore20d >= 0 ? '+' : ''}${trendZScore20d}σ`
      : null,
    momentumZScore !== null
      ? `5日脉冲Z ${momentumZScore >= 0 ? '+' : ''}${momentumZScore}σ`
      : null,
    `赔率 ${rewardRiskRatio}:1 · 胜率 ${winProbPct}%`,
    halfKellyPct === 0 ? '战术加仓凯利 0%(只守底仓禁追攻)' : `战术凯利加成 +${halfKellyPct}%`,
  ].filter(Boolean);

  return {
    realizedVol20dPct,
    volRegime,
    volTargetCapPct,
    trendZScore20d,
    momentumZScore,
    winProbPct,
    rewardRiskRatio,
    halfKellyPct,
    guardrailSummary: parts.join(' · '),
  };
}

/**
 * 4-Factor Market Regime & Position Sizing Engine:
 * 1) Smart Money Divergence (30%): institutional super-large vs retail small orders + main net
 * 2) Breadth & Short-Term Sentiment (25%): rise ratio + limit-up/down spread + seal rate
 * 3) Leverage & Support Pulse (20%): margin net buy + ETF rescue score + 5D flow
 * 4) National Team Safety & Hard Cap (25%): retreat caution radar caps max position sizing
 */
export function evaluateMarketQuantAdvice(params: {
  marketFlow: MarketFlowPayload | null;
  caution: CautionEvaluation;
  resonanceScore?: ResonanceScore;
  etfShares?: EtfSharesPayload | null;
  dailyTrajectory?: DailyTrajectoryPoint[];
  longData?: LongTrajectoryPayload | null;
  alertCount?: number;
  unusualAlerts?: UnusualAlertItem[];
}): MarketQuantAdvice {
  const {
    marketFlow,
    caution,
    resonanceScore,
    etfShares,
    dailyTrajectory,
    longData,
    alertCount = 0,
    unusualAlerts = [],
  } = params;

  if (!marketFlow) {
    const emptyGlobal = evaluateGlobalMacroSignal([]);
    const emptyQuantAlgo = evaluateQuantAlgoActivity({ marketFlow: null });
    return {
      ready: false,
      score: 50,
      regime: '控仓防守',
      positionMin: 30,
      positionMax: 45,
      positionMid: 38,
      styleBias: '均衡轮动',
      headline: '正在聚合资金流、市场宽度与护盘因子...',
      actionRules: ['等待今日两市资金流与情绪数据落盘后给出量化仓位模型。'],
      factors: [],
      globalMacro: emptyGlobal,
      trapBottom: {
        status: 'normal',
        badge: '校准中',
        trapScore: 0,
        bearTrapScore: 0,
        bottomScore: 0,
        verdict: '等待实盘数据接入...',
        trapSignals: [],
        bearTrapSignals: [],
        bottomSignals: [],
      },
      quantAlgo: emptyQuantAlgo,
      riskModel: {
        realizedVol20dPct: null,
        volRegime: '常态波动',
        volTargetCapPct: 60,
        trendZScore20d: null,
        momentumZScore: null,
        winProbPct: 48,
        rewardRiskRatio: 1.2,
        halfKellyPct: 0,
        guardrailSummary: '等待20日历史序列与盘面因子落盘后计算波控线与战术凯利',
      },
      macroDiagnosis: {
        cyclePhase: '结构震荡',
        cycleTone: 'cyan',
        tacticalBadge: '模型校准中',
        isBullTrap: false,
        isBearTrap: false,
        isCrash: false,
        isBearMarket: false,
        isBottomWindow: false,
        hs300Ret5dPct: null,
        hs300Ret20dPct: null,
        hs300Ret40dPct: null,
        drawdownFromHighPct: null,
        vsMa20Pct: null,
        mainForce20dYi: null,
        mainForce40dYi: null,
        twoEightSpreadPct: 0,
        summaryVerdict: '正在拉取40日趋势、全A宽度与主力四维流水...',
        actionInstruction: '数据就绪前保持观察，不急于重仓开仓',
        doList: ['等待开盘或实盘行情就绪'],
        dontList: ['盲目市价追单'],
        reversalWatch: '等待两市四维流向、涨跌比与ETF申赎完整落盘',
      },
    };
  }

  const globalMacro = evaluateGlobalMacroSignal(marketFlow.globalWindvanes);
  const trapBottom = evaluateMarketTrapOrBottom({
    marketFlow,
    caution,
    etfShares,
    alertCount,
    globalMacro,
  });
  const quantAlgo = evaluateQuantAlgoActivity({
    marketFlow,
    unusualAlerts,
  });

  const fourTier = marketFlow.fourTierFlow;
  const margin = marketFlow.marginFlow;
  const breadth = marketFlow.breadth;
  const sentiment = marketFlow.sentimentPool;

  // Factor 1: Smart Money Divergence (0..100, weight 30%)
  const mainNet = fourTier?.mainYi ?? marketFlow.totalSectorMainNetYi ?? 0;
  const superYi = fourTier?.superLargeYi ?? mainNet * 0.6;
  const smallYi = fourTier?.smallYi ?? -mainNet * 0.5;
  const smartRetailSpread = superYi - smallYi;

  let smartScore = 50 + clamp(mainNet / 6, -24, 24) + clamp(smartRetailSpread / 12, -20, 20);
  if (superYi < -30 && smallYi > 30) smartScore -= 8; // classic retail bag-holding penalty
  if (superYi > 30 && smallYi < -30) smartScore += 6; // smart money accumulation bonus
  smartScore = Math.round(clamp(smartScore, 5, 98));

  const smartNote =
    superYi < -30 && smallYi > 30
      ? '超大单卖出·小单接盘背离'
      : mainNet >= 50
        ? `主力净流入 ${mainNet.toFixed(0)}亿`
        : mainNet <= -50
          ? `主力净流出 ${Math.abs(mainNet).toFixed(0)}亿`
          : '大资金观望平衡';

  // Factor 2: Breadth & Sentiment (0..100, weight 25%)
  const totalCount =
    (breadth?.allStocksUp ?? 0) +
    (breadth?.allStocksDown ?? 0) +
    (breadth?.allStocksFlat ?? 0);
  const upRatio = totalCount > 0 ? ((breadth?.allStocksUp ?? 0) / totalCount) * 100 : 50;
  let sentScore = 40 + (upRatio - 50) * 0.9;
  if (sentiment) {
    const netLimitDiff = sentiment.limitUpCount - sentiment.limitDownCount;
    sentScore += clamp(netLimitDiff * 0.35, -18, 18);
    if (sentiment.sealRatePct > 0 && sentiment.sealRatePct < 65) {
      sentScore -= clamp((65 - sentiment.sealRatePct) * 0.6, 0, 15);
    } else if (sentiment.sealRatePct >= 78) {
      sentScore += 5;
    }
    if (sentiment.maxStreak >= 5) sentScore += 4;
  }
  sentScore = Math.round(clamp(sentScore, 5, 98));
  const sentNote = sentiment
    ? `涨占比 ${upRatio.toFixed(0)}% · 封板${sentiment.sealRatePct.toFixed(0)}%`
    : `全A上涨占比 ${upRatio.toFixed(0)}%`;

  // Factor 3: Leverage & ETF Rescue Support (0..100, weight 20%)
  let levScore = 50;
  if (margin) {
    levScore += clamp(margin.netBuyYi * 0.25, -18, 18);
  }
  if (resonanceScore) {
    levScore += clamp((resonanceScore.totalScore - 40) * 0.35, -10, 20);
  }
  if (etfShares) {
    levScore += clamp(etfShares.period5dNetFlowYi * 0.12, -16, 16);
  }
  if (alertCount >= 2) levScore += 6;
  levScore = Math.round(clamp(levScore, 5, 98));
  const levNote = margin
    ? `两融${margin.netBuyYi >= 0 ? '加仓' : '偿还'}${Math.abs(margin.netBuyYi).toFixed(0)}亿`
    : '观察杠杆意愿';

  // Factor 4: National Team Safety Factor (0..100, weight 25%) + Hard Ceiling
  let teamScore = 76;
  if (caution.level === 'evacuate') {
    teamScore = 18;
  } else if (caution.level === 'caution') {
    teamScore = caution.retreatReasons.length > 0 ? 38 : 48;
  } else {
    teamScore = alertCount >= 1 || (etfShares?.period5dNetFlowYi ?? 0) > 30 ? 88 : 74;
  }
  const teamNote = caution.retreatHeadline;

  const composite = Math.round(
    smartScore * 0.25 +
      sentScore * 0.2 +
      levScore * 0.15 +
      teamScore * 0.25 +
      globalMacro.score * 0.15
  );

  // Pre-compute daily factors so Risk-Parity / Half-Kelly guardrails inform position limits
  const dailyPts = (dailyTrajectory ?? []).filter(
    (d) => typeof d.indexCumPct?.hs300 === 'number'
  );
  const dailyFactors = dailyPts.map((d) => 1 + (d.indexCumPct?.hs300 ?? 0) / 100);
  const riskModel = evaluateWallStreetRiskModel({
    dailyFactors,
    composite,
    trapBottom,
    globalMacro,
    caution,
  });

  // Style & Multi-horizon trend & drawdown analysis (computed before sizing caps so trap/crash limits stay 100% consistent)
  const hs300 = marketFlow.indices.find((i) => i.symbol === 'sh000300');
  const cyb = marketFlow.indices.find((i) => i.symbol === 'sz399006');
  const zz1000 = marketFlow.indices.find((i) => i.symbol === 'sh000852');
  const long1yPts = (longData?.horizons?.['1y']?.points ?? []).filter(
    (p) => p.hs300Close > 0
  );
  const liveHs300 = hs300?.price && hs300.price > 0 ? hs300.price : null;
  const lastFactor =
    dailyFactors.length > 0 ? dailyFactors[dailyFactors.length - 1] : null;

  const hs300Ret5dPct =
    lastFactor && dailyFactors.length >= 6 && dailyFactors[dailyFactors.length - 6] > 0
      ? Number(
          (
            ((lastFactor - dailyFactors[dailyFactors.length - 6]) /
              dailyFactors[dailyFactors.length - 6]) *
            100
          ).toFixed(2)
        )
      : null;
  const hs300Ret20dPct =
    lastFactor && dailyFactors.length >= 20 && dailyFactors[dailyFactors.length - 20] > 0
      ? Number(
          (
            ((lastFactor - dailyFactors[dailyFactors.length - 20]) /
              dailyFactors[dailyFactors.length - 20]) *
            100
          ).toFixed(2)
        )
      : null;
  const hs300Ret40dPct =
    lastFactor && dailyFactors.length >= 25 && dailyFactors[0] > 0
      ? Number((((lastFactor - dailyFactors[0]) / dailyFactors[0]) * 100).toFixed(2))
      : null;

  let drawdownFromHighPct: number | null = null;
  if (liveHs300 && long1yPts.length > 0) {
    const peak1y = Math.max(...long1yPts.map((p) => p.hs300Close), liveHs300);
    if (peak1y > 0) {
      drawdownFromHighPct = Number((((liveHs300 - peak1y) / peak1y) * 100).toFixed(2));
    }
  } else if (lastFactor && dailyFactors.length > 0) {
    const peakFactor = Math.max(...dailyFactors);
    if (peakFactor > 0) {
      drawdownFromHighPct = Number(
        (((lastFactor - peakFactor) / peakFactor) * 100).toFixed(2)
      );
    }
  }

  const ma20Factors = dailyFactors.slice(-20);
  const ma20Factor =
    ma20Factors.length >= 10
      ? ma20Factors.reduce((s, f) => s + f, 0) / ma20Factors.length
      : null;
  const vsMa20Pct =
    lastFactor && ma20Factor && ma20Factor > 0
      ? Number((((lastFactor - ma20Factor) / ma20Factor) * 100).toFixed(2))
      : null;

  const rawDailyPts = dailyTrajectory ?? [];
  const lastRawDaily = rawDailyPts[rawDailyPts.length - 1];
  const mainForce40dYi =
    rawDailyPts.length >= 2
      ? Number(lastRawDaily.cumMainForceYi.toFixed(1))
      : null;
  const idx20Base =
    rawDailyPts.length >= 21
      ? rawDailyPts[rawDailyPts.length - 21].cumMainForceYi
      : 0;
  const mainForce20dYi =
    rawDailyPts.length >= 21
      ? Number((lastRawDaily.cumMainForceYi - idx20Base).toFixed(1))
      : mainForce40dYi;

  const twoEightSpreadPct = Number(
    ((hs300?.changePct ?? 0) - (zz1000?.changePct ?? 0)).toFixed(2)
  );
  const limitDown = sentiment?.limitDownCount ?? 0;

  // Classify Macro Cycle & Crisis State
  const isCrash =
    (hs300Ret5dPct !== null && hs300Ret5dPct <= -5.5 && upRatio <= 30) ||
    (hs300Ret20dPct !== null && hs300Ret20dPct <= -11 && limitDown >= 20) ||
    limitDown >= 65 ||
    (upRatio <= 11 && (hs300?.changePct ?? 0) <= -2.0);

  const isBearMarket =
    !isCrash &&
    (((vsMa20Pct !== null && vsMa20Pct <= -1.8) ||
      (drawdownFromHighPct !== null && drawdownFromHighPct <= -7.5)) &&
      ((mainForce40dYi !== null && mainForce40dYi <= -300) ||
        (hs300Ret20dPct !== null && hs300Ret20dPct <= -3.5) ||
        caution.level === 'evacuate'));

  const isBottomWindow = trapBottom.status === 'bottom_window';
  const isBearTrap = trapBottom.status === 'bear_trap';
  const isBullTrap =
    trapBottom.status === 'bull_trap' ||
    (trapBottom.status === 'trap_watch' && (isBearMarket || isCrash));

  // Determine regime & hard position limits from retreat radar, bull-trap, global macro, Vol-Target & Half-Kelly cap
  let rawMax = Math.round(clamp(composite * 0.95 + 8, 20, 88));
  rawMax = Math.min(rawMax, riskModel.volTargetCapPct);
  let rawMin = Math.max(0, rawMax - 15);

  if (riskModel.volRegime === '高波警报') {
    rawMax = Math.min(rawMax, Math.max(25, riskModel.halfKellyPct + 15));
  } else if (riskModel.halfKellyPct > 0 && riskModel.halfKellyPct + 20 < rawMax) {
    rawMax = Math.min(rawMax, Math.max(30, riskModel.halfKellyPct + 20));
  }
  rawMin = Math.min(rawMin, Math.max(0, rawMax - 15));

  if (caution.level === 'evacuate') {
    rawMax = Math.min(rawMax, 30);
    rawMin = Math.min(rawMin, 10);
  } else if (caution.level === 'caution') {
    rawMax = Math.min(rawMax, 55);
    rawMin = Math.min(rawMin, 35);
  }

  if (globalMacro.positionCap !== null) {
    rawMax = Math.min(rawMax, globalMacro.positionCap);
    rawMin = Math.min(rawMin, Math.max(10, globalMacro.positionCap - 20));
  }

  if (isCrash && !isBottomWindow) {
    rawMax = Math.min(rawMax, 25);
    rawMin = Math.min(rawMin, 10);
  } else if (isBullTrap) {
    rawMax = Math.min(rawMax, 35);
    rawMin = Math.min(rawMin, 20);
  }

  // Round to neat 5% multiples for retail readability
  const positionMax = Math.round(rawMax / 5) * 5;
  const positionMin = Math.max(0, Math.round(rawMin / 5) * 5);
  const positionMid = Math.round((positionMin + positionMax) / 2);

  let regime: MarketRegime = '结构轮动';
  if (caution.level === 'evacuate' || composite < 36 || (isCrash && !isBottomWindow)) {
    regime = '撤退避险';
  } else if (
    isBullTrap ||
    globalMacro.level === 'shock' ||
    composite < 50 ||
    caution.level === 'caution'
  ) {
    regime = '控仓防守';
  } else if (composite >= 70 && caution.level === 'safe') {
    regime = '积极做多';
  }

  // Style Bias from HS300 vs Growth benchmarks (创业板 + 中证1000)
  const growthAvg =
    cyb && zz1000
      ? (cyb.changePct + zz1000.changePct) / 2
      : cyb?.changePct ?? zz1000?.changePct ?? 0;
  const sizeSpread = (hs300?.changePct ?? 0) - growthAvg;

  let styleBias: StyleBias = '均衡轮动';
  if (regime === '撤退避险') {
    styleBias = '防御控仓为主';
  } else if (sizeSpread >= 0.45 || alertCount >= 2) {
    styleBias = '偏权重蓝筹';
  } else if (sizeSpread <= -0.45 && upRatio >= 52) {
    styleBias = '偏中小成长';
  }

  // Plain-language action rules (max 2 crisp bullets)
  const actionRules: string[] = [];
  if (caution.level === 'evacuate') {
    actionRules.push(
      `触发汪汪队撤退信号（${caution.retreatReasons[0] ?? '连续净流出'}），总仓位建议压到 ${positionMax}% 以内`
    );
  } else if (caution.level === 'caution') {
    actionRules.push(
      `留意护盘/筹码分歧（${caution.retreatReasons[0] ?? '中长周期分歧'}），总仓位上限锁在 ${positionMax}%`
    );
  } else if (regime === '积极做多') {
    actionRules.push(
      `资金与赚钱效应共振，可顺势保持 ${positionMin}%~${positionMax}% 仓位，聚焦「${styleBias.replace('偏', '')}」主线`
    );
  } else {
    actionRules.push(
      `当前属结构轮动市，建议 ${positionMin}%~${positionMax}% 中等仓位高抛低吸，不追日内高潮`
    );
  }

  if (superYi < -40 && smallYi > 30) {
    actionRules.push('盘面呈“大资金卖·散户买”背离，收盘前谨慎接飞刀');
  } else if (sentiment && sentiment.sealRatePct > 0 && sentiment.sealRatePct < 65) {
    actionRules.push(
      `封板率偏低(${sentiment.sealRatePct.toFixed(0)}%)，短线只做低吸少打高位板`
    );
  } else if (alertCount >= 2 && (hs300?.changePct ?? 0) <= 0.2) {
    actionRules.push('多只核心大盘ETF放量托底，权重跌不动时勿盲目割在地板');
  } else {
    actionRules.push(`今日风格${styleBias}，优先看下方雷达净流入前排板块`);
  }

  let cyclePhase: MacroCyclePhase = '结构震荡';
  let cycleTone: MacroMarketDiagnosis['cycleTone'] = 'cyan';
  if (isCrash) {
    cyclePhase = '股灾踩踏';
    cycleTone = 'emerald';
  } else if (isBottomWindow && (isBearMarket || (drawdownFromHighPct ?? 0) <= -6)) {
    cyclePhase = '磨底筑底';
    cycleTone = 'purple';
  } else if (isBearMarket) {
    cyclePhase = '阴跌熊市';
    cycleTone = 'amber';
  } else if (
    composite >= 68 &&
    caution.level === 'safe' &&
    (vsMa20Pct === null || vsMa20Pct >= 0) &&
    (hs300Ret20dPct === null || hs300Ret20dPct >= 1.0)
  ) {
    cyclePhase = '牛市多头';
    cycleTone = 'rose';
  }

  let tacticalBadge = trapBottom.badge;
  if (isCrash && isBottomWindow) {
    tacticalBadge = '急跌冰点·护盘资金进场';
  } else if (isCrash) {
    tacticalBadge = '系统踩踏·严禁接飞刀';
  } else if (isBullTrap && isBearMarket) {
    tacticalBadge = '熊市反弹诱多警报';
  } else if (isBullTrap) {
    tacticalBadge = '高危诱多派发';
  } else if (isBearTrap) {
    tacticalBadge = '诱空洗盘·大资金暗吸';
  } else if (cyclePhase === '牛市多头' && !isBullTrap) {
    tacticalBadge = '趋势多头·量价健康';
  } else if (cyclePhase === '磨底筑底') {
    tacticalBadge = '左侧冰点试错窗';
  }

  let summaryVerdict = '';
  let actionInstruction = '';
  const doList: string[] = [];
  const dontList: string[] = [];
  let reversalWatch = '';

  if (isCrash) {
    summaryVerdict = `当前触发系统性急跌特征（${
      limitDown >= 30 ? `跌停 ${limitDown} 只` : `全A仅 ${upRatio.toFixed(0)}% 上涨`
    }${hs300Ret5dPct !== null ? `，近5日沪深300 ${hs300Ret5dPct >= 0 ? '+' : ''}${hs300Ret5dPct}%` : ''}）。`;
    if (isBottomWindow) {
      actionInstruction = `情绪逼近冰点且汪汪队/超大单出现逆势承接，可轻仓（${positionMin}%-${positionMax}%）分批左侧试错，切忌满仓`;
      doList.push('仅盯大盘宽基ETF放出天量后的红盘先企稳权重');
      doList.push('等跌停家数明显收敛再补第二笔');
      dontList.push('重仓融资杠杆硬扛未企稳的破位题材股');
    } else {
      actionInstruction = `防流动性踩踏，压低总仓位至 ${positionMax}% 以内（建议 ${positionMin}%-${positionMax}%），现金为王`;
      doList.push('反弹无量时优先减高波小微盘与高融资股');
      doList.push('持币等待两市单日恐慌换手出清信号');
      dontList.push('凭“跌多了”徒手接飞刀、越跌越补高估值股');
    }
    reversalWatch = '止跌条件：两市跌停缩至10家内 + 沪深300放量阳包阴 + 大盘ETF单日净申购转正';
  } else if (isBullTrap) {
    summaryVerdict = `警惕“${isBearMarket ? '熊市反抽' : '盘中虚拉'}诱多”！${
      trapBottom.trapSignals[0] ??
      `沪深300与中证1000剪刀差 ${twoEightSpreadPct >= 0 ? '+' : ''}${twoEightSpreadPct}%`
    }。`;
    actionInstruction = `严格控仓禁追高！总仓位上限锁在 ${positionMax}%（建议 ${positionMin}%-${positionMax}%），借盘中红盘冲高兑现弱势股`;
    doList.push('高浮盈与反弹至压力位个股分批落袋减仓');
    doList.push('观察尾盘主力与超大单是否回流翻红');
    dontList.push('看着指数飘红冲动追买高位炸板票或跟风补涨');
    dontList.push('在“主力卖+散户买”背离日加杠杆');
    reversalWatch = '破局条件：全A上涨占比重回 ≥55%、封板率 >72% 且超大单停止净卖出';
  } else if (isBearMarket) {
    summaryVerdict = `市场处于中期偏弱下行节奏（${
      drawdownFromHighPct !== null ? `距高点回撤 ${drawdownFromHighPct}%` : ''
    }${mainForce40dYi !== null ? `，近40日主力累计 ${mainForce40dYi}亿` : ''}），赚钱效应偏冷。`;
    actionInstruction = `定调防守反击（${positionMin}%-${positionMax}% 仓位），只低吸不追涨，反弹不过5日/20日线以减仓为主`;
    doList.push('精选近5日主力逆势净买入 + 估值低位绩优核心');
    doList.push('严格设定 5%~7% 硬止损纪律');
    dontList.push('对持续缩量阴跌的冷门题材频繁抄底');
    dontList.push('盘中脉冲拉高 3% 以上时去接盘');
    reversalWatch = '转强条件：沪深300放量站稳20日均线 + 20日主力累计流出收窄转正';
  } else if (cyclePhase === '磨底筑底') {
    summaryVerdict = `具备左侧底部出清特征：${trapBottom.bottomSignals[0] ?? '大资金与核心ETF在低位主动逆势承接'}。`;
    actionInstruction = `可按 ${positionMin}%-${positionMax}% 阶梯式左侧建仓高确定性主线，买阴不买阳`;
    doList.push('分 2~3 批在回踩支撑位低吸机构重仓加仓股');
    doList.push('关注 5日轮动榜中率先连买转正的新主线');
    dontList.push('一根大阳线就重仓追高，需留防二次回踩余粮');
    reversalWatch = '右侧确认：全A连续两日放量普涨 + 20日均线走平上翘';
  } else if (cyclePhase === '牛市多头') {
    summaryVerdict = `量价与聪明钱处于多头共振区间（全A上涨 ${upRatio.toFixed(0)}%${
      vsMa20Pct !== null ? `，指数高于20日线 +${vsMa20Pct}%` : ''
    }），暂无系统性崩盘或诱多信号。`;
    actionInstruction = `顺势持仓做多为主（${positionMin}%-${positionMax}%），聚焦【${styleBias.replace('偏', '')}】领涨主线让利润奔跑`;
    doList.push('围绕 5日/10日线持仓主升赛道核心龙头');
    doList.push('逢盘中正常分歧回踩低吸前排换手标的');
    dontList.push('多头趋势中因微幅震荡过早丢掉筹码');
    dontList.push('无视爆量长上影滞涨股盲目全仓上杠杆');
    reversalWatch = '警戒条件：若连续出现“指数涨+主力大卖>150亿”或ETF连赎≥4日则立刻降档';
  } else {
    summaryVerdict = `当前属存量资金博弈震荡市（多空拉锯、全A上涨 ${upRatio.toFixed(0)}%，二八差 ${
      twoEightSpreadPct >= 0 ? '+' : ''
    }${twoEightSpreadPct}%），非单边牛亦非股灾。`;
    actionInstruction = `建议 ${positionMin}%-${positionMax}% 均衡仓位高抛低吸，切仓不追高，重点看下方 5 日板块轮动`;
    doList.push('买在板块轮动分歧回踩时（高切低接力位）');
    doList.push('短线连涨 3 日以上顺势逢高兑现部分仓位');
    dontList.push('在情绪一致高潮当天接力后排杂毛跟风股');
    reversalWatch = '突破方向：两市日成交持续放大且主力连续 3 日净流入转强';
  }

  return {
    ready: true,
    score: composite,
    regime,
    positionMin,
    positionMax,
    positionMid,
    styleBias,
    headline: actionRules[0] ?? '',
    actionRules,
    factors: [
      { key: 'smart', label: '聪明钱', score: smartScore, note: smartNote },
      { key: 'sentiment', label: '赚钱温度', score: sentScore, note: sentNote },
      { key: 'leverage', label: '杠杆护盘', score: levScore, note: levNote },
      { key: 'team', label: '底仓安全', score: teamScore, note: teamNote },
      { key: 'global', label: '全球外盘', score: globalMacro.score, note: globalMacro.label },
    ],
    globalMacro,
    trapBottom,
    quantAlgo,
    riskModel,
    macroDiagnosis: {
      cyclePhase,
      cycleTone,
      tacticalBadge,
      isBullTrap,
      isBearTrap,
      isCrash,
      isBearMarket,
      isBottomWindow,
      hs300Ret5dPct,
      hs300Ret20dPct,
      hs300Ret40dPct,
      drawdownFromHighPct,
      vsMa20Pct,
      mainForce20dYi,
      mainForce40dYi,
      twoEightSpreadPct,
      summaryVerdict,
      actionInstruction,
      doList,
      dontList,
      reversalWatch,
    },
  };
}

export interface StockHealthResult {
  score: number;
  grade: '优选关注' | '中性持有' | '谨慎追高' | '高危回避';
  toneClass: string;
  verdictText: string;
  factors: QuantFactorBreakdown[];
}

/**
 * 4-Factor Single-Stock Quantitative Health Check for StockDeepModal:
 * 1) 4Y Valuation Percentile (25%)
 * 2) 60D Chip & Trend Structure (25%)
 * 3) 5D/20D Main Force & Smart-Retail Divergence (30%)
 * 4) National Team Holdings Backing (20%)
 */
export function evaluateStockHealthScore(params: {
  valuation?: StockValuationResult | null;
  chipProfile60d?: StockChipProfile60d | null;
  structure60d?: StockStructure60d | null;
  capitalDistribution?: StockCapitalDistribution | null;
  net5dMainYi: number;
  net5dSuperYi: number;
  net20dMainYi: number;
  ret20dPct: number | null;
  stockRecords: HoldingRecord[];
  marketContext?: {
    trapStatus?: TrapBottomStatus;
    cautionLevel?: CautionLevel;
    globalLevel?: GlobalMacroLevel;
  };
}): StockHealthResult {
  const {
    valuation,
    chipProfile60d,
    structure60d,
    capitalDistribution,
    net5dMainYi,
    net5dSuperYi,
    net20dMainYi,
    ret20dPct,
    stockRecords,
    marketContext,
  } = params;

  // 1. Valuation (25%)
  let valScore = 50;
  let valNote = '估值数据暂缺';
  if (valuation) {
    if (valuation.verdictTone === 'undervalued') valScore = 86;
    else if (valuation.verdictTone === 'fair_low') valScore = 72;
    else if (valuation.verdictTone === 'neutral') valScore = 54;
    else if (valuation.verdictTone === 'expensive') valScore = 32;
    else if (valuation.verdictTone === 'bubble') valScore = 15;
    if (valuation.upsidePct !== null) {
      valScore = clamp(valScore + clamp(valuation.upsidePct * 0.3, -10, 12), 10, 96);
    }
    valNote =
      valuation.pe4yPercentile !== null
        ? `${valuation.verdict} · 4年PE分位${valuation.pe4yPercentile.toFixed(0)}%`
        : valuation.verdict;
  }

  // 2. Chip & 60D Position (25%)
  let chipScore = 50;
  let chipNote = '筹码数据暂缺';
  if (chipProfile60d || structure60d) {
    if (chipProfile60d?.maAlignment === '多头排列') chipScore += 14;
    else if (chipProfile60d?.maAlignment === '空头压制') chipScore -= 14;

    if (chipProfile60d) {
      if (chipProfile60d.profitRatioPct >= 55 && chipProfile60d.profitRatioPct <= 88) {
        chipScore += 10;
      } else if (chipProfile60d.profitRatioPct < 20) {
        chipScore -= 8; // trapped overhead supply
      }
      if (chipProfile60d.concentrationPct <= 14) chipScore += 6;
    }

    const pos60 = structure60d?.pos60dPct ?? 50;
    if (pos60 >= 90 || (ret20dPct !== null && ret20dPct >= 28)) {
      chipScore -= 22;
      chipNote = '60日高位防追涨';
    } else if (pos60 <= 30 && (net5dMainYi > 0 || net20dMainYi > 0)) {
      chipScore += 12;
      chipNote = '低位筹码稳固';
    } else if (chipProfile60d) {
      chipNote = `${chipProfile60d.maAlignment} · 获利盘${chipProfile60d.profitRatioPct.toFixed(0)}%`;
    }
  }
  chipScore = Math.round(clamp(chipScore, 8, 96));

  // 3. Capital Flow (30%)
  let flowScore = 50;
  flowScore += clamp(net5dMainYi * 3.5, -24, 24);
  flowScore += clamp(net5dSuperYi * 2.5, -14, 14);
  const mainWan = capitalDistribution?.mainNetWan ?? 0;
  const smallWan =
    capitalDistribution?.tiers.find((t) => t.key === 'small')?.netWan ?? 0;
  if (mainWan < -2000 && smallWan > 2000) flowScore -= 12;
  if (mainWan > 2000 && smallWan < -2000) flowScore += 10;
  flowScore = Math.round(clamp(flowScore, 6, 98));
  const flowNote =
    net5dMainYi >= 0.5
      ? `5日主力+${net5dMainYi.toFixed(2)}亿`
      : net5dMainYi <= -0.5
        ? `5日主力${net5dMainYi.toFixed(2)}亿`
        : '短线资金平衡';

  // 4. Institutional / National Team Backing (20%)
  let instScore = 46;
  let instNote = '暂未入围国家队前十';
  if (stockRecords.length > 0) {
    const newOrInc = stockRecords.filter(
      (r) => r.changeType === '新进' || r.changeType === '增持'
    ).length;
    const red = stockRecords.filter((r) => r.changeType === '减持').length;
    instScore = 66 + stockRecords.length * 4 + newOrInc * 8 - red * 10;
    instNote = `${stockRecords.length}路重仓(增${newOrInc}/减${red})`;
  }
  instScore = Math.round(clamp(instScore, 15, 96));

  const score = Math.round(
    valScore * 0.25 + chipScore * 0.25 + flowScore * 0.3 + instScore * 0.2
  );

  let grade: StockHealthResult['grade'] = '中性持有';
  let toneClass = 'border-slate-600/60 bg-slate-800/75 text-slate-200';
  let verdictText = '基本面与资金暂无明显极端信号，按支撑阻力区间波段观察。';

  if (score >= 70) {
    grade = '优选关注';
    toneClass = 'border-rose-500/45 bg-rose-500/15 text-rose-200';
    verdictText = `估值/筹码与资金综合偏优（${score}分），回调贴近20日均线或支撑位更具性价比。`;
  } else if (score <= 36) {
    grade = '高危回避';
    toneClass = 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200';
    verdictText = `估值、高位筹码或主力资金多项承压（${score}分），切忌逆势抄底接飞刀。`;
  } else if (
    (ret20dPct !== null && ret20dPct >= 25) ||
    (mainWan < -2000 && smallWan > 2000)
  ) {
    grade = '谨慎追高';
    toneClass = 'border-amber-500/45 bg-amber-500/15 text-amber-200';
    verdictText = '短期涨幅偏大或大资金逢高兑现，普通投资者不宜追高接盘。';
  }

  let envNote = '';
  if (marketContext?.trapStatus === 'bull_trap') {
    envNote = ' [预警] 当前大盘存诱多陷阱信号，个股就算抗跌也只宜轻仓快进快出、防系统补跌。';
  } else if (marketContext?.cautionLevel === 'evacuate') {
    envNote = ' [预警] 汪汪队触发撤退警示，熊市下防系统性下杀，建议等大盘放量止跌后再抄底。';
  } else if (marketContext?.globalLevel === 'shock') {
    envNote = ' [外盘] 外盘避险动荡，注意隔夜风险与汇率传导。';
  } else if (marketContext?.trapStatus === 'bottom_window' && score >= 60) {
    envNote = ' [左侧] 叠加当前大盘处于恐慌抄底窗，低估值/低位吸筹标的左侧性价比更高。';
  } else if (marketContext?.trapStatus === 'bear_trap' && score >= 55) {
    envNote = ' [洗盘] 当前大盘属绿盘诱空洗盘结构，主力逢跌承接，持有低位筹码勿恐慌交出。';
  }

  return {
    score,
    grade,
    toneClass,
    verdictText: `${verdictText}${envNote}`,
    factors: [
      { key: 'val', label: '估值水位', score: Math.round(valScore), note: valNote },
      { key: 'chip', label: '筹码结构', score: chipScore, note: chipNote },
      { key: 'flow', label: '资金动向', score: flowScore, note: flowNote },
      { key: 'inst', label: '机构底仓', score: instScore, note: instNote },
    ],
  };
}

export type DeskTriggerStatus = 'ok' | 'watch' | 'fired';

export interface DeskTriggerItem {
  id: 'smart_money' | 'sector_handoff' | 'team_retreat' | 'quant_churn' | 'cross_market';
  title: string;
  status: DeskTriggerStatus;
  statusLabel: string;
  metricText: string;
  thresholdText: string;
  meaning: string;
}

export interface DeskScenarioItem {
  key: 'base' | 'bull' | 'bear';
  title: string;
  probPct: number;
  tone: 'cyan' | 'rose' | 'emerald';
  triggerCondition: string;
  expectedPath: string;
  retailPlaybook: string;
}

export interface WallStreetDeskBrief {
  ready: boolean;
  headline: string;
  smartMoneyThesis: string;
  teamPatternLabel: string;
  teamPatternThesis: string;
  sectorRotationThesis: string;
  quantAlgoThesis: string;
  externalThesis: string;
  chiefMemo: ChiefMacroMemo;
  warnOrFiredCount: number;
  triggers: DeskTriggerItem[];
  scenarios: DeskScenarioItem[];
}

function buildChiefMacroMemo(params: {
  advice: MarketQuantAdvice;
  caution: CautionEvaluation;
  topInNames: string[];
}): ChiefMacroMemo {
  const { advice, caution, topInNames } = params;
  const gm = advice.globalMacro;
  const diag = advice.macroDiagnosis;
  const rm = advice.riskModel;
  const leadSector = topInNames.join('、') || '核心景气主线';

  const equityTotal = Math.round(clamp(advice.positionMid, 15, 85) / 5) * 5;
  const cashPct = Math.max(15, 100 - equityTotal);

  let hedgeWeight = 0;
  if (
    gm.quadrant === 'stagflation' ||
    ((gm.buckets.goldPct ?? 0) >= 1.0 && (gm.buckets.oilPct ?? 0) >= 1.2)
  ) {
    hedgeWeight = Math.min(equityTotal, Math.max(10, Math.round((equityTotal * 0.35) / 5) * 5));
  } else if ((gm.buckets.goldPct ?? 0) >= 0.6 || (gm.buckets.oilPct ?? 0) >= 1.5) {
    hedgeWeight = Math.min(equityTotal, 10);
  } else if (equityTotal >= 35) {
    hedgeWeight = 5;
  }

  const remEq = Math.max(0, equityTotal - hedgeWeight);
  const favorGrowth =
    (gm.quadrant === 'goldilocks' ||
      gm.quadrant === 'asia_decouple' ||
      advice.styleBias === '偏中小成长') &&
    !diag.isBearMarket &&
    !diag.isCrash;

  const growthWeight = favorGrowth
    ? Math.round((remEq * 0.6) / 5) * 5
    : Math.round((remEq * 0.35) / 5) * 5;
  const coreWeight = Math.max(0, remEq - growthWeight);

  const allocationBuckets: AllocationBucketItem[] = [
    {
      key: 'core',
      label: '高股息/宽基压舱',
      weightPct: coreWeight,
      tone: 'rose',
      rationale:
        caution.level === 'evacuate'
          ? '汪汪队触发撤退警告，仅保留极低波动红利底仓'
          : '对标沪深300/红利低波，吃国家队托底与分红防回撤',
    },
    {
      key: 'growth',
      label: `弹性主线 (${leadSector})`,
      weightPct: growthWeight,
      tone: 'cyan',
      rationale: favorGrowth
        ? '亚太科技链与主力方向共振，可围绕5/10日线做弹性波段'
        : '外盘/大盘逆风下仅用小仓位做高切低前排低吸，不追高位板',
    },
    ...(hedgeWeight > 0
      ? [
          {
            key: 'hedge' as const,
            label: '黄金/能源抗通胀对冲',
            weightPct: hedgeWeight,
            tone: 'amber' as const,
            rationale:
              gm.quadrant === 'stagflation'
                ? '原油/黄金走强触发通胀冲击象限，实物资源对冲权益回撤'
                : '保留少量黄金/上游资源仓位平衡地缘与汇率波动',
          },
        ]
      : []),
    {
      key: 'cash',
      label: '现金/逆回购防波堤',
      weightPct: cashPct,
      tone: 'slate',
      rationale: `${rm.guardrailSummary}；留足机动现金等恐慌冰点抄底`,
    },
  ];

  const quadrantTitle = `${gm.quadrantLabel} × 国内「${diag.cyclePhase}」`;
  const chiefVerdict = `全球层面当前处于【${gm.quadrantLabel}】（${gm.quadrantNote}）国内A股则处【${diag.cyclePhase}】，综合目标波控上限(${rm.volTargetCapPct}% · 20日波动率 ${rm.realizedVol20dPct ?? '--'}%)与战术凯利加成(+${rm.halfKellyPct}%)，将战略权益总仓位锚定在 ${equityTotal}%（红利/成长/对冲动态平衡 + ${cashPct}% 现金防波堤）。`;

  let wallStreetRuleOfThumb = '先算风险预算再看收益：趋势不清时，保持机动现金就是最好的看涨期权。';
  if (gm.quadrant === 'tightening') {
    wallStreetRuleOfThumb = '当强美元与贬值汇率同时抽血外资，切忌逆着流动性重仓接权重白马飞刀。';
  } else if (gm.quadrant === 'stagflation') {
    wallStreetRuleOfThumb = '油价与黄金齐飞往往压杀高估值成长久期，紧盯资源对冲与低估值红利。';
  } else if (diag.isBullTrap) {
    wallStreetRuleOfThumb = '华尔街铁律：主力派发叠加散户亢奋的红盘日，是调降风险敞口而非加仓日。';
  } else if (diag.isBottomWindow || diag.isBearTrap) {
    wallStreetRuleOfThumb = '在散户恐慌交筹而长期资金大额吸收时，用半凯利规则分批左侧拿带血筹码。';
  } else if (gm.quadrant === 'goldilocks' && diag.cyclePhase === '牛市多头') {
    wallStreetRuleOfThumb = '全球顺风与国内主力共振时，让盈利头寸顺着均线奔跑，勿轻易下车。';
  }

  return {
    quadrantTitle,
    chiefVerdict,
    allocationBuckets,
    wallStreetRuleOfThumb,
  };
}

/**
 * Wall Street Flow & Microstructure Desk Synthesis:
 * Combines 4-tier order flow, margin financing, 5D/today sector rotation,
 * SSE ETF high-frequency dip-buy/sell patterns, and global windvanes into
 * live triggers + 1~5D probabilistic scenarios.
 */
export function evaluateWallStreetDesk(params: {
  marketFlow: MarketFlowPayload | null;
  caution: CautionEvaluation;
  advice: MarketQuantAdvice;
  etfShares?: EtfSharesPayload | null;
  etfItems?: EtfRealtimeItem[];
}): WallStreetDeskBrief {
  const {
    marketFlow,
    caution,
    advice,
    etfShares,
    etfItems = [],
  } = params;

  if (!marketFlow) {
    return {
      ready: false,
      headline: '正在连接两市聪明钱与大盘ETF微观结构数据...',
      smartMoneyThesis: '等待资金流接口就绪',
      teamPatternLabel: '识别中',
      teamPatternThesis: '等待上交所ETF申赎记录',
      sectorRotationThesis: '等待48大行业实时净流',
      quantAlgoThesis: '等待盘口异动与炸板数据',
      externalThesis: '等待外盘与离岸汇率报价',
      chiefMemo: {
        quadrantTitle: '宏观数据连接中',
        chiefVerdict: '等待全球12大资产与国内四维资金落盘后生成华尔街首席配置方案。',
        allocationBuckets: [],
        wallStreetRuleOfThumb: '未见清晰赔率与胜率前，优先持有现金观察。',
      },
      warnOrFiredCount: 0,
      triggers: [],
      scenarios: [],
    };
  }

  const fourTier = marketFlow.fourTierFlow;
  const margin = marketFlow.marginFlow;
  const breadth = marketFlow.breadth;
  const sentiment = marketFlow.sentimentPool;
  const mainNet = fourTier?.mainYi ?? marketFlow.totalSectorMainNetYi ?? 0;
  const superYi = fourTier?.superLargeYi ?? 0;
  const smallYi = fourTier?.smallYi ?? 0;

  // 1. Smart Money Microstructure Attribution
  const totalCount =
    (breadth?.allStocksUp ?? 0) +
    (breadth?.allStocksDown ?? 0) +
    (breadth?.allStocksFlat ?? 0);
  const upPct =
    totalCount > 0 ? Math.round(((breadth?.allStocksUp ?? 0) / totalCount) * 100) : 50;

  let smartMoneyThesis = '';
  if (fourTier) {
    if (mainNet < -25 && smallYi > 25 && upPct >= 55) {
      smartMoneyThesis = `盘面赚指数/个股宽度（全A上涨 ${upPct}%），但四维成交显示「主力 ${mainNet.toFixed(1)}亿（超大单 ${superYi.toFixed(1)}亿）vs 散户小单 +${smallYi.toFixed(1)}亿」背离${margin ? `；同时两融(${margin.date.slice(5)})净买 ${margin.netBuyYi >= 0 ? '+' : ''}${margin.netBuyYi.toFixed(1)}亿` : ''}，说明当前由活跃游资与杠杆盘撑住赚钱效应，部分机构借冲高分歧兑现。`;
    } else if (mainNet > 30 && smallYi < -20) {
      smartMoneyThesis = `四维成交呈现标准吸筹结构：机构超大单(${superYi >= 0 ? '+' : ''}${superYi.toFixed(1)}亿)与主力(+${mainNet.toFixed(1)}亿)主动吃货，散户小单(${smallYi.toFixed(1)}亿)逢高离场${margin ? `，两融净买 ${margin.netBuyYi >= 0 ? '+' : ''}${margin.netBuyYi.toFixed(1)}亿配合` : ''}，资金合力健康。`;
    } else if (mainNet <= -150) {
      smartMoneyThesis = `机构超大单(${superYi.toFixed(1)}亿)与主力(${mainNet.toFixed(1)}亿)同步撤离，散户承接(${smallYi >= 0 ? '+' : ''}${smallYi.toFixed(1)}亿)难以对冲机构抛压，属于典型减仓兑现盘。`;
    } else {
      smartMoneyThesis = `今日主力净流 ${mainNet >= 0 ? '+' : ''}${mainNet.toFixed(1)}亿（超大单 ${superYi >= 0 ? '+' : ''}${superYi.toFixed(1)}亿 · 散户 ${smallYi >= 0 ? '+' : ''}${smallYi.toFixed(1)}亿）${margin ? `，两融净买 ${margin.netBuyYi >= 0 ? '+' : ''}${margin.netBuyYi.toFixed(1)}亿（余额 ${margin.balanceWanYi}万亿）` : ''}，场内资金呈良性换手。`;
    }
  } else {
    smartMoneyThesis = `板块汇总主力净流 ${mainNet >= 0 ? '+' : ''}${mainNet.toFixed(1)}亿，全A上涨占比 ${upPct}%。`;
  }

  // 2. National Team Pattern Detection (Dip-Buy & Trim vs Retreat)
  const bars = etfShares?.dailyFlowBars ?? [];
  const hasDipBuys = bars.some((b) => b.isDipBuy || (b.hs300ChangePct <= -0.5 && b.netFlowYi >= 50));
  const hasUpDayTrims = bars.some((b) => b.hs300ChangePct >= 0.8 && b.netFlowYi <= -50);
  const net5d = etfShares?.period5dNetFlowYi ?? 0;
  const net10d = etfShares?.period10dNetFlowYi ?? 0;

  let teamPatternLabel = '网格托底调仓';
  let teamPatternThesis = '';
  if (caution.level === 'evacuate') {
    teamPatternLabel = '高危派发撤退';
    teamPatternThesis = `已触发撤退警报：${caution.retreatReasons.join('；') || caution.summaryText}。当前大盘ETF呈持续净流出态势，下方护盘承接减弱。`;
  } else if (hasDipBuys && hasUpDayTrims) {
    teamPatternLabel = '跌买涨卖 · 震荡做T护底';
    teamPatternThesis = `近10日上交所核心ETF累计净申购 ${net10d >= 0 ? '+' : ''}${net10d.toFixed(1)}亿（5日 ${net5d >= 0 ? '+' : ''}${net5d.toFixed(1)}亿）：大跌日主动逆势扫货护盘、急涨次日适度高抛调节节奏，属于标准“控节奏底仓托底者”而非跑路。`;
  } else if (net5d >= 50 || caution.flow6mYi > 500) {
    teamPatternLabel = '净增持托底中';
    teamPatternThesis = `近5日ETF份额净申购 +${net5d.toFixed(1)}亿、近6个月累计 +${caution.flow6mYi.toFixed(0)}亿，护盘底仓持续回补（近1年尺度仍余 ${caution.flow1yYi.toFixed(0)}亿 分歧）。`;
  } else {
    teamPatternLabel = '静默观察节奏';
    teamPatternThesis = `近期核心ETF 5日净变动 ${net5d >= 0 ? '+' : ''}${net5d.toFixed(1)}亿（10日 ${net10d >= 0 ? '+' : ''}${net10d.toFixed(1)}亿），暂无单边大幅扫货或连续撤离信号。`;
  }

  // 3. Sector Rotation & High-Low Handoff
  const topIn = [...(marketFlow.sectors ?? [])]
    .sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi)
    .slice(0, 2);
  const topOut = [...(marketFlow.sectors ?? [])]
    .sort((a, b) => a.mainNetInflowYi - b.mainNetInflowYi)
    .slice(0, 2);
  const rotTop3 = (marketFlow.sectorRotation5d?.rows ?? []).slice(0, 3);
  const sectorMap = new Map((marketFlow.sectors ?? []).map((s) => [s.code, s]));

  const hotPullbacks = rotTop3.filter((r) => {
    const live = sectorMap.get(r.code);
    return r.net5dYi >= 50 && live && live.mainNetInflowYi <= -4;
  });
  const hotAbsorbers = rotTop3.filter((r) => {
    const live = sectorMap.get(r.code);
    return r.net5dYi >= 50 && live && live.mainNetInflowYi >= 3;
  });

  const watchEtfs = etfItems
    .filter((e) => e.volumeRatio >= 1.35)
    .sort((a, b) => b.volumeRatio - a.volumeRatio)
    .slice(0, 2);

  let sectorRotationThesis = '';
  if (hotPullbacks.length > 0 && hotAbsorbers.length > 0) {
    const p = hotPullbacks[0];
    const a = hotAbsorbers[0];
    const pLive = sectorMap.get(p.code)!;
    const aLive = sectorMap.get(a.code)!;
    sectorRotationThesis = `主线内部「高切低」接力：近5日大涨吸金的【${p.name}】(5日+${p.net5dYi.toFixed(0)}亿)今日回吐 ${pLive.mainNetInflowYi.toFixed(1)}亿，资金正切往【${a.name}】(今日+${aLive.mainNetInflowYi.toFixed(1)}亿)${watchEtfs.length > 0 ? `，盘中 ${watchEtfs.map((e) => `${e.indexName}ETF(${e.volumeRatio.toFixed(2)}x)`).join('、')} 出现放量换手` : ''}。`;
  } else {
    sectorRotationThesis = `今日领买板块：${topIn.map((s) => `${s.name}(+${s.mainNetInflowYi.toFixed(1)}亿)`).join('、') || '--'}；主要兑现：${topOut.map((s) => `${s.name}(${s.mainNetInflowYi.toFixed(1)}亿)`).join('、') || '--'}。`;
  }

  // 4. External Windvane Check (powered by Global Macro Signal)
  const a50 = marketFlow.globalWindvanes?.find((g) => g.symbol === 'CHA50');
  const externalThesis = advice.globalMacro.ready
    ? `${advice.globalMacro.label}（${advice.globalMacro.summary}）`
    : '外盘与离岸汇率连接中';

  // 5. Three Live Market Triggers
  const sealRate = sentiment?.sealRatePct ?? 80;
  let t1Status: DeskTriggerStatus = 'ok';
  let t1Label = '资金一致健康';
  if (mainNet <= -150 || (superYi <= -30 && smallYi >= 50 && sealRate < 70)) {
    t1Status = 'fired';
    t1Label = '派发兑现警报';
  } else if (mainNet <= -30 && smallYi >= 30) {
    t1Status = 'watch';
    t1Label = '背离观察中';
  }
  const trigger1: DeskTriggerItem = {
    id: 'smart_money',
    title: '① 聪明钱背离与封板接力',
    status: t1Status,
    statusLabel: t1Label,
    metricText: `主力 ${mainNet >= 0 ? '+' : ''}${mainNet.toFixed(1)}亿 · 散户 ${smallYi >= 0 ? '+' : ''}${smallYi.toFixed(1)}亿 · 封板 ${sealRate}%`,
    thresholdText: '警报线: 收盘主力 ≤ -150亿 或 封板率跌破 70%',
    meaning:
      t1Status === 'watch'
        ? '目前仅机构小幅兑现、封板仍稳；重点盯午后主力能否止跌回流，防止演化为借热度派发。'
        : t1Status === 'fired'
          ? '机构卖+散户接且承接转弱，明日早盘极易出现高标分歧退潮，严禁追涨。'
          : '大资金与盘面赚钱效应配合良好，暂无系统性派发风险。',
  };

  let t2Status: DeskTriggerStatus = 'ok';
  let t2Label = '主线承接有力';
  if (hotPullbacks.length >= 2 && hotAbsorbers.length === 0) {
    t2Status = 'fired';
    t2Label = '主线退潮失血';
  } else if (hotPullbacks.length > 0) {
    t2Status = 'watch';
    t2Label = '主线高切低分化';
  }
  const trigger2: DeskTriggerItem = {
    id: 'sector_handoff',
    title: '② 主线板块承接与ETF换手',
    status: t2Status,
    statusLabel: t2Label,
    metricText:
      hotPullbacks.length > 0
        ? `${hotPullbacks[0].name} 回吐${sectorMap.get(hotPullbacks[0].code)?.mainNetInflowYi.toFixed(1) ?? 0}亿${hotAbsorbers.length > 0 ? ` / ${hotAbsorbers[0].name} 承接+${sectorMap.get(hotAbsorbers[0].code)?.mainNetInflowYi.toFixed(1) ?? 0}亿` : ''}`
        : `领涨 ${topIn[0]?.name ?? '--'} ${topIn[0] ? `+${topIn[0].mainNetInflowYi.toFixed(1)}亿` : ''}`,
    thresholdText: '警报线: 5日热门主线集体净流出且无替代板块接棒',
    meaning:
      t2Status === 'watch'
        ? '热门方向内部切仓换手，关注放量回踩的科创/硬件尾盘是否企稳回拉。'
        : t2Status === 'fired'
          ? '前期主线齐跌且无新主线接力，短线将进入缩量轮动休整期。'
          : '热门主线资金维持净流入，主升节奏保持完好。',
  };

  const t3Status: DeskTriggerStatus =
    caution.level === 'evacuate'
      ? 'fired'
      : caution.level === 'caution' || caution.retreatStreakDays >= 2
        ? 'watch'
        : 'ok';
  const t3Label =
    t3Status === 'fired'
      ? '撤退红牌触发'
      : t3Status === 'watch'
        ? '留意减持迹象'
        : '底仓安全托底';
  const trigger3: DeskTriggerItem = {
    id: 'team_retreat',
    title: '③ 汪汪队高抛撤退雷达',
    status: t3Status,
    statusLabel: t3Label,
    metricText: `连赎 ${caution.retreatStreakDays}日 · 5日 ${net5d >= 0 ? '+' : ''}${net5d.toFixed(1)}亿 · 10日 ${net10d >= 0 ? '+' : ''}${net10d.toFixed(1)}亿`,
    thresholdText: '红牌线: 连赎 ≥4日且流出超80亿 或 5日/10日双双大额净撤',
    meaning:
      caution.retreatReasons[0] ??
      '只要大盘ETF仅在暴涨次日微幅高抛、非连续多日大额赎回，下方结构性托底仍在。',
  };

  const qa = advice.quantAlgo;
  const t4Status: DeskTriggerStatus =
    qa.level === 'churn_alert'
      ? 'fired'
      : qa.level === 'rotating'
        ? 'watch'
        : 'ok';
  const trigger4: DeskTriggerItem = {
    id: 'quant_churn',
    title: '④ 量化高频收割与高切低',
    status: t4Status,
    statusLabel: qa.badge,
    metricText: `强度 ${qa.score}分 · 炸板 ${qa.metrics.zbCount} · 急拉/跳水 ${qa.metrics.surgeCount}/${qa.metrics.plungeCount}`,
    thresholdText: '警报线: 量化强度 ≥58分（炸板≥22 / 脉冲跳水交织 / 主线高切低）',
    meaning:
      qa.signals[0] ??
      '当前未见量化高频集中砸盘或极端电风扇轮动，可按正常节奏追踪主线。',
  };

  const quantAlgoThesis = qa.signals.length > 0
    ? `${qa.headline} 核心依据：${qa.signals.slice(0, 2).join('；')}。`
    : qa.headline;

  const gm = advice.globalMacro;
  const cm = gm.crossMarket;
  const t5Status: DeskTriggerStatus =
    gm.level === 'shock' || cm.overallTone === 'emerald'
      ? 'fired'
      : gm.level === 'headwind' || cm.overallTone === 'amber'
        ? 'watch'
        : 'ok';
  const t5Metric = [
    a50 ? `A50 ${fmtPct(a50.changePct)}` : null,
    gm.buckets.btcPct !== null ? `BTC ${fmtPct(gm.buckets.btcPct, 1)}` : null,
    gm.buckets.goldPct !== null ? `金 ${fmtPct(gm.buckets.goldPct, 1)}` : null,
    gm.buckets.silverPct !== null ? `银 ${fmtPct(gm.buckets.silverPct, 1)}` : null,
    gm.buckets.oilPct !== null ? `油 ${fmtPct(gm.buckets.oilPct, 1)}` : null,
  ]
    .filter(Boolean)
    .join(' · ') || '等待外盘报价';

  const trigger5: DeskTriggerItem = {
    id: 'cross_market',
    title: '⑤ 跨市场 (美股/日韩/币圈/金银期货)',
    status: t5Status,
    statusLabel: cm.ready ? cm.overallBadge : '外盘连接中',
    metricText: t5Metric,
    thresholdText: '警报线: 比特币暴跌超5% / 黄金原油避险飙升 / 美股与A50共振下跌',
    meaning: cm.ready ? cm.overallVerdict : '正在拉取美股、日韩、虚拟币与大宗商品报价。',
  };

  const triggers = [trigger1, trigger2, trigger3, trigger4, trigger5];
  const warnOrFiredCount = triggers.filter((t) => t.status !== 'ok').length;

  // 6. Three 1~5D Scenarios summing to 100%
  let bullProb = 25;
  let bearProb = 20;
  if (advice.score >= 70 && caution.level === 'safe') {
    bullProb = 38;
    bearProb = 12;
  } else if (caution.level === 'evacuate' || advice.score < 38) {
    bullProb = 12;
    bearProb = 43;
  } else if (warnOrFiredCount >= 2 || caution.level === 'caution') {
    bullProb = 18;
    bearProb = 30;
  } else if (upPct >= 62 && sealRate >= 75) {
    bullProb = 28;
    bearProb = 17;
  }
  const baseProb = 100 - bullProb - bearProb;

  const scenarios: DeskScenarioItem[] = [
    {
      key: 'base',
      title: `基准剧本：结构轮动 · ${advice.styleBias}`,
      probPct: baseProb,
      tone: 'cyan',
      triggerCondition: `成交维持万亿上方 + 封板率保持 ≥70% + 汪汪队未连续大额净赎回`,
      expectedPath: `权重指数受外盘(${a50 ? `A50 ${a50.changePct.toFixed(2)}%` : '震荡'})牵制窄幅整理，主线在【${topIn[0]?.name ?? '景气科技'}】等活跃赛道间高切低轮动。`,
      retailPlaybook: `维持 ${advice.positionMin}%~${advice.positionMax}% 仓位，围绕 20 日均线与板块前排低吸，不追日内高潮分歧。`,
    },
    {
      key: 'bull',
      title: '上行剧本：主力回流 · 放量共振上攻',
      probPct: bullProb,
      tone: 'rose',
      triggerCondition: '午后/次日四维主力转正流入超 +100亿，叠加两融继续净买入且大盘ETF停止赎回',
      expectedPath: '前期回吐的核心成长（如科创/半导体）与权重形成共振反弹，连板高度继续打开，市场进入积极做多窗口。',
      retailPlaybook: `可将仓位由 ${advice.positionMax}% 上移一档，顺势加仓主力回流最强的领涨方向。`,
    },
    {
      key: 'bear',
      title: '防守剧本：高位派发 · 退潮降温',
      probPct: bearProb,
      tone: 'emerald',
      triggerCondition: '全天主力净流出扩大至 -150亿以下且封板率跌破 65%，或触发汪汪队连续净赎回预警',
      expectedPath: '高位连板与纯情绪小票率先核按钮回撤，两融活跃度骤降，指数回踩考验大盘ETF托底区间。',
      retailPlaybook: '果断兑现高浮盈与破位标的，总仓位压降至 30%~40% 以下，耐心等下次放量大跌ETF逆势抄底信号。',
    },
  ];

  const headline =
    warnOrFiredCount === 0
      ? `盘面温度与聪明钱配合良好，暂按「${advice.regime}」推进（0/5 触发器预警）。`
      : `当前共 ${warnOrFiredCount}/5 项变盘触发器进入观察/警戒状态，重节奏轻追高。`;

  const chiefMemo = buildChiefMacroMemo({
    advice,
    caution,
    topInNames: topIn.map((s) => s.name),
  });

  return {
    ready: true,
    headline,
    smartMoneyThesis,
    teamPatternLabel,
    teamPatternThesis,
    sectorRotationThesis,
    quantAlgoThesis,
    externalThesis,
    chiefMemo,
    warnOrFiredCount,
    triggers,
    scenarios,
  };
}

export interface StockTrendScenario {
  key: 'bull' | 'base' | 'bear';
  title: string;
  probPct: number;
  tone: 'rose' | 'cyan' | 'emerald';
  triggerCondition: string;
  expectedPath: string;
  actionRule: string;
}

export interface StockTrendProjection {
  stanceBadge: string;
  tone: 'rose' | 'cyan' | 'amber' | 'emerald';
  marketCouplingBadge: string;
  marketCouplingText: string;
  priceLadder: {
    defensePrice: number;
    supportPrice: number;
    currentPrice: number;
    breakoutPrice: number;
    targetPrice: number;
  };
  scenarios: StockTrendScenario[];
}

/**
 * Single-Stock 1~5D Trajectory Projection & Market-Linkage Pre-Judgment:
 * Combines technical MA/cost anchors, 20D/60D highs & lows, main-force order flow,
 * valuation safety, and live macro regime (Bull/Range/Bear/Crash/Trap) into exact price
 * trigger thresholds and probabilistic scenarios.
 */
export function evaluateStockTrendProjection(params: {
  latestPrice: number;
  changePct?: number;
  ret5dPct: number | null;
  ret20dPct: number | null;
  net5dMainYi: number;
  net5dSuperYi: number;
  net20dMainYi: number;
  tacticPattern?: string;
  levels20d?: { avg20Close: number; high20: number; low20: number } | null;
  structure60d?: StockStructure60d | null;
  chipProfile60d?: StockChipProfile60d | null;
  valuation?: StockValuationResult | null;
  marketContext?: {
    cyclePhase?: MacroCyclePhase;
    trapStatus?: TrapBottomStatus;
    cautionLevel?: CautionLevel;
    globalLevel?: GlobalMacroLevel;
    hs300ChangePct?: number | null;
  };
}): StockTrendProjection | null {
  const {
    latestPrice,
    changePct = 0,
    ret5dPct,
    ret20dPct,
    net5dMainYi,
    net5dSuperYi,
    net20dMainYi,
    tacticPattern = '中性震荡',
    levels20d,
    structure60d,
    chipProfile60d,
    valuation,
    marketContext,
  } = params;

  if (!Number.isFinite(latestPrice) || latestPrice <= 0) return null;
  if (!chipProfile60d && !levels20d && !structure60d) return null;

  // 1. Key Price Anchors from real MA, 20D/60D bounds & chip cost
  const ma20 = chipProfile60d?.ma20 ?? levels20d?.avg20Close ?? latestPrice * 0.97;
  const ma60 = chipProfile60d?.ma60 ?? structure60d?.avg60Close ?? latestPrice * 0.93;
  const avgCost = chipProfile60d?.avgCostPrice ?? ma20;
  const low20 = levels20d?.low20 ?? latestPrice * 0.92;
  const high20 = levels20d?.high20 ?? latestPrice * 1.06;
  const high60 = structure60d?.high60 ?? high20 * 1.05;

  const belowAnchors = [ma20, avgCost, ma60, low20].filter(
    (p) => p > 0 && p < latestPrice * 0.995
  );
  const supportRaw =
    belowAnchors.length > 0 ? Math.max(...belowAnchors) : latestPrice * 0.955;
  const supportPrice = Number(supportRaw.toFixed(2));

  const defenseRaw = Math.min(
    low20 > 0 ? low20 * 0.985 : supportPrice * 0.95,
    supportPrice * 0.955
  );
  const defensePrice = Number(defenseRaw.toFixed(2));

  const breakoutRaw =
    high20 > latestPrice * 1.01
      ? high20
      : Math.max(latestPrice * 1.03, ma20 * 1.05);
  const breakoutPrice = Number(breakoutRaw.toFixed(2));

  const targetRaw =
    high60 > breakoutPrice * 1.02 ? high60 : breakoutPrice * 1.065;
  const targetPrice = Number(targetRaw.toFixed(2));

  // 2. Quantitative Scenario Probabilities (sum to 100)
  let bullProb = 28;
  let bearProb = 24;

  if (chipProfile60d?.maAlignment === '多头排列') bullProb += 9;
  else if (chipProfile60d?.maAlignment === '空头压制') bearProb += 10;

  if (net5dMainYi > 0.3 && net20dMainYi > 0.5) bullProb += 10;
  else if (net5dMainYi < -0.3 && net20dMainYi < -0.5) bearProb += 11;

  if (net5dSuperYi > 0.2) bullProb += 4;
  else if (net5dSuperYi < -0.3) bearProb += 4;

  if (tacticPattern === '拉高出货' || tacticPattern === '反弹出货') {
    bearProb += 12;
    bullProb -= 8;
  } else if (tacticPattern === '主跌派发') {
    bearProb += 14;
    bullProb -= 10;
  } else if (tacticPattern === '低位吸筹' || tacticPattern === '缩量洗盘') {
    bullProb += 8;
    bearProb -= 5;
  } else if (tacticPattern === '主升抢筹' && (ret20dPct ?? 0) < 25) {
    bullProb += 8;
  }

  if ((ret20dPct ?? 0) >= 28 || (ret5dPct ?? 0) >= 18) {
    bullProb -= 6;
    bearProb += 6;
  }
  if (
    valuation?.verdictTone === 'undervalued' ||
    valuation?.verdictTone === 'fair_low'
  ) {
    bullProb += 4;
    bearProb -= 4;
  }

  // Macro Beta Adjustment
  const cyclePhase = marketContext?.cyclePhase;
  const trapStatus = marketContext?.trapStatus;
  if (cyclePhase === '股灾踩踏' || marketContext?.cautionLevel === 'evacuate') {
    bullProb = Math.min(bullProb, 18);
    bearProb += 10;
  } else if (trapStatus === 'bull_trap' || cyclePhase === '阴跌熊市') {
    bullProb = Math.min(bullProb, 26);
    bearProb += 6;
  } else if (cyclePhase === '牛市多头') {
    bullProb += 6;
    bearProb -= 4;
  }

  bullProb = Math.round(clamp(bullProb, 12, 58));
  bearProb = Math.round(clamp(bearProb, 12, 58));
  if (bullProb + bearProb > 80) {
    const excess = bullProb + bearProb - 80;
    if (bullProb >= bearProb) bullProb -= excess;
    else bearProb -= excess;
  }
  const baseProb = 100 - bullProb - bearProb;

  // 3. Stance Verdict & Market-Linkage Pre-Judgment
  let stanceBadge = '震荡高抛低吸';
  let tone: StockTrendProjection['tone'] = 'cyan';
  if (tacticPattern === '拉高出货' || tacticPattern === '反弹出货') {
    stanceBadge = '冲高防派发回踩';
    tone = 'amber';
  } else if (tacticPattern === '主跌派发' || bearProb >= 42) {
    stanceBadge = '弱势防御防破位';
    tone = 'emerald';
  } else if (tacticPattern === '低位吸筹' || tacticPattern === '缩量洗盘') {
    stanceBadge = '低位蓄势反攻';
    tone = 'cyan';
  } else if (bullProb >= 38 && latestPrice >= supportPrice) {
    stanceBadge = '放量突破推演';
    tone = 'rose';
  }

  const hs300Chg = marketContext?.hs300ChangePct ?? 0;
  const alphaVsMarket = Number((changePct - hs300Chg).toFixed(2));
  let marketCouplingBadge = '跟随大盘震荡';
  let marketCouplingText = '';

  if (cyclePhase === '股灾踩踏' || marketContext?.cautionLevel === 'evacuate') {
    marketCouplingBadge = '受大盘系统拖累';
    marketCouplingText = `当前大盘处于「${cyclePhase ?? '撤退避险'}」风险窗口，系统性 Beta 抛压重；即便该股基本面尚可，仍需先守住下方 ¥${defensePrice.toFixed(2)} 防线再看大盘放量止跌。`;
  } else if (trapStatus === 'bull_trap') {
    marketCouplingBadge = '大盘诱多防回落';
    marketCouplingText = `大盘日内触发诱多警报，若该股今日强拉(相对沪深300 ${alphaVsMarket >= 0 ? '+' : ''}${alphaVsMarket}%)却伴随主力净卖出，谨防尾盘/次日随指数回吐。`;
  } else if (trapStatus === 'bear_trap') {
    marketCouplingBadge = '大盘诱空洗盘窗';
    marketCouplingText = `大盘日内出现绿盘诱空/聪明钱逆势承接特征，若该股有主力托底且守住 ¥${supportPrice.toFixed(2)} 支撑，勿因情绪波动恐慌割肉。`;
  } else if (alphaVsMarket >= 1.8 && net5dMainYi > 0) {
    marketCouplingBadge = '强Alpha先锋锚';
    marketCouplingText = `当日跑赢沪深300 ${alphaVsMarket >= 0 ? '+' : ''}${alphaVsMarket}% 且5日主力净买 +${net5dMainYi.toFixed(2)}亿：它属市场风险偏好风向标，只要能放量站稳 ¥${breakoutPrice.toFixed(2)}，说明主线多头接力仍在延续。`;
  } else if (cyclePhase === '磨底筑底' && tacticPattern === '低位吸筹') {
    marketCouplingBadge = '冰点先行修复';
    marketCouplingText = `叠加市场处左侧磨底窗口，该股呈现「低位吸筹 + 20日资金先于价格」特征，往往先于大盘指数提前走平企稳，盯紧 ¥${supportPrice.toFixed(2)} 承接力度。`;
  } else {
    marketCouplingText = `相对大盘日内偏离 ${alphaVsMarket >= 0 ? '+' : ''}${alphaVsMarket}%（大盘现处「${cyclePhase ?? '结构震荡'}」），后续大盘若继续放量且该股守住 ¥${supportPrice.toFixed(2)}，有望向 ¥${targetPrice.toFixed(2)} 推进。`;
  }

  const supportGapPct = Number(
    (((supportPrice - latestPrice) / latestPrice) * 100).toFixed(1)
  );
  const breakoutGapPct = Number(
    (((breakoutPrice - latestPrice) / latestPrice) * 100).toFixed(1)
  );

  const scenarios: StockTrendScenario[] = [
    {
      key: 'bull',
      title: `上行突破剧本：站稳 ¥${breakoutPrice.toFixed(2)} 上看 ¥${targetPrice.toFixed(2)}`,
      probPct: bullProb,
      tone: 'rose',
      triggerCondition: `放量突破前高压力 ¥${breakoutPrice.toFixed(2)}（距现价 +${Math.max(0.5, breakoutGapPct).toFixed(1)}%），且当日主力大单继续净流入转强`,
      expectedPath: `筹码获利盘锁仓换手，均线发散向上打开波段空间，向 ¥${targetPrice.toFixed(2)} 一线主升试探。`,
      actionRule: `确认放量突破后顺势持有或回踩 5 日线低吸，不追单日无量脉冲；若回踩跌破 ¥${supportPrice.toFixed(2)} 则兑现减仓。`,
    },
    {
      key: 'base',
      title: `基准震荡剧本：¥${supportPrice.toFixed(2)} ~ ¥${breakoutPrice.toFixed(2)} 区间换手`,
      probPct: baseProb,
      tone: 'cyan',
      triggerCondition: `多空在 20 日/平均成本 ¥${supportPrice.toFixed(2)} 上方消化浮筹，主力小幅波动但未连续大额撤退`,
      expectedPath: `随大盘结构轮动在 ¥${supportPrice.toFixed(2)}（${supportGapPct}%）至 ¥${breakoutPrice.toFixed(2)} 箱体内洗盘拉锯。`,
      actionRule: `靠近 ¥${supportPrice.toFixed(2)} 缩量企稳可低吸试错，触及 ¥${breakoutPrice.toFixed(2)} 滞涨缩量高抛滚动。`,
    },
    {
      key: 'bear',
      title: `破位回撤剧本：失守 ¥${supportPrice.toFixed(2)} 下探 ¥${defensePrice.toFixed(2)}`,
      probPct: bearProb,
      tone: 'emerald',
      triggerCondition: `跌破核心成本支撑 ¥${supportPrice.toFixed(2)} 且伴随主力净流出扩大（或大盘触发诱多/急跌踩踏）`,
      expectedPath: `获利筹码松动引发补跌回撤，考验前低防守位 ¥${defensePrice.toFixed(2)} 甚至向下一级平台寻底。`,
      actionRule: `严守 ¥${defensePrice.toFixed(2)} 硬止损防线，反抽无法收复 ¥${supportPrice.toFixed(2)} 前严禁盲目补仓摊低成本。`,
    },
  ];

  return {
    stanceBadge,
    tone,
    marketCouplingBadge,
    marketCouplingText,
    priceLadder: {
      defensePrice,
      supportPrice,
      currentPrice: Number(latestPrice.toFixed(2)),
      breakoutPrice,
      targetPrice,
    },
    scenarios,
  };
}

export interface SessionRecapTile {
  key: string;
  title: string;
  metric: string;
  metricTone: 'red' | 'emerald' | 'amber' | 'sky' | 'slate';
  summary: string;
}

export interface SessionOutlookBranch {
  key: 'base' | 'bull' | 'bear';
  title: string;
  probPct: number;
  tone: 'cyan' | 'rose' | 'emerald';
  trigger: string;
  expectation: string;
  action: string;
}

export interface WallStreetSessionNote {
  ready: boolean;
  phase: AShareSessionPhase;
  phaseBadge: string;
  outlookTitle: string;
  stanceLabel: string;
  stanceTone: 'rose' | 'cyan' | 'amber' | 'emerald';
  headline: string;
  recapTiles: SessionRecapTile[];
  outlookBranches: SessionOutlookBranch[];
  analystQuote: string;
}

/**
 * Wall Street Chief Desk Closing & Midday Review Generator:
 * Synthesizes real tape volume, 4-tier smart money vs retail flow,
 * broad-based ETF pulses / SSE share changes, and cross-market windvanes
 * into a crisp closing summary + afternoon / next-session tactical playbook.
 */
export function evaluateWallStreetSessionNote(params: {
  sessionPhase: AShareSessionPhase;
  marketFlow: MarketFlowPayload | null;
  caution: CautionEvaluation;
  advice: MarketQuantAdvice;
  desk: WallStreetDeskBrief;
  etfItems: EtfRealtimeItem[];
  etfShares?: EtfSharesPayload | null;
  intradayTrajectory?: IntradayBucketPoint[];
}): WallStreetSessionNote {
  const {
    sessionPhase,
    marketFlow,
    caution,
    advice,
    desk,
    etfItems,
    etfShares,
  } = params;

  const isMidday = sessionPhase === 'midday_close';
  const isDayClose = sessionPhase === 'day_close';
  const phaseBadge = isMidday
    ? '午盘总结 · 下午怎么看'
    : isDayClose
      ? '收盘总结 · 后市怎么看'
      : sessionPhase === 'morning'
        ? '早盘简评 · 下午怎么看'
        : sessionPhase === 'afternoon'
          ? '午后简评 · 尾盘怎么看'
          : '盘前简评 · 今日怎么看';

  const outlookTitle =
    isMidday || sessionPhase === 'morning'
      ? '下午怎么看（13:00–15:00）'
      : isDayClose
        ? '明天怎么看（3种可能）'
        : sessionPhase === 'afternoon'
          ? '尾盘与明天怎么看'
          : '今日盘面怎么看';

  if (!marketFlow || !advice.ready) {
    return {
      ready: false,
      phase: sessionPhase,
      phaseBadge,
      outlookTitle,
      stanceLabel: '等待数据',
      stanceTone: 'cyan',
      headline: '正在拉取两市成交与主力资金流向，稍等几秒即生成大白话总结。',
      recapTiles: [],
      outlookBranches: [],
      analystQuote: '先看大资金买还是卖，再决定动不动手。',
    };
  }

  const indices = marketFlow.indices ?? [];
  const sh = indices.find((i) => i.symbol === 'sh000001');
  const cyb = indices.find((i) => i.symbol === 'sz399006');

  const breadth = marketFlow.breadth;
  const allUp = breadth?.allStocksUp ?? 0;
  const allDown = breadth?.allStocksDown ?? 0;
  const allTotal = allUp + allDown + (breadth?.allStocksFlat ?? 0);
  const upPct = allTotal > 0 ? Math.round((allUp / allTotal) * 100) : 50;
  const turnoverYi = breadth?.totalTurnoverYi ?? 0;

  const fourTier = marketFlow.fourTierFlow;
  const mainNet = fourTier?.mainYi ?? marketFlow.totalSectorMainNetYi ?? 0;
  const smallNet = fourTier?.smallYi ?? 0;
  const sentiment = marketFlow.sentimentPool;
  const sealRate = sentiment?.sealRatePct ?? 0;

  const hotEtfs = etfItems
    .filter((e) => e.volumeRatio >= 1.35)
    .sort((a, b) => b.volumeRatio - a.volumeRatio);
  const net5d = etfShares?.period5dNetFlowYi ?? 0;

  const topIn = [...(marketFlow.sectors ?? [])]
    .sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi)
    .slice(0, 2);
  const topOut = [...(marketFlow.sectors ?? [])]
    .sort((a, b) => a.mainNetInflowYi - b.mainNetInflowYi)
    .slice(0, 2);

  const diag = advice.macroDiagnosis;
  const stanceTone: WallStreetSessionNote['stanceTone'] =
    caution.level === 'evacuate' || diag.isCrash
      ? 'emerald'
      : diag.isBullTrap || advice.quantAlgo.level === 'churn_alert'
        ? 'amber'
        : advice.regime === '积极做多' || diag.isBottomWindow || diag.isBearTrap
          ? 'rose'
          : 'cyan';

  const stanceLabel =
    caution.level === 'evacuate'
      ? '偏弱防跌'
      : diag.isBullTrap
        ? '小心虚涨'
        : diag.isBottomWindow || diag.isBearTrap
          ? '低位有撑'
          : advice.regime === '积极做多'
            ? '偏强做多'
            : '震荡轮动';

  const shText = sh ? `上证${formatArrowPct(sh.changePct, 2)}` : '大盘';
  const cybText = cyb ? `创业板${formatArrowPct(cyb.changePct, 2)}` : '';
  const volShort =
    turnoverYi > 0 ? `${Math.round(turnoverYi).toLocaleString('zh-CN')}亿` : '--';

  let headline = '';
  if (diag.isBullTrap) {
    headline = `指数看着涨（${shText}），但大资金其实在卖出 ${formatArrowYiSmart(mainNet)}、散户在接盘，属于偏虚的上涨，别盲目追高。`;
  } else if (diag.isBearTrap || diag.isBottomWindow) {
    headline = `表面走弱（${shText}、仅 ${upPct}% 个股上涨），但大资金与国家队在低位偷偷吸筹，属于“震仓筑底”，别轻易割肉。`;
  } else if (mainNet >= 25 && upPct >= 52) {
    headline = `今天行情偏暖：${shText}${cybText ? `、${cybText}` : ''}，有 ${upPct}% 个股上涨，大资金真金白银净买 ${formatArrowYiSmart(mainNet)}，拿稳主线即可。`;
  } else if (mainNet <= -60 && upPct <= 42) {
    headline = `今天整体偏弱：${shText}、仅 ${upPct}% 个股上涨，大资金净卖出 ${formatArrowYiSmart(mainNet)}，少出手多观察，守住手头现金。`;
  } else {
    headline = `今天是“板块各自走”的震荡市：${shText}${cybText ? `、${cybText}` : ''}，共 ${upPct}% 个股上涨，钱只往少数热点流，适合低吸不适合追涨。`;
  }

  const tile1Tone: SessionRecapTile['metricTone'] =
    upPct >= 58 ? 'red' : upPct <= 38 ? 'emerald' : 'sky';
  const tile2Tone: SessionRecapTile['metricTone'] =
    mainNet >= 20 ? 'red' : mainNet <= -20 ? 'emerald' : 'amber';
  const tile3Tone: SessionRecapTile['metricTone'] =
    (topIn[0]?.mainNetInflowYi ?? 0) >= 8 ? 'red' : 'sky';

  const teamShortNote =
    caution.level === 'evacuate'
      ? '国家队近期有减持动作，护盘力度减弱'
      : hotEtfs.length > 0
        ? `国家队宽基（${hotEtfs[0].indexName}）盘中有放量托底`
        : net5d >= 20
          ? '国家队近5天整体偏买入托底'
          : '国家队表现平稳，没有明显动作';

  const moneyVerb =
    mainNet > 25 && smallNet < 0
      ? '大资金在买、散户在卖（偏健康）'
      : mainNet < -25 && smallNet > 25
        ? '大资金在卖、散户在接（注意别追高）'
        : mainNet >= 20
          ? '大资金整体偏买入做多'
          : mainNet <= -20
            ? '大资金整体偏卖出兑现'
            : '大资金小幅进出，观望为主';

  const cm = advice.globalMacro.crossMarket;
  const cmTileTone: SessionRecapTile['metricTone'] =
    cm.overallTone === 'rose'
      ? 'red'
      : cm.overallTone === 'emerald'
        ? 'emerald'
        : cm.overallTone === 'amber'
          ? 'amber'
          : 'sky';

  const recapTiles: SessionRecapTile[] = [
    {
      key: 'breadth',
      title: '1. 今天好不好赚钱？',
      metric: `${upPct}% 个股上涨`,
      metricTone: tile1Tone,
      summary: `两市成交 ${volShort}，涨 ${allUp} 家 / 跌 ${allDown} 家${
        sentiment ? `（涨停 ${sentiment.limitUpCount} 家、封板率 ${sealRate}%）` : ''
      }。`,
    },
    {
      key: 'smart_money',
      title: '2. 大资金在买还是卖？',
      metric: `主力 ${formatArrowYiSmart(mainNet)}`,
      metricTone: tile2Tone,
      summary: `${moneyVerb}；${teamShortNote}。`,
    },
    {
      key: 'sector_focus',
      title: '3. 钱流去了哪里？',
      metric: topIn[0]?.name ?? '板块轮动',
      metricTone: tile3Tone,
      summary: `买得最多：${
        topIn.map((s) => `${s.name}(${formatArrowYiSmart(s.mainNetInflowYi)})`).join('、') || '--'
      }；卖得最多：${
        topOut.map((s) => `${s.name}(${formatArrowYiSmart(s.mainNetInflowYi)})`).join('、') || '--'
      }。`,
    },
    ...(cm.ready
      ? [
          {
            key: 'cross_market',
            title: '4. 外盘/金银/币圈/期货影响',
            metric: cm.overallBadge,
            metricTone: cmTileTone,
            summary: cm.overallVerdict,
          } satisfies SessionRecapTile,
        ]
      : []),
  ];

  const baseBranch = desk.scenarios.find((s) => s.key === 'base');
  const bullBranch = desk.scenarios.find((s) => s.key === 'bull');
  const bearBranch = desk.scenarios.find((s) => s.key === 'bear');

  const leadName = topIn[0]?.name ?? '领涨主线';
  const outName = topOut[0]?.name ?? '流出较多板块';
  const nextWord = isMidday || sessionPhase === 'morning' ? '下午' : '明天';
  const metalHot =
    (advice.globalMacro.buckets.goldPct ?? 0) >= 1.2 ||
    (advice.globalMacro.buckets.silverPct ?? 0) >= 2.0;
  const btcDrop = (advice.globalMacro.buckets.btcPct ?? 0) <= -4.5;

  const outlookBranches: SessionOutlookBranch[] = [
    {
      key: 'base',
      title: `最可能：继续震荡轮动`,
      probPct: baseBranch?.probPct ?? 55,
      tone: 'cyan',
      trigger: `${nextWord}成交稳住、A50期指波动可控且主力不大幅砸盘`,
      expectation: `${nextWord}大概率指数小幅波动，资金围着【${leadName}${
        metalHot ? ' / 贵金属资源' : ''
      }】来回切换，避开一直流出的【${outName}】。`,
      action: `保持 ${advice.positionMin}~${advice.positionMax}% 仓位，只买回调下来的热门股${
        btcDrop ? '（注意虚拟币大跌后少追高位题材）' : '，涨高了别追'
      }。`,
    },
    {
      key: 'bull',
      title: `转强：放量往上冲`,
      probPct: bullBranch?.probPct ?? 25,
      tone: 'rose',
      trigger: `${nextWord}大资金翻正大买，叠加美股/A50/日韩风险偏好配合`,
      expectation: `只要机构和主力继续加钱进来、外盘不拖后腿，市场就会摆脱小震荡，带动大盘一起走强。`,
      action: `看到大资金放量回流，再顺势加仓当天领涨的前排板块。`,
    },
    {
      key: 'bear',
      title: `防跌：冲高回落`,
      probPct: bearBranch?.probPct ?? 20,
      tone: 'emerald',
      trigger: `${nextWord}主力越卖越多、炸板变多，或隔夜美股/A50大跌拖累`,
      expectation: `如果大单加速跑路、外盘避险抽血，高位纯题材小票容易集体跳水拖累大盘。`,
      action: `一旦出现走弱信号，手里破位的票先减仓保护利润，别急着抄底。`,
    },
  ];

  let analystQuote = '核心原则：跟着大资金真买的方向做低吸，外盘动荡时把仓位收一收。';
  if (diag.isBullTrap) {
    analystQuote = '核心提醒：指数涨但主力在撤，趁还有买盘时记得分批落袋，别追高接最后一棒。';
  } else if (diag.isBottomWindow || diag.isBearTrap) {
    analystQuote = '核心提醒：下跌时只要大资金和国家队在接，别慌着低位割肉，耐心等企稳。';
  } else if (caution.level === 'evacuate') {
    analystQuote = '核心提醒：护盘大资金连续撤退期，保住本金比什么都重要，先管住手。';
  } else if (btcDrop && metalHot) {
    analystQuote = '核心提醒：币圈大跌+金银避险抢筹时，别去追高位连板小票，资源对冲+等主力低吸更稳。';
  }

  return {
    ready: true,
    phase: sessionPhase,
    phaseBadge,
    outlookTitle,
    stanceLabel,
    stanceTone,
    headline,
    recapTiles,
    outlookBranches,
    analystQuote,
  };
}
