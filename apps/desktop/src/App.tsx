import { useEffect, useMemo } from 'react';
import * as stylex from '@stylexjs/stylex';
import { PraxisBadge, PraxisProvider } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  createSeamLayoutEngine,
  globalPanelRegistry,
  useWorkspaceState,
  WorkspaceLayout,
  type Layout,
} from '@awe/core';
import { registerDefaultVisualizers } from '@awe/extended';
import AppFrame from '@awe/extended/AppFrame';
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
    zIndex: 200,
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    pointerEvents: 'none',
  },
  toastItem: {
    padding: '8px 12px',
    borderRadius: praxisVars.radiusControl,
    backgroundColor: praxisVars.surfacePanel,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.45)',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '12.5px',
    color: praxisVars.textPrimary,
    pointerEvents: 'auto',
  },
});

function VaultAppFrame() {
  return (
    <AppFrame
      title="Visionary Vault"
      menuItems={[]}
      showMenuBar={false}
      showMenuBarActions={false}
    />
  );
}

const INITIAL_LAYOUTS: Layout[] = [
  {
    id: 'vvault-default-3pane',
    name: 'Explorer 3-Pane',
    isSystem: true,
    leftWidth: 270,
    rightWidth: 330,
    bottomHeight: 0,
    panels: [
      {
        id: 'app-root',
        title: 'Visionary Vault',
        type: 'app-frame',
        zone: 'center',
        headerVariant: 'app-shell',
      },
      {
        id: 'vvault-sidebar',
        parentId: 'app-root',
        title: 'Vault Tree',
        type: 'vvault.sidebar',
        zone: 'left',
        variant: 'core',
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
      },
    ],
  },
];

// Register once at module init so PersistentViewHost never remounts docked panels on state updates.
globalPanelRegistry.register('app-frame', VaultAppFrame, 'app-frame');
globalPanelRegistry.register('vvault.sidebar', SidebarPanel, 'core', {
  icon: 'folder',
  title: 'Vault Tree',
});
globalPanelRegistry.register('vvault.gallery', GalleryPanel, 'core', {
  icon: 'image',
  title: 'Gallery',
});
globalPanelRegistry.register('vvault.inspector', InspectorPanelView, 'core', {
  icon: 'layers',
  title: 'Inspector',
});
registerVaultCommands();

export default function App() {
  const bootstrap = useVaultStore((s) => s.bootstrap);
  const toasts = useVaultStore((s) => s.toasts);
  const dismissToast = useVaultStore((s) => s.dismissToast);

  useEffect(() => {
    registerDefaultVisualizers();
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

  const layoutEngine = useMemo(
    () =>
      createSeamLayoutEngine({
        initialPanels: INITIAL_LAYOUTS[0].panels,
      }),
    [],
  );

  const workspace = useWorkspaceState({
    systemLayouts: INITIAL_LAYOUTS,
    defaultActiveLayoutId: 'vvault-default-3pane',
    storagePrefix: 'vvault_workspace',
    layoutEngine,
  });

  const platform = vaultTransport.runtimeKind === 'tauri' ? 'desktop' : 'web';

  return (
    <PraxisProvider platform={platform} colorMode="dark" withAstryxTheme>
      <div {...stylex.props(styles.rootFill)}>
        <WorkspaceLayout
          zoningMode="eazy"
          eventBus={workspace.eventBus}
          spatialTracker={workspace.spatialTracker}
          layoutEngine={workspace.layoutEngine}
          activeProfileId={workspace.activeProfileId}
          containerLayouts={workspace.containerLayouts}
          seamGrids={workspace.seamGrids}
          computedSeamZones={workspace.computedSeamZones}
          activeSeamZone={workspace.activeSeamZone}
          hoveredPanelTarget={workspace.hoveredPanelTarget}
          contextualTabTarget={workspace.contextualTabTarget}
          visualizerDropResolution={workspace.visualizerDropResolution}
          pointerPos={workspace.pointerPos}
          dropPolicy={workspace.dropPolicy}
          lifetimeMode="geometry-overlay"
          panels={workspace.panels}
          leftWidth={workspace.leftWidth}
          rightWidth={workspace.rightWidth}
          bottomHeight={workspace.bottomHeight}
          draggedPanel={workspace.draggedPanel}
          resizingZone={workspace.resizingZone}
          focusedPanelId={workspace.focusedPanelId}
          onStartResizing={workspace.onStartResizing}
          onPanelDragStart={workspace.handlePanelDragStart}
          onArmDock={workspace.handleArmDock}
          onDropToZone={workspace.handleDropToZone}
          onDockFloatingPanel={workspace.handleDockFloatingPanel}
          onUndockPanel={workspace.handleUndockPanel}
          onPopout={workspace.handlePopoutPanel}
          onToggleFullScreen={workspace.handleToggleFullScreen}
          onToggleCollapse={workspace.handleToggleCollapse}
          onFocusPanel={workspace.handleFocusPanel}
          onUpdateFloatingPos={workspace.handleUpdateFloatingPos}
          onClosePanel={workspace.handleClosePanel}
          onCancelDock={workspace.handleCancelDock}
          onUpdatePanel={workspace.handleUpdatePanel}
          onResizeSeamTrack={workspace.handleResizeSeamTrack}
          onSetDockedPanelSize={workspace.handleSetDockedPanelSize}
          onCommitSeamZone={workspace.handleCommitSeamZone}
          onCommitTabStack={workspace.handleCommitTabStack}
          onSetAppFrameSubheaderVisible={workspace.handleSetAppFrameSubheaderVisible}
          onSetDropPolicy={workspace.handleSetDropPolicy}
          onSetProfile={workspace.handleSetProfile}
          onPromoteToGroupWindow={workspace.handlePromoteToGroupWindow}
          headerComponent={null}
          footerComponent={null}
        />
        <VaultManagerModal />
        <CommandPaletteModal />
        {toasts.length > 0 && (
          <div {...stylex.props(styles.toastStack)}>
            {toasts.map((t) => (
              <div
                key={t.id}
                onClick={() => dismissToast(t.id)}
                {...stylex.props(styles.toastItem)}
              >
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
                <span>{t.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </PraxisProvider>
  );
}
