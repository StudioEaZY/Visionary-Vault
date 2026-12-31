import type { CanvasItem } from './canvasTypes';

export interface SnapGuide {
  axis: 'x' | 'y';
  pos: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** PureRef-style shelf/masonry optimal packer keeping item aspect ratios intact. */
export function computeOptimalPack(items: CanvasItem[], gap = 16): CanvasItem[] {
  const visible = items.filter((it) => !it.hidden);
  if (visible.length === 0) return items;

  const totalArea = visible.reduce((sum, it) => sum + Math.max(1, it.w * it.h), 0);
  const targetRowWidth = Math.max(720, Math.sqrt(totalArea * 1.45));

  const sorted = [...visible].sort((a, b) => b.h - a.h);
  const nextPos = new Map<string, { x: number; y: number }>();

  let cx = 0;
  let cy = 0;
  let rowH = 0;
  for (const it of sorted) {
    if (cx > 0 && cx + it.w > targetRowWidth) {
      cx = 0;
      cy += rowH + gap;
      rowH = 0;
    }
    nextPos.set(it.id, { x: cx, y: cy });
    cx += it.w + gap;
    rowH = Math.max(rowH, it.h);
  }

  return items.map((it) => {
    const pos = nextPos.get(it.id);
    if (!pos || it.locked) return it;
    return { ...it, x: pos.x, y: pos.y };
  });
}

export function computeSnapGuides(
  dragRect: Rect,
  others: Rect[],
  threshold = 8,
): { dx: number; dy: number; guides: SnapGuide[] } {
  let dx = 0;
  let dy = 0;
  let bestX = threshold + 1;
  let bestY = threshold + 1;
  const guides: SnapGuide[] = [];

  const dragXs = [dragRect.x, dragRect.x + dragRect.w / 2, dragRect.x + dragRect.w];
  const dragYs = [dragRect.y, dragRect.y + dragRect.h / 2, dragRect.y + dragRect.h];

  for (const o of others) {
    const oXs = [o.x, o.x + o.w / 2, o.x + o.w];
    const oYs = [o.y, o.y + o.h / 2, o.y + o.h];

    for (const ax of dragXs) {
      for (const bx of oXs) {
        const diff = bx - ax;
        if (Math.abs(diff) < bestX) {
          bestX = Math.abs(diff);
          dx = diff;
        }
      }
    }
    for (const ay of dragYs) {
      for (const by of oYs) {
        const diff = by - ay;
        if (Math.abs(diff) < bestY) {
          bestY = Math.abs(diff);
          dy = diff;
        }
      }
    }
  }

  if (bestX <= threshold) {
    guides.push({ axis: 'x', pos: dragRect.x + dx });
  } else {
    dx = 0;
  }
  if (bestY <= threshold) {
    guides.push({ axis: 'y', pos: dragRect.y + dy });
  } else {
    dy = 0;
  }

  return { dx, dy, guides };
}
