import React, { useEffect } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Clock, RotateCcw, ShieldOff, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisSelect,
  PraxisSurface,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import type { TrashPolicy } from '../transport';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
  },
  columns: {
    flex: 1,
    minHeight: 0,
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(220px, 1fr))',
    gap: '10px',
  },
  colInner: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    height: '100%',
    minHeight: 0,
  },
  colScroll: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  itemCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
});

const POLICY_COLUMNS: Array<{
  policy: TrashPolicy;
  title: string;
  subtitle: string;
}> = [
  {
    policy: 'today',
    title: 'Clear End of Today',
    subtitle: 'Short buffer before metadata purge',
  },
  {
    policy: '14d',
    title: '14-Day Staging',
    subtitle: 'Default retention window',
  },
  {
    policy: 'forever',
    title: 'Keep in Trash',
    subtitle: 'Held indefinitely until manual purge',
  },
];

export const TrashView: React.FC = () => {
  const trashData = useVaultStore((s) => s.trashData);
  const loadTrash = useVaultStore((s) => s.loadTrash);
  const setTrashPolicy = useVaultStore((s) => s.setTrashPolicy);
  const restoreFromTrash = useVaultStore((s) => s.restoreFromTrash);
  const purgeFromTrash = useVaultStore((s) => s.purgeFromTrash);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  const normalizePolicy = (raw?: string | null): TrashPolicy => {
    if (raw === 'today' || raw === 'forever') return raw;
    return '14d';
  };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(sharedStyles.rowBetween)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <Trash2 size={16} color={praxisVars.accentPrimary} />
          <PraxisHeading level={4}>3-Column Retention Trash</PraxisHeading>
          <PraxisBadge
            label={`${trashData.entries.length} Entries · ${trashData.folders.length} Folders`}
            variant="warning"
          />
        </div>
        <PraxisText size="xs" color="secondary">
          Purging only clears vault metadata — physical files on attached roots remain untouched.
        </PraxisText>
      </div>

      <div {...stylex.props(styles.columns)}>
        {POLICY_COLUMNS.map((col) => {
          const colEntries = trashData.entries.filter(
            (e) => normalizePolicy(e.deletion_policy) === col.policy,
          );
          const colFolders = trashData.folders.filter(
            (f) => normalizePolicy(f.deletion_policy) === col.policy,
          );

          return (
            <PraxisSurface key={col.policy} variant="inset" padding="sm" noise={false}>
              <div {...stylex.props(styles.colInner)}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    {col.policy === 'forever' ? <ShieldOff size={14} /> : <Clock size={14} />}
                    <PraxisText size="sm" weight="semibold">
                      {col.title}
                    </PraxisText>
                  </div>
                  <PraxisBadge
                    label={`${colEntries.length + colFolders.length}`}
                    variant="neutral"
                  />
                </div>
                <PraxisText size="xs" color="secondary">
                  {col.subtitle}
                </PraxisText>

                {(colEntries.length > 0 || colFolders.length > 0) && (
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <PraxisButton
                      label="Restore Column"
                      variant="secondary"
                      icon={<RotateCcw size={12} />}
                      onClick={() =>
                        void restoreFromTrash(
                          colEntries.map((e) => e.id),
                          colFolders.map((f) => f.id),
                        )
                      }
                    />
                    <PraxisButton
                      label="Purge Column"
                      variant="ghost"
                      onClick={() =>
                        void purgeFromTrash(
                          colEntries.map((e) => e.id),
                          colFolders.map((f) => f.id),
                        )
                      }
                    />
                  </div>
                )}

                <div {...stylex.props(styles.colScroll)}>
                  {colFolders.map((folder) => (
                    <PraxisSurface key={`f-${folder.id}`} variant="panel" padding="sm">
                      <div {...stylex.props(styles.itemCard)}>
                        <div {...stylex.props(sharedStyles.rowBetween)}>
                          <PraxisText size="sm" weight="semibold" maxLines={1}>
                            Folder: {folder.name}
                          </PraxisText>
                          <PraxisBadge label="FOLDER" variant="info" />
                        </div>
                        <div {...stylex.props(sharedStyles.rowCompact)}>
                          <PraxisSelect
                            size="sm"
                            ariaLabel={`Policy for folder ${folder.name}`}
                            value={col.policy}
                            options={[
                              { value: 'today', label: 'Today' },
                              { value: '14d', label: '14 Days' },
                              { value: 'forever', label: 'Forever' },
                            ]}
                            onChange={(p) =>
                              void setTrashPolicy([], [folder.id], p as TrashPolicy)
                            }
                          />
                          <PraxisButton
                            label="Restore"
                            variant="secondary"
                            onClick={() => void restoreFromTrash([], [folder.id])}
                          />
                          <PraxisButton
                            label="Purge"
                            variant="ghost"
                            onClick={() => void purgeFromTrash([], [folder.id])}
                          />
                        </div>
                      </div>
                    </PraxisSurface>
                  ))}

                  {colEntries.map((entry) => (
                    <PraxisSurface key={`e-${entry.id}`} variant="panel" padding="sm">
                      <div {...stylex.props(styles.itemCard)}>
                        <div {...stylex.props(sharedStyles.rowBetween)}>
                          <PraxisText size="sm" weight="semibold" maxLines={1}>
                            {entry.title}
                          </PraxisText>
                          <PraxisBadge label={entry.ext.toUpperCase()} variant="neutral" />
                        </div>
                        <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                          #{entry.id} · Policy: {entry.deletion_policy ?? col.policy}
                        </PraxisText>
                        <div {...stylex.props(sharedStyles.rowCompact)}>
                          <PraxisSelect
                            size="sm"
                            ariaLabel={`Policy for ${entry.title}`}
                            value={col.policy}
                            options={[
                              { value: 'today', label: 'Today' },
                              { value: '14d', label: '14 Days' },
                              { value: 'forever', label: 'Forever' },
                            ]}
                            onChange={(p) =>
                              void setTrashPolicy([entry.id], [], p as TrashPolicy)
                            }
                          />
                          <PraxisButton
                            label="Restore"
                            variant="secondary"
                            onClick={() => void restoreFromTrash([entry.id], [])}
                          />
                          <PraxisButton
                            label="Purge"
                            variant="ghost"
                            onClick={() => void purgeFromTrash([entry.id], [])}
                          />
                        </div>
                      </div>
                    </PraxisSurface>
                  ))}

                  {colEntries.length === 0 && colFolders.length === 0 && (
                    <PraxisText size="xs" color="secondary">
                      Empty column
                    </PraxisText>
                  )}
                </div>
              </div>
            </PraxisSurface>
          );
        })}
      </div>
    </div>
  );
};
