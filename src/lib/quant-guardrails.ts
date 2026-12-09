/**
 * Institutional Guardrails inspired by quants.md methodology:
 * - Honest Backtest Skeptic Audit (PASS / FIX / REJECT)
 * - Pre-Trade GO / NO-GO Gate + Loss-at-Stop Estimator
 * - R-Multiple & Expectancy Analytics (with 5% stop fallback for legacy fills)
 * - Portfolio Historical VaR (95% / 99%), CVaR, and Stress Testing
 *
 * Pure browser-and-server-safe module (no Node fs imports).
 */

import type { PortfolioRiskControls } from './paper-types';

export const DEFAULT_DAILY_LOSS_LIMIT_PCT = 8;
export const DEFAULT_MAX_ORDER_NOTIONAL_RMB = 1_500_000;
export const DEFAULT_FALLBACK_STOP_PCT = 5;

export type SkepticVerdict = 'PASS' | 'FIX' | 'REJECT';

export interface SkepticCheckItem {
  id:
    | 'sample_size'
    | 'oos_walkforward'
    | 'cost_drag'
    | 'drawdown_cap'
    | 'survivorship_bias';
  label: string;
  status: SkepticVerdict;
  detail: string;
}

export interface BacktestSkepticAudit {
  verdict: SkepticVerdict;
  score: number;
  summary: string;
  checks: SkepticCheckItem[];
}

export interface BacktestSkepticInput {
  closedTrades: number;
  initialCapitalRmb: number;
  totalFeesRmb: number;
  totalCarryRmb: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  walkForward?: {
    inSampleReturnPct: number;
    outOfSampleReturnPct: number;
    inSampleSharpe: number;
    outOfSampleSharpe: number;
    oosPass: boolean;
  };
}

export function evaluateBacktestSkeptic(
  input: BacktestSkepticInput
): BacktestSkepticAudit {
  const checks: SkepticCheckItem[] = [];

  // 1. Sample size significance
  if (input.closedTrades >= 12) {
    checks.push({
      id: 'sample_size',
      label: '统计样本量',
      status: 'PASS',
      detail: `共 ${input.closedTrades} 笔完整平仓（≥12笔基准），具备基础统计意义`,
    });
  } else if (input.closedTrades >= 6) {
    checks.push({
      id: 'sample_size',
      label: '统计样本量',
      status: 'FIX',
      detail: `仅 ${input.closedTrades} 笔平仓（建议 ≥12 笔），置信区间偏宽`,
    });
  } else {
    checks.push({
      id: 'sample_size',
      label: '统计样本量',
      status: 'REJECT',
      detail: `仅 ${input.closedTrades} 笔平仓（<6笔硬底线），统计样本严重不足`,
    });
  }

  // 2. Walk-Forward OOS decay & overfitting check
  if (input.walkForward) {
    const { inSampleSharpe, outOfSampleSharpe, outOfSampleReturnPct } = input.walkForward;
    const severeDecay =
      (inSampleSharpe > 0.8 && outOfSampleSharpe < inSampleSharpe * 0.2) ||
      outOfSampleSharpe < -0.8 ||
      outOfSampleReturnPct < -8;
    const mildWarning =
      outOfSampleSharpe < 0.1 || outOfSampleReturnPct < -1.5 || !input.walkForward.oosPass;

    if (severeDecay) {
      checks.push({
        id: 'oos_walkforward',
        label: '样本外(OOS)衰减',
        status: 'REJECT',
        detail: `IS夏普 ${inSampleSharpe.toFixed(2)} → OOS夏普 ${outOfSampleSharpe.toFixed(2)}（OOS收益 ${outOfSampleReturnPct.toFixed(2)}%），存在明显过拟合或样本外崩塌`,
      });
    } else if (mildWarning) {
      checks.push({
        id: 'oos_walkforward',
        label: '样本外(OOS)衰减',
        status: 'FIX',
        detail: `IS夏普 ${inSampleSharpe.toFixed(2)} → OOS夏普 ${outOfSampleSharpe.toFixed(2)}（OOS收益 ${outOfSampleReturnPct.toFixed(2)}%），建议继续观察样本外稳定性`,
      });
    } else {
      checks.push({
        id: 'oos_walkforward',
        label: '样本外(OOS)衰减',
        status: 'PASS',
        detail: `IS夏普 ${inSampleSharpe.toFixed(2)} → OOS夏普 ${outOfSampleSharpe.toFixed(2)}，样本外表现稳健`,
      });
    }
  } else {
    checks.push({
      id: 'oos_walkforward',
      label: '样本外(OOS)衰减',
      status: 'FIX',
      detail: '评估窗口不足 20 个交易日，未生成 Walk-Forward 样本外切片',
    });
  }

  // 3. Transaction cost & carry drag
  const baseCap = Math.max(1, input.initialCapitalRmb);
  const totalCostRmb = Math.max(0, input.totalFeesRmb) + Math.abs(input.totalCarryRmb);
  const costDragPct = Number(((totalCostRmb / baseCap) * 100).toFixed(2));
  if (costDragPct > 6) {
    checks.push({
      id: 'cost_drag',
      label: '交易成本侵蚀',
      status: 'REJECT',
      detail: `手续费+资金费累计占初始本金 ${costDragPct}%（>6%警戒），高频换手过度磨损收益`,
    });
  } else if (costDragPct > 3) {
    checks.push({
      id: 'cost_drag',
      label: '交易成本侵蚀',
      status: 'FIX',
      detail: `手续费+资金费累计占初始本金 ${costDragPct}%（3%~6%偏高），可适当拉长持有期`,
    });
  } else {
    checks.push({
      id: 'cost_drag',
      label: '交易成本侵蚀',
      status: 'PASS',
      detail: `成本占比 ${costDragPct}%，处于合理换手区间`,
    });
  }

  // 4. Max drawdown discipline
  if (input.maxDrawdownPct > 28) {
    checks.push({
      id: 'drawdown_cap',
      label: '最大回撤纪律',
      status: 'REJECT',
      detail: `最大回撤 ${input.maxDrawdownPct.toFixed(2)}% 突破 28% 机构硬底线`,
    });
  } else if (input.maxDrawdownPct > 18) {
    checks.push({
      id: 'drawdown_cap',
      label: '最大回撤纪律',
      status: 'FIX',
      detail: `最大回撤 ${input.maxDrawdownPct.toFixed(2)}% 偏高（18%~28%），建议降低杠杆或收紧波动率目标`,
    });
  } else {
    checks.push({
      id: 'drawdown_cap',
      label: '最大回撤纪律',
      status: 'PASS',
      detail: `最大回撤 ${input.maxDrawdownPct.toFixed(2)}%，风险回撤受控`,
    });
  }

  // 5. Honest survivorship bias disclosure (always FIX/informational unless full PIT historical delisted DB exists)
  checks.push({
    id: 'survivorship_bias',
    label: '幸存者偏差披露',
    status: 'FIX',
    detail:
      '回测已强制次日开盘撮合（无未来函数）并扣减滑点/费用，但标的池基于当前活跃成分构建，不含历史退市标的（存在轻微幸存者偏差，实盘需留安全边际）',
  });

  const rejectCount = checks.filter((c) => c.status === 'REJECT').length;
  const hardFixCount = checks.filter(
    (c) => c.status === 'FIX' && c.id !== 'survivorship_bias'
  ).length;

  let verdict: SkepticVerdict = 'PASS';
  if (rejectCount > 0) {
    verdict = 'REJECT';
  } else if (hardFixCount > 0) {
    verdict = 'FIX';
  }

  let score = 100;
  for (const c of checks) {
    if (c.status === 'REJECT') score -= 28;
    else if (c.status === 'FIX') score -= c.id === 'survivorship_bias' ? 5 : 14;
  }
  score = Math.max(0, Math.min(100, score));

  const summary =
    verdict === 'REJECT'
      ? `质疑体检拦截（REJECT）：存在 ${rejectCount} 项硬缺陷，建议先修复策略/样本后再晋级`
      : verdict === 'FIX'
        ? `质疑体检提示（FIX）：无硬缺陷，但有 ${hardFixCount} 项待优化风险项，晋级需确认相对基准明显改善`
        : '质疑体检通过（PASS）：样本量、样本外稳定性、回撤与成本侵蚀均达标';

  return { verdict, score, summary, checks };
}

export interface PreTradeCheckItem {
  id: 'quote_health' | 'kill_switch' | 'daily_loss_limit' | 'order_notional_cap' | 'loss_at_stop';
  label: string;
  status: 'PASS' | 'WARN' | 'BLOCK';
  detail: string;
}

export interface PreTradeGateInput {
  actor?: 'AI' | 'MANUAL';
  isRiskReducing: boolean;
  price: number;
  dataHealthy?: boolean;
  orderNotionalRmb: number;
  totalEquityRmb: number;
  todayRealizedPnlRmb: number;
  todayUnrealizedPnlRmb?: number;
  stopLossPct?: number;
  stopLossPrice?: number;
  side?: 'LONG' | 'SHORT' | 'BUY' | 'SELL';
  leverage?: number;
  riskControls?: Partial<PortfolioRiskControls>;
}

export interface PreTradeGateResult {
  verdict: 'GO' | 'NO_GO';
  blockedReason: string | null;
  lossAtStopRmb: number;
  lossAtStopEquityPct: number;
  effectiveStopPct: number;
  checks: PreTradeCheckItem[];
}

export function calcEffectiveStopPct(input: {
  price: number;
  stopLossPct?: number;
  stopLossPrice?: number;
  side?: 'LONG' | 'SHORT' | 'BUY' | 'SELL';
}): number {
  if (
    typeof input.stopLossPrice === 'number' &&
    Number.isFinite(input.stopLossPrice) &&
    input.stopLossPrice > 0 &&
    input.price > 0
  ) {
    const isShort = input.side === 'SHORT';
    const rawPct = isShort
      ? ((input.stopLossPrice - input.price) / input.price) * 100
      : ((input.price - input.stopLossPrice) / input.price) * 100;
    if (rawPct > 0.1 && rawPct < 95) {
      return Number(rawPct.toFixed(2));
    }
  }
  if (
    typeof input.stopLossPct === 'number' &&
    Number.isFinite(input.stopLossPct) &&
    input.stopLossPct > 0.1
  ) {
    return Number(input.stopLossPct.toFixed(2));
  }
  return DEFAULT_FALLBACK_STOP_PCT;
}

export function evaluatePreTradeGate(input: PreTradeGateInput): PreTradeGateResult {
  const effectiveStopPct = calcEffectiveStopPct({
    price: input.price,
    stopLossPct: input.stopLossPct,
    stopLossPrice: input.stopLossPrice,
    side: input.side,
  });

  const notional = Math.max(0, Number.isFinite(input.orderNotionalRmb) ? input.orderNotionalRmb : 0);
  const equity = Math.max(1, Number.isFinite(input.totalEquityRmb) ? input.totalEquityRmb : 1);
  const lossAtStopRmb = Number(((notional * effectiveStopPct) / 100).toFixed(2));
  const lossAtStopEquityPct = Number(((lossAtStopRmb / equity) * 100).toFixed(2));

  // Graded gating: risk-reducing orders (close/sell/cover/flatten) NEVER get blocked by opening risk caps
  if (input.isRiskReducing) {
    return {
      verdict: 'GO',
      blockedReason: null,
      lossAtStopRmb: 0,
      lossAtStopEquityPct: 0,
      effectiveStopPct,
      checks: [
        {
          id: 'quote_health',
          label: '减险通道豁免',
          status: 'PASS',
          detail: '平仓/减仓/止损减险指令享有最高优先级，不受开仓熔断与名义上限阻塞',
        },
      ],
    };
  }

  const dailyLossLimitPct =
    typeof input.riskControls?.dailyLossLimitPct === 'number' &&
    input.riskControls.dailyLossLimitPct > 0
      ? input.riskControls.dailyLossLimitPct
      : DEFAULT_DAILY_LOSS_LIMIT_PCT;

  const maxSingleOrderNotionalRmb =
    typeof input.riskControls?.maxSingleOrderNotionalRmb === 'number' &&
    input.riskControls.maxSingleOrderNotionalRmb > 0
      ? input.riskControls.maxSingleOrderNotionalRmb
      : DEFAULT_MAX_ORDER_NOTIONAL_RMB;

  const checks: PreTradeCheckItem[] = [];

  // 1. Quote health
  if (!Number.isFinite(input.price) || input.price <= 0 || input.dataHealthy === false) {
    checks.push({
      id: 'quote_health',
      label: '行情健康度',
      status: 'BLOCK',
      detail: '未获取到有效实时行情或历史 K 线校验未通过，禁止盲目开仓',
    });
  } else {
    checks.push({
      id: 'quote_health',
      label: '行情健康度',
      status: 'PASS',
      detail: `实时报价有效 (${input.price})`,
    });
  }

  // 2. Kill-Switch
  if (input.riskControls?.killSwitchActive) {
    checks.push({
      id: 'kill_switch',
      label: '回撤熔断闸门',
      status: 'BLOCK',
      detail: input.riskControls.killSwitchReason || '组合回撤熔断已激活，禁止开新仓',
    });
  } else {
    checks.push({
      id: 'kill_switch',
      label: '回撤熔断闸门',
      status: 'PASS',
      detail: '组合熔断未触发',
    });
  }

  // 3. Daily Loss Limit (includes both realized PnL and intraday unrealized drawdown)
  const dailyTotalPnlRmb =
    input.todayRealizedPnlRmb +
    (typeof input.todayUnrealizedPnlRmb === 'number' && Number.isFinite(input.todayUnrealizedPnlRmb)
      ? input.todayUnrealizedPnlRmb
      : 0);
  const dailyLossPct = Number(((dailyTotalPnlRmb / equity) * 100).toFixed(2));
  if (dailyLossLimitPct >= 100) {
    checks.push({
      id: 'daily_loss_limit',
      label: '日内亏损熔断',
      status: 'PASS',
      detail: `已设为不限制（当日综合 ${dailyLossPct >= 0 ? '+' : ''}${dailyLossPct}%）`,
    });
  } else if (dailyLossPct <= -dailyLossLimitPct) {
    checks.push({
      id: 'daily_loss_limit',
      label: '日内亏损熔断',
      status: 'BLOCK',
      detail: `当日综合盈亏(已实现+浮亏) ${dailyLossPct}% 已触及 -${dailyLossLimitPct}% 日内亏损上限，停止开新仓`,
    });
  } else if (dailyLossPct <= -dailyLossLimitPct * 0.7) {
    checks.push({
      id: 'daily_loss_limit',
      label: '日内亏损熔断',
      status: 'WARN',
      detail: `当日综合盈亏 ${dailyLossPct}%，接近 -${dailyLossLimitPct}% 日内上限`,
    });
  } else {
    checks.push({
      id: 'daily_loss_limit',
      label: '日内亏损熔断',
      status: 'PASS',
      detail: `当日综合 ${dailyLossPct >= 0 ? '+' : ''}${dailyLossPct}%（上限 -${dailyLossLimitPct}%）`,
    });
  }

  const isManual = input.actor === 'MANUAL';
  const unrestrictedCaps =
    dailyLossLimitPct >= 100 && maxSingleOrderNotionalRmb >= 100_000_000;

  // 4. Single Order Notional Cap (strict BLOCK for AI; advisory WARN for intentional MANUAL orders)
  if (maxSingleOrderNotionalRmb >= 100_000_000) {
    checks.push({
      id: 'order_notional_cap',
      label: '单笔名义上限',
      status: 'PASS',
      detail: `名义 ¥${Math.round(notional).toLocaleString('zh-CN')} / 不限制`,
    });
  } else if (notional > maxSingleOrderNotionalRmb) {
    checks.push({
      id: 'order_notional_cap',
      label: '单笔名义上限',
      status: isManual ? 'WARN' : 'BLOCK',
      detail: isManual
        ? `人工大单提示：名义 ¥${Math.round(notional).toLocaleString('zh-CN')} 超过 AI 默认上限 ¥${Math.round(maxSingleOrderNotionalRmb).toLocaleString('zh-CN')}（已放行人工下单）`
        : `本笔名义金额 ¥${Math.round(notional).toLocaleString('zh-CN')} 超过单笔上限 ¥${Math.round(maxSingleOrderNotionalRmb).toLocaleString('zh-CN')}`,
    });
  } else {
    checks.push({
      id: 'order_notional_cap',
      label: '单笔名义上限',
      status: 'PASS',
      detail: `名义 ¥${Math.round(notional).toLocaleString('zh-CN')} / 上限 ¥${Math.round(maxSingleOrderNotionalRmb).toLocaleString('zh-CN')}`,
    });
  }

  // 5. Loss at Stop Check (strict BLOCK for AI; advisory WARN for intentional MANUAL orders or unrestricted mode)
  if (lossAtStopEquityPct > 12) {
    checks.push({
      id: 'loss_at_stop',
      label: '触止损最大亏损',
      status: isManual || unrestrictedCaps ? 'WARN' : 'BLOCK',
      detail:
        isManual || unrestrictedCaps
          ? `大额提示：按 ${effectiveStopPct}% 止损测算最大亏损 ¥${Math.round(lossAtStopRmb).toLocaleString('zh-CN')}（占权益 ${lossAtStopEquityPct}%）`
          : `按 ${effectiveStopPct}% 止损测算最大亏损 ¥${Math.round(lossAtStopRmb).toLocaleString('zh-CN')}（占权益 ${lossAtStopEquityPct}% > 12% 单笔极限）`,
    });
  } else if (lossAtStopEquityPct > 4) {
    checks.push({
      id: 'loss_at_stop',
      label: '触止损最大亏损',
      status: 'WARN',
      detail: `按 ${effectiveStopPct}% 止损测算最大亏损 ¥${Math.round(lossAtStopRmb).toLocaleString('zh-CN')}（占权益 ${lossAtStopEquityPct}%，偏高）`,
    });
  } else {
    checks.push({
      id: 'loss_at_stop',
      label: '触止损最大亏损',
      status: 'PASS',
      detail: `按 ${effectiveStopPct}% 止损测算最大亏损 ¥${Math.round(lossAtStopRmb).toLocaleString('zh-CN')}（占权益 ${lossAtStopEquityPct}%）`,
    });
  }

  const blocking = checks.find((c) => c.status === 'BLOCK');
  return {
    verdict: blocking ? 'NO_GO' : 'GO',
    blockedReason: blocking ? `[Pre-Trade NO-GO] ${blocking.label}: ${blocking.detail}` : null,
    lossAtStopRmb,
    lossAtStopEquityPct,
    effectiveStopPct,
    checks,
  };
}

export function calcTradeRMultiple(params: {
  realizedPnlRmb: number | null | undefined;
  notionalRmb: number;
  stopLossPct?: number | null;
  initialRiskRmb?: number | null;
}): { initialRiskRmb: number; rMultiple: number | null; estimated: boolean } {
  const pnl = params.realizedPnlRmb;
  if (typeof pnl !== 'number' || !Number.isFinite(pnl)) {
    return { initialRiskRmb: 0, rMultiple: null, estimated: false };
  }

  if (
    typeof params.initialRiskRmb === 'number' &&
    Number.isFinite(params.initialRiskRmb) &&
    params.initialRiskRmb > 1
  ) {
    return {
      initialRiskRmb: Number(params.initialRiskRmb.toFixed(2)),
      rMultiple: Number((pnl / params.initialRiskRmb).toFixed(2)),
      estimated: false,
    };
  }

  const hasExplicitStop =
    typeof params.stopLossPct === 'number' &&
    Number.isFinite(params.stopLossPct) &&
    params.stopLossPct > 0.1;
  const stopPct = hasExplicitStop ? (params.stopLossPct as number) : DEFAULT_FALLBACK_STOP_PCT;
  const riskRmb = Math.max(10, (Math.abs(params.notionalRmb) * stopPct) / 100);
  return {
    initialRiskRmb: Number(riskRmb.toFixed(2)),
    rMultiple: Number((pnl / riskRmb).toFixed(2)),
    estimated: !hasExplicitStop,
  };
}

export interface RMultipleSummary {
  count: number;
  expectancyR: number | null;
  winRatePct: number | null;
  avgWinR: number | null;
  avgLossR: number | null;
  bestR: number | null;
  worstR: number | null;
}

export function summarizeRMultiples(rValues: number[]): RMultipleSummary {
  const valid = rValues.filter((v) => Number.isFinite(v));
  if (valid.length === 0) {
    return {
      count: 0,
      expectancyR: null,
      winRatePct: null,
      avgWinR: null,
      avgLossR: null,
      bestR: null,
      worstR: null,
    };
  }
  const wins = valid.filter((v) => v > 0);
  const losses = valid.filter((v) => v < 0);
  const expectancyR = Number((valid.reduce((s, v) => s + v, 0) / valid.length).toFixed(2));
  const winRatePct = Number(((wins.length / valid.length) * 100).toFixed(1));
  const avgWinR =
    wins.length > 0 ? Number((wins.reduce((s, v) => s + v, 0) / wins.length).toFixed(2)) : null;
  const avgLossR =
    losses.length > 0
      ? Number((losses.reduce((s, v) => s + v, 0) / losses.length).toFixed(2))
      : null;
  return {
    count: valid.length,
    expectancyR,
    winRatePct,
    avgWinR,
    avgLossR,
    bestR: Number(Math.max(...valid).toFixed(2)),
    worstR: Number(Math.min(...valid).toFixed(2)),
  };
}

export interface RiskExposurePosition {
  market: string;
  symbol: string;
  name: string;
  side: 'LONG' | 'SHORT';
  notionalRmb: number;
  marginRmb: number;
  leverage: number;
  currency?: string;
  lastPrice?: number;
  liquidationPrice?: number | null;
  maintenanceMarginRate?: number;
}

export interface FxExposureBreakdown {
  currency: string;
  grossNotionalRmb: number;
  netNotionalRmb: number;
  weightPct: number;
}

export interface CrossMarketRiskSummary extends PortfolioRiskReport {
  fxExposures: FxExposureBreakdown[];
  combinedDrawdownPct: number;
  calendarDatesAligned: number;
}

export interface StressScenario {
  id: string;
  label: string;
  shockPct: number;
  estimatedPnlRmb: number;
  equityImpactPct: number;
}

export interface PortfolioRiskReport {
  totalEquityRmb: number;
  grossExposureRmb: number;
  netExposureRmb: number;
  grossLeverage: number;
  netExposurePct: number;
  topPositionSymbol: string | null;
  topPositionWeightPct: number;
  sampleReturnDays: number;
  var95Pct: number | null;
  var95Rmb: number | null;
  var99Pct: number | null;
  var99Rmb: number | null;
  cvar95Pct: number | null;
  cvar95Rmb: number | null;
  stressScenarios: StressScenario[];
}

export function computePortfolioRiskReport(params: {
  totalEquityRmb: number;
  dailyEquitySeries: number[];
  positions: RiskExposurePosition[];
}): PortfolioRiskReport {
  const equity = Math.max(1, params.totalEquityRmb);
  let grossExposureRmb = 0;
  let netExposureRmb = 0;
  let topPositionSymbol: string | null = null;
  let topPositionNotional = 0;

  for (const pos of params.positions) {
    const absNotional = Math.abs(pos.notionalRmb);
    grossExposureRmb += absNotional;
    netExposureRmb += pos.side === 'SHORT' ? -absNotional : absNotional;
    if (absNotional > topPositionNotional) {
      topPositionNotional = absNotional;
      topPositionSymbol = `${pos.market}:${pos.symbol}`;
    }
  }

  const grossLeverage = Number((grossExposureRmb / equity).toFixed(2));
  const netExposurePct = Number(((netExposureRmb / equity) * 100).toFixed(1));
  const topPositionWeightPct = Number(((topPositionNotional / equity) * 100).toFixed(1));

  // Historical returns for VaR / CVaR
  const returns: number[] = [];
  for (let i = 1; i < params.dailyEquitySeries.length; i++) {
    const prev = params.dailyEquitySeries[i - 1];
    const curr = params.dailyEquitySeries[i];
    if (prev > 0 && curr > 0) {
      returns.push((curr - prev) / prev);
    }
  }

  let var95Pct: number | null = null;
  let var95Rmb: number | null = null;
  let var99Pct: number | null = null;
  let var99Rmb: number | null = null;
  let cvar95Pct: number | null = null;
  let cvar95Rmb: number | null = null;

  if (returns.length >= 5) {
    const sorted = [...returns].sort((a, b) => a - b);
    const idx95 = Math.max(0, Math.floor(sorted.length * 0.05));
    const idx99 = Math.max(0, Math.floor(sorted.length * 0.01));
    const r95 = Math.min(0, sorted[idx95]);
    const r99 = Math.min(0, sorted[idx99]);
    const tail95 = sorted.slice(0, Math.max(1, idx95 + 1));
    const avgTail95 = Math.min(0, tail95.reduce((s, r) => s + r, 0) / tail95.length);

    var95Pct = Number((Math.abs(r95) * 100).toFixed(2));
    var95Rmb = Number((Math.abs(r95) * equity).toFixed(0));
    var99Pct = Number((Math.abs(r99) * 100).toFixed(2));
    var99Rmb = Number((Math.abs(r99) * equity).toFixed(0));
    cvar95Pct = Number((Math.abs(avgTail95) * 100).toFixed(2));
    cvar95Rmb = Number((Math.abs(avgTail95) * equity).toFixed(0));
  }

  const buildShock = (id: string, label: string, shockPct: number, basis: 'net' | 'adverse') => {
    // 'net': directional market shock; 'adverse': every position moves against its own direction
    const pnl =
      basis === 'net'
        ? netExposureRmb * (shockPct / 100)
        : -grossExposureRmb * (Math.abs(shockPct) / 100);
    return {
      id,
      label,
      shockPct,
      estimatedPnlRmb: Math.round(pnl),
      equityImpactPct: Number(((pnl / equity) * 100).toFixed(2)),
    };
  };

  const stressScenarios: StressScenario[] = [
    buildShock('market_drop_5', '全市场普跌 -5%', -5, 'net'),
    buildShock('market_drop_10', '极端黑天鹅 -10%', -10, 'net'),
    buildShock('market_rally_5', '全市场急拉 +5%', 5, 'net'),
    buildShock('all_adverse_6', '多空双向全逆向 -6%', -6, 'adverse'),
  ];

  return {
    totalEquityRmb: Math.round(equity),
    grossExposureRmb: Math.round(grossExposureRmb),
    netExposureRmb: Math.round(netExposureRmb),
    grossLeverage,
    netExposurePct,
    topPositionSymbol,
    topPositionWeightPct,
    sampleReturnDays: returns.length,
    var95Pct,
    var95Rmb,
    var99Pct,
    var99Rmb,
    cvar95Pct,
    cvar95Rmb,
    stressScenarios,
  };
}

/**
 * Forward-fills heterogeneous market equity calendars (e.g. 5-day equities + 7-day 24/7 crypto)
 * onto a unified chronological series before computing VaR, CVaR, drawdown, and currency FX book.
 */
export function computeCrossMarketRiskSummary(params: {
  curvesByMarket: {
    market: string;
    initialCapitalRmb: number;
    points: { date: string; totalAssets: number }[];
  }[];
  positions: RiskExposurePosition[];
  liveTotalEquityRmb?: number;
}): CrossMarketRiskSummary {
  const dateSet = new Set<string>();
  const lookupList = params.curvesByMarket.map((c) => {
    const map = new Map<string, number>();
    for (const pt of c.points) {
      if (pt.date && Number.isFinite(pt.totalAssets) && pt.totalAssets > 0) {
        map.set(pt.date, pt.totalAssets);
        dateSet.add(pt.date);
      }
    }
    const sortedDates = Array.from(map.keys()).sort();
    return { init: c.initialCapitalRmb || 1_000_000, map, sortedDates };
  });

  const allDates = Array.from(dateSet).sort();
  const alignedSeries = allDates.map((d) => {
    let sum = 0;
    for (const c of lookupList) {
      const exact = c.map.get(d);
      if (exact !== undefined) {
        sum += exact;
        continue;
      }
      let prevVal: number | null = null;
      for (let i = c.sortedDates.length - 1; i >= 0; i--) {
        if (c.sortedDates[i] <= d) {
          prevVal = c.map.get(c.sortedDates[i]) ?? null;
          break;
        }
      }
      const firstVal = c.sortedDates.length > 0 ? (c.map.get(c.sortedDates[0]) ?? c.init) : c.init;
      sum += prevVal ?? firstVal;
    }
    return sum;
  });

  const liveTotal =
    typeof params.liveTotalEquityRmb === 'number' && params.liveTotalEquityRmb > 0
      ? params.liveTotalEquityRmb
      : alignedSeries[alignedSeries.length - 1] ?? 1_000_000;

  let peak = liveTotal;
  for (const v of alignedSeries) {
    if (v > peak) peak = v;
  }
  const combinedDrawdownPct = peak > 0 ? Number((((peak - liveTotal) / peak) * 100).toFixed(2)) : 0;

  const baseReport = computePortfolioRiskReport({
    totalEquityRmb: liveTotal,
    dailyEquitySeries: alignedSeries,
    positions: params.positions,
  });

  const fxMap = new Map<string, { gross: number; net: number }>();
  for (const pos of params.positions) {
    const cur = pos.currency || (pos.market === 'A' ? 'CNY' : 'USD');
    const prev = fxMap.get(cur) ?? { gross: 0, net: 0 };
    const absNotional = Math.abs(pos.notionalRmb);
    prev.gross += absNotional;
    prev.net += pos.side === 'SHORT' ? -absNotional : absNotional;
    fxMap.set(cur, prev);
  }
  const fxExposures: FxExposureBreakdown[] = Array.from(fxMap.entries())
    .map(([currency, v]) => ({
      currency,
      grossNotionalRmb: Math.round(v.gross),
      netNotionalRmb: Math.round(v.net),
      weightPct: Number(((v.gross / Math.max(1, liveTotal)) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.grossNotionalRmb - a.grossNotionalRmb);

  return {
    ...baseReport,
    fxExposures,
    combinedDrawdownPct,
    calendarDatesAligned: alignedSeries.length,
  };
}

export interface BlackSwanShockConfig {
  label: string;
  equityShockPct: number; // A, US, HK, JP, KR, TW
  cryptoShockPct: number; // CRYPTO
  futShockPct: number; // FUT
  fxForeignShockPct: number; // Non-CNY currency move vs CNY (e.g. +2.5 = USD strengthens +2.5%)
}

export interface BlackSwanPositionImpact {
  market: string;
  symbol: string;
  name: string;
  side: 'LONG' | 'SHORT';
  leverage: number;
  notionalRmb: number;
  marginRmb: number;
  assetShockPct: number;
  shockedPrice: number | null;
  liquidationPrice: number | null;
  distanceToLiqPct: number | null;
  status: 'LIQUIDATED' | 'MARGIN_CALL' | 'SAFE';
  estimatedPnlRmb: number;
  clawbackRiskRmb: number;
}

export interface BlackSwanMarketImpact {
  market: string;
  equityBeforeRmb: number;
  estimatedPnlRmb: number;
  equityAfterRmb: number;
  drawdownPct: number;
  liquidatedCount: number;
  marginCallCount: number;
}

export interface BlackSwanStressResult {
  config: BlackSwanShockConfig;
  totalEquityBeforeRmb: number;
  totalEstimatedPnlRmb: number;
  totalEquityAfterRmb: number;
  portfolioDrawdownPct: number;
  liquidatedCount: number;
  marginCallCount: number;
  totalClawbackRiskRmb: number;
  marketBreakdown: BlackSwanMarketImpact[];
  atRiskPositions: BlackSwanPositionImpact[];
}

export function runBlackSwanStressTest(params: {
  marketEquitiesRmb: { market: string; equityRmb: number }[];
  positions: RiskExposurePosition[];
  shock: BlackSwanShockConfig;
}): BlackSwanStressResult {
  const marketEqMap = new Map<string, number>();
  let totalEquityBeforeRmb = 0;
  for (const row of params.marketEquitiesRmb) {
    const eq = Math.max(0, row.equityRmb);
    marketEqMap.set(row.market, (marketEqMap.get(row.market) ?? 0) + eq);
    totalEquityBeforeRmb += eq;
  }

  const pickAssetShockPct = (market: string): number => {
    if (market === 'CRYPTO') return params.shock.cryptoShockPct;
    if (market === 'FUT') return params.shock.futShockPct;
    return params.shock.equityShockPct;
  };

  const marketPnlMap = new Map<string, number>();
  const marketLiqCount = new Map<string, number>();
  const marketWarnCount = new Map<string, number>();
  const impacts: BlackSwanPositionImpact[] = [];
  let totalEstimatedPnlRmb = 0;
  let totalClawbackRiskRmb = 0;

  for (const pos of params.positions) {
    const absNotional = Math.max(0, Math.abs(pos.notionalRmb));
    if (absNotional <= 0) continue;
    const assetShockPct = pickAssetShockPct(pos.market);
    const dir = pos.side === 'SHORT' ? -1 : 1;
    const priceReturn = assetShockPct / 100;
    const isForeign = (pos.currency || (pos.market === 'A' ? 'CNY' : 'USD')) !== 'CNY';
    const fxMult = isForeign ? 1 + params.shock.fxForeignShockPct / 100 : 1;

    // Direction-aware asset PnL plus currency translation shift on foreign margin/PnL
    const rawAssetPnlRmb = absNotional * dir * priceReturn * fxMult;
    const marginBase = Math.max(1, pos.marginRmb > 0 ? pos.marginRmb : absNotional / Math.max(1, pos.leverage || 1));
    const fxTranslationOnMargin = isForeign ? marginBase * (params.shock.fxForeignShockPct / 100) : 0;
    const uncappedPnlRmb = rawAssetPnlRmb + fxTranslationOnMargin;

    const lastPx = typeof pos.lastPrice === 'number' && pos.lastPrice > 0 ? pos.lastPrice : null;
    const liqPx =
      typeof pos.liquidationPrice === 'number' && pos.liquidationPrice > 0 ? pos.liquidationPrice : null;
    const shockedPrice = lastPx !== null ? Math.max(0, lastPx * (1 + priceReturn)) : null;

    let status: 'LIQUIDATED' | 'MARGIN_CALL' | 'SAFE' = 'SAFE';
    let distanceToLiqPct: number | null = null;
    if (shockedPrice !== null && liqPx !== null) {
      if (pos.side === 'LONG') {
        distanceToLiqPct = Number((((shockedPrice - liqPx) / Math.max(1e-9, shockedPrice)) * 100).toFixed(2));
        if (shockedPrice <= liqPx) status = 'LIQUIDATED';
        else if (distanceToLiqPct <= 5) status = 'MARGIN_CALL';
      } else {
        distanceToLiqPct = Number((((liqPx - shockedPrice) / Math.max(1e-9, shockedPrice)) * 100).toFixed(2));
        if (shockedPrice >= liqPx) status = 'LIQUIDATED';
        else if (distanceToLiqPct <= 5) status = 'MARGIN_CALL';
      }
    } else if (pos.leverage > 1 && uncappedPnlRmb <= -marginBase * (1 - (pos.maintenanceMarginRate ?? 0.08))) {
      status = 'LIQUIDATED';
    } else if (pos.leverage > 1 && uncappedPnlRmb <= -marginBase * 0.72) {
      status = 'MARGIN_CALL';
    }

    const effectivePnl =
      pos.leverage > 1 && uncappedPnlRmb < -marginBase ? -marginBase : uncappedPnlRmb;
    const clawback = pos.leverage > 1 && uncappedPnlRmb < -marginBase ? Math.abs(uncappedPnlRmb + marginBase) : 0;

    totalEstimatedPnlRmb += effectivePnl;
    totalClawbackRiskRmb += clawback;
    marketPnlMap.set(pos.market, (marketPnlMap.get(pos.market) ?? 0) + effectivePnl);
    if (status === 'LIQUIDATED') marketLiqCount.set(pos.market, (marketLiqCount.get(pos.market) ?? 0) + 1);
    else if (status === 'MARGIN_CALL') marketWarnCount.set(pos.market, (marketWarnCount.get(pos.market) ?? 0) + 1);

    impacts.push({
      market: pos.market,
      symbol: pos.symbol,
      name: pos.name,
      side: pos.side,
      leverage: pos.leverage,
      notionalRmb: Math.round(absNotional),
      marginRmb: Math.round(marginBase),
      assetShockPct,
      shockedPrice: shockedPrice !== null ? Number(shockedPrice.toFixed(4)) : null,
      liquidationPrice: liqPx,
      distanceToLiqPct,
      status,
      estimatedPnlRmb: Math.round(effectivePnl),
      clawbackRiskRmb: Math.round(clawback),
    });
  }

  const allMarkets = Array.from(new Set([...marketEqMap.keys(), ...marketPnlMap.keys()]));
  const marketBreakdown: BlackSwanMarketImpact[] = allMarkets
    .map((m) => {
      const before = marketEqMap.get(m) ?? 0;
      const pnl = marketPnlMap.get(m) ?? 0;
      const after = Math.max(0, before + pnl);
      return {
        market: m,
        equityBeforeRmb: Math.round(before),
        estimatedPnlRmb: Math.round(pnl),
        equityAfterRmb: Math.round(after),
        drawdownPct: before > 0 && pnl < 0 ? Number(((-pnl / before) * 100).toFixed(2)) : 0,
        liquidatedCount: marketLiqCount.get(m) ?? 0,
        marginCallCount: marketWarnCount.get(m) ?? 0,
      };
    })
    .sort((a, b) => a.estimatedPnlRmb - b.estimatedPnlRmb);

  const totalEquityAfterRmb = Math.max(0, Math.round(totalEquityBeforeRmb + totalEstimatedPnlRmb));
  const portfolioDrawdownPct =
    totalEquityBeforeRmb > 0 && totalEstimatedPnlRmb < 0
      ? Number(((-totalEstimatedPnlRmb / totalEquityBeforeRmb) * 100).toFixed(2))
      : 0;

  const statusOrder = { LIQUIDATED: 0, MARGIN_CALL: 1, SAFE: 2 } as const;
  impacts.sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) return statusOrder[a.status] - statusOrder[b.status];
    return a.estimatedPnlRmb - b.estimatedPnlRmb;
  });

  return {
    config: params.shock,
    totalEquityBeforeRmb: Math.round(totalEquityBeforeRmb),
    totalEstimatedPnlRmb: Math.round(totalEstimatedPnlRmb),
    totalEquityAfterRmb,
    portfolioDrawdownPct,
    liquidatedCount: impacts.filter((x) => x.status === 'LIQUIDATED').length,
    marginCallCount: impacts.filter((x) => x.status === 'MARGIN_CALL').length,
    totalClawbackRiskRmb: Math.round(totalClawbackRiskRmb),
    marketBreakdown,
    atRiskPositions: impacts,
  };
}
