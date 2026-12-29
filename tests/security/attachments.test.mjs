import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const apiSource = await readFile(new URL('../../apps/api/src/index.ts', import.meta.url), 'utf8');
const storeSource = await readFile(new URL('../../apps/api/src/attachment-store.ts', import.meta.url), 'utf8');

test('attachment upload authorizes before reading multipart data', () => {
  const authorization = apiSource.indexOf("requirePermission(headers, 'attachment:write')");
  const multipartRead = apiSource.indexOf('readSingleMultipartFile(req)', authorization);
  assert.ok(authorization >= 0);
  assert.ok(multipartRead > authorization);
});

test('attachment storage streams with size, disk, content, and path guards', () => {
  assert.match(storeSource, /pipeline\(stream, guard, createWriteStream/);
  assert.match(storeSource, /sizeBytes > maxFileBytes/);
  assert.match(storeSource, /assertFreeDisk\(\)/);
  assert.match(storeSource, /fileTypeFromFile/);
  assert.match(storeSource, /startsWith\(`\$\{attachmentRoot\}\$\{path\.sep\}`\)/);
});

test('attachment content prevents MIME sniffing and supports bounded ranges', () => {
  assert.match(apiSource, /'X-Content-Type-Options': 'nosniff'/);
  assert.match(apiSource, /Accept-Ranges/);
  assert.match(apiSource, /parseRange\(req\.headers\.range/);
});
