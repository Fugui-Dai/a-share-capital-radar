'use client';

import React from 'react';

interface FlowNumProps {
  val: number;
  unit?: string;
  decimals?: number;
  className?: string;
}

/**
 * Shared directional capital flow badge (red ↑ for inflow, emerald ↓ for outflow).
 */
export function FlowNum({
  val,
  unit = '亿',
  decimals = 2,
  className = '',
}: FlowNumProps) {
  const isPos = val >= 0;
  return (
    <span
      className={`font-mono font-semibold tabular-nums ${
        isPos ? 'text-red-400' : 'text-emerald-400'
      } ${className}`}
    >
      {isPos ? '↑' : '↓'}
      {Math.abs(val).toFixed(decimals)}
      {unit}
    </span>
  );
}
