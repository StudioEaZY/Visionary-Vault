import React, { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { PraxisBadge, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { EntryCardDto } from '../../transport';

export interface GroupHeaderDto {
  key: string;
  label: string;
  count: number;
  start_index: number;
}

type FlatGroupRow =
  | { kind: 'header'; key: string; label: string; count: number; startIndex: number }
  | { kind: 'cards'; groupKey: string; startIndex: number; count: number };

const styles = stylex.create({
  headerBtn: {
    width: '100%',
    height: '34px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    paddingInline: '6px',
    borderWidth: 0,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    backgroundColor: 'rgba(18, 20, 26, 0.72)',
    color: praxisVars.textPrimary,
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: praxisVars.fontUi,
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.04)',
    },
  },
  cardRow: {
    display: 'grid',
    gap: '10px',
    paddingInline: '2px',
    alignItems: 'stretch',
  },
  placeholder: {
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
  },
});

export interface GroupedVirtualLayoutProps {
  scrollElement: HTMLDivElement | null;
  headers: GroupHeaderDto[];
  cardsByIndex: Record<number, EntryCardDto>;
  cols: number;
  rowHeight: number;
  isList: boolean;
  ensureRangeLoaded: (start: number, end: number) => void;
  renderCard: (card: EntryCardDto, globalIndex: number) => React.ReactNode;
}

/**
 * Fully virtualized grouped layout for 10k+ libraries.
 * Flattens collapsible group headers and card rows into a single @tanstack/react-virtual
 * scroll container so even a 5,000-item "Uncategorized" or "PNG" bucket mounts only ~25 cards.
 */
export const GroupedVirtualLayout: React.FC<GroupedVirtualLayoutProps> = ({
  scrollElement,
  headers,
  cardsByIndex,
  cols,
  rowHeight,
  isList,
  ensureRangeLoaded,
  renderCard,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const effectiveCols = isList ? 1 : Math.max(1, cols);

  const flatRows = useMemo<FlatGroupRow[]>(() => {
    const out: FlatGroupRow[] = [];
    for (const h of headers) {
      out.push({
        kind: 'header',
        key: h.key,
        label: h.label,
        count: h.count,
        startIndex: h.start_index,
      });
      if (collapsed[h.key]) continue;
      for (let off = 0; off < h.count; off += effectiveCols) {
        out.push({
          kind: 'cards',
          groupKey: h.key,
          startIndex: h.start_index + off,
          count: Math.min(effectiveCols, h.count - off),
        });
      }
    }
    return out;
  }, [headers, collapsed, effectiveCols]);

  const virtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => scrollElement,
    estimateSize: (idx) => (flatRows[idx]?.kind === 'header' ? 38 : rowHeight),
    overscan: 4,
  });

  const vItems = virtualizer.getVirtualItems();

  useEffect(() => {
    if (vItems.length === 0) return;
    let minIdx = Number.POSITIVE_INFINITY;
    let maxIdx = -1;
    for (const item of vItems) {
      const row = flatRows[item.index];
      if (!row || row.kind !== 'cards') continue;
      if (row.startIndex < minIdx) minIdx = row.startIndex;
      const end = row.startIndex + row.count - 1;
      if (end > maxIdx) maxIdx = end;
    }
    if (maxIdx >= minIdx && Number.isFinite(minIdx)) {
      ensureRangeLoaded(minIdx, maxIdx);
    }
  }, [vItems, flatRows, ensureRangeLoaded]);

  return (
    <div
      style={{
        height: `${virtualizer.getTotalSize()}px`,
        width: '100%',
        position: 'relative',
      }}
    >
      {vItems.map((item) => {
        const row = flatRows[item.index];
        if (!row) return null;
        if (row.kind === 'header') {
          const isCollapsed = Boolean(collapsed[row.key]);
          return (
            <div
              key={`h-${row.key}`}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${item.size}px`,
                transform: `translateY(${item.start}px)`,
                paddingTop: '4px',
              }}
            >
              <button
                type="button"
                onClick={() =>
                  setCollapsed((prev) => ({
                    ...prev,
                    [row.key]: !prev[row.key],
                  }))
                }
                {...stylex.props(styles.headerBtn)}
              >
                {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                <PraxisText size="xs" weight="semibold">
                  {row.label}
                </PraxisText>
                <PraxisBadge label={`${row.count}`} variant="neutral" />
              </button>
            </div>
          );
        }
        return (
          <div
            key={`r-${row.groupKey}-${row.startIndex}`}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: `${item.size}px`,
              transform: `translateY(${item.start}px)`,
              paddingTop: '6px',
            }}
          >
            <div
              {...stylex.props(styles.cardRow)}
              style={{
                height: '100%',
                gridTemplateColumns: isList
                  ? 'minmax(0, 1fr)'
                  : `repeat(${effectiveCols}, minmax(0, 1fr))`,
              }}
            >
              {Array.from({ length: row.count }, (_, cOff) => {
                const gIdx = row.startIndex + cOff;
                const card = cardsByIndex[gIdx];
                if (!card) {
                  return <div key={`ph-${gIdx}`} {...stylex.props(styles.placeholder)} />;
                }
                return (
                  <React.Fragment key={card.id}>{renderCard(card, gIdx)}</React.Fragment>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
