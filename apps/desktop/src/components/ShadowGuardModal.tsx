import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ArchiveRestore,
  CheckSquare,
  Folder,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Trash2,
} from 'lucide-react';
import {
  PraxisAdaptiveDialog,
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisSegmented,
  PraxisSelect,
  PraxisSurface,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  vaultTransport,
  type ShadowReconcileItemDto,
  type TrashPolicy,
} from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';

type ExpressMode = 'grouped' | 'focus';

const styles = stylex.create({
  bodyCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    maxHeight: '78vh',
    overflowY: 'auto',
    minWidth: '580px',
  },
  headerBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  cardList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  triageCard: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '8px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceElevated,
    border: `1px solid ${praxisVars.borderSubtle}`,
  },
  triageCardSelected: {
    border: `1px solid ${praxisVars.accentPrimary}`,
    backgroundColor: praxisVars.surfacePanel,
  },
  thumbImg: {
    width: '56px',
    height: '56px',
    borderRadius: praxisVars.radiusInner,
    objectFit: 'cover',
    backgroundColor: praxisVars.surfaceInset,
    flexShrink: 0,
  },
  cardMeta: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    flex: 1,
    minWidth: 0,
  },
  cardActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  groupHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 8px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceInset,
  },
  batchRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  focusDeck: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    alignItems: 'center',
  },
  focusPreview: {
    width: '100%',
    maxHeight: '280px',
    objectFit: 'contain',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceInset,
  },
  focusMetaBox: {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  checkboxInput: {
    width: '15px',
    height: '15px',
    cursor: 'pointer',
    flexShrink: 0,
  },
});

const TRASH_POLICY_OPTIONS: Array<{ value: TrashPolicy; label: string }> = [
  { value: '14d', label: 'Trash 14d' },
  { value: 'today', label: 'Trash Today' },
  { value: 'forever', label: 'Keep in Trash' },
];

export const ShadowGuardModal: React.FC = () => {
  const open = useVaultStore((s) => s.shadowGuardOpen);
  const setOpen = useVaultStore((s) => s.setShadowGuardOpen);
  const queue = useVaultStore((s) => s.shadowQueue);
  const busy = useVaultStore((s) => s.busy);
  const reconcileShadows = useVaultStore((s) => s.reconcileShadows);
  const resolveShadowBatch = useVaultStore((s) => s.resolveShadowBatch);

  const [expressMode, setExpressMode] = useState<ExpressMode>('grouped');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [trashPolicy, setTrashPolicy] = useState<TrashPolicy>('14d');
  const [focusIndex, setFocusIndex] = useState(0);
  const lastClickedIndexRef = useRef<number | null>(null);

  const isExpress = queue.length > 7;
  const effectiveMode: ExpressMode = isExpress ? expressMode : 'grouped';

  useEffect(() => {
    const validIds = new Set(queue.map((q) => q.entry_id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
    if (focusIndex >= queue.length) {
      setFocusIndex(Math.max(0, queue.length - 1));
    }
  }, [queue, focusIndex]);

  const orderedIds = useMemo(() => queue.map((q) => q.entry_id), [queue]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const groupedByDir = useMemo(() => {
    const map = new Map<string, ShadowReconcileItemDto[]>();
    for (const item of queue) {
      const dir = item.parent_dir || '(Unknown Folder)';
      const list = map.get(dir) ?? [];
      list.push(item);
      map.set(dir, list);
    }
    return Array.from(map.entries());
  }, [queue]);

  const toggleSelect = useCallback(
    (entryId: number, flatIdx: number, shiftKey: boolean) => {
      if (shiftKey && lastClickedIndexRef.current !== null) {
        const start = Math.min(lastClickedIndexRef.current, flatIdx);
        const end = Math.max(lastClickedIndexRef.current, flatIdx);
        const rangeIds = orderedIds.slice(start, end + 1);
        setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
      } else {
        setSelectedIds((prev) =>
          prev.includes(entryId) ? prev.filter((id) => id !== entryId) : [...prev, entryId],
        );
        lastClickedIndexRef.current = flatIdx;
      }
    },
    [orderedIds],
  );

  const toggleGroupSelection = useCallback((items: ShadowReconcileItemDto[]) => {
    const groupIds = items.map((i) => i.entry_id);
    setSelectedIds((prev) => {
      const prevSet = new Set(prev);
      const allSelected = groupIds.every((id) => prevSet.has(id));
      if (allSelected) {
        return prev.filter((id) => !groupIds.includes(id));
      }
      return Array.from(new Set([...prev, ...groupIds]));
    });
  }, []);

  const currentFocusItem = queue[focusIndex] ?? queue[0] ?? null;

  const actOnFocus = useCallback(
    async (resolution: 'restore' | 'keep_managed' | 'trash') => {
      if (!currentFocusItem || busy) return;
      await resolveShadowBatch(
        [currentFocusItem.entry_id],
        resolution,
        resolution === 'trash' ? trashPolicy : undefined,
      );
    },
    [currentFocusItem, busy, resolveShadowBatch, trashPolicy],
  );

  useEffect(() => {
    if (!open || !isExpress || effectiveMode !== 'focus' || !currentFocusItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'r') {
        e.preventDefault();
        void actOnFocus('restore');
      } else if (key === 'k') {
        e.preventDefault();
        void actOnFocus('keep_managed');
      } else if (key === 't') {
        e.preventDefault();
        void actOnFocus('trash');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (queue.length > 1) {
          setFocusIndex((i) => (i + 1) % queue.length);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isExpress, effectiveMode, currentFocusItem, actOnFocus, queue.length]);

  const flatIndexMap = useMemo(() => {
    const map = new Map<number, number>();
    queue.forEach((item, idx) => map.set(item.entry_id, idx));
    return map;
  }, [queue]);

  return (
    <PraxisAdaptiveDialog
      isOpen={open}
      onOpenChange={setOpen}
      title="Shadow Guard — Missing Originals Detected"
    >
      <div {...stylex.props(styles.bodyCol)}>
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.headerBar)}>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <ShieldAlert size={16} />
              <PraxisText size="sm" weight="semibold">
                {queue.length === 0
                  ? 'All shadow-protected originals are intact'
                  : `${queue.length} file${queue.length === 1 ? '' : 's'} disappeared on disk (0-KB Shadow Copy Preserved)`}
              </PraxisText>
            </div>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <PraxisButton
                label="Rescan"
                variant="ghost"
                icon={<RefreshCw size={12} />}
                isDisabled={busy}
                onClick={() => void reconcileShadows(false)}
              />
              {queue.length > 0 && !isExpress && (
                <>
                  <PraxisButton
                    label="Restore All"
                    variant="primary"
                    icon={<ArchiveRestore size={12} />}
                    isDisabled={busy}
                    onClick={() => void resolveShadowBatch(orderedIds, 'restore')}
                  />
                  <PraxisButton
                    label="Trash All"
                    variant="secondary"
                    icon={<Trash2 size={12} />}
                    isDisabled={busy}
                    onClick={() => void resolveShadowBatch(orderedIds, 'trash', trashPolicy)}
                  />
                </>
              )}
            </div>
          </div>
        </PraxisSurface>

        {queue.length === 0 ? (
          <PraxisSurface variant="panel" padding="md" noise={false}>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <ShieldCheck size={16} />
              <PraxisText size="sm" color="secondary">
                No missing originals await recovery. All shadow links remain synchronized.
              </PraxisText>
            </div>
          </PraxisSurface>
        ) : !isExpress ? (
          <div {...stylex.props(styles.cardList)}>
            {queue.map((item) => (
              <div key={item.entry_id} {...stylex.props(styles.triageCard)}>
                <img
                  src={vaultTransport.resolveThumbUrl(item.entry_id, item.thumb_key)}
                  alt={item.title}
                  {...stylex.props(styles.thumbImg)}
                />
                <div {...stylex.props(styles.cardMeta)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <PraxisText size="sm" weight="semibold" maxLines={1}>
                      {item.title || item.filename}
                    </PraxisText>
                    <PraxisBadge label={item.ext.toUpperCase()} variant="neutral" />
                    <PraxisBadge label={formatBytes(item.size_bytes)} variant="info" />
                  </div>
                  <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                    {item.original_path}
                  </PraxisText>
                </div>
                <div {...stylex.props(styles.cardActions)}>
                  <PraxisButton
                    label="Restore Original"
                    variant="primary"
                    isDisabled={busy}
                    onClick={() => void resolveShadowBatch([item.entry_id], 'restore')}
                  />
                  <PraxisButton
                    label="Keep in Vault"
                    variant="secondary"
                    isDisabled={busy}
                    onClick={() => void resolveShadowBatch([item.entry_id], 'keep_managed')}
                  />
                  <PraxisButton
                    label="Trash"
                    variant="ghost"
                    icon={<Trash2 size={12} />}
                    isDisabled={busy}
                    onClick={() => void resolveShadowBatch([item.entry_id], 'trash', '14d')}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div {...stylex.props(styles.batchRow)}>
                <PraxisSegmented<ExpressMode>
                  ariaLabel="Express Triage Mode"
                  value={expressMode}
                  onChange={setExpressMode}
                  options={[
                    { value: 'grouped', label: `Grouped Batch (${groupedByDir.length} folders)` },
                    { value: 'focus', label: 'Quick-Triage Focus Deck' },
                  ]}
                />
                <div {...stylex.props(sharedStyles.rowCompact)}>
                  <PraxisSelect<TrashPolicy>
                    size="sm"
                    ariaLabel="Trash retention policy"
                    value={trashPolicy}
                    options={TRASH_POLICY_OPTIONS}
                    onChange={setTrashPolicy}
                  />
                  <PraxisButton
                    label={`Restore All Missing (${queue.length})`}
                    variant="primary"
                    icon={<ArchiveRestore size={12} />}
                    isDisabled={busy}
                    onClick={() => void resolveShadowBatch(orderedIds, 'restore')}
                  />
                </div>
              </div>
            </PraxisSurface>

            {effectiveMode === 'grouped' ? (
              <>
                <div {...stylex.props(styles.batchRow)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <PraxisButton
                      label="Select All"
                      variant="ghost"
                      icon={<CheckSquare size={12} />}
                      onClick={() => setSelectedIds(orderedIds)}
                    />
                    <PraxisButton
                      label="Clear"
                      variant="ghost"
                      isDisabled={selectedIds.length === 0}
                      onClick={() => setSelectedIds([])}
                    />
                    <PraxisBadge label={`${selectedIds.length} selected`} variant="info" />
                    <PraxisText size="xs" color="secondary">
                      Tip: Shift+Click selects ranges
                    </PraxisText>
                  </div>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <PraxisButton
                      label="Restore Selected"
                      variant="primary"
                      isDisabled={busy || selectedIds.length === 0}
                      onClick={() => void resolveShadowBatch(selectedIds, 'restore')}
                    />
                    <PraxisButton
                      label="Keep Selected in Vault"
                      variant="secondary"
                      isDisabled={busy || selectedIds.length === 0}
                      onClick={() => void resolveShadowBatch(selectedIds, 'keep_managed')}
                    />
                    <PraxisButton
                      label="Trash Selected"
                      variant="ghost"
                      icon={<Trash2 size={12} />}
                      isDisabled={busy || selectedIds.length === 0}
                      onClick={() => void resolveShadowBatch(selectedIds, 'trash', trashPolicy)}
                    />
                  </div>
                </div>

                <div {...stylex.props(styles.cardList)}>
                  {groupedByDir.map(([dir, items]) => {
                    const groupSelectedCount = items.filter((i) =>
                      selectedSet.has(i.entry_id),
                    ).length;
                    return (
                      <PraxisSurface key={dir} variant="panel" padding="sm" noise={false}>
                        <div {...stylex.props(styles.cardList)}>
                          <div {...stylex.props(styles.groupHeader)}>
                            <div {...stylex.props(sharedStyles.rowCompact)} style={{ minWidth: 0 }}>
                              <Folder size={13} />
                              <PraxisText type="code" size="xs" weight="semibold" maxLines={1}>
                                {dir}
                              </PraxisText>
                              <PraxisBadge label={`${items.length} missing`} variant="warning" />
                            </div>
                            <PraxisButton
                              label={
                                groupSelectedCount === items.length
                                  ? 'Unselect Group'
                                  : 'Select Group'
                              }
                              variant="ghost"
                              onClick={() => toggleGroupSelection(items)}
                            />
                          </div>

                          {items.map((item) => {
                            const selected = selectedSet.has(item.entry_id);
                            const flatIdx = flatIndexMap.get(item.entry_id) ?? 0;
                            return (
                              <div
                                key={item.entry_id}
                                {...stylex.props(
                                  styles.triageCard,
                                  selected && styles.triageCardSelected,
                                )}
                                onClick={(e) => toggleSelect(item.entry_id, flatIdx, e.shiftKey)}
                              >
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  aria-label={`Select ${item.filename}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleSelect(item.entry_id, flatIdx, e.shiftKey);
                                  }}
                                  onChange={() => {}}
                                  {...stylex.props(styles.checkboxInput)}
                                />
                                <img
                                  src={vaultTransport.resolveThumbUrl(
                                    item.entry_id,
                                    item.thumb_key,
                                  )}
                                  alt={item.title}
                                  {...stylex.props(styles.thumbImg)}
                                />
                                <div {...stylex.props(styles.cardMeta)}>
                                  <div {...stylex.props(sharedStyles.rowCompact)}>
                                    <PraxisText size="sm" weight="semibold" maxLines={1}>
                                      {item.title || item.filename}
                                    </PraxisText>
                                    <PraxisBadge label={item.ext.toUpperCase()} variant="neutral" />
                                    <PraxisBadge
                                      label={formatBytes(item.size_bytes)}
                                      variant="info"
                                    />
                                  </div>
                                  <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                                    {item.original_path}
                                  </PraxisText>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </PraxisSurface>
                    );
                  })}
                </div>
              </>
            ) : currentFocusItem ? (
              <PraxisSurface variant="panel" padding="md" noise={false}>
                <div {...stylex.props(styles.focusDeck)}>
                  <div {...stylex.props(sharedStyles.rowBetween)} style={{ width: '100%' }}>
                    <PraxisHeading level={5}>
                      Focus Triage: {focusIndex + 1} / {queue.length}
                    </PraxisHeading>
                    <PraxisBadge label="R: Restore · K: Keep · T: Trash · →: Skip" variant="info" />
                  </div>
                  <img
                    src={vaultTransport.resolveThumbUrl(
                      currentFocusItem.entry_id,
                      currentFocusItem.thumb_key,
                    )}
                    alt={currentFocusItem.title}
                    {...stylex.props(styles.focusPreview)}
                  />
                  <div {...stylex.props(styles.focusMetaBox)}>
                    <div {...stylex.props(sharedStyles.rowCompact)}>
                      <PraxisText size="md" weight="semibold">
                        {currentFocusItem.title || currentFocusItem.filename}
                      </PraxisText>
                      <PraxisBadge
                        label={currentFocusItem.ext.toUpperCase()}
                        variant="neutral"
                      />
                      <PraxisBadge
                        label={formatBytes(currentFocusItem.size_bytes)}
                        variant="info"
                      />
                    </div>
                    <PraxisText type="code" size="xs" color="secondary">
                      Missing Original: {currentFocusItem.original_path}
                    </PraxisText>
                    <PraxisText type="code" size="xs" color="muted">
                      Shadow Backup: {currentFocusItem.shadow_rel_path}
                    </PraxisText>
                  </div>
                  <div {...stylex.props(sharedStyles.rowWrap)}>
                    <PraxisButton
                      label="Restore Original (R)"
                      variant="primary"
                      icon={<ArchiveRestore size={13} />}
                      isDisabled={busy}
                      onClick={() => void actOnFocus('restore')}
                    />
                    <PraxisButton
                      label="Keep in Vault (K)"
                      variant="secondary"
                      icon={<ShieldCheck size={13} />}
                      isDisabled={busy}
                      onClick={() => void actOnFocus('keep_managed')}
                    />
                    <PraxisButton
                      label="Trash (T)"
                      variant="secondary"
                      icon={<Trash2 size={13} />}
                      isDisabled={busy}
                      onClick={() => void actOnFocus('trash')}
                    />
                    <PraxisButton
                      label="Skip (→)"
                      variant="ghost"
                      icon={<SkipForward size={13} />}
                      isDisabled={queue.length <= 1}
                      onClick={() => setFocusIndex((i) => (i + 1) % queue.length)}
                    />
                  </div>
                </div>
              </PraxisSurface>
            ) : null}
          </>
        )}
      </div>
    </PraxisAdaptiveDialog>
  );
};
