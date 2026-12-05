'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  CandlestickChart,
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
  computePortfolioRiskReport,
  summarizeRMultiples,
  type RiskExposurePosition,
} from '@/lib/quant-guardrails';
import {
  buildRoundTripTrades,
  summarizeRoundTrips,
  type RoundTripTrade,
} from '@/lib/round-trip-analytics';
import { buildBillAttribution } from '@/lib/ths-analytics';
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
}

const SLEEVE_LABELS: Record<StrategySleeveId, string> = {
  trend_cta: '趋势CTA',
  breakout_momentum: '动量突破',
  mean_reversion: '均值做T',
  stealth_event: '事件潜伏',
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
  const [viewTab, setViewTab] = useState<'roundtrips' | 'executions' | 'attribution' | 'calendar' | 'risk'>('roundtrips');
  const [replayTrade, setReplayTrade] = useState<RoundTripTrade | null>(null);
  const [replayBars, setReplayBars] = useState<KlineBarInput[]>([]);
  const [replayLoading, setReplayLoading] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);

  useEffect(() => {
    if (!replayTrade) return;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      setReplayLoading(true);
      setReplayBars([]);
    });
    fetch(
      `/api/market/kline?market=${encodeURIComponent(replayTrade.market)}&symbol=${encodeURIComponent(replayTrade.symbol)}&tf=1d`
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
    fetch('/api/paper/audit?limit=80')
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
      if (q) {
        return (
          f.symbol.toLowerCase().includes(q) ||
          f.name.toLowerCase().includes(q) ||
          f.reason.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [allUnifiedFills, marketFilter, actorFilter, sleeveFilter, query]);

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
  }, [allRoundTrips, marketFilter, actorFilter, sleeveFilter, query]);

  const roundTripSummary = useMemo(
    () => summarizeRoundTrips(filteredRoundTrips),
    [filteredRoundTrips]
  );

  const portfolioRiskReport = useMemo(() => {
    const positions: RiskExposurePosition[] = [];
    let totalEquityRmb = 0;
    const includeA = marketFilter === 'ALL' || marketFilter === 'A';
    if (includeA && summaryA) {
      totalEquityRmb += summaryA.totalAssets;
      for (const p of summaryA.positions) {
        positions.push({
          market: 'A',
          symbol: p.tsCode,
          name: p.name,
          side: 'LONG',
          notionalRmb: p.shares * p.lastPrice,
          marginRmb: p.shares * p.lastPrice,
          leverage: 1,
        });
      }
    }
    for (const m of GLOBAL_MARKET_IDS) {
      if (marketFilter !== 'ALL' && marketFilter !== m) continue;
      const acc = globalSummaries?.[m];
      if (!acc) continue;
      totalEquityRmb += acc.totalEquityRmb;
      for (const p of acc.positions) {
        positions.push({
          market: m,
          symbol: p.symbol,
          name: p.name,
          side: p.side,
          notionalRmb: p.notionalRmb,
          marginRmb: p.marginUsedRmb,
          leverage: p.leverage,
        });
      }
    }
    const dailyMap = new Map<string, number>();
    if (includeA && summaryA) {
      for (const pt of summaryA.equityCurve) {
        dailyMap.set(pt.date, (dailyMap.get(pt.date) ?? 0) + pt.totalAssets);
      }
    }
    for (const m of GLOBAL_MARKET_IDS) {
      if (marketFilter !== 'ALL' && marketFilter !== m) continue;
      const acc = globalSummaries?.[m];
      if (!acc) continue;
      for (const pt of acc.equityCurve) {
        dailyMap.set(pt.date, (dailyMap.get(pt.date) ?? 0) + pt.totalAssets);
      }
    }
    const dailySeries = Array.from(dailyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, v]) => v);
    return computePortfolioRiskReport({
      totalEquityRmb: totalEquityRmb > 0 ? totalEquityRmb : 1_000_000,
      dailyEquitySeries: dailySeries,
      positions,
    });
  }, [marketFilter, summaryA, globalSummaries]);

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

  return (
    <section className="vfx-panel-enter space-y-3 text-[13px] tabular-nums">
      {/* Header & Filter Bar */}
      <div className="hud-frame flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-bold text-white">统一 OMS 订单台账与机构绩效复盘</h2>
          <div className="flex flex-wrap gap-1 rounded-lg border border-white/[0.08] bg-[#090d14] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMarketFilter('ALL')}
              className={`rounded-md px-2 py-1 font-semibold ${
                marketFilter === 'ALL' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              全7池汇总
            </button>
            {ALL_MARKET_TABS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMarketFilter(m)}
                className={`rounded-md px-2 py-1 font-semibold ${
                  marketFilter === m ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {m === 'A' ? 'A股' : GLOBAL_MARKET_META[m].shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜代码/理由..."
              className="w-36 rounded-lg border border-white/[0.1] bg-[#090d14] py-1 pl-7 pr-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <select
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value as 'ALL' | 'AI' | 'MANUAL')}
            className="rounded-lg border border-white/[0.1] bg-[#090d14] px-2 py-1 text-xs text-slate-200 focus:outline-none"
          >
            <option value="ALL">全部来源</option>
            <option value="AI">仅 AI 自动</option>
            <option value="MANUAL">仅人工委托</option>
          </select>

          <select
            value={sleeveFilter}
            onChange={(e) => setSleeveFilter(e.target.value as 'ALL' | StrategySleeveId)}
            className="rounded-lg border border-white/[0.1] bg-[#090d14] px-2 py-1 text-xs text-slate-200 focus:outline-none"
          >
            <option value="ALL">全部策略簇</option>
            <option value="trend_cta">趋势跟踪 CTA</option>
            <option value="breakout_momentum">动量突破</option>
            <option value="mean_reversion">均值回归做 T</option>
            <option value="stealth_event">暗盘事件潜伏</option>
            <option value="manual">手工委托席位</option>
          </select>

          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#131924] px-2.5 py-1 text-xs font-semibold text-slate-200 hover:border-sky-400/50"
          >
            <Download className="h-3.5 w-3.5 text-sky-300" />
            <span>导出 CSV</span>
          </button>
        </div>
      </div>

      {/* Institutional KPI Strip */}
      <div className="vfx-kpi-vault grid grid-cols-2 divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] sm:grid-cols-6 sm:divide-x sm:divide-y-0">
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">已实现净盈亏 ({stats.closedCount}平)</div>
          <div
            className={`mt-0.5 font-mono text-lg font-bold ${
              stats.totalRealized >= 0 ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {fmtSignedRmb(stats.totalRealized)}
          </div>
        </div>
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">平仓胜率</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-white">
            {stats.winRatePct !== null ? `${stats.winRatePct.toFixed(1)}%` : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">单笔期望 (Expectancy R)</div>
          <div
            className={`mt-0.5 font-mono text-lg font-bold ${
              stats.rSummary.expectancyR === null
                ? 'text-slate-400'
                : stats.rSummary.expectancyR >= 0
                  ? 'text-red-400'
                  : 'text-emerald-400'
            }`}
          >
            {stats.rSummary.expectancyR !== null
              ? `${stats.rSummary.expectancyR >= 0 ? '+' : ''}${stats.rSummary.expectancyR.toFixed(2)}R`
              : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">盈亏因子 (Profit Factor)</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-sky-300">
            {stats.profitFactor !== null ? stats.profitFactor.toFixed(2) : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">平均持仓时长</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-slate-100">
            {stats.avgHoldMins !== null ? `${stats.avgHoldMins} 分钟` : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2">
          <div className="text-xs text-slate-400">累计佣金与税费 ({stats.totalFills}笔)</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-amber-300">
            ¥{Math.round(stats.totalFees).toLocaleString('zh-CN')}
          </div>
        </div>
      </div>

      {/* View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-xl border border-white/[0.08] bg-[#0b0f17] p-1 text-xs">
          <button
            type="button"
            onClick={() => setViewTab('roundtrips')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              viewTab === 'roundtrips' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
            <span>回合复盘 ({filteredRoundTrips.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab('executions')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              viewTab === 'executions' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>逐笔流水 ({filteredFills.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab('attribution')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              viewTab === 'attribution' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <CandlestickChart className="h-3.5 w-3.5" />
            <span>清仓逃顶追踪 ({focusedMarket})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab('calendar')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              viewTab === 'calendar' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <CalendarDays className="h-3.5 w-3.5" />
            <span>盈亏日历与净值</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab('risk')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              viewTab === 'risk' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>VaR 风险与审计</span>
          </button>
        </div>
        {viewTab === 'roundtrips' && (
          <span className="font-mono text-[11px] text-slate-400">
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
                <span className="font-mono text-[11px] text-slate-400">
                  成本磨损 ¥{Math.round(roundTripSummary.totalFeeRmb + roundTripSummary.totalSlippageCostRmb).toLocaleString('zh-CN')}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {(() => {
                  const maxCnt = Math.max(1, ...roundTripSummary.rBuckets.map((b) => b.count));
                  return roundTripSummary.rBuckets.map((b) => (
                    <div key={b.label} className="flex flex-col items-center gap-1">
                      <span className="font-mono text-[10px] font-bold text-slate-200">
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
                      <span className="font-mono text-[10px] text-slate-400">{b.label}</span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            <div className="hud-frame rounded-xl border p-3 lg:col-span-7">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-bold text-white">策略簇回合绩效矩阵</span>
                <span className="font-mono text-[11px] text-slate-400">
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
                      className="rounded-lg border border-white/[0.07] bg-[#080c13] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-200">
                          {SLEEVE_LABELS[s.strategyId]}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">{s.trades}回合</span>
                      </div>
                      <div
                        className={`mt-0.5 font-mono text-sm font-bold ${
                          s.netPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {fmtSignedRmb(s.netPnlRmb)}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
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
                        <span className="mr-1.5 rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-bold text-slate-200">
                          {rt.market}
                        </span>
                        {rt.exitDate} {fmtClock(rt.exitTime)}
                      </td>
                      <td className="py-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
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
                          className={`mr-1 rounded px-1 py-0.5 text-[10px] font-bold ${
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
                          <span className="ml-1.5 rounded bg-white/[0.06] px-1 py-0.5 text-[10px] text-sky-300">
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
                        <div className="text-[10px] font-normal text-slate-400">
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
                          className="inline-flex items-center gap-1 rounded-md border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25"
                        >
                          <CandlestickChart className="h-3 w-3" />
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
                    <span className="rounded bg-slate-800 px-1 text-[10px] text-slate-300">
                      {f.market === 'A' ? 'A股' : GLOBAL_MARKET_META[f.market].shortLabel}
                    </span>
                  </td>
                  <td className="py-2">
                    <div className="font-bold text-white">{f.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{f.symbol}</div>
                  </td>
                  <td className="py-2">
                    <span
                      className={`mr-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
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
                    <div className="text-[10px] text-slate-500">{f.orderType}</div>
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
                  <td className="py-2 text-right font-mono text-[11px]">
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
                    className={`py-2 text-right font-mono text-[11px] font-semibold ${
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
            <div className="mb-2 flex items-center justify-between border-b border-white/[0.07] pb-2">
              <span className="text-xs font-bold text-white">
                已清仓后续追踪 ({attribution.clearedItems.length})
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                逃顶 {attribution.clearedEscapeCount} / 卖飞 {attribution.clearedMissedCount}
              </span>
            </div>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {attribution.clearedItems.map((cl) => (
                <button
                  key={cl.symbol}
                  type="button"
                  onClick={() => setSelectedSymbol(cl.symbol)}
                  className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                    activeSym === cl.symbol
                      ? 'border-sky-400/60 bg-sky-500/15'
                      : 'border-white/[0.06] bg-[#0b0f17] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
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
                      <span className="font-bold text-white">{cl.name}</span>
                      <span className="font-mono text-slate-400">{cl.symbol}</span>
                    </div>
                    <span
                      className={`font-mono font-bold ${
                        cl.totalRealizedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {fmtSignedRmb(cl.totalRealizedPnlRmb)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-slate-400">
                    <span>
                      清仓 {fmtSmartPx(cl.exitPrice)} → 现价{' '}
                      {cl.currentPrice !== null ? fmtSmartPx(cl.currentPrice) : '--'}
                    </span>
                    {cl.postExitMovePct !== null && (
                      <span className={cl.postExitMovePct >= 0 ? 'text-red-300' : 'text-emerald-300'}>
                        清仓后 {cl.postExitMovePct >= 0 ? '+' : ''}
                        {cl.postExitMovePct}%
                      </span>
                    )}
                  </div>
                </button>
              ))}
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
              <span className="font-mono text-[11px] text-slate-400">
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

      {/* View 3: Daily Calendar & Equity Curve */}
      {viewTab === 'calendar' && (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
          <div className="hud-frame rounded-xl border p-3.5 xl:col-span-7">
            <div className="mb-2 text-xs font-bold text-white">
              净值成长曲线 ({marketFilter === 'ALL' ? '7池合并总资产' : focusedMarket})
            </div>
            <QuantEquityChartCanvas
              points={equityPoints}
              height={320}
              primaryLabel={marketFilter === 'ALL' ? '7池联合净值' : `${focusedMarket}净值`}
            />
          </div>

          <div className="hud-frame flex h-[390px] flex-col rounded-xl border p-3.5 xl:col-span-5">
            <div className="mb-2 text-xs font-bold text-white">
              每日盈亏日历 ({focusedMarket})
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {attribution.dailyCalendar.map((day) => (
                  <div
                    key={day.date}
                    className={`rounded-lg border p-2 font-mono text-xs ${
                      day.pnlRmb > 0
                        ? 'border-red-500/30 bg-red-500/10'
                        : day.pnlRmb < 0
                          ? 'border-emerald-500/30 bg-emerald-500/10'
                          : 'border-white/[0.06] bg-[#0b0f17]'
                    }`}
                  >
                    <div className="text-[11px] text-slate-400">{day.date}</div>
                    <div
                      className={`mt-0.5 font-bold ${
                        day.pnlRmb > 0
                          ? 'text-red-400'
                          : day.pnlRmb < 0
                            ? 'text-emerald-400'
                            : 'text-slate-300'
                      }`}
                    >
                      {fmtSignedRmb(day.pnlRmb)}
                    </div>
                    <div className="text-[10px] text-slate-400">{day.tradesCount} 笔成交</div>
                  </div>
                ))}
                {attribution.dailyCalendar.length === 0 && (
                  <div className="col-span-full py-16 text-center text-xs text-slate-400">
                    暂无每日盈亏日历数据
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* View 4: Portfolio Risk Report (VaR / Stress Test) & Immutable Audit Log */}
      {viewTab === 'risk' && (
        <div className="grid h-[540px] grid-cols-1 gap-3 xl:grid-cols-12">
          <div className="hud-frame flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border p-3.5 xl:col-span-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-300" />
                <span>组合风险与历史 VaR 报表 ({marketFilter === 'ALL' ? '7池汇总' : marketFilter})</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                总权益 ¥{portfolioRiskReport.totalEquityRmb.toLocaleString('zh-CN')}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[11px] text-slate-400">历史 VaR (95%)</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-amber-300">
                  {portfolioRiskReport.var95Pct !== null
                    ? `-${portfolioRiskReport.var95Pct.toFixed(2)}%`
                    : '样本<5日'}
                </div>
                <div className="font-mono text-[10px] text-slate-400">
                  {portfolioRiskReport.var95Rmb !== null
                    ? `约 -¥${portfolioRiskReport.var95Rmb.toLocaleString('zh-CN')}`
                    : `当前 ${portfolioRiskReport.sampleReturnDays} 日`}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[11px] text-slate-400">极端 VaR (99%)</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-rose-300">
                  {portfolioRiskReport.var99Pct !== null
                    ? `-${portfolioRiskReport.var99Pct.toFixed(2)}%`
                    : '样本<5日'}
                </div>
                <div className="font-mono text-[10px] text-slate-400">
                  {portfolioRiskReport.var99Rmb !== null
                    ? `约 -¥${portfolioRiskReport.var99Rmb.toLocaleString('zh-CN')}`
                    : '待累计净值点'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[11px] text-slate-400">尾部期望损失 CVaR</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-purple-300">
                  {portfolioRiskReport.cvar95Pct !== null
                    ? `-${portfolioRiskReport.cvar95Pct.toFixed(2)}%`
                    : '--'}
                </div>
                <div className="font-mono text-[10px] text-slate-400">
                  {portfolioRiskReport.cvar95Rmb !== null
                    ? `约 -¥${portfolioRiskReport.cvar95Rmb.toLocaleString('zh-CN')}`
                    : '95% 尾均值'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[11px] text-slate-400">总名义杠杆 (Gross)</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-white">
                  {portfolioRiskReport.grossLeverage.toFixed(2)}x
                </div>
                <div className="font-mono text-[10px] text-slate-400">
                  ¥{Math.round(portfolioRiskReport.grossExposureRmb / 10_000).toLocaleString('zh-CN')}万
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[11px] text-slate-400">方向净敞口 (Net)</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-sky-300">
                  {portfolioRiskReport.netExposurePct >= 0 ? '+' : ''}
                  {portfolioRiskReport.netExposurePct.toFixed(1)}%
                </div>
                <div className="font-mono text-[10px] text-slate-400">
                  {fmtSignedRmb(portfolioRiskReport.netExposureRmb)}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5">
                <div className="text-[11px] text-slate-400">最大单标的集中度</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">
                  {portfolioRiskReport.topPositionWeightPct.toFixed(1)}%
                </div>
                <div className="truncate font-mono text-[10px] text-slate-400">
                  {portfolioRiskReport.topPositionSymbol ?? '空仓'}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-bold text-slate-200">极端行情压力测试 (Stress Tests)</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {portfolioRiskReport.stressScenarios.map((sc) => (
                  <div
                    key={sc.id}
                    className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-[#090d14] px-3 py-2 text-xs"
                  >
                    <span className="text-slate-300">{sc.label}</span>
                    <div className="text-right font-mono">
                      <div
                        className={`font-bold ${
                          sc.estimatedPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {fmtSignedRmb(sc.estimatedPnlRmb)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        权益 {sc.equityImpactPct >= 0 ? '+' : ''}
                        {sc.equityImpactPct.toFixed(2)}%
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {stats.rSummary.count > 0 && (
              <div className="rounded-lg border border-white/[0.07] bg-[#090d14] p-2.5 text-xs">
                <div className="mb-1 font-bold text-slate-200">R 倍数分布摘要 ({stats.rSummary.count} 笔平仓)</div>
                <div className="flex flex-wrap gap-3 font-mono text-[11px] text-slate-300">
                  <span>均赢: {stats.rSummary.avgWinR !== null ? `+${stats.rSummary.avgWinR}R` : '--'}</span>
                  <span>均亏: {stats.rSummary.avgLossR !== null ? `${stats.rSummary.avgLossR}R` : '--'}</span>
                  <span>最佳: {stats.rSummary.bestR !== null ? `+${stats.rSummary.bestR}R` : '--'}</span>
                  <span>最差: {stats.rSummary.worstR !== null ? `${stats.rSummary.worstR}R` : '--'}</span>
                </div>
              </div>
            )}
          </div>

          <div className="hud-frame flex min-h-0 flex-col rounded-xl border p-3.5 xl:col-span-6">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <ScrollText className="h-3.5 w-3.5 text-sky-300" />
                <span>不可变订单审计日志 (data/trade-audit.jsonl)</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                {auditLoading ? '加载中...' : `最近 ${auditLogs.length} 条`}
              </span>
            </div>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {auditLogs.map((entry, idx) => (
                <div
                  key={`${entry.timestamp}-${idx}`}
                  className="rounded-lg border border-white/[0.06] bg-[#090d14] px-2.5 py-2 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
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
                    </div>
                    <span className="text-[10px] text-slate-500">{fmtClock(entry.timestamp)}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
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
                  暂无审计日志，新发生委托或风控拦截后将自动追加至 data/trade-audit.jsonl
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
                  <div className="text-[10px] text-slate-400">入场价 → 离场价</div>
                  <div className="mt-0.5 font-bold text-white">
                    {fmtSmartPx(replayTrade.entryPrice)} → {fmtSmartPx(replayTrade.exitPrice)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">持仓时长 / R 倍数</div>
                  <div className="mt-0.5 font-bold text-sky-300">
                    {replayTrade.holdMinutes}m ·{' '}
                    {replayTrade.rMultiple !== null
                      ? `${replayTrade.rMultiple >= 0 ? '+' : ''}${replayTrade.rMultiple.toFixed(2)}R`
                      : '--'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">MFE / MAE / 抓肉率</div>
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
                  <div className="text-[10px] text-slate-400">佣金 + 滑点侵蚀</div>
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
