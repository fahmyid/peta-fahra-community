import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const apiSource = await readFile(new URL('../../apps/api/src/index.ts', import.meta.url), 'utf8');
const schemaSource = await readFile(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8');

for (const [routeText, mutationText] of [
  ["'/api/v1/maps/:id/pin'", 'apiStore.setMapPinned(params.id, body.pinned, workspaceScope(principal))'],
  ["'/api/v1/maps/:id/archive'", 'apiStore.archiveMap(params.id, workspaceScope(principal))'],
  ["'/api/v1/archive/:id/restore'", 'apiStore.restoreArchivedMap(params.id, workspaceScope(principal))'],
]) {
  test(`${routeText} authorizes before mutating map library state`, () => {
    const route = apiSource.indexOf(routeText);
    const authorization = apiSource.indexOf("requirePermission(headers, 'map:write')", route);
    const mutation = apiSource.indexOf(mutationText, route);
    assert.ok(route >= 0);
    assert.ok(authorization > route);
    assert.ok(mutation > authorization);
  });
}

test('pin and archive are storage metadata, not document-schema fields', () => {
  const mapModel = schemaSource.slice(schemaSource.indexOf('model Map {'), schemaSource.indexOf('model Version {'));
  assert.match(mapModel, /pinnedAt\s+DateTime\?/);
  assert.match(mapModel, /archivedAt\s+DateTime\?/);
});
