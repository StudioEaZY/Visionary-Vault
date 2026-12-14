import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { AlertTriangle, FileCode, FileText, Film, Music, Box } from 'lucide-react';
import { mergeSx, PraxisBadge } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport, type EntryCardDto } from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes } from '../styles/shared';

const styles = stylex.create({
  card: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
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
    transitionProperty: 'border-color, transform, box-shadow',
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
    padding: '4px 8px 0',
    fontSize: '10px',
    fontWeight: 600,
    letterSpacing: '0.04em',
    color: praxisVars.textMuted,
    textTransform: 'uppercase',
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
    gap: '6px',
    color: praxisVars.textMuted,
    padding: '12px',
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
  footer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    padding: '7px 8px',
    minWidth: 0,
  },
  title: {
    fontSize: '12px',
    fontWeight: 500,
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

const RASTER_OR_PSD = new Set([
  'png',
  'apng',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'ico',
  'tiff',
  'tif',
  'psd',
  'psb',
]);

function FallbackIcon({ ext }: { ext: string }) {
  if (['mp4', 'webm', 'mov', 'mkv'].includes(ext)) return <Film size={22} />;
  if (['mp3', 'wav', 'ogg', 'flac', 'm4a'].includes(ext)) return <Music size={22} />;
  if (['glb', 'gltf', 'obj', 'stl', 'fbx'].includes(ext)) return <Box size={22} />;
  if (['md', 'txt', 'pdf', 'rtf', 'docx'].includes(ext)) return <FileText size={22} />;
  return <FileCode size={22} />;
}

export interface GalleryCardProps {
  card: EntryCardDto;
  index: number;
  selected: boolean;
  mode: 'grid' | 'landscape' | 'waterfall' | 'list' | 'justified';
  boxHeight?: number;
  selectedIds: number[];
  onSelect: (entryId: number, index: number, e: React.MouseEvent) => void;
  onDoubleClick?: (entryId: number) => void;
  onContextMenu: (entryId: number, e: React.MouseEvent) => void;
}

export const GalleryCard = React.memo<GalleryCardProps>(
  ({ card, index, selected, mode, boxHeight, selectedIds, onSelect, onDoubleClick, onContextMenu }) => {
    const showName = useVaultStore((s) => s.showName);
    const extensionDisplay = useVaultStore((s) => s.extensionDisplay);
    const [imgFailed, setImgFailed] = useState(false);
    const hasRaster = RASTER_OR_PSD.has(card.ext.toLowerCase()) && !imgFailed;
    const isColour = card.ext.toLowerCase() === 'colour';
    const thumbUrl = vaultTransport.resolveThumbUrl(card.id, card.thumb_key);

    const handleDragStart = (e: React.DragEvent) => {
      const ids = selected && selectedIds.length > 0 ? selectedIds : [card.id];
      e.dataTransfer.setData('application/x-vvault-entries', JSON.stringify(ids));
      e.dataTransfer.effectAllowed = 'copyMove';
    };

    if (mode === 'list') {
      return (
        <div
          data-entry-id={card.id}
          draggable
          onDragStart={handleDragStart}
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
                onError={() => setImgFailed(true)}
                {...stylex.props(styles.img)}
              />
            ) : (
              <FallbackIcon ext={card.ext} />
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
        : mode === 'waterfall' && card.w > 0 && card.h > 0
          ? { aspectRatio: `${card.w} / ${card.h}` }
          : mode === 'waterfall'
            ? { aspectRatio: '1 / 0.9' }
            : mode === 'justified' && boxHeight
              ? { height: boxHeight }
              : { aspectRatio: '1 / 1' };

    return (
      <div
        data-entry-id={card.id}
        draggable
        onDragStart={handleDragStart}
        onClick={(e) => onSelect(card.id, index, e)}
        onDoubleClick={() => onDoubleClick?.(card.id)}
        onContextMenu={(e) => onContextMenu(card.id, e)}
        {...mergeSx(
          stylex.props(styles.card, selected && styles.cardSelected),
          'praxis-noise-subtle',
        )}
      >
        <div {...stylex.props(styles.mediaBox)} style={mediaStyle}>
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
          ) : hasRaster ? (
            <img
              src={thumbUrl}
              alt={card.title}
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
              {...stylex.props(styles.img)}
            />
          ) : (
            <div {...stylex.props(styles.placeholder)}>
              <FallbackIcon ext={card.ext} />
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
          <div {...stylex.props(styles.footer)}>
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
              {card.top_colors.length > 0 && (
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
