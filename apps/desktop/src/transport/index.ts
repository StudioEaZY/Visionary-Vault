import { invoke } from '@tauri-apps/api/core';
import type { DispatchOutcome, OpSpec, VaultStatsDto, VaultTransport } from './types';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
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

  resolveThumbUrl(entryId: number): string {
    return `vault://thumb/${entryId}`;
  }

  resolveAssetUrl(entryId: number): string {
    return `vault://asset/${entryId}`;
  }
}

class WebFallbackTransport implements VaultTransport {
  readonly runtimeKind = 'web' as const;
  private seq = 0;

  async dispatch<T = unknown>(
    op: string,
    params: Record<string, unknown> = {},
  ): Promise<DispatchOutcome<T>> {
    this.seq += 1;
    const payload =
      op === 'vault.ping'
        ? {
            pong: true,
            echo: params.echo ?? null,
            engine: 'web-fallback-transport',
            dispatcher: 'phase-0-smoke',
          }
        : { op, params, stub: true };

    return {
      message_seq: this.seq,
      chained_count: 0,
      delta: {
        updated_entry_ids: [],
        removed_entry_ids: [],
        facets_dirty: false,
        folders_dirty: false,
      },
      payload: payload as T,
    };
  }

  async query<T = unknown>(op: string): Promise<T> {
    if (op === 'vault.stats') {
      const stats: VaultStatsDto = {
        engine_version: '0.1.0-web-preview',
        dispatch_model: 'nested-enum-sequential-dispatcher',
        processed_messages: this.seq,
        registered_ops: 82,
        vault_open: false,
        vault_dir: null,
        total_entries: 0,
        total_roots: 0,
        total_tags: 0,
        total_folders: 0,
      };
      return stats as T;
    }
    return [] as unknown as T;
  }

  async ops(): Promise<OpSpec[]> {
    return [
      {
        op: 'vault.ping',
        kind: 'message',
        domain: 'vault',
        action: 'ping',
        description: 'Ping sequential dispatcher',
      },
      {
        op: 'vault.stats',
        kind: 'query',
        domain: 'vault',
        action: 'stats',
        description: 'Return engine & vault statistics',
      },
    ];
  }

  resolveThumbUrl(entryId: number): string {
    return `/api/media/thumb/${entryId}`;
  }

  resolveAssetUrl(entryId: number): string {
    return `/api/media/asset/${entryId}`;
  }
}

export const vaultTransport: VaultTransport = isTauriRuntime()
  ? new TauriTransport()
  : new WebFallbackTransport();

export type { DispatchOutcome, OpSpec, StateDelta, VaultStatsDto, VaultTransport } from './types';
