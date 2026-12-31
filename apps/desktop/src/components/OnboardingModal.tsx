import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { invoke } from '@tauri-apps/api/core';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Images,
  Info,
  KeyRound,
  Layers,
  Link2,
  Moon,
  Plus,
  Sun,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  PROVIDER_PRESETS,
  getProviderPreset,
  uniqueProviderId,
  type ProviderPresetId,
} from '../ai/providerPresets';
import { useI18n } from '../i18n/i18nStore';
import { loadOnboarding, markGallerySeeded, saveOnboarding } from '../onboarding/onboardingState';
import { useAppPreferences, type DropPolicy } from '../store/preferencesStore';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';
import {
  vaultTransport,
  type GalleryVaultInfoDto,
  type VaultCheckPathResultDto,
  type VaultDiscoverDto,
} from '../transport';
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

const TOTAL_STEPS = 5;
const STEP_LABELS = ['Welcome', 'Folder-First', 'Your Vault', 'Gallery', 'Search & AI'] as const;
const STEP2_READ_SECONDS = 5;
const STEP5_SKIP_WARN_SECONDS = 3;

const INDEXING_STAGE_PILLS = [
  'Thumbnails',
  'Color',
  'OCR Text',
  'Visual Similarity',
  'Semantic Vectors',
  'Vision Handoff',
] as const;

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

function normPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function compactPath(path: string): string {
  const clean = path.replace(/\//g, '\\');
  const parts = clean.split('\\').filter(Boolean);
  if (parts.length <= 3) return clean;
  return `${parts[0]}\\...\\${parts[parts.length - 1]}`;
}

const styles = stylex.create({
  cardGlass: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '14px',
    backgroundColor: praxisVars.surfaceInset,
    backgroundImage: 'linear-gradient(160deg, rgba(255,255,255,0.04) 0%, rgba(255,255,255,0) 65%)',
    padding: '18px',
  },
  cardGlassLight: {
    backgroundImage: 'linear-gradient(160deg, rgba(0,0,0,0.015) 0%, rgba(0,0,0,0.03) 100%)',
  },
  diagramStage: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '11px',
    backgroundColor: praxisVars.surfacePanel,
    backgroundImage: 'radial-gradient(circle at 50% 0%, rgba(59,130,246,0.12) 0%, transparent 72%)',
    height: '176px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
  },
  stepperWrap: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    maxWidth: '760px',
    margin: '0 auto 6px',
    padding: '2px 0 8px',
  },
  vaultCard: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '11px',
    backgroundColor: praxisVars.surfacePanel,
    padding: '12px 14px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    minWidth: 0,
  },
  vaultCardActive: {
    borderColor: 'rgba(34, 197, 94, 0.55)',
    backgroundImage: 'linear-gradient(145deg, rgba(34,197,94,0.09) 0%, transparent 70%)',
  },
  folderTile: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    padding: '12px 14px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    cursor: 'pointer',
    transition: 'border-color 140ms ease, background-color 140ms ease',
  },
  folderTileChecked: {
    borderColor: 'rgba(59, 130, 246, 0.5)',
    backgroundImage: 'linear-gradient(145deg, rgba(59,130,246,0.08) 0%, transparent 75%)',
  },
});

const FolderInPlaceDiagram: React.FC = () => (
  <svg viewBox="0 0 360 112" width="100%" height="136" role="img" aria-label="Local folder synced to vVault index">
    <defs>
      <linearGradient id="vvFolderGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.65" />
        <stop offset="100%" stopColor="#334155" stopOpacity="0.9" />
      </linearGradient>
      <linearGradient id="vvCubeGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#93c5fd" stopOpacity="0.85" />
        <stop offset="100%" stopColor="#1e3a8a" stopOpacity="0.85" />
      </linearGradient>
    </defs>
    {/* Folder */}
    <g transform="translate(48, 18)">
      <path d="M0 10 C0 5 4 2 9 2 H28 L35 10 H62 C67 10 70 14 70 19 V50 C70 55 67 58 62 58 H8 C4 58 0 55 0 50 Z" fill="url(#vvFolderGrad)" stroke="#93c5fd" strokeOpacity="0.45" strokeWidth="1.2" />
      <circle cx="58" cy="48" r="13" fill="#0f172a" stroke="#60a5fa" strokeWidth="1.6" />
      <path d="M52 46 A6 6 0 0 1 63 44 M64 50 A6 6 0 0 1 53 52" fill="none" stroke="#e2e8f0" strokeWidth="1.7" strokeLinecap="round" />
      <text x="35" y="79" textAnchor="middle" fill="currentColor" fillOpacity="0.72" fontSize="11" fontFamily="system-ui, sans-serif">Local drive (your folder)</text>
    </g>
    {/* Connector */}
    <path d="M132 50 H170 L184 40 H226" fill="none" stroke="#3b82f6" strokeWidth="2.2" strokeLinecap="round" />
    <circle cx="226" cy="40" r="4" fill="#60a5fa" />
    {/* Vault cube */}
    <g transform="translate(242, 16)">
      <polygon points="32,4 58,18 58,46 32,60 6,46 6,18" fill="url(#vvCubeGrad)" stroke="#bfdbfe" strokeOpacity="0.45" strokeWidth="1.2" />
      <polyline points="6,18 32,32 58,18" fill="none" stroke="#e0f2fe" strokeOpacity="0.65" strokeWidth="1.2" />
      <line x1="32" y1="32" x2="32" y2="60" stroke="#e0f2fe" strokeOpacity="0.5" strokeWidth="1.2" />
      <text x="32" y="81" textAnchor="middle" fill="currentColor" fillOpacity="0.72" fontSize="11" fontFamily="system-ui, sans-serif">vVault (indexed)</text>
    </g>
  </svg>
);

const LooseFilesCopyDiagram: React.FC = () => (
  <svg viewBox="0 0 360 112" width="100%" height="136" role="img" aria-label="Loose media files copied into vault box">
    <defs>
      <linearGradient id="vvBoxGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.55" />
        <stop offset="100%" stopColor="#1e293b" stopOpacity="0.95" />
      </linearGradient>
    </defs>
    {/* Floating media tiles */}
    <g transform="translate(128, 12) rotate(-14)">
      <rect width="30" height="24" rx="5" fill="#334155" stroke="#93c5fd" strokeOpacity="0.5" />
      <circle cx="9" cy="8" r="2.5" fill="#93c5fd" />
      <path d="M4 19 L12 12 L18 17 L22 14 L26 19 Z" fill="#60a5fa" fillOpacity="0.7" />
    </g>
    <g transform="translate(166, 6)">
      <rect width="28" height="24" rx="5" fill="#334155" stroke="#93c5fd" strokeOpacity="0.5" />
      <polygon points="11,7 20,12 11,17" fill="#bfdbfe" />
    </g>
    <g transform="translate(202, 12) rotate(14)">
      <rect width="26" height="28" rx="5" fill="#334155" stroke="#93c5fd" strokeOpacity="0.5" />
      <line x1="6" y1="9" x2="20" y2="9" stroke="#cbd5e1" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="6" y1="15" x2="18" y2="15" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="6" y1="21" x2="14" y2="21" stroke="#64748b" strokeWidth="1.8" strokeLinecap="round" />
    </g>
    {/* Down arrow */}
    <line x1="180" y1="36" x2="180" y2="57" stroke="#60a5fa" strokeWidth="2.2" strokeLinecap="round" />
    <polyline points="174,52 180,58 186,52" fill="none" stroke="#60a5fa" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    {/* Open Vault Box */}
    <g transform="translate(132, 56)">
      <polygon points="14,10 82,10 96,20 0,20" fill="#0f172a" stroke="#60a5fa" strokeOpacity="0.55" strokeWidth="1.2" />
      <polygon points="14,18 82,18 82,46 14,46" fill="url(#vvBoxGrad)" stroke="#93c5fd" strokeOpacity="0.45" strokeWidth="1.2" />
      <polygon points="14,18 0,28 0,44 14,46" fill="#1e293b" stroke="#93c5fd" strokeOpacity="0.3" strokeWidth="1" />
      <polygon points="82,18 96,28 96,44 82,46" fill="#1e293b" stroke="#93c5fd" strokeOpacity="0.3" strokeWidth="1" />
    </g>
  </svg>
);

const StepProgressBar: React.FC<{ step: number; onJump: (idx: number) => void; blockAfterStep2: boolean }> = ({
  step,
  onJump,
  blockAfterStep2,
}) => (
  <div {...stylex.props(styles.stepperWrap)} role="tablist" aria-label="Onboarding steps">
    {Array.from({ length: TOTAL_STEPS }).map((_, idx) => {
      const done = idx < step;
      const active = idx === step;
      const disabled = idx > 1 && blockAfterStep2;
      return (
        <React.Fragment key={idx}>
          {idx > 0 && (
            <div
              style={{
                flex: 1,
                height: 2,
                backgroundColor: idx <= step ? praxisVars.accentPrimary : praxisVars.borderSubtle,
                transition: 'background-color 220ms ease',
              }}
            />
          )}
          <button
            type="button"
            role="tab"
            disabled={disabled}
            aria-selected={active}
            aria-label={`Step ${idx + 1}: ${STEP_LABELS[idx]}`}
            onClick={() => onJump(idx)}
            style={{
              width: 26,
              height: 26,
              borderRadius: 999,
              border: `1.5px solid ${done || active ? praxisVars.accentPrimary : praxisVars.borderStrong}`,
              backgroundColor: active
                ? praxisVars.accentPrimary
                : done
                  ? 'rgba(59,130,246,0.16)'
                  : praxisVars.surfacePanel,
              color: active ? '#ffffff' : done ? praxisVars.accentPrimary : praxisVars.textSecondary,
              boxShadow: active ? '0 0 0 4px rgba(59,130,246,0.18)' : 'none',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 11,
              fontWeight: 600,
              cursor: disabled ? 'not-allowed' : 'pointer',
              padding: 0,
              flexShrink: 0,
              opacity: disabled ? 0.45 : 1,
              transition: 'all 180ms ease',
            }}
          >
            {done ? <Check size={13} strokeWidth={2.6} /> : idx + 1}
          </button>
        </React.Fragment>
      );
    })}
  </div>
);

/**
 * Fires local model downloads + background global reindex completely in the background
 * with bottom-right progress toasts so the user can enter and use vVault right away.
 */
async function runBackgroundLocalSetup(
  addToast: ReturnType<typeof useVaultStore.getState>['addToast'],
): Promise<void> {
  try {
    const status = await vaultTransport.query<SemanticModelStatus>('semantic.model_status');
    const missing = status.packs.filter((p) => !p.installed);
    if (missing.length > 0) {
      addToast(
        `Downloading ${missing.length} local search/OCR pack(s) in the background...`,
        'info',
        { durationMs: 6000 },
      );
    }
    for (const pack of missing) {
      let lastPct = -1;
      const poll = window.setInterval(() => {
        void vaultTransport
          .query<DownloadProgress>('semantic.download_progress')
          .then((p) => {
            if (!p.active || p.bytes_total <= 0) return;
            const pct = Math.floor((p.bytes_done / p.bytes_total) * 100);
            if (pct >= lastPct + 25) {
              lastPct = pct;
              addToast(
                `Downloading ${pack.label ?? pack.id}: ${pct}% (${formatBytes(p.bytes_done)} / ${formatBytes(p.bytes_total)})`,
                'info',
                { durationMs: 4500 },
              );
            }
          })
          .catch(() => {});
      }, 2500);
      try {
        await vaultTransport.dispatch('semantic.download_model', { pack_id: pack.id });
      } finally {
        window.clearInterval(poll);
      }
    }
    await vaultTransport.dispatch('settings.set', { key: 'ocr_auto_index', value: true }).catch(() => {});
    const ffmpegStatus = await vaultTransport
      .query<{ installed?: boolean }>('semantic.ffmpeg_status')
      .catch(() => ({ installed: true }));
    if (ffmpegStatus && ffmpegStatus.installed === false) {
      addToast('Installing FFmpeg essentials in the background for video indexing...', 'info', {
        durationMs: 6000,
      });
      await vaultTransport.dispatch('semantic.ffmpeg_install', {}).catch(() => {});
    }
    const res = await vaultTransport.dispatch<{ brain_marked_pending?: number; enqueued_count?: number }>(
      'semantic.global_reindex',
      { force: false },
    );
    saveOnboarding({ indexChoice: 'accepted' });
    addToast(
      `Local Search & OCR ready. Indexing ${res.payload.brain_marked_pending ?? res.payload.enqueued_count ?? 0} task(s) in the background.`,
      'success',
      { durationMs: 7000 },
    );
  } catch (err) {
    addToast(
      `Local Search setup paused: ${err instanceof Error ? err.message : String(err)}. Resume anytime in Settings > Search & AI.`,
      'error',
      { durationMs: 12000 },
    );
  }
}

export const OnboardingModal: React.FC = () => {
  const { t } = useI18n();
  const open = useVaultStore((s) => s.onboardingOpen);
  const setOpen = useVaultStore((s) => s.setOnboardingOpen);
  const setVaultModalOpen = useVaultStore((s) => s.setVaultModalOpen);
  const stats = useVaultStore((s) => s.stats);
  const vaultInfo = useVaultStore((s) => s.vaultInfo);
  const vaultPresets = useVaultStore((s) => s.vaultPresets);
  const knownVaults = useVaultStore((s) => s.knownVaults);
  const roots = useVaultStore((s) => s.roots);
  const colorMode = useVaultStore((s) => s.colorMode);
  const setColorMode = useVaultStore((s) => s.setColorMode);
  const refreshKnownVaults = useVaultStore((s) => s.refreshKnownVaults);
  const createVault = useVaultStore((s) => s.createVault);
  const openVault = useVaultStore((s) => s.openVault);
  const addToast = useVaultStore((s) => s.addToast);
  const preferences = useAppPreferences((s) => s.preferences);
  const updatePreferences = useAppPreferences((s) => s.update);

  const [step, setStep] = useState(0);
  const [step2Acked, setStep2Acked] = useState(false);
  const [step2SecsLeft, setStep2SecsLeft] = useState(STEP2_READ_SECONDS);

  const [vaultSubStep, setVaultSubStep] = useState<'choose' | 'folders'>('choose');
  const [showOpenByPath, setShowOpenByPath] = useState(false);
  const [createdVaultLabel, setCreatedVaultLabel] = useState('');
  const [vaultName, setVaultName] = useState('Studio Vault');
  const [vaultDir, setVaultDir] = useState('');
  const [openDir, setOpenDir] = useState('');
  const [busy, setBusy] = useState(false);

  const [gallery, setGallery] = useState<GalleryVaultInfoDto | null>(null);
  const [gallerySelected, setGallerySelected] = useState<Record<string, boolean>>({});
  const [galleryInitialKeys, setGalleryInitialKeys] = useState<string[]>([]);
  const [galleryLoading, setGalleryLoading] = useState(false);

  const [modelStatus, setModelStatus] = useState<SemanticModelStatus | null>(null);
  const [downloadInBg, setDownloadInBg] = useState(true);
  const [skipWarnActive, setSkipWarnActive] = useState(false);
  const [skipWarnSecsLeft, setSkipWarnSecsLeft] = useState(STEP5_SKIP_WARN_SECONDS);

  // Step 5: All supported AI providers + inline Google Free Key walkthrough.
  const [showProviderConfig, setShowProviderConfig] = useState(false);
  const [providerPresetId, setProviderPresetId] = useState<ProviderPresetId>('gemini');
  const [providerModel, setProviderModel] = useState(getProviderPreset('gemini').defaultModel);
  const [providerBaseUrl, setProviderBaseUrl] = useState(getProviderPreset('gemini').baseUrl);
  const [providerLabel, setProviderLabel] = useState(getProviderPreset('gemini').label);
  const [aiKey, setAiKey] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSavedLabel, setAiSavedLabel] = useState<string | null>(null);
  const [showGoogleGuide, setShowGoogleGuide] = useState(false);

  const didInitRef = useRef(false);

  const vaultOpen = Boolean(stats?.vault_open);
  const isLightMode = colorMode === 'light';
  const defaultPreset =
    vaultPresets.find((preset) => preset.id === 'documents') ?? vaultPresets[0] ?? null;
  const defaultVaultDir = defaultPreset
    ? joinPath(defaultPreset.path, slugFolderName(vaultName || 'Studio Vault'))
    : '';

  useEffect(() => {
    if (!open) {
      didInitRef.current = false;
      return;
    }
    if (!didInitRef.current) {
      didInitRef.current = true;
      setStep(0);
      setStep2Acked(false);
      setStep2SecsLeft(STEP2_READ_SECONDS);
      setVaultSubStep('choose');
      setShowOpenByPath(false);
      setShowProviderConfig(false);
      setShowGoogleGuide(false);
      setDownloadInBg(true);
      setSkipWarnActive(false);
      setSkipWarnSecsLeft(STEP5_SKIP_WARN_SECONDS);
    }
    setAiSavedLabel(null);
    void refreshKnownVaults();
    if (vaultTransport.runtimeKind === 'tauri') {
      void vaultTransport
        .query<{
          providers?: Array<{ id: string; label?: string; enabled?: boolean; key_present?: boolean }>;
          configured?: boolean;
        }>('ai.status')
        .then((res) => {
          const connected = (res.providers ?? []).filter((p) => p.enabled !== false && p.key_present);
          if (connected.length > 0) {
            const labels = connected.map((p) => p.label || p.id);
            setAiSavedLabel(labels.join(', '));
          }
        })
        .catch(() => {});
    }
  }, [open, refreshKnownVaults]);

  // Step 2 mandatory 5-second reading timer.
  useEffect(() => {
    if (!open || step !== 1 || step2Acked) return;
    if (step2SecsLeft <= 0) {
      setStep2Acked(true);
      return;
    }
    const timer = window.setTimeout(() => setStep2SecsLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [open, step, step2Acked, step2SecsLeft]);

  // Step 5 3-second opt-out warning countdown.
  useEffect(() => {
    if (!open || step !== 4 || !skipWarnActive || skipWarnSecsLeft <= 0) return;
    const timer = window.setTimeout(() => setSkipWarnSecsLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [open, step, skipWarnActive, skipWarnSecsLeft]);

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
        const initKeys: string[] = [];
        for (const root of info?.roots ?? []) {
          selected[root.path] = true;
          initKeys.push(normPath(root.path));
        }
        setGallerySelected(selected);
        setGalleryInitialKeys(initKeys.sort());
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

  const galleryChanged = useMemo(() => {
    if (!gallery) return false;
    if (!gallery.exists) return true;
    if (gallery.needs_update) return true;
    const currentKeys = gallery.roots
      .filter((r) => gallerySelected[r.path])
      .map((r) => normPath(r.path))
      .sort();
    if (currentKeys.length !== galleryInitialKeys.length) return true;
    return currentKeys.some((k, i) => k !== galleryInitialKeys[i]);
  }, [gallery, gallerySelected, galleryInitialKeys]);

  const modelsReady = Boolean(modelStatus?.installed);
  const missingApproxMb = useMemo(() => {
    const missing = (modelStatus?.packs ?? []).filter((p) => !p.installed);
    if (missing.length === 0) return 420;
    return Math.max(15, missing.reduce((acc, p) => acc + (p.approx_mb ?? 0), 0));
  }, [modelStatus]);

  const finish = (startLocalInBg: boolean) => {
    setOpen(false);
    if (!useVaultStore.getState().stats?.vault_open) {
      setVaultModalOpen(true);
      return;
    }
    if (startLocalInBg) {
      void runBackgroundLocalSetup(addToast);
    }
  };

  const markVaultComplete = (dir: string) => {
    saveOnboarding({ vaultComplete: true, vaultSkipped: false, vaultDir: dir });
  };

  const handleCreateVault = async () => {
    const name = vaultName.trim();
    const path = vaultDir.trim();
    if (!name || !path) {
      addToast('Enter a vault name and database location', 'info');
      return;
    }
    setBusy(true);
    try {
      await createVault(path, name);
      if (useVaultStore.getState().stats?.vault_open) {
        markVaultComplete(path);
        setCreatedVaultLabel(name);
        setVaultSubStep('folders');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAttachFolderToNewVault = async () => {
    const target =
      vaultTransport.runtimeKind === 'tauri'
        ? await vaultTransport.pickDirectory('Choose a folder to track in this vault')
        : null;
    if (!target) return;
    setBusy(true);
    try {
      const added = await vaultTransport.dispatch<{ root_id?: number }>('root.add', {
        label: baseName(target),
        abs_path: target,
        watch_enabled: true,
        shadow_enabled: false,
        mirror_folders: true,
      });
      await useVaultStore.getState().refreshSidebarData();
      const rootId = added.payload.root_id;
      if (rootId) await useVaultStore.getState().scanRoots(rootId);
      addToast(`Attached folder "${baseName(target)}"`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenKnownVault = async (dir: string) => {
    setBusy(true);
    try {
      await openVault(dir);
      if (useVaultStore.getState().stats?.vault_open) {
        markVaultComplete(dir);
        setStep(3);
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
      if (useVaultStore.getState().stats?.vault_open) {
        markVaultComplete(dir);
        setStep(3);
      }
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

  const ensureGalleryAndAdvance = async () => {
    if (!gallery) {
      setStep(4);
      return;
    }
    const chosen = gallery.roots.filter((root) => gallerySelected[root.path]);
    if (gallery.exists && !galleryChanged) {
      saveOnboarding({ galleryComplete: true, gallerySkipped: false });
      setStep(4);
      return;
    }
    if (chosen.length === 0) {
      addToast('Select at least one media folder for Gallery Vault', 'info');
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
      saveOnboarding({ galleryComplete: true, gallerySkipped: false });
      setGalleryInitialKeys(chosen.map((r) => normPath(r.path)).sort());
      setGallery((prev) => (prev ? { ...prev, exists: true, needs_update: false } : prev));
      await refreshKnownVaults();
      if (!useVaultStore.getState().stats?.vault_open) {
        await openVault(gallery.vault_dir);
      }
      addToast(gallery.exists ? 'Gallery Vault updated' : 'Gallery Vault ready', 'success');
      setStep(4);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const selectProviderPreset = (id: ProviderPresetId) => {
    const preset = getProviderPreset(id);
    setProviderPresetId(id);
    setProviderLabel(preset.label);
    setProviderBaseUrl(preset.baseUrl);
    setProviderModel(preset.defaultModel);
    if (id !== 'gemini') setShowGoogleGuide(false);
  };

  const saveProviderKey = async () => {
    const secret = aiKey.trim();
    const baseUrl = providerBaseUrl.trim();
    const model = providerModel.trim();
    const label = providerLabel.trim() || getProviderPreset(providerPresetId).label;
    if (!secret) {
      addToast('Paste an API key first', 'info');
      return;
    }
    if (!baseUrl || !model) {
      addToast('Base URL and model ID are required', 'info');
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
      const preset = getProviderPreset(providerPresetId);
      const providerId = uniqueProviderId(providerPresetId, label, current.providers);
      await invoke('vvault_ai_secret_set', { providerId, secret });
      const caps = preset.vision ? ['chat', 'vision'] : ['chat'];
      current.providers.push({
        id: providerId,
        label,
        protocol: 'openai_compatible',
        base_url: baseUrl,
        api_key_ref: `keyring:${providerId}`,
        headers: {},
        models: [{ id: model, label: model, capabilities: caps }],
        enabled: true,
        chat_path: 'chat/completions',
        models_path: 'models',
        timeout_secs: 120,
      });
      current.routing.chat = current.routing.chat ?? { provider_id: providerId, model };
      if (preset.vision) {
        current.routing.vision = current.routing.vision ?? { provider_id: providerId, model };
      }
      await vaultTransport.dispatch('settings.set', { key: 'ai.config', value: current });
      setAiKey('');
      setAiSavedLabel(`${label} (${model})`);
      setShowGoogleGuide(false);
      addToast(`Saved ${label} API key securely in your OS keyring`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAiBusy(false);
    }
  };

  if (!open) return null;

  const existingVaults = knownVaults.filter((v) => v.exists !== false);
  const onboardingRec = loadOnboarding();
  const isFirstRun = !vaultOpen && existingVaults.length === 0 && !onboardingRec.vaultComplete;
  const step2Blocked = step === 1 && !step2Acked;
  const skipWarnBlocked = step === 4 && !modelsReady && !downloadInBg && skipWarnActive && skipWarnSecsLeft > 0;
  const assetCount = stats?.total_entries ?? 0;

  const handleStep5ToggleDownload = (checked: boolean) => {
    setDownloadInBg(checked);
    if (!checked && !modelsReady) {
      setSkipWarnActive(true);
      setSkipWarnSecsLeft(STEP5_SKIP_WARN_SECONDS);
    } else {
      setSkipWarnActive(false);
    }
  };

  const handleStep5Primary = () => {
    if (!modelsReady && !downloadInBg && !skipWarnActive) {
      setSkipWarnActive(true);
      setSkipWarnSecsLeft(STEP5_SKIP_WARN_SECONDS);
      return;
    }
    if (skipWarnBlocked) return;
    finish(downloadInBg && !modelsReady ? true : downloadInBg);
  };

  const handleStep5Skip = () => {
    if (!modelsReady && !skipWarnActive) {
      setDownloadInBg(false);
      setSkipWarnActive(true);
      setSkipWarnSecsLeft(STEP5_SKIP_WARN_SECONDS);
      return;
    }
    if (skipWarnBlocked) return;
    saveOnboarding({ indexChoice: 'skipped' });
    finish(false);
  };

  const primaryLabel =
    step === 0
      ? 'Get Started'
      : step2Blocked
        ? `Next (${step2SecsLeft}s)`
        : step === 2 && vaultSubStep === 'folders'
          ? 'Continue to Gallery'
          : step === 3
            ? busy
              ? 'Updating...'
              : gallery?.exists && galleryChanged
                ? 'Update & Next'
                : !gallery?.exists
                  ? 'Set Up & Next'
                  : 'Next'
            : step === 4
              ? skipWarnBlocked
                ? `Continue (${skipWarnSecsLeft}s)`
                : 'Finish & Open Vault'
              : 'Next';

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) finish(false);
      }}
      title={step === 0 ? 'Visionary Vault' : STEP_LABELS[step]}
      subtitle={step === 0 ? '' : `Step ${step + 1} of ${TOTAL_STEPS}`}
      width="min(1180px, 95vw)"
      height="min(840px, 94dvh)"
      maxHeight="94dvh"
      dismissable={!isFirstRun}
      footer={
        <div
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            {step > 0 ? (
              <PraxisButton
                label="Back"
                variant="ghost"
                icon={<ChevronLeft size={14} />}
                onClick={() => {
                  if (step === 2 && vaultSubStep === 'folders') {
                    setVaultSubStep('choose');
                  } else {
                    setStep((s) => Math.max(0, s - 1));
                  }
                }}
              />
            ) : !isFirstRun ? (
              <PraxisButton label="Skip" variant="ghost" onClick={() => finish(false)} />
            ) : (
              <span />
            )}
          </div>

          {step === 0 && (
            <div role="tablist" aria-label="Onboarding steps" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {Array.from({ length: TOTAL_STEPS }).map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  role="tab"
                  aria-selected={idx === 0}
                  aria-label={`Step ${idx + 1}: ${STEP_LABELS[idx]}`}
                  onClick={() => setStep(idx)}
                  style={{
                    width: idx === 0 ? 22 : 8,
                    height: 8,
                    borderRadius: 999,
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    backgroundColor: idx === 0 ? praxisVars.accentPrimary : praxisVars.borderStrong,
                    transition: 'width 180ms ease',
                  }}
                />
              ))}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {step === 4 && !modelsReady && (
              <PraxisButton
                label={skipWarnBlocked ? `Skip (${skipWarnSecsLeft}s)` : 'Skip for now'}
                variant="ghost"
                isDisabled={skipWarnBlocked}
                onClick={handleStep5Skip}
              />
            )}
            <PraxisButton
              label={primaryLabel}
              variant="primary"
              isDisabled={step2Blocked || busy || skipWarnBlocked}
              icon={
                step === 4
                  ? <Check size={14} />
                  : !step2Blocked
                    ? <ChevronRight size={14} />
                    : undefined
              }
              onClick={() => {
                if (step === 3) {
                  void ensureGalleryAndAdvance();
                } else if (step === 4) {
                  handleStep5Primary();
                } else {
                  setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1));
                }
              }}
            />
          </div>
        </div>
      }
    >
      <div style={{ minHeight: '100%', height: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {step > 0 && (
          <StepProgressBar
            step={step}
            onJump={(idx) => setStep(idx)}
            blockAfterStep2={!step2Acked}
          />
        )}

        {/* STEP 1: WELCOME */}
        {step === 0 && (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              gap: 14,
              padding: '4px 10px 0',
            }}
          >
            <img
              src="/vvault-logo.png"
              alt="Visionary Vault"
              style={{ width: 64, height: 64, objectFit: 'contain', borderRadius: 14 }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 650 }}>
              <PraxisText size="lg" weight="semibold">
                Welcome to Visionary Vault
              </PraxisText>
              <PraxisText size="sm" color="secondary">
                Collect, search by meaning or color, and organize your visual references alongside your existing folders.
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                By continuing, you agree to the{' '}
                <a
                  href="https://vvault.studioeazy.com/terms"
                  onClick={(e) => {
                    e.preventDefault();
                    void vaultTransport.openExternalUrl('https://vvault.studioeazy.com/terms');
                  }}
                  style={{ color: praxisVars.accentPrimary, textDecoration: 'underline', cursor: 'pointer' }}
                >
                  Terms of Service
                </a>{' '}
                and{' '}
                <a
                  href="https://vvault.studioeazy.com/privacy"
                  onClick={(e) => {
                    e.preventDefault();
                    void vaultTransport.openExternalUrl('https://vvault.studioeazy.com/privacy');
                  }}
                  style={{ color: praxisVars.accentPrimary, textDecoration: 'underline', cursor: 'pointer' }}
                >
                  Privacy Policy
                </a>
                .
              </PraxisText>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <PraxisSegmented<'dark' | 'light'>
                ariaLabel="Preview color mode"
                value={colorMode}
                onChange={(mode) => {
                  updatePreferences({ activeThemeId: mode === 'light' ? 'clean-light' : 'visionary-dark' });
                  setColorMode(mode);
                }}
                options={[
                  { value: 'dark', label: 'Dark Mode', icon: <Moon size={12} /> },
                  { value: 'light', label: 'Light Mode', icon: <Sun size={12} /> },
                ]}
              />
            </div>

            <div
              style={{
                position: 'relative',
                width: '100%',
                maxWidth: 960,
                flex: 1,
                minHeight: 380,
                maxHeight: 470,
                borderRadius: '14px 14px 0 0',
                overflow: 'hidden',
                borderTop: `1px solid ${praxisVars.borderStrong}`,
                borderLeft: `1px solid ${praxisVars.borderStrong}`,
                borderRight: `1px solid ${praxisVars.borderStrong}`,
                backgroundColor: 'transparent',
                WebkitMaskImage:
                  'linear-gradient(to bottom, #000 0%, #000 44%, rgba(0,0,0,0.45) 72%, transparent 100%)',
                maskImage:
                  'linear-gradient(to bottom, #000 0%, #000 44%, rgba(0,0,0,0.45) 72%, transparent 100%)',
              }}
            >
              <img
                src={isLightMode ? '/onboarding-hero-light.webp' : '/onboarding-hero-dark.webp'}
                alt="Visionary Vault workspace preview"
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'block',
                  objectFit: 'cover',
                  objectPosition: 'top',
                }}
              />
            </div>
          </div>
        )}

        {/* STEP 2: FOLDER-FIRST */}
        {step === 1 && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 24 }}>
            <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 740, margin: '0 auto' }}>
              <PraxisText size="lg" weight="semibold">
                How vVault handles your files
              </PraxisText>
              <PraxisText size="sm" color="secondary">
                vVault is folder-first. Dropping folders indexes your files right where they live on disk, while dropping loose files copies them into the vault.
              </PraxisText>
              {!step2Acked && (
                <div style={{ maxWidth: 280, margin: '4px auto 0', width: '100%' }}>
                  <div style={{ height: 4, borderRadius: 999, backgroundColor: praxisVars.surfaceElevated, overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.round(((STEP2_READ_SECONDS - step2SecsLeft) / STEP2_READ_SECONDS) * 100)}%`,
                        backgroundColor: praxisVars.accentPrimary,
                        transition: 'width 900ms linear',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <PraxisText size="md" weight="semibold">Drop a Folder</PraxisText>
                  <PraxisBadge label="Recommended" variant="success" />
                </div>
                <div {...stylex.props(styles.diagramStage)}>
                  <FolderInPlaceDiagram />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <PraxisText size="sm" weight="semibold">Indexes folders in place</PraxisText>
                  <PraxisText size="xs" color="secondary">
                    Add an existing folder and vVault tracks it where it lives. You can rename, move, or edit files anytime, with no extra copies.
                  </PraxisText>
                </div>
              </div>

              <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <PraxisText size="md" weight="semibold">Drop Loose Files</PraxisText>
                  <PraxisText size="xs" color="secondary">Copies into the vault</PraxisText>
                </div>
                <div {...stylex.props(styles.diagramStage)}>
                  <LooseFilesCopyDiagram />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <PraxisText size="sm" weight="semibold">Creates managed copies</PraxisText>
                  <PraxisText size="xs" color="secondary">
                    Drag individual files to create copies inside the vault. Ideal for loose assets, temporary exports, or downloads.
                  </PraxisText>
                </div>
              </div>
            </div>

            <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <PraxisText size="sm" weight="semibold">Default Drop Behavior</PraxisText>
                <PraxisText size="xs" color="secondary">Choose what happens when you drop content into vVault.</PraxisText>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                <PraxisSegmented<DropPolicy>
                  ariaLabel={t('onboarding.dropPolicy')}
                  value={preferences.dropPolicy}
                  onChange={(value) => updatePreferences({ dropPolicy: value })}
                  options={[
                    { value: 'smart', label: 'Smart' },
                    { value: 'copy', label: 'Copy into vault' },
                    { value: 'track', label: 'Track in place' },
                  ]}
                />
                <PraxisText size="xs" color="secondary">
                  {preferences.dropPolicy === 'smart'
                    ? 'Folders are indexed in place. Loose files are copied into the vault.'
                    : preferences.dropPolicy === 'copy'
                      ? 'Everything dropped is copied into the vault library.'
                      : 'Folders and files are tracked in place without copying.'}
                </PraxisText>
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: YOUR VAULT */}
        {step === 2 && vaultSubStep === 'choose' && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 24 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <PraxisText size="lg" weight="semibold">
                Set Up Your Working Vault
              </PraxisText>
              <PraxisText size="sm" color="secondary">
                Create a new local vault to organize your assets, or open an existing one if you already have a vVault library.
              </PraxisText>
            </div>

            <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 22 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <PraxisText size="md" weight="semibold">Create a New Vault</PraxisText>
                <PraxisBadge label="Recommended for New Users" variant="success" />
              </div>
              <PraxisText size="xs" color="secondary">
                Set up a new vVault library with its own database, thumbnails, and snapshots. Your original media folders remain untouched.
              </PraxisText>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.35fr', gap: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <PraxisText size="xs" color="secondary">Vault Name</PraxisText>
                  <PraxisTextInput
                    value={vaultName}
                    onChange={(value) => {
                      setVaultName(value);
                      if (defaultPreset && (!vaultDir.trim() || vaultDir === defaultVaultDir)) {
                        setVaultDir(joinPath(defaultPreset.path, slugFolderName(value)));
                      }
                    }}
                    placeholder="Studio Vault"
                    ariaLabel="New vault name"
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <PraxisText size="xs" color="secondary">Database Location</PraxisText>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div style={{ flex: 1 }}>
                      <PraxisTextInput
                        value={vaultDir}
                        onChange={setVaultDir}
                        placeholder="Path to vault folder"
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
                  </div>
                </div>
              </div>
              <div>
                <PraxisButton
                  label={busy ? 'Creating...' : 'Create New Vault'}
                  variant="primary"
                  icon={<Plus size={14} />}
                  isDisabled={busy || !vaultName.trim() || !vaultDir.trim()}
                  onClick={() => void handleCreateVault()}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div {...stylex.props(sharedStyles.rowBetween)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <PraxisText size="sm" weight="semibold">Detected Vaults</PraxisText>
                  <PraxisText size="xs" color="secondary">{existingVaults.length} found</PraxisText>
                </div>
                <PraxisText size="xs" color="secondary">Already have a vVault library? Open it by path.</PraxisText>
              </div>
              <div style={{ display: 'flex', alignItems: 'stretch', gap: 16 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {existingVaults.length > 0 ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
                      {existingVaults.slice(0, 6).map((v) => {
                        const isActive =
                          vaultInfo?.vault_dir && normPath(vaultInfo.vault_dir) === normPath(v.vault_dir);
                        return (
                          <div
                            key={v.vault_dir}
                            {...stylex.props(styles.vaultCard, Boolean(isActive) && styles.vaultCardActive)}
                          >
                            <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <PraxisText size="xs" weight="semibold" maxLines={1}>
                                {v.name}
                              </PraxisText>
                              <PraxisText size="xs" color="secondary" tabularNums>
                                {(v.entry_count ?? 0).toLocaleString()} assets
                              </PraxisText>
                              <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                                {compactPath(v.vault_dir)}
                              </PraxisText>
                            </div>
                            {isActive ? (
                              <PraxisBadge label="Active" variant="success" />
                            ) : (
                              <PraxisButton
                                label="Open"
                                variant="secondary"
                                isDisabled={busy}
                                onClick={() => void handleOpenKnownVault(v.vault_dir)}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div
                      style={{
                        borderRadius: 11,
                        border: `1px dashed ${praxisVars.borderSubtle}`,
                        padding: '16px 14px',
                        color: praxisVars.textSecondary,
                        fontSize: 12,
                      }}
                    >
                      No existing vaults detected on this machine yet.
                    </div>
                  )}
                </div>
                <div
                  style={{
                    flexShrink: 0,
                    width: 248,
                    paddingLeft: 16,
                    borderLeft: `1px solid ${praxisVars.borderSubtle}`,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'stretch',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setShowOpenByPath((v) => !v)}
                    style={{
                      borderRadius: 11,
                      border: `1px solid ${praxisVars.borderSubtle}`,
                      backgroundColor: praxisVars.surfacePanel,
                      color: praxisVars.textPrimary,
                      padding: '14px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontFamily: praxisVars.fontUi,
                      fontSize: 12,
                      fontWeight: 500,
                    }}
                  >
                    <span>Open Existing Vault by Path...</span>
                    <ArrowRight size={14} />
                  </button>
                </div>
              </div>
              {showOpenByPath && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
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
                    label={busy ? 'Opening...' : 'Open Vault'}
                    variant="primary"
                    isDisabled={busy || !openDir.trim()}
                    onClick={() => void handleOpenVault()}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 3b: ATTACH FOLDERS */}
        {step === 2 && vaultSubStep === 'folders' && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 16 }}>
            <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div {...stylex.props(sharedStyles.rowBetween)}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <HardDrive size={16} />
                    <PraxisText size="md" weight="semibold">
                      Attach Folders to {createdVaultLabel || vaultInfo?.vault_name || 'Your Vault'}
                    </PraxisText>
                  </div>
                  <PraxisText size="xs" color="secondary">
                    Step 3b: Pick folders on disk to track in place with zero duplicates.
                  </PraxisText>
                </div>
                <PraxisBadge label={`${roots.length} attached`} variant={roots.length > 0 ? 'success' : 'info'} />
              </div>

              <div {...stylex.props(styles.diagramStage)} style={{ height: 132 }}>
                <FolderInPlaceDiagram />
              </div>

              {roots.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8, maxHeight: 160, overflowY: 'auto' }}>
                  {roots.map((r) => (
                    <div key={r.id} {...stylex.props(styles.vaultCard, styles.vaultCardActive)}>
                      <div style={{ minWidth: 0 }}>
                        <PraxisText size="xs" weight="semibold">{r.label}</PraxisText>
                        <PraxisText type="code" size="xs" color="secondary" maxLines={1}>{r.abs_path}</PraxisText>
                      </div>
                      <PraxisBadge label="Tracking" variant="success" />
                    </div>
                  ))}
                </div>
              )}

              <div {...stylex.props(sharedStyles.rowWrap)}>
                <PraxisButton
                  label={busy ? 'Adding & Scanning...' : 'Add Folder to Track'}
                  variant="primary"
                  icon={<FolderPlus size={14} />}
                  isDisabled={busy}
                  onClick={() => void handleAttachFolderToNewVault()}
                />
                <PraxisButton
                  label="Continue to Gallery"
                  variant="secondary"
                  icon={<ChevronRight size={14} />}
                  onClick={() => setStep(3)}
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: GALLERY (STANDARD, NON-OPTIONAL) */}
        {step === 3 && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <PraxisText size="lg" weight="semibold">
                See vVault in Action with Your Files
              </PraxisText>
              <PraxisText size="sm" color="secondary">
                We have mapped your default media folders into a personal Gallery Vault so you can explore search, live-sync, and metadata tagging immediately.
              </PraxisText>
            </div>

            <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div {...stylex.props(sharedStyles.rowBetween)}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <PraxisText size="md" weight="semibold">Gallery Vault</PraxisText>
                  <PraxisText size="xs" color="secondary">
                    {gallery?.exists && gallery.needs_update
                      ? 'New Gallery standards are available in this release. Click Update & Next to refresh cleanly.'
                      : 'Pre-mapped to your personal media folders for a live exploration.'}
                  </PraxisText>
                  {gallery && (
                    <PraxisText type="code" size="xs" color="secondary">
                      {gallery.vault_dir}
                    </PraxisText>
                  )}
                </div>
                {gallery && (
                  <PraxisBadge
                    label={
                      !gallery.exists
                        ? 'Will Create'
                        : gallery.needs_update
                          ? 'Update Available'
                          : galleryChanged
                            ? 'Changes Pending'
                            : 'Ready'
                    }
                    variant={
                      gallery.exists && !gallery.needs_update && !galleryChanged
                        ? 'success'
                        : gallery.needs_update || galleryChanged
                          ? 'warning'
                          : 'info'
                    }
                  />
                )}
              </div>

              {gallery ? (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    {gallery.roots.length === 0 && (
                      <PraxisText size="xs" color="secondary">
                        No default media folders were detected. Add one below.
                      </PraxisText>
                    )}
                    {gallery.roots.map((root) => {
                      const checked = Boolean(gallerySelected[root.path]);
                      return (
                        <label
                          key={root.path}
                          {...stylex.props(styles.folderTile, checked && styles.folderTileChecked)}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleGalleryRoot(root.path)}
                            style={{ marginTop: 2, accentColor: '#3b82f6' }}
                          />
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                            <PraxisText size="sm" weight="semibold">
                              {root.label}
                            </PraxisText>
                            <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                              {root.path}
                            </PraxisText>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <div {...stylex.props(sharedStyles.rowWrap)}>
                    <PraxisButton
                      label={galleryLoading ? 'Scanning...' : 'Add Folder'}
                      variant="secondary"
                      icon={<FolderPlus size={13} />}
                      isDisabled={busy || galleryLoading}
                      onClick={() => void pickGalleryFolder()}
                    />
                    {gallery.exists && (
                      <PraxisButton
                        label="Open Gallery Now"
                        variant="ghost"
                        icon={<Images size={13} />}
                        isDisabled={busy}
                        onClick={() => {
                          void openVault(gallery.vault_dir).then(() => {
                            if (useVaultStore.getState().stats?.vault_open) {
                              saveOnboarding({ galleryComplete: true, gallerySkipped: false });
                              setStep(4);
                            }
                          });
                        }}
                      />
                    )}
                  </div>
                </>
              ) : (
                <PraxisText size="xs" color="secondary">
                  {galleryLoading ? 'Detecting media folders...' : 'Gallery discovery is unavailable right now.'}
                </PraxisText>
              )}
            </div>
          </div>
        )}

        {/* STEP 5: SEARCH & AI */}
        {step === 4 && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 20 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <PraxisText size="lg" weight="semibold">
                Enhance Your Vault with Search & AI
              </PraxisText>
              <PraxisText size="sm" color="secondary">
                Prepare private, on-device search and intelligence. Downloads and indexing run in the background with live progress toasts, so you can start using vVault right away.
              </PraxisText>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 14, alignItems: 'start' }}>
              {/* LEFT: Local Search & OCR */}
              <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 9,
                        backgroundColor: 'rgba(59,130,246,0.16)',
                        color: praxisVars.accentPrimary,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Layers size={18} />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <PraxisText size="md" weight="semibold">Local Search & OCR</PraxisText>
                        <PraxisBadge label={modelsReady ? 'Installed' : 'Recommended'} variant="success" />
                      </div>
                      <PraxisText size="xs" color="secondary">
                        Download local models and build a searchable index for your library.
                      </PraxisText>
                    </div>
                  </div>
                  {!modelsReady && (
                    <PraxisBadge label={`~${missingApproxMb} MB`} variant="success" />
                  )}
                </div>

                <div
                  style={{
                    borderRadius: 11,
                    border: `1px solid ${praxisVars.borderSubtle}`,
                    backgroundColor: praxisVars.surfacePanel,
                    padding: '12px 14px',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1.15fr',
                    gap: 14,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Cpu size={14} />
                      <PraxisText size="xs" weight="semibold">Models</PraxisText>
                    </div>
                    <PraxisText size="xs" color="secondary">
                      SigLIP 2 (vision) + PaddleOCR (OCR)
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Semantic search, visual similarity, and text recognition. Runs even on 4 GB RAM.
                    </PraxisText>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderLeft: `1px solid ${praxisVars.borderSubtle}`, paddingLeft: 14 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Database size={14} />
                      <PraxisText size="xs" weight="semibold">Indexing Plan</PraxisText>
                    </div>
                    <PraxisText size="md" weight="semibold" tabularNums>
                      {assetCount.toLocaleString()} assets
                    </PraxisText>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {INDEXING_STAGE_PILLS.map((pill) => (
                        <PraxisBadge key={pill} label={pill} variant="neutral" />
                      ))}
                    </div>
                  </div>
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '11px 13px',
                    borderRadius: 10,
                    border: `1px solid ${downloadInBg ? 'rgba(59,130,246,0.5)' : praxisVars.borderSubtle}`,
                    backgroundColor: downloadInBg ? 'rgba(59,130,246,0.08)' : praxisVars.surfacePanel,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={downloadInBg}
                    onChange={(e) => handleStep5ToggleDownload(e.target.checked)}
                    style={{ width: 16, height: 16, accentColor: '#3b82f6' }}
                  />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <PraxisText size="xs" weight="semibold">
                      Download models and index my library in the background
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Downloads and processing start after you finish, with live progress toasts. You can use vVault normally while it runs.
                    </PraxisText>
                  </span>
                </label>

                {skipWarnActive && !modelsReady && !downloadInBg && (
                  <div
                    style={{
                      borderRadius: 10,
                      border: '1px solid rgba(245, 158, 11, 0.45)',
                      backgroundColor: 'rgba(245, 158, 11, 0.1)',
                      padding: '10px 12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <PraxisText size="xs" weight="semibold">
                      Heads up before skipping Local Search & OCR
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      This is private on-device ML and OCR (not cloud AI) and runs on as little as 4 GB of RAM. The AI features remain completely separate until you add your own API key.
                    </PraxisText>
                    {skipWarnSecsLeft > 0 && (
                      <PraxisText size="xs" color="secondary">
                        You can continue in {skipWarnSecsLeft}s, or re-check the box above to keep local search enabled.
                      </PraxisText>
                    )}
                  </div>
                )}
              </div>

              {/* RIGHT: Cloud AI Providers + What Happens Next */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Link2 size={15} />
                    <PraxisText size="sm" weight="semibold">Cloud AI Providers</PraxisText>
                    <PraxisBadge label="Optional" variant="neutral" />
                  </div>
                  <PraxisText size="xs" color="secondary">
                    Connect OpenAI, Claude, Gemini, DeepSeek, or another provider for enhanced descriptions, tagging, and content analysis.
                  </PraxisText>
                  <div {...stylex.props(sharedStyles.rowBetween)}>
                    <PraxisText size="xs" color="secondary">
                      {aiSavedLabel ? `Connected: ${aiSavedLabel}` : 'No provider connected'}
                    </PraxisText>
                    <PraxisButton
                      label={showProviderConfig ? 'Hide' : 'Configure'}
                      variant="secondary"
                      icon={showProviderConfig ? undefined : <ArrowRight size={13} />}
                      onClick={() => setShowProviderConfig((v) => !v)}
                    />
                  </div>
                  {showProviderConfig && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6, borderTop: `1px solid ${praxisVars.borderSubtle}` }}>
                      <PraxisSegmented<ProviderPresetId>
                        ariaLabel="Supported AI providers"
                        value={providerPresetId}
                        onChange={selectProviderPreset}
                        options={PROVIDER_PRESETS.map((p) => ({
                          value: p.id,
                          label: p.id === 'custom' ? 'Custom' : p.label.replace('Google ', ''),
                        }))}
                      />
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <PraxisTextInput
                          value={providerModel}
                          onChange={setProviderModel}
                          placeholder="Model ID"
                          ariaLabel="Model ID"
                        />
                        {providerPresetId === 'custom' ? (
                          <PraxisTextInput
                            value={providerBaseUrl}
                            onChange={setProviderBaseUrl}
                            placeholder="https://.../v1"
                            ariaLabel="Base URL"
                          />
                        ) : (
                          <PraxisTextInput
                            value={providerLabel}
                            onChange={setProviderLabel}
                            placeholder="Label"
                            ariaLabel="Provider label"
                          />
                        )}
                      </div>
                      <PraxisTextInput
                        value={aiKey}
                        onChange={setAiKey}
                        placeholder={`Paste ${getProviderPreset(providerPresetId).label} API key...`}
                        ariaLabel="API key"
                        type="password"
                      />
                      <div {...stylex.props(sharedStyles.rowWrap)}>
                        <PraxisButton
                          label={aiBusy ? 'Saving...' : 'Save Key'}
                          variant="primary"
                          icon={<KeyRound size={12} />}
                          isDisabled={aiBusy || !aiKey.trim()}
                          onClick={() => void saveProviderKey()}
                        />
                        <PraxisButton
                          label="Get Free Key from Google"
                          variant="ghost"
                          icon={<ExternalLink size={12} />}
                          onClick={() => {
                            selectProviderPreset('gemini');
                            setShowGoogleGuide((v) => !v);
                          }}
                        />
                      </div>
                      {showGoogleGuide && (
                        <div style={{ fontSize: 11.5, color: praxisVars.textSecondary, display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <span>1. Open Google AI Studio and sign in.</span>
                          <span>2. Create an API key and paste it above (default: gemini-2.5-flash-lite).</span>
                          <div>
                            <PraxisButton
                              label="Open Google AI Studio"
                              variant="secondary"
                              icon={<ExternalLink size={12} />}
                              onClick={() =>
                                void vaultTransport.openExternalUrl('https://aistudio.google.com/api-keys')
                              }
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div {...stylex.props(styles.cardGlass, isLightMode && styles.cardGlassLight)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <PraxisText size="sm" weight="semibold">What Happens Next</PraxisText>
                    <Info size={13} />
                  </div>
                  {[
                    `Download local models (~${missingApproxMb} MB)`,
                    'Initialize search and OCR engines',
                    `Index your existing assets (${assetCount.toLocaleString()})`,
                  ].map((text, idx) => (
                    <div key={text} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 999,
                          backgroundColor: 'rgba(59,130,246,0.16)',
                          color: praxisVars.accentPrimary,
                          fontSize: 11,
                          fontWeight: 600,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {idx + 1}
                      </span>
                      <PraxisText size="xs" color="secondary">{text}</PraxisText>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </StudioDialog>
  );
};
