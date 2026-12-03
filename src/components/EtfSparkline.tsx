'use client';

import React from 'react';

interface EtfSparklineProps {
  points: number[];
  prevClose: number;
  currentPrice: number;
  elapsedRatio?: number;
}

export default function EtfSparkline({
  points,
  prevClose,
  currentPrice,
  elapsedRatio = 1,
}: EtfSparklineProps) {
  const width = 108;
  const height = 30;

  if (!points || points.length < 2 || prevClose <= 0) {
    return (
      <div className="flex h-[30px] w-[108px] items-center justify-center text-xs text-slate-300">
        暂无分时
      </div>
    );
  }

  const allVals = [...points, prevClose];
  const min = Math.min(...allVals);
  const max = Math.max(...allVals);
  const span = max - min || prevClose * 0.005 || 0.01;

  const clampedRatio = Math.max(0.05, Math.min(1, elapsedRatio));
  const usableW = (width - 2) * clampedRatio;

  const toY = (v: number) =>
    height - 3 - ((v - min) / span) * (height - 6);
  const toX = (idx: number) =>
    (idx / Math.max(1, points.length - 1)) * usableW + 1;

  const prevY = toY(prevClose);
  const pathD = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(p).toFixed(1)}`)
    .join(' ');

  const isUp = currentPrice >= prevClose;
  const stroke = isUp ? '#f87171' : '#34d399';
  const fill = isUp ? 'rgba(248, 113, 113, 0.14)' : 'rgba(52, 211, 153, 0.14)';

  const areaD = `${pathD} L ${toX(points.length - 1).toFixed(1)} ${height} L 1 ${height} Z`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="overflow-visible"
    >
      {/* 昨收价虚线参考线 */}
      <line
        x1={0}
        y1={prevY}
        x2={width}
        y2={prevY}
        stroke="#64748b"
        strokeWidth={1}
        strokeDasharray="3 2"
        opacity={0.75}
      />
      <path d={areaD} fill={fill} />
      <path
        d={pathD}
        fill="none"
        stroke={stroke}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
