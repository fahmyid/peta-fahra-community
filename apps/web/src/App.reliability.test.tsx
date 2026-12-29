// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot as createDocument, type MapDocument } from '@peta/document-schema';
import { App } from './App';
import { ApiRequestError } from './lib/api';
import { loadPendingSync, saveDocuments, savePendingSync } from './lib/storage';
import { createDocumentFromTemplate } from './lib/templates';
import { readLastOpenedMap } from './lib/recentMap';

const api = vi.hoisted(() => ({ getAuthMeWithErrorMessage: vi.fn(), fetchMaps: vi.fn(), fetchArchivedMaps: vi.fn(), fetchTrash: vi.fn(), fetchPinnedMaps: vi.fn(), fetchFavorites: vi.fn(), fetchShareLinks: vi.fn(), fetchSessions: vi.fn(), listManagedUsers: vi.fn(), fetchMap: vi.fn(), updateMap: vi.fn(), createMap: vi.fn(), login: vi.fn(), logout: vi.fn() }));
vi.mock('./lib/api', async (original) => ({ ...await original<typeof import('./lib/api')>(), ...api }));
type RecoveryProps = { localPersistenceError?: string | null; onRetryLocalPersistence?: () => void; onDownloadDraft?: (document?: MapDocument) => void };
vi.mock('./components/Editor', () => ({ Editor: (props: RecoveryProps & { doc: MapDocument; nodeNavigation?: { mapId: string; nodeId: string; requestId: number }; syncConflict: boolean; onChange: (document: MapDocument) => void; onRetrySync: () => void; onBack: () => void }) => <div data-editor="" data-map-id={props.doc.mapId} data-conflict={props.syncConflict} data-navigation={props.nodeNavigation?.nodeId}>
  <span data-label="">{props.doc.nodes[0]!.label}</span><span data-local-error="">{props.localPersistenceError}</span>
  <button data-edit="" onClick={() => props.onChange({ ...props.doc, nodes: props.doc.nodes.map((node, index) => index ? node : { ...node, label: `${node.label} edited` }) })}>Edit</button>
  <button data-server-mutation="" onClick={() => void api.fetchMap(props.doc.mapId).then(props.onChange)}>Apply server mutation</button>
  <button data-local-retry="" onClick={props.onRetryLocalPersistence}>Retry local</button>
  <button data-remote-retry="" onClick={props.onRetrySync}>Retry remote</button>
  <button data-download="" onClick={() => props.onDownloadDraft?.()}>Download</button>
  <button data-uncommitted="" onClick={() => props.onDownloadDraft?.({ ...props.doc, title: 'Uncommitted title', nodes: props.doc.nodes.map((node, index) => index ? node : { ...node, label: 'Uncommitted label', notes: 'Uncommitted notes' }) })}>Download open input</button>
  <button data-back="" onClick={props.onBack}>Back</button>
</div> }));
vi.mock('./components/Library', () => ({ Library: (props: RecoveryProps & { docs: MapDocument[]; syncRecoveryMessage?: string | null; onOpen: (mapId: string, nodeId?: string) => void; onCreate: (document: MapDocument) => Promise<void>; onDuplicate: (id: string) => Promise<void>; onImport: (document: MapDocument) => Promise<MapDocument> }) => <div data-library=""><span data-local-error="">{props.localPersistenceError}</span><span data-sync-recovery="">{props.syncRecoveryMessage}</span>
  <button data-create="" onClick={() => void props.onCreate(createDocumentFromTemplate('Mind Map'))}>Create</button>
  <button data-duplicate="" onClick={() => void props.onDuplicate(props.docs[0]!.mapId)}>Duplicate</button>
  <button data-import="" onClick={() => void props.onImport(createDocument('cc95486c-7c12-4cf4-8c9d-ea1274cc0e1a', 'Imported map'))}>Import</button>
  <button data-local-retry="" onClick={props.onRetryLocalPersistence}>Retry local</button>
  <button data-open-result="" onClick={() => props.onOpen(props.docs[0]!.mapId, props.docs[0]!.nodes[0]!.id)}>Open result</button>
  <button data-open-map="" onClick={() => props.onOpen(props.docs[0]!.mapId)}>Open map</button>
</div> }));
vi.mock('./components/LoginPage', () => ({ LoginPage: ({ onSubmit }: { onSubmit: (email: string, password: string) => Promise<unknown> }) => <button data-login="" onClick={() => void onSubmit('next@example.invalid', 'test-only')}>Login next user</button> }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('acknowledged local persistence and durable in-flight drafts', () => {
  const scope = 'reliability-user', mapId = '679dc3ca-a1e2-4683-b381-ad3be75362f8';
  let host: HTMLDivElement, root: ReturnType<typeof createRoot>, serverDoc: MapDocument;
  let failSet: Set<string>, failRemove: boolean, downloads: string[], createdDocs: Map<string, MapDocument>;
  beforeEach(() => {
    vi.useFakeTimers(); window.localStorage.clear();
    window.history.replaceState({}, '', `/app/map_${mapId}`);
    failSet = new Set(); failRemove = false; downloads = []; createdDocs = new Map();
    serverDoc = { ...createDocument(mapId, 'Server map'), documentRevision: 7 };
    serverDoc.nodes[0]!.label = 'Server label'; serverDoc.nodes[0]!.style.preset = 'soft';
    const user = { userId: scope, displayName: 'Fixture', email: 'fixture@example.invalid', userRole: 'owner', sessionId: 'test' };
    for (const mock of Object.values(api)) mock.mockReset();
    api.getAuthMeWithErrorMessage.mockResolvedValue({ authenticated: true, user });
    api.login.mockResolvedValue({ ok: true, user: { ...user, userId: 'next-user' } }); api.logout.mockResolvedValue({ ok: true });
    api.fetchMaps.mockImplementation(async () => [structuredClone(serverDoc), ...createdDocs.values()]);
    api.fetchMap.mockImplementation(async (id: string) => { const document = id === serverDoc.mapId ? serverDoc : createdDocs.get(id); if (!document) throw new ApiRequestError('missing', 'http', 404); return structuredClone(document); });
    api.fetchArchivedMaps.mockResolvedValue([]); api.fetchTrash.mockResolvedValue([]); api.fetchPinnedMaps.mockResolvedValue({ pinnedMapIds: [] }); api.fetchFavorites.mockResolvedValue({ favorites: [] }); api.fetchShareLinks.mockResolvedValue({ links: [] }); api.fetchSessions.mockResolvedValue({ sessions: [] }); api.listManagedUsers.mockResolvedValue({ users: [] });
    api.updateMap.mockImplementation(async (document: MapDocument) => {
      const current = document.mapId === serverDoc.mapId ? serverDoc : createdDocs.get(document.mapId);
      if (!current || document.documentRevision !== current.documentRevision) throw new ApiRequestError('conflict', 'http', 409);
      const updated = { ...document, documentRevision: (current.documentRevision ?? 0) + 1 };
      if (document.mapId === serverDoc.mapId) serverDoc = updated; else createdDocs.set(document.mapId, updated);
      return { ok: true, map: structuredClone(updated) };
    });
    api.createMap.mockImplementation(async ({ document }: { document: MapDocument }) => { const map = { ...document, mapId: 'dd95486c-7c12-4cf4-8c9d-ea1274cc0e1a', documentRevision: 1 }; createdDocs.set(map.mapId, map); return { ok: true, map }; });
    const nativeSet = Storage.prototype.setItem, nativeRemove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if ([...failSet].some((target) => key.includes(target))) throw new DOMException('full', 'QuotaExceededError');
      nativeSet.call(this, key, value);
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key: string) {
      if (failRemove && key.includes('sync-outbox-v1')) throw new DOMException('blocked', 'SecurityError');
      nativeRemove.call(this, key);
    });
    const OriginalBlob = Blob;
    vi.stubGlobal('Blob', class extends OriginalBlob { constructor(parts: BlobPart[], options?: BlobPropertyBag) { super(parts, options); downloads.push(parts.join('')); } });
    vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:recovery-test'; } static revokeObjectURL() {} });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1)); vi.stubGlobal('cancelAnimationFrame', vi.fn());
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.localStorage.clear(); window.history.replaceState({}, '', '/'); });
  const element = (selector: string) => { const found = host.querySelector<HTMLElement>(selector); expect(found, `${selector}: ${host.textContent}`).not.toBeNull(); return found!; };
  async function settle() { await act(async () => vi.advanceTimersByTimeAsync(1200)); }
  async function open() { await act(async () => root.render(<App />)); await settle(); }
  async function click(selector: string) { await act(async () => element(selector).click()); await settle(); }
  async function reload() { await act(async () => root.unmount()); root = createRoot(host); await open(); }
  function deferUpdate() {
    let resolve!: (value: { ok: true; map: MapDocument }) => void;
    api.updateMap.mockReturnValueOnce(new Promise((complete) => { resolve = complete; }));
    return resolve;
  }

  it('keeps the exact in-flight PUT draft durable, then retains a newer edit until its own ACK', async () => {
    await open(); const resolveFirst = deferUpdate();
    await click('[data-edit]');
    expect(loadPendingSync(scope)[0]).toMatchObject({ doc: { nodes: [{ label: 'Server label edited' }] }, writerCapability: 'visual-metadata-v3' });
    const resolveSecond = deferUpdate(); await click('[data-edit]');
    expect(api.updateMap).toHaveBeenCalledTimes(1);
    await act(async () => resolveFirst({ ok: true, map: { ...serverDoc, documentRevision: 8 } })); await settle();
    expect(loadPendingSync(scope)[0]).toMatchObject({ doc: { documentRevision: 8, nodes: [{ label: 'Server label edited edited' }] } });
    expect(api.updateMap).toHaveBeenCalledTimes(2);
    await act(async () => resolveSecond({ ok: true, map: { ...loadPendingSync(scope)[0]!.doc, documentRevision: 9 } })); await settle();
    expect(loadPendingSync(scope)).toEqual([]);
  });

  it('keeps a PUT draft across reload and ignores the unmounted writer acknowledgement', async () => {
    await open(); const resolveOld = deferUpdate(); await click('[data-edit]');
    const resolveReloaded = deferUpdate(); await reload();
    expect(element('[data-label]').textContent).toBe('Server label edited');
    await click('[data-edit]');
    const before = loadPendingSync(scope);
    await act(async () => resolveOld({ ok: true, map: { ...serverDoc, documentRevision: 8 } })); await settle();
    expect(loadPendingSync(scope)).toEqual(before);
    await act(async () => resolveReloaded({ ok: true, map: { ...before[0]!.doc, documentRevision: 8 } })); await settle();
  });

  it('saves layout after an attachment response using its newer server revision', async () => {
    await open();
    const attachment = { id: 'ref-upload', attachmentId: 'asset-upload', kind: 'image' as const, order: 0 };
    serverDoc = { ...serverDoc, documentRevision: 8, nodes: serverDoc.nodes.map((node, index) => index ? node : { ...node, attachments: [attachment] }) };
    await click('[data-server-mutation]');
    expect(api.updateMap).toHaveBeenLastCalledWith(expect.objectContaining({ documentRevision: 8 }), expect.anything());
    expect(serverDoc.documentRevision).toBe(9);
    expect(serverDoc.nodes[0]!.attachments).toEqual([attachment]);
    expect(loadPendingSync(scope)).toEqual([]);
    expect(element('[data-editor]').getAttribute('data-conflict')).toBe('false');
  });

  it('keeps a newer attachment revision when an earlier autosave ACK arrives late', async () => {
    await open(); const completeEarlierSave = deferUpdate(); await click('[data-edit]');
    const earlierSaved = { ...serverDoc, documentRevision: 8, nodes: serverDoc.nodes.map((node, index) => index ? node : { ...node, label: 'Server label edited' }) };
    const attachment = { id: 'ref-upload', attachmentId: 'asset-upload', kind: 'image' as const, order: 0 };
    serverDoc = { ...earlierSaved, documentRevision: 9, nodes: earlierSaved.nodes.map((node, index) => index ? node : { ...node, attachments: [attachment] }) };
    await click('[data-server-mutation]');
    expect(api.updateMap).toHaveBeenCalledTimes(1);
    await act(async () => completeEarlierSave({ ok: true, map: earlierSaved })); await settle();
    expect(api.updateMap).toHaveBeenLastCalledWith(expect.objectContaining({ documentRevision: 9 }), expect.anything());
    expect(serverDoc.documentRevision).toBe(10);
    expect(serverDoc.nodes[0]).toMatchObject({ label: 'Server label edited', attachments: [attachment] });
    expect(loadPendingSync(scope)).toEqual([]);
    expect(element('[data-editor]').getAttribute('data-conflict')).toBe('false');
  });

  it('opens a real template immediately with a canonical local ID and migrates the current resume target after ACK', async () => {
    window.history.replaceState({}, '', '/app/dashboard'); await open();
    let complete!: (response: { ok: true; map: MapDocument }) => void;
    api.createMap.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
    await click('[data-create]');
    const draft = loadPendingSync(scope)[0]!.doc;
    expect(draft.mapId).toMatch(/^[0-9a-f-]{36}$/);
    expect(element('[data-editor]').getAttribute('data-map-id')).toBe(draft.mapId);
    expect(api.fetchMap).not.toHaveBeenCalled(); expect(readLastOpenedMap(scope)).toBe(draft.mapId);
    await click('[data-edit]');
    await act(async () => complete({ ok: true, map: { ...draft, mapId: 'dd95486c-7c12-4cf4-8c9d-ea1274cc0e1a', documentRevision: 1 } }));
    createdDocs.set('dd95486c-7c12-4cf4-8c9d-ea1274cc0e1a', { ...draft, mapId: 'dd95486c-7c12-4cf4-8c9d-ea1274cc0e1a', documentRevision: 1 });
    await settle();
    expect(element('[data-editor]').getAttribute('data-map-id')).toBe('dd95486c-7c12-4cf4-8c9d-ea1274cc0e1a');
    expect(element('[data-label]').textContent).toBe(`${draft.nodes[0]!.label} edited`);
    expect(readLastOpenedMap(scope)).toBe('dd95486c-7c12-4cf4-8c9d-ea1274cc0e1a');
  });

  it('passes node search intent, clears it on ordinary open, and does not let a late create steal resume', async () => {
    window.history.replaceState({}, '', '/app/dashboard'); await open();
    let complete!: (response: { ok: true; map: MapDocument }) => void;
    api.createMap.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
    await click('[data-create]'); const draft = loadPendingSync(scope)[0]!.doc; await click('[data-back]');
    api.fetchMaps.mockResolvedValue([serverDoc, draft]);
    failSet.add('peta-last-opened-map-v1');
    await act(async () => { window.history.pushState({}, '', `/app/map_${mapId}`); window.dispatchEvent(new PopStateEvent('popstate')); }); await settle();
    expect(readLastOpenedMap(scope)).toBe(draft.mapId);
    failSet.clear();
    await act(async () => complete({ ok: true, map: { ...draft, mapId: 'dd95486c-7c12-4cf4-8c9d-ea1274cc0e1a', documentRevision: 1 } })); await settle();
    expect(readLastOpenedMap(scope)).toBe(mapId); expect(window.location.pathname).toBe(`/app/map_${mapId}`);
    await click('[data-back]'); await click('[data-open-result]');
    expect(element('[data-editor]').getAttribute('data-navigation')).not.toBeNull();
    await click('[data-back]'); await click('[data-open-map]');
    expect(element('[data-editor]').getAttribute('data-navigation')).toBeNull();
  });

  it('does not warn when the server library cannot fit in the local mirror and nothing is unsynced', async () => {
    failSet.add('documents-v1');
    await open();
    expect(element('[data-local-error]').textContent).toBe('');
    expect(api.updateMap).not.toHaveBeenCalled();
  });

  it.each(['documents-v1', 'sync-outbox-v1'])('shows failed %s writes and downloads the latest draft without claiming local safety', async (target) => {
    await open(); failSet.add(target); api.updateMap.mockRejectedValue(new ApiRequestError('offline', 'network'));
    await click('[data-edit]');
    expect(element('[data-local-error]').textContent).toContain('belum dapat disimpan');
    await click('[data-download]');
    expect(JSON.parse(downloads.at(-1)!)).toMatchObject({ mapId, nodes: [{ label: 'Server label edited', style: { preset: 'soft' } }] });
    failSet.clear(); await click('[data-local-retry]');
    expect(element('[data-local-error]').textContent).toBe('');
  });

  it('does not let successful cache writes clear a failed outbox write', async () => {
    await open(); failSet.add('sync-outbox-v1'); deferUpdate(); await click('[data-edit]');
    expect(JSON.parse(window.localStorage.getItem(`peta-community-documents-v1:${scope}`)!)[0].nodes[0].label).toBe('Server label edited');
    expect(element('[data-local-error]').textContent).not.toBe('');
  });

  it('acknowledges failed outbox cleanup and retries it without another PUT', async () => {
    await open(); failRemove = true; await click('[data-edit]');
    expect(element('[data-local-error]').textContent).not.toBe(''); expect(loadPendingSync(scope)).toHaveLength(1);
    failRemove = false; await click('[data-local-retry]');
    expect(element('[data-local-error]').textContent).toBe(''); expect(loadPendingSync(scope)).toEqual([]); expect(api.updateMap).toHaveBeenCalledTimes(1);
  });

  it('downloads an uncommitted editor snapshot without saving or changing its writer provenance', async () => {
    await open(); await click('[data-uncommitted]');
    expect(JSON.parse(downloads.at(-1)!)).toMatchObject({ title: 'Uncommitted title', nodes: [{ label: 'Uncommitted label', notes: 'Uncommitted notes', style: { preset: 'soft' } }] });
    expect(api.updateMap).not.toHaveBeenCalled(); expect(loadPendingSync(scope)).toEqual([]);
  });

  it('protects a reload during POST and preserves edits made while the create is in flight', async () => {
    const draft = { ...serverDoc, mapId: 'bb95486c-7c12-4cf4-8c9d-ea1274cc0e1a' };
    window.history.replaceState({}, '', `/app/map_${draft.mapId}`);
    saveDocuments([draft], scope); savePendingSync([{ doc: draft, revision: 1, queuedAt: '2026-10-18T00:00:00.000Z', operation: 'create', status: 'queued', writerCapability: 'visual-metadata-v3' }], scope);
    api.createMap.mockReturnValue(new Promise(() => {}));
    await open(); await click('[data-edit]');
    expect(loadPendingSync(scope)[0]).toMatchObject({ status: 'conflict', uncertainCreate: true, operation: 'create', doc: { nodes: [{ label: 'Server label edited' }] } });
    await reload(); await click('[data-remote-retry]');
    expect(api.createMap).toHaveBeenCalledTimes(1); expect(element('[data-editor]').getAttribute('data-conflict')).toBe('true');
    expect(element('[data-label]').textContent).toBe('Server label edited');
  });

  it('does not replay a known ACKed create when removing its durable sending marker fails', async () => {
    window.history.replaceState({}, '', '/app/dashboard'); await open(); failRemove = true;
    await click('[data-create]');
    expect(loadPendingSync(scope)[0]).toMatchObject({ operation: 'create', status: 'conflict', uncertainCreate: true });
    expect(api.createMap).toHaveBeenCalledTimes(1);
    await reload(); expect(api.createMap).toHaveBeenCalledTimes(1);
  });

  it.each(['create', 'duplicate', 'import'])('persists a sending marker before %s and does not POST if that write fails', async (action) => {
    window.history.replaceState({}, '', '/app/dashboard'); await open(); failSet.add('sync-outbox-v1');
    await click(`[data-${action}]`);
    expect(api.createMap).not.toHaveBeenCalled(); expect(element('[data-local-error]').textContent).not.toBe('');
  });

  it('ignores an old account PUT acknowledgement after logout and another user login', async () => {
    await open(); const resolveOld = deferUpdate(); await click('[data-edit]'); await click('[data-back]');
    const logout = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Logout'))!;
    await act(async () => logout.click()); await settle(); await click('[data-login]');
    const nextUserCache = window.localStorage.getItem('peta-community-documents-v1:next-user');
    await act(async () => resolveOld({ ok: true, map: { ...serverDoc, title: 'Old ACK', documentRevision: 8 } })); await settle();
    expect(window.localStorage.getItem('peta-community-documents-v1:next-user')).toBe(nextUserCache);
    expect(loadPendingSync(scope)).toHaveLength(1); expect(loadPendingSync('next-user')).toEqual([]);
  });

  it('ignores an old account direct-route response after switching accounts', async () => {
    await open();
    const missingId = 'ee95486c-7c12-4cf4-8c9d-ea1274cc0e1a';
    let complete!: (document: MapDocument) => void;
    api.fetchMap.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
    await act(async () => { window.history.pushState({}, '', `/app/map_${missingId}`); window.dispatchEvent(new PopStateEvent('popstate')); }); await settle();
    expect(api.fetchMap).toHaveBeenCalledWith(missingId);
    await act(async () => { window.history.pushState({}, '', '/app/dashboard'); window.dispatchEvent(new PopStateEvent('popstate')); }); await settle();
    const logout = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Logout'))!;
    await act(async () => logout.click()); await settle(); await click('[data-login]');
    const nextUserCache = window.localStorage.getItem('peta-community-documents-v1:next-user');
    await act(async () => complete({ ...serverDoc, mapId: missingId, title: 'Previous account document' })); await settle();
    expect(window.localStorage.getItem('peta-community-documents-v1:next-user')).toBe(nextUserCache);
    expect(host.textContent).not.toContain('Previous account document');
  });
});
