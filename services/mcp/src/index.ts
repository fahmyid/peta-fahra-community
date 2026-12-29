import { Elysia } from 'elysia';
import { createServer } from 'node:http';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const HOST = process.env.MCP_HOST ?? '127.0.0.1';
const PORT = Number(process.env.MCP_PORT ?? '3400');
const API_BASE_URL = (process.env.API_BASE_URL ?? 'http://127.0.0.1:3200').replace(/\/$/, '');
const MCP_TOKEN = process.env.MCP_API_TOKEN?.trim() ?? '';
const LEGACY_TOKEN_ENABLED = process.env.MCP_ENABLE_LEGACY_TOKEN === 'true';
const API_AUTH_HEADER = process.env.OWNER_API_HEADER?.trim() || 'x-owner-token';
const API_AUTH_TOKEN = process.env.MCP_API_UPSTREAM_TOKEN?.trim() || process.env.OWNER_API_TOKEN?.trim() || '';
const SCOPED_TOKEN = /^peta_mcp_[a-f0-9]{64}$/;
const MAX_BODY_BYTES = Math.max(16 * 1024, Number.parseInt(process.env.MCP_MAX_REQUEST_BODY_BYTES ?? '', 10) || 1024 * 1024);
const MCP_PROTOCOL_VERSION = '2025-03-26';
const startedAt = new Date().toISOString();

const tools = [
  {
    name: 'maps.list',
    description: 'List maps in the authenticated workspace.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'maps.get',
    description: 'Get a complete map document by id.',
    inputSchema: {
      type: 'object', required: ['mapId'],
      properties: { mapId: { type: 'string', minLength: 1 } }, additionalProperties: false,
    },
  },
  {
    name: 'maps.create',
    description: 'Create a map in the authenticated workspace.',
    inputSchema: {
      type: 'object', required: ['title'],
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 120 },
        layout: { type: 'string', enum: ['mindmap', 'list', 'org_chart'] },
      }, additionalProperties: false,
    },
  },
  {
    name: 'maps.update',
    description: 'Update a map with a partial top-level patch while preserving omitted MapDocument fields.',
    inputSchema: {
      type: 'object', required: ['mapId', 'payload'],
      properties: {
        mapId: { type: 'string', minLength: 1 },
        payload: { type: 'object', minProperties: 1 },
      }, additionalProperties: false,
    },
  },
  {
    name: 'maps.delete',
    description: 'Move a map to trash (recoverable; does not permanently purge it).',
    inputSchema: {
      type: 'object', required: ['mapId'],
      properties: { mapId: { type: 'string', minLength: 1 } }, additionalProperties: false,
    },
  },
] as const;

export const mcpContract = {
  service: 'peta-mcp',
  transport: 'Streamable HTTP',
  protocolVersion: MCP_PROTOCOL_VERSION,
  auth: 'Bearer workspace credential',
  tools: tools.map((tool) => tool.name),
  startedAt,
} as const;

type JsonRpcId = string | number | null;
type JsonRpcRequest = {
  jsonrpc?: unknown;
  id?: JsonRpcId;
  method?: unknown;
  params?: Record<string, unknown>;
};

class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function constantTimeEqual(first: Buffer, second: Buffer): boolean {
  return first.length === second.length && timingSafeEqual(first, second);
}

type ApiCredential = { bearer: string } | { legacy: true };

async function authenticate(request: Request): Promise<ApiCredential | null> {
  const authorization = request.headers.get('authorization')?.trim() ?? '';
  if (!authorization.toLowerCase().startsWith('bearer ')) return null;
  const token = authorization.slice(7).trim();
  if (SCOPED_TOKEN.test(token)) {
    const response = await fetch(`${API_BASE_URL}/api/v1/internal/mcp-auth`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new ApiError(response.status, 'MCP authentication unavailable');
    return { bearer: token };
  }
  if (token && LEGACY_TOKEN_ENABLED && MCP_TOKEN && API_AUTH_TOKEN && constantTimeEqual(sha256(token), sha256(MCP_TOKEN))) {
    return { legacy: true };
  }
  return null;
}

async function callApi(credential: ApiCredential, path: string, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json');
  if ('bearer' in credential) {
    headers.set('authorization', `Bearer ${credential.bearer}`);
  } else {
    headers.set(API_AUTH_HEADER, API_AUTH_TOKEN);
  }
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    redirect: 'error',
  });
  const raw = (await response.json().catch(() => ({}))) as unknown;
  if (!response.ok) {
    const message =
      typeof raw === 'object' && raw && 'error' in raw && typeof raw.error === 'string'
        ? raw.error
        : `API request failed with status ${response.status}`;
    throw new ApiError(response.status, message);
  }
  return raw;
}

function invalidParams(id: JsonRpcId, message: string): Response {
  return Response.json({ jsonrpc: '2.0', id, error: { code: -32602, message } });
}

function methodNotFound(id: JsonRpcId, method: string): Response {
  return Response.json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
}

function toolResult(id: JsonRpcId, value: unknown, isError = false): Response {
  return Response.json({
    jsonrpc: '2.0', id,
    result: {
      content: [{ type: 'text', text: JSON.stringify(value) }],
      structuredContent: value,
      ...(isError ? { isError: true } : {}),
    },
  });
}

function getString(args: Record<string, unknown>, key: string): string | null {
  const value = args[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function getMapId(args: Record<string, unknown>, name: string): string {
  const mapId = getString(args, 'mapId');
  if (!mapId || mapId === '.' || mapId === '..') throw new Error(`${name} requires a valid mapId`);
  return mapId;
}

function mapPath(mapId: string): string {
  return `/api/v1/maps/${encodeURIComponent(mapId)}`;
}

async function executeTool(credential: ApiCredential, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'maps.list') {
    // MCP clients validate structuredContent as an object. Keep the array
    // inside a named field so OpenClaw and other clients can consume it.
    return { maps: await callApi(credential, '/api/v1/maps') };
  }

  if (name === 'maps.get') {
    return callApi(credential, mapPath(getMapId(args, name)));
  }

  if (name === 'maps.create') {
    const title = getString(args, 'title');
    if (!title) throw new Error('maps.create requires title');
    const layout = args.layout;
    if (layout !== undefined && !['mindmap', 'list', 'org_chart'].includes(String(layout))) {
      throw new Error('maps.create layout is invalid');
    }
    return callApi(credential, '/api/v1/maps', {
      method: 'POST',
      body: JSON.stringify({ title, ...(layout ? { layout } : {}) }),
    });
  }

  if (name === 'maps.update') {
    const mapId = getMapId(args, name);
    const path = mapPath(mapId);
    const payload = args.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('maps.update requires an object payload');
    }
    const current = await callApi(credential, path);
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      throw new Error('Current map document is invalid');
    }
    const envelope = current as Record<string, unknown>;
    const currentDocument = envelope.map && typeof envelope.map === 'object' && !Array.isArray(envelope.map)
      ? envelope.map as Record<string, unknown>
      : envelope;
    const revision = typeof currentDocument.documentRevision === 'number' ? currentDocument.documentRevision : undefined;
    const completeDocument = { ...currentDocument, ...(payload as Record<string, unknown>), mapId };
    return callApi(credential, path, {
      method: 'PUT',
      headers: {
        ...(revision !== undefined ? { 'If-Match': String(revision) } : {}),
        'X-Request-Id': `mcp-${randomUUID()}`,
      },
      body: JSON.stringify(completeDocument),
    });
  }

  if (name === 'maps.delete') {
    return callApi(credential, mapPath(getMapId(args, name)), { method: 'DELETE' });
  }

  throw new Error(`Unsupported tool: ${name}`);
}

async function handleJsonRpc(body: unknown, request: Request): Promise<Response> {
  let credential: ApiCredential | null;
  try {
    credential = await authenticate(request);
  } catch {
    return Response.json({ error: 'MCP authentication unavailable' }, { status: 503 });
  }
  if (!credential) {
    return Response.json(
      { error: 'Unauthorized' },
      { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="peta-mcp"' } },
    );
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } });
  }
  const message = body as JsonRpcRequest;
  const id = message.id ?? null;
  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return Response.json({ jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid JSON-RPC request' } });
  }
  if (message.method === 'notifications/initialized') return new Response(null, { status: 202 });
  if (message.method === 'ping') return Response.json({ jsonrpc: '2.0', id, result: {} });

  if (message.method === 'initialize') {
    const requested = message.params?.protocolVersion;
    const protocolVersion = typeof requested === 'string' && ['2024-11-05', '2025-03-26'].includes(requested)
      ? requested : MCP_PROTOCOL_VERSION;
    return Response.json({
      jsonrpc: '2.0', id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'peta-community-mcp', version: '1.0.0' },
      },
    });
  }
  if (message.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id, result: { tools } });

  if (message.method === 'tools/call') {
    const params = message.params ?? {};
    const name = params.name;
    const args = params.arguments === undefined ? {} : params.arguments;
    if (typeof name !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) {
      return invalidParams(id, 'tools/call requires name and object arguments');
    }
    if (!mcpContract.tools.includes(name as (typeof mcpContract.tools)[number])) return methodNotFound(id, name);
    try {
      return toolResult(id, await executeTool(credential, name, args as Record<string, unknown>));
    } catch (error) {
      const messageText = error instanceof Error ? error.message : 'Tool execution failed';
      return toolResult(id, { error: messageText }, true);
    }
  }
  return methodNotFound(id, message.method);
}

async function readiness(): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const response = await fetch(`${API_BASE_URL}/health/ready`, { signal: AbortSignal.timeout(2500) });
    const api = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const ok = response.ok && api.ok === true;
    return {
      status: ok ? 200 : 503,
      body: {
        ok, service: 'peta-mcp', status: ok ? 'ready' : 'degraded',
        dependencies: { api: ok ? 'ready' : 'unavailable', authentication: 'configured' },
        transport: mcpContract.transport, tools: mcpContract.tools, timestamp: new Date().toISOString(),
      },
    };
  } catch {
    return {
      status: 503,
      body: {
        ok: false, service: 'peta-mcp', status: 'degraded',
        dependencies: { api: 'unavailable', authentication: 'configured' },
        transport: mcpContract.transport, tools: mcpContract.tools, timestamp: new Date().toISOString(),
      },
    };
  }
}

const liveResponse = () => Response.json({
  ok: true, service: 'peta-mcp', status: 'healthy', timestamp: new Date().toISOString(),
});
const postOnly = () => new Response(null, { status: 405, headers: { Allow: 'POST' } });

const app = new Elysia()
  .get('/health/live', liveResponse)
  .get('/health/ready', async () => {
    const result = await readiness();
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  })
  .get('/mcp/health/live', liveResponse)
  .get('/mcp/health/ready', async () => {
    const result = await readiness();
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  })
  .get('/mcp', postOnly)
  .delete('/mcp', postOnly)
  .get('/', postOnly)
  .delete('/', postOnly)
  // The root fallback keeps the service safe behind proxies that strip a path prefix.
  .post('/mcp', async ({ body, request }) => handleJsonRpc(body, request))
  .post('/', async ({ body, request }) => handleJsonRpc(body, request));

const httpServer = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  const declaredLength = Number.parseInt(String(request.headers['content-length'] ?? ''), 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    response.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    response.end(JSON.stringify({ error: 'Request body too large' }));
    return;
  }
  let bodyBytes = 0;
  let oversized = false;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bodyBytes += buffer.length;
    if (bodyBytes > MAX_BODY_BYTES) {
      oversized = true;
      break;
    }
    chunks.push(buffer);
  }
  if (oversized) {
    response.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    response.end(JSON.stringify({ error: 'Request body too large' }));
    request.destroy();
    return;
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers[name] = value;
    else if (Array.isArray(value)) headers[name] = value.join(',');
  }
  const init: RequestInit = { method: request.method ?? 'GET', headers };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = Buffer.concat(chunks);
  const incomingUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? `${HOST}:${PORT}`}`);
  try {
    const result = await app.fetch(new Request(incomingUrl, init));
    const body = Buffer.from(await result.arrayBuffer());
    const responseHeaders: Record<string, string> = { 'cache-control': 'no-store' };
    result.headers.forEach((value, key) => { responseHeaders[key] = value; });
    response.writeHead(result.status, responseHeaders);
    response.end(body);
  } catch {
    response.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    response.end(JSON.stringify({ error: 'MCP service error' }));
  }
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  httpServer.listen(PORT, HOST, () => console.log(`peta-mcp ready at http://${HOST}:${PORT}/mcp`));
}

export { httpServer };
const shutdown = () => { httpServer.close(); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
