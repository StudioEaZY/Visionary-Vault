import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as stylex from '@stylexjs/stylex';
import { ChevronRight, Search } from 'lucide-react';
import { praxisVars } from '@praxis/themes/tokens.stylex';

export interface VaultQuickAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}

export type VaultMenuItem =
  | { kind: 'separator'; id?: string }
  | {
      kind?: 'item';
      id: string;
      label: string;
      icon?: React.ReactNode;
      shortcut?: string;
      disabled?: boolean;
      danger?: boolean;
      checked?: boolean;
      onClick?: (event?: React.MouseEvent<HTMLElement>) => void;
      subitems?: VaultMenuItem[];
    };

export interface VaultContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  onClose: () => void;
  quickActions?: VaultQuickAction[];
  items: VaultMenuItem[];
}

function sanitizeQuickActions(actions: VaultQuickAction[]): VaultQuickAction[] {
  const seen = new Set<string>();
  return actions.filter((action) => {
    if (seen.has(action.id)) {
      console.warn(`VaultContextMenu skipped duplicate quick action id "${action.id}"`);
      return false;
    }
    seen.add(action.id);
    return true;
  });
}

function sanitizeMenuItems(
  items: VaultMenuItem[],
  scope: string,
  seen: Set<string>,
): VaultMenuItem[] {
  const out: VaultMenuItem[] = [];
  let previousWasSeparator = false;
  for (const item of items) {
    if (item.kind === 'separator') {
      if (previousWasSeparator) continue;
      if (item.id) {
        if (seen.has(item.id)) {
          console.warn(`VaultContextMenu skipped duplicate separator id "${item.id}"`);
          continue;
        }
        seen.add(item.id);
      }
      out.push(item);
      previousWasSeparator = true;
      continue;
    }
    if (seen.has(item.id)) {
      console.warn(`VaultContextMenu skipped duplicate action id "${item.id}" in ${scope}`);
      continue;
    }
    seen.add(item.id);
    const subitems = item.subitems
      ? sanitizeMenuItems(item.subitems, `${scope}/${item.id}`, seen)
      : undefined;
    out.push(subitems ? { ...item, subitems } : item);
    previousWasSeparator = false;
  }
  while (out.length > 0 && out[0].kind === 'separator') out.shift();
  while (out.length > 0 && out[out.length - 1].kind === 'separator') out.pop();
  return out;
}

const styles = stylex.create({
  menuRoot: {
    position: 'fixed',
    zIndex: 860,
    minWidth: '204px',
    maxWidth: '286px',
    borderRadius: '11px',
    backgroundColor: praxisVars.surfacePanel,
    backdropFilter: 'blur(var(--vvault-popup-blur, 26px)) saturate(165%)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 18px 46px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    padding: '5px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    fontFamily: praxisVars.fontUi,
    color: praxisVars.textPrimary,
    userSelect: 'none',
  },
  quickStrip: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '3px',
    paddingBottom: '5px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
  },
  quickTile: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '3px',
    padding: '6px 4px',
    borderRadius: '7px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '10px',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
    },
  },
  quickTileDanger: {
    color: '#f87171',
    ':hover': {
      backgroundColor: 'rgba(239, 68, 68, 0.16)',
    },
  },
  quickTileDisabled: {
    opacity: 0.36,
    pointerEvents: 'none',
  },
  listWrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
  },
  rowBtn: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 9px',
    borderRadius: '6px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '12.5px',
    textAlign: 'left',
    cursor: 'pointer',
    position: 'relative',
    ':hover': {
      backgroundColor: praxisVars.accentPrimary,
      color: praxisVars.accentContrast,
    },
  },
  rowLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
    flex: 1,
  },
  rowDanger: {
    color: '#f87171',
    ':hover': {
      backgroundColor: 'rgba(239, 68, 68, 0.85)',
      color: '#ffffff',
    },
  },
  rowDisabled: {
    opacity: 0.38,
    pointerEvents: 'none',
  },
  shortcutPill: {
    fontSize: '10px',
    fontFamily: praxisVars.fontMono,
    opacity: 0.72,
    flexShrink: 0,
  },
  sep: {
    height: '1px',
    marginBlock: '3px',
    marginInline: '4px',
    backgroundColor: praxisVars.borderSubtle,
  },
  submenuPanel: {
    position: 'fixed',
    zIndex: 870,
    minWidth: '188px',
    maxWidth: '250px',
    borderRadius: '10px',
    backgroundColor: praxisVars.surfacePanel,
    backdropFilter: 'blur(var(--vvault-popup-blur, 26px)) saturate(165%)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 14px 36px rgba(0, 0, 0, 0.32)',
    padding: '4px',
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
  },
});

export const VaultContextMenu: React.FC<VaultContextMenuProps> = ({
  open,
  x,
  y,
  onClose,
  quickActions = [],
  items,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState({ left: x, top: y });
  const [openSub, setOpenSub] = useState<{
    id: string;
    left: number;
    top: number;
    subitems: VaultMenuItem[];
  } | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    setOpenSub(null);
    const el = menuRef.current;
    if (!el) {
      setPos({ left: x, top: y });
      return;
    }
    const rect = el.getBoundingClientRect();
    const maxL = Math.max(8, window.innerWidth - rect.width - 8);
    const maxT = Math.max(8, window.innerHeight - rect.height - 8);
    setPos({
      left: Math.min(Math.max(8, x), maxL),
      top: Math.min(Math.max(8, y), maxT),
    });
  }, [open, x, y, items.length, quickActions.length, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      if (target && (target as HTMLElement).closest?.('[data-vvault-submenu="1"]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  const scheduleCloseSub = () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => setOpenSub(null), 220);
  };

  const cancelCloseSub = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleEnterItem = (item: Extract<VaultMenuItem, { kind?: 'item' }>, el: HTMLButtonElement) => {
    cancelCloseSub();
    if (!item.subitems || item.subitems.length === 0) {
      setOpenSub(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const estWidth = 205;
    const estHeight = Math.min(340, item.subitems.length * 32 + 16);
    const flipLeft = r.right + estWidth > window.innerWidth - 8;
    const flipUp = r.top + estHeight > window.innerHeight - 8;
    setOpenSub({
      id: item.id,
      left: flipLeft ? Math.max(8, r.left - estWidth + 6) : r.right - 6,
      top: flipUp ? Math.max(8, window.innerHeight - estHeight - 8) : r.top,
      subitems: item.subitems,
    });
  };

  const renderMenuRows = (list: VaultMenuItem[]) =>
    list.map((it, idx) => {
      if (it.kind === 'separator') {
        return <div key={it.id ?? `sep-${idx}`} {...stylex.props(styles.sep)} />;
      }
      const hasSub = Boolean(it.subitems && it.subitems.length > 0);
      return (
        <button
          key={it.id}
          type="button"
          disabled={it.disabled}
          onMouseEnter={(e) => handleEnterItem(it, e.currentTarget)}
          onClick={(event) => {
            if (it.disabled || hasSub) return;
            it.onClick?.(event);
            onClose();
          }}
          {...stylex.props(
            styles.rowBtn,
            it.danger && styles.rowDanger,
            it.disabled && styles.rowDisabled,
          )}
        >
          <span {...stylex.props(styles.rowLeft)}>
            {it.icon && <span style={{ display: 'inline-flex', flexShrink: 0 }}>{it.icon}</span>}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {it.checked ? `✓ ${it.label}` : it.label}
            </span>
          </span>
          {it.shortcut && !hasSub && <span {...stylex.props(styles.shortcutPill)}>{it.shortcut}</span>}
          {hasSub && <ChevronRight size={12} />}
        </button>
      );
    });

  const normalizedQuery = query.trim().toLowerCase();
  const safeQuickActions = sanitizeQuickActions(quickActions);
  const safeItems = sanitizeMenuItems(
    items,
    'menu',
    new Set(safeQuickActions.map((action) => action.id)),
  );
  const filterItems = (list: VaultMenuItem[]): VaultMenuItem[] => {
    if (!normalizedQuery) return list;
    const out: VaultMenuItem[] = [];
    for (const item of list) {
      if (item.kind === 'separator') continue;
      const labelMatches = item.label.toLowerCase().includes(normalizedQuery);
      const filteredSubitems = item.subitems ? filterItems(item.subitems) : undefined;
      if (labelMatches) {
        out.push(item);
      } else if (filteredSubitems && filteredSubitems.length > 0) {
        out.push({ ...item, subitems: filteredSubitems });
      }
    }
    return out;
  };
  const filteredItems = filterItems(safeItems);
  const filteredQuickActions = normalizedQuery
    ? safeQuickActions.filter((qa) => qa.label.toLowerCase().includes(normalizedQuery))
    : safeQuickActions;

  return createPortal(
    <>
      <div
        ref={menuRef}
        style={{ left: pos.left, top: pos.top }}
        onContextMenu={(e) => e.preventDefault()}
        {...stylex.props(styles.menuRoot)}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 7px',
            marginBottom: 3,
            borderRadius: 6,
            border: `1px solid ${praxisVars.borderSubtle}`,
            background: praxisVars.surfaceInset,
            color: praxisVars.textSecondary,
          }}
        >
          <Search size={12} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type to search actions…"
            aria-label="Search menu actions"
            style={{
              all: 'unset',
              flex: 1,
              minWidth: 0,
              fontSize: 11,
              color: praxisVars.textPrimary,
            }}
          />
        </div>
        {filteredQuickActions.length > 0 && (
          <div {...stylex.props(styles.quickStrip)}>
            {filteredQuickActions.map((qa) => (
              <button
                key={qa.id}
                type="button"
                title={qa.label}
                disabled={qa.disabled}
                onClick={() => {
                  if (qa.disabled) return;
                  qa.onClick();
                  onClose();
                }}
                {...stylex.props(
                  styles.quickTile,
                  qa.danger && styles.quickTileDanger,
                  qa.disabled && styles.quickTileDisabled,
                )}
              >
                {qa.icon}
                <span>{qa.label}</span>
              </button>
            ))}
          </div>
        )}
        <div {...stylex.props(styles.listWrap)} onMouseLeave={scheduleCloseSub}>
          {filteredItems.length > 0 ? (
            renderMenuRows(filteredItems)
          ) : (
            <div style={{ padding: '8px 10px', fontSize: 11, color: praxisVars.textMuted }}>
              No matching actions
            </div>
          )}
        </div>
      </div>

      {openSub && (
        <div
          data-vvault-submenu="1"
          style={{ left: openSub.left, top: openSub.top }}
          onMouseEnter={cancelCloseSub}
          onMouseLeave={scheduleCloseSub}
          onContextMenu={(e) => e.preventDefault()}
          {...stylex.props(styles.submenuPanel)}
        >
          {openSub.subitems.map((sub, sIdx) => {
            if (sub.kind === 'separator') {
              return <div key={sub.id ?? `sub-sep-${sIdx}`} {...stylex.props(styles.sep)} />;
            }
            return (
              <button
                key={sub.id}
                type="button"
                disabled={sub.disabled}
                onClick={(event) => {
                  if (sub.disabled) return;
                  sub.onClick?.(event);
                  onClose();
                }}
                {...stylex.props(
                  styles.rowBtn,
                  sub.danger && styles.rowDanger,
                  sub.disabled && styles.rowDisabled,
                )}
              >
                <span {...stylex.props(styles.rowLeft)}>
                  {sub.icon && (
                    <span style={{ display: 'inline-flex', flexShrink: 0 }}>{sub.icon}</span>
                  )}
                  <span
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {sub.checked ? `✓ ${sub.label}` : sub.label}
                  </span>
                </span>
                {sub.shortcut && <span {...stylex.props(styles.shortcutPill)}>{sub.shortcut}</span>}
              </button>
            );
          })}
        </div>
      )}
    </>,
    document.body,
  );
};
