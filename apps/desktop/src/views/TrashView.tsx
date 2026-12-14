import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Clock, Flame, RotateCcw, ShieldOff, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSelect,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  VaultContextMenu,
  type VaultMenuItem,
  type VaultQuickAction,
} from '../components/VaultContextMenu';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import type { TrashEntryDto, TrashFolderDto, TrashPolicy } from '../transport';

const styles = stylex.create({
  root: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
    fontFamily: praxisVars.fontUi,
  },
  redHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    padding: '10px 14px',
    borderRadius: '10px',
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(239, 68, 68, 0.25)',
    flexWrap: 'wrap',
  },
  pulseDot: {
    width: '9px',
    height: '9px',
    borderRadius: '999px',
    backgroundColor: '#ef4444',
    boxShadow: '0 0 12px rgba(239, 68, 68, 0.85)',
  },
  columns: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    gap: '10px',
  },
  column: {
    flex: '1 1 0%',
    minWidth: 0,
    borderRadius: '11px',
    backgroundColor: 'rgba(255, 255, 255, 0.025)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    transitionProperty: 'flex-grow, border-color, background-color',
    transitionDuration: '180ms',
    ':hover': {
      flexGrow: 1.28,
      borderColor: 'rgba(255, 255, 255, 0.16)',
      backgroundColor: 'rgba(255, 255, 255, 0.04)',
    },
  },
  colScroll: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    paddingBottom: '56px',
  },
  itemCard: {
    padding: '9px 10px',
    borderRadius: '8px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    cursor: 'pointer',
    ':hover': {
      borderColor: praxisVars.borderStrong,
    },
  },
  itemSelected: {
    borderColor: '#ef4444',
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
  },
  incineratorDock: {
    position: 'absolute',
    right: '18px',
    bottom: '16px',
    width: '156px',
    height: '88px',
    borderRadius: '14px',
    overflow: 'hidden',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(249, 115, 22, 0.45)',
    backgroundColor: 'rgba(18, 12, 10, 0.92)',
    boxShadow: '0 12px 32px rgba(239, 68, 68, 0.25)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '3px',
    pointerEvents: 'auto',
    transitionProperty: 'transform, border-color, box-shadow',
    transitionDuration: '160ms',
    zIndex: 18,
  },
  incineratorHot: {
    transform: 'scale(1.08)',
    borderColor: '#fb923c',
    boxShadow: '0 16px 42px rgba(249, 115, 22, 0.55)',
  },
  emberCanvas: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  },
  incineratorLabel: {
    position: 'relative',
    zIndex: 2,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '2px',
    pointerEvents: 'none',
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

interface TrashSelectionKey {
  kind: 'entry' | 'folder';
  id: string;
}

export const TrashView: React.FC = () => {
  const trashData = useVaultStore((s) => s.trashData);
  const loadTrash = useVaultStore((s) => s.loadTrash);
  const setTrashPolicy = useVaultStore((s) => s.setTrashPolicy);
  const restoreFromTrash = useVaultStore((s) => s.restoreFromTrash);
  const purgeFromTrash = useVaultStore((s) => s.purgeFromTrash);
  const addToast = useVaultStore((s) => s.addToast);

  const [selectedEntries, setSelectedEntries] = useState<number[]>([]);
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [incineratorHot, setIncineratorHot] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    target:
      | { kind: 'entry'; item: TrashEntryDto }
      | { kind: 'folder'; item: TrashFolderDto };
  } | null>(null);

  const emberCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  useEffect(() => {
    const canvas = emberCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const particles = Array.from({ length: 22 }, (_, i) => ({
      x: (i * 19) % 156,
      y: 88 - ((i * 11) % 72),
      r: 1.2 + (i % 3) * 0.7,
      vy: 0.4 + (i % 4) * 0.25,
    }));
    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const boost = incineratorHot ? 2.1 : 1;
      for (const p of particles) {
        p.y -= p.vy * boost;
        if (p.y < -4) p.y = canvas.height + 4;
        ctx.fillStyle = incineratorHot
          ? 'rgba(251, 146, 60, 0.78)'
          : 'rgba(239, 68, 68, 0.5)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [incineratorHot]);

  const normalizePolicy = (raw?: string | null): TrashPolicy => {
    if (raw === 'today' || raw === 'forever') return raw;
    return '14d';
  };

  const entrySet = useMemo(() => new Set(selectedEntries), [selectedEntries]);
  const folderSet = useMemo(() => new Set(selectedFolders), [selectedFolders]);
  const totalSelected = selectedEntries.length + selectedFolders.length;

  const toggleEntry = (id: number, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey) {
      setSelectedEntries((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    } else {
      setSelectedEntries([id]);
      setSelectedFolders([]);
    }
  };

  const toggleFolder = (id: string, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey) {
      setSelectedFolders((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    } else {
      setSelectedFolders([id]);
      setSelectedEntries([]);
    }
  };

  const buildDragPayload = (fallback: TrashSelectionKey) => {
    const eIds =
      fallback.kind === 'entry' && entrySet.has(Number(fallback.id))
        ? selectedEntries
        : fallback.kind === 'entry'
          ? [Number(fallback.id)]
          : selectedEntries;
    const fIds =
      fallback.kind === 'folder' && folderSet.has(fallback.id)
        ? selectedFolders
        : fallback.kind === 'folder'
          ? [fallback.id]
          : selectedFolders;
    return JSON.stringify({ entryIds: eIds, folderIds: fIds });
  };

  const ctxQuickActions = useMemo<VaultQuickAction[]>(() => {
    if (!ctxMenu) return [];
    const eIds = ctxMenu.target.kind === 'entry' ? [ctxMenu.target.item.id] : [];
    const fIds = ctxMenu.target.kind === 'folder' ? [ctxMenu.target.item.id] : [];
    return [
      {
        id: 'restore',
        label: 'Restore',
        icon: <RotateCcw size={14} />,
        onClick: () => void restoreFromTrash(eIds, fIds),
      },
      {
        id: 'purge',
        label: 'Incinerate',
        icon: <Flame size={14} />,
        danger: true,
        onClick: () => void purgeFromTrash(eIds, fIds),
      },
    ];
  }, [ctxMenu, restoreFromTrash, purgeFromTrash]);

  const ctxMenuItems = useMemo<VaultMenuItem[]>(() => {
    if (!ctxMenu) return [];
    const eIds = ctxMenu.target.kind === 'entry' ? [ctxMenu.target.item.id] : [];
    const fIds = ctxMenu.target.kind === 'folder' ? [ctxMenu.target.item.id] : [];
    return [
      {
        id: 'restore',
        label: 'Restore to Library',
        icon: <RotateCcw size={13} />,
        onClick: () => void restoreFromTrash(eIds, fIds),
      },
      {
        id: 'policy',
        label: 'Retention Policy',
        icon: <Clock size={13} />,
        subitems: [
          {
            id: 'p-today',
            label: 'Clear End of Today',
            onClick: () => void setTrashPolicy(eIds, fIds, 'today'),
          },
          {
            id: 'p-14d',
            label: '14-Day Staging',
            onClick: () => void setTrashPolicy(eIds, fIds, '14d'),
          },
          {
            id: 'p-forever',
            label: 'Keep in Trash Forever',
            onClick: () => void setTrashPolicy(eIds, fIds, 'forever'),
          },
        ],
      },
      { kind: 'separator', id: 'sep-t' },
      {
        id: 'purge',
        label: 'Purge Metadata Permanently',
        icon: <Flame size={13} />,
        danger: true,
        onClick: () => void purgeFromTrash(eIds, fIds),
      },
    ];
  }, [ctxMenu, restoreFromTrash, setTrashPolicy, purgeFromTrash]);

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.redHeader)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <span {...stylex.props(styles.pulseDot)} />
          <Trash2 size={16} color="#fca5a5" />
          <PraxisText size="sm" weight="bold">
            3-Column Retention Trash
          </PraxisText>
          <PraxisBadge
            label={`${trashData.entries.length} Entries · ${trashData.folders.length} Folders`}
            variant="error"
          />
        </div>

        <div {...stylex.props(sharedStyles.rowCompact)}>
          {totalSelected > 0 ? (
            <>
              <PraxisBadge label={`${totalSelected} Selected`} variant="warning" />
              <PraxisButton
                label="Restore Selected"
                variant="secondary"
                icon={<RotateCcw size={12} />}
                onClick={() => {
                  void restoreFromTrash(selectedEntries, selectedFolders);
                  setSelectedEntries([]);
                  setSelectedFolders([]);
                }}
              />
              <PraxisButton
                label="Incinerate Selected"
                variant="primary"
                icon={<Flame size={12} />}
                onClick={() => {
                  void purgeFromTrash(selectedEntries, selectedFolders);
                  setSelectedEntries([]);
                  setSelectedFolders([]);
                }}
              />
            </>
          ) : (
            <PraxisText size="xs" color="secondary">
              Drag cards into the Incinerator or use per-column retention policies. Physical files remain untouched.
            </PraxisText>
          )}
        </div>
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
            <div key={col.policy} {...stylex.props(styles.column)}>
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
                    label="Restore All"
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
                {colFolders.map((folder) => {
                  const sel = folderSet.has(folder.id);
                  return (
                    <div
                      key={`f-${folder.id}`}
                      draggable
                      onDragStart={(e) =>
                        e.dataTransfer.setData(
                          'application/x-vvault-trash',
                          buildDragPayload({ kind: 'folder', id: folder.id }),
                        )
                      }
                      onClick={(e) => toggleFolder(folder.id, e)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setCtxMenu({ x: e.clientX, y: e.clientY, target: { kind: 'folder', item: folder } });
                      }}
                      {...stylex.props(styles.itemCard, sel && styles.itemSelected)}
                    >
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
                          variant="ghost"
                          onClick={() => void restoreFromTrash([], [folder.id])}
                        />
                      </div>
                    </div>
                  );
                })}

                {colEntries.map((entry) => {
                  const sel = entrySet.has(entry.id);
                  return (
                    <div
                      key={`e-${entry.id}`}
                      draggable
                      onDragStart={(e) =>
                        e.dataTransfer.setData(
                          'application/x-vvault-trash',
                          buildDragPayload({ kind: 'entry', id: String(entry.id) }),
                        )
                      }
                      onClick={(e) => toggleEntry(entry.id, e)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setCtxMenu({ x: e.clientX, y: e.clientY, target: { kind: 'entry', item: entry } });
                      }}
                      {...stylex.props(styles.itemCard, sel && styles.itemSelected)}
                    >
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
                          variant="ghost"
                          onClick={() => void restoreFromTrash([entry.id], [])}
                        />
                      </div>
                    </div>
                  );
                })}

                {colEntries.length === 0 && colFolders.length === 0 && (
                  <PraxisText size="xs" color="secondary">
                    Empty column
                  </PraxisText>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-vvault-trash')) {
            e.preventDefault();
            setIncineratorHot(true);
          }
        }}
        onDragLeave={() => setIncineratorHot(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIncineratorHot(false);
          const raw = e.dataTransfer.getData('application/x-vvault-trash');
          if (!raw) return;
          try {
            const parsed = JSON.parse(raw) as { entryIds?: number[]; folderIds?: string[] };
            const eIds = parsed.entryIds ?? [];
            const fIds = parsed.folderIds ?? [];
            if (eIds.length > 0 || fIds.length > 0) {
              void purgeFromTrash(eIds, fIds);
              addToast(`Incinerated ${eIds.length + fIds.length} trashed item(s)`, 'info');
            }
          } catch {
            // Ignore malformed drop
          }
        }}
        {...stylex.props(styles.incineratorDock, incineratorHot && styles.incineratorHot)}
      >
        <canvas ref={emberCanvasRef} width={156} height={88} {...stylex.props(styles.emberCanvas)} />
        <div {...stylex.props(styles.incineratorLabel)}>
          <Flame size={18} color={incineratorHot ? '#fdba74' : '#f97316'} />
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', color: '#fed7aa' }}>
            {incineratorHot ? 'DROP TO PURGE' : 'INCINERATOR'}
          </span>
        </div>
      </div>

      <VaultContextMenu
        open={Boolean(ctxMenu)}
        x={ctxMenu?.x ?? 0}
        y={ctxMenu?.y ?? 0}
        onClose={() => setCtxMenu(null)}
        quickActions={ctxQuickActions}
        items={ctxMenuItems}
      />
    </div>
  );
};
