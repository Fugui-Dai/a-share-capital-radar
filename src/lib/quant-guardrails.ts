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

  // 3. Daily Loss Limit
  const dailyLossPct = Number(((input.todayRealizedPnlRmb / equity) * 100).toFixed(2));
  if (dailyLossPct <= -dailyLossLimitPct) {
    checks.push({
      id: 'daily_loss_limit',
      label: '日内亏损熔断',
      status: 'BLOCK',
      detail: `当日已实现盈亏 ${dailyLossPct}% 已触及 -${dailyLossLimitPct}% 日内亏损上限，停止开新仓`,
    });
  } else if (dailyLossPct <= -dailyLossLimitPct * 0.7) {
    checks.push({
      id: 'daily_loss_limit',
      label: '日内亏损熔断',
      status: 'WARN',
      detail: `当日已实现盈亏 ${dailyLossPct}%，接近 -${dailyLossLimitPct}% 日内上限`,
    });
  } else {
    checks.push({
      id: 'daily_loss_limit',
      label: '日内亏损熔断',
      status: 'PASS',
      detail: `当日已实现 ${dailyLossPct >= 0 ? '+' : ''}${dailyLossPct}%（上限 -${dailyLossLimitPct}%）`,
    });
  }

  const isManual = input.actor === 'MANUAL';

  // 4. Single Order Notional Cap (strict BLOCK for AI; advisory WARN for intentional MANUAL orders)
  if (notional > maxSingleOrderNotionalRmb) {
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

  // 5. Loss at Stop Check (strict BLOCK for AI; advisory WARN for intentional MANUAL orders)
  if (lossAtStopEquityPct > 12) {
    checks.push({
      id: 'loss_at_stop',
      label: '触止损最大亏损',
      status: isManual ? 'WARN' : 'BLOCK',
      detail: isManual
        ? `人工重仓提示：按 ${effectiveStopPct}% 止损测算最大亏损 ¥${Math.round(lossAtStopRmb).toLocaleString('zh-CN')}（占权益 ${lossAtStopEquityPct}%，已放行人工下单）`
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
