import { create } from 'zustand';

export type FocusZone = 'gallery' | 'sidebar' | 'inspector' | 'other';

export type ClipboardPayload =
  | {
      kind: 'entries';
      mode: 'copy' | 'cut';
      entryIds: number[];
      sourceFolderId: string | null;
      sourceVaultDir?: string | null;
      sourceVaultName?: string | null;
      resolvedPaths?: string[];
    }
  | { kind: 'folders'; mode: 'copy' | 'cut'; folderIds: string[] }
  | { kind: 'tags'; tagIds: number[] }
  | { kind: 'folderAssignments'; folderIds: string[] };

interface ClipboardState {
  payload: ClipboardPayload | null;
  focusZone: FocusZone;
  setPayload: (payload: ClipboardPayload | null) => void;
  clear: () => void;
  setFocusZone: (zone: FocusZone) => void;
}

export const useClipboardStore = create<ClipboardState>((set) => ({
  payload: null,
  focusZone: 'other',
  setPayload: (payload) => set({ payload }),
  clear: () => set({ payload: null }),
  setFocusZone: (focusZone) => set({ focusZone }),
}));
