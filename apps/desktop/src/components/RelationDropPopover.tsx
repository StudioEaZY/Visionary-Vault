import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import * as stylex from '@stylexjs/stylex';
import { ArrowRight, GitBranch, Layers, Link2 } from 'lucide-react';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { RelationKind } from '../transport/types';
import { RELATION_TYPES } from '../relations/relationHelpers';

export interface RelationDropPopoverProps {
  open: boolean;
  x: number;
  y: number;
  sourceIds: number[];
  targetId: number;
  targetLabel: string;
  onSelect: (kind: RelationKind) => void;
  onClose: () => void;
}

const styles = stylex.create({
  root: {
    position: 'fixed',
    zIndex: 960,
    minWidth: '286px',
    maxWidth: '380px',
    borderRadius: '12px',
    padding: '10px',
    backgroundColor: praxisVars.surfacePanel,
    backdropFilter: 'blur(26px) saturate(165%)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 20px 50px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    fontFamily: praxisVars.fontUi,
    color: praxisVars.textPrimary,
  },
  header: {
    fontSize: '12px',
    color: praxisVars.textSecondary,
    lineHeight: 1.35,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  headerStrong: {
    color: praxisVars.textPrimary,
    fontWeight: 600,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  pill: {
    flex: 1,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '5px',
    height: '32px',
    paddingInline: '10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textPrimary,
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transitionProperty: 'background-color, border-color, transform',
    transitionDuration: '120ms',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
      borderColor: praxisVars.borderStrong,
    },
  },
  keyBadge: {
    fontSize: '10.5px',
    fontWeight: 700,
    opacity: 0.72,
    fontFamily: 'monospace',
  },
  hint: {
    fontSize: '10.5px',
    color: praxisVars.textMuted,
  },
});

export const RelationDropPopover: React.FC<RelationDropPopoverProps> = ({
  open,
  x,
  y,
  sourceIds,
  targetLabel,
  onSelect,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === '1') {
        e.preventDefault();
        e.stopPropagation();
        onSelect('sequence');
      } else if (e.key === '2') {
        e.preventDefault();
        e.stopPropagation();
        onSelect('source_variant');
      } else if (e.key === '3') {
        e.preventDefault();
        e.stopPropagation();
        onSelect('reference');
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest('[data-relation-drop-popover="true"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, onClose, onSelect]);

  if (!open) return null;

  const left = Math.min(Math.max(12, x + 10), window.innerWidth - 360);
  const top = Math.min(Math.max(12, y + 10), window.innerHeight - 130);
  const count = sourceIds.length;

  return createPortal(
    <div
      data-relation-drop-popover="true"
      {...stylex.props(styles.root)}
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div {...stylex.props(styles.header)}>
        Link {count} item{count === 1 ? '' : 's'} to{' '}
        <span {...stylex.props(styles.headerStrong)}>{targetLabel}</span>
      </div>
      <div {...stylex.props(styles.row)}>
        <button
          type="button"
          onClick={() => onSelect('sequence')}
          {...stylex.props(styles.pill)}
          style={{ borderColor: `${RELATION_TYPES.sequence.color}66` }}
        >
          <span {...stylex.props(styles.keyBadge)}>1</span>
          <ArrowRight size={12} color={RELATION_TYPES.sequence.color} />
          <span>Sequence</span>
        </button>
        <button
          type="button"
          onClick={() => onSelect('source_variant')}
          {...stylex.props(styles.pill)}
          style={{ borderColor: `${RELATION_TYPES.source_variant.color}66` }}
        >
          <span {...stylex.props(styles.keyBadge)}>2</span>
          <Layers size={12} color={RELATION_TYPES.source_variant.color} />
          <span>Source</span>
        </button>
        <button
          type="button"
          onClick={() => onSelect('reference')}
          {...stylex.props(styles.pill)}
          style={{ borderColor: `${RELATION_TYPES.reference.color}66` }}
        >
          <span {...stylex.props(styles.keyBadge)}>3</span>
          <Link2 size={12} color={RELATION_TYPES.reference.color} />
          <span>Ref</span>
        </button>
      </div>
      <div {...stylex.props(styles.hint)}>
        <GitBranch size={10} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 4 }} />
        Press 1, 2, 3 to link or Esc to cancel
      </div>
    </div>,
    document.body,
  );
};
