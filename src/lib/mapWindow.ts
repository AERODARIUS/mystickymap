import { normalizeLongitude, SPATIAL_PIN_MIN_ZOOM } from './spatialGrid';
import type { TileBounds } from './spatialTypes';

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
