// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiRequestError,
  archiveMap,
  createMap,
  fetchMap,
  fetchShareMap,
  fetchShareStatus,
  fetchSharedAttachment,
  createShareToken,
  isApiConnectivityError,
  purgeTrashMaps,
  resolveApiBaseUrl,
  restoreArchivedMap,
  setMapPinned,
  updateMap,
} from './api';
import { createDocumentFromTemplate } from './templates';

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = 'peta_csrf=; Max-Age=0; path=/';
});

function headerValue(init: RequestInit | undefined, name: string): string | null {
  if (!init?.headers) return null;
  return new Headers(init.headers as HeadersInit).get(name);
}

describe('map create API contract', () => {
  it('sends the complete template document instead of title-only data', async () => {
    const template = createDocumentFromTemplate('Project Plan');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, map: template }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await createMap({ title: template.title, layout: template.layout, document: template });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(init.body)) as { document: typeof template };
    expect(body.document.nodes).toHaveLength(template.nodes.length);
    expect(body.document.nodes.length).toBeGreaterThan(1);
  });
});

describe('single map API contract', () => {
  it('loads one map by id with the same document contract', async () => {
    const template = createDocumentFromTemplate('Mind Map');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(template), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchMap(template.mapId);

    expect(fetchMock.mock.calls[0]?.[0]).toContain(`/api/v1/maps/${encodeURIComponent(template.mapId)}`);
  });

  it.each(['visual-metadata-v2', 'visual-metadata-v3'] as const)('sends revision and explicit %s writer capability when saving a map', async (writerCapability) => {
    const template = { ...createDocumentFromTemplate('Mind Map'), documentRevision: 7 };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, map: { ...template, documentRevision: 8 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await updateMap(template, { writerCapability });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(headerValue(init, 'If-Match')).toBe('7');
    expect(headerValue(init, 'X-Peta-Document-Capabilities')).toBe(writerCapability);
  });

  it('declares visual support even for documents without revisions and preserves a reload-required failure', async () => {
    const template = createDocumentFromTemplate('Mind Map');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, code: 'DOCUMENT_CLIENT_RELOAD_REQUIRED', error: 'Muat ulang halaman sebelum menyimpan.' }), {
      status: 428, headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(updateMap(template, { writerCapability: 'visual-metadata-v2' })).rejects.toMatchObject({ status: 428, code: 'DOCUMENT_CLIENT_RELOAD_REQUIRED', message: 'Muat ulang halaman sebelum menyimpan.' });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(headerValue(init, 'X-Peta-Document-Capabilities')).toBe('visual-metadata-v2');
    expect(headerValue(init, 'If-Match')).toBeNull();
  });

  it('adds the csrf token to mutating browser requests', async () => {
    document.cookie = 'peta_csrf=csrf-token; path=/';
    const template = { ...createDocumentFromTemplate('Mind Map'), documentRevision: 7 };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, map: { ...template, documentRevision: 8 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await updateMap(template);

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(headerValue(init, 'If-Match')).toBe('7');
    expect(headerValue(init, 'X-CSRF-Token')).toBe('csrf-token');
    expect(headerValue(init, 'X-Peta-Document-Capabilities')).toBeNull();
  });
});

describe('public share API contract', () => {
  it('sends the share password as a header instead of exposing it in the URL', async () => {
    document.cookie = 'peta_csrf=csrf-token; path=/';
    const doc = createDocumentFromTemplate('Shared');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      token: 'share-token',
      role: 'viewer',
      accessMode: 'read-only',
      capabilities: { mapRead: true, mapWrite: false, commentWrite: false },
      documentRevision: doc.documentRevision,
      updatedAt: doc.updatedAt,
      doc,
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchShareMap('share/token', 'secret-password');

    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/v1/share/share%2Ftoken/unlock');
    expect(fetchMock.mock.calls[0]?.[0]).not.toContain('password');
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(headerValue(init, 'X-Share-Password')).toBe('secret-password');
    expect(headerValue(init, 'X-CSRF-Token')).toBeNull();
    expect(init.credentials).toBe('omit');
  });

  it('sends optional expiry and password policy when creating a share link', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      token: 'share-token',
      role: 'viewer',
      accessMode: 'read-only',
      capabilities: { mapRead: true, mapWrite: false, commentWrite: false },
      expiresAt: '2026-09-08T00:00:00.000Z',
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await createShareToken('map-1', 'viewer', {
      expiresAt: '2026-09-08T00:00:00.000Z',
      password: 'secure-pass',
    });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      mapId: 'map-1',
      role: 'viewer',
      expiresAt: '2026-09-08T00:00:00.000Z',
      password: 'secure-pass',
    });
  });

  it('loads lightweight share status without cookies or a document payload', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      mapId: 'map-shared',
      role: 'viewer',
      accessMode: 'read-only',
      capabilities: { mapRead: true, mapWrite: false, commentWrite: false },
      updatedAt: '2026-09-01T00:00:00.000Z',
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const status = await fetchShareStatus('share-token', 'secret-password');

    expect(status.mapId).toBe('map-shared');
    expect('doc' in status).toBe(false);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/v1/share/share-token/status');
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).credentials).toBe('omit');
  });

  it('downloads shared attachments without sending workspace cookies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Blob(['content']), {
      status: 200,
      headers: { 'Content-Disposition': 'attachment; filename="note.txt"' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchSharedAttachment('share-token', 'attachment-id', 'secret-password');

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.credentials).toBe('omit');
    expect(headerValue(init, 'X-Share-Password')).toBe('secret-password');
  });

  it('keeps the server share error code for deterministic viewer states', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: false,
      code: 'SHARE_PASSWORD_INCORRECT',
      error: 'Password tautan tidak cocok.',
    }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })));

    const error = await fetchShareMap('share-token', 'wrong-password').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      kind: 'http',
      status: 401,
      code: 'SHARE_PASSWORD_INCORRECT',
      message: 'Password tautan tidak cocok.',
    });
  });

  it('exposes Retry-After so the public viewer can pace its next attempt', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: false,
      code: 'SHARE_RATE_LIMITED',
      error: 'Terlalu banyak permintaan.',
    }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '17' },
    })));

    const error = await fetchShareStatus('share-token').catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      kind: 'http',
      status: 429,
      code: 'SHARE_RATE_LIMITED',
      retryAfterSeconds: 17,
    });
  });
});

describe('API origin resolution', () => {
  it('uses the local API port during direct local development', () => {
    expect(resolveApiBaseUrl('', '127.0.0.1')).toBe('http://127.0.0.1:3200');
    expect(resolveApiBaseUrl(undefined, 'localhost')).toBe('http://127.0.0.1:3200');
  });

  it('uses same-origin requests behind a public reverse proxy', () => {
    expect(resolveApiBaseUrl('', 'peta.example.com')).toBe('');
    expect(resolveApiBaseUrl('.', 'peta.example.com')).toBe('');
    expect(resolveApiBaseUrl('https://api.example.com/', 'peta.example.com')).toBe('https://api.example.com');
  });
});

describe('trash purge API contract', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends all selected trash ids in one authorized server command', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      purgedIds: ['map_a', 'map_b'],
      skippedIds: [],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await purgeTrashMaps(['map_a', 'map_b']);

    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/v1/trash/purge');
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ mapIds: ['map_a', 'map_b'] });
  });
});

describe('pin and archive API contracts', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends an explicit boolean when changing a map pin', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      pinnedMapIds: ['map_a'],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await setMapPinned('map_a', true);

    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/v1/maps/map_a/pin');
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({ pinned: true });
  });

  it('uses separate non-destructive archive and restore commands', async () => {
    const document = createDocumentFromTemplate('Mind Map');
    const response = () => new Response(JSON.stringify({ ok: true, map: document }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response());
    vi.stubGlobal('fetch', fetchMock);

    await archiveMap('map_a');
    await restoreArchivedMap('map_a');

    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/v1/maps/map_a/archive');
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe('POST');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/api/v1/archive/map_a/restore');
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).method).toBe('POST');
  });
});

describe('API failure classification', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps an HTTP application error distinct from an offline server', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Peta tidak ditemukan' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })));

    const error = await createMap({ title: 'Uji' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ kind: 'http', status: 404, message: 'Peta tidak ditemukan' });
    expect(isApiConnectivityError(error)).toBe(false);
  });

  it('classifies a fetch failure as a connectivity error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    const error = await createMap({ title: 'Uji' }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ kind: 'network', code: 'NETWORK_UNAVAILABLE', message: 'Server tidak dapat dihubungi.' });
    expect(isApiConnectivityError(error)).toBe(true);
  });
});
