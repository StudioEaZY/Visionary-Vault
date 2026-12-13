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

export interface VaultInfoDto {
  vault_open: boolean;
  vault_dir: string | null;
  vault_name: string | null;
  zero_sidecars: boolean;
  min_asset_target: number;
}

export interface OpSpec {
  op: string;
  kind: 'message' | 'query';
  domain: string;
  action: string;
  description: string;
}

export interface EntryCardDto {
  id: number;
  title: string;
  ext: string;
  w: number;
  h: number;
  is_animated: boolean;
  thumb_key: string;
  size_bytes: number;
  top_colors: string[];
  link_status: string;
  duration_ms: number | null;
}

export interface TagSummaryDto {
  id: number;
  name: string;
  color: string | null;
  group_id?: string | null;
}

export interface TagDetailDto {
  id: number;
  name: string;
  slug: string;
  group_id: string | null;
  color: string | null;
  icon: string | null;
  description: string;
  count: number;
  aliases: string[];
  parent_ids: number[];
}

export interface TagGroupDto {
  id: string;
  name: string;
  color: string;
  sort_order: number;
}

export interface FolderRefDto {
  id: string;
  name: string;
  color: string | null;
}

export interface FolderTreeNodeDto {
  id: string;
  name: string;
  parent_id: string | null;
  icon: string;
  color: string | null;
  line_color: string | null;
  direct_count: number;
  count: number;
  children: FolderTreeNodeDto[];
}

export interface RootDto {
  id: number;
  label: string;
  abs_path: string;
  watch_enabled: boolean;
  status: string;
  created_at: string;
  entry_count: number;
}

export interface RelinkCandidateDto {
  entry_id: number;
  root_id: number | null;
  rel_path: string | null;
  filename: string;
}

export interface RelinkItemDto {
  entry_id: number;
  root_id: number | null;
  rel_path: string | null;
  filename: string;
  size_bytes: number;
  quick_hash_blake3: string | null;
  link_status: string;
  candidates: RelinkCandidateDto[];
}

export type CustomFieldType =
  | 'text'
  | 'multiline'
  | 'dropdown'
  | 'number'
  | 'date'
  | 'url'
  | 'boolean';

export interface CustomFieldDefDto {
  id: number;
  key: string;
  label: string;
  field_type: CustomFieldType;
  options: string[];
  searchable: boolean;
  sort_order: number;
}

export interface EntryCustomFieldDto {
  field_id: number;
  key: string;
  label: string;
  field_type: CustomFieldType;
  value: unknown;
}

export interface RelationDto {
  id: number;
  subject_kind: string;
  subject_id: string;
  predicate: string;
  object_kind: string;
  object_id: string;
}

export interface EntryCommentDto {
  id: string;
  text: string;
  rect: { x: number; y: number; width: number; height: number };
  created_at: string;
}

export interface EntryDetailDto {
  id: number;
  root_id: number | null;
  root_abs_path: string | null;
  rel_path: string | null;
  filename: string;
  ext: string;
  title: string;
  note: string;
  size_bytes: number;
  width: number;
  height: number;
  duration_ms: number | null;
  is_animated: boolean;
  link_status: string;
  created_at: string;
  modified_at: string;
  deletion_date: string | null;
  deletion_policy: string | null;
  tags: TagSummaryDto[];
  inherited_tags: TagSummaryDto[];
  folders: FolderRefDto[];
  links: string[];
  palette: string[];
  custom_fields: EntryCustomFieldDto[];
  relations: RelationDto[];
  comments: EntryCommentDto[];
}

export interface SearchWindowParams {
  text?: string | null;
  folder_id?: string | null;
  include_subfolders?: boolean;
  tags?: string[];
  file_types?: string[];
  color_hex?: string | null;
  color_tolerance?: number | null;
  shape?: string | null;
  min_width?: number | null;
  max_width?: number | null;
  min_height?: number | null;
  max_height?: number | null;
  min_size_bytes?: number | null;
  max_size_bytes?: number | null;
  has_note?: string | null;
  has_links?: string | null;
  has_comments?: string | null;
  special_view?: string | null;
  sort_field?: string | null;
  sort_order?: string | null;
  offset: number;
  limit: number;
  query_seq: number;
}

export interface SearchWindowResult {
  total_count: number;
  query_seq: number;
  offset: number;
  limit: number;
  window: EntryCardDto[];
}

export interface SearchFacetsDto {
  total_active: number;
  total_trashed: number;
  uncategorized_count: number;
  untagged_count: number;
  file_types: Array<{ ext: string; count: number }>;
  tags: Array<{ id: number; name: string; count: number }>;
}

export interface VaultTransport {
  readonly runtimeKind: 'tauri' | 'web';
  dispatch<T = unknown>(op: string, params?: Record<string, unknown>): Promise<DispatchOutcome<T>>;
  query<T = unknown>(op: string, params?: Record<string, unknown>): Promise<T>;
  ops(): Promise<OpSpec[]>;
  resolveThumbUrl(entryId: number, cacheKey?: string): string;
  resolveAssetUrl(entryId: number): string;
  pickDirectory(title?: string): Promise<string | null>;
  revealInOs(entryId: number): Promise<void>;
}

export type TrashPolicy = 'today' | '14d' | 'forever';

export interface TrashEntryDto {
  id: number;
  title: string;
  ext: string;
  deletion_date: string;
  deletion_policy: TrashPolicy;
}

export interface TrashFolderDto {
  id: string;
  name: string;
  parent_id: string | null;
  deletion_date: string;
  deletion_policy: TrashPolicy;
}

export interface TrashListByPolicyDto {
  entries: TrashEntryDto[];
  folders: TrashFolderDto[];
}

export interface SalvagePaletteDto {
  id: number;
  title: string;
  date_of_death: string;
  cause_of_death: string;
  colors: string[];
  source_entry_id: number | null;
}

export interface SalvageWindowDto {
  total_count: number;
  window: SalvagePaletteDto[];
}

export interface EmmetNodeDto {
  name: string;
  children: EmmetNodeDto[];
}

export interface EmmetPreviewDto {
  nodes: EmmetNodeDto[];
  analysis: {
    new_count: number;
    existing_count: number;
    total_count: number;
  };
}

export interface FolderDeleteImpactDto {
  folder_id: string;
  affected_folder_count: number;
  will_trash_count: number;
  preserved_count: number;
}

export interface GraphNodeDto {
  key: string;
  kind: string;
  id: string;
}

export interface GraphEdgeDto {
  id: number;
  subject: string;
  predicate: string;
  object: string;
}

export interface GraphNeighborhoodDto {
  nodes: GraphNodeDto[];
  edges: GraphEdgeDto[];
}

export interface SnapshotDiffDto {
  snapshot_exists: boolean;
  added: number;
  removed: number;
  unchanged: number;
}
