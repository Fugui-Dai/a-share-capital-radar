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
}

/**
 * 60fps directional flash + smooth cubic-out numeric roll for live prices, equity, and PnL.
 * Strictly respects Next.js 16 / React 19 rules (no Date.now() in render; no sync setState in effect)
 * and honors prefers-reduced-motion.
 */
export function LiveFlashNumber({
  value,
  format,
  className = '',
  flashPill = true,
  roll = true,
}: LiveFlashNumberProps) {
  const [displayVal, setDisplayVal] = useState<number>(value);
  const [flashState, setFlashState] = useState<{ dir: 'up' | 'down' | null; seq: number }>({
    dir: null,
    seq: 0,
  });

  const prevValRef = useRef<number>(value);
  const displayRef = useRef<number>(value);

  useEffect(() => {
    const prev = prevValRef.current;
    if (!Number.isFinite(value) || value === prev) return;
    const dir: 'up' | 'down' = value > prev ? 'up' : 'down';
    prevValRef.current = value;

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const startVal = displayRef.current;
    let startTs = 0;
    const durationMs = reduceMotion || !roll ? 0 : 340;

    const step = (ts: number) => {
      if (startTs === 0) {
        startTs = ts;
        setFlashState((s) => ({ dir, seq: s.seq + 1 }));
      }
      if (durationMs <= 0) {
        displayRef.current = value;
        setDisplayVal(value);
        return;
      }
      const p = Math.min(1, (ts - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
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
    return () => cancelAnimationFrame(rafId);
  }, [value, roll]);

  const flashCls =
    flashState.dir === 'up'
      ? 'vfx-price-flash-up'
      : flashState.dir === 'down'
        ? 'vfx-price-flash-down'
        : '';

  return (
    <span
      key={flashState.seq > 0 ? `f-${flashState.seq}` : 'init'}
      className={`inline-block rounded font-mono tabular-nums ${
        flashPill ? 'px-0.5' : ''
      } ${flashCls} ${className}`}
    >
      {format(displayVal)}
    </span>
  );
}
