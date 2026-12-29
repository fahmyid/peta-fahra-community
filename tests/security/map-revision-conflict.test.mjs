import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('map PUT route rejects stale document revisions before saving', async () => {
  const source = await readFile(new URL('../../apps/api/src/index.ts', import.meta.url), 'utf8');
  const route = source.indexOf("'/api/v1/maps/:id'");
  assert.ok(route > 0, 'map update route should exist');
  const expected = source.indexOf('expectedDocumentRevision(headers, body)', route);
  const conflict = source.indexOf('error instanceof DocumentRevisionConflictError', route);
  const save = source.indexOf('apiStore.saveMap(updated', route);
  assert.ok(expected > route, 'route should parse a document revision precondition');
  assert.ok(save > expected, 'route should pass the expected revision into saveMap');
  assert.ok(conflict > save, 'route should convert stale updates into HTTP 409');
});

test('PostgreSQL map save uses documentRevision in the write predicate', async () => {
  const source = await readFile(new URL('../../apps/api/src/postgres-store.ts', import.meta.url), 'utf8');
  const save = source.indexOf('async saveMap(document: MapDocument');
  assert.ok(save > 0, 'PostgreSQL saveMap should exist');
  const precheck = source.indexOf('current.documentRevision !== expectedRevision', save);
  const updateMany = source.indexOf('documentRevision: expectedRevision', save);
  const increment = source.indexOf('const nextRevision = current.documentRevision + 1', save);
  assert.ok(precheck > save, 'saveMap should reject known stale revisions');
  assert.ok(increment > precheck, 'saveMap should compute the next revision from the current row');
  assert.ok(updateMany > increment, 'saveMap should use revision in the atomic update predicate');
});
