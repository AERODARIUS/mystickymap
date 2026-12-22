import type { NearbyNoteFilters } from './noteFilters';
import { UNSPECIFIED_LANGUAGE_KEY } from './noteFilters';
import { clampMercatorLatitude, normalizeLongitude } from './spatialGrid';
import type { SpatialClusterCellDoc as Area, TileBounds } from './spatialTypes';

// Same tuple as functions/src/areaCounts.ts. Old or incomplete summaries may
// still be displayed as badges, but cannot provide exact filtered counts.
export function parseAreaFacet(value: string) {
  try {
    const data: unknown = JSON.parse(value);
    if (!Array.isArray(data)) return null;
    const [group, language, type, format, expires] = data;
    if (typeof group !== 'string' || typeof language !== 'string' ||
        (type !== 'audio' && type !== 'text') || (format !== 'plain' && format !== 'markdown') ||
        typeof expires !== 'boolean') return null;
    return { group, language, type, format, expires };
  } catch {
    return null;
  }
}

export function filterAreas(
  cells: Area[], filters: NearbyNoteFilters, matchesGroup: (group: string) => boolean
) {
  const all = { cells, unfiltered: true };
  if (filters.authorMode === 'none' || filters.emojiMode === 'none') {
    return { cells: [], unfiltered: false };
  }
  if (filters.authors.length || filters.colors.length || filters.emojis.length ||
      filters.datePreset !== 'all' || filters.edited !== 'all') return all;
  const result: Area[] = [];
  for (const cell of cells) {
    if (!cell.buckets || cell.buckets.reduce((n, b) => n + b.count, 0) !== cell.count) return all;
    let count = 0, latSum = 0, lngSum = 0;
    for (const b of cell.buckets) {
      const facet = parseAreaFacet(b.facet);
      if (!facet) return all;
      const { group, language, type, format, expires } = facet;
      if (!matchesGroup(group)) continue;
      if (filters.languages.length && !filters.languages.includes(language || UNSPECIFIED_LANGUAGE_KEY)) continue;
      if (filters.noteType !== 'all' && filters.noteType !== type) continue;
      if (filters.contentFormat !== 'all' && filters.contentFormat !== format) continue;
      if (filters.expirationStatus === 'expired' ||
          (filters.expirationStatus === 'with_expiration' && !expires) ||
          (filters.expirationStatus === 'no_expiration' && expires)) continue;
      count += b.count;
      latSum += b.latSum;
      lngSum += b.lngSum;
    }
    if (count) result.push({ ...cell, count, latSum, lngSum,
      centroid: { lat: latSum / count, lng: lngSum / count } });
  }
  return { cells: result, unfiltered: false };
}

function mercatorY(lat: number) {
  return Math.asinh(Math.tan(clampMercatorLatitude(lat) * Math.PI / 180)) / (2 * Math.PI);
}

// At most 64 cells. Merge in screen space, including across the date line.
// Keep the true center as the zoom target when nudging an edge badge onscreen.
export function areaMarkers(cells: Area[], zoom: number, bounds?: TileBounds | null) {
  const scale = 256 * 2 ** zoom;
  const visible = cells.filter(c => c.count > 0).sort((a, b) => a.cellKey.localeCompare(b.cellKey));
  const span = bounds ? (bounds.east - bounds.west + 360) % 360 || 360 : 360;
  const markers = visible.map(c => {
    let { lat, lng } = c.centroid;
    if (bounds) {
      const pad = Math.min(32 * 360 / scale, span / 3, (bounds.north - bounds.south) / 3);
      const center = bounds.west + span / 2;
      const offset = normalizeLongitude(lng - center);
      if (span < 360) lng = normalizeLongitude(center + Math.max(-span / 2 + pad, Math.min(span / 2 - pad, offset)));
      lat = Math.max(bounds.south + pad, Math.min(bounds.north - pad, lat));
    }
    return { ...c, position: { lat, lng } };
  });
  for (let i = 0; i < markers.length; i++) {
    const a = markers[i];
    for (let j = i + 1; j < markers.length; j++) {
      const b = markers[j];
      const dx = normalizeLongitude(b.position.lng - a.position.lng) / 360;
      const dy = mercatorY(b.position.lat) - mercatorY(a.position.lat);
      if (scale * Math.hypot(dx, dy) >= 66) continue;
      const weight = b.count / (a.count + b.count);
      for (const point of ['centroid', 'position'] as const) {
        const p = a[point], q = b[point];
        a[point] = { lat: p.lat + (q.lat - p.lat) * weight,
          lng: normalizeLongitude(p.lng + normalizeLongitude(q.lng - p.lng) * weight) };
      }
      a.count += b.count;
      markers.splice(j, 1);
      // The new weighted center may now intersect an earlier badge.
      i = -1;
      break;
    }
  }
  return markers;
}
