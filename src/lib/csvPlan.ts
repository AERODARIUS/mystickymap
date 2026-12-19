import i18n from '../i18n';
import {
  escapeCsvCell, makeExactContentLocationKey, makeVisibleContentLocationKey,
  type CsvFieldMapping, type ImportDefaults, type ImportManifestItem,
  type PreparedImportResult, type PreparedImportRow,
} from './csv';
import { operation, matches, type Candidate, type ImportStore, type Operation } from './csvFirestore';
import { getContentVisibleText } from './tiptapMarkdown';
import { normalizeGroupName, resolveGroupSpelling } from './groups';

export const DEFAULT_BATCH_SIZE = 50;
// Larger disjunctions exceeded the admin rule evaluation budget in the emulator.
export const QUERY_SIZE = 10;
export type CsvInput = {
  name: string;
  text: string;
  delimiter: ',' | ';' | '\t';
  mapping: CsvFieldMapping;
  defaults: ImportDefaults;
  uid: string;
};

export interface ImportPlan extends Omit<CsvInput, 'text'> {
  importId: string;
  fingerprint: string;
  prepared: PreparedImportResult;
  operations: Operation[];
  internal: number;
  existing: number;
  queries: number;
  reads: number;
}

async function fingerprint(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function queryEstimate(rows: PreparedImportRow[]) {
  const ready = rows.filter(row => row.payload);
  const latitudes = new Set(ready.map(row => row.payload!.location.lat.toFixed(6)));
  return Math.ceil(ready.length / QUERY_SIZE) + Math.ceil(latitudes.size / QUERY_SIZE);
}

export async function buildPlan(
  { text, ...input }: CsvInput, local: PreparedImportResult, store: ImportStore,
  progress: (queries: number, reads: number) => void = () => {},
): Promise<ImportPlan> {
  const { defaults, mapping } = input;
  const ready = local.rows.filter(row => row.payload);
  const ids = new Map<number, string>();
  const occurrence = new Map<string, number>();
  const reserved = new Set(ready.map(row => row.sourceId).filter(Boolean));
  for (const row of ready) {
    let id = row.sourceId;
    if (!id) {
      const key = row.exactKey!;
      const index = occurrence.get(key) ?? 0;
      occurrence.set(key, index + 1);
      id = 'csv_' + await fingerprint(input.uid + '|' + index + '|' + key);
      if (reserved.has(id)) throw new Error('conflict');
      reserved.add(id);
    }
    ids.set(row.rowIndex, id);
  }

  const candidates = new Map<string, Candidate>();
  let queries = 0;
  let reads = 0;
  async function load(by: 'ids' | 'latitudes', keys: string[]) {
    // Bound read concurrency and stop scheduling work after the first error.
    for (let start = 0; start < keys.length; start += 2 * QUERY_SIZE) {
      const pair = [keys.slice(start, start + QUERY_SIZE), keys.slice(start + QUERY_SIZE, start + 2 * QUERY_SIZE)];
      const results = await Promise.all(pair.filter(group => group.length).map(group => store.lookup(by, group)));
      for (const docs of results) {
        docs.forEach(doc => candidates.set(doc.id, doc));
        reads += Math.max(1, docs.length);
        queries++;
      }
      progress(queries, reads);
    }
  }
  await load('ids', Array.from(ids.values()));
  const missing = ready.filter(row => !candidates.has(ids.get(row.rowIndex)!));
  await load('latitudes', [...new Set(missing.map(row => row.payload!.location.lat.toFixed(6)))]);
  const exact = new Set<string>();
  const visible = new Set<string>();
  const groups = new Set<string>();
  const neededLocations = new Set(missing.map(row => row.exactKey!.split('|')[0]));
  for (const { values } of candidates.values()) {
    if (typeof values.group === 'string') groups.add(values.group);
    const point = values.location as { lat: number; lng: number } | undefined;
    if (!point || typeof point.lat !== 'number' || typeof point.lng !== 'number' ||
        typeof values.content !== 'string' || !neededLocations.has(point.lat.toFixed(6) + ',' + point.lng.toFixed(6))) continue;
    const format = values.contentFormat === 'markdown' ? 'markdown' : 'plain';
    exact.add(makeExactContentLocationKey(point.lat, point.lng, values.content, format));
    const value = getContentVisibleText(values.content, format, 'note');
    if (value.trim()) visible.add(makeVisibleContentLocationKey(point.lat, point.lng, value));
  }

  let existing = 0;
  const operations: Operation[] = [];
  const knownGroups = [...groups];
  const rows = local.rows.map((row): PreparedImportRow => {
    if (!row.payload) return row;
    const id = ids.get(row.rowIndex)!;
    const found = candidates.get(id);
    const sameContent = exact.has(row.exactKey!);
    if (found || sameContent) existing++;
    if ((found && !row.sourceId) || (defaults.skipDuplicates && (found || sameContent))) {
      return { ...row, status: 'duplicate', payload: undefined,
        warnings: [found ? i18n.t('csv.errors.duplicate_id_firestore', { id }) : i18n.t('csv.errors.duplicate_exact_firestore')] };
    }

    const payload = { ...row.payload };
    let groupDisplay = row.groupDisplay;
    if (found && mapping.group && !row.raw[mapping.group]?.trim()) {
      delete payload.group;
      payload.clearGroup = true;
      groupDisplay = undefined;
    } else if (payload.group) {
      groupDisplay = payload.group = resolveGroupSpelling(payload.group, knownGroups);
    } else if (found && typeof found.values.group === 'string') {
      groupDisplay = normalizeGroupName(found.values.group);
    }
    const warnings = [...row.warnings];
    if (!found && visible.has(row.visibleKey!)) warnings.push(i18n.t('csv.errors.possible_duplicate_firestore'));
    const op = operation(id, row.rowIndex, payload, found?.version);
    if (found) {
      // Updates cannot undo moderation or implicitly publish / unexpire a note.
      delete op.fields.moderationState;
      if (!row.raw[mapping.privacy]?.trim()) {
        delete op.fields.privacy;
        if (found.values.privacy === 'private' || found.values.privacy === 'unlisted' || found.values.privacy === 'public') {
          payload.privacy = found.values.privacy;
        }
      }
      if (!row.raw[mapping.expiresAt]?.trim()) delete op.fields.expiresAt;
    }
    if (found && matches(op, found)) {
      return { ...row, status: 'duplicate', unchanged: true, isExistingUpdate: true, payload: undefined,
        warnings: [i18n.t('csv.errors.unchanged_existing_firestore', { id })] };
    }
    operations.push(op);
    return { ...row, payload, groupDisplay, warnings, isExistingUpdate: Boolean(found) };
  });

  return {
    ...input, fingerprint: await fingerprint(text), importId: crypto.randomUUID(),
    operations, queries, reads, internal: local.duplicateCount, existing,
    prepared: {
      rows, unchangedCount: rows.filter(row => row.unchanged).length, validCount: operations.length, errorCount: local.errorCount,
      duplicateCount: rows.length - operations.length - local.errorCount,
      batchCount: Math.ceil(operations.length / defaults.batchSize),
    },
  };
}

export interface Checkpoint {
  confirmed: number;
  uncertain: boolean;
  failed: boolean;
  verified: number[];
  elapsed: number;
  status: 'ready' | 'running' | 'paused' | 'cancelled' | 'complete';
  errors: { batch: number; code: string }[];
}

export function initialProgress(): Checkpoint {
  return { confirmed: 0, uncertain: false, failed: false, verified: [], elapsed: 0, status: 'ready', errors: [] };
}

export function manifest(plan: ImportPlan, state: Checkpoint): ImportManifestItem[] {
  let index = 0;
  const verified = new Set(state.verified);
  return plan.prepared.rows.map(row => {
    const op = row.payload ? plan.operations[index++] : undefined;
    const batch = op ? Math.ceil(index / plan.defaults.batchSize) : 0;
    const active = batch === state.confirmed + 1;
    const lastError = state.errors.at(-1);
    const status = !op ? (row.status === 'error' ? 'invalid' : 'skipped')
      : batch <= state.confirmed ? (verified.has(batch) ? 'verified' : op.version ? 'updated' : 'created')
      : active && state.uncertain ? 'uncertain' : active && state.failed ? 'failed' : 'pending';
    return {
      rowIndex: row.rowIndex, sourceId: row.sourceId ?? '', firestoreNoteId: op?.id ?? row.sourceId ?? '',
      contentFormat: row.contentFormat, lat: row.payload?.location.lat,
      lng: row.payload?.location.lng, privacy: row.payload?.privacy ?? plan.defaults.privacy,
      group: row.groupDisplay, updatedAtIso: String(op?.fields.updatedAt ?? 'serverTimestamp'),
      batchNumber: batch, status,
      error: !op ? [...row.errors, ...row.warnings].join(' ')
        : active && lastError?.batch === batch ? lastError.code : undefined,
    };
  });
}

export function remainingCsv(plan: ImportPlan, state: Checkpoint) {
  const columns = Object.keys(plan.prepared.rows[0].raw);
  const lines = [columns.map(escapeCsvCell).join(',')];
  for (const item of manifest(plan, state)) {
    if (!['pending', 'failed', 'uncertain', 'invalid'].includes(item.status)) continue;
    const { raw } = plan.prepared.rows[item.rowIndex - 1];
    lines.push(columns.map(key => escapeCsvCell(raw[key])).join(','));
  }
  return lines.join('\r\n');
}
