import React from 'react';
import { Dialog, DialogHeader, Layout, LayoutContent, LayoutFooter } from '@praxis/core';

export interface StudioDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  headerEnd?: React.ReactNode;
  footer?: React.ReactNode;
  width?: number | string;
  maxHeight?: number | string;
  contentPadding?: 0 | 0.5 | 1 | 1.5 | 2 | 3 | 4 | 5 | 6 | 8 | 10;
  children: React.ReactNode;
}

export const StudioDialog: React.FC<StudioDialogProps> = ({
  isOpen,
  onOpenChange,
  title,
  subtitle,
  headerEnd,
  footer,
  width = 'min(700px, 92vw)',
  maxHeight = '86dvh',
  contentPadding = 3,
  children,
}) => {
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width={width}
      maxHeight={maxHeight}
      padding={0}
      purpose="form"
    >
      <Layout
        header={
          <DialogHeader
            title={title}
            subtitle={subtitle}
            endContent={headerEnd}
            onOpenChange={onOpenChange}
            hasDivider
          />
        }
        content={<LayoutContent padding={contentPadding}>{children}</LayoutContent>}
        footer={
          footer ? (
            <LayoutFooter hasDivider padding={3}>
              {footer}
            </LayoutFooter>
          ) : undefined
        }
      />
    </Dialog>
  );
};
