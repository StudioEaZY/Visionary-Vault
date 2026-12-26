import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Filter,
  FolderTree,
  PanelLeft,
  PanelRight,
  ScanSearch,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisDivider,
  PraxisIconButton,
  PraxisSelect,
  PraxisSlider,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { togglePanelDeepCollapse } from '../../awe/controllerBridge';
import type { SearchMode } from '../../transport';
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
  titleClamp: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  searchBox: {
    width: '195px',
    minWidth: '130px',
  },
  modeSelect: {
    width: '94px',
    flexShrink: 0,
  },
  zoomCluster: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
  },
  zoomTrackWrap: {
    width: '92px',
    display: 'flex',
    alignItems: 'center',
  },
  zoomTooltip: {
    position: 'absolute',
    top: '34px',
    left: '50%',
    transform: 'translateX(-50%)',
    padding: '2px 7px',
    borderRadius: praxisVars.radiusControl,
    backgroundColor: praxisVars.surfaceElevated,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 6px 18px rgba(0, 0, 0, 0.42)',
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
  const searchMode = useVaultStore((s) => s.searchMode);
  const setSearchMode = useVaultStore((s) => s.setSearchMode);
  const searchRefining = useVaultStore((s) => s.searchRefining);
  const runReverseImageSearch = useVaultStore((s) => s.runReverseImageSearch);
  const showFilterBar = useVaultStore((s) => s.showFilterBar);
  const setShowFilterBar = useVaultStore((s) => s.setShowFilterBar);
  const thumbSize = useVaultStore((s) => s.thumbSize);
  const setThumbSize = useVaultStore((s) => s.setThumbSize);

  const [draftSearch, setDraftSearch] = useState(searchText);
  const [zoomHovered, setZoomHovered] = useState(false);
  const visualInputRef = useRef<HTMLInputElement>(null);

  const handleVisualPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      if (dataUrl) {
        void runReverseImageSearch({
          imageBase64: dataUrl,
          label: file.name,
          mode: 'all',
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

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
        <PraxisIconButton
          size="sm"
          variant="ghost"
          icon={<PanelLeft size={15} />}
          ariaLabel="Toggle Left Sidebar"
          shortcut={['Ctrl', '[']}
          onClick={() => togglePanelDeepCollapse('vvault-sidebar')}
        />
        <div {...stylex.props(styles.titleClamp)} title={titleLabel}>
          <PraxisText size="sm" weight="semibold">
            {titleLabel}
          </PraxisText>
        </div>
      </div>

      <div {...stylex.props(styles.rightCluster)}>
        <div {...stylex.props(styles.searchBox)}>
          <PraxisTextInput
            type="search"
            value={draftSearch}
            onChange={setDraftSearch}
            placeholder="Search"
            ariaLabel="Search library"
            leadingIcon={<Search size={13} />}
            clearable
          />
        </div>
        {searchRefining && <PraxisBadge label="Semantic..." variant="info" />}
        <div {...stylex.props(styles.modeSelect)}>
          <PraxisSelect<SearchMode>
            size="sm"
            ariaLabel="Search mode"
            value={searchMode}
            onChange={(val) => void setSearchMode(val)}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'hybrid', label: 'Hybrid' },
              { value: 'exact', label: 'Exact' },
              { value: 'fuzzy', label: 'Fuzzy' },
              { value: 'semantic', label: 'Semantic' },
            ]}
            fullWidth
          />
        </div>
        <input
          ref={visualInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleVisualPick}
        />
        <PraxisIconButton
          size="sm"
          variant="ghost"
          icon={<ScanSearch size={14} />}
          ariaLabel="Visual Reverse Image Search"
          onClick={() => visualInputRef.current?.click()}
        />

        <PraxisDivider orientation="vertical" />

        {activeView === 'folder' && (
          <PraxisIconButton
            size="sm"
            variant={includeSubfolders ? 'primary' : 'ghost'}
            icon={<FolderTree size={14} />}
            ariaLabel="Include Subfolders"
            onClick={() => void setIncludeSubfolders(!includeSubfolders)}
          />
        )}

        <PraxisIconButton
          size="sm"
          variant={showFilterBar ? 'primary' : 'ghost'}
          icon={<Filter size={14} />}
          ariaLabel="Toggle Inline Filter Bar"
          shortcut={['Ctrl', 'H']}
          onClick={() => setShowFilterBar(!showFilterBar)}
        />

        <div
          {...stylex.props(styles.zoomCluster)}
          onMouseEnter={() => setZoomHovered(true)}
          onMouseLeave={() => setZoomHovered(false)}
        >
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<ZoomOut size={13} />}
            ariaLabel="Zoom out"
            onClick={() => setThumbSize(thumbSize - 20)}
          />
          <div {...stylex.props(styles.zoomTrackWrap)}>
            <PraxisSlider
              ariaLabel="Thumbnail zoom"
              hideReadout
              min={120}
              max={340}
              step={8}
              value={thumbSize}
              defaultValue={164}
              onChange={(val: number | [number, number]) =>
                setThumbSize(Array.isArray(val) ? val[0] : val)
              }
            />
          </div>
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<ZoomIn size={13} />}
            ariaLabel="Zoom in"
            onClick={() => setThumbSize(thumbSize + 20)}
          />
          {zoomHovered && (
            <span {...stylex.props(styles.zoomTooltip)}>
              <PraxisText type="code" size="xs">
                {zoomPercent}%
              </PraxisText>
            </span>
          )}
        </div>

        <ViewOptionsPopover />

        <PraxisDivider orientation="vertical" />

        <PraxisIconButton
          size="sm"
          variant="ghost"
          icon={<PanelRight size={15} />}
          ariaLabel="Toggle Right Inspector"
          shortcut={['Ctrl', ']']}
          onClick={() => togglePanelDeepCollapse('vvault-inspector')}
        />
      </div>
    </header>
  );
};
