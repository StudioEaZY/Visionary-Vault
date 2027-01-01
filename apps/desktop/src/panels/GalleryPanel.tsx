import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ClipboardPaste,
  Copy,
  CopyPlus,
  ExternalLink,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitBranch,
  LayoutGrid,
  Maximize2,
  Pencil,
  RefreshCw,
  ScanSearch,
  ScanText,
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
import { RevealTargetsModal, smartRevealEntry } from '../components/RevealTargetsModal';
import { CanvasDropZone } from '../canvas/CanvasDropZone';
import { canvasNative } from '../canvas/canvasNative';
import { StudioDialog } from '../components/StudioDialog';
import {
  VaultContextMenu,
  type VaultMenuItem,
  type VaultQuickAction,
} from '../components/VaultContextMenu';
import { GalleryHeader } from '../components/gallery/GalleryHeader';
import { GroupedVirtualLayout } from '../components/gallery/GroupedVirtualLayout';
import { RiverLayout } from '../components/gallery/RiverLayout';
import { WaterfallLayout } from '../components/gallery/WaterfallLayout';
const RelationsGraphView = lazy(() =>
  import('../views/RelationsGraphView').then((m) => ({ default: m.RelationsGraphView })),
);
const RelinkWorkbenchView = lazy(() =>
  import('../views/RelinkWorkbenchView').then((m) => ({ default: m.RelinkWorkbenchView })),
);
const SalvageYardView = lazy(() =>
  import('../views/SalvageYardView').then((m) => ({ default: m.SalvageYardView })),
);
const TagManagerView = lazy(() =>
  import('../views/TagManagerView').then((m) => ({ default: m.TagManagerView })),
);
const TrashView = lazy(() =>
  import('../views/TrashView').then((m) => ({ default: m.TrashView })),
);
import { BatchRenameModal, type BatchRenameItem } from '../components/BatchRenameModal';
import { RelationDropPopover } from '../components/RelationDropPopover';
import { subscribeRelationDrop, type RelationDropEvent } from '../relations/relationDrag';
import { vaultTransport, type EntryCardDto, type EntryDetailDto, type RelationKind } from '../transport';
import {
  copySelectedFolders,
  copySelectedTags,
  copyText,
  pasteClipboard,
  revealSelected,
} from '../clipboard/clipboardActions';
import { useClipboardStore } from '../clipboard/clipboardStore';
import { useDndStore } from '../dnd/dragDrop';
import { useAppPreferences } from '../store/preferencesStore';
import { useVaultStore } from '../store/vaultStore';
import { useI18n } from '../i18n/i18nStore';
import { sharedStyles } from '../styles/shared';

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

export const GalleryPanel: React.FC = () => {
  const { t } = useI18n();
  const connected = useVaultStore((s) => s.connected);
  const connectionError = useVaultStore((s) => s.connectionError);
  const stats = useVaultStore((s) => s.stats);
  const activeView = useVaultStore((s) => s.activeView);
  const scanProgress = useVaultStore((s) => s.scanProgress);
  const displayMode = useVaultStore((s) => s.displayMode);
  const sortField = useVaultStore((s) => s.sortField);
  const sortOrder = useVaultStore((s) => s.sortOrder);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const groupBy = useVaultStore((s) => s.groupBy);
  const groupHeaders = useVaultStore((s) => s.groupHeaders);
  const reverseImageFilter = useVaultStore((s) => s.reverseImageFilter);
  const runReverseImageSearch = useVaultStore((s) => s.runReverseImageSearch);
  const clearReverseImageSearch = useVaultStore((s) => s.clearReverseImageSearch);
  const regenEntryThumbs = useVaultStore((s) => s.regenEntryThumbs);
  const runEntryOcr = useVaultStore((s) => s.runEntryOcr);
  const showName = useVaultStore((s) => s.showName);
  const extensionDisplay = useVaultStore((s) => s.extensionDisplay);
  const thumbSize = useVaultStore((s) => s.thumbSize);
  const showFilterBar = useVaultStore((s) => s.showFilterBar);
  const totalCount = useVaultStore((s) => s.totalCount);
  const querySeq = useVaultStore((s) => s.querySeq);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const activeLeadEntryId = useVaultStore((s) => s.activeLeadEntryId);
  const setActiveLeadEntryId = useVaultStore((s) => s.setActiveLeadEntryId);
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
  const dragState = useDndStore((s) => s.drag);
  const draggingEntryIds = dragState?.payload.kind === 'entries' ? dragState.payload.ids : [];
  const selectEntry = useVaultStore((s) => s.selectEntry);
  const setSelectionIds = useVaultStore((s) => s.setSelectionIds);
  const ensureRangeLoaded = useVaultStore((s) => s.ensureRangeLoaded);
  const softDeleteEntries = useVaultStore((s) => s.softDeleteEntries);
  const renameEntryOnDisk = useVaultStore((s) => s.renameEntryOnDisk);

  const addToast = useVaultStore((s) => s.addToast);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const setViewportNode = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    setScrollElement(node);
  }, []);
  const [viewportWidth, setViewportWidth] = useState(800);
  const [dismissedEagleBanner, setDismissedEagleBanner] = useState(false);
  const [revealEntryId, setRevealEntryId] = useState<number | null>(null);

  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    entryId: number;
  } | null>(null);
  const [backgroundMenu, setBackgroundMenu] = useState<{ x: number; y: number } | null>(null);
  const navAnchorRef = useRef<number | null>(null);
  const [renameDialog, setRenameDialog] = useState<{
    open: boolean;
    entryId: number;
    filename: string;
  }>({ open: false, entryId: 0, filename: '' });
  const [batchRenameItems, setBatchRenameItems] = useState<BatchRenameItem[]>([]);
  const [relDrop, setRelDrop] = useState<RelationDropEvent | null>(null);

  useEffect(() => {
    return subscribeRelationDrop((evt) => {
      setRelDrop(evt);
    });
  }, []);

  const handleApplyRelation = useCallback(
    async (kind: RelationKind, sourceIds: number[], targetId: number) => {
      const uniqueSources = Array.from(new Set(sourceIds)).filter((id) => id !== targetId);
      if (uniqueSources.length === 0) return;
      try {
        if (kind === 'sequence') {
          const ordered = [...uniqueSources, targetId];
          await vaultTransport.dispatch('relation.chain_sequence', {
            entry_ids: ordered,
            replace_existing: false,
          });
          addToast(`Chained ${ordered.length} items as Sequence`, 'success');
        } else if (kind === 'source_variant') {
          await vaultTransport.dispatch('relation.add_batch', {
            subject_ids: uniqueSources,
            predicate: 'derived_from',
            object_ids: [targetId],
          });
          addToast(`Linked ${uniqueSources.length} item(s) to Source`, 'success');
        } else {
          await vaultTransport.dispatch('relation.add_batch', {
            subject_ids: uniqueSources,
            predicate: 'references',
            object_ids: [targetId],
          });
          addToast(`Connected ${uniqueSources.length} item(s) as References`, 'success');
        }
        const st = useVaultStore.getState();
        if (st.selectedDetail && (st.selectedDetail.id === targetId || uniqueSources.includes(st.selectedDetail.id))) {
          void st.loadEntryDetail(st.selectedDetail.id);
        }
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast],
  );

  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    active: boolean;
  } | null>(null);
  const suppressClickClearRef = useRef(false);

  useEffect(() => {
    if (!scrollElement) return;
    const measure = () => setViewportWidth(Math.max(240, scrollElement.clientWidth - 24));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scrollElement);
    return () => ro.disconnect();
  }, [scrollElement]);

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

  const useGridVirtualizer =
    displayMode !== 'waterfall' && displayMode !== 'river' && groupBy === 'none';

  const rowVirtualizer = useVirtualizer({
    count: useGridVirtualizer ? rowCount : 0,
    getScrollElement: () => scrollElement,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
  });

  const virtualRows = rowVirtualizer.getVirtualItems();

  useEffect(() => {
    if (!useGridVirtualizer) return;
    if (virtualRows.length === 0) return;
    const firstRow = virtualRows[0].index;
    const lastRow = virtualRows[virtualRows.length - 1].index;
    const startIdx = firstRow * cols;
    const endIdx = (lastRow + 1) * cols + cols * 2;
    ensureRangeLoaded(startIdx, endIdx);
  }, [useGridVirtualizer, virtualRows, cols, ensureRangeLoaded, totalCount]);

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
      } else {
        setActiveLeadEntryId(entryId);
      }
      setCtxMenu({ x: e.clientX, y: e.clientY, entryId });
    },
    [setActiveLeadEntryId],
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectionOrderMap = useMemo(() => {
    const map = new Map<number, number>();
    if (selectedIds.length >= 2) {
      selectedIds.forEach((id, idx) => map.set(id, idx + 1));
    }
    return map;
  }, [selectedIds]);
  const activeFolderId = useVaultStore((s) => s.activeFolderId);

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
        id: 'copy',
        label: t('menu.copy'),
        icon: <Copy size={14} />,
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
        id: 'rename',
        label: targetEntryIds.length > 1 ? `Batch Rename (${targetEntryIds.length})` : t('menu.rename'),
        icon: <Pencil size={14} />,
        onClick: () => {
          if (targetEntryIds.length > 1) {
            const lookup = new Map<number, EntryCardDto>();
            Object.values(cardsByIndex).forEach((c) => lookup.set(c.id, c));
            const batch: BatchRenameItem[] = targetEntryIds
              .map((id) => lookup.get(id))
              .filter((c): c is EntryCardDto => Boolean(c))
              .map((c) => ({ id: c.id, title: c.title, ext: c.ext }));
            if (batch.length > 0) setBatchRenameItems(batch);
          } else {
            setRenameDialog({
              open: true,
              entryId: ctxMenu.entryId,
              filename: card ? `${card.title}.${card.ext}` : '',
            });
          }
        },
      },
    ];
    if (vaultTransport.runtimeKind === 'tauri') {
      out.push({
        id: 'reveal',
        label: t('menu.revealInExplorer'),
        icon: <FolderOpen size={14} />,
        onClick: () =>
          void smartRevealEntry(ctxMenu.entryId, setRevealEntryId, (msg) =>
            addToast(msg, 'error'),
          ),
      });
    }
    out.push({
      id: 'trash',
      label: t('menu.moveToTrash'),
      icon: <Trash2 size={14} />,
      danger: true,
      onClick: () => {
        void useVaultStore.getState().requestTrashEntries(targetEntryIds);
      },
    });
    return out;
  }, [ctxMenu, cardsByIndex, addToast, targetEntryIds, t]);

  const ctxMenuItems = useMemo<VaultMenuItem[]>(() => {
    if (!ctxMenu) return [];
    const card = Object.values(cardsByIndex).find((c) => c.id === ctxMenu.entryId);
    const detail = selectedDetail?.id === ctxMenu.entryId ? selectedDetail : null;
    const hasTags = detail ? detail.tags.length > 0 : true;
    const hasFolders = detail ? detail.folders.length > 0 : Boolean(card?.primary_folder_id);
    const hasSourceUrl = detail ? detail.links.some((l) => /^https?:\/\//i.test(l)) : true;
    const hasClipboard = Boolean(useClipboardStore.getState().payload);

    return [
      {
        id: 'lightbox',
        label: 'Inspect in Lightbox',
        icon: <Maximize2 size={13} />,
        shortcut: 'Space',
        onClick: () => openLightbox(ctxMenu.entryId),
      },
      ...(useAppPreferences.getState().preferences.labsCanvasMode
        ? [
            {
              id: 'open-in-canvas',
              label: `Open in Canvas (${targetEntryIds.length})`,
              icon: <LayoutGrid size={13} />,
              shortcut: 'Alt+Shift+C',
              onClick: () => {
                window.dispatchEvent(
                  new CustomEvent('vvault:open-morphed-canvas', {
                    detail: { entryIds: targetEntryIds },
                  }),
                );
              },
            },
            {
              id: 'send-to-mini-canvas',
              label: `Send to Mini Canvas (${targetEntryIds.length})`,
              icon: <ExternalLink size={13} />,
              shortcut: 'Alt+Shift+M',
              onClick: () => {
                void canvasNative.openMiniWindow(null, targetEntryIds);
              },
            },
          ]
        : []),
      { kind: 'separator', id: 'sep-org' },
      {
        id: 'manage-tags',
        label: `${t('menu.manageTags')} (${targetEntryIds.length})`,
        icon: <Tag size={13} />,
        shortcut: 'Shift+T',
        onClick: () => setManageTagsModalOpen(true),
      },
      {
        id: 'manage-folders',
        label: `${t('menu.manageFolders')} (${targetEntryIds.length})`,
        icon: <FolderTree size={13} />,
        shortcut: 'Ctrl+Shift+K',
        onClick: () => {
          useVaultStore.getState().setSelectionIds(targetEntryIds);
          setManageFoldersModalOpen(true);
        },
      },
      {
        id: 'reveal-sidebar',
        label: 'Reveal in Sidebar',
        icon: <FolderOpen size={13} />,
        disabled: !hasFolders,
        onClick: () => void revealSelected(),
      },
      ...(targetEntryIds.length >= 2
        ? [
            {
              id: 'relations-submenu',
              label: 'Relations',
              icon: <GitBranch size={13} />,
              subitems: [
                {
                  id: 'rel-chain-sequence',
                  label: `Chain as Sequence (1 -> ... -> ${targetEntryIds.length})`,
                  onClick: () => {
                    void vaultTransport
                      .dispatch('relation.chain_sequence', {
                        entry_ids: targetEntryIds,
                        replace_existing: false,
                      })
                      .then(() => {
                        addToast(`Chained ${targetEntryIds.length} items as Sequence`, 'success');
                      })
                      .catch((err: unknown) =>
                        addToast(err instanceof Error ? err.message : String(err), 'error'),
                      );
                  },
                },
                {
                  id: 'rel-set-active-source',
                  label: `Set "${card ? card.title : `Item #${ctxMenu.entryId}`}" as Source`,
                  onClick: () => {
                    const others = targetEntryIds.filter((id) => id !== ctxMenu.entryId);
                    void handleApplyRelation('source_variant', others, ctxMenu.entryId);
                  },
                },
                {
                  id: 'rel-connect-refs',
                  label: 'Connect as References',
                  onClick: () => {
                    const others = targetEntryIds.filter((id) => id !== ctxMenu.entryId);
                    void handleApplyRelation('reference', others, ctxMenu.entryId);
                  },
                },
              ],
            } satisfies VaultMenuItem,
          ]
        : []),
      { kind: 'separator', id: 'sep-edit' },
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
        disabled: !hasClipboard,
        onClick: () => {
          void pasteClipboard();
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
      { kind: 'separator', id: 'sep-copy' },
      {
        id: 'copy-filename',
        label: 'Copy Filename',
        icon: <Copy size={13} />,
        onClick: () => {
          if (card) {
            void copyText(`${card.title}.${card.ext}`, 'Filename');
          }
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
        disabled: !hasTags,
        onClick: () => void copySelectedTags(),
      },
      {
        id: 'copy-folder-memberships',
        label: 'Copy Folder Assignments',
        icon: <FolderInput size={13} />,
        disabled: !hasFolders,
        onClick: () => void copySelectedFolders(),
      },
      {
        id: 'copy-source-url',
        label: 'Copy Source URL',
        icon: <ExternalLink size={13} />,
        disabled: !hasSourceUrl,
        onClick: () => {
          void vaultTransport
            .query<EntryDetailDto>('entry.get_detail', { entry_id: ctxMenu.entryId })
            .then((det) => {
              const url = det.links.find((link) => /^https?:\/\//i.test(link));
              if (!url) {
                addToast('This item has no source URL', 'info');
                return;
              }
              return copyText(url, 'Source URL');
            })
            .catch((err: unknown) => addToast(String(err), 'error'));
        },
      },
      { kind: 'separator', id: 'sep-maintenance' },
      {
        id: 'find-similar',
        label: 'Find Visually Similar / Duplicates',
        icon: <ScanSearch size={13} />,
        onClick: () =>
          void runReverseImageSearch({
            entryId: ctxMenu.entryId,
            label: card ? card.title : `Asset #${ctxMenu.entryId}`,
            mode: 'all',
          }),
      },
      {
        id: 'run-ocr',
        label: targetEntryIds.length > 1 ? `Run OCR (${targetEntryIds.length})` : 'Run OCR',
        icon: <ScanText size={13} />,
        onClick: () => void runEntryOcr(targetEntryIds),
      },
      {
        id: 'regen-thumb',
        label:
          targetEntryIds.length > 1
            ? `Refresh Thumbnails (${targetEntryIds.length})`
            : 'Refresh Thumbnail',
        icon: <RefreshCw size={13} />,
        onClick: () => void regenEntryThumbs(targetEntryIds, [], true),
      },
      {
        id: 'refresh-palette',
        label:
          targetEntryIds.length > 1
            ? `Refresh OKLab Palette (${targetEntryIds.length})`
            : 'Refresh OKLab Palette',
        icon: <RefreshCw size={13} />,
        onClick: () => {
          void vaultTransport
            .dispatch<{ updated?: number }>('entry.refresh_palettes', {
              entry_ids: targetEntryIds,
              force: true,
            })
            .then((out) => {
              addToast(`Refreshed OKLab palette for ${out.payload.updated ?? 0} item(s)`, 'success');
              void useVaultStore.getState().applyDelta(out.delta);
            })
            .catch((err) => addToast(String(err), 'error'));
        },
      },
      {
        id: 'ignore-pattern',
        label: 'Ignore File / Pattern...',
        onClick: () => {
          const suggested = card ? card.title : '';
          const pat = window.prompt(
            'Add filename or glob pattern to vault ignore rules (e.g. *.tmp, config.json):',
            suggested,
          );
          if (!pat || !pat.trim()) return;
          void vaultTransport
            .query<Record<string, unknown>>('vault.settings')
            .then((settings) => {
              const cur = Array.isArray(settings.vault_ignore_rules)
                ? (settings.vault_ignore_rules as string[])
                : [];
              const next = Array.from(new Set([...cur, pat.trim()]));
              return vaultTransport.dispatch('settings.set', {
                key: 'vault_ignore_rules',
                value: next,
              });
            })
            .then(() => addToast(`Added ignore rule "${pat.trim()}"`, 'success'))
            .catch((err) => addToast(String(err), 'error'));
        },
      },
      { kind: 'separator', id: 'sep-trash' },
      {
        id: 'move-trash',
        label: `Move ${targetEntryIds.length > 1 ? `${targetEntryIds.length} Items ` : ''}to Trash`,
        icon: <Trash2 size={13} />,
        danger: true,
        onClick: () => void useVaultStore.getState().requestTrashEntries(targetEntryIds),
      },
      {
        id: 'recycle-bin',
        label: `Send ${targetEntryIds.length > 1 ? `${targetEntryIds.length} Items ` : ''}to Recycle Bin (Shift+Del)`,
        icon: <Trash2 size={13} />,
        danger: true,
        onClick: () =>
          void useVaultStore.getState().requestTrashEntries(targetEntryIds, undefined, 'recycle_bin'),
      },
    ];
  }, [
    ctxMenu,
    cardsByIndex,
    folders,
    targetEntryIds,
    softDeleteEntries,
    openLightbox,
    runReverseImageSearch,
    runEntryOcr,
    regenEntryThumbs,
    setManageTagsModalOpen,
    setManageFoldersModalOpen,
    activeView,
    activeFolderId,
    addToast,
    handleApplyRelation,
    t,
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
                  selectionOrder={selectionOrderMap.get(card.id) ?? null}
                  isActiveLead={activeLeadEntryId === card.id && selectedIds.length >= 2}
                  mode="justified"
                  boxHeight={targetH}
                  showName={showName}
                  extensionDisplay={extensionDisplay}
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
              selectionOrder={selectionOrderMap.get(card.id) ?? null}
              isActiveLead={activeLeadEntryId === card.id && selectedIds.length >= 2}
              mode={displayMode}
              showName={showName}
              extensionDisplay={extensionDisplay}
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
        e.stopPropagation();
        setBackgroundMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <GalleryHeader />
      {isGallerySurface && showFilterBar && <FilterBar />}
      {isGallerySurface && reverseImageFilter && (
        <div style={{ paddingInline: 10, paddingTop: 6 }}>
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)} style={{ minWidth: 0 }}>
                <ScanSearch size={13} />
                <PraxisBadge label="Similar To" variant="info" />
                <PraxisText size="xs" weight="semibold" maxLines={1}>
                  {reverseImageFilter.label}
                </PraxisText>
              </div>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                {(['all', 'duplicates', 'cropped'] as const).map((m) => (
                  <PraxisButton
                    key={m}
                    label={m === 'all' ? 'All' : m === 'duplicates' ? 'Duplicates' : 'Cropped'}
                    variant={reverseImageFilter.mode === m ? 'primary' : 'ghost'}
                    onClick={() =>
                      void runReverseImageSearch({
                        entryId: reverseImageFilter.entryId,
                        imageBase64: reverseImageFilter.imageBase64,
                        label: reverseImageFilter.label,
                        mode: m,
                      })
                    }
                  />
                ))}
                <PraxisIconButton
                  size="sm"
                  variant="ghost"
                  icon={<X size={12} />}
                  ariaLabel="Clear visual similarity filter"
                  onClick={() => void clearReverseImageSearch()}
                />
              </div>
            </div>
          </PraxisSurface>
        </div>
      )}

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
        ref={setViewportNode}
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
            <PraxisHeading level={4}>{t('gallery.openCreateTitle')}</PraxisHeading>
            <PraxisText size="sm" color="secondary">
              {t('gallery.openCreateHint')}
            </PraxisText>
            <PraxisButton
              label={t('gallery.openCreateBtn')}
              variant="primary"
              icon={<FolderOpen size={14} />}
              onClick={() => setVaultModalOpen(true)}
            />
          </div>
        ) : activeView === 'tags' ? (
          <Suspense
            fallback={
              <div {...stylex.props(styles.emptyCenter)}>
                <PraxisText size="sm" color="secondary">
                  Loading Tag Manager...
                </PraxisText>
              </div>
            }
          >
            <TagManagerView />
          </Suspense>
        ) : activeView === 'relations' ? (
          <Suspense
            fallback={
              <div {...stylex.props(styles.emptyCenter)}>
                <PraxisText size="sm" color="secondary">
                  Loading Relationship Graph...
                </PraxisText>
              </div>
            }
          >
            <RelationsGraphView />
          </Suspense>
        ) : activeView === 'trash' ? (
          <Suspense
            fallback={
              <div {...stylex.props(styles.emptyCenter)}>
                <PraxisText size="sm" color="secondary">
                  Loading Trash...
                </PraxisText>
              </div>
            }
          >
            <TrashView />
          </Suspense>
        ) : activeView === 'salvage' ? (
          <Suspense
            fallback={
              <div {...stylex.props(styles.emptyCenter)}>
                <PraxisText size="sm" color="secondary">
                  Loading Salvage Yard...
                </PraxisText>
              </div>
            }
          >
            <SalvageYardView />
          </Suspense>
        ) : activeView === 'relink' ? (
          <Suspense
            fallback={
              <div {...stylex.props(styles.emptyCenter)}>
                <PraxisText size="sm" color="secondary">
                  Loading Relink Workbench...
                </PraxisText>
              </div>
            }
          >
            <RelinkWorkbenchView />
          </Suspense>
        ) : totalCount === 0 ? (
          <div {...stylex.props(styles.emptyCenter)}>
            <PraxisHeading level={5}>{t('gallery.noMatchingView')}</PraxisHeading>
            <PraxisText size="sm" color="secondary">
              {t('gallery.noMatchingHint')}
            </PraxisText>
            <PraxisButton
              label={t('gallery.manageVaultRoots')}
              variant="secondary"
              onClick={() => setVaultModalOpen(true)}
            />
          </div>
        ) : groupBy !== 'none' && groupHeaders.length > 0 ? (
          <GroupedVirtualLayout
            scrollElement={scrollElement}
            headers={groupHeaders}
            cardsByIndex={cardsByIndex}
            cols={cols}
            rowHeight={estimatedRowHeight}
            isList={displayMode === 'list'}
            displayMode={displayMode}
            viewportWidth={viewportWidth}
            thumbSize={thumbSize}
            ensureRangeLoaded={ensureRangeLoaded}
            renderCard={(card, idx) => (
              <GalleryCard
                card={card}
                index={idx}
                selected={selectedSet.has(card.id)}
                selectionOrder={selectionOrderMap.get(card.id) ?? null}
                isActiveLead={activeLeadEntryId === card.id && selectedIds.length >= 2}
                mode={displayMode}
                showName={showName}
                extensionDisplay={extensionDisplay}
                onSelect={handleCardSelect}
                onDoubleClick={openLightbox}
                onContextMenu={handleCardContextMenu}
              />
            )}
          />
        ) : displayMode === 'river' ? (
          <RiverLayout
            totalCount={totalCount}
            cardsByIndex={cardsByIndex}
            viewportWidth={viewportWidth}
            targetHeight={Math.round(thumbSize * 1.45)}
            scrollElement={scrollElement}
            selectedSet={selectedSet}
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
            scrollElement={scrollElement}
            selectedSet={selectedSet}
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
        quickActions={
          useClipboardStore.getState().payload
            ? [
                {
                  id: 'bg-paste-quick',
                  label: 'Paste',
                  icon: <ClipboardPaste size={14} />,
                  onClick: () => void pasteClipboard(),
                },
              ]
            : []
        }
        items={[
          {
            id: 'background-display',
            label: `Display (${displayMode})`,
            icon: <Maximize2 size={13} />,
            subitems: (
              [
                { value: 'grid', label: 'Grid', shortcut: 'Alt+1' },
                { value: 'landscape', label: 'Landscape', shortcut: 'Alt+4' },
                { value: 'waterfall', label: 'Waterfall', shortcut: 'Alt+3' },
                { value: 'river', label: 'River', shortcut: 'Alt+6' },
                { value: 'list', label: 'List', shortcut: 'Alt+2' },
                { value: 'justified', label: 'Justified', shortcut: 'Alt+5' },
              ] as const
            ).map((opt) => ({
              id: `bg-display-${opt.value}`,
              label: opt.label,
              shortcut: opt.shortcut,
              checked: displayMode === opt.value,
              onClick: () => useVaultStore.getState().setDisplayMode(opt.value),
            })),
          },
          {
            id: 'background-sort',
            label: `Sort by (${sortField})`,
            icon: <RefreshCw size={13} />,
            subitems: [
              ...(
                [
                  { value: 'title', label: 'Name' },
                  { value: 'modified_at', label: 'Modified' },
                  { value: 'created_at', label: 'Created' },
                  { value: 'size_bytes', label: 'Size' },
                  { value: 'random', label: 'Random' },
                  { value: 'ext', label: 'Type' },
                  { value: 'width', label: 'Width' },
                ] as const
              ).map((opt) => ({
                id: `bg-sort-${opt.value}`,
                label: opt.label,
                checked: sortField === opt.value,
                onClick: () => {
                  const st = useVaultStore.getState();
                  void st.setSort(opt.value, st.sortOrder);
                },
              })),
              { kind: 'separator' as const, id: 'bg-sort-dir-sep' },
              {
                id: 'bg-sort-asc',
                label: 'Ascending',
                checked: sortOrder === 'asc',
                onClick: () => {
                  const st = useVaultStore.getState();
                  void st.setSort(st.sortField, 'asc');
                },
              },
              {
                id: 'bg-sort-desc',
                label: 'Descending',
                checked: sortOrder === 'desc',
                onClick: () => {
                  const st = useVaultStore.getState();
                  void st.setSort(st.sortField, 'desc');
                },
              },
            ],
          },
          {
            id: 'background-group',
            label: `Group by (${groupBy})`,
            icon: <FolderTree size={13} />,
            subitems: (
              [
                { value: 'none', label: 'None' },
                { value: 'folder', label: 'Folder' },
                { value: 'fileType', label: 'Type' },
                { value: 'dateModified', label: 'Modified' },
                { value: 'dateCreated', label: 'Created' },
                { value: 'size', label: 'Size' },
                { value: 'name', label: 'Name' },
              ] as const
            ).map((opt) => ({
              id: `bg-group-${opt.value}`,
              label: opt.label,
              checked: groupBy === opt.value,
              onClick: () => useVaultStore.getState().setGroupBy(opt.value),
            })),
          },
          { kind: 'separator', id: 'background-sep-1' },
          {
            id: 'background-undo',
            label: 'Undo',
            icon: <RefreshCw size={13} />,
            shortcut: 'Ctrl+Z',
            onClick: () => void useVaultStore.getState().undo(),
          },
          {
            id: 'background-redo',
            label: 'Redo',
            icon: <RefreshCw size={13} />,
            shortcut: 'Ctrl+Y',
            onClick: () => void useVaultStore.getState().redo(),
          },
          { kind: 'separator', id: 'background-sep-2' },
          {
            id: 'background-new-folder',
            label: `${t('menu.newFolder')}...`,
            icon: <FolderPlus size={13} />,
            onClick: () => setEmmetModalOpen(true, activeFolderId),
          },
          {
            id: 'background-select-all',
            label: t('menu.selectAll'),
            icon: <Copy size={13} />,
            shortcut: 'Ctrl+A',
            onClick: () => selectAllInGallery(),
          },
          {
            id: 'background-global-reindex',
            label: `${t('menu.globalReindex')} (Shift = full rebuild)`,
            icon: <ScanSearch size={13} />,
            onClick: (event) => {
              const force = Boolean(event?.shiftKey);
              void vaultTransport
                .dispatch<{ enqueued_count?: number }>('semantic.global_reindex', {
                  force,
                  include_visual_hashes: force,
                })
                .then((res) => {
                  addToast(
                    force
                      ? `Force rebuild started in background (${res.payload.enqueued_count ?? 0} assets queued)`
                      : `Global incremental reindexing started (${res.payload.enqueued_count ?? 0} queued)`,
                    'success',
                  );
                  return fetchWindow(0, true);
                })
                .catch((err: unknown) => addToast(String(err), 'error'));
            },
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

      <BatchRenameModal
        open={batchRenameItems.length > 0}
        items={batchRenameItems}
        onClose={() => setBatchRenameItems([])}
      />

      <RevealTargetsModal entryId={revealEntryId} onClose={() => setRevealEntryId(null)} />
      <RelationDropPopover
        open={relDrop !== null}
        x={relDrop?.x ?? 0}
        y={relDrop?.y ?? 0}
        sourceIds={relDrop?.sourceIds ?? []}
        targetId={relDrop?.targetId ?? 0}
        targetLabel={
          relDrop
            ? Object.values(cardsByIndex).find((c) => c.id === relDrop.targetId)?.title ??
              `Item #${relDrop.targetId}`
            : ''
        }
        onSelect={(kind) => {
          if (relDrop) {
            void handleApplyRelation(kind, relDrop.sourceIds, relDrop.targetId);
          }
          setRelDrop(null);
        }}
        onClose={() => setRelDrop(null)}
      />
      {useAppPreferences.getState().preferences.labsCanvasMode && (
        <CanvasDropZone
          visible={draggingEntryIds.length > 0}
          entryIds={draggingEntryIds}
          onDone={() => {}}
        />
      )}
    </div>
  );
};
