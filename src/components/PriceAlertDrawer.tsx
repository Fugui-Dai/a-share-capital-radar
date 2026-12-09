'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, BellRing, Plus, RotateCcw, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import type { PriceAlertCondition, PriceAlertRule } from '@/lib/portfolio-telemetry';

interface PriceAlertDrawerProps {
  open: boolean;
  onClose: () => void;
  rules: PriceAlertRule[];
  soundEnabled: boolean;
  onToggleSound: () => void;
  draftSeed?: {
    market: string;
    symbol: string;
    name: string;
    currentPrice: number;
  } | null;
  onAddRule: (rule: Omit<PriceAlertRule, 'id' | 'createdAt' | 'triggeredAt'>) => void;
  onToggleRule: (id: string) => void;
  onDeleteRule: (id: string) => void;
  onJumpSymbol: (market: string, symbol: string) => void;
}

export default function PriceAlertDrawer({
  open,
  onClose,
  rules,
  soundEnabled,
  onToggleSound,
  draftSeed = null,
  onAddRule,
  onToggleRule,
  onDeleteRule,
  onJumpSymbol,
}: PriceAlertDrawerProps) {
  const [market, setMarket] = useState('A');
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [condition, setCondition] = useState<PriceAlertCondition>('ABOVE');
  const [thresholdInput, setThresholdInput] = useState('');

  useEffect(() => {
    if (!draftSeed) return;
    const raf = requestAnimationFrame(() => {
      setMarket(draftSeed.market);
      setSymbol(draftSeed.symbol);
      setName(draftSeed.name);
      if (draftSeed.currentPrice > 0) {
        setThresholdInput(String(Number((draftSeed.currentPrice * 1.02).toFixed(3))));
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [draftSeed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const sym = symbol.trim().toUpperCase();
    const val = Number(thresholdInput);
    if (!sym || !Number.isFinite(val) || val <= 0) return;
    onAddRule({
      market,
      symbol: sym,
      name: name.trim() || sym,
      condition,
      threshold: val,
      enabled: true,
    });
    setThresholdInput('');
  };

  return createPortal(
    <div
      onClick={onClose}
      className="vfx-modal-backdrop fixed inset-0 z-[82] flex justify-end bg-black/70 backdrop-blur-sm"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="跨市场价格与异动预警雷达"
        onClick={(e) => e.stopPropagation()}
        className="animate-drawer-in flex h-full w-full max-w-md flex-col border-l border-white/[0.12] bg-[#070b13] text-xs shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-400/35 bg-amber-500/15 text-amber-300">
              <BellRing className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">跨市场价格预警雷达</h3>
              <p className="text-[10px] text-slate-400">每次行情轮询自动监测（本地持久化保存）</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleSound}
              title={soundEnabled ? '关闭触发提示音' : '开启触发提示音'}
              className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition ${
                soundEnabled
                  ? 'border-sky-400/45 bg-sky-500/15 text-sky-300'
                  : 'border-white/[0.1] text-slate-400 hover:text-white'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭预警抽屉"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/[0.1] text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Add Form */}
        <form onSubmit={handleSubmit} className="space-y-2.5 border-b border-white/[0.08] bg-[#0b101b] p-4">
          <div className="grid grid-cols-3 gap-2">
            <select
              value={market}
              onChange={(e) => setMarket(e.target.value)}
              className="h-9 rounded-lg border border-white/[0.1] bg-[#060910] px-2 font-semibold text-slate-200 focus:border-sky-400 focus:outline-none"
            >
              <option value="A">A股</option>
              <option value="HK">港股</option>
              <option value="US">美股</option>
              <option value="JP">日股</option>
              <option value="KR">韩股</option>
              <option value="TW">台股</option>
              <option value="FUT">期货</option>
              <option value="CRYPTO">虚拟币</option>
            </select>
            <input
              type="text"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              placeholder="代码如 600519.SH"
              className="col-span-2 h-9 rounded-lg border border-white/[0.1] bg-[#060910] px-2.5 font-mono text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={condition}
              onChange={(e) => setCondition(e.target.value as PriceAlertCondition)}
              className="h-9 rounded-lg border border-white/[0.1] bg-[#060910] px-2 font-semibold text-slate-200 focus:border-sky-400 focus:outline-none"
            >
              <option value="ABOVE">价格上穿 ≥</option>
              <option value="BELOW">价格下破 ≤</option>
              <option value="CHANGE_ABS_UP">日内振幅 ≥ (%)</option>
            </select>
            <input
              type="number"
              step="any"
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
              placeholder={condition === 'CHANGE_ABS_UP' ? '幅度 % 如 5' : '目标价格'}
              className="h-9 rounded-lg border border-white/[0.1] bg-[#060910] px-2.5 font-mono text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={!symbol.trim() || !thresholdInput.trim()}
            className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-sky-600 font-bold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加预警条件</span>
          </button>
        </form>

        {/* Alert Rules List */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
          {rules.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.08] text-slate-400">
              <Bell className="h-5 w-5 text-slate-500" />
              <span>暂无价格预警，可在上方或 K 线面板点击「设预警」创建</span>
            </div>
          ) : (
            rules.map((r) => {
              const condText =
                r.condition === 'ABOVE'
                  ? `上穿 ≥ ${r.threshold}`
                  : r.condition === 'BELOW'
                    ? `下破 ≤ ${r.threshold}`
                    : `振幅 ≥ ${r.threshold}%`;
              const fired = Boolean(r.triggeredAt);
              return (
                <div
                  key={r.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border p-3 transition ${
                    fired
                      ? 'border-amber-400/50 bg-amber-500/12'
                      : r.enabled
                        ? 'border-white/[0.1] bg-[#0b101b]'
                        : 'border-white/[0.06] bg-white/[0.02] opacity-65'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onJumpSymbol(r.market, r.symbol)}
                    className="min-w-0 flex-1 cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-200">
                        {r.market}
                      </span>
                      <strong className="truncate text-slate-100">{r.name}</strong>
                      <span className="font-mono text-[10px] text-slate-400">{r.symbol}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 font-mono text-[11px]">
                      <span className={fired ? 'font-bold text-amber-200' : 'text-sky-300'}>
                        {condText}
                      </span>
                      {fired && (
                        <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[10px] text-amber-100">
                          已触发 @ {r.lastTriggeredPrice ?? '--'}
                        </span>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onToggleRule(r.id)}
                      title={fired || !r.enabled ? '重新启用监控' : '暂停监控'}
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-white/[0.1] text-slate-300 hover:border-sky-400/50 hover:text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteRule(r.id)}
                      title="删除预警"
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-white/[0.1] text-slate-400 hover:border-rose-400/50 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
