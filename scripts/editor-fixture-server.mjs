#!/usr/bin/env node
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer as createNetServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';

const selfPath = fileURLToPath(import.meta.url);
const webRoot = fileURLToPath(new URL('../apps/web/', import.meta.url));

/** Start an owned, loopback-only fixture with no API/realtime proxy. */
export async function startEditorFixtureServer() {
  const requested = process.env.PETA_EDITOR_TEST_PORT ?? '0';
  if (!/^\d+$/.test(requested) || Number(requested) > 65535) {
    throw new Error('PETA_EDITOR_TEST_PORT must be an integer from 0 to 65535');
  }
  const token = randomUUID();
  const child = fork(selfPath, [], {
    execArgv: [],
    env: { ...process.env, PETA_EDITOR_TEST_PORT: requested, PETA_EDITOR_TEST_TOKEN: token },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise((resolve) => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 2000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      child.kill('SIGTERM');
    });
  };
  try {
    const rootUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Fixture server startup timed out')), 20000);
      const cleanup = () => { clearTimeout(timer); child.off('exit', onExit); child.off('error', onError); child.off('message', onMessage); };
      const onExit = (code) => { cleanup(); reject(new Error(`Fixture server exited (${code})\n${output}`)); };
      const onError = (error) => { cleanup(); reject(error); };
      const onMessage = (message) => {
        if (message?.type !== 'ready' || message.token !== token || !Number.isInteger(message.port)) return;
        cleanup();
        resolve(`http://127.0.0.1:${message.port}`);
      };
      child.once('exit', onExit);
      child.once('error', onError);
      child.on('message', onMessage);
    });
    const response = await fetch(`${rootUrl}/e2e/editor-fixture.html`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok || response.headers.get('x-peta-fixture-owner') !== token) {
      throw new Error('Fixture server ownership check failed');
    }
    return { rootUrl, stop, getOutput: () => output };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function serve() {
  const token = process.env.PETA_EDITOR_TEST_TOKEN;
  if (!token || !process.send) throw new Error('Start this server through startEditorFixtureServer');
  const requireFromWeb = createRequire(new URL('../apps/web/package.json', import.meta.url));
  const { createServer, loadConfigFromFile } = await import(pathToFileURL(requireFromWeb.resolve('vite')).href);
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, `${webRoot}/vite.config.ts`);
  if (!loaded) throw new Error('Could not load fixture Vite configuration');
  let port = Number(process.env.PETA_EDITOR_TEST_PORT);
  if (port === 0) {
    // Vite maps zero back to its default port. Ask the OS first; strictPort plus
    // the ownership token fail closed if another process wins the release race.
    const reservation = createNetServer();
    await new Promise((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
    port = reservation.address().port;
    await new Promise((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));
  }
  const server = await createServer({
    ...loaded.config,
    configFile: false,
    root: webRoot,
    envDir: false,
    define: {
      ...loaded.config.define,
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify('.'),
      'import.meta.env.VITE_REALTIME_URL': JSON.stringify('.'),
    },
    plugins: [...(loaded.config.plugins ?? []), {
      name: 'isolated-editor-fixture',
      enforce: 'pre',
      transform(code, id) {
        if (id.split('?')[0] === `${webRoot}src/styles.css`) {
          return code.replace(/^@import url\('https:\/\/fonts\.googleapis\.com\/[^']+'\);\s*/, '');
        }
      },
      configureServer(vite) {
        vite.middlewares.use((request, response, next) => {
          if (/^\/(api|health|realtime)(?:[/?]|$)/.test(request.url ?? '')) {
            response.writeHead(503, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ error: { message: 'Preview lokal: layanan server dinonaktifkan.' } }));
            return;
          }
          next();
        });
      },
    }],
    server: {
      host: '127.0.0.1', port, strictPort: true,
      proxy: {}, hmr: false, watch: null,
      headers: {
        'X-Peta-Fixture-Owner': token,
        'Content-Security-Policy': "connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:",
      },
    },
  });
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await server.close();
    process.exit(0);
  };
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
  process.once('disconnect', close);
  await server.listen();
  const address = server.httpServer.address();
  process.send({ type: 'ready', port: address.port, token });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await serve();
}
