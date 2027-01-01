import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  FolderOpen,
  Lock,
  Plus,
  Search,
  StickyNote,
  Unlock,
} from 'lucide-react';
import { useVaultStore } from '../store/vaultStore';
import { vaultTransport, type EntryCardDto } from '../transport';
import { isRichThumbnailExt, RichFileThumbnail } from '../components/RichFileThumbnail';
import type { CanvasBoardState, CanvasBoardSummary } from './canvasTypes';

export interface CanvasDrawerProps {
  open: boolean;
  boards: CanvasBoardSummary[];
  activeBoardId: string | null;
  boardState: CanvasBoardState;
  selectedItemIds: string[];
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: () => void;
  onAddEntry: (entryId: number, card?: EntryCardDto) => void;
  onFocusLayer: (kind: 'item' | 'group' | 'note', id: string) => void;
  onMoveLayer: (kind: 'item' | 'group' | 'note', id: string, dir: 'up' | 'down') => void;
  onToggleLayerProp: (kind: 'item' | 'group' | 'note', id: string, prop: 'hidden' | 'locked') => void;
}

export const CanvasDrawer: React.FC<CanvasDrawerProps> = ({
  open,
  boards,
  activeBoardId,
  boardState,
  selectedItemIds,
  onCreateBoard,
  onAddEntry,
  onFocusLayer,
  onMoveLayer,
  onToggleLayerProp,
}) => {
  const [tab, setTab] = useState<'assets' | 'layers'>('assets');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EntryCardDto[]>([]);
  const [folderId, setFolderId] = useState<string>('');
  const folders = useVaultStore((s) => s.folders);
  const knownVaults = useVaultStore((s) => s.knownVaults);
  const vaultInfo = useVaultStore((s) => s.vaultInfo);
  const openVault = useVaultStore((s) => s.openVault);
  const refreshKnownVaults = useVaultStore((s) => s.refreshKnownVaults);

  useEffect(() => {
    if (!open || tab !== 'assets') return;
    if (knownVaults.length === 0) void refreshKnownVaults();
  }, [open, tab, knownVaults.length, refreshKnownVaults]);

  useEffect(() => {
    if (!open || tab !== 'assets') return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void vaultTransport
        .query<{ window?: EntryCardDto[] }>('search.window', {
          text: query.trim() || null,
          folder_id: folderId || null,
          include_subfolders: true,
          tag_ids: [],
          exclude_tag_ids: [],
          file_types: [],
          offset: 0,
          limit: 60,
          query_seq: 1,
          skip_semantic: true,
        })
        .then((res) => {
          if (alive) setResults(res.window ?? []);
        })
        .catch(() => {
          if (alive) setResults([]);
        });
    }, 150);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open, tab, query, folderId, vaultInfo?.vault_dir]);

  if (!open) return null;

  const flatFolders: Array<{ id: string; name: string; depth: number }> = [];
  const walk = (nodes: typeof folders, depth: number) => {
    for (const n of nodes) {
      flatFolders.push({ id: n.id, name: n.name, depth });
      if (n.children?.length) walk(n.children, depth + 1);
    }
  };
  walk(folders, 0);

  const layers = [
    ...boardState.items.map((it) => ({
      kind: 'item' as const,
      id: it.id,
      label: `Asset #${it.entryId}`,
      zIndex: it.zIndex,
      hidden: Boolean(it.hidden),
      locked: Boolean(it.locked),
    })),
    ...boardState.groups.map((g) => ({
      kind: 'group' as const,
      id: g.id,
      label: `Group: ${g.name}`,
      zIndex: g.zIndex,
      hidden: Boolean(g.hidden),
      locked: Boolean(g.locked),
    })),
    ...boardState.notes.map((n) => ({
      kind: 'note' as const,
      id: n.id,
      label: `Note: ${n.text.slice(0, 18) || 'Empty'}`,
      zIndex: n.zIndex,
      hidden: Boolean(n.hidden),
      locked: Boolean(n.locked),
    })),
  ].sort((a, b) => b.zIndex - a.zIndex);

  return (
    <aside
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: 38,
        left: 0,
        bottom: 0,
        width: 268,
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'rgba(17, 20, 26, 0.94)',
        backdropFilter: 'blur(16px)',
        borderRight: '1px solid rgba(255,255,255,0.12)',
        color: '#e2e8f0',
      }}
    >
      {/* Vault switcher */}
      <div style={{ padding: '8px 8px 6px', display: 'flex', flexDirection: 'column', gap: 5, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <FolderOpen size={12} color="#94a3b8" />
          <select
            value={vaultInfo?.vault_dir ?? ''}
            onChange={(e) => e.target.value && void openVault(e.target.value)}
            style={{
              flex: 1,
              height: 24,
              borderRadius: 5,
              border: '1px solid rgba(255,255,255,0.14)',
              backgroundColor: 'rgba(255,255,255,0.06)',
              color: '#f1f5f9',
              fontSize: 11,
              padding: '0 6px',
            }}
          >
            {vaultInfo?.vault_dir && (
              <option value={vaultInfo.vault_dir}>{vaultInfo.vault_name ?? 'Active Vault'}</option>
            )}
            {knownVaults
              .filter((v) => v.vault_dir !== vaultInfo?.vault_dir)
              .map((v) => (
                <option key={v.vault_dir} value={v.vault_dir}>
                  {v.name} ({v.entry_count ?? 0})
                </option>
              ))}
          </select>
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          {(['assets', 'layers'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              style={{
                flex: 1,
                height: 24,
                borderRadius: 5,
                border: tab === t ? '1px solid rgba(71,158,245,0.6)' : '1px solid rgba(255,255,255,0.1)',
                backgroundColor: tab === t ? 'rgba(71,158,245,0.2)' : 'transparent',
                color: tab === t ? '#7cc4fa' : '#cbd5e1',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
                textTransform: 'capitalize',
              }}
            >
              {t === 'layers' ? `Layers (${layers.length})` : 'Assets'}
            </button>
          ))}
        </div>
      </div>

      {tab === 'assets' ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, padding: 8, gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '0 7px', height: 26, borderRadius: 5, border: '1px solid rgba(255,255,255,0.14)', backgroundColor: 'rgba(255,255,255,0.05)' }}>
            <Search size={12} color="#94a3b8" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search vault assets..."
              style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', color: '#f1f5f9', fontSize: 11 }}
            />
          </div>
          <select
            value={folderId}
            onChange={(e) => setFolderId(e.target.value)}
            style={{
              height: 24,
              borderRadius: 5,
              border: '1px solid rgba(255,255,255,0.12)',
              backgroundColor: 'rgba(255,255,255,0.05)',
              color: '#cbd5e1',
              fontSize: 11,
              padding: '0 6px',
            }}
          >
            <option value="">All Folders</option>
            {flatFolders.map((f) => (
              <option key={f.id} value={f.id}>
                {'  '.repeat(f.depth)}{f.name}
              </option>
            ))}
          </select>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10.5, color: '#94a3b8' }}>
            <span>Click + or drag onto canvas</span>
            <button
              type="button"
              onClick={onCreateBoard}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                border: 'none',
                background: 'transparent',
                color: '#7cc4fa',
                fontSize: 10.5,
                cursor: 'pointer',
              }}
            >
              <Plus size={11} /> Board
            </button>
          </div>

          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gridAutoRows: '112px',
              gap: 6,
              alignContent: 'start',
            }}
          >
            {results.map((card) => (
              <div
                key={card.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/vvault-entry-id', String(card.id));
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => onAddEntry(card.id, card)}
                title={`Add "${card.title}.${card.ext}" to canvas`}
                style={{
                  position: 'relative',
                  width: '100%',
                  height: 112,
                  borderRadius: 6,
                  overflow: 'hidden',
                  border: '1px solid rgba(255,255,255,0.1)',
                  backgroundColor: '#161a22',
                  cursor: 'pointer',
                }}
              >
                {isRichThumbnailExt(card.ext) ? (
                  <RichFileThumbnail
                    entryId={card.id}
                    ext={card.ext}
                    name={card.title}
                    cacheKey={card.thumb_key}
                    variant="card"
                  />
                ) : (
                  <img
                    src={vaultTransport.resolveThumbUrl(card.id, card.thumb_key)}
                    alt={card.title}
                    loading="lazy"
                    draggable={false}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                )}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    padding: '2px 5px',
                    fontSize: 9.5,
                    color: '#f1f5f9',
                    background: 'linear-gradient(to top, rgba(0,0,0,0.82), transparent)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {card.title}
                </div>
              </div>
            ))}
          </div>
          {activeBoardId === null && boards.length === 0 && (
            <div style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center', padding: 6 }}>
              Adding an asset creates your first Canvas board automatically.
            </div>
          )}
        </div>
      ) : (
        <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {layers.length === 0 ? (
            <span style={{ fontSize: 11, color: '#94a3b8', padding: 8 }}>
              No items on this board yet.
            </span>
          ) : (
            layers.map((layer) => {
              const isSelected = selectedItemIds.includes(layer.id);
              return (
                <div
                  key={`${layer.kind}-${layer.id}`}
                  onClick={() => onFocusLayer(layer.kind, layer.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '5px 6px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    backgroundColor: isSelected ? 'rgba(71,158,245,0.2)' : 'rgba(255,255,255,0.03)',
                    border: isSelected ? '1px solid rgba(71,158,245,0.5)' : '1px solid transparent',
                  }}
                >
                  {layer.kind === 'note' && <StickyNote size={11} color="#facc15" />}
                  <span style={{ flex: 1, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: layer.hidden ? 0.45 : 1 }}>
                    {layer.label}
                  </span>
                  <button type="button" title="Move up (front)" onClick={(e) => { e.stopPropagation(); onMoveLayer(layer.kind, layer.id, 'up'); }} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 2 }}>
                    <ArrowUp size={11} />
                  </button>
                  <button type="button" title="Move down (back)" onClick={(e) => { e.stopPropagation(); onMoveLayer(layer.kind, layer.id, 'down'); }} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 2 }}>
                    <ArrowDown size={11} />
                  </button>
                  <button type="button" title={layer.hidden ? 'Show' : 'Hide'} onClick={(e) => { e.stopPropagation(); onToggleLayerProp(layer.kind, layer.id, 'hidden'); }} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 2 }}>
                    {layer.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
                  </button>
                  <button type="button" title={layer.locked ? 'Unlock' : 'Lock'} onClick={(e) => { e.stopPropagation(); onToggleLayerProp(layer.kind, layer.id, 'locked'); }} style={{ background: 'none', border: 'none', color: layer.locked ? '#f59e0b' : '#94a3b8', cursor: 'pointer', padding: 2 }}>
                    {layer.locked ? <Lock size={11} /> : <Unlock size={11} />}
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
};
