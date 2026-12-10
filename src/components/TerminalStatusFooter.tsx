'use client';

import React, { useEffect, useState } from 'react';
import {
  Activity,
  Command,
  Cpu,
  HelpCircle,
  LayoutGrid,
  Palette,
  ShieldCheck,
  Wifi,
  X,
} from 'lucide-react';
import { isAShareTradingSession } from '@/lib/ashare-time';
import { getGlobalMarketSessionStatus } from '@/lib/global-markets';

interface TerminalStatusFooterProps {
  activeAiPoolsCount: number;
  totalPositionsCount: number;
  combinedAssetsText: string;
  netExposurePct: number;
  syncLatencyMs: number | null;
  feedFailCount: number;
  serverDaemonRunning: boolean;
  theme: 'obsidian' | 'bloomberg';
  density: 'normal' | 'compact';
  onToggleTheme: () => void;
  onToggleDensity: () => void;
  onOpenPalette: () => void;
  onOpenOpsModal: () => void;
  guestSandbox?: boolean;
}

interface MarketClockSnapshot {
  bjTime: string;
  aOpen: boolean;
  hkOpen: boolean;
  hkLabel: string;
  usOpen: boolean;
  usLabel: string;
}

export default function TerminalStatusFooter({
  activeAiPoolsCount,
  totalPositionsCount,
  combinedAssetsText,
  netExposurePct,
  syncLatencyMs,
  feedFailCount,
  serverDaemonRunning,
  theme,
  density,
  onToggleTheme,
  onToggleDensity,
  onOpenPalette,
  onOpenOpsModal,
  guestSandbox = false,
}: TerminalStatusFooterProps) {
  const [clockSnap, setClockSnap] = useState<MarketClockSnapshot>({
    bjTime: '--:--:--',
    aOpen: false,
    hkOpen: false,
    hkLabel: '港股',
    usOpen: false,
    usLabel: '美股',
  });
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const bjTime = now.toLocaleTimeString('zh-CN', {
        hour12: false,
        timeZone: 'Asia/Shanghai',
      });
      const hk = getGlobalMarketSessionStatus('HK', now);
      const us = getGlobalMarketSessionStatus('US', now);
      setClockSnap({
        bjTime,
        aOpen: isAShareTradingSession(now),
        hkOpen: hk.open,
        hkLabel: hk.open ? '港股盘中' : '港股休市',
        usOpen: us.open,
        usLabel: us.open ? '美股盘中' : '美股休市',
      });
    };
    const raf = requestAnimationFrame(updateClock);
    const id = setInterval(updateClock, 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!helpOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHelpOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [helpOpen]);

  const latencyColor =
    feedFailCount > 0
      ? 'text-rose-300'
      : syncLatencyMs === null
        ? 'text-slate-400'
        : syncLatencyMs < 450
          ? 'text-emerald-300'
          : syncLatencyMs < 1200
            ? 'text-amber-300'
            : 'text-rose-300';

  return (
    <>
      <footer className="sticky bottom-0 z-20 hidden flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#080b12]/95 px-3 py-1.5 text-[11px] text-slate-300 shadow-lg backdrop-blur-md tabular-nums lg:flex">
        {/* Left: Live Multi-Market Clocks & Session Dots */}
        <div className="flex flex-wrap items-center gap-2.5 font-mono">
          <span className="font-bold text-slate-200">BJT {clockSnap.bjTime}</span>
          <span className="text-slate-600">|</span>
          <span className="inline-flex items-center gap-1">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                clockSnap.aOpen ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            <span className={clockSnap.aOpen ? 'text-emerald-300' : 'text-slate-400'}>
              A股{clockSnap.aOpen ? '盘中' : '休市'}
            </span>
          </span>
          <span className="hidden items-center gap-1 sm:inline-flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                clockSnap.hkOpen ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            <span className={clockSnap.hkOpen ? 'text-emerald-300' : 'text-slate-400'}>
              {clockSnap.hkLabel}
            </span>
          </span>
          <span className="hidden items-center gap-1 md:inline-flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                clockSnap.usOpen ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            <span className={clockSnap.usOpen ? 'text-emerald-300' : 'text-slate-400'}>
              {clockSnap.usLabel}
            </span>
          </span>
          <span className="hidden items-center gap-1 lg:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
            <span className="text-sky-300">Crypto 24/7</span>
          </span>
        </div>

        {/* Center: Telemetry, Latency & Risk Exposure */}
        <div className="flex flex-wrap items-center gap-3 font-mono">
          {guestSandbox && (
            <span
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-violet-400/30 bg-violet-500/10 px-1.5 py-0.5 text-violet-200"
              title="访客独立沙箱账户（已与主机主账户完全隔离）"
            >
              <ShieldCheck className="h-3 w-3" />
              <span>访客沙箱</span>
            </span>
          )}
          <span className={`inline-flex items-center gap-1 ${latencyColor}`}>
            <Wifi className="h-3 w-3" />
            <span>
              {feedFailCount > 0
                ? `超时×${feedFailCount}`
                : syncLatencyMs !== null
                  ? `${syncLatencyMs}ms`
                  : '--ms'}
            </span>
          </span>

          <button
            type="button"
            onClick={onOpenOpsModal}
            className="inline-flex cursor-pointer items-center gap-1 text-slate-300 transition hover:text-white"
            title="点击打开后台风控守护中心"
          >
            <Cpu
              className={`h-3 w-3 ${
                serverDaemonRunning ? 'text-emerald-400' : 'text-slate-500'
              }`}
            />
            <span>守护:{serverDaemonRunning ? 'ON' : 'OFF'}</span>
          </button>

          <span className="hidden text-slate-300 sm:inline">
            AI <strong className="text-sky-300">{activeAiPoolsCount}/8</strong> · 持仓{' '}
            <strong className="text-amber-300">{totalPositionsCount}</strong>
          </span>

          <span className="hidden text-slate-300 xl:inline">
            联合权益 <strong className="text-white">{combinedAssetsText}</strong> · 净敞口{' '}
            <strong className={netExposurePct >= 0 ? 'text-sky-300' : 'text-purple-300'}>
              {netExposurePct >= 0 ? '+' : ''}
              {netExposurePct}%
            </strong>
          </span>
        </div>

        {/* Right: Quick Controls (Command Palette / Theme / Density / Hotkeys) */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenPalette}
            title="呼出键盘精灵与全局命令面板 (Ctrl+K / 任意代码)"
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-sky-400/35 bg-sky-500/12 px-2 font-mono text-[11px] font-bold text-sky-200 transition hover:bg-sky-500/25"
          >
            <Command className="h-3 w-3" />
            <span>Ctrl+K 精灵</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            title="切换 Obsidian 深曜 / Bloomberg 琥珀主题"
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2 text-[11px] font-semibold text-slate-200 transition hover:border-amber-400/50 hover:text-white"
          >
            <Palette className="h-3 w-3 text-amber-300" />
            <span className="hidden sm:inline">
              {theme === 'obsidian' ? 'Obsidian' : 'Amber'}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleDensity}
            title="切换 标准 / 紧凑 专业看盘密度"
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2 text-[11px] font-semibold text-slate-200 transition hover:border-sky-400/50 hover:text-white"
          >
            <LayoutGrid className="h-3 w-3 text-sky-300" />
            <span className="hidden sm:inline">
              {density === 'normal' ? '标准' : '紧凑'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setHelpOpen((v) => !v)}
            title="查看终端快捷键指南"
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/[0.1] bg-white/[0.04] text-slate-300 transition hover:text-white"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </div>
      </footer>

      {helpOpen && (
        <div
          onClick={() => setHelpOpen(false)}
          className="vfx-modal-backdrop fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="机构交易台快捷键指南"
            onClick={(e) => e.stopPropagation()}
            className="vfx-modal-enter w-full max-w-md space-y-3 rounded-2xl border border-white/[0.12] bg-[#0b0f17] p-5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
              <div className="flex items-center gap-2 font-bold text-white">
                <Activity className="h-4 w-4 text-sky-400" />
                <span>机构交易台快捷键指南</span>
              </div>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'Ctrl+K / /', desc: '呼出全局命令与标的选择面板' },
                { key: '0-9 / A-Z', desc: '直接敲代码呼出同花顺键盘精灵' },
                { key: 'B / S', desc: '切换交易台 买入做多 / 卖出做空' },
                { key: 'F', desc: '放大 / 还原主图 K 线视窗' },
                { key: '↑ / ↓', desc: '在左侧选股池中上下切换标的' },
                { key: 'Esc', desc: '重置视野 / 清空限价 / 关闭弹窗' },
              ].map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#080c13] px-2.5 py-2"
                >
                  <kbd className="rounded border border-sky-400/30 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-sky-200">
                    {item.key}
                  </kbd>
                  <span className="text-right text-[11px] text-slate-300">{item.desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
