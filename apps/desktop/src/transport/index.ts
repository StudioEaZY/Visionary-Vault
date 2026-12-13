import { invoke } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import type { DispatchOutcome, OpSpec, VaultTransport } from './types';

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

  dispatch<T = unknown>(op: string, params: Record<string, unknown> = {}): Promise<DispatchOutcome<T>> {
    return invoke<DispatchOutcome<T>>('vvault_dispatch', { op, params });
  }

  query<T = unknown>(op: string, params: Record<string, unknown> = {}): Promise<T> {
    return invoke<T>('vvault_query', { op, params });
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

  revealInOs(entryId: number): Promise<void> {
    return invoke<void>('vvault_reveal_in_os', { entryId });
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

  async pickDirectory(): Promise<string | null> {
    return null;
  }

  async revealInOs(entryId: number): Promise<void> {
    throw new Error(`Reveal in OS is available in Desktop mode (entry ${entryId})`);
  }
}

export const vaultTransport: VaultTransport = isTauriRuntime()
  ? new TauriTransport()
  : new HttpVaultTransport();

export * from './types';
