import React, { useEffect, useState } from 'react';
import { LayoutGrid, Plus } from 'lucide-react';
import { vaultTransport } from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { useDndStore } from '../dnd/dragDrop';
import type { CanvasBoardSummary } from './canvasTypes';

export interface CanvasDropZoneProps {
  visible: boolean;
  entryIds: number[];
  onDone: () => void;
}

export const CanvasDropZone: React.FC<CanvasDropZoneProps> = ({ visible, entryIds, onDone }) => {
  const [boards, setBoards] = useState<CanvasBoardSummary[]>([]);
  const [hoverTarget, setHoverTarget] = useState<string | null>(null);
  const addToast = useVaultStore((s) => s.addToast);
  const refreshSidebarSlice = useVaultStore((s) => s.refreshSidebarSlice);
  const activeDndTarget = useDndStore((s) =>
    s.drag?.target?.kind === 'canvas-board' ? s.drag.target.id : null,
  );

  useEffect(() => {
    if (!visible) return;
    void vaultTransport
      .query<CanvasBoardSummary[]>('canvas.list', {})
      .then((res) => setBoards(Array.isArray(res) ? res : []))
      .catch(() => setBoards([]));
  }, [visible]);

  if (!visible || entryIds.length === 0) return null;

  const dropToBoard = async (boardId: string, name: string) => {
    try {
      await vaultTransport.dispatch('canvas.add_entries', {
        board_id: boardId,
        entry_ids: entryIds,
      });
      await refreshSidebarSlice('folders');
      addToast(`Added ${entryIds.length} asset(s) to Canvas "${name}"`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setHoverTarget(null);
      onDone();
    }
  };

  const dropToNew = async () => {
    try {
      const res = await vaultTransport.dispatch<{ id: string; name: string }>('canvas.create', {
        name: `Canvas ${boards.length + 1}`,
        entry_ids: entryIds,
      });
      await refreshSidebarSlice('folders');
      addToast(`Created Canvas "${res.payload.name}" with ${entryIds.length} asset(s)`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setHoverTarget(null);
      onDone();
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 22,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 95,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 12px',
        borderRadius: 12,
        backgroundColor: 'rgba(15, 19, 27, 0.94)',
        backdropFilter: 'blur(16px)',
        border: '1px solid rgba(96, 165, 250, 0.45)',
        boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
      }}
    >
      <LayoutGrid size={14} color="#60a5fa" />
      <span style={{ fontSize: 11.5, color: '#cbd5e1', marginRight: 4 }}>
        Drop to Canvas:
      </span>
      {boards.slice(0, 4).map((b) => {
        const active = hoverTarget === b.id || activeDndTarget === b.id;
        return (
          <div
            key={b.id}
            data-vvault-drop="canvas-board"
            data-vvault-drop-id={b.id}
            onDragOver={(e) => {
              e.preventDefault();
              setHoverTarget(b.id);
            }}
            onDragLeave={() => setHoverTarget(null)}
            onDrop={(e) => {
              e.preventDefault();
              void dropToBoard(b.id, b.name);
            }}
            onClick={() => void dropToBoard(b.id, b.name)}
            style={{
              padding: '5px 10px',
              borderRadius: 7,
              fontSize: 11.5,
              cursor: 'pointer',
              color: '#f1f5f9',
              backgroundColor: active ? 'rgba(71,158,245,0.42)' : 'rgba(255,255,255,0.08)',
              border: active ? '1px solid #60a5fa' : '1px solid rgba(255,255,255,0.12)',
              transition: 'background-color 120ms ease, border-color 120ms ease',
            }}
          >
            {b.name}
          </div>
        );
      })}
      <div
        data-vvault-drop="canvas-board"
        data-vvault-drop-id="__new__"
        onDragOver={(e) => {
          e.preventDefault();
          setHoverTarget('__new__');
        }}
        onDragLeave={() => setHoverTarget(null)}
        onDrop={(e) => {
          e.preventDefault();
          void dropToNew();
        }}
        onClick={() => void dropToNew()}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '5px 10px',
          borderRadius: 7,
          fontSize: 11.5,
          cursor: 'pointer',
          color: '#7cc4fa',
          backgroundColor:
            hoverTarget === '__new__' || activeDndTarget === '__new__'
              ? 'rgba(71,158,245,0.42)'
              : 'rgba(71,158,245,0.16)',
          border:
            hoverTarget === '__new__' || activeDndTarget === '__new__'
              ? '1px solid #60a5fa'
              : '1px solid rgba(96,165,250,0.45)',
          transition: 'background-color 120ms ease, border-color 120ms ease',
        }}
      >
        <Plus size={12} /> New Canvas
      </div>
    </div>
  );
};
