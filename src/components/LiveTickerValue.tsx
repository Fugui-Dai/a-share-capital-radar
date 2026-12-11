'use client';

import React, { useEffect, useRef, useState } from 'react';

interface LiveFlashNumberProps {
  value: number;
  format: (n: number) => string;
  className?: string;
  /** Optional subtle pill padding when flashing */
  flashPill?: boolean;
  /** Disable rAF rolling interpolation if desired (still keeps directional flash) */
  roll?: boolean;
  /** Enable red/green directional flash on value change (default true) */
  flash?: boolean;
  /** Roll duration in milliseconds (default 360ms) */
  durationMs?: number;
  /** Subtle roll-in from nearby baseline on initial mount */
  animateOnMount?: boolean;
}

function easeOutExpo(p: number): number {
  return p >= 1 ? 1 : 1 - Math.pow(2, -10 * p);
}

/**
 * 60fps directional flash + smooth easeOutExpo numeric interpolation for live prices,
 * equity, PnL, and institutional KPIs.
 * - Pauses/snaps when document.hidden to save battery
 * - Honors prefers-reduced-motion
 * - Strictly tabular-nums for zero horizontal jitter
 */
export function LiveFlashNumber({
  value,
  format,
  className = '',
  flashPill = true,
  roll = true,
  flash = true,
  durationMs = 360,
  animateOnMount = false,
}: LiveFlashNumberProps) {
  const initialStart =
    animateOnMount && Number.isFinite(value) && value !== 0 ? value * 0.96 : value;
  const [displayVal, setDisplayVal] = useState<number>(initialStart);
  const [flashState, setFlashState] = useState<{ dir: 'up' | 'down' | null; seq: number }>({
    dir: null,
    seq: 0,
  });

  const prevValRef = useRef<number>(initialStart);
  const displayRef = useRef<number>(initialStart);
  const mountedRef = useRef<boolean>(false);

  useEffect(() => {
    const prev = prevValRef.current;
    const isInitialRoll = !mountedRef.current && animateOnMount;
    mountedRef.current = true;

    if (!Number.isFinite(value)) return;
    if (value === prev && !isInitialRoll) return;

    const dir: 'up' | 'down' = value >= prev ? 'up' : 'down';
    prevValRef.current = value;

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const tabHidden = typeof document !== 'undefined' && document.hidden;

    let rafId = 0;
    const startVal = displayRef.current;
    let startTs = 0;
    const effectiveMs = reduceMotion || tabHidden || !roll ? 0 : durationMs;

    const step = (ts: number) => {
      if (startTs === 0) {
        startTs = ts;
        if (flash && !isInitialRoll && value !== prev) {
          setFlashState((s) => ({ dir, seq: s.seq + 1 }));
        }
      }
      if (effectiveMs <= 0 || (typeof document !== 'undefined' && document.hidden)) {
        displayRef.current = value;
        setDisplayVal(value);
        return;
      }
      const p = Math.min(1, (ts - startTs) / effectiveMs);
      const eased = easeOutExpo(p);
      const cur = startVal + (value - startVal) * eased;
      displayRef.current = cur;
      setDisplayVal(cur);
      if (p < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        displayRef.current = value;
        setDisplayVal(value);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      // 动画被中途取消（React StrictMode 开发态的二次挂载、或数值快速连续变化）时，
      // 把基准回退到当前已显示的值，保证下一次 effect 会继续滚动到真实值，
      // 否则首屏 96% 起点会永久停留（如 ¥100万 显示成 96.0万）。
      if (displayRef.current !== value) prevValRef.current = displayRef.current;
    };
  }, [value, roll, flash, durationMs, animateOnMount]);

  const flashCls =
    flash && flashState.dir === 'up'
      ? 'vfx-price-flash-up'
      : flash && flashState.dir === 'down'
        ? 'vfx-price-flash-down'
        : '';

  return (
    <span
      key={flash && flashState.seq > 0 ? `f-${flashState.seq}` : 'steady'}
      className={`inline-block rounded font-mono tabular-nums ${
        flash && flashPill ? 'px-0.5' : ''
      } ${flashCls} ${className}`}
    >
      {format(displayVal)}
    </span>
  );
}

interface AnimatedNumberProps {
  value: number;
  format: (n: number) => string;
  className?: string;
  durationMs?: number;
  animateOnMount?: boolean;
}

/**
 * Clean rolling number without directional red/green flash background —
 * ideal for portfolio KPIs, percentages, Beta, CVaR, and balances.
 */
export function AnimatedNumber({
  value,
  format,
  className = '',
  durationMs = 380,
  animateOnMount = true,
}: AnimatedNumberProps) {
  return (
    <LiveFlashNumber
      value={value}
      format={format}
      className={className}
      flash={false}
      flashPill={false}
      roll
      durationMs={durationMs}
      animateOnMount={animateOnMount}
    />
  );
}
