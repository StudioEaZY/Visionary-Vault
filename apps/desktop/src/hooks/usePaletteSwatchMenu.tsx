import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Palette } from 'lucide-react';
import { VaultContextMenu, type VaultMenuItem } from '../components/VaultContextMenu';
import { useVaultStore } from '../store/vaultStore';

export function usePaletteSwatchMenu() {
  const updateFilters = useVaultStore((s) => s.updateFilters);
  const setView = useVaultStore((s) => s.setView);
  const setShowFilterBar = useVaultStore((s) => s.setShowFilterBar);
  const addToast = useVaultStore((s) => s.addToast);

  const [selected, setSelected] = useState<{ paletteKey: string; indices: number[] } | null>(null);
  const [anchor, setAnchor] = useState<{ paletteKey: string; idx: number } | null>(null);
  const [drag, setDrag] = useState<{ paletteKey: string; start: number; current: number } | null>(null);
  const dragRef = useRef<{ paletteKey: string; start: number; current: number; colors: string[] } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    hex: string;
    paletteKey: string;
    colors: string[];
    idx: number;
  } | null>(null);

  const copyHexes = useCallback(
    (hexes: string[]) => {
      const unique = hexes.filter(Boolean);
      if (unique.length === 0) return;
      const text = unique.join(', ');
      void navigator.clipboard?.writeText(text);
      addToast(
        unique.length === 1 ? `Copied ${unique[0]}` : `Copied ${unique.length} colors`,
        'info',
      );
    },
    [addToast],
  );

  useEffect(() => {
    const onPointerUp = () => {
      const active = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!active) return;
      if (active.start !== active.current) {
        const [lo, hi] =
          active.start <= active.current
            ? [active.start, active.current]
            : [active.current, active.start];
        const indices: number[] = [];
        for (let i = lo; i <= hi; i++) indices.push(i);
        setSelected({ paletteKey: active.paletteKey, indices });
        setAnchor({ paletteKey: active.paletteKey, idx: active.start });
        copyHexes(indices.map((i) => active.colors[i]).filter(Boolean));
      }
    };
    window.addEventListener('pointerup', onPointerUp);
    return () => window.removeEventListener('pointerup', onPointerUp);
  }, [copyHexes]);

  const isHighlighted = useCallback(
    (paletteKey: string, idx: number): boolean => {
      if (drag && drag.paletteKey === paletteKey) {
        const [lo, hi] =
          drag.start <= drag.current ? [drag.start, drag.current] : [drag.current, drag.start];
        if (idx >= lo && idx <= hi) return true;
      }
      if (selected && selected.paletteKey === paletteKey && selected.indices.includes(idx)) {
        return true;
      }
      return false;
    },
    [drag, selected],
  );

  const beginPointer = useCallback(
    (paletteKey: string, colors: string[], idx: number, e: React.PointerEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.stopPropagation();
      dragRef.current = { paletteKey, start: idx, current: idx, colors };
      setDrag({ paletteKey, start: idx, current: idx });
    },
    [],
  );

  const enterPointer = useCallback((paletteKey: string, idx: number) => {
    if (!dragRef.current || dragRef.current.paletteKey !== paletteKey) return;
    dragRef.current.current = idx;
    setDrag({ paletteKey, start: dragRef.current.start, current: idx });
  }, []);

  const handleClick = useCallback(
    (paletteKey: string, colors: string[], idx: number, e: React.MouseEvent) => {
      e.stopPropagation();
      const hex = colors[idx];
      if (!hex) return;
      if (e.shiftKey && anchor && anchor.paletteKey === paletteKey) {
        const [lo, hi] = anchor.idx <= idx ? [anchor.idx, idx] : [idx, anchor.idx];
        const indices: number[] = [];
        for (let i = lo; i <= hi; i++) indices.push(i);
        setSelected({ paletteKey, indices });
        copyHexes(indices.map((i) => colors[i]).filter(Boolean));
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        setAnchor({ paletteKey, idx });
        setSelected((prev) => {
          const base = prev && prev.paletteKey === paletteKey ? prev.indices : [];
          const next = base.includes(idx) ? base.filter((i) => i !== idx) : [...base, idx].sort((a, b) => a - b);
          if (next.length > 0) copyHexes(next.map((i) => colors[i]).filter(Boolean));
          return { paletteKey, indices: next };
        });
        return;
      }
      setAnchor({ paletteKey, idx });
      setSelected({ paletteKey, indices: [idx] });
      copyHexes([hex]);
    },
    [anchor, copyHexes],
  );

  const openContextMenu = useCallback(
    (paletteKey: string, colors: string[], idx: number, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const hex = colors[idx];
      if (!hex) return;
      setCtxMenu({ x: e.clientX, y: e.clientY, hex, paletteKey, colors, idx });
    },
    [],
  );

  const selectedHexesForMenu =
    ctxMenu &&
    selected &&
    selected.paletteKey === ctxMenu.paletteKey &&
    selected.indices.length > 1 &&
    selected.indices.includes(ctxMenu.idx)
      ? selected.indices.map((i) => ctxMenu.colors[i]).filter(Boolean)
      : ctxMenu
        ? [ctxMenu.hex]
        : [];

  const menuItems: VaultMenuItem[] = ctxMenu
    ? [
        {
          id: 'search-by-color',
          label: `Search Gallery by ${ctxMenu.hex.toUpperCase()}`,
          icon: <Palette size={13} />,
          onClick: () => {
            void setView('all');
            setShowFilterBar(true);
            void updateFilters({ colorHex: ctxMenu.hex });
            addToast(`Filtering gallery by ${ctxMenu.hex}`, 'info');
          },
        },
        {
          id: 'copy-hex',
          label:
            selectedHexesForMenu.length > 1
              ? `Copy ${selectedHexesForMenu.length} Selected Hexes`
              : `Copy ${ctxMenu.hex.toUpperCase()}`,
          icon: <Copy size={13} />,
          onClick: () => copyHexes(selectedHexesForMenu),
        },
      ]
    : [];

  const contextMenuNode = (
    <VaultContextMenu
      open={ctxMenu !== null}
      x={ctxMenu?.x ?? 0}
      y={ctxMenu?.y ?? 0}
      onClose={() => setCtxMenu(null)}
      items={menuItems}
    />
  );

  return {
    isHighlighted,
    beginPointer,
    enterPointer,
    handleClick,
    openContextMenu,
    contextMenuNode,
  };
}
