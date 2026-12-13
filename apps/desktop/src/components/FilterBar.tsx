import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Palette, RotateCcw } from 'lucide-react';
import {
  ColorPalette,
  PraxisButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSlider,
  PraxisSurface,
  PraxisText,
  PraxisToggleButton,
  PraxisToken,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { type ShapeFilter, type TriFlag, useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';

const styles = stylex.create({
  bar: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '10px 12px',
    backgroundColor: 'rgba(0, 0, 0, 0.14)',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '10px',
  },
  group: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  popoverInner: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
});

const TRI_OPTIONS: ReadonlyArray<{ value: TriFlag; label: string }> = [
  { value: 'any', label: 'Any' },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

export const FilterBar: React.FC = () => {
  const facets = useVaultStore((s) => s.facets);
  const filters = useVaultStore((s) => s.filters);
  const updateFilters = useVaultStore((s) => s.updateFilters);
  const clearFilters = useVaultStore((s) => s.clearFilters);
  const [colorOpen, setColorOpen] = useState(false);

  const toggleType = (ext: string) => {
    const lower = ext.toLowerCase();
    const exists = filters.fileTypes.includes(lower);
    const next = exists
      ? filters.fileTypes.filter((t) => t !== lower)
      : [...filters.fileTypes, lower];
    void updateFilters({ fileTypes: next });
  };

  const toggleTag = (name: string) => {
    const exists = filters.tags.includes(name);
    const next = exists ? filters.tags.filter((t) => t !== name) : [...filters.tags, name];
    void updateFilters({ tags: next });
  };

  return (
    <div {...stylex.props(styles.bar)}>
      <div {...stylex.props(sharedStyles.rowBetween)}>
        <div {...stylex.props(styles.row)}>
          <div {...stylex.props(styles.group)}>
            <PraxisText type="label" size="xs" color="muted">
              Shape
            </PraxisText>
            <PraxisSegmented<ShapeFilter>
              ariaLabel="Filter by aspect shape"
              value={filters.shape}
              onChange={(shape) => void updateFilters({ shape })}
              options={[
                { value: 'any', label: 'Any' },
                { value: 'horizontal', label: 'Wide' },
                { value: 'vertical', label: 'Tall' },
                { value: 'square', label: 'Square' },
              ]}
            />
          </div>

          <div {...stylex.props(styles.group)}>
            <PraxisToggleButton
              label={filters.colorHex ? `Color ${filters.colorHex}` : 'OKLab Color'}
              icon={<Palette size={13} />}
              pressed={colorOpen || !!filters.colorHex}
              onChange={() => setColorOpen((v) => !v)}
            />
            {filters.colorHex && (
              <PraxisButton
                label="Clear Color"
                variant="ghost"
                onClick={() => void updateFilters({ colorHex: null })}
              />
            )}
          </div>

          <div {...stylex.props(styles.group)}>
            <PraxisText type="label" size="xs" color="muted">
              Notes
            </PraxisText>
            <PraxisSelect<TriFlag>
              size="sm"
              ariaLabel="Has note filter"
              value={filters.hasNote}
              options={TRI_OPTIONS}
              onChange={(hasNote) => void updateFilters({ hasNote })}
            />
          </div>

          <div {...stylex.props(styles.group)}>
            <PraxisText type="label" size="xs" color="muted">
              Links
            </PraxisText>
            <PraxisSelect<TriFlag>
              size="sm"
              ariaLabel="Has links filter"
              value={filters.hasLinks}
              options={TRI_OPTIONS}
              onChange={(hasLinks) => void updateFilters({ hasLinks })}
            />
          </div>
        </div>

        <PraxisButton
          label="Reset All"
          variant="ghost"
          icon={<RotateCcw size={12} />}
          onClick={() => void clearFilters()}
        />
      </div>

      {colorOpen && (
        <PraxisSurface variant="elevated" padding="sm">
          <div {...stylex.props(styles.popoverInner)}>
            <ColorPalette
              value={filters.colorHex ?? undefined}
              onChange={(hex) => void updateFilters({ colorHex: hex })}
            />
            <PraxisSlider
              label="Perceptual Tolerance (OKLab)"
              min={5}
              max={60}
              step={1}
              unit="%"
              value={Math.round(filters.colorTolerance * 100)}
              onChange={(pct: number) => void updateFilters({ colorTolerance: pct / 100 })}
            />
          </div>
        </PraxisSurface>
      )}

      {facets && facets.file_types.length > 0 && (
        <div {...stylex.props(styles.group)}>
          <PraxisText type="label" size="xs" color="muted">
            Types
          </PraxisText>
          {facets.file_types.slice(0, 14).map((ft) => {
            const active = filters.fileTypes.includes(ft.ext.toLowerCase());
            return (
              <PraxisToken
                key={ft.ext}
                label={`${ft.ext} (${ft.count})`}
                color={active ? 'blue' : 'default'}
                onClick={() => toggleType(ft.ext)}
              />
            );
          })}
        </div>
      )}

      {facets && facets.tags.length > 0 && (
        <div {...stylex.props(styles.group)}>
          <PraxisText type="label" size="xs" color="muted">
            Tags
          </PraxisText>
          {facets.tags.slice(0, 16).map((t) => {
            const active = filters.tags.includes(t.name);
            return (
              <PraxisToken
                key={t.id}
                label={`${t.name} (${t.count})`}
                color={active ? 'purple' : 'default'}
                onClick={() => toggleTag(t.name)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
