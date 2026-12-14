import React, { useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Database,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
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
  const backupVault = useVaultStore((s) => s.backupVault);
  const addRoot = useVaultStore((s) => s.addRoot);
  const removeRoot = useVaultStore((s) => s.removeRoot);
  const scanRoots = useVaultStore((s) => s.scanRoots);
  const setRootShadowEnabled = useVaultStore((s) => s.setRootShadowEnabled);
  const setEagleModalOpen = useVaultStore((s) => s.setEagleModalOpen);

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
      title="Vault & Monitored Roots"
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
                  label="Port Eagle .library..."
                  variant="secondary"
                  icon={<FolderInput size={13} />}
                  onClick={() => {
                    setOpen(false);
                    setEagleModalOpen(true);
                  }}
                />
                {stats?.vault_open && (
                  <PraxisButton
                    label="Backup DB"
                    variant="ghost"
                    icon={<ShieldCheck size={13} />}
                    onClick={() => void backupVault()}
                  />
                )}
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
            <span {...stylex.props(sharedStyles.sectionHeader)}>
              Detected & Recent Vaults ({knownVaults.length})
            </span>
            {knownVaults.length === 0 ? (
              <PraxisText size="xs" color="secondary">
                No existing vaults found in Documents, AppData, or Home yet. Create one below.
              </PraxisText>
            ) : (
              knownVaults.map((v) => {
                const isActive =
                  stats?.vault_open && v.vault_dir.replace(/\\/g, '/').toLowerCase() === activeVaultNorm;
                return (
                  <div key={v.vault_dir} {...stylex.props(styles.rootRow)}>
                    <div {...stylex.props(styles.rootMeta)}>
                      <div {...stylex.props(sharedStyles.rowCompact)}>
                        <Database size={12} />
                        <PraxisText size="sm" weight="semibold">
                          {v.name}
                        </PraxisText>
                        {typeof v.entry_count === 'number' && (
                          <PraxisBadge label={`${v.entry_count} assets`} variant="neutral" />
                        )}
                        {isActive && <PraxisBadge label="Active" variant="success" />}
                      </div>
                      <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                        {v.vault_dir}
                      </PraxisText>
                    </div>
                    <div {...stylex.props(sharedStyles.rowCompact)}>
                      <PraxisButton
                        label={isActive ? 'Reopen' : 'Open'}
                        variant={isActive ? 'ghost' : 'secondary'}
                        isDisabled={busy}
                        onClick={() => void switchVault(v.vault_dir)}
                      />
                      <PraxisIconButton
                        size="sm"
                        variant="ghost"
                        icon={<Trash2 size={12} />}
                        ariaLabel={`Delete vault ${v.name}`}
                        isDisabled={busy}
                        onClick={() => setConfirmDeleteVault({ name: v.name, vault_dir: v.vault_dir })}
                      />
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
            <span {...stylex.props(sharedStyles.sectionHeader)}>Create New Multi-Root Vault</span>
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
              Vault database, WebP thumbnails, and Git snapshots live here without adding sidecars to
              your media directories.
            </PraxisText>
          </div>
        </PraxisSurface>

        {stats?.vault_open && (
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(styles.cardInner)}>
              <div {...stylex.props(sharedStyles.rowBetween)}>
                <span {...stylex.props(sharedStyles.sectionHeader)}>
                  Attached Roots ({roots.length})
                </span>
                <PraxisButton
                  label="Scan All"
                  variant="secondary"
                  icon={<RefreshCw size={13} />}
                  isDisabled={busy || roots.length === 0}
                  onClick={() => void scanRoots()}
                />
              </div>

              {roots.map((r) => (
                <div key={r.id} {...stylex.props(styles.rootRow)}>
                  <div {...stylex.props(styles.rootMeta)}>
                    <div {...stylex.props(sharedStyles.rowWrap)}>
                      <HardDrive size={12} />
                      <PraxisText size="sm" weight="semibold">
                        {r.label}
                      </PraxisText>
                      <PraxisBadge label={`${r.entry_count}`} />
                      <PraxisBadge
                        label={r.same_volume_shadow ? '0-KB Hardlink Ready' : 'Different Drive'}
                        variant={r.same_volume_shadow ? 'success' : 'warning'}
                      />
                    </div>
                    <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                      {r.abs_path}
                    </PraxisText>
                  </div>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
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
                      ariaLabel={`Scan ${r.label}`}
                      onClick={() => void scanRoots(r.id)}
                    />
                    <PraxisIconButton
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={12} />}
                      ariaLabel={`Detach ${r.label}`}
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
                    placeholder="Label"
                    ariaLabel="Root label"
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
                  ariaLabel="Root folder path"
                />
                {vaultTransport.runtimeKind === 'tauri' && (
                  <PraxisIconButton
                    icon={<FolderOpen size={14} />}
                    ariaLabel="Browse asset root folder"
                    onClick={() => void handleBrowse(setRootPath, 'Attach Asset Root Folder')}
                  />
                )}
                <PraxisButton
                  label="Attach"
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
      </div>

      <StudioDialog
        isOpen={Boolean(confirmDeleteVault)}
        onOpenChange={(v) => !v && setConfirmDeleteVault(null)}
        title="Delete Vault Database?"
        subtitle="Only the SQLite vault database folder (thumbs, snapshots, shadows) will be removed. Your attached external folders and original media files remain completely untouched."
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
