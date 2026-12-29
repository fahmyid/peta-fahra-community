import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const apiSource = await readFile(new URL('../../apps/api/src/index.ts', import.meta.url), 'utf8');
const webSource = await readFile(new URL('../../apps/web/src/App.tsx', import.meta.url), 'utf8');
const storeSource = await readFile(new URL('../../apps/api/src/store.ts', import.meta.url), 'utf8');
const pgSource = await readFile(new URL('../../apps/api/src/postgres-store.ts', import.meta.url), 'utf8');

test('admin user endpoints authorize with user:manage before mutating accounts', () => {
  for (const route of ["'/api/v1/admin/users'", "'/api/v1/admin/users/:userId'"]) {
    const index = apiSource.indexOf(route);
    assert.ok(index >= 0, `route ${route} missing`);
    const auth = apiSource.indexOf("requirePermission(headers, 'user:manage')", index);
    assert.ok(auth > index, `${route} must require user:manage`);
  }
});

test('admin user endpoints block modifying the owner row from the panel', () => {
  for (const [src, guard] of [[storeSource, "role !== 'user'"], [pgSource, "role !== 'USER'"]]) {
    assert.ok(src.includes(guard));
    assert.match(src, /Akun owner tidak dapat diubah dari panel/);
    assert.match(src, /Akun owner tidak dapat dihapus dari panel/);
  }
});

test('password reset on user-edit revokes the existing sessions', () => {
  assert.match(storeSource, /updateUser\(userId: string, patch: UpdateUserInput\)/);
  assert.match(pgSource, /updateUser\(userId: string, patch: UpdateUserInput\)/);
  assert.match(pgSource, /session\.updateMany\(\{ where: \{ userId, revokedAt: null \}/);
});

test('login path rehydrates managed users so the panel does not reset to zero', () => {
  const handleLogin = webSource.indexOf('const handleLogin = async');
  const refreshManaged = webSource.indexOf('refreshManagedUsers()', handleLogin);
  const refreshAll = webSource.indexOf('refreshAll()', handleLogin);
  assert.ok(handleLogin >= 0);
  assert.ok(refreshManaged > handleLogin);
  assert.ok(refreshAll > handleLogin);
});

test('logout clears managed users state to avoid stale identity bleed', () => {
  const handleLogout = webSource.indexOf('const handleLogout = async');
  const clear = webSource.indexOf('setManagedUsers([])', handleLogout);
  assert.ok(handleLogout >= 0);
  assert.ok(clear > handleLogout);
});
