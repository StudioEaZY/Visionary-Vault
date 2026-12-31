import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { listen } from '@tauri-apps/api/event';
import {
  BUILT_IN_PLATFORMS,
  definePraxisPlatform,
  PraxisBadge,
  PraxisButton,
  PraxisProvider,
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
import { GalleryHoverPreviewHost } from './components/GalleryHoverPreview';
import { WorkspaceConfirmDialogs } from './components/WorkspaceConfirmDialogs';
import { StudioDialog } from './components/StudioDialog';
import { MassDeletionReviewModal } from './components/MassDeletionReviewModal';
import { PrivacyReminderBar } from './components/PrivacyReminderBar';
import { BlackHoleSuckEffect } from './components/trash/BlackHoleSuckEffect';
import { useTrashFxStore } from './components/trash/trashFxStore';
import { useConfirmStore } from './store/confirmStore';
import { applyDrop } from './dnd/dropActions';
import {
  consumeDragClickSuppression,
  isTauriRuntime,
  resolveDropTargetAt,
  useDndStore,
  type DropPayload,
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
import { BUILT_IN_THEMES, useAppPreferences } from './store/preferencesStore';
import { resolveShortcut, type ShortcutCommandId } from './keyboard/shortcuts';
import { AtmosphereCanvas } from './components/AtmosphereCanvas';
import { ToastHost } from './components/ToastHost';
import { installPlaybackCoordinator } from './media/playbackCoordinator';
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
const OnboardingModal = lazy(() =>
  import('./components/OnboardingModal').then((m) => ({ default: m.OnboardingModal })),
);
import { canvasNative } from './canvas/canvasNative';
const CanvasWorkspace = lazy(() =>
  import('./canvas/CanvasWorkspace').then((m) => ({ default: m.CanvasWorkspace })),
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

function contrastTextForHex(hex: string): string {
  const value = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return '#ffffff';
  const r = parseInt(value.slice(0, 2), 16) / 255;
  const g = parseInt(value.slice(2, 4), 16) / 255;
  const b = parseInt(value.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.58 ? '#0b0d12' : '#ffffff';
}

export default function App() {
  const bootstrap = useVaultStore((s) => s.bootstrap);
  const stats = useVaultStore((s) => s.stats);
  const preferences = useAppPreferences((s) => s.preferences);
  const praxisPlatform = useVaultStore((s) => s.praxisPlatform);
  const colorMode = useVaultStore((s) => s.colorMode);
  const aweVisualizer = useVaultStore((s) => s.aweVisualizer);
  const ghostActive = useVaultStore((s) => s.ghostMode.active);
  const vaultModalOpen = useVaultStore((s) => s.vaultModalOpen);
  const onboardingOpen = useVaultStore((s) => s.onboardingOpen);
  const pendingLooseDrop = useVaultStore((s) => s.pendingLooseDrop);
  const resolvePendingLooseDrop = useVaultStore((s) => s.resolvePendingLooseDrop);
  const [switchLooseToToast, setSwitchLooseToToast] = useState(false);
  const suckEffect = useTrashFxStore((s) => s.suck);
  const clearSuckEffect = useTrashFxStore((s) => s.clearSuck);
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

  useEffect(() => {
    installPlaybackCoordinator();
  }, []);
  const externalPathsRef = useRef<string[]>([]);

  const handleExternalDrop = async (paths: string[], target: DropTarget | null) => {
    if (paths.length === 0) return;
    const store = useVaultStore.getState();
    const result = await store.importExternalPaths(paths);
    if (!result) return;

    if (target?.kind === 'folder' && result.entry_ids.length > 0) {
      await store.assignEntriesToFolder(target.id, result.entry_ids);
    } else if (
      target?.kind === 'gallery' &&
      store.activeView === 'folder' &&
      store.activeFolderId &&
      result.entry_ids.length > 0
    ) {
      await store.assignEntriesToFolder(store.activeFolderId, result.entry_ids);
    } else if (target?.kind === 'library' && target.id === 'trash' && result.entry_ids.length > 0) {
      await store.requestTrashEntries(result.entry_ids);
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
    let unlistenDrop: (() => void) | null = null;
    let unlistenDragEnd: (() => void) | null = null;
    let unlistenFsSync: (() => void) | null = null;
    let unlistenThumbReady: (() => void) | null = null;
    let disposed = false;

    void listen<{ entry_id?: number; id?: number; thumb_key?: string }>('vvault://thumb-ready', (ev) => {
      const store = useVaultStore.getState();
      const targetId = ev.payload?.entry_id ?? ev.payload?.id;
      if (!targetId) return;
      const cards = { ...store.cardsByIndex };
      let changed = false;
      for (const [idx, c] of Object.entries(cards)) {
        if (c && c.id === targetId) {
          cards[Number(idx)] = {
            ...c,
            thumb_key: ev.payload?.thumb_key || `${c.thumb_key}_r`,
          };
          changed = true;
        }
      }
      if (changed) {
        useVaultStore.setState({ cardsByIndex: cards });
      }
    })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlistenThumbReady = fn;
      })
      .catch(() => {});

    void listen('vvault://fs-sync', () => {
      const store = useVaultStore.getState();
      if (!store.vaultInfo || store.ghostMode.active) return;
      void store.refreshSidebarData();
      void store.fetchWindow(0, true);
    })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlistenFsSync = fn;
      })
      .catch(() => {});

    void listen('vvault://os-drag-end', () => {
      externalPathsRef.current = [];
      const dnd = useDndStore.getState();
      dnd.setOutboundEntries(null);
      dnd.endDrag();
      dnd.endExternal();
      document.body.classList.remove('vvault-internal-dragging');
    })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlistenDragEnd = fn;
      })
      .catch(() => {});

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        const scale = window.devicePixelRatio || 1;
        const dnd = useDndStore.getState();
        const outbound = dnd.outboundEntries;

        if (outbound && outbound.length > 0) {
          const entryPayload: DropPayload = { kind: 'entries', ids: outbound };
          if (payload.type === 'enter' || payload.type === 'over') {
            const x = payload.position.x / scale;
            const y = payload.position.y / scale;
            const target = resolveDropTargetAt(x, y, entryPayload);
            if (dnd.drag) {
              dnd.moveDrag(x, y, target);
            } else {
              dnd.beginDrag(entryPayload, x, y, target);
            }
            return;
          }
          if (payload.type === 'drop') {
            const x = payload.position.x / scale;
            const y = payload.position.y / scale;
            const target = resolveDropTargetAt(x, y, entryPayload);
            externalPathsRef.current = [];
            dnd.setOutboundEntries(null);
            dnd.endDrag();
            dnd.endExternal();
            document.body.classList.remove('vvault-internal-dragging');
            if (target) {
              applyDrop(entryPayload, target);
            }
            return;
          }
          // On 'leave', hide the in-window ghost while keeping outboundEntries active
          // so re-entering the window or dropping back in still acts as an internal drag.
          dnd.endDrag();
          dnd.endExternal();
          return;
        }

        if (payload.type === 'enter') {
          externalPathsRef.current = payload.paths;
          const x = payload.position.x / scale;
          const y = payload.position.y / scale;
          dnd.beginExternal(payload.paths, x, y, resolveDropTargetAt(x, y, 'external'));
          return;
        }
        if (payload.type === 'over') {
          if (externalPathsRef.current.length === 0) return;
          const x = payload.position.x / scale;
          const y = payload.position.y / scale;
          dnd.moveExternal(x, y, resolveDropTargetAt(x, y, 'external'));
          return;
        }
        if (payload.type === 'drop') {
          const x = payload.position.x / scale;
          const y = payload.position.y / scale;
          const target = resolveDropTargetAt(x, y, 'external');
          externalPathsRef.current = [];
          dnd.endExternal();
          void handleExternalDrop(payload.paths, target);
          return;
        }
        externalPathsRef.current = [];
        dnd.endExternal();
      })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlistenDrop = fn;
      })
      .catch(() => {
        // Browser previews and non-Tauri hosts do not provide native drop events.
      });

    return () => {
      disposed = true;
      unlistenDrop?.();
      unlistenDragEnd?.();
      unlistenFsSync?.();
      unlistenThumbReady?.();
      useDndStore.getState().endExternal();
      useDndStore.getState().setOutboundEntries(null);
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

  const resolvedTheme = useMemo(() => {
    const allThemes = [...BUILT_IN_THEMES, ...(preferences.customThemes ?? [])];
    return allThemes.find((t) => t.id === preferences.activeThemeId) ?? BUILT_IN_THEMES[0];
  }, [preferences.activeThemeId, preferences.customThemes]);

  const effectiveColorMode = resolvedTheme?.colorMode ?? colorMode;

  useEffect(() => {
    if (resolvedTheme && resolvedTheme.colorMode !== colorMode) {
      useVaultStore.getState().setColorMode(resolvedTheme.colorMode);
    }
  }, [resolvedTheme, colorMode]);

  useEffect(() => {
    document.documentElement.setAttribute('data-praxis-platform', praxisPlatform);
    document.documentElement.setAttribute('data-praxis-platform-id', praxisPlatform);
    document.documentElement.setAttribute('data-praxis-mode', effectiveColorMode);
  }, [praxisPlatform, effectiveColorMode]);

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
    const runShortcutCommand = (commandId: ShortcutCommandId): boolean => {
      const st = useVaultStore.getState();
      switch (commandId) {
        case 'command-palette':
          st.setCommandPaletteOpen(true);
          return true;
        case 'open-filters':
          st.setFiltersModalOpen(true);
          return true;
        case 'toggle-filter-bar':
          st.setShowFilterBar(!st.showFilterBar);
          return true;
        case 'collapse-sidebar':
          togglePanelDeepCollapse('vvault-sidebar');
          return true;
        case 'collapse-inspector':
          togglePanelDeepCollapse('vvault-inspector');
          return true;
        case 'copy':
        case 'cut':
          return copySelection(commandId === 'copy' ? 'copy' : 'cut');
        case 'paste':
          if (!useClipboardStore.getState().payload) return false;
          void pasteClipboard();
          return true;
        case 'duplicate':
          void duplicateSelection();
          return true;
        case 'mode-grid':
          st.setDisplayMode('grid');
          return true;
        case 'mode-list':
          st.setDisplayMode('list');
          return true;
        case 'mode-waterfall':
          st.setDisplayMode('waterfall');
          return true;
        case 'mode-landscape':
          st.setDisplayMode('landscape');
          return true;
        case 'mode-justified':
          st.setDisplayMode('justified');
          return true;
        case 'mode-river':
          st.setDisplayMode('river');
          return true;
        case 'manage-tags':
          st.setManageTagsModalOpen(true);
          return true;
        case 'manage-folders':
          st.setManageFoldersModalOpen(true);
          return true;
        case 'select-all':
          if (
            st.activeView === 'tags' ||
            st.activeView === 'relations' ||
            st.activeView === 'trash' ||
            st.activeView === 'salvage'
          ) {
            return false;
          }
          st.selectAllInGallery();
          return true;
        case 'delete': {
          const focusZone = useClipboardStore.getState().focusZone;
          if (focusZone === 'sidebar' && st.selectedFolderIds.length > 0) {
            const firstFolderId = st.selectedFolderIds[0];
            const findName = (nodes: typeof st.folders): string => {
              for (const n of nodes) {
                if (n.id === firstFolderId) return n.name;
                const nested = findName(n.children);
                if (nested) return nested;
              }
              return '';
            };
            st.setFolderDeleteModal({
              open: true,
              folderId: firstFolderId,
              folderIds: st.selectedFolderIds,
              folderName:
                st.selectedFolderIds.length > 1
                  ? `${st.selectedFolderIds.length} folders`
                  : findName(st.folders) || 'Folder',
            });
            return true;
          }
          const ids = st.selectedIds;
          if (ids.length === 0) return false;
          void st.requestTrashEntries(ids);
          return true;
        }
        case 'lightbox':
          if (st.selectedIds.length !== 1 || st.lightboxEntryId) return false;
          st.openLightbox(st.selectedIds[0]);
          return true;
        case 'canvas-toggle-morph':
          if (!useAppPreferences.getState().preferences.labsCanvasMode) return false;
          setMorphedCanvas((cur) => ({ open: !cur.open, entryIds: cur.open ? undefined : st.selectedIds }));
          return true;
        case 'canvas-open-mini':
          if (!useAppPreferences.getState().preferences.labsCanvasMode) return false;
          void canvasNative.openMiniWindow(null, st.selectedIds);
          return true;
        case 'canvas-toggle-click-through':
          void canvasNative.restoreAllInput();
          return true;
        default:
          return false;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      const shortcuts = useAppPreferences.getState().preferences.shortcuts;

      const alwaysAvailable = resolveShortcut(
        e,
        shortcuts,
        (command) => command.allowInInput === true,
      );
      if (alwaysAvailable) {
        if (runShortcutCommand(alwaysAvailable.id)) e.preventDefault();
        return;
      }

      if (isInput) return;

      // Shift+Delete schedules selected entries for OS Recycle Bin (always undoable, never permanent unlink)
      if (e.shiftKey && e.key === 'Delete') {
        const stShift = useVaultStore.getState();
        if (stShift.selectedIds.length > 0 && !stShift.lightboxEntryId) {
          e.preventDefault();
          void stShift.requestTrashEntries(stShift.selectedIds, undefined, 'recycle_bin');
          return;
        }
      }

      const st = useVaultStore.getState();
      const confirmSt = useConfirmStore.getState();
      const modalOpen =
        st.vaultModalOpen ||
        st.onboardingOpen ||
        st.commandPaletteOpen ||
        st.emmetModalOpen ||
        st.settingsModalOpen ||
        st.filtersModalOpen ||
        st.manageTagsModalOpen ||
        st.manageFoldersModalOpen ||
        st.folderDeleteModal.open ||
        st.shadowGuardOpen ||
        st.eagleModalOpen ||
        st.lightboxEntryId !== null ||
        confirmSt.trashConfirm !== null ||
        confirmSt.pasteConfirm !== null;

      const command = resolveShortcut(
        e,
        shortcuts,
        (candidate) => candidate.allowInInput !== true,
      );
      if (!command) return;

      // Never leak gallery/workspace shortcuts while Lightbox or any modal dialog is open
      if (modalOpen) {
        return;
      }
      // Never hijack Ctrl+C / Ctrl+X / Ctrl+A when the user has native text selected
      const hasTextSelection = Boolean(window.getSelection()?.toString().trim());
      if ((command.id === 'copy' || command.id === 'cut') && hasTextSelection) {
        return;
      }

      if (runShortcutCommand(command.id)) {
        e.preventDefault();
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

    // Non-blocking once-daily update check on desktop startup.
    if (vaultTransport.runtimeKind === 'tauri') {
      const CHECK_KEY = 'vvault.lastUpdateCheckAt';
      const nowMs = Date.now();
      let lastMs = 0;
      try {
        lastMs = Number(localStorage.getItem(CHECK_KEY) ?? 0);
      } catch {
        // ignore storage errors
      }
      if (!Number.isFinite(lastMs) || nowMs - lastMs >= 24 * 60 * 60 * 1000) {
        try {
          localStorage.setItem(CHECK_KEY, String(nowMs));
        } catch {
          // ignore storage errors
        }
        window.setTimeout(() => {
          void vaultTransport
            .checkUpdate(__VVAULT_NIGHTLY__)
            .then((res) => {
              if (res?.update_available) {
                useVaultStore
                  .getState()
                  .addToast(
                    res.channel === 'ms_store'
                      ? `Update ${res.latest_version} available in Microsoft Store (Settings > About).`
                      : `Update ${res.latest_version} available on GitHub (Settings > About).`,
                    'info',
                    { durationMs: 12000 },
                  );
              }
            })
            .catch(() => {});
        }, 6000);
      }
    }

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
    const activeTheme = resolvedTheme;
    if (activeTheme?.tokens) {
      const t = activeTheme.tokens;
      if (typeof t.surfaceCanvas === 'string') setVar(praxisVars.surfaceCanvas, t.surfaceCanvas);
      if (typeof t.surfacePanel === 'string') setVar(praxisVars.surfacePanel, t.surfacePanel);
      if (typeof t.surfaceStage === 'string') setVar(praxisVars.surfaceStage, t.surfaceStage);
      if (typeof t.surfaceElevated === 'string') setVar(praxisVars.surfaceElevated, t.surfaceElevated);
      if (typeof t.surfaceInset === 'string') setVar(praxisVars.surfaceInset, t.surfaceInset);
      if (typeof t.borderSubtle === 'string') setVar(praxisVars.borderSubtle, t.borderSubtle);
      if (typeof t.borderStrong === 'string') setVar(praxisVars.borderStrong, t.borderStrong);
      if (typeof t.textPrimary === 'string') setVar(praxisVars.textPrimary, t.textPrimary);
      if (typeof t.textSecondary === 'string') setVar(praxisVars.textSecondary, t.textSecondary);
      if (typeof t.textMuted === 'string') setVar(praxisVars.textMuted, t.textMuted);
      if (typeof t.thumbnailBg === 'string') style['--vvault-thumb-bg'] = t.thumbnailBg;
      if (typeof t.selectionBg === 'string') style['--vvault-selection-bg'] = t.selectionBg;
      if (typeof t.hoverBg === 'string') style['--vvault-hover-bg'] = t.hoverBg;
      if (typeof t.warningColor === 'string') style['--vvault-warning'] = t.warningColor;
      if (typeof t.folderColor === 'string') style['--vvault-folder-color'] = t.folderColor;
      if (typeof t.treeLine === 'string') style['--vvault-tree-line'] = t.treeLine;
      if (typeof t.popupSurface === 'string') style['--vvault-popup-surface'] = t.popupSurface;
      if (typeof t.contextMenuSurface === 'string') {
        style['--vvault-context-menu-surface'] = t.contextMenuSurface;
      }
      const isLightTheme = activeTheme.colorMode === 'light';
      style['--vvault-lightbox-matte'] =
        typeof t.lightboxMatte === 'string' ? t.lightboxMatte : isLightTheme ? '#e6eaf0' : '#0c0e13';
      style['--vvault-lightbox-chrome'] =
        typeof t.lightboxChrome === 'string' ? t.lightboxChrome : isLightTheme ? '#ffffff' : '#171a21';
      style['--vvault-lightbox-panel'] =
        typeof t.lightboxPanel === 'string' ? t.lightboxPanel : isLightTheme ? '#f8fafc' : '#1d212a';
      style['--vvault-lightbox-border'] =
        typeof t.lightboxBorder === 'string' ? t.lightboxBorder : isLightTheme ? '#b7c1cf' : '#343a47';
      style['--vvault-lightbox-overlay-text'] =
        typeof t.lightboxOverlayText === 'string'
          ? t.lightboxOverlayText
          : isLightTheme
            ? '#17202b'
            : '#f5f7fb';
      style['--vvault-lightbox-annotation'] =
        typeof t.lightboxAnnotation === 'string'
          ? t.lightboxAnnotation
          : isLightTheme
            ? '#9a4d00'
            : '#ffb347';
      if (typeof t.accentPrimary === 'string' && /^#[0-9a-fA-F]{6}$/.test(t.accentPrimary)) {
        const contrast = contrastTextForHex(t.accentPrimary);
        setVar(praxisVars.accentPrimary, t.accentPrimary);
        setVar(praxisVars.accentSoft, colorWithAlpha(t.accentPrimary, 0.16));
        setVar(praxisVars.accentContrast, contrast);
        setVar(praxisVars.buttonPrimaryBg, t.accentPrimary);
        setVar(praxisVars.buttonPrimaryText, contrast);
      }
    }
    if (preferences.accentColor) {
      const contrast = contrastTextForHex(preferences.accentColor);
      setVar(praxisVars.accentPrimary, preferences.accentColor);
      setVar(praxisVars.accentSoft, colorWithAlpha(preferences.accentColor, 0.16));
      setVar(praxisVars.accentContrast, contrast);
      setVar(praxisVars.buttonPrimaryBg, preferences.accentColor);
      setVar(praxisVars.buttonPrimaryText, contrast);
    }
    if (preferences.density === 'compact') {
      setVar(praxisVars.controlHeight, '28px');
    }
    return style as React.CSSProperties;
  }, [preferences.accentColor, resolvedTheme, preferences.density]);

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
    effectiveColorMode === 'dark' &&
    preferences.atmosphereIntensity > 0;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.vvaultAtmosphere = atmosphereActive ? 'true' : 'false';
    return () => {
      delete root.dataset.vvaultAtmosphere;
    };
  }, [atmosphereActive]);

  const [morphedCanvas, setMorphedCanvas] = useState<{ open: boolean; boardId?: string | null; entryIds?: number[] }>({ open: false });
  const [miniClickThroughActive, setMiniClickThroughActive] = useState(false);

  // Sync Labs config from Rust channel-scoped config/labs.json once vault opens.
  useEffect(() => {
    if (!stats?.vault_open) return;
    void vaultTransport
      .query<Record<string, unknown>>('vault.settings', {})
      .then((settings) => {
        const labs = settings['labs.config'] as
          | { psd_engine?: string; canvas_mode?: boolean }
          | undefined;
        if (labs && typeof labs === 'object') {
          useAppPreferences.getState().update({
            labsPsdEngine: labs.psd_engine === 'craft_psd' ? 'craft_psd' : 'legacy',
            labsCanvasMode: labs.canvas_mode === true,
          });
        }
      })
      .catch(() => {});
  }, [stats?.vault_open]);

  // Listen for canvas-open events & mini click-through recovery state.
  useEffect(() => {
    const onOpenMorphed = (ev: Event) => {
      const detail = (ev as CustomEvent<{ boardId?: string | null; entryIds?: number[] }>).detail;
      if (!useAppPreferences.getState().preferences.labsCanvasMode) return;
      setMorphedCanvas({ open: true, boardId: detail?.boardId ?? null, entryIds: detail?.entryIds });
    };
    window.addEventListener('vvault:open-morphed-canvas', onOpenMorphed);
    let unlisten: (() => void) | null = null;
    if (isTauriRuntime()) {
      void listen<{ label: string; enabled: boolean }>('vvault://canvas-click-through-changed', (ev) => {
        if (ev.payload?.label === 'canvas-mini') {
          setMiniClickThroughActive(Boolean(ev.payload.enabled));
        }
      }).then((fn) => {
        unlisten = fn;
      });
    }
    return () => {
      window.removeEventListener('vvault:open-morphed-canvas', onOpenMorphed);
      unlisten?.();
    };
  }, []);

  const rootStyle = useMemo(
    () => ({
      ...AWE_PRAXIS_THEME_VARS,
      ...(preferences.atmosphereEnabled && effectiveColorMode === 'dark'
        ? { backgroundColor: 'transparent' }
        : {}),
    }),
    [effectiveColorMode, preferences.atmosphereEnabled],
  );

  return (
    <PraxisProvider
      platform={praxisPlatform}
      colorMode={effectiveColorMode}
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
        {miniClickThroughActive && (
          <div
            style={{
              position: 'fixed',
              top: 10,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '7px 14px',
              borderRadius: 10,
              backgroundColor: 'rgba(180, 83, 9, 0.96)',
              color: '#ffffff',
              fontSize: 12,
              boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
            }}
          >
            <span>Mini Canvas is in Click-Through mode (mouse events pass through).</span>
            <button
              type="button"
              onClick={() => void canvasNative.restoreAllInput()}
              style={{
                border: '1px solid rgba(255,255,255,0.5)',
                borderRadius: 6,
                backgroundColor: 'rgba(0,0,0,0.22)',
                color: '#ffffff',
                padding: '4px 10px',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Restore Mouse Input
            </button>
          </div>
        )}
        {morphedCanvas.open && preferences.labsCanvasMode ? (
          <Suspense fallback={null}>
            <CanvasWorkspace
              mode="morphed"
              initialBoardId={morphedCanvas.boardId}
              initialEntryIds={morphedCanvas.entryIds}
              onExitMorphed={() => setMorphedCanvas({ open: false })}
            />
          </Suspense>
        ) : (
        <div style={{ position: 'relative', zIndex: 1, width: '100%', height: '100%' }}>
        <AweWorkspace
          initialPanels={INITIAL_PANELS}
          initialLayoutId="vvault-default-3pane"
          panels={PANEL_COMPONENTS}
          appTitle="Visionary Vault"
          theme={effectiveColorMode}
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
        )}
        <Suspense fallback={null}>
          {ghostActive && <EagleGhostHelper />}
          {onboardingOpen && <OnboardingModal />}
          {vaultModalOpen && <VaultManagerModal />}
          {shadowGuardOpen && <ShadowGuardModal />}
          {eagleModalOpen && <EaglePortModal />}
          {filtersModalOpen && <FiltersModal />}
          {manageTagsModalOpen && <ManageTagsModal />}
          {(manageFoldersModalOpen || emmetModalOpen) && <ManageFoldersModal />}
          {commandPaletteOpen && <CommandPaletteModal />}
          {folderDeleteOpen && <FolderDeleteModal />}
          {settingsModalOpen && <SettingsSnapshotsModal />}
          {lightboxOpen && <LightboxModal />}
        </Suspense>
        <PrivacyReminderBar />
        {suckEffect && (
          <BlackHoleSuckEffect
            key={suckEffect.token}
            items={suckEffect.items}
            startPos={suckEffect.startPos}
            targetPos={suckEffect.targetPos}
            onComplete={clearSuckEffect}
          />
        )}
        <DragOverlay />
        <GalleryHoverPreviewHost />
        <WorkspaceConfirmDialogs />
        {pendingLooseDrop && (
          <StudioDialog
            isOpen={Boolean(pendingLooseDrop)}
            onOpenChange={(next) => {
              if (!next) {
                setSwitchLooseToToast(false);
                void resolvePendingLooseDrop('cancel', false);
              }
            }}
            title="Folder-First Drop Tip"
            subtitle="Dropping loose local files creates copies inside the vault."
            width="min(520px, 92vw)"
            footer={
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 8, flexWrap: 'wrap' }}>
                <PraxisButton
                  label="Copy Loose Files Anyway"
                  variant="ghost"
                  onClick={() => {
                    const useToast = switchLooseToToast;
                    setSwitchLooseToToast(false);
                    void resolvePendingLooseDrop('copy_anyway', useToast);
                  }}
                />
                <PraxisButton
                  label="Attach Parent Folder Instead"
                  variant="primary"
                  onClick={() => {
                    const useToast = switchLooseToToast;
                    setSwitchLooseToToast(false);
                    void resolvePendingLooseDrop('attach_parent', useToast);
                  }}
                />
              </div>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <PraxisText size="sm" color="secondary">
                vVault works best when you drop a folder so files stay tracked in place with zero duplicates and live sync.
              </PraxisText>
              <div
                style={{
                  borderRadius: 8,
                  border: `1px solid ${praxisVars.borderSubtle}`,
                  backgroundColor: praxisVars.surfaceInset,
                  padding: '8px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <PraxisText size="xs" weight="semibold">
                  Detected parent folder(s):
                </PraxisText>
                {pendingLooseDrop.parentDirs.slice(0, 4).map((dir) => (
                  <PraxisText key={dir} type="code" size="xs" color="secondary" maxLines={1}>
                    {dir}
                  </PraxisText>
                ))}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={switchLooseToToast}
                  onChange={(e) => setSwitchLooseToToast(e.target.checked)}
                />
                <PraxisText size="xs" color="secondary">
                  Switch to quiet toast reminder instead of this dialog (disable fully in Settings &gt; General)
                </PraxisText>
              </label>
            </div>
          </StudioDialog>
        )}
        <MassDeletionReviewModal />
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
        <ToastHost />
      </div>
    </PraxisProvider>
  );
}
