// @vitest-environment jsdom
import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type MapDocument } from '@peta/document-schema';
import { ApiRequestError } from './lib/api';
import { App } from './App';

const api = vi.hoisted(() => ({
  getAuthMeWithErrorMessage: vi.fn(), fetchMaps: vi.fn(), fetchArchivedMaps: vi.fn(),
  fetchTrash: vi.fn(), fetchPinnedMaps: vi.fn(), fetchFavorites: vi.fn(),
  fetchShareLinks: vi.fn(), fetchSessions: vi.fn(), listManagedUsers: vi.fn(), fetchMap: vi.fn(),
}));
const storage = vi.hoisted(() => ({
  loadDocuments: vi.fn(), loadPendingSync: vi.fn(() => []), loadTrash: vi.fn(() => []),
  saveDocuments: vi.fn(), savePendingSync: vi.fn(), saveTrash: vi.fn(),
}));
vi.mock('./lib/api', async (original) => ({ ...await original<typeof import('./lib/api')>(), ...api }));
vi.mock('./lib/storage', () => storage);
vi.mock('./components/Editor', () => ({ Editor: ({ doc }: { doc: MapDocument }) => <div data-testid="editor">{doc.title}</div> }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('direct map route recovery', () => {
  const mapId = '679dc3ca-a1e2-4683-b381-ad3be75362f8';
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  let doc: MapDocument;

  beforeEach(() => {
    vi.useFakeTimers();
    doc = createRoot(mapId, 'Peta dari tautan');
    window.localStorage.clear();
    window.history.replaceState({}, '', `/app/map_${mapId}`);
    for (const mock of Object.values(api)) mock.mockReset();
    storage.loadDocuments.mockReset().mockReturnValue([]);
    storage.saveDocuments.mockReturnValue({ ok: true });
    storage.savePendingSync.mockReturnValue({ ok: true });
    storage.saveTrash.mockReturnValue({ ok: true });
    api.getAuthMeWithErrorMessage.mockResolvedValue({ authenticated: true, user: {
      userId: 'route-test-user', displayName: 'Preview', email: 'preview@example.invalid', userRole: 'owner', sessionId: 'test',
    } });
    api.fetchMaps.mockResolvedValue([]);
    api.fetchArchivedMaps.mockResolvedValue([]);
    api.fetchTrash.mockResolvedValue([]);
    api.fetchPinnedMaps.mockResolvedValue({ pinnedMapIds: [] });
    api.fetchFavorites.mockResolvedValue({ favorites: [] });
    api.fetchShareLinks.mockResolvedValue({ links: [] });
    api.fetchSessions.mockResolvedValue({ sessions: [] });
    api.listManagedUsers.mockResolvedValue({ users: [] });
    api.fetchMap.mockResolvedValue(doc);
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.history.replaceState({}, '', '/');
  });

  async function open() {
    await act(async () => root.render(<App />));
    await act(async () => vi.advanceTimersByTimeAsync(500));
  }

  it('fetches a map outside the workspace list once and opens it', async () => {
    await open();
    expect(api.fetchMap).toHaveBeenCalledExactlyOnceWith(mapId);
    expect(host.querySelector('[data-testid="editor"]')?.textContent).toBe(doc.title);
  });

  it('opens a cached map without a redundant lookup', async () => {
    storage.loadDocuments.mockReturnValue([doc]);
    api.fetchMaps.mockReturnValue(new Promise(() => {}));
    await open();
    expect(host.querySelector('[data-testid="editor"]')?.textContent).toBe(doc.title);
    expect(api.fetchMap).not.toHaveBeenCalled();
  });

  it('shows a missing map instead of looping', async () => {
    api.fetchMap.mockRejectedValue(new ApiRequestError('missing', 'http', 404));
    await open();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(host.textContent).toContain('Peta tidak ditemukan');
    expect(api.fetchMap).toHaveBeenCalledTimes(1);
  });

  it('offers an explicit retry after a failed request', async () => {
    api.fetchMap.mockRejectedValueOnce(new ApiRequestError('offline', 'network'));
    await open();
    expect(host.textContent).toContain('Peta belum dapat dimuat');
    const retry = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Coba lagi');
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(api.fetchMap).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-testid="editor"]')?.textContent).toBe(doc.title);
  });

  it('explains denied access without showing a missing or loading screen', async () => {
    api.fetchMap.mockRejectedValue(new ApiRequestError('denied', 'http', 403));
    await open();
    expect(host.textContent).toContain('Peta tidak dapat diakses');
    expect(host.textContent).not.toContain('Memuat peta');
  });

  it('ignores a slow response after navigation to another map', async () => {
    let resolveFirst!: (value: MapDocument) => void;
    api.fetchMap.mockReturnValueOnce(new Promise<MapDocument>((resolve) => { resolveFirst = resolve; }));
    await open();
    const nextId = 'bb95486c-7c12-4cf4-8c9d-ea1274cc0e1a';
    const next = createRoot(nextId, 'Peta kedua');
    api.fetchMap.mockResolvedValue(next);
    await act(async () => {
      window.history.pushState({}, '', `/app/map_${nextId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(host.querySelector('[data-testid="editor"]')?.textContent).toBe(next.title);
    await act(async () => resolveFirst(doc));
    expect(host.querySelector('[data-testid="editor"]')?.textContent).toBe(next.title);
    expect(window.location.pathname).toBe(`/app/map_${nextId}`);
  });
});
