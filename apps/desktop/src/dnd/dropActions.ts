import { useVaultStore } from '../store/vaultStore';
import type { DropPayload, DropTarget } from './dragDrop';
import type { FolderTreeNodeDto } from '../transport';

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
    if (
      target.kind === 'trash-incinerator' &&
      (payload.entryIds.length > 0 || payload.folderIds.length > 0)
    ) {
      void store.purgeFromTrash(payload.entryIds, payload.folderIds);
    }
    return;
  }

  if (payload.kind === 'entries') {
    const ids = payload.ids;
    if (ids.length === 0) return;

    if (target.kind === 'folder') {
      void store.assignEntriesToFolder(target.id, ids);
      return;
    }

    if (target.kind !== 'library') return;

    switch (target.id) {
      case 'trash':
        void store.softDeleteEntries(ids);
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
    if (target.kind === 'folder-root') {
      void store.moveFolder(payload.id, null);
      return;
    }
    if (target.kind === 'folder') {
      if (target.position === 'on' || !target.position) {
        void store.moveFolder(payload.id, target.id);
      } else {
        void moveFolderRelative(payload.id, target.id, target.position);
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
