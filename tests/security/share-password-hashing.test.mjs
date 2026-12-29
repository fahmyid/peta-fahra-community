import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { register } from 'tsx/esm/api';

const dataRoot = await mkdtemp(path.join(tmpdir(), 'peta-share-password-'));
process.env.DATA_ROOT = dataRoot;
register();

const {
  FileBackedStore,
  SHARE_PASSWORD_MAX_LENGTH,
  SHARE_TOKEN_MAX_LENGTH,
  hashPassword,
  normalizeSharePassword,
  validateSharePasswordAttempt,
  validateShareToken,
  verifySharePassword,
} = await import('../../apps/api/src/store.ts');

test.after(async () => {
  await rm(dataRoot, { recursive: true, force: true });
});

test('new share passwords use a salted scrypt digest', () => {
  const first = hashPassword('share-secret');
  const second = hashPassword('share-secret');

  assert.match(first, /^scrypt:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
  assert.notEqual(first, second);
  assert.deepEqual(verifySharePassword('share-secret', first), { valid: true, needsUpgrade: false });
  assert.deepEqual(verifySharePassword('wrong-secret', first), { valid: false, needsUpgrade: false });
});

test('legacy file and PostgreSQL share digests remain verifiable for lazy upgrade', () => {
  const password = 'legacy-secret';
  const salt = '0123456789abcdef';
  const digest = createHash('sha256').update(`${salt}:${password}`).digest('hex');

  assert.deepEqual(verifySharePassword(password, digest, salt), { valid: true, needsUpgrade: true });
  assert.deepEqual(verifySharePassword(password, `${salt}:${digest}`), { valid: true, needsUpgrade: true });
  assert.deepEqual(verifySharePassword('wrong-secret', `${salt}:${digest}`), { valid: false, needsUpgrade: true });
  assert.deepEqual(verifySharePassword(password, `${salt}:malformed`), { valid: false, needsUpgrade: false });
});

test('share token and password inputs have explicit public bounds', () => {
  assert.equal(normalizeSharePassword('  valid secret  '), 'valid secret');
  assert.doesNotThrow(() => validateShareToken('x'.repeat(SHARE_TOKEN_MAX_LENGTH)));
  assert.throws(() => validateShareToken('x'.repeat(SHARE_TOKEN_MAX_LENGTH + 1)), /Shared link invalid/);
  assert.doesNotThrow(() => validateSharePasswordAttempt('x'.repeat(SHARE_PASSWORD_MAX_LENGTH)));
  assert.throws(
    () => validateSharePasswordAttempt('x'.repeat(SHARE_PASSWORD_MAX_LENGTH + 1)),
    /Bad password/,
  );
  assert.throws(
    () => normalizeSharePassword('x'.repeat(SHARE_PASSWORD_MAX_LENGTH + 1)),
    /Password maksimal 256 karakter/,
  );
});

test('file store creates scrypt shares and upgrades a valid legacy digest in place', async () => {
  const store = new FileBackedStore();
  const [map] = await store.listMaps();
  assert.ok(map);

  const created = await store.createShare({
    mapId: map.mapId,
    role: 'viewer',
    password: 'current-secret',
  });
  const statePath = path.join(dataRoot, 'api-state.json');
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  const stored = state.shareLinks[created.entry.tokenHash];
  assert.match(stored.passwordHash, /^scrypt:/);
  assert.equal(stored.passwordSalt, undefined);
  await assert.rejects(store.getShareByToken(created.token, 'wrong-secret'), /Bad password/);
  assert.equal((await store.getShareByToken(created.token, 'current-secret')).doc.mapId, map.mapId);

  const legacyPassword = 'legacy-secret';
  const legacySalt = 'fedcba9876543210';
  stored.passwordSalt = legacySalt;
  stored.passwordHash = createHash('sha256').update(`${legacySalt}:${legacyPassword}`).digest('hex');
  await writeFile(statePath, JSON.stringify(state, null, 2), 'utf8');

  const reloadedStore = new FileBackedStore();
  assert.equal((await reloadedStore.getShareByToken(created.token, legacyPassword)).doc.mapId, map.mapId);
  const upgradedState = JSON.parse(await readFile(statePath, 'utf8'));
  const upgraded = upgradedState.shareLinks[created.entry.tokenHash];
  assert.match(upgraded.passwordHash, /^scrypt:/);
  assert.equal(upgraded.passwordSalt, undefined);
  assert.equal(upgraded.passwordRevision, 0);
});
