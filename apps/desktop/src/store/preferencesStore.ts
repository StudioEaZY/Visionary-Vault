import { create } from 'zustand';
import type { AnchorPoint } from '@praxis/core';
import { DEFAULT_SHORTCUTS } from '../keyboard/shortcuts';

export type PasteBehavior = 'default' | 'uncategorized' | 'ask';
export type DensityPreference = 'comfortable' | 'compact';
export type TrashPreference = 'today' | '14d' | 'forever';
export type HoverPreviewMode = 'off' | 'near-card' | 'anchored';
export type HoverPreviewAnchor = AnchorPoint;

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
  shortcuts: Record<string, string>;
}

const STORAGE_KEY = 'vvault.appPreferences.v1';

const DEFAULT_APP_PREFERENCES: AppPreferences = {
  pasteBehavior: 'default',
  confirmDeletions: false,
  trashDefaultPolicy: '14d',
  density: 'comfortable',
  popupAlpha: 0.96,
  popupBlur: 26,
  salvageColumns: 3,
  salvageMaxWidth: 300,
  salvageGap: 18,
  accentColor: null,
  atmosphereEnabled: true,
  atmosphereIntensity: 0.55,
  hoverPreviewMode: 'off',
  hoverPreviewAnchor: 'bottom-right',
  shortcuts: { ...DEFAULT_SHORTCUTS },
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
    confirmDeletions: value.confirmDeletions === true,
    trashDefaultPolicy:
      value.trashDefaultPolicy === 'today' || value.trashDefaultPolicy === 'forever'
        ? value.trashDefaultPolicy
        : '14d',
    density: value.density === 'compact' ? 'compact' : 'comfortable',
    popupAlpha: clamp(Number(value.popupAlpha ?? DEFAULT_APP_PREFERENCES.popupAlpha), 0.35, 1),
    popupBlur: clamp(Number(value.popupBlur ?? DEFAULT_APP_PREFERENCES.popupBlur), 0, 40),
    salvageColumns: Math.round(
      clamp(Number(value.salvageColumns ?? DEFAULT_APP_PREFERENCES.salvageColumns), 1, 4),
    ),
    salvageMaxWidth: Math.round(
      clamp(Number(value.salvageMaxWidth ?? DEFAULT_APP_PREFERENCES.salvageMaxWidth), 220, 520),
    ),
    salvageGap: Math.round(
      clamp(Number(value.salvageGap ?? DEFAULT_APP_PREFERENCES.salvageGap), 6, 40),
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
    shortcuts: {
      ...DEFAULT_SHORTCUTS,
      ...Object.fromEntries(
        Object.entries(value.shortcuts ?? {}).filter(
          ([key, binding]) => typeof key === 'string' && typeof binding === 'string',
        ),
      ),
    },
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
