import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Copy, Palette, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisSurface,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { formatDateShort, sharedStyles } from '../styles/shared';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px',
    height: '100%',
    minHeight: 0,
    overflowY: 'auto',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
    gap: '10px',
  },
  cardInner: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  swatchStrip: {
    display: 'flex',
    height: '44px',
    borderRadius: praxisVars.radiusInner,
    overflow: 'hidden',
  },
});

export const SalvageYardView: React.FC = () => {
  const salvageData = useVaultStore((s) => s.salvageData);
  const loadSalvage = useVaultStore((s) => s.loadSalvage);
  const restoreSalvage = useVaultStore((s) => s.restoreSalvage);
  const deleteSalvage = useVaultStore((s) => s.deleteSalvage);
  const generateSalvageLore = useVaultStore((s) => s.generateSalvageLore);
  const addToast = useVaultStore((s) => s.addToast);

  const [loreById, setLoreById] = useState<Record<number, string>>({});

  useEffect(() => {
    void loadSalvage();
  }, [loadSalvage]);

  const handleLore = async (id: number) => {
    const lore = await generateSalvageLore(id);
    if (lore) {
      setLoreById((prev) => ({ ...prev, [id]: lore }));
    }
  };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(sharedStyles.rowBetween)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <Palette size={16} color={praxisVars.accentPrimary} />
          <PraxisHeading level={4}>Color Salvage Yard</PraxisHeading>
          <PraxisBadge label={`${salvageData.total_count} Echoes`} variant="info" />
        </div>
        <PraxisText size="xs" color="secondary">
          Recovered color DNA extracted before trashed or purged assets left the library.
        </PraxisText>
      </div>

      {salvageData.window.length === 0 ? (
        <PraxisSurface variant="inset" padding="md" noise={false}>
          <PraxisText size="sm" color="secondary">
            No salvaged palettes yet. When entries with extracted color palettes are purged, their pigment echo is preserved here.
          </PraxisText>
        </PraxisSurface>
      ) : (
        <div {...stylex.props(styles.grid)}>
          {salvageData.window.map((item) => (
            <PraxisSurface key={item.id} variant="panel" padding="sm">
              <div {...stylex.props(styles.cardInner)}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisText size="sm" weight="semibold" maxLines={1}>
                    {item.title}
                  </PraxisText>
                  <PraxisBadge label={item.cause_of_death} variant="neutral" />
                </div>

                <PraxisText size="xs" color="secondary">
                  Salvaged {formatDateShort(item.date_of_death)}
                </PraxisText>

                <div {...stylex.props(styles.swatchStrip)}>
                  {item.colors.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      title={`Copy ${hex}`}
                      onClick={() => {
                        void navigator.clipboard.writeText(hex);
                        addToast(`Copied ${hex}`, 'info');
                      }}
                      style={{
                        flex: 1,
                        border: 'none',
                        cursor: 'pointer',
                        backgroundColor: hex,
                      }}
                    />
                  ))}
                </div>

                <div {...stylex.props(sharedStyles.rowWrap)}>
                  {item.colors.slice(0, 5).map((hex) => (
                    <PraxisButton
                      key={hex}
                      label={hex}
                      variant="ghost"
                      icon={<Copy size={10} />}
                      onClick={() => {
                        void navigator.clipboard.writeText(hex);
                        addToast(`Copied ${hex}`, 'info');
                      }}
                    />
                  ))}
                </div>

                {loreById[item.id] && (
                  <PraxisSurface variant="inset" padding="sm" noise={false}>
                    <PraxisText size="xs" color="secondary">
                      {loreById[item.id]}
                    </PraxisText>
                  </PraxisSurface>
                )}

                <div {...stylex.props(sharedStyles.rowCompact)}>
                  <PraxisButton
                    label="AI Lore"
                    variant="ghost"
                    icon={<Sparkles size={12} />}
                    onClick={() => void handleLore(item.id)}
                  />
                  <PraxisButton
                    label="Restore"
                    variant="secondary"
                    icon={<RotateCcw size={12} />}
                    onClick={() => void restoreSalvage(item.id)}
                  />
                  <PraxisButton
                    label="Delete"
                    variant="ghost"
                    icon={<Trash2 size={12} />}
                    onClick={() => void deleteSalvage(item.id)}
                  />
                </div>
              </div>
            </PraxisSurface>
          ))}
        </div>
      )}
    </div>
  );
};
