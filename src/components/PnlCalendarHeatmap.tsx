'use client';

import React, { useMemo } from 'react';
import { CalendarDays } from 'lucide-react';
import { buildDailyPnlCalendar } from '@/lib/portfolio-telemetry';

interface PnlCalendarHeatmapProps {
  fills: { date: string; realizedPnlRmb: number | null }[];
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}

function fmtSigned(v: number): string {
  const s = v > 0 ? '+' : v < 0 ? '-' : '';
  const abs = Math.abs(Math.round(v)).toLocaleString('zh-CN');
  return `${s}¥${abs}`;
}

export default function PnlCalendarHeatmap({
  fills,
  selectedDate,
  onSelectDate,
}: PnlCalendarHeatmapProps) {
  const cal = useMemo(() => buildDailyPnlCalendar(fills, 84), [fills]);

  // Group 84 days into 12 weekly columns x 7 days
  const weeks = useMemo(() => {
    const cols: (typeof cal.cells)[] = [];
    for (let i = 0; i < cal.cells.length; i += 7) {
      cols.push(cal.cells.slice(i, i + 7));
    }
    return cols;
  }, [cal]);

  const cellStyle = (level: number, active: boolean) => {
    const ring = active ? 'ring-2 ring-sky-300' : '';
    switch (level) {
      case 3:
        return `bg-red-500 border-red-400/70 ${ring}`;
      case 2:
        return `bg-red-500/65 border-red-400/45 ${ring}`;
      case 1:
        return `bg-red-500/32 border-red-400/30 ${ring}`;
      case -3:
        return `bg-emerald-500 border-emerald-400/70 ${ring}`;
      case -2:
        return `bg-emerald-500/65 border-emerald-400/45 ${ring}`;
      case -1:
        return `bg-emerald-500/32 border-emerald-400/30 ${ring}`;
      default:
        return `bg-white/[0.04] border-white/[0.06] ${ring}`;
    }
  };

  const selectedCell = useMemo(
    () => (selectedDate ? cal.cells.find((c) => c.date === selectedDate) ?? null : null),
    [cal.cells, selectedDate]
  );

  return (
    <div className="v5-hud-panel flex h-full flex-col justify-between rounded-2xl p-3.5 text-xs">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-sky-400" />
          <span className="font-bold text-white">每日盈亏日历热力图 (近 12 周)</span>
          {selectedDate && (
            <button
              type="button"
              onClick={() => onSelectDate(null)}
              className="cursor-pointer rounded bg-sky-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-200 hover:bg-sky-500/30"
            >
              仅看 {selectedDate} · 清除
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
          <span className="text-slate-400">
            赢 <strong className="text-red-400">{cal.winDays}天</strong> · 亏{' '}
            <strong className="text-emerald-400">{cal.lossDays}天</strong>
          </span>
          <span className="text-slate-400">
            累计{' '}
            <strong className={cal.totalPnlRmb >= 0 ? 'text-red-400' : 'text-emerald-400'}>
              {fmtSigned(cal.totalPnlRmb)}
            </strong>
          </span>
        </div>
      </div>

      {selectedCell && (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/35 bg-sky-500/[0.08] px-3 py-1.5 font-mono text-[11px]">
          <span className="font-semibold text-sky-200">{selectedCell.date} 单日详情</span>
          <span className="text-slate-300">平仓 {selectedCell.tradesCount} 笔</span>
          <span className={selectedCell.pnlRmb >= 0 ? 'font-bold text-red-400' : 'font-bold text-emerald-400'}>
            净盈亏 {fmtSigned(selectedCell.pnlRmb)}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {weeks.map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-1.5">
              {week.map((day) => {
                const isSelected = selectedDate === day.date;
                const title =
                  day.tradesCount > 0
                    ? `${day.date} | ${day.tradesCount}笔平仓 | 净盈亏 ${fmtSigned(day.pnlRmb)}`
                    : `${day.date} | 无已平仓成交`;
                return (
                  <button
                    key={day.date}
                    type="button"
                    title={title}
                    onClick={() =>
                      day.tradesCount > 0
                        ? onSelectDate(isSelected ? null : day.date)
                        : undefined
                    }
                    className={`h-4 w-4 rounded-[3px] border transition ${
                      day.tradesCount > 0 ? 'cursor-pointer hover:scale-125' : 'cursor-default'
                    } ${cellStyle(day.level, isSelected)}`}
                    aria-label={title}
                  />
                );
              })}
            </div>
          ))}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
          <span>亏损</span>
          <span className="h-2.5 w-2.5 rounded-[2px] bg-emerald-500" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-emerald-500/45" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-white/[0.06]" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-red-500/45" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-red-500" />
          <span>盈利</span>
        </div>
      </div>
    </div>
  );
}
