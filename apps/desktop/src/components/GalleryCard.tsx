import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  AlertTriangle,
  Box,
  FileCode,
  FileText,
  Film,
  Globe,
  Layers,
  Music,
  Play,
} from 'lucide-react';
import { mergeSx, PraxisBadge } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { isTauriRuntime, startPointerDrag } from '../dnd/dragDrop';
import type { ExtensionDisplayMode } from '../store/vaultStore';
import { formatBytes } from '../styles/shared';
import { vaultTransport, type EntryCardDto } from '../transport';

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
  playPill: {
    position: 'absolute',
    bottom: '8px',
    right: '8px',
    width: '26px',
    height: '26px',
    borderRadius: '999px',
    backgroundColor: 'rgba(10, 12, 16, 0.72)',
    backdropFilter: 'blur(6px)',
    border: '1px solid rgba(255, 255, 255, 0.16)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#ffffff',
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
]);

const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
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
  selectedIds: number[];
  onSelect: (entryId: number, index: number, e: React.MouseEvent) => void;
  onDoubleClick?: (entryId: number) => void;
  onContextMenu: (entryId: number, e: React.MouseEvent) => void;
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
    selectedIds,
    onSelect,
    onDoubleClick,
    onContextMenu,
  }) => {
    const ext = card.ext.toLowerCase();
    const [imgFailed, setImgFailed] = useState(false);
    const [videoHover, setVideoHover] = useState(false);
    const hoverVideoRef = useRef<HTMLVideoElement>(null);

    useEffect(() => {
      setImgFailed(false);
    }, [card.id, card.thumb_key]);

    const isVideo = VIDEO_EXTS.has(ext);
    const isAudio = AUDIO_EXTS.has(ext);
    const isFont = FONT_EXTS.has(ext);
    const isDocCode = DOC_CODE_EXTS.has(ext);
    const isColour = ext === 'colour';
    const isAvif = ext === 'avif';
    const hasRaster = THUMBNAILABLE_EXTS.has(ext) && !imgFailed;
    const thumbUrl = vaultTransport.resolveThumbUrl(card.id, card.thumb_key);

    const draggedIds = selected && selectedIds.length > 0 ? selectedIds : [card.id];
    const htmlDragEnabled = !isTauriRuntime();
    const imageSx =
      mode === 'river'
        ? stylex.props(styles.img, styles.imgContain)
        : stylex.props(styles.img);

    const handleDragStart = (e: React.DragEvent) => {
      e.dataTransfer.setData('application/x-vvault-entries', JSON.stringify(draggedIds));
      e.dataTransfer.effectAllowed = 'copyMove';
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      startPointerDrag(e, {
        kind: 'entries',
        ids: draggedIds,
        thumbUrl,
        title: card.title,
      });
    };

    const handleVideoMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!isVideo || !hoverVideoRef.current) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const dur = hoverVideoRef.current.duration;
      if (Number.isFinite(dur) && dur > 0) {
        hoverVideoRef.current.currentTime = dur * pct;
      }
    };

    if (mode === 'list') {
      return (
        <div
          data-entry-id={card.id}
          draggable={htmlDragEnabled}
          onDragStart={handleDragStart}
          onPointerDown={handlePointerDown}
          onClick={(e) => onSelect(card.id, index, e)}
          onDoubleClick={() => onDoubleClick?.(card.id)}
          onContextMenu={(e) => onContextMenu(card.id, e)}
          {...mergeSx(
            stylex.props(styles.listRow, selected && styles.cardSelected),
            'praxis-noise-subtle',
          )}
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
                onError={() => setImgFailed(true)}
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
            {card.w > 0 && card.h > 0 ? `${card.w}×${card.h}` : '—'}
          </span>
          <span {...stylex.props(styles.metaRow)} style={{ width: 68, justifyContent: 'flex-end' }}>
            {formatBytes(card.size_bytes)}
          </span>
        </div>
      );
    }

    const mediaStyle: React.CSSProperties =
      mode === 'landscape'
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
        {...mergeSx(
          stylex.props(styles.card, selected && styles.cardSelected),
          'praxis-noise-subtle',
        )}
      >
        <div
          {...stylex.props(styles.mediaBox)}
          style={mediaStyle}
          onMouseEnter={() => {
            if (isVideo) setVideoHover(true);
          }}
          onMouseLeave={() => {
            if (isVideo) setVideoHover(false);
          }}
          onMouseMove={handleVideoMove}
        >
          {isColour && card.top_colors.length > 0 ? (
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
          ) : isVideo && videoHover ? (
            <video
              ref={hoverVideoRef}
              src={vaultTransport.resolveAssetUrl(card.id)}
              muted
              loop
              autoPlay
              playsInline
              preload="metadata"
              {...imageSx}
            />
          ) : hasRaster ? (
            <img
              src={thumbUrl}
              alt={card.title}
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => setImgFailed(true)}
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
          ) : isAudio ? (
            <div {...stylex.props(styles.placeholder)}>
              <Music size={22} />
              <div {...stylex.props(styles.audioWaveRow)}>
                {[8, 16, 12, 22, 14, 19, 10, 15, 9].map((h, i) => (
                  <span key={i} {...stylex.props(styles.audioBar)} style={{ height: h }} />
                ))}
              </div>
              <span {...stylex.props(styles.metaRow)}>.{card.ext}</span>
            </div>
          ) : isFont ? (
            <div {...stylex.props(styles.placeholder)}>
              <span {...stylex.props(styles.fontSpecimen)}>Aa</span>
              <span {...stylex.props(styles.metaRow)}>.{card.ext}</span>
            </div>
          ) : isDocCode ? (
            <div {...stylex.props(styles.placeholder)}>
              <div {...stylex.props(styles.docMiniBox)}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <FileText size={14} />
                  <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase' }}>
                    {card.ext}
                  </span>
                </div>
                <div {...stylex.props(styles.docMiniLines)}>
                  <div {...stylex.props(styles.docLine)} style={{ width: '88%' }} />
                  <div {...stylex.props(styles.docLine)} style={{ width: '72%' }} />
                  <div {...stylex.props(styles.docLine)} style={{ width: '94%' }} />
                  <div {...stylex.props(styles.docLine)} style={{ width: '60%' }} />
                </div>
              </div>
            </div>
          ) : (
            <div {...stylex.props(styles.placeholder)}>
              <FallbackIcon ext={ext} />
              <span {...stylex.props(styles.metaRow)}>.{card.ext}</span>
            </div>
          )}

          {extensionDisplay === 'onImage' && (
            <div {...stylex.props(styles.badgeTopLeft)}>
              <PraxisBadge label={card.ext.toUpperCase()} />
              {card.is_animated && <PraxisBadge label="ANIM" variant="info" />}
            </div>
          )}
          {extensionDisplay !== 'onImage' && card.is_animated && (
            <div {...stylex.props(styles.badgeTopLeft)}>
              <PraxisBadge label="ANIM" variant="info" />
            </div>
          )}
          {isVideo && !videoHover && (
            <div {...stylex.props(styles.playPill)}>
              <Play size={12} fill="currentColor" />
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
