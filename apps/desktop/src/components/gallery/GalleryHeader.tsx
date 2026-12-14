import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Filter,
  FolderTree,
  PanelLeft,
  PanelRight,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { togglePanelDeepCollapse } from '../../awe/controllerBridge';
import { useVaultStore } from '../../store/vaultStore';
import { ViewOptionsPopover } from './ViewOptionsPopover';

const styles = stylex.create({
  headerBar: {
    height: '46px',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    paddingInline: '12px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    backgroundColor: 'rgba(18, 20, 26, 0.55)',
    backdropFilter: 'blur(12px)',
  },
  leftCluster: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
  },
  rightCluster: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  iconBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '28px',
    height: '28px',
    borderRadius: praxisVars.radiusControl,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.08)',
      color: praxisVars.textPrimary,
    },
  },
  iconBtnActive: {
    color: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  titleText: {
    fontSize: '13px',
    fontWeight: 600,
    color: praxisVars.textPrimary,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  divider: {
    width: '1px',
    height: '16px',
    backgroundColor: praxisVars.borderSubtle,
    marginInline: '2px',
  },
  searchPill: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    width: '205px',
    height: '30px',
    paddingInline: '10px',
    borderRadius: '999px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    color: praxisVars.textMuted,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 0,
    outline: 'none',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '12px',
    fontFamily: praxisVars.fontUi,
  },
  zoomPill: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    height: '30px',
    paddingInline: '8px',
    borderRadius: '999px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
  zoomStepBtn: {
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    cursor: 'pointer',
    ':hover': {
      color: praxisVars.textPrimary,
    },
  },
  zoomRange: {
    width: '78px',
    accentColor: praxisVars.accentPrimary,
    cursor: 'pointer',
  },
  zoomTooltip: {
    position: 'absolute',
    top: '36px',
    left: '50%',
    transform: 'translateX(-50%)',
    padding: '2px 7px',
    borderRadius: '5px',
    backgroundColor: praxisVars.surfaceElevated,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    color: praxisVars.textPrimary,
    fontSize: '10.5px',
    fontFamily: praxisVars.fontMono,
    zIndex: 60,
    pointerEvents: 'none',
  },
});

function findFolderName(
  nodes: Array<{ id: string; name: string; children: Array<{ id: string; name: string; children: never[] }> }>,
  id: string | null,
): string | null {
  if (!id) return null;
  for (const n of nodes) {
    if (n.id === id) return n.name;
    const found = findFolderName(n.children as typeof nodes, id);
    if (found) return found;
  }
  return null;
}

export const GalleryHeader: React.FC = () => {
  const activeView = useVaultStore((s) => s.activeView);
  const activeFolderId = useVaultStore((s) => s.activeFolderId);
  const selectedFolderIds = useVaultStore((s) => s.selectedFolderIds);
  const folders = useVaultStore((s) => s.folders);
  const includeSubfolders = useVaultStore((s) => s.includeSubfolders);
  const setIncludeSubfolders = useVaultStore((s) => s.setIncludeSubfolders);
  const searchText = useVaultStore((s) => s.searchText);
  const setSearchText = useVaultStore((s) => s.setSearchText);
  const showFilterBar = useVaultStore((s) => s.showFilterBar);
  const setShowFilterBar = useVaultStore((s) => s.setShowFilterBar);
  const thumbSize = useVaultStore((s) => s.thumbSize);
  const setThumbSize = useVaultStore((s) => s.setThumbSize);

  const [draftSearch, setDraftSearch] = useState(searchText);
  const [zoomHovered, setZoomHovered] = useState(false);

  useEffect(() => {
    setDraftSearch(searchText);
  }, [searchText]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (draftSearch !== useVaultStore.getState().searchText) {
        void setSearchText(draftSearch);
      }
    }, 180);
    return () => window.clearTimeout(t);
  }, [draftSearch, setSearchText]);

  const titleLabel = (() => {
    if (activeView === 'folder') {
      if (selectedFolderIds.length > 1) return `${selectedFolderIds.length} Folders`;
      return (
        findFolderName(folders as never, activeFolderId ?? selectedFolderIds[0] ?? null) ??
        'Folder'
      );
    }
    switch (activeView) {
      case 'all':
        return 'All';
      case 'uncategorized':
        return 'Uncategorized';
      case 'untagged':
        return 'Untagged';
      case 'tags':
        return 'Tag Manager';
      case 'relations':
        return 'Relations Graph';
      case 'salvage':
        return 'Salvage Yard';
      case 'trash':
        return 'Trash';
      case 'relink':
        return 'Missing / Relink';
      default:
        return 'All';
    }
  })();

  const zoomPercent = Math.round((thumbSize / 164) * 100);

  return (
    <header {...stylex.props(styles.headerBar)}>
      <div {...stylex.props(styles.leftCluster)}>
        <button
          type="button"
          title="Collapse / Expand Left Sidebar (Ctrl+[)"
          aria-label="Toggle Left Sidebar"
          onClick={() => togglePanelDeepCollapse('vvault-sidebar')}
          {...stylex.props(styles.iconBtn)}
        >
          <PanelLeft size={15} />
        </button>
        <span {...stylex.props(styles.titleText)}>{titleLabel}</span>
      </div>

      <div {...stylex.props(styles.rightCluster)}>
        <div {...stylex.props(styles.searchPill)}>
          <Search size={13} />
          <input
            type="search"
            value={draftSearch}
            onChange={(e) => setDraftSearch(e.target.value)}
            placeholder="Search"
            aria-label="Search library"
            {...stylex.props(styles.searchInput)}
          />
        </div>

        <div {...stylex.props(styles.divider)} />

        {activeView === 'folder' && (
          <button
            type="button"
            title="Include Subfolders"
            aria-label="Include Subfolders"
            onClick={() => void setIncludeSubfolders(!includeSubfolders)}
            {...stylex.props(styles.iconBtn, includeSubfolders && styles.iconBtnActive)}
          >
            <FolderTree size={14} />
          </button>
        )}

        <button
          type="button"
          title="Toggle Filter Bar (Ctrl+H)"
          aria-label="Toggle Inline Filter Bar"
          onClick={() => setShowFilterBar(!showFilterBar)}
          {...stylex.props(styles.iconBtn, showFilterBar && styles.iconBtnActive)}
        >
          <Filter size={14} />
        </button>

        <div
          {...stylex.props(styles.zoomPill)}
          onMouseEnter={() => setZoomHovered(true)}
          onMouseLeave={() => setZoomHovered(false)}
        >
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setThumbSize(thumbSize - 20)}
            {...stylex.props(styles.zoomStepBtn)}
          >
            <ZoomOut size={13} />
          </button>
          <input
            type="range"
            min={120}
            max={340}
            step={8}
            value={thumbSize}
            aria-label="Thumbnail zoom"
            onChange={(e) => setThumbSize(Number(e.target.value))}
            {...stylex.props(styles.zoomRange)}
          />
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setThumbSize(thumbSize + 20)}
            {...stylex.props(styles.zoomStepBtn)}
          >
            <ZoomIn size={13} />
          </button>
          {zoomHovered && <span {...stylex.props(styles.zoomTooltip)}>{zoomPercent}%</span>}
        </div>

        <ViewOptionsPopover />

        <div {...stylex.props(styles.divider)} />

        <button
          type="button"
          title="Collapse / Expand Right Inspector (Ctrl+])"
          aria-label="Toggle Right Inspector"
          onClick={() => togglePanelDeepCollapse('vvault-inspector')}
          {...stylex.props(styles.iconBtn)}
        >
          <PanelRight size={15} />
        </button>
      </div>
    </header>
  );
};
