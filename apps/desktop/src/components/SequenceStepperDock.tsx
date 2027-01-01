import React from 'react';
import * as stylex from '@stylexjs/stylex';
import { ArrowRight, ChevronLeft, ChevronRight, Layers } from 'lucide-react';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport, type SequenceDto } from '../transport';
import { RELATION_TYPES } from '../relations/relationHelpers';

export interface SequenceStepperDockProps {
  sequence: SequenceDto;
  currentEntryId: number;
  sourcePeer?: { entryId: number; label: string } | null;
  onJump: (entryId: number) => void;
  hasTimelineBar?: boolean;
}

const styles = stylex.create({
  anchor: {
    position: 'fixed',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 62,
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    maxWidth: 'min(92vw, 760px)',
    pointerEvents: 'auto',
  },
  dock: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '8px 10px',
    borderRadius: '12px',
    backgroundColor: 'rgba(14, 16, 20, 0.88)',
    backdropFilter: 'blur(20px) saturate(150%)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    boxShadow: '0 14px 40px rgba(0, 0, 0, 0.5)',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
    minWidth: 0,
  },
  topRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '16px',
    fontSize: '11.5px',
  },
  titleGroup: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    color: '#e2e8f0',
    fontWeight: 600,
    whiteSpace: 'nowrap',
  },
  muted: {
    color: 'rgba(226, 232, 240, 0.6)',
    fontWeight: 500,
  },
  navGroup: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
  },
  navBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    padding: '2px 7px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    color: '#f1f5f9',
    fontSize: '11px',
    fontWeight: 600,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(99, 102, 241, 0.25)',
      borderColor: 'rgba(99, 102, 241, 0.6)',
    },
    ':disabled': {
      opacity: 0.35,
      cursor: 'default',
    },
  },
  strip: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    overflowX: 'auto',
    maxWidth: 'min(74vw, 560px)',
  },
  thumbBtn: {
    position: 'relative',
    flexShrink: 0,
    width: '68px',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    padding: '2px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    cursor: 'pointer',
    textAlign: 'left',
  },
  thumbBtnActive: {
    borderColor: '#6366f1',
    boxShadow: '0 0 0 1px #6366f1, 0 0 14px rgba(99, 102, 241, 0.45)',
    backgroundColor: 'rgba(99, 102, 241, 0.16)',
  },
  thumbImg: {
    width: '100%',
    height: '38px',
    borderRadius: '4px',
    objectFit: 'cover',
    display: 'block',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  thumbLabel: {
    fontSize: '9.5px',
    color: 'rgba(226, 232, 240, 0.78)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    width: '100%',
    textAlign: 'center',
  },
  sourcePill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '8px 11px',
    borderRadius: '10px',
    backgroundColor: 'rgba(14, 16, 20, 0.88)',
    backdropFilter: 'blur(20px)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(20, 184, 166, 0.45)',
    color: '#ccfbf1',
    fontSize: '11.5px',
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    maxWidth: '220px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
    ':hover': {
      backgroundColor: 'rgba(20, 184, 166, 0.2)',
    },
  },
});

export const SequenceStepperDock: React.FC<SequenceStepperDockProps> = ({
  sequence,
  currentEntryId,
  sourcePeer,
  onJump,
  hasTimelineBar = false,
}) => {
  const idx = Math.max(0, sequence.items.findIndex((it) => it.id === currentEntryId));
  const prevItem = idx > 0 ? sequence.items[idx - 1] : null;
  const nextItem = idx < sequence.items.length - 1 ? sequence.items[idx + 1] : null;

  return (
    <div
      {...stylex.props(styles.anchor)}
      style={{ bottom: hasTimelineBar ? 92 : 18 }}
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div {...stylex.props(styles.dock)}>
        <div {...stylex.props(styles.topRow)}>
          <span {...stylex.props(styles.titleGroup)}>
            <ArrowRight size={12} color={RELATION_TYPES.sequence.color} />
            <span>Sequence</span>
            {sequence.label ? <span {...stylex.props(styles.muted)}>· {sequence.label}</span> : null}
            <span {...stylex.props(styles.muted)}>
              · {idx + 1} / {sequence.items.length}
            </span>
          </span>
          <div {...stylex.props(styles.navGroup)}>
            <button
              type="button"
              disabled={!prevItem}
              onClick={() => prevItem && onJump(prevItem.id)}
              {...stylex.props(styles.navBtn)}
              title="Previous in Sequence ([)"
            >
              <ChevronLeft size={11} />
              <span>[ Prev</span>
            </button>
            <button
              type="button"
              disabled={!nextItem}
              onClick={() => nextItem && onJump(nextItem.id)}
              {...stylex.props(styles.navBtn)}
              title="Next in Sequence (])"
            >
              <span>Next ]</span>
              <ChevronRight size={11} />
            </button>
          </div>
        </div>
        <div {...stylex.props(styles.strip)}>
          {sequence.items.map((item, i) => (
            <React.Fragment key={item.id}>
              <button
                type="button"
                onClick={() => onJump(item.id)}
                {...stylex.props(styles.thumbBtn, item.id === currentEntryId && styles.thumbBtnActive)}
                title={`${i + 1}. ${item.title}`}
              >
                <img
                  src={vaultTransport.resolveThumbUrl(item.id, '')}
                  alt={item.title}
                  draggable={false}
                  {...stylex.props(styles.thumbImg)}
                />
                <span {...stylex.props(styles.thumbLabel)}>{item.title}</span>
              </button>
              {i < sequence.items.length - 1 && (
                <ArrowRight size={10} color="rgba(226,232,240,0.4)" style={{ flexShrink: 0 }} />
              )}
            </React.Fragment>
          ))}
        </div>
      </div>

      {sourcePeer && (
        <button
          type="button"
          onClick={() => onJump(sourcePeer.entryId)}
          {...stylex.props(styles.sourcePill)}
          title={`Jump to Source: ${sourcePeer.label}`}
        >
          <Layers size={12} color={RELATION_TYPES.source_variant.color} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            Source: {sourcePeer.label}
          </span>
        </button>
      )}
    </div>
  );
};
