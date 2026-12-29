import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { register } from 'tsx/esm/api';

const dataRoot = await mkdtemp(path.join(tmpdir(), 'peta-auth-hardening-'));
process.env.DATA_ROOT = dataRoot;
process.env.STORAGE_DRIVER = 'file';
process.env.OWNER_EMAIL = 'owner@example.com';
process.env.OWNER_PASSWORD = 'owner-secret';
process.env.CORS_ORIGIN = 'http://127.0.0.1:3000';
register();

const { FileBackedStore } = await import('../../apps/api/src/store.ts');
const { server } = await import('../../apps/api/src/index.ts');
const store = new FileBackedStore();
const owner = await store.getUserByEmail('owner@example.com');
assert.ok(owner);

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const address = server.address();
assert.ok(address && typeof address === 'object');
const serverOrigin = `http://127.0.0.1:${address.port}`;

test.after(async () => {
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await rm(dataRoot, { recursive: true, force: true });
});

async function api(pathname, init = {}) {
  return fetch(`${serverOrigin}${pathname}`, init);
}

async function json(response) {
  return response.json();
}

function getSetCookies(response) {
  if (typeof response.headers.getSetCookie === 'function') {
    return response.headers.getSetCookie();
  }
  const header = response.headers.get('set-cookie') ?? '';
  return header ? [header] : [];
}

test('login rate limits repeated failures from the same client identity', async () => {
  const headers = {
    'content-type': 'application/json',
    'x-forwarded-for': '203.0.113.10',
    origin: 'http://127.0.0.1:3000',
  };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await api('/api/v1/auth/login', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email: 'owner@example.com', password: `wrong-${attempt}` }),
    });
    assert.equal(response.status, 401);
  }

  const blocked = await api('/api/v1/auth/login', {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: 'owner@example.com', password: 'wrong-final' }),
  });

  assert.equal(blocked.status, 429);
  assert.equal((await json(blocked)).code, 'AUTH_RATE_LIMITED');
  assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
});

test('login success returns session and csrf cookies', async () => {
  const response = await api('/api/v1/auth/login', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '203.0.113.11',
      origin: 'http://127.0.0.1:3000',
    },
    body: JSON.stringify({ email: 'owner@example.com', password: 'owner-secret' }),
  });

  assert.equal(response.status, 200);
  const setCookies = getSetCookies(response);
  assert.ok(setCookies.some((value) => /peta_session=/.test(value)));
  assert.ok(setCookies.some((value) => /peta_csrf=/.test(value)));
});

test('browser mutating requests require a matching csrf token', async () => {
  const session = await store.createSession(owner.userId, 'csrf-test-client', '203.0.113.13');
  const csrfToken = 'csrf-test-token';
  const goodHeaders = {
    'content-type': 'application/json',
    cookie: `peta_session=${session.sessionId}; peta_csrf=${csrfToken}`,
    'x-csrf-token': csrfToken,
    origin: 'http://127.0.0.1:3000',
  };

  const allowed = await api('/api/v1/auth/logout', {
    method: 'POST',
    headers: goodHeaders,
    body: JSON.stringify({ all: false }),
  });

  assert.equal(allowed.status, 200);

  const blockedSession = await store.createSession(owner.userId, 'csrf-test-client', '203.0.113.14');
  const blocked = await api('/api/v1/auth/logout', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `peta_session=${blockedSession.sessionId}; peta_csrf=${csrfToken}`,
      origin: 'http://127.0.0.1:3000',
    },
    body: JSON.stringify({ all: false }),
  });

  assert.equal(blocked.status, 403);
  assert.equal((await json(blocked)).type, 'urn:peta-community:error:csrf');
});
