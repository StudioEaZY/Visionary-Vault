import React, { useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Check,
  Cpu,
  Download,
  ExternalLink,
  Languages,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { builtInLocale, EN_MESSAGES, type MessageKey } from '../i18n/catalog';
import {
  isValidMessageValue,
  MESSAGE_CATEGORIES,
  messageCategoryOf,
  messageKeys,
  useI18n,
  useI18nStore,
  validateLocaleMessages,
  type LocaleImportSummary,
  type LocaleValidationSummary,
  type MessageCategoryId,
} from '../i18n/i18nStore';
import { useVaultStore } from '../store/vaultStore';
import { vaultTransport } from '../transport';
import { sharedStyles } from '../styles/shared';
import { StudioDialog } from './StudioDialog';

interface AiLocaleResponse {
  locale: string;
  locale_label: string;
  translations: Record<string, string>;
  translated_count: number;
  requested_count: number;
  missing_count: number;
}

type StatusFilter = 'all' | 'untranslated' | 'ai' | 'reviewed';

const styles = stylex.create({
  card: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '9px',
    backgroundColor: praxisVars.surfaceInset,
    padding: '12px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    minWidth: 0,
  },
  select: {
    backgroundColor: praxisVars.surfacePanel,
    color: praxisVars.textPrimary,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: praxisVars.radiusControl,
    padding: '6px 8px',
    fontFamily: praxisVars.fontUi,
    fontSize: '12px',
  },
  studioList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    maxHeight: '340px',
    overflowY: 'auto',
    paddingRight: '4px',
    minWidth: 0,
  },
  stringCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '9px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    minWidth: 0,
  },
  overrideRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    justifyContent: 'space-between',
    padding: '6px 8px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
  },
  chipRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '5px',
    alignItems: 'center',
  },
});

export const LanguageSettingsPanel: React.FC = () => {
  const { locale, locales, t } = useI18n();
  const overrides = useI18nStore((state) => state.overrides);
  const customLocales = useI18nStore((state) => state.customLocales);
  const localeSources = useI18nStore((state) => state.localeSources);
  const reviewedKeys = useI18nStore((state) => state.reviewedKeys);
  const setLocale = useI18nStore((state) => state.setLocale);
  const upsertCustomLocale = useI18nStore((state) => state.upsertCustomLocale);
  const removeCustomLocale = useI18nStore((state) => state.removeCustomLocale);
  const setOverride = useI18nStore((state) => state.setOverride);
  const removeOverride = useI18nStore((state) => state.removeOverride);
  const markReviewed = useI18nStore((state) => state.markReviewed);
  const importLocaleJson = useI18nStore((state) => state.importLocaleJson);
  const exportLocaleJson = useI18nStore((state) => state.exportLocaleJson);
  const addToast = useVaultStore((state) => state.addToast);

  const [localeId, setLocaleId] = useState('fr');
  const [localeLabel, setLocaleLabel] = useState('Français');
  const [generating, setGenerating] = useState(false);
  const [generationSummary, setGenerationSummary] = useState<LocaleValidationSummary | null>(
    null,
  );
  const [importSummary, setImportSummary] = useState<LocaleImportSummary | null>(null);
  const [category, setCategory] = useState<MessageCategoryId>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentLocale = locales.find((item) => item.id === locale);
  const customLocalesList = locales.filter((item) => !item.builtIn);
  const localeSource = builtInLocale(locale) ? 'built-in' : (localeSources[locale] ?? 'custom');
  const localeOverrides = overrides[locale] ?? {};
  const customEntry = customLocales.find((item) => item.id === locale);
  const builtInEntry = builtInLocale(locale);
  const reviewedSet = useMemo(() => new Set(reviewedKeys[locale] ?? []), [reviewedKeys, locale]);

  const stats = useMemo(() => {
    const total = messageKeys.length;
    let translated = 0;
    let reviewed = 0;
    let editedCount = Object.keys(localeOverrides).length;
    for (const key of messageKeys) {
      const hasOverride = typeof localeOverrides[key] === 'string' && localeOverrides[key]!.trim().length > 0;
      const hasCustom = typeof customEntry?.messages[key] === 'string' && customEntry!.messages[key]!.trim().length > 0;
      const hasBuiltIn = typeof builtInEntry?.messages[key] === 'string' && builtInEntry!.messages[key]!.trim().length > 0;
      if (hasOverride || hasCustom || (builtInEntry && locale !== 'en' && hasBuiltIn) || locale === 'en') {
        translated += 1;
      }
      if (reviewedSet.has(key) || locale === 'en' || (builtInEntry && locale !== 'en' && localeSource === 'built-in')) {
        reviewed += 1;
      }
    }
    const translatedPct = total > 0 ? Math.round((translated / total) * 100) : 0;
    const reviewedPct = total > 0 ? Math.round((reviewed / total) * 100) : 0;
    const unreviewedAiCount =
      localeSource === 'ai'
        ? messageKeys.filter((k) => !reviewedSet.has(k)).length
        : 0;
    return { total, translated, reviewed, editedCount, translatedPct, reviewedPct, unreviewedAiCount };
  }, [locale, localeOverrides, customEntry, builtInEntry, reviewedSet, localeSource]);

  const filteredKeys = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messageKeys.filter((key) => {
      if (category !== 'all' && messageCategoryOf(key) !== category) return false;
      const effectiveVal =
        localeOverrides[key] ??
        customEntry?.messages[key] ??
        builtInEntry?.messages[key] ??
        '';
      const isTranslated =
        locale === 'en' ? true : Boolean(effectiveVal && effectiveVal.trim().length > 0);
      const isReviewed = reviewedSet.has(key);
      if (statusFilter === 'untranslated' && isTranslated) return false;
      if (statusFilter === 'ai' && (localeSource !== 'ai' || isReviewed)) return false;
      if (statusFilter === 'reviewed' && !isReviewed) return false;
      if (!q) return true;
      return (
        key.toLowerCase().includes(q) ||
        EN_MESSAGES[key].toLowerCase().includes(q) ||
        effectiveVal.toLowerCase().includes(q)
      );
    });
  }, [category, statusFilter, searchQuery, locale, localeOverrides, customEntry, builtInEntry, reviewedSet, localeSource]);

  const generateLocale = async () => {
    const id = localeId.trim();
    const label = localeLabel.trim();
    if (!/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})?$/.test(id)) {
      addToast('Use a locale code like fr, pt-BR, or zh-Hans', 'error');
      return;
    }
    if (!label) {
      addToast('Enter a language name for the generated locale', 'info');
      return;
    }
    setGenerating(true);
    setGenerationSummary(null);
    try {
      const source = Object.fromEntries(
        messageKeys.map((key) => [key, EN_MESSAGES[key]]),
      ) as Record<string, string>;
      const response = await vaultTransport.query<AiLocaleResponse>('ai.translate_locale', {
        locale: id,
        locale_label: label,
        messages: source,
      });
      const validation = validateLocaleMessages(response.translations);
      if (validation.valid === 0) {
        throw new Error('AI returned no valid translations; nothing was saved');
      }
      upsertCustomLocale(
        {
          id: response.locale || id,
          label: response.locale_label || label,
          messages: validation.messages,
        },
        'ai',
      );
      setLocale(response.locale || id);
      setGenerationSummary(validation);
      addToast(
        `Saved AI draft for ${label} (${validation.valid} strings). Review strings before contributing to GitHub.`,
        validation.missing.length > 0 ? 'info' : 'success',
      );
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveString = (key: MessageKey, value: string) => {
    if (!setOverride(locale, key, value)) {
      addToast('Text cannot be empty and must keep the exact {placeholders} from English.', 'error');
      return;
    }
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    addToast(`Saved "${key}"`, 'success', { durationMs: 2200 });
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    const raw = await file.text();
    const summary = importLocaleJson(raw);
    setImportSummary(summary);
    if (summary.error) {
      addToast(summary.error, 'error');
      return;
    }
    if (summary.valid === 0) {
      addToast('No valid locale strings were found in that file', 'error');
      return;
    }
    setLocale(summary.locale);
    addToast(
      `Imported ${summary.label}: ${summary.valid} valid string(s), ${summary.overridesValid} override(s)`,
      'success',
    );
  };

  const exportLocale = async (): Promise<string | null> => {
    const json = exportLocaleJson();
    try {
      const savedPath = await vaultTransport.saveTextFile(
        `visionary-vault-locale-${locale}.json`,
        json,
        'JSON Locale',
        ['json'],
      );
      if (!savedPath) return null;
      addToast(`Exported locale to ${savedPath}`, 'success');
      return savedPath;
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    }
  };

  const proceedContribute = async () => {
    setAiConfirmOpen(false);
    const savedPath = await exportLocale();
    if (!savedPath) return;
    const title = encodeURIComponent(`Translation contribution: ${currentLocale?.label ?? locale} (${locale})`);
    const body = encodeURIComponent(
      `Contributing locale **${locale}** (${currentLocale?.label ?? locale}).\n\n- Translated: ${stats.translated} / ${stats.total} (${stats.translatedPct}%)\n- Reviewed: ${stats.reviewed} / ${stats.total} (${stats.reviewedPct}%)\n- Source: ${localeSource}\n\nPlease attach the exported JSON file.`,
    );
    await vaultTransport.openExternalUrl(
      `https://github.com/StudioEaZY/Visionary-Vault/issues/new?title=${title}&body=${body}`,
    );
  };

  const handleContributeClick = () => {
    if (localeSource === 'ai' && stats.unreviewedAiCount > 0) {
      setAiConfirmOpen(true);
      return;
    }
    void proceedContribute();
  };

  const renderSummary = (summary: LocaleValidationSummary) => (
    <PraxisText size="xs" color="secondary">
      {t('language.validationSummary', {
        valid: summary.valid,
        missing: summary.missing.length,
        invalid: summary.rejected.length + summary.unknown.length,
      })}
    </PraxisText>
  );

  const milestones = [
    { label: 'First Edit', reached: stats.editedCount >= 1 || locale === 'es' },
    { label: '25%', reached: stats.reviewedPct >= 25 },
    { label: '50%', reached: stats.reviewedPct >= 50 },
    { label: '100% Reviewed', reached: stats.reviewedPct >= 100 },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <PraxisSurface variant="inset" padding="sm" noise={false}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Languages size={16} />
            <PraxisText size="sm" weight="semibold">
              {t('language.title')}
            </PraxisText>
            <PraxisBadge
              label={currentLocale?.builtIn ? t('language.builtIn') : localeSource === 'ai' ? 'AI Draft' : t('language.custom')}
              variant={currentLocale?.builtIn ? 'neutral' : localeSource === 'ai' ? 'warning' : 'info'}
            />
          </div>
          <PraxisText size="xs" color="secondary">
            {t('language.desc')}
          </PraxisText>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <PraxisText size="xs" color="secondary">
              {t('language.current')}
            </PraxisText>
            <select
              {...stylex.props(styles.select)}
              value={locale}
              aria-label={t('language.current')}
              onChange={(event) => setLocale(event.target.value)}
            >
              {locales.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label} ({item.id})
                </option>
              ))}
            </select>
            <PraxisBadge label={locale} variant="neutral" />
          </div>
          {customLocalesList.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {customLocalesList.map((item) => (
                <div key={item.id} {...stylex.props(styles.overrideRow)}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <PraxisText size="xs" color="secondary">
                      {item.label} ({item.id})
                    </PraxisText>
                    {localeSources[item.id] === 'ai' && (
                      <PraxisBadge label="AI" variant="warning" />
                    )}
                  </div>
                  <PraxisIconButton
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 size={12} />}
                    ariaLabel={`Remove custom locale ${item.label}`}
                    onClick={() => removeCustomLocale(item.id)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </PraxisSurface>

      {/* Gamified Translation Studio */}
      <div {...stylex.props(styles.card)}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <PraxisText size="sm" weight="semibold">
              {t('language.overrides')}
            </PraxisText>
            <PraxisText size="xs" color="secondary">
              {t('language.overridesHint')}
            </PraxisText>
          </div>
          <PraxisBadge label={`${stats.reviewedPct}% reviewed`} variant={stats.reviewedPct >= 100 ? 'success' : 'info'} />
        </div>

        {/* Mastery bar + Milestones */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ height: 7, borderRadius: 999, backgroundColor: praxisVars.surfaceElevated, overflow: 'hidden', position: 'relative' }}>
            <div
              style={{
                position: 'absolute',
                insetBlock: 0,
                left: 0,
                width: `${stats.translatedPct}%`,
                backgroundColor: 'rgba(59, 130, 246, 0.35)',
                transition: 'width 200ms ease',
              }}
            />
            <div
              style={{
                position: 'absolute',
                insetBlock: 0,
                left: 0,
                width: `${stats.reviewedPct}%`,
                backgroundColor: stats.reviewedPct >= 100 ? '#22c55e' : praxisVars.accentPrimary,
                transition: 'width 200ms ease',
              }}
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <PraxisText size="xs" color="secondary" tabularNums>
              {stats.translated} / {stats.total} translated ({stats.translatedPct}%) · {stats.reviewed} reviewed
            </PraxisText>
            <div {...stylex.props(styles.chipRow)}>
              {milestones.map((m) => (
                <PraxisBadge
                  key={m.label}
                  label={m.label}
                  variant={m.reached ? 'success' : 'neutral'}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Filters */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <PraxisTextInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search key, English, or translation..."
                ariaLabel="Search translation keys"
              />
            </div>
            <PraxisSegmented<StatusFilter>
              ariaLabel="Translation status filter"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'untranslated', label: 'Missing' },
                { value: 'ai', label: 'AI Draft' },
                { value: 'reviewed', label: 'Reviewed' },
              ]}
            />
          </div>
          <div {...stylex.props(styles.chipRow)}>
            {MESSAGE_CATEGORIES.map((cat) => {
              const activeCat = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  style={{
                    padding: '3px 9px',
                    borderRadius: 999,
                    border: `1px solid ${activeCat ? praxisVars.accentPrimary : praxisVars.borderSubtle}`,
                    backgroundColor: activeCat ? praxisVars.accentSoft : praxisVars.surfacePanel,
                    color: activeCat ? praxisVars.accentPrimary : praxisVars.textSecondary,
                    fontSize: 11,
                    fontFamily: praxisVars.fontUi,
                    cursor: 'pointer',
                  }}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Bounded scrollable list */}
        <div {...stylex.props(styles.studioList)}>
          {filteredKeys.length === 0 ? (
            <PraxisText size="xs" color="secondary">
              No strings match your current search or filter.
            </PraxisText>
          ) : (
            filteredKeys.map((key) => {
              const existingOverride = localeOverrides[key];
              const baseVal =
                existingOverride ??
                customEntry?.messages[key] ??
                builtInEntry?.messages[key] ??
                '';
              const value = drafts[key] ?? baseVal;
              const dirty = key in drafts && drafts[key] !== baseVal;
              const valid = !dirty || isValidMessageValue(key, value);
              const isReviewed = reviewedSet.has(key);
              return (
                <div key={key} {...stylex.props(styles.stringCard)}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                    <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                      {key}
                    </PraxisText>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      {existingOverride && <PraxisBadge label="Override" variant="info" />}
                      <PraxisButton
                        label={isReviewed ? 'Reviewed' : 'Mark Reviewed'}
                        variant={isReviewed ? 'secondary' : 'ghost'}
                        icon={<Check size={11} />}
                        onClick={() => markReviewed(locale, key, !isReviewed)}
                      />
                      {existingOverride && (
                        <PraxisIconButton
                          size="sm"
                          variant="ghost"
                          icon={<RotateCcw size={12} />}
                          ariaLabel={`Reset override for ${key}`}
                          onClick={() => {
                            removeOverride(locale, key);
                            setDrafts((prev) => {
                              const next = { ...prev };
                              delete next[key];
                              return next;
                            });
                          }}
                        />
                      )}
                    </div>
                  </div>
                  <PraxisText size="xs" color="secondary">
                    {EN_MESSAGES[key]}
                  </PraxisText>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <PraxisTextInput
                        value={value}
                        onChange={(next) => setDrafts((prev) => ({ ...prev, [key]: next }))}
                        onEnter={() => {
                          if (dirty && valid) handleSaveString(key, value);
                        }}
                        placeholder={EN_MESSAGES[key]}
                        ariaLabel={`Translation for ${key}`}
                      />
                    </div>
                    <PraxisButton
                      label={t('common.save')}
                      variant={dirty ? 'primary' : 'secondary'}
                      isDisabled={!dirty || !valid}
                      onClick={() => handleSaveString(key, value)}
                    />
                  </div>
                  {dirty && !valid && (
                    <PraxisText size="xs" color="secondary">
                      Keep all required {'{placeholders}'} from the English text.
                    </PraxisText>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* AI Generation */}
      <div {...stylex.props(styles.card)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Cpu size={15} />
          <PraxisText size="sm" weight="semibold">
            {t('language.generateTitle')}
          </PraxisText>
        </div>
        <PraxisText size="xs" color="secondary">
          {t('language.generateHint')}
        </PraxisText>
        <div {...stylex.props(sharedStyles.rowWrap)}>
          <div style={{ width: 220 }}>
            <PraxisTextInput
              value={localeId}
              onChange={setLocaleId}
              placeholder={t('language.localeId')}
              ariaLabel={t('language.localeId')}
            />
          </div>
          <div style={{ width: 220 }}>
            <PraxisTextInput
              value={localeLabel}
              onChange={setLocaleLabel}
              placeholder={t('language.localeLabel')}
              ariaLabel={t('language.localeLabel')}
            />
          </div>
          <PraxisButton
            label={generating ? t('language.generating') : t('language.generate')}
            variant="secondary"
            icon={<Cpu size={13} />}
            isDisabled={generating}
            onClick={() => void generateLocale()}
          />
        </div>
        {generationSummary && renderSummary(generationSummary)}
        <PraxisText size="xs" color="secondary">
          {t('language.fallbackNote')}
        </PraxisText>
      </div>

      {/* Import, Export & Contribute */}
      <div {...stylex.props(styles.card)}>
        <PraxisText size="sm" weight="semibold">
          {t('language.importExport')}
        </PraxisText>
        <PraxisText size="xs" color="secondary">
          {t('language.importExportHint')}
        </PraxisText>
        <div {...stylex.props(sharedStyles.rowWrap)}>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(event) => {
              void handleImportFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <PraxisButton
            label={t('language.import')}
            variant="secondary"
            icon={<Upload size={13} />}
            onClick={() => fileInputRef.current?.click()}
          />
          <PraxisButton
            label={t('language.export')}
            variant="secondary"
            icon={<Download size={13} />}
            onClick={() => void exportLocale()}
          />
          <PraxisButton
            label={t('language.contribute')}
            variant="primary"
            icon={<ExternalLink size={13} />}
            onClick={handleContributeClick}
          />
        </div>
        {importSummary && !importSummary.error && renderSummary(importSummary)}
        {importSummary?.error && (
          <PraxisText size="xs" color="secondary">
            {importSummary.error}
          </PraxisText>
        )}
      </div>

      <StudioDialog
        isOpen={aiConfirmOpen}
        onOpenChange={setAiConfirmOpen}
        title="Manual Review Required Before Contributing"
        subtitle="AI-generated locale detected"
        width="min(520px, 92vw)"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
            <PraxisButton
              label="Go Back & Review"
              variant="secondary"
              onClick={() => {
                setAiConfirmOpen(false);
                setStatusFilter('ai');
              }}
            />
            <PraxisButton
              label="I Manually Reviewed Every String"
              variant="primary"
              onClick={() => void proceedContribute()}
            />
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <PraxisText size="sm">
            This locale was generated by AI and still has{' '}
            <strong>{stats.unreviewedAiCount}</strong> unreviewed string(s).
          </PraxisText>
          <PraxisText size="xs" color="secondary">
            We ask contributors to read and verify AI-drafted strings for tone, accuracy, and
            context before submitting them to GitHub. You can click Go Back &amp; Review to filter
            unreviewed AI drafts, or confirm that you have already reviewed them manually.
          </PraxisText>
        </div>
      </StudioDialog>
    </div>
  );
};
