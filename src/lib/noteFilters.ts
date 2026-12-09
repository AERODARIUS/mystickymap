import { ModerationState, Note, NotePrivacy, SUPPORTED_LANGUAGES } from '../types';
import { isNoteExpired, parseCalendarDate } from './expiration';
import { compareEmojiCatalogOrder, NO_EMOJI_FILTER_KEY } from './emojiCatalog';
import {
  clearAllSelection,
  getSelectionExplicitCount,
  isValueSelected,
  MAX_AUTHOR_SELECTIONS,
  MAX_EMOJI_SELECTIONS,
  MAX_SEARCH_TERM_CODE_POINTS,
  normalizeSelectionState,
  selectAllSelection,
  type SelectionMode,
  type SelectionState,
  sliceUnicodeCodePoints,
  toggleSelectionValue,
  trimSelectionToLimit,
} from './filterSelection';
import { normalizeGroupName } from './groups';
import { markdownToPlainText } from './richText';

export type NearbyTab = 'nearby' | 'my_notes';
export type NoteTypeFilter = 'all' | 'text' | 'audio';
export type ContentFormatFilter = 'all' | 'markdown' | 'plain';
export type DateRangePreset = 'all' | '24h' | '7d' | '30d' | 'custom';
export type ExpirationStatusFilter =
  | 'all'
  | 'active'
  | 'expired'
  | 'with_expiration'
  | 'no_expiration';
export type EditedFilter = 'all' | 'edited' | 'unedited';
export type NoteSortOption = 'nearest' | 'newest' | 'oldest' | 'updated';

export const DEFAULT_NOTE_COLOR = '#10b981';
export { NO_EMOJI_FILTER_KEY };
export const UNSPECIFIED_LANGUAGE_KEY = '__unspecified__';
const EDITED_THRESHOLD_MS = 5000;

export const KNOWN_COLOR_KEYS: Record<string, string> = {
  '#0d9488': 'filters.color_teal',
  '#00a88f': 'filters.color_mint',
  '#10b981': 'filters.color_emerald',
  '#3b82f6': 'filters.color_blue',
  '#f59e0b': 'filters.color_amber',
  '#ef4444': 'filters.color_red',
  '#8b5cf6': 'filters.color_violet',
};

export interface NearbyNoteFilters {
  searchTerm: string;
  onlyMine: boolean;
  authors: string[];
  authorMode?: SelectionMode;
  privacies: NotePrivacy[];
  languages: string[];
  noteType: NoteTypeFilter;
  contentFormat: ContentFormatFilter;
  colors: string[];
  emojis: string[];
  emojiMode?: SelectionMode;
  datePreset: DateRangePreset;
  dateFrom: string;
  dateTo: string;
  edited: EditedFilter;
  expirationStatus: ExpirationStatusFilter;
  moderationStates: ModerationState[];
  sortBy: NoteSortOption;
}

export interface FacetOption<T extends string = string> {
  value: T;
  label: string;
  count: number;
}

export interface NoteFilterFacets {
  authors: FacetOption[];
  privacies: FacetOption<NotePrivacy>[];
  languages: FacetOption[];
  colors: FacetOption[];
  emojis: FacetOption[];
  types: Record<'text' | 'audio', number>;
  formats: Record<'markdown' | 'plain', number>;
  editedCounts: { edited: number; unedited: number };
  expirationCounts: {
    active: number;
    expired: number;
    withExpiration: number;
    noExpiration: number;
  };
  moderationStates: FacetOption<ModerationState>[];
}

export const NOTE_FILTERS_STORAGE_KEY = 'spotheon_note_filters_v1';

export function createDefaultNearbyFilters(tab: NearbyTab = 'nearby'): NearbyNoteFilters {
  return {
    searchTerm: '',
    onlyMine: false,
    authors: [],
    privacies: [],
    languages: [],
    noteType: 'all',
    contentFormat: 'all',
    colors: [],
    emojis: [],
    datePreset: 'all',
    dateFrom: '',
    dateTo: '',
    edited: 'all',
    expirationStatus: 'all',
    moderationStates: [],
    sortBy: tab === 'nearby' ? 'nearest' : 'newest',
  };
}

const VALID_PRIVACIES: ReadonlySet<NotePrivacy> = new Set(['public', 'unlisted', 'private']);
const VALID_NOTE_TYPES: ReadonlySet<NoteTypeFilter> = new Set(['all', 'text', 'audio']);
const VALID_CONTENT_FORMATS: ReadonlySet<ContentFormatFilter> = new Set(['all', 'markdown', 'plain']);
const VALID_DATE_PRESETS: ReadonlySet<DateRangePreset> = new Set(['all', '24h', '7d', '30d', 'custom']);
const VALID_EDITED_FILTERS: ReadonlySet<EditedFilter> = new Set(['all', 'edited', 'unedited']);
const VALID_EXPIRATION_FILTERS: ReadonlySet<ExpirationStatusFilter> = new Set([
  'all',
  'active',
  'expired',
  'with_expiration',
  'no_expiration',
]);
const VALID_MODERATION_STATES: ReadonlySet<ModerationState> = new Set([
  'visible',
  'pending_review',
  'removed',
]);
const VALID_SORT_OPTIONS: ReadonlySet<NoteSortOption> = new Set([
  'nearest',
  'newest',
  'oldest',
  'updated',
]);

function sanitizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim() && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

const VALID_SELECTION_MODES: ReadonlySet<SelectionMode> = new Set([
  'all',
  'none',
  'include',
  'exclude',
]);

export function getAuthorSelectionState(
  filters: Pick<NearbyNoteFilters, 'authors' | 'authorMode'>
): SelectionState<string> {
  if (filters.authorMode === 'exclude') {
    return normalizeSelectionState({ mode: 'exclude', values: filters.authors }, 'all');
  }
  if (filters.authorMode === 'none') {
    return { mode: 'none' };
  }
  if (filters.authors.length > 0) {
    return normalizeSelectionState({ mode: 'include', values: filters.authors }, 'all');
  }
  return { mode: 'all' };
}

export function getEmojiSelectionState(
  filters: Pick<NearbyNoteFilters, 'emojis' | 'emojiMode'>
): SelectionState<string> {
  if (filters.emojiMode === 'exclude') {
    return normalizeSelectionState({ mode: 'exclude', values: filters.emojis }, 'all');
  }
  if (filters.emojiMode === 'none') {
    return { mode: 'none' };
  }
  if (filters.emojis.length > 0) {
    return normalizeSelectionState({ mode: 'include', values: filters.emojis }, 'all');
  }
  return { mode: 'all' };
}

export function withAuthorSelection(
  filters: NearbyNoteFilters,
  rawSelection: SelectionState<string>
): NearbyNoteFilters {
  const selection = normalizeSelectionState(rawSelection, 'all');
  if (selection.mode === 'all') {
    const next = { ...filters, authors: [] };
    delete next.authorMode;
    return next;
  }
  if (selection.mode === 'none') {
    return { ...filters, authors: [], authorMode: 'none' };
  }
  return {
    ...filters,
    authors: [...selection.values],
    authorMode: selection.mode,
  };
}

export function withEmojiSelection(
  filters: NearbyNoteFilters,
  rawSelection: SelectionState<string>
): NearbyNoteFilters {
  const selection = normalizeSelectionState(rawSelection, 'all');
  if (selection.mode === 'all') {
    const next = { ...filters, emojis: [] };
    delete next.emojiMode;
    return next;
  }
  if (selection.mode === 'none') {
    return { ...filters, emojis: [], emojiMode: 'none' };
  }
  return {
    ...filters,
    emojis: [...selection.values],
    emojiMode: selection.mode,
  };
}

export function sanitizeSearchTerm(value: unknown): string {
  if (typeof value !== 'string') return '';
  return sliceUnicodeCodePoints(value, MAX_SEARCH_TERM_CODE_POINTS);
}

export function loadSharedNoteFilters(
  storage: Storage | undefined = typeof window !== 'undefined' ? window.localStorage : undefined
): NearbyNoteFilters {
  const defaults = createDefaultNearbyFilters('nearby');
  if (!storage) return defaults;

  try {
    const raw = storage.getItem(NOTE_FILTERS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<NearbyNoteFilters> | null;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const authors = sanitizeStringList(parsed.authors);
    const authorMode = VALID_SELECTION_MODES.has(parsed.authorMode as SelectionMode)
      ? (parsed.authorMode as SelectionMode)
      : undefined;
    const emojis = sanitizeStringList(parsed.emojis);
    const emojiMode = VALID_SELECTION_MODES.has(parsed.emojiMode as SelectionMode)
      ? (parsed.emojiMode as SelectionMode)
      : undefined;

    const base: NearbyNoteFilters = {
      searchTerm: '',
      onlyMine: Boolean(parsed.onlyMine),
      authors,
      ...(authorMode && authorMode !== 'all' ? { authorMode } : {}),
      privacies: sanitizeStringList(parsed.privacies).filter((p): p is NotePrivacy =>
        VALID_PRIVACIES.has(p as NotePrivacy)
      ),
      languages: sanitizeStringList(parsed.languages),
      noteType: VALID_NOTE_TYPES.has(parsed.noteType as NoteTypeFilter)
        ? (parsed.noteType as NoteTypeFilter)
        : 'all',
      contentFormat: VALID_CONTENT_FORMATS.has(parsed.contentFormat as ContentFormatFilter)
        ? (parsed.contentFormat as ContentFormatFilter)
        : 'all',
      colors: sanitizeStringList(parsed.colors),
      emojis,
      ...(emojiMode && emojiMode !== 'all' ? { emojiMode } : {}),
      datePreset: VALID_DATE_PRESETS.has(parsed.datePreset as DateRangePreset)
        ? (parsed.datePreset as DateRangePreset)
        : 'all',
      dateFrom: typeof parsed.dateFrom === 'string' ? parsed.dateFrom : '',
      dateTo: typeof parsed.dateTo === 'string' ? parsed.dateTo : '',
      edited: VALID_EDITED_FILTERS.has(parsed.edited as EditedFilter)
        ? (parsed.edited as EditedFilter)
        : 'all',
      expirationStatus: VALID_EXPIRATION_FILTERS.has(parsed.expirationStatus as ExpirationStatusFilter)
        ? (parsed.expirationStatus as ExpirationStatusFilter)
        : 'all',
      moderationStates: sanitizeStringList(parsed.moderationStates).filter(
        (m): m is ModerationState => VALID_MODERATION_STATES.has(m as ModerationState)
      ),
      sortBy: VALID_SORT_OPTIONS.has(parsed.sortBy as NoteSortOption)
        ? (parsed.sortBy as NoteSortOption)
        : 'nearest',
    };

    // Normalize selection states consistently while preserving legacy overflowing arrays
    const withAuth = withAuthorSelection(base, getAuthorSelectionState(base));
    return withEmojiSelection(withAuth, getEmojiSelectionState(withAuth));
  } catch {
    return defaults;
  }
}

export function saveSharedNoteFilters(
  filters: NearbyNoteFilters,
  storage: Storage | undefined = typeof window !== 'undefined' ? window.localStorage : undefined
): void {
  if (!storage) return;
  try {
    const toPersist: NearbyNoteFilters = {
      ...filters,
      searchTerm: '',
    };
    storage.setItem(NOTE_FILTERS_STORAGE_KEY, JSON.stringify(toPersist));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function toTimestampMillis(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.getTime();
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof value === 'object') {
    if ('toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
      const ms = (value as { toMillis: () => number }).toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if ('toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
      const d = (value as { toDate: () => Date }).toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null;
    }
    if ('seconds' in value && typeof (value as { seconds: number }).seconds === 'number') {
      const sec = (value as { seconds: number; nanoseconds?: number }).seconds;
      const ns = (value as { nanoseconds?: number }).nanoseconds ?? 0;
      return sec * 1000 + Math.floor(ns / 1e6);
    }
  }
  return null;
}

export function normalizeNoteColor(color?: string): string {
  const trimmed = (color || '').trim().toLowerCase();
  return trimmed || DEFAULT_NOTE_COLOR;
}

export function getAuthorFilterKey(note: Pick<Note, 'authorId' | 'authorName'>): string {
  const id = (note.authorId || '').trim();
  if (id) return `id:${id}`;
  const name = (note.authorName || '').trim().toLowerCase();
  return name ? `name:${name}` : 'name:unknown';
}

export function isNoteEdited(note: Pick<Note, 'createdAt' | 'updatedAt'>): boolean {
  const createdMs = toTimestampMillis(note.createdAt);
  const updatedMs = toTimestampMillis(note.updatedAt);
  if (createdMs === null || updatedMs === null) return false;
  return updatedMs - createdMs > EDITED_THRESHOLD_MS;
}

export function getLanguageLabel(code: string, unspecifiedLabel = 'Unspecified'): string {
  if (code === UNSPECIFIED_LANGUAGE_KEY) return unspecifiedLabel;
  const known = SUPPORTED_LANGUAGES.find(
    (lang) => lang.code.toLowerCase() === code.toLowerCase()
  );
  if (known) return known.label;
  const base = code.split('-')[0]?.toLowerCase();
  const baseMatch = SUPPORTED_LANGUAGES.find(
    (lang) => lang.code.split('-')[0]?.toLowerCase() === base
  );
  return baseMatch ? `${baseMatch.label} (${code})` : code;
}

export function extractNoteFilterFacets(
  notes: ReadonlyArray<Note>,
  now: number | Date = Date.now(),
  locale?: string
): NoteFilterFacets {
  const authorMap = new Map<string, { label: string; count: number }>();
  const privacyCounts = new Map<NotePrivacy, number>();
  const languageCounts = new Map<string, number>();
  const colorCounts = new Map<string, number>();
  const emojiCounts = new Map<string, number>();
  const moderationCounts = new Map<ModerationState, number>();

  const types: Record<'text' | 'audio', number> = { text: 0, audio: 0 };
  const formats: Record<'markdown' | 'plain', number> = { markdown: 0, plain: 0 };
  let edited = 0;
  let unedited = 0;
  let active = 0;
  let expired = 0;
  let withExpiration = 0;
  let noExpiration = 0;

  for (const note of notes) {
    const authorKey = getAuthorFilterKey(note);
    const authorLabel = (note.authorName || 'Explorer').trim() || 'Explorer';
    const prevAuthor = authorMap.get(authorKey);
    if (prevAuthor) {
      prevAuthor.count += 1;
    } else {
      authorMap.set(authorKey, { label: authorLabel, count: 1 });
    }

    const privacy = note.privacy || 'public';
    privacyCounts.set(privacy, (privacyCounts.get(privacy) ?? 0) + 1);

    const langKey = (note.language || '').trim() || UNSPECIFIED_LANGUAGE_KEY;
    languageCounts.set(langKey, (languageCounts.get(langKey) ?? 0) + 1);

    const colorKey = normalizeNoteColor(note.color);
    colorCounts.set(colorKey, (colorCounts.get(colorKey) ?? 0) + 1);

    const emojiKey = (note.emoji || '').trim() || NO_EMOJI_FILTER_KEY;
    emojiCounts.set(emojiKey, (emojiCounts.get(emojiKey) ?? 0) + 1);

    if (note.type === 'audio') {
      types.audio += 1;
    } else {
      types.text += 1;
    }

    if (note.contentFormat === 'markdown') {
      formats.markdown += 1;
    } else {
      formats.plain += 1;
    }

    if (isNoteEdited(note)) {
      edited += 1;
    } else {
      unedited += 1;
    }

    if (isNoteExpired(note, now)) {
      expired += 1;
    } else {
      active += 1;
    }

    if (note.expiresAt !== null && note.expiresAt !== undefined) {
      withExpiration += 1;
    } else {
      noExpiration += 1;
    }

    const modState: ModerationState = note.moderationState || 'visible';
    moderationCounts.set(modState, (moderationCounts.get(modState) ?? 0) + 1);
  }

  const authors: FacetOption[] = Array.from(authorMap.entries())
    .map(([value, info]) => ({ value, label: info.label, count: info.count }))
    .sort((a, b) => a.label.localeCompare(b.label, locale, { sensitivity: 'base' }));

  const privacyOrder: NotePrivacy[] = ['public', 'unlisted', 'private'];
  const privacies: FacetOption<NotePrivacy>[] = privacyOrder
    .filter((p) => privacyCounts.has(p))
    .map((p) => ({ value: p, label: p, count: privacyCounts.get(p) ?? 0 }));

  const languages: FacetOption[] = Array.from(languageCounts.entries())
    .map(([value, count]) => ({
      value,
      label: getLanguageLabel(value),
      count,
    }))
    .sort((a, b) => {
      if (a.value === UNSPECIFIED_LANGUAGE_KEY) return 1;
      if (b.value === UNSPECIFIED_LANGUAGE_KEY) return -1;
      return a.label.localeCompare(b.label, locale, { sensitivity: 'base' });
    });

  const colors: FacetOption[] = Array.from(colorCounts.entries())
    .map(([value, count]) => ({ value, label: value.toUpperCase(), count }))
    .sort((a, b) => b.count - a.count);

  const emojis: FacetOption[] = Array.from(emojiCounts.entries())
    .map(([value, count]) => ({ value, label: value, count }))
    .sort((a, b) => {
      if (a.value === NO_EMOJI_FILTER_KEY) return 1;
      if (b.value === NO_EMOJI_FILTER_KEY) return -1;
      if (b.count !== a.count) return b.count - a.count;
      return compareEmojiCatalogOrder(a.value, b.value);
    });

  const moderationOrder: ModerationState[] = ['visible', 'pending_review', 'removed'];
  const moderationStates: FacetOption<ModerationState>[] = moderationOrder
    .filter((m) => moderationCounts.has(m))
    .map((m) => ({ value: m, label: m, count: moderationCounts.get(m) ?? 0 }));

  return {
    authors,
    privacies,
    languages,
    colors,
    emojis,
    types,
    formats,
    editedCounts: { edited, unedited },
    expirationCounts: { active, expired, withExpiration, noExpiration },
    moderationStates,
  };
}

function getLocalDayStartMs(dateStr: string): number | null {
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) return null;
  return new Date(parsed.year, parsed.month - 1, parsed.day, 0, 0, 0, 0).getTime();
}

function getLocalDayEndMs(dateStr: string): number | null {
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) return null;
  return new Date(parsed.year, parsed.month - 1, parsed.day, 23, 59, 59, 999).getTime();
}

export interface ApplyNoteFiltersOptions {
  viewerUid?: string | null;
  now?: number | Date;
}

export function applyNearbyNoteFilters<T extends Note>(
  notes: ReadonlyArray<T>,
  filters: NearbyNoteFilters,
  options: ApplyNoteFiltersOptions = {}
): T[] {
  const { viewerUid, now = Date.now() } = options;
  const nowMs = now instanceof Date ? now.getTime() : now;

  const lowerSearch = filters.searchTerm.trim().toLowerCase();
  const authorSelection = getAuthorSelectionState(filters);
  const authorSet =
    authorSelection.mode === 'include' || authorSelection.mode === 'exclude'
      ? new Set(authorSelection.values)
      : undefined;
  const privacySet = filters.privacies.length > 0 ? new Set(filters.privacies) : null;
  const languageSet = filters.languages.length > 0 ? new Set(filters.languages) : null;
  const colorSet = filters.colors.length > 0 ? new Set(filters.colors.map((c) => c.toLowerCase())) : null;
  const emojiSelection = getEmojiSelectionState(filters);
  const emojiSet =
    emojiSelection.mode === 'include' || emojiSelection.mode === 'exclude'
      ? new Set(emojiSelection.values)
      : undefined;
  const moderationSet =
    filters.moderationStates.length > 0 ? new Set(filters.moderationStates) : null;

  let minCreatedMs: number | null = null;
  let maxCreatedMs: number | null = null;

  if (filters.datePreset === '24h') {
    minCreatedMs = nowMs - 24 * 60 * 60 * 1000;
  } else if (filters.datePreset === '7d') {
    minCreatedMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  } else if (filters.datePreset === '30d') {
    minCreatedMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  } else if (filters.datePreset === 'custom') {
    minCreatedMs = getLocalDayStartMs(filters.dateFrom);
    maxCreatedMs = getLocalDayEndMs(filters.dateTo);
  }

  return notes.filter((note) => {
    if (lowerSearch) {
      const plainText = markdownToPlainText(note.content || '', note.contentFormat).toLowerCase();
      const authorLower = (note.authorName || '').toLowerCase();
      const groupLower = (normalizeGroupName(note.group) || '').toLowerCase();
      if (
        !plainText.includes(lowerSearch) &&
        !authorLower.includes(lowerSearch) &&
        !groupLower.includes(lowerSearch)
      ) {
        return false;
      }
    }

    if (filters.onlyMine && (!viewerUid || note.authorId !== viewerUid)) {
      return false;
    }

    if (authorSelection.mode !== 'all') {
      if (!isValueSelected(authorSelection, getAuthorFilterKey(note), authorSet)) {
        return false;
      }
    }

    if (privacySet && !privacySet.has(note.privacy || 'public')) {
      return false;
    }

    if (languageSet) {
      const langKey = (note.language || '').trim() || UNSPECIFIED_LANGUAGE_KEY;
      if (!languageSet.has(langKey)) {
        return false;
      }
    }

    if (filters.noteType !== 'all' && note.type !== filters.noteType) {
      return false;
    }

    if (filters.contentFormat !== 'all') {
      const noteFormat = note.contentFormat === 'markdown' ? 'markdown' : 'plain';
      if (noteFormat !== filters.contentFormat) {
        return false;
      }
    }

    if (colorSet && !colorSet.has(normalizeNoteColor(note.color))) {
      return false;
    }

    if (emojiSelection.mode !== 'all') {
      const emojiKey = (note.emoji || '').trim() || NO_EMOJI_FILTER_KEY;
      if (!isValueSelected(emojiSelection, emojiKey, emojiSet)) {
        return false;
      }
    }

    if (minCreatedMs !== null || maxCreatedMs !== null) {
      const createdMs = toTimestampMillis(note.createdAt);
      if (createdMs === null) return false;
      if (minCreatedMs !== null && createdMs < minCreatedMs) return false;
      if (maxCreatedMs !== null && createdMs > maxCreatedMs) return false;
    }

    if (filters.edited !== 'all') {
      const edited = isNoteEdited(note);
      if (filters.edited === 'edited' && !edited) return false;
      if (filters.edited === 'unedited' && edited) return false;
    }

    if (filters.expirationStatus !== 'all') {
      const expired = isNoteExpired(note, nowMs);
      const hasExp = note.expiresAt !== null && note.expiresAt !== undefined;
      if (filters.expirationStatus === 'active' && expired) return false;
      if (filters.expirationStatus === 'expired' && !expired) return false;
      if (filters.expirationStatus === 'with_expiration' && !hasExp) return false;
      if (filters.expirationStatus === 'no_expiration' && hasExp) return false;
    }

    if (moderationSet) {
      const state: ModerationState = note.moderationState || 'visible';
      if (!moderationSet.has(state)) return false;
    }

    return true;
  });
}

export function sortNearbyNotes<T extends Note & { distance?: number }>(
  notes: ReadonlyArray<T>,
  sortBy: NoteSortOption
): T[] {
  const copy = [...notes];
  if (sortBy === 'nearest') {
    copy.sort((a, b) => {
      const distA = a.distance ?? Infinity;
      const distB = b.distance ?? Infinity;
      if (distA !== distB) return distA - distB;
      return (a.authorName || '').localeCompare(b.authorName || '');
    });
    return copy;
  }

  if (sortBy === 'newest') {
    copy.sort((a, b) => (toTimestampMillis(b.createdAt) ?? 0) - (toTimestampMillis(a.createdAt) ?? 0));
    return copy;
  }

  if (sortBy === 'oldest') {
    copy.sort((a, b) => (toTimestampMillis(a.createdAt) ?? 0) - (toTimestampMillis(b.createdAt) ?? 0));
    return copy;
  }

  if (sortBy === 'updated') {
    copy.sort((a, b) => {
      const updA = toTimestampMillis(a.updatedAt) ?? toTimestampMillis(a.createdAt) ?? 0;
      const updB = toTimestampMillis(b.updatedAt) ?? toTimestampMillis(b.createdAt) ?? 0;
      return updB - updA;
    });
    return copy;
  }

  return copy;
}

export function countActiveExtraFilters(filters: NearbyNoteFilters): number {
  let count = 0;
  if (filters.onlyMine) count += 1;
  const authorSel = getAuthorSelectionState(filters);
  if (authorSel.mode === 'none') count += 1;
  else if (authorSel.mode === 'include' || authorSel.mode === 'exclude') count += authorSel.values.length;

  count += filters.privacies.length;
  count += filters.languages.length;
  if (filters.noteType !== 'all') count += 1;
  if (filters.contentFormat !== 'all') count += 1;
  count += filters.colors.length;

  const emojiSel = getEmojiSelectionState(filters);
  if (emojiSel.mode === 'none') count += 1;
  else if (emojiSel.mode === 'include' || emojiSel.mode === 'exclude') count += emojiSel.values.length;

  if (
    filters.datePreset !== 'all' &&
    (filters.datePreset !== 'custom' || Boolean(filters.dateFrom || filters.dateTo))
  ) {
    count += 1;
  }
  if (filters.edited !== 'all') count += 1;
  if (filters.expirationStatus !== 'all') count += 1;
  count += filters.moderationStates.length;
  return count;
}

export function toggleArrayValue<T extends string>(items: ReadonlyArray<T>, value: T): T[] {
  return items.includes(value)
    ? items.filter((item) => item !== value)
    : [...items, value];
}

export interface MultiSelectTransitionResult {
  filters: NearbyNoteFilters;
  changed: boolean;
  limitReached: boolean;
  limit?: number;
  limitMode?: 'include' | 'exclude';
  /**
   * Indicates whether all items should appear visually selected (exclude or all-checked UI state).
   */
  allSelectedUI: boolean;
}

export function toggleAuthorInFilters(
  filters: NearbyNoteFilters,
  authorKey: string,
  options: { allSelectedUI?: boolean } = {}
): MultiSelectTransitionResult {
  const current = getAuthorSelectionState(filters);
  const allMeansChecked =
    current.mode === 'exclude' || Boolean(options.allSelectedUI);

  const result = toggleSelectionValue(current, authorKey, {
    limit: MAX_AUTHOR_SELECTIONS,
    emptyBehavior: 'all',
    allMeansChecked,
  });

  if (!result.changed) {
    return {
      filters,
      changed: false,
      limitReached: result.limitReached,
      limit: result.limit,
      limitMode: result.limitMode,
      allSelectedUI: current.mode === 'exclude' || (current.mode === 'all' && allMeansChecked),
    };
  }

  const nextFilters = withAuthorSelection(
    { ...filters, onlyMine: false },
    result.state
  );

  // Preserve visual all-selected state if user just removed the last exclusion (`exclude` -> `all`)
  const staysAllSelected =
    current.mode === 'exclude' && result.state.mode === 'all';

  return {
    filters: nextFilters,
    changed: true,
    limitReached: false,
    allSelectedUI: result.state.mode === 'exclude' || staysAllSelected,
  };
}

export function toggleEmojiInFilters(
  filters: NearbyNoteFilters,
  emojiKey: string,
  options: { allSelectedUI?: boolean } = {}
): MultiSelectTransitionResult {
  const current = getEmojiSelectionState(filters);
  const allMeansChecked =
    current.mode === 'exclude' || Boolean(options.allSelectedUI);

  const result = toggleSelectionValue(current, emojiKey, {
    limit: MAX_EMOJI_SELECTIONS,
    emptyBehavior: 'all',
    allMeansChecked,
  });

  if (!result.changed) {
    return {
      filters,
      changed: false,
      limitReached: result.limitReached,
      limit: result.limit,
      limitMode: result.limitMode,
      allSelectedUI: current.mode === 'exclude' || (current.mode === 'all' && allMeansChecked),
    };
  }

  const nextFilters = withEmojiSelection(filters, result.state);
  const staysAllSelected =
    current.mode === 'exclude' && result.state.mode === 'all';

  return {
    filters: nextFilters,
    changed: true,
    limitReached: false,
    allSelectedUI: result.state.mode === 'exclude' || staysAllSelected,
  };
}

export function selectAllAuthorsInFilters(filters: NearbyNoteFilters): NearbyNoteFilters {
  return withAuthorSelection({ ...filters, onlyMine: false }, selectAllSelection());
}

export function clearAllAuthorsInFilters(filters: NearbyNoteFilters): NearbyNoteFilters {
  return withAuthorSelection(filters, clearAllSelection('all'));
}

export function selectAllEmojisInFilters(filters: NearbyNoteFilters): NearbyNoteFilters {
  return withEmojiSelection(filters, selectAllSelection());
}

export function clearAllEmojisInFilters(filters: NearbyNoteFilters): NearbyNoteFilters {
  return withEmojiSelection(filters, clearAllSelection('all'));
}

export function trimOverflowingAuthorFilters(filters: NearbyNoteFilters): NearbyNoteFilters {
  const sel = getAuthorSelectionState(filters);
  if (getSelectionExplicitCount(sel) <= MAX_AUTHOR_SELECTIONS) return filters;
  return withAuthorSelection(filters, trimSelectionToLimit(sel, MAX_AUTHOR_SELECTIONS));
}

export function trimOverflowingEmojiFilters(filters: NearbyNoteFilters): NearbyNoteFilters {
  const sel = getEmojiSelectionState(filters);
  if (getSelectionExplicitCount(sel) <= MAX_EMOJI_SELECTIONS) return filters;
  return withEmojiSelection(filters, trimSelectionToLimit(sel, MAX_EMOJI_SELECTIONS));
}

