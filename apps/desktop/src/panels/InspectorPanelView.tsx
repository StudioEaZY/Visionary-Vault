import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  EyeOff,
  FileText,
  Folder,
  GitBranch,
  Info,
  Link2,
  ListPlus,
  Music,
  Pencil,
  Pipette,
  Plus,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
  Maximize2,
} from 'lucide-react';
import {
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
import {
  useVaultStore,
  type AiBatchDescriptionOutcome,
  type AiOrganizeFolderSuggestion,
  type AiOrganizeItem,
  type AiOrganizeOutcome,
} from '../store/vaultStore';
import {
  type InspectorTab,
  type PaletteSwatchShape,
  useAppPreferences,
} from '../store/preferencesStore';
import { useI18n } from '../i18n/i18nStore';
import { pickExpressiveShape } from '../styles/materialExpressiveShapes';
import { deriveFieldKey, FieldsManagerModal, RatingGlyph } from '../components/FieldsManagerModal';
import { usePaletteSwatchMenu } from '../hooks/usePaletteSwatchMenu';
import { formatBytes, formatDateShort, sharedStyles, tagBadgeColor } from '../styles/shared';
import { THUMBNAILABLE_EXTS } from '../components/GalleryCard';
import { PaletteEyedropperModal } from '../components/PaletteEyedropperModal';
import { RevealTargetsModal, smartRevealEntry } from '../components/RevealTargetsModal';
import { useManagedMediaRef } from '../media/playbackCoordinator';

const FONT_EXTS = new Set(['ttf', 'otf', 'woff', 'woff2']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
const MULTI_DETAIL_LIMIT = 200;

function stripExtension(title: string, ext: string): string {
  const cleanExt = ext.replace(/^\./, '').trim();
  if (!cleanExt) return title;
  const suffix = `.${cleanExt}`;
  if (title.toLowerCase().endsWith(suffix.toLowerCase()) && title.length > suffix.length) {
    return title.slice(0, -suffix.length);
  }
  return title;
}

function formatMetadataValue(value: unknown): string {
  if (value === null || value === undefined) return '-';
  if (Array.isArray(value)) return value.map((item) => formatMetadataValue(item)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function aiTagSuggestionKey(entryId: number, name: string): string {
  return `tag:${entryId}:${name.trim().toLowerCase()}`;
}

function normalizeAiFolderPath(path: string): string {
  return path.trim().toLowerCase().replace(/\s+/g, '');
}

function aiFolderSuggestionKey(
  entryId: number,
  folder: Pick<AiOrganizeFolderSuggestion, 'folder_id' | 'name' | 'path'>,
): string {
  const folderKey = folder.folder_id
    ? `id:${folder.folder_id}`
    : `path:${normalizeAiFolderPath(folder.path ?? folder.name)}`;
  return `folder:${entryId}:${folderKey}`;
}

function swatchShapeStyle(shape: PaletteSwatchShape, index: number): React.CSSProperties {
  if (shape === 'circle') {
    return { width: 24, height: 24, borderRadius: '999px' };
  }
  if (shape === 'rounded') {
    return { width: 28, height: 22, borderRadius: '7px' };
  }
  if (shape === 'expressive') {
    const radii = [
      '12px 6px 12px 6px',
      '6px 12px 6px 12px',
      '999px',
      '10px 10px 4px 10px',
      '4px 10px 10px 10px',
    ];
    return { width: 28, height: 22, borderRadius: radii[index % radii.length] };
  }
  return { width: 34, height: 20, borderRadius: '999px' };
}

function shortLinkLabel(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    padding: '10px 14px 16px',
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
    gap: '14px',
    paddingRight: '2px',
  },
  tabBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    paddingBottom: '8px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    flexShrink: 0,
    userSelect: 'none',
  },
  tabs: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    minWidth: 0,
    overflowX: 'auto',
  },
  tabButton: {
    width: '30px',
    height: '28px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.08)',
    backgroundColor: 'rgba(255,255,255,0.02)',
    color: praxisVars.textMuted,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    transitionProperty: 'background-color, color, border-color',
    transitionDuration: '120ms',
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.07)',
      color: praxisVars.textPrimary,
    },
  },
  tabButtonActive: {
    backgroundColor: praxisVars.accentSoft,
    borderColor: praxisVars.accentPrimary,
    color: praxisVars.accentPrimary,
  },
  headerActionRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0,
  },
  headerTextBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '26px',
    paddingInline: '7px',
    borderRadius: '7px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12px',
    fontWeight: 500,
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.07)',
      color: praxisVars.textPrimary,
    },
  },
  previewBox: {
    width: '100%',
    height: '214px',
    flexShrink: 0,
    borderRadius: '12px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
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
  previewTopPill: {
    position: 'absolute',
    top: '9px',
    left: '9px',
    padding: '3px 9px',
    borderRadius: '999px',
    backgroundColor: 'rgba(15, 18, 25, 0.78)',
    backdropFilter: 'blur(8px)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.12)',
    color: '#d8dee9',
    fontSize: '10.5px',
    fontWeight: 600,
    letterSpacing: '0.02em',
    pointerEvents: 'none',
    zIndex: 4,
  },
  previewExpandBtn: {
    position: 'absolute',
    right: '9px',
    bottom: '9px',
    width: '28px',
    height: '28px',
    borderRadius: '8px',
    backgroundColor: 'rgba(15, 18, 25, 0.78)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.14)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#e5e7eb',
    zIndex: 4,
  },
  centeredTitleWrap: {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    marginTop: '-4px',
  },
  centeredTitleBtn: {
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '17px',
    fontWeight: 700,
    lineHeight: 1.25,
    fontFamily: praxisVars.fontUi,
    textAlign: 'center',
    cursor: 'text',
    padding: '2px 8px',
    borderRadius: '7px',
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.06)',
    },
  },
  paletteRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    width: '100%',
  },
  palettePillBar: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    padding: '6px 9px',
    borderRadius: '999px',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.1)',
    flexWrap: 'wrap',
    maxWidth: 'calc(100% - 42px)',
  },
  swatchBtn: {
    borderWidth: 0,
    cursor: 'pointer',
    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.14)',
    padding: 0,
    transitionProperty: 'transform',
    transitionDuration: '120ms',
    ':hover': {
      transform: 'scale(1.08)',
    },
  },
  pipetteBtn: {
    width: '30px',
    height: '30px',
    borderRadius: '9px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(255,255,255,0.04)',
    color: praxisVars.textSecondary,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.1)',
      color: praxisVars.textPrimary,
    },
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  sectionHead: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  sectionTitle: {
    fontSize: '12.5px',
    fontWeight: 600,
    color: praxisVars.textPrimary,
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
  },
  inlineActionLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12px',
    fontWeight: 500,
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    padding: '2px 4px',
    borderRadius: '6px',
    flexShrink: 0,
    whiteSpace: 'nowrap',
    ':hover': {
      color: praxisVars.textPrimary,
      backgroundColor: 'rgba(255,255,255,0.06)',
    },
  },
  orgRow: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '8px',
  },
  orgPills: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  orgPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '26px',
    paddingInline: '9px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(255,255,255,0.045)',
    color: praxisVars.textPrimary,
    fontSize: '12px',
    fontWeight: 500,
    maxWidth: '100%',
  },
  pillCount: {
    fontSize: '10.5px',
    fontWeight: 600,
    color: praxisVars.textMuted,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: '4px',
    padding: '0 4px',
    lineHeight: '16px',
  },
  pillRemoveBtn: {
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textMuted,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    marginLeft: '1px',
    ':hover': {
      color: '#ef4444',
    },
  },
  aiActionRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: '6px',
    paddingTop: '2px',
  },
  aiActionBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    paddingInline: '10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(255,255,255,0.04)',
    color: praxisVars.textPrimary,
    fontSize: '12px',
    fontWeight: 500,
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.09)',
      borderColor: praxisVars.borderStrong,
    },
  },
  notesBox: {
    borderRadius: '10px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '10px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  notePreviewBtn: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '8px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12.5px',
    lineHeight: 1.48,
    textAlign: 'left',
    fontFamily: praxisVars.fontUi,
    padding: 0,
    cursor: 'pointer',
    width: '100%',
  },
  noteArea: {
    width: '100%',
    minHeight: '72px',
    resize: 'vertical',
    borderWidth: 0,
    outline: 'none',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '12.5px',
    lineHeight: 1.48,
    fontFamily: praxisVars.fontUi,
  },
  linkPillRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
  },
  linkPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    paddingInline: '10px',
    borderRadius: '8px',
    backgroundColor: 'rgba(255,255,255,0.045)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.1)',
    color: praxisVars.textPrimary,
    fontSize: '12px',
    textDecoration: 'none',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    maxWidth: '100%',
    ':hover': {
      borderColor: praxisVars.borderStrong,
      backgroundColor: 'rgba(255,255,255,0.08)',
    },
  },
  relationsRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  thumbStrip: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
  },
  miniThumb: {
    width: '28px',
    height: '28px',
    borderRadius: '6px',
    objectFit: 'cover',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    cursor: 'pointer',
  },
  relBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '25px',
    paddingInline: '9px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(255,255,255,0.04)',
    color: praxisVars.textPrimary,
    fontSize: '11.5px',
    fontWeight: 500,
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(255,255,255,0.09)',
    },
  },
  multiStackStage: {
    position: 'relative',
    width: '100%',
    height: '214px',
    flexShrink: 0,
    borderRadius: '12px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  stackCard: {
    position: 'absolute',
    borderRadius: '11px',
    backgroundColor: praxisVars.surfaceElevated,
    overflow: 'hidden',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    boxShadow: '0 12px 28px rgba(0, 0, 0, 0.52)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  multiSelectedBadge: {
    position: 'absolute',
    right: '10px',
    bottom: '10px',
    padding: '4px 11px',
    borderRadius: '999px',
    backgroundColor: praxisVars.accentPrimary,
    color: praxisVars.accentContrast,
    fontSize: '11.5px',
    fontWeight: 700,
    boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
    zIndex: 12,
  },
  detailsInline: {
    fontSize: '12px',
    color: praxisVars.textMuted,
    lineHeight: 1.45,
  },
  propsInlineRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '12px',
    fontSize: '11.5px',
    color: praxisVars.textMuted,
  },
  dangerTrashBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '7px',
    height: '32px',
    paddingInline: '14px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(239, 68, 68, 0.35)',
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    color: '#f87171',
    fontSize: '12px',
    fontWeight: 600,
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    alignSelf: 'flex-start',
    ':hover': {
      backgroundColor: 'rgba(239, 68, 68, 0.22)',
      borderColor: 'rgba(239, 68, 68, 0.55)',
    },
  },
  hairlineDivider: {
    height: '1px',
    width: '100%',
    backgroundColor: praxisVars.borderSubtle,
    flexShrink: 0,
  },
  recessedInset: {
    borderRadius: '10px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '10px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '7px',
  },
  propRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    fontSize: '12px',
  },
  emptyHint: {
    fontSize: '11px',
    color: praxisVars.textMuted,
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

function resolveRelationPeer(
  rel: EntryDetailDto['relations'][number],
  currentEntryId: number,
): {
  direction: 'out' | 'in';
  peerKind: string;
  peerId: string;
  peerLabel: string;
  peerEntryId: number | null;
} {
  const cur = String(currentEntryId);
  const isOutgoing = rel.subject_kind === 'entry' && rel.subject_id === cur;
  const peerKind = isOutgoing ? rel.object_kind : rel.subject_kind;
  const peerId = isOutgoing ? rel.object_id : rel.subject_id;
  const rawLabel = isOutgoing ? rel.object_label : rel.subject_label;
  const peerLabel = rawLabel && rawLabel.trim() ? rawLabel.trim() : `${peerKind}:${peerId}`;
  const numId = peerKind === 'entry' ? Number(peerId) : NaN;
  return {
    direction: isOutgoing ? 'out' : 'in',
    peerKind,
    peerId,
    peerLabel,
    peerEntryId: Number.isFinite(numId) ? numId : null,
  };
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
  const { t } = useI18n();
  const stats = useVaultStore((s) => s.stats);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const managedPreviewVideoRef = useManagedMediaRef(
    'inspector',
    selectedIds.length === 1 ? selectedIds[0] : 0,
  );
  const managedPreviewAudioRef = useManagedMediaRef(
    'inspector',
    selectedIds.length === 1 ? selectedIds[0] : 0,
  );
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
  const ensureFolderPathAndAssign = useVaultStore((s) => s.ensureFolderPathAndAssign);
  const unassignEntriesFromFolder = useVaultStore((s) => s.unassignEntriesFromFolder);
  const defineField = useVaultStore((s) => s.defineField);
  const setFieldValue = useVaultStore((s) => s.setFieldValue);
  const setFieldVisibility = useVaultStore((s) => s.setFieldVisibility);
  const addRelation = useVaultStore((s) => s.addRelation);
  const removeRelation = useVaultStore((s) => s.removeRelation);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const setManageTagsModalOpen = useVaultStore((s) => s.setManageTagsModalOpen);
  const setManageFoldersModalOpen = useVaultStore((s) => s.setManageFoldersModalOpen);
  const aiBatchDescribe = useVaultStore((s) => s.aiBatchDescribe);
  const aiOrganizeEntries = useVaultStore((s) => s.aiOrganizeEntries);
  const aiSuggestTags = useVaultStore((s) => s.aiSuggestTags);
  const aiSuggestFolders = useVaultStore((s) => s.aiSuggestFolders);
  const appendNoteTexts = useVaultStore((s) => s.appendNoteTexts);
  const extractExternalMetadata = useVaultStore((s) => s.extractExternalMetadata);
  const hydrateCloudEntry = useVaultStore((s) => s.hydrateCloudEntry);
  const addToast = useVaultStore((s) => s.addToast);

  const activeTabs = useAppPreferences((s) => s.preferences.inspectorTabs);
  const paletteSwatchShape = useAppPreferences((s) => s.preferences.paletteSwatchShape);
  const expressiveSelectedShapes = useAppPreferences((s) => s.preferences.expressiveSelectedShapes);
  const expressiveRandomizeTiming = useAppPreferences((s) => s.preferences.expressiveRandomizeTiming);
  const expressiveAnimations = useAppPreferences((s) => s.preferences.expressiveAnimations);
  const updatePreferences = useAppPreferences((s) => s.update);
  const [fieldsManagerOpen, setFieldsManagerOpen] = useState(false);
  const [portableCount, setPortableCount] = useState(0);
  const [portingBusy, setPortingBusy] = useState(false);
  const [aiContextOpen, setAiContextOpen] = useState(false);
  const [hoverTick, setHoverTick] = useState(0);
  const [editingLinkUrl, setEditingLinkUrl] = useState<string | null>(null);
  const [editingLinkDraft, setEditingLinkDraft] = useState('');
  const [textSnippet, setTextSnippet] = useState<string | null>(null);

  const [lastTabAnchor, setLastTabAnchor] = useState<InspectorTab>('details');
  const dragTabAnchorRef = useRef<InspectorTab | null>(null);

  const [revealEntryId, setRevealEntryId] = useState<number | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [titleEditing, setTitleEditing] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteEditing, setNoteEditing] = useState(false);
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [batchNoteDraft, setBatchNoteDraft] = useState('');
  const [batchNoteEditing, setBatchNoteEditing] = useState(false);
  const [showAddTag, setShowAddTag] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');
  const [showAddLink, setShowAddLink] = useState(false);
  const [newLinkInput, setNewLinkInput] = useState('');
  const [showAddRelation, setShowAddRelation] = useState(false);
  const [paletteModalOpen, setPaletteModalOpen] = useState(false);
  const [showNewFieldForm, setShowNewFieldForm] = useState(false);
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomFieldType>('text');
  const [newFieldScope, setNewFieldScope] = useState<'global' | 'local'>('global');
  const swatchMenu = usePaletteSwatchMenu();
  const [relPred, setRelPred] = useState('inspired_by');
  const [relObjId, setRelObjId] = useState('');
  const [imgErr, setImgErr] = useState(false);
  const [previewHovered, setPreviewHovered] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiDescriptionResult, setAiDescriptionResult] =
    useState<AiBatchDescriptionOutcome | null>(null);
  const [aiOrganizeResult, setAiOrganizeResult] = useState<AiOrganizeOutcome | null>(null);
  const [aiAppliedOrganize, setAiAppliedOrganize] = useState<Set<string>>(new Set());
  const [metadataBusy, setMetadataBusy] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [multiDetails, setMultiDetails] = useState<EntryDetailDto[]>([]);
  const [multiDetailsLoading, setMultiDetailsLoading] = useState(false);
  const [multiRefreshTick, setMultiRefreshTick] = useState(0);

  useEffect(() => {
    const endDrag = () => {
      dragTabAnchorRef.current = null;
    };
    window.addEventListener('pointerup', endDrag);
    return () => window.removeEventListener('pointerup', endDrag);
  }, []);

  useEffect(() => {
    setPaletteModalOpen(false);
    setTitleEditing(false);
    setNoteEditing(false);
    setNoteExpanded(false);
    setBatchNoteEditing(false);
    setShowAddTag(false);
    setShowAddLink(false);
    setShowAddRelation(false);
    setAiDescriptionResult(null);
    setAiOrganizeResult(null);
    setAiAppliedOrganize(new Set());
    setImgErr(false);
    setBatchNoteDraft('');
    setShowNewFieldForm(false);
  }, [selectedIds]);

  useEffect(() => {
    if (selectedIds.length === 1 && selectedDetail) {
      setTitleDraft(stripExtension(selectedDetail.title, selectedDetail.ext));
      setNoteDraft(selectedDetail.note);
    }
  }, [
    selectedIds.length,
    selectedDetail?.id,
    selectedDetail?.title,
    selectedDetail?.ext,
    selectedDetail?.note,
    selectedDetail?.filename,
  ]);

  useEffect(() => {
    let alive = true;
    if (selectedIds.length <= 1) {
      setMultiDetails([]);
      setMultiDetailsLoading(false);
      return;
    }
    setMultiDetailsLoading(true);
    const ids = selectedIds.slice(0, MULTI_DETAIL_LIMIT);
    void vaultTransport
      .query<EntryDetailDto[] | { details?: EntryDetailDto[] }>('entry.get_details_batch', { entry_ids: ids })
      .then((res) => {
        if (!alive) return;
        const list = Array.isArray(res) ? res : Array.isArray(res.details) ? res.details : [];
        setMultiDetails(list);
        setMultiDetailsLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setMultiDetails([]);
        setMultiDetailsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedIds, multiRefreshTick]);

  // Detect verifiable portable implicit relations for current single selection
  useEffect(() => {
    const eid = selectedIds.length === 1 ? selectedIds[0] : null;
    if (!eid) {
      setPortableCount(0);
      return;
    }
    let alive = true;
    void vaultTransport
      .query<{ portable_count?: number }>('relation.detect_portable', { entry_id: eid })
      .then((res) => {
        if (alive) setPortableCount(res.portable_count ?? 0);
      })
      .catch(() => {
        if (alive) setPortableCount(0);
      });
    return () => {
      alive = false;
    };
  }, [selectedIds]);

  // Load synced text/code preview snippet for non-image text entries in Inspector Details
  const activeTextExt =
    selectedIds.length === 1 && selectedDetail
      ? selectedDetail.ext.toLowerCase()
      : '';
  useEffect(() => {
    const isText = ['txt', 'md', 'json', 'js', 'ts', 'tsx', 'jsx', 'rs', 'py', 'css', 'html', 'toml', 'yaml', 'yml', 'xml', 'csv', 'log'].includes(
      activeTextExt,
    );
    if (!isText || !selectedDetail) {
      setTextSnippet(null);
      return;
    }
    let alive = true;
    fetch(vaultTransport.resolveAssetUrl(selectedDetail.id))
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => {
        if (alive) setTextSnippet(txt ? txt.slice(0, 480) : null);
      })
      .catch(() => {
        if (alive) setTextSnippet(null);
      });
    return () => {
      alive = false;
    };
  }, [selectedDetail?.id, activeTextExt]);

  const isMulti = selectedIds.length > 1;
  const d = !isMulti ? selectedDetail : null;
  const details = isMulti ? multiDetails : d ? [d] : [];
  const tags = useMemo(() => tagSummaryList(details), [details]);
  const folderList = useMemo(() => folderSummaryList(details), [details]);
  const combinedLinks = useMemo(
    () => Array.from(new Set(details.flatMap((detail) => detail.links))),
    [details],
  );
  const combinedPalette = useMemo(() => {
    if (!isMulti) return details[0]?.palette.slice(0, 7) ?? [];
    // Multi-select: pick the 5 most perceptually distinct OKLab colors first (farthest-point),
    // then 2 deterministically seeded random colors from whatever remains.
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const detail of details) {
      for (const hex of detail.palette) {
        const lower = hex.trim().toLowerCase();
        if (!lower || seen.has(lower)) continue;
        seen.add(lower);
        unique.push(hex);
      }
    }
    if (unique.length <= 7) return unique;

    const toOklab = (hex: string): [number, number, number] => {
      const clean = hex.replace('#', '');
      const full =
        clean.length === 3
          ? clean.split('').map((c) => c + c).join('')
          : clean.padEnd(6, '0').slice(0, 6);
      const num = Number.parseInt(full, 16);
      const sr = ((num >> 16) & 255) / 255;
      const sg = ((num >> 8) & 255) / 255;
      const sb = (num & 255) / 255;
      const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const r = lin(sr);
      const g = lin(sg);
      const b = lin(sb);
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
      ];
    };
    const distSq = (a: [number, number, number], b: [number, number, number]) => {
      const dl = a[0] - b[0];
      const da = a[1] - b[1];
      const db = a[2] - b[2];
      return dl * dl + da * da + db * db;
    };

    const labs = unique.map(toOklab);
    const chosen: number[] = [];
    // Seed farthest-point with the highest-chroma color for vibrant contrast.
    let firstIdx = 0;
    let bestChroma = -1;
    for (let i = 0; i < labs.length; i += 1) {
      const chroma = labs[i][1] * labs[i][1] + labs[i][2] * labs[i][2];
      if (chroma > bestChroma) {
        bestChroma = chroma;
        firstIdx = i;
      }
    }
    chosen.push(firstIdx);

    const distinctTarget = Math.min(5, unique.length);
    while (chosen.length < distinctTarget) {
      let bestIdx = -1;
      let bestMinDist = -1;
      for (let i = 0; i < labs.length; i += 1) {
        if (chosen.includes(i)) continue;
        let minDist = Number.POSITIVE_INFINITY;
        for (const cIdx of chosen) {
          const d = distSq(labs[i], labs[cIdx]);
          if (d < minDist) minDist = d;
        }
        if (minDist > bestMinDist) {
          bestMinDist = minDist;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      chosen.push(bestIdx);
    }

    const remaining = unique.filter((_, idx) => !chosen.includes(idx));
    // Deterministic Fisher-Yates shuffle seeded by selection IDs so colors stay stable until selection changes.
    let seed = 2166136261;
    for (const id of selectedIds) {
      seed = Math.imul(seed ^ id, 16777619) >>> 0;
    }
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = remaining.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = remaining[i];
      remaining[i] = remaining[j];
      remaining[j] = tmp;
    }

    return [...chosen.map((i) => unique[i]), ...remaining.slice(0, 2)];
  }, [details, isMulti, selectedIds]);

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
        .map((ext) => ext.toUpperCase())
        .filter(Boolean),
    ),
  ).sort();

  const missingLinks = selectedCards.filter((card) => card.link_status !== 'ok').length;
  const selectionKey = selectedIds.join(',');
  const detailsTruncated = isMulti && selectedIds.length > MULTI_DETAIL_LIMIT;
  const isLoadingDetails = isMulti && multiDetailsLoading;
  const tabDefs = useMemo(
    () => [
      { id: 'details' as InspectorTab, label: t('inspector.tab.details'), icon: <Info size={14} /> },
      { id: 'ai' as InspectorTab, label: t('inspector.tab.organization'), icon: <Folder size={14} /> },
      { id: 'folders' as InspectorTab, label: t('inspector.tab.notes'), icon: <Link2 size={14} /> },
      { id: 'fields' as InspectorTab, label: t('inspector.tab.relations'), icon: <GitBranch size={14} /> },
      { id: 'properties' as InspectorTab, label: t('inspector.tab.properties'), icon: <SlidersHorizontal size={14} /> },
    ],
    [t],
  );
  const visibleTabs = activeTabs.length > 0 ? activeTabs : ['details'];

  const handleTabPointerDown = (id: InspectorTab, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) return;
    dragTabAnchorRef.current = id;
    updatePreferences({ inspectorTabs: [id] });
    setLastTabAnchor(id);
  };

  const handleTabPointerEnter = (id: InspectorTab) => {
    const anchor = dragTabAnchorRef.current;
    if (!anchor) return;
    const allIds = tabDefs.map((t) => t.id);
    const a = allIds.indexOf(anchor);
    const b = allIds.indexOf(id);
    if (a < 0 || b < 0) return;
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    updatePreferences({ inspectorTabs: allIds.slice(lo, hi + 1) });
  };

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
      if (next.length > 0) updatePreferences({ inspectorTabs: next });
      setLastTabAnchor(id);
      return;
    }
  };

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
    setShowAddTag(false);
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
    setShowAddLink(false);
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
    setBatchNoteEditing(false);
    refreshMulti();
    addToast(`Updated notes on ${details.length} item(s)`, 'success');
  };

  const paletteLimit = d?.ext.toLowerCase() === 'colour' ? 32 : 7;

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
            Select an asset card to inspect metadata, manage tags and folders, edit palettes,
            or rename files on disk.
          </PraxisText>
        </div>
      </div>
    );
  }

  const renderPaletteBar = (swatches: string[], canEdit: boolean) => {
    if (!canEdit && swatches.length === 0) return null;
    const paletteKey = `inspector-${d?.id ?? selectedIds.join('-')}`;
    const seedBase = `${d?.id ?? selectedIds.join('-')}:${expressiveRandomizeTiming === 'on_hover' ? hoverTick : 0}`;
    return (
      <div
        {...stylex.props(styles.paletteRow)}
        onMouseEnter={() => {
          if (paletteSwatchShape === 'expressive' && expressiveRandomizeTiming === 'on_hover') {
            setHoverTick((t) => t + 1);
          }
        }}
      >
        {swatches.length > 0 && (
          <div
            {...stylex.props(styles.palettePillBar)}
            style={{
              backgroundColor: praxisVars.surfaceInset,
              borderColor: praxisVars.borderSubtle,
            }}
          >
            {swatches.map((hex, index) => {
              const hot = swatchMenu.isHighlighted(paletteKey, index);
              if (paletteSwatchShape === 'expressive') {
                const spec = pickExpressiveShape(
                  seedBase,
                  expressiveSelectedShapes,
                  expressiveRandomizeTiming === 'per_asset' ? 0 : index,
                );
                return (
                  <button
                    key={`${hex}-${index}`}
                    type="button"
                    title={`${hex} (${spec.label}) · click copy, drag/Shift/Ctrl select, right-click search`}
                    onPointerDown={(e) => swatchMenu.beginPointer(paletteKey, swatches, index, e)}
                    onPointerEnter={() => swatchMenu.enterPointer(paletteKey, index)}
                    onContextMenu={(e) => swatchMenu.openContextMenu(paletteKey, swatches, index, e)}
                    onClick={(e) => swatchMenu.handleClick(paletteKey, swatches, index, e)}
                    style={{
                      width: 28,
                      height: 28,
                      padding: 0,
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transform: hot ? 'scale(1.16)' : undefined,
                      transition: expressiveAnimations ? 'transform 180ms cubic-bezier(0.2, 0.9, 0.3, 1.3)' : undefined,
                    }}
                  >
                    <svg width="26" height="26" viewBox="0 0 100 100" aria-hidden="true">
                      <path
                        d={spec.path}
                        fill={hex}
                        stroke={hot ? praxisVars.accentPrimary : praxisVars.borderStrong}
                        strokeWidth={hot ? '7' : '4'}
                      />
                    </svg>
                  </button>
                );
              }
              return (
                <button
                  key={`${hex}-${index}`}
                  type="button"
                  title={`${hex} · click copy, drag/Shift/Ctrl select, right-click search`}
                  onPointerDown={(e) => swatchMenu.beginPointer(paletteKey, swatches, index, e)}
                  onPointerEnter={() => swatchMenu.enterPointer(paletteKey, index)}
                  onContextMenu={(e) => swatchMenu.openContextMenu(paletteKey, swatches, index, e)}
                  onClick={(e) => swatchMenu.handleClick(paletteKey, swatches, index, e)}
                  style={{
                    backgroundColor: hex,
                    border: hot
                      ? `2px solid ${praxisVars.accentPrimary}`
                      : `1px solid ${praxisVars.borderStrong}`,
                    transform: hot ? 'scale(1.12)' : undefined,
                    ...swatchShapeStyle(paletteSwatchShape, index),
                  }}
                  {...stylex.props(styles.swatchBtn)}
                />
              );
            })}
          </div>
        )}
        {canEdit && (
          <button
            type="button"
            title="Edit palette & eyedropper"
            aria-label="Edit palette & eyedropper"
            onClick={() => setPaletteModalOpen(true)}
            style={{
              backgroundColor: praxisVars.surfaceInset,
              borderColor: praxisVars.borderSubtle,
            }}
            {...stylex.props(styles.pipetteBtn)}
          >
            <Pipette size={13} />
          </button>
        )}
      </div>
    );
  };

  const markAiOrganizeApplied = (keys: string[]) => {
    if (keys.length === 0) return;
    setAiAppliedOrganize((previous) => {
      const next = new Set(previous);
      for (const key of keys) next.add(key);
      return next;
    });
  };

  const applyAiFolderSuggestion = async (
    entryId: number,
    folder: AiOrganizeFolderSuggestion,
  ) => {
    if (folder.folder_id) {
      await assignEntriesToFolder(folder.folder_id, [entryId]);
    } else {
      const path = (folder.path ?? folder.name).trim();
      if (!path) return;
      const folderId = await ensureFolderPathAndAssign([entryId], path);
      if (!folderId) return;
    }
    markAiOrganizeApplied([aiFolderSuggestionKey(entryId, folder)]);
  };

  const applyAiItemSuggestions = async (item: AiOrganizeItem) => {
    if (aiBusy) return;
    setAiBusy(true);
    try {
      for (const tag of item.suggested_tags) {
        const key = aiTagSuggestionKey(item.entry_id, tag.name);
        if (aiAppliedOrganize.has(key)) continue;
        await createAndAssignTag([item.entry_id], tag.name);
        markAiOrganizeApplied([key]);
      }
      for (const folder of item.suggested_folders) {
        if (aiAppliedOrganize.has(aiFolderSuggestionKey(item.entry_id, folder))) continue;
        if (folder.folder_id) {
          await assignEntriesToFolder(folder.folder_id, [item.entry_id]);
        } else {
          const path = (folder.path ?? folder.name).trim();
          if (!path) continue;
          const folderId = await ensureFolderPathAndAssign([item.entry_id], path);
          if (!folderId) continue;
        }
        markAiOrganizeApplied([aiFolderSuggestionKey(item.entry_id, folder)]);
      }
    } finally {
      setAiBusy(false);
    }
  };

  const applyAllAiSuggestions = async () => {
    if (!aiOrganizeResult || aiBusy) return;
    setAiBusy(true);
    try {
      const tagGroups = new Map<string, { name: string; ids: number[] }>();
      const folderGroups = new Map<
        string,
        { folder: AiOrganizeFolderSuggestion; ids: number[] }
      >();
      const keys: string[] = [];
      for (const item of aiOrganizeResult.items) {
        for (const tag of item.suggested_tags) {
          const key = aiTagSuggestionKey(item.entry_id, tag.name);
          if (aiAppliedOrganize.has(key)) continue;
          keys.push(key);
          const groupKey = tag.name.trim().toLowerCase();
          const group = tagGroups.get(groupKey) ?? { name: tag.name, ids: [] };
          if (!group.ids.includes(item.entry_id)) group.ids.push(item.entry_id);
          tagGroups.set(groupKey, group);
        }
        for (const folder of item.suggested_folders) {
          const key = aiFolderSuggestionKey(item.entry_id, folder);
          if (aiAppliedOrganize.has(key)) continue;
          keys.push(key);
          const groupKey = folder.folder_id
            ? `id:${folder.folder_id}`
            : `path:${normalizeAiFolderPath(folder.path ?? folder.name)}`;
          const group = folderGroups.get(groupKey) ?? { folder, ids: [] };
          if (!group.ids.includes(item.entry_id)) group.ids.push(item.entry_id);
          folderGroups.set(groupKey, group);
        }
      }
      for (const group of tagGroups.values()) {
        await createAndAssignTag(group.ids, group.name);
      }
      for (const group of folderGroups.values()) {
        if (group.folder.folder_id) {
          await assignEntriesToFolder(group.folder.folder_id, group.ids);
        } else {
          const path = (group.folder.path ?? group.folder.name).trim();
          if (!path) continue;
          await ensureFolderPathAndAssign(group.ids, path);
        }
      }
      markAiOrganizeApplied(keys);
    } finally {
      setAiBusy(false);
    }
  };

  const renderOrganization = () => (
    <div {...stylex.props(styles.section)}>
      <div {...stylex.props(styles.sectionHead)}>
        <span {...stylex.props(styles.sectionTitle)}>Organization</span>
      </div>

      {/* Folders row */}
      <div {...stylex.props(styles.orgRow)}>
        <div {...stylex.props(styles.orgPills)}>
          {folderList.map(({ folder, count }) => (
            <span key={folder.id} {...stylex.props(styles.orgPill)}>
              <Folder size={12} color={praxisVars.textMuted} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {folder.name}
              </span>
              {isMulti && <span {...stylex.props(styles.pillCount)}>{count}</span>}
              <button
                type="button"
                aria-label={`Remove folder ${folder.name}`}
                onClick={() => void removeFolderFromSelection(folder.id)}
                {...stylex.props(styles.pillRemoveBtn)}
              >
                <X size={10} />
              </button>
            </span>
          ))}
          {folderList.length === 0 && (
            <span {...stylex.props(styles.emptyHint)}>No folders</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setManageFoldersModalOpen(true)}
          {...stylex.props(styles.inlineActionLink)}
        >
          <Plus size={12} />
          <span>Add folder</span>
        </button>
      </div>

      {/* Centered 60% subtle separator between Folders and Tags */}
      <div
        style={{
          width: '60%',
          height: 1,
          margin: '4px auto',
          backgroundColor: praxisVars.borderSubtle,
        }}
      />

      {/* Tags row */}
      <div {...stylex.props(styles.orgRow)}>
        <div {...stylex.props(styles.orgPills)}>
          {tags.map(({ tag, count }) => (
            <span key={tag.id} {...stylex.props(styles.orgPill)}>
              <Tag size={11} color={praxisVars.textMuted} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {tag.name}
              </span>
              {isMulti && <span {...stylex.props(styles.pillCount)}>{count}</span>}
              <button
                type="button"
                aria-label={`Remove tag ${tag.name}`}
                onClick={() => void removeTagFromSelection(tag.id)}
                {...stylex.props(styles.pillRemoveBtn)}
              >
                <X size={10} />
              </button>
            </span>
          ))}
          {tags.length === 0 && (
            <span {...stylex.props(styles.emptyHint)}>No tags</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowAddTag((v) => !v)}
          {...stylex.props(styles.inlineActionLink)}
        >
          <Plus size={12} />
          <span>Add tag</span>
        </button>
      </div>

      {showAddTag && (
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PraxisTextInput
              value={newTagInput}
              onChange={setNewTagInput}
              autoFocus
              onEnter={(val) => void addTagToSelection(val)}
              placeholder={isMulti ? 'Tag all selected...' : 'Add tag name...'}
              ariaLabel="Add tag"
            />
          </div>
          <PraxisButton
            label="Manage"
            variant="ghost"
            onClick={() => setManageTagsModalOpen(true)}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<Plus size={13} />}
            ariaLabel="Confirm add tag"
            onClick={() => void addTagToSelection(newTagInput)}
          />
        </div>
      )}

      {/* Clean 3-button AI Studio layout (auto-selects 2x2 vs 4x4 batching on multi-select) */}
      <div {...stylex.props(styles.aiActionRow)}>
        <button
          type="button"
          disabled={aiBusy || selectedIds.length === 0}
          onClick={() => {
            if (selectedIds.length === 0) return;
            setAiBusy(true);
            const autoTier: 'fast_4x4' | 'detailed_2x2' | 'deep_1x1' =
              selectedIds.length <= 1
                ? 'deep_1x1'
                : selectedIds.length <= 10
                  ? 'detailed_2x2'
                  : 'fast_4x4';
            void aiBatchDescribe(selectedIds, {
              detailTier: autoTier,
              force: false,
            })
              .then((outcome) => {
                setAiDescriptionResult(outcome);
                if (outcome.items.length > 0) {
                  const reused = outcome.cached_count > 0 ? ` · ${outcome.cached_count} reused` : '';
                  const skipped =
                    outcome.skipped_items.length > 0
                      ? ` · ${outcome.skipped_items.length} skipped`
                      : '';
                  addToast(
                    `Described ${outcome.described_count} item(s)${reused}${skipped}`,
                    outcome.skipped_items.length > 0 ? 'info' : 'success',
                  );
                } else if (outcome.skipped_items.length > 0) {
                  addToast(`No descriptions generated: ${outcome.skipped_items[0].reason}`, 'info');
                }
              })
              .finally(() => setAiBusy(false));
          }}
          {...stylex.props(styles.aiActionBtn)}
        >
          <Cpu size={12} />
          <span>Describe</span>
        </button>
        <button
          type="button"
          disabled={aiBusy || selectedIds.length === 0}
          onClick={() => {
            if (selectedIds.length === 0) return;
            setAiBusy(true);
            const run =
              selectedIds.length === 1
                ? aiSuggestTags(selectedIds[0]).then((tags) => {
                    if (!tags || tags.length === 0) {
                      addToast('No tag suggestions returned', 'info');
                      return;
                    }
                    setAiOrganizeResult({
                      requested_count: 1,
                      items: [
                        {
                          entry_id: selectedIds[0],
                          title: d?.title ?? `Asset #${selectedIds[0]}`,
                          suggested_tags: tags.map((name) => ({ name, is_new: false })),
                          suggested_folders: [],
                        },
                      ],
                      skipped_items: [],
                    });
                    setAiAppliedOrganize(new Set());
                    addToast(`Suggested ${tags.length} tag(s)`, 'success');
                  })
                : aiOrganizeEntries(selectedIds).then((outcome) => {
                    setAiOrganizeResult({
                      ...outcome,
                      items: outcome.items.map((it) => ({ ...it, suggested_folders: [] })),
                    });
                    setAiAppliedOrganize(new Set());
                    addToast(`Suggested tags for ${outcome.items.length} item(s)`, 'success');
                  });
            void run.finally(() => setAiBusy(false));
          }}
          {...stylex.props(styles.aiActionBtn)}
        >
          <Tag size={12} />
          <span>Suggest tags</span>
        </button>
        <button
          type="button"
          disabled={aiBusy || selectedIds.length === 0}
          onClick={() => {
            if (selectedIds.length === 0) return;
            setAiBusy(true);
            const run =
              selectedIds.length === 1
                ? aiSuggestFolders(selectedIds[0]).then((suggs) => {
                    if (!suggs || suggs.length === 0) {
                      addToast('No folder suggestions returned', 'info');
                      return;
                    }
                    setAiOrganizeResult({
                      requested_count: 1,
                      items: [
                        {
                          entry_id: selectedIds[0],
                          title: d?.title ?? `Asset #${selectedIds[0]}`,
                          suggested_tags: [],
                          suggested_folders: suggs.map((f) => ({
                            folder_id: f.folder_id ?? null,
                            name: f.name,
                            is_new: !f.folder_id,
                          })),
                        },
                      ],
                      skipped_items: [],
                    });
                    setAiAppliedOrganize(new Set());
                    addToast(`Suggested ${suggs.length} folder(s)`, 'success');
                  })
                : aiOrganizeEntries(selectedIds).then((outcome) => {
                    setAiOrganizeResult({
                      ...outcome,
                      items: outcome.items.map((it) => ({ ...it, suggested_tags: [] })),
                    });
                    setAiAppliedOrganize(new Set());
                    addToast(`Suggested folders for ${outcome.items.length} item(s)`, 'success');
                  });
            void run.finally(() => setAiBusy(false));
          }}
          {...stylex.props(styles.aiActionBtn)}
        >
          <Folder size={12} />
          <span>Suggest folders</span>
        </button>
      </div>

      {aiDescriptionResult &&
        (aiDescriptionResult.items.length > 0 ||
          aiDescriptionResult.skipped_items.length > 0) && (
          <div
            {...stylex.props(styles.recessedInset)}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <PraxisText size="xs" weight="semibold">
                Descriptions · {aiDescriptionResult.items.length} item(s)
                {aiDescriptionResult.cached_count > 0
                  ? ` · ${aiDescriptionResult.cached_count} reused`
                  : ''}
              </PraxisText>
              {aiDescriptionResult.items.length > 0 && (
                <PraxisButton
                  label="Append all to notes"
                  variant="ghost"
                  onClick={() => {
                    void appendNoteTexts(
                      aiDescriptionResult.items.map((item) => ({
                        entry_id: item.entry_id,
                        text: item.description,
                      })),
                    ).then(() => {
                      if (isMulti) setMultiRefreshTick((value) => value + 1);
                    });
                  }}
                />
              )}
            </div>
            {aiDescriptionResult.items.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {aiDescriptionResult.items.map((item) => (
                  <div
                    key={item.entry_id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      paddingTop: 6,
                      borderTop: `1px solid ${praxisVars.borderSubtle}`,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                      }}
                    >
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: praxisVars.textPrimary,
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                        title={item.title}
                      >
                        {item.title}
                      </span>
                      {item.cached && <PraxisBadge label="Reused" variant="neutral" />}
                      <PraxisButton
                        label="Append to note"
                        variant="ghost"
                        onClick={() => {
                          void appendNoteTexts([
                            { entry_id: item.entry_id, text: item.description },
                          ]).then(() => {
                            if (isMulti) setMultiRefreshTick((value) => value + 1);
                          });
                        }}
                      />
                    </div>
                    <PraxisText size="xs" color="secondary">
                      {item.description}
                    </PraxisText>
                  </div>
                ))}
              </div>
            )}
            {aiDescriptionResult.skipped_items.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {aiDescriptionResult.skipped_items.slice(0, 4).map((item) => (
                  <PraxisText
                    key={item.entry_id}
                    size="xs"
                    color="secondary"
                    maxLines={2}
                  >
                    Skipped {item.title || `#${item.entry_id}`}: {item.reason}
                  </PraxisText>
                ))}
                {aiDescriptionResult.skipped_items.length > 4 && (
                  <PraxisText size="xs" color="secondary">
                    +{aiDescriptionResult.skipped_items.length - 4} more skipped
                  </PraxisText>
                )}
              </div>
            )}
          </div>
        )}
      {aiOrganizeResult &&
        (aiOrganizeResult.items.length > 0 ||
          aiOrganizeResult.skipped_items.length > 0) && (
          <div
            {...stylex.props(styles.recessedInset)}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <PraxisText size="xs" weight="semibold">
                Organize suggestions · {aiOrganizeResult.items.length} item(s)
              </PraxisText>
              {aiOrganizeResult.items.length > 0 && (
                <PraxisButton
                  label={aiBusy ? 'Applying...' : 'Apply all suggestions'}
                  variant="ghost"
                  isDisabled={aiBusy}
                  onClick={() => void applyAllAiSuggestions()}
                />
              )}
            </div>
            {aiOrganizeResult.items.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {aiOrganizeResult.items.map((item) => {
                  const hasRemaining =
                    item.suggested_tags.some(
                      (tag) =>
                        !aiAppliedOrganize.has(aiTagSuggestionKey(item.entry_id, tag.name)),
                    ) ||
                    item.suggested_folders.some(
                      (folder) =>
                        !aiAppliedOrganize.has(aiFolderSuggestionKey(item.entry_id, folder)),
                    );
                  return (
                    <div
                      key={item.entry_id}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        paddingTop: 6,
                        borderTop: `1px solid ${praxisVars.borderSubtle}`,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                        }}
                      >
                        <span
                          style={{
                            flex: 1,
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            color: praxisVars.textPrimary,
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                          title={item.title}
                        >
                          {item.title}
                        </span>
                        {item.used_text_context && (
                          <PraxisBadge label="Stored context reused" variant="neutral" />
                        )}
                        <PraxisButton
                          label="Apply item"
                          variant="ghost"
                          isDisabled={aiBusy || !hasRemaining}
                          onClick={() => void applyAiItemSuggestions(item)}
                        />
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 6,
                        }}
                      >
                        <PraxisText size="xs" color="secondary">
                          Tags
                        </PraxisText>
                        {item.suggested_tags.length === 0 ? (
                          <PraxisText size="xs" color="secondary">
                            No tag suggestions
                          </PraxisText>
                        ) : (
                          item.suggested_tags.map((tag) => {
                            const key = aiTagSuggestionKey(item.entry_id, tag.name);
                            const applied = aiAppliedOrganize.has(key);
                            return (
                              <PraxisButton
                                key={`${item.entry_id}-${tag.name}`}
                                label={`${tag.is_new ? 'New' : 'Existing'} tag · #${tag.name}${
                                  applied ? ' · applied' : ''
                                }`}
                                variant="ghost"
                                isDisabled={aiBusy || applied}
                                onClick={() => {
                                  void (async () => {
                                    await createAndAssignTag([item.entry_id], tag.name);
                                    markAiOrganizeApplied([key]);
                                  })();
                                }}
                              />
                            );
                          })
                        )}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 6,
                        }}
                      >
                        <PraxisText size="xs" color="secondary">
                          Folders
                        </PraxisText>
                        {item.suggested_folders.length === 0 ? (
                          <PraxisText size="xs" color="secondary">
                            No folder suggestions
                          </PraxisText>
                        ) : (
                          item.suggested_folders.map((folder) => {
                            const key = aiFolderSuggestionKey(item.entry_id, folder);
                            const applied = aiAppliedOrganize.has(key);
                            return (
                              <PraxisButton
                                key={`${item.entry_id}-${
                                  folder.folder_id ?? folder.path ?? folder.name
                                }`}
                                label={`${folder.is_new ? 'New' : 'Existing'} folder · ${
                                  folder.path ?? folder.name
                                }${applied ? ' · applied' : ''}`}
                                variant="ghost"
                                isDisabled={aiBusy || applied}
                                onClick={() =>
                                  void applyAiFolderSuggestion(item.entry_id, folder)
                                }
                              />
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {aiOrganizeResult.skipped_items.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {aiOrganizeResult.skipped_items.slice(0, 4).map((item) => (
                  <PraxisText
                    key={item.entry_id}
                    size="xs"
                    color="secondary"
                    maxLines={2}
                  >
                    Skipped {item.title || `#${item.entry_id}`}: {item.reason}
                  </PraxisText>
                ))}
                {aiOrganizeResult.skipped_items.length > 4 && (
                  <PraxisText size="xs" color="secondary">
                    +{aiOrganizeResult.skipped_items.length - 4} more skipped
                  </PraxisText>
                )}
              </div>
            )}
          </div>
        )}
    </div>
  );

  const renderNotes = () => {
    if (isMulti) {
      return (
        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHead)}>
            <span {...stylex.props(styles.sectionTitle)}>
              <FileText size={13} color={praxisVars.textMuted} />
              Notes
            </span>
            <button
              type="button"
              onClick={() => setBatchNoteEditing((v) => !v)}
              aria-label="Edit shared note"
              {...stylex.props(styles.inlineActionLink)}
            >
              <Pencil size={12} />
            </button>
          </div>
          <div {...stylex.props(styles.notesBox)}>
            {batchNoteEditing || !batchNoteDraft ? (
              <textarea
                value={batchNoteDraft}
                onChange={(e) => setBatchNoteDraft(e.target.value)}
                placeholder={`Shared note applied to ${selectedIds.length} items...`}
                aria-label="Shared note for selected items"
                {...stylex.props(styles.noteArea)}
              />
            ) : (
              <button
                type="button"
                onClick={() => setBatchNoteEditing(true)}
                {...stylex.props(styles.notePreviewBtn)}
              >
                <span style={{ flex: 1, minWidth: 0 }}>{batchNoteDraft}</span>
                {noteExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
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
      );
    }

    if (!d) return null;
    const hasNote = Boolean(noteDraft.trim());
    return (
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>
            <FileText size={13} color={praxisVars.textMuted} />
            Notes
          </span>
          <button
            type="button"
            onClick={() => setNoteEditing((v) => !v)}
            aria-label="Edit note"
            {...stylex.props(styles.inlineActionLink)}
          >
            <Pencil size={12} />
          </button>
        </div>
        <div {...stylex.props(styles.notesBox)}>
          {noteEditing || !hasNote ? (
            <textarea
              value={noteDraft}
              autoFocus={noteEditing}
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={() => {
                if (noteDraft !== d.note) {
                  void updateEntryMeta(d.id, undefined, noteDraft);
                }
                setNoteEditing(false);
              }}
              placeholder="Add notes, prompts, or references..."
              aria-label="Markdown notes"
              {...stylex.props(styles.noteArea)}
            />
          ) : (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <button
                type="button"
                onClick={() => setNoteEditing(true)}
                {...stylex.props(styles.notePreviewBtn)}
                style={{
                  display: '-webkit-box',
                  WebkitBoxOrient: 'vertical',
                  WebkitLineClamp: noteExpanded ? undefined : 2,
                  overflow: 'hidden',
                }}
                title="Click to edit note"
              >
                {noteDraft}
              </button>
              <button
                type="button"
                aria-label={noteExpanded ? 'Collapse note' : 'Expand note'}
                onClick={() => setNoteExpanded((v) => !v)}
                {...stylex.props(styles.inlineActionLink)}
              >
                {noteExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderLinks = (links: string[]) => (
    <div {...stylex.props(styles.section)}>
      <div {...stylex.props(styles.sectionHead)}>
        <span {...stylex.props(styles.sectionTitle)}>Links</span>
        <button
          type="button"
          onClick={() => setShowAddLink((v) => !v)}
          {...stylex.props(styles.inlineActionLink)}
        >
          <Plus size={12} />
          <span>Add link</span>
        </button>
      </div>
      {links.map((url) => (
        <div key={url} {...stylex.props(styles.linkPillRow)}>
          {editingLinkUrl === url ? (
            <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: 5 }}>
              <div style={{ flex: 1 }}>
                <PraxisTextInput
                  value={editingLinkDraft}
                  onChange={setEditingLinkDraft}
                  autoFocus
                  onEnter={() => {
                    const nextUrl = editingLinkDraft.trim();
                    if (nextUrl && d) {
                      void setEntryLinks(
                        d.id,
                        d.links.map((item) => (item === url ? nextUrl : item)),
                      );
                    }
                    setEditingLinkUrl(null);
                  }}
                  onBlur={() => setEditingLinkUrl(null)}
                  ariaLabel="Edit link URL"
                />
              </div>
            </div>
          ) : (
            <button
              type="button"
              title="Click to edit · Ctrl+Click to open"
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  window.open(url, '_blank', 'noreferrer');
                } else {
                  setEditingLinkUrl(url);
                  setEditingLinkDraft(url);
                }
              }}
              style={{
                backgroundColor: praxisVars.surfaceInset,
                borderColor: praxisVars.borderSubtle,
                cursor: 'pointer',
              }}
              {...stylex.props(styles.linkPill)}
            >
              <Link2 size={12} color={praxisVars.textMuted} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {shortLinkLabel(url)}
              </span>
              <ArrowUpRight size={11} color={praxisVars.textMuted} />
            </button>
          )}
          <button
            type="button"
            aria-label="Remove link"
            onClick={() => void removeLinkFromSelection(url)}
            {...stylex.props(styles.pillRemoveBtn)}
          >
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      {links.length === 0 && !showAddLink && (
        <span {...stylex.props(styles.emptyHint)}>No links attached</span>
      )}
      {showAddLink && (
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PraxisTextInput
              value={newLinkInput}
              onChange={setNewLinkInput}
              autoFocus
              onEnter={(value) => void addLinkToSelection(value)}
              placeholder={isMulti ? 'Add URL to all selected...' : 'https://...'}
              ariaLabel="Add external URL"
            />
          </div>
          <PraxisIconButton
            size="sm"
            icon={<Plus size={13} />}
            ariaLabel="Save link"
            variant="secondary"
            onClick={() => void addLinkToSelection(newLinkInput)}
          />
        </div>
      )}
    </div>
  );

  const renderRelationsSummary = () => {
    if (!d) return null;
    const peerThumbs = d.relations
      .map((rel) => ({ rel, peer: resolveRelationPeer(rel, d.id) }))
      .filter((x) => x.peer.peerEntryId !== null);
    return (
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>
            Relations <PraxisBadge label={`${d.relations.length}`} variant="neutral" />
          </span>
        </div>
        <div {...stylex.props(styles.relationsRow)}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {peerThumbs.length > 0 && (
              <div {...stylex.props(styles.thumbStrip)}>
                {peerThumbs.slice(0, 3).map(({ rel, peer }) => (
                  <img
                    key={rel.id}
                    src={vaultTransport.resolveThumbUrl(peer.peerEntryId!, '')}
                    alt={`${rel.predicate} ${peer.peerLabel}`}
                    title={`${peer.direction === 'out' ? `${rel.predicate} ->` : `<- ${rel.predicate}`} ${peer.peerLabel}`}
                    onClick={() => openLightbox(peer.peerEntryId!)}
                    {...stylex.props(styles.miniThumb)}
                  />
                ))}
              </div>
            )}
            <PraxisText size="xs" color="secondary">
              {d.relations.length} related asset{d.relations.length === 1 ? '' : 's'}
            </PraxisText>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              onClick={() => setShowAddRelation((v) => !v)}
              {...stylex.props(styles.relBtn)}
            >
              <Plus size={11} />
              <span>Add</span>
            </button>
            {portableCount > 0 && (
              <button
                type="button"
                disabled={portingBusy}
                onClick={() => {
                  setPortingBusy(true);
                  void vaultTransport
                    .dispatch<{ ported_count?: number }>('relation.port_implicit', {
                      entry_id: d.id,
                      limit: 50,
                    })
                    .then((out) => {
                      addToast(`Ported ${out.payload.ported_count ?? 0} verified connection(s)`, 'success');
                      setPortableCount(0);
                    })
                    .finally(() => setPortingBusy(false));
                }}
                {...stylex.props(styles.relBtn)}
              >
                <Link2 size={11} />
                <span>{portingBusy ? 'Porting...' : `Auto (${portableCount})`}</span>
              </button>
            )}
          </div>
        </div>
        {showAddRelation && (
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
                    setShowAddRelation(false);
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
              ariaLabel="Save relation"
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
                  setShowAddRelation(false);
                }
              }}
            />
          </div>
        )}
      </div>
    );
  };

  const renderDetailsTab = () => {
    if (isMulti) {
      const topMeta = `${selectedIds.length} ITEMS · ${formatBytes(totalSelectedSize)}${selectedTypes.length > 0 ? ` · ${selectedTypes.slice(0, 3).join(' & ')}` : ''}`;
      return (
        <>
          <div {...stylex.props(styles.multiStackStage)}>
            <span {...stylex.props(styles.previewTopPill)}>{topMeta}</span>
            {(stackCards.length > 0
              ? stackCards
              : selectedIds.slice(0, 3).map((id) => ({ id, thumb_key: '', title: `#${id}`, w: 1, h: 1 }))
            ).map((item, idx, arr) => {
              const revIdx = arr.length - 1 - idx;
              const aspect = item.w > 0 && item.h > 0 ? Math.max(0.6, Math.min(1.65, item.w / item.h)) : 0.9;
              const cardH = aspect > 1.25 ? 112 : 140;
              const cardW = Math.round(Math.min(148, cardH * aspect));
              const rotations = [-9, 7, 0];
              const offsetsX = [-54, 50, 0];
              const offsetsY = [4, -4, 6];
              return (
                <div
                  key={item.id}
                  {...stylex.props(styles.stackCard)}
                  style={{
                    width: cardW,
                    height: cardH,
                    transform: `translate(${offsetsX[revIdx % 3]}px, ${offsetsY[revIdx % 3]}px) rotate(${rotations[revIdx % 3]}deg)`,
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
            <span {...stylex.props(styles.multiSelectedBadge)}>
              {selectedIds.length} Selected
            </span>
          </div>

          <div {...stylex.props(styles.centeredTitleWrap)}>
            <span style={{ fontSize: 17, fontWeight: 700, textAlign: 'center' }}>
              {selectedIds.length} Items Selected
            </span>
          </div>

          {renderPaletteBar(combinedPalette, false)}
        </>
      );
    }

    if (!d) {
      return (
        <PraxisText size="sm" color="secondary">
          {detailLoading ? 'Loading entry details...' : 'Select an entry'}
        </PraxisText>
      );
    }

    const displayName = stripExtension(d.title, d.ext);
    const metaPill = [
      d.ext.toUpperCase(),
      d.width > 0 && d.height > 0 ? `${d.width} × ${d.height}` : null,
      formatBytes(d.size_bytes),
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <>
        <div
          role="button"
          tabIndex={0}
          onClick={() => openLightbox(d.id)}
          onMouseEnter={() => setPreviewHovered(true)}
          onMouseLeave={() => setPreviewHovered(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openLightbox(d.id);
            }
          }}
          title="Open in Lightbox"
          {...stylex.props(styles.previewBox)}
        >
          <span {...stylex.props(styles.previewTopPill)}>{metaPill}</span>
          {d.ext === 'colour' && d.palette.length > 0 ? (
            <div style={{ display: 'flex', width: '100%', height: '100%' }}>
              {d.palette.map((hex) => (
                <div key={hex} style={{ flex: 1, backgroundColor: hex }} title={hex} />
              ))}
            </div>
          ) : VIDEO_EXTS.has(d.ext.toLowerCase()) ? (
            <video
              key={d.id}
              ref={managedPreviewVideoRef}
              src={`${vaultTransport.resolveAssetUrl(d.id)}#t=0.1`}
              controls={previewHovered}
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
                gap: 10,
                padding: 14,
              }}
            >
              <Music size={28} />
              <audio
                key={d.id}
                ref={managedPreviewAudioRef}
                src={vaultTransport.resolveAssetUrl(d.id)}
                controls
                preload="metadata"
                style={{ width: '92%', height: 34 }}
              />
            </div>
          ) : d.ext.toLowerCase() === 'avif' && imgErr ? (
            <img
              src={vaultTransport.resolveAssetUrl(d.id)}
              alt={displayName}
              {...stylex.props(styles.previewImg)}
            />
          ) : THUMBNAILABLE_EXTS.has(d.ext.toLowerCase()) && !imgErr ? (
            <img
              src={vaultTransport.resolveThumbUrl(d.id, `${d.id}-${d.modified_at}`)}
              alt={displayName}
              onError={() => setImgErr(true)}
              {...stylex.props(styles.previewImg)}
            />
          ) : textSnippet ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                padding: '32px 12px 12px',
                overflow: 'hidden',
                fontFamily: praxisVars.fontMono,
                fontSize: 10.5,
                lineHeight: 1.45,
                whiteSpace: 'pre-wrap',
                color: praxisVars.textSecondary,
                backgroundColor: praxisVars.surfaceInset,
                textAlign: 'left',
              }}
            >
              {textSnippet}
            </div>
          ) : FONT_EXTS.has(d.ext.toLowerCase()) ? (
            <span style={{ fontSize: 44, fontWeight: 700 }}>Aa</span>
          ) : (
            <PraxisText size="lg" weight="semibold">
              .{d.ext.toUpperCase()}
            </PraxisText>
          )}
          <span {...stylex.props(styles.previewExpandBtn)}>
            <Maximize2 size={13} />
          </span>
        </div>

        <div {...stylex.props(styles.centeredTitleWrap)}>
          {titleEditing ? (
            <div style={{ width: '100%', maxWidth: '92%' }}>
              <PraxisTextInput
                value={titleDraft}
                onChange={setTitleDraft}
                autoFocus
                onEnter={(value) => {
                  const next = value.trim();
                  if (next && next !== displayName) {
                    if (d.root_id !== null) void renameEntryOnDisk(d.id, next);
                    else void updateEntryMeta(d.id, next, undefined);
                  }
                  setTitleEditing(false);
                }}
                onBlur={() => {
                  const next = titleDraft.trim();
                  if (next && next !== displayName) {
                    if (d.root_id !== null) void renameEntryOnDisk(d.id, next);
                    else void updateEntryMeta(d.id, next, undefined);
                  } else {
                    setTitleDraft(displayName);
                  }
                  setTitleEditing(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setTitleDraft(displayName);
                    setTitleEditing(false);
                  }
                }}
                ariaLabel="Entry title"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setTitleEditing(true)}
              title="Click to rename"
              {...stylex.props(styles.centeredTitleBtn)}
            >
              {displayName}
            </button>
          )}
        </div>

        {renderPaletteBar(d.palette, true)}
      </>
    );
  };

  const renderTagsTab = () => (
    <div {...stylex.props(styles.section)}>
      <div {...stylex.props(styles.sectionHead)}>
        <span {...stylex.props(styles.sectionTitle)}>
          Tags ({tags.length})
        </span>
        <button
          type="button"
          onClick={() => setManageTagsModalOpen(true)}
          {...stylex.props(styles.inlineActionLink)}
        >
          <Plus size={12} />
          <span>Manage</span>
        </button>
      </div>
      <div {...stylex.props(sharedStyles.rowWrap)}>
        {tags.map(({ tag, count }) => (
          <PraxisToken
            key={tag.id}
            label={isMulti ? `${tag.name} (${count})` : tag.name}
            color={tagBadgeColor(tag.color)}
            onRemove={() => void removeTagFromSelection(tag.id)}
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
    </div>
  );

  const renderRelationsAndFieldsTab = () => (
    <>
      {d && (
        <div {...stylex.props(styles.section)}>
          {renderRelationsSummary()}
          {d.relations.map((relation) => {
            const peer = resolveRelationPeer(relation, d.id);
            const dirText =
              peer.direction === 'out'
                ? `${relation.predicate} -> ${peer.peerLabel}`
                : `<- ${relation.predicate} ${peer.peerLabel}`;
            return (
              <div key={relation.id} {...stylex.props(styles.linkPillRow)}>
                <button
                  type="button"
                  onClick={() => {
                    if (peer.peerEntryId !== null) openLightbox(peer.peerEntryId);
                  }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    cursor: peer.peerEntryId !== null ? 'pointer' : 'default',
                    textAlign: 'left',
                    minWidth: 0,
                    flex: 1,
                  }}
                >
                  <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                    <GitBranch size={11} /> {dirText}
                  </PraxisText>
                </button>
                <PraxisIconButton
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 size={11} />}
                  ariaLabel="Remove relation"
                  onClick={() => void removeRelation(relation.id)}
                />
              </div>
            );
          })}
        </div>
      )}
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <span {...stylex.props(styles.sectionTitle)}>
            <ListPlus size={13} color={praxisVars.textMuted} />
            Custom Fields
          </span>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <button
              type="button"
              onClick={() => setFieldsManagerOpen(true)}
              {...stylex.props(styles.inlineActionLink)}
            >
              <SlidersHorizontal size={12} />
              <span>Manage</span>
            </button>
            <button
              type="button"
              onClick={() => setShowNewFieldForm((v) => !v)}
              {...stylex.props(styles.inlineActionLink)}
            >
              <Plus size={12} />
              <span>Define</span>
            </button>
          </div>
        </div>
        {showNewFieldForm && (
          <div {...stylex.props(styles.recessedInset)}>
            <PraxisTextInput
              value={newFieldLabel}
              onChange={setNewFieldLabel}
              placeholder="Label (e.g. License, Client)"
              ariaLabel="Field label"
            />
            {newFieldLabel.trim() && (
              <PraxisText type="code" size="xs" color="secondary">
                auto key: {deriveFieldKey(newFieldLabel)}
              </PraxisText>
            )}
            <PraxisSelect<CustomFieldType>
              size="sm"
              ariaLabel="Field type"
              value={newFieldType}
              options={[
                { value: 'text', label: 'Text' },
                { value: 'multiline', label: 'Multiline' },
                { value: 'rating', label: 'Rating (1-5)' },
                { value: 'number', label: 'Number' },
                { value: 'date', label: 'Date' },
                { value: 'url', label: 'URL' },
                { value: 'boolean', label: 'Boolean' },
                { value: 'dropdown', label: 'Dropdown' },
              ]}
              onChange={setNewFieldType}
              fullWidth
            />
            {selectedIds.length > 0 && (
              <PraxisSelect<'global' | 'local'>
                size="sm"
                ariaLabel="Field visibility scope"
                value={newFieldScope}
                options={[
                  { value: 'global', label: 'Global (all assets)' },
                  { value: 'local', label: `Local (${selectedIds.length} selected)` },
                ]}
                onChange={setNewFieldScope}
                fullWidth
              />
            )}
            <PraxisButton
              label="Create Field"
              variant="primary"
              isDisabled={!deriveFieldKey(newFieldLabel)}
              onClick={() => {
                const autoKey = deriveFieldKey(newFieldLabel);
                if (autoKey && newFieldLabel.trim()) {
                  void defineField({
                    key: autoKey,
                    label: newFieldLabel.trim(),
                    field_type: newFieldType,
                    scope: selectedIds.length > 0 ? newFieldScope : 'global',
                    entry_ids: selectedIds,
                  });
                  setNewFieldLabel('');
                  setShowNewFieldForm(false);
                }
              }}
            />
          </div>
        )}
        {fieldDefs
          .filter((def) => {
            if (details.length > 0) {
              // Show the field if at least one selected asset does NOT hide it.
              return details.some((item) => !(item.hidden_field_ids ?? []).includes(def.id));
            }
            return !def.default_hidden;
          })
          .map((def) => {
            const info = fieldValueInfo(details, def.id);
            const mixedLabel = info.mixed ? `${def.label} · mixed` : def.label;
            const hideBtn = (
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<EyeOff size={12} />}
                ariaLabel={`Hide ${def.label} on selected asset(s)`}
                onClick={() => void setFieldVisibility(selectedIds, def.id, true)}
              />
            );
            if (def.field_type === 'rating') {
              const currentRating = info.mixed ? 0 : Number(info.value ?? 0);
              return (
                <div key={`${selectionKey}-${def.id}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <PraxisText size="xs" color="secondary">{mixedLabel}</PraxisText>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        aria-label={`Set ${def.label} to ${n}`}
                        onClick={() => void setFieldForSelection(def.id, currentRating === n ? 0 : n)}
                        style={{ border: 'none', background: 'transparent', padding: 2, cursor: 'pointer', color: praxisVars.textMuted }}
                      >
                        <RatingGlyph filled={n <= currentRating} size={15} />
                      </button>
                    ))}
                    {hideBtn}
                  </div>
                </div>
              );
            }
            if (def.field_type === 'boolean') {
              return (
                <div key={`${selectionKey}-${def.id}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <PraxisSwitch
                    label={mixedLabel}
                    checked={!info.mixed && Boolean(info.value)}
                    onChange={(next) => void setFieldForSelection(def.id, next)}
                  />
                  {hideBtn}
                </div>
              );
            }
            return (
              <div key={`${selectionKey}-${def.id}`} style={{ display: 'flex', alignItems: 'flex-end', gap: 4 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <FieldValueRow
                    label={mixedLabel}
                    initial={info.mixed ? '' : info.value !== undefined && info.value !== null ? String(info.value) : ''}
                    placeholder={info.mixed ? 'Mixed: type to set all' : undefined}
                    isNumber={def.field_type === 'number'}
                    onCommit={(raw) => {
                      const value = def.field_type === 'number' ? Number(raw) : raw;
                      void setFieldForSelection(def.id, value);
                    }}
                  />
                </div>
                {hideBtn}
              </div>
            );
          })}
      </div>
    </>
  );

  const renderPropertiesTab = () => {
    if (isMulti) {
      const createdDates = details
        .map((item) => item.created_at)
        .filter((value): value is string => Boolean(value))
        .sort();
      const modifiedDates = details
        .map((item) => item.modified_at)
        .filter((value): value is string => Boolean(value))
        .sort();
      const dateRange = (values: string[]) => {
        if (values.length === 0) return 'Unknown';
        if (values.length === 1 || values[0] === values[values.length - 1]) {
          return formatDateShort(values[0]);
        }
        return `${formatDateShort(values[0])} to ${formatDateShort(values[values.length - 1])}`;
      };
      const dimensions = Array.from(
        new Set(
          selectedCards
            .filter((item) => item.w > 0 && item.h > 0)
            .map((item) => `${item.w} × ${item.h}`),
        ),
      );
      const dimensionLabel =
        dimensions.length === 0
          ? 'Unknown'
          : dimensions.length === 1
            ? dimensions[0]
            : `Mixed (${dimensions.length} sizes)`;
      return (
        <div {...stylex.props(styles.section)}>
          <span {...stylex.props(styles.sectionTitle)}>Properties</span>
          <div {...stylex.props(styles.recessedInset)}>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">Link Status</PraxisText>
              <PraxisText type="code" size="xs">
                {missingLinks > 0 ? `${missingLinks} missing` : 'All available'}
              </PraxisText>
            </div>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">Dimensions</PraxisText>
              <PraxisText type="code" size="xs">{dimensionLabel}</PraxisText>
            </div>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">Created</PraxisText>
              <PraxisText type="code" size="xs">{dateRange(createdDates)}</PraxisText>
            </div>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">Modified</PraxisText>
              <PraxisText type="code" size="xs">{dateRange(modifiedDates)}</PraxisText>
            </div>
          </div>
          {(isLoadingDetails || detailsTruncated) && (
            <PraxisText size="xs" color="secondary">
              {isLoadingDetails
                ? 'Loading selected details...'
                : `Calculated from the first ${MULTI_DETAIL_LIMIT} items.`}
            </PraxisText>
          )}
        </div>
      );
    }

    if (!d) return null;
    const exifEntries = Object.entries(d.external_metadata?.exif ?? {});
    const xmpEntries = Object.entries(d.external_metadata?.xmp ?? {});
    return (
      <div {...stylex.props(styles.section)}>
        <span {...stylex.props(styles.sectionTitle)}>Properties</span>
        <div {...stylex.props(styles.recessedInset)}>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">Link Status</PraxisText>
            <PraxisStatusDot label={d.link_status} status={d.link_status === 'ok' ? 'success' : 'warning'} />
          </div>
          {d.link_status === 'cloud_offline' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <PraxisButton
                label={
                  cloudBusy
                    ? `Downloading from ${d.cloud_provider ?? 'cloud'}...`
                    : 'Download from cloud'
                }
                variant="secondary"
                isDisabled={cloudBusy}
                onClick={() => {
                  setCloudBusy(true);
                  void hydrateCloudEntry(d.id).finally(() => setCloudBusy(false));
                }}
              />
              <PraxisText size="xs" color="secondary">
                Explicit download only. Cached previews stay available offline.
              </PraxisText>
            </div>
          )}
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">Dimensions</PraxisText>
            <PraxisText type="code" size="xs" tabularNums>
              {d.width > 0 && d.height > 0 ? `${d.width} × ${d.height}` : 'None'}
            </PraxisText>
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">Size</PraxisText>
            <PraxisText type="code" size="xs" tabularNums>{formatBytes(d.size_bytes)}</PraxisText>
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">Format</PraxisText>
            <PraxisText type="code" size="xs">{d.ext.toUpperCase()}</PraxisText>
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">Created</PraxisText>
            <PraxisText type="code" size="xs">{formatDateShort(d.created_at)}</PraxisText>
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">Modified</PraxisText>
            <PraxisText type="code" size="xs">{formatDateShort(d.modified_at)}</PraxisText>
          </div>
          {d.indexed_at && (
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">Added</PraxisText>
              <PraxisText type="code" size="xs">{formatDateShort(d.indexed_at)}</PraxisText>
            </div>
          )}
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">Storage</PraxisText>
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <PraxisText size="xs" weight="semibold">
              EXIF / XMP Metadata
            </PraxisText>
            <PraxisButton
              label={metadataBusy ? 'Scanning...' : 'Refresh metadata'}
              variant="ghost"
              isDisabled={metadataBusy || d.link_status === 'cloud_offline'}
              onClick={() => {
                setMetadataBusy(true);
                void extractExternalMetadata(d.id).finally(() => setMetadataBusy(false));
              }}
            />
          </div>
          {d.link_status === 'cloud_offline' ? (
            <PraxisText size="xs" color="secondary">
              Cloud-only placeholder metadata scan is skipped until the file is available.
            </PraxisText>
          ) : (
            <>
              {d.external_metadata?.error && (
                <PraxisText size="xs" color="secondary" maxLines={2}>
                  {d.external_metadata.error}
                </PraxisText>
              )}
              {exifEntries.length === 0 && xmpEntries.length === 0 ? (
                <PraxisText size="xs" color="secondary">
                  No EXIF/XMP metadata stored yet. Use Refresh metadata to scan this file.
                </PraxisText>
              ) : (
                <>
                  {exifEntries.length > 0 && (
                    <div {...stylex.props(styles.recessedInset)}>
                      <PraxisText size="xs" color="secondary" weight="semibold">
                        EXIF
                      </PraxisText>
                      {exifEntries.map(([key, value]) => (
                        <div key={`exif-${key}`} {...stylex.props(styles.propRow)}>
                          <PraxisText size="xs" color="secondary">
                            {key.replace(/_/g, ' ')}
                          </PraxisText>
                          <PraxisText type="code" size="xs" maxLines={2}>
                            {formatMetadataValue(value)}
                          </PraxisText>
                        </div>
                      ))}
                    </div>
                  )}
                  {xmpEntries.length > 0 && (
                    <div {...stylex.props(styles.recessedInset)}>
                      <PraxisText size="xs" color="secondary" weight="semibold">
                        XMP
                      </PraxisText>
                      {xmpEntries.map(([key, value]) => (
                        <div key={`xmp-${key}`} {...stylex.props(styles.propRow)}>
                          <PraxisText size="xs" color="secondary">
                            {key.replace(/_/g, ' ')}
                          </PraxisText>
                          <PraxisText type="code" size="xs" maxLines={2}>
                            {formatMetadataValue(value)}
                          </PraxisText>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  const renderSingleTab = (id: InspectorTab) => {
    if (id === 'details') return renderDetailsTab();
    if (id === 'tags') return renderTagsTab();
    if (id === 'folders') {
      return (
        <>
          {renderNotes()}
          {renderLinks(isMulti ? combinedLinks : d?.links ?? [])}
        </>
      );
    }
    if (id === 'ai') {
      const knowledge = d?.ai_knowledge;
      return (
        <>
          {renderOrganization()}
          {(knowledge?.summary || d?.ai_description || d?.ocr_text) && (
            <div {...stylex.props(styles.recessedInset)}>
              <button
                type="button"
                onClick={() => setAiContextOpen((v) => !v)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                  color: praxisVars.textPrimary,
                  fontSize: 11.5,
                  fontWeight: 600,
                }}
              >
                <span>AI Context &amp; OCR (Separate from Notes)</span>
                {aiContextOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
              {aiContextOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(knowledge?.summary || d?.ai_description) && (
                    <PraxisText size="xs" color="secondary">
                      {knowledge?.summary || d?.ai_description}
                    </PraxisText>
                  )}
                  {d?.ocr_text && (
                    <PraxisText type="code" size="xs" color="secondary" maxLines={4}>
                      OCR: {d.ocr_text}
                    </PraxisText>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      );
    }
    if (id === 'fields') return renderRelationsAndFieldsTab();
    if (id === 'properties') return renderPropertiesTab();
    return null;
  };

  const orderedTabs = tabDefs.map((t) => t.id).filter((id) => visibleTabs.includes(id));

  return (
    <div {...stylex.props(styles.root)} data-vvault-zone="inspector">
      {!isMulti && <div {...stylex.props(styles.tabBar)}>
        <div {...stylex.props(styles.tabs)}>
          {tabDefs.map((item) => {
            const isSelected = visibleTabs.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                title={`${item.label} (Click & drag to select range · Ctrl+Click to toggle)`}
                aria-pressed={isSelected}
                onPointerDown={(e) => handleTabPointerDown(item.id, e)}
                onPointerEnter={() => handleTabPointerEnter(item.id)}
                onClick={(e) => handleTabClick(item.id, e)}
                {...stylex.props(styles.tabButton, isSelected && styles.tabButtonActive)}
              >
                {item.icon}
              </button>
            );
          })}
        </div>
        {!isMulti && d && (
          <div {...stylex.props(styles.headerActionRow)}>
            {vaultTransport.runtimeKind === 'tauri' && (
              <button
                type="button"
                onClick={() =>
                  void smartRevealEntry(d.id, setRevealEntryId, (msg) =>
                    addToast(msg, 'error'),
                  )
                }
                {...stylex.props(styles.headerTextBtn)}
              >
                <Folder size={13} />
                <span>Folder</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void vaultTransport
                  .openInOs(d.id)
                  .catch((error) => addToast(String(error), 'error'))
              }
              {...stylex.props(styles.headerTextBtn)}
            >
              <ExternalLink size={12} />
              <span>Open</span>
            </button>
          </div>
        )}
      </div>}

      <div {...stylex.props(styles.scroll)}>
        {isMulti ? (
          <>
            {renderDetailsTab()}
            <div {...stylex.props(styles.hairlineDivider)} />
            {renderOrganization()}
            <div {...stylex.props(styles.hairlineDivider)} />
            {renderNotes()}
            <div {...stylex.props(styles.hairlineDivider)} />
            {renderLinks(combinedLinks)}
            <div {...stylex.props(styles.hairlineDivider)} />
            {renderRelationsAndFieldsTab()}
            <div {...stylex.props(styles.hairlineDivider)} />
            <div {...stylex.props(styles.section)}>
              <button
                type="button"
                onClick={() => void useVaultStore.getState().requestTrashEntries(selectedIds)}
                {...stylex.props(styles.dangerTrashBtn)}
              >
                <Trash2 size={13} />
                <span>Move {selectedIds.length} items to Trash</span>
              </button>
            </div>
            <div {...stylex.props(styles.hairlineDivider)} />
            {renderPropertiesTab()}
          </>
        ) : orderedTabs.map((id, idx) => (
          <React.Fragment key={id}>
            {idx > 0 && <div {...stylex.props(styles.hairlineDivider)} />}
            {renderSingleTab(id)}
          </React.Fragment>
        ))}
      </div>

      {d && (
        <PaletteEyedropperModal
          isOpen={paletteModalOpen}
          onOpenChange={setPaletteModalOpen}
          imageUrl={vaultTransport.resolveThumbUrl(d.id, `${d.id}-${d.modified_at}`)}
          title={stripExtension(d.title, d.ext)}
          initialPalette={d.palette}
          limit={paletteLimit}
          onSave={async (nextPalette) => {
            await setEntryPalette(d.id, nextPalette);
            setPaletteModalOpen(false);
            addToast('Palette saved', 'success');
          }}
        />
      )}

      <RevealTargetsModal entryId={revealEntryId} onClose={() => setRevealEntryId(null)} />
      <FieldsManagerModal isOpen={fieldsManagerOpen} onOpenChange={setFieldsManagerOpen} />
      {swatchMenu.contextMenuNode}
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
        <PraxisButton label="Save" variant="ghost" onClick={() => submit()} />
      </div>
    </div>
  );
};
