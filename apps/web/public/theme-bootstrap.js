(() => {
  let stored = null;
  try {
    stored = globalThis.localStorage.getItem('peta-appearance');
  } catch {
    stored = null;
  }

  const mode = stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
  const resolved = mode === 'system'
    ? (globalThis.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode;
  globalThis.document.documentElement.dataset.colorMode = resolved;
  globalThis.document.documentElement.style.colorScheme = resolved;
  globalThis.document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#080c10' : '#f5f7f9');
})();
