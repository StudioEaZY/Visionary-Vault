import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  mediaHeight: number;
  height: number;
}

const GAP = 14;

export function getWaterfallFooterHeight(
  showName: boolean,
  extensionDisplay: ExtensionDisplayMode,
): number {
  const belowExt = extensionDisplay === 'belowImage' ? 20 : 0;
  const footerBox = showName || extensionDisplay !== 'belowImage' ? (showName ? 48 : 26) : 0;
  // +2px for card top/bottom 1px borders
  return 2 + belowExt + footerBox;
}

export const WaterfallLayout: React.FC<WaterfallLayoutProps> = ({
  totalCount,
  cardsByIndex,
  viewportWidth,
  cols,
  scrollElement,
  selectedSet,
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
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!scrollElement) return;
    const syncImmediate = () => {
      setScrollState({
        top: scrollElement.scrollTop,
        height: scrollElement.clientHeight || 760,
      });
    };
    const onScroll = () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        const nextTop = scrollElement.scrollTop;
        const nextH = scrollElement.clientHeight || 760;
        setScrollState((prev) => {
          if (Math.abs(nextTop - prev.top) < 16 && Math.abs(nextH - prev.height) < 8) {
            return prev;
          }
          return { top: nextTop, height: nextH };
        });
      });
    };
    syncImmediate();
    scrollElement.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(syncImmediate);
    ro.observe(scrollElement);
    return () => {
      scrollElement.removeEventListener('scroll', onScroll);
      ro.disconnect();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scrollElement]);

  const footerOverhead = useMemo(
    () => getWaterfallFooterHeight(showName, extensionDisplay),
    [showName, extensionDisplay],
  );

  const layout = useMemo(() => {
    const colCount = Math.max(1, cols);
    const colWidth = Math.max(110, Math.floor((viewportWidth - (colCount - 1) * GAP) / colCount));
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
        mediaHeight,
        height: itemHeight,
      };
      colHeights[shortestCol] = top + itemHeight + GAP;
    }

    const totalHeight = Math.max(240, ...colHeights);
    return { placed, totalHeight };
  }, [totalCount, cardsByIndex, viewportWidth, cols, footerOverhead]);

  const visibleItems = useMemo(() => {
    const overscan = 460;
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
    ensureRangeLoaded(Math.max(0, first - cols * 2), Math.min(totalCount, last + cols * 5));
  }, [visibleItems, cols, totalCount, ensureRangeLoaded]);

  return (
    <div style={{ position: 'relative', width: '100%', height: layout.totalHeight }}>
      {visibleItems.map((item) => (
        <div
          key={`wf-${item.index}`}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: item.width,
            height: item.height,
            overflow: 'hidden',
            transform: `translate3d(${Math.round(item.left)}px, ${Math.round(item.top)}px, 0)`,
            willChange: 'transform',
            contain: 'layout style paint',
          }}
        >
          {item.card ? (
            <GalleryCard
              card={item.card}
              index={item.index}
              selected={selectedSet.has(item.card.id)}
              mode="waterfall"
              boxHeight={item.mediaHeight}
              showName={showName}
              extensionDisplay={extensionDisplay}
              onSelect={onSelect}
              onDoubleClick={onDoubleClick}
              onContextMenu={onContextMenu}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: Math.max(120, item.height),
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
