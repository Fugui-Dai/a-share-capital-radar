'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import type { SectorStageItem } from './SectorSankeyFlowStage';

interface SectorCapitalRadarCanvasProps {
  inflowSectors: SectorStageItem[];
  outflowSectors: SectorStageItem[];
  hoveredCode: string | null;
  selectedCode: string | null;
  paused?: boolean;
  onHoverChange: (code: string | null) => void;
  onSelectSector: (code: string) => void;
}

interface GalaxyStarNode {
  item: SectorStageItem;
  side: 'inflow' | 'outflow';
  rank: number;
  tier: 0 | 1 | 2; // 0 = Top5 Core+Pill, 1 = Mid Orbit, 2 = Outer Horizon
  angle: number;
  normR: number;
  ratio: number;
  wingSlotIdx: number; // 0..4 for tier 0, -1 otherwise
}

interface StarPacket {
  starIdx: number;
  t: number;
  speed: number;
  size: number;
}

interface HitTarget {
  code: string;
  x: number;
  y: number;
  r: number;
  boxX?: number;
  boxY?: number;
  boxW?: number;
  boxH?: number;
}

interface PlacedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface HoloSphereVertex {
  x: number;
  y: number;
  z: number;
  isOrbit: boolean;
  size: number;
}

/** Deterministic Fibonacci particle lattice + 2 tilted orbital rings for the 3D Holo Core */
const HOLO_SPHERE_VERTICES: HoloSphereVertex[] = (() => {
  const pts: HoloSphereVertex[] = [];
  const n = 168;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i += 1) {
    const y = 1 - (i / (n - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    pts.push({
      x: Math.cos(theta) * radiusAtY,
      y,
      z: Math.sin(theta) * radiusAtY,
      isOrbit: false,
      size: i % 7 === 0 ? 1.75 : 1.15,
    });
  }
  const orbitCount = 44;
  for (let i = 0; i < orbitCount; i += 1) {
    const a = (i / orbitCount) * Math.PI * 2;
    const tiltA = 0.42;
    const x = Math.cos(a) * 1.16;
    const y0 = Math.sin(a) * 1.16;
    pts.push({
      x,
      y: y0 * Math.sin(tiltA),
      z: y0 * Math.cos(tiltA),
      isOrbit: true,
      size: i % 4 === 0 ? 1.55 : 0.95,
    });
  }
  return pts;
})();

function boxesOverlap(a: PlacedBox, b: PlacedBox, pad = 4): boolean {
  return !(
    a.x + a.w + pad < b.x ||
    b.x + b.w + pad < a.x ||
    a.y + a.h + pad < b.y ||
    b.y + b.h + pad < a.y
  );
}

function normalizeAngleDelta(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function evalCubicBezier(
  x0: number,
  y0: number,
  cp1x: number,
  cp1y: number,
  cp2x: number,
  cp2y: number,
  x1: number,
  y1: number,
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * x0 + 3 * uu * t * cp1x + 3 * u * tt * cp2x + ttt * x1,
    y: uuu * y0 + 3 * uu * t * cp1y + 3 * u * tt * cp2y + ttt * y1,
  };
}

function evalQuadBezier(
  x0: number,
  y0: number,
  cpx: number,
  cpy: number,
  x1: number,
  y1: number,
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  return {
    x: u * u * x0 + 2 * u * t * cpx + t * t * x1,
    y: u * u * y0 + 2 * u * t * cpy + t * t * y1,
  };
}

function drawPillRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function distributeHemisphereNodes(
  items: SectorStageItem[],
  side: 'inflow' | 'outflow'
): GalaxyStarNode[] {
  if (items.length === 0) return [];
  const maxAmt = Math.max(0.1, items[0].amountYi);
  const out: GalaxyStarNode[] = [];

  // Hemisphere spans: Right = -68°..+68°, Left = 112°..248°
  const startDeg = side === 'inflow' ? -66 : 114;
  const spanDeg = 132;

  const t0 = items.slice(0, 5);
  const t1 = items.slice(5, 19);
  const t2 = items.slice(19);

  // Tier 0: Inner Orbit (Top 5 leaders per hemisphere)
  t0.forEach((item, idx) => {
    const frac = t0.length <= 1 ? 0.5 : idx / (t0.length - 1);
    const deg =
      side === 'inflow'
        ? startDeg + 10 + frac * (spanDeg - 20)
        : 248 - 10 - frac * (spanDeg - 20);
    const ratio = Math.max(0.25, Math.min(1, item.amountYi / maxAmt));
    out.push({
      item,
      side,
      rank: idx + 1,
      tier: 0,
      angle: (deg * Math.PI) / 180,
      normR: 0.42 + (idx % 2) * 0.045,
      ratio,
      wingSlotIdx: idx,
    });
  });

  // Tier 1: Mid Orbit (Ranks 6..19)
  t1.forEach((item, idx) => {
    const frac = t1.length <= 1 ? 0.5 : (idx + 0.5) / t1.length;
    const degBase = startDeg + frac * spanDeg;
    const jitter = (((idx * 37) % 11) - 5) * 1.1;
    const ratio = Math.max(0.14, Math.min(0.85, item.amountYi / maxAmt));
    out.push({
      item,
      side,
      rank: 6 + idx,
      tier: 1,
      angle: ((degBase + jitter) * Math.PI) / 180,
      normR: 0.62 + (idx % 3) * 0.055,
      ratio,
      wingSlotIdx: -1,
    });
  });

  // Tier 2: Outer Deep-Space Orbit (All remaining sectors 20..All)
  t2.forEach((item, idx) => {
    // Interleave angles evenly across 2 concentric outer sub-tracks so all 40-90+ stars breathe
    const frac = t2.length <= 1 ? 0.5 : (idx + 0.45) / t2.length;
    const degBase = startDeg - 4 + frac * (spanDeg + 8);
    const jitter = (((idx * 53) % 13) - 6) * 0.9;
    const ratio = Math.max(0.08, Math.min(0.65, item.amountYi / maxAmt));
    out.push({
      item,
      side,
      rank: 20 + idx,
      tier: 2,
      angle: ((degBase + jitter) * Math.PI) / 180,
      normR: 0.83 + (idx % 3) * 0.055,
      ratio,
      wingSlotIdx: -1,
    });
  });

  return out;
}

export default function SectorCapitalRadarCanvas({
  inflowSectors,
  outflowSectors,
  hoveredCode,
  selectedCode,
  paused = false,
  onHoverChange,
  onSelectSector,
}: SectorCapitalRadarCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stars = useMemo<GalaxyStarNode[]>(
    () => [
      ...distributeHemisphereNodes(outflowSectors, 'outflow'),
      ...distributeHemisphereNodes(inflowSectors, 'inflow'),
    ],
    [inflowSectors, outflowSectors]
  );

  const netMarketSummary = useMemo(() => {
    const sumIn = inflowSectors.reduce((s, x) => s + x.amountYi, 0);
    const sumOut = outflowSectors.reduce((s, x) => s + x.amountYi, 0);
    return {
      inflow: sumIn,
      outflow: sumOut,
      net: sumIn - sumOut,
      inCount: inflowSectors.length,
      outCount: outflowSectors.length,
    };
  }, [inflowSectors, outflowSectors]);

  const stateRef = useRef({
    stars,
    hoveredCode,
    selectedCode,
    paused,
    netMarketSummary,
  });

  useEffect(() => {
    stateRef.current = {
      stars,
      hoveredCode,
      selectedCode,
      paused,
      netMarketSummary,
    };
  }, [stars, hoveredCode, selectedCode, paused, netMarketSummary]);

  const packetsRef = useRef<StarPacket[]>([]);
  const hitTargetsRef = useRef<HitTarget[]>([]);

  // Initialize moving energy packets for Tier 0 + Tier 1 stars (keep density silky & uncluttered)
  useEffect(() => {
    const list: StarPacket[] = [];
    stars.forEach((st, starIdx) => {
      if (st.tier === 2 && starIdx % 2 !== 0) return;
      const count = st.tier === 0 ? 3 : st.tier === 1 ? 1 : 1;
      for (let k = 0; k < count; k += 1) {
        const seed = ((starIdx + 3) * 29 + k * 19) % 100;
        list.push({
          starIdx,
          t: (k / count + seed * 0.004) % 1,
          speed: (st.tier === 0 ? 0.28 : 0.19) + st.ratio * 0.2 + (seed % 5) * 0.014,
          size: st.tier === 0 ? 1.45 + st.ratio * 0.85 : 1.0 + st.ratio * 0.45,
        });
      }
    });
    packetsRef.current = list;
  }, [stars]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = container.clientWidth || 760;
    let height = container.clientHeight || 415;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = container.clientWidth || 760;
      height = container.clientHeight || 415;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let sweepAngle = -Math.PI * 0.25;
    let timeAcc = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const st = stateRef.current;
      if (!prefersReducedMotion && !st.paused) {
        timeAcc += dt;
        sweepAngle = (sweepAngle + dt * 0.62) % (Math.PI * 2);
        for (const pkt of packetsRef.current) {
          pkt.t = (pkt.t + dt * pkt.speed) % 1;
        }
      }

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, width, height);

        const cx = width * 0.5;
        const cy = height * 0.52;
        const compact = width < 600;
        const showWingPills = width >= 540;

        // Reserve left/right wing space for Top-5 leader capsules while letting elliptical galaxy expand wide
        const wingReserve = showWingPills ? (width >= 760 ? 156 : 124) : 18;
        const ry = Math.max(95, (height - 54) * 0.5);
        const rx = Math.max(95, Math.min(ry * 1.48, (width - wingReserve * 2) * 0.5));
        const coreR = Math.max(36, Math.min(52, Math.min(rx, ry) * 0.34));

        // 1. Dual-Hemisphere Nebula Backdrop (Cool Emerald West | Warm Crimson East)
        const baseGlow = ctx.createRadialGradient(cx, cy, coreR * 0.3, cx, cy, Math.max(rx, ry) * 1.5);
        baseGlow.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
        baseGlow.addColorStop(0.5, 'rgba(15, 23, 42, 0.36)');
        baseGlow.addColorStop(1, 'rgba(4, 7, 14, 0)');
        ctx.fillStyle = baseGlow;
        ctx.fillRect(0, 0, width, height);

        const westNebula = ctx.createRadialGradient(
          cx - rx * 0.52,
          cy,
          10,
          cx - rx * 0.45,
          cy,
          rx * 0.95
        );
        westNebula.addColorStop(0, 'rgba(16, 185, 129, 0.09)');
        westNebula.addColorStop(1, 'rgba(16, 185, 129, 0)');
        ctx.fillStyle = westNebula;
        ctx.fillRect(0, 0, width, height);

        const eastNebula = ctx.createRadialGradient(
          cx + rx * 0.52,
          cy,
          10,
          cx + rx * 0.45,
          cy,
          rx * 0.95
        );
        eastNebula.addColorStop(0, 'rgba(244, 63, 94, 0.095)');
        eastNebula.addColorStop(1, 'rgba(244, 63, 94, 0)');
        ctx.fillStyle = eastNebula;
        ctx.fillRect(0, 0, width, height);

        // 2. 3-Tier Orbital Astrolabe Rings + Azimuth Grid + Fine Degree Compass
        const orbitRings = [0.46, 0.72, 0.96];
        orbitRings.forEach((rf, i) => {
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx * rf, ry * rf, 0, 0, Math.PI * 2);
          ctx.strokeStyle =
            i === 2
              ? 'rgba(56, 189, 248, 0.22)'
              : i === 1
                ? 'rgba(148, 163, 184, 0.12)'
                : 'rgba(148, 163, 184, 0.15)';
          ctx.lineWidth = i === 2 ? 1.15 : 0.85;
          if (i === 1) ctx.setLineDash([3, 6]);
          ctx.stroke();
          ctx.setLineDash([]);
        });

        // Subtle North-South Axis Divider separating Outflow vs Inflow Hemispheres
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
        ctx.lineWidth = 0.85;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.moveTo(cx, cy - ry * 1.04);
        ctx.lineTo(cx, cy + ry * 1.04);
        ctx.stroke();
        ctx.setLineDash([]);

        // Faint 30° Azimuth Spokes
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
        ctx.lineWidth = 0.75;
        for (let deg = 0; deg < 180; deg += 30) {
          if (deg === 90) continue;
          const rad = (deg * Math.PI) / 180;
          ctx.beginPath();
          ctx.moveTo(cx - Math.cos(rad) * rx * 0.96, cy - Math.sin(rad) * ry * 0.96);
          ctx.lineTo(cx + Math.cos(rad) * rx * 0.96, cy + Math.sin(rad) * ry * 0.96);
          ctx.stroke();
        }

        // Delicate outer degree tick compass
        for (let deg = 0; deg < 360; deg += 4) {
          const rad = (deg * Math.PI) / 180;
          const major = deg % 20 === 0;
          const r1 = 0.985;
          const r2 = major ? 1.035 : 1.012;
          ctx.strokeStyle = major
            ? 'rgba(125, 211, 252, 0.34)'
            : 'rgba(148, 163, 184, 0.13)';
          ctx.lineWidth = major ? 1.0 : 0.6;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(rad) * rx * r1, cy + Math.sin(rad) * ry * r1);
          ctx.lineTo(cx + Math.cos(rad) * rx * r2, cy + Math.sin(rad) * ry * r2);
          ctx.stroke();
        }

        // 3. Volumetric Sonar Sweep Cone (360° live scanner)
        if (!prefersReducedMotion) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const beamSpan = 0.72;
          const segs = 16;
          for (let s = 0; s < segs; s += 1) {
            const a0 = sweepAngle - (s / segs) * beamSpan;
            const a1 = sweepAngle - ((s + 1) / segs) * beamSpan;
            const alpha = Math.pow(1 - s / segs, 1.7) * 0.085;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.ellipse(cx, cy, rx * 0.96, ry * 0.96, 0, a1, a0);
            ctx.closePath();
            ctx.fillStyle = `rgba(56, 189, 248, ${alpha.toFixed(4)})`;
            ctx.fill();
          }
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(
            cx + Math.cos(sweepAngle) * rx * 0.96,
            cy + Math.sin(sweepAngle) * ry * 0.96
          );
          ctx.stroke();
          ctx.restore();
        }

        const activeCode = st.hoveredCode ?? st.selectedCode;

        // 4. Project ALL Sectors across the 3 Orbital Rings + Outer Wing Pillars
        const projected = st.stars.map((star) => {
          const sx = cx + Math.cos(star.angle) * rx * star.normR;
          const sy = cy + Math.sin(star.angle) * ry * star.normR;
          const isIn = star.side === 'inflow';
          const deltaSweep = Math.abs(normalizeAngleDelta(star.angle, sweepAngle));
          const sweepHit = deltaSweep < 0.38 ? 1 - deltaSweep / 0.38 : 0;

          // Curve control point for Star <-> Core optical filament
          const bend = sy >= cy ? 1 : -1;
          const cpx = (cx + sx) * 0.5;
          const cpy = (cy + sy) * 0.5 + bend * ry * 0.16 * (1 - Math.abs(Math.cos(star.angle)));

          // Anchor point on central core perimeter
          const coreAng = Math.atan2(sy - cy, sx - cx);
          const coreEdgeX = cx + Math.cos(coreAng) * coreR;
          const coreEdgeY = cy + Math.sin(coreAng) * coreR;

          return {
            ...star,
            sx,
            sy,
            isIn,
            cpx,
            cpy,
            coreEdgeX,
            coreEdgeY,
            sweepHit,
          };
        });

        // 5. Star-to-Core Gravity Optical Conduits (Tier 0 bright, Tier 1 subtle, Tier 2 on hover/sweep)
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        for (const p of projected) {
          const isFocus = activeCode === p.item.code;
          const isDim = Boolean(activeCode) && !isFocus;

          if (!isFocus && p.tier === 2 && p.sweepHit < 0.15) continue;

          const baseAlpha = isDim
            ? 0.04
            : isFocus
              ? 0.98
              : p.tier === 0
                ? 0.38 + p.ratio * 0.32 + p.sweepHit * 0.22
                : p.tier === 1
                  ? 0.13 + p.ratio * 0.14 + p.sweepHit * 0.28
                  : p.sweepHit * 0.45;

          const coreW = isFocus
            ? 2.4
            : p.tier === 0
              ? 1.15 + p.ratio * 1.15
              : 0.75 + p.ratio * 0.5;

          if (p.tier === 0 || isFocus) {
            ctx.strokeStyle = p.isIn
              ? `rgba(244, 63, 94, ${(baseAlpha * 0.34).toFixed(3)})`
              : `rgba(16, 185, 129, ${(baseAlpha * 0.34).toFixed(3)})`;
            ctx.lineWidth = coreW * 3.8;
            ctx.beginPath();
            ctx.moveTo(p.coreEdgeX, p.coreEdgeY);
            ctx.quadraticCurveTo(p.cpx, p.cpy, p.sx, p.sy);
            ctx.stroke();
          }

          ctx.strokeStyle = p.isIn
            ? `rgba(251, 113, 133, ${baseAlpha.toFixed(3)})`
            : `rgba(52, 211, 153, ${baseAlpha.toFixed(3)})`;
          ctx.lineWidth = coreW;
          ctx.beginPath();
          ctx.moveTo(p.coreEdgeX, p.coreEdgeY);
          ctx.quadraticCurveTo(p.cpx, p.cpy, p.sx, p.sy);
          ctx.stroke();
        }

        // Photon energy comets flowing between core and sector stars
        for (const pkt of packetsRef.current) {
          const p = projected[pkt.starIdx];
          if (!p) continue;
          const isFocus = activeCode === p.item.code;
          const isDim = Boolean(activeCode) && !isFocus;
          if (isDim) continue;

          const x0 = p.isIn ? p.coreEdgeX : p.sx;
          const y0 = p.isIn ? p.coreEdgeY : p.sy;
          const x1 = p.isIn ? p.sx : p.coreEdgeX;
          const y1 = p.isIn ? p.sy : p.coreEdgeY;

          const pos = evalQuadBezier(x0, y0, p.cpx, p.cpy, x1, y1, pkt.t);
          const tail = evalQuadBezier(x0, y0, p.cpx, p.cpy, x1, y1, Math.max(0, pkt.t - 0.08));

          const grad = ctx.createLinearGradient(tail.x, tail.y, pos.x, pos.y);
          if (p.isIn) {
            grad.addColorStop(0, 'rgba(244, 63, 94, 0)');
            grad.addColorStop(1, isFocus ? 'rgba(254, 240, 138, 1)' : 'rgba(253, 164, 175, 0.9)');
          } else {
            grad.addColorStop(0, 'rgba(16, 185, 129, 0)');
            grad.addColorStop(1, isFocus ? 'rgba(167, 243, 208, 1)' : 'rgba(110, 231, 183, 0.88)');
          }
          ctx.strokeStyle = grad;
          ctx.lineWidth = isFocus ? pkt.size * 1.5 : pkt.size;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tail.x, tail.y);
          ctx.lineTo(pos.x, pos.y);
          ctx.stroke();

          ctx.fillStyle = p.isIn ? '#fde68a' : '#a7f3d0';
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, isFocus ? pkt.size * 1.15 : pkt.size * 0.78, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // 6. Central 3D Perspective Rotating Particle Sphere (SIGNAL SHELL Core) + Ratio Arcs
        const { inflow, outflow, net, inCount, outCount } = st.netMarketSummary;
        const netPos = net >= 0;
        const sphereR = coreR * 1.18;

        const coreGlow = ctx.createRadialGradient(cx, cy, coreR * 0.25, cx, cy, sphereR * 1.85);
        coreGlow.addColorStop(0, 'rgba(56, 189, 248, 0.26)');
        coreGlow.addColorStop(0.5, 'rgba(15, 23, 42, 0.34)');
        coreGlow.addColorStop(1, 'rgba(4, 7, 14, 0)');
        ctx.fillStyle = coreGlow;
        ctx.beginPath();
        ctx.arc(cx, cy, sphereR * 1.85, 0, Math.PI * 2);
        ctx.fill();

        // Dark contrast substrate dome
        const coreFill = ctx.createRadialGradient(cx, cy - coreR * 0.2, 4, cx, cy, coreR * 1.02);
        coreFill.addColorStop(0, 'rgba(13, 21, 38, 0.88)');
        coreFill.addColorStop(1, 'rgba(5, 9, 17, 0.94)');
        ctx.fillStyle = coreFill;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * 1.02, 0, Math.PI * 2);
        ctx.fill();

        // 3D Particle Sphere Projection (Rotation angular speed scales with real net flow momentum)
        const netSpinBoost = Math.min(0.42, Math.abs(net) / 280);
        const yaw = timeAcc * (0.26 + netSpinBoost);
        const pitch = 0.26;
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        const cosP = Math.cos(pitch);
        const sinP = Math.sin(pitch);

        const projectedSphere = HOLO_SPHERE_VERTICES.map((v) => {
          const x1 = v.x * cosY - v.z * sinY;
          const z1 = v.x * sinY + v.z * cosY;
          const y2 = v.y * cosP - z1 * sinP;
          const z2 = v.y * sinP + z1 * cosP;
          const persp = 2.6 / (2.6 - z2 * 0.65);
          const sx = cx + x1 * sphereR * persp;
          const sy = cy + y2 * sphereR * persp;
          return {
            sx,
            sy,
            z: z2,
            wx: x1,
            wy: y2,
            persp,
            isOrbit: v.isOrbit,
            size: v.size,
          };
        }).sort((a, b) => a.z - b.z);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const pt of projectedSphere) {
          const depthNorm = Math.max(0.12, Math.min(1, (pt.z + 1.2) / 2.4));
          const alpha = (pt.isOrbit ? 0.56 : 0.72) * (0.18 + depthNorm * 0.82);
          const isEquatorial = Math.abs(pt.wy) < 0.22 || pt.isOrbit;
          if (isEquatorial && Math.abs(pt.wx) < 0.35) {
            ctx.fillStyle = `rgba(125, 211, 252, ${alpha.toFixed(3)})`;
          } else if (pt.wx >= 0) {
            ctx.fillStyle = `rgba(251, 113, 133, ${alpha.toFixed(3)})`;
          } else {
            ctx.fillStyle = `rgba(52, 211, 153, ${alpha.toFixed(3)})`;
          }
          ctx.beginPath();
          ctx.arc(pt.sx, pt.sy, pt.size * (0.65 + depthNorm * 0.55), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Crisp tilted equatorial holo rings + outer cyan boundary
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(cx, cy, sphereR * 1.15, sphereR * 0.36, -0.22, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(251, 191, 36, 0.18)';
        ctx.beginPath();
        ctx.ellipse(cx, cy, sphereR * 1.1, sphereR * 0.32, 0.34, 0, Math.PI * 2);
        ctx.stroke();

        ctx.shadowColor = 'rgba(125, 211, 252, 0.72)';
        ctx.shadowBlur = 10;
        ctx.strokeStyle = 'rgba(147, 229, 254, 0.78)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Split Inflow/Outflow balance arc around core
        const totalMag = Math.max(1, inflow + outflow);
        const inShare = Math.min(0.84, Math.max(0.16, inflow / totalMag));
        const gaugeR = coreR + 6;
        const gap = 0.16;
        const rightSpan = inShare * (Math.PI * 2 - gap * 2);
        const leftSpan = (1 - inShare) * (Math.PI * 2 - gap * 2);

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineWidth = 2.6;
        ctx.shadowColor = 'rgba(248, 113, 113, 0.65)';
        ctx.shadowBlur = 8;
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.92)';
        ctx.beginPath();
        ctx.arc(cx, cy, gaugeR, -rightSpan * 0.5, rightSpan * 0.5);
        ctx.stroke();

        ctx.shadowColor = 'rgba(52, 211, 153, 0.65)';
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.92)';
        ctx.beginPath();
        ctx.arc(cx, cy, gaugeR, Math.PI - leftSpan * 0.5, Math.PI + leftSpan * 0.5);
        ctx.stroke();
        ctx.restore();

        // High-contrast translucent readout plate so center metrics never blur against 3D particles
        const plateW = coreR * 1.56;
        const plateH = compact ? 42 : 48;
        drawPillRect(ctx, cx - plateW * 0.5, cy - plateH * 0.5, plateW, plateH, 10);
        ctx.fillStyle = 'rgba(5, 9, 17, 0.76)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        // Central Hero Text
        ctx.textAlign = 'center';
        ctx.font = `600 10.5px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(`全行业 ${inCount + outCount} 板块`, cx, cy - (compact ? 11 : 13));

        ctx.font = `800 ${compact ? 13 : 16}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(`${netPos ? '+' : ''}${net.toFixed(1)}亿`, cx, cy + 4);

        ctx.font = `600 10.5px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = netPos ? '#fda4af' : '#6ee7b7';
        ctx.fillText(netPos ? '净流入核心' : '净流出核心', cx, cy + (compact ? 16 : 18));

        // 7. Render ALL Galaxy Star Nodes + Tier-1 Micro-Labels (strictly non-overlapping!)
        const nextHitTargets: HitTarget[] = [];
        const occupiedBoxes: PlacedBox[] = [
          // Protect central core box from micro-labels
          {
            x: cx - coreR - 14,
            y: cy - coreR - 14,
            w: (coreR + 14) * 2,
            h: (coreR + 14) * 2,
          },
        ];

        // Compute Top-5 Wing Pill boxes first so mid-orbit labels never touch wing pills
        const wingHeight = Math.min(height - 70, Math.max(210, height * 0.76));
        const wingTopY = cy - wingHeight * 0.5;
        const pillH = 28;
        const pillFont = `600 11.5px "PingFang SC", "Microsoft YaHei", sans-serif`;
        const maxWingW = Math.max(96, wingReserve - 16);

        interface WingPillLayout {
          node: (typeof projected)[number];
          pillX: number;
          pillY: number;
          pillW: number;
          pillH: number;
          anchorX: number;
          anchorY: number;
          nameTxt: string;
          valTxt: string;
        }
        const wingPills: WingPillLayout[] = [];

        if (showWingPills) {
          const tier0Nodes = projected.filter((p) => p.tier === 0);
          const inWingTotal = Math.max(1, tier0Nodes.filter((n) => n.isIn).length);
          const outWingTotal = Math.max(1, tier0Nodes.filter((n) => !n.isIn).length);
          for (const p of tier0Nodes) {
            const sideTotal = p.isIn ? inWingTotal : outWingTotal;
            const frac = sideTotal <= 1 ? 0.5 : p.wingSlotIdx / (sideTotal - 1);
            const centerY = wingTopY + frac * wingHeight;
            ctx.font = pillFont;
            const valTxt = `${p.item.signedNetYi >= 0 ? '+' : ''}${p.item.signedNetYi.toFixed(1)}亿`;
            let nameTxt = p.item.label;
            let txtW = ctx.measureText(`${nameTxt} ${valTxt}`).width;
            if (txtW + 26 > maxWingW && nameTxt.length > 4) {
              nameTxt = `${nameTxt.slice(0, 4)}..`;
              txtW = ctx.measureText(`${nameTxt} ${valTxt}`).width;
            }
            const pillW = Math.min(maxWingW, Math.max(108, Math.ceil(txtW + 28)));
            const normMid = (frac - 0.5) * 2;
            const bowInset = normMid * normMid * 12;
            const pillX = p.isIn
              ? Math.max(cx + rx * 0.92, width - pillW - 10 - bowInset)
              : Math.min(cx - rx * 0.92 - pillW, 10 + bowInset);
            const pillY = centerY - pillH * 0.5;
            const anchorX = p.isIn ? pillX : pillX + pillW;
            const anchorY = centerY;

            wingPills.push({
              node: p,
              pillX,
              pillY,
              pillW,
              pillH,
              anchorX,
              anchorY,
              nameTxt,
              valTxt,
            });
            occupiedBoxes.push({ x: pillX, y: pillY, w: pillW, h: pillH });
          }
        }

        // Draw curved fiber connections from Tier-0 Inner Stars -> Outer Wing Pills
        if (showWingPills) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (const wp of wingPills) {
            const p = wp.node;
            const isFocus = activeCode === p.item.code;
            const isDim = Boolean(activeCode) && !isFocus;
            const spanX = wp.anchorX - p.sx;
            const cp1x = p.sx + spanX * 0.45;
            const cp1y = p.sy;
            const cp2x = p.sx + spanX * 0.55;
            const cp2y = wp.anchorY;

            ctx.strokeStyle = isDim
              ? 'rgba(148, 163, 184, 0.08)'
              : p.isIn
                ? `rgba(251, 113, 133, ${isFocus ? 0.9 : 0.48})`
                : `rgba(52, 211, 153, ${isFocus ? 0.9 : 0.48})`;
            ctx.lineWidth = isFocus ? 1.8 : 1.05;
            ctx.beginPath();
            ctx.moveTo(p.sx, p.sy);
            ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, wp.anchorX, wp.anchorY);
            ctx.stroke();

            if (!prefersReducedMotion && !isDim && wp.node.ratio > 0.35) {
              const pt = evalCubicBezier(
                p.sx,
                p.sy,
                cp1x,
                cp1y,
                cp2x,
                cp2y,
                wp.anchorX,
                wp.anchorY,
                (timeAcc * 0.45 + p.wingSlotIdx * 0.2) % 1
              );
              ctx.fillStyle = p.isIn ? '#fecaca' : '#a7f3d0';
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, isFocus ? 2.2 : 1.5, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        }

        // Draw Star Dots (All 48..90+ Sectors!)
        let focusedStar: (typeof projected)[number] | null = null;
        for (const p of projected) {
          const isFocus = activeCode === p.item.code;
          const isDim = Boolean(activeCode) && !isFocus;
          if (isFocus) focusedStar = p;

          const baseR =
            p.tier === 0
              ? 5.5 + p.ratio * 4.2
              : p.tier === 1
                ? 3.8 + p.ratio * 2.8
                : 2.5 + p.ratio * 2.2;
          const starR = baseR + p.sweepHit * 1.8 + (isFocus ? 2.4 : 0);

          ctx.globalAlpha = isDim ? 0.22 : 1;

          // Breathing / Sweep Shockwave Ring for Tier 0 leaders or swept stars
          if (!prefersReducedMotion && ((p.tier === 0 && p.rank <= 2) || p.sweepHit > 0.4 || isFocus)) {
            const phase = p.sweepHit > 0.4 ? 1 - p.sweepHit : (timeAcc * 0.75 + p.rank * 0.22) % 1;
            const ringR = starR + phase * (isFocus ? 14 : 10);
            ctx.strokeStyle = p.isIn
              ? `rgba(251, 113, 133, ${((1 - phase) * 0.65).toFixed(2)})`
              : `rgba(52, 211, 153, ${((1 - phase) * 0.65).toFixed(2)})`;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, ringR, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Ambient Star Halo
          const halo = ctx.createRadialGradient(p.sx, p.sy, 0.5, p.sx, p.sy, starR * 2.6);
          halo.addColorStop(
            0,
            p.isIn
              ? `rgba(251, 113, 133, ${(0.55 + p.sweepHit * 0.35).toFixed(2)})`
              : `rgba(52, 211, 153, ${(0.5 + p.sweepHit * 0.35).toFixed(2)})`
          );
          halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, starR * 2.6, 0, Math.PI * 2);
          ctx.fill();

          // Core Star Body (Top 1 leader gets luminous gold-coral flare)
          ctx.fillStyle = p.isIn
            ? p.rank === 1
              ? '#fde047'
              : p.tier === 0
                ? '#fb7185'
                : p.tier === 1
                  ? '#f87171'
                  : 'rgba(248, 113, 113, 0.85)'
            : p.rank === 1
              ? '#5eead4'
              : p.tier === 0
                ? '#34d399'
                : p.tier === 1
                  ? '#10b981'
                  : 'rgba(52, 211, 153, 0.82)';
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, starR, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = isFocus ? '#ffffff' : 'rgba(255, 255, 255, 0.65)';
          ctx.lineWidth = isFocus ? 1.8 : p.tier === 0 ? 1.0 : 0.6;
          ctx.stroke();

          // Non-overlapping clean micro-labels for Tier 1 + Swept Outer Stars
          const showMicroTag =
            !isDim &&
            ((p.tier === 1 && p.rank <= 16) || (p.tier >= 1 && p.sweepHit > 0.52)) &&
            !isFocus;

          if (showMicroTag) {
            ctx.font = `600 11px "PingFang SC", "Microsoft YaHei", sans-serif`;
            const lbl = p.item.label.length > 5 ? p.item.label.slice(0, 5) : p.item.label;
            const lw = ctx.measureText(lbl).width + 10;
            const lh = 18;
            const lx = Math.max(
              wingReserve + 4,
              Math.min(width - wingReserve - lw - 4, p.sx - lw * 0.5)
            );
            const ly =
              p.sy < cy
                ? Math.max(24, p.sy - starR - lh - 4)
                : Math.min(height - lh - 20, p.sy + starR + 4);
            const candidate: PlacedBox = { x: lx, y: ly, w: lw, h: lh };

            if (!occupiedBoxes.some((b) => boxesOverlap(b, candidate, 6))) {
              occupiedBoxes.push(candidate);
              ctx.globalAlpha = p.tier === 2 ? Math.min(1, p.sweepHit * 1.4) : 0.88;
              drawPillRect(ctx, lx, ly, lw, lh, 4);
              ctx.fillStyle = 'rgba(7, 11, 20, 0.82)';
              ctx.fill();
              ctx.strokeStyle = p.isIn
                ? 'rgba(251, 113, 133, 0.35)'
                : 'rgba(52, 211, 153, 0.35)';
              ctx.lineWidth = 0.7;
              ctx.stroke();

              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillStyle = p.isIn ? '#fecdd3' : '#d1fae5';
              ctx.fillText(lbl, lx + lw * 0.5, ly + lh * 0.5 + 0.5);
              ctx.textBaseline = 'alphabetic';
            }
          }

          nextHitTargets.push({
            code: p.item.code,
            x: p.sx,
            y: p.sy,
            r: Math.max(12, starR + 7),
          });
          ctx.globalAlpha = 1;
        }

        // 8. Draw Outer Wing Frosted Glass Capsules (Top 5 Outflow Left + Top 5 Inflow Right)
        for (const wp of wingPills) {
          const p = wp.node;
          const isFocus = activeCode === p.item.code;
          const isDim = Boolean(activeCode) && !isFocus;
          ctx.globalAlpha = isDim ? 0.3 : 1;

          drawPillRect(ctx, wp.pillX, wp.pillY, wp.pillW, wp.pillH, wp.pillH * 0.5);
          const bg = ctx.createLinearGradient(wp.pillX, wp.pillY, wp.pillX, wp.pillY + wp.pillH);
          bg.addColorStop(0, isFocus ? (p.isIn ? '#2a1622' : '#0f2723') : '#131b29');
          bg.addColorStop(1, '#0b101b');
          ctx.fillStyle = bg;
          ctx.fill();

          ctx.strokeStyle = isFocus
            ? p.isIn
              ? '#fb7185'
              : '#34d399'
            : 'rgba(148, 163, 184, 0.22)';
          ctx.lineWidth = isFocus ? 1.4 : 0.85;
          ctx.stroke();

          // Glowing Dot + Name + Flow Value
          const dotX = wp.pillX + 11;
          const dotY = wp.pillY + wp.pillH * 0.5;
          ctx.fillStyle = p.isIn ? '#f87171' : '#34d399';
          ctx.beginPath();
          ctx.arc(dotX, dotY, 2.7, 0, Math.PI * 2);
          ctx.fill();

          ctx.font = pillFont;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#f1f5f9';
          ctx.fillText(wp.nameTxt, dotX + 8, dotY + 0.5);

          ctx.textAlign = 'right';
          ctx.font = `700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
          ctx.fillStyle = p.isIn ? '#fb7185' : '#34d399';
          ctx.fillText(wp.valTxt, wp.pillX + wp.pillW - 10, dotY + 0.5);
          ctx.textBaseline = 'alphabetic';

          nextHitTargets.push({
            code: p.item.code,
            x: wp.anchorX,
            y: wp.anchorY,
            r: 18,
            boxX: wp.pillX,
            boxY: wp.pillY,
            boxW: wp.pillW,
            boxH: wp.pillH,
          });
          ctx.globalAlpha = 1;
        }

        // 9. Focus Tactical Reticle + Floating Hologram HUD Card right next to hovered/selected Star
        if (focusedStar) {
          const p = focusedStar;
          const reticleR = 14;
          const seg = 4.5;
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.6;
          for (const [sx, sy] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ]) {
            ctx.beginPath();
            ctx.moveTo(p.sx + sx * reticleR, p.sy + sy * (reticleR - seg));
            ctx.lineTo(p.sx + sx * reticleR, p.sy + sy * reticleR);
            ctx.lineTo(p.sx + sx * (reticleR - seg), p.sy + sy * reticleR);
            ctx.stroke();
          }

          // Floating Glass HUD Card
          const line1 = `${p.isIn ? '吸金' : '流出'} #${p.rank} · ${p.item.label}`;
          const line2 = `${p.item.signedNetYi >= 0 ? '+' : ''}${p.item.signedNetYi.toFixed(1)}亿 · ${p.item.changePct >= 0 ? '+' : ''}${p.item.changePct.toFixed(2)}%${p.item.leadStock ? ` · 领涨 ${p.item.leadStock}` : ''}`;
          ctx.font = `700 11.5px "PingFang SC", "Microsoft YaHei", sans-serif`;
          const w1 = ctx.measureText(line1).width;
          ctx.font = `600 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
          const w2 = ctx.measureText(line2).width;
          const tipW = Math.min(width - 20, Math.max(w1, w2) + 22);
          const tipH = 44;
          const tipX = Math.max(
            10,
            Math.min(
              width - tipW - 10,
              p.sx > cx ? p.sx - tipW - 16 : p.sx + 16
            )
          );
          const tipY = Math.max(10, Math.min(height - tipH - 18, p.sy - tipH * 0.5));

          drawPillRect(ctx, tipX, tipY, tipW, tipH, 8);
          ctx.fillStyle = 'rgba(10, 15, 28, 0.96)';
          ctx.fill();
          ctx.strokeStyle = p.isIn ? 'rgba(251, 113, 133, 0.7)' : 'rgba(52, 211, 153, 0.7)';
          ctx.lineWidth = 1.1;
          ctx.stroke();

          ctx.textAlign = 'left';
          ctx.font = `700 11.5px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(line1, tipX + 10, tipY + 17);

          ctx.font = `600 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
          ctx.fillStyle = p.isIn ? '#fda4af' : '#6ee7b7';
          ctx.fillText(line2, tipX + 10, tipY + 34);
        }

        // 10. Minimal Perimeter Annotations
        ctx.font = `600 11px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(52, 211, 153, 0.9)';
        ctx.fillText(`● 净流出星区 (${outCount} 板块)`, 12, 18);

        ctx.textAlign = 'right';
        ctx.fillStyle = 'rgba(251, 113, 133, 0.9)';
        ctx.fillText(`净流入星区 (${inCount} 板块) ●`, width - 12, 18);

        ctx.textAlign = 'center';
        ctx.font = `500 11px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
        ctx.fillText('内环Top5龙头 · 中外环覆盖全部行业板块 · 悬停星体锁定查看，点击展开个股', cx, height - 7);

        hitTargetsRef.current = nextHitTargets;
        ctx.restore();
      }

      if (!prefersReducedMotion && !document.hidden) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);
    const onVisibility = () => {
      if (!document.hidden && !prefersReducedMotion) {
        cancelAnimationFrame(rafId);
        lastTs = performance.now();
        rafId = requestAnimationFrame(draw);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const findNearestCode = (clientX: number, clientY: number): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    // 1. Wing Pill Capsules hit check first
    for (const t of hitTargetsRef.current) {
      if (
        typeof t.boxX === 'number' &&
        typeof t.boxY === 'number' &&
        typeof t.boxW === 'number' &&
        typeof t.boxH === 'number' &&
        x >= t.boxX &&
        x <= t.boxX + t.boxW &&
        y >= t.boxY &&
        y <= t.boxY + t.boxH
      ) {
        return t.code;
      }
    }

    // 2. Nearest Galaxy Star Dot check
    let best: { code: string; d: number } | null = null;
    for (const t of hitTargetsRef.current) {
      const d = Math.hypot(t.x - x, t.y - y);
      if (d <= t.r && (!best || d < best.d)) {
        best = { code: t.code, d };
      }
    }
    return best?.code ?? null;
  };

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#04070e]"
    >
      <canvas
        ref={canvasRef}
        onMouseMove={(e) => onHoverChange(findNearestCode(e.clientX, e.clientY))}
        onMouseLeave={() => onHoverChange(null)}
        onClick={(e) => {
          const hit = findNearestCode(e.clientX, e.clientY);
          if (hit) onSelectSector(hit);
        }}
        className="block h-full w-full cursor-pointer"
      />
    </div>
  );
}
