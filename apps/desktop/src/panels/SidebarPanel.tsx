import React, { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import * as stylex from '@stylexjs/stylex';
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Folder,
  FolderInput,
  FolderPlus,
  FolderTree,
  GitFork,
  Layers,
  LayoutGrid,
  Palette,
  Pencil,
  PictureInPicture2,
  Plus,
  RefreshCw,
  Scissors,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisIconButton,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport, type FolderTreeNodeDto } from '../transport';
import { useVaultStore, type ActiveViewKind } from '../store/vaultStore';
import { useAppPreferences } from '../store/preferencesStore';
import { canvasNative } from '../canvas/canvasNative';
import { useI18n } from '../i18n/i18nStore';
import { sharedStyles } from '../styles/shared';
import { isTauriRuntime, startPointerDrag, useDndStore } from '../dnd/dragDrop';
import { FOLDER_ICON_CHOICES, FolderIcon } from '../folders/folderIcons';
import { pasteClipboard } from '../clipboard/clipboardActions';
import { useClipboardStore } from '../clipboard/clipboardStore';
import { useConfirmStore } from '../store/confirmStore';
import { moveFolderRelative } from '../dnd/dropActions';
import { StudioDialog } from '../components/StudioDialog';
import { TrashBlackHole, type TrashHoleState } from '../components/trash/TrashBlackHole';
import { SalvageEctoplasm } from '../components/trash/SalvageEctoplasm';
import { SalvageRelease } from '../components/trash/SalvageRelease';
import {
  VaultContextMenu,
  type VaultMenuItem,
  type VaultQuickAction,
} from '../components/VaultContextMenu';

const ICON_COLORS = [
  '#94a3b8',
  '#ef4444',
  '#f97316',
  '#f59e0b',
  '#eab308',
  '#84cc16',
  '#22c55e',
  '#10b981',
  '#14b8a6',
  '#06b6d4',
  '#0ea5e9',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#a855f7',
  '#d946ef',
  '#ec4899',
  '#f43f5e',
];

const LINE_COLORS = [
  '#475569',
  '#ef4444',
  '#f59e0b',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#a855f7',
  '#ec4899',
];

const DOT_PALETTE = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4'];

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '9px 10px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
  },
  scrollArea: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: '8px 6px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  navBtn: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    width: '100%',
    height: '29px',
    flexShrink: 0,
    paddingInline: '8px',
    borderRadius: praxisVars.radiusInner,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12.5px',
    fontWeight: 500,
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.05)',
      color: praxisVars.textPrimary,
    },
  },
  navBtnActive: {
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  navBtnAncestor: {
    backgroundColor: 'rgba(59, 130, 246, 0.08)',
    color: praxisVars.textPrimary,
  },
  navBtnAncestorCollapsed: {
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
    borderColor: 'rgba(59, 130, 246, 0.35)',
  },
  navBtnDropTarget: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
  },
  activeAccentBar: {
    position: 'absolute',
    right: '0px',
    top: '4px',
    bottom: '4px',
    width: '3px',
    borderRadius: '3px 0 0 3px',
    backgroundColor: praxisVars.accentPrimary,
    pointerEvents: 'none',
  },
  navLabelLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
    minWidth: 0,
    overflow: 'visible',
  },
  countText: {
    fontSize: '11px',
    fontFamily: praxisVars.fontMono,
    color: praxisVars.textMuted,
    flexShrink: 0,
  },
  treeGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
    flexShrink: 0,
  },
  folderRow: {
    position: 'relative',
    display: 'flex',
    alignItems: 'stretch',
    height: '28px',
    flexShrink: 0,
    paddingRight: '8px',
    paddingLeft: '4px',
    borderRadius: praxisVars.radiusInner,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    cursor: 'pointer',
    userSelect: 'none',
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.05)',
    },
  },
  folderDropAbove: {
    borderTopColor: praxisVars.accentPrimary,
    borderTopWidth: '2px',
  },
  folderDropBelow: {
    borderBottomColor: praxisVars.accentPrimary,
    borderBottomWidth: '2px',
  },
  folderContent: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flex: 1,
    minWidth: 0,
  },
  guideCol: {
    position: 'relative',
    width: '14px',
    flexShrink: 0,
    alignSelf: 'stretch',
  },
  chevronBtn: {
    width: '16px',
    height: '16px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textMuted,
    cursor: 'pointer',
    padding: 0,
    flexShrink: 0,
  },
  trashVortexIdle: {
    width: '18px',
    height: '18px',
    borderRadius: '999px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    background:
      'radial-gradient(circle, rgba(59,130,246,0.92) 0%, rgba(139,92,246,0.45) 55%, transparent 80%)',
    boxShadow: '0 0 8px rgba(59,130,246,0.55)',
    color: '#e0f2fe',
  },
  trashVortexHot: {
    background:
      'radial-gradient(circle, rgba(249,115,22,0.95) 0%, rgba(239,68,68,0.65) 55%, transparent 82%)',
    boxShadow: '0 0 12px rgba(239,68,68,0.85)',
    color: '#fff7ed',
  },
  collapseLink: {
    alignSelf: 'flex-start',
    padding: '2px 8px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textMuted,
    fontSize: '11px',
    cursor: 'pointer',
    ':hover': {
      color: praxisVars.textPrimary,
    },
  },
  bottomDock: {
    padding: '8px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: praxisVars.borderSubtle,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexShrink: 0,
  },
  filterTriggerBtn: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '28px',
    paddingInline: '9px',
    borderRadius: praxisVars.radiusControl,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textSecondary,
    fontSize: '12px',
    cursor: 'pointer',
    flexShrink: 0,
    ':hover': {
      color: praxisVars.textPrimary,
      borderColor: praxisVars.borderStrong,
    },
  },
  activeDotSmall: {
    width: '6px',
    height: '6px',
    borderRadius: '999px',
    backgroundColor: praxisVars.accentPrimary,
  },
  dbPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '4px 7px',
    borderRadius: '999px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04)',
  },
  dbDotBtn: {
    width: '12px',
    height: '12px',
    borderRadius: '999px',
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.28)',
    padding: 0,
    cursor: 'pointer',
    transitionProperty: 'transform, box-shadow',
    transitionDuration: '120ms',
    ':hover': {
      transform: 'scale(1.25)',
    },
  },
  dbDotActive: {
    transform: 'scale(1.25)',
    borderColor: '#ffffff',
    boxShadow: `0 0 0 2px ${praxisVars.accentPrimary}`,
  },
  dbAddBtn: {
    width: '16px',
    height: '16px',
    borderRadius: '999px',
    borderWidth: 0,
    backgroundColor: 'rgba(255,255,255,0.08)',
    color: praxisVars.textSecondary,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: praxisVars.accentPrimary,
      color: praxisVars.accentContrast,
    },
  },
  swatchGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  colorChip: {
    width: '22px',
    height: '22px',
    borderRadius: '999px',
    borderWidth: '2px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    cursor: 'pointer',
    padding: 0,
  },
  colorChipActive: {
    borderColor: '#ffffff',
    transform: 'scale(1.12)',
  },
});

function flattenVisibleFolders(
  nodes: FolderTreeNodeDto[],
  collapsedIds: Record<string, boolean>,
): FolderTreeNodeDto[] {
  const out: FolderTreeNodeDto[] = [];
  for (const n of nodes) {
    out.push(n);
    if (!collapsedIds[n.id] && n.children.length > 0) {
      out.push(...flattenVisibleFolders(n.children, collapsedIds));
    }
  }
  return out;
}

function folderAncestorIds(
  nodes: FolderTreeNodeDto[],
  targetId: string,
  trail: string[] = [],
): string[] | null {
  for (const node of nodes) {
    if (node.id === targetId) return trail;
    const found = folderAncestorIds(node.children, targetId, [...trail, node.id]);
    if (found) return found;
  }
  return null;
}

export const SidebarPanel: React.FC = () => {
  const { t } = useI18n();
  const stats = useVaultStore((s) => s.stats);
  const vaultInfo = useVaultStore((s) => s.vaultInfo);
  const knownVaults = useVaultStore((s) => s.knownVaults);
  const facets = useVaultStore((s) => s.facets);
  const filters = useVaultStore((s) => s.filters);
  const folders = useVaultStore((s) => s.folders);
  const relinkQueue = useVaultStore((s) => s.relinkQueue);
  const shadowQueue = useVaultStore((s) => s.shadowQueue);
  const activeView = useVaultStore((s) => s.activeView);
  const activeFolderId = useVaultStore((s) => s.activeFolderId);
  const selectedFolderIds = useVaultStore((s) => s.selectedFolderIds);
  const lastClickedFolderId = useVaultStore((s) => s.lastClickedFolderId);
  const treeLineStyle = useVaultStore((s) => s.treeLineStyle);
  const libraryViewOrder = useVaultStore((s) => s.libraryViewOrder);
  const libraryViewsExpanded = useVaultStore((s) => s.libraryViewsExpanded);
  const customizerFolder = useVaultStore((s) => s.customizerFolder);
  const busy = useVaultStore((s) => s.busy);

  const setView = useVaultStore((s) => s.setView);
  const selectFolders = useVaultStore((s) => s.selectFolders);
  const setVaultModalOpen = useVaultStore((s) => s.setVaultModalOpen);
  const switchVault = useVaultStore((s) => s.switchVault);
  const setShadowGuardOpen = useVaultStore((s) => s.setShadowGuardOpen);
  const setEagleModalOpen = useVaultStore((s) => s.setEagleModalOpen);
  const setEmmetModalOpen = useVaultStore((s) => s.setEmmetModalOpen);
  const setSettingsModalOpen = useVaultStore((s) => s.setSettingsModalOpen);
  const openSettingsAt = useVaultStore((s) => s.openSettingsAt);
  const scanProgress = useVaultStore((s) => s.scanProgress);
  const [bgBrainStatus, setBgBrainStatus] = useState<{ running: boolean; pending: number } | null>(null);

  useEffect(() => {
    if (!stats?.vault_open) {
      setBgBrainStatus(null);
      return;
    }
    let alive = true;
    let timer: number | null = null;
    const poll = () => {
      if (document.hidden) return;
      void vaultTransport
        .query<{
          index_state?: { running?: boolean; paused?: boolean; pending?: number };
          pipeline_stages?: {
            paused?: boolean;
            cloud_vision_mode?: 'manual' | 'automatic';
            stages?: Array<{ stage?: string; pending?: number }>;
          };
        }>('semantic.model_status')
        .then((res) => {
          if (!alive) return;
          const paused = Boolean(res.pipeline_stages?.paused ?? res.index_state?.paused);
          const running = Boolean(res.index_state?.running && !paused);
          const cloudAuto = res.pipeline_stages?.cloud_vision_mode === 'automatic';
          const pending =
            paused
              ? 0
              : (res.pipeline_stages?.stages ?? []).reduce(
                  (acc, st) =>
                    st.stage === 'cloud_vision' && !cloudAuto ? acc : acc + (st.pending ?? 0),
                  0,
                ) || (res.index_state?.pending ?? 0);
          setBgBrainStatus({ running, pending });
        })
        .catch(() => {});
    };
    poll();
    let debounceTimer: number | null = null;
    let unlisten: (() => void) | null = null;
    if (vaultTransport.runtimeKind === 'tauri') {
      void listen('vvault://brain-status', () => {
        if (!alive || document.hidden) return;
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          poll();
        }, 500);
      }).then((fn) => {
        if (alive) {
          unlisten = fn;
        } else {
          fn();
        }
      });
    }
    timer = window.setInterval(poll, bgBrainStatus?.running || (bgBrainStatus?.pending ?? 0) > 0 ? 4000 : 15000);
    return () => {
      alive = false;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      unlisten?.();
      if (timer !== null) window.clearInterval(timer);
    };
  }, [stats?.vault_open, bgBrainStatus?.running, bgBrainStatus?.pending]);
  const setFiltersModalOpen = useVaultStore((s) => s.setFiltersModalOpen);
  const setFolderDeleteModal = useVaultStore((s) => s.setFolderDeleteModal);
  const setCustomizerFolder = useVaultStore((s) => s.setCustomizerFolder);
  const setLibraryViewOrder = useVaultStore((s) => s.setLibraryViewOrder);
  const setLibraryViewsExpanded = useVaultStore((s) => s.setLibraryViewsExpanded);
  const tagsCount = useVaultStore((s) => s.tags.length);
  const salvageCount = useVaultStore(
    (s) => s.facets?.total_salvage ?? s.salvageData.total_count,
  );
  const salvageWindow = useVaultStore((s) => s.salvageData.window);
  const trashConfirmOpen = useConfirmStore((s) => s.trashConfirm !== null);
  const trashCount = (facets?.total_trashed ?? 0) + (facets?.total_trashed_folders ?? 0);
  const [trashVisualState, setTrashVisualState] = useState<TrashHoleState>('idle');
  const prevTrashCountRef = useRef(trashCount);
  const trashStateTimerRef = useRef<number | null>(null);
  const [salvageFx, setSalvageFx] = useState<'idle' | 'ectoplasm' | 'release'>('idle');
  const prevSalvageCountRef = useRef(salvageCount);
  const salvageFxTimerRef = useRef<number | null>(null);
  const salvageFxColors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of salvageWindow) {
      for (const color of item.colors) {
        counts.set(color, (counts.get(color) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([color]) => color);
  }, [salvageWindow]);

  useEffect(() => {
    if (trashConfirmOpen) {
      setTrashVisualState('suspense');
      return;
    }
    if (trashVisualState === 'suspense') {
      if (trashCount > prevTrashCountRef.current) {
        setTrashVisualState('consuming');
        if (trashStateTimerRef.current !== null) window.clearTimeout(trashStateTimerRef.current);
        trashStateTimerRef.current = window.setTimeout(() => setTrashVisualState('idle'), 1500);
      } else {
        setTrashVisualState('rejected');
        if (trashStateTimerRef.current !== null) window.clearTimeout(trashStateTimerRef.current);
        trashStateTimerRef.current = window.setTimeout(() => setTrashVisualState('idle'), 1200);
      }
    } else if (trashCount > prevTrashCountRef.current) {
      setTrashVisualState('consuming');
      if (trashStateTimerRef.current !== null) window.clearTimeout(trashStateTimerRef.current);
      trashStateTimerRef.current = window.setTimeout(() => setTrashVisualState('idle'), 1500);
    }
    prevTrashCountRef.current = trashCount;
  }, [trashConfirmOpen, trashCount, trashVisualState]);

  useEffect(() => {
    if (salvageCount > prevSalvageCountRef.current) {
      setSalvageFx('ectoplasm');
      if (salvageFxTimerRef.current !== null) window.clearTimeout(salvageFxTimerRef.current);
      salvageFxTimerRef.current = window.setTimeout(() => setSalvageFx('idle'), 5000);
    } else if (salvageCount < prevSalvageCountRef.current) {
      setSalvageFx('release');
      if (salvageFxTimerRef.current !== null) window.clearTimeout(salvageFxTimerRef.current);
      salvageFxTimerRef.current = window.setTimeout(() => setSalvageFx('idle'), 3500);
    }
    prevSalvageCountRef.current = salvageCount;
  }, [salvageCount]);

  useEffect(
    () => () => {
      if (trashStateTimerRef.current !== null) window.clearTimeout(trashStateTimerRef.current);
      if (salvageFxTimerRef.current !== null) window.clearTimeout(salvageFxTimerRef.current);
    },
    [],
  );
  const smartFolders = useVaultStore((s) => s.smartFolders);
  const applySmartFolder = useVaultStore((s) => s.applySmartFolder);
  const deleteSmartFolder = useVaultStore((s) => s.deleteSmartFolder);
  const scanRoots = useVaultStore((s) => s.scanRoots);
  const assignEntriesToFolder = useVaultStore((s) => s.assignEntriesToFolder);
  const restoreEntries = useVaultStore((s) => s.restoreEntries);
  const createFolder = useVaultStore((s) => s.createFolder);
  const renameFolder = useVaultStore((s) => s.renameFolder);
  const moveFolder = useVaultStore((s) => s.moveFolder);
  const duplicateFolders = useVaultStore((s) => s.duplicateFolders);
  const addToast = useVaultStore((s) => s.addToast);
  const customizeFolder = useVaultStore((s) => s.customizeFolder);

  const revealFolderRequest = useVaultStore((s) => s.revealFolderRequest);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [folderDropZone, setFolderDropZone] = useState<{
    id: string;
    pos: 'above' | 'on' | 'below';
  } | null>(null);
  const [folderDialog, setFolderDialog] = useState<{
    open: boolean;
    targetId: string | null;
    value: string;
  }>({ open: false, targetId: null, value: '' });
  const [inlineCreate, setInlineCreate] = useState<{
    parentId: string | null;
    value: string;
    busy: boolean;
  } | null>(null);
  const inlineCreateInputRef = useRef<HTMLInputElement>(null);
  const inlineCreateCancelledRef = useRef(false);
  const [folderCtxMenu, setFolderCtxMenu] = useState<{
    open: boolean;
    x: number;
    y: number;
    folder: FolderTreeNodeDto | null;
  }>({ open: false, x: 0, y: 0, folder: null });

  const [draftIconColor, setDraftIconColor] = useState<string | undefined>(undefined);
  const [draftLineColor, setDraftLineColor] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!revealFolderRequest) return;
    const targetId = revealFolderRequest.folderId;
    const ancestors = folderAncestorIds(folders, targetId);
    if (ancestors) {
      setCollapsedIds((previous) => {
        const next = { ...previous };
        for (const ancestorId of ancestors) delete next[ancestorId];
        delete next[targetId];
        return next;
      });
    }
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        const row = document.querySelector(`[data-folder-id="${CSS.escape(targetId)}"]`);
        row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [revealFolderRequest, folders]);

  useEffect(() => {
    if (!inlineCreate) return;
    const frame = requestAnimationFrame(() => {
      inlineCreateInputRef.current?.focus();
      inlineCreateInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [inlineCreate?.parentId]);

  const [draftIcon, setDraftIcon] = useState('folder');
  const draggedViewRef = useRef<ActiveViewKind | null>(null);
  const dropTargetKind = useDndStore(
    (s) => s.drag?.target?.kind ?? s.external?.target?.kind ?? null,
  );
  const dropTargetId = useDndStore(
    (s) => s.drag?.target?.id ?? s.external?.target?.id ?? null,
  );
  const dropTargetPos = useDndStore(
    (s) => s.drag?.target?.position ?? s.external?.target?.position ?? null,
  );
  const htmlDragEnabled = !isTauriRuntime();

  const openCustomizer = (folder: FolderTreeNodeDto) => {
    setDraftIconColor(folder.color ?? undefined);
    setDraftLineColor(folder.line_color ?? undefined);
    setDraftIcon(folder.icon || 'folder');
    setCustomizerFolder(folder);
  };

  const hasActiveFilters = useMemo(() => {
    return (
      filters.tags.length > 0 ||
      filters.fileTypes.length > 0 ||
      Boolean(filters.colorHex) ||
      filters.shape !== 'any' ||
      filters.minWidth !== null ||
      filters.maxWidth !== null ||
      filters.minHeight !== null ||
      filters.maxHeight !== null ||
      filters.minSizeBytes !== null ||
      filters.maxSizeBytes !== null ||
      filters.hasNote !== 'any' ||
      filters.hasLinks !== 'any' ||
      filters.hasComments !== 'any' ||
      filters.hasRelations !== 'any'
    );
  }, [filters]);

  const smartMetaById = useMemo<
    Record<
      ActiveViewKind,
      { label: string; count: number | string; icon: (hot?: boolean) => React.ReactNode } | undefined
    >
  >(
    () => ({
      all: {
        label: t('sidebar.allAssets'),
        count: facets?.total_active ?? stats?.total_entries ?? 0,
        icon: () => <Layers size={14} />,
      },
      uncategorized: {
        label: t('sidebar.uncategorized'),
        count: facets?.uncategorized_count ?? 0,
        icon: () => <Folder size={14} />,
      },
      untagged: {
        label: t('sidebar.untagged'),
        count: facets?.untagged_count ?? 0,
        icon: () => <Tag size={14} />,
      },
      tags: {
        label: t('sidebar.tagManager'),
        count: tagsCount,
        icon: () => <Tag size={14} />,
      },
      relations: {
        label: t('sidebar.relationsGraph'),
        count: 'Graph',
        icon: () => <GitFork size={14} />,
      },
      relink: {
        label: t('sidebar.missingRelink'),
        count: relinkQueue.length,
        icon: () => <AlertTriangle size={14} color={relinkQueue.length > 0 ? '#f59e0b' : undefined} />,
      },
      trash: {
        label: t('sidebar.trash'),
        count: (facets?.total_trashed ?? 0) + (facets?.total_trashed_folders ?? 0),
        icon: (hot?: boolean) => (
          <span {...stylex.props(styles.trashVortexIdle, hot && styles.trashVortexHot)}>
            <Trash2 size={11} />
          </span>
        ),
      },
      salvage: {
        label: t('sidebar.salvageYard'),
        count: salvageCount,
        icon: () => <Palette size={14} />,
      },
      folder: undefined,
    }),
    [facets, stats?.total_entries, tagsCount, relinkQueue.length, salvageCount, t],
  );

  const orderedSmartItems = useMemo(() => {
    const items = libraryViewOrder
      .map((id) => {
        const meta = smartMetaById[id];
        return meta ? { id, ...meta } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (libraryViewsExpanded) return items;
    const top4 = items.slice(0, 4);
    const activeHidden = items.find((i, idx) => idx >= 4 && i.id === activeView);
    if (activeHidden) return [...top4.slice(0, 3), activeHidden];
    return top4;
  }, [libraryViewOrder, smartMetaById, libraryViewsExpanded, activeView]);

  const flatFolders = useMemo(
    () => flattenVisibleFolders(folders, collapsedIds),
    [folders, collapsedIds],
  );

  const { activeAncestorIds, hiddenSelectedAncestorIds } = useMemo(() => {
    const ancestors = new Set<string>();
    const hiddenAncestors = new Set<string>();
    if (activeView !== 'folder') {
      return { activeAncestorIds: ancestors, hiddenSelectedAncestorIds: hiddenAncestors };
    }
    const selectedSet = new Set(selectedFolderIds);
    if (activeFolderId) selectedSet.add(activeFolderId);
    if (selectedSet.size === 0) {
      return { activeAncestorIds: ancestors, hiddenSelectedAncestorIds: hiddenAncestors };
    }
    const walk = (nodes: FolderTreeNodeDto[]): boolean => {
      let anySelected = false;
      for (const n of nodes) {
        const childHasSelected = n.children.length > 0 ? walk(n.children) : false;
        if (childHasSelected) {
          ancestors.add(n.id);
          if (collapsedIds[n.id]) {
            hiddenAncestors.add(n.id);
          }
        }
        if (selectedSet.has(n.id) || childHasSelected) {
          anySelected = true;
        }
      }
      return anySelected;
    };
    walk(folders);
    return { activeAncestorIds: ancestors, hiddenSelectedAncestorIds: hiddenAncestors };
  }, [activeView, selectedFolderIds, activeFolderId, folders, collapsedIds]);

  const extractDraggedIds = (e: React.DragEvent): number[] => {
    const raw = e.dataTransfer.getData('application/x-vvault-entries');
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === 'number') : [];
    } catch {
      return [];
    }
  };

  const commitFolderDialog = () => {
    const val = folderDialog.value.trim();
    if (!val) return;
    if (folderDialog.targetId) {
      void renameFolder(folderDialog.targetId, val);
    }
    setFolderDialog((s) => ({ ...s, open: false }));
  };

  const beginInlineCreate = (parentId: string | null) => {
    if (parentId) {
      setCollapsedIds((prev) => ({ ...prev, [parentId]: false }));
    }
    setFolderCtxMenu((prev) => ({ ...prev, open: false }));
    inlineCreateCancelledRef.current = false;
    setInlineCreate({ parentId, value: 'NewFolder', busy: false });
  };

  const commitInlineCreate = async () => {
    const pending = inlineCreate;
    if (!pending || pending.busy) return;
    const name = pending.value.trim();
    if (!name) {
      setInlineCreate(null);
      return;
    }
    setInlineCreate({ ...pending, busy: true });
    const id = await createFolder(name, pending.parentId);
    if (id) {
      setInlineCreate(null);
    } else {
      setInlineCreate({ ...pending, busy: false });
    }
  };

  const renderInlineCreateRow = (parentId: string | null, depth: number) => {
    if (!inlineCreate || inlineCreate.parentId !== parentId) return null;
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: `3px 8px 3px ${10 + depth * 14}px`,
          minHeight: 28,
        }}
      >
        <Folder size={13} color={praxisVars.accentPrimary} />
        <input
          ref={inlineCreateInputRef}
          value={inlineCreate.value}
          disabled={inlineCreate.busy}
          aria-label="New folder name"
          onChange={(e) =>
            setInlineCreate((prev) => (prev ? { ...prev, value: e.target.value } : prev))
          }
          onBlur={() => {
            if (!inlineCreate.busy && !inlineCreateCancelledRef.current) void commitInlineCreate();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commitInlineCreate();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              inlineCreateCancelledRef.current = true;
              setInlineCreate(null);
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            outline: 'none',
            border: `1px solid ${praxisVars.accentPrimary}`,
            borderRadius: 5,
            backgroundColor: praxisVars.surfaceInset,
            color: praxisVars.textPrimary,
            fontFamily: praxisVars.fontUi,
            fontSize: 12,
            padding: '2px 6px',
          }}
        />
      </div>
    );
  };

  const handleFolderClick = (e: React.MouseEvent, node: FolderTreeNodeDto) => {
    if (e.shiftKey && lastClickedFolderId) {
      const idxA = flatFolders.findIndex((f) => f.id === lastClickedFolderId);
      const idxB = flatFolders.findIndex((f) => f.id === node.id);
      if (idxA !== -1 && idxB !== -1) {
        const [lo, hi] = idxA <= idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeIds = flatFolders.slice(lo, hi + 1).map((f) => f.id);
        void selectFolders(rangeIds, node.id);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      const exists = selectedFolderIds.includes(node.id);
      const next = exists
        ? selectedFolderIds.filter((id) => id !== node.id)
        : [...selectedFolderIds, node.id];
      void selectFolders(next, next[0] ?? null);
      return;
    }
    void selectFolders([node.id], node.id);
  };

  const renderTreeGuides = (
    ancestorHasNext: boolean[],
    isLastChild: boolean,
    lineColor: string,
  ) => {
    if (treeLineStyle === 'none' && ancestorHasNext.length === 0) return null;
    const cols = [...ancestorHasNext, !isLastChild];
    return cols.map((_, idx) => {
      const isCurrentCol = idx === cols.length - 1;
      if (treeLineStyle === 'none') {
        return <span key={idx} {...stylex.props(styles.guideCol)} />;
      }
      return (
        <span key={idx} {...stylex.props(styles.guideCol)}>
          {isCurrentCol ? (
            <>
              <span
                style={{
                  position: 'absolute',
                  left: '6px',
                  top: 0,
                  height: isLastChild ? '50%' : '100%',
                  width: '1px',
                  backgroundColor: lineColor,
                  opacity: 0.55,
                }}
              />
              {treeLineStyle === 'classic' && (
                <span
                  style={{
                    position: 'absolute',
                    left: '6px',
                    top: '50%',
                    width: '8px',
                    height: '1px',
                    backgroundColor: lineColor,
                    opacity: 0.55,
                  }}
                />
              )}
            </>
          ) : (
            ancestorHasNext[idx] && (
              <span
                style={{
                  position: 'absolute',
                  left: '6px',
                  top: 0,
                  bottom: 0,
                  width: '1px',
                  backgroundColor: lineColor,
                  opacity: 0.55,
                }}
              />
            )
          )}
        </span>
      );
    });
  };

  const renderFolderNode = (
    node: FolderTreeNodeDto,
    depth: number,
    ancestorHasNext: boolean[],
    isLastChild: boolean,
    parentLineColor: string | null,
  ) => {
    const isCollapsed = !!collapsedIds[node.id];
    const isActive =
      activeView === 'folder' &&
      (selectedFolderIds.includes(node.id) || activeFolderId === node.id);
    const isCollapsedAncestor = !isActive && hiddenSelectedAncestorIds.has(node.id);
    const isExpandedAncestor = !isActive && !isCollapsedAncestor && activeAncestorIds.has(node.id);
    const resolvedLineColor =
      node.line_color === 'inherit'
        ? parentLineColor ?? node.color ?? 'rgba(255,255,255,0.18)'
        : node.line_color ?? node.color ?? parentLineColor ?? 'rgba(255,255,255,0.18)';
    const pointerOnFolder = dropTargetKind === 'folder' && dropTargetId === node.id;
    const isDropOn =
      (folderDropZone?.id === node.id && folderDropZone.pos === 'on') ||
      (pointerOnFolder && dropTargetPos === 'on');
    const isDropAbove =
      (folderDropZone?.id === node.id && folderDropZone.pos === 'above') ||
      (pointerOnFolder && dropTargetPos === 'above');
    const isDropBelow =
      (folderDropZone?.id === node.id && folderDropZone.pos === 'below') ||
      (pointerOnFolder && dropTargetPos === 'below');

    return (
      <div key={node.id} {...stylex.props(styles.treeGroup)}>
        <div
          data-vvault-drop="folder"
          data-folder-id={node.id}
          data-vvault-drop-id={node.id}
          data-vvault-drop-parent-id={node.parent_id ?? ''}
          draggable={htmlDragEnabled}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            const currentSelected = useVaultStore.getState().selectedFolderIds;
            const dragIds =
              currentSelected.includes(node.id) && currentSelected.length > 0
                ? currentSelected
                : [node.id];
            startPointerDrag(e, {
              kind: 'folder',
              id: node.id,
              ids: dragIds,
              title: dragIds.length > 1 ? `${dragIds.length} folders` : node.name,
            });
          }}
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-vvault-folder', node.id);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const isFolderDrag = e.dataTransfer.types.includes('application/x-vvault-folder');
            if (!isFolderDrag) {
              setFolderDropZone({ id: node.id, pos: 'on' });
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
            const pos = ratio < 0.28 ? 'above' : ratio > 0.72 ? 'below' : 'on';
            setFolderDropZone({ id: node.id, pos });
          }}
          onDragLeave={() => setFolderDropZone(null)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const currentZone = folderDropZone;
            setFolderDropZone(null);
            const draggedFolderId = e.dataTransfer.getData('application/x-vvault-folder');
            if (draggedFolderId && draggedFolderId !== node.id) {
              if (currentZone?.pos === 'on' || !currentZone) {
                void moveFolder(draggedFolderId, node.id);
              } else {
                void moveFolderRelative(draggedFolderId, node.id, currentZone.pos);
              }
              return;
            }
            const ids = extractDraggedIds(e);
            if (ids.length > 0) {
              if (node.icon === 'canvas') {
                void vaultTransport
                  .query<{ id: string }>('canvas.get_by_folder', { folder_id: node.id })
                  .then((board) =>
                    vaultTransport.dispatch('canvas.add_entries', {
                      board_id: board.id,
                      entry_ids: ids,
                    }),
                  )
                  .then(() => {
                    useVaultStore
                      .getState()
                      .addToast(`Added ${ids.length} asset(s) to Canvas "${node.name}"`, 'success');
                  })
                  .catch(() => {
                    void assignEntriesToFolder(node.id, ids);
                  });
              } else {
                void assignEntriesToFolder(node.id, ids);
              }
            }
          }}
          onClick={(e) => handleFolderClick(e, node)}
          onDoubleClick={(e) => {
            if (node.icon === 'canvas' && useAppPreferences.getState().preferences.labsCanvasMode) {
              e.preventDefault();
              e.stopPropagation();
              void vaultTransport
                .query<{ id: string }>('canvas.get_by_folder', { folder_id: node.id })
                .then((board) => {
                  window.dispatchEvent(
                    new CustomEvent('vvault:open-morphed-canvas', { detail: { boardId: board.id } }),
                  );
                })
                .catch((err) => addToast(err instanceof Error ? err.message : String(err), 'error'));
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!selectedFolderIds.includes(node.id)) {
              void selectFolders([node.id], node.id);
            }
            setFolderCtxMenu({ open: true, x: e.clientX, y: e.clientY, folder: node });
          }}
          {...stylex.props(
            styles.folderRow,
            isActive && styles.navBtnActive,
            isCollapsedAncestor && styles.navBtnAncestorCollapsed,
            isExpandedAncestor && styles.navBtnAncestor,
            isDropOn && styles.navBtnDropTarget,
            isDropAbove && styles.folderDropAbove,
            isDropBelow && styles.folderDropBelow,
          )}
        >
          {depth > 0 && renderTreeGuides(ancestorHasNext, isLastChild, resolvedLineColor)}
          <div {...stylex.props(styles.folderContent)}>
            <button
              type="button"
              aria-label={isCollapsed ? 'Expand folder' : 'Collapse folder'}
              onClick={(e) => {
                e.stopPropagation();
                setCollapsedIds((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
              }}
              {...stylex.props(styles.chevronBtn)}
            >
              {node.children.length > 0 ? (
                isCollapsed ? (
                  <ChevronRight size={12} />
                ) : (
                  <ChevronDown size={12} />
                )
              ) : null}
            </button>

            {node.icon === 'canvas' ? (
              <LayoutGrid
                size={13}
                color={isActive ? praxisVars.accentPrimary : node.color ?? '#60a5fa'}
              />
            ) : (
              <FolderIcon
                name={node.icon}
                size={13}
                color={
                  isActive || isCollapsedAncestor || isExpandedAncestor
                    ? praxisVars.accentPrimary
                    : node.color ?? undefined
                }
              />
            )}
            <span
              {...stylex.props(sharedStyles.truncate)}
              style={{
                flex: 1,
                fontSize: '12.5px',
                fontWeight: isActive || isCollapsedAncestor ? 600 : isExpandedAncestor ? 500 : 400,
                color: node.color ?? undefined,
              }}
            >
              {node.name}
            </span>
            {isCollapsedAncestor && (
              <span
                title="Contains selected nested folder"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: praxisVars.accentPrimary,
                  flexShrink: 0,
                }}
              />
            )}
            {node.icon === 'canvas' && useAppPreferences.getState().preferences.labsCanvasMode && (
              <button
                type="button"
                title="Open in Canvas Mode"
                aria-label="Open in Canvas Mode"
                onClick={(e) => {
                  e.stopPropagation();
                  void vaultTransport
                    .query<{ id: string }>('canvas.get_by_folder', { folder_id: node.id })
                    .then((board) => {
                      window.dispatchEvent(
                        new CustomEvent('vvault:open-morphed-canvas', { detail: { boardId: board.id } }),
                      );
                    })
                    .catch((err) => addToast(err instanceof Error ? err.message : String(err), 'error'));
                }}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '2px 5px',
                  backgroundColor: 'rgba(71, 158, 245, 0.16)',
                  color: '#7cc4fa',
                  fontSize: 10,
                  fontWeight: 600,
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                Open
              </button>
            )}
            <span {...stylex.props(styles.countText)}>{node.count}</span>
          </div>
          {(isActive || isCollapsedAncestor) && (
            <span
              {...stylex.props(styles.activeAccentBar)}
              style={isCollapsedAncestor ? { opacity: 0.7 } : undefined}
            />
          )}
        </div>

        {!isCollapsed && renderInlineCreateRow(node.id, depth + 1)}
        {!isCollapsed &&
          node.children.map((child, idx) =>
            renderFolderNode(
              child,
              depth + 1,
              depth > 0 ? [...ancestorHasNext, !isLastChild] : [],
              idx === node.children.length - 1,
              resolvedLineColor,
            ),
          )}
      </div>
    );
  };

  const activeFolderActionIds = folderCtxMenu.folder
    ? selectedFolderIds.includes(folderCtxMenu.folder.id) && selectedFolderIds.length > 0
      ? selectedFolderIds
      : [folderCtxMenu.folder.id]
    : [];
  const isMultiFolderCtx = activeFolderActionIds.length > 1;

  const folderContextQuick: VaultQuickAction[] = folderCtxMenu.folder
    ? [
        {
          id: 'copy-id',
          label: isMultiFolderCtx
            ? `Copy ${activeFolderActionIds.length} Names`
            : 'Copy Name',
          icon: <Copy size={13} />,
          onClick: () => {
            if (isMultiFolderCtx) {
              const names = new Map<string, string>();
              const walk = (nodes: FolderTreeNodeDto[]) => {
                for (const node of nodes) {
                  names.set(node.id, node.name);
                  walk(node.children);
                }
              };
              walk(folders);
              const text = activeFolderActionIds
                .map((id) => names.get(id))
                .filter((name): name is string => Boolean(name))
                .join('\n');
              void navigator.clipboard?.writeText(text);
              addToast(`Copied ${activeFolderActionIds.length} folder names`, 'info');
            } else if (folderCtxMenu.folder) {
              void navigator.clipboard?.writeText(folderCtxMenu.folder.name);
              addToast('Copied folder name', 'info');
            }
          },
        },
        {
          id: 'rename',
          label: 'Rename',
          icon: <Pencil size={13} />,
          disabled: isMultiFolderCtx,
          onClick: () => {
            if (folderCtxMenu.folder && !isMultiFolderCtx) {
              setFolderDialog({
                open: true,
                targetId: folderCtxMenu.folder.id,
                value: folderCtxMenu.folder.name,
              });
            }
          },
        },
        {
          id: 'delete',
          label: isMultiFolderCtx ? `Trash (${activeFolderActionIds.length})` : 'Trash',
          icon: <Trash2 size={13} />,
          danger: true,
          onClick: () => {
            if (folderCtxMenu.folder) {
              setFolderDeleteModal({
                open: true,
                folderId: folderCtxMenu.folder.id,
                folderIds: activeFolderActionIds,
                folderName: isMultiFolderCtx
                  ? `${activeFolderActionIds.length} folders`
                  : folderCtxMenu.folder.name,
              });
            }
          },
        },
      ]
    : [];

  const folderContextItems: VaultMenuItem[] = folderCtxMenu.folder
    ? [
        ...(folderCtxMenu.folder.icon === 'canvas' &&
        !isMultiFolderCtx &&
        useAppPreferences.getState().preferences.labsCanvasMode
          ? [
              {
                id: 'open-canvas-morph',
                label: 'Open in Canvas Mode',
                icon: <LayoutGrid size={13} />,
                onClick: () => {
                  const fid = folderCtxMenu.folder?.id;
                  if (!fid) return;
                  void vaultTransport
                    .query<{ id: string }>('canvas.get_by_folder', { folder_id: fid })
                    .then((board) => {
                      window.dispatchEvent(
                        new CustomEvent('vvault:open-morphed-canvas', { detail: { boardId: board.id } }),
                      );
                    })
                    .catch((err) => addToast(err instanceof Error ? err.message : String(err), 'error'));
                },
              },
              {
                id: 'open-canvas-mini',
                label: 'Open in Mini Canvas',
                icon: <PictureInPicture2 size={13} />,
                onClick: () => {
                  const fid = folderCtxMenu.folder?.id;
                  if (!fid) return;
                  void vaultTransport
                    .query<{ id: string }>('canvas.get_by_folder', { folder_id: fid })
                    .then((board) => canvasNative.openMiniWindow(board.id))
                    .catch((err) => addToast(err instanceof Error ? err.message : String(err), 'error'));
                },
              },
              { kind: 'separator' as const, id: 'sep-canvas' },
            ]
          : []),
        {
          id: 'new-sibling',
          label: 'New Folder',
          icon: <FolderPlus size={13} />,
          onClick: () => beginInlineCreate(folderCtxMenu.folder?.parent_id ?? null),
        },
        {
          id: 'new-child',
          label: 'New Subfolder',
          icon: <Plus size={13} />,
          disabled: isMultiFolderCtx,
          onClick: () => beginInlineCreate(folderCtxMenu.folder?.id ?? null),
        },
        {
          id: 'emmet-batch',
          label: 'Batch Create (Emmet)...',
          icon: <FolderTree size={13} />,
          onClick: () => {
            const targetId = folderCtxMenu.folder?.id ?? null;
            setEmmetModalOpen(true, targetId);
          },
        },
        { kind: 'separator', id: 'sep-1' },
        {
          id: 'customize',
          label: isMultiFolderCtx
            ? `Customize ${activeFolderActionIds.length} Folders...`
            : 'Customize Color & Line...',
          icon: <Palette size={13} />,
          onClick: () => {
            if (folderCtxMenu.folder) openCustomizer(folderCtxMenu.folder);
          },
        },
        {
          id: 'duplicate-folder',
          label: isMultiFolderCtx
            ? `Duplicate ${activeFolderActionIds.length} Folders`
            : 'Duplicate Folder',
          icon: <CopyPlus size={13} />,
          onClick: () => {
            if (folderCtxMenu.folder) {
              void duplicateFolders(activeFolderActionIds, folderCtxMenu.folder.parent_id);
            }
          },
        },
        { kind: 'separator', id: 'sep-2' },
        {
          id: 'copy-folder',
          label: isMultiFolderCtx
            ? `Copy ${activeFolderActionIds.length} Folders`
            : 'Copy Folder',
          icon: <Copy size={13} />,
          onClick: () => {
            if (folderCtxMenu.folder) {
              useClipboardStore.getState().setPayload({
                kind: 'folders',
                mode: 'copy',
                folderIds: activeFolderActionIds,
              });
              addToast(
                isMultiFolderCtx
                  ? `Copied ${activeFolderActionIds.length} folders`
                  : `Copied folder "${folderCtxMenu.folder.name}"`,
                'info',
              );
            }
          },
        },
        {
          id: 'cut-folder',
          label: isMultiFolderCtx
            ? `Cut ${activeFolderActionIds.length} Folders`
            : 'Cut Folder',
          icon: <Scissors size={13} />,
          onClick: () => {
            if (folderCtxMenu.folder) {
              useClipboardStore.getState().setPayload({
                kind: 'folders',
                mode: 'cut',
                folderIds: activeFolderActionIds,
              });
              addToast(
                isMultiFolderCtx
                  ? `Cut ${activeFolderActionIds.length} folders`
                  : `Cut folder "${folderCtxMenu.folder.name}"`,
                'info',
              );
            }
          },
        },
        {
          id: 'paste-folder',
          label: 'Paste Folder',
          icon: <ClipboardPaste size={13} />,
          disabled: !useClipboardStore.getState().payload,
          onClick: () => {
            if (folderCtxMenu.folder) {
              void useVaultStore
                .getState()
                .selectFolders([folderCtxMenu.folder.id], folderCtxMenu.folder.id)
                .then(() => pasteClipboard());
            }
          },
        },
      ]
    : [];

  const activeNorm = (vaultInfo?.vault_dir ?? '').replace(/\\/g, '/').toLowerCase();
  const visibleSwitcherVaults = knownVaults.slice(0, 5);

  return (
    <div {...stylex.props(styles.root)} data-vvault-zone="sidebar">
      <div {...stylex.props(styles.header)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <img
            src="/vvault-logo.png"
            alt=""
            title="Right-click for Settings"
            onContextMenu={(e) => {
              e.preventDefault();
              setSettingsModalOpen(true);
            }}
            width={20}
            height={20}
            style={{ borderRadius: 5, flexShrink: 0 }}
          />
          <PraxisHeading level={5} maxLines={1}>
            {vaultInfo?.vault_open ? vaultInfo.vault_name ?? 'Vault' : 'No Vault'}
          </PraxisHeading>
        </div>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<FolderInput size={13} />}
            ariaLabel="Port Eagle .library (Ghost Mode)"
            onClick={() => setEagleModalOpen(true)}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<FolderPlus size={13} />}
            ariaLabel="Manage Vault and Roots"
            onClick={() => setVaultModalOpen(true)}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<RefreshCw size={13} />}
            ariaLabel="Scan all roots"
            isDisabled={busy || !stats?.vault_open}
            onClick={() => void scanRoots()}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<Settings size={13} />}
            ariaLabel="Settings and Snapshots"
            onClick={() => setSettingsModalOpen(true)}
          />
        </div>
      </div>

      {shadowQueue.length > 0 && (
        <div style={{ paddingInline: 8, paddingTop: 6 }}>
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <ShieldAlert size={13} />
                <PraxisBadge label={`Shadow Guard (${shadowQueue.length})`} variant="warning" />
              </div>
              <PraxisButton
                label="Triage"
                variant="primary"
                onClick={() => setShadowGuardOpen(true)}
              />
            </div>
          </PraxisSurface>
        </div>
      )}

      <div {...stylex.props(styles.scrollArea)}>
        <div {...stylex.props(styles.treeGroup)}>
          <div {...stylex.props(sharedStyles.sectionHeader)}>
            <span>Library Views</span>
            <button
              type="button"
              onClick={() => setLibraryViewsExpanded(!libraryViewsExpanded)}
              {...stylex.props(styles.collapseLink)}
            >
              {libraryViewsExpanded
                ? 'Less'
                : `+${Math.max(0, libraryViewOrder.length - orderedSmartItems.length)} more`}
            </button>
          </div>
          {orderedSmartItems.map((item) => {
            const active = activeView === item.id;
            const isPointerDrop =
              dropTargetKind === 'library' && dropTargetId === item.id;
            const isTrashHot =
              item.id === 'trash' &&
              (dragOverTarget === 'smart:trash' || isPointerDrop);
            const isAllDrop =
              item.id === 'all' &&
              (dragOverTarget === 'smart:all' || isPointerDrop);
            return (
              <button
                key={item.id}
                type="button"
                data-vvault-drop="library"
                data-vvault-drop-id={item.id}
                draggable={htmlDragEnabled}
                onPointerDown={(e) => {
                  startPointerDrag(e, { kind: 'library', id: item.id, title: item.label });
                }}
                onDragStart={(e) => {
                  draggedViewRef.current = item.id;
                  e.dataTransfer.setData('application/x-vvault-libview', item.id);
                }}
                onDragOver={(e) => {
                  if (
                    draggedViewRef.current ||
                    item.id === 'trash' ||
                    item.id === 'all'
                  ) {
                    e.preventDefault();
                    if (item.id === 'trash' || item.id === 'all') {
                      setDragOverTarget(`smart:${item.id}`);
                    }
                  }
                }}
                onDragLeave={() => setDragOverTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverTarget(null);
                  const srcView = draggedViewRef.current;
                  draggedViewRef.current = null;
                  if (srcView && srcView !== item.id) {
                    const next = libraryViewOrder.filter((v) => v !== srcView);
                    const targetIdx = next.indexOf(item.id);
                    next.splice(targetIdx >= 0 ? targetIdx : next.length, 0, srcView);
                    setLibraryViewOrder(next);
                    return;
                  }
                  const ids = extractDraggedIds(e);
                  if (ids.length > 0) {
                    if (item.id === 'trash') {
                      void useVaultStore.getState().requestTrashEntries(ids);
                    } else if (item.id === 'all') {
                      void restoreEntries(ids);
                    }
                  }
                }}
                onClick={() => void setView(item.id)}
                {...stylex.props(
                  styles.navBtn,
                  active && styles.navBtnActive,
                  (isTrashHot || isAllDrop || isPointerDrop) && styles.navBtnDropTarget,
                )}
              >
                <span {...stylex.props(styles.navLabelLeft)}>
                  {item.id === 'trash' ? (
                    <span
                      style={{
                        position: 'relative',
                        width: 18,
                        height: 18,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <TrashBlackHole
                        state={
                          trashVisualState !== 'idle'
                            ? trashVisualState
                            : isTrashHot
                              ? 'hover'
                              : 'idle'
                        }
                      />
                    </span>
                  ) : item.id === 'salvage' ? (
                    <span
                      style={{
                        position: 'relative',
                        width: 18,
                        height: 18,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <span
                        style={{
                          position: 'absolute',
                          inset: 0,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: salvageFx === 'idle' ? 1 : 0,
                          transition: 'opacity 500ms',
                        }}
                      >
                        <Palette size={14} />
                      </span>
                      {salvageFx === 'ectoplasm' && (
                        <span style={{ position: 'absolute', inset: -4 }}>
                          <SalvageEctoplasm colors={salvageFxColors} />
                        </span>
                      )}
                      {salvageFx === 'release' && (
                        <span style={{ position: 'absolute', inset: -6, pointerEvents: 'none' }}>
                          <SalvageRelease colors={salvageFxColors} />
                        </span>
                      )}
                    </span>
                  ) : (
                    item.icon(isTrashHot)
                  )}
                  <span {...stylex.props(sharedStyles.truncate)}>{item.label}</span>
                </span>
                {item.id === 'relink' && Number(item.count) > 0 ? (
                  <PraxisBadge label={`${item.count}`} variant="warning" />
                ) : (
                  <span {...stylex.props(styles.countText)}>{item.count}</span>
                )}
                {active && <span {...stylex.props(styles.activeAccentBar)} />}
              </button>
            );
          })}
        </div>

        <div {...stylex.props(sharedStyles.divider)} />

        {smartFolders.length > 0 && (
          <>
            <div {...stylex.props(styles.treeGroup)}>
              <div {...stylex.props(sharedStyles.sectionHeader)}>
                <span>Smart Folders ({smartFolders.length})</span>
              </div>
              {smartFolders.map((sf) => (
                <div
                  key={sf.id}
                  style={{ display: 'flex', alignItems: 'center', gap: 2 }}
                >
                  <button
                    type="button"
                    onClick={() => void applySmartFolder(sf)}
                    {...stylex.props(styles.navBtn)}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    <span {...stylex.props(styles.navLabelLeft)}>
                      <Bookmark size={12} />
                      <span {...stylex.props(sharedStyles.truncate)}>{sf.name}</span>
                    </span>
                  </button>
                  <PraxisIconButton
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 size={11} />}
                    ariaLabel={`Delete smart folder ${sf.name}`}
                    onClick={() => void deleteSmartFolder(sf.id)}
                  />
                </div>
              ))}
            </div>
            <div {...stylex.props(sharedStyles.divider)} />
          </>
        )}

        <div
          {...stylex.props(styles.treeGroup)}
          style={{ flex: 1, minHeight: 80 }}
          data-vvault-drop="folder-root"
          data-vvault-drop-id="virtual-root"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-vvault-folder')) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            const draggedFolderId = e.dataTransfer.getData('application/x-vvault-folder');
            if (draggedFolderId) {
              e.preventDefault();
              setFolderDropZone(null);
              void moveFolder(draggedFolderId, null);
            }
          }}
        >
          <div {...stylex.props(sharedStyles.sectionHeader)}>
            <span>{t('sidebar.virtualFolders')} ({stats?.total_folders ?? folders.length})</span>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<FolderTree size={12} />}
                ariaLabel="Emmet batch create folders"
                isDisabled={!stats?.vault_open}
                onClick={() => setEmmetModalOpen(true, activeFolderId)}
              />
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<Plus size={12} />}
                ariaLabel="Create virtual folder"
                isDisabled={!stats?.vault_open}
                onClick={() => {
                  if (selectedFolderIds.length > 1) {
                    addToast('Multiple folders selected: created at root. Use Emmet mode for batch nesting.', 'info');
                    beginInlineCreate(null);
                  } else {
                    beginInlineCreate(activeFolderId ?? null);
                  }
                }}
              />
            </div>
          </div>

          {renderInlineCreateRow(null, 0)}
          {folders.map((node, idx) =>
            renderFolderNode(node, 0, [], idx === folders.length - 1, null),
          )}
        </div>
      </div>

      {(Boolean(scanProgress?.running) || Boolean(bgBrainStatus?.running) || (bgBrainStatus?.pending ?? 0) > 0) && (
        <button
          type="button"
          onClick={() => openSettingsAt('ai')}
          title="Background indexing active. Click to view progress in Settings > Search & AI."
          style={{
            margin: '0 8px 6px',
            padding: '6px 9px',
            borderRadius: 8,
            border: `1px solid ${praxisVars.borderSubtle}`,
            backgroundColor: praxisVars.surfaceInset,
            color: praxisVars.textSecondary,
            fontSize: 11,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            cursor: 'pointer',
            fontFamily: praxisVars.fontUi,
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {scanProgress?.running
              ? 'Scanning folders...'
              : bgBrainStatus?.running
                ? 'Indexing in background...'
                : `${bgBrainStatus?.pending ?? 0} brain task(s) queued`}
          </span>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: 999,
              backgroundColor: praxisVars.accentPrimary,
              flexShrink: 0,
            }}
          />
        </button>
      )}

      <div {...stylex.props(styles.bottomDock)}>
        <button
          type="button"
          onClick={() => setFiltersModalOpen(true)}
          {...stylex.props(styles.filterTriggerBtn)}
          title="Open Filters Modal (Ctrl+Shift+F)"
        >
          <SlidersHorizontal size={12} />
          <span>Filters</span>
          {hasActiveFilters && <span {...stylex.props(styles.activeDotSmall)} />}
        </button>

        <div {...stylex.props(styles.dbPill)} title="Quick Vault Switcher (hidden ghost vaults excluded)">
          {visibleSwitcherVaults.map((v, idx) => {
            const isCurr =
              stats?.vault_open && v.vault_dir.replace(/\\/g, '/').toLowerCase() === activeNorm;
            const dotColor = DOT_PALETTE[idx % DOT_PALETTE.length];
            return (
              <button
                key={v.vault_dir}
                type="button"
                aria-label={`Switch to vault ${v.name}`}
                title={`${v.name}${typeof v.entry_count === 'number' ? ` (${v.entry_count} assets)` : ''}\n${v.vault_dir}`}
                onClick={() => void switchVault(v.vault_dir)}
                style={{ backgroundColor: dotColor }}
                {...stylex.props(styles.dbDotBtn, isCurr && styles.dbDotActive)}
              />
            );
          })}
          <button
            type="button"
            aria-label="Open Vault Manager"
            title="New or Open Vault..."
            onClick={() => setVaultModalOpen(true)}
            {...stylex.props(styles.dbAddBtn)}
          >
            <Plus size={11} />
          </button>
        </div>
      </div>

      <VaultContextMenu
        open={folderCtxMenu.open}
        x={folderCtxMenu.x}
        y={folderCtxMenu.y}
        onClose={() => setFolderCtxMenu((s) => ({ ...s, open: false }))}
        quickActions={folderContextQuick}
        items={folderContextItems}
      />

      <StudioDialog
        isOpen={folderDialog.open}
        onOpenChange={(open) => setFolderDialog((s) => ({ ...s, open }))}
        title="Rename Folder"
        width="min(420px, 92vw)"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PraxisButton
              label="Cancel"
              variant="ghost"
              onClick={() => setFolderDialog((s) => ({ ...s, open: false }))}
            />
            <PraxisButton
               label="Save Name"
              variant="primary"
              onClick={commitFolderDialog}
            />
          </div>
        }
      >
        <PraxisTextInput
          value={folderDialog.value}
          onChange={(value) => setFolderDialog((s) => ({ ...s, value }))}
          onEnter={commitFolderDialog}
          placeholder="Folder name..."
          ariaLabel="Folder name"
        />
      </StudioDialog>

      <StudioDialog
        isOpen={Boolean(customizerFolder)}
        onOpenChange={(open) => {
          if (!open) setCustomizerFolder(null);
        }}
        title={
          selectedFolderIds.length > 1 && customizerFolder && selectedFolderIds.includes(customizerFolder.id)
            ? `Customize ${selectedFolderIds.length} Folders`
            : `Customize "${customizerFolder?.name ?? ''}"`
        }
        width="min(440px, 92vw)"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PraxisButton
              label="Cancel"
              variant="ghost"
              onClick={() => setCustomizerFolder(null)}
            />
            <PraxisButton
              label="Apply Style"
              variant="primary"
              onClick={() => {
                if (customizerFolder) {
                  const targets =
                    selectedFolderIds.includes(customizerFolder.id) && selectedFolderIds.length > 1
                      ? selectedFolderIds
                      : [customizerFolder.id];
                  const patch = {
                    icon: draftIcon,
                    color: draftIconColor ?? '',
                    line_color: draftLineColor ?? '',
                  };
                  void Promise.all(targets.map((id) => customizeFolder(id, patch)));
                }
                setCustomizerFolder(null);
              }}
            />
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <PraxisText size="xs" weight="semibold" color="secondary">
              FOLDER ICON
            </PraxisText>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {FOLDER_ICON_CHOICES.map((iconName) => (
                <button
                  key={iconName}
                  type="button"
                  title={iconName}
                  onClick={() => setDraftIcon(iconName)}
                  style={{
                    width: 28,
                    height: 28,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: 6,
                    border: '1px solid',
                    borderColor:
                      draftIcon === iconName ? praxisVars.accentPrimary : praxisVars.borderSubtle,
                    background:
                      draftIcon === iconName ? praxisVars.accentSoft : 'rgba(255,255,255,0.025)',
                    color: draftIconColor ?? praxisVars.textPrimary,
                    cursor: 'pointer',
                  }}
                >
                  <FolderIcon name={iconName} size={14} />
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <PraxisText size="xs" weight="semibold" color="secondary">
              FOLDER ICON COLOR
            </PraxisText>
            <div {...stylex.props(styles.swatchGrid)}>
              {ICON_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDraftIconColor(c)}
                  style={{ backgroundColor: c }}
                  {...stylex.props(styles.colorChip, draftIconColor === c && styles.colorChipActive)}
                />
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" weight="semibold" color="secondary">
                TREE CONNECTOR LINE COLOR
              </PraxisText>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <PraxisButton
                  label="Sync"
                  variant="ghost"
                  onClick={() => setDraftLineColor(draftIconColor)}
                />
                <PraxisButton
                  label="Inherit"
                  variant="ghost"
                  onClick={() => setDraftLineColor('inherit')}
                />
              </div>
            </div>
            <div {...stylex.props(styles.swatchGrid)}>
              {LINE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDraftLineColor(c)}
                  style={{ backgroundColor: c }}
                  {...stylex.props(styles.colorChip, draftLineColor === c && styles.colorChipActive)}
                />
              ))}
            </div>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
};
