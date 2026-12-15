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
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  modelLabel: string;
  chat: boolean;
  vision: boolean;
  apiKey: string;
  keyRef: string;
}

const EMPTY_FORM: ProviderFormState = {
  id: '',
  label: '',
  baseUrl: '',
  model: '',
  modelLabel: '',
  chat: true,
  vision: true,
  apiKey: '',
  keyRef: '',
};

const emptyConfig: AiConfig = { providers: [], routing: {}, personalization: true };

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
    gap: '7px',
  },
  formGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
    gap: '7px',
  },
  modelChips: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '5px',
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
});

function modelChoices(status: AiStatusDto | null) {
  const choices: Array<{ value: string; label: string }> = [{ value: '', label: 'Auto (first capable model)' }];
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
  const [form, setForm] = useState<ProviderFormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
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
      setLegacyGeminiKey(typeof settings.gemini_api_key === 'string' && settings.gemini_api_key.length > 0);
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

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setAvailableModels([]);
  };

  const beginEdit = (provider: AiProviderConfig) => {
    setEditingId(provider.id);
    setForm({
      id: provider.id,
      label: provider.label,
      baseUrl: provider.base_url,
      model: provider.models[0]?.id ?? '',
      modelLabel: provider.models[0]?.label ?? '',
      chat: provider.models[0]?.capabilities?.includes('chat') ?? true,
      vision: provider.models[0]?.capabilities?.includes('vision') ?? false,
      apiKey: '',
      keyRef: provider.api_key_ref ?? '',
    });
    setAvailableModels([]);
  };

  const handleSaveProvider = async () => {
    const label = form.label.trim();
    const baseUrl = form.baseUrl.trim();
    const modelId = form.model.trim();
    if (!label && !form.id.trim()) {
      addToast('Provider label is required', 'error');
      return;
    }
    if (!baseUrl) {
      addToast('Base URL is required, for example https://api.openai.com/v1', 'error');
      return;
    }
    if (!modelId) {
      addToast('Model ID is required', 'error');
      return;
    }
    setBusy(true);
    try {
      const id = (editingId || form.id.trim() || label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `provider-${Date.now()}`);
      let apiKeyRef = form.keyRef.trim() || null;
      if (form.apiKey.trim()) {
        await invoke('vvault_ai_secret_set', { providerId: id, secret: form.apiKey.trim() });
        apiKeyRef = `keyring:${id}`;
      }
      const existing = config.providers.find((provider) => provider.id === id);
      const capabilities = [
        ...(form.chat ? ['chat'] : []),
        ...(form.vision ? ['vision'] : []),
      ];
      const nextModels = existing ? [...existing.models] : [];
      const modelIndex = nextModels.findIndex((model) => model.id === modelId);
      const modelConfig: AiModelConfig = {
        id: modelId,
        label: form.modelLabel.trim() || modelId,
        capabilities: capabilities.length > 0 ? capabilities : ['chat'],
      };
      if (modelIndex >= 0) nextModels[modelIndex] = { ...nextModels[modelIndex], ...modelConfig };
      else nextModels.push(modelConfig);
      const provider: AiProviderConfig = {
        id,
        label: label || id,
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
      const modelKey = `${id}::${modelId}`;
      if (!routing.chat || !routing.chat.provider_id) {
        routing.chat = { provider_id: id, model: modelId };
      }
      if (form.vision && !routing.vision) {
        routing.vision = { provider_id: id, model: modelId };
      }
      const saved = await saveConfig({ ...config, providers, routing });
      if (saved) {
        addToast(`Saved AI provider "${label || id}"`, 'success');
        resetForm();
      } else {
        void modelKey;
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
      const result = await vaultTransport.query<{ ok: boolean; latency_ms: number; models: string[] }>(
        'ai.test_provider',
        { provider_id: providerId },
      );
      if (providerId === 'local') {
        setAvailableModels(['heuristics']);
      } else {
        setAvailableModels(result.models ?? []);
      }
      addToast(`Provider connected in ${result.latency_ms} ms`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFetchModels = async () => {
    if (!form.id.trim() && !editingId) {
      addToast('Save the provider before fetching models', 'error');
      return;
    }
    setBusy(true);
    try {
      const providerId = editingId || form.id.trim();
      const models = await vaultTransport.query<string[]>('ai.list_models', { provider_id: providerId });
      setAvailableModels(models);
      if (!form.model && models.length > 0) {
        setForm((prev) => ({ ...prev, model: models[0] }));
      }
      addToast(`Found ${models.length} models`, 'success');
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
    if (await saveConfig({
      ...config,
      routing: {
        ...config.routing,
        chat: { provider_id: 'local', model: 'heuristics' },
        vision: { provider_id: 'local', model: 'heuristics' },
      },
    })) {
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
  const chatRoute = config.routing.chat ? `${config.routing.chat.provider_id}::${config.routing.chat.model}` : '';
  const visionRoute = config.routing.vision ? `${config.routing.vision.provider_id}::${config.routing.vision.model}` : '';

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
            <PraxisButton label="Remove"  variant="ghost" onClick={() => void handleDeleteLegacyKey()} />
          </div>
          <div {...stylex.props(styles.hint)}>
            The old Gemini key field is no longer used. Add a Gemini OpenAI-compatible provider below to store the key in the OS keychain instead.
          </div>
        </div>
      )}

      <div {...stylex.props(styles.card)}>
        <div {...stylex.props(sharedStyles.rowBetween)}>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <Cpu size={14} />
            <PraxisText  weight="semibold">
              AI providers
            </PraxisText>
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
          Any OpenAI-compatible endpoint works: OpenAI, OpenRouter, DeepSeek, Groq, Together, a Gemini OpenAI endpoint, or a local server. API keys are stored in the OS keychain, never in vault SQLite.
        </div>
        {config.providers.length === 0 ? (
          <div {...stylex.props(styles.hint)}>No providers yet. Add one below, or use the explicit local heuristics fallback.</div>
        ) : (
          config.providers.map((provider) => {
            const live = status?.providers.find((item) => item.id === provider.id);
            return (
              <div key={provider.id} {...stylex.props(styles.card)}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <PraxisText size="xs" weight="semibold">
                      {provider.label || provider.id}
                    </PraxisText>
                    <PraxisBadge label={provider.id} variant="neutral" />
                    {live?.key_present && <PraxisBadge label="Key present" variant="success" />}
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
            <PraxisButton label="Cancel"  variant="ghost" icon={<X size={11} />} onClick={resetForm} />
          )}
        </div>
        <div {...stylex.props(styles.formGrid)}>
          <PraxisTextInput
            value={form.label}
            onChange={(value) => setForm((prev) => ({ ...prev, label: value }))}
            placeholder="Label (e.g. OpenAI, Local Ollama)"
            ariaLabel="AI provider label"
          />
          <PraxisTextInput
            value={form.id}
            onChange={(value) => setForm((prev) => ({ ...prev, id: value }))}
            placeholder="Stable ID (optional)"
            ariaLabel="AI provider ID"
            isDisabled={Boolean(editingId)}
          />
          <PraxisTextInput
            value={form.baseUrl}
            onChange={(value) => setForm((prev) => ({ ...prev, baseUrl: value }))}
            placeholder="Base URL (e.g. https://api.openai.com/v1)"
            ariaLabel="AI provider base URL"
          />
          <PraxisTextInput
            value={form.model}
            onChange={(value) => setForm((prev) => ({ ...prev, model: value }))}
            placeholder="Model ID"
            ariaLabel="AI model ID"
          />
          <PraxisTextInput
            value={form.apiKey}
            onChange={(value) => setForm((prev) => ({ ...prev, apiKey: value }))}
            placeholder="API key (stored in keychain; blank keeps existing)"
            ariaLabel="AI provider API key"
            type="password"
          />
          <PraxisTextInput
            value={form.keyRef}
            onChange={(value) => setForm((prev) => ({ ...prev, keyRef: value }))}
            placeholder="Key ref (env:OPENAI_API_KEY) — optional"
            ariaLabel="AI provider key reference"
          />
        </div>
        {availableModels.length > 0 && (
          <div {...stylex.props(styles.modelChips)}>
            {availableModels.slice(0, 18).map((model) => (
              <PraxisButton
                key={model}
                label={model}
                
                variant="ghost"
                onClick={() => setForm((prev) => ({ ...prev, model }))}
              />
            ))}
          </div>
        )}
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisSwitch
            label="Chat"
            checked={form.chat}
            onChange={(next) => setForm((prev) => ({ ...prev, chat: next }))}
          />
          <PraxisSwitch
            label="Vision"
            checked={form.vision}
            onChange={(next) => setForm((prev) => ({ ...prev, vision: next }))}
          />
        </div>
        <div {...stylex.props(styles.rowEnd)}>
          <PraxisButton
            label="Fetch models"
            
            variant="secondary"
            isDisabled={busy || (!editingId && !form.id.trim())}
            onClick={() => void handleFetchModels()}
          />
          <PraxisButton
            label={editingId ? 'Save provider' : 'Add provider'}
            
            variant="primary"
            icon={<Check size={12} />}
            isDisabled={busy}
            onClick={() => void handleSaveProvider()}
          />
        </div>
      </div>

      <div {...stylex.props(styles.card)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisText size="xs" weight="semibold">Routing</PraxisText>
          <PraxisText size="xs" color="secondary">Choose which model handles each task type.</PraxisText>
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
          Local heuristics work offline but are limited; they are never selected silently. Use Routing → Auto to let the first capable provider handle a task.
        </div>
      </div>
    </div>
  );
};
