import React, { useEffect, useMemo, useState } from 'react';
import type { EntryCardDto } from '../../transport';
import type { ExtensionDisplayMode } from '../../store/vaultStore';
import { GalleryCard } from '../GalleryCard';

export interface WaterfallLayoutProps {
  totalCount: number;
  cardsByIndex: Record<number, EntryCardDto>;
  viewportWidth: number;
  cols: number;
  scrollElement: HTMLDivElement | null;
  selectedSet: Set<number>;
  selectedIds: number[];
  showName: boolean;
  extensionDisplay: ExtensionDisplayMode;
  ensureRangeLoaded: (start: number, end: number) => void;
  onSelect: (entryId: number, index: number, e: React.MouseEvent) => void;
  onDoubleClick: (entryId: number) => void;
  onContextMenu: (entryId: number, e: React.MouseEvent) => void;
}

interface PlacedItem {
  index: number;
  card: EntryCardDto | undefined;
  left: number;
  top: number;
  width: number;
  height: number;
}

const GAP = 12;

export const WaterfallLayout: React.FC<WaterfallLayoutProps> = ({
  totalCount,
  cardsByIndex,
  viewportWidth,
  cols,
  scrollElement,
  selectedSet,
  selectedIds,
  showName,
  extensionDisplay,
  ensureRangeLoaded,
  onSelect,
  onDoubleClick,
  onContextMenu,
}) => {
  const [scrollState, setScrollState] = useState<{ top: number; height: number }>({
    top: 0,
    height: 760,
  });

  useEffect(() => {
    if (!scrollElement) return;
    const sync = () => {
      setScrollState({
        top: scrollElement.scrollTop,
        height: scrollElement.clientHeight || 760,
      });
    };
    sync();
    scrollElement.addEventListener('scroll', sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(scrollElement);
    return () => {
      scrollElement.removeEventListener('scroll', sync);
      ro.disconnect();
    };
  }, [scrollElement]);

  const footerOverhead = useMemo(() => {
    const lineHeight = showName ? 26 : 0;
    const belowExt = extensionDisplay === 'belowImage' ? 18 : 0;
    return 14 + lineHeight + belowExt;
  }, [showName, extensionDisplay]);

  const layout = useMemo(() => {
    const colCount = Math.max(1, cols);
    const colWidth = Math.max(110, (viewportWidth - (colCount - 1) * GAP) / colCount);
    const colHeights = new Array<number>(colCount).fill(0);
    const placed: PlacedItem[] = new Array(totalCount);

    for (let i = 0; i < totalCount; i += 1) {
      let shortestCol = 0;
      for (let c = 1; c < colCount; c += 1) {
        if (colHeights[c] < colHeights[shortestCol]) {
          shortestCol = c;
        }
      }
      const card = cardsByIndex[i];
      let mediaHeight = Math.round(colWidth * 0.9);
      if (card && card.w > 0 && card.h > 0) {
        const clampedRatio = Math.max(0.45, Math.min(2.35, card.h / card.w));
        mediaHeight = Math.round(colWidth * clampedRatio);
      }
      const itemHeight = mediaHeight + footerOverhead;
      const top = colHeights[shortestCol];
      const left = shortestCol * (colWidth + GAP);

      placed[i] = {
        index: i,
        card,
        left,
        top,
        width: colWidth,
        height: itemHeight,
      };
      colHeights[shortestCol] = top + itemHeight + GAP;
    }

    const totalHeight = Math.max(240, ...colHeights);
    return { placed, totalHeight };
  }, [totalCount, cardsByIndex, viewportWidth, cols, footerOverhead]);

  const visibleItems = useMemo(() => {
    const overscan = 380;
    const minY = Math.max(0, scrollState.top - overscan);
    const maxY = scrollState.top + scrollState.height + overscan;
    const out: PlacedItem[] = [];
    for (let i = 0; i < layout.placed.length; i += 1) {
      const item = layout.placed[i];
      if (item.top + item.height >= minY && item.top <= maxY) {
        out.push(item);
      }
    }
    return out;
  }, [layout.placed, scrollState]);

  useEffect(() => {
    if (visibleItems.length === 0) return;
    const first = visibleItems[0].index;
    const last = visibleItems[visibleItems.length - 1].index;
    ensureRangeLoaded(Math.max(0, first - cols * 2), Math.min(totalCount, last + cols * 4));
  }, [visibleItems, cols, totalCount, ensureRangeLoaded]);

  return (
    <div style={{ position: 'relative', width: '100%', height: layout.totalHeight }}>
      {visibleItems.map((item) => (
        <div
          key={item.card ? item.card.id : `wf-${item.index}`}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: item.width,
            transform: `translate3d(${Math.round(item.left)}px, ${Math.round(item.top)}px, 0)`,
          }}
        >
          {item.card ? (
            <GalleryCard
              card={item.card}
              index={item.index}
              selected={selectedSet.has(item.card.id)}
              mode="waterfall"
              selectedIds={selectedIds}
              onSelect={onSelect}
              onDoubleClick={onDoubleClick}
              onContextMenu={onContextMenu}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: Math.max(120, item.height - 10),
                borderRadius: 8,
                backgroundColor: 'rgba(255,255,255,0.03)',
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
};
