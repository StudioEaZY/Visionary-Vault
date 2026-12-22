import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { FolderOpen, HardDrive, Link2, RotateCcw } from 'lucide-react';
import { PraxisBadge, PraxisButton, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { StudioDialog } from './StudioDialog';
import { vaultTransport, type RevealTargetDto } from '../transport';
import { useVaultStore } from '../store/vaultStore';

const styles = stylex.create({
  summaryRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '8px 10px',
    borderRadius: '8px',
    backgroundColor: praxisVars.surfacePanel,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    marginBottom: '10px',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '10px 12px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
  },
  rowInfo: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    minWidth: 0,
    flex: 1,
  },
});

/**
 * Smart 1-click reveal: if only one physical file exists (and there's no missing
 * external original to restore), opens OS Explorer directly without showing a modal.
 */
export async function smartRevealEntry(
  entryId: number,
  openModal: (entryId: number) => void,
  onError: (msg: string) => void,
): Promise<void> {
  try {
    const info = await vaultTransport.revealTargets(entryId);
    const existing = info.locations.filter((loc) => loc.exists);
    if (info.existing_count === 1 && !info.can_restore_to_original && existing[0]) {
      await vaultTransport.revealPath(existing[0].path);
      return;
    }
    openModal(entryId);
  } catch (err) {
    onError(err instanceof Error ? err.message : String(err));
  }
}

export const RevealTargetsModal: React.FC<{
  entryId: number | null;
  onClose: () => void;
}> = ({ entryId, onClose }) => {
  const addToast = useVaultStore((s) => s.addToast);
  const loadEntryDetail = useVaultStore((s) => s.loadEntryDetail);
  const [targets, setTargets] = useState<RevealTargetDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (entryId === null) {
      setTargets(null);
      return;
    }
    let alive = true;
    setLoading(true);
    void vaultTransport
      .revealTargets(entryId)
      .then((res) => {
        if (alive) setTargets(res);
      })
      .catch((err) => {
        if (alive) addToast(err instanceof Error ? err.message : String(err), 'error');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [entryId, addToast]);

  const reveal = async (path: string) => {
    try {
      await vaultTransport.revealPath(path);
      onClose();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleRestore = async () => {
    if (entryId === null) return;
    setRestoring(true);
    try {
      const res = await vaultTransport.restoreToLastPath(entryId);
      addToast(`Restored file to ${res.path}`, 'success');
      await loadEntryDetail(entryId);
      const next = await vaultTransport.revealTargets(entryId);
      setTargets(next);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRestoring(false);
    }
  };

  const summaryLabel = targets
    ? targets.existing_count <= 1 && targets.hardlink_count <= 1
      ? 'Normal · 1 file'
      : `${targets.existing_count} location${targets.existing_count === 1 ? '' : 's'} · ${targets.hardlink_count} OS hardlink${targets.hardlink_count === 1 ? '' : 's'}`
    : '';

  return (
    <StudioDialog
      isOpen={entryId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Reveal in Explorer"
      subtitle="Choose which physical file location to open in your file manager."
      width="min(540px, 92vw)"
      footer={<PraxisButton label="Close" variant="ghost" onClick={onClose} />}
    >
      {loading ? (
        <PraxisText size="xs" color="secondary">
          Checking filesystem locations...
        </PraxisText>
      ) : !targets ? (
        <PraxisText size="xs" color="secondary">
          No filesystem targets found for this entry.
        </PraxisText>
      ) : (
        <>
          <div {...stylex.props(styles.summaryRow)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Link2 size={13} />
              <PraxisText size="xs" weight="semibold">
                {summaryLabel}
              </PraxisText>
            </div>
            <PraxisBadge
              label={
                targets.hardlink_count > 1 || targets.existing_count > 1
                  ? 'MULTI-LINKED'
                  : targets.existing_count === 1
                    ? 'SINGLE FILE'
                    : 'MISSING'
              }
              variant={
                targets.hardlink_count > 1 || targets.existing_count > 1
                  ? 'info'
                  : targets.existing_count === 1
                    ? 'success'
                    : 'warning'
              }
            />
          </div>

          <div {...stylex.props(styles.list)}>
            {targets.locations.map((loc, idx) => (
              <div key={`${loc.kind}:${loc.path}:${idx}`} {...stylex.props(styles.row)}>
                <div {...stylex.props(styles.rowInfo)}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {loc.kind === 'original' ? <HardDrive size={13} /> : <FolderOpen size={13} />}
                    <PraxisText size="xs" weight="semibold">
                      {loc.label}
                    </PraxisText>
                    <PraxisBadge
                      label={loc.exists ? 'PRESENT' : 'MISSING'}
                      variant={loc.exists ? 'success' : 'warning'}
                    />
                    {loc.exists && loc.hardlink_count > 1 && (
                      <PraxisBadge label={`${loc.hardlink_count} links`} variant="info" />
                    )}
                  </div>
                  <PraxisText type="code" size="xs" color="secondary" maxLines={2}>
                    {loc.path}
                  </PraxisText>
                </div>
                {loc.exists ? (
                  <PraxisButton
                    label="Reveal"
                    variant={idx === 0 ? 'primary' : 'secondary'}
                    icon={<FolderOpen size={12} />}
                    onClick={() => void reveal(loc.path)}
                  />
                ) : loc.kind === 'original' && targets.can_restore_to_original ? (
                  <PraxisButton
                    label={restoring ? 'Restoring...' : 'Restore Here'}
                    variant="secondary"
                    icon={<RotateCcw size={12} />}
                    isDisabled={restoring}
                    onClick={() => void handleRestore()}
                  />
                ) : null}
              </div>
            ))}

            {targets.locations.length === 0 && (
              <div {...stylex.props(styles.row)}>
                <PraxisText size="xs" color="secondary">
                  This entry has no physical file on disk.
                </PraxisText>
              </div>
            )}

            {targets.can_restore_to_original &&
              !targets.locations.some((loc) => loc.kind === 'original') &&
              targets.last_known_path && (
                <div {...stylex.props(styles.row)}>
                  <div {...stylex.props(styles.rowInfo)}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <HardDrive size={13} />
                      <PraxisText size="xs" weight="semibold">
                        Last Known Original Location
                      </PraxisText>
                      <PraxisBadge label="MISSING" variant="warning" />
                    </div>
                    <PraxisText type="code" size="xs" color="secondary" maxLines={2}>
                      {targets.last_known_path}
                    </PraxisText>
                  </div>
                  <PraxisButton
                    label={restoring ? 'Restoring...' : 'Restore Here'}
                    variant="secondary"
                    icon={<RotateCcw size={12} />}
                    isDisabled={restoring}
                    onClick={() => void handleRestore()}
                  />
                </div>
              )}
          </div>
        </>
      )}
    </StudioDialog>
  );
};
