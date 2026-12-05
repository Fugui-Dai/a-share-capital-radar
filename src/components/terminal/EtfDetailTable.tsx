'use client';

import React, { useState } from 'react';
import { AlertTriangle, LayoutGrid, Table2 } from 'lucide-react';
import type { EtfShareSnapshot } from '@/app/api/etf/shares/route';
import EtfSparkline from '@/components/EtfSparkline';
import { formatArrowPct, formatArrowYiSmart } from '@/lib/market-utils';
import type { EtfRealtimeItem } from '@/lib/types';

function formatYi(yuan: number) {
  return (yuan / 1e8).toFixed(2);
}

function formatCompactYi(yuan: number) {
  const yi = yuan / 1e8;
  return yi >= 100 ? yi.toFixed(0) : yi.toFixed(1);
}

interface EtfDetailTableProps {
  items: EtfRealtimeItem[];
  etfLoading: boolean;
  elapsedMins: number;
  tierFilter: string;
  onTierFilterChange: (tier: string) => void;
  onlyAlerts: boolean;
  onOnlyAlertsChange: (checked: boolean) => void;
  activeThreshold: number;
  thresholdMarkerPct: number;
  selectedEtfCode: string | null;
  shareSnapshotMap: Map<string, EtfShareSnapshot>;
  onSelectEtf: (code: string) => void;
}

const TIER_OPTIONS: { value: string; label: string }[] = [
  { value: 'ALL', label: '全部大盘ETF' },
  { value: '核心主力', label: '沪深300/上证50' },
  { value: '中盘托底', label: '中证500' },
  { value: '小盘流动性', label: '中证1000/2000' },
  { value: '成长/央企', label: '科创/创业/央企' },
];

export default function EtfDetailTable({
  items,
  etfLoading,
  elapsedMins,
  tierFilter,
  onTierFilterChange,
  onlyAlerts,
  onOnlyAlertsChange,
  activeThreshold,
  thresholdMarkerPct,
  selectedEtfCode,
  shareSnapshotMap,
  onSelectEtf,
}: EtfDetailTableProps) {
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  return (
    <div className="space-y-2">
      <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap">
        <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap">
          {TIER_OPTIONS.map((tier) => (
            <button
              key={tier.value}
              type="button"
              onClick={() => onTierFilterChange(tier.value)}
              className={`shrink-0 cursor-pointer whitespace-nowrap rounded px-2.5 py-1 text-xs font-semibold transition ${
                tierFilter === tier.value
                  ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                  : 'bd-inset border text-slate-300 hover:text-white'
              }`}
            >
              {tier.label}
            </button>
          ))}
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-3 whitespace-nowrap">
          <label className="flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap text-xs text-slate-300">
            <input
              type="checkbox"
              checked={onlyAlerts}
              onChange={(e) => onOnlyAlertsChange(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-700 bg-slate-900 accent-red-500"
            />
            <span>仅看放量异动标的</span>
          </label>

          <div className="bd-inset hidden shrink-0 flex-nowrap whitespace-nowrap rounded-lg border p-0.5 text-xs md:inline-flex">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 font-semibold transition ${
                viewMode === 'grid'
                  ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <LayoutGrid className="h-3 w-3 shrink-0" />
              <span>方阵</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 font-semibold transition ${
                viewMode === 'table'
                  ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Table2 className="h-3 w-3 shrink-0" />
              <span>表格</span>
            </button>
          </div>
        </div>
      </div>

      {/* Mobile H5 Card List (md:hidden) */}
      <div className="h-[400px] space-y-2 overflow-y-auto pr-1 md:hidden">
        {items.map((item) => {
          const isUp = item.changePct > 0;
          const isDown = item.changePct < 0;
          const pctColor = isUp
            ? 'text-red-400'
            : isDown
              ? 'text-emerald-400'
              : 'text-slate-300';
          const shareSnap = shareSnapshotMap.get(item.code);
          return (
            <div
              key={`m-etf-${item.code}`}
              onClick={() => onSelectEtf(item.code)}
              className={`cursor-pointer rounded-xl border p-3 transition active:scale-[0.99] ${
                item.signalLevel === 'ALERT'
                  ? 'border-red-500/40 bg-red-500/[0.06]'
                  : 'bd-card hover:border-white/[0.14]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-white">
                      {item.name}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-300">
                      {item.tier}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-slate-300">
                    {item.tsCode} · {item.indexName}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className={`text-sm font-bold ${pctColor}`}>
                    {item.price.toFixed(3)}
                  </div>
                  <div className={`text-xs font-semibold ${pctColor}`}>
                    {isUp ? '↑' : isDown ? '↓' : ''}
                    {Math.abs(item.changePct).toFixed(2)}%
                  </div>
                </div>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-[#0B0E14] px-2.5 py-2 text-xs tabular-nums">
                <div>
                  <div className="text-xs text-slate-300">今日 / 20日均</div>
                  <div className="font-mono font-medium text-slate-200">
                    {formatYi(item.turnoverYuan)} /{' '}
                    {formatYi(item.avg20dTurnoverYuan)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-300">同时段量比</div>
                  <div
                    className={`font-mono font-semibold ${
                      item.signalLevel === 'ALERT'
                        ? 'text-red-400'
                        : item.signalLevel === 'WATCH'
                          ? 'text-amber-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {item.volumeRatio.toFixed(2)}x
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-300">净申赎</div>
                  <div className="font-mono text-slate-200">
                    {shareSnap &&
                    shareSnap.sharePeriodType === 'daily' &&
                    shareSnap.latestSharesYi > 0 ? (
                      <span
                        className={
                          shareSnap.dailyNetFlowYi >= 0
                            ? 'text-red-400'
                            : 'text-emerald-400'
                        }
                      >
                        {shareSnap.dailyNetFlowYi >= 0 ? '↑' : '↓'}
                        {Math.abs(shareSnap.dailyNetFlowYi).toFixed(1)}亿
                      </span>
                    ) : (
                      <span className="text-slate-300">
                        {shareSnap?.qtrNetSubYiShares !== null &&
                        shareSnap?.qtrNetSubYiShares !== undefined
                          ? `季${shareSnap.qtrNetSubYiShares >= 0 ? '+' : ''}${shareSnap.qtrNetSubYiShares}亿份`
                          : item.market === 'sz'
                            ? '深市季报'
                            : '--'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between text-xs">
                <span
                  className={
                    item.signalLevel === 'ALERT'
                      ? 'font-medium text-red-300'
                      : item.signalLevel === 'WATCH'
                        ? 'font-medium text-amber-300'
                        : 'text-slate-300'
                  }
                >
                  {item.signalReason}
                </span>
              </div>
            </div>
          );
        })}
        {items.length === 0 && (
          <div className="bd-card rounded-xl border px-4 py-8 text-center text-xs text-slate-300">
            {etfLoading ? '正在拉取实时 ETF 行情...' : '当前筛选条件下暂无数据'}
          </div>
        )}
      </div>

      {/* Desktop 6x2 Compact Pulse Matrix (md+ when viewMode === 'grid') */}
      {viewMode === 'grid' ? (
        <div className="hidden gap-2 md:grid md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {items.map((item) => {
            const isUp = item.changePct > 0;
            const isDown = item.changePct < 0;
            const pctColor = isUp
              ? 'text-red-400'
              : isDown
                ? 'text-emerald-400'
                : 'text-slate-300';
            const shareSnap = shareSnapshotMap.get(item.code);
            const litBlocks = Math.max(
              1,
              Math.min(5, Math.ceil((item.volumeRatio / Math.max(1.5, activeThreshold)) * 3.5))
            );
            const isSelected = selectedEtfCode === item.code;

            return (
              <div
                key={`tile-${item.code}`}
                onClick={() => onSelectEtf(item.code)}
                className={`group flex cursor-pointer flex-col justify-between rounded-xl border p-2.5 tabular-nums transition ${
                  isSelected
                    ? 'border-cyan-400/75 bg-[#151d2e] ring-1 ring-cyan-400/35'
                    : item.signalLevel === 'ALERT'
                      ? 'border-red-500/45 bg-gradient-to-br from-red-500/[0.08] to-[#101520] hover:border-red-400/75'
                      : item.signalLevel === 'WATCH'
                        ? 'border-amber-500/35 bg-gradient-to-br from-amber-500/[0.05] to-[#101520] hover:border-amber-400/65'
                        : 'border-white/[0.08] bg-[#101520] hover:border-indigo-400/45 hover:bg-[#141b29]'
                }`}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-bold text-white group-hover:text-cyan-200">
                      {item.name}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 truncate font-mono text-xs text-slate-400">
                      <span>{item.code}</span>
                      <span>·</span>
                      <span className="truncate text-slate-300">{item.indexName}</span>
                    </div>
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-xs font-medium text-slate-400">
                    {item.tier}
                  </span>
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-1.5">
                  <div className="min-w-0">
                    <div className={`font-mono text-base font-bold leading-none ${pctColor}`}>
                      {item.price.toFixed(3)}
                    </div>
                    <span
                      className={`mt-1 inline-block rounded px-1 py-0.5 font-mono text-xs font-bold leading-none ${
                        isUp
                          ? 'bg-red-500/15 text-red-300'
                          : isDown
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {isUp ? '↑' : isDown ? '↓' : ''}
                      {Math.abs(item.changePct).toFixed(2)}%
                    </span>
                  </div>

                  <div className="w-[82px] shrink-0 overflow-hidden [&>svg]:h-7 [&>svg]:w-full">
                    <EtfSparkline
                      points={item.sparkline}
                      prevClose={item.prevClose}
                      currentPrice={item.price}
                      elapsedRatio={elapsedMins / 240}
                    />
                  </div>
                </div>

                {/* Inline 5-Segment Volume Ratio Bar (flat, no nested box) */}
                <div className="mt-1.5 flex items-center gap-1.5">
                  <span className="shrink-0 text-xs text-slate-400">量比</span>
                  <div className="flex flex-1 items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((idx) => {
                      const active = idx <= litBlocks;
                      return (
                        <span
                          key={idx}
                          className={`h-1.5 flex-1 rounded-[2px] transition-colors ${
                            active
                              ? item.signalLevel === 'ALERT'
                                ? 'bg-red-500'
                                : item.signalLevel === 'WATCH'
                                  ? 'bg-amber-400'
                                  : 'bg-sky-400/80'
                              : 'bg-slate-800'
                          }`}
                        />
                      );
                    })}
                  </div>
                  <span
                    className={`shrink-0 font-mono text-xs font-bold ${
                      item.signalLevel === 'ALERT'
                        ? 'text-red-400'
                        : item.signalLevel === 'WATCH'
                          ? 'text-amber-300'
                          : 'text-slate-200'
                    }`}
                  >
                    {item.volumeRatio.toFixed(2)}x
                  </span>
                </div>

                {/* Flat 3-Cell Micro Telemetry Row (border divider instead of nested cages) */}
                <div className="mt-1.5 grid grid-cols-3 gap-1 border-t border-white/[0.06] pt-1.5 text-xs">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-400">成交/20均</div>
                    <div className="truncate font-mono font-semibold text-slate-200">
                      {formatCompactYi(item.turnoverYuan)}/{formatCompactYi(item.avg20dTurnoverYuan)}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-slate-400">机构占比</div>
                    <div className="font-mono font-semibold text-blue-300">
                      {shareSnap?.instRatioPct !== null &&
                      shareSnap?.instRatioPct !== undefined
                        ? `${shareSnap.instRatioPct}%`
                        : '--'}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-slate-400">日净流</div>
                    <div className="truncate font-mono font-semibold">
                      {shareSnap &&
                      shareSnap.sharePeriodType === 'daily' &&
                      shareSnap.latestSharesYi > 0 ? (
                        <span
                          className={
                            shareSnap.dailyNetFlowYi > 0
                              ? 'text-red-400'
                              : shareSnap.dailyNetFlowYi < 0
                                ? 'text-emerald-400'
                                : 'text-slate-300'
                          }
                        >
                          {formatArrowYiSmart(shareSnap.dailyNetFlowYi)}
                        </span>
                      ) : (
                        <span className="text-slate-300">
                          {shareSnap?.qtrNetSubYiShares !== null &&
                          shareSnap?.qtrNetSubYiShares !== undefined
                            ? `季${shareSnap.qtrNetSubYiShares >= 0 ? '+' : ''}${shareSnap.qtrNetSubYiShares}亿`
                            : item.market === 'sz'
                              ? '深市季报'
                              : '--'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-1 flex items-center justify-between gap-1 text-xs">
                  {item.signalLevel === 'ALERT' ? (
                    <span className="inline-flex min-w-0 items-center gap-1 font-medium text-red-300">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span className="truncate">{item.signalReason}</span>
                    </span>
                  ) : item.signalLevel === 'WATCH' ? (
                    <span className="truncate font-medium text-amber-300">
                      {item.signalReason}
                    </span>
                  ) : (
                    <span className="truncate text-slate-400">
                      {item.signalReason}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {items.length === 0 && (
            <div className="col-span-full rounded-xl border border-white/[0.08] bg-[#101520] px-4 py-8 text-center text-xs text-slate-300">
              {etfLoading ? '正在拉取实时 ETF 行情...' : '当前筛选条件下暂无数据'}
            </div>
          )}
        </div>
      ) : (
      <div className="bd-inset hidden h-[320px] overflow-auto rounded-xl border md:block">
        <table className="w-full min-w-[1060px] text-left text-[13px]">
          <thead className="sticky top-0 z-10 border-b border-slate-800 bg-[#0b0f17]/95 text-slate-200 backdrop-blur">
            <tr>
              <th className="px-4 py-3 font-medium">代码 / 名称</th>
              <th className="px-3 py-3 font-medium">分时走势(虚线=昨收)</th>
              <th className="px-3 py-3 font-medium">梯队</th>
              <th className="px-3 py-3 text-right font-medium">最新价</th>
              <th className="px-3 py-3 text-right font-medium">涨跌幅</th>
              <th className="px-3 py-3 text-right font-medium">今日成交(亿)</th>
              <th className="px-3 py-3 text-right font-medium">20日均(亿)</th>
              <th className="px-3 py-3 text-right font-medium">机构占比</th>
              <th className="px-3 py-3 text-right font-medium">日净流 / 份额</th>
              <th
                className="px-3 py-3 font-medium"
                title="当天成交量除以近5日平均成交量的倍数，越大说明越异常放量"
              >
                放量倍数(虚线={activeThreshold}倍)
              </th>
              <th className="px-4 py-3 font-medium">护盘信号</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {items.map((item) => {
              const isUp = item.changePct > 0;
              const isDown = item.changePct < 0;
              const pctColor = isUp
                ? 'text-red-400'
                : isDown
                  ? 'text-emerald-400'
                  : 'text-slate-300';
              const ratioPct = Math.min(100, (item.volumeRatio / 3) * 100);
              const shareSnap = shareSnapshotMap.get(item.code);

              return (
                <tr
                  key={item.code}
                  onClick={() => onSelectEtf(item.code)}
                  className={`cursor-pointer transition hover:bg-slate-800/50 ${
                    selectedEtfCode === item.code ? 'bg-slate-800/60' : ''
                  } ${
                    item.signalLevel === 'ALERT'
                      ? 'border-l-2 border-l-red-500 bg-red-500/[0.06]'
                      : ''
                  }`}
                >
                  <td className="px-4 py-3">
                    <div className="text-[13px] font-medium text-slate-100">
                      <span className="transition hover:text-cyan-300">
                        {item.name}
                      </span>
                    </div>
                    <div className="tabular-nums text-xs text-slate-300">
                      {item.tsCode} · {item.indexName}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <EtfSparkline
                      points={item.sparkline}
                      prevClose={item.prevClose}
                      currentPrice={item.price}
                      elapsedRatio={elapsedMins / 240}
                    />
                  </td>
                  <td className="px-3 py-3">
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                      {item.tier}
                    </span>
                  </td>
                  <td
                    className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${pctColor}`}
                  >
                    {item.price.toFixed(3)}
                  </td>
                  <td
                    className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${pctColor}`}
                  >
                    {formatArrowPct(item.changePct, 2)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-200">
                    {formatYi(item.turnoverYuan)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-300">
                    {formatYi(item.avg20dTurnoverYuan)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-blue-300">
                    {shareSnap?.instRatioPct !== null &&
                    shareSnap?.instRatioPct !== undefined
                      ? `${shareSnap.instRatioPct}%`
                      : '--'}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums">
                    {shareSnap ? (
                      shareSnap.sharePeriodType === 'daily' &&
                      shareSnap.latestSharesYi > 0 ? (
                        <div>
                          <div
                            className={`font-semibold ${
                              shareSnap.dailyNetFlowYi > 0
                                ? 'text-red-400'
                                : shareSnap.dailyNetFlowYi < 0
                                  ? 'text-emerald-400'
                                  : 'text-slate-300'
                            }`}
                          >
                            {formatArrowYiSmart(shareSnap.dailyNetFlowYi)}
                          </div>
                          <div className="text-xs text-slate-300">
                            {shareSnap.latestSharesYi.toFixed(1)}亿份
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-300">
                          {shareSnap.qtrNetSubYiShares !== null
                            ? `季${shareSnap.qtrNetSubYiShares >= 0 ? '+' : ''}${shareSnap.qtrNetSubYiShares}亿份`
                            : item.market === 'sz'
                              ? '深市季报'
                              : '--'}
                        </div>
                      )
                    ) : (
                      <span className="text-slate-300">--</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-11 font-mono font-semibold tabular-nums ${
                          item.signalLevel === 'ALERT'
                            ? 'text-red-400'
                            : item.signalLevel === 'WATCH'
                              ? 'text-amber-400'
                              : 'text-slate-300'
                        }`}
                      >
                        {item.volumeRatio.toFixed(2)}x
                      </span>
                      <div className="relative h-2 w-24 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            item.signalLevel === 'ALERT'
                              ? 'bg-red-500'
                              : item.signalLevel === 'WATCH'
                                ? 'bg-amber-400'
                                : 'bg-slate-500'
                          }`}
                          style={{ width: `${ratioPct}%` }}
                        />
                        <div
                          className="absolute top-0 bottom-0 border-l border-dashed border-red-300/90"
                          style={{ left: `${thresholdMarkerPct}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {item.signalLevel === 'ALERT' ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-red-500/15 px-2 py-1 text-xs font-medium text-red-300 ring-1 ring-red-500/30">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {item.signalReason}
                      </span>
                    ) : item.signalLevel === 'WATCH' ? (
                      <span className="inline-flex items-center rounded-md bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-300">
                        {item.signalReason}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-300">
                        {item.signalReason}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td
                  colSpan={11}
                  className="px-4 py-10 text-center text-slate-300"
                >
                  {etfLoading
                    ? '正在拉取实时 ETF 行情...'
                    : '当前筛选条件下暂无数据'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}
