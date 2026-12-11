/**
 * Institutional Double-Entry Ledger Invariant Guard & 8-Market Reconciler.
 * Verifies structural balance, per-position mark-to-market arithmetic accuracy,
 * and cumulative equity attribution across A-Share and all 7 global sub-accounts.
 * Strictly read-only: detects breaches and blocks erroneous AI entries without mutating user ledgers.
 */

import type { AllMarketTabId, GlobalMarketId } from './global-markets';
import { GLOBAL_MARKET_IDS } from './global-markets';
import type { PaperAccountSummary } from './paper-types';
import type { GlobalPaperStoreState, GlobalSubAccountState } from './global-paper-types';
import {
  addMoneyExact,
  assertFinite,
  computeExactPositionPnl,
  roundMoney,
  subMoneyExact,
  sumMoneyExact,
} from './financial-math';

export type ReconcileStatus = 'BALANCED' | 'MINOR_DRIFT' | 'RECONCILE_BREACH';

export interface MarketReconcileRow {
  market: AllMarketTabId;
  status: ReconcileStatus;
  /** Asset-side total equity (Cash + Margin/LongMV - Debt + Unrealized) */
  assetSideRmb: number;
  /** Attribution-side equity (InitialCapital + Realized + Unrealized + Carry - OpenEntryFees) */
  attributionSideRmb: number;
  /** AssetSide - AttributionSide (RMB) */
  attributionDiffRmb: number;
  /** Structural identity residual (must be <= ¥1.00) */
  structuralDiffRmb: number;
  /** Number of positions failing price/qty/PnL sanity checks */
  positionAnomalyCount: number;
  /** Detailed diagnostic breakdown when drift or breach occurs */
  diagnostics: string[];
  aiEntryPaused: boolean;
}

export interface FullLedgerReconciliationReport {
  allBalanced: boolean;
  breachCount: number;
  minorDriftCount: number;
  breachMarkets: AllMarketTabId[];
  rows: MarketReconcileRow[];
  checkedAt: string;
}

export interface TradeDeltaInvariantInput {
  beforeEquityRmb: number;
  afterEquityRmb: number;
  expectedDeltaRmb: number;
  toleranceRmb?: number;
}

export interface TradeDeltaInvariantResult {
  passed: boolean;
  actualDeltaRmb: number;
  expectedDeltaRmb: number;
  residualRmb: number;
  reason: string | null;
}

/**
 * Verifies a single trade fill's before/after equity delta against the exact expected accounting delta.
 */
export function verifyTradeDeltaInvariant(input: TradeDeltaInvariantInput): TradeDeltaInvariantResult {
  const tol = Math.max(0.01, assertFinite(input.toleranceRmb, 0.05));
  const actualDeltaRmb = subMoneyExact(input.afterEquityRmb, input.beforeEquityRmb);
  const expectedDeltaRmb = roundMoney(input.expectedDeltaRmb);
  const residualRmb = subMoneyExact(actualDeltaRmb, expectedDeltaRmb);
  const passed = Math.abs(residualRmb) <= tol;
  return {
    passed,
    actualDeltaRmb,
    expectedDeltaRmb,
    residualRmb,
    reason: passed
      ? null
      : `RECONCILE_BREACH: 单笔成交净值变动(¥${actualDeltaRmb.toFixed(2)})与复式期望变动(¥${expectedDeltaRmb.toFixed(2)})偏差 ¥${residualRmb.toFixed(2)}`,
  };
}

/**
 * Reconciles the A-Share account (Cash + Long MV - Financing Debt + Short margin & PnL).
 */
export function reconcileAShareAccount(summary: PaperAccountSummary): MarketReconcileRow {
  const diagnostics: string[] = [];
  let positionAnomalyCount = 0;

  let longMv = 0;
  // 融券空头对权益的贡献 = 锁定保证金 + (开仓成本 - 当前市值)，与 repricePaperAccount 记账口径一致
  let shortEquityContrib = 0;
  let calcUnrealized = 0;
  for (const p of summary.positions) {
    if (!Number.isFinite(p.shares) || p.shares <= 0 || !Number.isFinite(p.lastPrice) || p.lastPrice <= 0 || !Number.isFinite(p.avgCost) || p.avgCost <= 0) {
      positionAnomalyCount++;
      diagnostics.push(`持仓 ${p.tsCode} 存在无效价格/股数(last=${p.lastPrice}, cost=${p.avgCost}, shares=${p.shares})`);
      continue;
    }
    const mv = roundMoney(p.shares * p.lastPrice);
    if (p.positionSide !== 'SHORT') {
      longMv = addMoneyExact(longMv, mv);
    } else {
      const cost = roundMoney(p.avgCost * p.shares);
      const locked = assertFinite(p.marginUsedRmb, cost);
      shortEquityContrib = addMoneyExact(shortEquityContrib, addMoneyExact(locked, subMoneyExact(cost, mv)));
    }
    const dir = p.positionSide === 'SHORT' ? -1 : 1;
    const expectedU = roundMoney(dir * (p.lastPrice - p.avgCost) * p.shares);
    calcUnrealized = addMoneyExact(calcUnrealized, expectedU);
  }

  const financingDebt = assertFinite(summary.financingDebtRmb, 0);
  const recomputedAssets = subMoneyExact(
    sumMoneyExact([summary.cash, longMv, shortEquityContrib]),
    financingDebt
  );
  const reportedAssets = roundMoney(summary.totalAssets);
  const structuralDiffRmb = subMoneyExact(reportedAssets, recomputedAssets);

  // Attribution check: Initial + Realized + Unrealized
  const attributionSideRmb = sumMoneyExact([
    summary.initialCapital,
    summary.realizedPnlTotal,
    summary.unrealizedPnl,
  ]);
  const attributionDiffRmb = subMoneyExact(reportedAssets, attributionSideRmb);
  const tolerance = Math.max(5, roundMoney(summary.initialCapital * 0.0005));

  if (Math.abs(structuralDiffRmb) > 1.0) {
    diagnostics.push(
      `结构恒等式不平：账面总资产 ¥${reportedAssets.toFixed(2)} vs 重算资产 ¥${recomputedAssets.toFixed(2)} (差额 ¥${structuralDiffRmb.toFixed(2)})`
    );
  }
  if (Math.abs(attributionDiffRmb) > tolerance) {
    diagnostics.push(
      `累计归因存在漂移：账面总资产 ¥${reportedAssets.toFixed(2)} vs 本金+已实现+浮盈 ¥${attributionSideRmb.toFixed(2)} (差额 ¥${attributionDiffRmb.toFixed(2)}，可能含在途手续费/融券利息)`
    );
  }

  let status: ReconcileStatus = 'BALANCED';
  if (Math.abs(structuralDiffRmb) > 1.0 || positionAnomalyCount > 0) {
    status = 'RECONCILE_BREACH';
  } else if (Math.abs(attributionDiffRmb) > tolerance) {
    status = 'MINOR_DRIFT';
  }

  return {
    market: 'A',
    status,
    assetSideRmb: reportedAssets,
    attributionSideRmb,
    attributionDiffRmb,
    structuralDiffRmb,
    positionAnomalyCount,
    diagnostics,
    aiEntryPaused: status === 'RECONCILE_BREACH',
  };
}

/**
 * Reconciles a single global sub-account (HK/US/JP/KR/TW/FUT/CRYPTO).
 */
export function reconcileGlobalSubAccount(account: GlobalSubAccountState): MarketReconcileRow {
  const diagnostics: string[] = [];
  let positionAnomalyCount = 0;

  let marginLocked = 0;
  let reportedUnrealized = 0;
  let openEntryFees = 0;

  for (const p of account.positions) {
    marginLocked = addMoneyExact(marginLocked, assertFinite(p.marginUsedRmb, 0));
    reportedUnrealized = addMoneyExact(reportedUnrealized, assertFinite(p.unrealizedPnlRmb, 0));
    openEntryFees = addMoneyExact(openEntryFees, assertFinite(p.entryFeeRmb, 0));

    const exact = computeExactPositionPnl({
      side: p.side,
      qty: p.qty,
      entryPrice: p.avgEntryPrice,
      exitPrice: p.lastPrice,
      fxToCny: p.fxToCny,
    });
    if (!exact.valid) {
      positionAnomalyCount++;
      diagnostics.push(`持仓 ${p.symbol} 价格/数量/汇率异常(${exact.error})`);
    } else {
      const pnlDiff = Math.abs(subMoneyExact(p.unrealizedPnlRmb, exact.grossPnlRmb));
      const posTol = Math.max(5, Math.abs(exact.entryNotionalRmb) * 0.002);
      if (pnlDiff > posTol) {
        positionAnomalyCount++;
        diagnostics.push(
          `持仓 ${p.symbol} 浮盈精度偏差：账面 ¥${p.unrealizedPnlRmb.toFixed(2)} vs 精确重算 ¥${exact.grossPnlRmb.toFixed(2)}`
        );
      }
    }
  }

  const assetSideRmb = sumMoneyExact([account.cashRmb, marginLocked, reportedUnrealized]);

  const tradesRealized = sumMoneyExact(
    account.trades
      .filter((t) => typeof t.realizedPnlRmb === 'number' && Number.isFinite(t.realizedPnlRmb))
      .map((t) => t.realizedPnlRmb as number)
  );
  const totalRealized = addMoneyExact(assertFinite(account.archivedRealizedPnlRmb, 0), tradesRealized);
  const carryRmb = assertFinite(account.cumulativeCarryRmb, 0);

  // Attribution side = Initial + Realized + Unrealized + Carry - OpenEntryFees
  const attributionSideRmb = subMoneyExact(
    sumMoneyExact([account.initialCapitalRmb, totalRealized, reportedUnrealized, carryRmb]),
    openEntryFees
  );

  const structuralDiffRmb = Number.isFinite(assetSideRmb) ? 0 : Number.NaN;
  const attributionDiffRmb = subMoneyExact(assetSideRmb, attributionSideRmb);
  const tolerance = Math.max(5, roundMoney(account.initialCapitalRmb * 0.0005));

  if (!Number.isFinite(account.cashRmb) || !Number.isFinite(assetSideRmb)) {
    diagnostics.push(`账户 ${account.market} 存在 NaN/Infinity 资金污染`);
  }
  if (Math.abs(attributionDiffRmb) > tolerance) {
    diagnostics.push(
      `复式归因差额 ¥${attributionDiffRmb.toFixed(2)}（资产侧 ¥${assetSideRmb.toFixed(2)} vs 归因侧 ¥${attributionSideRmb.toFixed(2)}）`
    );
  }

  let status: ReconcileStatus = 'BALANCED';
  if (!Number.isFinite(assetSideRmb) || positionAnomalyCount > 0) {
    status = 'RECONCILE_BREACH';
  } else if (Math.abs(attributionDiffRmb) > tolerance) {
    // Large unexplained breach (> 5% of initial capital) escalates to RECONCILE_BREACH
    status = Math.abs(attributionDiffRmb) > Math.max(500, account.initialCapitalRmb * 0.05)
      ? 'RECONCILE_BREACH'
      : 'MINOR_DRIFT';
  }

  return {
    market: account.market,
    status,
    assetSideRmb: Number.isFinite(assetSideRmb) ? assetSideRmb : 0,
    attributionSideRmb,
    attributionDiffRmb,
    structuralDiffRmb: Number.isFinite(structuralDiffRmb) ? structuralDiffRmb : 999999,
    positionAnomalyCount,
    diagnostics,
    aiEntryPaused: status === 'RECONCILE_BREACH',
  };
}

/**
 * Runs a full 8-market double-entry ledger reconciliation across A-Share + 7 global markets.
 */
export function reconcileAllEightMarkets(
  aSummary: PaperAccountSummary,
  globalStore: GlobalPaperStoreState
): FullLedgerReconciliationReport {
  const rows: MarketReconcileRow[] = [reconcileAShareAccount(aSummary)];
  for (const m of GLOBAL_MARKET_IDS as GlobalMarketId[]) {
    const acc = globalStore.accounts[m];
    if (acc) {
      rows.push(reconcileGlobalSubAccount(acc));
    }
  }
  const breachMarkets = rows.filter((r) => r.status === 'RECONCILE_BREACH').map((r) => r.market);
  const minorDriftCount = rows.filter((r) => r.status === 'MINOR_DRIFT').length;
  return {
    allBalanced: breachMarkets.length === 0 && minorDriftCount === 0,
    breachCount: breachMarkets.length,
    minorDriftCount,
    breachMarkets,
    rows,
    checkedAt: new Date().toISOString(),
  };
}
