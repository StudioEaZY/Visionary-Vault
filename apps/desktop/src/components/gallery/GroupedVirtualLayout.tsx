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
  | {
      kind: 'cards';
      groupKey: string;
      startIndex: number;
      count: number;
      height: number;
      aspectRow: boolean;
    };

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
    alignItems: 'start',
  },
  aspectFlexRow: {
    display: 'flex',
    gap: '10px',
    paddingInline: '2px',
    alignItems: 'stretch',
    width: '100%',
  },
  placeholder: {
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    minHeight: '110px',
  },
});

export interface GroupedVirtualLayoutProps {
  scrollElement: HTMLDivElement | null;
  headers: GroupHeaderDto[];
  cardsByIndex: Record<number, EntryCardDto>;
  cols: number;
  rowHeight: number;
  isList: boolean;
  displayMode?: 'grid' | 'landscape' | 'waterfall' | 'river' | 'justified' | 'list';
  viewportWidth?: number;
  thumbSize?: number;
  ensureRangeLoaded: (start: number, end: number) => void;
  renderCard: (card: EntryCardDto, globalIndex: number) => React.ReactNode;
}

/**
 * Fully virtualized grouped layout for 10k+ libraries.
 * Preserves real card aspect ratios inside every group for River, Justified,
 * Waterfall, Landscape, Grid, and List modes with zero empty padding containers.
 */
export const GroupedVirtualLayout: React.FC<GroupedVirtualLayoutProps> = ({
  scrollElement,
  headers,
  cardsByIndex,
  cols,
  rowHeight,
  isList,
  displayMode = isList ? 'list' : 'grid',
  viewportWidth = 800,
  thumbSize = 164,
  ensureRangeLoaded,
  renderCard,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const effectiveCols = isList ? 1 : Math.max(1, cols);
  const useAspectFlow =
    !isList &&
    (displayMode === 'river' || displayMode === 'justified' || displayMode === 'waterfall');

  const flatRows = useMemo<FlatGroupRow[]>(() => {
    const out: FlatGroupRow[] = [];
    const targetH =
      displayMode === 'river'
        ? Math.round(thumbSize * 1.15)
        : Math.round(thumbSize * 0.92);
    const innerW = Math.max(240, viewportWidth - 8);
    const gap = 10;

    for (const h of headers) {
      out.push({
        kind: 'header',
        key: h.key,
        label: h.label,
        count: h.count,
        startIndex: h.start_index,
      });
      if (collapsed[h.key]) continue;

      if (useAspectFlow) {
        let cursor = 0;
        while (cursor < h.count) {
          let sumAspect = 0;
          let countInRow = 0;
          while (cursor + countInRow < h.count) {
            const card = cardsByIndex[h.start_index + cursor + countInRow];
            const aspect =
              card && card.w > 0 && card.h > 0
                ? Math.max(0.5, Math.min(2.4, card.w / card.h))
                : 1.0;
            const nextCount = countInRow + 1;
            const nextSum = sumAspect + aspect;
            const projectedW = nextSum * targetH + (nextCount - 1) * gap;
            if (countInRow > 0 && projectedW > innerW) {
              break;
            }
            sumAspect = nextSum;
            countInRow = nextCount;
            if (countInRow >= 8) break;
          }
          const exactRowW = innerW - (countInRow - 1) * gap;
          const isPartialLast = cursor + countInRow >= h.count && sumAspect * targetH < innerW * 0.78;
          const computedMediaH = isPartialLast
            ? targetH
            : Math.max(96, Math.min(targetH * 1.55, exactRowW / Math.max(0.6, sumAspect)));
          out.push({
            kind: 'cards',
            groupKey: h.key,
            startIndex: h.start_index + cursor,
            count: countInRow,
            height: Math.round(computedMediaH) + 56,
            aspectRow: true,
          });
          cursor += countInRow;
        }
      } else {
        for (let off = 0; off < h.count; off += effectiveCols) {
          out.push({
            kind: 'cards',
            groupKey: h.key,
            startIndex: h.start_index + off,
            count: Math.min(effectiveCols, h.count - off),
            height: rowHeight,
            aspectRow: false,
          });
        }
      }
    }
    return out;
  }, [headers, collapsed, effectiveCols, useAspectFlow, displayMode, thumbSize, viewportWidth, cardsByIndex, rowHeight]);

  const virtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => scrollElement,
    estimateSize: (idx) => {
      const row = flatRows[idx];
      if (!row) return rowHeight;
      return row.kind === 'header' ? 38 : row.height;
    },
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

        if (row.aspectRow) {
          const mediaH = Math.max(88, row.height - 56);
          return (
            <div
              key={`ar-${row.groupKey}-${row.startIndex}`}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${item.start}px)`,
                paddingTop: '6px',
              }}
            >
              <div {...stylex.props(styles.aspectFlexRow)}>
                {Array.from({ length: row.count }, (_, cOff) => {
                  const gIdx = row.startIndex + cOff;
                  const card = cardsByIndex[gIdx];
                  const aspect =
                    card && card.w > 0 && card.h > 0
                      ? Math.max(0.5, Math.min(2.4, card.w / card.h))
                      : 1.0;
                  const widthPx = Math.round(mediaH * aspect);
                  if (!card) {
                    return (
                      <div
                        key={`ph-${gIdx}`}
                        {...stylex.props(styles.placeholder)}
                        style={{ width: widthPx, height: mediaH, flexShrink: 0 }}
                      />
                    );
                  }
                  return (
                    <div
                      key={card.id}
                      style={{
                        width: `${widthPx}px`,
                        maxWidth: '100%',
                        flexShrink: 1,
                        flexGrow: 0,
                      }}
                    >
                      {renderCard(card, gIdx)}
                    </div>
                  );
                })}
              </div>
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
              transform: `translateY(${item.start}px)`,
              paddingTop: '6px',
            }}
          >
            <div
              {...stylex.props(styles.cardRow)}
              style={{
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
                return <React.Fragment key={card.id}>{renderCard(card, gIdx)}</React.Fragment>;
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
