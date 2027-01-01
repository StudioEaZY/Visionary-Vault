import React, { useRef, useState } from 'react';
import { MousePointer2, MoveUpRight, Pencil, Square, Circle, MapPin, Type, Trash2 } from 'lucide-react';
import type { EntryAnnotationDto } from '../../transport';

export type EntryAnnotationKind = EntryAnnotationDto['kind'];

export interface MarkupOverlayProps {
  annotations: EntryAnnotationDto[];
  activeTool: 'select' | EntryAnnotationKind;
  color: string;
  strokeWidth?: number;
  interactive: boolean;
  onToolChange?: (tool: 'select' | EntryAnnotationKind) => void;
  onColorChange?: (color: string) => void;
  onAdd: (payload: {
    kind: EntryAnnotationKind;
    text: string;
    geometry: Record<string, unknown>;
    style: { color: string; strokeWidth: number; opacity: number };
  }) => Promise<void> | void;
  onDelete?: (annotationId: string) => Promise<void> | void;
  showToolbar?: boolean;
}

const COLORS = ['#ffb347', '#ef4444', '#38bdf8', '#22c55e', '#f8fafc'];

export const MarkupOverlay: React.FC<MarkupOverlayProps> = ({
  annotations,
  activeTool,
  color,
  strokeWidth = 2.5,
  interactive,
  onToolChange,
  onColorChange,
  onAdd,
  onDelete,
  showToolbar = false,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<{
    kind: EntryAnnotationKind;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    points: Array<[number, number]>;
  } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const toNorm = (e: React.PointerEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive || activeTool === 'select' || e.button !== 0) return;
    e.stopPropagation();
    const pt = toNorm(e);
    if (activeTool === 'pin' || activeTool === 'note') {
      const note = window.prompt('Add feedback note:', '') ?? '';
      if (!note.trim() && activeTool === 'note') return;
      void onAdd({
        kind: activeTool,
        text: note.trim(),
        geometry: { x: pt.x, y: pt.y },
        style: { color, strokeWidth, opacity: 1 },
      });
      return;
    }
    if (activeTool === 'text') {
      const text = window.prompt('Enter annotation text:', '') ?? '';
      if (!text.trim()) return;
      void onAdd({
        kind: 'text',
        text: text.trim(),
        geometry: { x: pt.x, y: pt.y },
        style: { color, strokeWidth, opacity: 1 },
      });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft({
      kind: activeTool,
      x0: pt.x,
      y0: pt.y,
      x1: pt.x,
      y1: pt.y,
      points: [[pt.x, pt.y]],
    });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draft) return;
    e.stopPropagation();
    const pt = toNorm(e);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            x1: pt.x,
            y1: pt.y,
            points: prev.kind === 'freehand' ? [...prev.points, [pt.x, pt.y]] : prev.points,
          }
        : null,
    );
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draft) return;
    e.stopPropagation();
    const cur = draft;
    setDraft(null);
    const minX = Math.min(cur.x0, cur.x1);
    const minY = Math.min(cur.y0, cur.y1);
    const w = Math.abs(cur.x1 - cur.x0);
    const h = Math.abs(cur.y1 - cur.y0);
    const style = { color, strokeWidth, opacity: 1 };

    if (cur.kind === 'freehand') {
      if (cur.points.length < 2) return;
      void onAdd({
        kind: 'freehand',
        text: '',
        geometry: { points: cur.points.map(([x, y]) => ({ x, y })) },
        style,
      });
    } else if (cur.kind === 'arrow') {
      if (w < 0.01 && h < 0.01) return;
      void onAdd({
        kind: 'arrow',
        text: '',
        geometry: { x1: cur.x0, y1: cur.y0, x2: cur.x1, y2: cur.y1 },
        style,
      });
    } else if (w > 0.01 && h > 0.01) {
      void onAdd({
        kind: cur.kind,
        text: '',
        geometry: { x: minX, y: minY, w, h },
        style,
      });
    }
  };

  const renderShape = (ann: EntryAnnotationDto) => {
    const g = ann.geometry as Record<string, unknown>;
    const stroke = ann.style?.color ?? '#ffb347';
    const sw = (ann.style?.strokeWidth ?? 2.5) * 0.35;
    const isSel = selectedId === ann.id;
    const selectProps = interactive
      ? {
          style: { cursor: 'pointer', pointerEvents: 'all' as const },
          onClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            setSelectedId((cur) => (cur === ann.id ? null : ann.id));
          },
        }
      : { style: { pointerEvents: 'none' as const } };

    if (ann.kind === 'pin' || ann.kind === 'note') {
      const x = Number(g.x ?? 0.5) * 100;
      const y = Number(g.y ?? 0.5) * 100;
      return (
        <g key={ann.id} {...selectProps}>
          <circle cx={x} cy={y} r={isSel ? 2.8 : 2.2} fill={stroke} stroke="#0c0e13" strokeWidth={0.45} />
          {ann.text && (
            <title>{ann.text}</title>
          )}
        </g>
      );
    }
    if (ann.kind === 'text') {
      const x = Number(g.x ?? 0.5) * 100;
      const y = Number(g.y ?? 0.5) * 100;
      return (
        <text
          key={ann.id}
          x={x}
          y={y}
          fill={stroke}
          fontSize={3.6}
          fontWeight={700}
          paintOrder="stroke"
          stroke="#0c0e13"
          strokeWidth={0.6}
          {...selectProps}
        >
          {ann.text}
        </text>
      );
    }
    if (ann.kind === 'arrow') {
      const x1 = Number(g.x1 ?? 0) * 100;
      const y1 = Number(g.y1 ?? 0) * 100;
      const x2 = Number(g.x2 ?? 0) * 100;
      const y2 = Number(g.y2 ?? 0) * 100;
      return (
        <line
          key={ann.id}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={stroke}
          strokeWidth={isSel ? sw * 1.4 : sw}
          markerEnd="url(#vvault-markup-arrow)"
          {...selectProps}
        />
      );
    }
    if (ann.kind === 'freehand' && Array.isArray(g.points)) {
      const pts = (g.points as Array<unknown>)
        .map((p) => {
          if (Array.isArray(p) && p.length >= 2) {
            return `${Number(p[0]) * 100},${Number(p[1]) * 100}`;
          }
          if (p && typeof p === 'object') {
            const o = p as { x?: unknown; y?: unknown };
            return `${Number(o.x ?? 0) * 100},${Number(o.y ?? 0) * 100}`;
          }
          return null;
        })
        .filter((s): s is string => s !== null)
        .join(' ');
      return (
        <polyline
          key={ann.id}
          points={pts}
          fill="none"
          stroke={stroke}
          strokeWidth={isSel ? sw * 1.4 : sw}
          strokeLinecap="round"
          strokeLinejoin="round"
          {...selectProps}
        />
      );
    }
    if (ann.kind === 'ellipse') {
      const x = Number(g.x ?? 0) * 100;
      const y = Number(g.y ?? 0) * 100;
      const w = Number(g.w ?? 0.1) * 100;
      const h = Number(g.h ?? 0.1) * 100;
      return (
        <ellipse
          key={ann.id}
          cx={x + w / 2}
          cy={y + h / 2}
          rx={w / 2}
          ry={h / 2}
          fill="none"
          stroke={stroke}
          strokeWidth={isSel ? sw * 1.4 : sw}
          {...selectProps}
        />
      );
    }
    const x = Number(g.x ?? 0) * 100;
    const y = Number(g.y ?? 0) * 100;
    const w = Number(g.w ?? 0.1) * 100;
    const h = Number(g.h ?? 0.1) * 100;
    return (
      <rect
        key={ann.id}
        x={x}
        y={y}
        width={w}
        height={h}
        fill={ann.kind === 'region_note' ? 'rgba(255,179,71,0.12)' : 'none'}
        stroke={stroke}
        strokeWidth={isSel ? sw * 1.4 : sw}
        rx={0.8}
        {...selectProps}
      >
        {ann.text && <title>{ann.text}</title>}
      </rect>
    );
  };

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 12 }}>
      <svg
        ref={svgRef}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{
          width: '100%',
          height: '100%',
          pointerEvents: interactive ? 'all' : 'none',
          cursor: interactive && activeTool !== 'select' ? 'crosshair' : 'default',
        }}
      >
        <defs>
          <marker
            id="vvault-markup-arrow"
            markerWidth="4"
            markerHeight="4"
            refX="3.2"
            refY="2"
            orient="auto"
          >
            <polygon points="0 0, 4 2, 0 4" fill={color} />
          </marker>
        </defs>
        {annotations.map(renderShape)}
        {draft && draft.kind === 'freehand' && (
          <polyline
            points={draft.points.map(([px, py]) => `${px * 100},${py * 100}`).join(' ')}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth * 0.35}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {draft && draft.kind === 'arrow' && (
          <line
            x1={draft.x0 * 100}
            y1={draft.y0 * 100}
            x2={draft.x1 * 100}
            y2={draft.y1 * 100}
            stroke={color}
            strokeWidth={strokeWidth * 0.35}
            markerEnd="url(#vvault-markup-arrow)"
          />
        )}
        {draft && draft.kind === 'rectangle' && (
          <rect
            x={Math.min(draft.x0, draft.x1) * 100}
            y={Math.min(draft.y0, draft.y1) * 100}
            width={Math.abs(draft.x1 - draft.x0) * 100}
            height={Math.abs(draft.y1 - draft.y0) * 100}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth * 0.35}
          />
        )}
        {draft && draft.kind === 'ellipse' && (
          <ellipse
            cx={((draft.x0 + draft.x1) / 2) * 100}
            cy={((draft.y0 + draft.y1) / 2) * 100}
            rx={(Math.abs(draft.x1 - draft.x0) / 2) * 100}
            ry={(Math.abs(draft.y1 - draft.y0) / 2) * 100}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth * 0.35}
          />
        )}
      </svg>

      {showToolbar && interactive && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 8,
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '4px 6px',
            borderRadius: 8,
            backgroundColor: 'rgba(15, 18, 24, 0.92)',
            border: '1px solid rgba(255,255,255,0.16)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            pointerEvents: 'all',
          }}
        >
          {(
            [
              ['select', MousePointer2, 'Select'],
              ['freehand', Pencil, 'Draw'],
              ['rectangle', Square, 'Rect'],
              ['ellipse', Circle, 'Ellipse'],
              ['arrow', MoveUpRight, 'Arrow'],
              ['pin', MapPin, 'Pin'],
              ['text', Type, 'Text'],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              type="button"
              title={label}
              onClick={() => onToolChange?.(id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 24,
                height: 24,
                borderRadius: 5,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: activeTool === id ? 'rgba(71,158,245,0.28)' : 'transparent',
                color: activeTool === id ? '#60a5fa' : '#cbd5e1',
              }}
            >
              <Icon size={13} />
            </button>
          ))}
          <div style={{ width: 1, height: 14, backgroundColor: 'rgba(255,255,255,0.14)', margin: '0 2px' }} />
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              title={c}
              onClick={() => onColorChange?.(c)}
              style={{
                width: 14,
                height: 14,
                borderRadius: '50%',
                border: color === c ? '2px solid #fff' : '1px solid rgba(255,255,255,0.28)',
                backgroundColor: c,
                cursor: 'pointer',
                padding: 0,
              }}
            />
          ))}
          {selectedId && onDelete && (
            <button
              type="button"
              title="Delete selected annotation"
              onClick={() => {
                const id = selectedId;
                setSelectedId(null);
                void onDelete(id);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 24,
                height: 24,
                borderRadius: 5,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: 'rgba(239,68,68,0.2)',
                color: '#f87171',
                marginLeft: 2,
              }}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
