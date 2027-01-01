import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  Crop,
  Info,
  MapPin,
  MousePointer2,
  Pencil,
  Redo2,
  RotateCcw,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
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
import { vaultTransport, type EntryAnnotationDto, type EntryAnnotationStyleDto, type SequenceDto } from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';
import { classifyViewerMode, OfflineAssetViewer } from './renderers/OfflineAssetViewer';
import { TimelineAnnotationBar } from './TimelineAnnotationBar';
import { SequenceStepperDock } from './SequenceStepperDock';
import { resolveRelationPeer } from '../relations/relationHelpers';

const RASTER_SELECTION_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'ico', 'svg']);

type MarkupTool =
  | 'select'
  | 'pin'
  | 'note'
  | 'rectangle'
  | 'ellipse'
  | 'arrow'
  | 'freehand'
  | 'text';

type AnnotationKind = EntryAnnotationDto['kind'];

interface MarkupHistoryEntry {
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
}

interface MarkupAnnotationInput {
  kind: AnnotationKind;
  text?: string;
  geometry: Record<string, unknown>;
  style?: EntryAnnotationStyleDto;
  time_start_ms?: number | null;
  time_end_ms?: number | null;
  frame_index?: number | null;
  frame_end?: number | null;
  fps?: number | null;
  page_index?: number | null;
}

interface MarkupUpdatePatch {
  kind?: AnnotationKind;
  text?: string;
  geometry?: Record<string, unknown>;
  style?: EntryAnnotationStyleDto;
  time_start_ms?: number | null;
  time_end_ms?: number | null;
  clear_time_end?: boolean;
}

function annotationNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function annotationStyle(annotation: EntryAnnotationDto): Required<EntryAnnotationStyleDto> {
  return {
    color: annotation.style?.color ?? 'var(--vvault-lightbox-annotation, #ffb347)',
    strokeWidth: annotation.style?.strokeWidth ?? 3,
    opacity: annotation.style?.opacity ?? 1,
    fontSize: annotation.style?.fontSize ?? 18,
  };
}

function annotationStyleRecord(
  style?: EntryAnnotationStyleDto,
): Record<string, unknown> | undefined {
  return style as unknown as Record<string, unknown> | undefined;
}

function annotationVisibleAt(annotation: EntryAnnotationDto, liveMs: number): boolean {
  if (annotation.time_start_ms == null) return true;
  const start = annotation.time_start_ms;
  const end = annotation.time_end_ms;
  if (end == null) return liveMs >= start - 150 && liveMs <= start + 600;
  return liveMs >= start && liveMs <= end;
}

function formatAnnotationMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((safe % 1000) / 100);
  return `${mins}:${String(secs).padStart(2, '0')}.${tenths}`;
}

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
  markupPalette: {
    position: 'absolute',
    top: '12px',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 40,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '8px 10px',
    borderRadius: '12px',
    backgroundColor: 'var(--vvault-lightbox-panel, #1d212a)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-border, #343a47)',
    boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
  },
  markupRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  annotationNote: {
    position: 'absolute',
    zIndex: 8,
    maxWidth: '230px',
    padding: '4px 7px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vvault-lightbox-annotation, #ffb347) 60%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vvault-lightbox-matte, #0c0e13) 78%, transparent)',
    color: 'var(--vvault-lightbox-overlay-text, #f5f7fb)',
    fontSize: '12px',
    lineHeight: 1.35,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    cursor: 'pointer',
    userSelect: 'none',
  },
  annotationPinDot: {
    position: 'absolute',
    zIndex: 9,
    width: '14px',
    height: '14px',
    marginLeft: '-7px',
    marginTop: '-7px',
    borderRadius: '999px',
    borderWidth: '2px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-matte, #0c0e13)',
    backgroundColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--vvault-lightbox-annotation, #ffb347) 70%, transparent)',
    cursor: 'pointer',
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
  const lightboxInitialTimestampMs = useVaultStore((s) => s.lightboxInitialTimestampMs);
  const clearLightboxInitialTimestamp = useVaultStore((s) => s.clearLightboxInitialTimestamp);
  const lightboxDetail = useVaultStore((s) => s.lightboxDetail);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
  const closeLightbox = useVaultStore((s) => s.closeLightbox);
  const selectEntry = useVaultStore((s) => s.selectEntry);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const addAnnotation = useVaultStore((s) => s.addAnnotation);
  const updateAnnotation = useVaultStore((s) => s.updateAnnotation);
  const deleteAnnotation = useVaultStore((s) => s.deleteAnnotation);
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
  const [markupOpen, setMarkupOpen] = useState(false);
  const [markupTool, setMarkupTool] = useState<MarkupTool>('select');
  const [markupColor, setMarkupColor] = useState('#ffb347');
  const [markupOpacity, setMarkupOpacity] = useState(1);
  const [markupStrokeWidth, setMarkupStrokeWidth] = useState(3);
  const [markupFontSize, setMarkupFontSize] = useState(18);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [annotationEditText, setAnnotationEditText] = useState('');
  const [annotationStartDraft, setAnnotationStartDraft] = useState('');
  const [annotationEndDraft, setAnnotationEndDraft] = useState('');
  const [markupUndoStack, setMarkupUndoStack] = useState<MarkupHistoryEntry[]>([]);
  const [markupRedoStack, setMarkupRedoStack] = useState<MarkupHistoryEntry[]>([]);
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
  const [lightboxSeq, setLightboxSeq] = useState<SequenceDto | null>(null);
  const lightboxSeqRef = useRef<SequenceDto | null>(null);
  lightboxSeqRef.current = lightboxSeq;

  const activeLbDetail =
    (lightboxDetail && lightboxDetail.id === lightboxEntryId ? lightboxDetail : null) ??
    (selectedDetail && selectedDetail.id === lightboxEntryId ? selectedDetail : null);

  const hasSeqRelation = Boolean(
    activeLbDetail?.relations.some(
      (r) => r.relation_kind === 'sequence' || r.predicate === 'sequence_next',
    ),
  );

  useEffect(() => {
    if (lightboxEntryId === null || !hasSeqRelation) {
      setLightboxSeq(null);
      return;
    }
    let alive = true;
    void vaultTransport
      .query<SequenceDto>('relation.get_sequence', { entry_id: lightboxEntryId })
      .then((res) => {
        if (alive) setLightboxSeq(res && res.items.length > 1 ? res : null);
      })
      .catch(() => {
        if (alive) setLightboxSeq(null);
      });
    return () => {
      alive = false;
    };
  }, [lightboxEntryId, hasSeqRelation]);

  const activeSourcePeer = useMemo(() => {
    if (!activeLbDetail) return null;
    for (const rel of activeLbDetail.relations) {
      const peer = resolveRelationPeer(rel, activeLbDetail.id);
      if (peer.relationKind === 'source_variant' && peer.peerEntryId !== null && peer.direction === 'out') {
        return { entryId: peer.peerEntryId, label: peer.peerLabel };
      }
    }
    return null;
  }, [activeLbDetail]);
  const [draftRect, setDraftRect] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );
  const [draftArrow, setDraftArrow] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const [draftFreehand, setDraftFreehand] = useState<Array<{ x: number; y: number }>>([]);
  const [pendingMarkup, setPendingMarkup] = useState<{
    kind: 'pin' | 'note' | 'text' | 'region_note';
    geometry: { x: number; y: number; w?: number; h?: number };
  } | null>(null);
  const [pendingMarkupText, setPendingMarkupText] = useState('');
  const annotateMode = markupTool !== 'select';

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
    setPendingMarkup(null);
    setPendingMarkupText('');
    setDraftRect(null);
    setDraftArrow(null);
    setDraftFreehand([]);
    setMarkupTool('select');
    setMarkupOpen(false);
    setSelectedAnnotationId(null);
    setAnnotationEditText('');
    setAnnotationStartDraft('');
    setAnnotationEndDraft('');
    setMarkupUndoStack([]);
    setMarkupRedoStack([]);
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
      if (e.key === '[' || e.key === ']') {
        const seq = lightboxSeqRef.current;
        if (seq && seq.items.length > 1) {
          const curIdx = seq.items.findIndex((it) => it.id === lightboxEntryId);
          const nextIdx = e.key === ']' ? curIdx + 1 : curIdx - 1;
          if (curIdx >= 0 && nextIdx >= 0 && nextIdx < seq.items.length) {
            e.preventDefault();
            e.stopPropagation();
            openLightbox(seq.items[nextIdx].id);
          }
        }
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
      if (markupOpen) {
        const toolKeys: Record<string, MarkupTool> = {
          v: 'select',
          p: 'pin',
          n: 'note',
          r: 'rectangle',
          e: 'ellipse',
          a: 'arrow',
          f: 'freehand',
          t: 'text',
        };
        const tool = toolKeys[e.key.toLowerCase()];
        if (tool) {
          e.preventDefault();
          e.stopPropagation();
          setMarkupTool(tool);
          setPendingMarkup(null);
          if (tool !== 'select') {
            setSelectionMode(false);
            setSelectionRect(null);
            setSelectionDraft(null);
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxEntryId, closeLightbox, stepAdjacent, applyZoomAt, resetZoom, markupOpen]);

  const isDocNativeRef = useRef(false);
  useEffect(() => {
    if (lightboxEntryId === null) return;
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (selectionMode || isDocNativeRef.current) {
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

  const activeMediaExt = (
    (lightboxDetail && lightboxDetail.id === lightboxEntryId ? lightboxDetail : null) ??
    (selectedDetail && selectedDetail.id === lightboxEntryId ? selectedDetail : null)
  )?.ext?.toLowerCase() ?? '';

  useEffect(() => {
    if (lightboxEntryId === null) return;
    setLiveMediaMs(0);
    setLiveMediaDurationMs(0);
    const isTimedMedia = ['mp4', 'mov', 'webm', 'mkv', 'avi', 'ogv', 'mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(activeMediaExt);
    if (!isTimedMedia) return;
    let seekApplied = false;
    const timer = window.setInterval(() => {
      const media = viewportRef.current?.querySelector('video, audio') as HTMLMediaElement | null;
      if (!media) return;
      if (!seekApplied && lightboxInitialTimestampMs !== null && media.readyState >= 1) {
        seekApplied = true;
        media.currentTime = Math.max(0, lightboxInitialTimestampMs / 1000);
        clearLightboxInitialTimestamp();
      }
      if (Number.isFinite(media.duration) && media.duration > 0) {
        setLiveMediaDurationMs(Math.round(media.duration * 1000));
      }
      setLiveMediaMs(Math.round(media.currentTime * 1000));
    }, 120);
    return () => window.clearInterval(timer);
  }, [lightboxEntryId, activeMediaExt, lightboxInitialTimestampMs, clearLightboxInitialTimestamp]);

  if (lightboxEntryId === null) return null;
  const detail =
    (lightboxDetail && lightboxDetail.id === lightboxEntryId ? lightboxDetail : null) ??
    (selectedDetail && selectedDetail.id === lightboxEntryId ? selectedDetail : null);
  const interactionMode = detail
    ? classifyViewerMode(detail.ext, detail.is_animated)
    : 'spatial-raster';
  const isDocNative = interactionMode === 'document-native';
  isDocNativeRef.current = isDocNative;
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

  const annotations = detail?.annotations ?? [];
  const visibleAnnotations = annotations.filter(
    (annotation) => !isTimelineMedia || annotationVisibleAt(annotation, liveMediaMs),
  );
  const selectedAnnotation =
    annotations.find((annotation) => annotation.id === selectedAnnotationId) ?? null;

  const styleDefaults = (): EntryAnnotationStyleDto => ({
    color: markupColor,
    opacity: markupOpacity,
    strokeWidth: markupStrokeWidth,
    fontSize: markupFontSize,
  });

  const pushMarkupHistory = (entry: MarkupHistoryEntry) => {
    setMarkupUndoStack((previous) => [...previous.slice(-79), entry]);
    setMarkupRedoStack([]);
  };

  const createMarkupAnnotation = async (input: MarkupAnnotationInput) => {
    if (!detail) return null;
    const start =
      input.time_start_ms !== undefined
        ? input.time_start_ms
        : isTimelineMedia
          ? liveMediaMs
          : null;
    const duration = liveMediaDurationMs || detail.duration_ms || 0;
    const end =
      input.time_end_ms !== undefined
        ? input.time_end_ms
        : start !== null
          ? Math.min(duration > 0 ? duration : start + 3000, start + 3000)
          : null;
    const style = { ...styleDefaults(), ...(input.style ?? {}) };
    const snapshot: MarkupAnnotationInput = {
      ...input,
      text: input.text ?? '',
      style,
      time_start_ms: start,
      time_end_ms: end,
    };
    const id = await addAnnotation(detail.id, {
      ...snapshot,
      style: annotationStyleRecord(snapshot.style),
    });
    if (!id) return null;
    let currentId = id;
    pushMarkupHistory({
      undo: async () => {
        await deleteAnnotation(detail.id, currentId);
        return true;
      },
      redo: async () => {
        const nextId = await addAnnotation(detail.id, {
          ...snapshot,
          style: annotationStyleRecord(snapshot.style),
        });
        if (!nextId) return false;
        currentId = nextId;
        setSelectedAnnotationId(nextId);
        return true;
      },
    });
    setSelectedAnnotationId(id);
    setAnnotationEditText(snapshot.text ?? '');
    setAnnotationStartDraft(start != null ? String(start) : '');
    setAnnotationEndDraft(end != null ? String(end) : '');
    return id;
  };

  const selectMarkupAnnotation = (annotation: EntryAnnotationDto | null) => {
    setSelectedAnnotationId(annotation?.id ?? null);
    setAnnotationEditText(annotation?.text ?? '');
    setAnnotationStartDraft(
      annotation?.time_start_ms != null
        ? String(annotation.time_start_ms)
        : isTimelineMedia
          ? String(liveMediaMs)
          : '',
    );
    setAnnotationEndDraft(
      annotation?.time_end_ms != null ? String(annotation.time_end_ms) : '',
    );
    if (!annotation) return;
    const style = annotationStyle(annotation);
    setMarkupColor(style.color.startsWith('#') ? style.color : '#ffb347');
    setMarkupOpacity(style.opacity);
    setMarkupStrokeWidth(style.strokeWidth);
    setMarkupFontSize(style.fontSize);
  };

  const updateMarkupAnnotation = async (
    annotation: EntryAnnotationDto,
    patch: MarkupUpdatePatch,
  ) => {
    if (!detail) return false;
    const before: MarkupUpdatePatch = {};
    if (Object.prototype.hasOwnProperty.call(patch, 'kind')) before.kind = annotation.kind;
    if (Object.prototype.hasOwnProperty.call(patch, 'text')) before.text = annotation.text;
    if (Object.prototype.hasOwnProperty.call(patch, 'geometry')) {
      before.geometry = annotation.geometry;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'style')) before.style = annotation.style;
    if (Object.prototype.hasOwnProperty.call(patch, 'time_start_ms')) {
      before.time_start_ms = annotation.time_start_ms ?? null;
    }
    if (
      Object.prototype.hasOwnProperty.call(patch, 'time_end_ms') ||
      Object.prototype.hasOwnProperty.call(patch, 'clear_time_end')
    ) {
      if (annotation.time_end_ms == null) before.clear_time_end = true;
      else before.time_end_ms = annotation.time_end_ms;
    }
    const normalizePatch = (value: MarkupUpdatePatch) => {
      const { style, ...rest } = value;
      return {
        ...rest,
        ...(style ? { style: annotationStyleRecord(style) } : {}),
      };
    };
    const ok = await updateAnnotation(detail.id, annotation.id, normalizePatch(patch));
    if (!ok) return false;
    pushMarkupHistory({
      undo: async () => updateAnnotation(detail.id, annotation.id, normalizePatch(before)),
      redo: async () => updateAnnotation(detail.id, annotation.id, normalizePatch(patch)),
    });
    return true;
  };

  const deleteMarkupAnnotation = async (annotation: EntryAnnotationDto) => {
    if (!detail) return;
    const snapshot: MarkupAnnotationInput = {
      kind: annotation.kind,
      text: annotation.text,
      geometry: annotation.geometry,
      style: annotation.style,
      time_start_ms: annotation.time_start_ms ?? null,
      time_end_ms: annotation.time_end_ms ?? null,
      frame_index: annotation.frame_index ?? null,
      frame_end: annotation.frame_end ?? null,
      fps: annotation.fps ?? null,
      page_index: annotation.page_index ?? null,
    };
    let currentId = annotation.id;
    await deleteAnnotation(detail.id, annotation.id);
    pushMarkupHistory({
      undo: async () => {
        const nextId = await addAnnotation(detail.id, {
          ...snapshot,
          style: annotationStyleRecord(snapshot.style),
        });
        if (!nextId) return false;
        currentId = nextId;
        setSelectedAnnotationId(nextId);
        return true;
      },
      redo: async () => {
        await deleteAnnotation(detail.id, currentId);
        return true;
      },
    });
    if (selectedAnnotationId === annotation.id) {
      setSelectedAnnotationId(null);
      setAnnotationEditText('');
      setAnnotationStartDraft('');
      setAnnotationEndDraft('');
    }
  };

  const undoMarkup = async () => {
    const entry = markupUndoStack[markupUndoStack.length - 1];
    if (!entry) return;
    const ok = await entry.undo();
    if (!ok) return;
    setMarkupUndoStack((previous) => previous.slice(0, -1));
    setMarkupRedoStack((previous) => [...previous, entry]);
  };

  const redoMarkup = async () => {
    const entry = markupRedoStack[markupRedoStack.length - 1];
    if (!entry) return;
    const ok = await entry.redo();
    if (!ok) return;
    setMarkupRedoStack((previous) => previous.slice(0, -1));
    setMarkupUndoStack((previous) => [...previous, entry]);
  };

  const submitPendingMarkup = async () => {
    if (!pendingMarkup || !pendingMarkupText.trim()) return;
    const id = await createMarkupAnnotation({
      kind: pendingMarkup.kind,
      text: pendingMarkupText.trim(),
      geometry: pendingMarkup.geometry,
    });
    if (!id) return;
    setPendingMarkupText('');
    setPendingMarkup(null);
    setMarkupTool('select');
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
    if (markupTool === 'rectangle' || markupTool === 'ellipse') {
      setDraftRect({ x: norm.x, y: norm.y, w: 0, h: 0 });
    } else if (markupTool === 'arrow') {
      setDraftArrow({ x1: norm.x, y1: norm.y, x2: norm.x, y2: norm.y });
    } else if (markupTool === 'freehand') {
      setDraftFreehand([{ x: norm.x, y: norm.y }]);
    }
  };

  const moveRafRef = useRef<number | null>(null);
  const pendingMoveRef = useRef<{ clientX: number; clientY: number; shiftKey: boolean } | null>(null);

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    pendingMoveRef.current = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    if (moveRafRef.current !== null) return;
    moveRafRef.current = requestAnimationFrame(() => {
      moveRafRef.current = null;
      const pt = pendingMoveRef.current;
      const dragStart = dragStartRef.current;
      if (!pt || !dragStart) return;
      if (selectionMode && !isPanningRef.current) {
        const cur = toNormalizedStage(pt.clientX, pt.clientY);
        const sx = dragStart.normX;
        const sy = dragStart.normY;
        let w = Math.abs(cur.x - sx);
        let h = Math.abs(cur.y - sy);
        if (pt.shiftKey) {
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
        const cur = toNormalizedStage(pt.clientX, pt.clientY);
        const sx = dragStart.normX;
        const sy = dragStart.normY;
        if (markupTool === 'rectangle' || markupTool === 'ellipse') {
          let w = Math.abs(cur.x - sx);
          let h = Math.abs(cur.y - sy);
          if (pt.shiftKey) {
            const side = Math.max(w, h);
            w = side;
            h = side;
          }
          setDraftRect({
            x: cur.x < sx ? sx - w : sx,
            y: cur.y < sy ? sy - h : sy,
            w,
            h,
          });
        } else if (markupTool === 'arrow') {
          setDraftArrow({ x1: sx, y1: sy, x2: cur.x, y2: cur.y });
        } else if (markupTool === 'freehand') {
          setDraftFreehand((previous) => {
            const last = previous[previous.length - 1];
            if (last && Math.hypot(cur.x - last.x, cur.y - last.y) < 0.006) return previous;
            return [...previous.slice(-3999), cur];
          });
        }
        return;
      }
      const nextPan = {
        x: dragStart.panX + (pt.clientX - dragStart.x),
        y: dragStart.panY + (pt.clientY - dragStart.y),
      };
      panRef.current = nextPan;
      setPan(nextPan);
    });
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
    if (annotateMode && !wasPanning) {
      if (
        (markupTool === 'rectangle' || markupTool === 'ellipse') &&
        draftRect &&
        draftRect.w > 0.01 &&
        draftRect.h > 0.01
      ) {
        void createMarkupAnnotation({ kind: markupTool, geometry: draftRect });
        setMarkupTool('select');
      } else if (
        markupTool === 'arrow' &&
        draftArrow &&
        Math.abs(draftArrow.x2 - draftArrow.x1) + Math.abs(draftArrow.y2 - draftArrow.y1) > 0.01
      ) {
        void createMarkupAnnotation({ kind: 'arrow', geometry: draftArrow });
        setMarkupTool('select');
      } else if (markupTool === 'freehand' && draftFreehand.length >= 2) {
        void createMarkupAnnotation({ kind: 'freehand', geometry: { points: draftFreehand } });
        setMarkupTool('select');
      } else if (markupTool === 'pin' || markupTool === 'note' || markupTool === 'text') {
        const start = dragStartRef.current;
        if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) {
          const norm = toNormalizedStage(e.clientX, e.clientY);
          setPendingMarkup({ kind: markupTool, geometry: norm });
          setPendingMarkupText('');
          setShowRail(true);
          setRailTab('annotations');
        }
      }
    }
    dragStartRef.current = null;
    setDraftRect(null);
    setDraftArrow(null);
    setDraftFreehand([]);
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

  const shapeAnnotations = visibleAnnotations.filter((annotation) =>
    ['rectangle', 'ellipse', 'arrow', 'freehand', 'region_note'].includes(annotation.kind),
  );
  const labelAnnotations = visibleAnnotations.filter((annotation) =>
    ['pin', 'note', 'text', 'region_note'].includes(annotation.kind),
  );

  const chooseMarkupTool = (tool: MarkupTool) => {
    setMarkupOpen(true);
    setMarkupTool(tool);
    setPendingMarkup(null);
    if (tool !== 'select') {
      setSelectionMode(false);
      setSelectionRect(null);
      setSelectionDraft(null);
    }
  };

  const applyCurrentStyleToSelected = async () => {
    if (!selectedAnnotation) return;
    const ok = await updateMarkupAnnotation(selectedAnnotation, {
      style: styleDefaults(),
    });
    if (ok) addToast('Applied Markup style', 'success');
  };

  const saveSelectedAnnotationText = async () => {
    if (!selectedAnnotation) return;
    const ok = await updateMarkupAnnotation(selectedAnnotation, {
      text: annotationEditText,
    });
    if (ok) addToast('Saved annotation text', 'success');
  };

  const saveSelectedAnnotationRange = async (start: number, end: number | null) => {
    if (!selectedAnnotation) return;
    const safeStart = Math.max(0, Math.round(start));
    const safeEnd = end === null ? null : Math.max(safeStart, Math.round(end));
    const ok = await updateMarkupAnnotation(selectedAnnotation, {
      time_start_ms: safeStart,
      ...(safeEnd === null
        ? { clear_time_end: true }
        : { time_end_ms: safeEnd, clear_time_end: false }),
    });
    if (ok) addToast('Updated annotation range', 'success');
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
                  label="Markup"
                  icon={<Pencil size={13} />}
                  pressed={markupOpen}
                  onChange={(next) => {
                    setMarkupOpen(next);
                    setMarkupTool('select');
                    if (next) {
                      setSelectionMode(false);
                      setSelectionRect(null);
                      setSelectionDraft(null);
                    } else {
                      setPendingMarkup(null);
                      setDraftRect(null);
                      setDraftArrow(null);
                      setDraftFreehand([]);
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
                    setMarkupTool('select');
                    setDraftRect(null);
                    setPendingMarkup(null);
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
              label={`Panel (${detail?.annotations.length ?? 0})`}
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
          {markupOpen && (
            <div
              {...stylex.props(styles.markupPalette)}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div {...stylex.props(styles.markupRow)}>
                <PraxisText size="xs" weight="semibold">
                  Markup
                </PraxisText>
                <PraxisButton
                  label="Select"
                  variant={markupTool === 'select' ? 'primary' : 'ghost'}
                  icon={<MousePointer2 size={12} />}
                  onClick={() => chooseMarkupTool('select')}
                />
                <PraxisButton
                  label="Pin"
                  variant={markupTool === 'pin' ? 'primary' : 'ghost'}
                  icon={<MapPin size={12} />}
                  onClick={() => chooseMarkupTool('pin')}
                />
                <PraxisButton
                  label="Note"
                  variant={markupTool === 'note' ? 'primary' : 'ghost'}
                  icon={<StickyNote size={12} />}
                  onClick={() => chooseMarkupTool('note')}
                />
                <PraxisButton
                  label="Rectangle"
                  variant={markupTool === 'rectangle' ? 'primary' : 'ghost'}
                  icon={<Square size={12} />}
                  onClick={() => chooseMarkupTool('rectangle')}
                />
                <PraxisButton
                  label="Ellipse"
                  variant={markupTool === 'ellipse' ? 'primary' : 'ghost'}
                  icon={<Circle size={12} />}
                  onClick={() => chooseMarkupTool('ellipse')}
                />
                <PraxisButton
                  label="Arrow"
                  variant={markupTool === 'arrow' ? 'primary' : 'ghost'}
                  icon={<ArrowUpRight size={12} />}
                  onClick={() => chooseMarkupTool('arrow')}
                />
                <PraxisButton
                  label="Freehand"
                  variant={markupTool === 'freehand' ? 'primary' : 'ghost'}
                  icon={<Pencil size={12} />}
                  onClick={() => chooseMarkupTool('freehand')}
                />
                <PraxisButton
                  label="Text"
                  variant={markupTool === 'text' ? 'primary' : 'ghost'}
                  icon={<Type size={12} />}
                  onClick={() => chooseMarkupTool('text')}
                />
              </div>
              <div {...stylex.props(styles.markupRow)}>
                <PraxisText size="xs" color="secondary">
                  Color
                </PraxisText>
                <input
                  type="color"
                  value={markupColor}
                  aria-label="Markup color"
                  onChange={(event) => setMarkupColor(event.target.value)}
                  style={{ width: 32, height: 24, borderRadius: 4, padding: 0, border: 0 }}
                />
                <PraxisText size="xs" color="secondary">
                  Opacity
                </PraxisText>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={markupOpacity}
                  aria-label="Markup opacity"
                  onChange={(event) => setMarkupOpacity(Number(event.target.value))}
                  style={{ width: 76 }}
                />
                <PraxisText size="xs" color="secondary">
                  Stroke
                </PraxisText>
                <input
                  type="number"
                  min={1}
                  max={40}
                  value={markupStrokeWidth}
                  aria-label="Markup stroke width"
                  onChange={(event) =>
                    setMarkupStrokeWidth(
                      Math.max(1, Math.min(40, Number(event.target.value) || 1)),
                    )
                  }
                  style={{ width: 46 }}
                />
                <PraxisText size="xs" color="secondary">
                  Font
                </PraxisText>
                <input
                  type="number"
                  min={8}
                  max={96}
                  value={markupFontSize}
                  aria-label="Markup font size"
                  onChange={(event) =>
                    setMarkupFontSize(
                      Math.max(8, Math.min(96, Number(event.target.value) || 18)),
                    )
                  }
                  style={{ width: 46 }}
                />
                {selectedAnnotation && (
                  <PraxisButton
                    label="Apply style"
                    variant="secondary"
                    onClick={() => void applyCurrentStyleToSelected()}
                  />
                )}
                <PraxisIconButton
                  size="sm"
                  icon={<Undo2 size={13} />}
                  ariaLabel="Undo markup change"
                  isDisabled={markupUndoStack.length === 0}
                  onClick={() => void undoMarkup()}
                />
                <PraxisIconButton
                  size="sm"
                  icon={<Redo2 size={13} />}
                  ariaLabel="Redo markup change"
                  isDisabled={markupRedoStack.length === 0}
                  onClick={() => void redoMarkup()}
                />
              </div>
            </div>
          )}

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
                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: annotateMode || selectionMode ? 'none' : 'auto',
                  }}
                >
                  <OfflineAssetViewer detail={detail} onToast={(m) => addToast(m, 'info')} />
                </div>
              )
            ) : (
              <PraxisText size="sm" color="secondary">
                Loading full asset...
              </PraxisText>
            )}

            {detail && !croppedPreview && (annotateMode || selectionMode) && (
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 6,
                  pointerEvents: 'auto',
                  cursor: 'crosshair',
                }}
              />
            )}

            {!croppedPreview && shapeAnnotations.length > 0 && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  zIndex: 7,
                  pointerEvents: 'none',
                  overflow: 'visible',
                }}
              >
                <defs>
                  {shapeAnnotations
                    .filter((annotation) => annotation.kind === 'arrow')
                    .map((annotation) => (
                      <marker
                        key={annotation.id}
                        id={`markup-arrow-${annotation.id}`}
                        markerWidth="4"
                        markerHeight="4"
                        refX="3.5"
                        refY="2"
                        orient="auto"
                        markerUnits="userSpaceOnUse"
                      >
                        <path
                          d="M0,0 L4,2 L0,4 z"
                          fill={annotationStyle(annotation).color}
                        />
                      </marker>
                    ))}
                </defs>
                {shapeAnnotations.map((annotation) => {
                  const style = annotationStyle(annotation);
                  const selected = annotation.id === selectedAnnotationId;
                  const interactive = markupTool === 'select';
                  const geometry = annotation.geometry;
                  const x = annotationNumber(geometry.x) * 100;
                  const y = annotationNumber(geometry.y) * 100;
                  const w = annotationNumber(geometry.w) * 100;
                  const h = annotationNumber(geometry.h) * 100;
                  const shared = {
                    stroke: style.color,
                    strokeWidth: style.strokeWidth,
                    vectorEffect: 'non-scaling-stroke' as const,
                    style: {
                      pointerEvents: interactive ? ('auto' as const) : ('none' as const),
                      cursor: interactive ? 'pointer' : undefined,
                      filter: selected ? 'drop-shadow(0 0 2px #fff)' : undefined,
                    },
                    onPointerDown: interactive
                      ? (event: React.PointerEvent<SVGElement>) => {
                          event.stopPropagation();
                          selectMarkupAnnotation(annotation);
                        }
                      : undefined,
                  };
                  if (annotation.kind === 'rectangle' || annotation.kind === 'region_note') {
                    return (
                      <rect
                        key={annotation.id}
                        x={x}
                        y={y}
                        width={Math.max(0, w)}
                        height={Math.max(0, h)}
                        fill={style.color}
                        fillOpacity={annotation.kind === 'region_note' ? 0.16 : 0.08}
                        opacity={style.opacity}
                        {...shared}
                      />
                    );
                  }
                  if (annotation.kind === 'ellipse') {
                    return (
                      <ellipse
                        key={annotation.id}
                        cx={x + Math.max(0, w) / 2}
                        cy={y + Math.max(0, h) / 2}
                        rx={Math.max(0, w) / 2}
                        ry={Math.max(0, h) / 2}
                        fill={style.color}
                        fillOpacity={0.08}
                        opacity={style.opacity}
                        {...shared}
                      />
                    );
                  }
                  if (annotation.kind === 'arrow') {
                    return (
                      <line
                        key={annotation.id}
                        x1={annotationNumber(geometry.x1) * 100}
                        y1={annotationNumber(geometry.y1) * 100}
                        x2={annotationNumber(geometry.x2) * 100}
                        y2={annotationNumber(geometry.y2) * 100}
                        markerEnd={`url(#markup-arrow-${annotation.id})`}
                        strokeLinecap="round"
                        opacity={style.opacity}
                        {...shared}
                      />
                    );
                  }
                  const points = Array.isArray(geometry.points)
                    ? (geometry.points as Array<Record<string, unknown>>)
                    : [];
                  return (
                    <polyline
                      key={annotation.id}
                      points={points
                        .map(
                          (point) =>
                            `${annotationNumber(point.x) * 100},${annotationNumber(point.y) * 100}`,
                        )
                        .join(' ')}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity={style.opacity}
                      {...shared}
                    />
                  );
                })}
              </svg>
            )}

            {!croppedPreview &&
              labelAnnotations.map((annotation) => {
                const style = annotationStyle(annotation);
                const selected = annotation.id === selectedAnnotationId;
                const interactive = markupTool === 'select';
                const geometry = annotation.geometry;
                const x = annotationNumber(geometry.x, 0.5) * 100;
                const y = annotationNumber(geometry.y, 0.5) * 100;
                const select = interactive
                  ? (event: React.PointerEvent<HTMLDivElement>) => {
                      event.stopPropagation();
                      selectMarkupAnnotation(annotation);
                    }
                  : undefined;
                if (annotation.kind === 'pin') {
                  return (
                    <React.Fragment key={annotation.id}>
                      <div
                        {...stylex.props(styles.annotationPinDot)}
                        style={{
                          left: `${x}%`,
                          top: `${y}%`,
                          backgroundColor: style.color,
                          pointerEvents: interactive ? 'auto' : 'none',
                          outline: selected ? '2px solid #fff' : undefined,
                        }}
                        onPointerDown={select}
                      />
                      {annotation.text && (
                        <div
                          {...stylex.props(styles.annotationNote)}
                          style={{
                            left: `${x}%`,
                            top: `${y}%`,
                            transform: 'translate(10px, 8px)',
                            borderColor: style.color,
                            opacity: style.opacity,
                            pointerEvents: interactive ? 'auto' : 'none',
                            outline: selected ? '1px solid #fff' : undefined,
                          }}
                          onPointerDown={select}
                        >
                          {annotation.text}
                        </div>
                      )}
                    </React.Fragment>
                  );
                }
                if (annotation.kind === 'note' || annotation.kind === 'region_note') {
                  return (
                    <div
                      key={annotation.id}
                      {...stylex.props(styles.annotationNote)}
                      style={{
                        left: `${x}%`,
                        top: `${y}%`,
                        transform:
                          annotation.kind === 'region_note'
                            ? 'translate(4px, 4px)'
                            : 'translate(8px, 8px)',
                        borderColor: style.color,
                        opacity: style.opacity,
                        pointerEvents: interactive ? 'auto' : 'none',
                        outline: selected ? '1px solid #fff' : undefined,
                      }}
                      onPointerDown={select}
                    >
                      {annotation.text}
                    </div>
                  );
                }
                return (
                  <div
                    key={annotation.id}
                    style={{
                      position: 'absolute',
                      left: `${x}%`,
                      top: `${y}%`,
                      zIndex: 8,
                      maxWidth: '260px',
                      color: style.color,
                      opacity: style.opacity,
                      fontSize: `${style.fontSize}px`,
                      fontWeight: 600,
                      lineHeight: 1.25,
                      textShadow: '0 1px 3px rgba(0,0,0,0.65)',
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'anywhere',
                      pointerEvents: interactive ? 'auto' : 'none',
                      cursor: interactive ? 'pointer' : undefined,
                      outline: selected ? '1px solid #fff' : undefined,
                      outlineOffset: 2,
                    }}
                    onPointerDown={select}
                  >
                    {annotation.text || 'Text'}
                  </div>
                );
              })}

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

            {!croppedPreview && draftRect && (
              <div
                {...stylex.props(styles.draftBox)}
                style={{
                  left: `${draftRect.x * 100}%`,
                  top: `${draftRect.y * 100}%`,
                  width: `${draftRect.w * 100}%`,
                  height: `${draftRect.h * 100}%`,
                }}
              />
            )}

            {!croppedPreview && (draftArrow || draftFreehand.length > 0) && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  zIndex: 10,
                  pointerEvents: 'none',
                  overflow: 'visible',
                }}
              >
                {draftArrow && (
                  <line
                    x1={draftArrow.x1 * 100}
                    y1={draftArrow.y1 * 100}
                    x2={draftArrow.x2 * 100}
                    y2={draftArrow.y2 * 100}
                    stroke={markupColor}
                    strokeWidth={markupStrokeWidth}
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                  />
                )}
                {draftFreehand.length > 0 && (
                  <polyline
                    points={draftFreehand
                      .map((point) => `${point.x * 100},${point.y * 100}`)
                      .join(' ')}
                    fill="none"
                    stroke={markupColor}
                    strokeWidth={markupStrokeWidth}
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
              </svg>
            )}

            {!croppedPreview && pendingMarkup && (
              <div
                style={{
                  position: 'absolute',
                  left: `${pendingMarkup.geometry.x * 100}%`,
                  top: `${pendingMarkup.geometry.y * 100}%`,
                  width: 12,
                  height: 12,
                  borderRadius: '999px',
                  backgroundColor: markupColor,
                  transform: 'translate(-50%, -50%)',
                  zIndex: 12,
                  pointerEvents: 'none',
                  boxShadow: '0 0 0 2px rgba(0,0,0,0.55)',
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
                      const run = async () => {
                        const canvas = selectionToCanvas();
                        if (!canvas) return;
                        let dataUrl: string | null = null;
                        try {
                          dataUrl = canvas.toDataURL('image/png');
                        } catch {
                          // Tainted canvas fallback: re-draw from fetched blob URL for same-origin crop.
                          if (detail) {
                            const assetUrl = vaultTransport.resolveAssetUrl(detail.id);
                            const resp = await fetch(assetUrl);
                            const blob = await resp.blob();
                            const objUrl = URL.createObjectURL(blob);
                            try {
                              const img = new Image();
                              await new Promise<void>((resolve, reject) => {
                                img.onload = () => resolve();
                                img.onerror = () => reject(new Error('image reload failed'));
                                img.src = objUrl;
                              });
                              const c2 = document.createElement('canvas');
                              c2.width = Math.max(1, Math.round(selectionRect.w * img.naturalWidth));
                              c2.height = Math.max(1, Math.round(selectionRect.h * img.naturalHeight));
                              const ctx2 = c2.getContext('2d');
                              if (ctx2) {
                                ctx2.drawImage(
                                  img,
                                  Math.round(selectionRect.x * img.naturalWidth),
                                  Math.round(selectionRect.y * img.naturalHeight),
                                  c2.width,
                                  c2.height,
                                  0,
                                  0,
                                  c2.width,
                                  c2.height,
                                );
                                dataUrl = c2.toDataURL('image/png');
                              }
                            } finally {
                              URL.revokeObjectURL(objUrl);
                            }
                          }
                        }
                        if (!dataUrl) {
                          addToast('Could not capture selected region for similarity search', 'error');
                          return;
                        }
                        await useVaultStore.getState().runReverseImageSearch({
                          imageBase64: dataUrl,
                          label: detail ? `${detail.title} (region)` : 'Cropped Region',
                          mode: 'all',
                        });
                        closeLightbox();
                      };
                      void run().catch((err: unknown) =>
                        addToast(err instanceof Error ? err.message : String(err), 'error'),
                      );
                    }}
                  />
                  <PraxisButton
                    label="Region Note"
                    variant="secondary"
                    icon={<Pencil size={12} />}
                    onClick={() => {
                      setPendingMarkup({
                        kind: 'region_note',
                        geometry: {
                          x: selectionRect.x,
                          y: selectionRect.y,
                          w: selectionRect.w,
                          h: selectionRect.h,
                        },
                      });
                      setPendingMarkupText('');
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
              <PraxisButton label={`Annotations (${detail.annotations.length})`} variant="primary" onClick={() => setRailTab('annotations')} />
              <PraxisButton label="Inspector" variant="ghost" onClick={() => setRailTab('inspector')} />
            </div>
            <PraxisText size="sm" weight="semibold">
              Markup Annotations ({annotations.length})
            </PraxisText>
            <PraxisText type="supporting" size="xs">
              Open Markup, choose a tool, then click or drag on the asset. Select an overlay or
              list item to edit it.
            </PraxisText>

            {pendingMarkup && (
              <PraxisSurface variant="elevated" padding="sm">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <PraxisText size="xs" weight="semibold">
                    New {pendingMarkup.kind.replace('_', ' ')} annotation
                  </PraxisText>
                  <PraxisTextInput
                    value={pendingMarkupText}
                    onChange={setPendingMarkupText}
                    onEnter={() => void submitPendingMarkup()}
                    placeholder="Type annotation text..."
                    ariaLabel="New annotation text"
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                    <PraxisButton
                      label="Cancel"
                      variant="ghost"
                      onClick={() => {
                        setPendingMarkup(null);
                        setPendingMarkupText('');
                      }}
                    />
                    <PraxisButton
                      label="Add"
                      variant="primary"
                      onClick={() => void submitPendingMarkup()}
                    />
                  </div>
                </div>
              </PraxisSurface>
            )}

            {annotations.length === 0 && (
              <PraxisText size="xs" color="secondary">
                No annotations yet.
              </PraxisText>
            )}

            {annotations.map((annotation, idx) => {
              const selected = annotation.id === selectedAnnotationId;
              const temporal =
                annotation.time_start_ms != null || annotation.time_end_ms != null;
              return (
                <PraxisSurface
                  key={annotation.id}
                  variant={selected ? 'elevated' : 'panel'}
                  padding="sm"
                >
                  <div {...stylex.props(sharedStyles.rowBetween)}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        flexWrap: 'wrap',
                      }}
                    >
                      <PraxisBadge
                        label={`${idx + 1} · ${annotation.kind.replace('_', ' ')}`}
                        variant={selected ? 'info' : 'warning'}
                      />
                      {temporal && (
                        <PraxisBadge
                          label={`${formatAnnotationMs(annotation.time_start_ms ?? 0)} → ${
                            annotation.time_end_ms != null
                              ? formatAnnotationMs(annotation.time_end_ms)
                              : 'point'
                          }`}
                          variant="neutral"
                        />
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <PraxisButton
                        label={selected ? 'Selected' : 'Edit'}
                        variant="ghost"
                        onClick={() => selectMarkupAnnotation(annotation)}
                      />
                      <PraxisIconButton
                        size="sm"
                        variant="ghost"
                        icon={<Trash2 size={12} />}
                        ariaLabel={`Delete ${annotation.kind} annotation`}
                        onClick={() => void deleteMarkupAnnotation(annotation)}
                      />
                    </div>
                  </div>
                  {selected ? (
                    <>
                      <div
                        style={{
                          marginTop: 6,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <PraxisTextInput
                          value={annotationEditText}
                          onChange={setAnnotationEditText}
                          onEnter={() => void saveSelectedAnnotationText()}
                          placeholder="Annotation text..."
                          ariaLabel="Edit annotation text"
                        />
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <PraxisButton
                            label="Save text"
                            variant="secondary"
                            onClick={() => void saveSelectedAnnotationText()}
                          />
                        </div>
                      </div>
                      {(isTimelineMedia || temporal) && (
                        <div
                          style={{
                            marginTop: 6,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <PraxisText size="xs" weight="semibold">
                            Temporal range
                          </PraxisText>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            <input
                              type="number"
                              min={0}
                              value={annotationStartDraft}
                              onChange={(event) => setAnnotationStartDraft(event.target.value)}
                              aria-label="Annotation start milliseconds"
                              placeholder="start ms"
                              style={{ width: 84 }}
                            />
                            <PraxisText size="xs" color="secondary">
                              →
                            </PraxisText>
                            <input
                              type="number"
                              min={0}
                              value={annotationEndDraft}
                              onChange={(event) => setAnnotationEndDraft(event.target.value)}
                              aria-label="Annotation end milliseconds"
                              placeholder="end ms"
                              style={{ width: 84 }}
                            />
                          </div>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {isTimelineMedia && (
                              <PraxisButton
                                label="Start at playhead"
                                variant="ghost"
                                onClick={() => setAnnotationStartDraft(String(liveMediaMs))}
                              />
                            )}
                            {isTimelineMedia && (
                              <PraxisButton
                                label="End at playhead"
                                variant="ghost"
                                onClick={() => setAnnotationEndDraft(String(liveMediaMs))}
                              />
                            )}
                            <PraxisButton
                              label="Save range"
                              variant="secondary"
                              onClick={() => {
                                const start = Number(annotationStartDraft);
                                if (annotationStartDraft.trim() === '' || !Number.isFinite(start)) {
                                  addToast('Enter a start time before saving the range', 'error');
                                  return;
                                }
                                const end =
                                  annotationEndDraft.trim() === ''
                                    ? null
                                    : Number(annotationEndDraft);
                                if (end !== null && !Number.isFinite(end)) {
                                  addToast('Enter a valid end time or leave it empty', 'error');
                                  return;
                                }
                                void saveSelectedAnnotationRange(start, end);
                              }}
                            />
                            <PraxisButton
                              label="Clear end"
                              variant="ghost"
                              onClick={() => {
                                setAnnotationEndDraft('');
                                const start = Number(annotationStartDraft);
                                if (Number.isFinite(start)) {
                                  void saveSelectedAnnotationRange(start, null);
                                }
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div style={{ marginTop: 6 }}>
                      {annotation.text ? (
                        <PraxisText size="sm">{annotation.text}</PraxisText>
                      ) : (
                        <PraxisText size="xs" color="secondary">
                          No label
                        </PraxisText>
                      )}
                    </div>
                  )}
                </PraxisSurface>
              );
            })}
          </div>
        )}
        {showRail && railTab === 'inspector' && detail && (
          <div {...stylex.props(styles.commentsSide)}>
            <div style={{ display: 'flex', gap: 6 }}>
              <PraxisButton label={`Annotations (${detail.annotations.length})`} variant="ghost" onClick={() => setRailTab('annotations')} />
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

      {detail && lightboxSeq && lightboxSeq.items.length > 1 && (
        <SequenceStepperDock
          sequence={lightboxSeq}
          currentEntryId={detail.id}
          sourcePeer={activeSourcePeer}
          onJump={(id) => openLightbox(id)}
          hasTimelineBar={Boolean(showTimeline || isTimelineMedia)}
        />
      )}

      {detail && (showTimeline || isTimelineMedia) && (
          <TimelineAnnotationBar
            durationMs={liveMediaDurationMs || detail.duration_ms || 60_000}
            liveCurrentMs={liveMediaMs}
            annotations={annotations}
            onAdd={async (payload) => {
              await createMarkupAnnotation({
                kind: 'note',
                text: payload.text,
                geometry: { x: 0.5, y: 0.5 },
                time_start_ms: payload.time_start_ms,
                time_end_ms: payload.time_end_ms ?? null,
                frame_index: payload.frame_index ?? null,
                fps: payload.fps ?? null,
              });
            }}
            onUpdateRange={async (annotationId, startMs, endMs) => {
              const annotation = annotations.find((item) => item.id === annotationId);
              if (!annotation) return;
              await updateMarkupAnnotation(annotation, {
                time_start_ms: startMs,
                ...(endMs === null
                  ? { clear_time_end: true }
                  : { time_end_ms: endMs, clear_time_end: false }),
              });
            }}
            onDelete={async (annotationId) => {
              const annotation = annotations.find((item) => item.id === annotationId);
              if (annotation) await deleteMarkupAnnotation(annotation);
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
