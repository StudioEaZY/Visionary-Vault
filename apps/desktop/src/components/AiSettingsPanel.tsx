import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { invoke } from '@tauri-apps/api/core';
import { Check, Cpu, KeyRound, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSelect,
  PraxisSwitch,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { sharedStyles } from '../styles/shared';
import { vaultTransport } from '../transport';
import { useVaultStore } from '../store/vaultStore';
import {
  detectProviderPreset,
  getProviderPreset,
  modelSupportsVision,
  PROVIDER_PRESETS,
  uniqueProviderId,
  type ProviderPresetId,
} from '../ai/providerPresets';

interface AiModelConfig {
  id: string;
  label?: string | null;
  capabilities: string[];
}

interface AiProviderConfig {
  id: string;
  label: string;
  protocol: string;
  base_url: string;
  api_key_ref?: string | null;
  headers: Record<string, string>;
  models: AiModelConfig[];
  enabled: boolean;
  chat_path: string;
  models_path: string;
  timeout_secs?: number | null;
}

interface AiConfig {
  providers: AiProviderConfig[];
  routing: Record<string, { provider_id: string; model: string }>;
  personalization: boolean;
}

interface AiStatusProvider {
  id: string;
  label: string;
  protocol: string;
  base_url: string | null;
  enabled: boolean;
  api_key_ref: string | null;
  key_present: boolean;
  models: AiModelConfig[];
  built_in?: boolean;
}

interface AiStatusDto {
  configured: boolean;
  providers: AiStatusProvider[];
  local_provider: AiStatusProvider;
  routing: Record<string, { provider_id: string; model: string }>;
  personalization: boolean;
}

interface ProviderFormState {
  providerType: ProviderPresetId;
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  chat: boolean;
  vision: boolean;
  apiKey: string;
  keyRef: string;
  advancedOpen: boolean;
}

const emptyConfig: AiConfig = { providers: [], routing: {}, personalization: true };

function freshForm(providers: Array<{ id: string }>): ProviderFormState {
  const preset = getProviderPreset('openai');
  return {
    providerType: 'openai',
    id: uniqueProviderId('openai', preset.label, providers),
    label: preset.label,
    baseUrl: preset.baseUrl,
    model: preset.defaultModel,
    chat: preset.chat,
    vision: preset.vision,
    apiKey: '',
    keyRef: '',
    advancedOpen: false,
  };
}

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  card: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '8px',
    backgroundColor: 'rgba(255, 255, 255, 0.025)',
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  formGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
    gap: '7px',
  },
  formStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: '7px',
  },
  hint: {
    fontSize: '10px',
    lineHeight: 1.45,
    color: praxisVars.textMuted,
  },
  rowEnd: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '6px',
  },
  inlineLink: {
    alignSelf: 'flex-start',
    border: 'none',
    background: 'none',
    padding: 0,
    color: praxisVars.accentPrimary,
    fontSize: '10px',
    cursor: 'pointer',
    fontFamily: praxisVars.fontUi,
  },
  fieldLabel: {
    fontSize: '10px',
    color: praxisVars.textSecondary,
    marginBottom: '3px',
  },
});

function modelChoices(status: AiStatusDto | null) {
  const choices: Array<{ value: string; label: string }> = [
    { value: '', label: 'Auto (first capable model)' },
  ];
  if (!status) return choices;
  choices.push({ value: 'local::heuristics', label: 'Local heuristics (offline)' });
  for (const provider of status.providers) {
    if (!provider.enabled) continue;
    for (const model of provider.models) {
      choices.push({
        value: `${provider.id}::${model.id}`,
        label: `${provider.label || provider.id} / ${model.id}`,
      });
    }
  }
  return choices;
}

export const AiSettingsPanel: React.FC<{ active: boolean }> = ({ active }) => {
  const stats = useVaultStore((s) => s.stats);
  const addToast = useVaultStore((s) => s.addToast);
  const [config, setConfig] = useState<AiConfig>(emptyConfig);
  const [status, setStatus] = useState<AiStatusDto | null>(null);
  const [form, setForm] = useState<ProviderFormState>(() => freshForm([]));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [manualModel, setManualModel] = useState(false);
  const [legacyGeminiKey, setLegacyGeminiKey] = useState(false);

  const reload = useCallback(async () => {
    if (!stats?.vault_open) return;
    try {
      const [settings, nextStatus] = await Promise.all([
        vaultTransport.query<Record<string, unknown>>('vault.settings'),
        vaultTransport.query<AiStatusDto>('ai.status'),
      ]);
      const raw = settings['ai.config'];
      if (raw && typeof raw === 'object') {
        const parsed = raw as AiConfig;
        setConfig({
          providers: Array.isArray(parsed.providers) ? parsed.providers : [],
          routing: parsed.routing && typeof parsed.routing === 'object' ? parsed.routing : {},
          personalization: parsed.personalization !== false,
        });
      } else {
        setConfig(emptyConfig);
      }
      setLegacyGeminiKey(
        typeof settings.gemini_api_key === 'string' && settings.gemini_api_key.length > 0,
      );
      setStatus(nextStatus);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [addToast, stats?.vault_open]);

  useEffect(() => {
    if (active) void reload();
  }, [active, reload]);

  const saveConfig = useCallback(
    async (next: AiConfig) => {
      try {
        await vaultTransport.dispatch('settings.set', { key: 'ai.config', value: next });
        setConfig(next);
        await reload();
        return true;
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
        return false;
      }
    },
    [addToast, reload],
  );

  useEffect(() => {
    if (editingId) return;
    setForm((previous) => {
      const preset = getProviderPreset(previous.providerType);
      const desired = uniqueProviderId(
        previous.providerType,
        previous.label || preset.label,
        config.providers,
      );
      if (previous.id === desired) return previous;
      return { ...previous, id: desired };
    });
  }, [config.providers, editingId]);

  const resetForm = () => {
    setForm(freshForm(config.providers));
    setEditingId(null);
    setAvailableModels([]);
    setManualModel(false);
  };

  const beginEdit = (provider: AiProviderConfig) => {
    const providerType = detectProviderPreset(provider);
    setEditingId(provider.id);
    setForm({
      providerType,
      id: provider.id,
      label: provider.label,
      baseUrl: provider.base_url,
      model: provider.models[0]?.id ?? '',
      chat: provider.models[0]?.capabilities?.includes('chat') ?? true,
      vision: provider.models[0]?.capabilities?.includes('vision') ?? false,
      apiKey: '',
      keyRef: provider.api_key_ref ?? '',
      advancedOpen: false,
    });
    setAvailableModels(provider.models.map((model) => model.id));
    setManualModel(false);
  };

  const handleProviderTypeChange = (value: string) => {
    const providerType = value as ProviderPresetId;
    const preset = getProviderPreset(providerType);
    setAvailableModels([]);
    setManualModel(false);
    setForm((previous) => ({
      ...previous,
      providerType,
      id: editingId
        ? previous.id
        : uniqueProviderId(providerType, preset.label, config.providers),
      label: preset.label,
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
      chat: preset.chat,
      vision: preset.vision,
    }));
  };

  const resolveProviderId = () =>
    editingId ||
    form.id.trim() ||
    uniqueProviderId(form.providerType, form.label.trim(), config.providers);

  const applyModel = (modelId: string) => {
    setForm((previous) => {
      const inferred = modelSupportsVision(previous.providerType, modelId);
      return { ...previous, model: modelId, vision: inferred ?? previous.vision };
    });
  };

  const handleTestConnection = async () => {
    const baseUrl = form.baseUrl.trim();
    if (!baseUrl) {
      addToast('Base URL is required for the connection test', 'error');
      return;
    }
    const providerId = resolveProviderId();
    const existing = config.providers.find((provider) => provider.id === providerId);
    let apiKeyRef = form.keyRef.trim() || existing?.api_key_ref || null;
    if (form.apiKey.trim()) {
      await invoke('vvault_ai_secret_set', {
        providerId,
        secret: form.apiKey.trim(),
      });
      apiKeyRef = `keyring:${providerId}`;
    }
    setBusy(true);
    try {
      const result = await vaultTransport.query<{
        ok: boolean;
        latency_ms: number;
        models: string[];
      }>('ai.test_provider', {
        provider_id: providerId,
        base_url: baseUrl,
        api_key_ref: apiKeyRef,
        models_path: existing?.models_path ?? 'models',
      });
      const preset = getProviderPreset(form.providerType);
      let models = (result.models ?? []).filter(Boolean);
      if (models.length === 0) models = preset.suggestedModels;
      setAvailableModels(models);
      setManualModel(false);
      const preferred = preset.defaultModel;
      const nextModel =
        form.model && (models.length === 0 || models.includes(form.model))
          ? form.model
          : models.includes(preferred)
            ? preferred
            : models[0] ?? form.model;
      if (nextModel) applyModel(nextModel);
      setForm((previous) => ({ ...previous, keyRef: apiKeyRef ?? previous.keyRef }));
      addToast(
        `Connected in ${result.latency_ms} ms${models.length > 0 ? ` · ${models.length} models` : ''}`,
        'success',
      );
    } catch (err) {
      const fallback = getProviderPreset(form.providerType).suggestedModels;
      if (fallback.length > 0) setAvailableModels(fallback);
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProvider = async () => {
    const label = form.label.trim();
    const baseUrl = form.baseUrl.trim();
    const modelId = form.model.trim();
    if (!label) {
      addToast('Provider label is required', 'error');
      return;
    }
    if (!baseUrl) {
      addToast('Base URL is required', 'error');
      return;
    }
    if (!modelId) {
      addToast('Select or enter a model ID', 'error');
      return;
    }
    setBusy(true);
    try {
      const id = resolveProviderId();
      const existing = config.providers.find((provider) => provider.id === id);
      let apiKeyRef = form.keyRef.trim() || existing?.api_key_ref || null;
      if (form.apiKey.trim()) {
        await invoke('vvault_ai_secret_set', { providerId: id, secret: form.apiKey.trim() });
        apiKeyRef = `keyring:${id}`;
      }
      const capabilities = [
        ...(form.chat ? ['chat'] : []),
        ...(form.vision ? ['vision'] : []),
      ];
      const nextModels = existing ? [...existing.models] : [];
      const modelConfig: AiModelConfig = {
        id: modelId,
        label: modelId,
        capabilities: capabilities.length > 0 ? capabilities : ['chat'],
      };
      const modelIndex = nextModels.findIndex((model) => model.id === modelId);
      if (modelIndex >= 0) nextModels[modelIndex] = { ...nextModels[modelIndex], ...modelConfig };
      else nextModels.push(modelConfig);
      const provider: AiProviderConfig = {
        id,
        label,
        protocol: existing?.protocol ?? 'openai_compatible',
        base_url: baseUrl,
        api_key_ref: apiKeyRef,
        headers: existing?.headers ?? {},
        models: nextModels,
        enabled: true,
        chat_path: existing?.chat_path ?? 'chat/completions',
        models_path: existing?.models_path ?? 'models',
        timeout_secs: existing?.timeout_secs ?? 120,
      };
      const providers = existing
        ? config.providers.map((item) => (item.id === id ? provider : item))
        : [...config.providers, provider];
      const routing = { ...config.routing };
      if (!routing.chat || routing.chat.provider_id === id) {
        routing.chat = { provider_id: id, model: modelId };
      }
      if (form.vision) {
        if (!routing.vision || routing.vision.provider_id === id) {
          routing.vision = { provider_id: id, model: modelId };
        }
      } else if (routing.vision?.provider_id === id) {
        delete routing.vision;
      }
      if (await saveConfig({ ...config, providers, routing })) {
        addToast(`Saved AI provider "${label}"`, 'success');
        resetForm();
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProvider = async (provider: AiProviderConfig) => {
    setBusy(true);
    try {
      const providers = config.providers.filter((item) => item.id !== provider.id);
      const routing = Object.fromEntries(
        Object.entries(config.routing).filter(([, route]) => route.provider_id !== provider.id),
      );
      if (await saveConfig({ ...config, providers, routing })) {
        if (provider.api_key_ref?.startsWith('keyring:')) {
          try {
            await invoke('vvault_ai_secret_delete', {
              providerId: provider.api_key_ref.slice('keyring:'.length),
            });
          } catch {
            // the key may not exist; removing the provider is still valid
          }
        }
        if (editingId === provider.id) resetForm();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTestProvider = async (providerId: string) => {
    setBusy(true);
    try {
      const result = await vaultTransport.query<{
        ok: boolean;
        latency_ms: number;
        models: string[];
      }>('ai.test_provider', { provider_id: providerId });
      if (editingId === providerId) setAvailableModels(result.models ?? []);
      addToast(`Provider connected in ${result.latency_ms} ms`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePersonalization = async (next: boolean) => {
    await saveConfig({ ...config, personalization: next });
  };

  const handleRoute = async (capability: 'chat' | 'vision', value: string) => {
    const routing = { ...config.routing };
    if (!value) {
      delete routing[capability];
    } else {
      const [provider_id, ...rest] = value.split('::');
      routing[capability] = { provider_id, model: rest.join('::') };
    }
    await saveConfig({ ...config, routing });
  };

  const handleUseLocalFallback = async () => {
    if (
      await saveConfig({
        ...config,
        routing: {
          ...config.routing,
          chat: { provider_id: 'local', model: 'heuristics' },
          vision: { provider_id: 'local', model: 'heuristics' },
        },
      })
    ) {
      addToast('Routed AI tasks to local heuristics', 'success');
    }
  };

  const handleDeleteLegacyKey = async () => {
    setBusy(true);
    try {
      await vaultTransport.dispatch('settings.set', { key: 'gemini_api_key', value: '' });
      await reload();
      addToast('Removed legacy Gemini key setting', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const choices = useMemo(() => modelChoices(status), [status]);
  const chatRoute = config.routing.chat
    ? `${config.routing.chat.provider_id}::${config.routing.chat.model}`
    : '';
  const visionRoute = config.routing.vision
    ? `${config.routing.vision.provider_id}::${config.routing.vision.model}`
    : '';
  const preset = getProviderPreset(form.providerType);
  const modelOptions = useMemo(() => {
    const options = availableModels.map((model) => ({ value: model, label: model }));
    if (form.model && !availableModels.includes(form.model)) {
      options.push({ value: form.model, label: `${form.model} (current)` });
    }
    return options;
  }, [availableModels, form.model]);

  return (
    <div {...stylex.props(styles.root)}>
      {legacyGeminiKey && (
        <div {...stylex.props(styles.card)}>
          <div {...stylex.props(sharedStyles.rowBetween)}>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <KeyRound size={13} />
              <PraxisText size="xs" weight="semibold">
                Legacy plaintext Gemini key found in this vault
              </PraxisText>
            </div>
            <PraxisButton
              label="Remove"
              variant="ghost"
              onClick={() => void handleDeleteLegacyKey()}
            />
          </div>
          <div {...stylex.props(styles.hint)}>
            The old Gemini key field is no longer used. Add a Gemini provider below to store the
            key in the OS keychain instead.
          </div>
        </div>
      )}

      <div {...stylex.props(styles.card)}>
        <div {...stylex.props(sharedStyles.rowBetween)}>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <Cpu size={14} />
            <PraxisText weight="semibold">AI providers</PraxisText>
            {status?.configured ? (
              <PraxisBadge label="Configured" variant="success" />
            ) : (
              <PraxisBadge label="Not configured" variant="warning" />
            )}
          </div>
          <PraxisButton
            label="Refresh"
            variant="ghost"
            icon={<RefreshCw size={12} />}
            onClick={() => void reload()}
          />
        </div>
        <div {...stylex.props(styles.hint)}>
          Pick a provider type, paste a key, and test the connection to fetch models. Keys are
          stored in the OS keychain, never in vault SQLite.
        </div>
        {config.providers.length === 0 ? (
          <div {...stylex.props(styles.hint)}>
            No providers yet. Add one below, or use the explicit local heuristics fallback.
          </div>
        ) : (
          config.providers.map((provider) => {
            const live = status?.providers.find((item) => item.id === provider.id);
            const hasVision = provider.models.some((model) =>
              model.capabilities.includes('vision'),
            );
            return (
              <div key={provider.id} {...stylex.props(styles.card)}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <PraxisText size="xs" weight="semibold">
                      {provider.label || provider.id}
                    </PraxisText>
                    <PraxisBadge label={provider.id} variant="neutral" />
                    {live?.key_present && <PraxisBadge label="Key present" variant="success" />}
                    {hasVision && <PraxisBadge label="Vision" variant="info" />}
                  </div>
                  <div {...stylex.props(styles.rowEnd)}>
                    <PraxisButton
                      label="Test"
                      variant="ghost"
                      isDisabled={busy}
                      onClick={() => void handleTestProvider(provider.id)}
                    />
                    <PraxisButton
                      label="Edit"
                      variant="ghost"
                      isDisabled={busy}
                      onClick={() => beginEdit(provider)}
                    />
                    <PraxisButton
                      label="Delete"
                      variant="ghost"
                      icon={<Trash2 size={11} />}
                      isDisabled={busy}
                      onClick={() => void handleDeleteProvider(provider)}
                    />
                  </div>
                </div>
                <div {...stylex.props(styles.hint)}>
                  {provider.base_url} · {provider.models.map((model) => model.id).join(', ')}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div {...stylex.props(styles.card)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <Plus size={13} />
          <PraxisText size="xs" weight="semibold">
            {editingId ? 'Edit provider' : 'Add provider'}
          </PraxisText>
          {editingId && (
            <PraxisButton
              label="Cancel"
              variant="ghost"
              icon={<X size={11} />}
              onClick={resetForm}
            />
          )}
        </div>
        <div {...stylex.props(styles.formGrid)}>
          <div>
            <div {...stylex.props(styles.fieldLabel)}>Provider type</div>
            <PraxisSelect
              ariaLabel="AI provider type"
              value={form.providerType}
              options={PROVIDER_PRESETS.map((item) => ({
                value: item.id,
                label: item.label,
              }))}
              onChange={handleProviderTypeChange}
              fullWidth
            />
          </div>
          <div>
            <div {...stylex.props(styles.fieldLabel)}>Provider name</div>
            <PraxisTextInput
              value={form.label}
              onChange={(value) => setForm((previous) => ({ ...previous, label: value }))}
              placeholder="Provider name"
              ariaLabel="AI provider label"
            />
          </div>
        </div>
        <div {...stylex.props(styles.hint)}>
          {preset.description}
          {form.baseUrl ? ` · ${form.baseUrl}` : ''}
        </div>
        <div {...stylex.props(styles.formStack)}>
          <div>
            <div {...stylex.props(styles.fieldLabel)}>API key</div>
            <PraxisTextInput
              value={form.apiKey}
              onChange={(value) => setForm((previous) => ({ ...previous, apiKey: value }))}
              placeholder={
                editingId
                  ? 'Paste a new API key, or leave blank to keep the stored key'
                  : 'Paste your API key'
              }
              ariaLabel="AI provider API key"
              type="password"
            />
          </div>
          <div {...stylex.props(sharedStyles.rowWrap)}>
            <PraxisButton
              label={busy ? 'Testing…' : 'Test & fetch models'}
              variant="secondary"
              isDisabled={busy || !form.baseUrl.trim()}
              onClick={() => void handleTestConnection()}
            />
            <PraxisText size="xs" color="secondary">
              {availableModels.length > 0
                ? `${availableModels.length} models ready`
                : 'Models appear here after the connection test'}
            </PraxisText>
          </div>
          {availableModels.length > 0 ? (
            <>
              <div>
                <div {...stylex.props(styles.fieldLabel)}>Model</div>
                <PraxisSelect
                  ariaLabel="AI model"
                  value={form.model}
                  options={modelOptions}
                  onChange={applyModel}
                  fullWidth
                />
              </div>
              {manualModel ? (
                <PraxisTextInput
                  value={form.model}
                  onChange={applyModel}
                  placeholder="Model ID"
                  ariaLabel="AI model ID"
                />
              ) : (
                <button
                  type="button"
                  {...stylex.props(styles.inlineLink)}
                  onClick={() => setManualModel(true)}
                >
                  Use a custom model ID
                </button>
              )}
            </>
          ) : (
            <PraxisTextInput
              value={form.model}
              onChange={applyModel}
              placeholder="Model ID"
              ariaLabel="AI model ID"
            />
          )}
          <div {...stylex.props(sharedStyles.rowWrap)}>
            <PraxisSwitch
              label="Chat"
              checked={form.chat}
              onChange={(next) => setForm((previous) => ({ ...previous, chat: next }))}
            />
            <PraxisSwitch
              label="Vision"
              checked={form.vision}
              onChange={(next) => setForm((previous) => ({ ...previous, vision: next }))}
            />
            <PraxisText size="xs" color="secondary">
              Vision is required for image-aware Describe and suggestions.
            </PraxisText>
          </div>
          <button
            type="button"
            {...stylex.props(styles.inlineLink)}
            onClick={() =>
              setForm((previous) => ({ ...previous, advancedOpen: !previous.advancedOpen }))
            }
          >
            {form.advancedOpen ? 'Hide advanced settings' : 'Advanced settings'}
          </button>
          {form.advancedOpen && (
            <div {...stylex.props(styles.formStack)}>
              <div>
                <div {...stylex.props(styles.fieldLabel)}>Base URL</div>
                <PraxisTextInput
                  value={form.baseUrl}
                  onChange={(value) => setForm((previous) => ({ ...previous, baseUrl: value }))}
                  placeholder="Base URL"
                  ariaLabel="AI provider base URL"
                />
              </div>
              <div>
                <div {...stylex.props(styles.fieldLabel)}>Key reference (optional)</div>
                <PraxisTextInput
                  value={form.keyRef}
                  onChange={(value) => setForm((previous) => ({ ...previous, keyRef: value }))}
                  placeholder="env:OPENAI_API_KEY or keyring:provider-id"
                  ariaLabel="AI provider key reference"
                />
              </div>
              <div {...stylex.props(styles.hint)}>
                Provider ID: <code>{form.id}</code>
              </div>
            </div>
          )}
          <div {...stylex.props(styles.rowEnd)}>
            <PraxisButton
              label={editingId ? 'Save provider' : 'Add provider'}
              variant="primary"
              icon={<Check size={12} />}
              isDisabled={busy}
              onClick={() => void handleSaveProvider()}
            />
          </div>
        </div>
      </div>

      <div {...stylex.props(styles.card)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisText size="xs" weight="semibold">
            Routing
          </PraxisText>
          <PraxisText size="xs" color="secondary">
            Choose which model handles each task type.
          </PraxisText>
        </div>
        <div {...stylex.props(styles.formGrid)}>
          <div>
            <div {...stylex.props(styles.hint)}>Chat / text tasks</div>
            <PraxisSelect
              ariaLabel="AI chat route"
              value={chatRoute}
              options={choices}
              onChange={(value) => void handleRoute('chat', value)}
            />
          </div>
          <div>
            <div {...stylex.props(styles.hint)}>Vision / image-aware tasks</div>
            <PraxisSelect
              ariaLabel="AI vision route"
              value={visionRoute}
              options={choices}
              onChange={(value) => void handleRoute('vision', value)}
            />
          </div>
        </div>
        <div {...stylex.props(sharedStyles.rowBetween)}>
          <PraxisSwitch
            label="Use vault context for AI personalization"
            checked={config.personalization !== false}
            onChange={(next) => void handlePersonalization(next)}
          />
          <PraxisButton
            label="Use local heuristics"
            variant="ghost"
            isDisabled={busy}
            onClick={() => void handleUseLocalFallback()}
          />
        </div>
        <div {...stylex.props(styles.hint)}>
          Local heuristics work offline but are limited; they are never selected silently.
        </div>
      </div>
    </div>
  );
};
