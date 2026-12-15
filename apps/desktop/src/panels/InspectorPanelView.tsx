import React, { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Cpu,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Link2,
  Maximize2,
  Music,
  Palette,
  Plus,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  ColorPalette,
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisIconButton,
  PraxisSelect,
  PraxisStatusDot,
  PraxisSwitch,
  PraxisText,
  PraxisTextInput,
  PraxisToken,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport, type CustomFieldType, type FolderTreeNodeDto } from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { useAppPreferences } from '../store/preferencesStore';
import { formatBytes, formatDateShort, sharedStyles, tagBadgeColor } from '../styles/shared';
import { THUMBNAILABLE_EXTS } from '../components/GalleryCard';

const FONT_EXTS = new Set(['ttf', 'otf', 'woff', 'woff2']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    overflowY: 'auto',
    padding: '12px 14px 20px',
    gap: '14px',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  previewBox: {
    width: '100%',
    height: '196px',
    flexShrink: 0,
    borderRadius: '10px',
    backgroundColor: '#111318',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
    cursor: 'pointer',
  },
  previewImg: {
    width: '100%',
    height: '100%',
    objectFit: 'contain',
    display: 'block',
  },
  previewExpandHint: {
    position: 'absolute',
    right: '8px',
    bottom: '8px',
    width: '26px',
    height: '26px',
    borderRadius: '7px',
    backgroundColor: 'rgba(12, 14, 18, 0.72)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#e5e7eb',
  },
  hairlineDivider: {
    height: '1px',
    width: '100%',
    backgroundColor: praxisVars.borderSubtle,
    flexShrink: 0,
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: '7px',
  },
  sectionHead: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  sectionTitle: {
    fontSize: '10.5px',
    fontWeight: 700,
    letterSpacing: '0.07em',
    textTransform: 'uppercase',
    color: praxisVars.textMuted,
  },
  miniBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '22px',
    paddingInline: '7px',
    borderRadius: '6px',
    border: 'none',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    color: praxisVars.textSecondary,
    fontSize: '11px',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.12)',
      color: praxisVars.textPrimary,
    },
  },
  recessedInset: {
    borderRadius: '9px',
    backgroundColor: '#26292F',
    padding: '9px 10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '7px',
  },
  paletteStrip: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  swatchBtn: {
    width: '24px',
    height: '24px',
    borderRadius: '7px',
    border: 'none',
    cursor: 'pointer',
    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.16)',
    padding: 0,
    ':hover': {
      transform: 'scale(1.08)',
    },
  },
  noteArea: {
    width: '100%',
    minHeight: '72px',
    resize: 'vertical',
    border: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '12.5px',
    lineHeight: '1.45',
    fontFamily: praxisVars.fontUi,
  },
  propRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    fontSize: '12px',
  },
  linkRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
  },
  anchor: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    color: praxisVars.accentPrimary,
    fontSize: '12px',
    textDecoration: 'none',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    ':hover': {
      textDecoration: 'underline',
    },
  },
  multiStackWrap: {
    position: 'relative',
    height: '176px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBlock: '6px',
  },
  stackCard: {
    position: 'absolute',
    width: '116px',
    height: '132px',
    borderRadius: '10px',
    backgroundColor: '#26292F',
    overflow: 'hidden',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    boxShadow: '0 10px 26px rgba(0, 0, 0, 0.48)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  multiBadge: {
    position: 'absolute',
    bottom: '6px',
    right: '14px',
    padding: '3px 9px',
    borderRadius: '999px',
    backgroundColor: praxisVars.accentPrimary,
    color: '#0b0c10',
    fontSize: '11px',
    fontWeight: 700,
    boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
  },
});

function flattenFolders(
  nodes: FolderTreeNodeDto[],
  prefix = '',
): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  for (const n of nodes) {
    const label = prefix ? `${prefix} / ${n.name}` : n.name;
    out.push({ id: n.id, label });
    out.push(...flattenFolders(n.children, label));
  }
  return out;
}

export const InspectorPanelView: React.FC = () => {
  const stats = useVaultStore((s) => s.stats);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const detailLoading = useVaultStore((s) => s.detailLoading);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
  const folders = useVaultStore((s) => s.folders);
  const fieldDefs = useVaultStore((s) => s.fieldDefs);

  const updateEntryMeta = useVaultStore((s) => s.updateEntryMeta);
  const renameEntryOnDisk = useVaultStore((s) => s.renameEntryOnDisk);
  const setEntryLinks = useVaultStore((s) => s.setEntryLinks);
  const setEntryPalette = useVaultStore((s) => s.setEntryPalette);
  const createAndAssignTag = useVaultStore((s) => s.createAndAssignTag);
  const unassignTags = useVaultStore((s) => s.unassignTags);
  const assignEntriesToFolder = useVaultStore((s) => s.assignEntriesToFolder);
  const unassignEntriesFromFolder = useVaultStore((s) => s.unassignEntriesFromFolder);
  const defineField = useVaultStore((s) => s.defineField);
  const setFieldValue = useVaultStore((s) => s.setFieldValue);
  const addRelation = useVaultStore((s) => s.addRelation);
  const removeRelation = useVaultStore((s) => s.removeRelation);
  const softDeleteEntries = useVaultStore((s) => s.softDeleteEntries);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const setManageTagsModalOpen = useVaultStore((s) => s.setManageTagsModalOpen);
  const setManageFoldersModalOpen = useVaultStore((s) => s.setManageFoldersModalOpen);
  const setEmmetModalOpen = useVaultStore((s) => s.setEmmetModalOpen);
  const aiDescribeEntry = useVaultStore((s) => s.aiDescribeEntry);
  const aiSuggestTags = useVaultStore((s) => s.aiSuggestTags);
  const aiSuggestFolders = useVaultStore((s) => s.aiSuggestFolders);
  const addToast = useVaultStore((s) => s.addToast);

  const [titleDraft, setTitleDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [filenameDraft, setFilenameDraft] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [newLinkInput, setNewLinkInput] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickedHex, setPickedHex] = useState('#3B82F6');
  const [showNewFieldForm, setShowNewFieldForm] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState('');
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomFieldType>('text');
  const [relPred, setRelPred] = useState('inspired_by');
  const [relObjId, setRelObjId] = useState('');
  const [imgErr, setImgErr] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<{
    description?: string;
    tags?: string[];
    folders?: Array<{
      folder_id: string | null;
      name: string;
      score: number;
      path?: string;
      is_new?: boolean;
    }>;
  } | null>(null);

  useEffect(() => {
    setTitleDraft(selectedDetail?.title ?? '');
    setNoteDraft(selectedDetail?.note ?? '');
    setFilenameDraft(selectedDetail?.filename ?? '');
    setImgErr(false);
    setAiResult(null);
  }, [selectedDetail?.id, selectedDetail?.title, selectedDetail?.note, selectedDetail?.filename]);

  const flatFolders = flattenFolders(folders);

  const stackCards = useMemo(() => {
    if (selectedIds.length <= 1) return [];
    const lookup = new Map<number, (typeof cardsByIndex)[number]>();
    Object.values(cardsByIndex).forEach((c) => lookup.set(c.id, c));
    return selectedIds
      .slice(0, 3)
      .map((id) => lookup.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [selectedIds, cardsByIndex]);

  if (selectedIds.length === 0) {
    return (
      <div {...stylex.props(styles.root)} data-vvault-zone="inspector">
        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHead)}>
            <span {...stylex.props(styles.sectionTitle)}>Vault Telemetry</span>
            <PraxisBadge label={vaultTransport.runtimeKind.toUpperCase()} variant="info" />
          </div>
          <div {...stylex.props(styles.recessedInset)}>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">
                Active Entries
              </PraxisText>
              <PraxisText type="code" size="xs" tabularNums>
                {stats?.total_entries ?? 0}
              </PraxisText>
            </div>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">
                Roots / Tags / Folders
              </PraxisText>
              <PraxisText type="code" size="xs" tabularNums>
                {stats?.total_roots ?? 0} / {stats?.total_tags ?? 0} / {stats?.total_folders ?? 0}
              </PraxisText>
            </div>
          </div>
        </div>
        <PraxisText type="supporting" size="xs">
          Select an asset card to inspect metadata, manage tags &amp; folders, extract palettes, or rename files on disk.
        </PraxisText>
      </div>
    );
  }

  if (selectedIds.length > 1) {
    const rotations = [-7, 5, 0];
    const offsets = [-20, 18, 0];
    return (
      <div {...stylex.props(styles.root)} data-vvault-zone="inspector">
        <div {...stylex.props(styles.multiStackWrap)}>
          {(stackCards.length > 0 ? stackCards : selectedIds.slice(0, 3).map((id) => ({ id, thumb_key: '', title: `#${id}` }))).map(
            (item, idx, arr) => {
              const revIdx = arr.length - 1 - idx;
              const rot = rotations[revIdx % rotations.length];
              const tx = offsets[revIdx % offsets.length];
              return (
                <div
                  key={item.id}
                  {...stylex.props(styles.stackCard)}
                  style={{
                    transform: `translate(${tx}px, ${revIdx * -4}px) rotate(${rot}deg)`,
                    zIndex: idx + 1,
                  }}
                >
                  <img
                    src={vaultTransport.resolveThumbUrl(item.id, item.thumb_key)}
                    alt={item.title}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </div>
              );
            },
          )}
          <span {...stylex.props(styles.multiBadge)} style={{ zIndex: 10 }}>
            {selectedIds.length} Selected
          </span>
        </div>

        <div {...stylex.props(styles.hairlineDivider)} />

        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHead)}>
            <span {...stylex.props(styles.sectionTitle)}>Batch Tags</span>
            <button
              type="button"
              onClick={() => setManageTagsModalOpen(true)}
              {...stylex.props(styles.miniBtn)}
            >
              <Tag size={11} />
              <span>Manage Tags</span>
            </button>
          </div>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <PraxisTextInput
                value={newTagInput}
                onChange={setNewTagInput}
                onEnter={(val) => {
                  if (val.trim()) {
                    void createAndAssignTag(selectedIds, val);
                    setNewTagInput('');
                  }
                }}
                placeholder="Assign tag to all..."
                ariaLabel="Batch assign tag"
              />
            </div>
            <PraxisIconButton
              icon={<Plus size={14} />}
              ariaLabel="Assign batch tag"
              variant="primary"
              onClick={() => {
                if (newTagInput.trim()) {
                  void createAndAssignTag(selectedIds, newTagInput);
                  setNewTagInput('');
                }
              }}
            />
          </div>
        </div>

        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHead)}>
            <span {...stylex.props(styles.sectionTitle)}>Batch Folder Assignment</span>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <button
                type="button"
                onClick={() => setManageFoldersModalOpen(true)}
                {...stylex.props(styles.miniBtn)}
              >
                <FolderOpen size={11} />
                <span>Manage</span>
              </button>
              <button
                type="button"
                onClick={() => setEmmetModalOpen(true)}
                {...stylex.props(styles.miniBtn)}
              >
                <FolderPlus size={11} />
                <span>Multi-Create</span>
              </button>
            </div>
          </div>
          {flatFolders.length > 0 && (
            <PraxisSelect
              ariaLabel="Assign selected to folder"
              value={flatFolders[0].id}
              options={flatFolders.map((f) => ({ value: f.id, label: `Add to: ${f.label}` }))}
              onChange={(fid) => void assignEntriesToFolder(fid, selectedIds)}
              fullWidth
            />
          )}
        </div>

        <div {...stylex.props(styles.hairlineDivider)} />

        <PraxisButton
          label={`Move ${selectedIds.length} Items to Trash`}
          variant="secondary"
          icon={<Trash2 size={13} />}
          onClick={() => {
            const prefs = useAppPreferences.getState().preferences;
            if (
              prefs.confirmDeletions &&
              !window.confirm(`Move ${selectedIds.length} item(s) to Trash?`)
            ) {
              return;
            }
            void softDeleteEntries(selectedIds, prefs.trashDefaultPolicy);
          }}
        />
      </div>
    );
  }

  if (!selectedDetail) {
    return (
      <div {...stylex.props(styles.root)} data-vvault-zone="inspector">
        <PraxisText size="sm" color="secondary">
          {detailLoading ? 'Loading entry details...' : 'Select an entry'}
        </PraxisText>
      </div>
    );
  }

  const d = selectedDetail;

  return (
    <div {...stylex.props(styles.root)} data-vvault-zone="inspector">
      <div
        role="button"
        tabIndex={0}
        onClick={() => openLightbox(d.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openLightbox(d.id);
          }
        }}
        title="Open in Full Lightbox"
        {...stylex.props(styles.previewBox)}
      >
        {d.ext === 'colour' && d.palette.length > 0 ? (
          <div style={{ display: 'flex', width: '100%', height: '100%' }}>
            {d.palette.map((hex) => (
              <div key={hex} style={{ flex: 1, backgroundColor: hex }} title={hex} />
            ))}
          </div>
        ) : VIDEO_EXTS.has(d.ext.toLowerCase()) ? (
          <video
            key={d.id}
            src={`${vaultTransport.resolveAssetUrl(d.id)}#t=0.1`}
            controls
            playsInline
            preload="metadata"
            onClick={(e) => e.stopPropagation()}
            {...stylex.props(styles.previewImg)}
          />
        ) : AUDIO_EXTS.has(d.ext.toLowerCase()) ? (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
              padding: '14px',
              cursor: 'default',
            }}
          >
            <Music size={28} />
            <PraxisText size="xs" color="secondary" maxLines={1}>
              {d.filename}
            </PraxisText>
            <audio
              key={d.id}
              src={vaultTransport.resolveAssetUrl(d.id)}
              controls
              preload="metadata"
              style={{ width: '92%', height: '34px' }}
            />
          </div>
        ) : d.ext.toLowerCase() === 'avif' && imgErr ? (
          <img
            src={vaultTransport.resolveAssetUrl(d.id)}
            alt={d.title}
            {...stylex.props(styles.previewImg)}
          />
        ) : THUMBNAILABLE_EXTS.has(d.ext.toLowerCase()) && !imgErr ? (
          <img
            src={vaultTransport.resolveThumbUrl(d.id, `${d.id}-${d.modified_at}`)}
            alt={d.title}
            onError={() => setImgErr(true)}
            {...stylex.props(styles.previewImg)}
          />
        ) : FONT_EXTS.has(d.ext.toLowerCase()) ? (
          <span style={{ fontSize: 44, fontWeight: 700 }}>Aa</span>
        ) : (
          <PraxisHeading level={5}>.{d.ext.toUpperCase()}</PraxisHeading>
        )}
        <span {...stylex.props(styles.previewExpandHint)}>
          <Maximize2 size={12} />
        </span>
      </div>

      <div {...stylex.props(styles.hairlineDivider)} />

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PraxisTextInput
              value={titleDraft}
              onChange={setTitleDraft}
              onEnter={(val) => void updateEntryMeta(d.id, val, undefined)}
              clearable={false}
              ariaLabel="Entry title"
            />
          </div>
          <PraxisButton
            label="Save"
            variant="ghost"
            onClick={() => void updateEntryMeta(d.id, titleDraft, undefined)}
          />
        </div>
        {d.root_id !== null && (
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <PraxisTextInput
                value={filenameDraft}
                onChange={setFilenameDraft}
                onEnter={(val) => {
                  if (val.trim() && val !== d.filename) {
                    void renameEntryOnDisk(d.id, val.trim());
                  }
                }}
                clearable={false}
                ariaLabel="Physical filename on disk"
              />
            </div>
            <PraxisButton
              label="Rename"
              variant="ghost"
              onClick={() => {
                if (filenameDraft.trim() && filenameDraft !== d.filename) {
                  void renameEntryOnDisk(d.id, filenameDraft.trim());
                }
              }}
            />
          </div>
        )}
      </div>

      {!FONT_EXTS.has(d.ext.toLowerCase()) && (
        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHead)}>
            <span {...stylex.props(styles.sectionTitle)}>Palette</span>
            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              {...stylex.props(styles.miniBtn)}
              aria-label="Add palette swatch"
            >
              <Palette size={11} />
              <span>Add</span>
            </button>
          </div>
          <div {...stylex.props(styles.recessedInset)}>
            {d.palette.length === 0 ? (
              <PraxisText size="xs" color="secondary">
                No extracted colors yet
              </PraxisText>
            ) : (
              <div {...stylex.props(styles.paletteStrip)}>
                {d.palette.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={`Copy ${hex} (Right-click to remove)`}
                    style={{ backgroundColor: hex }}
                    {...stylex.props(styles.swatchBtn)}
                    onClick={() => {
                      void navigator.clipboard?.writeText(hex);
                      addToast(`Copied ${hex}`, 'info');
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      void setEntryPalette(
                        d.id,
                        d.palette.filter((c) => c !== hex),
                      );
                    }}
                  />
                ))}
              </div>
            )}
            {pickerOpen && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
                <ColorPalette value={pickedHex} onChange={setPickedHex} />
                <PraxisButton
                  label={`Add Swatch ${pickedHex}`}
                  variant="primary"
                  onClick={() => {
                    if (!d.palette.includes(pickedHex)) {
                      void setEntryPalette(d.id, [...d.palette, pickedHex]);
                    }
                    setPickerOpen(false);
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Tags ({d.tags.length})</span>
          <button
            type="button"
            onClick={() => setManageTagsModalOpen(true)}
            {...stylex.props(styles.miniBtn)}
            aria-label="Open Manage Tags"
          >
            <Plus size={11} />
            <span>Manage</span>
          </button>
        </div>
        <div {...stylex.props(sharedStyles.rowWrap)}>
          {d.tags.map((t) => (
            <PraxisToken
              key={t.id}
              label={t.name}
              color={tagBadgeColor(t.color)}
              onRemove={() => void unassignTags([d.id], [t.id])}
            />
          ))}
          {d.inherited_tags.map((t) => (
            <PraxisToken key={`inh-${t.id}`} label={`↑ ${t.name}`} color="purple" />
          ))}
        </div>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PraxisTextInput
              value={newTagInput}
              onChange={setNewTagInput}
              onEnter={(val) => {
                if (val.trim()) {
                  void createAndAssignTag([d.id], val);
                  setNewTagInput('');
                }
              }}
              placeholder="Quick add tag..."
              ariaLabel="Quick add tag"
            />
          </div>
          <PraxisIconButton
            size="sm"
            icon={<Plus size={13} />}
            ariaLabel="Add tag"
            variant="secondary"
            onClick={() => {
              if (newTagInput.trim()) {
                void createAndAssignTag([d.id], newTagInput);
                setNewTagInput('');
              }
            }}
          />
        </div>
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Folders ({d.folders.length})</span>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <button
              type="button"
              onClick={() => setManageFoldersModalOpen(true)}
              {...stylex.props(styles.miniBtn)}
              aria-label="Manage folders for the selected asset"
            >
              <FolderOpen size={11} />
              <span>Manage</span>
            </button>
            <button
              type="button"
              onClick={() => setEmmetModalOpen(true)}
              {...stylex.props(styles.miniBtn)}
              aria-label="Open Emmet Multi-Create Folders"
            >
              <Plus size={11} />
              <span>New</span>
            </button>
          </div>
        </div>
        {d.folders.length > 0 && (
          <div {...stylex.props(sharedStyles.rowWrap)}>
            {d.folders.map((f) => (
              <PraxisToken
                key={f.id}
                label={f.name}
                onRemove={() => void unassignEntriesFromFolder(f.id, [d.id])}
              />
            ))}
          </div>
        )}
        {flatFolders.length > 0 && (
          <PraxisSelect
            size="sm"
            ariaLabel="Assign folder"
            value={flatFolders[0].id}
            options={flatFolders.map((f) => ({ value: f.id, label: `Add to -> ${f.label}` }))}
            onChange={(fid) => void assignEntriesToFolder(fid, [d.id])}
            fullWidth
          />
        )}
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Notes</span>
          {noteDraft !== d.note && (
            <button
              type="button"
              onClick={() => void updateEntryMeta(d.id, undefined, noteDraft)}
              {...stylex.props(styles.miniBtn)}
            >
              <span>Save Note</span>
            </button>
          )}
        </div>
        <div {...stylex.props(styles.recessedInset)}>
          <textarea
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onBlur={() => {
              if (noteDraft !== d.note) {
                void updateEntryMeta(d.id, undefined, noteDraft);
              }
            }}
            placeholder="Add notes, prompts, or references..."
            aria-label="Markdown notes"
            {...stylex.props(styles.noteArea)}
          />
        </div>
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>AI Studio</span>
        </div>
        <div {...stylex.props(sharedStyles.rowWrap)}>
          <PraxisButton
            label="Describe"
            variant="ghost"
            icon={<Cpu size={12} />}
            isDisabled={aiBusy}
            onClick={() => {
              setAiBusy(true);
              void aiDescribeEntry(d.id)
                .then((description) => {
                  if (description) setAiResult((prev) => ({ ...prev, description }));
                })
                .finally(() => setAiBusy(false));
            }}
          />
          <PraxisButton
            label="Suggest Tags"
            variant="ghost"
            isDisabled={aiBusy}
            onClick={() => {
              setAiBusy(true);
              void aiSuggestTags(d.id)
                .then((tags) => setAiResult((prev) => ({ ...prev, tags })))
                .finally(() => setAiBusy(false));
            }}
          />
          <PraxisButton
            label="Suggest Folders"
            variant="ghost"
            isDisabled={aiBusy}
            onClick={() => {
              setAiBusy(true);
              void aiSuggestFolders(d.id)
                .then((folders) => setAiResult((prev) => ({ ...prev, folders })))
                .finally(() => setAiBusy(false));
            }}
          />
        </div>
        {aiResult?.description && (
          <div {...stylex.props(styles.recessedInset)}>
            <PraxisText size="xs" color="secondary">
              {aiResult.description}
            </PraxisText>
            <PraxisButton
              label="Append to Note"
              variant="ghost"
              onClick={() => {
                const next = d.note
                  ? `${d.note}\n\n${aiResult.description}`
                  : aiResult.description!;
                setNoteDraft(next);
                void updateEntryMeta(d.id, undefined, next);
              }}
            />
          </div>
        )}
        {aiResult?.tags && aiResult.tags.length > 0 && (
          <div {...stylex.props(sharedStyles.rowWrap)}>
            {aiResult.tags.map((tag) => (
              <PraxisButton
                key={tag}
                label={`+ #${tag}`}
                variant="ghost"
                onClick={() => void createAndAssignTag([d.id], tag)}
              />
            ))}
          </div>
        )}
        {aiResult?.folders && aiResult.folders.length > 0 && (
          <div {...stylex.props(sharedStyles.rowWrap)}>
            {aiResult.folders.map((f) => {
              if (!f.folder_id) return null;
              return (
                <PraxisButton
                  key={f.folder_id}
                  label={`+ ${f.path ?? f.name}`}
                  variant="ghost"
                  onClick={() => void assignEntriesToFolder(f.folder_id as string, [d.id])}
                />
              );
            })}
          </div>
        )}
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Links</span>
        </div>
        {d.links.map((url) => (
          <div key={url} {...stylex.props(styles.linkRow)}>
            <a href={url} target="_blank" rel="noreferrer" {...stylex.props(styles.anchor)}>
              <Link2 size={11} /> {url}
            </a>
            <PraxisIconButton
              size="sm"
              variant="ghost"
              icon={<Trash2 size={11} />}
              ariaLabel="Remove link"
              onClick={() =>
                void setEntryLinks(
                  d.id,
                  d.links.filter((l) => l !== url),
                )
              }
            />
          </div>
        ))}
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PraxisTextInput
              value={newLinkInput}
              onChange={setNewLinkInput}
              onEnter={(val) => {
                if (val.trim()) {
                  void setEntryLinks(d.id, [...d.links, val.trim()]);
                  setNewLinkInput('');
                }
              }}
              placeholder="https://..."
              ariaLabel="Add external URL"
            />
          </div>
          <PraxisIconButton
            size="sm"
            icon={<Plus size={13} />}
            ariaLabel="Add URL"
            variant="secondary"
            onClick={() => {
              if (newLinkInput.trim()) {
                void setEntryLinks(d.id, [...d.links, newLinkInput.trim()]);
                setNewLinkInput('');
              }
            }}
          />
        </div>
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Custom Fields</span>
          <button
            type="button"
            onClick={() => setShowNewFieldForm((v) => !v)}
            {...stylex.props(styles.miniBtn)}
            aria-label="Define custom field"
          >
            <Plus size={11} />
            <span>Define</span>
          </button>
        </div>
        {showNewFieldForm && (
          <div {...stylex.props(styles.recessedInset)}>
            <PraxisTextInput
              value={newFieldKey}
              onChange={setNewFieldKey}
              placeholder="key (e.g. license)"
              ariaLabel="Field key"
            />
            <PraxisTextInput
              value={newFieldLabel}
              onChange={setNewFieldLabel}
              placeholder="Label (e.g. License)"
              ariaLabel="Field label"
            />
            <PraxisSelect<CustomFieldType>
              size="sm"
              ariaLabel="Field type"
              value={newFieldType}
              options={[
                { value: 'text', label: 'Text' },
                { value: 'multiline', label: 'Multiline' },
                { value: 'number', label: 'Number' },
                { value: 'date', label: 'Date' },
                { value: 'url', label: 'URL' },
                { value: 'boolean', label: 'Boolean' },
              ]}
              onChange={setNewFieldType}
              fullWidth
            />
            <PraxisButton
              label="Create Field"
              variant="primary"
              onClick={() => {
                if (newFieldKey.trim() && newFieldLabel.trim()) {
                  void defineField({
                    key: newFieldKey.trim(),
                    label: newFieldLabel.trim(),
                    field_type: newFieldType,
                  });
                  setNewFieldKey('');
                  setNewFieldLabel('');
                  setShowNewFieldForm(false);
                }
              }}
            />
          </div>
        )}
        {fieldDefs.map((def) => {
          const existing = d.custom_fields.find((cf) => cf.field_id === def.id);
          const curVal = existing?.value;
          if (def.field_type === 'boolean') {
            return (
              <PraxisSwitch
                key={def.id}
                label={def.label}
                checked={Boolean(curVal)}
                onChange={(next) => void setFieldValue(d.id, def.id, next)}
              />
            );
          }
          if (def.field_type === 'dropdown' && def.options.length > 0) {
            return (
              <div key={def.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <PraxisText size="xs" color="secondary">
                  {def.label}
                </PraxisText>
                <PraxisSelect
                  size="sm"
                  value={typeof curVal === 'string' ? curVal : def.options[0]}
                  options={def.options.map((o) => ({ value: o, label: o }))}
                  onChange={(next) => void setFieldValue(d.id, def.id, next)}
                  fullWidth
                />
              </div>
            );
          }
          return (
            <FieldValueRow
              key={`${d.id}-${def.id}`}
              label={def.label}
              initial={curVal !== undefined && curVal !== null ? String(curVal) : ''}
              isNumber={def.field_type === 'number'}
              onCommit={(raw) => {
                const val = def.field_type === 'number' ? Number(raw) : raw;
                void setFieldValue(d.id, def.id, val);
              }}
            />
          );
        })}
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Typed Relations</span>
        </div>
        {d.relations.map((rel) => (
          <div key={rel.id} {...stylex.props(styles.linkRow)}>
            <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
              <GitBranch size={11} /> {rel.predicate} → {rel.object_kind}:{rel.object_id}
            </PraxisText>
            <PraxisIconButton
              size="sm"
              variant="ghost"
              icon={<Trash2 size={11} />}
              ariaLabel="Remove relation"
              onClick={() => void removeRelation(rel.id)}
            />
          </div>
        ))}
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <div style={{ width: '42%' }}>
            <PraxisTextInput
              value={relPred}
              onChange={setRelPred}
              clearable={false}
              placeholder="predicate"
              ariaLabel="Relation predicate"
            />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PraxisTextInput
              value={relObjId}
              onChange={setRelObjId}
              onEnter={(val) => {
                if (relPred.trim() && val.trim()) {
                  void addRelation({
                    subject_kind: 'entry',
                    subject_id: String(d.id),
                    predicate: relPred.trim(),
                    object_kind: 'entry',
                    object_id: val.trim(),
                  });
                  setRelObjId('');
                }
              }}
              clearable={false}
              placeholder="target ID"
              ariaLabel="Relation target ID"
            />
          </div>
          <PraxisIconButton
            size="sm"
            icon={<Plus size={13} />}
            ariaLabel="Add relation"
            variant="secondary"
            onClick={() => {
              if (relPred.trim() && relObjId.trim()) {
                void addRelation({
                  subject_kind: 'entry',
                  subject_id: String(d.id),
                  predicate: relPred.trim(),
                  object_kind: 'entry',
                  object_id: relObjId.trim(),
                });
                setRelObjId('');
              }
            }}
          />
        </div>
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Properties</span>
        </div>
        <div {...stylex.props(styles.recessedInset)}>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">
              Link Status
            </PraxisText>
            <PraxisStatusDot
              label={d.link_status}
              status={d.link_status === 'ok' ? 'success' : 'warning'}
            />
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">
              Dimensions
            </PraxisText>
            <PraxisText type="code" size="xs" tabularNums>
              {d.width > 0 && d.height > 0 ? `${d.width} × ${d.height}` : '—'}
            </PraxisText>
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">
              Size
            </PraxisText>
            <PraxisText type="code" size="xs" tabularNums>
              {formatBytes(d.size_bytes)}
            </PraxisText>
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">
              Modified
            </PraxisText>
            <PraxisText type="code" size="xs">
              {formatDateShort(d.modified_at)}
            </PraxisText>
          </div>
          {d.rel_path && (
            <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
              {d.rel_path}
            </PraxisText>
          )}
        </div>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          {vaultTransport.runtimeKind === 'tauri' && (
            <PraxisButton
              label="Reveal in OS"
              variant="secondary"
              icon={<FolderOpen size={13} />}
              onClick={() =>
                void vaultTransport
                  .revealInOs(d.id)
                  .catch((e) => addToast(String(e), 'error'))
              }
            />
          )}
          <PraxisButton
            label="Open Source"
            variant="ghost"
            icon={<ExternalLink size={13} />}
            onClick={() =>
              void vaultTransport
                .openInOs(d.id)
                .catch((e) => addToast(String(e), 'error'))
            }
          />
        </div>
      </div>
    </div>
  );
};

const FieldValueRow: React.FC<{
  label: string;
  initial: string;
  isNumber: boolean;
  onCommit: (raw: string) => void;
}> = ({ label, initial, isNumber, onCommit }) => {
  const [val, setVal] = useState(initial);
  useEffect(() => setVal(initial), [initial]);

  const submit = (raw = val) => {
    if (!isNumber || !Number.isNaN(Number(raw))) {
      onCommit(raw);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <PraxisText size="xs" color="secondary">
        {label}
      </PraxisText>
      <div {...stylex.props(sharedStyles.rowCompact)}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <PraxisTextInput
            value={val}
            onChange={setVal}
            onEnter={submit}
            clearable={false}
            ariaLabel={label}
          />
        </div>
        <PraxisButton label="Set" variant="ghost" onClick={() => submit()} />
      </div>
    </div>
  );
};
