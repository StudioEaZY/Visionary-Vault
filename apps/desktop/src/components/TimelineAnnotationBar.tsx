import React, { useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Clock, Flag, Plus, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSelect,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { EntryAnnotationDto } from '../transport';

function formatMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((safe % 1000) / 100);
  return `${mins}:${String(secs).padStart(2, '0')}.${tenths}`;
}

const styles = stylex.create({
  bar: {
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '10px 14px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'var(--vvault-lightbox-border, #343a47)',
    backgroundColor: 'var(--vvault-lightbox-chrome, #171a21)',
    color: 'var(--vvault-lightbox-overlay-text, #f5f7fb)',
    fontFamily: praxisVars.fontUi,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  trackWrap: {
    position: 'relative',
    height: '28px',
    borderRadius: '6px',
    backgroundColor: 'var(--vvault-lightbox-panel, #1d212a)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-border, #343a47)',
    cursor: 'pointer',
    overflow: 'hidden',
  },
  playhead: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '2px',
    backgroundColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    pointerEvents: 'none',
    zIndex: 5,
  },
  spanBar: {
    position: 'absolute',
    top: '6px',
    height: '16px',
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vvault-lightbox-annotation, #ffb347) 34%, transparent)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    zIndex: 2,
    cursor: 'pointer',
  },
  rangeHandle: {
    position: 'absolute',
    top: '-6px',
    bottom: '-6px',
    width: '8px',
    marginLeft: '-4px',
    borderRadius: '3px',
    backgroundColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-matte, #0c0e13)',
    cursor: 'ew-resize',
    zIndex: 6,
  },
  pointPin: {
    position: 'absolute',
    top: '3px',
    bottom: '3px',
    width: '5px',
    marginLeft: '-2px',
    borderRadius: '2px',
    backgroundColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    zIndex: 3,
    cursor: 'pointer',
  },
  pendingSpan: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: 'color-mix(in srgb, var(--vvault-lightbox-annotation, #ffb347) 16%, transparent)',
    borderLeftWidth: '1px',
    borderLeftStyle: 'dashed',
    borderLeftColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    borderRightWidth: '1px',
    borderRightStyle: 'dashed',
    borderRightColor: 'var(--vvault-lightbox-annotation, #ffb347)',
    pointerEvents: 'none',
    zIndex: 1,
  },
  listScroll: {
    display: 'flex',
    gap: '6px',
    overflowX: 'auto',
    paddingBottom: '2px',
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vvault-lightbox-border, #343a47)',
    backgroundColor: 'var(--vvault-lightbox-panel, #1d212a)',
    flexShrink: 0,
    maxWidth: '280px',
    cursor: 'pointer',
  },
});

export interface TimelineAnnotationBarProps {
  durationMs: number;
  liveCurrentMs?: number;
  annotations: EntryAnnotationDto[];
  onAdd: (payload: {
    text: string;
    time_start_ms: number;
    time_end_ms?: number | null;
    frame_index?: number | null;
    fps?: number | null;
  }) => Promise<void>;
  onUpdateRange: (annotationId: string, startMs: number, endMs: number | null) => Promise<void>;
  onDelete: (annotationId: string) => Promise<void>;
  onJumpToMs?: (ms: number) => void;
  onTogglePlay?: () => void;
}

export const TimelineAnnotationBar: React.FC<TimelineAnnotationBarProps> = ({
  durationMs,
  liveCurrentMs,
  annotations,
  onAdd,
  onUpdateRange,
  onDelete,
  onJumpToMs,
  onTogglePlay,
}) => {
  const effectiveDuration = Math.max(durationMs || 60_000, 1_000);
  const [fps, setFps] = useState(24);
  const [currentMs, setCurrentMs] = useState(0);
  const [inMs, setInMs] = useState<number | null>(null);
  const [outMs, setOutMs] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragRange, setDragRange] = useState<{
    id: string;
    start: number;
    end: number | null;
  } | null>(null);

  React.useEffect(() => {
    if (typeof liveCurrentMs === 'number' && Number.isFinite(liveCurrentMs)) {
      setCurrentMs(Math.max(0, Math.min(effectiveDuration, liveCurrentMs)));
    }
  }, [liveCurrentMs, effectiveDuration]);

  React.useEffect(() => {
    const stepMs = Math.round(1000 / fps);
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'j' || e.key === 'J') {
        const next = Math.max(0, currentMs - 5000);
        setCurrentMs(next);
        onJumpToMs?.(next);
      } else if (e.key === 'l' || e.key === 'L') {
        const next = Math.min(effectiveDuration, currentMs + 5000);
        setCurrentMs(next);
        onJumpToMs?.(next);
      } else if (e.key === 'k' || e.key === 'K') {
        onTogglePlay?.();
      } else if (e.key === ',') {
        const next = Math.max(0, currentMs - stepMs);
        setCurrentMs(next);
        onJumpToMs?.(next);
      } else if (e.key === '.') {
        const next = Math.min(effectiveDuration, currentMs + stepMs);
        setCurrentMs(next);
        onJumpToMs?.(next);
      } else if (e.key === 'i' || e.key === 'I') {
        setInMs(currentMs);
      } else if (e.key === 'o' || e.key === 'O') {
        setOutMs(currentMs);
      } else if (e.key === 'm' || e.key === 'M') {
        setDraft((d) => d || 'Marker');
      } else if (e.shiftKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = Math.max(0, currentMs - 1000);
        setCurrentMs(next);
        onJumpToMs?.(next);
      } else if (e.shiftKey && e.key === 'ArrowRight') {
        e.preventDefault();
        const next = Math.min(effectiveDuration, currentMs + 1000);
        setCurrentMs(next);
        onJumpToMs?.(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentMs, effectiveDuration, fps, onJumpToMs, onTogglePlay]);

  const timelineAnnotations = useMemo(
    () => annotations.filter((c) => typeof c.time_start_ms === 'number'),
    [annotations],
  );

  const currentFrame = Math.floor((currentMs / 1000) * fps);

  const handleScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ms = Math.round(ratio * effectiveDuration);
    setCurrentMs(ms);
    onJumpToMs?.(ms);
  };

  const handleSubmit = async () => {
    const txt = draft.trim();
    if (!txt) return;
    setBusy(true);
    try {
      const start = inMs !== null ? Math.min(inMs, outMs ?? inMs) : currentMs;
      const end =
        inMs !== null && outMs !== null && outMs !== inMs
          ? Math.max(inMs, outMs)
          : null;
      await onAdd({
        text: txt,
        time_start_ms: start,
        time_end_ms: end,
        frame_index: end === null ? Math.floor((start / 1000) * fps) : null,
        fps,
      });
      setDraft('');
      setInMs(null);
      setOutMs(null);
    } finally {
      setBusy(false);
    }
  };

  const beginRangeDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    annotation: EntryAnnotationDto,
    edge: 'start' | 'end',
  ) => {
    event.stopPropagation();
    event.preventDefault();
    const track = (event.currentTarget.closest('[data-timeline-track]') ??
      event.currentTarget.parentElement?.parentElement) as HTMLDivElement | null;
    const rect = track?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const originalStart = annotation.time_start_ms ?? 0;
    const originalEnd = annotation.time_end_ms ?? null;
    let nextStart = originalStart;
    let nextEnd = originalEnd;
    const updateFromPointer = (clientX: number) => {
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const ms = Math.round(ratio * effectiveDuration);
      if (edge === 'start') {
        nextStart = nextEnd !== null ? Math.min(ms, nextEnd) : ms;
      } else {
        nextEnd = Math.max(ms, nextStart);
      }
      setDragRange({ id: annotation.id, start: nextStart, end: nextEnd });
      setCurrentMs(edge === 'start' ? nextStart : nextEnd ?? nextStart);
    };
    updateFromPointer(event.clientX);
    const onMove = (moveEvent: PointerEvent) => updateFromPointer(moveEvent.clientX);
    const onUp = async () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragRange(null);
      if (nextStart === originalStart && nextEnd === originalEnd) return;
      await onUpdateRange(
        annotation.id,
        Math.round(nextStart),
        nextEnd === null ? null : Math.round(nextEnd),
      );
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const spanLeft =
    inMs !== null
      ? `${(Math.min(inMs, outMs ?? currentMs) / effectiveDuration) * 100}%`
      : '0%';
  const spanWidth =
    inMs !== null
      ? `${(Math.abs((outMs ?? currentMs) - inMs) / effectiveDuration) * 100}%`
      : '0%';

  return (
    <div {...stylex.props(styles.bar)} onClick={(e) => e.stopPropagation()}>
      <div {...stylex.props(styles.row)} style={{ justifyContent: 'space-between' }}>
        <div {...stylex.props(styles.row)}>
          <Clock size={13} color={praxisVars.accentPrimary} />
          <PraxisText size="xs" weight="semibold">
            Timeline Markup ({timelineAnnotations.length})
          </PraxisText>
          <PraxisBadge label={`${formatMs(currentMs)} / ${formatMs(effectiveDuration)}`} variant="neutral" />
          <PraxisBadge label={`Frame ${currentFrame}`} variant="info" />
          {inMs !== null && (
            <PraxisBadge
              label={`Range: ${formatMs(inMs)} - ${formatMs(outMs ?? currentMs)}`}
              variant="warning"
            />
          )}
        </div>
        <div {...stylex.props(styles.row)}>
          <div style={{ width: '92px' }}>
            <PraxisSelect
              ariaLabel="Timeline FPS"
              value={String(fps)}
              onChange={(v) => setFps(Number(v) || 24)}
              options={[
                { value: '24', label: '24 fps' },
                { value: '30', label: '30 fps' },
                { value: '60', label: '60 fps' },
              ]}
            />
          </div>
          <PraxisButton
            label="Set In"
            variant="ghost"
            icon={<Flag size={11} />}
            onClick={() => setInMs(currentMs)}
          />
          <PraxisButton
            label="Set Out"
            variant="ghost"
            icon={<Flag size={11} />}
            onClick={() => setOutMs(currentMs)}
          />
          {(inMs !== null || outMs !== null) && (
            <PraxisButton
              label="Clear"
              variant="ghost"
              onClick={() => {
                setInMs(null);
                setOutMs(null);
              }}
            />
          )}
        </div>
      </div>

      {/* Scrubber track */}
      <div {...stylex.props(styles.trackWrap)} data-timeline-track onClick={handleScrub}>
        {inMs !== null && (
          <div {...stylex.props(styles.pendingSpan)} style={{ left: spanLeft, width: spanWidth }} />
        )}
        {timelineAnnotations.map((c) => {
          const dragging = dragRange?.id === c.id;
          const start = dragging ? dragRange.start : (c.time_start_ms ?? 0);
          const end = dragging ? dragRange.end : (c.time_end_ms ?? null);
          const leftPct = `${Math.max(0, Math.min(100, (start / effectiveDuration) * 100))}%`;
          if (end !== null && end > start) {
            const wPct = `${Math.max(0.8, Math.min(100, ((end - start) / effectiveDuration) * 100))}%`;
            return (
              <div
                key={c.id}
                title={`${formatMs(start)} - ${formatMs(end)}: ${c.text}`}
                {...stylex.props(styles.spanBar)}
                style={{ left: leftPct, width: wPct }}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setCurrentMs(start);
                  onJumpToMs?.(start);
                }}
              >
                <div
                  {...stylex.props(styles.rangeHandle)}
                  style={{ left: '0%' }}
                  aria-label="Drag annotation start"
                  onPointerDown={(ev) => beginRangeDrag(ev, c, 'start')}
                  onClick={(ev) => ev.stopPropagation()}
                />
                <div
                  {...stylex.props(styles.rangeHandle)}
                  style={{ left: '100%' }}
                  aria-label="Drag annotation end"
                  onPointerDown={(ev) => beginRangeDrag(ev, c, 'end')}
                  onClick={(ev) => ev.stopPropagation()}
                />
              </div>
            );
          }
          return (
            <div
              key={c.id}
              title={`${formatMs(start)}${typeof c.frame_index === 'number' ? ` (f${c.frame_index})` : ''}: ${c.text}`}
              {...stylex.props(styles.pointPin)}
              style={{ left: leftPct }}
              onClick={(ev) => {
                ev.stopPropagation();
                setCurrentMs(start);
                onJumpToMs?.(start);
              }}
              onPointerDown={(ev) => beginRangeDrag(ev, c, 'start')}
            />
          );
        })}
        <div
          {...stylex.props(styles.playhead)}
          style={{ left: `${Math.max(0, Math.min(100, (currentMs / effectiveDuration) * 100))}%` }}
        />
      </div>

      <div {...stylex.props(styles.row)}>
        <div style={{ flex: 1, minWidth: '180px' }}>
          <PraxisTextInput
            placeholder={
              inMs !== null
                ? 'Add long-range annotation across selected In/Out span...'
                : `Add note at ${formatMs(currentMs)} (frame ${currentFrame})...`
            }
            value={draft}
            onChange={setDraft}
            onEnter={() => void handleSubmit()}
          />
        </div>
        <PraxisButton
          label={inMs !== null && outMs !== null ? 'Add Span Note' : 'Pin at Time'}
          variant="primary"
          icon={<Plus size={12} />}
          isDisabled={busy || !draft.trim()}
          onClick={() => void handleSubmit()}
        />
      </div>

      {timelineAnnotations.length > 0 && (
        <div {...stylex.props(styles.listScroll)}>
          {timelineAnnotations.map((c) => {
            const start = c.time_start_ms ?? 0;
            const end = c.time_end_ms ?? null;
            const stamp =
              end !== null && end > start
                ? `${formatMs(start)}-${formatMs(end)}`
                : typeof c.frame_index === 'number'
                  ? `${formatMs(start)} · f${c.frame_index}`
                  : formatMs(start);
            return (
              <div
                key={c.id}
                {...stylex.props(styles.chip)}
                onClick={() => {
                  setCurrentMs(start);
                  onJumpToMs?.(start);
                }}
              >
                <PraxisBadge label={stamp} variant={end ? 'warning' : 'info'} />
                <PraxisText size="xs" maxLines={1}>
                  {c.text}
                </PraxisText>
                <PraxisIconButton
                  variant="ghost"
                  icon={<Trash2 size={11} />}
                  ariaLabel="Delete timeline note"
                  onClick={() => void onDelete(c.id)}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
