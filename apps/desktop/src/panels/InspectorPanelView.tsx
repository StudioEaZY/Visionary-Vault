import React, { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Cpu,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitBranch,
  Info,
  Link2,
  ListPlus,
  Maximize2,
  Music,
  Pencil,
  Plus,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  ColorPicker,
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSelect,
  PraxisStatusDot,
  PraxisSwitch,
  PraxisText,
  PraxisTextInput,
  PraxisToken,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  vaultTransport,
  type CustomFieldType,
  type EntryDetailDto,
} from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { type InspectorTab, useAppPreferences } from '../store/preferencesStore';
import { formatBytes, formatDateShort, sharedStyles, tagBadgeColor } from '../styles/shared';
import { THUMBNAILABLE_EXTS } from '../components/GalleryCard';
import { RevealTargetsModal, smartRevealEntry } from '../components/RevealTargetsModal';

const FONT_EXTS = new Set(['ttf', 'otf', 'woff', 'woff2']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
const MULTI_DETAIL_LIMIT = 200;

const TAB_DEFS: Array<{ id: InspectorTab; label: string; icon: React.ReactNode }> = [
  { id: 'details', label: 'Details', icon: <Info size={14} /> },
  { id: 'tags', label: 'Tags', icon: <Tag size={14} /> },
  { id: 'folders', label: 'Folders', icon: <FolderTree size={14} /> },
  { id: 'ai', label: 'AI Studio', icon: <Cpu size={14} /> },
  { id: 'fields', label: 'Custom fields', icon: <ListPlus size={14} /> },
  { id: 'properties', label: 'Properties', icon: <SlidersHorizontal size={14} /> },
];

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    padding: '10px 12px 16px',
    gap: '10px',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  scroll: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    paddingRight: '2px',
  },
  tabBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    paddingBottom: '8px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    flexShrink: 0,
  },
  tabs: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    flex: 1,
    minWidth: 0,
    overflowX: 'auto',
  },
  tabButton: {
    width: '30px',
    height: '30px',
    borderRadius: '7px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textMuted,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.07)',
      color: praxisVars.textPrimary,
    },
  },
  tabButtonActive: {
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.accentPrimary,
    boxShadow: `inset 0 0 0 1px ${praxisVars.borderStrong}`,
  },
  tabActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    flexShrink: 0,
  },
  previewBox: {
    width: '100%',
    height: '196px',
    flexShrink: 0,
    borderRadius: '10px',
    backgroundColor: praxisVars.surfaceInset,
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
    fontFamily: praxisVars.fontUi,
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.12)',
      color: praxisVars.textPrimary,
    },
  },
  recessedInset: {
    borderRadius: '9px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '9px 10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '7px',
  },
  titleRow: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '7px',
  },
  titleText: {
    flex: 1,
    minWidth: 0,
    cursor: 'text',
  },
  metadataLine: {
    fontSize: '10px',
    color: praxisVars.textMuted,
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
  swatchEditWrap: {
    position: 'relative',
    display: 'inline-flex',
  },
  swatchSelected: {
    boxShadow: `inset 0 0 0 2px ${praxisVars.surfaceInset}, 0 0 0 2px ${praxisVars.accentPrimary}`,
  },
  swatchRemove: {
    position: 'absolute',
    top: '-5px',
    right: '-5px',
    width: '15px',
    height: '15px',
    borderRadius: '999px',
    border: 'none',
    backgroundColor: '#ef4444',
    color: '#fff',
    fontSize: '10px',
    lineHeight: 1,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: 0,
  },
  paletteAdd: {
    width: '24px',
    height: '24px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'dashed',
    borderColor: praxisVars.borderStrong,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
  },
  palettePicker: {
    maxWidth: '100%',
    overflowX: 'auto',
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
    backgroundColor: praxisVars.surfaceElevated,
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
  emptyHint: {
    fontSize: '10px',
    color: praxisVars.textMuted,
  },
  loading: {
    fontSize: '12px',
    color: praxisVars.textSecondary,
    paddingBlock: '12px',
  },
});

function fieldValueInfo(
  details: EntryDetailDto[],
  fieldId: number,
): { mixed: boolean; value: unknown } {
  if (details.length === 0) return { mixed: false, value: undefined };
  const values = details.map(
    (detail) => detail.custom_fields.find((field) => field.field_id === fieldId)?.value,
  );
  const first = values[0];
  const mixed = values.some(
    (value) => JSON.stringify(value ?? null) !== JSON.stringify(first ?? null),
  );
  return { mixed, value: first };
}

function tagSummaryList(details: EntryDetailDto[]) {
  const map = new Map<number, { tag: EntryDetailDto['tags'][number]; count: number }>();
  for (const detail of details) {
    for (const tag of detail.tags) {
      const existing = map.get(tag.id);
      if (existing) existing.count += 1;
      else map.set(tag.id, { tag, count: 1 });
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name),
  );
}

function inheritedTagSummaryList(details: EntryDetailDto[]) {
  const map = new Map<number, { tag: EntryDetailDto['inherited_tags'][number]; count: number }>();
  for (const detail of details) {
    for (const tag of detail.inherited_tags) {
      const existing = map.get(tag.id);
      if (existing) existing.count += 1;
      else map.set(tag.id, { tag, count: 1 });
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name),
  );
}

function folderSummaryList(details: EntryDetailDto[]) {
  const map = new Map<string, { folder: EntryDetailDto['folders'][number]; count: number }>();
  for (const detail of details) {
    for (const folder of detail.folders) {
      const existing = map.get(folder.id);
      if (existing) existing.count += 1;
      else map.set(folder.id, { folder, count: 1 });
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.count - a.count || a.folder.name.localeCompare(b.folder.name),
  );
}

export const InspectorPanelView: React.FC = () => {
  const stats = useVaultStore((s) => s.stats);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const detailLoading = useVaultStore((s) => s.detailLoading);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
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
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const setManageTagsModalOpen = useVaultStore((s) => s.setManageTagsModalOpen);
  const setManageFoldersModalOpen = useVaultStore((s) => s.setManageFoldersModalOpen);
  const setEmmetModalOpen = useVaultStore((s) => s.setEmmetModalOpen);
  const aiDescribeEntry = useVaultStore((s) => s.aiDescribeEntry);
  const aiSuggestTags = useVaultStore((s) => s.aiSuggestTags);
  const aiSuggestFolders = useVaultStore((s) => s.aiSuggestFolders);
  const addToast = useVaultStore((s) => s.addToast);

  const activeTabs = useAppPreferences((s) => s.preferences.inspectorTabs);
  const updatePreferences = useAppPreferences((s) => s.update);
  const [lastTabAnchor, setLastTabAnchor] = useState<InspectorTab>('details');
  const [revealEntryId, setRevealEntryId] = useState<number | null>(null);
  const [revealInfo, setRevealInfo] = useState<{
    existing_count: number;
    hardlink_count: number;
  } | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [titleEditing, setTitleEditing] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [batchNoteDraft, setBatchNoteDraft] = useState('');
  const [filenameDraft, setFilenameDraft] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [newLinkInput, setNewLinkInput] = useState('');
  const [paletteEditing, setPaletteEditing] = useState(false);
  const [editablePalette, setEditablePalette] = useState<string[]>([]);
  const [paletteSwatchIndex, setPaletteSwatchIndex] = useState(-1);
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
  const [multiDetails, setMultiDetails] = useState<EntryDetailDto[]>([]);
  const [multiDetailsLoading, setMultiDetailsLoading] = useState(false);
  const [multiRefreshTick, setMultiRefreshTick] = useState(0);

  useEffect(() => {
    setPaletteEditing(false);
    setPaletteSwatchIndex(-1);
    setEditablePalette([]);
    setTitleEditing(false);
    setAiResult(null);
    setImgErr(false);
    setBatchNoteDraft('');
    setShowNewFieldForm(false);
  }, [selectedIds]);

  useEffect(() => {
    if (selectedIds.length !== 1 || !selectedDetail || vaultTransport.runtimeKind !== 'tauri') {
      setRevealInfo(null);
      return;
    }
    let alive = true;
    void vaultTransport
      .revealTargets(selectedDetail.id)
      .then((info) => {
        if (alive) {
          setRevealInfo({
            existing_count: info.existing_count,
            hardlink_count: info.hardlink_count,
          });
        }
      })
      .catch(() => {
        if (alive) setRevealInfo(null);
      });
    return () => {
      alive = false;
    };
  }, [selectedIds.length, selectedDetail?.id]);

  useEffect(() => {
    if (selectedIds.length === 1 && selectedDetail) {
      setTitleDraft(selectedDetail.title);
      setNoteDraft(selectedDetail.note);
      setFilenameDraft(selectedDetail.filename);
    }
  }, [
    selectedIds.length,
    selectedDetail?.id,
    selectedDetail?.title,
    selectedDetail?.note,
    selectedDetail?.filename,
  ]);

  const visibleTabs = useMemo<InspectorTab[]>(() => {
    const allowed = selectedIds.length === 1
      ? activeTabs
      : activeTabs.filter((id) => id !== 'ai');
    return allowed.length > 0 ? allowed : ['details'];
  }, [activeTabs, selectedIds.length]);

  const handleTabClick = (id: InspectorTab, e: React.MouseEvent) => {
    const allIds = tabDefs.map((t) => t.id);
    if (e.shiftKey && allIds.includes(lastTabAnchor)) {
      const a = allIds.indexOf(lastTabAnchor);
      const b = allIds.indexOf(id);
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      const range = allIds.slice(lo, hi + 1);
      const next = e.ctrlKey || e.metaKey
        ? Array.from(new Set([...activeTabs, ...range]))
        : range;
      updatePreferences({ inspectorTabs: next });
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const exists = activeTabs.includes(id);
      const next = exists
        ? activeTabs.filter((item) => item !== id)
        : [...activeTabs, id];
      if (next.length > 0) {
        updatePreferences({ inspectorTabs: next });
      }
      setLastTabAnchor(id);
      return;
    }
    updatePreferences({ inspectorTabs: [id] });
    setLastTabAnchor(id);
  };

  useEffect(() => {
    let alive = true;
    if (selectedIds.length <= 1) {
      setMultiDetails([]);
      setMultiDetailsLoading(false);
      return;
    }
    setMultiDetailsLoading(true);
    const ids = selectedIds.slice(0, MULTI_DETAIL_LIMIT);
    void Promise.all(
      ids.map((id) =>
        vaultTransport
          .query<EntryDetailDto>('entry.get_detail', { entry_id: id })
          .catch(() => null),
      ),
    ).then((results) => {
      if (!alive) return;
      setMultiDetails(results.filter((detail): detail is EntryDetailDto => Boolean(detail)));
      setMultiDetailsLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [selectedIds, multiRefreshTick]);

  const isMulti = selectedIds.length > 1;
  const d = !isMulti ? selectedDetail : null;
  const details = isMulti ? multiDetails : d ? [d] : [];
  const tags = useMemo(() => tagSummaryList(details), [details]);
  const inheritedTags = useMemo(() => inheritedTagSummaryList(details), [details]);
  const folderList = useMemo(() => folderSummaryList(details), [details]);
  const combinedLinks = useMemo(
    () => Array.from(new Set(details.flatMap((detail) => detail.links))),
    [details],
  );
  const selectedCards = useMemo(() => {
    const lookup = new Map<number, (typeof cardsByIndex)[number]>();
    Object.values(cardsByIndex).forEach((card) => lookup.set(card.id, card));
    return selectedIds
      .map((id) => lookup.get(id))
      .filter((card): card is NonNullable<typeof card> => Boolean(card));
  }, [cardsByIndex, selectedIds]);
  const stackCards = selectedCards.slice(0, 3);
  const totalSelectedSize =
    selectedCards.length === selectedIds.length
      ? selectedCards.reduce((sum, card) => sum + card.size_bytes, 0)
      : multiDetails.reduce((sum, detail) => sum + detail.size_bytes, 0);
  const selectedTypes = Array.from(
    new Set(
      [
        ...selectedCards.map((card) => card.ext),
        ...multiDetails.map((detail) => detail.ext),
      ]
        .map((ext) => ext.toLowerCase())
        .filter(Boolean),
    ),
  ).sort();
  const missingLinks = selectedCards.filter((card) => card.link_status !== 'ok').length;
  const selectionKey = selectedIds.join(',');
  const detailsTruncated = isMulti && selectedIds.length > MULTI_DETAIL_LIMIT;
  const isLoadingDetails = isMulti && multiDetailsLoading;

  const refreshMulti = () => setMultiRefreshTick((value) => value + 1);

  const setFieldForSelection = async (fieldId: number, value: unknown) => {
    await Promise.all(selectedIds.map((id) => setFieldValue(id, fieldId, value)));
    if (isMulti) refreshMulti();
  };

  const addTagToSelection = async (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    await createAndAssignTag(selectedIds, clean);
    setNewTagInput('');
    if (isMulti) refreshMulti();
  };

  const removeTagFromSelection = async (tagId: number) => {
    await unassignTags(selectedIds, [tagId]);
    if (isMulti) refreshMulti();
  };

  const removeFolderFromSelection = async (folderId: string) => {
    await unassignEntriesFromFolder(folderId, selectedIds);
    if (isMulti) refreshMulti();
  };

  const addLinkToSelection = async (value: string) => {
    const link = value.trim();
    if (!link) return;
    if (isMulti) {
      await Promise.all(
        details.map(async (detail) => {
          if (!detail.links.includes(link)) {
            await setEntryLinks(detail.id, [...detail.links, link]);
          }
        }),
      );
      refreshMulti();
    } else if (d) {
      await setEntryLinks(d.id, [...d.links, link]);
    }
    setNewLinkInput('');
  };

  const removeLinkFromSelection = async (link: string) => {
    if (isMulti) {
      await Promise.all(
        details.map(async (detail) => {
          if (detail.links.includes(link)) {
            await setEntryLinks(
              detail.id,
              detail.links.filter((item) => item !== link),
            );
          }
        }),
      );
      refreshMulti();
    } else if (d) {
      await setEntryLinks(
        d.id,
        d.links.filter((item) => item !== link),
      );
    }
  };

  const applyBatchNote = async (mode: 'append' | 'replace') => {
    const content = batchNoteDraft.trim();
    if (!content) return;
    if (
      mode === 'replace' &&
      !window.confirm(`Replace the notes on ${details.length} selected item(s)?`)
    ) {
      return;
    }
    await Promise.all(
      details.map((detail) => {
        const next = mode === 'append' && detail.note.trim()
          ? `${detail.note}\n\n${content}`
          : content;
        return updateEntryMeta(detail.id, undefined, next);
      }),
    );
    setBatchNoteDraft('');
    refreshMulti();
    addToast(`Updated notes on ${details.length} item(s)`, 'success');
  };

  const beginPaletteEdit = () => {
    if (!d) return;
    setEditablePalette([...d.palette]);
    setPaletteSwatchIndex(d.palette.length > 0 ? 0 : -1);
    setPaletteEditing(true);
  };

  const savePalette = async () => {
    if (!d) return;
    await setEntryPalette(d.id, editablePalette);
    setPaletteEditing(false);
    addToast('Palette saved', 'success');
  };

  const paletteLimit = d?.ext.toLowerCase() === 'colour' ? 32 : 7;
  const tabDefs = isMulti ? TAB_DEFS.filter((item) => item.id !== 'ai') : TAB_DEFS;

  if (selectedIds.length === 0) {
    return (
      <div {...stylex.props(styles.root)} data-vvault-zone="inspector">
        <div {...stylex.props(styles.scroll)}>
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
                  {stats?.total_roots ?? 0} / {stats?.total_tags ?? 0} /{' '}
                  {stats?.total_folders ?? 0}
                </PraxisText>
              </div>
            </div>
          </div>
          <PraxisText type="supporting" size="xs">
            Select an asset card to inspect metadata, manage tags &amp; folders, extract palettes,
            or rename files on disk.
          </PraxisText>
        </div>
      </div>
    );
  }

  const renderLoading = (message: string) => (
    <div {...stylex.props(styles.loading)}>
      <PraxisText size="sm" color="secondary">
        {message}
      </PraxisText>
    </div>
  );

  const renderPalette = () => {
    if (!d) return null;
    return (
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>
            Palette{d.palette.length > 0 ? ` (${d.palette.length})` : ''}
          </span>
          {!paletteEditing ? (
            <button
              type="button"
              onClick={beginPaletteEdit}
              {...stylex.props(styles.miniBtn)}
              aria-label="Edit palette"
            >
              <Pencil size={11} />
              <span>Edit</span>
            </button>
          ) : (
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <PraxisButton
                label="Cancel"
                variant="ghost"
                onClick={() => setPaletteEditing(false)}
              />
              <PraxisButton
                label="Save"
                variant="primary"
                onClick={() => void savePalette()}
              />
            </div>
          )}
        </div>
        <div {...stylex.props(styles.recessedInset)}>
          {paletteEditing ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div {...stylex.props(styles.paletteStrip)}>
                {editablePalette.map((hex, index) => (
                  <div key={`${hex}-${index}`} {...stylex.props(styles.swatchEditWrap)}>
                    <button
                      type="button"
                      title={hex}
                      style={{ backgroundColor: hex }}
                      onClick={() => setPaletteSwatchIndex(index)}
                      {...stylex.props(
                        styles.swatchBtn,
                        index === paletteSwatchIndex && styles.swatchSelected,
                      )}
                    />
                    <button
                      type="button"
                      aria-label={`Remove ${hex}`}
                      style={{ backgroundColor: '#ef4444' }}
                      {...stylex.props(styles.swatchRemove)}
                      onClick={() => {
                        const next = editablePalette.filter((_, i) => i !== index);
                        setEditablePalette(next);
                        setPaletteSwatchIndex(next.length > 0 ? Math.min(index, next.length - 1) : -1);
                      }}
                    >
                      <X size={9} />
                    </button>
                  </div>
                ))}
                {editablePalette.length < paletteLimit && (
                  <button
                    type="button"
                    aria-label="Add palette swatch"
                    {...stylex.props(styles.paletteAdd)}
                    onClick={() => {
                      const next = [...editablePalette, '#FFFFFF'];
                      setEditablePalette(next);
                      setPaletteSwatchIndex(next.length - 1);
                    }}
                  >
                    <Plus size={12} />
                  </button>
                )}
              </div>
              {paletteSwatchIndex >= 0 && editablePalette[paletteSwatchIndex] && (
                <div {...stylex.props(styles.palettePicker)}>
                  <ColorPicker
                    value={editablePalette[paletteSwatchIndex]}
                    onChange={(hex) =>
                      setEditablePalette((previous) =>
                        previous.map((color, index) => (index === paletteSwatchIndex ? hex : color)),
                      )
                    }
                  />
                </div>
              )}
              <PraxisText size="xs" color="secondary">
                Select a swatch to change it. Click × to remove one.
              </PraxisText>
            </div>
          ) : d.palette.length === 0 ? (
            <PraxisText size="xs" color="secondary">
              No extracted colors yet
            </PraxisText>
          ) : (
            <div {...stylex.props(styles.paletteStrip)}>
              {d.palette.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={`Copy ${hex}`}
                  style={{ backgroundColor: hex }}
                  {...stylex.props(styles.swatchBtn)}
                  onClick={() => {
                    void navigator.clipboard?.writeText(hex);
                    addToast(`Copied ${hex}`, 'info');
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderDetailHeader = (detail: EntryDetailDto) => (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={() => openLightbox(detail.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openLightbox(detail.id);
          }
        }}
        title="Open in Full Lightbox"
        {...stylex.props(styles.previewBox)}
      >
        {detail.ext === 'colour' && detail.palette.length > 0 ? (
          <div style={{ display: 'flex', width: '100%', height: '100%' }}>
            {detail.palette.map((hex) => (
              <div key={hex} style={{ flex: 1, backgroundColor: hex }} title={hex} />
            ))}
          </div>
        ) : VIDEO_EXTS.has(detail.ext.toLowerCase()) ? (
          <video
            key={detail.id}
            src={`${vaultTransport.resolveAssetUrl(detail.id)}#t=0.1`}
            controls
            playsInline
            preload="metadata"
            onClick={(event) => event.stopPropagation()}
            {...stylex.props(styles.previewImg)}
          />
        ) : AUDIO_EXTS.has(detail.ext.toLowerCase()) ? (
          <div
            onClick={(event) => event.stopPropagation()}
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
              {detail.filename}
            </PraxisText>
            <audio
              key={detail.id}
              src={vaultTransport.resolveAssetUrl(detail.id)}
              controls
              preload="metadata"
              style={{ width: '92%', height: '34px' }}
            />
          </div>
        ) : detail.ext.toLowerCase() === 'avif' && imgErr ? (
          <img
            src={vaultTransport.resolveAssetUrl(detail.id)}
            alt={detail.title}
            {...stylex.props(styles.previewImg)}
          />
        ) : THUMBNAILABLE_EXTS.has(detail.ext.toLowerCase()) && !imgErr ? (
          <img
            src={vaultTransport.resolveThumbUrl(detail.id, `${detail.id}-${detail.modified_at}`)}
            alt={detail.title}
            onError={() => setImgErr(true)}
            {...stylex.props(styles.previewImg)}
          />
        ) : FONT_EXTS.has(detail.ext.toLowerCase()) ? (
          <span style={{ fontSize: 44, fontWeight: 700 }}>Aa</span>
        ) : (
          <PraxisText size="lg" weight="semibold">
            .{detail.ext.toUpperCase()}
          </PraxisText>
        )}
        <span {...stylex.props(styles.previewExpandHint)}>
          <Maximize2 size={12} />
        </span>
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.titleRow)}>
          {titleEditing ? (
            <div style={{ flex: 1, minWidth: 0 }}>
              <PraxisTextInput
                value={titleDraft}
                onChange={setTitleDraft}
                autoFocus
                onEnter={(value) => {
                  if (value.trim()) {
                    void updateEntryMeta(detail.id, value.trim(), undefined);
                  }
                  setTitleEditing(false);
                }}
                onBlur={() => {
                  if (titleDraft.trim() && titleDraft.trim() !== detail.title) {
                    void updateEntryMeta(detail.id, titleDraft.trim(), undefined);
                  } else if (!titleDraft.trim()) {
                    setTitleDraft(detail.title);
                  }
                  setTitleEditing(false);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setTitleDraft(detail.title);
                    setTitleEditing(false);
                  }
                }}
                ariaLabel="Entry title"
              />
            </div>
          ) : (
            <>
              <div
                {...stylex.props(styles.titleText)}
                onClick={() => setTitleEditing(true)}
                onDoubleClick={() => setTitleEditing(true)}
                title="Click to rename"
              >
                <PraxisText size="md" weight="semibold" maxLines={2}>
                  {detail.title}
                </PraxisText>
              </div>
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<Pencil size={12} />}
                ariaLabel="Rename entry"
                onClick={() => setTitleEditing(true)}
              />
            </>
          )}
        </div>
        <span {...stylex.props(styles.metadataLine)}>
          {detail.ext.toUpperCase()} ·{' '}
          {detail.width > 0 && detail.height > 0
            ? `${detail.width} × ${detail.height}`
            : 'No dimensions'}{' '}
          · {formatBytes(detail.size_bytes)} · {formatDateShort(detail.modified_at)}
        </span>
      </div>
    </>
  );

  const renderDetailNote = (detail: EntryDetailDto) => (
    <div {...stylex.props(styles.section)}>
      <div {...stylex.props(styles.sectionHead)}>
        <span {...stylex.props(styles.sectionTitle)}>Note</span>
        {noteDraft !== detail.note && (
          <button
            type="button"
            onClick={() => void updateEntryMeta(detail.id, undefined, noteDraft)}
            {...stylex.props(styles.miniBtn)}
          >
            <span>Save Note</span>
          </button>
        )}
      </div>
      <div {...stylex.props(styles.recessedInset)}>
        <textarea
          value={noteDraft}
          onChange={(event) => setNoteDraft(event.target.value)}
          onBlur={() => {
            if (noteDraft !== detail.note) {
              void updateEntryMeta(detail.id, undefined, noteDraft);
            }
          }}
          placeholder="Add notes, prompts, or references..."
          aria-label="Markdown notes"
          {...stylex.props(styles.noteArea)}
        />
      </div>
    </div>
  );

  const renderLinks = (links: string[]) => {
    const linkActionsDisabled = isMulti && (isLoadingDetails || details.length === 0);
    return (
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Links</span>
        </div>
        {links.map((url) => (
          <div key={url} {...stylex.props(styles.linkRow)}>
            <a href={url} target="_blank" rel="noreferrer" {...stylex.props(styles.anchor)}>
              <Link2 size={11} /> {url}
            </a>
            <PraxisIconButton
              size="sm"
              variant="ghost"
              icon={<Trash2 size={11} />}
              ariaLabel="Remove link"
              isDisabled={linkActionsDisabled}
              onClick={() => void removeLinkFromSelection(url)}
            />
          </div>
        ))}
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PraxisTextInput
              value={newLinkInput}
              onChange={setNewLinkInput}
              onEnter={(value) => void addLinkToSelection(value)}
              placeholder={isMulti ? 'Add URL to all selected...' : 'https://...'}
              ariaLabel="Add external URL"
              isDisabled={linkActionsDisabled}
            />
          </div>
          <PraxisIconButton
            size="sm"
            icon={<Plus size={13} />}
            ariaLabel="Add URL"
            variant="secondary"
            isDisabled={linkActionsDisabled}
            onClick={() => void addLinkToSelection(newLinkInput)}
          />
        </div>
      </div>
    );
  };

  const renderDetailsTab = () => {
    if (isMulti) {
      return (
        <>
          <div {...stylex.props(styles.multiStackWrap)}>
            {(stackCards.length > 0
              ? stackCards
              : selectedIds.slice(0, 3).map((id) => ({ id, thumb_key: '', title: `#${id}` }))
            ).map((item, idx, arr) => {
              const revIdx = arr.length - 1 - idx;
              const rotations = [-7, 5, 0];
              const offsets = [-20, 18, 0];
              return (
                <div
                  key={item.id}
                  {...stylex.props(styles.stackCard)}
                  style={{
                    transform: `translate(${offsets[revIdx % offsets.length]}px, ${revIdx * -4}px) rotate(${rotations[revIdx % rotations.length]}deg)`,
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
            })}
            <span {...stylex.props(styles.multiBadge)} style={{ zIndex: 10 }}>
              {selectedIds.length} Selected
            </span>
          </div>
          <PraxisText size="xs" color="secondary">
            Shared controls apply to the selected set.
            {detailsTruncated
              ? ` Details are shown for the first ${MULTI_DETAIL_LIMIT} items.`
              : ''}
          </PraxisText>

          {isLoadingDetails ? (
            renderLoading('Loading selected details…')
          ) : (
            <div {...stylex.props(styles.section)}>
              <div {...stylex.props(styles.sectionHead)}>
                <span {...stylex.props(styles.sectionTitle)}>Shared Note</span>
              </div>
              <div {...stylex.props(styles.recessedInset)}>
                <textarea
                  value={batchNoteDraft}
                  onChange={(event) => setBatchNoteDraft(event.target.value)}
                  placeholder="Append or replace notes across the selected items..."
                  aria-label="Shared note for selected items"
                  {...stylex.props(styles.noteArea)}
                />
                <div {...stylex.props(sharedStyles.rowCompact)}>
                  <PraxisButton
                    label="Append to all"
                    variant="secondary"
                    isDisabled={!batchNoteDraft.trim() || details.length === 0}
                    onClick={() => void applyBatchNote('append')}
                  />
                  <PraxisButton
                    label="Replace all"
                    variant="ghost"
                    isDisabled={!batchNoteDraft.trim() || details.length === 0}
                    onClick={() => void applyBatchNote('replace')}
                  />
                </div>
              </div>
            </div>
          )}

          {renderLinks(combinedLinks)}

          <PraxisButton
            label={`Move ${selectedIds.length} Items to Trash`}
            variant="secondary"
            icon={<Trash2 size={13} />}
            onClick={() => {
              void useVaultStore.getState().requestTrashEntries(selectedIds);
            }}
          />
        </>
      );
    }

    if (!d) return renderLoading('Loading entry details...');

    return (
      <>
        {renderDetailHeader(d)}
        <div {...stylex.props(styles.hairlineDivider)} />
        {renderPalette()}
        {renderDetailNote(d)}
        {renderLinks(d.links)}
      </>
    );
  };

  const renderTagsTab = () => {
    if (isMulti && isLoadingDetails) return renderLoading('Loading selected details…');
    return (
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>
            Tags ({tags.length}
            {inheritedTags.length > 0 ? ` + ${inheritedTags.length} inherited` : ''})
          </span>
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
        {isMulti && detailsTruncated && (
          <div {...stylex.props(styles.emptyHint)}>
            Showing tags from the first {MULTI_DETAIL_LIMIT} selected items.
          </div>
        )}
        {isMulti && isLoadingDetails ? (
          renderLoading('Loading tags…')
        ) : (
          <>
            <div {...stylex.props(sharedStyles.rowWrap)}>
              {tags.map(({ tag, count }) => (
                <PraxisToken
                  key={tag.id}
                  label={isMulti ? `${tag.name} (${count})` : tag.name}
                  color={tagBadgeColor(tag.color)}
                  onRemove={() => void removeTagFromSelection(tag.id)}
                />
              ))}
              {inheritedTags.map(({ tag, count }) => (
                <PraxisToken
                  key={`inh-${tag.id}`}
                  label={isMulti ? `↑ ${tag.name} (${count})` : `↑ ${tag.name}`}
                  color="purple"
                />
              ))}
            </div>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <PraxisTextInput
                  value={newTagInput}
                  onChange={setNewTagInput}
                  onEnter={(value) => void addTagToSelection(value)}
                  placeholder={isMulti ? 'Assign tag to all...' : 'Quick add tag...'}
                  ariaLabel="Quick add tag"
                />
              </div>
              <PraxisIconButton
                size="sm"
                icon={<Plus size={13} />}
                ariaLabel="Add tag"
                variant="secondary"
                onClick={() => void addTagToSelection(newTagInput)}
              />
            </div>
            {tags.length === 0 && inheritedTags.length === 0 && (
              <div {...stylex.props(styles.emptyHint)}>No tags assigned.</div>
            )}
          </>
        )}
      </div>
    );
  };

  const renderFoldersTab = () => {
    if (isMulti && isLoadingDetails) return renderLoading('Loading selected details…');
    return (
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Folders ({folderList.length})</span>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <button
              type="button"
              onClick={() => setManageFoldersModalOpen(true)}
              {...stylex.props(styles.miniBtn)}
              aria-label="Manage folders for the selected items"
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
              <FolderPlus size={11} />
              <span>New</span>
            </button>
          </div>
        </div>
        {isMulti && detailsTruncated && (
          <div {...stylex.props(styles.emptyHint)}>
            Showing folders from the first {MULTI_DETAIL_LIMIT} selected items.
          </div>
        )}
        {folderList.length > 0 ? (
          <div {...stylex.props(sharedStyles.rowWrap)}>
            {folderList.map(({ folder, count }) => (
              <PraxisToken
                key={folder.id}
                label={isMulti ? `${folder.name} (${count})` : folder.name}
                onRemove={() => void removeFolderFromSelection(folder.id)}
              />
            ))}
          </div>
        ) : (
          <div {...stylex.props(styles.emptyHint)}>
            No folders assigned. Use Manage to choose a grid of folders.
          </div>
        )}
      </div>
    );
  };

  const renderAiTab = () => {
    if (!d) return renderLoading('Loading entry details...');
    const activeDescription = aiResult?.description ?? d.ai_description ?? null;
    return (
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>AI Studio</span>
        </div>
        <div {...stylex.props(sharedStyles.rowWrap)}>
          <PraxisButton
            label={activeDescription ? 'Regenerate Description' : 'Describe'}
            variant="ghost"
            icon={<Cpu size={12} />}
            isDisabled={aiBusy}
            onClick={() => {
              setAiBusy(true);
              void aiDescribeEntry(d.id, Boolean(activeDescription))
                .then((description) => {
                  if (description) setAiResult((previous) => ({ ...previous, description }));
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
                .then((suggestedTags) => setAiResult((previous) => ({ ...previous, tags: suggestedTags })))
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
                .then((folders) => setAiResult((previous) => ({ ...previous, folders })))
                .finally(() => setAiBusy(false));
            }}
          />
        </div>
        {activeDescription && (
          <div {...stylex.props(styles.recessedInset)}>
            <PraxisText size="xs" color="secondary">
              {activeDescription}
            </PraxisText>
            <PraxisButton
              label="Append to Note"
              variant="ghost"
              onClick={() => {
                const next = d.note
                  ? `${d.note}\n\n${activeDescription}`
                  : activeDescription;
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
            {aiResult.folders.map((folder) => {
              if (!folder.folder_id) return null;
              return (
                <PraxisButton
                  key={folder.folder_id}
                  label={`+ ${folder.path ?? folder.name}`}
                  variant="ghost"
                  onClick={() => void assignEntriesToFolder(folder.folder_id as string, [d.id])}
                />
              );
            })}
          </div>
        )}
        {!aiResult && (
          <div {...stylex.props(styles.emptyHint)}>
            Describe uses the configured vision route when available; otherwise it uses metadata
            and notes.
          </div>
        )}
      </div>
    );
  };

  const renderFieldsTab = () => {
    if (isMulti && isLoadingDetails) return renderLoading('Loading selected details…');
    return (
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>Custom Fields</span>
          <button
            type="button"
            onClick={() => setShowNewFieldForm((value) => !value)}
            {...stylex.props(styles.miniBtn)}
            aria-label="Define custom field"
          >
            <Plus size={11} />
            <span>Define</span>
          </button>
        </div>
        {isMulti && (
          <div {...stylex.props(styles.emptyHint)}>
            Values apply to all {selectedIds.length} selected items.
            {detailsTruncated ? ` Mixed detection uses the first ${MULTI_DETAIL_LIMIT}.` : ''}
          </div>
        )}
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
                { value: 'dropdown', label: 'Dropdown' },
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
        {fieldDefs.length === 0 && (
          <div {...stylex.props(styles.emptyHint)}>
            No custom fields yet. Define one to store reusable metadata.
          </div>
        )}
        {fieldDefs.map((def) => {
          const info = fieldValueInfo(details, def.id);
          const mixedLabel = info.mixed ? `${def.label} · mixed` : def.label;
          if (def.field_type === 'boolean') {
            return (
              <PraxisSwitch
                key={`${selectionKey}-${def.id}`}
                label={mixedLabel}
                checked={!info.mixed && Boolean(info.value)}
                onChange={(next) => void setFieldForSelection(def.id, next)}
              />
            );
          }
          if (def.field_type === 'dropdown' && def.options.length > 0) {
            return (
              <div key={`${selectionKey}-${def.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <PraxisText size="xs" color="secondary">
                  {mixedLabel}
                </PraxisText>
                <PraxisSelect
                  size="sm"
                  value={info.mixed ? '' : typeof info.value === 'string' ? info.value : ''}
                  options={[
                    ...(info.mixed
                      ? [{ value: '', label: 'Mixed — choose to set all' }]
                      : []),
                    ...def.options.map((option) => ({ value: option, label: option })),
                  ]}
                  onChange={(next) => {
                    if (next) void setFieldForSelection(def.id, next);
                  }}
                  fullWidth
                />
              </div>
            );
          }
          return (
            <FieldValueRow
              key={`${selectionKey}-${def.id}`}
              label={mixedLabel}
              initial={info.mixed ? '' : info.value !== undefined && info.value !== null ? String(info.value) : ''}
              placeholder={info.mixed ? 'Mixed — type to set all' : undefined}
              isNumber={def.field_type === 'number'}
              onCommit={(raw) => {
                const value = def.field_type === 'number' ? Number(raw) : raw;
                void setFieldForSelection(def.id, value);
              }}
            />
          );
        })}
      </div>
    );
  };

  const renderPropertiesTab = () => {
    if (isMulti) {
      const detailsAvailable = !isLoadingDetails && multiDetails.length > 0;
      return (
        <>
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHead)}>
              <span {...stylex.props(styles.sectionTitle)}>Properties</span>
            </div>
            <div {...stylex.props(styles.recessedInset)}>
              <div {...stylex.props(styles.propRow)}>
                <PraxisText size="xs" color="secondary">
                  Selected
                </PraxisText>
                <PraxisText type="code" size="xs" tabularNums>
                  {selectedIds.length}
                </PraxisText>
              </div>
              <div {...stylex.props(styles.propRow)}>
                <PraxisText size="xs" color="secondary">
                  Total Size
                </PraxisText>
                <PraxisText type="code" size="xs" tabularNums>
                  {formatBytes(totalSelectedSize)}
                </PraxisText>
              </div>
              <div {...stylex.props(styles.propRow)}>
                <PraxisText size="xs" color="secondary">
                  Types
                </PraxisText>
                <PraxisText type="code" size="xs">
                  {selectedTypes.length > 0 ? selectedTypes.join(', ') : '—'}
                </PraxisText>
              </div>
              {missingLinks > 0 && (
                <div {...stylex.props(styles.propRow)}>
                  <PraxisText size="xs" color="secondary">
                    Missing Links
                  </PraxisText>
                  <PraxisText type="code" size="xs">
                    {missingLinks}
                  </PraxisText>
                </div>
              )}
            </div>
            {isLoadingDetails && (
              <PraxisText size="xs" color="secondary">
                Loading selected details…
              </PraxisText>
            )}
            {detailsAvailable && detailsTruncated && (
              <PraxisText size="xs" color="secondary">
                Detailed fields cover the first {MULTI_DETAIL_LIMIT} selected items.
              </PraxisText>
            )}
          </div>
        </>
      );
    }

    if (!d) return renderLoading('Loading entry details...');

    return (
      <>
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
                Type / Extension
              </PraxisText>
              <PraxisText type="code" size="xs">
                {d.ext.toUpperCase()}
              </PraxisText>
            </div>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">
                Created
              </PraxisText>
              <PraxisText type="code" size="xs">
                {formatDateShort(d.created_at)}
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
            {d.indexed_at && (
              <div {...stylex.props(styles.propRow)}>
                <PraxisText size="xs" color="secondary">
                  Added
                </PraxisText>
                <PraxisText type="code" size="xs">
                  {formatDateShort(d.indexed_at)}
                </PraxisText>
              </div>
            )}
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">
                Storage
              </PraxisText>
              <PraxisText type="code" size="xs">
                {d.shadow_mode === 'keep_managed'
                  ? 'Vault Managed (Shadow)'
                  : d.shadow_rel_path
                    ? d.root_id !== null
                      ? 'Local + Shadow'
                      : 'Vault Managed (Shadow)'
                    : d.root_id !== null
                      ? 'Local'
                      : 'Virtual'}
              </PraxisText>
            </div>
            {(d.rel_path || d.last_known_abs_path) && (
              <PraxisText type="code" size="xs" color="secondary" maxLines={2}>
                {d.rel_path ?? d.last_known_abs_path}
              </PraxisText>
            )}
          </div>
        </div>

        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHead)}>
            <span {...stylex.props(styles.sectionTitle)}>Filename</span>
          </div>
          {d.root_id !== null && (
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <PraxisTextInput
                  value={filenameDraft}
                  onChange={setFilenameDraft}
                  onEnter={(value) => {
                    if (value.trim() && value !== d.filename) {
                      void renameEntryOnDisk(d.id, value.trim());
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

        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHead)}>
            <span {...stylex.props(styles.sectionTitle)}>Typed Relations</span>
          </div>
          {d.relations.map((relation) => (
            <div key={relation.id} {...stylex.props(styles.linkRow)}>
              <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                <GitBranch size={11} /> {relation.predicate} → {relation.object_kind}:
                {relation.object_id}
              </PraxisText>
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<Trash2 size={11} />}
                ariaLabel="Remove relation"
                onClick={() => void removeRelation(relation.id)}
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
                onEnter={(value) => {
                  if (relPred.trim() && value.trim()) {
                    void addRelation({
                      subject_kind: 'entry',
                      subject_id: String(d.id),
                      predicate: relPred.trim(),
                      object_kind: 'entry',
                      object_id: value.trim(),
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
      </>
    );
  };

  const renderSingleTab = (id: InspectorTab) => {
    if (id === 'details') return renderDetailsTab();
    if (id === 'tags') return renderTagsTab();
    if (id === 'folders') return renderFoldersTab();
    if (id === 'ai') return renderAiTab();
    if (id === 'fields') return renderFieldsTab();
    if (id === 'properties') return renderPropertiesTab();
    return null;
  };

  const renderTabContent = () => {
    if (!isMulti && !d) {
      return renderLoading(detailLoading ? 'Loading entry details...' : 'Select an entry');
    }
    const ordered = tabDefs.map((t) => t.id).filter((id) => visibleTabs.includes(id));
    if (ordered.length <= 1) {
      return renderSingleTab(ordered[0] ?? 'details');
    }
    return (
      <>
        {ordered.map((id, idx) => (
          <React.Fragment key={id}>
            {idx > 0 && <div {...stylex.props(styles.hairlineDivider)} />}
            {renderSingleTab(id)}
          </React.Fragment>
        ))}
      </>
    );
  };

  return (
    <div {...stylex.props(styles.root)} data-vvault-zone="inspector">
      <div {...stylex.props(styles.tabBar)}>
        <div {...stylex.props(styles.tabs)}>
          {tabDefs.map((item) => {
            const isSelected = visibleTabs.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                title={`${item.label} (Ctrl+Click to stack · Shift+Click for range)`}
                aria-pressed={isSelected}
                onClick={(e) => handleTabClick(item.id, e)}
                {...stylex.props(styles.tabButton, isSelected && styles.tabButtonActive)}
              >
                {item.icon}
              </button>
            );
          })}
        </div>
        {!isMulti && d && (
          <div {...stylex.props(styles.tabActions)}>
            {vaultTransport.runtimeKind === 'tauri' && (
              <>
                {revealInfo && (
                  <span
                    title={
                      revealInfo.hardlink_count > 1 || revealInfo.existing_count > 1
                        ? `${revealInfo.existing_count} file location(s), ${revealInfo.hardlink_count} OS hardlink(s)`
                        : 'Normal single file'
                    }
                    style={{
                      fontSize: 10,
                      fontWeight: 600,
                      padding: '1px 5px',
                      borderRadius: 999,
                      border: `1px solid ${praxisVars.borderSubtle}`,
                      color:
                        revealInfo.hardlink_count > 1 || revealInfo.existing_count > 1
                          ? praxisVars.accentPrimary
                          : praxisVars.textMuted,
                      background:
                        revealInfo.hardlink_count > 1 || revealInfo.existing_count > 1
                          ? praxisVars.accentSoft
                          : 'transparent',
                      whiteSpace: 'nowrap',
                      userSelect: 'none',
                    }}
                  >
                    {revealInfo.hardlink_count > 1
                      ? `${revealInfo.hardlink_count} links`
                      : revealInfo.existing_count > 1
                        ? `${revealInfo.existing_count} copies`
                        : 'Normal'}
                  </span>
                )}
                <PraxisIconButton
                  size="sm"
                  variant="ghost"
                  icon={<FolderOpen size={13} />}
                  ariaLabel="Reveal in Explorer"
                  onClick={() =>
                    void smartRevealEntry(d.id, setRevealEntryId, (msg) =>
                      addToast(msg, 'error'),
                    )
                  }
                />
              </>
            )}
            <PraxisIconButton
              size="sm"
              variant="ghost"
              icon={<ExternalLink size={13} />}
              ariaLabel="Open Source"
              onClick={() =>
                void vaultTransport
                  .openInOs(d.id)
                  .catch((error) => addToast(String(error), 'error'))
              }
            />
          </div>
        )}
      </div>
      <div {...stylex.props(styles.scroll)}>{renderTabContent()}</div>
      <RevealTargetsModal entryId={revealEntryId} onClose={() => setRevealEntryId(null)} />
    </div>
  );
};

const FieldValueRow: React.FC<{
  label: string;
  initial: string;
  isNumber?: boolean;
  placeholder?: string;
  onCommit: (raw: string) => void;
}> = ({ label, initial, isNumber = false, placeholder, onCommit }) => {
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
            placeholder={placeholder}
            clearable={false}
            ariaLabel={label}
          />
        </div>
        <PraxisButton label="Set" variant="ghost" onClick={() => submit()} />
      </div>
    </div>
  );
};
