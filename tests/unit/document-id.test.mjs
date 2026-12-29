import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createId, createUuid, createRoot } from '../../packages/document-schema/src/index.ts';

function withCrypto(value, run) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value });
  try { return run(); }
  finally {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
    else delete globalThis.crypto;
  }
}
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('uses native randomUUID when available and preserves ID prefix format', () => {
  const uuid = 'd92fe896-8b29-4b16-8599-c8594ff2ac03';
  withCrypto({ randomUUID: () => uuid, getRandomValues: () => { throw new Error('unexpected fallback'); } }, () => {
    assert.equal(createUuid(), uuid);
    assert.equal(createId(), `id_${uuid}`);
    assert.equal(createId('clipboard'), `clipboard_${uuid}`);
  });
});

test('HTTP-style crypto without randomUUID generates cryptographic UUIDv4 and supports fresh document creation', () => {
  withCrypto({ getRandomValues: webcrypto.getRandomValues.bind(webcrypto) }, () => {
    const ids = new Set(Array.from({ length: 1000 }, () => createUuid()));
    assert.equal(ids.size, 1000);
    for (const uuid of ids) assert.match(uuid, uuidV4);
    assert.match(createId('clipboard'), /^clipboard_[0-9a-f-]{36}$/);
    const doc = createRoot('preview-map', 'Fresh HTTP preview');
    assert.match(doc.nodes[0].id.slice(5), uuidV4);
  });
});

test('fallback sets RFC4122 version/variant bits and preserves all remaining random bits', () => {
  for (const fill of [0, 255]) {
    withCrypto({ getRandomValues: (bytes) => bytes.fill(fill) }, () => {
      assert.equal(createUuid(), fill === 0 ? '00000000-0000-4000-8000-000000000000' : 'ffffffff-ffff-4fff-bfff-ffffffffffff');
    });
  }
});

test('fails closed without a cryptographic source instead of producing weak IDs', () => {
  for (const random of [undefined, {}, { randomUUID: undefined, getRandomValues: undefined }]) {
    withCrypto(random, () => assert.throws(() => createId('node'), /Sumber acak aman/));
  }
  withCrypto({ getRandomValues: () => { throw new Error('entropy unavailable'); } }, () => assert.throws(() => createUuid(), /entropy unavailable/));
});
