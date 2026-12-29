import { useEffect, useMemo, useState } from 'react';
import {
  APPEARANCE_STORAGE_KEY,
  COLOR_MODE_MEDIA_QUERY,
  readAppearanceMode,
  resolveColorMode,
  type AppearanceMode,
  type ResolvedColorMode,
} from '../lib/theme';

function applyColorMode(mode: ResolvedColorMode): void {
  const root = document.documentElement;
  root.dataset.colorMode = mode;
  root.style.colorScheme = mode;
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#080c10' : '#f5f7f9');
}

export function useAppearance(): {
  mode: AppearanceMode;
  effectiveMode: ResolvedColorMode;
  setMode: (mode: AppearanceMode) => void;
} {
  const [mode, setMode] = useState<AppearanceMode>(() => readAppearanceMode());
  const [prefersDark, setPrefersDark] = useState(() => window.matchMedia(COLOR_MODE_MEDIA_QUERY).matches);
  const effectiveMode = useMemo(() => resolveColorMode(mode, prefersDark), [mode, prefersDark]);

  useEffect(() => {
    const media = window.matchMedia(COLOR_MODE_MEDIA_QUERY);
    const handleChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    if (media.addEventListener) {
      media.addEventListener('change', handleChange);
    } else {
      media.addListener(handleChange);
    }
    return () => {
      if (media.removeEventListener) {
        media.removeEventListener('change', handleChange);
      } else {
        media.removeListener(handleChange);
      }
    };
  }, []);

  useEffect(() => {
    applyColorMode(effectiveMode);
    try {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, mode);
    } catch {
      // Appearance remains usable when storage is unavailable.
    }
  }, [effectiveMode, mode]);

  return { mode, effectiveMode, setMode };
}
