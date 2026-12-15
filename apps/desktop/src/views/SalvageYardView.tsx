import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Copy, Cpu, Ghost, LayoutGrid, RotateCcw, Trash2, X } from 'lucide-react';
import { PraxisButton, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  VaultContextMenu,
  type VaultMenuItem,
  type VaultQuickAction,
} from '../components/VaultContextMenu';
import { useVaultStore } from '../store/vaultStore';
import { useAppPreferences } from '../store/preferencesStore';
import { formatDateShort } from '../styles/shared';
import type { SalvagePaletteDto } from '../transport';

type VisualizerMode = 'stripe' | 'bubble' | 'grid';

const styles = stylex.create({
  root: {
    position: 'relative',
    minHeight: '100%',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: '#050505',
    backgroundImage:
      'radial-gradient(circle at 20% 15%, rgba(220, 38, 38, 0.08), transparent 44%), radial-gradient(circle at 80% 85%, rgba(16, 185, 129, 0.06), transparent 46%)',
    color: '#f3f4f6',
    fontFamily: praxisVars.fontUi,
    overflowY: 'auto',
    padding: '22px 24px 72px',
  },
  escapePill: {
    position: 'absolute',
    top: '16px',
    right: '20px',
    zIndex: 25,
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    paddingInline: '12px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(239, 68, 68, 0.45)',
    backgroundColor: 'rgba(127, 29, 29, 0.35)',
    color: '#fecaca',
    fontSize: '10.5px',
    fontWeight: 700,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    cursor: 'pointer',
    backdropFilter: 'blur(10px)',
    ':hover': {
      backgroundColor: 'rgba(185, 28, 28, 0.5)',
      color: '#ffffff',
    },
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
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#9ca3af',
  },
  heroTitle: {
    margin: 0,
    fontSize: '28px',
    fontWeight: 900,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  heroMuted: {
    color: '#6b7280',
  },
  heroSub: {
    maxWidth: '340px',
    fontSize: '11.5px',
    lineHeight: '1.5',
    color: '#6b7280',
  },
  heroRow: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '12px',
    marginBottom: '18px',
    paddingRight: '110px',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
    gap: '18px',
  },
  card: {
    position: 'relative',
    borderRadius: '12px',
    backgroundColor: '#101116',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.08)',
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
      borderColor: 'rgba(255, 255, 255, 0.2)',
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
    backgroundColor: 'rgba(239, 68, 68, 0.24)',
    borderBlock: '1px solid rgba(239, 68, 68, 0.45)',
    color: '#fca5a5',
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
  },
  bubbleViz: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    height: '52px',
    paddingInline: '8px',
    borderRadius: '8px',
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  bubbleDot: {
    width: '30px',
    height: '30px',
    borderRadius: '999px',
    border: '1.5px solid rgba(255,255,255,0.22)',
    cursor: 'pointer',
    padding: 0,
  },
  gridViz: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: '4px',
    height: '52px',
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
    backgroundColor: 'rgba(15, 16, 22, 0.9)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    backdropFilter: 'blur(12px)',
    marginTop: '24px',
    zIndex: 20,
  },
  scrubPill: {
    border: 'none',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    color: '#9ca3af',
    borderRadius: '999px',
    padding: '4px 10px',
    fontSize: '11px',
    cursor: 'pointer',
    ':hover': {
      color: '#ffffff',
      backgroundColor: 'rgba(255, 255, 255, 0.14)',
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

  const [loreById, setLoreById] = useState<Record<number, string>>({});
  const [vizById, setVizById] = useState<Record<number, VisualizerMode>>({});
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    item: SalvagePaletteDto;
  } | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    void loadSalvage();
  }, [loadSalvage]);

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

  const handleLore = async (id: number) => {
    const lore = await generateSalvageLore(id);
    if (lore) {
      setLoreById((prev) => ({ ...prev, [id]: lore }));
    }
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const ctxQuick = useMemo<VaultQuickAction[]>(() => {
    if (!ctxMenu) return [];
    return [
      {
        id: 'copy-all',
        label: 'Copy Hexes',
        icon: <Copy size={14} />,
        onClick: () => {
          void navigator.clipboard.writeText(ctxMenu.item.colors.join(', '));
          addToast('Copied palette hexes', 'info');
        },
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
  }, [ctxMenu, addToast, restoreSalvage, deleteSalvage]);

  const ctxItems = useMemo<VaultMenuItem[]>(() => {
    if (!ctxMenu) return [];
    return [
      {
        id: 'lore',
        label: 'Generate AI Epitaph',
        icon: <Cpu size={13} />,
        onClick: () => void handleLore(ctxMenu.item.id),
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
  }, [ctxMenu, restoreSalvage, deleteSalvage]);

  return (
    <div {...stylex.props(styles.root)}>
      <button
        type="button"
        onClick={() => void setView('all')}
        {...stylex.props(styles.escapePill)}
      >
        <X size={11} />
        <span>Escape</span>
      </button>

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

          <div
            {...stylex.props(styles.grid)}
            style={{
              gridTemplateColumns: `repeat(${salvagePreferences.salvageColumns}, minmax(0, ${salvagePreferences.salvageMaxWidth}px))`,
              gap: salvagePreferences.salvageGap,
            }}
          >
            {salvageData.window.map((item, idx) => {
              const mode = vizById[item.id] ?? 'stripe';
              const tilt = idx % 2 === 0 ? '-0.8deg' : '0.8deg';
              const isSelected = selectedSet.has(item.id);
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
                      <div style={{ fontSize: 13.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.title}
                      </div>
                      <div style={{ fontSize: 11, color: '#9ca3af' }}>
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
                        border: '1px solid rgba(255,255,255,0.12)',
                        backgroundColor: 'rgba(255,255,255,0.06)',
                        color: '#d1d5db',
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
                      {item.colors.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          title={`Copy ${hex}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void navigator.clipboard.writeText(hex);
                            addToast(`Copied ${hex}`, 'info');
                          }}
                          style={{ flex: 1, border: 'none', cursor: 'pointer', backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  )}

                  {mode === 'bubble' && (
                    <div {...stylex.props(styles.bubbleViz)}>
                      {item.colors.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          title={`Copy ${hex}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void navigator.clipboard.writeText(hex);
                            addToast(`Copied ${hex}`, 'info');
                          }}
                          {...stylex.props(styles.bubbleDot)}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  )}

                  {mode === 'grid' && (
                    <div {...stylex.props(styles.gridViz)}>
                      {item.colors.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          title={`Copy ${hex}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void navigator.clipboard.writeText(hex);
                            addToast(`Copied ${hex}`, 'info');
                          }}
                          style={{
                            borderRadius: 6,
                            border: '1px solid rgba(255,255,255,0.14)',
                            cursor: 'pointer',
                            backgroundColor: hex,
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {loreById[item.id] && (
                    <div
                      style={{
                        padding: '7px 9px',
                        borderRadius: 8,
                        backgroundColor: 'rgba(255,255,255,0.04)',
                        fontSize: 11.5,
                        color: '#d1d5db',
                      }}
                    >
                      {loreById[item.id]}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <PraxisButton
                      label="Lore"
                      variant="ghost"
                      icon={<Cpu size={11} />}
                      onClick={() => void handleLore(item.id)}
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
    </div>
  );
};
