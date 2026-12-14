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
} from 'lucide-react';
import { Popover, PraxisSegmented, PraxisSwitch, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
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
  triggerBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '30px',
    height: '30px',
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
  panel: {
    width: '304px',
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
    fontSize: '10.5px',
    fontWeight: 700,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: praxisVars.textMuted,
  },
  insetBox: {
    borderRadius: '8px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '4px',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  modeRow: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 8px',
    borderRadius: '6px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12.5px',
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.06)',
      color: praxisVars.textPrimary,
    },
  },
  modeRowActive: {
    backgroundColor: praxisVars.surfaceElevated,
    color: praxisVars.textPrimary,
    fontWeight: 600,
  },
  kbd: {
    fontSize: '10px',
    fontFamily: praxisVars.fontMono,
    padding: '2px 5px',
    borderRadius: '4px',
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    color: praxisVars.textMuted,
  },
  sortGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '4px',
  },
  pillBtn: {
    padding: '6px 8px',
    borderRadius: '6px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12px',
    fontWeight: 500,
    cursor: 'pointer',
    textAlign: 'center',
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.06)',
      color: praxisVars.textPrimary,
    },
  },
  pillBtnActive: {
    backgroundColor: praxisVars.surfaceElevated,
    color: praxisVars.textPrimary,
    fontWeight: 600,
  },
  orderRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '6px 6px 2px',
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
});

const DISPLAY_MODES: Array<{ value: DisplayMode; label: string; shortcut: string; icon: React.ReactNode }> = [
  { value: 'grid', label: 'Grid', shortcut: 'Alt+1', icon: <Grid2x2 size={13} /> },
  { value: 'landscape', label: 'Landscape', shortcut: 'Alt+4', icon: <RectangleHorizontal size={13} /> },
  { value: 'waterfall', label: 'Waterfall', shortcut: 'Alt+3', icon: <Columns2 size={13} /> },
  { value: 'list', label: 'List', shortcut: 'Alt+2', icon: <LayoutList size={13} /> },
  { value: 'justified', label: 'Justified', shortcut: 'Alt+5', icon: <Rows3 size={13} /> },
];

export const ViewOptionsPopover: React.FC = () => {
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
    { value: 'title', label: 'Name' },
    { value: 'modified_at', label: 'Modified' },
    { value: 'created_at', label: 'Created' },
    { value: 'size_bytes', label: 'Size' },
  ];

  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      placement="below"
      alignment="end"
      padding={3}
      content={
        <div {...stylex.props(styles.panel)}>
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <LayoutGrid size={12} />
              <span>Display</span>
            </div>
            <div {...stylex.props(styles.insetBox)}>
              {DISPLAY_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setDisplayMode(m.value)}
                  {...stylex.props(styles.modeRow, displayMode === m.value && styles.modeRowActive)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    {m.icon}
                    <span>{m.label}</span>
                  </span>
                  <span {...stylex.props(styles.kbd)}>{m.shortcut}</span>
                </button>
              ))}
            </div>
          </div>

          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <ArrowDownUp size={12} />
              <span>Sort By</span>
            </div>
            <div {...stylex.props(styles.insetBox)}>
              <div {...stylex.props(styles.sortGrid)}>
                {sortPrimary.map((sf) => (
                  <button
                    key={sf.value}
                    type="button"
                    onClick={() => void setSort(sf.value, sortOrder)}
                    {...stylex.props(styles.pillBtn, sortField === sf.value && styles.pillBtnActive)}
                  >
                    {sf.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setMoreSortOpen((v) => !v)}
                {...stylex.props(styles.pillBtn)}
              >
                {moreSortOpen ? 'Hide More...' : 'More...'}
              </button>
              {moreSortOpen && (
                <div {...stylex.props(styles.sortGrid)}>
                  <button
                    type="button"
                    onClick={() => void setSort('ext', sortOrder)}
                    {...stylex.props(styles.pillBtn, sortField === 'ext' && styles.pillBtnActive)}
                  >
                    Type
                  </button>
                  <button
                    type="button"
                    onClick={() => void setSort('width', sortOrder)}
                    {...stylex.props(styles.pillBtn, sortField === 'width' && styles.pillBtnActive)}
                  >
                    Width
                  </button>
                </div>
              )}
              <div {...stylex.props(styles.orderRow)}>
                <PraxisText size="xs" color="secondary">
                  Order
                </PraxisText>
                <div style={{ display: 'inline-flex', gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => void setSort(sortField, 'asc')}
                    {...stylex.props(styles.pillBtn, sortOrder === 'asc' && styles.pillBtnActive)}
                  >
                    Asc
                  </button>
                  <button
                    type="button"
                    onClick={() => void setSort(sortField, 'desc')}
                    {...stylex.props(styles.pillBtn, sortOrder === 'desc' && styles.pillBtnActive)}
                  >
                    Desc
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <FolderTree size={12} />
              <span>Group By</span>
            </div>
            <div {...stylex.props(styles.insetBox)}>
              <div style={{ display: 'flex', gap: 2 }}>
                {(
                  [
                    { value: 'none', label: 'None' },
                    { value: 'folder', label: 'Folder' },
                    { value: 'fileType', label: 'Type' },
                    { value: 'dateModified', label: 'Modified' },
                  ] as Array<{ value: GroupByMode; label: string }>
                ).map((gb) => (
                  <button
                    key={gb.value}
                    type="button"
                    onClick={() => setGroupBy(gb.value)}
                    style={{ flex: 1 }}
                    {...stylex.props(styles.pillBtn, groupBy === gb.value && styles.pillBtnActive)}
                  >
                    {gb.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setMoreGroupOpen((v) => !v)}
                  {...stylex.props(
                    styles.pillBtn,
                    ['dateCreated', 'size', 'name'].includes(groupBy) && styles.pillBtnActive,
                  )}
                >
                  More
                </button>
              </div>
              {moreGroupOpen && (
                <div style={{ display: 'flex', gap: 2, marginTop: 4 }}>
                  {(
                    [
                      { value: 'dateCreated', label: 'Created' },
                      { value: 'size', label: 'Size' },
                      { value: 'name', label: 'Name' },
                    ] as Array<{ value: GroupByMode; label: string }>
                  ).map((gb) => (
                    <button
                      key={gb.value}
                      type="button"
                      onClick={() => setGroupBy(gb.value)}
                      style={{ flex: 1 }}
                      {...stylex.props(
                        styles.pillBtn,
                        groupBy === gb.value && styles.pillBtnActive,
                      )}
                    >
                      {gb.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <Check size={12} />
              <span>Show</span>
            </div>
            <div {...stylex.props(styles.insetBox)}>
              <div {...stylex.props(styles.switchRow)}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <Eye size={13} />
                  <span>Name</span>
                </span>
                <PraxisSwitch label="" checked={showName} onChange={setShowName} />
              </div>

              <div style={{ padding: '4px 6px', display: 'flex', flexDirection: 'column', gap: 5 }}>
                <PraxisText size="xs" color="secondary">
                  Extension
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
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <PanelLeft size={13} />
                  <span>Left Sidebar</span>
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
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <PanelRight size={13} />
                  <span>Right Sidebar</span>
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
          </div>
        </div>
      }
    >
      <button type="button" aria-label="View options" title="Display, Sort & Show Options" {...stylex.props(styles.triggerBtn)}>
        <LayoutGrid size={14} />
      </button>
    </Popover>
  );
};
