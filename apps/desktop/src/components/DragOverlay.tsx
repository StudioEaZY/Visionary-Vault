import React from 'react';
import { Layers, Upload } from 'lucide-react';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useDndStore } from '../dnd/dragDrop';

const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 940,
  pointerEvents: 'none',
  border: `2px dashed ${praxisVars.accentPrimary}`,
  background: 'rgba(8, 12, 20, 0.24)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontFamily: praxisVars.fontUi,
  color: praxisVars.textPrimary,
};

const pillStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 10,
  padding: '10px 16px',
  borderRadius: 999,
  border: `1px solid ${praxisVars.borderStrong}`,
  background: 'rgba(15, 18, 25, 0.9)',
  backdropFilter: 'blur(18px)',
  boxShadow: '0 14px 40px rgba(0, 0, 0, 0.45)',
  fontSize: 13,
  fontWeight: 600,
};

const ghostStyle: React.CSSProperties = {
  position: 'fixed',
  zIndex: 950,
  pointerEvents: 'none',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '7px 10px',
  borderRadius: 10,
  border: `1px solid ${praxisVars.accentPrimary}`,
  background: 'rgba(15, 18, 25, 0.94)',
  boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)',
  fontFamily: praxisVars.fontUi,
  color: praxisVars.textPrimary,
  fontSize: 12,
  fontWeight: 600,
};

export const DragOverlay: React.FC = () => {
  const drag = useDndStore((s) => s.drag);
  const external = useDndStore((s) => s.external);
  const outboundEntries = useDndStore((s) => s.outboundEntries);

  if (external?.active && !outboundEntries?.length) {
    const count = external.paths.length;
    return (
      <div style={overlayStyle} aria-hidden="true">
        <div style={pillStyle}>
          <Upload size={16} color={praxisVars.accentPrimary} />
          <span>
            Drop to import {count} {count === 1 ? 'item' : 'items'}
            {external.target?.kind === 'folder' ? ' into this folder' : external.target?.kind === 'gallery' ? ' into current view' : ''}
          </span>
        </div>
      </div>
    );
  }

  if (!drag) return null;

  const label =
    drag.payload.kind === 'entries'
      ? `${drag.payload.ids.length} ${drag.payload.ids.length === 1 ? 'asset' : 'assets'}`
      : drag.payload.kind === 'folder'
        ? drag.payload.title
        : drag.payload.kind === 'tags'
          ? `${drag.payload.ids.length} ${drag.payload.ids.length === 1 ? 'tag' : 'tags'}`
          : drag.payload.title;

  return (
    <div
      style={{
        ...ghostStyle,
        left: Math.min(drag.x + 16, Math.max(12, window.innerWidth - 260)),
        top: Math.min(drag.y + 16, Math.max(12, window.innerHeight - 80)),
      }}
      aria-hidden="true"
    >
      {drag.payload.kind === 'entries' && drag.payload.thumbUrl ? (
        <img
          src={drag.payload.thumbUrl}
          alt=""
          draggable={false}
          style={{
            width: 42,
            height: 32,
            objectFit: 'contain',
            borderRadius: 4,
            background: 'rgba(255,255,255,0.05)',
          }}
        />
      ) : (
        <Layers size={15} color={praxisVars.accentPrimary} />
      )}
      <span>{label}</span>
    </div>
  );
};
