const DEFAULT_MAP_ID = '1092b7915cf3c1dd5420ebf2';
export const DEFAULT_USER_ZOOM = 15;
// A browsing position only. Never pass this to GPS, AR or distance calculations.
export const FALLBACK_MAP_CENTER = { lat: -34.905, lng: -56.186 };
export const WORLD_VIEW_CENTER = { lat: 20, lng: 0 };
export const WORLD_VIEW_ZOOM = 2;
export const WORLD_CONTINENTS_BOUNDS = {
  north: 72,
  south: -56,
  west: -168,
  east: 178,
};
export const WORLD_VIEW_PADDING = { top: 24, right: 16, bottom: 24, left: 16 };

export function resolveMapId(rawMapId?: string | null): string {
  const normalized = typeof rawMapId === 'string' ? rawMapId.trim() : '';
  if (
    !normalized ||
    normalized === 'DEMO_MAP_ID' ||
    normalized === 'YOUR_MAP_ID' ||
    normalized === 'YOUR_ACTUAL_MAP_ID' ||
    normalized === 'undefined' ||
    normalized === 'null'
  ) {
    return DEFAULT_MAP_ID;
  }
  return normalized;
}
