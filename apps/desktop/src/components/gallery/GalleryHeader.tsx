import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Filter,
  FolderTree,
  LayoutGrid,
  PanelLeft,
  PanelRight,
  PictureInPicture2,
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
import { vaultTransport, type SearchMode } from '../../transport';
import { useVaultStore } from '../../store/vaultStore';
import { useAppPreferences } from '../../store/preferencesStore';
import { canvasNative } from '../../canvas/canvasNative';
import { useI18n } from '../../i18n/i18nStore';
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
    backgroundColor: praxisVars.surfacePanel,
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

function findFolderNode(
  nodes: Array<{ id: string; name: string; icon?: string; children: Array<any> }>,
  id: string | null,
): { id: string; name: string; icon?: string } | null {
  if (!id) return null;
  for (const n of nodes) {
    if (n.id === id) return n;
    const found = findFolderNode(n.children, id);
    if (found) return found;
  }
  return null;
}

export const GalleryHeader: React.FC = () => {
  const { t } = useI18n();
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
  const lowConfidenceCount = useVaultStore((s) => s.lowConfidenceCount);
  const expandedConcepts = useVaultStore((s) => s.expandedConcepts);
  const runReverseImageSearch = useVaultStore((s) => s.runReverseImageSearch);
  const showFilterBar = useVaultStore((s) => s.showFilterBar);
  const setShowFilterBar = useVaultStore((s) => s.setShowFilterBar);
  const thumbSize = useVaultStore((s) => s.thumbSize);
  const setThumbSize = useVaultStore((s) => s.setThumbSize);
  const addToast = useVaultStore((s) => s.addToast);
  const labsCanvasMode = useAppPreferences((s) => s.preferences.labsCanvasMode);

  const activeFolderNode =
    activeView === 'folder' && selectedFolderIds.length <= 1
      ? findFolderNode(folders as never, activeFolderId ?? selectedFolderIds[0] ?? null)
      : null;
  const isCanvasFolder = labsCanvasMode && activeFolderNode?.icon === 'canvas';

  const openActiveCanvas = (mini: boolean) => {
    if (!activeFolderNode) return;
    void vaultTransport
      .query<{ id: string }>('canvas.get_by_folder', { folder_id: activeFolderNode.id })
      .then((board) => {
        if (mini) {
          void canvasNative.openMiniWindow(board.id);
        } else {
          window.dispatchEvent(
            new CustomEvent('vvault:open-morphed-canvas', { detail: { boardId: board.id } }),
          );
        }
      })
      .catch((err) => {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      });
  };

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
      return activeFolderNode?.name ?? 'Folder';
    }
    switch (activeView) {
      case 'all':
        return t('common.all');
      case 'uncategorized':
        return t('sidebar.uncategorized');
      case 'untagged':
        return t('sidebar.untagged');
      case 'tags':
        return t('sidebar.tagManager');
      case 'relations':
        return t('sidebar.relationsGraph');
      case 'salvage':
        return t('sidebar.salvageYard');
      case 'trash':
        return t('sidebar.trash');
      case 'relink':
        return t('sidebar.missingRelink');
      default:
        return t('common.all');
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
          ariaLabel={t('gallery.toggleLeftSidebar')}
          shortcut={['Ctrl', '[']}
          onClick={() => togglePanelDeepCollapse('vvault-sidebar')}
        />
        <div {...stylex.props(styles.titleClamp)} title={titleLabel}>
          <PraxisText size="sm" weight="semibold">
            {titleLabel}
          </PraxisText>
        </div>
        {isCanvasFolder && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => openActiveCanvas(false)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: 26,
                padding: '0 9px',
                borderRadius: 6,
                border: `1px solid ${praxisVars.borderStrong}`,
                backgroundColor: 'rgba(71, 158, 245, 0.16)',
                color: '#7cc4fa',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <LayoutGrid size={12} /> Open Canvas
            </button>
            <PraxisIconButton
              size="sm"
              variant="ghost"
              icon={<PictureInPicture2 size={14} />}
              ariaLabel="Open in Mini Canvas"
              onClick={() => openActiveCanvas(true)}
            />
          </div>
        )}
      </div>

      <div {...stylex.props(styles.rightCluster)}>
        <div {...stylex.props(styles.searchBox)}>
          <PraxisTextInput
            type="search"
            value={draftSearch}
            onChange={setDraftSearch}
            placeholder={t('gallery.searchPlaceholder')}
            ariaLabel={t('common.search')}
            leadingIcon={<Search size={13} />}
            clearable
          />
        </div>
        {searchRefining && <PraxisBadge label={t('gallery.semanticRefining')} variant="info" />}
        {!searchRefining && lowConfidenceCount > 0 && searchText.trim().length > 0 && (
          <span
            title={
              expandedConcepts.length > 0
                ? `Broadened via creative concepts: ${expandedConcepts.join(', ')}`
                : 'Low-confidence conceptual fallback matches appended'
            }
          >
            <PraxisBadge label={`Low conf. +${lowConfidenceCount}`} variant="warning" />
          </span>
        )}
        <div {...stylex.props(styles.modeSelect)}>
          <PraxisSelect<SearchMode>
            size="sm"
            ariaLabel={t('common.search')}
            value={searchMode}
            onChange={(val) => void setSearchMode(val)}
            options={[
              { value: 'auto', label: t('gallery.mode.auto') },
              { value: 'hybrid', label: t('gallery.mode.hybrid') },
              { value: 'exact', label: t('gallery.mode.exact') },
              { value: 'fuzzy', label: t('gallery.mode.fuzzy') },
              { value: 'semantic', label: t('gallery.mode.semantic') },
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
          ariaLabel={t('gallery.reverseSearch')}
          onClick={() => visualInputRef.current?.click()}
        />

        <PraxisDivider orientation="vertical" />

        {activeView === 'folder' && (
          <PraxisIconButton
            size="sm"
            variant={includeSubfolders ? 'primary' : 'ghost'}
            icon={<FolderTree size={14} />}
            ariaLabel={t('gallery.includeSubfolders')}
            onClick={() => void setIncludeSubfolders(!includeSubfolders)}
          />
        )}

        <PraxisIconButton
          size="sm"
          variant={showFilterBar ? 'primary' : 'ghost'}
          icon={<Filter size={14} />}
          ariaLabel={t('gallery.toggleFilterBar')}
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
            ariaLabel={t('gallery.zoomOut')}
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
            ariaLabel={t('gallery.zoomIn')}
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
          ariaLabel={t('gallery.toggleRightInspector')}
          shortcut={['Ctrl', ']']}
          onClick={() => togglePanelDeepCollapse('vvault-inspector')}
        />
      </div>
    </header>
  );
};
