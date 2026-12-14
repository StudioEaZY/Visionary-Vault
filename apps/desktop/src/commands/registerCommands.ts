import { globalCommandRegistry } from '@awe/core';
import {
  resetWorkspaceLayout,
  togglePanelDeepCollapse,
} from '../awe/controllerBridge';
import { useVaultStore } from '../store/vaultStore';

let registered = false;

export function registerVaultCommands(): void {
  if (registered) return;
  registered = true;

  const reg = (id: string, name: string, section: string, run: () => void) => {
    globalCommandRegistry.register({
      id,
      name,
      plugin: 'Visionary Vault',
      section,
      static: true,
      handler: run,
    });
  };

  reg('vvault.vault.manage', 'Manage Vault & Roots', 'Vault', () => {
    useVaultStore.getState().setVaultModalOpen(true);
  });

  reg('vvault.root.scan', 'Scan All Roots', 'Roots', () => {
    void useVaultStore.getState().scanRoots();
  });

  reg('vvault.filter.toggle', 'Toggle Filter Bar', 'Gallery', () => {
    const st = useVaultStore.getState();
    st.setShowFilterBar(!st.showFilterBar);
  });

  reg('vvault.history.undo', 'Undo', 'History', () => {
    void useVaultStore.getState().undo();
  });

  reg('vvault.history.redo', 'Redo', 'History', () => {
    void useVaultStore.getState().redo();
  });

  reg('vvault.command_palette.open', 'Command Palette', 'App', () => {
    useVaultStore.getState().setCommandPaletteOpen(true);
  });

  reg('vvault.folder.emmet', 'Batch Create Folders (Emmet)', 'Folders', () => {
    useVaultStore.getState().setEmmetModalOpen(true);
  });

  reg('vvault.settings.open', 'Settings, Praxis Theme & Snapshots', 'App', () => {
    useVaultStore.getState().setSettingsModalOpen(true);
  });

  reg('vvault.view.tags', 'Open Tag Manager', 'Views', () => {
    void useVaultStore.getState().setView('tags');
  });

  reg('vvault.view.relations', 'Open Relations Knowledge Graph', 'Views', () => {
    void useVaultStore.getState().setView('relations');
  });

  reg('vvault.view.trash', 'Open 3-Column Retention Trash', 'Views', () => {
    void useVaultStore.getState().setView('trash');
  });

  reg('vvault.view.salvage', 'Open Color Salvage Yard', 'Views', () => {
    void useVaultStore.getState().setView('salvage');
  });

  reg('vvault.clipboard.paste', 'Smart Ingest from Clipboard', 'Clipboard', () => {
    void navigator.clipboard
      ?.readText()
      .then((text) => {
        if (text) return useVaultStore.getState().ingestClipboard(text, null);
      })
      .catch((err) => {
        useVaultStore.getState().addToast(String(err), 'error');
      });
  });

  reg('vvault.eagle.port', 'Port Eagle .library (Ghost Preview)', 'Import', () => {
    useVaultStore.getState().setEagleModalOpen(true);
  });

  reg('vvault.shadow.reconcile', 'Check Shadow Guard / Vanished Originals', 'Vault', () => {
    const store = useVaultStore.getState();
    void store.reconcileShadows(true).then(() => {
      useVaultStore.getState().setShadowGuardOpen(true);
    });
  });

  reg('vvault.manage_tags', 'Manage Tags (Batch / Create / Groups)', 'Tags', () => {
    useVaultStore.getState().setManageTagsModalOpen(true);
  });

  reg('vvault.filters.open', 'Open Filters Dialog', 'Gallery', () => {
    useVaultStore.getState().setFiltersModalOpen(true);
  });

  reg('vvault.sidebar.toggle_left', 'Toggle Left Vault Sidebar', 'Workspace', () => {
    togglePanelDeepCollapse('vvault-sidebar');
  });

  reg('vvault.sidebar.toggle_right', 'Toggle Right Inspector Sidebar', 'Workspace', () => {
    togglePanelDeepCollapse('vvault-inspector');
  });

  reg('vvault.layout.reset', 'Reset Default Workspace Layout', 'Workspace', () => {
    resetWorkspaceLayout();
  });
}
