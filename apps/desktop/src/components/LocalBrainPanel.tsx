import React, { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import * as stylex from '@stylexjs/stylex';
import {
  Cpu,
  Download,
  Film,
  HardDrive,
  HelpCircle,
  Pause,
  Play,
  RefreshCw,
  ScanText,
  Trash2,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport } from '../transport';
import { useVaultStore } from '../store/vaultStore';

type RamPreset = 'ultra_light_4gb' | 'balanced_8gb';
type OcrEngineId = 'winrt' | 'paddleocr-onnx';
type VisionTier = 'fast_4x4' | 'detailed_2x2' | 'deep_1x1';

interface CloudEnrichPreview {
  entry_id: number;
  title: string;
  asset_type: string;
  summary: string;
  visible_text: string;
}

interface CloudEnrichProgress {
  total: number;
  totalSheets: number;
  enriched: number;
  sheetsSent: number;
  tokens: number;
  elapsedMs: number;
  feed: CloudEnrichPreview[];
  lastError: string | null;
}

interface ModelPackStatus {
  id: string;
  label: string;
  license: string;
  approx_mb: number;
  installed: boolean;
  bytes: number;
  present_files: string[];
  missing_files: string[];
}

interface CloudEnrichLastReportDto {
  finished_at?: string;
  total?: number;
  enriched?: number;
  failed?: number;
  sheets_sent?: number;
  tokens?: number;
  elapsed_ms?: number;
  stopped_by_user?: boolean;
  fatal_error?: string | null;
  failed_items?: Array<{ entry_id: number; title?: string; error?: string }>;
}

interface CloudEnrichLiveStatusDto {
  running: boolean;
  vault_dir?: string | null;
  total: number;
  total_sheets: number;
  enriched: number;
  failed?: number;
  sheets_sent: number;
  tokens: number;
  elapsed_ms: number;
  last_error?: string | null;
  feed?: CloudEnrichPreview[];
  failed_items?: Array<{ entry_id: number; title?: string; error?: string }>;
  last_report?: CloudEnrichLastReportDto | null;
}

interface FfmpegStatusDto {
  installed: boolean;
  source: 'system' | 'managed' | 'none';
  ffmpeg_path?: string | null;
  ffprobe_path?: string | null;
  managed_dir: string;
  in_user_path: boolean;
  downloading: boolean;
  bytes_done: number;
  bytes_total: number;
  last_error?: string | null;
}

interface SemanticModelStatusDto {
  models_dir: string;
  installed: boolean;
  total_bytes: number;
  packs: ModelPackStatus[];
  index_state: {
    running: boolean;
    paused: boolean;
    pending: number;
    done: number;
    failed: number;
    total_embeddings: number;
  };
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
  cloud_enrich?: CloudEnrichLiveStatusDto;
  ffmpeg?: FfmpegStatusDto;
  ram_preset: string;
  ocr_engine: string;
}

const styles = stylex.create({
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
  rowBetween: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    flexWrap: 'wrap',
  },
  rowCompact: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  packRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    flexWrap: 'wrap',
    padding: '8px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
  },
  statGrid: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap',
  },
});

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb.toFixed(1)} MB`;
}

export const LocalBrainPanel: React.FC<{ active: boolean; section?: 'all' | 'models' | 'handoff' }> = ({
  active,
  section = 'all',
}) => {
  const showModels = section === 'all' || section === 'models';
  const showHandoff = section === 'all' || section === 'handoff';
  const vaultOpen = useVaultStore((s) => Boolean(s.stats?.vault_open));
  const vaultKind = useVaultStore((s) => s.vaultInfo?.vault_kind ?? 'standard');
  const addToast = useVaultStore((s) => s.addToast);

  const [status, setStatus] = useState<SemanticModelStatusDto | null>(null);
  const [busyPack, setBusyPack] = useState<string | null>(null);
  const [indexBusy, setIndexBusy] = useState(false);
  const [clearHashes, setClearHashes] = useState(true);
  const [autoIndex, setAutoIndex] = useState(true);
  const [cloudMaxImages, setCloudMaxImages] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('vvault.cloudVisionMaxImages'));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 50000) return Math.round(saved);
    } catch {
      // ignore storage errors
    }
    return 1000;
  });
  const [cloudMaxTokens, setCloudMaxTokens] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('vvault.cloudVisionMaxTokens'));
      if (Number.isFinite(saved) && saved >= 500 && saved <= 50000000) return Math.round(saved);
    } catch {
      // ignore storage errors
    }
    return 5000000;
  });
  const [cloudTier, setCloudTier] = useState<VisionTier>(() => {
    try {
      const saved = localStorage.getItem('vvault.cloudVisionTier');
      if (saved === 'fast_4x4' || saved === 'detailed_2x2' || saved === 'deep_1x1') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'detailed_2x2';
  });
  const [cloudUpgradeLower, setCloudUpgradeLower] = useState<boolean>(() => {
    try {
      return localStorage.getItem('vvault.cloudVisionUpgradeLower') === 'true';
    } catch {
      return false;
    }
  });
  const [ffmpegBusy, setFfmpegBusy] = useState(false);
  const [cloudEstimate, setCloudEstimate] = useState<{
    candidate_count: number;
    sheet_count: number;
    grid: string;
    estimated_tokens: number;
    tokens_per_image_est: number;
    route?: { local: boolean; provider_id: string; provider_label: string; model: string } | null;
  } | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudProgress, setCloudProgress] = useState<CloudEnrichProgress | null>(null);
  const [hygieneConflicts, setHygieneConflicts] = useState<
    Array<{ entry_id: number; title: string; filename: string; rel_path: string; reason: string }>
  >([]);
  const [ramPreset, setRamPreset] = useState<RamPreset>('balanced_8gb');
  const [ocrEngine, setOcrEngine] = useState<OcrEngineId>('winrt');
  const [cloudMode, setCloudMode] = useState<'manual' | 'automatic'>('manual');
  const [cloudFailedItems, setCloudFailedItems] = useState<
    Array<{ entry_id: number; title: string | null; filename?: string | null; last_error: string | null; attempts: number }>
  >([]);
  const [cloudFailedOpen, setCloudFailedOpen] = useState(false);
  const [dlProgress, setDlProgress] = useState<{
    active: boolean;
    current_file: string;
    file_index: number;
    file_count: number;
    bytes_done: number;
    bytes_total: number;
  } | null>(null);
  const [failedOpen, setFailedOpen] = useState(false);
  const [failedItems, setFailedItems] = useState<{
    count: number;
    vault_db_path: string;
    items: Array<{ entry_id: number; title: string | null; last_error: string | null; attempts: number }>;
  } | null>(null);
  const activeVaultDir = useVaultStore((s) => s.vaultInfo?.vault_dir ?? null);

  useEffect(() => {
    if (!busyPack) {
      setDlProgress(null);
      return;
    }
    const timer = window.setInterval(() => {
      void vaultTransport
        .query<{
          active: boolean;
          current_file: string;
          file_index: number;
          file_count: number;
          bytes_done: number;
          bytes_total: number;
        }>('semantic.download_progress')
        .then((p) => {
          if (p.active) setDlProgress(p);
        })
        .catch(() => {});
    }, 450);
    return () => window.clearInterval(timer);
  }, [busyPack]);

  const loadFailedItems = async () => {
    if (!vaultOpen) return;
    try {
      const res = await vaultTransport.query<{
        count: number;
        vault_db_path: string;
        items: Array<{ entry_id: number; title: string | null; last_error: string | null; attempts: number }>;
      }>('semantic.failed_items', { limit: 100 });
      setFailedItems(res);
      setFailedOpen(true);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const refresh = useCallback(async () => {
    if (!vaultOpen) return;
    try {
      const res = await vaultTransport.query<SemanticModelStatusDto>('semantic.model_status');
      setStatus(res);
      if (res.ram_preset === 'ultra_light_4gb' || res.ram_preset === 'balanced_8gb') {
        setRamPreset(res.ram_preset);
      }
      if (res.ocr_engine === 'winrt' || res.ocr_engine === 'paddleocr-onnx') {
        setOcrEngine(res.ocr_engine);
      }
      if (res.pipeline_stages?.cloud_vision_mode === 'automatic' || res.pipeline_stages?.cloud_vision_mode === 'manual') {
        setCloudMode(res.pipeline_stages.cloud_vision_mode);
      }
      if (res.cloud_enrich) {
        const ce = res.cloud_enrich;
        setCloudBusy(Boolean(ce.running));
        if (ce.running || ce.total > 0 || ce.enriched > 0 || ce.last_error) {
          setCloudProgress({
            total: ce.total ?? 0,
            totalSheets: ce.total_sheets ?? 0,
            enriched: ce.enriched ?? 0,
            sheetsSent: ce.sheets_sent ?? 0,
            tokens: ce.tokens ?? 0,
            elapsedMs: ce.elapsed_ms ?? 0,
            feed: Array.isArray(ce.feed) ? ce.feed.slice(0, 4) : [],
            lastError: ce.last_error ?? null,
          });
        }
      }
      // Hydrate persisted Vision Handoff preferences from vault settings when available.
      void vaultTransport
        .query<Record<string, unknown>>('vault.settings')
        .then((settings) => {
          const savedTier = settings?.cloud_vision_tier;
          if (savedTier === 'fast_4x4' || savedTier === 'detailed_2x2' || savedTier === 'deep_1x1') {
            setCloudTier(savedTier);
            try {
              localStorage.setItem('vvault.cloudVisionTier', savedTier);
            } catch {
              // ignore storage errors
            }
          }
          const savedMaxImages = Number(settings?.cloud_vision_max_images);
          if (Number.isFinite(savedMaxImages) && savedMaxImages >= 1 && savedMaxImages <= 50000) {
            const clamped = Math.round(savedMaxImages);
            setCloudMaxImages(clamped);
            try {
              localStorage.setItem('vvault.cloudVisionMaxImages', String(clamped));
            } catch {
              // ignore storage errors
            }
          }
          const savedMaxTokens = Number(settings?.cloud_vision_max_tokens);
          if (Number.isFinite(savedMaxTokens) && savedMaxTokens >= 500 && savedMaxTokens <= 50000000) {
            const clamped = Math.round(savedMaxTokens);
            setCloudMaxTokens(clamped);
            try {
              localStorage.setItem('vvault.cloudVisionMaxTokens', String(clamped));
            } catch {
              // ignore storage errors
            }
          }
          if (typeof settings?.cloud_vision_upgrade_lower === 'boolean') {
            setCloudUpgradeLower(settings.cloud_vision_upgrade_lower);
            try {
              localStorage.setItem('vvault.cloudVisionUpgradeLower', String(settings.cloud_vision_upgrade_lower));
            } catch {
              // ignore storage errors
            }
          }
        })
        .catch(() => {});
    } catch {
      // ignore if vault closed or offline web preview
    }
  }, [vaultOpen]);

  useEffect(() => {
    if (!active || !vaultOpen) return;
    void refresh();
  }, [active, vaultOpen, refresh]);

  // Real-time push subscription + fallback polling only while active work is running (zero idle cost).
  useEffect(() => {
    if (!active || !vaultOpen) return;
    let alive = true;
    let debounceTimer: number | null = null;
    let unlisten: (() => void) | null = null;

    if (vaultTransport.runtimeKind === 'tauri') {
      void listen('vvault://brain-status', () => {
        if (!alive || document.hidden) return;
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          void refresh();
        }, 250);
      }).then((fn) => {
        if (alive) {
          unlisten = fn;
        } else {
          fn();
        }
      });
    }

    const isRunning = Boolean(status?.index_state.running && !status?.index_state.paused);
    const cloudAuto = status?.pipeline_stages?.cloud_vision_mode === 'automatic';
    const hasPendingWork =
      (status?.pipeline?.heavy_thumbs_pending ?? 0) > 0 ||
      Boolean(
        status?.pipeline_stages?.stages.some(
          (st) =>
            st.pending > 0 &&
            !status?.pipeline_stages?.paused &&
            (st.stage !== 'cloud_vision' || cloudAuto),
        ),
      );
    const timer =
      isRunning || hasPendingWork || busyPack || cloudBusy || status?.cloud_enrich?.running || status?.ffmpeg?.downloading || ffmpegBusy
        ? window.setInterval(() => {
            if (!document.hidden) void refresh();
          }, 2500)
        : null;
    return () => {
      alive = false;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      unlisten?.();
      if (timer !== null) window.clearInterval(timer);
    };
  }, [
    active,
    vaultOpen,
    status?.index_state.running,
    status?.index_state.paused,
    status?.pipeline?.heavy_thumbs_pending,
    status?.pipeline_stages,
    status?.cloud_enrich?.running,
    status?.ffmpeg?.downloading,
    busyPack,
    cloudBusy,
    ffmpegBusy,
    refresh,
  ]);

  const handleDownloadPack = async (packId: string) => {
    setBusyPack(packId);
    try {
      const out = await vaultTransport.dispatch<{ status?: SemanticModelStatusDto }>(
        'semantic.download_model',
        { pack_id: packId },
      );
      if (out.payload.status) {
        setStatus(out.payload.status);
      } else {
        await refresh();
      }
      addToast(`Downloaded & SHA-256 verified ${packId}`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyPack(null);
    }
  };

  const handleRemovePack = async (packId: string) => {
    setBusyPack(packId);
    try {
      const out = await vaultTransport.dispatch<{ status?: SemanticModelStatusDto }>(
        'semantic.remove_model',
        { pack_id: packId },
      );
      if (out.payload.status) {
        setStatus(out.payload.status);
      } else {
        await refresh();
      }
      addToast(`Removed model pack ${packId}`, 'info');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyPack(null);
    }
  };

  const handleStartIndex = async () => {
    setIndexBusy(true);
    try {
      const out = await vaultTransport.dispatch<{
        enqueued_count?: number;
        status?: SemanticModelStatusDto;
      }>('semantic.index_start', {
        batch_size: ramPreset === 'ultra_light_4gb' ? 16 : 32,
        ram_preset: ramPreset,
      });
      if (out.payload.status) setStatus(out.payload.status);
      addToast(`Queued ${out.payload.enqueued_count ?? 0} asset(s) for local semantic indexing`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIndexBusy(false);
    }
  };

  const handlePauseIndex = async () => {
    setIndexBusy(true);
    try {
      const out = await vaultTransport.dispatch<{ status?: SemanticModelStatusDto }>(
        'semantic.index_pause',
        {},
      );
      if (out.payload.status) setStatus(out.payload.status);
      addToast('Paused semantic indexing', 'info');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIndexBusy(false);
    }
  };

  const handleSaveSetting = async (key: string, value: string | boolean) => {
    if (!vaultOpen) return;
    try {
      await vaultTransport.dispatch('settings.set', {
        key,
        value,
      });
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleReindexAll = async () => {
    setIndexBusy(true);
    try {
      const out = await vaultTransport.dispatch<{
        enqueued_count?: number;
        status?: SemanticModelStatusDto;
      }>('semantic.reindex_all', { include_visual_hashes: clearHashes });
      if (out.payload.status) setStatus(out.payload.status);
      addToast(`Cleared old vectors and queued ${out.payload.enqueued_count ?? 0} asset(s)`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIndexBusy(false);
    }
  };

  const handleClearIndex = async () => {
    setIndexBusy(true);
    try {
      const out = await vaultTransport.dispatch<{
        embeddings_deleted?: number;
        queue_deleted?: number;
        visual_hashes_deleted?: number;
        status?: SemanticModelStatusDto;
      }>('semantic.clear_index', { include_visual_hashes: clearHashes });
      if (out.payload.status) setStatus(out.payload.status);
      addToast(
        `Deleted ${out.payload.embeddings_deleted ?? 0} vectors and ${out.payload.queue_deleted ?? 0} queue rows`,
        'info',
      );
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIndexBusy(false);
    }
  };

  useEffect(() => {
    if (!active || !vaultOpen || vaultKind !== 'gallery') {
      setHygieneConflicts([]);
      return;
    }
    void vaultTransport
      .query<Array<{ entry_id: number; title: string; filename: string; rel_path: string; reason: string }>>(
        'vault.gallery_hygiene_conflicts',
      )
      .then((list) => setHygieneConflicts(Array.isArray(list) ? list : []))
      .catch(() => setHygieneConflicts([]));
  }, [active, vaultOpen, vaultKind]);

  const handleResolveConflict = async (entryId: number, resolution: 'whitelist' | 'remove') => {
    try {
      await vaultTransport.dispatch('vault.resolve_gallery_conflict', {
        entry_id: entryId,
        resolution,
      });
      setHygieneConflicts((prev) => prev.filter((c) => c.entry_id !== entryId));
      addToast(
        resolution === 'whitelist'
          ? 'Kept and whitelisted item in Gallery Vault'
          : 'Removed junk item from Gallery Vault',
        'success',
      );
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const persistCloudMaxImages = (val: number) => {
    const clamped = Math.max(1, Math.min(50000, Math.round(val) || 1000));
    setCloudMaxImages(clamped);
    try {
      localStorage.setItem('vvault.cloudVisionMaxImages', String(clamped));
    } catch {
      // ignore storage errors
    }
    void handleSaveSetting('cloud_vision_max_images', String(clamped));
  };

  const persistCloudMaxTokens = (val: number) => {
    const clamped = Math.max(500, Math.min(50000000, Math.round(val) || 5000000));
    setCloudMaxTokens(clamped);
    try {
      localStorage.setItem('vvault.cloudVisionMaxTokens', String(clamped));
    } catch {
      // ignore storage errors
    }
    void handleSaveSetting('cloud_vision_max_tokens', String(clamped));
  };

  const handleCloudEstimate = async () => {
    setCloudBusy(true);
    try {
      const res = await vaultTransport.query<{
        candidate_count: number;
        sheet_count: number;
        grid: string;
        estimated_tokens: number;
        tokens_per_image_est: number;
        route?: { local: boolean; provider_id: string; provider_label: string; model: string } | null;
      }>('ai.cloud_enrich_estimate', {
        max_images: Math.max(1, Math.min(50000, cloudMaxImages)),
        only_sparse: false,
        detail_tier: cloudTier,
        upgrade_lower_tier: cloudUpgradeLower,
      });
      setCloudEstimate(res);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleCloudEnrich = async () => {
    setCloudBusy(true);
    try {
      const out = await vaultTransport.dispatch<CloudEnrichLiveStatusDto>(
        'ai.cloud_enrich_start',
        {
          max_images: Math.max(1, Math.min(50000, cloudMaxImages)),
          max_tokens: Math.min(50000000, Math.max(500, cloudMaxTokens)),
          detail_tier: cloudTier,
          upgrade_lower_tier: cloudUpgradeLower,
        },
      );
      const ce = out.payload;
      if (ce) {
        setCloudProgress({
          total: ce.total ?? 0,
          totalSheets: ce.total_sheets ?? 0,
          enriched: ce.enriched ?? 0,
          sheetsSent: ce.sheets_sent ?? 0,
          tokens: ce.tokens ?? 0,
          elapsedMs: ce.elapsed_ms ?? 0,
          feed: Array.isArray(ce.feed) ? ce.feed.slice(0, 4) : [],
          lastError: ce.last_error ?? null,
        });
      }
      addToast('Vision Handoff started in background. You can close Settings anytime.', 'info');
      void refresh();
    } catch (err) {
      setCloudBusy(false);
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleCloudStop = async () => {
    try {
      await vaultTransport.dispatch('ai.cloud_enrich_stop', {});
      addToast('Stopping Vision Handoff after current sheet...', 'info');
      void refresh();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleInstallFfmpeg = async () => {
    setFfmpegBusy(true);
    try {
      addToast('Downloading FFmpeg essentials in background...', 'info');
      await vaultTransport.dispatch('semantic.ffmpeg_install', {});
      addToast('FFmpeg installed for video frame indexing.', 'success');
      void refresh();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setFfmpegBusy(false);
    }
  };

  const handleAddFfmpegToPath = async () => {
    try {
      const res = await vaultTransport.dispatch<{ added?: boolean }>('semantic.ffmpeg_add_to_path', {});
      addToast(
        res.payload.added
          ? 'Added managed FFmpeg folder to User PATH.'
          : 'Managed FFmpeg folder is already in User PATH.',
        'success',
      );
      void refresh();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleIndexVideoFrames = async () => {
    try {
      await vaultTransport.dispatch('semantic.reindex_video_frames', {});
      addToast('Video-only frame backfill started in background.', 'info');
      void refresh();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  return (
    <div {...stylex.props(styles.card)}>
      {showModels && (
      <>
      <div {...stylex.props(styles.rowBetween)}>
        <div {...stylex.props(styles.rowCompact)}>
          <Cpu size={14} />
          <PraxisText size="xs" weight="semibold">
            Local Semantic Brain
          </PraxisText>
          <PraxisBadge
            label={
              status?.index_state.running && !status.index_state.paused
                ? 'Indexing...'
                : status?.installed
                  ? 'Models Ready'
                  : 'Zero-Download Mode'
            }
            variant={
              status?.index_state.running && !status.index_state.paused
                ? 'info'
                : status?.installed
                  ? 'success'
                  : 'neutral'
            }
          />
        </div>
        <PraxisIconButton
          size="sm"
          variant="ghost"
          icon={<RefreshCw size={12} />}
          ariaLabel="Refresh local brain status"
          onClick={() => void refresh()}
        />
      </div>

      <PraxisText size="xs" color="secondary">
        Optional local ONNX packs download on demand into AppData. The ephemeral worker exits after
        idle timeout so zero RAM lingers.
      </PraxisText>

      {status?.pipeline && status.pipeline.total_entries > 0 && (() => {
        const total = Math.max(1, status.pipeline.total_entries);
        const embPct = Math.min(100, Math.round((status.index_state.total_embeddings / total) * 100));
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <PraxisText size="xs" color="secondary">
                Semantic progress: {status.index_state.total_embeddings} / {status.pipeline.total_entries} ({embPct}%)
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                Pending {status.index_state.pending} · Failed {status.index_state.failed}
              </PraxisText>
            </div>
            <div
              style={{
                height: 6,
                borderRadius: 999,
                backgroundColor: praxisVars.surfaceElevated,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${embPct}%`,
                  backgroundColor: praxisVars.accentPrimary,
                  transition: 'width 200ms ease',
                }}
              />
            </div>
          </div>
        );
      })()}

      <div {...stylex.props(styles.rowBetween)}>
        <div {...stylex.props(styles.rowCompact)}>
          <HardDrive size={13} />
          <PraxisText size="xs" color="secondary">
            Memory Preset
          </PraxisText>
        </div>
        <PraxisSegmented<RamPreset>
          ariaLabel="Semantic memory preset"
          value={ramPreset}
          onChange={(v) => {
            setRamPreset(v);
            void handleSaveSetting('semantic_ram_preset', v);
          }}
          options={[
            { value: 'ultra_light_4gb', label: '4 GB Ultra-Light' },
            { value: 'balanced_8gb', label: '8 GB+ Balanced' },
          ]}
        />
      </div>

      <div {...stylex.props(styles.rowBetween)}>
        <div {...stylex.props(styles.rowCompact)}>
          <ScanText size={13} />
          <PraxisText size="xs" color="secondary">
            OCR Engine (Sharp Source Images)
          </PraxisText>
        </div>
        <PraxisSegmented<OcrEngineId>
          ariaLabel="OCR engine"
          value={ocrEngine}
          onChange={(v) => {
            setOcrEngine(v);
            void handleSaveSetting('ocr_engine', v);
          }}
          options={[
            { value: 'winrt', label: 'WinRT (Built-in)' },
            { value: 'paddleocr-onnx', label: 'PaddleOCR ONNX' },
          ]}
        />
      </div>

      {(status?.packs ?? []).map((pack) => {
        const isBusy = busyPack === pack.id;
        return (
          <div key={pack.id} {...stylex.props(styles.packRow)}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div {...stylex.props(styles.rowCompact)}>
                <PraxisText size="xs" weight="semibold">
                  {pack.label}
                </PraxisText>
                <PraxisBadge label={pack.license} variant="neutral" />
                <PraxisBadge
                  label={pack.installed ? formatBytes(pack.bytes) : `~${pack.approx_mb} MB`}
                  variant={pack.installed ? 'success' : 'info'}
                />
              </div>
              <PraxisText size="xs" color="secondary">
                {pack.installed
                  ? `Installed (${pack.present_files.length} files)`
                  : pack.id.includes('siglip2')
                    ? `Missing ${pack.missing_files.length} file(s) (~405 MB disk; 4 GB mode loads 1 tower ~90-270 MB at a time)`
                    : `Missing ${pack.missing_files.length} file(s) (optional on Windows; WinRT OCR is built in)`}
              </PraxisText>
              {isBusy && dlProgress?.active && (
                <PraxisText type="code" size="xs" color="secondary">
                  Downloading {dlProgress.file_index}/{dlProgress.file_count}: {dlProgress.current_file} (
                  {(dlProgress.bytes_done / (1024 * 1024)).toFixed(1)}
                  {dlProgress.bytes_total > 0
                    ? ` / ${(dlProgress.bytes_total / (1024 * 1024)).toFixed(1)} MB`
                    : ' MB'}
                  )
                </PraxisText>
              )}
            </div>
            <div {...stylex.props(styles.rowCompact)}>
              {pack.installed ? (
                <PraxisButton
                  label={isBusy ? 'Removing...' : 'Remove'}
                  variant="ghost"
                  icon={<Trash2 size={12} />}
                  isDisabled={Boolean(busyPack)}
                  onClick={() => void handleRemovePack(pack.id)}
                />
              ) : (
                <PraxisButton
                  label={isBusy ? 'Downloading...' : 'Download'}
                  variant="secondary"
                  icon={<Download size={12} />}
                  isDisabled={!vaultOpen || Boolean(busyPack)}
                  onClick={() => void handleDownloadPack(pack.id)}
                />
              )}
            </div>
          </div>
        );
      })}

      <div {...stylex.props(styles.rowBetween)}>
        <div {...stylex.props(styles.statGrid)}>
          <PraxisBadge
            label={`Indexed: ${status?.index_state.total_embeddings ?? 0}`}
            variant="info"
          />
          <PraxisBadge label={`Done: ${status?.index_state.done ?? 0}`} variant="success" />
          <PraxisBadge label={`Pending: ${status?.index_state.pending ?? 0}`} variant="neutral" />
          {(status?.index_state.failed ?? 0) > 0 && (
            <PraxisButton
              label={`Failed: ${status?.index_state.failed ?? 0} (View)`}
              variant="ghost"
              onClick={() => void loadFailedItems()}
            />
          )}
        </div>
        <div {...stylex.props(styles.rowCompact)}>
          {status?.index_state.running && !status.index_state.paused ? (
            <PraxisButton
              label="Pause Indexing"
              variant="secondary"
              icon={<Pause size={12} />}
              isDisabled={!vaultOpen || indexBusy}
              onClick={() => void handlePauseIndex()}
            />
          ) : (
            <PraxisButton
              label="Start Indexing"
              variant="primary"
              icon={<Play size={12} />}
              isDisabled={!vaultOpen || indexBusy}
              onClick={() => void handleStartIndex()}
            />
          )}
          <PraxisButton
            label="Re-index All"
            variant="secondary"
            icon={<RefreshCw size={12} />}
            isDisabled={!vaultOpen || indexBusy}
            onClick={() => void handleReindexAll()}
          />
          <PraxisButton
            label="Delete Index Data"
            variant="ghost"
            icon={<Trash2 size={12} />}
            isDisabled={!vaultOpen || indexBusy}
            onClick={() => void handleClearIndex()}
          />
        </div>
      </div>

      <div {...stylex.props(styles.rowBetween)}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={autoIndex}
            onChange={(e) => {
              setAutoIndex(e.target.checked);
              void handleSaveSetting('semantic_auto_index', e.target.checked);
            }}
          />
          <PraxisText size="xs" color="secondary">
            Auto-index when models are ready and files change
          </PraxisText>
        </label>
        <label
          title="PDQ (Perceptual Difference Quantization) is an offline visual fingerprint used for Find Visually Similar and duplicate-image matching. Keeping this checked clears and rebuilds those fingerprints from scratch when you clear or re-index."
          style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'help' }}
        >
          <input
            type="checkbox"
            checked={clearHashes}
            onChange={(e) => setClearHashes(e.target.checked)}
          />
          <PraxisText size="xs" color="secondary">
            Include visual PDQ hashes when clearing/re-indexing
          </PraxisText>
        </label>
      </div>

      <div {...stylex.props(styles.packRow)}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div {...stylex.props(styles.rowCompact)}>
            <Film size={13} />
            <PraxisText size="xs" weight="semibold">
              Video Frame Indexing &amp; FFmpeg
            </PraxisText>
            <PraxisBadge
              label={
                status?.ffmpeg?.downloading || ffmpegBusy
                  ? 'Installing...'
                  : status?.ffmpeg?.source === 'system'
                    ? 'System FFmpeg'
                    : status?.ffmpeg?.source === 'managed'
                      ? 'Managed FFmpeg'
                      : 'Not installed'
              }
              variant={
                status?.ffmpeg?.installed
                  ? 'success'
                  : status?.ffmpeg?.downloading || ffmpegBusy
                    ? 'info'
                    : 'warning'
              }
            />
          </div>
          <PraxisText size="xs" color="secondary">
            Fast-seeks videos to extract searchable keyframes without touching existing image embeddings, palettes, OCR, or Vision Handoff rows.
          </PraxisText>
          {status?.ffmpeg?.downloading && status.ffmpeg.bytes_total > 0 && (
            <PraxisText type="code" size="xs" color="secondary">
              Downloading FFmpeg: {formatBytes(status.ffmpeg.bytes_done)} / {formatBytes(status.ffmpeg.bytes_total)}
            </PraxisText>
          )}
          {status?.ffmpeg?.last_error && (
            <PraxisText size="xs" color="secondary">
              FFmpeg error: {status.ffmpeg.last_error}
            </PraxisText>
          )}
        </div>
        <div {...stylex.props(styles.rowCompact)}>
          {!status?.ffmpeg?.installed && (
            <PraxisButton
              label={status?.ffmpeg?.downloading || ffmpegBusy ? 'Installing...' : 'Install FFmpeg'}
              variant="secondary"
              icon={<Download size={12} />}
              isDisabled={Boolean(status?.ffmpeg?.downloading || ffmpegBusy)}
              onClick={() => void handleInstallFfmpeg()}
            />
          )}
          {status?.ffmpeg?.source === 'managed' && !status.ffmpeg.in_user_path && (
            <PraxisButton
              label="Add to User PATH"
              variant="ghost"
              onClick={() => void handleAddFfmpegToPath()}
            />
          )}
          <PraxisButton
            label="Index Video Frames"
            variant="secondary"
            icon={<Play size={12} />}
            isDisabled={!vaultOpen || !status?.ffmpeg?.installed}
            onClick={() => void handleIndexVideoFrames()}
          />
        </div>
      </div>

      </>
      )}

      {showHandoff && (() => {
        const cvStage = status?.pipeline_stages?.stages.find((st) => st.stage === 'cloud_vision');
        const cvTotal = cvStage ? Math.max(0, cvStage.total - cvStage.skipped) : (status?.pipeline?.total_entries ?? 0);
        const cvReady = cvStage?.ready ?? (status?.pipeline?.cloud_ai_done ?? 0);
        const cvPending = cvStage?.pending ?? Math.max(0, cvTotal - cvReady);
        const cvFailed = cvStage?.failed ?? 0;
        const cvPct = cvTotal > 0 ? Math.min(100, Math.round((cvReady / cvTotal) * 100)) : 0;
        const brainPaused = Boolean(status?.pipeline_stages?.paused);
        const statusBadgeLabel = cloudBusy
          ? 'Running'
          : cloudMode === 'automatic' && brainPaused
            ? 'Paused'
            : cloudMode === 'automatic'
              ? 'Automatic'
              : 'Manual';
        const statusBadgeVariant = cloudBusy
          ? 'info'
          : cloudMode === 'automatic'
            ? 'warning'
            : 'neutral';
        const pendingLabel =
          cvPending > 0
            ? cloudMode !== 'automatic'
              ? `${cvPending.toLocaleString()} unenriched (manual)`
              : brainPaused
                ? `${cvPending.toLocaleString()} paused`
                : `${cvPending.toLocaleString()} pending`
            : 'All enriched';
        const chipStyle: React.CSSProperties = {
          padding: '2px 8px',
          borderRadius: 999,
          border: `1px solid ${praxisVars.borderSubtle}`,
          backgroundColor: praxisVars.surfacePanel,
          color: praxisVars.textSecondary,
          fontSize: 11,
          fontFamily: praxisVars.fontUi,
          cursor: 'pointer',
        };
        const inputStyle: React.CSSProperties = {
          width: '100%',
          boxSizing: 'border-box',
          padding: '5px 8px',
          borderRadius: 7,
          border: `1px solid ${praxisVars.borderSubtle}`,
          backgroundColor: praxisVars.surfacePanel,
          color: praxisVars.textPrimary,
          fontSize: 12,
          fontFamily: praxisVars.fontMono,
        };
        return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          padding: '13px 14px',
          borderRadius: 10,
          border: `1px solid ${praxisVars.borderSubtle}`,
          backgroundColor: praxisVars.surfacePanel,
        }}
      >
        {/* Header Row */}
        <div {...stylex.props(styles.rowBetween)}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <PraxisText size="sm" weight="semibold">
              Vision Handoff
            </PraxisText>
            <PraxisBadge label={statusBadgeLabel} variant={statusBadgeVariant} />
            <span
              title="Packs cached thumbnails into 1024x1024 contact sheets using your configured Vision route. Ready entries are tracked by file version in the Asset Brain and never re-sent unless modified, cleared, or explicitly upgraded from a lower tier."
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                color: praxisVars.textSecondary,
                cursor: 'help',
              }}
            >
              <HelpCircle size={13} />
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {cloudEstimate?.route && (
              <PraxisBadge
                label={
                  cloudEstimate.route.local
                    ? `Local: ${cloudEstimate.route.model}`
                    : `Cloud: ${cloudEstimate.route.provider_label}`
                }
                variant={cloudEstimate.route.local ? 'success' : 'info'}
              />
            )}
            <PraxisBadge
              label={
                cloudTier === 'deep_1x1'
                  ? '~700 tok/img'
                  : cloudTier === 'detailed_2x2'
                    ? '~260 tok/img'
                    : '~70 tok/img'
              }
              variant="neutral"
            />
          </div>
        </div>

        {/* Progress Row */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ height: 6, borderRadius: 999, backgroundColor: praxisVars.surfaceElevated, overflow: 'hidden' }}>
            <div
              style={{
                height: '100%',
                width: `${cvPct}%`,
                backgroundColor: cvFailed > 0 ? '#d97706' : praxisVars.accentPrimary,
                transition: 'width 200ms ease',
              }}
            />
          </div>
          <div {...stylex.props(styles.rowBetween)}>
            <PraxisText size="xs" color="secondary" tabularNums>
              {cvReady.toLocaleString()} / {cvTotal.toLocaleString()} ready ({cvPct}%)
            </PraxisText>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <PraxisText size="xs" color="secondary" tabularNums>
                {pendingLabel}
                {cvFailed > 0 ? ` · ${cvFailed} failed` : ''}
              </PraxisText>
              {cvFailed > 0 && (
                <>
                  <PraxisButton
                    label={cloudFailedOpen ? 'Hide Failed' : 'Failed'}
                    variant="ghost"
                    onClick={() => {
                      if (cloudFailedOpen) {
                        setCloudFailedOpen(false);
                        return;
                      }
                      void vaultTransport
                        .query<{ items: typeof cloudFailedItems }>('semantic.stage_failed_items', {
                          stage: 'cloud_vision',
                          limit: 50,
                        })
                        .then((res) => {
                          setCloudFailedItems(res.items ?? []);
                          setCloudFailedOpen(true);
                        })
                        .catch((err) => addToast(String(err), 'error'));
                    }}
                  />
                  <PraxisButton
                    label="Retry"
                    variant="ghost"
                    onClick={() => {
                      void vaultTransport
                        .dispatch<{ retried_count?: number }>('semantic.retry_failed', { stage: 'cloud_vision' })
                        .then((res) => {
                          void refresh();
                          addToast(`Queued ${res.payload.retried_count ?? 0} failed Vision item(s)`, 'info');
                        })
                        .catch((err) => addToast(String(err), 'error'));
                    }}
                  />
                </>
              )}
            </div>
          </div>
        </div>

        {cloudFailedOpen && cloudFailedItems.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              padding: 8,
              borderRadius: 7,
              border: `1px solid ${praxisVars.borderSubtle}`,
              backgroundColor: praxisVars.surfaceInset,
              maxHeight: 140,
              overflowY: 'auto',
            }}
          >
            {cloudFailedItems.map((it) => (
              <PraxisText key={it.entry_id} type="code" size="xs" color="secondary">
                #{it.entry_id} {it.title ?? it.filename ?? 'Untitled'} ({it.attempts}x): {it.last_error ?? 'unknown error'}
              </PraxisText>
            ))}
          </div>
        )}

        {/* Aligned 2-Row Controls Grid */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            paddingTop: 10,
            borderTop: `1px solid ${praxisVars.borderSubtle}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <PraxisText size="xs" weight="semibold">Execution Mode</PraxisText>
              <PraxisText size="xs" color="secondary">Only Automatic spends tokens in background</PraxisText>
            </div>
            <PraxisSegmented<'manual' | 'automatic'>
              ariaLabel="Batch Vision Handoff mode"
              value={cloudMode}
              onChange={(mode) => {
                setCloudMode(mode);
                void handleSaveSetting('cloud_vision_mode', mode).then(() => void refresh());
                addToast(
                  mode === 'automatic'
                    ? 'Vision Handoff set to Automatic (only new/modified pending items use tokens)'
                    : 'Vision Handoff set to Manual',
                  'info',
                );
              }}
              options={[
                { value: 'manual', label: 'Manual' },
                { value: 'automatic', label: 'Automatic' },
              ]}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <PraxisText size="xs" weight="semibold">Detail Tier</PraxisText>
              <PraxisText size="xs" color="secondary">Grid layout per 1024x1024 contact sheet</PraxisText>
            </div>
            <PraxisSegmented<VisionTier>
              ariaLabel="Vision enrichment detail tier"
              value={cloudTier}
              onChange={(value) => {
                setCloudTier(value);
                try {
                  localStorage.setItem('vvault.cloudVisionTier', value);
                } catch {
                  // ignore storage errors
                }
                void handleSaveSetting('cloud_vision_tier', value);
                setCloudEstimate(null);
              }}
              options={[
                { value: 'fast_4x4', label: '4x4 Fast' },
                { value: 'detailed_2x2', label: '2x2 Detailed' },
                { value: 'deep_1x1', label: '1x1 Deep' },
              ]}
            />
          </div>
        </div>

        {/* Budget & Scope Strip */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 12,
            padding: '10px 12px',
            borderRadius: 8,
            border: `1px solid ${praxisVars.borderSubtle}`,
            backgroundColor: praxisVars.surfaceInset,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <PraxisText size="xs" color="secondary">Max Images</PraxisText>
            <input
              type="number"
              min={1}
              max={50000}
              value={cloudMaxImages}
              onChange={(e) => persistCloudMaxImages(Number(e.target.value))}
              style={inputStyle}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              {[
                { label: '64', val: 64 },
                { label: '256', val: 256 },
                { label: '1k', val: 1000 },
                { label: 'All', val: 50000 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => persistCloudMaxImages(p.val)}
                  style={{
                    ...chipStyle,
                    borderColor: cloudMaxImages === p.val ? praxisVars.accentPrimary : praxisVars.borderSubtle,
                    color: cloudMaxImages === p.val ? praxisVars.accentPrimary : praxisVars.textSecondary,
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <PraxisText size="xs" color="secondary">Token Cap</PraxisText>
            <input
              type="number"
              min={500}
              max={50000000}
              step={10000}
              value={cloudMaxTokens}
              onChange={(e) => persistCloudMaxTokens(Number(e.target.value))}
              style={inputStyle}
            />
            <label
              title="Re-runs Vision Handoff on assets previously enriched at a lower-detail grid (such as 4x4 Fast) so they get sharper text and object detail at your currently selected tier. Assets already enriched at this tier or higher are skipped."
              style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'help', marginTop: 2 }}
            >
              <input
                type="checkbox"
                checked={cloudUpgradeLower}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setCloudUpgradeLower(checked);
                  try {
                    localStorage.setItem('vvault.cloudVisionUpgradeLower', String(checked));
                  } catch {
                    // ignore storage errors
                  }
                  void handleSaveSetting('cloud_vision_upgrade_lower', checked);
                  setCloudEstimate(null);
                }}
              />
              <PraxisText size="xs" color="secondary">
                Upgrade lower-tier rows
              </PraxisText>
            </label>
          </div>
        </div>

        {/* Action Footer */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <PraxisText size="xs" color="secondary" tabularNums>
            {cloudEstimate
              ? `${cloudEstimate.candidate_count.toLocaleString()} assets · ${cloudEstimate.sheet_count.toLocaleString()} sheets · ~${cloudEstimate.estimated_tokens.toLocaleString()} tok`
              : 'Click Estimate to preview sheet count & token budget.'}
          </PraxisText>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <PraxisButton
              label={cloudBusy ? 'Working...' : 'Estimate'}
              variant="secondary"
              isDisabled={!vaultOpen || cloudBusy}
              onClick={() => void handleCloudEstimate()}
            />
            {cloudBusy || status?.cloud_enrich?.running ? (
              <PraxisButton
                label="Stop"
                variant="secondary"
                icon={<Pause size={12} />}
                onClick={() => void handleCloudStop()}
              />
            ) : (
              <PraxisButton
                label="Run Now"
                variant="primary"
                isDisabled={!vaultOpen || (cloudEstimate !== null && cloudEstimate.candidate_count === 0)}
                onClick={() => void handleCloudEnrich()}
              />
            )}
          </div>
        </div>
        {cloudProgress && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              padding: 8,
              borderRadius: 7,
              border: `1px solid ${praxisVars.borderSubtle}`,
              backgroundColor: praxisVars.surfaceInset,
            }}
          >
            <div
              style={{
                height: 6,
                borderRadius: 999,
                backgroundColor: praxisVars.surfaceElevated,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${cloudProgress.total > 0 ? Math.min(100, (cloudProgress.enriched / cloudProgress.total) * 100) : 0}%`,
                  backgroundColor: praxisVars.accentPrimary,
                  transition: 'width 200ms ease',
                }}
              />
            </div>
            <PraxisText size="xs" color="secondary">
              {cloudProgress.enriched} / {cloudProgress.total} enriched · Sheet{' '}
              {Math.min(cloudProgress.totalSheets, cloudProgress.sheetsSent)} of{' '}
              {cloudProgress.totalSheets} · {(cloudProgress.elapsedMs / 1000).toFixed(1)}s · ~
              {cloudProgress.tokens.toLocaleString()} tokens
            </PraxisText>
            {cloudProgress.lastError && (
              <PraxisText size="xs" color="secondary">
                Sheet error: {cloudProgress.lastError}
              </PraxisText>
            )}
            {cloudProgress.feed.map((item, index) => (
              <div
                key={`${item.entry_id}-${index}`}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  paddingTop: 4,
                  borderTop: index > 0 ? `1px solid ${praxisVars.borderSubtle}` : undefined,
                }}
              >
                <div {...stylex.props(styles.rowCompact)}>
                  <PraxisText size="xs" weight="semibold">
                    {item.title || `Entry #${item.entry_id}`}
                  </PraxisText>
                  {item.asset_type && <PraxisBadge label={item.asset_type} variant="info" />}
                </div>
                {item.visible_text && (
                  <PraxisText size="xs" color="secondary" maxLines={1}>
                    Text: {item.visible_text}
                  </PraxisText>
                )}
                <PraxisText size="xs" color="secondary" maxLines={2}>
                  {item.summary}
                </PraxisText>
              </div>
            ))}
          </div>
        )}
        {!cloudBusy && !status?.cloud_enrich?.running && status?.cloud_enrich?.last_report && (() => {
          const rep = status.cloud_enrich.last_report;
          const failList = rep.failed_items ?? [];
          return (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                padding: '8px 10px',
                borderRadius: 8,
                border: `1px solid ${rep.fatal_error || (rep.failed ?? 0) > 0 ? 'rgba(245, 158, 11, 0.45)' : praxisVars.borderSubtle}`,
                backgroundColor: praxisVars.surfaceInset,
              }}
            >
              <div {...stylex.props(styles.rowBetween)}>
                <PraxisText size="xs" weight="semibold">
                  Last Batch Report
                  {rep.stopped_by_user ? ' (Stopped)' : ''}
                </PraxisText>
                <PraxisText size="xs" color="secondary" tabularNums>
                  {rep.enriched ?? 0} enriched · {rep.failed ?? 0} failed · {rep.sheets_sent ?? 0} sheets · ~{(rep.tokens ?? 0).toLocaleString()} tok
                </PraxisText>
              </div>
              {rep.fatal_error && (
                <PraxisText size="xs" color="secondary">
                  Stopped on error: {rep.fatal_error}
                </PraxisText>
              )}
              {failList.length > 0 && (
                <div style={{ maxHeight: 110, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {failList.slice(0, 40).map((it, i) => (
                    <PraxisText key={`${it.entry_id}-${i}`} type="code" size="xs" color="secondary">
                      #{it.entry_id} {it.title ?? 'Untitled'}: {it.error ?? 'failed'}
                    </PraxisText>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
      </div>
        );
      })()}

      {showModels && vaultKind === 'gallery' && hygieneConflicts.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: '9px 10px',
            borderRadius: 8,
            border: '1px solid rgba(245, 158, 11, 0.4)',
            backgroundColor: 'rgba(245, 158, 11, 0.08)',
          }}
        >
          <div {...stylex.props(styles.rowBetween)}>
            <PraxisText size="xs" weight="semibold">
              Gallery Hygiene Conflicts ({hygieneConflicts.length})
            </PraxisText>
            <PraxisBadge label="Needs Review" variant="warning" />
          </div>
          <PraxisText size="xs" color="secondary">
            These Gallery items match a newer auto-ignore rule but contain your tags, notes, or
            folders, so they were kept intact.
          </PraxisText>
          {hygieneConflicts.slice(0, 8).map((c) => (
            <div key={c.entry_id} {...stylex.props(styles.rowBetween)}>
              <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                {c.rel_path || c.filename}
              </PraxisText>
              <div {...stylex.props(styles.rowCompact)}>
                <PraxisButton
                  label="Keep & Whitelist"
                  variant="secondary"
                  onClick={() => void handleResolveConflict(c.entry_id, 'whitelist')}
                />
                <PraxisButton
                  label="Remove Junk"
                  variant="ghost"
                  onClick={() => void handleResolveConflict(c.entry_id, 'remove')}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {showModels && failedOpen && failedItems && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: 8,
            borderRadius: 8,
            border: `1px solid ${praxisVars.borderSubtle}`,
            backgroundColor: praxisVars.surfacePanel,
            maxHeight: 160,
            overflowY: 'auto',
          }}
        >
          <div {...stylex.props(styles.rowBetween)}>
            <PraxisText size="xs" weight="semibold">
              Failed Index Items ({failedItems.count})
            </PraxisText>
            <div {...stylex.props(styles.rowCompact)}>
              <PraxisButton
                label="Copy Log JSON"
                variant="ghost"
                onClick={() => {
                  void navigator.clipboard.writeText(JSON.stringify(failedItems, null, 2));
                  addToast('Copied failed index log JSON', 'info');
                }}
              />
              <PraxisButton label="Hide" variant="ghost" onClick={() => setFailedOpen(false)} />
            </div>
          </div>
          {failedItems.items.map((it) => (
            <PraxisText key={it.entry_id} type="code" size="xs" color="secondary">
              #{it.entry_id} {it.title ?? 'Untitled'} ({it.attempts}x): {it.last_error ?? 'unknown error'}
            </PraxisText>
          ))}
        </div>
      )}

      {showModels && status?.models_dir && (
        <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
          Models: {status.models_dir}
        </PraxisText>
      )}
      {showModels && activeVaultDir && (
        <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
          Index DB: {activeVaultDir}\vault.sqlite
        </PraxisText>
      )}
    </div>
  );
};
