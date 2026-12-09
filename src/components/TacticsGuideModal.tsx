'use client';

import React from 'react';
import { BookOpen, ShieldAlert, Sparkles, TrendingUp, X } from 'lucide-react';
import { TACTICS_ENCYCLOPEDIA, type TacticTone } from '@/lib/market-tactics-detector';

interface TacticsGuideModalProps {
  open: boolean;
  onClose: () => void;
}

function toneBorder(tone: TacticTone): string {
  switch (tone) {
    case 'danger':
      return 'border-emerald-400/30 bg-emerald-500/[0.06]';
    case 'opportunity':
      return 'border-red-400/30 bg-red-500/[0.06]';
    case 'caution':
      return 'border-amber-400/30 bg-amber-500/[0.06]';
    case 'trend':
      return 'border-sky-400/30 bg-sky-500/[0.06]';
    default:
      return 'border-white/[0.08] bg-white/[0.03]';
  }
}

function toneBadge(tone: TacticTone): string {
  switch (tone) {
    case 'danger':
      return 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40';
    case 'opportunity':
      return 'bg-red-500/20 text-red-200 border-red-400/40';
    case 'caution':
      return 'bg-amber-500/20 text-amber-200 border-amber-400/40';
    case 'trend':
      return 'bg-sky-500/20 text-sky-200 border-sky-400/40';
    default:
      return 'bg-white/[0.08] text-slate-200 border-white/[0.15]';
  }
}

export default function TacticsGuideModal({ open, onClose }: TacticsGuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="h5-safe-bottom flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-white/[0.12] bg-[#0a0e17] shadow-2xl sm:max-h-[86vh] sm:rounded-2xl sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3 sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <BookOpen className="h-4 w-4 shrink-0 text-amber-300" />
            <h2 className="truncate text-sm font-black text-white">
              A 股主力 / 游资 / 量化 8 大经典套路速查图鉴
            </h2>
            <span className="hidden whitespace-nowrap rounded bg-white/[0.06] px-2 py-0.5 text-[11px] text-slate-300 sm:inline">
              系统已在交易台实时自动识别，点击标的即亮灯预警
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04] text-slate-300 transition hover:bg-white/[0.1] hover:text-white"
            aria-label="关闭图鉴"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3.5 sm:p-5 md:grid-cols-2">
          {TACTICS_ENCYCLOPEDIA.map((item, idx) => (
            <div
              key={item.id}
              className={`flex flex-col justify-between rounded-xl border p-3.5 text-xs ${toneBorder(
                item.tone
              )}`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-bold text-slate-400">
                      0{idx + 1}
                    </span>
                    <span className="text-sm font-black text-white">{item.name}</span>
                  </div>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded border px-2 py-0.5 text-[10px] font-bold ${toneBadge(
                      item.tone
                    )}`}
                  >
                    {item.shortTag}
                  </span>
                </div>

                <div className="space-y-1 text-[11px] leading-relaxed">
                  <p className="text-slate-200">
                    <span className="font-bold text-slate-400">盘口铁证：</span>
                    {item.orderbookSign}
                  </p>
                  <p className="text-slate-200">
                    <span className="font-bold text-slate-400">K线形态：</span>
                    {item.klineSign}
                  </p>
                  <p className="text-slate-300">
                    <span className="font-bold text-amber-300/90">散户为何中招：</span>
                    {item.whyRetailFalls}
                  </p>
                </div>
              </div>

              <div className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-white/[0.08] bg-[#080b12]/80 px-2.5 py-2 text-[11px] font-semibold text-white">
                {item.tone === 'danger' ? (
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : item.tone === 'opportunity' ? (
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                ) : (
                  <TrendingUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                )}
                <span>反制口诀：{item.counterMove}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
