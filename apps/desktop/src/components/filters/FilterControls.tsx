import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  PraxisButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSlider,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { CustomFieldDefDto, FolderTreeNodeDto, SearchFacetsDto, TagDetailDto, TagGroupDto } from '../../transport';
import type { ActiveFiltersState, ShapeFilter, TriFlag } from '../../store/vaultStore';
import { useI18n } from '../../i18n/i18nStore';
import { FolderGridPicker } from '../FolderGridPicker';

const styles = stylex.create({
  col: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    fontFamily: praxisVars.fontUi,
  },
  svBoxWrap: {
    display: 'flex',
    gap: '10px',
    height: '150px',
    userSelect: 'none',
  },
  svSquare: {
    flex: 1,
    position: 'relative',
    borderRadius: '8px',
    overflow: 'hidden',
    cursor: 'crosshair',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
  svHandle: {
    position: 'absolute',
    width: '14px',
    height: '14px',
    borderRadius: '999px',
    border: '2px solid #ffffff',
    boxShadow: '0 0 4px rgba(0,0,0,0.8)',
    transform: 'translate(-50%, -50%)',
    pointerEvents: 'none',
  },
  hueBar: {
    width: '22px',
    position: 'relative',
    borderRadius: '999px',
    cursor: 'ns-resize',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
  hueCursor: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: '3px',
    backgroundColor: '#ffffff',
    boxShadow: '0 0 3px rgba(0,0,0,0.85)',
    transform: 'translateY(-50%)',
    pointerEvents: 'none',
  },
  hexRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  swatchPreview: {
    width: '32px',
    height: '32px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    flexShrink: 0,
  },
  commonGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  commonDot: {
    width: '22px',
    height: '22px',
    borderRadius: '999px',
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: 'rgba(255,255,255,0.2)',
    cursor: 'pointer',
    padding: 0,
    ':hover': {
      transform: 'scale(1.12)',
    },
  },
  commonDotActive: {
    borderColor: praxisVars.accentPrimary,
    boxShadow: `0 0 0 2px ${praxisVars.accentPrimary}`,
    transform: 'scale(1.1)',
  },
  chipGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
    maxHeight: '260px',
    overflowY: 'auto',
  },
  twoColGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '6px',
    maxHeight: '280px',
    overflowY: 'auto',
  },
  pillBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '5px 9px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textSecondary,
    fontSize: '12px',
    cursor: 'pointer',
    ':hover': {
      color: praxisVars.textPrimary,
      borderColor: praxisVars.borderStrong,
    },
  },
  pillBtnActive: {
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
    borderColor: praxisVars.accentPrimary,
    fontWeight: 600,
  },
  groupHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    fontSize: '11px',
    fontWeight: 700,
    letterSpacing: '0.05em',
    textTransform: 'uppercase',
    cursor: 'pointer',
    padding: '4px 0',
  },
  numRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  numInput: {
    flex: 1,
    minWidth: 0,
    height: '30px',
    paddingInline: '8px',
    borderRadius: praxisVars.radiusControl,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textPrimary,
    fontSize: '12px',
    fontFamily: praxisVars.fontMono,
  },
});

function hsvToHex(h: number, s: number, v: number): string {
  const sn = s / 100;
  const vn = v / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = vn - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToHsv(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [210, 70, 90];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  return [h, s, max * 100];
}

export const ColorFilterControl: React.FC<{
  filters: ActiveFiltersState;
  facets: SearchFacetsDto | null;
  onChange: (patch: Partial<ActiveFiltersState>) => void;
}> = ({ filters, facets, onChange }) => {
  const { t } = useI18n();
  const initial = hexToHsv(filters.colorHex ?? '#3b82f6');
  const [hsv, setHsv] = useState<[number, number, number]>(initial);
  const [hexDraft, setHexDraft] = useState((filters.colorHex ?? '').replace('#', ''));
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const hsvRef = useRef<[number, number, number]>(initial);
  hsvRef.current = hsv;

  useEffect(() => {
    if (!filters.colorHex) {
      setHexDraft('');
      return;
    }
    const clean = filters.colorHex.replace('#', '');
    if (clean.length === 6) {
      setHexDraft(clean.toLowerCase());
      const [nh, ns, nv] = hexToHsv(filters.colorHex);
      // Preserve current hue slider position when selecting pure grays/whites/blacks (saturation ~ 0)
      setHsv((prev) => [ns < 2 ? prev[0] : nh, ns, nv]);
    }
  }, [filters.colorHex]);

  const commitHsv = (h: number, s: number, v: number) => {
    hsvRef.current = [h, s, v];
    setHsv([h, s, v]);
    const hex = hsvToHex(h, s, v);
    setHexDraft(hex.replace('#', ''));
    onChange({ colorHex: hex });
  };

  const handleSvDrag = (clientX: number, clientY: number) => {
    const rect = svRef.current?.getBoundingClientRect();
    if (!rect) return;
    const s = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    const v = Math.max(0, Math.min(100, 100 - ((clientY - rect.top) / rect.height) * 100));
    commitHsv(hsvRef.current[0], s, v);
  };

  const handleHueDrag = (clientY: number) => {
    const rect = hueRef.current?.getBoundingClientRect();
    if (!rect) return;
    const h = Math.max(0, Math.min(359, ((clientY - rect.top) / rect.height) * 360));
    commitHsv(h, hsvRef.current[1], hsvRef.current[2]);
  };

  const bindDrag = (fn: (cx: number, cy: number) => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    fn(e.clientX, e.clientY);
    const onMove = (ev: MouseEvent) => fn(ev.clientX, ev.clientY);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const strictnessPct = Math.round(Math.max(0, Math.min(100, (1 - filters.colorTolerance / 0.5) * 100)));
  const commonColors = facets?.common_colors?.length
    ? facets.common_colors
    : ['#ffffff', '#000000', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899'];

  return (
    <div {...stylex.props(styles.col)}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <PraxisText size="sm" weight="semibold">
          {t('filters.colorTitle')}
        </PraxisText>
        {filters.colorHex && (
          <PraxisButton label="Clear" variant="ghost" onClick={() => onChange({ colorHex: null })} />
        )}
      </div>

      <div {...stylex.props(styles.svBoxWrap)}>
        <div
          ref={svRef}
          onMouseDown={bindDrag(handleSvDrag)}
          style={{ backgroundColor: `hsl(${hsv[0]}, 100%, 50%)` }}
          {...stylex.props(styles.svSquare)}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(to right, #ffffff, transparent)',
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(to top, #000000, transparent)',
            }}
          />
          <div
            style={{ left: `${hsv[1]}%`, top: `${100 - hsv[2]}%` }}
            {...stylex.props(styles.svHandle)}
          />
        </div>
        <div
          ref={hueRef}
          onMouseDown={bindDrag((_, cy) => handleHueDrag(cy))}
          style={{
            background:
              'linear-gradient(to bottom, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
          }}
          {...stylex.props(styles.hueBar)}
        >
          <div style={{ top: `${(hsv[0] / 360) * 100}%` }} {...stylex.props(styles.hueCursor)} />
        </div>
      </div>

      <div {...stylex.props(styles.hexRow)}>
        <div
          style={{ backgroundColor: filters.colorHex ?? hsvToHex(...hsv) }}
          {...stylex.props(styles.swatchPreview)}
        />
        <div style={{ flex: 1 }}>
          <PraxisTextInput
            value={hexDraft}
            onChange={(val) => {
              const cleaned = val.replace(/[^0-9a-fA-F]/g, '').slice(0, 6);
              setHexDraft(cleaned);
              if (cleaned.length === 6) {
                const hex = `#${cleaned.toLowerCase()}`;
                setHsv(hexToHsv(hex));
                onChange({ colorHex: hex });
              }
            }}
            placeholder="# HEX"
            ariaLabel="Color filter hex code"
          />
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <PraxisText size="xs" weight="semibold" color="muted">
          {t('filters.commonColors')}
        </PraxisText>
        <div {...stylex.props(styles.commonGrid)}>
          {commonColors.map((hex) => {
            const active = filters.colorHex?.toLowerCase() === hex.toLowerCase();
            return (
              <button
                key={hex}
                type="button"
                aria-label={`Filter color ${hex}`}
                onClick={() => {
                  setHsv(hexToHsv(hex));
                  setHexDraft(hex.replace('#', ''));
                  onChange({ colorHex: hex });
                }}
                style={{ backgroundColor: hex }}
                {...stylex.props(styles.commonDot, active && styles.commonDotActive)}
              />
            );
          })}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <PraxisSlider
          label={t('filters.strictness')}
          min={1}
          max={100}
          step={1}
          unit="%"
          value={strictnessPct}
          onChange={(pct) => {
            onChange({ colorTolerance: Math.max(0.02, Math.min(0.5, Number(((1 - pct / 100) * 0.5).toFixed(3)))) });
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <PraxisText size="xs" color="muted">
            {t('filters.broad')} · {strictnessPct}%
          </PraxisText>
          <PraxisText size="xs" color="muted">
            {t('filters.exact')}
          </PraxisText>
        </div>
      </div>
    </div>
  );
};

export const TagsFilterControl: React.FC<{
  filters: ActiveFiltersState;
  tags: TagDetailDto[];
  tagGroups: TagGroupDto[];
  onChange: (patch: Partial<ActiveFiltersState>) => void;
}> = ({ filters, tags, tagGroups, onChange }) => {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    const clean = q.trim().toLowerCase();
    return clean ? tags.filter((t) => t.name.toLowerCase().includes(clean)) : tags;
  }, [tags, q]);

  const toggle = (name: string) => {
    const exists = filters.tags.includes(name);
    onChange({
      tags: exists ? filters.tags.filter((t) => t !== name) : [...filters.tags, name],
    });
  };

  const groupsById = useMemo(() => new Map(tagGroups.map((g) => [g.id, g])), [tagGroups]);
  const ungrouped = filtered.filter((t) => !t.group_id || !groupsById.has(t.group_id));

  return (
    <div {...stylex.props(styles.col)}>
      <PraxisTextInput
        type="search"
        value={q}
        onChange={setQ}
        placeholder={t('filters.searchTags')}
        ariaLabel="Filter tags"
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
        {tagGroups.map((g) => {
          const list = filtered.filter((t) => t.group_id === g.id);
          if (list.length === 0) return null;
          const isOpen = !collapsed[g.id];
          return (
            <div key={g.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <button
                type="button"
                onClick={() => setCollapsed((s) => ({ ...s, [g.id]: !s[g.id] }))}
                style={{ color: g.color }}
                {...stylex.props(styles.groupHeader)}
              >
                {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <span>{g.name}</span>
              </button>
              {isOpen && (
                <div {...stylex.props(styles.chipGrid)}>
                  {list.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggle(t.name)}
                      {...stylex.props(
                        styles.pillBtn,
                        filters.tags.includes(t.name) && styles.pillBtnActive,
                      )}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '999px',
                          backgroundColor: g.color,
                        }}
                      />
                      <span>{t.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {ungrouped.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ color: praxisVars.textMuted }} {...stylex.props(styles.groupHeader)}>
              Uncategorized ({ungrouped.length})
            </span>
            <div {...stylex.props(styles.chipGrid)}>
              {ungrouped.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => toggle(t.name)}
                  {...stylex.props(
                    styles.pillBtn,
                    filters.tags.includes(t.name) && styles.pillBtnActive,
                  )}
                >
                  <span>{t.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const FoldersFilterControl: React.FC<{
  folders: FolderTreeNodeDto[];
  selectedFolderIds: string[];
  onSelectFolders: (ids: string[]) => void;
}> = ({ folders, selectedFolderIds, onSelectFolders }) => (
  <FolderGridPicker
    folders={folders}
    selectedIds={selectedFolderIds}
    onChange={onSelectFolders}
    multiple
    searchPlaceholder="Search folders..."
  />
);

export const ShapeFilterControl: React.FC<{
  filters: ActiveFiltersState;
  onChange: (patch: Partial<ActiveFiltersState>) => void;
}> = ({ filters, onChange }) => {
  const { t } = useI18n();
  return (
  <div {...stylex.props(styles.col)}>
    <PraxisText size="xs" weight="semibold" color="muted">
      {t('filters.aspectRatio')}
    </PraxisText>
    <PraxisSegmented<ShapeFilter>
      ariaLabel={t('filters.shape')}
      value={filters.shape}
      onChange={(shape) => onChange({ shape })}
      options={[
        { value: 'any', label: t('common.any') },
        { value: 'horizontal', label: t('filters.shape.wide') },
        { value: 'vertical', label: t('filters.shape.tall') },
        { value: 'square', label: t('filters.shape.square') },
      ]}
    />
  </div>
  );
};

export const FileTypeFilterControl: React.FC<{
  filters: ActiveFiltersState;
  facets: SearchFacetsDto | null;
  onChange: (patch: Partial<ActiveFiltersState>) => void;
}> = ({ filters, facets, onChange }) => {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const list = (facets?.file_types ?? []).filter((ft) =>
    q.trim() ? ft.ext.toLowerCase().includes(q.trim().toLowerCase()) : true,
  );
  const toggle = (ext: string) => {
    const low = ext.toLowerCase();
    const exists = filters.fileTypes.includes(low);
    onChange({
      fileTypes: exists ? filters.fileTypes.filter((x) => x !== low) : [...filters.fileTypes, low],
    });
  };
  return (
    <div {...stylex.props(styles.col)}>
      <PraxisTextInput
        type="search"
        value={q}
        onChange={setQ}
        placeholder={t('filters.searchExtensions')}
        ariaLabel="Filter extensions"
      />
      <div {...stylex.props(styles.twoColGrid)}>
        {list.map((ft) => {
          const low = ft.ext.toLowerCase();
          return (
            <button
              key={ft.ext}
              type="button"
              onClick={() => toggle(ft.ext)}
              {...stylex.props(
                styles.pillBtn,
                filters.fileTypes.includes(low) && styles.pillBtnActive,
              )}
            >
              <span style={{ flex: 1, textAlign: 'left' }}>{ft.ext}</span>
              <PraxisText type="code" size="xs" color="muted">
                {ft.count}
              </PraxisText>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const DimensionsFilterControl: React.FC<{
  filters: ActiveFiltersState;
  onChange: (patch: Partial<ActiveFiltersState>) => void;
}> = ({ filters, onChange }) => {
  const { t } = useI18n();
  return (
  <div {...stylex.props(styles.col)}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <PraxisText size="xs" color="secondary">
        {t('filters.widthPx')}
      </PraxisText>
      <div {...stylex.props(styles.numRow)}>
        <input
          type="number"
          placeholder="Min"
          value={filters.minWidth ?? ''}
          onChange={(e) => onChange({ minWidth: e.target.value ? Number(e.target.value) : null })}
          {...stylex.props(styles.numInput)}
        />
        <span>-</span>
        <input
          type="number"
          placeholder="Max"
          value={filters.maxWidth ?? ''}
          onChange={(e) => onChange({ maxWidth: e.target.value ? Number(e.target.value) : null })}
          {...stylex.props(styles.numInput)}
        />
      </div>
    </div>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <PraxisText size="xs" color="secondary">
        {t('filters.heightPx')}
      </PraxisText>
      <div {...stylex.props(styles.numRow)}>
        <input
          type="number"
          placeholder="Min"
          value={filters.minHeight ?? ''}
          onChange={(e) => onChange({ minHeight: e.target.value ? Number(e.target.value) : null })}
          {...stylex.props(styles.numInput)}
        />
        <span>-</span>
        <input
          type="number"
          placeholder="Max"
          value={filters.maxHeight ?? ''}
          onChange={(e) => onChange({ maxHeight: e.target.value ? Number(e.target.value) : null })}
          {...stylex.props(styles.numInput)}
        />
      </div>
    </div>
  </div>
  );
};

type SizeUnit = 'B' | 'KB' | 'MB' | 'GB';
const UNIT_MULT: Record<SizeUnit, number> = {
  B: 1,
  KB: 1024,
  MB: 1024 * 1024,
  GB: 1024 * 1024 * 1024,
};

export const SizeFilterControl: React.FC<{
  filters: ActiveFiltersState;
  onChange: (patch: Partial<ActiveFiltersState>) => void;
}> = ({ filters, onChange }) => {
  const { t } = useI18n();
  const [unit, setUnit] = useState<SizeUnit>('KB');
  const mult = UNIT_MULT[unit];

  return (
    <div {...stylex.props(styles.col)}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <PraxisText size="xs" color="secondary">
          {t('filters.fileSizeRange')}
        </PraxisText>
        <PraxisSelect<SizeUnit>
          size="sm"
          ariaLabel="Size unit"
          value={unit}
          options={[
            { value: 'B', label: 'B' },
            { value: 'KB', label: 'KB' },
            { value: 'MB', label: 'MB' },
            { value: 'GB', label: 'GB' },
          ]}
          onChange={setUnit}
        />
      </div>
      <div {...stylex.props(styles.numRow)}>
        <input
          type="number"
          placeholder={`Min (${unit})`}
          value={filters.minSizeBytes !== null ? Math.round(filters.minSizeBytes / mult) : ''}
          onChange={(e) =>
            onChange({ minSizeBytes: e.target.value ? Number(e.target.value) * mult : null })
          }
          {...stylex.props(styles.numInput)}
        />
        <span>-</span>
        <input
          type="number"
          placeholder={`Max (${unit})`}
          value={filters.maxSizeBytes !== null ? Math.round(filters.maxSizeBytes / mult) : ''}
          onChange={(e) =>
            onChange({ maxSizeBytes: e.target.value ? Number(e.target.value) * mult : null })
          }
          {...stylex.props(styles.numInput)}
        />
      </div>
      <div {...stylex.props(styles.twoColGrid)}>
        <button
          type="button"
          onClick={() => onChange({ minSizeBytes: null, maxSizeBytes: 100 * 1024 })}
          {...stylex.props(styles.pillBtn)}
        >
          Tiny (&lt;100KB)
        </button>
        <button
          type="button"
          onClick={() => onChange({ minSizeBytes: 100 * 1024, maxSizeBytes: 1024 * 1024 })}
          {...stylex.props(styles.pillBtn)}
        >
          Small (100K-1MB)
        </button>
        <button
          type="button"
          onClick={() => onChange({ minSizeBytes: 1024 * 1024, maxSizeBytes: 25 * 1024 * 1024 })}
          {...stylex.props(styles.pillBtn)}
        >
          Medium (1-25MB)
        </button>
        <button
          type="button"
          onClick={() => onChange({ minSizeBytes: 25 * 1024 * 1024, maxSizeBytes: null })}
          {...stylex.props(styles.pillBtn)}
        >
          Large (&gt;25MB)
        </button>
      </div>
    </div>
  );
};

const TRI_OPTIONS: ReadonlyArray<{ value: TriFlag; label: string }> = [
  { value: 'any', label: 'Any' },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

export const ContentFilterControl: React.FC<{
  filters: ActiveFiltersState;
  onChange: (patch: Partial<ActiveFiltersState>) => void;
}> = ({ filters, onChange }) => {
  const { t } = useI18n();
  return (
  <div {...stylex.props(styles.col)}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <PraxisText size="xs" color="secondary">
        {t('filters.hasNote')}
      </PraxisText>
      <PraxisSegmented<TriFlag>
        ariaLabel="Has note"
        value={filters.hasNote}
        onChange={(hasNote) => onChange({ hasNote })}
        options={[...TRI_OPTIONS]}
      />
    </div>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <PraxisText size="xs" color="secondary">
        {t('filters.hasLinks')}
      </PraxisText>
      <PraxisSegmented<TriFlag>
        ariaLabel="Has links"
        value={filters.hasLinks}
        onChange={(hasLinks) => onChange({ hasLinks })}
        options={[...TRI_OPTIONS]}
      />
    </div>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <PraxisText size="xs" color="secondary">
        {t('filters.hasComments')}
      </PraxisText>
      <PraxisSegmented<TriFlag>
        ariaLabel="Has comments"
        value={filters.hasComments}
        onChange={(hasComments) => onChange({ hasComments })}
        options={[...TRI_OPTIONS]}
      />
    </div>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <PraxisText size="xs" color="secondary">
        {t('filters.hasRelations')}
      </PraxisText>
      <PraxisSegmented<TriFlag>
        ariaLabel="Has relations"
        value={filters.hasRelations}
        onChange={(hasRelations) => onChange({ hasRelations })}
        options={[...TRI_OPTIONS]}
      />
    </div>
  </div>
  );
};

export const CustomFieldsFilterControl: React.FC<{
  filters: ActiveFiltersState;
  fieldDefs: CustomFieldDefDto[];
  onChange: (patch: Partial<ActiveFiltersState>) => void;
}> = ({ filters, fieldDefs, onChange }) => {
  const { t } = useI18n();
  const [selectedKey, setSelectedKey] = useState(fieldDefs[0]?.key ?? '');
  const [op, setOp] = useState<'contains' | 'eq' | 'gte' | 'lte' | 'exists'>('contains');
  const [val, setVal] = useState('');

  useEffect(() => {
    if (!selectedKey && fieldDefs[0]?.key) setSelectedKey(fieldDefs[0].key);
  }, [selectedKey, fieldDefs]);

  if (fieldDefs.length === 0) {
    return (
      <PraxisText size="xs" color="secondary">
        {t('filters.noFields')}
      </PraxisText>
    );
  }

  return (
    <div {...stylex.props(styles.col)}>
      <div {...stylex.props(styles.numRow)}>
        <PraxisSelect
          size="sm"
          ariaLabel="Custom field"
          value={selectedKey}
          onChange={setSelectedKey}
          options={fieldDefs.map((d) => ({ value: d.key, label: `${d.label} (${d.field_type})` }))}
        />
        <PraxisSelect
          size="sm"
          ariaLabel="Match operator"
          value={op}
          onChange={(v) => setOp(v as typeof op)}
          options={[
            { value: 'contains', label: 'Contains' },
            { value: 'eq', label: 'Equals' },
            { value: 'gte', label: '>=' },
            { value: 'lte', label: '<=' },
            { value: 'exists', label: 'Has Value' },
          ]}
        />
      </div>
      {op !== 'exists' && (
        <PraxisTextInput
          value={val}
          onChange={setVal}
          placeholder="Value to match..."
          ariaLabel="Custom field filter value"
        />
      )}
      <PraxisButton
        label="Add Field Rule"
        variant="secondary"
        isDisabled={!selectedKey || (op !== 'exists' && !val.trim())}
        onClick={() => {
          const next = [
            ...filters.customFields.filter((f) => !(f.key === selectedKey && f.op === op)),
            { key: selectedKey, value: op === 'exists' ? '*' : val.trim(), op },
          ];
          onChange({ customFields: next });
          setVal('');
        }}
      />
      {filters.customFields.length > 0 && (
        <div {...stylex.props(styles.chipGrid)}>
          {filters.customFields.map((cf, i) => (
            <button
              key={`${cf.key}-${cf.op}-${i}`}
              type="button"
              onClick={() =>
                onChange({ customFields: filters.customFields.filter((_, idx) => idx !== i) })
              }
              {...stylex.props(styles.pillBtn, styles.pillBtnActive)}
            >
              {cf.key} {cf.op ?? 'contains'} {cf.value} ×
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
