import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  BookmarkPlus,
  ChevronDown,
  FileType,
  Folder,
  Maximize2,
  Palette,
  RectangleHorizontal,
  RectangleVertical,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Tag,
  ToggleLeft,
  Weight,
} from 'lucide-react';
import { Popover, PraxisButton, PraxisSegmented, PraxisTextInput } from '@praxis/core';
import { StudioDialog } from './StudioDialog';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  DEFAULT_FILTERS,
  type ShapeFilter,
  useVaultStore,
} from '../store/vaultStore';
import {
  ColorFilterControl,
  ContentFilterControl,
  DimensionsFilterControl,
  FileTypeFilterControl,
  FoldersFilterControl,
  SizeFilterControl,
  TagsFilterControl,
} from './filters/FilterControls';

const styles = stylex.create({
  bar: {
    minHeight: '40px',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: '8px',
    paddingInline: '12px',
    paddingBlock: '6px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    backgroundColor: 'rgba(18, 20, 26, 0.42)',
    fontFamily: praxisVars.fontUi,
  },
  pillsScroll: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '6px',
    minWidth: 0,
    flex: 1,
    paddingBlock: '2px',
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '26px',
    paddingInline: '9px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    color: praxisVars.textSecondary,
    fontSize: '12px',
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.08)',
      color: praxisVars.textPrimary,
    },
  },
  pillActive: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
  },
  colorDot: {
    width: '9px',
    height: '9px',
    borderRadius: '999px',
    border: '1px solid rgba(255,255,255,0.4)',
    flexShrink: 0,
  },
  countPill: {
    paddingInline: '5px',
    borderRadius: '999px',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    fontSize: '10.5px',
    fontWeight: 600,
    lineHeight: '15px',
  },
  popWrap: {
    width: '280px',
    maxHeight: '360px',
    overflowY: 'auto',
  },
  rightControls: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0,
  },
  clearBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '26px',
    paddingInline: '9px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(239, 68, 68, 0.35)',
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    color: '#fca5a5',
    fontSize: '11.5px',
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    ':hover': {
      backgroundColor: 'rgba(239, 68, 68, 0.2)',
    },
  },
});

export const FilterBar: React.FC = () => {
  const filters = useVaultStore((s) => s.filters);
  const facets = useVaultStore((s) => s.facets);
  const tags = useVaultStore((s) => s.tags);
  const tagGroups = useVaultStore((s) => s.tagGroups);
  const folders = useVaultStore((s) => s.folders);
  const selectedFolderIds = useVaultStore((s) => s.selectedFolderIds);
  const selectFolders = useVaultStore((s) => s.selectFolders);
  const updateFilters = useVaultStore((s) => s.updateFilters);
  const clearFilters = useVaultStore((s) => s.clearFilters);
  const createSmartFolder = useVaultStore((s) => s.createSmartFolder);
  const [saveOpen, setSaveOpen] = useState(false);
  const [smartName, setSmartName] = useState('');
  const setFiltersModalOpen = useVaultStore((s) => s.setFiltersModalOpen);

  const [openPop, setOpenPop] = useState<string | null>(null);

  const hasColor = Boolean(filters.colorHex);
  const tagCount = filters.tags.length;
  const folderCount = selectedFolderIds.length;
  const typeCount = filters.fileTypes.length;
  const hasDims =
    filters.minWidth !== null ||
    filters.maxWidth !== null ||
    filters.minHeight !== null ||
    filters.maxHeight !== null;
  const hasSize = filters.minSizeBytes !== null || filters.maxSizeBytes !== null;
  const contentCount =
    (filters.hasNote !== 'any' ? 1 : 0) +
    (filters.hasLinks !== 'any' ? 1 : 0) +
    (filters.hasComments !== 'any' ? 1 : 0);

  const hasAnyActive =
    hasColor ||
    tagCount > 0 ||
    typeCount > 0 ||
    hasDims ||
    hasSize ||
    contentCount > 0 ||
    filters.shape !== DEFAULT_FILTERS.shape;

  return (
    <div {...stylex.props(styles.bar)}>
      <div {...stylex.props(styles.pillsScroll)}>
        <Popover
          isOpen={openPop === 'color'}
          onOpenChange={(open) => setOpenPop(open ? 'color' : null)}
          label="Color filter"
          placement="below"
          alignment="start"
          padding={3}
          content={
            <div {...stylex.props(styles.popWrap)}>
              <ColorFilterControl
                filters={filters}
                facets={facets}
                onChange={(patch) => void updateFilters(patch)}
              />
            </div>
          }
        >
          <button
            type="button"
            {...stylex.props(styles.pill, hasColor && styles.pillActive)}
          >
            {filters.colorHex ? (
              <span
                {...stylex.props(styles.colorDot)}
                style={{ backgroundColor: filters.colorHex }}
              />
            ) : (
              <Palette size={12} />
            )}
            <span>Color</span>
            <ChevronDown size={11} />
          </button>
        </Popover>

        <Popover
          isOpen={openPop === 'tags'}
          onOpenChange={(open) => setOpenPop(open ? 'tags' : null)}
          label="Tags filter"
          placement="below"
          alignment="start"
          padding={3}
          content={
            <div {...stylex.props(styles.popWrap)}>
              <TagsFilterControl
                filters={filters}
                tags={tags}
                tagGroups={tagGroups}
                onChange={(patch) => void updateFilters(patch)}
              />
            </div>
          }
        >
          <button
            type="button"
            {...stylex.props(styles.pill, tagCount > 0 && styles.pillActive)}
          >
            <Tag size={12} />
            <span>Tags</span>
            {tagCount > 0 && <span {...stylex.props(styles.countPill)}>{tagCount}</span>}
            <ChevronDown size={11} />
          </button>
        </Popover>

        <Popover
          isOpen={openPop === 'folders'}
          onOpenChange={(open) => setOpenPop(open ? 'folders' : null)}
          label="Folders filter"
          placement="below"
          alignment="start"
          padding={3}
          content={
            <div {...stylex.props(styles.popWrap)}>
              <FoldersFilterControl
                folders={folders}
                selectedFolderIds={selectedFolderIds}
                onSelectFolders={(ids) => void selectFolders(ids, ids[0] ?? null)}
              />
            </div>
          }
        >
          <button
            type="button"
            {...stylex.props(styles.pill, folderCount > 0 && styles.pillActive)}
          >
            <Folder size={12} />
            <span>Folders</span>
            {folderCount > 0 && <span {...stylex.props(styles.countPill)}>{folderCount}</span>}
            <ChevronDown size={11} />
          </button>
        </Popover>

        <Popover
          isOpen={openPop === 'fileType'}
          onOpenChange={(open) => setOpenPop(open ? 'fileType' : null)}
          label="File type filter"
          placement="below"
          alignment="start"
          padding={3}
          content={
            <div {...stylex.props(styles.popWrap)}>
              <FileTypeFilterControl
                filters={filters}
                facets={facets}
                onChange={(patch) => void updateFilters(patch)}
              />
            </div>
          }
        >
          <button
            type="button"
            {...stylex.props(styles.pill, typeCount > 0 && styles.pillActive)}
          >
            <FileType size={12} />
            <span>Type</span>
            {typeCount > 0 && <span {...stylex.props(styles.countPill)}>{typeCount}</span>}
            <ChevronDown size={11} />
          </button>
        </Popover>

        <Popover
          isOpen={openPop === 'dims'}
          onOpenChange={(open) => setOpenPop(open ? 'dims' : null)}
          label="Dimensions filter"
          placement="below"
          alignment="start"
          padding={3}
          content={
            <div {...stylex.props(styles.popWrap)}>
              <DimensionsFilterControl
                filters={filters}
                onChange={(patch) => void updateFilters(patch)}
              />
            </div>
          }
        >
          <button
            type="button"
            {...stylex.props(styles.pill, hasDims && styles.pillActive)}
          >
            <Maximize2 size={12} />
            <span>Dimensions</span>
            <ChevronDown size={11} />
          </button>
        </Popover>

        <Popover
          isOpen={openPop === 'size'}
          onOpenChange={(open) => setOpenPop(open ? 'size' : null)}
          label="File size filter"
          placement="below"
          alignment="start"
          padding={3}
          content={
            <div {...stylex.props(styles.popWrap)}>
              <SizeFilterControl
                filters={filters}
                onChange={(patch) => void updateFilters(patch)}
              />
            </div>
          }
        >
          <button
            type="button"
            {...stylex.props(styles.pill, hasSize && styles.pillActive)}
          >
            <Weight size={12} />
            <span>Size</span>
            <ChevronDown size={11} />
          </button>
        </Popover>

        <Popover
          isOpen={openPop === 'content'}
          onOpenChange={(open) => setOpenPop(open ? 'content' : null)}
          label="Content filter"
          placement="below"
          alignment="start"
          padding={3}
          content={
            <div {...stylex.props(styles.popWrap)}>
              <ContentFilterControl
                filters={filters}
                onChange={(patch) => void updateFilters(patch)}
              />
            </div>
          }
        >
          <button
            type="button"
            {...stylex.props(styles.pill, contentCount > 0 && styles.pillActive)}
          >
            <ToggleLeft size={12} />
            <span>Content</span>
            {contentCount > 0 && <span {...stylex.props(styles.countPill)}>{contentCount}</span>}
            <ChevronDown size={11} />
          </button>
        </Popover>
      </div>

      <div {...stylex.props(styles.rightControls)}>
        <PraxisSegmented<ShapeFilter>
          ariaLabel="Shape orientation filter"
          value={filters.shape}
          onChange={(shape) => void updateFilters({ shape })}
          options={[
            { value: 'any', label: 'All' },
            { value: 'horizontal', label: 'Wide', icon: <RectangleHorizontal size={12} /> },
            { value: 'vertical', label: 'Tall', icon: <RectangleVertical size={12} /> },
            { value: 'square', label: 'Square', icon: <Square size={11} /> },
          ]}
        />

        <button
          type="button"
          title="Save current search and filters as a Smart Folder"
          onClick={() => {
            setSmartName('');
            setSaveOpen(true);
          }}
          {...stylex.props(styles.pill)}
        >
          <BookmarkPlus size={12} />
          <span>Save</span>
        </button>

        <button
          type="button"
          title="Open Full Filters Dialog (Ctrl+Shift+F)"
          onClick={() => setFiltersModalOpen(true)}
          {...stylex.props(styles.pill)}
        >
          <SlidersHorizontal size={12} />
          <span>Modal</span>
        </button>

        {saveOpen && (
          <StudioDialog
            isOpen={true}
            onOpenChange={(open) => {
              if (!open) setSaveOpen(false);
            }}
            title="Save Smart Folder"
            subtitle="Re-run this search and filter set with one click from the sidebar."
            width="min(400px, 92vw)"
            footer={
              <>
                <PraxisButton label="Cancel" variant="ghost" onClick={() => setSaveOpen(false)} />
                <PraxisButton
                  label="Save Smart Folder"
                  variant="primary"
                  isDisabled={!smartName.trim()}
                  onClick={() => {
                    void createSmartFolder(smartName.trim()).then(() => {
                      setSaveOpen(false);
                      setSmartName('');
                    });
                  }}
                />
              </>
            }
          >
            <PraxisTextInput
              placeholder="e.g. Dark UI References"
              value={smartName}
              onChange={setSmartName}
              onEnter={() => {
                if (smartName.trim()) {
                  void createSmartFolder(smartName.trim()).then(() => {
                    setSaveOpen(false);
                    setSmartName('');
                  });
                }
              }}
            />
          </StudioDialog>
        )}

        {hasAnyActive && (
          <button
            type="button"
            onClick={() => void clearFilters()}
            {...stylex.props(styles.clearBtn)}
          >
            <RotateCcw size={11} />
            <span>Clear All</span>
          </button>
        )}
      </div>
    </div>
  );
};
