import React from 'react';
import * as stylex from '@stylexjs/stylex';
import { AlertTriangle, FolderTree, Inbox, Trash2 } from 'lucide-react';
import { PraxisButton, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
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

const styles = stylex.create({
  warningBox: {
    display: 'flex',
    gap: '10px',
    alignItems: 'flex-start',
    padding: '10px 12px',
    borderRadius: '8px',
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(245, 158, 11, 0.3)',
    marginBottom: '10px',
  },
  groupList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '10px 12px',
    borderRadius: '8px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    maxHeight: '160px',
    overflowY: 'auto',
    fontSize: '12px',
  },
});

export const WorkspaceConfirmDialogs: React.FC = () => {
  const trashConfirm = useConfirmStore((s) => s.trashConfirm);
  const resolveTrashConfirm = useConfirmStore((s) => s.resolveTrashConfirm);
  const pasteConfirm = useConfirmStore((s) => s.pasteConfirm);
  const resolvePasteConfirm = useConfirmStore((s) => s.resolvePasteConfirm);

  const groups = trashConfirm?.folderGroups ?? [];
  const hasDifferentAssignments = groups.length > 1;
  const hasMultiFolderAssignments = groups.some((g) => g.folderNames.length > 1);
  const hasConflicts = hasDifferentAssignments || hasMultiFolderAssignments;

  return (
    <>
      {trashConfirm && (
        <StudioDialog
          isOpen={true}
          onOpenChange={(open) => {
            if (!open) resolveTrashConfirm(false);
          }}
          title={`Delete ${trashConfirm.count} Item${trashConfirm.count !== 1 ? 's' : ''}?`}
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
                label="Move to Trash"
                variant="primary"
                icon={<Trash2 size={13} />}
                onClick={() => resolveTrashConfirm(true)}
              />
            </>
          }
        >
          {hasConflicts ? (
            <div>
              <div {...stylex.props(styles.warningBox)}>
                <AlertTriangle size={16} color="#f59e0b" style={{ flexShrink: 0, marginTop: 1 }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <PraxisText size="xs" weight="bold">
                    Warning: Multi-Folder Deletion
                  </PraxisText>
                  <PraxisText size="xs" color="secondary">
                    Some items belong to multiple folders. Moving them to Trash removes them from{' '}
                    <u>all</u> folder locations until restored.
                  </PraxisText>
                </div>
              </div>
              <div {...stylex.props(styles.groupList)}>
                {groups.map((group, idx) => (
                  <div key={idx} style={{ color: praxisVars.textSecondary }}>
                    <strong style={{ color: praxisVars.textPrimary }}>
                      {group.count} item{group.count !== 1 ? 's' : ''}
                    </strong>{' '}
                    in{' '}
                    <span style={{ color: praxisVars.accentPrimary }}>
                      {group.folderNames.join(', ')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <PraxisText size="sm" color="secondary">
              Move{' '}
              <strong>
                {trashConfirm.count === 1 ? 'this item' : `${trashConfirm.count} items`}
              </strong>{' '}
              to Trash? You can restore them anytime before the retention window expires.
            </PraxisText>
          )}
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
