import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { register } from 'tsx/esm/api';

test('MCP authenticated CRUD uses API authorization and recoverable delete', async () => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'peta-mcp-'));
  Object.assign(process.env, { DATA_ROOT: dataRoot, STORAGE_DRIVER: 'file', OWNER_API_TOKEN: 'mcp-test-owner', MCP_API_TOKEN: 'mcp-test-client', MCP_ENABLE_LEGACY_TOKEN: 'true' });
  register();
  const { AttachmentStore } = await import('../../apps/api/src/attachment-store.ts');
  test.mock.method(AttachmentStore.prototype, 'hydrateDocumentReferences', async (document) => document);
  test.mock.method(AttachmentStore.prototype, 'reconcileDocument', async () => undefined);
  test.mock.method(AttachmentStore.prototype, 'reconcileVersionAttachments', async () => undefined);
  const { server } = await import('../../apps/api/src/index.ts');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.API_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  const { httpServer } = await import('../../services/mcp/src/index.ts');
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const rpc = async (name, args, token = 'mcp-test-client') => {
    const response = await fetch(`http://127.0.0.1:${httpServer.address().port}/mcp`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return { status: response.status, ...await response.json() };
  };
  try {
    assert.equal((await rpc('maps.create', { title: 'Denied' }, 'wrong')).status, 401);
    assert.equal((await rpc('maps.delete', { mapId: '' })).result.isError, true);
    const created = await rpc('maps.create', { title: 'MCP fixture' });
    assert.equal(created.result.structuredContent.ok, true);
    const mapId = created.result.structuredContent.map.mapId;
    assert.ok((await rpc('maps.list', {})).result.structuredContent.maps.some((map) => map.mapId === mapId));
    assert.equal((await rpc('maps.update', { mapId, payload: { title: 'Updated' } })).result.structuredContent.ok, true);
    assert.equal((await rpc('maps.get', { mapId })).result.structuredContent.title, 'Updated');
    assert.equal((await rpc('maps.delete', { mapId }, 'wrong')).status, 401);
    assert.equal((await rpc('maps.delete', { mapId })).result.structuredContent.deletedId, mapId);
    assert.equal((await rpc('maps.get', { mapId })).result.isError, true);
    assert.equal((await rpc('maps.delete', { mapId })).result.isError, true);
    const trash = await fetch(`${process.env.API_BASE_URL}/api/v1/trash`, { headers: { 'x-owner-token': 'mcp-test-owner' } });
    assert.ok((await trash.json()).some((map) => map.mapId === mapId));
  } finally {
    await Promise.all([server, httpServer].map((instance) => new Promise((resolve) => instance.close(resolve))));
    test.mock.restoreAll();
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('scoped MCP authenticates every request and forwards only the workspace bearer', async () => {
  const token = `peta_mcp_${'a'.repeat(64)}`;
  const calls = [];
  let authStatus = 204;
  const api = createServer((request, response) => {
    calls.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      ownerToken: request.headers['x-owner-token'],
    });
    if (request.url === '/api/v1/internal/mcp-auth') {
      response.writeHead(authStatus).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end('[]');
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
  process.env.API_BASE_URL = `http://127.0.0.1:${api.address().port}`;
  delete process.env.MCP_ENABLE_LEGACY_TOKEN;
  register();
  const { httpServer } = await import('../../services/mcp/src/index.ts?scoped');
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  function rpc(method, params, bearer = token) {
    return fetch(`http://127.0.0.1:${httpServer.address().port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}`, 'x-owner-token': 'attacker-controlled' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  }

  try {
    assert.equal((await rpc('tools/list', {}, 'mcp-test-client')).status, 401);
    assert.equal(calls.length, 0);
    const stream = await fetch(`http://127.0.0.1:${httpServer.address().port}/mcp`);
    assert.equal(stream.status, 405);
    assert.equal(stream.headers.get('allow'), 'POST');
    assert.equal((await rpc('initialize')).status, 200);
    assert.deepEqual((await (await rpc('ping')).json()).result, {});
    assert.equal((await rpc('tools/list')).status, 200);
    const listed = await rpc('tools/call', { name: 'maps.list' });
    assert.deepEqual((await listed.json()).result.structuredContent, { maps: [] });
    const rejectedId = await rpc('tools/call', { name: 'maps.get', arguments: { mapId: '..' } });
    assert.equal((await rejectedId.json()).result.isError, true);
    authStatus = 401;
    assert.equal((await rpc('tools/call', { name: 'maps.list' })).status, 401);
    authStatus = 500;
    assert.equal((await rpc('tools/list')).status, 503);
    assert.deepEqual(calls.map(({ url }) => url), [
      '/api/v1/internal/mcp-auth',
      '/api/v1/internal/mcp-auth',
      '/api/v1/internal/mcp-auth',
      '/api/v1/internal/mcp-auth',
      '/api/v1/maps',
      '/api/v1/internal/mcp-auth',
      '/api/v1/internal/mcp-auth',
      '/api/v1/internal/mcp-auth',
    ]);
    assert.ok(calls.every((call) => call.method === 'GET' && call.authorization === `Bearer ${token}` && call.ownerToken === undefined));
  } finally {
    await Promise.all([api, httpServer].map((instance) => new Promise((resolve) => instance.close(resolve))));
  }
});
