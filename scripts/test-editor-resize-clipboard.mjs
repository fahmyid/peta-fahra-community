#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { startEditorFixtureServer } from './editor-fixture-server.mjs';

const evidence = new URL('../runtime/node-resize-clipboard-implementation/', import.meta.url);
await mkdir(evidence, { recursive: true });
const server = await startEditorFixtureServer();
const results = [];
const caseFilter = process.env.PETA_EDITOR_TEST_FILTER;
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  const externalRequests = [];
  const isolateRequest = (route) => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== server.rootUrl) {
      externalRequests.push(url.origin);
      return route.abort();
    }
    return route.continue();
  };
  await context.route('**/*', isolateRequest);
  page.on('pageerror', (error) => errors.push(error.message));
  const document = () => page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument());
  const canvas = page.locator('.canvas-viewport');
  const open = async (query = '') => {
    await page.goto(`${server.rootUrl}/e2e/editor-fixture.html?reset=1${query}`, { waitUntil: 'networkidle' });
    const guide = page.getByRole('button', { name: 'Mulai bekerja', exact: true });
    if (await guide.isVisible()) await guide.click();
    await canvas.focus();
    return document();
  };
  const select = async (id) => {
    await page.getByTitle('Sesuaikan dengan layar (Fit)', { exact: true }).click();
    await page.locator(`.node-group[data-node-id="${id}"] [data-node-shape]`).first().click();
    await canvas.focus();
  };
  const clipboard = (text) => page.evaluate((value) => navigator.clipboard.writeText(value), text);
  const key = (value) => page.keyboard.press(value.replace(/^Control\+/, 'ControlOrMeta+'));
  const test = async (name, run) => {
    if (caseFilter && !name.includes(caseFilter)) return;
    await run();
    results.push({ name, status: 'PASS' });
    console.log(`PASS ${name}`);
  };

  await test('native copy replaces a stale OS URL; paste creates fresh IDs; Undo is one transaction', async () => {
    const before = await open();
    await clipboard('https://example.com/stale');
    await select(before.nodes[1].id);
    await key('Control+c');
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^PETA-NODES\/1\n/);
    await select(before.nodes[0].id);
    await key('Control+v');
    await page.waitForFunction((count) => window.__PETA_EDITOR_E2E__.getDocument().nodes.length === count, before.nodes.length + 1);
    const copied = (await document()).nodes.filter((node) => !before.nodes.some((old) => old.id === node.id));
    assert.equal(copied.length, 1);
    assert.equal(copied[0].label, before.nodes[1].label);
    await key('Control+z');
    assert.deepEqual((await document()).nodes, before.nodes);
  });

  await test('fresh external text never pastes an old internal branch', async () => {
    const before = await open();
    await select(before.nodes[1].id);
    await key('Control+c');
    await clipboard('External plain text');
    await key('Control+v');
    assert.deepEqual(await document(), before);
  });

  await test('native node Copy replaces a stale OS image', async () => {
    const before = await open();
    await page.evaluate(async () => {
      const image = document.createElement('canvas'); image.width = 2; image.height = 2;
      image.getContext('2d').fillRect(0, 0, 2, 2);
      const png = await new Promise((resolve) => image.toBlob(resolve, 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    });
    await select(before.nodes[1].id); await key('Control+c');
    await select(before.nodes[0].id); await key('Control+v');
    await page.waitForFunction((count) => window.__PETA_EDITOR_E2E__.getDocument().nodes.length === count, before.nodes.length + 1);
    assert.equal((await document()).nodes.flatMap((node) => node.attachments ?? []).length, 0);
  });

  await test('native Cut keeps source until paste; moves ID; Undo and replay preserve source', async () => {
    const before = await open();
    const source = before.nodes[1]; const target = before.nodes[2];
    await select(source.id);
    await key('Control+x');
    await page.locator(`.node-group[data-node-id="${source.id}"].is-pending-cut`).waitFor();
    assert.deepEqual(await document(), before);
    await page.screenshot({ path: fileURLToPath(new URL('cut-pending-preview.png', evidence)), fullPage: true });
    await select(target.id);
    await key('Control+v');
    await page.waitForFunction(({ id, parentId }) => window.__PETA_EDITOR_E2E__.getDocument().nodes.find((node) => node.id === id)?.parentId === parentId, { id: source.id, parentId: target.id });
    assert.equal((await document()).nodes.length, before.nodes.length);
    assert.equal(await page.locator('.is-pending-cut').count(), 0);
    await key('Control+z');
    assert.deepEqual((await document()).nodes, before.nodes);
    await select(target.id);
    await key('Control+v');
    assert.deepEqual((await document()).nodes, before.nodes);
    await key('Control+Shift+z');
    assert.equal((await document()).nodes.find((node) => node.id === source.id).parentId, target.id);
  });

  await test('Cut Escape and root Cut never remove nodes', async () => {
    const before = await open();
    await select(before.nodes[1].id); await key('Control+x'); await key('Escape');
    await select(before.nodes[2].id); await key('Control+v');
    assert.deepEqual(await document(), before);
    await select(before.nodes[0].id); await key('Control+x');
    assert.equal(await page.locator('.is-pending-cut').count(), 0);
    assert.deepEqual(await document(), before);
  });

  await test('external clipboard replacement cancels pending Cut without moving source', async () => {
    const before = await open();
    await select(before.nodes[1].id); await key('Control+x');
    await clipboard('A newer external copy'); await key('Control+v');
    assert.equal(await page.locator('.is-pending-cut').count(), 0);
    assert.deepEqual(await document(), before);
  });

  await test('native text Cut/Paste inside label stays native', async () => {
    const before = await open();
    await select(before.nodes[1].id); await key('F2');
    const input = page.locator('.node-inline-input');
    await input.fill('Native text'); await input.selectText(); await key('Control+x');
    assert.equal(await input.inputValue(), '');
    assert.equal(await page.locator('.is-pending-cut').count(), 0);
    await key('Control+v'); assert.equal(await input.inputValue(), 'Native text');
    await key('Escape');
    assert.equal((await document()).nodes.length, before.nodes.length);
  });

  await test('malformed node clipboard cannot partially mutate graph', async () => {
    const before = await open();
    await clipboard('PETA-NODES/1\n{"version":1,"operation":"copy"}');
    await key('Control+v');
    assert.deepEqual(await document(), before);
    assert.match(await page.locator('.toast').innerText(), /clipboard|Format/i);
  });

  for (const zoom of [50, 100, 200]) {
    await test(`mouse resize at ${zoom}% commits once and Undo restores geometry`, async () => {
      const before = await open();
      const root = before.nodes[0];
      await select(root.id);
      const zoomValue = async () => Number((await page.locator('.zoom-level').innerText()).replace('%', ''));
      // Fit uses fractional zoom; reach the exact 300% clamp before stepping by 10%.
      for (let step = 0; step < 30 && await zoomValue() !== 300; step += 1) {
        await page.getByTitle('Perbesar (Zoom In: +)', { exact: true }).click();
      }
      assert.equal(await zoomValue(), 300, 'could not reach zoom clamp');
      for (let step = 0; step < 30 && await zoomValue() !== zoom; step += 1) {
        await page.getByTitle('Perkecil (Zoom Out: -)', { exact: true }).click();
      }
      assert.equal(await zoomValue(), zoom, 'could not reach requested zoom');
      await canvas.focus(); await key('Home');
      const handle = page.locator(`[data-node-resize="${root.id}"]`);
      const beforeStability = await handle.boundingBox();
      await handle.hover();
      const box = await handle.boundingBox(); assert.ok(box);
      const x = box.x + box.width / 2; const y = box.y + box.height / 2;
      const hit = await page.evaluate(({ x, y, id }) => document.elementFromPoint(x, y)?.closest('[data-node-resize]')?.getAttribute('data-node-resize') === id, { x, y, id: root.id });
      assert.equal(hit, true, 'pointer must hit the settled resize handle');
      await page.evaluate(() => {
        window.__resizePointerTrace = [];
        document.addEventListener('pointerdown', (event) => window.__resizePointerTrace.push({ type: event.type, pointerType: event.pointerType, target: event.target.closest('[data-node-resize]')?.getAttribute('data-node-resize') ?? null }), { once: true, capture: true });
      });
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 70, y + 40, { steps: 6 });
      assert.deepEqual(await document(), before, 'drag preview must not commit');
      await page.mouse.up();
      await page.waitForFunction((id) => window.__PETA_EDITOR_E2E__.getDocument().nodes.find((node) => node.id === id)?.style.sizeMode === 'manual', root.id);
      const after = (await document()).nodes[0];
      await writeFile(new URL(`resize-${zoom}-pointer.json`, evidence), JSON.stringify({ beforeStability, settled: box, hit, events: await page.evaluate(() => window.__resizePointerTrace), before: root.style, after: after.style }, null, 2));
      assert.ok(after.style.width > root.style.width);
      assert.ok(after.style.minHeight > root.style.minHeight);
      await canvas.focus(); await key('Control+z');
      assert.deepEqual((await document()).nodes, before.nodes);
    });
  }

  await test('resize Escape cancels draft and preserves document', async () => {
    const before = await open(); const id = before.nodes[0].id;
    await select(id);
    const handle = page.locator(`[data-node-resize="${id}"]`);
    await handle.hover();
    const box = await handle.boundingBox();
    const x = box.x + box.width / 2; const y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 80, y + 30, { steps: 4 });
    await key('Escape'); await page.mouse.up();
    assert.deepEqual(await document(), before);
  });

  await test('keyboard size controls persist on reload, survive rename, and reset to automatic', async () => {
    const before = await open('&preview=1'); const id = before.nodes[0].id;
    await select(id); await key('p'); await page.getByRole('tab', { name: 'Gaya', exact: true }).click();
    await page.getByRole('spinbutton', { name: 'Lebar node', exact: true }).fill('420');
    await page.getByRole('spinbutton', { name: 'Lebar node', exact: true }).press('Enter');
    assert.equal((await document()).nodes[0].style.width, 420);
    await page.goto(`${server.rootUrl}/e2e/editor-fixture.html?preview=1`, { waitUntil: 'networkidle' });
    assert.equal((await document()).nodes[0].style.width, 420);
    assert.equal(await page.locator('.save-indicator').innerText(), 'Disimpan lokal');
    await select(id); await key('F2'); await page.locator('.node-inline-input').fill('Manual width retained'); await key('Enter');
    assert.equal((await document()).nodes[0].style.width, 420);
    await canvas.focus(); await key('p'); await page.getByRole('tab', { name: 'Gaya', exact: true }).click();
    await page.screenshot({ path: fileURLToPath(new URL('resize-preview.png', evidence)), fullPage: true });
    await page.getByRole('button', { name: 'Ukuran otomatis', exact: true }).click();
    assert.equal((await document()).nodes[0].style.sizeMode, undefined);
  });

  await test('read-only has no resize handles and cannot cut/paste mutations', async () => {
    const before = await open('&readOnly=1');
    await select(before.nodes[1].id);
    assert.equal(await page.locator('[data-node-resize]').count(), 0);
    await key('Control+x'); await key('Control+v');
    assert.deepEqual(await document(), before);
  });

  await test('touch drag resizes one node without creating or moving it', async () => {
    const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await touchContext.route('**/*', isolateRequest);
    const touchPage = await touchContext.newPage();
    try {
      await touchPage.goto(`${server.rootUrl}/e2e/editor-fixture.html?reset=1`, { waitUntil: 'networkidle' });
      const guide = touchPage.getByRole('button', { name: 'Mulai bekerja', exact: true });
      if (await guide.isVisible()) await guide.tap();
      const before = await touchPage.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument());
      const root = before.nodes[0];
      const box = await touchPage.locator(`[data-node-resize="${root.id}"]`).boundingBox(); assert.ok(box);
      const x = box.x + box.width / 2; const y = box.y + box.height / 2;
      const session = await touchContext.newCDPSession(touchPage);
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 35, y: y + 25 }] });
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await touchPage.waitForFunction((id) => window.__PETA_EDITOR_E2E__.getDocument().nodes.find((node) => node.id === id)?.style.sizeMode === 'manual', root.id);
      const after = await touchPage.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument());
      assert.equal(after.nodes.length, before.nodes.length);
      assert.equal(after.nodes[0].x, root.x); assert.equal(after.nodes[0].y, root.y);
      assert.ok(after.nodes[0].style.width > root.style.width);
    } finally { await touchContext.close(); }
  });
  assert.deepEqual(errors, [], 'unexpected browser page errors');
  assert.deepEqual(externalRequests, [], 'fixture must never contact another origin');
  console.log(`Native Chromium on ${process.platform} PASS ${results.length} cases${caseFilter ? ` (filter: ${caseFilter})` : ''}`);
  await writeFile(new URL('native-feature-results.json', evidence), JSON.stringify({ os: process.platform, browser: browser.version(), platform: process.platform, results }, null, 2));
} catch (error) {
  await writeFile(new URL('native-feature-results.json', evidence), JSON.stringify({ os: process.platform, results, error: String(error) }, null, 2));
  console.error(server.getOutput());
  throw error;
} finally {
  await browser?.close();
  await server.stop();
}
