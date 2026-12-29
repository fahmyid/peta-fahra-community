import { useSyncExternalStore } from 'react';

export type MapColorMode = 'light' | 'dark';

const listeners = new Set<() => void>();
let observer: MutationObserver | undefined;

function currentColorMode(): MapColorMode {
  return typeof document !== 'undefined' && document.documentElement.dataset.colorMode === 'light' ? 'light' : 'dark';
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined' && !observer) {
    observer = new MutationObserver(() => listeners.forEach((notify) => notify()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode'] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

export function useMapColorMode(override?: MapColorMode): MapColorMode {
  const colorMode = useSyncExternalStore(subscribe, currentColorMode, () => 'dark' as const);
  return override ?? colorMode;
}
