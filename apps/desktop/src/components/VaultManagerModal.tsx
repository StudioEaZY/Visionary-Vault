import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { FolderOpen, FolderPlus, HardDrive, RefreshCw, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import {
  PraxisAdaptiveDialog,
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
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

const styles = stylex.create({
  bodyCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    maxHeight: '72vh',
    overflowY: 'auto',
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
    gap: '8px',
    padding: '6px 8px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceElevated,
  },
  rootMeta: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    gap: '2px',
  },
});

export const VaultManagerModal: React.FC = () => {
  const open = useVaultStore((s) => s.vaultModalOpen);
  const setOpen = useVaultStore((s) => s.setVaultModalOpen);
  const stats = useVaultStore((s) => s.stats);
  const vaultInfo = useVaultStore((s) => s.vaultInfo);
  const roots = useVaultStore((s) => s.roots);
  const busy = useVaultStore((s) => s.busy);
  const createVault = useVaultStore((s) => s.createVault);
  const openVault = useVaultStore((s) => s.openVault);
  const backupVault = useVaultStore((s) => s.backupVault);
  const addRoot = useVaultStore((s) => s.addRoot);
  const removeRoot = useVaultStore((s) => s.removeRoot);
  const scanRoots = useVaultStore((s) => s.scanRoots);
  const setRootShadowEnabled = useVaultStore((s) => s.setRootShadowEnabled);
  const setEagleModalOpen = useVaultStore((s) => s.setEagleModalOpen);

  const [openDir, setOpenDir] = useState(vaultInfo?.vault_dir ?? '');
  const [newVaultDir, setNewVaultDir] = useState('');
  const [newVaultName, setNewVaultName] = useState('Studio Vault');
  const [rootLabel, setRootLabel] = useState('Assets');
  const [rootPath, setRootPath] = useState('');

  const handleBrowse = async (setter: (path: string) => void, title: string) => {
    const picked = await vaultTransport.pickDirectory(title);
    if (picked) setter(picked);
  };

  return (
    <PraxisAdaptiveDialog isOpen={open} onOpenChange={setOpen} title="Vault & Monitored Roots">
      <div {...stylex.props(styles.bodyCol)}>
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.cardInner)}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisStatusDot
                label={
                  stats?.vault_open
                    ? `Active: ${vaultInfo?.vault_name ?? 'Vault'}`
                    : 'No Vault Open'
                }
                status={stats?.vault_open ? 'success' : 'warning'}
              />
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <PraxisBadge label="0 Sidecars" variant="info" />
                {stats?.vault_open && (
                  <>
                    <PraxisButton
                      label="Port Eagle .library..."
                      variant="secondary"
                      icon={<Sparkles size={13} />}
                      onClick={() => {
                        setOpen(false);
                        setEagleModalOpen(true);
                      }}
                    />
                    <PraxisButton
                      label="Backup DB"
                      variant="ghost"
                      icon={<ShieldCheck size={13} />}
                      onClick={() => void backupVault()}
                    />
                  </>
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
            <span {...stylex.props(sharedStyles.sectionHeader)}>Open Existing Vault Folder</span>
            <div {...stylex.props(styles.inputRow)}>
              <PraxisTextInput
                value={openDir}
                onChange={setOpenDir}
                onEnter={(val) => {
                  if (val.trim()) void openVault(val.trim());
                }}
                placeholder="C:\\Path\\To\\VaultDB"
                ariaLabel="Existing vault folder path"
              />
              {vaultTransport.runtimeKind === 'tauri' && (
                <PraxisIconButton
                  icon={<FolderOpen size={14} />}
                  ariaLabel="Browse vault directory"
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
            <PraxisTextInput
              value={newVaultName}
              onChange={setNewVaultName}
              placeholder="Vault display name"
              ariaLabel="New vault name"
            />
            <div {...stylex.props(styles.inputRow)}>
              <PraxisTextInput
                value={newVaultDir}
                onChange={setNewVaultDir}
                onEnter={(val) => {
                  if (val.trim() && newVaultName.trim()) {
                    void createVault(val.trim(), newVaultName.trim());
                  }
                }}
                placeholder="C:\\Path\\To\\Store\\vault.sqlite"
                ariaLabel="New vault directory"
              />
              {vaultTransport.runtimeKind === 'tauri' && (
                <PraxisIconButton
                  icon={<FolderOpen size={14} />}
                  ariaLabel="Choose new vault folder"
                  onClick={() => void handleBrowse(setNewVaultDir, 'Select Vault Storage Folder')}
                />
              )}
              <PraxisButton
                label="Create"
                variant="primary"
                isDisabled={busy || !newVaultDir.trim() || !newVaultName.trim()}
                onClick={() => void createVault(newVaultDir.trim(), newVaultName.trim())}
              />
            </div>
            <PraxisText type="supporting" size="xs">
              Vault database, WebP thumbnails, and Git snapshots live here without touching asset directories.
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
                    <div {...stylex.props(sharedStyles.rowCompact)}>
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
    </PraxisAdaptiveDialog>
  );
};
