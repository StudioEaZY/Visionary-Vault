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
  | 'lightbox';

export type ShortcutGroup = 'General' | 'Edit' | 'View' | 'Tools';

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
