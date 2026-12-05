'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';

interface TermTipProps {
  /** Short term heading shown inside the floating card */
  term: string;
  /** Plain-language 1–2 sentence explanation */
  desc: string;
  /** Optional concise takeaway line highlighted in cyan/amber */
  tip?: string;
  /** Optional visual size override */
  size?: 'xs' | 'sm';
}

/**
 * Zero-clutter interactive terminology popover.
 * Supports hover (0-delay desktop) and click/tap (mobile), portal-rendered to
 * document.body so parent `overflow-hidden` HUD cards never clip the popup.
 */
export default function TermTip({
  term,
  desc,
  tip,
  size = 'xs',
}: TermTipProps) {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<{
    left: number;
    top: number;
    placeAbove: boolean;
  }>({ left: 0, top: 0, placeAbove: false });

  const open = hovered || pinned;

  useEffect(() => {
    if (!open || !triggerRef.current) return;

    const updatePos = () => {
      const el = triggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cardW = 280;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const placeAbove = vh - rect.bottom < 140 && rect.top > 150;
      const centerX = rect.left + rect.width / 2;
      const clampedLeft = Math.max(
        12 + cardW / 2,
        Math.min(vw - 12 - cardW / 2, centerX)
      );
      setCoords({
        left: clampedLeft,
        top: placeAbove ? rect.top - 8 : rect.bottom + 8,
        placeAbove,
      });
    };

    updatePos();
    window.addEventListener('scroll', updatePos, true);
    window.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('scroll', updatePos, true);
      window.removeEventListener('resize', updatePos);
    };
  }, [open]);

  useEffect(() => {
    if (!pinned) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setPinned(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHovered(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [pinned]);

  const iconCls = size === 'sm' ? 'h-3.5 w-3.5' : 'h-3 w-3';

  return (
    <>
      <span
        ref={triggerRef}
        role="button"
        tabIndex={0}
        aria-label={`解释：${term}`}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setHovered(true)}
        onBlur={() => setHovered(false)}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            setPinned((v) => !v);
          }
        }}
        className={`inline-flex shrink-0 cursor-help items-center justify-center rounded-full p-0.5 align-middle transition select-none ${
          open
            ? 'text-cyan-300 drop-shadow-[0_0_6px_rgba(34,211,238,0.75)]'
            : 'text-slate-400 hover:text-cyan-300'
        }`}
      >
        <HelpCircle className={iconCls} aria-hidden="true" />
      </span>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              transform: coords.placeAbove
                ? 'translate(-50%, -100%)'
                : 'translate(-50%, 0)',
            }}
            className="pointer-events-none fixed z-[9999] w-[280px] rounded-xl border border-cyan-400/35 bg-[#07101f]/95 p-3 text-left shadow-[0_14px_34px_-8px_rgba(0,0,0,0.85),0_0_24px_-8px_rgba(34,211,238,0.35)] backdrop-blur-xl"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-cyan-200">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.9)]" />
              <span>{term}</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-200">
              {desc}
            </p>
            {tip && (
              <div className="mt-1.5 rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-1 text-xs font-medium leading-snug text-amber-200">
                怎么看：{tip}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
