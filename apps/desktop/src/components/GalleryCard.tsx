import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  AlertTriangle,
  Box,
  Check,
  Copy,
  FileCode,
  FileText,
  Film,
  Globe,
  Layers,
  Music,
  Play,
  Search,
} from 'lucide-react';
import { PraxisBadge } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { isTauriRuntime, startPointerDrag } from '../dnd/dragDrop';
import { type ExtensionDisplayMode, useVaultStore } from '../store/vaultStore';
import { formatBytes } from '../styles/shared';
import { vaultTransport, type EntryCardDto } from '../transport';
import { type HoverPreviewAnchor, useAppPreferences } from '../store/preferencesStore';
import { useHoverPreviewStore } from '../store/hoverPreviewStore';
import { registerManagedMedia } from '../media/playbackCoordinator';

const styles = stylex.create({
  card: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    borderRadius: praxisVars.radiusControl,
    backgroundColor: praxisVars.surfacePanel,
    backgroundImage: praxisVars.panelGradient,
    boxShadow: praxisVars.panelShadow,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    overflow: 'hidden',
    contain: 'layout style',
    cursor: 'pointer',
    userSelect: 'none',
    transitionProperty: 'border-color, box-shadow',
    transitionDuration: '120ms',
    ':hover': {
      borderColor: praxisVars.borderStrong,
    },
  },
  cardSelected: {
    borderColor: praxisVars.accentPrimary,
    boxShadow: `0 0 0 2px ${praxisVars.accentSoft}`,
  },
  mediaBox: {
    position: 'relative',
    width: '100%',
    backgroundColor: praxisVars.surfaceInset,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  img: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
  },
  imgContain: {
    objectFit: 'contain',
  },
  belowExtRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: '20px',
    boxSizing: 'border-box',
    paddingInline: '8px',
    fontSize: '10px',
    fontWeight: 600,
    letterSpacing: '0.04em',
    color: praxisVars.textMuted,
    textTransform: 'uppercase',
    flexShrink: 0,
  },
  inlineExt: {
    marginLeft: '5px',
    fontSize: '10.5px',
    fontWeight: 500,
    color: praxisVars.textMuted,
  },
  placeholder: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    color: praxisVars.textMuted,
    padding: '12px',
    width: '100%',
    height: '100%',
    textAlign: 'center',
  },
  fontSpecimen: {
    fontSize: '36px',
    fontWeight: 700,
    lineHeight: 1,
    color: praxisVars.textPrimary,
    letterSpacing: '-0.02em',
  },
  docMiniBox: {
    width: '82%',
    height: '76%',
    borderRadius: '8px',
    backgroundColor: 'rgba(255, 255, 255, 0.035)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    textAlign: 'left',
  },
  docMiniLines: {
    display: 'flex',
    flexDirection: 'column',
    gap: '5px',
  },
  docLine: {
    height: '4px',
    borderRadius: '2px',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  audioWaveRow: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: '3px',
    height: '24px',
  },
  audioBar: {
    width: '3px',
    borderRadius: '2px',
    backgroundColor: praxisVars.accentPrimary,
    opacity: 0.72,
  },
  mediaProgressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '3px',
    backgroundColor: 'rgba(5, 8, 12, 0.46)',
    pointerEvents: 'none',
  },
  mediaProgressFill: {
    height: '100%',
    backgroundColor: praxisVars.accentPrimary,
    pointerEvents: 'none',
  },
  modelViewer: {
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    backgroundColor: 'transparent',
  },
  colorHero: {
    position: 'relative',
    width: '100%',
    height: '100%',
  },
  colorHexChip: {
    position: 'absolute',
    left: '8px',
    bottom: '8px',
    paddingInline: '6px',
    paddingBlock: '3px',
    borderRadius: '5px',
    backgroundColor: 'rgba(5, 8, 12, 0.72)',
    color: '#ffffff',
    fontSize: '10px',
    fontFamily: praxisVars.fontMono,
    pointerEvents: 'none',
  },
  colorCopyBtn: {
    position: 'absolute',
    right: '7px',
    bottom: '7px',
    width: '24px',
    height: '24px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    backgroundColor: 'rgba(5, 8, 12, 0.72)',
    color: '#ffffff',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  swatchStrip: {
    display: 'flex',
    width: '100%',
    height: '100%',
  },
  swatchSlice: {
    flex: 1,
    height: '100%',
  },
  badgeTopLeft: {
    position: 'absolute',
    top: '6px',
    left: '6px',
    display: 'inline-flex',
    gap: '4px',
  },
  badgeTopRight: {
    position: 'absolute',
    top: '6px',
    right: '6px',
  },
  modelBadge: {
    position: 'absolute',
    top: '6px',
    left: '6px',
  },
  playPill: {
    position: 'absolute',
    bottom: '8px',
    right: '8px',
    width: '26px',
    height: '26px',
    borderRadius: '999px',
    backgroundColor: 'rgba(10, 12, 16, 0.78)',
    border: '1px solid rgba(255, 255, 255, 0.16)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#ffffff',
    pointerEvents: 'none',
  },
  previewHint: {
    position: 'absolute',
    right: '8px',
    bottom: '8px',
    width: '26px',
    height: '26px',
    borderRadius: '7px',
    backgroundColor: 'rgba(10, 12, 16, 0.82)',
    border: '1px solid rgba(255, 255, 255, 0.18)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#e5e7eb',
    pointerEvents: 'none',
  },
  footer: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    gap: '3px',
    padding: '6px 8px',
    boxSizing: 'border-box',
    minWidth: 0,
    flexShrink: 0,
  },
  title: {
    fontSize: '12px',
    fontWeight: 500,
    lineHeight: '16px',
    color: praxisVars.textPrimary,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  metaRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    fontSize: '10.5px',
    lineHeight: '14px',
    fontFamily: praxisVars.fontMono,
    color: praxisVars.textMuted,
  },
  dotsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '3px',
  },
  dot: {
    width: '7px',
    height: '7px',
    borderRadius: '9999px',
  },
  listRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    width: '100%',
    height: '44px',
    paddingInline: '10px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfacePanel,
    backgroundImage: praxisVars.panelGradient,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    cursor: 'pointer',
    userSelect: 'none',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
    },
  },
  listThumb: {
    width: '30px',
    height: '30px',
    borderRadius: praxisVars.radiusInner,
    overflow: 'hidden',
    backgroundColor: praxisVars.surfaceInset,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export const THUMBNAILABLE_EXTS = new Set([
  'png',
  'apng',
  'jpg',
  'jpeg',
  'webp',
  'avif',
  'gif',
  'bmp',
  'ico',
  'tiff',
  'tif',
  'psd',
  'psb',
  'afphoto',
  'afdesign',
  'afpub',
  'af',
  'ai',
  'pdf',
  'svg',
  'fig',
  'mp4',
  'webm',
  'mov',
  'mkv',
  'avi',
  'ogv',
]);

const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
const MODEL_VIEWER_EXTS = new Set(['glb', 'gltf']);
const THREE_D_EXTS = new Set(['glb', 'gltf', 'obj', 'fbx']);
const ANIMATED_IMAGE_EXTS = new Set(['gif', 'apng', 'webp', 'svg']);
const HOVER_IMAGE_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'bmp',
  'ico',
  'svg',
  'gif',
  'apng',
  'avif',
]);
const AUDIO_BARS = [8, 16, 12, 22, 14, 19, 10, 15, 9, 18, 11, 20, 13, 17, 8, 22, 10, 15];
const FONT_EXTS = new Set(['ttf', 'otf', 'woff', 'woff2']);
const DOC_CODE_EXTS = new Set([
  'txt',
  'md',
  'json',
  'ts',
  'tsx',
  'js',
  'mjs',
  'rs',
  'css',
  'html',
  'htm',
  'yaml',
  'yml',
  'toml',
  'sql',
  'py',
  'xml',
  'csv',
  'log',
  'ini',
  'docx',
  'rtf',
]);

function FallbackIcon({ ext }: { ext: string }) {
  if (VIDEO_EXTS.has(ext)) return <Film size={22} />;
  if (['mp3', 'wav', 'ogg', 'flac', 'm4a'].includes(ext)) return <Music size={22} />;
  if (['glb', 'gltf', 'obj', 'stl', 'fbx'].includes(ext)) return <Box size={22} />;
  if (ext === 'url') return <Globe size={22} />;
  if (['afphoto', 'afdesign', 'afpub', 'af', 'ai', 'psd', 'psb'].includes(ext)) {
    return <Layers size={22} />;
  }
  if (['md', 'txt', 'pdf', 'rtf', 'docx'].includes(ext)) return <FileText size={22} />;
  return <FileCode size={22} />;
}

export interface GalleryCardProps {
  card: EntryCardDto;
  index: number;
  selected: boolean;
  mode: 'grid' | 'landscape' | 'waterfall' | 'list' | 'justified' | 'river';
  boxHeight?: number;
  showName: boolean;
  extensionDisplay: ExtensionDisplayMode;
  onSelect: (entryId: number, index: number, e: React.MouseEvent) => void;
  onDoubleClick?: (entryId: number) => void;
  onContextMenu: (entryId: number, e: React.MouseEvent) => void;
}

function isPointInAnchorCell(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  anchor: HoverPreviewAnchor,
): boolean {
  const rx = (clientX - rect.left) / Math.max(1, rect.width);
  const ry = (clientY - rect.top) / Math.max(1, rect.height);
  if (rx < 0 || rx > 1 || ry < 0 || ry > 1) return false;
  const col = rx < 1 / 3 ? 'left' : rx > 2 / 3 ? 'right' : 'center';
  const row = ry < 1 / 3 ? 'top' : ry > 2 / 3 ? 'bottom' : 'middle';
  const expectedCol = anchor.endsWith('left') ? 'left' : anchor.endsWith('right') ? 'right' : 'center';
  const expectedRow = anchor.startsWith('top') ? 'top' : anchor.startsWith('bottom') ? 'bottom' : 'middle';
  return col === expectedCol && row === expectedRow;
}

export const GalleryCard = React.memo<GalleryCardProps>(
  ({
    card,
    index,
    selected,
    mode,
    boxHeight,
    showName,
    extensionDisplay,
    onSelect,
    onDoubleClick,
    onContextMenu,
  }) => {
    const ext = card.ext.toLowerCase();
    const hoverPreviewMode = useAppPreferences((state) => state.preferences.hoverPreviewMode);
    const hoverPreviewAnchor = useAppPreferences((state) => state.preferences.hoverPreviewAnchor);
    const lightboxOpen = useVaultStore((state) => state.lightboxEntryId !== null);
    const activeMediaId = useHoverPreviewStore((state) => state.activeMediaId);
    const setActiveMediaId = useHoverPreviewStore((state) => state.setActiveMediaId);
    const [hoverActive, setHoverActive] = useState(false);
    const [imgFailed, setImgFailed] = useState(false);
    const [imgRetry, setImgRetry] = useState(0);
    const retryTimerRef = useRef<number | null>(null);
    const [videoHover, setVideoHover] = useState(false);
    const [audioHover, setAudioHover] = useState(false);
    const [textSnippet, setTextSnippet] = useState<string | null>(null);
    const [animatedHover, setAnimatedHover] = useState(false);
    const [modelHover, setModelHover] = useState(false);
    const [modelReady, setModelReady] = useState(false);
    const [mediaProgress, setMediaProgress] = useState(0);
    const [colorCopied, setColorCopied] = useState(false);
    const hoverVideoRef = useRef<HTMLVideoElement>(null);
    const hoverAudioRef = useRef<HTMLAudioElement>(null);
    const modelViewerRef = useRef<HTMLElement | null>(null);
    const copyTimerRef = useRef<number | null>(null);

    useEffect(() => {
      const video = hoverVideoRef.current;
      if (!video || !videoHover) return;
      return registerManagedMedia(`gallery-video:${card.id}`, 'gallery-hover', card.id, video);
    }, [card.id, videoHover]);

    useEffect(() => {
      const audio = hoverAudioRef.current;
      if (!audio || !audioHover) return;
      return registerManagedMedia(`gallery-audio:${card.id}`, 'gallery-hover', card.id, audio);
    }, [card.id, audioHover]);

    useEffect(() => {
      setImgFailed(false);
      setImgRetry(0);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      setVideoHover(false);
      setAudioHover(false);
      setAnimatedHover(false);
      setModelHover(false);
      setMediaProgress(0);
      setColorCopied(false);
      setHoverActive(false);
    }, [card.id, card.thumb_key]);

    // Stop/mute preview media immediately whenever Lightbox opens or another card plays.
    useEffect(() => {
      if (lightboxOpen || (activeMediaId !== null && activeMediaId !== card.id)) {
        if (audioHover) setAudioHover(false);
        if (videoHover) setVideoHover(false);
        const audio = hoverAudioRef.current;
        if (audio) {
          audio.pause();
          audio.muted = true;
          audio.currentTime = 0;
        }
        const video = hoverVideoRef.current;
        if (video) {
          video.pause();
          video.muted = true;
          video.currentTime = 0;
        }
      }
    }, [lightboxOpen, activeMediaId, card.id, audioHover, videoHover]);

    useEffect(() => {
      if (videoHover && !lightboxOpen) {
        setActiveMediaId(card.id);
      } else if (!audioHover && useHoverPreviewStore.getState().activeMediaId === card.id) {
        setActiveMediaId(null);
      }
    }, [videoHover, audioHover, lightboxOpen, card.id, setActiveMediaId]);

    useEffect(() => {
      const audio = hoverAudioRef.current;
      if (!audio) return;
      if (audioHover && !lightboxOpen) {
        setActiveMediaId(card.id);
        audio.muted = false;
        audio.currentTime = 0;
        const playPromise = audio.play();
        if (playPromise) void playPromise.catch(() => {});
      } else {
        audio.pause();
        audio.muted = true;
        audio.currentTime = 0;
        setMediaProgress(0);
        if (useHoverPreviewStore.getState().activeMediaId === card.id) {
          setActiveMediaId(null);
        }
      }
    }, [audioHover, lightboxOpen, card.id, setActiveMediaId]);

    useEffect(() => {
      if (!DOC_CODE_EXTS.has(ext) || textSnippet !== null) return;
      let alive = true;
      const url = vaultTransport.resolveAssetUrl(card.id);
      void fetch(url, { headers: { Range: 'bytes=0-1200' } })
        .then((r) => (r.ok ? r.text() : ''))
        .then((raw) => {
          if (alive) setTextSnippet(raw.slice(0, 600));
        })
        .catch(() => {
          if (alive) setTextSnippet('');
        });
      return () => {
        alive = false;
      };
    }, [ext, card.id, textSnippet]);

    useEffect(() => {
      if (!modelHover || modelReady) return;
      let alive = true;
      const load = async () => {
        try {
          if (typeof customElements !== 'undefined' && !customElements.get('model-viewer')) {
            await import('@google/model-viewer');
          }
          if (alive) setModelReady(true);
        } catch {
          // keep the lightweight placeholder if the 3D viewer cannot load
        }
      };
      void load();
      return () => {
        alive = false;
      };
    }, [modelHover, modelReady]);

    useEffect(
      () => () => {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
        }
      },
      [],
    );

    const handleThumbError = () => {
      if (imgRetry < 3) {
        const delay = imgRetry === 0 ? 1500 : imgRetry === 1 ? 4000 : 8000;
        if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          setImgRetry((n) => n + 1);
          setImgFailed(false);
        }, delay);
      } else {
        setImgFailed(true);
      }
    };

    const isVideo = VIDEO_EXTS.has(ext);
    const isAudio = AUDIO_EXTS.has(ext);
    const isModel = THREE_D_EXTS.has(ext);
    const isModelViewer = MODEL_VIEWER_EXTS.has(ext);
    const isAnimatedRaster = ANIMATED_IMAGE_EXTS.has(ext) && card.is_animated;
    const isFont = FONT_EXTS.has(ext);
    const isDocCode = DOC_CODE_EXTS.has(ext);
    const isColour = ext === 'colour';
    const isAvif = ext === 'avif';
    const isHoverImage = HOVER_IMAGE_EXTS.has(ext);
    const isHoverUrl = ext === 'url';
    const canHoverPreview = isHoverImage || isHoverUrl;
    const hasRaster = THUMBNAILABLE_EXTS.has(ext) && !imgFailed;
    const thumbCacheKey = imgRetry > 0 ? `${card.thumb_key}_r${imgRetry}` : card.thumb_key;
    const thumbUrl = vaultTransport.resolveThumbUrl(card.id, thumbCacheKey);
    const assetUrl = vaultTransport.resolveAssetUrl(card.id);
    const isSingleColor = isColour && card.top_colors.length === 1;

    const getDraggedIds = () => {
      const currentSelected = useVaultStore.getState().selectedIds;
      return selected && currentSelected.length > 0 ? currentSelected : [card.id];
    };
    const htmlDragEnabled = !isTauriRuntime();
    const imageSx =
      mode === 'river'
        ? stylex.props(styles.img, styles.imgContain)
        : stylex.props(styles.img);

    const handleDragStart = (e: React.DragEvent) => {
      e.dataTransfer.setData('application/x-vvault-entries', JSON.stringify(getDraggedIds()));
      e.dataTransfer.effectAllowed = 'copyMove';
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      startPointerDrag(e, {
        kind: 'entries',
        ids: getDraggedIds(),
        thumbUrl,
        title: card.title,
      });
    };

    const handleMediaMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!isVideo && !isAudio && !isModel) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      if (isVideo && hoverVideoRef.current) {
        const duration = hoverVideoRef.current.duration;
        if (Number.isFinite(duration) && duration > 0) {
          hoverVideoRef.current.currentTime = duration * pct;
          setMediaProgress(pct);
        }
        return;
      }
      if (isAudio && hoverAudioRef.current) {
        const duration = hoverAudioRef.current.duration;
        if (Number.isFinite(duration) && duration > 0) {
          hoverAudioRef.current.currentTime = duration * pct;
          setMediaProgress(pct);
        }
        return;
      }
      if (isModel && modelViewerRef.current) {
        const angle = pct * 360;
        (modelViewerRef.current as HTMLElement & { cameraOrbit?: string }).cameraOrbit = `${angle}deg 75deg auto`;
      }
    };

    const handleCopyColors = async (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(
          card.top_colors.length === 1 ? card.top_colors[0] : card.top_colors.join(', '),
        );
        setColorCopied(true);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setColorCopied(false), 1400);
      } catch {
        // clipboard unavailable
      }
    };

    const schedulePreviewOpen = (rect: DOMRect) => {
      useHoverPreviewStore.getState().scheduleOpen(card, {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      });
    };

    const cancelPreviewOpen = () => {
      useHoverPreviewStore.getState().cancelOpen();
    };

    const handlePreviewEnter = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!canHoverPreview) return;
      setHoverActive(true);
      if (hoverPreviewMode === 'off') return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (
        hoverPreviewMode === 'anchored' &&
        !isPointInAnchorCell(e.clientX, e.clientY, rect, hoverPreviewAnchor)
      ) {
        return;
      }
      schedulePreviewOpen(rect);
    };

    const handlePreviewMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!canHoverPreview || hoverPreviewMode !== 'anchored') return;
      const rect = e.currentTarget.getBoundingClientRect();
      const insideHotspot = isPointInAnchorCell(e.clientX, e.clientY, rect, hoverPreviewAnchor);
      if (insideHotspot) {
        schedulePreviewOpen(rect);
      } else {
        cancelPreviewOpen();
        useHoverPreviewStore.getState().scheduleClose(180);
      }
    };

    const handlePreviewLeave = () => {
      setHoverActive(false);
      cancelPreviewOpen();
      useHoverPreviewStore.getState().scheduleClose(180);
    };

    if (mode === 'list') {
      return (
        <div
          data-entry-id={card.id}
          draggable={htmlDragEnabled}
          onDragStart={handleDragStart}
          onPointerDown={handlePointerDown}
          onMouseEnter={handlePreviewEnter}
          onMouseMove={handlePreviewMove}
          onMouseLeave={handlePreviewLeave}
          onClick={(e) => onSelect(card.id, index, e)}
          onDoubleClick={() => onDoubleClick?.(card.id)}
          onContextMenu={(e) => onContextMenu(card.id, e)}
          {...stylex.props(styles.listRow, selected && styles.cardSelected)}
        >
          <div {...stylex.props(styles.listThumb)}>
            {isColour && card.top_colors.length > 0 ? (
              <div {...stylex.props(styles.swatchStrip)}>
                {card.top_colors.slice(0, 4).map((hex) => (
                  <div key={hex} style={{ backgroundColor: hex }} {...stylex.props(styles.swatchSlice)} />
                ))}
              </div>
            ) : hasRaster ? (
              <img
                src={thumbUrl}
                alt={card.title}
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={handleThumbError}
                {...imageSx}
              />
            ) : isVideo ? (
              <video
                src={`${vaultTransport.resolveAssetUrl(card.id)}#t=0.5`}
                muted
                playsInline
                preload="metadata"
                {...imageSx}
              />
            ) : isAvif ? (
              <img
                src={vaultTransport.resolveAssetUrl(card.id)}
                alt={card.title}
                loading="lazy"
                decoding="async"
                draggable={false}
                {...imageSx}
              />
            ) : (
              <FallbackIcon ext={ext} />
            )}
          </div>
          <span {...stylex.props(styles.title)} style={{ flex: 1 }}>
            {card.title}
          </span>
          <PraxisBadge label={card.ext.toUpperCase()} />
          <span {...stylex.props(styles.metaRow)} style={{ width: 92, justifyContent: 'flex-end' }}>
            {card.w > 0 && card.h > 0 ? `${card.w}×${card.h}` : '-'}
          </span>
          <span {...stylex.props(styles.metaRow)} style={{ width: 68, justifyContent: 'flex-end' }}>
            {formatBytes(card.size_bytes)}
          </span>
          </div>
      );
    }

    const mediaStyle: React.CSSProperties =
      isAudio && mode !== 'river' && mode !== 'waterfall'
        ? { aspectRatio: '2 / 1' }
        : mode === 'landscape'
          ? { aspectRatio: '16 / 9' }
          : (mode === 'waterfall' || mode === 'river') && boxHeight
            ? { height: boxHeight }
            : (mode === 'waterfall' || mode === 'river') && card.w > 0 && card.h > 0
              ? { aspectRatio: `${card.w} / ${card.h}` }
              : mode === 'waterfall'
                ? { aspectRatio: '1 / 0.9' }
                : mode === 'river'
                  ? { aspectRatio: '16 / 9' }
                  : mode === 'justified' && boxHeight
                    ? { height: boxHeight }
                    : { aspectRatio: '1 / 1' };

    const footerHeight = showName ? 48 : 26;

    return (
      <div
        data-entry-id={card.id}
        draggable={htmlDragEnabled}
        onDragStart={handleDragStart}
        onPointerDown={handlePointerDown}
        onClick={(e) => onSelect(card.id, index, e)}
        onDoubleClick={() => onDoubleClick?.(card.id)}
        onContextMenu={(e) => onContextMenu(card.id, e)}
        {...stylex.props(styles.card, selected && styles.cardSelected)}
      >
        <div
          {...stylex.props(styles.mediaBox)}
          style={mediaStyle}
          onMouseEnter={(e) => {
            if (isVideo) setVideoHover(true);
            if (isAudio) setAudioHover(true);
            if (isAnimatedRaster) setAnimatedHover(true);
            if (isModelViewer) setModelHover(true);
            handlePreviewEnter(e);
          }}
          onMouseLeave={() => {
            setVideoHover(false);
            setAudioHover(false);
            setAnimatedHover(false);
            setModelHover(false);
            setMediaProgress(0);
            handlePreviewLeave();
          }}
          onMouseMove={(e) => {
            handleMediaMove(e);
            handlePreviewMove(e);
          }}
        >
          {isColour && card.top_colors.length > 0 ? (
            <div
              style={{
                position: 'relative',
                width: '100%',
                height: '100%',
                backgroundColor: isSingleColor ? card.top_colors[0] : undefined,
              }}
            >
              {!isSingleColor && (
                <div {...stylex.props(styles.swatchStrip)}>
                  {card.top_colors.map((hex) => (
                    <div
                      key={hex}
                      title={hex}
                      style={{ backgroundColor: hex }}
                      {...stylex.props(styles.swatchSlice)}
                    />
                  ))}
                </div>
              )}
              {isSingleColor && (
                <span
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#ffffff',
                    fontFamily: praxisVars.fontMono,
                    fontSize: 18,
                    fontWeight: 600,
                    textShadow: '0 1px 8px rgba(0, 0, 0, 0.55)',
                  }}
                >
                  {card.top_colors[0]}
                </span>
              )}
              {isSingleColor && (
                <span {...stylex.props(styles.colorHexChip)}>{card.top_colors[0]}</span>
              )}
              <button
                type="button"
                aria-label="Copy color values"
                title="Copy color values"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => void handleCopyColors(e)}
                {...stylex.props(styles.colorCopyBtn)}
              >
                {colorCopied ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
          ) : isVideo && videoHover ? (
            <video
              ref={hoverVideoRef}
              src={assetUrl}
              muted
              loop
              autoPlay
              playsInline
              preload="metadata"
              onTimeUpdate={(e) => {
                const duration = e.currentTarget.duration;
                setMediaProgress(
                  Number.isFinite(duration) && duration > 0
                    ? e.currentTarget.currentTime / duration
                    : 0,
                );
              }}
              {...imageSx}
            />
          ) : isModelViewer && modelHover ? (
            modelReady ? (
              <model-viewer
                ref={modelViewerRef}
                src={assetUrl}
                poster={thumbUrl}
                alt={card.title}
                shadow-intensity="0.8"
                interaction-prompt="none"
                {...stylex.props(styles.modelViewer)}
              />
            ) : (
              <div {...stylex.props(styles.placeholder)}>
                <Box size={22} />
                <span {...stylex.props(styles.metaRow)}>Loading 3D…</span>
              </div>
            )
          ) : isAnimatedRaster && animatedHover ? (
            <img
              src={assetUrl}
              alt={card.title}
              decoding="async"
              loading="lazy"
              draggable={false}
              {...imageSx}
            />
          ) : hasRaster ? (
            <img
              src={thumbUrl}
              alt={card.title}
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={handleThumbError}
              {...imageSx}
            />
          ) : isVideo ? (
            <video
              src={`${assetUrl}#t=0.5`}
              muted
              playsInline
              preload="metadata"
              {...imageSx}
            />
          ) : isAvif ? (
            <img
              src={assetUrl}
              alt={card.title}
              loading="lazy"
              decoding="async"
              draggable={false}
              {...imageSx}
            />
          ) : isAudio ? (
            <div {...stylex.props(styles.placeholder)}>
              <audio
                ref={hoverAudioRef}
                src={assetUrl}
                preload="metadata"
                onTimeUpdate={(e) => {
                  const duration = e.currentTarget.duration;
                  setMediaProgress(
                    Number.isFinite(duration) && duration > 0
                      ? e.currentTarget.currentTime / duration
                      : 0,
                  );
                }}
                style={{ display: 'none' }}
              />
              <Music size={22} />
              <div {...stylex.props(styles.audioWaveRow)}>
                {AUDIO_BARS.map((height, index) => {
                  const active = index / AUDIO_BARS.length <= mediaProgress;
                  return (
                    <span
                      key={index}
                      {...stylex.props(styles.audioBar)}
                      style={{
                        height,
                        opacity: active ? 1 : 0.32,
                        backgroundColor: active
                          ? praxisVars.accentPrimary
                          : praxisVars.textMuted,
                      }}
                    />
                  );
                })}
              </div>
              <span {...stylex.props(styles.metaRow)}>.{card.ext}</span>
            </div>
          ) : isFont ? (
            <div {...stylex.props(styles.placeholder)}>
              <span {...stylex.props(styles.fontSpecimen)}>Aa</span>
              <span {...stylex.props(styles.metaRow)}>.{card.ext}</span>
            </div>
          ) : ext === 'svg' ? (
            <img
              src={assetUrl}
              alt={card.title}
              loading="lazy"
              decoding="async"
              draggable={false}
              {...imageSx}
            />
          ) : isDocCode ? (
            <div {...stylex.props(styles.placeholder)}>
              <div {...stylex.props(styles.docMiniBox)} style={{ width: '90%', height: '84%', overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <FileText size={13} />
                  <span style={{ fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase' }}>
                    {card.ext}
                  </span>
                </div>
                {textSnippet ? (
                  <pre
                    style={{
                      margin: 0,
                      fontSize: 9,
                      lineHeight: 1.35,
                      fontFamily: praxisVars.fontMono,
                      color: praxisVars.textSecondary,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      overflow: 'hidden',
                      flex: 1,
                    }}
                  >
                    {textSnippet}
                  </pre>
                ) : (
                  <div {...stylex.props(styles.docMiniLines)}>
                    <div {...stylex.props(styles.docLine)} style={{ width: '88%' }} />
                    <div {...stylex.props(styles.docLine)} style={{ width: '72%' }} />
                    <div {...stylex.props(styles.docLine)} style={{ width: '94%' }} />
                    <div {...stylex.props(styles.docLine)} style={{ width: '60%' }} />
                  </div>
                )}
              </div>
            </div>
          ) : isHoverUrl ? (
            <div {...stylex.props(styles.placeholder)}>
              <Globe size={24} color={praxisVars.accentPrimary} />
              <span
                style={{
                  fontSize: 10.5,
                  color: praxisVars.textPrimary,
                  fontWeight: 500,
                  maxWidth: '90%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {card.title}
              </span>
              <span {...stylex.props(styles.metaRow)}>URL BOOKMARK</span>
            </div>
          ) : (
            <div {...stylex.props(styles.placeholder)}>
              <FallbackIcon ext={ext} />
              <span {...stylex.props(styles.metaRow)}>.{card.ext}</span>
            </div>
          )}

          {(videoHover || audioHover) && (
            <div {...stylex.props(styles.mediaProgressTrack)}>
              <div
                {...stylex.props(styles.mediaProgressFill)}
                style={{ width: `${Math.max(0, Math.min(1, mediaProgress)) * 100}%` }}
              />
            </div>
          )}

          {extensionDisplay === 'onImage' && (
            <div {...stylex.props(styles.badgeTopLeft)}>
              <PraxisBadge label={card.ext.toUpperCase()} />
              {card.is_animated && <PraxisBadge label="ANIM" variant="info" />}
              {(card.duplicate_count ?? 0) > 1 && (
                <span title={`${card.duplicate_count} duplicate copies in vault`}>
                  <PraxisBadge label={`DUP ${card.duplicate_count}`} variant="warning" />
                </span>
              )}
            </div>
          )}
          {extensionDisplay !== 'onImage' && (card.is_animated || (card.duplicate_count ?? 0) > 1) && (
            <div {...stylex.props(styles.badgeTopLeft)}>
              {card.is_animated && <PraxisBadge label="ANIM" variant="info" />}
              {(card.duplicate_count ?? 0) > 1 && (
                <span title={`${card.duplicate_count} duplicate copies in vault`}>
                  <PraxisBadge label={`DUP ${card.duplicate_count}`} variant="warning" />
                </span>
              )}
            </div>
          )}
          {isVideo && !videoHover && card.matched_timestamp_ms != null && (
            <div
              style={{
                position: 'absolute',
                left: 6,
                bottom: 6,
                padding: '2px 6px',
                borderRadius: 5,
                backgroundColor: 'rgba(10, 12, 16, 0.82)',
                border: '1px solid rgba(255, 255, 255, 0.16)',
                color: '#ffffff',
                fontSize: 10,
                fontFamily: praxisVars.fontMono,
                pointerEvents: 'none',
              }}
              title="Matched video moment"
            >
              {(() => {
                const totalSec = Math.max(0, Math.floor(card.matched_timestamp_ms / 1000));
                const mins = Math.floor(totalSec / 60);
                const secs = totalSec % 60;
                return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
              })()}
            </div>
          )}
          {isVideo && !videoHover && (
            <div {...stylex.props(styles.playPill)}>
              <Play size={12} fill="currentColor" />
            </div>
          )}
          {canHoverPreview && hoverPreviewMode !== 'off' && hoverActive && (
            <div {...stylex.props(styles.previewHint)} title="Hover preview">
              <Search size={13} />
            </div>
          )}
          {isModel && (
            <div {...stylex.props(styles.modelBadge)} title="3D model - open in Lightbox for the full viewer">
              <PraxisBadge label="3D" variant="info" />
            </div>
          )}
          {card.link_status !== 'ok' && (
            <div {...stylex.props(styles.badgeTopRight)} title={`Link status: ${card.link_status}`}>
              <AlertTriangle size={14} color="#f59e0b" />
            </div>
          )}
        </div>

        {extensionDisplay === 'belowImage' && (
          <div {...stylex.props(styles.belowExtRow)}>
            <span>.{card.ext}</span>
            <span>{card.w > 0 && card.h > 0 ? `${card.w}×${card.h}` : formatBytes(card.size_bytes)}</span>
          </div>
        )}

        {(showName || extensionDisplay !== 'belowImage') && (
          <div {...stylex.props(styles.footer)} style={{ height: footerHeight }}>
            {showName && (
              <div {...stylex.props(styles.title)} title={`${card.title}.${card.ext}`}>
                {card.title}
                {extensionDisplay === 'onLabel' && (
                  <span {...stylex.props(styles.inlineExt)}>.{card.ext}</span>
                )}
              </div>
            )}
            <div {...stylex.props(styles.metaRow)}>
              <span>
                {card.w > 0 && card.h > 0
                  ? `${card.w}×${card.h}`
                  : formatBytes(card.size_bytes)}
              </span>
              {!isFont && card.top_colors.length > 0 && (
                <div {...stylex.props(styles.dotsRow)}>
                  {card.top_colors.slice(0, 3).map((hex) => (
                    <span
                      key={hex}
                      style={{ backgroundColor: hex }}
                      {...stylex.props(styles.dot)}
                      title={hex}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
);

GalleryCard.displayName = 'GalleryCard';
