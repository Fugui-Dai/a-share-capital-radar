'use client';

import React from 'react';
import { Layers, Search } from 'lucide-react';
import { INSTITUTION_COLORS } from '@/lib/constants';
import type {
  HoldingChangeType,
  HoldingRecord,
  HoldingsSummary,
  InstitutionCategory,
} from '@/lib/types';

function formatWanShares(shares: number) {
  return (shares / 10000).toLocaleString('zh-CN', {
    maximumFractionDigits: 1,
  });
}

function getChangeBadgeClass(changeType: HoldingChangeType): string {
  if (changeType === '新进') {
    return 'bg-purple-500/20 text-purple-300 ring-1 ring-purple-500/35';
  }
  if (changeType === '增持') {
    return 'bg-red-500/15 text-red-300 ring-1 ring-red-500/30';
  }
  if (changeType === '减持') {
    return 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30';
  }
  return 'bg-slate-800 text-slate-300';
}

interface HoldingsDetailTableProps {
  holdings: HoldingsSummary & {
    cachedQuarters?: {
      reportPeriod: string;
      totalMarketValueYi?: number;
      totalStockCount?: number;
    }[];
  };
  displayedRecords: HoldingRecord[];
  filteredRecordsCount: number;
  crossHeldMap: Map<string, Set<InstitutionCategory>>;
  selectedStockCode: string | null;
  searchTerm: string;
  onSearchTermChange: (val: string) => void;
  instFilter: 'ALL' | InstitutionCategory;
  onInstFilterChange: (val: 'ALL' | InstitutionCategory) => void;
  changeFilter: 'ALL' | HoldingChangeType;
  onChangeFilterChange: (val: 'ALL' | HoldingChangeType) => void;
  onlyCrossHeld: boolean;
  onToggleOnlyCrossHeld: () => void;
  isHoldingsFiltered: boolean;
  onResetFilters: () => void;
  showAllHoldings: boolean;
  onToggleShowAll: () => void;
  onSelectPeriod: (period: string) => void;
  onOpenDeepStock: (tsCode: string) => void;
}

export default function HoldingsDetailTable({
  holdings,
  displayedRecords,
  filteredRecordsCount,
  crossHeldMap,
  selectedStockCode,
  searchTerm,
  onSearchTermChange,
  instFilter,
  onInstFilterChange,
  changeFilter,
  onChangeFilterChange,
  onlyCrossHeld,
  onToggleOnlyCrossHeld,
  isHoldingsFiltered,
  onResetFilters,
  showAllHoldings,
  onToggleShowAll,
  onSelectPeriod,
  onOpenDeepStock,
}: HoldingsDetailTableProps) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* Filter & Quarter Strip */}
      <div className="flex shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap">
        {holdings.cachedQuarters && holdings.cachedQuarters.length > 0 && (
          <div className="flex shrink-0 flex-nowrap items-center gap-1 whitespace-nowrap">
            {holdings.cachedQuarters.map((q) => (
              <button
                key={q.reportPeriod}
                type="button"
                onClick={() => onSelectPeriod(q.reportPeriod)}
                className={`shrink-0 cursor-pointer whitespace-nowrap rounded px-2 py-1 font-mono text-[11px] font-semibold transition ${
                  holdings.reportPeriod === q.reportPeriod
                    ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                    : 'bd-inset border text-slate-200 hover:text-white'
                }`}
              >
                {q.reportPeriod}
              </button>
            ))}
          </div>
        )}
        <div className="relative min-w-[140px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-300" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => onSearchTermChange(e.target.value)}
            placeholder="搜代码/简称/行业/股东..."
            className="w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-7 pr-2 text-xs text-slate-100 placeholder:text-slate-400 outline-none focus:border-blue-500"
          />
        </div>

        <select
          value={instFilter}
          onChange={(e) =>
            onInstFilterChange(e.target.value as 'ALL' | InstitutionCategory)
          }
          className="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-blue-500"
        >
          <option value="ALL">全部机构</option>
          <option value="汇金系">汇金系</option>
          <option value="证金系">证金系</option>
          <option value="外管局">外管局 (梧桐树等)</option>
          <option value="社保基金">社保基金</option>
          <option value="养老基金">养老基金</option>
          <option value="国新诚通">国新诚通</option>
        </select>

        <select
          value={changeFilter}
          onChange={(e) =>
            onChangeFilterChange(e.target.value as 'ALL' | HoldingChangeType)
          }
          className="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 outline-none focus:border-blue-500"
        >
          <option value="ALL">全部动向</option>
          <option value="新进">新进</option>
          <option value="增持">增持</option>
          <option value="减持">减持</option>
          <option value="不变">不变</option>
        </select>

        <button
          type="button"
          onClick={onToggleOnlyCrossHeld}
          className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium transition ${
            onlyCrossHeld
              ? 'border-purple-500/50 bg-purple-500/15 text-purple-300'
              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span>仅看多路交叉重仓</span>
        </button>

        {isHoldingsFiltered && (
          <button
            type="button"
            onClick={onResetFilters}
            className="shrink-0 whitespace-nowrap rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-300 transition hover:bg-amber-500/25"
          >
            重置筛选
          </button>
        )}
      </div>

      {/* Mobile H5 Holdings Card List (md:hidden) */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 md:hidden">
        {displayedRecords.map((r, idx) => {
          const crossCount = crossHeldMap.get(r.tsCode)?.size ?? 0;
          const badgeClass = getChangeBadgeClass(r.changeType);

          return (
            <div
              key={`m-hold-${r.tsCode}-${r.holderName}-${idx}`}
              onClick={() => onOpenDeepStock(r.tsCode)}
              className="bd-card cursor-pointer rounded-xl border p-3 transition hover:border-white/[0.14] active:scale-[0.99]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-white">
                      {r.name}
                    </span>
                    <span className="font-mono text-xs text-slate-300">
                      {r.symbol}
                    </span>
                    {crossCount >= 2 && (
                      <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-xs font-medium text-purple-300">
                        {crossCount}路重仓
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-slate-300">
                    {r.industry} · {r.holderName}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span
                    className="rounded px-2 py-0.5 text-xs font-medium"
                    style={{
                      backgroundColor: `${INSTITUTION_COLORS[r.institution]}28`,
                      color: INSTITUTION_COLORS[r.institution],
                    }}
                  >
                    {r.institution}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs font-medium ${badgeClass}`}
                  >
                    {r.changeType}
                  </span>
                </div>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-[#0B0E14] px-2.5 py-1.5 text-xs tabular-nums">
                <div>
                  <div className="text-xs text-slate-300">参考市值</div>
                  <div className="font-mono font-semibold text-white">
                    {r.marketValueYi.toFixed(2)}亿
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-300">占流通股</div>
                  <div className="font-mono text-slate-200">
                    {r.holdFloatRatio.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-300">较上期增减</div>
                  <div
                    className={`font-mono font-medium ${
                      r.changeAmount > 0
                        ? 'text-red-400'
                        : r.changeAmount < 0
                          ? 'text-emerald-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {r.changeAmount > 0 ? '↑' : r.changeAmount < 0 ? '↓' : ''}
                    {formatWanShares(Math.abs(r.changeAmount))}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
        {filteredRecordsCount === 0 && (
          <div className="bd-card rounded-xl border px-4 py-8 text-center text-xs text-slate-300">
            {holdings.records.length === 0
              ? '暂无季报持仓缓存，请点击上方「同步季报」拉取'
              : '没有匹配的季报持仓记录'}
          </div>
        )}
      </div>

      {/* Desktop Holdings Table (md+) — Compact 6-Column Zero-Horizontal-Scroll */}
      <div className="bd-inset hidden min-h-0 flex-1 overflow-auto rounded-xl border md:block">
        <table className="w-full table-fixed text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-800 bg-[#0b0f17]/95 text-[11px] text-slate-300 backdrop-blur">
            <tr>
              <th className="w-[23%] px-2.5 py-2 font-medium">股票 · 行业</th>
              <th className="w-[29%] px-2 py-2 font-medium">机构 · 股东名称</th>
              <th className="w-[15%] px-2 py-2 text-right font-medium">持股 / 占流通</th>
              <th className="w-[11%] px-2 py-2 text-right font-medium">市值(亿)</th>
              <th className="w-[13%] px-2 py-2 text-right font-medium">较上期(万股)</th>
              <th className="w-[9%] px-2 py-2 text-center font-medium">动向</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {displayedRecords.map((r, idx) => {
              const crossCount = crossHeldMap.get(r.tsCode)?.size ?? 1;
              const badgeClass = getChangeBadgeClass(r.changeType);

              return (
                <tr
                  key={`${r.tsCode}-${r.holderName}-${idx}`}
                  onClick={() => onOpenDeepStock(r.tsCode)}
                  className={`cursor-pointer transition hover:bg-slate-800/50 ${
                    selectedStockCode === r.tsCode ? 'bg-slate-800/60' : ''
                  }`}
                >
                  <td className="px-2.5 py-1.5">
                    <div className="flex items-center gap-1 truncate text-[12.5px] font-semibold text-slate-100">
                      <span className="truncate">{r.name}</span>
                      {crossCount >= 2 && (
                        <span className="shrink-0 rounded bg-purple-500/20 px-1 py-0.2 text-[10px] font-medium text-purple-300">
                          {crossCount}路
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 truncate text-[11px] text-slate-400">
                      <span className="font-mono">{r.symbol}</span>
                      <span className="truncate text-slate-300">{r.industry}</span>
                    </div>
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="inline-block shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: `${INSTITUTION_COLORS[r.institution]}28`,
                          color: INSTITUTION_COLORS[r.institution],
                        }}
                      >
                        {r.institution}
                      </span>
                    </div>
                    <div
                      title={r.holderName}
                      className="mt-0.5 truncate text-[11px] text-slate-300"
                    >
                      {r.holderName}
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                    <div className="text-[12px] text-slate-200">
                      {formatWanShares(r.holdAmount)}
                    </div>
                    <div className="text-[10.5px] text-slate-400">
                      {r.holdFloatRatio.toFixed(2)}%
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-[12px] font-semibold tabular-nums text-white">
                    {r.marketValueYi.toLocaleString('zh-CN', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </td>
                  <td
                    className={`px-2 py-1.5 text-right font-mono text-[11.5px] tabular-nums ${
                      r.changeAmount > 0
                        ? 'text-red-400'
                        : r.changeAmount < 0
                          ? 'text-emerald-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {r.changeAmount > 0 ? '↑' : r.changeAmount < 0 ? '↓' : ''}
                    {formatWanShares(Math.abs(r.changeAmount))}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <span
                      className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ${badgeClass}`}
                    >
                      {r.changeType}
                    </span>
                  </td>
                </tr>
              );
            })}
            {filteredRecordsCount === 0 && (
              <tr>
                <td
                  colSpan={6}
                  className="px-4 py-10 text-center text-slate-300"
                >
                  {holdings.records.length === 0
                    ? '暂无季报持仓缓存，请点击上方「同步季报」拉取'
                    : '没有匹配的季报持仓记录'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!isHoldingsFiltered && filteredRecordsCount > 20 && (
        <div className="flex shrink-0 items-center justify-between rounded-lg border border-white/[0.08] bg-[#131822] px-3 py-1.5 text-[11px] text-slate-300">
          <span>
            前{' '}
            <strong className="font-mono text-slate-200">
              {displayedRecords.length}
            </strong>{' '}
            / 共{' '}
            <strong className="font-mono text-slate-200">
              {filteredRecordsCount}
            </strong>{' '}
            条
          </span>
          <button
            type="button"
            onClick={onToggleShowAll}
            className="rounded border border-slate-600/80 bg-[#1a2230] px-2.5 py-0.5 font-medium text-slate-200 transition hover:border-amber-400/50 hover:text-white"
          >
            {showAllHoldings
              ? '收起至前 20 条'
              : `展开全部 (${filteredRecordsCount}条)`}
          </button>
        </div>
      )}
    </div>
  );
}
