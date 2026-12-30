export type ProviderPresetId = 'openai' | 'claude' | 'gemini' | 'deepseek' | 'custom';

interface ProviderPreset {
  id: ProviderPresetId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  chat: boolean;
  vision: boolean;
  description: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini'],
    chat: true,
    vision: true,
    description: 'Official OpenAI Chat Completions endpoint.',
  },
  {
    id: 'claude',
    label: 'Claude',
    baseUrl: 'https://api.anthropic.com/v1/',
    defaultModel: 'claude-sonnet-5-5',
    suggestedModels: [
      'claude-sonnet-5-5',
      'claude-opus-5-5',
      'claude-haiku-5-5',
      'claude-fable-5-2',
    ],
    chat: true,
    vision: true,
    description: 'Claude through Anthropic’s OpenAI SDK compatibility layer.',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash-lite',
    suggestedModels: ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro'],
    chat: true,
    vision: true,
    description: 'Gemini through Google’s OpenAI-compatible endpoint.',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    suggestedModels: ['deepseek-flash', 'deepseek-v4-pro'],
    chat: true,
    vision: true,
    description:
      'DeepSeek V4.1 Flash supports image input. Use deepseek-v4-pro for text-only reasoning.',
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-compatible',
    baseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    chat: true,
    vision: false,
    description: 'Any OpenAI-compatible Chat Completions server.',
  },
];

export function getProviderPreset(id: ProviderPresetId): ProviderPreset {
  return PROVIDER_PRESETS.find((preset) => preset.id === id) ?? PROVIDER_PRESETS[4];
}

export function detectProviderPreset(
  provider: { id: string; base_url: string; protocol: string },
): ProviderPresetId {
  const id = provider.id.toLowerCase();
  const base = provider.base_url.toLowerCase();
  if (provider.protocol === 'local') return 'custom';
  if (id.includes('deepseek') || base.includes('deepseek.com')) return 'deepseek';
  if (id.includes('claude') || id.includes('anthropic') || base.includes('anthropic.com')) {
    return 'claude';
  }
  if (id.includes('gemini') || base.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (id.includes('openai') || base.includes('api.openai.com')) return 'openai';
  return 'custom';
}

export function modelSupportsVision(id: ProviderPresetId, model: string): boolean | null {
  const normalized = model.trim().toLowerCase();
  if (!normalized) return null;
  if (id === 'deepseek') {
    if (normalized.includes('v4-pro')) return false;
    if (normalized.includes('flash')) return true;
    return null;
  }
  if (id === 'claude' || id === 'gemini') return true;
  if (id === 'openai') {
    if (normalized.startsWith('o1') || normalized.startsWith('o3')) return false;
    if (normalized.includes('gpt-3.5')) return false;
    return true;
  }
  return null;
}

export function uniqueProviderId(
  presetId: ProviderPresetId,
  label: string,
  providers: Array<{ id: string }>,
): string {
  const base =
    presetId === 'custom'
      ? label
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'custom'
      : presetId;
  if (!providers.some((provider) => provider.id === base)) return base;
  let suffix = 2;
  while (providers.some((provider) => provider.id === `${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}
