export interface PopoverAnchor {
  x: number;
  y: number;
  top?: number;
  bottom?: number;
}

/**
 * Extracts a row-level hover anchor from a cell element so floating popovers
 * position cleanly above or below the active table row without covering it.
 */
export function getRowHoverAnchor(el: HTMLElement): PopoverAnchor {
  const rowEl = el.closest('tr') ?? el;
  const r = rowEl.getBoundingClientRect();
  return {
    x: r.left,
    y: (r.top + r.bottom) / 2,
    top: r.top,
    bottom: r.bottom,
  };
}

/**
 * Computes viewport-safe fixed coordinates that avoid covering the hovered row
 * (prefers directly below or above the row, and clamps strictly inside the viewport).
 */
export function computeFloatingPopoverPos(
  anchor: PopoverAnchor | null,
  cardWidth: number,
  estHeight: number
): { left: number; top: number; width: number } {
  if (typeof window === 'undefined') {
    return { left: 24, top: 80, width: cardWidth };
  }

  const margin = 12;
  const gap = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const effectiveW = Math.min(cardWidth, Math.max(300, vw - margin * 2));
  const effectiveH = Math.min(estHeight, Math.max(200, vh - margin * 2));

  if (!anchor) {
    return {
      left: Math.max(margin, vw - effectiveW - 20),
      top: Math.max(margin, vh - effectiveH - 20),
      width: effectiveW,
    };
  }

  // Horizontal: align near left of anchor/trigger, clamped to viewport
  let left = anchor.x;
  if (left + effectiveW > vw - margin) {
    left = vw - effectiveW - margin;
  }
  left = Math.max(margin, left);

  // Vertical: place clearly BELOW or ABOVE the hovered row so the row itself stays 100% readable
  const rowTop = anchor.top ?? anchor.y - 24;
  const rowBottom = anchor.bottom ?? anchor.y + 24;
  const spaceBelow = vh - rowBottom - margin - gap;
  const spaceAbove = rowTop - margin - gap;

  let top: number;
  if (spaceBelow >= effectiveH || spaceBelow >= spaceAbove) {
    top = Math.min(vh - effectiveH - margin, rowBottom + gap);
  } else {
    top = Math.max(margin, rowTop - effectiveH - gap);
  }
  top = Math.max(margin, Math.min(vh - effectiveH - margin, top));

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: effectiveW,
  };
}

/**
 * Converts clientX into exact SVG viewBox X coordinate, accounting for xMidYMid meet letterboxing.
 */
export function getSvgViewBoxX(
  svgEl: SVGSVGElement,
  clientX: number,
  viewBoxWidth: number
): number {
  const rect = svgEl.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  const vb = svgEl.viewBox?.baseVal;
  const vbW = vb && vb.width > 0 ? vb.width : viewBoxWidth;
  const vbH = vb && vb.height > 0 ? vb.height : 0;
  if (vbH > 0 && rect.height > 0) {
    const scale = Math.min(rect.width / vbW, rect.height / vbH);
    const renderedW = vbW * scale;
    const offsetX = (rect.width - renderedW) / 2;
    return ((clientX - rect.left - offsetX) / Math.max(1, renderedW)) * vbW;
  }
  return ((clientX - rect.left) / rect.width) * vbW;
}

/**
 * Maps a mouse or touch clientX coordinate over an SVG chart to a clamped item index.
 */
export function getSvgIndexFromClientX(
  svgEl: SVGSVGElement,
  clientX: number,
  viewBoxWidth: number,
  padLeft: number,
  plotWidth: number,
  count: number,
  mode: 'round' | 'floor' = 'round'
): number {
  if (count <= 1 || plotWidth <= 0) return 0;
  const svgX = getSvgViewBoxX(svgEl, clientX, viewBoxWidth);
  const norm = Math.max(0, Math.min(1, (svgX - padLeft) / plotWidth));
  if (mode === 'floor') {
    return Math.min(count - 1, Math.floor(norm * count));
  }
  return Math.round(norm * (count - 1));
}

/**
 * Maps a clientX coordinate onto [0, 1] session progress and returns the nearest point index.
 */
export function getSvgNearestIndexByProgress(
  svgEl: SVGSVGElement,
  clientX: number,
  viewBoxWidth: number,
  padLeft: number,
  plotWidth: number,
  progresses: number[]
): number {
  if (progresses.length <= 1 || plotWidth <= 0) return 0;
  const svgX = getSvgViewBoxX(svgEl, clientX, viewBoxWidth);
  const target = Math.max(0, Math.min(1, (svgX - padLeft) / plotWidth));
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < progresses.length; i++) {
    const d = Math.abs(progresses[i] - target);
    if (d < bestDiff) {
      bestDiff = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}
