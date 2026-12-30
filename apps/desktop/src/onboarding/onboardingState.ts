type IndexChoice = 'pending' | 'accepted' | 'skipped';

export interface OnboardingRecord {
  version: 1;
  vaultComplete: boolean;
  vaultSkipped: boolean;
  galleryComplete: boolean;
  gallerySkipped: boolean;
  indexChoice: IndexChoice;
  vaultDir: string | null;
  updatedAt?: string;
}

const KEY = 'vvault.onboarding.v1';
const GALLERY_SEED_KEY = 'vvault.galleryVault.seeded';

function hasLegacyUsage(): boolean {
  try {
    if (localStorage.getItem(GALLERY_SEED_KEY) === '1') return true;
    const knownRaw = localStorage.getItem('vvault.knownVaults');
    if (knownRaw) {
      const known = JSON.parse(knownRaw) as unknown;
      if (Array.isArray(known) && known.length > 0) return true;
    }
    const sessionsRaw = localStorage.getItem('vvault.vaultSessions.v2');
    if (sessionsRaw) {
      const sessions = JSON.parse(sessionsRaw) as {
        lastVaultDir?: string | null;
        byVault?: Record<string, unknown>;
      };
      if (sessions.lastVaultDir || Object.keys(sessions.byVault ?? {}).length > 0) return true;
    }
    const legacyRaw = localStorage.getItem('vvault.sessionState.v1');
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as { lastVaultDir?: string | null };
      if (legacy.lastVaultDir) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function defaultRecord(): OnboardingRecord {
  const legacy = hasLegacyUsage();
  return {
    version: 1,
    vaultComplete: legacy,
    vaultSkipped: false,
    galleryComplete: legacy,
    gallerySkipped: false,
    indexChoice: 'pending',
    vaultDir: null,
  };
}

export function loadOnboarding(): OnboardingRecord {
  const fallback = defaultRecord();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<OnboardingRecord>;
    return {
      ...fallback,
      ...parsed,
      version: 1,
      vaultComplete: parsed.vaultComplete === true,
      vaultSkipped: parsed.vaultSkipped === true,
      galleryComplete: parsed.galleryComplete === true,
      gallerySkipped: parsed.gallerySkipped === true,
      indexChoice:
        parsed.indexChoice === 'accepted' || parsed.indexChoice === 'skipped'
          ? parsed.indexChoice
          : 'pending',
      vaultDir: typeof parsed.vaultDir === 'string' ? parsed.vaultDir : null,
    };
  } catch {
    return fallback;
  }
}

export function saveOnboarding(patch: Partial<OnboardingRecord>): OnboardingRecord {
  const next: OnboardingRecord = {
    ...loadOnboarding(),
    ...patch,
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // The in-memory modal still works when storage is unavailable.
  }
  return next;
}

export function isOnboardingComplete(record: OnboardingRecord = loadOnboarding()): boolean {
  return record.vaultComplete && record.galleryComplete;
}

export function markGallerySeeded(): void {
  try {
    localStorage.setItem(GALLERY_SEED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}
