import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink } from 'lucide-react';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport, type EntryCardDto, type EntryDetailDto } from '../transport';
import { useHoverPreviewStore } from '../store/hoverPreviewStore';
import { useVaultStore } from '../store/vaultStore';

const PREVIEW_WIDTH = 520;
const PREVIEW_HEIGHT = 380;
const PREVIEW_GAP = 14;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export const GalleryHoverPreview: React.FC<{
  card: EntryCardDto;
  anchor: { left: number; top: number; width: number; height: number };
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}> = ({ card, anchor, onMouseEnter, onMouseLeave }) => {
  const ext = card.ext.toLowerCase();
  const isUrl = ext === 'url';
  const [url, setUrl] = useState<string | null>(null);
  const [urlLoading, setUrlLoading] = useState(isUrl);
  const [imageError, setImageError] = useState(false);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const zoomBoxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
  } | null>(null);

  useEffect(() => {
    if (!isUrl) return;
    let alive = true;
    setUrlLoading(true);
    setUrl(null);
    void vaultTransport
      .query<EntryDetailDto>('entry.get_detail', { entry_id: card.id })
      .then((detail) => {
        if (!alive) return;
        const candidate =
          detail.links.find((link) => /^https?:\/\//i.test(link)) ??
          (detail.note.trim().startsWith('http') ? detail.note.trim() : null);
        setUrl(candidate ?? null);
        setUrlLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setUrlLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [card.id, isUrl]);

  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    setImageError(false);
  }, [card.id]);

  // Non-passive wheel handlers so zooming/scrolling inside the hover preview
  // never scrolls or interacts with the gallery behind it.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onRootWheel = (event: WheelEvent) => {
      event.stopPropagation();
      if (!isUrl) {
        event.preventDefault();
      }
    };
    root.addEventListener('wheel', onRootWheel, { passive: false });
    return () => root.removeEventListener('wheel', onRootWheel);
  }, [isUrl]);

  useEffect(() => {
    if (isUrl) return;
    const box = zoomBoxRef.current;
    if (!box) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setScale((previous) => {
        const next = clamp(previous + (event.deltaY < 0 ? 0.15 : -0.15), 1, 4);
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, [isUrl, card.id]);

  const viewportMargin = 12;
  const availRight = window.innerWidth - viewportMargin - (anchor.left + anchor.width + PREVIEW_GAP);
  const availLeft = anchor.left - PREVIEW_GAP - viewportMargin;
  const openRight = availRight >= PREVIEW_WIDTH || availRight >= availLeft;
  const maxWidthAllowed = Math.max(240, Math.min(PREVIEW_WIDTH, openRight ? availRight : availLeft));
  const width = maxWidthAllowed;
  const height = Math.min(PREVIEW_HEIGHT, Math.max(220, window.innerHeight - viewportMargin * 2));
  const maxTop = Math.max(viewportMargin, window.innerHeight - height - viewportMargin);
  const left = openRight
    ? anchor.left + anchor.width + PREVIEW_GAP
    : Math.max(viewportMargin, anchor.left - width - PREVIEW_GAP);
  const top = clamp(anchor.top, viewportMargin, maxTop);

  const stop = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return createPortal(
    <div
      ref={rootRef}
      role="complementary"
      aria-label={`Hover preview for ${card.title}`}
      data-vvault-hover-preview="true"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={stop}
      onMouseDown={stop}
      onPointerDown={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      style={{
        position: 'fixed',
        left,
        top,
        width,
        height,
        zIndex: 880,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        overscrollBehavior: 'contain',
        borderRadius: 12,
        border: `1px solid ${praxisVars.borderStrong}`,
        backgroundColor: praxisVars.surfacePanel,
        boxShadow: '0 24px 70px rgba(0, 0, 0, 0.45)',
        color: praxisVars.textPrimary,
        fontFamily: praxisVars.fontUi,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '8px 12px',
          borderBottom: `1px solid ${praxisVars.borderSubtle}`,
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {card.title}
        </span>
        <span
          style={{
            flexShrink: 0,
            fontFamily: praxisVars.fontMono,
            fontSize: 9,
            letterSpacing: '0.08em',
            color: praxisVars.textMuted,
          }}
        >
          {card.ext.toUpperCase()} PREVIEW
        </span>
      </div>

      {isUrl ? (
        <div style={{ position: 'relative', flex: 1, minHeight: 0, backgroundColor: '#fff' }}>
          {url ? (
            <iframe
              title={`Preview of ${card.title}`}
              src={url}
              sandbox="allow-scripts allow-forms allow-popups"
              referrerPolicy="no-referrer"
              style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
            />
          ) : (
            <div
              style={{
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 18,
                backgroundColor: praxisVars.surfaceInset,
                color: praxisVars.textSecondary,
                fontSize: 12,
                textAlign: 'center',
              }}
            >
              {urlLoading ? 'Resolving URL preview...' : 'This bookmark has no embedded URL.'}
            </div>
          )}
        </div>
      ) : (
        <div
          ref={zoomBoxRef}
          onPointerDown={(event) => {
            event.stopPropagation();
            if (scale <= 1) return;
            dragRef.current = {
              x: event.clientX,
              y: event.clientY,
              panX: pan.x,
              panY: pan.y,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            event.stopPropagation();
            if (!dragRef.current) return;
            setPan({
              x: dragRef.current.panX + (event.clientX - dragRef.current.x),
              y: dragRef.current.panY + (event.clientY - dragRef.current.y),
            });
          }}
          onPointerUp={(event) => {
            event.stopPropagation();
            dragRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={(event) => {
            event.stopPropagation();
            dragRef.current = null;
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
            setScale(1);
            setPan({ x: 0, y: 0 });
          }}
          style={{
            position: 'relative',
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#080a0f',
            cursor: scale > 1 ? 'grab' : 'default',
            touchAction: 'none',
          }}
        >
          {imageError ? (
            <span style={{ fontSize: 12, color: praxisVars.textSecondary }}>
              Preview could not be loaded.
            </span>
          ) : (
            <img
              src={vaultTransport.resolveAssetUrl(card.id)}
              alt={`Preview of ${card.title}`}
              draggable={false}
              onError={() => setImageError(true)}
              style={{
                maxWidth: '100%',
                maxHeight: '100%',
                objectFit: 'contain',
                display: 'block',
                userSelect: 'none',
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
                transformOrigin: 'center',
                transition: 'transform 70ms linear',
              }}
            />
          )}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '6px 12px',
          fontSize: 10,
          color: praxisVars.textMuted,
          borderTop: `1px solid ${praxisVars.borderSubtle}`,
        }}
      >
        <span>
          {isUrl
            ? 'Embedded preview · sites may block framing'
            : 'Wheel to zoom · drag to pan · double-click to reset'}
        </span>
        {isUrl && url && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void vaultTransport.openInOs(card.id);
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              border: `1px solid ${praxisVars.borderSubtle}`,
              background: praxisVars.surfaceInset,
              color: praxisVars.textPrimary,
              borderRadius: 5,
              padding: '2px 7px',
              fontSize: 10,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <ExternalLink size={10} />
            <span>Open</span>
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
};

/**
 * Root-mounted host rendered in App.tsx (outside GalleryCard) so React
 * synthetic events inside the portal never bubble into the gallery canvas.
 */
export const GalleryHoverPreviewHost: React.FC = () => {
  const card = useHoverPreviewStore((s) => s.card);
  const anchor = useHoverPreviewStore((s) => s.anchor);
  const keepOpen = useHoverPreviewStore((s) => s.keepOpen);
  const scheduleClose = useHoverPreviewStore((s) => s.scheduleClose);
  const closeNow = useHoverPreviewStore((s) => s.closeNow);
  const lightboxOpen = useVaultStore((s) => s.lightboxEntryId !== null);

  useEffect(() => {
    if (lightboxOpen) closeNow();
  }, [lightboxOpen, closeNow]);

  useEffect(() => {
    if (!card || !anchor) return;
    const onScroll = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('[data-vvault-hover-preview="true"]')) return;
      closeNow();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [card, anchor, closeNow]);

  if (!card || !anchor || lightboxOpen) return null;

  return (
    <GalleryHoverPreview
      card={card}
      anchor={anchor}
      onMouseEnter={keepOpen}
      onMouseLeave={() => scheduleClose(160)}
    />
  );
};
