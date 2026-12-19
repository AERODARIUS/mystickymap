import type { ValidatedNotePayload } from './csv';

export type Candidate = {
  id: string;
  version: string;
  values: Record<string, unknown>;
};

export type Operation = {
  id: string;
  version?: string;
  fields: Record<string, unknown>;
  clearGroup: boolean;
  rowIndex: number;
};

export interface ImportStore {
  lookup: (by: 'ids' | 'latitudes', keys: string[]) => Promise<Candidate[]>;
  commit: (ops: Operation[]) => Promise<void>;
}

export function operation(id: string, rowIndex: number, payload: ValidatedNotePayload, version?: string): Operation {
  const { customUpdatedAt, expiresAt, clearGroup, authorId, ...rest } = payload;
  return {
    id, rowIndex, version, clearGroup: Boolean(clearGroup),
    fields: {
      ...rest,
      ...(version ? {} : { authorId }),
      expiresAt: expiresAt?.toDate().toISOString() ?? null,
      ...(customUpdatedAt ? { updatedAt: customUpdatedAt.toDate().toISOString() } : {}),
    },
  };
}

export function matches(op: Operation, doc: Candidate) {
  if (op.clearGroup && 'group' in doc.values) return false;
  return Object.entries(op.fields).every(([key, value]) => {
    if (key !== 'location') return doc.values[key] === value;
    const point = doc.values.location as Record<string, number> | undefined;
    return Object.entries(value as Record<string, number>).every(([axis, n]) => point?.[axis] === n);
  });
}

type Value = {
  stringValue?: string;
  timestampValue?: string;
  nullValue?: null;
  doubleValue?: number;
  integerValue?: string;
  mapValue?: { fields: Record<string, Value> };
};

function encode(fields: Record<string, unknown>): Record<string, Value> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => {
    if (value === null) return [key, { nullValue: null }];
    if (typeof value === 'number') return [key, { doubleValue: value }];
    if (typeof value === 'object') return [key, { mapValue: { fields: encode(value as Record<string, unknown>) } }];
    if (key === 'expiresAt' || key === 'updatedAt') return [key, { timestampValue: value }];
    return [key, { stringValue: value }];
  }));
}

function decode(fields: Record<string, Value>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, v]) => {
    if (v.mapValue) return [key, decode(v.mapValue.fields ?? {})];
    if (v.timestampValue) return [key, new Date(v.timestampValue).toISOString()];
    if (v.integerValue != null) return [key, Number(v.integerValue)];
    return [key, v.doubleValue ?? v.stringValue ?? null];
  }));
}

// Web writeBatch.set has no create-only precondition. Use the same Firebase ID
// token and App Check with atomic Commit, without the SDK's retry queue.
export function csvFirestore(
  target: { origin: string; database: string },
  headers: () => Promise<Record<string, string>>,
): ImportStore {
  const root = target.database + '/documents';
  const name = (id: string) => root + '/notes/' + id;
  async function request(method: string, body: unknown) {
    const response = await fetch(target.origin + '/v1/' + root + ':' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await headers() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000),
    });
    const result = await response.json();
    const error = Array.isArray(result) ? result.find(item => item.error)?.error : result.error;
    if (!response.ok || error) {
      throw new Error(error?.status?.toLowerCase().replaceAll('_', '-') ?? 'unavailable');
    }
    return result;
  }
  return {
    async lookup(by, keys) {
      const filters = keys.map(key => {
        if (by === 'ids') {
          return { fieldFilter: { field: { fieldPath: '__name__' }, op: 'EQUAL', value: { referenceValue: name(key) } } };
        }
        // CSV signatures round both coordinates to six decimals. Use one
        // indexed range per latitude, then compare both coordinates locally.
        return { compositeFilter: {
          op: 'AND',
          filters: [-1, 1].map(direction => ({ fieldFilter: {
            field: { fieldPath: 'location.lat' },
            op: direction < 0 ? 'GREATER_THAN_OR_EQUAL' : 'LESS_THAN_OR_EQUAL',
            value: { doubleValue: Number(key) + direction * 0.000000501 },
          } })),
        } };
      });
      type Result = { document?: { name: string; fields: Record<string, Value>; updateTime: string } };
      const results: Result[] = await request('runQuery', { structuredQuery: {
        from: [{ collectionId: 'notes' }],
        where: filters.length === 1 ? filters[0] : { compositeFilter: { op: 'OR', filters } },
        ...(by === 'latitudes' ? { limit: 501 } : {}),
      } });
      const docs = results.flatMap(({ document: doc }) => doc ? [{
        id: doc.name.split('/').pop()!, version: doc.updateTime, values: decode(doc.fields),
      }] : []);
      // Never silently accept a truncated duplicate check.
      if (docs.length > 500) throw new Error('dense');
      return docs;
    },
    async commit(ops) {
      const writes = ops.map(({ id, version, fields, clearGroup }) => {
        const timestamps = [...(version ? [] : ['createdAt']), ...('updatedAt' in fields ? [] : ['updatedAt'])];
        return {
          update: { name: name(id), fields: encode(fields) },
          ...(version ? { updateMask: { fieldPaths: [...Object.keys(fields), ...(clearGroup ? ['group'] : [])] } } : {}),
          currentDocument: version ? { updateTime: version } : { exists: false },
          ...(timestamps.length ? { updateTransforms: timestamps.map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })) } : {}),
        };
      });
      const result = await request('commit', { writes });
      if (result.writeResults?.length !== writes.length) throw new Error('unavailable');
    },
  };
}
