import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { register } from 'tsx/esm/api';

const dataRoot = await mkdtemp(path.join(tmpdir(), 'peta-document-rollout-'));
process.env.DATA_ROOT = dataRoot;
process.env.STORAGE_DRIVER = 'file';
process.env.OWNER_EMAIL = 'rollout-owner@example.test';
process.env.OWNER_PASSWORD = 'rollout-owner-test-password';
process.env.OWNER_API_TOKEN = 'rollout-owner-test-token';
process.env.CORS_ORIGIN = 'http://127.0.0.1:3000';
register();
const { createRoot, DEFAULT_HIERARCHY_LINE } = await import('../../packages/document-schema/src/index.ts');
const { addChild } = await import('../../packages/editor-core/src/index.ts');
const { FileBackedStore } = await import('../../apps/api/src/store.ts');
const { removesVisualMetadata, supportsVisualMetadata } = await import('../../apps/api/src/document-rollout.ts');
const seed = new FileBackedStore();
const stranger = await seed.createUser({ email: 'rollout-stranger@example.test', displayName: 'Other workspace', password: 'rollout-stranger-test-password' });
const session = await seed.createSession(stranger.userId, 'rollout-test', '127.0.0.1');
const { server } = await import('../../apps/api/src/index.ts');
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const origin = `http://127.0.0.1:${server.address().port}`;
const owner = { 'content-type': 'application/json', 'x-owner-token': process.env.OWNER_API_TOKEN };
const capable = { ...owner, 'x-peta-document-capabilities': 'visual-metadata-v2' };
const sizeCapable = { ...owner, 'x-peta-document-capabilities': 'visual-metadata-v3' };
const api = (route, init = {}) => fetch(origin + route, init);

test.after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await rm(dataRoot, { recursive: true, force: true });
  test.mock.restoreAll();
});

function fixture(visual = true) {
  let doc = createRoot('rollout_fixture', 'Compatibility fixture');
  doc = addChild(doc, doc.nodes[0].id).document;
  doc.nodes[1].label = 'Retained node';
  if (visual) {
    doc.nodes[1].style.preset = 'outline';
    doc.nodes[1].visualRecipe = null;
    doc.nodes[1].hierarchyLine = { ...DEFAULT_HIERARCHY_LINE, path: 'elbow' };
    doc.nodes[1].inheritChildColor = false;
    doc.hierarchyLine = { ...DEFAULT_HIERARCHY_LINE, pattern: 'dotted' };
    doc.editorPreferences = { ...doc.editorPreferences, visualRecipe: 'technical' };
  }
  return doc;
}

async function create(visual = true) {
  const response = await api('/api/v1/maps', { method: 'POST', headers: owner, body: JSON.stringify({ document: fixture(visual) }) });
  assert.equal(response.status, 200);
  return (await response.json()).map;
}
async function read(mapId) {
  const response = await api(`/api/v1/maps/${mapId}`, { headers: owner });
  assert.equal(response.status, 200);
  return response.text();
}
async function versions(mapId) {
  return (await api(`/api/v1/maps/${mapId}/versions`, { headers: owner })).text();
}
const save = (doc, headers = owner) => api(`/api/v1/maps/${doc.mapId}`, { method: 'PUT', headers, body: JSON.stringify(doc) });

test('v2 and headerless writers cannot erase manual sizing; v3 can explicitly reset it', async () => {
  let doc = await create(false);
  doc.nodes[1].style = { ...doc.nodes[1].style, sizeMode: 'manual', width: 400, minHeight: 180 };
  const resized = await save(doc, sizeCapable);
  assert.equal(resized.status, 200);
  doc = (await resized.json()).map;
  assert.equal(doc.nodes[1].style.sizeMode, 'manual');
  const before = await read(doc.mapId), history = await versions(doc.mapId);
  const reset = structuredClone(doc);
  delete reset.nodes[1].style.sizeMode;
  for (const headers of [owner, capable, { ...owner, 'x-peta-document-capabilities': 'visual-metadata-v30' }]) {
    const blocked = await save(reset, headers);
    assert.equal(blocked.status, 428);
    assert.equal(await read(doc.mapId), before);
    assert.equal(await versions(doc.mapId), history);
  }
  for (const field of ['width', 'minHeight']) {
    const oldRecalculation = structuredClone(doc);
    oldRecalculation.nodes[1].style[field] += 25;
    assert.equal((await save(oldRecalculation, capable)).status, 428);
    assert.equal(await read(doc.mapId), before);
  }
  const strangerResponse = await save(reset, { 'content-type': 'application/json', 'x-peta-document-capabilities': 'visual-metadata-v3', cookie: `peta_session=${session.sessionId}; peta_csrf=rollout-csrf`, 'x-csrf-token': 'rollout-csrf', origin: 'http://127.0.0.1:3000' });
  assert.equal(strangerResponse.status, 404);
  assert.equal(await read(doc.mapId), before);
  const result = await save(reset, sizeCapable);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).map.nodes[1].style.sizeMode, undefined);
});

test('headerless automation preserving manual sizing can update content without claiming a new capability', async () => {
  let doc = await create(false);
  doc.nodes[1].style.sizeMode = 'manual';
  doc = (await (await save(doc, sizeCapable)).json()).map;
  doc.title = 'Preserved manual sizing';
  const result = await save(doc, owner);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).map.nodes[1].style.sizeMode, 'manual');
});

const omissions = [
  ['node preset', (doc) => { delete doc.nodes[1].style.preset; }],
  ['explicit null recipe', (doc) => { delete doc.nodes[1].visualRecipe; }],
  ['node hierarchy line', (doc) => { delete doc.nodes[1].hierarchyLine; }],
  ['explicit false color inheritance', (doc) => { delete doc.nodes[1].inheritChildColor; }],
  ['map hierarchy line', (doc) => { delete doc.hierarchyLine; }],
  ['map recipe preference', (doc) => { delete doc.editorPreferences.visualRecipe; }],
];
for (const [name, omit] of omissions.filter(([name]) => name !== 'map hierarchy line')) {
  test(`headerless replacement cannot erase ${name} or mutate stored document/history`, async () => {
    const doc = await create();
    const before = await read(doc.mapId), history = await versions(doc.mapId);
    omit(doc);
    const response = await save(doc);
    assert.equal(response.status, 428);
    assert.equal((await response.json()).code, 'DOCUMENT_CLIENT_RELOAD_REQUIRED');
    assert.equal(await read(doc.mapId), before);
    assert.equal(await versions(doc.mapId), history);
  });
}

test('the guard detects all six kinds on actual replacement documents and matches only exact capability tokens', () => {
  const current = fixture();
  assert.equal(removesVisualMetadata(current, structuredClone(current)), false);
  for (const [name, omit] of omissions) {
    const replacement = structuredClone(current);
    omit(replacement);
    assert.equal(removesVisualMetadata(current, replacement), true, name);
  }
  assert.equal(supportsVisualMetadata('future-feature, visual-metadata-v2'), true);
  for (const value of [undefined, null, '', 'visual-metadata-v1', 'visual-metadata-v20', 'prefix-visual-metadata-v2']) assert.equal(supportsVisualMetadata(value), false);
});

test('an old-reader-shaped round trip stripping all six fields is rejected with an actionable reload error', async () => {
  const doc = await create();
  const before = await read(doc.mapId);
  for (const [, omit] of omissions) omit(doc);
  doc.title = 'Unsaved old-tab edit';
  const response = await save(doc, { ...owner, 'x-peta-document-capabilities': 'visual-metadata-v10' });
  assert.equal(response.status, 428);
  const error = await response.json();
  assert.equal(error.code, 'DOCUMENT_CLIENT_RELOAD_REQUIRED');
  assert.match(error.error, /Muat ulang halaman/);
  assert.equal(await read(doc.mapId), before);
});

test('headerless MCP/CLI replacements preserving visual metadata may edit ordinary content', async () => {
  const doc = await create();
  doc.title = 'Preserved automation edit';
  doc.nodes[1].label = 'Changed label';
  delete doc.documentRevision;
  const response = await save(doc);
  assert.equal(response.status, 200);
  const saved = (await response.json()).map;
  assert.equal(saved.nodes[1].label, doc.nodes[1].label);
  assert.equal(saved.nodes[1].visualRecipe, null);
  assert.equal(saved.nodes[1].inheritChildColor, false);
  assert.equal(saved.nodes[1].style.preset, 'outline');
  assert.equal(saved.documentRevision, 2);
});

test('the briefly released v1 client cannot erase metadata, while its preserving saves still work', async () => {
  const doc = await create();
  const before = await read(doc.mapId);
  const oldDraft = structuredClone(doc);
  for (const [, omit] of omissions) omit(oldDraft);
  const headers = { ...owner, 'x-peta-document-capabilities': 'visual-metadata-v1' };
  assert.equal((await save(oldDraft, headers)).status, 428);
  assert.equal(await read(doc.mapId), before);
  doc.title = 'Preserving v1 edit';
  assert.equal((await save(doc, headers)).status, 200);
});

test('headerless old-format maps and intentional node deletions continue to save', async () => {
  const legacy = await create(false);
  legacy.title = 'Legacy edit';
  assert.equal((await save(legacy)).status, 200);
  const modern = await create();
  modern.nodes = modern.nodes.slice(0, 1);
  const response = await save(modern);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).map.nodes.length, 1);
});

test('existing partial-PUT merge preserves top-level visual metadata when it is omitted', async () => {
  const doc = await create();
  const response = await api(`/api/v1/maps/${doc.mapId}`, { method: 'PUT', headers: owner, body: JSON.stringify({ title: 'Partial automation edit' }) });
  assert.equal(response.status, 200);
  const saved = (await response.json()).map;
  assert.deepEqual(saved.hierarchyLine, doc.hierarchyLine);
  assert.deepEqual(saved.editorPreferences, doc.editorPreferences);
  assert.deepEqual(saved.nodes, doc.nodes);
  delete saved.hierarchyLine;
  const omittedLine = await save(saved);
  assert.equal(omittedLine.status, 200);
  assert.deepEqual((await omittedLine.json()).map.hierarchyLine, doc.hierarchyLine);
});

test('a capable fresh client may reset node visual fields and map recipe preference, while stale revisions still conflict', async () => {
  const doc = await create();
  const stale = structuredClone(doc);
  for (const [, omit] of omissions) omit(doc);
  const response = await save(doc, { ...capable, 'x-peta-document-capabilities': 'future-feature, visual-metadata-v2' });
  assert.equal(response.status, 200);
  const saved = (await response.json()).map;
  assert.equal(saved.nodes[1].style.preset, undefined);
  assert.equal(saved.nodes[1].visualRecipe, undefined);
  assert.equal(saved.nodes[1].hierarchyLine, undefined);
  assert.equal(saved.nodes[1].inheritChildColor, undefined);
  assert.deepEqual(saved.hierarchyLine, stale.hierarchyLine);
  assert.equal(saved.editorPreferences?.visualRecipe, undefined);
  const staleResponse = await save(stale, capable);
  assert.equal(staleResponse.status, 409);
  assert.equal(JSON.parse(await read(doc.mapId)).documentRevision, saved.documentRevision);
});

test('a headerless save is revision-bound if a capable write adds metadata after the compatibility read', async () => {
  const doc = await create(false);
  const originalSave = FileBackedStore.prototype.saveMap;
  let inserted = false;
  const hook = test.mock.method(FileBackedStore.prototype, 'saveMap', async function (document, actor, workspace, expectedRevision) {
    if (document.mapId === doc.mapId && !inserted) {
      inserted = true;
      const newer = structuredClone(document);
      newer.title = 'Concurrent capable save';
      newer.nodes[1].inheritChildColor = true;
      await originalSave.call(this, newer, actor, workspace, expectedRevision);
    }
    return originalSave.call(this, document, actor, workspace, expectedRevision);
  });
  try {
    delete doc.documentRevision;
    doc.title = 'Old headerless save';
    const response = await save(doc);
    assert.equal(response.status, 409);
    assert.equal(inserted, true);
    const stored = JSON.parse(await read(doc.mapId));
    assert.equal(stored.title, 'Concurrent capable save');
    assert.equal(stored.nodes[1].inheritChildColor, true);
    assert.equal(stored.documentRevision, 2);
  } finally {
    hook.mock.restore();
  }
});

test('authorization and workspace boundaries precede the compatibility guard even with a capability header', async () => {
  const doc = await create(), before = await read(doc.mapId);
  for (const [, omit] of omissions) omit(doc);
  const anonymous = await save(doc, { 'content-type': 'application/json', 'x-peta-document-capabilities': 'visual-metadata-v1' });
  assert.equal(anonymous.status, 401);
  const forbidden = await save(doc, {
    'content-type': 'application/json', cookie: `peta_session=${session.sessionId}; peta_csrf=rollout-csrf`,
    'x-csrf-token': 'rollout-csrf', origin: 'http://127.0.0.1:3000',
  });
  assert.equal(forbidden.status, 404);
  assert.notEqual((await forbidden.json()).code, 'DOCUMENT_CLIENT_RELOAD_REQUIRED');
  assert.equal(await read(doc.mapId), before);
});

test('server-generated link commands and explicit version restores retain their existing semantics', async () => {
  const legacy = await create(false);
  const history = await (await api(`/api/v1/maps/${legacy.mapId}/versions`, { headers: owner })).json();
  const initialVersion = history.versions[0].id;
  const modern = { ...legacy, ...fixture(), mapId: legacy.mapId, documentRevision: legacy.documentRevision };
  assert.equal((await save(modern, capable)).status, 200);
  const linked = await api(`/api/v1/maps/${legacy.mapId}/nodes/${modern.nodes[0].id}/links`, { method: 'POST', headers: owner, body: JSON.stringify({ url: 'https://example.com/rollout', title: 'Reference' }) });
  assert.equal(linked.status, 200);
  const linkedDoc = (await linked.json()).map;
  assert.equal(linkedDoc.nodes[1].inheritChildColor, false);
  assert.equal(linkedDoc.nodes[1].visualRecipe, null);
  const restored = await api(`/api/v1/maps/${legacy.mapId}/versions/${initialVersion}/restore`, { method: 'POST', headers: owner });
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).map.nodes[1].style.preset, undefined);
});

test('credentialed CORS preflight permits the capability header for a configured browser origin', async () => {
  const response = await api('/api/v1/maps/rollout-cors', { method: 'OPTIONS', headers: {
    origin: 'http://127.0.0.1:3000', 'access-control-request-method': 'PUT',
    'access-control-request-headers': 'content-type,if-match,x-peta-document-capabilities,x-csrf-token',
  } });
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://127.0.0.1:3000');
  assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
  assert.match(response.headers.get('access-control-allow-headers'), /x-peta-document-capabilities/i);
});

test('long node notes and labels persist through the map save API', async () => {
  const longText = 'pindah kontrakan dengan perusahaan yang masih sama di bidang website seo jualan obat herbal, pada waktu saat itu saya hanya punya vespa px warna orange, ada kekosongan dalam diri akhirnya saya memutuskan untuk mencoba mesantren pasaran ke daerah jonggol cikalong cianjur selama 1 bulan, bulan syawal kembali ke tasik dan pada saat itu ada marketplace baru bernama shopee dan tokopedia, saya coba ulik jualan dropship dari tokped ke shopee dan sebaliknya sampai punya hanya 1 tim dengan 2 orang karyawan. tololnya saya saat itu tidak memaksimalkan peluang tersebut malah sibuk main gak jelas tidak berorientasi.';
  assert.ok(longText.length > 500);
  const document = await create(false);
  document.nodes[1].label = longText;
  document.nodes[1].notes = longText;

  const saved = await save(document, sizeCapable);
  assert.equal(saved.status, 200);
  const persisted = (await saved.json()).map;
  assert.equal(persisted.nodes[1].label, longText);
  assert.equal(persisted.nodes[1].notes, longText);

  const reloaded = await api(`/api/v1/maps/${document.mapId}`, { headers: owner });
  assert.equal(reloaded.status, 200);
  const reloadedDocument = await reloaded.json();
  assert.equal(reloadedDocument.nodes[1].label, longText);
  assert.equal(reloadedDocument.nodes[1].notes, longText);

  persisted.nodes[1].label = 'x'.repeat(10_000);
  const boundary = await save(persisted, sizeCapable);
  assert.equal(boundary.status, 200);
  const boundaryDocument = (await boundary.json()).map;
  assert.equal(boundaryDocument.nodes[1].label.length, 10_000);

  boundaryDocument.nodes[1].label = 'x'.repeat(10_001);
  const rejected = await save(boundaryDocument, sizeCapable);
  assert.equal(rejected.status, 400);
  const unchanged = JSON.parse(await read(document.mapId));
  assert.equal(unchanged.nodes[1].label.length, 10_000);
  assert.equal(unchanged.documentRevision, boundaryDocument.documentRevision);
});
