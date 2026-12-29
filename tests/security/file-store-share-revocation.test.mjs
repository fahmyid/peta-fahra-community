import assert from 'node:assert/strict';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { register } from 'tsx/esm/api';

test('share revocation confirms only after the file is replaced and survives a new API process', async (t) => {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'peta-share-revoke-fixture-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, 'api-state.json');
  const ownerToken = 'owner-token-for-revocation-fixture';
  Object.assign(process.env, {
    DATA_ROOT: directory,
    STORAGE_DRIVER: 'file',
    OWNER_EMAIL: 'revoke-owner@example.test',
    OWNER_API_TOKEN: ownerToken,
  });
  register();
  const { app } = await import('../../apps/api/src/index.ts');
  const call = (route, init) => app.fetch(new Request('http://127.0.0.1' + route, init));
  const headers = { 'content-type': 'application/json', 'x-owner-token': ownerToken };
  const share = async () => {
    const result = await call('/api/v1/share', {
      method: 'POST', headers, body: JSON.stringify({ mapId: 'map_demo_root', role: 'viewer' }),
    });
    assert.equal(result.status, 200);
    return (await result.json()).token;
  };
  const token = await share();
  const controlToken = await share();
  const status = (issuedToken) => `/api/v1/share/${issuedToken}/status`;
  const revoke = (issuedToken) => call(`/api/v1/share/${issuedToken}/revoke`, { method: 'POST', headers });
  assert.equal((await call(status(token))).status, 200);
  const before = await fs.readFile(statePath, 'utf8');

  const originalRename = fs.rename;
  let blockReplacement = true;
  let failedWrites = 0;
  const replace = t.mock.method(fs, 'rename', async (from, to) => {
    if (to === statePath && blockReplacement) {
      failedWrites += 1;
      throw Object.assign(new Error('Simulated failure replacing state'), { code: 'EIO' });
    }
    return originalRename(from, to);
  });

  const first = await revoke(token);
  assert.equal(first.status, 500);
  assert.equal(await fs.readFile(statePath, 'utf8'), before);
  assert.equal((await call(status(token))).status, 404);
  assert.equal((await call(status(controlToken))).status, 200);

  const failedRetry = await revoke(token);
  assert.equal(failedRetry.status, 500, 'Retry cannot confirm revocation while replacement still fails');
  assert.equal(failedWrites, 2);
  assert.equal(await fs.readFile(statePath, 'utf8'), before);

  blockReplacement = false;
  const retries = await Promise.all([revoke(token), revoke(token)]);
  for (const response of retries) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  }
  replace.mock.restore();
  const saved = JSON.parse(await fs.readFile(statePath, 'utf8'));
  const baseline = JSON.parse(before);
  const revokedKey = Object.keys(saved.shareLinks).find((key) => saved.shareLinks[key].token === token);
  assert.ok(revokedKey);
  const firstRevocation = saved.shareLinks[revokedKey].revokedAt;
  assert.ok(Number.isFinite(Date.parse(firstRevocation)));
  baseline.shareLinks[revokedKey].revokedAt = firstRevocation;
  assert.deepEqual(saved, baseline, 'Retry preserves the existing map, control link and other state');
  assert.deepEqual(await (await revoke(token)).json(), { ok: true });
  assert.equal(JSON.parse(await fs.readFile(statePath, 'utf8')).shareLinks[revokedKey].revokedAt, firstRevocation);

  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-'], {
    env: { ...process.env, TEST_REVOKED_SHARE: token, TEST_CONTROL_SHARE: controlToken },
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  const waitForExit = once(child, 'exit');
  child.stdin.end(`
    import assert from 'node:assert/strict';
    import { app } from './apps/api/src/index.ts';
    const status = async (token) => (await app.fetch(new Request('http://127.0.0.1/api/v1/share/' + token + '/status'))).status;
    assert.equal(await status(process.env.TEST_REVOKED_SHARE), 404);
    assert.equal(await status(process.env.TEST_CONTROL_SHARE), 200);
  `);
  assert.deepEqual(await waitForExit, [0, null]);
});
