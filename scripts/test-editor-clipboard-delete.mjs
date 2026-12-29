#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { startEditorFixtureServer } from './editor-fixture-server.mjs';

const server = process.env.PETA_CLIPBOARD_DELETE_URL ? null : await startEditorFixtureServer();
const origin = new URL(process.env.PETA_CLIPBOARD_DELETE_URL ?? server.rootUrl).origin;
if (!server) {
  const response = await fetch(`${origin}/e2e/editor-fixture.html`);
  assert.equal(response.headers.get('x-peta-preview'), 'isolated-editor', 'Only the isolated fixture may be tested');
}
const evidence = new URL('../runtime/clipboard-delete-audit/', import.meta.url);
await mkdir(evidence, { recursive: true });
const records = [];
const runId = Date.now();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const external = [];
await context.route('**/*', (route) => {
  if (new URL(route.request().url()).origin !== origin) { external.push(route.request().url()); return route.abort(); }
  return route.continue();
});
const page = await context.newPage();
page.setDefaultTimeout(5000);
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const doc = () => page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument());
const key = (value) => page.keyboard.press(value.replace(/^Control\+/, 'ControlOrMeta+'));
const active = () => page.evaluate(() => ({ tag: document.activeElement?.tagName, class: document.activeElement?.getAttribute('class'), text: document.activeElement?.textContent?.slice(0, 100) }));
const reset = async () => {
  await page.goto(`${origin}/e2e/editor-fixture.html?reset=1&preview=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__PETA_EDITOR_E2E__), undefined, { timeout: 5000 });
  await page.evaluate(() => {
    window.__clipboardAudit = [];
    for (const type of ['copy', 'cut', 'paste']) window.addEventListener(type, (event) => window.__clipboardAudit.push({ type, target: event.target.tagName, class: event.target.getAttribute?.('class'), prevented: event.defaultPrevented, selected: [...document.querySelectorAll('.node-group.selected')].map((node) => node.getAttribute('data-node-id')), plain: event.clipboardData?.getData('text/plain') }));
  });
  const guide = page.getByRole('button', { name: 'Mulai bekerja', exact: true });
  if (await guide.isVisible()) await guide.click();
  return doc();
};
const select = async (id, shift = false) => {
  const shape = page.locator(`.node-group[data-node-id="${id}"] [data-node-shape]`).first();
  if (!shift) await page.getByTitle('Sesuaikan dengan layar (Fit)', { exact: true }).click();
  await shape.click({ modifiers: shift ? ['Shift'] : [] });
};
const settleFocus = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const clipboardKey = async (type) => {
  const before = await page.evaluate((type) => window.__clipboardAudit.filter((event) => event.type === type).length, type);
  await key(type === 'copy' ? 'Control+c' : type === 'cut' ? 'Control+x' : 'Control+v');
  await page.waitForFunction(({ type, before }) => window.__clipboardAudit.filter((event) => event.type === type).length > before, { type, before }, { timeout: 5000 });
  await settleFocus();
};
const waitNodeCount = (count) => page.waitForFunction((count) => window.__PETA_EDITOR_E2E__.getDocument().nodes.length === count, count, { timeout: 5000 });
const nestedFixture = async () => {
  const original = await reset();
  const branch = original.nodes[1].id;
  await select(branch); await key('Tab');
  await page.locator('.node-inline-input').fill('Nested child');
  await select(branch);
  return { before: await doc(), branch, root: original.nodes[0].id };
};
const test = async (name, action) => {
  if (process.env.PETA_CLIPBOARD_DELETE_FILTER && !name.includes(process.env.PETA_CLIPBOARD_DELETE_FILTER)) return;
  try {
    const detail = await action();
    const trace = await page.evaluate(() => window.__clipboardAudit.map(({ plain, ...event }) => ({ ...event, payloadPrefix: plain?.slice(0, 12) })));
    records.push({ name, status: 'PASS', detail, trace }); console.log(`PASS ${name}`);
  } catch (error) {
    const screenshot = `failure-${runId}-${records.length + 1}.png`;
    await page.screenshot({ path: fileURLToPath(new URL(screenshot, evidence)), fullPage: true });
    records.push({ name, status: 'FAIL', error: String(error), focus: await active(), document: await doc(), trace: await page.evaluate(() => window.__clipboardAudit), selection: await page.evaluate(() => { const selection = window.getSelection(); return { anchor: selection?.anchorNode?.parentElement?.outerHTML?.slice(0, 250), focus: selection?.focusNode?.parentElement?.outerHTML?.slice(0, 250), text: selection?.toString() }; }), toast: await page.locator('.toast').allInnerTexts(), screenshot });
    console.log(`FAIL ${name}: ${error.message}`);
  }
};

try {
  await reset();
  const capabilities = await page.evaluate(() => ({ secureContext: isSecureContext, asyncClipboard: typeof navigator.clipboard, platform: navigator.platform, userAgent: navigator.userAgent }));
  console.log(JSON.stringify({ origin, capabilities }));
  await test('ordinary node click then native copy and paste work without async Clipboard API', async () => {
    const before = await reset(); await select(before.nodes[1].id); await clipboardKey('copy');
    await select(before.nodes[0].id); await clipboardKey('paste');
    assert.equal((await doc()).nodes.length, before.nodes.length + 1);
  });
  await test('inline label edit then node Copy/Paste ignores stale browser text selection', async () => {
    const before = await reset(); await select(before.nodes[1].id); await key('F2');
    await page.locator('.node-inline-input').fill('Edited label'); await key('Enter');
    await select(before.nodes[1].id); await clipboardKey('copy');
    await select(before.nodes[0].id); await clipboardKey('paste');
    await waitNodeCount(before.nodes.length + 1);
  });
  await test('stale minimap DOM selection cannot capture node Copy/Paste', async () => {
    const before = await reset(); await select(before.nodes[1].id);
    await page.evaluate(() => {
      const range = document.createRange(); range.selectNodeContents(document.querySelector('.minimap-title'));
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    });
    await page.locator(`.node-group[data-node-id="${before.nodes[1].id}"] [data-node-shape]`).first().click();
    await clipboardKey('copy'); await select(before.nodes[0].id); await clipboardKey('paste');
    await waitNodeCount(before.nodes.length + 1);
  });
  await test('leaf Delete and Backspace undo through native shortcuts', async () => {
    for (const deletion of ['Delete', 'Backspace']) {
      const before = await reset(); await select(before.nodes[1].id); await key(deletion);
      assert.equal((await doc()).nodes.length, before.nodes.length - 1);
      assert.equal(await page.getByRole('alertdialog').count(), 0);
      await key('Control+z'); assert.deepEqual((await doc()).nodes, before.nodes);
    }
  });
  for (const deletion of ['Delete', 'Backspace']) {
    await test(`held ${deletion} never cascades from deleted leaf into parent`, async () => {
      const { before, branch } = await nestedFixture();
      const leaf = before.nodes.find((node) => node.parentId === branch);
      await select(leaf.id);
      await page.keyboard.down(deletion); await page.keyboard.down(deletion); await page.keyboard.down(deletion); await page.keyboard.up(deletion);
      assert.equal((await doc()).nodes.length, before.nodes.length - 1);
      assert.ok((await doc()).nodes.some((node) => node.id === branch), 'held key deleted an ancestor');
    });
  }
  await test('branch delete confirm restores focus for immediate Undo and Copy/Paste', async () => {
    const { before, branch, root } = await nestedFixture();
    await key('Delete'); await page.getByRole('alertdialog').getByRole('button', { name: 'Hapus 2 node', exact: true }).click();
    await settleFocus(); const focus = await active();
    assert.equal((await doc()).nodes.length, before.nodes.length - 2);
    await key('Control+z'); assert.deepEqual((await doc()).nodes, before.nodes);
    await select(branch); await clipboardKey('copy'); await select(root); await clipboardKey('paste');
    await waitNodeCount(before.nodes.length + 2);
    assert.equal((await doc()).nodes.length, before.nodes.length + 2);
    return { focusAfterConfirm: focus };
  });
  await test('branch delete cancel restores focus for immediate Copy/Paste and Delete', async () => {
    const { before } = await nestedFixture();
    await key('Delete'); await page.getByRole('alertdialog').getByRole('button', { name: 'Batal', exact: true }).click();
    await settleFocus(); const focus = await active();
    await clipboardKey('copy'); await clipboardKey('paste');
    await waitNodeCount(before.nodes.length + 2);
    assert.equal((await doc()).nodes.length, before.nodes.length + 2);
    await key('Delete'); assert.equal(await page.getByRole('alertdialog').count(), 1);
    return { focusAfterCancel: focus };
  });
  await test('toolbar Undo returns editing focus for immediate Copy/Paste', async () => {
    const before = await reset(); await select(before.nodes[1].id); await key('Control+d');
    await page.getByRole('button', { name: 'Urungkan tindakan', exact: true }).click();
    await settleFocus(); const focus = await active(); const restored = await doc();
    assert.equal(restored.nodes.length, before.nodes.length);
    await clipboardKey('copy'); await clipboardKey('paste');
    assert.ok((await doc()).nodes.length > restored.nodes.length, JSON.stringify(focus));
    return { focusAfterToolbarUndo: focus };
  });
  await test('Fit control then native Paste continues selected canvas action', async () => {
    const before = await reset(); await select(before.nodes[1].id); await clipboardKey('copy');
    await page.getByTitle('Sesuaikan dengan layar (Fit)', { exact: true }).click(); await settleFocus();
    const focus = await active(); await clipboardKey('paste');
    assert.equal((await doc()).nodes.length, before.nodes.length + 1, JSON.stringify(focus));
    return { focusAfterFit: focus };
  });
  await test('shift-click two leaf nodes copies both and bulk Delete removes both', async () => {
    const before = await reset(); await select(before.nodes[1].id); await select(before.nodes[2].id, true);
    assert.equal(await page.locator('.node-group.selected').count(), 2);
    await clipboardKey('copy'); await key('Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Hapus 2 cabang', exact: true }).click(); await settleFocus();
    assert.equal((await doc()).nodes.length, before.nodes.length - 2);
    await select(before.nodes[0].id); await clipboardKey('paste');
    assert.equal((await doc()).nodes.length, before.nodes.length);
  });
  await test('root plus child bulk Delete retains root and Undo restores child', async () => {
    const before = await reset(); await select(before.nodes[0].id); await select(before.nodes[1].id, true);
    await key('Delete'); await page.getByRole('alertdialog').getByRole('button', { name: 'Hapus 1 cabang', exact: true }).click(); await settleFocus();
    assert.ok((await doc()).nodes.some((node) => node.id === before.nodes[0].id));
    assert.equal((await doc()).nodes.length, before.nodes.length - 1);
    await key('Control+z'); assert.deepEqual((await doc()).nodes, before.nodes);
  });
  await test('Cut then Delete then Undo invalidates old Cut rather than deleting source on Paste', async () => {
    const before = await reset(); const source = before.nodes[1]; const target = before.nodes[2];
    await select(source.id); await clipboardKey('cut'); await key('Delete'); await key('Control+z');
    const restored = await doc(); assert.deepEqual(restored.nodes, before.nodes);
    await select(target.id); await clipboardKey('paste');
    assert.deepEqual((await doc()).nodes, before.nodes);
  });
  await test('Copy then Delete retains snapshot; repeated Paste creates fresh IDs without cycles', async () => {
    const before = await reset(); const source = before.nodes[1];
    await select(source.id); await clipboardKey('copy'); await key('Delete');
    await clipboardKey('paste'); const once = await doc();
    assert.equal(once.nodes.length, before.nodes.length);
    await clipboardKey('paste'); const twice = await doc();
    assert.equal(twice.nodes.length, before.nodes.length + 1);
    assert.equal(new Set(twice.nodes.map((node) => node.id)).size, twice.nodes.length);
    const first = once.nodes.find((node) => !before.nodes.some((old) => old.id === node.id));
    const second = twice.nodes.find((node) => !once.nodes.some((old) => old.id === node.id));
    return { repeatedPasteParent: second.parentId, firstCopyId: first.id, nestingIsCurrentSelectedTarget: second.parentId === first.id };
  });
  await test('text input Cut/Paste/Delete/Backspace stays native and preserves graph count', async () => {
    const before = await reset(); await select(before.nodes[1].id); await key('F2');
    const input = page.locator('.node-inline-input'); await input.fill('Hello'); await input.selectText();
    await clipboardKey('cut'); assert.equal(await input.inputValue(), '');
    await clipboardKey('paste'); assert.equal(await input.inputValue(), 'Hello');
    await input.selectText(); await key('Delete'); assert.equal(await input.inputValue(), '');
    await input.fill('Hello'); await key('End'); await key('Backspace'); assert.equal(await input.inputValue(), 'Hell');
    assert.equal((await doc()).nodes.length, before.nodes.length);
    assert.equal(await page.getByRole('alertdialog').count(), 0);
  });
  await test('Meta keydown plus native-event handler dispatch routes Copy/Cut on Linux (handler-only)', async () => {
    const before = await reset(); await select(before.nodes[1].id);
    for (const operation of ['copy', 'cut']) {
      const details = await page.locator('.canvas-viewport').evaluate((canvas, operation) => {
        const keydown = new KeyboardEvent('keydown', { key: operation === 'copy' ? 'c' : 'x', metaKey: true, bubbles: true, cancelable: true });
        canvas.dispatchEvent(keydown);
        const receiver = document.activeElement;
        const transfer = new DataTransfer();
        receiver.dispatchEvent(new ClipboardEvent(operation, { clipboardData: transfer, bubbles: true, cancelable: true }));
        return { defaultPrevented: keydown.defaultPrevented, receiver: receiver.className, exactReceiver: receiver === document.querySelector('.canvas-clipboard-receiver'), plain: transfer.getData('text/plain') };
      }, operation);
      assert.equal(details.defaultPrevented, false); assert.equal(details.receiver, 'canvas-clipboard-receiver');
      assert.equal(details.exactReceiver, true);
      assert.match(details.plain, /^PETA-NODES\/1\n/);
      assert.equal(JSON.parse(details.plain.slice('PETA-NODES/1\n'.length)).operation, operation);
      await settleFocus(); assert.match((await active()).class, /canvas-viewport/);
    }
    assert.equal(await page.locator('.is-pending-cut').count(), 1);
  });
  assert.deepEqual(external, [], 'Fixture attempted external network');
  const report = { origin, capabilities, browser: browser.version(), nativeOS: process.platform, records, pageErrors, external };
  await writeFile(new URL(server ? 'dynamic-results.json' : 'static-http-results.json', evidence), JSON.stringify(report, null, 2));
  await writeFile(new URL(`run-${runId}.json`, evidence), JSON.stringify(report, null, 2));
  const failures = records.filter((record) => record.status === 'FAIL');
  console.log(`Clipboard/Delete: ${records.length - failures.length} PASS, ${failures.length} FAIL; pageErrors=${pageErrors.length}`);
  if (failures.length || pageErrors.length) process.exitCode = 1;
} catch (error) {
  const capabilities = await page.evaluate(() => ({ secureContext: isSecureContext, asyncClipboard: typeof navigator.clipboard, randomUUID: typeof crypto.randomUUID, getRandomValues: typeof crypto.getRandomValues }));
  await page.screenshot({ path: fileURLToPath(new URL('startup-failure.png', evidence)), fullPage: true });
  await writeFile(new URL('startup-failure.json', evidence), JSON.stringify({ origin, error: String(error), capabilities, pageErrors, external, records }, null, 2));
  throw error;
} finally {
  await browser.close();
  await server?.stop();
}
