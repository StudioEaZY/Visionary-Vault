export type ShortcutCommandId =
  | 'command-palette'
  | 'open-filters'
  | 'toggle-filter-bar'
  | 'collapse-sidebar'
  | 'collapse-inspector'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'duplicate'
  | 'mode-grid'
  | 'mode-list'
  | 'mode-waterfall'
  | 'mode-landscape'
  | 'mode-justified'
  | 'mode-river'
  | 'manage-tags'
  | 'manage-folders'
  | 'select-all'
  | 'delete'
  | 'lightbox'
  | 'canvas-toggle-morph'
  | 'canvas-open-mini'
  | 'canvas-toggle-drawer'
  | 'canvas-toggle-pin'
  | 'canvas-toggle-overlay'
  | 'canvas-toggle-click-through'
  | 'canvas-fit-view'
  | 'canvas-reset-zoom'
  | 'canvas-zoom-in'
  | 'canvas-zoom-out'
  | 'canvas-opacity-up'
  | 'canvas-opacity-down'
  | 'canvas-group'
  | 'canvas-ungroup'
  | 'canvas-add-note'
  | 'canvas-toggle-markup'
  | 'canvas-bring-forward'
  | 'canvas-send-backward'
  | 'canvas-toggle-grayscale'
  | 'canvas-flip-x'
  | 'canvas-toggle-lock'
  | 'canvas-optimal-pack';

export type ShortcutGroup = 'General' | 'Edit' | 'View' | 'Tools' | 'Canvas';

export interface ShortcutCommand {
  id: ShortcutCommandId;
  label: string;
  group: ShortcutGroup;
  defaultBinding: string;
  allowInInput?: boolean;
}

export const SHORTCUT_COMMANDS: ShortcutCommand[] = [
  {
    id: 'command-palette',
    label: 'Open command palette',
    group: 'General',
    defaultBinding: 'Mod+K',
    allowInInput: true,
  },
  {
    id: 'open-filters',
    label: 'Open filters',
    group: 'General',
    defaultBinding: 'Mod+Shift+F',
    allowInInput: true,
  },
  {
    id: 'toggle-filter-bar',
    label: 'Toggle filter bar',
    group: 'General',
    defaultBinding: 'Mod+H',
    allowInInput: true,
  },
  {
    id: 'collapse-sidebar',
    label: 'Toggle sidebar collapse',
    group: 'View',
    defaultBinding: 'Mod+[',
    allowInInput: true,
  },
  {
    id: 'collapse-inspector',
    label: 'Toggle inspector collapse',
    group: 'View',
    defaultBinding: 'Mod+]',
    allowInInput: true,
  },
  { id: 'copy', label: 'Copy selection', group: 'Edit', defaultBinding: 'Mod+C' },
  { id: 'cut', label: 'Cut selection', group: 'Edit', defaultBinding: 'Mod+X' },
  { id: 'paste', label: 'Paste clipboard', group: 'Edit', defaultBinding: 'Mod+V' },
  { id: 'duplicate', label: 'Duplicate selection', group: 'Edit', defaultBinding: 'Mod+D' },
  { id: 'mode-grid', label: 'Grid view', group: 'View', defaultBinding: 'Alt+1' },
  { id: 'mode-list', label: 'List view', group: 'View', defaultBinding: 'Alt+2' },
  { id: 'mode-waterfall', label: 'Waterfall view', group: 'View', defaultBinding: 'Alt+3' },
  { id: 'mode-landscape', label: 'Landscape view', group: 'View', defaultBinding: 'Alt+4' },
  { id: 'mode-justified', label: 'Justified view', group: 'View', defaultBinding: 'Alt+5' },
  { id: 'mode-river', label: 'River view', group: 'View', defaultBinding: 'Alt+6' },
  {
    id: 'manage-tags',
    label: 'Manage tags',
    group: 'Tools',
    defaultBinding: 'Shift+T',
  },
  {
    id: 'manage-folders',
    label: 'Manage folders',
    group: 'Tools',
    defaultBinding: 'Mod+Shift+K',
  },
  { id: 'select-all', label: 'Select all in gallery', group: 'General', defaultBinding: 'Mod+A' },
  { id: 'delete', label: 'Move selection to Trash', group: 'Edit', defaultBinding: 'Delete' },
  { id: 'lightbox', label: 'Open Lightbox', group: 'View', defaultBinding: 'Space' },
  { id: 'canvas-toggle-morph', label: 'Toggle full-app Canvas mode', group: 'Canvas', defaultBinding: 'Alt+Shift+C', allowInInput: true },
  { id: 'canvas-open-mini', label: 'Open mini Canvas window', group: 'Canvas', defaultBinding: 'Alt+Shift+M', allowInInput: true },
  { id: 'canvas-toggle-drawer', label: 'Toggle Canvas asset drawer', group: 'Canvas', defaultBinding: 'Tab' },
  { id: 'canvas-toggle-pin', label: 'Toggle Always on Top', group: 'Canvas', defaultBinding: 'Mod+Shift+A' },
  { id: 'canvas-toggle-overlay', label: 'Toggle Overlay-Only mode', group: 'Canvas', defaultBinding: 'Mod+Shift+O' },
  { id: 'canvas-toggle-click-through', label: 'Toggle click-through recovery', group: 'Canvas', defaultBinding: 'Mod+Alt+Shift+T', allowInInput: true },
  { id: 'canvas-fit-view', label: 'Fit Canvas items in view', group: 'Canvas', defaultBinding: 'F' },
  { id: 'canvas-reset-zoom', label: 'Reset Canvas zoom', group: 'Canvas', defaultBinding: '0' },
  { id: 'canvas-zoom-in', label: 'Canvas zoom in', group: 'Canvas', defaultBinding: '=' },
  { id: 'canvas-zoom-out', label: 'Canvas zoom out', group: 'Canvas', defaultBinding: '-' },
  { id: 'canvas-opacity-up', label: 'Canvas opacity up', group: 'Canvas', defaultBinding: 'Mod+Alt+=' },
  { id: 'canvas-opacity-down', label: 'Canvas opacity down', group: 'Canvas', defaultBinding: 'Mod+Alt+-' },
  { id: 'canvas-group', label: 'Group selected Canvas items', group: 'Canvas', defaultBinding: 'Mod+G' },
  { id: 'canvas-ungroup', label: 'Ungroup selected Canvas items', group: 'Canvas', defaultBinding: 'Mod+Shift+G' },
  { id: 'canvas-add-note', label: 'Add sticky note on Canvas', group: 'Canvas', defaultBinding: 'N' },
  { id: 'canvas-toggle-markup', label: 'Toggle item Markup mode', group: 'Canvas', defaultBinding: 'M' },
  { id: 'canvas-bring-forward', label: 'Bring Canvas item forward', group: 'Canvas', defaultBinding: ']' },
  { id: 'canvas-send-backward', label: 'Send Canvas item backward', group: 'Canvas', defaultBinding: '[' },
  { id: 'canvas-toggle-grayscale', label: 'Toggle grayscale on selection', group: 'Canvas', defaultBinding: 'G' },
  { id: 'canvas-flip-x', label: 'Flip selection horizontally', group: 'Canvas', defaultBinding: 'H' },
  { id: 'canvas-toggle-lock', label: 'Lock/unlock selection', group: 'Canvas', defaultBinding: 'L' },
  { id: 'canvas-optimal-pack', label: 'Optimal pack Canvas items', group: 'Canvas', defaultBinding: 'Mod+Shift+P' },
];

export const DEFAULT_SHORTCUTS: Record<string, string> = Object.fromEntries(
  SHORTCUT_COMMANDS.map((command) => [command.id, command.defaultBinding]),
);

export function eventToBinding(event: KeyboardEvent): string | null {
  if (
    event.key === 'Control' ||
    event.key === 'Meta' ||
    event.key === 'Alt' ||
    event.key === 'Shift'
  ) {
    return null;
  }
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Mod');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  let key = event.key;
  if (key === ' ') key = 'Space';
  else if (key === 'Esc') key = 'Escape';
  else if (key.length === 1) key = key.toUpperCase();
  parts.push(key);
  return parts.join('+');
}

export function formatShortcut(binding: string): string {
  if (!binding) return 'Unbound';
  return binding.replace(/Mod/g, 'Ctrl').replace(/\+/g, ' + ');
}

export function resolveShortcut(
  event: KeyboardEvent,
  overrides: Record<string, string>,
  predicate?: (command: ShortcutCommand) => boolean,
): ShortcutCommand | null {
  const binding = eventToBinding(event);
  if (!binding) return null;
  for (const command of SHORTCUT_COMMANDS) {
    if (predicate && !predicate(command)) continue;
    const configured = overrides[command.id] ?? command.defaultBinding;
    if (configured && configured === binding) return command;
  }
  return null;
}
