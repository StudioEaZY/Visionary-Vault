import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import type {
  BootstrapDto,
  CrashReportDto,
  DispatchOutcome,
  OpSpec,
  PrivacyCaptureDto,
  PrivacyCategoriesDto,
  PrivacyModeDto,
  PrivacyQueueDto,
  PrivacySendResultDto,
  PrivacyStatusDto,
  RevealTargetDto,
  ScanJobStatusDto,
  VaultInfoDto,
  VaultStatsDto,
  VaultTransport,
} from './types';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function isWindowsTauri(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    navigator.userAgent.toLowerCase().includes('windows')
  );
}

class TauriTransport implements VaultTransport {
  readonly runtimeKind = 'tauri' as const;
  private modelStatusInFlight: Promise<unknown> | null = null;
  private modelStatusCache: { ts: number; value: unknown } | null = null;

  dispatch<T = unknown>(op: string, params: Record<string, unknown> = {}): Promise<DispatchOutcome<T>> {
    return invoke<DispatchOutcome<T>>('vvault_dispatch', { op, params });
  }

  query<T = unknown>(op: string, params: Record<string, unknown> = {}): Promise<T> {
    if (op === 'semantic.model_status') {
      const now = Date.now();
      if (this.modelStatusCache && now - this.modelStatusCache.ts < 1000) {
        return Promise.resolve(this.modelStatusCache.value as T);
      }
      if (this.modelStatusInFlight) {
        return this.modelStatusInFlight as Promise<T>;
      }
      const p = invoke<T>('vvault_query', { op, params })
        .then((res) => {
          this.modelStatusCache = { ts: Date.now(), value: res };
          return res;
        })
        .finally(() => {
          this.modelStatusInFlight = null;
        });
      this.modelStatusInFlight = p;
      return p;
    }
    return invoke<T>('vvault_query', { op, params });
  }

  bootstrap(): Promise<BootstrapDto> {
    return invoke<BootstrapDto>('vvault_bootstrap');
  }

  ops(): Promise<OpSpec[]> {
    return invoke<OpSpec[]>('vvault_ops');
  }

  resolveThumbUrl(entryId: number, cacheKey?: string): string {
    const base = isWindowsTauri()
      ? `http://vault.localhost/thumb/${entryId}`
      : `vault://thumb/${entryId}`;
    return cacheKey ? `${base}?k=${encodeURIComponent(cacheKey)}` : base;
  }

  resolveAssetUrl(entryId: number): string {
    return isWindowsTauri()
      ? `http://vault.localhost/asset/${entryId}`
      : `vault://asset/${entryId}`;
  }

  resolveDesignPreviewUrl(entryId: number): string {
    return isWindowsTauri()
      ? `http://vault.localhost/design-preview/${entryId}`
      : `vault://design-preview/${entryId}`;
  }

  resolvePsdCompositeUrl(entryId: number): string {
    return isWindowsTauri()
      ? `http://vault.localhost/psd-composite/${entryId}`
      : `vault://psd-composite/${entryId}`;
  }

  resolvePsdLayerUrl(entryId: number, layerIndex: number): string {
    return isWindowsTauri()
      ? `http://vault.localhost/psd-layer/${entryId}/${layerIndex}`
      : `vault://psd-layer/${entryId}/${layerIndex}`;
  }

  async pickDirectory(title = 'Select Folder'): Promise<string | null> {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title,
    });
    if (typeof selected === 'string') {
      return selected;
    }
    return null;
  }

  async saveTextFile(
    defaultName: string,
    content: string,
    filterName = 'JSON',
    extensions = ['json'],
  ): Promise<string | null> {
    const selected = await saveDialog({
      defaultPath: defaultName,
      filters: [{ name: filterName, extensions }],
    });
    if (typeof selected !== 'string' || !selected.trim()) {
      return null;
    }
    await invoke<void>('vvault_write_text_file', { path: selected, content });
    return selected;
  }

  revealInOs(entryId: number): Promise<void> {
    return invoke<void>('vvault_reveal_in_os', { entryId });
  }

  revealTargets(entryId: number): Promise<RevealTargetDto> {
    return invoke<RevealTargetDto>('vvault_reveal_targets', { entryId });
  }

  revealPath(path: string): Promise<void> {
    return invoke<void>('vvault_reveal_path', { path });
  }

  restoreToLastPath(entryId: number): Promise<{ restored: boolean; path: string }> {
    return invoke<{ restored: boolean; path: string }>('vvault_restore_to_last_path', { entryId });
  }

  startOsDrag(entryIds: number[]): Promise<void> {
    return invoke<void>('vvault_start_os_drag', { entryIds });
  }

  copyFilesToOsClipboard(paths: string[]): Promise<number> {
    return invoke<number>('copy_files_to_os_clipboard', { paths });
  }

  openInOs(entryId: number): Promise<void> {
    return invoke<void>('vvault_open_in_os', { entryId });
  }

  openExternalUrl(url: string): Promise<void> {
    return invoke<void>('vvault_open_external_url', { url });
  }

  getScanStatus(): Promise<ScanJobStatusDto> {
    return invoke<ScanJobStatusDto>('vvault_scan_status');
  }

  logCrash(source: string, message: string, stack?: string): Promise<void> {
    return invoke<void>('vvault_log_crash', { source, message, stack: stack ?? null });
  }

  getLastCrash(): Promise<CrashReportDto | null> {
    return invoke<CrashReportDto | null>('vvault_get_last_crash');
  }

  clearLastCrash(): Promise<void> {
    return invoke<void>('vvault_clear_last_crash');
  }

  async openCrashLog(): Promise<string | null> {
    return invoke<string>('vvault_open_crash_log');
  }

  privacyStatus(): Promise<PrivacyStatusDto> {
    return invoke<PrivacyStatusDto>('vvault_privacy_status');
  }

  privacySet(mode: PrivacyModeDto, categories: PrivacyCategoriesDto): Promise<PrivacyStatusDto> {
    return invoke<PrivacyStatusDto>('vvault_privacy_set', { mode, categories });
  }

  privacyCapture(): Promise<PrivacyCaptureDto> {
    return invoke<PrivacyCaptureDto>('vvault_privacy_capture');
  }

  privacyQueue(): Promise<PrivacyQueueDto> {
    return invoke<PrivacyQueueDto>('vvault_privacy_queue');
  }

  privacySend(ids?: string[] | null): Promise<PrivacySendResultDto> {
    return invoke<PrivacySendResultDto>('vvault_privacy_send', { ids: ids ?? null });
  }

  privacyClearQueue(): Promise<{ removed: number }> {
    return invoke<{ removed: number }>('vvault_privacy_clear_queue');
  }

  privacyDismissReminder(): Promise<PrivacyStatusDto> {
    return invoke<PrivacyStatusDto>('vvault_privacy_dismiss_reminder');
  }

  checkUpdate(includePrerelease = __VVAULT_NIGHTLY__): Promise<import('./types').UpdateCheckResultDto> {
    return invoke<import('./types').UpdateCheckResultDto>('vvault_check_update', {
      includePrerelease,
    });
  }

  listReleases(includePrerelease = __VVAULT_NIGHTLY__): Promise<import('./types').ReleasesFeedDto> {
    return invoke<import('./types').ReleasesFeedDto>('vvault_list_releases', {
      includePrerelease,
    });
  }

  downloadInstallUpdate(
    downloadUrl: string,
    expectedSha256?: string | null,
  ): Promise<{ launched: boolean; path: string; bytes: number; sha256: string }> {
    return invoke<{ launched: boolean; path: string; bytes: number; sha256: string }>(
      'vvault_download_install_update',
      {
        downloadUrl,
        expectedSha256: expectedSha256 ?? null,
      },
    );
  }

  async startScan(
    rootId?: number,
    onProgress?: (status: ScanJobStatusDto) => void,
  ): Promise<ScanJobStatusDto> {
    return new Promise<ScanJobStatusDto>((resolve, reject) => {
      let unlisten: (() => void) | null = null;
      let done = false;

      const finish = (status: ScanJobStatusDto, err?: string) => {
        if (done) return;
        done = true;
        if (unlisten) unlisten();
        if (err) reject(new Error(err));
        else resolve(status);
      };

      void listen<{
        running?: boolean;
        phase?: string;
        progress?: Partial<ScanJobStatusDto>;
        status?: ScanJobStatusDto;
        error?: string;
      }>('vvault://scan-progress', (ev) => {
        const p = ev.payload;
        if (p.progress && onProgress) {
          onProgress({
            running: true,
            phase: p.progress.phase ?? 'indexing',
            root_id: p.progress.root_id ?? null,
            processed: p.progress.processed ?? 0,
            total: p.progress.total ?? 0,
            inserted: p.progress.inserted ?? 0,
            updated: p.progress.updated ?? 0,
            relinked: p.progress.relinked ?? 0,
            missing: p.progress.missing ?? 0,
            ignored_junk: p.progress.ignored_junk ?? 0,
            eagle_libraries_detected: p.progress.eagle_libraries_detected ?? [],
            error: null,
            finished_seq: 0,
          });
        }
        if (p.running === false) {
          const st = p.status ?? {
            running: false,
            phase: p.phase ?? 'completed',
            root_id: rootId ?? null,
            processed: 0,
            total: 0,
            inserted: 0,
            updated: 0,
            relinked: 0,
            missing: 0,
            ignored_junk: 0,
            eagle_libraries_detected: [],
            error: p.error ?? null,
            finished_seq: 0,
          };
          onProgress?.(st);
          finish(st, p.error);
        }
      })
        .then((fn) => {
          unlisten = fn;
          return invoke('vvault_scan_async', { rootId: rootId ?? null });
        })
        .catch((err) => finish({} as ScanJobStatusDto, String(err)));
    });
  }
}

class HttpVaultTransport implements VaultTransport {
  readonly runtimeKind = 'web' as const;
  private readonly apiBase: string;

  constructor() {
    const envBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_VVAULT_API_URL;
    this.apiBase = envBase ? envBase.replace(/\/$/, '') : '';
  }

  private async postJson<T>(path: string, op: string, params: Record<string, unknown>): Promise<T> {
    let resp: Response;
    try {
      resp = await fetch(`${this.apiBase}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op, params }),
      });
    } catch {
      throw new Error(
        `Cannot reach vvault serve daemon (${this.apiBase || 'same-origin /api'}). Run \`vvault serve --port 3400\`.`,
      );
    }
    const text = await resp.text();
    const isProxyOffline =
      !resp.ok &&
      (resp.status === 500 || resp.status === 502 || resp.status === 503 || resp.status === 504);

    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      if (isProxyOffline) {
        throw new Error(
          `Cannot reach vvault serve daemon on port 3400 (HTTP ${resp.status}). Run \`vvault serve --port 3400\`.`,
        );
      }
      throw new Error(`Invalid JSON from ${path} (HTTP ${resp.status}): ${text.slice(0, 140)}`);
    }
    if (!resp.ok) {
      const errMsg =
        parsed && typeof parsed === 'object' && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : isProxyOffline
            ? `Cannot reach vvault serve daemon on port 3400 (HTTP ${resp.status}). Run \`vvault serve --port 3400\`.`
            : `HTTP ${resp.status}`;
      throw new Error(errMsg);
    }
    return parsed as T;
  }

  dispatch<T = unknown>(op: string, params: Record<string, unknown> = {}): Promise<DispatchOutcome<T>> {
    return this.postJson<DispatchOutcome<T>>('/api/dispatch', op, params);
  }

  query<T = unknown>(op: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.postJson<T>('/api/query', op, params);
  }

  async bootstrap(): Promise<BootstrapDto> {
    const [stats, vault_info] = await Promise.all([
      this.query<VaultStatsDto>('vault.stats'),
      this.query<VaultInfoDto>('vault.info'),
    ]);
    return { stats, vault_info };
  }

  async ops(): Promise<OpSpec[]> {
    let resp: Response;
    try {
      resp = await fetch(`${this.apiBase}/api/ops`);
    } catch {
      throw new Error(
        `Cannot reach vvault serve daemon (${this.apiBase || 'same-origin /api'}). Run \`vvault serve --port 3400\`.`,
      );
    }
    if (!resp.ok) {
      if (resp.status >= 500 && resp.status <= 504) {
        throw new Error(
          `Cannot reach vvault serve daemon on port 3400 (HTTP ${resp.status}). Run \`vvault serve --port 3400\`.`,
        );
      }
      throw new Error(`Failed to fetch ops catalog (HTTP ${resp.status})`);
    }
    return (await resp.json()) as OpSpec[];
  }

  resolveThumbUrl(entryId: number, cacheKey?: string): string {
    const base = `${this.apiBase}/api/media/thumb/${entryId}`;
    return cacheKey ? `${base}?k=${encodeURIComponent(cacheKey)}` : base;
  }

  resolveAssetUrl(entryId: number): string {
    return `${this.apiBase}/api/media/asset/${entryId}`;
  }

  resolveDesignPreviewUrl(entryId: number): string {
    return `${this.apiBase}/api/media/thumb/${entryId}`;
  }

  resolvePsdCompositeUrl(entryId: number): string {
    return `${this.apiBase}/api/media/asset/${entryId}`;
  }

  resolvePsdLayerUrl(entryId: number, _layerIndex: number): string {
    return `${this.apiBase}/api/media/asset/${entryId}`;
  }

  async pickDirectory(): Promise<string | null> {
    return null;
  }

  async saveTextFile(
    defaultName: string,
    content: string,
    _filterName = 'JSON',
    _extensions = ['json'],
  ): Promise<string | null> {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = defaultName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return defaultName;
  }

  async revealInOs(entryId: number): Promise<void> {
    throw new Error(`Reveal in OS is available in Desktop mode (entry ${entryId})`);
  }

  async revealTargets(entryId: number): Promise<RevealTargetDto> {
    throw new Error(`Reveal targets are available in Desktop mode (entry ${entryId})`);
  }

  async revealPath(path: string): Promise<void> {
    throw new Error(`Reveal path is available in Desktop mode (${path})`);
  }

  async restoreToLastPath(entryId: number): Promise<{ restored: boolean; path: string }> {
    throw new Error(`Restore to last path is available in Desktop mode (entry ${entryId})`);
  }

  async startOsDrag(): Promise<void> {
    // no-op in web mode
  }

  async openInOs(entryId: number): Promise<void> {
    window.open(this.resolveAssetUrl(entryId), '_blank');
  }

  async openExternalUrl(url: string): Promise<void> {
    if (!/^https?:\/\//i.test(url.trim())) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async getScanStatus(): Promise<ScanJobStatusDto> {
    const resp = await fetch(`${this.apiBase}/api/scan/status`);
    if (!resp.ok) {
      throw new Error(`Failed to fetch scan status (HTTP ${resp.status})`);
    }
    return (await resp.json()) as ScanJobStatusDto;
  }

  async startScan(
    rootId?: number,
    onProgress?: (status: ScanJobStatusDto) => void,
  ): Promise<ScanJobStatusDto> {
    const startResp = await fetch(`${this.apiBase}/api/scan/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ root_id: rootId ?? null }),
    });
    if (!startResp.ok) {
      throw new Error(`Failed to start background scan (HTTP ${startResp.status})`);
    }
    while (true) {
      await new Promise((r) => setTimeout(r, 180));
      const st = await this.getScanStatus();
      onProgress?.(st);
      if (!st.running) {
        if (st.error) throw new Error(st.error);
        return st;
      }
    }
  }

  async logCrash(): Promise<void> {
    // no-op in web mode
  }

  async getLastCrash(): Promise<CrashReportDto | null> {
    return null;
  }

  async clearLastCrash(): Promise<void> {
    // no-op in web mode
  }

  async copyFilesToOsClipboard(): Promise<number> {
    return 0;
  }

  async openCrashLog(): Promise<string | null> {
    return null;
  }

  async privacyStatus(): Promise<PrivacyStatusDto> {
    return {
      mode: 'off',
      categories: { app_info: false, feature_usage: false, reliability: false },
      collector_available: false,
      queue_count: 0,
      invalid_queue_count: 0,
      reminder_due: false,
      uncaptured: {
        launches: 0,
        searches: 0,
        ai_describes: 0,
        ai_organizes: 0,
        snapshot_exports: 0,
        clipboard_ingests: 0,
        eagle_ports: 0,
        crash_reports: 0,
        slow_operations: 0,
      },
    };
  }

  async privacySet(): Promise<PrivacyStatusDto> {
    throw new Error('Privacy settings are available in Desktop mode');
  }

  async privacyCapture(): Promise<PrivacyCaptureDto> {
    throw new Error('Privacy summaries are available in Desktop mode');
  }

  async privacyQueue(): Promise<PrivacyQueueDto> {
    return { count: 0, invalid_count: 0, items: [] };
  }

  async privacySend(): Promise<PrivacySendResultDto> {
    throw new Error('Privacy sending is available in Desktop mode');
  }

  async privacyClearQueue(): Promise<{ removed: number }> {
    return { removed: 0 };
  }

  async privacyDismissReminder(): Promise<PrivacyStatusDto> {
    return this.privacyStatus();
  }

  async checkUpdate(): Promise<import('./types').UpdateCheckResultDto> {
    return {
      channel: 'github',
      is_msix: false,
      update_available: false,
      current_version: __APP_VERSION__,
      latest_version: __APP_VERSION__,
      release_notes: 'Update checks run in Desktop mode.',
      html_url: 'https://github.com/StudioEaZY/Visionary-Vault/releases',
    };
  }

  async listReleases(includePrerelease = __VVAULT_NIGHTLY__): Promise<import('./types').ReleasesFeedDto> {
    return {
      offline_cached: false,
      synced_at: null,
      current_version: __APP_VERSION__,
      latest_version: __APP_VERSION__,
      update_available: false,
      include_prerelease: includePrerelease,
      is_msix: false,
      releases: [],
      total_cached: 0,
    };
  }

  async downloadInstallUpdate(): Promise<{
    launched: boolean;
    path: string;
    bytes: number;
    sha256: string;
  }> {
    throw new Error('Installer download is available in Desktop mode');
  }
}

export const vaultTransport: VaultTransport = isTauriRuntime()
  ? new TauriTransport()
  : new HttpVaultTransport();

export * from './types';
