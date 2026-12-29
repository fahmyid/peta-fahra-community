// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Drawing, MapDocument, MapNode, NodeShape } from '@peta/document-schema';
import { computeNodeRenderDimensions, computeNodeTextLayout, resolveNodeConnectorGeometry, resolveMapVisualTokens, resolveNodeVisualStyle } from '@peta/document-schema';
import { documentToSvg, drawingToSvg, nodeShapeToSvg } from '@peta/drawing-engine';
import { Editor, EditorDrawingLayer, EditorNodeShape } from './Editor';
import { StoredDrawingMark, StoredNodeShape } from './StoredSvgRenderer';
import {
  ReadonlyMapCanvas,
  clampReadonlyZoom,
  READONLY_MIN_ZOOM,
  getReadonlyDocumentBounds,
  getReadonlyVisibleNodeIds,
} from './ReadonlyMapCanvas';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHAPES: NodeShape[] = ['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud'];

function node(overrides: Partial<MapNode>): MapNode {
  return {
    id: 'root', parentId: null, order: 0, label: 'Akar\nMultibaris', x: 0, y: 0,
    collapsed: false, manual: false,
    style: { color: '#00b8a9', textColor: '#071014', shape: 'rounded', fontSize: 16, width: 180, minHeight: 62 },
    ...overrides,
  };
}

function drawingsFixture(): Drawing[] {
  const base = { width: 90, height: 54, rotation: 0, color: '#ff9c67', opacity: 0.9 };
  return [
    { ...base, id: 'freehand', type: 'freehand', x: -260, y: 430, points: [{ x: -260, y: 430 }, { x: -190, y: 470 }] },
    { ...base, id: 'highlighter', type: 'highlighter', x: -120, y: 430, points: [{ x: -120, y: 430 }, { x: -40, y: 460 }] },
    { ...base, id: 'rectangle', type: 'rectangle', x: 20, y: 420, rotation: 15, fill: '#1b1113' },
    { ...base, id: 'diamond', type: 'diamond', x: 150, y: 420, rotation: 20 },
    { ...base, id: 'ellipse', type: 'ellipse', x: 280, y: 420 },
    { ...base, id: 'line', type: 'line', x: 410, y: 420 },
    { ...base, id: 'arrow', type: 'arrow', x: 540, y: 420 },
    { ...base, id: 'text', type: 'text', x: 670, y: 450, text: 'Keterangan gambar' },
    { ...base, id: 'image', type: 'image', x: 820, y: 410, width: 120, height: 80, attachmentId: 'floating-image' },
  ];
}

function parityDocument(): MapDocument {
  const nodes = SHAPES.map((shape, index) => node({
    id: index === 0 ? 'root' : `shape-${shape}`,
    parentId: index === 0 ? null : 'root',
    order: index,
    label: index === 0 ? 'Akar\nMultibaris' : `Node ${shape}`,
    x: index === 0 ? 0 : -540 + (index - 1) * 180,
    y: index === 0 ? 0 : index % 2 === 0 ? 250 : -250,
    collapsed: shape === 'cloud',
    style: { color: index === 0 ? '#00b8a9' : '#24546f', textColor: '#f8fafc', shape, fontSize: 16, width: 168, minHeight: 62 },
    ...(shape === 'rectangle' ? {
      notes: 'Catatan parity',
      attachments: [{ id: 'ref-1', attachmentId: 'asset-1', kind: 'file' as const, order: 0, originalName: 'Referensi.pdf' }],
    } : {}),
  }));
  nodes.push(node({ id: 'hidden-child', parentId: 'shape-cloud', order: 0, label: 'Disembunyikan collapse', x: 780, y: 360 }));
  return {
    schemaVersion: 1, mapId: 'map-parity', title: 'Peta Publik', layout: 'mindmap', theme: 'minimal', nodes,
    connectors: [{ id: 'free-connector', sourceId: 'shape-rectangle', targetId: 'shape-hexagon', label: 'relasi', color: '#57b8f4', dashed: true, arrow: true }],
    drawings: drawingsFixture(), updatedAt: '2026-09-01T00:00:00.000Z', documentRevision: 1,
  };
}

interface MountedCanvas { container: HTMLDivElement; root: Root }
const mounted: MountedCanvas[] = [];
let resizeCallback: ResizeObserverCallback | null = null;

function mountCanvas(element: ReactNode): MountedCanvas {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const result = { container, root };
  mounted.push(result);
  act(() => root.render(element));
  return result;
}

function emitResize(width: number, height: number): void {
  if (!resizeCallback) throw new Error('ResizeObserver was not connected');
  const callback = resizeCallback;
  act(() => callback([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver));
}

function viewBox(svg: SVGSVGElement): [number, number, number, number] {
  return svg.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number];
}

function viewCenter(svg: SVGSVGElement): { x: number; y: number } {
  const [x, y, width, height] = viewBox(svg);
  return { x: x + width / 2, y: y + height / 2 };
}

function button(container: Element, label: string): HTMLButtonElement {
  const result = [...container.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label || item.getAttribute('aria-label') === label);
  if (!result) throw new Error(`Missing button: ${label}`);
  return result;
}

function worldAtClient(svg: SVGSVGElement, clientX: number, clientY: number, rect: DOMRect): { x: number; y: number } {
  const [x, y, width, height] = viewBox(svg);
  return { x: x + ((clientX - rect.left) / rect.width) * width, y: y + ((clientY - rect.top) / rect.height) * height };
}

function pointerEvent(type: string, properties: {
  pointerId: number;
  clientX: number;
  clientY: number;
  pointerType?: string;
  button?: number;
}): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: properties.pointerId }, clientX: { value: properties.clientX }, clientY: { value: properties.clientY },
    pointerType: { value: properties.pointerType ?? 'touch' }, button: { value: properties.button ?? 0 },
  });
  return event;
}

function parseSvgMarkup(markup: string): SVGElement {
  const parsed = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`, 'image/svg+xml');
  const element = parsed.documentElement.firstElementChild;
  if (!(element instanceof SVGElement)) throw new Error('SVG contract did not produce an element');
  return element;
}

function canonicalSvg(element: Element): unknown {
  const attributes = [...element.attributes]
    .filter((attribute) => attribute.name !== 'data-render-surface')
    .map((attribute) => [attribute.name, attribute.value.replace(/url\(#.+?\)/g, 'url(#ARROW)')])
    .sort(([first], [second]) => first!.localeCompare(second!));
  return {
    tag: element.tagName.toLowerCase(),
    attributes,
    text: element.children.length === 0 ? element.textContent : '',
    children: [...element.children].map(canonicalSvg),
  };
}

const GEOMETRY_ATTRIBUTES = new Set(['x', 'y', 'width', 'height', 'rx', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'points', 'd']);

function canonicalShapeGeometry(element: Element): unknown {
  return {
    tag: element.tagName.toLowerCase(),
    attributes: [...element.attributes]
      .filter((attribute) => GEOMETRY_ATTRIBUTES.has(attribute.name))
      .map((attribute) => [attribute.name, attribute.value])
      .sort(([first], [second]) => first!.localeCompare(second!)),
    children: [...element.children].map(canonicalShapeGeometry),
  };
}

beforeEach(() => {
  resizeCallback = null;
  class TestResizeObserver {
    constructor(callback: ResizeObserverCallback) { resizeCallback = callback; }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', TestResizeObserver);
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
  Object.defineProperty(SVGSVGElement.prototype, 'setPointerCapture', { configurable: true, value: vi.fn() });
});

afterEach(() => {
  act(() => {
    for (const item of mounted) { item.root.unmount(); item.container.remove(); }
  });
  mounted.length = 0;
  vi.unstubAllGlobals();
});

describe('ReadonlyMapCanvas canonical helpers', () => {
  it('renders a floating image through the actual authenticated Editor attachment path', () => {
    const document = parityDocument();
    const { container } = mountCanvas(
      <Editor
        doc={document}
        onBack={vi.fn()}
        onChange={vi.fn()}
        onShowToast={vi.fn()}
        serverConnected={true}
      />,
    );
    const href = container.querySelector('[data-drawing-id="image"] image')?.getAttribute('href');
    expect(href).toMatch(/\/api\/v1\/attachments\/floating-image\/content$/);
    expect(href).not.toContain('token');
    expect(href).not.toContain('attachment:');
  });

  it('escapes stored drawing content before the shared SVG contract reaches the DOM or export', () => {
    const malicious: Drawing = {
      id: 'unsafe" onload="alert(1)', type: 'text', x: 0, y: 0, width: 10, height: 10,
      rotation: 0, color: '#fff" onload="alert(1)', opacity: 1, text: '</text><script>alert(1)</script>',
    };
    const markup = drawingToSvg(malicious);
    expect(markup).not.toContain('<script>');
    const parsed = parseSvgMarkup(markup);
    expect(parsed.getAttribute('onload')).toBeNull();
    expect(parsed.textContent).toBe('</text><script>alert(1)</script>');

    const hostileGeometry = {
      ...malicious,
      x: '0" onload="alert(1)',
      y: Number.POSITIVE_INFINITY,
      rotation: '0)" onclick="alert(1)',
      opacity: '1" onload="alert(1)',
    } as unknown as Drawing;
    const { container } = mountCanvas(
      <svg>
        <StoredDrawingMark surface="viewer" drawing={hostileGeometry} arrowMarkerId="viewer-arrow" />
        <StoredDrawingMark surface="editor" drawing={hostileGeometry} arrowMarkerId="editor-arrow" />
        <StoredNodeShape
          surface="viewer"
          shape="rounded"
          x={'0" onload="alert(1)' as unknown as number}
          y={Number.NaN}
          width={Number.POSITIVE_INFINITY}
          height={50}
          fill={'url(javascript:alert(1))'}
          stroke={'#fff" onclick="alert(1)'}
          strokeWidth={'1" onload="alert(1)' as unknown as number}
        />
      </svg>,
    );
    expect(container.querySelectorAll('[data-render-surface="viewer"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-render-surface="editor"]')).toHaveLength(1);
    expect(container.querySelector('script, foreignObject, [onload], [onclick]')).toBeNull();
    expect(container.textContent).toContain('</text><script>alert(1)</script>');
    for (const element of container.querySelectorAll('*')) {
      for (const attribute of element.getAttributeNames()) expect(attribute).not.toMatch(/^on/i);
    }
  });

  it('honors collapsed ancestors and canonical stored bounds without mutation', () => {
    const doc = parityDocument();
    const original = structuredClone(doc);
    const visible = getReadonlyVisibleNodeIds(doc);
    const bounds = getReadonlyDocumentBounds(doc);
    expect(visible).toContain('shape-cloud');
    expect(visible).not.toContain('hidden-child');
    expect(bounds.x).toBeLessThan(-600);
    expect(bounds.x + bounds.width).toBeGreaterThan(940);
    expect(doc).toEqual(original);
    expect(clampReadonlyZoom(0)).toBe(READONLY_MIN_ZOOM);
    expect(clampReadonlyZoom(0.01)).toBe(0.01);
    expect(clampReadonlyZoom(4)).toBe(3);
  });

  it('matches the mounted viewer, mounted editor, and export renderer contract for every stored drawing and node shape', () => {
    const doc = parityDocument();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={doc} onToggleNode={vi.fn()} attachmentUrls={{ 'floating-image': '/media/floating-image' }} />);
    const editor = mountCanvas(
      <svg>
        {drawingsFixture().map((drawing) => (
          <EditorDrawingLayer
            key={drawing.id}
            drawing={drawing}
            arrowMarkerId="editor-arrow"
            {...(drawing.type === 'image' ? { imageHref: '/media/floating-image' } : {})}
          />
        ))}
        {SHAPES.map((shape) => (
          <EditorNodeShape key={shape} shape={shape} width={168} height={62} fill="#24546f" stroke="#f8fafc" strokeWidth={2} />
        ))}
      </svg>,
    );
    const exported = new DOMParser().parseFromString(
      documentToSvg(doc, { attachmentUrls: { 'floating-image': '/media/floating-image' } }),
      'image/svg+xml',
    );
    const shapeGroups = [...container.querySelectorAll<SVGElement>('[data-render-contract][data-node-shape]')];
    const drawingGroups = [...container.querySelectorAll<SVGElement>('[data-render-contract][data-drawing-type]')];
    expect(shapeGroups.map((group) => group.dataset.nodeShape)).toEqual(SHAPES);
    expect(drawingGroups.map((group) => group.dataset.drawingType)).toEqual(['freehand', 'highlighter', 'rectangle', 'diamond', 'ellipse', 'line', 'arrow', 'text', 'image']);
    expect(container.textContent).toContain('AkarMultibaris');
    expect(container.textContent).toContain('Referensi.pdf');
    expect(container.textContent).not.toContain('Disembunyikan collapse');
    expect(container.querySelector('[data-node-id="shape-cloud"]')?.textContent).toContain('+');
    expect(container.querySelector('[data-drawing-type="rectangle"]')?.getAttribute('transform')).toContain('rotate(15');
    expect(container.querySelector('[data-drawing-type="image"] image')?.getAttribute('href')).toBe('/media/floating-image');
    expect(container.querySelectorAll('[data-node-id="root"] tspan')).toHaveLength(2);

    for (const source of doc.nodes.filter((candidate) => candidate.id !== 'hidden-child')) {
      const group = container.querySelector<SVGElement>(`[data-node-id="${source.id}"] [data-render-contract][data-node-shape]`)!;
      const canonical = computeNodeRenderDimensions(source);
      const expectedMarkup = nodeShapeToSvg({
        shape: source.style.shape,
        x: source.x - canonical.width / 2,
        y: source.y - canonical.height / 2,
        width: canonical.width,
        height: canonical.baseHeight,
        fill: source.style.shape === 'underline' ? 'transparent' : group.getAttribute('fill') ?? '',
        stroke: group.getAttribute('stroke') ?? '',
        strokeWidth: Number(group.getAttribute('stroke-width')),
      });
      expect(canonicalShapeGeometry(group)).toEqual(canonicalShapeGeometry(parseSvgMarkup(expectedMarkup)));
      const exportedShape = exported.querySelector(`[data-node-id="${source.id}"] [data-render-contract][data-node-shape]`)!;
      expect(canonicalShapeGeometry(exportedShape)).toEqual(canonicalShapeGeometry(group));
    }

    for (const shape of SHAPES) {
      const editorShape = editor.container.querySelector<SVGElement>(`[data-render-surface="editor"] [data-node-shape="${shape}"]`)!;
      const expected = parseSvgMarkup(nodeShapeToSvg({
        shape, x: 0, y: 0, width: 168, height: 62, fill: '#24546f', stroke: '#f8fafc', strokeWidth: 2, className: 'node-rect',
      }));
      expect(canonicalSvg(editorShape)).toEqual(canonicalSvg(expected));
    }

    for (const drawing of drawingsFixture()) {
      const viewerMark = container.querySelector<SVGElement>(`[data-render-contract][data-drawing-id="${drawing.id}"]`)!;
      const editorMark = editor.container.querySelector<SVGElement>(`[data-render-contract][data-drawing-id="${drawing.id}"]`)!;
      const exportMark = exported.querySelector(`[data-render-contract][data-drawing-id="${drawing.id}"]`)!;
      const expected = parseSvgMarkup(drawingToSvg(drawing, {
        arrowMarkerId: 'expected-arrow',
        ...(drawing.type === 'image' ? { imageHref: '/media/floating-image' } : {}),
      }));
      expect(canonicalSvg(viewerMark)).toEqual(canonicalSvg(expected));
      expect(canonicalSvg(editorMark)).toEqual(canonicalSvg(expected));
      expect(canonicalSvg(exportMark)).toEqual(canonicalSvg(expected));
    }
    const child = doc.nodes.find((candidate) => candidate.id === 'shape-rectangle')!;
    const root = doc.nodes.find((candidate) => candidate.id === 'root')!;
    const canonicalPath = resolveNodeConnectorGeometry(root, child, doc.layout).path;
    expect(container.querySelector('.readonly-map-hierarchy g path:nth-child(2)')?.getAttribute('d')).toBe(canonicalPath);
    expect(documentToSvg(doc)).toContain(canonicalPath);
  });
});

describe('ReadonlyMapCanvas viewport and interaction', () => {
  it('keeps the decorative share background opt-in while preserving the document and blank-canvas pan target', () => {
    const doc = { ...parityDocument(), theme: 'forest' };
    const original = structuredClone(doc);
    const exported = documentToSvg(doc);
    const { container, root } = mountCanvas(<ReadonlyMapCanvas doc={doc} colorMode="light" showOutline={false} />);
    expect(container.querySelector('[data-editor-canvas-motif]')).toBeNull();
    expect(container.querySelector('.readonly-map-motif-background')).toBeNull();
    expect(container.querySelector('[data-readonly-canvas-background]')?.getAttribute('fill')).toBe(resolveMapVisualTokens('forest', 'light').canvas);

    act(() => root.render(<ReadonlyMapCanvas doc={doc} colorMode="light" showCanvasMotif showOutline={false} />));
    emitResize(390, 844);
    const frame = container.querySelector<HTMLElement>('.readonly-map-frame')!;
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const background = container.querySelector<SVGSVGElement>('.readonly-map-motif-background')!;
    const hit = svg.querySelector<SVGRectElement>('[data-readonly-canvas-background]')!;
    expect(frame.classList.contains('map-theme-forest')).toBe(true);
    expect(frame.style.getPropertyValue('--map-canvas-bg')).toBe(resolveMapVisualTokens('forest', 'light').canvas);
    expect(frame.style.getPropertyValue('--map-grid-color')).toBe('');
    expect(frame.querySelector('[data-editor-canvas-motif]')?.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('[data-editor-canvas-motif]')).toBeNull();
    expect(hit.getAttribute('fill')).toBe('transparent');
    expect(background.getAttribute('viewBox')).toBe(svg.getAttribute('viewBox'));
    const before = svg.getAttribute('viewBox');
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 42, deltaY: 70 });
    act(() => hit.dispatchEvent(wheel));
    expect(wheel.defaultPrevented).toBe(true);
    expect(svg.getAttribute('viewBox')).not.toBe(before);
    expect(background.getAttribute('viewBox')).toBe(svg.getAttribute('viewBox'));
    expect(doc).toEqual(original);
    expect(documentToSvg(doc)).toBe(exported);

    act(() => root.render(<ReadonlyMapCanvas doc={doc} colorMode="light" showOutline={false} />));
    expect(container.querySelector('[data-editor-canvas-motif]')).toBeNull();
    expect(container.querySelector('.readonly-map-motif-background')).toBeNull();
    expect(container.querySelector('[data-readonly-canvas-background]')?.getAttribute('fill')).toBe(resolveMapVisualTokens('forest', 'light').canvas);
  });

  it('starts a large 390x844 viewer around a readable root and primary branches', () => {
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const zoom = Number(container.querySelector('output')!.textContent!.replace('%', '')) / 100;
    const doc = parityDocument();
    for (const item of doc.nodes.filter((item) => item.parentId === 'root' || item.id === 'root')) {
      const dimensions = computeNodeRenderDimensions(item);
      const layout = computeNodeTextLayout(item, { width: dimensions.width, minHeight: dimensions.baseHeight });
      expect(layout.fontSize * zoom).toBeGreaterThanOrEqual(12);
    }
    expect(Number.isFinite(viewCenter(svg).x)).toBe(true);
    expect(Number.isFinite(viewCenter(svg).y)).toBe(true);
  });

  it('pans with a trackpad wheel gesture, prevents page scrolling, and does not select a node', () => {
    const onSelectNode = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} onSelectNode={onSelectNode} showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const hit = container.querySelector<SVGRectElement>('[data-node-id="root"] .readonly-map-node-hit')!;
    const before = viewCenter(svg);
    const beforeZoom = container.querySelector('output')!.textContent;
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 42, deltaY: 70 });
    act(() => hit.dispatchEvent(wheel));
    const after = viewCenter(svg);
    expect(wheel.defaultPrevented).toBe(true);
    expect(after.x).not.toBeCloseTo(before.x);
    expect(after.y).not.toBeCloseTo(before.y);
    expect(container.querySelector('output')?.textContent).toBe(beforeZoom);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('keeps the world point beneath the pointer fixed while Ctrl-wheel pinch zooming', () => {
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const rect = { left: 10, top: 20, right: 400, bottom: 864, width: 390, height: 844, x: 10, y: 20, toJSON: () => ({}) } as DOMRect;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(rect);
    const before = worldAtClient(svg, 300, 310, rect);
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 300, clientY: 310, deltaY: -180, ctrlKey: true });
    act(() => svg.dispatchEvent(wheel));
    const after = worldAtClient(svg, 300, 310, rect);
    expect(wheel.defaultPrevented).toBe(true);
    expect(after.x).toBeCloseTo(before.x, 4);
    expect(after.y).toBeCloseTo(before.y, 4);
    expect(container.querySelector('output')?.textContent).not.toBe('100%');
  });

  it('pans with the middle mouse button without opening node detail', () => {
    const onSelectNode = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} onSelectNode={onSelectNode} showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const hit = container.querySelector<SVGRectElement>('[data-node-id="root"] .readonly-map-node-hit')!;
    const before = viewCenter(svg);
    act(() => {
      hit.dispatchEvent(pointerEvent('pointerdown', { pointerId: 4, clientX: 120, clientY: 220, pointerType: 'mouse', button: 1 }));
      hit.dispatchEvent(pointerEvent('pointermove', { pointerId: 4, clientX: 156, clientY: 220, pointerType: 'mouse', button: 1 }));
      hit.dispatchEvent(pointerEvent('pointerup', { pointerId: 4, clientX: 156, clientY: 220, pointerType: 'mouse', button: 1 }));
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(viewCenter(svg).x).not.toBeCloseTo(before.x);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('pans with Space plus left drag without opening node detail', () => {
    const onSelectNode = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} onSelectNode={onSelectNode} showOutline={false} />);
    emitResize(390, 844);
    const frame = container.querySelector<HTMLDivElement>('.readonly-map-frame')!;
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const hit = container.querySelector<SVGRectElement>('[data-node-id="root"] .readonly-map-node-hit')!;
    const before = viewCenter(svg);
    act(() => {
      frame.focus();
      frame.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      hit.dispatchEvent(pointerEvent('pointerdown', { pointerId: 5, clientX: 120, clientY: 220, pointerType: 'mouse', button: 0 }));
      hit.dispatchEvent(pointerEvent('pointermove', { pointerId: 5, clientX: 156, clientY: 220, pointerType: 'mouse', button: 0 }));
      hit.dispatchEvent(pointerEvent('pointerup', { pointerId: 5, clientX: 156, clientY: 220, pointerType: 'mouse', button: 0 }));
      frame.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true }));
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(viewCenter(svg).x).not.toBeCloseTo(before.x);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('keeps one-finger touch pan and its tap suppression threshold', () => {
    const onSelectNode = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} onSelectNode={onSelectNode} showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const hit = container.querySelector<SVGRectElement>('[data-node-id="root"] .readonly-map-node-hit')!;
    const before = viewCenter(svg);
    act(() => {
      hit.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, clientX: 120, clientY: 220 }));
      hit.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, clientX: 156, clientY: 220 }));
      hit.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, clientX: 156, clientY: 220 }));
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(viewCenter(svg).x).not.toBeCloseTo(before.x);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('keeps a node tap as selection when it never crosses the drag threshold', () => {
    const onSelectNode = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} onSelectNode={onSelectNode} showOutline={false} />);
    emitResize(390, 844);
    const hit = container.querySelector<SVGRectElement>('[data-node-id="root"] .readonly-map-node-hit')!;
    act(() => {
      hit.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, clientX: 120, clientY: 220 }));
      hit.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, clientX: 121, clientY: 220 }));
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onSelectNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'root' }));
  });

  it('pinch-zooms from node hit targets and keeps every target at least 44px on screen', () => {
    const tiny = parityDocument();
    tiny.nodes = [node({ id: 'root', style: { color: '#00b8a9', textColor: '#071014', shape: 'rounded', fontSize: 12, width: 20, minHeight: 20 } })];
    tiny.drawings = [];
    tiny.connectors = [];
    const onSelectNode = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={tiny} onSelectNode={onSelectNode} showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const hit = container.querySelector<SVGRectElement>('.readonly-map-node-hit')!;
    const rect = { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(rect);
    const initialZoom = Number(container.querySelector('output')!.textContent!.replace('%', '')) / 100;
    const initialPinchAnchor = worldAtClient(svg, 160, 220, rect);
    expect(Number(hit.getAttribute('width')) * initialZoom).toBeGreaterThanOrEqual(43.99);
    expect(Number(hit.getAttribute('height')) * initialZoom).toBeGreaterThanOrEqual(43.99);
    act(() => {
      hit.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, clientX: 120, clientY: 220 }));
      hit.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, clientX: 200, clientY: 220 }));
      hit.dispatchEvent(pointerEvent('pointermove', { pointerId: 2, clientX: 280, clientY: 220 }));
      hit.dispatchEvent(pointerEvent('pointerup', { pointerId: 2, clientX: 280, clientY: 220 }));
      hit.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, clientX: 120, clientY: 220 }));
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const finalPinchAnchor = worldAtClient(svg, 200, 220, rect);
    expect(Number(container.querySelector('output')!.textContent!.replace('%', '')) / 100).toBeGreaterThan(initialZoom);
    expect(finalPinchAnchor.x).toBeCloseTo(initialPinchAnchor.x, 4);
    expect(finalPinchAnchor.y).toBeCloseTo(initialPinchAnchor.y, 4);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('does not recenter the same selected node when a refreshed document object arrives', () => {
    const doc = parityDocument();
    const mountedCanvas = mountCanvas(<ReadonlyMapCanvas doc={doc} selectedNodeId="root" showOutline={false} />);
    emitResize(390, 844);
    const frame = mountedCanvas.container.querySelector<HTMLDivElement>('.readonly-map-frame')!;
    const svg = mountedCanvas.container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    act(() => frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    const afterPan = viewCenter(svg);
    const refreshed = { ...doc, documentRevision: 2, updatedAt: '2026-09-01T00:01:00.000Z', nodes: doc.nodes.map((item) => ({ ...item })) };
    act(() => mountedCanvas.root.render(<ReadonlyMapCanvas doc={refreshed} selectedNodeId="root" showOutline={false} />));
    expect(viewCenter(svg).x).toBeCloseTo(afterPan.x);
    expect(viewCenter(svg).x).not.toBeCloseTo(0);
  });

  it('keeps keyboard controls, theme tokens, and compact fit actions accessible', () => {
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} />);
    emitResize(390, 844);
    const frame = container.querySelector<HTMLDivElement>('.readonly-map-frame')!;
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const trigger = container.querySelector<HTMLButtonElement>('.readonly-map-view-menu-trigger')!;
    const beforeZoom = Number(container.querySelector('output')!.textContent!.replace('%', ''));
    act(() => frame.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })));
    expect(Number(container.querySelector('output')!.textContent!.replace('%', ''))).toBeCloseTo(beforeZoom * 1.2);
    act(() => frame.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true })));
    expect(document.activeElement).toBe(container.querySelector('input[type="search"]'));
    expect(svg.style.getPropertyValue('--readonly-map-label')).toBe('var(--text-primary)');
    expect(svg.style.getPropertyValue('--readonly-map-selection-boundary')).toBe('var(--border-focus)');
    const storedStroke = container.querySelector('[data-node-id="root"] [data-render-contract][data-node-shape]')?.getAttribute('stroke');
    act(() => container.querySelector<SVGRectElement>('[data-node-id="root"] .readonly-map-node-hit')!.focus());
    expect(container.querySelector('[data-node-id="root"] [data-render-contract][data-node-shape]')?.getAttribute('stroke')).toBe(storedStroke);
    expect(container.querySelector('[data-node-id="root"] .readonly-map-selection-ring')).not.toBeNull();
    act(() => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.readonly-map-view-menu-popover')?.textContent).toContain('Fit petaFit lebar100%');
    const fitButton = container.querySelector<HTMLButtonElement>('.readonly-map-view-menu-popover button')!;
    act(() => fitButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(container.querySelector('.readonly-map-view-menu-popover')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    act(() => trigger.click());
    act(() => document.body.dispatchEvent(pointerEvent('pointerdown', { pointerId: 8, clientX: 1, clientY: 1 })));
    expect(container.querySelector('.readonly-map-view-menu-popover')).toBeNull();
  });

  it('keeps every fit action outside the horizontal scroller at ultra-narrow width and high canvas zoom', () => {
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} showOutline={false} />);
    emitResize(195, 422);
    const viewMenu = container.querySelector<HTMLButtonElement>('.readonly-map-view-menu-trigger')!;
    act(() => viewMenu.click());
    const actualSize = [...container.querySelectorAll<HTMLButtonElement>('.readonly-map-view-menu-popover button')]
      .find((button) => button.textContent === '100%')!;
    act(() => actualSize.click());
    const plus = container.querySelector<HTMLButtonElement>('button[aria-label="Perbesar peta"]')!;
    for (let index = 0; index < 4; index += 1) act(() => plus.click());
    expect(Number(container.querySelector('output')!.textContent!.replace('%', ''))).toBeGreaterThanOrEqual(200);

    const toolbarScroll = container.querySelector('.readonly-map-toolbar-scroll')!;
    const trigger = container.querySelector<HTMLButtonElement>('.readonly-map-view-menu-trigger')!;
    expect(toolbarScroll.contains(trigger)).toBe(false);
    act(() => trigger.click());
    const popover = container.querySelector('.readonly-map-view-menu-popover')!;
    expect(toolbarScroll.contains(popover)).toBe(false);
    expect([...popover.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Fit peta', 'Fit lebar', '100%']);
  });

  it('raises outline focus back to readable zoom after an explicit whole-map fit', () => {
    const onSelectNode = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} onSelectNode={onSelectNode} />);
    emitResize(390, 844);
    const trigger = container.querySelector<HTMLButtonElement>('.readonly-map-view-menu-trigger')!;
    act(() => trigger.click());
    const fitMapButton = container.querySelector<HTMLButtonElement>('.readonly-map-view-menu-popover button')!;
    act(() => fitMapButton.click());
    expect(Number(container.querySelector('output')!.textContent!.replace('%', ''))).toBeLessThan(100);
    const outlineButton = [...container.querySelectorAll<HTMLButtonElement>('.readonly-map-outline-button')]
      .find((button) => button.textContent?.includes('Node rectangle'))!;
    act(() => outlineButton.click());
    const zoom = Number(container.querySelector('output')!.textContent!.replace('%', '')) / 100;
    expect(zoom * 16).toBeGreaterThanOrEqual(12);
    expect(onSelectNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'shape-rectangle' }));
  });

  it('shows an honest empty state', () => {
    const empty = parityDocument(); empty.nodes = []; empty.drawings = [];
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={empty} />);
    expect(container.textContent).toContain('belum memiliki isi');
  });

  it('fits a small readable map, but gives a true sub-20-percent overview and camera Back for a large map', () => {
    const small = { ...parityDocument(), nodes: [node({})], drawings: [], connectors: [] };
    const first = mountCanvas(<ReadonlyMapCanvas doc={small} showOutline={false} />);
    emitResize(390, 844);
    const smallSvg = first.container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const smallBounds = getReadonlyDocumentBounds(small);
    expect(viewBox(smallSvg)[2]).toBeGreaterThanOrEqual(smallBounds.width);
    expect(viewBox(smallSvg)[3]).toBeGreaterThanOrEqual(smallBounds.height);

    const large = { ...small, mapId: 'large', nodes: [node({}), ...Array.from({ length: 91 }, (_, index) => node({ id: `branch-${index}`, parentId: 'root', x: (index + 1) * 12000, y: index * 240, label: `Cabang ${index}` }))] };
    const original = structuredClone(large);
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={large} selectedNodeId="root" showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const reading = svg.getAttribute('viewBox');
    act(() => button(container, 'Lihat semua').click());
    const overview = viewBox(svg);
    const bounds = getReadonlyDocumentBounds(large);
    expect(390 / overview[2]).toBeLessThan(0.2);
    expect(overview[0]).toBeLessThanOrEqual(bounds.x);
    expect(overview[0] + overview[2]).toBeGreaterThanOrEqual(bounds.x + bounds.width);
    expect(overview[1]).toBeLessThanOrEqual(bounds.y);
    expect(overview[1] + overview[3]).toBeGreaterThanOrEqual(bounds.y + bounds.height);
    const rect = { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(rect);
    const anchor = worldAtClient(svg, 290, 300, rect);
    act(() => svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -60, clientX: 290, clientY: 300 })));
    expect(worldAtClient(svg, 290, 300, rect).x).toBeCloseTo(anchor.x, 4);
    expect(worldAtClient(svg, 290, 300, rect).y).toBeCloseTo(anchor.y, 4);
    act(() => button(container, 'Kembali').click());
    expect(svg.getAttribute('viewBox')).toBe(reading);
    expect(large).toEqual(original);
  });

  it('keeps plain selection stable and opens details only through its explicit action', () => {
    const doc = parityDocument();
    const openDetails = vi.fn();
    function ControlledCanvas() {
      const [selected, setSelected] = useState<string | null>('root');
      return <ReadonlyMapCanvas doc={doc} selectedNodeId={selected} onSelectNode={(item) => setSelected(item?.id ?? null)} onOpenNodeDetails={openDetails} showOutline={false} />;
    }
    const { container } = mountCanvas(<ControlledCanvas />);
    emitResize(390, 844);
    const svg = container.querySelector('.readonly-map-svg')!;
    const before = svg.getAttribute('viewBox');
    act(() => container.querySelector('[data-node-id="shape-rectangle"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(svg.getAttribute('viewBox')).toBe(before);
    expect(container.querySelector('[data-node-id="shape-rectangle"] .readonly-map-node-hit')?.getAttribute('aria-pressed')).toBe('true');
    expect(openDetails).not.toHaveBeenCalled();
    act(() => button(container, 'Detail node').click());
    expect(openDetails).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'shape-rectangle' }));
    expect(svg.getAttribute('viewBox')).toBe(before);
  });

  it('consumes explicit navigation after viewport measurement once and leaves revision refresh camera unchanged', () => {
    const doc = parityDocument();
    const request = { nodeId: 'shape-rectangle', sequence: 1 };
    const { container, root } = mountCanvas(<ReadonlyMapCanvas doc={doc} navigationRequest={request} showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    expect(viewCenter(svg).x).toBeCloseTo(-540);
    expect(viewCenter(svg).y).toBeCloseTo(-250);
    act(() => container.querySelector('.readonly-map-frame')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    const panned = svg.getAttribute('viewBox');
    act(() => root.render(<ReadonlyMapCanvas doc={{ ...doc, documentRevision: 2 }} navigationRequest={{ ...request }} showOutline={false} />));
    expect(svg.getAttribute('viewBox')).toBe(panned);
    act(() => root.render(<ReadonlyMapCanvas doc={doc} navigationRequest={{ nodeId: 'shape-hexagon', sequence: 2 }} showOutline={false} />));
    expect(viewCenter(svg).x).toBeCloseTo(180);
    expect(viewCenter(svg).y).toBeCloseTo(-250);
  });

  it('pins local branch focus, keeps outside selections in real color, and clears deleted focus without document writes', () => {
    const doc = { ...parityDocument(), nodes: [node({}), node({ id: 'branch', parentId: 'root', x: 300 }), node({ id: 'leaf', parentId: 'branch', x: 600 }), node({ id: 'outside', parentId: 'root', x: -300, style: { color: '#f2c55f', textColor: '#071014', shape: 'diamond', fontSize: 16, width: 180, minHeight: 62 } })], drawings: [], connectors: [] };
    const original = structuredClone(doc);
    const { container, root } = mountCanvas(<ReadonlyMapCanvas doc={doc} selectedNodeId="branch" showOutline={false} />);
    emitResize(390, 844);
    act(() => button(container, 'Fokus cabang').click());
    expect(container.querySelector('[data-node-id="outside"]')?.getAttribute('data-focus-context')).toBe('true');
    expect(container.querySelector('[data-hierarchy-node-id="outside"]')?.getAttribute('stroke')).toBe('#5f6b7a');
    expect(container.querySelector('[data-node-id="leaf"]')?.getAttribute('data-focus-context')).toBe('false');
    expect(container.querySelector('.readonly-map-focus-status')?.textContent).toContain('Fokus cabang');
    act(() => root.render(<ReadonlyMapCanvas doc={doc} selectedNodeId="outside" showOutline={false} />));
    expect(container.querySelector('[data-node-id="outside"]')?.getAttribute('data-focus-context')).toBe('false');
    expect(container.querySelector('.readonly-map-focus-status')?.textContent).toContain('Akar');
    expect(doc).toEqual(original);
    act(() => root.render(<ReadonlyMapCanvas doc={{ ...doc, nodes: doc.nodes.filter((item) => item.id !== 'branch') }} selectedNodeId="outside" showOutline={false} />));
    expect(container.querySelector('.readonly-map-focus-status')).toBeNull();
  });

  it('retains canonical shape border under separate selection ring and uses safe icon text layout', () => {
    const source = node({ icon: '💡', label: 'Keputusan anggaran dan persetujuan tim', style: { color: '#24546f', textColor: '#f8fafc', shape: 'diamond', preset: 'outline', fontSize: 24, width: 303, minHeight: 130 } });
    const doc = { ...parityDocument(), nodes: [source], drawings: [], connectors: [] };
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={doc} selectedNodeId="root" colorMode="light" showOutline={false} />);
    const visual = resolveNodeVisualStyle(source, resolveMapVisualTokens(doc.theme, 'light'));
    const shape = container.querySelector('[data-render-contract][data-node-shape]')!;
    expect(shape.getAttribute('stroke')).toBe(visual.borderColor);
    expect(Number(shape.getAttribute('stroke-width'))).toBe(visual.strokeWidth);
    expect(container.querySelector('.readonly-map-selection-ring')).not.toBeNull();
    expect(container.querySelector('[data-node-id="root"] tspan')?.textContent).toContain('💡');
    expect(container.querySelectorAll('[data-node-id="root"] > text')).toHaveLength(1);
  });

  it('exposes real local collapse controls with 44px hit targets and no selection side effect', () => {
    const onToggle = vi.fn();
    const onSelect = vi.fn();
    const doc = parityDocument();
    const { container, root } = mountCanvas(<ReadonlyMapCanvas doc={doc} onToggleNode={onToggle} onSelectNode={onSelect} showOutline={false} />);
    emitResize(390, 844);
    const toggle = container.querySelector<SVGGElement>('[data-node-id="shape-cloud"] .readonly-map-disclosure')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const zoom = 390 / viewBox(container.querySelector<SVGSVGElement>('.readonly-map-svg')!)[2];
    expect(Number(toggle.querySelector('rect')!.getAttribute('width')) * zoom).toBeGreaterThanOrEqual(43.99);
    act(() => toggle.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onToggle).toHaveBeenCalledExactlyOnceWith('shape-cloud');
    expect(onSelect).not.toHaveBeenCalled();
    act(() => root.render(<ReadonlyMapCanvas doc={doc} expandedNodeIds={new Set(['shape-cloud'])} onToggleNode={onToggle} showOutline={false} />));
    expect(container.querySelector('[data-node-id="hidden-child"]')).not.toBeNull();
    expect(container.querySelector('[data-node-id="shape-cloud"] .readonly-map-disclosure')?.getAttribute('aria-expanded')).toBe('true');
    expect(doc.nodes.find((item) => item.id === 'shape-cloud')!.collapsed).toBe(true);
  });

  it('makes minimap navigation keyboard operable and reversible', () => {
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} showOutline={false} />);
    emitResize(390, 844);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const before = svg.getAttribute('viewBox');
    act(() => button(container, 'Buka minimap').click());
    const mini = container.querySelector<SVGSVGElement>('.readonly-map-minimap-surface')!;
    act(() => mini.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
    expect(svg.getAttribute('viewBox')).not.toBe(before);
    act(() => button(container, 'Kembali').click());
    expect(svg.getAttribute('viewBox')).toBe(before);
  });

  it('starts the desktop minimap open and preserves an explicit close across viewport resize', () => {
    vi.mocked(window.matchMedia).mockImplementation((query) => ({ matches: query === '(min-width: 1024px)', media: query, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() }));
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} showOutline={false} />);
    emitResize(1440, 900);
    expect(container.querySelector('.readonly-map-minimap-surface')).not.toBeNull();
    act(() => button(container, 'Tutup minimap').click());
    emitResize(1024, 768);
    expect(container.querySelector('.readonly-map-minimap-surface')).toBeNull();
  });

  it('keeps the minimap closed when matchMedia is unavailable', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} colorMode="light" showOutline={false} />);
    expect(container.querySelector('.readonly-map-minimap-surface')).toBeNull();
    expect(button(container, 'Buka minimap')).not.toBeNull();
  });

  it('preserves browser Ctrl/Meta/Alt shortcuts without changing the camera', () => {
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} selectedNodeId="root" showOutline={false} />);
    emitResize(390, 844);
    const frame = container.querySelector('.readonly-map-frame')!;
    const before = container.querySelector('.readonly-map-svg')!.getAttribute('viewBox');
    for (const modifiers of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const event = new KeyboardEvent('keydown', { key: 'f', bubbles: true, cancelable: true, ...modifiers });
      act(() => frame.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
    }
    expect(container.querySelector('.readonly-map-svg')!.getAttribute('viewBox')).toBe(before);
  });

  it('renders authorized inline images/file/link cards, isolates resource clicks, and never opens unsafe links', () => {
    const image = { id: 'image-ref', attachmentId: 'node-image', kind: 'image' as const, order: 0, originalName: 'Riset.png' };
    const doc = { ...parityDocument(), nodes: [node({ attachments: [image], links: [{ id: 'link', url: 'https://example.com/riset', title: 'Referensi riset' }] }), node({ id: 'link-only', parentId: 'root', x: -350, link: 'https://example.com/riset' }), node({ id: 'unsafe', parentId: 'root', x: 350, link: 'javascript:alert(1)' }), node({ id: 'file', parentId: 'root', y: 350, attachments: [{ id: 'pdf-ref', attachmentId: 'pdf', kind: 'file' as const, order: 0, originalName: 'Rencana.pdf', mimeType: 'application/pdf' }] })], drawings: [], connectors: [] };
    const select = vi.fn();
    const details = vi.fn();
    const visibleImages = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={doc} attachmentUrls={{ 'node-image': 'blob:authorized-share' }} onVisibleAttachmentIds={visibleImages} onSelectNode={select} onOpenNodeDetails={details} showOutline={false} />);
    emitResize(1000, 700);
    expect(container.querySelector<HTMLImageElement>('.readonly-map-media-image')!.getAttribute('src')).toBe('blob:authorized-share');
    expect(container.querySelector<HTMLAnchorElement>('.readonly-map-media-card.link')!.href).toBe('https://example.com/riset');
    expect(container.querySelector('[data-node-id="root"] .readonly-map-media-card.link')).toBeNull();
    expect(container.querySelector('[data-node-id="root"] .readonly-map-media-reference-count')?.textContent).toBe('2 referensi · Lihat detail');
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(container.textContent).toContain('Rencana.pdf');
    expect(visibleImages).toHaveBeenLastCalledWith(['node-image']);
    act(() => button(container, 'Detail lampiran Riset.png').click());
    expect(details).toHaveBeenCalledExactlyOnceWith(doc.nodes[0]);
    expect(select).not.toHaveBeenCalled();
  });

  it('keeps the selected media label visible after explicit detail reduces landscape space without changing zoom or adding history', () => {
    const source = node({ attachments: [{ id: 'ref', attachmentId: 'image', kind: 'image', order: 0 }] });
    const doc = { ...parityDocument(), nodes: [source], drawings: [], connectors: [] };
    const { container, root } = mountCanvas(<ReadonlyMapCanvas doc={doc} selectedNodeId="root" showOutline={false} />);
    emitResize(740, 334);
    const svg = container.querySelector<SVGSVGElement>('.readonly-map-svg')!;
    const beforeZoom = 740 / viewBox(svg)[2];
    act(() => root.render(<ReadonlyMapCanvas doc={doc} selectedNodeId="root" detailsOpen showOutline={false} />));
    emitResize(740, 108);
    const viewport = viewBox(svg);
    const dimensions = computeNodeRenderDimensions(source);
    const layout = computeNodeTextLayout(source, { width: dimensions.width, minHeight: dimensions.baseHeight });
    const labelTop = source.y - dimensions.height / 2 + layout.firstBaseline - layout.fontSize / 2;
    const labelBottom = labelTop + layout.fontSize + (layout.lines.length - 1) * layout.lineHeight;
    expect(labelTop).toBeGreaterThanOrEqual(viewport[1]);
    expect(labelBottom).toBeLessThanOrEqual(viewport[1] + viewport[3]);
    expect(740 / viewport[2]).toBeCloseTo(beforeZoom);
    expect(button(container, 'Kembali').disabled).toBe(true);
    const after = svg.getAttribute('viewBox');
    act(() => container.querySelector('.readonly-map-frame')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(svg.getAttribute('viewBox')).not.toBe(after);
  });

  it('keeps an unobscured detail target stable and limits Escape to the inner view menu', () => {
    const doc = { ...parityDocument(), nodes: [node({})], drawings: [], connectors: [] };
    const { container, root } = mountCanvas(<ReadonlyMapCanvas doc={doc} selectedNodeId="root" showOutline={false} />);
    emitResize(740, 334);
    const svg = container.querySelector('.readonly-map-svg')!;
    const before = svg.getAttribute('viewBox');
    act(() => root.render(<ReadonlyMapCanvas doc={doc} selectedNodeId="root" detailsOpen showOutline={false} />));
    expect(svg.getAttribute('viewBox')).toBe(before);
    const outerEscape = vi.fn();
    window.addEventListener('keydown', outerEscape);
    act(() => button(container, 'Pilihan tampilan').click());
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => container.querySelector('.readonly-map-view-menu-popover button')!.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(outerEscape).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outerEscape);
  });

  it('leaves modified Enter/Space on disclosure controls to browser commands', () => {
    const toggle = vi.fn();
    const { container } = mountCanvas(<ReadonlyMapCanvas doc={parityDocument()} onToggleNode={toggle} showOutline={false} />);
    const disclosure = container.querySelector('.readonly-map-disclosure')!;
    for (const key of ['Enter', ' ']) {
      for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifier });
        act(() => disclosure.dispatchEvent(event));
        expect(event.defaultPrevented).toBe(false);
      }
    }
    expect(toggle).not.toHaveBeenCalled();
  });
});
