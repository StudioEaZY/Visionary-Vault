import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Folder } from 'lucide-react';
import { PraxisButton, PraxisSegmented, PraxisSlider, PraxisText, PraxisTextInput } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { CustomThemeDef, CustomThemeTokens } from '../store/preferencesStore';

const TOKEN_GROUPS: Array<{
  title: string;
  items: Array<{ key: keyof CustomThemeTokens; label: string }>;
}> = [
  {
    title: 'Core Surfaces',
    items: [
      { key: 'surfaceCanvas', label: 'Canvas Background' },
      { key: 'surfacePanel', label: 'Panel Surface' },
      { key: 'surfaceElevated', label: 'Elevated Surface' },
      { key: 'surfaceInset', label: 'Inset / Input' },
      { key: 'borderSubtle', label: 'Border Subtle' },
      { key: 'borderStrong', label: 'Border Strong' },
    ],
  },
  {
    title: 'Typography & Accent',
    items: [
      { key: 'accentPrimary', label: 'Accent Primary' },
      { key: 'textPrimary', label: 'Text Primary' },
      { key: 'textSecondary', label: 'Text Secondary' },
      { key: 'textMuted', label: 'Text Muted' },
    ],
  },
];

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  topRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    flexWrap: 'wrap',
  },
  previewShell: {
    display: 'grid',
    gridTemplateColumns: '110px 1fr 96px',
    height: '132px',
    borderRadius: '10px',
    overflow: 'hidden',
    borderWidth: '1px',
    borderStyle: 'solid',
  },
  groupGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '10px',
  },
  tokenCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
  },
  tokenRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
});

function toHexFallback(val: unknown, fallback: string): string {
  if (typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val)) return val;
  return fallback;
}

export const ThemeEditorPanel: React.FC<{
  theme: CustomThemeDef;
  onSave: (updated: CustomThemeDef) => void;
  onCancel: () => void;
}> = ({ theme, onSave, onCancel }) => {
  const [draft, setDraft] = useState<CustomThemeDef>(() => ({
    ...theme,
    tokens: { ...theme.tokens },
  }));

  const setToken = (key: keyof CustomThemeTokens, value: string | number) => {
    setDraft((prev) => ({
      ...prev,
      tokens: { ...prev.tokens, [key]: value },
    }));
  };

  const t = draft.tokens;
  const bg = String(t.surfaceCanvas ?? (draft.colorMode === 'light' ? '#f3f4f6' : '#111318'));
  const panel = String(t.surfacePanel ?? (draft.colorMode === 'light' ? '#ffffff' : '#1c1f26'));
  const elev = String(t.surfaceElevated ?? (draft.colorMode === 'light' ? '#e5e7eb' : '#2a2e38'));
  const border = String(t.borderSubtle ?? 'rgba(255,255,255,0.12)');
  const accent = String(t.accentPrimary ?? '#479ef5');
  const text = String(t.textPrimary ?? (draft.colorMode === 'light' ? '#111827' : '#f0f3f8'));
  const textSec = String(t.textSecondary ?? (draft.colorMode === 'light' ? '#4b5563' : '#9ea8b8'));

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.topRow)}>
        <div style={{ flex: 1, minWidth: 180 }}>
          <PraxisTextInput
            value={draft.name}
            onChange={(name) => setDraft((prev) => ({ ...prev, name }))}
            placeholder="Theme name..."
            ariaLabel="Theme name"
          />
        </div>
        <PraxisSegmented<'dark' | 'light'>
          ariaLabel="Theme base mode"
          value={draft.colorMode}
          onChange={(colorMode) => setDraft((prev) => ({ ...prev, colorMode }))}
          options={[
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
          ]}
        />
        <div style={{ display: 'flex', gap: 6 }}>
          <PraxisButton label="Cancel" variant="ghost" onClick={onCancel} />
          <PraxisButton
            label="Save & Apply"
            variant="primary"
            onClick={() => onSave({ ...draft, name: draft.name.trim() || 'Custom Theme' })}
          />
        </div>
      </div>

      {/* Live 3-pane mock UI preview */}
      <div {...stylex.props(styles.previewShell)} style={{ backgroundColor: bg, borderColor: border }}>
        <div
          style={{
            backgroundColor: panel,
            borderRight: `1px solid ${border}`,
            padding: 8,
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: accent, fontWeight: 600 }}>
            <Folder size={11} color={accent} />
            <span>Active</span>
          </div>
          <div style={{ height: 6, width: '78%', borderRadius: 3, backgroundColor: textSec, opacity: 0.45 }} />
          <div style={{ height: 6, width: '62%', borderRadius: 3, backgroundColor: textSec, opacity: 0.3 }} />
          <div style={{ marginTop: 'auto', height: 6, width: '50%', borderRadius: 3, backgroundColor: accent, opacity: 0.8 }} />
        </div>
        <div style={{ padding: 10, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              style={{
                borderRadius: 5,
                backgroundColor: elev,
                border: i === 1 ? `2px solid ${accent}` : `1px solid ${border}`,
              }}
            />
          ))}
        </div>
        <div
          style={{
            backgroundColor: panel,
            borderLeft: `1px solid ${border}`,
            padding: 8,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ fontSize: 10, fontWeight: 700, color: text }}>Inspector</div>
          <div style={{ height: 28, borderRadius: 4, backgroundColor: elev }} />
          <div style={{ height: 6, width: '85%', borderRadius: 3, backgroundColor: textSec, opacity: 0.4 }} />
          <div style={{ height: 6, width: '60%', borderRadius: 3, backgroundColor: accent }} />
        </div>
      </div>

      <div {...stylex.props(styles.groupGrid)}>
        {TOKEN_GROUPS.map((group) => (
          <div key={group.title} {...stylex.props(styles.tokenCard)}>
            <PraxisText size="xs" weight="semibold">
              {group.title}
            </PraxisText>
            {group.items.map((item) => {
              const rawVal = String(t[item.key] ?? '');
              const swatch = toHexFallback(t[item.key], item.key === 'accentPrimary' ? '#479ef5' : '#1c1f26');
              return (
                <div key={item.key} {...stylex.props(styles.tokenRow)}>
                  <PraxisText size="xs" color="secondary">
                    {item.label}
                  </PraxisText>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="color"
                      aria-label={item.label}
                      value={swatch}
                      onChange={(e) => setToken(item.key, e.target.value)}
                      style={{ width: 22, height: 20, padding: 0, border: 'none', background: 'none', cursor: 'pointer' }}
                    />
                    <input
                      type="text"
                      value={rawVal}
                      onChange={(e) => setToken(item.key, e.target.value)}
                      placeholder={swatch}
                      aria-label={`${item.label} value`}
                      style={{
                        width: 112,
                        fontSize: 11,
                        fontFamily: praxisVars.fontMono,
                        padding: '2px 6px',
                        borderRadius: 5,
                        border: `1px solid ${praxisVars.borderSubtle}`,
                        backgroundColor: praxisVars.surfaceCanvas,
                        color: praxisVars.textPrimary,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div {...stylex.props(styles.tokenCard)}>
        <PraxisText size="xs" weight="semibold">
          Popups &amp; Surface Blur
        </PraxisText>
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          <div style={{ width: 210 }}>
            <PraxisSlider
              label="Popup Opacity"
              min={35}
              max={100}
              step={1}
              unit="%"
              value={Math.round(Number(t.popupAlpha ?? 0.96) * 100)}
              onChange={(v) => setToken('popupAlpha', v / 100)}
            />
          </div>
          <div style={{ width: 210 }}>
            <PraxisSlider
              label="Popup Blur"
              min={0}
              max={40}
              step={1}
              unit="px"
              value={Math.round(Number(t.popupBlur ?? 26))}
              onChange={(v) => setToken('popupBlur', Math.round(v))}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
