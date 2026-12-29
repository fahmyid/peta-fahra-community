import { describe, expect, it } from 'vitest';
import { createRoot } from '@peta/document-schema';
import { addChild } from '@peta/editor-core';
import { nodeAncestorIds, searchDocumentNodes } from './mapSearch';

describe('node search', () => {
  function fixture() {
    const root = createRoot('map_search', 'Rencana');
    const child = addChild(root, root.nodes[0]!.id);
    const node = child.document.nodes.find((item) => item.id === child.selectedId)!;
    node.label = 'Riset';
    node.notes = `Pembuka ${'konteks '.repeat(40)}wawancara pelanggan pekan depan`;
    node.attachments = [{ id: 'ref_brief', attachmentId: 'brief', kind: 'file', order: 0, originalName: 'Brief Produk.pdf' }];
    child.document.nodes[0]!.collapsed = true;
    return { doc: child.document, node };
  }

  it('finds collapsed descendants by notes with path and a relevant excerpt', () => {
    const { doc, node } = fixture();
    const before = structuredClone(doc);
    const hits = searchDocumentNodes(doc, '  WAWANCARA   pelanggan ');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ nodeId: node.id, field: 'notes', label: 'Riset', path: 'Rencana' });
    expect(hits[0]!.excerpt).toContain('wawancara pelanggan');
    expect(hits[0]!.excerpt.startsWith('…')).toBe(true);
    expect(doc).toEqual(before);
  });

  it('finds attachment names and treats an empty query as no highlights', () => {
    const { doc, node } = fixture();
    expect(searchDocumentNodes(doc, 'brief produk')).toEqual([expect.objectContaining({ nodeId: node.id, field: 'attachment', excerpt: 'Brief Produk.pdf' })]);
    expect(searchDocumentNodes(doc, ' \n ')).toEqual([]);
    expect(searchDocumentNodes(doc, 'not-in-map')).toEqual([]);
  });

  it('returns ancestors without looping on malformed cycles or missing parents', () => {
    const { doc, node } = fixture();
    expect(nodeAncestorIds(doc, node.id)).toEqual([doc.nodes[0]!.id]);
    doc.nodes[0]!.parentId = node.id;
    expect(nodeAncestorIds(doc, node.id)).toEqual([doc.nodes[0]!.id]);
    node.parentId = 'missing';
    expect(nodeAncestorIds(doc, node.id)).toEqual([]);
    expect(searchDocumentNodes(doc, 'riset')).toHaveLength(1);
  });
});
