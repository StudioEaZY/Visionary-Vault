import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDownUp,
  Command,
  FolderOpen,
  Redo2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  PraxisAdaptiveDialog,
  PraxisBadge,
  PraxisButton,
  PraxisDropdownMenuDivider,
  PraxisDropdownMenuItem,
  PraxisHeading,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSlider,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
  PraxisToggleButton,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { FilterBar } from '../components/FilterBar';
import { GalleryCard } from '../components/GalleryCard';
import { RelationsGraphView } from '../views/RelationsGraphView';
import { SalvageYardView } from '../views/SalvageYardView';
import { TagManagerView } from '../views/TagManagerView';
import { TrashView } from '../views/TrashView';
import { vaultTransport, type EntryCardDto } from '../transport';
import {
  type DisplayMode,
  type SortField,
  useVaultStore,
} from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  toolbar: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '10px 12px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    backgroundColor: 'rgba(255, 255, 255, 0.02)',
  },
  toolbarTop: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  toolbarSub: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    flexWrap: 'wrap',
  },
  viewport: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: '12px',
    position: 'relative',
  },
  emptyCenter: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '12px',
    textAlign: 'center',
    padding: '24px',
  },
  gridRow: {
    display: 'grid',
    gap: '12px',
    width: '100%',
    alignItems: 'start',
  },
  justifiedRow: {
    display: 'flex',
    gap: '10px',
    width: '100%',
    alignItems: 'stretch',
  },
  relinkList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  relinkInner: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  ctxMenu: {
    position: 'fixed',
    zIndex: 860,
    minWidth: '190px',
    padding: '4px',
    borderRadius: praxisVars.radiusPanel,
    backgroundColor: praxisVars.surfacePanel,
    backgroundImage: praxisVars.panelGradient,
    backdropFilter: praxisVars.backdropFilter,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    boxShadow: '0 16px 40px rgba(0, 0, 0, 0.52)',
  },
});

const SORT_OPTIONS: ReadonlyArray<{ value: SortField; label: string }> = [
  { value: 'modified_at', label: 'Modified' },
  { value: 'created_at', label: 'Created' },
  { value: 'title', label: 'Title' },
  { value: 'size_bytes', label: 'Size' },
  { value: 'ext', label: 'Type' },
  { value: 'width', label: 'Width' },
];

export const GalleryPanel: React.FC = () => {
  const connected = useVaultStore((s) => s.connected);
  const connectionError = useVaultStore((s) => s.connectionError);
  const stats = useVaultStore((s) => s.stats);
  const activeView = useVaultStore((s) => s.activeView);
  const relinkQueue = useVaultStore((s) => s.relinkQueue);
  const scanProgress = useVaultStore((s) => s.scanProgress);
  const searchText = useVaultStore((s) => s.searchText);
  const filters = useVaultStore((s) => s.filters);
  const sortField = useVaultStore((s) => s.sortField);
  const sortOrder = useVaultStore((s) => s.sortOrder);
  const displayMode = useVaultStore((s) => s.displayMode);
  const thumbSize = useVaultStore((s) => s.thumbSize);
  const showFilterBar = useVaultStore((s) => s.showFilterBar);
  const totalCount = useVaultStore((s) => s.totalCount);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const folders = useVaultStore((s) => s.folders);

  const bootstrap = useVaultStore((s) => s.bootstrap);
  const setSearchText = useVaultStore((s) => s.setSearchText);
  const setShowFilterBar = useVaultStore((s) => s.setShowFilterBar);
  const setDisplayMode = useVaultStore((s) => s.setDisplayMode);
  const setSort = useVaultStore((s) => s.setSort);
  const setThumbSize = useVaultStore((s) => s.setThumbSize);
  const setVaultModalOpen = useVaultStore((s) => s.setVaultModalOpen);
  const setEagleModalOpen = useVaultStore((s) => s.setEagleModalOpen);
  const setCommandPaletteOpen = useVaultStore((s) => s.setCommandPaletteOpen);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const selectEntry = useVaultStore((s) => s.selectEntry);
  const ensureRangeLoaded = useVaultStore((s) => s.ensureRangeLoaded);
  const undo = useVaultStore((s) => s.undo);
  const redo = useVaultStore((s) => s.redo);
  const softDeleteEntries = useVaultStore((s) => s.softDeleteEntries);
  const renameEntryOnDisk = useVaultStore((s) => s.renameEntryOnDisk);
  const assignEntriesToFolder = useVaultStore((s) => s.assignEntriesToFolder);
  const runDotOp = useVaultStore((s) => s.runDotOp);
  const addToast = useVaultStore((s) => s.addToast);

  const [draftSearch, setDraftSearch] = useState(searchText);
  useEffect(() => {
    setDraftSearch(searchText);
  }, [searchText]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (draftSearch !== useVaultStore.getState().searchText) {
        void setSearchText(draftSearch);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [draftSearch, setSearchText]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(800);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => setViewportWidth(Math.max(240, el.clientWidth - 24));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [dismissedEagleBanner, setDismissedEagleBanner] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    entryId: number;
  } | null>(null);
  const [renameDialog, setRenameDialog] = useState<{
    open: boolean;
    entryId: number;
    filename: string;
  }>({ open: false, entryId: 0, filename: '' });

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [ctxMenu]);

  const cols = useMemo(() => {
    if (displayMode === 'list') return 1;
    const minCard = displayMode === 'landscape' ? Math.max(220, thumbSize * 1.25) : thumbSize;
    return Math.max(1, Math.floor((viewportWidth + 12) / (minCard + 12)));
  }, [displayMode, thumbSize, viewportWidth]);

  const rowCount = useMemo(() => {
    if (totalCount === 0) return 0;
    return Math.ceil(totalCount / cols);
  }, [totalCount, cols]);

  const estimatedRowHeight = useMemo(() => {
    if (displayMode === 'list') return 52;
    const colWidth = (viewportWidth - (cols - 1) * 12) / cols;
    if (displayMode === 'landscape') return Math.round(colWidth * (9 / 16)) + 58;
    if (displayMode === 'justified') return Math.round(thumbSize * 0.88) + 60;
    if (displayMode === 'waterfall') return Math.round(colWidth * 1.05) + 58;
    return Math.round(colWidth) + 58;
  }, [cols, displayMode, thumbSize, viewportWidth]);

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => viewportRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
  });

  const virtualRows = rowVirtualizer.getVirtualItems();

  useEffect(() => {
    if (virtualRows.length === 0) return;
    const firstRow = virtualRows[0].index;
    const lastRow = virtualRows[virtualRows.length - 1].index;
    const startIdx = firstRow * cols;
    const endIdx = (lastRow + 1) * cols + cols * 2;
    ensureRangeLoaded(startIdx, endIdx);
  }, [virtualRows, cols, ensureRangeLoaded, totalCount]);

  const activeFilterCount =
    filters.tags.length +
    filters.fileTypes.length +
    (filters.colorHex ? 1 : 0) +
    (filters.shape !== 'any' ? 1 : 0) +
    (filters.hasNote !== 'any' ? 1 : 0) +
    (filters.hasLinks !== 'any' ? 1 : 0);

  const handleCardSelect = (entryId: number, index: number, e: React.MouseEvent) => {
    void selectEntry(entryId, index, {
      ctrl: e.ctrlKey || e.metaKey,
      shift: e.shiftKey,
    });
  };

  const handleCardContextMenu = (entryId: number, e: React.MouseEvent) => {
    e.preventDefault();
    if (!selectedIds.includes(entryId)) {
      const matchEntry = Object.entries(cardsByIndex).find(([, c]) => c.id === entryId);
      const idx = matchEntry ? Number(matchEntry[0]) : 0;
      void selectEntry(entryId, idx);
    }
    setCtxMenu({ x: e.clientX, y: e.clientY, entryId });
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const firstFolder = folders[0];

  const renderVirtualRowCards = (rowIdx: number) => {
    const items: Array<{ card: EntryCardDto | undefined; index: number }> = [];
    for (let c = 0; c < cols; c += 1) {
      const idx = rowIdx * cols + c;
      if (idx < totalCount) {
        items.push({ card: cardsByIndex[idx], index: idx });
      }
    }

    if (displayMode === 'justified') {
      const targetH = Math.round(thumbSize * 0.88);
      return (
        <div {...stylex.props(styles.justifiedRow)}>
          {items.map(({ card, index }) => {
            if (!card) {
              return <div key={`ph-${index}`} style={{ flex: 1, height: targetH + 46 }} />;
            }
            const aspect = card.w > 0 && card.h > 0 ? Math.max(0.55, Math.min(2.2, card.w / card.h)) : 1;
            return (
              <div key={card.id} style={{ flex: aspect, minWidth: 90 }}>
                <GalleryCard
                  card={card}
                  index={index}
                  selected={selectedSet.has(card.id)}
                  mode="justified"
                  boxHeight={targetH}
                  selectedIds={selectedIds}
                  onSelect={handleCardSelect}
                  onContextMenu={handleCardContextMenu}
                />
              </div>
            );
          })}
        </div>
      );
    }

    return (
      <div
        {...stylex.props(styles.gridRow)}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {items.map(({ card, index }) =>
          card ? (
            <GalleryCard
              key={card.id}
              card={card}
              index={index}
              selected={selectedSet.has(card.id)}
              mode={displayMode}
              selectedIds={selectedIds}
              onSelect={handleCardSelect}
              onDoubleClick={openLightbox}
              onContextMenu={handleCardContextMenu}
            />
          ) : (
            <div
              key={`loading-${index}`}
              style={{
                height: displayMode === 'list' ? 44 : 180,
                borderRadius: 6,
                backgroundColor: 'rgba(255,255,255,0.03)',
              }}
            />
          ),
        )}
      </div>
    );
  };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.toolbar)}>
        <div {...stylex.props(styles.toolbarTop)}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PraxisTextInput
              type="search"
              value={draftSearch}
              onChange={setDraftSearch}
              placeholder="Search titles, notes, tag:scifi, ext:psd, /regex/, -exclude..."
              leadingIcon={<Search size={14} />}
              ariaLabel="Hybrid vault search"
            />
          </div>
          <PraxisToggleButton
            label={activeFilterCount > 0 ? `Filters (${activeFilterCount})` : 'Filters'}
            icon={<SlidersHorizontal size={13} />}
            pressed={showFilterBar}
            onChange={setShowFilterBar}
          />
          <PraxisIconButton
            icon={<Command size={14} />}
            ariaLabel="Open Command Palette (Ctrl+K)"
            shortcut="Ctrl+K"
            onClick={() => setCommandPaletteOpen(true)}
          />
        </div>

        <div {...stylex.props(styles.toolbarSub)}>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisBadge
              label={
                activeView === 'relink'
                  ? `${relinkQueue.length} Missing`
                  : `${totalCount.toLocaleString()} Assets`
              }
              variant={activeView === 'relink' && relinkQueue.length > 0 ? 'warning' : 'neutral'}
            />
            <PraxisIconButton
              size="sm"
              variant="ghost"
              icon={<Undo2 size={13} />}
              ariaLabel="Undo (Ctrl+Z)"
              onClick={() => void undo()}
            />
            <PraxisIconButton
              size="sm"
              variant="ghost"
              icon={<Redo2 size={13} />}
              ariaLabel="Redo (Ctrl+Y)"
              onClick={() => void redo()}
            />
          </div>

          <PraxisSegmented<DisplayMode>
            ariaLabel="Gallery display mode"
            value={displayMode}
            onChange={setDisplayMode}
            options={[
              { value: 'grid', label: 'Grid' },
              { value: 'landscape', label: 'Landscape' },
              { value: 'waterfall', label: 'Waterfall' },
              { value: 'list', label: 'List' },
              { value: 'justified', label: 'Justified' },
            ]}
          />

          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisSelect<SortField>
              size="sm"
              ariaLabel="Sort field"
              value={sortField}
              options={SORT_OPTIONS}
              onChange={(f) => void setSort(f, sortOrder)}
            />
            <PraxisIconButton
              size="sm"
              variant="secondary"
              icon={<ArrowDownUp size={13} />}
              ariaLabel={`Sort direction: ${sortOrder}`}
              onClick={() => void setSort(sortField, sortOrder === 'desc' ? 'asc' : 'desc')}
            />
            <div style={{ width: 120 }}>
              <PraxisSlider
                ariaLabel="Thumbnail zoom"
                hideReadout
                min={120}
                max={340}
                step={10}
                value={thumbSize}
                unit="px"
                onChange={(v: number) => setThumbSize(v)}
              />
            </div>
          </div>
        </div>
      </div>

      {showFilterBar && <FilterBar />}

      {scanProgress?.running && (
        <div style={{ paddingInline: 10, paddingTop: 6 }}>
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <RefreshCw size={13} />
                <PraxisBadge label={`Scanning (${scanProgress.phase})`} variant="info" />
                <PraxisText size="xs">
                  {scanProgress.processed} / {scanProgress.total || '?'} files · +
                  {scanProgress.inserted} added · {scanProgress.updated} updated
                </PraxisText>
              </div>
              {scanProgress.ignored_junk > 0 && (
                <PraxisBadge label={`${scanProgress.ignored_junk} OS/Eagle junk ignored`} variant="neutral" />
              )}
            </div>
          </PraxisSurface>
        </div>
      )}

      {(scanProgress?.eagle_libraries_detected?.length ?? 0) > 0 && !dismissedEagleBanner && (
        <div style={{ paddingInline: 10, paddingTop: 6 }}>
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)} style={{ minWidth: 0 }}>
                <Sparkles size={13} />
                <PraxisBadge label="Eagle .library Detected" variant="info" />
                <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                  {scanProgress!.eagle_libraries_detected[0]}
                </PraxisText>
              </div>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <PraxisButton
                  label="Open in Eagle Port Wizard"
                  variant="primary"
                  onClick={() =>
                    setEagleModalOpen(true, scanProgress!.eagle_libraries_detected[0])
                  }
                />
                <PraxisIconButton
                  size="sm"
                  variant="ghost"
                  icon={<X size={12} />}
                  ariaLabel="Dismiss Eagle library banner"
                  onClick={() => setDismissedEagleBanner(true)}
                />
              </div>
            </div>
          </PraxisSurface>
        </div>
      )}

      <div ref={viewportRef} {...stylex.props(styles.viewport)}>
        {!connected ? (
          <div {...stylex.props(styles.emptyCenter)}>
            <PraxisHeading level={4}>Engine Connection Required</PraxisHeading>
            <PraxisText size="sm" color="secondary">
              {connectionError ??
                'Start `vvault serve --port 3400` (or launch the Desktop app) to stream your SQLite vault.'}
            </PraxisText>
            <PraxisButton
              label="Retry Connection"
              variant="primary"
              icon={<RefreshCw size={14} />}
              onClick={() => void bootstrap()}
            />
          </div>
        ) : !stats?.vault_open ? (
          <div {...stylex.props(styles.emptyCenter)}>
            <PraxisHeading level={4}>Open or Create a Visionary Vault</PraxisHeading>
            <PraxisText size="sm" color="secondary">
              Zero sidecar files. Attach existing asset roots across drives without copying or altering your files.
            </PraxisText>
            <PraxisButton
              label="Open / Create Vault"
              variant="primary"
              icon={<FolderOpen size={14} />}
              onClick={() => setVaultModalOpen(true)}
            />
          </div>
        ) : activeView === 'tags' ? (
          <TagManagerView />
        ) : activeView === 'relations' ? (
          <RelationsGraphView />
        ) : activeView === 'trash' ? (
          <TrashView />
        ) : activeView === 'salvage' ? (
          <SalvageYardView />
        ) : activeView === 'relink' ? (
          <div {...stylex.props(styles.relinkList)}>
            {relinkQueue.length === 0 ? (
              <div {...stylex.props(styles.emptyCenter)}>
                <PraxisHeading level={5}>All Physical Links Verified</PraxisHeading>
                <PraxisText size="sm" color="secondary">
                  No missing or externally moved files need relinking.
                </PraxisText>
              </div>
            ) : (
              relinkQueue.map((item) => (
                <PraxisSurface key={item.entry_id} variant="panel" padding="sm">
                  <div {...stylex.props(styles.relinkInner)}>
                    <div {...stylex.props(sharedStyles.rowBetween)}>
                      <PraxisText size="sm" weight="semibold">
                        {item.filename}
                      </PraxisText>
                      <PraxisBadge label={item.link_status} variant="warning" />
                    </div>
                    <PraxisText type="code" size="xs" color="secondary">
                      Old: {item.rel_path ?? '—'} · {formatBytes(item.size_bytes)}
                    </PraxisText>
                    {item.candidates.map((cand) => (
                      <div key={cand.entry_id} {...stylex.props(sharedStyles.rowBetween)}>
                        <PraxisText type="code" size="xs" color="secondary">
                          Match: {cand.rel_path}
                        </PraxisText>
                        <PraxisButton
                          label="Apply Relink"
                          variant="primary"
                          onClick={() => {
                            if (cand.root_id !== null && cand.rel_path) {
                              void runDotOp('root.relink_apply', {
                                entry_id: item.entry_id,
                                new_root_id: cand.root_id,
                                new_rel_path: cand.rel_path,
                              });
                            }
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </PraxisSurface>
              ))
            )}
          </div>
        ) : totalCount === 0 ? (
          <div {...stylex.props(styles.emptyCenter)}>
            <PraxisHeading level={5}>No matching assets in this view</PraxisHeading>
            <PraxisText size="sm" color="secondary">
              Attach a filesystem root and click Scan, or clear active search/filter criteria.
            </PraxisText>
            <PraxisButton
              label="Manage Vault & Roots"
              variant="secondary"
              onClick={() => setVaultModalOpen(true)}
            />
          </div>
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualRows.map((vRow) => (
              <div
                key={vRow.key}
                data-index={vRow.index}
                ref={rowVirtualizer.measureElement}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${vRow.start}px)`,
                  paddingBottom: '12px',
                }}
              >
                {renderVirtualRowCards(vRow.index)}
              </div>
            ))}
          </div>
        )}
      </div>

      {ctxMenu && (
        <div
          role="menu"
          {...stylex.props(styles.ctxMenu)}
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <PraxisDropdownMenuItem
            label="Open in Lightbox"
            onClick={() => {
              openLightbox(ctxMenu.entryId);
              setCtxMenu(null);
            }}
          />
          <PraxisDropdownMenuItem
            label="Rename File on Disk..."
            onClick={() => {
              const card = Object.values(cardsByIndex).find((c) => c.id === ctxMenu.entryId);
              setRenameDialog({
                open: true,
                entryId: ctxMenu.entryId,
                filename: card ? `${card.title}.${card.ext}` : '',
              });
              setCtxMenu(null);
            }}
          />
          {firstFolder && (
            <PraxisDropdownMenuItem
              label={`Assign to "${firstFolder.name}"`}
              onClick={() => {
                const ids = selectedIds.length > 0 ? selectedIds : [ctxMenu.entryId];
                void assignEntriesToFolder(firstFolder.id, ids);
                setCtxMenu(null);
              }}
            />
          )}
          {vaultTransport.runtimeKind === 'tauri' && (
            <PraxisDropdownMenuItem
              label="Reveal in File Explorer"
              onClick={() => {
                void vaultTransport
                  .revealInOs(ctxMenu.entryId)
                  .catch((err) => addToast(String(err), 'error'));
                setCtxMenu(null);
              }}
            />
          )}
          <PraxisDropdownMenuDivider />
          <PraxisDropdownMenuItem
            label={`Move ${Math.max(1, selectedIds.length)} to Trash`}
            tone="destructive"
            onClick={() => {
              const ids = selectedIds.length > 0 ? selectedIds : [ctxMenu.entryId];
              void softDeleteEntries(ids);
              setCtxMenu(null);
            }}
          />
        </div>
      )}

      <PraxisAdaptiveDialog
        isOpen={renameDialog.open}
        onOpenChange={(open) => setRenameDialog((s) => ({ ...s, open }))}
        title="Atomic Rename on Disk"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <PraxisText type="supporting" size="xs">
            Safely renames the OS file, updates SQLite + FTS5, and pushes an atomic Undo step.
          </PraxisText>
          <PraxisTextInput
            value={renameDialog.filename}
            onChange={(filename) => setRenameDialog((s) => ({ ...s, filename }))}
            onEnter={() => {
              if (renameDialog.filename.trim()) {
                void renameEntryOnDisk(renameDialog.entryId, renameDialog.filename.trim());
                setRenameDialog((s) => ({ ...s, open: false }));
              }
            }}
            ariaLabel="New filename on disk"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PraxisButton
              label="Cancel"
              variant="ghost"
              onClick={() => setRenameDialog((s) => ({ ...s, open: false }))}
            />
            <PraxisButton
              label="Rename File"
              variant="primary"
              onClick={() => {
                if (renameDialog.filename.trim()) {
                  void renameEntryOnDisk(renameDialog.entryId, renameDialog.filename.trim());
                  setRenameDialog((s) => ({ ...s, open: false }));
                }
              }}
            />
          </div>
        </div>
      </PraxisAdaptiveDialog>
    </div>
  );
};
