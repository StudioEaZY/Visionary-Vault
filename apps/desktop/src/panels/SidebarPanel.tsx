import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  GitFork,
  HardDrive,
  Layers,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  PraxisAdaptiveDialog,
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisIconButton,
  PraxisSurface,
  PraxisSwitch,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { FolderTreeNodeDto } from '../transport';
import { type ActiveViewKind, useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '10px 12px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
  },
  scrollArea: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: '10px 8px',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  navBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    width: '100%',
    height: '30px',
    flexShrink: 0,
    paddingInline: '8px',
    borderRadius: praxisVars.radiusInner,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12.5px',
    fontWeight: 500,
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      backgroundColor: praxisVars.surfaceInset,
      color: praxisVars.textPrimary,
    },
  },
  navBtnActive: {
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
    borderColor: praxisVars.borderSubtle,
  },
  navBtnDropTarget: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
  },
  navLabelLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
    minWidth: 0,
    overflow: 'hidden',
  },
  countText: {
    fontSize: '11px',
    fontFamily: praxisVars.fontMono,
    color: praxisVars.textMuted,
    flexShrink: 0,
  },
  treeGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    flexShrink: 0,
  },
  folderRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    height: '28px',
    flexShrink: 0,
    paddingRight: '6px',
    borderRadius: praxisVars.radiusInner,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: praxisVars.surfaceInset,
    },
  },
  chevronBtn: {
    width: '18px',
    height: '18px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textMuted,
    cursor: 'pointer',
    padding: 0,
    flexShrink: 0,
  },
  rootsSlot: {
    padding: '8px',
    flexShrink: 0,
  },
  rootChip: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
  },
});

export const SidebarPanel: React.FC = () => {
  const stats = useVaultStore((s) => s.stats);
  const vaultInfo = useVaultStore((s) => s.vaultInfo);
  const roots = useVaultStore((s) => s.roots);
  const facets = useVaultStore((s) => s.facets);
  const folders = useVaultStore((s) => s.folders);
  const relinkQueue = useVaultStore((s) => s.relinkQueue);
  const shadowQueue = useVaultStore((s) => s.shadowQueue);
  const activeView = useVaultStore((s) => s.activeView);
  const activeFolderId = useVaultStore((s) => s.activeFolderId);
  const includeSubfolders = useVaultStore((s) => s.includeSubfolders);
  const busy = useVaultStore((s) => s.busy);

  const setView = useVaultStore((s) => s.setView);
  const setIncludeSubfolders = useVaultStore((s) => s.setIncludeSubfolders);
  const setVaultModalOpen = useVaultStore((s) => s.setVaultModalOpen);
  const setShadowGuardOpen = useVaultStore((s) => s.setShadowGuardOpen);
  const setEagleModalOpen = useVaultStore((s) => s.setEagleModalOpen);
  const setEmmetModalOpen = useVaultStore((s) => s.setEmmetModalOpen);
  const setSettingsModalOpen = useVaultStore((s) => s.setSettingsModalOpen);
  const setFolderDeleteModal = useVaultStore((s) => s.setFolderDeleteModal);
  const tagsCount = useVaultStore((s) => s.tags.length);
  const salvageCount = useVaultStore((s) => s.salvageData.total_count);
  const scanRoots = useVaultStore((s) => s.scanRoots);
  const assignEntriesToFolder = useVaultStore((s) => s.assignEntriesToFolder);
  const softDeleteEntries = useVaultStore((s) => s.softDeleteEntries);
  const createFolder = useVaultStore((s) => s.createFolder);
  const renameFolder = useVaultStore((s) => s.renameFolder);

  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [folderDialog, setFolderDialog] = useState<{
    open: boolean;
    mode: 'create' | 'rename';
    targetId: string | null;
    value: string;
  }>({ open: false, mode: 'create', targetId: null, value: '' });

  const smartItems: Array<{
    id: ActiveViewKind;
    label: string;
    count: number | string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'all',
      label: 'All Assets',
      count: facets?.total_active ?? stats?.total_entries ?? 0,
      icon: <Layers size={14} />,
    },
    {
      id: 'uncategorized',
      label: 'Uncategorized',
      count: facets?.uncategorized_count ?? 0,
      icon: <Folder size={14} />,
    },
    {
      id: 'untagged',
      label: 'Untagged',
      count: facets?.untagged_count ?? 0,
      icon: <Tag size={14} />,
    },
    {
      id: 'tags',
      label: 'Tag Manager',
      count: tagsCount,
      icon: <Tag size={14} />,
    },
    {
      id: 'relations',
      label: 'Relations Graph',
      count: 'Graph',
      icon: <GitFork size={14} />,
    },
    {
      id: 'relink',
      label: 'Missing / Relink',
      count: relinkQueue.length,
      icon: <AlertTriangle size={14} color={relinkQueue.length > 0 ? '#f59e0b' : undefined} />,
    },
    {
      id: 'trash',
      label: 'Trash',
      count: facets?.total_trashed ?? 0,
      icon: <Trash2 size={14} />,
    },
    {
      id: 'salvage',
      label: 'Salvage Yard',
      count: salvageCount,
      icon: <Palette size={14} />,
    },
  ];

  const extractDraggedIds = (e: React.DragEvent): number[] => {
    const raw = e.dataTransfer.getData('application/x-vvault-entries');
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === 'number') : [];
    } catch {
      return [];
    }
  };

  const commitFolderDialog = () => {
    const val = folderDialog.value.trim();
    if (!val) return;
    if (folderDialog.mode === 'create') {
      void createFolder(val, folderDialog.targetId);
    } else if (folderDialog.targetId) {
      void renameFolder(folderDialog.targetId, val);
    }
    setFolderDialog((s) => ({ ...s, open: false }));
  };

  const renderFolderNode = (node: FolderTreeNodeDto, depth: number) => {
    const isCollapsed = !!collapsedIds[node.id];
    const isActive = activeView === 'folder' && activeFolderId === node.id;
    const isDropOver = dragOverTarget === `folder:${node.id}`;

    return (
      <div key={node.id} {...stylex.props(styles.treeGroup)}>
        <div
          style={{ paddingLeft: `${6 + depth * 14}px` }}
          {...stylex.props(
            styles.folderRow,
            isActive && styles.navBtnActive,
            isDropOver && styles.navBtnDropTarget,
          )}
          onClick={() => void setView('folder', node.id)}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverTarget(`folder:${node.id}`);
          }}
          onDragLeave={() => setDragOverTarget(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverTarget(null);
            const ids = extractDraggedIds(e);
            if (ids.length > 0) void assignEntriesToFolder(node.id, ids);
          }}
        >
          <button
            type="button"
            aria-label={isCollapsed ? 'Expand folder' : 'Collapse folder'}
            onClick={(e) => {
              e.stopPropagation();
              setCollapsedIds((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
            }}
            {...stylex.props(styles.chevronBtn)}
          >
            {node.children.length > 0 ? (
              isCollapsed ? (
                <ChevronRight size={12} />
              ) : (
                <ChevronDown size={12} />
              )
            ) : null}
          </button>

          <FolderOpen size={13} color={node.color ?? undefined} style={{ flexShrink: 0 }} />
          <span {...stylex.props(sharedStyles.truncate)} style={{ flex: 1, fontSize: '12.5px' }}>
            {node.name}
          </span>
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<Plus size={11} />}
            ariaLabel={`New subfolder inside ${node.name}`}
            onClick={() =>
              setFolderDialog({ open: true, mode: 'create', targetId: node.id, value: '' })
            }
          />
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<Pencil size={11} />}
            ariaLabel={`Rename ${node.name}`}
            onClick={() =>
              setFolderDialog({
                open: true,
                mode: 'rename',
                targetId: node.id,
                value: node.name,
              })
            }
          />
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<Trash2 size={11} />}
            ariaLabel={`Trash ${node.name}`}
            onClick={() =>
              setFolderDeleteModal({ open: true, folderId: node.id, folderName: node.name })
            }
          />
          <span {...stylex.props(styles.countText)}>{node.count}</span>
        </div>

        {!isCollapsed &&
          node.children.map((child) => renderFolderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.header)}>
        <div style={{ minWidth: 0 }}>
          <PraxisHeading level={5} maxLines={1}>
            {vaultInfo?.vault_open ? vaultInfo.vault_name ?? 'Vault' : 'No Vault'}
          </PraxisHeading>
        </div>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<Sparkles size={13} />}
            ariaLabel="Port Eagle .library (Ghost Preview)"
            isDisabled={!stats?.vault_open}
            onClick={() => setEagleModalOpen(true)}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<FolderPlus size={13} />}
            ariaLabel="Manage Vault and Roots"
            onClick={() => setVaultModalOpen(true)}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<RefreshCw size={13} />}
            ariaLabel="Scan all roots"
            isDisabled={busy || !stats?.vault_open}
            onClick={() => void scanRoots()}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<Settings size={13} />}
            ariaLabel="Settings and Snapshots"
            onClick={() => setSettingsModalOpen(true)}
          />
        </div>
      </div>

      {shadowQueue.length > 0 && (
        <div style={{ paddingInline: 8, paddingTop: 6 }}>
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <ShieldAlert size={13} />
                <PraxisBadge label={`Shadow Guard (${shadowQueue.length})`} variant="warning" />
              </div>
              <PraxisButton
                label="Triage"
                variant="primary"
                onClick={() => setShadowGuardOpen(true)}
              />
            </div>
          </PraxisSurface>
        </div>
      )}

      <div {...stylex.props(styles.scrollArea)}>
        <div {...stylex.props(styles.treeGroup)}>
          <span {...stylex.props(sharedStyles.sectionHeader)}>Library Views</span>
          {smartItems.map((item) => {
            const active = activeView === item.id;
            const isTrashDrop = item.id === 'trash' && dragOverTarget === 'smart:trash';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => void setView(item.id)}
                onDragOver={
                  item.id === 'trash'
                    ? (e) => {
                        e.preventDefault();
                        setDragOverTarget('smart:trash');
                      }
                    : undefined
                }
                onDragLeave={item.id === 'trash' ? () => setDragOverTarget(null) : undefined}
                onDrop={
                  item.id === 'trash'
                    ? (e) => {
                        e.preventDefault();
                        setDragOverTarget(null);
                        const ids = extractDraggedIds(e);
                        if (ids.length > 0) void softDeleteEntries(ids);
                      }
                    : undefined
                }
                {...stylex.props(
                  styles.navBtn,
                  active && styles.navBtnActive,
                  isTrashDrop && styles.navBtnDropTarget,
                )}
              >
                <span {...stylex.props(styles.navLabelLeft)}>
                  {item.icon}
                  <span {...stylex.props(sharedStyles.truncate)}>{item.label}</span>
                </span>
                {item.id === 'relink' && Number(item.count) > 0 ? (
                  <PraxisBadge label={`${item.count}`} variant="warning" />
                ) : (
                  <span {...stylex.props(styles.countText)}>{item.count}</span>
                )}
              </button>
            );
          })}
        </div>

        <div {...stylex.props(sharedStyles.divider)} />

        <div {...stylex.props(styles.treeGroup)}>
          <div {...stylex.props(sharedStyles.sectionHeader)}>
            <span>Virtual Folders ({stats?.total_folders ?? folders.length})</span>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<Sparkles size={12} />}
                ariaLabel="Emmet batch create folders"
                isDisabled={!stats?.vault_open}
                onClick={() => setEmmetModalOpen(true)}
              />
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<Plus size={12} />}
                ariaLabel="Create root virtual folder"
                isDisabled={!stats?.vault_open}
                onClick={() =>
                  setFolderDialog({ open: true, mode: 'create', targetId: null, value: '' })
                }
              />
            </div>
          </div>

          {folders.length > 0 && (
            <div style={{ paddingInline: 4, paddingBottom: 4 }}>
              <PraxisSwitch
                label="Include Subfolders"
                checked={includeSubfolders}
                onChange={(val) => void setIncludeSubfolders(val)}
              />
            </div>
          )}

          {folders.map((node) => renderFolderNode(node, 0))}
        </div>
      </div>

      <div {...stylex.props(styles.rootsSlot)}>
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div {...stylex.props(sharedStyles.sectionHeader)}>
              <span>Attached Roots ({roots.length})</span>
              <PraxisButton
                label="Manage"
                variant="ghost"
                onClick={() => setVaultModalOpen(true)}
              />
            </div>
            {roots.slice(0, 3).map((r) => (
              <div key={r.id} {...stylex.props(styles.rootChip)}>
                <span {...stylex.props(sharedStyles.rowCompact, sharedStyles.truncate)}>
                  <HardDrive size={11} />
                  <PraxisText size="xs" color="secondary" maxLines={1}>
                    {r.label}
                  </PraxisText>
                </span>
                <span {...stylex.props(styles.countText)}>{r.entry_count}</span>
              </div>
            ))}
          </div>
        </PraxisSurface>
      </div>

      <PraxisAdaptiveDialog
        isOpen={folderDialog.open}
        onOpenChange={(open) => setFolderDialog((s) => ({ ...s, open }))}
        title={folderDialog.mode === 'create' ? 'New Virtual Folder' : 'Rename Folder'}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <PraxisTextInput
            value={folderDialog.value}
            onChange={(value) => setFolderDialog((s) => ({ ...s, value }))}
            onEnter={commitFolderDialog}
            placeholder="Folder name..."
            ariaLabel="Folder name"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PraxisButton
              label="Cancel"
              variant="ghost"
              onClick={() => setFolderDialog((s) => ({ ...s, open: false }))}
            />
            <PraxisButton
              label={folderDialog.mode === 'create' ? 'Create Folder' : 'Save Name'}
              variant="primary"
              onClick={commitFolderDialog}
            />
          </div>
        </div>
      </PraxisAdaptiveDialog>
    </div>
  );
};
