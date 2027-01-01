/**
 * Lightweight Alt+Drag pointer session for linking Gallery cards (Option 3)
 * without interfering with normal folder/OS drag-and-drop.
 */
export interface RelationDragSession {
  sourceIds: number[];
  startX: number;
  startY: number;
  active: boolean;
  hoveredTargetId: number | null;
}

type Listener = (session: RelationDragSession | null, clientX: number, clientY: number) => void;

export interface RelationDropEvent {
  sourceIds: number[];
  targetId: number;
  x: number;
  y: number;
}

type DropListener = (evt: RelationDropEvent) => void;

let current: RelationDragSession | null = null;
const moveListeners = new Set<Listener>();
const dropListeners = new Set<DropListener>();
let ghostEl: HTMLDivElement | null = null;

function ensureGhost(count: number): HTMLDivElement {
  if (!ghostEl) {
    ghostEl = document.createElement('div');
    ghostEl.setAttribute('data-relation-drag-ghost', 'true');
    Object.assign(ghostEl.style, {
      position: 'fixed',
      pointerEvents: 'none',
      zIndex: '980',
      padding: '5px 10px',
      borderRadius: '999px',
      background: 'rgba(15, 23, 42, 0.92)',
      border: '1px solid rgba(99, 102, 241, 0.75)',
      color: '#f8fafc',
      fontSize: '11.5px',
      fontWeight: '600',
      fontFamily: 'Inter, system-ui, sans-serif',
      boxShadow: '0 10px 26px rgba(0, 0, 0, 0.45)',
      transform: 'translate(14px, 14px)',
      whiteSpace: 'nowrap',
    });
    document.body.appendChild(ghostEl);
  }
  ghostEl.textContent = `Alt · Link ${count} asset${count === 1 ? '' : 's'}`;
  return ghostEl;
}

function removeGhost() {
  if (ghostEl) {
    ghostEl.remove();
    ghostEl = null;
  }
}

function emitMove(x: number, y: number) {
  moveListeners.forEach((fn) => fn(current, x, y));
}

export function subscribeRelationDrag(fn: Listener): () => void {
  moveListeners.add(fn);
  return () => moveListeners.delete(fn);
}

export function subscribeRelationDrop(fn: DropListener): () => void {
  dropListeners.add(fn);
  return () => dropListeners.delete(fn);
}

export function updateAltRelationDrag(
  sourceIds: number[],
  clientX: number,
  clientY: number,
): void {
  const uniqueSources = Array.from(new Set(sourceIds));
  if (uniqueSources.length === 0) return;
  const g = ensureGhost(uniqueSources.length);
  g.style.left = `${clientX}px`;
  g.style.top = `${clientY}px`;

  const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
  const cardEl = el?.closest('[data-entry-id]') as HTMLElement | null;
  const rawId = cardEl?.getAttribute('data-entry-id');
  const parsedId = rawId ? Number.parseInt(rawId, 10) : NaN;
  const validTarget =
    Number.isFinite(parsedId) && !uniqueSources.includes(parsedId) ? parsedId : null;

  current = {
    sourceIds: uniqueSources,
    startX: current?.startX ?? clientX,
    startY: current?.startY ?? clientY,
    active: true,
    hoveredTargetId: validTarget,
  };
  emitMove(clientX, clientY);
}

export function endAltRelationDrag(
  commit: boolean,
  clientX: number,
  clientY: number,
): boolean {
  removeGhost();
  const ended = current;
  current = null;
  emitMove(clientX, clientY);
  if (commit && ended && ended.active && ended.hoveredTargetId !== null) {
    const evt: RelationDropEvent = {
      sourceIds: ended.sourceIds,
      targetId: ended.hoveredTargetId,
      x: clientX,
      y: clientY,
    };
    dropListeners.forEach((fn) => fn(evt));
    return true;
  }
  return false;
}

export function startAltRelationDrag(
  e: React.PointerEvent<HTMLElement>,
  sourceIds: number[],
): void {
  if (e.button !== 0 || !e.altKey || sourceIds.length === 0) return;
  e.preventDefault();
  e.stopPropagation();

  const startX = e.clientX;
  const startY = e.clientY;
  current = {
    sourceIds: Array.from(new Set(sourceIds)),
    startX,
    startY,
    active: false,
    hoveredTargetId: null,
  };

  const onMove = (ev: PointerEvent) => {
    if (!current) return;
    const dist = Math.hypot(ev.clientX - current.startX, ev.clientY - current.startY);
    if (!current.active && dist >= 5) {
      current.active = true;
    }
    if (!current.active) return;

    const g = ensureGhost(current.sourceIds.length);
    g.style.left = `${ev.clientX}px`;
    g.style.top = `${ev.clientY}px`;

    const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    const cardEl = el?.closest('[data-entry-id]') as HTMLElement | null;
    const rawId = cardEl?.getAttribute('data-entry-id');
    const parsedId = rawId ? Number.parseInt(rawId, 10) : NaN;
    const validTarget =
      Number.isFinite(parsedId) && !current.sourceIds.includes(parsedId) ? parsedId : null;
    current = { ...current, hoveredTargetId: validTarget };
    emitMove(ev.clientX, ev.clientY);
  };

  const finish = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', finish, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', onKey, true);
    removeGhost();
    const ended = current;
    current = null;
    emitMove(ev.clientX, ev.clientY);
    if (ended && ended.active && ended.hoveredTargetId !== null) {
      const evt: RelationDropEvent = {
        sourceIds: ended.sourceIds,
        targetId: ended.hoveredTargetId,
        x: ev.clientX,
        y: ev.clientY,
      };
      dropListeners.forEach((fn) => fn(evt));
    }
  };

  const cancel = () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', finish, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', onKey, true);
    removeGhost();
    current = null;
    emitMove(0, 0);
  };

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      cancel();
    }
  };

  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', finish, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', onKey, true);
}
