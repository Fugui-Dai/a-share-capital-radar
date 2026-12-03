'use client';

import React, { useMemo, useState } from 'react';
import { PieChart } from 'lucide-react';
import TermTip from '@/components/TermTip';
import { INSTITUTION_COLORS } from '@/lib/constants';
import { formatYiSmart } from '@/lib/market-utils';
import {
  HoldingsSummary,
  InstitutionCategory,
} from '@/lib/types';

export interface DonutSlice {
  key: string;
  label: string;
  value: number;
  color: string;
  subLabel?: string;
}

interface StructureDonutCardProps {
  holdings: HoldingsSummary | null;
  onSelectInstitution?: (inst: InstitutionCategory) => void;
}

function formatSliceValue(value: number, unitSuffix: '亿' | '席' | '笔'): string {
  if (unitSuffix === '席' || unitSuffix === '笔') return `${Math.round(value)}${unitSuffix}`;
  if (value >= 10000) return `${(value / 10000).toFixed(2)}万亿`;
  return formatYiSmart(value);
}

function DonutPanel({
  title,
  centerValue,
  centerUnit,
  slices,
  unitSuffix,
  emptyText = '暂无数据',
  onClickSlice,
}: {
  title: string;
  centerValue: string;
  centerUnit: string;
  slices: DonutSlice[];
  unitSuffix: '亿' | '席' | '笔';
  emptyText?: string;
  onClickSlice?: (key: string) => void;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const total = useMemo(
    () => slices.reduce((s, x) => s + Math.max(0, x.value), 0),
    [slices]
  );

  const radius = 38;
  const strokeWidth = 14;
  const hoverStrokeWidth = 17;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    if (total <= 0) return [];
    let offsetAcc = 0;
    return slices
      .filter((s) => s.value > 0)
      .map((s) => {
        const pct = (s.value / total) * 100;
        const dashLen = (s.value / total) * circumference;
        const seg = {
          ...s,
          pct,
          dashArray: `${dashLen.toFixed(2)} ${(circumference - dashLen).toFixed(2)}`,
          dashOffset: (-offsetAcc).toFixed(2),
        };
        offsetAcc += dashLen;
        return seg;
      });
  }, [slices, total, circumference]);

  const activeSlice = segments.find((s) => s.key === hoveredKey) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col justify-between py-1">
      <div className="flex shrink-0 items-center justify-between gap-2 text-xs">
        <span className="truncate font-semibold text-slate-200">{title}</span>
      </div>

      {segments.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-4 text-xs text-slate-300">
          {emptyText}
        </div>
      ) : (
        <div className="mt-1.5 flex min-h-0 flex-1 items-center gap-3">
          {/* Compact SVG Ring */}
          <div className="relative h-[82px] w-[82px] shrink-0 xl:h-[88px] xl:w-[88px]">
            <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
              <circle
                cx={50}
                cy={50}
                r={radius}
                fill="none"
                stroke="#1e293b"
                strokeWidth={strokeWidth}
              />
              {segments.map((seg) => (
                <circle
                  key={seg.key}
                  cx={50}
                  cy={50}
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={hoveredKey === seg.key ? hoverStrokeWidth : strokeWidth}
                  strokeDasharray={seg.dashArray}
                  strokeDashoffset={seg.dashOffset}
                  className="cursor-pointer transition-all duration-150"
                  onMouseEnter={() => setHoveredKey(seg.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => onClickSlice?.(seg.key)}
                />
              ))}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-1.5 text-center">
              <span className="font-mono text-xs font-bold text-white tabular-nums">
                {activeSlice ? `${activeSlice.pct.toFixed(1)}%` : centerValue}
              </span>
              <span className="max-w-full truncate text-xs text-slate-300">
                {activeSlice ? activeSlice.label : centerUnit}
              </span>
            </div>
          </div>

          {/* Compact Interactive Legend */}
          <div className="min-h-0 min-w-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
            {segments.map((seg) => (
              <button
                key={seg.key}
                type="button"
                onMouseEnter={() => setHoveredKey(seg.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onClick={() => onClickSlice?.(seg.key)}
                className={`flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-left text-xs transition ${
                  hoveredKey === seg.key ? 'bg-slate-800/80' : 'hover:bg-slate-900/90'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate text-slate-200">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="truncate">{seg.label}</span>
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-slate-100">
                  {seg.pct.toFixed(1)}%
                  <span className="ml-1 hidden text-slate-300 sm:inline">
                    ({formatSliceValue(seg.value, unitSuffix)})
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function StructureDonutCard({
  holdings,
  onSelectInstitution,
}: StructureDonutCardProps) {
  const activeAddRecords = useMemo(
    () =>
      (holdings?.records ?? []).filter(
        (r) => r.changeType === '新进' || r.changeType === '增持'
      ),
    [holdings]
  );

  const activeInstSlices = useMemo<DonutSlice[]>(() => {
    if (!holdings) return [];
    const map = new Map<InstitutionCategory, number>();
    for (const r of activeAddRecords) {
      map.set(r.institution, (map.get(r.institution) ?? 0) + r.marketValueYi);
    }
    return Array.from(map.entries())
      .map(([inst, mv]) => ({
        key: inst,
        label: inst,
        value: Number(mv.toFixed(2)),
        color: INSTITUTION_COLORS[inst] ?? '#94a3b8',
      }))
      .sort((a, b) => b.value - a.value);
  }, [holdings, activeAddRecords]);

  const totalInstSlices = useMemo<DonutSlice[]>(() => {
    if (!holdings) return [];
    return holdings.byInstitution
      .map((b) => ({
        key: b.institution,
        label: b.institution,
        value: Number(b.marketValueYi.toFixed(2)),
        color: INSTITUTION_COLORS[b.institution] ?? '#94a3b8',
      }))
      .sort((a, b) => b.value - a.value);
  }, [holdings]);

  const activeTotalYi = useMemo(
    () => activeAddRecords.reduce((s, r) => s + r.marketValueYi, 0),
    [activeAddRecords]
  );

  return (
    <section className="bd-card flex h-full flex-col gap-2.5 rounded-xl border p-3.5">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <PieChart className="h-4 w-4 shrink-0 text-purple-400" />
          <h2 className="text-turbopack truncate text-[15px] font-bold">
            各路机构持仓结构
          </h2>
          <TermTip
            term="国家队持仓结构"
            desc="上方环图看本季谁在新买加仓，下方环图看各路资金（含四大行）总底仓分布。"
            tip="点击任意颜色扇区，可一键筛选下方对应机构的持股明细。"
            size="sm"
          />
          <span className="shrink-0 whitespace-nowrap rounded bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-200">
            {holdings?.reportPeriod ?? '--'} 季报
          </span>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col divide-y divide-slate-700/60">
        <div className="min-h-0 flex-1 pb-2">
          <DonutPanel
            title="本季谁在加仓（新买+增持）"
            centerValue={
              holdings ? formatSliceValue(activeTotalYi, '亿') : '--'
            }
            centerUnit="加仓市值"
            slices={activeInstSlices}
            unitSuffix="亿"
            emptyText="暂无本季加仓数据"
            onClickSlice={(k) => onSelectInstitution?.(k as InstitutionCategory)}
          />
        </div>

        <div className="min-h-0 flex-1 pt-2">
          <DonutPanel
            title="国家队各路总持仓（含四大行）"
            centerValue={
              holdings
                ? formatSliceValue(holdings.totalMarketValueYi, '亿')
                : '--'
            }
            centerUnit="合并持仓"
            slices={totalInstSlices}
            unitSuffix="亿"
            emptyText="暂无季报持仓数据"
            onClickSlice={(k) => onSelectInstitution?.(k as InstitutionCategory)}
          />
        </div>
      </div>
    </section>
  );
}
