import { useVaultStore } from '../store/vaultStore';
import type { DropPayload, DropTarget } from './dragDrop';
import { vaultTransport, type FolderTreeNodeDto, type TrashPolicy } from '../transport';

function findFolderNode(nodes: FolderTreeNodeDto[], targetId: string): FolderTreeNodeDto | null {
  for (const node of nodes) {
    if (node.id === targetId) return node;
    const nested = findFolderNode(node.children, targetId);
    if (nested) return nested;
  }
  return null;
}

function findFolderContext(
  nodes: FolderTreeNodeDto[],
  targetId: string,
  parentId: string | null = null,
): { parentId: string | null; siblings: FolderTreeNodeDto[] } | null {
  for (const node of nodes) {
    if (node.id === targetId) return { parentId, siblings: nodes };
    const nested = findFolderContext(node.children, targetId, node.id);
    if (nested) return nested;
  }
  return null;
}

export async function moveFolderRelative(
  movedId: string,
  targetId: string,
  position: 'above' | 'below',
): Promise<void> {
  if (movedId === targetId) return;
  const store = useVaultStore.getState();
  const targetContext = findFolderContext(store.folders, targetId);
  if (!targetContext) return;
  const currentContext = findFolderContext(store.folders, movedId);
  const siblings = targetContext.siblings
    .filter((folder) => folder.id !== movedId)
    .map((folder) => folder.id);
  const targetIndex = siblings.indexOf(targetId);
  if (targetIndex < 0) return;
  siblings.splice(targetIndex + (position === 'below' ? 1 : 0), 0, movedId);
  if (currentContext?.parentId !== targetContext.parentId) {
    await store.moveFolder(movedId, targetContext.parentId);
  }
  await store.reorderFolders(targetContext.parentId, siblings);
}

/**
 * Executes the semantic action for an internal drop. Keeping this in one place
 * means gallery cards, virtual folders, and Library Views all share one contract.
 */
export function applyDrop(payload: DropPayload, target: DropTarget): void {
  const store = useVaultStore.getState();

  if (payload.kind === 'trash') {
    const hasItems = payload.entryIds.length > 0 || payload.folderIds.length > 0;
    if (!hasItems) return;
    if (target.kind === 'trash-incinerator') {
      void store.purgeFromTrash(payload.entryIds, payload.folderIds);
      return;
    }
    if (target.kind === 'trash-policy') {
      void store.setTrashPolicy(
        payload.entryIds,
        payload.folderIds,
        target.id as TrashPolicy,
      );
      return;
    }
    if (target.kind === 'library' && target.id === 'all') {
      void store.restoreFromTrash(payload.entryIds, payload.folderIds, true);
      return;
    }
    if (target.kind === 'folder') {
      void (async () => {
        await store.restoreFromTrash(payload.entryIds, payload.folderIds, true);
        if (payload.entryIds.length > 0) {
          await store.assignEntriesToFolder(target.id, payload.entryIds);
        }
      })();
      return;
    }
    return;
  }

  if (payload.kind === 'entries') {
    const ids = payload.ids;
    if (ids.length === 0) return;

    if (target.kind === 'canvas-board') {
      void (async () => {
        try {
          if (target.id === '__new__') {
            const list = await vaultTransport
              .query<Array<{ id: string }>>('canvas.list', {})
              .catch(() => []);
            const res = await vaultTransport.dispatch<{ id: string; name: string }>('canvas.create', {
              name: `Canvas ${(Array.isArray(list) ? list.length : 0) + 1}`,
              entry_ids: ids,
            });
            await store.refreshSidebarSlice('folders');
            store.addToast(`Created Canvas "${res.payload.name}" with ${ids.length} asset(s)`, 'success');
          } else {
            await vaultTransport.dispatch('canvas.add_entries', {
              board_id: target.id,
              entry_ids: ids,
            });
            await store.refreshSidebarSlice('folders');
            store.addToast(`Added ${ids.length} asset(s) to Canvas`, 'success');
          }
        } catch (err) {
          store.addToast(err instanceof Error ? err.message : String(err), 'error');
        }
      })();
      return;
    }

    if (target.kind === 'folder') {
      const node = findFolderNode(store.folders, target.id);
      if (node?.icon === 'canvas') {
        void vaultTransport
          .query<{ id: string }>('canvas.get_by_folder', { folder_id: target.id })
          .then((board) =>
            vaultTransport.dispatch('canvas.add_entries', {
              board_id: board.id,
              entry_ids: ids,
            }),
          )
          .then(async () => {
            await store.refreshSidebarSlice('folders');
            store.addToast(`Added ${ids.length} asset(s) to Canvas "${node.name}"`, 'success');
          })
          .catch(() => {
            void store.assignEntriesToFolder(target.id, ids);
          });
        return;
      }
      void store.assignEntriesToFolder(target.id, ids);
      return;
    }

    if (target.kind !== 'library') return;

    switch (target.id) {
      case 'trash':
        void store.requestTrashEntries(ids);
        return;
      case 'uncategorized':
        void store.unassignAllFolders(ids);
        return;
      case 'untagged':
        void store.clearTagsFromEntries(ids);
        return;
      case 'tags':
        store.setSelectionIds(ids);
        store.setManageTagsModalOpen(true);
        return;
      case 'all':
        store.addToast('Items already belong to All Assets', 'info');
        return;
      default:
        store.addToast(`No drop action is defined for ${target.id}`, 'info');
        return;
    }
  }

  if (payload.kind === 'folder') {
    const movedIds = payload.ids && payload.ids.length > 0 ? payload.ids : [payload.id];
    if (target.kind === 'folder-root') {
      void (async () => {
        for (const fid of movedIds) {
          await store.moveFolder(fid, null);
        }
      })();
      return;
    }
    if (target.kind === 'folder') {
      const filtered = movedIds.filter((fid) => fid !== target.id);
      if (filtered.length === 0) return;
      if (target.position === 'on' || !target.position) {
        void (async () => {
          for (const fid of filtered) {
            await store.moveFolder(fid, target.id);
          }
        })();
      } else if (filtered.length === 1) {
        void moveFolderRelative(filtered[0], target.id, target.position);
      } else {
        const pos = target.position;
        void (async () => {
          for (const fid of filtered) {
            await moveFolderRelative(fid, target.id, pos);
          }
        })();
      }
    }
    return;
  }

  if (payload.kind === 'tags' && target.kind === 'tag-group') {
    const groupId = target.id === '__uncategorized__' ? null : target.id;
    for (const tagId of payload.ids) {
      void store.updateTag(tagId, { group_id: groupId });
    }
    return;
  }

  if (payload.kind === 'library' && target.kind === 'library') {
    if (payload.id === target.id) return;
    const current = store.libraryViewOrder;
    const next = current.filter((id) => id !== payload.id);
    const targetIndex = next.indexOf(target.id as (typeof next)[number]);
    next.splice(targetIndex >= 0 ? targetIndex : next.length, 0, payload.id);
    store.setLibraryViewOrder(next);
  }
}
