import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ClipboardPaste,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Maximize2,
  Pencil,
  RefreshCw,
  Scissors,
  Tag,
  Trash2,
  X,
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
import { FilterBar } from '../components/FilterBar';
import { GalleryCard } from '../components/GalleryCard';
import { StudioDialog } from '../components/StudioDialog';
import {
  VaultContextMenu,
  type VaultMenuItem,
  type VaultQuickAction,
} from '../components/VaultContextMenu';
import { GalleryHeader } from '../components/gallery/GalleryHeader';
import { RiverLayout } from '../components/gallery/RiverLayout';
import { WaterfallLayout } from '../components/gallery/WaterfallLayout';
import { RelationsGraphView } from '../views/RelationsGraphView';
import { SalvageYardView } from '../views/SalvageYardView';
import { TagManagerView } from '../views/TagManagerView';
import { TrashView } from '../views/TrashView';
import { vaultTransport, type EntryCardDto, type EntryDetailDto, type TrashPolicy } from '../transport';
import {
  copySelectedFolders,
  copySelectedTags,
  copyText,
  pasteClipboard,
  revealSelected,
} from '../clipboard/clipboardActions';
import { useClipboardStore } from '../clipboard/clipboardStore';
import { exportEntries } from '../actions/exportEntries';
import { type GroupByMode, useVaultStore } from '../store/vaultStore';
import { useAppPreferences } from '../store/preferencesStore';
import { formatBytes, sharedStyles } from '../styles/shared';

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
  viewport: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: '12px',
    position: 'relative',
    userSelect: 'none',
  },
  viewportBleed: {
    padding: 0,
  },
  emptyCenter: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '12px',
    textAlign: 'center',
    padding: '24px',
  },
  gridRow: {
    display: 'grid',
    gap: '12px',
    width: '100%',
    alignItems: 'start',
  },
  justifiedRow: {
    display: 'flex',
    gap: '10px',
    width: '100%',
    alignItems: 'stretch',
  },
  relinkList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  relinkInner: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  groupHeader: {
    position: 'sticky',
    top: '-12px',
    zIndex: 8,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '7px 10px',
    marginBottom: '10px',
    borderRadius: '8px',
    backgroundColor: 'rgba(18, 20, 26, 0.88)',
    backdropFilter: 'blur(12px)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
  groupWrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: '18px',
  },
  groupGrid: {
    display: 'grid',
    gap: '12px',
    alignItems: 'start',
  },
  marqueeBox: {
    position: 'fixed',
    zIndex: 600,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.accentPrimary,
    backgroundColor: 'rgba(59, 130, 246, 0.16)',
    borderRadius: '4px',
    pointerEvents: 'none',
  },
});

const GROUP_PREVIEW_LIMIT = 60;

const SIZE_GROUP_ORDER = [
  'Tiny (< 100 KB)',
  'Small (100 KB – 1 MB)',
  'Medium (1 – 25 MB)',
  'Large (> 25 MB)',
];

function groupBucketForCard(
  card: EntryCardDto,
  groupBy: GroupByMode,
  folderNameMap: Map<string, string>,
): string {
  switch (groupBy) {
    case 'fileType':
      return card.ext ? card.ext.toUpperCase() : 'UNKNOWN';
    case 'folder':
      return card.primary_folder_id
        ? folderNameMap.get(card.primary_folder_id) ?? 'Uncategorized'
        : 'Uncategorized';
    case 'name': {
      const ch = (card.title[0] ?? '#').toUpperCase();
      return /[A-Z]/.test(ch) ? ch : /[0-9]/.test(ch) ? '0–9' : '#';
    }
    case 'size':
      if (card.size_bytes < 100 * 1024) return SIZE_GROUP_ORDER[0];
      if (card.size_bytes < 1024 * 1024) return SIZE_GROUP_ORDER[1];
      if (card.size_bytes < 25 * 1024 * 1024) return SIZE_GROUP_ORDER[2];
      return SIZE_GROUP_ORDER[3];
    case 'dateModified':
      return (card.modified_at ?? '').slice(0, 10) || 'Unknown date';
    case 'dateCreated':
      return (card.created_at ?? '').slice(0, 10) || 'Unknown date';
    default:
      return 'All';
  }
}

function compareGroupLabels(groupBy: GroupByMode, a: string, b: string): number {
  if (groupBy === 'size') {
    return SIZE_GROUP_ORDER.indexOf(a) - SIZE_GROUP_ORDER.indexOf(b);
  }
  if (groupBy === 'dateModified' || groupBy === 'dateCreated') {
    return b.localeCompare(a);
  }
  if (groupBy === 'folder') {
    if (a === 'Uncategorized') return 1;
    if (b === 'Uncategorized') return -1;
  }
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export const GalleryPanel: React.FC = () => {
  const connected = useVaultStore((s) => s.connected);
  const connectionError = useVaultStore((s) => s.connectionError);
  const stats = useVaultStore((s) => s.stats);
  const activeView = useVaultStore((s) => s.activeView);
  const relinkQueue = useVaultStore((s) => s.relinkQueue);
  const scanProgress = useVaultStore((s) => s.scanProgress);
  const displayMode = useVaultStore((s) => s.displayMode);
  const groupBy = useVaultStore((s) => s.groupBy);
  const showName = useVaultStore((s) => s.showName);
  const extensionDisplay = useVaultStore((s) => s.extensionDisplay);
  const thumbSize = useVaultStore((s) => s.thumbSize);
  const showFilterBar = useVaultStore((s) => s.showFilterBar);
  const totalCount = useVaultStore((s) => s.totalCount);
  const querySeq = useVaultStore((s) => s.querySeq);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const folders = useVaultStore((s) => s.folders);

  const bootstrap = useVaultStore((s) => s.bootstrap);
  const setVaultModalOpen = useVaultStore((s) => s.setVaultModalOpen);
  const setEagleModalOpen = useVaultStore((s) => s.setEagleModalOpen);
  const setManageTagsModalOpen = useVaultStore((s) => s.setManageTagsModalOpen);
  const setManageFoldersModalOpen = useVaultStore((s) => s.setManageFoldersModalOpen);
  const setEmmetModalOpen = useVaultStore((s) => s.setEmmetModalOpen);
  const selectAllInGallery = useVaultStore((s) => s.selectAllInGallery);
  const fetchWindow = useVaultStore((s) => s.fetchWindow);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const selectEntry = useVaultStore((s) => s.selectEntry);
  const setSelectionIds = useVaultStore((s) => s.setSelectionIds);
  const ensureRangeLoaded = useVaultStore((s) => s.ensureRangeLoaded);
  const softDeleteEntries = useVaultStore((s) => s.softDeleteEntries);
  const renameEntryOnDisk = useVaultStore((s) => s.renameEntryOnDisk);
  const assignEntriesToFolder = useVaultStore((s) => s.assignEntriesToFolder);
  const runDotOp = useVaultStore((s) => s.runDotOp);
  const addToast = useVaultStore((s) => s.addToast);

  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(800);
  const [dismissedEagleBanner, setDismissedEagleBanner] = useState(false);

  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    entryId: number;
  } | null>(null);
  const [backgroundMenu, setBackgroundMenu] = useState<{ x: number; y: number } | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const navAnchorRef = useRef<number | null>(null);
  const [renameDialog, setRenameDialog] = useState<{
    open: boolean;
    entryId: number;
    filename: string;
  }>({ open: false, entryId: 0, filename: '' });

  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    active: boolean;
  } | null>(null);
  const suppressClickClearRef = useRef(false);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => setViewportWidth(Math.max(240, el.clientWidth - 24));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setExpandedGroups({});
  }, [groupBy]);

  useEffect(() => {
    if (groupBy !== 'none' && totalCount > 0) {
      ensureRangeLoaded(0, totalCount - 1);
    }
  }, [groupBy, totalCount, ensureRangeLoaded]);

  useEffect(() => {
    if (selectedIds.length === 1) {
      navAnchorRef.current = selectedIds[0];
    } else if (selectedIds.length === 0) {
      navAnchorRef.current = null;
    }
  }, [selectedIds]);

  useEffect(() => {
    if (!marquee) return;
    const onMove = (ev: MouseEvent) => {
      const dx = Math.abs(ev.clientX - marquee.startX);
      const dy = Math.abs(ev.clientY - marquee.startY);
      const active = marquee.active || dx > 6 || dy > 6;
      const next = { ...marquee, curX: ev.clientX, curY: ev.clientY, active };
      setMarquee(next);
      if (!active || !viewportRef.current) return;

      const left = Math.min(next.startX, next.curX);
      const right = Math.max(next.startX, next.curX);
      const top = Math.min(next.startY, next.curY);
      const bottom = Math.max(next.startY, next.curY);

      const cards = viewportRef.current.querySelectorAll<HTMLElement>('[data-entry-id]');
      const hitIds: number[] = [];
      cards.forEach((node) => {
        const r = node.getBoundingClientRect();
        if (r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom) {
          const id = Number(node.dataset.entryId);
          if (!Number.isNaN(id)) hitIds.push(id);
        }
      });
      if (ev.ctrlKey || ev.metaKey) {
        const base = new Set(useVaultStore.getState().selectedIds);
        hitIds.forEach((id) => base.add(id));
        setSelectionIds(Array.from(base));
      } else {
        setSelectionIds(hitIds);
      }
    };

    const onUp = () => {
      if (marquee.active) {
        suppressClickClearRef.current = true;
        setTimeout(() => {
          suppressClickClearRef.current = false;
        }, 40);
      }
      setMarquee(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [marquee, setSelectionIds]);

  const cols = useMemo(() => {
    if (displayMode === 'list') return 1;
    const minCard = displayMode === 'landscape' ? Math.max(220, thumbSize * 1.25) : thumbSize;
    return Math.max(1, Math.floor((viewportWidth + 14) / (minCard + 14)));
  }, [displayMode, thumbSize, viewportWidth]);

  const rowCount = useMemo(() => {
    if (totalCount === 0) return 0;
    return Math.ceil(totalCount / cols);
  }, [totalCount, cols]);

  const estimatedRowHeight = useMemo(() => {
    if (displayMode === 'list') return 52;
    const colWidth = (viewportWidth - (cols - 1) * 12) / cols;
    if (displayMode === 'landscape') return Math.round(colWidth * (9 / 16)) + 58;
    if (displayMode === 'justified') return Math.round(thumbSize * 0.88) + 60;
    if (displayMode === 'waterfall') return Math.round(colWidth * 1.05) + 58;
    if (displayMode === 'river') return Math.round(thumbSize * 1.45) + 58;
    return Math.round(colWidth) + 58;
  }, [cols, displayMode, thumbSize, viewportWidth]);

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => viewportRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
  });

  const virtualRows = rowVirtualizer.getVirtualItems();

  useEffect(() => {
    if (displayMode === 'waterfall' || displayMode === 'river' || groupBy !== 'none') return;
    if (virtualRows.length === 0) return;
    const firstRow = virtualRows[0].index;
    const lastRow = virtualRows[virtualRows.length - 1].index;
    const startIdx = firstRow * cols;
    const endIdx = (lastRow + 1) * cols + cols * 2;
    ensureRangeLoaded(startIdx, endIdx);
  }, [displayMode, groupBy, virtualRows, cols, ensureRangeLoaded, totalCount]);

  const handleCardSelect = useCallback(
    (entryId: number, index: number, e: React.MouseEvent) => {
      e.stopPropagation();
      void selectEntry(entryId, index, {
        ctrl: e.ctrlKey || e.metaKey,
        shift: e.shiftKey,
      });
    },
    [selectEntry],
  );

  const handleCardContextMenu = useCallback(
    (entryId: number, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const st = useVaultStore.getState();
      if (!st.selectedIds.includes(entryId)) {
        const matchEntry = Object.entries(st.cardsByIndex).find(([, c]) => c.id === entryId);
        const idx = matchEntry ? Number(matchEntry[0]) : 0;
        void st.selectEntry(entryId, idx);
      }
      setCtxMenu({ x: e.clientX, y: e.clientY, entryId });
    },
    [],
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const activeFolderId = useVaultStore((s) => s.activeFolderId);
  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    folders.forEach((f) => map.set(f.id, f.name));
    return map;
  }, [folders]);

  const groupedBuckets = useMemo(() => {
    if (groupBy === 'none') return null;
    const map = new Map<string, Array<{ card: EntryCardDto; index: number }>>();
    for (let i = 0; i < totalCount; i += 1) {
      const card = cardsByIndex[i];
      if (!card) continue;
      const label = groupBucketForCard(card, groupBy, folderNameMap);
      const list = map.get(label) ?? [];
      list.push({ card, index: i });
      map.set(label, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) =>
      compareGroupLabels(groupBy, a, b),
    );
  }, [groupBy, totalCount, cardsByIndex, folderNameMap]);

  const targetEntryIds = useMemo(() => {
    if (!ctxMenu) return [];
    return selectedIds.includes(ctxMenu.entryId) && selectedIds.length > 0
      ? selectedIds
      : [ctxMenu.entryId];
  }, [ctxMenu, selectedIds]);

  const ctxQuickActions = useMemo<VaultQuickAction[]>(() => {
    if (!ctxMenu) return [];
    const card = Object.values(cardsByIndex).find((c) => c.id === ctxMenu.entryId);
    const out: VaultQuickAction[] = [
      {
        id: 'lightbox',
        label: 'Inspect in Lightbox',
        icon: <Maximize2 size={14} />,
        onClick: () => openLightbox(ctxMenu.entryId),
      },
      {
        id: 'copy',
        label: 'Copy Filename',
        icon: <Copy size={14} />,
        onClick: () => {
          if (card) {
            void navigator.clipboard.writeText(`${card.title}.${card.ext}`);
            addToast(`Copied "${card.title}.${card.ext}"`, 'info');
          }
        },
      },
    ];
    if (vaultTransport.runtimeKind === 'tauri') {
      out.push({
        id: 'reveal',
        label: 'Reveal in Explorer',
        icon: <FolderOpen size={14} />,
        onClick: () => {
          void vaultTransport
            .revealInOs(ctxMenu.entryId)
            .catch((err) => addToast(String(err), 'error'));
        },
      });
    }
    out.push({
      id: 'trash',
      label: 'Move to Trash',
      icon: <Trash2 size={14} />,
      danger: true,
      onClick: () => {
        const prefs = useAppPreferences.getState().preferences;
        if (
          prefs.confirmDeletions &&
          !window.confirm(
            `Move ${targetEntryIds.length === 1 ? 'this item' : `${targetEntryIds.length} items`} to Trash?`,
          )
        ) {
          return;
        }
        void softDeleteEntries(targetEntryIds, prefs.trashDefaultPolicy);
      },
    });
    return out;
  }, [ctxMenu, cardsByIndex, openLightbox, addToast, softDeleteEntries, targetEntryIds]);

  const ctxMenuItems = useMemo<VaultMenuItem[]>(() => {
    if (!ctxMenu) return [];
    const card = Object.values(cardsByIndex).find((c) => c.id === ctxMenu.entryId);
    const folderSubitems: VaultMenuItem[] = folders.slice(0, 14).map((f) => ({
      id: `assign-${f.id}`,
      label: f.name,
      icon: <FolderInput size={13} />,
      onClick: () => void assignEntriesToFolder(f.id, targetEntryIds),
    }));

    const trashPolicySubitems: VaultMenuItem[] = (
      [
        { policy: 'today', label: 'Keep Until End of Today' },
        { policy: '14d', label: 'Keep 14 Days' },
        { policy: 'forever', label: 'Keep Forever in Trash' },
      ] as ReadonlyArray<{ policy: TrashPolicy; label: string }>
    ).map((opt) => ({
      id: `trash-${opt.policy}`,
      label: opt.label,
      danger: true,
      onClick: () => {
        const prefs = useAppPreferences.getState().preferences;
        if (
          prefs.confirmDeletions &&
          !window.confirm(
            `Move ${targetEntryIds.length === 1 ? 'this item' : `${targetEntryIds.length} items`} to Trash?`,
          )
        ) {
          return;
        }
        void softDeleteEntries(targetEntryIds, opt.policy);
      },
    }));

    return [
      {
        id: 'open-lightbox',
        label: 'Open in Lightbox',
        icon: <Maximize2 size={13} />,
        shortcut: 'Space',
        onClick: () => openLightbox(ctxMenu.entryId),
      },
      {
        id: 'manage-tags',
        label: `Manage Tags (${targetEntryIds.length})`,
        icon: <Tag size={13} />,
        shortcut: 'Shift+T',
        onClick: () => setManageTagsModalOpen(true),
      },
      {
        id: 'manage-folders',
        label: `Manage Folders (${targetEntryIds.length})`,
        icon: <FolderTree size={13} />,
        shortcut: 'Ctrl+Shift+K',
        onClick: () => {
          useVaultStore.getState().setSelectionIds(targetEntryIds);
          setManageFoldersModalOpen(true);
        },
      },
      {
        id: 'duplicate',
        label: targetEntryIds.length > 1 ? `Duplicate ${targetEntryIds.length} Items` : 'Duplicate',
        icon: <CopyPlus size={13} />,
        onClick: () => {
          void useVaultStore.getState().duplicateEntries(targetEntryIds);
        },
      },
      {
        id: 'copy-items',
        label: targetEntryIds.length > 1 ? `Copy ${targetEntryIds.length} Items` : 'Copy Item',
        icon: <Copy size={13} />,
        shortcut: 'Ctrl+C',
        onClick: () => {
          useClipboardStore.getState().setPayload({
            kind: 'entries',
            mode: 'copy',
            entryIds: targetEntryIds,
            sourceFolderId: null,
          });
          addToast(`Copied ${targetEntryIds.length} item(s)`, 'info');
        },
      },
      {
        id: 'cut-items',
        label: targetEntryIds.length > 1 ? `Cut ${targetEntryIds.length} Items` : 'Cut Item',
        icon: <Scissors size={13} />,
        shortcut: 'Ctrl+X',
        onClick: () => {
          useClipboardStore.getState().setPayload({
            kind: 'entries',
            mode: 'cut',
            entryIds: targetEntryIds,
            sourceFolderId: activeView === 'folder' ? activeFolderId : null,
          });
          addToast(`Cut ${targetEntryIds.length} item(s)`, 'info');
        },
      },
      {
        id: 'paste-items',
        label: 'Paste',
        icon: <ClipboardPaste size={13} />,
        shortcut: 'Ctrl+V',
        disabled: !useClipboardStore.getState().payload,
        onClick: () => {
          void pasteClipboard();
        },
      },
      {
        id: 'download',
        label: targetEntryIds.length > 1 ? `Download ${targetEntryIds.length} Items` : 'Download...',
        icon: <Download size={13} />,
        disabled: vaultTransport.runtimeKind !== 'tauri',
        onClick: () => {
          const name = card ? `${card.title}.${card.ext}` : undefined;
          void exportEntries(targetEntryIds, name);
        },
      },
      {
        id: 'copy-id',
        label: 'Copy ID',
        icon: <Copy size={13} />,
        onClick: () => void copyText(String(ctxMenu.entryId), 'Entry ID'),
      },
      {
        id: 'copy-tags',
        label: 'Copy Tags',
        icon: <Tag size={13} />,
        onClick: () => void copySelectedTags(),
      },
      {
        id: 'copy-folder-memberships',
        label: 'Copy Folder Assignments',
        icon: <FolderInput size={13} />,
        onClick: () => void copySelectedFolders(),
      },
      {
        id: 'reveal-sidebar',
        label: 'Reveal in Sidebar',
        icon: <FolderOpen size={13} />,
        onClick: () => revealSelected(),
      },
      {
        id: 'copy-source-url',
        label: 'Copy Source URL',
        icon: <ExternalLink size={13} />,
        onClick: () => {
          void vaultTransport
            .query<EntryDetailDto>('entry.get_detail', { entry_id: ctxMenu.entryId })
            .then((detail) => {
              const url = detail.links.find((link) => /^https?:\/\//i.test(link));
              if (!url) {
                addToast('This item has no source URL', 'info');
                return;
              }
              return copyText(url, 'Source URL');
            })
            .catch((err: unknown) => addToast(String(err), 'error'));
        },
      },
      {
        id: 'assign-folder',
        label: 'Add to Folder',
        icon: <FolderInput size={13} />,
        disabled: folderSubitems.length === 0,
        subitems: folderSubitems,
      },
      {
        id: 'rename',
        label: 'Rename File on Disk...',
        icon: <Pencil size={13} />,
        disabled: targetEntryIds.length > 1,
        onClick: () => {
          setRenameDialog({
            open: true,
            entryId: ctxMenu.entryId,
            filename: card ? `${card.title}.${card.ext}` : '',
          });
        },
      },
      ...(vaultTransport.runtimeKind === 'tauri'
        ? [
            {
              id: 'reveal-os',
              label: 'Reveal in Explorer',
              icon: <ExternalLink size={13} />,
              onClick: () => {
                void vaultTransport
                  .revealInOs(ctxMenu.entryId)
                  .catch((err: unknown) => addToast(String(err), 'error'));
              },
            } as VaultMenuItem,
          ]
        : []),
      { kind: 'separator', id: 'sep-trash' },
      {
        id: 'move-trash',
        label: `Move ${targetEntryIds.length > 1 ? `${targetEntryIds.length} Items ` : ''}to Trash`,
        icon: <Trash2 size={13} />,
        danger: true,
        onClick: () => void softDeleteEntries(targetEntryIds, '14d'),
        subitems: trashPolicySubitems,
      },
    ];
  }, [
    ctxMenu,
    cardsByIndex,
    folders,
    targetEntryIds,
    assignEntriesToFolder,
    softDeleteEntries,
    openLightbox,
    setManageTagsModalOpen,
    setManageFoldersModalOpen,
    activeView,
    activeFolderId,
    addToast,
  ]);

  const renderVirtualRowCards = (rowIdx: number) => {
    const items: Array<{ card: EntryCardDto | undefined; index: number }> = [];
    for (let c = 0; c < cols; c += 1) {
      const idx = rowIdx * cols + c;
      if (idx < totalCount) {
        items.push({ card: cardsByIndex[idx], index: idx });
      }
    }

    if (displayMode === 'justified') {
      const targetH = Math.round(thumbSize * 0.88);
      return (
        <div {...stylex.props(styles.justifiedRow)}>
          {items.map(({ card, index }) => {
            if (!card) {
              return <div key={`ph-${index}`} style={{ flex: 1, height: targetH + 46 }} />;
            }
            const aspect =
              card.w > 0 && card.h > 0 ? Math.max(0.55, Math.min(2.2, card.w / card.h)) : 1;
            return (
              <div key={card.id} style={{ flex: aspect, minWidth: 90 }}>
                <GalleryCard
                  card={card}
                  index={index}
                  selected={selectedSet.has(card.id)}
                  mode="justified"
                  boxHeight={targetH}
                  showName={showName}
                  extensionDisplay={extensionDisplay}
                  selectedIds={selectedIds}
                  onSelect={handleCardSelect}
                  onDoubleClick={openLightbox}
                  onContextMenu={handleCardContextMenu}
                />
              </div>
            );
          })}
        </div>
      );
    }

    return (
      <div
        {...stylex.props(styles.gridRow)}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {items.map(({ card, index }) =>
          card ? (
            <GalleryCard
              key={card.id}
              card={card}
              index={index}
              selected={selectedSet.has(card.id)}
              mode={displayMode}
              showName={showName}
              extensionDisplay={extensionDisplay}
              selectedIds={selectedIds}
              onSelect={handleCardSelect}
              onDoubleClick={openLightbox}
              onContextMenu={handleCardContextMenu}
            />
          ) : (
            <div
              key={`loading-${index}`}
              style={{
                height: displayMode === 'list' ? 44 : 180,
                borderRadius: 6,
                backgroundColor: 'rgba(255,255,255,0.03)',
              }}
            />
          ),
        )}
      </div>
    );
  };

  const isGallerySurface =
    connected &&
    Boolean(stats?.vault_open) &&
    activeView !== 'tags' &&
    activeView !== 'relations' &&
    activeView !== 'trash' &&
    activeView !== 'salvage' &&
    activeView !== 'relink';

  useEffect(() => {
    if (!isGallerySurface || totalCount === 0) return;
    const st = useVaultStore.getState();
    if (st.selectedIds.length > 0) return;
    if (
      st.lightboxEntryId !== null ||
      st.commandPaletteOpen ||
      st.filtersModalOpen ||
      st.manageTagsModalOpen ||
      st.manageFoldersModalOpen ||
      st.settingsModalOpen ||
      st.emmetModalOpen ||
      st.vaultModalOpen ||
      st.folderDeleteModal.open
    ) {
      return;
    }
    const first = st.cardsByIndex[0];
    if (first) st.setSelectionIds([first.id]);
  }, [isGallerySurface, totalCount, querySeq, cardsByIndex]);

  useEffect(() => {
    if (!isGallerySurface) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        return;
      }
      const st = useVaultStore.getState();
      if (
        st.lightboxEntryId !== null ||
        st.commandPaletteOpen ||
        st.filtersModalOpen ||
        st.manageTagsModalOpen ||
        st.manageFoldersModalOpen ||
        st.settingsModalOpen ||
        st.emmetModalOpen ||
        st.vaultModalOpen ||
        st.folderDeleteModal.open
      ) {
        return;
      }
      const activeElement = document.activeElement as HTMLElement | null;
      const activeInGallery = Boolean(activeElement?.closest('[data-vvault-zone="gallery"]'));
      const focusZone = useClipboardStore.getState().focusZone;
      if (!activeInGallery && focusZone !== 'gallery' && activeElement !== document.body) {
        return;
      }
      const root = viewportRef.current;
      if (!root) return;
      const cardElements = Array.from(root.querySelectorAll<HTMLElement>('[data-entry-id]')).filter(
        (element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        },
      );
      if (cardElements.length === 0) return;
      const currentId = st.selectedIds[0] ?? navAnchorRef.current;
      let currentIndex = cardElements.findIndex(
        (element) => Number(element.dataset.entryId) === currentId,
      );
      let targetIndex: number;
      if (event.key === 'Home') {
        targetIndex = 0;
      } else if (event.key === 'End') {
        targetIndex = cardElements.length - 1;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (currentIndex < 0) {
          targetIndex = event.key === 'ArrowLeft' ? cardElements.length - 1 : 0;
        } else {
          targetIndex = currentIndex + (event.key === 'ArrowRight' ? 1 : -1);
        }
      } else {
        if (currentIndex < 0) {
          targetIndex = 0;
        } else {
          const currentRect = cardElements[currentIndex].getBoundingClientRect();
          const currentCenterX = currentRect.left + currentRect.width / 2;
          const currentCenterY = currentRect.top + currentRect.height / 2;
          let bestIndex = -1;
          let bestScore = Number.POSITIVE_INFINITY;
          cardElements.forEach((element, index) => {
            if (index === currentIndex) return;
            const rect = element.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            if (event.key === 'ArrowUp' && centerY >= currentCenterY - 2) return;
            if (event.key === 'ArrowDown' && centerY <= currentCenterY + 2) return;
            const dx = Math.abs(centerX - currentCenterX);
            const dy = Math.abs(centerY - currentCenterY);
            const score = dy * 1000 + dx;
            if (score < bestScore) {
              bestScore = score;
              bestIndex = index;
            }
          });
          if (bestIndex < 0) return;
          targetIndex = bestIndex;
        }
      }
      targetIndex = Math.max(0, Math.min(cardElements.length - 1, targetIndex));
      const targetElement = cardElements[targetIndex];
      const targetId = Number(targetElement.dataset.entryId);
      if (!Number.isFinite(targetId)) return;
      event.preventDefault();
      targetElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (event.shiftKey) {
        const anchorId = navAnchorRef.current ?? currentId;
        const anchorIndex = cardElements.findIndex(
          (element) => Number(element.dataset.entryId) === anchorId,
        );
        const baseIndex = anchorIndex >= 0 ? anchorIndex : currentIndex >= 0 ? currentIndex : targetIndex;
        const start = Math.min(baseIndex, targetIndex);
        const end = Math.max(baseIndex, targetIndex);
        const ids = cardElements
          .slice(start, end + 1)
          .map((element) => Number(element.dataset.entryId))
          .filter((id) => Number.isFinite(id));
        if (ids.length > 0) st.setSelectionIds(ids);
      } else {
        navAnchorRef.current = targetId;
        st.setSelectionIds([targetId]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGallerySurface]);

  return (
    <div
      {...stylex.props(styles.root)}
      data-vvault-zone="gallery"
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        if (
          target?.closest('[data-entry-id]') ||
          target?.closest('input,textarea,select,button,[contenteditable="true"]')
        ) {
          return;
        }
        e.preventDefault();
        setBackgroundMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <GalleryHeader />
      {isGallerySurface && showFilterBar && <FilterBar />}

      {scanProgress?.running && (
        <div style={{ paddingInline: 10, paddingTop: 6 }}>
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <RefreshCw size={13} />
                <PraxisBadge label={`Scanning (${scanProgress.phase})`} variant="info" />
                <PraxisText size="xs">
                  {scanProgress.processed} / {scanProgress.total || '?'} files · +
                  {scanProgress.inserted} added · {scanProgress.updated} updated
                </PraxisText>
              </div>
              {scanProgress.ignored_junk > 0 && (
                <PraxisBadge
                  label={`${scanProgress.ignored_junk} OS/Eagle junk ignored`}
                  variant="neutral"
                />
              )}
            </div>
          </PraxisSurface>
        </div>
      )}

      {(scanProgress?.eagle_libraries_detected?.length ?? 0) > 0 && !dismissedEagleBanner && (
        <div style={{ paddingInline: 10, paddingTop: 6 }}>
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)} style={{ minWidth: 0 }}>
                <FolderInput size={13} />
                <PraxisBadge label="Eagle .library Detected" variant="info" />
                <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                  {scanProgress!.eagle_libraries_detected[0]}
                </PraxisText>
              </div>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <PraxisButton
                  label="Open in Eagle Port Wizard"
                  variant="primary"
                  onClick={() =>
                    setEagleModalOpen(true, scanProgress!.eagle_libraries_detected[0])
                  }
                />
                <PraxisIconButton
                  size="sm"
                  variant="ghost"
                  icon={<X size={12} />}
                  ariaLabel="Dismiss Eagle library banner"
                  onClick={() => setDismissedEagleBanner(true)}
                />
              </div>
            </div>
          </PraxisSurface>
        </div>
      )}

      <div
        ref={viewportRef}
        data-vvault-drop="gallery"
        data-vvault-drop-id="gallery"
        {...stylex.props(styles.viewport, activeView === 'salvage' && styles.viewportBleed)}
        onMouseDown={(e) => {
          if (!isGallerySurface || e.button !== 0) return;
          const target = e.target as HTMLElement;
          if (target.closest('[data-entry-id]')) return;
          setMarquee({
            startX: e.clientX,
            startY: e.clientY,
            curX: e.clientX,
            curY: e.clientY,
            active: false,
          });
        }}
        onClick={(e) => {
          if (!isGallerySurface || suppressClickClearRef.current) return;
          const target = e.target as HTMLElement;
          if (!target.closest('[data-entry-id]') && selectedIds.length > 0) {
            setSelectionIds([]);
          }
        }}
      >
        {!connected ? (
          <div {...stylex.props(styles.emptyCenter)}>
            <PraxisHeading level={4}>Engine Connection Required</PraxisHeading>
            <PraxisText size="sm" color="secondary">
              {connectionError ??
                'Start `vvault serve --port 3400` (or launch the Desktop app) to stream your SQLite vault.'}
            </PraxisText>
            <PraxisButton
              label="Retry Connection"
              variant="primary"
              icon={<RefreshCw size={14} />}
              onClick={() => void bootstrap()}
            />
          </div>
        ) : !stats?.vault_open ? (
          <div {...stylex.props(styles.emptyCenter)}>
            <PraxisHeading level={4}>Open or Create a Visionary Vault</PraxisHeading>
            <PraxisText size="sm" color="secondary">
              Zero sidecar files. Attach existing asset roots across drives without copying or
              altering your files.
            </PraxisText>
            <PraxisButton
              label="Open / Create Vault"
              variant="primary"
              icon={<FolderOpen size={14} />}
              onClick={() => setVaultModalOpen(true)}
            />
          </div>
        ) : activeView === 'tags' ? (
          <TagManagerView />
        ) : activeView === 'relations' ? (
          <RelationsGraphView />
        ) : activeView === 'trash' ? (
          <TrashView />
        ) : activeView === 'salvage' ? (
          <SalvageYardView />
        ) : activeView === 'relink' ? (
          <div {...stylex.props(styles.relinkList)}>
            {relinkQueue.length === 0 ? (
              <div {...stylex.props(styles.emptyCenter)}>
                <PraxisHeading level={5}>All Physical Links Verified</PraxisHeading>
                <PraxisText size="sm" color="secondary">
                  No missing or externally moved files need relinking.
                </PraxisText>
              </div>
            ) : (
              relinkQueue.map((item) => (
                <PraxisSurface key={item.entry_id} variant="panel" padding="sm">
                  <div {...stylex.props(styles.relinkInner)}>
                    <div {...stylex.props(sharedStyles.rowBetween)}>
                      <PraxisText size="sm" weight="semibold">
                        {item.filename}
                      </PraxisText>
                      <PraxisBadge label={item.link_status} variant="warning" />
                    </div>
                    <PraxisText type="code" size="xs" color="secondary">
                      Old: {item.rel_path ?? '—'} · {formatBytes(item.size_bytes)}
                    </PraxisText>
                    {item.candidates.map((cand) => (
                      <div key={cand.entry_id} {...stylex.props(sharedStyles.rowBetween)}>
                        <PraxisText type="code" size="xs" color="secondary">
                          Match: {cand.rel_path}
                        </PraxisText>
                        <PraxisButton
                          label="Apply Relink"
                          variant="primary"
                          onClick={() => {
                            if (cand.root_id !== null && cand.rel_path) {
                              void runDotOp('root.relink_apply', {
                                entry_id: item.entry_id,
                                new_root_id: cand.root_id,
                                new_rel_path: cand.rel_path,
                              });
                            }
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </PraxisSurface>
              ))
            )}
          </div>
        ) : totalCount === 0 ? (
          <div {...stylex.props(styles.emptyCenter)}>
            <PraxisHeading level={5}>No matching assets in this view</PraxisHeading>
            <PraxisText size="sm" color="secondary">
              Attach a filesystem root and click Scan, or clear active search/filter criteria.
            </PraxisText>
            <PraxisButton
              label="Manage Vault & Roots"
              variant="secondary"
              onClick={() => setVaultModalOpen(true)}
            />
          </div>
        ) : groupedBuckets ? (
          <div {...stylex.props(styles.groupWrap)}>
            {groupedBuckets.map(([groupLabel, groupItems]) => {
              const isExpanded = Boolean(expandedGroups[groupLabel]);
              const visibleItems = isExpanded
                ? groupItems
                : groupItems.slice(0, GROUP_PREVIEW_LIMIT);
              return (
                <section key={groupLabel}>
                  <div {...stylex.props(styles.groupHeader)}>
                    <PraxisText size="xs" weight="semibold">
                      {groupLabel}
                    </PraxisText>
                    <PraxisBadge label={`${groupItems.length}`} variant="neutral" />
                  </div>
                  <div
                    {...stylex.props(styles.groupGrid)}
                    style={{
                      gridTemplateColumns:
                        displayMode === 'list'
                          ? 'minmax(0, 1fr)'
                          : `repeat(${cols}, minmax(0, 1fr))`,
                    }}
                  >
                    {visibleItems.map(({ card, index }) => (
                      <GalleryCard
                        key={card.id}
                        card={card}
                        index={index}
                        selected={selectedSet.has(card.id)}
                        mode={displayMode}
                        showName={showName}
                        extensionDisplay={extensionDisplay}
                        selectedIds={selectedIds}
                        onSelect={handleCardSelect}
                        onDoubleClick={openLightbox}
                        onContextMenu={handleCardContextMenu}
                      />
                    ))}
                  </div>
                  {groupItems.length > GROUP_PREVIEW_LIMIT && (
                    <div style={{ marginTop: 8 }}>
                      <PraxisButton
                        label={
                          isExpanded
                            ? `Show first ${GROUP_PREVIEW_LIMIT}`
                            : `Show all ${groupItems.length}`
                        }
                        variant="ghost"
                        onClick={() =>
                          setExpandedGroups((prev) => ({
                            ...prev,
                            [groupLabel]: !prev[groupLabel],
                          }))
                        }
                      />
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        ) : displayMode === 'river' ? (
          <RiverLayout
            totalCount={totalCount}
            cardsByIndex={cardsByIndex}
            viewportWidth={viewportWidth}
            targetHeight={Math.round(thumbSize * 1.45)}
            scrollElement={viewportRef.current}
            selectedSet={selectedSet}
            selectedIds={selectedIds}
            showName={showName}
            extensionDisplay={extensionDisplay}
            ensureRangeLoaded={ensureRangeLoaded}
            onSelect={handleCardSelect}
            onDoubleClick={openLightbox}
            onContextMenu={handleCardContextMenu}
          />
        ) : displayMode === 'waterfall' ? (
          <WaterfallLayout
            totalCount={totalCount}
            cardsByIndex={cardsByIndex}
            viewportWidth={viewportWidth}
            cols={cols}
            scrollElement={viewportRef.current}
            selectedSet={selectedSet}
            selectedIds={selectedIds}
            showName={showName}
            extensionDisplay={extensionDisplay}
            ensureRangeLoaded={ensureRangeLoaded}
            onSelect={handleCardSelect}
            onDoubleClick={openLightbox}
            onContextMenu={handleCardContextMenu}
          />
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualRows.map((vRow) => (
              <div
                key={vRow.key}
                data-index={vRow.index}
                ref={rowVirtualizer.measureElement}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${vRow.start}px)`,
                  paddingBottom: '12px',
                }}
              >
                {renderVirtualRowCards(vRow.index)}
              </div>
            ))}
          </div>
        )}
      </div>

      {marquee?.active && (
        <div
          {...stylex.props(styles.marqueeBox)}
          style={{
            left: Math.min(marquee.startX, marquee.curX),
            top: Math.min(marquee.startY, marquee.curY),
            width: Math.abs(marquee.curX - marquee.startX),
            height: Math.abs(marquee.curY - marquee.startY),
          }}
        />
      )}

      <VaultContextMenu
        open={Boolean(ctxMenu)}
        x={ctxMenu?.x ?? 0}
        y={ctxMenu?.y ?? 0}
        onClose={() => setCtxMenu(null)}
        quickActions={ctxQuickActions}
        items={ctxMenuItems}
      />

      <VaultContextMenu
        open={Boolean(backgroundMenu)}
        x={backgroundMenu?.x ?? 0}
        y={backgroundMenu?.y ?? 0}
        onClose={() => setBackgroundMenu(null)}
        items={[
          {
            id: 'background-new-folder',
            label: 'New Folder...',
            icon: <FolderPlus size={13} />,
            onClick: () => setEmmetModalOpen(true),
          },
          {
            id: 'background-paste',
            label: 'Paste',
            icon: <ClipboardPaste size={13} />,
            disabled: !useClipboardStore.getState().payload,
            onClick: () => void pasteClipboard(),
          },
          { kind: 'separator', id: 'background-sep' },
          {
            id: 'background-select-all',
            label: 'Select All',
            icon: <Copy size={13} />,
            shortcut: 'Ctrl+A',
            onClick: () => selectAllInGallery(),
          },
          {
            id: 'background-refresh',
            label: 'Refresh',
            icon: <RefreshCw size={13} />,
            onClick: () => void fetchWindow(0, true),
          },
        ]}
      />

      <StudioDialog
        isOpen={renameDialog.open}
        onOpenChange={(open) => setRenameDialog((s) => ({ ...s, open }))}
        title="Atomic Rename on Disk"
        subtitle="Safely renames the OS file, updates SQLite + FTS5, and pushes an atomic Undo step."
        width="min(480px, 92vw)"
        footer={
          <>
            <PraxisButton
              label="Cancel"
              variant="ghost"
              onClick={() => setRenameDialog((s) => ({ ...s, open: false }))}
            />
            <PraxisButton
              label="Rename File"
              variant="primary"
              onClick={() => {
                if (renameDialog.filename.trim()) {
                  void renameEntryOnDisk(renameDialog.entryId, renameDialog.filename.trim());
                  setRenameDialog((s) => ({ ...s, open: false }));
                }
              }}
            />
          </>
        }
      >
        <PraxisTextInput
          value={renameDialog.filename}
          onChange={(filename) => setRenameDialog((s) => ({ ...s, filename }))}
          onEnter={() => {
            if (renameDialog.filename.trim()) {
              void renameEntryOnDisk(renameDialog.entryId, renameDialog.filename.trim());
              setRenameDialog((s) => ({ ...s, open: false }));
            }
          }}
          ariaLabel="New filename on disk"
        />
      </StudioDialog>
    </div>
  );
};
