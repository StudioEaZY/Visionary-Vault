import React from 'react';
import * as stylex from '@stylexjs/stylex';
import { X } from 'lucide-react';
import { Dialog, PraxisIconButton, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';

export interface StudioDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  headerEnd?: React.ReactNode;
  footer?: React.ReactNode;
  width?: number | string;
  height?: number | string;
  maxHeight?: number | string;
  dismissable?: boolean;
  contentPadding?: number | string;
  children: React.ReactNode;
}

const styles = stylex.create({
  shell: {
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    maxHeight: '86dvh',
    minHeight: 0,
    fontFamily: praxisVars.fontUi,
    color: praxisVars.textPrimary,
  },
  header: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '14px',
    padding: '16px 20px 14px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    flexShrink: 0,
  },
  titleCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    minWidth: 0,
    flex: 1,
  },
  titleText: {
    margin: 0,
    fontSize: '16px',
    fontWeight: 700,
    lineHeight: '1.25',
    color: praxisVars.textPrimary,
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0,
  },
  body: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: '16px 20px',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '8px',
    padding: '12px 20px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: praxisVars.borderSubtle,
    flexShrink: 0,
  },
});

export const StudioDialog: React.FC<StudioDialogProps> = ({
  isOpen,
  onOpenChange,
  title,
  subtitle,
  headerEnd,
  footer,
  width = 'min(700px, 92vw)',
  height,
  maxHeight = '86dvh',
  dismissable = true,
  contentPadding,
  children,
}) => {
  const ariaLabel = typeof title === 'string' ? title : 'Dialog';
  const bodyPad =
    typeof contentPadding === 'number'
      ? `${Math.max(0, contentPadding * 6)}px`
      : contentPadding;

  const handleOpenChange = (next: boolean) => {
    if (!next && !dismissable) return;
    onOpenChange(next);
  };

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={handleOpenChange}
      width={width}
      maxHeight={maxHeight}
      padding={0}
      purpose="form"
      aria-label={ariaLabel}
    >
      <div
        {...stylex.props(styles.shell)}
        style={{ height, maxHeight }}
      >
        <div {...stylex.props(styles.header)}>
          <div {...stylex.props(styles.titleCol)}>
            <h2 {...stylex.props(styles.titleText)}>{title}</h2>
            {subtitle && (
              <PraxisText size="xs" color="secondary">
                {subtitle}
              </PraxisText>
            )}
          </div>
          <div {...stylex.props(styles.headerActions)}>
            {headerEnd}
            {dismissable && (
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<X size={15} />}
                ariaLabel="Close dialog"
                onClick={() => onOpenChange(false)}
              />
            )}
          </div>
        </div>

        <div
          {...stylex.props(styles.body)}
          style={bodyPad !== undefined ? { padding: bodyPad } : undefined}
        >
          {children}
        </div>

        {footer && <div {...stylex.props(styles.footer)}>{footer}</div>}
      </div>
    </Dialog>
  );
};
