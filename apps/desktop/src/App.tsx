import { useEffect } from 'react';
import * as stylex from '@stylexjs/stylex';
import { PraxisBadge, PraxisProvider, PraxisSurface, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { Panel } from '@awe/core';
import { AweWorkspace, type ReactPanelComponent } from '@awe/react';
import { registerVaultCommands } from './commands/registerCommands';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { VaultManagerModal } from './components/VaultManagerModal';
import { GalleryPanel } from './panels/GalleryPanel';
import { InspectorPanelView } from './panels/InspectorPanelView';
import { SidebarPanel } from './panels/SidebarPanel';
import { useVaultStore } from './store/vaultStore';
import { vaultTransport } from './transport';

const styles = stylex.create({
  rootFill: {
    width: '100vw',
    height: '100vh',
    overflow: 'hidden',
    backgroundColor: praxisVars.surfaceCanvas,
    color: praxisVars.textPrimary,
    position: 'relative',
  },
  toastStack: {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: 900,
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    pointerEvents: 'none',
  },
  toastHit: {
    pointerEvents: 'auto',
    cursor: 'pointer',
  },
  toastRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
});

const INITIAL_PANELS: readonly Panel[] = [
  {
    id: 'app-root',
    title: 'Visionary Vault',
    type: 'app-frame',
    zone: 'center',
    variant: 'app-frame',
    headerVariant: 'app-shell',
    seamGrid: {
      colTracks: [
        { id: 'col-left', weight: 2.2, fixedPx: null, minPx: 220 },
        { id: 'col-center', weight: 5.3, fixedPx: null, minPx: 320 },
        { id: 'col-right', weight: 2.5, fixedPx: null, minPx: 260 },
      ],
      rowTracks: [{ id: 'row-main', weight: 1, fixedPx: null, minPx: 80 }],
      cells: [
        { id: 'cell-left', kind: 'panel', panelId: 'vvault-sidebar', c0: 0, c1: 1, r0: 0, r1: 1 },
        { id: 'cell-center', kind: 'panel', panelId: 'vvault-gallery', c0: 1, c1: 2, r0: 0, r1: 1 },
        { id: 'cell-right', kind: 'panel', panelId: 'vvault-inspector', c0: 2, c1: 3, r0: 0, r1: 1 },
      ],
    },
  },
  {
    id: 'vvault-sidebar',
    parentId: 'app-root',
    title: 'Vault Tree',
    type: 'vvault.sidebar',
    zone: 'left',
    variant: 'core',
    state: { sizing: { minWidth: 220 } },
  },
  {
    id: 'vvault-gallery',
    parentId: 'app-root',
    title: 'Gallery',
    type: 'vvault.gallery',
    zone: 'center',
    variant: 'core',
  },
  {
    id: 'vvault-inspector',
    parentId: 'app-root',
    title: 'Inspector',
    type: 'vvault.inspector',
    zone: 'right',
    variant: 'core',
    state: { sizing: { minWidth: 260 } },
  },
];

const PANEL_COMPONENTS: Record<string, ReactPanelComponent> = {
  'vvault.sidebar': SidebarPanel,
  'vvault.gallery': GalleryPanel,
  'vvault.inspector': InspectorPanelView,
};

registerVaultCommands();

export default function App() {
  const bootstrap = useVaultStore((s) => s.bootstrap);
  const toasts = useVaultStore((s) => s.toasts);
  const dismissToast = useVaultStore((s) => s.dismissToast);

  const platform = vaultTransport.runtimeKind === 'tauri' ? 'desktop' : 'web';

  useEffect(() => {
    document.documentElement.setAttribute('data-praxis-platform', platform);
    document.documentElement.setAttribute('data-praxis-platform-id', platform);
    document.documentElement.setAttribute('data-praxis-mode', 'dark');
  }, [platform]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        useVaultStore.getState().setCommandPaletteOpen(true);
        return;
      }
      if (!isInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          void useVaultStore.getState().redo();
        } else {
          void useVaultStore.getState().undo();
        }
        return;
      }
      if (!isInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        void useVaultStore.getState().redo();
        return;
      }
      if (!isInput && e.key === 'Delete') {
        const ids = useVaultStore.getState().selectedIds;
        if (ids.length > 0) {
          e.preventDefault();
          void useVaultStore.getState().softDeleteEntries(ids);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <PraxisProvider platform={platform} colorMode="dark" withAstryxTheme>
      <div {...stylex.props(styles.rootFill)}>
        <AweWorkspace
          initialPanels={INITIAL_PANELS}
          initialLayoutId="vvault-default-3pane"
          panels={PANEL_COMPONENTS}
          appTitle="Visionary Vault"
          theme="dark"
          windowChrome="custom"
          appFrameHasSubheader={false}
          history={false}
        />
        <VaultManagerModal />
        <CommandPaletteModal />
        {toasts.length > 0 && (
          <div {...stylex.props(styles.toastStack)}>
            {toasts.map((t) => (
              <div
                key={t.id}
                onClick={() => dismissToast(t.id)}
                {...stylex.props(styles.toastHit)}
              >
                <PraxisSurface variant="elevated" padding="sm">
                  <div {...stylex.props(styles.toastRow)}>
                    <PraxisBadge
                      label={t.variant.toUpperCase()}
                      variant={
                        t.variant === 'error'
                          ? 'error'
                          : t.variant === 'success'
                            ? 'success'
                            : 'info'
                      }
                    />
                    <PraxisText size="sm">{t.message}</PraxisText>
                  </div>
                </PraxisSurface>
              </div>
            ))}
          </div>
        )}
      </div>
    </PraxisProvider>
  );
}
