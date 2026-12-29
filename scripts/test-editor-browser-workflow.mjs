#!/usr/bin/env node
import { chromium } from '@playwright/test';
import { startEditorFixtureServer } from './editor-fixture-server.mjs';

const server = await startEditorFixtureServer();
const rootUrl = server.rootUrl;
const fixtureUrl = `${rootUrl}/e2e/editor-fixture.html?reset=1`;

async function runWorkflow(page) {
  await page.goto(fixtureUrl, { waitUntil: 'networkidle' });
  const startGuide = page.getByRole('button', { name: 'Mulai bekerja', exact: true });
  if (await startGuide.isVisible()) await startGuide.click();
  await page.locator('.canvas-viewport').focus();
  await page.keyboard.press('Tab');
  await page.locator('.node-inline-input').waitFor({ state: 'visible', timeout: 3_000 });
  await page.keyboard.type('1. Langkah cepat');
  await page.keyboard.press('Enter');
  await page.locator('.node-inline-input').waitFor({ state: 'visible', timeout: 3_000 });
  await page.keyboard.type('lanjutan');
  await page.keyboard.press('Tab');
  await page.locator('.node-inline-input').waitFor({ state: 'visible', timeout: 3_000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(50);

  return page.evaluate(() => {
    const doc = window.__PETA_EDITOR_E2E__.getDocument();
    const panel = document.querySelector('#node-properties-panel');
    const canvas = document.querySelector('.canvas-viewport');
    const svg = document.querySelector('.canvas-svg');
    const touchTarget = document.querySelector('.node-group.is-branch .node-touch-target');
    const mobileActions = document.querySelector('.mobile-node-actions');
    const undo = document.querySelector('.editor-undo-action');
    const mobileSave = document.querySelector('.mobile-save-indicator');
    const canvasRect = canvas?.getBoundingClientRect();
    const touchTargetRect = touchTarget?.getBoundingClientRect();
    const viewBox = svg?.getAttribute('viewBox')?.split(/\s+/).map(Number) ?? [];
    return {
      labels: doc.nodes.map((node) => node.label),
      totalNodes: doc.nodes.length,
      panelHidden: panel?.getAttribute('aria-hidden'),
      panelInert: panel?.hasAttribute('inert') ?? false,
      activeClass: document.activeElement?.className?.toString() ?? '',
      mobileMetrics: window.innerWidth <= 860 ? {
        canvasAspect: canvasRect ? canvasRect.width / canvasRect.height : 0,
        viewBoxAspect: viewBox.length === 4 ? viewBox[2] / viewBox[3] : 0,
        touchTarget: touchTargetRect ? { width: touchTargetRect.width, height: touchTargetRect.height } : null,
        nodeTabStops: document.querySelectorAll('.node-group[tabindex], .node-collapse-btn[tabindex]').length,
        actionDisplay: mobileActions ? getComputedStyle(mobileActions).display : 'missing',
        actionTargets: [...(mobileActions?.querySelectorAll('button') ?? [])].map((button) => {
          const rect = button.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        }),
        undoDisplay: undo ? getComputedStyle(undo).display : 'missing',
        undoHeight: undo?.getBoundingClientRect().height ?? 0,
        saveDisplay: mobileSave ? getComputedStyle(mobileSave).display : 'missing',
        saveText: mobileSave?.textContent?.trim() ?? '',
      } : null,
    };
  });
}

async function runShortcutContract(page) {
  await page.goto(fixtureUrl, { waitUntil: 'networkidle' });
  const startGuide = page.getByRole('button', { name: 'Mulai bekerja', exact: true });
  if (await startGuide.isVisible()) await startGuide.click();
  const canvas = page.locator('.canvas-viewport');
  await canvas.focus();

  await page.keyboard.press('Control+K');
  await page.getByRole('dialog', { name: 'Cari node dan perintah' }).waitFor();
  await page.getByRole('option', { name: /Tambah node anak/ }).click();
  await page.locator('.node-inline-input').waitFor({ state: 'visible', timeout: 3_000 });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.classList.contains('canvas-viewport'));
  const expandedNodeCount = await page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument().nodes.length);

  const panelToggle = page.locator('.editor-topbar button[aria-controls="node-properties-panel"]');
  await panelToggle.focus();
  await page.keyboard.press('Control+K');
  await page.getByRole('dialog', { name: 'Cari node dan perintah' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Cari node dan perintah' }).waitFor({ state: 'hidden' });
  const reopenedGuide = page.getByRole('button', { name: 'Mulai bekerja', exact: true });
  if (await reopenedGuide.isVisible()) await reopenedGuide.click();
  await panelToggle.click();
  await page.locator('#node-properties-panel').waitFor({ state: 'visible' });
  if (await page.locator('#node-properties-panel').getAttribute('aria-hidden') !== 'false') {
    throw new Error('Property panel did not open before Escape was tested');
  }
  const panelClose = page.locator('#node-properties-panel .panel-close-btn');
  await panelClose.focus();
  await page.waitForTimeout(30);
  await page.keyboard.press('Escape');
  if (await page.locator('#node-properties-panel').getAttribute('aria-hidden') !== 'true') {
    throw new Error('Escape did not close the focused property panel');
  }

  const findFromInput = await page.locator('.title-input').evaluate((input) => {
    const event = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    return event.defaultPrevented;
  });
  if (findFromInput) throw new Error('Cmd/Ctrl+F was intercepted from the title input');
  if (await page.getByRole('dialog', { name: 'Cari node dan perintah' }).count()) {
    throw new Error('Cmd/Ctrl+F opened the palette from the title input');
  }

  await canvas.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('[');
  await page.waitForFunction(() => document.querySelectorAll('.node-group').length === 1, undefined, { timeout: 2_000 });
  if (await page.locator('.node-group').count() !== 1) throw new Error('Bracket shortcut did not collapse the branch');
  await page.waitForTimeout(30);
  await canvas.focus();
  await page.keyboard.press(']');
  await page.waitForTimeout(100);
  const expandedState = await page.evaluate(() => ({
    visibleNodeCount: document.querySelectorAll('.node-group').length,
    nodes: window.__PETA_EDITOR_E2E__.getDocument().nodes.map((node) => ({ id: node.id, collapsed: node.collapsed })),
    activeClass: document.activeElement?.className?.toString() ?? '',
  }));
  if (expandedState.visibleNodeCount !== expandedNodeCount) throw new Error(`Bracket shortcut did not expand the branch: ${JSON.stringify(expandedState)}`);

  await page.getByRole('button', { name: /Sketsa/ }).click();
  await canvas.focus();
  await page.keyboard.press('2');
  if (!await page.locator('[aria-keyshortcuts="2"].active').count()) throw new Error('Sketch 2 did not select highlighter');
  await page.keyboard.press('Escape');
  if (!await page.getByRole('button', { name: /Peta/ }).evaluate((button) => button.classList.contains('active'))) {
    throw new Error('Escape did not return from Sketch to Map mode');
  }

  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog', { name: 'Pintasan Keyboard' });
  await shortcuts.waitFor();
  for (const text of ['Membuat struktur', 'Mengedit pilihan', 'Mode Sketsa', 'ketika kanvas fokus']) {
    if (!await shortcuts.getByText(text, { exact: false }).count()) throw new Error(`Shortcut helper is missing ${text}`);
  }
}

async function runMobilePanelContract(page) {
  const panelToggle = page.locator('.editor-topbar button[aria-controls="node-properties-panel"]');
  await panelToggle.click();
  await page.locator('#node-properties-panel').waitFor({ state: 'visible' });
  await page.waitForTimeout(750);
  const medium = await page.evaluate(() => {
    const panel = document.querySelector('#node-properties-panel');
    const selected = document.querySelector('.node-group.selected .node-rect');
    const panelRect = panel?.getBoundingClientRect();
    const selectedRect = selected?.getBoundingClientRect();
    return {
      panelTop: panelRect?.top ?? 0,
      selectedBottom: selectedRect?.bottom ?? Number.POSITIVE_INFINITY,
    };
  });
  if (medium.selectedBottom > medium.panelTop - 4) {
    throw new Error(`selected node remained behind the medium property sheet: ${JSON.stringify(medium)}`);
  }

  await page.getByRole('button', { name: 'Panel penuh' }).click();
  const full = await page.evaluate(() => {
    const panel = document.querySelector('#node-properties-panel');
    const canvas = document.querySelector('.canvas-viewport');
    const topbar = document.querySelector('.editor-topbar');
    return {
      panelRole: panel?.getAttribute('role'),
      modal: panel?.getAttribute('aria-modal'),
      canvasInert: canvas?.hasAttribute('inert') ?? false,
      topbarInert: topbar?.hasAttribute('inert') ?? false,
    };
  });
  if (full.panelRole !== 'dialog' || full.modal !== 'true' || !full.canvasInert || !full.topbarInert) {
    throw new Error(`full property sheet did not isolate background focus: ${JSON.stringify(full)}`);
  }
}

async function runPointerEditingContract(page) {
  await page.goto(fixtureUrl, { waitUntil: 'networkidle' });
  const guide = page.getByRole('button', { name: 'Mulai bekerja', exact: true });
  if (await guide.isVisible()) await guide.click();
  const canvas = page.locator('.canvas-viewport');
  const input = page.locator('.node-inline-input');

  await page.locator('.node-group.is-root').dblclick();
  await input.waitFor({ state: 'visible', timeout: 2_000 });
  if (!await input.evaluate((element) => document.activeElement === element)) {
    throw new Error('Double-click opened the root label without focusing it');
  }
  await input.fill('Root edited with mouse');
  await page.keyboard.press('Enter');
  await input.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.classList.contains('canvas-viewport'));

  // A root resize reflows its children beyond the narrow mobile viewport.
  // Bring the existing branch into view through the same control a user uses.
  await page.getByTitle('Sesuaikan dengan layar (Fit)', { exact: true }).click();
  await page.locator('.node-group.is-branch').first().dblclick();
  await input.waitFor({ state: 'visible', timeout: 2_000 });
  await input.fill('Existing child edited with mouse');
  await page.keyboard.press('Enter');
  await input.waitFor({ state: 'hidden' });
  await page.keyboard.press('Tab');
  await input.waitFor({ state: 'visible', timeout: 2_000 });

  const newNodeId = await input.evaluate((element) => element.closest('[data-node-id]')?.getAttribute('data-node-id'));
  await input.dblclick();
  if (!await input.evaluate((element) => document.activeElement === element && element.value === '')) {
    throw new Error('Double-click on a new empty input removed the node or moved focus');
  }
  await input.fill('New node draft preserved');
  await input.dblclick();
  if (await input.inputValue() !== 'New node draft preserved') {
    throw new Error('Double-click reset the new node draft');
  }
  await canvas.click({ position: { x: 30, y: 100 } });
  await input.waitFor({ state: 'hidden' });
  const committedLabel = await page.evaluate((id) => window.__PETA_EDITOR_E2E__.getDocument().nodes.find((node) => node.id === id)?.label, newNodeId);
  if (committedLabel !== 'New node draft preserved') {
    throw new Error('Blur did not preserve the new node label');
  }

  await page.locator(`[data-node-id="${newNodeId}"]`).dblclick();
  await input.waitFor({ state: 'visible', timeout: 2_000 });
  if (await input.inputValue() !== 'New node draft preserved') {
    throw new Error('Double-click could not reopen the newly committed node');
  }
  await page.keyboard.press('Escape');
  await page.goto(`${rootUrl}/e2e/editor-fixture.html`, { waitUntil: 'networkidle' });
  const labels = await page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument().nodes.map((node) => node.label));
  for (const label of ['Root edited with mouse', 'Existing child edited with mouse', 'New node draft preserved']) {
    if (!labels.includes(label)) throw new Error(`Label was lost after fixture reload: ${label}`);
  }
}

async function runDragAndPanContract(page) {
  await page.goto(fixtureUrl, { waitUntil: 'networkidle' });
  const guide = page.getByRole('button', { name: 'Mulai bekerja', exact: true });
  if (await guide.isVisible()) await guide.click();
  const root = page.locator('.node-group.is-root');
  await page.locator('.canvas-viewport').focus();
  await page.keyboard.press('Home');
  await page.waitForFunction(() => {
    const node = document.querySelector('.node-group.is-root .node-rect')?.getBoundingClientRect();
    const canvas = document.querySelector('.canvas-viewport')?.getBoundingClientRect();
    return node && canvas && Math.abs(node.x + node.width / 2 - canvas.x - canvas.width / 2) < 5
      && Math.abs(node.y + node.height / 2 - canvas.y - canvas.height / 2) < 5;
  });
  const before = await page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument().nodes[0]);
  const bounds = await root.boundingBox();
  if (!bounds) throw new Error('Root was not visible for the drag regression');
  const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 150, start.y + 90, { steps: 12 });
  await page.mouse.up();
  const moved = await page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument().nodes[0]);
  if (moved.x === before.x && moved.y === before.y) {
    throw new Error('Node drag stopped working when the pointer left the node');
  }

  const movedBounds = await root.boundingBox();
  if (!movedBounds) throw new Error('Dragged root was not visible');
  const panStart = { x: movedBounds.x + movedBounds.width / 2, y: movedBounds.y + movedBounds.height / 2 };
  const viewport = page.viewportSize();
  if (!viewport || panStart.x < 0 || panStart.y < 0 || panStart.x >= viewport.width || panStart.y >= viewport.height) {
    throw new Error(`Pan regression target left the viewport: ${JSON.stringify(panStart)}`);
  }
  const svg = page.locator('.canvas-svg');
  const initialView = await svg.getAttribute('viewBox');
  await page.locator('.canvas-viewport').focus();
  await page.keyboard.down('Space');
  await page.mouse.move(panStart.x, panStart.y);
  await page.mouse.down();
  await page.mouse.move(panStart.x + 70, panStart.y - 45, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const afterPan = await page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument().nodes[0]);
  const viewAfterPan = await svg.getAttribute('viewBox');
  if (afterPan.x !== moved.x || afterPan.y !== moved.y || viewAfterPan === initialView) {
    const focus = await page.evaluate(() => ({
      activeClass: document.activeElement?.className?.toString(),
      canvasClass: document.querySelector('.canvas-viewport')?.className,
    }));
    throw new Error(`Space-drag on a node changed the document or failed to pan: ${JSON.stringify({ moved, afterPan, initialView, viewAfterPan, panStart, focus })}`);
  }

  await page.getByRole('button', { name: 'Sketsa', exact: true }).click();
  await page.locator('.canvas-viewport').focus();
  const canvasBounds = await svg.boundingBox();
  if (!canvasBounds) throw new Error('Canvas was not visible for sketch pan');
  const sketchStart = { x: canvasBounds.x + 80, y: canvasBounds.y + 100 };
  for (const gesture of ['middle', 'space']) {
    const viewBefore = await svg.getAttribute('viewBox');
    if (gesture === 'space') await page.keyboard.down('Space');
    await page.mouse.move(sketchStart.x, sketchStart.y);
    await page.mouse.down({ button: gesture === 'middle' ? 'middle' : 'left' });
    await page.mouse.move(sketchStart.x + 90, sketchStart.y + 60, { steps: 8 });
    await page.mouse.up({ button: gesture === 'middle' ? 'middle' : 'left' });
    if (gesture === 'space') await page.keyboard.up('Space');
    const drawings = await page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument().drawings.length);
    if (drawings !== 0 || await svg.getAttribute('viewBox') === viewBefore) {
      throw new Error(`Sketch ${gesture} pan changed drawings or failed to move the viewport`);
    }
  }
}

async function runTouchEditingContract(page) {
  await page.goto(fixtureUrl, { waitUntil: 'networkidle' });
  const guide = page.getByRole('button', { name: 'Mulai bekerja', exact: true });
  if (await guide.isVisible()) await guide.tap();
  const root = page.locator('.node-group.is-root');
  await root.tap();
  await root.tap();
  const input = page.locator('.node-inline-input');
  await input.waitFor({ state: 'visible', timeout: 2_000 });
  if (!await input.evaluate((element) => document.activeElement === element)) {
    throw new Error('Double-tap did not focus the node label');
  }
  await input.fill('Root edited with touch');
  await page.keyboard.press('Enter');
  await input.waitFor({ state: 'hidden' });
  const label = await page.evaluate(() => window.__PETA_EDITOR_E2E__.getDocument().nodes[0].label);
  if (label !== 'Root edited with touch') throw new Error('Double-tap label edit did not commit');
}

try {
  const browser = await chromium.launch({ headless: true });
  try {
    const demo = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const apiRequests = [];
    demo.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.method());
    });
    await demo.goto(`${fixtureUrl}&preview=1`, { waitUntil: 'networkidle' });
    const intro = demo.getByRole('button', { name: 'Mulai bekerja', exact: true });
    if (await intro.isVisible()) await intro.click();
    await demo.getByRole('button', { name: 'Lainnya', exact: true }).click();
    for (const name of ['Bagikan', 'Riwayat versi']) {
      if (await demo.getByRole('button', { name, exact: true }).count()) throw new Error(`Unexpected demo action: ${name}`);
    }
    await demo.keyboard.press('Escape');
    await demo.getByRole('button', { name: 'Buka tautan node' }).click();
    await demo.getByLabel('Alamat web').fill('https://example.test/katalog');
    await demo.getByRole('button', { name: 'Tambah tautan', exact: true }).click();
    await demo.getByRole('button', { name: 'Hapus tautan https://example.test/katalog', exact: true }).click();
    await demo.waitForLoadState('networkidle');
    if (apiRequests.length) throw new Error('The local demo made an API request');
    await demo.close();

    for (const scenario of [
      { name: 'desktop', viewport: { width: 1440, height: 900 } },
      { name: 'mobile', viewport: { width: 390, height: 844 } },
    ]) {
      const page = await browser.newPage({ viewport: scenario.viewport });
      const consoleMessages = [];
      page.on('console', (message) => {
        if (['error', 'warning'].includes(message.type())) {
          consoleMessages.push(`${message.type()}: ${message.text()}`);
        }
      });
      page.on('pageerror', (error) => consoleMessages.push(`pageerror: ${error.message}`));
      const result = await runWorkflow(page);
      if (scenario.name === 'mobile') await runMobilePanelContract(page);
      await page.close();

      if (!result.labels.includes('2. lanjutan')) {
        throw new Error(`${scenario.name} quick-create label was not preserved: ${JSON.stringify(result)}`);
      }
      // Escape cancels the final empty quick-created node so the document does
      // not accumulate unlabeled branches.
      if (result.totalNodes !== 7) {
        throw new Error(`${scenario.name} expected 7 nodes after workflow, got ${result.totalNodes}`);
      }
      if (result.panelHidden !== 'true' || !result.panelInert) {
        throw new Error(`${scenario.name} property panel was not inert while closed`);
      }
      if (scenario.name === 'mobile') {
        const metrics = result.mobileMetrics;
        if (!metrics || Math.abs(metrics.canvasAspect - metrics.viewBoxAspect) > 0.01) {
          throw new Error(`mobile canvas/viewBox aspect mismatch: ${JSON.stringify(metrics)}`);
        }
        if (!metrics.touchTarget || metrics.touchTarget.width < 43.5 || metrics.touchTarget.height < 43.5) {
          throw new Error(`mobile node touch target is below 44px: ${JSON.stringify(metrics)}`);
        }
        if (metrics.nodeTabStops !== 0) {
          throw new Error(`mobile SVG exposes ${metrics.nodeTabStops} extra tab stops`);
        }
        if (
          metrics.actionDisplay === 'none'
          || metrics.actionTargets.length === 0
          || metrics.actionTargets.some((target) => target.width < 43.5 || target.height < 43.5)
        ) {
          throw new Error(`mobile contextual actions are missing or below 44px: ${JSON.stringify(metrics)}`);
        }
        if (metrics.undoDisplay === 'none' || metrics.undoHeight < 43.5 || metrics.saveDisplay === 'none' || !metrics.saveText) {
          throw new Error(`mobile Undo/save state is not visibly available: ${JSON.stringify(metrics)}`);
        }
      }
      if (consoleMessages.length > 0) {
        throw new Error(`${scenario.name} browser console had errors: ${consoleMessages.join('\\n')}`);
      }

      const contractPage = await browser.newPage({ viewport: scenario.viewport });
      await runShortcutContract(contractPage);
      await contractPage.close();

      const pointerPage = await browser.newPage({ viewport: scenario.viewport });
      await runPointerEditingContract(pointerPage);
      if (scenario.name === 'desktop') await runDragAndPanContract(pointerPage);
      await pointerPage.close();
      if (scenario.name === 'mobile') {
        const touchPage = await browser.newPage({ viewport: scenario.viewport, hasTouch: true, isMobile: true });
        await runTouchEditingContract(touchPage);
        await touchPage.close();
      }
    }
  } finally {
    await browser.close();
  }
} catch (error) {
  console.error(server.getOutput());
  throw error;
} finally {
  await server.stop();
}

console.log('Editor browser workflow PASS');
