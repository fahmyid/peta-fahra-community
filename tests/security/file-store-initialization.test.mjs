import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { register } from 'tsx/esm/api';

test('concurrent first requests wait for the same file-store initialization', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'peta-boot-fixture-'));
  process.env.DATA_ROOT = directory;
  process.env.OWNER_EMAIL = 'boot-owner@example.test';
  register();
  try {
    const { FileBackedStore } = await import('../../apps/api/src/store.ts');
    const store = new FileBackedStore();
    const owners = await Promise.all(Array.from({ length: 8 }, () => store.getUserByEmail('boot-owner@example.test')));
    assert.ok(owners.every((owner) => owner?.role === 'owner'));
    assert.equal(new Set(owners.map((owner) => owner.userId)).size, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
