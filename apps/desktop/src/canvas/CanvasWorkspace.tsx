import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { useVaultStore } from '../store/vaultStore';
import { useAppPreferences } from '../store/preferencesStore';
import { resolveShortcut } from '../keyboard/shortcuts';
import { vaultTransport, type EntryCardDto, type RelationKind } from '../transport';
import { RelationDropPopover } from '../components/RelationDropPopover';
import {
  normalizeRelationKind,
  RELATION_TYPES,
} from '../relations/relationHelpers';
import {
  endAltRelationDrag,
  startAltRelationDrag,
  subscribeRelationDrop,
  updateAltRelationDrag,
  type RelationDropEvent,
} from '../relations/relationDrag';
import type { EntryAnnotationKind } from '../components/annotations/MarkupOverlay';
import { isTauriRuntime } from '../dnd/dragDrop';
import { computeOptimalPack, computeSnapGuides, type Rect, type SnapGuide } from './canvasLayout';
import { canvasNative, type OpenOsWindowInfo } from './canvasNative';
import { CanvasDrawer } from './CanvasDrawer';
import { CanvasItemNode } from './CanvasItemNode';
import { CanvasTitleBar } from './CanvasTitleBar';
import {
  EMPTY_BOARD_STATE,
  parseBoardState,
  type CanvasBoardRecord,
  type CanvasBoardState,
  type CanvasBoardSummary,
  type CanvasGroup,
  type CanvasItem,
  type CanvasStickyNote,
} from './canvasTypes';

export interface CanvasWorkspaceProps {
  mode: 'morphed' | 'mini';
  initialBoardId?: string | null;
  initialEntryIds?: number[];
  onExitMorphed?: () => void;
}

const NOTE_COLORS = ['#fef08a', '#bae6fd', '#bbf7d0', '#fecdd3', '#e9d5ff'];
const GROUP_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6'];

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function getWindowLabel(): string {
  try {
    if (isTauriRuntime()) return getCurrentWindow().label;
  } catch {
    // ignore
  }
  return 'main';
}

export const CanvasWorkspace: React.FC<CanvasWorkspaceProps> = ({
  mode,
  initialBoardId,
  initialEntryIds,
  onExitMorphed,
}) => {
  const windowLabel = useMemo(() => getWindowLabel(), []);
  const addToast = useVaultStore((s) => s.addToast);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const refreshSidebarSlice = useVaultStore((s) => s.refreshSidebarSlice);
  const vaultDir = useVaultStore((s) => s.vaultInfo?.vault_dir ?? null);
  const shortcuts = useAppPreferences((s) => s.preferences.shortcuts);

  const [boards, setBoards] = useState<CanvasBoardSummary[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(initialBoardId ?? null);
  const [boardState, setBoardState] = useState<CanvasBoardState>(EMPTY_BOARD_STATE);
  const [entryMeta, setEntryMeta] = useState<Record<number, { title: string; ext: string; w: number; h: number }>>({});
  const entryMetaRef = useRef<Record<number, { title: string; ext: string; w: number; h: number }>>({});
  entryMetaRef.current = entryMeta;
  const [fullResIds, setFullResIds] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(mode === 'morphed');
  const [opacity, setOpacity] = useState(1);
  const [pinMode, setPinMode] = useState<'off' | 'top' | 'window'>(mode === 'mini' ? 'top' : 'off');
  const [pinTargetTitle, setPinTargetTitle] = useState<string | null>(null);
  const [overlayOnly, setOverlayOnly] = useState(false);
  const [overlaySelectedOnly, setOverlaySelectedOnly] = useState(false);
  const [clickThrough, setClickThrough] = useState(false);
  const [markupItemId, setMarkupItemId] = useState<string | null>(null);
  const [markupTool, setMarkupTool] = useState<'select' | EntryAnnotationKind>('freehand');
  const [markupColor, setMarkupColor] = useState('#ffb347');
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; itemId: string | null } | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [showRelations, setShowRelations] = useState(true);
  const [relVersion, setRelVersion] = useState(0);
  const [boardEdges, setBoardEdges] = useState<
    Array<{ id: number; fromEntryId: number; toEntryId: number; kind: RelationKind }>
  >([]);
  const [relDrop, setRelDrop] = useState<RelationDropEvent | null>(null);

  useEffect(() => {
    return subscribeRelationDrop((evt) => setRelDrop(evt));
  }, []);

  const boardEntryIdsKey = useMemo(
    () =>
      Array.from(new Set(boardState.items.map((it) => it.entryId)))
        .sort((a, b) => a - b)
        .join(','),
    [boardState.items],
  );

  useEffect(() => {
    if (!showRelations || !boardEntryIdsKey) {
      setBoardEdges([]);
      return;
    }
    const idSet = new Set(boardEntryIdsKey.split(',').map((s) => Number(s)));
    let alive = true;
    void vaultTransport
      .query<{
        edges?: Array<{
          id: number;
          subject: string;
          object: string;
          predicate: string;
          relation_kind?: string;
        }>;
      }>('relation.graph_overview', {
        limit: 500,
        layers: ['explicit'],
      })
      .then((res) => {
        if (!alive) return;
        const next: Array<{ id: number; fromEntryId: number; toEntryId: number; kind: RelationKind }> = [];
        for (const edge of res.edges ?? []) {
          if (!edge.subject.startsWith('entry:') || !edge.object.startsWith('entry:')) continue;
          const fromId = Number.parseInt(edge.subject.slice(6), 10);
          const toId = Number.parseInt(edge.object.slice(6), 10);
          if (!idSet.has(fromId) || !idSet.has(toId) || fromId === toId) continue;
          next.push({
            id: edge.id,
            fromEntryId: fromId,
            toEntryId: toId,
            kind: normalizeRelationKind(edge.predicate, edge.relation_kind),
          });
        }
        setBoardEdges(next);
      })
      .catch(() => {
        if (alive) setBoardEdges([]);
      });
    return () => {
      alive = false;
    };
  }, [showRelations, boardEntryIdsKey, relVersion]);

  const applyCanvasRelation = useCallback(
    async (kind: RelationKind, sourceIds: number[], targetId: number) => {
      const uniqueSources = Array.from(new Set(sourceIds)).filter((id) => id !== targetId);
      if (uniqueSources.length === 0) return;
      try {
        if (kind === 'sequence') {
          await vaultTransport.dispatch('relation.chain_sequence', {
            entry_ids: [...uniqueSources, targetId],
            replace_existing: false,
          });
          addToast(`Chained ${uniqueSources.length + 1} items as Sequence`, 'success');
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
        setShowRelations(true);
        setRelVersion((v) => v + 1);
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast],
  );

  const chainSelectionLeftToRight = useCallback(async () => {
    const picked = boardRef.current.items
      .filter((it) => selectedIds.includes(it.id))
      .sort((a, b) => a.x - b.x || a.y - b.y);
    if (picked.length < 2) {
      addToast('Select at least 2 Canvas items to chain as a Sequence', 'info');
      return;
    }
    try {
      await vaultTransport.dispatch('relation.chain_sequence', {
        entry_ids: picked.map((it) => it.entryId),
        replace_existing: false,
      });
      setShowRelations(true);
      setRelVersion((v) => v + 1);
      addToast(`Chained ${picked.length} items left-to-right as Sequence`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [selectedIds, addToast]);

  const undoStackRef = useRef<CanvasBoardState[]>([]);
  const redoStackRef = useRef<CanvasBoardState[]>([]);
  const saveTimerRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<CanvasBoardState>(boardState);
  boardRef.current = boardState;

  const commitState = useCallback(
    (updater: (prev: CanvasBoardState) => CanvasBoardState, recordUndo = true) => {
      setBoardState((prev) => {
        if (recordUndo) {
          undoStackRef.current.push(prev);
          if (undoStackRef.current.length > 40) undoStackRef.current.shift();
          redoStackRef.current = [];
        }
        return updater(prev);
      });
    },
    [],
  );

  // Hydrate metadata (title/ext/natural dimensions) for all canvas items without dep churn
  const hydrateMeta = useCallback(async (ids: number[]) => {
    const missing = Array.from(new Set(ids)).filter((id) => !entryMetaRef.current[id]);
    if (missing.length === 0) return;
    try {
      const cards = await vaultTransport.query<EntryCardDto[]>('entry.get_batch_cards', {
        entry_ids: missing,
      });
      if (Array.isArray(cards) && cards.length > 0) {
        const sizeMap = new Map<number, { w: number; h: number }>();
        setEntryMeta((prev) => {
          const next = { ...prev };
          for (const c of cards) {
            next[c.id] = { title: c.title, ext: c.ext, w: c.w || 0, h: c.h || 0 };
            if (c.w > 0 && c.h > 0) {
              const scale = Math.min(1, 300 / Math.max(c.w, c.h));
              sizeMap.set(c.id, {
                w: Math.max(64, Math.round(c.w * scale)),
                h: Math.max(64, Math.round(c.h * scale)),
              });
            }
          }
          return next;
        });
        // Adjust newly spawned items still at default square/fallback size to their true aspect ratio
        if (sizeMap.size > 0) {
          setBoardState((prev) => {
            let changed = false;
            const nextItems = prev.items.map((it) => {
              const nat = sizeMap.get(it.entryId);
              if (!nat) return it;
              const isDefaultBox = Math.abs(it.w - 260) < 2 && Math.abs(it.h - 200) < 2;
              if (!isDefaultBox) return it;
              changed = true;
              return { ...it, w: nat.w, h: nat.h };
            });
            return changed ? { ...prev, items: nextItems } : prev;
          });
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const loadBoardList = useCallback(async (): Promise<CanvasBoardSummary[]> => {
    try {
      const list = await vaultTransport.query<CanvasBoardSummary[]>('canvas.list', {});
      const arr = Array.isArray(list) ? list : [];
      setBoards(arr);
      return arr;
    } catch {
      setBoards([]);
      return [];
    }
  }, []);

  const loadBoard = useCallback(
    async (boardId: string) => {
      try {
        const rec = await vaultTransport.query<CanvasBoardRecord>('canvas.get', {
          board_id: boardId,
        });
        setActiveBoardId(rec.id);
        const parsed = parseBoardState(rec.board_json);
        setBoardState(parsed);
        undoStackRef.current = [];
        redoStackRef.current = [];
        await hydrateMeta(parsed.items.map((it) => it.entryId));
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [addToast, hydrateMeta],
  );

  const createBoard = useCallback(
    async (name?: string, entryIds: number[] = []) => {
      const clean = (name ?? window.prompt('New Canvas board name:', `Canvas ${boards.length + 1}`) ?? '').trim();
      if (!clean) return null;
      try {
        const res = await vaultTransport.dispatch<CanvasBoardRecord>('canvas.create', {
          name: clean,
          entry_ids: entryIds,
        });
        const rec = res.payload;
        await refreshSidebarSlice('folders');
        await loadBoardList();
        setActiveBoardId(rec.id);
        const parsed = parseBoardState(rec.board_json);
        setBoardState(parsed);
        await hydrateMeta(parsed.items.map((it) => it.entryId));
        return rec.id;
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
        return null;
      }
    },
    [boards.length, refreshSidebarSlice, loadBoardList, hydrateMeta, addToast],
  );

  const addEntriesToBoard = useCallback(
    async (entryIds: number[], dropPos?: { x: number; y: number }, targetBoardId?: string | null) => {
      if (entryIds.length === 0) return;
      let bid = targetBoardId ?? activeBoardId;
      if (!bid) {
        bid = await createBoard(`Canvas ${boards.length + 1}`, entryIds);
        return;
      }
      try {
        const res = await vaultTransport.dispatch<{ board_json: CanvasBoardState }>('canvas.add_entries', {
          board_id: bid,
          entry_ids: entryIds,
          drop_x: dropPos?.x,
          drop_y: dropPos?.y,
        });
        if (bid === activeBoardId) {
          const parsed = parseBoardState(res.payload.board_json);
          setBoardState(parsed);
          await hydrateMeta(parsed.items.map((it) => it.entryId));
        }
        await loadBoardList();
        await refreshSidebarSlice('folders');
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [activeBoardId, boards.length, createBoard, hydrateMeta, loadBoardList, refreshSidebarSlice, addToast],
  );

  // Initial load on mount / vault switch
  useEffect(() => {
    if (!vaultDir) return;
    let alive = true;
    void (async () => {
      const list = await loadBoardList();
      if (!alive) return;
      const desired = initialBoardId && list.some((b) => b.id === initialBoardId)
        ? initialBoardId
        : list[0]?.id ?? null;
      if (desired) {
        await loadBoard(desired);
        if (initialEntryIds && initialEntryIds.length > 0) {
          await addEntriesToBoard(initialEntryIds, undefined, desired);
        }
      } else if (initialEntryIds && initialEntryIds.length > 0) {
        await createBoard('Reference Board', initialEntryIds);
      } else {
        setActiveBoardId(null);
        setBoardState(EMPTY_BOARD_STATE);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultDir]);

  // Debounced auto-save to SQLite
  useEffect(() => {
    if (!activeBoardId) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void vaultTransport
        .dispatch('canvas.save_state', {
          board_id: activeBoardId,
          board_json: boardState,
        })
        .catch(() => {});
    }, 380);
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, [activeBoardId, boardState]);

  // Overlay-only CSS transparency hook (morphed mode hands off to transparent canvas-mini window)
  useEffect(() => {
    if (mode === 'morphed' && overlayOnly) {
      setOverlayOnly(false);
      void canvasNative.openMiniWindow(activeBoardId);
      addToast('Opened transparent Mini Canvas window for Overlay-Only mode.', 'info');
      return;
    }
    if (overlayOnly) {
      document.documentElement.dataset.canvasOverlay = '1';
      void canvasNative.setOverlayOnly(windowLabel, true);
    } else {
      delete document.documentElement.dataset.canvasOverlay;
      void canvasNative.setOverlayOnly(windowLabel, false);
    }
    return () => {
      delete document.documentElement.dataset.canvasOverlay;
    };
  }, [mode, overlayOnly, windowLabel, activeBoardId, addToast]);

  // Native file drops on Mini Canvas (from OS Explorer or outbound drag from vVault Main)
  useEffect(() => {
    if (mode !== 'mini' || !isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    void getCurrentWindow()
      .onDragDropEvent((event) => {
        if (event.payload.type !== 'drop' || !event.payload.paths?.length) return;
        const paths = event.payload.paths;
        const rect = canvasRef.current?.getBoundingClientRect();
        const scale = window.devicePixelRatio || 1;
        const vp = boardRef.current.viewport;
        const wx = rect ? (event.payload.position.x / scale - rect.left - vp.x) / vp.zoom - 120 : undefined;
        const wy = rect ? (event.payload.position.y / scale - rect.top - vp.y) / vp.zoom - 100 : undefined;
        void useVaultStore
          .getState()
          .importExternalPaths(paths, { skipLooseNudge: true })
          .then((res) => {
            if (res?.entry_ids?.length) {
              void addEntriesToBoard(
                res.entry_ids,
                wx !== undefined && wy !== undefined ? { x: wx, y: wy } : undefined,
              );
            }
          })
          .catch(() => {});
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [mode, addEntriesToBoard]);

  // Listen for native Tauri events (add entries, load board, click-through recovery, pin cleared)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const unsubs: Array<() => void> = [];
    void listen<{ board_id?: string | null; entry_ids: number[] }>(
      'vvault://canvas-add-entries',
      (ev) => {
        if (ev.payload?.entry_ids?.length) {
          void addEntriesToBoard(ev.payload.entry_ids, undefined, ev.payload.board_id ?? activeBoardId);
        }
      },
    ).then((fn) => unsubs.push(fn));
    void listen<{ board_id: string }>('vvault://canvas-load-board', (ev) => {
      if (ev.payload?.board_id) void loadBoard(ev.payload.board_id);
    }).then((fn) => unsubs.push(fn));
    void listen<{ label: string; enabled: boolean; reason?: string }>(
      'vvault://canvas-click-through-changed',
      (ev) => {
        if (ev.payload?.label === windowLabel) {
          setClickThrough(Boolean(ev.payload.enabled));
          if (!ev.payload.enabled && ev.payload.reason && ev.payload.reason !== 'user') {
            addToast(`Mouse input restored (${ev.payload.reason.replace('_', ' ')})`, 'info');
          }
        }
      },
    ).then((fn) => unsubs.push(fn));
    void listen<{ label: string; opacity: number }>('vvault://canvas-opacity-changed', (ev) => {
      if (ev.payload?.label === windowLabel) {
        setOpacity(ev.payload.opacity);
      }
    }).then((fn) => unsubs.push(fn));
    void listen<{ label: string }>('vvault://canvas-pin-cleared', (ev) => {
      if (ev.payload?.label === windowLabel) {
        setPinMode('off');
        setPinTargetTitle(null);
      }
    }).then((fn) => unsubs.push(fn));
    return () => {
      for (const fn of unsubs) fn();
    };
  }, [windowLabel, activeBoardId, addEntriesToBoard, loadBoard, addToast]);

  const applyOpacity = useCallback(
    (next: number) => {
      const clamped = Math.max(0.15, Math.min(1, Number(next.toFixed(2))));
      setOpacity(clamped);
      void canvasNative.setOpacity(windowLabel, clamped);
    },
    [windowLabel],
  );

  const toggleClickThrough = useCallback(() => {
    setClickThrough((prev) => {
      const next = !prev;
      void canvasNative.setClickThrough(windowLabel, next);
      if (next) {
        addToast(
          'Click-through enabled. Recover via Taskbar click, Tray icon, Ctrl+Alt+Shift+T, or Main App banner.',
          'info',
        );
      }
      return next;
    });
  }, [windowLabel, addToast]);

  const fitView = useCallback(() => {
    const el = canvasRef.current;
    const vis = boardRef.current.items.filter((i) => !i.hidden);
    if (!el || vis.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const it of vis) {
      minX = Math.min(minX, it.x);
      minY = Math.min(minY, it.y);
      maxX = Math.max(maxX, it.x + it.w);
      maxY = Math.max(maxY, it.y + it.h);
    }
    const bw = Math.max(100, maxX - minX);
    const bh = Math.max(100, maxY - minY);
    const pad = 64;
    const vw = el.clientWidth - pad * 2;
    const vh = el.clientHeight - pad * 2;
    const zoom = Math.max(0.1, Math.min(2, Math.min(vw / bw, vh / bh)));
    commitState(
      (prev) => ({
        ...prev,
        viewport: {
          zoom,
          x: (el.clientWidth - bw * zoom) / 2 - minX * zoom,
          y: (el.clientHeight - bh * zoom) / 2 - minY * zoom,
        },
      }),
      false,
    );
  }, [commitState]);

  const groupSelection = useCallback(() => {
    const selItems = boardRef.current.items.filter((i) => selectedIds.includes(i.id));
    if (selItems.length === 0) return;
    const pad = 20;
    const minX = Math.min(...selItems.map((i) => i.x)) - pad;
    const minY = Math.min(...selItems.map((i) => i.y)) - pad - 22;
    const maxX = Math.max(...selItems.map((i) => i.x + i.w)) + pad;
    const maxY = Math.max(...selItems.map((i) => i.y + i.h)) + pad;
    const gid = uid('grp');
    const newGroup: CanvasGroup = {
      id: gid,
      name: `Group ${boardRef.current.groups.length + 1}`,
      color: GROUP_COLORS[boardRef.current.groups.length % GROUP_COLORS.length],
      x: minX,
      y: minY,
      w: maxX - minX,
      h: maxY - minY,
      zIndex: 0,
    };
    commitState((prev) => ({
      ...prev,
      groups: [...prev.groups, newGroup],
      items: prev.items.map((it) => (selectedIds.includes(it.id) ? { ...it, groupId: gid } : it)),
    }));
  }, [selectedIds, commitState]);

  const ungroupSelection = useCallback(() => {
    const gids = new Set(
      boardRef.current.items.filter((i) => selectedIds.includes(i.id) && i.groupId).map((i) => i.groupId as string),
    );
    if (gids.size === 0) return;
    commitState((prev) => ({
      ...prev,
      groups: prev.groups.filter((g) => !gids.has(g.id)),
      items: prev.items.map((it) => (it.groupId && gids.has(it.groupId) ? { ...it, groupId: null } : it)),
    }));
  }, [selectedIds, commitState]);

  const addStickyNote = useCallback(() => {
    const vp = boardRef.current.viewport;
    const el = canvasRef.current;
    const cx = el ? (el.clientWidth / 2 - vp.x) / vp.zoom : 80;
    const cy = el ? (el.clientHeight / 2 - vp.y) / vp.zoom : 80;
    const maxZ = Math.max(
      1,
      ...boardRef.current.items.map((i) => i.zIndex),
      ...boardRef.current.notes.map((n) => n.zIndex),
    );
    const note: CanvasStickyNote = {
      id: uid('note'),
      text: 'Reference note...',
      color: NOTE_COLORS[boardRef.current.notes.length % NOTE_COLORS.length],
      x: cx - 90,
      y: cy - 55,
      w: 180,
      h: 110,
      zIndex: maxZ + 1,
    };
    commitState((prev) => ({ ...prev, notes: [...prev.notes, note] }));
    setEditingNoteId(note.id);
  }, [commitState]);

  // Editable keyboard shortcuts (capture-phase so Space pan never triggers Gallery Lightbox behind Canvas)
  useEffect(() => {
    const isTypingTarget = (t: EventTarget | null) =>
      t instanceof HTMLInputElement ||
      t instanceof HTMLTextAreaElement ||
      (t instanceof HTMLElement && t.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTypingTarget(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setSpaceDown(true);
        return;
      }
      if (isTypingTarget(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        const prev = undoStackRef.current.pop();
        if (prev) {
          redoStackRef.current.push(boardRef.current);
          setBoardState(prev);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        const next = redoStackRef.current.pop();
        if (next) {
          undoStackRef.current.push(boardRef.current);
          setBoardState(next);
        }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length === 0) return;
        const removedItems = boardRef.current.items.filter((i) => selectedIds.includes(i.id));
        commitState((prev) => ({
          ...prev,
          items: prev.items.filter((i) => !selectedIds.includes(i.id)),
          notes: prev.notes.filter((n) => !selectedIds.includes(n.id)),
        }));
        if (activeBoardId && removedItems.length > 0) {
          void vaultTransport
            .dispatch('canvas.remove_entries', {
              board_id: activeBoardId,
              entry_ids: removedItems.map((i) => i.entryId),
            })
            .catch(() => {});
        }
        setSelectedIds([]);
        return;
      }
      if (e.key === 'Escape') {
        setMarkupItemId(null);
        setCtxMenu(null);
        setEditingNoteId(null);
        return;
      }

      const cmd = resolveShortcut(e, shortcuts, (c) => c.group === 'Canvas');
      if (!cmd) return;
      e.preventDefault();
      switch (cmd.id) {
        case 'canvas-toggle-drawer':
          setDrawerOpen((v) => !v);
          break;
        case 'canvas-toggle-pin':
          if (pinMode === 'top') {
            setPinMode('off');
            void canvasNative.setAlwaysOnTop(windowLabel, false);
          } else {
            setPinMode('top');
            setPinTargetTitle(null);
            void canvasNative.setAlwaysOnTop(windowLabel, true);
          }
          break;
        case 'canvas-toggle-overlay':
          setOverlayOnly((v) => !v);
          break;
        case 'canvas-toggle-click-through':
          toggleClickThrough();
          break;
        case 'canvas-fit-view':
          fitView();
          break;
        case 'canvas-reset-zoom':
          commitState((prev) => ({ ...prev, viewport: { ...prev.viewport, zoom: 1 } }), false);
          break;
        case 'canvas-zoom-in':
          commitState((prev) => ({ ...prev, viewport: { ...prev.viewport, zoom: Math.min(8, prev.viewport.zoom * 1.15) } }), false);
          break;
        case 'canvas-zoom-out':
          commitState((prev) => ({ ...prev, viewport: { ...prev.viewport, zoom: Math.max(0.08, prev.viewport.zoom / 1.15) } }), false);
          break;
        case 'canvas-opacity-up':
          applyOpacity(opacity + 0.1);
          break;
        case 'canvas-opacity-down':
          applyOpacity(opacity - 0.1);
          break;
        case 'canvas-group':
          groupSelection();
          break;
        case 'canvas-ungroup':
          ungroupSelection();
          break;
        case 'canvas-add-note':
          addStickyNote();
          break;
        case 'canvas-toggle-markup':
          if (selectedIds.length === 1) {
            setMarkupItemId((cur) => (cur === selectedIds[0] ? null : selectedIds[0]));
          }
          break;
        case 'canvas-bring-forward':
          commitState((prev) => ({
            ...prev,
            items: prev.items.map((it) => (selectedIds.includes(it.id) ? { ...it, zIndex: it.zIndex + 1 } : it)),
          }));
          break;
        case 'canvas-send-backward':
          commitState((prev) => ({
            ...prev,
            items: prev.items.map((it) => (selectedIds.includes(it.id) ? { ...it, zIndex: Math.max(1, it.zIndex - 1) } : it)),
          }));
          break;
        case 'canvas-toggle-grayscale':
          commitState((prev) => ({
            ...prev,
            items: prev.items.map((it) => (selectedIds.includes(it.id) ? { ...it, grayscale: !it.grayscale } : it)),
          }));
          break;
        case 'canvas-flip-x':
          commitState((prev) => ({
            ...prev,
            items: prev.items.map((it) => (selectedIds.includes(it.id) ? { ...it, flipX: !it.flipX } : it)),
          }));
          break;
        case 'canvas-toggle-lock':
          commitState((prev) => ({
            ...prev,
            items: prev.items.map((it) => (selectedIds.includes(it.id) ? { ...it, locked: !it.locked } : it)),
          }));
          break;
        case 'canvas-optimal-pack':
          commitState((prev) => ({ ...prev, items: computeOptimalPack(prev.items) }));
          break;
        case 'canvas-toggle-morph':
          if (mode === 'morphed' && onExitMorphed) onExitMorphed();
          break;
        case 'canvas-open-mini':
          void canvasNative.openMiniWindow(activeBoardId);
          break;
        default:
          break;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [
    shortcuts,
    selectedIds,
    activeBoardId,
    opacity,
    pinMode,
    mode,
    onExitMorphed,
    commitState,
    applyOpacity,
    toggleClickThrough,
    fitView,
    groupSelection,
    ungroupSelection,
    addStickyNote,
  ]);

  // Smooth wheel zoom toward mouse cursor
  const handleWheel = (e: React.WheelEvent) => {
    const el = canvasRef.current;
    if (!el) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const vp = boardRef.current.viewport;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.max(0.08, Math.min(8, vp.zoom * factor));
    const worldX = (mx - vp.x) / vp.zoom;
    const worldY = (my - vp.y) / vp.zoom;
    commitState(
      (prev) => ({
        ...prev,
        viewport: {
          zoom: nextZoom,
          x: mx - worldX * nextZoom,
          y: my - worldY * nextZoom,
        },
      }),
      false,
    );
  };

  // Right-click drag anywhere moves the OS window; short right-click opens context menu.
  // Middle-click or Space+left-click pans the canvas. Plain left-drag on background marquee-selects.
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setCtxMenu(null);
    if (e.button === 2) {
      e.preventDefault();
      // In full-screen multi-monitor Overlay Mode, disable right-click OS window dragging.
      if (overlayOnly) {
        setCtxMenu({ x: e.clientX, y: e.clientY, itemId: null });
        return;
      }
      const startScreenX = e.screenX;
      const startScreenY = e.screenY;
      let moved = false;
      let basePos: [number, number] | null = null;
      const initPosPromise = canvasNative.getWindowPos(windowLabel).then((p) => {
        basePos = p;
      }).catch(() => {});

      const onMove = (me: PointerEvent) => {
        const dx = me.screenX - startScreenX;
        const dy = me.screenY - startScreenY;
        if (!moved && Math.hypot(dx, dy) > 5) moved = true;
        if (moved && basePos) {
          void canvasNative.setWindowPos(windowLabel, basePos[0] + dx, basePos[1] + dy);
        }
      };
      const onUp = (ue: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (!moved) {
          void initPosPromise;
          setCtxMenu({ x: ue.clientX, y: ue.clientY, itemId: null });
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      e.preventDefault();
      const sx = e.clientX;
      const sy = e.clientY;
      const origX = boardRef.current.viewport.x;
      const origY = boardRef.current.viewport.y;
      const onMove = (me: PointerEvent) => {
        commitState(
          (prev) => ({
            ...prev,
            viewport: { ...prev.viewport, x: origX + (me.clientX - sx), y: origY + (me.clientY - sy) },
          }),
          false,
        );
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (e.button === 0 && e.target === e.currentTarget) {
      setSelectedIds([]);
      setMarkupItemId(null);
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const onMove = (me: PointerEvent) => {
        const cx = me.clientX - rect.left;
        const cy = me.clientY - rect.top;
        setMarquee({
          x: Math.min(sx, cx),
          y: Math.min(sy, cy),
          w: Math.abs(cx - sx),
          h: Math.abs(cy - sy),
        });
      };
      const onUp = (ue: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        const cx = ue.clientX - rect.left;
        const cy = ue.clientY - rect.top;
        const boxW = Math.abs(cx - sx);
        const boxH = Math.abs(cy - sy);
        if (boxW > 4 && boxH > 4) {
          const vp = boardRef.current.viewport;
          const wx = (Math.min(sx, cx) - vp.x) / vp.zoom;
          const wy = (Math.min(sy, cy) - vp.y) / vp.zoom;
          const ww = boxW / vp.zoom;
          const wh = boxH / vp.zoom;
          const hits = boardRef.current.items
            .filter(
              (it) =>
                !it.hidden &&
                it.x < wx + ww &&
                it.x + it.w > wx &&
                it.y < wy + wh &&
                it.y + it.h > wy,
            )
            .map((it) => it.id);
          setSelectedIds(hits);
        }
        setMarquee(null);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    }
  };

  // Dragging canvas items with snapping alignment guides (Alt+Drag links relations)
  const handleItemPointerDown = (e: React.PointerEvent, item: CanvasItem) => {
    if (e.button !== 0 || markupItemId === item.id) return;
    if (e.altKey) {
      const selEntryIds = selectedIds.includes(item.id)
        ? boardRef.current.items.filter((it) => selectedIds.includes(it.id)).map((it) => it.entryId)
        : [item.entryId];
      startAltRelationDrag(e as React.PointerEvent<HTMLElement>, selEntryIds);
      return;
    }
    e.stopPropagation();
    const sel = e.shiftKey
      ? selectedIds.includes(item.id)
        ? selectedIds.filter((id) => id !== item.id)
        : [...selectedIds, item.id]
      : selectedIds.includes(item.id)
        ? selectedIds
        : [item.id];
    setSelectedIds(sel);
    if (item.locked || spaceDown) return;

    const sx = e.clientX;
    const sy = e.clientY;
    const vpZoom = boardRef.current.viewport.zoom;
    const starts = new Map(
      boardRef.current.items.filter((i) => sel.includes(i.id) && !i.locked).map((i) => [i.id, { x: i.x, y: i.y }]),
    );
    const selEntryIds = boardRef.current.items
      .filter((it) => sel.includes(it.id))
      .map((it) => it.entryId);
    const others = boardRef.current.items
      .filter((i) => !sel.includes(i.id) && !i.hidden)
      .map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h }));

    let altMode = false;
    let lastX = sx;
    let lastY = sy;

    const restoreStarts = () => {
      setSnapGuides([]);
      commitState(
        (prev) => ({
          ...prev,
          items: prev.items.map((it) => {
            const st = starts.get(it.id);
            return st ? { ...it, x: st.x, y: st.y } : it;
          }),
        }),
        false,
      );
    };

    const onKeyDownDrag = (ke: KeyboardEvent) => {
      if (ke.key === 'Alt' && !altMode) {
        altMode = true;
        restoreStarts();
        updateAltRelationDrag(selEntryIds, lastX, lastY);
      }
    };
    const onKeyUpDrag = (ke: KeyboardEvent) => {
      if (ke.key === 'Alt' && altMode) {
        altMode = false;
        endAltRelationDrag(false, lastX, lastY);
      }
    };

    const onMove = (me: PointerEvent) => {
      lastX = me.clientX;
      lastY = me.clientY;
      if (me.altKey) {
        if (!altMode) {
          altMode = true;
          restoreStarts();
        }
        updateAltRelationDrag(selEntryIds, me.clientX, me.clientY);
        return;
      }
      if (altMode) {
        altMode = false;
        endAltRelationDrag(false, me.clientX, me.clientY);
      }
      let dx = (me.clientX - sx) / vpZoom;
      let dy = (me.clientY - sy) / vpZoom;
      if (sel.length === 1) {
        const s0 = starts.get(item.id);
        if (s0) {
          const snap = computeSnapGuides({ x: s0.x + dx, y: s0.y + dy, w: item.w, h: item.h }, others, 8 / vpZoom);
          dx += snap.dx;
          dy += snap.dy;
          setSnapGuides(snap.guides);
        }
      } else {
        setSnapGuides([]);
      }
      commitState(
        (prev) => ({
          ...prev,
          items: prev.items.map((it) => {
            const st = starts.get(it.id);
            return st ? { ...it, x: st.x + dx, y: st.y + dy } : it;
          }),
        }),
        false,
      );
    };
    const onUp = (ue: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKeyDownDrag, true);
      window.removeEventListener('keyup', onKeyUpDrag, true);
      if (altMode || ue.altKey) {
        endAltRelationDrag(true, ue.clientX, ue.clientY);
      }
      setSnapGuides([]);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKeyDownDrag, true);
    window.addEventListener('keyup', onKeyUpDrag, true);
  };

  const handleStartResize = (e: React.PointerEvent, item: CanvasItem, corner: 'nw' | 'ne' | 'sw' | 'se') => {
    e.stopPropagation();
    if (item.locked) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const vpZoom = boardRef.current.viewport.zoom;
    const orig = { x: item.x, y: item.y, w: item.w, h: item.h };
    const ratio = orig.w / Math.max(1, orig.h);
    const onMove = (me: PointerEvent) => {
      const dx = (me.clientX - sx) / vpZoom;
      const dy = (me.clientY - sy) / vpZoom;
      let nx = orig.x;
      let ny = orig.y;
      let nw = orig.w;
      let nh = orig.h;
      if (corner.includes('e')) nw = Math.max(48, orig.w + dx);
      if (corner.includes('s')) nh = Math.max(48, orig.h + dy);
      if (corner.includes('w')) {
        nw = Math.max(48, orig.w - dx);
        nx = orig.x + (orig.w - nw);
      }
      if (corner.includes('n')) {
        nh = Math.max(48, orig.h - dy);
        ny = orig.y + (orig.h - nh);
      }
      if (!me.shiftKey) {
        nh = Math.max(48, nw / ratio);
      }
      commitState(
        (prev) => ({
          ...prev,
          items: prev.items.map((it) => (it.id === item.id ? { ...it, x: nx, y: ny, w: nw, h: nh } : it)),
        }),
        false,
      );
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleStartRotate = (e: React.PointerEvent, item: CanvasItem) => {
    e.stopPropagation();
    const el = canvasRef.current;
    if (!el || item.locked) return;
    const rect = el.getBoundingClientRect();
    const vp = boardRef.current.viewport;
    const cx = rect.left + vp.x + (item.x + item.w / 2) * vp.zoom;
    const cy = rect.top + vp.y + (item.y + item.h / 2) * vp.zoom;
    const onMove = (me: PointerEvent) => {
      let deg = (Math.atan2(me.clientY - cy, me.clientX - cx) * 180) / Math.PI + 90;
      if (me.shiftKey) deg = Math.round(deg / 15) * 15;
      commitState(
        (prev) => ({
          ...prev,
          items: prev.items.map((it) => (it.id === item.id ? { ...it, rotation: deg } : it)),
        }),
        false,
      );
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const visibleItems = overlayOnly && overlaySelectedOnly && selectedIds.length > 0
    ? boardState.items.filter((i) => selectedIds.includes(i.id))
    : boardState.items;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const rawId = e.dataTransfer.getData('application/vvault-entry-id');
    if (!rawId) return;
    const eid = Number(rawId);
    if (!Number.isFinite(eid) || eid <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const vp = boardRef.current.viewport;
    const wx = (e.clientX - rect.left - vp.x) / vp.zoom - 140;
    const wy = (e.clientY - rect.top - vp.y) / vp.zoom - 120;
    void addEntriesToBoard([eid], { x: wx, y: wy });
  };

  const handleMinimize = () => {
    if (isTauriRuntime()) void getCurrentWindow().minimize();
  };

  const handleClose = () => {
    if (mode === 'morphed' && onExitMorphed) {
      onExitMorphed();
      return;
    }
    if (isTauriRuntime()) void getCurrentWindow().close();
  };

  const ctxItem = ctxMenu?.itemId ? boardState.items.find((i) => i.id === ctxMenu.itemId) : null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        backgroundColor: overlayOnly ? 'transparent' : '#0f1218',
        backgroundImage: overlayOnly
          ? 'none'
          : 'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
        backgroundSize: overlayOnly ? undefined : '24px 24px',
        userSelect: 'none',
      }}
    >
      <CanvasTitleBar
        mode={mode}
        boards={boards}
        activeBoardId={activeBoardId}
        onSelectBoard={(id) => void loadBoard(id)}
        onCreateBoard={() => void createBoard()}
        drawerOpen={drawerOpen && !overlayOnly}
        onToggleDrawer={() => setDrawerOpen((v) => !v)}
        opacity={opacity}
        onOpacityChange={applyOpacity}
        pinMode={pinMode}
        pinTargetTitle={pinTargetTitle}
        onSetPinOff={() => {
          setPinMode('off');
          setPinTargetTitle(null);
          void canvasNative.setAlwaysOnTop(windowLabel, false);
          void canvasNative.setPinTarget(windowLabel, null);
        }}
        onSetAlwaysOnTop={() => {
          setPinMode('top');
          setPinTargetTitle(null);
          void canvasNative.setAlwaysOnTop(windowLabel, true);
        }}
        onSetPinWindow={(win: OpenOsWindowInfo) => {
          setPinMode('window');
          setPinTargetTitle(win.title);
          void canvasNative.setPinTarget(windowLabel, win.hwnd);
        }}
        overlayOnly={overlayOnly}
        overlaySelectedOnly={overlaySelectedOnly}
        onToggleOverlayOnly={() => setOverlayOnly((v) => !v)}
        onToggleOverlaySelectedOnly={() => setOverlaySelectedOnly((v) => !v)}
        clickThrough={clickThrough}
        onToggleClickThrough={toggleClickThrough}
        onExitMorphed={onExitMorphed}
        onPopOutMini={() => void canvasNative.openMiniWindow(activeBoardId)}
        onMinimize={handleMinimize}
        onClose={handleClose}
      />

      <CanvasDrawer
        open={drawerOpen && !overlayOnly}
        boards={boards}
        activeBoardId={activeBoardId}
        boardState={boardState}
        selectedItemIds={selectedIds}
        onSelectBoard={(id) => void loadBoard(id)}
        onCreateBoard={() => void createBoard()}
        onAddEntry={(eid) => void addEntriesToBoard([eid])}
        onFocusLayer={(kind, id) => {
          setSelectedIds([id]);
          if (kind === 'item') {
            const it = boardRef.current.items.find((i) => i.id === id);
            const el = canvasRef.current;
            if (it && el) {
              const z = boardRef.current.viewport.zoom;
              commitState(
                (prev) => ({
                  ...prev,
                  viewport: {
                    ...prev.viewport,
                    x: el.clientWidth / 2 - (it.x + it.w / 2) * z,
                    y: el.clientHeight / 2 - (it.y + it.h / 2) * z,
                  },
                }),
                false,
              );
            }
          }
        }}
        onMoveLayer={(kind, id, dir) => {
          const delta = dir === 'up' ? 1 : -1;
          commitState((prev) => ({
            ...prev,
            items: kind === 'item' ? prev.items.map((x) => (x.id === id ? { ...x, zIndex: Math.max(1, x.zIndex + delta) } : x)) : prev.items,
            groups: kind === 'group' ? prev.groups.map((x) => (x.id === id ? { ...x, zIndex: Math.max(0, x.zIndex + delta) } : x)) : prev.groups,
            notes: kind === 'note' ? prev.notes.map((x) => (x.id === id ? { ...x, zIndex: Math.max(1, x.zIndex + delta) } : x)) : prev.notes,
          }));
        }}
        onToggleLayerProp={(kind, id, prop) => {
          commitState((prev) => ({
            ...prev,
            items: kind === 'item' ? prev.items.map((x) => (x.id === id ? { ...x, [prop]: !x[prop] } : x)) : prev.items,
            groups: kind === 'group' ? prev.groups.map((x) => (x.id === id ? { ...x, [prop]: !x[prop] } : x)) : prev.groups,
            notes: kind === 'note' ? prev.notes.map((x) => (x.id === id ? { ...x, [prop]: !x[prop] } : x)) : prev.notes,
          }));
        }}
      />

      <div
        ref={canvasRef}
        onWheel={handleWheel}
        onPointerDown={handleCanvasPointerDown}
        onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        style={{
          position: 'absolute',
          inset: 0,
          left: drawerOpen && !overlayOnly ? 268 : 0,
          cursor: spaceDown ? 'grab' : 'default',
        }}
      >
        <div
          style={{
            position: 'absolute',
            transformOrigin: '0 0',
            transform: `translate3d(${boardState.viewport.x}px, ${boardState.viewport.y}px, 0) scale(${boardState.viewport.zoom})`,
          }}
        >
          {/* Groups */}
          {!overlayOnly &&
            boardState.groups
              .filter((g) => !g.hidden)
              .map((g) => (
                <div
                  key={g.id}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || g.locked) return;
                    e.stopPropagation();
                    const sx = e.clientX;
                    const sy = e.clientY;
                    const vpZoom = boardRef.current.viewport.zoom;
                    const orig = { x: g.x, y: g.y };
                    const childStarts = new Map(
                      boardRef.current.items.filter((it) => it.groupId === g.id).map((it) => [it.id, { x: it.x, y: it.y }]),
                    );
                    const onMove = (me: PointerEvent) => {
                      const dx = (me.clientX - sx) / vpZoom;
                      const dy = (me.clientY - sy) / vpZoom;
                      commitState(
                        (prev) => ({
                          ...prev,
                          groups: prev.groups.map((grp) => (grp.id === g.id ? { ...grp, x: orig.x + dx, y: orig.y + dy } : grp)),
                          items: prev.items.map((it) => {
                            const st = childStarts.get(it.id);
                            return st ? { ...it, x: st.x + dx, y: st.y + dy } : it;
                          }),
                        }),
                        false,
                      );
                    };
                    const onUp = () => {
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', onUp);
                    };
                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                  }}
                  style={{
                    position: 'absolute',
                    left: g.x,
                    top: g.y,
                    width: g.w,
                    height: g.collapsed ? 28 : g.h,
                    zIndex: g.zIndex,
                    borderRadius: 8,
                    border: `1.5px dashed ${g.color}`,
                    backgroundColor: `${g.color}14`,
                  }}
                >
                  <div style={{ padding: '4px 8px', fontSize: 11, fontWeight: 700, color: g.color, cursor: 'grab' }}>
                    {g.name}
                  </div>
                </div>
              ))}

          {/* Alignment snap guides */}
          {snapGuides.map((guide, idx) =>
            guide.axis === 'x' ? (
              <div
                key={`gx-${idx}`}
                style={{ position: 'absolute', left: guide.pos, top: -4000, width: 1, height: 8000, backgroundColor: '#38bdf8', pointerEvents: 'none', zIndex: 999 }}
              />
            ) : (
              <div
                key={`gy-${idx}`}
                style={{ position: 'absolute', left: -4000, top: guide.pos, width: 8000, height: 1, backgroundColor: '#38bdf8', pointerEvents: 'none', zIndex: 999 }}
              />
            ),
          )}

          {/* Live vault relation connectors */}
          {showRelations && boardEdges.length > 0 && (
            <svg
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: 1,
                height: 1,
                overflow: 'visible',
                pointerEvents: 'none',
                zIndex: 0,
              }}
            >
              <defs>
                <marker id="cv-arrow-seq" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={RELATION_TYPES.sequence.color} />
                </marker>
                <marker id="cv-arrow-src" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={RELATION_TYPES.source_variant.color} />
                </marker>
              </defs>
              {boardEdges.map((edge) => {
                const fromItem = boardState.items.find((it) => !it.hidden && it.entryId === edge.fromEntryId);
                const toItem = boardState.items.find((it) => !it.hidden && it.entryId === edge.toEntryId);
                if (!fromItem || !toItem) return null;
                const x1 = fromItem.x + fromItem.w / 2;
                const y1 = fromItem.y + fromItem.h / 2;
                const x2 = toItem.x + toItem.w / 2;
                const y2 = toItem.y + toItem.h / 2;
                const dx = Math.abs(x2 - x1);
                const ctrlOffset = Math.max(40, Math.min(180, dx * 0.45));
                const d =
                  edge.kind === 'reference'
                    ? `M ${x1} ${y1} C ${x1 + ctrlOffset * 0.4} ${y1 - 45}, ${x2 - ctrlOffset * 0.4} ${y2 + 45}, ${x2} ${y2}`
                    : `M ${x1} ${y1} L ${x2} ${y2}`;
                const meta = RELATION_TYPES[edge.kind];
                return (
                  <path
                    key={`${edge.id}-${edge.fromEntryId}-${edge.toEntryId}`}
                    d={d}
                    fill="none"
                    stroke={meta.color}
                    strokeWidth={edge.kind === 'sequence' ? 2.2 : 1.7}
                    strokeDasharray={meta.strokeDasharray}
                    strokeOpacity={0.85}
                    markerEnd={
                      edge.kind === 'sequence'
                        ? 'url(#cv-arrow-seq)'
                        : edge.kind === 'source_variant'
                          ? 'url(#cv-arrow-src)'
                          : undefined
                    }
                  />
                );
              })}
            </svg>
          )}

          {/* Assets */}
          {visibleItems.map((item) => {
            const meta = entryMeta[item.entryId] ?? { title: `Asset #${item.entryId}`, ext: 'png', w: 0, h: 0 };
            return (
              <CanvasItemNode
                key={item.id}
                item={item}
                ext={meta.ext}
                title={meta.title}
                zoom={boardState.viewport.zoom}
                forceFullRes={fullResIds.has(item.id)}
                selected={selectedIds.includes(item.id)}
                markupActive={markupItemId === item.id}
                markupTool={markupTool}
                markupColor={markupColor}
                onMarkupToolChange={setMarkupTool}
                onMarkupColorChange={setMarkupColor}
                onPointerDownItem={handleItemPointerDown}
                onStartResize={handleStartResize}
                onStartRotate={handleStartRotate}
                onContextMenuItem={(e, it) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!selectedIds.includes(it.id)) setSelectedIds([it.id]);
                  setCtxMenu({ x: e.clientX, y: e.clientY, itemId: it.id });
                }}
              />
            );
          })}

          {/* Sticky notes */}
          {!overlayOnly &&
            boardState.notes
              .filter((n) => !n.hidden)
              .map((note) => (
                <div
                  key={note.id}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || editingNoteId === note.id || note.locked) return;
                    e.stopPropagation();
                    setSelectedIds([note.id]);
                    const sx = e.clientX;
                    const sy = e.clientY;
                    const vpZoom = boardRef.current.viewport.zoom;
                    const orig = { x: note.x, y: note.y };
                    const onMove = (me: PointerEvent) => {
                      const dx = (me.clientX - sx) / vpZoom;
                      const dy = (me.clientY - sy) / vpZoom;
                      commitState(
                        (prev) => ({
                          ...prev,
                          notes: prev.notes.map((n) => (n.id === note.id ? { ...n, x: orig.x + dx, y: orig.y + dy } : n)),
                        }),
                        false,
                      );
                    };
                    const onUp = () => {
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', onUp);
                    };
                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingNoteId(note.id);
                  }}
                  style={{
                    position: 'absolute',
                    left: note.x,
                    top: note.y,
                    width: note.w,
                    minHeight: note.h,
                    zIndex: note.zIndex,
                    padding: 10,
                    boxSizing: 'border-box',
                    borderRadius: 6,
                    backgroundColor: note.color,
                    color: '#0f172a',
                    boxShadow: selectedIds.includes(note.id) ? '0 0 0 2px #479ef5, 0 10px 24px rgba(0,0,0,0.4)' : '0 8px 18px rgba(0,0,0,0.32)',
                    cursor: editingNoteId === note.id ? 'text' : 'grab',
                  }}
                >
                  {editingNoteId === note.id ? (
                    <textarea
                      autoFocus
                      value={note.text}
                      onChange={(e) =>
                        commitState(
                          (prev) => ({
                            ...prev,
                            notes: prev.notes.map((n) => (n.id === note.id ? { ...n, text: e.target.value } : n)),
                          }),
                          false,
                        )
                      }
                      onBlur={() => setEditingNoteId(null)}
                      style={{
                        width: '100%',
                        minHeight: note.h - 20,
                        border: 'none',
                        outline: 'none',
                        resize: 'none',
                        background: 'transparent',
                        color: '#0f172a',
                        fontSize: 12.5,
                        fontFamily: 'inherit',
                      }}
                    />
                  ) : (
                    <div style={{ fontSize: 12.5, lineHeight: 1.4, whiteSpace: 'pre-wrap' }}>
                      {note.text}
                    </div>
                  )}
                </div>
              ))}
        </div>

        {/* Marquee selection box */}
        {marquee && (
          <div
            style={{
              position: 'absolute',
              left: marquee.x,
              top: marquee.y,
              width: marquee.w,
              height: marquee.h,
              border: '1px solid #479ef5',
              backgroundColor: 'rgba(71, 158, 245, 0.16)',
              pointerEvents: 'none',
            }}
          />
        )}

        {/* Empty state hint */}
        {!overlayOnly && boardState.items.length === 0 && boardState.notes.length === 0 && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              color: '#64748b',
              gap: 6,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 600, color: '#cbd5e1' }}>
              Reference Canvas
            </div>
            <div style={{ fontSize: 12 }}>
              Drag assets from the left drawer (Tab) or right-click to add a note. Right-click drag anywhere to move window.
            </div>
          </div>
        )}
      </div>

      {/* Floating Show Relations toggle pill */}
      {!overlayOnly && (
        <button
          type="button"
          onClick={() => setShowRelations((v) => !v)}
          style={{
            position: 'fixed',
            top: 46,
            right: 14,
            zIndex: 115,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            height: 28,
            paddingInline: 10,
            borderRadius: 999,
            border: showRelations
              ? '1px solid rgba(99, 102, 241, 0.7)'
              : '1px solid rgba(255,255,255,0.14)',
            backgroundColor: showRelations
              ? 'rgba(99, 102, 241, 0.22)'
              : 'rgba(18, 22, 30, 0.88)',
            color: showRelations ? '#e0e7ff' : '#cbd5e1',
            fontSize: 11.5,
            fontWeight: 600,
            cursor: 'pointer',
            backdropFilter: 'blur(12px)',
          }}
          title="Toggle live vault Relations connectors (Alt+Drag cards to link)"
        >
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: 999,
              backgroundColor: showRelations ? '#10b981' : '#64748b',
            }}
          />
          <span>Show Relations: {showRelations ? 'ON' : 'OFF'}</span>
          {showRelations && boardEdges.length > 0 && (
            <span style={{ opacity: 0.72, fontSize: 10.5 }}>({boardEdges.length})</span>
          )}
        </button>
      )}

      <RelationDropPopover
        open={relDrop !== null}
        x={relDrop?.x ?? 0}
        y={relDrop?.y ?? 0}
        sourceIds={relDrop?.sourceIds ?? []}
        targetId={relDrop?.targetId ?? 0}
        targetLabel={
          relDrop ? entryMeta[relDrop.targetId]?.title ?? `Asset #${relDrop.targetId}` : ''
        }
        onSelect={(kind) => {
          if (relDrop) {
            void applyCanvasRelation(kind, relDrop.sourceIds, relDrop.targetId);
          }
          setRelDrop(null);
        }}
        onClose={() => setRelDrop(null)}
      />

      {/* Context Menu */}
      {ctxMenu && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            left: Math.min(window.innerWidth - 200, ctxMenu.x),
            top: Math.min(window.innerHeight - 280, ctxMenu.y),
            width: 190,
            padding: 4,
            borderRadius: 8,
            backgroundColor: 'rgba(18, 22, 30, 0.96)',
            border: '1px solid rgba(255,255,255,0.16)',
            boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
            zIndex: 140,
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
          }}
        >
          {(ctxItem
            ? [
                [markupItemId === ctxItem.id ? 'Exit Markup' : 'Markup / Annotate (M)', () => setMarkupItemId((c) => (c === ctxItem.id ? null : ctxItem.id))],
                [ctxItem.grayscale ? 'Restore Color (G)' : 'Grayscale (G)', () => commitState((p) => ({ ...p, items: p.items.map((i) => (selectedIds.includes(i.id) ? { ...i, grayscale: !i.grayscale } : i)) }))],
                ['Flip Horizontal (H)', () => commitState((p) => ({ ...p, items: p.items.map((i) => (selectedIds.includes(i.id) ? { ...i, flipX: !i.flipX } : i)) }))],
                [ctxItem.locked ? 'Unlock (L)' : 'Lock (L)', () => commitState((p) => ({ ...p, items: p.items.map((i) => (selectedIds.includes(i.id) ? { ...i, locked: !i.locked } : i)) }))],
                [fullResIds.has(ctxItem.id) ? 'Use Fast Thumbnail' : 'Load Full Res', () => {
                  setFullResIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(ctxItem.id)) next.delete(ctxItem.id);
                    else next.add(ctxItem.id);
                    return next;
                  });
                }],
                ['Bring to Front (])', () => {
                  const maxZ = Math.max(1, ...boardRef.current.items.map((i) => i.zIndex));
                  commitState((p) => ({ ...p, items: p.items.map((i) => (i.id === ctxItem.id ? { ...i, zIndex: maxZ + 1 } : i)) }));
                }],
                ['Send to Back ([)', () => commitState((p) => ({ ...p, items: p.items.map((i) => (i.id === ctxItem.id ? { ...i, zIndex: 1 } : i)) }))],
                ['Group Selected (Ctrl+G)', groupSelection],
                ['Chain Left-to-Right as Sequence', () => void chainSelectionLeftToRight()],
                ['Ungroup (Ctrl+Shift+G)', ungroupSelection],
                ['Open in Lightbox', () => openLightbox(ctxItem.entryId)],
                ['Reveal in Explorer', () => void vaultTransport.revealInOs(ctxItem.entryId)],
                ['Remove from Canvas', () => {
                  commitState((p) => ({ ...p, items: p.items.filter((i) => !selectedIds.includes(i.id)) }));
                  if (activeBoardId) {
                    void vaultTransport.dispatch('canvas.remove_entries', {
                      board_id: activeBoardId,
                      entry_ids: [ctxItem.entryId],
                    }).catch(() => {});
                  }
                  setSelectedIds([]);
                }],
              ]
            : [
                ['Add Sticky Note (N)', addStickyNote],
                ['Optimal Pack (Ctrl+Shift+P)', () => commitState((p) => ({ ...p, items: computeOptimalPack(p.items) }))],
                ['Fit All in View (F)', fitView],
                ['Reset Zoom (0)', () => commitState((p) => ({ ...p, viewport: { ...p.viewport, zoom: 1 } }), false)],
                ['Toggle Drawer (Tab)', () => setDrawerOpen((v) => !v)],
                ['Toggle Overlay-Only', () => setOverlayOnly((v) => !v)],
                ['New Board', () => void createBoard()],
              ]
          ).map(([label, fn]) => (
            <button
              key={String(label)}
              type="button"
              onClick={() => {
                setCtxMenu(null);
                (fn as () => void)();
              }}
              style={{
                textAlign: 'left',
                padding: '6px 9px',
                borderRadius: 5,
                border: 'none',
                backgroundColor: 'transparent',
                color: label === 'Remove from Canvas' ? '#fca5a5' : '#e2e8f0',
                fontSize: 11.5,
                cursor: 'pointer',
              }}
            >
              {String(label)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
