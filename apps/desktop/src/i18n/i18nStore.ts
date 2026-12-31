import { useCallback, useMemo } from 'react';
import { create } from 'zustand';
import {
  BUILT_IN_LOCALES,
  EN_MESSAGES,
  builtInLocale,
  type MessageKey,
} from './catalog';

export type LocaleSource = 'built-in' | 'ai' | 'imported' | 'custom';

export type MessageCategoryId =
  | 'all'
  | 'sidebar'
  | 'gallery'
  | 'inspector'
  | 'filters'
  | 'menu'
  | 'modals'
  | 'views'
  | 'settings'
  | 'onboarding'
  | 'language'
  | 'common';

export const MESSAGE_CATEGORIES: ReadonlyArray<{ id: MessageCategoryId; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'sidebar', label: 'Navigation' },
  { id: 'gallery', label: 'Gallery' },
  { id: 'inspector', label: 'Inspector' },
  { id: 'filters', label: 'Filters' },
  { id: 'menu', label: 'Menus' },
  { id: 'modals', label: 'Modals' },
  { id: 'views', label: 'Views' },
  { id: 'settings', label: 'Settings' },
  { id: 'onboarding', label: 'Onboarding' },
  { id: 'language', label: 'Language' },
  { id: 'common', label: 'Common' },
];

export function messageCategoryOf(key: MessageKey): MessageCategoryId {
  const prefix = key.split('.')[0];
  if (prefix === 'view') return 'gallery';
  if (
    prefix === 'sidebar' ||
    prefix === 'gallery' ||
    prefix === 'inspector' ||
    prefix === 'filters' ||
    prefix === 'menu' ||
    prefix === 'modals' ||
    prefix === 'views' ||
    prefix === 'settings' ||
    prefix === 'onboarding' ||
    prefix === 'language' ||
    prefix === 'common'
  ) {
    return prefix;
  }
  return 'common';
}

interface CustomLocale {
  id: string;
  label: string;
  messages: Partial<Record<MessageKey, string>>;
}

export interface LocaleValidationSummary {
  messages: Partial<Record<MessageKey, string>>;
  valid: number;
  missing: string[];
  rejected: string[];
  unknown: string[];
}

export interface LocaleImportSummary extends LocaleValidationSummary {
  locale: string;
  label: string;
  overridesValid: number;
  error?: string;
}

interface PersistedI18n {
  locale: string;
  customLocales: CustomLocale[];
  overrides: Record<string, Partial<Record<MessageKey, string>>>;
  localeSources: Record<string, LocaleSource>;
  reviewedKeys: Record<string, string[]>;
}

interface I18nState extends PersistedI18n {
  setLocale: (locale: string) => void;
  upsertCustomLocale: (locale: CustomLocale, source?: LocaleSource) => void;
  removeCustomLocale: (id: string) => void;
  setOverride: (locale: string, key: MessageKey, value: string) => boolean;
  removeOverride: (locale: string, key: MessageKey) => void;
  markReviewed: (locale: string, key: MessageKey, reviewed: boolean) => void;
  setLocaleSource: (locale: string, source: LocaleSource) => void;
  importLocaleJson: (raw: string) => LocaleImportSummary;
  exportLocaleJson: () => string;
}

const STORAGE_KEY = 'vvault.i18n.v1';
export const messageKeys = Object.keys(EN_MESSAGES) as MessageKey[];

function placeholders(value: string): string[] {
  return Array.from(value.matchAll(/\{[A-Za-z0-9_]+\}/g), (match) => match[0]).sort();
}

export function isValidMessageValue(key: MessageKey, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const translated = value.trim();
  if (!translated) return false;
  const sourcePlaceholders = placeholders(EN_MESSAGES[key]);
  const targetPlaceholders = placeholders(translated);
  return (
    sourcePlaceholders.length === targetPlaceholders.length &&
    sourcePlaceholders.every((item, index) => item === targetPlaceholders[index])
  );
}

export function validateLocaleMessages(input: unknown): LocaleValidationSummary {
  const summary: LocaleValidationSummary = {
    messages: {},
    valid: 0,
    missing: [],
    rejected: [],
    unknown: [],
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    summary.missing = [...messageKeys];
    summary.unknown = ['<not an object>'];
    return summary;
  }
  const record = input as Record<string, unknown>;
  const known = new Set<string>(messageKeys);
  for (const key of Object.keys(record)) {
    if (!known.has(key)) summary.unknown.push(key);
  }
  for (const key of messageKeys) {
    if (!(key in record)) {
      summary.missing.push(key);
      continue;
    }
    const value = record[key];
    if (isValidMessageValue(key, value)) {
      summary.messages[key] = value.trim();
      summary.valid += 1;
    } else {
      summary.rejected.push(key);
    }
  }
  return summary;
}

function sanitizeLocale(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : 'en';
}

function sanitizeCustomLocales(input: unknown): CustomLocale[] {
  if (!Array.isArray(input)) return [];
  const result: CustomLocale[] = [];
  for (const candidate of input) {
    if (!candidate || typeof candidate !== 'object') continue;
    const raw = candidate as Record<string, unknown>;
    if (typeof raw.id !== 'string' || !raw.id.trim()) continue;
    if (typeof raw.label !== 'string' || !raw.label.trim()) continue;
    const validation = validateLocaleMessages(raw.messages);
    result.push({
      id: raw.id.trim(),
      label: raw.label.trim(),
      messages: validation.messages,
    });
  }
  return result;
}

function sanitizeOverrides(input: unknown): Record<string, Partial<Record<MessageKey, string>>> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const result: Record<string, Partial<Record<MessageKey, string>>> = {};
  for (const [locale, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const validation = validateLocaleMessages(raw);
    if (Object.keys(validation.messages).length > 0) {
      result[locale] = validation.messages;
    }
  }
  return result;
}

function sanitizeLocaleSources(input: unknown): Record<string, LocaleSource> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const result: Record<string, LocaleSource> = {};
  for (const [locale, val] of Object.entries(input as Record<string, unknown>)) {
    if (val === 'built-in' || val === 'ai' || val === 'imported' || val === 'custom') {
      result[locale] = val;
    }
  }
  return result;
}

function sanitizeReviewedKeys(input: unknown): Record<string, string[]> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const known = new Set<string>(messageKeys);
  const result: Record<string, string[]> = {};
  for (const [locale, val] of Object.entries(input as Record<string, unknown>)) {
    if (!Array.isArray(val)) continue;
    const clean = Array.from(new Set(val.filter((k): k is string => typeof k === 'string' && known.has(k))));
    if (clean.length > 0) result[locale] = clean;
  }
  return result;
}

function loadI18n(): PersistedI18n {
  const fallback: PersistedI18n = {
    locale: 'en',
    customLocales: [],
    overrides: {},
    localeSources: {},
    reviewedKeys: {},
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedI18n>;
    const locale = sanitizeLocale(parsed.locale);
    const customLocales = sanitizeCustomLocales(parsed.customLocales);
    const overrides = sanitizeOverrides(parsed.overrides);
    const localeSources = sanitizeLocaleSources(parsed.localeSources);
    const reviewedKeys = sanitizeReviewedKeys(parsed.reviewedKeys);
    const knownLocale = Boolean(builtInLocale(locale)) || customLocales.some((item) => item.id === locale);
    return {
      locale: knownLocale ? locale : 'en',
      customLocales,
      overrides,
      localeSources,
      reviewedKeys,
    };
  } catch {
    return fallback;
  }
}

function saveI18n(state: PersistedI18n): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        locale: state.locale,
        customLocales: state.customLocales,
        overrides: state.overrides,
        localeSources: state.localeSources,
        reviewedKeys: state.reviewedKeys,
      }),
    );
  } catch {
    // Locale still applies for this session when storage is unavailable.
  }
}

function translateFor(
  locale: string,
  key: MessageKey,
  vars: Record<string, string | number> | undefined,
  overrides: Record<string, Partial<Record<MessageKey, string>>>,
  customLocales: CustomLocale[],
): string {
  const override = overrides[locale]?.[key];
  const custom = customLocales.find((item) => item.id === locale)?.messages[key];
  const builtIn = builtInLocale(locale)?.messages[key];
  const source = EN_MESSAGES[key];
  const template =
    (typeof override === 'string' && override.trim() ? override : null) ??
    (typeof custom === 'string' && custom.trim() ? custom : null) ??
    (typeof builtIn === 'string' && builtIn.trim() ? builtIn : null) ??
    source;
  if (!vars) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

export const useI18nStore = create<I18nState>((set, get) => ({
  ...loadI18n(),
  setLocale: (locale) => {
    const next = sanitizeLocale(locale);
    const state = get();
    if (!builtInLocale(next) && !state.customLocales.some((item) => item.id === next)) return;
    set({ locale: next });
    saveI18n({ ...state, locale: next });
  },
  upsertCustomLocale: (locale, source = 'custom') => {
    const validation = validateLocaleMessages(locale.messages);
    const nextLocale: CustomLocale = {
      id: locale.id.trim(),
      label: locale.label.trim(),
      messages: validation.messages,
    };
    const state = get();
    const exists = state.customLocales.some((item) => item.id === nextLocale.id);
    const customLocales = exists
      ? state.customLocales.map((item) => (item.id === nextLocale.id ? nextLocale : item))
      : [...state.customLocales, nextLocale];
    const localeSources = { ...state.localeSources, [nextLocale.id]: source };
    set({ customLocales, localeSources });
    saveI18n({ ...state, customLocales, localeSources });
  },
  removeCustomLocale: (id) => {
    const state = get();
    const customLocales = state.customLocales.filter((item) => item.id !== id);
    const locale = state.locale === id ? 'en' : state.locale;
    const localeSources = { ...state.localeSources };
    delete localeSources[id];
    const reviewedKeys = { ...state.reviewedKeys };
    delete reviewedKeys[id];
    set({ customLocales, locale, localeSources, reviewedKeys });
    saveI18n({ ...state, customLocales, locale, localeSources, reviewedKeys });
  },
  setOverride: (locale, key, value) => {
    const trimmed = value.trim();
    if (!isValidMessageValue(key, trimmed)) return false;
    const state = get();
    const overrides = {
      ...state.overrides,
      [locale]: { ...(state.overrides[locale] ?? {}), [key]: trimmed },
    };
    const currentReviewed = new Set(state.reviewedKeys[locale] ?? []);
    currentReviewed.add(key);
    const reviewedKeys = { ...state.reviewedKeys, [locale]: Array.from(currentReviewed) };
    set({ overrides, reviewedKeys });
    saveI18n({ ...state, overrides, reviewedKeys });
    return true;
  },
  removeOverride: (locale, key) => {
    const state = get();
    const current = { ...(state.overrides[locale] ?? {}) };
    delete current[key];
    const overrides = { ...state.overrides };
    if (Object.keys(current).length === 0) delete overrides[locale];
    else overrides[locale] = current;
    set({ overrides });
    saveI18n({ ...state, overrides });
  },
  markReviewed: (locale, key, reviewed) => {
    const state = get();
    const next = new Set(state.reviewedKeys[locale] ?? []);
    if (reviewed) next.add(key);
    else next.delete(key);
    const reviewedKeys = { ...state.reviewedKeys, [locale]: Array.from(next) };
    set({ reviewedKeys });
    saveI18n({ ...state, reviewedKeys });
  },
  setLocaleSource: (locale, source) => {
    const state = get();
    const localeSources = { ...state.localeSources, [locale]: source };
    set({ localeSources });
    saveI18n({ ...state, localeSources });
  },
  importLocaleJson: (raw) => {
    let parsed: Record<string, unknown>;
    try {
      const value = JSON.parse(raw) as unknown;
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Locale file must be a JSON object');
      }
      parsed = value as Record<string, unknown>;
    } catch (err) {
      return {
        locale: '',
        label: '',
        messages: {},
        valid: 0,
        missing: [...messageKeys],
        rejected: [],
        unknown: [],
        overridesValid: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    const locale = typeof parsed.locale === 'string' ? parsed.locale.trim() : '';
    const label = typeof parsed.label === 'string' ? parsed.label.trim() : '';
    if (!locale || !label) {
      return {
        locale: '',
        label: '',
        messages: {},
        valid: 0,
        missing: [...messageKeys],
        rejected: [],
        unknown: [],
        overridesValid: 0,
        error: 'Locale file requires a locale code and language name',
      };
    }
    const validation = validateLocaleMessages(parsed.messages);
    const overridesValidation = validateLocaleMessages(parsed.overrides);
    const overridesValid = overridesValidation.valid;
    if (validation.valid > 0) {
      const state = get();
      const previous = state.customLocales.find((item) => item.id === locale);
      const merged = { ...(previous?.messages ?? {}), ...validation.messages };
      const customLocales = previous
        ? state.customLocales.map((item) =>
            item.id === locale ? { ...item, label, messages: merged } : item,
          )
        : [...state.customLocales, { id: locale, label, messages: merged }];
      let overrides = state.overrides;
      if (overridesValid > 0) {
        overrides = {
          ...state.overrides,
          [locale]: { ...(state.overrides[locale] ?? {}), ...overridesValidation.messages },
        };
      }
      const importedSource: LocaleSource =
        parsed.source === 'ai' ? 'ai' : 'imported';
      const localeSources = { ...state.localeSources, [locale]: importedSource };
      set({ customLocales, overrides, localeSources });
      saveI18n({ ...state, customLocales, overrides, localeSources });
    }
    return {
      locale,
      label,
      ...validation,
      overridesValid,
    };
  },
  exportLocaleJson: () => {
    const state = get();
    const builtIn = builtInLocale(state.locale);
    const custom = state.customLocales.find((item) => item.id === state.locale);
    const messages = custom?.messages ?? builtIn?.messages ?? EN_MESSAGES;
    const source: LocaleSource = builtIn ? 'built-in' : (state.localeSources[state.locale] ?? 'custom');
    return JSON.stringify(
      {
        format: 'visionary-vault-locale-v1',
        locale: state.locale,
        label: custom?.label ?? builtIn?.label ?? state.locale,
        source,
        reviewedCount: (state.reviewedKeys[state.locale] ?? []).length,
        exportedAt: new Date().toISOString(),
        messages,
        overrides: state.overrides[state.locale] ?? {},
      },
      null,
      2,
    );
  },
}));

export function useI18n() {
  const locale = useI18nStore((state) => state.locale);
  const overrides = useI18nStore((state) => state.overrides);
  const customLocales = useI18nStore((state) => state.customLocales);
  const locales = useMemo(
    () => [
      ...BUILT_IN_LOCALES.map((item) => ({ id: item.id, label: item.label, builtIn: true })),
      ...customLocales.map((item) => ({ id: item.id, label: item.label, builtIn: false })),
    ],
    [customLocales],
  );
  const t = useCallback(
    (key: MessageKey, vars?: Record<string, string | number>) =>
      translateFor(locale, key, vars, overrides, customLocales),
    [locale, overrides, customLocales],
  );
  return {
    locale,
    locales,
    t,
  };
}
