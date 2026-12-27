import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Copy, Cpu, Ghost, HelpCircle, LayoutGrid, RotateCcw, Trash2, X } from 'lucide-react';
import { PraxisButton, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  VaultContextMenu,
  type VaultMenuItem,
  type VaultQuickAction,
} from '../components/VaultContextMenu';
import { usePaletteSwatchMenu } from '../hooks/usePaletteSwatchMenu';
import { useVaultStore } from '../store/vaultStore';
import { useAppPreferences } from '../store/preferencesStore';
import { formatDateShort } from '../styles/shared';
import type { SalvagePaletteDto } from '../transport';

type VisualizerMode = 'stripe' | 'bubble' | 'grid';
const COPY_GUIDE_KEY = 'vvault.salvageCopyGuideDismissed';

const styles = stylex.create({
  root: {
    position: 'relative',
    minHeight: '100%',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: praxisVars.surfaceCanvas,
    backgroundImage:
      'radial-gradient(circle at 20% 15%, rgba(220, 38, 38, 0.06), transparent 44%), radial-gradient(circle at 80% 85%, rgba(16, 185, 129, 0.05), transparent 46%)',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
    overflowY: 'auto',
    padding: '22px 24px 72px',
  },
  topActions: {
    position: 'absolute',
    top: '16px',
    right: '20px',
    zIndex: 25,
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
  },
  helpPill: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '28px',
    height: '28px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    color: praxisVars.textSecondary,
    cursor: 'pointer',
    ':hover': {
      color: praxisVars.textPrimary,
      borderColor: praxisVars.borderStrong,
    },
  },
  escapePill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    paddingInline: '12px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(239, 68, 68, 0.45)',
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    color: '#dc2626',
    fontSize: '10.5px',
    fontWeight: 700,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(239, 68, 68, 0.28)',
      color: praxisVars.textPrimary,
    },
  },
  guideBanner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    padding: '10px 14px',
    marginBottom: '16px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    backgroundColor: praxisVars.surfacePanel,
    color: praxisVars.textSecondary,
    fontSize: '12px',
    lineHeight: 1.45,
  },
  emptyCenter: {
    flex: 1,
    minHeight: '420px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '14px',
    textAlign: 'center',
  },
  ghostCircle: {
    width: '56px',
    height: '56px',
    borderRadius: '999px',
    backgroundColor: praxisVars.surfaceElevated,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: praxisVars.textMuted,
  },
  heroTitle: {
    margin: 0,
    fontSize: '28px',
    fontWeight: 900,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: praxisVars.textPrimary,
  },
  heroMuted: {
    color: praxisVars.textMuted,
  },
  heroSub: {
    maxWidth: '340px',
    fontSize: '11.5px',
    lineHeight: '1.5',
    color: praxisVars.textSecondary,
  },
  heroRow: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '12px',
    marginBottom: '18px',
    paddingRight: '150px',
    flexWrap: 'wrap',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
    gap: '18px',
  },
  card: {
    position: 'relative',
    borderRadius: '12px',
    backgroundColor: praxisVars.surfacePanel,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    overflow: 'hidden',
    transitionProperty: 'transform, border-color, box-shadow',
    transitionDuration: '180ms',
    cursor: 'pointer',
    ':hover': {
      transform: 'rotate(0deg) translateY(-2px)',
      borderColor: praxisVars.borderStrong,
    },
  },
  cardSelected: {
    borderColor: '#ef4444',
    boxShadow: '0 0 0 2px rgba(239, 68, 68, 0.28)',
    transform: 'rotate(0deg)',
  },
  ripRibbon: {
    position: 'absolute',
    top: '8px',
    left: '-22px',
    width: '72px',
    textAlign: 'center',
    transform: 'rotate(-38deg)',
    backgroundColor: 'rgba(239, 68, 68, 0.18)',
    borderBlock: '1px solid rgba(239, 68, 68, 0.4)',
    color: '#ef4444',
    fontSize: '9px',
    fontWeight: 800,
    letterSpacing: '0.12em',
    paddingBlock: '2px',
    pointerEvents: 'none',
  },
  stripeViz: {
    display: 'flex',
    height: '52px',
    borderRadius: '8px',
    overflow: 'hidden',
    userSelect: 'none',
    touchAction: 'none',
  },
  bubbleViz: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    height: '52px',
    paddingInline: '8px',
    borderRadius: '8px',
    backgroundColor: praxisVars.surfaceInset,
    userSelect: 'none',
    touchAction: 'none',
  },
  bubbleDot: {
    width: '30px',
    height: '30px',
    borderRadius: '999px',
    border: '1.5px solid rgba(128,128,128,0.35)',
    cursor: 'pointer',
    padding: 0,
  },
  gridViz: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: '4px',
    height: '52px',
    userSelect: 'none',
    touchAction: 'none',
  },
  loreBox: {
    padding: '7px 9px',
    borderRadius: '8px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    fontSize: '11.5px',
    lineHeight: 1.45,
    color: praxisVars.textSecondary,
  },
  scrubber: {
    position: 'sticky',
    bottom: '12px',
    alignSelf: 'center',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 12px',
    borderRadius: '999px',
    backgroundColor: praxisVars.surfacePanel,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    marginTop: '24px',
    zIndex: 20,
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.2)',
  },
  scrubPill: {
    border: 'none',
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textSecondary,
    borderRadius: '999px',
    padding: '4px 10px',
    fontSize: '11px',
    cursor: 'pointer',
    ':hover': {
      color: praxisVars.textPrimary,
      backgroundColor: praxisVars.surfaceElevated,
    },
  },
});

export const SalvageYardView: React.FC = () => {
  const salvageData = useVaultStore((s) => s.salvageData);
  const salvagePreferences = useAppPreferences((s) => s.preferences);
  const loadSalvage = useVaultStore((s) => s.loadSalvage);
  const restoreSalvage = useVaultStore((s) => s.restoreSalvage);
  const deleteSalvage = useVaultStore((s) => s.deleteSalvage);
  const generateSalvageLore = useVaultStore((s) => s.generateSalvageLore);
  const setView = useVaultStore((s) => s.setView);
  const addToast = useVaultStore((s) => s.addToast);
  const swatchMenu = usePaletteSwatchMenu();

  const [loreById, setLoreById] = useState<Record<number, string>>({});
  const [vizById, setVizById] = useState<Record<number, VisualizerMode>>({});
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [showCopyGuide, setShowCopyGuide] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COPY_GUIDE_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [swatchDrag, setSwatchDrag] = useState<{
    itemId: number;
    anchor: number;
    current: number;
  } | null>(null);
  const [selectedSwatches, setSelectedSwatches] = useState<{
    itemId: number;
    indices: number[];
    anchor: number;
  } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    item: SalvagePaletteDto;
  } | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const swatchDragRef = useRef<{
    itemId: number;
    anchor: number;
    current: number;
    colors: string[];
  } | null>(null);

  useEffect(() => {
    void loadSalvage();
  }, [loadSalvage]);

  const dismissCopyGuide = () => {
    setShowCopyGuide(false);
    try {
      localStorage.setItem(COPY_GUIDE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  const cohorts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of salvageData.window) {
      const label = formatDateShort(item.date_of_death).slice(0, 7) || 'Archive';
      if (!map.has(label)) map.set(label, item.id);
    }
    return Array.from(map.entries());
  }, [salvageData.window]);

  const cycleViz = (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setVizById((prev) => {
      const cur = prev[id] ?? 'stripe';
      const next: VisualizerMode =
        cur === 'stripe' ? 'bubble' : cur === 'bubble' ? 'grid' : 'stripe';
      return { ...prev, [id]: next };
    });
  };

  const handleLore = async (item: SalvagePaletteDto, force = false) => {
    const lore = await generateSalvageLore(item.id, force);
    if (lore) {
      setLoreById((prev) => ({ ...prev, [item.id]: lore }));
    }
  };

  const copyColorsList = (hexes: string[]) => {
    if (hexes.length === 0) return;
    const text = hexes.join(', ');
    void navigator.clipboard?.writeText(text);
    addToast(hexes.length === 1 ? `Copied ${text}` : `Copied ${hexes.length} colors: ${text}`, 'info');
  };

  const beginSwatchPointer = (item: SalvagePaletteDto, idx: number, e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    // Let Ctrl/Shift click selection run in onClick
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    swatchDragRef.current = { itemId: item.id, anchor: idx, current: idx, colors: item.colors };
    setSwatchDrag({ itemId: item.id, anchor: idx, current: idx });

    const onUp = () => {
      window.removeEventListener('pointerup', onUp, true);
      const drag = swatchDragRef.current;
      swatchDragRef.current = null;
      setSwatchDrag(null);
      if (!drag) return;
      const [lo, hi] = drag.anchor <= drag.current ? [drag.anchor, drag.current] : [drag.current, drag.anchor];
      if (hi > lo) {
        copyColorsList(drag.colors.slice(lo, hi + 1));
        setSelectedSwatches({
          itemId: drag.itemId,
          indices: Array.from({ length: hi - lo + 1 }, (_, i) => lo + i),
          anchor: drag.anchor,
        });
      }
    };
    window.addEventListener('pointerup', onUp, true);
  };

  const enterSwatchPointer = (itemId: number, idx: number) => {
    if (!swatchDragRef.current || swatchDragRef.current.itemId !== itemId) return;
    swatchDragRef.current.current = idx;
    setSwatchDrag({ itemId, anchor: swatchDragRef.current.anchor, current: idx });
  };

  const clickSwatch = (item: SalvagePaletteDto, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && selectedSwatches && selectedSwatches.itemId === item.id) {
      const [lo, hi] =
        selectedSwatches.anchor <= idx
          ? [selectedSwatches.anchor, idx]
          : [idx, selectedSwatches.anchor];
      const range = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
      setSelectedSwatches({ itemId: item.id, indices: range, anchor: selectedSwatches.anchor });
      copyColorsList(range.map((i) => item.colors[i]).filter(Boolean));
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const base =
        selectedSwatches && selectedSwatches.itemId === item.id ? selectedSwatches.indices : [];
      const next = base.includes(idx)
        ? base.filter((i) => i !== idx)
        : [...base, idx].sort((a, b) => a - b);
      setSelectedSwatches({ itemId: item.id, indices: next, anchor: idx });
      if (next.length > 0) {
        copyColorsList(next.map((i) => item.colors[i]).filter(Boolean));
      }
      return;
    }
    // Plain click copies the single color (drag copy handled in pointerup when hi > lo)
    if (!swatchDrag) {
      setSelectedSwatches({ itemId: item.id, indices: [idx], anchor: idx });
      copyColorsList([item.colors[idx]]);
    }
  };

  const isSwatchHighlighted = (itemId: number, idx: number) => {
    if (swatchDrag && swatchDrag.itemId === itemId) {
      const [lo, hi] =
        swatchDrag.anchor <= swatchDrag.current
          ? [swatchDrag.anchor, swatchDrag.current]
          : [swatchDrag.current, swatchDrag.anchor];
      return idx >= lo && idx <= hi;
    }
    if (selectedSwatches && selectedSwatches.itemId === itemId) {
      return selectedSwatches.indices.includes(idx);
    }
    return false;
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const ctxQuick = useMemo<VaultQuickAction[]>(() => {
    if (!ctxMenu) return [];
    return [
      {
        id: 'copy-all',
        label: 'Copy Hexes',
        icon: <Copy size={14} />,
        onClick: () => copyColorsList(ctxMenu.item.colors),
      },
      {
        id: 'restore',
        label: 'Restore Echo',
        icon: <RotateCcw size={14} />,
        onClick: () => void restoreSalvage(ctxMenu.item.id),
      },
      {
        id: 'del',
        label: 'Delete Forever',
        icon: <Trash2 size={14} />,
        danger: true,
        onClick: () => void deleteSalvage(ctxMenu.item.id),
      },
    ];
  }, [ctxMenu, restoreSalvage, deleteSalvage]);

  const ctxItems = useMemo<VaultMenuItem[]>(() => {
    if (!ctxMenu) return [];
    const hasLore = Boolean(loreById[ctxMenu.item.id] ?? ctxMenu.item.lore);
    return [
      {
        id: 'lore',
        label: hasLore ? 'Regenerate AI Epitaph' : 'Generate AI Epitaph',
        icon: <Cpu size={13} />,
        onClick: () => void handleLore(ctxMenu.item, hasLore),
      },
      {
        id: 'restore',
        label: 'Restore Entry Snapshot',
        icon: <RotateCcw size={13} />,
        onClick: () => void restoreSalvage(ctxMenu.item.id),
      },
      { kind: 'separator', id: 'sep' },
      {
        id: 'del',
        label: 'Destroy Echo Permanently',
        icon: <Trash2 size={13} />,
        danger: true,
        onClick: () => void deleteSalvage(ctxMenu.item.id),
      },
    ];
  }, [ctxMenu, loreById, restoreSalvage, deleteSalvage]);

  const gridStyle: React.CSSProperties =
    salvagePreferences.salvageColumns === 0
      ? {
          gridTemplateColumns: `repeat(auto-fill, minmax(${Math.min(salvagePreferences.salvageMaxWidth, 280)}px, ${salvagePreferences.salvageMaxWidth}px))`,
          gap: salvagePreferences.salvageGap,
        }
      : {
          gridTemplateColumns: `repeat(${salvagePreferences.salvageColumns}, minmax(0, 1fr))`,
          gap: salvagePreferences.salvageGap,
        };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.topActions)}>
        <button
          type="button"
          title="Swatch multi-copy guide"
          aria-label="Toggle multi-color copy guide"
          onClick={() => setShowCopyGuide((v) => !v)}
          {...stylex.props(styles.helpPill)}
        >
          <HelpCircle size={13} />
        </button>
        <button
          type="button"
          onClick={() => void setView('all')}
          {...stylex.props(styles.escapePill)}
        >
          <X size={11} />
          <span>Escape</span>
        </button>
      </div>

      {showCopyGuide && (
        <div {...stylex.props(styles.guideBanner)}>
          <div>
            <strong>Copy colors fast:</strong> Click any swatch to copy a single hex. Click and
            drag across swatches to copy a range at once, or use <strong>Ctrl+Click</strong> /{' '}
            <strong>Shift+Click</strong> to pick multiple colors. Click <strong>?</strong> anytime
            to show this tip again.
          </div>
          <PraxisButton label="Got it" variant="secondary" onClick={dismissCopyGuide} />
        </div>
      )}

      {salvageData.window.length === 0 ? (
        <div {...stylex.props(styles.emptyCenter)}>
          <div {...stylex.props(styles.ghostCircle)}>
            <Ghost size={24} />
          </div>
          <h1 {...stylex.props(styles.heroTitle)}>
            THE YARD IS <span {...stylex.props(styles.heroMuted)}>SILENT</span>
          </h1>
          <p {...stylex.props(styles.heroSub)}>
            No palettes have been salvaged yet. Delete images containing colors to populate this
            graveyard of discarded ideas.
          </p>
        </div>
      ) : (
        <>
          <div {...stylex.props(styles.heroRow)}>
            <h1 {...stylex.props(styles.heroTitle)}>
              THE SALVAGE <span {...stylex.props(styles.heroMuted)}>YARD</span>
            </h1>
            <PraxisText size="xs" color="secondary">
              {salvageData.total_count} pigment echoes · click card to multi-select
            </PraxisText>
          </div>

          <div {...stylex.props(styles.grid)} style={gridStyle}>
            {salvageData.window.map((item, idx) => {
              const mode = vizById[item.id] ?? 'stripe';
              const tilt = idx % 2 === 0 ? '-0.8deg' : '0.8deg';
              const isSelected = selectedSet.has(item.id);
              const loreText = loreById[item.id] ?? item.lore ?? null;
              const monthKey = formatDateShort(item.date_of_death).slice(0, 7) || 'Archive';
              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    if (el && !cardRefs.current.has(monthKey)) cardRefs.current.set(monthKey, el);
                  }}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey) {
                      setSelectedIds((prev) =>
                        prev.includes(item.id)
                          ? prev.filter((x) => x !== item.id)
                          : [...prev, item.id],
                      );
                    } else {
                      setSelectedIds([item.id]);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({ x: e.clientX, y: e.clientY, item });
                  }}
                  style={!isSelected ? { transform: `rotate(${tilt})` } : undefined}
                  {...stylex.props(styles.card, isSelected && styles.cardSelected)}
                >
                  <span {...stylex.props(styles.ripRibbon)}>RIP</span>

                  <div style={{ display: 'flex', justifyContent: 'space-between', paddingLeft: 26 }}>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13.5,
                          fontWeight: 700,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: praxisVars.textPrimary,
                        }}
                      >
                        {item.title}
                      </div>
                      <div style={{ fontSize: 11, color: praxisVars.textMuted }}>
                        {item.cause_of_death} · {formatDateShort(item.date_of_death)}
                      </div>
                    </div>
                    <button
                      type="button"
                      title={`Visualizer: ${mode}`}
                      onClick={(e) => cycleViz(item.id, e)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        height: 24,
                        paddingInline: 8,
                        borderRadius: 999,
                        border: `1px solid ${praxisVars.borderSubtle}`,
                        backgroundColor: praxisVars.surfaceInset,
                        color: praxisVars.textSecondary,
                        fontSize: 10.5,
                        cursor: 'pointer',
                      }}
                    >
                      <LayoutGrid size={10} />
                      <span>{mode}</span>
                    </button>
                  </div>

                  {mode === 'stripe' && (
                    <div {...stylex.props(styles.stripeViz)}>
                      {item.colors.map((hex, sIdx) => {
                        const hot = isSwatchHighlighted(item.id, sIdx);
                        return (
                          <button
                            key={`${hex}-${sIdx}`}
                            type="button"
                            title={`${hex} (click to copy · drag or Ctrl/Shift for range · right-click to search)`}
                            onPointerDown={(e) => beginSwatchPointer(item, sIdx, e)}
                            onPointerEnter={() => enterSwatchPointer(item.id, sIdx)}
                            onContextMenu={(e) =>
                              swatchMenu.openContextMenu(`salvage-${item.id}`, item.colors, sIdx, e)
                            }
                            onClick={(e) => clickSwatch(item, sIdx, e)}
                            style={{
                              flex: 1,
                              border: hot ? '2px solid #ffffff' : 'none',
                              boxShadow: hot ? 'inset 0 0 0 1px rgba(0,0,0,0.55)' : 'none',
                              cursor: 'pointer',
                              backgroundColor: hex,
                            }}
                          />
                        );
                      })}
                    </div>
                  )}

                  {mode === 'bubble' && (
                    <div {...stylex.props(styles.bubbleViz)}>
                      {item.colors.map((hex, sIdx) => {
                        const hot = isSwatchHighlighted(item.id, sIdx);
                        return (
                          <button
                            key={`${hex}-${sIdx}`}
                            type="button"
                            title={`${hex} (click to copy · drag or Ctrl/Shift for range · right-click to search)`}
                            onPointerDown={(e) => beginSwatchPointer(item, sIdx, e)}
                            onPointerEnter={() => enterSwatchPointer(item.id, sIdx)}
                            onContextMenu={(e) =>
                              swatchMenu.openContextMenu(`salvage-${item.id}`, item.colors, sIdx, e)
                            }
                            onClick={(e) => clickSwatch(item, sIdx, e)}
                            {...stylex.props(styles.bubbleDot)}
                            style={{
                              backgroundColor: hex,
                              transform: hot ? 'scale(1.18)' : undefined,
                              boxShadow: hot ? `0 0 0 2px ${praxisVars.accentPrimary}` : undefined,
                            }}
                          />
                        );
                      })}
                    </div>
                  )}

                  {mode === 'grid' && (
                    <div {...stylex.props(styles.gridViz)}>
                      {item.colors.map((hex, sIdx) => {
                        const hot = isSwatchHighlighted(item.id, sIdx);
                        return (
                          <button
                            key={`${hex}-${sIdx}`}
                            type="button"
                            title={`${hex} (click to copy · drag or Ctrl/Shift for range · right-click to search)`}
                            onPointerDown={(e) => beginSwatchPointer(item, sIdx, e)}
                            onPointerEnter={() => enterSwatchPointer(item.id, sIdx)}
                            onContextMenu={(e) =>
                              swatchMenu.openContextMenu(`salvage-${item.id}`, item.colors, sIdx, e)
                            }
                            onClick={(e) => clickSwatch(item, sIdx, e)}
                            style={{
                              borderRadius: 6,
                              border: hot
                                ? `2px solid ${praxisVars.accentPrimary}`
                                : `1px solid ${praxisVars.borderSubtle}`,
                              cursor: 'pointer',
                              backgroundColor: hex,
                            }}
                          />
                        );
                      })}
                    </div>
                  )}

                  {loreText && <div {...stylex.props(styles.loreBox)}>{loreText}</div>}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <PraxisButton
                      label={loreText ? 'Regenerate Lore' : 'Lore'}
                      variant="ghost"
                      icon={<Cpu size={11} />}
                      onClick={() => void handleLore(item, Boolean(loreText))}
                    />
                    <PraxisButton
                      label="Restore"
                      variant="secondary"
                      icon={<RotateCcw size={11} />}
                      onClick={() => void restoreSalvage(item.id)}
                    />
                    <PraxisButton
                      label="Purge"
                      variant="ghost"
                      icon={<Trash2 size={11} />}
                      onClick={() => void deleteSalvage(item.id)}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {salvageData.window.length < salvageData.total_count && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 14 }}>
              <PraxisButton
                label={`Load More (${salvageData.total_count - salvageData.window.length} remaining)`}
                variant="secondary"
                onClick={() => void loadSalvage(salvageData.window.length, 100)}
              />
            </div>
          )}

          <div {...stylex.props(styles.scrubber)}>
            {selectedIds.length > 0 ? (
              <>
                <PraxisText size="xs" weight="semibold">
                  {selectedIds.length} Selected
                </PraxisText>
                <PraxisButton
                  label="Restore Batch"
                  variant="secondary"
                  onClick={() => {
                    void Promise.all(selectedIds.map((id) => restoreSalvage(id)));
                    setSelectedIds([]);
                  }}
                />
                <PraxisButton
                  label="Purge Batch"
                  variant="ghost"
                  onClick={() => {
                    void Promise.all(selectedIds.map((id) => deleteSalvage(id)));
                    setSelectedIds([]);
                  }}
                />
              </>
            ) : (
              cohorts.map(([label]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => cardRefs.current.get(label)?.scrollIntoView({ behavior: 'smooth' })}
                  {...stylex.props(styles.scrubPill)}
                >
                  {label}
                </button>
              ))
            )}
          </div>
        </>
      )}

      <VaultContextMenu
        open={Boolean(ctxMenu)}
        x={ctxMenu?.x ?? 0}
        y={ctxMenu?.y ?? 0}
        onClose={() => setCtxMenu(null)}
        quickActions={ctxQuick}
        items={ctxItems}
      />
      {swatchMenu.contextMenuNode}
    </div>
  );
};
