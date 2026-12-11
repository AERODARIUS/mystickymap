export type AppView = 'map' | 'ar' | 'anchor' | 'qr';

export const VIEW_PATHS: Record<AppView, string> = {
  map: '/map',
  ar: '/ar',
  qr: '/qr',
  anchor: '/list',
};

export function getPathForView(view: AppView): string {
  return VIEW_PATHS[view] || '/map';
}

export function getViewFromPath(pathname: string): AppView {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  switch (normalized) {
    case '/ar':
      return 'ar';
    case '/qr':
      return 'qr';
    case '/list':
    case '/anchor':
      return 'anchor';
    case '/map':
    case '/':
    default:
      return 'map';
  }
}

export function buildViewUrl(
  view: AppView,
  options?: { preserveSearch?: string; preserveHash?: string }
): string {
  const path = getPathForView(view);
  const search = options?.preserveSearch ?? '';
  const hash = options?.preserveHash ?? '';
  return `${path}${search}${hash}`;
}

export const MY_MAPS_PATH = '/my-maps';

export function isMyMapsPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase();
  return normalized === MY_MAPS_PATH || normalized.startsWith(`${MY_MAPS_PATH}/`);
}

export function getMyMapsEditorIdFromPath(pathname: string): string | null {
  const normalized = pathname.replace(/\/+$/, '');
  if (normalized.toLowerCase() === MY_MAPS_PATH) return null;
  const match = normalized.match(/^\/my-maps\/([a-zA-Z0-9_-]+)$/i);
  return match ? match[1] : null;
}

export function buildMyMapsUrl(mapId?: string | null): string {
  return mapId ? `${MY_MAPS_PATH}/${encodeURIComponent(mapId)}` : MY_MAPS_PATH;
}

export function getEmbedMapIdFromLocation(pathname: string, search: string = ''): string | null {
  const normalized = pathname.replace(/\/+$/, '');
  const pathMatch = normalized.match(/^\/embed\/([a-zA-Z0-9_-]+)$/i);
  if (pathMatch) {
    return pathMatch[1];
  }
  if (normalized.toLowerCase() === '/embed' && search) {
    const params = new URLSearchParams(search);
    const id = params.get('mapId')?.trim();
    if (id && /^[a-zA-Z0-9_-]+$/.test(id)) {
      return id;
    }
  }
  return null;
}

export function buildEmbedUrl(mapId: string, origin?: string): string {
  const path = `/embed/${encodeURIComponent(mapId)}`;
  if (origin) {
    return `${origin.replace(/\/+$/, '')}${path}`;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${path}`;
  }
  return path;
}
