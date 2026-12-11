'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Filter,
  Repeat,
  ScrollText,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  ALL_MARKET_TABS,
  GLOBAL_MARKET_IDS,
  GLOBAL_MARKET_META,
  type AllMarketTabId,
} from '@/lib/global-markets';
import type {
  GlobalMarketFeedBundle,
  GlobalPaperStoreSummary,
} from '@/lib/global-paper-types';
import type { PaperAccountSummary, StrategySleeveId } from '@/lib/paper-types';
import {
  calcTradeRMultiple,
  computeCrossMarketRiskSummary,
  runBlackSwanStressTest,
  summarizeRMultiples,
  type BlackSwanShockConfig,
  type RiskExposurePosition,
} from '@/lib/quant-guardrails';
import {
  buildRoundTripTrades,
  summarizeRoundTrips,
  summarizeRoundTripTca,
  type RoundTripTrade,
} from '@/lib/round-trip-analytics';
import { buildBillAttribution } from '@/lib/ths-analytics';
import PnlCalendarHeatmap from './PnlCalendarHeatmap';
import {
  QuantChartCanvas,
  QuantEquityChartCanvas,
  type ChartExecutionMarker,
  type KlineBarInput,
} from './QuantChartCanvas';

interface OmsBlotterWorkspaceProps {
  summaryA: PaperAccountSummary | null;
  globalSummaries: GlobalPaperStoreSummary | null;
  globalFeeds: GlobalMarketFeedBundle | null;
  defaultMarket: AllMarketTabId;
}

interface UnifiedFillRow {
  id: string;
  market: AllMarketTabId;
  time: string;
  date: string;
  symbol: string;
  name: string;
  actor: 'AI' | 'MANUAL';
  strategyId: StrategySleeveId;
  side: string;
  orderType: string;
  qtyLabel: string;
  price: number;
  slippageBps: number;
  feeRmb: number;
  holdMinutes: number | null;
  mfePct: number | null;
  maePct: number | null;
  realizedPnlRmb: number | null;
  rMultiple: number | null;
  rEstimated: boolean;
  reason: string;
}

interface AuditLogEntry {
  timestamp: string;
  event: string;
  market: string;
  actor: string;
  symbol?: string;
  side?: string;
  orderType?: string;
  notionalRmb?: number;
  price?: number;
  gateVerdict?: string;
  lossAtStopRmb?: number;
  reason?: string;
  /** 旧版 `trade-audit.jsonl` 的归档记录（无哈希链） */
  legacy?: boolean;
}

const SLEEVE_LABELS: Record<StrategySleeveId, string> = {
  trend_cta: '趋势CTA',
  breakout_momentum: '动量突破',
  mean_reversion: '均值做T',
  stealth_event: '事件潜伏',
  carry_basis: '费率套利',
  stat_arb_pairs: '配对StatArb',
  manual: '手工委托',
};

function fmtSignedRmb(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1e8) return `${sign}¥${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 100_000) return `${sign}¥${(abs / 10_000).toFixed(2)}万`;
  return `${sign}¥${Math.round(abs).toLocaleString('zh-CN')}`;
}

function fmtClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

function fmtSmartPx(val: number): string {
  const abs = Math.abs(val);
  if (abs === 0) return '0.00';
  if (abs < 0.001) return val.toFixed(7);
  if (abs < 0.1) return val.toFixed(5);
  if (abs < 10) return val.toFixed(3);
  return val.toFixed(2);
}

export default function OmsBlotterWorkspace({
  summaryA,
  globalSummaries,
  globalFeeds,
  defaultMarket,
}: OmsBlotterWorkspaceProps) {
  const [marketFilter, setMarketFilter] = useState<'ALL' | AllMarketTabId>('ALL');
  const [actorFilter, setActorFilter] = useState<'ALL' | 'AI' | 'MANUAL'>('ALL');
  const [sleeveFilter, setSleeveFilter] = useState<'ALL' | StrategySleeveId>('ALL');
  const [query, setQuery] = useState('');
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<'roundtrips' | 'executions' | 'attribution' | 'risk'>('roundtrips');
  const [replayTrade, setReplayTrade] = useState<RoundTripTrade | null>(null);
  const [replayBars, setReplayBars] = useState<KlineBarInput[]>([]);
  const [replayLoading, setReplayLoading] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditEventFilter, setAuditEventFilter] = useState<
    'ALL' | 'ORDER_FILLED' | 'ORDER_REJECTED' | 'ORDER_DUPLICATE'
  >('ALL');

  useEffect(() => {
    if (!replayTrade) return;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      setReplayLoading(true);
      setReplayBars([]);
    });
    fetch(
      `/api/market/kline?market=${encodeURIComponent(replayTrade.market)}&symbol=${encodeURIComponent(replayTrade.symbol)}&tf=1d`,
      { signal: AbortSignal.timeout(8_000) }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json && Array.isArray(json.bars)) {
          setReplayBars(json.bars as KlineBarInput[]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setReplayLoading(false);
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [replayTrade]);

  useEffect(() => {
    if (viewTab !== 'risk') return;
    let cancelled = false;
    const raf = requestAnimationFrame(() => setAuditLoading(true));
    fetch('/api/paper/audit?limit=80', { signal: AbortSignal.timeout(8_000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json && Array.isArray(json.logs)) {
          setAuditLogs(json.logs as AuditLogEntry[]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [viewTab]);

  // Market used for Attribution / Calendar / K-Line B/S view
  const focusedMarket: AllMarketTabId =
    marketFilter === 'ALL' ? defaultMarket : marketFilter;

  const allUnifiedFills: UnifiedFillRow[] = useMemo(() => {
    const out: UnifiedFillRow[] = [];
    for (const t of summaryA?.trades ?? []) {
      const rInfo = calcTradeRMultiple({
        realizedPnlRmb: t.realizedPnl,
        notionalRmb: t.amount,
        initialRiskRmb: t.initialRiskRmb,
      });
      out.push({
        id: t.id,
        market: 'A',
        time: t.time,
        date: t.date,
        symbol: t.tsCode,
        name: t.name,
        actor: t.actor ?? 'AI',
        strategyId: t.strategyId ?? 'trend_cta',
        side: t.side,
        orderType: t.orderType ?? 'MARKET',
        qtyLabel: `${t.shares}股`,
        price: t.price,
        slippageBps: t.slippageBps ?? 2,
        feeRmb: Number((t.fee + t.stampDuty).toFixed(2)),
        holdMinutes: t.holdMinutes ?? null,
        mfePct: t.mfePct ?? null,
        maePct: t.maePct ?? null,
        realizedPnlRmb: t.realizedPnl,
        rMultiple: t.rMultiple ?? rInfo.rMultiple,
        rEstimated: t.rMultiple == null && rInfo.estimated,
        reason: t.reason,
      });
    }
    for (const m of GLOBAL_MARKET_IDS) {
      const acc = globalSummaries?.[m];
      for (const t of acc?.trades ?? []) {
        const rInfo = calcTradeRMultiple({
          realizedPnlRmb: t.realizedPnlRmb,
          notionalRmb: t.notionalRmb,
          initialRiskRmb: t.initialRiskRmb,
        });
        out.push({
          id: t.id,
          market: m,
          time: t.time,
          date: t.date,
          symbol: t.symbol,
          name: t.name,
          actor: t.actor ?? 'AI',
          strategyId: t.strategyId ?? 'trend_cta',
          side: `${t.side} (${t.leverage}x)`,
          orderType: t.orderType ?? 'MARKET',
          qtyLabel: `${t.qty}`,
          price: t.price,
          slippageBps: t.slippageBps ?? 2,
          feeRmb: Number(t.feeRmb.toFixed(2)),
          holdMinutes: t.holdMinutes ?? null,
          mfePct: t.mfePct ?? null,
          maePct: t.maePct ?? null,
          realizedPnlRmb: t.realizedPnlRmb,
          rMultiple: t.rMultiple ?? rInfo.rMultiple,
          rEstimated: t.rMultiple == null && rInfo.estimated,
          reason: t.reason,
        });
      }
    }
    return out.sort((a, b) => b.time.localeCompare(a.time));
  }, [summaryA, globalSummaries]);

  const filteredFills = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allUnifiedFills.filter((f) => {
      if (marketFilter !== 'ALL' && f.market !== marketFilter) return false;
      if (actorFilter !== 'ALL' && f.actor !== actorFilter) return false;
      if (sleeveFilter !== 'ALL' && f.strategyId !== sleeveFilter) return false;
      if (selectedCalendarDate && f.date.slice(0, 10) !== selectedCalendarDate) return false;
      if (q) {
        return (
          f.symbol.toLowerCase().includes(q) ||
          f.name.toLowerCase().includes(q) ||
          f.reason.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [allUnifiedFills, marketFilter, actorFilter, sleeveFilter, selectedCalendarDate, query]);

  const stats = useMemo(() => {
    const closed = filteredFills.filter((f) => f.realizedPnlRmb !== null);
    let winCount = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let totalRealized = 0;
    let totalFees = 0;
    let holdSum = 0;
    let holdCnt = 0;
    for (const f of filteredFills) {
      totalFees += f.feeRmb;
      if (f.realizedPnlRmb !== null) {
        totalRealized += f.realizedPnlRmb;
        if (f.realizedPnlRmb > 0) {
          winCount += 1;
          grossWin += f.realizedPnlRmb;
        } else if (f.realizedPnlRmb < 0) {
          grossLoss += Math.abs(f.realizedPnlRmb);
        }
        if (typeof f.holdMinutes === 'number') {
          holdSum += f.holdMinutes;
          holdCnt += 1;
        }
      }
    }
    const winRatePct = closed.length > 0 ? (winCount / closed.length) * 100 : null;
    const profitFactor =
      grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : null;
    const avgHoldMins = holdCnt > 0 ? Math.round(holdSum / holdCnt) : null;
    const rValues = closed
      .map((f) => f.rMultiple)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const rSummary = summarizeRMultiples(rValues);
    return {
      totalFills: filteredFills.length,
      closedCount: closed.length,
      winRatePct,
      profitFactor,
      totalRealized,
      totalFees,
      avgHoldMins,
      rSummary,
    };
  }, [filteredFills]);

  const allRoundTrips = useMemo(
    () => buildRoundTripTrades(summaryA, globalSummaries),
    [summaryA, globalSummaries]
  );

  const filteredRoundTrips = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRoundTrips.filter((r) => {
      if (marketFilter !== 'ALL' && r.market !== marketFilter) return false;
      if (actorFilter !== 'ALL' && r.actor !== actorFilter) return false;
      if (sleeveFilter !== 'ALL' && r.strategyId !== sleeveFilter) return false;
      if (selectedCalendarDate && !r.exitTime.startsWith(selectedCalendarDate)) return false;
      if (
        q &&
        !r.symbol.toLowerCase().includes(q) &&
        !r.name.toLowerCase().includes(q) &&
        !r.entryReason.toLowerCase().includes(q) &&
        !r.exitReason.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allRoundTrips, marketFilter, actorFilter, sleeveFilter, selectedCalendarDate, query]);

  const roundTripSummary = useMemo(
    () => summarizeRoundTrips(filteredRoundTrips),
    [filteredRoundTrips]
  );

  const tcaSummary = useMemo(
    () => summarizeRoundTripTca(filteredRoundTrips),
    [filteredRoundTrips]
  );

  const [blackSwanShock, setBlackSwanShock] = useState<BlackSwanShockConfig>({
    label: '经典黑天鹅暴跌',
    equityShockPct: -10,
    cryptoShockPct: -25,
    futShockPct: -8,
    fxForeignShockPct: 1.5,
  });

  const { portfolioRiskReport, blackSwanResult } = useMemo(() => {
    const positions: RiskExposurePosition[] = [];
    const marketEquitiesRmb: { market: string; equityRmb: number }[] = [];
    let totalEquityRmb = 0;
    const includeA = marketFilter === 'ALL' || marketFilter === 'A';
    const curvesByMarket: {
      market: string;
      initialCapitalRmb: number;
      points: { date: string; totalAssets: number }[];
    }[] = [];

    if (includeA && summaryA) {
      totalEquityRmb += summaryA.totalAssets;
      marketEquitiesRmb.push({ market: 'A', equityRmb: summaryA.totalAssets });
      curvesByMarket.push({
        market: 'A',
        initialCapitalRmb: summaryA.initialCapital,
        points: summaryA.equityCurve,
      });
      for (const p of summaryA.positions) {
        const notional = p.shares * p.lastPrice;
        positions.push({
          market: 'A',
          symbol: p.tsCode,
          name: p.name,
          side: 'LONG',
          notionalRmb: notional,
          marginRmb: notional,
          leverage: 1,
          currency: 'CNY',
          lastPrice: p.lastPrice,
          liquidationPrice: null,
        });
      }
    }
    for (const m of GLOBAL_MARKET_IDS) {
      if (marketFilter !== 'ALL' && marketFilter !== m) continue;
      const acc = globalSummaries?.[m];
      if (!acc) continue;
      totalEquityRmb += acc.totalEquityRmb;
      marketEquitiesRmb.push({ market: m, equityRmb: acc.totalEquityRmb });
      curvesByMarket.push({
        market: m,
        initialCapitalRmb: acc.initialCapitalRmb,
        points: acc.equityCurve,
      });
      for (const p of acc.positions) {
        positions.push({
          market: m,
          symbol: p.symbol,
          name: p.name,
          side: p.side,
          notionalRmb: p.notionalRmb,
          marginRmb: p.marginUsedRmb,
          leverage: p.leverage,
          currency: p.currency,
          lastPrice: p.lastPrice,
          liquidationPrice: p.liquidationPrice,
          maintenanceMarginRate: p.maintenanceMarginRate,
        });
      }
    }
    const riskSummary = computeCrossMarketRiskSummary({
      curvesByMarket,
      positions,
      liveTotalEquityRmb: totalEquityRmb > 0 ? totalEquityRmb : 1_000_000,
    });
    const stressOut = runBlackSwanStressTest({
      marketEquitiesRmb,
      positions,
      shock: blackSwanShock,
    });
    return { portfolioRiskReport: riskSummary, blackSwanResult: stressOut };
  }, [marketFilter, summaryA, globalSummaries, blackSwanShock]);

  // Cleared tracking + K-line B/S attribution for focusedMarket
  const [selectedSymbol, setSelectedSymbol] = useState<string>('');
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [chartBars, setChartBars] = useState<KlineBarInput[]>([]);
  const [chartSymbol, setChartSymbol] = useState<string>('');
  const [chartLoading, setChartLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const raf = requestAnimationFrame(() => setChartLoading(true));
    fetch('/api/paper/cleared-track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({
        market: focusedMarket,
        symbolForChart: selectedSymbol || undefined,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json?.ok) {
          setLivePrices(json.livePrices ?? {});
          setChartSymbol(json.chartSymbol ?? '');
          setChartBars(Array.isArray(json.chartBars) ? json.chartBars : []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setChartLoading(false);
      });
    return () => {
      cancelAnimationFrame(raf);
      cancelled = true;
    };
  }, [focusedMarket, selectedSymbol]);

  const attribution = useMemo(
    () =>
      buildBillAttribution({
        market: focusedMarket,
        summaryA,
        globalSummary: focusedMarket === 'A' ? null : globalSummaries?.[focusedMarket] ?? null,
        globalAssets: focusedMarket === 'A' ? [] : globalFeeds?.assets[focusedMarket] ?? [],
        fx: globalFeeds?.fx ?? null,
        livePricesMap: livePrices,
      }),
    [focusedMarket, summaryA, globalSummaries, globalFeeds, livePrices]
  );

  const activeSym =
    selectedSymbol ||
    chartSymbol ||
    attribution.clearedItems[0]?.symbol ||
    Object.keys(attribution.bsMarkersBySymbol)[0] ||
    '';

  const clearedByMonth = useMemo(() => {
    const groups = new Map<
      string,
      {
        monthKey: string;
        monthLabel: string;
        items: typeof attribution.clearedItems;
        totalPnlRmb: number;
        escapeCount: number;
        missedCount: number;
      }
    >();
    for (const item of attribution.clearedItems) {
      const key = item.exitMonth || '未知月份';
      const existing = groups.get(key) ?? {
        monthKey: key,
        monthLabel: /^\d{4}-\d{2}$/.test(key)
          ? `${key.slice(0, 4)}年${Number(key.slice(5, 7))}月`
          : key,
        items: [],
        totalPnlRmb: 0,
        escapeCount: 0,
        missedCount: 0,
      };
      existing.items.push(item);
      existing.totalPnlRmb += item.totalRealizedPnlRmb;
      if (item.verdict === 'GOOD_ESCAPE') existing.escapeCount += 1;
      if (item.verdict === 'MISSED_RALLY') existing.missedCount += 1;
      groups.set(key, existing);
    }
    return Array.from(groups.values()).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }, [attribution]);

  const [collapsedMonths, setCollapsedMonths] = useState<Record<string, boolean>>({});
  const isMonthCollapsed = (monthKey: string, idx: number): boolean => {
    if (monthKey in collapsedMonths) return collapsedMonths[monthKey];
    return idx > 0; // 默认仅展开最新月份，历史月份自动折叠
  };
  const toggleMonthCollapse = (monthKey: string, idx: number) => {
    setCollapsedMonths((prev) => ({
      ...prev,
      [monthKey]: !(monthKey in prev ? prev[monthKey] : idx > 0),
    }));
  };
  const setAllMonthsCollapsed = (collapsed: boolean) => {
    const next: Record<string, boolean> = {};
    for (const g of clearedByMonth) next[g.monthKey] = collapsed;
    setCollapsedMonths(next);
  };
  const fmtShortDate = (d?: string | null) =>
    d && d.length >= 10 ? d.slice(5, 10) : d || '--';

  const bsMarkers: ChartExecutionMarker[] = useMemo(() => {
    const raw = attribution.bsMarkersBySymbol[activeSym] ?? [];
    return raw.map((m) => ({
      date: m.date,
      side: m.side,
      price: m.price,
      label: m.label,
    }));
  }, [attribution.bsMarkersBySymbol, activeSym]);

  const equityPoints = useMemo(() => {
    if (marketFilter === 'ALL') {
      const dateMap = new Map<string, number>();
      for (const pt of summaryA?.equityCurve ?? []) {
        dateMap.set(pt.date, (dateMap.get(pt.date) ?? 0) + pt.totalAssets);
      }
      for (const m of GLOBAL_MARKET_IDS) {
        for (const pt of globalSummaries?.[m]?.equityCurve ?? []) {
          dateMap.set(pt.date, (dateMap.get(pt.date) ?? 0) + pt.totalAssets);
        }
      }
      return [...dateMap.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, equity]) => ({ date, equity }));
    }
    const curve =
      focusedMarket === 'A'
        ? summaryA?.equityCurve ?? []
        : globalSummaries?.[focusedMarket]?.equityCurve ?? [];
    return curve.map((p) => ({ date: p.date, equity: p.totalAssets }));
  }, [marketFilter, focusedMarket, summaryA, globalSummaries]);

  const exportCsv = () => {
    const header = [
      'Date',
      'Time',
      'Market',
      'Symbol',
      'Name',
      'Actor',
      'Strategy',
      'Side',
      'OrderType',
      'Qty',
      'Price',
      'SlippageBps',
      'FeeRMB',
      'HoldMinutes',
      'MFE_Pct',
      'MAE_Pct',
      'RealizedPnlRMB',
      'Reason',
    ].join(',');
    const rows = filteredFills.map((f) =>
      [
        f.date,
        f.time,
        f.market,
        f.symbol,
        `"${f.name.replace(/"/g, '""')}"`,
        f.actor,
        f.strategyId,
        `"${f.side}"`,
        f.orderType,
        f.qtyLabel,
        f.price,
        f.slippageBps,
        f.feeRmb,
        f.holdMinutes ?? '',
        f.mfePct ?? '',
        f.maePct ?? '',
        f.realizedPnlRmb ?? '',
        `"${f.reason.replace(/"/g, '""')}"`,
      ].join(',')
    );
    const blob = new Blob([`\uFEFF${header}\n${rows.join('\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quant-oms-ledger-${marketFilter}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJsonBundle = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      marketFilter,
      stats,
      roundTrips: filteredRoundTrips,
      fills: filteredFills,
      riskReport: portfolioRiskReport,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quant-oms-bundle-${marketFilter}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="vfx-panel-enter space-y-3 text-[13px] tabular-nums">
      {/* Header & Clean Dual-Group Toolbar */}
      <div className="holo-glass flex flex-col gap-2.5 rounded-2xl px-4 py-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 items-center gap-2.5 overflow-x-auto">
          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
            <FileSpreadsheet className="h-4 w-4 shrink-0 text-sky-400" />
            <h2 className="whitespace-nowrap text-sm font-bold text-white">账单复盘 · K线回溯 · 压力体检</h2>
          </div>
          <div className="flex shrink-0 flex-nowrap gap-1 rounded-xl border border-white/[0.08] bg-[#090d14] p-1 text-xs">
            <button
              type="button"
              onClick={() => setMarketFilter('ALL')}
              className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-3 font-semibold transition ${
                marketFilter === 'ALL'
                  ? 'bg-sky-500/25 text-white ring-1 ring-sky-400/45'
                  : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              全8池汇总
            </button>
            {ALL_MARKET_TABS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMarketFilter(m)}
                className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-2.5 font-semibold transition ${
                  marketFilter === m
                    ? 'bg-sky-500/25 text-white ring-1 ring-sky-400/45'
                    : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                {m === 'A' ? 'A股' : GLOBAL_MARKET_META[m].shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="flex min-w-0 max-w-full flex-nowrap items-center gap-2 overflow-x-auto lg:shrink-0">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜代码/理由..."
              className="h-8 w-40 rounded-lg border border-white/[0.1] bg-[#090d14] pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <select
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value as 'ALL' | 'AI' | 'MANUAL')}
            className="h-8 cursor-pointer rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 text-xs text-slate-200 focus:outline-none"
          >
            <option value="ALL">全部来源</option>
            <option value="AI">仅 AI 自动</option>
            <option value="MANUAL">仅人工委托</option>
          </select>

          <select
            value={sleeveFilter}
            onChange={(e) => setSleeveFilter(e.target.value as 'ALL' | StrategySleeveId)}
            className="h-8 cursor-pointer rounded-lg border border-white/[0.1] bg-[#090d14] px-2.5 text-xs text-slate-200 focus:outline-none"
          >
            <option value="ALL">全部策略簇</option>
            <option value="trend_cta">趋势跟踪 CTA</option>
            <option value="breakout_momentum">动量突破</option>
            <option value="mean_reversion">均值回归做 T</option>
            <option value="stealth_event">暗盘事件潜伏</option>
            <option value="carry_basis">费率基差套利</option>
            <option value="stat_arb_pairs">配对 StatArb</option>
            <option value="manual">手工委托席位</option>
          </select>

          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-white/[0.12] bg-[#131924] px-3 text-xs font-semibold text-slate-200 hover:border-sky-400/50"
          >
            <Download className="h-3.5 w-3.5 text-sky-300" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={exportJsonBundle}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-white/[0.12] bg-[#131924] px-3 text-xs font-semibold text-slate-200 hover:border-amber-400/50"
          >
            <Download className="h-3.5 w-3.5 text-amber-300" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {/* Unified 4-Card Nano Banana Vault KPI Strip + 12-Week Interactive PnL Calendar */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <div className="nb-vault-panel rounded-2xl px-4 py-3">
          <div className="text-xs text-slate-400">已实现净盈亏 ({stats.closedCount} 笔平仓)</div>
          <div
            className={`mt-1 font-mono text-2xl font-black ${
              stats.totalRealized >= 0 ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {fmtSignedRmb(stats.totalRealized)}
          </div>
        </div>
        <div className="nb-vault-panel rounded-2xl px-4 py-3">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>平仓胜率</span>
            <span className="font-mono text-xs text-slate-400">
              盈 {stats.winRatePct !== null ? `${stats.winRatePct.toFixed(0)}%` : '--'}
            </span>
          </div>
          <div className="mt-1 font-mono text-2xl font-black text-white">
            {stats.winRatePct !== null ? `${stats.winRatePct.toFixed(1)}%` : '--'}
          </div>
          {stats.winRatePct !== null && (
            <div className="nb-score-track mt-1.5">
              <div
                className={`nb-score-fill ${
                  stats.winRatePct >= 50 ? 'bg-red-400' : 'bg-emerald-400'
                }`}
                style={{ width: `${Math.max(4, Math.min(100, stats.winRatePct))}%` }}
              />
            </div>
          )}
        </div>
        <div className="nb-vault-panel rounded-2xl px-4 py-3">
          <div className="text-xs text-slate-400">盈亏因子 / 单笔期望</div>
          <div className="mt-1 flex items-baseline gap-2 font-mono">
            <strong className="text-2xl font-black text-sky-300">
              {stats.profitFactor !== null ? stats.profitFactor.toFixed(2) : '--'}
            </strong>
            {stats.rSummary.expectancyR !== null && (
              <span
                className={`text-xs font-bold ${
                  stats.rSummary.expectancyR >= 0 ? 'text-red-400' : 'text-emerald-400'
                }`}
              >
                {stats.rSummary.expectancyR >= 0 ? '+' : ''}
                {stats.rSummary.expectancyR.toFixed(2)}R
              </span>
            )}
          </div>
        </div>
        <div className="nb-vault-panel rounded-2xl px-4 py-3">
          <div className="text-xs text-slate-400">平均持仓 · 累计税费</div>
          <div className="mt-1 flex items-baseline gap-2 font-mono">
            <strong className="text-xl font-black text-slate-100">
              {stats.avgHoldMins !== null ? `${stats.avgHoldMins}分` : '--'}
            </strong>
            <span className="text-xs text-amber-300">
              ¥{Math.round(stats.totalFees).toLocaleString('zh-CN')}
            </span>
          </div>
        </div>
      </div>

      {/* Unified Performance Stage: 12-Week Interactive PnL Calendar (Left) + Net Equity Curve (Right) */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div className="xl:col-span-6">
          <PnlCalendarHeatmap
            fills={allUnifiedFills.filter((f) => marketFilter === 'ALL' || f.market === marketFilter)}
            selectedDate={selectedCalendarDate}
            onSelectDate={(d) => setSelectedCalendarDate(d)}
          />
        </div>
        <div className="v5-hud-panel flex flex-col justify-between rounded-2xl p-3.5 xl:col-span-6">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-bold text-white">
              绩效净值成长曲线 ({marketFilter === 'ALL' ? '8池合并总资产' : focusedMarket})
            </span>
            <span className="font-mono text-[13px] text-slate-400">
              {selectedCalendarDate ? `已联动筛选 ${selectedCalendarDate}` : `共 ${equityPoints.length} 个净值采样`}
            </span>
          </div>
          <QuantEquityChartCanvas
            points={equityPoints}
            height={165}
            primaryLabel={marketFilter === 'ALL' ? '8池联合净值' : `${focusedMarket}净值`}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 max-w-full flex-nowrap overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0b0f17] p-1 text-xs">
          <button
            type="button"
            onClick={() => setViewTab('roundtrips')}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 font-semibold transition ${
              viewTab === 'roundtrips' ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Repeat className="h-3.5 w-3.5 shrink-0" />
            <span>回合复盘 ({filteredRoundTrips.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab('executions')}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 font-semibold transition ${
              viewTab === 'executions' ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Filter className="h-3.5 w-3.5 shrink-0" />
            <span>成交流水 ({filteredFills.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab('attribution')}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 font-semibold transition ${
              viewTab === 'attribution' ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <CandlestickChart className="h-3.5 w-3.5 shrink-0" />
            <span>清仓追踪 ({focusedMarket})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab('risk')}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 font-semibold transition ${
              viewTab === 'risk' ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>风险与压力测试</span>
          </button>
        </div>
        {viewTab === 'roundtrips' && (
          <span className="font-mono text-[13px] text-slate-400">
            点击任意回合弹出 B/S 复盘 K 线 · MFE 抓肉效率{' '}
            <strong className="text-sky-300">
              {roundTripSummary.avgCaptureEfficiencyPct !== null
                ? `${roundTripSummary.avgCaptureEfficiencyPct}%`
                : '--'}
            </strong>
          </span>
        )}
      </div>

      {/* View 0: Institutional Round-Trip Trade Blotter */}
      {viewTab === 'roundtrips' && (
        <div className="space-y-2.5">
          {/* R-Multiple Distribution & Strategy Sleeve Matrix */}
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
            <div className="hud-frame rounded-xl border p-3 lg:col-span-5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-bold text-white">R 倍数收益分布</span>
                <span className="font-mono text-[13px] text-slate-400">
                  成本磨损 ¥{Math.round(roundTripSummary.totalFeeRmb + roundTripSummary.totalSlippageCostRmb).toLocaleString('zh-CN')}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                {(() => {
                  const maxCnt = Math.max(1, ...roundTripSummary.rBuckets.map((b) => b.count));
                  return roundTripSummary.rBuckets.map((b) => (
                    <div key={b.label} className="flex flex-col items-center gap-1">
                      <span className="font-mono text-xs font-bold text-slate-200">
                        {b.count}
                      </span>
                      <div className="flex h-14 w-full items-end rounded bg-[#080c13] p-1">
                        <div
                          className={`vfx-bar-fill w-full rounded-sm ${
                            b.tone === 'win' ? 'bg-red-500/80' : 'bg-emerald-500/75'
                          }`}
                          style={{
                            height: `${b.count > 0 ? Math.max(14, (b.count / maxCnt) * 100) : 4}%`,
                          }}
                        />
                      </div>
                      <span className="font-mono text-xs text-slate-400">{b.label}</span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            <div className="hud-frame rounded-xl border p-3 lg:col-span-7">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-bold text-white">策略簇回合绩效矩阵</span>
                <span className="font-mono text-[13px] text-slate-400">
                  赔率 {roundTripSummary.payoffRatio !== null ? `${roundTripSummary.payoffRatio}:1` : '--'}
                </span>
              </div>
              {roundTripSummary.sleeveMatrix.length === 0 ? (
                <div className="flex h-20 items-center justify-center text-xs text-slate-500">
                  暂无已平仓回合，成交平仓后自动汇总各策略簇胜率与盈亏因子
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {roundTripSummary.sleeveMatrix.slice(0, 6).map((s) => (
                    <div
                      key={s.strategyId}
                      className="rounded-lg border border-white/[0.07] bg-[#080c13] px-2.5 py-1.5 text-[13px]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-200">
                          {SLEEVE_LABELS[s.strategyId]}
                        </span>
                        <span className="font-mono text-xs text-slate-400">{s.trades}回合</span>
                      </div>
                      <div
                        className={`mt-0.5 font-mono text-sm font-bold ${
                          s.netPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {fmtSignedRmb(s.netPnlRmb)}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between font-mono text-xs text-slate-400">
                        <span>胜率 {s.winRatePct}%</span>
                        <span>PF {s.profitFactor ?? '--'}</span>
                        <span>{s.avgR !== null ? `${s.avgR >= 0 ? '+' : ''}${s.avgR}R` : '--'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Round-Trip Table */}
          <div className="hud-frame h-[430px] overflow-auto rounded-xl border p-3">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#0b0f17] text-slate-400">
                <tr>
                  <th className="py-2 pr-2 font-semibold">平仓时间 · 市场</th>
                  <th className="py-2 font-semibold">标的 · 方向</th>
                  <th className="py-2 font-semibold">来源 · 策略</th>
                  <th className="py-2 text-right font-semibold">开仓 → 平仓价</th>
                  <th className="py-2 text-right font-semibold">持仓时长</th>
                  <th className="py-2 text-right font-semibold">MFE / MAE · 抓肉率</th>
                  <th className="py-2 text-right font-semibold">净盈亏 · R倍数</th>
                  <th className="py-2 pl-3 font-semibold">复盘操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredRoundTrips.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-16 text-center text-slate-400">
                      当前筛选条件下暂无完整平仓回合（开仓且平仓后自动配对生成）
                    </td>
                  </tr>
                ) : (
                  filteredRoundTrips.map((rt) => (
                    <tr
                      key={rt.id}
                      onClick={() => setReplayTrade(rt)}
                      className="cursor-pointer transition hover:bg-sky-500/[0.06]"
                    >
                      <td className="py-2 pr-2 font-mono text-slate-400">
                        <span className="mr-1.5 rounded bg-white/[0.07] px-1.5 py-0.5 text-xs font-bold text-slate-200">
                          {rt.market}
                        </span>
                        {rt.exitDate} {fmtClock(rt.exitTime)}
                      </td>
                      <td className="py-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-xs font-bold ${
                              rt.direction === 'LONG'
                                ? 'bg-sky-500/20 text-sky-200'
                                : 'bg-purple-500/20 text-purple-200'
                            }`}
                          >
                            {rt.direction === 'LONG' ? '多' : '空'}
                            {rt.leverage > 1 ? ` ${rt.leverage}x` : ''}
                          </span>
                          <span className="font-bold text-white">{rt.name}</span>
                          <span className="font-mono text-slate-400">{rt.symbol}</span>
                        </div>
                      </td>
                      <td className="py-2">
                        <span
                          className={`mr-1 rounded px-1 py-0.5 text-xs font-bold ${
                            rt.actor === 'MANUAL'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-indigo-500/20 text-indigo-200'
                          }`}
                        >
                          {rt.actor === 'MANUAL' ? '人工' : 'AI'}
                        </span>
                        <span className="text-slate-300">{SLEEVE_LABELS[rt.strategyId]}</span>
                      </td>
                      <td className="py-2 text-right font-mono">
                        <span className="text-slate-400">{fmtSmartPx(rt.entryPrice)}</span>
                        <span className="mx-1 text-slate-600">→</span>
                        <strong className="text-white">{fmtSmartPx(rt.exitPrice)}</strong>
                      </td>
                      <td className="py-2 text-right font-mono text-slate-300">
                        {rt.holdMinutes >= 60
                          ? `${(rt.holdMinutes / 60).toFixed(1)}h`
                          : `${rt.holdMinutes}m`}
                      </td>
                      <td className="py-2 text-right font-mono">
                        <span className="text-red-300">
                          {rt.mfePct !== null ? `+${rt.mfePct.toFixed(1)}%` : '--'}
                        </span>
                        {' / '}
                        <span className="text-emerald-300">
                          {rt.maePct !== null ? `${rt.maePct.toFixed(1)}%` : '--'}
                        </span>
                        {rt.captureEfficiencyPct !== null && (
                          <span className="ml-1.5 rounded bg-white/[0.06] px-1 py-0.5 text-xs text-sky-300">
                            {rt.captureEfficiencyPct}%
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2 text-right font-mono font-bold ${
                          rt.netPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        <div>{fmtSignedRmb(rt.netPnlRmb)}</div>
                        <div className="text-xs font-normal text-slate-400">
                          {rt.returnPct >= 0 ? '+' : ''}
                          {rt.returnPct.toFixed(1)}%
                          {rt.rMultiple !== null
                            ? ` · ${rt.rMultiple >= 0 ? '+' : ''}${rt.rMultiple.toFixed(2)}R`
                            : ''}
                        </div>
                      </td>
                      <td className="py-2 pl-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setReplayTrade(rt);
                          }}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25"
                        >
                          <CandlestickChart className="h-3.5 w-3.5" />
                          <span>K线复盘</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* View 1: Execution Blotter */}
      {viewTab === 'executions' && (
        <div className="hud-frame h-[540px] overflow-auto rounded-xl border p-3">
          <table className="w-full min-w-[960px] text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#0b0f17] text-slate-400">
              <tr>
                <th className="py-2 pr-2 font-semibold">时间 · 市场</th>
                <th className="py-2 font-semibold">标的</th>
                <th className="py-2 font-semibold">来源 · 策略簇</th>
                <th className="py-2 font-semibold">方向 · 类型</th>
                <th className="py-2 text-right font-semibold">数量 / 成交价</th>
                <th className="py-2 text-right font-semibold">滑点 / 费率</th>
                <th className="py-2 text-right font-semibold">持仓时长</th>
                <th className="py-2 text-right font-semibold">MFE / MAE</th>
                <th className="py-2 text-right font-semibold">R 倍数</th>
                <th className="py-2 text-right font-semibold">已实现净盈亏</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredFills.map((f) => (
                <tr key={f.id} className="hover:bg-white/[0.03]">
                  <td className="py-2 pr-2 font-mono text-slate-400">
                    <div>{f.date} {fmtClock(f.time)}</div>
                    <span className="rounded bg-slate-800 px-1 text-xs text-slate-300">
                      {f.market === 'A' ? 'A股' : GLOBAL_MARKET_META[f.market].shortLabel}
                    </span>
                  </td>
                  <td className="py-2">
                    <div className="font-bold text-white">{f.name}</div>
                    <div className="font-mono text-[13px] text-slate-400">{f.symbol}</div>
                  </td>
                  <td className="py-2">
                    <span
                      className={`mr-1 rounded px-1.5 py-0.5 text-xs font-bold ${
                        f.actor === 'MANUAL'
                          ? 'bg-amber-500/20 text-amber-200'
                          : 'bg-indigo-500/20 text-indigo-200'
                      }`}
                    >
                      {f.actor === 'MANUAL' ? '人工' : 'AI'}
                    </span>
                    <span className="text-slate-300">{SLEEVE_LABELS[f.strategyId]}</span>
                  </td>
                  <td className="py-2 font-mono">
                    <div className="text-slate-200">{f.side}</div>
                    <div className="text-xs text-slate-500">{f.orderType}</div>
                  </td>
                  <td className="py-2 text-right font-mono">
                    <div className="text-slate-200">{f.qtyLabel}</div>
                    <div className="font-bold text-white">{fmtSmartPx(f.price)}</div>
                  </td>
                  <td className="py-2 text-right font-mono text-slate-400">
                    <div>{f.slippageBps} bps</div>
                    <div>¥{f.feeRmb.toFixed(1)}</div>
                  </td>
                  <td className="py-2 text-right font-mono text-slate-300">
                    {f.holdMinutes !== null ? `${f.holdMinutes}m` : '--'}
                  </td>
                  <td className="py-2 text-right font-mono text-[13px]">
                    {f.mfePct !== null || f.maePct !== null ? (
                      <>
                        <span className="text-red-300">+{(f.mfePct ?? 0).toFixed(1)}%</span>
                        {' / '}
                        <span className="text-emerald-300">{(f.maePct ?? 0).toFixed(1)}%</span>
                      </>
                    ) : (
                      <span className="text-slate-500">--</span>
                    )}
                  </td>
                  <td
                    className={`py-2 text-right font-mono text-[13px] font-semibold ${
                      f.rMultiple === null
                        ? 'text-slate-500'
                        : f.rMultiple >= 0
                          ? 'text-red-300'
                          : 'text-emerald-300'
                    }`}
                    title={f.rEstimated ? '历史旧单按默认 5% 止损回退估算' : '按开仓止损风险精确计算'}
                  >
                    {f.rMultiple === null
                      ? '--'
                      : `${f.rMultiple >= 0 ? '+' : ''}${f.rMultiple.toFixed(2)}R${f.rEstimated ? '*' : ''}`}
                  </td>
                  <td
                    className={`py-2 text-right font-mono font-bold ${
                      f.realizedPnlRmb === null
                        ? 'text-slate-500'
                        : f.realizedPnlRmb >= 0
                          ? 'text-red-400'
                          : 'text-emerald-400'
                    }`}
                  >
                    {f.realizedPnlRmb === null ? '开仓' : fmtSignedRmb(f.realizedPnlRmb)}
                  </td>
                </tr>
              ))}
              {filteredFills.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-16 text-center text-slate-400">
                    当前筛选条件下暂无成交流水记录
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* View 2: K-Line B/S Markers & Cleared Exit Tracking */}
      {viewTab === 'attribution' && (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
          <div className="hud-frame flex h-[480px] flex-col rounded-xl border p-3 xl:col-span-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
              <div className="flex items-center gap-2">
                <span className="whitespace-nowrap text-xs font-bold text-white">
                  已清仓买卖点与卖后追踪 ({attribution.clearedItems.length})
                </span>
                <span className="whitespace-nowrap font-mono text-[13px] text-slate-400">
                  逃顶 {attribution.clearedEscapeCount} / 卖飞 {attribution.clearedMissedCount}
                </span>
              </div>
              {clearedByMonth.length > 1 && (
                <div className="flex shrink-0 items-center gap-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setAllMonthsCollapsed(false)}
                    className="cursor-pointer whitespace-nowrap rounded bg-white/[0.06] px-1.5 py-0.5 text-slate-300 hover:bg-white/[0.12]"
                  >
                    全部展开
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllMonthsCollapsed(true)}
                    className="cursor-pointer whitespace-nowrap rounded bg-white/[0.06] px-1.5 py-0.5 text-slate-300 hover:bg-white/[0.12]"
                  >
                    全部折叠
                  </button>
                </div>
              )}
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {clearedByMonth.map((group, gIdx) => {
                const collapsed = isMonthCollapsed(group.monthKey, gIdx);
                return (
                  <div
                    key={group.monthKey}
                    className="rounded-lg border border-white/[0.07] bg-[#080c13]"
                  >
                    <button
                      type="button"
                      onClick={() => toggleMonthCollapse(group.monthKey, gIdx)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left transition hover:bg-white/[0.04]"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                        )}
                        <span className="whitespace-nowrap text-xs font-bold text-slate-100">
                          {group.monthLabel}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-xs text-slate-300">
                          {group.items.length} 笔
                        </span>
                        <span className="hidden whitespace-nowrap font-mono text-xs text-slate-400 sm:inline">
                          逃顶{group.escapeCount} · 卖飞{group.missedCount}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 whitespace-nowrap font-mono text-[13px] font-bold ${
                          group.totalPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {fmtSignedRmb(group.totalPnlRmb)}
                      </span>
                    </button>

                    {!collapsed && (
                      <div className="space-y-1.5 border-t border-white/[0.06] p-1.5">
                        {group.items.map((cl) => {
                          const postMove = cl.postExitMovePct;
                          const postDiff = cl.postExitDiffPrice;
                          const isPostUp = postMove !== null && postMove > 0;
                          const isPostDown = postMove !== null && postMove < 0;
                          return (
                            <button
                              key={cl.symbol}
                              type="button"
                              onClick={() => setSelectedSymbol(cl.symbol)}
                              className={`w-full cursor-pointer rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                                activeSym === cl.symbol
                                  ? 'border-sky-400/60 bg-sky-500/15'
                                  : 'border-white/[0.06] bg-[#0b0f17] hover:border-white/20'
                              }`}
                            >
                              {/* Row 1: Verdict + Name + Symbol | Realized PnL */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <span
                                    className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-bold ${
                                      cl.verdict === 'GOOD_ESCAPE'
                                        ? 'bg-emerald-500/20 text-emerald-200'
                                        : cl.verdict === 'MISSED_RALLY'
                                          ? 'bg-amber-500/20 text-amber-200'
                                          : 'bg-slate-800 text-slate-300'
                                    }`}
                                  >
                                    {cl.verdict === 'GOOD_ESCAPE'
                                      ? '逃顶避坑'
                                      : cl.verdict === 'MISSED_RALLY'
                                        ? '卖飞踏空'
                                        : '横盘离场'}
                                  </span>
                                  <span className="truncate font-bold text-white" title={cl.name}>
                                    {cl.name}
                                  </span>
                                  <span className="shrink-0 font-mono text-[13px] text-slate-400">
                                    {cl.symbol}
                                  </span>
                                </div>
                                <span
                                  className={`shrink-0 whitespace-nowrap font-mono font-bold ${
                                    cl.totalRealizedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                                  }`}
                                >
                                  {fmtSignedRmb(cl.totalRealizedPnlRmb)}
                                </span>
                              </div>

                              {/* Row 2: Entry Point -> Exit Point */}
                              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 rounded bg-white/[0.03] px-2 py-1 font-mono text-[13px]">
                                <span className="whitespace-nowrap text-sky-300">
                                  {cl.exitSide === 'SHORT' ? '空点' : '买点'}{' '}
                                  {fmtShortDate(cl.entryDate)}{' '}
                                  {cl.entryPrice !== null ? fmtSmartPx(cl.entryPrice) : '--'}
                                </span>
                                <span className="text-slate-600">→</span>
                                <span className="whitespace-nowrap text-violet-300">
                                  {cl.exitSide === 'SHORT' ? '平空' : '卖点'}{' '}
                                  {fmtShortDate(cl.exitDate)} {fmtSmartPx(cl.exitPrice)}
                                </span>
                              </div>

                              {/* Row 3: Post-Exit Price & Up/Down Delta */}
                              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 font-mono text-[13px]">
                                <span className="whitespace-nowrap text-slate-400">
                                  现价 {cl.currentPrice !== null ? fmtSmartPx(cl.currentPrice) : '--'}
                                </span>
                                {postMove !== null ? (
                                  <span
                                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-semibold ${
                                      isPostUp
                                        ? 'bg-red-500/15 text-red-300'
                                        : isPostDown
                                          ? 'bg-emerald-500/15 text-emerald-300'
                                          : 'bg-white/[0.06] text-slate-300'
                                    }`}
                                  >
                                    <span>{isPostUp ? '卖后涨' : isPostDown ? '卖后跌' : '卖后平'}</span>
                                    <span>
                                      {postDiff !== null
                                        ? `${postDiff >= 0 ? '+' : '-'}${fmtSmartPx(Math.abs(postDiff))}`
                                        : ''}
                                    </span>
                                    <span>
                                      ({postMove >= 0 ? '+' : ''}
                                      {postMove.toFixed(2)}%)
                                    </span>
                                  </span>
                                ) : (
                                  <span className="text-slate-500">卖后涨跌待拉取</span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {attribution.clearedItems.length === 0 && (
                <div className="py-16 text-center text-xs text-slate-400">
                  当前市场尚无已清仓标的，平仓后自动生成逃顶/卖飞追踪档案
                </div>
              )}
            </div>
          </div>

          <div className="hud-frame flex h-[480px] flex-col rounded-xl border p-3 xl:col-span-7">
            <div className="mb-2 flex items-center justify-between border-b border-white/[0.07] pb-2">
              <span className="text-xs font-bold text-white">
                TradingView K 线 B/S 买卖点还原：{activeSym || '--'}
              </span>
              <span className="font-mono text-[13px] text-slate-400">
                蓝箭头 = 建仓买点 · 紫箭头 = 平仓卖点
              </span>
            </div>
            <div className="min-h-0 flex-1">
              <QuantChartCanvas
                symbol={activeSym || '--'}
                bars={chartBars}
                markers={bsMarkers}
                height={405}
                loading={chartLoading}
              />
            </div>
          </div>
        </div>
      )}

      {/* View 4: Portfolio Risk Report (VaR / Stress Test) & Immutable Audit Log */}
      {viewTab === 'risk' && (
        <div className="grid grid-cols-1 items-stretch gap-3 xl:h-[540px] xl:grid-cols-12">
          <div className="hud-frame flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border p-3.5 xl:col-span-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-300" />
                <span>组合风险与历史 VaR 报表 ({marketFilter === 'ALL' ? '8池汇总' : marketFilter})</span>
              </div>
              <span className="font-mono text-[13px] text-slate-400">
                总权益 ¥{portfolioRiskReport.totalEquityRmb.toLocaleString('zh-CN')}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[13px] text-slate-400">历史 VaR (95%)</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-amber-300">
                  {portfolioRiskReport.var95Pct !== null
                    ? `-${portfolioRiskReport.var95Pct.toFixed(2)}%`
                    : '样本<5日'}
                </div>
                <div className="font-mono text-xs text-slate-400">
                  {portfolioRiskReport.var95Rmb !== null
                    ? `约 -¥${portfolioRiskReport.var95Rmb.toLocaleString('zh-CN')}`
                    : `当前 ${portfolioRiskReport.sampleReturnDays} 日`}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[13px] text-slate-400">极端 VaR (99%)</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-rose-300">
                  {portfolioRiskReport.var99Pct !== null
                    ? `-${portfolioRiskReport.var99Pct.toFixed(2)}%`
                    : '样本<5日'}
                </div>
                <div className="font-mono text-xs text-slate-400">
                  {portfolioRiskReport.var99Rmb !== null
                    ? `约 -¥${portfolioRiskReport.var99Rmb.toLocaleString('zh-CN')}`
                    : '待累计净值点'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[13px] text-slate-400">尾部期望损失 CVaR</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-purple-300">
                  {portfolioRiskReport.cvar95Pct !== null
                    ? `-${portfolioRiskReport.cvar95Pct.toFixed(2)}%`
                    : '--'}
                </div>
                <div className="font-mono text-xs text-slate-400">
                  {portfolioRiskReport.cvar95Rmb !== null
                    ? `约 -¥${portfolioRiskReport.cvar95Rmb.toLocaleString('zh-CN')}`
                    : '95% 尾均值'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[13px] text-slate-400">总名义杠杆 (Gross)</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-white">
                  {portfolioRiskReport.grossLeverage.toFixed(2)}x
                </div>
                <div className="font-mono text-xs text-slate-400">
                  ¥{Math.round(portfolioRiskReport.grossExposureRmb / 10_000).toLocaleString('zh-CN')}万
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[13px] text-slate-400">方向净敞口 (Net)</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-sky-300">
                  {portfolioRiskReport.netExposurePct >= 0 ? '+' : ''}
                  {portfolioRiskReport.netExposurePct.toFixed(1)}%
                </div>
                <div className="font-mono text-xs text-slate-400">
                  {fmtSignedRmb(portfolioRiskReport.netExposureRmb)}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[13px] text-slate-400">最大单标的集中度</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">
                  {portfolioRiskReport.topPositionWeightPct.toFixed(1)}%
                </div>
                <div className="truncate font-mono text-xs text-slate-400">
                  {portfolioRiskReport.topPositionSymbol ?? '空仓'}
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-sky-500/25 bg-[#090d14] p-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="whitespace-nowrap text-xs font-bold text-sky-200">
                  TCA 交易成本拆解 (毛 Alpha vs 滑点冲击 vs 显性费税)
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono text-[13px] text-slate-400">
                  综合摩擦 {tcaSummary.avgTotalFrictionBps} bps
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono text-[13px]">
                <div className="rounded border border-white/[0.06] bg-white/[0.02] px-2 py-1.5">
                  <div className="text-xs text-slate-400">毛 Alpha (未扣费)</div>
                  <div className={`font-bold ${tcaSummary.grossAlphaRmb >= 0 ? 'text-red-300' : 'text-emerald-300'}`}>
                    {fmtSignedRmb(tcaSummary.grossAlphaRmb)}
                  </div>
                </div>
                <div className="rounded border border-white/[0.06] bg-white/[0.02] px-2 py-1.5">
                  <div className="text-xs text-slate-400">市场冲击滑点</div>
                  <div className="font-bold text-amber-300">
                    {tcaSummary.avgImpactSlippageBps} bps
                  </div>
                </div>
                <div className="rounded border border-white/[0.06] bg-white/[0.02] px-2 py-1.5">
                  <div className="text-xs text-slate-400">显性佣金+印花税</div>
                  <div className="font-bold text-slate-200">
                    {tcaSummary.avgExplicitFeeBps} bps
                  </div>
                </div>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-slate-300">
                {tcaSummary.diagnosis}
              </p>
            </div>

            <div className="rounded-lg border border-rose-500/25 bg-[#090d14] p-2.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
                  <span>8 市场极端黑天鹅压力测试计算器 (穿仓 / 强平预演)</span>
                </div>
                <div className="flex flex-wrap gap-1 text-xs">
                  {[
                    {
                      label: '常规闪崩',
                      equityShockPct: -5,
                      cryptoShockPct: -12,
                      futShockPct: -4,
                      fxForeignShockPct: 0.5,
                    },
                    {
                      label: '经典黑天鹅',
                      equityShockPct: -10,
                      cryptoShockPct: -25,
                      futShockPct: -8,
                      fxForeignShockPct: 1.5,
                    },
                    {
                      label: '极端系统危机',
                      equityShockPct: -18,
                      cryptoShockPct: -40,
                      futShockPct: -14,
                      fxForeignShockPct: 3.0,
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setBlackSwanShock(preset)}
                      className={`rounded px-2 py-0.5 font-semibold transition ${
                        blackSwanShock.label === preset.label
                          ? 'bg-rose-500/25 text-rose-100 ring-1 ring-rose-400/50'
                          : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mb-2 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-4">
                <label className="block rounded border border-white/[0.06] bg-[#0d121c] p-1.5">
                  <div className="flex justify-between text-slate-400">
                    <span>股市冲击</span>
                    <span className="font-mono font-bold text-slate-100">{blackSwanShock.equityShockPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={-30}
                    max={15}
                    step={1}
                    value={blackSwanShock.equityShockPct}
                    onChange={(e) =>
                      setBlackSwanShock((prev) => ({
                        ...prev,
                        label: '自定义冲击',
                        equityShockPct: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-rose-400"
                  />
                </label>
                <label className="block rounded border border-white/[0.06] bg-[#0d121c] p-1.5">
                  <div className="flex justify-between text-slate-400">
                    <span>Crypto 冲击</span>
                    <span className="font-mono font-bold text-slate-100">{blackSwanShock.cryptoShockPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={-60}
                    max={30}
                    step={1}
                    value={blackSwanShock.cryptoShockPct}
                    onChange={(e) =>
                      setBlackSwanShock((prev) => ({
                        ...prev,
                        label: '自定义冲击',
                        cryptoShockPct: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-rose-400"
                  />
                </label>
                <label className="block rounded border border-white/[0.06] bg-[#0d121c] p-1.5">
                  <div className="flex justify-between text-slate-400">
                    <span>期货冲击</span>
                    <span className="font-mono font-bold text-slate-100">{blackSwanShock.futShockPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={-30}
                    max={15}
                    step={1}
                    value={blackSwanShock.futShockPct}
                    onChange={(e) =>
                      setBlackSwanShock((prev) => ({
                        ...prev,
                        label: '自定义冲击',
                        futShockPct: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-rose-400"
                  />
                </label>
                <label className="block rounded border border-white/[0.06] bg-[#0d121c] p-1.5">
                  <div className="flex justify-between text-slate-400">
                    <span>外币汇率冲击</span>
                    <span className="font-mono font-bold text-slate-100">
                      {blackSwanShock.fxForeignShockPct >= 0 ? '+' : ''}
                      {blackSwanShock.fxForeignShockPct}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-5}
                    max={6}
                    step={0.5}
                    value={blackSwanShock.fxForeignShockPct}
                    onChange={(e) =>
                      setBlackSwanShock((prev) => ({
                        ...prev,
                        label: '自定义冲击',
                        fxForeignShockPct: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-sky-400"
                  />
                </label>
              </div>

              <div className="mb-2.5 grid grid-cols-1 gap-2 lg:grid-cols-12">
                {/* Nano Banana Radial Stress Gauge */}
                {(() => {
                  const stressScore = Math.max(
                    0,
                    Math.min(
                      100,
                      Math.round(
                        blackSwanResult.portfolioDrawdownPct * 2.1 +
                          blackSwanResult.liquidatedCount * 18 +
                          blackSwanResult.marginCallCount * 9
                      )
                    )
                  );
                  const r = 34;
                  const semiCirc = Math.PI * r;
                  const dashOffset = semiCirc * (1 - stressScore / 100);
                  const stressColor =
                    stressScore >= 65 ? '#f43f5e' : stressScore >= 32 ? '#f59e0b' : '#38bdf8';
                  const stressTier =
                    stressScore >= 65 ? 'STRESS: HIGH' : stressScore >= 32 ? 'STRESS: MED' : 'STRESS: LOW';
                  return (
                    <div className="nb-vault-panel flex items-center gap-3 rounded-xl px-3 py-2 lg:col-span-4">
                      <div className="relative h-[52px] w-[86px] shrink-0">
                        <svg viewBox="0 0 86 52" className="h-full w-full overflow-visible">
                          <path
                            d="M 9 46 A 34 34 0 0 1 77 46"
                            fill="none"
                            stroke="rgba(148,163,184,0.16)"
                            strokeWidth="7"
                            strokeLinecap="round"
                          />
                          <path
                            d="M 9 46 A 34 34 0 0 1 77 46"
                            fill="none"
                            stroke={stressColor}
                            strokeWidth="7"
                            strokeLinecap="round"
                            strokeDasharray={semiCirc}
                            strokeDashoffset={dashOffset}
                            className="holo-gauge-arc"
                          />
                        </svg>
                        <div className="absolute inset-x-0 bottom-0 text-center font-mono text-sm font-black text-white">
                          {stressScore}%
                        </div>
                      </div>
                      <div className="min-w-0 space-y-0.5 text-[13px]">
                        <div className="font-mono text-xs font-bold" style={{ color: stressColor }}>
                          {stressTier}
                        </div>
                        <div className="text-slate-300">黑天鹅组合承压度</div>
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-2 gap-1.5 font-mono text-[13px] sm:grid-cols-4 lg:col-span-8">
                  <div className="nb-market-tile rounded-xl px-2.5 py-2">
                    <div className="text-xs text-slate-400">冲击预估总盈亏</div>
                    <div className={`mt-0.5 text-sm font-bold ${blackSwanResult.totalEstimatedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                      {fmtSignedRmb(blackSwanResult.totalEstimatedPnlRmb)}
                    </div>
                  </div>
                  <div className="nb-market-tile rounded-xl px-2.5 py-2">
                    <div className="text-xs text-slate-400">组合冲击回撤</div>
                    <div className="mt-0.5 text-sm font-bold text-amber-300">-{blackSwanResult.portfolioDrawdownPct}%</div>
                  </div>
                  <div className="nb-market-tile rounded-xl px-2.5 py-2">
                    <div className="text-xs text-slate-400">触及强平仓位</div>
                    <div className={`mt-0.5 text-sm font-bold ${blackSwanResult.liquidatedCount > 0 ? 'text-rose-400' : 'text-emerald-300'}`}>
                      {blackSwanResult.liquidatedCount} 笔
                    </div>
                  </div>
                  <div className="nb-market-tile rounded-xl px-2.5 py-2">
                    <div className="text-xs text-slate-400">距强平&lt;5%高危</div>
                    <div className={`mt-0.5 text-sm font-bold ${blackSwanResult.marginCallCount > 0 ? 'text-amber-300' : 'text-slate-300'}`}>
                      {blackSwanResult.marginCallCount} 笔
                    </div>
                  </div>
                </div>
              </div>

              {blackSwanResult.atRiskPositions.length > 0 ? (
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1 text-[13px]">
                  {blackSwanResult.atRiskPositions.slice(0, 12).map((pos) => (
                    <div
                      key={`${pos.market}-${pos.symbol}-${pos.side}`}
                      className={`flex items-center justify-between rounded border px-2 py-1 font-mono ${
                        pos.status === 'LIQUIDATED'
                          ? 'border-rose-500/45 bg-rose-500/15 text-rose-100'
                          : pos.status === 'MARGIN_CALL'
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                            : 'border-white/[0.06] bg-[#0d121c] text-slate-300'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="rounded bg-white/[0.08] px-1 text-xs">{pos.market}</span>
                        <span className="truncate font-semibold">{pos.name}</span>
                        <span className={pos.side === 'SHORT' ? 'text-purple-300' : 'text-sky-300'}>
                          {pos.side} {pos.leverage}x
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {pos.status === 'LIQUIDATED' && (
                          <span className="rounded bg-rose-500 px-1.5 py-0 text-xs font-bold text-white">
                            强平破产
                          </span>
                        )}
                        {pos.status === 'MARGIN_CALL' && (
                          <span className="rounded bg-amber-500/30 px-1.5 py-0 text-xs font-bold text-amber-200">
                            距强平 {pos.distanceToLiqPct}%
                          </span>
                        )}
                        <span className={pos.estimatedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'}>
                          {fmtSignedRmb(pos.estimatedPnlRmb)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-2 text-center text-[13px] text-slate-500">
                  当前所选池暂无持仓（建仓后实时计算每笔杠杆仓在黑天鹅冲击下的强平距离与预估损益）
                </div>
              )}
            </div>

            {portfolioRiskReport.fxExposures.length > 0 && (
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 text-xs">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-bold text-slate-200">跨市场币种汇率敞口 (FX Book)</span>
                  <span className="font-mono text-xs text-slate-400">
                    对齐日历 {portfolioRiskReport.calendarDatesAligned}日 · 合并回撤 -{portfolioRiskReport.combinedDrawdownPct}%
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 font-mono text-[13px]">
                  {portfolioRiskReport.fxExposures.map((fxRow) => (
                    <span
                      key={fxRow.currency}
                      className="rounded border border-white/[0.08] bg-[#0d121c] px-2 py-0.5 text-slate-200"
                    >
                      {fxRow.currency}: {fxRow.weightPct}% (净 {fmtSignedRmb(fxRow.netNotionalRmb)})
                    </span>
                  ))}
                </div>
              </div>
            )}

            {stats.rSummary.count > 0 && (
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 text-xs">
                <div className="mb-1 font-bold text-slate-200">R 倍数分布摘要 ({stats.rSummary.count} 笔平仓)</div>
                <div className="flex flex-wrap gap-3 font-mono text-[13px] text-slate-300">
                  <span>均赢: {stats.rSummary.avgWinR !== null ? `+${stats.rSummary.avgWinR}R` : '--'}</span>
                  <span>均亏: {stats.rSummary.avgLossR !== null ? `${stats.rSummary.avgLossR}R` : '--'}</span>
                  <span>最佳: {stats.rSummary.bestR !== null ? `+${stats.rSummary.bestR}R` : '--'}</span>
                  <span>最差: {stats.rSummary.worstR !== null ? `${stats.rSummary.worstR}R` : '--'}</span>
                </div>
              </div>
            )}
          </div>

          <div className="hud-frame flex min-h-0 flex-col rounded-xl border p-3.5 xl:col-span-6">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <ScrollText className="h-3.5 w-3.5 text-sky-300" />
                <span>不可变订单审计日志 (data/trade-audit-YYYYMM.jsonl · SHA-256 哈希链)</span>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={auditEventFilter}
                  onChange={(e) =>
                    setAuditEventFilter(
                      e.target.value as 'ALL' | 'ORDER_FILLED' | 'ORDER_REJECTED' | 'ORDER_DUPLICATE'
                    )
                  }
                  className="rounded border border-white/[0.1] bg-[#090d14] px-1.5 py-0.5 text-[13px] text-slate-200 focus:outline-none"
                >
                  <option value="ALL">全部事件</option>
                  <option value="ORDER_FILLED">成交</option>
                  <option value="ORDER_REJECTED">拦截</option>
                  <option value="ORDER_DUPLICATE">去重</option>
                </select>
                <span className="font-mono text-[13px] text-slate-400">
                  {auditLoading ? '加载中...' : `${auditLogs.length} 条`}
                </span>
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {auditLogs
                .filter((entry) => auditEventFilter === 'ALL' || entry.event === auditEventFilter)
                .map((entry, idx) => (
                <div
                  key={`${entry.timestamp}-${idx}`}
                  className="rounded-lg border border-white/[0.06] bg-[#090d14] px-2.5 py-2 text-[13px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-bold ${
                          entry.event === 'ORDER_REJECTED'
                            ? 'bg-red-500/20 text-red-200'
                            : entry.event === 'ORDER_DUPLICATE'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-emerald-500/20 text-emerald-200'
                        }`}
                      >
                        {entry.event}
                      </span>
                      <span className="text-slate-300">{entry.market}</span>
                      {entry.symbol && <span className="font-bold text-white">{entry.symbol}</span>}
                      {entry.side && <span className="text-sky-300">{entry.side}</span>}
                      {entry.legacy && (
                        <span
                          className="rounded bg-slate-500/20 px-1 text-[10px] font-normal text-slate-300"
                          title="旧版单文件流水：无哈希链，不可校验完整性"
                        >
                          历史·无链
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-slate-500">{fmtClock(entry.timestamp)}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="truncate">{entry.reason || '--'}</span>
                    {typeof entry.lossAtStopRmb === 'number' && entry.lossAtStopRmb > 0 && (
                      <span className="shrink-0 font-mono text-amber-300">
                        止损风险 -¥{Math.round(entry.lossAtStopRmb).toLocaleString('zh-CN')}
                      </span>
                    )}
                  </div>
                </div>
              ))}
              {!auditLoading && auditLogs.length === 0 && (
                <div className="py-16 text-center text-xs text-slate-400">
                  暂无审计日志，新发生委托或风控拦截后将自动追加至 data/trade-audit-YYYYMM.jsonl
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Interactive K-Line Trade Replay Modal */}
      {replayTrade &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setReplayTrade(null)}
            className="vfx-modal-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="vfx-modal-enter w-full max-w-4xl space-y-3 rounded-2xl border border-white/[0.14] bg-[#0b0f17] p-4 shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-xs font-bold text-sky-300">
                    {replayTrade.market}
                  </span>
                  <span className="text-sm font-bold text-white">
                    {replayTrade.name} ({replayTrade.symbol}) · 回合 K 线复盘
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-xs font-bold ${
                      replayTrade.netPnlRmb >= 0
                        ? 'bg-red-500/20 text-red-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {fmtSignedRmb(replayTrade.netPnlRmb)} ({replayTrade.returnPct >= 0 ? '+' : ''}
                    {replayTrade.returnPct.toFixed(2)}%)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplayTrade(null)}
                  aria-label="关闭回合复盘弹窗"
                  className="rounded-lg border border-white/[0.1] p-1 text-slate-300 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/[0.07] bg-[#080c13] p-2.5 font-mono text-xs sm:grid-cols-4">
                <div>
                  <div className="text-xs text-slate-400">入场价 → 离场价</div>
                  <div className="mt-0.5 font-bold text-white">
                    {fmtSmartPx(replayTrade.entryPrice)} → {fmtSmartPx(replayTrade.exitPrice)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">持仓时长 / R 倍数</div>
                  <div className="mt-0.5 font-bold text-sky-300">
                    {replayTrade.holdMinutes}m ·{' '}
                    {replayTrade.rMultiple !== null
                      ? `${replayTrade.rMultiple >= 0 ? '+' : ''}${replayTrade.rMultiple.toFixed(2)}R`
                      : '--'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">MFE / MAE / 抓肉率</div>
                  <div className="mt-0.5 font-bold text-slate-200">
                    {replayTrade.mfePct !== null ? `+${replayTrade.mfePct.toFixed(1)}%` : '--'} /{' '}
                    {replayTrade.maePct !== null ? `${replayTrade.maePct.toFixed(1)}%` : '--'} (
                    {replayTrade.captureEfficiencyPct !== null
                      ? `${replayTrade.captureEfficiencyPct}%`
                      : '--'}
                    )
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">佣金 + 滑点侵蚀</div>
                  <div className="mt-0.5 font-bold text-amber-300">
                    ¥{(replayTrade.feeRmb + replayTrade.slippageCostRmb).toFixed(1)}
                  </div>
                </div>
              </div>

              <div className="h-[340px] rounded-xl border border-white/[0.08] bg-[#070a10] p-2">
                {replayLoading ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    正在加载 {replayTrade.symbol} 真实历史 K 线...
                  </div>
                ) : replayBars.length > 0 ? (
                  <QuantChartCanvas
                    symbol={replayTrade.symbol}
                    timeframe="1d"
                    bars={replayBars}
                    height={320}
                    markers={[
                      {
                        date: replayTrade.entryTime.slice(0, 10),
                        side: replayTrade.direction === 'LONG' ? 'B' : 'S',
                        price: replayTrade.entryPrice,
                        label: `开 @ ${fmtSmartPx(replayTrade.entryPrice)}`,
                      },
                      {
                        date: replayTrade.exitDate,
                        side: replayTrade.direction === 'LONG' ? 'S' : 'B',
                        price: replayTrade.exitPrice,
                        label: `平 @ ${fmtSmartPx(replayTrade.exitPrice)}`,
                      },
                    ]}
                    overlays={{
                      entryPrice: replayTrade.entryPrice,
                      takeProfitPrice: replayTrade.exitPrice,
                    }}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-slate-500">
                    暂无 {replayTrade.symbol} 日线数据
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-lg border border-white/[0.07] bg-[#080c13] p-2.5">
                  <div className="font-semibold text-sky-300">入场逻辑</div>
                  <p className="mt-1 text-slate-300">{replayTrade.entryReason}</p>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#080c13] p-2.5">
                  <div className="font-semibold text-amber-300">离场归因</div>
                  <p className="mt-1 text-slate-300">{replayTrade.exitReason}</p>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </section>
  );
}
