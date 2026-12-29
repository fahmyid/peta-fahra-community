import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { register } from 'tsx/esm/api';

const dataRoot = await mkdtemp(path.join(tmpdir(), 'peta-public-share-boundary-'));
process.env.DATA_ROOT = dataRoot;
process.env.STORAGE_DRIVER = 'file';
process.env.OWNER_API_TOKEN = 'boundary-owner-token';
process.env.CORS_ORIGIN = 'https://allowed-cors.example.test,*,not-an-origin';
process.env.PRIVATE_HOST = 'private-cors.example.test';
process.env.SHARE_HOST = 'https://share-cors.example.test';
process.env.PETA_WEB_PREVIEW_URL = 'http://127.0.0.1:4301';
register();

const { FileBackedStore, SHARE_PASSWORD_MAX_LENGTH, SHARE_TOKEN_MAX_LENGTH } = await import('../../apps/api/src/store.ts');
const { PublicSharePasswordLimiter, publicShareRateKey } = await import('../../apps/api/src/share-security.ts');
const { resolveExportDrawingImages } = await import('../../apps/api/src/export-assets.ts');
const store = new FileBackedStore();
const [map] = await store.listMaps();
assert.ok(map);

const legacyEditor = await store.createShare({ mapId: map.mapId, role: 'editor', password: 'correct-password' });
const expired = await store.createShare({
  mapId: map.mapId,
  role: 'viewer',
  expiresAt: '2020-01-01T00:00:00.000Z',
});
const revoked = await store.createShare({ mapId: map.mapId, role: 'viewer' });
await store.revokeShare(revoked.token);
const revocable = await store.createShare({ mapId: map.mapId, role: 'viewer' });
const limited = await store.createShare({ mapId: map.mapId, role: 'viewer', password: 'rate-limit-password' });
const rawLimited = await store.createShare({ mapId: map.mapId, role: 'viewer', password: 'raw-rate-limit-password' });

const { app, server } = await import('../../apps/api/src/index.ts');
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const address = server.address();
assert.ok(address && typeof address === 'object');
const serverOrigin = `http://127.0.0.1:${address.port}`;

test.after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await rm(dataRoot, { recursive: true, force: true });
});

async function api(pathname, init = {}) {
  return app.fetch(new Request(`http://127.0.0.1${pathname}`, init));
}

async function payload(response) {
  return response.json();
}

test('API CORS reflects only configured, deployed, and local browser origins', async () => {
  const allowedOrigins = [
    'https://allowed-cors.example.test',
    'https://private-cors.example.test',
    'https://share-cors.example.test',
    'http://127.0.0.1:3000',
    'http://localhost:3100',
    'http://127.0.0.1:4301',
  ];

  for (const origin of allowedOrigins) {
    const response = await api('/health/live', { headers: { origin } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    assert.equal(response.headers.get('vary'), 'Origin');
  }
});

test('API CORS does not reflect a foreign origin or approve its credentialed preflight', async () => {
  const origin = 'https://attacker.invalid';
  const response = await api('/health/live', { headers: { origin } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(response.headers.get('vary'), 'Origin');

  const preflight = await api('/api/v1/maps', {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  assert.equal(preflight.headers.get('vary'), 'Origin');
});

test('raw attachment routes apply the same API origin allowlist', async () => {
  const pathname = '/api/v1/attachments/not-a-real-attachment/content';
  const allowedOrigin = 'http://127.0.0.1:3000';
  const allowed = await fetch(`${serverOrigin}${pathname}`, { headers: { origin: allowedOrigin } });
  assert.equal(allowed.status, 401);
  assert.equal(allowed.headers.get('access-control-allow-origin'), allowedOrigin);
  assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(allowed.headers.get('vary'), 'Origin');

  const foreign = await fetch(`${serverOrigin}${pathname}`, { headers: { origin: 'https://attacker.invalid' } });
  assert.equal(foreign.status, 401);
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  assert.equal(foreign.headers.get('access-control-allow-credentials'), null);
  assert.equal(foreign.headers.get('vary'), 'Origin');
});

test('SVG export authorizes map access and never serializes private attachment endpoints or credentials', async () => {
  const unauthorizedDocument = structuredClone(map);
  unauthorizedDocument.drawings.push({
    id: 'missing-image',
    type: 'image',
    attachmentId: 'private-image-id',
    x: 0,
    y: 0,
    width: 120,
    height: 80,
    rotation: 0,
    color: '#ffffff',
    opacity: 1,
  });

  const unauthorized = await api('/api/v1/export/svg', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(unauthorizedDocument),
  });
  assert.equal(unauthorized.status, 401);

  const authorized = await api('/api/v1/export/svg', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-owner-token': 'boundary-owner-token' },
    body: JSON.stringify(map),
  });
  const body = await payload(authorized);
  assert.equal(authorized.status, 200);
  assert.equal(authorized.headers.get('cache-control'), 'private, no-store');
  assert.doesNotMatch(body.svg, /\/api\/v1\/attachments\//);
  assert.doesNotMatch(body.svg, /boundary-owner-token|attachment:/);
});

test('API export asset resolver scopes every embedded image to the document map', async () => {
  const document = structuredClone(map);
  document.drawings.push({
    id: 'embedded-image', type: 'image', attachmentId: 'asset-one',
    x: 0, y: 0, width: 120, height: 80, rotation: 0, color: '#ffffff', opacity: 1,
  });
  const calls = [];
  const resolved = await resolveExportDrawingImages(document, async (attachmentId, mapId) => {
    calls.push([attachmentId, mapId]);
    return 'data:image/png;base64,iVBORw0KGgo=';
  });
  assert.deepEqual(calls, [['asset-one', document.mapId]]);
  assert.equal(resolved['asset-one'], 'data:image/png;base64,iVBORw0KGgo=');
  assert.doesNotMatch(resolved['asset-one'], /\/api\/|token/i);
  await assert.rejects(
    resolveExportDrawingImages(document, async () => '/api/v1/attachments/asset-one/content?token=secret'),
    /tidak menghasilkan gambar tertanam yang aman/,
  );
});

test('share status is private, minimal, and normalizes a legacy editor link to viewer-only', async () => {
  const response = await api(`/api/v1/share/${legacyEditor.token}/status`, {
    headers: { 'x-share-password': 'correct-password', 'user-agent': 'status-success' },
  });
  const body = await payload(response);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(body.role, 'viewer');
  assert.equal(body.accessMode, 'read-only');
  assert.deepEqual(body.capabilities, { mapRead: true, mapWrite: false, commentWrite: false });
  assert.equal(body.mapId, map.mapId);
  assert.equal(body.updatedAt, map.updatedAt);
  assert.equal('token' in body, false);
  assert.equal('doc' in body, false);
  assert.equal('attachments' in body, false);
});

test('share states are structured, non-cacheable, and revoked links do not disclose their history', async () => {
  const required = await api(`/api/v1/share/${legacyEditor.token}/status`, {
    headers: { 'user-agent': 'required-state' },
  });
  const incorrect = await api(`/api/v1/share/${legacyEditor.token}/status`, {
    headers: { 'x-share-password': 'incorrect', 'user-agent': 'incorrect-state' },
  });
  const expiredResponse = await api(`/api/v1/share/${expired.token}/status`, {
    headers: { 'user-agent': 'expired-state' },
  });
  const revokedResponse = await api(`/api/v1/share/${revoked.token}/status`, {
    headers: { 'user-agent': 'revoked-state' },
  });
  const invalidResponse = await api('/api/v1/share/not-a-real-token/status', {
    headers: { 'user-agent': 'invalid-state' },
  });

  assert.deepEqual([required.status, (await payload(required)).code], [401, 'SHARE_PASSWORD_REQUIRED']);
  assert.deepEqual([incorrect.status, (await payload(incorrect)).code], [401, 'SHARE_PASSWORD_INCORRECT']);
  assert.deepEqual([expiredResponse.status, (await payload(expiredResponse)).code], [410, 'SHARE_EXPIRED']);
  assert.deepEqual([revokedResponse.status, (await payload(revokedResponse)).code], [404, 'SHARE_UNAVAILABLE']);
  assert.deepEqual([invalidResponse.status, (await payload(invalidResponse)).code], [404, 'SHARE_UNAVAILABLE']);
  for (const response of [required, incorrect, expiredResponse, revokedResponse, invalidResponse]) {
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
});

test('GET and unlock share failures also carry private no-store headers', async () => {
  for (const suffix of ['', '/unlock']) {
    const response = await api(`/api/v1/share/${legacyEditor.token}${suffix}`, {
      ...(suffix ? { method: 'POST' } : {}),
      headers: { 'user-agent': `cache-failure-${suffix || 'get'}` },
    });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal((await payload(response)).code, 'SHARE_PASSWORD_REQUIRED');
  }
});

test('oversized public credentials fail at the route boundary with structured states', async () => {
  const tokenResponse = await api(`/api/v1/share/${'x'.repeat(SHARE_TOKEN_MAX_LENGTH + 1)}/status`, {
    headers: { 'user-agent': 'oversized-token' },
  });
  const passwordResponse = await api(`/api/v1/share/${legacyEditor.token}/status`, {
    headers: {
      'x-share-password': 'x'.repeat(SHARE_PASSWORD_MAX_LENGTH + 1),
      'user-agent': 'oversized-password',
    },
  });

  assert.deepEqual([tokenResponse.status, (await payload(tokenResponse)).code], [404, 'SHARE_UNAVAILABLE']);
  assert.deepEqual([passwordResponse.status, (await payload(passwordResponse)).code], [401, 'SHARE_PASSWORD_INCORRECT']);
});

test('share creation rejects an oversized password as validation, not as a missing map', async () => {
  const response = await api('/api/v1/share', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-owner-token': 'boundary-owner-token' },
    body: JSON.stringify({
      mapId: map.mapId,
      role: 'viewer',
      password: 'x'.repeat(SHARE_PASSWORD_MAX_LENGTH + 1),
    }),
  });
  const body = await payload(response);

  assert.equal(response.status, 400);
  assert.equal(body.code, 'SHARE_PASSWORD_INVALID');
  assert.match(body.error, /Password maksimal/);
});

test('password failures receive bounded backoff before another KDF attempt', async () => {
  const headers = { 'x-share-password': 'wrong-password', 'user-agent': 'rate-limit-client' };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await api(`/api/v1/share/${limited.token}/status`, { headers });
    assert.equal(response.status, 401);
    assert.equal((await payload(response)).code, 'SHARE_PASSWORD_INCORRECT');
  }

  const blocked = await api(`/api/v1/share/${limited.token}/status`, { headers });
  assert.equal(blocked.status, 429);
  assert.equal((await payload(blocked)).code, 'SHARE_RATE_LIMITED');
  assert.match(blocked.headers.get('retry-after') ?? '', /^\d+$/);
  assert.equal(blocked.headers.get('cache-control'), 'private, no-store');
});

test('revoke requires owner authorization and takes effect only after an authorized request', async () => {
  const denied = await api(`/api/v1/share/${revocable.token}/revoke`, { method: 'POST' });
  assert.equal(denied.status, 401);
  assert.equal((await api(`/api/v1/share/${revocable.token}/status`)).status, 200);

  const allowed = await api(`/api/v1/share/${revocable.token}/revoke`, {
    method: 'POST',
    headers: { 'x-owner-token': 'boundary-owner-token' },
  });
  assert.equal(allowed.status, 200);
  assert.deepEqual(await payload(allowed), { ok: true });

  const afterRevoke = await api(`/api/v1/share/${revocable.token}/status`);
  assert.equal(afterRevoke.status, 404);
  assert.equal((await payload(afterRevoke)).code, 'SHARE_UNAVAILABLE');
});

test('raw shared attachment responses enforce private cache and the same password backoff', async () => {
  const attachmentPath = `/api/v1/share/${rawLimited.token}/attachments/missing/content`;
  const required = await fetch(`${serverOrigin}${attachmentPath}`);
  assert.equal(required.status, 401);
  assert.equal(required.headers.get('cache-control'), 'private, no-store');
  assert.equal((await required.json()).code, 'SHARE_PASSWORD_REQUIRED');

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(`${serverOrigin}${attachmentPath}`, {
      headers: { 'x-share-password': 'wrong-password', 'user-agent': `rotating-agent-${attempt}` },
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'SHARE_PASSWORD_INCORRECT');
  }
  const blocked = await fetch(`${serverOrigin}${attachmentPath}`, {
    headers: { 'x-share-password': 'wrong-password', 'user-agent': 'another-agent' },
  });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('cache-control'), 'private, no-store');
  assert.match(blocked.headers.get('retry-after') ?? '', /^\d+$/);
  assert.equal((await blocked.json()).code, 'SHARE_RATE_LIMITED');
});

test('the in-memory limiter stays bounded and successful validation can clear a key', () => {
  const limiter = new PublicSharePasswordLimiter(2, 60_000, 2, 8_000);
  limiter.registerFailure('first', 0);
  limiter.registerFailure('first', 1);
  assert.equal(limiter.check('first', 1).limited, true);
  limiter.clear('first');
  assert.equal(limiter.check('first', 1).limited, false);

  limiter.registerFailure('second', 2);
  limiter.registerFailure('third', 3);
  limiter.registerFailure('fourth', 4);
  assert.equal(limiter.size, 2);
});

test('rate keys bind to token and network identity, not a rotatable user-agent', () => {
  const first = publicShareRateKey('token', new Headers({
    'x-forwarded-for': '203.0.113.5',
    'user-agent': 'first-agent',
  }));
  const rotated = publicShareRateKey('token', new Headers({
    'x-forwarded-for': '203.0.113.5',
    'user-agent': 'rotated-agent',
  }));
  const otherAddress = publicShareRateKey('token', new Headers({
    'x-forwarded-for': '203.0.113.6',
    'user-agent': 'first-agent',
  }));

  assert.equal(first, rotated);
  assert.notEqual(first, otherAddress);
});
