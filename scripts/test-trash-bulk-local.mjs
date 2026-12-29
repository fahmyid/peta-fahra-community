import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function parseEnv(raw) {
  return Object.fromEntries(raw.split('\n').flatMap((line) => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || line.trim().startsWith('#')) return [];
    return [[match[1], match[2].replace(/^['"]|['"]$/g, '')]];
  }));
}

async function localEnv() {
  for (const fileName of ['.env.local', '.env']) {
    const filePath = path.resolve(process.cwd(), fileName);
    if (existsSync(filePath)) return parseEnv(await readFile(filePath, 'utf8'));
  }
  return {};
}

class CookieJar {
  cookie = '';
  capture(response) {
    const pair = response.headers.get('set-cookie')?.split(';')[0];
    if (pair) this.cookie = pair;
  }
}

async function json(url, init = {}, jar) {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(jar?.cookie ? { cookie: jar.cookie } : {}),
      ...(init.headers ?? {}),
    },
  });
  jar?.capture(response);
  return { response, payload: await response.json().catch(() => null) };
}

const env = await localEnv();
const apiUrl = (process.env.PETA_API_URL || env.PETA_API_URL || 'http://127.0.0.1:3200').replace(/\/$/, '');
const email = process.env.OWNER_EMAIL || env.OWNER_EMAIL;
const password = process.env.OWNER_PASSWORD || env.OWNER_PASSWORD;
assert(email && password, 'OWNER_EMAIL dan OWNER_PASSWORD harus tersedia di env lokal');

const unauthorized = await json(`${apiUrl}/api/v1/trash/purge`, {
  method: 'POST',
  body: JSON.stringify({ mapIds: ['uat-not-authorized'] }),
});
assert(unauthorized.response.status === 401, 'Purge tanpa sesi harus ditolak');

const jar = new CookieJar();
const login = await json(`${apiUrl}/api/v1/auth/login`, {
  method: 'POST',
  body: JSON.stringify({ email, password }),
}, jar);
assert(login.response.ok && login.payload?.ok, 'Login owner UAT gagal');

const createdIds = [];
try {
  for (const suffix of ['A', 'B']) {
    const create = await json(`${apiUrl}/api/v1/maps`, {
      method: 'POST',
      body: JSON.stringify({ title: `UAT Bulk Trash ${suffix} ${Date.now()}`, layout: 'mindmap' }),
    }, jar);
    assert(create.response.ok && create.payload?.map?.mapId, `Create UAT ${suffix} gagal`);
    createdIds.push(create.payload.map.mapId);
  }

  for (const id of createdIds) {
    const move = await json(`${apiUrl}/api/v1/maps/${encodeURIComponent(id)}`, { method: 'DELETE' }, jar);
    assert(move.response.ok, `Memindahkan ${id} ke Sampah gagal`);
  }

  const before = await json(`${apiUrl}/api/v1/trash`, {}, jar);
  assert(before.response.ok && createdIds.every((id) => before.payload.some((item) => item.mapId === id)), 'Dua map UAT belum masuk Sampah');

  const purge = await json(`${apiUrl}/api/v1/trash/purge`, {
    method: 'POST',
    body: JSON.stringify({ mapIds: createdIds }),
  }, jar);
  assert(purge.response.ok && purge.payload?.ok, 'Bulk purge UAT gagal');
  assert(createdIds.every((id) => purge.payload.purgedIds.includes(id)), 'Response bulk purge tidak memuat semua ID UAT');
  assert(purge.payload.skippedIds.length === 0, 'Bulk purge melewati item UAT yang valid');

  const after = await json(`${apiUrl}/api/v1/trash`, {}, jar);
  assert(after.response.ok && createdIds.every((id) => !after.payload.some((item) => item.mapId === id)), 'Item UAT kembali setelah fetch Sampah');
  console.log('trash purge auth OK');
  console.log('trash purge 2-item persistence OK');
} finally {
  for (const id of createdIds) {
    await json(`${apiUrl}/api/v1/maps/${encodeURIComponent(id)}`, { method: 'DELETE' }, jar).catch(() => null);
  }
  if (createdIds.length > 0) {
    await json(`${apiUrl}/api/v1/trash/purge`, {
      method: 'POST',
      body: JSON.stringify({ mapIds: createdIds }),
    }, jar).catch(() => null);
  }
}
