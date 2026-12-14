import { describe, expect, it } from 'vitest';
import {
  backfillSpatialCells,
  EXPECTED_FIRESTORE_DATABASE_ID,
  MAX_MIGRATION_BATCH_SIZE,
  parseMigrationArgs,
  validateMigrationDatabaseTarget,
} from '../spatialBackfillLib';
import type { Firestore } from 'firebase-admin/firestore';

type StoreMap = Map<string, Record<string, unknown>>;

/**
 * Lightweight in-memory Admin Firestore subset supporting collections, subcollections,
 * documentId()-ordered pagination, where(), batch/transactions for migration unit verification.
 */
function createMockAdminFirestore(initialDocs: Record<string, Record<string, unknown>> = {}) {
  const docs: StoreMap = new Map(Object.entries(initialDocs));
  let mutationCount = 0;

  const makeDocRef = (docPath: string) => ({
    path: docPath,
    id: docPath.split('/').pop()!,
    collection: (subName: string) => makeCollectionRef(`${docPath}/${subName}`),
    async get() {
      const val = docs.get(docPath);
      return {
        id: docPath.split('/').pop()!,
        exists: val !== undefined,
        data: () => (val ? { ...val } : undefined),
      };
    },
  });

  const makeQuery = (
    colPath: string,
    opts: {
      limitNum?: number;
      startAfterId?: string;
      whereEq?: Array<{ field: string; val: unknown }>;
    } = {}
  ) => {
    const queryObj = {
      orderBy: () => queryObj,
      limit: (n: number) => makeQuery(colPath, { ...opts, limitNum: n }),
      startAfter: (cursorId: string) => makeQuery(colPath, { ...opts, startAfterId: cursorId }),
      where: (field: string, _op: string, val: unknown) =>
        makeQuery(colPath, {
          ...opts,
          whereEq: [...(opts.whereEq ?? []), { field, val }],
        }),
      async get() {
        const prefix = `${colPath}/`;
        let matching = Array.from(docs.entries())
          .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
          .map(([p, data]) => ({
            id: p.slice(prefix.length),
            ref: makeDocRef(p),
            data: () => ({ ...data }),
          }))
          .sort((a, b) => a.id.localeCompare(b.id));

        if (opts.whereEq) {
          for (const cond of opts.whereEq) {
            matching = matching.filter((d) => d.data()[cond.field] === cond.val);
          }
        }
        if (opts.startAfterId) {
          matching = matching.filter((d) => d.id > opts.startAfterId!);
        }
        if (opts.limitNum !== undefined) {
          matching = matching.slice(0, opts.limitNum);
        }

        return {
          empty: matching.length === 0,
          size: matching.length,
          docs: matching,
        };
      },
    };
    return queryObj;
  };

  const makeCollectionRef = (colPath: string) => ({
    doc: (id: string) => makeDocRef(`${colPath}/${id}`),
    orderBy: () => makeQuery(colPath),
    limit: (n: number) => makeQuery(colPath, { limitNum: n }),
    where: (field: string, _op: string, val: unknown) =>
      makeQuery(colPath, { whereEq: [{ field, val }] }),
  });

  const db = {
    collection: (name: string) => makeCollectionRef(name),
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const stagedWrites: Array<{ path: string; data: Record<string, unknown> | null; merge?: boolean }> = [];
      const tx = {
        async get(ref: { path: string; id: string }) {
          const val = docs.get(ref.path);
          return {
            id: ref.id,
            exists: val !== undefined,
            data: () => (val ? { ...val } : undefined),
          };
        },
        set(ref: { path: string }, data: Record<string, unknown>, options?: { merge?: boolean }) {
          stagedWrites.push({ path: ref.path, data, merge: options?.merge });
        },
        delete(ref: { path: string }) {
          stagedWrites.push({ path: ref.path, data: null });
        },
      };
      const result = await fn(tx);
      for (const w of stagedWrites) {
        mutationCount += 1;
        if (w.data === null) {
          docs.delete(w.path);
        } else if (w.merge) {
          docs.set(w.path, { ...(docs.get(w.path) ?? {}), ...w.data });
        } else {
          docs.set(w.path, { ...w.data });
        }
      }
      return result;
    },
  };

  return {
    db: db as unknown as Firestore,
    docs,
    getMutationCount: () => mutationCount,
  };
}

describe('spatial backfill migration', () => {
  it('defaults to dry-run and caps batch sizes cleanly', () => {
    expect(parseMigrationArgs([])).toMatchObject({
      dryRun: true,
      batchSize: 250,
    });
    expect(parseMigrationArgs(['--execute', '--dry-run']).dryRun).toBe(true);
    expect(parseMigrationArgs(['--execute', '--batch-size=999'])).toMatchObject({
      dryRun: false,
      batchSize: MAX_MIGRATION_BATCH_SIZE,
    });
    expect(parseMigrationArgs(['--execute', '--cursor=note-50', '--database=db1'])).toMatchObject({
      dryRun: false,
      cursor: 'note-50',
      database: 'db1',
    });
  });

  it('refuses (default), missing, or mismatched database targets loudly', () => {
    expect(() => validateMigrationDatabaseTarget({ projectId: 'mystickymap' })).toThrow(
      /Refusing migration/
    );
    expect(() =>
      validateMigrationDatabaseTarget({
        projectId: 'mystickymap',
        firestoreDatabaseId: '(default)',
      })
    ).toThrow(/Refusing migration/);
    expect(() =>
      validateMigrationDatabaseTarget({
        projectId: 'mystickymap',
        firestoreDatabaseId: 'other-db',
      })
    ).toThrow(/Refusing migration/);
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          projectId: 'mystickymap',
          firestoreDatabaseId: EXPECTED_FIRESTORE_DATABASE_ID,
        },
        '(default)'
      )
    ).toThrow(/Refusing migration/);

    expect(
      validateMigrationDatabaseTarget({
        projectId: 'mystickymap',
        firestoreDatabaseId: EXPECTED_FIRESTORE_DATABASE_ID,
      })
    ).toBe(EXPECTED_FIRESTORE_DATABASE_ID);
  });

  it('skips writes on dry-run, handles malformed coords, prunes stale entries, and runs idempotently', async () => {
    const nowMs = 1_700_000_000_000;
    const mock = createMockAdminFirestore({
      'notes/a_valid_public': {
        type: 'text',
        content: 'Valid Montevideo note',
        privacy: 'public',
        moderationState: 'visible',
        location: { lat: -34.905, lng: -56.186 },
        authorId: 'u1',
        authorName: 'Alice',
        expiresAt: null,
        createdAt: nowMs,
      },
      'notes/b_malformed_coords': {
        type: 'text',
        content: 'Bad coords',
        privacy: 'public',
        moderationState: 'visible',
        location: { lat: 999, lng: NaN },
        authorId: 'u1',
        authorName: 'Alice',
        expiresAt: null,
      },
      'notes/c_private_note': {
        type: 'text',
        content: 'Private',
        privacy: 'private',
        location: { lat: -34.905, lng: -56.186 },
        authorId: 'u1',
        authorName: 'Alice',
        expiresAt: null,
      },
      // Orphaned stale entry whose source note was deleted
      'spatialNoteIndex/deleted_note': {
        active: true,
        cellKey: 'z15_11268_19773',
        coarseKeys: { '8': 'z8_88_154', '11': 'z11_704_1235' },
        lat: -34.905,
        lng: -56.186,
      },
      'spatialCells/z15_11268_19773': {
        cellKey: 'z15_11268_19773',
        z: 15,
        x: 11268,
        y: 19773,
        revision: 1,
        minChangeSeq: 1,
        activeCount: 1,
      },
      'spatialCells/z15_11268_19773/pins/deleted_note': {
        noteId: 'deleted_note',
      },
    });

    // 1. Dry-run makes zero mutations
    const dryReport = await backfillSpatialCells(mock.db, {
      databaseId: EXPECTED_FIRESTORE_DATABASE_ID,
      dryRun: true,
      batchSize: 2,
      nowMs,
      logger: { info: () => {}, warn: () => {} },
    });
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.scanned).toBe(3);
    expect(dryReport.validPublic).toBe(1);
    expect(dryReport.malformedCoords).toBe(1);
    expect(dryReport.skippedIneligible).toBe(1);
    expect(dryReport.prunedStale).toBe(1);
    expect(dryReport.mutationsCommitted).toBe(0);
    expect(mock.getMutationCount()).toBe(0);

    // 2. Execute applies projection & prunes deleted orphan without crashing on bad coords
    const execReport = await backfillSpatialCells(mock.db, {
      databaseId: EXPECTED_FIRESTORE_DATABASE_ID,
      dryRun: false,
      batchSize: 2,
      nowMs,
      logger: { info: () => {}, warn: () => {} },
    });
    expect(execReport.dryRun).toBe(false);
    expect(execReport.mutationsCommitted).toBe(2);
    expect(execReport.prunedStale).toBe(1);
    expect(mock.docs.has('spatialCells/z15_11268_19773/pins/deleted_note')).toBe(false);
    expect(mock.docs.get('spatialNoteIndex/a_valid_public')?.active).toBe(true);

    // 3. Second execute is completely idempotent (0 mutations)
    const rerunReport = await backfillSpatialCells(mock.db, {
      databaseId: EXPECTED_FIRESTORE_DATABASE_ID,
      dryRun: false,
      batchSize: 2,
      nowMs,
      logger: { info: () => {}, warn: () => {} },
    });
    expect(rerunReport.mutationsCommitted).toBe(0);
  });
});
