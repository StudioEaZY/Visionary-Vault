import { create } from 'zustand';
import type { AnchorPoint } from '@praxis/core';
import { DEFAULT_SHORTCUTS } from '../keyboard/shortcuts';
import type { TrashPolicy } from '../transport';
import {
  ALL_MATERIAL_SHAPE_IDS,
  type MaterialShapeId,
} from '../styles/materialExpressiveShapes';

export type PasteBehavior = 'default' | 'uncategorized' | 'ask';
export type DropPolicy = 'smart' | 'copy' | 'track';
export type LooseDropNudgeMode = 'dialog' | 'toast' | 'off';
export type DensityPreference = 'comfortable' | 'compact';
export type TrashPreference = TrashPolicy;
export type HoverPreviewMode = 'off' | 'near-card' | 'anchored';
export type HoverPreviewAnchor = AnchorPoint;
export type InspectorTab = 'details' | 'tags' | 'folders' | 'ai' | 'fields' | 'properties';
export type PaletteSwatchShape = 'pill' | 'circle' | 'rounded' | 'expressive';
export type ExpressiveRandomizeTiming = 'per_asset' | 'per_swatch' | 'on_hover';

export interface ThemeVisualOptions {
  colorMode?: 'dark' | 'light';
  density?: DensityPreference;
  atmosphereEnabled?: boolean;
  paletteSwatchShape?: PaletteSwatchShape;
  expressiveSelectedShapes?: MaterialShapeId[];
  expressiveRandomizeTiming?: ExpressiveRandomizeTiming;
  expressiveAnimations?: boolean;
  popupAlpha?: number;
  popupBlur?: number;
}

export interface CustomThemeTokens {
  accentPrimary?: string;
  surfaceCanvas?: string;
  surfacePanel?: string;
  surfaceStage?: string;
  surfaceElevated?: string;
  surfaceInset?: string;
  borderSubtle?: string;
  borderStrong?: string;
  textPrimary?: string;
  textSecondary?: string;
  textMuted?: string;
  thumbnailBg?: string;
  selectionBg?: string;
  hoverBg?: string;
  warningColor?: string;
  folderColor?: string;
  treeLine?: string;
  popupSurface?: string;
  contextMenuSurface?: string;
  lightboxMatte?: string;
  lightboxChrome?: string;
  lightboxPanel?: string;
  lightboxBorder?: string;
  lightboxOverlayText?: string;
  lightboxAnnotation?: string;
  popupAlpha?: number;
  popupBlur?: number;
  [key: string]: string | number | undefined;
}

export interface CustomThemeDef {
  id: string;
  name: string;
  colorMode: 'dark' | 'light';
  isAi?: boolean;
  tokens: CustomThemeTokens;
  visualOptions?: ThemeVisualOptions;
}

export const BUILT_IN_THEMES: CustomThemeDef[] = [
  {
    id: 'visionary-dark',
    name: 'Visionary Dark',
    colorMode: 'dark',
    tokens: {
      accentPrimary: '#479ef5',
      surfaceCanvas: '#111318',
      surfacePanel: '#1c1f26',
      surfaceElevated: '#2a2e38',
      surfaceInset: '#161920',
      borderSubtle: 'rgba(255,255,255,0.11)',
      borderStrong: 'rgba(255,255,255,0.22)',
      textPrimary: '#f0f3f8',
      textSecondary: '#9ea8b8',
      textMuted: '#6f7889',
      lightboxMatte: '#0c0e13',
      lightboxChrome: '#171a21',
      lightboxPanel: '#1d212a',
      lightboxBorder: '#343a47',
      lightboxOverlayText: '#f5f7fb',
      lightboxAnnotation: '#ffb347',
      popupAlpha: 0.96,
      popupBlur: 26,
    },
  },
  {
    id: 'studio-amber-dark',
    name: 'Visionary Amber',
    colorMode: 'dark',
    tokens: {
      accentPrimary: '#f8d352',
      surfaceCanvas: '#121317',
      surfacePanel: '#1f2024',
      surfaceElevated: '#2a2d34',
      surfaceInset: '#18191d',
      borderSubtle: 'rgba(255,255,255,0.10)',
      borderStrong: 'rgba(255,255,255,0.20)',
      textPrimary: '#e2e8f0',
      textSecondary: '#94a3b8',
      textMuted: '#64748b',
      lightboxMatte: '#0d0f12',
      lightboxChrome: '#18191d',
      lightboxPanel: '#202228',
      lightboxBorder: '#3b3e48',
      lightboxOverlayText: '#f1f5f9',
      lightboxAnnotation: '#f8d352',
      popupAlpha: 0.92,
      popupBlur: 24,
    },
  },
  {
    id: 'clean-light',
    name: 'Clean Light',
    colorMode: 'light',
    tokens: {
      accentPrimary: '#3b82f6',
      surfaceCanvas: '#f3f4f6',
      surfacePanel: '#ffffff',
      surfaceElevated: '#e5e7eb',
      surfaceInset: '#f9fafb',
      borderSubtle: '#d1d5db',
      borderStrong: '#9ca3af',
      textPrimary: '#111827',
      textSecondary: '#4b5563',
      textMuted: '#6b7280',
      lightboxMatte: '#e6eaf0',
      lightboxChrome: '#ffffff',
      lightboxPanel: '#f8fafc',
      lightboxBorder: '#b7c1cf',
      lightboxOverlayText: '#17202b',
      lightboxAnnotation: '#9a4d00',
      popupAlpha: 0.98,
      popupBlur: 12,
    },
  },
];

const VALID_INSPECTOR_TABS: InspectorTab[] = [
  'details',
  'tags',
  'folders',
  'ai',
  'fields',
  'properties',
];

const VALID_TRASH_POLICIES: TrashPreference[] = ['today', '7d', '14d', '30d', '60d', 'forever'];

const HOVER_PREVIEW_ANCHORS: HoverPreviewAnchor[] = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

interface AppPreferences {
  pasteBehavior: PasteBehavior;
  dropPolicy: DropPolicy;
  looseDropNudgeMode: LooseDropNudgeMode;
  confirmDeletions: boolean;
  trashDefaultPolicy: TrashPreference;
  density: DensityPreference;
  popupAlpha: number;
  popupBlur: number;
  salvageColumns: number;
  salvageMaxWidth: number;
  salvageGap: number;
  accentColor: string | null;
  atmosphereEnabled: boolean;
  atmosphereIntensity: number;
  hoverPreviewMode: HoverPreviewMode;
  hoverPreviewAnchor: HoverPreviewAnchor;
  inspectorTabs: InspectorTab[];
  paletteSwatchShape: PaletteSwatchShape;
  expressiveSelectedShapes: MaterialShapeId[];
  expressiveRandomizeTiming: ExpressiveRandomizeTiming;
  expressiveAnimations: boolean;
  activeThemeId: string | null;
  customThemes: CustomThemeDef[];
  shortcuts: Record<string, string>;
  labsPsdEngine: 'legacy' | 'craft_psd';
  labsCanvasMode: boolean;
}

const STORAGE_KEY = 'vvault.appPreferences.v1';

const DEFAULT_APP_PREFERENCES: AppPreferences = {
  pasteBehavior: 'default',
  dropPolicy: 'smart',
  looseDropNudgeMode: 'dialog',
  confirmDeletions: true,
  trashDefaultPolicy: '14d',
  density: 'comfortable',
  popupAlpha: 0.96,
  popupBlur: 26,
  salvageColumns: 0,
  salvageMaxWidth: 350,
  salvageGap: 48,
  accentColor: null,
  atmosphereEnabled: true,
  atmosphereIntensity: 0.55,
  hoverPreviewMode: 'off',
  hoverPreviewAnchor: 'bottom-right',
  inspectorTabs: ['details'],
  paletteSwatchShape: 'pill',
  expressiveSelectedShapes: [...ALL_MATERIAL_SHAPE_IDS],
  expressiveRandomizeTiming: 'per_swatch',
  expressiveAnimations: true,
  activeThemeId: 'visionary-dark',
  customThemes: [],
  shortcuts: { ...DEFAULT_SHORTCUTS },
  labsPsdEngine: 'legacy',
  labsCanvasMode: false,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function sanitize(value: Partial<AppPreferences>): AppPreferences {
  return {
    pasteBehavior:
      value.pasteBehavior === 'uncategorized' || value.pasteBehavior === 'ask'
        ? value.pasteBehavior
        : 'default',
    dropPolicy:
      value.dropPolicy === 'copy' || value.dropPolicy === 'track'
        ? value.dropPolicy
        : 'smart',
    looseDropNudgeMode:
      value.looseDropNudgeMode === 'toast' || value.looseDropNudgeMode === 'off'
        ? value.looseDropNudgeMode
        : 'dialog',
    confirmDeletions: value.confirmDeletions === true,
    trashDefaultPolicy: VALID_TRASH_POLICIES.includes(value.trashDefaultPolicy as TrashPreference)
      ? (value.trashDefaultPolicy as TrashPreference)
      : '14d',
    density: value.density === 'compact' ? 'compact' : 'comfortable',
    popupAlpha: clamp(Number(value.popupAlpha ?? DEFAULT_APP_PREFERENCES.popupAlpha), 0.35, 1),
    popupBlur: clamp(Number(value.popupBlur ?? DEFAULT_APP_PREFERENCES.popupBlur), 0, 40),
    salvageColumns: Math.round(
      clamp(Number(value.salvageColumns ?? DEFAULT_APP_PREFERENCES.salvageColumns), 0, 6),
    ),
    salvageMaxWidth: Math.round(
      clamp(Number(value.salvageMaxWidth ?? DEFAULT_APP_PREFERENCES.salvageMaxWidth), 200, 800),
    ),
    salvageGap: Math.round(
      clamp(Number(value.salvageGap ?? DEFAULT_APP_PREFERENCES.salvageGap), 16, 128),
    ),
    accentColor:
      typeof value.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.accentColor)
        ? value.accentColor
        : null,
    atmosphereEnabled: value.atmosphereEnabled !== false,
    atmosphereIntensity: clamp(
      Number(value.atmosphereIntensity ?? DEFAULT_APP_PREFERENCES.atmosphereIntensity),
      0,
      1,
    ),
    hoverPreviewMode:
      value.hoverPreviewMode === 'near-card' || value.hoverPreviewMode === 'anchored'
        ? value.hoverPreviewMode
        : 'off',
    hoverPreviewAnchor: HOVER_PREVIEW_ANCHORS.includes(value.hoverPreviewAnchor as HoverPreviewAnchor)
      ? (value.hoverPreviewAnchor as HoverPreviewAnchor)
      : 'bottom-right',
    inspectorTabs: (() => {
      if (!Array.isArray(value.inspectorTabs)) return ['details'];
      const cleaned = value.inspectorTabs.filter((t): t is InspectorTab =>
        VALID_INSPECTOR_TABS.includes(t as InspectorTab),
      );
      return cleaned.length > 0 ? Array.from(new Set(cleaned)) : ['details'];
    })(),
    paletteSwatchShape:
      value.paletteSwatchShape === 'circle' ||
      value.paletteSwatchShape === 'rounded' ||
      value.paletteSwatchShape === 'expressive'
        ? value.paletteSwatchShape
        : 'pill',
    expressiveSelectedShapes: (() => {
      if (!Array.isArray(value.expressiveSelectedShapes)) return [...ALL_MATERIAL_SHAPE_IDS];
      const valid = value.expressiveSelectedShapes.filter((id): id is MaterialShapeId =>
        ALL_MATERIAL_SHAPE_IDS.includes(id as MaterialShapeId),
      );
      return valid.length > 0 ? Array.from(new Set(valid)) : [...ALL_MATERIAL_SHAPE_IDS];
    })(),
    expressiveRandomizeTiming:
      value.expressiveRandomizeTiming === 'per_asset' ||
      value.expressiveRandomizeTiming === 'on_hover'
        ? value.expressiveRandomizeTiming
        : 'per_swatch',
    expressiveAnimations: value.expressiveAnimations !== false,
    activeThemeId: typeof value.activeThemeId === 'string' ? value.activeThemeId : 'visionary-dark',
    customThemes: Array.isArray(value.customThemes)
      ? value.customThemes.filter(
          (t): t is CustomThemeDef =>
            Boolean(t) &&
            typeof t === 'object' &&
            typeof t.id === 'string' &&
            typeof t.name === 'string' &&
            (t.colorMode === 'dark' || t.colorMode === 'light') &&
            Boolean(t.tokens) &&
            typeof t.tokens === 'object',
        )
      : [],
    shortcuts: {
      ...DEFAULT_SHORTCUTS,
      ...Object.fromEntries(
        Object.entries(value.shortcuts ?? {}).filter(
          ([key, binding]) => typeof key === 'string' && typeof binding === 'string',
        ),
      ),
    },
    labsPsdEngine: value.labsPsdEngine === 'craft_psd' ? 'craft_psd' : 'legacy',
    labsCanvasMode: value.labsCanvasMode === true,
  };
}

function loadPreferences(): AppPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_APP_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APP_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<AppPreferences>;
    return sanitize({ ...DEFAULT_APP_PREFERENCES, ...parsed });
  } catch {
    return { ...DEFAULT_APP_PREFERENCES };
  }
}

interface PreferencesState {
  preferences: AppPreferences;
  update: (patch: Partial<AppPreferences>) => void;
  reset: () => void;
}

export const useAppPreferences = create<PreferencesState>((set, get) => ({
  preferences: loadPreferences(),
  update: (patch) => {
    const next = sanitize({ ...get().preferences, ...patch });
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // preferences still work for this session if storage is unavailable
    }
    set({ preferences: next });
  },
  reset: () => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    set({ preferences: { ...DEFAULT_APP_PREFERENCES } });
  },
}));
