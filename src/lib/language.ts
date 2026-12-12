import { SUPPORTED_LANGUAGES } from '../types';

export type SupportedUiLocale = 'en' | 'es' | 'pt' | 'fr';

export const SUPPORTED_UI_LOCALES: readonly SupportedUiLocale[] = ['en', 'es', 'pt', 'fr'] as const;

const UI_LOCALE_SET = new Set<string>(SUPPORTED_UI_LOCALES);

const BASE_LANGUAGE_TO_NOTE_CODE: Record<string, string> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
  pt: 'pt-BR',
  ja: 'ja-JP',
  ko: 'ko-KR',
  zh: 'zh-CN',
};

function normalizeTag(tag: string | null | undefined): string {
  return (tag || '').trim().replace(/_/g, '-');
}

function getBaseLanguage(tag: string): string {
  const normalized = normalizeTag(tag).toLowerCase();
  if (!normalized) return '';
  return normalized.split('-')[0] || '';
}

function collectBrowserCandidates(preferredLocales?: readonly string[]): string[] {
  if (preferredLocales && preferredLocales.length > 0) {
    return preferredLocales.map(normalizeTag).filter(Boolean);
  }
  if (typeof navigator === 'undefined') {
    return [];
  }
  const list: string[] = [];
  if (Array.isArray(navigator.languages)) {
    for (const lang of navigator.languages) {
      const normalized = normalizeTag(lang);
      if (normalized) list.push(normalized);
    }
  }
  if (navigator.language) {
    const normalized = normalizeTag(navigator.language);
    if (normalized && !list.includes(normalized)) {
      list.push(normalized);
    }
  }
  return list;
}

/**
 * Resolves the UI locale (`en`, `es`, `pt`, `fr`) from an explicit locale string
 * or the browser's `navigator.languages` / `navigator.language`, falling back to `en`.
 */
export function resolveSupportedUiLocale(
  localeOrList?: string | readonly string[] | null
): SupportedUiLocale {
  const candidates =
    typeof localeOrList === 'string'
      ? [normalizeTag(localeOrList)].filter(Boolean)
      : collectBrowserCandidates(localeOrList || undefined);

  for (const candidate of candidates) {
    const base = getBaseLanguage(candidate);
    if (UI_LOCALE_SET.has(base)) {
      return base as SupportedUiLocale;
    }
  }
  return 'en';
}

/**
 * Resolves a browser locale list or language code to one of `SUPPORTED_LANGUAGES`
 * (e.g. `'es'` or `'es-AR'` -> `'es-ES'`, `'pt'` -> `'pt-BR'`, `'en-GB'` -> `'en-US'`),
 * falling back to `'en-US'` when unsupported.
 */
export function resolveDefaultNoteLanguage(
  localeOrList?: string | readonly string[] | null
): string {
  const candidates =
    typeof localeOrList === 'string'
      ? [normalizeTag(localeOrList)].filter(Boolean)
      : collectBrowserCandidates(localeOrList || undefined);

  for (const candidate of candidates) {
    const exactMatch = SUPPORTED_LANGUAGES.find(
      (lang) => lang.code.toLowerCase() === candidate.toLowerCase()
    );
    if (exactMatch) {
      return exactMatch.code;
    }
    const base = getBaseLanguage(candidate);
    const mapped = BASE_LANGUAGE_TO_NOTE_CODE[base];
    if (mapped) {
      return mapped;
    }
  }
  return 'en-US';
}

/**
 * Returns the UI display label for a stored note language code (falling back
 * cleanly for bare codes like `'es'` -> Español / Spanish or preserving unknown tags).
 */
export function resolveNoteLanguageDisplay(
  languageCode: string | null | undefined,
  fallbackUnspecified?: string
): string {
  const trimmed = normalizeTag(languageCode);
  if (!trimmed) {
    return fallbackUnspecified || 'Unspecified';
  }
  const exact = SUPPORTED_LANGUAGES.find(
    (lang) => lang.code.toLowerCase() === trimmed.toLowerCase()
  );
  if (exact) {
    return exact.label;
  }
  const base = getBaseLanguage(trimmed);
  const mappedCode = BASE_LANGUAGE_TO_NOTE_CODE[base];
  if (mappedCode) {
    const mappedLang = SUPPORTED_LANGUAGES.find((lang) => lang.code === mappedCode);
    if (mappedLang) return mappedLang.label;
  }
  return trimmed;
}
