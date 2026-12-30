import { vaultTransport, type EntryDetailDto } from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { useAppPreferences } from '../store/preferencesStore';
import { useConfirmStore } from '../store/confirmStore';
import { setPanelCollapsed } from '../awe/controllerBridge';
import { type ClipboardPayload, useClipboardStore } from './clipboardStore';

function targetFolderId(): string | null {
  const st = useVaultStore.getState();
  if (st.activeView === 'folder' && st.activeFolderId) return st.activeFolderId;
  if (st.selectedFolderIds.length === 1) return st.selectedFolderIds[0];
  return null;
}

function selectedEntryIds(): number[] {
  const st = useVaultStore.getState();
  if (st.activeView === 'tags' || st.activeView === 'trash' || st.activeView === 'salvage') {
    return [];
  }
  return st.selectedIds;
}

function selectedFolderIds(): string[] {
  const st = useVaultStore.getState();
  return st.activeView === 'tags' || st.activeView === 'trash' || st.activeView === 'salvage'
    ? []
    : st.selectedFolderIds;
}

function toast(message: string, variant: 'success' | 'info' | 'error' = 'info') {
  useVaultStore.getState().addToast(message, variant);
}

export function copySelection(mode: 'copy' | 'cut') {
  const st = useVaultStore.getState();
  const clipboard = useClipboardStore.getState();
  if (clipboard.focusZone === 'sidebar' && selectedFolderIds().length > 0) {
    clipboard.setPayload({ kind: 'folders', mode, folderIds: selectedFolderIds() });
    toast(`${mode === 'cut' ? 'Cut' : 'Copied'} ${selectedFolderIds().length} folder(s)`);
    return true;
  }
  const entries = selectedEntryIds();
  if (entries.length === 0) return false;
  const sourceVaultDir = st.vaultInfo?.vault_dir ?? null;
  const sourceVaultName = st.vaultInfo?.vault_name ?? 'Source Vault';
  clipboard.setPayload({
    kind: 'entries',
    mode,
    entryIds: entries,
    sourceFolderId: mode === 'cut' && st.activeView === 'folder' ? st.activeFolderId : null,
    sourceVaultDir,
    sourceVaultName,
    resolvedPaths: [],
  });
  void (async () => {
    try {
      const res = await vaultTransport.query<EntryDetailDto[] | { details?: EntryDetailDto[] }>(
        'entry.get_details_batch',
        { entry_ids: entries },
      );
      const details = Array.isArray(res) ? res : res.details ?? [];
      const resolvedPaths = details
        .map((d) => {
          if (d.root_abs_path && d.rel_path) {
            const sep = d.root_abs_path.includes('\\') ? '\\' : '/';
            const base = d.root_abs_path.replace(/[\\/]+$/, '');
            const rel = d.rel_path.replace(/^[\\/]+/, '').replace(/\//g, sep);
            return `${base}${sep}${rel}`;
          }
          return d.last_known_abs_path ?? null;
        })
        .filter((p): p is string => Boolean(p && p.trim()));
      const cur = useClipboardStore.getState().payload;
      if (
        cur &&
        cur.kind === 'entries' &&
        cur.sourceVaultDir === sourceVaultDir &&
        cur.entryIds.length === entries.length &&
        cur.entryIds.every((id, idx) => id === entries[idx])
      ) {
        useClipboardStore.getState().setPayload({ ...cur, resolvedPaths });
      }
      if (mode === 'copy' && resolvedPaths.length > 0) {
        await vaultTransport.copyFilesToOsClipboard(resolvedPaths);
      }
    } catch {
      // Non-fatal: internal clipboard copy still works.
    }
  })();
  toast(`${mode === 'cut' ? 'Cut' : 'Copied'} ${entries.length} item(s)`);
  return true;
}

export async function copySelectedTags(): Promise<void> {
  const ids = selectedEntryIds();
  if (ids.length === 0) {
    toast('Select an item first', 'info');
    return;
  }
  try {
    const details = await Promise.all(
      ids.map((id) => vaultTransport.query<EntryDetailDto>('entry.get_detail', { entry_id: id })),
    );
    const tagIds = Array.from(
      new Set(
        details.flatMap((detail) => [
          ...detail.tags.map((tag) => tag.id),
          ...detail.inherited_tags.map((tag) => tag.id),
        ]),
      ),
    );
    if (tagIds.length === 0) {
      toast('The selection has no tags to copy', 'info');
      return;
    }
    useClipboardStore.getState().setPayload({ kind: 'tags', tagIds });
    toast(`Copied ${tagIds.length} tag(s)`);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), 'error');
  }
}

export async function copySelectedFolders(): Promise<void> {
  const ids = selectedEntryIds();
  if (ids.length === 0) {
    toast('Select an item first', 'info');
    return;
  }
  try {
    const details = await Promise.all(
      ids.map((id) => vaultTransport.query<EntryDetailDto>('entry.get_detail', { entry_id: id })),
    );
    const folderIds = Array.from(new Set(details.flatMap((detail) => detail.folders.map((folder) => folder.id))));
    if (folderIds.length === 0) {
      toast('The selection is not in any folders', 'info');
      return;
    }
    useClipboardStore.getState().setPayload({ kind: 'folderAssignments', folderIds });
    toast(`Copied ${folderIds.length} folder assignment(s)`);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), 'error');
  }
}

async function pasteEntries(
  payload: Extract<ClipboardPayload, { kind: 'entries' }>,
): Promise<void> {
  const st = useVaultStore.getState();
  const target = targetFolderId();
  const currentVaultDir = st.vaultInfo?.vault_dir ?? null;
  if (
    payload.sourceVaultDir &&
    currentVaultDir &&
    payload.sourceVaultDir !== currentVaultDir
  ) {
    const srcName = payload.sourceVaultName || 'another vault';
    const curName = st.vaultInfo?.vault_name || 'this vault';
    const paths = payload.resolvedPaths ?? [];
    if (paths.length === 0) {
      toast('Selected items have no resolvable disk paths to copy across vaults', 'error');
      return;
    }
    const confirmed = window.confirm(
      `Import ${paths.length} copied asset(s) from "${srcName}" into "${curName}"?\n\nFiles will be copied into this vault's managed library so both vaults stay independent.`,
    );
    if (!confirmed) return;
    try {
      const outcome = await vaultTransport.dispatch<{
        imported_files?: number;
        roots_to_scan?: number[];
        vault_paths?: string[];
      }>('vault.import_paths', { paths });
      await st.applyDelta(outcome.delta);
      const scanRoots = outcome.payload.roots_to_scan ?? [];
      for (const rid of scanRoots) {
        await vaultTransport.startScan(rid);
      }
      if (target && (outcome.payload.vault_paths?.length ?? 0) > 0) {
        const resolved = await vaultTransport.query<{ entry_ids: number[] }>(
          'vault.resolve_paths',
          { paths: outcome.payload.vault_paths },
        );
        if (resolved.entry_ids.length > 0) {
          await st.assignEntriesToFolder(target, resolved.entry_ids);
        }
      }
      await st.fetchWindow(0, true);
      toast(`Imported ${paths.length} asset(s) from "${srcName}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
    return;
  }

  if (payload.mode === 'cut') {
    if (!target) {
      toast('Choose a destination folder before pasting', 'info');
      return;
    }
    if (payload.sourceFolderId && payload.sourceFolderId === target) {
      toast('Items are already in that folder', 'info');
      return;
    }
    if (payload.sourceFolderId) {
      await st.moveEntriesBetweenFolders(payload.entryIds, payload.sourceFolderId, target);
    } else {
      await st.assignEntriesToFolder(target, payload.entryIds);
    }
    useClipboardStore.getState().clear();
    return;
  }

  if (!target) {
    const pasteBehavior = useAppPreferences.getState().preferences.pasteBehavior;
    let mode: 'clone' | 'uncategorized' =
      pasteBehavior === 'default' ? 'clone' : 'uncategorized';
    if (pasteBehavior === 'ask') {
      const choice = await useConfirmStore.getState().askPasteBehavior('internal');
      if (!choice) return;
      mode = choice;
    }
    await st.duplicateEntries(payload.entryIds, mode === 'clone' ? null : []);
    return;
  }

  const result = await vaultTransport.query<{
    assignments: Array<{ entry_id: number; folder_ids: string[] }>;
  }>('folder.batch_assignments', { entry_ids: payload.entryIds });
  const alreadyInTarget = new Set(
    result.assignments
      .filter((assignment) => assignment.folder_ids.includes(target))
      .map((assignment) => assignment.entry_id),
  );
  const toAssign = payload.entryIds.filter((id) => !alreadyInTarget.has(id));
  const toDuplicate = payload.entryIds.filter((id) => alreadyInTarget.has(id));
  if (toAssign.length > 0) {
    await st.assignEntriesToFolder(target, toAssign);
  }
  if (toDuplicate.length > 0) {
    await st.duplicateEntries(toDuplicate);
  }
}

async function pasteFolders(payload: Extract<ClipboardPayload, { kind: 'folders' }>): Promise<void> {
  const st = useVaultStore.getState();
  const target = targetFolderId();
  if (payload.mode === 'copy') {
    await st.duplicateFolders(payload.folderIds, target);
    return;
  }
  for (const folderId of payload.folderIds) {
    await st.moveFolder(folderId, target);
  }
  useClipboardStore.getState().clear();
}

async function pasteTags(payload: Extract<ClipboardPayload, { kind: 'tags' }>): Promise<void> {
  const entryIds = selectedEntryIds();
  if (entryIds.length === 0) {
    toast('Select one or more items before pasting tags', 'info');
    return;
  }
  const st = useVaultStore.getState();
  try {
    const outcome = await vaultTransport.dispatch('tag.assign', {
      entry_ids: entryIds,
      tag_ids: payload.tagIds,
    });
    await st.applyDelta(outcome.delta);
    toast(`Applied ${payload.tagIds.length} tag(s)`, 'success');
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), 'error');
  }
}

async function pasteFolderAssignments(
  payload: Extract<ClipboardPayload, { kind: 'folderAssignments' }>,
): Promise<void> {
  const entryIds = selectedEntryIds();
  if (entryIds.length === 0) {
    toast('Select one or more items before pasting folders', 'info');
    return;
  }
  const st = useVaultStore.getState();
  for (const folderId of payload.folderIds) {
    await st.assignEntriesToFolder(folderId, entryIds);
  }
}

export async function pasteClipboard(): Promise<boolean> {
  const clipboard = useClipboardStore.getState();
  const payload = clipboard.payload;
  if (!payload) return false;
  switch (payload.kind) {
    case 'entries':
      await pasteEntries(payload);
      break;
    case 'folders':
      await pasteFolders(payload);
      break;
    case 'tags':
      await pasteTags(payload);
      break;
    case 'folderAssignments':
      await pasteFolderAssignments(payload);
      break;
  }
  return true;
}

export async function duplicateSelection(): Promise<void> {
  const st = useVaultStore.getState();
  const clipboard = useClipboardStore.getState();
  if (clipboard.focusZone === 'sidebar' && selectedFolderIds().length > 0) {
    await st.duplicateFolders(selectedFolderIds(), targetFolderId());
    return;
  }
  const entries = selectedEntryIds();
  if (entries.length > 0) {
    await st.duplicateEntries(entries);
  }
}

export async function revealSelected(): Promise<void> {
  const st = useVaultStore.getState();
  const entryId = st.selectedIds[0] ?? null;
  const card =
    entryId === null
      ? undefined
      : Object.values(st.cardsByIndex).find((candidate) => candidate.id === entryId);
  let folderId = card?.primary_folder_id ?? st.selectedDetail?.folders[0]?.id ?? null;

  if (!folderId && entryId !== null) {
    await st.loadEntryDetail(entryId);
    const loaded = useVaultStore.getState().selectedDetail;
    folderId = loaded?.folders[0]?.id ?? null;
  }

  if (!folderId) {
    toast('No folder is assigned to this item', 'info');
    return;
  }

  setPanelCollapsed('vvault-sidebar', false);
  const alreadyThere = st.activeView === 'folder' && st.activeFolderId === folderId;
  if (!alreadyThere) {
    await st.setView('folder', folderId);
  }
  useVaultStore.getState().requestRevealFolder(folderId);
}

export async function copyText(value: string, label = 'Value'): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    toast(`${label} copied`, 'success');
  } catch {
    toast('Clipboard is unavailable', 'error');
  }
}
