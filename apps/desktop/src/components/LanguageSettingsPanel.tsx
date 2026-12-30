import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Cpu, Download, Languages, Trash2, Upload } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { EN_MESSAGES, type MessageKey } from '../i18n/catalog';
import {
  messageKeys,
  useI18n,
  useI18nStore,
  validateLocaleMessages,
  type LocaleImportSummary,
  type LocaleValidationSummary,
} from '../i18n/i18nStore';
import { useVaultStore } from '../store/vaultStore';
import { vaultTransport } from '../transport';
import { sharedStyles } from '../styles/shared';

interface AiLocaleResponse {
  locale: string;
  locale_label: string;
  translations: Record<string, string>;
  translated_count: number;
  requested_count: number;
  missing_count: number;
}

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
    fontSize: '11px',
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
});

export const LanguageSettingsPanel: React.FC = () => {
  const { locale, locales, t } = useI18n();
  const overrides = useI18nStore((state) => state.overrides);
  const setLocale = useI18nStore((state) => state.setLocale);
  const upsertCustomLocale = useI18nStore((state) => state.upsertCustomLocale);
  const removeCustomLocale = useI18nStore((state) => state.removeCustomLocale);
  const setOverride = useI18nStore((state) => state.setOverride);
  const removeOverride = useI18nStore((state) => state.removeOverride);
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
  const [overrideKey, setOverrideKey] = useState<MessageKey>('onboarding.title');
  const [overrideValue, setOverrideValue] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentLocale = locales.find((item) => item.id === locale);
  const currentOverrides = Object.entries(overrides[locale] ?? {});
  const customLocales = locales.filter((item) => !item.builtIn);

  useEffect(() => {
    setOverrideValue(overrides[locale]?.[overrideKey] ?? '');
  }, [locale, overrideKey, overrides]);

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
      upsertCustomLocale({
        id: response.locale || id,
        label: response.locale_label || label,
        messages: validation.messages,
      });
      setLocale(response.locale || id);
      setGenerationSummary(validation);
      addToast(
        `Saved ${label} with ${validation.valid} translated string(s); ${validation.missing.length} fall back to English`,
        validation.missing.length > 0 ? 'info' : 'success',
      );
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setGenerating(false);
    }
  };

  const saveOverride = () => {
    if (!setOverride(locale, overrideKey, overrideValue)) {
      addToast('That text is empty or changed a {placeholder} required by the English string', 'error');
      return;
    }
    addToast('Translation override saved', 'success');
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

  const exportLocale = () => {
    const json = exportLocaleJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `visionary-vault-locale-${locale}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    addToast(`Exported ${currentLocale?.label ?? locale} locale JSON`, 'success');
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <PraxisSurface variant="inset" padding="sm" noise={false}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Languages size={16} />
            <PraxisText size="sm" weight="semibold">
              {t('language.title')}
            </PraxisText>
            <PraxisBadge
              label={currentLocale?.builtIn ? t('language.builtIn') : t('language.custom')}
              variant={currentLocale?.builtIn ? 'neutral' : 'info'}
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
          {customLocales.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {customLocales.map((item) => (
                <div key={item.id} {...stylex.props(styles.overrideRow)}>
                  <PraxisText size="xs" color="secondary">
                    {item.label} ({item.id})
                  </PraxisText>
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

      <div {...stylex.props(styles.card)}>
        <PraxisText size="sm" weight="semibold">
          {t('language.overrides')}
        </PraxisText>
        <PraxisText size="xs" color="secondary">
          {t('language.overridesHint')}
        </PraxisText>
        <div {...stylex.props(sharedStyles.rowWrap)}>
          <select
            {...stylex.props(styles.select)}
            value={overrideKey}
            aria-label={t('language.selectKey')}
            onChange={(event) => setOverrideKey(event.target.value as MessageKey)}
          >
            {messageKeys.map((key) => (
              <option key={key} value={key}>
                {key} — {EN_MESSAGES[key]}
              </option>
            ))}
          </select>
          <div style={{ flex: 1, minWidth: 220 }}>
            <PraxisTextInput
              value={overrideValue}
              onChange={setOverrideValue}
              placeholder={EN_MESSAGES[overrideKey]}
              ariaLabel={t('language.overrideValue')}
            />
          </div>
          <PraxisButton
            label={t('language.addOverride')}
            variant="secondary"
            onClick={saveOverride}
          />
        </div>
        {currentOverrides.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {currentOverrides.map(([key, value]) => (
              <div key={key} {...stylex.props(styles.overrideRow)}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                    {key}
                  </PraxisText>
                  <PraxisText size="xs">{String(value)}</PraxisText>
                </div>
                <PraxisIconButton
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 size={12} />}
                  ariaLabel={`${t('language.removeOverride')}: ${key}`}
                  onClick={() => removeOverride(locale, key as MessageKey)}
                />
              </div>
            ))}
          </div>
        )}
      </div>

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
            onClick={exportLocale}
          />
        </div>
        {importSummary && !importSummary.error && renderSummary(importSummary)}
        {importSummary?.error && (
          <PraxisText size="xs" color="secondary">
            {importSummary.error}
          </PraxisText>
        )}
      </div>
    </div>
  );
};
