import React, { useEffect, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { listen } from '@tauri-apps/api/event';
import * as stylex from '@stylexjs/stylex';
import {
  CloudUpload,
  Cpu,
  Download,
  FileWarning,
  FlaskConical,
  FolderOpen,
  GitCompare,
  Keyboard,
  Languages,
  LayoutGrid,
  Palette,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AnchorGrid,
  ColorPicker,
  Popover,
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSlider,
  PraxisSurface,
  PraxisSwitch,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import {
  ALL_MATERIAL_SHAPE_IDS,
  MATERIAL_EXPRESSIVE_SHAPES,
  pickExpressiveShape,
  type MaterialShapeId,
} from '../styles/materialExpressiveShapes';
import type { DomVisualizerId } from '@awe/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  deleteSavedLayout,
  listSavedLayouts,
  loadSavedLayout,
  resetWorkspaceLayout,
  saveCurrentLayout,
  type SavedWorkspaceLayout,
} from '../awe/controllerBridge';
import { type TreeLineStyle, useVaultStore } from '../store/vaultStore';
import {
  BUILT_IN_THEMES,
  type CustomThemeDef,
  type DensityPreference,
  type DropPolicy,
  type ExpressiveRandomizeTiming,
  type HoverPreviewAnchor,
  type HoverPreviewMode,
  type LooseDropNudgeMode,
  type PaletteSwatchShape,
  type TrashPreference,
  useAppPreferences,
} from '../store/preferencesStore';
import { formatBytes, sharedStyles } from '../styles/shared';
import type { MessageKey } from '../i18n/catalog';
import { useI18n } from '../i18n/i18nStore';
import {
  vaultTransport,
  type CloudSnapshotBackupDto,
  type CloudSnapshotBundleDto,
  type SnapshotDiffDto,
  type SnapshotImportResult,
  type GitSyncResult,
  type ReleasesFeedDto,
  type UpdateCheckResultDto,
} from '../transport';
import { AiSettingsPanel } from './AiSettingsPanel';
import { LocalBrainPanel } from './LocalBrainPanel';
import { PrivacySettingsPanel } from './PrivacySettingsPanel';
import { LanguageSettingsPanel } from './LanguageSettingsPanel';
import { ShortcutSettings } from './ShortcutSettings';
import { StudioDialog } from './StudioDialog';
import { ThemeEditorPanel } from './ThemeEditorPanel';
import type { BrainTelemetryDto } from './BrainLiveDiagnostics';

const BrainTuningLab = __VVAULT_NIGHTLY__
  ? React.lazy(() =>
      import('./BrainTuningLab').then((module) => ({ default: module.BrainTuningLab })),
    )
  : null;

const BrainLiveDiagnostics = __VVAULT_NIGHTLY__
  ? React.lazy(() =>
      import('./BrainLiveDiagnostics').then((module) => ({ default: module.BrainLiveDiagnostics })),
    )
  : null;

type PraxisPlatform = 'desktop' | 'web' | 'mobile';
type ColorMode = 'dark' | 'light';
type SettingsTab =
  | 'general'
  | 'appearance'
  | 'ai'
  | 'language'
  | 'shortcuts'
  | 'workspace'
  | 'privacy'
  | 'labs'
  | 'about'
  | 'releases';

const NAV_ITEMS: Array<{ id: SettingsTab; labelKey: MessageKey; icon: React.ReactNode }> = [
  { id: 'general', labelKey: 'settings.nav.general', icon: <Settings size={14} /> },
  { id: 'appearance', labelKey: 'settings.nav.appearance', icon: <Palette size={14} /> },
  { id: 'ai', labelKey: 'settings.nav.ai', icon: <Cpu size={14} /> },
  { id: 'language', labelKey: 'settings.nav.language', icon: <Languages size={14} /> },
  { id: 'shortcuts', labelKey: 'settings.nav.shortcuts', icon: <Keyboard size={14} /> },
  { id: 'workspace', labelKey: 'settings.nav.workspace', icon: <LayoutGrid size={14} /> },
  { id: 'privacy', labelKey: 'settings.nav.privacy', icon: <ShieldCheck size={14} /> },
  { id: 'labs', labelKey: 'settings.nav.labs', icon: <FlaskConical size={14} /> },
  { id: 'about', labelKey: 'settings.nav.about', icon: <FileWarning size={14} /> },
];

const styles = stylex.create({
  shell: {
    display: 'grid',
    gridTemplateColumns: '176px minmax(0, 1fr)',
    gap: '16px',
    minHeight: '460px',
    maxHeight: '68vh',
  },
  sidebar: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    paddingRight: '12px',
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: praxisVars.borderSubtle,
  },
  navBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '9px',
    width: '100%',
    padding: '8px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12.5px',
    fontWeight: 500,
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
      color: praxisVars.textPrimary,
    },
  },
  navBtnActive: {
    backgroundColor: praxisVars.accentSoft,
    borderColor: praxisVars.borderStrong,
    color: praxisVars.textPrimary,
    fontWeight: 600,
  },
  content: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    overflowY: 'auto',
    paddingRight: '4px',
    minHeight: 0,
  },
  card: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '9px',
    backgroundColor: praxisVars.surfaceInset,
    padding: '12px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  rowItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
  },
  themeRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '7px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
  },
  themeRowActive: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
  },
  savedRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '7px 10px',
    borderRadius: '8px',
    backgroundColor: praxisVars.surfacePanel,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
  resetBanner: {
    padding: '12px',
    borderRadius: '9px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(239, 68, 68, 0.45)',
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
});

export const SettingsSnapshotsModal: React.FC = () => {
  const { t } = useI18n();
  const open = useVaultStore((s) => s.settingsModalOpen);
  const vaultInfo = useVaultStore((s) => s.vaultInfo);
  const settingsRequestedTab = useVaultStore((s) => s.settingsRequestedTab);
  const setSettingsRequestedTab = useVaultStore((s) => s.setSettingsRequestedTab);
  const setOpen = useVaultStore((s) => s.setSettingsModalOpen);
  const setOnboardingOpen = useVaultStore((s) => s.setOnboardingOpen);
  const praxisPlatform = useVaultStore((s) => s.praxisPlatform);
  const setPraxisPlatform = useVaultStore((s) => s.setPraxisPlatform);
  const colorMode = useVaultStore((s) => s.colorMode);
  const setColorMode = useVaultStore((s) => s.setColorMode);
  const aweVisualizer = useVaultStore((s) => s.aweVisualizer);
  const setAweVisualizer = useVaultStore((s) => s.setAweVisualizer);
  const treeLineStyle = useVaultStore((s) => s.treeLineStyle);
  const setTreeLineStyle = useVaultStore((s) => s.setTreeLineStyle);
  const stats = useVaultStore((s) => s.stats);
  const exportSnapshot = useVaultStore((s) => s.exportSnapshot);
  const importSnapshot = useVaultStore((s) => s.importSnapshot);
  const checkSnapshotDiff = useVaultStore((s) => s.checkSnapshotDiff);
  const gitSyncSnapshot = useVaultStore((s) => s.gitSyncSnapshot);
  const backupSnapshotToCloud = useVaultStore((s) => s.backupSnapshotToCloud);
  const listCloudSnapshots = useVaultStore((s) => s.listCloudSnapshots);
  const addToast = useVaultStore((s) => s.addToast);
  const preferences = useAppPreferences((s) => s.preferences);
  const updatePreferences = useAppPreferences((s) => s.update);
  const resetPreferences = useAppPreferences((s) => s.reset);

  const [tab, setTab] = useState<SettingsTab>('general');
  const [searchAiSubTab, setSearchAiSubTab] = useState<'overview' | 'models' | 'providers' | 'tuning'>('overview');
  const [globalStatus, setGlobalStatus] = useState<{
    installed: boolean;
    index_state: { running: boolean; paused: boolean; pending: number; done: number; failed: number; total_embeddings: number };
    pipeline?: {
      total_entries: number;
      missing_entries: number;
      palettes_done: number;
      ocr_scanned: number;
      ocr_with_text: number;
      visual_hashes_done: number;
      cloud_ai_done: number;
      heavy_thumbs_pending: number;
      heavy_thumbs_failed: number;
    };
    pipeline_stages?: {
      paused: boolean;
      cloud_vision_mode: 'manual' | 'automatic';
      total_active: number;
      stages: Array<{
        stage: string;
        label: string;
        total: number;
        ready: number;
        pending: number;
        failed: number;
        skipped: number;
      }>;
    };
    telemetry?: BrainTelemetryDto;
    cloud_enrich?: {
      running: boolean;
      total: number;
      total_sheets: number;
      enriched: number;
      sheets_sent: number;
      tokens: number;
      last_error?: string | null;
    };
    ffmpeg?: {
      installed: boolean;
      source: 'system' | 'managed' | 'none';
      downloading: boolean;
    };
  } | null>(null);
  const pollGlobalRef = useRef<(() => void) | null>(null);
  const [selectedFailedStage, setSelectedFailedStage] = useState<string | null>(null);
  const [globalFailed, setGlobalFailed] = useState<
    Array<{ entry_id: number; stage?: string; title: string | null; filename?: string | null; last_error: string | null; attempts: number }>
  >([]);
  const [globalReindexBusy, setGlobalReindexBusy] = useState(false);
  const [editingTheme, setEditingTheme] = useState<CustomThemeDef | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [themePrompt, setThemePrompt] = useState('Cyber Neon Studio');
  const [aiThemeBusy, setAiThemeBusy] = useState(false);
  const [importPath, setImportPath] = useState('');
  const [importFormat, setImportFormat] = useState<'jsonl' | 'turtle'>('jsonl');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importPreview, setImportPreview] = useState<SnapshotImportResult | null>(null);
  const [replaceAcknowledged, setReplaceAcknowledged] = useState(false);
  const [diff, setDiff] = useState<SnapshotDiffDto | null>(null);
  const [layoutName, setLayoutName] = useState('');
  const [savedLayouts, setSavedLayouts] = useState<SavedWorkspaceLayout[]>([]);
  const [accentPickerOpen, setAccentPickerOpen] = useState(false);
  const [includePrerelease, setIncludePrerelease] = useState(__VVAULT_NIGHTLY__);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResultDto | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [releasesFeed, setReleasesFeed] = useState<ReleasesFeedDto | null>(null);
  const [releasesBusy, setReleasesBusy] = useState(false);
  const [releasesError, setReleasesError] = useState<string | null>(null);
  const [expandedReleaseTag, setExpandedReleaseTag] = useState<string | null>(null);
  const [labsRebuildBusy, setLabsRebuildBusy] = useState(false);
  const aboutAutoCheckedRef = useRef(false);
  const [massDeleteReviewEnabled, setMassDeleteReviewEnabled] = useState(true);
  const [massDeleteThresholdMode, setMassDeleteThresholdMode] = useState<'10' | '100' | 'custom'>(
    '10',
  );
  const [massDeleteCustomThreshold, setMassDeleteCustomThreshold] = useState('10');
  const [massDeleteSchedulerEnabled, setMassDeleteSchedulerEnabled] = useState(false);
  const [gitSyncRepo, setGitSyncRepo] = useState('');
  const [gitSyncRemote, setGitSyncRemote] = useState('');
  const [gitSyncBusy, setGitSyncBusy] = useState(false);
  const [gitSyncResult, setGitSyncResult] = useState<GitSyncResult | null>(null);
  const [cloudFolder, setCloudFolder] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudResult, setCloudResult] = useState<CloudSnapshotBackupDto | null>(null);
  const [cloudBundles, setCloudBundles] = useState<CloudSnapshotBundleDto[]>([]);
  const [cloudListing, setCloudListing] = useState(false);
  const themeFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setSavedLayouts(listSavedLayouts());
    setResetConfirmOpen(false);
  }, [open]);

  useEffect(() => {
    if (!open || !settingsRequestedTab) return;
    setTab(settingsRequestedTab);
    setSettingsRequestedTab(null);
  }, [open, settingsRequestedTab, setSettingsRequestedTab]);

  const syncReleases = (pre: boolean, notify = false) => {
    setReleasesBusy(true);
    setReleasesError(null);
    void vaultTransport
      .listReleases(pre)
      .then((feed) => {
        setReleasesFeed(feed);
        if (feed.releases.length > 0) {
          setExpandedReleaseTag((cur) => cur ?? feed.releases[0].tag_name);
        }
        if (notify) {
          addToast(
            feed.offline_cached
              ? `Showing ${feed.releases.length} cached offline release(s)`
              : `Synced ${feed.releases.length} release(s) for offline viewing`,
            'info',
          );
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        setReleasesError(msg);
        if (notify) addToast(msg, 'error');
      })
      .finally(() => setReleasesBusy(false));
  };

  useEffect(() => {
    if (!open || tab !== 'releases' || releasesBusy || releasesFeed) return;
    syncReleases(includePrerelease, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  useEffect(() => {
    if (!open || tab !== 'about' || aboutAutoCheckedRef.current || updateResult || updateBusy) {
      return;
    }
    aboutAutoCheckedRef.current = true;
    setUpdateBusy(true);
    void vaultTransport
      .checkUpdate(includePrerelease)
      .then((res) => setUpdateResult(res))
      .catch(() => {})
      .finally(() => setUpdateBusy(false));
  }, [open, tab, includePrerelease, updateResult, updateBusy]);

  useEffect(() => {
    if (!open || !stats?.vault_open || tab !== 'labs') return;
    let alive = true;
    void vaultTransport
      .query<Record<string, unknown>>('vault.settings', {})
      .then((settings) => {
        if (!alive) return;
        const labs = settings['labs.config'] as
          | { psd_engine?: string; canvas_mode?: boolean }
          | undefined;
        if (labs && typeof labs === 'object') {
          updatePreferences({
            labsPsdEngine: labs.psd_engine === 'craft_psd' ? 'craft_psd' : 'legacy',
            labsCanvasMode: labs.canvas_mode === true,
          });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, stats?.vault_open, tab, updatePreferences]);

  useEffect(() => {
    if (!open || !stats?.vault_open || tab !== 'ai') return;
    let alive = true;
    const poll = () => {
      void vaultTransport
        .query<{
          installed: boolean;
          index_state: { running: boolean; paused: boolean; pending: number; done: number; failed: number; total_embeddings: number };
          pipeline?: {
            total_entries: number;
            missing_entries: number;
            palettes_done: number;
            ocr_scanned: number;
            ocr_with_text: number;
            visual_hashes_done: number;
            cloud_ai_done: number;
            heavy_thumbs_pending: number;
            heavy_thumbs_failed: number;
          };
          pipeline_stages?: {
            paused: boolean;
            cloud_vision_mode: 'manual' | 'automatic';
            total_active: number;
            stages: Array<{
              stage: string;
              label: string;
              total: number;
              ready: number;
              pending: number;
              failed: number;
              skipped: number;
            }>;
          };
          telemetry?: BrainTelemetryDto;
          cloud_enrich?: {
            running: boolean;
            total: number;
            total_sheets: number;
            enriched: number;
            sheets_sent: number;
            tokens: number;
            last_error?: string | null;
          };
          ffmpeg?: {
            installed: boolean;
            source: 'system' | 'managed' | 'none';
            downloading: boolean;
          };
        }>('semantic.model_status')
        .then((res) => {
          if (!alive) return;
          setGlobalStatus(res);
          const anyFailed =
            res.index_state.failed > 0 ||
            Boolean(res.pipeline_stages?.stages.some((st) => st.failed > 0));
          if (anyFailed) {
            void vaultTransport
              .query<{ items: Array<{ entry_id: number; stage?: string; title: string | null; filename?: string | null; last_error: string | null; attempts: number }> }>(
                'semantic.stage_failed_items',
                { stage: selectedFailedStage ?? undefined, limit: 40 },
              )
              .then((f) => {
                if (alive) setGlobalFailed(f.items ?? []);
              })
              .catch(() => {});
          } else {
            setGlobalFailed([]);
          }
        })
        .catch(() => {});
    };
    pollGlobalRef.current = poll;
    poll();

    let debounceTimer: number | null = null;
    let unlisten: (() => void) | null = null;
    if (vaultTransport.runtimeKind === 'tauri') {
      void listen('vvault://brain-status', () => {
        if (!alive || document.hidden) return;
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          poll();
        }, 250);
      }).then((fn) => {
        if (alive) {
          unlisten = fn;
        } else {
          fn();
        }
      });
    }

    // Gentle fallback heartbeat while Settings > Search & AI is open.
    const timer = window.setInterval(() => {
      if (!document.hidden) poll();
    }, 4000);
    return () => {
      alive = false;
      pollGlobalRef.current = null;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      unlisten?.();
      window.clearInterval(timer);
    };
  }, [open, stats?.vault_open, tab, selectedFailedStage]);

  useEffect(() => {
    if (!open || !stats?.vault_open) return;
    let alive = true;
    void vaultTransport
      .query<Record<string, unknown>>('vault.settings')
      .then((settings) => {
        if (!alive) return;
        const rawThreshold = Number(settings.mass_deletion_threshold ?? 10);
        const threshold =
          Number.isFinite(rawThreshold) && rawThreshold >= 1 ? Math.round(rawThreshold) : 10;
        const rawEnabled = settings.mass_deletion_review_enabled;
        setMassDeleteReviewEnabled(
          rawEnabled === undefined ? true : rawEnabled === true || rawEnabled === 'true',
        );
        setMassDeleteThresholdMode(
          threshold === 10 ? '10' : threshold === 100 ? '100' : 'custom',
        );
        setMassDeleteCustomThreshold(String(threshold));
        const rawScheduler = settings.mass_deletion_scheduler_enabled;
        setMassDeleteSchedulerEnabled(
          rawScheduler === true || rawScheduler === 'true',
        );
        setGitSyncRepo(
          typeof settings.snapshot_git_repo === 'string' ? settings.snapshot_git_repo : '',
        );
        setGitSyncRemote(
          typeof settings.snapshot_git_remote === 'string' ? settings.snapshot_git_remote : '',
        );
        const folder =
          typeof settings.snapshot_cloud_folder === 'string'
            ? settings.snapshot_cloud_folder
            : '';
        setCloudFolder(folder);
        if (folder.trim()) {
          setCloudListing(true);
          void listCloudSnapshots(folder)
            .then((res) => {
              if (!alive) return;
              if (res) setCloudBundles(res.bundles);
              setCloudListing(false);
            })
            .catch(() => {
              if (alive) setCloudListing(false);
            });
        } else {
          setCloudBundles([]);
          setCloudListing(false);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, stats?.vault_open, listCloudSnapshots]);

  const allThemes = [...BUILT_IN_THEMES, ...(preferences.customThemes ?? [])];

  const applyTheme = (theme: CustomThemeDef) => {
    setColorMode(theme.colorMode);
    updatePreferences({
      activeThemeId: theme.id,
      accentColor: null,
      ...(typeof theme.tokens.popupAlpha === 'number'
        ? { popupAlpha: theme.tokens.popupAlpha }
        : {}),
      ...(typeof theme.tokens.popupBlur === 'number'
        ? { popupBlur: theme.tokens.popupBlur }
        : {}),
    });
  };

  const handleSaveTheme = (updated: CustomThemeDef) => {
    const existingIdx = preferences.customThemes.findIndex((t) => t.id === updated.id);
    const nextList =
      existingIdx >= 0
        ? preferences.customThemes.map((t, i) => (i === existingIdx ? updated : t))
        : [...preferences.customThemes, updated];
    updatePreferences({ customThemes: nextList, activeThemeId: updated.id, accentColor: null });
    setColorMode(updated.colorMode);
    setEditingTheme(null);
    addToast(`Saved theme "${updated.name}"`, 'success');
  };

  const handleDeleteTheme = (themeId: string) => {
    const nextList = preferences.customThemes.filter((t) => t.id !== themeId);
    const nextActive =
      preferences.activeThemeId === themeId ? BUILT_IN_THEMES[0].id : preferences.activeThemeId;
    updatePreferences({ customThemes: nextList, activeThemeId: nextActive });
    if (preferences.activeThemeId === themeId) {
      setColorMode(BUILT_IN_THEMES[0].colorMode);
    }
    addToast('Deleted custom theme', 'info');
  };

  const handleExportTheme = (theme: CustomThemeDef) => {
    const blob = new Blob([JSON.stringify(theme, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${theme.name.replace(/[^a-z0-9]/gi, '-').toLowerCase()}.theme.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportTheme = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Partial<CustomThemeDef>;
        if (!parsed.tokens || typeof parsed.tokens !== 'object') {
          throw new Error('Missing tokens object');
        }
        const imported: CustomThemeDef = {
          id: `imported-${Date.now()}`,
          name: parsed.name?.trim() || file.name.replace(/\.json$/i, ''),
          colorMode: parsed.colorMode === 'light' ? 'light' : 'dark',
          tokens: parsed.tokens,
        };
        updatePreferences({
          customThemes: [...preferences.customThemes, imported],
          activeThemeId: imported.id,
          accentColor: null,
        });
        setColorMode(imported.colorMode);
        addToast(`Imported theme "${imported.name}"`, 'success');
      } catch (err) {
        addToast(`Invalid theme JSON: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleGenerateTheme = async () => {
    if (!themePrompt.trim()) return;
    setAiThemeBusy(true);
    try {
      const res = await vaultTransport.query<{
        name: string;
        color_mode: 'light' | 'dark';
        tokens: Record<string, string>;
      }>('ai.generate_theme', { prompt: themePrompt.trim() });
      const aiTheme: CustomThemeDef = {
        id: `ai-${Date.now()}`,
        name: res.name || `AI: ${themePrompt.trim()}`,
        colorMode: res.color_mode === 'light' ? 'light' : 'dark',
        isAi: true,
        tokens: res.tokens ?? {},
      };
      updatePreferences({
        customThemes: [...preferences.customThemes, aiTheme],
        activeThemeId: aiTheme.id,
        accentColor: null,
      });
      setColorMode(aiTheme.colorMode);
      addToast(`Saved & applied AI theme "${aiTheme.name}"`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAiThemeBusy(false);
    }
  };

  const handleCheckDiff = async () => {
    const res = await checkSnapshotDiff();
    if (res) setDiff(res);
  };

  const handleSnapshotPreview = async () => {
    const path = importPath.trim();
    if (!path) return;
    const res = await importSnapshot(importFormat, path, {
      mode: importMode,
      dryRun: true,
    });
    if (res) setImportPreview(res);
  };

  const handleSnapshotImport = async () => {
    const path = importPath.trim();
    if (!path) return;
    if (importMode === 'replace' && !replaceAcknowledged) return;
    const res = await importSnapshot(importFormat, path, { mode: importMode });
    if (res) {
      setImportPreview(null);
      setReplaceAcknowledged(false);
    }
  };

  const handleGitSync = async () => {
    const repo = gitSyncRepo.trim();
    if (!repo) return;
    setGitSyncBusy(true);
    try {
      await vaultTransport.dispatch('settings.set', {
        key: 'snapshot_git_repo',
        value: repo,
      });
      await vaultTransport.dispatch('settings.set', {
        key: 'snapshot_git_remote',
        value: gitSyncRemote.trim(),
      });
      const result = await gitSyncSnapshot({
        repoDir: repo,
        remoteUrl: gitSyncRemote.trim() || undefined,
      });
      if (result) setGitSyncResult(result);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setGitSyncBusy(false);
    }
  };

  const refreshCloudSnapshots = async () => {
    const folder = cloudFolder.trim();
    if (!folder) return;
    setCloudListing(true);
    try {
      await vaultTransport.dispatch('settings.set', {
        key: 'snapshot_cloud_folder',
        value: folder,
      });
      const list = await listCloudSnapshots(folder);
      if (list) setCloudBundles(list.bundles);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCloudListing(false);
    }
  };

  const handleCloudBackup = async () => {
    const folder = cloudFolder.trim();
    if (!folder) return;
    setCloudBusy(true);
    try {
      await vaultTransport.dispatch('settings.set', {
        key: 'snapshot_cloud_folder',
        value: folder,
      });
      const result = await backupSnapshotToCloud(folder);
      if (result) {
        setCloudResult(result);
        await refreshCloudSnapshots();
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleCloudBundlePreview = async (bundle: CloudSnapshotBundleDto) => {
    setImportFormat('jsonl');
    setImportPath(bundle.restore_path);
    setImportMode('merge');
    setImportPreview(null);
    setReplaceAcknowledged(false);
    const res = await importSnapshot('jsonl', bundle.restore_path, {
      mode: 'merge',
      dryRun: true,
    });
    if (res) {
      setImportPreview(res);
      addToast(
        'Cloud snapshot loaded for preview. Review it above, choose Merge or Replace, then click Import.',
        'info',
      );
    }
  };

  const saveMassDeletionSetting = async (key: string, value: unknown) => {
    try {
      await vaultTransport.dispatch('settings.set', { key, value });
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const setMassDeletionScheduler = async (enabled: boolean) => {
    try {
      const outcome = await vaultTransport.dispatch<{
        enabled?: boolean;
        task_name?: string;
        script_path?: string;
      }>('vault.set_mass_deletion_scheduler', { enabled });
      const next = outcome.payload.enabled === true;
      setMassDeleteSchedulerEnabled(next);
      addToast(
        next
          ? 'Scheduled mass-deletion sweep enabled (daily at 03:00)'
          : 'Scheduled mass-deletion sweep disabled',
        next ? 'success' : 'info',
      );
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleSaveLayout = () => {
    const entry = saveCurrentLayout(layoutName, colorMode);
    if (!entry) {
      addToast('AWE workspace controller not ready yet', 'error');
      return;
    }
    setLayoutName('');
    setSavedLayouts(listSavedLayouts());
    addToast(`Saved layout "${entry.name}"`, 'success');
  };

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={setOpen}
      title={t('settings.title')}
      subtitle="Studio preferences, custom themes, AI providers, shortcuts, storage, and diagnostics."
      width="min(880px, 94vw)"
      footer={<PraxisButton label="Close" variant="ghost" onClick={() => setOpen(false)} />}
    >
      <div {...stylex.props(styles.shell)}>
        <nav {...stylex.props(styles.sidebar)} aria-label="Settings categories">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setEditingTheme(null);
              }}
              {...stylex.props(styles.navBtn, tab === item.id && styles.navBtnActive)}
            >
              {item.icon}
              <span>{t(item.labelKey)}</span>
            </button>
          ))}
          <div
            style={{
              marginTop: 'auto',
              paddingTop: 8,
              borderTopWidth: 1,
              borderTopStyle: 'solid',
              borderTopColor: praxisVars.borderSubtle,
            }}
          >
            <button
              type="button"
              onClick={() => {
                setTab('releases');
                setEditingTheme(null);
              }}
              {...stylex.props(styles.navBtn, tab === 'releases' && styles.navBtnActive)}
            >
              <Download size={14} />
              <span>{t('settings.nav.releases')}</span>
            </button>
          </div>
        </nav>

        <div {...stylex.props(styles.content)}>
          {tab === 'general' && (
            <>
              <div {...stylex.props(styles.card)}>
                <PraxisText size="xs" weight="semibold">
                  Workspace Behavior
                </PraxisText>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div {...stylex.props(styles.rowItem)}>
                    <PraxisText size="xs" color="secondary">
                      {preferences.dropPolicy === 'smart'
                        ? 'Dropped files and folders: Smart tracks dropped folders in place and copies loose files into the vault'
                        : preferences.dropPolicy === 'copy'
                          ? 'Dropped files and folders: Copies everything into the vault managed folder'
                          : 'Dropped files and folders: Tracks dropped folders and files in place without copying'}
                    </PraxisText>
                    <PraxisSegmented<DropPolicy>
                      ariaLabel="Drop policy"
                      value={preferences.dropPolicy}
                      onChange={(value) => updatePreferences({ dropPolicy: value })}
                      options={[
                        { value: 'smart', label: 'Smart' },
                        { value: 'copy', label: 'Copy into vault' },
                        { value: 'track', label: 'Track in place' },
                      ]}
                    />
                  </div>
                  <PraxisText size="xs" color="secondary">
                    Tip: vVault is folder-first. Dropping an entire folder tracks it in place with zero duplicates, while dropping loose files copies them in Smart mode. Browser and non-disk drops save into library/clipboard/.
                  </PraxisText>
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Loose file drop reminder
                  </PraxisText>
                  <PraxisSegmented<LooseDropNudgeMode>
                    ariaLabel="Loose file drop reminder"
                    value={preferences.looseDropNudgeMode}
                    onChange={(value) => updatePreferences({ looseDropNudgeMode: value })}
                    options={[
                      { value: 'dialog', label: 'Dialog' },
                      { value: 'toast', label: 'Toast' },
                      { value: 'off', label: 'Off' },
                    ]}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Confirm before moving items to Trash
                  </PraxisText>
                  <PraxisSwitch
                    label="Confirm Trash"
                    checked={preferences.confirmDeletions}
                    onChange={(value) => updatePreferences({ confirmDeletions: value })}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Default Trash retention policy
                  </PraxisText>
                  <div style={{ width: 150 }}>
                    <PraxisSelect<TrashPreference>
                      size="sm"
                      ariaLabel="Default Trash retention"
                      value={preferences.trashDefaultPolicy}
                      onChange={(value) => updatePreferences({ trashDefaultPolicy: value })}
                      options={[
                        { value: 'today', label: 'End of Today' },
                        { value: '7d', label: '7 Days' },
                        { value: '14d', label: '14 Days' },
                        { value: '30d', label: '30 Days' },
                        { value: '60d', label: '60 Days' },
                        { value: 'forever', label: 'Forever' },
                      ]}
                      fullWidth
                    />
                  </div>
                </div>
              </div>

              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <div>
                    <PraxisText size="xs" weight="semibold">
                      Mass-Deletion Review
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Detect a batch of files missing from monitored folders and ask before changing
                      library records. Nothing is auto-deleted.
                    </PraxisText>
                  </div>
                  <PraxisSwitch
                    label="Detect missing batches"
                    checked={massDeleteReviewEnabled}
                    onChange={(value) => {
                      setMassDeleteReviewEnabled(value);
                      void saveMassDeletionSetting('mass_deletion_review_enabled', value);
                    }}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Review when newly missing files reach
                  </PraxisText>
                  <PraxisSegmented<'10' | '100' | 'custom'>
                    ariaLabel="Mass-deletion review threshold"
                    value={massDeleteThresholdMode}
                    onChange={(value) => {
                      setMassDeleteThresholdMode(value);
                      if (value === 'custom') return;
                      const threshold = value === '100' ? 100 : 10;
                      setMassDeleteCustomThreshold(String(threshold));
                      void saveMassDeletionSetting('mass_deletion_threshold', threshold);
                    }}
                    options={[
                      { value: '10', label: '10' },
                      { value: '100', label: '100' },
                      { value: 'custom', label: 'Custom' },
                    ]}
                  />
                </div>
                {massDeleteThresholdMode === 'custom' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div style={{ width: 110 }}>
                      <PraxisTextInput
                        value={massDeleteCustomThreshold}
                        onChange={setMassDeleteCustomThreshold}
                        placeholder="Threshold"
                        ariaLabel="Custom mass-deletion review threshold"
                      />
                    </div>
                    <PraxisButton
                      label="Save threshold"
                      variant="secondary"
                      onClick={() => {
                        const parsed = Number(massDeleteCustomThreshold);
                        if (!Number.isFinite(parsed) || parsed < 1) {
                          addToast('Threshold must be a positive number', 'error');
                          return;
                        }
                        const threshold = Math.min(10_000, Math.round(parsed));
                        setMassDeleteCustomThreshold(String(threshold));
                        void saveMassDeletionSetting('mass_deletion_threshold', threshold);
                        addToast(`Mass-deletion threshold set to ${threshold}`, 'success');
                      }}
                    />
                  </div>
                )}
                {typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent) ? (
                  <div {...stylex.props(styles.rowItem)}>
                    <div style={{ maxWidth: 520 }}>
                      <PraxisText size="xs" color="secondary">
                        Daily Windows Task Scheduler sweep
                      </PraxisText>
                      <PraxisText size="xs" color="secondary">
                        Off by default. Runs a headless scan at 03:00 and only creates review
                        records; it never deletes. Requires the vvault CLI next to the app or on
                        PATH and is removed when the vault is deleted or permanently left.
                      </PraxisText>
                    </div>
                    <PraxisSwitch
                      label="Scheduled sweep"
                      checked={massDeleteSchedulerEnabled}
                      onChange={(value) => void setMassDeletionScheduler(value)}
                    />
                  </div>
                ) : (
                  <PraxisText size="xs" color="secondary">
                    Daily scheduled sweeps are available on Windows only.
                  </PraxisText>
                )}
                <PraxisText size="xs" color="secondary">
                  Review happens after a scan and after safe relinking attempts. Keeping a batch
                  leaves records available for relinking; moving it to Trash requires typing REMOVE
                  and remains recoverable from Trash. Originals are never deleted.
                </PraxisText>
              </div>

              <div {...stylex.props(styles.card)}>
                <PraxisText size="xs" weight="semibold">
                  Salvage Yard Layout
                </PraxisText>
                <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                  <div style={{ width: 200 }}>
                    <PraxisSlider
                      label={
                        preferences.salvageColumns === 0
                          ? 'Columns (Auto)'
                          : `Columns (${preferences.salvageColumns})`
                      }
                      min={0}
                      max={6}
                      step={1}
                      value={preferences.salvageColumns}
                      onChange={(value) => updatePreferences({ salvageColumns: Math.round(value) })}
                    />
                  </div>
                  {preferences.salvageColumns === 0 && (
                    <div style={{ width: 200 }}>
                      <PraxisSlider
                        label="Max Card Width"
                        min={200}
                        max={800}
                        step={10}
                        unit="px"
                        value={preferences.salvageMaxWidth}
                        onChange={(value) =>
                          updatePreferences({ salvageMaxWidth: Math.round(value) })
                        }
                      />
                    </div>
                  )}
                  <div style={{ width: 200 }}>
                    <PraxisSlider
                      label="Vertical Spacing"
                      min={16}
                      max={128}
                      step={8}
                      unit="px"
                      value={preferences.salvageGap}
                      onChange={(value) => updatePreferences({ salvageGap: Math.round(value) })}
                    />
                  </div>
                </div>
              </div>

              {resetConfirmOpen ? (
                <div {...stylex.props(styles.resetBanner)}>
                  <PraxisText size="xs" weight="semibold">
                    Reset all UI preferences to defaults?
                  </PraxisText>
                  <PraxisText size="xs" color="secondary">
                    Vaults, physical files, SQLite metadata, AI credentials, and media are completely untouched.
                  </PraxisText>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <PraxisButton
                      label="Cancel"
                      variant="ghost"
                      onClick={() => setResetConfirmOpen(false)}
                    />
                    <PraxisButton
                      label="Confirm Reset"
                      variant="primary"
                      onClick={() => {
                        resetPreferences();
                        setResetConfirmOpen(false);
                        addToast('Reset UI preferences', 'info');
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div {...stylex.props(styles.card)}>
                  <div {...stylex.props(styles.rowItem)}>
                    <PraxisText size="xs" color="secondary">
                      Re-open the welcome and setup guide anytime to test onboarding or reconnect AI keys.
                    </PraxisText>
                    <PraxisButton
                      label="Replay Onboarding"
                      variant="secondary"
                      onClick={() => {
                        setOpen(false);
                        setOnboardingOpen(true);
                      }}
                    />
                  </div>
                  <div {...stylex.props(styles.rowItem)}>
                    <PraxisText size="xs" color="secondary">
                      Reset all UI preferences. Vaults, files, and AI keys are untouched.
                    </PraxisText>
                    <PraxisButton
                      label="Reset UI Preferences"
                      variant="ghost"
                      onClick={() => setResetConfirmOpen(true)}
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'appearance' && editingTheme && (
            <div {...stylex.props(styles.card)}>
              <ThemeEditorPanel
                theme={editingTheme}
                onSave={handleSaveTheme}
                onCancel={() => setEditingTheme(null)}
              />
            </div>
          )}

          {tab === 'appearance' && !editingTheme && (
            <>
              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" weight="semibold">
                    Themes
                  </PraxisText>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <input
                      ref={themeFileInputRef}
                      type="file"
                      accept=".json"
                      style={{ display: 'none' }}
                      onChange={handleImportTheme}
                    />
                    <PraxisButton
                      label="Import JSON"
                      variant="ghost"
                      icon={<Upload size={12} />}
                      onClick={() => themeFileInputRef.current?.click()}
                    />
                    <PraxisButton
                      label="+ New Theme"
                      variant="secondary"
                      onClick={() => {
                        const base =
                          allThemes.find((t) => t.id === preferences.activeThemeId) ??
                          BUILT_IN_THEMES[0];
                        setEditingTheme({
                          id: `custom-${Date.now()}`,
                          name: `${base.name} (Copy)`,
                          colorMode: base.colorMode,
                          tokens: { ...base.tokens },
                        });
                      }}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {allThemes.map((theme) => {
                    const isActive = preferences.activeThemeId === theme.id;
                    const isCustom = !BUILT_IN_THEMES.some((b) => b.id === theme.id);
                    return (
                      <div
                        key={theme.id}
                        {...stylex.props(styles.themeRow, isActive && styles.themeRowActive)}
                      >
                        <button
                          type="button"
                          onClick={() => applyTheme(theme)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            flex: 1,
                            minWidth: 0,
                            border: 'none',
                            background: 'transparent',
                            color: praxisVars.textPrimary,
                            cursor: 'pointer',
                            textAlign: 'left',
                            padding: 0,
                          }}
                        >
                          <span
                            style={{
                              width: 18,
                              height: 18,
                              borderRadius: '999px',
                              backgroundColor: String(theme.tokens.surfaceCanvas ?? '#111318'),
                              border: `2px solid ${String(theme.tokens.accentPrimary ?? '#479ef5')}`,
                              flexShrink: 0,
                            }}
                          />
                          <PraxisText size="xs" weight="semibold" maxLines={1}>
                            {theme.name}
                          </PraxisText>
                          <PraxisBadge label={theme.colorMode.toUpperCase()} variant="neutral" />
                          {theme.isAi && <PraxisBadge label="AI" variant="info" />}
                          {isCustom && !theme.isAi && (
                            <PraxisBadge label="CUSTOM" variant="neutral" />
                          )}
                        </button>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {isCustom && (
                            <PraxisIconButton
                              size="sm"
                              variant="ghost"
                              icon={<Pencil size={12} />}
                              ariaLabel={`Edit theme ${theme.name}`}
                              onClick={() => setEditingTheme(theme)}
                            />
                          )}
                          <PraxisIconButton
                            size="sm"
                            variant="ghost"
                            icon={<Download size={12} />}
                            ariaLabel={`Export theme ${theme.name}`}
                            onClick={() => handleExportTheme(theme)}
                          />
                          {isCustom && (
                            <PraxisIconButton
                              size="sm"
                              variant="ghost"
                              icon={<Trash2 size={12} />}
                              ariaLabel={`Delete theme ${theme.name}`}
                              onClick={() => handleDeleteTheme(theme.id)}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <PraxisTextInput
                      value={themePrompt}
                      onChange={setThemePrompt}
                      onEnter={() => void handleGenerateTheme()}
                      placeholder="Describe an AI theme mood (saved to your custom themes)..."
                      ariaLabel="AI theme prompt"
                    />
                  </div>
                  <PraxisButton
                    label={aiThemeBusy ? 'Generating...' : 'Generate AI Theme'}
                    variant="secondary"
                    icon={<Palette size={13} />}
                    isDisabled={!stats?.vault_open || aiThemeBusy}
                    onClick={() => void handleGenerateTheme()}
                  />
                  <PraxisButton
                    label="Save Current Visuals"
                    variant="ghost"
                    icon={<Save size={13} />}
                    onClick={() => {
                      const allThemes = [...BUILT_IN_THEMES, ...(preferences.customThemes ?? [])];
                      const active = allThemes.find((t) => t.id === preferences.activeThemeId) ?? BUILT_IN_THEMES[0];
                      const nextDef: CustomThemeDef = {
                        id: `snapshot-${Date.now()}`,
                        name: `${active.name} Snapshot`,
                        colorMode,
                        tokens: {
                          ...active.tokens,
                          ...(preferences.accentColor ? { accentPrimary: preferences.accentColor } : {}),
                          popupAlpha: preferences.popupAlpha,
                          popupBlur: preferences.popupBlur,
                        },
                        visualOptions: {
                          colorMode,
                          density: preferences.density,
                          atmosphereEnabled: preferences.atmosphereEnabled,
                          paletteSwatchShape: preferences.paletteSwatchShape,
                          expressiveSelectedShapes: [...preferences.expressiveSelectedShapes],
                          expressiveRandomizeTiming: preferences.expressiveRandomizeTiming,
                          expressiveAnimations: preferences.expressiveAnimations,
                          popupAlpha: preferences.popupAlpha,
                          popupBlur: preferences.popupBlur,
                        },
                      };
                      updatePreferences({
                        customThemes: [...(preferences.customThemes ?? []), nextDef],
                        activeThemeId: nextDef.id,
                      });
                      addToast(`Saved "${nextDef.name}" with current visual options`, 'success');
                    }}
                  />
                </div>
              </div>

              <div {...stylex.props(styles.card)}>
                <PraxisText size="xs" weight="semibold">
                  Interface &amp; Visual Options
                </PraxisText>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Platform Ergonomics
                  </PraxisText>
                  <PraxisSegmented<PraxisPlatform>
                    ariaLabel="Praxis Platform"
                    value={praxisPlatform}
                    onChange={setPraxisPlatform}
                    options={[
                      { value: 'desktop', label: 'Desktop' },
                      { value: 'web', label: 'Web' },
                      { value: 'mobile', label: 'Mobile' },
                    ]}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Color Mode
                  </PraxisText>
                  <PraxisSegmented<ColorMode>
                    ariaLabel="Color Mode"
                    value={colorMode}
                    onChange={(nextMode) => {
                      const allThemes = [...BUILT_IN_THEMES, ...(preferences.customThemes ?? [])];
                      const currentTheme = allThemes.find((t) => t.id === preferences.activeThemeId);
                      if (!currentTheme || currentTheme.colorMode !== nextMode) {
                        const fallback =
                          allThemes.find((t) => t.colorMode === nextMode) ??
                          (nextMode === 'light' ? BUILT_IN_THEMES[2] : BUILT_IN_THEMES[0]);
                        updatePreferences({ activeThemeId: fallback.id, accentColor: null });
                      }
                      setColorMode(nextMode);
                    }}
                    options={[
                      { value: 'dark', label: 'Dark' },
                      { value: 'light', label: 'Light' },
                    ]}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Inspector Palette Swatch Shape
                  </PraxisText>
                  <PraxisSegmented<PaletteSwatchShape>
                    ariaLabel="Inspector palette swatch shape"
                    value={preferences.paletteSwatchShape}
                    onChange={(value) => updatePreferences({ paletteSwatchShape: value })}
                    options={[
                      { value: 'pill', label: 'Pill' },
                      { value: 'circle', label: 'Circle' },
                      { value: 'rounded', label: 'Rounded' },
                      { value: 'expressive', label: 'Expressive' },
                    ]}
                  />
                </div>
                {preferences.paletteSwatchShape === 'expressive' && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      padding: 10,
                      borderRadius: 9,
                      border: `1px solid ${praxisVars.borderSubtle}`,
                      backgroundColor: praxisVars.surfacePanel,
                    }}
                  >
                    <div {...stylex.props(styles.rowItem)}>
                      <PraxisText size="xs" weight="semibold">
                        Material 3 Expressive Shapes ({preferences.expressiveSelectedShapes.length}/35)
                      </PraxisText>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        <PraxisButton
                          label="All 35"
                          variant="ghost"
                          onClick={() =>
                            updatePreferences({ expressiveSelectedShapes: [...ALL_MATERIAL_SHAPE_IDS] })
                          }
                        />
                        {(['geometric', 'scalloped', 'organic', 'pixel'] as const).map((cat) => (
                          <PraxisButton
                            key={cat}
                            label={cat[0].toUpperCase() + cat.slice(1)}
                            variant="ghost"
                            onClick={() =>
                              updatePreferences({
                                expressiveSelectedShapes: MATERIAL_EXPRESSIVE_SHAPES.filter(
                                  (s) => s.category === cat,
                                ).map((s) => s.id),
                              })
                            }
                          />
                        ))}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899'].map(
                        (hex, i) => {
                          const spec = pickExpressiveShape(
                            'preview-studio',
                            preferences.expressiveSelectedShapes,
                            preferences.expressiveRandomizeTiming === 'per_asset' ? 0 : i,
                          );
                          return (
                            <div
                              key={hex}
                              title={spec.label}
                              style={{
                                width: 32,
                                height: 32,
                                transition: preferences.expressiveAnimations
                                  ? 'transform 220ms cubic-bezier(0.2, 0.9, 0.3, 1.3)'
                                  : undefined,
                              }}
                            >
                              <svg width="32" height="32" viewBox="0 0 100 100" aria-hidden="true">
                                <path d={spec.path} fill={hex} stroke={praxisVars.borderStrong} strokeWidth="3" />
                              </svg>
                            </div>
                          );
                        },
                      )}
                    </div>

                    <div {...stylex.props(styles.rowItem)}>
                      <PraxisSegmented<ExpressiveRandomizeTiming>
                        ariaLabel="Expressive shape randomization timing"
                        value={preferences.expressiveRandomizeTiming}
                        onChange={(v) => updatePreferences({ expressiveRandomizeTiming: v })}
                        options={[
                          { value: 'per_swatch', label: 'Per Swatch' },
                          { value: 'per_asset', label: 'Per Asset' },
                          { value: 'on_hover', label: 'On Hover' },
                        ]}
                      />
                      <PraxisSwitch
                        label="Animate"
                        checked={preferences.expressiveAnimations}
                        onChange={(v) => updatePreferences({ expressiveAnimations: v })}
                      />
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(46px, 1fr))',
                        gap: 5,
                        maxHeight: 168,
                        overflowY: 'auto',
                      }}
                    >
                      {MATERIAL_EXPRESSIVE_SHAPES.map((spec) => {
                        const checked = preferences.expressiveSelectedShapes.includes(spec.id);
                        return (
                          <button
                            key={spec.id}
                            type="button"
                            title={spec.label}
                            aria-pressed={checked}
                            onClick={() => {
                              const cur = preferences.expressiveSelectedShapes;
                              let next: MaterialShapeId[];
                              if (checked) {
                                next = cur.length > 1 ? cur.filter((id) => id !== spec.id) : cur;
                              } else {
                                next = [...cur, spec.id];
                              }
                              updatePreferences({ expressiveSelectedShapes: next });
                            }}
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 2,
                              padding: 5,
                              borderRadius: 7,
                              cursor: 'pointer',
                              border: `1px solid ${checked ? praxisVars.accentPrimary : praxisVars.borderSubtle}`,
                              backgroundColor: checked ? praxisVars.accentSoft : praxisVars.surfaceInset,
                              color: checked ? praxisVars.accentPrimary : praxisVars.textMuted,
                            }}
                          >
                            <svg width="22" height="22" viewBox="0 0 100 100" aria-hidden="true">
                              <path d={spec.path} fill="currentColor" />
                            </svg>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Custom Accent Override
                  </PraxisText>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Popover
                      isOpen={accentPickerOpen}
                      onOpenChange={setAccentPickerOpen}
                      label="Pick custom accent color"
                      placement="below"
                      alignment="end"
                      content={
                        <ColorPicker
                          value={preferences.accentColor ?? '#479ef5'}
                          onChange={(hex) => updatePreferences({ accentColor: hex })}
                        />
                      }
                    >
                      <button
                        type="button"
                        aria-label="Open Praxis accent color picker"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '4px 9px',
                          borderRadius: 7,
                          cursor: 'pointer',
                          border: `1px solid ${praxisVars.borderSubtle}`,
                          backgroundColor: praxisVars.surfaceInset,
                          color: praxisVars.textPrimary,
                          fontSize: 11.5,
                        }}
                      >
                        <span
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: 4,
                            backgroundColor: preferences.accentColor ?? '#479ef5',
                            border: `1px solid ${praxisVars.borderStrong}`,
                          }}
                        />
                        <span>{preferences.accentColor ?? 'Theme Default'}</span>
                      </button>
                    </Popover>
                    <PraxisButton
                      label="Use Theme Accent"
                      variant="ghost"
                      onClick={() => updatePreferences({ accentColor: null })}
                    />
                  </div>
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Interface Density
                  </PraxisText>
                  <PraxisSegmented<DensityPreference>
                    ariaLabel="Interface density"
                    value={preferences.density}
                    onChange={(value) => updatePreferences({ density: value })}
                    options={[
                      { value: 'comfortable', label: 'Comfortable' },
                      { value: 'compact', label: 'Compact' },
                    ]}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Sidebar Tree Connector Lines
                  </PraxisText>
                  <PraxisSegmented<TreeLineStyle>
                    ariaLabel="Sidebar Tree Connector Style"
                    value={treeLineStyle}
                    onChange={setTreeLineStyle}
                    options={[
                      { value: 'classic', label: 'Classic' },
                      { value: 'clean', label: 'Clean' },
                      { value: 'none', label: 'None' },
                    ]}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    WebGL Atmosphere (dark mode)
                  </PraxisText>
                  <PraxisSwitch
                    label="WebGL Atmosphere"
                    checked={preferences.atmosphereEnabled}
                    onChange={(value) => updatePreferences({ atmosphereEnabled: value })}
                  />
                </div>
                <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                  <div style={{ width: 185 }}>
                    <PraxisSlider
                      label="Popup opacity"
                      min={35}
                      max={100}
                      step={1}
                      unit="%"
                      value={Math.round(preferences.popupAlpha * 100)}
                      onChange={(value) => updatePreferences({ popupAlpha: value / 100 })}
                    />
                  </div>
                  <div style={{ width: 185 }}>
                    <PraxisSlider
                      label="Popup blur"
                      min={0}
                      max={40}
                      step={1}
                      unit="px"
                      value={preferences.popupBlur}
                      onChange={(value) => updatePreferences({ popupBlur: value })}
                    />
                  </div>
                  {preferences.atmosphereEnabled && (
                    <div style={{ width: 185 }}>
                      <PraxisSlider
                        label="Atmosphere intensity"
                        min={0}
                        max={100}
                        step={1}
                        unit="%"
                        value={Math.round(preferences.atmosphereIntensity * 100)}
                        onChange={(value) => updatePreferences({ atmosphereIntensity: value / 100 })}
                      />
                    </div>
                  )}
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Image / URL hover previews
                  </PraxisText>
                  <PraxisSegmented<HoverPreviewMode>
                    ariaLabel="Hover preview mode"
                    value={preferences.hoverPreviewMode}
                    onChange={(value) => updatePreferences({ hoverPreviewMode: value })}
                    options={[
                      { value: 'off', label: 'Off' },
                      { value: 'near-card', label: 'Whole card' },
                      { value: 'anchored', label: 'Hotspot cell' },
                    ]}
                  />
                </div>
                {preferences.hoverPreviewMode === 'anchored' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <PraxisText size="xs" color="secondary">
                      Choose which thumbnail region triggers the side preview popup:
                    </PraxisText>
                    <div style={{ maxWidth: 220 }}>
                      <AnchorGrid
                        label="Hover preview trigger cell"
                        value={preferences.hoverPreviewAnchor}
                        onChange={(value: HoverPreviewAnchor) =>
                          updatePreferences({ hoverPreviewAnchor: value })
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'ai' && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
                <PraxisSegmented<'overview' | 'models' | 'providers' | 'tuning'>
                  ariaLabel="Search and AI sections"
                  value={searchAiSubTab}
                  onChange={setSearchAiSubTab}
                  options={[
                    { value: 'overview', label: t('settings.ai.overview') },
                    { value: 'models', label: t('settings.ai.models') },
                    { value: 'providers', label: t('settings.ai.providers') },
                    ...( __VVAULT_NIGHTLY__ && BrainTuningLab
                      ? [{ value: 'tuning' as const, label: t('settings.ai.tuning') }]
                      : [] ),
                  ]}
                />
              </div>

              {searchAiSubTab === 'overview' && (
                <div {...stylex.props(styles.card)}>
                  <div {...stylex.props(styles.rowItem)}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <PraxisText size="sm" weight="semibold">
                        Search & AI Asset Brain
                      </PraxisText>
                      {(() => {
                        const paused = Boolean(globalStatus?.pipeline_stages?.paused);
                        const summary = globalStatus?.telemetry?.summary;
                        const hasLocalPending =
                          globalStatus?.pipeline_stages?.stages.some(
                            (st) =>
                              st.pending > 0 &&
                              (st.stage !== 'cloud_vision' ||
                                globalStatus.pipeline_stages?.cloud_vision_mode === 'automatic'),
                          ) ?? false;
                        let label = 'Up to Date';
                        let variant: 'info' | 'success' | 'warning' | 'error' = 'success';
                        if (paused) {
                          label = 'Paused';
                          variant = 'warning';
                        } else if (globalStatus?.cloud_enrich?.running) {
                          const ce = globalStatus.cloud_enrich;
                          label =
                            ce.total_sheets > 0
                              ? `Running: cloud_vision (Sheet ${Math.min(ce.total_sheets, ce.sheets_sent)}/${ce.total_sheets})`
                              : 'Running: cloud_vision';
                          variant = 'info';
                        } else if (summary?.state === 'error') {
                          label = 'Error';
                          variant = 'error';
                        } else if (summary?.active || globalStatus?.index_state.running) {
                          label = summary?.active_stage
                            ? `Running: ${summary.active_stage}`
                            : 'Running';
                          variant = 'info';
                        } else if (summary?.wait_reason) {
                          label = `Waiting (${summary.wait_reason})`;
                          variant = 'warning';
                        } else if (hasLocalPending) {
                          label = 'Catching up';
                          variant = 'info';
                        }
                        return <PraxisBadge label={label} variant={variant} />;
                      })()}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {globalStatus?.telemetry?.summary?.state === 'error' && !globalStatus?.pipeline_stages?.paused && (
                        <PraxisButton
                          label="Recover"
                          variant="secondary"
                          isDisabled={!stats?.vault_open}
                          onClick={() => {
                            void vaultTransport
                              .dispatch('semantic.index_start', {})
                              .then(() => {
                                addToast('Recovery started for Asset Brain workers', 'info');
                                pollGlobalRef.current?.();
                              })
                              .catch((err) => addToast(String(err), 'error'));
                          }}
                        />
                      )}
                      <PraxisButton
                        label={globalStatus?.pipeline_stages?.paused ? 'Resume Brain' : 'Pause Brain'}
                        variant="secondary"
                        isDisabled={!stats?.vault_open}
                        onClick={() => {
                          const pausing = !globalStatus?.pipeline_stages?.paused;
                          void vaultTransport
                            .dispatch(pausing ? 'semantic.index_pause' : 'semantic.index_start', {})
                            .then(() => {
                              pollGlobalRef.current?.();
                              addToast(
                                pausing
                                  ? 'Asset Brain paused (persisted across restarts)'
                                  : 'Asset Brain resumed',
                                'info',
                              );
                            })
                            .catch((err) => addToast(String(err), 'error'));
                        }}
                      />
                      <div
                        title="Click: smart catch-up across missing/modified items only. Shift+Click: force clear local index caches and rebuild from scratch."
                        onClick={(e) => {
                          if (globalReindexBusy || !stats?.vault_open) return;
                          const force = e.shiftKey;
                          setGlobalReindexBusy(true);
                          void vaultTransport
                            .dispatch<{ enqueued_count?: number; brain_marked_pending?: number; brain_preserved_ready?: number }>('semantic.global_reindex', {
                              force,
                              include_visual_hashes: force,
                            })
                            .then((res) => {
                              pollGlobalRef.current?.();
                              addToast(
                                force
                                  ? `Force rebuild queued (${res.payload.brain_marked_pending ?? res.payload.enqueued_count ?? 0} stage tasks)`
                                  : `Smart catch-up started (${res.payload.brain_marked_pending ?? 0} pending, ${res.payload.brain_preserved_ready ?? 0} already ready)`,
                                'success',
                              );
                            })
                            .catch((err) => addToast(String(err), 'error'))
                            .finally(() => setGlobalReindexBusy(false));
                        }}
                      >
                        <PraxisButton
                          label={globalReindexBusy ? 'Starting...' : 'Global Reindex'}
                          variant="primary"
                          icon={<RefreshCw size={12} />}
                          isDisabled={!stats?.vault_open || globalReindexBusy}
                          onClick={() => {}}
                        />
                      </div>
                    </div>
                  </div>
                  <PraxisText size="xs" color="secondary">
                    Every engine tracks its own ready, pending, and failed state per file version. New or modified files queue automatically unless paused. Click Global Reindex to catch up only what changed; hold Shift+Click to rebuild from scratch. Vision Handoff runs automatically only when set to Automatic in Local Brain & OCR.
                  </PraxisText>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 8 }}>
                    {(globalStatus?.pipeline_stages?.stages ?? []).map((st) => {
                      const denom = Math.max(1, st.total - st.skipped);
                      const pct = Math.min(100, Math.round((st.ready / denom) * 100));
                      const isSelected = selectedFailedStage === st.stage;
                      const isManualCloud =
                        st.stage === 'cloud_vision' &&
                        globalStatus?.pipeline_stages?.cloud_vision_mode !== 'automatic';
                      const isPaused = Boolean(globalStatus?.pipeline_stages?.paused);
                      const pendingLabel =
                        st.pending > 0
                          ? isManualCloud
                            ? ` · ${st.pending} unenriched (manual)`
                            : isPaused
                              ? ` · ${st.pending} paused`
                              : ` · ${st.pending} pending`
                          : '';
                      return (
                        <PraxisSurface key={st.stage} variant="inset" padding="sm" noise={false}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <PraxisText size="xs" weight="semibold">{st.label}</PraxisText>
                                {isManualCloud && <PraxisBadge label="Manual" variant="neutral" />}
                              </div>
                              <PraxisText size="xs" color="secondary" tabularNums>{pct}%</PraxisText>
                            </div>
                            <div style={{ height: 5, borderRadius: 999, backgroundColor: praxisVars.surfaceElevated, overflow: 'hidden' }}>
                              <div
                                style={{
                                  height: '100%',
                                  width: `${pct}%`,
                                  backgroundColor: st.failed > 0 ? '#d97706' : praxisVars.accentPrimary,
                                  transition: 'width 200ms ease',
                                }}
                              />
                            </div>
                            <PraxisText size="xs" color="secondary" tabularNums>
                              {st.ready} / {st.total - st.skipped} ready
                              {pendingLabel}
                              {st.skipped > 0 ? ` · ${st.skipped} n/a` : ''}
                            </PraxisText>
                            {st.failed > 0 && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <PraxisButton
                                  label={isSelected ? `Hide ${st.failed} failed` : `${st.failed} failed`}
                                  variant="ghost"
                                  onClick={() => setSelectedFailedStage(isSelected ? null : st.stage)}
                                />
                                <PraxisButton
                                  label="Retry"
                                  variant="ghost"
                                  onClick={() => {
                                    void vaultTransport
                                      .dispatch<{ retried_count?: number }>('semantic.retry_failed', { stage: st.stage })
                                      .then((r) => addToast(`Retrying ${r.payload.retried_count ?? 0} failed ${st.label} item(s)`, 'info'))
                                      .catch((err) => addToast(String(err), 'error'));
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        </PraxisSurface>
                      );
                    })}
                  </div>
                  {globalFailed.length > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: `1px solid ${praxisVars.borderSubtle}`,
                        backgroundColor: praxisVars.surfacePanel,
                        maxHeight: 190,
                        overflowY: 'auto',
                      }}
                    >
                      <div {...stylex.props(styles.rowItem)}>
                        <PraxisText size="xs" weight="semibold">
                          Failed Items {selectedFailedStage ? `(${selectedFailedStage})` : '(all stages)'} · {globalFailed.length}
                        </PraxisText>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {selectedFailedStage && (
                            <PraxisButton
                              label="Show All"
                              variant="ghost"
                              onClick={() => setSelectedFailedStage(null)}
                            />
                          )}
                          <PraxisButton
                            label="Retry All Failed"
                            variant="secondary"
                            onClick={() => {
                              void vaultTransport
                                .dispatch<{ retried_count?: number }>('semantic.retry_failed', {
                                  stage: selectedFailedStage ?? undefined,
                                })
                                .then((r) => addToast(`Queued ${r.payload.retried_count ?? 0} failed item(s) for retry`, 'success'))
                                .catch((err) => addToast(String(err), 'error'));
                            }}
                          />
                        </div>
                      </div>
                      {globalFailed.map((it, idx) => (
                        <PraxisText key={`${it.entry_id}-${it.stage ?? idx}`} type="code" size="xs" color="secondary">
                          [{it.stage ?? 'semantic'}] #{it.entry_id} {it.title ?? it.filename ?? 'Untitled'} ({it.attempts}x): {it.last_error ?? 'unknown error'}
                        </PraxisText>
                      ))}
                    </div>
                  )}
                  {__VVAULT_NIGHTLY__ && BrainLiveDiagnostics && (
                    <React.Suspense fallback={null}>
                      <BrainLiveDiagnostics
                        telemetry={globalStatus?.telemetry}
                        vaultName={vaultInfo?.vault_name ?? null}
                        stages={globalStatus?.pipeline_stages?.stages}
                        onRefresh={() => pollGlobalRef.current?.()}
                        onWake={() => {
                          void vaultTransport
                            .dispatch('semantic.index_start', {})
                            .then(() => {
                              pollGlobalRef.current?.();
                              addToast('Woke Asset Brain workers', 'info');
                            })
                            .catch((err) => addToast(String(err), 'error'));
                        }}
                        onCopied={(msg) => addToast(msg, 'info')}
                      />
                    </React.Suspense>
                  )}
                </div>
              )}

              {searchAiSubTab === 'models' && <LocalBrainPanel active={open} section="all" />}
              {searchAiSubTab === 'providers' && (
                <PraxisSurface variant="inset" padding="sm" noise={false}>
                  <AiSettingsPanel active={open} />
                </PraxisSurface>
              )}
              {searchAiSubTab === 'tuning' && __VVAULT_NIGHTLY__ && BrainTuningLab && (
                <React.Suspense fallback={null}>
                  <BrainTuningLab active={open} />
                </React.Suspense>
              )}
            </>
          )}

          {tab === 'shortcuts' && (
            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <ShortcutSettings />
            </PraxisSurface>
          )}

          {tab === 'workspace' && (
            <>
              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" weight="semibold">
                    AWE Docking Layouts
                  </PraxisText>
                  <PraxisButton
                    label="Reset Default Layout"
                    variant="ghost"
                    icon={<RotateCcw size={12} />}
                    onClick={() => {
                      resetWorkspaceLayout();
                      addToast('Reset workspace to default 3-pane layout', 'info');
                    }}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    AWE Dock Visualizer
                  </PraxisText>
                  <PraxisSelect<DomVisualizerId>
                    size="sm"
                    ariaLabel="AWE Dock Visualizer"
                    value={aweVisualizer}
                    onChange={setAweVisualizer}
                    options={[
                      { value: 'awe.viz.edge-line', label: 'Edge Line' },
                      { value: 'awe.viz.seam-bands', label: 'Seam Bands' },
                      { value: 'awe.viz.compass-dock', label: 'Compass Dock' },
                      { value: 'awe.viz.flex-split', label: 'Flex Split' },
                    ]}
                  />
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <div style={{ flex: 1 }}>
                    <PraxisTextInput
                      value={layoutName}
                      onChange={setLayoutName}
                      onEnter={handleSaveLayout}
                      placeholder="Layout preset name..."
                      ariaLabel="Workspace layout name"
                    />
                  </div>
                  <PraxisButton
                    label="Save Layout"
                    variant="primary"
                    icon={<Save size={13} />}
                    onClick={handleSaveLayout}
                  />
                </div>
                {savedLayouts.map((item) => (
                  <div key={item.id} {...stylex.props(styles.savedRow)}>
                    <div style={{ minWidth: 0 }}>
                      <PraxisText size="xs" weight="semibold" maxLines={1}>
                        {item.name}
                      </PraxisText>
                      <PraxisText size="xs" color="secondary">
                        Saved {new Date(item.savedAt).toLocaleString()}
                      </PraxisText>
                    </div>
                    <div {...stylex.props(sharedStyles.rowCompact)}>
                      <PraxisButton
                        label="Load"
                        variant="secondary"
                        onClick={() => {
                          if (loadSavedLayout(item.doc)) {
                            addToast(`Loaded layout "${item.name}"`, 'success');
                          }
                        }}
                      />
                      <PraxisIconButton
                        size="sm"
                        variant="ghost"
                        icon={<Trash2 size={12} />}
                        ariaLabel={`Delete layout ${item.name}`}
                        onClick={() => setSavedLayouts(deleteSavedLayout(item.id))}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div {...stylex.props(styles.card)}>
                <PraxisText size="xs" weight="semibold">
                  Git-Friendly Snapshots (JSONL &amp; RDF/Turtle)
                </PraxisText>
                <div {...stylex.props(sharedStyles.rowWrap)}>
                  <PraxisButton
                    label="Export JSONL"
                    variant="primary"
                    icon={<Download size={13} />}
                    isDisabled={!stats?.vault_open}
                    onClick={() => void exportSnapshot('jsonl')}
                  />
                  <PraxisButton
                    label="Export Turtle (.ttl)"
                    variant="secondary"
                    icon={<Download size={13} />}
                    isDisabled={!stats?.vault_open}
                    onClick={() => void exportSnapshot('turtle')}
                  />
                  <PraxisButton
                    label="Check Diff"
                    variant="ghost"
                    icon={<GitCompare size={13} />}
                    isDisabled={!stats?.vault_open}
                    onClick={() => void handleCheckDiff()}
                  />
                </div>
                {diff && (
                  <div {...stylex.props(sharedStyles.rowWrap)}>
                    <PraxisBadge
                      label={diff.snapshot_exists ? 'Snapshot Found' : 'No Snapshot Yet'}
                      variant={diff.snapshot_exists ? 'info' : 'neutral'}
                    />
                    {diff.snapshot_exists && (
                      <>
                        <PraxisBadge label={`+${diff.added} Added`} variant="success" />
                        <PraxisBadge label={`-${diff.removed} Removed`} variant="warning" />
                        <PraxisBadge label={`${diff.unchanged} Unchanged`} variant="neutral" />
                      </>
                    )}
                  </div>
                )}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      gap: 6,
                      alignItems: 'center',
                      flexWrap: 'wrap',
                    }}
                  >
                    <PraxisSegmented<'jsonl' | 'turtle'>
                      ariaLabel="Snapshot import format"
                      value={importFormat}
                      onChange={(value) => {
                        setImportFormat(value);
                        setImportPreview(null);
                        setReplaceAcknowledged(false);
                      }}
                      options={[
                        { value: 'jsonl', label: 'JSONL' },
                        { value: 'turtle', label: 'TTL' },
                      ]}
                    />
                    <div style={{ flex: 1, minWidth: 190 }}>
                      <PraxisTextInput
                        value={importPath}
                        onChange={(value) => {
                          setImportPath(value);
                          setImportPreview(null);
                          setReplaceAcknowledged(false);
                        }}
                        placeholder="Path to vault.jsonl or vault.ttl..."
                        ariaLabel="Snapshot file path"
                      />
                    </div>
                    <PraxisSegmented<'merge' | 'replace'>
                      ariaLabel="Snapshot import mode"
                      value={importMode}
                      onChange={(value) => {
                        setImportMode(value);
                        setImportPreview(null);
                        setReplaceAcknowledged(false);
                      }}
                      options={[
                        { value: 'merge', label: 'Merge' },
                        { value: 'replace', label: 'Replace content' },
                      ]}
                    />
                    <PraxisButton
                      label="Preview"
                      variant="ghost"
                      icon={<GitCompare size={13} />}
                      isDisabled={!stats?.vault_open || !importPath.trim()}
                      onClick={() => void handleSnapshotPreview()}
                    />
                    <PraxisButton
                      label="Import"
                      variant="secondary"
                      icon={<Upload size={13} />}
                      isDisabled={
                        !stats?.vault_open ||
                        !importPath.trim() ||
                        (importMode === 'replace' && !replaceAcknowledged)
                      }
                      onClick={() => void handleSnapshotImport()}
                    />
                  </div>
                  {importMode === 'replace' && (
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={replaceAcknowledged}
                        onChange={(event) => setReplaceAcknowledged(event.target.checked)}
                      />
                      <PraxisText size="xs" color="secondary">
                        Replace removes vault content not present in this snapshot. Redacted
                        secrets stay local.
                      </PraxisText>
                    </label>
                  )}
                  {importPreview && (
                    <div {...stylex.props(sharedStyles.rowWrap)}>
                      <PraxisBadge
                        label={`Preview · ${importPreview.mode}`}
                        variant="info"
                      />
                      <PraxisBadge
                        label={`+${importPreview.added} added`}
                        variant="success"
                      />
                      <PraxisBadge
                        label={`-${importPreview.removed} removed`}
                        variant="warning"
                      />
                      <PraxisBadge
                        label={`${importPreview.unchanged} unchanged`}
                        variant="neutral"
                      />
                      <PraxisBadge
                        label={`${importPreview.records} records`}
                        variant="neutral"
                      />
                    </div>
                  )}
                </div>

                <div
                  style={{
                    height: 1,
                    backgroundColor: praxisVars.borderSubtle,
                    margin: '4px 0',
                  }}
                />
                <PraxisText size="xs" weight="semibold">
                  Optional Git / GitHub Sync
                </PraxisText>
                <div {...stylex.props(sharedStyles.rowWrap)}>
                  <div
                    style={{
                      flex: 1,
                      minWidth: 230,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <div style={{ flex: 1 }}>
                      <PraxisTextInput
                        value={gitSyncRepo}
                        onChange={(value) => {
                          setGitSyncRepo(value);
                          setGitSyncResult(null);
                        }}
                        placeholder="Path to local Git repository folder..."
                        ariaLabel="Git snapshot repository folder"
                      />
                    </div>
                    {vaultTransport.runtimeKind === 'tauri' && (
                      <PraxisIconButton
                        size="sm"
                        icon={<FolderOpen size={14} />}
                        ariaLabel="Browse for Git snapshot repository folder"
                        onClick={() => {
                          void vaultTransport
                            .pickDirectory('Choose Git snapshot repository folder')
                            .then((picked) => {
                              if (picked) {
                                setGitSyncRepo(picked);
                                setGitSyncResult(null);
                              }
                            });
                        }}
                      />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 230 }}>
                    <PraxisTextInput
                      value={gitSyncRemote}
                      onChange={(value) => {
                        setGitSyncRemote(value);
                        setGitSyncResult(null);
                      }}
                      placeholder="Optional remote URL (HTTPS or SSH)"
                      ariaLabel="Git snapshot remote URL"
                    />
                  </div>
                  <PraxisButton
                    label={gitSyncBusy ? 'Syncing...' : 'Git Sync'}
                    variant="secondary"
                    icon={<GitCompare size={13} />}
                    isDisabled={
                      !stats?.vault_open || !gitSyncRepo.trim() || gitSyncBusy
                    }
                    onClick={() => void handleGitSync()}
                  />
                </div>
                {gitSyncResult && (
                  <div {...stylex.props(sharedStyles.rowWrap)}>
                    <PraxisBadge
                      label={
                        gitSyncResult.committed
                          ? gitSyncResult.pushed
                            ? 'Committed & pushed'
                            : 'Committed locally'
                          : 'Up to date'
                      }
                      variant="success"
                    />
                    <PraxisBadge label={gitSyncResult.branch} variant="info" />
                    {gitSyncResult.commit_sha && (
                      <PraxisBadge
                        label={gitSyncResult.commit_sha.slice(0, 8)}
                        variant="neutral"
                      />
                    )}
                    {gitSyncResult.initialized && (
                      <PraxisBadge label="Repo initialized" variant="neutral" />
                    )}
                  </div>
                )}
                <PraxisText size="xs" color="secondary">
                  Writes only redacted vault.jsonl/vault.ttl, then commits and pushes with the
                  system Git credential manager or SSH agent. Visionary Vault never stores a PAT
                  and never force-pushes. Fresh folders get `git init`; existing clones keep their
                  history.
                </PraxisText>
              </div>

              <div {...stylex.props(styles.card)}>
                <PraxisText size="xs" weight="semibold">
                  Cloud Folder Snapshot Backups
                </PraxisText>
                <div {...stylex.props(sharedStyles.rowWrap)}>
                  <div
                    style={{
                      flex: 1,
                      minWidth: 230,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <div style={{ flex: 1 }}>
                      <PraxisTextInput
                        value={cloudFolder}
                        onChange={(value) => {
                          setCloudFolder(value);
                          setCloudResult(null);
                        }}
                        placeholder="Path to a OneDrive, Dropbox, Google Drive, iCloud, Box or synced folder..."
                        ariaLabel="Cloud snapshot backup folder"
                      />
                    </div>
                    {vaultTransport.runtimeKind === 'tauri' && (
                      <PraxisIconButton
                        size="sm"
                        icon={<FolderOpen size={14} />}
                        ariaLabel="Browse for cloud snapshot backup folder"
                        onClick={() => {
                          void vaultTransport
                            .pickDirectory('Choose cloud snapshot backup folder')
                            .then((picked) => {
                              if (picked) {
                                setCloudFolder(picked);
                                setCloudResult(null);
                              }
                            });
                        }}
                      />
                    )}
                  </div>
                  <PraxisButton
                    label={cloudBusy ? 'Writing snapshot...' : 'Back up to cloud folder'}
                    variant="secondary"
                    icon={<CloudUpload size={13} />}
                    isDisabled={!stats?.vault_open || !cloudFolder.trim() || cloudBusy}
                    onClick={() => void handleCloudBackup()}
                  />
                  <PraxisButton
                    label={cloudListing ? 'Refreshing...' : 'Refresh'}
                    variant="ghost"
                    icon={<RefreshCw size={13} />}
                    isDisabled={!stats?.vault_open || !cloudFolder.trim() || cloudListing}
                    onClick={() => void refreshCloudSnapshots()}
                  />
                </div>
                <PraxisText size="xs" color="secondary">
                  Writes redacted vault.jsonl, vault.ttl, and a SHA-256 manifest under
                  `VisionaryVault-Snapshots` in the selected folder. The sync client uploads them;
                  Visionary Vault cannot confirm when that upload finishes.
                </PraxisText>
                {cloudResult && (
                  <div {...stylex.props(sharedStyles.rowWrap)}>
                    <PraxisBadge label="Snapshot written" variant="success" />
                    <PraxisBadge label={cloudResult.provider_label} variant="info" />
                    <PraxisBadge
                      label={
                        cloudResult.transfer.upload_confirmed
                          ? 'Upload confirmed'
                          : 'Upload not confirmed by Visionary Vault'
                      }
                      variant={cloudResult.transfer.upload_confirmed ? 'success' : 'warning'}
                    />
                    <PraxisBadge
                      label={`${cloudResult.files.length} files · ${formatBytes(cloudResult.total_bytes)}`}
                      variant="neutral"
                    />
                  </div>
                )}
                {cloudResult && (
                  <PraxisText size="xs" color="secondary">
                    {cloudResult.transfer.message}
                  </PraxisText>
                )}
                {cloudBundles.length > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <PraxisText size="xs" weight="semibold">
                      Bundles in this folder ({cloudBundles.length})
                    </PraxisText>
                    {cloudBundles.slice(0, 8).map((bundle) => (
                      <div
                        key={bundle.bundle_dir}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          flexWrap: 'wrap',
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: `1px solid ${praxisVars.borderSubtle}`,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 2,
                            minWidth: 0,
                            flex: 1,
                          }}
                        >
                          <PraxisText size="xs" weight="semibold">
                            {bundle.vault_name} · {new Date(bundle.created_at).toLocaleString()}
                          </PraxisText>
                          <PraxisText size="xs" color="secondary">
                            {bundle.provider_label} · {formatBytes(bundle.total_bytes)} ·{' '}
                            {bundle.transfer.upload_confirmed
                              ? 'Upload confirmed'
                              : 'Sync client controls upload'}
                          </PraxisText>
                        </div>
                        <PraxisButton
                          label="Preview restore"
                          variant="ghost"
                          icon={<GitCompare size={13} />}
                          isDisabled={!stats?.vault_open}
                          onClick={() => void handleCloudBundlePreview(bundle)}
                        />
                      </div>
                    ))}
                  </div>
                )}
                {cloudFolder.trim() &&
                  !cloudListing &&
                  cloudBundles.length === 0 &&
                  !cloudResult && (
                    <PraxisText size="xs" color="secondary">
                      No Visionary Vault snapshot bundles found in this folder yet.
                    </PraxisText>
                  )}
              </div>
            </>
          )}

          {tab === 'language' && <LanguageSettingsPanel />}

          {tab === 'privacy' && <PrivacySettingsPanel />}

          {tab === 'labs' && (
            <>
              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <FlaskConical size={14} />
                    <PraxisText size="xs" weight="semibold">
                      Experimental Labs
                    </PraxisText>
                    <PraxisBadge label="Opt-in" variant="warning" />
                  </div>
                </div>
                <PraxisText size="xs" color="secondary">
                  Test upcoming engines and workflows before they become default. Changes apply
                  across all vaults in this channel.
                </PraxisText>
              </div>

              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <PraxisText size="xs" weight="semibold">
                      PSD Decoder Engine
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Compare the legacy PSD decoder against pure-Rust craft-psd from
                      storytold/craft-libs (PSD + PSB, read-only).
                    </PraxisText>
                  </div>
                  <PraxisSegmented<'legacy' | 'craft_psd'>
                    ariaLabel="PSD decoder engine"
                    value={preferences.labsPsdEngine}
                    options={[
                      { value: 'legacy', label: 'Legacy' },
                      { value: 'craft_psd', label: 'Craft PSD' },
                    ]}
                    onChange={(next) => {
                      updatePreferences({ labsPsdEngine: next });
                      void vaultTransport
                        .dispatch('settings.set', {
                          key: 'labs.config',
                          value: {
                            psd_engine: next,
                            canvas_mode: preferences.labsCanvasMode,
                          },
                        })
                        .then(() =>
                          addToast(
                            `PSD engine switched to ${next === 'craft_psd' ? 'Craft PSD' : 'Legacy'}`,
                            'success',
                          ),
                        )
                        .catch((err) =>
                          addToast(err instanceof Error ? err.message : String(err), 'error'),
                        );
                    }}
                  />
                </div>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" color="secondary">
                    Rebuild PSD/PSB thumbnails in the active vault to compare output side by side.
                  </PraxisText>
                  <PraxisButton
                    label={labsRebuildBusy ? 'Rebuilding...' : 'Rebuild PSD Thumbnails'}
                    variant="secondary"
                    isDisabled={labsRebuildBusy || !stats?.vault_open}
                    onClick={() => {
                      setLabsRebuildBusy(true);
                      void vaultTransport
                        .dispatch<{ regenerated?: number }>('entry.regen_thumbs', {
                          exts: ['psd', 'psb'],
                          entry_ids: [],
                        })
                        .then((res) =>
                          addToast(
                            `Rebuilt ${res?.payload?.regenerated ?? 0} PSD/PSB thumbnail(s)`,
                            'success',
                          ),
                        )
                        .catch((err) =>
                          addToast(err instanceof Error ? err.message : String(err), 'error'),
                        )
                        .finally(() => setLabsRebuildBusy(false));
                    }}
                  />
                </div>
              </div>

              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <PraxisText size="xs" weight="semibold">
                      Reference Canvas Mode
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Enables morphed full-app canvas mode, mini pop-out transparent window,
                      Always on Top / Top of Window, opacity, overlay-only floating refs,
                      click-through with 4-way recovery, grouping, notes, and shared markup.
                    </PraxisText>
                  </div>
                  <PraxisSwitch
                    label={preferences.labsCanvasMode ? 'Enabled' : 'Off'}
                    checked={preferences.labsCanvasMode}
                    onChange={(enabled) => {
                      updatePreferences({ labsCanvasMode: enabled });
                      void vaultTransport
                        .dispatch('settings.set', {
                          key: 'labs.config',
                          value: {
                            psd_engine: preferences.labsPsdEngine,
                            canvas_mode: enabled,
                          },
                        })
                        .then(() =>
                          addToast(
                            enabled
                              ? 'Reference Canvas Mode enabled in Labs'
                              : 'Reference Canvas Mode disabled',
                            'info',
                          ),
                        )
                        .catch((err) =>
                          addToast(err instanceof Error ? err.message : String(err), 'error'),
                        );
                    }}
                  />
                </div>
                <PraxisText size="xs" color="secondary">
                  Shortcuts: Alt+Shift+C (Morph Canvas), Alt+Shift+M (Mini Canvas),
                  Ctrl+Alt+Shift+T (Disable Click-Through recovery). Editable under Shortcuts.
                </PraxisText>
              </div>
            </>
          )}

          {tab === 'about' && (
            <>
              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <Download size={14} />
                    <PraxisText size="xs" weight="semibold">
                      App Updates
                    </PraxisText>
                    <PraxisBadge
                      label={
                        updateResult?.current_version ??
                        (__VVAULT_NIGHTLY__ ? `${__APP_VERSION__}-dev` : __APP_VERSION__)
                      }
                      variant="neutral"
                    />
                  </div>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    {__VVAULT_NIGHTLY__ && (
                      <PraxisSwitch
                        label="Include Pre-Releases"
                        checked={includePrerelease}
                        onChange={setIncludePrerelease}
                      />
                    )}
                    <PraxisButton
                      label="View Releases & Updates"
                      variant="ghost"
                      onClick={() => setTab('releases')}
                    />
                    <PraxisButton
                      label={updateBusy ? 'Checking...' : 'Check for Updates'}
                      variant="primary"
                      isDisabled={updateBusy}
                      onClick={() => {
                        setUpdateBusy(true);
                        void vaultTransport
                          .checkUpdate(includePrerelease)
                          .then((res) => {
                            setUpdateResult(res);
                            if (res.update_available) {
                              addToast(`Update ${res.latest_version} available`, 'success');
                            } else if (res.channel === 'ms_store') {
                              addToast('Updates managed by Microsoft Store', 'info');
                            } else {
                              addToast('You are on the latest available build', 'info');
                            }
                          })
                          .catch((err) =>
                            addToast(err instanceof Error ? err.message : String(err), 'error'),
                          )
                          .finally(() => setUpdateBusy(false));
                      }}
                    />
                  </div>
                </div>
                {updateResult && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: 10,
                      borderRadius: 8,
                      border: `1px solid ${praxisVars.borderSubtle}`,
                      backgroundColor: praxisVars.surfacePanel,
                    }}
                  >
                    <div {...stylex.props(styles.rowItem)}>
                      <PraxisText size="xs" weight="semibold">
                        {updateResult.channel === 'ms_store'
                          ? 'Microsoft Store Managed'
                          : updateResult.update_available
                            ? `New Build Available: ${updateResult.latest_version}`
                            : `Up to date (${updateResult.current_version})`}
                      </PraxisText>
                      {updateResult.channel === 'ms_store' && updateResult.update_url && (
                        <PraxisButton
                          label={t('settings.about.openStore')}
                          variant="secondary"
                          onClick={() => {
                            void vaultTransport
                              .openExternalUrl(updateResult.update_url as string)
                              .catch((err) => addToast(String(err), 'error'));
                          }}
                        />
                      )}
                      {updateResult.html_url && (
                        <PraxisButton
                          label={t('settings.about.viewGithub')}
                          variant="ghost"
                          onClick={() => {
                            void vaultTransport
                              .openExternalUrl(updateResult.html_url as string)
                              .catch((err) => addToast(String(err), 'error'));
                          }}
                        />
                      )}
                      {updateResult.update_available && updateResult.download_url && (
                        <PraxisButton
                          label={updateBusy ? 'Downloading...' : 'Download & Install'}
                          variant="primary"
                          isDisabled={updateBusy}
                          onClick={() => {
                            setUpdateBusy(true);
                            void vaultTransport
                              .downloadInstallUpdate(updateResult.download_url as string)
                              .then(() => addToast('Launched installer update', 'success'))
                              .catch((err) =>
                                addToast(err instanceof Error ? err.message : String(err), 'error'),
                              )
                              .finally(() => setUpdateBusy(false));
                          }}
                        />
                      )}
                    </div>
                    {updateResult.release_notes ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <PraxisText size="xs" weight="semibold">
                          Release Notes ({updateResult.tag_name ?? updateResult.latest_version})
                        </PraxisText>
                        <div
                          style={{
                            maxHeight: 210,
                            overflowY: 'auto',
                            padding: '8px 10px',
                            borderRadius: 7,
                            border: `1px solid ${praxisVars.borderSubtle}`,
                            backgroundColor: praxisVars.surfacePanel,
                            fontSize: 12,
                            lineHeight: 1.5,
                            color: praxisVars.textSecondary,
                          }}
                          dangerouslySetInnerHTML={{
                            __html: DOMPurify.sanitize(
                              String(marked.parse(updateResult.release_notes, { async: false })),
                            ),
                          }}
                        />
                      </div>
                    ) : (
                      <PraxisText size="xs" color="secondary">
                        No release notes attached to this build.
                      </PraxisText>
                    )}
                  </div>
                )}
              </div>

              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <FileWarning size={14} />
                    <PraxisText size="xs" weight="semibold">
                      {t('settings.about.logsTitle')}
                    </PraxisText>
                  </div>
                  <PraxisButton
                    label={t('settings.about.openLogs')}
                    variant="secondary"
                    isDisabled={vaultTransport.runtimeKind !== 'tauri'}
                    onClick={() => void vaultTransport.openCrashLog()}
                  />
                </div>
                <PraxisText size="xs" color="secondary">
                  Panics &amp; frontend errors log to the channel-scoped
                  <code>StudioEaZY.VisionaryVault\&lt;channel&gt;\logs\crash.log</code>.
                  Slow operations (&gt;250ms) and dispatcher stalls (&gt;5s) log to{' '}
                  <code>perf.log</code> in the same folder.
                </PraxisText>
                <PraxisText size="xs" color="secondary">
                  Visionary Vault {vaultTransport.runtimeKind} runtime · engine{' '}
                  {stats?.engine_version ?? '-'} · {preferences.density} density
                </PraxisText>
              </div>

              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)}>
                  <PraxisText size="xs" weight="semibold">
                    {t('settings.about.uninstallTitle')}
                  </PraxisText>
                  <PraxisBadge label="Handled in Uninstaller" variant="info" />
                </div>
                <PraxisText size="xs" color="secondary">
                  Vault folders, original media files, and backups are always kept safe on uninstall.
                  During uninstall on Windows, you will be asked if you also want to remove local
                  app data (<code>%LOCALAPPDATA%\vVault</code>).
                </PraxisText>
              </div>
            </>
          )}

          {tab === 'releases' && (
            <>
              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.rowItem)} style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <Download size={14} />
                    <PraxisText size="sm" weight="semibold">
                      Releases &amp; Offline Changelog
                    </PraxisText>
                    <PraxisBadge
                      label={
                        releasesFeed?.current_version ??
                        (__VVAULT_NIGHTLY__ ? `${__APP_VERSION__}-dev` : __APP_VERSION__)
                      }
                      variant="neutral"
                    />
                    {releasesFeed && (
                      <PraxisBadge
                        label={releasesFeed.offline_cached ? 'Offline Cached' : 'Online Synced'}
                        variant={releasesFeed.offline_cached ? 'warning' : 'success'}
                      />
                    )}
                  </div>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    {__VVAULT_NIGHTLY__ && (
                      <PraxisSwitch
                        label="Include Pre-Releases"
                        checked={includePrerelease}
                        onChange={(next) => {
                          setIncludePrerelease(next);
                          syncReleases(next, false);
                        }}
                      />
                    )}
                    <PraxisButton
                      label={releasesBusy ? 'Syncing...' : 'Sync Releases'}
                      variant="primary"
                      icon={<RefreshCw size={12} />}
                      isDisabled={releasesBusy}
                      onClick={() => syncReleases(includePrerelease, true)}
                    />
                  </div>
                </div>
                <PraxisText size="xs" color="secondary">
                  Syncs all published GitHub releases locally to <code>releases_cache.json</code> so
                  you can browse the full changelog offline anytime.
                  {releasesFeed?.synced_at
                    ? ` Last synced: ${new Date(releasesFeed.synced_at).toLocaleString()}.`
                    : ''}
                </PraxisText>
                {releasesFeed?.update_available && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid rgba(71,158,245,0.45)',
                      backgroundColor: 'rgba(71,158,245,0.12)',
                    }}
                  >
                    <PraxisText size="xs" weight="semibold">
                      Newer release available: {releasesFeed.latest_version}
                    </PraxisText>
                    <PraxisButton
                      label="Check / Install Update"
                      variant="primary"
                      onClick={() => {
                        setTab('about');
                        setUpdateBusy(true);
                        void vaultTransport
                          .checkUpdate(includePrerelease)
                          .then((res) => setUpdateResult(res))
                          .finally(() => setUpdateBusy(false));
                      }}
                    />
                  </div>
                )}
                {releasesError && (
                  <PraxisText size="xs" color="secondary">
                    {releasesError}
                  </PraxisText>
                )}
              </div>

              {releasesBusy && !releasesFeed && (
                <div {...stylex.props(styles.card)}>
                  <PraxisText size="xs" color="secondary">
                    Downloading release notes from GitHub...
                  </PraxisText>
                </div>
              )}

              {releasesFeed && releasesFeed.releases.length === 0 && (
                <div {...stylex.props(styles.card)}>
                  <PraxisText size="xs" color="secondary">
                    No matching releases synced yet.
                  </PraxisText>
                </div>
              )}

              {releasesFeed?.releases.map((rel) => {
                const isExpanded = expandedReleaseTag === rel.tag_name;
                const isCurrent =
                  rel.version === releasesFeed.current_version ||
                  rel.tag_name === `v${releasesFeed.current_version}`;
                const pubDate = rel.published_at
                  ? new Date(rel.published_at).toLocaleDateString()
                  : '';
                return (
                  <div
                    key={rel.tag_name}
                    {...stylex.props(styles.card)}
                    style={{ gap: isExpanded ? 10 : 0 }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedReleaseTag((cur) =>
                          cur === rel.tag_name ? null : rel.tag_name,
                        )
                      }
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        width: '100%',
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: 'pointer',
                        color: praxisVars.textPrimary,
                        textAlign: 'left',
                      }}
                    >
                      <div {...stylex.props(sharedStyles.rowCompact)} style={{ flexWrap: 'wrap' }}>
                        <PraxisText size="sm" weight="semibold">
                          {rel.name || rel.tag_name}
                        </PraxisText>
                        <PraxisBadge label={rel.tag_name} variant="neutral" />
                        {rel.prerelease && <PraxisBadge label="Pre-release" variant="warning" />}
                        {isCurrent && <PraxisBadge label="Installed" variant="success" />}
                      </div>
                      <PraxisText size="xs" color="secondary">
                        {pubDate} {isExpanded ? '▾' : '▸'}
                      </PraxisText>
                    </button>
                    {isExpanded && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {rel.body ? (
                          <div
                            style={{
                              maxHeight: 340,
                              overflowY: 'auto',
                              padding: '10px 12px',
                              borderRadius: 8,
                              border: `1px solid ${praxisVars.borderSubtle}`,
                              backgroundColor: praxisVars.surfacePanel,
                              fontSize: 12,
                              lineHeight: 1.55,
                              color: praxisVars.textSecondary,
                            }}
                            dangerouslySetInnerHTML={{
                              __html: DOMPurify.sanitize(
                                String(marked.parse(rel.body, { async: false })),
                              ),
                            }}
                          />
                        ) : (
                          <PraxisText size="xs" color="secondary">
                            No release notes attached.
                          </PraxisText>
                        )}
                        <div {...stylex.props(sharedStyles.rowCompact)}>
                          {rel.html_url && (
                            <PraxisButton
                              label={t('settings.about.viewGithub')}
                              variant="ghost"
                              onClick={() => {
                                void vaultTransport
                                  .openExternalUrl(rel.html_url)
                                  .catch((err) => addToast(String(err), 'error'));
                              }}
                            />
                          )}
                          {rel.download_url && (
                            <PraxisButton
                              label="Install This Build"
                              variant="secondary"
                              onClick={() => {
                                void vaultTransport
                                  .downloadInstallUpdate(rel.download_url as string)
                                  .then(() => addToast(`Launched installer for ${rel.tag_name}`, 'success'))
                                  .catch((err) =>
                                    addToast(err instanceof Error ? err.message : String(err), 'error'),
                                  );
                              }}
                            />
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </StudioDialog>
  );
};
