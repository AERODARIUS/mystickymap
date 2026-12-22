import { expect, it } from 'vitest';
import { areaMarkers, filterAreas } from '../areaMarkers';
import { createDefaultNearbyFilters } from '../noteFilters';
import { getCoarseClusterCellsForViewport, latLngToTile, tileToBounds } from '../spatialGrid';
import { applyAreaDelta, areaFacet } from '../../../functions/src/areaCounts';

const point = { lat: -34.9, lng: -56.2 };
const key = latLngToTile(point, 11).cellKey;
const first = { ...point, facet: areaFacet({ group: 'Events', language: 'es' }) };
const second = { ...point, lat: -34.91, facet: areaFacet({ type: 'audio' }) };
const initial = applyAreaDelta(key, null, null, first, null)!;
const both = applyAreaDelta(key, initial, null, second, null)!;
const cell = { ...both, updatedAt: undefined };

it('covers the world without duplicate tiles or dropping the eastern hemisphere', () => {
  const result = getCoarseClusterCellsForViewport({ north: 89, south: -89, east: 180, west: -180 }, 11);
  expect(result.truncated).toBe(false);
  expect(new Set(result.cells.map(c => c.cellKey)).size).toBe(16);
  expect(result.coarseZoom).toBe(2);
});

it('merges badges at the date line and splits them at higher zoom without changing totals', () => {
  const cells = [179, -179].map((lng, i) => ({
    ...cell, cellKey: String(i), centroid: { lat: 0, lng },
  }));
  const merged = areaMarkers(cells, 3);
  expect(merged).toHaveLength(1);
  expect(merged[0].count).toBe(4);
  expect(Math.abs(merged[0].centroid.lng)).toBe(180);
  expect(areaMarkers(cells, 9)).toHaveLength(2);
  expect(cells[0].count).toBe(2);
});

it('filters counts and centers, signals unsupported filters, and removes empty areas', () => {
  const filters = createDefaultNearbyFilters();
  filters.languages = ['es'];
  const filtered = filterAreas([cell], filters, g => g === 'Events');
  expect(filtered.cells[0].count).toBe(1);
  expect(filtered.cells[0].centroid).toEqual(point);
  expect(filterAreas([cell], filters, () => false).cells).toEqual([]);
  filters.colors = ['blue'];
  expect(filterAreas([cell], filters, () => true).unfiltered).toBe(true);
  expect(applyAreaDelta(key, initial, first, null, null)).toBeNull();
  expect(tileToBounds(cell.x, cell.y, cell.z)).toEqual(cell.bounds);
});

it('falls back to unfiltered badges if a cluster has a malformed facet', () => {
  const broken = { ...cell, buckets: [{ ...cell.buckets[0], count: cell.count, facet: 'invalid' }] };
  expect(filterAreas([broken], createDefaultNearbyFilters(), () => false))
    .toEqual({ cells: [broken], unfiltered: true });
});
