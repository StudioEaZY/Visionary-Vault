import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ArrowDownUp,
  Check,
  Columns2,
  Eye,
  FolderTree,
  Grid2x2,
  LayoutGrid,
  LayoutList,
  PanelLeft,
  PanelRight,
  RectangleHorizontal,
  Rows3,
  Waves,
} from 'lucide-react';
import {
  Popover,
  PraxisButton,
  PraxisDropdownMenuRadioItem,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSurface,
  PraxisSwitch,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useI18n } from '../../i18n/i18nStore';
import {
  isPanelCollapsed,
  togglePanelDeepCollapse,
} from '../../awe/controllerBridge';
import {
  type DisplayMode,
  type ExtensionDisplayMode,
  type GroupByMode,
  type SortField,
  useVaultStore,
} from '../../store/vaultStore';

const styles = stylex.create({
  panel: {
    width: '318px',
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    fontFamily: praxisVars.fontUi,
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  sectionHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    color: praxisVars.textMuted,
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
  },
  insetPad: {
    padding: '5px',
    borderRadius: praxisVars.radiusPanel,
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  },
  sortGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '4px',
  },
  orderRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: '6px',
    paddingInline: '4px',
    marginTop: '4px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: praxisVars.borderSubtle,
  },
  switchRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '4px 6px',
  },
  inlineLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '7px',
  },
});

const DISPLAY_MODES: Array<{
  value: DisplayMode;
  label: string;
  shortcut: [string, string];
  icon: React.ReactNode;
}> = [
  { value: 'grid', label: 'Grid', shortcut: ['Alt', '1'], icon: <Grid2x2 size={13} /> },
  { value: 'landscape', label: 'Landscape', shortcut: ['Alt', '4'], icon: <RectangleHorizontal size={13} /> },
  { value: 'waterfall', label: 'Waterfall', shortcut: ['Alt', '3'], icon: <Columns2 size={13} /> },
  { value: 'river', label: 'River', shortcut: ['Alt', '6'], icon: <Waves size={13} /> },
  { value: 'list', label: 'List', shortcut: ['Alt', '2'], icon: <LayoutList size={13} /> },
  { value: 'justified', label: 'Justified', shortcut: ['Alt', '5'], icon: <Rows3 size={13} /> },
];

export const ViewOptionsPopover: React.FC = () => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [moreSortOpen, setMoreSortOpen] = useState(false);
  const [moreGroupOpen, setMoreGroupOpen] = useState(false);
  const [, setTick] = useState(0);

  const displayMode = useVaultStore((s) => s.displayMode);
  const setDisplayMode = useVaultStore((s) => s.setDisplayMode);
  const sortField = useVaultStore((s) => s.sortField);
  const sortOrder = useVaultStore((s) => s.sortOrder);
  const setSort = useVaultStore((s) => s.setSort);
  const groupBy = useVaultStore((s) => s.groupBy);
  const setGroupBy = useVaultStore((s) => s.setGroupBy);
  const showName = useVaultStore((s) => s.showName);
  const setShowName = useVaultStore((s) => s.setShowName);
  const extensionDisplay = useVaultStore((s) => s.extensionDisplay);
  const setExtensionDisplay = useVaultStore((s) => s.setExtensionDisplay);

  const leftOpen = !isPanelCollapsed('vvault-sidebar');
  const rightOpen = !isPanelCollapsed('vvault-inspector');

  const sortPrimary: Array<{ value: SortField; label: string }> = [
    { value: 'title', label: t('view.sort.name') },
    { value: 'modified_at', label: t('view.sort.modified') },
    { value: 'created_at', label: t('view.sort.created') },
    { value: 'size_bytes', label: t('view.sort.size') },
    { value: 'random', label: t('view.sort.random') },
  ];

  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      label={t('view.options')}
      placement="below"
      alignment="end"
      padding={3}
      content={
        <div {...stylex.props(styles.panel)}>
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <LayoutGrid size={12} />
              <PraxisText size="xs" weight="semibold" color="muted">
                {t('view.display')}
              </PraxisText>
            </div>
            <PraxisSurface variant="inset" padding="none" noise={false}>
              <div {...stylex.props(styles.insetPad)} role="menu" aria-label={t('view.display')}>
                {DISPLAY_MODES.map((m) => (
                  <PraxisDropdownMenuRadioItem
                    key={m.value}
                    checked={displayMode === m.value}
                    shortcut={m.shortcut}
                    onSelect={() => setDisplayMode(m.value)}
                    label={
                      <span {...stylex.props(styles.inlineLabel)}>
                        {m.icon}
                        <span>{t(`view.display.${m.value}` as 'view.display.grid')}</span>
                      </span>
                    }
                  />
                ))}
              </div>
            </PraxisSurface>
          </div>

          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <ArrowDownUp size={12} />
              <PraxisText size="xs" weight="semibold" color="muted">
                {t('view.sortBy')}
              </PraxisText>
            </div>
            <PraxisSurface variant="inset" padding="none" noise={false}>
              <div {...stylex.props(styles.insetPad)}>
                <div {...stylex.props(styles.sortGrid)}>
                  {sortPrimary.map((sf) => (
                    <PraxisButton
                      key={sf.value}
                      label={sf.label}
                      variant={sortField === sf.value ? 'secondary' : 'ghost'}
                      onClick={() => void setSort(sf.value, sortOrder)}
                    />
                  ))}
                </div>
                <PraxisButton
                  label={moreSortOpen ? 'Hide More...' : 'More...'}
                  variant="ghost"
                  onClick={() => setMoreSortOpen((v) => !v)}
                />
                {moreSortOpen && (
                  <div {...stylex.props(styles.sortGrid)}>
                    <PraxisButton
                      label={t('view.sort.type')}
                      variant={sortField === 'ext' ? 'secondary' : 'ghost'}
                      onClick={() => void setSort('ext', sortOrder)}
                    />
                    <PraxisButton
                      label={t('view.sort.width')}
                      variant={sortField === 'width' ? 'secondary' : 'ghost'}
                      onClick={() => void setSort('width', sortOrder)}
                    />
                  </div>
                )}
                <div {...stylex.props(styles.orderRow)}>
                  <PraxisText size="xs" color="secondary">
                    Order
                  </PraxisText>
                  <PraxisSegmented<'asc' | 'desc'>
                    ariaLabel="Sort order"
                    value={sortOrder}
                    onChange={(ord) => void setSort(sortField, ord)}
                    options={[
                      { value: 'asc', label: 'Asc' },
                      { value: 'desc', label: 'Desc' },
                    ]}
                  />
                </div>
              </div>
            </PraxisSurface>
          </div>

          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <FolderTree size={12} />
              <PraxisText size="xs" weight="semibold" color="muted">
                {t('view.groupBy')}
              </PraxisText>
            </div>
            <PraxisSurface variant="inset" padding="none" noise={false}>
              <div {...stylex.props(styles.insetPad)}>
                <PraxisSegmented<GroupByMode>
                  ariaLabel={t('view.groupBy')}
                  value={
                    (['none', 'folder', 'fileType', 'dateModified'].includes(groupBy)
                      ? groupBy
                      : 'none') as GroupByMode
                  }
                  onChange={setGroupBy}
                  options={[
                    { value: 'none', label: t('common.none') },
                    { value: 'folder', label: t('filters.folders') },
                    { value: 'fileType', label: t('filters.typeShort') },
                    { value: 'dateModified', label: t('view.sort.modified') },
                  ]}
                />
                <PraxisButton
                  label={
                    ['dateCreated', 'size', 'name'].includes(groupBy)
                      ? `More: ${groupBy === 'dateCreated' ? 'Created' : groupBy === 'size' ? 'Size' : 'Name'}`
                      : moreGroupOpen
                        ? 'Hide More...'
                        : 'More Grouping...'
                  }
                  variant={['dateCreated', 'size', 'name'].includes(groupBy) ? 'secondary' : 'ghost'}
                  onClick={() => setMoreGroupOpen((v) => !v)}
                />
                {moreGroupOpen && (
                  <PraxisSegmented<GroupByMode>
                    ariaLabel="Additional group by"
                    value={groupBy}
                    onChange={setGroupBy}
                    options={[
                      { value: 'dateCreated', label: 'Created' },
                      { value: 'size', label: 'Size' },
                      { value: 'name', label: 'Name' },
                    ]}
                  />
                )}
              </div>
            </PraxisSurface>
          </div>

          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <Check size={12} />
              <PraxisText size="xs" weight="semibold" color="muted">
                {t('view.show')}
              </PraxisText>
            </div>
            <PraxisSurface variant="inset" padding="none" noise={false}>
              <div {...stylex.props(styles.insetPad)}>
                <div {...stylex.props(styles.switchRow)}>
                  <span {...stylex.props(styles.inlineLabel)}>
                    <Eye size={13} />
                    <PraxisText size="xs">{t('view.showName')}</PraxisText>
                  </span>
                  <PraxisSwitch label="" checked={showName} onChange={setShowName} />
                </div>

                <div style={{ padding: '4px 6px', display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <PraxisText size="xs" color="secondary">
                    {t('view.showExtension')}
                  </PraxisText>
                  <PraxisSegmented<ExtensionDisplayMode>
                    ariaLabel="Extension label display"
                    value={extensionDisplay}
                    onChange={setExtensionDisplay}
                    options={[
                      { value: 'none', label: 'None' },
                      { value: 'onImage', label: 'Image' },
                      { value: 'belowImage', label: 'Below' },
                      { value: 'onLabel', label: 'Label' },
                    ]}
                  />
                </div>

                <div {...stylex.props(styles.switchRow)}>
                  <span {...stylex.props(styles.inlineLabel)}>
                    <PanelLeft size={13} />
                    <PraxisText size="xs">{t('view.leftSidebar')}</PraxisText>
                  </span>
                  <PraxisSwitch
                    label=""
                    checked={leftOpen}
                    onChange={() => {
                      togglePanelDeepCollapse('vvault-sidebar');
                      setTick((n) => n + 1);
                    }}
                  />
                </div>

                <div {...stylex.props(styles.switchRow)}>
                  <span {...stylex.props(styles.inlineLabel)}>
                    <PanelRight size={13} />
                    <PraxisText size="xs">{t('view.rightSidebar')}</PraxisText>
                  </span>
                  <PraxisSwitch
                    label=""
                    checked={rightOpen}
                    onChange={() => {
                      togglePanelDeepCollapse('vvault-inspector');
                      setTick((n) => n + 1);
                    }}
                  />
                </div>
              </div>
            </PraxisSurface>
          </div>
        </div>
      }
    >
      <PraxisIconButton
        size="sm"
        variant="ghost"
        icon={<LayoutGrid size={14} />}
        ariaLabel={t('view.options')}
      />
    </Popover>
  );
};
