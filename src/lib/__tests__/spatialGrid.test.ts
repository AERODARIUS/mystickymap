import { describe, expect, it } from 'vitest';
import {
  applyViewportCellHysteresis,
  clampMercatorLatitude,
  COARSE_CLUSTER_ZOOM_CITY,
  COARSE_CLUSTER_ZOOM_REGIONAL,
  FIXED_SPATIAL_ZOOM,
  formatCellKey,
  getCanonicalCellKey,
  getCellsForRadius,
  getCellsForViewport,
  getCoarseClusterCellsForViewport,
  isValidCoordinate,
  latLngToTile,
  MAX_MERCATOR_LAT,
  normalizeLongitude,
  parseCellKey,
  selectCoarseClusterZoom,
  shouldUseCoarseClusters,
  SPATIAL_PIN_MIN_ZOOM,
  tileDistanceToPointMeters,
  tileToBounds,
} from '../spatialGrid';

describe('spatialGrid', () => {
  it('validates coordinates and handles invalid inputs safely', () => {
    expect(isValidCoordinate({ lat: -34.905, lng: -56.186 })).toBe(true);
    expect(isValidCoordinate({ lat: 90, lng: 180 })).toBe(true);
    expect(isValidCoordinate({ lat: -90, lng: -180 })).toBe(true);

    expect(isValidCoordinate(null)).toBe(false);
    expect(isValidCoordinate({ lat: NaN, lng: 0 })).toBe(false);
    expect(isValidCoordinate({ lat: 0, lng: Infinity })).toBe(false);
    expect(isValidCoordinate({ lat: 90.001, lng: 0 })).toBe(false);
    expect(isValidCoordinate({ lat: 0, lng: -180.001 })).toBe(false);

    expect(() => latLngToTile({ lat: NaN, lng: 0 })).toThrow(RangeError);
    expect(() => normalizeLongitude(Infinity)).toThrow(RangeError);
    expect(() => clampMercatorLatitude(NaN)).toThrow(RangeError);
  });

  it('normalizes antimeridian longitudes and clamps Mercator latitudes', () => {
    expect(normalizeLongitude(-180)).toBe(-180);
    expect(normalizeLongitude(180)).toBe(-180);
    expect(normalizeLongitude(0)).toBe(0);
    expect(normalizeLongitude(360)).toBe(0);

    // +180 wraps canonically to -180 (western tile x = 0)
    const eastEdge = latLngToTile({ lat: 0, lng: 180 }, FIXED_SPATIAL_ZOOM);
    const westEdge = latLngToTile({ lat: 0, lng: -180 }, FIXED_SPATIAL_ZOOM);
    expect(eastEdge).toEqual(westEdge);
    expect(westEdge.x).toBe(0);

    expect(clampMercatorLatitude(90)).toBe(MAX_MERCATOR_LAT);
    expect(clampMercatorLatitude(-90)).toBe(-MAX_MERCATOR_LAT);

    const northPole = latLngToTile({ lat: 90, lng: 0 }, FIXED_SPATIAL_ZOOM);
    const southPole = latLngToTile({ lat: -90, lng: 0 }, FIXED_SPATIAL_ZOOM);
    expect(northPole.y).toBe(0);
    expect(southPole.y).toBe((1 << FIXED_SPATIAL_ZOOM) - 1);
  });

  it('gives shared tile boundaries a single canonical owner', () => {
    const center = latLngToTile({ lat: -34.905, lng: -56.186 }, FIXED_SPATIAL_ZOOM);
    const bounds = tileToBounds(center.x, center.y, FIXED_SPATIAL_ZOOM);

    // North-west corner belongs to this cell
    const nwOwner = latLngToTile({ lat: bounds.north, lng: bounds.west }, FIXED_SPATIAL_ZOOM);
    expect(nwOwner.cellKey).toBe(center.cellKey);

    // South-east boundary belongs strictly to neighbor cell (or just inside vs exact edge)
    const southNeighbor = latLngToTile({ lat: bounds.south, lng: bounds.west }, FIXED_SPATIAL_ZOOM);
    const eastNeighbor = latLngToTile({ lat: bounds.north, lng: bounds.east }, FIXED_SPATIAL_ZOOM);
    expect(southNeighbor.y).toBe(center.y + 1);
    expect(eastNeighbor.x).toBe(center.x + 1);
    expect(getCanonicalCellKey({ lat: -34.905, lng: -56.186 })).toBe(center.cellKey);
  });

  it('parses and formats cell keys strictly', () => {
    const key = formatCellKey(15, 11268, 19773);
    expect(key).toBe('z15_11268_19773');
    expect(parseCellKey(key)).toEqual({ z: 15, x: 11268, y: 19773, cellKey: key });
    expect(parseCellKey('invalid')).toBeNull();
    expect(parseCellKey('z15_99999_0')).toBeNull();
    expect(parseCellKey('z25_0_0')).toBeNull();
  });

  it('returns visible plus 3x3 prefetch coverage for street-level viewport and supports antimeridian wrap', () => {
    const tile = latLngToTile({ lat: -34.905, lng: -56.186 }, FIXED_SPATIAL_ZOOM);
    const bounds = tileToBounds(tile.x, tile.y, FIXED_SPATIAL_ZOOM);
    // Tiny viewport strictly inside a single z15 tile should include at least 3x3 neighborhood
    const inset = {
      north: bounds.north - 0.0005,
      south: bounds.south + 0.0005,
      east: bounds.east - 0.0005,
      west: bounds.west + 0.0005,
    };
    const res = getCellsForViewport(inset);
    expect(res.centerTile.cellKey).toBe(tile.cellKey);
    expect(res.visibleCells.map((c) => c.cellKey)).toEqual([tile.cellKey]);
    expect(res.allCells).toHaveLength(9);
    expect(res.exceededMaxCells).toBe(false);

    // Antimeridian crossing viewport (west > east)
    const datelineRes = getCellsForViewport({
      north: 0.01,
      south: -0.01,
      west: 179.99,
      east: -179.99,
    });
    const xs = new Set(datelineRes.visibleCells.map((c) => c.x));
    expect(xs.has((1 << FIXED_SPATIAL_ZOOM) - 1)).toBe(true);
    expect(xs.has(0)).toBe(true);
  });

  it('applies edge hysteresis on small pans and drops old cells on long jumps', () => {
    const origin = { lat: -34.905, lng: -56.186 };
    const startTile = latLngToTile(origin, FIXED_SPATIAL_ZOOM);
    const startBounds = tileToBounds(startTile.x, startTile.y, FIXED_SPATIAL_ZOOM);
    const initial = getCellsForViewport(startBounds);
    const prevSet = new Set(initial.allCells.map((c) => c.cellKey));

    // Slight pan east 1 tile: borderline west column inside hysteresis margin stays retained
    const east1Bounds = tileToBounds(startTile.x + 1, startTile.y, FIXED_SPATIAL_ZOOM);
    const east1Sel = getCellsForViewport(east1Bounds);
    const panResult = applyViewportCellHysteresis(startTile, prevSet, east1Bounds, east1Sel);
    expect(panResult.isLongJump).toBe(false);
    expect(panResult.targetCells.length).toBeGreaterThanOrEqual(east1Sel.allCells.length);

    // Long jump >= 6 tiles away: drops old active cells immediately
    const farBounds = tileToBounds(startTile.x + 12, startTile.y, FIXED_SPATIAL_ZOOM);
    const farSel = getCellsForViewport(farBounds);
    const jumpResult = applyViewportCellHysteresis(startTile, prevSet, farBounds, farSel);
    expect(jumpResult.isLongJump).toBe(true);
    expect(jumpResult.targetCells.map((c) => c.cellKey)).toEqual(
      farSel.allCells.map((c) => c.cellKey)
    );
  });

  it('orders radius cells closest-first and enforces budget truncation', () => {
    const center = { lat: -34.905, lng: -56.186 };
    const centerTile = latLngToTile(center, FIXED_SPATIAL_ZOOM);

    const arCoverage = getCellsForRadius(center, 100);
    expect(arCoverage.cells[0].cellKey).toBe(centerTile.cellKey);
    expect(arCoverage.truncated).toBe(false);
    expect(arCoverage.cells.length).toBeLessThanOrEqual(9);

    const nearbyCoverage = getCellsForRadius(center, 10_000, { maxCells: 64 });
    expect(nearbyCoverage.truncated).toBe(true);
    expect(nearbyCoverage.cells).toHaveLength(64);
    for (let i = 1; i < nearbyCoverage.cells.length; i++) {
      const prevD = tileDistanceToPointMeters(center, nearbyCoverage.cells[i - 1].x, nearbyCoverage.cells[i - 1].y);
      const curD = tileDistanceToPointMeters(center, nearbyCoverage.cells[i].x, nearbyCoverage.cells[i].y);
      expect(curD).toBeGreaterThanOrEqual(prevD - 0.51);
    }
  });

  it('transitions cleanly between regional z8, city z11, and fine z15 cells', () => {
    expect(shouldUseCoarseClusters(SPATIAL_PIN_MIN_ZOOM - 1, 4)).toBe(true);
    expect(shouldUseCoarseClusters(13, 120, 49)).toBe(true);
    expect(shouldUseCoarseClusters(15, 9, 49)).toBe(false);

    expect(selectCoarseClusterZoom(7)).toBe(COARSE_CLUSTER_ZOOM_REGIONAL);
    expect(selectCoarseClusterZoom(11)).toBe(COARSE_CLUSTER_ZOOM_CITY);

    const regional = getCoarseClusterCellsForViewport(
      { north: -34.5, south: -35.2, east: -55.8, west: -56.5 },
      8
    );
    expect(regional.coarseZoom).toBe(COARSE_CLUSTER_ZOOM_REGIONAL);
    expect(regional.cells.length).toBeGreaterThan(0);
  });
});
