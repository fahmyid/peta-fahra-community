import { describe, expect, it } from 'vitest';
import { computeNodeRenderDimensions } from '@peta/document-schema';
import { layoutDocument } from '@peta/layout-engine';
import { createDocumentFromTemplate, TEMPLATE_DEFINITIONS } from './templates';

describe('mind map templates', () => {
  it('keeps Blank Map intentionally minimal', () => {
    const document = createDocumentFromTemplate('Blank Map');
    expect(document.nodes).toHaveLength(1);
    expect(document.nodes[0]?.parentId).toBeNull();
    expect(document.mindmapDirection).toBe('right');
  });

  it('uses rightward branches for work templates and split branches for SWOT', () => {
    for (const templateName of ['Mind Map', 'SMART Goals', 'Business Plan', 'Project Plan', 'Meeting Notes']) {
      expect(createDocumentFromTemplate(templateName).mindmapDirection).toBe('right');
    }
    expect(createDocumentFromTemplate('SWOT Analysis').mindmapDirection).toBe('split');
  });

  it.each(Object.keys(TEMPLATE_DEFINITIONS).filter((name) => name !== 'Blank Map'))(
    'creates a complete %s hierarchy',
    (name) => {
      const document = createDocumentFromTemplate(name);
      const root = document.nodes.find((node) => node.parentId === null);
      expect(root).toBeDefined();
      expect(document.nodes.length).toBeGreaterThanOrEqual(10);
      expect(document.nodes.filter((node) => node.parentId === root?.id).length).toBeGreaterThanOrEqual(3);
      expect(document.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
    },
  );

  it('reserves layout space for visible media cards', () => {
    const document = createDocumentFromTemplate('Mind Map');
    const firstChild = document.nodes.find((node) => node.parentId === document.nodes[0]?.id)!;
    firstChild.attachments = [{
      id: 'ref_media',
      attachmentId: 'attachment_media',
      kind: 'image',
      order: 0,
      originalName: 'referensi.png',
      mimeType: 'image/png',
    }];
    const laidOut = layoutDocument(document, 'mindmap');
    const mediaNode = laidOut.nodes.find((node) => node.id === firstChild.id)!;
    const rendered = computeNodeRenderDimensions(mediaNode);
    expect(rendered.height).toBe(mediaNode.style.minHeight + 132);

    const siblings = laidOut.nodes
      .filter((node) => node.parentId === mediaNode.parentId)
      .sort((a, b) => a.y - b.y);
    const mediaIndex = siblings.findIndex((node) => node.id === mediaNode.id);
    const adjacent = siblings[mediaIndex + 1] ?? siblings[mediaIndex - 1];
    expect(adjacent).toBeDefined();
    const requiredGap = (rendered.height + computeNodeRenderDimensions(adjacent!).height) / 2;
    expect(Math.abs(adjacent!.y - mediaNode.y)).toBeGreaterThanOrEqual(requiredGap);
  });
});
