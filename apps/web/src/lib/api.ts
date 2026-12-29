import type { MapDocument } from '@peta/document-schema';

export function resolveApiBaseUrl(configuredUrl: string | undefined, hostname: string): string {
  const configured = (configuredUrl ?? '').trim().replace(/\/$/, '');
  if (configured === '.') return '';
  if (configured) return configured;
  return ['localhost', '127.0.0.1', '::1'].includes(hostname) ? 'http://127.0.0.1:3200' : '';
}

const API_BASE_URL = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL, window.location.hostname);
const API_REQUEST_TIMEOUT_MS = 12000;

export type ApiFailureKind = 'http' | 'network' | 'timeout';
export type ShareErrorCode =
  | 'SHARE_PASSWORD_REQUIRED'
  | 'SHARE_PASSWORD_INCORRECT'
  | 'SHARE_EXPIRED'
  | 'SHARE_UNAVAILABLE'
  | 'SHARE_RATE_LIMITED';
export type ApiErrorCode =
  | ShareErrorCode
  | 'AUTH_RATE_LIMITED'
  | 'SHARE_PASSWORD_INVALID'
  | 'DOCUMENT_CLIENT_RELOAD_REQUIRED'
  | 'NETWORK_UNAVAILABLE'
  | 'REQUEST_TIMEOUT';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly kind: ApiFailureKind,
    public readonly status?: number,
    public readonly code?: ApiErrorCode,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number.parseInt(value, 10);
  if (Number.isFinite(seconds) && seconds > 0) return seconds;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return undefined;
  return Math.max(1, Math.ceil((timestamp - Date.now()) / 1000));
}

export function isApiConnectivityError(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.kind === 'network' || error.kind === 'timeout');
}

function baseUrl(): string {
  return API_BASE_URL;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_COOKIE_NAME = 'peta_csrf';

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const target = `${encodeURIComponent(name)}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(target)) continue;
    return decodeURIComponent(trimmed.slice(target.length));
  }
  return null;
}

function csrfHeader(init: RequestInit): Record<string, string> {
  const method = (init.method ?? 'GET').toUpperCase();
  if (SAFE_METHODS.has(method) || init.credentials === 'omit') return {};
  const token = readCookie(CSRF_COOKIE_NAME);
  return token ? { 'X-CSRF-Token': token } : {};
}

interface ApiResponse {
  ok: boolean;
  error?: string;
}

export interface ShareResponse extends ApiResponse {
  token: string;
  sharePath: string;
  /** Optional absolute URL supplied by a public share host aware API. */
  shareUrl?: string;
  role: 'viewer';
  accessMode: 'read-only';
  capabilities: ShareCapabilities;
  expiresAt?: string;
  passwordProtected?: boolean;
}

/**
 * Resolve a server-issued share path against the configured public share host.
 * The server may return an absolute URL when private and public origins differ.
 */
export function resolveShareUrl(sharePathOrUrl: string, token?: string): string {
  const fallbackPath = token ? `/share/${encodeURIComponent(token)}` : sharePathOrUrl;
  const configuredBase = (import.meta.env.VITE_SHARE_BASE_URL ?? '').trim().replace(/\/$/, '');
  const raw = (sharePathOrUrl || fallbackPath).trim();
  const base = configuredBase || window.location.origin;
  const parsed = new URL(raw, base);
  if (!parsed.pathname.startsWith('/share/')) {
    throw new Error('Server mengembalikan alamat bagikan yang tidak valid.');
  }
  return parsed.toString();
}

export interface ShareCapabilities {
  mapRead: true;
  mapWrite: false;
  commentWrite: false;
}

export interface SharePayload {
  token: string;
  role: 'viewer';
  accessMode: 'read-only';
  capabilities: ShareCapabilities;
  documentRevision?: number;
  updatedAt: string;
  doc: MapDocument;
  attachments?: AttachmentPayload[];
}

export interface ShareStatusPayload {
  mapId: string;
  role: 'viewer';
  accessMode: 'read-only';
  capabilities: ShareCapabilities;
  documentRevision?: number;
  updatedAt: string;
}

export interface AuthUser {
  userId: string;
  email: string;
  displayName: string;
  userRole: 'owner' | 'user';
  sessionId: string;
  lastSeenAt: string;
  createdAt: string;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user?: AuthUser;
  error?: string;
}

export interface SessionSummary {
  sessionId: string;
  userId: string;
  email: string;
  userRole: 'owner' | 'user';
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface ManagedUser {
  userId: string;
  email: string;
  displayName: string;
  role: 'owner' | 'user';
  workspaceId?: string;
}

export interface ShareLinkSummary {
  mapId: string;
  token: string;
  role: 'viewer';
  createdAt: string;
  expiresAt?: string;
  passwordProtected?: boolean;
}

export interface MapVersionSummary {
  id: string;
  mapId: string;
  name?: string;
  description?: string;
  summary: string;
  actorType: 'user' | 'system';
  actorId?: string;
  pinned: boolean;
  createdAt: string;
  nodeCount: number;
}

export interface MapVersionEntry extends MapVersionSummary {
  document: MapDocument;
}

export interface AttachmentPayload {
  id: string;
  refId: string;
  mapId: string;
  nodeId: string;
  kind: 'image' | 'file';
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  caption?: string;
  altText?: string;
  decorative: boolean;
  displayMode: 'list' | 'thumbnail';
  status: 'pending' | 'ready' | 'quarantined' | 'deleted';
  createdAt: string;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => {
    controller.abort();
  }, API_REQUEST_TIMEOUT_MS);
  const { headers: requestHeaders, ...requestInit } = init;
  const csrf = csrfHeader(requestInit);
  const headers = new Headers(requestHeaders ?? undefined);
  headers.set('Content-Type', 'application/json');
  if (Object.keys(csrf).length > 0 && !headers.has('X-CSRF-Token')) {
    headers.set('X-CSRF-Token', csrf['X-CSRF-Token']!);
  }

  try {
    const response = await fetch(`${baseUrl()}${path}`, {
      ...requestInit,
      headers,
      credentials: requestInit.credentials ?? 'include',
      signal: controller.signal,
    });

    let raw: unknown = null;
    try {
      raw = (await response.json()) as unknown;
    } catch {
      // Some proxies return an empty or HTML error body. The status still gives
      // the viewer enough information to preserve its last readable snapshot.
    }
    if (!response.ok) {
      const responseCode =
        typeof raw === 'object' && raw && 'code' in raw && typeof raw.code === 'string'
          ? raw.code as ApiErrorCode
          : response.status === 429 ? 'SHARE_RATE_LIMITED' : undefined;
      const message =
        (typeof raw === 'object' && raw && 'error' in raw && typeof raw.error === 'string'
          ? raw.error
          : null) ?? `HTTP ${response.status}`;
      throw new ApiRequestError(message, 'http', response.status, responseCode, parseRetryAfter(response.headers.get('Retry-After')));
    }
    return raw as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiRequestError(`Request timeout setelah ${API_REQUEST_TIMEOUT_MS}ms`, 'timeout', undefined, 'REQUEST_TIMEOUT');
    }
    if (error instanceof TypeError) {
      throw new ApiRequestError('Server tidak dapat dihubungi.', 'network', undefined, 'NETWORK_UNAVAILABLE');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchMaps(): Promise<MapDocument[]> {
  const maps = await request<MapDocument[]>('/api/v1/maps');
  return maps;
}

export async function fetchTrash(): Promise<MapDocument[]> {
  const trash = await request<MapDocument[]>('/api/v1/trash');
  return trash;
}

export async function fetchArchivedMaps(): Promise<MapDocument[]> {
  return request<MapDocument[]>('/api/v1/archive');
}

export async function fetchPinnedMaps(): Promise<{ ok: boolean; pinnedMapIds: string[] }> {
  return request('/api/v1/maps/pins');
}

export async function setMapPinned(mapId: string, pinned: boolean): Promise<{ ok: boolean; pinnedMapIds: string[] }> {
  return request(`/api/v1/maps/${encodeURIComponent(mapId)}/pin`, {
    method: 'PUT',
    body: JSON.stringify({ pinned }),
  });
}

export async function archiveMap(mapId: string): Promise<{ ok: boolean; map: MapDocument }> {
  return request(`/api/v1/maps/${encodeURIComponent(mapId)}/archive`, { method: 'POST' });
}

export async function restoreArchivedMap(mapId: string): Promise<{ ok: boolean; map: MapDocument }> {
  return request(`/api/v1/archive/${encodeURIComponent(mapId)}/restore`, { method: 'POST' });
}

export async function createMap(payload: { title: string; layout?: string; document?: MapDocument }): Promise<{ ok: boolean; map: MapDocument }> {
  return request('/api/v1/maps', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateMap(doc: MapDocument, options: { writerCapability?: 'visual-metadata-v2' | 'visual-metadata-v3' } = {}): Promise<{ ok: boolean; map: MapDocument }> {
  const headers: Record<string, string> = {};
  if (options.writerCapability === 'visual-metadata-v2' || options.writerCapability === 'visual-metadata-v3') headers['X-Peta-Document-Capabilities'] = options.writerCapability;
  if (Number.isSafeInteger(doc.documentRevision)) headers['If-Match'] = String(doc.documentRevision);
  return request(`/api/v1/maps/${doc.mapId}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(doc),
  });
}

export async function fetchMapVersions(mapId: string): Promise<{ ok: boolean; versions: MapVersionSummary[] }> {
  return request(`/api/v1/maps/${mapId}/versions`);
}

export async function fetchMap(mapId: string): Promise<MapDocument> {
  return request<MapDocument>(`/api/v1/maps/${encodeURIComponent(mapId)}`);
}

export async function fetchMapVersion(mapId: string, versionId: string): Promise<{ ok: boolean; version: MapVersionEntry }> {
  return request(`/api/v1/maps/${mapId}/versions/${versionId}`);
}

export async function createMapVersion(mapId: string, input: { name: string; description?: string }): Promise<{ ok: boolean; version: MapVersionSummary }> {
  return request(`/api/v1/maps/${mapId}/versions`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function restoreMapVersion(mapId: string, versionId: string): Promise<{ ok: boolean; map: MapDocument }> {
  return request(`/api/v1/maps/${mapId}/versions/${versionId}/restore`, { method: 'POST' });
}

export async function deleteMap(mapId: string): Promise<{ ok: boolean; deletedId: string }> {
  return request(`/api/v1/maps/${mapId}`, { method: 'DELETE' });
}

export async function restoreMap(mapId: string): Promise<{ ok: boolean; map: MapDocument }> {
  return request(`/api/v1/trash/${mapId}/restore`, { method: 'POST' });
}

export async function purgeTrashMaps(mapIds: string[]): Promise<{ ok: boolean; purgedIds: string[]; skippedIds: string[] }> {
  return request('/api/v1/trash/purge', {
    method: 'POST',
    body: JSON.stringify({ mapIds }),
  });
}

export async function createShareToken(
  mapId: string,
  role: 'viewer',
  options: { expiresAt?: string; password?: string } = {},
): Promise<ShareResponse> {
  const body = {
    mapId,
    role,
    ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
    ...(options.password ? { password: options.password } : {}),
  };
  return request('/api/v1/share', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function revokeShareToken(token: string): Promise<{ ok: boolean }> {
  return request(`/api/v1/share/${token}/revoke`, { method: 'POST' });
}

export interface McpTokenSummary {
  id: string;
  label: string;
  createdAt: string;
}

export interface McpTokenList {
  endpoint: string | null;
  tokens: McpTokenSummary[];
}

export interface IssuedMcpToken extends McpTokenSummary {
  token: string;
}

export function listMcpTokens(): Promise<McpTokenList> {
  return request('/api/v1/account/mcp-tokens', { cache: 'no-store' });
}

export function createMcpToken(label: string): Promise<IssuedMcpToken> {
  return request('/api/v1/account/mcp-tokens', {
    method: 'POST',
    cache: 'no-store',
    body: JSON.stringify({ label }),
  });
}

export function revokeMcpToken(id: string): Promise<{ ok: true }> {
  return request(`/api/v1/account/mcp-tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchShareMap(token: string, password?: string): Promise<SharePayload> {
  const sharePath = `/api/v1/share/${encodeURIComponent(token)}`;
  return request<SharePayload>(password ? `${sharePath}/unlock` : sharePath, password ? {
    method: 'POST',
    headers: { 'X-Share-Password': password },
    credentials: 'omit',
  } : { credentials: 'omit' });
}

export async function fetchShareStatus(token: string, password?: string): Promise<ShareStatusPayload> {
  return request<ShareStatusPayload>(`/api/v1/share/${encodeURIComponent(token)}/status`, password ? {
    headers: { 'X-Share-Password': password },
    credentials: 'omit',
  } : { credentials: 'omit' });
}

export async function fetchSharedAttachment(
  token: string,
  attachmentId: string,
  password?: string,
): Promise<{ blob: Blob; fileName: string }> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(
      `${baseUrl()}/api/v1/share/${encodeURIComponent(token)}/attachments/${encodeURIComponent(attachmentId)}/content`,
      {
        ...(password ? { headers: { 'X-Share-Password': password } } : {}),
        credentials: 'omit',
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      let raw: unknown = null;
      try {
        raw = (await response.json()) as unknown;
      } catch {
        // Keep the HTTP status when an intermediary returns a non-JSON body.
      }
      const responseCode =
        typeof raw === 'object' && raw && 'code' in raw && typeof raw.code === 'string'
          ? raw.code as ApiErrorCode
          : response.status === 429 ? 'SHARE_RATE_LIMITED' : undefined;
      const responseMessage =
        typeof raw === 'object' && raw && 'error' in raw && typeof raw.error === 'string'
          ? raw.error
          : response.status === 404
            ? 'Lampiran tidak tersedia atau share sudah dicabut.'
            : response.status === 429
              ? 'Terlalu banyak permintaan lampiran. Tunggu sebentar, lalu coba lagi.'
              : `HTTP ${response.status}`;
      throw new ApiRequestError(responseMessage, 'http', response.status, responseCode, parseRetryAfter(response.headers.get('Retry-After')));
    }
    const disposition = response.headers.get('content-disposition') ?? '';
    const fileName = disposition.match(/filename="([^"]+)"/)?.[1] ?? 'lampiran';
    return { blob: await response.blob(), fileName };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiRequestError('Download lampiran melewati batas waktu.', 'timeout', undefined, 'REQUEST_TIMEOUT');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function login(email: string, password: string): Promise<{ ok: boolean; user: AuthUser }> {
  const response = await request<{ ok: boolean; user: AuthUser }>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return response;
}

export async function logout(allSessions = false): Promise<{ ok: boolean }> {
  return request('/api/v1/auth/logout', {
    method: 'POST',
    body: JSON.stringify({ all: allSessions }),
  });
}

export async function getAuthMe(): Promise<AuthMeResponse> {
  try {
    return await request<AuthMeResponse>('/api/v1/auth/me');
  } catch {
    return { authenticated: false };
  }
}

export async function getAuthMeWithErrorMessage(): Promise<AuthMeResponse> {
  try {
    return await request<AuthMeResponse>('/api/v1/auth/me');
  } catch (error) {
    return {
      authenticated: false,
      error: error instanceof Error ? error.message : 'Gagal memverifikasi sesi.',
    };
  }
}

export async function fetchSessions(): Promise<{ ok: boolean; sessions: SessionSummary[] }> {
  return request('/api/v1/auth/sessions');
}

export async function listManagedUsers(): Promise<{ ok: boolean; users: ManagedUser[] }> {
  return request('/api/v1/admin/users');
}

export async function createManagedUser(input: { email: string; displayName: string; password: string }): Promise<{ ok: boolean; user?: ManagedUser; error?: string }> {
  return request('/api/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateManagedUser(userId: string, input: { email?: string; displayName?: string; password?: string }): Promise<{ ok: boolean; user?: ManagedUser; error?: string }> {
  return request(`/api/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deleteManagedUser(userId: string): Promise<{ ok: boolean; error?: string }> {
  return request(`/api/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

export async function revokeSession(sessionId: string): Promise<{ ok: boolean }> {
  return request(`/api/v1/auth/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

export async function fetchFavorites(): Promise<{ ok: boolean; favorites: string[] }> {
  return request('/api/v1/me/favorites');
}

export async function setFavorite(mapId: string): Promise<{ ok: boolean; favorites: string[] }> {
  return request(`/api/v1/me/favorites/${encodeURIComponent(mapId)}`, {
    method: 'PUT',
  });
}

export async function unsetFavorite(mapId: string): Promise<{ ok: boolean; favorites: string[] }> {
  return request(`/api/v1/me/favorites/${encodeURIComponent(mapId)}`, {
    method: 'DELETE',
  });
}

export async function fetchShareLinks(): Promise<{ ok: boolean; links: ShareLinkSummary[] }> {
  return request('/api/v1/me/share-links');
}

export function attachmentContentUrl(attachmentId: string): string {
  return `${baseUrl()}/api/v1/attachments/${encodeURIComponent(attachmentId)}/content`;
}

export async function fetchNodeAttachments(mapId: string, nodeId: string): Promise<{ ok: boolean; attachments: AttachmentPayload[] }> {
  return request(`/api/v1/maps/${encodeURIComponent(mapId)}/nodes/${encodeURIComponent(nodeId)}/attachments`);
}

export function uploadNodeAttachment(
  mapId: string,
  nodeId: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ ok: boolean; attachment: AttachmentPayload; map: MapDocument }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${baseUrl()}/api/v1/maps/${encodeURIComponent(mapId)}/nodes/${encodeURIComponent(nodeId)}/attachments`);
    xhr.withCredentials = true;
    xhr.timeout = Math.max(API_REQUEST_TIMEOUT_MS, 60_000);
    const csrf = readCookie(CSRF_COOKIE_NAME);
    if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    });
    xhr.addEventListener('load', () => {
      let payload: unknown;
      try {
        payload = JSON.parse(xhr.responseText) as unknown;
      } catch {
        reject(new Error(`Upload gagal (HTTP ${xhr.status})`));
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        const message = typeof payload === 'object' && payload && 'error' in payload && typeof payload.error === 'string'
          ? payload.error
          : `Upload gagal (HTTP ${xhr.status})`;
        reject(new Error(message));
        return;
      }
      resolve(payload as { ok: boolean; attachment: AttachmentPayload; map: MapDocument });
    });
    xhr.addEventListener('error', () => reject(new Error('Koneksi terputus saat mengupload lampiran')));
    xhr.addEventListener('timeout', () => reject(new Error('Upload melewati batas waktu. Coba lagi.')));
    xhr.addEventListener('abort', () => reject(new Error('Upload dibatalkan')));
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export async function updateNodeAttachment(
  mapId: string,
  nodeId: string,
  refId: string,
  patch: { caption?: string; altText?: string; decorative?: boolean; displayMode?: 'list' | 'thumbnail' },
): Promise<{ ok: boolean; map: MapDocument; attachment?: AttachmentPayload }> {
  return request(`/api/v1/maps/${encodeURIComponent(mapId)}/nodes/${encodeURIComponent(nodeId)}/attachments/${encodeURIComponent(refId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function deleteNodeAttachment(mapId: string, nodeId: string, refId: string): Promise<{ ok: boolean; map: MapDocument }> {
  return request(`/api/v1/maps/${encodeURIComponent(mapId)}/nodes/${encodeURIComponent(nodeId)}/attachments/${encodeURIComponent(refId)}`, { method: 'DELETE' });
}

export async function createNodeLink(mapId: string, nodeId: string, input: { url: string; title?: string }): Promise<{ ok: boolean; map: MapDocument }> {
  return request(`/api/v1/maps/${encodeURIComponent(mapId)}/nodes/${encodeURIComponent(nodeId)}/links`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function deleteNodeLink(mapId: string, nodeId: string, linkId: string): Promise<{ ok: boolean; map: MapDocument }> {
  return request(`/api/v1/maps/${encodeURIComponent(mapId)}/nodes/${encodeURIComponent(nodeId)}/links/${encodeURIComponent(linkId)}`, { method: 'DELETE' });
}
