export const APPEARANCE_STORAGE_KEY = 'peta-appearance';
export const COLOR_MODE_MEDIA_QUERY = '(prefers-color-scheme: dark)';

export type AppearanceMode = 'light' | 'dark' | 'system';
export type ResolvedColorMode = 'light' | 'dark';

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function readAppearanceMode(storage?: Pick<Storage, 'getItem'>): AppearanceMode {
  try {
    const stored = (storage ?? window.localStorage).getItem(APPEARANCE_STORAGE_KEY);
    return isAppearanceMode(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function resolveColorMode(mode: AppearanceMode, prefersDark: boolean): ResolvedColorMode {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return prefersDark ? 'dark' : 'light';
}

export function getPreferredColorMode(): ResolvedColorMode {
  return resolveColorMode('system', window.matchMedia(COLOR_MODE_MEDIA_QUERY).matches);
}
