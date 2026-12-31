import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { AlertTriangle, Trash2 } from 'lucide-react';
import {
  PraxisAdaptiveDialog,
  PraxisBadge,
  PraxisButton,
  PraxisSegmented,
  PraxisSurface,
  PraxisText,
} from '@praxis/core';
import { useI18n } from '../i18n/i18nStore';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import {
  vaultTransport,
  type FolderDeleteImpactDto,
  type TrashPolicy,
} from '../transport';

const styles = stylex.create({
  bodyCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  statRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
});

export const FolderDeleteModal: React.FC = () => {
  const { t } = useI18n();
  const modal = useVaultStore((s) => s.folderDeleteModal);
  const setModal = useVaultStore((s) => s.setFolderDeleteModal);
  const softDeleteFolder = useVaultStore((s) => s.softDeleteFolder);
  const batchTrashFolders = useVaultStore((s) => s.batchTrashFolders);

  const [impact, setImpact] = useState<FolderDeleteImpactDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [policy, setPolicy] = useState<TrashPolicy>('14d');
  const [deleting, setDeleting] = useState(false);

  const targetIds =
    modal.folderIds && modal.folderIds.length > 0
      ? modal.folderIds
      : modal.folderId
        ? [modal.folderId]
        : [];
  const isBatch = targetIds.length > 1;

  useEffect(() => {
    if (!modal.open || targetIds.length === 0) {
      setImpact(null);
      return;
    }
    if (isBatch) {
      setImpact(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void vaultTransport
      .query<FolderDeleteImpactDto>('folder.delete_impact_preview', {
        folder_id: targetIds[0],
      })
      .then((res) => setImpact(res))
      .catch(() => setImpact(null))
      .finally(() => setLoading(false));
  }, [modal.open, isBatch, targetIds.join(',')]);

  const handleConfirm = async () => {
    if (targetIds.length === 0) return;
    setDeleting(true);
    try {
      if (isBatch) {
        await batchTrashFolders(targetIds, policy);
      } else {
        await softDeleteFolder(targetIds[0], policy);
      }
      setModal({ open: false, folderId: null, folderIds: [], folderName: '' });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <PraxisAdaptiveDialog
      isOpen={modal.open}
      onOpenChange={(open) => setModal({ ...modal, open })}
      title={isBatch ? `Trash ${targetIds.length} Folders` : `Trash Folder "${modal.folderName}"`}
    >
      <div {...stylex.props(styles.bodyCol)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <AlertTriangle size={16} color="#f59e0b" />
          <PraxisText size="sm">
            Virtual folder deletion never deletes files on disk - assets move to Trash according to retention policy.
          </PraxisText>
        </div>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          {loading ? (
            <PraxisText size="xs" color="secondary">
              Calculating subtree impact...
            </PraxisText>
          ) : impact ? (
            <div {...stylex.props(styles.bodyCol)}>
              <div {...stylex.props(styles.statRow)}>
                <PraxisText size="xs" color="secondary">
                  Folders affected (including subfolders)
                </PraxisText>
                <PraxisBadge label={`${impact.affected_folder_count}`} variant="neutral" />
              </div>
              <div {...stylex.props(styles.statRow)}>
                <PraxisText size="xs" color="secondary">
                  Entries uniquely in this subtree (will enter Trash)
                </PraxisText>
                <PraxisBadge
                  label={`${impact.will_trash_count}`}
                  variant={impact.will_trash_count > 0 ? 'warning' : 'neutral'}
                />
              </div>
              <div {...stylex.props(styles.statRow)}>
                <PraxisText size="xs" color="secondary">
                  Multi-folder entries preserved in active folders
                </PraxisText>
                <PraxisBadge label={`${impact.preserved_count}`} variant="success" />
              </div>
            </div>
          ) : isBatch ? (
            <PraxisText size="xs" color="secondary">
              {targetIds.length} selected folders and their nested subfolders will be moved to Trash. Assets shared with other active folders are preserved.
            </PraxisText>
          ) : (
            <PraxisText size="xs" color="secondary">
              Impact summary unavailable.
            </PraxisText>
          )}
        </PraxisSurface>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <PraxisText size="xs" color="secondary">
            Trash Retention Policy
          </PraxisText>
          <PraxisSegmented
            ariaLabel="Trash Retention Policy"
            value={policy}
            onChange={(v) => setPolicy(v as TrashPolicy)}
            options={[
              { value: 'today', label: 'Today' },
              { value: '7d', label: '7d' },
              { value: '14d', label: '14d' },
              { value: '30d', label: '30d' },
              { value: '60d', label: '60d' },
              { value: 'forever', label: 'Forever' },
            ]}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <PraxisButton
            label={t('common.cancel')}
            variant="ghost"
            onClick={() => setModal({ open: false, folderId: null, folderIds: [], folderName: '' })}
          />
          <PraxisButton
            label={deleting ? 'Moving...' : isBatch ? `Move ${targetIds.length} Folders to Trash` : 'Move Folder to Trash'}
            variant="primary"
            icon={<Trash2 size={14} />}
            isDisabled={deleting}
            onClick={() => void handleConfirm()}
          />
        </div>
      </div>
    </PraxisAdaptiveDialog>
  );
};
