import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Server as SocketIOServer } from 'socket.io';

type Role = 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer';

const HOST = process.env.REALTIME_HOST ?? '127.0.0.1';
const PORT = Number(process.env.REALTIME_PORT ?? '3300');
const OWNER_TOKEN = process.env.OWNER_API_TOKEN?.trim();
const LASER_TTL_MS = Number(process.env.REALTIME_LASER_TTL_MS ?? '2000');
const SHARE_REVALIDATE_MS = boundedEnvDuration(process.env.REALTIME_SHARE_REVALIDATE_MS, 30_000, 10_000, 300_000);
const SHARE_VALIDATION_TIMEOUT_MS = boundedEnvDuration(
  process.env.REALTIME_SHARE_VALIDATION_TIMEOUT_MS,
  5_000,
  1_000,
  10_000,
);
const AUTH_REVALIDATE_MS = boundedEnvDuration(process.env.REALTIME_AUTH_REVALIDATE_MS, 30_000, 10_000, 300_000);
const EVENT_RATE_WINDOW_MS = boundedEnvDuration(process.env.REALTIME_EVENT_RATE_WINDOW_MS, 1_000, 250, 10_000);
const EVENT_RATE_LIMIT = Math.max(10, Number(process.env.REALTIME_EVENT_RATE_LIMIT ?? 120));
const MAX_DIFF_BYTES = Math.max(1_024, Number(process.env.REALTIME_MAX_DIFF_BYTES ?? 512_000));
const MAX_MAP_ID_LENGTH = 200;
const MAX_SHARE_TOKEN_LENGTH = 256;
const MAX_SHARE_PASSWORD_LENGTH = 256;
const MAX_USER_NAME_LENGTH = 60;

function boundedEnvDuration(value: string | undefined, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value ?? fallback);
  return Number.isFinite(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback;
}

function normalizeHttpOrigin(value: string | undefined, hostOnly = false): string | null {
  const candidate = value?.trim();
  if (!candidate || candidate === '*') return null;
  try {
    const url = new URL(hostOnly && !candidate.includes('://') ? `https://${candidate}` : candidate);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function allowedBrowserOrigins(): string[] {
  const configured = (process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((value) => normalizeHttpOrigin(value))
    .filter((value): value is string => Boolean(value));
  const deployedHosts = [process.env.PRIVATE_HOST, process.env.SHARE_HOST]
    .map((value) => normalizeHttpOrigin(value, true))
    .filter((value): value is string => Boolean(value));
  const localOrigins = [
    'http://127.0.0.1:3000',
    'http://localhost:3000',
    'http://[::1]:3000',
    'http://127.0.0.1:3100',
    'http://localhost:3100',
    'http://[::1]:3100',
  ];
  return [...new Set([...configured, ...deployedHosts, ...localOrigins])];
}

const ALLOWED_BROWSER_ORIGINS = allowedBrowserOrigins();
const ALLOWED_BROWSER_ORIGIN_SET = new Set(ALLOWED_BROWSER_ORIGINS);

type PresenceState = {
  id: string;
  mapId: string;
  userName: string;
  role: Role;
  color: string;
  x: number;
  y: number;
  presenceMode: 'world' | 'screen';
  lastAt: number;
};

type LaserStroke = {
  id: string;
  mapId: string;
  x: number;
  y: number;
  updatedAt: number;
};

const presenceByMap = new Map<string, Map<string, PresenceState>>();
const lasersByMap = new Map<string, Map<string, LaserStroke>>();

function now(): number {
  return Date.now();
}

function toBoolean(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function hasAuthorization(headers: Headers): boolean {
  if (!OWNER_TOKEN) {
    return false;
  }
  const token = headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? headers.get('x-owner-token');
  if (!token) return false;
  const tokenHash = createHash('sha256').update(token).digest();
  const expectedHash = createHash('sha256').update(OWNER_TOKEN).digest();
  return timingSafeEqual(tokenHash, expectedHash);
}

function normalizeRole(value: string | undefined): Role {
  switch ((value ?? '').toLowerCase()) {
    case 'owner':
    case 'admin':
    case 'editor':
    case 'commenter':
    case 'viewer':
      return value as Role;
    default:
      return 'viewer';
  }
}

function clampUnit(value: number, fallback = 0): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}

function normalizePresenceColor(value: string | undefined): string {
  return /^#[0-9a-f]{6}$/i.test(value ?? '') ? value! : '#38bdf8';
}

function boundedSecret(value: unknown, maxLength: number, trim = false): string | undefined {
  if (typeof value !== 'string') return undefined;
  const candidate = trim ? value.trim() : value;
  if (!candidate || candidate.length > maxLength) return undefined;
  return candidate;
}

function boundedUserName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const candidate = value.trim().slice(0, MAX_USER_NAME_LENGTH);
  return candidate || undefined;
}

async function authenticate(
  headers: Headers,
  requestedMapId: string,
  shareToken?: string,
  sharePassword?: string,
): Promise<{ role: Role; canWrite: boolean } | null> {
  if (shareToken) {
    const shareHeaders = new Headers();
    if (sharePassword) shareHeaders.set('x-share-password', sharePassword);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SHARE_VALIDATION_TIMEOUT_MS);
    try {
      const apiURL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3200';
      const shareURL = new URL(`/api/v1/share/${encodeURIComponent(shareToken)}/status`, apiURL);
      const response = await fetch(shareURL, {
        headers: shareHeaders,
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const body = await response.json() as { ok?: unknown; mapId?: unknown; role?: unknown; accessMode?: unknown };
      if (
        body.ok !== true
        || body.mapId !== requestedMapId
        || body.role !== 'viewer'
        || body.accessMode !== 'read-only'
      ) {
        return null;
      }
      return { role: 'viewer', canWrite: false };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }
  if (hasAuthorization(headers)) return { role: 'owner', canWrite: true };
  const apiURL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3200';
  const forwarded = new Headers();
  const authorization = headers.get('authorization');
  const cookie = headers.get('cookie');
  if (authorization) forwarded.set('authorization', authorization);
  if (cookie) forwarded.set('cookie', cookie);
  try {
    const [meResponse, mapResponse] = await Promise.all([
      fetch(`${apiURL}/api/v1/auth/me`, { headers: forwarded }),
      fetch(`${apiURL}/api/v1/maps/${encodeURIComponent(requestedMapId)}`, { headers: forwarded }),
    ]);
    if (!meResponse.ok || !mapResponse.ok) return null;
    const body = await meResponse.json() as { user?: { userRole?: string } };
    const authenticatedRole = normalizeRole(body.user?.userRole);
    return { role: authenticatedRole, canWrite: ['owner', 'admin', 'editor'].includes(authenticatedRole) };
  } catch {
    return null;
  }
}

function healthPayload(ready = true) {
  const mapRooms = [...presenceByMap.keys(), ...lasersByMap.keys()];
  const mapCount = new Set(mapRooms).size;
  return {
    ok: ready,
    service: 'peta-realtime',
    status: 'healthy',
    statusDetail: mapCount > 2000 ? 'high-load' : 'normal',
    startedAt: startedAt,
    now: new Date().toISOString(),
  };
}

function sanitizePresence(state: PresenceState) {
  return {
    id: state.id,
    mapId: state.mapId,
    userName: state.userName,
    role: state.role,
    color: state.color,
    x: state.x,
    y: state.y,
    presenceMode: state.presenceMode,
  };
}

function collectPresence(mapId: string) {
  const list = presenceByMap.get(mapId);
  return list ? [...list.values()].map(sanitizePresence) : [];
}

function cleanupLasers() {
  const nowMs = now();
  for (const [mapId, active] of lasersByMap.entries()) {
    for (const [id, laser] of active.entries()) {
      if (nowMs - laser.updatedAt > LASER_TTL_MS) {
        active.delete(id);
      }
    }
    if (active.size === 0) {
      lasersByMap.delete(mapId);
    }
  }
}

async function verifyApiReachable() {
  if (!toBoolean(process.env.PETA_REALTIME_API_CHECK, false)) {
    return true;
  }
  try {
    const apiURL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3200';
    const resp = await fetch(`${apiURL}/health/live`);
    return resp.ok;
  } catch {
    return false;
  }
}

function mapRoom(mapId: string) {
  return `map:${mapId}`;
}

const httpServer = createServer(async (request, response) => {
  const requestId = createHash('sha256')
    .update(`${now()}-${request.socket.remoteAddress ?? 'local'}`)
    .digest('hex')
    .slice(0, 10);
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? `${HOST}:${PORT}`}`);
  response.setHeader('x-request-id', requestId);
  response.setHeader('content-type', 'application/json; charset=utf-8');

  if (url.pathname === '/health/live') {
    response.statusCode = 200;
    response.end(
      JSON.stringify({
        ok: true,
        service: 'peta-realtime',
        status: 'healthy',
        timestamp: new Date().toISOString(),
      })
    );
    return;
  }

  if (url.pathname === '/health/ready') {
    const apiOk = await verifyApiReachable();
    const payload = {
      ...healthPayload(apiOk),
      dependencies: {
        api: apiOk ? 'available' : 'unreachable',
        redis: toBoolean(process.env.REALTIME_REDIS_CHECK_DISABLED, true) ? 'disabled' : 'optional',
      },
    };
    response.statusCode = apiOk ? 200 : 503;
    response.end(JSON.stringify(payload));
    return;
  }

  response.statusCode = 404;
  response.end(JSON.stringify({ error: 'Not found' }));
});

const io = new SocketIOServer(httpServer, {
  path: '/socket.io',
  maxHttpBufferSize: MAX_DIFF_BYTES,
  cors: {
    origin: ALLOWED_BROWSER_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST'],
  },
  allowRequest: (request, callback) => {
    const header = request.headers.origin;
    const origin = Array.isArray(header) ? header[0] : header;
    const normalized = normalizeHttpOrigin(origin);
    if (normalized) {
      callback(null, ALLOWED_BROWSER_ORIGIN_SET.has(normalized));
      return;
    }
    const requestHeaders = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') requestHeaders.set(name, value);
    }
    callback(null, hasAuthorization(requestHeaders));
  },
});

const startedAt = new Date().toISOString();

io.on('connection', (socket) => {
  let mapId: string | null = null;
  let userName = 'Guest';
  let role: Role = 'viewer';
  const clientHeaders = new Headers();
  const handshakeHeaders = socket.handshake.headers;
  for (const [name, value] of Object.entries(handshakeHeaders)) {
    if (typeof value === 'string') {
      clientHeaders.set(name, value);
    }
  }
  const publicShareTransport = clientHeaders.get('x-peta-public-share') === '1';
  let canWrite = false;
  let shareRevalidationTimer: ReturnType<typeof setTimeout> | undefined;
  let authRevalidationTimer: ReturnType<typeof setTimeout> | undefined;
  let shareValidationGeneration = 0;
  let authValidationGeneration = 0;
  const eventCounters = new Map<string, { startedAt: number; count: number }>();
  const handshakeAuth = socket.handshake.auth as {
    shareToken?: unknown;
    sharePassword?: unknown;
    name?: unknown;
  };
  const shareToken = boundedSecret(handshakeAuth.shareToken, MAX_SHARE_TOKEN_LENGTH, true);
  const sharePassword = boundedSecret(handshakeAuth.sharePassword, MAX_SHARE_PASSWORD_LENGTH);
  const handshakeName = boundedUserName(handshakeAuth.name);
  const invalidShareHandshake = (
    handshakeAuth.shareToken !== undefined && !shareToken
  ) || (
    handshakeAuth.sharePassword !== undefined
    && (
      !shareToken
      || typeof handshakeAuth.sharePassword !== 'string'
      || handshakeAuth.sharePassword.length > MAX_SHARE_PASSWORD_LENGTH
    )
  );

  const stopShareRevalidation = () => {
    shareValidationGeneration += 1;
    if (shareRevalidationTimer) clearTimeout(shareRevalidationTimer);
    shareRevalidationTimer = undefined;
  };

  const stopAuthRevalidation = () => {
    authValidationGeneration += 1;
    if (authRevalidationTimer) clearTimeout(authRevalidationTimer);
    authRevalidationTimer = undefined;
  };

  const allowEvent = (eventName: string): boolean => {
    const timestamp = now();
    const current = eventCounters.get(eventName);
    if (!current || timestamp - current.startedAt >= EVENT_RATE_WINDOW_MS) {
      eventCounters.set(eventName, { startedAt: timestamp, count: 1 });
      return true;
    }
    current.count += 1;
    if (current.count > EVENT_RATE_LIMIT) {
      socket.emit('realtime:error', { error: 'Realtime rate limit exceeded' });
      return false;
    }
    return true;
  };

  const startShareRevalidation = (authorizedMapId: string) => {
    stopShareRevalidation();
    const generation = shareValidationGeneration;
    const validateOnce = async () => {
      if (generation !== shareValidationGeneration || !socket.connected || mapId !== authorizedMapId || !shareToken) {
        return;
      }
      const currentAuthorization = await authenticate(clientHeaders, authorizedMapId, shareToken, sharePassword);
      if (generation !== shareValidationGeneration || !socket.connected || mapId !== authorizedMapId) {
        return;
      }
      if (!currentAuthorization || currentAuthorization.canWrite) {
        socket.emit('realtime:error', { error: 'Share sudah tidak tersedia.' });
        socket.disconnect(true);
        return;
      }
      role = 'viewer';
      canWrite = false;
      shareRevalidationTimer = setTimeout(() => void validateOnce(), SHARE_REVALIDATE_MS);
    };
    shareRevalidationTimer = setTimeout(() => void validateOnce(), SHARE_REVALIDATE_MS);
  };

  const startAuthRevalidation = (authorizedMapId: string) => {
    stopAuthRevalidation();
    const generation = authValidationGeneration;
    const validateOnce = async () => {
      if (generation !== authValidationGeneration || !socket.connected || mapId !== authorizedMapId || shareToken) return;
      const currentAuthorization = await authenticate(clientHeaders, authorizedMapId);
      if (generation !== authValidationGeneration || !socket.connected || mapId !== authorizedMapId) return;
      if (!currentAuthorization) {
        socket.emit('realtime:error', { error: 'Session atau izin map sudah dicabut.' });
        socket.disconnect(true);
        return;
      }
      role = currentAuthorization.role;
      canWrite = currentAuthorization.canWrite;
      authRevalidationTimer = setTimeout(() => void validateOnce(), AUTH_REVALIDATE_MS);
    };
    authRevalidationTimer = setTimeout(() => void validateOnce(), AUTH_REVALIDATE_MS);
  };

  socket.on('realtime:join', async (payload: { mapId?: string; userName?: string; role?: string; color?: string; presenceMode?: 'world' | 'screen' }) => {
    if (!allowEvent('join')) return;
    if (typeof payload !== 'object' || payload === null) {
      socket.emit('realtime:error', { error: 'Invalid join payload' });
      return;
    }
    const requestedMapId = boundedSecret(payload.mapId, MAX_MAP_ID_LENGTH, true);
    if (!requestedMapId) {
      socket.emit('realtime:error', { error: 'mapId is required' });
      return;
    }
    if (invalidShareHandshake) {
      socket.emit('realtime:error', { error: 'Invalid share credentials' });
      return;
    }
    if (publicShareTransport && !shareToken) {
      socket.emit('realtime:error', { error: 'Share credentials are required' });
      return;
    }

    const authorization = await authenticate(clientHeaders, requestedMapId, shareToken, sharePassword);
    if (!authorization) {
      socket.emit('realtime:error', { error: 'Unauthorized room join' });
      return;
    }

    mapId = requestedMapId;
    userName = boundedUserName(payload.userName) ?? handshakeName ?? 'Guest';
    role = publicShareTransport || shareToken ? 'viewer' : authorization.role;
    canWrite = publicShareTransport || shareToken ? false : authorization.canWrite;

    const room = mapRoom(mapId);
    void socket.join(room);

    const roomMap = presenceByMap.get(mapId) ?? new Map<string, PresenceState>();
    roomMap.set(socket.id, {
      id: socket.id,
      mapId,
      userName,
      role,
      color: normalizePresenceColor(payload.color),
      x: payload.presenceMode === 'screen' ? 0.5 : 0,
      y: payload.presenceMode === 'screen' ? 0.5 : 0,
      presenceMode: payload.presenceMode === 'screen' ? 'screen' : 'world',
      lastAt: now(),
    });
    presenceByMap.set(mapId, roomMap);

    socket.emit('realtime:presence-state', {
      mapId,
      peers: collectPresence(mapId),
      permission: role,
      canWrite,
    });
    socket.to(room).emit('realtime:presence-joined', {
      user: sanitizePresence(roomMap.get(socket.id)!),
      mapId,
    });
    if (shareToken) {
      startShareRevalidation(mapId);
    } else if (!hasAuthorization(clientHeaders)) {
      startAuthRevalidation(mapId);
    }
    console.log(`socket ${socket.id} joined ${room} as ${role}`);
  });

  socket.on('realtime:presence', (payload: { mapId?: string; x?: number; y?: number }) => {
    if (!allowEvent('presence')) return;
    if (!mapId || payload?.mapId !== mapId) {
      return;
    }
    const roomMap = presenceByMap.get(mapId);
    const state = roomMap?.get(socket.id);
    if (!roomMap || !state) return;

    const x = typeof payload.x === 'number' ? clampUnit(payload.x, state.x) : state.x;
    const y = typeof payload.y === 'number' ? clampUnit(payload.y, state.y) : state.y;
    const updated: PresenceState = { ...state, x, y, lastAt: now() };
    roomMap.set(socket.id, updated);
    presenceByMap.set(mapId, roomMap);
    socket.to(mapRoom(mapId)).emit('realtime:presence-update', sanitizePresence(updated));
  });

  socket.on('realtime:laser', (payload: { mapId?: string; x?: number; y?: number }) => {
    if (!allowEvent('laser')) return;
    if (!mapId || payload?.mapId !== mapId) {
      return;
    }
    if (typeof payload.x !== 'number' || typeof payload.y !== 'number') {
      return;
    }
    const strokes = lasersByMap.get(mapId) ?? new Map<string, LaserStroke>();
    strokes.set(socket.id, { id: socket.id, mapId, x: payload.x, y: payload.y, updatedAt: now() });
    lasersByMap.set(mapId, strokes);
    socket.to(mapRoom(mapId)).emit('realtime:laser', {
      mapId,
      userId: socket.id,
      x: payload.x,
      y: payload.y,
    });
  });

  socket.on('realtime:diff', (payload: { mapId?: string; patch?: unknown; mapIdFromClient?: string }) => {
    if (!allowEvent('diff')) return;
    const targetMapId = payload?.mapId ?? payload?.mapIdFromClient;
    if (shareToken || !canWrite || !mapId || targetMapId !== mapId) {
      socket.emit('realtime:error', { error: 'Write denied' });
      return;
    }
    let patchBytes = 0;
    try {
      patchBytes = Buffer.byteLength(JSON.stringify(payload?.patch ?? null), 'utf8');
    } catch {
      socket.emit('realtime:error', { error: 'Invalid diff payload' });
      return;
    }
    if (patchBytes > MAX_DIFF_BYTES) {
      socket.emit('realtime:error', { error: 'Diff payload too large' });
      return;
    }
    socket.to(mapRoom(mapId)).emit('realtime:diff', {
      mapId,
      from: socket.id,
      patch: payload?.patch ?? null,
    });
  });

  socket.on('realtime:disconnect-map', () => {
    if (!mapId) return;
    socket.to(mapRoom(mapId)).emit('realtime:presence-left', { userId: socket.id, mapId });
  });

  socket.on('disconnect', () => {
    stopShareRevalidation();
    stopAuthRevalidation();
    if (!mapId) return;
    const roomMap = presenceByMap.get(mapId);
    if (roomMap) {
      roomMap.delete(socket.id);
      if (roomMap.size === 0) {
        presenceByMap.delete(mapId);
      } else {
        presenceByMap.set(mapId, roomMap);
      }
    }
    const activeLasers = lasersByMap.get(mapId);
    if (activeLasers) {
      activeLasers.delete(socket.id);
      if (activeLasers.size === 0) {
        lasersByMap.delete(mapId);
      } else {
        lasersByMap.set(mapId, activeLasers);
      }
    }
    socket.to(mapRoom(mapId)).emit('realtime:presence-left', { userId: socket.id, mapId });
  });
});

const laserCleanupTimer = setInterval(() => {
  cleanupLasers();
}, Math.max(250, Math.floor(LASER_TTL_MS / 2)));

httpServer.listen(PORT, HOST, () => {
  console.log(`Peta realtime boundary listening on ${HOST}:${PORT}`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('shutting down realtime service...');
  clearInterval(laserCleanupTimer);
  io.close(() => {
    if (httpServer.listening) httpServer.close();
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
