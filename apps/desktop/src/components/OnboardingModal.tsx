import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { invoke } from '@tauri-apps/api/core';
import {
  CheckCircle2,
  CloudDownload,
  Cpu,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Images,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { getProviderPreset } from '../ai/providerPresets';
import { useI18n } from '../i18n/i18nStore';
import { loadOnboarding, markGallerySeeded, saveOnboarding, type OnboardingRecord } from '../onboarding/onboardingState';
import { useAppPreferences, type DropPolicy } from '../store/preferencesStore';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';
import { vaultTransport, type GalleryVaultInfoDto, type VaultCheckPathResultDto, type VaultDiscoverDto } from '../transport';
import { StudioDialog } from './StudioDialog';

interface ModelPackStatus {
  id: string;
  label?: string;
  approx_mb?: number;
  installed: boolean;
  missing_files: string[];
}

interface SemanticModelStatus {
  installed: boolean;
  packs: ModelPackStatus[];
  index_state: {
    running: boolean;
    paused: boolean;
    pending: number;
    done: number;
    failed: number;
    total_embeddings: number;
  };
  ram_preset?: string;
  ocr_engine?: string;
}

interface DownloadProgress {
  active: boolean;
  pack_id: string;
  bytes_done: number;
  bytes_total: number;
  current_file: string;
}

interface AiProviderConfig {
  id: string;
  label: string;
  protocol: string;
  base_url: string;
  api_key_ref?: string | null;
  headers: Record<string, string>;
  models: Array<{ id: string; label?: string | null; capabilities: string[] }>;
  enabled: boolean;
  chat_path: string;
  models_path: string;
  timeout_secs?: number | null;
}

interface AiConfig {
  providers: AiProviderConfig[];
  routing: Record<string, { provider_id: string; model: string }>;
  personalization: boolean;
}

function slugFolderName(name: string): string {
  return (
    name
      .trim()
      .replace(/[<>:"/\\|?*]+/g, '_')
      .replace(/\s+/g, '_') || 'StudioVault'
  );
}

function baseName(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] || 'Folder';
}

function joinPath(base: string, child: string): string {
  const separator = base.includes('\\') ? '\\' : '/';
  return `${base.replace(/[\\/]+$/, '')}${separator}${child}`;
}

export const OnboardingModal: React.FC = () => {
  const { t } = useI18n();
  const open = useVaultStore((s) => s.onboardingOpen);
  const setOpen = useVaultStore((s) => s.setOnboardingOpen);
  const setVaultModalOpen = useVaultStore((s) => s.setVaultModalOpen);
  const stats = useVaultStore((s) => s.stats);
  const vaultInfo = useVaultStore((s) => s.vaultInfo);
  const vaultPresets = useVaultStore((s) => s.vaultPresets);
  const roots = useVaultStore((s) => s.roots);
  const refreshKnownVaults = useVaultStore((s) => s.refreshKnownVaults);
  const createVault = useVaultStore((s) => s.createVault);
  const openVault = useVaultStore((s) => s.openVault);
  const addToast = useVaultStore((s) => s.addToast);
  const preferences = useAppPreferences((s) => s.preferences);
  const updatePreferences = useAppPreferences((s) => s.update);

  const [record, setRecord] = useState<OnboardingRecord>(() => loadOnboarding());
  const [tab, setTab] = useState<'vault' | 'gallery'>(() =>
    loadOnboarding().vaultComplete ? 'gallery' : 'vault',
  );
  const [vaultPath, setVaultPath] = useState<'create' | 'open' | 'monitor'>('create');
  const [vaultName, setVaultName] = useState('Studio Vault');
  const [vaultDir, setVaultDir] = useState('');
  const [openDir, setOpenDir] = useState('');
  const [monitorDir, setMonitorDir] = useState('');
  const [busy, setBusy] = useState(false);
  const [gallery, setGallery] = useState<GalleryVaultInfoDto | null>(null);
  const [gallerySelected, setGallerySelected] = useState<Record<string, boolean>>({});
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [modelStatus, setModelStatus] = useState<SemanticModelStatus | null>(null);
  const [countdown, setCountdown] = useState(8);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupStatus, setSetupStatus] = useState('');
  const [setupGuard, setSetupGuard] = useState(false);
  const [aiKey, setAiKey] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSaved, setAiSaved] = useState(false);
  const autoSetupStarted = useRef(false);

  const vaultOpen = Boolean(stats?.vault_open);
  const defaultPreset =
    vaultPresets.find((preset) => preset.id === 'documents') ?? vaultPresets[0] ?? null;
  const defaultVaultDir = defaultPreset
    ? joinPath(defaultPreset.path, slugFolderName(vaultName || 'Studio Vault'))
    : '';

  useEffect(() => {
    if (!open) return;
    setRecord(loadOnboarding());
    setAiSaved(false);
    void refreshKnownVaults();
  }, [open, refreshKnownVaults]);

  useEffect(() => {
    if (!open || vaultDir.trim() || !defaultPreset) return;
    setVaultDir(joinPath(defaultPreset.path, slugFolderName(vaultName || 'Studio Vault')));
  }, [open, vaultDir, defaultPreset, vaultName]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setGalleryLoading(true);
    void vaultTransport
      .query<VaultDiscoverDto>('vault.discover')
      .then((discovered) => {
        if (!alive) return;
        const info = discovered.gallery_vault ?? null;
        setGallery(info);
        const selected: Record<string, boolean> = {};
        for (const root of info?.roots ?? []) selected[root.path] = true;
        setGallerySelected(selected);
      })
      .catch(() => {
        if (alive) setGallery(null);
      })
      .finally(() => {
        if (alive) setGalleryLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !vaultOpen) {
      setModelStatus(null);
      return;
    }
    let alive = true;
    void vaultTransport
      .query<SemanticModelStatus>('semantic.model_status')
      .then((status) => {
        if (alive) setModelStatus(status);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, vaultOpen]);

  useEffect(() => {
    if (!open || !vaultOpen || !record.vaultComplete || record.indexChoice !== 'pending') return;
    setCountdown(8);
    autoSetupStarted.current = false;
    setSetupGuard(false);
  }, [open, vaultOpen, record.vaultComplete, record.indexChoice, vaultInfo?.vault_dir]);

  const runModelSetup = async () => {
    if (setupBusy) return;
    setSetupBusy(true);
    setSetupStatus('Checking local vision and OCR models...');
    try {
      let status = await vaultTransport.query<SemanticModelStatus>('semantic.model_status');
      setModelStatus(status);
      for (const pack of status.packs.filter((candidate) => !candidate.installed)) {
        setSetupStatus(`Downloading ${pack.label ?? pack.id}...`);
        const poll = window.setInterval(() => {
          void vaultTransport
            .query<DownloadProgress>('semantic.download_progress')
            .then((progress) => {
              if (progress.active) {
                setSetupStatus(
                  `Downloading ${progress.pack_id} · ${formatBytes(progress.bytes_done)} / ${formatBytes(progress.bytes_total)} · ${progress.current_file}`,
                );
              }
            })
            .catch(() => {});
        }, 900);
        try {
          await vaultTransport.dispatch('semantic.download_model', { pack_id: pack.id });
        } finally {
          window.clearInterval(poll);
        }
      }
      const store = useVaultStore.getState();
      if (store.stats?.vault_open && store.roots.length > 0 && store.totalCount === 0) {
        setSetupStatus('Scanning monitored folders...');
        await store.scanRoots();
      }
      try {
        await vaultTransport.dispatch('settings.set', { key: 'ocr_auto_index', value: true });
      } catch {
        // OCR fallback remains at its existing setting if this vault can't write settings.
      }
      setSetupStatus('Starting local semantic indexing...');
      await vaultTransport.dispatch('semantic.index_start', { batch_size: 32 });
      status = await vaultTransport.query<SemanticModelStatus>('semantic.model_status');
      setModelStatus(status);
      const next = saveOnboarding({ indexChoice: 'accepted' });
      setRecord(next);
      setSetupStatus(
        'Local indexing started. Images and PDFs without indexed text are picked up by OCR while the app is idle.',
      );
      addToast('Local vision models ready; indexing queued', 'success');
    } catch (err) {
      setSetupStatus(
        `Local model setup stopped: ${err instanceof Error ? err.message : String(err)}. You can retry; OCR fallback remains available while idle.`,
      );
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSetupBusy(false);
    }
  };

  useEffect(() => {
    if (
      !open ||
      !vaultOpen ||
      !record.vaultComplete ||
      record.indexChoice !== 'pending' ||
      setupBusy ||
      setupGuard
    ) {
      return;
    }
    if (countdown <= 0) {
      if (autoSetupStarted.current) return;
      autoSetupStarted.current = true;
      setSetupGuard(true);
      void runModelSetup();
      return;
    }
    const timer = window.setTimeout(() => setCountdown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [
    open,
    vaultOpen,
    record.vaultComplete,
    record.indexChoice,
    countdown,
    setupBusy,
    setupGuard,
  ]);

  const finish = () => {
    setOpen(false);
    if (!useVaultStore.getState().stats?.vault_open) setVaultModalOpen(true);
  };

  const markVaultComplete = (dir: string) => {
    const next = saveOnboarding({ vaultComplete: true, vaultSkipped: false, vaultDir: dir });
    setRecord(next);
    if (!next.galleryComplete) setTab('gallery');
  };

  const createDefaultVault = async (): Promise<boolean> => {
    if (!defaultPreset) {
      addToast('Could not determine a default vault folder. Choose a vault path instead.', 'error');
      return false;
    }
    const name = vaultName.trim() || 'Studio Vault';
    const path = defaultVaultDir || joinPath(defaultPreset.path, slugFolderName(name));
    await createVault(path, name);
    return Boolean(useVaultStore.getState().stats?.vault_open);
  };

  const handleCreateVault = async () => {
    const name = vaultName.trim();
    const path = vaultDir.trim();
    if (!name || !path) {
      addToast('Enter a vault name and folder', 'info');
      return;
    }
    setBusy(true);
    try {
      await createVault(path, name);
      if (useVaultStore.getState().stats?.vault_open) {
        markVaultComplete(path);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOpenVault = async () => {
    const dir = openDir.trim();
    if (!dir) return;
    setBusy(true);
    try {
      const checked = await vaultTransport.query<VaultCheckPathResultDto[]>('vault.check_paths', {
        paths: [dir],
      });
      if (!checked[0]?.exists) {
        addToast('No vault.sqlite found at that folder', 'error');
        return;
      }
      await openVault(dir);
      if (useVaultStore.getState().stats?.vault_open) markVaultComplete(dir);
    } finally {
      setBusy(false);
    }
  };

  const handleMonitorFolder = async () => {
    const dir = monitorDir.trim();
    if (!dir) return;
    setBusy(true);
    try {
      if (!useVaultStore.getState().stats?.vault_open) {
        const ready = await createDefaultVault();
        if (!ready) return;
      }
      const added = await vaultTransport.dispatch<{ root_id?: number }>('root.add', {
        label: baseName(dir),
        abs_path: dir,
        watch_enabled: true,
        shadow_enabled: false,
        mirror_folders: true,
      });
      await useVaultStore.getState().refreshSidebarData();
      const rootId = added.payload.root_id;
      if (rootId) await useVaultStore.getState().scanRoots(rootId);
      const store = useVaultStore.getState();
      if (store.stats?.vault_open && store.vaultInfo?.vault_dir) {
        markVaultComplete(store.vaultInfo.vault_dir);
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleGalleryRoot = (path: string) => {
    setGallerySelected((previous) => ({ ...previous, [path]: !previous[path] }));
  };

  const pickGalleryFolder = async () => {
    if (!gallery) return;
    const picked = await vaultTransport.pickDirectory('Add a Gallery folder');
    if (!picked) return;
    setGallery((previous) =>
      previous
        ? { ...previous, roots: [...previous.roots, { label: baseName(picked), path: picked }] }
        : previous,
    );
    setGallerySelected((previous) => ({ ...previous, [picked]: true }));
  };

  const handleGallerySetup = async () => {
    if (!gallery) return;
    const chosen = gallery.roots.filter((root) => gallerySelected[root.path]);
    if (chosen.length === 0) {
      addToast('Select at least one Gallery folder, or skip Gallery for now', 'info');
      return;
    }
    setBusy(true);
    try {
      await vaultTransport.dispatch('vault.provision_gallery', {
        vault_dir: gallery.vault_dir,
        name: gallery.label,
        roots: chosen,
      });
      markGallerySeeded();
      const next = saveOnboarding({ galleryComplete: true, gallerySkipped: false });
      setRecord(next);
      await refreshKnownVaults();
      if (!useVaultStore.getState().stats?.vault_open) {
        await openVault(gallery.vault_dir);
      }
      addToast('Gallery Vault ready', 'success');
      if (next.vaultComplete) finish();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const skipGallery = () => {
    const next = saveOnboarding({ galleryComplete: true, gallerySkipped: true });
    setRecord(next);
    addToast('Gallery setup skipped. You can create a Gallery Vault any time from Vault & Monitored Folders.', 'info');
    if (next.vaultComplete) finish();
  };

  const saveGoogleKey = async () => {
    const secret = aiKey.trim();
    if (!secret) {
      addToast('Paste a Google AI Studio API key first', 'info');
      return;
    }
    if (vaultTransport.runtimeKind !== 'tauri') {
      addToast('OS keyring storage is available in the desktop app', 'info');
      return;
    }
    setAiBusy(true);
    try {
      const settings = await vaultTransport.query<Record<string, unknown>>('vault.settings');
      const raw = settings['ai.config'];
      const current: AiConfig =
        raw && typeof raw === 'object' && Array.isArray((raw as AiConfig).providers)
          ? (JSON.parse(JSON.stringify(raw)) as AiConfig)
          : { providers: [], routing: {}, personalization: true };
      const preset = getProviderPreset('gemini');
      let providerId = 'gemini';
      let suffix = 2;
      while (current.providers.some((provider) => provider.id === providerId)) {
        providerId = `gemini-${suffix}`;
        suffix += 1;
      }
      await invoke('vvault_ai_secret_set', { providerId, secret });
      const model = preset.defaultModel;
      current.providers.push({
        id: providerId,
        label: 'Google Gemini',
        protocol: 'openai_compatible',
        base_url: preset.baseUrl,
        api_key_ref: `keyring:${providerId}`,
        headers: {},
        models: [{ id: model, label: model, capabilities: ['chat', 'vision'] }],
        enabled: true,
        chat_path: 'chat/completions',
        models_path: 'models',
        timeout_secs: 120,
      });
      current.routing.chat = current.routing.chat ?? { provider_id: providerId, model };
      current.routing.vision = current.routing.vision ?? { provider_id: providerId, model };
      await vaultTransport.dispatch('settings.set', { key: 'ai.config', value: current });
      setAiKey('');
      setAiSaved(true);
      addToast('Google AI Studio key stored in the OS keyring and connected to Google Gemini', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const skipVault = () => {
    const next = saveOnboarding({ vaultComplete: true, vaultSkipped: true, vaultDir: null });
    setRecord(next);
    if (!next.galleryComplete) setTab('gallery');
    else finish();
  };

  const skipIndex = () => {
    const next = saveOnboarding({ indexChoice: 'skipped' });
    setRecord(next);
    setCountdown(0);
    setSetupGuard(true);
    addToast('Local model setup skipped. You can start it later in Settings → Local Brain.', 'info');
  };

  const resetIndexCountdown = () => {
    const next = saveOnboarding({ indexChoice: 'pending' });
    setRecord(next);
    setCountdown(8);
    setSetupGuard(false);
    setSetupStatus('');
    autoSetupStarted.current = false;
  };

  if (!open) return null;
  const missingModels = (modelStatus?.packs ?? []).filter((pack) => !pack.installed);
  const chosenGalleryCount = (gallery?.roots ?? []).filter(
    (root) => gallerySelected[root.path],
  ).length;
  const indexPending = record.indexChoice === 'pending';
  const modelsReady = Boolean(modelStatus?.installed);

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) finish();
      }}
      title={t('onboarding.title')}
      subtitle={t('onboarding.subtitle')}
      width="min(900px, 94vw)"
      maxHeight="90dvh"
      footer={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <PraxisText size="xs" color="secondary">
            {t('onboarding.footerNote')}
          </PraxisText>
          <PraxisButton
            label={
              record.vaultComplete && record.galleryComplete
                ? t('common.finish')
                : t('common.close')
            }
            variant="secondary"
            onClick={finish}
          />
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div {...stylex.props(sharedStyles.rowWrap)}>
          <PraxisSegmented<'vault' | 'gallery'>
            ariaLabel={t('onboarding.track')}
            value={tab}
            onChange={setTab}
            options={[
              {
                value: 'vault',
                label:
                  record.vaultComplete && !record.vaultSkipped
                    ? t('onboarding.tab.vaultReady')
                    : t('onboarding.tab.vaultSetup'),
              },
              {
                value: 'gallery',
                label:
                  record.galleryComplete && !record.gallerySkipped
                    ? t('onboarding.tab.galleryReady')
                    : t('onboarding.tab.gallerySetup'),
              },
            ]}
          />
          <PraxisBadge
            label={
              vaultInfo?.vault_name
                ? t('onboarding.activeVault', { name: vaultInfo.vault_name })
                : t('onboarding.noVault')
            }
            variant={vaultOpen ? 'success' : 'warning'}
          />
        </div>

        {tab === 'vault' && (
          <>
            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div>
                    <PraxisText size="sm" weight="semibold">
                      {t('onboarding.workingVault')}
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Pick how files enter your library. Nothing is copied unless you choose that path.
                    </PraxisText>
                  </div>
                  {record.vaultComplete && (
                    <PraxisBadge
                      label={record.vaultSkipped ? t('onboarding.deferred') : t('onboarding.ready')}
                      variant="success"
                    />
                  )}
                </div>
                <PraxisSegmented<'create' | 'open' | 'monitor'>
                  ariaLabel={t('onboarding.vaultPath')}
                  value={vaultPath}
                  onChange={setVaultPath}
                  options={[
                    { value: 'create', label: t('onboarding.path.create') },
                    { value: 'open', label: t('onboarding.path.open') },
                    { value: 'monitor', label: t('onboarding.path.monitor') },
                  ]}
                />

                {vaultPath === 'create' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <PraxisTextInput
                      value={vaultName}
                      onChange={(value) => {
                        setVaultName(value);
                        if (defaultPreset && (!vaultDir.trim() || vaultDir === defaultVaultDir)) {
                          setVaultDir(joinPath(defaultPreset.path, slugFolderName(value)));
                        }
                      }}
                      placeholder="Vault name"
                      ariaLabel="New vault name"
                    />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div style={{ flex: 1 }}>
                        <PraxisTextInput
                          value={vaultDir}
                          onChange={setVaultDir}
                          placeholder="Vault folder"
                          ariaLabel="New vault folder"
                        />
                      </div>
                      {vaultTransport.runtimeKind === 'tauri' && (
                        <PraxisIconButton
                          size="sm"
                          icon={<FolderOpen size={14} />}
                          ariaLabel="Browse for new vault folder"
                          onClick={() => {
                            void vaultTransport.pickDirectory('Choose a folder for the new vault').then((picked) => {
                              if (picked) setVaultDir(picked);
                            });
                          }}
                        />
                      )}
                      <PraxisButton
                        label={busy ? t('onboarding.creating') : t('onboarding.createVault')}
                        variant="primary"
                        icon={<HardDrive size={13} />}
                        isDisabled={busy || !vaultName.trim() || !vaultDir.trim()}
                        onClick={() => void handleCreateVault()}
                      />
                    </div>
                    <PraxisText size="xs" color="secondary">
                      A vault stores metadata, thumbnails, and managed copies. Your original folders stay where they are.
                    </PraxisText>
                  </div>
                )}

                {vaultPath === 'open' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div style={{ flex: 1 }}>
                        <PraxisTextInput
                          value={openDir}
                          onChange={setOpenDir}
                          placeholder="Path to an existing vault folder..."
                          ariaLabel="Existing vault folder"
                        />
                      </div>
                      {vaultTransport.runtimeKind === 'tauri' && (
                        <PraxisIconButton
                          size="sm"
                          icon={<FolderOpen size={14} />}
                          ariaLabel="Browse for existing vault folder"
                          onClick={() => {
                            void vaultTransport.pickDirectory('Choose an existing vault folder').then((picked) => {
                              if (picked) setOpenDir(picked);
                            });
                          }}
                        />
                      )}
                      <PraxisButton
                        label={busy ? t('onboarding.opening') : t('onboarding.openVault')}
                        variant="primary"
                        icon={<FolderOpen size={13} />}
                        isDisabled={busy || !openDir.trim()}
                        onClick={() => void handleOpenVault()}
                      />
                    </div>
                    <PraxisText size="xs" color="secondary">
                      Reopen a vault you already created. Its tags, notes, folders, and snapshot settings come with it.
                    </PraxisText>
                  </div>
                )}

                {vaultPath === 'monitor' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div style={{ flex: 1 }}>
                        <PraxisTextInput
                          value={monitorDir}
                          onChange={setMonitorDir}
                          placeholder="Folder to monitor in place..."
                          ariaLabel="Folder to monitor"
                        />
                      </div>
                      {vaultTransport.runtimeKind === 'tauri' && (
                        <PraxisIconButton
                          size="sm"
                          icon={<FolderOpen size={14} />}
                          ariaLabel="Browse for folder to monitor"
                          onClick={() => {
                            void vaultTransport.pickDirectory('Choose a folder to monitor').then((picked) => {
                              if (picked) setMonitorDir(picked);
                            });
                          }}
                        />
                      )}
                      <PraxisButton
                        label={
                          busy
                            ? t('onboarding.attaching')
                            : vaultOpen
                              ? t('onboarding.monitorFolder')
                              : t('onboarding.createAndMonitor')
                        }
                        variant="primary"
                        icon={<Images size={13} />}
                        isDisabled={busy || !monitorDir.trim()}
                        onClick={() => void handleMonitorFolder()}
                      />
                    </div>
                    <PraxisText size="xs" color="secondary">
                      Attaches the folder as a root, scans it, and indexes files in place. {roots.length > 0 ? `${roots.length} folder(s) are already monitored in this vault.` : 'No folders are monitored yet.'}
                    </PraxisText>
                  </div>
                )}
              </div>
            </PraxisSurface>

            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div>
                    <PraxisText size="sm" weight="semibold">
                      {t('onboarding.dropPolicy')}
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Persisted for every future drop into this app.
                    </PraxisText>
                  </div>
                  <PraxisBadge label={t('onboarding.savedPreference')} variant="neutral" />
                </div>
                <PraxisSegmented<DropPolicy>
                  ariaLabel={t('onboarding.dropPolicy')}
                  value={preferences.dropPolicy}
                  onChange={(value) => updatePreferences({ dropPolicy: value })}
                  options={[
                    { value: 'smart', label: t('onboarding.dropPolicy.smart') },
                    { value: 'copy', label: t('onboarding.dropPolicy.copy') },
                    { value: 'track', label: t('onboarding.dropPolicy.track') },
                  ]}
                />
                <PraxisText size="xs" color="secondary">
                  Smart tracks dropped folders and copies loose files. Copy stages everything in the managed library. Track attaches the containing folder without copying.
                </PraxisText>
              </div>
            </PraxisSurface>

            {vaultOpen && record.vaultComplete && (
              <PraxisSurface variant="inset" padding="sm" noise={false}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div {...stylex.props(sharedStyles.rowBetween)}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Cpu size={16} />
                      <div>
                        <PraxisText size="sm" weight="semibold">
                          {t('onboarding.modelsTitle')}
                        </PraxisText>
                        <PraxisText size="xs" color="secondary">
                          {t('onboarding.modelsHint')}
                        </PraxisText>
                      </div>
                    </div>
                    <PraxisBadge
                      label={
                        modelsReady
                          ? t('onboarding.modelsReady')
                          : missingModels.length > 0
                            ? t('onboarding.modelsMissing', { count: missingModels.length })
                            : t('onboarding.modelsChecking')
                      }
                      variant={modelsReady ? 'success' : 'warning'}
                    />
                  </div>
                  {indexPending && !record.vaultSkipped && (
                    <div {...stylex.props(sharedStyles.rowWrap)}>
                      <PraxisBadge
                        label={
                          setupBusy
                            ? t('onboarding.starting')
                            : countdown > 0
                              ? t('onboarding.autoStarting', { seconds: countdown })
                              : t('onboarding.startingAutomatically')
                        }
                        variant="info"
                      />
                      {modelStatus && (
                        <PraxisBadge
                          label={`${modelStatus.index_state.pending} pending · ${modelStatus.index_state.done} indexed`}
                          variant="neutral"
                        />
                      )}
                    </div>
                  )}
                  {setupStatus && (
                    <PraxisText size="xs" color="secondary">
                      {setupStatus}
                    </PraxisText>
                  )}
                  <div {...stylex.props(sharedStyles.rowWrap)}>
                    <PraxisButton
                      label={
                        setupBusy
                          ? t('onboarding.starting')
                          : record.indexChoice === 'accepted'
                            ? 'Index again'
                            : t('onboarding.startNow')
                      }
                      variant="primary"
                      icon={setupBusy ? <RefreshCw size={13} /> : <CloudDownload size={13} />}
                      isDisabled={setupBusy}
                      onClick={() => {
                        setSetupGuard(true);
                        autoSetupStarted.current = true;
                        void runModelSetup();
                      }}
                    />
                    {indexPending && (
                      <PraxisButton
                        label={t('onboarding.notNow')}
                        variant="ghost"
                        isDisabled={setupBusy}
                        onClick={skipIndex}
                      />
                    )}
                    {record.indexChoice === 'skipped' && (
                      <PraxisButton
                        label="Ask me again with countdown"
                        variant="ghost"
                        isDisabled={setupBusy}
                        onClick={resetIndexCountdown}
                      />
                    )}
                  </div>
                  <PraxisText size="xs" color="secondary">
                    Downloads SigLIP 2 INT8 (~405 MB) and PaddleOCR (~15 MB) into channel AppData after SHA-256 verification, then starts the persistent incremental queue. If a vision model is unavailable, OCR text from images and PDFs is indexed while the app is idle. Cloud-only placeholders are not downloaded by scanning.
                  </PraxisText>
                </div>
              </PraxisSurface>
            )}

            {!record.vaultComplete && (
              <PraxisButton
                label={t('onboarding.skipVault')}
                variant="ghost"
                onClick={skipVault}
              />
            )}

            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <KeyRound size={15} />
                  <PraxisText size="sm" weight="semibold">
                    {t('onboarding.aiTitle')}
                  </PraxisText>
                  {aiSaved && <PraxisBadge label={t('onboarding.aiConnected')} variant="success" />}
                </div>
                <PraxisText size="xs" color="secondary">
                  1. Open Google AI Studio and sign in. 2. Create an API key. 3. Paste it below. AI requests send selected content to Google through your key.
                </PraxisText>
                <div {...stylex.props(sharedStyles.rowWrap)}>
                  <PraxisButton
                    label={t('onboarding.openAIStudio')}
                    variant="secondary"
                    icon={<ExternalLink size={13} />}
                    onClick={() => window.open('https://aistudio.google.com/apikey', '_blank', 'noopener,noreferrer')}
                  />
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <PraxisTextInput
                      value={aiKey}
                      onChange={setAiKey}
                      placeholder="Paste your Google AI Studio API key"
                      ariaLabel="Google AI Studio API key"
                      type="password"
                    />
                  </div>
                  <PraxisButton
                    label={aiBusy ? t('onboarding.saving') : t('onboarding.saveKey')}
                    variant="primary"
                    icon={<KeyRound size={13} />}
                    isDisabled={aiBusy || !aiKey.trim()}
                    onClick={() => void saveGoogleKey()}
                  />
                </div>
                <PraxisText size="xs" color="secondary">
                  Stored in the OS keyring, never in vault settings or snapshots. You can change models or remove the key in AI settings.
                </PraxisText>
              </div>
            </PraxisSurface>
          </>
        )}

        {tab === 'gallery' && (
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div {...stylex.props(sharedStyles.rowBetween)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Images size={16} />
                  <div>
                    <PraxisText size="sm" weight="semibold">
                      {t('onboarding.galleryTitle')}
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Gallery Vault is separate from your working vault. Opt in to detected photo folders, or skip it.
                    </PraxisText>
                  </div>
                </div>
                {record.galleryComplete && (
                  <PraxisBadge
                    label={record.gallerySkipped ? t('onboarding.gallerySkipped') : t('onboarding.ready')}
                    variant={record.gallerySkipped ? 'neutral' : 'success'}
                  />
                )}
              </div>

              {gallery ? (
                <>
                  <PraxisText size="xs" color="secondary">
                    Vault: {gallery.label} · {gallery.vault_dir}
                  </PraxisText>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {gallery.roots.length === 0 && (
                      <PraxisText size="xs" color="secondary">
                        No common photo folders were detected. Add one below or skip Gallery.
                      </PraxisText>
                    )}
                    {gallery.roots.map((root) => (
                      <label
                        key={root.path}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 8px',
                          borderRadius: 8,
                          border: `1px solid ${praxisVars.borderSubtle}`,
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(gallerySelected[root.path])}
                          onChange={() => toggleGalleryRoot(root.path)}
                        />
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                          <PraxisText size="xs" weight="semibold">
                            {root.label}
                          </PraxisText>
                          <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                            {root.path}
                          </PraxisText>
                        </span>
                      </label>
                    ))}
                  </div>
                  <div {...stylex.props(sharedStyles.rowWrap)}>
                    <PraxisButton
                      label={galleryLoading ? t('common.refresh') : t('onboarding.addFolder')}
                      variant="secondary"
                      icon={<FolderOpen size={13} />}
                      isDisabled={busy || galleryLoading}
                      onClick={() => void pickGalleryFolder()}
                    />
                    <PraxisButton
                      label={
                        busy
                          ? t('onboarding.preparingGallery')
                          : gallery.exists
                            ? t('onboarding.updateGalleryVault')
                            : t('onboarding.createGalleryVault')
                      }
                      variant="primary"
                      icon={<CheckCircle2 size={13} />}
                      isDisabled={busy || chosenGalleryCount === 0}
                      onClick={() => void handleGallerySetup()}
                    />
                    <PraxisButton
                      label={t('onboarding.skipGallery')}
                      variant="ghost"
                      isDisabled={busy}
                      onClick={skipGallery}
                    />
                    {gallery.exists && (
                      <PraxisButton
                        label={t('onboarding.openGalleryVault')}
                        variant="secondary"
                        icon={<Images size={13} />}
                        isDisabled={busy}
                        onClick={() => {
                          void openVault(gallery.vault_dir).then(() => {
                            if (useVaultStore.getState().stats?.vault_open) {
                              const next = saveOnboarding({
                                galleryComplete: true,
                                gallerySkipped: false,
                              });
                              setRecord(next);
                              if (next.vaultComplete) finish();
                            }
                          });
                        }}
                      />
                    )}
                  </div>
                  <PraxisText size="xs" color="secondary">
                    Gallery Vault keeps its own notes, tags, and trash. Detected cloud folders stay cloud-aware and are never hydrated by scanning.
                  </PraxisText>
                </>
              ) : (
                <PraxisText size="xs" color="secondary">
                  {galleryLoading ? 'Looking for familiar photo folders...' : 'Gallery discovery is unavailable right now. You can create a Gallery Vault later from Vault & Monitored Folders.'}
                </PraxisText>
              )}
            </div>
          </PraxisSurface>
        )}

        <div {...stylex.props(sharedStyles.rowWrap)}>
          <PraxisBadge
            label={
              record.vaultComplete
                ? record.vaultSkipped
                  ? t('onboarding.vaultDeferred')
                  : t('onboarding.vaultResolved')
                : t('onboarding.vaultTodo')
            }
            variant={record.vaultComplete ? 'success' : 'neutral'}
          />
          <PraxisBadge
            label={
              record.galleryComplete
                ? record.gallerySkipped
                  ? t('onboarding.galleryDeferred')
                  : t('onboarding.galleryResolved')
                : t('onboarding.galleryTodo')
            }
            variant={record.galleryComplete ? 'success' : 'neutral'}
          />
          {record.vaultComplete && record.galleryComplete && (
            <PraxisButton label={t('onboarding.finishSetup')} variant="primary" onClick={finish} />
          )}
        </div>
      </div>
    </StudioDialog>
  );
};
