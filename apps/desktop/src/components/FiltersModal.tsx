import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  FileType,
  Folder,
  ListFilter,
  Maximize2,
  Palette,
  RotateCcw,
  Shapes,
  Tag,
  ToggleLeft,
  Weight,
} from 'lucide-react';
import { PraxisButton, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  type ActiveFiltersState,
  DEFAULT_FILTERS,
  useVaultStore,
} from '../store/vaultStore';
import type { MessageKey } from '../i18n/catalog';
import { useI18n } from '../i18n/i18nStore';
import { StudioDialog } from './StudioDialog';
import {
  ColorFilterControl,
  ContentFilterControl,
  CustomFieldsFilterControl,
  DimensionsFilterControl,
  FileTypeFilterControl,
  FoldersFilterControl,
  ShapeFilterControl,
  SizeFilterControl,
  TagsFilterControl,
} from './filters/FilterControls';

type FilterTabId =
  | 'color'
  | 'tags'
  | 'folders'
  | 'shape'
  | 'fileType'
  | 'dimensions'
  | 'size'
  | 'content'
  | 'fields';

const TABS: ReadonlyArray<{ id: FilterTabId; labelKey: MessageKey; icon: React.ReactNode }> = [
  { id: 'color', labelKey: 'filters.color', icon: <Palette size={14} /> },
  { id: 'tags', labelKey: 'filters.tags', icon: <Tag size={14} /> },
  { id: 'folders', labelKey: 'filters.folders', icon: <Folder size={14} /> },
  { id: 'shape', labelKey: 'filters.shape', icon: <Shapes size={14} /> },
  { id: 'fileType', labelKey: 'filters.fileType', icon: <FileType size={14} /> },
  { id: 'dimensions', labelKey: 'filters.dimensions', icon: <Maximize2 size={14} /> },
  { id: 'size', labelKey: 'filters.fileSize', icon: <Weight size={14} /> },
  { id: 'content', labelKey: 'filters.content', icon: <ToggleLeft size={14} /> },
  { id: 'fields', labelKey: 'filters.fields', icon: <ListFilter size={14} /> },
];

const styles = stylex.create({
  split: {
    display: 'flex',
    minHeight: '420px',
    maxHeight: '64vh',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    overflow: 'hidden',
    backgroundColor: praxisVars.surfaceInset,
  },
  rail: {
    width: '176px',
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    padding: '10px 8px',
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: praxisVars.borderSubtle,
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
  },
  railBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    width: '100%',
    padding: '8px 10px',
    borderRadius: praxisVars.radiusControl,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12.5px',
    fontWeight: 500,
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.06)',
      color: praxisVars.textPrimary,
    },
  },
  railBtnActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    color: praxisVars.textPrimary,
    fontWeight: 600,
  },
  railLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
  },
  activeDot: {
    width: '7px',
    height: '7px',
    borderRadius: '999px',
    backgroundColor: praxisVars.accentPrimary,
    flexShrink: 0,
  },
  contentPane: {
    flex: 1,
    minWidth: 0,
    overflowY: 'auto',
    padding: '16px 18px',
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  },
  paneHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: '10px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
  },
  footerRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    gap: '10px',
  },
});

export const FiltersModal: React.FC = () => {
  const { t } = useI18n();
  const isOpen = useVaultStore((s) => s.filtersModalOpen);
  const setOpen = useVaultStore((s) => s.setFiltersModalOpen);
  const filters = useVaultStore((s) => s.filters);
  const facets = useVaultStore((s) => s.facets);
  const tags = useVaultStore((s) => s.tags);
  const tagGroups = useVaultStore((s) => s.tagGroups);
  const folders = useVaultStore((s) => s.folders);
  const fieldDefs = useVaultStore((s) => s.fieldDefs);
  const selectedFolderIds = useVaultStore((s) => s.selectedFolderIds);
  const selectFolders = useVaultStore((s) => s.selectFolders);
  const updateFilters = useVaultStore((s) => s.updateFilters);
  const clearFilters = useVaultStore((s) => s.clearFilters);

  const [activeTab, setActiveTab] = useState<FilterTabId>('color');
  const [draft, setDraft] = useState<ActiveFiltersState>(filters);
  const [draftFolders, setDraftFolders] = useState<string[]>(selectedFolderIds);

  useEffect(() => {
    if (isOpen) {
      setDraft({ ...filters });
      setDraftFolders([...selectedFolderIds]);
    }
  }, [isOpen, filters, selectedFolderIds]);

  const patchDraft = (patch: Partial<ActiveFiltersState>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const tabActiveMap: Record<FilterTabId, boolean> = {
    color: Boolean(draft.colorHex),
    tags: draft.tags.length > 0,
    folders: draftFolders.length > 0,
    shape: draft.shape !== 'any',
    fileType: draft.fileTypes.length > 0,
    dimensions:
      draft.minWidth !== null ||
      draft.maxWidth !== null ||
      draft.minHeight !== null ||
      draft.maxHeight !== null,
    size: draft.minSizeBytes !== null || draft.maxSizeBytes !== null,
    content:
      draft.hasNote !== 'any' ||
      draft.hasLinks !== 'any' ||
      draft.hasComments !== 'any' ||
      draft.hasRelations !== 'any',
    fields: draft.customFields.length > 0,
  };

  const activeTabEntry = TABS.find((tab) => tab.id === activeTab) ?? TABS[0];

  const handleResetTab = () => {
    if (activeTab === 'color') patchDraft({ colorHex: null, colorTolerance: DEFAULT_FILTERS.colorTolerance });
    else if (activeTab === 'tags') patchDraft({ tags: [] });
    else if (activeTab === 'folders') setDraftFolders([]);
    else if (activeTab === 'shape') patchDraft({ shape: 'any' });
    else if (activeTab === 'fileType') patchDraft({ fileTypes: [] });
    else if (activeTab === 'dimensions') {
      patchDraft({ minWidth: null, maxWidth: null, minHeight: null, maxHeight: null });
    } else if (activeTab === 'size') {
      patchDraft({ minSizeBytes: null, maxSizeBytes: null });
    } else if (activeTab === 'content') {
      patchDraft({ hasNote: 'any', hasLinks: 'any', hasComments: 'any', hasRelations: 'any' });
    } else if (activeTab === 'fields') {
      patchDraft({ customFields: [] });
    }
  };

  const handleApply = async () => {
    const foldersChanged =
      draftFolders.length !== selectedFolderIds.length ||
      draftFolders.some((id, i) => selectedFolderIds[i] !== id);
    await updateFilters(draft);
    if (foldersChanged) {
      await selectFolders(draftFolders, draftFolders[0] ?? null);
    }
    setOpen(false);
  };

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={setOpen}
      title={t('filters.title')}
      subtitle="Combine visual color, tag, folder, dimension, and metadata queries."
      width="min(780px, 92vw)"
      footer={
        <div {...stylex.props(styles.footerRow)}>
          <PraxisButton
            label={t('filters.clearAll')}
            variant="ghost"
            icon={<RotateCcw size={13} />}
            onClick={() => {
              setDraft({ ...DEFAULT_FILTERS });
              setDraftFolders([]);
              void clearFilters();
            }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <PraxisButton label={t('common.cancel')} variant="secondary" onClick={() => setOpen(false)} />
            <PraxisButton label={t('common.apply')} variant="primary" onClick={() => void handleApply()} />
          </div>
        </div>
      }
    >
      <div {...stylex.props(styles.split)}>
        <nav {...stylex.props(styles.rail)} aria-label="Filter categories">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              {...stylex.props(styles.railBtn, activeTab === tab.id && styles.railBtnActive)}
            >
              <span {...stylex.props(styles.railLabel)}>
                {tab.icon}
                <span>{t(tab.labelKey)}</span>
              </span>
              {tabActiveMap[tab.id] && <span {...stylex.props(styles.activeDot)} />}
            </button>
          ))}
        </nav>

        <div {...stylex.props(styles.contentPane)}>
          <div {...stylex.props(styles.paneHeader)}>
            <PraxisText size="sm" weight="semibold">
              {t(activeTabEntry.labelKey)}
            </PraxisText>
            {tabActiveMap[activeTab] && (
              <PraxisButton label={t('common.clear')} variant="ghost" onClick={handleResetTab} />
            )}
          </div>

          {activeTab === 'color' && (
            <ColorFilterControl filters={draft} facets={facets} onChange={patchDraft} />
          )}
          {activeTab === 'tags' && (
            <TagsFilterControl
              filters={draft}
              tags={tags}
              tagGroups={tagGroups}
              onChange={patchDraft}
            />
          )}
          {activeTab === 'folders' && (
            <FoldersFilterControl
              folders={folders}
              selectedFolderIds={draftFolders}
              onSelectFolders={setDraftFolders}
            />
          )}
          {activeTab === 'shape' && <ShapeFilterControl filters={draft} onChange={patchDraft} />}
          {activeTab === 'fileType' && (
            <FileTypeFilterControl filters={draft} facets={facets} onChange={patchDraft} />
          )}
          {activeTab === 'dimensions' && (
            <DimensionsFilterControl filters={draft} onChange={patchDraft} />
          )}
          {activeTab === 'size' && <SizeFilterControl filters={draft} onChange={patchDraft} />}
          {activeTab === 'content' && (
            <ContentFilterControl filters={draft} onChange={patchDraft} />
          )}
          {activeTab === 'fields' && (
            <CustomFieldsFilterControl
              filters={draft}
              fieldDefs={fieldDefs}
              onChange={patchDraft}
            />
          )}
        </div>
      </div>
    </StudioDialog>
  );
};
