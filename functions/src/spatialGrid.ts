export const FIXED_SPATIAL_ZOOM = 15;
export const COARSE_CLUSTER_ZOOMS = [2, 5, 8, 11, 13] as const;
export const MAX_MERCATOR_LAT = 85.05112878;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface TileCoord {
  z: number;
  x: number;
  y: number;
  cellKey: string;
}

export interface TileBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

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

export function normalizeLongitude(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

export function clampMercatorLatitude(lat: number): number {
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
  const n = Math.pow(2, z);
  if (!Number.isInteger(z) || z < 0 || z > 22) return null;
  if (!Number.isInteger(x) || x < 0 || x >= n) return null;
  if (!Number.isInteger(y) || y < 0 || y >= n) return null;
  return { z, x, y, cellKey };
}

export function latLngToTile(
  location: LatLng,
  zoom: number = FIXED_SPATIAL_ZOOM
): TileCoord {
  if (!isValidCoordinate(location)) {
    throw new RangeError('Invalid coordinate for spatial tiling');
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

  return {
    north: tileYToLat(y),
    south: tileYToLat(y + 1),
    east,
    west,
  };
}
