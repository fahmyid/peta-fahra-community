const LAST_OPENED_KEY = 'peta-last-opened-map-v1';

function key(scope: string): string {
  return `${LAST_OPENED_KEY}:${encodeURIComponent(scope)}`;
}

export function readLastOpenedMap(scope: string): string | null {
  if (!scope) return null;
  try {
    const value = window.localStorage.getItem(key(scope));
    return value && value.length <= 200 ? value : null;
  } catch {
    return null;
  }
}

export function rememberLastOpenedMap(scope: string, mapId: string): void {
  if (!scope || !mapId || mapId.length > 200) return;
  try {
    window.localStorage.setItem(key(scope), mapId);
  } catch {
    // Navigation remains available when the browser cannot save this preference.
  }
}
