import { create } from 'zustand';
import {
  vaultTransport,
  type CustomFieldDefDto,
  type CustomFieldType,
  type EntryCardDto,
  type EntryDetailDto,
  type FolderTreeNodeDto,
  type OpSpec,
  type RelinkItemDto,
  type RootDto,
  type SearchFacetsDto,
  type SearchWindowParams,
  type SearchWindowResult,
  type StateDelta,
  type TagDetailDto,
  type TagGroupDto,
  type VaultInfoDto,
  type VaultStatsDto,
} from '../transport';

export type ActiveViewKind =
  | 'all'
  | 'uncategorized'
  | 'untagged'
  | 'relink'
  | 'trash'
  | 'folder';

export type DisplayMode = 'grid' | 'landscape' | 'waterfall' | 'list' | 'justified';
export type SortField = 'modified_at' | 'created_at' | 'title' | 'size_bytes' | 'ext' | 'width';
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
}

export interface ToastItem {
  id: string;
  message: string;
  variant: 'info' | 'success' | 'error';
}

export const DEFAULT_FILTERS: ActiveFiltersState = {
  tags: [],
  fileTypes: [],
  colorHex: null,
  colorTolerance: 0.2,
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
};

const PAGE_SIZE = 100;

export interface VaultStoreState {
  connected: boolean;
  connectionError: string | null;
  busy: boolean;
  stats: VaultStatsDto | null;
  vaultInfo: VaultInfoDto | null;
  roots: RootDto[];
  relinkQueue: RelinkItemDto[];
  folders: FolderTreeNodeDto[];
  tags: TagDetailDto[];
  tagGroups: TagGroupDto[];
  fieldDefs: CustomFieldDefDto[];
  facets: SearchFacetsDto | null;
  ops: OpSpec[];

  activeView: ActiveViewKind;
  activeFolderId: string | null;
  includeSubfolders: boolean;
  searchText: string;
  filters: ActiveFiltersState;
  sortField: SortField;
  sortOrder: SortOrder;
  displayMode: DisplayMode;
  thumbSize: number;
  showFilterBar: boolean;

  totalCount: number;
  querySeq: number;
  cardsByIndex: Record<number, EntryCardDto>;
  loadedPages: Record<number, boolean>;
  loadingPages: Record<number, boolean>;

  selectedIds: number[];
  lastClickedIndex: number | null;
  selectedDetail: EntryDetailDto | null;
  detailLoading: boolean;

  vaultModalOpen: boolean;
  commandPaletteOpen: boolean;
  createFolderModal: { open: boolean; parentId: string | null };
  toasts: ToastItem[];

  addToast: (message: string, variant?: ToastItem['variant']) => void;
  dismissToast: (id: string) => void;
  setVaultModalOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setCreateFolderModal: (state: { open: boolean; parentId: string | null }) => void;

  bootstrap: () => Promise<void>;
  refreshSidebarData: () => Promise<void>;
  fetchWindow: (offset: number, reset?: boolean) => Promise<void>;
  ensureRangeLoaded: (startIndex: number, endIndex: number) => void;
  applyDelta: (delta: StateDelta) => Promise<void>;

  setView: (view: ActiveViewKind, folderId?: string | null) => Promise<void>;
  setIncludeSubfolders: (val: boolean) => Promise<void>;
  setSearchText: (text: string) => Promise<void>;
  updateFilters: (patch: Partial<ActiveFiltersState>) => Promise<void>;
  clearFilters: () => Promise<void>;
  setSort: (field: SortField, order?: SortOrder) => Promise<void>;
  setDisplayMode: (mode: DisplayMode) => void;
  setThumbSize: (px: number) => void;
  setShowFilterBar: (show: boolean) => void;

  selectEntry: (entryId: number, index: number, mods?: { ctrl?: boolean; shift?: boolean }) => Promise<void>;
  clearSelection: () => void;
  loadEntryDetail: (entryId: number) => Promise<void>;

  createVault: (vaultDir: string, name: string) => Promise<void>;
  openVault: (vaultDir: string) => Promise<void>;
  backupVault: () => Promise<void>;
  addRoot: (label: string, absPath: string) => Promise<void>;
  removeRoot: (rootId: number) => Promise<void>;
  scanRoots: (rootId?: number) => Promise<void>;
  createVirtualEntry: (title: string, fileType: string, note?: string) => Promise<void>;
  createFolder: (name: string, parentId?: string | null) => Promise<void>;
  renameFolder: (folderId: string, name: string) => Promise<void>;
  assignEntriesToFolder: (folderId: string, entryIds: number[]) => Promise<void>;
  unassignEntriesFromFolder: (folderId: string, entryIds: number[]) => Promise<void>;
  updateEntryMeta: (entryId: number, title?: string, note?: string) => Promise<void>;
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
  }) => Promise<void>;
  setFieldValue: (entryId: number, fieldId: number, value: unknown) => Promise<void>;
  addRelation: (params: {
    subject_kind: string;
    subject_id: string;
    predicate: string;
    object_kind: string;
    object_id: string;
  }) => Promise<void>;
  removeRelation: (relationId: number) => Promise<void>;
  softDeleteEntries: (entryIds: number[], policy?: string) => Promise<void>;
  restoreEntries: (entryIds: number[]) => Promise<void>;
  runDotOp: (op: string, params?: Record<string, unknown>) => Promise<unknown>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

function buildSearchParams(
  s: VaultStoreState,
  offset: number,
  querySeq: number,
): SearchWindowParams {
  const { filters, activeView, activeFolderId, includeSubfolders, searchText, sortField, sortOrder } = s;
  return {
    text: searchText.trim() ? searchText : null,
    folder_id: activeView === 'folder' ? activeFolderId : null,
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
    special_view:
      activeView === 'uncategorized' || activeView === 'untagged' ? activeView : null,
    sort_field: sortField,
    sort_order: sortOrder,
    offset,
    limit: PAGE_SIZE,
    query_seq: querySeq,
  };
}

export const useVaultStore = create<VaultStoreState>((set, get) => ({
  connected: false,
  connectionError: null,
  busy: false,
  stats: null,
  vaultInfo: null,
  roots: [],
  relinkQueue: [],
  folders: [],
  tags: [],
  tagGroups: [],
  fieldDefs: [],
  facets: null,
  ops: [],

  activeView: 'all',
  activeFolderId: null,
  includeSubfolders: true,
  searchText: '',
  filters: { ...DEFAULT_FILTERS },
  sortField: 'modified_at',
  sortOrder: 'desc',
  displayMode: 'grid',
  thumbSize: 204,
  showFilterBar: false,

  totalCount: 0,
  querySeq: 0,
  cardsByIndex: {},
  loadedPages: {},
  loadingPages: {},

  selectedIds: [],
  lastClickedIndex: null,
  selectedDetail: null,
  detailLoading: false,

  vaultModalOpen: false,
  commandPaletteOpen: false,
  createFolderModal: { open: false, parentId: null },
  toasts: [],

  addToast: (message, variant = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, message, variant }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 3600);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setVaultModalOpen: (open) => set({ vaultModalOpen: open }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setCreateFolderModal: (createFolderModal) => set({ createFolderModal }),

  bootstrap: async () => {
    try {
      const [ops, stats, vaultInfo] = await Promise.all([
        vaultTransport.ops(),
        vaultTransport.query<VaultStatsDto>('vault.stats'),
        vaultTransport.query<VaultInfoDto>('vault.info'),
      ]);
      set({
        connected: true,
        connectionError: null,
        ops,
        stats,
        vaultInfo,
      });
      if (stats.vault_open) {
        await get().refreshSidebarData();
        await get().fetchWindow(0, true);
      } else {
        set({
          roots: [],
          folders: [],
          tags: [],
          fieldDefs: [],
          facets: null,
          relinkQueue: [],
          totalCount: 0,
          cardsByIndex: {},
          loadedPages: {},
        });
      }
    } catch (err) {
      set({
        connected: false,
        connectionError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  refreshSidebarData: async () => {
    const { stats } = get();
    if (!stats?.vault_open) return;
    try {
      const [nextStats, info, roots, folders, tags, tagGroups, fieldDefs, facets, relinkQueue] =
        await Promise.all([
          vaultTransport.query<VaultStatsDto>('vault.stats'),
          vaultTransport.query<VaultInfoDto>('vault.info'),
          vaultTransport.query<RootDto[]>('root.list'),
          vaultTransport.query<FolderTreeNodeDto[]>('folder.tree_with_counts'),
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
        tags,
        tagGroups,
        fieldDefs,
        facets,
        relinkQueue,
      });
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
      const params = buildSearchParams(get(), alignedOffset, nextSeq);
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
        };
      });
    } catch (err) {
      set((st) => {
        const nextLoading = { ...st.loadingPages };
        delete nextLoading[page];
        return { loadingPages: nextLoading };
      });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  ensureRangeLoaded: (startIndex, endIndex) => {
    const s = get();
    if (!s.stats?.vault_open || s.totalCount === 0) return;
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
  },

  setView: async (view, folderId = null) => {
    set({
      activeView: view,
      activeFolderId: view === 'folder' ? folderId : null,
      selectedIds: [],
      selectedDetail: null,
      lastClickedIndex: null,
    });
    if (view === 'relink') {
      const rq = await vaultTransport.query<RelinkItemDto[]>('root.relink_queue');
      set({ relinkQueue: rq });
    } else if (view !== 'trash') {
      await get().fetchWindow(0, true);
    }
  },

  setIncludeSubfolders: async (val) => {
    set({ includeSubfolders: val });
    await get().fetchWindow(0, true);
  },

  setSearchText: async (text) => {
    set({ searchText: text });
    await get().fetchWindow(0, true);
  },

  updateFilters: async (patch) => {
    set((s) => ({ filters: { ...s.filters, ...patch } }));
    await get().fetchWindow(0, true);
  },

  clearFilters: async () => {
    set({ filters: { ...DEFAULT_FILTERS }, searchText: '' });
    await get().fetchWindow(0, true);
  },

  setSort: async (field, order) => {
    set((s) => ({
      sortField: field,
      sortOrder: order ?? (s.sortField === field ? (s.sortOrder === 'desc' ? 'asc' : 'desc') : 'desc'),
    }));
    await get().fetchWindow(0, true);
  },

  setDisplayMode: (displayMode) => set({ displayMode }),
  setThumbSize: (thumbSize) => set({ thumbSize: Math.max(120, Math.min(340, thumbSize)) }),
  setShowFilterBar: (showFilterBar) => set({ showFilterBar }),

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

    set({ selectedIds: nextSelected, lastClickedIndex: anchor });

    if (nextSelected.length === 1) {
      await get().loadEntryDetail(nextSelected[0]);
    } else {
      set({ selectedDetail: null, detailLoading: false });
    }
  },

  clearSelection: () => set({ selectedIds: [], selectedDetail: null, lastClickedIndex: null }),

  loadEntryDetail: async (entryId) => {
    set({ detailLoading: true });
    try {
      const detail = await vaultTransport.query<EntryDetailDto>('entry.get_detail', {
        entry_id: entryId,
      });
      if (get().selectedIds.length === 1 && get().selectedIds[0] === entryId) {
        set({ selectedDetail: detail, detailLoading: false });
      } else {
        set({ detailLoading: false });
      }
    } catch (err) {
      set({ detailLoading: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  createVault: async (vaultDir, name) => {
    set({ busy: true });
    try {
      await vaultTransport.dispatch('vault.create', { vault_dir: vaultDir, name });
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
      await vaultTransport.dispatch('vault.open', { vault_dir: vaultDir });
      await get().bootstrap();
      set({ vaultModalOpen: false, busy: false });
      get().addToast('Opened vault', 'success');
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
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
    set({ busy: true });
    try {
      const params = typeof rootId === 'number' ? { root_id: rootId } : {};
      const outcome = await vaultTransport.dispatch<{
        scanned_files?: number;
        added_or_updated?: number;
        relinked?: number;
        missing?: number;
      }>('root.scan', params);
      await get().refreshSidebarData();
      await get().fetchWindow(0, true);
      set({ busy: false });
      const p = outcome.payload;
      get().addToast(
        `Scan complete: ${p.scanned_files ?? 0} files (${p.added_or_updated ?? 0} synced, ${p.relinked ?? 0} relinked)`,
        'success',
      );
    } catch (err) {
      set({ busy: false });
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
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
      const outcome = await vaultTransport.dispatch('folder.create', {
        name,
        parent_id: parentId,
      });
      await get().applyDelta(outcome.delta);
      get().addToast(`Created folder "${name}"`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  renameFolder: async (folderId, name) => {
    try {
      const outcome = await vaultTransport.dispatch('folder.rename', {
        folder_id: folderId,
        name,
      });
      await get().applyDelta(outcome.delta);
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
      await get().applyDelta(outcome.delta);
      get().addToast(`Assigned ${entryIds.length} item(s) to folder`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  unassignEntriesFromFolder: async (folderId, entryIds) => {
    try {
      const outcome = await vaultTransport.dispatch('folder.unassign_entries', {
        folder_id: folderId,
        entry_ids: entryIds,
      });
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  updateEntryMeta: async (entryId, title, note) => {
    try {
      const outcome = await vaultTransport.dispatch('entry.update_meta', {
        entry_id: entryId,
        title: title ?? null,
        note: note ?? null,
      });
      await get().applyDelta(outcome.delta);
      get().addToast('Saved metadata', 'success');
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
      await get().applyDelta(outcome.delta);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  unassignTags: async (entryIds, tagIds) => {
    try {
      const outcome = await vaultTransport.dispatch('tag.unassign', {
        entry_ids: entryIds,
        tag_ids: tagIds,
      });
      await get().applyDelta(outcome.delta);
    } catch (err) {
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
      });
      await get().applyDelta(outcome.delta);
      get().addToast(`Defined field "${def.label}"`, 'success');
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

  softDeleteEntries: async (entryIds, policy = 'remove_metadata_only') => {
    if (entryIds.length === 0) return;
    try {
      const outcome = await vaultTransport.dispatch('trash.soft_delete_entries', {
        entry_ids: entryIds,
        policy,
      });
      await get().applyDelta(outcome.delta);
      get().addToast(`Moved ${entryIds.length} item(s) to Trash`, 'info');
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
      await get().applyDelta(outcome.delta);
      get().addToast(`Restored ${entryIds.length} item(s)`, 'success');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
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
      await get().applyDelta(outcome.delta);
      get().addToast(`Undid: ${outcome.payload.undone ?? 'last action'}`, 'info');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },

  redo: async () => {
    try {
      const outcome = await vaultTransport.dispatch<{ redone?: string }>('history.redo', {});
      await get().applyDelta(outcome.delta);
      get().addToast(`Redid: ${outcome.payload.redone ?? 'action'}`, 'info');
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  },
}));
