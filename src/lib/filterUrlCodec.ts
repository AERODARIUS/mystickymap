import { parseCalendarDate } from './expiration';
import { NO_EMOJI_FILTER_KEY } from './emojiCatalog';
import {
  countUnicodeCodePoints,
  MAX_AUTHOR_SELECTIONS,
  MAX_EMOJI_SELECTIONS,
  MAX_GROUP_SELECTIONS,
  MAX_SEARCH_TERM_CODE_POINTS,
  type SelectionState,
} from './filterSelection';
import {
  compressPayloadGzipBase64Url,
  decompressPayloadGzipBase64Url,
  FilterCompressionError,
} from './filterUrlCompression';
import {
  buildGroupFilterPreferences,
  DEFAULT_GROUP_FILTER_PREFS,
  getGroupKey,
  getGroupSelectionState,
  type GroupFilterPreferences,
  validateGroupName,
} from './groups';
import {
  type ContentFormatFilter,
  createDefaultNearbyFilters,
  type DateRangePreset,
  type EditedFilter,
  type ExpirationStatusFilter,
  getAuthorSelectionState,
  getEmojiSelectionState,
  type NearbyNoteFilters,
  type NearbyTab,
  normalizeNoteColor,
  type NoteSortOption,
  type NoteTypeFilter,
  UNSPECIFIED_LANGUAGE_KEY,
  withAuthorSelection,
  withEmojiSelection,
} from './noteFilters';
import type { ModerationState, NotePrivacy } from '../types';

export const SHARE_URL_SCHEMA_VERSION = 1;
export const SHARE_URL_LENGTH_BUDGET = 1800;

export const MIN_SHARE_RADIUS_M = 100;
export const MAX_SHARE_RADIUS_M = 10000;
export const MIN_SHARE_ZOOM = 1;
export const MAX_SHARE_ZOOM = 22;

const MAX_EMOJI_VALUE_CODE_POINTS = 32;
const MAX_AUTHOR_KEY_LENGTH = 128;
const MAX_LANGUAGE_CODE_LENGTH = 32;
const MAX_COLOR_VALUE_LENGTH = 32;
const MAX_ENUM_LIST_LENGTH = 10;

export const FILTER_PARAM_KEYS = new Set<string>([
  'v',
  'f',
  'gm',
  'g',
  'gx',
  'gu',
  'em',
  'e',
  'ex',
  'am',
  'a',
  'ax',
  'q',
  'lang',
  'col',
  'priv',
  'type',
  'fmt',
  'ed',
  'exp',
  'mod',
  'date',
  'from',
  'to',
  'sort',
  'lat',
  'lng',
  'r',
  'z',
]);

const CONVENTIONAL_FILTER_ONLY_KEYS = new Set<string>(
  Array.from(FILTER_PARAM_KEYS).filter((k) => k !== 'v' && k !== 'f')
);

export interface SharedGeographicArea {
  lat: number;
  lng: number;
  radius?: number;
  zoom?: number;
}

export interface ShareableFilterPayload {
  filters: NearbyNoteFilters;
  groupPreferences: GroupFilterPreferences;
  geoArea: SharedGeographicArea | null;
}

export type NonShareableRestriction =
  | 'only_mine'
  | 'private_visibility'
  | 'unlisted_visibility'
  | 'moderation_state'
  | 'expired_status'
  | 'my_notes_tab';

export type LimitExceededField = 'groups' | 'emojis' | 'authors' | 'search_term';

export interface ShareabilityAnalysis {
  excludedRestrictions: NonShareableRestriction[];
  exceedsLimits: LimitExceededField[];
  canShare: boolean;
}

export type FilterUrlDecodeErrorReason =
  | 'unsupported_version'
  | 'invalid_parameter'
  | 'selection_limit_exceeded'
  | 'malformed_compressed_payload'
  | 'decompressed_too_large'
  | 'compression_unsupported';

export type FilterUrlParseResult =
  | { status: 'absent' }
  | {
      status: 'ok';
      payload: ShareableFilterPayload;
      compressed: boolean;
      unknownParams: string[];
    }
  | {
      status: 'error';
      reason: FilterUrlDecodeErrorReason;
    };

export type BuildShareUrlResult =
  | {
      ok: true;
      url: string;
      compressed: boolean;
      length: number;
      budget: number;
    }
  | {
      ok: false;
      reason:
        | 'exceeds_url_budget'
        | 'selection_limit_exceeded'
        | 'invalid_parameter'
        | 'compression_unsupported';
      length?: number;
      budget: number;
    };

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function dedupeAndSort(values: ReadonlyArray<string>): string[] {
  return Array.from(new Set(values)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function encodeColorParam(color: string): string {
  const norm = normalizeNoteColor(color);
  if (/^#[0-9a-f]{6}$/.test(norm)) {
    return norm.slice(1);
  }
  return norm;
}

function decodeColorParam(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > MAX_COLOR_VALUE_LENGTH || hasControlChars(trimmed)) {
    return null;
  }
  if (/^[0-9a-f]{6}$/.test(trimmed)) {
    return `#${trimmed}`;
  }
  if (/^#[0-9a-f]{3,8}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function isValidAuthorKey(value: string): boolean {
  if (!value || value.length > MAX_AUTHOR_KEY_LENGTH || hasControlChars(value)) return false;
  return /^(id|name):.+$/.test(value);
}

function isValidEmojiValue(value: string): boolean {
  if (!value || hasControlChars(value)) return false;
  if (value === NO_EMOJI_FILTER_KEY) return true;
  const cpLen = countUnicodeCodePoints(value);
  return cpLen > 0 && cpLen <= MAX_EMOJI_VALUE_CODE_POINTS;
}

function isValidLanguageValue(value: string): boolean {
  if (!value || value.length > MAX_LANGUAGE_CODE_LENGTH || hasControlChars(value)) return false;
  if (value === UNSPECIFIED_LANGUAGE_KEY) return true;
  return /^[A-Za-z0-9-]+$/.test(value);
}

function validateGeoArea(geoArea: SharedGeographicArea | null): SharedGeographicArea | null {
  if (!geoArea) return null;
  if (
    typeof geoArea.lat !== 'number' ||
    typeof geoArea.lng !== 'number' ||
    !Number.isFinite(geoArea.lat) ||
    !Number.isFinite(geoArea.lng) ||
    geoArea.lat < -90 ||
    geoArea.lat > 90 ||
    geoArea.lng < -180 ||
    geoArea.lng > 180
  ) {
    return null;
  }

  const normalized: SharedGeographicArea = {
    lat: Number(geoArea.lat.toFixed(6)),
    lng: Number(geoArea.lng.toFixed(6)),
  };

  if (geoArea.radius !== undefined) {
    if (
      typeof geoArea.radius !== 'number' ||
      !Number.isFinite(geoArea.radius) ||
      geoArea.radius < MIN_SHARE_RADIUS_M ||
      geoArea.radius > MAX_SHARE_RADIUS_M
    ) {
      return null;
    }
    normalized.radius = Math.round(geoArea.radius);
  }

  if (geoArea.zoom !== undefined) {
    if (
      typeof geoArea.zoom !== 'number' ||
      !Number.isFinite(geoArea.zoom) ||
      geoArea.zoom < MIN_SHARE_ZOOM ||
      geoArea.zoom > MAX_SHARE_ZOOM
    ) {
      return null;
    }
    normalized.zoom = Number(geoArea.zoom.toFixed(2));
  }

  return normalized;
}

export function createDefaultV1Payload(): ShareableFilterPayload {
  return {
    filters: createDefaultNearbyFilters('nearby'),
    groupPreferences: { ...DEFAULT_GROUP_FILTER_PREFS, groupLabels: {} },
    geoArea: null,
  };
}

/**
 * Inspects filter state for non-shareable user-dependent restrictions and selection limit violations.
 */
export function analyzeShareableFilters(
  filters: NearbyNoteFilters,
  groupPreferences: GroupFilterPreferences,
  activeTab: NearbyTab = 'nearby'
): ShareabilityAnalysis {
  const excludedRestrictions: NonShareableRestriction[] = [];
  if (activeTab === 'my_notes') {
    excludedRestrictions.push('my_notes_tab');
  }
  if (filters.onlyMine) {
    excludedRestrictions.push('only_mine');
  }
  if (filters.privacies.includes('private')) {
    excludedRestrictions.push('private_visibility');
  }
  if (filters.privacies.includes('unlisted')) {
    excludedRestrictions.push('unlisted_visibility');
  }
  if (
    filters.moderationStates.some(
      (state) => state === 'pending_review' || state === 'removed'
    )
  ) {
    excludedRestrictions.push('moderation_state');
  }
  if (filters.expirationStatus === 'expired') {
    excludedRestrictions.push('expired_status');
  }

  const exceedsLimits: LimitExceededField[] = [];
  const groupSel = getGroupSelectionState(groupPreferences);
  if (
    (groupSel.mode === 'include' || groupSel.mode === 'exclude') &&
    groupSel.values.length > MAX_GROUP_SELECTIONS
  ) {
    exceedsLimits.push('groups');
  }

  const emojiSel = getEmojiSelectionState(filters);
  if (
    (emojiSel.mode === 'include' || emojiSel.mode === 'exclude') &&
    emojiSel.values.length > MAX_EMOJI_SELECTIONS
  ) {
    exceedsLimits.push('emojis');
  }

  const authorSel = getAuthorSelectionState(filters);
  if (
    (authorSel.mode === 'include' || authorSel.mode === 'exclude') &&
    authorSel.values.length > MAX_AUTHOR_SELECTIONS
  ) {
    exceedsLimits.push('authors');
  }

  if (countUnicodeCodePoints(filters.searchTerm) > MAX_SEARCH_TERM_CODE_POINTS) {
    exceedsLimits.push('search_term');
  }

  return {
    excludedRestrictions,
    exceedsLimits,
    canShare: exceedsLimits.length === 0,
  };
}

/**
 * Produces a clean, deterministic, public-discovery-safe ShareableFilterPayload without
 * silently truncating oversized selections.
 */
export function sanitizePayloadForPublicSharing(
  filters: NearbyNoteFilters,
  groupPreferences: GroupFilterPreferences,
  options: {
    includeSearchTerm?: boolean;
    geoArea?: SharedGeographicArea | null;
  } = {}
): ShareableFilterPayload {
  const { includeSearchTerm = true, geoArea = null } = options;

  const rawGroupSel = getGroupSelectionState(groupPreferences);
  const normGroupSel: SelectionState<string> =
    rawGroupSel.mode === 'include' || rawGroupSel.mode === 'exclude'
      ? {
          mode: rawGroupSel.mode,
          values: dedupeAndSort(
            rawGroupSel.values
              .map((v) => getGroupKey(v))
              .filter((v): v is string => Boolean(v))
          ),
        }
      : rawGroupSel;

  const cleanGroupPrefs = buildGroupFilterPreferences(
    normGroupSel,
    groupPreferences.includeUngrouped,
    groupPreferences.groupLabels
  );

  const rawAuthorSel = getAuthorSelectionState(filters);
  const normAuthorSel: SelectionState<string> =
    rawAuthorSel.mode === 'include' || rawAuthorSel.mode === 'exclude'
      ? {
          mode: rawAuthorSel.mode,
          values: dedupeAndSort(rawAuthorSel.values.filter(isValidAuthorKey)),
        }
      : rawAuthorSel;

  const rawEmojiSel = getEmojiSelectionState(filters);
  const normEmojiSel: SelectionState<string> =
    rawEmojiSel.mode === 'include' || rawEmojiSel.mode === 'exclude'
      ? {
          mode: rawEmojiSel.mode,
          values: dedupeAndSort(rawEmojiSel.values.filter(isValidEmojiValue)),
        }
      : rawEmojiSel;

  const safePrivacies: NotePrivacy[] = filters.privacies.filter((p) => p === 'public');
  const safeModeration: ModerationState[] = filters.moderationStates.filter(
    (m) => m === 'visible'
  );
  const safeExpiration: ExpirationStatusFilter =
    filters.expirationStatus === 'expired' ? 'all' : filters.expirationStatus;

  const rawDatePreset = filters.datePreset;
  const hasCustomDates = Boolean(filters.dateFrom || filters.dateTo);
  const safeDatePreset: DateRangePreset =
    rawDatePreset === 'custom' && !hasCustomDates ? 'all' : rawDatePreset;

  let cleanFilters: NearbyNoteFilters = {
    ...createDefaultNearbyFilters('nearby'),
    searchTerm: includeSearchTerm ? filters.searchTerm : '',
    onlyMine: false,
    authors: [],
    privacies: safePrivacies,
    languages: dedupeAndSort(filters.languages.filter(isValidLanguageValue)),
    noteType: filters.noteType,
    contentFormat: filters.contentFormat,
    colors: dedupeAndSort(filters.colors.map(normalizeNoteColor)),
    emojis: [],
    datePreset: safeDatePreset,
    dateFrom: safeDatePreset === 'custom' ? filters.dateFrom : '',
    dateTo: safeDatePreset === 'custom' ? filters.dateTo : '',
    edited: filters.edited,
    expirationStatus: safeExpiration,
    moderationStates: safeModeration,
    sortBy: filters.sortBy,
  };

  cleanFilters = withAuthorSelection(cleanFilters, normAuthorSel);
  cleanFilters = withEmojiSelection(cleanFilters, normEmojiSel);

  const validGeo = geoArea ? validateGeoArea(geoArea) : null;

  return {
    filters: cleanFilters,
    groupPreferences: cleanGroupPrefs,
    geoArea: validGeo,
  };
}

function validateNormalizedPayload(
  payload: ShareableFilterPayload
): { ok: true } | { ok: false; reason: 'selection_limit_exceeded' | 'invalid_parameter' } {
  const { filters, groupPreferences, geoArea } = payload;

  const groupSel = getGroupSelectionState(groupPreferences);
  if (groupSel.mode === 'include' || groupSel.mode === 'exclude') {
    if (groupSel.values.length > MAX_GROUP_SELECTIONS) {
      return { ok: false, reason: 'selection_limit_exceeded' };
    }
    for (const key of groupSel.values) {
      const check = validateGroupName(key);
      if (!check.valid || !check.normalized) {
        return { ok: false, reason: 'invalid_parameter' };
      }
    }
  }

  const emojiSel = getEmojiSelectionState(filters);
  if (emojiSel.mode === 'include' || emojiSel.mode === 'exclude') {
    if (emojiSel.values.length > MAX_EMOJI_SELECTIONS) {
      return { ok: false, reason: 'selection_limit_exceeded' };
    }
    if (!emojiSel.values.every(isValidEmojiValue)) {
      return { ok: false, reason: 'invalid_parameter' };
    }
  }

  const authorSel = getAuthorSelectionState(filters);
  if (authorSel.mode === 'include' || authorSel.mode === 'exclude') {
    if (authorSel.values.length > MAX_AUTHOR_SELECTIONS) {
      return { ok: false, reason: 'selection_limit_exceeded' };
    }
    if (!authorSel.values.every(isValidAuthorKey)) {
      return { ok: false, reason: 'invalid_parameter' };
    }
  }

  if (countUnicodeCodePoints(filters.searchTerm) > MAX_SEARCH_TERM_CODE_POINTS) {
    return { ok: false, reason: 'selection_limit_exceeded' };
  }
  if (hasControlChars(filters.searchTerm)) {
    return { ok: false, reason: 'invalid_parameter' };
  }

  if (filters.datePreset === 'custom') {
    if (filters.dateFrom && !parseCalendarDate(filters.dateFrom)) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    if (filters.dateTo && !parseCalendarDate(filters.dateTo)) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) {
      return { ok: false, reason: 'invalid_parameter' };
    }
  }

  if (geoArea !== null && !validateGeoArea(geoArea)) {
    return { ok: false, reason: 'invalid_parameter' };
  }

  return { ok: true };
}

/**
 * Serializes a normalized ShareableFilterPayload into conventional deterministic URLSearchParams.
 */
export function encodePayloadToSearchParams(payload: ShareableFilterPayload): URLSearchParams {
  const params = new URLSearchParams();
  params.set('v', String(SHARE_URL_SCHEMA_VERSION));

  const { filters, groupPreferences, geoArea } = payload;

  // Groups
  const groupSel = getGroupSelectionState(groupPreferences);
  if (groupSel.mode === 'none') {
    params.set('gm', 'none');
  } else if (groupSel.mode === 'include') {
    for (const g of dedupeAndSort(groupSel.values)) {
      params.append('g', g);
    }
  } else if (groupSel.mode === 'exclude') {
    for (const gx of dedupeAndSort(groupSel.values)) {
      params.append('gx', gx);
    }
  }
  if (!groupPreferences.includeUngrouped) {
    params.set('gu', '0');
  }

  // Emojis
  const emojiSel = getEmojiSelectionState(filters);
  if (emojiSel.mode === 'none') {
    params.set('em', 'none');
  } else if (emojiSel.mode === 'include') {
    for (const e of dedupeAndSort(emojiSel.values)) {
      params.append('e', e);
    }
  } else if (emojiSel.mode === 'exclude') {
    for (const ex of dedupeAndSort(emojiSel.values)) {
      params.append('ex', ex);
    }
  }

  // Authors
  const authorSel = getAuthorSelectionState(filters);
  if (authorSel.mode === 'none') {
    params.set('am', 'none');
  } else if (authorSel.mode === 'include') {
    for (const a of dedupeAndSort(authorSel.values)) {
      params.append('a', a);
    }
  } else if (authorSel.mode === 'exclude') {
    for (const ax of dedupeAndSort(authorSel.values)) {
      params.append('ax', ax);
    }
  }

  // Search term
  if (filters.searchTerm.length > 0) {
    params.set('q', filters.searchTerm);
  }

  // Languages & Colors & Public/Visible explicit markers
  for (const lang of dedupeAndSort(filters.languages)) {
    params.append('lang', lang);
  }
  for (const col of dedupeAndSort(filters.colors.map(encodeColorParam))) {
    params.append('col', col);
  }
  for (const priv of dedupeAndSort(filters.privacies)) {
    params.append('priv', priv);
  }
  for (const mod of dedupeAndSort(filters.moderationStates)) {
    params.append('mod', mod);
  }

  if (filters.noteType !== 'all') {
    params.set('type', filters.noteType);
  }
  if (filters.contentFormat !== 'all') {
    params.set('fmt', filters.contentFormat);
  }
  if (filters.edited !== 'all') {
    params.set('ed', filters.edited);
  }
  if (filters.expirationStatus !== 'all') {
    params.set('exp', filters.expirationStatus);
  }

  if (filters.datePreset !== 'all') {
    if (filters.datePreset === 'custom') {
      if (filters.dateFrom || filters.dateTo) {
        params.set('date', 'custom');
        if (filters.dateFrom) params.set('from', filters.dateFrom);
        if (filters.dateTo) params.set('to', filters.dateTo);
      }
    } else {
      params.set('date', filters.datePreset);
    }
  }

  if (filters.sortBy !== 'nearest') {
    params.set('sort', filters.sortBy);
  }

  if (geoArea) {
    params.set('lat', Number(geoArea.lat.toFixed(6)).toString());
    params.set('lng', Number(geoArea.lng.toFixed(6)).toString());
    if (geoArea.radius !== undefined) {
      params.set('r', String(Math.round(geoArea.radius)));
    }
    if (geoArea.zoom !== undefined) {
      params.set('z', Number(geoArea.zoom.toFixed(2)).toString());
    }
  }

  return params;
}

interface CompactV1JsonPayload {
  gm?: 'none';
  g?: string[];
  gx?: string[];
  gu?: 0;
  em?: 'none';
  e?: string[];
  ex?: string[];
  am?: 'none';
  a?: string[];
  ax?: string[];
  q?: string;
  lang?: string[];
  col?: string[];
  priv?: string[];
  mod?: string[];
  type?: NoteTypeFilter;
  fmt?: ContentFormatFilter;
  ed?: EditedFilter;
  exp?: ExpirationStatusFilter;
  date?: DateRangePreset;
  from?: string;
  to?: string;
  sort?: NoteSortOption;
  lat?: number;
  lng?: number;
  r?: number;
  z?: number;
}

export function encodePayloadToCompactJson(payload: ShareableFilterPayload): string {
  const { filters, groupPreferences, geoArea } = payload;
  const obj: CompactV1JsonPayload = {};

  const groupSel = getGroupSelectionState(groupPreferences);
  if (groupSel.mode === 'none') obj.gm = 'none';
  else if (groupSel.mode === 'include') obj.g = dedupeAndSort(groupSel.values);
  else if (groupSel.mode === 'exclude') obj.gx = dedupeAndSort(groupSel.values);
  if (!groupPreferences.includeUngrouped) obj.gu = 0;

  const emojiSel = getEmojiSelectionState(filters);
  if (emojiSel.mode === 'none') obj.em = 'none';
  else if (emojiSel.mode === 'include') obj.e = dedupeAndSort(emojiSel.values);
  else if (emojiSel.mode === 'exclude') obj.ex = dedupeAndSort(emojiSel.values);

  const authorSel = getAuthorSelectionState(filters);
  if (authorSel.mode === 'none') obj.am = 'none';
  else if (authorSel.mode === 'include') obj.a = dedupeAndSort(authorSel.values);
  else if (authorSel.mode === 'exclude') obj.ax = dedupeAndSort(authorSel.values);

  if (filters.searchTerm.length > 0) obj.q = filters.searchTerm;
  if (filters.languages.length > 0) obj.lang = dedupeAndSort(filters.languages);
  if (filters.colors.length > 0) obj.col = dedupeAndSort(filters.colors.map(encodeColorParam));
  if (filters.privacies.length > 0) obj.priv = dedupeAndSort(filters.privacies);
  if (filters.moderationStates.length > 0) obj.mod = dedupeAndSort(filters.moderationStates);

  if (filters.noteType !== 'all') obj.type = filters.noteType;
  if (filters.contentFormat !== 'all') obj.fmt = filters.contentFormat;
  if (filters.edited !== 'all') obj.ed = filters.edited;
  if (filters.expirationStatus !== 'all') obj.exp = filters.expirationStatus;

  if (filters.datePreset !== 'all') {
    if (filters.datePreset === 'custom') {
      if (filters.dateFrom || filters.dateTo) {
        obj.date = 'custom';
        if (filters.dateFrom) obj.from = filters.dateFrom;
        if (filters.dateTo) obj.to = filters.dateTo;
      }
    } else {
      obj.date = filters.datePreset;
    }
  }

  if (filters.sortBy !== 'nearest') obj.sort = filters.sortBy;

  if (geoArea) {
    obj.lat = Number(geoArea.lat.toFixed(6));
    obj.lng = Number(geoArea.lng.toFixed(6));
    if (geoArea.radius !== undefined) obj.r = Math.round(geoArea.radius);
    if (geoArea.zoom !== undefined) obj.z = Number(geoArea.zoom.toFixed(2));
  }

  return JSON.stringify(obj);
}

/**
 * Builds a complete shareable URL, automatically falling back to GZIP + Base64URL compression
 * when the conventional query-parameter URL exceeds `budget` (default 1800 chars).
 * Never silently truncates filter state to fit the budget.
 */
export async function buildShareableFilterUrl(options: {
  origin: string;
  pathname: string;
  payload: ShareableFilterPayload;
  budget?: number;
  preserveUnknownParams?: URLSearchParams;
}): Promise<BuildShareUrlResult> {
  const budget = options.budget ?? SHARE_URL_LENGTH_BUDGET;
  const validation = validateNormalizedPayload(options.payload);
  if (!validation.ok) {
    return { ok: false, reason: validation.reason, budget };
  }

  const base = `${options.origin}${options.pathname}`;
  const conventionalParams = encodePayloadToSearchParams(options.payload);

  if (options.preserveUnknownParams) {
    for (const [k, v] of options.preserveUnknownParams.entries()) {
      if (!FILTER_PARAM_KEYS.has(k) && k !== 'noteId') {
        conventionalParams.append(k, v);
      }
    }
  }

  const conventionalUrl = `${base}?${conventionalParams.toString()}`;
  if (conventionalUrl.length <= budget) {
    return {
      ok: true,
      url: conventionalUrl,
      compressed: false,
      length: conventionalUrl.length,
      budget,
    };
  }

  try {
    const compactJson = encodePayloadToCompactJson(options.payload);
    const compressedToken = await compressPayloadGzipBase64Url(compactJson);
    const compressedParams = new URLSearchParams();
    compressedParams.set('v', String(SHARE_URL_SCHEMA_VERSION));
    compressedParams.set('f', compressedToken);
    if (options.preserveUnknownParams) {
      for (const [k, v] of options.preserveUnknownParams.entries()) {
        if (!FILTER_PARAM_KEYS.has(k) && k !== 'noteId') {
          compressedParams.append(k, v);
        }
      }
    }
    const compressedUrl = `${base}?${compressedParams.toString()}`;
    if (compressedUrl.length <= budget) {
      return {
        ok: true,
        url: compressedUrl,
        compressed: true,
        length: compressedUrl.length,
        budget,
      };
    }
    return {
      ok: false,
      reason: 'exceeds_url_budget',
      length: compressedUrl.length,
      budget,
    };
  } catch (err) {
    if (err instanceof FilterCompressionError && err.code === 'compression_unsupported') {
      return {
        ok: false,
        reason: 'compression_unsupported',
        length: conventionalUrl.length,
        budget,
      };
    }
    return {
      ok: false,
      reason: 'exceeds_url_budget',
      length: conventionalUrl.length,
      budget,
    };
  }
}

const VALID_NOTE_TYPES: ReadonlySet<string> = new Set(['all', 'text', 'audio']);
const VALID_CONTENT_FORMATS: ReadonlySet<string> = new Set(['all', 'markdown', 'plain']);
const VALID_EDITED: ReadonlySet<string> = new Set(['all', 'edited', 'unedited']);
const VALID_EXPIRATION: ReadonlySet<string> = new Set([
  'all',
  'active',
  'with_expiration',
  'no_expiration',
]);
const VALID_DATE_PRESETS: ReadonlySet<string> = new Set(['all', '24h', '7d', '30d', 'custom']);
const VALID_SORTS: ReadonlySet<string> = new Set(['nearest', 'newest', 'oldest', 'updated']);
const VALID_SELECTION_MODES: ReadonlySet<string> = new Set(['all', 'none', 'include', 'exclude']);

function decodeSelectionGroup(
  modeParam: string | null,
  includeValues: string[],
  excludeValues: string[],
  limit: number,
  validateValue: (raw: string) => string | null
): { ok: true; selection: SelectionState<string> } | { ok: false; reason: FilterUrlDecodeErrorReason } {
  if (modeParam !== null && !VALID_SELECTION_MODES.has(modeParam)) {
    return { ok: false, reason: 'invalid_parameter' };
  }

  if (includeValues.length > 0 && excludeValues.length > 0) {
    return { ok: false, reason: 'invalid_parameter' };
  }

  if (modeParam === 'none') {
    if (includeValues.length > 0 || excludeValues.length > 0) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    return { ok: true, selection: { mode: 'none' } };
  }

  if (modeParam === 'all') {
    if (includeValues.length > 0 || excludeValues.length > 0) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    return { ok: true, selection: { mode: 'all' } };
  }

  if (modeParam === 'include' && includeValues.length === 0) {
    return { ok: false, reason: 'invalid_parameter' };
  }
  if (modeParam === 'exclude' && excludeValues.length === 0) {
    return { ok: false, reason: 'invalid_parameter' };
  }

  if (includeValues.length > 0) {
    const normalized: string[] = [];
    for (const raw of includeValues) {
      const val = validateValue(raw);
      if (val === null) return { ok: false, reason: 'invalid_parameter' };
      normalized.push(val);
    }
    const deduped = dedupeAndSort(normalized);
    if (deduped.length > limit) {
      return { ok: false, reason: 'selection_limit_exceeded' };
    }
    return { ok: true, selection: { mode: 'include', values: deduped } };
  }

  if (excludeValues.length > 0) {
    const normalized: string[] = [];
    for (const raw of excludeValues) {
      const val = validateValue(raw);
      if (val === null) return { ok: false, reason: 'invalid_parameter' };
      normalized.push(val);
    }
    const deduped = dedupeAndSort(normalized);
    if (deduped.length > limit) {
      return { ok: false, reason: 'selection_limit_exceeded' };
    }
    return { ok: true, selection: { mode: 'exclude', values: deduped } };
  }

  return { ok: true, selection: { mode: 'all' } };
}

function getSingleStrictParam(
  params: URLSearchParams,
  key: string
): { ok: true; value: string | null } | { ok: false } {
  const all = params.getAll(key);
  if (all.length === 0) return { ok: true, value: null };
  if (all.length > 1) return { ok: false };
  return { ok: true, value: all[0] };
}

function decodeFromRawEntries(
  params: URLSearchParams
): { ok: true; payload: ShareableFilterPayload; unknownParams: string[] } | { ok: false; reason: FilterUrlDecodeErrorReason } {
  const unknownParams: string[] = [];
  for (const key of params.keys()) {
    if (!FILTER_PARAM_KEYS.has(key) && !unknownParams.includes(key)) {
      unknownParams.push(key);
    }
  }

  const gmRes = getSingleStrictParam(params, 'gm');
  const guRes = getSingleStrictParam(params, 'gu');
  const emRes = getSingleStrictParam(params, 'em');
  const amRes = getSingleStrictParam(params, 'am');
  const qRes = getSingleStrictParam(params, 'q');
  const typeRes = getSingleStrictParam(params, 'type');
  const fmtRes = getSingleStrictParam(params, 'fmt');
  const edRes = getSingleStrictParam(params, 'ed');
  const expRes = getSingleStrictParam(params, 'exp');
  const dateRes = getSingleStrictParam(params, 'date');
  const fromRes = getSingleStrictParam(params, 'from');
  const toRes = getSingleStrictParam(params, 'to');
  const sortRes = getSingleStrictParam(params, 'sort');
  const latRes = getSingleStrictParam(params, 'lat');
  const lngRes = getSingleStrictParam(params, 'lng');
  const rRes = getSingleStrictParam(params, 'r');
  const zRes = getSingleStrictParam(params, 'z');

  if (
    !gmRes.ok ||
    !guRes.ok ||
    !emRes.ok ||
    !amRes.ok ||
    !qRes.ok ||
    !typeRes.ok ||
    !fmtRes.ok ||
    !edRes.ok ||
    !expRes.ok ||
    !dateRes.ok ||
    !fromRes.ok ||
    !toRes.ok ||
    !sortRes.ok ||
    !latRes.ok ||
    !lngRes.ok ||
    !rRes.ok ||
    !zRes.ok
  ) {
    return { ok: false, reason: 'invalid_parameter' };
  }

  // Groups
  const groupSelRes = decodeSelectionGroup(
    gmRes.value,
    params.getAll('g'),
    params.getAll('gx'),
    MAX_GROUP_SELECTIONS,
    (raw) => {
      const check = validateGroupName(raw);
      if (!check.valid || !check.normalized) return null;
      return getGroupKey(check.normalized) ?? null;
    }
  );
  if (!groupSelRes.ok) return groupSelRes;

  let includeUngrouped = true;
  if (guRes.value !== null) {
    if (guRes.value === '0' || guRes.value === 'false') {
      includeUngrouped = false;
    } else if (guRes.value === '1' || guRes.value === 'true') {
      includeUngrouped = true;
    } else {
      return { ok: false, reason: 'invalid_parameter' };
    }
  }
  const groupPreferences = buildGroupFilterPreferences(groupSelRes.selection, includeUngrouped);

  // Emojis
  const emojiSelRes = decodeSelectionGroup(
    emRes.value,
    params.getAll('e'),
    params.getAll('ex'),
    MAX_EMOJI_SELECTIONS,
    (raw) => (isValidEmojiValue(raw) ? raw : null)
  );
  if (!emojiSelRes.ok) return emojiSelRes;

  // Authors
  const authorSelRes = decodeSelectionGroup(
    amRes.value,
    params.getAll('a'),
    params.getAll('ax'),
    MAX_AUTHOR_SELECTIONS,
    (raw) => (isValidAuthorKey(raw) ? raw : null)
  );
  if (!authorSelRes.ok) return authorSelRes;

  // Search term
  const searchTerm = qRes.value ?? '';
  if (countUnicodeCodePoints(searchTerm) > MAX_SEARCH_TERM_CODE_POINTS) {
    return { ok: false, reason: 'selection_limit_exceeded' };
  }
  if (hasControlChars(searchTerm)) {
    return { ok: false, reason: 'invalid_parameter' };
  }

  // Languages
  const rawLangs = params.getAll('lang');
  if (rawLangs.length > MAX_ENUM_LIST_LENGTH * 2) {
    return { ok: false, reason: 'invalid_parameter' };
  }
  const languages: string[] = [];
  for (const rawLang of rawLangs) {
    if (!isValidLanguageValue(rawLang)) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    languages.push(rawLang);
  }

  // Colors
  const rawCols = params.getAll('col');
  if (rawCols.length > MAX_ENUM_LIST_LENGTH * 2) {
    return { ok: false, reason: 'invalid_parameter' };
  }
  const colors: string[] = [];
  for (const rawCol of rawCols) {
    const parsedColor = decodeColorParam(rawCol);
    if (!parsedColor) return { ok: false, reason: 'invalid_parameter' };
    colors.push(parsedColor);
  }

  // Privacy (only 'public' allowed in shared public discovery URLs)
  const rawPrivs = params.getAll('priv');
  const privacies: NotePrivacy[] = [];
  for (const p of rawPrivs) {
    if (p !== 'public') {
      return { ok: false, reason: 'invalid_parameter' };
    }
    privacies.push(p);
  }

  // Moderation (only 'visible' allowed in shared public discovery URLs)
  const rawMods = params.getAll('mod');
  const moderationStates: ModerationState[] = [];
  for (const m of rawMods) {
    if (m !== 'visible') {
      return { ok: false, reason: 'invalid_parameter' };
    }
    moderationStates.push(m);
  }

  // Single enums
  const noteType = typeRes.value ?? 'all';
  if (!VALID_NOTE_TYPES.has(noteType)) return { ok: false, reason: 'invalid_parameter' };

  const contentFormat = fmtRes.value ?? 'all';
  if (!VALID_CONTENT_FORMATS.has(contentFormat)) return { ok: false, reason: 'invalid_parameter' };

  const edited = edRes.value ?? 'all';
  if (!VALID_EDITED.has(edited)) return { ok: false, reason: 'invalid_parameter' };

  const expirationStatus = expRes.value ?? 'all';
  if (!VALID_EXPIRATION.has(expirationStatus)) return { ok: false, reason: 'invalid_parameter' };

  const datePreset = dateRes.value ?? 'all';
  if (!VALID_DATE_PRESETS.has(datePreset)) return { ok: false, reason: 'invalid_parameter' };

  const dateFrom = fromRes.value ?? '';
  const dateTo = toRes.value ?? '';
  if (datePreset !== 'custom' && (dateFrom !== '' || dateTo !== '')) {
    return { ok: false, reason: 'invalid_parameter' };
  }
  if (datePreset === 'custom') {
    if (!dateFrom && !dateTo) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    if (dateFrom && !parseCalendarDate(dateFrom)) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    if (dateTo && !parseCalendarDate(dateTo)) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return { ok: false, reason: 'invalid_parameter' };
    }
  }

  const sortBy = sortRes.value ?? 'nearest';
  if (!VALID_SORTS.has(sortBy)) return { ok: false, reason: 'invalid_parameter' };

  // Geographic area
  let geoArea: SharedGeographicArea | null = null;
  const hasLat = latRes.value !== null;
  const hasLng = lngRes.value !== null;
  const hasR = rRes.value !== null;
  const hasZ = zRes.value !== null;

  if (hasLat || hasLng || hasR || hasZ) {
    if (!hasLat || !hasLng) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    const lat = Number(latRes.value);
    const lng = Number(lngRes.value);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return { ok: false, reason: 'invalid_parameter' };
    }

    const candidate: SharedGeographicArea = {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    };

    if (rRes.value !== null) {
      const r = Number(rRes.value);
      if (!Number.isFinite(r) || r < MIN_SHARE_RADIUS_M || r > MAX_SHARE_RADIUS_M) {
        return { ok: false, reason: 'invalid_parameter' };
      }
      candidate.radius = Math.round(r);
    }

    if (zRes.value !== null) {
      const z = Number(zRes.value);
      if (!Number.isFinite(z) || z < MIN_SHARE_ZOOM || z > MAX_SHARE_ZOOM) {
        return { ok: false, reason: 'invalid_parameter' };
      }
      candidate.zoom = Number(z.toFixed(2));
    }

    geoArea = candidate;
  }

  let filters: NearbyNoteFilters = {
    ...createDefaultNearbyFilters('nearby'),
    searchTerm,
    onlyMine: false,
    authors: [],
    privacies: dedupeAndSort(privacies) as NotePrivacy[],
    languages: dedupeAndSort(languages),
    noteType: noteType as NoteTypeFilter,
    contentFormat: contentFormat as ContentFormatFilter,
    colors: dedupeAndSort(colors),
    emojis: [],
    datePreset: datePreset as DateRangePreset,
    dateFrom,
    dateTo,
    edited: edited as EditedFilter,
    expirationStatus: expirationStatus as ExpirationStatusFilter,
    moderationStates: dedupeAndSort(moderationStates) as ModerationState[],
    sortBy: sortBy as NoteSortOption,
  };

  filters = withAuthorSelection(filters, authorSelRes.selection);
  filters = withEmojiSelection(filters, emojiSelRes.selection);

  return {
    ok: true,
    payload: { filters, groupPreferences, geoArea },
    unknownParams,
  };
}

const ALLOWED_COMPACT_JSON_KEYS = new Set<string>([
  'gm',
  'g',
  'gx',
  'gu',
  'em',
  'e',
  'ex',
  'am',
  'a',
  'ax',
  'q',
  'lang',
  'col',
  'priv',
  'mod',
  'type',
  'fmt',
  'ed',
  'exp',
  'date',
  'from',
  'to',
  'sort',
  'lat',
  'lng',
  'r',
  'z',
]);

const COMPACT_ARRAY_KEYS = new Set<string>([
  'g',
  'gx',
  'e',
  'ex',
  'a',
  'ax',
  'lang',
  'col',
  'priv',
  'mod',
]);

function compactJsonToSearchParams(
  jsonText: string
): { ok: true; params: URLSearchParams } | { ok: false; reason: FilterUrlDecodeErrorReason } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, reason: 'malformed_compressed_payload' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'malformed_compressed_payload' };
  }

  const record = parsed as Record<string, unknown>;
  const params = new URLSearchParams();
  params.set('v', String(SHARE_URL_SCHEMA_VERSION));

  for (const [key, value] of Object.entries(record)) {
    if (!ALLOWED_COMPACT_JSON_KEYS.has(key)) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    if (COMPACT_ARRAY_KEYS.has(key)) {
      if (!Array.isArray(value)) {
        return { ok: false, reason: 'invalid_parameter' };
      }
      for (const item of value) {
        if (typeof item !== 'string') {
          return { ok: false, reason: 'invalid_parameter' };
        }
        params.append(key, item);
      }
    } else if (key === 'gu') {
      if (value !== 0 && value !== 1 && typeof value !== 'boolean') {
        return { ok: false, reason: 'invalid_parameter' };
      }
      params.set('gu', value === 0 || value === false ? '0' : '1');
    } else if (key === 'lat' || key === 'lng' || key === 'r' || key === 'z') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return { ok: false, reason: 'invalid_parameter' };
      }
      params.set(key, String(value));
    } else {
      if (typeof value !== 'string') {
        return { ok: false, reason: 'invalid_parameter' };
      }
      params.set(key, value);
    }
  }

  return { ok: true, params };
}

/**
 * Inspects a URL query string synchronously.
 * Returns `needsDecompression: true` when a valid `v=1&f=...` compressed payload is present.
 */
export function parseConventionalFilterUrlSearch(
  search: string
): FilterUrlParseResult | { status: 'compressed'; fToken: string; unknownParams: string[] } {
  const trimmed = search.startsWith('?') ? search.slice(1) : search;
  if (!trimmed) {
    return { status: 'absent' };
  }

  const params = new URLSearchParams(trimmed);
  const vValues = params.getAll('v');
  const hasAnyFilterParam = Array.from(params.keys()).some((k) => FILTER_PARAM_KEYS.has(k));

  if (!hasAnyFilterParam) {
    return { status: 'absent' };
  }

  if (vValues.length === 0) {
    return { status: 'error', reason: 'unsupported_version' };
  }
  if (vValues.length > 1 || vValues[0] !== String(SHARE_URL_SCHEMA_VERSION)) {
    return { status: 'error', reason: 'unsupported_version' };
  }

  const fValues = params.getAll('f');
  if (fValues.length > 1) {
    return { status: 'error', reason: 'invalid_parameter' };
  }
  if (fValues.length === 1) {
    const hasMixedConventional = Array.from(params.keys()).some((k) =>
      CONVENTIONAL_FILTER_ONLY_KEYS.has(k)
    );
    if (hasMixedConventional) {
      return { status: 'error', reason: 'invalid_parameter' };
    }
    const unknownParams: string[] = [];
    for (const key of params.keys()) {
      if (!FILTER_PARAM_KEYS.has(key) && !unknownParams.includes(key)) {
        unknownParams.push(key);
      }
    }
    return { status: 'compressed', fToken: fValues[0], unknownParams };
  }

  const decoded = decodeFromRawEntries(params);
  if (!decoded.ok) {
    return { status: 'error', reason: decoded.reason };
  }

  return {
    status: 'ok',
    payload: decoded.payload,
    compressed: false,
    unknownParams: decoded.unknownParams,
  };
}

/**
 * Full async decoder supporting both conventional query parameters and GZIP+Base64URL (`f=...`) payloads.
 */
export async function decodeFilterUrlSearch(search: string): Promise<FilterUrlParseResult> {
  const syncResult = parseConventionalFilterUrlSearch(search);
  if (syncResult.status !== 'compressed') {
    return syncResult;
  }

  try {
    const jsonText = await decompressPayloadGzipBase64Url(syncResult.fToken);
    const expanded = compactJsonToSearchParams(jsonText);
    if (!expanded.ok) {
      return { status: 'error', reason: expanded.reason };
    }
    const decoded = decodeFromRawEntries(expanded.params);
    if (!decoded.ok) {
      return { status: 'error', reason: decoded.reason };
    }
    return {
      status: 'ok',
      payload: decoded.payload,
      compressed: true,
      unknownParams: syncResult.unknownParams,
    };
  } catch (err) {
    if (err instanceof FilterCompressionError) {
      return { status: 'error', reason: err.code };
    }
    return { status: 'error', reason: 'malformed_compressed_payload' };
  }
}

/**
 * Replaces Spotheon filter params in `currentSearch` with `newFilterParams` while preserving
 * unrelated query parameters (e.g. `utm_source`), optionally excluding `noteId`.
 */
export function mergeFilterSearchParams(
  currentSearch: string,
  newFilterParams: URLSearchParams,
  options: { dropNoteId?: boolean } = {}
): string {
  const current = new URLSearchParams(currentSearch.startsWith('?') ? currentSearch.slice(1) : currentSearch);
  const merged = new URLSearchParams();

  for (const [k, v] of newFilterParams.entries()) {
    merged.append(k, v);
  }
  for (const [k, v] of current.entries()) {
    if (FILTER_PARAM_KEYS.has(k)) continue;
    if (options.dropNoteId && k === 'noteId') continue;
    merged.append(k, v);
  }

  const str = merged.toString();
  return str ? `?${str}` : '';
}

/**
 * Strips all Spotheon filter parameters from a URL query string while preserving unrelated parameters.
 */
export function stripFilterSearchParams(currentSearch: string): string {
  const current = new URLSearchParams(currentSearch.startsWith('?') ? currentSearch.slice(1) : currentSearch);
  const remaining = new URLSearchParams();
  for (const [k, v] of current.entries()) {
    if (!FILTER_PARAM_KEYS.has(k)) {
      remaining.append(k, v);
    }
  }
  const str = remaining.toString();
  return str ? `?${str}` : '';
}
