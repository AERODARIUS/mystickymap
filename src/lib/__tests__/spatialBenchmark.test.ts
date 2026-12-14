import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import { FIXED_SPATIAL_ZOOM, latLngToTile, tileToBounds } from '../spatialGrid';
import { SpatialSessionStore, type SpatialDataAdapter } from '../spatialStore';
import type { SpatialCellMetaDoc, SpatialPinDoc } from '../spatialTypes';

/**
 * Reproducible local synthetic benchmark modeled around lat -34.905, lng -56.186
 * (5,724 active pins across the Montevideo-to-coastal corridor in z15 cells).
 * Note: This synthetic fixture lives entirely in local test memory and does NOT
 * reflect production Firestore billing, quota, or composite index scans.
 */
describe('Spatial loading benchmark (5,724-pin local synthetic fixture)', () => {
  const TOTAL_FIXTURE_PINS = 5724;
  const ANCHOR = { lat: -34.905, lng: -56.186 };

  it('slashes transferred payloads across A -> B -> A corridor trips and achieves zero return retransfers', async () => {
    const startTile = latLngToTile(ANCHOR, FIXED_SPATIAL_ZOOM);
    const cellPins = new Map<string, Array<{ id: string; data: SpatialPinDoc }>>();
    const cellMeta = new Map<string, SpatialCellMetaDoc>();
    const fullNoteBytesById = new Map<string, number>();

    // Distribute 5,724 active pins deterministically across a 12x9 grid (108 z15 cells -> 53 pins/cell avg)
    for (let i = 0; i < TOTAL_FIXTURE_PINS; i++) {
      const col = i % 12;
      const row = (Math.floor(i / 12) % 9) - 4;
      const tx = startTile.x + col;
      const ty = startTile.y + row;
      const cellKey = `z15_${tx}_${ty}`;
      const b = tileToBounds(tx, ty, FIXED_SPATIAL_ZOOM);
      const loc = {
        lat: (b.north + b.south) / 2,
        lng: (b.west + b.east) / 2,
      };
      const id = `fixture_pin_${i}`;
      const longMarkdown = `# Venue #${i}\nDetailed merchant benefit notes for corridor location ${i}. `.repeat(6);
      fullNoteBytesById.set(id, longMarkdown.length + 320);

      const pinDoc: SpatialPinDoc = {
        noteId: id,
        cellKey,
        location: loc,
        authorId: 'importer',
        authorName: 'Directory',
        type: 'text',
        excerpt: `${longMarkdown.slice(0, 239)}…`,
        contentTruncated: true,
        privacy: 'public',
        moderationState: 'visible',
        contentFormat: 'markdown',
        createdAt: Timestamp.fromMillis(1_700_000_000_000 + i),
        expiresAt: null,
        revision: 1,
      };

      if (!cellPins.has(cellKey)) cellPins.set(cellKey, []);
      cellPins.get(cellKey)!.push({ id, data: pinDoc });
    }

    for (const [key, list] of cellPins.entries()) {
      const [, xs, ys] = key.match(/^z15_(\d+)_(\d+)$/)!;
      cellMeta.set(key, {
        cellKey: key,
        z: 15,
        x: Number(xs),
        y: Number(ys),
        revision: 1,
        minChangeSeq: 1,
        activeCount: list.length,
        updatedAt: Timestamp.fromMillis(1_700_000_000_000),
      });
    }

    const adapter: SpatialDataAdapter = {
      getCellMeta: async (cellKey) => cellMeta.get(cellKey) ?? null,
      subscribeCellMeta: (cellKey, onMeta) => {
        queueMicrotask(() => onMeta(cellMeta.get(cellKey) ?? null));
        return () => {};
      },
      fetchCellPinsPage: async (cellKey, options) => {
        const list = cellPins.get(cellKey) ?? [];
        const offset = typeof options.cursor === 'number' ? options.cursor : 0;
        const slice = list.slice(offset, offset + options.pageSize);
        const nextOffset = offset + slice.length;
        return {
          pins: slice,
          hasMore: nextOffset < list.length,
          lastCursor: nextOffset < list.length ? nextOffset : undefined,
        };
      },
      fetchCellChanges: async () => [],
      fetchPinDocsByIds: async () => [],
      fetchClusterCells: async () => [],
      fetchFullNoteById: async () => null,
    };

    const store = new SpatialSessionStore({
      adapter,
      getAlignedNowMs: () => 1_700_000_000_000,
    });

    const viewportBoundsAtCol = (colOffset: number) => {
      const b = tileToBounds(startTile.x + colOffset, startTile.y, FIXED_SPATIAL_ZOOM);
      return {
        north: b.north - 0.0005,
        south: b.south + 0.0005,
        east: b.east - 0.0005,
        west: b.west + 0.0005,
      };
    };

    // Baseline legacy global subscription: cold load + 1 return view remount downloads all 5,724 full docs twice
    const singleFullPayloadBytes = Array.from(fullNoteBytesById.values()).reduce((s, n) => s + n, 0);
    const legacyBefore = {
      initialNotesTransferred: TOTAL_FIXTURE_PINS,
      returnTripNotesTransferred: TOTAL_FIXTURE_PINS,
      totalNotesTransferred: TOTAL_FIXTURE_PINS * 2,
      estimatedBytes: singleFullPayloadBytes * 2,
    };

    // Spatial After: Start at col 1 (A), pan east col 2 -> 6 (B), return west col 5 -> 1 (A)
    await store.setMapViewport(viewportBoundsAtCol(1), 15);
    const afterInitialA = store.getMetricsSnapshot();

    for (let c = 2; c <= 6; c++) {
      await store.setMapViewport(viewportBoundsAtCol(c), 15);
    }
    const afterExploreToB = store.getMetricsSnapshot();

    // Return leg (B -> A): measure zero pin downloads
    const beforeReturnSnap = store.getMetricsSnapshot();
    for (let c = 5; c >= 1; c--) {
      await store.setMapViewport(viewportBoundsAtCol(c), 15);
    }
    const afterReturnToA = store.getMetricsSnapshot();

    const returnPinPayloads =
      afterReturnToA.pinPayloadsTransferred - beforeReturnSnap.pinPayloadsTransferred;
    const returnDetailPayloads =
      afterReturnToA.detailPayloadsTransferred - beforeReturnSnap.detailPayloadsTransferred;

    console.info(
      '[Benchmark: Synthetic 5,724-pin fixture | local memory only]',
      JSON.stringify({
        legacyBefore,
        spatialAfter: {
          coldInitialA_pins: afterInitialA.pinPayloadsTransferred,
          exploreToB_totalPins: afterExploreToB.pinPayloadsTransferred,
          returnTripBtoA_pins: returnPinPayloads,
          returnTripBtoA_details: returnDetailPayloads,
          revisionChecks: afterReturnToA.revisionChecks,
          cacheHits: afterReturnToA.cacheHits,
          totalRequests: afterReturnToA.requests,
          estimatedBytes: afterReturnToA.estimatedBytes,
          activeListeners: afterReturnToA.activeListeners,
        },
      })
    );

    expect(afterInitialA.pinPayloadsTransferred).toBeLessThan(700);
    expect(afterExploreToB.pinPayloadsTransferred).toBeLessThan(1600);
    expect(returnPinPayloads).toBe(0);
    expect(returnDetailPayloads).toBe(0);
    expect(afterReturnToA.estimatedBytes).toBeLessThan(legacyBefore.estimatedBytes * 0.25);

    store.destroy();
  });
});
