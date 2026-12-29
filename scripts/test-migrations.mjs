import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd());

function parseEnv(text) {
  const result = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator < 1) continue;
    result[trimmed.slice(0, separator)] = trimmed.slice(separator + 1).replace(/^"|"$/g, '');
  }
  return result;
}

async function loadEnv() {
  for (const name of ['.env.local', '.env']) {
    try {
      return parseEnv(await readFile(join(root, name), 'utf8'));
    } catch {
      // Try the next supported environment file.
    }
  }
  throw new Error('Environment file .env.local atau .env tidak ditemukan.');
}

function run(command, args, env, label) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`${label} gagal.\n${result.stdout || ''}${result.stderr || ''}`);
  }
  return (result.stdout || '').trim();
}

const fileEnv = await loadEnv();
const databaseUrl = fileEnv.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL belum dikonfigurasi.');

const parsed = new URL(databaseUrl);
if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw new Error('DATABASE_URL bukan PostgreSQL.');
const applicationRole = decodeURIComponent(parsed.username);
if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(applicationRole)) throw new Error('Nama role database aplikasi tidak aman.');
const testDatabase = `peta_migration_test_${Date.now()}_${randomBytes(3).toString('hex')}`;
if (!/^peta_migration_test_[a-z0-9_]+$/.test(testDatabase)) throw new Error('Nama database test tidak aman.');

const basePgEnv = {
  ...process.env,
  PGHOST: parsed.hostname,
  PGPORT: parsed.port || '5432',
  PGUSER: decodeURIComponent(parsed.username),
  PGPASSWORD: decodeURIComponent(parsed.password),
  PGDATABASE: 'postgres',
};
// The local macOS PostgreSQL administrator is only used to create and remove
// the isolated database. Prisma still migrates with the restricted app role.
const adminPgEnv = {
  ...process.env,
  PGDATABASE: 'postgres',
};
const testUrl = new URL(databaseUrl);
testUrl.pathname = `/${testDatabase}`;
const prismaEnv = { ...process.env, ...fileEnv, DATABASE_URL: testUrl.toString() };

try {
  run('psql', ['-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE "${testDatabase}" OWNER "${applicationRole}"`], adminPgEnv, 'Membuat database fresh');
  run('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], prismaEnv, 'Fresh migration');

  const testPgEnv = { ...basePgEnv, PGDATABASE: testDatabase };
  const tables = run('psql', ['-v', 'ON_ERROR_STOP=1', '-Atc', `SELECT COUNT(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('User','Workspace','Map','Version','Favorite','ImportMarker','Attachment','NodeAttachment','VersionAttachment');`], testPgEnv, 'Memeriksa tabel');
  if (tables !== '9') throw new Error(`Fresh migration tidak lengkap. Tabel inti ditemukan: ${tables}/9.`);

  const durableColumns = run('psql', ['-v', 'ON_ERROR_STOP=1', '-Atc', `SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='public' AND ((table_name='Session' AND column_name IN ('userAgent','clientIp','lastSeenAt')) OR (table_name='ShareLink' AND column_name IN ('tokenEncrypted','createdBy')) OR (table_name='User' AND column_name='role'));`], testPgEnv, 'Memeriksa kolom durable store');
  if (durableColumns !== '6') throw new Error(`Kolom durable store tidak lengkap: ${durableColumns}/6.`);

  const attachmentColumns = run('psql', ['-v', 'ON_ERROR_STOP=1', '-Atc', `SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='public' AND ((table_name='Attachment' AND column_name IN ('workspaceId','sha256','storageKey','mimeType','sizeBytes','status')) OR (table_name='NodeAttachment' AND column_name IN ('nodeId','attachmentId','orderIndex','altText')));`], testPgEnv, 'Memeriksa kontrak lampiran');
  if (attachmentColumns !== '10') throw new Error(`Kolom lampiran tidak lengkap: ${attachmentColumns}/10.`);

  run('psql', ['-v', 'ON_ERROR_STOP=1', '-c', `
    INSERT INTO "User" (id,email,"displayName","passwordHash","createdAt","updatedAt") VALUES ('migration-user','migration@test.local','Migration Test','locked:migration-test',NOW(),NOW());
    INSERT INTO "Workspace" (id,name,slug,"ownerId","createdAt","updatedAt") VALUES ('migration-workspace','Migration Workspace','migration-workspace','migration-user',NOW(),NOW());
    INSERT INTO "Map" (id,"workspaceId",title,layout,theme,"documentJson","documentRevision","createdAt","updatedAt") VALUES ('migration-map','migration-workspace','Migration Marker','MINDMAP','minimal','{}',1,NOW(),NOW());
    INSERT INTO "Attachment" (id,"workspaceId",sha256,"storageKey","originalName","normalizedExtension","mimeType","sizeBytes",status,"createdBy","createdAt","updatedAt") VALUES ('migration-attachment','migration-workspace',repeat('a',64),'storage/attachments/aa/aa/test','test.txt','txt','text/plain',4,'READY','migration-user',NOW(),NOW());
    INSERT INTO "NodeAttachment" (id,"mapId","nodeId","attachmentId",kind,"orderIndex","createdAt","updatedAt") VALUES ('migration-ref','migration-map','migration-node','migration-attachment','FILE',0,NOW(),NOW());
  `], testPgEnv, 'Menulis marker upgrade');

  run('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], prismaEnv, 'Upgrade migration');
  const marker = run('psql', ['-v', 'ON_ERROR_STOP=1', '-Atc', `SELECT title FROM "Map" WHERE id='migration-map';`], testPgEnv, 'Memeriksa marker upgrade');
  if (marker !== 'Migration Marker') throw new Error('Data marker hilang setelah upgrade migration.');

  console.log(`Fresh migration PASS: ${tables} tabel inti, ${durableColumns} kolom durable store, dan ${attachmentColumns} kolom lampiran tersedia.`);
  console.log('Upgrade migration PASS: data marker tetap utuh.');
} finally {
  run('psql', ['-v', 'ON_ERROR_STOP=1', '-c', `DROP DATABASE IF EXISTS "${testDatabase}" WITH (FORCE)`], adminPgEnv, 'Membersihkan database test');
}
