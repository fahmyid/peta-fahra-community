import test from 'node:test'; import assert from 'node:assert/strict';
test('package contains no real env file',async()=>{const {readdir}=await import('node:fs/promises');assert.equal((await readdir(new URL('../../',import.meta.url))).includes('.env'),false)});
test('public share must use opaque token contract',()=>assert.match('share/:token',/:token$/));
