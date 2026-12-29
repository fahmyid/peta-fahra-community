// @vitest-environment jsdom

import { act, useState, type ComponentProps } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeNodeDimensions, computeNodeRenderDimensions, computeNodeTextLayout, contrastRatio, createRoot as createMapRoot, DOCUMENT_LIMITS, hierarchyLineDasharray, NODE_COLOR_SWATCHES, normalizeMapDocument, resolveHierarchyConnectorGeometry, resolveHierarchyLineStyle, resolveMapVisualTokens, resolveThemeNodeStyle, VISUAL_RECIPES, type MapDocument } from '@peta/document-schema';
import { addChild, addConnector, addSibling, renameNode } from '@peta/editor-core';
import { layoutDocument } from '@peta/layout-engine';
import { Editor } from './Editor';

const apiMocks = vi.hoisted(() => ({ createNodeLink: vi.fn() }));
const exportMocks = vi.hoisted(() => ({ documentToSvg: vi.fn() }));

vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  createNodeLink: apiMocks.createNodeLink,
}));
vi.mock('@peta/drawing-engine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@peta/drawing-engine')>();
  return { ...actual, documentToSvg: (...args: Parameters<typeof actual.documentToSvg>) => {
    exportMocks.documentToSvg(...args);
    return actual.documentToSvg(...args);
  } };
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('Editor interaction boundaries and document lifecycle', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  let latestDocument: MapDocument;
  let replaceDocument: (document: MapDocument) => void;
  let onDocumentChange: ReturnType<typeof vi.fn>;
  let onShowToast: ReturnType<typeof vi.fn>;
  let frames: Map<number, FrameRequestCallback>;
  let frameId: number;
  let captureDescriptors: Map<string, PropertyDescriptor | undefined>;

  type SyncOptions = Pick<ComponentProps<typeof Editor>, 'syncConflict' | 'onLoadServerVersion' | 'nodeNavigation' | 'localPersistenceError' | 'onDownloadDraft'>;

  function Harness({ initialDocument, readOnly = false, ...syncOptions }: { initialDocument: MapDocument; readOnly?: boolean } & SyncOptions) {
    const [document, setDocument] = useState(initialDocument);
    latestDocument = document;
    replaceDocument = setDocument;
    return (
      <Editor
        doc={document}
        onBack={() => undefined}
        onChange={(next) => {
          onDocumentChange(next);
          setDocument(next);
        }}
        onShowToast={onShowToast}
        serverConnected
        syncState="saved"
        readOnly={readOnly}
        viewportOwnerId="interaction-test"
        {...syncOptions}
      />
    );
  }

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('peta-editor-guide-seen', '1');
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    frames = new Map();
    frameId = 0;
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700,
      toJSON: () => ({}),
    });
    captureDescriptors = new Map();
    for (const name of ['setPointerCapture', 'hasPointerCapture', 'releasePointerCapture']) {
      captureDescriptors.set(name, Object.getOwnPropertyDescriptor(SVGElement.prototype, name));
      Object.defineProperty(SVGElement.prototype, name, {
        configurable: true,
        value: vi.fn(() => name === 'hasPointerCapture' ? false : undefined),
      });
    }
    apiMocks.createNodeLink.mockReset();
    exportMocks.documentToSvg.mockClear();
    apiMocks.createNodeLink.mockRejectedValue(new Error('Test link service unavailable'));
    onDocumentChange = vi.fn();
    onShowToast = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    for (const [name, descriptor] of captureDescriptors) {
      if (descriptor) Object.defineProperty(SVGElement.prototype, name, descriptor);
      else Reflect.deleteProperty(SVGElement.prototype, name);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function mount(document = createMapRoot('map_interactions', 'Peta Uji'), readOnly = false, syncOptions: SyncOptions = {}) {
    await act(async () => root.render(<Harness initialDocument={document} readOnly={readOnly} {...syncOptions} />));
  }

  function getElement<T extends Element>(selector: string): T {
    const element = host.querySelector<T>(selector);
    expect(element, selector).not.toBeNull();
    return element!;
  }

  const canvas = () => getElement<HTMLDivElement>('.canvas-viewport');
  const inlineInput = () => getElement<HTMLTextAreaElement>('.node-inline-input');

  async function flushFrames() {
    const scheduled = [...frames.values()];
    frames.clear();
    await act(async () => scheduled.forEach((callback) => callback(performance.now() + 1000)));
  }

  async function key(target: Element, value: string, options: KeyboardEventInit = {}) {
    await act(async () => target.dispatchEvent(new KeyboardEvent('keydown', {
      key: value, bubbles: true, cancelable: true, ...options,
    })));
  }

  async function canvasKey(value: string, options: KeyboardEventInit = {}) {
    await act(async () => canvas().focus());
    await key(canvas(), value, options);
  }

  async function typeInto(input: HTMLTextAreaElement | HTMLInputElement, value: string) {
    await act(async () => {
      const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async function doubleClick(target: Element) {
    await act(async () => target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 })));
  }

  async function paste(target: Element, value: string) {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], items: [], getData: (format: string) => format === 'text/plain' ? value : '' },
    });
    await act(async () => target.dispatchEvent(event));
    return event;
  }

  function dispatchPointer(target: Element, type: string, options: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
    const event = new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: 500, clientY: 350, button: 0, ...options,
    });
    Object.defineProperties(event, {
      pointerId: { value: options.pointerId ?? 1 }, pointerType: { value: options.pointerType ?? 'mouse' }, pressure: { value: 0.5 },
    });
    target.dispatchEvent(event);
  }

  async function pointer(target: Element, type: string, options: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
    await act(async () => dispatchPointer(target, type, options));
  }

  async function openPropertyTab(tab: 'notes' | 'templates' | 'style' | 'map') {
    await act(async () => getElement<HTMLButtonElement>('.editor-topbar button[aria-controls="node-properties-panel"]').click());
    await act(async () => getElement<HTMLButtonElement>(`#property-tab-${tab}`).click());
  }

  function buttonWithText(text: string) {
    const button = [...host.querySelectorAll<HTMLButtonElement>('#property-panel-content button')]
      .find((item) => item.textContent === text);
    expect(button, text).toBeDefined();
    return button!;
  }

  async function selectValue(selector: string, value: string) {
    await act(async () => {
      const select = getElement<HTMLSelectElement>(selector);
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  function visualFixture(layout: MapDocument['layout'] = 'mindmap') {
    let doc = createMapRoot('map_visual', 'Peta Visual');
    const rootId = doc.nodes[0]!.id;
    doc = addChild(doc, rootId).document;
    const first = doc.nodes.at(-1)!.id;
    doc = renameNode(doc, first, 'Atas');
    doc = addSibling(doc, first, 'Keputusan anggaran dan persetujuan tim').document;
    const middle = doc.nodes.at(-1)!.id;
    doc = addSibling(doc, middle, 'Bawah').document;
    const last = doc.nodes.at(-1)!.id;
    doc = addChild(doc, middle).document;
    const leaf = doc.nodes.at(-1)!.id;
    doc = renameNode(doc, leaf, 'Rincian');
    return { document: layoutDocument(doc, layout), rootId, first, middle, last, leaf };
  }

  it.each([false, true])('reveals note search results locally without a document edit (readOnly=%s)', async (readOnly) => {
    const fixture = visualFixture();
    fixture.document.nodes.find((node) => node.id === fixture.middle)!.collapsed = true;
    fixture.document.nodes.find((node) => node.id === fixture.leaf)!.notes = 'Persetujuan anggaran final';
    const before = structuredClone(fixture.document);
    await mount(fixture.document, readOnly);
    expect(host.querySelector(`[data-node-id="${fixture.leaf}"]`)).toBeNull();
    await canvasKey('k', { ctrlKey: true });
    await typeInto(getElement<HTMLInputElement>('[role="combobox"]'), 'anggaran final');
    const result = getElement<HTMLButtonElement>('.command-node-result');
    expect(result.textContent).toContain('Catatan: Persetujuan anggaran final');
    await act(async () => result.click());
    expect(getElement(`[data-node-id="${fixture.leaf}"]`).classList.contains('selected')).toBe(true);
    expect(onDocumentChange).not.toHaveBeenCalled();
    expect(latestDocument).toEqual(before);
    await canvasKey('ArrowLeft');
    expect(host.querySelector('.node-group.selected')?.getAttribute('data-node-id')).toBe(fixture.middle);
    await canvasKey('ArrowRight');
    expect(host.querySelector('.node-group.selected')?.getAttribute('data-node-id')).toBe(fixture.leaf);
    expect(onDocumentChange).not.toHaveBeenCalled();
    if (!readOnly) {
      await canvasKey('F2');
      await typeInto(inlineInput(), 'Rincian diperbarui');
      await key(inlineInput(), 'Enter');
      expect(latestDocument.nodes.find((node) => node.id === fixture.middle)!.collapsed).toBe(true);
      expect(latestDocument.nodes.find((node) => node.id === fixture.leaf)!.label).toBe('Rincian diperbarui');
    }
  });

  it('downloads a visible label draft before blur without mutating the document', async () => {
    const download = vi.fn();
    await mount(undefined, false, { localPersistenceError: 'Draft belum tersimpan di perangkat.', onDownloadDraft: download });
    await canvasKey('F2');
    await typeInto(inlineInput(), 'Tulisan belum di-Enter');
    const button = [...host.querySelectorAll<HTMLButtonElement>('.local-persistence-notice button')].find((item) => item.textContent?.includes('Unduh draft'))!;
    await act(async () => button.click());
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]![0].nodes[0].label).toBe('Tulisan belum di-Enter');
    expect(latestDocument.nodes[0]!.label).toBe('Peta Uji');
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('downloads an uncommitted notes draft while preserving the canonical document', async () => {
    const download = vi.fn();
    await mount(undefined, false, { localPersistenceError: 'Draft belum tersimpan di perangkat.', onDownloadDraft: download });
    await openPropertyTab('notes');
    const notes = getElement<HTMLTextAreaElement>('.form-textarea');
    await act(async () => notes.focus());
    await typeInto(notes, 'Catatan belum di-blur');
    const button = [...host.querySelectorAll<HTMLButtonElement>('.local-persistence-notice button')].find((item) => item.textContent?.includes('Unduh draft'))!;
    await act(async () => button.click());
    expect(download.mock.calls[0]![0].nodes[0].notes).toBe('Catatan belum di-blur');
    expect(latestDocument.nodes[0]!.notes).not.toBe('Catatan belum di-blur');
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  async function selectNode(id: string, shiftKey = false) {
    await act(async () => getElement(`[data-node-id="${id}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0, shiftKey })));
  }

  function observePanelGeometry() {
    let panelWidth = 320;
    const observers: Observer[] = [];
    class Observer {
      readonly observed = new Set<Element>();
      readonly disconnect = vi.fn();
      constructor(readonly callback: ResizeObserverCallback) { observers.push(this); }
      observe(element: Element) { this.observed.add(element); }
      unobserve(element: Element) { this.observed.delete(element); }
      notify() { this.callback([], this as unknown as ResizeObserver); }
    }
    vi.stubGlobal('ResizeObserver', Observer);
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ display: 'block', visibility: 'visible', opacity: '1' } as CSSStyleDeclaration);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    const rect = (left: number, top: number, width: number, height: number) => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('canvas-viewport')) return rect(0, 0, 1000, 700);
      if (this.classList.contains('property-panel')) return rect(1000 - panelWidth, 0, panelWidth, 700);
      if (this.classList.contains('editor-canvas-dock')) return rect(300, 620, 400, 60);
      if (this.classList.contains('canvas-floating-right')) return rect(840, 10, 150, 44);
      return rect(0, 0, 0, 0);
    });
    const panelObservers = () => observers.filter((observer) => observer.observed.has(getElement('#node-properties-panel')));
    return { panelObservers, resize: (width: number) => { panelWidth = width; } };
  }

  it('keeps the open-panel observer and viewport stable while selecting an unselected node for double-click', async () => {
    const geometry = observePanelGeometry();
    const fixture = visualFixture();
    await mount(fixture.document);
    await openPropertyTab('style');
    const observer = geometry.panelObservers()[0]!;
    await act(async () => observer.notify());
    for (let index = 0; index < 4; index++) await flushFrames();
    const viewport = getElement('.canvas-svg').getAttribute('viewBox');
    const node = getElement(`[data-node-id="${fixture.middle}"]`);
    await pointer(node, 'pointerdown');
    await pointer(node, 'pointerup');
    expect(geometry.panelObservers()).toHaveLength(1);
    expect(observer.disconnect).not.toHaveBeenCalled();
    await act(async () => observer.notify());
    for (let index = 0; index < 4; index++) await flushFrames();
    expect(getElement('.canvas-svg').getAttribute('viewBox')).toBe(viewport);
    await doubleClick(node);
    expect(inlineInput().value).toBe('Keputusan anggaran dan persetujuan tim');
    expect(document.activeElement).toBe(inlineInput());
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('uses the latest selected node when the open property panel actually resizes', async () => {
    const geometry = observePanelGeometry();
    const fixture = visualFixture();
    await mount(fixture.document);
    await openPropertyTab('style');
    const observer = geometry.panelObservers()[0]!;
    await act(async () => observer.notify());
    for (let index = 0; index < 4; index++) await flushFrames();
    const node = getElement(`[data-node-id="${fixture.middle}"]`);
    await pointer(node, 'pointerdown');
    await pointer(node, 'pointerup');
    geometry.resize(400);
    await act(async () => observer.notify());
    for (let index = 0; index < 4; index++) await flushFrames();
    const [viewX, viewY, viewWidth, viewHeight] = getElement('.canvas-svg').getAttribute('viewBox')!.split(' ').map(Number);
    const selected = latestDocument.nodes.find((item) => item.id === fixture.middle)!;
    const scale = Math.min(1000 / viewWidth!, 700 / viewHeight!);
    expect((selected.x - viewX!) * scale).toBeCloseTo((1000 - 400 - 12) / 2, 4);
    expect((selected.y - viewY!) * scale).toBeCloseTo((620 - 12) / 2, 4);
    expect(host.querySelector('.node-group.selected')?.getAttribute('data-node-id')).toBe(fixture.middle);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('cancels an older observer frame when a user starts clicking a node', async () => {
    const geometry = observePanelGeometry();
    const fixture = visualFixture();
    await mount(fixture.document);
    await openPropertyTab('style');
    await flushFrames();
    const viewport = getElement('.canvas-svg').getAttribute('viewBox');
    await act(async () => geometry.panelObservers()[0]!.notify());
    const node = getElement(`[data-node-id="${fixture.middle}"]`);
    await pointer(node, 'pointerdown');
    await pointer(node, 'pointerup');
    for (let index = 0; index < 4; index++) await flushFrames();
    expect(getElement('.canvas-svg').getAttribute('viewBox')).toBe(viewport);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  async function openTemplates() {
    await act(async () => getElement<HTMLButtonElement>('.template-gallery-trigger').click());
    expect(getElement('#property-tab-templates').getAttribute('aria-selected')).toBe('true');
  }

  async function previewRecipe(id: string) {
    await act(async () => getElement<HTMLButtonElement>(`.peta-visual-recipe-choice[data-visual-recipe="${id}"]`).click());
  }

  it.each(VISUAL_RECIPES)('previews and applies $label node-and-line design as one transaction without changing colors or content', async (recipe) => {
    const fixture = visualFixture();
    fixture.document.nodes[1]!.notes = 'Isi penting';
    await mount(fixture.document);
    await openTemplates();
    expect(host.querySelectorAll('.peta-visual-recipe-choice')).toHaveLength(10);
    await previewRecipe(recipe.id);
    expect(onDocumentChange).not.toHaveBeenCalled();
    expect(latestDocument).toEqual(fixture.document);
    const rootShape = getElement(`[data-node-id="${fixture.rootId}"] .node-rect`);
    expect(rootShape.getAttribute('data-node-shape')).toBe(recipe.styles.root.shape);
    const line = getElement<SVGPathElement>(`[data-edge-target="${fixture.first}"] .mindmap-edge-line`);
    expect(line.getAttribute('stroke-width')).toBe(String(recipe.lines.branch.width));
    expect(line.getAttribute('stroke-dasharray')).toBe(hierarchyLineDasharray(recipe.lines.branch) ?? null);
    await act(async () => buttonWithText('Terapkan template').click());
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
    expect(latestDocument.theme).toBe(fixture.document.theme);
    for (const before of fixture.document.nodes) {
      const after = latestDocument.nodes.find((node) => node.id === before.id)!;
      expect(after).toMatchObject({ label: before.label, parentId: before.parentId, order: before.order, style: { color: before.style.color, textColor: before.style.textColor } });
      expect(after.notes).toBe(before.notes);
    }
    expect(latestDocument.editorPreferences?.visualRecipe).toBe(recipe.id);
    expect(getElement(`.peta-visual-recipe-choice[data-visual-recipe="${recipe.id}"]`).getAttribute('aria-checked')).toBe('true');
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(fixture.document);
    await canvasKey('z', { ctrlKey: true, shiftKey: true });
    expect(latestDocument.editorPreferences?.visualRecipe).toBe(recipe.id);
  });

  it('cancels a recipe preview without saving or adding history and guards canvas mutation', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await openTemplates();
    await previewRecipe('decision');
    await canvasKey('Tab');
    await doubleClick(getElement(`[data-node-id="${fixture.rootId}"]`));
    expect(host.querySelector('.node-inline-input')).toBeNull();
    expect(latestDocument).toEqual(fixture.document);
    expect(getElement<HTMLButtonElement>('button[aria-label="Urungkan tindakan"]').disabled).toBe(true);
    await act(async () => buttonWithText('Batal template').click());
    expect(onDocumentChange).not.toHaveBeenCalled();
    expect(getElement(`[data-node-id="${fixture.rootId}"] .node-rect`).getAttribute('data-node-shape')).toBe(fixture.document.nodes[0]!.style.shape);
    expect(host.querySelector('.recipe-preview-actions')).toBeNull();
  });

  it.each(['selection', 'branch', 'map'] as const)('limits the template to explicit %s scope and preserves manual coordinates', async (scope) => {
    const fixture = visualFixture();
    const manual = fixture.document.nodes.find((node) => node.id === fixture.middle)!;
    manual.manual = true;
    manual.x = 522;
    manual.y = -199;
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openTemplates();
    await selectValue('#visual-recipe-scope', scope);
    await previewRecipe('decision');
    await act(async () => buttonWithText('Terapkan template').click());
    const expected = scope === 'selection' ? [fixture.middle] : scope === 'branch' ? [fixture.middle, fixture.leaf] : latestDocument.nodes.map((node) => node.id);
    expect(latestDocument.nodes.filter((node) => node.visualRecipe === 'decision').map((node) => node.id).sort()).toEqual(expected.sort());
    expect(latestDocument.nodes.find((node) => node.id === fixture.middle)).toMatchObject({ x: 522, y: -199, manual: true });
    if (scope !== 'map') expect(latestDocument.editorPreferences?.visualRecipe).toBeUndefined();
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
  });

  it('keeps theme and template previews exclusive and clears recipe preview on map replacement', async () => {
    await mount();
    await openPropertyTab('map');
    await act(async () => getElement<HTMLButtonElement>('[data-theme="paper"]').click());
    await openTemplates();
    await previewRecipe('decision');
    expect(host.querySelector('.editor-shell.map-theme-paper')).toBeNull();
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Terapkan tema')).toBe(false);
    await act(async () => getElement<HTMLButtonElement>('#property-tab-map').click());
    await act(async () => getElement<HTMLButtonElement>('[data-theme="ocean"]').click());
    expect(host.querySelector('.recipe-preview-actions')).toBeNull();
    expect(onDocumentChange).not.toHaveBeenCalled();
    await openTemplates();
    await previewRecipe('orbit');
    await act(async () => replaceDocument(createMapRoot('map_replacement', 'Peta lain')));
    expect(host.querySelector('.recipe-preview-actions')).toBeNull();
    expect(latestDocument.theme).toBe('minimal');
  });

  it('gives a newly created child the applied branch recipe', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openTemplates();
    await selectValue('#visual-recipe-scope', 'branch');
    await previewRecipe('decision');
    await act(async () => buttonWithText('Terapkan template').click());
    await canvasKey('Tab');
    const created = latestDocument.nodes.at(-1)!;
    expect(created.parentId).toBe(fixture.middle);
    expect(created.visualRecipe).toBe('decision');
    expect(created.style.shape).toBe('rounded');
    expect(created.hierarchyLine).toMatchObject({ path: 'straight', arrow: true });
    expect(document.activeElement).toBe(inlineInput());
  });

  it.each(['curved', 'straight', 'elbow', 'rounded'] as const)('edits the incoming hierarchy path to %s using shared renderer geometry', async (path) => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await selectValue('#hierarchy-line-path', path);
    const node = latestDocument.nodes.find((item) => item.id === fixture.middle)!;
    const parent = latestDocument.nodes.find((item) => item.id === node.parentId)!;
    const expected = resolveHierarchyConnectorGeometry(parent, node, latestDocument.layout, resolveHierarchyLineStyle(latestDocument, node));
    expect(getElement(`[data-edge-target="${node.id}"] .mindmap-edge-line`).getAttribute('d')).toBe(expected.path);
    expect(node.hierarchyLine?.path).toBe(path);
    expect(latestDocument.nodes.find((item) => item.id === fixture.first)?.hierarchyLine).toBeUndefined();
    expect(latestDocument.connectors).toEqual(fixture.document.connectors);
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(fixture.document);
  });

  it('shows mixed incoming line settings and applies pattern, width, and arrows to selected nodes only', async () => {
    const fixture = visualFixture();
    fixture.document.nodes.find((node) => node.id === fixture.first)!.hierarchyLine = { path: 'straight', pattern: 'dotted', width: 1, arrow: true };
    await mount(fixture.document);
    await selectNode(fixture.first);
    await selectNode(fixture.middle, true);
    await openPropertyTab('style');
    for (const id of ['path', 'pattern', 'width', 'arrow']) expect(getElement<HTMLSelectElement>(`#hierarchy-line-${id}`).value).toBe('mixed');
    await selectValue('#hierarchy-line-pattern', 'dashed');
    await selectValue('#hierarchy-line-width', '4');
    await selectValue('#hierarchy-line-arrow', 'yes');
    for (const id of [fixture.first, fixture.middle]) {
      expect(latestDocument.nodes.find((node) => node.id === id)?.hierarchyLine).toMatchObject({ pattern: 'dashed', width: 4, arrow: true });
      const line = getElement<SVGPathElement>(`[data-edge-target="${id}"] .mindmap-edge-line`);
      expect(line.style.strokeWidth).toBe('4');
      expect(line.getAttribute('stroke-dasharray')).not.toBeNull();
      expect(line.getAttribute('marker-end')).toBe('url(#peta-hierarchy-arrow)');
    }
    expect(host.querySelectorAll('[data-node-id].selected')).toHaveLength(2);
    expect(latestDocument.nodes.find((node) => node.id === fixture.last)?.hierarchyLine).toBeUndefined();
  });

  it('explains the root has no incoming line and disables editing lines and recipes in readonly maps', async () => {
    const fixture = visualFixture();
    await mount(fixture.document, true);
    await openPropertyTab('style');
    expect(getElement<HTMLFieldSetElement>('.hierarchy-line-settings').disabled).toBe(true);
    expect(host.textContent).toContain('Node utama tidak memiliki garis ke induk');
    await openTemplates();
    expect([...host.querySelectorAll<HTMLButtonElement>('.peta-visual-recipe-choice')].every((button) => button.disabled)).toBe(true);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('shows an applied recipe as custom after manually changing its design and displays recipe fractional widths', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await openTemplates();
    await previewRecipe('technical');
    await act(async () => buttonWithText('Terapkan template').click());
    expect(getElement('.peta-visual-recipe-choice[data-visual-recipe="technical"]').getAttribute('aria-checked')).toBe('true');
    await selectNode(fixture.middle);
    await act(async () => getElement<HTMLButtonElement>('#property-tab-style').click());
    expect(getElement<HTMLSelectElement>('#hierarchy-line-width').value).toBe('2.5');
    await selectValue('#hierarchy-line-width', '4');
    await act(async () => getElement<HTMLButtonElement>('#property-tab-templates').click());
    expect([...host.querySelectorAll('.peta-visual-recipe-choice')].every((item) => item.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(host.textContent).toContain('Desain saat ini: Kustom.');
  });

  it.each(['editorial', 'signal', 'flow', 'capsule'])('identifies the applied %s recipe on a blank map only while its actual root design matches', async (recipeId) => {
    await mount();
    await openTemplates();
    await previewRecipe(recipeId);
    await act(async () => buttonWithText('Terapkan template').click());
    expect(getElement(`.peta-visual-recipe-choice[data-visual-recipe="${recipeId}"]`).getAttribute('aria-checked')).toBe('true');
    await act(async () => getElement<HTMLButtonElement>('#property-tab-style').click());
    await act(async () => buttonWithText('20px').click());
    await act(async () => getElement<HTMLButtonElement>('#property-tab-templates').click());
    expect(latestDocument.nodes[0]?.visualRecipe).toBe(recipeId);
    expect(getElement(`.peta-visual-recipe-choice[data-visual-recipe="${recipeId}"]`).getAttribute('aria-checked')).toBe('false');
    expect(host.textContent).toContain('Desain saat ini: Kustom.');
  });

  it('cancels a staged recipe on Undo without leaking it into the restored document', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await openTemplates();
    await previewRecipe('decision');
    await act(async () => buttonWithText('Terapkan template').click());
    await previewRecipe('orbit');
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(fixture.document);
    expect(host.querySelector('.recipe-preview-actions')).toBeNull();
    expect([...host.querySelectorAll('.peta-visual-recipe-choice')].every((button) => button.getAttribute('aria-checked') === 'false')).toBe(true);
  });

  it('resets an explicit branch to theme styles and stops its future child recipe inheritance', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await openTemplates();
    await previewRecipe('decision');
    await act(async () => buttonWithText('Terapkan template').click());
    await selectNode(fixture.middle);
    await act(async () => getElement<HTMLButtonElement>('#property-tab-style').click());
    await selectValue('#node-style-scope', 'branch');
    await act(async () => buttonWithText('Reset gaya ke tema').click());
    expect(latestDocument.nodes.find((node) => node.id === fixture.middle)?.visualRecipe).toBeNull();
    expect(latestDocument.nodes.find((node) => node.id === fixture.middle)?.hierarchyLine).toBeUndefined();
    expect(latestDocument.editorPreferences?.visualRecipe).toBe('decision');
    await canvasKey('Tab');
    const created = latestDocument.nodes.at(-1)!;
    expect(created.parentId).toBe(fixture.middle);
    expect(created.visualRecipe).toBeNull();
    expect(created.hierarchyLine).toBeUndefined();
  });

  it('shows mixed values without activating the last selected node style', async () => {
    const fixture = visualFixture();
    const first = fixture.document.nodes.find((node) => node.id === fixture.first)!;
    const middle = fixture.document.nodes.find((node) => node.id === fixture.middle)!;
    first.style.color = '#ffd166';
    middle.style.color = '#c084fc';
    middle.style.fontSize = 24;
    await mount(fixture.document);
    await selectNode(first.id);
    await selectNode(middle.id, true);
    await openPropertyTab('style');
    expect(host.querySelectorAll('.mixed-value').length).toBeGreaterThanOrEqual(2);
    expect(host.querySelector('.color-swatch.active')).toBeNull();
    expect(getElement('button[aria-label="Warna Lavender"]').getAttribute('aria-pressed')).toBe('false');
    await act(async () => getElement<HTMLButtonElement>('button[aria-label="Warna Teal"]').click());
    expect(latestDocument.nodes.filter((node) => [first.id, middle.id].includes(node.id)).every((node) => node.style.color === '#00b8a9')).toBe(true);
    expect(host.querySelectorAll('[data-node-id].selected')).toHaveLength(2);
  });

  it('names all canonical colors and shows the current automatic color with a check', async () => {
    const fixture = visualFixture();
    fixture.document.nodes.find((node) => node.id === fixture.first)!.style.color = '#8AA1F1';
    await mount(fixture.document);
    await selectNode(fixture.first);
    await openPropertyTab('style');
    expect(host.querySelectorAll('[data-node-color-id]')).toHaveLength(11);
    for (const swatch of NODE_COLOR_SWATCHES) {
      expect(getElement(`[data-node-color-id="${swatch.id}"]`).textContent).toContain(swatch.label);
    }
    expect(getElement('[data-color-current]').textContent).toContain('Indigo (#8aa1f1)');
    expect(getElement('[data-node-color-id="indigo"]').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelectorAll('.color-swatch-check')).toHaveLength(1);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('reports custom and mixed colors without advertising an unrelated active swatch', async () => {
    const fixture = visualFixture();
    fixture.document.nodes.find((node) => node.id === fixture.first)!.style.color = '#123456';
    await mount(fixture.document);
    await selectNode(fixture.first);
    await openPropertyTab('style');
    expect(getElement('[data-color-current]').textContent).toBe('Warna kustom: #123456');
    expect(host.querySelector('.color-swatch.active')).toBeNull();
    await selectNode(fixture.middle, true);
    expect(getElement('[data-color-current]').textContent).toContain('Campuran');
    expect(host.querySelector('.color-swatch.active')).toBeNull();
  });

  it('keeps an explicit color scope across style saves but resets it when the selected ID set changes', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.first);
    await openPropertyTab('style');
    await selectValue('#node-style-scope', 'map');
    await act(async () => getElement<HTMLButtonElement>('[aria-label="Warna Teal"]').click());
    expect(getElement<HTMLSelectElement>('#node-style-scope').value).toBe('map');
    await selectNode(fixture.middle);
    expect(getElement<HTMLSelectElement>('#node-style-scope').value).toBe('selection');
    await act(async () => getElement<HTMLButtonElement>('[aria-label="Warna Ruby"]').click());
    expect(latestDocument.nodes.filter((node) => node.style.color === '#ef4444').map((node) => node.id)).toEqual([fixture.middle]);
    await selectValue('#node-style-scope', 'branch');
    await act(async () => getElement<HTMLButtonElement>('[aria-label="Warna Gold"]').click());
    expect(getElement<HTMLSelectElement>('#node-style-scope').value).toBe('branch');
    await selectNode(fixture.leaf, true);
    expect(getElement<HTMLSelectElement>('#node-style-scope').value).toBe('selection');
  });

  it('highlights a node in one undo step while preserving its shape, template, size and lines', async () => {
    const fixture = visualFixture();
    const node = fixture.document.nodes.find((item) => item.id === fixture.middle)!;
    Object.assign(node.style, { shape: 'diamond', fontSize: 24, preset: 'outline' });
    node.visualRecipe = 'decision';
    node.hierarchyLine = { path: 'straight', pattern: 'dotted', width: 4, arrow: true };
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await act(async () => buttonWithText('Tonjolkan node').click());
    const after = latestDocument.nodes.find((item) => item.id === fixture.middle)!;
    expect(after).toMatchObject({ style: { color: '#ffd166', textColor: '#071014', preset: 'solid', shape: 'diamond', fontSize: 24, width: node.style.width, minHeight: node.style.minHeight }, visualRecipe: node.visualRecipe, hierarchyLine: node.hierarchyLine });
    expect(latestDocument.nodes.filter((item) => item.id !== node.id)).toEqual(fixture.document.nodes.filter((item) => item.id !== node.id));
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(fixture.document);
  });

  it('resets only scoped colors to the theme without removing templates, lines or inheritance', async () => {
    const fixture = visualFixture();
    const node = fixture.document.nodes.find((item) => item.id === fixture.middle)!;
    Object.assign(node.style, { color: '#ef4444', textColor: '#ffffff', shape: 'hexagon', preset: 'soft', fontSize: 24 });
    node.visualRecipe = 'decision';
    node.inheritChildColor = true;
    node.hierarchyLine = { path: 'straight', pattern: 'dotted', width: 4, arrow: true };
    await mount(fixture.document);
    await selectNode(node.id);
    await openPropertyTab('style');
    await act(async () => buttonWithText('Reset warna saja').click());
    const after = latestDocument.nodes.find((item) => item.id === node.id)!;
    const defaults = resolveThemeNodeStyle(fixture.document.theme, 'branch');
    expect(after).toEqual({ ...node, style: { ...node.style, color: defaults.color, textColor: defaults.textColor } });
    expect(latestDocument.nodes.filter((item) => item.id !== node.id)).toEqual(fixture.document.nodes.filter((item) => item.id !== node.id));
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(fixture.document);
  });

  it('shows mixed child-color settings and enables inheritance without recoloring existing descendants', async () => {
    const fixture = visualFixture();
    fixture.document.nodes.find((node) => node.id === fixture.middle)!.inheritChildColor = true;
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await selectValue('#node-style-scope', 'branch');
    const checkbox = getElement<HTMLInputElement>('.node-color-inheritance input');
    expect(checkbox.indeterminate).toBe(true);
    expect(checkbox.getAttribute('aria-checked')).toBe('mixed');
    await act(async () => checkbox.click());
    expect(checkbox.indeterminate).toBe(false);
    expect(latestDocument.nodes.filter((node) => [fixture.middle, fixture.leaf].includes(node.id)).every((node) => node.inheritChildColor)).toBe(true);
    expect(latestDocument.nodes.map((node) => node.style.color)).toEqual(fixture.document.nodes.map((node) => node.style.color));
    expect(getElement<HTMLSelectElement>('#node-style-scope').value).toBe('branch');
    await canvasKey('Tab');
    const created = latestDocument.nodes.at(-1)!;
    const parent = latestDocument.nodes.find((node) => node.id === fixture.middle)!;
    expect(created).toMatchObject({ parentId: fixture.middle, inheritChildColor: true, style: { color: parent.style.color, textColor: parent.style.textColor } });
  });

  it.each((['light', 'dark'] as const).flatMap((mode) => (['solid', 'outline', 'soft', 'text'] as const).map((preset) => ({ colorMode: mode, preset }))))('keeps branch focus local, pinned and readable in $colorMode/$preset while outside selection stays colored', async ({ colorMode, preset }) => {
    document.documentElement.dataset.colorMode = colorMode;
    const fixture = visualFixture();
    const outside = fixture.document.nodes.find((node) => node.id === fixture.first)!;
    outside.style.color = '#ef4444';
    outside.style.preset = preset;
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    const outsideBefore = getElement(`[data-node-id="${outside.id}"] .node-rect`).getAttribute('fill');
    await act(async () => buttonWithText('Fokus cabang').click());
    expect(getElement('[data-branch-focus-status]').textContent).toContain('Keputusan anggaran');
    for (const id of [fixture.rootId, fixture.middle, fixture.leaf]) expect(getElement(`[data-node-id="${id}"]`).getAttribute('data-branch-focus')).toBe('focus');
    const context = getElement(`[data-node-id="${outside.id}"]`);
    expect(context.getAttribute('data-branch-focus')).toBe('context');
    const background = getElement(`[data-node-id="${outside.id}"] .node-rect`).getAttribute('fill')!;
    const foreground = getElement(`[data-node-id="${outside.id}"] > text`).getAttribute('fill')!;
    expect(contrastRatio(foreground, background === 'transparent' ? resolveMapVisualTokens(fixture.document.theme, colorMode).canvas : background)).toBeGreaterThanOrEqual(4.5);
    expect(getElement(`[data-edge-target="${outside.id}"]`).getAttribute('data-branch-focus')).toBe('context');
    expect(onDocumentChange).not.toHaveBeenCalled();
    await selectNode(outside.id);
    expect(context.getAttribute('data-branch-focus')).toBe('selection');
    expect(getElement(`[data-node-id="${outside.id}"] .node-rect`).getAttribute('fill')).toBe(outsideBefore);
    expect(getElement('[data-branch-focus-status]').textContent).toContain('Keputusan anggaran');
    expect(latestDocument).toEqual(fixture.document);
    await act(async () => getElement<HTMLButtonElement>('.branch-focus-status button').click());
    expect(host.querySelector('[data-branch-focus-status]')).toBeNull();
    expect(host.querySelector('[data-branch-focus]')).toBeNull();
    expect(onDocumentChange).not.toHaveBeenCalled();
    await act(async () => { document.documentElement.dataset.colorMode = 'dark'; });
  });

  it('allows local focus in a readonly editor while all color mutations stay disabled', async () => {
    const fixture = visualFixture();
    await mount(fixture.document, true);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    expect(getElement<HTMLButtonElement>('[aria-label="Warna Ruby"]').disabled).toBe(true);
    expect(buttonWithText('Tonjolkan node').disabled).toBe(true);
    expect(buttonWithText('Reset warna saja').disabled).toBe(true);
    expect(getElement<HTMLInputElement>('.node-color-inheritance input').disabled).toBe(true);
    await act(async () => buttonWithText('Fokus cabang').click());
    expect(host.querySelector('[data-branch-focus-status]')).not.toBeNull();
    expect(latestDocument).toEqual(fixture.document);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('colors a Text-preset label visibly and previews that same preset without changing its shape', async () => {
    const fixture = visualFixture();
    const node = fixture.document.nodes.find((item) => item.id === fixture.leaf)!;
    Object.assign(node.style, { preset: 'text', shape: 'rectangle', color: '#00b8a9' });
    await mount(fixture.document);
    await selectNode(node.id);
    await openPropertyTab('style');
    const label = () => getElement(`[data-node-id="${node.id}"] > text`);
    const before = label().getAttribute('fill');
    const ruby = getElement<HTMLButtonElement>('[aria-label="Warna Ruby"]');
    const previewColor = ruby.querySelector('text')!.getAttribute('fill');
    await act(async () => ruby.click());
    expect(label().getAttribute('fill')).toBe(previewColor);
    expect(label().getAttribute('fill')).not.toBe(before);
    expect(latestDocument.nodes.find((item) => item.id === node.id)!.style).toMatchObject({ preset: 'text', shape: 'rectangle', color: '#ef4444' });
  });

  it('allows double-click editing on an outside node without moving the pinned focus', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await act(async () => buttonWithText('Fokus cabang').click());
    await doubleClick(getElement(`[data-node-id="${fixture.first}"]`));
    expect(inlineInput().value).toBe('Atas');
    expect(getElement(`[data-node-id="${fixture.first}"]`).getAttribute('data-branch-focus')).toBe('selection');
    expect(getElement('[data-branch-focus-status]').textContent).toContain('Keputusan anggaran');
    await key(inlineInput(), 'Escape');
    expect(latestDocument).toEqual(fixture.document);
  });

  it('exports original colors while branch focus is active without saving or adding undo history', async () => {
    class ExportURL extends URL {
      static createObjectURL = vi.fn(() => 'blob:focus-test');
      static revokeObjectURL = vi.fn();
    }
    vi.stubGlobal('URL', ExportURL);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await act(async () => buttonWithText('Fokus cabang').click());
    await act(async () => getElement<HTMLButtonElement>('.compact-more-trigger').click());
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.compact-more-menu button')].find((button) => button.textContent?.trim() === 'SVG')!.click());
    expect(exportMocks.documentToSvg).toHaveBeenLastCalledWith(fixture.document, expect.any(Object));
    expect(onDocumentChange).not.toHaveBeenCalled();
    expect(getElement<HTMLButtonElement>('[aria-label="Urungkan"]').disabled).toBe(true);
  });

  it('keeps an exit inside the full mobile dialog when the focused canvas is inert', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({ matches: query.includes('max-width: 860px'), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await act(async () => buttonWithText('Fokus cabang').click());
    await act(async () => getElement<HTMLButtonElement>('[aria-label="Panel penuh"]').click());
    const panel = getElement('[role="dialog"][aria-label="Properti node"]');
    expect(canvas().hasAttribute('inert')).toBe(true);
    const exit = panel.querySelector<HTMLButtonElement>('.branch-focus-panel-exit')!;
    expect(exit.textContent).toBe('Keluar fokus cabang');
    await act(async () => exit.click());
    expect(host.querySelector('[data-branch-focus-status]')).toBeNull();
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it.each([true, false])('uses a full modal for a short landscape without reopening a closed panel (initialLandscape=%s)', async (initialLandscape) => {
    let shortLandscape = initialLandscape;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => query.includes('orientation: landscape') ? {
      get matches() { return shortLandscape; },
      addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
    } : { matches: query.includes('max-width: 860px'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    await mount(visualFixture().document);
    await openPropertyTab('style');
    if (!initialLandscape) {
      expect(getElement('#node-properties-panel').getAttribute('role')).toBe('complementary');
      await act(async () => { shortLandscape = true; [...listeners].forEach((listener) => listener()); });
    }
    expect(getElement('#node-properties-panel').getAttribute('role')).toBe('dialog');
    expect(getElement('#node-properties-panel').getAttribute('aria-modal')).toBe('true');
    expect(canvas().hasAttribute('inert')).toBe(true);
    await act(async () => getElement<HTMLButtonElement>('.panel-close-btn').click());
    await act(async () => { shortLandscape = false; [...listeners].forEach((listener) => listener()); shortLandscape = true; [...listeners].forEach((listener) => listener()); });
    expect(getElement('#node-properties-panel').getAttribute('aria-hidden')).toBe('true');
    expect(canvas().hasAttribute('inert')).toBe(false);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('clears a pinned branch focus after deletion or a document-map switch', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await act(async () => buttonWithText('Fokus cabang').click());
    await canvasKey('Delete');
    await act(async () => getElement<HTMLButtonElement>('[role="alertdialog"] .danger-btn').click());
    expect(host.querySelector('[data-branch-focus-status]')).toBeNull();
    await act(async () => buttonWithText('Fokus cabang').click());
    expect(host.querySelector('[data-branch-focus-status]')).not.toBeNull();
    await act(async () => replaceDocument(createMapRoot('map_focus_new', 'Peta baru')));
    expect(host.querySelector('[data-branch-focus-status]')).toBeNull();
    expect(host.querySelector('[data-branch-focus]')).toBeNull();
  });

  it.each(['selection', 'branch', 'map'] as const)('applies an independent visual preset only to explicit %s scope', async (scope) => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await selectValue('#node-style-scope', scope);
    await act(async () => buttonWithText('AaOutline').click());
    const expectedIds = scope === 'selection' ? [fixture.middle] : scope === 'branch' ? [fixture.middle, fixture.leaf] : latestDocument.nodes.map((node) => node.id);
    expect(latestDocument.nodes.filter((node) => node.style.preset === 'outline').map((node) => node.id).sort()).toEqual(expectedIds.sort());
    expect(latestDocument.nodes.map((node) => node.style.shape)).toEqual(fixture.document.nodes.map((node) => node.style.shape));
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(fixture.document);
  });

  it.each(['mindmap', 'org_chart', 'list'] as const)('reflows resized style geometry in %s as one Undo transaction', async (layout) => {
    const fixture = visualFixture(layout);
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await act(async () => buttonWithText('24px').click());
    const resized = latestDocument.nodes.find((node) => node.id === fixture.middle)!;
    const first = latestDocument.nodes.find((node) => node.id === fixture.first)!;
    const last = latestDocument.nodes.find((node) => node.id === fixture.last)!;
    const centerBounds = computeNodeRenderDimensions(resized);
    const firstBounds = computeNodeRenderDimensions(first);
    const lastBounds = computeNodeRenderDimensions(last);
    const vertical = layout !== 'org_chart';
    const centerExtent = vertical ? centerBounds.height : centerBounds.width;
    expect(Math.abs((vertical ? resized.y : resized.x) - (vertical ? first.y : first.x)) - (centerExtent + (vertical ? firstBounds.height : firstBounds.width)) / 2).toBeGreaterThanOrEqual(0);
    expect(Math.abs((vertical ? last.y : last.x) - (vertical ? resized.y : resized.x)) - (centerExtent + (vertical ? lastBounds.height : lastBounds.width)) / 2).toBeGreaterThanOrEqual(0);
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(fixture.document);
  });

  it('preserves manual positions and metadata during style reset', async () => {
    const fixture = visualFixture();
    const manual = fixture.document.nodes.find((node) => node.id === fixture.last)!;
    manual.manual = true;
    manual.x = 612;
    manual.y = 423;
    manual.notes = 'Tetap tersimpan';
    manual.style.color = '#ef4444';
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('style');
    await selectValue('#node-style-scope', 'map');
    await act(async () => buttonWithText('Reset gaya ke tema').click());
    expect(latestDocument.nodes.find((node) => node.id === manual.id)).toMatchObject({ x: 612, y: 423, manual: true, notes: 'Tetap tersimpan' });
    expect(latestDocument.nodes.map((node) => [node.id, node.parentId])).toEqual(fixture.document.nodes.map((node) => [node.id, node.parentId]));
  });

  it('previews nine themes without autosave, cancels without mutation, and applies with one Undo', async () => {
    const fixture = visualFixture();
    fixture.document.nodes[1]!.style.color = '#ef4444';
    await mount(fixture.document);
    await openPropertyTab('map');
    const radios = host.querySelectorAll<HTMLButtonElement>('.peta-theme-picker button[role="radio"]');
    expect(radios).toHaveLength(9);
    const paper = [...radios].find((button) => button.textContent?.includes('Paper'))!;
    await act(async () => paper.click());
    expect(host.querySelector('.editor-shell.map-theme-paper')).not.toBeNull();
    expect(onDocumentChange).not.toHaveBeenCalled();
    expect(latestDocument).toEqual(fixture.document);
    await act(async () => buttonWithText('Batal preview').click());
    expect(host.querySelector('.editor-shell.map-theme-minimal')).not.toBeNull();
    expect(onDocumentChange).not.toHaveBeenCalled();
    await act(async () => paper.click());
    await act(async () => buttonWithText('Terapkan tema').click());
    expect(latestDocument.theme).toBe('paper');
    expect(latestDocument.nodes.map((node) => node.style)).toEqual(fixture.document.nodes.map((node) => node.style));
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(fixture.document);
  });

  it('resets only the selected branch when applying an explicitly reset theme', async () => {
    const fixture = visualFixture();
    await mount(fixture.document);
    await selectNode(fixture.middle);
    await openPropertyTab('map');
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')].find((button) => button.textContent?.includes('Paper'))!.click());
    const checkbox = getElement<HTMLInputElement>('.theme-reset-option input');
    await act(async () => checkbox.click());
    await selectValue('#theme-style-scope', 'branch');
    expect(onDocumentChange).not.toHaveBeenCalled();
    await act(async () => buttonWithText('Terapkan tema').click());
    expect(latestDocument.nodes.find((node) => node.id === fixture.middle)?.style.preset).toBe('outline');
    expect(latestDocument.nodes.find((node) => node.id === fixture.leaf)?.style.preset).toBe('text');
    expect(latestDocument.nodes.find((node) => node.id === fixture.first)?.style).toEqual(fixture.document.nodes.find((node) => node.id === fixture.first)?.style);
  });

  it.each(['diamond', 'cloud', 'circle'] as const)('uses the shared safe text area for %s labels and inline editing', async (shape) => {
    const fixture = visualFixture();
    const node = fixture.document.nodes.find((item) => item.id === fixture.middle)!;
    node.style.shape = shape;
    node.style.fontSize = 24;
    await mount(fixture.document);
    const group = getElement<SVGGElement>(`[data-node-id="${node.id}"]`);
    const rendered = computeNodeRenderDimensions(node);
    const text = computeNodeTextLayout(node, { width: rendered.width, minHeight: rendered.baseHeight });
    expect(group.querySelector('text')?.getAttribute('font-size')).toBe(String(text.fontSize));
    expect(group.querySelector('text')?.getAttribute('dominant-baseline')).toBe('central');
    expect(group.querySelector('text')?.getAttribute('y')).toBe(String(text.firstBaseline));
    await doubleClick(group);
    const area = group.querySelector('foreignObject')!;
    const editing = computeNodeTextLayout(node, computeNodeDimensions(node.label, node.style.fontSize, shape));
    expect(area.getAttribute('x')).toBe(String(editing.contentBox.x));
    expect(area.getAttribute('width')).toBe(String(editing.contentBox.width));
    expect(latestDocument.nodes.find((item) => item.id === node.id)?.label).toBe(node.label);
  });

  it('selects, edits, and deletes a relation with Undo while preserving its nodes', async () => {
    const fixture = visualFixture();
    const initial = addConnector(fixture.document, fixture.first, fixture.last, 'Dukungan', '#57b8f4', false, true);
    await mount(initial);
    const connector = getElement<SVGGElement>('[data-connector-id]');
    await act(async () => connector.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(getElement('#connector-label').getAttribute('value')).toBe('Dukungan');
    await typeInto(getElement<HTMLInputElement>('#connector-label'), 'Persetujuan');
    await key(getElement('#connector-label'), 'Enter');
    expect(latestDocument.connectors[0]?.label).toBe('Persetujuan');
    await act(async () => getElement<HTMLInputElement>('.connector-options input').click());
    expect(latestDocument.connectors[0]?.dashed).toBe(true);
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.connector-properties button')].find((button) => button.textContent?.includes('Hapus relasi'))!.click());
    expect(latestDocument.connectors).toHaveLength(0);
    expect(latestDocument.nodes).toEqual(initial.nodes);
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument.connectors).toHaveLength(1);
    expect(latestDocument.connectors[0]?.label).toBe('Persetujuan');
  });

  it('blocks style, theme, and relation mutations for readonly documents', async () => {
    const fixture = visualFixture();
    await mount(addConnector(fixture.document, fixture.first, fixture.last, '', '#57b8f4', false, false), true);
    await openPropertyTab('style');
    expect([...host.querySelectorAll<HTMLButtonElement>('.node-preset-grid button,.node-shape-grid button')].every((button) => button.disabled)).toBe(true);
    await act(async () => getElement<HTMLButtonElement>('#property-tab-map').click());
    expect([...host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')].every((button) => button.disabled)).toBe(true);
    await act(async () => getElement('[data-connector-id]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(getElement<HTMLInputElement>('#connector-label').disabled).toBe(true);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('clears a selected relation when clicking the already selected node', async () => {
    const fixture = visualFixture();
    await mount(addConnector(fixture.document, fixture.first, fixture.last));
    await selectNode(fixture.first);
    await act(async () => getElement('[data-connector-id]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(host.textContent).toContain('Properti relasi');
    const node = getElement(`[data-node-id="${fixture.first}"]`);
    await pointer(node, 'pointerdown');
    await pointer(node, 'pointerup');
    expect(host.querySelector('.connector-properties')).toBeNull();
    expect(latestDocument.connectors).toHaveLength(1);
  });

  it('pans from a relation touch without opening its properties after movement', async () => {
    const fixture = visualFixture();
    await mount(addConnector(fixture.document, fixture.first, fixture.last));
    const connector = getElement('[data-connector-id]');
    const before = getElement('.canvas-svg').getAttribute('viewBox');
    await pointer(connector, 'pointerdown', { pointerType: 'touch' });
    await pointer(connector, 'pointermove', { pointerType: 'touch', clientX: 600, clientY: 410 });
    await pointer(connector, 'pointerup', { pointerType: 'touch', clientX: 600, clientY: 410 });
    await act(async () => connector.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(getElement('.canvas-svg').getAttribute('viewBox')).not.toBe(before);
    expect(host.querySelector('.connector-properties')).toBeNull();
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('does not suppress the next relation click after a canceled touch pan', async () => {
    const fixture = visualFixture();
    await mount(addConnector(fixture.document, fixture.first, fixture.last));
    const connector = getElement('[data-connector-id]');
    await pointer(connector, 'pointerdown', { pointerType: 'touch' });
    await pointer(connector, 'pointermove', { pointerType: 'touch', clientX: 600, clientY: 410 });
    await pointer(connector, 'pointercancel', { pointerType: 'touch' });
    await act(async () => connector.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(host.querySelector('.connector-properties')).not.toBeNull();
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('keeps the selected root between the top dock and medium mobile sheet when zoom controls move to the top', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({ matches: query === '(max-width: 860px)' || query === '(prefers-reduced-motion: reduce)', addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const rect = (left: number, top: number, width: number, height: number) => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(784);
    vi.mocked(SVGElement.prototype.getBoundingClientRect).mockReturnValue(rect(0, 60, 360, 784));
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ display: 'block', visibility: 'visible', opacity: '1' } as CSSStyleDeclaration);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('canvas-viewport')) return rect(0, 60, 360, 784);
      if (this.classList.contains('editor-canvas-dock')) return rect(8, 68, 344, 62);
      if (this.classList.contains('property-panel')) return rect(0, 405.125, 360, 438.875);
      if (this.classList.contains('canvas-floating-right')) return rect(155, 138, 197, 50);
      return rect(0, 0, 0, 0);
    });
    await mount();
    await flushFrames();
    await act(async () => getElement<HTMLButtonElement>('.mobile-node-actions button:last-child').click());
    for (let i = 0; i < 4; i++) await flushFrames();
    await act(async () => getElement<HTMLButtonElement>('#property-tab-style').click());
    for (let i = 0; i < 3; i++) await flushFrames();
    const [x, y, width, height] = getElement('.canvas-svg').getAttribute('viewBox')!.split(' ').map(Number);
    const node = latestDocument.nodes[0]!;
    const bounds = computeNodeRenderDimensions(node);
    const scale = Math.min(360 / width!, 784 / height!);
    const centerY = 60 + (node.y - y!) * scale;
    expect(centerY - bounds.height * scale / 2).toBeGreaterThan(130);
    expect(centerY + bounds.height * scale / 2).toBeLessThan(405.125);
    expect(x).toBeDefined();
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('cancels an uncommitted theme preview when traversing Undo', async () => {
    await mount();
    await openPropertyTab('style');
    await act(async () => buttonWithText('AaOutline').click());
    await act(async () => getElement<HTMLButtonElement>('#property-tab-map').click());
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')].find((button) => button.textContent?.includes('Paper'))!.click());
    expect(host.querySelector('.map-theme-paper')).not.toBeNull();
    await canvasKey('z', { ctrlKey: true });
    expect(host.querySelector('.editor-shell.map-theme-minimal')).not.toBeNull();
    expect(host.querySelector('.theme-preview-actions')).toBeNull();
    expect(latestDocument.nodes[0]?.style.preset).toBeUndefined();
  });

  it('updates the visible map palette when app color mode changes', async () => {
    const fixture = visualFixture();
    fixture.document.theme = 'paper';
    await mount(fixture.document);
    await act(async () => { document.documentElement.dataset.colorMode = 'light'; });
    expect(getElement<HTMLElement>('.editor-shell').style.getPropertyValue('--map-canvas-bg')).toBe(resolveMapVisualTokens('paper', 'light').canvas);
    await act(async () => { document.documentElement.dataset.colorMode = 'dark'; });
    expect(getElement<HTMLElement>('.editor-shell').style.getPropertyValue('--map-canvas-bg')).toBe(resolveMapVisualTokens('paper', 'dark').canvas);
  });

  it.each(['light', 'dark'] as const)('exports the committed document using the current %s palette during an unsaved preview', async (colorMode) => {
    document.documentElement.dataset.colorMode = colorMode;
    class ExportURL extends URL {
      static createObjectURL = vi.fn(() => 'blob:test');
      static revokeObjectURL = vi.fn();
    }
    vi.stubGlobal('URL', ExportURL);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const fixture = visualFixture();
    fixture.document.theme = 'ocean';
    await mount(fixture.document);
    await openPropertyTab('map');
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')].find((button) => button.textContent?.includes('Paper'))!.click());
    await act(async () => getElement<HTMLButtonElement>('.compact-more-trigger').click());
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.compact-more-menu button')].find((button) => button.textContent?.trim() === 'SVG')!.click());
    expect(exportMocks.documentToSvg).toHaveBeenLastCalledWith(fixture.document, expect.objectContaining({ colorMode }));
    expect(ExportURL.createObjectURL).toHaveBeenCalled();
    expect(onDocumentChange).not.toHaveBeenCalled();
    await act(async () => { document.documentElement.dataset.colorMode = 'dark'; });
  });

  it('opens PDF with a usable print reference and severs the opener before writing', async () => {
    let load: EventListener | undefined;
    const printWindow = {
      opener: window as Window | null,
      print: vi.fn(), focus: vi.fn(),
      addEventListener: vi.fn((event: string, listener: EventListener) => { if (event === 'load') load = listener; }),
      document: { write: vi.fn(() => expect(printWindow.opener).toBeNull()), close: vi.fn() },
    };
    vi.spyOn(window, 'open').mockReturnValue(printWindow as unknown as Window);
    await mount();
    await act(async () => getElement<HTMLButtonElement>('.compact-more-trigger').click());
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.compact-more-menu button')].find((button) => button.textContent?.trim() === 'PDF')!.click());
    expect(window.open).toHaveBeenCalledWith('about:blank', '_blank');
    expect(printWindow.document.write).toHaveBeenCalledWith(expect.stringContaining('<svg'));
    expect(printWindow.document.close).toHaveBeenCalled();
    expect(load).toBeDefined();
    load!(new Event('load'));
    expect(printWindow.print).toHaveBeenCalledTimes(1);
    expect(onShowToast).toHaveBeenCalledWith(expect.stringContaining('Dialog cetak PDF dibuka'));
  });

  it('keeps a new empty label focused and editable after double-clicking inside it', async () => {
    await mount();
    await canvasKey('Tab');
    const input = inlineInput();
    await doubleClick(input);
    expect(latestDocument.nodes).toHaveLength(2);
    expect(inlineInput()).toBe(input);
    expect(document.activeElement).toBe(input);
    await typeInto(input, 'Anak baru');
    await key(input, 'Tab');
    expect(latestDocument.nodes).toHaveLength(3);
    expect(latestDocument.nodes.some((node) => node.label === 'Anak baru')).toBe(true);
    expect(document.activeElement).toBe(inlineInput());
  });

  it('preserves a typed label draft through double-click and saves it on blur', async () => {
    await mount();
    await canvasKey('Tab');
    const input = inlineInput();
    await typeInto(input, 'Teks yang harus tetap ada');
    await doubleClick(input);
    expect(inlineInput().value).toBe('Teks yang harus tetap ada');
    expect(document.activeElement).toBe(input);
    await act(async () => input.blur());
    expect(latestDocument.nodes.find((node) => node.parentId !== null)?.label).toBe('Teks yang harus tetap ada');
    expect(host.querySelector('.node-inline-input')).toBeNull();
  });

  it('returns focus after ordinary Enter commit so the next Tab creates a child', async () => {
    await mount();
    await flushFrames();
    await canvasKey('F2');
    await typeInto(inlineInput(), 'Judul baru');
    await key(inlineInput(), 'Enter');
    await flushFrames();
    expect(latestDocument.nodes[0]?.label).toBe('Judul baru');
    expect(host.querySelector('.node-inline-input')).toBeNull();
    expect(document.activeElement).toBe(canvas());
    await key(document.activeElement!, 'Tab');
    expect(latestDocument.nodes).toHaveLength(2);
    expect(document.activeElement).toBe(inlineInput());
  });

  it('allows URL paste into a label without creating a node link', async () => {
    await mount();
    await canvasKey('F2');
    const before = structuredClone(latestDocument);
    const event = await paste(inlineInput(), 'https://example.com/reference');
    expect(event.defaultPrevented).toBe(false);
    expect(apiMocks.createNodeLink).not.toHaveBeenCalled();
    expect(latestDocument).toEqual(before);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('allows plain label paste after branch copy without duplicating the branch', async () => {
    const initial = createMapRoot('map_paste_text', 'Root');
    const child = addChild(initial, initial.nodes[0]!.id);
    await mount(renameNode(child.document, child.selectedId, 'Cabang'));
    await canvasKey('a', { ctrlKey: true });
    await canvasKey('c', { ctrlKey: true });
    await canvasKey('F2');
    const event = await paste(inlineInput(), 'Label dari clipboard');
    expect(event.defaultPrevented).toBe(false);
    expect(latestDocument.nodes).toHaveLength(2);
    expect(onDocumentChange).not.toHaveBeenCalled();
    expect(apiMocks.createNodeLink).not.toHaveBeenCalled();
  });

  it('continues creating a link when a URL is pasted on the canvas', async () => {
    await mount();
    const event = await paste(canvas(), 'https://example.com/reference');
    expect(event.defaultPrevented).toBe(true);
    expect(apiMocks.createNodeLink).toHaveBeenCalledWith(
      latestDocument.mapId,
      latestDocument.nodes[0]!.id,
      expect.objectContaining({ url: 'https://example.com/reference' }),
    );
  });

  it('continues pasting copied branches on the canvas', async () => {
    const initial = createMapRoot('map_paste_branch', 'Root');
    await mount(addChild(initial, initial.nodes[0]!.id).document);
    await canvasKey('a', { ctrlKey: true });
    await canvasKey('c', { ctrlKey: true });
    const values = new Map<string, string>();
    const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(copyEvent, 'clipboardData', { value: { getData: (type: string) => values.get(type) ?? '', setData: (type: string, value: string) => values.set(type, value) } });
    await act(async () => canvas().dispatchEvent(copyEvent));
    const event = await paste(canvas(), values.get('text/plain')!);
    expect(event.defaultPrevented).toBe(true);
    expect(latestDocument.nodes.length).toBeGreaterThan(2);
  });

  it.each([false, true])('ends a notes session on blur and shows subsequent document updates (dirty=%s)', async (dirty) => {
    const initial = createMapRoot('map_notes_blur', 'Root');
    initial.nodes[0]!.notes = 'Catatan awal';
    await mount(initial);
    await openPropertyTab('notes');
    const notes = getElement<HTMLTextAreaElement>('.form-textarea');
    await act(async () => notes.focus());
    if (dirty) await typeInto(notes, 'Catatan lokal');
    await act(async () => notes.blur());
    if (dirty) expect(latestDocument.nodes[0]?.notes).toBe('Catatan lokal');
    const external = structuredClone(latestDocument);
    external.nodes[0]!.notes = 'Catatan dari versi server';
    await act(async () => replaceDocument(external));
    expect(notes.value).toBe('Catatan dari versi server');
    await act(async () => notes.focus());
    await act(async () => notes.blur());
    expect(latestDocument.nodes[0]?.notes).toBe('Catatan dari versi server');
  });

  it('preserves active notes typing and rejects a stale commit when server notes change', async () => {
    const initial = createMapRoot('map_notes_conflict', 'Root');
    initial.nodes[0]!.notes = 'Catatan awal';
    await mount(initial);
    await openPropertyTab('notes');
    const notes = getElement<HTMLTextAreaElement>('.form-textarea');
    await act(async () => notes.focus());
    await typeInto(notes, 'Draf lokal belum disimpan');
    const external = structuredClone(latestDocument);
    external.nodes[0]!.notes = 'Pembaruan eksternal';
    await act(async () => replaceDocument(external));
    expect(notes.value).toBe('Draf lokal belum disimpan');
    await act(async () => notes.blur());
    expect(latestDocument.nodes[0]?.notes).toBe('Pembaruan eksternal');
    expect(onDocumentChange).not.toHaveBeenCalled();
    expect(notes.value).toBe('Draf lokal belum disimpan');
    expect(onShowToast).toHaveBeenCalledWith(expect.stringMatching(/catatan|berubah|draf/i), 'info');
    const latestButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Gunakan catatan terbaru');
    expect(latestButton).toBeDefined();
    await act(async () => latestButton!.click());
    expect(notes.value).toBe('Pembaruan eksternal');
    expect(latestDocument.nodes[0]?.notes).toBe('Pembaruan eksternal');
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('applies conflicting notes only after explicit choice and keeps other external changes', async () => {
    const initial = createMapRoot('map_notes_choose_draft', 'Root');
    initial.nodes[0]!.notes = 'Catatan awal';
    await mount(initial);
    await openPropertyTab('notes');
    const notes = getElement<HTMLTextAreaElement>('.form-textarea');
    await act(async () => notes.focus());
    await typeInto(notes, 'Draf yang dipilih pengguna');
    const external = structuredClone(latestDocument);
    external.title = 'Judul dari server';
    external.documentRevision = 3;
    external.nodes[0]!.notes = 'Catatan dari server';
    await act(async () => replaceDocument(external));
    await act(async () => notes.blur());
    expect(latestDocument.nodes[0]?.notes).toBe('Catatan dari server');
    expect(onDocumentChange).not.toHaveBeenCalled();
    const draftButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Gunakan draf saya');
    expect(draftButton).toBeDefined();
    await act(async () => draftButton!.click());
    expect(latestDocument.nodes[0]?.notes).toBe('Draf yang dipilih pengguna');
    expect(latestDocument.title).toBe('Judul dari server');
    expect(latestDocument.documentRevision).toBe(3);
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
  });

  it('retains unresolved notes drafts for multiple nodes and resolves only the chosen node', async () => {
    const initial = createMapRoot('map_multiple_conflicts', 'Root');
    const withChild = addChild(initial, initial.nodes[0]!.id).document;
    const [first, second] = withChild.nodes;
    first!.notes = 'Catatan awal A';
    second!.notes = 'Catatan awal B';
    await mount(withChild);
    await openPropertyTab('notes');
    const notes = getElement<HTMLTextAreaElement>('.form-textarea');
    async function selectNode(id: string) {
      await act(async () => getElement<SVGGElement>(`[data-node-id="${id}"]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })));
    }
    async function createConflict(id: string, draft: string, remote: string) {
      await selectNode(id);
      await act(async () => notes.focus());
      await typeInto(notes, draft);
      const external = structuredClone(latestDocument);
      external.nodes.find((node) => node.id === id)!.notes = remote;
      await act(async () => replaceDocument(external));
      await act(async () => notes.blur());
    }
    await createConflict(first!.id, 'Draf lokal A', 'Catatan server A');
    await createConflict(second!.id, 'Draf lokal B', 'Catatan server B');
    await selectNode(first!.id);
    expect(notes.value).toBe('Draf lokal A');
    await selectNode(second!.id);
    expect(notes.value).toBe('Draf lokal B');
    const draftButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Gunakan draf saya')!;
    await act(async () => draftButton.click());
    expect(latestDocument.nodes.find((node) => node.id === second!.id)?.notes).toBe('Draf lokal B');
    expect(latestDocument.nodes.find((node) => node.id === first!.id)?.notes).toBe('Catatan server A');
    await selectNode(first!.id);
    expect(notes.value).toBe('Draf lokal A');
    const latestButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Gunakan catatan terbaru')!;
    await act(async () => latestButton.click());
    expect(notes.value).toBe('Catatan server A');
    expect(latestDocument.nodes.find((node) => node.id === second!.id)?.notes).toBe('Draf lokal B');
  });

  it.each(['label', 'notes'] as const)('commits a long %s without creating an invalid save payload', async (field) => {
    const initial = createMapRoot('map_long_text', 'Root');
    const longText = 'Catatan perjalanan dan rencana usaha. '.repeat(20).trim();
    await mount(initial);
    let input: HTMLTextAreaElement;
    if (field === 'notes') {
      await openPropertyTab('notes');
      input = getElement<HTMLTextAreaElement>('.form-textarea');
      await act(async () => input.focus());
    } else {
      await canvasKey('F2');
      input = inlineInput();
    }
    expect(input.maxLength).toBe(DOCUMENT_LIMITS[field]);
    await typeInto(input, longText);
    await act(async () => input.blur());
    expect(latestDocument.nodes[0]?.[field]).toBe(longText);
    expect(normalizeMapDocument(latestDocument).nodes[0]?.[field]).toBe(longText);
  });

  it('keeps notes editing valid when an unrelated document field changes', async () => {
    const initial = createMapRoot('map_notes_unrelated', 'Root');
    initial.nodes[0]!.notes = 'Catatan awal';
    await mount(initial);
    await openPropertyTab('notes');
    const notes = getElement<HTMLTextAreaElement>('.form-textarea');
    await act(async () => notes.focus());
    await typeInto(notes, 'Draf tetap berlaku');
    const external = structuredClone(latestDocument);
    external.title = 'Judul dari server';
    await act(async () => replaceDocument(external));
    await act(async () => notes.blur());
    expect(latestDocument.title).toBe('Judul dari server');
    expect(latestDocument.nodes[0]?.notes).toBe('Draf tetap berlaku');
    expect(onShowToast).not.toHaveBeenCalled();
  });

  it('preserves conflict notes and Undo until loading the server document succeeds', async () => {
    let finishLoad: (succeeded: boolean) => void = () => undefined;
    const loadServer = vi.fn(() => new Promise<boolean>((resolve) => { finishLoad = resolve; }));
    const initial = createMapRoot('map_server_load', 'Root');
    initial.nodes[0]!.notes = 'Catatan awal';
    await mount(initial, false, { syncConflict: true, onLoadServerVersion: loadServer });
    await flushFrames();
    await canvasKey('F2');
    await typeInto(inlineInput(), 'Judul label lokal');
    await key(inlineInput(), 'Enter');
    await openPropertyTab('notes');
    const notes = getElement<HTMLTextAreaElement>('.form-textarea');
    await act(async () => notes.focus());
    await typeInto(notes, 'Draf konflik yang harus tetap aman');
    const external = structuredClone(latestDocument);
    external.nodes[0]!.notes = 'Catatan berubah di server';
    await act(async () => replaceDocument(external));
    await act(async () => notes.blur());
    const undo = getElement<HTMLButtonElement>('button[aria-label="Urungkan tindakan"]');
    expect(undo.disabled).toBe(false);
    const loadButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Muat versi server')!;
    await act(async () => loadButton.click());
    expect(loadServer).toHaveBeenCalledTimes(1);
    expect(notes.value).toBe('Draf konflik yang harus tetap aman');
    expect(undo.disabled).toBe(false);
    await act(async () => finishLoad(false));
    expect(notes.value).toBe('Draf konflik yang harus tetap aman');
    expect(latestDocument.nodes[0]?.notes).toBe('Catatan berubah di server');
    expect(undo.disabled).toBe(false);
    const loaded = structuredClone(latestDocument);
    loaded.nodes[0]!.notes = 'Versi server yang berhasil dimuat';
    loadServer.mockImplementationOnce(async () => {
      replaceDocument(loaded);
      return true;
    });
    await act(async () => loadButton.click());
    expect(notes.value).toBe('Versi server yang berhasil dimuat');
    expect(undo.disabled).toBe(true);
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Gunakan draf saya')).toBe(false);
  });

  it.each([
    { mode: 'peta', button: 0, space: true },
    { mode: 'peta', button: 1, space: false },
    { mode: 'coret', button: 0, space: true },
    { mode: 'coret', button: 1, space: false },
  ])('pans without mutating nodes or drawings in $mode (button=$button, Space=$space)', async ({ mode, button, space }) => {
    await mount();
    if (mode === 'coret') {
      const sketch = [...host.querySelectorAll<HTMLButtonElement>('.canvas-floating-left button')]
        .find((item) => item.textContent?.includes('Sketsa'))!;
      await act(async () => sketch.click());
    }
    if (space) await canvasKey(' ', { code: 'Space' });
    const svg = getElement<SVGSVGElement>('.canvas-svg');
    const target = mode === 'peta' ? getElement<SVGGElement>('[data-node-id]') : svg;
    const beforeDocument = structuredClone(latestDocument);
    const beforeViewport = svg.getAttribute('viewBox');
    await pointer(target, 'pointerdown', { button });
    await pointer(svg, 'pointermove', { button, clientX: 580, clientY: 390 });
    await pointer(svg, 'pointerup', { button, clientX: 580, clientY: 390 });
    expect(svg.getAttribute('viewBox')).not.toBe(beforeViewport);
    expect(latestDocument).toEqual(beforeDocument);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('does not move a node when a pointer click jitters below the drag threshold', async () => {
    await mount();
    const before = structuredClone(latestDocument);
    await pointer(getElement<SVGGElement>('[data-node-id]'), 'pointerdown');
    const svg = getElement<SVGSVGElement>('.canvas-svg');
    await pointer(svg, 'pointermove', { clientX: 503, clientY: 351 });
    await pointer(svg, 'pointerup', { clientX: 503, clientY: 351 });
    expect(latestDocument).toEqual(before);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('honors Space pan when pointerdown arrives before React flushes the keyboard state', async () => {
    await mount();
    await flushFrames();
    const svg = getElement<SVGSVGElement>('.canvas-svg');
    const node = getElement<SVGGElement>('[data-node-id]');
    const before = structuredClone(latestDocument);
    const beforeViewport = svg.getAttribute('viewBox');
    await act(async () => {
      canvas().focus();
      canvas().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      dispatchPointer(node, 'pointerdown');
    });
    await pointer(svg, 'pointermove', { clientX: 580, clientY: 390 });
    await pointer(svg, 'pointerup', { clientX: 580, clientY: 390 });
    expect(svg.getAttribute('viewBox')).not.toBe(beforeViewport);
    expect(latestDocument).toEqual(before);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('commits a normal node drag when pointer movement leaves the node bounds', async () => {
    await mount();
    const before = structuredClone(latestDocument.nodes[0]!);
    await pointer(getElement<SVGGElement>('[data-node-id]'), 'pointerdown');
    const svg = getElement<SVGSVGElement>('.canvas-svg');
    await pointer(svg, 'pointermove', { clientX: 1200, clientY: 800 });
    await pointer(svg, 'pointerup', { clientX: 1200, clientY: 800 });
    expect(latestDocument.nodes[0]?.x).not.toBe(before.x);
    expect(latestDocument.nodes[0]?.y).not.toBe(before.y);
    expect(latestDocument.nodes[0]?.manual).toBe(true);
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
  });

  it('keeps a single node touch on its target and pans with two fingers without changing the document', async () => {
    await mount();
    const svg = getElement<SVGSVGElement>('.canvas-svg');
    const svgCapture = vi.fn();
    Object.defineProperty(svg, 'setPointerCapture', { configurable: true, value: svgCapture });
    const before = structuredClone(latestDocument);
    const beforeViewport = svg.getAttribute('viewBox');
    await pointer(getElement<SVGGElement>('[data-node-id]'), 'pointerdown', { pointerType: 'touch', pointerId: 1 });
    expect(svgCapture).not.toHaveBeenCalled();
    await pointer(svg, 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 620 });
    expect(svgCapture).toHaveBeenCalledWith(1);
    expect(svgCapture).toHaveBeenCalledWith(2);
    await pointer(svg, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 700, clientY: 390 });
    await pointer(svg, 'pointerup', { pointerType: 'touch', pointerId: 2, clientX: 700, clientY: 390 });
    await pointer(svg, 'pointerup', { pointerType: 'touch', pointerId: 1 });
    expect(svg.getAttribute('viewBox')).not.toBe(beforeViewport);
    expect(latestDocument).toEqual(before);
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('preserves the selected nodes through color, shape, and font changes', async () => {
    const initial = createMapRoot('map_multiple_styles', 'Root');
    await mount(addChild(initial, initial.nodes[0]!.id).document);
    await canvasKey('a', { ctrlKey: true });
    const selected = [...host.querySelectorAll('.node-group.selected')].map((node) => node.getAttribute('data-node-id'));
    expect(selected).toHaveLength(2);
    await openPropertyTab('style');
    const swatch = getElement<HTMLButtonElement>('.color-swatch');
    await act(async () => swatch.click());
    expect([...host.querySelectorAll('.node-group.selected')].map((node) => node.getAttribute('data-node-id'))).toEqual(selected);
    expect(new Set(latestDocument.nodes.map((node) => node.style.color)).size).toBe(1);
    await act(async () => buttonWithText('Kotak').click());
    expect(latestDocument.nodes.every((node) => node.style.shape === 'rectangle')).toBe(true);
    expect(host.querySelectorAll('.node-group.selected')).toHaveLength(2);
    await act(async () => buttonWithText('24px').click());
    expect(latestDocument.nodes.every((node) => node.style.fontSize === 24)).toBe(true);
    expect([...host.querySelectorAll('.node-group.selected')].map((node) => node.getAttribute('data-node-id'))).toEqual(selected);
  });

  it('keeps initial focus inside the guide and blocks canvas shortcuts behind it', async () => {
    window.localStorage.removeItem('peta-editor-guide-seen');
    await mount();
    const guide = getElement<HTMLElement>('.editor-guide');
    await flushFrames();
    expect(guide.contains(document.activeElement)).toBe(true);
    expect(getElement<HTMLElement>('.editor-topbar').hasAttribute('inert')).toBe(true);
    expect(getElement<HTMLElement>('.editor-body').hasAttribute('inert')).toBe(true);
    await key(canvas(), 'Tab');
    expect(latestDocument.nodes).toHaveLength(1);
    expect(onDocumentChange).not.toHaveBeenCalled();
    const buttons = [...guide.querySelectorAll<HTMLButtonElement>('button')];
    await act(async () => buttons[0]!.focus());
    await key(buttons[0]!, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(buttons.at(-1));
    await key(buttons.at(-1)!, 'Tab');
    expect(document.activeElement).toBe(buttons[0]);
    await key(buttons[0]!, 'Escape');
    await flushFrames();
    expect(host.querySelector('.editor-guide')).toBeNull();
    expect(getElement<HTMLElement>('.editor-body').hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(canvas());
  });

  it('focuses and closes the first read-only image lightbox even without a guide preference', async () => {
    window.localStorage.removeItem('peta-editor-guide-seen');
    const initial = createMapRoot('map_viewer_image', 'Viewer');
    initial.nodes[0]!.attachments = [{
      id: 'ref_image', attachmentId: 'asset_image', kind: 'image', order: 0,
      originalName: 'photo.png', mimeType: 'image/png',
    }];
    await mount(initial, true);
    await flushFrames();
    await act(async () => canvas().focus());
    await act(async () => getElement<HTMLAnchorElement>('.node-media-item.image').click());
    const lightbox = getElement<HTMLElement>('.editor-lightbox');
    expect(host.querySelector('.editor-guide')).toBeNull();
    expect(lightbox.contains(document.activeElement)).toBe(true);
    expect(getElement<HTMLElement>('.editor-body').hasAttribute('inert')).toBe(true);
    await key(document.activeElement!, 'Escape');
    await flushFrames();
    expect(host.querySelector('.editor-lightbox')).toBeNull();
    expect(document.activeElement).toBe(canvas());
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('restores focus to the image launcher after closing its lightbox and flushing frames', async () => {
    const initial = createMapRoot('map_image_launcher', 'Viewer');
    initial.nodes[0]!.attachments = [{
      id: 'ref_launcher', attachmentId: 'asset_launcher', kind: 'image', order: 0,
      originalName: 'photo.png', mimeType: 'image/png',
    }];
    await mount(initial, true);
    await flushFrames();
    const launcher = getElement<HTMLAnchorElement>('.node-media-item.image');
    await act(async () => {
      launcher.focus();
      launcher.click();
    });
    const lightbox = getElement<HTMLElement>('.editor-lightbox');
    expect(lightbox.contains(document.activeElement)).toBe(true);
    await key(document.activeElement!, 'Escape');
    await flushFrames();
    expect(host.querySelector('.editor-lightbox')).toBeNull();
    expect(document.activeElement).toBe(launcher);
  });

  it('clears a removed inline edit after a same-map document replacement so shortcuts still work', async () => {
    await mount();
    await canvasKey('Tab');
    const replacement = createMapRoot(latestDocument.mapId, 'Versi dipulihkan');
    await act(async () => replaceDocument(replacement));
    expect(host.querySelector('.node-inline-input')).toBeNull();
    await canvasKey('Tab');
    expect(latestDocument.nodes).toHaveLength(2);
    expect(document.activeElement).toBe(inlineInput());
  });

  it('preserves active label typing during same-map autosave document updates', async () => {
    await mount();
    await canvasKey('F2');
    await typeInto(inlineInput(), 'Draf label lokal');
    const external = structuredClone(latestDocument);
    external.documentRevision = 2;
    external.nodes[0]!.notes = 'Catatan dari server';
    await act(async () => replaceDocument(external));
    expect(inlineInput().value).toBe('Draf label lokal');
    expect(document.activeElement).toBe(inlineInput());
    await key(inlineInput(), 'Enter');
    expect(latestDocument.nodes[0]?.label).toBe('Draf label lokal');
    expect(latestDocument.nodes[0]?.notes).toBe('Catatan dari server');
    expect(latestDocument.documentRevision).toBe(2);
  });

  it('clears the old inline edit when map identity changes and permits editing the new map', async () => {
    await mount();
    await canvasKey('Tab');
    await typeInto(inlineInput(), 'Draf peta lama');
    await act(async () => replaceDocument(createMapRoot('map_different', 'Peta lain')));
    expect(host.querySelector('.node-inline-input')).toBeNull();
    await canvasKey('Tab');
    expect(latestDocument.mapId).toBe('map_different');
    expect(latestDocument.nodes).toHaveLength(2);
    expect(document.activeElement).toBe(inlineInput());
  });

  it('resets Undo history when map identity changes instead of restoring another map', async () => {
    await mount();
    await canvasKey('Tab');
    await typeInto(inlineInput(), 'Cabang peta lama');
    await act(async () => inlineInput().blur());
    const nextMap = createMapRoot('map_new_history', 'Peta berikutnya');
    await act(async () => replaceDocument(nextMap));
    expect(getElement<HTMLButtonElement>('button[aria-label="Urungkan tindakan"]').disabled).toBe(true);
    await canvasKey('z', { ctrlKey: true });
    expect(latestDocument).toEqual(nextMap);
  });
});
