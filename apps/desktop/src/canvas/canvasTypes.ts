export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasItem {
  id: string;
  entryId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  zIndex: number;
  grayscale?: boolean;
  flipX?: boolean;
  locked?: boolean;
  hidden?: boolean;
  groupId?: string | null;
}

export interface CanvasGroup {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
  zIndex: number;
  collapsed?: boolean;
  locked?: boolean;
  hidden?: boolean;
}

export interface CanvasStickyNote {
  id: string;
  text: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
  zIndex: number;
  locked?: boolean;
  hidden?: boolean;
}

export interface CanvasBoardState {
  version: number;
  viewport: CanvasViewport;
  items: CanvasItem[];
  groups: CanvasGroup[];
  notes: CanvasStickyNote[];
}

export interface CanvasBoardSummary {
  id: string;
  folder_id: string | null;
  name: string;
  item_count: number;
  updated_at: string;
}

export interface CanvasBoardRecord {
  id: string;
  folder_id: string | null;
  name: string;
  board_json: CanvasBoardState;
  updated_at: string;
  entry_ids: number[];
}

export const EMPTY_BOARD_STATE: CanvasBoardState = {
  version: 1,
  viewport: { x: 80, y: 80, zoom: 1 },
  items: [],
  groups: [],
  notes: [],
};

export function parseBoardState(raw: unknown): CanvasBoardState {
  if (!raw || typeof raw !== 'object') {
    return { ...EMPTY_BOARD_STATE, viewport: { ...EMPTY_BOARD_STATE.viewport }, items: [], groups: [], notes: [] };
  }
  const obj = raw as Partial<CanvasBoardState>;
  const vp = obj.viewport;
  return {
    version: 1,
    viewport: {
      x: Number.isFinite(vp?.x) ? Number(vp?.x) : 80,
      y: Number.isFinite(vp?.y) ? Number(vp?.y) : 80,
      zoom: Number.isFinite(vp?.zoom) ? Math.max(0.08, Math.min(8, Number(vp?.zoom))) : 1,
    },
    items: Array.isArray(obj.items) ? obj.items : [],
    groups: Array.isArray(obj.groups) ? obj.groups : [],
    notes: Array.isArray(obj.notes) ? obj.notes : [],
  };
}
