import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  BUILT_IN_PLATFORMS,
  definePraxisPlatform,
  PraxisBadge,
  PraxisButton,
  PraxisProvider,
  PraxisSurface,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { HistoryStreamAdapter, Panel } from '@awe/core';
import { AweWorkspace, type ReactPanelComponent } from '@awe/react';
import {
  setActiveAweController,
  togglePanelDeepCollapse,
} from './awe/controllerBridge';
import { registerVaultCommands } from './commands/registerCommands';
import { DragOverlay } from './components/DragOverlay';
import {
  consumeDragClickSuppression,
  isTauriRuntime,
  resolveDropTargetAt,
  useDndStore,
  type DropTarget,
} from './dnd/dragDrop';
import {
  AwePanelContextMenu,
  SubmenuPalettePanelView,
} from './components/AwePanelContextMenu';
import { GalleryPanel } from './panels/GalleryPanel';
import { InspectorPanelView } from './panels/InspectorPanelView';
import { SidebarPanel } from './panels/SidebarPanel';
import { useVaultStore } from './store/vaultStore';
import { useAppPreferences } from './store/preferencesStore';
import { AtmosphereCanvas } from './components/AtmosphereCanvas';
import { copySelection, duplicateSelection, pasteClipboard } from './clipboard/clipboardActions';
import { useClipboardStore, type FocusZone } from './clipboard/clipboardStore';
import { vaultTransport, type CrashReportDto } from './transport';

const CommandPaletteModal = lazy(() =>
  import('./components/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal })),
);
const EagleGhostHelper = lazy(() =>
  import('./components/EagleGhostHelper').then((m) => ({ default: m.EagleGhostHelper })),
);
const EaglePortModal = lazy(() =>
  import('./components/EaglePortModal').then((m) => ({ default: m.EaglePortModal })),
);
const EmmetFolderModal = lazy(() =>
  import('./components/EmmetFolderModal').then((m) => ({ default: m.EmmetFolderModal })),
);
const FiltersModal = lazy(() =>
  import('./components/FiltersModal').then((m) => ({ default: m.FiltersModal })),
);
const FolderDeleteModal = lazy(() =>
  import('./components/FolderDeleteModal').then((m) => ({ default: m.FolderDeleteModal })),
);
const LightboxModal = lazy(() =>
  import('./components/LightboxModal').then((m) => ({ default: m.LightboxModal })),
);
const ManageTagsModal = lazy(() =>
  import('./components/ManageTagsModal').then((m) => ({ default: m.ManageTagsModal })),
);
const ManageFoldersModal = lazy(() =>
  import('./components/ManageFoldersModal').then((m) => ({ default: m.ManageFoldersModal })),
);
const SettingsSnapshotsModal = lazy(() =>
  import('./components/SettingsSnapshotsModal').then((m) => ({
    default: m.SettingsSnapshotsModal,
  })),
);
const ShadowGuardModal = lazy(() =>
  import('./components/ShadowGuardModal').then((m) => ({ default: m.ShadowGuardModal })),
);
const VaultManagerModal = lazy(() =>
  import('./components/VaultManagerModal').then((m) => ({ default: m.VaultManagerModal })),
);

const AWE_PRAXIS_THEME_VARS: React.CSSProperties = {
  '--awe-bg-canvas': praxisVars.surfaceCanvas,
  '--awe-bg-panel': praxisVars.surfacePanel,
  '--awe-bg-chrome': praxisVars.surfaceStage,
  '--awe-bg-elevated': praxisVars.surfaceElevated,
  '--awe-bg-inset': praxisVars.surfaceInset,
  '--awe-border': praxisVars.borderSubtle,
  '--awe-border-strong': praxisVars.borderStrong,
  '--awe-text-primary': praxisVars.textPrimary,
  '--awe-text-secondary': praxisVars.textSecondary,
  '--awe-text-muted': praxisVars.textMuted,
  '--awe-accent': praxisVars.accentPrimary,
  '--awe-accent-soft': praxisVars.accentSoft,
  '--awe-accent-contrast': praxisVars.accentContrast,
  '--awe-radius-inner': praxisVars.radiusInner,
  '--awe-radius-control': praxisVars.radiusControl,
  '--awe-radius-panel': praxisVars.radiusPanel,
  '--awe-shadow-floating': praxisVars.panelShadow,
  '--awe-backdrop-filter': praxisVars.backdropFilter,
  '--awe-font-ui': praxisVars.fontUi,
  '--awe-font-mono': praxisVars.fontMono,
} as React.CSSProperties;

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
  boundaryBar: {
    position: 'fixed',
    left: '50%',
    bottom: '18px',
    transform: 'translateX(-50%)',
    zIndex: 910,
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '8px 12px',
    borderRadius: '10px',
    backgroundColor: 'rgba(22, 24, 30, 0.94)',
    backdropFilter: 'blur(20px)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 14px 36px rgba(0, 0, 0, 0.5)',
    fontFamily: praxisVars.fontUi,
  },
  crashBar: {
    position: 'fixed',
    left: '50%',
    top: '44px',
    transform: 'translateX(-50%)',
    zIndex: 915,
    maxWidth: 'min(760px, 92vw)',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '8px 12px',
    borderRadius: '10px',
    backgroundColor: 'rgba(38, 20, 24, 0.95)',
    backdropFilter: 'blur(20px)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(245, 57, 79, 0.45)',
    boxShadow: '0 14px 36px rgba(0, 0, 0, 0.55)',
    fontFamily: praxisVars.fontUi,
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
        { id: 'col-left', weight: 1.7, fixedPx: null, minPx: 220 },
        { id: 'col-center', weight: 6.3, fixedPx: null, minPx: 320 },
        { id: 'col-right', weight: 2.0, fixedPx: null, minPx: 260 },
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
  'submenu-palette': SubmenuPalettePanelView,
};

registerVaultCommands();

function tokenVarName(token: string): string | null {
  const match = token.match(/var\((--[^)]+)\)/);
  return match ? match[1] : null;
}

function colorWithAlpha(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return `rgba(12, 140, 233, ${alpha})`;
  const red = parseInt(value.slice(0, 2), 16);
  const green = parseInt(value.slice(2, 4), 16);
  const blue = parseInt(value.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export default function App() {
  const bootstrap = useVaultStore((s) => s.bootstrap);
  const preferences = useAppPreferences((s) => s.preferences);
  const toasts = useVaultStore((s) => s.toasts);
  const dismissToast = useVaultStore((s) => s.dismissToast);
  const praxisPlatform = useVaultStore((s) => s.praxisPlatform);
  const colorMode = useVaultStore((s) => s.colorMode);
  const aweVisualizer = useVaultStore((s) => s.aweVisualizer);
  const ghostActive = useVaultStore((s) => s.ghostMode.active);
  const vaultModalOpen = useVaultStore((s) => s.vaultModalOpen);
  const shadowGuardOpen = useVaultStore((s) => s.shadowGuardOpen);
  const eagleModalOpen = useVaultStore((s) => s.eagleModalOpen);
  const filtersModalOpen = useVaultStore((s) => s.filtersModalOpen);
  const manageTagsModalOpen = useVaultStore((s) => s.manageTagsModalOpen);
  const manageFoldersModalOpen = useVaultStore((s) => s.manageFoldersModalOpen);
  const commandPaletteOpen = useVaultStore((s) => s.commandPaletteOpen);
  const emmetModalOpen = useVaultStore((s) => s.emmetModalOpen);
  const folderDeleteOpen = useVaultStore((s) => s.folderDeleteModal.open);
  const settingsModalOpen = useVaultStore((s) => s.settingsModalOpen);
  const lightboxOpen = useVaultStore((s) => s.lightboxEntryId !== null);

  const [aweCtxTarget, setAweCtxTarget] = useState<{
    panel: Panel;
    x: number;
    y: number;
  } | null>(null);
  const [lastCrash, setLastCrash] = useState<CrashReportDto | null>(null);
  const externalPathsRef = useRef<string[]>([]);

  const handleExternalDrop = async (paths: string[], target: DropTarget | null) => {
    if (paths.length === 0) return;
    const store = useVaultStore.getState();
    const result = await store.importExternalPaths(paths);
    if (!result) return;

    if (target?.kind === 'folder' && result.entry_ids.length > 0) {
      await store.assignEntriesToFolder(target.id, result.entry_ids);
    } else if (target?.kind === 'library' && target.id === 'trash' && result.entry_ids.length > 0) {
      await store.softDeleteEntries(result.entry_ids);
    } else if (
      target?.kind === 'library' &&
      target.id === 'tags' &&
      result.entry_ids.length > 0
    ) {
      store.setSelectionIds(result.entry_ids);
      store.setManageTagsModalOpen(true);
    }
  };

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        const scale = window.devicePixelRatio || 1;
        if (payload.type === 'enter') {
          externalPathsRef.current = payload.paths;
          const x = payload.position.x / scale;
          const y = payload.position.y / scale;
          useDndStore
            .getState()
            .beginExternal(payload.paths, x, y, resolveDropTargetAt(x, y, 'external'));
          return;
        }
        if (payload.type === 'over') {
          if (externalPathsRef.current.length === 0) return;
          const x = payload.position.x / scale;
          const y = payload.position.y / scale;
          useDndStore
            .getState()
            .moveExternal(x, y, resolveDropTargetAt(x, y, 'external'));
          return;
        }
        if (payload.type === 'drop') {
          const x = payload.position.x / scale;
          const y = payload.position.y / scale;
          const target = resolveDropTargetAt(x, y, 'external');
          externalPathsRef.current = [];
          useDndStore.getState().endExternal();
          void handleExternalDrop(payload.paths, target);
          return;
        }
        externalPathsRef.current = [];
        useDndStore.getState().endExternal();
      })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
      })
      .catch(() => {
        // Browser previews and non-Tauri hosts do not provide native drop events.
      });

    return () => {
      disposed = true;
      unlisten?.();
      useDndStore.getState().endExternal();
    };
  }, []);

  useEffect(() => {
    const onClickCapture = (event: MouseEvent) => {
      if (consumeDragClickSuppression()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('click', onClickCapture, true);
    return () => window.removeEventListener('click', onClickCapture, true);
  }, []);

  const documentAdapter = useMemo<HistoryStreamAdapter>(
    () => ({
      canUndo: () => useVaultStore.getState().docUndoDepth > 0,
      canRedo: () => useVaultStore.getState().docRedoDepth > 0,
      undo: () => {
        void useVaultStore.getState().undo();
      },
      redo: () => {
        void useVaultStore.getState().redo();
      },
    }),
    [],
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-praxis-platform', praxisPlatform);
    document.documentElement.setAttribute('data-praxis-platform-id', praxisPlatform);
    document.documentElement.setAttribute('data-praxis-mode', colorMode);
  }, [praxisPlatform, colorMode]);

  useEffect(() => {
    void bootstrap();
    void vaultTransport
      .getLastCrash()
      .then((c) => {
        if (c) setLastCrash(c);
      })
      .catch(() => {});
  }, [bootstrap]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const zone = target?.closest('[data-vvault-zone]')?.getAttribute('data-vvault-zone');
      if (zone === 'gallery' || zone === 'sidebar' || zone === 'inspector') {
        useClipboardStore.getState().setFocusZone(zone as FocusZone);
      }
    };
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

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        useVaultStore.getState().setFiltersModalOpen(true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        const st = useVaultStore.getState();
        st.setShowFilterBar(!st.showFilterBar);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === '[') {
        e.preventDefault();
        togglePanelDeepCollapse('vvault-sidebar');
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === ']') {
        e.preventDefault();
        togglePanelDeepCollapse('vvault-inspector');
        return;
      }

      if (isInput) return;

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === 'c' || key === 'x') {
          const handled = copySelection(key === 'c' ? 'copy' : 'cut');
          if (handled) {
            e.preventDefault();
            return;
          }
        }
        if (key === 'v' && useClipboardStore.getState().payload) {
          e.preventDefault();
          void pasteClipboard();
          return;
        }
        if (key === 'd') {
          e.preventDefault();
          void duplicateSelection();
          return;
        }
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const modeMap: Record<string, 'grid' | 'list' | 'waterfall' | 'landscape' | 'justified' | 'river'> = {
          '1': 'grid',
          '2': 'list',
          '3': 'waterfall',
          '4': 'landscape',
          '5': 'justified',
          '6': 'river',
        };
        if (modeMap[e.key]) {
          e.preventDefault();
          useVaultStore.getState().setDisplayMode(modeMap[e.key]);
          return;
        }
      }

      if (e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        useVaultStore.getState().setManageTagsModalOpen(true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        useVaultStore.getState().setManageFoldersModalOpen(true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        const st = useVaultStore.getState();
        if (
          st.activeView !== 'tags' &&
          st.activeView !== 'relations' &&
          st.activeView !== 'trash' &&
          st.activeView !== 'salvage'
        ) {
          e.preventDefault();
          st.selectAllInGallery();
        }
        return;
      }

      if (e.key === 'Delete') {
        const st = useVaultStore.getState();
        const ids = st.selectedIds;
        if (ids.length > 0) {
          e.preventDefault();
          const prefs = useAppPreferences.getState().preferences;
          if (
            prefs.confirmDeletions &&
            !window.confirm(
              `Move ${ids.length === 1 ? 'this item' : `${ids.length} items`} to Trash?`,
            )
          ) {
            return;
          }
          void st.softDeleteEntries(ids, prefs.trashDefaultPolicy);
        }
        return;
      }

      if (e.code === 'Space') {
        const st = useVaultStore.getState();
        if (st.selectedIds.length === 1 && !st.lightboxEntryId) {
          e.preventDefault();
          st.openLightbox(st.selectedIds[0]);
        }
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isInput) return;
      const items = e.clipboardData?.items ? Array.from(e.clipboardData.items) : [];
      const imgItem = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'));
      const imgFile = imgItem?.getAsFile();
      if (imgFile) {
        e.preventDefault();
        const mimeExt = (imgFile.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const reader = new FileReader();
        reader.onload = () => {
          const res = typeof reader.result === 'string' ? reader.result : '';
          if (res) {
            void useVaultStore.getState().ingestClipboard(null, null, res, mimeExt || 'png');
          }
        };
        reader.readAsDataURL(imgFile);
        return;
      }
      const text = e.clipboardData?.getData('text/plain') ?? '';
      const html = e.clipboardData?.getData('text/html') ?? '';
      if (text.trim() || html.trim()) {
        e.preventDefault();
        void useVaultStore.getState().ingestClipboard(text || null, html || null);
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, []);

  const customPlatforms = useMemo(() => {
    const make = (id: 'desktop' | 'web' | 'mobile') => {
      const base = BUILT_IN_PLATFORMS[id];
      return definePraxisPlatform({
        id,
        label: base.label,
        tagline: base.tagline,
        designLanguage: base.designLanguage,
        extends: id,
        behaviors: { ...base.behaviors, density: preferences.density },
      });
    };
    return { desktop: make('desktop'), web: make('web'), mobile: make('mobile') };
  }, [preferences.density]);

  const praxisTokenStyle = useMemo(() => {
    const style: Record<string, string> = {};
    const setVar = (token: string, value: string) => {
      const name = tokenVarName(token);
      if (name) style[name] = value;
    };
    if (preferences.accentColor) {
      setVar(praxisVars.accentPrimary, preferences.accentColor);
      setVar(praxisVars.accentSoft, colorWithAlpha(preferences.accentColor, 0.16));
      setVar(praxisVars.accentContrast, '#ffffff');
      setVar(praxisVars.buttonPrimaryBg, preferences.accentColor);
      setVar(praxisVars.buttonPrimaryText, '#ffffff');
    }
    if (preferences.density === 'compact') {
      setVar(praxisVars.controlHeight, '28px');
    }
    return style as React.CSSProperties;
  }, [preferences.accentColor, preferences.density]);

  const appliedStyleVarsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--vvault-popup-alpha', String(preferences.popupAlpha));
    root.style.setProperty('--vvault-popup-blur', `${preferences.popupBlur}px`);
    const nextVars =
      praxisTokenStyle && typeof praxisTokenStyle === 'object'
        ? Object.entries(praxisTokenStyle as Record<string, string>)
        : [];
    const nextNames = new Set(nextVars.map(([name]) => name));
    for (const name of appliedStyleVarsRef.current) {
      if (!nextNames.has(name)) root.style.removeProperty(name);
    }
    for (const [name, value] of nextVars) {
      root.style.setProperty(name, String(value));
    }
    appliedStyleVarsRef.current = nextNames;
  }, [preferences.popupAlpha, preferences.popupBlur, praxisTokenStyle]);

  const atmosphereActive =
    preferences.atmosphereEnabled &&
    colorMode === 'dark' &&
    preferences.atmosphereIntensity > 0;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.vvaultAtmosphere = atmosphereActive ? 'true' : 'false';
    return () => {
      delete root.dataset.vvaultAtmosphere;
    };
  }, [atmosphereActive]);

  const rootStyle = useMemo(
    () => ({
      ...AWE_PRAXIS_THEME_VARS,
      ...(preferences.atmosphereEnabled && colorMode === 'dark'
        ? { backgroundColor: 'transparent' }
        : {}),
    }),
    [colorMode, preferences.atmosphereEnabled],
  );

  return (
    <PraxisProvider
      platform={praxisPlatform}
      colorMode={colorMode}
      customPlatforms={customPlatforms}
      style={praxisTokenStyle}
      withAstryxTheme
    >
      <div
        {...stylex.props(styles.rootFill)}
        style={rootStyle}
        data-vvault-drop="gallery"
        data-vvault-drop-id="gallery"
      >
        {atmosphereActive && (
          <AtmosphereCanvas intensity={preferences.atmosphereIntensity} />
        )}
        <div style={{ position: 'relative', zIndex: 1, width: '100%', height: '100%' }}>
        <AweWorkspace
          initialPanels={INITIAL_PANELS}
          initialLayoutId="vvault-default-3pane"
          panels={PANEL_COMPONENTS}
          appTitle="Visionary Vault"
          theme={colorMode}
          windowChrome="custom"
          visualizerId={aweVisualizer}
          autoHandlePopout={true}
          appFrameHasSubheader={false}
          history={{ documentAdapter }}
          onControllerReady={(ctrl) => setActiveAweController(ctrl)}
          onPanelContextMenu={(panel, ev) => {
            ev.preventDefault();
            setAweCtxTarget({ panel, x: ev.clientX, y: ev.clientY });
          }}
          renderBoundaryPrompt={(prompt, actions) => (
            <div {...stylex.props(styles.boundaryBar)}>
              <PraxisBadge label="History" variant="info" />
              <PraxisText size="xs">{prompt.message}</PraxisText>
              {prompt.kind === 'document-to-layout-gate' && (
                <PraxisButton
                  label="Undo Layout"
                  variant="primary"
                  onClick={actions.enterLayoutUndo}
                />
              )}
              <PraxisButton label="Dismiss" variant="ghost" onClick={actions.dismiss} />
            </div>
          )}
        />
        </div>
        <Suspense fallback={null}>
          {ghostActive && <EagleGhostHelper />}
          {vaultModalOpen && <VaultManagerModal />}
          {shadowGuardOpen && <ShadowGuardModal />}
          {eagleModalOpen && <EaglePortModal />}
          {filtersModalOpen && <FiltersModal />}
          {manageTagsModalOpen && <ManageTagsModal />}
          {manageFoldersModalOpen && <ManageFoldersModal />}
          {commandPaletteOpen && <CommandPaletteModal />}
          {emmetModalOpen && <EmmetFolderModal />}
          {folderDeleteOpen && <FolderDeleteModal />}
          {settingsModalOpen && <SettingsSnapshotsModal />}
          {lightboxOpen && <LightboxModal />}
        </Suspense>
        <DragOverlay />
        <AwePanelContextMenu target={aweCtxTarget} onClose={() => setAweCtxTarget(null)} />
        {lastCrash && (
          <div {...stylex.props(styles.crashBar)}>
            <PraxisBadge label="Previous Crash" variant="error" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <PraxisText size="xs" maxLines={2}>
                [{lastCrash.source}] {lastCrash.message}
              </PraxisText>
            </div>
            <PraxisButton
              label="Copy Report"
              variant="secondary"
              onClick={() => {
                const txt = JSON.stringify(lastCrash, null, 2);
                void navigator.clipboard?.writeText(txt);
                useVaultStore.getState().addToast('Copied crash report to clipboard', 'info');
              }}
            />
            {vaultTransport.runtimeKind === 'tauri' && (
              <PraxisButton
                label="Open Logs"
                variant="ghost"
                onClick={() => void vaultTransport.openCrashLog()}
              />
            )}
            <PraxisButton
              label="Dismiss"
              variant="ghost"
              onClick={() => {
                setLastCrash(null);
                void vaultTransport.clearLastCrash();
              }}
            />
          </div>
        )}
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
