import type { SeamWorkspaceDocument, WorkspaceController } from '@awe/core';

let activeController: WorkspaceController | null = null;
const controllerListeners = new Set<() => void>();

export interface SavedWorkspaceLayout {
  id: string;
  name: string;
  savedAt: string;
  doc: SeamWorkspaceDocument;
}

const SAVED_LAYOUTS_KEY = 'vvault.savedLayouts';

export function setActiveAweController(ctrl: WorkspaceController | null): void {
  activeController = ctrl;
  controllerListeners.forEach((cb) => cb());
}

export function getActiveAweController(): WorkspaceController | null {
  return activeController;
}

export function subscribeAweController(cb: () => void): () => void {
  controllerListeners.add(cb);
  return () => controllerListeners.delete(cb);
}

export function togglePanelDeepCollapse(panelId: 'vvault-sidebar' | 'vvault-inspector'): void {
  if (!activeController) return;
  activeController.toggleCollapse(panelId, { deep: true });
}

export function isPanelCollapsed(panelId: 'vvault-sidebar' | 'vvault-inspector'): boolean {
  if (!activeController) return false;
  const panel = activeController.getState().panels.find((p) => p.id === panelId);
  return Boolean(panel?.isCollapsed);
}

export function setPanelCollapsed(
  panelId: 'vvault-sidebar' | 'vvault-inspector',
  wantCollapsed: boolean,
): void {
  if (!activeController) return;
  const panel = activeController.getState().panels.find((p) => p.id === panelId);
  if (panel && Boolean(panel.isCollapsed) !== wantCollapsed) {
    activeController.toggleCollapse(panelId, { deep: true });
  }
}

export function notifyAweDocumentChange(): void {
  activeController?.recordDocumentChange();
}

export function listSavedLayouts(): SavedWorkspaceLayout[] {
  try {
    const raw = localStorage.getItem(SAVED_LAYOUTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedWorkspaceLayout[]) : [];
  } catch {
    return [];
  }
}

export function saveCurrentLayout(name: string, theme: 'light' | 'dark'): SavedWorkspaceLayout | null {
  if (!activeController) return null;
  const id = `layout-${Date.now()}`;
  const doc = activeController.engine.serializeDocument(id, theme);
  const entry: SavedWorkspaceLayout = {
    id,
    name: name.trim() || `Layout ${new Date().toLocaleTimeString()}`,
    savedAt: new Date().toISOString(),
    doc,
  };
  const next = [entry, ...listSavedLayouts()].slice(0, 12);
  try {
    localStorage.setItem(SAVED_LAYOUTS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return entry;
}

export function deleteSavedLayout(id: string): SavedWorkspaceLayout[] {
  const next = listSavedLayouts().filter((l) => l.id !== id);
  try {
    localStorage.setItem(SAVED_LAYOUTS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function loadSavedLayout(doc: SeamWorkspaceDocument): boolean {
  if (!activeController) return false;
  return Boolean(activeController.engine.restoreFromDocument(doc));
}

export function resetWorkspaceLayout(): void {
  activeController?.resetLayout();
}
