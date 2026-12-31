import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../dnd/dragDrop';

export interface OpenOsWindowInfo {
  hwnd: number;
  title: string;
  pid: number;
}

export const canvasNative = {
  openMiniWindow(boardId?: string | null, entryIds?: number[]) {
    if (!isTauriRuntime()) return Promise.resolve({ label: 'canvas-mini', reused: false });
    return invoke<{ label: string; reused: boolean }>('vvault_open_canvas_window', {
      boardId: boardId ?? null,
      entryIds: entryIds ?? null,
    });
  },
  setOpacity(label: string, opacity: number) {
    if (!isTauriRuntime()) return Promise.resolve();
    return invoke<void>('vvault_canvas_set_opacity', { label, opacity });
  },
  setAlwaysOnTop(label: string, enabled: boolean) {
    if (!isTauriRuntime()) return Promise.resolve();
    return invoke<void>('vvault_canvas_set_always_on_top', { label, enabled });
  },
  listWindows(): Promise<OpenOsWindowInfo[]> {
    if (!isTauriRuntime()) return Promise.resolve([]);
    return invoke<OpenOsWindowInfo[]>('vvault_canvas_list_windows');
  },
  setPinTarget(label: string, targetHwnd: number | null) {
    if (!isTauriRuntime()) return Promise.resolve();
    return invoke<void>('vvault_canvas_set_pin_target', { label, targetHwnd });
  },
  setClickThrough(label: string, enabled: boolean) {
    if (!isTauriRuntime()) return Promise.resolve();
    return invoke<void>('vvault_canvas_set_click_through', { label, enabled });
  },
  restoreAllInput(): Promise<string[]> {
    if (!isTauriRuntime()) return Promise.resolve([]);
    return invoke<string[]>('vvault_canvas_restore_all_input');
  },
  setOverlayOnly(label: string, enabled: boolean) {
    if (!isTauriRuntime()) return Promise.resolve();
    return invoke<void>('vvault_canvas_set_overlay_only', { label, enabled });
  },
  setWindowPos(label: string, x: number, y: number) {
    if (!isTauriRuntime()) return Promise.resolve();
    return invoke<void>('vvault_canvas_set_window_pos', { label, x: Math.round(x), y: Math.round(y) });
  },
  getWindowPos(label: string): Promise<[number, number]> {
    if (!isTauriRuntime()) return Promise.resolve([0, 0]);
    return invoke<[number, number]>('vvault_canvas_get_window_pos', { label });
  },
  sendEntries(boardId: string | null, entryIds: number[]) {
    if (!isTauriRuntime()) return Promise.resolve();
    return invoke<void>('vvault_canvas_send_entries', { boardId, entryIds });
  },
};
