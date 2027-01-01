import { create } from 'zustand';
import type { ActiveViewKind } from '../store/vaultStore';
import { vaultTransport } from '../transport';
import { applyDrop } from './dropActions';
import { useTrashFxStore } from '../components/trash/trashFxStore';
import { endAltRelationDrag, updateAltRelationDrag } from '../relations/relationDrag';

export type DropPayload =
  | { kind: 'entries'; ids: number[]; thumbUrl?: string; title?: string }
  | { kind: 'folder'; id: string; ids?: string[]; title: string }
  | { kind: 'library'; id: ActiveViewKind; title: string }
  | { kind: 'tags'; ids: number[]; title: string }
  | { kind: 'trash'; entryIds: number[]; folderIds: string[]; title: string };

type DropTargetKind =
  | 'folder'
  | 'folder-root'
  | 'library'
  | 'gallery'
  | 'tag-group'
  | 'trash-incinerator'
  | 'trash-policy'
  | 'canvas-board';

export interface DropTarget {
  kind: DropTargetKind;
  id: string;
  /** Present for folder targets so dragging above/below can preserve the target's parent. */
  parentId?: string | null;
  position?: 'above' | 'on' | 'below';
}

interface ExternalDragState {
  active: boolean;
  paths: string[];
  x: number;
  y: number;
  target: DropTarget | null;
}

interface DndState {
  drag: {
    payload: DropPayload;
    x: number;
    y: number;
    target: DropTarget | null;
    startX: number;
    startY: number;
  } | null;
  external: ExternalDragState | null;
  outboundEntries: number[] | null;
  beginDrag: (
    payload: DropPayload,
    x: number,
    y: number,
    target: DropTarget | null,
    startX?: number,
    startY?: number,
  ) => void;
  moveDrag: (x: number, y: number, target: DropTarget | null) => void;
  endDrag: () => void;
  beginExternal: (paths: string[], x: number, y: number, target: DropTarget | null) => void;
  moveExternal: (x: number, y: number, target: DropTarget | null) => void;
  endExternal: () => void;
  setOutboundEntries: (ids: number[] | null) => void;
}

export const useDndStore = create<DndState>((set) => ({
  drag: null,
  external: null,
  outboundEntries: null,
  beginDrag: (payload, x, y, target, startX, startY) =>
    set({
      drag: {
        payload,
        x,
        y,
        target,
        startX: startX ?? x,
        startY: startY ?? y,
      },
    }),
  moveDrag: (x, y, target) =>
    set((state) => (state.drag ? { drag: { ...state.drag, x, y, target } } : state)),
  endDrag: () => set({ drag: null }),
  beginExternal: (paths, x, y, target) =>
    set({ external: { active: true, paths, x, y, target } }),
  moveExternal: (x, y, target) =>
    set((state) => (state.external ? { external: { ...state.external, x, y, target } } : state)),
  endExternal: () => set({ external: null }),
  setOutboundEntries: (ids) => set({ outboundEntries: ids }),
}));

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function isCompatible(payload: DropPayload, target: DropTarget): boolean {
  if (payload.kind === 'trash') {
    if (target.kind === 'trash-incinerator' || target.kind === 'trash-policy' || target.kind === 'folder') {
      return true;
    }
    return target.kind === 'library' && target.id === 'all';
  }
  if (target.kind === 'trash-incinerator' || target.kind === 'trash-policy') return false;
  if (payload.kind === 'entries') {
    if (target.kind === 'folder' || target.kind === 'canvas-board') return true;
    if (target.kind === 'library') {
      return ['all', 'uncategorized', 'untagged', 'tags', 'trash'].includes(target.id);
    }
    return false;
  }
  if (payload.kind === 'folder') {
    if (target.kind === 'gallery' || target.kind === 'library') return false;
    return target.kind === 'folder' || target.kind === 'folder-root';
  }
  if (payload.kind === 'tags') {
    return target.kind === 'tag-group';
  }
  // Library views can be reordered by dragging one onto another.
  return target.kind === 'library' && target.id !== payload.id;
}

export function resolveDropTargetAt(
  x: number,
  y: number,
  payload: DropPayload | 'external',
): DropTarget | null {
  if (typeof document === 'undefined') return null;
  const element = document.elementFromPoint(x, y);
  const zone = element?.closest<HTMLElement>('[data-vvault-drop]');
  if (!zone) return null;

  const rawKind = zone.dataset.vvaultDrop as DropTargetKind | undefined;
  const id = zone.dataset.vvaultDropId ?? '';
  if (!rawKind || (!id && rawKind !== 'gallery' && rawKind !== 'folder-root')) return null;

  const target: DropTarget = {
    kind: rawKind,
    id,
    parentId: zone.dataset.vvaultDropParentId || null,
  };

  if (rawKind === 'folder') {
    if (payload !== 'external' && payload.kind === 'folder') {
      const rect = zone.getBoundingClientRect();
      const ratio = (y - rect.top) / Math.max(1, rect.height);
      target.position = ratio < 0.28 ? 'above' : ratio > 0.72 ? 'below' : 'on';
    } else {
      // Assets and external drops always target the whole folder row.
      target.position = 'on';
    }
  }

  if (payload === 'external') return target;
  return isCompatible(payload, target) ? target : null;
}

let lastDragEndedAt = 0;

export function consumeDragClickSuppression(): boolean {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return now - lastDragEndedAt < 180;
}

export function startPointerDrag(
  event: {
    button: number;
    clientX: number;
    clientY: number;
    altKey?: boolean;
    pointerId?: number;
    target?: EventTarget | null;
  },
  payload: DropPayload,
): void {
  if (!isTauriRuntime() || event.button !== 0) return;

  const startX = event.clientX;
  const startY = event.clientY;
  let lastX = startX;
  let lastY = startY;
  let altHeld = Boolean(event.altKey);
  type DragPhase = 'arming' | 'internal_drag' | 'outbound_os_drag' | 'done';
  let phase: DragPhase = 'arming';

  const cleanup = () => {
    if (phase === 'done') return;
    endAltRelationDrag(false, lastX, lastY);
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', onBlur);
    document.body.classList.remove('vvault-internal-dragging');
  };

  const handoffToOsDrag = () => {
    if (phase !== 'internal_drag' || payload.kind !== 'entries' || payload.ids.length === 0) {
      return;
    }
    phase = 'outbound_os_drag';
    const dnd = useDndStore.getState();
    // Synchronously mark outbound BEFORE startOsDrag so re-entering drops
    // never misclassify our own files as an external OS drop-in import.
    dnd.setOutboundEntries(payload.ids);
    cleanup();
    dnd.endDrag();
    lastDragEndedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    phase = 'done';
    void vaultTransport.startOsDrag(payload.ids).catch(() => {
      useDndStore.getState().setOutboundEntries(null);
    });
  };

  const cancelAll = () => {
    if (phase === 'done') return;
    cleanup();
    phase = 'done';
    useDndStore.getState().endDrag();
    lastDragEndedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  };

  const onMove = (ev: PointerEvent) => {
    lastX = ev.clientX;
    lastY = ev.clientY;
    altHeld = ev.altKey;
    if (phase === 'arming') {
      const moved = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (moved < 5) return;
      phase = 'internal_drag';
      document.body.classList.add('vvault-internal-dragging');
      useDndStore.getState().beginDrag(
        payload,
        ev.clientX,
        ev.clientY,
        resolveDropTargetAt(ev.clientX, ev.clientY, payload),
        startX,
        startY,
      );
      if (altHeld && payload.kind === 'entries' && payload.ids.length > 0) {
        updateAltRelationDrag(payload.ids, ev.clientX, ev.clientY);
      }
      return;
    }
    if (phase !== 'internal_drag') return;
    if (altHeld && payload.kind === 'entries' && payload.ids.length > 0) {
      updateAltRelationDrag(payload.ids, ev.clientX, ev.clientY);
      return;
    }
    endAltRelationDrag(false, ev.clientX, ev.clientY);
    // Hand off to native OS drag when dragging entries near the window edge.
    if (
      payload.kind === 'entries' &&
      payload.ids.length > 0 &&
      (ev.clientX <= 6 ||
        ev.clientY <= 6 ||
        ev.clientX >= window.innerWidth - 6 ||
        ev.clientY >= window.innerHeight - 6)
    ) {
      handoffToOsDrag();
      return;
    }
    useDndStore.getState().moveDrag(
      ev.clientX,
      ev.clientY,
      resolveDropTargetAt(ev.clientX, ev.clientY, payload),
    );
  };

  const finish = (ev: PointerEvent, cancelled: boolean) => {
    if (phase === 'done') return;
    const wasActive = phase === 'internal_drag';
    const commitRelDrop = !cancelled && wasActive && (altHeld || ev.altKey) && payload.kind === 'entries' && payload.ids.length > 0;
    const handledByRelation = commitRelDrop ? endAltRelationDrag(true, ev.clientX, ev.clientY) : false;
    cleanup();
    phase = 'done';
    if (!wasActive) return;
    const target = cancelled || commitRelDrop
      ? null
      : resolveDropTargetAt(ev.clientX, ev.clientY, payload);
    const dragSnapshot = useDndStore.getState().drag;
    useDndStore.getState().endDrag();
    lastDragEndedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (handledByRelation) return;
    if (target) {
      if (
        target.kind === 'library' &&
        target.id === 'trash' &&
        dragSnapshot?.payload.kind === 'entries' &&
        dragSnapshot.payload.ids.length > 0
      ) {
        useTrashFxStore.getState().triggerSuck({
          items: dragSnapshot.payload.ids.slice(0, 5).map((id) => ({
            id: String(id),
            src: vaultTransport.resolveThumbUrl(id),
          })),
          startPos: { x: dragSnapshot.startX, y: dragSnapshot.startY },
          targetPos: { x: ev.clientX, y: ev.clientY },
        });
      }
      applyDrop(payload, target);
    }
  };

  const onUp = (ev: PointerEvent) => finish(ev, false);
  const onCancel = (ev: PointerEvent) => finish(ev, true);
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && phase === 'internal_drag') {
      cancelAll();
      return;
    }
    if (ev.key === 'Alt') {
      altHeld = true;
      if (phase === 'internal_drag' && payload.kind === 'entries' && payload.ids.length > 0) {
        updateAltRelationDrag(payload.ids, lastX, lastY);
      }
    }
  };
  const onKeyUp = (ev: KeyboardEvent) => {
    if (ev.key === 'Alt') {
      altHeld = false;
      endAltRelationDrag(false, lastX, lastY);
    }
  };
  const onBlur = () => {
    // When the user presses Alt+Tab while actively dragging entries, hand off
    // to a native OS drag instead of aborting so files can drop straight into Explorer/apps.
    if (phase === 'internal_drag' && payload.kind === 'entries' && payload.ids.length > 0) {
      handoffToOsDrag();
      return;
    }
    cancelAll();
  };

  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', onBlur);
}
