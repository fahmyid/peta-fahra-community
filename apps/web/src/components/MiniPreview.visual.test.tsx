// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeNodeDimensions, createRoot as createMap, type MapNode, type NodeShape } from '@peta/document-schema';
import { MiniPreview } from './MiniPreview';
import { ReadonlyMapCanvas } from './ReadonlyMapCanvas';
import { createVisualRecipePreviewDocument } from './VisualRecipePreview';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('MiniPreview and viewer presentation', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    document.documentElement.dataset.colorMode = 'light';
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    delete document.documentElement.dataset.colorMode;
  });

  const render = async (element: ReactNode) => act(async () => root.render(element));

  it('renders all eight actual shape silhouettes rather than a rounded rectangle for each', async () => {
    const doc = createMap('shape-preview');
    const shapes: NodeShape[] = ['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud'];
    doc.nodes = shapes.map((shape, index): MapNode => ({
      ...doc.nodes[0]!, id: shape, parentId: index === 0 ? null : 'rounded', x: index * 250, y: 0,
      style: { ...doc.nodes[0]!.style, shape },
    }));
    await render(<MiniPreview doc={doc} />);
    const silhouette = (id: string) => host.querySelector(`[data-preview-node="${id}"] [data-render-surface] > *`)!;
    expect(silhouette('diamond').tagName).toBe('polygon');
    expect(silhouette('circle').tagName).toBe('ellipse');
    expect(silhouette('hexagon').tagName).toBe('polygon');
    expect(silhouette('cloud').tagName).toBe('path');
    expect(silhouette('underline').querySelector('line')).not.toBeNull();
    expect(silhouette('rectangle').getAttribute('rx')).not.toBe(silhouette('rounded').getAttribute('rx'));
    expect(silhouette('pill').getAttribute('rx')).not.toBe(silhouette('rounded').getAttribute('rx'));
  });

  it('preserves a long 24px diamond label and shares wrapping with the viewer', async () => {
    const doc = createMap('label-preview');
    const node = doc.nodes[0]!;
    node.label = 'Keputusan anggaran dan persetujuan tim';
    const dimensions = computeNodeDimensions(node.label, 24, 'diamond');
    node.style = { ...node.style, fontSize: 24, shape: 'diamond', width: dimensions.width, minHeight: dimensions.minHeight };
    await render(<><MiniPreview doc={doc} /><ReadonlyMapCanvas doc={doc} showOutline={false} /></>);
    const previewText = host.querySelector('[data-preview-node] > text')!;
    const viewerText = host.querySelector('[data-node-id] > text')!;
    expect(previewText.getAttribute('font-size')).toBe('24');
    expect(viewerText.getAttribute('font-size')).toBe('24');
    const previewLines = [...previewText.querySelectorAll('tspan')].map((line) => line.textContent);
    expect(previewLines.join(' ')).toBe(node.label);
    expect([...viewerText.querySelectorAll('tspan')].map((line) => line.textContent)).toEqual(previewLines);
    expect(doc.nodes[0]!.label).toBe(node.label);
  });

  it('centers the label in expanded attachment bounds on both surfaces', async () => {
    const doc = createMap('media-preview');
    doc.nodes[0]!.attachments = [{ id: 'ref', attachmentId: 'asset', kind: 'file', order: 0, originalName: 'Referensi.pdf' }];
    await render(<><MiniPreview doc={doc} /><ReadonlyMapCanvas doc={doc} showOutline={false} /></>);
    expect(host.querySelector('[data-preview-node] > text')?.getAttribute('x')).toBe('130');
    expect(host.querySelector('[data-node-id] > text')?.getAttribute('x')).toBe('0');
    expect(host.textContent).toContain('Referensi.pdf');
  });

  it('renders outline against the chosen light and dark canvas without changing the stored style', async () => {
    const doc = createMap('outline-preview', 'Catatan', 'paper');
    doc.nodes[0]!.style.preset = 'outline';
    const saved = structuredClone(doc);
    for (const colorMode of ['light', 'dark'] as const) {
      await render(<><MiniPreview doc={doc} colorMode={colorMode} /><ReadonlyMapCanvas doc={doc} colorMode={colorMode} showOutline={false} /></>);
      const previewFill = host.querySelector('[data-preview-node] [data-render-surface] > *')?.getAttribute('fill');
      const viewerFill = host.querySelector('[data-node-id] [data-render-surface] > *')?.getAttribute('fill');
      expect(viewerFill).toBe(previewFill);
      expect(previewFill).toBe(host.querySelector('[data-preview-canvas]')?.getAttribute('fill'));
    }
    expect(doc).toEqual(saved);
  });

  it('keeps explicit legacy colors when changing themes and hides collapsed descendants', async () => {
    const doc = createMap('legacy-preview');
    doc.nodes[0]!.style.color = '#efc04e';
    doc.nodes[0]!.collapsed = true;
    doc.nodes.push({ ...doc.nodes[0]!, id: 'hidden', parentId: doc.nodes[0]!.id, label: 'Cabang tersembunyi', collapsed: false, x: 300 });
    doc.theme = 'paper';
    await render(<><MiniPreview doc={doc} /><ReadonlyMapCanvas doc={doc} showOutline={false} /></>);
    expect(host.querySelector('[data-preview-node="hidden"]')).toBeNull();
    expect(host.querySelector('[data-node-id="hidden"]')).toBeNull();
    expect(host.querySelector('[data-preview-node] [data-render-surface] > *')?.getAttribute('fill')).toBe('#efc04e');
    expect(host.querySelector('[data-node-id] [data-render-surface] > *')?.getAttribute('fill')).toBe('#efc04e');
  });

  it('uses unique SVG resources for repeated thumbnails of the same document and finite empty bounds', async () => {
    const doc = createMap('repeated-preview');
    await render(<><MiniPreview doc={doc} /><MiniPreview doc={doc} /></>);
    const ids = [...host.querySelectorAll('[id]')].map((element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
    doc.nodes = [];
    await render(<MiniPreview doc={doc} />);
    expect(host.querySelector('svg')?.getAttribute('viewBox')).not.toMatch(/NaN|Infinity/);
  });

  it.each(['technical', 'decision', 'notebook', 'cloud'] as const)('shares hierarchy path, pattern, thickness and arrows between preview and viewer for %s', async (recipeId) => {
    const doc = createVisualRecipePreviewDocument(recipeId);
    await render(<><MiniPreview doc={doc} /><ReadonlyMapCanvas doc={doc} showOutline={false} /></>);
    const lines = (selector: string) => [...host.querySelectorAll(`${selector} [data-hierarchy-line]`)].map((line) => [
      line.getAttribute('d'), line.getAttribute('stroke-width'), line.getAttribute('stroke-dasharray'), line.hasAttribute('marker-end'),
    ]);
    const preview = lines('[data-preview-edge]');
    expect(preview).toHaveLength(3);
    expect(lines('[data-viewer-edge]')).toEqual(preview);
    if (recipeId === 'decision') expect(preview.every((line) => line[3] === true)).toBe(true);
    if (recipeId === 'notebook') expect(preview.every((line) => Boolean(line[2]))).toBe(true);
    if (recipeId === 'technical') expect(preview.every((line) => !String(line[0]).includes('C'))).toBe(true);
    if (recipeId === 'cloud') expect(preview.some((line) => String(line[0]).includes('Q'))).toBe(true);
    if (recipeId === 'decision') {
      for (const line of host.querySelectorAll('[data-hierarchy-line]')) {
        const markerId = /^url\(#(.+)\)$/.exec(line.getAttribute('marker-end')!)![1];
        const marker = [...host.querySelectorAll('marker')].find((candidate) => candidate.id === markerId)!;
        expect(marker.getAttribute('refX')).toBe('6');
        expect(marker.querySelector('path')?.getAttribute('d')).toBe('M 0 0 L 6 3 L 0 6 Z');
      }
    }
  });
});
