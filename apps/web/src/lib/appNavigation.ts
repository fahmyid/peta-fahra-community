export type AppTab = 'dashboard' | 'favorites' | 'share' | 'user' | 'setting';

const APP_TABS = new Set<AppTab>(['dashboard', 'favorites', 'share', 'user', 'setting']);
const APP_MAP_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const APP_MAP_ROUTE_PREFIX = 'map_';

export function normalizePath(pathname: string): string {
  const normalized = pathname.replace(/\/+/g, '/').replace(/\/$/, '');
  return normalized === '' ? '/' : normalized;
}

export function resolveAppTab(pathname: string): AppTab {
  const normalized = normalizePath(pathname);
  const segment = normalized.replace(/^\/app\/?/, '');

  if (!segment) {
    return 'dashboard';
  }

  return APP_TABS.has(segment as AppTab) ? (segment as AppTab) : 'dashboard';
}

export function isValidAppMapPath(pathname: string): boolean {
  const normalized = normalizePath(pathname);
  const segment = normalized.replace(/^\/app\/?/, '');
  return APP_MAP_ID_PATTERN.test(segment) || (segment.startsWith(APP_MAP_ROUTE_PREFIX) && APP_MAP_ID_PATTERN.test(segment.slice(APP_MAP_ROUTE_PREFIX.length)));
}

export function getAppPathSegment(pathname: string): string {
  return normalizePath(pathname).replace(/^\/app\/?/, '');
}

export function getAppMapId(pathname: string): string | null {
  if (!isValidAppMapPath(pathname)) {
    return null;
  }

  const segment = getAppPathSegment(pathname);
  const rawId = segment.startsWith(APP_MAP_ROUTE_PREFIX) ? segment.slice(APP_MAP_ROUTE_PREFIX.length) : segment;
  return decodeURIComponent(rawId);
}

export function buildAppMapPath(mapId: string): string {
  const normalizedId = mapId.startsWith(APP_MAP_ROUTE_PREFIX) ? mapId.slice(APP_MAP_ROUTE_PREFIX.length) : mapId;
  return `/app/${APP_MAP_ROUTE_PREFIX}${encodeURIComponent(normalizedId)}`;
}
