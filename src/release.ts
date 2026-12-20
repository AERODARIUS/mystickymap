// Remote Config announcement compatibility level. Release identity is in version.json.
export const APP_BUILD_NUMBER = 1;

export const release = {
  version: 4,
  changes: {
    en: [
      'See public note counts across the map. Tap a number to explore that area.',
    ],
    es: [
      'Descubrí cuántas notas públicas hay en cada zona. Tocá un número para explorarla.',
    ],
    pt: [
      'Veja quantas notas públicas há em cada área. Toque em um número para explorar.',
    ],
    fr: [
      'Découvrez le nombre de notes publiques par zone. Touchez un nombre pour explorer les environs.',
    ],
  },
};

export interface ReleaseAnnouncementChanges {
  en: string[];
  es?: string[];
  pt?: string[];
  fr?: string[];
  [language: string]: string[] | undefined;
}

export interface ReleaseAnnouncement {
  enabled: true;
  version: number;
  minBuild: number;
  changes: ReleaseAnnouncementChanges;
}

export type ResolvedReleaseAnnouncement =
  | {
      status: 'active';
      announcement: ReleaseAnnouncement;
      source: 'remote' | 'bundled';
    }
  | {
      status: 'disabled';
      source: 'remote';
    }
  | {
      status: 'incompatible';
      minBuild: number;
      version?: number;
      source: 'remote';
    };

export const BUNDLED_RELEASE_ANNOUNCEMENT: ReleaseAnnouncement = {
  enabled: true,
  version: release.version,
  minBuild: APP_BUILD_NUMBER,
  changes: {
    en: [...release.changes.en],
    es: [...release.changes.es],
    pt: [...release.changes.pt],
    fr: [...release.changes.fr],
  },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeChangeList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function bundledFallback(): ResolvedReleaseAnnouncement {
  return {
    status: 'active',
    announcement: BUNDLED_RELEASE_ANNOUNCEMENT,
    source: 'bundled',
  };
}

export function parseReleaseAnnouncement(
  rawValue: string | null | undefined,
  source: 'remote' | 'default' | 'static' = 'remote',
  currentBuild: number = APP_BUILD_NUMBER
): ResolvedReleaseAnnouncement {
  if (source === 'static' || typeof rawValue !== 'string' || !rawValue.trim()) {
    return bundledFallback();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    return bundledFallback();
  }

  if (!isPlainObject(parsed) || typeof parsed.enabled !== 'boolean') {
    return bundledFallback();
  }

  if (parsed.enabled === false) {
    return {
      status: 'disabled',
      source: 'remote',
    };
  }

  if (typeof parsed.version !== 'number' || !Number.isFinite(parsed.version) || parsed.version <= 0) {
    return bundledFallback();
  }

  let minBuild = 1;
  if (parsed.minBuild !== undefined) {
    if (typeof parsed.minBuild !== 'number' || !Number.isFinite(parsed.minBuild) || parsed.minBuild < 1) {
      return bundledFallback();
    }
    minBuild = parsed.minBuild;
  }

  if (minBuild > currentBuild) {
    return {
      status: 'incompatible',
      minBuild,
      version: parsed.version,
      source: 'remote',
    };
  }

  if (!isPlainObject(parsed.changes)) {
    return bundledFallback();
  }

  const englishChanges = sanitizeChangeList(parsed.changes.en);
  if (englishChanges.length === 0) {
    return bundledFallback();
  }

  const changes: ReleaseAnnouncementChanges = {
    en: englishChanges,
  };

  for (const [langKey, rawList] of Object.entries(parsed.changes)) {
    if (langKey === 'en') continue;
    const normalizedLang = langKey.trim().toLowerCase();
    if (!normalizedLang) continue;
    const sanitized = sanitizeChangeList(rawList);
    if (sanitized.length > 0) {
      changes[normalizedLang] = sanitized;
    }
  }

  return {
    status: 'active',
    announcement: {
      enabled: true,
      version: parsed.version,
      minBuild,
      changes,
    },
    source: source === 'remote' ? 'remote' : 'bundled',
  };
}

export function getAnnouncementChanges(
  announcement: ReleaseAnnouncement,
  language?: string | null
): string[] {
  const baseLanguage = language?.split('-')[0]?.trim().toLowerCase();
  if (baseLanguage) {
    const localized = announcement.changes[baseLanguage];
    if (Array.isArray(localized) && localized.length > 0) {
      return localized;
    }
  }
  return announcement.changes.en;
}
