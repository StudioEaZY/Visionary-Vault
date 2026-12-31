import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Box,
  ChevronDown,
  ChevronRight,
  Cloud,
  Database,
  EyeOff,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  HelpCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisStatusDot,
  PraxisSurface,
  PraxisSwitch,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport } from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import { useI18n } from '../i18n/i18nStore';
import { StudioDialog } from './StudioDialog';

type PresetId = 'documents' | 'appdata' | 'user' | 'custom';

const styles = stylex.create({
  shell: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '14px 16px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
  },
  activeHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '16px',
    flexWrap: 'wrap',
  },
  activeLeft: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    minWidth: 0,
    flex: 1,
  },
  statGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: '22px',
    flexShrink: 0,
  },
  statBlock: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '1px',
  },
  statNumber: {
    fontSize: '20px',
    fontWeight: 700,
    lineHeight: '1.1',
    color: praxisVars.textPrimary,
    fontVariantNumeric: 'tabular-nums',
  },
  statLabel: {
    fontSize: '11px',
    color: praxisVars.textMuted,
  },
  summaryPills: {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
    flexWrap: 'wrap',
    fontSize: '11.5px',
  },
  folderList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    overflowY: 'auto',
    paddingRight: '2px',
  },
  folderRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.8fr) minmax(90px, 0.7fr) minmax(120px, 0.9fr) auto',
    alignItems: 'center',
    gap: '12px',
    padding: '10px 12px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceElevated,
  },
  folderRowCol: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    minWidth: 0,
  },
  folderRowDivided: {
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: praxisVars.borderSubtle,
    paddingLeft: '12px',
    minWidth: 0,
  },
  menuAnchor: {
    position: 'relative',
    display: 'inline-flex',
  },
  popoverMenu: {
    position: 'absolute',
    right: 0,
    top: 'calc(100% + 4px)',
    zIndex: 40,
    minWidth: '210px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '8px',
    borderRadius: '9px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    backgroundColor: praxisVars.surfacePanel,
    boxShadow: praxisVars.panelShadow,
  },
  menuItemBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    width: '100%',
    padding: '6px 8px',
    borderRadius: '6px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '12px',
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
    },
  },
  dragHandle: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: '11px',
    color: praxisVars.textMuted,
    cursor: 'ns-resize',
    userSelect: 'none',
    padding: '2px 4px',
  },
  vaultGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))',
    gap: '10px',
  },
  vaultList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  vaultCard: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '12px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceElevated,
    minWidth: 0,
  },
  vaultCardRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '10px 12px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceElevated,
  },
  inputRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  createBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    width: '100%',
    padding: '12px 14px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textPrimary,
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: praxisVars.fontUi,
    ':hover': {
      borderColor: praxisVars.borderStrong,
    },
  },
});

function slugFolderName(name: string): string {
  return (
    name
      .trim()
      .replace(/[<>:"/\\|?*]+/g, '_')
      .replace(/\s+/g, '_') || 'StudioVault'
  );
}

function formatCount(n: number | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  return n.toLocaleString();
}

export const VaultManagerModal: React.FC = () => {
  const { t } = useI18n();
  const open = useVaultStore((s) => s.vaultModalOpen);
  const setOpen = useVaultStore((s) => s.setVaultModalOpen);
  const stats = useVaultStore((s) => s.stats);
  const vaultInfo = useVaultStore((s) => s.vaultInfo);
  const roots = useVaultStore((s) => s.roots);
  const knownVaults = useVaultStore((s) => s.knownVaults);
  const vaultPresets = useVaultStore((s) => s.vaultPresets);
  const busy = useVaultStore((s) => s.busy);
  const createVault = useVaultStore((s) => s.createVault);
  const openVault = useVaultStore((s) => s.openVault);
  const switchVault = useVaultStore((s) => s.switchVault);
  const deleteVault = useVaultStore((s) => s.deleteVault);
  const removeKnownVault = useVaultStore((s) => s.removeKnownVault);
  const refreshKnownVaults = useVaultStore((s) => s.refreshKnownVaults);
  const renameVault = useVaultStore((s) => s.renameVault);
  const relocateKnownVault = useVaultStore((s) => s.relocateKnownVault);
  const backupVault = useVaultStore((s) => s.backupVault);
  const addRoot = useVaultStore((s) => s.addRoot);
  const removeRoot = useVaultStore((s) => s.removeRoot);
  const scanRoots = useVaultStore((s) => s.scanRoots);
  const setRootShadowEnabled = useVaultStore((s) => s.setRootShadowEnabled);
  const setRootMirrorFolders = useVaultStore((s) => s.setRootMirrorFolders);
  const setEagleModalOpen = useVaultStore((s) => s.setEagleModalOpen);
  const setOnboardingOpen = useVaultStore((s) => s.setOnboardingOpen);
  const regenEntryThumbs = useVaultStore((s) => s.regenEntryThumbs);
  const addToast = useVaultStore((s) => s.addToast);

  const [preset, setPreset] = useState<PresetId>('documents');
  const [newVaultName, setNewVaultName] = useState('Studio Vault');
  const [rulesTarget, setRulesTarget] = useState<{ kind: 'root'; rootId: number; label: string } | { kind: 'vault' } | null>(null);
  const [rulesText, setRulesText] = useState('');
  const [rulesBusy, setRulesBusy] = useState(false);
  const [rulesPreview, setRulesPreview] = useState<{
    total_checked: number;
    would_keep: number;
    would_ignore: number;
    sample_ignored: Array<{ rel_path: string; reason: string }>;
  } | null>(null);

  const openRootRules = (rootId: number, label: string, existing: string[] = []) => {
    setRootMenuId(null);
    setRulesPreview(null);
    setRulesText(existing.join('\n'));
    setRulesTarget({ kind: 'root', rootId, label });
  };

  const openVaultRules = async () => {
    setRulesPreview(null);
    try {
      const settings = await vaultTransport.query<Record<string, unknown>>('vault.settings');
      const existing = Array.isArray(settings.vault_ignore_rules)
        ? (settings.vault_ignore_rules as string[])
        : [];
      setRulesText(existing.join('\n'));
    } catch {
      setRulesText('');
    }
    setRulesTarget({ kind: 'vault' });
  };

  const parseRulesLines = () =>
    rulesText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith('#'));

  const toggleRulePreset = (presetRules: string[]) => {
    const current = parseRulesLines();
    const allPresent = presetRules.every((r) => current.includes(r));
    const next = allPresent
      ? current.filter((r) => !presetRules.includes(r))
      : [...current, ...presetRules.filter((r) => !current.includes(r))];
    setRulesText(next.join('\n'));
    setRulesPreview(null);
  };

  const handlePreviewRules = async () => {
    if (!rulesTarget) return;
    const list = parseRulesLines();
    const previewRootId = rulesTarget.kind === 'root' ? rulesTarget.rootId : roots[0]?.id;
    if (!previewRootId) {
      addToast('Attach a monitored folder first to preview rules', 'info');
      return;
    }
    setRulesBusy(true);
    try {
      const res = await vaultTransport.query<{
        total_checked: number;
        would_keep: number;
        would_ignore: number;
        sample_ignored: Array<{ rel_path: string; reason: string }>;
      }>('root.preview_rules', {
        root_id: previewRootId,
        ignore_globs: rulesTarget.kind === 'root' ? list : (roots.find((r) => r.id === previewRootId)?.ignore_globs ?? []),
        vault_rules: rulesTarget.kind === 'vault' ? list : undefined,
        limit: 2000,
      });
      setRulesPreview(res);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRulesBusy(false);
    }
  };

  const handleSaveRules = async (rescan: boolean) => {
    if (!rulesTarget) return;
    const list = parseRulesLines();
    setRulesBusy(true);
    try {
      if (rulesTarget.kind === 'root') {
        await vaultTransport.dispatch('root.update_rules', {
          root_id: rulesTarget.rootId,
          ignore_globs: list,
        });
        await useVaultStore.getState().refreshSidebarData();
        if (rescan) await scanRoots(rulesTarget.rootId);
        addToast(`Saved rules for ${rulesTarget.label}`, 'success');
      } else {
        await vaultTransport.dispatch('settings.set', {
          key: 'vault_ignore_rules',
          value: list,
        });
        if (rescan) await scanRoots();
        addToast('Saved vault-wide ignore rules', 'success');
      }
      setRulesTarget(null);
      setRulesPreview(null);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRulesBusy(false);
    }
  };
  const [customVaultDir, setCustomVaultDir] = useState('');
  const [openDir, setOpenDir] = useState('');
  const [rootLabel, setRootLabel] = useState('Assets');
  const [rootPath, setRootPath] = useState('');
  const [showAddFolder, setShowAddFolder] = useState(false);
  const [showCreateVault, setShowCreateVault] = useState(false);
  const [vaultViewMode, setVaultViewMode] = useState<'grid' | 'list'>('grid');
  const [maintOpen, setMaintOpen] = useState(false);
  const [rootMenuId, setRootMenuId] = useState<number | null>(null);
  const [vaultMenuDir, setVaultMenuDir] = useState<string | null>(null);
  const [foldersMaxHeight, setFoldersMaxHeight] = useState(210);
  const dragResizeRef = useRef<{ startY: number; startH: number } | null>(null);
  const [confirmDeleteVault, setConfirmDeleteVault] = useState<{
    name: string;
    vault_dir: string;
  } | null>(null);
  const [renamingDir, setRenamingDir] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  useEffect(() => {
    if (!open) return;
    void refreshKnownVaults();
    setMaintOpen(false);
    setRootMenuId(null);
    setVaultMenuDir(null);
  }, [open, refreshKnownVaults]);

  const resolvedCreatePath = useMemo(() => {
    if (preset === 'custom') return customVaultDir.trim();
    const found = vaultPresets.find((p) => p.id === preset);
    if (!found) return customVaultDir.trim();
    const sep = found.path.includes('\\') ? '\\' : '/';
    return `${found.path}${sep}${slugFolderName(newVaultName)}`;
  }, [preset, vaultPresets, newVaultName, customVaultDir]);

  const handleBrowse = async (setter: (path: string) => void, title: string) => {
    const picked = await vaultTransport.pickDirectory(title);
    if (picked) setter(picked);
  };

  const activeVaultNorm = (vaultInfo?.vault_dir ?? '').replace(/\\/g, '/').toLowerCase();

  const rootCounts = useMemo(() => {
    let available = 0;
    let offline = 0;
    let attention = 0;
    for (const r of roots) {
      if (r.cloud_provider) {
        available += 1;
      } else if (!r.same_volume_shadow && r.volume_reason?.toLowerCase().includes('access')) {
        attention += 1;
      } else if (r.entry_count === 0 && !r.same_volume_shadow && r.volume_reason) {
        offline += 1;
      } else {
        available += 1;
      }
    }
    return { available, offline, attention };
  }, [roots]);

  const startExpandDrag = (e: React.PointerEvent<HTMLSpanElement>) => {
    dragResizeRef.current = { startY: e.clientY, startH: foldersMaxHeight };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const moveExpandDrag = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (!dragResizeRef.current) return;
    const next = Math.max(120, Math.min(520, dragResizeRef.current.startH + (e.clientY - dragResizeRef.current.startY)));
    setFoldersMaxHeight(next);
  };

  const endExpandDrag = () => {
    dragResizeRef.current = null;
  };

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={setOpen}
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
          <Database size={18} />
          <span>{t('modals.vaultManager.title')}</span>
        </span>
      }
      subtitle={t('modals.vaultManager.subtitle')}
      headerEnd={
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<HelpCircle size={15} />}
            ariaLabel="Open setup guide"
            onClick={() => {
              setOpen(false);
              setOnboardingOpen(true);
            }}
          />
          <PraxisButton
            label={t('modals.vaultManager.importEagle')}
            variant="secondary"
            icon={<FolderInput size={13} />}
            onClick={() => {
              setOpen(false);
              setEagleModalOpen(true);
            }}
          />
        </div>
      }
      width="min(820px, 94vw)"
      maxHeight="88dvh"
    >
      <div
        {...stylex.props(styles.shell)}
        onClick={() => {
          if (maintOpen) setMaintOpen(false);
          if (rootMenuId !== null) setRootMenuId(null);
          if (vaultMenuDir !== null) setVaultMenuDir(null);
        }}
      >
        {/* Card 1: Active Vault summary */}
        <div {...stylex.props(styles.card)}>
          <div {...stylex.props(styles.activeHeader)}>
            <div {...stylex.props(styles.activeLeft)}>
              <PraxisStatusDot
                label={
                  stats?.vault_open
                    ? `${t('modals.vaultManager.activeVault')}: ${vaultInfo?.vault_name ?? 'Vault'}`
                    : t('modals.vaultManager.noVault')
                }
                status={stats?.vault_open ? 'success' : 'warning'}
              />
              {stats?.vault_dir && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <Folder size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                  <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                    {stats.vault_dir}
                  </PraxisText>
                </div>
              )}
              {stats?.vault_open && (
                <div {...stylex.props(sharedStyles.rowWrap)} style={{ marginTop: 4 }}>
                  <PraxisButton
                    label={t('modals.vaultManager.openFolder')}
                    variant="secondary"
                    icon={<FolderOpen size={13} />}
                    onClick={() => {
                      if (stats.vault_dir && vaultTransport.runtimeKind === 'tauri') {
                        void vaultTransport.revealPath(stats.vault_dir).catch((err) => {
                          addToast(String(err), 'error');
                        });
                      }
                    }}
                  />
                  <PraxisButton
                    label={t('modals.vaultManager.backupDb')}
                    variant="secondary"
                    icon={<Database size={13} />}
                    onClick={() => void backupVault()}
                  />
                  <div {...stylex.props(styles.menuAnchor)} onClick={(e) => e.stopPropagation()}>
                    <PraxisButton
                      label={t('modals.vaultManager.maintenance')}
                      variant="secondary"
                      icon={<Wrench size={13} />}
                      onClick={() => setMaintOpen((v) => !v)}
                    />
                    {maintOpen && (
                      <div {...stylex.props(styles.popoverMenu)}>
                        <button
                          type="button"
                          {...stylex.props(styles.menuItemBtn)}
                          onClick={() => {
                            setMaintOpen(false);
                            void scanRoots();
                          }}
                        >
                          <RefreshCw size={12} />
                          <span>Scan All Folders</span>
                        </button>
                        <button
                          type="button"
                          {...stylex.props(styles.menuItemBtn)}
                          onClick={() => {
                            setMaintOpen(false);
                            void regenEntryThumbs(
                              [],
                              ['af', 'afphoto', 'afdesign', 'afpub', 'ai', 'fig', 'psd', 'psb'],
                              true,
                            );
                          }}
                        >
                          <ShieldCheck size={12} />
                          <span>Refresh Affinity / Missing Thumbs</span>
                        </button>
                        <button
                          type="button"
                          {...stylex.props(styles.menuItemBtn)}
                          onClick={() => {
                            setMaintOpen(false);
                            void backupVault();
                          }}
                        >
                          <Database size={12} />
                          <span>Create SQLite Backup</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div {...stylex.props(styles.statGroup)}>
              <div {...stylex.props(styles.statBlock)}>
                <span {...stylex.props(styles.statNumber)}>{formatCount(stats?.total_entries)}</span>
                <span {...stylex.props(styles.statLabel)}>Assets</span>
              </div>
              <div {...stylex.props(styles.statBlock)}>
                <span {...stylex.props(styles.statNumber)}>{formatCount(stats?.total_folders)}</span>
                <span {...stylex.props(styles.statLabel)}>Folders</span>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Monitored Folders */}
        {stats?.vault_open && (
          <div {...stylex.props(styles.card)}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Folder size={15} />
                <PraxisText size="sm" weight="semibold">
                  {t('modals.vaultManager.monitoredFolders')} ({roots.length})
                </PraxisText>
              </div>
              <PraxisButton
                label="Vault Ignore Rules"
                variant="ghost"
                icon={<EyeOff size={12} />}
                onClick={() => void openVaultRules()}
              />
            </div>

            <div {...stylex.props(styles.summaryPills)}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: praxisVars.textSecondary }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: '#22c55e' }} />
                {rootCounts.available} Available
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#f87171' }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: '#ef4444' }} />
                {rootCounts.offline} Offline
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#fbbf24' }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: '#f59e0b' }} />
                {rootCounts.attention} Attention required
              </span>
            </div>

            <div {...stylex.props(styles.folderList)} style={{ maxHeight: foldersMaxHeight }}>
              {roots.length === 0 ? (
                <PraxisText size="xs" color="secondary">
                  No folders monitored yet. Click "+ Track More Folders" below to attach a folder in place.
                </PraxisText>
              ) : (
                roots.map((r) => {
                  const statusLabel = r.cloud_provider_label
                    ? `${r.cloud_provider_label}`
                    : !r.same_volume_shadow && r.volume_reason?.toLowerCase().includes('access')
                      ? 'Needs Permission'
                      : r.entry_count === 0 && !r.same_volume_shadow && r.volume_reason
                        ? 'Offline (Unavailable)'
                        : 'Available';
                  return (
                    <div key={r.id} {...stylex.props(styles.folderRow)}>
                      <div {...stylex.props(styles.folderRowCol)}>
                        {r.cloud_provider ? <Cloud size={15} /> : <HardDrive size={15} />}
                        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <PraxisText size="sm" weight="semibold" maxLines={1}>
                            {r.label}
                          </PraxisText>
                          <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                            {r.abs_path}
                          </PraxisText>
                        </div>
                      </div>
                      <div {...stylex.props(styles.folderRowDivided)}>
                        <PraxisText size="xs" color="secondary" tabularNums>
                          {formatCount(r.entry_count)} assets
                        </PraxisText>
                      </div>
                      <div {...stylex.props(styles.folderRowDivided)}>
                        <PraxisText size="xs" color="secondary" maxLines={1}>
                          {statusLabel}
                        </PraxisText>
                      </div>
                      <div
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <PraxisIconButton
                          size="sm"
                          variant="ghost"
                          icon={<RefreshCw size={13} />}
                          ariaLabel={`Scan folder ${r.label}`}
                          onClick={() => void scanRoots(r.id)}
                        />
                        <div {...stylex.props(styles.menuAnchor)}>
                          <PraxisIconButton
                            size="sm"
                            variant="ghost"
                            icon={<MoreHorizontal size={14} />}
                            ariaLabel={`More options for ${r.label}`}
                            onClick={() => setRootMenuId(rootMenuId === r.id ? null : r.id)}
                          />
                          {rootMenuId === r.id && (
                            <div {...stylex.props(styles.popoverMenu)}>
                              <div style={{ padding: '4px 6px' }}>
                                <PraxisSwitch
                                  label="Mirror Folders"
                                  checked={r.mirror_folders !== false}
                                  onChange={(next) => {
                                    if (!busy) void setRootMirrorFolders(r.id, next);
                                  }}
                                />
                              </div>
                              <div
                                style={{
                                  padding: '4px 6px',
                                  opacity: !r.same_volume_shadow || busy ? 0.55 : 1,
                                }}
                                title={r.volume_reason ?? 'Opt-in 0-KB same-volume hardlink shadow'}
                              >
                                <PraxisSwitch
                                  label="Shadow Guard"
                                  checked={r.shadow_enabled}
                                  onChange={(next) => {
                                    if (r.same_volume_shadow && !busy) {
                                      void setRootShadowEnabled(r.id, next);
                                    }
                                  }}
                                />
                              </div>
                              <button
                                type="button"
                                {...stylex.props(styles.menuItemBtn)}
                                onClick={() => openRootRules(r.id, r.label, r.ignore_globs ?? [])}
                              >
                                <EyeOff size={12} />
                                <span>Folder Rules...</span>
                              </button>
                              <button
                                type="button"
                                {...stylex.props(styles.menuItemBtn)}
                                onClick={() => {
                                  setRootMenuId(null);
                                  void removeRoot(r.id);
                                }}
                              >
                                <Trash2 size={12} />
                                <span>Stop Monitoring</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {showAddFolder && (
              <div {...stylex.props(styles.inputRow)}>
                <div style={{ width: 120, flexShrink: 0 }}>
                  <PraxisTextInput
                    value={rootLabel}
                    onChange={setRootLabel}
                    placeholder="Folder label"
                    ariaLabel="Monitored folder label"
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <PraxisTextInput
                    value={rootPath}
                    onChange={setRootPath}
                    onEnter={(val) => {
                      if (rootLabel.trim() && val.trim()) {
                        void addRoot(rootLabel.trim(), val.trim());
                        setRootPath('');
                        setShowAddFolder(false);
                      }
                    }}
                    placeholder="C:\Folder\With\Assets"
                    ariaLabel="Monitored folder path"
                  />
                </div>
                {vaultTransport.runtimeKind === 'tauri' && (
                  <PraxisIconButton
                    icon={<FolderOpen size={14} />}
                    ariaLabel="Browse monitored asset folder"
                    onClick={() => void handleBrowse(setRootPath, 'Attach Asset Root Folder')}
                  />
                )}
                <PraxisButton
                  label="Monitor"
                  variant="primary"
                  icon={<FolderPlus size={13} />}
                  isDisabled={busy || !rootLabel.trim() || !rootPath.trim()}
                  onClick={() => {
                    if (rootLabel.trim() && rootPath.trim()) {
                      void addRoot(rootLabel.trim(), rootPath.trim());
                      setRootPath('');
                      setShowAddFolder(false);
                    }
                  }}
                />
              </div>
            )}

            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisButton
                label={showAddFolder ? 'Hide Add Folder' : 'Track More Folders'}
                variant="secondary"
                icon={<Plus size={13} />}
                onClick={() => setShowAddFolder((v) => !v)}
              />
              <span
                {...stylex.props(styles.dragHandle)}
                onPointerDown={startExpandDrag}
                onPointerMove={moveExpandDrag}
                onPointerUp={endExpandDrag}
              >
                Drag to expand ↕
              </span>
            </div>

            {rulesTarget && (
              <div
                style={{
                  marginTop: 8,
                  padding: '12px',
                  borderRadius: 10,
                  border: `1px solid ${praxisVars.borderStrong}`,
                  backgroundColor: praxisVars.surfaceInset,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <EyeOff size={14} />
                    <PraxisText size="xs" weight="semibold">
                      {rulesTarget.kind === 'root'
                        ? `Folder Rules: ${rulesTarget.label}`
                        : 'Vault-Wide Ignore Rules'}
                    </PraxisText>
                  </div>
                  <PraxisButton
                    label="Close"
                    variant="ghost"
                    onClick={() => {
                      setRulesTarget(null);
                      setRulesPreview(null);
                    }}
                  />
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {[
                    { label: 'Temp & Cache', rules: ['*.tmp', '*.bak', 'Thumbs.db', '.DS_Store'] },
                    { label: 'Dev Folders', rules: ['.git/**', 'node_modules/**', 'target/**'] },
                    { label: 'Zero-Byte Files', rules: ['min_size:1'] },
                    { label: 'Sidecars & Configs', rules: ['ext:ini,sxcu,xmp,aae'] },
                    { label: 'Large Archives', rules: ['ext:zip,rar,7z,iso'] },
                  ].map((presetItem) => {
                    const current = parseRulesLines();
                    const active = presetItem.rules.every((r) => current.includes(r));
                    return (
                      <button
                        key={presetItem.label}
                        type="button"
                        onClick={() => toggleRulePreset(presetItem.rules)}
                        style={{
                          padding: '3px 8px',
                          borderRadius: 999,
                          fontSize: 11,
                          fontFamily: praxisVars.fontUi,
                          cursor: 'pointer',
                          border: `1px solid ${active ? praxisVars.accentPrimary : praxisVars.borderSubtle}`,
                          backgroundColor: active ? 'rgba(59,130,246,0.12)' : praxisVars.surfacePanel,
                          color: active ? praxisVars.accentPrimary : praxisVars.textSecondary,
                        }}
                      >
                        {presetItem.label}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  value={rulesText}
                  onChange={(e) => {
                    setRulesText(e.target.value);
                    setRulesPreview(null);
                  }}
                  rows={5}
                  placeholder={'One rule per line:\n*.tmp\nnode_modules/**\next:log,bak\n!ext:png\nmin_size:1024\nmax_size:524288000'}
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: `1px solid ${praxisVars.borderSubtle}`,
                    backgroundColor: praxisVars.surfacePanel,
                    color: praxisVars.textPrimary,
                    fontFamily: praxisVars.fontMono,
                    fontSize: 11.5,
                    resize: 'vertical',
                  }}
                />
                {rulesPreview && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: `1px solid ${praxisVars.borderSubtle}`,
                      backgroundColor: praxisVars.surfacePanel,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      maxHeight: 150,
                      overflowY: 'auto',
                    }}
                  >
                    <PraxisText size="xs" weight="semibold" tabularNums>
                      Checked {rulesPreview.total_checked} files · Would keep {rulesPreview.would_keep} · Would ignore {rulesPreview.would_ignore}
                    </PraxisText>
                    {rulesPreview.sample_ignored.map((it) => (
                      <PraxisText key={it.rel_path} type="code" size="xs" color="secondary">
                        IGNORE {it.rel_path} ({it.reason})
                      </PraxisText>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                  <PraxisButton
                    label={rulesBusy ? 'Checking...' : 'Preview Impact'}
                    variant="secondary"
                    isDisabled={rulesBusy}
                    onClick={() => void handlePreviewRules()}
                  />
                  <PraxisButton
                    label="Save"
                    variant="secondary"
                    isDisabled={rulesBusy}
                    onClick={() => void handleSaveRules(false)}
                  />
                  <PraxisButton
                    label="Save & Rescan"
                    variant="primary"
                    isDisabled={rulesBusy}
                    onClick={() => void handleSaveRules(true)}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Card 3: Switch Vault */}
        <div {...stylex.props(styles.card)}>
          <div {...stylex.props(sharedStyles.rowBetween)} style={{ flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <Box size={16} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                <PraxisText size="sm" weight="semibold">
                  Switch Vault ({knownVaults.length})
                </PraxisText>
                <PraxisText size="xs" color="secondary">
                  Open another library or set it as the active vault.
                </PraxisText>
              </div>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <PraxisSegmented<'grid' | 'list'>
                ariaLabel="Vault list layout"
                value={vaultViewMode}
                onChange={setVaultViewMode}
                options={[
                  { value: 'grid', label: 'Grid' },
                  { value: 'list', label: 'List' },
                ]}
              />
              <PraxisButton
                label="Refresh"
                variant="secondary"
                icon={<RefreshCw size={12} />}
                isDisabled={busy}
                onClick={() => void refreshKnownVaults()}
              />
            </div>
          </div>

          {knownVaults.length === 0 ? (
            <PraxisText size="xs" color="secondary">
              No existing vaults found yet. Create one below or browse by folder path.
            </PraxisText>
          ) : (
            <div {...stylex.props(vaultViewMode === 'grid' ? styles.vaultGrid : styles.vaultList)}>
              {knownVaults.map((v) => {
                const isActive =
                  stats?.vault_open &&
                  v.vault_dir.replace(/\\/g, '/').toLowerCase() === activeVaultNorm;
                const isMissing = v.exists === false;
                const isRenaming = renamingDir === v.vault_dir;
                return (
                  <div
                    key={v.vault_dir}
                    {...stylex.props(
                      vaultViewMode === 'grid' ? styles.vaultCard : styles.vaultCardRow,
                    )}
                  >
                    <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {isRenaming ? (
                        <div {...stylex.props(styles.inputRow)}>
                          <PraxisTextInput
                            value={renameDraft}
                            onChange={setRenameDraft}
                            onEnter={(val) => {
                              if (val.trim()) {
                                void renameVault(v.vault_dir, val.trim());
                                setRenamingDir(null);
                              }
                            }}
                            placeholder="Vault display name"
                            ariaLabel={`Rename vault ${v.name}`}
                          />
                          <PraxisButton
                            label="Save"
                            variant="primary"
                            isDisabled={busy || !renameDraft.trim()}
                            onClick={() => {
                              void renameVault(v.vault_dir, renameDraft.trim());
                              setRenamingDir(null);
                            }}
                          />
                        </div>
                      ) : (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                          <Database size={13} style={{ flexShrink: 0 }} />
                          <PraxisText size="sm" weight="semibold" maxLines={1}>
                            {v.name}
                          </PraxisText>
                          {isMissing && <PraxisBadge label="Missing" variant="warning" />}
                        </div>
                      )}
                      {typeof v.entry_count === 'number' && !isMissing && (
                        <PraxisText size="xs" color="secondary" tabularNums>
                          {formatCount(v.entry_count)} assets
                        </PraxisText>
                      )}
                      <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                        {v.vault_dir}
                      </PraxisText>
                    </div>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        gap: 6,
                        flexShrink: 0,
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isActive ? (
                        <PraxisBadge label="Active" variant="success" />
                      ) : (
                        <PraxisButton
                          label="Switch"
                          variant="secondary"
                          isDisabled={busy || isMissing}
                          onClick={() => {
                            void switchVault(v.vault_dir);
                            setOpen(false);
                          }}
                        />
                      )}
                      <div {...stylex.props(styles.menuAnchor)}>
                        <PraxisIconButton
                          size="sm"
                          variant="ghost"
                          icon={<MoreHorizontal size={14} />}
                          ariaLabel={`More actions for ${v.name}`}
                          onClick={() =>
                            setVaultMenuDir(vaultMenuDir === v.vault_dir ? null : v.vault_dir)
                          }
                        />
                        {vaultMenuDir === v.vault_dir && (
                          <div {...stylex.props(styles.popoverMenu)}>
                            <button
                              type="button"
                              {...stylex.props(styles.menuItemBtn)}
                              onClick={() => {
                                setVaultMenuDir(null);
                                setRenamingDir(v.vault_dir);
                                setRenameDraft(v.name);
                              }}
                            >
                              <Pencil size={12} />
                              <span>Rename</span>
                            </button>
                            {isMissing && (
                              <button
                                type="button"
                                {...stylex.props(styles.menuItemBtn)}
                                onClick={() => {
                                  setVaultMenuDir(null);
                                  void handleBrowse((picked) => {
                                    void relocateKnownVault(v.vault_dir, picked);
                                  }, 'Locate Vault Folder');
                                }}
                              >
                                <FolderOpen size={12} />
                                <span>Relocate...</span>
                              </button>
                            )}
                            <button
                              type="button"
                              {...stylex.props(styles.menuItemBtn)}
                              onClick={() => {
                                setVaultMenuDir(null);
                                void removeKnownVault(v.vault_dir);
                              }}
                            >
                              <EyeOff size={12} />
                              <span>Forget from List</span>
                            </button>
                            <button
                              type="button"
                              {...stylex.props(styles.menuItemBtn)}
                              onClick={() => {
                                setVaultMenuDir(null);
                                setConfirmDeleteVault({ name: v.name, vault_dir: v.vault_dir });
                              }}
                            >
                              <Trash2 size={12} />
                              <span>Delete Vault DB...</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div {...stylex.props(styles.inputRow)}>
            <div style={{ flex: 1 }}>
              <PraxisTextInput
                value={openDir}
                onChange={setOpenDir}
                onEnter={(val) => {
                  if (val.trim()) {
                    void openVault(val.trim());
                    setOpenDir('');
                    setOpen(false);
                  }
                }}
                placeholder="Browse an existing vault by folder path..."
                ariaLabel="Existing vault folder path"
              />
            </div>
            {vaultTransport.runtimeKind === 'tauri' && (
              <PraxisIconButton
                icon={<FolderOpen size={14} />}
                ariaLabel="Browse existing vault folder"
                onClick={() => void handleBrowse(setOpenDir, 'Open Existing Visionary Vault')}
              />
            )}
            <PraxisButton
              label="Switch"
              variant="secondary"
              isDisabled={busy || !openDir.trim()}
              onClick={() => {
                if (openDir.trim()) {
                  void openVault(openDir.trim());
                  setOpenDir('');
                  setOpen(false);
                }
              }}
            />
          </div>
        </div>

        {/* Footer Bar: Create New Vault */}
        <button
          type="button"
          {...stylex.props(styles.createBar)}
          onClick={() => setShowCreateVault((v) => !v)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
            <span
              style={{
                width: 28,
                height: 28,
                borderRadius: 6,
                border: `1px solid ${praxisVars.borderSubtle}`,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Plus size={15} />
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <PraxisText size="sm" weight="semibold">
                Create New Vault
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                Set up a separate library with its own database and monitored folders.
              </PraxisText>
            </span>
          </span>
          {showCreateVault ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>

        {showCreateVault && (
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <PraxisSegmented<PresetId>
                ariaLabel="Vault storage location preset"
                value={preset}
                onChange={setPreset}
                options={[
                  { value: 'documents', label: 'Documents' },
                  { value: 'appdata', label: 'AppData' },
                  { value: 'user', label: 'User Folder' },
                  { value: 'custom', label: 'Custom Path' },
                ]}
              />
              <div {...stylex.props(styles.inputRow)}>
                <div style={{ flex: 1 }}>
                  <PraxisTextInput
                    value={newVaultName}
                    onChange={setNewVaultName}
                    placeholder="Vault name (e.g. Studio Vault)"
                    ariaLabel="New vault name"
                  />
                </div>
                {preset === 'custom' && (
                  <>
                    <div style={{ flex: 1 }}>
                      <PraxisTextInput
                        value={customVaultDir}
                        onChange={setCustomVaultDir}
                        placeholder="C:\Path\To\NewVault"
                        ariaLabel="Custom vault folder path"
                      />
                    </div>
                    {vaultTransport.runtimeKind === 'tauri' && (
                      <PraxisIconButton
                        icon={<FolderOpen size={14} />}
                        ariaLabel="Browse new vault folder"
                        onClick={() => void handleBrowse(setCustomVaultDir, 'Choose New Vault Folder')}
                      />
                    )}
                  </>
                )}
                <PraxisButton
                  label="Create"
                  variant="primary"
                  isDisabled={busy || !newVaultName.trim() || !resolvedCreatePath}
                  onClick={() => {
                    void createVault(resolvedCreatePath, newVaultName.trim()).then(() => {
                      setShowCreateVault(false);
                    });
                  }}
                />
              </div>
              <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                Target DB Folder: {resolvedCreatePath || '(Loading presets...)'}
              </PraxisText>
            </div>
          </PraxisSurface>
        )}
      </div>

      <StudioDialog
        isOpen={Boolean(confirmDeleteVault)}
        onOpenChange={(v) => !v && setConfirmDeleteVault(null)}
        title="Delete Vault Database?"
        subtitle="Only the SQLite vault database folder (thumbs, snapshots, shadows) will be removed. Your monitored folders and original media files remain completely untouched."
        width="min(480px, 92vw)"
        footer={
          <>
            <PraxisButton
              label="Cancel"
              variant="ghost"
              onClick={() => setConfirmDeleteVault(null)}
            />
            <PraxisButton
              label="Delete Vault DB"
              variant="primary"
              isDisabled={busy}
              onClick={() => {
                if (!confirmDeleteVault) return;
                const dir = confirmDeleteVault.vault_dir;
                setConfirmDeleteVault(null);
                void deleteVault(dir);
              }}
            />
          </>
        }
      >
        {confirmDeleteVault && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <PraxisText size="sm" weight="semibold">
              {confirmDeleteVault.name}
            </PraxisText>
            <PraxisText type="code" size="xs" color="secondary">
              {confirmDeleteVault.vault_dir}
            </PraxisText>
          </div>
        )}
      </StudioDialog>
    </StudioDialog>
  );
};
