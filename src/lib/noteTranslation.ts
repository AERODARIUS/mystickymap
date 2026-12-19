import { getFunctions, httpsCallable } from 'firebase/functions';
import { auth } from '../firebase';
import type { NotePrivacy } from '../types';

export function getNoteLanguageTag(value?: string): string | undefined {
  if (!value?.trim()) return undefined;

  try {
    const locale = new Intl.Locale(value.trim().replace(/_/g, '-'));
    return ['und', 'mul', 'zxx'].includes(locale.language) ? undefined : locale.baseName;
  } catch {
    return undefined;
  }
}

function getTranslationLanguage(tag: string): string {
  const locale = new Intl.Locale(tag);
  if (locale.language === 'zh') {
    return locale.maximize().script === 'Hant' ? 'zh-TW' : 'zh-CN';
  }
  return locale.language;
}

export function getNoteTranslationLanguages(noteLanguage?: string) {
  if (typeof navigator === 'undefined') return undefined;

  const sourceTag = getNoteLanguageTag(noteLanguage);
  const targetTag = getNoteLanguageTag(navigator.language || navigator.languages?.[0]);
  if (!sourceTag || !targetTag) return undefined;

  const sourceLanguage = getTranslationLanguage(sourceTag);
  const targetLanguage = getTranslationLanguage(targetTag);
  if (sourceLanguage === targetLanguage) return undefined;

  return { sourceLanguage, targetLanguage };
}

interface TranslationRequest {
  text: string;
  sourceLanguage: string;
  targetLanguage: string;
}

export interface TranslateNoteOptions {
  noteId?: string;
  privacy?: NotePrivacy | string;
  userId?: string | null;
}

/**
 * Bounded client-side in-memory LRU + TTL cache + in-flight deduplication.
 *
 * Architectural rationale:
 * - Keeping translations in a bounded per-session LRU cache avoids adding Firestore
 *   read/write amplification and TTL cleanup overhead for UI-only translations.
 * - Keys are scoped by visibility (`public` vs `user:<uid>`) and content hash so
 *   edited notes invalidate automatically and private/unlisted translations never leak
 *   across accounts or remain accessible after logout.
 */
export const DEFAULT_TRANSLATION_CACHE_MAX_ENTRIES = 200;
export const DEFAULT_TRANSLATION_CACHE_TTL_MS = 30 * 60_000;

interface CachedTranslationEntry {
  text: string;
  expiresAtMs: number;
  scope: 'public' | 'non-public';
}

let maxCacheEntries = DEFAULT_TRANSLATION_CACHE_MAX_ENTRIES;
let cacheTtlMs = DEFAULT_TRANSLATION_CACHE_TTL_MS;

const translationCache = new Map<string, CachedTranslationEntry>();
const inFlightTranslations = new Map<string, Promise<{ text: string }>>();

let cacheHits = 0;
let cacheMisses = 0;
let inFlightDeduped = 0;
let cacheEvictions = 0;

function hashTranslationContent(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}:${text.length}`;
}

function resolveViewerScope(options?: TranslateNoteOptions): {
  scopeKey: string;
  scopeType: 'public' | 'non-public';
} {
  if (options?.privacy === 'public') {
    return { scopeKey: 'public', scopeType: 'public' };
  }

  const resolvedUid =
    options?.userId !== undefined
      ? options.userId
      : auth?.currentUser?.uid ?? null;
  const uidSegment = resolvedUid ? resolvedUid : 'anon';
  return { scopeKey: `user:${uidSegment}`, scopeType: 'non-public' };
}

function buildTranslationCacheKey(
  text: string,
  sourceLanguage: string,
  targetLanguage: string,
  options?: TranslateNoteOptions,
): {
  key: string;
  scopeType: 'public' | 'non-public';
} {
  const { scopeKey, scopeType } = resolveViewerScope(options);
  const noteSegment = options?.noteId ? options.noteId.trim() : '';
  const contentHash = hashTranslationContent(text);
  return {
    key: `${scopeKey}|${noteSegment}|${sourceLanguage}->${targetLanguage}|${contentHash}`,
    scopeType,
  };
}

function readCachedTranslation(key: string, nowMs: number): { text: string } | null {
  const entry = translationCache.get(key);
  if (!entry) return null;

  if (entry.expiresAtMs <= nowMs) {
    translationCache.delete(key);
    return null;
  }

  // Refresh LRU recency
  translationCache.delete(key);
  translationCache.set(key, entry);
  return { text: entry.text };
}

function writeCachedTranslation(
  key: string,
  text: string,
  scopeType: 'public' | 'non-public',
  nowMs: number,
): void {
  if (maxCacheEntries <= 0 || cacheTtlMs <= 0) return;

  if (translationCache.has(key)) {
    translationCache.delete(key);
  }
  while (translationCache.size >= maxCacheEntries) {
    const oldestKey = translationCache.keys().next().value;
    if (oldestKey === undefined) break;
    translationCache.delete(oldestKey);
    cacheEvictions += 1;
  }

  translationCache.set(key, {
    text,
    expiresAtMs: nowMs + cacheTtlMs,
    scope: scopeType,
  });
}

export function clearNoteTranslationCache(scope: 'all' | 'non-public' = 'all'): void {
  if (scope === 'all') {
    translationCache.clear();
    inFlightTranslations.clear();
    return;
  }

  for (const [key, entry] of translationCache.entries()) {
    if (entry.scope === 'non-public') {
      translationCache.delete(key);
    }
  }
  for (const key of inFlightTranslations.keys()) {
    if (!key.startsWith('public|')) {
      inFlightTranslations.delete(key);
    }
  }
}

export function getNoteTranslationCacheStats() {
  return {
    size: translationCache.size,
    inFlight: inFlightTranslations.size,
    hits: cacheHits,
    misses: cacheMisses,
    inFlightDeduped,
    evictions: cacheEvictions,
    maxEntries: maxCacheEntries,
    ttlMs: cacheTtlMs,
  };
}

export function configureNoteTranslationCacheForTests(options?: {
  maxEntries?: number;
  ttlMs?: number;
}): void {
  maxCacheEntries = options?.maxEntries ?? DEFAULT_TRANSLATION_CACHE_MAX_ENTRIES;
  cacheTtlMs = options?.ttlMs ?? DEFAULT_TRANSLATION_CACHE_TTL_MS;
}

export function resetNoteTranslationCacheForTests(): void {
  translationCache.clear();
  inFlightTranslations.clear();
  cacheHits = 0;
  cacheMisses = 0;
  inFlightDeduped = 0;
  cacheEvictions = 0;
  maxCacheEntries = DEFAULT_TRANSLATION_CACHE_MAX_ENTRIES;
  cacheTtlMs = DEFAULT_TRANSLATION_CACHE_TTL_MS;
}

export async function translateNoteText(
  text: string,
  sourceLanguage: string,
  targetLanguage: string,
  options?: TranslateNoteOptions,
) {
  const nowMs = Date.now();
  const { key, scopeType } = buildTranslationCacheKey(text, sourceLanguage, targetLanguage, options);

  const cached = readCachedTranslation(key, nowMs);
  if (cached) {
    cacheHits += 1;
    return cached;
  }

  const existingInFlight = inFlightTranslations.get(key);
  if (existingInFlight) {
    inFlightDeduped += 1;
    return existingInFlight;
  }

  cacheMisses += 1;
  // Clearing the cache invalidates the exact pending promise, even if the
  // same user signs in again and requests the same key before it settles.
  const viewer = auth?.currentUser?.uid;
  const requestPromise = (async () => {
    const translate = httpsCallable<TranslationRequest, { text: string }>(
      getFunctions(),
      'translateNoteText',
      { timeout: 25_000 },
    );
    const { data } = await translate({ text, sourceLanguage, targetLanguage });
    if (typeof data?.text !== 'string' || !data.text.trim()) {
      throw new Error('Empty note translation');
    }
    if (!isCurrent() ||
        (scopeType === 'non-public' && viewer !== auth?.currentUser?.uid)) {
      throw new Error('Translation session changed');
    }
    writeCachedTranslation(key, data.text, scopeType, Date.now());
    return data;
  })().finally(() => {
    if (inFlightTranslations.get(key) === requestPromise) {
      inFlightTranslations.delete(key);
    }
  });

  function isCurrent(): boolean { return inFlightTranslations.get(key) === requestPromise; }
  inFlightTranslations.set(key, requestPromise);
  return requestPromise;
}
