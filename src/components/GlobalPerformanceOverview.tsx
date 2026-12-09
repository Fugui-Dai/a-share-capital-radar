'use client';

import React, { useMemo } from 'react';
import { Award, TrendingUp } from 'lucide-react';
import {
  ALL_MARKET_TABS,
  GLOBAL_MARKET_META,
  type AllMarketTabId,
} from '@/lib/global-markets';
import {
  formatRmbAsMarketNative,
  MARKET_CURRENCY_META,
} from '@/lib/currency-format';
import type { GlobalFxRates, GlobalPaperStoreSummary } from '@/lib/global-paper-types';
import type { PaperAccountSummary } from '@/lib/paper-types';
import { QuantEquityChartCanvas } from './QuantChartCanvas';

interface GlobalPerformanceOverviewProps {
  aShareSummary: PaperAccountSummary | null;
  globalSummaries: GlobalPaperStoreSummary | null;
  fx?: GlobalFxRates | null;
  onSelectTab: (tab: AllMarketTabId) => void;
}

interface MarketRow {
  id: AllMarketTabId;
  label: string;
  ready: boolean;
  equityRmb: number;
  initialRmb: number;
  pnlRmb: number;
  returnPct: number;
  carryRmb: number;
  positionsCount: number;
  winRatePct: number | null;
  closedTrades: number;
  acctScore: number;
  kellyMult: number;
}

function fmtRmb(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e8) return `${sign}¥${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 100_000) return `${sign}¥${(abs / 10_000).toFixed(2)}万`;
  return `${sign}¥${abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function GlobalPerformanceOverview({
  aShareSummary,
  globalSummaries,
  fx = null,
  onSelectTab,
}: GlobalPerformanceOverviewProps) {
  const rows: MarketRow[] = useMemo(() => {
    const list: MarketRow[] = ALL_MARKET_TABS.map((id) => {
      if (id === 'A') {
        const init = aShareSummary?.initialCapital ?? 0;
        const eq = aShareSummary?.totalAssets ?? 0;
        return {
          id,
          label: 'A股 现货/潜伏',
          ready: Boolean(aShareSummary),
          equityRmb: eq,
          initialRmb: init,
          pnlRmb: eq - init,
          returnPct: aShareSummary?.totalReturnPct ?? 0,
          carryRmb: 0,
          positionsCount: aShareSummary?.positions.length ?? 0,
          winRatePct: aShareSummary?.winRatePct ?? null,
          closedTrades: aShareSummary?.closedTrades ?? 0,
          acctScore: aShareSummary?.accountabilityScore ?? 100,
          kellyMult: aShareSummary?.kellyMultiplier ?? 1.0,
        };
      }
      const g = globalSummaries?.[id];
      const init = g?.initialCapitalRmb ?? 0;
      const eq = g?.totalEquityRmb ?? 0;
      return {
        id,
        label: GLOBAL_MARKET_META[id].label,
        ready: Boolean(g),
        equityRmb: eq,
        initialRmb: init,
        pnlRmb: eq - init,
        returnPct: g?.totalReturnPct ?? 0,
        carryRmb: g?.cumulativeCarryRmb ?? 0,
        positionsCount: g?.positions.length ?? 0,
        winRatePct: g?.winRatePct ?? null,
        closedTrades: g?.closedTrades ?? 0,
        acctScore: g?.accountabilityScore ?? 100,
        kellyMult: g?.kellyMultiplier ?? 1.0,
      };
    });
    return list.sort((a, b) => b.returnPct - a.returnPct);
  }, [aShareSummary, globalSummaries]);

  const combinedCurve = useMemo(() => {
    const curves: { init: number; map: Map<string, number>; sortedDates: string[] }[] = [];
    const dateSet = new Set<string>();

    const aCurve = aShareSummary?.equityCurve ?? [];
    const aMap = new Map<string, number>();
    for (const pt of aCurve) {
      aMap.set(pt.date, pt.totalAssets);
      dateSet.add(pt.date);
    }
    curves.push({
      init: aShareSummary?.initialCapital ?? 1_000_000,
      map: aMap,
      sortedDates: Array.from(aMap.keys()).sort(),
    });

    for (const id of ALL_MARKET_TABS) {
      if (id === 'A') continue;
      const gAcc = globalSummaries?.[id];
      const gMap = new Map<string, number>();
      for (const pt of gAcc?.equityCurve ?? []) {
        gMap.set(pt.date, pt.totalAssets);
        dateSet.add(pt.date);
      }
      curves.push({
        init: gAcc?.initialCapitalRmb ?? 1_000_000,
        map: gMap,
        sortedDates: Array.from(gMap.keys()).sort(),
      });
    }

    const allDates = Array.from(dateSet).sort().slice(-30);
    return allDates.map((d) => {
      let total = 0;
      for (const c of curves) {
        const exact = c.map.get(d);
        if (exact !== undefined) {
          total += exact;
          continue;
        }
        // Forward-fill last recorded equity on <= d (or earliest recorded baseline before any deposit/trade)
        let carry: number | null = null;
        for (let i = c.sortedDates.length - 1; i >= 0; i--) {
          if (c.sortedDates[i] <= d) {
            carry = c.map.get(c.sortedDates[i]) ?? null;
            break;
          }
        }
        const earliestEquity =
          c.sortedDates.length > 0 ? (c.map.get(c.sortedDates[0]) ?? c.init) : c.init;
        total += carry ?? earliestEquity;
      }
      return { date: d, total: Number(total.toFixed(2)) };
    });
  }, [aShareSummary, globalSummaries]);

  const maxAbsRet = Math.max(0.5, ...rows.map((r) => Math.abs(r.returnPct)));
  const totalCarryAll = rows.reduce((s, r) => s + r.carryRmb, 0);
  const liveTotalAll = rows.reduce((s, r) => s + r.equityRmb, 0);

  const curveValues = combinedCurve.map((p) => p.total);
  const cMin = curveValues.length ? Math.min(...curveValues) : 0;
  const cMax = curveValues.length ? Math.max(...curveValues) : 1;

  return (
    <div className="rounded-xl border border-indigo-400/25 bg-[#0c121e] p-3 text-xs tabular-nums">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
        <div className="flex items-center gap-1.5 font-bold text-white">
          <Award className="h-4 w-4 text-amber-300" />
          <span>华尔街 8 市场联合作战战绩排行与归因总览</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-xs text-slate-300">
          <span>
            全盘净 Carry(资金费/过夜息){' '}
            <strong
              className={
                totalCarryAll >= 0 ? 'text-red-400' : 'text-emerald-400'
              }
            >
              {totalCarryAll >= 0 ? '+' : ''}
              {fmtRmb(totalCarryAll)}
            </strong>
          </span>
          <span className="text-slate-400">点击任一市场行直接切入操作台</span>
        </div>
      </div>

      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-12">
        {/* Left 8 Cols: Sorted Yield Leaderboard Table */}
        <div className="overflow-x-auto lg:col-span-8">
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead className="border-b border-white/[0.08] text-xs text-slate-400">
              <tr>
                <th className="whitespace-nowrap py-1 pr-2 font-medium">排名 · 市场</th>
                <th className="whitespace-nowrap py-1 text-right font-medium">总权益 / 盈亏</th>
                <th className="whitespace-nowrap py-1 pl-3 text-right font-medium">收益率分布</th>
                <th className="whitespace-nowrap py-1 pl-3 text-right font-medium">资金费/利息</th>
                <th className="whitespace-nowrap py-1 pl-3 text-right font-medium">胜率 / 问责权重</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {rows.map((r, idx) => {
                const pos = r.returnPct >= 0;
                const barW =
                  Math.abs(r.returnPct) < 0.005
                    ? 0
                    : Math.max(4, Math.min(100, (Math.abs(r.returnPct) / maxAbsRet) * 100));
                return (
                  <tr
                    key={r.id}
                    onClick={() => onSelectTab(r.id)}
                    className="cursor-pointer transition hover:bg-indigo-500/12"
                  >
                    <td className="whitespace-nowrap py-1.5 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-slate-400">
                          #{idx + 1}
                        </span>
                        <span className="whitespace-nowrap font-semibold text-white">{r.label}</span>
                        <span className="rounded bg-white/[0.06] px-1 py-0 text-[10px] font-mono text-slate-400">
                          {MARKET_CURRENCY_META[r.id].shortLabel}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded bg-slate-800 px-1 py-0 text-xs text-cyan-300">
                          {r.positionsCount}仓
                        </span>
                      </div>
                    </td>
                    <td className="py-1.5 text-right font-mono">
                      {r.ready ? (
                        <>
                          <div className="font-semibold text-slate-100">
                            {formatRmbAsMarketNative(r.equityRmb, r.id, fx, { compact: true })}
                            {r.id !== 'A' && (
                              <span className="ml-1 text-[10px] text-slate-500">
                                ({fmtRmb(r.equityRmb)})
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-xs ${
                              r.pnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {formatRmbAsMarketNative(r.pnlRmb, r.id, fx, {
                              compact: true,
                              signed: true,
                            })}
                          </div>
                        </>
                      ) : (
                        <div className="text-slate-400">--</div>
                      )}
                    </td>
                    <td className="py-1.5 pl-3 text-right font-mono">
                      {r.ready ? (
                        <div className="flex items-center justify-end gap-2">
                          <div className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-slate-800 sm:block">
                            <div
                              className={pos ? 'h-full bg-red-400' : 'h-full bg-emerald-400'}
                              style={{ width: `${barW}%` }}
                            />
                          </div>
                          <strong className={pos ? 'text-red-400' : 'text-emerald-400'}>
                            {pos ? '+' : ''}
                            {r.returnPct.toFixed(2)}%
                          </strong>
                        </div>
                      ) : (
                        <span className="text-slate-400">--</span>
                      )}
                    </td>
                    <td
                      className={`py-1.5 text-right font-mono text-xs ${
                        r.carryRmb > 0
                          ? 'text-red-300'
                          : r.carryRmb < 0
                            ? 'text-emerald-300'
                            : 'text-slate-500'
                      }`}
                    >
                      {!r.ready || r.carryRmb === 0
                        ? '--'
                        : `${r.carryRmb > 0 ? '+' : ''}${fmtRmb(r.carryRmb)}`}
                    </td>
                    <td className="py-1.5 text-right font-mono text-xs text-slate-300">
                      {r.ready ? (
                        <>
                          <span>
                            {r.winRatePct !== null ? `${r.winRatePct}%` : '--'} ({r.closedTrades})
                          </span>
                          <span className="ml-1.5 rounded border border-indigo-400/30 bg-indigo-500/15 px-1 py-0 text-xs text-indigo-200">
                            {r.acctScore}分·{r.kellyMult.toFixed(2)}x
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-400">同步中...</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Right 4 Cols: Combined 7-Market Cumulative Portfolio Trajectory */}
        <div className="flex flex-col justify-between rounded-lg border border-white/[0.06] bg-[#090e17] p-2.5 lg:col-span-4">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1 font-semibold text-slate-200">
              <TrendingUp className="h-3.5 w-3.5 text-indigo-300" />
              <span>8池合计净值曲线 ({combinedCurve.length}日)</span>
            </span>
            <span className="font-mono text-slate-400">
              峰值 {fmtRmb(cMax)}
            </span>
          </div>

          <div className="my-2 w-full">
            {combinedCurve.length >= 2 ? (
              <QuantEquityChartCanvas
                points={combinedCurve.map((p) => ({
                  date: p.date,
                  equity: p.total,
                }))}
                height={152}
                primaryLabel="8池联合净值"
              />
            ) : (
              <div className="flex h-28 items-center justify-center rounded bg-[#070b12] text-xs text-slate-500">
                今日实时净值已汇总，随多日累积生成完整对比曲线
              </div>
            )}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>最低 {fmtRmb(cMin)}</span>
            <span>当前合计 {fmtRmb(liveTotalAll)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
