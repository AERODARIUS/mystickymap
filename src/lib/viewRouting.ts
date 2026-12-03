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
