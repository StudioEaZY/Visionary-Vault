import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as stylex from '@stylexjs/stylex';
import {
  ChevronRight,
  Columns2,
  GripHorizontal,
  Rows3,
  Search,
} from 'lucide-react';
import { type Panel } from '@awe/core';
import { useAwePanel } from '@awe/react';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  getActiveAweController,
  resetWorkspaceLayout,
  togglePanelDeepCollapse,
} from '../awe/controllerBridge';
import { useVaultStore } from '../store/vaultStore';

export interface AwePaletteActionSpec {
  id: string;
  label: string;
  hint?: string;
  actionKey: string;
  disabled?: boolean;
}

interface AweSubmenuSpec {
  id: string;
  label: string;
  items: AwePaletteActionSpec[];
}

export interface AwePanelContextMenuProps {
  target: { panel: Panel; x: number; y: number } | null;
  onClose: () => void;
}

const styles = stylex.create({
  menuRoot: {
    position: 'fixed',
    zIndex: 920,
    width: '256px',
    borderRadius: '11px',
    backgroundColor: 'rgba(22, 24, 30, var(--vvault-popup-alpha, 0.96))',
    backdropFilter: 'blur(var(--vvault-popup-blur, 26px)) saturate(165%)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 18px 48px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    padding: '6px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    fontFamily: praxisVars.fontUi,
    color: praxisVars.textPrimary,
    userSelect: 'none',
  },
  headerStrip: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '4px 8px',
    fontSize: '10.5px',
    fontWeight: 700,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: praxisVars.textMuted,
  },
  searchBox: {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
    height: '30px',
    paddingInline: '9px',
    borderRadius: '7px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    border: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '12px',
    fontFamily: praxisVars.fontUi,
  },
  divider: {
    height: '1px',
    backgroundColor: praxisVars.borderSubtle,
    marginBlock: '2px',
  },
  rowBtn: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 9px',
    borderRadius: '7px',
    border: 'none',
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12px',
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.08)',
      color: praxisVars.textPrimary,
    },
  },
  rowBtnActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    color: praxisVars.textPrimary,
  },
  rowBtnDisabled: {
    opacity: 0.42,
    cursor: 'not-allowed',
  },
  hintText: {
    fontSize: '10.5px',
    color: praxisVars.textMuted,
  },
  flyout: {
    position: 'fixed',
    zIndex: 925,
    minWidth: '220px',
    maxWidth: '280px',
    borderRadius: '11px',
    backgroundColor: 'rgba(22, 24, 30, var(--vvault-popup-alpha, 0.97))',
    backdropFilter: 'blur(var(--vvault-popup-blur, 26px))',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 18px 46px rgba(0, 0, 0, 0.62)',
    padding: '5px',
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  },
  tearOffGrip: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    height: '26px',
    borderRadius: '7px',
    border: 'none',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    color: praxisVars.textSecondary,
    fontSize: '10.5px',
    fontWeight: 600,
    cursor: 'pointer',
    marginBottom: '2px',
    ':hover': {
      backgroundColor: praxisVars.accentSoft,
      color: praxisVars.textPrimary,
    },
  },
  paletteRoot: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '10px',
    height: '100%',
    minHeight: 0,
    overflow: 'auto',
    fontFamily: praxisVars.fontUi,
  },
  paletteToolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  paletteCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  paletteRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  paletteBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '7px 10px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    color: praxisVars.textPrimary,
    fontSize: '12px',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.09)',
      borderColor: praxisVars.borderStrong,
    },
  },
});

export function executeAweContextAction(actionKey: string, panelId?: string): void {
  const ctrl = getActiveAweController();
  const st = useVaultStore.getState();

  switch (actionKey) {
    case 'panel.collapse':
      if (panelId === 'vvault-sidebar' || panelId === 'vvault-inspector') {
        togglePanelDeepCollapse(panelId);
      } else if (panelId && ctrl) {
        ctrl.toggleCollapse(panelId, { deep: true });
      }
      return;
    case 'panel.float':
      if (panelId && ctrl) ctrl.floatPanel(panelId);
      return;
    case 'panel.popout':
      if (panelId && ctrl) ctrl.popoutPanel(panelId);
      return;
    case 'panel.close':
      if (panelId && ctrl) ctrl.closePanel(panelId);
      return;
    case 'layout.reset':
      resetWorkspaceLayout();
      return;
    case 'view.all':
      void st.setView('all');
      return;
    case 'view.uncategorized':
      void st.setView('uncategorized');
      return;
    case 'view.untagged':
      void st.setView('untagged');
      return;
    case 'view.tags':
      void st.setView('tags');
      return;
    case 'view.relations':
      void st.setView('relations');
      return;
    case 'view.relink':
      void st.setView('relink');
      return;
    case 'view.trash':
      void st.setView('trash');
      return;
    case 'view.salvage':
      void st.setView('salvage');
      return;
    case 'mode.grid':
      st.setDisplayMode('grid');
      return;
    case 'mode.landscape':
      st.setDisplayMode('landscape');
      return;
    case 'mode.waterfall':
      st.setDisplayMode('waterfall');
      return;
    case 'mode.list':
      st.setDisplayMode('list');
      return;
    case 'mode.justified':
      st.setDisplayMode('justified');
      return;
    case 'mode.river':
      st.setDisplayMode('river');
      return;
    case 'filter.bar':
      st.setShowFilterBar(!st.showFilterBar);
      return;
    case 'filter.modal':
      st.setFiltersModalOpen(true);
      return;
    case 'tags.manage':
      st.setManageTagsModalOpen(true);
      return;
    case 'tool.scan':
      void st.scanRoots();
      return;
    case 'tool.vault':
      st.setVaultModalOpen(true);
      return;
    case 'tool.eagle':
      st.setEagleModalOpen(true);
      return;
    case 'tool.emmet':
      st.setEmmetModalOpen(true);
      return;
    case 'tool.palette':
      st.setCommandPaletteOpen(true);
      return;
    case 'tool.settings':
      st.setSettingsModalOpen(true);
      return;
    default:
      return;
  }
}

export const AwePanelContextMenu: React.FC<AwePanelContextMenuProps> = ({
  target,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [hoveredSub, setHoveredSub] = useState<string | null>(null);
  const [flyoutPos, setFlyoutPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSearch('');
    setHoveredSub(null);
  }, [target?.panel.id, target?.x, target?.y]);

  useEffect(() => {
    if (!target) return;
    const onDown = (e: MouseEvent) => {
      const node = e.target as Node | null;
      if (node && document.querySelector('[data-awe-ctx-root="true"]')?.contains(node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [target, onClose]);

  const submenus = useMemo<AweSubmenuSpec[]>(() => {
    if (!target) return [];
    const p = target.panel;
    const isCore = p.variant === 'core';
    return [
      {
        id: 'panel',
        label: 'Panel Controls',
        items: [
          {
            id: 'p-collapse',
            label: p.isCollapsed ? 'Expand Panel' : 'Deep Collapse Panel',
            hint: p.id === 'vvault-sidebar' ? 'Ctrl+[' : p.id === 'vvault-inspector' ? 'Ctrl+]' : undefined,
            actionKey: 'panel.collapse',
          },
          { id: 'p-float', label: 'Float Panel', actionKey: 'panel.float' },
          { id: 'p-popout', label: 'Open Popout Window', actionKey: 'panel.popout' },
          { id: 'p-reset', label: 'Reset Default Workspace', actionKey: 'layout.reset' },
          {
            id: 'p-close',
            label: 'Close Panel',
            disabled: isCore,
            actionKey: 'panel.close',
          },
        ],
      },
      {
        id: 'views',
        label: 'Navigate Views',
        items: [
          { id: 'v-all', label: 'All Assets', actionKey: 'view.all' },
          { id: 'v-uncat', label: 'Uncategorized', actionKey: 'view.uncategorized' },
          { id: 'v-untag', label: 'Untagged', actionKey: 'view.untagged' },
          { id: 'v-tags', label: 'Tag Manager', actionKey: 'view.tags' },
          { id: 'v-rel', label: 'Relations Graph', actionKey: 'view.relations' },
          { id: 'v-relink', label: 'Missing / Relink', actionKey: 'view.relink' },
          { id: 'v-trash', label: 'Trash', actionKey: 'view.trash' },
          { id: 'v-salvage', label: 'Salvage Yard', actionKey: 'view.salvage' },
        ],
      },
      {
        id: 'display',
        label: 'Display & Filters',
        items: [
          { id: 'd-grid', label: 'Grid View', hint: 'Alt+1', actionKey: 'mode.grid' },
          { id: 'd-list', label: 'List View', hint: 'Alt+2', actionKey: 'mode.list' },
          { id: 'd-water', label: 'Waterfall View', hint: 'Alt+3', actionKey: 'mode.waterfall' },
          { id: 'd-land', label: 'Landscape View', hint: 'Alt+4', actionKey: 'mode.landscape' },
          { id: 'd-just', label: 'Justified View', hint: 'Alt+5', actionKey: 'mode.justified' },
          { id: 'd-river', label: 'River View', hint: 'Alt+6', actionKey: 'mode.river' },
          { id: 'd-fbar', label: 'Toggle Filter Bar', hint: 'Ctrl+H', actionKey: 'filter.bar' },
          { id: 'd-fmod', label: 'Open Filters Modal', hint: 'Ctrl+Shift+F', actionKey: 'filter.modal' },
          { id: 'd-tags', label: 'Manage Tags', hint: 'Shift+T', actionKey: 'tags.manage' },
        ],
      },
      {
        id: 'tools',
        label: 'Vault & Tools',
        items: [
          { id: 't-scan', label: 'Scan Attached Roots', actionKey: 'tool.scan' },
          { id: 't-vault', label: 'Vault & Roots Manager', actionKey: 'tool.vault' },
          { id: 't-eagle', label: 'Eagle Port Wizard (Ghost)', actionKey: 'tool.eagle' },
          { id: 't-emmet', label: 'Multi-Create Folders', actionKey: 'tool.emmet' },
          { id: 't-pal', label: 'Command Palette', hint: 'Ctrl+K', actionKey: 'tool.palette' },
          { id: 't-set', label: 'Settings & Layouts', actionKey: 'tool.settings' },
        ],
      },
    ];
  }, [target]);

  const flatMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const out: Array<{ breadcrumb: string; item: AwePaletteActionSpec }> = [];
    for (const sub of submenus) {
      for (const item of sub.items) {
        if (item.disabled) continue;
        const breadcrumb = `${sub.label} > ${item.label}`;
        if (breadcrumb.toLowerCase().includes(q)) {
          out.push({ breadcrumb, item });
        }
      }
    }
    return out.slice(0, 12);
  }, [search, submenus]);

  if (!target) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const menuLeft = Math.max(8, Math.min(target.x, vw - 270));
  const menuTop = Math.max(8, Math.min(target.y, vh - 340));
  const activeSub = submenus.find((s) => s.id === hoveredSub) ?? null;

  const tearOffSubmenu = (sub: AweSubmenuSpec) => {
    const ctrl = getActiveAweController();
    if (!ctrl) return;
    const height = Math.min(360, 82 + sub.items.filter((i) => !i.disabled).length * 34);
    ctrl.addPanel({
      id: `palette-${sub.id}-${Date.now()}`,
      title: sub.label,
      type: 'submenu-palette',
      variant: 'standard',
      headerVariant: 'unified',
      zone: 'floating',
      floatingPos: {
        x: Math.max(24, Math.min(flyoutPos.x, vw - 260)),
        y: Math.max(24, Math.min(flyoutPos.y, vh - height - 24)),
        width: 244,
        height,
        zIndex: 700,
      },
      state: {
        orientation: 'col',
        clonedFromSubmenu: sub.label,
        sourcePanelId: target.panel.id,
        items: sub.items.filter((i) => !i.disabled),
      },
    });
    onClose();
  };

  return createPortal(
    <div data-awe-ctx-root="true">
      <div
        ref={menuRef}
        role="menu"
        style={{ left: menuLeft, top: menuTop }}
        {...stylex.props(styles.menuRoot)}
      >
        <div {...stylex.props(styles.headerStrip)}>
          <span>{target.panel.title}</span>
          <span>AWE</span>
        </div>

        <div {...stylex.props(styles.searchBox)}>
          <Search size={12} color={praxisVars.textMuted} />
          <input
            type="text"
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search panel commands..."
            aria-label="Search panel commands"
            {...stylex.props(styles.searchInput)}
          />
        </div>

        <div {...stylex.props(styles.divider)} />

        {search.trim() ? (
          flatMatches.length === 0 ? (
            <div style={{ padding: '8px 10px', fontSize: 12, color: praxisVars.textMuted }}>
              No matching commands
            </div>
          ) : (
            flatMatches.map(({ breadcrumb, item }) => (
              <button
                key={`${breadcrumb}-${item.id}`}
                type="button"
                onClick={() => {
                  executeAweContextAction(item.actionKey, target.panel.id);
                  onClose();
                }}
                {...stylex.props(styles.rowBtn)}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {breadcrumb}
                </span>
                {item.hint && <span {...stylex.props(styles.hintText)}>{item.hint}</span>}
              </button>
            ))
          )
        ) : (
          <>
            {submenus.map((sub) => (
              <button
                key={sub.id}
                type="button"
                onMouseEnter={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const flyX = rect.right + 230 > vw ? Math.max(8, rect.left - 224) : rect.right + 4;
                  const flyY = Math.max(8, Math.min(rect.top - 4, vh - 320));
                  setFlyoutPos({ x: flyX, y: flyY });
                  setHoveredSub(sub.id);
                }}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const flyX = rect.right + 230 > vw ? Math.max(8, rect.left - 224) : rect.right + 4;
                  const flyY = Math.max(8, Math.min(rect.top - 4, vh - 320));
                  setFlyoutPos({ x: flyX, y: flyY });
                  setHoveredSub(sub.id);
                }}
                {...stylex.props(styles.rowBtn, hoveredSub === sub.id && styles.rowBtnActive)}
              >
                <span>{sub.label}</span>
                <ChevronRight size={13} />
              </button>
            ))}

            <div {...stylex.props(styles.divider)} />

            <button
              type="button"
              onClick={() => {
                executeAweContextAction('panel.collapse', target.panel.id);
                onClose();
              }}
              {...stylex.props(styles.rowBtn)}
            >
              <span>{target.panel.isCollapsed ? 'Expand Panel' : 'Deep Collapse'}</span>
            </button>
          </>
        )}
      </div>

      {!search.trim() && activeSub && (
        <div
          role="menu"
          style={{ left: flyoutPos.x, top: flyoutPos.y }}
          {...stylex.props(styles.flyout)}
        >
          <button
            type="button"
            title="Tear off into floating palette window"
            onClick={() => tearOffSubmenu(activeSub)}
            {...stylex.props(styles.tearOffGrip)}
          >
            <GripHorizontal size={13} />
            <span>Tear Off Floating Palette</span>
          </button>

          {activeSub.items.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return;
                executeAweContextAction(item.actionKey, target.panel.id);
                onClose();
              }}
              {...stylex.props(styles.rowBtn, item.disabled && styles.rowBtnDisabled)}
            >
              <span>{item.label}</span>
              {item.hint && <span {...stylex.props(styles.hintText)}>{item.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
};

export const SubmenuPalettePanelView: React.FC = () => {
  const { panel } = useAwePanel();
  const stateObj = (panel?.state ?? {}) as {
    orientation?: 'col' | 'row';
    sourcePanelId?: string;
    items?: AwePaletteActionSpec[];
  };
  const [orientation, setOrientation] = useState<'col' | 'row'>(stateObj.orientation ?? 'col');
  const items = Array.isArray(stateObj.items) ? stateObj.items : [];

  return (
    <div {...stylex.props(styles.paletteRoot)}>
      <div {...stylex.props(styles.paletteToolbar)}>
        <span style={{ fontSize: 11, color: praxisVars.textMuted }}>
          {items.length} Actions
        </span>
        <button
          type="button"
          title="Toggle Row / Column orientation"
          onClick={() => setOrientation((o) => (o === 'col' ? 'row' : 'col'))}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            height: 24,
            paddingInline: 8,
            borderRadius: 6,
            border: `1px solid ${praxisVars.borderSubtle}`,
            backgroundColor: 'rgba(255,255,255,0.05)',
            color: praxisVars.textSecondary,
            fontSize: 11,
            cursor: 'pointer',
          }}
        >
          {orientation === 'col' ? <Rows3 size={12} /> : <Columns2 size={12} />}
          <span>{orientation === 'col' ? 'Column' : 'Row'}</span>
        </button>
      </div>

      <div {...stylex.props(orientation === 'col' ? styles.paletteCol : styles.paletteRow)}>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => executeAweContextAction(item.actionKey, stateObj.sourcePanelId)}
            {...stylex.props(styles.paletteBtn)}
          >
            <span>{item.label}</span>
            {item.hint && <span {...stylex.props(styles.hintText)}>{item.hint}</span>}
          </button>
        ))}
      </div>
    </div>
  );
};
