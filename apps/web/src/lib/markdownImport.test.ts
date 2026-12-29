import { describe, expect, it } from 'vitest';
import { documentToMarkdown } from '@peta/drawing-engine';
import { addChild, renameNode } from '@peta/editor-core';
import { createRoot } from '@peta/document-schema';
import {
  MAX_IMPORT_NODES,
  parseJsonWorkflow,
  parseMarkdownWorkflow,
  parseWorkflowImport,
  previewOutline,
} from './markdownImport';

describe('Markdown workflow import', () => {
  it('round-trips the local Markdown hierarchy without duplicating its root', () => {
    let source = createRoot('map_export', 'Rencana Peluncuran');
    const rootId = source.nodes[0]!.id;
    source.nodes[0]!.notes = 'Tujuan utama';
    const phase = addChild(source, rootId);
    source = renameNode(phase.document, phase.selectedId, 'Persiapan');
    const task = addChild(source, phase.selectedId);
    source = renameNode(task.document, task.selectedId, 'Kirim undangan');
    source.nodes.find((node) => node.id === task.selectedId)!.link = 'https://example.com/doc';

    const preview = parseMarkdownWorkflow(documentToMarkdown(source), 'rencana.md');
    const labels = preview.document.nodes.map((node) => node.label);
    expect(preview.document.title).toBe('Rencana Peluncuran');
    expect(labels).toEqual(['Rencana Peluncuran', 'Persiapan', 'Kirim undangan']);
    expect(preview.document.nodes[0]?.notes).toBe('Tujuan utama');
    expect(preview.stats).toMatchObject({ nodes: 3, maxDepth: 2, notes: 1, links: 1 });
  });

  it('parses frontmatter, headings, ordered/task lists, notes, links, and code fences', () => {
    const markdown = `---
title: "Workflow Rilis"
source: export
---
## Persiapan
- [x] Brief selesai
  - [PIC](https://example.com/team)
    > Sudah dikonfirmasi
### Eksekusi
1. Deploy aplikasi
   \`\`\`sh
   pnpm build
   \`\`\`
`;
    const preview = parseMarkdownWorkflow(markdown, 'rilis.markdown');
    const byLabel = new Map(preview.document.nodes.map((node) => [node.label, node]));
    expect(preview.document.title).toBe('Workflow Rilis');
    expect(byLabel.get('Persiapan')?.parentId).toBe(preview.document.nodes[0]?.id);
    expect(byLabel.get('[x] Brief selesai')?.parentId).toBe(byLabel.get('Persiapan')?.id);
    expect(byLabel.get('PIC')?.links?.[0]?.url).toBe('https://example.com/team');
    expect(byLabel.get('PIC')?.notes).toContain('Sudah dikonfirmasi');
    expect(byLabel.get('Deploy aplikasi')?.notes).toContain('pnpm build');
    expect(preview.warnings).toContain('Metadata frontmatter selain judul diabaikan.');
  });

  it('uses H1 as the root and keeps top-level bullets as sibling branches', () => {
    const preview = parseMarkdownWorkflow('# Roadmap\n- Q1\n- Q2', 'roadmap.md');
    const root = preview.document.nodes.find((node) => node.parentId === null)!;
    const children = preview.document.nodes.filter((node) => node.parentId === root.id);
    expect(root.label).toBe('Roadmap');
    expect(children.map((node) => node.label)).toEqual(['Q1', 'Q2']);
  });

  it('uses the first top-level bullet as root when no title exists', () => {
    const preview = parseMarkdownWorkflow('- Workflow Utama\n  - Anak satu\n  - Anak dua', 'catatan.md');
    const root = preview.document.nodes.find((node) => node.parentId === null)!;
    expect(preview.document.title).toBe('Workflow Utama');
    expect(root.label).toBe('Workflow Utama');
    expect(preview.document.nodes.filter((node) => node.parentId === root.id)).toHaveLength(2);
  });

  it('normalizes BOM and CRLF while preserving paragraph notes', () => {
    const preview = parseMarkdownWorkflow('\uFEFF# Peta\r\n\r\nCatatan pembuka\r\n- Cabang', 'peta.md');
    expect(preview.document.nodes[0]?.label).toBe('Peta');
    expect(preview.document.nodes[0]?.notes).toBe('Catatan pembuka');
  });

  it('rejects unsafe links, unsupported extensions, empty content, and excessive nodes', () => {
    expect(() => parseMarkdownWorkflow('# Peta\n- [Bahaya](javascript:alert(1))', 'bahaya.md')).toThrow('Tautan tidak aman');
    expect(() => parseWorkflowImport('hello', 'workflow.txt')).toThrow('Jenis file tidak didukung');
    expect(() => parseMarkdownWorkflow('', 'kosong.md')).toThrow('Tidak ditemukan');
    const oversizedOutline = Array.from({ length: MAX_IMPORT_NODES + 1 }, (_, index) => `- Node ${index}`).join('\n');
    expect(() => parseMarkdownWorkflow(`# Banyak\n${oversizedOutline}`, 'banyak.md')).toThrow('Terlalu banyak node');
  });

  it('returns a stable, depth-first preview outline', () => {
    const preview = parseMarkdownWorkflow('# Peta\n- A\n  - A1\n- B', 'peta.md');
    expect(previewOutline(preview.document)).toEqual([
      expect.objectContaining({ label: 'Peta', depth: 0 }),
      expect.objectContaining({ label: 'A', depth: 1 }),
      expect.objectContaining({ label: 'A1', depth: 2 }),
      expect.objectContaining({ label: 'B', depth: 1 }),
    ]);
  });
});

describe('JSON workflow import validation', () => {
  it('accepts a valid schema document and reports attachment portability', () => {
    const document = createRoot('map_json', 'JSON Peta');
    document.nodes[0]!.attachments = [{ id: 'ref', attachmentId: 'binary', kind: 'file', order: 0 }];
    const preview = parseJsonWorkflow(JSON.stringify(document), 'peta.json');
    expect(preview.stats.nodes).toBe(1);
    expect(preview.warnings[0]).toContain('file binary');
  });

  it('rejects missing parents and cycles before rendering', () => {
    const missingParent = createRoot('map_missing', 'Missing');
    missingParent.nodes.push({ ...structuredClone(missingParent.nodes[0]!), id: 'orphan', parentId: 'missing', order: 0 });
    expect(() => parseJsonWorkflow(JSON.stringify(missingParent), 'missing.json')).toThrow('Parent');

    const cycle = createRoot('map_cycle', 'Cycle');
    const root = cycle.nodes[0]!;
    const childA = { ...structuredClone(root), id: 'child_a', parentId: 'child_b', order: 0 };
    const childB = { ...structuredClone(root), id: 'child_b', parentId: 'child_a', order: 0 };
    cycle.nodes.push(childA, childB);
    expect(() => parseJsonWorkflow(JSON.stringify(cycle), 'cycle.json')).toThrow('cycle');
  });
});
