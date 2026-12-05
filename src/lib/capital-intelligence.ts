import type { LhbRankItem } from '@/app/api/market/news/route';
import type { EtfSharesPayload } from '@/app/api/etf/shares/route';
import type {
  HoldingRecord,
  MarketFlowPayload,
  ResonanceScore,
} from './types';

export type LhbArchetype =
  | 'INST_MAIN'
  | 'HOT_MONEY'
  | 'QUANT_CHURN'
  | 'RETAIL_BAGHOLD'
  | 'NEUTRAL';

export interface LhbGeneDiagnosis {
  archetype: LhbArchetype;
  label: string;
  shortTag: string;
  tone: 'sky' | 'red' | 'amber' | 'emerald' | 'slate';
  scoreDelta: number;
  summary: string;
}

/**
 * Classifies a Dragon-Tiger List (龙虎榜) entry by seat/turnover/net-flow gene:
 * - INST_MAIN: Strong institutional net buy without extreme churn
 * - HOT_MONEY: High-momentum limit-up / strong net inflow driven by syndicate合力
 * - QUANT_CHURN: Extreme turnover / high volume with weak or negative net buy (high next-day dump risk)
 * - RETAIL_BAGHOLD: Heavy net sell on high-level spike (classic distribution / retail bagholding)
 */
export function classifyLhbSignal(item: LhbRankItem): LhbGeneDiagnosis {
  const reason = `${item.reason ?? ''}`;
  const buyYi = Math.max(0, item.buyYi ?? 0);
  const sellYi = Math.max(0, item.sellYi ?? 0);
  const totalYi = buyYi + sellYi;
  const netYi = item.netYi ?? 0;
  const netRatio = totalYi > 0 ? netYi / totalYi : 0;
  const chg = item.changePct ?? 0;

  const isThreeDay = /连续三个交易日|三日/.test(reason);
  const isHighTurnover = /换手率|振幅/.test(reason);

  // Heavy distribution into strength or panic dump
  if (netYi <= -0.6 && netRatio <= -0.22) {
    return {
      archetype: 'RETAIL_BAGHOLD',
      label: '大额净卖·防接盘',
      shortTag: '派发预警',
      tone: 'emerald',
      scoreDelta: -10,
      summary: `龙虎榜净卖出 ${Math.abs(netYi).toFixed(2)} 亿（净占比 ${(netRatio * 100).toFixed(0)}%），主力借高位兑现，严防接盘。`,
    };
  }

  // Quantitative intraday churn signature: huge two-way volume, tiny net ratio, high turnover
  if (
    totalYi >= 1.8 &&
    Math.abs(netRatio) < 0.12 &&
    (isHighTurnover || (chg >= 6 && netYi < 0.25))
  ) {
    return {
      archetype: 'QUANT_CHURN',
      label: '量化对倒·防核按钮',
      shortTag: '量化一日游',
      tone: 'amber',
      scoreDelta: -8,
      summary: `买卖合计 ${totalYi.toFixed(2)} 亿但净流入极薄 (${netYi >= 0 ? '+' : ''}${netYi.toFixed(2)} 亿)，典型高频量化对倒，次日承压风险高。`,
    };
  }

  // Institutional / trend main-force accumulation: multi-day or strong net buy with healthy ratio
  if (netYi >= 0.8 && netRatio >= 0.22 && (isThreeDay || chg <= 11.5)) {
    return {
      archetype: 'INST_MAIN',
      label: '机构合力·主升潜质',
      shortTag: '机构主升',
      tone: 'sky',
      scoreDelta: 6,
      summary: `净买入 +${netYi.toFixed(2)} 亿（买方占优 ${(netRatio * 100).toFixed(0)}%），筹码锁仓度较高，具备趋势延续性。`,
    };
  }

  // Active hot-money momentum break
  if (netYi >= 0.3 && chg >= 7.5 && netRatio >= 0.12) {
    return {
      archetype: 'HOT_MONEY',
      label: '游资封板·动量共振',
      shortTag: '游资合力',
      tone: 'red',
      scoreDelta: 3,
      summary: `强封涨势 (+${chg.toFixed(1)}%) 且净买 +${netYi.toFixed(2)} 亿，游资合力特征明显，宜低吸不盲追一字。`,
    };
  }

  return {
    archetype: 'NEUTRAL',
    label: '多空分歧·常规上榜',
    shortTag: '分歧博弈',
    tone: 'slate',
    scoreDelta: 0,
    summary: `净额 ${netYi >= 0 ? '+' : ''}${netYi.toFixed(2)} 亿，多空席位博弈均衡，观察次日量能承接。`,
  };
}

export type NationalTeamStance =
  | 'TRUE_SUPPORT'
  | 'INDEX_ONLY_DRAIN'
  | 'QUIET_DISTRIBUTE'
  | 'STANDBY';

export interface NationalTeamIntentReport {
  stance: NationalTeamStance;
  title: string;
  badge: string;
  tone: 'red' | 'amber' | 'emerald' | 'sky';
  summary: string;
  actionGuide: string;
  confidencePct: number;
  metrics: { label: string; value: string; tone: 'red' | 'emerald' | 'amber' | 'sky' | 'slate' }[];
}

/**
 * Cross-validates 4 National Team dimensions:
 * 1) Intraday 12 broad-based ETF volume resonance
 * 2) SSE 10-day real net subscription/redemption
 * 3) HS300 vs CSI1000 divergence scissor gap
 * 4) Quarterly holdings net increase vs reduction ratio
 */
export function evaluateNationalTeamIntent(params: {
  resonanceScore?: ResonanceScore;
  etfShares?: EtfSharesPayload | null;
  marketFlow?: MarketFlowPayload | null;
  holdingsIncreaseCount?: number;
  holdingsReduceCount?: number;
  holdingsNewCount?: number;
}): NationalTeamIntentReport {
  const score = params.resonanceScore?.totalScore ?? 35;
  const net10d = params.etfShares?.period10dNetFlowYi ?? 0;
  const net5d = params.etfShares?.period5dNetFlowYi ?? 0;

  const hs300 = params.marketFlow?.indices.find((i) => i.symbol === 'sh000300')?.changePct ?? 0;
  const csi1000 = params.marketFlow?.indices.find((i) => i.symbol === 'sh000852')?.changePct ?? 0;
  const scissorGap = Number((hs300 - csi1000).toFixed(2));

  const inc = (params.holdingsIncreaseCount ?? 0) + (params.holdingsNewCount ?? 0);
  const red = params.holdingsReduceCount ?? 0;
  const holdBiasPct = inc + red > 0 ? Math.round((inc / (inc + red)) * 100) : 50;

  const metrics: NationalTeamIntentReport['metrics'] = [
    {
      label: '盘中护盘共振',
      value: `${score}分`,
      tone: score >= 60 ? 'red' : score >= 40 ? 'sky' : 'slate',
    },
    {
      label: '10日真实申赎',
      value: `${net10d >= 0 ? '+' : ''}${net10d.toFixed(1)}亿`,
      tone: net10d >= 20 ? 'red' : net10d <= -20 ? 'emerald' : 'slate',
    },
    {
      label: '300 vs 1000剪刀差',
      value: `${scissorGap >= 0 ? '+' : ''}${scissorGap.toFixed(2)}%`,
      tone: scissorGap >= 0.8 ? 'amber' : scissorGap <= -0.8 ? 'sky' : 'slate',
    },
    {
      label: '季报增持占比',
      value: `${holdBiasPct}%`,
      tone: holdBiasPct >= 55 ? 'red' : holdBiasPct <= 42 ? 'emerald' : 'slate',
    },
  ];

  // Case 1: Quiet distribution (negative 10d & 5d ETF redemptions)
  if (net10d <= -35 || (net5d <= -25 && score < 45)) {
    return {
      stance: 'QUIET_DISTRIBUTE',
      title: '借势温和派发 · 宽基份额净赎回',
      badge: '派发警惕',
      tone: 'emerald',
      summary: `近10日上交所宽基ETF净赎回 ${Math.abs(net10d).toFixed(1)} 亿（5日 ${net5d.toFixed(1)} 亿），护盘资金逢高兑现筹码。`,
      actionGuide: '降低指数追高仓位，收紧移动止盈，聚焦低位独立主线或保持高现金防御。',
      confidencePct: Math.min(92, Math.round(62 + Math.min(30, Math.abs(net10d) * 0.35))),
      metrics,
    };
  }

  // Case 2: Index-only drain (HS300 strongly outperforms CSI1000 + high resonance -> draining small caps)
  if (scissorGap >= 0.9 && (score >= 52 || net10d >= 15)) {
    return {
      stance: 'INDEX_ONLY_DRAIN',
      title: '拉权重护指数 · 小盘题材抽血',
      badge: '权重虹吸',
      tone: 'amber',
      summary: `沪深300跑赢中证1000达 +${scissorGap.toFixed(2)}%，大资金集中托举权重宽基，中小盘弹性题材承压。`,
      actionGuide: '切勿盲目抄底弱势小微盘，仓位优先向沪深300/上证50及国家队重仓中军倾斜。',
      confidencePct: Math.min(88, Math.round(58 + scissorGap * 15)),
      metrics,
    };
  }

  // Case 3: True broad support (real net subscription + strong resonance)
  if ((net10d >= 25 && score >= 45) || score >= 68) {
    return {
      stance: 'TRUE_SUPPORT',
      title: '真金白银托底 · 护盘吸筹共振',
      badge: '真托底',
      tone: 'red',
      summary: `宽基盘中护盘共振 ${score} 分且10日真实净申购 +${net10d.toFixed(1)} 亿，下方政策与资金安全垫扎实。`,
      actionGuide: '大盘系统性下行空间受限，可围绕国家队增持行业与主力净流入龙头积极布局做T。',
      confidencePct: Math.min(94, Math.round(60 + score * 0.35)),
      metrics,
    };
  }

  // Case 4: Standby / neutral market-driven regime
  return {
    stance: 'STANDBY',
    title: '国家队静默观望 · 市场自主博弈',
    badge: '静默休兵',
    tone: 'sky',
    summary: `当前宽基护盘共振 ${score} 分、10日申赎 ${net10d >= 0 ? '+' : ''}${net10d.toFixed(1)} 亿，未见强干预，以场内主力与游资结构性轮动为主。`,
    actionGuide: '跟随行业资金流向与龙虎榜机构合力方向精选个股，严守个股止损纪律。',
    confidencePct: 68,
    metrics,
  };
}

export interface ThreeWayResonanceItem {
  tsCode: string;
  name: string;
  sector: string;
  price: number;
  changePct: number;
  resonanceLevel: 2 | 3;
  tags: string[];
  nationalTeamValueYi: number;
  nationalTeamChange: string;
  lhbNetYi: number | null;
  lhbTag: string | null;
  score: number;
}

/**
 * Cross-joins National Team quarterly holdings x Live LHB seat quality x Main-force inflow sectors
 * to surface 2-way and 3-way institutional capital resonance candidates.
 */
export function buildThreeWayResonancePool(params: {
  holdingsRecords: HoldingRecord[];
  lhbList: LhbRankItem[];
  topInflowSectors: string[];
}): ThreeWayResonanceItem[] {
  const { holdingsRecords, lhbList, topInflowSectors } = params;
  if (holdingsRecords.length === 0) return [];

  const sectorSet = new Set(topInflowSectors.map((s) => s.trim()).filter(Boolean));
  const lhbMap = new Map<string, { item: LhbRankItem; gene: LhbGeneDiagnosis }>();
  for (const item of lhbList) {
    const gene = classifyLhbSignal(item);
    lhbMap.set(item.tsCode, { item, gene });
  }

  // Deduplicate holdings by tsCode (aggregate market value & prefer 新进/增持 status)
  const holdMap = new Map<
    string,
    {
      tsCode: string;
      name: string;
      sector: string;
      valueYi: number;
      changeType: string;
      instCount: number;
    }
  >();
  for (const r of holdingsRecords) {
    const prev = holdMap.get(r.tsCode);
    const valYi = r.marketValueYi ?? 0;
    if (!prev) {
      holdMap.set(r.tsCode, {
        tsCode: r.tsCode,
        name: r.name,
        sector: r.industry || '核心底仓',
        valueYi: valYi,
        changeType: r.changeType || '不变',
        instCount: 1,
      });
    } else {
      prev.valueYi += valYi;
      prev.instCount += 1;
      if (r.changeType === '新进' || r.changeType === '增持') {
        prev.changeType = r.changeType;
      }
    }
  }

  const results: ThreeWayResonanceItem[] = [];
  for (const h of holdMap.values()) {
    const lhbEntry = lhbMap.get(h.tsCode);
    // Exclude toxic retail baghold / quant churn traps
    if (
      lhbEntry &&
      (lhbEntry.gene.archetype === 'RETAIL_BAGHOLD' ||
        lhbEntry.gene.archetype === 'QUANT_CHURN')
    ) {
      continue;
    }

    const inHotSector =
      sectorSet.has(h.sector) ||
      [...sectorSet].some((s) => h.sector.includes(s) || s.includes(h.sector));
    const isFreshHold = h.changeType === '新进' || h.changeType === '增持';
    const hasPositiveLhb = Boolean(lhbEntry && lhbEntry.item.netYi > 0);

    let resonanceCount = 1; // National Team base
    const tags: string[] = [
      isFreshHold ? `国家队${h.changeType}` : h.instCount >= 2 ? `多路国家队(${h.instCount})` : '国家队重仓',
    ];
    if (inHotSector) {
      resonanceCount += 1;
      tags.push('主力净买行业');
    }
    if (hasPositiveLhb && lhbEntry) {
      resonanceCount += 1;
      tags.push(lhbEntry.gene.shortTag);
    }

    if (resonanceCount < 2) continue;

    const score = Math.min(
      99,
      Math.round(
        58 +
          (resonanceCount === 3 ? 22 : 10) +
          (isFreshHold ? 8 : 0) +
          Math.min(8, h.instCount * 3) +
          (lhbEntry ? lhbEntry.gene.scoreDelta : 0)
      )
    );

    results.push({
      tsCode: h.tsCode,
      name: h.name,
      sector: h.sector,
      price: lhbEntry?.item.close ?? 0,
      changePct: lhbEntry?.item.changePct ?? 0,
      resonanceLevel: resonanceCount >= 3 ? 3 : 2,
      tags,
      nationalTeamValueYi: Number(h.valueYi.toFixed(1)),
      nationalTeamChange: h.changeType,
      lhbNetYi: lhbEntry ? lhbEntry.item.netYi : null,
      lhbTag: lhbEntry ? lhbEntry.gene.shortTag : null,
      score,
    });
  }

  return results
    .sort((a, b) => b.resonanceLevel - a.resonanceLevel || b.score - a.score || b.nationalTeamValueYi - a.nationalTeamValueYi)
    .slice(0, 12);
}

export type GlobalMacroRegimeId =
  | 'GLOBAL_RISK_ON'
  | 'DOLLAR_SQUEEZE'
  | 'GEOPOLITICAL_HAVEN'
  | 'CHINA_DECOUPLE_REBOUND'
  | 'GLOBAL_NEUTRAL_ROTATION';

export interface WallStreetScenario {
  id: 'BASE' | 'BULL' | 'BEAR';
  label: string;
  probabilityPct: number;
  tone: 'sky' | 'red' | 'emerald';
  horizon: string;
  pathSummary: string;
  trigger: string;
  actionPlan: string;
}

export interface WallStreetChiefOutlook {
  globalRegimeId: GlobalMacroRegimeId;
  globalRegimeTitle: string;
  globalTone: 'red' | 'amber' | 'emerald' | 'sky';
  headline: string;
  suggestedPositionBand: string;
  pillars: {
    id: 'global' | 'national_team' | 'main_force' | 'lhb';
    title: string;
    badge: string;
    tone: 'red' | 'amber' | 'emerald' | 'sky' | 'slate';
    metricLine: string;
    verdict: string;
  }[];
  scenarios: WallStreetScenario[];
  invalidationTriggers: string[];
  focusSectors: string[];
  avoidSectors: string[];
}

/**
 * Wall Street Chief Strategist Synthesis Engine:
 * Combines live Global Macro / FX / Geopolitics (24 cross-market windvanes)
 * with Domestic 3-Force Capital Microstructure (National Team x Main Force x LHB)
 * to produce evidence-grounded, probability-weighted 1~5D scenarios & invalidation rules.
 */
export function evaluateWallStreetChiefOutlook(params: {
  marketFlow?: MarketFlowPayload | null;
  resonanceScore?: ResonanceScore;
  etfShares?: EtfSharesPayload | null;
  lhbList?: LhbRankItem[];
  holdingsIncreaseCount?: number;
  holdingsReduceCount?: number;
  holdingsNewCount?: number;
}): WallStreetChiefOutlook {
  const windvanes = params.marketFlow?.globalWindvanes ?? [];
  const findW = (sym: string) =>
    windvanes.find((g) => g.symbol.toUpperCase() === sym.toUpperCase());

  const usdcnh = findW('USDCNH');
  const dxy = findW('DXY');
  const cha50 = findW('CHA50');
  const hstech = findW('HSTECH');
  const xau = findW('XAU') ?? findW('XAUUSD');
  const cl = findW('CL');
  const cad = findW('CAD');

  const cnhChg = usdcnh?.changePct ?? 0; // positive = RMB depreciation
  const dxyChg = dxy?.changePct ?? 0;
  const chinaOffshoreChg =
    cha50 && hstech
      ? (cha50.changePct + hstech.changePct) / 2
      : cha50?.changePct ?? hstech?.changePct ?? 0;
  const havenChg =
    xau && cl ? (xau.changePct + cl.changePct) / 2 : xau?.changePct ?? cl?.changePct ?? 0;
  const copperChg = cad?.changePct ?? 0;

  // 1. Classify Global World-Order & Cross-Asset Regime
  let globalRegimeId: GlobalMacroRegimeId = 'GLOBAL_NEUTRAL_ROTATION';
  let globalRegimeTitle = '全球宏观中性轮动 · 内资定价主导';
  let globalTone: WallStreetChiefOutlook['globalTone'] = 'sky';
  let globalVerdict =
    '美元与离岸人民币波动受控，外盘未现极端风险偏好冲击，A 股走势主要由内部政策预期与行业景气轮动主导。';
  let globalScore = 0;

  if ((xau && xau.changePct >= 1.1 && cl && cl.changePct >= 1.2) || havenChg >= 1.5) {
    globalRegimeId = 'GEOPOLITICAL_HAVEN';
    globalRegimeTitle = '地缘避险 / 再通胀交易 · 资源防御占优';
    globalTone = 'amber';
    globalVerdict = `黄金 (${xau ? `${xau.changePct >= 0 ? '+' : ''}${xau.changePct}%` : '--'}) 与原油 (${cl ? `${cl.changePct >= 0 ? '+' : ''}${cl.changePct}%` : '--'}) 同步走强，全球定价地缘摩擦或通胀反复，高估值成长股承压、资源/高股息占优。`;
    globalScore = -10;
  } else if (cnhChg >= 0.35 || (dxyChg >= 0.45 && chinaOffshoreChg < -0.5)) {
    globalRegimeId = 'DOLLAR_SQUEEZE';
    globalRegimeTitle = '强美元 / 汇率承压 · 离岸流动性收紧';
    globalTone = 'emerald';
    globalVerdict = `离岸人民币贬值 (${cnhChg >= 0 ? '+' : ''}${cnhChg.toFixed(2)}%) 或美元指数走强 (${dxyChg >= 0 ? '+' : ''}${dxyChg.toFixed(2)}%)，外资风险预算收缩，反弹高度易受北向/离岸压制。`;
    globalScore = -16;
  } else if (chinaOffshoreChg >= 1.1 && cnhChg <= 0.15) {
    globalRegimeId = 'GLOBAL_RISK_ON';
    globalRegimeTitle = '离岸中国资产风险扩张 · 外资共振回流';
    globalTone = 'red';
    globalVerdict = `A50/恒生科技离岸领涨 (${chinaOffshoreChg >= 0 ? '+' : ''}${chinaOffshoreChg.toFixed(2)}%) 且汇率企稳，叠加伦铜 (${copperChg >= 0 ? '+' : ''}${copperChg.toFixed(2)}%) 顺周期回暖，外资具备增配窗口。`;
    globalScore = 16;
  } else if (chinaOffshoreChg >= 0.5 && dxyChg > 0.2) {
    globalRegimeId = 'CHINA_DECOUPLE_REBOUND';
    globalRegimeTitle = '外盘扰动下的中国资产独立定价';
    globalTone = 'sky';
    globalVerdict = '美元虽偏强但离岸中国资产抗跌走强，说明资金正在提前交易国内逆周期政策与独立盈利周期。';
    globalScore = 8;
  }

  // 2. National Team Pillar
  const ntIntent = evaluateNationalTeamIntent({
    resonanceScore: params.resonanceScore,
    etfShares: params.etfShares,
    marketFlow: params.marketFlow,
    holdingsIncreaseCount: params.holdingsIncreaseCount,
    holdingsReduceCount: params.holdingsReduceCount,
    holdingsNewCount: params.holdingsNewCount,
  });
  const ntScoreDelta =
    ntIntent.stance === 'TRUE_SUPPORT'
      ? 16
      : ntIntent.stance === 'INDEX_ONLY_DRAIN'
        ? 4
        : ntIntent.stance === 'QUIET_DISTRIBUTE'
          ? -15
          : 0;

  // 3. Main Force Pillar
  const sectors = params.marketFlow?.sectors ?? [];
  const mainNetYi = params.marketFlow?.totalSectorMainNetYi ?? 0;
  const fourTier = params.marketFlow?.fourTierFlow;
  const topInflow = [...sectors]
    .filter((s) => s.mainNetInflowYi > 0)
    .sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi)
    .slice(0, 3)
    .map((s) => s.name);
  const topOutflow = [...sectors]
    .filter((s) => s.mainNetInflowYi < 0)
    .sort((a, b) => a.mainNetInflowYi - b.mainNetInflowYi)
    .slice(0, 3)
    .map((s) => s.name);

  let mainBadge = '主力观望';
  let mainTone: 'red' | 'amber' | 'emerald' | 'sky' | 'slate' = 'slate';
  let mainVerdict = '两市大单净额温和波动，主力以结构性调仓换股为主。';
  let mainScoreDelta = 0;

  if (mainNetYi >= 120) {
    mainBadge = '主力大举扫货';
    mainTone = 'red';
    mainVerdict = `两市主力净流入 +${mainNetYi.toFixed(0)} 亿，进攻意愿强烈，主线集中在 ${topInflow.join(' / ') || '权重成长'}。`;
    mainScoreDelta = 18;
  } else if (mainNetYi >= 25) {
    mainBadge = '主力温和吸筹';
    mainTone = 'sky';
    mainVerdict = `主力净流入 +${mainNetYi.toFixed(0)} 亿，大资金稳步布局 ${topInflow.join(' / ') || '核心主线'}。`;
    mainScoreDelta = 9;
  } else if (mainNetYi <= -150) {
    mainBadge = '主力集中派发';
    mainTone = 'emerald';
    mainVerdict = `两市主力净流出 ${mainNetYi.toFixed(0)} 亿${fourTier && fourTier.smallYi > 30 ? '且散户逆势接盘' : ''}，短线抛压沉重，切忌追高接飞刀。`;
    mainScoreDelta = -18;
  } else if (mainNetYi <= -30) {
    mainBadge = '主力逢高兑现';
    mainTone = 'amber';
    mainVerdict = `主力净流出 ${mainNetYi.toFixed(0)} 亿，资金从 ${topOutflow.join(' / ') || '高位板块'} 撤离，宜控仓等回踩确认。`;
    mainScoreDelta = -8;
  }

  // 4. LHB Microstructure Pillar
  const lhbList = params.lhbList ?? [];
  let instCnt = 0;
  let hotCnt = 0;
  let quantTrapCnt = 0;
  for (const item of lhbList) {
    const g = classifyLhbSignal(item);
    if (g.archetype === 'INST_MAIN') instCnt += 1;
    else if (g.archetype === 'HOT_MONEY') hotCnt += 1;
    else if (g.archetype === 'QUANT_CHURN' || g.archetype === 'RETAIL_BAGHOLD') quantTrapCnt += 1;
  }
  const lhbTotal = lhbList.length;
  const trapRatio = lhbTotal > 0 ? quantTrapCnt / lhbTotal : 0;

  let lhbBadge = '生态均衡';
  let lhbTone: 'red' | 'amber' | 'emerald' | 'sky' | 'slate' = 'slate';
  let lhbVerdict = '龙虎榜数据待盘后更新或结构中性，按常规趋势纪律执行。';
  let lhbScoreDelta = 0;

  if (lhbTotal > 0) {
    if (trapRatio >= 0.42) {
      lhbBadge = '量化内卷·防核按钮';
      lhbTone = 'amber';
      lhbVerdict = `上榜 ${lhbTotal} 只中量化对倒/派发占比达 ${Math.round(trapRatio * 100)}%（${quantTrapCnt}只），次日追高极易吃面，短线只做低吸做 T。`;
      lhbScoreDelta = -10;
    } else if (instCnt >= 3 && instCnt >= quantTrapCnt) {
      lhbBadge = '机构主导主升';
      lhbTone = 'sky';
      lhbVerdict = `机构主升席位达 ${instCnt} 只、游资合力 ${hotCnt} 只，筹码锁仓度高，具备中期趋势溢价。`;
      lhbScoreDelta = 10;
    } else if (hotCnt >= 3) {
      lhbBadge = '游资接力活跃';
      lhbTone = 'red';
      lhbVerdict = `游资合力 ${hotCnt} 只、机构 ${instCnt} 只，短线赚钱效应较好，紧盯核心前排避免杂毛补涨。`;
      lhbScoreDelta = 6;
    } else {
      lhbVerdict = `上榜 ${lhbTotal} 只（机构 ${instCnt} · 游资 ${hotCnt} · 预警 ${quantTrapCnt}），分歧博弈为主。`;
    }
  }

  // 5. Probability-Weighted 3 Forward Scenarios (Sum = 100%)
  const compositeScore = Math.max(
    -50,
    Math.min(50, globalScore + ntScoreDelta + mainScoreDelta + lhbScoreDelta)
  );
  const rawBull = Math.max(15, Math.min(55, Math.round(28 + compositeScore * 0.55)));
  const rawBear = Math.max(15, Math.min(55, Math.round(26 - compositeScore * 0.55)));
  const rawBase = Math.max(20, 100 - rawBull - rawBear);

  const posMin = compositeScore >= 20 ? 60 : compositeScore >= 5 ? 45 : compositeScore <= -18 ? 15 : 30;
  const posMax = compositeScore >= 20 ? 80 : compositeScore >= 5 ? 65 : compositeScore <= -18 ? 35 : 50;

  const headline =
    compositeScore >= 18
      ? '内外资与政策底形成正向共振：震荡上行占优，顺势聚焦主线龙头'
      : compositeScore <= -15
        ? '外部汇率/避险压制叠加内部资金兑现：防守控仓为先，静待放量出清'
        : '世界格局与内资博弈处于均衡震荡期：轻指数重结构，高抛低吸做 T';

  const scenarios: WallStreetScenario[] = [
    {
      id: 'BASE',
      label: '基准情景 · 结构轮动震荡',
      probabilityPct: rawBase,
      tone: 'sky',
      horizon: '未来 1~5 交易日',
      pathSummary:
        ntIntent.stance === 'TRUE_SUPPORT'
          ? '下方有国家队宽基托底、上方受成交量与外盘节奏约束，指数大概率区间箱体震荡，资金围绕前排主线反复轮动。'
          : '指数维持窄幅震荡消化筹码，盘面呈现“权重稳指数、核心主线轮动、尾部题材分化”格局。',
      trigger: `两市成交额维持常态、USDCNH 日内波动 < ±0.35%、主力围绕 ${topInflow.slice(0, 2).join('/') || '核心赛道'} 温和轮动。`,
      actionPlan: `维持 ${posMin}%~${posMax}% 中性弹性仓位；核心底仓用国家队重仓+主力净流入标的，利用盘口 T卖/T买 快挂做 1.5%~2.2% 日内降本。`,
    },
    {
      id: 'BULL',
      label: '乐观情景 · 放量突破主升',
      probabilityPct: rawBull,
      tone: 'red',
      horizon: '未来 1~5 交易日',
      pathSummary:
        '离岸人民币企稳升值叠加 A50/恒科走强，国内主力净流入突破 +150 亿且机构龙虎榜接力扩散，指数放量打开上行空间。',
      trigger: '两市放量增量 ≥ 15% + 主力净流入 > +120 亿 + 沪深300与中证1000同步走强（消除剪刀差抽血）。',
      actionPlan: `确认放量突破后阶梯加仓至 ${Math.min(85, posMax + 15)}%，优先加配「三路资金共振池」与 12 因子 TCA 通过的动量龙头，严守单行业 ≤ 35%。`,
    },
    {
      id: 'BEAR',
      label: '风险情景 · 汇率/派发共振回撤',
      probabilityPct: rawBear,
      tone: 'emerald',
      horizon: '未来 1~5 交易日',
      pathSummary:
        '若强美元/地缘避险升温导致离岸资产承压，同时国家队宽基净赎回且龙虎榜量化核按钮蔓延，高位题材将迎来快速出清。',
      trigger: 'USDCNH 单日贬值 > +0.5% 或两市主力净流出超 -180 亿、跌停家数明显放大。',
      actionPlan: `果断收缩仓位至 ${Math.max(10, posMin - 20)}%~${Math.max(20, posMin)}%，暂停追涨策略簇，必要时一键触发 Kill-Switch 熔断锁仓保利润。`,
    },
  ];

  const invalidationTriggers = [
    `汇率红线：若离岸人民币 (USDCNH) 突破性急贬 (> +0.5%/日) 且 A50 同步下挫 > 1.2%，立即推翻看多基准并降仓至 ≤ 30%。`,
    `国家队证伪：若 10 日宽基 ETF 申赎转为连续大额净赎回 (< -50 亿) 且 12 宽基放量翻绿，说明政策托底阶段性退潮。`,
    `微观结构证伪：若龙虎榜量化一日游/高位派发占比持续 > 45% 且主力净流出 > 150 亿，禁止任何追涨开新仓，仅保留低吸做 T。`,
  ];

  return {
    globalRegimeId,
    globalRegimeTitle,
    globalTone,
    headline,
    suggestedPositionBand: `${posMin}% ~ ${posMax}%`,
    pillars: [
      {
        id: 'global',
        title: '世界格局与汇率流动性',
        badge: globalRegimeTitle.split(' · ')[0],
        tone: globalTone,
        metricLine: `RMB ${cnhChg >= 0 ? '+' : ''}${cnhChg.toFixed(2)}% · DXY ${dxyChg >= 0 ? '+' : ''}${dxyChg.toFixed(2)}% · 离岸中国 ${chinaOffshoreChg >= 0 ? '+' : ''}${chinaOffshoreChg.toFixed(2)}%`,
        verdict: globalVerdict,
      },
      {
        id: 'national_team',
        title: '国家队护盘与政策底',
        badge: ntIntent.badge,
        tone: ntIntent.tone,
        metricLine: ntIntent.metrics.slice(0, 2).map((m) => `${m.label} ${m.value}`).join(' · '),
        verdict: ntIntent.summary,
      },
      {
        id: 'main_force',
        title: '两市主力资金攻防',
        badge: mainBadge,
        tone: mainTone,
        metricLine: `48行业净流 ${mainNetYi >= 0 ? '+' : ''}${mainNetYi.toFixed(1)}亿 · 主线 ${topInflow.slice(0, 2).join('/') || '--'}`,
        verdict: mainVerdict,
      },
      {
        id: 'lhb',
        title: '龙虎榜席位与短线生态',
        badge: lhbBadge,
        tone: lhbTone,
        metricLine: `上榜 ${lhbTotal} 只 · 机构 ${instCnt} · 游资 ${hotCnt} · 避雷 ${quantTrapCnt}`,
        verdict: lhbVerdict,
      },
    ],
    scenarios,
    invalidationTriggers,
    focusSectors: topInflow,
    avoidSectors: topOutflow,
  };
}
