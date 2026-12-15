import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { useVaultStore } from '../store/vaultStore';

export async function exportEntries(entryIds: number[], suggestedName?: string): Promise<void> {
  const store = useVaultStore.getState();
  if (entryIds.length === 0) {
    store.addToast('Select one or more entries to export', 'info');
    return;
  }
  if (!('__TAURI_INTERNALS__' in window)) {
    store.addToast('Download is available in the desktop app', 'info');
    return;
  }
  try {
    if (entryIds.length === 1) {
      const destination = await saveDialog({
        title: 'Download Asset',
        defaultPath: suggestedName || 'asset',
      });
      if (!destination) return;
      await invoke<string[]>('vvault_export_entries', {
        entryIds,
        destination,
        destinationIsFile: true,
      });
      store.addToast('Asset downloaded', 'success');
      return;
    }
    const destination = await openDialog({
      directory: true,
      multiple: false,
      title: 'Choose a destination folder',
    });
    if (!destination || typeof destination !== 'string') return;
    const paths = await invoke<string[]>('vvault_export_entries', {
      entryIds,
      destination,
      destinationIsFile: false,
    });
    store.addToast(`Downloaded ${paths.length} item(s)`, 'success');
  } catch (err) {
    store.addToast(err instanceof Error ? err.message : String(err), 'error');
  }
}
