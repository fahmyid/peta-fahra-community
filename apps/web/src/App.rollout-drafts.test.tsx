// @vitest-environment jsdom
import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type MapDocument } from '@peta/document-schema';
import { ApiRequestError } from './lib/api';
import { loadPendingSync, saveDocuments, savePendingSync } from './lib/storage';
import { App } from './App';

const api = vi.hoisted(() => ({ getAuthMeWithErrorMessage: vi.fn(), fetchMaps: vi.fn(), fetchArchivedMaps: vi.fn(), fetchTrash: vi.fn(), fetchPinnedMaps: vi.fn(), fetchFavorites: vi.fn(), fetchShareLinks: vi.fn(), fetchSessions: vi.fn(), listManagedUsers: vi.fn(), fetchMap: vi.fn(), updateMap: vi.fn(), createMap: vi.fn() }));
vi.mock('./lib/api', async (original) => ({ ...await original<typeof import('./lib/api')>(), ...api }));
type EditorProbe = { doc: MapDocument; syncConflict: boolean; onChange: (doc: MapDocument) => void; onRetrySync: () => void; onLoadServerVersion: () => Promise<boolean>; onSaveConflictCopy: () => void };
vi.mock('./components/Editor', () => ({ Editor: (props: EditorProbe) => <div data-testid="editor" data-conflict={props.syncConflict}>
  <span data-label="">{props.doc.nodes[0]?.label}</span>
  <button data-edit="" onClick={() => props.onChange({ ...props.doc, nodes: props.doc.nodes.map((node, index) => index ? node : { ...node, label: `${node.label} edited` }) })}>Edit</button>
  <button data-retry="" onClick={props.onRetrySync}>Retry</button>
  <button data-server="" onClick={() => void props.onLoadServerVersion()}>Server</button>
  <button data-copy="" onClick={props.onSaveConflictCopy}>Copy</button>
</div> }));
vi.mock('./components/Library', () => ({ Library: ({ docs, onRename }: { docs: MapDocument[]; onRename: (id: string, title: string) => Promise<void> }) => <button data-rename="" onClick={() => void onRename(docs[0]!.mapId, 'Library rename')}>Rename</button> }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('persisted draft writer provenance across reload', () => {
  const scope = 'rollout-draft-user', mapId = '679dc3ca-a1e2-4683-b381-ad3be75362f8';
  const outboxKey = `peta-community-sync-outbox-v1:${scope}`;
  let host: HTMLDivElement, root: ReturnType<typeof createReactRoot>, serverDoc: MapDocument;
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    window.history.replaceState({}, '', `/app/map_${mapId}`);
    serverDoc = { ...createRoot(mapId, 'Server title'), documentRevision: 7 };
    serverDoc.nodes[0]!.label = 'Server label';
    serverDoc.nodes[0]!.style.preset = 'soft';
    serverDoc.nodes[0]!.visualRecipe = 'capsule';
    serverDoc.nodes[0]!.inheritChildColor = true;
    for (const mock of Object.values(api)) mock.mockReset();
    api.getAuthMeWithErrorMessage.mockResolvedValue({ authenticated: true, user: { userId: scope, displayName: 'Fixture', email: 'fixture@example.invalid', userRole: 'owner', sessionId: 'test' } });
    api.fetchMaps.mockImplementation(async () => [structuredClone(serverDoc)]);
    api.fetchMap.mockImplementation(async () => structuredClone(serverDoc));
    api.fetchArchivedMaps.mockResolvedValue([]); api.fetchTrash.mockResolvedValue([]);
    api.fetchPinnedMaps.mockResolvedValue({ pinnedMapIds: [] }); api.fetchFavorites.mockResolvedValue({ favorites: [] });
    api.fetchShareLinks.mockResolvedValue({ links: [] }); api.fetchSessions.mockResolvedValue({ sessions: [] }); api.listManagedUsers.mockResolvedValue({ users: [] });
    api.updateMap.mockImplementation(async (doc: MapDocument) => { serverDoc = { ...doc, documentRevision: (serverDoc.documentRevision ?? 0) + 1 }; return { ok: true, map: structuredClone(serverDoc) }; });
    api.createMap.mockImplementation(async ({ document }: { document: MapDocument }) => ({ ok: true, map: { ...document, mapId: 'bb95486c-7c12-4cf4-8c9d-ea1274cc0e1a', documentRevision: 1 } }));
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1)); vi.stubGlobal('cancelAnimationFrame', vi.fn());
    host = document.createElement('div'); document.body.appendChild(host); root = createReactRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); window.localStorage.clear(); window.history.replaceState({}, '', '/'); });
  const node = (selector: string) => {
    const element = host.querySelector<HTMLButtonElement>(selector);
    expect(element, `${selector}: ${host.textContent}`).not.toBeNull();
    return element!;
  };
  async function open() { await act(async () => root.render(<App />)); await act(async () => vi.advanceTimersByTimeAsync(1200)); }
  async function click(selector: string) { await act(async () => node(selector).click()); await act(async () => vi.advanceTimersByTimeAsync(1200)); }
  async function reload() { await act(async () => root.unmount()); root = createReactRoot(host); await open(); }
  function oldDraft() {
    const draft = structuredClone(serverDoc); draft.nodes[0]!.label = 'Old pending label';
    delete draft.nodes[0]!.style.preset; delete draft.nodes[0]!.visualRecipe; delete draft.nodes[0]!.inheritChildColor;
    return draft;
  }
  function seedLegacy(writerCapability?: string) {
    const doc = oldDraft(); saveDocuments([doc], scope);
    window.localStorage.setItem(outboxKey, JSON.stringify([{ doc, revision: 1, queuedAt: '2026-10-15T00:00:00.000Z', status: 'queued', operation: 'update', ...(writerCapability ? { writerCapability } : {}) }]));
  }

  it.each([undefined, 'visual-metadata-v1', 'visual-metadata-v2'])('retains an old %s queued draft through refresh, edits, retries, rename and reload without a PUT', async (writer) => {
    seedLegacy(writer); const before = structuredClone(serverDoc);
    await open(); expect(node('[data-testid="editor"]').getAttribute('data-conflict')).toBe('true');
    expect(node('[data-label]').textContent).toBe('Old pending label');
    await click('[data-edit]'); await click('[data-retry]');
    await act(async () => window.dispatchEvent(new Event('online')));
    await act(async () => { window.history.pushState({}, '', '/app/dashboard'); window.dispatchEvent(new PopStateEvent('popstate')); });
    await click('[data-rename]');
    const pending = loadPendingSync(scope)[0]!;
    expect(pending).toMatchObject({ status: 'conflict', doc: { title: 'Library rename' } });
    expect(pending.doc.nodes[0]!.label).toBe('Old pending label edited'); expect(pending.writerCapability).toBeUndefined();
    await reload(); expect(api.updateMap).not.toHaveBeenCalled(); expect(serverDoc).toEqual(before);
    expect(JSON.parse(window.localStorage.getItem(outboxKey)!)[0].doc.nodes[0].label).toBe('Old pending label edited');
  });

  it('keeps an offline cached-only edit untrusted until an explicit server load, then writes a replayable v3 queue', async () => {
    saveDocuments([oldDraft()], scope);
    api.fetchMaps.mockRejectedValue(new ApiRequestError('offline', 'network'));
    await open(); await click('[data-edit]');
    expect(api.updateMap).not.toHaveBeenCalled(); expect(loadPendingSync(scope)[0]!.status).toBe('conflict');
    await click('[data-server]'); expect(loadPendingSync(scope)).toEqual([]);
    api.updateMap.mockRejectedValueOnce(new ApiRequestError('offline', 'network'));
    await click('[data-edit]'); expect(loadPendingSync(scope)[0]).toMatchObject({ status: 'queued', writerCapability: 'visual-metadata-v3' });
    api.fetchMaps.mockResolvedValue([structuredClone(serverDoc)]);
    await reload();
    expect(api.updateMap).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: expect.arrayContaining([expect.objectContaining({ label: 'Server label edited' })]) }), { writerCapability: 'visual-metadata-v3' });
    expect(loadPendingSync(scope)).toEqual([]); expect(serverDoc.nodes[0]!.style.preset).toBe('soft');
  });

  it('replays an explicitly intended reset from a persisted v3 writer instead of treating it as an old draft', async () => {
    const reset = oldDraft(); reset.nodes[0]!.label = 'Intentional current reset'; saveDocuments([reset], scope);
    savePendingSync([{ doc: reset, revision: 1, queuedAt: '2026-10-15T00:00:00.000Z', operation: 'update', status: 'queued', writerCapability: 'visual-metadata-v3' }], scope);
    await open(); expect(api.updateMap).toHaveBeenCalledExactlyOnceWith(reset, { writerCapability: 'visual-metadata-v3' });
    expect(loadPendingSync(scope)).toEqual([]); expect(serverDoc.nodes[0]!.label).toBe('Intentional current reset');
  });

  it('uses the trusted outbox body instead of a stripped cache body when an offline editor keeps typing', async () => {
    saveDocuments([oldDraft()], scope);
    const trustedDraft = structuredClone(serverDoc); trustedDraft.nodes[0]!.label = 'Current trusted draft';
    savePendingSync([{ doc: trustedDraft, revision: 1, queuedAt: '2026-10-15T00:00:00.000Z', operation: 'update', status: 'queued', writerCapability: 'visual-metadata-v3' }], scope);
    api.fetchMaps.mockRejectedValue(new ApiRequestError('offline', 'network'));
    api.updateMap.mockRejectedValue(new ApiRequestError('offline', 'network'));
    await open(); expect(node('[data-label]').textContent).toBe('Current trusted draft');
    await click('[data-edit]');
    const pending = loadPendingSync(scope)[0]!;
    expect(pending.writerCapability).toBe('visual-metadata-v3');
    expect(pending.doc.nodes[0]).toMatchObject({ label: 'Current trusted draft edited', style: { preset: 'soft' }, visualRecipe: 'capsule', inheritChildColor: true });
  });

  it('saves an old draft as a new copy while protecting the original queue', async () => {
    seedLegacy(); const before = structuredClone(serverDoc); await open(); await click('[data-copy]');
    expect(api.createMap).toHaveBeenCalledOnce(); expect(api.updateMap).not.toHaveBeenCalled(); expect(serverDoc).toEqual(before);
    expect(loadPendingSync(scope)).toMatchObject([{ status: 'conflict', operation: 'update', doc: { mapId } }]);
  });

  it('keeps editing a new document while its create request is in flight', async () => {
    const doc = oldDraft(); saveDocuments([doc], scope);
    savePendingSync([{ doc, revision: 1, queuedAt: '2026-10-15T00:00:00.000Z', operation: 'create', status: 'queued' }], scope);
    let resolveCreate!: (value: { ok: boolean; map: MapDocument }) => void;
    api.createMap.mockReturnValueOnce(new Promise((resolve) => { resolveCreate = resolve; }));
    await open(); await click('[data-edit]');
    expect(loadPendingSync(scope)[0]).toMatchObject({ status: 'conflict', uncertainCreate: true, writerCapability: 'visual-metadata-v3' });
    await act(async () => resolveCreate({ ok: true, map: { ...doc, mapId: 'cc95486c-7c12-4cf4-8c9d-ea1274cc0e1a', documentRevision: 1 } }));
    await act(async () => vi.advanceTimersByTimeAsync(1200));
    expect(api.updateMap).toHaveBeenCalledWith(expect.objectContaining({ mapId: 'cc95486c-7c12-4cf4-8c9d-ea1274cc0e1a' }), { writerCapability: 'visual-metadata-v3' });
    expect(loadPendingSync(scope)).toEqual([]);
  });
});
