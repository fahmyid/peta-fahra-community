import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { register } from 'tsx/esm/api';

const dataRoot = await mkdtemp(path.join(tmpdir(), 'peta-stored-svg-security-'));
process.env.DATA_ROOT = dataRoot;
process.env.STORAGE_DRIVER = 'file';
process.env.OWNER_API_TOKEN = 'stored-svg-owner-token';
register();

const {
  DocumentValidationError,
  normalizeMapDocument,
} = await import('../../packages/document-schema/src/index.ts');
const {
  drawingToSvg,
  drawingToSvgElement,
  documentToSvg,
  nodeShapeToSvg,
} = await import('../../packages/drawing-engine/src/index.ts');
const { FileBackedStore } = await import('../../apps/api/src/store.ts');
const { app } = await import('../../apps/api/src/index.ts');

test.after(async () => {
  await rm(dataRoot, { recursive: true, force: true });
});

async function api(pathname, init = {}) {
  return app.fetch(new Request(`http://127.0.0.1${pathname}`, init));
}

async function payload(response) {
  return response.json();
}

function ownerJson(body) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-owner-token': 'stored-svg-owner-token' },
    body: JSON.stringify(body),
  };
}

test('canonical strict validation rejects hostile geometry, CSS values, and unbounded collections', () => {
  const storeDocument = normalizeMapDocument({
    schemaVersion: 1,
    mapId: 'strict-map',
    title: 'Strict map',
    layout: 'mindmap',
    theme: 'minimal',
    nodes: [{
      id: 'root', parentId: null, order: 0, label: 'Root', x: 0, y: 0,
      collapsed: false, manual: false,
      style: { color: '#00b8a9', textColor: '#071014', shape: 'rounded', fontSize: 16, width: 160, minHeight: 52 },
    }],
    connectors: [],
    drawings: [],
    updatedAt: '2026-09-01T00:00:00.000Z',
  });
  const validLegacy = {
    ...storeDocument,
    editorPreferences: {},
    nodes: [{ ...storeDocument.nodes[0], link: 'https://example.test', style: { ...storeDocument.nodes[0].style, color: '#AABBCC' } }],
  };
  assert.deepEqual(normalizeMapDocument(validLegacy, { mode: 'legacy' }), validLegacy);

  assert.throws(
    () => normalizeMapDocument({ ...storeDocument, nodes: [{ ...storeDocument.nodes[0], x: '0" onload="alert(1)' }] }),
    (error) => error instanceof DocumentValidationError && error.path === 'nodes[0].x',
  );
  assert.throws(
    () => normalizeMapDocument({ ...storeDocument, drawings: [{
      id: 'drawing', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, rotation: 0,
      color: 'url(javascript:alert(1))', opacity: 1,
    }] }),
    (error) => error instanceof DocumentValidationError && error.path === 'drawings[0].color',
  );
  assert.throws(
    () => normalizeMapDocument({ ...storeDocument, connectors: Array.from({ length: 10_001 }, (_, index) => ({
      id: `c-${index}`, sourceId: 'root', targetId: 'root', color: '#ffffff', dashed: false, arrow: false,
    })) }),
    (error) => error instanceof DocumentValidationError && error.path === 'connectors',
  );
});

test('drawing and node SVG serializers emit only bounded data in fixed attributes', () => {
  const hostile = {
    id: 'unsafe" onload="alert(1)',
    type: 'text',
    x: '0" onload="alert(1)',
    y: Number.POSITIVE_INFINITY,
    width: 10,
    height: 10,
    rotation: '0)" onclick="alert(1)',
    color: '#fff" onload="alert(1)',
    fill: 'url(javascript:alert(1))',
    opacity: '1" onload="alert(1)',
    text: '</text><script>alert(1)</script><foreignObject onload="alert(1)">',
  };
  const markup = drawingToSvg(hostile);
  assert.doesNotMatch(markup, /<script|<foreignObject|"\s+(?:onload|onclick)=|javascript:/i);
  assert.match(markup, /x="0"/);
  assert.match(markup, /opacity="1"/);
  assert.match(markup, /&lt;\/text&gt;&lt;script&gt;/);

  const element = drawingToSvgElement(hostile);
  const inspect = (entry) => {
    assert.match(entry.tag, /^(?:circle|ellipse|g|image|line|path|polygon|polyline|rect|text)$/);
    for (const name of Object.keys(entry.attributes)) assert.doesNotMatch(name, /^on/i);
    for (const child of entry.children ?? []) inspect(child);
  };
  inspect(element);

  const shapeMarkup = nodeShapeToSvg({
    shape: 'rounded',
    x: '0" onload="alert(1)',
    y: Number.NaN,
    width: Number.POSITIVE_INFINITY,
    height: 50,
    fill: 'url(javascript:alert(1))',
    stroke: '#fff" onclick="alert(1)',
    strokeWidth: '1" onload="alert(1)',
    className: 'safe onload="alert(1)',
  });
  assert.doesNotMatch(shapeMarkup, /\sonload=|\sonclick=|javascript:|NaN|Infinity/i);
  assert.match(shapeMarkup, /class="safe"/);
});

test('PUT rejects hostile geometry with structured 400 and never persists it into map or share retrieval', async () => {
  const seedStore = new FileBackedStore();
  const [map] = await seedStore.listMaps();
  assert.ok(map);

  const hostile = structuredClone(map);
  hostile.drawings.push({
    id: 'stored-attack', type: 'rectangle', x: '0" onload="alert(1)', y: 0,
    width: 80, height: 50, rotation: 0, color: '#ffffff', opacity: 1,
  });
  const rejected = await api(`/api/v1/maps/${encodeURIComponent(map.mapId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-owner-token': 'stored-svg-owner-token' },
    body: JSON.stringify(hostile),
  });
  const rejection = await payload(rejected);
  assert.equal(rejected.status, 400);
  assert.equal(rejection.code, 'DOCUMENT_INVALID');
  assert.match(rejection.error, /drawings\[0\]\.x|drawings\[\d+\]\.x/);

  const persisted = await new FileBackedStore().getMap(map.mapId);
  assert.ok(persisted);
  assert.equal(persisted.drawings.some((drawing) => drawing.id === 'stored-attack'), false);

  const shareResponse = await api('/api/v1/share', ownerJson({ mapId: map.mapId, role: 'viewer' }));
  const share = await payload(shareResponse);
  assert.equal(shareResponse.status, 200);
  const publicResponse = await api(`/api/v1/share/${share.token}/status`);
  const publicBody = await payload(publicResponse);
  assert.equal(publicResponse.status, 200);
  assert.equal(publicBody.mapId, map.mapId);
  assert.equal('doc' in publicBody, false);
  const sharedDocument = await new FileBackedStore().getShareByToken(share.token);
  assert.equal(sharedDocument.doc.drawings.some((drawing) => drawing.id === 'stored-attack'), false);
});

test('literal hostile text remains data while editor/viewer export cannot create executable SVG', async () => {
  const store = new FileBackedStore();
  const [map] = await store.listMaps();
  assert.ok(map);
  const literal = '</text><script>alert(1)</script><foreignObject onload="alert(1)">';
  const updated = structuredClone(map);
  updated.nodes[0].label = literal;
  updated.drawings.push({
    id: 'literal" onload="alert(1)', type: 'text', x: 20, y: 30,
    width: 100, height: 30, rotation: 0, color: '#ffffff', opacity: 1, text: literal,
  });
  const saved = await store.saveMap(updated);
  assert.equal(saved.nodes[0].label, literal);
  assert.equal((await new FileBackedStore().getMap(map.mapId))?.nodes[0]?.label, literal);

  const exportResponse = await api('/api/v1/export/svg', ownerJson(saved));
  const exported = await payload(exportResponse);
  assert.equal(exportResponse.status, 200);
  assert.doesNotMatch(exported.svg, /<script|<foreignObject|"\s+(?:onload|onclick)=|javascript:/i);
  assert.match(exported.svg, /&lt;\/text&gt;&lt;script&gt;/);
  assert.doesNotThrow(() => documentToSvg(saved));

  const rendererSource = await readFile(path.resolve('apps/web/src/components/StoredSvgRenderer.tsx'), 'utf8');
  assert.doesNotMatch(rendererSource, /dangerouslySetInnerHTML/);
  assert.match(rendererSource, /drawingToSvgElement/);
  assert.match(rendererSource, /nodeShapeToSvgElement/);
});

test('legacy file documents are normalized before editor/share reads and persisted without executable fields', async () => {
  const seedStore = new FileBackedStore();
  const [map] = await seedStore.listMaps();
  assert.ok(map);
  const statePath = path.join(dataRoot, 'api-state.json');
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  state.maps[map.mapId].drawings.push({
    id: 'legacy-hostile', type: 'rectangle', x: '0" onload="alert(1)', y: Number.NaN,
    width: Number.POSITIVE_INFINITY, height: 40, rotation: 0,
    color: '#fff" onload="alert(1)', fill: 'url(javascript:alert(1))', opacity: 2,
  });
  await writeFile(statePath, JSON.stringify(state, null, 2), 'utf8');

  const reloaded = new FileBackedStore();
  const normalized = await reloaded.getMap(map.mapId);
  assert.ok(normalized);
  const drawing = normalized.drawings.find((entry) => entry.id === 'legacy-hostile');
  assert.ok(drawing);
  assert.deepEqual(
    { x: drawing.x, y: drawing.y, width: drawing.width, color: drawing.color, fill: drawing.fill, opacity: drawing.opacity },
    { x: 0, y: 0, width: 0, color: '#f2f7fb', fill: 'none', opacity: 1 },
  );
  const svg = documentToSvg(normalized);
  assert.doesNotMatch(svg, /"\s+onload=|javascript:|="(?:NaN|Infinity)"/i);
});
