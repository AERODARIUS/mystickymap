import { Timestamp } from 'firebase/firestore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note } from '../../types';
import { FIXED_SPATIAL_ZOOM, latLngToTile, tileToBounds } from '../spatialGrid';
import {
  SpatialSessionStore,
  type PinsPageResult,
  type SpatialDataAdapter,
} from '../spatialStore';
import type {
  LatLng,
  SpatialCellChangeDoc,
  SpatialCellMetaDoc,
  SpatialClusterCellDoc,
  SpatialPinDoc,
} from '../spatialTypes';

interface MockNoteRecord {
  id: string;
  content: string;
  contentFormat?: 'plain' | 'markdown';
  authorId: string;
  authorName: string;
  location: LatLng;
  privacy: 'public' | 'private' | 'unlisted';
  publishToPublic?: boolean;
  moderationState?: 'visible' | 'removed' | 'pending_review';
  createdAt: number;
  updatedAt?: number;
  expiresAt: number | null;
}

class MockSpatialBackend {
  nowMs = 1_700_000_000_000;
  notes = new Map<string, MockNoteRecord>();
  cells = new Map<
    string,
    {
      meta: SpatialCellMetaDoc;
      pins: Map<string, SpatialPinDoc>;
      changes: SpatialCellChangeDoc[];
    }
  >();
  clusters = new Map<string, SpatialClusterCellDoc>();
  metaListeners = new Map<string, Set<(meta: SpatialCellMetaDoc | null) => void>>();
  errorListeners = new Map<string, Set<(err: unknown) => void>>();

  failingMetaCells = new Set<string>();
  permissionDeniedCells = new Set<string>();
  failFullNoteIds = new Set<string>();
  fetchPageHooks = new Map<string, () => void>();
  cellPageSizeOverride = 200;

  private ensureCellBucket(cellKey: string) {
    const existing = this.cells.get(cellKey);
    if (existing) return existing;
    const match = /^z(\d+)_(\d+)_(\d+)$/.exec(cellKey)!;
    const created = {
      meta: {
        cellKey,
        z: Number(match[1]),
        x: Number(match[2]),
        y: Number(match[3]),
        revision: 0,
        minChangeSeq: 1,
        activeCount: 0,
        updatedAt: Timestamp.fromMillis(this.nowMs),
      },
      pins: new Map<string, SpatialPinDoc>(),
      changes: [] as SpatialCellChangeDoc[],
    };
    this.cells.set(cellKey, created);
    return created;
  }

  private emitCellMeta(cellKey: string) {
    const bucket = this.cells.get(cellKey);
    const meta = bucket ? { ...bucket.meta } : null;
    for (const cb of this.metaListeners.get(cellKey) ?? []) {
      cb(meta);
    }
  }

  upsertPublicNote(record: MockNoteRecord) {
    const prev = this.notes.get(record.id);
    this.notes.set(record.id, { ...record });

    const prevEligible =
      prev &&
      prev.privacy === 'public' &&
      prev.publishToPublic !== false &&
      (prev.moderationState ?? 'visible') === 'visible' &&
      (prev.expiresAt === null || prev.expiresAt > this.nowMs);
    const nextEligible =
      record.privacy === 'public' &&
      record.publishToPublic !== false &&
      (record.moderationState ?? 'visible') === 'visible' &&
      (record.expiresAt === null || record.expiresAt > this.nowMs);

    const prevCell = prevEligible
      ? latLngToTile(prev!.location, FIXED_SPATIAL_ZOOM).cellKey
      : null;
    const nextCell = nextEligible
      ? latLngToTile(record.location, FIXED_SPATIAL_ZOOM).cellKey
      : null;

    if (prevCell && prevCell !== nextCell) {
      const oldBucket = this.ensureCellBucket(prevCell);
      oldBucket.pins.delete(record.id);
      const nextRev = oldBucket.meta.revision + 1;
      oldBucket.meta.revision = nextRev;
      oldBucket.meta.activeCount = Math.max(0, oldBucket.pins.size);
      oldBucket.meta.updatedAt = Timestamp.fromMillis(this.nowMs);
      oldBucket.changes.push({
        seq: nextRev,
        noteId: record.id,
        op: 'delete',
        changedAt: Timestamp.fromMillis(this.nowMs),
      });
      this.emitCellMeta(prevCell);
    }

    if (nextEligible && nextCell) {
      const bucket = this.ensureCellBucket(nextCell);
      const nextRev = bucket.meta.revision + 1;
      const truncated = record.content.length > 240;
      bucket.pins.set(record.id, {
        noteId: record.id,
        cellKey: nextCell,
        location: record.location,
        authorId: record.authorId,
        authorName: record.authorName,
        type: 'text',
        excerpt: truncated ? `${record.content.slice(0, 239)}…` : record.content,
        contentTruncated: truncated,
        privacy: 'public',
        moderationState: 'visible',
        contentFormat: record.contentFormat ?? 'plain',
        createdAt: Timestamp.fromMillis(record.createdAt),
        updatedAt: Timestamp.fromMillis(record.updatedAt ?? record.createdAt),
        expiresAt: record.expiresAt !== null ? Timestamp.fromMillis(record.expiresAt) : null,
        revision: nextRev,
      });
      bucket.meta.revision = nextRev;
      bucket.meta.activeCount = bucket.pins.size;
      bucket.meta.updatedAt = Timestamp.fromMillis(this.nowMs);
      bucket.changes.push({
        seq: nextRev,
        noteId: record.id,
        op: 'upsert',
        changedAt: Timestamp.fromMillis(this.nowMs),
      });
      this.emitCellMeta(nextCell);
    }
  }

  deleteNote(noteId: string) {
    const existing = this.notes.get(noteId);
    if (!existing) return;
    const cellKey = latLngToTile(existing.location, FIXED_SPATIAL_ZOOM).cellKey;
    this.notes.delete(noteId);
    const bucket = this.cells.get(cellKey);
    if (bucket && bucket.pins.has(noteId)) {
      bucket.pins.delete(noteId);
      const nextRev = bucket.meta.revision + 1;
      bucket.meta.revision = nextRev;
      bucket.meta.activeCount = bucket.pins.size;
      bucket.meta.updatedAt = Timestamp.fromMillis(this.nowMs);
      bucket.changes.push({
        seq: nextRev,
        noteId,
        op: 'delete',
        changedAt: Timestamp.fromMillis(this.nowMs),
      });
      this.emitCellMeta(cellKey);
    }
  }

  truncateOldChanges(cellKey: string, minChangeSeq: number) {
    const bucket = this.ensureCellBucket(cellKey);
    bucket.meta.minChangeSeq = minChangeSeq;
    bucket.changes = bucket.changes.filter((c) => c.seq >= minChangeSeq);
    this.emitCellMeta(cellKey);
  }

  seedClusterCell(doc: SpatialClusterCellDoc) {
    this.clusters.set(doc.cellKey, doc);
  }

  createAdapter(): SpatialDataAdapter {
    return {
      getCellMeta: async (cellKey) => {
        if (this.permissionDeniedCells.has(cellKey)) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        if (this.failingMetaCells.has(cellKey)) {
          throw new Error(`network failure for ${cellKey}`);
        }
        const b = this.cells.get(cellKey);
        return b ? { ...b.meta } : null;
      },

      subscribeCellMeta: (cellKey, onMeta, onError) => {
        if (!this.metaListeners.has(cellKey)) {
          this.metaListeners.set(cellKey, new Set());
        }
        if (!this.errorListeners.has(cellKey)) {
          this.errorListeners.set(cellKey, new Set());
        }
        this.metaListeners.get(cellKey)!.add(onMeta);
        this.errorListeners.get(cellKey)!.add(onError);

        // Emit initial snapshot asynchronously on microtask
        queueMicrotask(() => {
          if (!this.metaListeners.get(cellKey)?.has(onMeta)) return;
          if (this.permissionDeniedCells.has(cellKey)) {
            onError(Object.assign(new Error('permission-denied'), { code: 'permission-denied' }));
            return;
          }
          if (this.failingMetaCells.has(cellKey)) {
            onError(new Error(`subscription failure for ${cellKey}`));
            return;
          }
          const b = this.cells.get(cellKey);
          onMeta(b ? { ...b.meta } : null);
        });

        return () => {
          this.metaListeners.get(cellKey)?.delete(onMeta);
          this.errorListeners.get(cellKey)?.delete(onError);
        };
      },

      fetchCellPinsPage: async (cellKey, options): Promise<PinsPageResult> => {
        const hook = this.fetchPageHooks.get(cellKey);
        if (hook) {
          this.fetchPageHooks.delete(cellKey);
          hook();
        }
        if (this.failingMetaCells.has(cellKey)) {
          throw new Error(`fetch failed for ${cellKey}`);
        }
        const bucket = this.cells.get(cellKey);
        if (!bucket) return { pins: [], hasMore: false };

        const activePins = Array.from(bucket.pins.entries())
          .filter(([, p]) => {
            if (p.expiresAt === null || p.expiresAt === undefined) return true;
            const expMs =
              typeof p.expiresAt === 'number'
                ? p.expiresAt
                : typeof (p.expiresAt as { toMillis?: () => number }).toMillis === 'function'
                  ? (p.expiresAt as { toMillis: () => number }).toMillis()
                  : Number(p.expiresAt);
            return expMs > options.anchorMs;
          })
          .sort((a, b) => {
            const aMs =
              typeof (a[1].createdAt as { toMillis?: () => number }).toMillis === 'function'
                ? (a[1].createdAt as { toMillis: () => number }).toMillis()
                : Number(a[1].createdAt);
            const bMs =
              typeof (b[1].createdAt as { toMillis?: () => number }).toMillis === 'function'
                ? (b[1].createdAt as { toMillis: () => number }).toMillis()
                : Number(b[1].createdAt);
            return bMs - aMs;
          });

        const offset = typeof options.cursor === 'number' ? options.cursor : 0;
        const pageSize = Math.min(options.pageSize, this.cellPageSizeOverride);
        const slice = activePins.slice(offset, offset + pageSize);
        const nextOffset = offset + slice.length;
        return {
          pins: slice.map(([id, data]) => ({ id, data: { ...data } })),
          hasMore: nextOffset < activePins.length,
          lastCursor: nextOffset < activePins.length ? nextOffset : undefined,
        };
      },

      fetchCellChanges: async (cellKey, sinceRevision, maxChanges) => {
        const bucket = this.cells.get(cellKey);
        if (!bucket) return [];
        return bucket.changes
          .filter((c) => c.seq > sinceRevision)
          .slice(0, maxChanges);
      },

      fetchPinDocsByIds: async (cellKey, noteIds, anchorMs) => {
        const bucket = this.cells.get(cellKey);
        if (!bucket) return [];
        const out: Array<{ id: string; data: SpatialPinDoc }> = [];
        for (const id of noteIds) {
          const pin = bucket.pins.get(id);
          if (!pin) continue;
          const expMs =
            pin.expiresAt === null || pin.expiresAt === undefined
              ? Infinity
              : typeof (pin.expiresAt as { toMillis?: () => number }).toMillis === 'function'
                ? (pin.expiresAt as { toMillis: () => number }).toMillis()
                : Number(pin.expiresAt);
          if (expMs > anchorMs) {
            out.push({ id, data: { ...pin } });
          }
        }
        return out;
      },

      fetchClusterCells: async (coarseKeys) => {
        const out: SpatialClusterCellDoc[] = [];
        for (const k of coarseKeys) {
          const c = this.clusters.get(k);
          if (c) out.push({ ...c });
        }
        return out;
      },

      fetchFullNoteById: async (noteId) => {
        if (this.failFullNoteIds.has(noteId)) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        const n = this.notes.get(noteId);
        if (!n) return null;
        return {
          id: n.id,
          type: 'text',
          content: n.content,
          contentFormat: n.contentFormat ?? 'plain',
          location: n.location,
          authorId: n.authorId,
          authorName: n.authorName,
          privacy: n.privacy,
          publishToPublic: n.publishToPublic,
          moderationState: n.moderationState,
          createdAt: Timestamp.fromMillis(n.createdAt),
          updatedAt: Timestamp.fromMillis(n.updatedAt ?? n.createdAt),
          expiresAt: n.expiresAt !== null ? Timestamp.fromMillis(n.expiresAt) : null,
        } as unknown as Note;
      },
    };
  }
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

describe('SpatialSessionStore', () => {
  let backend: MockSpatialBackend;
  let store: SpatialSessionStore;

  const baseLoc = { lat: -34.905, lng: -56.186 };
  const baseTile = latLngToTile(baseLoc, FIXED_SPATIAL_ZOOM);

  function centerOfTile(dx: number, dy: number): LatLng {
    const b = tileToBounds(baseTile.x + dx, baseTile.y + dy, FIXED_SPATIAL_ZOOM);
    return { lat: (b.north + b.south) / 2, lng: (b.west + b.east) / 2 };
  }

  function boundsAroundTile(dx: number, dy: number) {
    const b = tileToBounds(baseTile.x + dx, baseTile.y + dy, FIXED_SPATIAL_ZOOM);
    return {
      north: b.north - 0.0005,
      south: b.south + 0.0005,
      east: b.east - 0.0005,
      west: b.west + 0.0005,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    backend = new MockSpatialBackend();
    store = new SpatialSessionStore({
      adapter: backend.createAdapter(),
      getAlignedNowMs: () => backend.nowMs,
    });
  });

  afterEach(() => {
    store.destroy();
    vi.useRealTimers();
  });

  it('satisfies the A -> B -> A zero-retransfer invariant across 3x3 exploration', async () => {
    // Seed notes in zone A (center dx=-1..1, dy=-1..1) and zone B (east dx=2)
    for (let dx = -1; dx <= 2; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        backend.upsertPublicNote({
          id: `note_${dx}_${dy}`,
          content: `Hello from ${dx},${dy}`,
          authorId: 'u1',
          authorName: 'User 1',
          location: centerOfTile(dx, dy),
          privacy: 'public',
          createdAt: backend.nowMs,
          expiresAt: null,
        });
      }
    }

    // Visit A: loads 9 cold cells (dx=-1..1)
    const snapA1 = await store.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();
    expect(snapA1.notes).toHaveLength(9);
    const afterA1 = store.getMetricsSnapshot();
    expect(afterA1.pinPayloadsTransferred).toBe(9);
    expect(afterA1.activeListeners).toBe(9);
    await store.handleVisibilityResume();
    expect(store.getMetricsSnapshot().revisionChecks).toBe(afterA1.revisionChecks);

    // Move to B (1 column east -> dx=0..2 visible + hysteresis may keep dx=-1): only 3 new east cells fetched
    store.resetMetrics();
    const snapB = await store.setMapViewport(boundsAroundTile(1, 0), 15);
    await flushMicrotasks();
    expect(snapB.notes.some((n) => n.id === 'note_2_0')).toBe(true);
    const afterB = store.getMetricsSnapshot();
    expect(afterB.pinPayloadsTransferred).toBe(3);

    // Return to A: ZERO note payloads downloaded; only lightweight cache hits / meta checks
    store.resetMetrics();
    const snapA2 = await store.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();
    expect(snapA2.notes.some((n) => n.id === 'note_-1_0')).toBe(true);
    const afterA2 = store.getMetricsSnapshot();
    expect(afterA2.pinPayloadsTransferred).toBe(0);
    expect(afterA2.detailPayloadsTransferred).toBe(0);
    expect(afterA2.notesTransferred).toBe(0);
    expect(afterA2.cacheHits).toBeGreaterThan(0);

    // Repeat A -> B -> A: zero listener leak
    await store.setMapViewport(boundsAroundTile(1, 0), 15);
    await store.setMapViewport(boundsAroundTile(0, 0), 15);
    expect(store.getMetricsSnapshot().activeListeners).toBeLessThanOrEqual(12);
  });

  it('reuses cached cells across view switches (Map <-> Nearby <-> AR) and handles empty cells cleanly', async () => {
    backend.upsertPublicNote({
      id: 'n1',
      content: 'Short pin',
      authorId: 'u1',
      authorName: 'Alice',
      location: centerOfTile(0, 0),
      privacy: 'public',
      createdAt: backend.nowMs,
      expiresAt: null,
    });

    await store.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();
    store.resetMetrics();

    // Switch to AR at center of tile (100m radius hits already-cached cells)
    const arSnap = await store.setRadiusTarget('ar', centerOfTile(0, 0), 100);
    expect(arSnap.notes.map((n) => n.id)).toEqual(['n1']);
    expect(store.getMetricsSnapshot().pinPayloadsTransferred).toBe(0);

    // Revisit empty neighbor cell does not cause errors or redundant downloads
    const emptyBounds = boundsAroundTile(10, 10);
    await store.setMapViewport(emptyBounds, 15);
    await flushMicrotasks();
    store.resetMetrics();
    await store.setMapViewport(emptyBounds, 15);
    expect(store.getMetricsSnapshot().pinPayloadsTransferred).toBe(0);
  });

  it('syncs only changed records on revisit after remote create, edit, move, hide, unpublish, and delete', async () => {
    const locA = centerOfTile(0, 0);
    const locFar = centerOfTile(20, 0);
    const locB = centerOfTile(10, 0);

    backend.upsertPublicNote({
      id: 'stay',
      content: 'Initial text',
      authorId: 'u1',
      authorName: 'A',
      location: locA,
      privacy: 'public',
      createdAt: backend.nowMs,
      expiresAt: null,
    });
    backend.upsertPublicNote({
      id: 'to_hide',
      content: 'Soon hidden',
      authorId: 'u1',
      authorName: 'A',
      location: locA,
      privacy: 'public',
      createdAt: backend.nowMs + 1,
      expiresAt: null,
    });
    backend.upsertPublicNote({
      id: 'to_move',
      content: 'Moving note',
      authorId: 'u1',
      authorName: 'A',
      location: locA,
      privacy: 'public',
      createdAt: backend.nowMs + 2,
      expiresAt: null,
    });

    await store.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();

    // Pan far away (>= 6 tiles triggers long jump and detaches cell listeners at origin)
    await store.setMapViewport(boundsAroundTile(20, 0), 15);
    await flushMicrotasks();
    store.resetMetrics();

    // Mutate while away (user is at x+20, not listening to x+0)
    backend.upsertPublicNote({
      id: 'stay',
      content: 'Updated text',
      authorId: 'u1',
      authorName: 'A',
      location: locA,
      privacy: 'public',
      createdAt: backend.nowMs,
      updatedAt: backend.nowMs + 1000,
      expiresAt: null,
    });
    backend.upsertPublicNote({
      id: 'to_hide',
      content: 'Soon hidden',
      authorId: 'u1',
      authorName: 'A',
      location: locA,
      privacy: 'public',
      moderationState: 'removed',
      createdAt: backend.nowMs + 1,
      expiresAt: null,
    });
    backend.upsertPublicNote({
      id: 'to_move',
      content: 'Moving note',
      authorId: 'u1',
      authorName: 'A',
      location: locB,
      privacy: 'public',
      createdAt: backend.nowMs + 2,
      updatedAt: backend.nowMs + 1000,
      expiresAt: null,
    });
    backend.upsertPublicNote({
      id: 'brand_new',
      content: 'Created while away',
      authorId: 'u1',
      authorName: 'A',
      location: locA,
      privacy: 'public',
      createdAt: backend.nowMs + 3,
      expiresAt: null,
    });
    // Also create then immediately delete an unlisted/unpublished note
    backend.upsertPublicNote({
      id: 'unpublished',
      content: 'Private feed',
      authorId: 'u1',
      authorName: 'A',
      location: locFar,
      privacy: 'public',
      publishToPublic: false,
      createdAt: backend.nowMs + 4,
      expiresAt: null,
    });

    // Return to origin: re-attached listener checks meta revision & applies incremental changes without full cell reload
    await store.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();
    const snapBack = store.getScopeSnapshot('map');
    const ids = snapBack.notes.map((n) => n.id).sort();
    expect(ids).toEqual(['brand_new', 'stay']);
    expect(snapBack.notes.find((n) => n.id === 'stay')?.content).toBe('Updated text');
    // Only the 2 upserted pins in the center cell were transferred, not unchanged neighbor cells
    expect(store.getMetricsSnapshot().pinPayloadsTransferred).toBe(2);
    expect(store.getMetricsSnapshot().changedRecords).toBeGreaterThanOrEqual(4);
  });

  it('recovers cleanly from initial-load race and cursor_too_old without clearing neighbors', async () => {
    backend.upsertPublicNote({
      id: 'seed',
      content: 'Seed',
      authorId: 'u1',
      authorName: 'U1',
      location: centerOfTile(0, 0),
      privacy: 'public',
      createdAt: backend.nowMs,
      expiresAt: null,
    });
    backend.upsertPublicNote({
      id: 'neighbor',
      content: 'Neighbor',
      authorId: 'u1',
      authorName: 'U1',
      location: centerOfTile(1, 0),
      privacy: 'public',
      createdAt: backend.nowMs,
      expiresAt: null,
    });

    // Inject mutation mid-fetch on center cell to trigger race_during_initial_load
    backend.fetchPageHooks.set(baseTile.cellKey, () => {
      backend.upsertPublicNote({
        id: 'race_note',
        content: 'Added mid fetch',
        authorId: 'u1',
        authorName: 'U1',
        location: centerOfTile(0, 0),
        privacy: 'public',
        createdAt: backend.nowMs + 10,
        expiresAt: null,
      });
    });

    const snap = await store.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();
    expect(snap.notes.some((n) => n.id === 'race_note')).toBe(true);
    expect(store.getMetricsSnapshot().recoveryReasons.race_during_initial_load).toBe(1);

    // Move away, prune change feed beyond cached revision -> trigger cursor_too_old on revisit
    await store.setMapViewport(boundsAroundTile(15, 0), 15);
    await flushMicrotasks();
    for (let i = 0; i < 5; i++) {
      backend.upsertPublicNote({
        id: `bulk_${i}`,
        content: `Bulk ${i}`,
        authorId: 'u1',
        authorName: 'U1',
        location: centerOfTile(0, 0),
        privacy: 'public',
        createdAt: backend.nowMs + 100 + i,
        expiresAt: null,
      });
    }
    const centerBucket = backend.cells.get(baseTile.cellKey)!;
    backend.truncateOldChanges(baseTile.cellKey, centerBucket.meta.revision + 1);

    await store.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();
    const m = store.getMetricsSnapshot();
    expect(m.recoveryReasons.cursor_too_old).toBe(1);
    expect(store.getScopeSnapshot('map').notes.some((n) => n.id === 'neighbor')).toBe(true);
  });

  it('handles offline eviction, failed cell retry, StrictMode coalescing, permission denial, and auth epoch reset', async () => {
    const loc = centerOfTile(0, 0);
    backend.upsertPublicNote({
      id: 'long_note',
      content: 'A'.repeat(400),
      authorId: 'u1',
      authorName: 'U1',
      location: loc,
      privacy: 'public',
      createdAt: backend.nowMs,
      expiresAt: null,
    });

    // StrictMode simultaneous calls coalesce
    const [r1, r2] = await Promise.all([
      store.setMapViewport(boundsAroundTile(0, 0), 15),
      store.setMapViewport(boundsAroundTile(0, 0), 15),
    ]);
    await flushMicrotasks();
    expect(r1.notes).toHaveLength(1);
    expect(r2.notes).toHaveLength(1);
    expect(store.getMetricsSnapshot().pinPayloadsTransferred).toBe(1);

    // Pin should have truncated excerpt initially, then hydrate lazily on click
    const partial = store.getScopeSnapshot('map').notes[0];
    expect(partial.isPartialBody).toBe(true);
    const full = await store.ensureNoteDetail('long_note');
    expect(full?.isPartialBody).toBe(false);
    expect(full?.content).toHaveLength(400);
    expect((await store.ensureNoteDetail('long_note'))?.content).toBe(full?.content);
    expect(store.getMetricsSnapshot().detailPayloadsTransferred).toBe(1);

    // Offline evicts cached restricted/private notes in detailCache cleanly & online reconciles
    store.setIdentity('u1', false);
    backend.upsertPublicNote({
      id: 'private_secret',
      content: 'Owner private secret',
      authorId: 'u1',
      authorName: 'U1',
      location: loc,
      privacy: 'private',
      createdAt: backend.nowMs,
      expiresAt: null,
    });
    await store.ensureNoteDetail('private_secret');
    store.handleOffline();
    expect(store.getMetricsSnapshot().evictedUnverifiedRestrictedCount).toBeGreaterThanOrEqual(1);
    expect(store.getScopeSnapshot('map').offline).toBe(true);
    await store.handleOnline();
    expect(store.getScopeSnapshot('map').offline).toBe(false);
    // Restore default anonymous session & seed a far failed cell check next
    store.setIdentity(null, false);

    // Failed cell can be retried cleanly
    const failTile = latLngToTile(centerOfTile(10, 0), FIXED_SPATIAL_ZOOM).cellKey;
    backend.failingMetaCells.add(failTile);
    const failedSnap = await store.setMapViewport(boundsAroundTile(10, 0), 15);
    await flushMicrotasks();
    expect(failedSnap.failedCells).toBeGreaterThanOrEqual(1);

    backend.failingMetaCells.delete(failTile);
    const retriedSnap = await store.retryScope('map');
    await flushMicrotasks();
    expect(retriedSnap.failedCells).toBe(0);

    // Identity change wipes cached state cleanly
    store.setIdentity('user-2', false);
    expect(store.getAllCachedCellKeys()).toHaveLength(0);
    expect(store.getMetricsSnapshot().activeListeners).toBe(0);
  });

  it('suspends spatial listeners until the import finishes and restores each once', async () => {
    await store.setRadiusTarget('ar', centerOfTile(0, 0), 100);
    const count = store.getMetricsSnapshot().activeListeners;
    expect(count).toBeGreaterThan(0);
    store.suspendForImport(true);
    await store.handleVisibilityResume();
    expect(store.getMetricsSnapshot().activeListeners).toBe(0);
    store.suspendForImport(false);
    store.suspendForImport(false);
    expect(store.getMetricsSnapshot().activeListeners).toBe(count);
  });

  it('reattaches a failed listener only when the tab resumes', async () => {
    await store.setRadiusTarget('ar', centerOfTile(0, 0), 100);
    await flushMicrotasks();
    const count = store.getMetricsSnapshot().activeListeners;
    const error = [...backend.errorListeners.values()][0].values().next().value;
    expect(error).toBeDefined();
    error?.(new Error('subscription ended'));
    expect(store.getMetricsSnapshot().activeListeners).toBe(count - 1);
    await store.handleVisibilityResume();
    expect(store.getMetricsSnapshot().activeListeners).toBe(count);
  });

  it('restores a stationary view after role resolution without reusing the previous cache', async () => {
    await store.setRadiusTarget('nearby', centerOfTile(0, 0), 100);
    const count = store.getMetricsSnapshot().activeListeners;
    expect(store.setIdentity('member', false)).toBe(true);
    expect(store.getMetricsSnapshot().activeListeners).toBe(0);
    await store.resumeScopes();
    expect(store.getMetricsSnapshot().activeListeners).toBe(count);
    expect(store.setIdentity('member', false)).toBe(false);
    expect(store.setIdentity('member', true)).toBe(true);
    await store.resumeScopes();
    expect(store.getMetricsSnapshot().activeListeners).toBe(count);
  });

  it('releases unused radius listeners when leaving Nearby and AR', async () => {
    await store.setRadiusTarget('nearby', centerOfTile(0, 0), 100);
    await store.setRadiusTarget('ar', centerOfTile(0, 0), 100);
    await store.setRadiusTarget('nearby', null, 0);
    expect(store.getMetricsSnapshot().activeListeners).toBeGreaterThan(0);
    await store.setRadiusTarget('ar', null, 100);
    expect(store.getMetricsSnapshot().activeListeners).toBe(0);
  });

  it('shares pending requests and caches empty areas, retries errors without fetching pins', async () => {
    const adapter = backend.createAdapter();
    const fetch = vi.spyOn(adapter, 'fetchClusterCells');
    const pins = vi.spyOn(adapter, 'fetchCellPinsPage');
    const session = new SpatialSessionStore({ adapter, getAlignedNowMs: () => backend.nowMs });
    const load = () => session.setMapViewport(boundsAroundTile(0, 0), 8);
    await Promise.all([load(), load()]);
    await load();
    expect(fetch).toHaveBeenCalledTimes(1);
    backend.nowMs += 120000;
    fetch.mockRejectedValueOnce(new Error('server error'));
    expect((await load()).failedCells).toBe(1);
    expect((await session.retryScope('map')).failedCells).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(pins).not.toHaveBeenCalled();
    session.destroy();
  });

  it('prunes expired notes automatically on stationary timer and supports dense cell pagination & coarse clusters', async () => {
    const pagedStore = new SpatialSessionStore({
      adapter: backend.createAdapter(),
      getAlignedNowMs: () => backend.nowMs,
      maxPagesPerCell: 1,
    });
    backend.cellPageSizeOverride = 2;
    const loc = centerOfTile(0, 0);
    for (let i = 0; i < 4; i++) {
      backend.upsertPublicNote({
        id: `dense_${i}`,
        content: `Dense ${i}`,
        authorId: 'u1',
        authorName: 'U1',
        location: loc,
        privacy: 'public',
        createdAt: backend.nowMs + i,
        expiresAt: i === 0 ? backend.nowMs + 300_000 : null,
      });
    }

    const page1 = await pagedStore.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();
    expect(page1.isPartial).toBe(true);
    expect(page1.notes).toHaveLength(2);

    const page2 = await pagedStore.loadMoreForScope('map');
    expect(page2.notes.length).toBe(4);
    expect(page2.isPartial).toBe(false);

    // Advance clock past expiresAt of dense_0 while user stays stationary
    backend.nowMs += 300_000;
    vi.advanceTimersByTime(300_000);
    expect(pagedStore.getScopeSnapshot('map').notes.some((n) => n.id === 'dense_0')).toBe(false);

    // Coarse cluster view at wide zoom
    const z8 = latLngToTile(loc, 8);
    backend.seedClusterCell({
      cellKey: z8.cellKey,
      z: 8,
      x: z8.x,
      y: z8.y,
      count: 42,
      latSum: loc.lat * 42,
      lngSum: loc.lng * 42,
      centroid: loc,
      bounds: tileToBounds(z8.x, z8.y, 8),
    });
    const clusterSnap = await pagedStore.setMapViewport(tileToBounds(z8.x, z8.y, 8), 8);
    expect(clusterSnap.mode).toBe('clusters');
    expect(clusterSnap.clusterCells).toHaveLength(1);
    expect(clusterSnap.clusterCells[0].count).toBe(42);
    pagedStore.destroy();
  });

  it('evicts stale note projection if lazy detail fetch returns restricted or permission denied', async () => {
    backend.upsertPublicNote({
      id: 'will_revoke',
      content: 'B'.repeat(300),
      authorId: 'u1',
      authorName: 'U1',
      location: centerOfTile(0, 0),
      privacy: 'public',
      createdAt: backend.nowMs,
      expiresAt: null,
    });
    await store.setMapViewport(boundsAroundTile(0, 0), 15);
    await flushMicrotasks();
    expect(store.getCachedNote('will_revoke')).toBeDefined();

    backend.failFullNoteIds.add('will_revoke');
    const detail = await store.ensureNoteDetail('will_revoke');
    expect(detail).toBeNull();
    expect(store.getCachedNote('will_revoke')).toBeUndefined();
  });
});
