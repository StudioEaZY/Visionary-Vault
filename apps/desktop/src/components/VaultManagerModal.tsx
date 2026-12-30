import React, { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Cloud,
  Database,
  EyeOff,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Trash2,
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
import { StudioDialog } from './StudioDialog';

type PresetId = 'documents' | 'appdata' | 'user' | 'custom';

const styles = stylex.create({
  bodyCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  cardInner: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  inputRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  rootRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: '8px',
    padding: '8px 10px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceElevated,
  },
  rootMeta: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    flex: 1,
    gap: '2px',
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

export const VaultManagerModal: React.FC = () => {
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

  const [preset, setPreset] = useState<PresetId>('documents');
  const [newVaultName, setNewVaultName] = useState('Studio Vault');
  const [customVaultDir, setCustomVaultDir] = useState('');
  const [openDir, setOpenDir] = useState('');
  const [rootLabel, setRootLabel] = useState('Assets');
  const [rootPath, setRootPath] = useState('');
  const [confirmDeleteVault, setConfirmDeleteVault] = useState<{
    name: string;
    vault_dir: string;
  } | null>(null);
  const [renamingDir, setRenamingDir] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  useEffect(() => {
    if (!open) return;
    void refreshKnownVaults();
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

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={setOpen}
      title="Vault & Monitored Folders"
      width="min(720px, 92vw)"
      maxHeight="86dvh"
    >
      <div {...stylex.props(styles.bodyCol)}>
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.cardInner)}>
            <div {...stylex.props(sharedStyles.rowBetween)} style={{ flexWrap: 'wrap', gap: 8 }}>
              <PraxisStatusDot
                label={
                  stats?.vault_open
                    ? `Active: ${vaultInfo?.vault_name ?? 'Vault'}`
                    : 'No Vault Open'
                }
                status={stats?.vault_open ? 'success' : 'warning'}
              />
              <div {...stylex.props(sharedStyles.rowWrap)}>
                <PraxisButton
                  label="Setup guide"
                  variant="ghost"
                  icon={<Cloud size={13} />}
                  onClick={() => {
                    setOpen(false);
                    setOnboardingOpen(true);
                  }}
                />
                <PraxisButton
                  label="Port Eagle .library..."
                  variant="secondary"
                  icon={<FolderInput size={13} />}
                  onClick={() => {
                    setOpen(false);
                    setEagleModalOpen(true);
                  }}
                />
              </div>
            </div>
            {stats?.vault_dir && (
              <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                DB: {stats.vault_dir}
              </PraxisText>
            )}
          </div>
        </PraxisSurface>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.cardInner)}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <span {...stylex.props(sharedStyles.sectionHeader)}>
                Detected & Recent Vaults ({knownVaults.length})
              </span>
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<RefreshCw size={12} />}
                ariaLabel="Rescan vaults on disk"
                isDisabled={busy}
                onClick={() => void refreshKnownVaults()}
              />
            </div>
            {knownVaults.length === 0 ? (
              <PraxisText size="xs" color="secondary">
                No existing vaults found in Documents, AppData, or Home yet. Create one below.
              </PraxisText>
            ) : (
              knownVaults.map((v) => {
                const isActive =
                  stats?.vault_open && v.vault_dir.replace(/\\/g, '/').toLowerCase() === activeVaultNorm;
                const isMissing = v.exists === false;
                const isRenaming = renamingDir === v.vault_dir;
                return (
                  <div key={v.vault_dir} {...stylex.props(styles.rootRow)}>
                    <div {...stylex.props(styles.rootMeta)}>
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
                          <PraxisButton
                            label="Cancel"
                            variant="ghost"
                            onClick={() => setRenamingDir(null)}
                          />
                        </div>
                      ) : (
                        <div {...stylex.props(sharedStyles.rowCompact)}>
                          <Database size={12} />
                          <PraxisText size="sm" weight="semibold">
                            {v.name}
                          </PraxisText>
                          {typeof v.entry_count === 'number' && !isMissing && (
                            <PraxisBadge label={`${v.entry_count} assets`} variant="neutral" />
                          )}
                          {isMissing && <PraxisBadge label="Missing on disk" variant="warning" />}
                          {isActive && !isMissing && <PraxisBadge label="Active" variant="success" />}
                        </div>
                      )}
                      <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                        {v.vault_dir}
                      </PraxisText>
                    </div>
                    <div {...stylex.props(sharedStyles.rowCompact)}>
                      {isMissing ? (
                        <PraxisButton
                          label="Relocate..."
                          variant="secondary"
                          isDisabled={busy || vaultTransport.runtimeKind !== 'tauri'}
                          onClick={() => {
                            void vaultTransport
                              .pickDirectory(`Relocate Vault "${v.name}"`)
                              .then((picked) => {
                                if (picked) void relocateKnownVault(v.vault_dir, picked);
                              });
                          }}
                        />
                      ) : (
                        <>
                          <PraxisButton
                            label={isActive ? 'Reopen' : 'Open'}
                            variant={isActive ? 'ghost' : 'secondary'}
                            isDisabled={busy}
                            onClick={() => void switchVault(v.vault_dir)}
                          />
                          <PraxisIconButton
                            size="sm"
                            variant="ghost"
                            icon={<Pencil size={12} />}
                            ariaLabel={`Rename vault ${v.name}`}
                            isDisabled={busy}
                            onClick={() => {
                              setRenamingDir(v.vault_dir);
                              setRenameDraft(v.name);
                            }}
                          />
                        </>
                      )}
                      <PraxisIconButton
                        size="sm"
                        variant="ghost"
                        icon={<EyeOff size={12} />}
                        ariaLabel={`Forget vault ${v.name} from list`}
                        isDisabled={busy}
                        onClick={() => removeKnownVault(v.vault_dir)}
                      />
                      {!isMissing && (
                        <PraxisIconButton
                          size="sm"
                          variant="ghost"
                          icon={<Trash2 size={12} />}
                          ariaLabel={`Delete vault ${v.name}`}
                          isDisabled={busy}
                          onClick={() => setConfirmDeleteVault({ name: v.name, vault_dir: v.vault_dir })}
                        />
                      )}
                    </div>
                  </div>
                );
              })
            )}

            <div {...stylex.props(styles.inputRow)}>
              <PraxisTextInput
                value={openDir}
                onChange={setOpenDir}
                onEnter={(val) => {
                  if (val.trim()) void openVault(val.trim());
                }}
                placeholder="Open custom vault folder path..."
                ariaLabel="Custom existing vault folder path"
              />
              {vaultTransport.runtimeKind === 'tauri' && (
                <PraxisIconButton
                  icon={<FolderOpen size={14} />}
                  ariaLabel="Browse existing vault folder"
                  onClick={() => void handleBrowse(setOpenDir, 'Open Vault Directory')}
                />
              )}
              <PraxisButton
                label="Open"
                variant="secondary"
                isDisabled={busy || !openDir.trim()}
                onClick={() => void openVault(openDir.trim())}
              />
            </div>
          </div>
        </PraxisSurface>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.cardInner)}>
            <span {...stylex.props(sharedStyles.sectionHeader)}>Create New Vault</span>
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
              <PraxisTextInput
                value={newVaultName}
                onChange={setNewVaultName}
                placeholder="Vault display name"
                ariaLabel="New vault name"
              />
              <PraxisButton
                label="Create Vault"
                variant="primary"
                isDisabled={busy || !resolvedCreatePath || !newVaultName.trim()}
                onClick={() => void createVault(resolvedCreatePath, newVaultName.trim())}
              />
            </div>
            {preset === 'custom' ? (
              <div {...stylex.props(styles.inputRow)}>
                <PraxisTextInput
                  value={customVaultDir}
                  onChange={setCustomVaultDir}
                  onEnter={() => {
                    if (resolvedCreatePath && newVaultName.trim()) {
                      void createVault(resolvedCreatePath, newVaultName.trim());
                    }
                  }}
                  placeholder="C:\\Path\\To\\NewVaultDB"
                  ariaLabel="Custom new vault directory"
                />
                {vaultTransport.runtimeKind === 'tauri' && (
                  <PraxisIconButton
                    icon={<FolderOpen size={14} />}
                    ariaLabel="Choose custom vault folder"
                    onClick={() =>
                      void handleBrowse(setCustomVaultDir, 'Select Vault Storage Folder')
                    }
                  />
                )}
              </div>
            ) : (
              <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                Target DB Folder: {resolvedCreatePath || '(Loading presets...)'}
              </PraxisText>
            )}
            <PraxisText type="supporting" size="xs">
              Vault database, WebP thumbnails, and Git-friendly snapshots live here without adding
              sidecars to your media folders. You can monitor multiple folders after creation.
            </PraxisText>
          </div>
        </PraxisSurface>

        {stats?.vault_open && (
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(styles.cardInner)}>
              <div {...stylex.props(sharedStyles.rowBetween)}>
                <span {...stylex.props(sharedStyles.sectionHeader)}>
                  Monitored Folders ({roots.length})
                </span>
                <PraxisButton
                  label="Scan All Folders"
                  variant="secondary"
                  icon={<RefreshCw size={13} />}
                  isDisabled={busy || roots.length === 0}
                  onClick={() => void scanRoots()}
                />
              </div>
              <PraxisText type="supporting" size="xs">
                Folders are indexed in place; originals never move. Mirror Folders mirrors each
                folder hierarchy into the vault tree.
              </PraxisText>

              {roots.map((r) => (
                <div key={r.id} {...stylex.props(styles.rootRow)}>
                  <div {...stylex.props(styles.rootMeta)}>
                    <div {...stylex.props(sharedStyles.rowWrap)}>
                      {r.cloud_provider ? <Cloud size={12} /> : <HardDrive size={12} />}
                      <PraxisText size="sm" weight="semibold">
                        {r.label}
                      </PraxisText>
                      <PraxisBadge label={`${r.entry_count} assets`} />
                      {r.cloud_provider_label && (
                        <PraxisBadge label={`${r.cloud_provider_label} folder`} variant="info" />
                      )}
                      <PraxisBadge
                        label={r.same_volume_shadow ? '0-KB Hardlink Ready' : 'Shadow unavailable'}
                        variant={r.same_volume_shadow ? 'success' : 'warning'}
                      />
                    </div>
                    <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                      {r.abs_path}
                    </PraxisText>
                  </div>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <div title="Automatically mirror source directory hierarchy as virtual folders on scan">
                      <PraxisSwitch
                        label="Mirror Folders"
                        checked={r.mirror_folders !== false}
                        onChange={(next) => {
                          if (!busy) {
                            void setRootMirrorFolders(r.id, next);
                          }
                        }}
                      />
                    </div>
                    <div
                      style={
                        !r.same_volume_shadow || busy
                          ? { opacity: 0.55, pointerEvents: 'none' }
                          : undefined
                      }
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
                    <PraxisIconButton
                      size="sm"
                      variant="ghost"
                      icon={<RefreshCw size={12} />}
                      ariaLabel={`Scan folder ${r.label}`}
                      onClick={() => void scanRoots(r.id)}
                    />
                    <PraxisIconButton
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={12} />}
                      ariaLabel={`Stop monitoring ${r.label}`}
                      onClick={() => void removeRoot(r.id)}
                    />
                  </div>
                </div>
              ))}

              <div {...stylex.props(styles.inputRow)}>
                <div style={{ width: 110, flexShrink: 0 }}>
                  <PraxisTextInput
                    value={rootLabel}
                    onChange={setRootLabel}
                    placeholder="Folder label"
                    ariaLabel="Monitored folder label"
                  />
                </div>
                <PraxisTextInput
                  value={rootPath}
                  onChange={setRootPath}
                  onEnter={(val) => {
                    if (rootLabel.trim() && val.trim()) {
                      void addRoot(rootLabel.trim(), val.trim());
                      setRootPath('');
                    }
                  }}
                  placeholder="C:\\Folder\\With\\Assets"
                  ariaLabel="Monitored folder path"
                />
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
                    }
                  }}
                />
              </div>
            </div>
          </PraxisSurface>
        )}

        {stats?.vault_open && (
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(styles.cardInner)}>
              <span {...stylex.props(sharedStyles.sectionHeader)}>Maintenance</span>
              <div {...stylex.props(sharedStyles.rowWrap)}>
                <PraxisButton
                  label="Backup Vault Database"
                  variant="secondary"
                  icon={<ShieldCheck size={13} />}
                  onClick={() => void backupVault()}
                />
                <PraxisButton
                  label="Refresh Affinity / Missing Thumbs"
                  variant="ghost"
                  icon={<RefreshCw size={13} />}
                  isDisabled={busy}
                  onClick={() =>
                    void regenEntryThumbs(
                      [],
                      ['af', 'afphoto', 'afdesign', 'afpub', 'ai', 'fig', 'psd', 'psb'],
                      true,
                    )
                  }
                />
              </div>
              <PraxisText type="supporting" size="xs">
                Backups capture the vault database, thumbnails, and snapshots. Media folders remain
                untouched.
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
