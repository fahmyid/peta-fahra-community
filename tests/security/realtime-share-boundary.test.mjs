import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { io } from 'socket.io-client';

const ROOT = path.resolve(import.meta.dirname, '../..');

function listen(server, port = 0) {
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolvePromise(server.address().port));
  });
}

function close(server) {
  return new Promise((resolvePromise) => server.close(resolvePromise));
}

function reservePort() {
  const server = createServer();
  return listen(server).then(async (port) => {
    await close(server);
    return port;
  });
}

function waitForSocket(socket, event, predicate = () => true, timeout = 5_000) {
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

test('public-share realtime marker requires share credentials and forces viewer mode', async () => {
  const realtimePort = await reservePort();
  const apiServer = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/v1/share/share-token/status') {
      response.end(JSON.stringify({
        ok: true,
        mapId: 'map-shared',
        role: 'viewer',
        accessMode: 'read-only',
      }));
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ ok: false }));
  });
  const apiPort = await listen(apiServer);
  const child = spawn(process.execPath, ['--import', 'tsx', 'services/realtime/src/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      REALTIME_HOST: '127.0.0.1',
      REALTIME_PORT: String(realtimePort),
      API_BASE_URL: `http://127.0.0.1:${apiPort}`,
      OWNER_API_TOKEN: 'owner-token',
      CORS_ORIGIN: 'https://share.example.test',
      REALTIME_SHARE_REVALIDATE_MS: '300000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => { logs += chunk.toString(); });
  child.stderr.on('data', (chunk) => { logs += chunk.toString(); });
  const clients = [];

  try {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`Realtime exited during startup with ${child.exitCode}`);
      try {
        const response = await fetch(`http://127.0.0.1:${realtimePort}/health/live`);
        if (response.status === 200) break;
      } catch {
        // The listener is not ready yet.
      }
      if (attempt === 79) throw new Error('Realtime did not become ready');
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
    }

    const withoutShare = io(`http://127.0.0.1:${realtimePort}`, {
      transports: ['websocket'],
      forceNew: true,
      extraHeaders: {
        origin: 'https://share.example.test',
        authorization: 'Bearer owner-token',
        'x-peta-public-share': '1',
      },
    });
    clients.push(withoutShare);
    await waitForSocket(withoutShare, 'connect');
    const credentialsRequired = waitForSocket(
      withoutShare,
      'realtime:error',
      (payload) => payload?.error === 'Share credentials are required',
    );
    withoutShare.emit('realtime:join', { mapId: 'map-shared', role: 'owner' });
    await credentialsRequired;

    const withShare = io(`http://127.0.0.1:${realtimePort}`, {
      transports: ['websocket'],
      forceNew: true,
      extraHeaders: {
        origin: 'https://share.example.test',
        authorization: 'Bearer owner-token',
        'x-peta-public-share': '1',
      },
      auth: { shareToken: 'share-token' },
    });
    clients.push(withShare);
    await waitForSocket(withShare, 'connect');
    const joinedAsViewer = waitForSocket(
      withShare,
      'realtime:presence-state',
      (payload) => payload?.permission === 'viewer' && payload?.canWrite === false,
    );
    withShare.emit('realtime:join', { mapId: 'map-shared', role: 'owner' });
    await joinedAsViewer;
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nRealtime logs:\n${logs}`);
  } finally {
    for (const socket of clients) socket.disconnect();
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((resolvePromise) => child.once('exit', resolvePromise));
    }
    await close(apiServer);
  }
});
