import { Timestamp } from 'firebase/firestore';
import {
  ContentFormat,
  MAX_GROUP_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_NOTE_STORAGE_LENGTH,
  Note,
  NotePrivacy,
} from '../types';
import { countVisibleCharacters } from './richText';
import { getContentVisibleText, inspectMarkdownContent } from './tiptapMarkdown';
import { calendarDateToUtcEndOfDay, parseCalendarDate } from './expiration';
import {
  extractAvailableGroups,
  normalizeGroupName,
  resolveGroupSpelling,
  validateGroupName,
} from './groups';
import i18n from '../i18n';

export type SpotheonImportField =
  | 'id'
  | 'content'
  | 'contentFormat'
  | 'lat'
  | 'lng'
  | 'location'
  | 'type'
  | 'audioUrl'
  | 'privacy'
  | 'color'
  | 'emoji'
  | 'language'
  | 'authorName'
  | 'updatedAt'
  | 'expiresAt'
  | 'group';

export type CsvFieldMapping = Record<SpotheonImportField, string>;

export interface ImportDefaults {
  contentFormat?: ContentFormat;
  type: 'text' | 'audio';
  privacy: NotePrivacy;
  color: string;
  emoji: string;
  language: string;
  authorName: string;
  group?: string;
  maxContentLength: 1000 | 2000 | 4000;
  skipDuplicates: boolean;
  batchSize: number;
}

export interface ValidatedNotePayload {
  type: 'text' | 'audio';
  content: string;
  contentFormat: ContentFormat;
  audioUrl?: string;
  location: { lat: number; lng: number };
  authorId: string;
  authorName: string;
  privacy: NotePrivacy;
  color: string;
  emoji: string;
  language: string;
  moderationState: 'visible';
  expiresAt: Timestamp | null;
  customUpdatedAt?: Timestamp;
  group?: string;
  clearGroup?: boolean;
}

export interface PreparedImportRow {
  rowIndex: number; // 1-based data row index
  sourceId?: string;
  isExistingUpdate?: boolean;
  unchanged?: boolean;
  groupDisplay?: string;
  contentFormat: ContentFormat;
  previewContent: string;
  visibleLength: number;
  storageLength: number;
  raw: Record<string, string>;
  status: 'valid' | 'error' | 'duplicate';
  errors: string[];
  warnings: string[];
  payload?: ValidatedNotePayload;
  exactKey?: string;
  visibleKey?: string;
}

export interface PreparedImportResult {
  rows: PreparedImportRow[];
  validCount: number;
  errorCount: number;
  duplicateCount: number;
  unchangedCount: number;
  batchCount: number;
}

export interface ImportManifestItem {
  rowIndex: number;
  sourceId: string;
  firestoreNoteId: string;
  batchNumber: number;
  contentFormat: ContentFormat;
  lat?: number;
  lng?: number;
  privacy: NotePrivacy;
  updatedAtIso: string;
  status: 'created' | 'updated' | 'verified' | 'failed' | 'pending' | 'uncertain' | 'skipped' | 'invalid';
  error?: string;
  group?: string;
}

export interface SpotheonFieldDef {
  field: SpotheonImportField;
  label: string;
  labelKey?: string;
  required?: boolean;
  hint: string;
  hintKey: string;
  hintParams?: Record<string, number>;
}

export const SPOTHEON_FIELD_DEFS: SpotheonFieldDef[] = [
  {
    field: 'content',
    label: 'content',
    required: true,
    hintKey: 'csv.hints.content',
    hintParams: { maxVisible: MAX_NOTE_LENGTH, maxStorage: MAX_NOTE_STORAGE_LENGTH },
    get hint() {
      return i18n.t('csv.hints.content', {
        maxVisible: MAX_NOTE_LENGTH,
        maxStorage: MAX_NOTE_STORAGE_LENGTH,
      });
    },
  },
  {
    field: 'contentFormat',
    label: 'contentFormat',
    hintKey: 'csv.hints.contentFormat',
    get hint() {
      return i18n.t('csv.hints.contentFormat');
    },
  },
  {
    field: 'lat',
    label: 'lat',
    required: true,
    hintKey: 'csv.hints.lat',
    get hint() {
      return i18n.t('csv.hints.lat');
    },
  },
  {
    field: 'lng',
    label: 'lng',
    required: true,
    hintKey: 'csv.hints.lng',
    get hint() {
      return i18n.t('csv.hints.lng');
    },
  },
  {
    field: 'location',
    labelKey: 'csv.labels.location_optional',
    get label() {
      return i18n.t('csv.labels.location_optional');
    },
    hintKey: 'csv.hints.location',
    get hint() {
      return i18n.t('csv.hints.location');
    },
  },
  {
    field: 'privacy',
    label: 'privacy',
    hintKey: 'csv.hints.privacy',
    get hint() {
      return i18n.t('csv.hints.privacy');
    },
  },
  {
    field: 'type',
    label: 'type',
    hintKey: 'csv.hints.type',
    get hint() {
      return i18n.t('csv.hints.type');
    },
  },
  {
    field: 'audioUrl',
    label: 'audioUrl',
    hintKey: 'csv.hints.audioUrl',
    get hint() {
      return i18n.t('csv.hints.audioUrl');
    },
  },
  {
    field: 'color',
    label: 'color',
    hintKey: 'csv.hints.color',
    get hint() {
      return i18n.t('csv.hints.color');
    },
  },
  {
    field: 'emoji',
    label: 'emoji',
    hintKey: 'csv.hints.emoji',
    get hint() {
      return i18n.t('csv.hints.emoji');
    },
  },
  {
    field: 'language',
    label: 'language',
    hintKey: 'csv.hints.language',
    get hint() {
      return i18n.t('csv.hints.language');
    },
  },
  {
    field: 'authorName',
    label: 'authorName',
    hintKey: 'csv.hints.authorName',
    get hint() {
      return i18n.t('csv.hints.authorName');
    },
  },
  {
    field: 'updatedAt',
    label: 'updatedAt',
    hintKey: 'csv.hints.updatedAt',
    get hint() {
      return i18n.t('csv.hints.updatedAt');
    },
  },
  {
    field: 'expiresAt',
    labelKey: 'csv.labels.expiresAt_optional',
    get label() {
      return i18n.t('csv.labels.expiresAt_optional');
    },
    hintKey: 'csv.hints.expiresAt',
    get hint() {
      return i18n.t('csv.hints.expiresAt');
    },
  },
  {
    field: 'group',
    labelKey: 'csv.labels.group_optional',
    get label() {
      return i18n.t('csv.labels.group_optional');
    },
    hintKey: 'csv.hints.group',
    hintParams: { maxGroup: MAX_GROUP_LENGTH },
    get hint() {
      return i18n.t('csv.hints.group', { maxGroup: MAX_GROUP_LENGTH });
    },
  },
  {
    field: 'id',
    labelKey: 'csv.labels.id_optional',
    get label() {
      return i18n.t('csv.labels.id_optional');
    },
    hintKey: 'csv.hints.id',
    get hint() {
      return i18n.t('csv.hints.id');
    },
  },
];

const HEADER_SYNONYMS: Record<SpotheonImportField, string[]> = {
  id: ['id', 'noteid', 'note_id', 'docid', 'doc_id', 'identificador', 'source_id', 'external_id'],
  content: ['content', 'contenido', 'texto', 'text', 'mensaje', 'message', 'descripcion', 'description', 'nota', 'note'],
  contentFormat: ['contentformat', 'content_format', 'content-format', 'format', 'formato', 'formato_contenido'],
  lat: ['lat', 'latitude', 'latitud', 'location_lat', 'location.lat', 'y'],
  lng: ['lng', 'lon', 'long', 'longitude', 'longitud', 'location_lng', 'location.lng', 'x'],
  location: ['location', 'ubicacion', 'coordenadas', 'coords', 'latlng'],
  type: ['type', 'tipo'],
  audioUrl: ['audiourl', 'audio_url', 'audio'],
  privacy: ['privacy', 'privacidad', 'visibilidad', 'visibility'],
  color: ['color', 'colour', 'hex'],
  emoji: ['emoji', 'icono', 'icon', 'pin'],
  language: ['language', 'idioma', 'lang', 'locale'],
  authorName: ['authorname', 'author_name', 'autor', 'author', 'nombre_autor'],
  updatedAt: ['updatedat', 'updated_at', 'fecha_actualizacion', 'actualizado', 'last_modified', 'modified'],
  expiresAt: ['expiresat', 'expires_at', 'fecha_expiracion', 'visible_hasta', 'expiracion', 'vencimiento'],
  group: ['group', 'grupo', 'category', 'categoria', 'tag', 'etiqueta'],
};

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_HEX_REGEX = /^#[0-9a-fA-F]{6}$/;

export function detectDelimiter(text: string): ',' | ';' | '\t' {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || '';
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  let inQuotes = false;

  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas++;
      else if (ch === ';') semis++;
      else if (ch === '\t') tabs++;
    }
  }

  if (semis > commas && semis >= tabs) return ';';
  if (tabs > commas && tabs > semis) return '\t';
  return ',';
}

export function parseCsv(
  rawText: string,
  forcedDelimiter?: ',' | ';' | '\t'
): { headers: string[]; rows: string[][]; delimiter: ',' | ';' | '\t' } {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const delimiter = forcedDelimiter || detectDelimiter(cleanText);

  const records: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField);
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField);
        records.push(currentRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField);
        records.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    records.push(currentRow);
  }

  const nonEmptyRecords = records.filter((row) => row.some((cell) => cell.trim() !== ''));
  if (nonEmptyRecords.length === 0) {
    return { headers: [], rows: [], delimiter };
  }

  const headers = nonEmptyRecords[0].map((h) => h.trim());
  const rows = nonEmptyRecords.slice(1);
  return { headers, rows, delimiter };
}

export function autoMapHeaders(headers: string[]): CsvFieldMapping {
  const mapping: CsvFieldMapping = {
    id: '',
    content: '',
    contentFormat: '',
    lat: '',
    lng: '',
    location: '',
    type: '',
    audioUrl: '',
    privacy: '',
    color: '',
    emoji: '',
    language: '',
    authorName: '',
    updatedAt: '',
    expiresAt: '',
    group: '',
  };

  const normalizedHeaders = headers.map((h) => ({
    original: h,
    norm: h.toLowerCase().trim().replace(/\s+/g, '_'),
  }));

  (Object.keys(HEADER_SYNONYMS) as SpotheonImportField[]).forEach((field) => {
    const candidates = HEADER_SYNONYMS[field];
    const match = normalizedHeaders.find((h) => candidates.includes(h.norm));
    if (match) {
      mapping[field] = match.original;
    }
  });

  return mapping;
}

function parseCoordinate(rawVal: string): number | null {
  const trimmed = rawVal.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(',', '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFlexibleDate(rawVal: string): Date | null {
  const trimmed = rawVal.trim();
  if (!trimmed) return null;

  // DD/MM/YYYY or DD-MM-YYYY (with optional HH:MM[:SS])
  const dmyMatch = trimmed.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[\sT-]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const hour = dmyMatch[4] ? Number(dmyMatch[4]) : 0;
    const min = dmyMatch[5] ? Number(dmyMatch[5]) : 0;
    const sec = dmyMatch[6] ? Number(dmyMatch[6]) : 0;
    const d = new Date(Date.UTC(year, month - 1, day, hour, min, sec));
    if (!Number.isNaN(d.getTime()) && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
      return d;
    }
    return null;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeColor(rawColor: string): string | null {
  const trimmed = rawColor.trim();
  if (!trimmed) return null;
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return VALID_HEX_REGEX.test(withHash) ? withHash.toLowerCase() : null;
}

export function makeExactContentLocationKey(
  lat: number,
  lng: number,
  content: string,
  contentFormat: ContentFormat
): string {
  return `${lat.toFixed(6)},${lng.toFixed(6)}|${contentFormat}|${content.trim().toLowerCase()}`;
}

export function makeVisibleContentLocationKey(lat: number, lng: number, visibleText: string): string {
  const normalizedVisible = visibleText.replace(/\s+/g, ' ').trim().toLowerCase();
  return `${lat.toFixed(6)},${lng.toFixed(6)}|${normalizedVisible}`;
}

function toComparableMillis(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return Date.parse(value);
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object') {
    const candidate = value as { toMillis?: () => number; seconds?: number };
    if (typeof candidate.toMillis === 'function') {
      try {
        return candidate.toMillis();
      } catch {
        return null;
      }
    }
    if (typeof candidate.seconds === 'number') {
      return candidate.seconds * 1000;
    }
  }
  return null;
}

export function hasExistingNoteChanged(
  existing: Note,
  payload: ValidatedNotePayload
): boolean {
  const existingType = existing.type || 'text';
  if (existingType !== payload.type) return true;

  if ((existing.content ?? '') !== payload.content) return true;

  const existingFormat: ContentFormat = existing.contentFormat === 'markdown' ? 'markdown' : 'plain';
  if (existingFormat !== payload.contentFormat) return true;

  if ((existing.audioUrl ?? '') !== (payload.audioUrl ?? '')) return true;

  const existingLat = existing.location?.lat;
  const existingLng = existing.location?.lng;
  if (
    typeof existingLat !== 'number' ||
    typeof existingLng !== 'number' ||
    Math.abs(existingLat - payload.location.lat) > 1e-7 ||
    Math.abs(existingLng - payload.location.lng) > 1e-7
  ) {
    return true;
  }

  if ((existing.privacy || 'public') !== payload.privacy) return true;
  if ((existing.color ?? '').toLowerCase() !== payload.color.toLowerCase()) return true;
  if ((existing.emoji ?? '') !== payload.emoji) return true;
  if ((existing.language ?? '') !== payload.language) return true;
  if ((existing.authorName ?? '') !== payload.authorName) return true;
  if ((existing.moderationState || 'visible') !== payload.moderationState) return true;

  const existingExpiresMs = toComparableMillis(existing.expiresAt);
  const payloadExpiresMs = toComparableMillis(payload.expiresAt);
  if (existingExpiresMs !== payloadExpiresMs) return true;

  const existingGroup = normalizeGroupName(existing.group);
  if (payload.clearGroup) {
    if (existingGroup) return true;
  } else if (payload.group !== undefined) {
    if ((existingGroup ?? '') !== payload.group) return true;
  }

  if (payload.customUpdatedAt) {
    const existingUpdatedMs = toComparableMillis(existing.updatedAt ?? existing.createdAt);
    const nextUpdatedMs = payload.customUpdatedAt.toMillis();
    if (existingUpdatedMs === null || Math.abs(existingUpdatedMs - nextUpdatedMs) > 1000) {
      return true;
    }
  }

  return false;
}

export function validateAndPrepareNotes(
  rows: string[][],
  headers: string[],
  mapping: CsvFieldMapping,
  defaults: ImportDefaults,
  existingNotes: Note[],
  currentUserUid: string,
  inspections = new Map<string, ReturnType<typeof inspectMarkdownContent>>()
): PreparedImportResult {
  const headerIndex = new Map<string, number>();
  headers.forEach((h, idx) => {
    headerIndex.set(h, idx);
  });

  const existingById = new Map<string, Note>();
  const existingIds = new Set<string>();
  const existingExactSignatures = new Set<string>();
  const existingVisibleSignatures = new Set<string>();

  for (const n of existingNotes) {
    existingById.set(n.id, n);
    existingIds.add(n.id);
    if (n.location && typeof n.location.lat === 'number' && typeof n.location.lng === 'number' && n.content) {
      const fmt: ContentFormat = n.contentFormat === 'markdown' ? 'markdown' : 'plain';
      existingExactSignatures.add(makeExactContentLocationKey(n.location.lat, n.location.lng, n.content, fmt));
      const visText = getContentVisibleText(n.content, fmt, 'note');
      if (visText.trim()) {
        existingVisibleSignatures.add(makeVisibleContentLocationKey(n.location.lat, n.location.lng, visText));
      }
    }
  }

  const knownGroups = extractAvailableGroups(existingNotes);
  const isGroupColumnMapped = Boolean(mapping.group && headerIndex.has(mapping.group));
  const batchGroupValidation = validateGroupName(defaults.group ?? '');

  const seenCsvIds = new Set<string>();
  const seenCsvExactSignatures = new Set<string>();
  const seenCsvVisibleSignatures = new Set<string>();

  const getTrimmedVal = (row: string[], field: SpotheonImportField): string => {
    const col = mapping[field];
    if (!col) return '';
    const idx = headerIndex.get(col);
    if (idx === undefined) return '';
    return (row[idx] ?? '').trim();
  };

  const getRawContentVal = (row: string[], field: SpotheonImportField): string => {
    const col = mapping[field];
    if (!col) return '';
    const idx = headerIndex.get(col);
    if (idx === undefined) return '';
    return (row[idx] ?? '').replace(/\r\n?/g, '\n');
  };

  const defaultFormat: ContentFormat = defaults.contentFormat === 'markdown' ? 'markdown' : 'plain';
  const configuredStorageLimit = Math.min(
    Math.max(1000, defaults.maxContentLength || 2000),
    MAX_NOTE_STORAGE_LENGTH
  );

  const preparedRows: PreparedImportRow[] = rows.map((row, i) => {
    const rowIndex = i + 1;
    const rawObj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      const cell = row[idx] ?? '';
      rawObj[h] = h === mapping.content ? cell.replace(/\r\n?/g, '\n') : cell.trim();
    });

    const errors: string[] = [];
    const warnings: string[] = [];

    // 1. Optional ID
    const sourceId = getTrimmedVal(row, 'id');

    // 2. Content Format (explicitly validated; never inferred from characters)
    const rawFormat = getTrimmedVal(row, 'contentFormat');
    const normalizedFormat = rawFormat.toLowerCase();
    let contentFormat: ContentFormat = defaultFormat;
    let hasInvalidFormat = false;
    if (normalizedFormat) {
      if (normalizedFormat === 'plain' || normalizedFormat === 'markdown') {
        contentFormat = normalizedFormat;
      } else {
        hasInvalidFormat = true;
        errors.push(i18n.t('csv.errors.invalid_format', { value: rawFormat }));
      }
    }

    // 3. Content (preserve meaningful whitespace/indentation for Markdown)
    const rawContent = getRawContentVal(row, 'content');
    const effectiveFormatForEval: ContentFormat = hasInvalidFormat ? 'plain' : contentFormat;
    const content = effectiveFormatForEval === 'markdown' ? rawContent : rawContent.trim();

    let visibleLength: number;
    let storageLength: number;
    let visibleTextForDup: string;

    if (!rawContent || rawContent.trim().length === 0) {
      errors.push(i18n.t('csv.errors.empty_content'));
      visibleLength = 0;
      storageLength = 0;
      visibleTextForDup = '';
    } else if (effectiveFormatForEval === 'markdown') {
      let inspection = inspections.get(content);
      if (!inspection) {
        inspection = inspectMarkdownContent(content, 'note');
        inspections.set(content, inspection);
      }
      inspection.errors.forEach((err) => errors.push(err));
      inspection.warnings.forEach((warn) => warnings.push(warn));
      visibleLength = inspection.visibleLength;
      storageLength = inspection.serializedLength;
      visibleTextForDup = inspection.visibleText;
    } else {
      visibleLength = countVisibleCharacters(content);
      storageLength = content.length;
      visibleTextForDup = content;
    }

    if (visibleLength > MAX_NOTE_LENGTH) {
      errors.push(
        i18n.t('csv.errors.visible_limit', { length: visibleLength, max: MAX_NOTE_LENGTH })
      );
    }
    if (storageLength > MAX_NOTE_STORAGE_LENGTH) {
      errors.push(
        i18n.t('csv.errors.storage_rules_limit', {
          length: storageLength,
          max: MAX_NOTE_STORAGE_LENGTH,
        })
      );
    } else if (storageLength > configuredStorageLimit) {
      errors.push(
        i18n.t('csv.errors.configured_limit', {
          length: storageLength,
          limit: configuredStorageLimit,
        })
      );
    }

    // Stable ID validation & duplicate check
    let isExistingUpdate = false;
    let existingNote: Note | undefined;
    if (sourceId) {
      if (!VALID_ID_REGEX.test(sourceId)) {
        errors.push(i18n.t('csv.errors.invalid_id'));
      } else if (defaults.skipDuplicates && existingIds.has(sourceId)) {
        return {
          rowIndex,
          sourceId,
          contentFormat: effectiveFormatForEval,
          previewContent: content || rawContent,
          visibleLength,
          storageLength,
          raw: rawObj,
          status: 'duplicate',
          errors: [],
          warnings: [i18n.t('csv.errors.duplicate_id_firestore', { id: sourceId })],
        };
      } else if (seenCsvIds.has(sourceId)) {
        return {
          rowIndex,
          sourceId,
          contentFormat: effectiveFormatForEval,
          previewContent: content || rawContent,
          visibleLength,
          storageLength,
          raw: rawObj,
          status: 'duplicate',
          errors: [],
          warnings: [i18n.t('csv.errors.duplicate_id_csv', { id: sourceId })],
        };
      } else if (!defaults.skipDuplicates && existingById.has(sourceId)) {
        isExistingUpdate = true;
        existingNote = existingById.get(sourceId);
      }
    }

    // 4. Coordinates
    let lat = parseCoordinate(getTrimmedVal(row, 'lat'));
    let lng = parseCoordinate(getTrimmedVal(row, 'lng'));

    if ((lat === null || lng === null) && mapping.location) {
      const locStr = getTrimmedVal(row, 'location');
      if (locStr) {
        const parts = locStr.split(/[,\s;]+/).filter(Boolean);
        if (parts.length >= 2) {
          lat = parseCoordinate(parts[0]);
          lng = parseCoordinate(parts[1]);
        }
      }
    }

    if (lat === null || lng === null) {
      errors.push(i18n.t('csv.errors.invalid_coordinates'));
    } else {
      if (lat < -90 || lat > 90) errors.push(i18n.t('csv.errors.lat_out_of_range', { lat }));
      if (lng < -180 || lng > 180) errors.push(i18n.t('csv.errors.lng_out_of_range', { lng }));
      if (lat === 0 && lng === 0) errors.push(i18n.t('csv.errors.zero_coordinates'));
    }

    // 5. Duplicate signature check (only auto-skip exact matches when row has no errors)
    let exactSig = '';
    let visibleSig = '';
    if (lat !== null && lng !== null && content && rawContent.trim().length > 0) {
      exactSig = makeExactContentLocationKey(lat, lng, content, effectiveFormatForEval);
      if (visibleTextForDup.trim().length > 0) {
        visibleSig = makeVisibleContentLocationKey(lat, lng, visibleTextForDup);
      }

      if (defaults.skipDuplicates && errors.length === 0) {
        if (existingExactSignatures.has(exactSig)) {
          return {
            rowIndex,
            sourceId: sourceId || undefined,
            contentFormat: effectiveFormatForEval,
            previewContent: content,
            visibleLength,
            storageLength,
            raw: rawObj,
            status: 'duplicate',
            errors: [],
            warnings: [i18n.t('csv.errors.duplicate_exact_firestore')],
          };
        }
        if (seenCsvExactSignatures.has(exactSig)) {
          return {
            rowIndex,
            sourceId: sourceId || undefined,
            contentFormat: effectiveFormatForEval,
            previewContent: content,
            visibleLength,
            storageLength,
            raw: rawObj,
            status: 'duplicate',
            errors: [],
            warnings: [i18n.t('csv.errors.duplicate_exact_csv')],
          };
        }
      }

      // Ambiguous duplicate check: same location and visible text, but different formatting/syntax
      if (visibleSig && !isExistingUpdate) {
        if (existingVisibleSignatures.has(visibleSig)) {
          warnings.push(i18n.t('csv.errors.possible_duplicate_firestore'));
        } else if (seenCsvVisibleSignatures.has(visibleSig)) {
          warnings.push(i18n.t('csv.errors.possible_duplicate_csv'));
        }
      }
    }

    // 6. Type & audioUrl
    const rawType = getTrimmedVal(row, 'type').toLowerCase();
    let noteType: 'text' | 'audio' = defaults.type;
    if (rawType) {
      if (rawType === 'text' || rawType === 'audio') {
        noteType = rawType;
      } else {
        errors.push(i18n.t('csv.errors.invalid_type', { value: rawType }));
      }
    }

    const audioUrl = getTrimmedVal(row, 'audioUrl');
    if (noteType === 'audio') {
      if (!audioUrl || !audioUrl.startsWith('https://') || audioUrl.length > 500) {
        errors.push(i18n.t('csv.errors.invalid_audio_url'));
      }
    } else if (audioUrl && (!audioUrl.startsWith('https://') || audioUrl.length > 500)) {
      errors.push(i18n.t('csv.errors.invalid_audio_url'));
    }

    // 7. Privacy
    const rawPrivacy = getTrimmedVal(row, 'privacy').toLowerCase();
    let privacy: NotePrivacy = defaults.privacy;
    if (rawPrivacy) {
      if (rawPrivacy === 'public' || rawPrivacy === 'unlisted' || rawPrivacy === 'private') {
        privacy = rawPrivacy;
      } else {
        errors.push(i18n.t('csv.errors.invalid_privacy', { value: rawPrivacy }));
      }
    }

    // 8. Color
    const rawColor = getTrimmedVal(row, 'color');
    let color = defaults.color;
    if (rawColor) {
      const normalized = normalizeColor(rawColor);
      if (normalized) {
        color = normalized;
      } else {
        errors.push(i18n.t('csv.errors.invalid_color', { value: rawColor }));
      }
    }

    // 9. Emoji
    const rawEmoji = getTrimmedVal(row, 'emoji');
    const emoji = rawEmoji || defaults.emoji;
    if (emoji.length > 10) {
      errors.push(i18n.t('csv.errors.emoji_too_long', { length: emoji.length }));
    }

    // 10. Language
    const rawLang = getTrimmedVal(row, 'language');
    const language = rawLang || defaults.language;
    if (language.length > 20) {
      errors.push(i18n.t('csv.errors.language_too_long', { length: language.length }));
    }

    // 11. AuthorName
    const rawAuthorName = getTrimmedVal(row, 'authorName');
    const authorName = (
      rawAuthorName ||
      defaults.authorName ||
      i18n.t('admin.admin_fallback', 'Admin')
    ).slice(0, 100);
    if (rawAuthorName.length > 100) {
      warnings.push(i18n.t('csv.errors.author_truncated'));
    }

    // 12. UpdatedAt
    const rawUpdatedAt = getTrimmedVal(row, 'updatedAt');
    let customUpdatedAt: Timestamp | undefined;
    if (rawUpdatedAt) {
      const parsedDate = parseFlexibleDate(rawUpdatedAt);
      if (!parsedDate) {
        errors.push(i18n.t('csv.errors.invalid_updated_at', { value: rawUpdatedAt }));
      } else {
        customUpdatedAt = Timestamp.fromDate(parsedDate);
      }
    }

    // 13. ExpiresAt (optional; defaults to null)
    const rawExpiresAt = getTrimmedVal(row, 'expiresAt');
    let expiresAt: Timestamp | null = null;
    if (rawExpiresAt) {
      const expDate = parseCalendarDate(rawExpiresAt)
        ? calendarDateToUtcEndOfDay(rawExpiresAt)
        : parseFlexibleDate(rawExpiresAt);
      if (!expDate) {
        errors.push(i18n.t('csv.errors.invalid_expires_at', { value: rawExpiresAt }));
      } else if (expDate.getTime() <= Date.now()) {
        errors.push(i18n.t('csv.errors.past_expires_at', { value: rawExpiresAt }));
      } else {
        expiresAt = Timestamp.fromDate(expDate);
      }
    }

    // 14. Group (optional; follows CSV vs batch precedence and update semantics)
    const rawCsvGroup = isGroupColumnMapped ? getTrimmedVal(row, 'group') : '';
    let resolvedGroup: string | undefined;
    let clearGroup = false;
    let groupDisplay: string | undefined;

    if (isGroupColumnMapped) {
      if (rawCsvGroup.length > 0) {
        const csvGroupValidation = validateGroupName(rawCsvGroup);
        if (!csvGroupValidation.valid) {
          errors.push(
            i18n.t('csv.errors.invalid_csv_group', { value: rawCsvGroup, max: MAX_GROUP_LENGTH })
          );
        } else {
          resolvedGroup = resolveGroupSpelling(csvGroupValidation.normalized, knownGroups);
          groupDisplay = resolvedGroup;
        }
      } else if (isExistingUpdate) {
        // Explicit empty/whitespace cell in mapped CSV group column clears existing group on update
        clearGroup = true;
        groupDisplay = undefined;
      } else if (defaults.group && defaults.group.trim().length > 0) {
        if (!batchGroupValidation.valid) {
          errors.push(i18n.t('csv.errors.invalid_default_group', { max: MAX_GROUP_LENGTH }));
        } else {
          resolvedGroup = resolveGroupSpelling(batchGroupValidation.normalized, knownGroups);
          groupDisplay = resolvedGroup;
        }
      }
    } else if (defaults.group && defaults.group.trim().length > 0) {
      if (!batchGroupValidation.valid) {
        errors.push(i18n.t('csv.errors.invalid_default_group', { max: MAX_GROUP_LENGTH }));
      } else {
        resolvedGroup = resolveGroupSpelling(batchGroupValidation.normalized, knownGroups);
        groupDisplay = resolvedGroup;
      }
    } else if (isExistingUpdate) {
      // Unmapped CSV column + empty batch default preserves existing note group on update
      groupDisplay = normalizeGroupName(existingNote?.group);
    }

    if (errors.length > 0 || lat === null || lng === null) {
      return {
        rowIndex,
        sourceId: sourceId || undefined,
        isExistingUpdate,
        groupDisplay,
        contentFormat: effectiveFormatForEval,
        previewContent: content || rawContent,
        visibleLength,
        storageLength,
        raw: rawObj,
        status: 'error',
        errors,
        warnings,
      };
    }

    if (sourceId) seenCsvIds.add(sourceId);
    if (exactSig) seenCsvExactSignatures.add(exactSig);
    if (visibleSig) seenCsvVisibleSignatures.add(visibleSig);
    if (resolvedGroup) {
      const resolvedKey = resolvedGroup.toLowerCase();
      if (!knownGroups.some((g) => g.toLowerCase() === resolvedKey)) {
        knownGroups.push(resolvedGroup);
      }
    }

    const payload: ValidatedNotePayload = {
      type: noteType,
      content,
      contentFormat,
      ...(audioUrl ? { audioUrl } : {}),
      location: { lat, lng },
      authorId: currentUserUid,
      authorName,
      privacy,
      color,
      emoji,
      language,
      moderationState: 'visible',
      expiresAt,
      ...(customUpdatedAt ? { customUpdatedAt } : {}),
      ...(resolvedGroup ? { group: resolvedGroup } : {}),
      ...(clearGroup ? { clearGroup: true } : {}),
    };

    if (isExistingUpdate && existingNote && !hasExistingNoteChanged(existingNote, payload)) {
      return {
        rowIndex,
        sourceId: sourceId || undefined,
        isExistingUpdate: true,
        unchanged: true,
        groupDisplay,
        contentFormat,
        previewContent: content,
        visibleLength,
        storageLength,
        raw: rawObj,
        status: 'duplicate',
        errors: [],
        warnings: [
          i18n.t('csv.errors.unchanged_existing_firestore', {
            id: sourceId,
            defaultValue: 'Note "{{id}}" matches Firestore with no changes (skipped).',
          }),
        ],
      };
    }

    return {
      rowIndex,
      sourceId: sourceId || undefined,
      isExistingUpdate,
      groupDisplay,
      contentFormat,
      previewContent: content,
      visibleLength,
      storageLength,
      raw: rawObj,
      status: 'valid',
      errors: [],
      warnings,
      payload,
      exactKey: exactSig,
      visibleKey: visibleSig,
    };
  });

  const validCount = preparedRows.filter((r) => r.status === 'valid').length;
  const errorCount = preparedRows.filter((r) => r.status === 'error').length;
  const duplicateCount = preparedRows.filter((r) => r.status === 'duplicate').length;
  const unchangedCount = preparedRows.filter((r) => r.unchanged).length;
  const safeBatchSize = Math.max(1, Math.min(500, Math.trunc(defaults.batchSize) || 20));
  const batchCount = validCount > 0 ? Math.ceil(validCount / safeBatchSize) : 0;

  return {
    rows: preparedRows,
    validCount,
    errorCount,
    duplicateCount,
    unchangedCount,
    batchCount,
  };
}

export function buildCsvTemplate(): string {
  const header = 'id,content,contentFormat,lat,lng,type,privacy,color,emoji,language,authorName,updatedAt,expiresAt,group';
  const row1 =
    'mvd_accesible_solis,"Teatro Solís — Acceso principal accesible con rampa y ascensor. Fuente: Intendencia de Montevideo (https://catalogodatos.gub.uy/dataset/intendencia-montevideo-espacios-accesibles-de-montevideo1).",plain,-34.907851,-56.201122,text,public,#0d9488,🎭,es-ES,Admin,2026-11-13T12:00:11Z,,Accessible places';
  const row2 =
    'mvd_markdown_zitarrosa,"## Sala Zitarrosa\n\nAcceso principal por **Av. 18 de Julio 1012**.\n\n- Rampa en entrada principal\n- Baños accesibles",markdown,-34.906123,-56.193456,text,public,#0d9488,🎵,es-ES,Admin,2026-10-06T16:21:37Z,,Events';
  const row3 =
    'mvd_markdown_rambla,"### Mirador de la Rambla\n\nEspacio abierto frente al Río de la Plata ideal para recorrer al atardecer.\n\n> Recomendado llevar abrigo en días ventosos.\n\n[Información turística de Montevideo](https://montevideo.gub.uy/)",markdown,-34.914521,-56.165214,text,public,#3b82f6,🌊,es-ES,Admin,2026-11-10T15:00:00Z,,Tourism';
  return `${header}\n${row1}\n${row2}\n${row3}\n`;
}

export function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildNotesExportCsv(notes: ReadonlyArray<Note>): string {
  const header = 'id,content,contentFormat,lat,lng,type,privacy,color,emoji,language,authorName,updatedAt,expiresAt,group';
  const lines = notes.map((note) => {
    const updatedAtIso =
      note.updatedAt && typeof note.updatedAt.toDate === 'function'
        ? note.updatedAt.toDate().toISOString()
        : note.createdAt && typeof note.createdAt.toDate === 'function'
          ? note.createdAt.toDate().toISOString()
          : '';
    const expiresAtIso =
      note.expiresAt && typeof note.expiresAt.toDate === 'function'
        ? note.expiresAt.toDate().toISOString()
        : '';

    return [
      escapeCsvCell(note.id),
      escapeCsvCell(note.content || ''),
      escapeCsvCell(note.contentFormat || 'plain'),
      note.location?.lat !== undefined ? String(note.location.lat) : '',
      note.location?.lng !== undefined ? String(note.location.lng) : '',
      escapeCsvCell(note.type || 'text'),
      escapeCsvCell(note.privacy || 'public'),
      escapeCsvCell(note.color || ''),
      escapeCsvCell(note.emoji || ''),
      escapeCsvCell(note.language || ''),
      escapeCsvCell(note.authorName || ''),
      escapeCsvCell(updatedAtIso),
      escapeCsvCell(expiresAtIso),
      escapeCsvCell(normalizeGroupName(note.group) || ''),
    ].join(',');
  });

  return lines.length > 0 ? `${header}\n${lines.join('\n')}\n` : `${header}\n`;
}

export function buildManifestCsv(items: ImportManifestItem[]): string {
  const header = 'rowIndex,sourceId,firestoreNoteId,batchNumber,contentFormat,lat,lng,privacy,updatedAtIso,status,error,group';
  const lines = items.map((item) =>
    [
      String(item.rowIndex),
      escapeCsvCell(item.sourceId),
      escapeCsvCell(item.firestoreNoteId),
      String(item.batchNumber),
      escapeCsvCell(item.contentFormat || 'plain'),
      String(item.lat ?? ''),
      String(item.lng ?? ''),
      escapeCsvCell(item.privacy),
      escapeCsvCell(item.updatedAtIso),
      escapeCsvCell(item.status),
      escapeCsvCell(item.error || ''),
      escapeCsvCell(item.group || ''),
    ].join(',')
  );
  return `${header}\n${lines.join('\n')}\n`;
}
