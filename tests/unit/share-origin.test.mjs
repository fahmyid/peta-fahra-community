import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePublicSharePageOrigin } from '../../apps/api/src/share-origin.ts';

test('uses the dedicated share host when its DNS name resolves', async () => {
  const origin = await resolvePublicSharePageOrigin(
    {
      SHARE_HOST: 'share.example.test',
      APP_URL: 'https://peta.example.test',
      PRIVATE_HOST: 'peta.example.test',
    },
    async () => ({ address: '203.0.113.10' }),
  );
  assert.equal(origin, 'https://share.example.test');
});

test('falls back to the published app origin when the share host has no DNS', async () => {
  const origin = await resolvePublicSharePageOrigin(
    {
      SHARE_HOST: 'share.example.test',
      APP_URL: 'https://private.example.test',
      PRIVATE_HOST: 'private.example.test',
    },
    async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    },
  );
  assert.equal(origin, 'https://private.example.test');
});

test('uses the private host when the app URL is missing and the share host is unpublished', async () => {
  const origin = await resolvePublicSharePageOrigin(
    { SHARE_HOST: 'share.missing.test', PRIVATE_HOST: 'peta.example.test' },
    async () => {
      throw new Error('ENOTFOUND');
    },
  );
  assert.equal(origin, 'https://peta.example.test');
});
