import { isValidCoordinate, normalizeLongitude, SPATIAL_PIN_MIN_ZOOM } from './spatialGrid';
import type { LatLng, TileBounds } from './spatialTypes';

const span = (b: TileBounds) => b.east - b.west + (b.east < b.west ? 360 : 0);

// The compatibility path reads canonical notes, so it must never request world bounds.
// Keep a little overlap to avoid replacing the listener on every small pan.
export function mapQueryWindow(previous: TileBounds | null, bounds: TileBounds, zoom: number) {
  const width = span(bounds);
  const height = bounds.north - bounds.south;
  if (!(zoom >= SPATIAL_PIN_MIN_ZOOM && width > 0 && width <= 2 && height > 0 && height <= 2)) {
    return null;
  }
  if (previous && bounds.north <= previous.north && bounds.south >= previous.south) {
    const offset = (bounds.west - previous.west + 360) % 360;
    if (offset + width <= span(previous) && span(previous) <= 3 * width) return previous;
  }
  return {
    north: Math.min(90, bounds.north + height / 4),
    south: Math.max(-90, bounds.south - height / 4),
    west: normalizeLongitude(bounds.west - width / 4),
    east: normalizeLongitude(bounds.east + width / 4),
  };
}

/** Bound fallback reads to the search circle, with room for small GPS movements. */
export function radiusQueryWindow(previous: TileBounds | null, origin: LatLng | null, meters: number) {
  if (!origin || !isValidCoordinate(origin) || !Number.isFinite(meters) || meters <= 0) return null;
  const angle = meters / 6_371_000;
  const dy = angle * 180 / Math.PI;
  const north = Math.min(90, origin.lat + dy);
  const south = Math.max(-90, origin.lat - dy);
  if (north === 90 || south === -90) return { north, south, west: -180, east: 180 };
  const dx = Math.asin(Math.sin(angle) / Math.cos(origin.lat * Math.PI / 180)) * 180 / Math.PI;
  const bounds = {
    north, south,
    west: normalizeLongitude(origin.lng - dx),
    east: normalizeLongitude(origin.lng + dx),
  };
  return mapQueryWindow(previous, bounds, SPATIAL_PIN_MIN_ZOOM) ?? bounds;
}
