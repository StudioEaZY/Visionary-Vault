import React from 'react';
import { FolderTree, Inbox, Trash2 } from 'lucide-react';
import { PraxisButton, PraxisText } from '@praxis/core';
import { useConfirmStore } from '../store/confirmStore';
import { StudioDialog } from './StudioDialog';

const POLICY_LABELS: Record<string, string> = {
  today: 'End of Today',
  '7d': '7 Days',
  '14d': '14 Days',
  '30d': '30 Days',
  '60d': '60 Days',
  forever: 'Forever',
};

export const WorkspaceConfirmDialogs: React.FC = () => {
  const trashConfirm = useConfirmStore((s) => s.trashConfirm);
  const resolveTrashConfirm = useConfirmStore((s) => s.resolveTrashConfirm);
  const pasteConfirm = useConfirmStore((s) => s.pasteConfirm);
  const resolvePasteConfirm = useConfirmStore((s) => s.resolvePasteConfirm);

  return (
    <>
      {trashConfirm && (
        <StudioDialog
          isOpen={true}
          onOpenChange={(open) => {
            if (!open) resolveTrashConfirm(false);
          }}
          title="Move to Trash"
          subtitle={`Retention policy: ${POLICY_LABELS[trashConfirm.policy] ?? trashConfirm.policy}`}
          width="min(460px, 92vw)"
          footer={
            <>
              <PraxisButton
                label="Cancel"
                variant="ghost"
                onClick={() => resolveTrashConfirm(false)}
              />
              <PraxisButton
                label={`Move ${trashConfirm.count === 1 ? 'Item' : `${trashConfirm.count} Items`} to Trash`}
                variant="primary"
                icon={<Trash2 size={13} />}
                onClick={() => resolveTrashConfirm(true)}
              />
            </>
          }
        >
          <PraxisText size="sm" color="secondary">
            Move{' '}
            <strong>
              {trashConfirm.count === 1 ? 'this item' : `${trashConfirm.count} items`}
            </strong>{' '}
            to Trash? You can restore them anytime before the retention window expires.
          </PraxisText>
        </StudioDialog>
      )}

      {pasteConfirm && (
        <StudioDialog
          isOpen={true}
          onOpenChange={(open) => {
            if (!open) resolvePasteConfirm(null);
          }}
          title="No Folder Selected"
          subtitle={
            pasteConfirm.context === 'internal'
              ? 'Choose where pasted items should be placed.'
              : 'Choose how clipboard content should be placed in your vault.'
          }
          width="min(500px, 92vw)"
          footer={
            <>
              <PraxisButton
                label="Cancel"
                variant="ghost"
                onClick={() => resolvePasteConfirm(null)}
              />
              <PraxisButton
                label="Paste as Uncategorized"
                variant="secondary"
                icon={<Inbox size={13} />}
                onClick={() => resolvePasteConfirm('uncategorized')}
              />
              <PraxisButton
                label="Clone Folders"
                variant="primary"
                icon={<FolderTree size={13} />}
                onClick={() => resolvePasteConfirm('clone')}
              />
            </>
          }
        >
          <PraxisText size="sm" color="secondary">
            No virtual folder is currently active. Do you want to keep the original folder
            assignments (clone folders) or place the pasted content into Uncategorized?
          </PraxisText>
        </StudioDialog>
      )}
    </>
  );
};
