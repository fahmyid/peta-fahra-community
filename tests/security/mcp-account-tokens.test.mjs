import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { register } from 'tsx/esm/api';

const owner = { email: 'owner@example.test', password: 'owner-qa-fixture' };
const member = { email: 'member@example.test', password: 'member-qa-fixture' };
const frontend = 'http://127.0.0.1:3000';
const accountPath = '/api/v1/account/mcp-tokens';
const mapsPath = '/api/v1/maps';

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

function bearer(token) {
  return { authorization: `Bearer ${token}` };
}

test('browser-managed MCP credentials are workspace-scoped, hashed, and revocable', async (context) => {
  const postgresUrl = process.env.PETA_MCP_TEST_DATABASE_URL;
  if (postgresUrl) {
    const database = new URL(postgresUrl);
    assert.equal(database.hostname, '127.0.0.1', 'Use a local disposable PostgreSQL instance');
    assert.match(database.pathname, /^\/peta_mcp_qa_[a-z0-9_]+$/, 'Use a disposable QA database');
    process.env.DATABASE_URL = postgresUrl;
  }
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'peta-mcp-account-'));
  context.after(() => rm(dataRoot, { recursive: true, force: true }));
  Object.assign(process.env, {
    DATA_ROOT: dataRoot,
    STORAGE_DRIVER: postgresUrl ? 'postgres' : 'file',
    OWNER_EMAIL: owner.email,
    OWNER_PASSWORD: owner.password,
    OWNER_API_TOKEN: 'legacy-upstream-qa-fixture',
    CORS_ORIGIN: frontend,
    MCP_PUBLIC_HOST: 'mcp.example.test',
    MCP_ENABLE_LEGACY_TOKEN: 'false',
  });
  register();
  const { AttachmentStore } = await import('../../apps/api/src/attachment-store.ts');
  context.mock.method(AttachmentStore.prototype, 'hydrateDocumentReferences', async (document) => document);
  context.mock.method(AttachmentStore.prototype, 'reconcileDocument', async () => undefined);
  context.mock.method(AttachmentStore.prototype, 'reconcileVersionAttachments', async () => undefined);

  const { server } = await import('../../apps/api/src/index.ts');
  const apiOrigin = await listen(server);
  context.after(() => close(server));
  process.env.API_BASE_URL = apiOrigin;
  const { httpServer } = await import('../../services/mcp/src/index.ts');
  const mcpOrigin = await listen(httpServer);
  context.after(() => close(httpServer));

  function api(route, headers = {}, method = 'GET', body) {
    return fetch(`${apiOrigin}${route}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function login(credentials) {
    const response = await api('/api/v1/auth/login', { origin: frontend }, 'POST', credentials);
    assert.equal(response.status, 200);
    const cookies = response.headers.getSetCookie().map((value) => value.split(';')[0]);
    assert.ok(cookies.some((cookie) => cookie.startsWith('peta_session=')));
    const csrf = cookies.find((cookie) => cookie.startsWith('peta_csrf='))?.slice('peta_csrf='.length);
    assert.ok(csrf);
    return { origin: frontend, cookie: cookies.join('; '), 'x-csrf-token': csrf };
  }

  function rpc(token, method, params) {
    return fetch(`${mcpOrigin}/mcp`, {
      method: 'POST',
      headers: { ...bearer(token), 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  }

  async function call(token, name, args) {
    const response = await rpc(token, 'tools/call', { name, arguments: args });
    assert.equal(response.status, 200);
    const { result } = await response.json();
    return result;
  }

  async function issue(headers, label) {
    const response = await api(accountPath, headers, 'POST', { label });
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { token, ...metadata } = await response.json();
    assert.match(token, /^peta_mcp_[a-f0-9]{64}$/);
    assert.deepEqual(Object.keys(metadata).sort(), ['createdAt', 'id', 'label']);
    assert.equal(metadata.label, label);
    return { token, metadata };
  }

  const ownerBrowser = await login(owner);
  const createdUser = await api('/api/v1/admin/users', ownerBrowser, 'POST', { ...member, displayName: 'Member' });
  assert.equal(createdUser.status, 201);
  assert.equal((await createdUser.json()).user.role, 'user');
  const memberBrowser = await login(member);

  const legacy = { 'x-owner-token': process.env.OWNER_API_TOKEN };
  const withoutCsrf = { ...ownerBrowser, 'x-csrf-token': '', ...legacy };
  assert.equal((await api(accountPath)).status, 401);
  assert.equal((await api(accountPath, legacy, 'POST', { label: 'Denied' })).status, 401);
  assert.equal((await api(accountPath, withoutCsrf, 'POST', { label: 'Denied' })).status, 403);
  assert.equal((await api(accountPath, { ...ownerBrowser, origin: 'https://untrusted.example' }, 'POST', { label: 'Denied' })).status, 403);

  const ownerKey = await issue(ownerBrowser, 'Codex');
  const memberKey = await issue(memberBrowser, 'Hermes');
  assert.notEqual(ownerKey.token, memberKey.token);
  for (const [browser, key] of [[ownerBrowser, ownerKey], [memberBrowser, memberKey]]) {
    const response = await api(accountPath, browser);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { endpoint: 'https://mcp.example.test/mcp', tokens: [key.metadata] });
  }

  let persisted;
  if (postgresUrl) {
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient();
    try {
      persisted = await prisma.apiKey.findMany({ where: { id: { in: [ownerKey.metadata.id, memberKey.metadata.id] } }, include: { scopes: true } });
      assert.ok(persisted.every((entry) => entry.scopes.some(({ scope }) => scope === 'mcp:maps:crud')));
    } finally {
      await prisma.$disconnect();
    }
  } else {
    persisted = JSON.parse(await readFile(path.join(dataRoot, 'api-state.json'), 'utf8')).mcpTokens;
  }
  assert.equal(persisted.length, 2);
  for (const key of [ownerKey, memberKey]) {
    assert.equal(JSON.stringify(persisted).includes(key.token), false);
    const entry = persisted.find(({ id }) => id === key.metadata.id);
    assert.equal(entry?.keyHash ?? entry?.tokenHash, createHash('sha256').update(key.token).digest('hex'));
  }

  assert.equal((await api(accountPath, bearer(ownerKey.token))).status, 401);
  assert.equal((await api(accountPath, bearer(ownerKey.token), 'POST', { label: 'Denied' })).status, 401);
  assert.equal((await api('/api/v1/admin/users', bearer(ownerKey.token))).status, 403);
  assert.equal((await api('/api/v1/trash', bearer(ownerKey.token))).status, 401);

  const ownerMap = (await call(ownerKey.token, 'maps.create', { title: 'Owner map' })).structuredContent.map;
  const memberMap = (await call(memberKey.token, 'maps.create', { title: 'Member map' })).structuredContent.map;
  for (const [key, browser, map, otherMap] of [[ownerKey, ownerBrowser, ownerMap, memberMap], [memberKey, memberBrowser, memberMap, ownerMap]]) {
    const listed = (await call(key.token, 'maps.list', {})).structuredContent.maps;
    const browserMaps = await (await api(mapsPath, browser)).json();
    assert.deepEqual(listed.map(({ mapId }) => mapId), browserMaps.map(({ mapId }) => mapId));
    assert.ok(listed.some(({ mapId }) => mapId === map.mapId));
    assert.ok(!listed.some(({ mapId }) => mapId === otherMap.mapId));
    assert.equal((await call(key.token, 'maps.get', { mapId: map.mapId })).structuredContent.title, map.title);
    assert.equal((await call(key.token, 'maps.get', { mapId: otherMap.mapId })).isError, true);
    assert.equal((await call(key.token, 'maps.update', { mapId: otherMap.mapId, payload: { title: 'Denied' } })).isError, true);
    assert.equal((await call(key.token, 'maps.delete', { mapId: otherMap.mapId })).isError, true);
    assert.equal((await api(`${mapsPath}/${map.mapId}/versions`, bearer(key.token))).status, 401);
    const title = `${map.title} updated`;
    assert.equal((await call(key.token, 'maps.update', { mapId: map.mapId, payload: { title } })).structuredContent.ok, true);
    assert.equal((await call(key.token, 'maps.get', { mapId: map.mapId })).structuredContent.title, title);
  }

  const ownerKeyRoute = `${accountPath}/${ownerKey.metadata.id}`;
  assert.equal((await api(ownerKeyRoute, memberBrowser, 'DELETE')).status, 200);
  assert.equal((await api(ownerKeyRoute, withoutCsrf, 'DELETE')).status, 403);
  assert.equal((await rpc(ownerKey.token, 'tools/list')).status, 200);
  assert.equal((await call(ownerKey.token, 'maps.delete', { mapId: ownerMap.mapId })).structuredContent.deletedId, ownerMap.mapId);
  assert.equal((await call(ownerKey.token, 'maps.get', { mapId: ownerMap.mapId })).isError, true);
  const trash = await api('/api/v1/trash', ownerBrowser);
  assert.deepEqual((await trash.json()).map(({ mapId }) => mapId), [ownerMap.mapId]);
  assert.equal((await call(memberKey.token, 'maps.delete', { mapId: memberMap.mapId })).structuredContent.deletedId, memberMap.mapId);

  assert.equal((await api(ownerKeyRoute, ownerBrowser, 'DELETE')).status, 200);
  assert.deepEqual((await (await api(accountPath, ownerBrowser)).json()).tokens, []);
  assert.equal((await rpc(ownerKey.token, 'tools/list')).status, 401);
  assert.equal((await api(mapsPath, bearer(ownerKey.token))).status, 401);
  assert.equal((await rpc(memberKey.token, 'tools/list')).status, 200);
});
