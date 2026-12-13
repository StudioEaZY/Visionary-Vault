import { globalCommandRegistry } from '@awe/core';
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
}
