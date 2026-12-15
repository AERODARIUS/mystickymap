import { parseCellKey, tileToBounds, type LatLng } from './spatialGrid.js';

interface Contribution extends LatLng {
  facet: string;
}

interface Bucket {
  facet: string;
  count: number;
  latSum: number;
  lngSum: number;
}

export function areaFacet(note: Record<string, unknown>): string {
  const group = typeof note.group === 'string' ? note.group.trim() : '';
  const language = typeof note.language === 'string' ? note.language.trim() : '';
  if (group.length > 100 || language.length > 32) return '';
  return JSON.stringify([group, language, note.type === 'audio' ? 'audio' : 'text',
    note.contentFormat === 'markdown' ? 'markdown' : 'plain', !!note.expiresAt]);
}

// Both the trigger and the migration use the same before/after ledger. The
// overall count remains exact even when the bounded filter breakdown fills up.
export function applyAreaDelta(
  cellKey: string,
  current: Record<string, unknown> | null | undefined,
  before: Contribution | null,
  after: Contribution | null,
  updatedAt: unknown
) {
  const count = Number(current?.count || 0) + Number(!!after) - Number(!!before);
  if (count <= 0) return null;
  const latSum = Number(current?.latSum || 0) + (after?.lat ?? 0) - (before?.lat ?? 0);
  const lngSum = Number(current?.lngSum || 0) + (after?.lng ?? 0) - (before?.lng ?? 0);
  const buckets: Bucket[] = Array.isArray(current?.buckets)
    ? current.buckets.map((item: Bucket) => ({ ...item })) : [];
  const adjust = (entry: Contribution, sign: number) => {
    if (!entry.facet) return;
    let bucket = buckets.find((b) => b.facet === entry.facet);
    if (!bucket) {
      if (sign < 0 || buckets.length >= 96) return;
      bucket = { facet: entry.facet, count: 0, latSum: 0, lngSum: 0 };
      buckets.push(bucket);
    }
    bucket.count += sign;
    bucket.latSum += sign * entry.lat;
    bucket.lngSum += sign * entry.lng;
    if (!bucket.count) buckets.splice(buckets.indexOf(bucket), 1);
  };
  if (before) adjust(before, -1);
  if (after) adjust(after, 1);
  const { x, y, z } = parseCellKey(cellKey)!;
  return {
    cellKey, x, y, z, count, latSum, lngSum, buckets,
    centroid: { lat: latSum / count, lng: lngSum / count },
    bounds: tileToBounds(x, y, z), updatedAt,
  };
}
