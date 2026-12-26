import { create } from 'zustand';
import type { TrashPolicy } from '../transport';

export type PastePromptChoice = 'clone' | 'uncategorized' | null;

export interface TrashFolderGroup {
  folderNames: string[];
  count: number;
}

export interface TrashConfirmState {
  count: number;
  policy: TrashPolicy;
  entryIds?: number[];
  folderGroups?: TrashFolderGroup[];
  resolve: (confirmed: boolean) => void;
}

export interface PasteConfirmState {
  context: 'internal' | 'os';
  resolve: (choice: PastePromptChoice) => void;
}

interface ConfirmStoreState {
  trashConfirm: TrashConfirmState | null;
  pasteConfirm: PasteConfirmState | null;
  askTrashConfirm: (
    count: number,
    policy: TrashPolicy,
    entryIds?: number[],
    folderGroups?: TrashFolderGroup[],
  ) => Promise<boolean>;
  resolveTrashConfirm: (confirmed: boolean) => void;
  askPasteBehavior: (context: 'internal' | 'os') => Promise<PastePromptChoice>;
  resolvePasteConfirm: (choice: PastePromptChoice) => void;
}

export const useConfirmStore = create<ConfirmStoreState>((set, get) => ({
  trashConfirm: null,
  pasteConfirm: null,

  askTrashConfirm: (count, policy, entryIds, folderGroups) =>
    new Promise<boolean>((resolve) => {
      const prev = get().trashConfirm;
      if (prev) prev.resolve(false);
      set({ trashConfirm: { count, policy, entryIds, folderGroups, resolve } });
    }),

  resolveTrashConfirm: (confirmed) => {
    const cur = get().trashConfirm;
    set({ trashConfirm: null });
    cur?.resolve(confirmed);
  },

  askPasteBehavior: (context) =>
    new Promise<PastePromptChoice>((resolve) => {
      const prev = get().pasteConfirm;
      if (prev) prev.resolve(null);
      set({ pasteConfirm: { context, resolve } });
    }),

  resolvePasteConfirm: (choice) => {
    const cur = get().pasteConfirm;
    set({ pasteConfirm: null });
    cur?.resolve(choice);
  },
}));
