import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ChevronLeft,
  ChevronRight,
  MessageSquarePlus,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
  PraxisToggleButton,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import { OfflineAssetViewer } from './renderers/OfflineAssetViewer';

const styles = stylex.create({
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 950,
    backgroundColor: 'rgba(6, 8, 12, 0.88)',
    backdropFilter: 'blur(12px)',
    display: 'flex',
    flexDirection: 'column',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  topBar: {
    padding: '8px 14px',
    flexShrink: 0,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
  },
  mainRow: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    position: 'relative',
    overflow: 'hidden',
  },
  viewport: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  zoomStage: {
    position: 'relative',
    width: '86%',
    height: '86%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transformOrigin: 'center center',
  },
  commentBox: {
    position: 'absolute',
    borderWidth: '2px',
    borderStyle: 'solid',
    borderColor: '#f59e0b',
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderRadius: '4px',
    pointerEvents: 'none',
  },
  commentPin: {
    position: 'absolute',
    top: '-10px',
    left: '-2px',
    paddingInline: '5px',
    paddingBlock: '1px',
    borderRadius: '4px',
    backgroundColor: '#f59e0b',
    color: '#111318',
    fontSize: '10px',
    fontWeight: 700,
    fontFamily: praxisVars.fontMono,
  },
  draftBox: {
    position: 'absolute',
    borderWidth: '2px',
    borderStyle: 'dashed',
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
    pointerEvents: 'none',
  },
  commentsSide: {
    width: '290px',
    flexShrink: 0,
    padding: '10px',
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: praxisVars.borderSubtle,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  navBtnLeft: {
    position: 'absolute',
    left: '14px',
    top: '50%',
    transform: 'translateY(-50%)',
    zIndex: 20,
  },
  navBtnRight: {
    position: 'absolute',
    right: '14px',
    top: '50%',
    transform: 'translateY(-50%)',
    zIndex: 20,
  },
});

export const LightboxModal: React.FC = () => {
  const lightboxEntryId = useVaultStore((s) => s.lightboxEntryId);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
  const closeLightbox = useVaultStore((s) => s.closeLightbox);
  const selectEntry = useVaultStore((s) => s.selectEntry);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const addComment = useVaultStore((s) => s.addComment);
  const deleteComment = useVaultStore((s) => s.deleteComment);
  const addToast = useVaultStore((s) => s.addToast);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [annotateMode, setAnnotateMode] = useState(false);
  const [showComments, setShowComments] = useState(true);
  const [draftRect, setDraftRect] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );
  const [pendingCommentRect, setPendingCommentRect] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const [commentText, setCommentText] = useState('');

  const stageRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
    normX: number;
    normY: number;
  } | null>(null);

  const orderedCards = useMemo(
    () =>
      Object.entries(cardsByIndex)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([idx, card]) => ({ index: Number(idx), card })),
    [cardsByIndex],
  );

  const stepAdjacent = useCallback(
    (delta: number) => {
      if (lightboxEntryId === null || orderedCards.length < 2) return;
      const curPos = orderedCards.findIndex((item) => item.card.id === lightboxEntryId);
      if (curPos === -1) return;
      const next = orderedCards[(curPos + delta + orderedCards.length) % orderedCards.length];
      setZoom(1);
      setPan({ x: 0, y: 0 });
      void selectEntry(next.card.id, next.index);
      openLightbox(next.card.id);
    },
    [lightboxEntryId, orderedCards, selectEntry, openLightbox],
  );

  useEffect(() => {
    if (lightboxEntryId === null) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setPendingCommentRect(null);
    setDraftRect(null);
  }, [lightboxEntryId]);

  useEffect(() => {
    if (lightboxEntryId === null) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (e.key === 'Escape') {
        closeLightbox();
        return;
      }
      if (isInput) return;
      if (e.code === 'Space') {
        const tag = target?.tagName;
        if (tag === 'VIDEO' || tag === 'AUDIO') return;
        e.preventDefault();
        closeLightbox();
        return;
      }
      if (e.key === 'ArrowRight') stepAdjacent(1);
      if (e.key === 'ArrowLeft') stepAdjacent(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxEntryId, closeLightbox, stepAdjacent]);

  if (lightboxEntryId === null) return null;
  const detail = selectedDetail && selectedDetail.id === lightboxEntryId ? selectedDetail : null;

  const toNormalizedStage = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const norm = toNormalizedStage(e.clientX, e.clientY);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
      normX: norm.x,
      normY: norm.y,
    };
    if (annotateMode) {
      setDraftRect({ x: norm.x, y: norm.y, w: 0, h: 0 });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    if (annotateMode) {
      const cur = toNormalizedStage(e.clientX, e.clientY);
      const sx = dragStartRef.current.normX;
      const sy = dragStartRef.current.normY;
      setDraftRect({
        x: Math.min(sx, cur.x),
        y: Math.min(sy, cur.y),
        w: Math.abs(cur.x - sx),
        h: Math.abs(cur.y - sy),
      });
    } else if (zoom > 1) {
      setPan({
        x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
        y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
      });
    }
  };

  const handlePointerUp = () => {
    if (annotateMode && draftRect && draftRect.w > 0.02 && draftRect.h > 0.02) {
      setPendingCommentRect(draftRect);
      setShowComments(true);
    }
    dragStartRef.current = null;
    setDraftRect(null);
  };

  const submitPendingComment = async () => {
    if (!detail || !pendingCommentRect || !commentText.trim()) return;
    await addComment(detail.id, commentText.trim(), pendingCommentRect);
    setCommentText('');
    setPendingCommentRect(null);
    setAnnotateMode(false);
  };

  return (
    <div {...stylex.props(styles.backdrop)} role="dialog" aria-modal="true" aria-label="Lightbox">
      <div {...stylex.props(styles.topBar)}>
        <div {...stylex.props(sharedStyles.rowBetween)}>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisText size="md" weight="semibold">
              {detail ? detail.title : `Entry #${lightboxEntryId}`}
            </PraxisText>
            {detail && <PraxisBadge label={detail.ext.toUpperCase()} variant="info" />}
            {detail && detail.width > 0 && (
              <PraxisBadge label={`${detail.width}×${detail.height}`} />
            )}
          </div>

          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisIconButton
              size="sm"
              icon={<ZoomOut size={14} />}
              ariaLabel="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
            />
            <PraxisText type="code" size="xs" tabularNums>
              {Math.round(zoom * 100)}%
            </PraxisText>
            <PraxisIconButton
              size="sm"
              icon={<ZoomIn size={14} />}
              ariaLabel="Zoom in"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
            />
            <PraxisIconButton
              size="sm"
              icon={<RotateCcw size={13} />}
              ariaLabel="Reset zoom"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            />
            <PraxisToggleButton
              label="Annotate Region"
              icon={<MessageSquarePlus size={13} />}
              pressed={annotateMode}
              onChange={setAnnotateMode}
            />
            <PraxisToggleButton
              label={`Comments (${detail?.comments.length ?? 0})`}
              pressed={showComments}
              onChange={setShowComments}
            />
            <PraxisIconButton
              size="sm"
              icon={<X size={15} />}
              ariaLabel="Close Lightbox"
              onClick={closeLightbox}
            />
          </div>
        </div>
      </div>

      <div {...stylex.props(styles.mainRow)}>
        <div
          {...stylex.props(styles.viewport)}
          style={{ cursor: annotateMode ? 'crosshair' : zoom > 1 ? 'grab' : 'default' }}
          onWheel={(e) => {
            if (e.ctrlKey || zoom > 1) {
              e.preventDefault();
              setZoom((z) =>
                Math.max(0.25, Math.min(4, Number((z + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2)))),
              );
            }
          }}
        >
          <div {...stylex.props(styles.navBtnLeft)}>
            <PraxisIconButton
              icon={<ChevronLeft size={16} />}
              ariaLabel="Previous entry"
              onClick={() => stepAdjacent(-1)}
            />
          </div>

          <div
            ref={stageRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            {...stylex.props(styles.zoomStage)}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            }}
          >
            {detail ? (
              <OfflineAssetViewer detail={detail} onToast={(m) => addToast(m, 'info')} />
            ) : (
              <PraxisText size="sm" color="secondary">
                Loading full asset...
              </PraxisText>
            )}

            {detail?.comments.map((c, idx) => (
              <div
                key={c.id}
                {...stylex.props(styles.commentBox)}
                style={{
                  left: `${c.rect.x * 100}%`,
                  top: `${c.rect.y * 100}%`,
                  width: `${c.rect.width * 100}%`,
                  height: `${c.rect.height * 100}%`,
                }}
              >
                <span {...stylex.props(styles.commentPin)}>#{idx + 1}</span>
              </div>
            ))}

            {(draftRect || pendingCommentRect) && (
              <div
                {...stylex.props(styles.draftBox)}
                style={{
                  left: `${((draftRect ?? pendingCommentRect)!.x) * 100}%`,
                  top: `${((draftRect ?? pendingCommentRect)!.y) * 100}%`,
                  width: `${((draftRect ?? pendingCommentRect)!.w) * 100}%`,
                  height: `${((draftRect ?? pendingCommentRect)!.h) * 100}%`,
                }}
              />
            )}
          </div>

          <div {...stylex.props(styles.navBtnRight)}>
            <PraxisIconButton
              icon={<ChevronRight size={16} />}
              ariaLabel="Next entry"
              onClick={() => stepAdjacent(1)}
            />
          </div>
        </div>

        {showComments && detail && (
          <div {...stylex.props(styles.commentsSide)}>
            <PraxisText size="sm" weight="semibold">
              Region Comments ({detail.comments.length})
            </PraxisText>
            <PraxisText type="supporting" size="xs">
              Toggle &quot;Annotate Region&quot; and drag over any region on the asset canvas to pin spatial feedback.
            </PraxisText>

            {pendingCommentRect && (
              <PraxisSurface variant="elevated" padding="sm">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <PraxisText size="xs" weight="semibold">
                    New Region Pin
                  </PraxisText>
                  <PraxisTextInput
                    value={commentText}
                    onChange={setCommentText}
                    onEnter={() => void submitPendingComment()}
                    placeholder="Comment on this region..."
                    ariaLabel="Region comment text"
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                    <PraxisButton
                      label="Cancel"
                      variant="ghost"
                      onClick={() => setPendingCommentRect(null)}
                    />
                    <PraxisButton
                      label="Pin"
                      variant="primary"
                      onClick={() => void submitPendingComment()}
                    />
                  </div>
                </div>
              </PraxisSurface>
            )}

            {detail.comments.map((c, idx) => (
              <PraxisSurface key={c.id} variant="panel" padding="sm">
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisBadge label={`#${idx + 1}`} variant="warning" />
                  <PraxisIconButton
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 size={12} />}
                    ariaLabel="Delete region comment"
                    onClick={() => void deleteComment(detail.id, c.id)}
                  />
                </div>
                <div style={{ marginTop: 6 }}>
                  <PraxisText size="sm">{c.text}</PraxisText>
                </div>
              </PraxisSurface>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
