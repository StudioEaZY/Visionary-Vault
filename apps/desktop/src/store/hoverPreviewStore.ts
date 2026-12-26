import { create } from 'zustand';
import type { EntryCardDto } from '../transport';

export interface HoverPreviewAnchorRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface HoverPreviewState {
  card: EntryCardDto | null;
  anchor: HoverPreviewAnchorRect | null;
  activeMediaId: number | null;
  openTimer: number | null;
  hideTimer: number | null;
  setActiveMediaId: (id: number | null) => void;
  scheduleOpen: (card: EntryCardDto, anchor: HoverPreviewAnchorRect, delayMs?: number) => void;
  cancelOpen: () => void;
  keepOpen: () => void;
  scheduleClose: (delayMs?: number) => void;
  closeNow: () => void;
}

export const useHoverPreviewStore = create<HoverPreviewState>((set, get) => ({
  card: null,
  anchor: null,
  activeMediaId: null,
  openTimer: null,
  hideTimer: null,

  setActiveMediaId: (id) => set({ activeMediaId: id }),

  scheduleOpen: (card, anchor, delayMs = 260) => {
    const st = get();
    if (st.hideTimer !== null) {
      window.clearTimeout(st.hideTimer);
    }
    if (st.card?.id === card.id && st.anchor) {
      set({ hideTimer: null, anchor });
      return;
    }
    if (st.openTimer !== null) {
      window.clearTimeout(st.openTimer);
    }
    const timer = window.setTimeout(() => {
      set({ card, anchor, openTimer: null, hideTimer: null });
    }, delayMs);
    set({ openTimer: timer, hideTimer: null });
  },

  cancelOpen: () => {
    const { openTimer } = get();
    if (openTimer !== null) {
      window.clearTimeout(openTimer);
      set({ openTimer: null });
    }
  },

  keepOpen: () => {
    const { hideTimer } = get();
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      set({ hideTimer: null });
    }
  },

  scheduleClose: (delayMs = 170) => {
    const st = get();
    if (st.openTimer !== null) {
      window.clearTimeout(st.openTimer);
    }
    if (st.hideTimer !== null) {
      window.clearTimeout(st.hideTimer);
    }
    const timer = window.setTimeout(() => {
      set({ card: null, anchor: null, openTimer: null, hideTimer: null });
    }, delayMs);
    set({ openTimer: null, hideTimer: timer });
  },

  closeNow: () => {
    const { openTimer, hideTimer } = get();
    if (openTimer !== null) window.clearTimeout(openTimer);
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    set({ card: null, anchor: null, openTimer: null, hideTimer: null });
  },
}));
