'use client';

import React, { useMemo, useState } from 'react';
import { CalendarRange, Flame, Layers, TrendingUp } from 'lucide-react';
import { formatArrowPct, formatArrowYiSmart } from '@/lib/market-utils';
import type { SectorRotation5dPayload, SectorRotationRow } from '@/lib/types';
import TermTip from './TermTip';

type RotationFilter = 'all' | 'streak' | 'turn' | 'outflow';

interface SectorRotation5dCardProps {
  rotation: SectorRotation5dPayload | undefined;
  activeSectorCode?: string;
  onSelectSector?: (code: string, name: string) => void;
}

export default function SectorRotation5dCard({
  rotation,
  activeSectorCode,
  onSelectSector,
}: SectorRotation5dCardProps) {
  const [filter, setFilter] = useState<RotationFilter>('all');
  const [showAll, setShowAll] = useState(false);

  const rows = useMemo(() => rotation?.rows ?? [], [rotation]);
  const dates = useMemo(() => rotation?.dates ?? [], [rotation]);

  const counts = useMemo(() => {
    let streak = 0;
    let turn = 0;
    let outflow = 0;
    for (const r of rows) {
      if (r.streakInflowDays >= 2) streak++;
      if (r.streakInflowDays === 1) turn++;
      if (r.net5dYi < 0) outflow++;
    }
    return { total: rows.length, streak, turn, outflow };
  }, [rows]);

  const filteredRows: SectorRotationRow[] = useMemo(() => {
    const base = rows.filter((r) => {
      if (filter === 'streak') return r.streakInflowDays >= 2;
      if (filter === 'turn') return r.streakInflowDays === 1;
      if (filter === 'outflow') return r.net5dYi < 0;
      return true;
    });
    if (filter === 'streak') {
      return [...base].sort(
        (a, b) => b.streakInflowDays - a.streakInflowDays || b.net5dYi - a.net5dYi
      );
    }
    if (filter === 'outflow') {
      return [...base].sort((a, b) => a.net5dYi - b.net5dYi);
    }
    return base;
  }, [rows, filter]);

  const visibleRows = showAll ? filteredRows : filteredRows.slice(0, 20);

  return (
    <section
      id="sec-rotation"
      className="hud-frame flex h-full min-h-0 flex-col overflow-hidden scroll-mt-16 rounded-2xl border p-3"
    >
      {/* Header */}
      <div className="shrink-0 space-y-1.5 border-b border-slate-800 pb-2">
        <div className="flex flex-nowrap items-center justify-between gap-2 whitespace-nowrap">
          <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-2">
            <CalendarRange className="h-4 w-4 shrink-0 text-indigo-300" aria-hidden="true" />
            <h2 className="text-turbopack truncate text-[15px] font-bold">
              近5日行业资金轮动与连买持久化矩阵
            </h2>
            <TermTip
              term="5日资金轮动与连买持久化"
              desc="对比48个行业连续5个交易日的主力净额变化，区分「单日脉冲诱多」与「多日阶梯式持续吸筹（≥2连买 / 今日拐点转正）」。"
              tip="点击任意行业行，右侧「五周期操盘手法与资金背离」面板会立即联动切换该行业 1月~3年 累计买压轨迹。"
              size="sm"
            />
          </div>
          <span className="shrink-0 whitespace-nowrap rounded bg-[#171d28] px-2 py-0.5 font-mono text-xs text-slate-300">
            连续吸金 {counts.streak} · 今日转正 {counts.turn}
          </span>
        </div>

        <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap">
          <div className="bd-inset inline-flex shrink-0 flex-nowrap whitespace-nowrap rounded-lg border p-0.5 text-xs">
            {(
              [
                { id: 'all', label: `全部 (${counts.total})` },
                { id: 'streak', label: `连续吸金 (${counts.streak})` },
                { id: 'turn', label: `拐点转正 (${counts.turn})` },
                { id: 'outflow', label: `持续派发 (${counts.outflow})` },
              ] as { id: RotationFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 font-semibold transition ${
                  filter === tab.id
                    ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {filteredRows.length > 20 && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="shrink-0 whitespace-nowrap rounded-lg border border-white/[0.1] bg-[#131822] px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:border-indigo-400/50 hover:text-white"
            >
              {showAll ? '收起至前20' : `展开全部 (${filteredRows.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Crisp Side-by-Side 5-Day Matrix (fits 6-col desktop width without horizontal scroll) */}
      {rows.length > 0 ? (
        <div className="mt-2.5 h-[420px] overflow-auto pr-0.5 xl:h-auto xl:min-h-0 xl:flex-1">
          <table className="w-full min-w-[500px] border-collapse text-left text-xs tabular-nums">
            <thead className="sticky top-0 z-10 bg-[#0f131b]">
              <tr className="border-b border-slate-700/80 text-xs text-slate-300">
                <th className="w-6 py-1.5 pr-1 text-center font-mono font-semibold">#</th>
                <th className="py-1.5 pr-2 font-semibold">行业 · 连买</th>
                <th className="px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">5日合计</th>
                {dates.map((d, i) => (
                  <th
                    key={d}
                    className="px-0.5 py-1.5 text-center font-mono font-medium whitespace-nowrap text-slate-200"
                  >
                    {i === dates.length - 1 ? `${d.slice(5)}(今)` : d.slice(5)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {visibleRows.map((row, idx) => {
                const isSel = activeSectorCode === row.code;
                const maxCellAbs = Math.max(
                  5,
                  ...row.days.map((c) => Math.abs(c.netYi))
                );
                return (
                  <tr
                    key={row.code}
                    onClick={() => onSelectSector?.(row.code, row.name)}
                    title={`点击切换「${row.name}」到右侧五周期操盘手法并联动下方持仓`}
                    className={`cursor-pointer transition hover:bg-[#161c28] ${
                      isSel ? 'bg-indigo-500/15 ring-1 ring-inset ring-indigo-400/45' : ''
                    }`}
                  >
                    <td className="py-1.5 pr-1 text-center font-mono text-xs text-slate-400">
                      {idx + 1}
                    </td>
                    <td className="py-1.5 pr-2 whitespace-nowrap">
                      <div className="flex items-center gap-1 font-semibold text-white">
                        {isSel && (
                          <Layers className="h-3 w-3 shrink-0 text-indigo-300" />
                        )}
                        <span className="truncate">{row.name}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        {row.streakInflowDays >= 2 ? (
                          <span className="inline-flex items-center gap-0.5 rounded border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 text-xs font-semibold leading-none text-amber-200">
                            <Flame className="h-2.5 w-2.5 text-amber-300" />
                            {row.streakInflowDays}连买
                          </span>
                        ) : row.streakInflowDays === 1 ? (
                          <span className="inline-flex items-center gap-0.5 rounded border border-red-400/30 bg-red-500/10 px-1.5 py-0.5 text-xs font-semibold leading-none text-red-200">
                            <TrendingUp className="h-2.5 w-2.5" />
                            转正
                          </span>
                        ) : (
                          <span className="text-xs leading-none text-slate-500">流出中</span>
                        )}
                        <div
                          className="inline-flex h-3 items-end gap-[2px] rounded border border-white/[0.06] bg-[#0b0f17] px-1 py-0.5"
                          aria-label="5日资金轨迹"
                        >
                          {row.days.map((c) => {
                            const hPct = Math.max(
                              25,
                              Math.round((Math.abs(c.netYi) / maxCellAbs) * 100)
                            );
                            return (
                              <span
                                key={c.date}
                                style={{ height: `${hPct}%` }}
                                className={`w-1 rounded-[1px] ${
                                  c.netYi >= 0 ? 'bg-red-400' : 'bg-emerald-400'
                                }`}
                              />
                            );
                          })}
                        </div>
                      </div>
                    </td>
                    <td
                      className={`px-1.5 py-1.5 text-right font-mono text-[12px] font-bold whitespace-nowrap ${
                        row.net5dYi >= 0 ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {formatArrowYiSmart(row.net5dYi)}
                    </td>
                    {row.days.map((cell) => {
                      const abs = Math.abs(cell.netYi);
                      const isIn = cell.netYi >= 0;
                      const cellBg = isIn
                        ? abs >= 30
                          ? 'border-red-400/35 bg-red-500/30 text-red-100'
                          : abs >= 10
                            ? 'border-red-500/25 bg-red-500/18 text-red-200'
                            : 'border-red-500/15 bg-red-500/10 text-red-300'
                        : abs >= 30
                          ? 'border-emerald-400/35 bg-emerald-500/30 text-emerald-100'
                          : abs >= 10
                            ? 'border-emerald-500/25 bg-emerald-500/18 text-emerald-200'
                            : 'border-emerald-500/15 bg-emerald-500/10 text-emerald-300';
                      return (
                        <td
                          key={cell.date}
                          className="px-0.5 py-1 text-center font-mono"
                        >
                          <div className={`rounded-md border px-1 py-1 text-xs leading-tight ${cellBg}`}>
                            <div className="font-semibold whitespace-nowrap">
                              {formatArrowYiSmart(cell.netYi)}
                            </div>
                            <div
                              className={`mt-0.5 text-xs font-medium whitespace-nowrap ${
                                cell.changePct > 0
                                  ? 'text-red-300'
                                  : cell.changePct < 0
                                    ? 'text-emerald-300'
                                    : 'text-slate-300'
                              }`}
                            >
                              {formatArrowPct(cell.changePct, 1)}
                            </div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center py-10 text-center text-xs text-slate-300">
          正在同步近5日行业资金轮动持久化序列...
        </div>
      )}
    </section>
  );
}
