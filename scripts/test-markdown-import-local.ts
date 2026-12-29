import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseWorkflowImport } from '../apps/web/src/lib/markdownImport';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function parseEnvLine(line: string): [string, string] | null {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (!match) return null;
  return [match[1]!, match[2]!.replace(/^['"]|['"]$/g, '')];
}

async function loadLocalEnv() {
  for (const fileName of ['.env.local', '.env']) {
    const filePath = path.resolve(process.cwd(), fileName);
    if (!existsSync(filePath)) continue;
    for (const line of (await readFile(filePath, 'utf8')).split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const entry = parseEnvLine(line);
      if (entry && !process.env[entry[0]]) process.env[entry[0]] = entry[1];
    }
  }
}

class CookieJar {
  private cookie = '';

  capture(response: Response) {
    const pair = response.headers.get('set-cookie')?.split(';')[0]?.trim();
    if (pair) this.cookie = pair;
  }

  headers(): Record<string, string> {
    return this.cookie ? { cookie: this.cookie } : {};
  }
}

async function requestJson(url: string, init: RequestInit, jar: CookieJar) {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...jar.headers(),
      ...(init.headers ?? {}),
    },
  });
  jar.capture(response);
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  return { response, payload };
}

async function main() {
await loadLocalEnv();

const apiUrl = (process.env.PETA_API_URL ?? 'http://127.0.0.1:3200').replace(/\/$/, '');
const ownerEmail = process.env.OWNER_EMAIL?.trim() || 'owner@local';
const ownerPassword = process.env.OWNER_PASSWORD?.trim();
assert(ownerPassword, 'OWNER_PASSWORD belum tersedia di env lokal.');

const fixturePath = path.resolve(process.cwd(), 'tests/fixtures/workflow-import-sample.md');
const fixtureText = await readFile(fixturePath, 'utf8');
const preview = parseWorkflowImport(fixtureText, path.basename(fixturePath));
assert(preview.format === 'markdown', 'Fixture tidak terbaca sebagai Markdown.');
assert(preview.document.nodes.length > 1, 'Fixture tidak menghasilkan hierarki node.');

const jar = new CookieJar();
const login = await requestJson(`${apiUrl}/api/v1/auth/login`, {
  method: 'POST',
  body: JSON.stringify({ email: ownerEmail, password: ownerPassword }),
}, jar);
assert(login.response.ok && login.payload?.ok === true, `Login UAT gagal: HTTP ${login.response.status}`);

let createdMapId: string | null = null;
try {
  const create = await requestJson(`${apiUrl}/api/v1/maps`, {
    method: 'POST',
    body: JSON.stringify({
      title: preview.document.title,
      layout: preview.document.layout,
      document: preview.document,
    }),
  }, jar);
  const savedMap = create.payload?.map as typeof preview.document | undefined;
  assert(create.response.ok && create.payload?.ok === true && savedMap, `Simpan import gagal: HTTP ${create.response.status}`);
  createdMapId = savedMap.mapId;
  assert(createdMapId !== preview.document.mapId, 'Server tidak membuat ID map baru untuk hasil import.');
  assert(savedMap.nodes.length === preview.document.nodes.length, 'Jumlah node berubah saat disimpan.');

  const reload = await requestJson(`${apiUrl}/api/v1/maps/${encodeURIComponent(createdMapId)}`, {}, jar);
  const reloadedMap = reload.payload as unknown as typeof preview.document;
  assert(reload.response.ok, `Muat ulang import gagal: HTTP ${reload.response.status}`);
  assert(reloadedMap.mapId === createdMapId, 'Map hasil reload tidak cocok dengan map tersimpan.');
  assert(reloadedMap.title === preview.document.title, 'Judul berubah setelah reload.');
  assert(reloadedMap.nodes.length === preview.document.nodes.length, 'Node tidak utuh setelah reload.');
  assert(
    preview.document.nodes.every((node) => reloadedMap.nodes.some((saved) => saved.label === node.label)),
    'Satu atau lebih label node hilang setelah reload.',
  );
  console.log(`markdown import persistence OK: ${reloadedMap.nodes.length} nodes saved and reloaded`);
} finally {
  if (createdMapId) {
    const deleted = await requestJson(`${apiUrl}/api/v1/maps/${encodeURIComponent(createdMapId)}`, { method: 'DELETE' }, jar);
    assert(deleted.response.ok, `Cleanup delete gagal: HTTP ${deleted.response.status}`);
    const purged = await requestJson(`${apiUrl}/api/v1/trash/purge`, {
      method: 'POST',
      body: JSON.stringify({ mapIds: [createdMapId] }),
    }, jar);
    assert(purged.response.ok, `Cleanup purge gagal: HTTP ${purged.response.status}`);
    const purgedIds = purged.payload?.purgedIds as string[] | undefined;
    assert(purgedIds?.includes(createdMapId), 'Fixture UAT masih tertinggal di Sampah.');
    console.log('markdown import cleanup OK');
  }
}

}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
