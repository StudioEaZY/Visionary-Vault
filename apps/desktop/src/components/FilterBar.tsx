import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  BookmarkPlus,
  ChevronDown,
  FileType,
  Folder,
  ListPlus,
  Maximize2,
  Palette,
  Pin,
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
import { useI18n } from '../i18n/i18nStore';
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
    flexWrap: 'nowrap',
    gap: '8px',
    paddingInline: '12px',
    paddingBlock: '5px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    fontFamily: praxisVars.fontUi,
  },
  pillsScroll: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: '6px',
    minWidth: 0,
    flex: 1,
    overflowX: 'auto',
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
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textSecondary,
    fontSize: '12px',
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
      borderColor: praxisVars.borderStrong,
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
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    flexShrink: 0,
  },
  countPill: {
    paddingInline: '5px',
    borderRadius: '999px',
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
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
  const { t } = useI18n();
  const filters = useVaultStore((s) => s.filters);
  const facets = useVaultStore((s) => s.facets);
  const tags = useVaultStore((s) => s.tags);
  const tagGroups = useVaultStore((s) => s.tagGroups);
  const folders = useVaultStore((s) => s.folders);
  const fieldDefs = useVaultStore((s) => s.fieldDefs);
  const pinnedFieldIds = useVaultStore((s) => s.pinnedFieldIds);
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
    (filters.hasComments !== 'any' ? 1 : 0) +
    (filters.hasRelations !== 'any' ? 1 : 0);
  const fieldCount = (filters.customFields ?? []).filter(
    (cf) => cf.op === 'exists' || cf.value.trim() !== '',
  ).length;

  const hasAnyActive =
    hasColor ||
    tagCount > 0 ||
    typeCount > 0 ||
    hasDims ||
    hasSize ||
    contentCount > 0 ||
    fieldCount > 0 ||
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
            <span>{t('filters.color')}</span>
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
            <span>{t('filters.tags')}</span>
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
            <span>{t('filters.folders')}</span>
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
            <span>{t('filters.typeShort')}</span>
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
            <span>{t('filters.dimensions')}</span>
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
            <span>{t('filters.sizeShort')}</span>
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
            <span>{t('filters.content')}</span>
            {contentCount > 0 && <span {...stylex.props(styles.countPill)}>{contentCount}</span>}
            <ChevronDown size={11} />
          </button>
        </Popover>

        {fieldDefs
          .filter((def) => pinnedFieldIds.includes(def.id))
          .map((def) => {
            const cur = (filters.customFields ?? []).find((cf) => cf.key === def.key);
            const isActive = Boolean(cur && (cur.op === 'exists' || cur.value.trim() !== ''));
            const setFieldVal = (val: string) => {
              const rest = (filters.customFields ?? []).filter((cf) => cf.key !== def.key);
              if (val.trim()) {
                rest.push({
                  key: def.key,
                  value: val.trim(),
                  op: def.field_type === 'rating' || def.field_type === 'number' ? 'gte' : 'contains',
                });
              }
              void updateFilters({ customFields: rest });
            };
            return (
              <Popover
                key={`pinned-${def.id}`}
                isOpen={openPop === `pin:${def.id}`}
                onOpenChange={(open) => setOpenPop(open ? `pin:${def.id}` : null)}
                label={`Filter by ${def.label}`}
                placement="below"
                alignment="start"
                padding={3}
                content={
                  <div style={{ width: 220, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {def.field_type === 'dropdown' && def.options.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setFieldVal('');
                            setOpenPop(null);
                          }}
                          {...stylex.props(styles.pill, !isActive && styles.pillActive)}
                          style={{ justifyContent: 'space-between' }}
                        >
                          <span>All</span>
                        </button>
                        {def.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => {
                              setFieldVal(opt);
                              setOpenPop(null);
                            }}
                            {...stylex.props(styles.pill, cur?.value === opt && styles.pillActive)}
                            style={{ justifyContent: 'space-between' }}
                          >
                            <span>{opt}</span>
                          </button>
                        ))}
                      </div>
                    ) : def.field_type === 'boolean' ? (
                      <div style={{ display: 'flex', gap: 4 }}>
                        {[
                          { v: '', l: 'All' },
                          { v: 'true', l: 'Yes' },
                          { v: 'false', l: 'No' },
                        ].map((o) => (
                          <button
                            key={o.l}
                            type="button"
                            onClick={() => {
                              setFieldVal(o.v);
                              setOpenPop(null);
                            }}
                            {...stylex.props(styles.pill, (cur?.value ?? '') === o.v && styles.pillActive)}
                          >
                            <span>{o.l}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <PraxisTextInput
                        value={cur?.value ?? ''}
                        onChange={setFieldVal}
                        placeholder={def.field_type === 'rating' ? 'Min rating (1-5)' : `Filter ${def.label}...`}
                        ariaLabel={`Filter ${def.label}`}
                        clearable
                      />
                    )}
                  </div>
                }
              >
                <button
                  type="button"
                  {...stylex.props(styles.pill, isActive && styles.pillActive)}
                >
                  <Pin size={11} />
                  <span>
                    {def.label}: {isActive ? (cur?.value || 'Set') : 'All'}
                  </span>
                  <ChevronDown size={11} />
                </button>
              </Popover>
            );
          })}

        {fieldDefs.length > 0 && (
          <Popover
            isOpen={openPop === 'fields'}
            onOpenChange={(open) => setOpenPop(open ? 'fields' : null)}
            label="Custom fields filter"
            placement="below"
            alignment="start"
            padding={3}
            content={
              <div {...stylex.props(styles.popWrap)} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {fieldDefs.map((def) => {
                  const existing = (filters.customFields ?? []).find((cf) => cf.key === def.key);
                  const currentVal = existing?.value ?? '';
                  return (
                    <div key={def.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: praxisVars.textSecondary }}>
                        {def.label}
                      </span>
                      <PraxisTextInput
                        value={currentVal}
                        placeholder={def.field_type === 'rating' ? 'Min 1-5' : `Filter ${def.label}...`}
                        ariaLabel={`Filter by ${def.label}`}
                        onChange={(val) => {
                          const rest = (filters.customFields ?? []).filter((cf) => cf.key !== def.key);
                          if (val.trim()) {
                            rest.push({
                              key: def.key,
                              value: val,
                              op: def.field_type === 'rating' || def.field_type === 'number' ? 'gte' : 'contains',
                            });
                          }
                          void updateFilters({ customFields: rest });
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            }
          >
            <button
              type="button"
              {...stylex.props(styles.pill, fieldCount > 0 && styles.pillActive)}
            >
              <ListPlus size={12} />
              <span>{t('filters.fields')}</span>
              {fieldCount > 0 && <span {...stylex.props(styles.countPill)}>{fieldCount}</span>}
              <ChevronDown size={11} />
            </button>
          </Popover>
        )}
      </div>

      <div {...stylex.props(styles.rightControls)}>
        <PraxisSegmented<ShapeFilter>
          ariaLabel="Shape orientation filter"
          value={filters.shape}
          onChange={(shape) => void updateFilters({ shape })}
          options={[
            { value: 'any', label: t('common.all') },
            { value: 'horizontal', label: t('filters.shape.wide'), icon: <RectangleHorizontal size={12} /> },
            { value: 'vertical', label: t('filters.shape.tall'), icon: <RectangleVertical size={12} /> },
            { value: 'square', label: t('filters.shape.square'), icon: <Square size={11} /> },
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
          <span>{t('filters.saveSmart')}</span>
        </button>

        <button
          type="button"
          title="Open Full Filters Dialog (Ctrl+Shift+F)"
          onClick={() => setFiltersModalOpen(true)}
          {...stylex.props(styles.pill)}
        >
          <SlidersHorizontal size={12} />
          <span>{t('filters.modal')}</span>
        </button>

        {saveOpen && (
          <StudioDialog
            isOpen={true}
            onOpenChange={(open) => {
              if (!open) setSaveOpen(false);
            }}
            title={t('filters.saveSmartTitle')}
            subtitle={t('filters.saveSmartSubtitle')}
            width="min(400px, 92vw)"
            footer={
              <>
                <PraxisButton label={t('common.cancel')} variant="ghost" onClick={() => setSaveOpen(false)} />
                <PraxisButton
                  label={t('filters.saveSmartTitle')}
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
              placeholder={t('filters.saveSmartPlaceholder')}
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
            <span>{t('common.clearAll')}</span>
          </button>
        )}
      </div>
    </div>
  );
};
