import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../runtime/editor-preview/dist/', import.meta.url));
const host = process.env.PETA_PREVIEW_HOST || '127.0.0.1';
const port = Number(process.env.PETA_PREVIEW_PORT || 4310);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PETA_PREVIEW_PORT');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Peta-Preview', 'isolated-editor');
  res.setHeader('Content-Security-Policy', "connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; form-action 'none'; frame-src 'none'; object-src 'none'");
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
  catch { res.writeHead(400); res.end(); return; }
  if (pathname === '/') { res.writeHead(302, { Location: '/e2e/editor-fixture.html?preview=1' }); res.end(); return; }
  const filename = path.resolve(root, `.${pathname}`);
  if (!filename.startsWith(root) || pathname.includes('\\') || pathname.split('/').some((part) => part.startsWith('.'))) {
    res.writeHead(404); res.end(); return;
  }
  try {
    const body = await readFile(filename);
    res.writeHead(200, { 'Content-Type': mime[path.extname(filename)] || 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404); res.end('Not found'); }
});
server.listen(port, host, () => console.log(`Isolated editor preview: http://${host}:${port} (local browser storage only)`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
