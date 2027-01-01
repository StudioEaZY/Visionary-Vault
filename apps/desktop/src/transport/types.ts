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
  vault_kind?: 'standard' | 'gallery';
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
  created_at: string;
  modified_at: string;
  primary_folder_id: string | null;
  duplicate_count?: number;
  matched_timestamp_ms?: number | null;
  match_confidence?: 'low' | string;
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
  sort_order: number;
  direct_count: number;
  count: number;
  children: FolderTreeNodeDto[];
}

export interface RootDto {
  id: number;
  label: string;
  abs_path: string;
  watch_enabled: boolean;
  shadow_enabled: boolean;
  mirror_folders?: boolean;
  same_volume_shadow: boolean;
  volume_reason?: string;
  status: string;
  created_at: string;
  entry_count: number;
  cloud_provider?: string | null;
  cloud_provider_label?: string | null;
  ignore_globs?: string[];
}

export interface SmartFolderDto {
  id: string;
  name: string;
  icon: string;
  color?: string | null;
  filter_json: Record<string, unknown>;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export type RelinkConfidence = 'exact_blake3' | 'hash_size' | 'name_size';

export interface RelinkCandidateDto {
  entry_id: number;
  root_id: number | null;
  root_label?: string | null;
  rel_path: string | null;
  filename: string;
  confidence?: RelinkConfidence;
  match_reason?: string;
}

export interface RelinkItemDto {
  entry_id: number;
  root_id: number | null;
  root_label?: string | null;
  rel_path: string | null;
  filename: string;
  ext?: string;
  thumb_key?: string;
  size_bytes: number;
  quick_hash_blake3: string | null;
  link_status: string;
  last_known_abs_path?: string | null;
  original_missing_since?: string | null;
  shadow_mode?: string;
  folder_names?: string[];
  candidates: RelinkCandidateDto[];
}

export type CustomFieldType =
  | 'text'
  | 'multiline'
  | 'dropdown'
  | 'number'
  | 'date'
  | 'url'
  | 'boolean'
  | 'rating';

export interface CustomFieldDefDto {
  id: number;
  key: string;
  label: string;
  field_type: CustomFieldType;
  options: string[];
  searchable: boolean;
  sort_order: number;
  default_hidden?: boolean;
}

export interface EntryCustomFieldDto {
  field_id: number;
  key: string;
  label: string;
  field_type: CustomFieldType;
  value: unknown;
}

export type RelationKind = 'sequence' | 'source_variant' | 'reference';

export interface RelationDto {
  id: number;
  subject_kind: string;
  subject_id: string;
  predicate: string;
  relation_kind?: RelationKind;
  object_kind: string;
  object_id: string;
  metadata_json?: string;
  subject_label?: string | null;
  object_label?: string | null;
}

export interface SequenceItemDto {
  id: number;
  title: string;
  ext: string;
}

export interface SequenceDto {
  label: string | null;
  current_index: number;
  items: SequenceItemDto[];
}

export interface EntryCommentDto {
  id: string;
  text: string;
  rect: { x: number; y: number; width: number; height: number };
  time_start_ms?: number | null;
  time_end_ms?: number | null;
  frame_index?: number | null;
  fps?: number | null;
  created_at: string;
}

export interface EntryAnnotationStyleDto {
  color?: string;
  strokeWidth?: number;
  opacity?: number;
  fontSize?: number;
}

export interface EntryAnnotationDto {
  id: string;
  entry_id: number;
  kind:
    | 'pin'
    | 'note'
    | 'rectangle'
    | 'ellipse'
    | 'arrow'
    | 'freehand'
    | 'text'
    | 'region_note';
  text: string;
  geometry: Record<string, unknown>;
  style: EntryAnnotationStyleDto;
  time_start_ms?: number | null;
  time_end_ms?: number | null;
  frame_index?: number | null;
  frame_end?: number | null;
  fps?: number | null;
  page_index?: number | null;
  created_at: string;
  updated_at: string;
}

export interface EntryExternalMetadataDto {
  exif: Record<string, unknown>;
  xmp: Record<string, unknown>;
  source_hash?: string | null;
  extracted_at?: string | null;
  error?: string | null;
}

export interface EntryDetailDto {
  id: number;
  root_id: number | null;
  root_abs_path: string | null;
  rel_path: string | null;
  shadow_rel_path?: string | null;
  shadow_mode?: string | null;
  original_missing_since?: string | null;
  last_known_abs_path?: string | null;
  ai_description?: string | null;
  ocr_text?: string | null;
  cloud_provider?: string | null;
  cloud_provider_id?: string | null;
  ai_knowledge?: {
    summary: string;
    keywords: string[];
    objects: string[];
    style_mood: string;
    source: string;
    model_id: string;
    confidence: number;
    updated_at: string;
  } | null;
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
  indexed_at?: string;
  file_mtime_ms?: number | null;
  deletion_date: string | null;
  deletion_policy: string | null;
  tags: TagSummaryDto[];
  inherited_tags: TagSummaryDto[];
  folders: FolderRefDto[];
  links: string[];
  palette: string[];
  custom_fields: EntryCustomFieldDto[];
  hidden_field_ids?: number[];
  relations: RelationDto[];
  comments: EntryCommentDto[];
  annotations: EntryAnnotationDto[];
  external_metadata?: EntryExternalMetadataDto | null;
}

export type SearchMode = 'auto' | 'hybrid' | 'exact' | 'fuzzy' | 'semantic';

export interface GroupHeaderDto {
  key: string;
  label: string;
  count: number;
  start_index: number;
}

export interface SearchWindowParams {
  text?: string | null;
  folder_id?: string | null;
  folder_ids?: string[];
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
  has_relations?: string | null;
  custom_fields?: CustomFieldFilterDto[] | null;
  special_view?: string | null;
  sort_field?: string | null;
  sort_order?: string | null;
  sort_seed?: number | null;
  group_by?: string | null;
  search_mode?: SearchMode | null;
  skip_semantic?: boolean;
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
  group_headers?: GroupHeaderDto[];
  route_profile?: string;
  fuzzy_rescued?: boolean;
  auto_blended?: boolean;
  semantic_fused?: boolean;
  low_confidence_count?: number;
  expanded_concepts?: string[];
}

export interface ReverseImageResultDto {
  total_count: number;
  mode: string;
  pdq_matches: number;
  tile_matches: number;
  window: EntryCardDto[];
}

export interface SearchFacetsDto {
  total_active: number;
  total_trashed: number;
  total_trashed_folders?: number;
  total_salvage?: number;
  uncategorized_count: number;
  untagged_count: number;
  file_types: Array<{ ext: string; count: number }>;
  tags: Array<{ id: number; name: string; count: number }>;
  common_colors?: string[];
}

interface GalleryVaultRootDto {
  label: string;
  path: string;
}

export interface GalleryVaultInfoDto {
  label: string;
  vault_dir: string;
  exists: boolean;
  needs_update?: boolean;
  roots: GalleryVaultRootDto[];
}

export interface VaultDiscoverDto {
  presets: Array<{ id: string; label: string; path: string; base_dir: string }>;
  detected: Array<{ vault_dir: string; name: string; entry_count: number }>;
  ghost_vault_dir: string;
  gallery_vault?: GalleryVaultInfoDto;
}

export interface ImportPathsResultDto {
  policy?: string;
  imported_files: number;
  attached_roots: number[];
  roots_to_scan: number[];
  vault_paths: string[];
  skipped: Array<{ path: string; reason: string }>;
}

export interface ResolvePathsResultDto {
  entry_ids: number[];
  unresolved: string[];
}

export interface VaultCheckPathResultDto {
  vault_dir: string;
  exists: boolean;
  name: string | null;
  entry_count: number | null;
}

export interface CrashReportDto {
  timestamp: string;
  source: string;
  thread: string;
  location: string;
  message: string;
  backtrace: string;
  log_path: string;
}

export interface RevealLocationDto {
  kind: 'original' | 'library' | 'clipboard' | 'shadow' | string;
  label: string;
  path: string;
  exists: boolean;
  hardlink_count: number;
}

export interface RevealTargetDto {
  locations: RevealLocationDto[];
  existing_count: number;
  hardlink_count: number;
  last_known_path: string | null;
  can_restore_to_original: boolean;
}

export interface BootstrapDto {
  stats: VaultStatsDto;
  vault_info: VaultInfoDto;
  roots?: RootDto[];
  folders?: FolderTreeNodeDto[];
  tags?: TagDetailDto[];
  tag_groups?: TagGroupDto[];
  field_defs?: CustomFieldDefDto[];
  facets?: SearchFacetsDto | null;
  first_window?: SearchWindowResult;
}

export type PrivacyModeDto = 'off' | 'manual' | 'remind' | 'automatic';

export interface PrivacyCategoriesDto {
  app_info: boolean;
  feature_usage: boolean;
  reliability: boolean;
}

export interface PrivacyCountersDto {
  launches: number;
  searches: number;
  ai_describes: number;
  ai_organizes: number;
  snapshot_exports: number;
  clipboard_ingests: number;
  eagle_ports: number;
  crash_reports: number;
  slow_operations: number;
}

export interface PrivacyStatusDto {
  mode: PrivacyModeDto;
  categories: PrivacyCategoriesDto;
  collector_available: boolean;
  queue_count: number;
  invalid_queue_count: number;
  reminder_due: boolean;
  uncaptured: PrivacyCountersDto;
}

export interface PrivacyQueueItemDto {
  id: string;
  payload_json: string;
  bytes: number;
  created_at: string;
}

export interface PrivacyQueueDto {
  count: number;
  invalid_count: number;
  items: PrivacyQueueItemDto[];
}

export interface PrivacyCaptureDto {
  id: string;
  payload_json: string;
  bytes: number;
}

export interface PrivacySendResultDto {
  sent: number;
  failed: number;
  remaining: number;
  errors: string[];
}

export interface VaultTransport {
  readonly runtimeKind: 'tauri' | 'web';
  dispatch<T = unknown>(op: string, params?: Record<string, unknown>): Promise<DispatchOutcome<T>>;
  query<T = unknown>(op: string, params?: Record<string, unknown>): Promise<T>;
  bootstrap(): Promise<BootstrapDto>;
  ops(): Promise<OpSpec[]>;
  resolveThumbUrl(entryId: number, cacheKey?: string): string;
  resolveAssetUrl(entryId: number): string;
  resolveDesignPreviewUrl(entryId: number): string;
  resolvePsdCompositeUrl(entryId: number): string;
  resolvePsdLayerUrl(entryId: number, layerIndex: number): string;
  pickDirectory(title?: string): Promise<string | null>;
  saveTextFile(
    defaultName: string,
    content: string,
    filterName?: string,
    extensions?: string[],
  ): Promise<string | null>;
  revealInOs(entryId: number): Promise<void>;
  revealTargets(entryId: number): Promise<RevealTargetDto>;
  revealPath(path: string): Promise<void>;
  restoreToLastPath(entryId: number): Promise<{ restored: boolean; path: string }>;
  startOsDrag(entryIds: number[]): Promise<void>;
  copyFilesToOsClipboard(paths: string[]): Promise<number>;
  openInOs(entryId: number): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  startScan(
    rootId?: number,
    onProgress?: (status: ScanJobStatusDto) => void,
  ): Promise<ScanJobStatusDto>;
  getScanStatus(): Promise<ScanJobStatusDto>;
  logCrash(source: string, message: string, stack?: string): Promise<void>;
  getLastCrash(): Promise<CrashReportDto | null>;
  clearLastCrash(): Promise<void>;
  openCrashLog(): Promise<string | null>;
  privacyStatus(): Promise<PrivacyStatusDto>;
  privacySet(mode: PrivacyModeDto, categories: PrivacyCategoriesDto): Promise<PrivacyStatusDto>;
  privacyCapture(): Promise<PrivacyCaptureDto>;
  privacyQueue(): Promise<PrivacyQueueDto>;
  privacySend(ids?: string[] | null): Promise<PrivacySendResultDto>;
  privacyClearQueue(): Promise<{ removed: number }>;
  privacyDismissReminder(): Promise<PrivacyStatusDto>;
  checkUpdate(includePrerelease?: boolean): Promise<UpdateCheckResultDto>;
  listReleases(includePrerelease?: boolean): Promise<ReleasesFeedDto>;
  downloadInstallUpdate(
    downloadUrl: string,
    expectedSha256?: string | null,
  ): Promise<{ launched: boolean; path: string; bytes: number; sha256: string }>;
}

export type TrashPolicy = 'today' | '7d' | '14d' | '30d' | '60d' | 'forever';

export interface TrashEntryDto {
  id: number;
  title: string;
  ext: string;
  deletion_date: string;
  deletion_policy: TrashPolicy;
  trash_mode?: TrashBucketMode;
  is_vault_owned?: boolean;
  /** Optional cache key; previews fall back to the entry id when absent. */
  thumb_key?: string;
  folder_ids: string[];
  links: string[];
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
  lore?: string | null;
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
  relation_kind?: RelationKind;
  object: string;
  layer?: string;
  implicit?: boolean;
}

export interface GraphNeighborhoodDto {
  nodes: GraphNodeDto[];
  edges: GraphEdgeDto[];
}

export interface GraphOverviewNodeDto {
  key: string;
  kind: string;
  id: string;
  label?: string;
  ext?: string;
  thumb_key?: string;
  color?: string | null;
  degree: number;
}

export interface GraphOverviewDto {
  nodes: GraphOverviewNodeDto[];
  edges: GraphEdgeDto[];
  total_entries: number;
  connected_count: number;
  orphan_count: number;
  low_degree_count: number;
  edge_count: number;
  truncated: boolean;
}

export interface SnapshotDiffDto {
  snapshot_exists: boolean;
  added: number;
  removed: number;
  unchanged: number;
}

export interface SnapshotImportResult {
  dry_run: boolean;
  imported?: boolean;
  mode: 'merge' | 'replace' | string;
  format?: 'jsonl' | 'turtle' | string;
  added: number;
  removed: number;
  unchanged: number;
  records: number;
  record_count?: number;
  entries_imported?: number;
  by_kind?: Record<string, number>;
}

export interface VaultLeaveResult {
  left: boolean;
  verified: boolean;
  goodbye_dir: string;
  manifest_path: string;
  db_backup: string;
  jsonl_export: string;
  turtle_export: string;
  files: Array<{ path: string; size_bytes: number; sha256: string }>;
  total_bytes: number;
  removed_vault_dir: boolean;
  purged_app_data: boolean;
  deleted_credentials: number;
  purge_errors: string[];
}

export interface GitSyncResult {
  synced: boolean;
  repo_dir: string;
  initialized: boolean;
  branch: string;
  remote?: string | null;
  committed: boolean;
  pushed: boolean;
  up_to_date: boolean;
  commit_sha?: string;
  message?: string;
  files: Array<{ path: string; bytes: number }>;
  credentials?: string;
  force_push?: boolean;
}

export interface CloudHydrationResult {
  entry_id: number;
  provider: string;
  provider_label: string;
  hydrated: boolean;
  already_local: boolean;
  offline: boolean;
  timed_out: boolean;
  link_status_before: string;
  link_status: string;
  cached_thumb: boolean;
  timeout_secs: number;
  message: string;
}

export interface CloudTransferStatus {
  written: boolean;
  upload_confirmed: boolean;
  provider: string;
  provider_label: string;
  message: string;
}

export interface CloudSnapshotFileDto {
  path: string;
  size_bytes: number;
  sha256: string;
}

export interface CloudSnapshotBundleDto {
  bundle_dir: string;
  manifest_path?: string;
  restore_path: string;
  created_at: string;
  vault_name: string;
  provider: string;
  provider_label: string;
  files: CloudSnapshotFileDto[];
  total_bytes: number;
  transfer: CloudTransferStatus;
}

export interface CloudSnapshotBackupDto extends CloudSnapshotBundleDto {
  manifest_path: string;
  backup_root: string;
}

export interface CloudSnapshotListDto {
  folder: string;
  backup_root: string;
  count: number;
  bundles: CloudSnapshotBundleDto[];
}

export interface DeletionReviewEntryDto {
  entry_id: number;
  title: string;
  filename: string;
  rel_path: string;
  original_path?: string | null;
  size_bytes: number;
  link_status: string;
  ext: string;
}

export interface DeletionReviewDto {
  id: number;
  root_id: number | null;
  reason: string;
  status: string;
  created_at: string;
  entries: DeletionReviewEntryDto[];
}

export interface ScanJobStatusDto {
  running: boolean;
  phase: string;
  root_id: number | null;
  processed: number;
  total: number;
  inserted: number;
  updated: number;
  relinked: number;
  missing: number;
  ignored_junk: number;
  eagle_libraries_detected: string[];
  error: string | null;
  finished_seq: number;
}

export interface VolumeCheckDto {
  same_volume: boolean;
  src_volume: string;
  dst_volume: string;
  hardlink_supported: boolean;
  reason: string;
}

export interface ShadowReconcileItemDto {
  entry_id: number;
  title: string;
  filename: string;
  ext: string;
  original_path: string;
  parent_dir: string;
  size_bytes: number;
  shadow_rel_path: string;
  shadow_mode: string;
  original_missing_since: string | null;
  thumb_key: string;
}

export interface EagleSampleItemDto {
  id: string;
  name: string;
  ext: string;
  has_url: boolean;
}

export interface EagleGhostFolderDto {
  id: string;
  name: string;
  description: string;
  color: string | null;
  icon_color_name: string | null;
  tags: string[];
  quick_access: boolean;
  has_password: boolean;
  direct_count: number;
  recursive_count: number;
  sample_items: EagleSampleItemDto[];
  children: EagleGhostFolderDto[];
}

export interface EagleDiagnosticDto {
  severity: 'new_schema' | 'quirk_handled' | 'unsupported_ext' | 'warning' | 'error' | string;
  code: string;
  count: number;
  eagle_id: string | null;
  rel_path: string | null;
  summary: string;
  raw_excerpt: string | null;
  recommendation: string;
}

export interface EagleInspectionReportDto {
  library_path: string;
  library_name: string;
  application_version: string;
  total_assets: number;
  active_assets: number;
  deleted_assets: number;
  uncategorized_count: number;
  url_bookmarks: number;
  with_source_url_count: number;
  missing_media_count: number;
  total_size_bytes: number;
  folder_count: number;
  same_volume_check: VolumeCheckDto | null;
  ext_counts: Array<{ ext: string; count: number }>;
  tags_groups: Array<{ id: string; name: string; tags: string[] }>;
  history_tags: string[];
  folder_tree: EagleGhostFolderDto[];
  diagnostics: EagleDiagnosticDto[];
}

export interface EaglePortResultDto {
  library_path: string;
  port_mode: string;
  ported_count: number;
  updated_count: number;
  skipped_excluded: number;
  deleted_imported: number;
  folders_created: number;
  tags_created: number;
  links_imported: number;
  shadow_links_created: number;
  log_path: string;
  diagnostics: EagleDiagnosticDto[];
}

export interface EagleCleanupAuditDto {
  library_path: string;
  safe_to_delete_count: number;
  blocked_count: number;
  reclaimable_bytes: number;
  blocked_items: Array<{ entry_id: number; eagle_id: string; title: string; reason: string }>;
  safe_items: Array<{
    entry_id: number;
    eagle_id: string;
    title: string;
    shadow_mode: string;
    info_dir: string;
  }>;
}

export type TrashBucketMode = 'graveyard' | 'expire_vault_copy' | 'recycle_bin';

export interface UpdateCheckResultDto {
  channel: 'github' | 'ms_store';
  is_msix: boolean;
  update_available: boolean;
  current_version: string;
  latest_version: string;
  tag_name?: string;
  is_prerelease?: boolean;
  release_notes?: string;
  html_url?: string;
  update_url?: string;
  download_url?: string | null;
  sha256_url?: string | null;
  offline_cached?: boolean;
}

export interface ReleaseNoteItemDto {
  tag_name: string;
  version: string;
  name: string;
  prerelease: boolean;
  published_at: string;
  html_url: string;
  body: string;
  download_url?: string | null;
  sha256_url?: string | null;
}

export interface ReleasesFeedDto {
  offline_cached: boolean;
  synced_at?: string | null;
  current_version: string;
  latest_version: string;
  update_available: boolean;
  include_prerelease: boolean;
  is_msix: boolean;
  releases: ReleaseNoteItemDto[];
  total_cached: number;
}

export interface CustomFieldFilterDto {
  key: string;
  value: string;
  op?: 'contains' | 'eq' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists';
}
