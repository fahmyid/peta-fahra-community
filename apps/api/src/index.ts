import { Elysia, t } from 'elysia';
import cors from '@elysiajs/cors';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';
import Busboy from 'busboy';
import { can, type Permission, type Role } from '@peta/permissions';
import { boundedText } from '@peta/validation';
import {
  DocumentValidationError,
  createRoot,
  normalizeMapDocument,
  type LayoutType,
  type MapDocument,
} from '@peta/document-schema';
import { layoutDocument } from '@peta/layout-engine';
import { documentToSvg, documentToText } from '@peta/drawing-engine';
import {
  addNodeLink,
  attachNodeResource,
  removeNodeAttachment,
  removeNodeLink,
  updateNodeAttachment,
  updateNodeLink,
} from '@peta/editor-core';
import { createAppStore } from './store-factory';
import { mcpPublicEndpoint } from './mcp-tokens';
import { DocumentRevisionConflictError, normalizeShareExpiry, normalizeSharePassword, validateShareToken, verifyPassword } from './store';
import { AttachmentStore, sanitizeFileName, validateHttpUrl } from './attachment-store';
import {
  PUBLIC_SHARE_CACHE_CONTROL,
  PUBLIC_SHARE_CAPABILITIES,
  PublicSharePasswordLimiter,
  publicShareError,
  publicShareRateKey,
  validatePublicShareCredentials,
} from './share-security';
import { allowedApiOrigins } from './cors-origins';
import { resolvePublicSharePageOrigin } from './share-origin';
import { resolveExportDrawingImages } from './export-assets';
import { DOCUMENT_CAPABILITY_HEADER, removesVisualMetadata, supportsVisualMetadata, removesManualSizing, supportsManualSizing } from './document-rollout';

const OWNER_TOKEN = process.env.OWNER_API_TOKEN?.trim();
const ownerHeaders = new Set([process.env.OWNER_API_HEADER?.toLowerCase() ?? 'x-owner-token']);
const SESSION_COOKIE_NAME = 'peta_session';
const CSRF_COOKIE_NAME = 'peta_csrf';
const apiStore = createAppStore();
const attachmentStore = new AttachmentStore();
type HeaderCarrier = Headers | Record<string, string | undefined>;
type ShareRole = 'viewer' | 'editor';
const publicSharePasswordLimiter = new PublicSharePasswordLimiter();
const ALLOWED_API_ORIGINS = allowedApiOrigins();
const ALLOWED_API_ORIGIN_SET = new Set(ALLOWED_API_ORIGINS);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_EXEMPT_PATHS = new Set(['/api/v1/auth/login']);

class PublicShareRateLimitedError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super('Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.');
    this.name = 'PublicShareRateLimitedError';
  }
}

function sharePasswordHeader(headers: HeaderCarrier): string | undefined {
  return normalizeHeaders(headers).get('x-share-password') ?? undefined;
}

async function resolvePublicShare(token: string, password: string | undefined, requestHeaders: Headers) {
  const rateKey = publicShareRateKey(token, requestHeaders);
  const rateLimit = publicSharePasswordLimiter.check(rateKey);
  if (rateLimit.limited) throw new PublicShareRateLimitedError(rateLimit.retryAfterSeconds);

  try {
    validatePublicShareCredentials(token, password);
    const result = await apiStore.getShareByToken(token, password);
    publicSharePasswordLimiter.clear(rateKey);
    return result;
  } catch (error) {
    const failure = publicShareError(error);
    if (password !== undefined && (failure.code === 'SHARE_PASSWORD_INCORRECT' || failure.code === 'SHARE_UNAVAILABLE')) {
      publicSharePasswordLimiter.registerFailure(rateKey);
    }
    throw error;
  }
}

interface AuthUserPayload {
  userId: string;
  email: string;
  displayName: string;
  userRole: Role;
  workspaceId?: string;
  sessionId: string;
  lastSeenAt: string;
}

interface AuthMePayload {
  authenticated: boolean;
  user?: Omit<AuthUserPayload, 'sessionId'>;
}

interface ShareLinkSummary {
  mapId: string;
  token: string;
  role: 'viewer';
  createdAt: string;
  expiresAt?: string;
  passwordProtected: boolean;
}

interface SessionPayload {
  sessionId: string;
  userId: string;
  email: string;
  userRole: Role;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

const allowedRoles: Role[] = ['owner', 'user'];

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function createCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function parseRole(value: string | null | undefined): Role | null {
  const normalized = (value ?? '').trim().toLowerCase();
  return allowedRoles.includes(normalized as Role) ? (normalized as Role) : null;
}

function publicSessionHandle(sessionId: string): string {
  return `sess_${hash(sessionId).slice(0, 24)}`;
}

function publicAuthPayload(principal: AuthUserPayload): Omit<AuthUserPayload, 'sessionId'> {
  const safe = { ...principal };
  delete (safe as Partial<AuthUserPayload>).sessionId;
  return safe;
}

function normalizeHeaders(headers: HeaderCarrier): Headers {
  if (headers instanceof Headers) {
    return headers;
  }

  const normalized = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === 'string') {
      normalized.set(name, value);
    }
  }
  return normalized;
}

function incomingHeaders(headers: IncomingHttpHeaders): Headers {
  const normalized = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) normalized.set(name, Array.isArray(value) ? value.join(',') : value);
  }
  return normalized;
}

function requestOrigin(headers: HeaderCarrier): string | null {
  const requestHeaders = normalizeHeaders(headers);
  const origin = requestHeaders.get('origin')?.trim();
  if (origin) return origin;
  const referer = requestHeaders.get('referer')?.trim();
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

function rawCorsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  if (typeof origin !== 'string') return {};
  if (!ALLOWED_API_ORIGIN_SET.has(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
}

function writeJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    ...rawCorsHeaders(req),
    ...extraHeaders,
  });
  res.end(payload);
}

type CookieOptions = {
  httpOnly?: boolean;
  sameSite?: 'Lax' | 'Strict';
};

function buildCookie(
  name: string,
  value: string,
  ttlSeconds: number,
  headers: HeaderCarrier,
  options: CookieOptions = {},
): string {
  const secure = requestUsesHttps(headers) ? ' Secure;' : '';
  const httpOnly = options.httpOnly === false ? '' : ' HttpOnly;';
  const sameSite = options.sameSite ?? 'Lax';
  return `${name}=${encodeURIComponent(value)}; Path=/;${httpOnly}${secure} SameSite=${sameSite}; Max-Age=${ttlSeconds};`;
}

function clearCookie(name: string, headers: HeaderCarrier, options: CookieOptions = {}): string {
  return buildCookie(name, '', 0, headers, options);
}

function writePublicShareJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
  retryAfterSeconds?: number,
): void {
  writeJson(req, res, status, body, {
    'Cache-Control': PUBLIC_SHARE_CACHE_CONTROL,
    ...(retryAfterSeconds ? { 'Retry-After': String(retryAfterSeconds) } : {}),
  });
}

function safeError(error: unknown, fallback = 'Permintaan tidak dapat diproses'): string {
  if (error instanceof DocumentValidationError) return error.message;
  return fallback;
}

const MAX_REQUEST_BODY_BYTES = Math.max(
  16 * 1024,
  Number.parseInt(process.env.API_MAX_REQUEST_BODY_BYTES ?? '', 10) || 5 * 1024 * 1024,
);

async function readBoundedRequestBody(req: IncomingMessage, maxBytes = MAX_REQUEST_BODY_BYTES): Promise<Buffer | null> {
  const contentLength = Number.parseInt(String(req.headers['content-length'] ?? ''), 10);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return null;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) return null;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function probeRedis(urlText: string): Promise<boolean> {
  try {
    const url = new URL(urlText);
    const port = Number(url.port || 6379);
    const useTls = url.protocol === 'rediss:';
    return await new Promise<boolean>((resolve) => {
      const socket = useTls
        ? tls.connect({ host: url.hostname, port, servername: url.hostname, rejectUnauthorized: true })
        : net.createConnection({ host: url.hostname, port });
      let settled = false;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(value);
      };
      const timeout = setTimeout(() => finish(false), 1500);
      socket.once('error', () => { clearTimeout(timeout); finish(false); });
      socket.once('connect', () => {
        const password = decodeURIComponent(url.password || '');
        const command = password
          ? `*2\r\n$4\r\nAUTH\r\n$${Buffer.byteLength(password)}\r\n${password}\r\n*1\r\n$4\r\nPING\r\n`
          : '*1\r\n$4\r\nPING\r\n';
        socket.write(command);
      });
      socket.on('data', (chunk) => {
        clearTimeout(timeout);
        finish(Buffer.isBuffer(chunk) && chunk.toString('utf8').includes('+PONG'));
      });
    });
  } catch {
    return false;
  }
}

async function probeStorage(health: Record<string, unknown>): Promise<boolean> {
  const root = typeof health.dataRoot === 'string' ? health.dataRoot : undefined;
  if (!root) return health.storage === 'postgres';
  try {
    await fs.access(root, fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function documentError(error: unknown): { code: 'DOCUMENT_INVALID'; error: string } {
  return {
    code: 'DOCUMENT_INVALID',
    error: error instanceof DocumentValidationError ? error.message : 'Dokumen tidak valid',
  };
}

function normalizeMapLayout(value: unknown, fallback: LayoutType = 'mindmap'): LayoutType {
  return value === 'mindmap' || value === 'org_chart' || value === 'list' ? value : fallback;
}

function parseDocumentRevision(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().replace(/^W\//, '').replace(/^"|"$/g, '');
  const revision = Number.parseInt(normalized, 10);
  return Number.isSafeInteger(revision) && revision > 0 ? revision : undefined;
}

function expectedDocumentRevision(headers: HeaderCarrier, body: unknown): number | undefined {
  const requestHeaders = normalizeHeaders(headers);
  const fromHeader =
    parseDocumentRevision(requestHeaders.get('if-match')) ??
    parseDocumentRevision(requestHeaders.get('x-document-revision'));
  if (fromHeader !== undefined) return fromHeader;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  return parseDocumentRevision((body as Partial<MapDocument>).documentRevision);
}

function prepareCreatedMap(input: { title?: unknown; layout?: unknown; document?: unknown }): MapDocument {
  const source = input.document;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    const title = boundedText(input.title ?? 'Peta Baru', 120) || 'Peta Baru';
    const document = createRoot(randomUUID(), title);
    document.layout = normalizeMapLayout(input.layout);
    return document;
  }

  const candidate = structuredClone(source) as Partial<MapDocument>;
  const title = boundedText(input.title ?? candidate.title ?? 'Peta Baru', 120) || 'Peta Baru';
  const layout = normalizeMapLayout(input.layout ?? candidate.layout);
  const document = normalizeMapDocument({
    ...candidate,
    schemaVersion: 1,
    title,
    layout,
    updatedAt: new Date().toISOString(),
  }, { mapId: randomUUID() });
  return layoutDocument(document, layout);
}

function parseRange(value: string | undefined, size: number): { start: number; end: number } | null {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) throw new Error('Rentang file tidak valid');
  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : size - 1;
  if (!match[1] && match[2]) {
    const suffix = Number(match[2]);
    start = Math.max(0, size - suffix);
    end = size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) {
    throw new Error('Rentang file tidak valid');
  }
  return { start, end: Math.min(end, size - 1) };
}

async function readSingleMultipartFile(req: IncomingMessage) {
  const contentType = req.headers['content-type'] ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    throw new Error('Upload harus menggunakan multipart/form-data');
  }
  const maxBytes = Number.parseInt(process.env.ATTACHMENT_MAX_FILE_BYTES ?? '', 10) || 25 * 1024 * 1024;
  return new Promise<Awaited<ReturnType<AttachmentStore['ingestStream']>>>((resolve, reject) => {
    let uploadPromise: ReturnType<AttachmentStore['ingestStream']> | null = null;
    let rejected = false;
    const fail = (error: unknown) => {
      if (rejected) return;
      rejected = true;
      reject(error);
    };
    let parser: ReturnType<typeof Busboy>;
    try {
      parser = Busboy({ headers: req.headers, limits: { files: 1, fileSize: maxBytes, fields: 8, parts: 9 } });
    } catch (error) {
      fail(error);
      return;
    }
    parser.on('file', (_fieldName, stream, info) => {
      if (uploadPromise) {
        stream.resume();
        fail(new Error('Hanya satu file yang dapat diupload per permintaan'));
        return;
      }
      stream.once('limit', () => {
        const error = new Error(`Ukuran file melebihi batas ${maxBytes} byte`);
        stream.destroy(error);
        fail(error);
      });
      uploadPromise = attachmentStore.ingestStream(stream, info.filename);
      uploadPromise.catch(fail);
    });
    parser.once('filesLimit', () => fail(new Error('Hanya satu file yang dapat diupload per permintaan')));
    parser.once('partsLimit', () => fail(new Error('Form upload melewati batas keamanan')));
    parser.once('error', fail);
    req.once('aborted', () => fail(new Error('Upload dibatalkan')));
    parser.once('finish', async () => {
      if (rejected) return;
      if (!uploadPromise) {
        fail(new Error('File belum dipilih'));
        return;
      }
      try {
        resolve(await uploadPromise);
      } catch (error) {
        fail(error);
      }
    });
    req.pipe(parser);
  });
}

async function handleAttachmentUpload(req: IncomingMessage, res: ServerResponse, mapId: string, nodeId: string): Promise<void> {
  const headers = incomingHeaders(req.headers);
  const csrfRequest = new Request(`http://${req.headers.host ?? '127.0.0.1'}${req.url ?? '/'}`, {
    method: req.method ?? 'POST',
    headers,
  });
  const csrfResponse = validateBrowserMutation(csrfRequest, headers);
  if (csrfResponse) {
    const body = Buffer.from(await csrfResponse.arrayBuffer());
    res.writeHead(csrfResponse.status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
    res.end(body);
    return;
  }
  const principal = await requirePermission(headers, 'attachment:write');
  if (!principal) {
    writeJson(req, res, 401, { ok: false, error: 'Unauthorized' });
    return;
  }
  const current = await apiStore.getMap(mapId, workspaceScope(principal));
  if (!current) {
    writeJson(req, res, 404, { ok: false, error: 'Map tidak ditemukan' });
    return;
  }
  if (!current.nodes.some((item) => item.id === nodeId)) {
    writeJson(req, res, 404, { ok: false, error: 'Node tidak ditemukan' });
    return;
  }

  let createdRefId: string | undefined;
  try {
    const upload = await readSingleMultipartFile(req);
    const attachment = await attachmentStore.attachStoredFile({ mapId, nodeId, userId: principal.userId, upload });
    createdRefId = attachment.refId;
    const updated = attachNodeResource(current, nodeId, attachmentStore.toDocumentRef(attachment));
    const saved = await apiStore.saveMap(
      updated,
      principal.userId,
      workspaceScope(principal),
      expectedDocumentRevision(headers, undefined) ?? current.documentRevision,
    );
    await attachmentStore.reconcileDocument(saved);
    await attachmentStore.reconcileVersionAttachments(mapId);
    writeJson(req, res, 201, { ok: true, attachment, map: saved });
  } catch (error) {
    if (createdRefId) await attachmentStore.removeReference(mapId, nodeId, createdRefId).catch(() => undefined);
    const status = error instanceof DocumentRevisionConflictError ? 409 : 400;
    writeJson(req, res, status, { ok: false, error: safeError(error, status === 409 ? 'Dokumen berubah. Muat ulang sebelum mengunggah.' : 'Upload tidak dapat diproses') });
  }
}

async function streamAttachmentContent(
  req: IncomingMessage,
  res: ServerResponse,
  content: { filePath: string; fileName: string; mimeType: string; sizeBytes: number; inline: boolean },
): Promise<void> {
  try {
    const range = parseRange(req.headers.range, content.sizeBytes);
    const start = range?.start ?? 0;
    const end = range?.end ?? content.sizeBytes - 1;
    const status = range ? 206 : 200;
    const safeName = sanitizeFileName(content.fileName).replace(/["\\]/g, '_');
    const responseHeaders: Record<string, string | number> = {
      'Content-Type': content.mimeType,
      'Content-Length': end - start + 1,
      'Content-Disposition': `${content.inline && content.mimeType !== 'application/pdf' ? 'inline' : 'attachment'}; filename="${safeName}"`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...rawCorsHeaders(req),
    };
    if (range) responseHeaders['Content-Range'] = `bytes ${start}-${end}/${content.sizeBytes}`;
    res.writeHead(status, responseHeaders);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = attachmentStore.createContentStream(content.filePath, start, end);
    stream.once('error', () => res.destroy());
    stream.pipe(res);
  } catch (error) {
    if (!res.headersSent) {
      const invalidRange = safeError(error).includes('Rentang');
      writeJson(req, res, invalidRange ? 416 : 404, { ok: false, error: safeError(error) });
    } else {
      res.destroy();
    }
  }
}

async function handleAttachmentContent(req: IncomingMessage, res: ServerResponse, attachmentId: string): Promise<void> {
  const principal = await requirePermission(incomingHeaders(req.headers), 'attachment:read');
  if (!principal) {
    writeJson(req, res, 401, { ok: false, error: 'Unauthorized' });
    return;
  }
  const content = await attachmentStore.resolveContent(attachmentId);
  if (!content || !(await apiStore.getMap(content.mapId, workspaceScope(principal)))) {
    writeJson(req, res, 404, { ok: false, error: 'Lampiran tidak ditemukan' });
    return;
  }
  await streamAttachmentContent(req, res, content);
}

async function handleSharedAttachmentContent(
  req: IncomingMessage,
  res: ServerResponse,
  shareToken: string,
  attachmentId: string,
): Promise<void> {
  try {
    const headers = incomingHeaders(req.headers);
    const password = sharePasswordHeader(headers);
    const shared = await resolvePublicShare(shareToken, password, headers);
    const content = await attachmentStore.resolveContent(attachmentId, shared.doc.mapId);
    if (!content) {
      writePublicShareJson(req, res, 404, {
        ok: false,
        code: 'SHARE_UNAVAILABLE',
        error: 'Share atau lampiran tidak tersedia.',
      });
      return;
    }
    await streamAttachmentContent(req, res, content);
  } catch (error) {
    if (error instanceof PublicShareRateLimitedError) {
      writePublicShareJson(
        req,
        res,
        429,
        { ok: false, code: 'SHARE_RATE_LIMITED', error: error.message },
        error.retryAfterSeconds,
      );
      return;
    }
    const failure = publicShareError(error);
    writePublicShareJson(req, res, failure.status, { ok: false, code: failure.code, error: failure.message });
  }
}

function isAuthTokenMatch(headers: HeaderCarrier): boolean {
  const requestHeaders = normalizeHeaders(headers);
  if (!OWNER_TOKEN) return false;

  let requestToken: string | undefined;
  for (const [name, value] of requestHeaders.entries()) {
    if (ownerHeaders.has(name.toLowerCase())) {
      requestToken = value;
      break;
    }
  }
  if (!requestToken) return false;

  const tokenHash = createHash('sha256').update(requestToken).digest();
  const expectedHash = createHash('sha256').update(OWNER_TOKEN).digest();
  return timingSafeEqual(tokenHash, expectedHash);
}

function getOwnerRole(headers: HeaderCarrier): Role {
  const requestHeaders = normalizeHeaders(headers);
  if (!isAuthTokenMatch(requestHeaders)) return 'user';
  return 'owner';
}

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const target = `${name}=`;
  const parts = cookieHeader.split(';').map((part) => part.trim());
  for (const part of parts) {
    if (!part.startsWith(target)) {
      continue;
    }
    return decodeURIComponent(part.slice(target.length));
  }
  return null;
}

function getSessionIdFromHeaders(headers: HeaderCarrier): string | null {
  const requestHeaders = normalizeHeaders(headers);
  const bearer = requestHeaders.get('authorization')?.trim();
  if (bearer?.toLowerCase().startsWith('bearer ')) {
    const token = bearer.slice(7).trim();
    if (token) {
      return token;
    }
  }

  return parseCookieValue(requestHeaders.get('cookie'), SESSION_COOKIE_NAME);
}

function requestUsesHttps(headers: HeaderCarrier): boolean {
  const requestHeaders = normalizeHeaders(headers);
  const forwardedProto = requestHeaders.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwardedProto === 'https') return true;
  if (requestHeaders.get('origin')?.toLowerCase().startsWith('https://')) return true;
  if (requestHeaders.get('referer')?.toLowerCase().startsWith('https://')) return true;
  try {
    const visitor = JSON.parse(requestHeaders.get('cf-visitor') ?? '{}') as { scheme?: unknown };
    return visitor.scheme === 'https';
  } catch {
    return false;
  }
}

function buildSetCookie(sessionId: string, ttlSeconds: number, headers: HeaderCarrier): string {
  return buildCookie(SESSION_COOKIE_NAME, sessionId, ttlSeconds, headers, { httpOnly: true, sameSite: 'Lax' });
}

function clearSessionCookie(headers: HeaderCarrier): string {
  return clearCookie(SESSION_COOKIE_NAME, headers, { httpOnly: true, sameSite: 'Lax' });
}

function buildCsrfCookie(csrfToken: string, ttlSeconds: number, headers: HeaderCarrier): string {
  return buildCookie(CSRF_COOKIE_NAME, csrfToken, ttlSeconds, headers, { httpOnly: false, sameSite: 'Strict' });
}

function clearCsrfCookie(headers: HeaderCarrier): string {
  return clearCookie(CSRF_COOKIE_NAME, headers, { httpOnly: false, sameSite: 'Strict' });
}

function requestClientIdentity(headers: HeaderCarrier): string {
  const requestHeaders = normalizeHeaders(headers);
  return (
    requestHeaders.get('cf-connecting-ip')?.trim() ||
    requestHeaders.get('x-real-ip')?.trim() ||
    requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'direct'
  );
}

interface RateLimitState {
  failures: number;
  firstFailureAt: number;
  blockedUntil: number;
  lastSeenAt: number;
}

class BackoffRateLimiter {
  private readonly entries = new Map<string, RateLimitState>();

  constructor(
    private readonly maxEntries = 5_000,
    private readonly windowMs = 15 * 60_000,
    private readonly threshold = 5,
    private readonly maxBackoffMs = 60_000,
  ) {}

  check(key: string, now = Date.now()): { limited: boolean; retryAfterSeconds: number } {
    const state = this.entries.get(key);
    if (!state) return { limited: false, retryAfterSeconds: 0 };
    if (now - state.firstFailureAt >= this.windowMs) {
      this.entries.delete(key);
      return { limited: false, retryAfterSeconds: 0 };
    }
    state.lastSeenAt = now;
    if (state.blockedUntil <= now) return { limited: false, retryAfterSeconds: 0 };
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((state.blockedUntil - now) / 1_000)),
    };
  }

  registerFailure(key: string, now = Date.now()): void {
    const current = this.entries.get(key);
    const state = !current || now - current.firstFailureAt >= this.windowMs
      ? { failures: 0, firstFailureAt: now, blockedUntil: 0, lastSeenAt: now }
      : current;
    state.failures += 1;
    state.lastSeenAt = now;
    if (state.failures >= this.threshold) {
      const backoff = Math.min(this.maxBackoffMs, 1_000 * (2 ** (state.failures - this.threshold)));
      state.blockedUntil = now + backoff;
    }
    this.entries.delete(key);
    this.entries.set(key, state);
    this.enforceBound(now);
  }

  clear(key: string): void {
    this.entries.delete(key);
  }

  private enforceBound(now: number): void {
    for (const [key, state] of this.entries) {
      if (now - state.lastSeenAt >= this.windowMs) this.entries.delete(key);
    }
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }
  }
}

const loginRateLimiter = new BackoffRateLimiter();

function loginRateKey(headers: HeaderCarrier, email: string): { ipKey: string; emailKey: string } {
  const identity = requestClientIdentity(headers);
  return {
    ipKey: hash(`ip\0${identity}`),
    emailKey: hash(`email\0${normalizeEmail(email)}\0${identity}`),
  };
}

function csrfFailure(reason: string): Response {
  return new Response(
    JSON.stringify({
      type: 'urn:peta-community:error:csrf',
      title: 'Forbidden',
      status: 403,
      detail: reason,
    }),
    {
      status: 403,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

function requiresCsrfProtection(request: Request, headers: HeaderCarrier): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return false;
  const pathname = new URL(request.url).pathname;
  if (CSRF_EXEMPT_PATHS.has(pathname)) return false;
  const requestHeaders = normalizeHeaders(headers);
  if (!pathname.startsWith('/api/v1/account/mcp-tokens') &&
      OWNER_TOKEN && isAuthTokenMatch(requestHeaders)) return false;
  return Boolean(parseCookieValue(requestHeaders.get('cookie'), SESSION_COOKIE_NAME));
}

function validateBrowserMutation(request: Request, headers: HeaderCarrier): Response | undefined {
  if (!requiresCsrfProtection(request, headers)) return undefined;
  const requestHeaders = normalizeHeaders(headers);
  const origin = requestOrigin(requestHeaders);
  if (!origin || !ALLOWED_API_ORIGIN_SET.has(origin)) {
    return csrfFailure('Asal permintaan tidak terverifikasi.');
  }
  const csrfCookie = parseCookieValue(requestHeaders.get('cookie'), CSRF_COOKIE_NAME);
  const csrfHeader = requestHeaders.get('x-csrf-token')?.trim();
  if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
    return csrfFailure('Token CSRF tidak cocok.');
  }
  return undefined;
}

function toAuthPayload(input: {
  sessionId: string;
  userId: string;
  email: string;
  userRole: Role;
  workspaceId?: string;
  lastSeenAt: string;
  createdAt: string;
}): AuthUserPayload {
  return {
    userId: input.userId,
    email: input.email,
    displayName: input.email,
    userRole: input.userRole,
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    sessionId: input.sessionId,
    lastSeenAt: input.lastSeenAt,
  };
}

async function resolveSessionFromHeaders(headers: HeaderCarrier): Promise<
  Omit<SessionPayload, 'createdAt'> & {
    createdAt: string;
    userRole: Role;
    sessionId: string;
  } | null
> {
  const token = getSessionIdFromHeaders(headers);
  if (!token) return null;

  const session = await apiStore.getSession(token);
  if (!session) {
    return null;
  }

  return {
    ...session,
    createdAt: session.createdAt,
    sessionId: session.sessionId,
    userRole: session.userRole,
  };
}

async function resolvePrincipal(headers: HeaderCarrier): Promise<AuthUserPayload | null> {
  const session = await resolveSessionFromHeaders(headers);
  if (session) {
    const userProfile = (await apiStore.getUserByEmail(session.email)) ?? {
      userId: session.userId,
      email: session.email,
      displayName: session.email,
      role: session.userRole,
      workspaceId: undefined as string | undefined,
      sessionId: session.sessionId,
      lastSeenAt: session.lastSeenAt,
      createdAt: session.createdAt,
    };
    return toAuthPayload({
      sessionId: session.sessionId,
      userId: userProfile.userId,
      email: userProfile.email,
      userRole: userProfile.role,
      ...(userProfile.workspaceId ? { workspaceId: userProfile.workspaceId } : {}),
      lastSeenAt: session.lastSeenAt,
      createdAt: session.createdAt,
    });
  }

  return null;
}

async function requirePermission(
  headers: HeaderCarrier,
  permission: Permission,
): Promise<AuthUserPayload | null> {
  const ownerRole = getOwnerRole(headers);
  if (OWNER_TOKEN && isAuthTokenMatch(headers) && can(ownerRole, permission)) {
    const ownerEmail = normalizeEmail(process.env.OWNER_EMAIL || 'owner@local');
    const ownerUserId = (process.env.OWNER_USER_ID || 'owner-user-id').trim();
    const ownerWorkspace = await apiStore.getWorkspaceForUser(ownerUserId);
    return {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: ownerEmail,
      userRole: ownerRole,
      ...(ownerWorkspace ? { workspaceId: ownerWorkspace.workspaceId } : {}),
      sessionId: `owner-token-${ownerRole}`,
      lastSeenAt: new Date().toISOString(),
    };
  }

  const principal = await resolvePrincipal(headers);
  if (!principal || !can(principal.userRole, permission)) {
    return null;
  }

  return principal;
}

async function resolveMcpPrincipal(headers: HeaderCarrier): Promise<AuthUserPayload | null> {
  const authorization = normalizeHeaders(headers).get('authorization');
  const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || !/^peta_mcp_[a-f0-9]{64}$/.test(token)) return null;
  const user = await apiStore.resolveMcpToken(hash(token));
  if (!user?.workspaceId) return null;
  return {
    userId: user.userId,
    email: user.email,
    displayName: user.displayName,
    userRole: user.role,
    workspaceId: user.workspaceId,
    sessionId: 'mcp',
    lastSeenAt: new Date().toISOString(),
  };
}

async function requireMapPermission(
  headers: HeaderCarrier,
  permission: 'map:read' | 'map:write',
): Promise<AuthUserPayload | null> {
  const principal = await resolveMcpPrincipal(headers);
  if (principal) return can(principal.userRole, permission) ? principal : null;
  return requirePermission(headers, permission);
}

async function resolveMcpAccountWorkspace(headers: HeaderCarrier): Promise<string | null> {
  const cookie = normalizeHeaders(headers).get('cookie');
  if (!cookie) return null;
  const session = await resolveSessionFromHeaders({ cookie });
  if (!session || !can(session.userRole, 'map:write')) return null;
  const workspace = await apiStore.getWorkspaceForUser(session.userId);
  return workspace?.ownerUserId === session.userId ? workspace.workspaceId : null;
}

function workspaceScope(principal: AuthUserPayload): string {
  return principal.workspaceId ?? '__workspace-not-provisioned__';
}

const app = new Elysia({ name: 'peta-community-api' })
  .use(cors({ origin: ALLOWED_API_ORIGINS, credentials: true }))
  .derive(({ request }) => ({
    requestId: request.headers.get('x-request-id') ?? crypto.randomUUID(),
  }))
  .onBeforeHandle(({ request }) => validateBrowserMutation(request, request.headers))
  .onError(({ code, error, set, requestId }) => {
    if (code === 'NOT_FOUND') {
      set.status = 404;
      return {
        type: 'urn:peta-community:error:not-found',
        title: 'Resource Not Found',
        status: 404,
        detail: 'Resource tidak ditemukan',
        requestId,
      };
    }

    if (set.status === 401) {
      return {
        type: 'urn:peta-community:error:unauthorized',
        title: 'Unauthorized',
        status: 401,
        detail: 'Autentikasi diperlukan',
        requestId,
      };
    }

    if (set.status === 403) {
      return {
        type: 'urn:peta-community:error:forbidden',
        title: 'Forbidden',
        status: 403,
        detail: 'Akses ditolak',
        requestId,
      };
    }

    console.error(`[peta-api:${requestId}]`, error);
    set.status = 500;
    return {
      type: 'urn:peta-community:error:internal-error',
      title: 'Internal Server Error',
      status: 500,
      detail: 'Terjadi kesalahan internal. Gunakan requestId untuk pelacakan.',
      requestId,
    };
  })
  .get('/health/live', ({ requestId }) => ({
    ok: true,
    service: 'peta-api',
    status: 'healthy',
    timestamp: new Date().toISOString(),
    requestId,
  }))
  .get('/health/ready', async ({ requestId, set }) => {
    const health = await apiStore.health().catch(() => null);
    const storageReady = health ? await probeStorage(health as Record<string, unknown>) : false;
    const redisConfigured = Boolean(process.env.REDIS_URL?.trim());
    const redisReady = redisConfigured ? await probeRedis(process.env.REDIS_URL!.trim()) : true;
    const databaseReady = Boolean(health && (health.storage !== 'postgres' || ('database' in health && health.database === 'connected')));
    const ready = storageReady && databaseReady && redisReady;
    set.status = ready ? 200 : 503;
    return {
      ok: ready,
      service: 'peta-api',
      dependencies: {
        storage: storageReady && health ? health.storage : 'unavailable',
        database: databaseReady ? (health?.storage === 'postgres' ? 'connected' : 'standby') : 'unavailable',
        cache: redisConfigured ? (redisReady ? 'connected' : 'unavailable') : 'not-configured',
      },
      timestamp: new Date().toISOString(),
      requestId,
    };
  })
  .get('/api/v1/meta', () => ({
    name: 'Peta Community',
    version: '1.0.0',
    billing: false,
    environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    features: [
      'maps',
      'editor',
      'drawing',
      'export-svg',
      'export-text',
      'export-json',
      'rbac',
      'share-contract',
      'mcp-boundary',
      'realtime-boundary',
      'worker-boundary',
      ...(process.env.STORAGE_DRIVER === 'postgres' ? ['durable-persistent-store'] : ['file-store']),
    ],
  }))
  .post(
    '/api/v1/auth/login',
    async ({ body, request, set }) => {
      const email = normalizeEmail((body as { email?: string }).email ?? '');
      const password = (body as { password?: string }).password ?? '';
      const rateKeys = loginRateKey(request.headers, email);
      const ipRateLimit = loginRateLimiter.check(rateKeys.ipKey);
      const emailRateLimit = loginRateLimiter.check(rateKeys.emailKey);
      const rateLimit = ipRateLimit.limited ? ipRateLimit : emailRateLimit;
      if (rateLimit.limited) {
        set.status = 429;
        set.headers['Retry-After'] = String(rateLimit.retryAfterSeconds);
        return {
          ok: false,
          code: 'AUTH_RATE_LIMITED' as const,
          error: 'Terlalu banyak percobaan login. Tunggu sebentar lalu coba lagi.',
        };
      }

      const user = email ? await apiStore.getUserByEmail(email) : null;
      if (!user || !password || !verifyPassword(password, user.passwordHash ?? '')) {
        loginRateLimiter.registerFailure(rateKeys.ipKey);
        loginRateLimiter.registerFailure(rateKeys.emailKey);
        set.status = 401;
        return { ok: false, error: 'Email atau password salah' };
      }
      loginRateLimiter.clear(rateKeys.ipKey);
      loginRateLimiter.clear(rateKeys.emailKey);

      const userId = user.userId;
      const userAgent = request.headers.get('user-agent') ?? 'unknown';
      const clientIp =
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
        request.headers.get('x-real-ip') ??
        undefined;
      const session = await apiStore.createSession(userId, userAgent, clientIp);
      const ttlSeconds = Math.max(3600, Math.floor((new Date(session.expiresAt).getTime() - Date.now()) / 1000));
      const csrfToken = createCsrfToken();
      const headers = new Headers({ 'Content-Type': 'application/json' });
      headers.append('Set-Cookie', buildSetCookie(session.sessionId, ttlSeconds, request.headers));
      headers.append('Set-Cookie', buildCsrfCookie(csrfToken, ttlSeconds, request.headers));

      const responseBody = {
        ok: true,
        user: {
          userId: session.userId,
          email: session.email,
          displayName: user.displayName,
          userRole: session.userRole,
          lastSeenAt: session.lastSeenAt,
          createdAt: session.createdAt,
        },
      };

      return new Response(JSON.stringify(responseBody), { status: 200, headers });
    },
    {
      body: t.Object({
        email: t.String(),
        password: t.String(),
      }),
    }
  )
  .post(
    '/api/v1/auth/logout',
    async ({ body, headers }) => {
      const principal = await resolvePrincipal(headers);

      const isAll = (body as { all?: boolean } | undefined)?.all === true;
      if (!principal) {
        const responseHeaders = new Headers({ 'Content-Type': 'application/json' });
        responseHeaders.append('Set-Cookie', clearSessionCookie(headers));
        responseHeaders.append('Set-Cookie', clearCsrfCookie(headers));
        return new Response(
          JSON.stringify({
            ok: true,
            revoked: 0,
            message: 'No active login session',
          }),
          {
            status: 200,
            headers: responseHeaders,
          },
        );
      }

      if (isAll) {
        const revoked = await apiStore.revokeAllSessionsForUser(principal.userId);
        const responseHeaders = new Headers({ 'Content-Type': 'application/json' });
        responseHeaders.append('Set-Cookie', clearSessionCookie(headers));
        responseHeaders.append('Set-Cookie', clearCsrfCookie(headers));
        return new Response(JSON.stringify({ ok: true, revoked }), {
          status: 200,
          headers: responseHeaders,
        });
      }

      await apiStore.revokeSession(principal.sessionId);
      const responseHeaders = new Headers({ 'Content-Type': 'application/json' });
      responseHeaders.append('Set-Cookie', clearSessionCookie(headers));
      responseHeaders.append('Set-Cookie', clearCsrfCookie(headers));
      return new Response(JSON.stringify({ ok: true, revoked: 1 }), {
        status: 200,
        headers: responseHeaders,
      });
    },
    {
      body: t.Optional(
        t.Object({
          all: t.Optional(t.Boolean()),
        }),
      ),
    }
  )
  .get('/api/v1/auth/me', async ({ headers }) => {
    const principal = await resolvePrincipal(headers);
    if (!principal) {
      return { authenticated: false } as AuthMePayload;
    }

    const session = await resolveSessionFromHeaders(headers);
    const requestHeaders = normalizeHeaders(headers);
    if (session && !parseCookieValue(requestHeaders.get('cookie'), CSRF_COOKIE_NAME)) {
      const csrfToken = createCsrfToken();
      const ttlSeconds = Math.max(60, Math.floor((Date.parse(session.expiresAt) - Date.now()) / 1000));
      const csrfCookie = buildCsrfCookie(csrfToken, ttlSeconds, requestHeaders);
      return new Response(
        JSON.stringify({
          authenticated: true,
          user: publicAuthPayload(principal),
        } as AuthMePayload),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Set-Cookie': csrfCookie,
          },
        },
      );
    }

    return {
      authenticated: true,
      user: publicAuthPayload(principal),
    } as AuthMePayload;
  })
  .get('/api/v1/admin/users', async ({ headers, set }) => {
    const principal = await requirePermission(headers, 'user:manage');
    if (!principal) {
      set.status = 403;
      return { ok: false, error: 'Forbidden' };
    }
    const users = await apiStore.listUsers();
    return {
      ok: true,
      users: users.map((user) => ({
        userId: user.userId,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        ...(user.workspaceId ? { workspaceId: user.workspaceId } : {}),
      })),
    };
  })
  .post(
    '/api/v1/admin/users',
    async ({ body, headers, set }) => {
      const principal = await requirePermission(headers, 'user:manage');
      if (!principal) {
        set.status = 403;
        return { ok: false, error: 'Forbidden' };
      }
      const email = normalizeEmail(body.email);
      const displayName = boundedText(body.displayName, 120);
      const password = body.password.trim();
      if (!email || !email.includes('@') || !displayName || password.length < 8) {
        set.status = 400;
        return { ok: false, error: 'Nama, email valid, dan password minimal 8 karakter wajib diisi' };
      }
      try {
        const created = await apiStore.createUser({ email, displayName, password });
        set.status = 201;
        return {
          ok: true,
          user: {
            userId: created.userId,
            email: created.email,
            displayName: created.displayName,
            role: created.role,
            ...(created.workspaceId ? { workspaceId: created.workspaceId } : {}),
          },
        };
      } catch (error) {
        set.status = 409;
        return { ok: false, error: safeError(error) };
      }
    },
    { body: t.Object({ email: t.String(), displayName: t.String(), password: t.String() }) },
  )
  .patch(
    '/api/v1/admin/users/:userId',
    async ({ params, body, headers, set }) => {
      const principal = await requirePermission(headers, 'user:manage');
      if (!principal) {
        set.status = 403;
        return { ok: false, error: 'Forbidden' };
      }
      const email = body.email === undefined ? undefined : normalizeEmail(body.email);
      const displayName = body.displayName === undefined ? undefined : boundedText(body.displayName, 120);
      const password = body.password === undefined ? undefined : body.password.trim();
      if ((email !== undefined && (!email || !email.includes('@'))) || (displayName !== undefined && !displayName) || (password !== undefined && password.length < 8)) {
        set.status = 400;
        return { ok: false, error: 'Nama, email valid, dan password minimal 8 karakter wajib diisi' };
      }
      if (email === undefined && displayName === undefined && password === undefined) {
        set.status = 400;
        return { ok: false, error: 'Tidak ada perubahan pengguna' };
      }
      try {
        const updated = await apiStore.updateUser(params.userId, { ...(email !== undefined ? { email } : {}), ...(displayName !== undefined ? { displayName } : {}), ...(password !== undefined ? { password } : {}) });
        return { ok: true, user: { userId: updated.userId, email: updated.email, displayName: updated.displayName, role: updated.role, ...(updated.workspaceId ? { workspaceId: updated.workspaceId } : {}) } };
      } catch (error) {
        set.status = 409;
        return { ok: false, error: safeError(error) };
      }
    },
    { params: t.Object({ userId: t.String() }), body: t.Partial(t.Object({ email: t.String(), displayName: t.String(), password: t.String() })) },
  )
  .delete('/api/v1/admin/users/:userId', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'user:manage');
    if (!principal) {
      set.status = 403;
      return { ok: false, error: 'Forbidden' };
    }
    try {
      await apiStore.deleteUser(params.userId);
      return { ok: true };
    } catch (error) {
      set.status = 409;
      return { ok: false, error: safeError(error) };
    }
  }, { params: t.Object({ userId: t.String() }) })
  .get('/api/v1/auth/sessions', async ({ headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return {
        ok: false,
        error: 'Unauthorized',
      };
    }

    const sessions = await apiStore.listActiveSessions(principal.userId);
    return {
      ok: true,
      userId: principal.userId,
      sessions: sessions.map((session) => ({
        sessionId: publicSessionHandle(session.sessionId),
        userId: session.userId,
        email: session.email,
        userRole: session.userRole,
        createdAt: session.createdAt,
        lastSeenAt: session.lastSeenAt,
        expiresAt: session.expiresAt,
      } satisfies SessionPayload)),
    };
  })
  .delete(
    '/api/v1/auth/sessions/:sessionId',
    async ({ params, headers, set }) => {
      const principal = await requirePermission(headers, 'map:read');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }

      const sessionId = params.sessionId === 'current'
        ? principal.sessionId
        : (await apiStore.listActiveSessions(principal.userId)).find((session) => publicSessionHandle(session.sessionId) === params.sessionId)?.sessionId;
      if (!sessionId) {
        set.status = 404;
        return { ok: false, error: 'Session not found' };
      }
      const target = await apiStore.getSession(sessionId);
      if (!target || target.userId !== principal.userId) {
        set.status = 404;
        return { ok: false, error: 'Session not found' };
      }

      const revoked = await apiStore.revokeSession(sessionId);
      return { ok: revoked };
    },
    {
      params: t.Object({
        sessionId: t.String(),
      }),
    }
  )
  .get('/api/v1/me/favorites', async ({ headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }

    const favorites = await apiStore.listFavorites(principal.userId, workspaceScope(principal));
    return { ok: true, favorites };
  })
  .put('/api/v1/me/favorites/:mapId', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }

    const favorites = await apiStore.setFavorite(principal.userId, params.mapId, workspaceScope(principal));
    return { ok: true, favorites };
  })
  .delete(
    '/api/v1/me/favorites/:mapId',
    async ({ params, headers, set }) => {
      const principal = await requirePermission(headers, 'map:read');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }

      const favorites = await apiStore.unsetFavorite(principal.userId, params.mapId, workspaceScope(principal));
      return { ok: true, favorites };
    },
    {
      params: t.Object({
        mapId: t.String(),
      }),
    }
  )
  .get('/api/v1/me/share-links', async ({ headers, set }) => {
    const principal = await requirePermission(headers, 'share:write');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }

    const links = await apiStore.listSharedLinks(principal.userId, workspaceScope(principal));
    const result = links
      .map((entry) => ({
        mapId: entry.mapId,
        token: entry.token,
        role: 'viewer' as const,
        createdAt: entry.createdAt,
        ...(entry.expiresAt ? { expiresAt: entry.expiresAt } : {}),
        passwordProtected: Boolean(entry.passwordHash),
      } satisfies ShareLinkSummary))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

    return {
      ok: true,
      links: result,
    };
  })
  .post(
    '/api/v1/maps/validate-title',
    ({ body }) => {
      const validated = boundedText(body.title, 120);
      return { ok: true, title: validated };
    },
    { body: t.Object({ title: t.String() }) }
  )
  .get('/api/v1/internal/mcp-auth', async ({ headers, set }) => {
    set.headers['cache-control'] = 'no-store';
    const principal = await resolveMcpPrincipal(headers);
    if (!principal || !can(principal.userRole, 'map:read') || !can(principal.userRole, 'map:write')) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    return { ok: true };
  })
  .get('/api/v1/account/mcp-tokens', async ({ headers, set }) => {
    set.headers['cache-control'] = 'no-store';
    const workspaceId = await resolveMcpAccountWorkspace(headers);
    if (!workspaceId) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    return { endpoint: mcpPublicEndpoint(process.env.MCP_PUBLIC_HOST), tokens: await apiStore.listMcpTokens(workspaceId) };
  })
  .post('/api/v1/account/mcp-tokens', async ({ body, headers, set }) => {
    set.headers['cache-control'] = 'no-store';
    const workspaceId = await resolveMcpAccountWorkspace(headers);
    if (!workspaceId) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const label = boundedText(body.label, 80).trim();
    if (!label) {
      set.status = 400;
      return { ok: false, error: 'Nama token wajib diisi.' };
    }
    const token = `peta_mcp_${randomBytes(32).toString('hex')}`;
    const entry = { id: randomUUID(), label, createdAt: new Date().toISOString() };
    await apiStore.createMcpToken({ ...entry, workspaceId, tokenHash: hash(token) });
    set.status = 201;
    return { ...entry, token };
  }, { body: t.Object({ label: t.String({ maxLength: 80 }) }) })
  .delete('/api/v1/account/mcp-tokens/:id', async ({ headers, params, set }) => {
    set.headers['cache-control'] = 'no-store';
    const workspaceId = await resolveMcpAccountWorkspace(headers);
    if (!workspaceId) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    await apiStore.revokeMcpToken(params.id, workspaceId);
    return { ok: true };
  })
  .get('/api/v1/maps', async ({ headers, set }) => {
    const principal = await requireMapPermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const docs = await apiStore.listMaps(workspaceScope(principal));
    return Promise.all(docs.map((document) => attachmentStore.hydrateDocumentReferences(document)));
  })
  .get('/api/v1/maps/pins', async ({ headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    return { ok: true, pinnedMapIds: await apiStore.listPinnedMaps(workspaceScope(principal)) };
  })
  .put(
    '/api/v1/maps/:id/pin',
    async ({ params, body, headers, set }) => {
      const principal = await requirePermission(headers, 'map:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }
      const pinnedMapIds = await apiStore.setMapPinned(params.id, body.pinned, workspaceScope(principal));
      if (!pinnedMapIds) {
        set.status = 404;
        return { ok: false, error: 'Map aktif tidak ditemukan' };
      }
      return { ok: true, pinnedMapIds };
    },
    { body: t.Object({ pinned: t.Boolean() }) },
  )
  .get('/api/v1/archive', async ({ headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const docs = await apiStore.listArchivedMaps(workspaceScope(principal));
    return Promise.all(docs.map((document) => attachmentStore.hydrateDocumentReferences(document)));
  })
  .post('/api/v1/maps/:id/archive', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'map:write');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const archived = await apiStore.archiveMap(params.id, workspaceScope(principal));
    if (!archived) {
      set.status = 404;
      return { ok: false, error: 'Map aktif tidak ditemukan' };
    }
    return { ok: true, map: archived };
  })
  .post('/api/v1/archive/:id/restore', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'map:write');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const restored = await apiStore.restoreArchivedMap(params.id, workspaceScope(principal));
    if (!restored) {
      set.status = 404;
      return { ok: false, error: 'Map arsip tidak ditemukan' };
    }
    return { ok: true, map: restored };
  })
  .post(
    '/api/v1/maps',
    async ({ body, headers, set }) => {
      const principal = await requireMapPermission(headers, 'map:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }
      let newDoc: MapDocument;
      try {
        newDoc = prepareCreatedMap(body);
      } catch (error) {
        set.status = 400;
        return { ok: false, error: safeError(error) };
      }
      const saved = await apiStore.saveMap(newDoc, principal.userId, workspaceScope(principal));
      await attachmentStore.reconcileDocument(saved);
      await attachmentStore.reconcileVersionAttachments(saved.mapId);
      return { ok: true, map: saved };
    },
    {
      body: t.Object({
        title: t.Optional(t.String()),
        layout: t.Optional(t.String()),
        document: t.Optional(t.Any()),
      }),
    }
  )
  .get('/api/v1/maps/:id', async ({ params, headers, set }) => {
    const principal = await requireMapPermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }

    const doc = await apiStore.getMap(params.id, workspaceScope(principal));
    if (!doc) {
      set.status = 404;
      return { error: 'Map not found' };
    }
    return attachmentStore.hydrateDocumentReferences(doc);
  })
  .get('/api/v1/maps/:id/versions', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const doc = await apiStore.getMap(params.id, workspaceScope(principal));
    if (!doc) {
      set.status = 404;
      return { ok: false, error: 'Map not found' };
    }
    return { ok: true, versions: await apiStore.listVersions(params.id, workspaceScope(principal)) };
  })
  .get('/api/v1/maps/:id/versions/:versionId', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const version = await apiStore.getVersion(params.id, params.versionId, workspaceScope(principal));
    if (!version) {
      set.status = 404;
      return { ok: false, error: 'Version not found' };
    }
    return { ok: true, version };
  })
  .post(
    '/api/v1/maps/:id/versions',
    async ({ params, body, headers, set }) => {
      const principal = await requirePermission(headers, 'map:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }
      const name = boundedText(body.name, 80);
      if (!name) {
        set.status = 400;
        return { ok: false, error: 'Nama versi wajib diisi' };
      }
      const description = boundedText(body.description || '', 240);
      const version = await apiStore.createNamedVersion(params.id, {
        name,
        ...(description ? { description } : {}),
        actorId: principal.userId,
      }, workspaceScope(principal));
      if (!version) {
        set.status = 404;
        return { ok: false, error: 'Map not found' };
      }
      await attachmentStore.reconcileVersionAttachments(params.id);
      return { ok: true, version };
    },
    { body: t.Object({ name: t.String(), description: t.Optional(t.String()) }) }
  )
  .post('/api/v1/maps/:id/versions/:versionId/restore', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'map:write');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const restored = await apiStore.restoreVersion(params.id, params.versionId, principal.userId, workspaceScope(principal));
    if (!restored) {
      set.status = 404;
      return { ok: false, error: 'Map or version not found' };
    }
    await attachmentStore.reconcileDocument(restored);
    await attachmentStore.reconcileVersionAttachments(params.id);
    return { ok: true, map: restored };
  })
  .put(
    '/api/v1/maps/:id',
    async ({ params, body, headers, set }) => {
      const principal = await requireMapPermission(headers, 'map:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }

      const current = await apiStore.getMap(params.id, workspaceScope(principal));
      if (!current) {
        set.status = 404;
        return { error: 'Map not found' };
      }
      let updated: MapDocument;
      try {
        const patch = body && typeof body === 'object' && !Array.isArray(body)
          ? body as Partial<MapDocument>
          : {};
        updated = normalizeMapDocument({
          ...current,
          ...patch,
          title: patch.title ?? current.title,
          updatedAt: new Date().toISOString(),
        }, { mapId: params.id });
      } catch (error) {
        set.status = 400;
        return { ok: false, ...documentError(error) };
      }
      const documentCapabilities = normalizeHeaders(headers).get(DOCUMENT_CAPABILITY_HEADER);
      if ((!supportsVisualMetadata(documentCapabilities) && removesVisualMetadata(current, updated))
        || (!supportsManualSizing(documentCapabilities) && removesManualSizing(current, updated))) {
        set.status = 428;
        return {
          ok: false,
          code: 'DOCUMENT_CLIENT_RELOAD_REQUIRED',
          error: 'Versi editor ini belum mendukung gaya peta yang tersimpan. Muat ulang halaman sebelum menyimpan lagi.',
        };
      }
      // Bind the compatibility check to the document we inspected, including headerless clients.
      const expectedRevision = expectedDocumentRevision(headers, body) ?? current.documentRevision ?? 1;
      let saved: MapDocument;
      try {
        saved = await apiStore.saveMap(updated, principal.userId, workspaceScope(principal), expectedRevision);
      } catch (error) {
        if (error instanceof DocumentRevisionConflictError) {
          set.status = 409;
          return {
            ok: false,
            error: 'Peta sudah berubah di sesi lain. Muat ulang sebelum menyimpan lagi.',
            latestRevision: error.actualRevision,
            expectedRevision: error.expectedRevision,
          };
        }
        throw error;
      }
      await attachmentStore.reconcileDocument(saved);
      await attachmentStore.reconcileVersionAttachments(params.id);
      return { ok: true, map: saved };
    },
    { body: t.Any() }
  )
  .delete(
    '/api/v1/maps/:id',
    async ({ params, headers, set }) => {
      const principal = await requireMapPermission(headers, 'map:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }

      const deleted = await apiStore.deleteMap(params.id, workspaceScope(principal));
      if (!deleted) {
        set.status = 404;
        return { error: 'Map not found' };
      }
      return { ok: true, deletedId: params.id };
    }
  )
  .get('/api/v1/trash', async ({ headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const docs = await apiStore.listTrash(workspaceScope(principal));
    return docs;
  })
  .post(
    '/api/v1/trash/purge',
    async ({ body, headers, set }) => {
      const principal = await requirePermission(headers, 'purge:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }

      const mapIds = [...new Set(body.mapIds.map((id) => id.trim()).filter(Boolean))];
      if (mapIds.length === 0 || mapIds.length > 500 || mapIds.some((id) => id.length > 200)) {
        set.status = 400;
        return { ok: false, error: 'Pilih 1 sampai 500 item Sampah yang valid' };
      }

      const purgedIds = await apiStore.purgeTrash(mapIds, workspaceScope(principal));
      return {
        ok: true,
        purgedIds,
        skippedIds: mapIds.filter((id) => !purgedIds.includes(id)),
      };
    },
    {
      body: t.Object({
        mapIds: t.Array(t.String()),
      }),
    },
  )
  .post(
    '/api/v1/trash/:id/restore',
    async ({ params, headers, set }) => {
      const principal = await requirePermission(headers, 'map:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }

      const restored = await apiStore.restoreTrash(params.id, workspaceScope(principal));
      if (!restored) {
        set.status = 404;
        return { error: 'Trash item not found' };
      }
      return { ok: true, map: restored };
    }
  )
  .post(
    '/api/v1/layout',
    ({ body, set }) => {
      try {
        const doc = normalizeMapDocument(body.doc);
        const layout = normalizeMapLayout(body.layout, doc.layout);
        const result = normalizeMapDocument(layoutDocument(doc, layout));
        return { ok: true, doc: result };
      } catch (error) {
        set.status = 400;
        return { ok: false, ...documentError(error) };
      }
    },
    {
      body: t.Object({
        doc: t.Any(),
        layout: t.String(),
      }),
    }
  )
  .post(
    '/api/v1/export/svg',
    async ({ body, headers, set }) => {
      const principal = await requirePermission(headers, 'map:read');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }
      let doc: MapDocument;
      try {
        doc = normalizeMapDocument(body);
      } catch (error) {
        set.status = 400;
        return { ok: false, ...documentError(error) };
      }
      const readable = typeof doc.mapId === 'string'
        ? await apiStore.getMap(doc.mapId, workspaceScope(principal))
        : null;
      if (!readable) {
        set.status = 404;
        return { ok: false, error: 'Map tidak ditemukan' };
      }
      const attachmentUrls = await resolveExportDrawingImages(
        doc,
        (attachmentId, mapId) => attachmentStore.resolveImageDataUrl(attachmentId, mapId),
      );
      const svg = documentToSvg(doc, { attachmentUrls });
      set.headers['Cache-Control'] = 'private, no-store';
      return { ok: true, svg, mimeType: 'image/svg+xml' };
    },
    { body: t.Any() }
  )
  .post(
    '/api/v1/export/text',
    ({ body, set }) => {
      try {
        const doc = normalizeMapDocument(body);
        const text = documentToText(doc);
        return { ok: true, text, mimeType: 'text/plain' };
      } catch (error) {
        set.status = 400;
        return { ok: false, ...documentError(error) };
      }
    },
    { body: t.Any() }
  )
  .post(
    '/api/v1/share',
    async ({ body, headers, set }) => {
      const principal = await requirePermission(headers, 'share:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }

      try {
        // Public tokens currently authorize reads only. Keep accepting the legacy
        // role field, but persist the effective capability instead of promising edits.
        const role: ShareRole = 'viewer';
        const input: { mapId: string; role: ShareRole; createdBy: string; expiresAt?: string; password?: string } = {
          mapId: body.mapId,
          role,
          createdBy: principal.userId,
        };
        if (body.expiresAt) {
          const normalizedExpiry = normalizeShareExpiry(body.expiresAt);
          if (normalizedExpiry) input.expiresAt = normalizedExpiry;
        }
        if (body.password) {
          const password = normalizeSharePassword(body.password);
          if (password) input.password = password;
        }
        const result = await apiStore.createShare(input, workspaceScope(principal));
        const sharePageOrigin = await resolvePublicSharePageOrigin();
        return {
          ok: true,
          token: result.token,
          sharePath: `/share/${result.token}`,
          ...(sharePageOrigin
            ? { shareUrl: `${sharePageOrigin}/share/${result.token}` }
            : {}),
          role: 'viewer' as const,
          accessMode: 'read-only' as const,
          capabilities: PUBLIC_SHARE_CAPABILITIES,
          expiresAt: result.entry.expiresAt,
          passwordProtected: Boolean(result.entry.passwordHash),
        };
      } catch (error) {
        const rawMessage = error instanceof Error ? error.message : '';
        const message = /^(Password |Masa berlaku)/u.test(rawMessage) ? rawMessage : safeError(error);
        if (message.startsWith('Password minimal') || message.startsWith('Password maksimal') || message.startsWith('Masa berlaku')) {
          set.status = 400;
          return { ok: false, code: 'SHARE_PASSWORD_INVALID' as const, error: message };
        }
        set.status = 404;
        return { ok: false, error: 'Map not found' };
      }
    },
    {
      body: t.Object({
        mapId: t.String(),
        role: t.Optional(t.String()),
        expiresAt: t.Optional(t.String()),
        password: t.Optional(t.String()),
      }),
    }
  )
  .get(
    '/api/v1/share/:token',
    async ({ params, headers, request, set }) => {
      set.headers['Cache-Control'] = PUBLIC_SHARE_CACHE_CONTROL;
      try {
        const password = sharePasswordHeader(headers);
        const result = await resolvePublicShare(params.token, password, request.headers);
        const attachments = (await Promise.all(
          result.doc.nodes.map((node) => attachmentStore.listNodeAttachments(result.doc.mapId, node.id)),
        )).flat();
        return {
          ok: true,
          token: params.token,
          role: 'viewer' as const,
          accessMode: 'read-only' as const,
          capabilities: PUBLIC_SHARE_CAPABILITIES,
          documentRevision: result.doc.documentRevision,
          updatedAt: result.doc.updatedAt,
          doc: result.doc,
          attachments,
        };
      } catch (error) {
        if (error instanceof PublicShareRateLimitedError) {
          set.status = 429;
          set.headers['Retry-After'] = String(error.retryAfterSeconds);
          return { ok: false, code: 'SHARE_RATE_LIMITED' as const, error: error.message };
        }
        const failure = publicShareError(error);
        set.status = failure.status;
        return { ok: false, code: failure.code, error: failure.message };
      }
    }
  )
  .get('/api/v1/share/:token/status', async ({ params, headers, request, set }) => {
    set.headers['Cache-Control'] = PUBLIC_SHARE_CACHE_CONTROL;
    try {
      const password = sharePasswordHeader(headers);
      const result = await resolvePublicShare(params.token, password, request.headers);
      return {
        ok: true,
        mapId: result.doc.mapId,
        role: 'viewer' as const,
        accessMode: 'read-only' as const,
        capabilities: PUBLIC_SHARE_CAPABILITIES,
        documentRevision: result.doc.documentRevision,
        updatedAt: result.doc.updatedAt,
      };
    } catch (error) {
      if (error instanceof PublicShareRateLimitedError) {
        set.status = 429;
        set.headers['Retry-After'] = String(error.retryAfterSeconds);
        return { ok: false, code: 'SHARE_RATE_LIMITED' as const, error: error.message };
      }
      const failure = publicShareError(error);
      set.status = failure.status;
      return { ok: false, code: failure.code, error: failure.message };
    }
  })
  .post('/api/v1/share/:token/revoke', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'share:write');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }

    try {
      validateShareToken(params.token);
    } catch {
      set.status = 404;
      return { ok: false, error: 'Share tidak ditemukan' };
    }

    const revoked = await apiStore.revokeShare(params.token, workspaceScope(principal));
    return { ok: revoked };
  })
  .post('/api/v1/share/:token/unlock', async ({ params, headers, request, set }) => {
    set.headers['Cache-Control'] = PUBLIC_SHARE_CACHE_CONTROL;
    try {
      const password = sharePasswordHeader(headers);
      const result = await resolvePublicShare(params.token, password, request.headers);
      const attachments = (await Promise.all(
        result.doc.nodes.map((node) => attachmentStore.listNodeAttachments(result.doc.mapId, node.id)),
      )).flat();
      return {
        ok: true,
        token: params.token,
        role: 'viewer' as const,
        accessMode: 'read-only' as const,
        capabilities: PUBLIC_SHARE_CAPABILITIES,
        documentRevision: result.doc.documentRevision,
        updatedAt: result.doc.updatedAt,
        doc: result.doc,
        attachments,
      };
    } catch (error) {
      if (error instanceof PublicShareRateLimitedError) {
        set.status = 429;
        set.headers['Retry-After'] = String(error.retryAfterSeconds);
        return { ok: false, code: 'SHARE_RATE_LIMITED' as const, error: error.message };
      }
      const failure = publicShareError(error);
      set.status = failure.status;
      return { ok: false, code: failure.code, error: failure.message };
    }
  })
  .get('/api/v1/maps/:id/nodes/:nodeId/attachments', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'attachment:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const document = await apiStore.getMap(params.id, workspaceScope(principal));
    if (!document || !document.nodes.some((item) => item.id === params.nodeId)) {
      set.status = 404;
      return { ok: false, error: 'Node tidak ditemukan' };
    }
    const attachments = await attachmentStore.listNodeAttachments(params.id, params.nodeId);
    return { ok: true, attachments };
  })
  .patch(
    '/api/v1/maps/:id/nodes/:nodeId/attachments/:refId',
    async ({ params, body, headers, set }) => {
      const principal = await requirePermission(headers, 'attachment:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }
      const document = await apiStore.getMap(params.id, workspaceScope(principal));
      const selectedNode = document?.nodes.find((item) => item.id === params.nodeId);
      if (!document || !selectedNode?.attachments?.some((item) => item.id === params.refId)) {
        set.status = 404;
        return { ok: false, error: 'Lampiran tidak ditemukan' };
      }
      const patch = {
        ...(body.caption !== undefined ? { caption: boundedText(body.caption, 240) } : {}),
        ...(body.altText !== undefined ? { altText: boundedText(body.altText, 240) } : {}),
        ...(body.decorative !== undefined ? { decorative: body.decorative } : {}),
        ...(body.displayMode === 'list'
          ? { displayMode: 'list' as const }
          : body.displayMode === 'thumbnail'
            ? { displayMode: 'thumbnail' as const }
            : {}),
      };
      const updated = updateNodeAttachment(document, params.nodeId, params.refId, patch);
      const saved = await apiStore.saveMap(updated, principal.userId, workspaceScope(principal), document.documentRevision);
      await attachmentStore.reconcileDocument(saved);
      await attachmentStore.reconcileVersionAttachments(params.id);
      const attachments = await attachmentStore.listNodeAttachments(params.id, params.nodeId);
      return { ok: true, map: saved, attachment: attachments.find((item) => item.refId === params.refId) };
    },
    {
      body: t.Object({
        caption: t.Optional(t.String()),
        altText: t.Optional(t.String()),
        decorative: t.Optional(t.Boolean()),
        displayMode: t.Optional(t.String()),
      }),
    },
  )
  .delete('/api/v1/maps/:id/nodes/:nodeId/attachments/:refId', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'attachment:delete');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const document = await apiStore.getMap(params.id, workspaceScope(principal));
    const selectedNode = document?.nodes.find((item) => item.id === params.nodeId);
    if (!document || !selectedNode?.attachments?.some((item) => item.id === params.refId)) {
      set.status = 404;
      return { ok: false, error: 'Lampiran tidak ditemukan' };
    }
    const updated = removeNodeAttachment(document, params.nodeId, params.refId);
    const saved = await apiStore.saveMap(updated, principal.userId, workspaceScope(principal), document.documentRevision);
    await attachmentStore.reconcileDocument(saved);
    await attachmentStore.reconcileVersionAttachments(params.id);
    return { ok: true, map: saved };
  })
  .get('/api/v1/maps/:id/nodes/:nodeId/links', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'map:read');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const document = await apiStore.getMap(params.id, workspaceScope(principal));
    const selectedNode = document?.nodes.find((item) => item.id === params.nodeId);
    if (!document || !selectedNode) {
      set.status = 404;
      return { ok: false, error: 'Node tidak ditemukan' };
    }
    return { ok: true, links: selectedNode.links ?? [] };
  })
  .post(
    '/api/v1/maps/:id/nodes/:nodeId/links',
    async ({ params, body, headers, set }) => {
      const principal = await requirePermission(headers, 'attachment:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }
      const document = await apiStore.getMap(params.id, workspaceScope(principal));
      if (!document?.nodes.some((item) => item.id === params.nodeId)) {
        set.status = 404;
        return { ok: false, error: 'Node tidak ditemukan' };
      }
      try {
        const link = {
          id: `link_${randomUUID()}`,
          url: validateHttpUrl(body.url),
          ...(boundedText(body.title ?? '', 120) ? { title: boundedText(body.title ?? '', 120) } : {}),
        };
        const saved = await apiStore.saveMap(addNodeLink(document, params.nodeId, link), principal.userId, workspaceScope(principal), document.documentRevision);
        return { ok: true, map: saved, link };
      } catch (error) {
        set.status = 400;
        return { ok: false, error: safeError(error) };
      }
    },
    { body: t.Object({ url: t.String(), title: t.Optional(t.String()) }) },
  )
  .patch(
    '/api/v1/maps/:id/nodes/:nodeId/links/:linkId',
    async ({ params, body, headers, set }) => {
      const principal = await requirePermission(headers, 'attachment:write');
      if (!principal) {
        set.status = 401;
        return { ok: false, error: 'Unauthorized' };
      }
      const document = await apiStore.getMap(params.id, workspaceScope(principal));
      const selectedNode = document?.nodes.find((item) => item.id === params.nodeId);
      if (!document || !selectedNode?.links?.some((item) => item.id === params.linkId)) {
        set.status = 404;
        return { ok: false, error: 'Tautan tidak ditemukan' };
      }
      try {
        const patch = {
          ...(body.url !== undefined ? { url: validateHttpUrl(body.url) } : {}),
          ...(body.title !== undefined ? { title: boundedText(body.title, 120) } : {}),
        };
        const saved = await apiStore.saveMap(updateNodeLink(document, params.nodeId, params.linkId, patch), principal.userId, workspaceScope(principal), document.documentRevision);
        return { ok: true, map: saved };
      } catch (error) {
        set.status = 400;
        return { ok: false, error: safeError(error) };
      }
    },
    { body: t.Object({ url: t.Optional(t.String()), title: t.Optional(t.String()) }) },
  )
  .delete('/api/v1/maps/:id/nodes/:nodeId/links/:linkId', async ({ params, headers, set }) => {
    const principal = await requirePermission(headers, 'attachment:delete');
    if (!principal) {
      set.status = 401;
      return { ok: false, error: 'Unauthorized' };
    }
    const document = await apiStore.getMap(params.id, workspaceScope(principal));
    const selectedNode = document?.nodes.find((item) => item.id === params.nodeId);
    if (!document || !selectedNode?.links?.some((item) => item.id === params.linkId)) {
      set.status = 404;
      return { ok: false, error: 'Tautan tidak ditemukan' };
    }
    const saved = await apiStore.saveMap(removeNodeLink(document, params.nodeId, params.linkId), principal.userId, workspaceScope(principal), document.documentRevision);
    return { ok: true, map: saved };
  })
  .get(
    '/api/v1/permissions/check',
    ({ query, set }) => {
      const role = parseRole(query.role as string);
      if (!role) {
        set.status = 400;
        return { ok: false, error: 'Role tidak valid' };
      }
      const permission = query.permission as Permission;
      const allowed = can(role, permission);
      return { role, permission, allowed };
    },
    {
      query: t.Object({
        role: t.String(),
        permission: t.String(),
      }),
    }
  );

const server = createServer(async (req, res) => {
  const requestUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1:3200'}`);
  const uploadMatch = /^\/api\/v1\/maps\/([^/]+)\/nodes\/([^/]+)\/attachments$/.exec(requestUrl.pathname);
  if (req.method === 'POST' && uploadMatch) {
    try {
      await handleAttachmentUpload(req, res, decodeURIComponent(uploadMatch[1]!), decodeURIComponent(uploadMatch[2]!));
    } catch {
      if (!res.headersSent) writeJson(req, res, 500, { ok: false, error: 'Upload tidak dapat diproses' });
      else res.destroy();
    }
    return;
  }
  const contentMatch = /^\/api\/v1\/attachments\/([^/]+)\/content$/.exec(requestUrl.pathname);
  if ((req.method === 'GET' || req.method === 'HEAD') && contentMatch) {
    try {
      await handleAttachmentContent(req, res, decodeURIComponent(contentMatch[1]!));
    } catch {
      if (!res.headersSent) writeJson(req, res, 500, { ok: false, error: 'Lampiran tidak dapat dibuka' });
      else res.destroy();
    }
    return;
  }
  const sharedContentMatch = /^\/api\/v1\/share\/([^/]+)\/attachments\/([^/]+)\/content$/.exec(requestUrl.pathname);
  if ((req.method === 'GET' || req.method === 'HEAD') && sharedContentMatch) {
    try {
      await handleSharedAttachmentContent(
        req,
        res,
        decodeURIComponent(sharedContentMatch[1]!),
        decodeURIComponent(sharedContentMatch[2]!),
      );
    } catch {
      if (!res.headersSent) writeJson(req, res, 404, { ok: false, error: 'Share atau lampiran tidak ditemukan' });
      else res.destroy();
    }
    return;
  }

  const body = await readBoundedRequestBody(req);
  if (body === null) {
    writeJson(req, res, 413, { ok: false, error: 'Request terlalu besar' });
    return;
  }

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
  }

  const init: RequestInit = {
    method: req.method ?? 'GET',
    headers,
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = body as unknown as BodyInit;
  }

  const request = new Request(requestUrl, init);
  const response = await app.fetch(request);
  const responseHeaders: Record<string, string | string[]> = Object.fromEntries(
    [...response.headers.entries()].filter(([name]) => name !== 'set-cookie'),
  );
  const setCookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [];
  if (setCookies.length > 0) {
    responseHeaders['Set-Cookie'] = setCookies;
  }
  res.writeHead(response.status, responseHeaders);
  res.end(Buffer.from(await response.arrayBuffer()));
});

const port = Number(process.env.API_PORT ?? 3200);
const isDirectEntry = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]!).href;
if (isDirectEntry) {
  server.listen(port, '127.0.0.1', () => console.log(`Peta Community API listening on 127.0.0.1:${port}`));
}

export { app, server };
