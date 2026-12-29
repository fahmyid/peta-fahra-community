// @vitest-environment jsdom

import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from '@peta/document-schema';
import { App } from './App';

const apiMocks = vi.hoisted(() => ({
  getAuthMeWithErrorMessage: vi.fn(),
  fetchMaps: vi.fn(),
  fetchArchivedMaps: vi.fn(),
  fetchTrash: vi.fn(),
  fetchPinnedMaps: vi.fn(),
  fetchFavorites: vi.fn(),
  fetchShareLinks: vi.fn(),
  fetchSessions: vi.fn(),
  listManagedUsers: vi.fn(),
  fetchShareMap: vi.fn(),
}));

const storageMocks = vi.hoisted(() => ({
  loadDocuments: vi.fn(() => []),
  loadPendingSync: vi.fn(() => []),
  loadTrash: vi.fn(() => []),
  saveDocuments: vi.fn(),
  savePendingSync: vi.fn(),
  saveTrash: vi.fn(),
}));

vi.mock('./lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('./lib/api')>(),
  ...apiMocks,
}));

vi.mock('./lib/storage', () => storageMocks);

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('App public share route isolation', () => {
  let host: HTMLDivElement;
  let reactRoot: ReturnType<typeof createReactRoot>;

  beforeEach(() => {
    for (const mock of Object.values(apiMocks)) mock.mockReset();
    storageMocks.loadDocuments.mockReset().mockReturnValue([]);
    storageMocks.loadPendingSync.mockReset().mockReturnValue([]);
    storageMocks.loadTrash.mockReset().mockReturnValue([]);
    storageMocks.saveDocuments.mockReset();
    storageMocks.savePendingSync.mockReset();
    storageMocks.saveTrash.mockReset();
    const doc = createRoot('map_public_route', 'Peta Publik');
    apiMocks.fetchShareMap.mockResolvedValue({
      token: 'public-token', role: 'viewer', accessMode: 'read-only',
      capabilities: { mapRead: true, mapWrite: false, commentWrite: false },
      updatedAt: doc.updatedAt, doc, attachments: [],
    });
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
    }));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    window.history.replaceState({}, '', '/share/public-token');
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createReactRoot(host);
  });

  afterEach(async () => {
    await act(async () => reactRoot.unmount());
    host.remove();
    window.history.replaceState({}, '', '/');
    vi.unstubAllGlobals();
  });

  it('mounts ShareViewer without private auth, workspace fetches, or cache writes', async () => {
    await act(async () => {
      reactRoot.render(<App />);
      await Promise.resolve();
    });

    expect(host.querySelector('.share-workspace')).not.toBeNull();
    expect(apiMocks.fetchShareMap).toHaveBeenCalledWith('public-token', undefined);
    expect(apiMocks.getAuthMeWithErrorMessage).not.toHaveBeenCalled();
    for (const privateRequest of [
      apiMocks.fetchMaps, apiMocks.fetchArchivedMaps, apiMocks.fetchTrash, apiMocks.fetchPinnedMaps,
      apiMocks.fetchFavorites, apiMocks.fetchShareLinks, apiMocks.fetchSessions, apiMocks.listManagedUsers,
    ]) expect(privateRequest).not.toHaveBeenCalled();
    expect(storageMocks.saveDocuments).not.toHaveBeenCalled();
    expect(storageMocks.saveTrash).not.toHaveBeenCalled();
  });
});
