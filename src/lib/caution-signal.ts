import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type {
  LongTrajectoryPayload,
  WeeklyTrajectoryPoint,
} from '@/app/api/market/long-trajectory/route';
import type { DailyTrajectoryPoint } from '@/app/api/market/trajectory/route';
import type { FourTierCapitalFlow } from '@/lib/types';

export interface IntervalMetrics {
  startDate: string;
  endDate: string;
  weeksCount: number;
  netFlowYi: number;
  netSharesYi: number;
  startMvYi: number;
  endMvYi: number;
  netFlowPct: number;
  hs300Pct: number;
  mainForceYi: number | null;
  mainForceNote?: string;
}

export type CautionLevel = 'evacuate' | 'caution' | 'safe';

export interface CautionEvaluation {
  ready: boolean;
  level: CautionLevel;
  // High-frequency ETF share exit fingerprints
  retreatStreakDays: number;
  retreatStreakYi: number;
  net5dYi: number | null;
  net10dYi: number | null;
  outflowRatio5dPct: number | null;
  stealthDistribution: boolean;
  retreatReasons: string[];
  retreatHeadline: string;
  // Short-term 20D both sides
  etf20dYi: number;
  mainForce20dYi: number;
  todayMainForceYi: number;
  // 6M both sides
  flow6mYi: number;
  pct6m: number;
  start6m: string;
  end6m: string;
  hs3006mPct: number;
  mainForce6mYi: number | null;
  mainForceStart: string;
  mainForceEnd: string;
  mainForceDays: number;
  // 3M both sides
  flow3mYi: number;
  mainForce3mYi: number | null;
  // 1Y National Team + 2Y Peak
  flow1yYi: number;
  pct1y: number;
  start1y: string;
  end1y: string;
  hs3001yPct: number;
  peakMvYi: number;
  peakDate: string;
  currentMvYi: number;
  vsPeakPct: number;
  is6mRetreat: boolean;
  is1yRetreat: boolean;
  bothPositive: boolean;
  badgeText: string;
  summaryText: string;
}

export function calcIntervalMetrics(
  points: WeeklyTrajectoryPoint[],
  startIdx: number,
  endIdx: number
): IntervalMetrics | null {
  if (!points || points.length < 2) return null;
  const lo = Math.max(0, Math.min(startIdx, endIdx, points.length - 2));
  const hi = Math.max(lo + 1, Math.min(points.length - 1, Math.max(startIdx, endIdx)));
  const startPt = points[lo];
  const endPt = points[hi];

  let netFlowYi = 0;
  for (let i = lo + 1; i <= hi; i++) {
    netFlowYi += points[i].weeklyNetYi;
  }
  const netSharesYi = endPt.totalSharesYi - startPt.totalSharesYi;
  const startMvYi = startPt.totalMvYi;
  const endMvYi = endPt.totalMvYi;
  const netFlowPct = startMvYi > 0 ? (netFlowYi / startMvYi) * 100 : 0;
  const hs300Pct =
    startPt.hs300Close > 0
      ? ((endPt.hs300Close - startPt.hs300Close) / startPt.hs300Close) * 100
      : 0;

  let mainForceYi: number | null = null;
  let mainForceNote: string | undefined;
  if (endPt.cumMainForceYi !== null && startPt.cumMainForceYi !== null) {
    mainForceYi = Number(
      (endPt.cumMainForceYi - startPt.cumMainForceYi).toFixed(1)
    );
  } else if (endPt.cumMainForceYi !== null) {
    const firstMfIdx = points.findIndex(
      (p, idx) => idx >= lo && idx <= hi && p.cumMainForceYi !== null
    );
    if (firstMfIdx >= 0 && firstMfIdx <= lo + 2) {
      mainForceYi = Number(endPt.cumMainForceYi.toFixed(1));
      mainForceNote = `${points[firstMfIdx].date.slice(5)}起`;
    }
  }

  return {
    startDate: startPt.date,
    endDate: endPt.date,
    weeksCount: hi - lo,
    netFlowYi: Number(netFlowYi.toFixed(1)),
    netSharesYi: Number(netSharesYi.toFixed(1)),
    startMvYi: Number(startMvYi.toFixed(1)),
    endMvYi: Number(endMvYi.toFixed(1)),
    netFlowPct: Number(netFlowPct.toFixed(1)),
    hs300Pct: Number(hs300Pct.toFixed(2)),
    mainForceYi,
    mainForceNote,
  };
}

/**
 * Evaluates multi-frequency National Team retreat & distribution risk:
 * 1) High-frequency: consecutive SSE ETF net redemptions, 5D/10D outflow & scale ratio
 * 2) Divergence: HS300 flat/up while core ETFs redeem & institutional super-large net sells
 * 3) Long-horizon: 6M/1Y cumulative ETF flow & drawdown vs 2Y peak MV
 */
export function evaluateNationalTeamCaution(
  longData: LongTrajectoryPayload | null | undefined,
  dailyTrajectory?: DailyTrajectoryPoint[],
  etfShares?: EtfSharesPayload | null,
  fourTierFlow?: FourTierCapitalFlow | null
): CautionEvaluation {
  const daily = dailyTrajectory ?? [];
  const lastDaily = daily[daily.length - 1];
  const etfPts = daily.filter((d) => d.cumEtfNetYi !== null);
  const etf20dYi =
    etfPts.length > 0 ? Number((etfPts[etfPts.length - 1].cumEtfNetYi ?? 0).toFixed(1)) : 0;
  const mainForce20dYi = lastDaily ? Number(lastDaily.cumMainForceYi.toFixed(1)) : 0;
  const todayMainForceYi =
    fourTierFlow?.mainYi ?? (lastDaily ? Number(lastDaily.mainForceNetYi.toFixed(1)) : 0);

  // High-frequency ETF share redemption diagnostics (T+1 SSE shares)
  const bars = etfShares?.dailyFlowBars ?? [];
  let retreatStreakDays = 0;
  let retreatStreakYi = 0;
  for (let i = bars.length - 1; i >= 0; i--) {
    if (bars[i].netFlowYi < -1) {
      retreatStreakDays += 1;
      retreatStreakYi += bars[i].netFlowYi;
    } else {
      break;
    }
  }
  retreatStreakYi = Number(retreatStreakYi.toFixed(1));

  const net5dYi =
    etfShares?.period5dNetFlowYi !== undefined
      ? Number(etfShares.period5dNetFlowYi.toFixed(1))
      : null;
  const net10dYi =
    etfShares?.period10dNetFlowYi !== undefined
      ? Number(etfShares.period10dNetFlowYi.toFixed(1))
      : null;

  const last5Bars = bars.slice(-5);
  const hs300Last5Sum = last5Bars.reduce((s, b) => s + b.hs300ChangePct, 0);
  const superLargeYi = fourTierFlow?.superLargeYi ?? todayMainForceYi;
  const stealthDistribution =
    net5dYi !== null &&
    net5dYi <= -45 &&
    hs300Last5Sum >= 0.25 &&
    (superLargeYi <= -20 || mainForce20dYi <= -200);

  const empty: CautionEvaluation = {
    ready: false,
    level: 'safe',
    retreatStreakDays,
    retreatStreakYi,
    net5dYi,
    net10dYi,
    outflowRatio5dPct: null,
    stealthDistribution,
    retreatReasons: [],
    retreatHeadline: '暂无撤退信号',
    etf20dYi,
    mainForce20dYi,
    todayMainForceYi,
    flow6mYi: 0,
    pct6m: 0,
    start6m: '',
    end6m: '',
    hs3006mPct: 0,
    mainForce6mYi: null,
    mainForceStart: '',
    mainForceEnd: '',
    mainForceDays: 0,
    flow3mYi: 0,
    mainForce3mYi: null,
    flow1yYi: 0,
    pct1y: 0,
    start1y: '',
    end1y: '',
    hs3001yPct: 0,
    peakMvYi: 0,
    peakDate: '',
    currentMvYi: 0,
    vsPeakPct: 0,
    is6mRetreat: false,
    is1yRetreat: false,
    bothPositive: false,
    badgeText: '资金校准中',
    summaryText: '正在同步大盘ETF份额与长短周期底仓流向...',
  };

  const h3m = longData?.horizons?.['3m'];
  const h6m = longData?.horizons?.['6m'];
  const h1y = longData?.horizons?.['1y'];
  const h2y = longData?.horizons?.['2y'];
  if (!h6m || !h1y || !h2y || h2y.points.length < 2) {
    // Even if long history is still warming up, evaluate high-frequency exit fingerprints
    const earlyReasons: string[] = [];
    if (retreatStreakDays >= 4 && retreatStreakYi <= -60) {
      earlyReasons.push(`ETF连赎${retreatStreakDays}日(${retreatStreakYi}亿)`);
    } else if (retreatStreakDays >= 3 && retreatStreakYi <= -35) {
      earlyReasons.push(`ETF连赎${retreatStreakDays}日(${retreatStreakYi}亿)`);
    }
    if (stealthDistribution) {
      earlyReasons.push('沪深300未跌但ETF与超大单暗中流出');
    }
    if (earlyReasons.length >= 2 || (retreatStreakDays >= 4 && retreatStreakYi <= -120)) {
      return {
        ...empty,
        level: 'evacuate',
        retreatReasons: earlyReasons,
        retreatHeadline: '短线密集撤退红牌',
        badgeText: '短线密集赎回 · 警惕撤退',
      };
    }
    if (earlyReasons.length === 1) {
      return {
        ...empty,
        level: 'caution',
        retreatReasons: earlyReasons,
        retreatHeadline: '留意短线减持信号',
        badgeText: '出现短线减持指纹',
      };
    }
    return empty;
  }

  const flow3mYi = h3m?.totalNetFlowYi ?? 0;
  const flow6mYi = h6m.totalNetFlowYi;
  const pct6m = h6m.startMvYi > 0 ? Number(((flow6mYi / h6m.startMvYi) * 100).toFixed(1)) : 0;

  const flow1yYi = h1y.totalNetFlowYi;
  const pct1y = h1y.startMvYi > 0 ? Number(((flow1yYi / h1y.startMvYi) * 100).toFixed(1)) : 0;

  const mfSum = longData.mainForceSummary;
  const mainForce6mYi = mfSum?.tradingDaysCount > 0 ? mfSum.net6mYi : null;
  const mainForce3mYi = mfSum?.tradingDaysCount > 0 ? mfSum.net3mYi : null;

  let peakMvYi = 0;
  let peakDate = '';
  for (const p of h2y.points) {
    if (p.totalMvYi > peakMvYi) {
      peakMvYi = p.totalMvYi;
      peakDate = p.date;
    }
  }
  const currentMvYi = h2y.points[h2y.points.length - 1]?.totalMvYi ?? 0;
  const vsPeakPct =
    peakMvYi > 0
      ? Number((((currentMvYi - peakMvYi) / peakMvYi) * 100).toFixed(1))
      : 0;

  const outflowRatio5dPct =
    net5dYi !== null && currentMvYi > 0
      ? Number(((net5dYi / currentMvYi) * 100).toFixed(2))
      : null;

  const is6mRetreat = flow6mYi <= -1000 || pct6m <= -15;
  const is1yRetreat = flow1yYi <= -2000 || pct1y <= -25;
  const bothPositive = flow6mYi > 0 && flow1yYi > 0;
  const mfHeavyOut = mainForce6mYi !== null && mainForce6mYi <= -3000;

  // Collect explicit high-frequency + swing + long-term retreat fingerprints
  const retreatReasons: string[] = [];
  let severeSignals = 0;
  let warnSignals = 0;

  if (retreatStreakDays >= 4 && retreatStreakYi <= -80) {
    severeSignals += 1;
    retreatReasons.push(`大盘ETF连赎 ${retreatStreakDays} 天（累计撤 ${Math.abs(retreatStreakYi).toFixed(0)}亿）`);
  } else if (retreatStreakDays >= 3 && retreatStreakYi <= -30) {
    warnSignals += 1;
    retreatReasons.push(`大盘ETF连续 ${retreatStreakDays} 天净赎回（${retreatStreakYi.toFixed(0)}亿）`);
  }

  if (net5dYi !== null && net10dYi !== null && net5dYi <= -120 && net10dYi <= -200) {
    severeSignals += 1;
    retreatReasons.push(`5日与10日双双大额净赎回（5日 ${net5dYi.toFixed(0)}亿 / 10日 ${net10dYi.toFixed(0)}亿）`);
  } else if (net5dYi !== null && net5dYi <= -60) {
    warnSignals += 1;
    retreatReasons.push(`近5日ETF份额净流出 ${Math.abs(net5dYi).toFixed(0)}亿`);
  }

  if (etf20dYi <= -250 || (outflowRatio5dPct !== null && outflowRatio5dPct <= -1.2)) {
    severeSignals += 1;
    retreatReasons.push(`20日波段净流出 ${Math.abs(etf20dYi).toFixed(0)}亿`);
  }

  if (stealthDistribution) {
    warnSignals += 1;
    retreatReasons.push('拉权重掩护派发：沪深300微涨但ETF赎回+超大单流出');
  }

  if (is6mRetreat || vsPeakPct <= -20) {
    severeSignals += 1;
    retreatReasons.push(`半年累计净撤 ${Math.abs(flow6mYi).toFixed(0)}亿（较2年峰值 ${vsPeakPct.toFixed(1)}%）`);
  } else if (flow6mYi <= -400 || flow3mYi <= -300 || is1yRetreat) {
    warnSignals += 1;
    retreatReasons.push(`中期持仓水位下移（半年 ${flow6mYi >= 0 ? '+' : ''}${flow6mYi.toFixed(0)}亿）`);
  }

  let level: CautionLevel = 'safe';
  let retreatHeadline = '暂无撤退信号';
  let badgeText = '筹码稳定 · 无撤退信号';
  let summaryText = '';

  const mfTag6m =
    mainForce6mYi !== null
      ? `；同期两市主力 ${mainForce6mYi >= 0 ? '净流入' : '净流出'} ${Math.abs(mainForce6mYi).toFixed(0)}亿`
      : '';

  if (is6mRetreat || severeSignals >= 2 || (severeSignals === 1 && warnSignals >= 1)) {
    level = 'evacuate';
    retreatHeadline = '撤退红牌 · 跟随减仓';
    badgeText = '撤退警戒 · 减仓避险';
    summaryText =
      retreatReasons.length > 0
        ? `命中撤退指纹：${retreatReasons.slice(0, 2).join('；')}，切勿硬接筹码。`
        : `汪汪队半年净撤出 ${Math.abs(flow6mYi).toFixed(0)}亿（占期初 ${pct6m.toFixed(1)}%）${mfTag6m}，建议跟随减仓避险。`;
  } else if (severeSignals === 1 || warnSignals >= 1 || mfHeavyOut || !bothPositive) {
    level = 'caution';
    retreatHeadline =
      retreatReasons.length > 0 ? '隐形减持黄牌' : '中长分歧 · 谨慎追高';
    badgeText =
      retreatReasons.length > 0 ? '短中期派发预警 · 控仓' : '筹码分歧 · 禁追高';
    if (retreatReasons.length > 0) {
      summaryText = `留意信号：${retreatReasons[0]}，避免重仓追涨。`;
    } else if (is1yRetreat && flow6mYi > 0) {
      summaryText = `汪汪队半年回补 ↑${flow6mYi.toFixed(0)}亿，但近1年仍净撤出 ${Math.abs(flow1yYi).toFixed(0)}亿${mfTag6m}，切勿重仓追高。`;
    } else {
      summaryText = `汪汪队半年 ${flow6mYi >= 0 ? '↑' : '↓'}${Math.abs(flow6mYi).toFixed(0)}亿、1年 ${flow1yYi >= 0 ? '↑' : '↓'}${Math.abs(flow1yYi).toFixed(0)}亿${mfTag6m}，控制仓位。`;
    }
  } else {
    level = 'safe';
    retreatHeadline = '底仓稳固 · 暂无撤退';
    badgeText = '长短共振 · 底仓稳固';
    summaryText = `大盘ETF近5日与半年(${flow6mYi >= 0 ? '+' : ''}${flow6mYi.toFixed(0)}亿)均无持续派发信号${mfTag6m}。`;
  }

  return {
    ready: true,
    level,
    retreatStreakDays,
    retreatStreakYi,
    net5dYi,
    net10dYi,
    outflowRatio5dPct,
    stealthDistribution,
    retreatReasons,
    retreatHeadline,
    etf20dYi,
    mainForce20dYi,
    todayMainForceYi,
    flow6mYi,
    pct6m,
    start6m: h6m.startDate,
    end6m: h6m.endDate,
    hs3006mPct: h6m.hs300ReturnPct,
    mainForce6mYi,
    mainForceStart: mfSum?.startDate ?? '',
    mainForceEnd: mfSum?.endDate ?? '',
    mainForceDays: mfSum?.tradingDaysCount ?? 0,
    flow3mYi,
    mainForce3mYi,
    flow1yYi,
    pct1y,
    start1y: h1y.startDate,
    end1y: h1y.endDate,
    hs3001yPct: h1y.hs300ReturnPct,
    peakMvYi: Number(peakMvYi.toFixed(1)),
    peakDate,
    currentMvYi: Number(currentMvYi.toFixed(1)),
    vsPeakPct,
    is6mRetreat,
    is1yRetreat,
    bothPositive,
    badgeText,
    summaryText,
  };
}
