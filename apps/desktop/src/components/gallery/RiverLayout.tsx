import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EntryCardDto } from '../../transport';
import type { ExtensionDisplayMode } from '../../store/vaultStore';
import { GalleryCard } from '../GalleryCard';
import { getWaterfallFooterHeight } from './WaterfallLayout';

interface RiverLayoutProps {
  totalCount: number;
  cardsByIndex: Record<number, EntryCardDto>;
  viewportWidth: number;
  targetHeight: number;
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
  aspect: number;
  left: number;
  top: number;
  width: number;
  mediaHeight: number;
  height: number;
}

interface RiverRow {
  top: number;
  height: number;
  items: PlacedItem[];
}

const GAP = 12;
const UNKNOWN_ASPECT = 16 / 9;

function aspectFor(card: EntryCardDto | undefined): number {
  if (!card || card.w <= 0 || card.h <= 0) return UNKNOWN_ASPECT;
  return Math.max(0.12, Math.min(12, card.w / card.h));
}

/**
 * River is a row-justified flow rather than a vertical masonry. It keeps every
 * asset's true aspect ratio for both landscape and portrait media, solves each
 * row's height to fill the available width, and never crops the thumbnail.
 */
export const RiverLayout: React.FC<RiverLayoutProps> = ({
  totalCount,
  cardsByIndex,
  viewportWidth,
  targetHeight,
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
  const rafRef = useRef<number | null>(null);
  const previousLayoutRef = useRef<{ rows: RiverRow[]; placed: PlacedItem[] } | null>(null);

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
        const nextHeight = scrollElement.clientHeight || 760;
        setScrollState((prev) => {
          if (Math.abs(nextTop - prev.top) < 12 && Math.abs(nextHeight - prev.height) < 8) {
            return prev;
          }
          return { top: nextTop, height: nextHeight };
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
    const width = Math.max(240, viewportWidth);
    const rowTarget = Math.max(120, targetHeight);
    const rows: RiverRow[] = [];
    const placed: PlacedItem[] = new Array(totalCount);
    let top = 0;
    let rowStart = 0;
    let sumAspect = 0;

    const flushRow = (endIndex: number, full: boolean) => {
      const count = endIndex - rowStart;
      if (count <= 0) return;
      const available = Math.max(1, width - (count - 1) * GAP);
      // A full row divides the available width by the sum of its aspect ratios.
      // The final (partial) row stays at the target height, left-aligned.
      const mediaHeight = full
        ? Math.floor(available / sumAspect)
        : Math.floor(rowTarget);
      let left = 0;
      const items: PlacedItem[] = [];
      for (let i = rowStart; i < endIndex; i += 1) {
        const card = cardsByIndex[i];
        const aspect = aspectFor(card);
        const itemWidth = mediaHeight * aspect;
        const item: PlacedItem = {
          index: i,
          card,
          aspect,
          left,
          top,
          width: itemWidth,
          mediaHeight,
          height: mediaHeight + footerOverhead,
        };
        placed[i] = item;
        items.push(item);
        left += itemWidth + GAP;
      }
      rows.push({ top, height: mediaHeight + footerOverhead + GAP, items });
      top += mediaHeight + footerOverhead + GAP;
      rowStart = endIndex;
      sumAspect = 0;
    };

    for (let i = 0; i < totalCount; i += 1) {
      const aspect = aspectFor(cardsByIndex[i]);
      sumAspect += aspect;
      const count = i - rowStart + 1;
      const widthAtTarget = sumAspect * rowTarget + (count - 1) * GAP;
      if (widthAtTarget >= width) {
        flushRow(i + 1, true);
      }
    }
    flushRow(totalCount, false);

    return {
      rows,
      placed,
      totalHeight: Math.max(240, top - GAP),
    };
  }, [totalCount, cardsByIndex, viewportWidth, targetHeight, footerOverhead]);

  // Lazy pages replace UNKNOWN_ASPECT with real dimensions, which can reflow rows
  // above the fold. Keep the first visible row anchored so the viewport does not
  // jump while the user is reading the gallery.
  useLayoutEffect(() => {
    const element = scrollElement;
    const previous = previousLayoutRef.current;
    if (element && previous && previous.rows.length > 0) {
      const scrollTop = element.scrollTop;
      const anchorRow =
        previous.rows.find((row) => row.top + row.height > scrollTop + 1) ??
        previous.rows[previous.rows.length - 1];
      const anchor = anchorRow.items[0];
      if (anchor) {
        const offset = anchor.top - scrollTop;
        const next = layout.placed[anchor.index];
        if (next) {
          const desiredTop = Math.max(0, next.top - offset);
          if (Math.abs(desiredTop - scrollTop) > 0.5) {
            const previousBehavior = element.style.scrollBehavior;
            element.style.scrollBehavior = 'auto';
            element.scrollTop = desiredTop;
            element.style.scrollBehavior = previousBehavior;
            setScrollState({
              top: element.scrollTop,
              height: element.clientHeight || 760,
            });
          }
        }
      }
    }
    previousLayoutRef.current = { rows: layout.rows, placed: layout.placed };
  }, [layout, scrollElement]);

  const visibleItems = useMemo(() => {
    const overscan = 560;
    const minY = Math.max(0, scrollState.top - overscan);
    const maxY = scrollState.top + scrollState.height + overscan;
    const out: PlacedItem[] = [];
    for (let r = 0; r < layout.rows.length; r += 1) {
      const row = layout.rows[r];
      if (row.top + row.height < minY) continue;
      if (row.top > maxY) break;
      out.push(...row.items);
    }
    return out;
  }, [layout.rows, scrollState]);

  useEffect(() => {
    if (visibleItems.length === 0) return;
    const first = visibleItems[0].index;
    const last = visibleItems[visibleItems.length - 1].index;
    ensureRangeLoaded(Math.max(0, first - 40), Math.min(totalCount, last + 80));
  }, [visibleItems, totalCount, ensureRangeLoaded]);

  return (
    <div style={{ position: 'relative', width: '100%', height: layout.totalHeight }}>
      {visibleItems.map((item) => (
        <div
          key={item.card ? item.card.id : `river-${item.index}`}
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
              mode="river"
              boxHeight={item.mediaHeight}
              showName={showName}
              extensionDisplay={extensionDisplay}
              selectedIds={selectedIds}
              onSelect={onSelect}
              onDoubleClick={onDoubleClick}
              onContextMenu={onContextMenu}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: Math.max(80, item.mediaHeight),
                borderRadius: 6,
                backgroundColor: 'rgba(255,255,255,0.03)',
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
};
