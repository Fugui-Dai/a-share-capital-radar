import type { AllMarketTabId, InstrumentCurrency } from './global-markets';
import {
  getFxToCny,
  type GlobalFxRates,
  type GlobalMarketAssetFactor,
  type GlobalSubAccountSummary,
} from './global-paper-types';
import type { PaperAccountSummary } from './paper-types';

export type ClearedExitVerdict = 'GOOD_ESCAPE' | 'MISSED_RALLY' | 'FLAT_EXIT';
export type ClearedCurrency = InstrumentCurrency | 'CNY';

export interface ClearedTrackItem {
  symbol: string;
  name: string;
  market: AllMarketTabId;
  currency: ClearedCurrency;
  assetType?: 'etf' | 'stock';
  entryDate: string | null;
  entryTime: string | null;
  entryPrice: number | null;
  exitMonth: string; // YYYY-MM
  exitDate: string;
  exitTime: string;
  exitSide: 'LONG' | 'SHORT';
  exitPrice: number;
  exitQty: number;
  totalRealizedPnlRmb: number;
  tradeCount: number;
  closeCount: number;
  exitReason: string;
  currentPrice: number | null;
  postExitDiffPrice: number | null;
  postExitMovePct: number | null;
  verdict: ClearedExitVerdict | null;
  verdictLabel: string;
  opportunityRmb: number | null;
}

export interface BsChartMarker {
  id: string;
  date: string;
  time: string;
  side: 'B' | 'S';
  price: number;
  qty: number;
  pnlRmb: number | null;
  label: string;
}

export interface DailyCalendarCell {
  date: string;
  pnlRmb: number;
  returnPct: number;
  tradesCount: number;
  equityRmb: number;
}

export interface BillAttributionSummary {
  market: AllMarketTabId;
  t0Count: number;
  t0RealizedRmb: number;
  stopLossCount: number;
  trailingWinCount: number;
  closedCount: number;
  winCount: number;
  winRatePct: number | null;
  profitFactor: number | null;
  avgPnlPerCloseRmb: number | null;
  bestSymbol: { symbol: string; name: string; totalPnlRmb: number } | null;
  worstSymbol: { symbol: string; name: string; totalPnlRmb: number } | null;
  clearedEscapeCount: number;
  clearedMissedCount: number;
  clearedItems: ClearedTrackItem[];
  dailyCalendar: DailyCalendarCell[];
  bsMarkersBySymbol: Record<string, BsChartMarker[]>;
}

const DEFAULT_FX_MAP: Record<ClearedCurrency, number> = {
  CNY: 1,
  HKD: 0.92,
  USD: 7.2,
  JPY: 0.048,
  KRW: 0.0052,
  TWD: 0.225,
  USDT: 7.2,
};

function evaluatePostExit(params: {
  exitSide: 'LONG' | 'SHORT';
  exitPrice: number;
  currentPrice: number | null;
  exitQty: number;
  fxToCny: number;
}): {
  postExitMovePct: number | null;
  verdict: ClearedExitVerdict | null;
  verdictLabel: string;
  opportunityRmb: number | null;
} {
  const { exitSide, exitPrice, currentPrice, exitQty, fxToCny } = params;
  if (currentPrice === null || !Number.isFinite(currentPrice) || currentPrice <= 0 || exitPrice <= 0) {
    return {
      postExitMovePct: null,
      verdict: null,
      verdictLabel: '现价待同步',
      opportunityRmb: null,
    };
  }
  const rawMovePct = Number((((currentPrice - exitPrice) / exitPrice) * 100).toFixed(2));
  const diffRmb = Math.abs(currentPrice - exitPrice) * exitQty * (fxToCny > 0 ? fxToCny : 1);

  if (exitSide === 'LONG') {
    if (rawMovePct <= -0.5) {
      return {
        postExitMovePct: rawMovePct,
        verdict: 'GOOD_ESCAPE',
        verdictLabel: '逃顶避坑',
        opportunityRmb: Number(diffRmb.toFixed(0)),
      };
    }
    if (rawMovePct >= 0.5) {
      return {
        postExitMovePct: rawMovePct,
        verdict: 'MISSED_RALLY',
        verdictLabel: '卖飞踏空',
        opportunityRmb: Number(diffRmb.toFixed(0)),
      };
    }
    return {
      postExitMovePct: rawMovePct,
      verdict: 'FLAT_EXIT',
      verdictLabel: '横盘离场',
      opportunityRmb: 0,
    };
  }

  // exitSide === 'SHORT': covered a short position
  if (rawMovePct >= 0.5) {
    return {
      postExitMovePct: rawMovePct,
      verdict: 'GOOD_ESCAPE',
      verdictLabel: '空单精准逃顶',
      opportunityRmb: Number(diffRmb.toFixed(0)),
    };
  }
  if (rawMovePct <= -0.5) {
    return {
      postExitMovePct: rawMovePct,
      verdict: 'MISSED_RALLY',
      verdictLabel: '空单平早踏空',
      opportunityRmb: Number(diffRmb.toFixed(0)),
    };
  }
  return {
    postExitMovePct: rawMovePct,
    verdict: 'FLAT_EXIT',
    verdictLabel: '震荡平空',
    opportunityRmb: 0,
  };
}

export function buildBillAttribution(params: {
  market: AllMarketTabId;
  summaryA?: PaperAccountSummary | null;
  globalSummary?: GlobalSubAccountSummary | null;
  globalAssets?: GlobalMarketAssetFactor[];
  fx?: GlobalFxRates | null;
  livePricesMap?: Map<string, number> | Record<string, number>;
}): BillAttributionSummary {
  const { market, summaryA, globalSummary, globalAssets = [], fx, livePricesMap } = params;

  const lookupPrice = (sym: string): number | null => {
    if (livePricesMap instanceof Map) {
      const p = livePricesMap.get(sym);
      if (typeof p === 'number' && p > 0) return p;
    } else if (livePricesMap && typeof livePricesMap === 'object') {
      const p = livePricesMap[sym];
      if (typeof p === 'number' && p > 0) return p;
    }
    if (market !== 'A') {
      const asset = globalAssets.find((a) => a.symbol === sym);
      if (asset && asset.price > 0) return asset.price;
    }
    return null;
  };

  const bsMarkersBySymbol: Record<string, BsChartMarker[]> = {};
  const clearedMap = new Map<
    string,
    {
      symbol: string;
      name: string;
      currency: ClearedCurrency;
      assetType?: 'etf' | 'stock';
      entryDate: string | null;
      entryTime: string | null;
      entryNotionalSum: number;
      entryQtySum: number;
      exitDate: string;
      exitTime: string;
      exitSide: 'LONG' | 'SHORT';
      exitPrice: number;
      exitQty: number;
      totalRealizedPnlRmb: number;
      tradeCount: number;
      closeCount: number;
      exitReason: string;
    }
  >();
  const symbolPnlTotals = new Map<string, { symbol: string; name: string; totalPnlRmb: number }>();

  let t0Count = 0;
  let t0RealizedRmb = 0;
  let stopLossCount = 0;
  let trailingWinCount = 0;
  let closedCount = 0;
  let winCount = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let sumClosePnl = 0;

  const tradesCountByDate = new Map<string, number>();
  const realizedByDate = new Map<string, number>();

  if (market === 'A' && summaryA) {
    const heldSet = new Set(summaryA.positions.map((p) => p.tsCode));
    for (const p of summaryA.positions) {
      const prev = symbolPnlTotals.get(p.tsCode) ?? {
        symbol: p.tsCode,
        name: p.name,
        totalPnlRmb: 0,
      };
      prev.totalPnlRmb += (p.lastPrice - p.avgCost) * p.shares;
      symbolPnlTotals.set(p.tsCode, prev);
    }

    for (const t of summaryA.trades) {
      tradesCountByDate.set(t.date, (tradesCountByDate.get(t.date) ?? 0) + 1);
      if (!bsMarkersBySymbol[t.tsCode]) bsMarkersBySymbol[t.tsCode] = [];
      bsMarkersBySymbol[t.tsCode].push({
        id: t.id,
        date: t.date,
        time: t.time,
        side: t.side === 'BUY' ? 'B' : 'S',
        price: t.price,
        qty: t.shares,
        pnlRmb: t.realizedPnl,
        label: t.side === 'BUY' ? '买入' : '卖出',
      });

      const isT0 =
        t.reason.includes('做T') ||
        t.reason.includes('T+0') ||
        t.reason.includes('正T') ||
        t.reason.includes('接回') ||
        t.reason.includes('高抛');
      if (isT0) t0Count++;

      if (t.realizedPnl !== null) {
        closedCount++;
        sumClosePnl += t.realizedPnl;
        realizedByDate.set(t.date, (realizedByDate.get(t.date) ?? 0) + t.realizedPnl);
        if (isT0) t0RealizedRmb += t.realizedPnl;
        if (t.realizedPnl > 0) {
          winCount++;
          grossWin += t.realizedPnl;
        } else {
          grossLoss += Math.abs(t.realizedPnl);
        }
        if (t.reason.includes('止损') || t.reason.includes('斩仓')) stopLossCount++;
        if (t.reason.includes('移动止盈') || t.reason.includes('止盈')) trailingWinCount++;

        const sPrev = symbolPnlTotals.get(t.tsCode) ?? {
          symbol: t.tsCode,
          name: t.name,
          totalPnlRmb: 0,
        };
        sPrev.totalPnlRmb += t.realizedPnl;
        symbolPnlTotals.set(t.tsCode, sPrev);
      }

      if (!heldSet.has(t.tsCode)) {
        const cur = clearedMap.get(t.tsCode) ?? {
          symbol: t.tsCode,
          name: t.name,
          currency: 'CNY' as ClearedCurrency,
          assetType: t.assetType,
          entryDate: null,
          entryTime: null,
          entryNotionalSum: 0,
          entryQtySum: 0,
          exitDate: '',
          exitTime: '',
          exitSide: 'LONG' as const,
          exitPrice: 0,
          exitQty: 0,
          totalRealizedPnlRmb: 0,
          tradeCount: 0,
          closeCount: 0,
          exitReason: '',
        };
        cur.tradeCount++;
        if (t.side === 'BUY' || t.side === 'SHORT_OPEN') {
          if (t.price > 0 && t.shares > 0) {
            cur.entryNotionalSum += t.price * t.shares;
            cur.entryQtySum += t.shares;
          }
          if (!cur.entryTime || t.time < cur.entryTime) {
            cur.entryTime = t.time;
            cur.entryDate = t.date;
          }
        } else if (t.side === 'SELL' || t.side === 'COVER_SHORT') {
          cur.closeCount++;
          cur.totalRealizedPnlRmb += t.realizedPnl ?? 0;
          if (!cur.exitTime || t.time >= cur.exitTime) {
            cur.exitTime = t.time;
            cur.exitDate = t.date;
            cur.exitSide = t.side === 'COVER_SHORT' ? 'SHORT' : 'LONG';
            cur.exitPrice = t.price;
            cur.exitQty = t.shares;
            cur.exitReason = t.reason;
          }
        }
        clearedMap.set(t.tsCode, cur);
      }
    }
  } else if (market !== 'A' && globalSummary) {
    const heldSet = new Set(globalSummary.positions.map((p) => p.symbol));
    for (const p of globalSummary.positions) {
      const prev = symbolPnlTotals.get(p.symbol) ?? {
        symbol: p.symbol,
        name: p.name,
        totalPnlRmb: 0,
      };
      prev.totalPnlRmb += p.unrealizedPnlRmb;
      symbolPnlTotals.set(p.symbol, prev);
    }

    for (const t of globalSummary.trades) {
      tradesCountByDate.set(t.date, (tradesCountByDate.get(t.date) ?? 0) + 1);
      if (!bsMarkersBySymbol[t.symbol]) bsMarkersBySymbol[t.symbol] = [];
      const isBuyMarker = t.side === 'BUY_LONG' || t.side === 'COVER_SHORT';
      bsMarkersBySymbol[t.symbol].push({
        id: t.id,
        date: t.date,
        time: t.time,
        side: isBuyMarker ? 'B' : 'S',
        price: t.price,
        qty: t.qty,
        pnlRmb: t.realizedPnlRmb,
        label:
          t.side === 'BUY_LONG'
            ? '开多/加多'
            : t.side === 'SHORT_OPEN'
              ? '开空/加空'
              : t.side === 'COVER_SHORT'
                ? '平空买回'
                : t.side === 'SELL_LONG'
                  ? '平多卖出'
                  : '强制平仓',
      });

      const isT0 =
        t.reason.includes('做T') ||
        t.reason.includes('T+0') ||
        t.reason.includes('正T') ||
        t.reason.includes('接回') ||
        t.reason.includes('高抛');
      if (isT0) t0Count++;

      if (t.realizedPnlRmb !== null) {
        closedCount++;
        sumClosePnl += t.realizedPnlRmb;
        realizedByDate.set(t.date, (realizedByDate.get(t.date) ?? 0) + t.realizedPnlRmb);
        if (isT0) t0RealizedRmb += t.realizedPnlRmb;
        if (t.realizedPnlRmb > 0) {
          winCount++;
          grossWin += t.realizedPnlRmb;
        } else {
          grossLoss += Math.abs(t.realizedPnlRmb);
        }
        if (t.reason.includes('止损') || t.reason.includes('斩仓') || t.side === 'LIQUIDATE') {
          stopLossCount++;
        }
        if (t.reason.includes('移动止盈') || t.reason.includes('止盈')) {
          trailingWinCount++;
        }

        const sPrev = symbolPnlTotals.get(t.symbol) ?? {
          symbol: t.symbol,
          name: t.name,
          totalPnlRmb: 0,
        };
        sPrev.totalPnlRmb += t.realizedPnlRmb;
        symbolPnlTotals.set(t.symbol, sPrev);
      }

      if (!heldSet.has(t.symbol)) {
        const cur = clearedMap.get(t.symbol) ?? {
          symbol: t.symbol,
          name: t.name,
          currency: t.currency,
          entryDate: null,
          entryTime: null,
          entryNotionalSum: 0,
          entryQtySum: 0,
          exitDate: '',
          exitTime: '',
          exitSide: t.positionSide,
          exitPrice: 0,
          exitQty: 0,
          totalRealizedPnlRmb: 0,
          tradeCount: 0,
          closeCount: 0,
          exitReason: '',
        };
        cur.tradeCount++;
        if (t.side === 'BUY_LONG' || t.side === 'SHORT_OPEN') {
          if (t.price > 0 && t.qty > 0) {
            cur.entryNotionalSum += t.price * t.qty;
            cur.entryQtySum += t.qty;
          }
          if (!cur.entryTime || t.time < cur.entryTime) {
            cur.entryTime = t.time;
            cur.entryDate = t.date;
          }
        }
        if (t.realizedPnlRmb !== null) {
          cur.closeCount++;
          cur.totalRealizedPnlRmb += t.realizedPnlRmb;
          if (!cur.exitTime || t.time >= cur.exitTime) {
            cur.exitTime = t.time;
            cur.exitDate = t.date;
            cur.exitSide = t.positionSide;
            cur.exitPrice = t.price;
            cur.exitQty = t.qty;
            cur.exitReason = t.reason;
          }
        }
        clearedMap.set(t.symbol, cur);
      }
    }
  }

  const clearedItems: ClearedTrackItem[] = [];
  let clearedEscapeCount = 0;
  let clearedMissedCount = 0;

  for (const row of clearedMap.values()) {
    if (row.closeCount === 0 || row.exitPrice <= 0) continue;
    const currentPrice = lookupPrice(row.symbol);
    const fxRate =
      row.currency === 'CNY'
        ? 1
        : fx && fx.fxLive
          ? getFxToCny(row.currency, fx)
          : DEFAULT_FX_MAP[row.currency];
    const evalRes = evaluatePostExit({
      exitSide: row.exitSide,
      exitPrice: row.exitPrice,
      currentPrice,
      exitQty: row.exitQty,
      fxToCny: fxRate,
    });
    if (evalRes.verdict === 'GOOD_ESCAPE') clearedEscapeCount++;
    if (evalRes.verdict === 'MISSED_RALLY') clearedMissedCount++;

    const entryPrice =
      row.entryQtySum > 0 && row.entryNotionalSum > 0
        ? Number((row.entryNotionalSum / row.entryQtySum).toPrecision(6))
        : null;
    const exitMonth =
      (row.exitDate && row.exitDate.length >= 7
        ? row.exitDate.slice(0, 7)
        : row.exitTime && row.exitTime.length >= 7
          ? row.exitTime.slice(0, 7)
          : '未知月份');
    const postExitDiffPrice =
      currentPrice !== null && currentPrice > 0 && row.exitPrice > 0
        ? Number((currentPrice - row.exitPrice).toPrecision(5))
        : null;

    clearedItems.push({
      symbol: row.symbol,
      name: row.name,
      market,
      currency: row.currency,
      assetType: row.assetType,
      entryDate: row.entryDate,
      entryTime: row.entryTime,
      entryPrice,
      exitMonth,
      exitDate: row.exitDate,
      exitTime: row.exitTime,
      exitSide: row.exitSide,
      exitPrice: row.exitPrice,
      exitQty: row.exitQty,
      totalRealizedPnlRmb: row.totalRealizedPnlRmb,
      tradeCount: row.tradeCount,
      closeCount: row.closeCount,
      exitReason: row.exitReason,
      currentPrice,
      postExitDiffPrice,
      postExitMovePct: evalRes.postExitMovePct,
      verdict: evalRes.verdict,
      verdictLabel: evalRes.verdictLabel,
      opportunityRmb: evalRes.opportunityRmb,
    });
  }
  clearedItems.sort((a, b) => (a.exitTime < b.exitTime ? 1 : -1));

  // Build daily equity calendar heatmap
  const dailyCalendar: DailyCalendarCell[] = [];
  const curve =
    market === 'A' ? summaryA?.equityCurve ?? [] : globalSummary?.equityCurve ?? [];
  const initCap =
    market === 'A'
      ? summaryA?.initialCapital ?? 1_000_000
      : globalSummary?.initialCapitalRmb ?? 1_000_000;

  if (curve.length > 0) {
    for (let i = 0; i < curve.length; i++) {
      const pt = curve[i];
      const prevEq = i > 0 ? curve[i - 1].totalAssets : initCap;
      const pnlRmb = pt.totalAssets - prevEq;
      const retPct = prevEq > 0 ? (pnlRmb / prevEq) * 100 : 0;
      dailyCalendar.push({
        date: pt.date,
        pnlRmb: Number(pnlRmb.toFixed(2)),
        returnPct: Number(retPct.toFixed(2)),
        tradesCount: tradesCountByDate.get(pt.date) ?? 0,
        equityRmb: pt.totalAssets,
      });
    }
  } else {
    // Fallback strictly to real closed trade dates if equity curve hasn't logged yet
    const dates = [...new Set([...tradesCountByDate.keys(), ...realizedByDate.keys()])].sort();
    for (const d of dates) {
      const rPnl = realizedByDate.get(d) ?? 0;
      dailyCalendar.push({
        date: d,
        pnlRmb: Number(rPnl.toFixed(2)),
        returnPct: initCap > 0 ? Number(((rPnl / initCap) * 100).toFixed(2)) : 0,
        tradesCount: tradesCountByDate.get(d) ?? 0,
        equityRmb: initCap + rPnl,
      });
    }
  }

  const symArr = [...symbolPnlTotals.values()];
  const bestSymbol =
    symArr.length > 0 ? [...symArr].sort((a, b) => b.totalPnlRmb - a.totalPnlRmb)[0] : null;
  const worstSymbol =
    symArr.length > 0 ? [...symArr].sort((a, b) => a.totalPnlRmb - b.totalPnlRmb)[0] : null;

  return {
    market,
    t0Count,
    t0RealizedRmb: Number(t0RealizedRmb.toFixed(2)),
    stopLossCount,
    trailingWinCount,
    closedCount,
    winCount,
    winRatePct: closedCount > 0 ? Number(((winCount / closedCount) * 100).toFixed(1)) : null,
    profitFactor:
      closedCount > 0
        ? grossLoss > 0
          ? Number((grossWin / grossLoss).toFixed(2))
          : grossWin > 0
            ? 9.99
            : 0
        : null,
    avgPnlPerCloseRmb: closedCount > 0 ? Number((sumClosePnl / closedCount).toFixed(2)) : null,
    bestSymbol,
    worstSymbol,
    clearedEscapeCount,
    clearedMissedCount,
    clearedItems,
    dailyCalendar: dailyCalendar.slice(-30),
    bsMarkersBySymbol,
  };
}
