import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Clock, FileText, Film, Flame, Image as ImageIcon, RotateCcw, ShieldOff, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSelect,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  VaultContextMenu,
  type VaultMenuItem,
  type VaultQuickAction,
} from '../components/VaultContextMenu';
import { isTauriRuntime, startPointerDrag, useDndStore } from '../dnd/dragDrop';
import { useI18n } from '../i18n/i18nStore';
import { useVaultStore } from '../store/vaultStore';
import { useAppPreferences } from '../store/preferencesStore';
import { sharedStyles } from '../styles/shared';
import { StudioDialog } from '../components/StudioDialog';
import { SoulReleaseEffect } from '../components/trash/SoulReleaseEffect';
import { TrashOverlay } from '../components/trash/TrashOverlay';
import {
  vaultTransport,
  type TrashEntryDto,
  type TrashFolderDto,
  type TrashPolicy,
} from '../transport';

const styles = stylex.create({
  root: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
    fontFamily: praxisVars.fontUi,
  },
  redHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    padding: '10px 14px',
    borderRadius: '10px',
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(239, 68, 68, 0.25)',
    flexWrap: 'wrap',
  },
  pulseDot: {
    width: '9px',
    height: '9px',
    borderRadius: '999px',
    backgroundColor: '#ef4444',
    boxShadow: '0 0 12px rgba(239, 68, 68, 0.85)',
  },
  columns: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    gap: '10px',
  },
  column: {
    flex: '1 1 0%',
    minWidth: 0,
    borderRadius: '11px',
    backgroundColor: 'rgba(255, 255, 255, 0.025)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    transitionProperty: 'flex-grow, border-color, background-color',
    transitionDuration: '180ms',
    ':hover': {
      flexGrow: 1.28,
      borderColor: 'rgba(255, 255, 255, 0.16)',
      backgroundColor: 'rgba(255, 255, 255, 0.04)',
    },
  },
  colScroll: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    paddingBottom: '56px',
  },
  preview: {
    width: '100%',
    height: '88px',
    borderRadius: '6px',
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.26)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.07)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  previewImg: {
    width: '100%',
    height: '100%',
    objectFit: 'contain',
    display: 'block',
  },
  itemCard: {
    padding: '9px 10px',
    borderRadius: '8px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    cursor: 'pointer',
    ':hover': {
      borderColor: praxisVars.borderStrong,
    },
  },
  itemSelected: {
    borderColor: '#ef4444',
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
  },
  incineratorDock: {
    position: 'absolute',
    right: '18px',
    bottom: '16px',
    width: '156px',
    height: '88px',
    borderRadius: '14px',
    overflow: 'hidden',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(249, 115, 22, 0.45)',
    backgroundColor: 'rgba(18, 12, 10, 0.92)',
    boxShadow: '0 12px 32px rgba(239, 68, 68, 0.25)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '3px',
    pointerEvents: 'auto',
    transitionProperty: 'transform, border-color, box-shadow',
    transitionDuration: '160ms',
    zIndex: 18,
  },
  incineratorHot: {
    transform: 'scale(1.08)',
    borderColor: '#fb923c',
    boxShadow: '0 16px 42px rgba(249, 115, 22, 0.55)',
  },
  emberCanvas: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  },
  incineratorLabel: {
    position: 'relative',
    zIndex: 2,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '2px',
    pointerEvents: 'none',
  },
});

const POLICY_META: Record<TrashPolicy, { title: string; subtitle: string; label: string }> = {
  today: {
    title: 'Clear End of Today',
    subtitle: 'Short buffer before metadata purge',
    label: 'Today',
  },
  '7d': {
    title: '7-Day Staging',
    subtitle: 'One-week recovery window',
    label: '7 Days',
  },
  '14d': {
    title: '14-Day Staging',
    subtitle: 'Two-week recovery window',
    label: '14 Days',
  },
  '30d': {
    title: '30-Day Staging',
    subtitle: 'One-month recovery window',
    label: '30 Days',
  },
  '60d': {
    title: '60-Day Staging',
    subtitle: 'Two-month recovery window',
    label: '60 Days',
  },
  forever: {
    title: 'Keep in Trash',
    subtitle: 'Held indefinitely until manual purge',
    label: 'Forever',
  },
};

const ALL_POLICY_OPTIONS: Array<{ value: TrashPolicy; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 Days' },
  { value: '14d', label: '14 Days' },
  { value: '30d', label: '30 Days' },
  { value: '60d', label: '60 Days' },
  { value: 'forever', label: 'Forever' },
];

const STAGING_CLEAN = true;
void STAGING_CLEAN;

interface TrashSelectionKey {
  kind: 'entry' | 'folder';
  id: string;
}

type TrashRow =
  | { kind: 'folder'; folder: TrashFolderDto; depth: number }
  | { kind: 'entry'; entry: TrashEntryDto; depth: number };

function buildTrashRows(folders: TrashFolderDto[], entries: TrashEntryDto[]): TrashRow[] {
  const folderIds = new Set(folders.map((folder) => folder.id));
  const children = new Map<string | null, TrashFolderDto[]>();
  for (const folder of folders) {
    const parentId =
      folder.parent_id && folderIds.has(folder.parent_id) ? folder.parent_id : null;
    const bucket = children.get(parentId) ?? [];
    bucket.push(folder);
    children.set(parentId, bucket);
  }
  const entriesByFolder = new Map<string | null, TrashEntryDto[]>();
  for (const entry of entries) {
    const folderId = entry.folder_ids.find((id) => folderIds.has(id)) ?? null;
    const bucket = entriesByFolder.get(folderId) ?? [];
    bucket.push(entry);
    entriesByFolder.set(folderId, bucket);
  }
  const rows: TrashRow[] = [];
  const pushFolder = (folder: TrashFolderDto, depth: number) => {
    rows.push({ kind: 'folder', folder, depth });
    for (const entry of entriesByFolder.get(folder.id) ?? []) {
      rows.push({ kind: 'entry', entry, depth: depth + 1 });
    }
    for (const child of children.get(folder.id) ?? []) {
      pushFolder(child, depth + 1);
    }
  };
  for (const entry of entriesByFolder.get(null) ?? []) {
    rows.push({ kind: 'entry', entry, depth: 0 });
  }
  for (const folder of children.get(null) ?? []) {
    pushFolder(folder, 0);
  }
  return rows;
}

const VIDEO_PREVIEW_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi']);
const IMAGE_PREVIEW_EXTS = new Set([
  'png',
  'apng',
  'jpg',
  'jpeg',
  'webp',
  'avif',
  'gif',
  'bmp',
  'tiff',
  'tif',
  'svg',
]);

const TrashEntryPreview: React.FC<{ entry: TrashEntryDto }> = ({ entry }) => {
  const [phase, setPhase] = useState<'thumb' | 'asset' | 'failed'>('thumb');
  const ext = entry.ext.toLowerCase();
  const isVideo = VIDEO_PREVIEW_EXTS.has(ext);
  const isAvif = ext === 'avif';

  useEffect(() => {
    setPhase('thumb');
  }, [entry.id]);

  if (phase === 'thumb') {
    return (
      <img
        src={vaultTransport.resolveThumbUrl(entry.id, entry.thumb_key)}
        alt={entry.title}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setPhase(isVideo || isAvif ? 'asset' : 'failed')}
        {...stylex.props(styles.previewImg)}
      />
    );
  }

  if (phase === 'asset') {
    if (isVideo) {
      return (
        <video
          src={`${vaultTransport.resolveAssetUrl(entry.id)}#t=0.5`}
          muted
          playsInline
          preload="metadata"
          onError={() => setPhase('failed')}
          {...stylex.props(styles.previewImg)}
        />
      );
    }
    if (isAvif) {
      return (
        <img
          src={vaultTransport.resolveAssetUrl(entry.id)}
          alt={entry.title}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setPhase('failed')}
          {...stylex.props(styles.previewImg)}
        />
      );
    }
  }

  if (isVideo) return <Film size={24} color="#94a3b8" />;
  if (IMAGE_PREVIEW_EXTS.has(ext)) return <ImageIcon size={24} color="#94a3b8" />;
  return <FileText size={24} color="#94a3b8" />;
};

export const TrashView: React.FC = () => {
  const { t } = useI18n();
  const trashData = useVaultStore((s) => s.trashData);
  const loadTrash = useVaultStore((s) => s.loadTrash);
  const setTrashPolicy = useVaultStore((s) => s.setTrashPolicy);
  const restoreFromTrash = useVaultStore((s) => s.restoreFromTrash);
  const purgeFromTrash = useVaultStore((s) => s.purgeFromTrash);
  const addToast = useVaultStore((s) => s.addToast);

  const [selectedEntries, setSelectedEntries] = useState<number[]>([]);
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [selectionAnchor, setSelectionAnchor] = useState<TrashSelectionKey | null>(null);
  const [restorePrompt, setRestorePrompt] = useState<{
    entryIds: number[];
    folderIds: string[];
  } | null>(null);
  const dragTargetKind = useDndStore((s) => s.drag?.target?.kind ?? null);
  const dragTargetId = useDndStore((s) => s.drag?.target?.id ?? null);
  const htmlDragEnabled = !isTauriRuntime();
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    target:
      | { kind: 'entry'; item: TrashEntryDto }
      | { kind: 'folder'; item: TrashFolderDto };
  } | null>(null);

  const emberCanvasRef = useRef<HTMLCanvasElement>(null);
  const [soulRelease, setSoulRelease] = useState<{ colors: string[]; count: number } | null>(null);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  useEffect(() => {
    const canvas = emberCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const particles = Array.from({ length: 22 }, (_, i) => ({
      x: (i * 19) % 156,
      y: 88 - ((i * 11) % 72),
      r: 1.2 + (i % 3) * 0.7,
      vy: 0.4 + (i % 4) * 0.25,
    }));
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let windowFocused = document.hasFocus();
    const isActive = () =>
      document.visibilityState === 'visible' && windowFocused && !reducedMotion.matches;
    const tick = () => {
      raf = 0;
      if (!isActive()) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const boost = 1;
      for (const p of particles) {
        p.y -= p.vy * boost;
        if (p.y < -4) p.y = canvas.height + 4;
        ctx.fillStyle = 'rgba(239, 68, 68, 0.5)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    const syncLoop = () => {
      if (isActive()) {
        if (!raf) raf = requestAnimationFrame(tick);
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const onFocus = () => {
      windowFocused = true;
      syncLoop();
    };
    const onBlur = () => {
      windowFocused = false;
      syncLoop();
    };
    document.addEventListener('visibilitychange', syncLoop);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    reducedMotion.addEventListener?.('change', syncLoop);
    if (isActive()) raf = requestAnimationFrame(tick);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', syncLoop);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      reducedMotion.removeEventListener?.('change', syncLoop);
    };
  }, []);

  const trashDefaultPolicy = useAppPreferences((s) => s.preferences.trashDefaultPolicy);

  const normalizePolicy = (raw?: string | null): TrashPolicy => {
    if (
      raw === 'today' ||
      raw === '7d' ||
      raw === '14d' ||
      raw === '30d' ||
      raw === '60d' ||
      raw === 'forever'
    ) {
      return raw;
    }
    return trashDefaultPolicy;
  };

  const [sweepBusy, setSweepBusy] = useState(false);

  const handleRecycleNow = async (eIds: number[]) => {
    if (eIds.length === 0) return;
    setSweepBusy(true);
    try {
      const out = await vaultTransport.dispatch<{ recycled_count?: number }>('trash.recycle_now', {
        entry_ids: eIds,
      });
      addToast(`Sent ${out.payload.recycled_count ?? 0} file(s) to OS Recycle Bin`, 'info');
      setSelectedEntries([]);
      await loadTrash();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSweepBusy(false);
    }
  };

  const handleSweepExpired = async () => {
    setSweepBusy(true);
    try {
      const out = await vaultTransport.dispatch<{ recycled_count?: number; swept_count?: number }>(
        'trash.sweep_expired',
        {},
      );
      const count = out.payload.recycled_count ?? out.payload.swept_count ?? 0;
      addToast(`Swept ${count} expired item(s) to OS Recycle Bin`, 'info');
      await loadTrash();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSweepBusy(false);
    }
  };

  const policyColumns = useMemo(() => {
    const buckets: Array<{
      bucket: 'graveyard' | 'expire_vault_copy' | 'recycle_bin';
      policy: TrashPolicy;
      title: string;
      subtitle: string;
      isDefault: boolean;
    }> = [
      {
        bucket: 'graveyard',
        policy: 'forever',
        title: 'Graveyard (Hidden)',
        subtitle: 'External user files hidden from vault. OS files are never touched.',
        isDefault: true,
      },
      {
        bucket: 'expire_vault_copy',
        policy: trashDefaultPolicy === 'forever' ? '14d' : trashDefaultPolicy,
        title: 'Expiring Vault Copies',
        subtitle: 'Copies inside library/files or clipboard; sent to Recycle Bin on expiry.',
        isDefault: false,
      },
      {
        bucket: 'recycle_bin',
        policy: trashDefaultPolicy === 'forever' ? '14d' : trashDefaultPolicy,
        title: 'Scheduled Recycle Bin',
        subtitle: 'Queued via Shift+Delete. Sent to OS Recycle Bin on expiry or manual trigger.',
        isDefault: false,
      },
    ];
    return buckets;
  }, [trashDefaultPolicy]);

  const salvageItems = useVaultStore((s) => s.salvageData.window);
  const triggerSoulRelease = (entryIds: number[]) => {
    if (entryIds.length === 0) return;
    const idSet = new Set(entryIds);
    const colors: string[] = [];
    for (const s of salvageItems) {
      if (s.source_entry_id !== null && idSet.has(s.source_entry_id)) {
        for (const c of s.colors) {
          if (typeof c === 'string') colors.push(c);
        }
      }
    }
    setSoulRelease({
      colors: colors.length > 0 ? colors : ['#f59e0b', '#a78bfa', '#38bdf8'],
      count: entryIds.length,
    });
  };

  const beginRestore = (entryIds: number[], folderIds: string[]) => {
    if (folderIds.length > 0) {
      setRestorePrompt({ entryIds, folderIds });
      return;
    }
    triggerSoulRelease(entryIds);
    void restoreFromTrash(entryIds, folderIds, true);
  };

  const entrySet = useMemo(() => new Set(selectedEntries), [selectedEntries]);
  const folderSet = useMemo(() => new Set(selectedFolders), [selectedFolders]);
  const totalSelected = selectedEntries.length + selectedFolders.length;

  // Flatten the visually rendered columns so Shift+Click can select a contiguous
  // range across both entries and folders, including across retention columns.
  const flatTrashItems = useMemo<TrashSelectionKey[]>(() => {
    const out: TrashSelectionKey[] = [];
    for (const col of policyColumns) {
      const folders = col.bucket === 'graveyard' ? trashData.folders : [];
      const entries = trashData.entries.filter(
        (e) => (e.trash_mode ?? (e.is_vault_owned ? 'expire_vault_copy' : 'graveyard')) === col.bucket,
      );
      const rows = buildTrashRows(folders, entries);
      for (const row of rows) {
        out.push(
          row.kind === 'folder'
            ? { kind: 'folder', id: row.folder.id }
            : { kind: 'entry', id: String(row.entry.id) },
        );
      }
    }
    return out;
  }, [trashData, policyColumns]);

  const selectRange = (
    anchor: TrashSelectionKey,
    key: TrashSelectionKey,
    additive: boolean,
  ): boolean => {
    const anchorIndex = flatTrashItems.findIndex(
      (item) => item.kind === anchor.kind && item.id === anchor.id,
    );
    const keyIndex = flatTrashItems.findIndex(
      (item) => item.kind === key.kind && item.id === key.id,
    );
    if (anchorIndex === -1 || keyIndex === -1) return false;
    const [lo, hi] = anchorIndex <= keyIndex ? [anchorIndex, keyIndex] : [keyIndex, anchorIndex];
    const range = flatTrashItems.slice(lo, hi + 1);
    const rangeEntries = range
      .filter((item) => item.kind === 'entry')
      .map((item) => Number(item.id));
    const rangeFolders = range
      .filter((item) => item.kind === 'folder')
      .map((item) => item.id);
    if (additive) {
      setSelectedEntries((prev) => Array.from(new Set([...prev, ...rangeEntries])));
      setSelectedFolders((prev) => Array.from(new Set([...prev, ...rangeFolders])));
    } else {
      setSelectedEntries(rangeEntries);
      setSelectedFolders(rangeFolders);
    }
    return true;
  };

  const toggleEntry = (id: number, e: React.MouseEvent) => {
    const key: TrashSelectionKey = { kind: 'entry', id: String(id) };
    if (e.shiftKey && selectionAnchor) {
      if (selectRange(selectionAnchor, key, e.ctrlKey || e.metaKey)) return;
    }
    if (e.ctrlKey || e.metaKey) {
      setSelectedEntries((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    } else {
      setSelectedEntries([id]);
      setSelectedFolders([]);
    }
    setSelectionAnchor(key);
  };

  const toggleFolder = (id: string, e: React.MouseEvent) => {
    const key: TrashSelectionKey = { kind: 'folder', id };
    if (e.shiftKey && selectionAnchor) {
      if (selectRange(selectionAnchor, key, e.ctrlKey || e.metaKey)) return;
    }
    if (e.ctrlKey || e.metaKey) {
      setSelectedFolders((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    } else {
      setSelectedFolders([id]);
      setSelectedEntries([]);
    }
    setSelectionAnchor(key);
  };

  const buildTrashSelection = (fallback: TrashSelectionKey): TrashSelectionKey[] => {
    if (fallback.kind === 'entry') {
      const draggedSelected = entrySet.has(Number(fallback.id));
      if (!draggedSelected) return [{ kind: 'entry', id: String(fallback.id) }];
      const selected: TrashSelectionKey[] = [
        ...selectedEntries.map((id) => ({ kind: 'entry' as const, id: String(id) })),
        ...selectedFolders.map((id) => ({ kind: 'folder' as const, id })),
      ];
      return selected.length > 0 ? selected : [{ kind: 'entry', id: String(fallback.id) }];
    }
    const draggedSelected = folderSet.has(fallback.id);
    if (!draggedSelected) return [{ kind: 'folder', id: fallback.id }];
    const selected: TrashSelectionKey[] = [
      ...selectedEntries.map((id) => ({ kind: 'entry' as const, id: String(id) })),
      ...selectedFolders.map((id) => ({ kind: 'folder' as const, id })),
    ];
    return selected.length > 0 ? selected : [{ kind: 'folder', id: fallback.id }];
  };

  const buildPointerTrashPayload = (fallback: TrashSelectionKey) => {
    const selection = buildTrashSelection(fallback);
    const entryIds = selection
      .filter((item) => item.kind === 'entry')
      .map((item) => Number(item.id));
    const folderIds = selection
      .filter((item) => item.kind === 'folder')
      .map((item) => item.id);
    return {
      kind: 'trash' as const,
      entryIds,
      folderIds,
      title: `${entryIds.length + folderIds.length} trash ${entryIds.length + folderIds.length === 1 ? 'item' : 'items'}`,
    };
  };

  const buildDragPayload = (fallback: TrashSelectionKey) => {
    const selection = buildTrashSelection(fallback);
    return JSON.stringify({
      entryIds: selection
        .filter((item) => item.kind === 'entry')
        .map((item) => Number(item.id)),
      folderIds: selection
        .filter((item) => item.kind === 'folder')
        .map((item) => item.id),
    });
  };

  const ctxQuickActions = useMemo<VaultQuickAction[]>(() => {
    if (!ctxMenu) return [];
    const eIds = ctxMenu.target.kind === 'entry' ? [ctxMenu.target.item.id] : [];
    const fIds = ctxMenu.target.kind === 'folder' ? [ctxMenu.target.item.id] : [];
    return [
      {
        id: 'restore',
        label: 'Restore',
        icon: <RotateCcw size={14} />,
        onClick: () => beginRestore(eIds, fIds),
      },
      {
        id: 'purge',
        label: 'Incinerate',
        icon: <Flame size={14} />,
        danger: true,
        onClick: () => void purgeFromTrash(eIds, fIds),
      },
    ];
  }, [ctxMenu, restoreFromTrash, purgeFromTrash]);

  const ctxMenuItems = useMemo<VaultMenuItem[]>(() => {
    if (!ctxMenu) return [];
    const eIds = ctxMenu.target.kind === 'entry' ? [ctxMenu.target.item.id] : [];
    const fIds = ctxMenu.target.kind === 'folder' ? [ctxMenu.target.item.id] : [];
    return [
      {
        id: 'policy',
        label: 'Retention Policy',
        icon: <Clock size={13} />,
        subitems: ALL_POLICY_OPTIONS.map((opt) => ({
          id: `p-${opt.value}`,
          label: opt.label,
          onClick: () => void setTrashPolicy(eIds, fIds, opt.value),
        })),
      },
    ];
  }, [ctxMenu, setTrashPolicy]);

  return (
    <div {...stylex.props(styles.root)}>
      <TrashOverlay />
      {soulRelease && (
        <SoulReleaseEffect
          colors={soulRelease.colors}
          count={soulRelease.count}
          onComplete={() => setSoulRelease(null)}
        />
      )}
      <div {...stylex.props(styles.redHeader)} style={{ position: 'relative', zIndex: 1 }}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <span {...stylex.props(styles.pulseDot)} />
          <Trash2 size={16} color="#fca5a5" />
          <PraxisText size="sm" weight="bold">
            {t('views.trash.title')}
          </PraxisText>
          <PraxisBadge
            label={`Default: ${POLICY_META[trashDefaultPolicy]?.label ?? trashDefaultPolicy}`}
            variant="info"
          />
          <PraxisBadge
            label={`${trashData.entries.length} Entries · ${trashData.folders.length} Folders`}
            variant="error"
          />
        </div>

        <div {...stylex.props(sharedStyles.rowCompact)}>
          {totalSelected > 0 ? (
            <>
              <PraxisBadge label={`${totalSelected} Selected`} variant="warning" />
              <PraxisButton
                label={t('views.trash.restoreSelected')}
                variant="secondary"
                icon={<RotateCcw size={12} />}
                onClick={() => {
                  beginRestore(selectedEntries, selectedFolders);
                  setSelectedEntries([]);
                  setSelectedFolders([]);
                }}
              />
              <PraxisButton
                label={t('views.trash.incinerateSelected')}
                variant="primary"
                icon={<Flame size={12} />}
                onClick={() => {
                  void purgeFromTrash(selectedEntries, selectedFolders);
                  setSelectedEntries([]);
                  setSelectedFolders([]);
                }}
              />
            </>
          ) : (
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <PraxisButton
                label={sweepBusy ? 'Sweeping...' : 'Sweep Expired'}
                variant="secondary"
                icon={<Trash2 size={12} />}
                isDisabled={sweepBusy}
                onClick={() => void handleSweepExpired()}
              />
              <PraxisText size="xs" color="secondary">
                Normal delete hides external files safely. Shift+Delete schedules OS Recycle Bin.
              </PraxisText>
            </div>
          )}
        </div>
      </div>

      <div {...stylex.props(styles.columns)} style={{ position: 'relative', zIndex: 1 }}>
        {policyColumns.map((col) => {
          const colEntries = trashData.entries.filter(
            (e) => (e.trash_mode ?? (e.is_vault_owned ? 'expire_vault_copy' : 'graveyard')) === col.bucket,
          );
          const colFolders = col.bucket === 'graveyard' ? trashData.folders : [];
          const colRows = buildTrashRows(colFolders, colEntries);
          const isPolicyDropHot =
            dragTargetKind === 'trash-policy' && dragTargetId === col.policy;

          return (
            <div
              key={col.bucket}
              data-vvault-drop="trash-policy"
              data-vvault-drop-id={col.policy}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-vvault-trash')) {
                  e.preventDefault();
                }
              }}
              onDrop={(e) => {
                const raw = e.dataTransfer.getData('application/x-vvault-trash');
                if (!raw) return;
                e.preventDefault();
                try {
                  const parsed = JSON.parse(raw) as { entryIds?: number[]; folderIds?: string[] };
                  void setTrashPolicy(
                    parsed.entryIds ?? [],
                    parsed.folderIds ?? [],
                    col.policy,
                  );
                  setSelectedEntries([]);
                  setSelectedFolders([]);
                } catch {
                  // ignore invalid drop payload
                }
              }}
              style={
                isPolicyDropHot
                  ? {
                      borderColor: praxisVars.accentPrimary,
                      backgroundColor: praxisVars.accentSoft,
                    }
                  : undefined
              }
              {...stylex.props(styles.column)}
            >
              <div {...stylex.props(sharedStyles.rowBetween)}>
                <div {...stylex.props(sharedStyles.rowCompact)}>
                  {col.policy === 'forever' ? <ShieldOff size={14} /> : <Clock size={14} />}
                  <PraxisText size="sm" weight="semibold">
                    {col.title}
                  </PraxisText>
                  {col.isDefault && <PraxisBadge label="Default" variant="info" />}
                </div>
                <PraxisBadge
                  label={`${colEntries.length + colFolders.length}`}
                  variant="neutral"
                />
              </div>
              <PraxisText size="xs" color="secondary">
                {col.subtitle}
              </PraxisText>

              {(colEntries.length > 0 || colFolders.length > 0) && (
                <div {...stylex.props(sharedStyles.rowCompact)}>
                  <PraxisButton
                    label="Restore All"
                    variant="secondary"
                    icon={<RotateCcw size={12} />}
                    onClick={() =>
                      beginRestore(
                        colEntries.map((e) => e.id),
                        colFolders.map((f) => f.id),
                      )
                    }
                  />
                  <PraxisButton
                    label="Purge Column"
                    variant="ghost"
                    onClick={() =>
                      void purgeFromTrash(
                        colEntries.map((e) => e.id),
                        colFolders.map((f) => f.id),
                      )
                    }
                  />
                  {col.bucket !== 'graveyard' && colEntries.length > 0 && (
                    <PraxisButton
                      label="Recycle Now"
                      variant="primary"
                      isDisabled={sweepBusy}
                      onClick={() => void handleRecycleNow(colEntries.map((e) => e.id))}
                    />
                  )}
                </div>
              )}

              <div {...stylex.props(styles.colScroll)}>
                {colRows.map((row) => {
                  if (row.kind === 'folder') {
                    const folder = row.folder;
                    const sel = folderSet.has(folder.id);
                    return (
                      <div
                        key={`f-${folder.id}`}
                        draggable={htmlDragEnabled}
                        style={{ marginLeft: row.depth * 14 }}
                        onPointerDown={(e) => {
                          if ((e.target as HTMLElement).closest('button,select,input,[role="combobox"],[role="listbox"]')) {
                            return;
                          }
                          startPointerDrag(e, buildPointerTrashPayload({ kind: 'folder', id: folder.id }));
                        }}
                        onDragStart={(e) =>
                          e.dataTransfer.setData(
                            'application/x-vvault-trash',
                            buildDragPayload({ kind: 'folder', id: folder.id }),
                          )
                        }
                        onClick={(e) => toggleFolder(folder.id, e)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setCtxMenu({ x: e.clientX, y: e.clientY, target: { kind: 'folder', item: folder } });
                        }}
                        {...stylex.props(styles.itemCard, sel && styles.itemSelected)}
                      >
                        <div {...stylex.props(sharedStyles.rowBetween)}>
                          <PraxisText size="sm" weight="semibold" maxLines={1}>
                            Folder: {folder.name}
                          </PraxisText>
                          <PraxisBadge label={t('views.trash.folderBadge')} variant="info" />
                        </div>
                        <div {...stylex.props(sharedStyles.rowCompact)}>
                          <PraxisSelect
                            size="sm"
                            ariaLabel={`Policy for folder ${folder.name}`}
                            value={folder.deletion_policy || col.policy}
                            options={ALL_POLICY_OPTIONS}
                            onChange={(p) =>
                              void setTrashPolicy([], [folder.id], p as TrashPolicy)
                            }
                          />
                          <PraxisButton
                            label={t('common.restore')}
                            variant="ghost"
                            onClick={() => beginRestore([], [folder.id])}
                          />
                          <PraxisIconButton
                            size="sm"
                            variant="ghost"
                            icon={<Flame size={12} />}
                            ariaLabel={`Incinerate folder ${folder.name}`}
                            onClick={() => void purgeFromTrash([], [folder.id])}
                          />
                        </div>
                      </div>
                    );
                  }
                  const entry = row.entry;
                  const sel = entrySet.has(entry.id);
                  return (
                    <div
                      key={`e-${entry.id}`}
                      draggable={htmlDragEnabled}
                      style={{ marginLeft: row.depth * 14 }}
                      onPointerDown={(e) => {
                        if ((e.target as HTMLElement).closest('button,select,input,[role="combobox"],[role="listbox"]')) {
                          return;
                        }
                        startPointerDrag(e, buildPointerTrashPayload({ kind: 'entry', id: String(entry.id) }));
                      }}
                      onDragStart={(e) =>
                        e.dataTransfer.setData(
                          'application/x-vvault-trash',
                          buildDragPayload({ kind: 'entry', id: String(entry.id) }),
                        )
                      }
                      onClick={(e) => toggleEntry(entry.id, e)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setCtxMenu({ x: e.clientX, y: e.clientY, target: { kind: 'entry', item: entry } });
                      }}
                      {...stylex.props(styles.itemCard, sel && styles.itemSelected)}
                    >
                      <div {...stylex.props(sharedStyles.rowBetween)}>
                        <PraxisText size="sm" weight="semibold" maxLines={1}>
                          {entry.title}
                        </PraxisText>
                        <PraxisBadge label={entry.ext.toUpperCase()} variant="neutral" />
                      </div>
                      <div {...stylex.props(styles.preview)}>
                        <TrashEntryPreview entry={entry} />
                      </div>
                      {entry.links.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {entry.links.slice(0, 2).map((url) => (
                            <span
                              key={url}
                              title={url}
                              style={{
                                fontSize: 10,
                                color: praxisVars.textMuted,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                maxWidth: '100%',
                              }}
                            >
                              {url.replace(/^https?:\/\//i, '')}
                            </span>
                          ))}
                        </div>
                      )}
                      <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                        #{entry.id} · Policy: {entry.deletion_policy ?? col.policy}
                      </PraxisText>
                      <div {...stylex.props(sharedStyles.rowCompact)}>
                        <PraxisSelect
                          size="sm"
                          ariaLabel={`Policy for ${entry.title}`}
                          value={normalizePolicy(entry.deletion_policy)}
                          options={ALL_POLICY_OPTIONS}
                          onChange={(p) =>
                            void setTrashPolicy([entry.id], [], p as TrashPolicy)
                          }
                        />
                        <PraxisButton
                          label="Restore"
                          variant="ghost"
                          onClick={() => beginRestore([entry.id], [])}
                        />
                      </div>
                    </div>
                  );
                })}

                {colEntries.length === 0 && colFolders.length === 0 && (
                  <PraxisText size="xs" color="secondary">
                    Empty column
                  </PraxisText>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <VaultContextMenu
        open={Boolean(ctxMenu)}
        x={ctxMenu?.x ?? 0}
        y={ctxMenu?.y ?? 0}
        onClose={() => setCtxMenu(null)}
        quickActions={ctxQuickActions}
        items={ctxMenuItems}
      />

      <StudioDialog
        isOpen={Boolean(restorePrompt)}
        onOpenChange={(next) => {
          if (!next) setRestorePrompt(null);
        }}
        title="Restore Folders"
        subtitle="Choose whether linked trashed entries should return with the folder tree."
        width="min(460px, 92vw)"
        footer={
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisButton label="Cancel" variant="ghost" onClick={() => setRestorePrompt(null)} />
            <PraxisButton
              label="Folder Only"
              variant="secondary"
              onClick={() => {
                const prompt = restorePrompt;
                setRestorePrompt(null);
                if (prompt) {
                  void restoreFromTrash(prompt.entryIds, prompt.folderIds, false);
                }
              }}
            />
            <PraxisButton
              label="Folder + Contents"
              variant="primary"
              onClick={() => {
                const prompt = restorePrompt;
                setRestorePrompt(null);
                if (prompt) {
                  triggerSoulRelease(prompt.entryIds);
                  void restoreFromTrash(prompt.entryIds, prompt.folderIds, true);
                }
              }}
            />
          </div>
        }
      >
        <PraxisText size="xs" color="secondary">
          Folders are restored first. &quot;Folder Only&quot; leaves linked entries in Trash for a
          later decision; &quot;Folder + Contents&quot; also restores those entries.
        </PraxisText>
      </StudioDialog>
    </div>
  );
};
