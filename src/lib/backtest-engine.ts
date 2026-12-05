import { NATIONAL_TEAM_ETFS } from './constants';
import { fetchAShareQuantPool, fetchEtfDailyBars } from './eastmoney-etf';
import {
  buildAssetFactor,
  fetchGlobalMarketHistoricalBars,
  type DatedDailyBar,
} from './global-market-feeds';
import {
  GLOBAL_MARKET_META,
  type AllMarketTabId,
  type GlobalInstrumentSpec,
} from './global-markets';
import type { GlobalMarketAssetFactor } from './global-paper-types';
import {
  checkSectorExposureCap,
  isASharePriceLimitBlocked,
} from './quant-alpha-engine';
import {
  evaluateBacktestSkeptic,
  type BacktestSkepticAudit,
} from './quant-guardrails';
import { getAllEvolutionProfiles } from './strategy-evolution';
import { getStrategyPlaybook, type FactorMultiplierSet } from './strategy-playbook';

export type BacktestHorizonDays = 90 | 180 | 250;

export interface BacktestEquityPoint {
  date: string;
  strategyEquity: number;
  benchmarkEquity: number;
  marginUtilPct: number;
  openPositions: number;
}

export interface BacktestTradeRecord {
  id: string;
  date: string;
  symbol: string;
  name: string;
  side: 'LONG' | 'SHORT' | 'BUY' | 'SELL';
  action: 'OPEN' | 'CLOSE' | 'STOP' | 'TRAIL' | 'FLIP' | 'TRIM';
  price: number;
  leverage: number;
  marginRmb: number;
  pnlRmb: number | null;
  reason: string;
}

export interface BacktestResult {
  market: AllMarketTabId;
  marketLabel: string;
  benchmarkLabel: string;
  horizonDays: BacktestHorizonDays;
  startDate: string;
  endDate: string;
  evalDays: number;
  warmupDays: number;
  sampleSymbolCount: number;
  initialCapitalRmb: number;
  finalEquityRmb: number;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  annualizedReturnPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPct: number;
  calmarRatio: number;
  winRatePct: number | null;
  profitFactor: number | null;
  payoffRatio: number | null;
  emptyCashDaysPct: number;
  avgMarginUtilPct: number;
  totalTrades: number;
  closedTrades: number;
  totalFeesRmb: number;
  totalCarryRmb: number;
  curve: BacktestEquityPoint[];
  trades: BacktestTradeRecord[];
  walkForward?: {
    splitDate: string;
    inSampleReturnPct: number;
    outOfSampleReturnPct: number;
    inSampleSharpe: number;
    outOfSampleSharpe: number;
    oosPass: boolean;
  };
  executionGuards?: {
    limitBlockedCount: number;
    sectorCapBlockedCount: number;
  };
  skepticAudit?: BacktestSkepticAudit;
  methodologyNote: string;
}

interface SimPosition {
  symbol: string;
  name: string;
  category: string;
  side: 'LONG' | 'SHORT';
  qty: number;
  avgEntry: number;
  marginRmb: number;
  notionalRmb: number;
  leverage: number;
  mmr: number;
  stopLossPct: number;
  trailingDropPct: number;
  liquidationPrice: number;
  peakPrice: number;
  troughPrice: number;
  openedDate: string;
  atrPct: number;
}

interface PendingOrder {
  kind: 'OPEN' | 'CLOSE';
  symbol: string;
  name: string;
  category: string;
  side: 'LONG' | 'SHORT';
  action: BacktestTradeRecord['action'];
  leverage: number;
  marginBudgetRmb: number;
  stopLossPct: number;
  trailingDropPct: number;
  mmr: number;
  atrPct: number;
  reason: string;
}

function finalizeBacktestStats(params: {
  market: AllMarketTabId;
  marketLabel: string;
  benchmarkLabel: string;
  horizonDays: BacktestHorizonDays;
  warmupDays: number;
  sampleSymbolCount: number;
  initialCapitalRmb: number;
  curve: BacktestEquityPoint[];
  trades: BacktestTradeRecord[];
  closedPnls: number[];
  totalFeesRmb: number;
  totalCarryRmb: number;
  methodologyNote: string;
}): BacktestResult {
  const {
    market,
    marketLabel,
    benchmarkLabel,
    horizonDays,
    warmupDays,
    sampleSymbolCount,
    initialCapitalRmb,
    curve,
    trades,
    closedPnls,
    totalFeesRmb,
    totalCarryRmb,
    methodologyNote,
  } = params;

  const evalDays = curve.length;
  const startDate = curve[0]?.date ?? '';
  const endDate = curve[curve.length - 1]?.date ?? '';
  const finalEquityRmb = Number((curve[curve.length - 1]?.strategyEquity ?? initialCapitalRmb).toFixed(2));
  const finalBenchRmb = curve[curve.length - 1]?.benchmarkEquity ?? initialCapitalRmb;

  const totalReturnPct = Number(
    (((finalEquityRmb - initialCapitalRmb) / initialCapitalRmb) * 100).toFixed(2)
  );
  const benchmarkReturnPct = Number(
    (((finalBenchRmb - initialCapitalRmb) / initialCapitalRmb) * 100).toFixed(2)
  );
  const alphaPct = Number((totalReturnPct - benchmarkReturnPct).toFixed(2));

  const periodsPerYear = market === 'CRYPTO' ? 365 : 252;
  const dailyRets: number[] = [];
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1].strategyEquity;
    const cur = curve[i].strategyEquity;
    if (prev > 0) dailyRets.push((cur - prev) / prev);
  }

  const rfDaily = 0.02 / periodsPerYear;
  const meanRet =
    dailyRets.length > 0 ? dailyRets.reduce((s, r) => s + r, 0) / dailyRets.length : 0;
  const varRet =
    dailyRets.length > 1
      ? dailyRets.reduce((s, r) => s + (r - meanRet) ** 2, 0) / (dailyRets.length - 1)
      : 0;
  const stdRet = Math.sqrt(varRet);
  const sharpeRatio =
    stdRet > 1e-8 ? Number((((meanRet - rfDaily) / stdRet) * Math.sqrt(periodsPerYear)).toFixed(2)) : 0;

  const downsideSq =
    dailyRets.length > 0
      ? dailyRets.reduce((s, r) => s + (r < rfDaily ? (r - rfDaily) ** 2 : 0), 0) /
        dailyRets.length
      : 0;
  const downsideStd = Math.sqrt(downsideSq);
  const sortinoRatio =
    downsideStd > 1e-8
      ? Number((((meanRet - rfDaily) / downsideStd) * Math.sqrt(periodsPerYear)).toFixed(2))
      : sharpeRatio > 0
        ? sharpeRatio
        : 0;

  let peakEq = initialCapitalRmb;
  let maxDdPct = 0;
  let emptyDays = 0;
  let utilSum = 0;
  for (const pt of curve) {
    if (pt.strategyEquity > peakEq) peakEq = pt.strategyEquity;
    const dd = peakEq > 0 ? ((peakEq - pt.strategyEquity) / peakEq) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;
    if (pt.openPositions === 0) emptyDays++;
    utilSum += pt.marginUtilPct;
  }

  const annReturn =
    evalDays > 10 && finalEquityRmb > 0
      ? (Math.pow(finalEquityRmb / initialCapitalRmb, periodsPerYear / evalDays) - 1) * 100
      : totalReturnPct;

  const calmarRatio =
    maxDdPct > 0.25 ? Number((annReturn / maxDdPct).toFixed(2)) : annReturn > 0 ? 9.99 : 0;

  const wins = closedPnls.filter((p) => p > 0);
  const losses = closedPnls.filter((p) => p <= 0);
  const winRatePct =
    closedPnls.length > 0 ? Number(((wins.length / closedPnls.length) * 100).toFixed(1)) : null;
  const grossWin = wins.reduce((s, w) => s + w, 0);
  const grossLoss = Math.abs(losses.reduce((s, l) => s + l, 0));
  const profitFactor =
    closedPnls.length > 0
      ? grossLoss > 0
        ? Number((grossWin / grossLoss).toFixed(2))
        : grossWin > 0
          ? 9.99
          : 0
      : null;
  const avgWin = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLoss = losses.length > 0 ? grossLoss / losses.length : 0;
  const payoffRatio =
    wins.length > 0 && losses.length > 0 && avgLoss > 0
      ? Number((avgWin / avgLoss).toFixed(2))
      : null;

  // Walk-Forward In-Sample (first 60%) vs Out-of-Sample (last 40%) verification
  let walkForward: BacktestResult['walkForward'] = undefined;
  if (curve.length >= 20) {
    const splitIdx = Math.floor(curve.length * 0.6);
    const isSlice = curve.slice(0, splitIdx);
    const oosSlice = curve.slice(splitIdx);
    const calcSegStats = (seg: BacktestEquityPoint[]) => {
      if (seg.length < 2 || seg[0].strategyEquity <= 0) {
        return { retPct: 0, sharpe: 0 };
      }
      const retPct = Number(
        (((seg[seg.length - 1].strategyEquity - seg[0].strategyEquity) / seg[0].strategyEquity) * 100).toFixed(2)
      );
      const rets: number[] = [];
      for (let i = 1; i < seg.length; i++) {
        if (seg[i - 1].strategyEquity > 0) {
          rets.push((seg[i].strategyEquity - seg[i - 1].strategyEquity) / seg[i - 1].strategyEquity);
        }
      }
      const m = rets.length > 0 ? rets.reduce((s, r) => s + r, 0) / rets.length : 0;
      const sd =
        rets.length > 1
          ? Math.sqrt(rets.reduce((s, r) => s + (r - m) ** 2, 0) / (rets.length - 1))
          : 0;
      const sharpe = sd > 1e-8 ? Number((((m - rfDaily) / sd) * Math.sqrt(periodsPerYear)).toFixed(2)) : 0;
      return { retPct, sharpe };
    };
    const isRes = calcSegStats(isSlice);
    const oosRes = calcSegStats(oosSlice);
    walkForward = {
      splitDate: oosSlice[0]?.date ?? endDate,
      inSampleReturnPct: isRes.retPct,
      outOfSampleReturnPct: oosRes.retPct,
      inSampleSharpe: isRes.sharpe,
      outOfSampleSharpe: oosRes.sharpe,
      oosPass: oosRes.sharpe >= -0.2 && oosRes.retPct >= -3.5,
    };
  }

  const skepticAudit = evaluateBacktestSkeptic({
    closedTrades: closedPnls.length,
    initialCapitalRmb,
    totalFeesRmb,
    totalCarryRmb,
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    sharpeRatio,
    walkForward,
  });

  return {
    market,
    marketLabel,
    benchmarkLabel,
    horizonDays,
    startDate,
    endDate,
    evalDays,
    warmupDays,
    sampleSymbolCount,
    initialCapitalRmb,
    finalEquityRmb,
    totalReturnPct,
    benchmarkReturnPct,
    alphaPct,
    annualizedReturnPct: Number(annReturn.toFixed(2)),
    sharpeRatio,
    sortinoRatio,
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    calmarRatio,
    winRatePct,
    profitFactor,
    payoffRatio,
    emptyCashDaysPct: evalDays > 0 ? Number(((emptyDays / evalDays) * 100).toFixed(1)) : 100,
    avgMarginUtilPct: evalDays > 0 ? Number((utilSum / evalDays).toFixed(1)) : 0,
    totalTrades: trades.length,
    closedTrades: closedPnls.length,
    totalFeesRmb: Number(totalFeesRmb.toFixed(2)),
    totalCarryRmb: Number(totalCarryRmb.toFixed(2)),
    curve,
    trades: trades.slice(-120).reverse(),
    walkForward,
    skepticAudit,
    methodologyNote,
  };
}

function calcSmaArr(vals: number[], period: number): number | null {
  if (vals.length < period) return null;
  let s = 0;
  for (let i = vals.length - period; i < vals.length; i++) s += vals[i];
  return s / period;
}

function calcAtrArr(bars: { high: number; low: number; close: number }[], ref: number): number {
  if (bars.length < 15 || ref <= 0) return 2.2;
  let trSum = 0;
  for (let i = bars.length - 14; i < bars.length; i++) {
    const prevC = bars[i - 1].close;
    const h = bars[i].high;
    const l = bars[i].low;
    trSum += Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
  }
  return Number((((trSum / 14) / ref) * 100).toFixed(2));
}

async function runAShareEtfBacktest(
  horizonDays: BacktestHorizonDays,
  overrideMultipliers?: FactorMultiplierSet
): Promise<BacktestResult> {
  const initialCapitalRmb = 1_000_000;
  const warmupDays = 60;
  const targetLen = horizonDays + warmupDays + 5;

  const [hs300Bars, poolSnap] = await Promise.all([
    fetchEtfDailyBars('sh000300', Math.min(360, targetLen + 20)),
    fetchAShareQuantPool().catch(() => ({ etfs: [], stocks: [] })),
  ]);

  if (hs300Bars.length < warmupDays + 20) {
    throw new Error('A股沪深300历史日K样本不足，暂无法完成严谨回测');
  }

  type AShareUniverseMeta = {
    code: string;
    market: 'sh' | 'sz';
    name: string;
    tier: string;
    isStock: boolean;
  };
  const universeSeen = new Set<string>();
  const aShareUniverse: AShareUniverseMeta[] = [];
  for (const e of NATIONAL_TEAM_ETFS) {
    universeSeen.add(e.code);
    aShareUniverse.push({
      code: e.code,
      market: e.market,
      name: e.name,
      tier: e.tier,
      isStock: false,
    });
  }
  for (const pe of poolSnap.etfs.slice(0, 26)) {
    if (universeSeen.has(pe.code)) continue;
    universeSeen.add(pe.code);
    aShareUniverse.push({
      code: pe.code,
      market: pe.market,
      name: pe.name,
      tier: '高流动行业ETF',
      isStock: false,
    });
  }
  for (const ps of poolSnap.stocks.slice(0, 48)) {
    if (universeSeen.has(ps.code)) continue;
    universeSeen.add(ps.code);
    aShareUniverse.push({
      code: ps.code,
      market: ps.tsCode.endsWith('.SH') ? 'sh' : 'sz',
      name: ps.name,
      tier: ps.sector || '全市场中军',
      isStock: true,
    });
  }

  const etfBarsList: Awaited<ReturnType<typeof fetchEtfDailyBars>>[] = [];
  for (let idx = 0; idx < aShareUniverse.length; idx += 16) {
    const chunk = aShareUniverse.slice(idx, idx + 16);
    const chunkBars = await Promise.all(
      chunk.map((e) => fetchEtfDailyBars(`${e.market}${e.code}`, Math.min(360, targetLen + 20)))
    );
    etfBarsList.push(...chunkBars);
  }

  const dates = hs300Bars.map((b) => b.date);
  const startIdx = Math.max(warmupDays, dates.length - horizonDays);
  const benchBase = hs300Bars[startIdx].close;

  const etfByDate = aShareUniverse.map((meta, idx) => {
    const map = new Map<string, (typeof etfBarsList)[number][number]>();
    for (const b of etfBarsList[idx] ?? []) map.set(b.date, b);
    return { meta, bars: etfBarsList[idx] ?? [], map };
  }).filter((x) => x.bars.length >= warmupDays + 15);

  if (etfByDate.length < 4) {
    throw new Error('A股核心宽基与龙头历史K线样本不足，无法生成横截面回测');
  }

  let cash = initialCapitalRmb;
  const positions: (SimPosition & { lastBuyDate: string; avgVol20: number })[] = [];
  const curve: BacktestEquityPoint[] = [];
  const trades: BacktestTradeRecord[] = [];
  const closedPnls: number[] = [];
  let totalFees = 0;
  let kellyMult = 1.0;
  let consecutiveLosses = 0;
  let limitBlockedCount = 0;
  let sectorCapBlockedCount = 0;
  let pendingOrders: (PendingOrder & { avgVol20: number })[] = [];

  for (let i = startIdx; i < dates.length; i++) {
    const d = dates[i];
    const prevDate = i > 0 ? dates[i - 1] : null;
    const hsBar = hs300Bars[i];

    // 1. Execute day t-1 queued signals strictly at day t real OPEN
    if (pendingOrders.length > 0) {
      for (const ord of pendingOrders) {
        const entry = etfByDate.find((e) => e.meta.code === ord.symbol);
        const dayBar = entry?.map.get(d);
        if (!dayBar || dayBar.open <= 0) continue;
        const prevBar = prevDate ? entry?.map.get(prevDate) : null;
        const openChgPct =
          prevBar && prevBar.close > 0
            ? ((dayBar.open - prevBar.close) / prevBar.close) * 100
            : dayBar.changePct;

        if (ord.kind === 'CLOSE') {
          const pIdx = positions.findIndex((p) => p.symbol === ord.symbol);
          if (pIdx < 0) continue;
          const pos = positions[pIdx];
          if (pos.openedDate === d) continue; // strict T+1 lock
          const sellLimit = isASharePriceLimitBlocked({
            side: 'SELL',
            tsCode: ord.symbol,
            name: ord.name,
            changePct: openChgPct,
            assetType: entry?.meta.isStock ? 'stock' : 'etf',
          });
          if (sellLimit.blocked && dayBar.high <= dayBar.open * 1.002) {
            limitBlockedCount += 1;
            continue; // Locked limit-down bar cannot be sold in live A-share market
          }
          const fillPx = dayBar.open * 0.9995;
          const gross = pos.qty * fillPx;
          const fee =
            Math.max(5, gross * 0.0003) + (entry?.meta.isStock ? gross * 0.0005 : 0);
          const pnl = gross - fee - pos.marginRmb;
          cash += gross - fee;
          totalFees += fee;
          closedPnls.push(pnl);
          if (pnl < 0) consecutiveLosses++;
          else consecutiveLosses = 0;
          kellyMult =
            consecutiveLosses >= 2
              ? Math.max(0.55, 1 - consecutiveLosses * 0.14)
              : Math.min(1.1, kellyMult + 0.08);
          trades.push({
            id: `bt-A-${d}-${ord.symbol}-C`,
            date: d,
            symbol: ord.symbol,
            name: ord.name,
            side: 'SELL',
            action: ord.action,
            price: Number(fillPx.toFixed(3)),
            leverage: 1,
            marginRmb: Number(pos.marginRmb.toFixed(0)),
            pnlRmb: Number(pnl.toFixed(2)),
            reason: ord.reason,
          });
          positions.splice(pIdx, 1);
        } else {
          if (positions.some((p) => p.symbol === ord.symbol) || cash < 20_000) continue;
          const buyLimit = isASharePriceLimitBlocked({
            side: 'BUY',
            tsCode: ord.symbol,
            name: ord.name,
            changePct: openChgPct,
            assetType: entry?.meta.isStock ? 'stock' : 'etf',
          });
          if (buyLimit.blocked && dayBar.low >= dayBar.open * 0.998) {
            limitBlockedCount += 1;
            continue; // Locked limit-up bar cannot be bought in live A-share market
          }
          const fillPx = dayBar.open * 1.0005;
          const budget = Math.min(ord.marginBudgetRmb, cash * 0.96);
          if (entry?.meta.isStock) {
            const totalEq =
              cash +
              positions.reduce((s, p) => {
                const b = etfByDate.find((e) => e.meta.code === p.symbol)?.map.get(d);
                return s + p.qty * (b?.open ?? p.avgEntry);
              }, 0);
            const secCap = checkSectorExposureCap({
              candidateSector: ord.category,
              candidateBudget: budget,
              existingPositions: positions.map((p) => ({
                sector: p.category,
                marketValue: p.marginRmb,
              })),
              totalEquity: totalEq,
              maxSectorWeightPct: 35,
            });
            if (secCap.blocked) {
              sectorCapBlockedCount += 1;
              continue;
            }
          }
          const shares = Math.floor(budget / (fillPx * 1.0005) / 100) * 100;
          if (shares < 100) continue;
          const cost = shares * fillPx;
          const fee = Math.max(5, cost * 0.0003);
          if (cash < cost + fee) continue;
          cash -= cost + fee;
          totalFees += fee;
          positions.push({
            symbol: ord.symbol,
            name: ord.name,
            category: ord.category,
            side: 'LONG',
            qty: shares,
            avgEntry: Number(((cost + fee) / shares).toFixed(4)),
            marginRmb: cost + fee,
            notionalRmb: cost,
            leverage: 1,
            mmr: 0,
            stopLossPct: ord.stopLossPct,
            trailingDropPct: ord.trailingDropPct,
            liquidationPrice: 0,
            peakPrice: Math.max(fillPx, dayBar.close),
            troughPrice: fillPx,
            openedDate: d,
            lastBuyDate: d,
            atrPct: ord.atrPct,
            avgVol20: ord.avgVol20,
          });
          trades.push({
            id: `bt-A-${d}-${ord.symbol}-O`,
            date: d,
            symbol: ord.symbol,
            name: ord.name,
            side: 'BUY',
            action: 'OPEN',
            price: Number(fillPx.toFixed(3)),
            leverage: 1,
            marginRmb: Number((cost + fee).toFixed(0)),
            pnlRmb: null,
            reason: ord.reason,
          });
        }
      }
      pendingOrders = [];
    }

    // 2. Conservative intraday stop checks on T+1 sellable positions
    for (let pi = positions.length - 1; pi >= 0; pi--) {
      const pos = positions[pi];
      const entry = etfByDate.find((e) => e.meta.code === pos.symbol);
      const dayBar = entry?.map.get(d);
      if (!dayBar) continue;
      if (pos.lastBuyDate < d) {
        const stopPx = pos.avgEntry * (1 - pos.stopLossPct / 100);
        if (dayBar.low <= stopPx) {
          const fillPx = Math.min(dayBar.open, stopPx) * 0.9995;
          const gross = pos.qty * fillPx;
          const fee =
            Math.max(5, gross * 0.0003) + (entry?.meta.isStock ? gross * 0.0005 : 0);
          const pnl = gross - fee - pos.marginRmb;
          cash += gross - fee;
          totalFees += fee;
          closedPnls.push(pnl);
          consecutiveLosses++;
          kellyMult = Math.max(0.55, 1 - consecutiveLosses * 0.14);
          trades.push({
            id: `bt-A-${d}-${pos.symbol}-S`,
            date: d,
            symbol: pos.symbol,
            name: pos.name,
            side: 'SELL',
            action: 'STOP',
            price: Number(fillPx.toFixed(3)),
            leverage: 1,
            marginRmb: Number(pos.marginRmb.toFixed(0)),
            pnlRmb: Number(pnl.toFixed(2)),
            reason: `日内跌破硬止损线 -${pos.stopLossPct.toFixed(1)}% 斩仓`,
          });
          positions.splice(pi, 1);
          continue;
        }
      }
      if (dayBar.high > pos.peakPrice) pos.peakPrice = dayBar.high;
    }

    // 3. Reprice EoD equity on day t
    let mktVal = 0;
    for (const pos of positions) {
      const entry = etfByDate.find((e) => e.meta.code === pos.symbol);
      const px = entry?.map.get(d)?.close ?? pos.avgEntry;
      mktVal += pos.qty * px;
    }
    const equity = cash + mktVal;
    const benchEq = initialCapitalRmb * (hsBar.close / benchBase);
    curve.push({
      date: d,
      strategyEquity: Number(equity.toFixed(2)),
      benchmarkEquity: Number(benchEq.toFixed(2)),
      marginUtilPct: equity > 0 ? Number(((mktVal / equity) * 100).toFixed(1)) : 0,
      openPositions: positions.length,
    });

    // 4. Signal generation at bar t close (strictly past data <= i) -> queued for t+1 open
    if (i >= dates.length - 1) continue;

    const hsPast = hs300Bars.slice(0, i + 1);
    const hsCloses = hsPast.map((b) => b.close);
    const hsMa20 = calcSmaArr(hsCloses, 20) ?? hsBar.close;
    const hsMa60 = calcSmaArr(hsCloses, 60) ?? hsBar.close;
    const hsBelowLongTrend = hsBar.close < hsMa20 * 0.985 && hsMa20 < hsMa60;

    // Evaluate exit triggers on close for held T+1 positions
    for (const pos of positions) {
      if (pos.openedDate >= d) continue;
      const entry = etfByDate.find((e) => e.meta.code === pos.symbol);
      const dayBar = entry?.map.get(d);
      if (!dayBar) continue;
      const curRetPct = ((dayBar.close - pos.avgEntry) / pos.avgEntry) * 100;
      const peakRetPct = ((pos.peakPrice - pos.avgEntry) / pos.avgEntry) * 100;
      const drawPct = ((pos.peakPrice - dayBar.close) / pos.peakPrice) * 100;
      if (hsBelowLongTrend && curRetPct < 2) {
        pendingOrders.push({
          kind: 'CLOSE',
          symbol: pos.symbol,
          name: pos.name,
          category: pos.category,
          side: 'LONG',
          action: 'TRIM',
          leverage: 1,
          marginBudgetRmb: 0,
          stopLossPct: pos.stopLossPct,
          trailingDropPct: pos.trailingDropPct,
          mmr: 0,
          atrPct: pos.atrPct,
          avgVol20: 0,
          reason: '沪深300跌破MA20/MA60空仓防线，次日开盘清仓避险',
        });
      } else if (peakRetPct >= 6.5 && drawPct >= pos.trailingDropPct) {
        pendingOrders.push({
          kind: 'CLOSE',
          symbol: pos.symbol,
          name: pos.name,
          category: pos.category,
          side: 'LONG',
          action: 'TRAIL',
          leverage: 1,
          marginBudgetRmb: 0,
          stopLossPct: pos.stopLossPct,
          trailingDropPct: pos.trailingDropPct,
          mmr: 0,
          atrPct: pos.atrPct,
          avgVol20: 0,
          reason: `触发移动止盈（峰值+${peakRetPct.toFixed(1)}% 回撤${drawPct.toFixed(1)}%）`,
        });
      }
    }

    if (hsBelowLongTrend || (kellyMult <= 0.62 && equity < initialCapitalRmb * 0.92)) {
      continue; // Empty cash veto: do not open A-share ETF longs in macro bear trend
    }

    const curExposurePct = equity > 0 ? (mktVal / equity) * 100 : 0;
    const targetCapPct = hsBar.close > hsMa20 && hsMa20 > hsMa60 ? 75 : 45;
    if (curExposurePct >= targetCapPct - 5 || positions.length >= 4) continue;

    // Score national-team ETFs strictly on bars <= d
    const scoredEtfs: {
      code: string;
      name: string;
      tier: string;
      score: number;
      atrPct: number;
      avgVol20: number;
      reason: string;
    }[] = [];

    const pbActiveA = getStrategyPlaybook().active;
    const evoA = getAllEvolutionProfiles().A;
    const multA = overrideMultipliers ?? pbActiveA.marketMultipliers.A;
    const exitCalA = pbActiveA.exitCalibrations.A;
    const minScoreA = Math.min(84, Math.max(66, 74 + evoA.minScoreDelta + evoA.longPenalty));

    for (const e of etfByDate) {
      if (positions.some((p) => p.symbol === e.meta.code)) continue;
      const past = e.bars.filter((b) => b.date <= d);
      if (past.length < 60) continue;
      const closes = past.map((b) => b.close);
      const lastB = past[past.length - 1];
      const ma5 = calcSmaArr(closes, 5)!;
      const ma20 = calcSmaArr(closes, 20)!;
      const ma60 = calcSmaArr(closes, 60)!;
      const prev20Turns = past.slice(-21, -1).map((b) => b.turnoverYuan);
      const avgTurn20 =
        prev20Turns.length > 0
          ? prev20Turns.reduce((s, v) => s + v, 0) / prev20Turns.length
          : 0;
      const volRatio = avgTurn20 > 0 ? lastB.turnoverYuan / avgTurn20 : 1;
      const atrPct = calcAtrArr(past, lastB.close);

      const tW = multA.trendScale;
      const fW = multA.flowOrVolScale;
      const mW = multA.momentumScale;
      let score = 46;
      if (lastB.close > ma5 && ma5 > ma20 && ma20 > ma60) score += 18 * tW;
      else if (lastB.close > ma20) score += 8 * tW;
      else score -= 12 * tW;

      if (volRatio >= 1.35) score += Math.min(20, (volRatio - 1) * 18) * fW;
      if (lastB.changePct > hsBar.changePct + 0.15) score += 10 * mW; // counter-trend resilience
      if (lastB.changePct > 4.5 || lastB.changePct < -2.2) score -= 14;

      if (score >= minScoreA) {
        scoredEtfs.push({
          code: e.meta.code,
          name: e.meta.name,
          tier: e.meta.tier,
          score: Math.round(score),
          atrPct,
          avgVol20: avgTurn20,
          reason: `量比${volRatio.toFixed(2)}x · 均线趋势 ${Math.round(score)}分`,
        });
      }
    }

    scoredEtfs.sort((a, b) => b.score - a.score);
    const sparePct = Math.max(0, targetCapPct - curExposurePct);
    if (scoredEtfs[0] && sparePct >= 10) {
      const top = scoredEtfs[0];
      const baseSliceA = top.score >= 85 ? 36 : top.score >= 82 ? 28 : 18;
      const slicePct = Math.min(sparePct, baseSliceA) * kellyMult * evoA.leverageScale;
      pendingOrders.push({
        kind: 'OPEN',
        symbol: top.code,
        name: top.name,
        category: top.tier,
        side: 'LONG',
        action: 'OPEN',
        leverage: 1,
        marginBudgetRmb: Math.min(cash * 0.9, (equity * slicePct) / 100),
        stopLossPct: Math.max(3.2, Math.min(6.5, top.atrPct * 1.8) + (exitCalA?.stopLossAdjustPct ?? 0)),
        trailingDropPct: Math.max(2.0, Math.min(4.2, top.atrPct * 1.2) + (exitCalA?.trailingDropAdjustPct ?? 0)),
        mmr: 0,
        atrPct: top.atrPct,
        avgVol20: top.avgVol20,
        reason: top.reason,
      });
    }
  }

  const baseResult = finalizeBacktestStats({
    market: 'A',
    marketLabel: 'A股 行业ETF + 沪深300核心龙头',
    benchmarkLabel: '沪深300指数',
    horizonDays,
    warmupDays,
    sampleSymbolCount: etfByDate.length,
    initialCapitalRmb,
    curve,
    trades,
    closedPnls,
    totalFeesRmb: totalFees,
    totalCarryRmb: 0,
    methodologyNote:
      '基于近1年真实东财日K复权OHLC逐日推演（第t日收盘算信号、第t+1日开盘含5bps滑点+佣金+股票千0.5印花税成交；强制检验一字涨停买不进/跌停卖不出、T+1锁仓与单行业≤35%敞口约束）。',
  });
  return {
    ...baseResult,
    executionGuards: {
      limitBlockedCount,
      sectorCapBlockedCount,
    },
  };
}

function getFxStaticForBacktest(
  currency: GlobalInstrumentSpec['currency'],
  fx: { USD_CNY: number; JPY_CNY: number; KRW_CNY: number; TWD_CNY: number; USDT_CNY: number }
): number {
  switch (currency) {
    case 'JPY':
      return fx.JPY_CNY > 0 ? fx.JPY_CNY : 0;
    case 'KRW':
      return fx.KRW_CNY > 0 ? fx.KRW_CNY : 0;
    case 'TWD':
      return fx.TWD_CNY > 0 ? fx.TWD_CNY : 0;
    case 'USDT':
      return fx.USDT_CNY > 0 ? fx.USDT_CNY : 0;
    default:
      return fx.USD_CNY > 0 ? fx.USD_CNY : 0;
  }
}

export async function runMarketHistoricalBacktest(
  market: AllMarketTabId,
  horizonDays: BacktestHorizonDays = 180,
  options?: { overrideMultipliers?: FactorMultiplierSet }
): Promise<BacktestResult> {
  if (market === 'A') {
    return runAShareEtfBacktest(horizonDays, options?.overrideMultipliers);
  }

  const meta = GLOBAL_MARKET_META[market];
  const pbActiveG = getStrategyPlaybook().active;
  const evoG = getAllEvolutionProfiles()[market];
  const exitCalG = pbActiveG.exitCalibrations[market];
  const activeMultG = options?.overrideMultipliers ?? pbActiveG.marketMultipliers[market];
  const { fx, specs, seriesBySymbol, benchmarkBars, benchmarkLabel } =
    await fetchGlobalMarketHistoricalBars(market);

  if (fx.fxLive === false || fx.USD_CNY <= 0) {
    throw new Error('实时外汇汇率暂不可用，无法进行严谨多币种历史折算回测');
  }

  const warmupDays = 60;
  if (benchmarkBars.length < warmupDays + 20) {
    throw new Error(`${meta.label} 基准历史K线不足 (${benchmarkBars.length}天)，暂无法完成回测`);
  }

  const dates = benchmarkBars.map((b) => b.date);
  const startIdx = Math.max(warmupDays, dates.length - horizonDays);
  const benchBase = benchmarkBars[startIdx].close;

  const specEntries = specs
    .map((spec) => {
      const bars = seriesBySymbol.get(spec.symbol) ?? [];
      const dayMap = new Map<string, DatedDailyBar>();
      for (const b of bars) dayMap.set(b.date, b);
      const fxCny = getFxStaticForBacktest(spec.currency, fx);
      return { spec, bars, dayMap, fxCny };
    })
    .filter((e) => e.bars.length >= warmupDays + 15 && e.fxCny > 0);

  if (specEntries.length < 2) {
    throw new Error(`${meta.label} 可用历史成分样本不足，无法生成横截面回测`);
  }

  const initialCapitalRmb = 1_000_000;
  let cashRmb = initialCapitalRmb;
  let totalFees = 0;
  let totalCarry = 0;
  let kellyMult = 1.0;
  let consecutiveLosses = 0;
  let peakEq = initialCapitalRmb;
  const positions: SimPosition[] = [];
  const curve: BacktestEquityPoint[] = [];
  const trades: BacktestTradeRecord[] = [];
  const closedPnls: number[] = [];
  let pendingOrders: PendingOrder[] = [];

  for (let i = startIdx; i < dates.length; i++) {
    const d = dates[i];
    const benchBar = benchmarkBars[i];

    // 1. Execute day t-1 signals strictly at day t OPEN (+ conservative 5 bps slippage + commission)
    if (pendingOrders.length > 0) {
      for (const ord of pendingOrders) {
        const ent = specEntries.find((e) => e.spec.symbol === ord.symbol);
        const dayBar = ent?.dayMap.get(d);
        if (!ent || !dayBar || dayBar.open <= 0) continue;

        if (ord.kind === 'CLOSE') {
          const idx = positions.findIndex((p) => p.symbol === ord.symbol);
          if (idx < 0) continue;
          const pos = positions[idx];
          const fillPx = pos.side === 'LONG' ? dayBar.open * 0.9995 : dayBar.open * 1.0005;
          const unitPnl = pos.side === 'LONG' ? fillPx - pos.avgEntry : pos.avgEntry - fillPx;
          const exitNotional = pos.qty * fillPx * ent.fxCny;
          const exitFee = exitNotional * 0.0005;
          const openFee = pos.notionalRmb * 0.0005;
          const tradeGrossPnl = unitPnl * pos.qty * ent.fxCny;
          const netRealized = tradeGrossPnl - exitFee;
          cashRmb += Math.max(0, pos.marginRmb + netRealized);
          totalFees += exitFee;
          const fullCyclePnl = tradeGrossPnl - openFee - exitFee;
          closedPnls.push(fullCyclePnl);
          if (fullCyclePnl < 0) consecutiveLosses++;
          else consecutiveLosses = 0;
          kellyMult =
            consecutiveLosses >= 2
              ? Math.max(0.55, 1 - consecutiveLosses * 0.14)
              : Math.min(1.12, kellyMult + 0.08);
          trades.push({
            id: `bt-${market}-${d}-${ord.symbol}-C`,
            date: d,
            symbol: ord.symbol,
            name: ord.name,
            side: pos.side,
            action: ord.action,
            price: Number(fillPx.toFixed(ent.spec.decimals)),
            leverage: pos.leverage,
            marginRmb: Number(pos.marginRmb.toFixed(0)),
            pnlRmb: Number(fullCyclePnl.toFixed(2)),
            reason: ord.reason,
          });
          positions.splice(idx, 1);
        } else {
          if (positions.some((p) => p.symbol === ord.symbol)) continue;
          const fillPx = ord.side === 'LONG' ? dayBar.open * 1.0005 : dayBar.open * 0.9995;
          const feeRate = 0.0005;
          const budget = Math.min(ord.marginBudgetRmb, cashRmb * 0.9);
          const marginRmb = budget / (1 + ord.leverage * feeRate);
          const notionalRmb = marginRmb * ord.leverage;
          const openFee = notionalRmb * feeRate;
          if (cashRmb < marginRmb + openFee || marginRmb < 15_000) continue;
          const qty = notionalRmb / (fillPx * ent.fxCny);
          cashRmb -= marginRmb + openFee;
          totalFees += openFee;
          const liqPx =
            ord.leverage > 1.05
              ? ord.side === 'LONG'
                ? fillPx * (1 - 1 / ord.leverage + ord.mmr)
                : fillPx * (1 + 1 / ord.leverage - ord.mmr)
              : 0;
          positions.push({
            symbol: ord.symbol,
            name: ord.name,
            category: ord.category,
            side: ord.side,
            qty,
            avgEntry: fillPx,
            marginRmb,
            notionalRmb,
            leverage: ord.leverage,
            mmr: ord.mmr,
            stopLossPct: ord.stopLossPct,
            trailingDropPct: ord.trailingDropPct,
            liquidationPrice: Number(Math.max(0, liqPx).toFixed(ent.spec.decimals)),
            peakPrice: Math.max(fillPx, dayBar.high),
            troughPrice: Math.min(fillPx, dayBar.low),
            openedDate: d,
            atrPct: ord.atrPct,
          });
          trades.push({
            id: `bt-${market}-${d}-${ord.symbol}-O`,
            date: d,
            symbol: ord.symbol,
            name: ord.name,
            side: ord.side,
            action: 'OPEN',
            price: Number(fillPx.toFixed(ent.spec.decimals)),
            leverage: ord.leverage,
            marginRmb: Number(marginRmb.toFixed(0)),
            pnlRmb: null,
            reason: ord.reason,
          });
        }
      }
      pendingOrders = [];
    }

    // 2. Daily financing carry (5.5% APR) & intraday low/high conservative stop/liq check
    for (let pi = positions.length - 1; pi >= 0; pi--) {
      const pos = positions[pi];
      const ent = specEntries.find((e) => e.spec.symbol === pos.symbol);
      const dayBar = ent?.dayMap.get(d);
      if (!ent || !dayBar) continue;

      if (market !== 'FUT' && (pos.side === 'SHORT' || pos.leverage > 1.05)) {
        const borrowed =
          pos.side === 'SHORT' ? pos.notionalRmb : Math.max(0, pos.notionalRmb - pos.marginRmb);
        const dailyCarry = borrowed * (0.055 / 365);
        const applied = Math.min(cashRmb, dailyCarry);
        cashRmb -= applied;
        totalCarry -= applied;
      }

      const stopPx =
        pos.side === 'LONG'
          ? pos.avgEntry * (1 - pos.stopLossPct / 100)
          : pos.avgEntry * (1 + pos.stopLossPct / 100);
      const hitStop =
        pos.side === 'LONG'
          ? dayBar.low <= stopPx || (pos.liquidationPrice > 0 && dayBar.low <= pos.liquidationPrice)
          : dayBar.high >= stopPx || (pos.liquidationPrice > 0 && dayBar.high >= pos.liquidationPrice);

      if (hitStop) {
        const effTarget =
          pos.liquidationPrice > 0
            ? pos.side === 'LONG'
              ? Math.max(stopPx, pos.liquidationPrice)
              : Math.min(stopPx, pos.liquidationPrice)
            : stopPx;
        const fillPx =
          pos.side === 'LONG'
            ? Math.min(dayBar.open, effTarget) * 0.9995
            : Math.max(dayBar.open, effTarget) * 1.0005;
        const unitPnl = pos.side === 'LONG' ? fillPx - pos.avgEntry : pos.avgEntry - fillPx;
        const exitNotional = pos.qty * fillPx * ent.fxCny;
        const exitFee = exitNotional * 0.0005;
        const openFee = pos.notionalRmb * 0.0005;
        const netRealized = unitPnl * pos.qty * ent.fxCny - exitFee;
        cashRmb += Math.max(0, pos.marginRmb + netRealized);
        totalFees += exitFee;
        const fullCyclePnl = unitPnl * pos.qty * ent.fxCny - openFee - exitFee;
        closedPnls.push(fullCyclePnl);
        consecutiveLosses++;
        kellyMult = Math.max(0.55, 1 - consecutiveLosses * 0.14);
        trades.push({
          id: `bt-${market}-${d}-${pos.symbol}-S`,
          date: d,
          symbol: pos.symbol,
          name: pos.name,
          side: pos.side,
          action: 'STOP',
          price: Number(fillPx.toFixed(ent.spec.decimals)),
          leverage: pos.leverage,
          marginRmb: Number(pos.marginRmb.toFixed(0)),
          pnlRmb: Number(fullCyclePnl.toFixed(2)),
          reason: `触发日内波动率止损 (-${pos.stopLossPct.toFixed(1)}%) 斩仓`,
        });
        positions.splice(pi, 1);
        continue;
      }

      pos.peakPrice = Math.max(pos.peakPrice, dayBar.high);
      pos.troughPrice = Math.min(pos.troughPrice, dayBar.low);
    }

    // 3. Mark-to-market EoD equity & margin utilization
    let marginLocked = 0;
    let unrealTotal = 0;
    for (const pos of positions) {
      const ent = specEntries.find((e) => e.spec.symbol === pos.symbol);
      const px = ent?.dayMap.get(d)?.close ?? pos.avgEntry;
      const fxCny = ent?.fxCny ?? fx.USD_CNY;
      const uPnl =
        (pos.side === 'LONG' ? px - pos.avgEntry : pos.avgEntry - px) * pos.qty * fxCny;
      marginLocked += pos.marginRmb;
      unrealTotal += uPnl;
    }
    const equity = cashRmb + marginLocked + unrealTotal;
    if (equity > peakEq) peakEq = equity;
    const drawdownPct = peakEq > 0 ? ((equity - peakEq) / peakEq) * 100 : 0;
    const benchEq = initialCapitalRmb * (benchBar.close / benchBase);
    const marginUtilPct = equity > 0 ? (marginLocked / equity) * 100 : 0;

    curve.push({
      date: d,
      strategyEquity: Number(equity.toFixed(2)),
      benchmarkEquity: Number(benchEq.toFixed(2)),
      marginUtilPct: Number(marginUtilPct.toFixed(1)),
      openPositions: positions.length,
    });

    // 4. Signal scan on bars <= d (ZERO lookahead) -> queued for next bar t+1 OPEN
    if (i >= dates.length - 1) continue;

    const factors: GlobalMarketAssetFactor[] = [];
    for (const ent of specEntries) {
      const past = ent.bars.filter((b) => b.date <= d);
      if (past.length < 25) continue;
      const lastB = past[past.length - 1];
      const prevB = past[past.length - 2];
      const chg =
        prevB && prevB.close > 0
          ? Number((((lastB.close - prevB.close) / prevB.close) * 100).toFixed(2))
          : 0;
      factors.push(
        buildAssetFactor(ent.spec, {
          price: lastB.close,
          prevClose: prevB?.close ?? lastB.open,
          changePct: chg,
          bars: past,
          fx,
          overrideMultipliers: activeMultG,
        })
      );
    }

    const healthy = factors.filter((a) => a.dataHealthy);
    const factorMap = new Map(healthy.map((f) => [f.symbol, f]));

    // Close / trailing checks for held positions
    for (const pos of positions) {
      const f = factorMap.get(pos.symbol);
      if (!f) continue;
      const ownScore = pos.side === 'LONG' ? f.longScore : f.shortScore;
      const oppScore = pos.side === 'LONG' ? f.shortScore : f.longScore;
      const peakRet =
        pos.side === 'LONG'
          ? ((pos.peakPrice - pos.avgEntry) / pos.avgEntry) * 100
          : ((pos.avgEntry - pos.troughPrice) / pos.avgEntry) * 100;
      const trailDraw =
        pos.side === 'LONG'
          ? ((pos.peakPrice - f.price) / pos.peakPrice) * 100
          : ((f.price - pos.troughPrice) / pos.troughPrice) * 100;
      const maBroken =
        f.ma5 !== null &&
        f.ma20 !== null &&
        (pos.side === 'LONG'
          ? f.price < f.ma5 * 0.996 && f.price < f.ma20 * 0.996
          : f.price > f.ma5 * 1.004 && f.price > f.ma20 * 1.004);
      const vol = Math.max(0.8, f.atr14Pct ?? 2.2);
      const armSpot = Math.max(1.5, Math.min(pos.stopLossPct * 0.85, vol * 1.15));
      const trailCap = Math.max(1.0, Math.min(pos.trailingDropPct, vol * 0.95));

      if (
        (pos.side === 'LONG' && f.recommendedAction === 'SHORT' && oppScore >= 68) ||
        (pos.side === 'SHORT' && f.recommendedAction === 'LONG' && oppScore >= 68) ||
        (maBroken && ownScore < 54) ||
        ownScore < 45 ||
        (peakRet >= armSpot && trailDraw >= trailCap)
      ) {
        pendingOrders.push({
          kind: 'CLOSE',
          symbol: pos.symbol,
          name: pos.name,
          category: pos.category,
          side: pos.side,
          action: peakRet >= armSpot && trailDraw >= trailCap ? 'TRAIL' : 'FLIP',
          leverage: pos.leverage,
          marginBudgetRmb: 0,
          stopLossPct: pos.stopLossPct,
          trailingDropPct: pos.trailingDropPct,
          mmr: pos.mmr,
          atrPct: pos.atrPct,
          reason:
            peakRet >= armSpot && trailDraw >= trailCap
              ? `移动止盈锁定战果（峰值+${peakRet.toFixed(1)}%）`
              : `动量失效/均线破位(${ownScore}分)主动离场`,
        });
      }
    }

    // Strict Regime Posture (0% Empty | 25% Caution | 45% Normal | 68% Attack)
    const trendingCount = healthy.filter((a) => a.trendRegime !== 'CHOP').length;
    const highConvCount = healthy.filter(
      (a) => a.trendRegime !== 'CHOP' && Math.max(a.longScore, a.shortScore) >= 74
    ).length;
    const breadthRatio = trendingCount / Math.max(1, healthy.length);
    const chopVeto =
      healthy.length < 3 ||
      (breadthRatio < 0.35 && highConvCount < 2) ||
      (kellyMult <= 0.62 && drawdownPct <= -10);
    if (chopVeto) continue;

    const cautionMode = kellyMult < 0.78 || highConvCount <= 1 || breadthRatio < 0.5;
    const attackMode = !cautionMode && kellyMult >= 0.95 && highConvCount >= 3 && breadthRatio >= 0.62;
    const maxUtil = cautionMode ? 42 : attackMode ? 88 : 78;
    const sniperAvailable = healthy.some((a) => Math.max(a.longScore, a.shortScore) >= 85);
    const maxPos = sniperAvailable ? 4 : cautionMode ? 5 : attackMode ? 8 : 6;
    if (marginUtilPct >= maxUtil - 4 || positions.length >= maxPos) continue;

    const actionable = healthy
      .filter((a) => a.recommendedAction !== 'FLAT')
      .sort(
        (a, b) => Math.max(b.longScore, b.shortScore) - Math.max(a.longScore, a.shortScore)
      );

    for (const pick of actionable) {
      if (positions.some((p) => p.symbol === pick.symbol)) continue;
      if (pendingOrders.some((o) => o.symbol === pick.symbol)) continue;
      const side: 'LONG' | 'SHORT' = pick.recommendedAction === 'SHORT' ? 'SHORT' : 'LONG';
      const convScore = side === 'LONG' ? pick.longScore : pick.shortScore;
      const dirPenalty = side === 'LONG' ? evoG.longPenalty : evoG.shortPenalty;
      const effMinBar = Math.min(82, (cautionMode ? 72 : 66) + evoG.minScoreDelta + dirPenalty);
      if (convScore < effMinBar) continue;
      if (side === 'LONG' && pick.rsi14 !== null && pick.rsi14 > evoG.maxLongRsi) continue;
      if (side === 'SHORT' && pick.rsi14 !== null && pick.rsi14 < evoG.minShortRsi) continue;

      // No falling-knife / no squeeze / no overextended chase
      const dirMove = side === 'LONG' ? pick.changePct : -pick.changePct;
      const vol = Math.max(0.8, pick.atr14Pct ?? 2.2);
      const ma5Stretch =
        pick.ma5 && pick.ma5 > 0
          ? side === 'LONG'
            ? ((pick.price - pick.ma5) / pick.ma5) * 100
            : ((pick.ma5 - pick.price) / pick.ma5) * 100
          : 0;
      if (
        (side === 'LONG' && pick.changePct <= -2.5) ||
        (side === 'SHORT' && pick.changePct >= 1.8) ||
        dirMove > Math.max(2.2, vol * 1.25) ||
        ma5Stretch > Math.max(3.8, vol * 1.9)
      ) {
        continue;
      }

      // Pre-Trade R:R >= 1.45:1 (< 80 sniper exception) check aligned with live global engine
      const estRisk = Math.max(1.4, Math.min(6.0, vol * 1.5));
      const estReward = Math.max(
        0,
        (convScore - 58) * 0.16 + vol * 1.15 - Math.max(0, ma5Stretch - 1.5) * 0.5
      );
      if (estReward / Math.max(0.5, estRisk) < 1.45 && convScore < 80) continue;

      // Macro-Beta Correlation Caps
      if (positions.filter((p) => p.category === pick.category && p.side === side).length >= 2) {
        continue;
      }
      const maxSameSide = sniperAvailable ? 4 : attackMode ? 5 : 4;
      if (positions.filter((p) => p.side === side).length >= maxSameSide) continue;

      const spec = specs.find((s) => s.symbol === pick.symbol)!;
      const levCap =
        market === 'CRYPTO'
          ? convScore >= 85
            ? 8
            : 5
          : market === 'FUT'
            ? convScore >= 85
              ? 7
              : 5.5
            : convScore >= 85
              ? 5.5
              : 4;
      const lev = Math.max(
        1,
        Math.min(
          levCap,
          Number((pick.recommendedLeverage * evoG.leverageScale * (kellyMult < 0.85 ? kellyMult : 1)).toFixed(1))
        )
      );
      const baseSlice =
        convScore >= 85 ? 0.36 : convScore >= 78 ? 0.2 : convScore >= 72 ? 0.13 : 0.08;
      const availCap = Math.max(0, (equity * maxUtil) / 100 - marginLocked);
      const budgetRmb = Math.min(equity * baseSlice * kellyMult, availCap, cashRmb * 0.85);
      if (budgetRmb < 20_000) break;

      pendingOrders.push({
        kind: 'OPEN',
        symbol: pick.symbol,
        name: pick.name,
        category: pick.category,
        side,
        action: 'OPEN',
        leverage: lev,
        marginBudgetRmb: budgetRmb,
        stopLossPct: Math.max(1.2, Math.min(spec.defaultStopPct, Math.max(1.6, vol * 1.55)) + (exitCalG?.stopLossAdjustPct ?? 0)),
        trailingDropPct: Math.max(0.9, spec.defaultTrailingPct + (exitCalG?.trailingDropAdjustPct ?? 0)),
        mmr: spec.maintenanceMarginRate,
        atrPct: vol,
        reason: `${convScore}分(${lev}x) · R:R ${(estReward / estRisk).toFixed(1)}:1 · ${pick.trendRegime}`,
      });
      break; // discipline: <= 1 new slot queued per day per market in daily replay
    }
  }

  return finalizeBacktestStats({
    market,
    marketLabel: meta.label,
    benchmarkLabel,
    horizonDays,
    warmupDays,
    sampleSymbolCount: specEntries.length,
    initialCapitalRmb,
    curve,
    trades,
    closedPnls,
    totalFeesRmb: totalFees,
    totalCarryRmb: totalCarry,
    methodologyNote:
      '基于 Yahoo/OKX/新浪 真实历史日K OHLC 逐日无未来函数推演（第t日收盘按同套华尔街多因子+R:R算信号，第t+1日开盘含5bps滑点/手续费/5.5%年化利息成交，日内高低点保守触发止损强平；不含L2盘口冲击数据）。',
  });
}
