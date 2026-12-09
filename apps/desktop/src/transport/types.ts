export interface StateDelta {
  updated_entry_ids: number[];
  removed_entry_ids: number[];
  facets_dirty: boolean;
  folders_dirty: boolean;
}

export interface DispatchOutcome<T = unknown> {
  message_seq: number;
  chained_count: number;
  delta: StateDelta;
  payload: T;
}

export interface VaultStatsDto {
  engine_version: string;
  dispatch_model: string;
  processed_messages: number;
  registered_ops: number;
  vault_open: boolean;
  vault_dir: string | null;
  total_entries: number;
  total_roots: number;
  total_tags: number;
  total_folders: number;
}

export interface OpSpec {
  op: string;
  kind: 'message' | 'query';
  domain: string;
  action: string;
  description: string;
}

export interface VaultTransport {
  readonly runtimeKind: 'tauri' | 'web';
  dispatch<T = unknown>(op: string, params?: Record<string, unknown>): Promise<DispatchOutcome<T>>;
  query<T = unknown>(op: string, params?: Record<string, unknown>): Promise<T>;
  ops(): Promise<OpSpec[]>;
  resolveThumbUrl(entryId: number): string;
  resolveAssetUrl(entryId: number): string;
}
