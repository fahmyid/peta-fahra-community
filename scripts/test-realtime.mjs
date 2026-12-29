import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { io } from 'socket.io-client';

const root = resolve(process.cwd());
const envText = await readFile(join(root, '.env.local'), 'utf8');
const env = Object.fromEntries(envText.split(/\r?\n/).filter((line) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(line)).map((line) => {
  const index = line.indexOf('=');
  return [line.slice(0, index), line.slice(index + 1).replace(/^"|"$/g, '')];
}));
const url = `http://${env.REALTIME_HOST || '127.0.0.1'}:${env.REALTIME_PORT || '3300'}`;
const apiUrl = env.API_BASE_URL || 'http://127.0.0.1:3200';
function asOrigin(value, hostOnly = false) {
  const candidate = value?.trim();
  if (!candidate || candidate === '*') return null;
  try {
    return new URL(hostOnly && !candidate.includes('://') ? `https://${candidate}` : candidate).origin;
  } catch {
    return null;
  }
}
const allowedOrigin = (env.CORS_ORIGIN || '').split(',').map((value) => asOrigin(value)).find(Boolean)
  || asOrigin(env.PRIVATE_HOST, true)
  || asOrigin(env.SHARE_HOST, true)
  || 'http://127.0.0.1:3000';
const configuredRevalidationMs = Number(env.REALTIME_SHARE_REVALIDATE_MS || 30_000);
const shareRevocationTimeoutMs = (Number.isFinite(configuredRevalidationMs)
  ? Math.min(300_000, Math.max(10_000, configuredRevalidationMs))
  : 30_000) + 15_000;
const login = await fetch(`${apiUrl}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: env.OWNER_EMAIL, password: env.OWNER_PASSWORD }),
});
if (!login.ok) throw new Error('Realtime test login gagal.');
const cookie = login.headers.get('set-cookie')?.split(';')[0];
if (!cookie) throw new Error('Realtime test tidak menerima session cookie.');
const mapsResponse = await fetch(`${apiUrl}/api/v1/maps`, { headers: { cookie } });
if (!mapsResponse.ok) throw new Error('Realtime test tidak dapat membaca map.');
const maps = await mapsResponse.json();
const room = maps[0]?.mapId;
if (!room) throw new Error('Realtime test memerlukan minimal satu map aktif.');

const shareResponse = await fetch(`${apiUrl}/api/v1/share`, {
  method: 'POST',
  headers: { cookie, 'content-type': 'application/json' },
  body: JSON.stringify({ mapId: room, role: 'viewer' }),
});
if (!shareResponse.ok) throw new Error(`Realtime test gagal membuat share: HTTP ${shareResponse.status}.`);
const sharePayload = await shareResponse.json();
const shareToken = sharePayload?.token;
if (typeof shareToken !== 'string' || !shareToken) throw new Error('Realtime test tidak menerima share token.');

async function revokeTestShare() {
  await fetch(`${apiUrl}/api/v1/share/${encodeURIComponent(shareToken)}/revoke`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
  });
}

function client(name, { authorized = true, auth = {}, origin = allowedOrigin } = {}) {
  return io(url, {
    transports: ['websocket'],
    forceNew: true,
    autoConnect: false,
    timeout: 5000,
    extraHeaders: { ...(origin ? { origin } : {}), ...(authorized ? { cookie } : {}) },
    auth: { name, ...auth },
  });
}

function waitFor(socket, event, predicate = () => true, timeout = 5000) {
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeout);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolvePromise(payload);
    }
    socket.on(event, handler);
  });
}

function expectNoEvent(socket, event, predicate = () => true, timeout = 750) {
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolvePromise();
    }, timeout);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      reject(new Error(`Unexpected ${event}`));
    }
    socket.on(event, handler);
  });
}

const first = client('first');
const second = client('second');
const denied = client('denied', { authorized: false });
const shared = client('shared', { authorized: false, auth: { shareToken, name: 'n'.repeat(1_000) } });
const oversized = client('oversized', { authorized: false, auth: { shareToken: 'x'.repeat(257) } });
const oversizedPassword = client('oversized-password', {
  authorized: false,
  auth: { shareToken, sharePassword: 'x'.repeat(257) },
});
const disallowedOrigin = client('disallowed-origin', { origin: 'https://attacker.invalid' });
const missingOrigin = client('missing-origin', { origin: null });
try {
  const shareStatusResponse = await fetch(`${apiUrl}/api/v1/share/${encodeURIComponent(shareToken)}/status`);
  if (!shareStatusResponse.ok) throw new Error(`Status share gagal: HTTP ${shareStatusResponse.status}.`);
  const shareStatus = await shareStatusResponse.json();
  if (
    shareStatus?.ok !== true
    || shareStatus?.mapId !== room
    || shareStatus?.role !== 'viewer'
    || shareStatus?.accessMode !== 'read-only'
    || 'doc' in shareStatus
    || 'attachments' in shareStatus
  ) {
    throw new Error('Status share harus minimal, read-only, dan tidak membawa dokumen atau lampiran.');
  }

  const originRejected = waitFor(disallowedOrigin, 'connect_error');
  const missingOriginRejected = waitFor(missingOrigin, 'connect_error');
  const connected = Promise.all([
    waitFor(first, 'connect'),
    waitFor(second, 'connect'),
    waitFor(denied, 'connect'),
    waitFor(shared, 'connect'),
    waitFor(oversized, 'connect'),
    waitFor(oversizedPassword, 'connect'),
    originRejected,
    missingOriginRejected,
  ]);
  first.connect();
  second.connect();
  denied.connect();
  shared.connect();
  oversized.connect();
  oversizedPassword.connect();
  disallowedOrigin.connect();
  missingOrigin.connect();
  await connected;

  const firstJoined = waitFor(first, 'realtime:presence-state', (payload) => payload?.permission === 'owner' && payload?.canWrite === true);
  first.emit('realtime:join', { mapId: room, userName: 'Client A', role: 'viewer' });
  await firstJoined;
  const secondJoined = waitFor(second, 'realtime:presence-state', (payload) => Array.isArray(payload?.peers) && payload.peers.length === 2);
  second.emit('realtime:join', { mapId: room, userName: 'Client B', role: 'viewer' });
  await secondJoined;
  const diff = waitFor(second, 'realtime:diff', (payload) => payload?.patch?.label === 'sinkron');
  first.emit('realtime:diff', { mapId: room, patch: { label: 'sinkron' } });
  await diff;

  const sharedJoined = waitFor(
    shared,
    'realtime:presence-state',
    (payload) => payload?.permission === 'viewer'
      && payload?.canWrite === false
      && payload?.peers?.some((peer) => peer.id === shared.id && peer.userName.length === 60),
  );
  shared.emit('realtime:join', { mapId: room, role: 'owner' });
  await sharedJoined;
  const writeDenied = waitFor(shared, 'realtime:error', (payload) => payload?.error === 'Write denied');
  const diffNotForwarded = expectNoEvent(second, 'realtime:diff', (payload) => payload?.patch?.label === 'dilarang');
  shared.emit('realtime:diff', { mapId: room, patch: { label: 'dilarang' } });
  await Promise.all([writeDenied, diffNotForwarded]);

  const oversizedDenied = waitFor(oversized, 'realtime:error', (payload) => payload?.error === 'Invalid share credentials');
  oversized.emit('realtime:join', { mapId: room, userName: 'Oversized' });
  await oversizedDenied;

  const oversizedPasswordDenied = waitFor(
    oversizedPassword,
    'realtime:error',
    (payload) => payload?.error === 'Invalid share credentials',
  );
  oversizedPassword.emit('realtime:join', { mapId: room, userName: 'Oversized password' });
  await oversizedPasswordDenied;

  const unauthorized = waitFor(denied, 'realtime:error', (payload) => payload?.error === 'Unauthorized room join');
  denied.emit('realtime:join', { mapId: room, userName: 'Denied', role: 'owner' });
  await unauthorized;

  const revokedViewerDisconnected = waitFor(
    shared,
    'disconnect',
    (reason) => reason === 'io server disconnect',
    shareRevocationTimeoutMs,
  );
  await revokeTestShare();
  await revokedViewerDisconnected;
  console.log('Realtime PASS: owner sync works; revoked shares disconnect; share writes, oversized credentials, unauthorized joins, and foreign or missing origins are rejected.');
} finally {
  first.disconnect();
  second.disconnect();
  denied.disconnect();
  shared.disconnect();
  oversized.disconnect();
  oversizedPassword.disconnect();
  disallowedOrigin.disconnect();
  missingOrigin.disconnect();
  await revokeTestShare();
}
