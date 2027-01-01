import { create } from 'zustand';
import type { DomVisualizerId } from '@awe/core';
import { notifyAweDocumentChange } from '../awe/controllerBridge';
import { useAppPreferences } from './preferencesStore';
import { useConfirmStore } from './confirmStore';
import { isOnboardingComplete, loadOnboarding } from '../onboarding/onboardingState';
import {
  vaultTransport,
  type CloudSnapshotBackupDto,
  type CloudSnapshotListDto,
  type CloudHydrationResult,
  type CustomFieldDefDto,
  type CustomFieldType,
  type DeletionReviewDto,
  type EagleCleanupAuditDto,
  type EagleInspectionReportDto,
  type EaglePortResultDto,
  type EntryCardDto,
  type EntryDetailDto,
  type FolderTreeNodeDto,
  type GitSyncResult,
  type GalleryVaultInfoDto,
  type GroupHeaderDto,
  type ImportPathsResultDto,
  type OpSpec,
  type ResolvePathsResultDto,
  type RelinkItemDto,
  type ReverseImageResultDto,
  type RootDto,
  type SalvageWindowDto,
  type ScanJobStatusDto,
  type SearchFacetsDto,
  type SearchMode,
  type SearchWindowParams,
  type SearchWindowResult,
  type ShadowReconcileItemDto,
  type SmartFolderDto,
  type SnapshotDiffDto,
  type SnapshotImportResult,
  type VaultLeaveResult,
  type StateDelta,
  type TagDetailDto,
  type TagGroupDto,
  type TrashListByPolicyDto,
  type TrashPolicy,
  type VaultDiscoverDto,
  type VaultCheckPathResultDto,
  type VaultInfoDto,
  type VaultStatsDto,
} from '../transport';

export type ExtensionDisplayMode = 'none' | 'onImage' | 'belowImage' | 'onLabel';
export type GroupByMode =
  | 'none'
  | 'folder'
  | 'fileType'
  | 'dateModified'
  | 'dateCreated'
  | 'size'
  | 'name';
export type TreeLineStyle = 'classic' | 'clean' | 'none';
export type SettingsTargetTab =
  | 'general'
  | 'appearance'
  | 'ai'
  | 'language'
  | 'shortcuts'
  | 'workspace'
  | 'privacy'
  | 'about'
  | 'releases';

export interface KnownVaultEntry {
  vault_dir: string;
  name: string;
  entry_count?: number;
  exists?: boolean;
}

export interface GhostModeState {
  active: boolean;
  libraryPath: string;
  previousVaultDir: string | null;
  report: EagleInspectionReportDto | null;
  excludedFolderIds: string[];
  portMode: 'in_place_readonly' | 'hardlink_shadow' | 'copy_to_vault';
  includeTrashed: boolean;
}

export const DEFAULT_LIBRARY_VIEW_ORDER: ActiveViewKind[] = [
  'all',
  'uncategorized',
  'untagged',
  'tags',
  'salvage',
  'relations',
  'relink',
  'trash',
];

const KNOWN_VAULTS_KEY = 'vvault.knownVaults';
const VIEW_ORDER_KEY = 'vvault.libraryViewOrder';
const TREE_LINE_KEY = 'vvault.treeLineStyle';
const SESSION_STATE_KEY = 'vvault.sessionState.v1';
const VAULT_SESSIONS_KEY = 'vvault.vaultSessions.v2';
const GALLERY_SEED_KEY = 'vvault.galleryVault.seeded';

function hasSeededGalleryVault(): boolean {
  try {
    return localStorage.getItem(GALLERY_SEED_KEY) === '1';
  } catch {
    return false;
  }
}

function markGalleryVaultSeeded(): void {
  try {
    localStorage.setItem(GALLERY_SEED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

interface PersistedSessionState {
  lastVaultDir?: string | null;
  praxisPlatform?: 'desktop' | 'web' | 'mobile';
  colorMode?: 'dark' | 'light';
  aweVisualizer?: DomVisualizerId;
  treeLineStyle?: TreeLineStyle;
  libraryViewOrder?: ActiveViewKind[];
  libraryViewsExpanded?: boolean;
  activeView?: ActiveViewKind;
  activeFolderId?: string | null;
  selectedFolderIds?: string[];
  includeSubfolders?: boolean;
  searchText?: string;
  filters?: ActiveFiltersState;
  displayMode?: DisplayMode;
  thumbSize?: number;
  showFilterBar?: boolean;
  showName?: boolean;
  extensionDisplay?: ExtensionDisplayMode;
  groupBy?: GroupByMode;
  sortField?: SortField;
  sortOrder?: SortOrder;
}

interface PerVaultViewSession {
  activeView?: ActiveViewKind;
  activeFolderId?: string | null;
  selectedFolderIds?: string[];
  includeSubfolders?: boolean;
  searchText?: string;
  filters?: ActiveFiltersState;
  displayMode?: DisplayMode;
  thumbSize?: number;
  showFilterBar?: boolean;
  showName?: boolean;
  extensionDisplay?: ExtensionDisplayMode;
  groupBy?: GroupByMode;
  sortField?: SortField;
  sortOrder?: SortOrder;
}

interface GlobalShellSession {
  praxisPlatform?: 'desktop' | 'web' | 'mobile';
  colorMode?: 'dark' | 'light';
  aweVisualizer?: DomVisualizerId;
  treeLineStyle?: TreeLineStyle;
  libraryViewOrder?: ActiveViewKind[];
  libraryViewsExpanded?: boolean;
}

interface PersistedSessionsEnvelope {
  lastVaultDir?: string | null;
  global: GlobalShellSession;
  byVault: Record<string, PerVaultViewSession>;
}

function hasActiveFilters(f: ActiveFiltersState): boolean {
  return Boolean(
    f.colorHex ||
      f.tags.length > 0 ||
      f.fileTypes.length > 0 ||
      f.shape !== 'any' ||
      f.minWidth !== null ||
      f.maxWidth !== null ||
      f.minHeight !== null ||
      f.maxHeight !== null ||
      f.minSizeBytes !== null ||
      f.maxSizeBytes !== null ||
      f.hasNote !== 'any' ||
      f.hasLinks !== 'any' ||
      f.hasComments !== 'any' ||
      f.hasRelations !== 'any',
  );
}

function readSessionsEnvelope(): PersistedSessionsEnvelope {
  try {
    const rawV2 = localStorage.getItem(VAULT_SESSIONS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<PersistedSessionsEnvelope>;
      return {
        lastVaultDir: parsed.lastVaultDir ?? null,
        global: parsed.global && typeof parsed.global === 'object' ? parsed.global : {},
        byVault: parsed.byVault && typeof parsed.byVault === 'object' ? parsed.byVault : {},
      };
    }
    const rawV1 = localStorage.getItem(SESSION_STATE_KEY);
    if (rawV1) {
      const legacy = JSON.parse(rawV1) as PersistedSessionState;
      const last = legacy.lastVaultDir ?? null;
      const viewState: PerVaultViewSession = {
        activeView: legacy.activeView,
        activeFolderId: legacy.activeFolderId,
        selectedFolderIds: legacy.selectedFolderIds,
        includeSubfolders: legacy.includeSubfolders,
        searchText: legacy.searchText,
        filters: legacy.filters,
        displayMode: legacy.displayMode,
        thumbSize: legacy.thumbSize,
        showFilterBar: legacy.showFilterBar,
        showName: legacy.showName,
        extensionDisplay: legacy.extensionDisplay,
        groupBy: legacy.groupBy,
        sortField: legacy.sortField,
        sortOrder: legacy.sortOrder,
      };
      const migrated: PersistedSessionsEnvelope = {
        lastVaultDir: last,
        global: {
          praxisPlatform: legacy.praxisPlatform,
          colorMode: legacy.colorMode,
          aweVisualizer: legacy.aweVisualizer,
          treeLineStyle: legacy.treeLineStyle,
          libraryViewOrder: legacy.libraryViewOrder,
          libraryViewsExpanded: legacy.libraryViewsExpanded,
        },
        byVault: last ? { [normalizePathKey(last)]: viewState } : {},
      };
      localStorage.setItem(VAULT_SESSIONS_KEY, JSON.stringify(migrated));
      return migrated;
    }
  } catch {
    // ignore storage errors
  }
  return { lastVaultDir: null, global: {}, byVault: {} };
}

function loadSessionState(vaultDir?: string | null): PersistedSessionState {
  const env = readSessionsEnvelope();
  const targetDir = vaultDir !== undefined ? vaultDir : env.lastVaultDir;
  const vaultView = targetDir ? env.byVault[normalizePathKey(targetDir)] ?? {} : {};
  return {
    lastVaultDir: env.lastVaultDir,
    ...env.global,
    ...vaultView,
  };
}

function applyVaultViewSession(
  set: (partial: Partial<VaultStoreState>) => void,
  vaultDir: string | null,
): void {
  const env = readSessionsEnvelope();
  const v = vaultDir ? env.byVault[normalizePathKey(vaultDir)] : undefined;
  set({
    activeView: v?.activeView ?? 'all',
    activeFolderId: v?.activeFolderId ?? null,
    selectedFolderIds: Array.isArray(v?.selectedFolderIds) ? v!.selectedFolderIds : [],
    lastClickedFolderId: v?.activeFolderId ?? null,
    includeSubfolders: v?.includeSubfolders ?? true,
    searchText: v?.searchText ?? '',
    filters: v?.filters ? { ...DEFAULT_FILTERS, ...v.filters } : { ...DEFAULT_FILTERS },
    sortField: v?.sortField ?? 'modified_at',
    sortOrder: v?.sortOrder ?? 'desc',
    displayMode: v?.displayMode ?? 'river',
    thumbSize:
      typeof v?.thumbSize === 'number' ? Math.max(120, Math.min(340, v.thumbSize)) : 164,
    showFilterBar: v?.showFilterBar ?? false,
    showName: v?.showName ?? true,
    extensionDisplay: v?.extensionDisplay ?? 'onImage',
    groupBy: v?.groupBy ?? 'none',
  });
}

function folderTreeContainsId(nodes: FolderTreeNodeDto[], targetId: string): boolean {
  for (const n of nodes) {
    if (n.id === targetId) return true;
    if (n.children.length > 0 && folderTreeContainsId(n.children, targetId)) return true;
  }
  return false;
}

const VALID_VISUALIZERS: DomVisualizerId[] = [
  'awe.viz.edge-line',
  'awe.viz.seam-bands',
  'awe.viz.compass-dock',
  'awe.viz.flex-split',
];

const INITIAL_SESSION = loadSessionState();

function normalizePathKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function isGhostPath(p: string, ghostDir: string): boolean {
  const np = normalizePathKey(p);
  const ng = normalizePathKey(ghostDir);
  return np.includes('ghost_eagle_preview') || (ng.length > 0 && np.startsWith(ng));
}

function loadKnownVaultsFromStorage(): KnownVaultEntry[] {
  try {
    const raw = localStorage.getItem(KNOWN_VAULTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as KnownVaultEntry[]) : [];
  } catch {
    return [];
  }
}

function persistKnownVaults(list: KnownVaultEntry[]): void {
  try {
    localStorage.setItem(KNOWN_VAULTS_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

function mergeKnownVaults(
  existing: KnownVaultEntry[],
  incoming: KnownVaultEntry[],
  ghostDir: string,
): KnownVaultEntry[] {
  const byKey = new Map<string, KnownVaultEntry>();
  for (const item of [...existing, ...incoming]) {
    if (!item.vault_dir || isGhostPath(item.vault_dir, ghostDir)) continue;
    const key = normalizePathKey(item.vault_dir);
    const prev = byKey.get(key);
    byKey.set(key, {
      vault_dir: item.vault_dir,
      name: item.name || prev?.name || 'Vault',
      entry_count: item.entry_count ?? prev?.entry_count,
      exists: item.exists ?? prev?.exists,
    });
  }
  return Array.from(byKey.values());
}

function loadSavedViewOrder(): ActiveViewKind[] {
  try {
    const raw = localStorage.getItem(VIEW_ORDER_KEY);
    if (!raw) return [...DEFAULT_LIBRARY_VIEW_ORDER];
    const parsed = JSON.parse(raw) as ActiveViewKind[];
    if (!Array.isArray(parsed) || parsed.length === 0) return [...DEFAULT_LIBRARY_VIEW_ORDER];
    const valid = new Set(DEFAULT_LIBRARY_VIEW_ORDER);
    const cleaned = parsed.filter((v) => valid.has(v));
    for (const def of DEFAULT_LIBRARY_VIEW_ORDER) {
      if (!cleaned.includes(def)) cleaned.push(def);
    }
    return cleaned;
  } catch {
    return [...DEFAULT_LIBRARY_VIEW_ORDER];
  }
}

export type ActiveViewKind =
  | 'all'
  | 'uncategorized'
  | 'untagged'
  | 'relink'
  | 'tags'
  | 'relations'
  | 'salvage'
  | 'trash'
  | 'folder';

export type DisplayMode = 'grid' | 'landscape' | 'waterfall' | 'list' | 'justified' | 'river';
export type SortField =
  | 'modified_at'
  | 'created_at'
  | 'title'
  | 'size_bytes'
  | 'ext'
  | 'width'
  | 'random';
export type SortOrder = 'desc' | 'asc';
export type ShapeFilter = 'any' | 'horizontal' | 'vertical' | 'square';
export type TriFlag = 'any' | 'yes' | 'no';

export interface ActiveFiltersState {
  tags: string[];
  fileTypes: string[];
  colorHex: string | null;
  colorTolerance: number;
  shape: ShapeFilter;
  minWidth: number | null;
  maxWidth: number | null;
  minHeight: number | null;
  maxHeight: number | null;
  minSizeBytes: number | null;
  maxSizeBytes: number | null;
  hasNote: TriFlag;
  hasLinks: TriFlag;
  hasComments: TriFlag;
  hasRelations: TriFlag;
  customFields: Array<{ key: string; value: string; op?: 'contains' | 'eq' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists' }>;
}

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastOptions {
  actions?: ToastAction[];
  durationMs?: number;
  persistent?: boolean;
}

export interface ToastItem {
  id: string;
  message: string;
  variant: 'info' | 'success' | 'error';
  actions?: ToastAction[];
  durationMs?: number;
  persistent?: boolean;
}

export interface AiBatchDescriptionItem {
  entry_id: number;
  title: string;
  description: string;
  cached?: boolean;
  cache_source?: 'description' | 'knowledge' | string;
  sheet?: number | null;
  tile?: number | null;
}

export interface AiBatchDescriptionSkippedItem {
  entry_id: number;
  title: string;
  reason: string;
}

export interface AiBatchDescriptionOutcome {
  items: AiBatchDescriptionItem[];
  skipped_items: AiBatchDescriptionSkippedItem[];
  requested_count: number;
  described_count: number;
  cached_count: number;
  sheets_sent: number;
  estimated_tokens_used: number;
  detail_tier: string;
}

export interface AiOrganizeTagSuggestion {
  name: string;
  is_new: boolean;
}

export interface AiOrganizeFolderSuggestion {
  folder_id: string | null;
  name: string;
  path?: string;
  score?: number;
  is_new?: boolean;
  reason?: string | null;
}

export interface AiOrganizeItem {
  entry_id: number;
  title: string;
  suggested_tags: AiOrganizeTagSuggestion[];
  suggested_folders: AiOrganizeFolderSuggestion[];
  used_text_context?: boolean;
  engine?: string;
  provider_id?: string;
  model?: string;
}

export interface AiOrganizeOutcome {
  items: AiOrganizeItem[];
  skipped_items: Array<{ entry_id: number; title: string; reason: string }>;
  requested_count: number;
  engine?: string;
  provider_id?: string;
  model?: string;
}

export const DEFAULT_FILTERS: ActiveFiltersState = {
  tags: [],
  fileTypes: [],
  colorHex: null,
  colorTolerance: 0.335, // 33% match strictness default
  shape: 'any',
  minWidth: null,
  maxWidth: null,
  minHeight: null,
  maxHeight: null,
  minSizeBytes: null,
  maxSizeBytes: null,
  hasNote: 'any',
  hasLinks: 'any',
  hasComments: 'any',
  hasRelations: 'any',
  customFields: [],
};

function hasActiveSearchOrFilters(state: {
  searchText: string;
  filters: ActiveFiltersState;
}): boolean {
  return (
    state.searchText.trim().length > 0 ||
    JSON.stringify(state.filters) !== JSON.stringify(DEFAULT_FILTERS)
  );
}

const PAGE_SIZE = 100;

export interface VaultStoreState {
  connected: boolean;
  connectionError: string | null;
  busy: boolean;
  stats: VaultStatsDto | null;
  vaultInfo: VaultInfoDto | null;
  roots: RootDto[];
  smartFolders: SmartFolderDto[];
  relinkQueue: RelinkItemDto[];
  deletionReviews: DeletionReviewDto[];
  folders: FolderTreeNodeDto[];
  tags: TagDetailDto[];
  tagGroups: TagGroupDto[];
  fieldDefs: CustomFieldDefDto[];
  pinnedFieldIds: number[];
  facets: SearchFacetsDto | null;
  ops: OpSpec[];

  activeView: ActiveViewKind;
  activeFolderId: string | null;
  selectedFolderIds: string[];
  lastClickedFolderId: string | null;
  revealFolderRequest: { folderId: string; nonce: number } | null;
  includeSubfolders: boolean;
  searchText: string;
  searchMode: SearchMode;
  groupHeaders: GroupHeaderDto[];
  lastRouteProfile: string | null;
  searchRefining: boolean;
  lowConfidenceCount: number;
  expandedConcepts: string[];
  reverseImageFilter: {
    entryId?: number;
    imageBase64?: string;
    label: string;
    mode: 'all' | 'duplicates' | 'cropped';
  } | null;
  filters: ActiveFiltersState;
  sortField: SortField;
  sortOrder: SortOrder;
  displayMode: DisplayMode;
  thumbSize: number;
  showFilterBar: boolean;
  showName: boolean;
  extensionDisplay: ExtensionDisplayMode;
  groupBy: GroupByMode;
  treeLineStyle: TreeLineStyle;
  libraryViewOrder: ActiveViewKind[];
  libraryViewsExpanded: boolean;

  knownVaults: KnownVaultEntry[];
  vaultPresets: Array<{ id: string; label: string; path: string; base_dir: string }>;
  ghostVaultDir: string;
  ghostMode: GhostModeState;
  recentTags: string[];
  docUndoDepth: number;
  docRedoDepth: number;

  totalCount: number;
  querySeq: number;
  cardsByIndex: Record<number, EntryCardDto>;
  loadedPages: Record<number, boolean>;
  loadingPages: Record<number, boolean>;

  selectedIds: number[];
  activeLeadEntryId: number | null;
  lastClickedIndex: number | null;
  selectedDetail: EntryDetailDto | null;
  detailLoading: boolean;

  vaultModalOpen: boolean;
  onboardingOpen: boolean;
  commandPaletteOpen: boolean;
  emmetModalOpen: boolean;
  emmetParentId: string | null;
  settingsModalOpen: boolean;
  settingsRequestedTab: SettingsTargetTab | null;
  filtersModalOpen: boolean;
  manageTagsModalOpen: boolean;
  manageFoldersModalOpen: boolean;
  customizerFolder: FolderTreeNodeDto | null;
  folderDeleteModal: { open: boolean; folderId: string | null; folderIds: string[]; folderName: string };
  lightboxEntryId: number | null;
  lightboxDetail: EntryDetailDto | null;
  lightboxInitialTimestampMs: number | null;
  praxisPlatform: 'desktop' | 'web' | 'mobile';
  colorMode: 'dark' | 'light';
  aweVisualizer: DomVisualizerId;
  scanProgress: ScanJobStatusDto | null;
  shadowGuardOpen: boolean;
  shadowQueue: ShadowReconcileItemDto[];
  eagleModalOpen: boolean;
  eaglePresetPath: string;
  trashData: TrashListByPolicyDto;
  salvageData: SalvageWindowDto;
  createFolderModal: { open: boolean; parentId: string | null };
  aiFolderSuggestionsCache: Record<string, Array<{ folder_id: string | null; name: string; is_new?: boolean }>>;
  aiTagSuggestionsCache: Record<string, string[]>;
  toasts: ToastItem[];
  pendingLooseDrop: { paths: string[]; parentDirs: string[]; resolve?: () => void } | null;

  addToast: (
    message: string,
    variant?: ToastItem['variant'],
    options?: ToastOptions,
  ) => void;
  dismissToast: (id: string) => void;
  setVaultModalOpen: (open: boolean) => void;
  setOnboardingOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setEmmetModalOpen: (open: boolean, parentId?: string | null) => void;
  setSettingsModalOpen: (open: boolean) => void;
  openSettingsAt: (tab: SettingsTargetTab) => void;
  setSettingsRequestedTab: (tab: SettingsTargetTab | null) => void;
  setFiltersModalOpen: (open: boolean) => void;
  setManageTagsModalOpen: (open: boolean) => void;
  setManageFoldersModalOpen: (open: boolean) => void;
  setAiFolderSuggestionsCache: (key: string, items: Array<{ folder_id: string | null; name: string; is_new?: boolean }>) => void;
  setAiTagSuggestionsCache: (key: string, items: string[]) => void;
  setCustomizerFolder: (folder: FolderTreeNodeDto | null) => void;
  setFolderDeleteModal: (state: {
    open: boolean;
    folderId: string | null;
    folderIds?: string[];
    folderName: string;
  }) => void;
  setShowName: (show: boolean) => void;
  setExtensionDisplay: (mode: ExtensionDisplayMode) => void;
  setGroupBy: (mode: GroupByMode) => void;
  setTreeLineStyle: (style: TreeLineStyle) => void;
  setLibraryViewOrder: (order: ActiveViewKind[]) => void;
  setLibraryViewsExpanded: (expanded: boolean) => void;
  selectFolders: (folderIds: string[], activePrimary?: string | null) => Promise<void>;
  setSelectionIds: (entryIds: number[]) => void;
  selectAllInGallery: () => void;
  moveFolder: (folderId: string, newParentId: string | null) => Promise<void>;
  customizeFolder: (
    folderId: string,
    patch: { icon?: string; color?: string; line_color?: string },
  ) => Promise<void>;
  batchDeleteTags: (tagIds: number[]) => Promise<void>;
  updateTagGroup: (groupId: string, patch: { name?: string; color?: string }) => Promise<void>;
  switchVault: (vaultDir: string) => Promise<void>;
  deleteVault: (vaultDir: string) => Promise<void>;
  leaveVault: (options?: { purgeAppData?: boolean }) => Promise<VaultLeaveResult | null>;
  removeKnownVault: (vaultDir: string) => void;
  refreshKnownVaults: () => Promise<void>;
  renameVault: (vaultDir: string, newName: string) => Promise<void>;
  relocateKnownVault: (oldVaultDir: string, newVaultDir: string) => Promise<void>;
  enterEagleGhostMode: (libraryPath: string) => Promise<void>;
  setGhostPortMode: (mode: 'in_place_readonly' | 'hardlink_shadow' | 'copy_to_vault') => void;
  setGhostIncludeTrashed: (val: boolean) => void;
  toggleGhostExcludedFolder: (folderId: string) => void;
  commitEagleGhostToVault: (targetVaultDir?: string, newVaultName?: string) => Promise<void>;
  exitEagleGhostMode: () => Promise<void>;
  notifyDocumentEdit: () => void;
  openLightbox: (entryId: number, initialTimestampMs?: number | null) => void;
  closeLightbox: () => void;
  clearLightboxInitialTimestamp: () => void;
  setPraxisPlatform: (platform: 'desktop' | 'web' | 'mobile') => void;
  setColorMode: (mode: 'dark' | 'light') => void;
  setAweVisualizer: (visualizer: DomVisualizerId) => void;
  setShadowGuardOpen: (open: boolean) => void;
  setEagleModalOpen: (open: boolean, presetPath?: string) => void;
  reconcileShadows: (autoOpenModal?: boolean) => Promise<void>;
  refreshDeletionReviews: () => Promise<void>;
  resolveDeletionReview: (
    reviewId: number,
    resolution: 'restore' | 'remove',
    confirm?: string,
  ) => Promise<boolean>;
  resolveShadowBatch: (
    entryIds: number[],
    resolution: 'restore' | 'keep_managed' | 'trash',
    policy?: TrashPolicy,
  ) => Promise<void>;
  setRootShadowEnabled: (rootId: number, enabled: boolean) => Promise<void>;
  setRootMirrorFolders: (rootId: number, enabled: boolean) => Promise<void>;
  createSmartFolder: (name: string) => Promise<void>;
  deleteSmartFolder: (id: string) => Promise<void>;
  applySmartFolder: (sf: SmartFolderDto) => Promise<void>;
  inspectEagleLibrary: (libraryPath: string) => Promise<EagleInspectionReportDto>;
  portEagleLibrary: (params: {
    libraryPath: string;
    portMode: 'hardlink_shadow' | 'in_place_readonly' | 'copy_to_vault';
    excludedFolderIds: string[];
    includeTrashed: boolean;
  }) => Promise<EaglePortResultDto>;
  auditEagleCleanup: (libraryPath: string) => Promise<EagleCleanupAuditDto>;
  executeEagleCleanup: (libraryPath: string, confirmToken: string) => Promise<void>;
  setCreateFolderModal: (state: { open: boolean; parentId: string | null }) => void;

  bootstrap: () => Promise<void>;
  refreshSidebarData: (skipStatsInfo?: boolean) => Promise<void>;
  refreshSidebarSlice: (slice: 'tags' | 'folders' | 'fields' | 'relink' | 'all') => Promise<void>;
  fetchWindow: (offset: number, reset?: boolean) => Promise<void>;
  ensureRangeLoaded: (startIndex: number, endIndex: number) => void;
  applyDelta: (delta: StateDelta) => Promise<void>;

  setView: (view: ActiveViewKind, folderId?: string | null) => Promise<void>;
  setIncludeSubfolders: (val: boolean) => Promise<void>;
  setSearchText: (text: string) => Promise<void>;
  setSearchMode: (mode: SearchMode) => Promise<void>;
  runReverseImageSearch: (params: {
    entryId?: number;
    imageBase64?: string;
    label: string;
    mode?: 'all' | 'duplicates' | 'cropped';
  }) => Promise<void>;
  clearReverseImageSearch: () => Promise<void>;
  regenEntryThumbs: (entryIds?: number[], exts?: string[], force?: boolean) => Promise<void>;
  runEntryOcr: (entryIds?: number[], limit?: number) => Promise<void>;
  updateFilters: (patch: Partial<ActiveFiltersState>) => Promise<void>;
  clearFilters: () => Promise<void>;
  setSort: (field: SortField, order?: SortOrder) => Promise<void>;
  setDisplayMode: (mode: DisplayMode) => void;
  setThumbSize: (px: number) => void;
  setShowFilterBar: (show: boolean) => void;
  requestRevealFolder: (folderId: string) => void;

  selectEntry: (entryId: number, index: number, mods?: { ctrl?: boolean; shift?: boolean }) => Promise<void>;
  setActiveLeadEntryId: (entryId: number | null) => void;
  togglePinField: (fieldId: number) => Promise<void>;
  loadPinnedFieldIds: () => Promise<void>;
  clearSelection: () => void;
  loadEntryDetail: (entryId: number) => Promise<void>;

  createVault: (vaultDir: string, name: string) => Promise<void>;
  openVault: (vaultDir: string) => Promise<void>;
  backupVault: () => Promise<void>;
  addRoot: (label: string, absPath: string) => Promise<void>;
  removeRoot: (rootId: number) => Promise<void>;
  scanRoots: (rootId?: number) => Promise<void>;
  importExternalPaths: (
    paths: string[],
    options?: { skipLooseNudge?: boolean },
  ) => Promise<(ImportPathsResultDto & { entry_ids: number[] }) | null>;
  resolvePendingLooseDrop: (
    action: 'attach_parent' | 'copy_anyway' | 'cancel',
    switchToToast?: boolean,
  ) => Promise<void>;
  unassignAllFolders: (entryIds: number[]) => Promise<void>;
  clearTagsFromEntries: (entryIds: number[]) => Promise<void>;
  createVirtualEntry: (title: string, fileType: string, note?: string) => Promise<void>;
  createFolder: (name: string, parentId?: string | null) => Promise<string | null>;
  renameFolder: (folderId: string, name: string) => Promise<void>;
  assignEntriesToFolder: (folderId: string, entryIds: number[]) => Promise<void>;
  ensureFolderPathAndAssign: (entryIds: number[], path: string) => Promise<string | null>;
  unassignEntriesFromFolder: (folderId: string, entryIds: number[]) => Promise<void>;
  updateEntryMeta: (entryId: number, title?: string, note?: string) => Promise<void>;
  appendNoteTexts: (updates: Array<{ entry_id: number; text: string }>) => Promise<void>;
  renameEntryOnDisk: (entryId: number, newFilename: string) => Promise<void>;
  setEntryLinks: (entryId: number, links: string[]) => Promise<void>;
  setEntryPalette: (entryId: number, colors: string[]) => Promise<void>;
  createAndAssignTag: (entryIds: number[], tagName: string) => Promise<void>;
  assignTags: (entryIds: number[], tagIds: number[]) => Promise<void>;
  unassignTags: (entryIds: number[], tagIds: number[]) => Promise<void>;
  defineField: (def: {
    key: string;
    label: string;
    field_type: CustomFieldType;
    options?: string[];
    scope?: 'global' | 'local';
    entry_ids?: number[];
  }) => Promise<void>;
  setFieldVisibility: (entryIds: number[], fieldDefId: number, hidden: boolean) => Promise<void>;
  setFieldValue: (entryId: number, fieldId: number, value: unknown) => Promise<void>;
  addRelation: (params: {
    subject_kind: string;
    subject_id: string;
    predicate: string;
    object_kind: string;
    object_id: string;
  }) => Promise<void>;
  removeRelation: (relationId: number) => Promise<void>;
  requestTrashEntries: (
    entryIds: number[],
    explicitPolicy?: TrashPolicy,
    trashMode?: import('../transport').TrashBucketMode,
  ) => Promise<boolean>;
  softDeleteEntries: (
    entryIds: number[],
    policy?: TrashPolicy,
    trashMode?: import('../transport').TrashBucketMode,
  ) => Promise<void>;
  restoreEntries: (entryIds: number[]) => Promise<void>;
  loadTrash: () => Promise<void>;
  setTrashPolicy: (entryIds: number[], folderIds: string[], policy: TrashPolicy) => Promise<void>;
  restoreFromTrash: (
    entryIds: number[],
    folderIds: string[],
    restoreContents?: boolean,
  ) => Promise<void>;
  purgeFromTrash: (entryIds: number[], folderIds: string[]) => Promise<void>;
  softDeleteFolder: (folderId: string, policy: TrashPolicy) => Promise<void>;
  batchTrashFolders: (folderIds: string[], policy: TrashPolicy) => Promise<void>;
  loadSalvage: (offset?: number, limit?: number) => Promise<void>;
  restoreSalvage: (salvageId: number) => Promise<void>;
  deleteSalvage: (salvageId: number) => Promise<void>;
  generateSalvageLore: (salvageId: number, force?: boolean) => Promise<string | null>;
  addComment: (
    entryId: number,
    text: string,
    rect: { x: number; y: number; w: number; h: number },
    timeline?: {
      time_start_ms?: number | null;
      time_end_ms?: number | null;
      frame_index?: number | null;
      fps?: number | null;
    },
  ) => Promise<void>;
  deleteComment: (entryId: number, commentId: string) => Promise<void>;
  addAnnotation: (
    entryId: number,
    annotation: {
      kind: string;
      text?: string;
      geometry: Record<string, unknown>;
      style?: Record<string, unknown>;
      time_start_ms?: number | null;
      time_end_ms?: number | null;
      frame_index?: number | null;
      frame_end?: number | null;
      fps?: number | null;
      page_index?: number | null;
    },
  ) => Promise<string | null>;
  updateAnnotation: (
    entryId: number,
    annotationId: string,
    patch: {
      kind?: string;
      text?: string;
      geometry?: Record<string, unknown>;
      style?: Record<string, unknown>;
      time_start_ms?: number | null;
      time_end_ms?: number | null;
      clear_time_end?: boolean;
      frame_index?: number | null;
      frame_end?: number | null;
      fps?: number | null;
      page_index?: number | null;
    },
  ) => Promise<boolean>;
  deleteAnnotation: (entryId: number, annotationId: string) => Promise<void>;
  extractExternalMetadata: (entryId: number) => Promise<boolean>;
  hydrateCloudEntry: (entryId: number) => Promise<CloudHydrationResult | null>;
  createTag: (name: string, groupId?: string | null, color?: string | null) => Promise<void>;
  updateTag: (
    tagId: number,
    patch: {
      name?: string;
      color?: string;
      group_id?: string | null;
      description?: string;
      aliases?: string[];
    },
  ) => Promise<void>;
  deleteTag: (tagId: number) => Promise<void>;
  mergeTags: (sourceTagId: number, targetTagId: number) => Promise<void>;
  linkTagParent: (childTagId: number, parentTagId: number) => Promise<void>;
  createTagGroup: (name: string, color: string) => Promise<void>;
  ingestClipboard: (
    text?: string | null,
    html?: string | null,
    imageBase64?: string | null,
    imageExt?: string | null,
  ) => Promise<void>;
  aiDescribeEntry: (entryId: number, force?: boolean) => Promise<string | null>;
  aiBatchDescribe: (
    entryIds: number[],
    options?: {
      detailTier?: 'fast_4x4' | 'detailed_2x2' | 'deep_1x1';
      force?: boolean;
    },
  ) => Promise<AiBatchDescriptionOutcome>;
  aiOrganizeEntries: (entryIds: number[]) => Promise<AiOrganizeOutcome>;
  aiSuggestTags: (entryId: number) => Promise<string[]>;
  aiSuggestFolders: (entryId: number) => Promise<Array<{
    folder_id: string | null;
    name: string;
    score: number;
    path?: string;
    is_new?: boolean;
  }>>;
  duplicateEntries: (entryIds: number[], folderOverride?: string[] | null) => Promise<number[]>;
  duplicateFolders: (folderIds: string[], targetParentId?: string | null) => Promise<string[]>;
  applyFolderAssignments: (
    entryIds: number[],
    addFolderIds: string[],
    removeFolderIds: string[],
  ) => Promise<void>;
  moveEntriesBetweenFolders: (
    entryIds: number[],
    fromFolderId: string | null,
    toFolderId: string,
  ) => Promise<void>;
  reorderFolders: (parentId: string | null, orderedIds: string[]) => Promise<void>;
  exportSnapshot: (format: 'jsonl' | 'turtle') => Promise<string | null>;
  importSnapshot: (
    format: 'jsonl' | 'turtle',
    inPath: string,
    options?: { mode?: 'merge' | 'replace'; dryRun?: boolean },
  ) => Promise<SnapshotImportResult | null>;
  checkSnapshotDiff: () => Promise<SnapshotDiffDto | null>;
  gitSyncSnapshot: (options: {
    repoDir: string;
    remoteUrl?: string;
    message?: string;
  }) => Promise<GitSyncResult | null>;
  backupSnapshotToCloud: (folder: string) => Promise<CloudSnapshotBackupDto | null>;
  listCloudSnapshots: (folder: string) => Promise<CloudSnapshotListDto | null>;
  runDotOp: (op: string, params?: Record<string, unknown>) => Promise<unknown>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

function buildSearchParams(
  s: VaultStoreState,
  offset: number,
  querySeq: number,
): SearchWindowParams {
  const {
    filters,
    activeView,
    activeFolderId,
    selectedFolderIds,
    includeSubfolders,
    searchText,
    sortField,
    sortOrder,
  } = s;
  const folderIds =
    activeView === 'folder'
      ? selectedFolderIds.length > 0
        ? selectedFolderIds
        : activeFolderId
          ? [activeFolderId]
          : []
      : [];
  return {
    text: searchText.trim() ? searchText : null,
    folder_id: folderIds.length === 1 ? folderIds[0] : null,
    folder_ids: folderIds,
    include_subfolders: includeSubfolders,
    tags: filters.tags,
    file_types: filters.fileTypes,
    color_hex: filters.colorHex,
    color_tolerance: filters.colorHex ? filters.colorTolerance : null,
    shape: filters.shape === 'any' ? null : filters.shape,
    min_width: filters.minWidth,
    max_width: filters.maxWidth,
    min_height: filters.minHeight,
    max_height: filters.maxHeight,
    min_size_bytes: filters.minSizeBytes,
    max_size_bytes: filters.maxSizeBytes,
    has_note: filters.hasNote === 'any' ? null : filters.hasNote,
    has_links: filters.hasLinks === 'any' ? null : filters.hasLinks,
    has_comments: filters.hasComments === 'any' ? null : filters.hasComments,
    has_relations: filters.hasRelations === 'any' ? null : filters.hasRelations,
    custom_fields: filters.customFields.length > 0 ? filters.customFields : null,
    special_view:
      activeView === 'uncategorized' || activeView === 'untagged' ? activeView : null,
    sort_field: sortField,
    sort_order: sortOrder,
    sort_seed: sortField === 'random' ? querySeq : null,
    group_by: s.groupBy !== 'none' ? s.groupBy : null,
    search_mode: s.searchMode,
    offset,
    limit: PAGE_SIZE,
    query_seq: querySeq,
  };
}

function persistSessionStateFromStore(s: VaultStoreState, overrideLastVaultDir?: string | null): void {
  try {
    const env = readSessionsEnvelope();
    const curDir = s.vaultInfo?.vault_dir;
    const isRealCur = Boolean(
      curDir && !s.ghostMode.active && !isGhostPath(curDir, s.ghostVaultDir),
    );
    const nextLastVaultDir =
      overrideLastVaultDir !== undefined
        ? overrideLastVaultDir
        : isRealCur && curDir
          ? curDir
          : env.lastVaultDir ?? null;

    const nextByVault = { ...env.byVault };
    const saveKeyDir =
      overrideLastVaultDir === undefined && isRealCur && curDir ? curDir : null;
    if (saveKeyDir) {
      nextByVault[normalizePathKey(saveKeyDir)] = {
        activeView: s.activeView,
        activeFolderId: s.activeFolderId,
        selectedFolderIds: s.selectedFolderIds,
        includeSubfolders: s.includeSubfolders,
        searchText: s.searchText,
        filters: s.filters,
        displayMode: s.displayMode,
        thumbSize: s.thumbSize,
        showFilterBar: s.showFilterBar,
        showName: s.showName,
        extensionDisplay: s.extensionDisplay,
        groupBy: s.groupBy,
        sortField: s.sortField,
        sortOrder: s.sortOrder,
      };
    }

    const nextEnvelope: PersistedSessionsEnvelope = {
      lastVaultDir: nextLastVaultDir,
      global: {
        praxisPlatform: s.praxisPlatform,
        colorMode: s.colorMode,
        aweVisualizer: s.aweVisualizer,
        treeLineStyle: s.treeLineStyle,
        libraryViewOrder: s.libraryViewOrder,
        libraryViewsExpanded: s.libraryViewsExpanded,
      },
      byVault: nextByVault,
    };
    localStorage.setItem(VAULT_SESSIONS_KEY, JSON.stringify(nextEnvelope));
  } catch {
    // ignore storage errors
  }
}

export const useVaultStore = create<VaultStoreState>((set, get) => ({
  connected: false,
  connectionError: null,
  busy: false,
  stats: null,
  vaultInfo: null,
  roots: [],
  smartFolders: [],
  relinkQueue: [],
  deletionReviews: [],
  folders: [],
  tags: [],
  tagGroups: [],
  fieldDefs: [],
  pinnedFieldIds: [],
  facets: null,
  ops: [],

  activeView: INITIAL_SESSION.activeView ?? 'all',
  activeFolderId: INITIAL_SESSION.activeFolderId ?? null,
  selectedFolderIds: Array.isArray(INITIAL_SESSION.selectedFolderIds)
    ? INITIAL_SESSION.selectedFolderIds
    : [],
  lastClickedFolderId: INITIAL_SESSION.activeFolderId ?? null,
  revealFolderRequest: null,
  includeSubfolders: INITIAL_SESSION.includeSubfolders ?? true,
  searchText: INITIAL_SESSION.searchText ?? '',
  searchMode: 'auto',
  groupHeaders: [],
  lastRouteProfile: null,
  searchRefining: false,
  lowConfidenceCount: 0,
  expandedConcepts: [],
  reverseImageFilter: null,
  filters: INITIAL_SESSION.filters
    ? { ...DEFAULT_FILTERS, ...INITIAL_SESSION.filters }
    : { ...DEFAULT_FILTERS },
  sortField: INITIAL_SESSION.sortField ?? 'modified_at',
  sortOrder: INITIAL_SESSION.sortOrder ?? 'desc',
  displayMode: INITIAL_SESSION.displayMode ?? 'river',
  thumbSize:
    typeof INITIAL_SESSION.thumbSize === 'number'
      ? Math.max(120, Math.min(340, INITIAL_SESSION.thumbSize))
      : 164,
  showFilterBar: INITIAL_SESSION.showFilterBar ?? false,
  showName: INITIAL_SESSION.showName ?? true,
  extensionDisplay: INITIAL_SESSION.extensionDisplay ?? 'onImage',
  groupBy: INITIAL_SESSION.groupBy ?? 'none',
  treeLineStyle: (() => {
    if (
      INITIAL_SESSION.treeLineStyle === 'classic' ||
      INITIAL_SESSION.treeLineStyle === 'clean' ||
      INITIAL_SESSION.treeLineStyle === 'none'
    ) {
      return INITIAL_SESSION.treeLineStyle;
    }
    try {
      const saved = localStorage.getItem(TREE_LINE_KEY) as TreeLineStyle | null;
      if (saved === 'classic' || saved === 'clean' || saved === 'none') return saved;
    } catch {
      // ignore
    }
    return 'classic';
  })(),
  libraryViewOrder: Array.isArray(INITIAL_SESSION.libraryViewOrder)
    ? INITIAL_SESSION.libraryViewOrder
    : loadSavedViewOrder(),
  libraryViewsExpanded: INITIAL_SESSION.libraryViewsExpanded ?? false,

  knownVaults: loadKnownVaultsFromStorage(),
  vaultPresets: [],
  ghostVaultDir: '',
  ghostMode: {
    active: false,
    libraryPath: '',
    previousVaultDir: null,
    report: null,
    excludedFolderIds: [],
    portMode: 'in_place_readonly',
    includeTrashed: false,
  },
  recentTags: [],
  docUndoDepth: 0,
  docRedoDepth: 0,

  totalCount: 0,
  querySeq: 0,
  cardsByIndex: {},
  loadedPages: {},
  loadingPages: {},

  selectedIds: [],
  activeLeadEntryId: null,
  lastClickedIndex: null,
  selectedDetail: null,
  detailLoading: false,

  vaultModalOpen: false,
  onboardingOpen: !isOnboardingComplete(loadOnboarding()),
  commandPaletteOpen: false,
  emmetModalOpen: false,
  emmetParentId: null,
  settingsModalOpen: false,
  settingsRequestedTab: null,
  filtersModalOpen: false,
  manageTagsModalOpen: false,
  manageFoldersModalOpen: false,
  customizerFolder: null,
  folderDeleteModal: { open: false, folderId: null, folderIds: [], folderName: '' },
  lightboxEntryId: null,
  lightboxDetail: null,
  lightboxInitialTimestampMs: null,
  praxisPlatform:
    INITIAL_SESSION.praxisPlatform ??
    (vaultTransport.runtimeKind === 'tauri' ? 'desktop' : 'web'),
  colorMode: INITIAL_SESSION.colorMode ?? 'dark',
  aweVisualizer: (() => {
    if (INITIAL_SESSION.aweVisualizer && VALID_VISUALIZERS.includes(INITIAL_SESSION.aweVisualizer)) {
      return INITIAL_SESSION.aweVisualizer;
    }
    try {
      const saved = localStorage.getItem('vvault.aweVisualizer') as DomVisualizerId | null;
      if (saved && VALID_VISUALIZERS.includes(saved)) return saved;
    } catch {
      // ignore storage errors
    }
    return 'awe.viz.edge-line';
  })(),
  scanProgress: null,
  shadowGuardOpen: false,
  shadowQueue: [],
  eagleModalOpen: false,
  eaglePresetPath: '',
  trashData: { entries: [], folders: [] },
  salvageData: { total_count: 0, window: [] },
  createFolderModal: { open: false, parentId: null },
  aiFolderSuggestionsCache: {},
  aiTagSuggestionsCache: {},
  toasts: [],
  pendingLooseDrop: null,

  addToast: (message, variant = 'info', options = {}) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({
      toasts: [...s.toasts.slice(-4), { id, message, variant, ...options }],
    }));
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setVaultModalOpen: (open) => set({ vaultModalOpen: open }),
  setOnboardingOpen: (open) => set({ onboardingOpen: open }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setEmmetModalOpen: (open, parentId = null) =>
    set({ emmetModalOpen: open, emmetParentId: open ? parentId : null }),
  setSettingsModalOpen: (open) => set({ settingsModalOpen: open }),
  openSettingsAt: (tab) => set({ settingsRequestedTab: tab, settingsModalOpen: true }),
  setSettingsRequestedTab: (tab) => set({ settingsRequestedTab: tab }),
  setFiltersModalOpen: (open) => set({ filtersModalOpen: open }),
  setManageTagsModalOpen: (open) => set({ manageTagsModalOpen: open }),
  setManageFoldersModalOpen: (open) => set({ manageFoldersModalOpen: open }),
  setAiFolderSuggestionsCache: (key, items) =>
    set((s) => ({ aiFolderSuggestionsCache: { ...s.aiFolderSuggestionsCache, [key]: items } })),
  setAiTagSuggestionsCache: (key, items) =>
    set((s) => ({ aiTagSuggestionsCache: { ...s.aiTagSuggestionsCache, [key]: items } })),
  setCustomizerFolder: (customizerFolder) => set({ customizerFolder }),
  setFolderDeleteModal: (folderDeleteModal) =>
    set({
      folderDeleteModal: {
        ...folderDeleteModal,
        folderIds:
          folderDeleteModal.folderIds && folderDeleteModal.folderIds.length > 0
            ? folderDeleteModal.folderIds
            : folderDeleteModal.folderId
              ? [folderDeleteModal.folderId]
              : [],
      },
    }),
  setShowName: (showName) => {
    set({ showName });
    persistSessionStateFromStore(get());
  },
  setExtensionDisplay: (extensionDisplay) => {
    set({ extensionDisplay });
    persistSessionStateFromStore(get());
  },
  setGroupBy: (groupBy) => {
    set({ groupBy, groupHeaders: [] });
    persistSessionStateFromStore(get());
    void get().fetchWindow(0, true);
  },
  setTreeLineStyle: (treeLineStyle) => {
    try {
      localStorage.setItem(TREE_LINE_KEY, treeLineStyle);
    } catch {
      // ignore
    }
    set({ treeLineStyle });
    persistSessionStateFromStore(get());
  },
  setLibraryViewOrder: (libraryViewOrder) => {
    try {
      localStorage.setItem(VIEW_ORDER_KEY, JSON.stringify(libraryViewOrder));
    } catch {
      // ignore
    }
    set({ libraryViewOrder });
    persistSessionStateFromStore(get());
  },
  setLibraryViewsExpanded: (libraryViewsExpanded) => {
    set({ libraryViewsExpanded });
    persistSessionStateFromStore(get());
  },
  requestRevealFolder: (folderId) => {
    set((state) => ({
      revealFolderRequest: {
        folderId,
        nonce: (state.revealFolderRequest?.nonce ?? 0) + 1,
      },
    }));
  },
  selectFolders: async (folderIds, activePrimary) => {
    const primary = activePrimary ?? folderIds[0] ?? null;
    set({
      activeView: folderIds.length > 0 ? 'folder' : 'all',
      activeFolderId: primary,
      selectedFolderIds: folderIds,
      lastClickedFolderId: primary,
      selectedIds: [],
      selectedDetail: null,
      lastClickedIndex: null,
    });
    persistSessionStateFromStore(get());
    await get().fetchWindow(0, true);
  },
  setSelectionIds: (entryIds) => {
    set({ selectedIds: entryIds, selectedDetail: null, detailLoading: false });
    if (entryIds.length === 1) {
      void get().loadEntryDetail(entryIds[0]);
    }
  },
  selectAllInGallery: () => {
    const ids = Object.values(get().cardsByIndex).map((c) => c.id);
    set({ selectedIds: ids, selectedDetail: ids.length === 1 ? get().selectedDetail : null });
    if (ids.length === 1) {
      void get().loadEntryDetail(ids[0]);
    }
  },
  notifyDocumentEdit: () => {
    set((s) => ({ docUndoDepth: s.docUndoDepth + 1, docRedoDepth: 0 }));
    notifyAweDocumentChange();
  },
  openLightbox: (entryId, initialTimestampMs) => {
    const sel = get().selectedDetail;
    const seeded = sel && sel.id === entryId ? sel : null;
    let resolvedTs = initialTimestampMs ?? null;
    if (resolvedTs === null) {
      for (const card of Object.values(get().cardsByIndex)) {
        if (card.id === entryId && card.matched_timestamp_ms != null) {
          resolvedTs = card.matched_timestamp_ms;
          break;
        }
      }
    }
    set({ lightboxEntryId: entryId, lightboxDetail: seeded, lightboxInitialTimestampMs: resolvedTs });
    void get().loadEntryDetail(entryId);
  },
  closeLightbox: () => set({ lightboxEntryId: null, lightboxDetail: null, lightboxInitialTimestampMs: null }),
  clearLightboxInitialTimestamp: () => set({ lightboxInitialTimestampMs: null }),
  setPraxisPlatform: (praxisPlatform) => {
    set({ praxisPlatform });
    persistSessionStateFromStore(get());
  },
  setColorMode: (colorMode) => {
    set({ colorMode });
    persistSessionStateFromStore(get());
  },
  setAweVisualizer: (aweVisualizer) => {
    try {
      localStorage.setItem('vvault.aweVisualizer', aweVisualizer);
    } catch {
      // ignore storage errors
    }
    set({ aweVisualizer });
    persistSessionStateFromStore(get());
  },
  setCreateFolderModal: (createFolderModal) => set({ createFolderModal }),
  setShadowGuardOpen: (shadowGuardOpen) => set({ shadowGuardOpen }),
  setEagleModalOpen: (eagleModalOpen, presetPath) =>
    set((s) => ({
      eagleModalOpen,
      eaglePresetPath: presetPath !== undefined ? presetPath : s.eaglePresetPath,
    })),

  bootstrap: async () => {
    try {
      const boot = await vaultTransport.bootstrap();
      let stats = boot.stats;
      let vaultInfo = boot.vault_info;
      let hydratedFromBootstrap = Boolean(
        stats.vault_open && boot.roots && boot.folders && boot.tags,
      );
      let discovered: VaultDiscoverDto | null = null;
      let gallery: GalleryVaultInfoDto | undefined;
      let autoGalleryCreated = false;
      let missingLastVault: string | null = null;
      const onboarding = loadOnboarding();
      const allowGallerySeed =
        (onboarding.galleryComplete && !onboarding.gallerySkipped) ||
        hasSeededGalleryVault();

      // Auto-reopen the last vault, then fall back to the default Gallery Vault.
      if (!stats.vault_open) {
        hydratedFromBootstrap = false;
        const lastVaultDir = loadSessionState().lastVaultDir;
        let openedLast = false;
        if (lastVaultDir && !isGhostPath(lastVaultDir, get().ghostVaultDir)) {
          const checked = await vaultTransport
            .query<VaultCheckPathResultDto[]>('vault.check_paths', { paths: [lastVaultDir] })
            .catch(() => []);
          const hit = checked[0];
          if (hit?.exists) {
            await vaultTransport.dispatch('vault.open', { vault_dir: lastVaultDir });
            openedLast = true;
          } else {
            missingLastVault = lastVaultDir;
            persistSessionStateFromStore(get(), null);
            const missingKey = normalizePathKey(lastVaultDir);
            const updatedKnown = get().knownVaults.map((v) =>
              normalizePathKey(v.vault_dir) === missingKey ? { ...v, exists: false } : v,
            );
            persistKnownVaults(updatedKnown);
            set({ knownVaults: updatedKnown });
          }
        }

        if (!openedLast) {
          discovered = await vaultTransport
            .query<VaultDiscoverDto>('vault.discover')
            .catch(() => null);
          gallery = discovered?.gallery_vault;
        }

        if (
          !openedLast &&
          gallery &&
          (gallery.exists || (allowGallerySeed && gallery.roots.length > 0))
        ) {
          try {
            if (gallery.exists) {
              await vaultTransport.dispatch('vault.open', { vault_dir: gallery.vault_dir });
            } else {
              await vaultTransport.dispatch('vault.create', {
                vault_dir: gallery.vault_dir,
                name: gallery.label,
              });
              autoGalleryCreated = true;
              for (const root of gallery.roots) {
                await vaultTransport
                  .dispatch('root.add', {
                    label: root.label,
                    abs_path: root.path,
                    watch_enabled: true,
                    shadow_enabled: false,
                  })
                  .catch(() => null);
              }
              markGalleryVaultSeeded();
            }
            persistSessionStateFromStore(get(), gallery.vault_dir);
          } catch (err) {
            get().addToast(
              `Could not prepare the Gallery Vault: ${err instanceof Error ? err.message : String(err)}`,
              'error',
            );
          }
        }

        [stats, vaultInfo] = await Promise.all([
          vaultTransport.query<VaultStatsDto>('vault.stats'),
          vaultTransport.query<VaultInfoDto>('vault.info'),
        ]);
      }

      set({
        connected: true,
        connectionError: null,
        stats,
        vaultInfo,
        ...(stats.vault_open ? { vaultModalOpen: false } : {}),
      });

      if (stats.vault_open) {
        if (hydratedFromBootstrap) {
          const fw = boot.first_window;
          const nextCards: Record<number, EntryCardDto> = {};
          const nextLoaded: Record<number, boolean> = {};
          if (fw && Array.isArray(fw.window)) {
            fw.window.forEach((card, i) => {
              nextCards[(fw.offset ?? 0) + i] = card;
            });
            nextLoaded[Math.floor((fw.offset ?? 0) / PAGE_SIZE)] = true;
          }
          set({
            roots: boot.roots ?? [],
            folders: boot.folders ?? [],
            tags: boot.tags ?? [],
            tagGroups: boot.tag_groups ?? [],
            fieldDefs: boot.field_defs ?? [],
            facets: boot.facets ?? null,
            ...(fw &&
            get().activeView === 'all' &&
            !get().searchText.trim() &&
            !hasActiveFilters(get().filters)
              ? {
                  totalCount: fw.total_count ?? 0,
                  cardsByIndex: nextCards,
                  loadedPages: nextLoaded,
                  loadingPages: {},
                  querySeq: Math.max(1, get().querySeq),
                }
              : {}),
          });
          // Re-fetch active view window if user restored a filtered/folder/special view
          if (
            get().activeView !== 'all' ||
            Boolean(get().searchText.trim()) ||
            hasActiveFilters(get().filters) ||
            get().sortField !== 'modified_at' ||
            get().sortOrder !== 'desc'
          ) {
            await get().fetchWindow(0, true);
          }
          void vaultTransport
            .query<RelinkItemDto[]>('root.relink_queue')
            .then((rq) => set({ relinkQueue: rq }))
            .catch(() => {});
        } else {
          await Promise.all([get().fetchWindow(0, true), get().refreshSidebarData(true)]);
        }
        // Validate restored folder selection against the opened vault's folders
        const after = get();
        if (after.activeView === 'folder') {
          const targets =
            after.selectedFolderIds.length > 0
              ? after.selectedFolderIds
              : after.activeFolderId
                ? [after.activeFolderId]
                : [];
          const validTargets = targets.filter((fid) => folderTreeContainsId(after.folders, fid));
          if (validTargets.length === 0) {
            set({
              activeView: 'all',
              activeFolderId: null,
              selectedFolderIds: [],
              lastClickedFolderId: null,
            });
            await get().fetchWindow(0, true);
          }
        }
        persistSessionStateFromStore(get());
        if (autoGalleryCreated && gallery) {
          get().addToast(
            `Gallery Vault ready with ${gallery.roots.length} gallery folder(s)`,
            'success',
          );
        }
      } else {
        set({
          roots: [],
          folders: [],
          tags: [],
          fieldDefs: [],
  pinnedFieldIds: [],
          facets: null,
          relinkQueue: [],
          totalCount: 0,
          cardsByIndex: {},
          loadedPages: {},
        });
        if (missingLastVault) {
          set({ vaultModalOpen: true });
          get().addToast(
            `Last vault not found at ${missingLastVault}. Relocate or select a vault.`,
            'error',
          );
        }
      }

      // Defer discovery, detached Gallery Vault provisioning, catalog loading, and
      // Shadow Guard reconciliation until after the first gallery window paints.
      void (async () => {
        let backgroundDiscover = discovered;
        if (!backgroundDiscover) {
          backgroundDiscover = await vaultTransport
            .query<VaultDiscoverDto>('vault.discover')
            .catch(() => null);
        }
        const backgroundGallery = backgroundDiscover?.gallery_vault;

        if (
          !hasSeededGalleryVault() &&
          allowGallerySeed &&
          backgroundGallery &&
          backgroundGallery.roots.length > 0
        ) {
          try {
            await vaultTransport.dispatch('vault.provision_gallery', {
              vault_dir: backgroundGallery.vault_dir,
              name: backgroundGallery.label,
              roots: backgroundGallery.roots,
            });
            markGalleryVaultSeeded();
            if (!backgroundGallery.exists) {
              backgroundDiscover = await vaultTransport
                .query<VaultDiscoverDto>('vault.discover')
                .catch(() => backgroundDiscover);
            }
          } catch (err) {
            get().addToast(
              `Could not prepare the Gallery Vault: ${err instanceof Error ? err.message : String(err)}`,
              'error',
            );
          }
        }

        const existingPaths = get().knownVaults.map((v) => v.vault_dir);
        const [opsRes, pathChecks] = await Promise.all([
          vaultTransport.ops().catch(() => null),
          existingPaths.length > 0
            ? vaultTransport
                .query<VaultCheckPathResultDto[]>('vault.check_paths', { paths: existingPaths })
                .catch(() => [])
            : Promise.resolve([] as VaultCheckPathResultDto[]),
        ]);
        const ghostDir = backgroundDiscover?.ghost_vault_dir ?? get().ghostVaultDir;
        const incoming: KnownVaultEntry[] = (backgroundDiscover?.detected ?? []).map((d) => ({
          ...d,
          exists: true,
        }));
        const curStats = get().stats;
        const curInfo = get().vaultInfo;
        if (
          curStats?.vault_open &&
          curInfo?.vault_dir &&
          !isGhostPath(curInfo.vault_dir, ghostDir)
        ) {
          incoming.unshift({
            vault_dir: curInfo.vault_dir,
            name: curInfo.vault_name ?? 'Vault',
            entry_count: curStats.total_entries,
            exists: true,
          });
        }
        const checkMap = new Map(
          pathChecks.map((c) => [normalizePathKey(c.vault_dir), c] as const),
        );
        const checkedKnown = get().knownVaults.map((kv) => {
          const chk = checkMap.get(normalizePathKey(kv.vault_dir));
          if (!chk) return kv;
          return {
            ...kv,
            exists: chk.exists,
            name: chk.name ?? kv.name,
            entry_count: chk.entry_count ?? kv.entry_count,
          };
        });
        const merged = mergeKnownVaults(checkedKnown, incoming, ghostDir);
        persistKnownVaults(merged);
        set((st) => ({
          ops: opsRes ?? st.ops,
          vaultPresets: backgroundDiscover?.presets ?? st.vaultPresets,
          ghostVaultDir: ghostDir,
          knownVaults: merged,
        }));
        if (curStats?.vault_open) {
          void get().reconcileShadows(true);
          void get().refreshDeletionReviews();
        }

        const activeGallery = backgroundDiscover?.gallery_vault;
        if (
          curStats?.vault_open &&
          curInfo?.vault_dir &&
          activeGallery &&
          normalizePathKey(curInfo.vault_dir) === normalizePathKey(activeGallery.vault_dir) &&
          curStats.total_entries === 0 &&
          curStats.total_roots > 0 &&
          !get().scanProgress?.running
        ) {
          setTimeout(() => {
            void get().scanRoots();
          }, 120);
        }
      })();
    } catch (err) {
      set({
        connected: false,
        connectionError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  refreshSidebarSlice: async (slice) => {
    const { stats } = get();
    if (!stats?.vault_open) return;
    if (slice === 'all') {
      await get().refreshSidebarData();
      return;
    }
    try {
      if (slice === 'tags') {
        const [tags, tagGroups] = await Promise.all([
          vaultTransport.query<TagDetailDto[]>('tag.list_all'),
          vaultTransport.query<TagGroupDto[]>('tag.list_groups'),
        ]);
        set({ tags, tagGroups });
      } else if (slice === 'folders') {
        const [folders, smartFolders] = await Promise.all([
          vaultTransport.query<FolderTreeNodeDto[]>('folder.tree_with_counts'),
          vaultTransport.query<SmartFolderDto[]>('smart_folder.list').catch(() => [] as SmartFolderDto[]),
        ]);
        set({ folders, smartFolders });
      } else if (slice === 'fields') {
        const fieldDefs = await vaultTransport.query<CustomFieldDefDto[]>('field.list_defs');
        set({ fieldDefs });
      } else if (slice === 'relink') {
        const relinkQueue = await vaultTransport.query<RelinkItemDto[]>('root.relink_queue');
        set({ relinkQueue });
      }
    } catch {
      // ignore transient slice refresh errors
    }
  },

  refreshSidebarData: async (skipStatsInfo = false) => {
    const { stats, vaultInfo } = get();
    if (!stats?.vault_open) return;
    try {
      const [nextStats, info, roots, folders, smartFolders, tags, tagGroups, fieldDefs, facets, relinkQueue] =
        await Promise.all([
          skipStatsInfo ? Promise.resolve(stats) : vaultTransport.query<VaultStatsDto>('vault.stats'),
          skipStatsInfo && vaultInfo
            ? Promise.resolve(vaultInfo)
            : vaultTransport.query<VaultInfoDto>('vault.info'),
          vaultTransport.query<RootDto[]>('root.list'),
          vaultTransport.query<FolderTreeNodeDto[]>('folder.tree_with_counts'),
          vaultTransport.query<SmartFolderDto[]>('smart_folder.list').catch(() => [] as SmartFolderDto[]),
          vaultTransport.query<TagDetailDto[]>('tag.list_all'),
          vaultTransport.query<TagGroupDto[]>('tag.list_groups'),
          vaultTransport.query<CustomFieldDefDto[]>('field.list_defs'),
          vaultTransport.query<SearchFacetsDto>('search.facets'),
          vaultTransport.query<RelinkItemDto[]>('root.relink_queue'),
        ]);
      set({
        stats: nextStats,
        vaultInfo: info,
        roots,
        folders,
        smartFolders,
        tags,
        tagGroups,
        fieldDefs,
        facets,
        relinkQueue,
      });
      void get().loadPinnedFieldIds();
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  fetchWindow: async (offset: number, reset = false) => {
    const s = get();
    if (!s.stats?.vault_open) return;

    const page = Math.floor(offset / PAGE_SIZE);
    const alignedOffset = page * PAGE_SIZE;

    const nextSeq = reset ? s.querySeq + 1 : s.querySeq;
    if (reset) {
      set({
        querySeq: nextSeq,
        cardsByIndex: {},
        loadedPages: {},
        loadingPages: { [page]: true },
      });
    } else {
      if (s.loadedPages[page] || s.loadingPages[page]) return;
      set((st) => ({ loadingPages: { ...st.loadingPages, [page]: true } }));
    }

    try {
      const curState = get();
      const shouldProgressiveSemantic =
        reset &&
        alignedOffset === 0 &&
        Boolean(curState.searchText.trim()) &&
        curState.groupBy === 'none' &&
        (curState.searchMode === 'auto' ||
          curState.searchMode === 'hybrid' ||
          curState.searchMode === 'semantic');

      const params = buildSearchParams(curState, alignedOffset, nextSeq);
      if (shouldProgressiveSemantic) {
        params.skip_semantic = true;
      }
      const res = await vaultTransport.query<SearchWindowResult>(
        'search.window',
        params as unknown as Record<string, unknown>,
      );

      // Monotonic querySeq guard: drop out-of-order stale window results
      if (res.query_seq < get().querySeq) {
        return;
      }

      set((st) => {
        const nextCards = reset ? {} : { ...st.cardsByIndex };
        res.window.forEach((card, i) => {
          nextCards[res.offset + i] = card;
        });
        const nextLoaded = reset ? {} : { ...st.loadedPages };
        nextLoaded[page] = true;
        const nextLoading = { ...st.loadingPages };
        delete nextLoading[page];
        return {
          totalCount: res.total_count,
          cardsByIndex: nextCards,
          loadedPages: nextLoaded,
          loadingPages: nextLoading,
          groupHeaders: res.group_headers ?? [],
          lastRouteProfile: res.route_profile ?? null,
          searchRefining: shouldProgressiveSemantic,
          lowConfidenceCount: res.low_confidence_count ?? 0,
          expandedConcepts: res.expanded_concepts ?? [],
        };
      });

      if (reset && alignedOffset === 0) {
        const after = get();
        if (after.selectedIds.length > 0 && after.totalCount > 0) {
          const cards = Object.values(after.cardsByIndex);
          const visibleIds = new Set(cards.map((card) => card.id));
          const anySelectionVisible = after.selectedIds.some((id) => visibleIds.has(id));
          const allResultsLoaded = cards.length >= after.totalCount;
          if (!anySelectionVisible && allResultsLoaded && hasActiveSearchOrFilters(after)) {
            const anchor = Math.max(
              0,
              Math.min(after.totalCount - 1, after.lastClickedIndex ?? 0),
            );
            let nearest: { index: number; id: number } | null = null;
            for (const [indexKey, card] of Object.entries(after.cardsByIndex)) {
              const index = Number(indexKey);
              if (
                !nearest ||
                Math.abs(index - anchor) < Math.abs(nearest.index - anchor)
              ) {
                nearest = { index, id: card.id };
              }
            }
            if (nearest) {
              set({ selectedIds: [nearest.id], lastClickedIndex: nearest.index });
              void get().loadEntryDetail(nearest.id);
            }
          }
        }
      }

      if (shouldProgressiveSemantic) {
        const semParams = buildSearchParams(get(), 0, nextSeq);
        semParams.skip_semantic = false;
        void vaultTransport
          .query<SearchWindowResult & { semantic_fused?: boolean }>(
            'search.window',
            semParams as unknown as Record<string, unknown>,
          )
          .then((semRes) => {
            if (semRes.query_seq !== get().querySeq) return;
            if (!semRes.semantic_fused) {
              set({ searchRefining: false });
              return;
            }
            const nextCards: Record<number, EntryCardDto> = {};
            const seenIds = new Set<number>();
            let writeIdx = semRes.offset;
            for (const card of semRes.window) {
              if (seenIds.has(card.id)) continue;
              seenIds.add(card.id);
              nextCards[writeIdx] = card;
              writeIdx += 1;
            }
            set((cur) => ({
              querySeq: cur.querySeq + 1,
              totalCount: semRes.total_count,
              cardsByIndex: nextCards,
              loadedPages: { 0: true },
              loadingPages: {},
              lastRouteProfile: semRes.route_profile ?? null,
              searchRefining: false,
              lowConfidenceCount: semRes.low_confidence_count ?? 0,
              expandedConcepts: semRes.expanded_concepts ?? [],
            }));
          })
          .catch(() => {
            if (nextSeq === get().querySeq) set({ searchRefining: false });
          });
      }
    } catch (err) {
      set((st) => {
        const nextLoading = { ...st.loadingPages };
        delete nextLoading[page];
        return { loadingPages: nextLoading, searchRefining: false };
      });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  ensureRangeLoaded: (startIndex, endIndex) => {
    const s = get();
    if (!s.stats?.vault_open || s.totalCount === 0) return;
    if (s.searchRefining && startIndex > 0) return;
    const clampedEnd = Math.min(s.totalCount - 1, Math.max(0, endIndex));
    const startPage = Math.max(0, Math.floor(startIndex / PAGE_SIZE));
    const endPage = Math.max(startPage, Math.floor(clampedEnd / PAGE_SIZE));
    for (let p = startPage; p <= endPage; p += 1) {
      if (!s.loadedPages[p] && !s.loadingPages[p]) {
        void get().fetchWindow(p * PAGE_SIZE, false);
      }
    }
  },

  applyDelta: async (delta) => {
    const st = get();
    const updatedSet = new Set(delta.updated_entry_ids);
    const removedSet = new Set(delta.removed_entry_ids);

    if (removedSet.size > 0) {
      await get().fetchWindow(0, true);
      set((cur) => ({
        selectedIds: cur.selectedIds.filter((id) => !removedSet.has(id)),
        selectedDetail:
          cur.selectedDetail && removedSet.has(cur.selectedDetail.id) ? null : cur.selectedDetail,
      }));
    } else if (updatedSet.size > 0) {
      try {
        const freshCards = await vaultTransport.query<EntryCardDto[]>('entry.get_batch_cards', {
          entry_ids: Array.from(updatedSet),
        });
        const cardMap = new Map(freshCards.map((c) => [c.id, c]));
        set((cur) => {
          const next = { ...cur.cardsByIndex };
          for (const [idxKey, existing] of Object.entries(next)) {
            const replacement = cardMap.get(existing.id);
            if (replacement) {
              next[Number(idxKey)] = replacement;
            }
          }
          return { cardsByIndex: next };
        });

        const selected = st.selectedDetail;
        if (selected && updatedSet.has(selected.id)) {
          await get().loadEntryDetail(selected.id);
        }
      } catch {
        // Fallback: safe reset if batch lookup fails
        await get().fetchWindow(0, true);
      }
    }

    if (delta.facets_dirty || delta.folders_dirty) {
      await get().refreshSidebarData();
    } else if (st.stats?.vault_open) {
      const nextStats = await vaultTransport.query<VaultStatsDto>('vault.stats');
      set({ stats: nextStats });
    }
    const curView = get().activeView;
    if (curView === 'trash') {
      void get().loadTrash();
    } else if (curView === 'salvage') {
      void get().loadSalvage();
    }
  },

  setView: async (view, folderId = null) => {
    set({
      activeView: view,
      activeFolderId: view === 'folder' ? folderId : null,
      selectedFolderIds: view === 'folder' && folderId ? [folderId] : [],
      lastClickedFolderId: view === 'folder' ? folderId : null,
      selectedIds: [],
      selectedDetail: null,
      lastClickedIndex: null,
    });
    persistSessionStateFromStore(get());
    if (view === 'relink') {
      const rq = await vaultTransport.query<RelinkItemDto[]>('root.relink_queue');
      set({ relinkQueue: rq });
    } else if (view === 'trash') {
      await get().loadTrash();
    } else if (view === 'salvage') {
      await get().loadSalvage();
    } else if (view === 'tags' || view === 'relations') {
      await get().refreshSidebarData();
    } else {
      await get().fetchWindow(0, true);
    }
  },

  setIncludeSubfolders: async (val) => {
    set({ includeSubfolders: val });
    persistSessionStateFromStore(get());
    await get().fetchWindow(0, true);
  },

  setSearchText: async (text) => {
    set({ searchText: text });
    persistSessionStateFromStore(get());
    await get().fetchWindow(0, true);
  },

  updateFilters: async (patch) => {
    set((s) => ({ filters: { ...s.filters, ...patch } }));
    persistSessionStateFromStore(get());
    await get().fetchWindow(0, true);
  },

  clearFilters: async () => {
    set({ filters: { ...DEFAULT_FILTERS }, searchText: '' });
    persistSessionStateFromStore(get());
    await get().fetchWindow(0, true);
  },

  setSort: async (field, order) => {
    set((s) => ({
      sortField: field,
      sortOrder: order ?? (s.sortField === field ? (s.sortOrder === 'desc' ? 'asc' : 'desc') : 'desc'),
    }));
    persistSessionStateFromStore(get());
    await get().fetchWindow(0, true);
  },

  setDisplayMode: (displayMode) => {
    set({ displayMode });
    persistSessionStateFromStore(get());
  },
  setThumbSize: (thumbSize) => {
    set({ thumbSize: Math.max(120, Math.min(340, thumbSize)) });
    persistSessionStateFromStore(get());
  },
  setShowFilterBar: (showFilterBar) => {
    set({ showFilterBar });
    persistSessionStateFromStore(get());
  },

  selectEntry: async (entryId, index, mods = {}) => {
    const s = get();
    let nextSelected: number[];
    let anchor = index;

    if (mods.shift && s.lastClickedIndex !== null) {
      const lo = Math.min(s.lastClickedIndex, index);
      const hi = Math.max(s.lastClickedIndex, index);
      const rangeIds: number[] = [];
      for (let i = lo; i <= hi; i += 1) {
        const card = s.cardsByIndex[i];
        if (card) rangeIds.push(card.id);
      }
      nextSelected = rangeIds.length > 0 ? rangeIds : [entryId];
      anchor = s.lastClickedIndex;
    } else if (mods.ctrl) {
      const exists = s.selectedIds.includes(entryId);
      nextSelected = exists
        ? s.selectedIds.filter((id) => id !== entryId)
        : [...s.selectedIds, entryId];
    } else {
      nextSelected = [entryId];
    }

    set({ selectedIds: nextSelected, activeLeadEntryId: entryId, lastClickedIndex: anchor });

    if (nextSelected.length === 1) {
      await get().loadEntryDetail(nextSelected[0]);
    } else {
      set({ selectedDetail: null, detailLoading: false });
    }
  },

  setActiveLeadEntryId: (entryId) => set({ activeLeadEntryId: entryId }),

  loadPinnedFieldIds: async () => {
    try {
      const settings = await vaultTransport.query<Record<string, unknown>>('vault.settings');
      const raw = settings?.pinned_field_ids;
      if (Array.isArray(raw)) {
        const ids = raw
          .map((v) => Number(v))
          .filter((n) => Number.isFinite(n) && n > 0);
        set({ pinnedFieldIds: Array.from(new Set(ids)) });
      } else {
        set({ pinnedFieldIds: [] });
      }
    } catch {
      // ignore
    }
  },

  togglePinField: async (fieldId) => {
    const cur = get().pinnedFieldIds;
    const next = cur.includes(fieldId) ? cur.filter((id) => id !== fieldId) : [...cur, fieldId];
    set({ pinnedFieldIds: next });
    try {
      await vaultTransport.dispatch('settings.set', {
        key: 'pinned_field_ids',
        value: next,
      });
    } catch {
      set({ pinnedFieldIds: cur });
    }
  },

  clearSelection: () => set({ selectedIds: [], activeLeadEntryId: null, selectedDetail: null, lastClickedIndex: null }),

  loadEntryDetail: async (entryId) => {
    set({ detailLoading: true });
    try {
      const detail = await vaultTransport.query<EntryDetailDto>('entry.get_detail', {
        entry_id: entryId,
      });
      const st = get();
      const patch: Partial<VaultStoreState> = { detailLoading: false };
      if (st.selectedIds.length === 1 && st.selectedIds[0] === entryId) {
        patch.selectedDetail = detail;
      }
      if (st.lightboxEntryId === entryId) {
        patch.lightboxDetail = detail;
      }
      set(patch);
    } catch (err) {
      set({ detailLoading: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  createVault: async (vaultDir, name) => {
    set({ busy: true });
    try {
      persistSessionStateFromStore(get());
      await vaultTransport.dispatch('vault.create', { vault_dir: vaultDir, name });
      applyVaultViewSession(set, vaultDir);
      persistSessionStateFromStore(get(), vaultDir);
      set({ docUndoDepth: 0, docRedoDepth: 0 });
      await get().bootstrap();
      set({ vaultModalOpen: false, busy: false });
      get().addToast(`Created vault "${name}"`, 'success');
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  openVault: async (vaultDir) => {
    set({ busy: true });
    try {
      persistSessionStateFromStore(get());
      await vaultTransport.dispatch('vault.open', { vault_dir: vaultDir });
      if (!isGhostPath(vaultDir, get().ghostVaultDir)) {
        applyVaultViewSession(set, vaultDir);
        persistSessionStateFromStore(get(), vaultDir);
      }
      set({ docUndoDepth: 0, docRedoDepth: 0 });
      await get().bootstrap();
      set({ vaultModalOpen: false, busy: false });
      get().addToast('Opened vault', 'success');
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  switchVault: async (vaultDir) => {
    if (get().ghostMode.active) {
      set((s) => ({ ghostMode: { ...s.ghostMode, active: false, report: null } }));
    }
    await get().openVault(vaultDir);
  },

  deleteVault: async (vaultDir) => {
    set({ busy: true });
    try {
      const res = await vaultTransport.dispatch<{ deleted: boolean; closed_active: boolean }>(
        'vault.delete',
        { vault_dir: vaultDir },
      );
      get().removeKnownVault(vaultDir);
      if (res.payload.closed_active) {
        set({
          stats: null,
          vaultInfo: null,
          roots: [],
          folders: [],
          tags: [],
          tagGroups: [],
          cardsByIndex: {},
          loadedPages: {},
          loadingPages: {},
          totalCount: 0,
          selectedIds: [],
          selectedDetail: null,
        });
      }
      await get().bootstrap();
      set({ busy: false });
      get().addToast(`Deleted vault "${vaultDir}"`, 'success');
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  leaveVault: async (options = {}) => {
    const currentDir = get().vaultInfo?.vault_dir ?? null;
    set({ busy: true });
    try {
      const outcome = await vaultTransport.dispatch<VaultLeaveResult>('vault.leave', {
        ...(currentDir ? { vault_dir: currentDir } : {}),
        purge_app_data: options.purgeAppData ?? true,
        confirm: 'LEAVE',
      });
      if (currentDir) get().removeKnownVault(currentDir);
      set({
        stats: null,
        vaultInfo: null,
        roots: [],
        folders: [],
        tags: [],
        tagGroups: [],
        cardsByIndex: {},
        loadedPages: {},
        loadingPages: {},
        totalCount: 0,
        selectedIds: [],
        selectedDetail: null,
        lightboxEntryId: null,
        lightboxDetail: null,
        lightboxInitialTimestampMs: null,
        settingsModalOpen: false,
        busy: false,
      });
      await get().bootstrap();
      get().addToast(`Goodbye bundle saved to ${outcome.payload.goodbye_dir}`, 'success');
      return outcome.payload;
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  removeKnownVault: (vaultDir) => {
    const key = normalizePathKey(vaultDir);
    const next = get().knownVaults.filter((v) => normalizePathKey(v.vault_dir) !== key);
    persistKnownVaults(next);
    const prevSession = loadSessionState();
    if (prevSession.lastVaultDir && normalizePathKey(prevSession.lastVaultDir) === key) {
      persistSessionStateFromStore(get(), null);
    }
    set({ knownVaults: next });
  },

  refreshKnownVaults: async () => {
    try {
      const existingPaths = get().knownVaults.map((v) => v.vault_dir);
      const [discovered, checks] = await Promise.all([
        vaultTransport.query<VaultDiscoverDto>('vault.discover').catch(() => null),
        existingPaths.length > 0
          ? vaultTransport
              .query<VaultCheckPathResultDto[]>('vault.check_paths', { paths: existingPaths })
              .catch(() => [])
          : Promise.resolve([] as VaultCheckPathResultDto[]),
      ]);
      const ghostDir = discovered?.ghost_vault_dir ?? get().ghostVaultDir;
      const checkMap = new Map(checks.map((c) => [normalizePathKey(c.vault_dir), c] as const));
      const updatedExisting = get().knownVaults.map((kv) => {
        const chk = checkMap.get(normalizePathKey(kv.vault_dir));
        if (!chk) return kv;
        return {
          ...kv,
          exists: chk.exists,
          name: chk.name ?? kv.name,
          entry_count: chk.entry_count ?? kv.entry_count,
        };
      });
      const incoming: KnownVaultEntry[] = (discovered?.detected ?? []).map((d) => ({
        ...d,
        exists: true,
      }));
      const curStats = get().stats;
      const curInfo = get().vaultInfo;
      if (
        curStats?.vault_open &&
        curInfo?.vault_dir &&
        !isGhostPath(curInfo.vault_dir, ghostDir)
      ) {
        incoming.unshift({
          vault_dir: curInfo.vault_dir,
          name: curInfo.vault_name ?? 'Vault',
          entry_count: curStats.total_entries,
          exists: true,
        });
      }
      const merged = mergeKnownVaults(updatedExisting, incoming, ghostDir);
      persistKnownVaults(merged);
      set((st) => ({
        vaultPresets: discovered?.presets ?? st.vaultPresets,
        ghostVaultDir: ghostDir,
        knownVaults: merged,
      }));
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  renameVault: async (vaultDir, newName) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    set({ busy: true });
    try {
      await vaultTransport.dispatch('vault.rename', { vault_dir: vaultDir, new_name: trimmed });
      const key = normalizePathKey(vaultDir);
      const nextKnown = get().knownVaults.map((v) =>
        normalizePathKey(v.vault_dir) === key ? { ...v, name: trimmed } : v,
      );
      persistKnownVaults(nextKnown);
      set((st) => ({
        busy: false,
        knownVaults: nextKnown,
        vaultInfo:
          st.vaultInfo?.vault_dir && normalizePathKey(st.vaultInfo.vault_dir) === key
            ? { ...st.vaultInfo, vault_name: trimmed }
            : st.vaultInfo,
      }));
      get().addToast(`Renamed vault to "${trimmed}"`, 'success');
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  relocateKnownVault: async (oldVaultDir, newVaultDir) => {
    set({ busy: true });
    try {
      const checks = await vaultTransport.query<VaultCheckPathResultDto[]>('vault.check_paths', {
        paths: [newVaultDir],
      });
      const hit = checks[0];
      if (!hit?.exists) {
        set({ busy: false });
        get().addToast('Selected folder does not contain vault.sqlite', 'error');
        return;
      }
      const oldKey = normalizePathKey(oldVaultDir);
      const filtered = get().knownVaults.filter((v) => normalizePathKey(v.vault_dir) !== oldKey);
      const merged = mergeKnownVaults(
        filtered,
        [
          {
            vault_dir: newVaultDir,
            name: hit.name ?? 'Vault',
            entry_count: hit.entry_count ?? undefined,
            exists: true,
          },
        ],
        get().ghostVaultDir,
      );
      persistKnownVaults(merged);
      set({ knownVaults: merged, busy: false });
      await get().openVault(newVaultDir);
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  enterEagleGhostMode: async (libraryPath) => {
    set({ busy: true });
    try {
      const report = await get().inspectEagleLibrary(libraryPath);
      const currentVaultDir = get().vaultInfo?.vault_dir ?? null;
      const ghostRoot = get().ghostVaultDir;
      const prevReal =
        currentVaultDir && !isGhostPath(currentVaultDir, ghostRoot)
          ? currentVaultDir
          : get().ghostMode.previousVaultDir;
      const libSlug = report.library_name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'library';
      const sep = ghostRoot.includes('\\') ? '\\' : '/';
      const isolatedGhostDir = `${ghostRoot}${sep}${libSlug}`;
      try {
        await vaultTransport.dispatch('vault.open', { vault_dir: isolatedGhostDir });
      } catch {
        await vaultTransport.dispatch('vault.create', {
          vault_dir: isolatedGhostDir,
          name: `Ghost: ${report.library_name}`,
        });
      }
      await vaultTransport.dispatch('eagle.port', {
        library_path: libraryPath,
        port_mode: 'in_place_readonly',
        excluded_folder_ids: [],
        include_trashed: false,
      });
      set({
        ghostMode: {
          active: true,
          libraryPath,
          previousVaultDir: prevReal,
          report,
          excludedFolderIds: [],
          portMode: report.same_volume_check?.same_volume ? 'hardlink_shadow' : 'in_place_readonly',
          includeTrashed: false,
        },
        eagleModalOpen: false,
        vaultModalOpen: false,
        busy: false,
      });
      await get().bootstrap();
      get().addToast(
        `Ghost Preview active for "${report.library_name}" (${report.total_assets} assets, read-only)`,
        'info',
      );
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setGhostPortMode: (portMode) =>
    set((s) => ({ ghostMode: { ...s.ghostMode, portMode } })),

  setGhostIncludeTrashed: (includeTrashed) =>
    set((s) => ({ ghostMode: { ...s.ghostMode, includeTrashed } })),

  toggleGhostExcludedFolder: (folderId) =>
    set((s) => {
      const exists = s.ghostMode.excludedFolderIds.includes(folderId);
      const next = exists
        ? s.ghostMode.excludedFolderIds.filter((id) => id !== folderId)
        : [...s.ghostMode.excludedFolderIds, folderId];
      return { ghostMode: { ...s.ghostMode, excludedFolderIds: next } };
    }),

  commitEagleGhostToVault: async (targetVaultDir, newVaultName) => {
    const gm = get().ghostMode;
    const dest = targetVaultDir ?? gm.previousVaultDir ?? get().knownVaults[0]?.vault_dir;
    if (!dest) {
      get().addToast('Create or choose a destination vault before committing the Eagle port.', 'error');
      set({ vaultModalOpen: true });
      return;
    }
    set({ busy: true });
    try {
      if (newVaultName && newVaultName.trim()) {
        await vaultTransport.dispatch('vault.create', {
          vault_dir: dest,
          name: newVaultName.trim(),
        });
      } else {
        await vaultTransport.dispatch('vault.open', { vault_dir: dest });
      }
      const res = await get().portEagleLibrary({
        libraryPath: gm.libraryPath,
        portMode: gm.portMode,
        excludedFolderIds: gm.excludedFolderIds,
        includeTrashed: gm.includeTrashed,
      });
      set({
        ghostMode: {
          active: false,
          libraryPath: '',
          previousVaultDir: null,
          report: null,
          excludedFolderIds: [],
          portMode: 'in_place_readonly',
          includeTrashed: false,
        },
        busy: false,
      });
      await get().bootstrap();
      get().addToast(
        `Committed ${res.ported_count} assets into vault cleanly (${res.folders_created} folders)`,
        'success',
      );
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  exitEagleGhostMode: async () => {
    const prev = get().ghostMode.previousVaultDir ?? get().knownVaults[0]?.vault_dir ?? null;
    set({
      ghostMode: {
        active: false,
        libraryPath: '',
        previousVaultDir: null,
        report: null,
        excludedFolderIds: [],
        portMode: 'in_place_readonly',
        includeTrashed: false,
      },
    });
    if (prev) {
      await get().openVault(prev);
    }
  },

  backupVault: async () => {
    try {
      const res = await vaultTransport.dispatch<{ backup_path: string }>('vault.backup', {});
      get().addToast(`Backup saved: ${res.payload.backup_path}`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  addRoot: async (label, absPath) => {
    set({ busy: true });
    try {
      await vaultTransport.dispatch('root.add', { label, abs_path: absPath, watch_enabled: true });
      await get().refreshSidebarData();
      set({ busy: false });
      get().addToast(`Attached root "${label}"`, 'success');
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  removeRoot: async (rootId) => {
    try {
      const outcome = await vaultTransport.dispatch('root.remove', { root_id: rootId });
      await get().applyDelta(outcome.delta);
      get().addToast('Detached root from vault (files untouched)', 'info');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  scanRoots: async (rootId) => {
    try {
      let lastSidebarRefresh = 0;
      const finalStatus = await vaultTransport.startScan(rootId, (st) => {
        set({ scanProgress: st });
        const now = Date.now();
        if (st.running && now - lastSidebarRefresh > 1500) {
          lastSidebarRefresh = now;
          void get().refreshSidebarData();
        }
      });
      await get().refreshSidebarData();
      await get().fetchWindow(0, true);
      await get().refreshDeletionReviews();
      set({ scanProgress: { ...finalStatus, running: false } });

      const added = (finalStatus.inserted ?? 0) + (finalStatus.updated ?? 0);
      if (finalStatus.eagle_libraries_detected?.length > 0) {
        get().addToast(
          `Detected Eagle .library (${finalStatus.ignored_junk} internal files skipped). Use "Port Eagle .library" to import folders & tags.`,
          'info',
        );
      } else {
        get().addToast(
          `Scan complete: ${finalStatus.processed ?? 0} files (${added} synced, ${finalStatus.relinked ?? 0} relinked)`,
          'success',
        );
      }
      void get().reconcileShadows(true);
    } catch (err) {
      set({ scanProgress: null });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  reconcileShadows: async (autoOpenModal = false) => {
    if (!get().stats?.vault_open) return;
    try {
      await vaultTransport.dispatch('shadow.reconcile', {});
      const queue = await vaultTransport.query<ShadowReconcileItemDto[]>('shadow.reconcile_queue');
      set({ shadowQueue: queue });
      if (autoOpenModal && queue.length > 0) {
        set({ shadowGuardOpen: true });
      }
    } catch {
      // ignore if unsupported or vault closed
    }
  },

  refreshDeletionReviews: async () => {
    if (!get().stats?.vault_open) {
      if (get().deletionReviews.length > 0) set({ deletionReviews: [] });
      return;
    }
    try {
      const reviews = await vaultTransport.query<DeletionReviewDto[]>(
        'entry.pending_deletion_reviews',
      );
      set({ deletionReviews: reviews ?? [] });
    } catch {
      // Review queries should never block normal browsing.
    }
  },

  resolveDeletionReview: async (reviewId, resolution, confirm) => {
    try {
      const outcome = await vaultTransport.dispatch<{
        resolution: string;
        entries_kept?: number;
        moved_to_trash?: number;
      }>('entry.resolve_deletion_review', {
        review_id: reviewId,
        resolution,
        ...(confirm ? { confirm } : {}),
      });
      await get().applyDelta(outcome.delta);
      await get().refreshDeletionReviews();
      await get().fetchWindow(0, true);
      await get().refreshSidebarData(true);
      const payload = outcome.payload;
      get().addToast(
        resolution === 'restore'
          ? `Kept ${payload.entries_kept ?? 0} missing record(s) for relinking`
          : `Moved ${payload.moved_to_trash ?? 0} missing record(s) to Trash`,
        'success',
      );
      return true;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return false;
    }
  },

  resolveShadowBatch: async (entryIds, resolution, policy = '14d') => {
    try {
      const outcome = await vaultTransport.dispatch<{ resolved?: number }>('shadow.resolve_batch', {
        entry_ids: entryIds,
        resolution,
        policy,
      });
      await get().applyDelta(outcome.delta);
      const queue = await vaultTransport.query<ShadowReconcileItemDto[]>('shadow.reconcile_queue');
      set({ shadowQueue: queue, shadowGuardOpen: queue.length > 0 });
      await get().fetchWindow(0, true);
      get().addToast(
        `Resolved ${outcome.payload.resolved ?? entryIds.length} shadow item(s) (${resolution})`,
        'success',
      );
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setRootShadowEnabled: async (rootId, enabled) => {
    try {
      const res = await vaultTransport.dispatch<{ linked_entries?: number }>('shadow.enable_root', {
        root_id: rootId,
        enabled,
      });
      await get().refreshSidebarData();
      get().addToast(
        enabled
          ? `Enabled 0-KB hardlink Shadow Guard (${res.payload.linked_entries ?? 0} linked)`
          : 'Disabled Shadow Guard for root',
        'success',
      );
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setRootMirrorFolders: async (rootId, enabled) => {
    try {
      await vaultTransport.dispatch('root.update', {
        root_id: rootId,
        mirror_folders: enabled,
      });
      await get().refreshSidebarData();
      get().addToast(
        enabled
          ? 'Source folder mirroring enabled (applies on next scan)'
          : 'Source folder mirroring disabled for root',
        'info',
      );
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  createSmartFolder: async (name) => {
    const clean = name.trim();
    if (!clean) return;
    const s = get();
    try {
      await vaultTransport.dispatch('smart_folder.create', {
        name: clean,
        filter_json: {
          searchText: s.searchText,
          filters: s.filters,
        },
      });
      await get().refreshSidebarData();
      get().addToast(`Saved smart folder "${clean}"`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  deleteSmartFolder: async (id) => {
    try {
      await vaultTransport.dispatch('smart_folder.delete', { id });
      await get().refreshSidebarData();
      get().addToast('Deleted smart folder', 'info');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  applySmartFolder: async (sf) => {
    const raw = (sf.filter_json ?? {}) as {
      searchText?: string;
      filters?: Partial<ActiveFiltersState>;
    };
    const nextFilters: ActiveFiltersState = {
      ...DEFAULT_FILTERS,
      ...(raw.filters ?? {}),
    };
    set({
      activeView: 'all',
      activeFolderId: null,
      selectedFolderIds: [],
      searchText: typeof raw.searchText === 'string' ? raw.searchText : '',
      filters: nextFilters,
    });
    await get().fetchWindow(0, true);
  },

  inspectEagleLibrary: async (libraryPath) => {
    return vaultTransport.query<EagleInspectionReportDto>('eagle.inspect', {
      library_path: libraryPath,
    });
  },

  portEagleLibrary: async ({ libraryPath, portMode, excludedFolderIds, includeTrashed }) => {
    const outcome = await vaultTransport.dispatch<EaglePortResultDto>('eagle.port', {
      library_path: libraryPath,
      port_mode: portMode,
      excluded_folder_ids: excludedFolderIds,
      include_trashed: includeTrashed,
    });
    await get().refreshSidebarData();
    await get().fetchWindow(0, true);
    get().addToast(
      `Ported ${outcome.payload.ported_count} new + ${outcome.payload.updated_count} updated Eagle assets`,
      'success',
    );
    return outcome.payload;
  },

  auditEagleCleanup: async (libraryPath) => {
    return vaultTransport.query<EagleCleanupAuditDto>('eagle.cleanup_audit', {
      library_path: libraryPath,
    });
  },

  executeEagleCleanup: async (libraryPath, confirmToken) => {
    const outcome = await vaultTransport.dispatch<{ removed_info_dirs?: number }>(
      'eagle.cleanup_execute',
      {
        library_path: libraryPath,
        confirm_token: confirmToken,
      },
    );
    await get().refreshSidebarData();
    await get().fetchWindow(0, true);
    get().addToast(
      `Cleaned up ${outcome.payload.removed_info_dirs ?? 0} verified Eagle .info directories`,
      'success',
    );
  },

  createVirtualEntry: async (title, fileType, note = '') => {
    try {
      const folderIds =
        get().activeView === 'folder' && get().activeFolderId ? [get().activeFolderId!] : [];
      const outcome = await vaultTransport.dispatch('entry.create_virtual', {
        title,
        file_type: fileType,
        note,
        folder_ids: folderIds,
      });
      await get().refreshSidebarData();
      await get().fetchWindow(0, true);
      void outcome;
      get().addToast(`Created "${title}"`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  createFolder: async (name, parentId = null) => {
    try {
      const outcome = await vaultTransport.dispatch<{ folder_id?: string }>('folder.create', {
        name,
        parent_id: parentId,
      });
      await get().applyDelta(outcome.delta);
      get().addToast(`Created folder "${name}"`, 'success', {
        actions: [{ label: 'Undo', onClick: () => void get().undo() }],
      });
      return typeof outcome.payload.folder_id === 'string' ? outcome.payload.folder_id : null;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  renameFolder: async (folderId, name) => {
    try {
      const outcome = await vaultTransport.dispatch('folder.rename', {
        folder_id: folderId,
        name,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  moveFolder: async (folderId, newParentId) => {
    try {
      const outcome = await vaultTransport.dispatch('folder.move', {
        folder_id: folderId,
        new_parent_id: newParentId,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  customizeFolder: async (folderId, patch) => {
    try {
      const outcome = await vaultTransport.dispatch('folder.customize', {
        folder_id: folderId,
        ...patch,
      });
      await get().applyDelta(outcome.delta);
      get().addToast('Updated folder style', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  assignEntriesToFolder: async (folderId, entryIds) => {
    try {
      const outcome = await vaultTransport.dispatch('folder.assign_entries', {
        folder_id: folderId,
        entry_ids: entryIds,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      if (get().activeView === 'folder') await get().fetchWindow(0, true);
      get().addToast(`Assigned ${entryIds.length} item(s) to folder`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  ensureFolderPathAndAssign: async (entryIds, path) => {
    const clean = path.trim();
    if (!clean) return null;
    try {
      const outcome = await vaultTransport.dispatch<{ folder_id?: string }>(
        'folder.ensure_path',
        {
          path: clean,
          entry_ids: entryIds,
        },
      );
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      if (get().activeView === 'folder') await get().fetchWindow(0, true);
      get().addToast(
        `Assigned ${entryIds.length} item(s) to ${clean}`,
        'success',
      );
      return typeof outcome.payload.folder_id === 'string' ? outcome.payload.folder_id : null;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  unassignEntriesFromFolder: async (folderId, entryIds) => {
    try {
      const outcome = await vaultTransport.dispatch('folder.unassign_entries', {
        folder_id: folderId,
        entry_ids: entryIds,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      if (get().activeView === 'folder') await get().fetchWindow(0, true);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  unassignAllFolders: async (entryIds) => {
    if (entryIds.length === 0) return;
    try {
      const outcome = await vaultTransport.dispatch('folder.unassign_all_entries', {
        entry_ids: entryIds,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      if (get().activeView === 'folder') await get().fetchWindow(0, true);
      get().addToast(`Removed ${entryIds.length} item(s) from all folders`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  clearTagsFromEntries: async (entryIds) => {
    if (entryIds.length === 0) return;
    try {
      const outcome = await vaultTransport.dispatch('tag.clear_entries', {
        entry_ids: entryIds,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      get().addToast(`Cleared tags from ${entryIds.length} item(s)`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  importExternalPaths: async (paths, options) => {
    if (!get().stats?.vault_open) {
      get().addToast('Open or create a vault before dropping files', 'error');
      return null;
    }
    if (paths.length === 0) return null;

    // Detect normal local PC loose files (exclude directories, temp/browser paths, URLs, and UNC paths).
    const policy = useAppPreferences.getState().preferences.dropPolicy;
    const nudgeMode = useAppPreferences.getState().preferences.looseDropNudgeMode;
    const isLikelyTempOrNonLocal = (p: string): boolean => {
      const lower = p.trim().toLowerCase().replace(/\//g, '\\');
      if (/^(https?|blob|data|file):/.test(lower)) return true;
      if (lower.startsWith('\\\\')) return true; // UNC/network share
      if (
        lower.includes('\\appdata\\local\\temp\\') ||
        lower.includes('\\windows\\temp\\') ||
        lower.startsWith('/tmp/') ||
        lower.startsWith('/var/tmp/')
      ) {
        return true;
      }
      return false;
    };
    const isLikelyFileWithExt = (p: string): boolean => {
      const clean = p.replace(/[\\/]+$/, '');
      const base = clean.split(/[\\/]/).pop() ?? '';
      return base.includes('.') && !base.startsWith('.');
    };
    const getParentDir = (p: string): string | null => {
      const norm = p.replace(/[\\/]+$/, '');
      const idx = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
      if (idx <= 2) return null;
      return norm.slice(0, idx);
    };

    if (!options?.skipLooseNudge && policy !== 'track') {
      const nonLocal = paths.filter(isLikelyTempOrNonLocal);
      const localLoose = paths.filter(
        (p) => !isLikelyTempOrNonLocal(p) && isLikelyFileWithExt(p),
      );
      if (nonLocal.length > 0 && localLoose.length === 0) {
        get().addToast(
          'Browser or temporary drop detected: saved into your vault automatically.',
          'info',
          { durationMs: 4500 },
        );
      } else if (localLoose.length > 0) {
        const parentDirs = Array.from(
          new Set(
            localLoose
              .map(getParentDir)
              .filter((d): d is string => Boolean(d)),
          ),
        );
        if (parentDirs.length > 0) {
          if (nudgeMode === 'dialog') {
            set({ pendingLooseDrop: { paths, parentDirs } });
            return null;
          }
          if (nudgeMode === 'toast') {
            get().addToast(
              'Tip: Drop the parent folder instead of loose files to avoid copies. (Turn off in Settings > General.)',
              'info',
              { durationMs: 6500 },
            );
          }
        }
      }
    }

    try {
      set({ busy: true });
      const outcome = await vaultTransport.dispatch<ImportPathsResultDto>('vault.import_paths', {
        paths,
        policy,
      });
      const payload = outcome.payload;
      const scanErrors: string[] = [];

      for (const rootId of payload.roots_to_scan) {
        try {
          // There is one global Rust scan job; wait for it to finish before asking
          // for a new root so a concurrent thumbnail/index pass cannot swallow it.
          let waited = 0;
          while (true) {
            const status = await vaultTransport.getScanStatus().catch(() => null);
            if (!status?.running) break;
            if (waited >= 1200) {
              throw new Error('Timed out waiting for the active scan to finish');
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 250));
            waited += 1;
          }
          const finalStatus = await vaultTransport.startScan(rootId, (st) => {
            set({ scanProgress: st });
          });
          set({ scanProgress: { ...finalStatus, running: false } });
        } catch (err) {
          scanErrors.push(err instanceof Error ? err.message : String(err));
        }
      }

      let entryIds: number[] = [];
      if (payload.vault_paths.length > 0) {
        const resolved = await vaultTransport.query<ResolvePathsResultDto>('vault.resolve_paths', {
          paths: payload.vault_paths,
        });
        entryIds = resolved.entry_ids ?? [];
      }

      await get().refreshSidebarData();
      await get().fetchWindow(0, true);

      const parts: string[] = [];
      if (payload.imported_files > 0) parts.push(`${payload.imported_files} file(s) copied`);
      if (payload.attached_roots.length > 0) {
        parts.push(`${payload.attached_roots.length} folder(s) attached`);
      }
      if (entryIds.length > 0) parts.push(`${entryIds.length} asset(s) resolved`);
      get().addToast(
        parts.length > 0 ? `Drop import: ${parts.join(' · ')}` : 'Nothing new to import',
        parts.length > 0 ? 'success' : 'info',
      );
      if (payload.skipped.length > 0) {
        get().addToast(
          `${payload.skipped.length} dropped path(s) skipped: ${payload.skipped[0].reason}`,
          'error',
        );
      }
      if (scanErrors.length > 0) {
        get().addToast(
          `${scanErrors.length} new root scan(s) failed: ${scanErrors[0]}`,
          'error',
        );
      }
      set({ busy: false });
      return { ...payload, entry_ids: entryIds };
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  resolvePendingLooseDrop: async (action, switchToToast) => {
    const pending = get().pendingLooseDrop;
    set({ pendingLooseDrop: null });
    if (switchToToast) {
      useAppPreferences.getState().update({ looseDropNudgeMode: 'toast' });
    }
    if (!pending || action === 'cancel') return;
    if (action === 'attach_parent') {
      await get().importExternalPaths(pending.parentDirs, { skipLooseNudge: true });
    } else {
      await get().importExternalPaths(pending.paths, { skipLooseNudge: true });
    }
  },

  updateEntryMeta: async (entryId, title, note) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.update_meta', {
        entry_id: entryId,
        title: title ?? null,
        note: note ?? null,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      get().addToast('Saved metadata', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  appendNoteTexts: async (updates) => {
    if (updates.length === 0) return;
    try {
      const res = await vaultTransport.query<{ details?: EntryDetailDto[] }>(
        'entry.get_details_batch',
        { entry_ids: updates.map((update) => update.entry_id) },
      );
      const notes = new Map<number, string>();
      for (const detail of res.details ?? []) notes.set(detail.id, detail.note ?? '');
      let applied = 0;
      for (const update of updates) {
        const text = update.text.trim();
        const current = notes.get(update.entry_id);
        if (!text || current === undefined) continue;
        const next = current.trim() ? `${current}\n\n${text}` : text;
        const outcome = await vaultTransport.dispatch('entry.update_meta', {
          entry_id: update.entry_id,
          title: null,
          note: next,
        });
        get().notifyDocumentEdit();
        await get().applyDelta(outcome.delta);
        applied += 1;
      }
      get().addToast(`Appended ${applied} description(s) to notes`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  renameEntryOnDisk: async (entryId, newFilename) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.rename_on_disk', {
        entry_id: entryId,
        new_filename: newFilename,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      get().addToast(`Renamed on disk to ${newFilename}`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setEntryLinks: async (entryId, links) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.set_links', {
        entry_id: entryId,
        links,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setEntryPalette: async (entryId, colors) => {
    try {
      const outcome = await vaultTransport.dispatch('palette.set', {
        entry_id: entryId,
        colors,
      });
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  createAndAssignTag: async (entryIds, tagName) => {
    const clean = tagName.trim();
    if (!clean) return;
    try {
      let existing = get().tags.find(
        (t) =>
          t.name.toLowerCase() === clean.toLowerCase() ||
          t.aliases.some((a) => a.toLowerCase() === clean.toLowerCase()),
      );
      let tagId = existing?.id;
      if (!tagId) {
        const res = await vaultTransport.dispatch<{ tag_id: number }>('tag.create', {
          name: clean,
        });
        tagId = res.payload.tag_id;
      }
      await get().assignTags(entryIds, [tagId]);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  assignTags: async (entryIds, tagIds) => {
    try {
      const outcome = await vaultTransport.dispatch('tag.assign', {
        entry_ids: entryIds,
        tag_ids: tagIds,
      });
      const assignedNames = get()
        .tags.filter((t) => tagIds.includes(t.id))
        .map((t) => t.name);
      if (assignedNames.length > 0) {
        const mergedRecent = Array.from(new Set([...assignedNames, ...get().recentTags])).slice(0, 12);
        set({ recentTags: mergedRecent });
      }
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  unassignTags: async (entryIds, tagIds) => {
    const prevDetail = get().selectedDetail;
    const tagIdSet = new Set(tagIds);
    // Optimistic UI update so tag removal feels instant (<16ms).
    if (prevDetail && entryIds.includes(prevDetail.id)) {
      set({
        selectedDetail: {
          ...prevDetail,
          tags: prevDetail.tags.filter((t) => !tagIdSet.has(t.id)),
        },
      });
    }
    try {
      await vaultTransport.dispatch('tag.unassign', {
        entry_ids: entryIds,
        tag_ids: tagIds,
      });
      void get().refreshSidebarSlice('tags');
    } catch (err) {
      if (prevDetail && entryIds.includes(prevDetail.id)) {
        set({ selectedDetail: prevDetail });
      }
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  defineField: async (def) => {
    try {
      const outcome = await vaultTransport.dispatch('field.define', {
        key: def.key,
        label: def.label,
        field_type: def.field_type,
        options: def.options ?? [],
        searchable: true,
        scope: def.scope ?? 'global',
        entry_ids: def.entry_ids ?? [],
      });
      await get().applyDelta(outcome.delta);
      const sel = get().selectedIds;
      if (sel.length === 1) {
        await get().loadEntryDetail(sel[0]);
      }
      get().addToast(`Defined field "${def.label}"`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setFieldVisibility: async (entryIds, fieldDefId, hidden) => {
    if (entryIds.length === 0) return;
    try {
      const outcome = await vaultTransport.dispatch('field.set_visibility', {
        entry_ids: entryIds,
        field_def_id: fieldDefId,
        hidden,
      });
      await get().applyDelta(outcome.delta);
      if (entryIds.length === 1 || get().selectedIds.length === 1) {
        const target = get().selectedIds[0] ?? entryIds[0];
        if (target) await get().loadEntryDetail(target);
      }
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setFieldValue: async (entryId, fieldId, value) => {
    try {
      const outcome = await vaultTransport.dispatch('field.set_value', {
        entry_id: entryId,
        field_id: fieldId,
        value,
      });
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  addRelation: async (params) => {
    try {
      const outcome = await vaultTransport.dispatch('relation.add', params);
      await get().applyDelta(outcome.delta);
      if (get().selectedDetail) {
        await get().loadEntryDetail(get().selectedDetail!.id);
      }
      get().addToast('Added relation', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  removeRelation: async (relationId) => {
    try {
      const outcome = await vaultTransport.dispatch('relation.remove', { relation_id: relationId });
      await get().applyDelta(outcome.delta);
      if (get().selectedDetail) {
        await get().loadEntryDetail(get().selectedDetail!.id);
      }
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  requestTrashEntries: async (entryIds, explicitPolicy, trashMode) => {
    if (entryIds.length === 0) return false;
    const prefs = useAppPreferences.getState().preferences;
    const resolvedPolicy = explicitPolicy ?? prefs.trashDefaultPolicy;
    if (prefs.confirmDeletions && !trashMode) {
      let folderGroups: Array<{ folderNames: string[]; count: number }> | undefined;
      try {
        const folderNameById = new Map<string, string>();
        const walkFolders = (nodes: FolderTreeNodeDto[]) => {
          for (const n of nodes) {
            folderNameById.set(n.id, n.name);
            if (n.children?.length) walkFolders(n.children);
          }
        };
        walkFolders(get().folders);
        const sampleIds = entryIds.slice(0, 40);
        const details = await Promise.all(
          sampleIds.map((id) =>
            vaultTransport
              .query<EntryDetailDto>('entry.get_detail', { entry_id: id })
              .catch(() => null),
          ),
        );
        const groupMap = new Map<string, { folderNames: string[]; count: number }>();
        for (const d of details) {
          if (!d) continue;
          const names =
            d.folders.length > 0
              ? d.folders
                  .map((f) => folderNameById.get(f.id) || f.name || 'Unknown')
                  .sort()
              : ['Uncategorized'];
          const sig = names.join('|');
          const cur = groupMap.get(sig);
          if (cur) cur.count += 1;
          else groupMap.set(sig, { folderNames: names, count: 1 });
        }
        if (entryIds.length > sampleIds.length) {
          const remaining = entryIds.length - sampleIds.length;
          groupMap.set('__more__', {
            folderNames: [`+${remaining} more item(s)`],
            count: remaining,
          });
        }
        folderGroups = Array.from(groupMap.values());
      } catch {
        folderGroups = undefined;
      }
      const ok = await useConfirmStore
        .getState()
        .askTrashConfirm(entryIds.length, resolvedPolicy, entryIds, folderGroups);
      if (!ok) return false;
    }
    await get().softDeleteEntries(entryIds, resolvedPolicy, trashMode);
    return true;
  },

  softDeleteEntries: async (entryIds, policy, trashMode) => {
    if (entryIds.length === 0) return;
    const effectivePolicy = policy ?? useAppPreferences.getState().preferences.trashDefaultPolicy;
    try {
      const outcome = await vaultTransport.dispatch('trash.soft_delete_entries', {
        entry_ids: entryIds,
        policy: effectivePolicy,
        trash_mode: trashMode ?? null,
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      get().addToast(
        trashMode === 'recycle_bin'
          ? `Scheduled ${entryIds.length} item(s) for OS Recycle Bin (${effectivePolicy})`
          : `Moved ${entryIds.length} item(s) to Trash (${effectivePolicy})`,
        'info',
      );
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  restoreEntries: async (entryIds) => {
    if (entryIds.length === 0) return;
    try {
      const outcome = await vaultTransport.dispatch('trash.restore', {
        entry_ids: entryIds,
        folder_ids: [],
      });
      get().notifyDocumentEdit();
      await get().applyDelta(outcome.delta);
      get().addToast(`Restored ${entryIds.length} item(s)`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  loadTrash: async () => {
    if (!get().stats?.vault_open) return;
    try {
      const data = await vaultTransport.query<TrashListByPolicyDto>('trash.list_by_policy');
      set({ trashData: data });
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setTrashPolicy: async (entryIds, folderIds, policy) => {
    try {
      await vaultTransport.dispatch('trash.set_policy', {
        entry_ids: entryIds,
        folder_ids: folderIds,
        policy,
      });
      await get().loadTrash();
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  restoreFromTrash: async (entryIds, folderIds, restoreContents = true) => {
    try {
      const outcome = await vaultTransport.dispatch('trash.restore', {
        entry_ids: entryIds,
        folder_ids: folderIds,
        restore_contents: restoreContents,
      });
      await get().applyDelta(outcome.delta);
      await get().loadTrash();
      get().addToast('Restored from Trash', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  purgeFromTrash: async (entryIds, folderIds) => {
    try {
      const outcome = await vaultTransport.dispatch('trash.purge', {
        entry_ids: entryIds,
        folder_ids: folderIds,
      });
      await get().applyDelta(outcome.delta);
      await get().loadTrash();
      get().addToast('Purged permanently from vault metadata', 'info');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  softDeleteFolder: async (folderId, policy) => {
    try {
      const outcome = await vaultTransport.dispatch('trash.soft_delete_folder', {
        folder_id: folderId,
        policy,
      });
      if (get().activeView === 'folder' && get().activeFolderId === folderId) {
        set({ activeView: 'all', activeFolderId: null, selectedFolderIds: [] });
      }
      await get().applyDelta(outcome.delta);
      await get().fetchWindow(0, true);
      get().addToast(`Moved folder to Trash (${policy})`, 'info');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  batchTrashFolders: async (folderIds, policy) => {
    if (folderIds.length === 0) return;
    try {
      let lastDelta: StateDelta | null = null;
      for (const folderId of folderIds) {
        const outcome = await vaultTransport.dispatch('trash.soft_delete_folder', {
          folder_id: folderId,
          policy,
        });
        lastDelta = outcome.delta;
      }
      const deletedSet = new Set(folderIds);
      if (
        get().activeView === 'folder' &&
        (deletedSet.has(get().activeFolderId ?? '') ||
          get().selectedFolderIds.some((id) => deletedSet.has(id)))
      ) {
        set({ activeView: 'all', activeFolderId: null, selectedFolderIds: [] });
      }
      if (lastDelta) {
        await get().applyDelta(lastDelta);
      } else {
        await get().refreshSidebarData();
      }
      await get().fetchWindow(0, true);
      get().addToast(`Moved ${folderIds.length} folder(s) to Trash (${policy})`, 'info');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  loadSalvage: async (offset = 0, limit = 100) => {
    if (!get().stats?.vault_open) return;
    try {
      const data = await vaultTransport.query<SalvageWindowDto>('salvage.list_window', {
        offset,
        limit,
      });
      if (offset > 0 && get().salvageData) {
        set({
          salvageData: {
            total_count: data.total_count,
            window: [...get().salvageData!.window, ...data.window],
          },
        });
      } else {
        set({ salvageData: data });
      }
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  restoreSalvage: async (salvageId) => {
    try {
      const outcome = await vaultTransport.dispatch('salvage.restore_palette', {
        salvage_id: salvageId,
      });
      await get().applyDelta(outcome.delta);
      await get().loadSalvage();
      get().addToast('Restored palette / source entry', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  deleteSalvage: async (salvageId) => {
    try {
      await vaultTransport.dispatch('salvage.delete', { salvage_id: salvageId });
      await get().loadSalvage();
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  generateSalvageLore: async (salvageId, force = false) => {
    try {
      const res = await vaultTransport.query<{ lore: string }>('ai.salvage_lore', {
        salvage_id: salvageId,
        ...(force ? { force: true } : {}),
      });
      if (res.lore) {
        set((s) => ({
          salvageData: {
            ...s.salvageData,
            window: s.salvageData.window.map((item) =>
              item.id === salvageId ? { ...item, lore: res.lore } : item,
            ),
          },
        }));
      }
      return res.lore;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  addComment: async (entryId, text, rect, timeline) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.add_comment', {
        entry_id: entryId,
        text,
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        ...(timeline?.time_start_ms !== undefined ? { time_start_ms: timeline.time_start_ms } : {}),
        ...(timeline?.time_end_ms !== undefined ? { time_end_ms: timeline.time_end_ms } : {}),
        ...(timeline?.frame_index !== undefined ? { frame_index: timeline.frame_index } : {}),
        ...(timeline?.fps !== undefined ? { fps: timeline.fps } : {}),
      });
      await get().applyDelta(outcome.delta);
      await get().loadEntryDetail(entryId);
      get().addToast(timeline ? 'Added timeline note' : 'Added region comment', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  deleteComment: async (entryId, commentId) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.delete_comment', {
        entry_id: entryId,
        comment_id: commentId,
      });
      await get().applyDelta(outcome.delta);
      await get().loadEntryDetail(entryId);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  addAnnotation: async (entryId, annotation) => {
    try {
      const outcome = await vaultTransport.dispatch<{ annotation_id?: string }>(
        'entry.add_annotation',
        {
          entry_id: entryId,
          ...annotation,
        },
      );
      await get().applyDelta(outcome.delta);
      await get().loadEntryDetail(entryId);
      return typeof outcome.payload.annotation_id === 'string'
        ? outcome.payload.annotation_id
        : null;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  updateAnnotation: async (entryId, annotationId, patch) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.update_annotation', {
        entry_id: entryId,
        annotation_id: annotationId,
        ...patch,
      });
      await get().applyDelta(outcome.delta);
      await get().loadEntryDetail(entryId);
      return true;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return false;
    }
  },

  deleteAnnotation: async (entryId, annotationId) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.delete_annotation', {
        entry_id: entryId,
        annotation_id: annotationId,
      });
      await get().applyDelta(outcome.delta);
      await get().loadEntryDetail(entryId);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  extractExternalMetadata: async (entryId) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.extract_external_metadata', {
        entry_id: entryId,
      });
      await get().applyDelta(outcome.delta);
      await get().loadEntryDetail(entryId);
      get().addToast('Refreshed EXIF/XMP metadata', 'success');
      return true;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return false;
    }
  },

  hydrateCloudEntry: async (entryId) => {
    try {
      const outcome = await vaultTransport.dispatch<CloudHydrationResult>(
        'entry.hydrate_cloud',
        { entry_id: entryId },
      );
      await get().applyDelta(outcome.delta);
      await get().loadEntryDetail(entryId);
      if (outcome.payload.hydrated) {
        set((state) => {
          const cardsByIndex = { ...state.cardsByIndex };
          for (const key of Object.keys(cardsByIndex)) {
            const index = Number(key);
            const card = cardsByIndex[index];
            if (card && card.id === entryId) {
              cardsByIndex[index] = { ...card, link_status: 'ok' };
            }
          }
          return { cardsByIndex };
        });
        get().addToast(
          outcome.payload.already_local
            ? `${outcome.payload.provider_label} file is already available locally`
            : `Downloaded from ${outcome.payload.provider_label}`,
          'success',
        );
      } else {
        get().addToast(outcome.payload.message, outcome.payload.timed_out ? 'info' : 'error');
      }
      return outcome.payload;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  createTag: async (name, groupId = null, color = null) => {
    try {
      await vaultTransport.dispatch('tag.create', {
        name,
        group_id: groupId,
        color,
      });
      await get().refreshSidebarSlice('tags');
      get().addToast(`Created tag "${name}"`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  updateTag: async (tagId, patch) => {
    const prevTags = get().tags;
    // Optimistic local update for crisp rename/recolor feedback.
    set({
      tags: prevTags.map((t) =>
        t.id === tagId
          ? {
              ...t,
              ...(patch.name !== undefined ? { name: patch.name } : {}),
              ...(patch.color !== undefined ? { color: patch.color } : {}),
              ...(patch.group_id !== undefined ? { group_id: patch.group_id } : {}),
            }
          : t,
      ),
    });
    try {
      const payload: Record<string, unknown> = {
        tag_id: tagId,
        ...patch,
      };
      if (patch.group_id === null) {
        payload.group_id = '';
      }
      await vaultTransport.dispatch('tag.update', payload);
      void get().refreshSidebarSlice('tags');
      get().addToast('Updated tag', 'success');
    } catch (err) {
      set({ tags: prevTags });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  deleteTag: async (tagId) => {
    const prevTags = get().tags;
    const prevDetail = get().selectedDetail;
    // Optimistic removal so deleting tags feels instant (<16ms).
    set({
      tags: prevTags.filter((t) => t.id !== tagId),
      ...(prevDetail
        ? { selectedDetail: { ...prevDetail, tags: prevDetail.tags.filter((t) => t.id !== tagId) } }
        : {}),
    });
    try {
      await vaultTransport.dispatch('tag.delete', { tag_id: tagId });
      void get().refreshSidebarSlice('tags');
      get().addToast('Deleted tag', 'info');
    } catch (err) {
      set({ tags: prevTags, selectedDetail: prevDetail });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  batchDeleteTags: async (tagIds) => {
    if (tagIds.length === 0) return;
    const prevTags = get().tags;
    const idSet = new Set(tagIds);
    set({ tags: prevTags.filter((t) => !idSet.has(t.id)) });
    try {
      await Promise.all(
        tagIds.map((tid) => vaultTransport.dispatch('tag.delete', { tag_id: tid })),
      );
      void get().refreshSidebarSlice('tags');
      get().addToast(`Deleted ${tagIds.length} tag(s)`, 'info');
    } catch (err) {
      set({ tags: prevTags });
      void get().refreshSidebarSlice('tags');
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  updateTagGroup: async (groupId, patch) => {
    try {
      await vaultTransport.dispatch('tag.update_group', {
        group_id: groupId,
        ...patch,
      });
      await get().refreshSidebarSlice('tags');
      get().addToast('Updated tag collection', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  mergeTags: async (sourceTagId, targetTagId) => {
    try {
      await vaultTransport.dispatch('tag.merge', {
        source_tag_id: sourceTagId,
        target_tag_id: targetTagId,
      });
      await get().refreshSidebarSlice('tags');
      get().addToast('Merged tags', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  linkTagParent: async (childTagId, parentTagId) => {
    try {
      await vaultTransport.dispatch('tag.link_parent', {
        child_tag_id: childTagId,
        parent_tag_id: parentTagId,
      });
      await get().refreshSidebarSlice('tags');
      get().addToast('Linked compositional parent tag', 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  createTagGroup: async (name, color) => {
    try {
      await vaultTransport.dispatch('tag.create_group', { name, color });
      await get().refreshSidebarSlice('tags');
      get().addToast(`Created group "${name}"`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  ingestClipboard: async (text, html, imageBase64, imageExt) => {
    if (!get().stats?.vault_open) return;
    let folderId = get().activeFolderId;
    if (!folderId) {
      const pasteBehavior = useAppPreferences.getState().preferences.pasteBehavior;
      if (pasteBehavior === 'ask') {
        const choice = await useConfirmStore.getState().askPasteBehavior('os');
        if (!choice) return;
        folderId = choice === 'clone' ? get().activeFolderId : null;
      } else if (pasteBehavior === 'uncategorized') {
        folderId = null;
      }
    }
    try {
      const outcome = await vaultTransport.dispatch<{ mode?: string; url?: string; title?: string }>(
        'clipboard.ingest_smart',
        {
          text: text ?? null,
          html: html ?? null,
          image_base64: imageBase64 ?? null,
          image_ext: imageExt ?? null,
          folder_id: folderId,
          selected_entry_ids: get().selectedIds,
        },
      );
      await get().applyDelta(outcome.delta);
      await get().fetchWindow(0, true);
      const mode = outcome.payload.mode ?? 'ingested';
      get().addToast(`Clipboard: ${mode}`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  duplicateEntries: async (entryIds, folderOverride = null) => {
    if (entryIds.length === 0) return [];
    try {
      const outcome = await vaultTransport.dispatch<{ new_entry_ids: number[] }>('entry.duplicate', {
        entry_ids: entryIds,
        folder_override: folderOverride,
      });
      await get().applyDelta(outcome.delta);
      await get().fetchWindow(0, true);
      get().addToast(`Duplicated ${entryIds.length} item(s)`, 'success');
      return outcome.payload.new_entry_ids ?? [];
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return [];
    }
  },

  duplicateFolders: async (folderIds, targetParentId = null) => {
    if (folderIds.length === 0) return [];
    try {
      const outcome = await vaultTransport.dispatch<{ folder_ids: string[] }>('folder.duplicate', {
        folder_ids: folderIds,
        target_parent_id: targetParentId,
      });
      await get().applyDelta(outcome.delta);
      get().addToast(`Duplicated ${folderIds.length} folder(s)`, 'success');
      return outcome.payload.folder_ids ?? [];
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return [];
    }
  },

  applyFolderAssignments: async (entryIds, addFolderIds, removeFolderIds) => {
    if (entryIds.length === 0) return;
    if (addFolderIds.length === 0 && removeFolderIds.length === 0) return;
    try {
      const outcome = await vaultTransport.dispatch('folder.apply_assignments', {
        entry_ids: entryIds,
        add_folder_ids: addFolderIds,
        remove_folder_ids: removeFolderIds,
      });
      await get().applyDelta(outcome.delta);
      if (get().activeView === 'folder') await get().fetchWindow(0, true);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      throw err;
    }
  },

  moveEntriesBetweenFolders: async (entryIds, fromFolderId, toFolderId) => {
    if (entryIds.length === 0) return;
    try {
      const outcome = await vaultTransport.dispatch('folder.move_entries', {
        entry_ids: entryIds,
        from_folder_id: fromFolderId,
        to_folder_id: toFolderId,
      });
      await get().applyDelta(outcome.delta);
      if (get().activeView === 'folder') await get().fetchWindow(0, true);
      get().addToast(`Moved ${entryIds.length} item(s)`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  reorderFolders: async (parentId, orderedIds) => {
    try {
      const outcome = await vaultTransport.dispatch('folder.reorder', {
        parent_id: parentId,
        ordered_ids: orderedIds,
      });
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  aiDescribeEntry: async (entryId, force = false) => {
    try {
      const res = await vaultTransport.query<{ description: string }>('ai.describe_entry', {
        entry_id: entryId,
        ...(force ? { force: true } : {}),
      });
      if (res.description && get().selectedDetail?.id === entryId) {
        set((s) => ({
          selectedDetail: s.selectedDetail
            ? { ...s.selectedDetail, ai_description: res.description }
            : null,
        }));
      }
      return res.description;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  aiBatchDescribe: async (entryIds, options = {}) => {
    const empty: AiBatchDescriptionOutcome = {
      items: [],
      skipped_items: [],
      requested_count: entryIds.length,
      described_count: 0,
      cached_count: 0,
      sheets_sent: 0,
      estimated_tokens_used: 0,
      detail_tier: options.detailTier ?? 'detailed_2x2',
    };
    if (entryIds.length === 0) return empty;
    try {
      const res = await vaultTransport.query<AiBatchDescriptionOutcome>('ai.describe_batch', {
        entry_ids: entryIds,
        detail_tier: options.detailTier ?? 'detailed_2x2',
        ...(options.force ? { force: true } : {}),
      });
      const items = res.items ?? [];
      const matched = items.find((item) => get().selectedDetail?.id === item.entry_id);
      if (matched) {
        set((s) => ({
          selectedDetail: s.selectedDetail
            ? { ...s.selectedDetail, ai_description: matched.description }
            : null,
        }));
      }
      return {
        ...empty,
        ...res,
        items,
        skipped_items: res.skipped_items ?? [],
      };
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return empty;
    }
  },

  aiOrganizeEntries: async (entryIds) => {
    const empty: AiOrganizeOutcome = {
      items: [],
      skipped_items: [],
      requested_count: entryIds.length,
    };
    if (entryIds.length === 0) return empty;
    try {
      const res = await vaultTransport.query<AiOrganizeOutcome>('ai.organize_batch', {
        entry_ids: entryIds,
      });
      return {
        ...empty,
        ...res,
        items: res.items ?? [],
        skipped_items: res.skipped_items ?? [],
      };
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return empty;
    }
  },

  aiSuggestTags: async (entryId) => {
    try {
      const res = await vaultTransport.query<{ suggested_tags: string[] }>('ai.suggest_tags', {
        entry_id: entryId,
      });
      return res.suggested_tags ?? [];
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return [];
    }
  },

  aiSuggestFolders: async (entryId) => {
    try {
      const res = await vaultTransport.query<{
        suggested_folders: Array<{
          folder_id: string | null;
          name: string;
          score: number;
          path?: string;
          is_new?: boolean;
        }>;
      }>('ai.suggest_folders', { entry_id: entryId });
      return res.suggested_folders ?? [];
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return [];
    }
  },

  exportSnapshot: async (format) => {
    try {
      const res = await vaultTransport.dispatch<{ out_path?: string; path?: string }>(
        'snapshot.export',
        { format },
      );
      const out = res.payload.out_path ?? res.payload.path ?? 'snapshot exported';
      get().addToast(`Exported ${format.toUpperCase()}: ${out}`, 'success');
      return out;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  importSnapshot: async (format, inPath, options = {}) => {
    try {
      const dryRun = Boolean(options.dryRun);
      const outcome = await vaultTransport.dispatch<SnapshotImportResult>('snapshot.import', {
        format,
        in_path: inPath,
        mode: options.mode ?? 'merge',
        ...(dryRun ? { dry_run: true } : {}),
      });
      if (!dryRun) {
        await get().applyDelta(outcome.delta);
        await Promise.all([get().fetchWindow(0, true), get().refreshSidebarData(true)]);
        get().addToast(
          `Imported ${format.toUpperCase()} snapshot (${options.mode ?? 'merge'})`,
          'success',
        );
      }
      return outcome.payload ?? null;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  checkSnapshotDiff: async () => {
    try {
      return await vaultTransport.query<SnapshotDiffDto>('snapshot.diff');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  gitSyncSnapshot: async (options) => {
    try {
      const outcome = await vaultTransport.dispatch<GitSyncResult>('snapshot.git_sync', {
        repo_dir: options.repoDir,
        ...(options.remoteUrl ? { remote_url: options.remoteUrl } : {}),
        ...(options.message ? { message: options.message } : {}),
      });
      get().addToast(
        outcome.payload.committed
          ? `Git snapshot committed${outcome.payload.pushed ? ' and pushed' : ''} on ${outcome.payload.branch}`
          : 'Git snapshot is up to date',
        'success',
      );
      return outcome.payload;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  backupSnapshotToCloud: async (folder) => {
    try {
      const outcome = await vaultTransport.dispatch<CloudSnapshotBackupDto>(
        'snapshot.cloud_backup',
        { folder },
      );
      get().addToast(
        `Snapshot written to ${outcome.payload.provider_label}; upload timing is controlled by the sync client`,
        'success',
      );
      return outcome.payload;
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  listCloudSnapshots: async (folder) => {
    try {
      return await vaultTransport.query<CloudSnapshotListDto>('snapshot.cloud_bundles', {
        folder,
      });
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  },

  runDotOp: async (op, params = {}) => {
    const spec = get().ops.find((o) => o.op === op);
    if (spec?.kind === 'query') {
      return vaultTransport.query(op, params);
    }
    const outcome = await vaultTransport.dispatch(op, params);
    await get().applyDelta(outcome.delta);
    return outcome;
  },

  undo: async () => {
    try {
      const outcome = await vaultTransport.dispatch<{ undone?: string }>('history.undo', {});
      set((s) => ({
        docUndoDepth: Math.max(0, s.docUndoDepth - 1),
        docRedoDepth: s.docRedoDepth + 1,
      }));
      await get().applyDelta(outcome.delta);
      get().addToast(`Undid: ${outcome.payload.undone ?? 'last action'}`, 'info');
    } catch (err) {
      set({ docUndoDepth: 0 });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  setSearchMode: async (searchMode) => {
    set({ searchMode });
    if (get().searchText.trim()) {
      await get().fetchWindow(0, true);
    }
  },

  runReverseImageSearch: async ({ entryId, imageBase64, label, mode = 'all' }) => {
    if (!get().stats?.vault_open) return;
    set({
      busy: true,
      reverseImageFilter: { entryId, imageBase64, label, mode },
      groupHeaders: [],
    });
    try {
      const res = await vaultTransport.query<ReverseImageResultDto>('search.reverse_image', {
        entry_id: entryId ?? null,
        image_base64: imageBase64 ?? null,
        mode,
        limit: 120,
      });
      const nextCards: Record<number, EntryCardDto> = {};
      res.window.forEach((card, i) => {
        nextCards[i] = card;
      });
      set((st) => ({
        busy: false,
        querySeq: st.querySeq + 1,
        totalCount: res.window.length,
        cardsByIndex: nextCards,
        loadedPages: { 0: true },
        loadingPages: {},
      }));
      get().addToast(
        `Visual match: ${res.window.length} result(s) (PDQ ${res.pdq_matches}, cropped ${res.tile_matches})`,
        'info',
      );
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  clearReverseImageSearch: async () => {
    set({ reverseImageFilter: null });
    await get().fetchWindow(0, true);
  },

  regenEntryThumbs: async (entryIds = [], exts = [], force = false) => {
    if (!get().stats?.vault_open) return;
    set({ busy: true });
    try {
      const outcome = await vaultTransport.dispatch<{ regenerated?: number; failed?: number }>(
        'entry.regen_thumbs',
        { entry_ids: entryIds, exts, force },
      );
      await get().applyDelta(outcome.delta);
      set({ busy: false });
      get().addToast(
        `Refreshed ${outcome.payload.regenerated ?? 0} thumbnail(s)` +
          ((outcome.payload.failed ?? 0) > 0 ? ` (${outcome.payload.failed} skipped/failed)` : ''),
        'success',
      );
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  runEntryOcr: async (entryIds = [], limit = 24) => {
    if (!get().stats?.vault_open) return;
    set({ busy: true });
    try {
      const outcome = await vaultTransport.dispatch<{
        processed?: number;
        with_text?: number;
        engine?: string;
      }>('entry.run_ocr', { entry_ids: entryIds, limit });
      await get().applyDelta(outcome.delta);
      set({ busy: false });
      get().addToast(
        `OCR (${outcome.payload.engine ?? 'winrt'}): scanned ${outcome.payload.processed ?? 0}, found text in ${outcome.payload.with_text ?? 0}`,
        'success',
      );
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  redo: async () => {
    try {
      const outcome = await vaultTransport.dispatch<{ redone?: string }>('history.redo', {});
      set((s) => ({
        docUndoDepth: s.docUndoDepth + 1,
        docRedoDepth: Math.max(0, s.docRedoDepth - 1),
      }));
      await get().applyDelta(outcome.delta);
      get().addToast(`Redid: ${outcome.payload.redone ?? 'action'}`, 'info');
    } catch (err) {
      set({ docRedoDepth: 0 });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },
}));
