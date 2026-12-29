import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const apiSource = await readFile(new URL('../../apps/api/src/index.ts', import.meta.url), 'utf8');

test('trash purge authorizes with purge permission before mutating storage', () => {
  const route = apiSource.indexOf("'/api/v1/trash/purge'");
  const authorization = apiSource.indexOf("requirePermission(headers, 'purge:write')", route);
  const mutation = apiSource.indexOf('apiStore.purgeTrash(mapIds, workspaceScope(principal))', route);
  assert.ok(route >= 0);
  assert.ok(authorization > route);
  assert.ok(mutation > authorization);
});

test('trash purge validates a bounded request before mutating storage', () => {
  const route = apiSource.indexOf("'/api/v1/trash/purge'");
  const bounds = apiSource.indexOf('mapIds.length > 500', route);
  const mutation = apiSource.indexOf('apiStore.purgeTrash(mapIds, workspaceScope(principal))', route);
  assert.ok(bounds > route);
  assert.ok(mutation > bounds);
});
