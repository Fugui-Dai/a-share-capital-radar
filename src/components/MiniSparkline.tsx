'use client';

import React, { useMemo } from 'react';

interface MiniSparklineProps {
  values: number[];
  positive?: boolean;
  width?: number;
  height?: number;
  className?: string;
}

/**
 * Ultra-lightweight SVG sparkline for scanner rows & 7-market equity cards.
 * Zero layout thrash, A-share Red=Up / Emerald=Down semantics.
 */
export function MiniSparkline({
  values,
  positive,
  width = 54,
  height = 18,
  className = '',
}: MiniSparklineProps) {
  const geo = useMemo(() => {
    const clean = values.filter((v) => Number.isFinite(v) && v > 0);
    if (clean.length < 2) return null;
    const min = Math.min(...clean);
    const max = Math.max(...clean);
    const span = Math.max(1e-6, max - min);
    const padY = 2;
    const drawH = height - padY * 2;
    const pts = clean.map((v, i) => {
      const x = (i / (clean.length - 1)) * width;
      const y = padY + drawH - ((v - min) / span) * drawH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const isUp = positive ?? clean[clean.length - 1] >= clean[0];
    return {
      polyline: pts.join(' '),
      area: `0,${height} ${pts.join(' ')} ${width},${height}`,
      isUp,
    };
  }, [values, positive, width, height]);

  if (!geo) {
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className={`shrink-0 opacity-40 ${className}`}
        aria-hidden="true"
      >
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="#475569"
          strokeWidth={1}
          strokeDasharray="2 2"
        />
      </svg>
    );
  }

  const stroke = geo.isUp ? '#f87171' : '#34d399';
  const fill = geo.isUp ? 'rgba(239, 68, 68, 0.16)' : 'rgba(16, 185, 129, 0.16)';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <polygon points={geo.area} fill={fill} />
      <polyline
        points={geo.polyline}
        fill="none"
        stroke={stroke}
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
