import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  PraxisBadge,
  PraxisButton,
  PraxisProvider,
  PraxisStatusDot,
  PraxisToken,
  InspectorPanel,
} from '@praxis/core';
import { Text, Heading } from '@astryxdesign/core';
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
import { vaultTransport, type VaultStatsDto } from './transport';

interface SmokeEngineState {
  stats: VaultStatsDto | null;
  pingResult: string;
  onPing: () => void;
}

const SmokeEngineContext = createContext<SmokeEngineState>({
  stats: null,
  pingResult: '',
  onPing: () => {},
});

const styles = stylex.create({
  rootFill: {
    width: '100vw',
    height: '100vh',
    overflow: 'hidden',
    backgroundColor: praxisVars.surfaceCanvas,
    color: praxisVars.textPrimary,
  },
  panelPad: {
    padding: '12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    height: '100%',
    overflow: 'auto',
    boxSizing: 'border-box',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  mutedText: {
    color: praxisVars.textSecondary,
    fontSize: '12px',
  },
  monoBox: {
    padding: '10px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    fontFamily: praxisVars.fontMono,
    fontSize: '11.5px',
    color: praxisVars.textPrimary,
    whiteSpace: 'pre-wrap',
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

function SidebarSmokePanel() {
  return (
    <div {...stylex.props(styles.panelPad)}>
      <div {...stylex.props(styles.row)}>
        <Heading level={5}>Vault Explorer</Heading>
        <PraxisBadge label="0 Sidecars" variant="info" />
      </div>
      <Text size="sm">Multi-root non-destructive navigation tree (Phase 3).</Text>
      <div {...stylex.props(styles.row)}>
        <PraxisToken label="All Assets" />
        <PraxisToken label="Uncategorized" />
        <PraxisToken label="Relink Queue" />
        <PraxisToken label="Trash" />
      </div>
    </div>
  );
}

function GallerySmokePanel() {
  const { stats, pingResult, onPing } = useContext(SmokeEngineContext);
  return (
    <div {...stylex.props(styles.panelPad)}>
      <div {...stylex.props(styles.row)}>
        <Heading level={4}>Visionary Vault — Phase 0 Engine Shell</Heading>
        <PraxisStatusDot
          label={vaultTransport.runtimeKind === 'tauri' ? 'Tauri v2 Native' : 'Web Transport'}
          status="success"
        />
      </div>
      <Text size="sm">
        10,000+ asset baseline · Nested enum sequential dispatcher · SQLite WAL + FTS5 · AWE + Praxis/Astryx.
      </Text>
      <div {...stylex.props(styles.row)}>
        <PraxisButton label="Ping Rust Dispatcher" variant="primary" onClick={onPing} />
        {stats && <PraxisBadge label={`${stats.registered_ops} Projected Ops`} />}
        {stats && <PraxisBadge label={`${stats.processed_messages} Dispatched`} />}
      </div>
      {pingResult && <div {...stylex.props(styles.monoBox)}>{pingResult}</div>}
    </div>
  );
}

function InspectorSmokePanel() {
  const { stats } = useContext(SmokeEngineContext);
  return (
    <div {...stylex.props(styles.panelPad)}>
      <InspectorPanel title="Engine Telemetry" subtitle="vvault-core">
        <div {...stylex.props(styles.panelPad)}>
          <div {...stylex.props(styles.row)}>
            <span {...stylex.props(styles.mutedText)}>Runtime</span>
            <PraxisBadge label={vaultTransport.runtimeKind.toUpperCase()} />
          </div>
          <div {...stylex.props(styles.row)}>
            <span {...stylex.props(styles.mutedText)}>Dispatch Model</span>
            <PraxisToken label={stats?.dispatch_model ?? 'connecting...'} />
          </div>
          <div {...stylex.props(styles.row)}>
            <span {...stylex.props(styles.mutedText)}>Target Priority</span>
            <PraxisToken label="Win x86_64 -> Web -> Mobile" />
          </div>
        </div>
      </InspectorPanel>
    </div>
  );
}

const INITIAL_LAYOUTS: Layout[] = [
  {
    id: 'vvault-default-3pane',
    name: 'Explorer 3-Pane',
    isSystem: true,
    leftWidth: 260,
    rightWidth: 320,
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

// Register once with stable component references so PersistentViewHost never remounts panels on state updates.
globalPanelRegistry.register('app-frame', VaultAppFrame, 'app-frame');
globalPanelRegistry.register('vvault.sidebar', SidebarSmokePanel, 'core', {
  icon: 'folder',
  title: 'Vault Tree',
});
globalPanelRegistry.register('vvault.gallery', GallerySmokePanel, 'core', {
  icon: 'image',
  title: 'Gallery',
});
globalPanelRegistry.register('vvault.inspector', InspectorSmokePanel, 'core', {
  icon: 'layers',
  title: 'Inspector',
});

export default function App() {
  const [stats, setStats] = useState<VaultStatsDto | null>(null);
  const [pingResult, setPingResult] = useState<string>('');

  const refreshStats = async () => {
    try {
      const next = await vaultTransport.query<VaultStatsDto>('vault.stats');
      setStats(next);
    } catch (err) {
      setPingResult(String(err));
    }
  };

  const handlePing = async () => {
    try {
      const outcome = await vaultTransport.dispatch('vault.ping', {
        echo: 'phase-0-smoke',
      });
      setPingResult(JSON.stringify(outcome, null, 2));
      await refreshStats();
    } catch (err) {
      setPingResult(String(err));
    }
  };

  useEffect(() => {
    registerDefaultVisualizers();
    void refreshStats();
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

  const smokeCtx = useMemo<SmokeEngineState>(
    () => ({ stats, pingResult, onPing: handlePing }),
    [stats, pingResult],
  );

  const platform = vaultTransport.runtimeKind === 'tauri' ? 'desktop' : 'web';

  return (
    <PraxisProvider platform={platform} colorMode="dark" withAstryxTheme>
      <SmokeEngineContext.Provider value={smokeCtx}>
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
        </div>
      </SmokeEngineContext.Provider>
    </PraxisProvider>
  );
}
