import '@testing-library/jest-dom/vitest';
import { act, renderHook } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { Timestamp as AdminTimestamp, type Firestore } from 'firebase-admin/firestore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeErrorLogExpiresAt,
  CRITICAL_RETENTION_DAYS,
  handleLogErrorRequest,
  MAX_TOTAL_PAYLOAD_BYTES,
  NORMAL_RETENTION_DAYS,
  resetErrorLoggingStateForTests,
  LogWriteBudget,
  shouldPersistLogToFirestore,
  validateAndSanitizeErrorPayload,
} from '../../../functions/src/errorLogging';
import {
  shouldSyncNoteSpatialChange,
  syncNoteSpatialProjection,
} from '../../../functions/src/spatial';
import {
  classifyFirestoreError,
  isFirestoreQuotaBlocked,
  notifyFirestoreQuotaExhausted,
  notifyFirestoreRecovered,
  resetQuotaResilienceForTests,
} from '../firestoreResilience';
import { autoMapHeaders, parseCsv, validateAndPrepareNotes, type ImportDefaults } from '../csv';
import { FIXED_SPATIAL_ZOOM, latLngToTile, tileToBounds } from '../spatialGrid';
import { SpatialSessionStore, type SpatialDataAdapter } from '../spatialStore';
import type { SpatialClusterCellDoc } from '../spatialTypes';

// ---------------------------------------------------------------------------
// Minimal in-memory Firestore double supporting collections, subcollections,
// `.get()`, `.add()`, `.set()`, `.delete()`, and `.runTransaction()` for
// testing `functions/src/errorLogging.ts` and `functions/src/spatial.ts`.
// ---------------------------------------------------------------------------
function createInMemoryAdminDb() {
  const docs = new Map<string, Record<string, unknown>>();
  const updateTimes = new Map<string, AdminTimestamp>();
  const reads: string[] = [];
  const writes: string[] = [];
  const deletes: string[] = [];
  let autoIdSeq = 0;
  let versionSeq = 1;

  const setDoc = (path: string, data: Record<string, unknown>, merge?: boolean) => {
    versionSeq += 1;
    updateTimes.set(path, AdminTimestamp.fromMillis(1_700_000_000_000 + versionSeq * 1000));
    if (merge && docs.has(path)) {
      docs.set(path, { ...docs.get(path), ...data });
    } else {
      docs.set(path, { ...data });
    }
  };

  const makeDocRef = (path: string) => ({
    id: path.split('/').pop()!,
    path,
    collection: (subName: string) => makeCollectionRef(`${path}/${subName}`),
    get: async () => {
      reads.push(path);
      const data = docs.get(path);
      return {
        exists: data !== undefined,
        id: path.split('/').pop()!,
        updateTime: updateTimes.get(path) ?? AdminTimestamp.fromMillis(1_700_000_005_000),
        data: () => (data ? { ...data } : undefined),
      };
    },
    set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      writes.push(path);
      setDoc(path, data, opts?.merge);
    },
    delete: async () => {
      deletes.push(path);
      docs.delete(path);
      updateTimes.delete(path);
    },
  });

  const makeCollectionRef = (colPath: string) => ({
    doc: (docId?: string) => {
      const id = docId ?? `auto_${++autoIdSeq}`;
      return makeDocRef(`${colPath}/${id}`);
    },
    add: async (data: Record<string, unknown>) => {
      const id = `auto_${++autoIdSeq}`;
      const path = `${colPath}/${id}`;
      writes.push(path);
      docs.set(path, { ...data });
      return makeDocRef(path);
    },
  });

  const db = {
    collection: (name: string) => makeCollectionRef(name),
    runTransaction: async <T>(fn: (tx: {
      get: (ref: ReturnType<typeof makeDocRef>) => Promise<unknown>;
      set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
      delete: (ref: ReturnType<typeof makeDocRef>) => void;
    }) => Promise<T>) => {
      const tx = {
        get: (ref: ReturnType<typeof makeDocRef>) => ref.get(),
        set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          writes.push(ref.path);
          setDoc(ref.path, data, opts?.merge);
        },
        delete: (ref: ReturnType<typeof makeDocRef>) => {
          deletes.push(ref.path);
          docs.delete(ref.path);
          updateTimes.delete(ref.path);
        },
      };
      return fn(tx);
    },
  };

  return {
    db: db as unknown as Firestore,
    docs,
    setRawDoc: (path: string, data: Record<string, unknown>) => setDoc(path, data),
    reads,
    writes,
    deletes,
    clearCounters: () => {
      reads.length = 0;
      writes.length = 0;
      deletes.length = 0;
    },
  };
}

describe('Backend optimization & security guardrails', () => {
  beforeEach(() => {
    resetErrorLoggingStateForTests();
    resetQuotaResilienceForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetErrorLoggingStateForTests();
    resetQuotaResilienceForTests();
  });

  describe('logError validation, sanitization, rate limiting, tiered storage & TTL', () => {
    it('rejects oversized payloads, scrubs sensitive keys/tokens/emails, and enforces depth caps', () => {
      expect(() => validateAndSanitizeErrorPayload(null)).toThrow();
      expect(() =>
        validateAndSanitizeErrorPayload({ severity: 'error', message: ' ' })
      ).toThrow();

      const oversized = {
        severity: 'error',
        message: 'too big',
        metadata: { blob: 'x'.repeat(MAX_TOTAL_PAYLOAD_BYTES + 100) },
      };
      expect(() => validateAndSanitizeErrorPayload(oversized)).toThrow(/maximum allowed size/i);

      const sanitized = validateAndSanitizeErrorPayload({
        severity: 'error',
        message: 'Auth failed Bearer superSecretJwt123 for admin@spotheon.app',
        metadata: {
          authToken: 'secret-token',
          userEmail: 'test@example.com',
          lat: -34.9,
          lng: -56.2,
          content: 'private text',
          nested: { a: { b: { c: { d: { e: { tooDeep: true } } } } } },
        },
      });

      expect(sanitized.message).toContain('Bearer [REDACTED]');
      expect(sanitized.message).toContain('[REDACTED_EMAIL]');
      expect(sanitized.message).not.toContain('superSecretJwt123');
      expect(sanitized.message).not.toContain('admin@spotheon.app');
      expect(sanitized.metadata?.authToken).toBe('[REDACTED]');
      expect(sanitized.metadata?.userEmail).toBe('[REDACTED]');
      expect(sanitized.metadata?.lat).toBe('[REDACTED]');
      expect(sanitized.metadata?.lng).toBe('[REDACTED]');
      expect(sanitized.metadata?.content).toBe('[REDACTED]');
    });

    it('persists info/warning only to Cloud Logging (0 Firestore writes) and sets 30d/90d expiresAt TTL', async () => {
      const mem = createInMemoryAdminDb();
      const cloudLogger = { write: vi.fn(), error: vi.fn() };
      const nowMs = 1_700_000_000_000;

      expect(shouldPersistLogToFirestore('info')).toBe(false);
      expect(shouldPersistLogToFirestore('warning')).toBe(false);
      expect(shouldPersistLogToFirestore('error')).toBe(true);
      expect(shouldPersistLogToFirestore('critical')).toBe(true);

      await handleLogErrorRequest({
        db: mem.db,
        rawPayload: { severity: 'info', message: 'Info trace' },
        uid: 'u1',
        nowMs,
        randomValue: 0.1,
        cloudLogger,
      });
      await handleLogErrorRequest({
        db: mem.db,
        rawPayload: { severity: 'warning', message: 'Warning trace' },
        uid: 'u1',
        nowMs,
        cloudLogger,
      });
      expect(mem.writes).toHaveLength(0);
      expect(cloudLogger.write).toHaveBeenCalledTimes(2);

      await handleLogErrorRequest({
        db: mem.db,
        rawPayload: { severity: 'error', message: 'Standard error' },
        uid: 'u1',
        nowMs,
        cloudLogger,
      });
      await handleLogErrorRequest({
        db: mem.db,
        rawPayload: { severity: 'critical', message: 'Critical crash' },
        uid: 'u1',
        nowMs,
        cloudLogger,
      });

      const errorLogs = Array.from(mem.docs.entries()).filter(([k]) => k.startsWith('errorLogs/'));
      expect(errorLogs).toHaveLength(2);
      expect((errorLogs[0][1].expiresAt as AdminTimestamp).toMillis()).toBe(
        nowMs + NORMAL_RETENTION_DAYS * 86_400_000
      );
      expect((errorLogs[1][1].expiresAt as AdminTimestamp).toMillis()).toBe(
        nowMs + CRITICAL_RETENTION_DAYS * 86_400_000
      );
      expect(computeErrorLogExpiresAt('critical', nowMs).toMillis()).toBe(
        nowMs + CRITICAL_RETENTION_DAYS * 86_400_000
      );
    });

    it.each([{ code: 8 }, { code: 'unavailable' }, { code: 'deadline-exceeded' }, { status: 429 }])(
      'preserves cloud diagnostics while the budget is unreachable %o', async failure => {
        const mem = createInMemoryAdminDb();
        const reserve = vi.spyOn(mem.db, 'runTransaction').mockRejectedValueOnce(failure);
        const cloudLogger = { write: vi.fn(), error: vi.fn() };
        const log = (uid: string, nowMs: number) => handleLogErrorRequest({
          db: mem.db, uid, nowMs, cloudLogger, rawPayload: { severity: 'critical', message: uid },
        });
        await Promise.all(Array.from({ length: 20 }, (_, i) => log(String(i), 1000)));
        expect((await log('later', 20000)).persistence).toBe('unavailable');
        expect(reserve).toHaveBeenCalledTimes(1);
        expect(mem.writes).toHaveLength(0);
        expect(cloudLogger.write).toHaveBeenCalledTimes(21);
        expect(cloudLogger.error).toHaveBeenCalledTimes(1);
        const results = await Promise.all([log('probe', 301001), log('racer', 301001)]);
        expect(results.map(r => r.persistence)).toEqual(['stored', 'unavailable']);
        expect(mem.writes.filter(p => p.startsWith('errorLogs/'))).toHaveLength(1);
      }
    );

    it('shares reservations across instances, rejects old windows and never spends twice', async () => {
      const mem = createInMemoryAdminDb();
      // Serialize commits as Firestore does. Parallel consumers still race for local capacity.
      let tail = Promise.resolve();
      const run = mem.db.runTransaction.bind(mem.db);
      mem.db.runTransaction = ((fn: Parameters<typeof run>[0]) => {
        const result = tail.then(() => run(fn));
        tail = result.then(() => undefined);
        return result;
      }) as typeof run;
      const instances = Array.from({ length: 5 }, () => new LogWriteBudget());
      const burst = async (critical: boolean) => (await Promise.all(Array.from({ length: 200 },
        (_, i) => instances[i % instances.length].acquire(mem.db, critical, 60001)))).filter(Boolean).length;
      expect(await burst(false)).toBe(40);
      expect(await burst(true)).toBe(80);
      expect(mem.writes).toHaveLength(24);
      expect(mem.reads.length).toBeLessThanOrEqual(34);
      expect(await new LogWriteBudget().acquire(mem.db, true, 119999)).toBe(false);
      expect(await instances[0].acquire(mem.db, false, 120000)).toBe(true);
      expect(await new LogWriteBudget().acquire(mem.db, true, 119999)).toBe(false);
      expect(mem.docs.get('errorLogRateLimits/global')).toMatchObject({ windowMinute: 2, count: 5 });
    });

    it('enforces per-caller sliding-window rate limits, deduplication, and coarse global Firestore budget', async () => {
      const mem = createInMemoryAdminDb();
      const cloudLogger = { write: vi.fn(), error: vi.fn() };
      const nowMs = 1_700_000_000_000;

      // Deduplication skips identical message from same caller without hitting Firestore twice
      await handleLogErrorRequest({
        db: mem.db,
        rawPayload: { severity: 'error', message: 'Repeated err', route: '/map' },
        clientIp: '1.2.3.4',
        nowMs,
        cloudLogger,
      });
      await handleLogErrorRequest({
        db: mem.db,
        rawPayload: { severity: 'error', message: 'Repeated err', route: '/map' },
        clientIp: '1.2.3.4',
        nowMs: nowMs + 1000,
        cloudLogger,
      });
      expect(cloudLogger.write).toHaveBeenCalledTimes(1);

      // Anonymous caller exceeds 6 calls/minute -> calls #1 & #2 above already counted (2), plus 4 more (3..6), 7th throws resource-exhausted
      for (let i = 3; i <= 6; i++) {
        await handleLogErrorRequest({
          db: mem.db,
          rawPayload: { severity: 'info', message: `Anon msg ${i}` },
          clientIp: '1.2.3.4',
          nowMs: nowMs + i * 100,
          randomValue: 0,
          cloudLogger,
        });
      }
      await expect(
        handleLogErrorRequest({
          db: mem.db,
          rawPayload: { severity: 'info', message: 'Anon msg 7' },
          clientIp: '1.2.3.4',
          nowMs: nowMs + 700,
          cloudLogger,
        })
      ).rejects.toThrow(/Too many log requests/i);

      // Global Firestore budget already saturated on shared counter doc stops non-critical writes
      resetErrorLoggingStateForTests();
      const saturatedMinute = Math.floor(nowMs / 60_000);
      mem.docs.set('errorLogRateLimits/global', { windowMinute: saturatedMinute, count: 500 });
      mem.clearCounters();
      await handleLogErrorRequest({
        db: mem.db,
        rawPayload: { severity: 'error', message: 'Flooded global error' },
        uid: 'fresh-uid',
        nowMs,
        cloudLogger,
      });
      expect(mem.writes.filter((p) => p.startsWith('errorLogs/'))).toHaveLength(0);
    });
  });

  describe('onNoteWrittenSpatial pre-filter and cluster-cell read/write avoidance', () => {
    const baseNote = {
      type: 'text',
      content: 'Original café note',
      contentFormat: 'plain',
      location: { lat: -34.905, lng: -56.186 },
      authorId: 'u1',
      authorName: 'Alice',
      privacy: 'public',
      publishToPublic: true,
      moderationState: 'visible',
      group: 'Food',
      language: 'en-US',
      color: '#0d9488',
      emoji: '☕',
      createdAt: AdminTimestamp.fromMillis(1_700_000_000_000),
      expiresAt: null,
    };

    it('skips spatial sync on non-public writes and irrelevant metadata updates while catching all spatial/content changes', () => {
      const nowMs = 1_700_000_010_000;

      // Non-public <-> non-public skipped
      expect(
        shouldSyncNoteSpatialChange(
          { ...baseNote, privacy: 'private' },
          { ...baseNote, privacy: 'unlisted', content: 'Edited private' },
          nowMs
        )
      ).toBe(false);

      // Metadata-only edit on public note (`customMapIds`, `intendedPrivacy`) skipped
      expect(
        shouldSyncNoteSpatialChange(
          baseNote,
          {
            ...baseNote,
            customMapIds: ['map-1'],
            intendedPrivacy: 'public',
          },
          nowMs
        )
      ).toBe(false);

      expect(shouldSyncNoteSpatialChange(baseNote, { ...baseNote, updatedAt: AdminTimestamp.fromMillis(nowMs) }, nowMs)).toBe(true);
      expect(shouldSyncNoteSpatialChange(baseNote, { ...baseNote, audioUrl: 'https://example.test/a' }, nowMs)).toBe(true);
      // Relevant edits MUST sync
      expect(shouldSyncNoteSpatialChange(undefined, baseNote, nowMs)).toBe(true);
      expect(
        shouldSyncNoteSpatialChange(baseNote, { ...baseNote, content: 'Edited text' }, nowMs)
      ).toBe(true);
      expect(
        shouldSyncNoteSpatialChange(baseNote, { ...baseNote, group: 'Events' }, nowMs)
      ).toBe(true);
      expect(
        shouldSyncNoteSpatialChange(baseNote, { ...baseNote, location: { lat: -34.91, lng: -56.19 } }, nowMs)
      ).toBe(true);
      expect(
        shouldSyncNoteSpatialChange(baseNote, { ...baseNote, privacy: 'private' }, nowMs)
      ).toBe(true);
      expect(
        shouldSyncNoteSpatialChange(baseNote, { ...baseNote, moderationState: 'removed' }, nowMs)
      ).toBe(true);
      expect(
        shouldSyncNoteSpatialChange(
          baseNote,
          { ...baseNote, expiresAt: AdminTimestamp.fromMillis(nowMs - 1000) },
          nowMs
        )
      ).toBe(true);
      expect(shouldSyncNoteSpatialChange(baseNote, undefined, nowMs)).toBe(true);
    });

    it('skips reading and writing spatialClusterCells when an active note edits content in place (same lat, lng, group)', async () => {
      const mem = createInMemoryAdminDb();
      const noteId = 'note-spatial-1';
      mem.setRawDoc(`notes/${noteId}`, { ...baseNote });

      // 1. Initial create updates both fine cell & coarse cluster cells
      await syncNoteSpatialProjection(mem.db, noteId, 1_700_000_010_000);
      expect(mem.writes.some((p) => p.startsWith('spatialClusterCells/'))).toBe(true);

      // 2. Edit content in place (lat, lng, and group unchanged)
      mem.clearCounters();
      mem.setRawDoc(`notes/${noteId}`, {
        ...baseNote,
        content: 'Updated café note description',
      });
      await syncNoteSpatialProjection(mem.db, noteId, 1_700_000_020_000);

      expect(mem.reads.filter((p) => p.startsWith('spatialClusterCells/'))).toHaveLength(0);
      expect(mem.writes.filter((p) => p.startsWith('spatialClusterCells/'))).toHaveLength(0);
      expect(mem.writes.some((p) => p.includes(`/pins/${noteId}`))).toBe(true);

      // 3. Edit filter group facet (`Food` -> `Tourism`): cluster cells MUST update
      mem.clearCounters();
      mem.setRawDoc(`notes/${noteId}`, {
        ...baseNote,
        content: 'Updated café note description',
        group: 'Tourism',
      });
      await syncNoteSpatialProjection(mem.db, noteId, 1_700_000_030_000);
      expect(mem.reads.filter((p) => p.startsWith('spatialClusterCells/')).length).toBeGreaterThan(0);
      expect(mem.writes.filter((p) => p.startsWith('spatialClusterCells/')).length).toBeGreaterThan(0);
    });
  });
});

describe('Frontend quota resilience, SpatialNotesContext idle guard & CSV skip', () => {
  beforeEach(() => {
    resetQuotaResilienceForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetQuotaResilienceForTests();
  });

  it('classifies Firestore errors accurately and enforces shared quota cooldown', () => {
    expect(classifyFirestoreError({ code: 'resource-exhausted' })).toBe('quota');
    expect(classifyFirestoreError({ status: 429, message: 'Too many requests' })).toBe('quota');
    expect(classifyFirestoreError({ code: 'unauthenticated' })).toBe('auth');
    expect(classifyFirestoreError({ code: 'auth/user-token-expired' })).toBe('auth');
    expect(classifyFirestoreError({ code: 'permission-denied' })).toBe('permission-denied');
    expect(classifyFirestoreError({ code: 'unavailable' })).toBe('unavailable');

    expect(isFirestoreQuotaBlocked(1_000_000)).toBe(false);
    notifyFirestoreQuotaExhausted(1_000_000);
    expect(isFirestoreQuotaBlocked(1_000_000 + 60_000)).toBe(true);
    notifyFirestoreRecovered();
    expect(isFirestoreQuotaBlocked(1_000_000 + 60_000)).toBe(false);
  });

  it('keeps useAdmin fail-closed on permission-denied and suppresses automatic checks while quota cooldown is active', async () => {
    const getDocMock = vi.fn().mockRejectedValue({ code: 'permission-denied' });
    vi.doMock('firebase/firestore', async () => {
      const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
      return {
        ...actual,
        doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
        getDocFromServer: (...args: unknown[]) => getDocMock(...args),
      };
    });

    vi.resetModules();
    const resilience = await import('../firestoreResilience');
    resilience.resetQuotaResilienceForTests();
    const { useAdmin } = await import('../../hooks/useAdmin');

    vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Permission denied fails closed
    const { result, unmount } = renderHook(() => useAdmin({ uid: 'u-perm' } as User));
    await vi.waitFor(() => expect(result.current.roleStatus).toBe('error'));
    expect(result.current.isAdmin).toBe(false);
    expect(result.current.failure).toBe('permission-denied');
    unmount();

    // 2. While quota cooldown is active, automatic check performs 0 Firestore reads
    getDocMock.mockClear();
    resilience.notifyFirestoreQuotaExhausted();
    const { result: blockedResult, unmount: unmountBlocked } = renderHook(() =>
      useAdmin({ uid: 'u-blocked' } as User)
    );
    await vi.waitFor(() => expect(blockedResult.current.failure).toBe('quota'));
    expect(blockedResult.current.isAdmin).toBe(false);
    expect(getDocMock).not.toHaveBeenCalled();

    // 3. Explicit manual retry triggers recovery probe and clears cooldown on success
    getDocMock.mockResolvedValueOnce({ exists: () => true });
    act(() => {
      blockedResult.current.retry?.();
    });
    await vi.waitFor(() => expect(blockedResult.current.isAdmin).toBe(true));
    expect(getDocMock).toHaveBeenCalledTimes(1);
    expect(resilience.isFirestoreQuotaBlocked()).toBe(false);
    unmountBlocked();
    vi.doUnmock('firebase/firestore');
  });

  it('pauses periodic spatial requests during quota cooldown and detects unchanged CSV rows cleanly', async () => {
    const fetchClusterCells = vi.fn<SpatialDataAdapter['fetchClusterCells']>(async () => []);
    const adapter: SpatialDataAdapter = {
      getCellMeta: async () => null,
      subscribeCellMeta: () => () => {},
      fetchCellPinsPage: async () => ({ pins: [], hasMore: false }),
      fetchCellChanges: async () => [],
      fetchPinDocsByIds: async () => [],
      fetchClusterCells: async (keys): Promise<SpatialClusterCellDoc[]> => fetchClusterCells(keys),
      fetchFullNoteById: async () => null,
    };

    const store = new SpatialSessionStore({ adapter, getAlignedNowMs: () => 1_700_000_000_000 });
    const center = { lat: -34.905, lng: -56.186 };
    const tile = latLngToTile(center, FIXED_SPATIAL_ZOOM);
    const bounds = tileToBounds(tile.x, tile.y, FIXED_SPATIAL_ZOOM);

    // Block quota before calling retry/visibility resume -> zero adapter cluster calls made
    notifyFirestoreQuotaExhausted();
    await store.setMapViewport(bounds, 8);
    expect(fetchClusterCells).not.toHaveBeenCalled();

    // Recover and ensure cluster query executes cleanly
    notifyFirestoreRecovered();
    await store.retryScope('map');
    expect(fetchClusterCells).toHaveBeenCalledTimes(1);
    store.destroy();

    // Bulk CSV unchanged-row skip check
    const defaults: ImportDefaults = {
      contentFormat: 'plain',
      type: 'text',
      privacy: 'public',
      color: '#0d9488',
      emoji: '📍',
      language: 'es-ES',
      authorName: 'Admin',
      maxContentLength: 2000,
      skipDuplicates: false,
      batchSize: 20,
    };
    const existing = [
      {
        id: 'row-unchanged',
        type: 'text' as const,
        content: 'Cafe Central',
        contentFormat: 'plain' as const,
        location: { lat: -34.905, lng: -56.186 },
        authorId: 'admin',
        authorName: 'Admin',
        privacy: 'public' as const,
        color: '#0d9488',
        emoji: '📍',
        language: 'es-ES',
        group: 'Cafes',
        createdAt: Timestamp.fromMillis(1_700_000_000_000),
        expiresAt: null,
      },
      {
        id: 'row-changed',
        type: 'text' as const,
        content: 'Old Museum Hours',
        contentFormat: 'plain' as const,
        location: { lat: -34.906, lng: -56.187 },
        authorId: 'admin',
        authorName: 'Admin',
        privacy: 'public' as const,
        color: '#0d9488',
        emoji: '📍',
        language: 'es-ES',
        group: 'Culture',
        createdAt: Timestamp.fromMillis(1_700_000_000_000),
        expiresAt: null,
      },
    ];
    const csv = [
      'id,content,lat,lng,group',
      'row-unchanged,"Cafe Central",-34.905,-56.186,Cafes',
      'row-changed,"New Museum Hours",-34.906,-56.187,Culture',
    ].join('\n');
    const parsed = parseCsv(csv);
    const result = validateAndPrepareNotes(
      parsed.rows,
      parsed.headers,
      autoMapHeaders(parsed.headers),
      defaults,
      existing,
      'admin'
    );
    expect(result.unchangedCount).toBe(1);
    expect(result.validCount).toBe(1);
    expect(result.rows[0].status).toBe('duplicate');
    expect(result.rows[0].unchanged).toBe(true);
    expect(result.rows[1].status).toBe('valid');
    expect(result.rows[1].isExistingUpdate).toBe(true);
  });
});
