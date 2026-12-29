import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Download, Folder } from 'lucide-react';
import { PraxisButton, PraxisSegmented, PraxisSlider, PraxisText, PraxisTextInput } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport } from '../transport';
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
    title: 'Content & Cards',
    items: [
      { key: 'thumbnailBg', label: 'Thumbnail BG' },
      { key: 'selectionBg', label: 'Selection Fill' },
      { key: 'hoverBg', label: 'Hover Fill' },
    ],
  },
  {
    title: 'Action & State',
    items: [
      { key: 'accentPrimary', label: 'Accent Primary' },
      { key: 'warningColor', label: 'Warning State' },
    ],
  },
  {
    title: 'Elements & Tree',
    items: [
      { key: 'textPrimary', label: 'Text Primary' },
      { key: 'textSecondary', label: 'Text Secondary' },
      { key: 'textMuted', label: 'Text Muted' },
      { key: 'folderColor', label: 'Folder Tint' },
      { key: 'treeLine', label: 'Tree Connector' },
    ],
  },
  {
    title: 'Popups & Menus',
    items: [
      { key: 'popupSurface', label: 'Popover Surface' },
      { key: 'contextMenuSurface', label: 'Context Menu BG' },
    ],
  },
  {
    title: 'Lightbox & Markup',
    items: [
      { key: 'lightboxMatte', label: 'Media Matte' },
      { key: 'lightboxChrome', label: 'Chrome' },
      { key: 'lightboxPanel', label: 'Panels' },
      { key: 'lightboxBorder', label: 'Borders' },
      { key: 'lightboxOverlayText', label: 'Overlay Text' },
      { key: 'lightboxAnnotation', label: 'Markup Accent' },
    ],
  },
];

function parseColorToHsv(input: string): { h: number; s: number; v: number; a: number } {
  const s = input.trim();
  let r = 71;
  let g = 158;
  let b = 245;
  let a = 1;
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(s)) {
    r = parseInt(s.slice(1, 3), 16);
    g = parseInt(s.slice(3, 5), 16);
    b = parseInt(s.slice(5, 7), 16);
    if (s.length === 9) a = parseInt(s.slice(7, 9), 16) / 255;
  } else {
    const m = s.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([0-9.]+))?\)/i);
    if (m) {
      r = Math.min(255, Number(m[1]));
      g = Math.min(255, Number(m[2]));
      b = Math.min(255, Number(m[3]));
      a = m[4] !== undefined ? Math.max(0, Math.min(1, Number(m[4]))) : 1;
    }
  }
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  return { h, s: max === 0 ? 0 : (d / max) * 100, v: max * 100, a };
}

function hsvToRgbaString(h: number, s: number, v: number, a: number): string {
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
  const R = Math.round((r + m) * 255);
  const G = Math.round((g + m) * 255);
  const B = Math.round((b + m) * 255);
  if (a >= 0.995) {
    return `#${R.toString(16).padStart(2, '0')}${G.toString(16).padStart(2, '0')}${B.toString(16).padStart(2, '0')}`;
  }
  return `rgba(${R}, ${G}, ${B}, ${a.toFixed(2)})`;
}

const RgbaPicker: React.FC<{ value: string; onChange: (val: string) => void }> = ({
  value,
  onChange,
}) => {
  const [hsv, setHsv] = useState(() => parseColorToHsv(value));
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const alphaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setHsv(parseColorToHsv(value));
  }, [value]);

  const attachDrag = (fn: (ev: MouseEvent) => void) => {
    const up = () => {
      window.removeEventListener('mousemove', fn);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', fn);
    window.addEventListener('mouseup', up);
  };

  const applySv = (ev: MouseEvent | React.MouseEvent) => {
    const rect = svRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const nextS = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100));
    const nextV = Math.max(0, Math.min(100, (1 - (ev.clientY - rect.top) / rect.height) * 100));
    setHsv((prev) => {
      const next = { ...prev, s: nextS, v: nextV };
      onChange(hsvToRgbaString(next.h, next.s, next.v, next.a));
      return next;
    });
  };

  const applyHue = (ev: MouseEvent | React.MouseEvent) => {
    const rect = hueRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const nextH = Math.max(0, Math.min(359.9, ((ev.clientX - rect.left) / rect.width) * 360));
    setHsv((prev) => {
      const next = { ...prev, h: nextH };
      onChange(hsvToRgbaString(next.h, next.s, next.v, next.a));
      return next;
    });
  };

  const applyAlpha = (ev: MouseEvent | React.MouseEvent) => {
    const rect = alphaRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const nextA = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    setHsv((prev) => {
      const next = { ...prev, a: nextA };
      onChange(hsvToRgbaString(next.h, next.s, next.v, next.a));
      return next;
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, userSelect: 'none' }}>
      <div
        ref={svRef}
        onMouseDown={(e) => {
          applySv(e);
          attachDrag(applySv);
        }}
        style={{
          position: 'relative',
          height: 112,
          borderRadius: 8,
          cursor: 'crosshair',
          overflow: 'hidden',
          border: `1px solid ${praxisVars.borderSubtle}`,
          backgroundColor: `hsl(${hsv.h}, 100%, 50%)`,
        }}
      >
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to right, #fff, transparent)' }} />
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, #000, transparent)' }} />
        <div
          style={{
            position: 'absolute',
            left: `${hsv.s}%`,
            top: `${100 - hsv.v}%`,
            width: 12,
            height: 12,
            borderRadius: '999px',
            border: '2px solid #fff',
            boxShadow: '0 0 4px rgba(0,0,0,0.7)',
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'none',
          }}
        />
      </div>

      <div
        ref={hueRef}
        onMouseDown={(e) => {
          applyHue(e);
          attachDrag(applyHue);
        }}
        style={{
          position: 'relative',
          height: 12,
          borderRadius: 6,
          cursor: 'pointer',
          background:
            'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: -1,
            bottom: -1,
            left: `${(hsv.h / 360) * 100}%`,
            width: 6,
            borderRadius: 3,
            backgroundColor: '#fff',
            boxShadow: '0 0 3px rgba(0,0,0,0.65)',
            transform: 'translateX(-50%)',
            pointerEvents: 'none',
          }}
        />
      </div>

      <div
        ref={alphaRef}
        onMouseDown={(e) => {
          applyAlpha(e);
          attachDrag(applyAlpha);
        }}
        style={{
          position: 'relative',
          height: 12,
          borderRadius: 6,
          cursor: 'pointer',
          background: `linear-gradient(to right, transparent, ${hsvToRgbaString(hsv.h, hsv.s, hsv.v, 1)}), repeating-conic-gradient(#555 0% 25%, #333 0% 50%) 50% / 10px 10px`,
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: -1,
            bottom: -1,
            left: `${hsv.a * 100}%`,
            width: 6,
            borderRadius: 3,
            backgroundColor: '#fff',
            boxShadow: '0 0 3px rgba(0,0,0,0.65)',
            transform: 'translateX(-50%)',
            pointerEvents: 'none',
          }}
        />
      </div>
    </div>
  );
};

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
    gridTemplateColumns: '115px 1fr 100px',
    height: '136px',
    borderRadius: '10px',
    overflow: 'hidden',
    borderWidth: '1px',
    borderStyle: 'solid',
  },
  editorGrid: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 230px',
    gap: '10px',
    alignItems: 'start',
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
    padding: '2px 4px',
    borderRadius: '5px',
    cursor: 'pointer',
  },
});

export const ThemeEditorPanel: React.FC<{
  theme: CustomThemeDef;
  onSave: (updated: CustomThemeDef) => void;
  onCancel: () => void;
}> = ({ theme, onSave, onCancel }) => {
  const [draft, setDraft] = useState<CustomThemeDef>(() => ({
    ...theme,
    tokens: { ...theme.tokens },
  }));
  const [activeKey, setActiveKey] = useState<keyof CustomThemeTokens>('accentPrimary');

  const setToken = (key: keyof CustomThemeTokens, value: string | number) => {
    setDraft((prev) => ({
      ...prev,
      tokens: { ...prev.tokens, [key]: value },
    }));
  };

  const handleSave = () => {
    const clean: CustomThemeDef = {
      ...draft,
      name: draft.name.trim() || 'Custom Theme',
    };
    void vaultTransport
      .dispatch('settings.save_theme', {
        id: clean.id,
        name: clean.name,
        tokens: clean.tokens,
      })
      .catch(() => {
        // Vault may be closed; preferencesStore still persists locally.
      });
    onSave(clean);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(draft.name || 'theme').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const t = draft.tokens;
  const bg = String(t.surfaceCanvas ?? (draft.colorMode === 'light' ? '#f3f4f6' : '#111318'));
  const panel = String(t.surfacePanel ?? (draft.colorMode === 'light' ? '#ffffff' : '#1c1f26'));
  const elev = String(t.surfaceElevated ?? (draft.colorMode === 'light' ? '#e5e7eb' : '#2a2e38'));
  const thumbBg = String(t.thumbnailBg ?? elev);
  const border = String(t.borderSubtle ?? 'rgba(255,255,255,0.12)');
  const accent = String(t.accentPrimary ?? '#479ef5');
  const folderTint = String(t.folderColor ?? accent);
  const treeLine = String(t.treeLine ?? border);
  const text = String(t.textPrimary ?? (draft.colorMode === 'light' ? '#111827' : '#f0f3f8'));
  const textSec = String(t.textSecondary ?? (draft.colorMode === 'light' ? '#4b5563' : '#9ea8b8'));
  const activeVal = String(t[activeKey] ?? accent);

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.topRow)}>
        <div style={{ flex: 1, minWidth: 160 }}>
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
          <PraxisButton
            label="Export JSON"
            variant="ghost"
            icon={<Download size={12} />}
            onClick={handleExportJson}
          />
          <PraxisButton label="Cancel" variant="ghost" onClick={onCancel} />
          <PraxisButton label="Save & Apply" variant="primary" onClick={handleSave} />
        </div>
      </div>

      {/* Live 3-pane mock workspace preview */}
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: folderTint, fontWeight: 600 }}>
            <Folder size={11} color={folderTint} />
            <span>Active</span>
          </div>
          <div style={{ marginLeft: 5, paddingLeft: 7, borderLeft: `1px solid ${treeLine}`, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ height: 6, width: '78%', borderRadius: 3, backgroundColor: textSec, opacity: 0.45 }} />
            <div style={{ height: 6, width: '62%', borderRadius: 3, backgroundColor: textSec, opacity: 0.3 }} />
          </div>
          <div style={{ marginTop: 'auto', height: 6, width: '50%', borderRadius: 3, backgroundColor: accent, opacity: 0.85 }} />
        </div>
        <div style={{ padding: 10, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              style={{
                borderRadius: 5,
                backgroundColor: thumbBg,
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

      <div {...stylex.props(styles.editorGrid)}>
        <div {...stylex.props(styles.groupGrid)}>
          {TOKEN_GROUPS.map((group) => (
            <div key={group.title} {...stylex.props(styles.tokenCard)}>
              <PraxisText size="xs" weight="semibold">
                {group.title}
              </PraxisText>
              {group.items.map((item) => {
                const rawVal = String(t[item.key] ?? '');
                const isSelected = activeKey === item.key;
                return (
                  <div
                    key={item.key}
                    onClick={() => setActiveKey(item.key)}
                    {...stylex.props(styles.tokenRow)}
                    style={{
                      backgroundColor: isSelected ? praxisVars.accentSoft : 'transparent',
                    }}
                  >
                    <PraxisText size="xs" color={isSelected ? 'primary' : 'secondary'}>
                      {item.label}
                    </PraxisText>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        style={{
                          width: 18,
                          height: 16,
                          borderRadius: 4,
                          border: `1px solid ${praxisVars.borderStrong}`,
                          backgroundColor: rawVal || '#222630',
                          flexShrink: 0,
                        }}
                      />
                      <input
                        type="text"
                        value={rawVal}
                        onFocus={() => setActiveKey(item.key)}
                        onChange={(e) => setToken(item.key, e.target.value)}
                        placeholder="#rrggbb"
                        aria-label={`${item.label} value`}
                        style={{
                          width: 108,
                          fontSize: 10.5,
                          fontFamily: praxisVars.fontMono,
                          padding: '2px 5px',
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
            HSV + Alpha Picker
          </PraxisText>
          <PraxisText type="code" size="xs" color="secondary">
            {activeKey}
          </PraxisText>
          <RgbaPicker value={activeVal} onChange={(val) => setToken(activeKey, val)} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 24,
                height: 20,
                borderRadius: 5,
                border: `1px solid ${praxisVars.borderStrong}`,
                backgroundColor: activeVal,
                flexShrink: 0,
              }}
            />
            <PraxisText type="code" size="xs" color="secondary">
              {activeVal}
            </PraxisText>
          </div>
        </div>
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
