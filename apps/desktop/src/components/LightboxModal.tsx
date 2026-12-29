import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Crop,
  Info,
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
import { formatBytes, sharedStyles } from '../styles/shared';
import { classifyViewerMode, OfflineAssetViewer } from './renderers/OfflineAssetViewer';
import { TimelineAnnotationBar } from './TimelineAnnotationBar';

const RASTER_SELECTION_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'ico', 'svg']);

const styles = stylex.create({
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 950,
    backgroundColor: 'var(--vvault-lightbox-matte, #0c0e13)',
    display: 'flex',
    flexDirection: 'column',
    color: 'var(--vvault-lightbox-overlay-text, #f5f7fb)',
    fontFamily: praxisVars.fontUi,
  },
  topBar: {
    padding: '8px 14px',
    flexShrink: 0,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--vvault-lightbox-border, #343a47)',
    backgroundColor: 'var(--vvault-lightbox-chrome, #171a21)',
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
    touchAction: 'none',
    userSelect: 'none',
  },
  zoomStage: {
    position: 'relative',
    width: '86%',
    height: '86%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transformOrigin: 'center center',
    willChange: 'transform',
  },
  commentBox: {
    position: 'absolute',
    borderWidth: '2px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    backgroundColor: 'color-mix(in srgb, var(--vvault-lightbox-annotation, #ffb347) 18%, transparent)',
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
    backgroundColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    color: 'var(--vvault-lightbox-matte, #0c0e13)',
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
  selectionBox: {
    position: 'absolute',
    borderWidth: '2px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    backgroundColor: 'color-mix(in srgb, var(--vvault-lightbox-annotation, #ffb347) 18%, transparent)',
    borderRadius: '2px',
    pointerEvents: 'none',
  },
  selectionToolbar: {
    position: 'absolute',
    bottom: '18px',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 30,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px 12px',
    borderRadius: '12px',
    backgroundColor: 'var(--vvault-lightbox-panel, #1d212a)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-border, #343a47)',
  },
  commentsSide: {
    width: '290px',
    flexShrink: 0,
    padding: '10px',
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: 'var(--vvault-lightbox-border, #343a47)',
    backgroundColor: 'var(--vvault-lightbox-chrome, #171a21)',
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
  const lightboxDetail = useVaultStore((s) => s.lightboxDetail);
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
  const [isPanning, setIsPanning] = useState(false);
  const isPanningRef = useRef(false);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  zoomRef.current = zoom;
  panRef.current = pan;
  const [annotateMode, setAnnotateMode] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectionDraft, setSelectionDraft] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const [selectionRect, setSelectionRect] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const [croppedPreview, setCroppedPreview] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);
  const [showRail, setShowRail] = useState(true);
  const [railTab, setRailTab] = useState<'annotations' | 'inspector'>('annotations');
  const [showTimeline, setShowTimeline] = useState(false);
  const [liveMediaMs, setLiveMediaMs] = useState(0);
  const [liveMediaDurationMs, setLiveMediaDurationMs] = useState(0);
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
    setAnnotateMode(false);
    setSelectionMode(false);
    setSelectionRect(null);
    setSelectionDraft(null);
    setCroppedPreview(null);
  }, [lightboxEntryId]);

  useEffect(() => {
    if (!croppedPreview) return;
    return () => URL.revokeObjectURL(croppedPreview.url);
  }, [croppedPreview]);

  const applyZoomAt = useCallback((targetZoom: number, clientX?: number, clientY?: number) => {
    const clamped = Math.max(0.1, Math.min(12, targetZoom));
    const curZoom = zoomRef.current;
    const curPan = panRef.current;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || clientX === undefined || clientY === undefined || curZoom === 0) {
      zoomRef.current = clamped;
      setZoom(clamped);
      return;
    }
    const mx = clientX - (rect.left + rect.width / 2);
    const my = clientY - (rect.top + rect.height / 2);
    const ratio = clamped / curZoom;
    const nextPan = {
      x: mx - (mx - curPan.x) * ratio,
      y: my - (my - curPan.y) * ratio,
    };
    zoomRef.current = clamped;
    panRef.current = nextPan;
    setZoom(clamped);
    setPan(nextPan);
  }, []);

  const resetZoom = useCallback(() => {
    zoomRef.current = 1;
    panRef.current = { x: 0, y: 0 };
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (lightboxEntryId === null) return;
    setLiveMediaMs(0);
    setLiveMediaDurationMs(0);
    const timer = window.setInterval(() => {
      const media = viewportRef.current?.querySelector('video, audio') as HTMLMediaElement | null;
      if (!media) return;
      if (Number.isFinite(media.duration) && media.duration > 0) {
        setLiveMediaDurationMs(Math.round(media.duration * 1000));
      }
      setLiveMediaMs(Math.round(media.currentTime * 1000));
    }, 120);
    return () => window.clearInterval(timer);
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
        e.preventDefault();
        e.stopPropagation();
        closeLightbox();
        return;
      }
      if (isInput) return;
      if (e.code === 'Space') {
        const media = viewportRef.current?.querySelector('video, audio') as
          | HTMLMediaElement
          | null;
        if (media) {
          e.preventDefault();
          e.stopPropagation();
          if (media.paused) void media.play();
          else media.pause();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        closeLightbox();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        stepAdjacent(1);
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        stepAdjacent(-1);
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        applyZoomAt(zoomRef.current * 1.25);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        e.stopPropagation();
        applyZoomAt(zoomRef.current / 1.25);
      } else if (e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        resetZoom();
      } else if (e.key === '1') {
        e.preventDefault();
        e.stopPropagation();
        const img = stageRef.current?.querySelector('img') as HTMLImageElement | null;
        if (img && img.naturalWidth > 0 && img.clientWidth > 0) {
          const fitScale = img.clientWidth / img.naturalWidth;
          applyZoomAt(fitScale > 0 ? 1 / fitScale : 1);
        } else {
          resetZoom();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxEntryId, closeLightbox, stepAdjacent, applyZoomAt, resetZoom]);

  useEffect(() => {
    if (lightboxEntryId === null) return;
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (selectionMode) {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const factor = Math.exp(-e.deltaY * 0.0018);
      applyZoomAt(zoomRef.current * factor, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [lightboxEntryId, selectionMode, applyZoomAt]);

  if (lightboxEntryId === null) return null;
  const detail =
    (lightboxDetail && lightboxDetail.id === lightboxEntryId ? lightboxDetail : null) ??
    (selectedDetail && selectedDetail.id === lightboxEntryId ? selectedDetail : null);
  const interactionMode = detail
    ? classifyViewerMode(detail.ext, detail.is_animated)
    : 'spatial-raster';
  const isDocNative = interactionMode === 'document-native';
  const isTimelineMedia = interactionMode === 'timeline-media';
  const isRasterImage = Boolean(
    detail &&
      RASTER_SELECTION_EXTS.has(detail.ext.toLowerCase()) &&
      !detail.is_animated,
  );

  const toNormalizedStage = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDocNative) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, video, audio')) return;
    const isMiddle = e.button === 1;
    const canPan = isMiddle || (e.button === 0 && !selectionMode && !annotateMode);
    if (canPan) {
      e.preventDefault();
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
        normX: 0.5,
        normY: 0.5,
      };
      isPanningRef.current = true;
      setIsPanning(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events.
      }
      return;
    }
    if (e.button !== 0) return;
    const norm = toNormalizedStage(e.clientX, e.clientY);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: panRef.current.x,
      panY: panRef.current.y,
      normX: norm.x,
      normY: norm.y,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events.
    }
    if (selectionMode) {
      setSelectionDraft({ x: norm.x, y: norm.y, w: 0, h: 0 });
      return;
    }
    if (annotateMode) {
      setDraftRect({ x: norm.x, y: norm.y, w: 0, h: 0 });
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    if (selectionMode && !isPanningRef.current) {
      const cur = toNormalizedStage(e.clientX, e.clientY);
      const sx = dragStartRef.current.normX;
      const sy = dragStartRef.current.normY;
      let w = Math.abs(cur.x - sx);
      let h = Math.abs(cur.y - sy);
      if (e.shiftKey) {
        const side = Math.max(w, h);
        w = side;
        h = side;
      }
      setSelectionDraft({
        x: cur.x < sx ? sx - w : sx,
        y: cur.y < sy ? sy - h : sy,
        w,
        h,
      });
      return;
    }
    if (annotateMode && !isPanningRef.current) {
      const cur = toNormalizedStage(e.clientX, e.clientY);
      const sx = dragStartRef.current.normX;
      const sy = dragStartRef.current.normY;
      setDraftRect({
        x: Math.min(sx, cur.x),
        y: Math.min(sy, cur.y),
        w: Math.abs(cur.x - sx),
        h: Math.abs(cur.y - sy),
      });
      return;
    }
    const nextPan = {
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    };
    panRef.current = nextPan;
    setPan(nextPan);
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasPanning = isPanningRef.current;
    if (wasPanning) {
      isPanningRef.current = false;
      setIsPanning(false);
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured.
    }
    if (selectionMode && !wasPanning) {
      if (selectionDraft && selectionDraft.w > 0.01 && selectionDraft.h > 0.01) {
        setSelectionRect(selectionDraft);
      }
      dragStartRef.current = null;
      setSelectionDraft(null);
      return;
    }
    if (annotateMode && !wasPanning && draftRect && draftRect.w > 0.02 && draftRect.h > 0.02) {
      setPendingCommentRect(draftRect);
      setShowRail(true);
      setRailTab('annotations');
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

  const selectionToCanvas = (): HTMLCanvasElement | null => {
    const selection = selectionRect;
    const stage = stageRef.current;
    const image = stage?.querySelector('img') as HTMLImageElement | null;
    if (!selection || !stage || !image || !image.naturalWidth || !image.naturalHeight) {
      addToast('Select a region of a loaded raster image first', 'error');
      return null;
    }
    const stageRect = stage.getBoundingClientRect();
    const imageRect = image.getBoundingClientRect();
    const left = Math.max(stageRect.left + selection.x * stageRect.width, imageRect.left);
    const top = Math.max(stageRect.top + selection.y * stageRect.height, imageRect.top);
    const right = Math.min(
      stageRect.left + (selection.x + selection.w) * stageRect.width,
      imageRect.right,
    );
    const bottom = Math.min(
      stageRect.top + (selection.y + selection.h) * stageRect.height,
      imageRect.bottom,
    );
    const width = right - left;
    const height = bottom - top;
    if (width < 4 || height < 4) {
      addToast('Selection is too small to copy', 'error');
      return null;
    }
    const scaleX = image.naturalWidth / imageRect.width;
    const scaleY = image.naturalHeight / imageRect.height;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scaleX));
    canvas.height = Math.max(1, Math.round(height * scaleY));
    const context = canvas.getContext('2d');
    if (!context) {
      addToast('Could not allocate a selection canvas', 'error');
      return null;
    }
    context.drawImage(
      image,
      (left - imageRect.left) * scaleX,
      (top - imageRect.top) * scaleY,
      width * scaleX,
      height * scaleY,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return canvas;
  };

  const copySelection = async () => {
    const canvas = selectionToCanvas();
    if (!canvas) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (!blob) throw new Error('Could not encode the selection');
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('Image clipboard is not available in this runtime');
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      addToast(`Copied ${canvas.width}×${canvas.height} image selection`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const cropSelection = () => {
    const canvas = selectionToCanvas();
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) {
        addToast('Could not build a cropped preview', 'error');
        return;
      }
      const url = URL.createObjectURL(blob);
      setCroppedPreview({ url, width: canvas.width, height: canvas.height });
      setSelectionRect(null);
      setSelectionDraft(null);
      setSelectionMode(false);
      addToast(`Cropped view ${canvas.width}×${canvas.height}`, 'success');
    }, 'image/png');
  };

  return (
    <div
      {...stylex.props(styles.backdrop)}
      role="dialog"
      aria-modal="true"
      aria-label="Lightbox"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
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
            {croppedPreview && (
              <PraxisBadge
                label={`CROPPED ${croppedPreview.width}×${croppedPreview.height}`}
                variant="warning"
              />
            )}
          </div>

          <div {...stylex.props(sharedStyles.rowCompact)}>
            {!isDocNative && (
              <>
                <PraxisIconButton
                  size="sm"
                  icon={<ZoomOut size={14} />}
                  ariaLabel="Zoom out"
                  isDisabled={selectionMode}
                  onClick={() => applyZoomAt(zoomRef.current / 1.25)}
                />
                <PraxisText type="code" size="xs" tabularNums>
                  {Math.round(zoom * 100)}%
                </PraxisText>
                <PraxisIconButton
                  size="sm"
                  icon={<ZoomIn size={14} />}
                  ariaLabel="Zoom in"
                  isDisabled={selectionMode}
                  onClick={() => applyZoomAt(zoomRef.current * 1.25)}
                />
                <PraxisIconButton
                  size="sm"
                  icon={<RotateCcw size={13} />}
                  ariaLabel="Reset zoom"
                  isDisabled={selectionMode}
                  onClick={resetZoom}
                />
                <PraxisToggleButton
                  label="Annotate Region"
                  icon={<MessageSquarePlus size={13} />}
                  pressed={annotateMode}
                  onChange={(next) => {
                    setAnnotateMode(next);
                    if (next) {
                      setSelectionMode(false);
                      setSelectionRect(null);
                      setSelectionDraft(null);
                    }
                  }}
                />
              </>
            )}
            {isRasterImage && (
              <PraxisToggleButton
                label="Select Region"
                icon={<Crop size={13} />}
                pressed={selectionMode}
                onChange={(next) => {
                  setSelectionMode(next);
                  if (next) {
                    setAnnotateMode(false);
                    setDraftRect(null);
                    setPendingCommentRect(null);
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setCroppedPreview(null);
                  } else {
                    setSelectionDraft(null);
                  }
                }}
              />
            )}
            <PraxisToggleButton
              label={`Panel (${detail?.comments.length ?? 0})`}
              icon={<Info size={13} />}
              pressed={showRail}
              onChange={setShowRail}
            />
            {isTimelineMedia && (
              <PraxisToggleButton
                label="Timeline"
                icon={<Clock size={13} />}
                pressed={showTimeline}
                onChange={setShowTimeline}
              />
            )}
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
          ref={viewportRef}
          {...stylex.props(styles.viewport)}
          style={{
            userSelect: isDocNative ? 'text' : 'none',
            overflow: isDocNative ? 'auto' : 'hidden',
            cursor: isDocNative
              ? 'text'
              : selectionMode || annotateMode
                ? 'crosshair'
                : isPanning
                  ? 'grabbing'
                  : 'grab',
          }}
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (selectionMode || annotateMode) return;
            if ((e.target as HTMLElement).closest('button, video, audio')) return;
            if (Math.abs(zoomRef.current - 1) > 0.05) {
              resetZoom();
            } else {
              applyZoomAt(2.5, e.clientX, e.clientY);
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
            {...stylex.props(styles.zoomStage)}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            }}
          >
            {detail ? (
              croppedPreview ? (
                <img
                  src={croppedPreview.url}
                  alt={`${detail.title} cropped preview`}
                  draggable={false}
                  style={{
                    maxWidth: '100%',
                    maxHeight: '100%',
                    objectFit: 'contain',
                    display: 'block',
                    userSelect: 'none',
                  }}
                />
              ) : (
                <OfflineAssetViewer detail={detail} onToast={(m) => addToast(m, 'info')} />
              )
            ) : (
              <PraxisText size="sm" color="secondary">
                Loading full asset...
              </PraxisText>
            )}

            {!croppedPreview &&
              detail?.comments
                .filter((c) => c.rect.width > 0 && c.rect.height > 0)
                .map((c, idx) => (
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

            {!croppedPreview && (selectionDraft || selectionRect) && (
              <div
                {...stylex.props(styles.selectionBox)}
                style={{
                  left: `${((selectionDraft ?? selectionRect)!.x) * 100}%`,
                  top: `${((selectionDraft ?? selectionRect)!.y) * 100}%`,
                  width: `${((selectionDraft ?? selectionRect)!.w) * 100}%`,
                  height: `${((selectionDraft ?? selectionRect)!.h) * 100}%`,
                }}
              />
            )}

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

          {(selectionMode || selectionRect || croppedPreview) && (
            <div {...stylex.props(styles.selectionToolbar)}>
              {selectionMode && !selectionRect && (
                <PraxisText size="xs" color="secondary">
                  Drag over the image to select pixels
                </PraxisText>
              )}
              {selectionRect && (
                <>
                  <PraxisButton
                    label="Copy Pixels"
                    variant="secondary"
                    icon={<Copy size={12} />}
                    onClick={() => void copySelection()}
                  />
                  <PraxisButton
                    label="Crop View"
                    variant="secondary"
                    icon={<Crop size={12} />}
                    onClick={cropSelection}
                  />
                  <PraxisButton
                    label="Find Similar"
                    variant="secondary"
                    onClick={() => {
                      const canvas = selectionToCanvas();
                      if (!canvas) return;
                      const dataUrl = canvas.toDataURL('image/png');
                      void useVaultStore
                        .getState()
                        .runReverseImageSearch({
                          imageBase64: dataUrl,
                          label: detail ? `${detail.title} (region)` : 'Cropped Region',
                          mode: 'all',
                        })
                        .then(() => {
                          closeLightbox();
                        });
                    }}
                  />
                  <PraxisButton
                    label="Annotate Region"
                    variant="secondary"
                    icon={<MessageSquarePlus size={12} />}
                    onClick={() => {
                      setPendingCommentRect(selectionRect);
                      setSelectionRect(null);
                      setSelectionMode(false);
                      setShowRail(true);
                      setRailTab('annotations');
                    }}
                  />
                  <PraxisButton
                    label="Clear"
                    variant="ghost"
                    onClick={() => {
                      setSelectionRect(null);
                      setSelectionDraft(null);
                    }}
                  />
                </>
              )}
              {croppedPreview && (
                <PraxisButton
                  label="Reset Crop"
                  variant="secondary"
                  onClick={() => setCroppedPreview(null)}
                />
              )}
            </div>
          )}
        </div>

        {showRail && railTab === 'annotations' && detail && (
          <div {...stylex.props(styles.commentsSide)}>
            <div style={{ display: 'flex', gap: 6 }}>
              <PraxisButton label={`Annotations (${detail.comments.length})`} variant="primary" onClick={() => setRailTab('annotations')} />
              <PraxisButton label="Inspector" variant="ghost" onClick={() => setRailTab('inspector')} />
            </div>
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
        {showRail && railTab === 'inspector' && detail && (
          <div {...stylex.props(styles.commentsSide)}>
            <div style={{ display: 'flex', gap: 6 }}>
              <PraxisButton label={`Annotations (${detail.comments.length})`} variant="ghost" onClick={() => setRailTab('annotations')} />
              <PraxisButton label="Inspector" variant="primary" onClick={() => setRailTab('inspector')} />
            </div>
            <PraxisText size="sm" weight="semibold">
              Asset Metadata
            </PraxisText>
            <PraxisSurface variant="panel" padding="sm">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <PraxisText size="xs" color="secondary">Filename: {detail.filename}</PraxisText>
                <PraxisText size="xs" color="secondary">Format: {detail.ext.toUpperCase()}</PraxisText>
                <PraxisText size="xs" color="secondary">Size: {formatBytes(detail.size_bytes)}</PraxisText>
                {(detail.width > 0 || detail.height > 0) && (
                  <PraxisText size="xs" color="secondary">
                    Dimensions: {detail.width} x {detail.height}
                  </PraxisText>
                )}
                {detail.duration_ms ? (
                  <PraxisText size="xs" color="secondary">
                    Duration: {(detail.duration_ms / 1000).toFixed(2)}s
                  </PraxisText>
                ) : null}
                <PraxisText size="xs" color="secondary">Status: {detail.link_status}</PraxisText>
                <PraxisText size="xs" color="secondary">Created: {detail.created_at}</PraxisText>
                <PraxisText size="xs" color="secondary">Modified: {detail.modified_at}</PraxisText>
                {detail.indexed_at && (
                  <PraxisText size="xs" color="secondary">Indexed: {detail.indexed_at}</PraxisText>
                )}
                {detail.rel_path && (
                  <PraxisText type="code" size="xs" color="secondary">
                    {detail.rel_path}
                  </PraxisText>
                )}
                {detail.last_known_abs_path && (
                  <PraxisText type="code" size="xs" color="muted">
                    {detail.last_known_abs_path}
                  </PraxisText>
                )}
              </div>
            </PraxisSurface>
            {detail.palette.length > 0 && (
              <PraxisSurface variant="panel" padding="sm">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <PraxisText size="xs" weight="semibold">Palette</PraxisText>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {detail.palette.map((hex) => (
                      <div key={hex} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: hex }} />
                        <PraxisText type="code" size="xs" color="secondary">{hex}</PraxisText>
                      </div>
                    ))}
                  </div>
                </div>
              </PraxisSurface>
            )}
            {detail.tags.length > 0 && (
              <PraxisSurface variant="panel" padding="sm">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <PraxisText size="xs" weight="semibold">Tags ({detail.tags.length})</PraxisText>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {detail.tags.map((t) => (
                      <PraxisBadge key={t.id} label={t.name} variant="neutral" />
                    ))}
                  </div>
                </div>
              </PraxisSurface>
            )}
          </div>
        )}
      </div>

      {detail && (showTimeline || isTimelineMedia) && (
          <TimelineAnnotationBar
            durationMs={liveMediaDurationMs || detail.duration_ms || 60_000}
            liveCurrentMs={liveMediaMs}
            comments={detail.comments}
            onAdd={async (payload) => {
              await addComment(
                detail.id,
                payload.text,
                { x: 0, y: 0, w: 0, h: 0 },
                {
                  time_start_ms: payload.time_start_ms,
                  time_end_ms: payload.time_end_ms ?? null,
                  frame_index: payload.frame_index ?? null,
                  fps: payload.fps ?? null,
                },
              );
            }}
            onDelete={async (commentId) => {
              await deleteComment(detail.id, commentId);
            }}
            onTogglePlay={() => {
              const media = viewportRef.current?.querySelector('video, audio') as
                | HTMLMediaElement
                | null;
              if (media) {
                if (media.paused) void media.play();
                else media.pause();
              }
            }}
            onJumpToMs={(ms) => {
              const media = viewportRef.current?.querySelector('video, audio') as
                | HTMLMediaElement
                | null;
              if (media) {
                media.currentTime = ms / 1000;
              }
              setLiveMediaMs(ms);
            }}
          />
        )}
    </div>
  );
};
