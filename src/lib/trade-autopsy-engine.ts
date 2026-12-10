/**
 * 进阶交易错题归因、因子衰变预警与双层策略升级建议引擎
 * (Post-Trade Autopsy + Factor Decay Detector + Dual-Layer Upgrade Proposals)
 *
 * 纯计算模块（浏览器/服务端/单测通用，零 Node fs 依赖、100% 真实成交数据驱动）。
 */

import type { AllMarketTabId } from './global-markets';
import type { MarketFactorScorecard, PlaybookMarketId } from './strategy-playbook';

export type TradeAutopsyTag =
  | 'CHASE_HIGH'
  | 'CHOP_WHIPSAW'
  | 'PREMATURE_EXIT'
  | 'PROFIT_GIVEBACK'
  | 'HEAVY_STOP_OUT'
  | 'CLEAN_ALPHA';

export interface TradeAutopsyInput {
  id: string;
  market: AllMarketTabId;
  marketLabel: string;
  symbol: string;
  name: string;
  realizedPnlRmb: number;
  returnPct: number;
  rMultiple?: number | null;
  mfePct?: number | null;
  maePct?: number | null;
  holdMinutes?: number | null;
  exitReason?: string;
  soldTooEarly?: boolean;
}

export interface TradeAutopsyRecord {
  id: string;
  market: AllMarketTabId;
  marketLabel: string;
  symbol: string;
  name: string;
  tag: TradeAutopsyTag;
  tagLabel: string;
  realizedPnlRmb: number;
  returnPct: number;
  detail: string;
}

export interface AutopsyBucketStat {
  tag: TradeAutopsyTag;
  label: string;
  count: number;
  sharePct: number;
  netPnlRmb: number;
  tone: 'danger' | 'warn' | 'good';
}

export type FactorHealthStatus = 'ALPHA_STRONG' | 'NEUTRAL' | 'DECAYING';

export interface FactorDecayAlert {
  market: PlaybookMarketId;
  marketLabel: string;
  factorKey: keyof Omit<MarketFactorScorecard, 'updatedAt'>;
  factorLabel: string;
  ic: number;
  samples: number;
  winRatePct: number | null;
  avgPnlRmb: number;
  status: FactorHealthStatus;
  advice: string;
}

export interface DualLayerUpgradeProposal {
  id: string;
  layer: 'LAYER1_PARAM' | 'LAYER2_CODE';
  priority: 'P0' | 'P1' | 'P2';
  title: string;
  evidence: string;
  action: string;
}

export interface TradeAutopsyReport {
  totalAnalyzed: number;
  buckets: AutopsyBucketStat[];
  topMistakes: TradeAutopsyRecord[];
  factorDecayAlerts: FactorDecayAlert[];
  proposals: DualLayerUpgradeProposal[];
  aiUpgradePrompt: string;
}

const TAG_META: Record<
  TradeAutopsyTag,
  { label: string; tone: 'danger' | 'warn' | 'good' }
> = {
  CHASE_HIGH: { label: '追高接盘', tone: 'danger' },
  CHOP_WHIPSAW: { label: '震荡打损', tone: 'danger' },
  HEAVY_STOP_OUT: { label: '重损失控', tone: 'danger' },
  PROFIT_GIVEBACK: { label: '盈利回吐', tone: 'warn' },
  PREMATURE_EXIT: { label: '卖飞主升', tone: 'warn' },
  CLEAN_ALPHA: { label: '精准抓肉', tone: 'good' },
};

const FACTOR_LABELS: Record<keyof Omit<MarketFactorScorecard, 'updatedAt'>, string> = {
  trend: '趋势结构',
  momentum: '动量强弱',
  flowOrVol: '资金/量能',
  macroOrNews: '宏观/催化',
  highAtr: '高波过滤',
};

/**
 * 对单笔真实平仓记录进行错题/抓肉归因打标（严格基于真实 MFE/MAE/R倍数/持仓时长）。
 */
export function classifyTradeAutopsy(input: TradeAutopsyInput): TradeAutopsyRecord {
  const pnl = Number.isFinite(input.realizedPnlRmb) ? input.realizedPnlRmb : 0;
  const ret = Number.isFinite(input.returnPct) ? input.returnPct : 0;
  const mfe = typeof input.mfePct === 'number' && Number.isFinite(input.mfePct) ? input.mfePct : null;
  const mae = typeof input.maePct === 'number' && Number.isFinite(input.maePct) ? input.maePct : null;
  const rMult =
    typeof input.rMultiple === 'number' && Number.isFinite(input.rMultiple) ? input.rMultiple : null;
  const holdMin =
    typeof input.holdMinutes === 'number' && Number.isFinite(input.holdMinutes)
      ? input.holdMinutes
      : null;
  const reason = String(input.exitReason ?? '');

  let tag: TradeAutopsyTag = 'CLEAN_ALPHA';
  let detail = '';

  const capturePct = mfe !== null && mfe > 0.5 ? (ret / mfe) * 100 : null;

  if (pnl < 0 && mfe !== null && mfe >= 3.0) {
    tag = 'PROFIT_GIVEBACK';
    detail = `盘中曾浮盈 +${mfe.toFixed(1)}%，未及时移动保本最终转亏 ${ret.toFixed(2)}%`;
  } else if (
    pnl < 0 &&
    ((rMult !== null && rMult <= -1.5) ||
      ret <= -5.0 ||
      reason.includes('强平') ||
      reason.includes('爆仓'))
  ) {
    tag = 'HEAVY_STOP_OUT';
    detail = `单笔回撤 ${ret.toFixed(2)}%${rMult !== null ? ` (${rMult.toFixed(2)}R)` : ''}，超出稳健单笔风控线`;
  } else if (
    pnl < 0 &&
    ((mfe !== null && mfe < 0.8 && (mae !== null ? mae <= -2.2 : ret <= -2.2)) ||
      (mfe === null && ret <= -2.8 && (holdMin === null || holdMin <= 480)))
  ) {
    tag = 'CHASE_HIGH';
    detail = `入场后几乎无浮盈${mfe !== null ? `(MFE +${mfe.toFixed(1)}%)` : ''}即被套回撤 ${ret.toFixed(2)}%，疑似乖离追高`;
  } else if (
    pnl < 0 &&
    ((holdMin !== null && holdMin <= 180) || reason.includes('止损') || reason.includes('换仓'))
  ) {
    tag = 'CHOP_WHIPSAW';
    detail = `短周期${holdMin !== null ? `(${Math.round(holdMin)}分钟)` : ''}触发离场亏损 ${ret.toFixed(2)}%，震荡市信号噪音偏高`;
  } else if (
    input.soldTooEarly ||
    (pnl >= 0 && capturePct !== null && mfe !== null && mfe >= 3.0 && capturePct < 42)
  ) {
    tag = 'PREMATURE_EXIT';
    detail = input.soldTooEarly
      ? `离场后标的继续大幅拉升，追踪止盈过紧导致卖飞主升浪`
      : `最高浮盈 +${mfe!.toFixed(1)}% 仅锁住 +${ret.toFixed(2)}%（抓肉率 ${Math.round(capturePct!)}%），离场偏早`;
  } else if (pnl >= 0) {
    tag = 'CLEAN_ALPHA';
    detail = `实现收益 +${ret.toFixed(2)}%${rMult !== null ? ` (+${rMult.toFixed(2)}R)` : ''}${
      capturePct !== null ? `，抓肉率 ${Math.min(100, Math.round(capturePct))}%` : ''
    }`;
  } else {
    tag = 'CHOP_WHIPSAW';
    detail = `小幅磨损 ${ret.toFixed(2)}%，需提高入场共振门槛`;
  }

  return {
    id: input.id,
    market: input.market,
    marketLabel: input.marketLabel,
    symbol: input.symbol,
    name: input.name,
    tag,
    tagLabel: TAG_META[tag].label,
    realizedPnlRmb: Number(pnl.toFixed(2)),
    returnPct: Number(ret.toFixed(2)),
    detail,
  };
}

/**
 * 扫描全市场因子计分卡，识别核心有效因子与衰变预警因子。
 */
export function detectFactorDecayAlerts(
  scorecards: Partial<Record<PlaybookMarketId, MarketFactorScorecard>>,
  marketLabels: Record<PlaybookMarketId, string>
): FactorDecayAlert[] {
  const alerts: FactorDecayAlert[] = [];
  const factorKeys: (keyof Omit<MarketFactorScorecard, 'updatedAt'>)[] = [
    'trend',
    'momentum',
    'flowOrVol',
    'macroOrNews',
    'highAtr',
  ];

  for (const [mKey, card] of Object.entries(scorecards) as [
    PlaybookMarketId,
    MarketFactorScorecard | undefined,
  ][]) {
    if (!card) continue;
    const marketLabel = marketLabels[mKey] ?? mKey;
    for (const fk of factorKeys) {
      const stat = card[fk];
      if (!stat || stat.samples < 3) continue;
      const ic = Number.isFinite(stat.icScore) ? stat.icScore : 0;
      let status: FactorHealthStatus = 'NEUTRAL';
      let advice = '样本表现中性，维持基线权重观察。';
      if (ic >= 0.15 && stat.samples >= 4) {
        status = 'ALPHA_STRONG';
        advice = '正向 Alpha 显著，可在样本外验证后适度加权。';
      } else if (ic <= -0.08 && stat.samples >= 4) {
        status = 'DECAYING';
        advice = '因子近期呈负贡献（衰变），建议降权并叠加 Regime 震荡过滤。';
      }
      alerts.push({
        market: mKey,
        marketLabel,
        factorKey: fk,
        factorLabel: FACTOR_LABELS[fk],
        ic: Number(ic.toFixed(3)),
        samples: stat.samples,
        winRatePct: stat.winRatePct,
        avgPnlRmb: Math.round(stat.avgPnlRmb),
        status,
        advice,
      });
    }
  }

  // 衰变预警优先置顶，其次按 |IC| 降序
  alerts.sort((a, b) => {
    const rank = (s: FactorHealthStatus) => (s === 'DECAYING' ? 0 : s === 'ALPHA_STRONG' ? 1 : 2);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    return Math.abs(b.ic) - Math.abs(a.ic);
  });

  return alerts;
}

/**
 * 汇总全市场错题归因、因子衰变预警，并生成【双层升级提案 + AI 代码迭代提示词】。
 */
export function buildTradeAutopsyReport(params: {
  trades: TradeAutopsyInput[];
  scorecards: Partial<Record<PlaybookMarketId, MarketFactorScorecard>>;
  marketLabels: Record<PlaybookMarketId, string>;
}): TradeAutopsyReport {
  const records = params.trades.map(classifyTradeAutopsy);
  const total = records.length;

  const bucketMap = new Map<TradeAutopsyTag, { count: number; netPnlRmb: number }>();
  for (const tag of Object.keys(TAG_META) as TradeAutopsyTag[]) {
    bucketMap.set(tag, { count: 0, netPnlRmb: 0 });
  }
  for (const r of records) {
    const b = bucketMap.get(r.tag)!;
    b.count += 1;
    b.netPnlRmb += r.realizedPnlRmb;
  }

  const buckets: AutopsyBucketStat[] = (Object.keys(TAG_META) as TradeAutopsyTag[]).map((tag) => {
    const b = bucketMap.get(tag)!;
    return {
      tag,
      label: TAG_META[tag].label,
      count: b.count,
      sharePct: total > 0 ? Number(((b.count / total) * 100).toFixed(1)) : 0,
      netPnlRmb: Math.round(b.netPnlRmb),
      tone: TAG_META[tag].tone,
    };
  });

  const topMistakes = records
    .filter((r) => r.tag !== 'CLEAN_ALPHA')
    .sort((a, b) => a.realizedPnlRmb - b.realizedPnlRmb)
    .slice(0, 12);

  const factorDecayAlerts = detectFactorDecayAlerts(params.scorecards, params.marketLabels);
  const proposals: DualLayerUpgradeProposal[] = [];

  const getBucket = (tag: TradeAutopsyTag) => buckets.find((b) => b.tag === tag)!;
  const chaseB = getBucket('CHASE_HIGH');
  const chopB = getBucket('CHOP_WHIPSAW');
  const givebackB = getBucket('PROFIT_GIVEBACK');
  const earlyB = getBucket('PREMATURE_EXIT');
  const heavyB = getBucket('HEAVY_STOP_OUT');

  if (chaseB.count >= 2 && chaseB.sharePct >= 15) {
    proposals.push({
      id: 'prop-chase-high',
      layer: 'LAYER2_CODE',
      priority: 'P0',
      title: '新增「MA20 乖离过热拦截 + 回踩确认」入场因子',
      evidence: `追高接盘占比 ${chaseB.sharePct}%（${chaseB.count} 笔，累计 ${chaseB.netPnlRmb} 元）`,
      action: '对偏离 MA20 超过 12% 的标的强制压降追多评分，改为等待缩量回踩均线或布林带挤压突破后再入场。',
    });
  }

  if (chopB.count >= 2 && chopB.sharePct >= 18) {
    proposals.push({
      id: 'prop-chop-regime',
      layer: 'LAYER2_CODE',
      priority: 'P0',
      title: '强化「震荡市 Regime 识别与趋势策略降权」',
      evidence: `震荡反复打损占比 ${chopB.sharePct}%（${chopB.count} 笔，累计 ${chopB.netPnlRmb} 元）`,
      action: '在布林带宽收窄且趋势斜率走平时自动切换 CHOP_CAUTION 模式：提高开仓门槛 +4 分、禁止短线追突破。',
    });
  }

  if (givebackB.count >= 1 && givebackB.sharePct >= 10) {
    proposals.push({
      id: 'prop-giveback-be',
      layer: 'LAYER1_PARAM',
      priority: 'P0',
      title: '前置保本线至 1.2R，堵住「大赚变亏」漏洞',
      evidence: `盈利回吐转亏 ${givebackB.count} 笔（占比 ${givebackB.sharePct}%，累计 ${givebackB.netPnlRmb} 元）`,
      action: '在策略实验室通过影子回测收紧保本触发线：浮盈达 +3% 或 1.2R 即自动抬高止损至成本+双边费率。',
    });
  }

  if (earlyB.count >= 2 && earlyB.sharePct >= 15) {
    proposals.push({
      id: 'prop-early-trail',
      layer: 'LAYER1_PARAM',
      priority: 'P1',
      title: '放宽趋势主升浪追踪止盈容忍度（防卖飞）',
      evidence: `卖飞主升浪 ${earlyB.count} 笔（占比 ${earlyB.sharePct}%）`,
      action: '对强趋势标的将追踪止盈回撤适当放宽 +0.6%~+1.0%，并采用「1.5R 先止盈一半 + 余仓沿 5 日线持有」。',
    });
  }

  if (heavyB.count >= 1) {
    proposals.push({
      id: 'prop-heavy-stop',
      layer: 'LAYER1_PARAM',
      priority: 'P0',
      title: '高波动标的自动降杠杆 + 硬止损前置',
      evidence: `出现 ${heavyB.count} 笔重损/强平单（累计 ${heavyB.netPnlRmb} 元）`,
      action: '当 ATR14% ≥ 5.5% 时强制压缩单笔仓位与杠杆上限至 1.5x~2.0x，并严格限制单笔最大止损风险 ≤ 账户 1.5%。',
    });
  }

  const decayingFactors = factorDecayAlerts.filter((a) => a.status === 'DECAYING');
  if (decayingFactors.length > 0) {
    const names = decayingFactors
      .slice(0, 4)
      .map((f) => `${f.marketLabel}·${f.factorLabel}(IC=${f.ic})`)
      .join('、');
    proposals.push({
      id: 'prop-factor-decay',
      layer: 'LAYER2_CODE',
      priority: 'P1',
      title: '替换或重构已衰变因子',
      evidence: `检测到 ${decayingFactors.length} 项因子呈负 IC 衰变：${names}`,
      action: '运行样本外影子回测自动降权衰变因子，并在下一轮代码升级中引入订单流失衡/相对强弱 RS 等正交新因子。',
    });
  }

  if (proposals.length === 0) {
    proposals.push({
      id: 'prop-baseline-ok',
      layer: 'LAYER1_PARAM',
      priority: 'P2',
      title: '继续积累真实平仓样本后再触发进化',
      evidence: `当前已分析 ${total} 笔真实平仓回合，暂无显著异常错题集群`,
      action: '保持现行稳健参数运行，待样本数 ≥ 10 笔后运行 Walk-Forward 样本外影子回测评估权重微调。',
    });
  }

  const promptLines = [
    `请基于系统自动归档的真实交易复盘证据（共 ${total} 笔平仓），为本项目执行新一轮策略与因子升级：`,
    ...buckets
      .filter((b) => b.count > 0)
      .map((b) => `- ${b.label}：${b.count} 笔（占比 ${b.sharePct}%，净盈亏 ¥${b.netPnlRmb}）`),
    ...(decayingFactors.length > 0
      ? [
          `- 衰变因子预警：${decayingFactors
            .slice(0, 5)
            .map((f) => `${f.marketLabel}/${f.factorLabel} IC=${f.ic}`)
            .join('；')}`,
        ]
      : []),
    `优先落地的改进项：`,
    ...proposals.slice(0, 4).map((p, idx) => `${idx + 1}. [${p.layer === 'LAYER2_CODE' ? '代码/新因子' : '参数/风控'}] ${p.title}（依据：${p.evidence}）`),
    `要求：全部改动必须 100% 真实数据驱动，严禁未来函数，补齐单元测试并通过 Walk-Forward 样本外验证。`,
  ];

  return {
    totalAnalyzed: total,
    buckets,
    topMistakes,
    factorDecayAlerts,
    proposals,
    aiUpgradePrompt: promptLines.join('\n'),
  };
}
