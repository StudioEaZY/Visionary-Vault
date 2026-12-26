import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  CheckSquare,
  CloudOff,
  Copy,
  EyeOff,
  FileQuestion,
  FileSearch,
  FolderInput,
  FolderSearch,
  Link2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisSegmented,
  PraxisSelect,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  canShowContextualConsent,
  ContextualConsentModal,
} from '../components/ContextualConsentModal';
import { StudioDialog } from '../components/StudioDialog';
import { copyText } from '../clipboard/clipboardActions';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';
import { vaultTransport, type RelinkItemDto } from '../transport';

type FilterChip = 'all' | 'auto' | 'ambiguous' | 'unmatched' | 'cloud' | 'shadow' | 'ignored';
type GroupMode = 'none' | 'root' | 'folder' | 'status';

function matchesIgnorePattern(filename: string, patterns: string[]): boolean {
  const lower = filename.toLowerCase();
  return patterns.some((raw) => {
    const pat = raw.trim().toLowerCase();
    if (!pat) return false;
    if (pat.startsWith('*.')) return lower.endsWith(pat.slice(1));
    return lower === pat || lower.includes(pat);
  });
}

interface DryRunPreview {
  matched_count: number;
  found_on_disk_count: number;
  missing_on_disk_count: number;
  sample: Array<{
    entry_id: number;
    filename: string;
    target_path: string;
    exists: boolean;
  }>;
}

function classifyItem(item: RelinkItemDto): 'auto' | 'ambiguous' | 'unmatched' {
  if (item.candidates.length === 1 && item.candidates[0]?.confidence === 'exact_blake3') {
    return 'auto';
  }
  if (item.candidates.length > 0) {
    return 'ambiguous';
  }
  return 'unmatched';
}

function isTauriHost(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function formatMissingSince(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '12px',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  headerRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  kpiStrip: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
    gap: '8px',
  },
  kpiCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    cursor: 'pointer',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: praxisVars.radiusInner,
    padding: '8px 10px',
    backgroundColor: praxisVars.surfaceInset,
    ':hover': {
      borderColor: praxisVars.borderStrong,
    },
  },
  kpiCardActive: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
  },
  kpiValue: {
    fontSize: '18px',
    fontWeight: 700,
    fontVariantNumeric: 'tabular-nums',
    lineHeight: 1.15,
  },
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  chipsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '4px 9px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textSecondary,
    fontSize: '11.5px',
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    ':hover': {
      color: praxisVars.textPrimary,
      borderColor: praxisVars.borderStrong,
    },
  },
  chipActive: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
    fontWeight: 600,
  },
  batchBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
    padding: '8px 10px',
    borderRadius: praxisVars.radiusInner,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceElevated,
  },
  listScroll: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    paddingRight: '4px',
  },
  groupSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  groupHeading: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    paddingTop: '4px',
  },
  itemRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    borderRadius: praxisVars.radiusInner,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    padding: '9px 10px',
    cursor: 'pointer',
    ':hover': {
      borderColor: praxisVars.borderStrong,
    },
  },
  itemRowSelected: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
  },
  itemTop: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
  },
  thumbBox: {
    width: '48px',
    height: '48px',
    flexShrink: 0,
    borderRadius: '6px',
    overflow: 'hidden',
    backgroundColor: praxisVars.surfaceElevated,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: praxisVars.textMuted,
  },
  thumbImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  },
  itemBody: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  },
  metaLine: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  pathText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  actionsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
    flexShrink: 0,
  },
  candBox: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceElevated,
    flexWrap: 'wrap',
  },
  emptyCenter: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    textAlign: 'center',
    padding: '28px',
  },
  modalCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  sampleList: {
    maxHeight: '180px',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  sampleRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '4px 6px',
    borderRadius: '5px',
    backgroundColor: praxisVars.surfaceInset,
  },
});

const ThumbPreview: React.FC<{ item: RelinkItemDto }> = ({ item }) => {
  const [failed, setFailed] = useState(false);
  const src = useMemo(
    () => vaultTransport.resolveThumbUrl(item.entry_id, item.thumb_key),
    [item.entry_id, item.thumb_key],
  );
  if (failed || item.link_status === 'cloud_offline') {
    return (
      <div {...stylex.props(styles.thumbBox)}>
        {item.link_status === 'cloud_offline' ? (
          <CloudOff size={18} />
        ) : (
          <FileQuestion size={18} />
        )}
      </div>
    );
  }
  return (
    <div {...stylex.props(styles.thumbBox)}>
      <img
        src={src}
        alt={item.filename}
        {...stylex.props(styles.thumbImg)}
        onError={() => setFailed(true)}
        loading="lazy"
      />
    </div>
  );
};

export const RelinkWorkbenchView: React.FC = () => {
  const relinkQueue = useVaultStore((s) => s.relinkQueue);
  const roots = useVaultStore((s) => s.roots);
  const runDotOp = useVaultStore((s) => s.runDotOp);
  const refreshSidebarData = useVaultStore((s) => s.refreshSidebarData);
  const fetchWindow = useVaultStore((s) => s.fetchWindow);
  const addToast = useVaultStore((s) => s.addToast);

  const [filterChip, setFilterChip] = useState<FilterChip>('all');
  const [groupMode, setGroupMode] = useState<GroupMode>('none');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const lastClickedRef = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);

  // Prefix remap modal
  const [remapOpen, setRemapOpen] = useState(false);
  const [oldPrefix, setOldPrefix] = useState('');
  const [newPrefix, setNewPrefix] = useState('');
  const [dryRun, setDryRun] = useState<DryRunPreview | null>(null);
  const [remapBusy, setRemapBusy] = useState(false);

  // Manual path fallback modal (for non-Tauri web preview)
  const [manualTarget, setManualTarget] = useState<RelinkItemDto | null>(null);
  const [manualPath, setManualPath] = useState('');

  // Purge/Trash confirm dialog
  const [confirmMode, setConfirmMode] = useState<{
    mode: 'trash' | 'purge';
    ids: number[];
  } | null>(null);

  // Per-vault relink ignore patterns + local-first contextual consent prompt
  const [ignorePatterns, setIgnorePatterns] = useState<string[]>([]);
  const [consentPayload, setConsentPayload] = useState<{
    pattern: string;
    ext: string;
    action: string;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    void vaultTransport
      .query<Record<string, unknown>>('vault.settings', {})
      .then((res) => {
        if (!alive) return;
        const raw = res?.relink_ignore_patterns;
        if (Array.isArray(raw)) {
          setIgnorePatterns(raw.filter((v): v is string => typeof v === 'string'));
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const saveIgnorePatterns = useCallback(
    async (next: string[]) => {
      setIgnorePatterns(next);
      try {
        await vaultTransport.dispatch('settings.set', {
          key: 'relink_ignore_patterns',
          value: next,
        });
      } catch (err) {
        addToast(`Failed to save ignore patterns: ${String(err)}`, 'error');
      }
    },
    [addToast],
  );

  const handleIgnoreItems = useCallback(
    async (items: RelinkItemDto[]) => {
      if (items.length === 0) return;
      const additions = Array.from(
        new Set(items.map((it) => it.filename.trim().toLowerCase()).filter(Boolean)),
      );
      const merged = Array.from(new Set([...ignorePatterns, ...additions]));
      await saveIgnorePatterns(merged);
      setSelectedIds(new Set());
      addToast(`Ignored ${additions.length} pattern(s) in Relink`, 'info');
      const firstExt = (items[0].ext || '').toLowerCase() || 'unknown';
      const firstName = items[0].filename.toLowerCase();
      const generalized = firstName.startsWith('config.') ? 'config.*' : `*.${firstExt}`;
      if (canShowContextualConsent('relink_ignore')) {
        setConsentPayload({
          pattern: generalized,
          ext: firstExt,
          action: 'ignore',
        });
      }
    },
    [ignorePatterns, saveIgnorePatterns, addToast],
  );

  const reloadAll = useCallback(async () => {
    await Promise.all([refreshSidebarData(), fetchWindow(0, true)]);
  }, [refreshSidebarData, fetchWindow]);

  // Derived summary metrics
  const counts = useMemo(() => {
    let auto = 0;
    let ambiguous = 0;
    let unmatched = 0;
    let cloud = 0;
    let shadow = 0;
    let ignored = 0;
    let activeTotal = 0;
    for (const item of relinkQueue) {
      if (matchesIgnorePattern(item.filename, ignorePatterns)) {
        ignored += 1;
        continue;
      }
      activeTotal += 1;
      if (item.link_status === 'cloud_offline') cloud += 1;
      if (item.shadow_mode && item.shadow_mode !== 'none') shadow += 1;
      const cls = classifyItem(item);
      if (cls === 'auto') auto += 1;
      else if (cls === 'ambiguous') ambiguous += 1;
      else unmatched += 1;
    }
    return { total: activeTotal, auto, ambiguous, unmatched, cloud, shadow, ignored };
  }, [relinkQueue, ignorePatterns]);

  // Suggest common old prefixes from roots & last_known_abs_path
  const prefixOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of relinkQueue) {
      const full = (item.last_known_abs_path || '').replace(/\\/g, '/');
      if (!full) continue;
      const idx = full.lastIndexOf('/');
      if (idx > 2) {
        const dir = full.slice(0, idx);
        map.set(dir, (map.get(dir) ?? 0) + 1);
      }
    }
    for (const r of roots) {
      const p = r.abs_path.replace(/\\/g, '/').replace(/\/+$/, '');
      if (p) map.set(p, map.get(p) ?? 0);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([dir, n]) => ({
        value: dir,
        label: n > 0 ? `${dir} (${n})` : dir,
      }));
  }, [relinkQueue, roots]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return relinkQueue.filter((item) => {
      const isIgnored = matchesIgnorePattern(item.filename, ignorePatterns);
      if (filterChip === 'ignored') {
        if (!isIgnored) return false;
      } else if (isIgnored) {
        return false;
      }
      if (filterChip === 'auto' && classifyItem(item) !== 'auto') return false;
      if (filterChip === 'ambiguous' && classifyItem(item) !== 'ambiguous') return false;
      if (filterChip === 'unmatched' && classifyItem(item) !== 'unmatched') return false;
      if (filterChip === 'cloud' && item.link_status !== 'cloud_offline') return false;
      if (filterChip === 'shadow' && (!item.shadow_mode || item.shadow_mode === 'none')) return false;
      if (!q) return true;
      return (
        item.filename.toLowerCase().includes(q) ||
        (item.rel_path ?? '').toLowerCase().includes(q) ||
        (item.last_known_abs_path ?? '').toLowerCase().includes(q) ||
        (item.root_label ?? '').toLowerCase().includes(q) ||
        (item.folder_names ?? []).some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [relinkQueue, filterChip, search, ignorePatterns]);

  const groupedItems = useMemo(() => {
    if (groupMode === 'none') {
      return [['', filteredItems] as [string, RelinkItemDto[]]];
    }
    const buckets = new Map<string, RelinkItemDto[]>();
    for (const item of filteredItems) {
      let key = 'Other';
      if (groupMode === 'root') key = item.root_label || 'Detached Root';
      else if (groupMode === 'folder') key = item.folder_names?.[0] || 'Uncategorized';
      else if (groupMode === 'status') {
        const cls = classifyItem(item);
        if (item.link_status === 'cloud_offline') key = 'Cloud Offline';
        else if (cls === 'auto') key = 'Exact Match Ready';
        else if (cls === 'ambiguous') key = 'Needs Review';
        else key = 'Unmatched';
      }
      const list = buckets.get(key) ?? [];
      list.push(item);
      buckets.set(key, list);
    }
    return Array.from(buckets.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredItems, groupMode]);

  // Clear stale selected IDs when queue refreshes
  useEffect(() => {
    const valid = new Set(relinkQueue.map((i) => i.entry_id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [relinkQueue]);

  const handleRowClick = useCallback(
    (entryId: number, e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest('button, input, a')) return;
      const order = filteredItems.map((i) => i.entry_id);
      if (e.shiftKey && lastClickedRef.current !== null) {
        const a = order.indexOf(lastClickedRef.current);
        const b = order.indexOf(entryId);
        if (a !== -1 && b !== -1) {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          setSelectedIds((prev) => {
            const next = e.ctrlKey || e.metaKey ? new Set(prev) : new Set<number>();
            for (let i = lo; i <= hi; i += 1) next.add(order[i]);
            return next;
          });
          return;
        }
      }
      if (e.ctrlKey || e.metaKey) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(entryId)) next.delete(entryId);
          else next.add(entryId);
          return next;
        });
        lastClickedRef.current = entryId;
        return;
      }
      setSelectedIds(new Set([entryId]));
      lastClickedRef.current = entryId;
    },
    [filteredItems],
  );

  const toggleSelect = (entryId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
    lastClickedRef.current = entryId;
  };

  const handleAutoRelink = async (targetIds: number[]) => {
    setBusy(true);
    try {
      const res = await vaultTransport.dispatch<{
        relinked_count: number;
        merged_count: number;
        ambiguous_count: number;
        skipped_count: number;
      }>('root.relink_auto_batch', targetIds.length > 0 ? { entry_ids: targetIds } : {});
      const p = res.payload;
      addToast(
        `Relinked ${p.relinked_count} (${p.merged_count} merged, ${p.ambiguous_count} ambiguous, ${p.skipped_count} unmatched)`,
        p.relinked_count > 0 ? 'success' : 'info',
      );
      await reloadAll();
    } catch (err) {
      addToast(`Auto-relink failed: ${String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLocateSingleFile = async (item: RelinkItemDto) => {
    if (!isTauriHost()) {
      setManualTarget(item);
      setManualPath(item.last_known_abs_path ?? '');
      return;
    }
    try {
      const picked = await openDialog({
        directory: false,
        multiple: false,
        title: `Locate ${item.filename}`,
      });
      if (typeof picked !== 'string' || !picked) return;
      setBusy(true);
      await vaultTransport.dispatch('root.relink_manual_file', {
        entry_id: item.entry_id,
        abs_path: picked,
      });
      addToast(`Relinked ${item.filename}`, 'success');
      await reloadAll();
    } catch (err) {
      addToast(`Locate file failed: ${String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyManualPath = async () => {
    if (!manualTarget || !manualPath.trim()) return;
    setBusy(true);
    try {
      await vaultTransport.dispatch('root.relink_manual_file', {
        entry_id: manualTarget.entry_id,
        abs_path: manualPath.trim(),
      });
      addToast(`Relinked ${manualTarget.filename}`, 'success');
      setManualTarget(null);
      setManualPath('');
      await reloadAll();
    } catch (err) {
      addToast(`Manual relink failed: ${String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenRemap = () => {
    if (!oldPrefix && prefixOptions.length > 0) {
      setOldPrefix(prefixOptions[0].value);
    }
    setDryRun(null);
    setRemapOpen(true);
  };

  const runDryRunRemap = async (oldP: string, newP: string) => {
    if (!oldP.trim() || !newP.trim()) {
      setDryRun(null);
      return;
    }
    setRemapBusy(true);
    try {
      const ids = Array.from(selectedIds);
      const res = await vaultTransport.dispatch<DryRunPreview>('root.relink_remap_prefix', {
        old_prefix: oldP.trim(),
        new_prefix: newP.trim(),
        entry_ids: ids,
        dry_run: true,
      });
      setDryRun(res.payload);
    } catch (err) {
      setDryRun(null);
      addToast(`Preview failed: ${String(err)}`, 'error');
    } finally {
      setRemapBusy(false);
    }
  };

  const handleApplyRemap = async () => {
    if (!oldPrefix.trim() || !newPrefix.trim()) return;
    setRemapBusy(true);
    try {
      const ids = Array.from(selectedIds);
      const res = await vaultTransport.dispatch<{
        relinked_count: number;
        merged_count: number;
        not_found_count: number;
        failed_count: number;
      }>('root.relink_remap_prefix', {
        old_prefix: oldPrefix.trim(),
        new_prefix: newPrefix.trim(),
        entry_ids: ids,
        dry_run: false,
      });
      const p = res.payload;
      addToast(
        `Remapped ${p.relinked_count} (${p.merged_count} merged, ${p.not_found_count} missing at destination)`,
        p.relinked_count > 0 ? 'success' : 'info',
      );
      setRemapOpen(false);
      setDryRun(null);
      await reloadAll();
    } catch (err) {
      addToast(`Prefix remap failed: ${String(err)}`, 'error');
    } finally {
      setRemapBusy(false);
    }
  };

  const handleRescan = async () => {
    setBusy(true);
    try {
      await runDotOp('root.scan', {});
      await reloadAll();
      addToast('Rescanned attached roots', 'success');
    } catch (err) {
      addToast(`Rescan failed: ${String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const executePurgeConfirm = async () => {
    if (!confirmMode) return;
    const { mode, ids } = confirmMode;
    setConfirmMode(null);
    setBusy(true);
    try {
      const res = await vaultTransport.dispatch<{ affected_count: number }>(
        'root.relink_purge_missing',
        { entry_ids: ids, mode },
      );
      addToast(
        mode === 'trash'
          ? `Moved ${res.payload.affected_count} missing items to Trash`
          : `Purged metadata for ${res.payload.affected_count} missing items`,
        'success',
      );
      setSelectedIds(new Set());
      await reloadAll();
    } catch (err) {
      addToast(`Action failed: ${String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const selectedArray = Array.from(selectedIds);
  const selectedAutoCount = useMemo(
    () =>
      relinkQueue.filter((i) => selectedIds.has(i.entry_id) && classifyItem(i) === 'auto').length,
    [relinkQueue, selectedIds],
  );

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.headerRow)}>
        <div>
          <PraxisHeading level={5}>Missing & Relink Workbench</PraxisHeading>
          <PraxisText size="xs" color="secondary">
            Resolve moved, renamed, or offline files individually or in batches without touching original folders.
          </PraxisText>
        </div>
        <div {...stylex.props(styles.actionsRow)}>
          <PraxisButton
            label="Rescan Roots"
            variant="secondary"
            icon={<RefreshCw size={13} />}
            isDisabled={busy}
            onClick={() => void handleRescan()}
          />
          <PraxisButton
            label="Locate Moved Folder..."
            variant="secondary"
            icon={<FolderSearch size={13} />}
            isDisabled={busy || counts.total === 0}
            onClick={handleOpenRemap}
          />
          <PraxisButton
            label={`Auto-Relink All Exact (${counts.auto})`}
            variant="primary"
            icon={<Link2 size={13} />}
            isDisabled={busy || counts.auto === 0}
            onClick={() => void handleAutoRelink([])}
          />
        </div>
      </div>

      {/* KPI Strip */}
      <div {...stylex.props(styles.kpiStrip)}>
        {(
          [
            ['all', 'Total Missing', counts.total, praxisVars.textPrimary],
            ['auto', 'Auto-Matchable', counts.auto, '#22c55e'],
            ['ambiguous', 'Needs Review', counts.ambiguous, '#f59e0b'],
            ['unmatched', 'Unmatched', counts.unmatched, '#ef4444'],
            ['cloud', 'Cloud Offline', counts.cloud, '#38bdf8'],
          ] as Array<[FilterChip, string, number, string]>
        ).map(([key, label, value, color]) => (
          <div
            key={key}
            role="button"
            tabIndex={0}
            onClick={() => setFilterChip(key)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') setFilterChip(key);
            }}
            {...stylex.props(styles.kpiCard, filterChip === key && styles.kpiCardActive)}
          >
            <PraxisText size="xs" color="secondary">
              {label}
            </PraxisText>
            <span {...stylex.props(styles.kpiValue)} style={{ color }}>
              {value}
            </span>
          </div>
        ))}
      </div>

      {/* Filter & Group Toolbar */}
      <div {...stylex.props(styles.toolbar)}>
        <div {...stylex.props(styles.chipsRow)}>
          {(
            [
              ['all', `All (${counts.total})`],
              ['auto', `Exact (${counts.auto})`],
              ['ambiguous', `Review (${counts.ambiguous})`],
              ['unmatched', `Unmatched (${counts.unmatched})`],
              ['cloud', `Cloud (${counts.cloud})`],
              ['shadow', `Shadow (${counts.shadow})`],
              ['ignored', `Ignored (${counts.ignored})`],
            ] as Array<[FilterChip, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterChip(key)}
              {...stylex.props(styles.chip, filterChip === key && styles.chipActive)}
            >
              {label}
            </button>
          ))}
        </div>

        <div {...stylex.props(styles.actionsRow)}>
          <div style={{ width: '210px' }}>
            <PraxisTextInput
              placeholder="Filter filename, path, folder..."
              value={search}
              onChange={(val) => setSearch(val)}
            />
          </div>
          <PraxisSegmented
            value={groupMode}
            onChange={(v) => setGroupMode(v as GroupMode)}
            options={[
              { value: 'none', label: 'Flat' },
              { value: 'root', label: 'Root' },
              { value: 'folder', label: 'Folder' },
              { value: 'status', label: 'Status' },
            ]}
          />
        </div>
      </div>

      {/* Batch Action Bar */}
      {counts.total > 0 && (
        <div {...stylex.props(styles.batchBar)}>
          <div {...stylex.props(styles.actionsRow)}>
            <PraxisButton
              label={
                selectedArray.length === filteredItems.length && filteredItems.length > 0
                  ? 'Clear Selection'
                  : `Select All Visible (${filteredItems.length})`
              }
              variant="ghost"
                icon={<CheckSquare size={13} />}
              onClick={() => {
                if (selectedArray.length === filteredItems.length && filteredItems.length > 0) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(filteredItems.map((i) => i.entry_id)));
                }
              }}
            />
            {selectedArray.length > 0 && (
              <PraxisBadge label={`${selectedArray.length} selected`} variant="info" />
            )}
          </div>
          <div {...stylex.props(styles.actionsRow)}>
            {selectedArray.length > 0 && (
              <>
                <PraxisButton
                  label={`Relink Selected Exact (${selectedAutoCount})`}
                  variant="secondary"
                        icon={<Link2 size={12} />}
                  isDisabled={busy || selectedAutoCount === 0}
                  onClick={() => void handleAutoRelink(selectedArray)}
                />
                <PraxisButton
                  label="Ignore Selected"
                  variant="ghost"
                  icon={<EyeOff size={12} />}
                  isDisabled={busy}
                  onClick={() =>
                    void handleIgnoreItems(
                      relinkQueue.filter((i) => selectedIds.has(i.entry_id)),
                    )
                  }
                />
                <PraxisButton
                  label="Trash Selected"
                  variant="secondary"
                        icon={<Trash2 size={12} />}
                  isDisabled={busy}
                  onClick={() => setConfirmMode({ mode: 'trash', ids: selectedArray })}
                />
                <PraxisButton
                  label="Purge Metadata"
                  variant="ghost"
                        icon={<X size={12} />}
                  isDisabled={busy}
                  onClick={() => setConfirmMode({ mode: 'purge', ids: selectedArray })}
                />
              </>
            )}
            {selectedArray.length === 0 && (
              <PraxisButton
                label={`Trash All Missing (${counts.total})`}
                variant="ghost"
                    icon={<Trash2 size={12} />}
                isDisabled={busy}
                onClick={() =>
                  setConfirmMode({
                    mode: 'trash',
                    ids: relinkQueue.map((i) => i.entry_id),
                  })
                }
              />
            )}
          </div>
        </div>
      )}

      {/* List */}
      {counts.total === 0 ? (
        <div {...stylex.props(styles.emptyCenter)}>
          <ShieldCheck size={34} color="#22c55e" />
          <PraxisHeading level={5}>All Physical Links Verified</PraxisHeading>
          <PraxisText size="sm" color="secondary">
            No missing, moved, or offline files need relinking right now.
          </PraxisText>
        </div>
      ) : filteredItems.length === 0 ? (
        <div {...stylex.props(styles.emptyCenter)}>
          <PraxisHeading level={5}>No items match the current filter</PraxisHeading>
          <PraxisButton
            label="Reset Filter"
            variant="secondary"
            onClick={() => {
              setFilterChip('all');
              setSearch('');
            }}
          />
        </div>
      ) : (
        <div {...stylex.props(styles.listScroll)} data-vvault-scroll="true">
          {groupedItems.map(([groupLabel, items]) => (
            <div key={groupLabel || '__flat__'} {...stylex.props(styles.groupSection)}>
              {groupLabel && (
                <div {...stylex.props(styles.groupHeading)}>
                  <PraxisText size="xs" weight="semibold" color="secondary">
                    {groupLabel}
                  </PraxisText>
                  <PraxisBadge label={`${items.length}`} variant="neutral" />
                </div>
              )}
              {items.map((item) => {
                const isSelected = selectedIds.has(item.entry_id);
                const cls = classifyItem(item);
                const missingDate = formatMissingSince(item.original_missing_since);
                return (
                  <div
                    key={item.entry_id}
                    onClick={(e) => handleRowClick(item.entry_id, e)}
                    {...stylex.props(styles.itemRow, isSelected && styles.itemRowSelected)}
                  >
                    <div {...stylex.props(styles.itemTop)}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(item.entry_id)}
                        aria-label={`Select ${item.filename}`}
                        style={{ marginTop: '4px', cursor: 'pointer' }}
                      />
                      <ThumbPreview item={item} />
                      <div {...stylex.props(styles.itemBody)}>
                        <div {...stylex.props(styles.metaLine)}>
                          <PraxisText size="sm" weight="semibold">
                            {item.filename}
                          </PraxisText>
                          {item.ext && (
                            <PraxisBadge label={item.ext.toUpperCase()} variant="neutral" />
                          )}
                          <PraxisBadge
                            label={item.link_status === 'cloud_offline' ? 'Cloud Offline' : item.link_status}
                            variant={item.link_status === 'cloud_offline' ? 'info' : 'warning'}
                          />
                          {cls === 'auto' && (
                            <PraxisBadge label="Exact BLAKE3" variant="success" />
                          )}
                          {cls === 'ambiguous' && (
                            <PraxisBadge
                              label={`${item.candidates.length} Candidates`}
                              variant="warning"
                            />
                          )}
                          {item.shadow_mode && item.shadow_mode !== 'none' && (
                            <PraxisBadge label="Shadow Copy" variant="info" />
                          )}
                        </div>
                        <div {...stylex.props(styles.pathText)}>
                          <PraxisText type="code" size="xs" color="secondary">
                            {item.last_known_abs_path || item.rel_path || 'Unknown path'}
                          </PraxisText>
                        </div>
                        <div {...stylex.props(styles.metaLine)}>
                          <PraxisText size="xs" color="muted">
                            {formatBytes(item.size_bytes)}
                          </PraxisText>
                          {item.root_label && (
                            <PraxisText size="xs" color="muted">
                              Root: {item.root_label}
                            </PraxisText>
                          )}
                          {missingDate && (
                            <PraxisText size="xs" color="muted">
                              Missing since {missingDate}
                            </PraxisText>
                          )}
                          {(item.folder_names ?? []).slice(0, 3).map((fn) => (
                            <PraxisBadge key={fn} label={fn} variant="neutral" />
                          ))}
                        </div>
                      </div>
                      <div {...stylex.props(styles.actionsRow)}>
                        <PraxisButton
                          label="Locate File..."
                          variant="secondary"
                                        icon={<FileSearch size={12} />}
                          isDisabled={busy}
                          onClick={() => void handleLocateSingleFile(item)}
                        />
                        <PraxisButton
                          label="Copy Path"
                          variant="ghost"
                                        icon={<Copy size={12} />}
                          onClick={() => {
                            const txt = item.last_known_abs_path || item.rel_path || item.filename;
                            void copyText(txt).then(() => addToast('Path copied', 'info'));
                          }}
                        />
                        {filterChip === 'ignored' ? (
                          <PraxisButton
                            label="Unignore"
                            variant="ghost"
                            icon={<RefreshCw size={12} />}
                            onClick={() => {
                              const next = ignorePatterns.filter(
                                (p) => !matchesIgnorePattern(item.filename, [p]),
                              );
                              void saveIgnorePatterns(next);
                              addToast(`Restored ${item.filename} to Relink queue`, 'info');
                            }}
                          />
                        ) : (
                          <PraxisButton
                            label="Ignore"
                            variant="ghost"
                            icon={<EyeOff size={12} />}
                            onClick={() => void handleIgnoreItems([item])}
                          />
                        )}
                        <PraxisButton
                          label="Trash"
                          variant="ghost"
                                        icon={<Trash2 size={12} />}
                          isDisabled={busy}
                          onClick={() => setConfirmMode({ mode: 'trash', ids: [item.entry_id] })}
                        />
                      </div>
                    </div>

                    {item.candidates.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '24px' }}>
                        {item.candidates.map((cand) => (
                          <div key={cand.entry_id} {...stylex.props(styles.candBox)}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                              <div {...stylex.props(styles.metaLine)}>
                                <PraxisBadge
                                  label={
                                    cand.confidence === 'exact_blake3'
                                      ? 'Exact BLAKE3'
                                      : cand.confidence === 'name_size'
                                        ? 'Name + Size'
                                        : 'Hash Match'
                                  }
                                  variant={cand.confidence === 'exact_blake3' ? 'success' : 'warning'}
                                />
                                {cand.root_label && (
                                  <PraxisText size="xs" weight="semibold">
                                    {cand.root_label}
                                  </PraxisText>
                                )}
                              </div>
                              <PraxisText type="code" size="xs" color="secondary">
                                {cand.rel_path}
                              </PraxisText>
                            </div>
                            <PraxisButton
                              label="Relink Here"
                              variant={cand.confidence === 'exact_blake3' ? 'primary' : 'secondary'}
                                                icon={<Link2 size={12} />}
                              isDisabled={busy}
                              onClick={() => {
                                if (cand.root_id === null || !cand.rel_path) return;
                                setBusy(true);
                                void vaultTransport
                                  .dispatch('root.relink_apply', {
                                    entry_id: item.entry_id,
                                    new_root_id: cand.root_id,
                                    new_rel_path: cand.rel_path,
                                  })
                                  .then(async () => {
                                    addToast(`Relinked ${item.filename}`, 'success');
                                    await reloadAll();
                                  })
                                  .catch((err) => addToast(`Relink failed: ${String(err)}`, 'error'))
                                  .finally(() => setBusy(false));
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* Locate Moved Folder (Prefix Remap) Dialog */}
      {remapOpen && (
        <StudioDialog
          isOpen={true}
          onOpenChange={(open) => {
            if (!open) setRemapOpen(false);
          }}
          title="Locate Moved Folder"
          subtitle="Remap a batch of missing files from an old directory prefix to a new location on disk."
          width="min(560px, 94vw)"
          footer={
            <>
              <PraxisButton label="Cancel" variant="ghost" onClick={() => setRemapOpen(false)} />
              <PraxisButton
                label="Preview Matches"
                variant="secondary"
                isDisabled={remapBusy || !oldPrefix.trim() || !newPrefix.trim()}
                onClick={() => void runDryRunRemap(oldPrefix, newPrefix)}
              />
              <PraxisButton
                label={
                  dryRun
                    ? `Apply Remap (${dryRun.found_on_disk_count} found)`
                    : 'Apply Remap'
                }
                variant="primary"
                icon={<FolderInput size={13} />}
                isDisabled={
                  remapBusy ||
                  !oldPrefix.trim() ||
                  !newPrefix.trim() ||
                  (dryRun !== null && dryRun.found_on_disk_count === 0)
                }
                onClick={() => void handleApplyRemap()}
              />
            </>
          }
        >
          <div {...stylex.props(styles.modalCol)}>
            {prefixOptions.length > 0 && (
              <div>
                <PraxisText size="xs" color="secondary">
                  Pick a detected old folder prefix
                </PraxisText>
                <PraxisSelect
                  value={oldPrefix}
                  onChange={(v) => {
                    setOldPrefix(v);
                    setDryRun(null);
                  }}
                  options={prefixOptions}
                />
              </div>
            )}
            <div>
              <PraxisText size="xs" color="secondary">
                Old folder prefix
              </PraxisText>
              <PraxisTextInput
                placeholder="C:/Old/Location"
                value={oldPrefix}
                onChange={(v) => {
                  setOldPrefix(v);
                  setDryRun(null);
                }}
              />
            </div>
            <div>
              <PraxisText size="xs" color="secondary">
                New folder location
              </PraxisText>
              <div style={{ display: 'flex', gap: '6px' }}>
                <div style={{ flex: 1 }}>
                  <PraxisTextInput
                    placeholder="D:/New/Location"
                    value={newPrefix}
                    onChange={(v) => {
                      setNewPrefix(v);
                      setDryRun(null);
                    }}
                  />
                </div>
                <PraxisButton
                  label="Browse..."
                  variant="secondary"
                  icon={<FolderSearch size={13} />}
                  onClick={() => {
                    void vaultTransport.pickDirectory('Select New Folder Location').then((dir) => {
                      if (dir) {
                        setNewPrefix(dir);
                        void runDryRunRemap(oldPrefix, dir);
                      }
                    });
                  }}
                />
              </div>
            </div>

            {dryRun && (
              <PraxisSurface variant="panel" padding="sm">
                <div {...stylex.props(styles.modalCol)}>
                  <div {...stylex.props(sharedStyles.rowBetween)}>
                    <PraxisText size="xs" weight="semibold">
                      Dry-Run Preview
                    </PraxisText>
                    <div {...stylex.props(styles.actionsRow)}>
                      <PraxisBadge label={`${dryRun.matched_count} matched`} variant="neutral" />
                      <PraxisBadge label={`${dryRun.found_on_disk_count} found`} variant="success" />
                      {dryRun.missing_on_disk_count > 0 && (
                        <PraxisBadge
                          label={`${dryRun.missing_on_disk_count} not found`}
                          variant="warning"
                        />
                      )}
                    </div>
                  </div>
                  {dryRun.sample.length > 0 && (
                    <div {...stylex.props(styles.sampleList)}>
                      {dryRun.sample.map((s) => (
                        <div key={s.entry_id} {...stylex.props(styles.sampleRow)}>
                          <PraxisText type="code" size="xs" color="secondary">
                            {s.filename}
                          </PraxisText>
                          <PraxisBadge
                            label={s.exists ? 'Found' : 'Missing'}
                            variant={s.exists ? 'success' : 'warning'}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </PraxisSurface>
            )}
          </div>
        </StudioDialog>
      )}

      {/* Non-Tauri Manual Path Fallback */}
      {manualTarget && (
        <StudioDialog
          isOpen={true}
          onOpenChange={(open) => {
            if (!open) setManualTarget(null);
          }}
          title={`Locate ${manualTarget.filename}`}
          subtitle="Enter the absolute file path where this asset now lives on disk."
          width="min(500px, 92vw)"
          footer={
            <>
              <PraxisButton label="Cancel" variant="ghost" onClick={() => setManualTarget(null)} />
              <PraxisButton
                label="Relink File"
                variant="primary"
                isDisabled={busy || !manualPath.trim()}
                onClick={() => void handleApplyManualPath()}
              />
            </>
          }
        >
          <PraxisTextInput
            placeholder="C:/Path/To/File.png"
            value={manualPath}
            onChange={(v) => setManualPath(v)}
          />
        </StudioDialog>
      )}

      {/* Trash / Purge Confirm Dialog */}
      {confirmMode && (
        <StudioDialog
          isOpen={true}
          onOpenChange={(open) => {
            if (!open) setConfirmMode(null);
          }}
          title={
            confirmMode.mode === 'trash'
              ? 'Move Missing Entries to Trash'
              : 'Purge Missing Metadata Rows'
          }
          subtitle={
            confirmMode.mode === 'trash'
              ? 'Entries move to Trash and their color palettes are saved to the Salvage Yard.'
              : 'Permanently removes these database rows only. Files on disk are never touched.'
          }
          width="min(460px, 92vw)"
          footer={
            <>
              <PraxisButton label="Cancel" variant="ghost" onClick={() => setConfirmMode(null)} />
              <PraxisButton
                label={
                  confirmMode.mode === 'trash'
                    ? `Trash ${confirmMode.ids.length} Items`
                    : `Purge ${confirmMode.ids.length} Rows`
                }
                variant="primary"
                icon={<Trash2 size={13} />}
                onClick={() => void executePurgeConfirm()}
              />
            </>
          }
        >
          <PraxisText size="sm" color="secondary">
            This affects {confirmMode.ids.length} missing{' '}
            {confirmMode.ids.length === 1 ? 'entry' : 'entries'}.
          </PraxisText>
        </StudioDialog>
      )}

      <ContextualConsentModal
        isOpen={consentPayload !== null}
        touchpointId="relink_ignore"
        title="Share Anonymized Ignore Pattern?"
        explanation="Help improve vVault's default auto-ignore list for missing files (like config.json). Nothing is sent automatically. Below is the exact JSON payload if you choose to share it."
        payload={consentPayload ?? { pattern: '*.json', ext: 'json', action: 'ignore' }}
        onDecision={(accepted) => {
          setConsentPayload(null);
          if (accepted) {
            addToast('Thank you! Pattern queued locally for review.', 'info');
          }
        }}
      />
    </div>
  );
};
