import { create } from 'zustand';

export interface SuckItem {
  id: string;
  src: string;
}

interface SuckEffectState {
  token: number;
  items: SuckItem[];
  startPos: { x: number; y: number };
  targetPos: { x: number; y: number };
}

interface TrashFxState {
  suck: SuckEffectState | null;
  triggerSuck: (input: Omit<SuckEffectState, 'token'>) => void;
  clearSuck: () => void;
}

export const useTrashFxStore = create<TrashFxState>((set) => ({
  suck: null,
  triggerSuck: (input) =>
    set({
      suck: {
        ...input,
        items: input.items.slice(0, 5),
        token: Date.now() + Math.random(),
      },
    }),
  clearSuck: () => set({ suck: null }),
}));
