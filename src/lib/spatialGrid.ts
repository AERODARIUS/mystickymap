import type { LatLng, TileBounds, TileCoord } from './spatialTypes';

export const FIXED_SPATIAL_ZOOM = 15;
export const COARSE_CLUSTER_ZOOM_REGIONAL = 8;
export const COARSE_CLUSTER_ZOOM_CITY = 11;
export const SPATIAL_PIN_MIN_ZOOM = 14;
const AREA_LEVELS = [2, 5, COARSE_CLUSTER_ZOOM_REGIONAL, COARSE_CLUSTER_ZOOM_CITY, 13];

export const MAX_MERCATOR_LAT = 85.05112878;
export const DEFAULT_VIEWPORT_CELL_LIMIT = 49;
export const DEFAULT_NEARBY_CELL_LIMIT = 225;
export const DEFAULT_COARSE_CELL_LIMIT = 64;
export const DEFAULT_HYSTERESIS_RATIO = 0.12;
export const DEFAULT_LONG_JUMP_TILE_DISTANCE = 6;

const EARTH_RADIUS_METERS = 6371e3;

export function isValidCoordinate(location: unknown): location is LatLng {
  if (!location || typeof location !== 'object') return false;
  const candidate = location as { lat?: unknown; lng?: unknown };
  return (
    typeof candidate.lat === 'number' &&
    typeof candidate.lng === 'number' &&
    Number.isFinite(candidate.lat) &&
    Number.isFinite(candidate.lng) &&
    candidate.lat >= -90 &&
    candidate.lat <= 90 &&
    candidate.lng >= -180 &&
    candidate.lng <= 180
  );
}

/**
 * Wraps longitude into the canonical half-open interval [-180, 180).
 * +180 wraps canonically to -180 so the western boundary owns it cleanly.
 */
export function normalizeLongitude(lng: number): number {
  if (!Number.isFinite(lng)) {
    throw new RangeError(`Invalid longitude: ${lng}`);
  }
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

/**
 * Clamps latitude to the Web Mercator projection domain [-85.05112878, +85.05112878].
 */
export function clampMercatorLatitude(lat: number): number {
  if (!Number.isFinite(lat)) {
    throw new RangeError(`Invalid latitude: ${lat}`);
  }
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

export function formatCellKey(z: number, x: number, y: number): string {
  return `z${z}_${x}_${y}`;
}

export function parseCellKey(cellKey: string): TileCoord | null {
  const match = /^z(\d+)_(\d+)_(\d+)$/.exec(cellKey);
  if (!match) return null;
  const z = Number(match[1]);
  const x = Number(match[2]);
  const y = Number(match[3]);
  const n = 1 << z;
  if (!Number.isInteger(z) || z < 0 || z > 22) return null;
  if (!Number.isInteger(x) || x < 0 || x >= n) return null;
  if (!Number.isInteger(y) || y < 0 || y >= n) return null;
  return { z, x, y, cellKey };
}

/**
 * Maps a validated WGS84 coordinate to its canonical Web Mercator tile using floor() ownership
 * on the northern/western boundary (so shared seams have exactly one owner).
 */
export function latLngToTile(
  location: LatLng,
  zoom: number = FIXED_SPATIAL_ZOOM
): TileCoord {
  if (!isValidCoordinate(location)) {
    throw new RangeError(
      `Invalid coordinate for spatial tiling: lat=${String((location as LatLng)?.lat)}, lng=${String((location as LatLng)?.lng)}`
    );
  }
  const n = Math.pow(2, zoom);
  const lng = normalizeLongitude(location.lng);
  const lat = clampMercatorLatitude(location.lat);
  const latRad = (lat * Math.PI) / 180;

  let x = Math.floor(((lng + 180) / 360) * n);
  if (x < 0) x = 0;
  if (x >= n) x = n - 1;

  const mercN = Math.log(Math.tan(Math.PI / 4 + latRad / 2));
  let y = Math.floor(((1 - mercN / Math.PI) / 2) * n);
  if (y < 0) y = 0;
  if (y >= n) y = n - 1;

  return {
    z: zoom,
    x,
    y,
    cellKey: formatCellKey(zoom, x, y),
  };
}

export function getCanonicalCellKey(
  location: LatLng,
  zoom: number = FIXED_SPATIAL_ZOOM
): string {
  return latLngToTile(location, zoom).cellKey;
}

export function tileToBounds(
  x: number,
  y: number,
  zoom: number = FIXED_SPATIAL_ZOOM
): TileBounds {
  const n = Math.pow(2, zoom);
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;

  const tileYToLat = (ty: number) => {
    const merc = Math.PI - (2 * Math.PI * ty) / n;
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(merc) - Math.exp(-merc)));
  };

  const north = tileYToLat(y);
  const south = tileYToLat(y + 1);

  return { north, south, east, west };
}

export function tileDistanceToPointMeters(
  point: LatLng,
  x: number,
  y: number,
  zoom: number = FIXED_SPATIAL_ZOOM
): number {
  const bounds = tileToBounds(x, y, zoom);
  const clampedLat = Math.max(bounds.south, Math.min(bounds.north, point.lat));
  const clampedLng =
    bounds.west <= bounds.east
      ? Math.max(bounds.west, Math.min(bounds.east, point.lng))
      : point.lng >= bounds.west || point.lng <= bounds.east
        ? point.lng
        : Math.abs(point.lng - bounds.west) < Math.abs(point.lng - bounds.east)
          ? bounds.west
          : bounds.east;

  const phi1 = (point.lat * Math.PI) / 180;
  const phi2 = (clampedLat * Math.PI) / 180;
  const dPhi = ((clampedLat - point.lat) * Math.PI) / 180;
  const dLambda = ((clampedLng - point.lng) * Math.PI) / 180;

  const a =
    Math.sin(dPhi / 2) * Math.sin(dPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) * Math.sin(dLambda / 2);
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface ViewportCellsResult {
  visibleCells: TileCoord[];
  prefetchCells: TileCoord[];
  allCells: TileCoord[];
  centerTile: TileCoord;
  exceededMaxCells: boolean;
  estimatedVisibleCount: number;
}

function getBoundsCenter(bounds: TileBounds): LatLng {
  const lat = Math.max(-90, Math.min(90, (bounds.north + bounds.south) / 2));
  if (bounds.west <= bounds.east) {
    return { lat, lng: (bounds.west + bounds.east) / 2 };
  }
  const span = 360 - (bounds.west - bounds.east);
  return { lat, lng: normalizeLongitude(bounds.west + span / 2) };
}

function expandLatLngBounds(bounds: TileBounds, bufferRatio: number): TileBounds {
  const latSpan = Math.max(0.0002, Math.abs(bounds.north - bounds.south));
  const lngSpan =
    bounds.west <= bounds.east
      ? Math.max(0.0002, bounds.east - bounds.west)
      : Math.max(0.0002, 360 - (bounds.west - bounds.east));

  const north = Math.min(MAX_MERCATOR_LAT, bounds.north + latSpan * bufferRatio);
  const south = Math.max(-MAX_MERCATOR_LAT, bounds.south - latSpan * bufferRatio);

  if (lngSpan * (1 + bufferRatio * 2) >= 359.5) {
    return { north, south, west: -180, east: 179.999999 };
  }

  return {
    north,
    south,
    west: normalizeLongitude(bounds.west - lngSpan * bufferRatio),
    east: normalizeLongitude(bounds.east + lngSpan * bufferRatio),
  };
}

function enumerateTilesInBounds(
  bounds: TileBounds,
  zoom: number,
  maxTiles: number
): { tiles: TileCoord[]; totalEstimated: number; truncated: boolean } {
  const n = Math.pow(2, zoom);
  const safeNorth = clampMercatorLatitude(Math.max(bounds.north, bounds.south));
  const safeSouth = clampMercatorLatitude(Math.min(bounds.north, bounds.south));
  const safeWest = normalizeLongitude(bounds.west);
  const safeEast = bounds.east === 180 ? 179.99999999 : normalizeLongitude(bounds.east);

  const nw = latLngToTile({ lat: safeNorth, lng: safeWest }, zoom);
  const se = latLngToTile({ lat: safeSouth, lng: safeEast }, zoom);

  const minY = Math.min(nw.y, se.y);
  const maxY = Math.max(nw.y, se.y);
  const yCount = maxY - minY + 1;

  const wraps = safeWest > safeEast;
  const xIndices: number[] = [];
  if (!wraps) {
    for (let x = nw.x; x <= se.x; x++) {
      xIndices.push(x);
    }
  } else {
    for (let x = nw.x; x < n; x++) {
      xIndices.push(x);
    }
    for (let x = 0; x <= se.x; x++) {
      xIndices.push(x);
    }
  }

  const totalEstimated = xIndices.length * yCount;
  const center = getBoundsCenter({ north: safeNorth, south: safeSouth, east: safeEast, west: safeWest });
  const centerTile = latLngToTile(center, zoom);

  const candidates: Array<{ tile: TileCoord; distSq: number }> = [];
  // If totalEstimated is huge, guard loop by scanning a bounded radius around center instead of full globe
  if (totalEstimated > Math.max(maxTiles * 16, 4096)) {
    const radiusSteps = Math.min(n, Math.ceil(Math.sqrt(maxTiles)) + 1);
    for (let dy = -radiusSteps; dy <= radiusSteps; dy++) {
      const y = centerTile.y + dy;
      if (y < minY || y > maxY || y < 0 || y >= n) continue;
      for (let dx = -radiusSteps; dx <= radiusSteps; dx++) {
        const x = ((centerTile.x + dx) % n + n) % n;
        candidates.push({
          tile: { z: zoom, x, y, cellKey: formatCellKey(zoom, x, y) },
          distSq: dx * dx + dy * dy,
        });
      }
    }
  } else {
    for (const y of Array.from({ length: yCount }, (_, i) => minY + i)) {
      for (const x of xIndices) {
        let dx = Math.abs(x - centerTile.x);
        if (dx > n / 2) dx = n - dx;
        const dy = y - centerTile.y;
        candidates.push({
          tile: { z: zoom, x, y, cellKey: formatCellKey(zoom, x, y) },
          distSq: dx * dx + dy * dy,
        });
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.distSq !== b.distSq) return a.distSq - b.distSq;
    if (a.tile.y !== b.tile.y) return a.tile.y - b.tile.y;
    return a.tile.x - b.tile.x;
  });

  const truncated = totalEstimated > maxTiles || candidates.length > maxTiles;
  const tiles = candidates.slice(0, maxTiles).map((c) => c.tile);

  return { tiles, totalEstimated, truncated };
}

/**
 * Computes covered fixed level-15 cells for a viewport bounds rectangle.
 * Ensures full visible coverage plus a 1-ring neighbor prefetch (always starting with center + 8 neighbors
 * for small viewports, and covering larger screens cleanly up to `maxCells`), prioritizing visible tiles first.
 */
export function getCellsForViewport(
  bounds: TileBounds,
  options: {
    zoom?: number;
    maxCells?: number;
    prefetchMarginRatio?: number;
  } = {}
): ViewportCellsResult {
  const tileZoom = options.zoom ?? FIXED_SPATIAL_ZOOM;
  const maxCells = options.maxCells ?? DEFAULT_VIEWPORT_CELL_LIMIT;
  const prefetchRatio = options.prefetchMarginRatio ?? 0.08;
  const n = Math.pow(2, tileZoom);

  const center = getBoundsCenter(bounds);
  const centerTile = latLngToTile(center, tileZoom);

  const visibleRes = enumerateTilesInBounds(bounds, tileZoom, maxCells);
  const visibleMap = new Map<string, TileCoord>();
  for (const t of visibleRes.tiles) {
    visibleMap.set(t.cellKey, t);
  }

  const prefetchCells: TileCoord[] = [];
  if (!visibleRes.truncated && visibleMap.size < maxCells) {
    const padded = expandLatLngBounds(bounds, prefetchRatio);
    const paddedRes = enumerateTilesInBounds(padded, tileZoom, maxCells);

    // Ensure at least the 3x3 neighborhood around centerTile is considered for small viewports
    const neighborCandidates = new Map<string, TileCoord>();
    for (const t of paddedRes.tiles) {
      if (!visibleMap.has(t.cellKey)) {
        neighborCandidates.set(t.cellKey, t);
      }
    }
    for (let dy = -1; dy <= 1; dy++) {
      const y = centerTile.y + dy;
      if (y < 0 || y >= n) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const x = ((centerTile.x + dx) % n + n) % n;
        const key = formatCellKey(tileZoom, x, y);
        if (!visibleMap.has(key) && !neighborCandidates.has(key)) {
          neighborCandidates.set(key, { z: tileZoom, x, y, cellKey: key });
        }
      }
    }

    const remainingSlots = Math.max(0, maxCells - visibleMap.size);
    const sortedNeighbors = Array.from(neighborCandidates.values()).sort((a, b) => {
      let dax = Math.abs(a.x - centerTile.x);
      if (dax > n / 2) dax = n - dax;
      let dbx = Math.abs(b.x - centerTile.x);
      if (dbx > n / 2) dbx = n - dbx;
      const da = dax * dax + (a.y - centerTile.y) * (a.y - centerTile.y);
      const db = dbx * dbx + (b.y - centerTile.y) * (b.y - centerTile.y);
      if (da !== db) return da - db;
      return a.cellKey.localeCompare(b.cellKey);
    });

    prefetchCells.push(...sortedNeighbors.slice(0, remainingSlots));
  }

  const allCells = [...visibleRes.tiles, ...prefetchCells];

  return {
    visibleCells: visibleRes.tiles,
    prefetchCells,
    allCells,
    centerTile,
    exceededMaxCells: visibleRes.truncated,
    estimatedVisibleCount: visibleRes.totalEstimated,
  };
}

/**
 * Computes covered tiles for a circular search radius around `center`, ordered closest-first.
 */
export function getCellsForRadius(
  center: LatLng,
  radiusMeters: number,
  options: {
    zoom?: number;
    maxCells?: number;
  } = {}
): { cells: TileCoord[]; truncated: boolean; totalEstimated: number } {
  if (!isValidCoordinate(center)) {
    throw new RangeError('Invalid center coordinate');
  }
  const tileZoom = options.zoom ?? FIXED_SPATIAL_ZOOM;
  const maxCells = options.maxCells ?? DEFAULT_NEARBY_CELL_LIMIT;
  const clampedRadius = Math.max(1, Math.min(radiusMeters, 50_000));

  const latDelta = (clampedRadius / EARTH_RADIUS_METERS) * (180 / Math.PI);
  const cosLat = Math.max(0.05, Math.cos((center.lat * Math.PI) / 180));
  const lngDelta = latDelta / cosLat;

  const bounds: TileBounds = {
    north: Math.min(MAX_MERCATOR_LAT, center.lat + latDelta),
    south: Math.max(-MAX_MERCATOR_LAT, center.lat - latDelta),
    west: normalizeLongitude(center.lng - lngDelta),
    east: normalizeLongitude(center.lng + lngDelta),
  };

  const enumerated = enumerateTilesInBounds(bounds, tileZoom, Math.max(maxCells * 2, 512));
  const intersecting: Array<{ tile: TileCoord; distanceMeters: number }> = [];

  for (const tile of enumerated.tiles) {
    const dist = tileDistanceToPointMeters(center, tile.x, tile.y, tileZoom);
    if (dist <= clampedRadius + 5) {
      intersecting.push({ tile, distanceMeters: dist });
    }
  }

  intersecting.sort((a, b) => {
    if (Math.abs(a.distanceMeters - b.distanceMeters) > 0.5) {
      return a.distanceMeters - b.distanceMeters;
    }
    return a.tile.cellKey.localeCompare(b.tile.cellKey);
  });

  const truncated = intersecting.length > maxCells || enumerated.truncated;
  return {
    cells: intersecting.slice(0, maxCells).map((item) => item.tile),
    truncated,
    totalEstimated: Math.max(intersecting.length, enumerated.totalEstimated),
  };
}

/**
 * Applies hysteresis to viewport cell selection:
 * - On long jumps (center tile moved >= longJumpTiles away), drops old active cells cleanly without loading intermediates.
 * - On small pans near cell edges, retains previously active tiles that still lie within `hysteresisBoundsRatio`
 *   around the viewport to prevent thrashing while scrolling back and forth across a tile seam.
 */
export function applyViewportCellHysteresis(
  previousCenterTile: TileCoord | null,
  previousCellKeys: ReadonlySet<string>,
  nextBounds: TileBounds,
  nextSelection: ViewportCellsResult,
  options: {
    hysteresisMarginRatio?: number;
    longJumpTiles?: number;
    maxCells?: number;
  } = {}
): {
  targetCells: TileCoord[];
  isLongJump: boolean;
} {
  const n = Math.pow(2, nextSelection.centerTile.z);
  const longJumpTiles = options.longJumpTiles ?? DEFAULT_LONG_JUMP_TILE_DISTANCE;
  const maxCells = options.maxCells ?? DEFAULT_VIEWPORT_CELL_LIMIT;
  const hysteresisRatio = options.hysteresisMarginRatio ?? DEFAULT_HYSTERESIS_RATIO;

  let isLongJump = false;
  if (previousCenterTile && previousCenterTile.z === nextSelection.centerTile.z) {
    let dx = Math.abs(nextSelection.centerTile.x - previousCenterTile.x);
    if (dx > n / 2) dx = n - dx;
    const dy = Math.abs(nextSelection.centerTile.y - previousCenterTile.y);
    if (Math.max(dx, dy) >= longJumpTiles) {
      isLongJump = true;
    }
  }

  if (isLongJump || previousCellKeys.size === 0 || nextSelection.exceededMaxCells) {
    return {
      targetCells: nextSelection.allCells,
      isLongJump,
    };
  }

  const combined = new Map<string, TileCoord>();
  for (const tile of nextSelection.allCells) {
    combined.set(tile.cellKey, tile);
  }

  const expandedBounds = expandLatLngBounds(nextBounds, hysteresisRatio);
  const retainedMargin = enumerateTilesInBounds(
    expandedBounds,
    nextSelection.centerTile.z,
    maxCells * 2
  );
  const retainedSet = new Set(retainedMargin.tiles.map((t) => t.cellKey));

  for (const prevKey of previousCellKeys) {
    if (combined.size >= maxCells) break;
    if (combined.has(prevKey) || !retainedSet.has(prevKey)) continue;
    const parsed = parseCellKey(prevKey);
    if (parsed && parsed.z === nextSelection.centerTile.z) {
      combined.set(prevKey, parsed);
    }
  }

  return {
    targetCells: Array.from(combined.values()),
    isLongJump: false,
  };
}

/**
 * Choose a summary resolution for the current map scale.
 */
export function selectCoarseClusterZoom(mapZoom: number): number {
  return AREA_LEVELS[mapZoom < 4 ? 0 : mapZoom < 7 ? 1 : mapZoom < 10 ? 2 : mapZoom < 12 ? 3 : 4];
}

export function shouldUseCoarseClusters(
  mapZoom: number,
  estimatedFineCells?: number,
  maxFineCells: number = DEFAULT_VIEWPORT_CELL_LIMIT
): boolean {
  if (mapZoom < SPATIAL_PIN_MIN_ZOOM) return true;
  if (typeof estimatedFineCells === 'number' && estimatedFineCells > maxFineCells) return true;
  return false;
}

export function getCoarseClusterCellsForViewport(
  bounds: TileBounds,
  mapZoom: number,
  maxCells: number = DEFAULT_COARSE_CELL_LIMIT
): { coarseZoom: number; cells: TileCoord[]; truncated: boolean } {
  let coarseZoom = selectCoarseClusterZoom(mapZoom);
  let res = enumerateTilesInBounds(bounds, coarseZoom, maxCells);
  // Back off to a complete layer instead of silently dropping distant areas.
  while (res.truncated && coarseZoom > AREA_LEVELS[0]) {
    coarseZoom = AREA_LEVELS[AREA_LEVELS.indexOf(coarseZoom) - 1];
    res = enumerateTilesInBounds(bounds, coarseZoom, maxCells);
  }
  return {
    coarseZoom,
    cells: res.tiles,
    truncated: res.truncated,
  };
}
