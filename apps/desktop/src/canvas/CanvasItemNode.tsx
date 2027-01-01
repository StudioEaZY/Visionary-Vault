import React, { useEffect, useRef, useState } from 'react';
import { Lock, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { vaultTransport, type EntryAnnotationDto } from '../transport';
import { isRichThumbnailExt, RichFileThumbnail } from '../components/RichFileThumbnail';
import { MarkupOverlay, type EntryAnnotationKind } from '../components/annotations/MarkupOverlay';
import { registerManagedMedia } from '../media/playbackCoordinator';
import { subscribeRelationDrag } from '../relations/relationDrag';
import type { CanvasItem } from './canvasTypes';

const VIDEO_EXTS = new Set(['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);

export interface CanvasItemNodeProps {
  item: CanvasItem;
  ext: string;
  title: string;
  zoom: number;
  forceFullRes?: boolean;
  selected: boolean;
  markupActive: boolean;
  markupTool: 'select' | EntryAnnotationKind;
  markupColor: string;
  onMarkupToolChange: (tool: 'select' | EntryAnnotationKind) => void;
  onMarkupColorChange: (color: string) => void;
  onPointerDownItem: (e: React.PointerEvent, item: CanvasItem) => void;
  onStartResize: (e: React.PointerEvent, item: CanvasItem, corner: 'nw' | 'ne' | 'sw' | 'se') => void;
  onStartRotate: (e: React.PointerEvent, item: CanvasItem) => void;
  onContextMenuItem: (e: React.MouseEvent, item: CanvasItem) => void;
}

export const CanvasItemNode: React.FC<CanvasItemNodeProps> = ({
  item,
  ext,
  title,
  zoom,
  forceFullRes = false,
  selected,
  markupActive,
  markupTool,
  markupColor,
  onMarkupToolChange,
  onMarkupColorChange,
  onPointerDownItem,
  onStartResize,
  onStartRotate,
  onContextMenuItem,
}) => {
  const [hovered, setHovered] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [annotations, setAnnotations] = useState<EntryAnnotationDto[]>([]);
  const [isRelDropTarget, setIsRelDropTarget] = useState(false);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);

  useEffect(() => {
    return subscribeRelationDrag((session) => {
      setIsRelDropTarget(Boolean(session?.active && session.hoveredTargetId === item.entryId));
    });
  }, [item.entryId]);
  const extLc = ext.toLowerCase();
  const isVideo = VIDEO_EXTS.has(extLc);
  const isAudio = AUDIO_EXTS.has(extLc);
  const isRich = isRichThumbnailExt(extLc);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el || (!isVideo && !isAudio)) return;
    return registerManagedMedia(`canvas:${item.id}`, 'canvas', item.entryId, el);
  }, [item.id, item.entryId, isVideo, isAudio]);

  useEffect(() => {
    if (!selected && !markupActive) return;
    let alive = true;
    void vaultTransport
      .query<EntryAnnotationDto[]>('entry.list_annotation', { entry_id: item.entryId })
      .then((res) => {
        if (alive) setAnnotations(Array.isArray(res) ? res : []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.entryId, selected, markupActive]);

  if (item.hidden) return null;

  const assetUrl = vaultTransport.resolveAssetUrl(item.entryId);
  const thumbUrl = vaultTransport.resolveThumbUrl(item.entryId);
  const useFullRes =
    forceFullRes ||
    extLc === 'svg' ||
    extLc === 'gif' ||
    extLc === 'apng' ||
    item.w * zoom > 560;
  const filterStyle = item.grayscale ? 'grayscale(1)' : undefined;
  const flipTransform = item.flipX ? 'scaleX(-1)' : undefined;

  const togglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  return (
    <div
      data-canvas-item-id={item.id}
      data-entry-id={item.entryId}
      onPointerDown={(e) => onPointerDownItem(e, item)}
      onContextMenu={(e) => onContextMenuItem(e, item)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'absolute',
        left: item.x,
        top: item.y,
        width: item.w,
        height: item.h,
        zIndex: item.zIndex,
        transform: item.rotation ? `rotate(${item.rotation}deg)` : undefined,
        boxSizing: 'border-box',
        border: isRelDropTarget
          ? '2px solid #14b8a6'
          : selected
            ? '2px solid #479ef5'
            : markupActive
              ? '2px solid #ffb347'
              : '1px solid rgba(255,255,255,0.06)',
        borderRadius: 4,
        overflow: 'visible',
        cursor: item.locked ? 'default' : markupActive ? 'crosshair' : 'grab',
        boxShadow: isRelDropTarget
          ? '0 0 0 4px rgba(20,184,166,0.28), 0 10px 28px rgba(0,0,0,0.45)'
          : selected
            ? '0 10px 28px rgba(0,0,0,0.45)'
            : '0 4px 16px rgba(0,0,0,0.28)',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          borderRadius: 3,
          backgroundColor: isVideo || isAudio ? '#12151c' : 'transparent',
        }}
      >
        {isVideo ? (
          <video
            ref={(el) => {
              mediaRef.current = el;
            }}
            src={assetUrl}
            poster={thumbUrl}
            muted={muted}
            loop
            playsInline
            preload="metadata"
            onTimeUpdate={(e) => {
              const d = e.currentTarget.duration;
              setProgress(Number.isFinite(d) && d > 0 ? e.currentTarget.currentTime / d : 0);
            }}
            style={{ width: '100%', height: '100%', objectFit: 'contain', filter: filterStyle, transform: flipTransform }}
          />
        ) : isAudio ? (
          <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 12, boxSizing: 'border-box', gap: 6, color: '#cbd5e1' }}>
            <audio
              ref={(el) => {
                mediaRef.current = el;
              }}
              src={assetUrl}
              muted={muted}
              preload="metadata"
              onTimeUpdate={(e) => {
                const d = e.currentTarget.duration;
                setProgress(Number.isFinite(d) && d > 0 ? e.currentTarget.currentTime / d : 0);
              }}
            />
            <span style={{ fontSize: 11, fontWeight: 600, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {title}
            </span>
            <span style={{ fontSize: 10, color: '#94a3b8' }}>.{extLc}</span>
          </div>
        ) : isRich ? (
          <RichFileThumbnail entryId={item.entryId} ext={extLc} name={title} variant="card" />
        ) : (
          <img
            src={useFullRes ? assetUrl : thumbUrl}
            alt={title}
            draggable={false}
            onError={(e) => {
              if (e.currentTarget.src !== thumbUrl) {
                e.currentTarget.src = thumbUrl;
              }
            }}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              display: 'block',
              filter: filterStyle,
              transform: flipTransform,
              userSelect: 'none',
            }}
          />
        )}

        {/* On-hover contextual timeline controls for video/audio */}
        {(isVideo || isAudio) && hovered && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: 6,
              right: 6,
              bottom: 6,
              height: 26,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '0 8px',
              borderRadius: 6,
              backgroundColor: 'rgba(10, 12, 16, 0.86)',
              border: '1px solid rgba(255,255,255,0.16)',
            }}
          >
            <button type="button" onClick={togglePlay} style={{ border: 'none', background: 'none', color: '#f8fafc', cursor: 'pointer', display: 'inline-flex', padding: 0 }}>
              {playing ? <Pause size={12} /> : <Play size={12} />}
            </button>
            <input
              type="range"
              min={0}
              max={1000}
              value={Math.round(progress * 1000)}
              onChange={(e) => {
                const el = mediaRef.current;
                if (el && Number.isFinite(el.duration) && el.duration > 0) {
                  el.currentTime = (Number(e.target.value) / 1000) * el.duration;
                }
              }}
              style={{ flex: 1, accentColor: '#479ef5', cursor: 'pointer' }}
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMuted((m) => !m);
              }}
              style={{ border: 'none', background: 'none', color: '#cbd5e1', cursor: 'pointer', display: 'inline-flex', padding: 0 }}
            >
              {muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
            </button>
          </div>
        )}

        {/* Shared SQLite entry_annotations markup overlay */}
        {(annotations.length > 0 || markupActive) && (
          <MarkupOverlay
            annotations={annotations}
            activeTool={markupTool}
            color={markupColor}
            interactive={markupActive}
            showToolbar={markupActive}
            onToolChange={onMarkupToolChange}
            onColorChange={onMarkupColorChange}
            onAdd={async (payload) => {
              const created = await vaultTransport.dispatch<EntryAnnotationDto>('entry.add_annotation', {
                entry_id: item.entryId,
                kind: payload.kind,
                text: payload.text,
                geometry: payload.geometry,
                style: payload.style,
              });
              if (created?.payload) setAnnotations((prev) => [...prev, created.payload]);
            }}
            onDelete={async (annId) => {
              await vaultTransport.dispatch('entry.delete_annotation', {
                annotation_id: annId,
                entry_id: item.entryId,
              });
              setAnnotations((prev) => prev.filter((a) => a.id !== annId));
            }}
          />
        )}

        {item.locked && (
          <div style={{ position: 'absolute', top: 6, right: 6, padding: 3, borderRadius: 4, backgroundColor: 'rgba(15,18,24,0.78)', color: '#f59e0b' }} title="Locked">
            <Lock size={11} />
          </div>
        )}
      </div>

      {/* Resize & rotate handles */}
      {selected && !item.locked && !markupActive && (
        <>
          {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
            <div
              key={corner}
              onPointerDown={(e) => onStartResize(e, item, corner)}
              style={{
                position: 'absolute',
                width: 10,
                height: 10,
                borderRadius: 2,
                backgroundColor: '#479ef5',
                border: '1px solid #0f1218',
                top: corner.startsWith('n') ? -5 : undefined,
                bottom: corner.startsWith('s') ? -5 : undefined,
                left: corner.endsWith('w') ? -5 : undefined,
                right: corner.endsWith('e') ? -5 : undefined,
                cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                zIndex: 20,
              }}
            />
          ))}
          <div
            onPointerDown={(e) => onStartRotate(e, item)}
            title="Drag to rotate"
            style={{
              position: 'absolute',
              top: -20,
              left: '50%',
              transform: 'translateX(-50%)',
              width: 10,
              height: 10,
              borderRadius: '50%',
              backgroundColor: '#e2e8f0',
              border: '2px solid #479ef5',
              cursor: 'grab',
              zIndex: 20,
            }}
          />
        </>
      )}
    </div>
  );
};
