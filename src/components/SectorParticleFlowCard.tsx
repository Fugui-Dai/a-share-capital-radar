'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  LayoutGrid,
  Radar,
  X,
} from 'lucide-react';
import type { SectorStockFlowItem } from '@/app/api/market/sector-detail/route';
import { isASharePreOpenAuction } from '@/lib/ashare-time';
import { formatArrowPct, formatArrowYiSmart, formatYiSmart } from '@/lib/market-utils';
import type { MarketFlowPayload, SectorCapitalFlowItem } from '@/lib/types';
import TermTip from './TermTip';

interface TreemapRect<T> {
  item: T;
  x: number;
  y: number;
  w: number;
  h: number;
}

function layoutTreemap<T extends { weight: number }>(
  items: T[],
  x: number,
  y: number,
  w: number,
  h: number
): TreemapRect<T>[] {
  if (items.length === 0 || w <= 0 || h <= 0) return [];
  if (items.length === 1) {
    return [{ item: items[0], x, y, w, h }];
  }
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return [];

  let acc = 0;
  let splitIdx = 1;
  for (let i = 0; i < items.length - 1; i++) {
    acc += items[i].weight;
    splitIdx = i + 1;
    if (acc >= total * 0.48) break;
  }
  const first = items.slice(0, splitIdx);
  const second = items.slice(splitIdx);
  const ratio = Math.min(0.85, Math.max(0.15, acc / total));

  if (w >= h) {
    const w1 = w * ratio;
    return [
      ...layoutTreemap(first, x, y, w1, h),
      ...layoutTreemap(second, x + w1, y, w - w1, h),
    ];
  } else {
    const h1 = h * ratio;
    return [
      ...layoutTreemap(first, x, y, w, h1),
      ...layoutTreemap(second, x, y + h1, w, h - h1),
    ];
  }
}

function getHeatmapCellColors(changePct: number, netYi: number): {
  bg: string;
  border: string;
} {
  // Gemini glass-beveled depth gradient driven by price change % (fallback to net flow sign if 0%)
  const v = changePct !== 0 ? changePct : netYi >= 0 ? 0.4 : -0.4;
  if (v >= 3) {
    return {
      bg: 'bg-gradient-to-br from-red-700/95 via-rose-800/90 to-red-950/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]',
      border: 'border-red-400/45',
    };
  }
  if (v >= 1.5) {
    return {
      bg: 'bg-gradient-to-br from-red-800/90 via-rose-900/85 to-[#3d0e15] shadow-[inset_0_1px_0_rgba(255,255,255,0.20)]',
      border: 'border-red-400/35',
    };
  }
  if (v >= 0.3) {
    return {
      bg: 'bg-gradient-to-br from-[#6b1a20] via-[#4c1319] to-[#2d0c11] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]',
      border: 'border-red-500/28',
    };
  }
  if (v > 0) {
    return {
      bg: 'bg-gradient-to-br from-[#42171d] via-[#2e1116] to-[#1b0c10] shadow-[inset_0_1px_0_rgba(255,255,255,0.10)]',
      border: 'border-red-500/22',
    };
  }
  if (v <= -3) {
    return {
      bg: 'bg-gradient-to-br from-emerald-700/95 via-emerald-800/90 to-teal-950/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]',
      border: 'border-emerald-400/45',
    };
  }
  if (v <= -1.5) {
    return {
      bg: 'bg-gradient-to-br from-emerald-800/90 via-emerald-900/85 to-[#062d24] shadow-[inset_0_1px_0_rgba(255,255,255,0.20)]',
      border: 'border-emerald-400/35',
    };
  }
  if (v <= -0.3) {
    return {
      bg: 'bg-gradient-to-br from-[#0b4536] via-[#083227] to-[#051e18] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]',
      border: 'border-emerald-500/28',
    };
  }
  return {
    bg: 'bg-gradient-to-br from-[#0e2d26] via-[#0a211c] to-[#071613] shadow-[inset_0_1px_0_rgba(255,255,255,0.10)]',
    border: 'border-emerald-500/22',
  };
}

interface SectorDrilldownData {
  leadStocks: {
    symbol: string;
    tsCode: string;
    name: string;
    price: number;
    changePct: number;
    amountYi: number;
    netYi: number | null;
    superYi: number | null;
    netRatioPct: number | null;
    turnoverRate: number;
  }[];
  netInflowStocks: SectorStockFlowItem[];
  netOutflowStocks: SectorStockFlowItem[];
}

interface SectorParticleFlowCardProps {
  marketFlow: MarketFlowPayload | null;
  isLiveSession?: boolean;
  paused?: boolean;
  externalSectorPick?: { code: string; seq: number } | null;
  onSelectStock?: (tsCode: string) => void;
  onSelectSector?: (sectorName: string) => void;
  onTraceSectorCode?: (sectorCode: string) => void;
}

interface CanvasSectorNode {
  code: string;
  label: string;
  amountYi: number;
  signedNetYi: number;
  changePct: number;
  ratio: number;
  leadStock: string;
  side: 'out' | 'in';
  rank: number;
}

interface AnimatedNodeState {
  code: string;
  node: CanvasSectorNode;
  curAx: number;
  curAy: number;
  curLx: number;
  curLy: number;
  targetAx: number;
  targetAy: number;
  targetLx: number;
  targetLy: number;
  curRadius: number;
  targetRadius: number;
  curAmountYi: number;
  curRatio: number;
  side: 'out' | 'in';
  rank: number;
  prevRank: number;
  isHero: boolean;
  alpha: number;
}

interface StreamParticle {
  code: string;
  side: 'out' | 'in';
  t: number;
  speed: number;
  size: number;
  jitter: number;
  colorBand: 0 | 1 | 2;
}

interface NodeHitTarget {
  node: CanvasSectorNode;
  nodeIdx: number;
  ax: number;
  ay: number;
  lx: number;
  ly: number;
  radius: number;
  isHero: boolean;
}

function cubicBezier(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  t: number
): number {
  const u = 1 - t;
  return (
    u * u * u * p0 +
    3 * u * u * t * p1 +
    3 * u * t * t * p2 +
    t * t * t * p3
  );
}

function computeTargetCoords(
  nodes: CanvasSectorNode[],
  side: 'out' | 'in',
  w: number,
  h: number
) {
  const compact = w < 640;
  const hubX = w * 0.5;
  const hubY = h * 0.5;
  const heroCount = compact ? Math.min(4, nodes.length) : Math.min(6, nodes.length);
  const outerCount = Math.max(0, nodes.length - heroCount);

  const outerMargin = compact ? 16 : Math.min(118, Math.max(98, w * 0.125));
  const outerAx = side === 'out' ? outerMargin : w - outerMargin;

  // Inner Hero Orbital Crescent hugs the central reactor cleanly in a symmetric ( ) amphitheater
  const heroInnerDist = compact
    ? Math.max(52, Math.min(68, w * 0.16))
    : Math.max(92, Math.min(126, (hubX - outerMargin) * 0.36));
  const heroOuterDist = compact ? heroInnerDist + 18 : heroInnerDist + Math.min(44, (hubX - outerMargin) * 0.14);

  return nodes.map((node, idx) => {
    const isHero = idx < heroCount;
    if (isHero) {
      const heroFrac = heroCount <= 1 ? 0.5 : idx / (heroCount - 1);
      const padHeroTopY = compact ? 44 : 50;
      const padHeroBottomY = compact ? 38 : 44;
      const spanHeroY = Math.max(80, h - padHeroTopY - padHeroBottomY);
      const ay = padHeroTopY + heroFrac * spanHeroY;
      const arcNorm = (heroFrac - 0.5) * 2;
      const curve = Math.sqrt(Math.max(0.08, 1 - arcNorm * arcNorm * 0.85));
      const heroDistFromHub =
        heroOuterDist - (heroOuterDist - heroInnerDist) * curve;
      const ax = side === 'out' ? hubX - heroDistFromHub : hubX + heroDistFromHub;
      const radius = compact
        ? Math.max(8, Math.min(13.5, 8 + Math.sqrt(node.ratio) * 16))
        : Math.max(12, Math.min(22, 11.5 + Math.sqrt(node.ratio) * 23));
      const labelPad = radius + (compact ? 6 : 9);
      const lx =
        side === 'out'
          ? Math.max(outerMargin + 18, ax - labelPad)
          : Math.min(w - outerMargin - 18, ax + labelPad);
      return {
        node,
        nodeIdx: idx,
        ax,
        ay,
        lx,
        ly: ay,
        radius,
        isHero: true,
        hubX,
        hubY,
      };
    }

    // Outer orbital matrix preserves crisp 48-sector full visibility cleanly
    // Reserve top lane (y < 34px) so outer labels never collide with top corner badges
    const oIdx = idx - heroCount;
    const oFrac = outerCount <= 1 ? 0.5 : oIdx / (outerCount - 1);
    const padOuterTopY = compact ? 36 : 40;
    const padOuterBottomY = compact ? 16 : 18;
    const spanOuterY = Math.max(80, h - padOuterTopY - padOuterBottomY);
    const ay = padOuterTopY + oFrac * spanOuterY;
    const arcNorm = (oFrac - 0.5) * 2;
    const subtleArc = Math.sqrt(Math.max(0.15, 1 - arcNorm * arcNorm * 0.7)) * (compact ? 6 : 16);
    const ax = side === 'out' ? outerAx + subtleArc : outerAx - subtleArc;
    const radius = compact
      ? Math.max(2.4, Math.min(4.2, 2.3 + node.ratio * 8))
      : Math.max(3.2, Math.min(5.8, 3.0 + node.ratio * 11));
    const lx = side === 'out' ? ax - radius - 6 : ax + radius + 6;
    return {
      node,
      nodeIdx: idx,
      ax,
      ay,
      lx,
      ly: ay,
      radius,
      isHero: false,
      hubX,
      hubY,
    };
  });
}

/**
 * Full 48-Sector Interactive Particle Migration Radar.
 * - Single-mount Canvas + RAF loop: zero flicker on 3s live refresh.
 * - Smooth spring/lerp rank transition when sectors move up/down or flip sides.
 * - All sectors display both name and live capital amount by default (no hover required).
 */
export default function SectorParticleFlowCard({
  marketFlow,
  isLiveSession = false,
  paused = false,
  externalSectorPick,
  onSelectStock,
  onSelectSector,
  onTraceSectorCode,
}: SectorParticleFlowCardProps) {
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitTargetsRef = useRef<NodeHitTarget[]>([]);
  const hoveredCodeRef = useRef<string | null>(null);
  const selectedCodeRef = useRef<string | null>(null);
  const pausedRef = useRef(paused);
  const resumeTickRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) {
      resumeTickRef.current?.();
    }
  }, [paused]);

  const [hoveredSectorCode, setHoveredSectorCode] = useState<string | null>(
    null
  );
  const [selectedSectorCode, setSelectedSectorCode] = useState<string | null>(
    null
  );

  useEffect(() => {
    if (!externalSectorPick?.code) return;
    const id = requestAnimationFrame(() => {
      setSelectedSectorCode(externalSectorPick.code);
    });
    return () => cancelAnimationFrame(id);
  }, [externalSectorPick]);
  const [stockTab, setStockTab] = useState<'inflow' | 'amount' | 'outflow'>(
    'inflow'
  );
  const [drilldownMap, setDrilldownMap] = useState<
    Record<string, SectorDrilldownData>
  >({});
  const [loadingSectorCode, setLoadingSectorCode] = useState<string | null>(
    null
  );
  const [viewMode, setViewMode] = useState<'radar' | 'heatmap'>('radar');
  const [preOpenAuction, setPreOpenAuction] = useState(false);

  const handleSectorPick = (code: string) => {
    setSelectedSectorCode((prev) => (prev === code ? null : code));
    onTraceSectorCode?.(code);
  };

  useEffect(() => {
    if (!selectedSectorCode) return;
    let cancelled = false;
    const loadStocks = async () => {
      setLoadingSectorCode(selectedSectorCode);
      try {
        const res = await fetch(
          `/api/market/sector-detail?code=${encodeURIComponent(selectedSectorCode)}`,
          { cache: 'no-store' }
        );
        if (res.ok && !cancelled) {
          const json: SectorDrilldownData = await res.json();
          setDrilldownMap((prev) => ({
            ...prev,
            [selectedSectorCode]: json,
          }));
        }
      } catch {
        // ignore transient network blip
      } finally {
        if (!cancelled) setLoadingSectorCode(null);
      }
    };
    loadStocks();
    return () => {
      cancelled = true;
    };
  }, [selectedSectorCode]);

  useEffect(() => {
    const sync = () => setPreOpenAuction(isASharePreOpenAuction());
    const rafId = requestAnimationFrame(sync);
    const timer = setInterval(sync, 15000);
    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(timer);
    };
  }, []);

  const {
    inflowSectors,
    outflowSectors,
    outNodes,
    inNodes,
    allNodesMap,
    totalInflowSumYi,
    totalOutflowSumYi,
    totalNetYi,
    upCount,
    downCount,
  } = useMemo(() => {
    const all = marketFlow?.sectors ?? [];
    const inflows = all
      .filter((s) => s.mainNetInflowYi >= 0)
      .sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi);
    const outflows = all
      .filter((s) => s.mainNetInflowYi < 0)
      .sort((a, b) => a.mainNetInflowYi - b.mainNetInflowYi);

    const sumIn = inflows.reduce((s, x) => s + x.mainNetInflowYi, 0);
    const sumOut = outflows.reduce((s, x) => s + Math.abs(x.mainNetInflowYi), 0);

    const toNodes = (
      list: SectorCapitalFlowItem[],
      totalSide: number,
      side: 'out' | 'in'
    ): CanvasSectorNode[] => {
      const denom = Math.max(1, totalSide);
      return list.map((s, idx) => {
        const amt = Math.abs(s.mainNetInflowYi);
        return {
          code: s.code,
          label: s.name,
          amountYi: amt,
          signedNetYi: s.mainNetInflowYi,
          changePct: s.changePct,
          ratio: amt / denom,
          leadStock: s.leadStock || '',
          side,
          rank: idx,
        };
      });
    };

    const oNodes = toNodes(outflows, sumOut, 'out');
    const iNodes = toNodes(inflows, sumIn, 'in');
    const map = new Map<string, CanvasSectorNode>();
    for (const n of oNodes) map.set(n.code, n);
    for (const n of iNodes) map.set(n.code, n);

    return {
      inflowSectors: inflows,
      outflowSectors: outflows,
      outNodes: oNodes,
      inNodes: iNodes,
      allNodesMap: map,
      totalInflowSumYi: sumIn,
      totalOutflowSumYi: sumOut,
      totalNetYi: marketFlow?.totalSectorMainNetYi ?? 0,
      upCount: marketFlow?.breadth.upCount ?? 0,
      downCount: marketFlow?.breadth.downCount ?? 0,
    };
  }, [marketFlow]);

  const totalSectorsCount = inflowSectors.length + outflowSectors.length;
  const hasCanvas = totalSectorsCount > 0;

  // Push latest data into ref without tearing down Canvas / RAF
  const latestDataRef = useRef({
    outNodes,
    inNodes,
    totalNetYi,
    totalInflowSumYi,
    totalOutflowSumYi,
    version: 0,
  });

  useEffect(() => {
    latestDataRef.current = {
      outNodes,
      inNodes,
      totalNetYi,
      totalInflowSumYi,
      totalOutflowSumYi,
      version: latestDataRef.current.version + 1,
    };
  }, [
    outNodes,
    inNodes,
    totalNetYi,
    totalInflowSumYi,
    totalOutflowSumYi,
  ]);

  useEffect(() => {
    hoveredCodeRef.current = hoveredSectorCode;
  }, [hoveredSectorCode]);

  useEffect(() => {
    selectedCodeRef.current = selectedSectorCode;
  }, [selectedSectorCode]);

  const activeNode = hoveredSectorCode
    ? allNodesMap.get(hoveredSectorCode) ?? null
    : null;

  // Single-mount DPR-scaled interactive canvas with persistent animated node states
  useEffect(() => {
    if (!hasCanvas) return;
    const box = canvasBoxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let logicalW = Math.max(320, box.clientWidth);
    let logicalH = Math.max(320, box.clientHeight || (logicalW < 640 ? 320 : 455));
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const syncSize = (force = false) => {
      const nextW = Math.max(320, box.clientWidth);
      const nextH = Math.max(320, box.clientHeight || (nextW < 640 ? 320 : 455));
      const nextDpr = Math.min(2, window.devicePixelRatio || 1);
      if (
        !force &&
        nextW === logicalW &&
        nextH === logicalH &&
        nextDpr === dpr
      ) {
        return;
      }
      logicalW = nextW;
      logicalH = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(logicalW * dpr);
      canvas.height = Math.round(logicalH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Force target recalculation on resize
      lastAppliedVersion = -1;
    };

    const nodeStates = new Map<string, AnimatedNodeState>();
    const particlesByCode = new Map<string, StreamParticle[]>();
    let displayTotalNetYi = latestDataRef.current.totalNetYi;
    let lastAppliedVersion = -1;

    syncSize(true);

    let resizeRaf = 0;
    const ro = new ResizeObserver(() => {
      window.cancelAnimationFrame(resizeRaf);
      resizeRaf = window.requestAnimationFrame(() => syncSize(false));
    });
    ro.observe(box);

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    const syncTargetsFromRef = () => {
      const { outNodes: oList, inNodes: iList } = latestDataRef.current;
      const leftGeo = computeTargetCoords(oList, 'out', logicalW, logicalH);
      const rightGeo = computeTargetCoords(iList, 'in', logicalW, logicalH);
      const allGeo = [...leftGeo, ...rightGeo];
      const activeCodes = new Set<string>();

      for (const g of allGeo) {
        const code = g.node.code;
        activeCodes.add(code);
        const existing = nodeStates.get(code);
        if (!existing) {
          nodeStates.set(code, {
            code,
            node: g.node,
            curAx: g.ax,
            curAy: g.ay,
            curLx: g.lx,
            curLy: g.ly,
            targetAx: g.ax,
            targetAy: g.ay,
            targetLx: g.lx,
            targetLy: g.ly,
            curRadius: g.radius,
            targetRadius: g.radius,
            curAmountYi: g.node.amountYi,
            curRatio: g.node.ratio,
            side: g.node.side,
            rank: g.node.rank,
            prevRank: g.node.rank,
            isHero: g.isHero,
            alpha: 1,
          });
        } else {
          existing.node = g.node;
          existing.targetAx = g.ax;
          existing.targetAy = g.ay;
          existing.targetLx = g.lx;
          existing.targetLy = g.ly;
          existing.targetRadius = g.radius;
          existing.prevRank = existing.rank;
          existing.rank = g.node.rank;
          existing.side = g.node.side;
          existing.isHero = g.isHero;
        }

        // Richer sleek comet streams for Hero spheres, subtle calibrated stream for Outer rim
        const desiredCount = g.isHero
          ? Math.max(5, Math.min(10, Math.round(5 + g.node.ratio * 18)))
          : Math.max(1, Math.min(3, Math.round(1 + g.node.ratio * 8)));
        let list = particlesByCode.get(code);
        if (!list) {
          list = [];
          particlesByCode.set(code, list);
        }
        // Update velocity & size smoothly in place without resetting progress
        const baseSpeed = g.isHero
          ? 0.0028 + Math.min(0.0042, g.node.ratio * 0.012)
          : 0.0017 + Math.min(0.0024, g.node.ratio * 0.006);
        const baseSize = g.isHero
          ? 1.55 + Math.min(1.1, g.node.ratio * 4.2)
          : 1.0 + Math.min(0.7, g.node.ratio * 3.0);
        for (let k = 0; k < list.length; k++) {
          list[k].side = g.node.side;
          list[k].speed = baseSpeed;
          list[k].size = baseSize;
          list[k].jitter = g.isHero ? ((k % 3) - 1) * 2.2 : 0;
          list[k].colorBand = g.node.side === 'out' ? 1 : 2;
        }
        while (list.length < desiredCount) {
          const k = list.length;
          list.push({
            code,
            side: g.node.side,
            t: (k / Math.max(1, desiredCount) + g.node.rank * 0.17) % 1,
            speed: baseSpeed,
            size: baseSize,
            jitter: g.isHero ? ((k % 3) - 1) * 2.2 : 0,
            colorBand: g.node.side === 'out' ? 1 : 2,
          });
        }
        if (list.length > desiredCount) {
          list.length = desiredCount;
        }
      }

      // Remove stale sectors no longer present
      for (const code of Array.from(nodeStates.keys())) {
        if (!activeCodes.has(code)) {
          nodeStates.delete(code);
          particlesByCode.delete(code);
        }
      }
    };

    let isVisible = true;
    let isDocActive = !document.hidden;
    let rafId = 0;

    const snapLerp = (cur: number, target: number, factor: number, eps = 0.25) => {
      const diff = target - cur;
      if (Math.abs(diff) <= eps) return target;
      return cur + diff * factor;
    };

    const drawFrame = (animate: boolean) => {
      if (latestDataRef.current.version !== lastAppliedVersion) {
        syncTargetsFromRef();
        lastAppliedVersion = latestDataRef.current.version;
      }

      const targetNetYi = latestDataRef.current.totalNetYi;
      const inSumYi = latestDataRef.current.totalInflowSumYi;
      const outSumYi = latestDataRef.current.totalOutflowSumYi;

      const lerpFactor = reducedMotion ? 1 : animate ? 0.08 : 1;
      displayTotalNetYi = snapLerp(displayTotalNetYi, targetNetYi, lerpFactor, 0.005);

      // Calm, damped node rank transitions (settles cleanly to rest with zero jitter)
      const leftStates: AnimatedNodeState[] = [];
      const rightStates: AnimatedNodeState[] = [];
      for (const st of nodeStates.values()) {
        st.curAx = snapLerp(st.curAx, st.targetAx, lerpFactor, 0.25);
        st.curAy = snapLerp(st.curAy, st.targetAy, lerpFactor, 0.25);
        st.curLx = snapLerp(st.curLx, st.targetLx, lerpFactor, 0.25);
        st.curLy = snapLerp(st.curLy, st.targetLy, lerpFactor, 0.25);
        st.curRadius = snapLerp(st.curRadius, st.targetRadius, lerpFactor, 0.1);
        st.curAmountYi = snapLerp(st.curAmountYi, st.node.amountYi, lerpFactor, 0.005);
        st.curRatio = snapLerp(st.curRatio, st.node.ratio, lerpFactor, 0.0005);
        if (st.side === 'out') leftStates.push(st);
        else rightStates.push(st);
      }
      leftStates.sort((a, b) => a.rank - b.rank);
      rightStates.sort((a, b) => a.rank - b.rank);

      const compact = logicalW < 640;
      ctx.fillStyle = '#07090f';
      ctx.fillRect(0, 0, logicalW, logicalH);

      const hubX = logicalW * 0.5;
      const hubY = logicalH * 0.5;
      const hovCode = hoveredCodeRef.current;
      const selCode = selectedCodeRef.current;

      // 1. Gemini Deep-Space Tri-Zone Nebula Atmosphere (Outflow Teal -> Sapphire Indigo Core -> Inflow Crimson)
      const leftNebula = ctx.createRadialGradient(
        logicalW * 0.2,
        hubY,
        10,
        logicalW * 0.2,
        hubY,
        logicalW * 0.34
      );
      leftNebula.addColorStop(0, 'rgba(16, 185, 129, 0.09)');
      leftNebula.addColorStop(1, 'rgba(7, 9, 15, 0)');
      ctx.fillStyle = leftNebula;
      ctx.fillRect(0, 0, logicalW, logicalH);

      const rightNebula = ctx.createRadialGradient(
        logicalW * 0.8,
        hubY,
        10,
        logicalW * 0.8,
        hubY,
        logicalW * 0.34
      );
      rightNebula.addColorStop(0, 'rgba(244, 63, 94, 0.10)');
      rightNebula.addColorStop(1, 'rgba(7, 9, 15, 0)');
      ctx.fillStyle = rightNebula;
      ctx.fillRect(0, 0, logicalW, logicalH);

      const coreNebula = ctx.createRadialGradient(
        hubX,
        hubY,
        8,
        hubX,
        hubY,
        compact ? 130 : 210
      );
      coreNebula.addColorStop(0, 'rgba(99, 102, 241, 0.18)');
      coreNebula.addColorStop(0.5, 'rgba(56, 189, 248, 0.06)');
      coreNebula.addColorStop(1, 'rgba(7, 9, 15, 0)');
      ctx.fillStyle = coreNebula;
      ctx.fillRect(0, 0, logicalW, logicalH);

      // 2. Subtle Polar Distance Arcs & Axis Hairlines (clean space cartography)
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.075)';
      ctx.lineWidth = 1;
      for (const rad of compact ? [64, 118, 172] : [96, 168, 245]) {
        ctx.beginPath();
        ctx.arc(hubX, hubY, rad, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.06)';
      ctx.beginPath();
      ctx.moveTo(hubX, 12);
      ctx.lineTo(hubX, logicalH - 12);
      ctx.moveTo(16, hubY);
      ctx.lineTo(logicalW - 16, hubY);
      ctx.stroke();
      ctx.restore();

      // Update hit targets using live interpolated positions & sphere radii
      hitTargetsRef.current = [...leftStates, ...rightStates].map((st) => ({
        node: st.node,
        nodeIdx: st.rank,
        ax: st.curAx,
        ay: st.curAy,
        lx: st.curLx,
        ly: st.curLy,
        radius: st.curRadius,
        isHero: st.isHero,
      }));

      // 3. Smooth Ambient Reactor Wave & Slow Precision Clockwork Halo
      const nowSec = animate && !reducedMotion ? performance.now() * 0.001 : 0;
      const ringR = compact ? 30 : 46;
      if (animate && !reducedMotion) {
        const wavePhase = (nowSec * 0.24) % 1;
        const waveR = ringR * (1.02 + wavePhase * 1.18);
        const waveAlpha = (1 - wavePhase) * 0.16;
        ctx.save();
        ctx.strokeStyle =
          displayTotalNetYi >= 0
            ? `rgba(251, 113, 133, ${waveAlpha.toFixed(3)})`
            : `rgba(52, 211, 153, ${waveAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(hubX, hubY, waveR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.translate(hubX, hubY);
        ctx.rotate(nowSec * 0.18);
        ctx.setLineDash([7, 10]);
        ctx.strokeStyle = 'rgba(129, 140, 248, 0.34)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, ringR + 11, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const hubAttachOffset = ringR + 2;

      // 4. Outflow Volumetric Bezier Ribbons (Left -> Reactor)
      for (const st of leftStates) {
        const isHov = hovCode === st.code;
        const cx1 = st.curAx + (hubX - st.curAx) * 0.54;
        const cx2 = hubX - (hubX - st.curAx) * 0.35;
        const baseW = isHov
          ? 2.8
          : st.isHero
            ? Math.max(1.5, Math.min(4.2, 1.3 + st.curRatio * 18))
            : Math.max(0.7, Math.min(1.6, 0.65 + st.curRatio * 8));

        if (st.isHero || isHov) {
          ctx.beginPath();
          ctx.moveTo(st.curAx, st.curAy);
          ctx.bezierCurveTo(cx1, st.curAy, cx2, hubY, hubX - hubAttachOffset, hubY);
          ctx.lineWidth = baseW * (isHov ? 4.2 : 3.2);
          ctx.strokeStyle = isHov
            ? 'rgba(52, 211, 153, 0.24)'
            : 'rgba(16, 185, 129, 0.08)';
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.moveTo(st.curAx, st.curAy);
        ctx.bezierCurveTo(cx1, st.curAy, cx2, hubY, hubX - hubAttachOffset, hubY);
        ctx.lineWidth = baseW;
        if (st.isHero || isHov) {
          const grad = ctx.createLinearGradient(
            st.curAx,
            st.curAy,
            hubX - hubAttachOffset,
            hubY
          );
          grad.addColorStop(0, isHov ? 'rgba(110, 231, 183, 0.92)' : 'rgba(52, 211, 153, 0.65)');
          grad.addColorStop(1, isHov ? 'rgba(129, 140, 248, 0.85)' : 'rgba(99, 102, 241, 0.32)');
          ctx.strokeStyle = grad;
        } else {
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.16)';
        }
        ctx.stroke();
      }

      // 5. Inflow Volumetric Bezier Ribbons (Reactor -> Right)
      for (const st of rightStates) {
        const isHov = hovCode === st.code;
        const cx1 = hubX + (st.curAx - hubX) * 0.35;
        const cx2 = st.curAx - (st.curAx - hubX) * 0.54;
        const baseW = isHov
          ? 2.8
          : st.isHero
            ? Math.max(1.5, Math.min(4.2, 1.3 + st.curRatio * 18))
            : Math.max(0.7, Math.min(1.6, 0.65 + st.curRatio * 8));

        if (st.isHero || isHov) {
          ctx.beginPath();
          ctx.moveTo(hubX + hubAttachOffset, hubY);
          ctx.bezierCurveTo(cx1, hubY, cx2, st.curAy, st.curAx, st.curAy);
          ctx.lineWidth = baseW * (isHov ? 4.2 : 3.2);
          ctx.strokeStyle = isHov
            ? 'rgba(251, 113, 133, 0.26)'
            : 'rgba(244, 63, 94, 0.09)';
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.moveTo(hubX + hubAttachOffset, hubY);
        ctx.bezierCurveTo(cx1, hubY, cx2, st.curAy, st.curAx, st.curAy);
        ctx.lineWidth = baseW;
        if (st.isHero || isHov) {
          const grad = ctx.createLinearGradient(
            hubX + hubAttachOffset,
            hubY,
            st.curAx,
            st.curAy
          );
          grad.addColorStop(0, isHov ? 'rgba(129, 140, 248, 0.85)' : 'rgba(99, 102, 241, 0.34)');
          grad.addColorStop(1, isHov ? 'rgba(253, 164, 175, 0.95)' : 'rgba(251, 113, 133, 0.72)');
          ctx.strokeStyle = grad;
        } else {
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.17)';
        }
        ctx.stroke();
      }

      // 6. Sleek Multi-Tier Comet-Tail Fluid Particles
      const buckets: { x: number; y: number; tx: number; ty: number; hasTrail: boolean; r: number }[][] = [[], [], []];
      for (const [code, list] of particlesByCode.entries()) {
        const st = nodeStates.get(code);
        if (!st) continue;
        const isHov = hovCode === code;

        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (animate) {
            p.t += p.speed;
            if (p.t > 1) p.t -= 1;
          }

          const tailLen = st.isHero ? 0.048 : 0.032;
          const hasTrail = p.t >= tailLen + 0.005;
          const tPrev = hasTrail ? p.t - tailLen : p.t;
          let x: number;
          let y: number;
          let tx: number;
          let ty: number;
          if (st.side === 'out') {
            const cx1 = st.curAx + (hubX - st.curAx) * 0.54;
            const cx2 = hubX - (hubX - st.curAx) * 0.35;
            x = cubicBezier(
              st.curAx,
              cx1,
              cx2,
              hubX - hubAttachOffset,
              p.t
            );
            y = cubicBezier(
              st.curAy + p.jitter,
              st.curAy + p.jitter,
              hubY,
              hubY,
              p.t
            );
            tx = hasTrail
              ? cubicBezier(st.curAx, cx1, cx2, hubX - hubAttachOffset, tPrev)
              : x;
            ty = hasTrail
              ? cubicBezier(st.curAy + p.jitter, st.curAy + p.jitter, hubY, hubY, tPrev)
              : y;
          } else {
            const cx1 = hubX + (st.curAx - hubX) * 0.35;
            const cx2 = st.curAx - (st.curAx - hubX) * 0.54;
            x = cubicBezier(
              hubX + hubAttachOffset,
              cx1,
              cx2,
              st.curAx,
              p.t
            );
            y = cubicBezier(
              hubY,
              hubY,
              st.curAy + p.jitter,
              st.curAy + p.jitter,
              p.t
            );
            tx = hasTrail
              ? cubicBezier(hubX + hubAttachOffset, cx1, cx2, st.curAx, tPrev)
              : x;
            ty = hasTrail
              ? cubicBezier(hubY, hubY, st.curAy + p.jitter, st.curAy + p.jitter, tPrev)
              : y;
          }
          buckets[p.colorBand].push({
            x,
            y,
            tx,
            ty,
            hasTrail,
            r: isHov ? p.size * 1.4 : p.size,
          });
        }
      }

      const glowStyles = [
        'rgba(165, 180, 252, 0.24)',
        'rgba(16, 185, 129, 0.34)',
        'rgba(244, 63, 94, 0.36)',
      ] as const;
      const bandStyles = [
        'rgba(224, 231, 255, 0.90)',
        'rgba(110, 231, 183, 0.96)',
        'rgba(253, 164, 175, 0.98)',
      ] as const;
      buckets.forEach((pts, idx) => {
        if (pts.length === 0) return;
        ctx.strokeStyle = glowStyles[idx];
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        for (const pt of pts) {
          if (!pt.hasTrail) continue;
          ctx.moveTo(pt.tx, pt.ty);
          ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();

        ctx.fillStyle = glowStyles[idx];
        ctx.beginPath();
        for (const pt of pts) {
          ctx.moveTo(pt.x + pt.r * 2.3, pt.y);
          ctx.arc(pt.x, pt.y, pt.r * 2.3, 0, Math.PI * 2);
        }
        ctx.fill();

        ctx.fillStyle = bandStyles[idx];
        ctx.beginPath();
        for (const pt of pts) {
          ctx.moveTo(pt.x + pt.r, pt.y);
          ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        }
        ctx.fill();
      });

      // 7. Helper: Draw Volumetric 3D Gemini Glass Sphere for Inner Crescent Leaders
      const drawGlassSphere = (
        cx: number,
        cy: number,
        r: number,
        isLeft: boolean,
        isHov: boolean,
        rank: number
      ) => {
        ctx.save();

        // Soft outer atmospheric bloom
        const auraR = r * (isHov ? 2.4 : 1.9);
        const aura = ctx.createRadialGradient(cx, cy, r * 0.3, cx, cy, auraR);
        if (isLeft) {
          aura.addColorStop(0, isHov ? 'rgba(52, 211, 153, 0.45)' : 'rgba(16, 185, 129, 0.25)');
        } else {
          aura.addColorStop(0, isHov ? 'rgba(251, 113, 133, 0.48)' : 'rgba(244, 63, 94, 0.28)');
        }
        aura.addColorStop(1, 'rgba(7, 9, 15, 0)');
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
        ctx.fill();

        // 3D glassy sphere body with upper-left specular source
        const sphereGrad = ctx.createRadialGradient(
          cx - r * 0.34,
          cy - r * 0.36,
          r * 0.08,
          cx,
          cy,
          r
        );
        if (isLeft) {
          sphereGrad.addColorStop(0, '#ecfdf5');
          sphereGrad.addColorStop(0.28, '#34d399');
          sphereGrad.addColorStop(0.75, '#059669');
          sphereGrad.addColorStop(1, '#022c22');
        } else {
          sphereGrad.addColorStop(0, '#fff1f2');
          sphereGrad.addColorStop(0.28, '#fb7185');
          sphereGrad.addColorStop(0.75, '#e11d48');
          sphereGrad.addColorStop(1, '#4c0519');
        }
        ctx.fillStyle = sphereGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();

        // Specular crescent rim highlight
        ctx.strokeStyle = isHov ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.42)';
        ctx.lineWidth = isHov ? 1.5 : 1.05;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(2, r - 1), -Math.PI * 0.85, -Math.PI * 0.15);
        ctx.stroke();

        // Full perimeter hairline
        ctx.strokeStyle = isHov
          ? '#ffffff'
          : isLeft
            ? 'rgba(110, 231, 183, 0.45)'
            : 'rgba(253, 164, 175, 0.48)';
        ctx.lineWidth = isHov ? 1.6 : 0.8;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();

        // Rank numeral inside giant sphere
        if (r >= 11) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.font = `700 ${Math.round(Math.max(9, r * 0.62))}px ui-monospace, SFMono-Regular, monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${rank + 1}`, cx, cy + 0.5);
        }
        ctx.restore();
      };

      // 8. Draw Outer Rim & Hero Orbital Glass Spheres + Crisp Typography
      const drawNodesAndLabels = (
        states: AnimatedNodeState[],
        isLeft: boolean
      ) => {
        const heroNameFont = compact
          ? '600 10.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          : '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        const heroAmtFont = compact
          ? '700 10px ui-monospace, SFMono-Regular, Menlo, monospace'
          : '700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        const outerNameFont = compact
          ? '500 9.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          : '500 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        const outerAmtFont = compact
          ? '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
          : '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textBaseline = 'middle';

        let lastOuterLabelY = -999;
        for (const st of states) {
          const isHov = hovCode === st.code;

          if (st.isHero) {
            const sphereR = isHov ? st.curRadius * 1.12 : st.curRadius;
            drawGlassSphere(st.curAx, st.curAy, sphereR, isLeft, isHov, st.rank);

            const amtText = formatYiSmart(st.curAmountYi);
            const pctVal = st.node.changePct;
            const pctText = formatArrowPct(pctVal, 1);
            const nameText = st.node.label;
            const labelX = st.curLx;
            const yTop = st.curAy - (compact ? 5.5 : 6.5);
            const yBot = st.curAy + (compact ? 6.5 : 7.5);

            ctx.textAlign = isLeft ? 'right' : 'left';
            ctx.font = heroNameFont;
            ctx.fillStyle = isHov ? '#ffffff' : '#f8fafc';
            ctx.fillText(nameText, labelX, yTop);

            ctx.font = heroAmtFont;
            const amtColor = isHov
              ? isLeft
                ? '#6ee7b7'
                : '#fda4af'
              : isLeft
                ? '#34d399'
                : '#fb7185';
            const pctColor =
              pctVal > 0 ? '#fb7185' : pctVal < 0 ? '#34d399' : '#cbd5e1';

            if (compact) {
              ctx.fillStyle = amtColor;
              ctx.fillText(amtText, labelX, yBot);
            } else if (isLeft) {
              // Right-aligned: "[amtText] · [pctText]" from right edge labelX
              ctx.fillStyle = pctColor;
              ctx.fillText(pctText, labelX, yBot);
              const pctW = ctx.measureText(pctText).width;

              ctx.fillStyle = '#64748b';
              const sep = ' · ';
              ctx.fillText(sep, labelX - pctW, yBot);
              const sepW = ctx.measureText(sep).width;

              ctx.fillStyle = amtColor;
              ctx.fillText(amtText, labelX - pctW - sepW, yBot);
            } else {
              // Left-aligned: "[amtText] · [pctText]" from left edge labelX
              ctx.fillStyle = amtColor;
              ctx.fillText(amtText, labelX, yBot);
              const amtW = ctx.measureText(amtText).width;

              ctx.fillStyle = '#64748b';
              const sep = ' · ';
              ctx.fillText(sep, labelX + amtW, yBot);
              const sepW = ctx.measureText(sep).width;

              ctx.fillStyle = pctColor;
              ctx.fillText(pctText, labelX + amtW + sepW, yBot);
            }
            continue;
          }

          // Outer Rim Jewel Dots & Full-Coverage Compact Labels
          const dotR = isHov ? st.curRadius + 1.8 : st.curRadius;
          ctx.beginPath();
          ctx.arc(st.curAx, st.curAy, dotR, 0, Math.PI * 2);
          ctx.fillStyle = isLeft
            ? isHov
              ? '#6ee7b7'
              : '#10b981'
            : isHov
              ? '#fda4af'
              : '#f43f5e';
          ctx.fill();
          if (isHov) {
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();
          }

          const minPitch = 14;
          const showLabel =
            !compact
              ? Math.abs(st.curAy - lastOuterLabelY) >= minPitch || isHov
              : isHov;
          if (!showLabel) continue;
          if (!isHov) lastOuterLabelY = st.curAy;

          const amtText = formatYiSmart(st.curAmountYi);
          const nameText = st.node.label;
          const nameColor = isHov ? '#ffffff' : '#cbd5e1';
          const amtColor = isHov
            ? isLeft
              ? '#6ee7b7'
              : '#fda4af'
            : isLeft
              ? '#6ee7b7'
              : '#fda4af';

          const gap = 4;
          if (isLeft) {
            ctx.textAlign = 'right';
            ctx.font = outerAmtFont;
            const amtW = ctx.measureText(amtText).width;
            ctx.fillStyle = amtColor;
            ctx.fillText(amtText, st.curLx, st.curLy);

            ctx.font = outerNameFont;
            ctx.fillStyle = nameColor;
            ctx.fillText(nameText, st.curLx - amtW - gap, st.curLy);
          } else {
            ctx.textAlign = 'left';
            ctx.font = outerNameFont;
            const nameW = ctx.measureText(nameText).width;
            ctx.fillStyle = nameColor;
            ctx.fillText(nameText, st.curLx, st.curLy);

            ctx.font = outerAmtFont;
            ctx.fillStyle = amtColor;
            ctx.fillText(amtText, st.curLx + nameW + gap, st.curLy);
          }
        }
      };

      drawNodesAndLabels(leftStates, true);
      drawNodesAndLabels(rightStates, false);

      // 9. Target Lock Crosshair around selected sector
      if (selCode) {
        const lockedSt = nodeStates.get(selCode);
        if (lockedSt) {
          const lockR = Math.max(10, lockedSt.curRadius + 6);
          ctx.save();
          ctx.translate(lockedSt.curAx, lockedSt.curAy);
          ctx.strokeStyle = 'rgba(129, 140, 248, 0.95)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(0, 0, lockR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(-lockR - 4, 0);
          ctx.lineTo(-lockR + 2, 0);
          ctx.moveTo(lockR - 2, 0);
          ctx.lineTo(lockR + 4, 0);
          ctx.moveTo(0, -lockR - 4);
          ctx.lineTo(0, -lockR + 2);
          ctx.moveTo(0, lockR - 2);
          ctx.lineTo(0, lockR + 4);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 10. Double-Ring Glassmorphic Central Capital Reactor + Bull/Bear Force Arc Gauge
      const totalFlowAbs = Math.max(1, inSumYi + outSumYi);
      const inRatioArc = inSumYi / totalFlowAbs;
      const splitAngle = -Math.PI * 0.5 + inRatioArc * Math.PI * 2;

      // Obsidian glass core
      const reactorGrad = ctx.createRadialGradient(
        hubX - ringR * 0.25,
        hubY - ringR * 0.35,
        4,
        hubX,
        hubY,
        ringR
      );
      reactorGrad.addColorStop(0, '#182032');
      reactorGrad.addColorStop(0.7, '#0d121d');
      reactorGrad.addColorStop(1, '#080b12');
      ctx.fillStyle = reactorGrad;
      ctx.beginPath();
      ctx.arc(hubX, hubY, ringR, 0, Math.PI * 2);
      ctx.fill();

      // Inner specular hairline
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(hubX, hubY, ringR - 3, 0, Math.PI * 2);
      ctx.stroke();

      // Perimeter Capital Ratio Arc Gauge (Red Inflow vs Emerald Outflow)
      ctx.lineCap = 'round';
      ctx.lineWidth = compact ? 2.6 : 3.4;
      ctx.strokeStyle = '#fb7185';
      ctx.beginPath();
      ctx.arc(hubX, hubY, ringR + 2, -Math.PI * 0.5, splitAngle);
      ctx.stroke();

      ctx.strokeStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(hubX, hubY, ringR + 2, splitAngle, Math.PI * 1.5);
      ctx.stroke();
      ctx.lineCap = 'butt';

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#a5b4fc';
      ctx.font = compact
        ? '600 9px -apple-system, BlinkMacSystemFont, sans-serif'
        : '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText('资金净差', hubX, hubY - (compact ? 9 : 14));

      ctx.fillStyle = displayTotalNetYi >= 0 ? '#fda4af' : '#6ee7b7';
      ctx.font = compact
        ? '700 10.5px ui-monospace, SFMono-Regular, monospace'
        : '700 14px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(
        formatArrowYiSmart(displayTotalNetYi),
        hubX,
        hubY + (compact ? 1 : 0)
      );

      ctx.fillStyle = '#94a3b8';
      ctx.font = compact
        ? '500 8.5px ui-monospace, SFMono-Regular, monospace'
        : '500 9.5px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(
        `进${rightStates.length} · 出${leftStates.length}`,
        hubX,
        hubY + (compact ? 10 : 15)
      );
    };

    const tick = () => {
      if (!isVisible || !isDocActive || reducedMotion || pausedRef.current) return;
      drawFrame(true);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (isDocActive && isVisible && !reducedMotion && !pausedRef.current) {
        window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(tick);
      }
    };
    resumeTickRef.current = startLoop;

    drawFrame(false);
    startLoop();

    const onVisibility = () => {
      isDocActive = !document.hidden;
      startLoop();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
        startLoop();
      },
      { threshold: 0.05 }
    );
    io.observe(box);

    return () => {
      resumeTickRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.cancelAnimationFrame(resizeRaf);
      document.removeEventListener('visibilitychange', onVisibility);
      io.disconnect();
      ro.disconnect();
    };
  }, [hasCanvas]);

  const findHitSector = (
    clientX: number,
    clientY: number
  ): NodeHitTarget | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: NodeHitTarget | null = null;
    let bestDist = 30;
    for (const h of hitTargetsRef.current) {
      const hitPad = h.isHero ? Math.max(20, h.radius + 8) : 14;
      const dAx = Math.hypot(x - h.ax, y - h.ay);
      const axDist = dAx <= hitPad ? dAx * 0.7 : dAx;
      const dLx =
        Math.abs(y - h.ly) < (h.isHero ? 18 : 11) &&
        ((h.node.side === 'out' && x >= h.lx - 115 && x <= h.ax + hitPad) ||
          (h.node.side === 'in' && x >= h.ax - hitPad && x <= h.lx + 115))
          ? Math.abs(y - h.ly)
          : 999;
      const d = Math.min(axDist, dLx);
      if (d < bestDist) {
        bestDist = d;
        best = h;
      }
    }
    return best;
  };

  const heatmapRects = useMemo(() => {
    const all: CanvasSectorNode[] = [...inNodes, ...outNodes]
      .sort((a, b) => b.amountYi - a.amountYi);
    const list = all.map((n) => ({
      ...n,
      weight: Math.max(0.6, Math.pow(n.amountYi, 0.72)),
    }));
    return layoutTreemap(list, 0, 0, 100, 100);
  }, [inNodes, outNodes]);

  return (
    <section className="hud-frame flex h-full flex-col overflow-hidden rounded-xl border p-3.5">
      {/* Clean Header */}
      <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'radar' ? (
            <Radar className="h-4 w-4 text-amber-400" />
          ) : (
            <LayoutGrid className="h-4 w-4 text-amber-400" />
          )}
          <h2 className="text-turbopack text-[15px] font-bold">板块资金雷达</h2>
          <TermTip
            term="板块资金雷达 & 面积热力图"
            desc="实时展现48个行业今日盘中主力流入/流出：左翼翡翠流出、右翼绯红流入，内弧6大龙头以立体玻璃球呈现；切换「面积热力图」可按成交额面积对比涨跌。"
            tip="点击任意板块球或方块即可下钻查看成分股与领涨龙头，并同步联动下方5日轮动与五周期手法。"
            size="sm"
          />
          <span
            className={`rounded px-1.5 py-0.5 text-xs font-medium ${
              isLiveSession
                ? 'bg-sky-500/15 text-sky-300'
                : 'bg-[#171d28] text-slate-400'
            }`}
          >
            {isLiveSession ? '3s实时' : '休市静态'}
          </span>
          {totalSectorsCount > 0 && (
            <span className="rounded bg-[#171d28] px-1.5 py-0.5 font-mono text-xs text-slate-300">
              {totalSectorsCount} 行业
            </span>
          )}
          <div className="bd-inset inline-flex rounded-lg border p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('radar')}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 font-semibold transition ${
                viewMode === 'radar'
                  ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              资金雷达
            </button>
            <button
              type="button"
              onClick={() => setViewMode('heatmap')}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 font-semibold transition ${
                viewMode === 'heatmap'
                  ? 'bg-[#1a2234] text-white ring-1 ring-indigo-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              面积热力图
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
          <span className="text-emerald-300">
            {outflowSectors.length} 板块流出 ↓
            <strong className="ml-1 font-mono text-sm font-bold text-emerald-400">
              {totalOutflowSumYi.toFixed(1)}亿
            </strong>
          </span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-300" />
          <span className="text-red-300">
            {inflowSectors.length} 板块流入 ↑
            <strong className="ml-1 font-mono text-sm font-bold text-red-400">
              {totalInflowSumYi.toFixed(1)}亿
            </strong>
          </span>
          <span className="font-medium text-slate-200">
            {upCount}涨 / {downCount}跌
          </span>
        </div>
      </div>

      {/* Full-Width 48-Sector Particle Canvas */}
      {totalSectorsCount === 0 ? (
        <div className="mt-2 flex flex-1 flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#0b0f17] px-4 py-10 text-center text-xs">
          <Radar className="h-5 w-5 text-slate-300" />
          <div className="font-medium text-slate-200">
            {preOpenAuction
              ? '集合竞价中，09:30 开盘自动点亮'
              : '正在同步板块资金流...'}
          </div>
        </div>
      ) : (
        <div
          ref={canvasBoxRef}
          className="relative mt-2 min-h-[320px] flex-1 overflow-hidden rounded-xl border border-indigo-500/20 bg-[#07090f]"
        >
          <div className="pointer-events-none hidden sm:block absolute top-2 left-2.5 z-10 rounded-md border border-emerald-500/20 bg-[#07090f]/85 px-2 py-0.5 text-xs font-medium text-emerald-400/95 backdrop-blur-sm">
            净流出 · {outflowSectors.length}
          </div>
          <div className="pointer-events-none hidden sm:block absolute top-2 right-2.5 z-10 rounded-md border border-red-500/20 bg-[#07090f]/85 px-2 py-0.5 text-xs font-medium text-red-400/95 backdrop-blur-sm">
            净流入 · {inflowSectors.length}
          </div>

          {/* Spotlight Gemini Floating Telemetry Capsule on Hover */}
          {activeNode && (
            <div className="bd-glass pointer-events-none absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2.5 whitespace-nowrap rounded-xl border border-indigo-400/35 px-3.5 py-1.5 text-xs tabular-nums shadow-2xl">
              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[11px] font-bold text-indigo-200">
                #{activeNode.rank + 1}
              </span>
              <span className="font-semibold text-white">{activeNode.label}</span>
              <span
                className={`font-mono font-semibold ${
                  activeNode.signedNetYi >= 0 ? 'text-red-400' : 'text-emerald-400'
                }`}
              >
                {formatArrowYiSmart(activeNode.signedNetYi)}
              </span>
              <span
                className={`font-mono ${
                  activeNode.changePct >= 0 ? 'text-red-300' : 'text-emerald-300'
                }`}
              >
                {activeNode.changePct >= 0 ? '↑' : '↓'}
                {Math.abs(activeNode.changePct).toFixed(2)}%
              </span>
              <span className="text-slate-300">
                占比 {(activeNode.ratio * 100).toFixed(1)}%
              </span>
              {activeNode.leadStock && (
                <span className="text-indigo-200">
                  领涨：{activeNode.leadStock}
                </span>
              )}
            </div>
          )}

          <canvas
            ref={canvasRef}
            className="absolute inset-0 block h-full w-full cursor-pointer touch-pan-y"
            onMouseMove={(e) => {
              const hit = findHitSector(e.clientX, e.clientY);
              setHoveredSectorCode(hit ? hit.node.code : null);
            }}
            onMouseLeave={() => setHoveredSectorCode(null)}
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (!t) return;
              const hit = findHitSector(t.clientX, t.clientY);
              if (hit) setHoveredSectorCode(hit.node.code);
            }}
            onTouchMove={(e) => {
              const t = e.touches[0];
              if (!t) return;
              const hit = findHitSector(t.clientX, t.clientY);
              if (hit) setHoveredSectorCode(hit.node.code);
            }}
            onClick={(e) => {
              const hit = findHitSector(e.clientX, e.clientY);
              if (hit) handleSectorPick(hit.node.code);
            }}
          />

          {/* Moomoo-style Area Treemap Heatmap Overlay (keeps canvas mounted, 0px height jump) */}
          {viewMode === 'heatmap' && (
            <div className="absolute inset-0 z-20 bg-[#0b0f17] p-1">
              <div className="relative h-full w-full">
                {heatmapRects.map(({ item, x, y, w, h }) => {
                  const palette = getHeatmapCellColors(
                    item.changePct,
                    item.signedNetYi
                  );
                  const isLarge = w >= 12 && h >= 14;
                  const isMedium = w >= 7 && h >= 9;
                  const isSelectedCell = selectedSectorCode === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      title={`${item.label} | 涨跌幅 ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(2)}% | 主力净流 ${formatArrowYiSmart(item.signedNetYi)}${item.leadStock ? ` | 领涨：${item.leadStock}` : ''}（点击查看板块个股）`}
                      onClick={() => handleSectorPick(item.code)}
                      style={{
                        left: `${x}%`,
                        top: `${y}%`,
                        width: `${w}%`,
                        height: `${h}%`,
                      }}
                      className={`group absolute overflow-hidden p-0.5 text-left transition-transform hover:z-30`}
                    >
                      <div
                        className={`flex h-full w-full flex-col items-center justify-center rounded-[4px] border px-1 text-center transition group-hover:border-white/70 group-hover:brightness-115 ${palette.bg} ${
                          isSelectedCell
                            ? 'border-cyan-400 ring-1 ring-cyan-400/70'
                            : palette.border
                        }`}
                      >
                        <span
                          className={`max-w-full truncate font-semibold text-white drop-shadow-sm ${
                            isLarge
                              ? 'text-xs sm:text-[13px]'
                              : 'text-xs'
                          }`}
                        >
                          {item.label}
                        </span>
                        {isMedium && (
                          <span className="mt-0.5 font-mono text-xs font-medium text-white/90 tabular-nums">
                            {formatArrowPct(item.changePct, 2)}
                          </span>
                        )}
                        {isLarge && (
                          <span className="mt-0.5 font-mono text-xs text-white/75 tabular-nums">
                            {formatArrowYiSmart(item.signedNetYi)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Floating In-Place Sector Constituent Stocks Drawer (zero height jump) */}
          {selectedSectorCode && (() => {
            const sectorMeta = allNodesMap.get(selectedSectorCode);
            const drill = drilldownMap[selectedSectorCode];
            const isLoading = loadingSectorCode === selectedSectorCode && !drill;
            const rows =
              stockTab === 'inflow'
                ? (drill?.netInflowStocks ?? [])
                : stockTab === 'outflow'
                  ? (drill?.netOutflowStocks ?? [])
                  : (drill?.leadStocks ?? []);

            return (
              <div className="absolute inset-x-2 bottom-2 z-30 flex max-h-[72%] flex-col overflow-hidden rounded-xl border border-indigo-400/35 bg-[#10141e]/96 p-3 shadow-2xl backdrop-blur-md">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 pb-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-semibold text-cyan-300">
                      {sectorMeta?.label ?? selectedSectorCode}
                    </span>
                    {sectorMeta && (
                      <>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            sectorMeta.changePct >= 0
                              ? 'text-red-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {sectorMeta.changePct >= 0 ? '↑' : '↓'}
                          {Math.abs(sectorMeta.changePct).toFixed(2)}%
                        </span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            sectorMeta.signedNetYi >= 0
                              ? 'text-red-300'
                              : 'text-emerald-300'
                          }`}
                        >
                          主力 {formatArrowYiSmart(sectorMeta.signedNetYi)}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <div className="bd-inset inline-flex rounded-lg border p-0.5 text-xs">
                      {(
                        [
                          ['inflow', '主力净买'],
                          ['amount', '成交额龙头'],
                          ['outflow', '主力流出'],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setStockTab(k)}
                          className={`whitespace-nowrap rounded-md px-2 py-0.5 transition ${
                            stockTab === k
                              ? 'bg-slate-800 font-semibold text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    {onSelectSector && sectorMeta && (
                      <button
                        type="button"
                        onClick={() => onSelectSector(sectorMeta.label)}
                        className="inline-flex items-center gap-0.5 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-xs text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-300"
                      >
                        <span>查机构重仓</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setSelectedSectorCode(null)}
                      aria-label="收起板块个股"
                      className="inline-flex cursor-pointer items-center gap-0.5 rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-xs text-slate-300 transition hover:text-white"
                    >
                      <X className="h-3 w-3" />
                      <span>收起</span>
                    </button>
                  </div>
                </div>

                {isLoading ? (
                  <div className="mt-2.5 flex h-[140px] items-center justify-center gap-2 text-xs text-slate-300">
                    <Activity className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                    <span>正在拉取板块实时领涨与资金净买个股...</span>
                  </div>
                ) : rows.length === 0 ? (
                  <div className="mt-2.5 flex h-[120px] items-center justify-center text-xs text-slate-300">
                    {stockTab === 'outflow'
                      ? '该板块当前无明显净流出个股'
                      : '暂无该板块实时个股明细'}
                  </div>
                ) : (
                  <div className="mt-2.5 grid min-h-0 flex-1 auto-rows-max grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                    {rows.map((st) => {
                      const isUp = st.changePct >= 0;
                      const netPositive = (st.netYi ?? 0) >= 0;
                      return (
                        <div
                          key={`${stockTab}-${st.tsCode}`}
                          onClick={() => onSelectStock?.(st.tsCode)}
                          className="group cursor-pointer rounded-lg border border-slate-700/80 bg-[#131822] px-2.5 py-2 transition hover:border-amber-400/50 hover:bg-[#19202c]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-white group-hover:text-cyan-300">
                                {st.name}
                              </span>
                              <span className="font-mono text-xs text-slate-300">
                                {st.tsCode.slice(0, 6)}
                              </span>
                            </div>

                            <div className="shrink-0 font-mono text-xs tabular-nums">
                              <span className="mr-1.5 text-slate-200">
                                {st.price.toFixed(2)}
                              </span>
                              <span
                                className={`font-semibold ${
                                  isUp ? 'text-red-400' : 'text-emerald-400'
                                }`}
                              >
                                {formatArrowPct(st.changePct, 2)}
                              </span>
                            </div>
                          </div>

                          <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-xs tabular-nums text-slate-400">
                            <span>
                              主力{' '}
                              {st.netYi !== null ? (
                                <strong
                                  className={
                                    netPositive
                                      ? 'text-red-300'
                                      : 'text-emerald-300'
                                  }
                                >
                                  {formatArrowYiSmart(st.netYi)}
                                </strong>
                              ) : (
                                '--'
                              )}
                              {st.netRatioPct !== null && (
                                <span className="ml-1 text-[11px] text-slate-300">
                                  ({st.netRatioPct >= 0 ? '+' : ''}
                                  {st.netRatioPct.toFixed(1)}%)
                                </span>
                              )}
                            </span>
                            <span className="shrink-0">
                              额 {formatYiSmart(st.amountYi)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </section>
  );
}
