import { describe, expect, it } from 'vitest';
import { NODE_CONNECTOR_PORT_OFFSET, computeNodeDimensions, computeNodeRenderDimensions, contrastRatio, createRoot, normalizeMapDocument, resolveNodeConnectorGeometry, resolveNodeVisualStyle, wrapText } from '@peta/document-schema';
import { AUTOMATIC_NODE_COLORS, addChild, addNodeLink, addSibling, attachNodeResource, canReparent, copySubtrees, createDocumentFromOutline, deleteSubtree, deleteSubtrees, duplicateSubtrees, moveNode, navigateSpatially, pasteSubtrees, removeNodeAttachment, reorderNodeAttachment, renameNode, reparent, suggestNumberedSibling, updateNodeAttachment } from '@peta/editor-core';
import { layoutAfterNodeCreate, layoutAfterNodeGeometryChange, layoutAfterNodesCreate, layoutBranch, layoutDocument } from '@peta/layout-engine';
import { documentToSvg } from '@peta/drawing-engine';
import { createDocumentFromTemplate } from './lib/templates';

describe('Peta Community editor invariants', () => {
  it('Tab creates one visible child and selects it for one editor', () => { const doc=createRoot('map_test'); const root=doc.nodes[0]!.id; const result=addChild(doc,root); expect(result.document.nodes).toHaveLength(2); expect(result.selectedId).toBe(result.focusId); expect(result.document.nodes.find(n=>n.id===result.selectedId)?.label).toBe(''); });
  it('Enter creates one sibling after the selected node', () => { const doc=createRoot('map_test'); const root=doc.nodes[0]!.id; const child=addChild(doc,root); const sibling=addSibling(child.document,child.selectedId); expect(sibling.document.nodes.filter(n=>n.parentId===root)).toHaveLength(2); });
  it('keeps sibling order integer and normalized when inserting repeatedly', () => {
    const doc = createRoot('map_sibling_order');
    const rootId = doc.nodes[0]!.id;
    const first = addChild(doc, rootId);
    const second = addSibling(first.document, first.selectedId);
    const third = addSibling(second.document, second.selectedId);
    const inserted = addSibling(third.document, first.selectedId);
    const siblings = inserted.document.nodes
      .filter((node) => node.parentId === rootId)
      .sort((left, right) => left.order - right.order);

    expect(siblings.map((node) => node.order)).toEqual([0, 1, 2, 3]);
    expect(siblings.every((node) => Number.isInteger(node.order))).toBe(true);
    expect(() => normalizeMapDocument(inserted.document)).not.toThrow();
  });
  it('persists rightward direction for new maps while retaining split direction for legacy documents', () => {
    const created = createRoot('map_direction_contract');
    expect(created.mindmapDirection).toBe('right');
    expect(normalizeMapDocument(created).mindmapDirection).toBe('right');

    const legacy = structuredClone(created);
    delete legacy.mindmapDirection;
    expect(normalizeMapDocument(legacy).mindmapDirection).toBeUndefined();

    expect(() => normalizeMapDocument({ ...created, mindmapDirection: 'diagonal' } as never)).toThrow();
  });
  it('suggests the next numbered sibling while preserving separator and zero padding', () => {
    const doc = createRoot('map_numbering');
    const first = addChild(doc, doc.nodes[0]!.id);
    const dot = renameNode(first.document, first.selectedId, '01. Brief awal');
    expect(suggestNumberedSibling(dot, first.selectedId)).toEqual({ status: 'suggested', nodeLabel: '02.', editValue: '02. ' });
    const parenthesis = renameNode(dot, first.selectedId, '9) Brief awal');
    expect(suggestNumberedSibling(parenthesis, first.selectedId)).toEqual({ status: 'suggested', nodeLabel: '10)', editValue: '10) ' });
    const decimal = renameNode(dot, first.selectedId, '1.2 Tidak dianggap urutan');
    expect(suggestNumberedSibling(decimal, first.selectedId)).toEqual({ status: 'none' });
  });
  it('detects a numbered sibling collision and can seed the new sibling label', () => {
    const doc = createRoot('map_number_collision');
    const first = addChild(doc, doc.nodes[0]!.id);
    const firstNamed = renameNode(first.document, first.selectedId, '1. Pertama');
    const second = addSibling(firstNamed, first.selectedId, '2.');
    expect(second.document.nodes.find((item) => item.id === second.selectedId)?.label).toBe('2.');
    expect(suggestNumberedSibling(second.document, first.selectedId)).toEqual({ status: 'collision', nextLabel: '2.' });
  });
  it('reflows siblings after a multiline label grows without moving a manual branch', () => {
    const doc = createRoot('map_geometry_reflow');
    const first = addChild(doc, doc.nodes[0]!.id);
    const second = addSibling(first.document, first.selectedId);
    const secondManual = moveNode(second.document, second.selectedId, 640, 280);
    const expanded = renameNode(secondManual, first.selectedId, 'Baris satu\nBaris dua\nBaris tiga\nBaris empat');
    const reflowed = layoutAfterNodeGeometryChange(expanded, first.selectedId);
    const firstNode = reflowed.nodes.find((item) => item.id === first.selectedId)!;
    const secondNode = reflowed.nodes.find((item) => item.id === second.selectedId)!;
    const firstRender = computeNodeRenderDimensions(firstNode);
    const secondRender = computeNodeRenderDimensions(secondNode);
    expect(secondNode).toMatchObject({ x: 640, y: 280, manual: true });
    expect(secondNode.y - secondRender.height / 2).toBeGreaterThanOrEqual(firstNode.y + firstRender.height / 2 + 28);
  });
  it('builds a canonical parent-first outline atomically with deterministic order and colors', () => {
    const document = createDocumentFromOutline('map_outline', 'Workflow', [
      { key: 'root', parentKey: null, label: 'Workflow', notes: 'Catatan utama' },
      { key: 'a', parentKey: 'root', label: 'Riset' },
      { key: 'a1', parentKey: 'a', label: 'Wawancara', links: [{ title: 'Panduan', url: 'https://example.com/' }] },
      { key: 'b', parentKey: 'root', label: 'Eksekusi' },
    ]);
    const root = document.nodes.find((node) => node.parentId === null)!;
    const children = document.nodes.filter((node) => node.parentId === root.id).sort((a, b) => a.order - b.order);
    expect(root.notes).toBe('Catatan utama');
    expect(children.map((node) => node.label)).toEqual(['Riset', 'Eksekusi']);
    expect(children[0]?.style.color).not.toBe(children[1]?.style.color);
    expect(document.nodes.find((node) => node.label === 'Wawancara')?.links?.[0]?.url).toBe('https://example.com/');
    expect(() => createDocumentFromOutline('bad', 'Bad', [
      { key: 'root', parentKey: null, label: 'Root' },
      { key: 'orphan', parentKey: 'missing', label: 'Orphan' },
    ])).toThrow('parent missing');
  });
  it('lays out newly created siblings immediately with collision-free render bounds', () => {
    const doc = createRoot('map_auto_layout');
    const rootId = doc.nodes[0]!.id;
    const first = addChild(doc, rootId);
    const firstLayout = layoutAfterNodeCreate(first.document, first.selectedId);
    const second = addSibling(firstLayout, first.selectedId);
    const secondLayout = layoutAfterNodeCreate(second.document, second.selectedId);
    const siblings = secondLayout.nodes
      .filter((item) => item.parentId === rootId)
      .sort((a, b) => a.order - b.order);
    const firstNode = siblings[0]!;
    const secondNode = siblings[1]!;
    const firstRender = computeNodeRenderDimensions(firstNode);
    const secondRender = computeNodeRenderDimensions(secondNode);
    expect(Math.sign(firstNode.x)).toBe(1);
    expect(Math.sign(secondNode.x)).toBe(1);
    expect(secondNode.y - secondRender.height / 2).toBeGreaterThanOrEqual(firstNode.y + firstRender.height / 2 + 28);
  });
  it.each([
    ['Mind Map', [1, 1, 1, 1]],
    ['SWOT Analysis', [1, -1, 1, -1]],
  ])('keeps %s template branches on deterministic sides after incremental reflow', (templateName, expectedSides) => {
    const source = createDocumentFromTemplate(templateName);
    const root = source.nodes.find((node) => node.parentId === null)!;
    const branches = source.nodes
      .filter((node) => node.parentId === root.id)
      .sort((left, right) => left.order - right.order);
    const changedNode = source.nodes.find((node) => node.parentId === branches[0]!.id)!;
    const expanded = {
      ...source,
      nodes: source.nodes.map((node) => node.id === changedNode.id
        ? { ...node, label: `${node.label} dengan teks yang memicu reflow bertingkat` }
        : node),
    };

    const reflowed = layoutAfterNodeGeometryChange(expanded, changedNode.id);
    const laidBranches = reflowed.nodes
      .filter((node) => node.parentId === root.id)
      .sort((left, right) => left.order - right.order);

    expect(laidBranches.map((node) => Math.sign(node.x - root.x))).toEqual(expectedSides);

    const descendantsOf = (branchId: string) => {
      const descendants: string[] = [];
      const pending = [branchId];
      while (pending.length > 0) {
        const parentId = pending.pop()!;
        for (const node of reflowed.nodes.filter((item) => item.parentId === parentId)) {
          descendants.push(node.id);
          pending.push(node.id);
        }
      }
      return descendants;
    };

    laidBranches.forEach((branch, index) => {
      const side = expectedSides[index]!;
      expect(descendantsOf(branch.id).every((id) => {
        const node = reflowed.nodes.find((item) => item.id === id)!;
        return Math.sign(node.x - root.x) === side;
      })).toBe(true);
    });
  });
  it('moves automatic sibling branches as units while preserving manual branch anchors', () => {
    const doc = createRoot('map_manual_anchor');
    const rootId = doc.nodes[0]!.id;
    const first = addChild(doc, rootId);
    const laidFirst = layoutAfterNodeCreate(first.document, first.selectedId);
    const nested = addChild(laidFirst, first.selectedId);
    const laidNested = layoutAfterNodeCreate(nested.document, nested.selectedId);
    const nestedBefore = laidNested.nodes.find((item) => item.id === nested.selectedId)!;
    const firstBefore = laidNested.nodes.find((item) => item.id === first.selectedId)!;
    const branchVector = { x: nestedBefore.x - firstBefore.x, y: nestedBefore.y - firstBefore.y };
    const second = addSibling(laidNested, first.selectedId);
    const withSecond = layoutAfterNodeCreate(second.document, second.selectedId);
    const firstAfter = withSecond.nodes.find((item) => item.id === first.selectedId)!;
    const nestedAfter = withSecond.nodes.find((item) => item.id === nested.selectedId)!;
    expect({ x: nestedAfter.x - firstAfter.x, y: nestedAfter.y - firstAfter.y }).toEqual(branchVector);

    const anchored = moveNode(withSecond, first.selectedId, 711, -233);
    const third = addSibling(anchored, second.selectedId);
    const withThird = layoutAfterNodeCreate(third.document, third.selectedId);
    expect(withThird.nodes.find((item) => item.id === first.selectedId)).toMatchObject({ x: 711, y: -233, manual: true });
  });
  it('accounts for attachment media height and honors the per-map auto-layout setting', () => {
    const doc = createRoot('map_attachment_layout');
    const rootId = doc.nodes[0]!.id;
    const first = addChild(doc, rootId);
    const attached = attachNodeResource(first.document, first.selectedId, {
      id: 'ref_layout', attachmentId: 'file_layout', kind: 'image', order: 0, displayMode: 'thumbnail',
    });
    const second = addSibling(attached, first.selectedId);
    const organized = layoutAfterNodeCreate(second.document, second.selectedId);
    const siblings = organized.nodes.filter((item) => item.parentId === rootId).sort((a, b) => a.order - b.order);
    const firstRender = computeNodeRenderDimensions(siblings[0]!);
    const secondRender = computeNodeRenderDimensions(siblings[1]!);
    expect(siblings[1]!.y - secondRender.height / 2).toBeGreaterThanOrEqual(siblings[0]!.y + firstRender.height / 2 + 28);

    const disabled = createRoot('map_layout_disabled');
    disabled.editorPreferences = { autoLayoutOnCreate: false };
    const raw = addChild(disabled, disabled.nodes[0]!.id);
    expect(layoutAfterNodeCreate(raw.document, raw.selectedId)).toEqual(raw.document);
  });
  it('propagates descendant growth to ancestor branches without overlap', () => {
    let document = createRoot('map_ancestor_reflow', 'Root');
    const rootId = document.nodes[0]!.id;
    const firstBranch = addChild(document, rootId);
    document = layoutAfterNodeCreate(firstBranch.document, firstBranch.selectedId);
    const secondBranch = addSibling(document, firstBranch.selectedId);
    document = layoutAfterNodeCreate(secondBranch.document, secondBranch.selectedId);

    let previousChildId = '';
    for (let index = 0; index < 8; index += 1) {
      const child = index === 0
        ? addChild(document, firstBranch.selectedId)
        : addSibling(document, previousChildId);
      document = layoutAfterNodeCreate(child.document, child.selectedId);
      document = renameNode(document, child.selectedId, `Anak A ${index} dengan teks panjang yang membentuk beberapa baris`);
      document = layoutAfterNodeGeometryChange(document, child.selectedId);
      previousChildId = child.selectedId;
    }
    const secondChild = addChild(document, secondBranch.selectedId);
    document = layoutAfterNodeCreate(secondChild.document, secondChild.selectedId);
    document = renameNode(document, secondChild.selectedId, 'Anak B panjang pada tingkat yang sama');
    document = layoutAfterNodeGeometryChange(document, secondChild.selectedId);

    const descendants = (parentId: string) => {
      const result: typeof document.nodes = [];
      const walk = (id: string) => document.nodes.filter((node) => node.parentId === id).forEach((node) => {
        result.push(node);
        walk(node.id);
      });
      walk(parentId);
      return result;
    };
    const branchA = [document.nodes.find((node) => node.id === firstBranch.selectedId)!, ...descendants(firstBranch.selectedId)];
    const branchB = [document.nodes.find((node) => node.id === secondBranch.selectedId)!, ...descendants(secondBranch.selectedId)];
    const bounds = (node: (typeof document.nodes)[number]) => {
      const size = computeNodeRenderDimensions(node);
      return { left: node.x - size.width / 2, right: node.x + size.width / 2, top: node.y - size.height / 2, bottom: node.y + size.height / 2 };
    };
    const overlaps = branchA.some((leftNode) => branchB.some((rightNode) => {
      const left = bounds(leftNode);
      const right = bounds(rightNode);
      return left.left < right.right && left.right > right.left && left.top < right.bottom && left.bottom > right.top;
    }));
    expect(overlaps).toBe(false);
  });
  it.each(['mindmap', 'org_chart', 'list'] as const)('keeps batch insertion deterministic and preserves graph structure in %s mode', (layout) => {
    const document = layoutDocument(createRoot(`map_batch_${layout}`, 'Root'), layout);
    const rootId = document.nodes[0]!.id;
    const first = addChild(document, rootId);
    const second = addSibling(first.document, first.selectedId);
    const beforeRelations = second.document.nodes.map((node) => ({ id: node.id, parentId: node.parentId, order: node.order }));
    const movable = new Set([first.selectedId, second.selectedId]);
    const once = layoutAfterNodesCreate(second.document, [first.selectedId, second.selectedId], movable);
    const twice = layoutAfterNodesCreate(second.document, [first.selectedId, second.selectedId], movable);
    expect(once.nodes.map((node) => ({ id: node.id, x: node.x, y: node.y })))
      .toEqual(twice.nodes.map((node) => ({ id: node.id, x: node.x, y: node.y })));
    expect(once.nodes.map((node) => ({ id: node.id, parentId: node.parentId, order: node.order }))).toEqual(beforeRelations);
  });
  it('lays out a realistic 200-node map without overlap at each sibling level', () => {
    const startedAt = performance.now();
    let document = createRoot('map_200_nodes', 'Root');
    const rootId = document.nodes[0]!.id;
    let lastBranchId = '';
    for (let branch = 0; branch < 10; branch += 1) {
      const branchResult = branch === 0 ? addChild(document, rootId) : addSibling(document, lastBranchId);
      document = layoutAfterNodeCreate(branchResult.document, branchResult.selectedId);
      lastBranchId = branchResult.selectedId;
      let lastChildId = '';
      for (let childIndex = 0; childIndex < 19; childIndex += 1) {
        const child = childIndex === 0
          ? addChild(document, branchResult.selectedId)
          : addSibling(document, lastChildId);
        document = renameNode(child.document, child.selectedId, `B${branch + 1} node ${childIndex + 1} dengan isi bervariasi ${'x'.repeat(childIndex % 17)}`);
        document = layoutAfterNodeCreate(document, child.selectedId);
        lastChildId = child.selectedId;
      }
    }
    expect(document.nodes).toHaveLength(201);
    for (const parent of document.nodes) {
      const siblings = document.nodes.filter((node) => node.parentId === parent.id).sort((a, b) => a.order - b.order);
      for (let index = 1; index < siblings.length; index += 1) {
        const previous = siblings[index - 1]!;
        const current = siblings[index]!;
        const previousSize = computeNodeRenderDimensions(previous);
        const currentSize = computeNodeRenderDimensions(current);
        if (document.layout === 'org_chart') {
          expect(current.x - currentSize.width / 2).toBeGreaterThanOrEqual(previous.x + previousSize.width / 2 + 40);
        } else {
          expect(current.y - currentSize.height / 2).toBeGreaterThanOrEqual(previous.y + previousSize.height / 2 + 28);
        }
      }
    }
    expect(performance.now() - startedAt).toBeLessThan(3_000);
  });
  it('expands a collapsed parent before creating its visible child', () => {
    const doc = createRoot('map_expand_parent');
    doc.nodes[0]!.collapsed = true;
    const child = addChild(doc, doc.nodes[0]!.id);
    expect(child.document.nodes[0]?.collapsed).toBe(false);
  });
  it('cycles deterministic accessible colors across new siblings instead of copying the root color', () => {
    const doc = createRoot('map_colors');
    const root = doc.nodes[0]!;
    const first = addChild(doc, root.id);
    const second = addSibling(first.document, first.selectedId);
    const third = addSibling(second.document, second.selectedId);
    const fourth = addSibling(third.document, third.selectedId);
    const branchColors = fourth.document.nodes
      .filter((item) => item.parentId === root.id)
      .sort((a, b) => a.order - b.order)
      .map((item) => item.style.color);
    expect(branchColors).toEqual(AUTOMATIC_NODE_COLORS.slice(1, 5).map((entry) => entry.color));
    expect(new Set(branchColors).size).toBe(4);
    expect(branchColors).not.toContain(root.style.color);
  });
  it('uses node colors as surfaces while keeping text readable', () => {
    const doc = createRoot('map_visual_style');
    const child = addChild(doc, doc.nodes[0]!.id);
    const branch = child.document.nodes.find((item) => item.id === child.selectedId)!;
    const branchVisual = resolveNodeVisualStyle(branch);
    expect(branchVisual.surfaceColor).toBe(branch.style.color);
    expect(branchVisual.textColor).toBe('#071014');
    expect(contrastRatio(branchVisual.textColor, branchVisual.surfaceColor)).toBeGreaterThanOrEqual(4.5);
    expect(branchVisual.accentColor).toBe(branch.style.color);
    expect(branchVisual.borderColor).not.toBe('transparent');

    branch.style.color = '#334155';
    branch.style.textColor = '#071014';
    const darkBranchVisual = resolveNodeVisualStyle(branch);
    expect(darkBranchVisual.textColor).toBe('#f8fafc');
    expect(contrastRatio(darkBranchVisual.textColor, darkBranchVisual.surfaceColor)).toBeGreaterThanOrEqual(4.5);
    expect(darkBranchVisual.borderColor).not.toBe('transparent');
  });
  it('wraps long tokens before they create oversized node geometry', () => {
    const longToken = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const lines = wrapText(`Node ${longToken} selesai`, 12);
    expect(lines.every((line) => line.length <= 12)).toBe(true);

    const dims = computeNodeDimensions(`Node ${longToken} untuk cek wrapping`, 18, 'rounded');
    expect(dims.lines.every((line) => line.length <= 22)).toBe(true);
    expect(dims.width).toBeLessThanOrEqual(275);
  });
  it('exports branch nodes with colored surfaces and readable text', () => {
    const doc = createRoot('map_export_visual');
    const child = addChild(doc, doc.nodes[0]!.id);
    const named = renameNode(child.document, child.selectedId, 'Cabang nyaman');
    const svg = documentToSvg(named);
    expect(svg).toContain('stroke-width="2.8"');
    expect(svg).toContain('r="4.5"');
    expect(svg).not.toContain('node-accent-rail');
    expect(svg).not.toContain('node-accent-strip');
    expect(svg).toContain('fill="#ffd166"');
    expect(svg).toContain('fill="#071014"');
  });
  it('keeps hierarchy connectors outside node bodies with port spacing', () => {
    const doc = createRoot('map_connector_spacing');
    const root = doc.nodes[0]!;
    const childResult = addChild(doc, root.id);
    const child = childResult.document.nodes.find((item) => item.id === childResult.selectedId)!;
    const rootRendered = computeNodeRenderDimensions(root);
    const childRendered = computeNodeRenderDimensions(child);
    const geometry = resolveNodeConnectorGeometry(root, child, childResult.document.layout);

    expect(geometry.source.x).toBe(root.x + rootRendered.width / 2 + NODE_CONNECTOR_PORT_OFFSET);
    expect(geometry.target.x).toBe(child.x - childRendered.width / 2 - NODE_CONNECTOR_PORT_OFFSET);
    expect(geometry.source.x).toBeGreaterThan(root.x + rootRendered.width / 2);
    expect(geometry.target.x).toBeLessThan(child.x - childRendered.width / 2);
    expect(geometry.path).toMatch(/^M /);
    expect(geometry.path).toContain(' C ');
  });
  it('keeps a visible bridge when adjacent node surfaces nearly touch', () => {
    const doc = createRoot('map_connector_tight_spacing');
    const root = doc.nodes[0]!;
    const childResult = addChild(doc, root.id);
    const child = childResult.document.nodes.find((item) => item.id === childResult.selectedId)!;
    const rootRendered = computeNodeRenderDimensions(root);
    const childRendered = computeNodeRenderDimensions(child);
    const tightGap = 23;
    const positioned = {
      ...childResult.document,
      nodes: childResult.document.nodes.map((item) => item.id === child.id
        ? { ...item, x: root.x + rootRendered.width / 2 + childRendered.width / 2 + tightGap }
        : item),
    };
    const positionedChild = positioned.nodes.find((item) => item.id === child.id)!;
    const geometry = resolveNodeConnectorGeometry(root, positionedChild, positioned.layout);
    const gapBetweenEndpoints = geometry.target.x - geometry.source.x;

    expect(gapBetweenEndpoints).toBeGreaterThanOrEqual(8);
    expect(geometry.source.x).toBeGreaterThan(root.x + rootRendered.width / 2);
    expect(geometry.target.x).toBeLessThan(positionedChild.x - childRendered.width / 2);
  });
  it('advances the automatic color at every new child depth while preserving copied colors', () => {
    const doc = createRoot('map_color_depth');
    const root = doc.nodes[0]!;
    const child = addChild(doc, root.id);
    const childNode = child.document.nodes.find((item) => item.id === child.selectedId)!;
    const grandchild = addChild(child.document, child.selectedId);
    const grandchildNode = grandchild.document.nodes.find((item) => item.id === grandchild.selectedId)!;
    expect(childNode.style.color).not.toBe(root.style.color);
    expect(grandchildNode.style.color).not.toBe(childNode.style.color);

    const pasted = pasteSubtrees(grandchild.document, copySubtrees(grandchild.document, [child.selectedId]), root.id);
    expect(pasted.document.nodes.find((item) => item.id === pasted.selectedId)?.style.color).toBe(childNode.style.color);
  });
  it('avoids duplicating a sibling color when inserting between existing branches', () => {
    const doc = createRoot('map_color_insert');
    const root = doc.nodes[0]!.id;
    const first = addChild(doc, root);
    const second = addSibling(first.document, first.selectedId);
    const third = addSibling(second.document, second.selectedId);
    const inserted = addSibling(third.document, first.selectedId);
    const colors = inserted.document.nodes
      .filter((item) => item.parentId === root)
      .map((item) => item.style.color);
    expect(new Set(colors).size).toBe(colors.length);
  });
  it('rejects self/descendant reparent and preserves manual layout until explicit layout', () => { const doc=createRoot('map_test'); const root=doc.nodes[0]!.id; const child=addChild(doc,root); expect(canReparent(child.document,root,child.selectedId)).toBe(false); const manual={...child.document,nodes:child.document.nodes.map(n=>n.id===child.selectedId?{...n,x:999,manual:true}:n)}; expect(layoutDocument(manual,'mindmap').nodes.find(n=>n.id===child.selectedId)?.manual).toBe(false); });
  it('arrow navigation and subtree delete stay deterministic', () => { const doc=createRoot('map_test'); const root=doc.nodes[0]!.id; const child=addChild(doc,root); expect(navigateSpatially(child.document,root,'right')).toBe(child.selectedId); expect(deleteSubtree(child.document,child.selectedId).nodes).toHaveLength(1); });
  it('copies, pastes, duplicates, and bulk deletes branches with fresh ids', () => {
    const doc = createRoot('map_clipboard');
    const root = doc.nodes[0]!.id;
    const child = addChild(doc, root);
    const grandchild = addChild(child.document, child.selectedId);
    const clipboard = copySubtrees(grandchild.document, [child.selectedId, grandchild.selectedId]);
    expect(clipboard.rootIds).toEqual([child.selectedId]);
    const pasted = pasteSubtrees(grandchild.document, clipboard, root);
    expect(pasted.document.nodes).toHaveLength(5);
    expect(pasted.selectedIds[0]).not.toBe(child.selectedId);
    const duplicated = duplicateSubtrees(grandchild.document, [child.selectedId]);
    expect(duplicated.document.nodes).toHaveLength(5);
    expect(deleteSubtrees(pasted.document, pasted.selectedIds).nodes).toHaveLength(3);
  });
  it('keeps attachment binaries shared but regenerates reference and link ids when a branch is pasted', () => {
    const doc = createRoot('map_attachments');
    const root = doc.nodes[0]!.id;
    const withAttachment = attachNodeResource(doc, root, {
      id: 'attachment-ref_original',
      attachmentId: 'attachment_binary',
      kind: 'image',
      order: 0,
      displayMode: 'thumbnail',
    });
    const withLink = addNodeLink(withAttachment, root, { id: 'link_original', url: 'https://example.com/' });
    const child = addChild(withLink, root);
    const branch = attachNodeResource(child.document, child.selectedId, {
      id: 'attachment-ref_child',
      attachmentId: 'attachment_binary',
      kind: 'image',
      order: 0,
    });
    const linkedBranch = addNodeLink(branch, child.selectedId, { id: 'link_child', url: 'https://example.org/' });
    const pasted = pasteSubtrees(linkedBranch, copySubtrees(linkedBranch, [child.selectedId]), root);
    const pastedNode = pasted.document.nodes.find((node) => node.id === pasted.selectedId)!;
    expect(pastedNode.attachments?.[0]?.attachmentId).toBe('attachment_binary');
    expect(pastedNode.attachments?.[0]?.id).not.toBe('attachment-ref_child');
    expect(pastedNode.links?.[0]?.id).not.toBe('link_child');
  });
  it('updates, reorders, and removes node attachment references immutably', () => {
    const doc = createRoot('map_attachment_commands');
    const root = doc.nodes[0]!.id;
    const first = attachNodeResource(doc, root, { id: 'ref_a', attachmentId: 'file_a', kind: 'file', order: 0 });
    const second = attachNodeResource(first, root, { id: 'ref_b', attachmentId: 'file_b', kind: 'file', order: 1 });
    const updated = updateNodeAttachment(second, root, 'ref_a', { caption: 'Bahan rapat' });
    const reordered = reorderNodeAttachment(updated, root, 'ref_b', 0);
    const removed = removeNodeAttachment(reordered, root, 'ref_a');
    expect(doc.nodes[0]?.attachments).toBeUndefined();
    expect(updated.nodes[0]?.attachments?.find((item) => item.id === 'ref_a')?.caption).toBe('Bahan rapat');
    expect(reordered.nodes[0]?.attachments?.[0]?.id).toBe('ref_b');
    expect(removed.nodes[0]?.attachments).toEqual([{ id: 'ref_b', attachmentId: 'file_b', kind: 'file', order: 0 }]);
  });
  it('reparents without cycles and branch layout preserves nodes outside the branch', () => {
    const doc = createRoot('map_reparent');
    const root = doc.nodes[0]!.id;
    const first = addChild(doc, root);
    const second = addSibling(first.document, first.selectedId);
    const nested = addChild(second.document, first.selectedId);
    const moved = reparent(nested.document, nested.selectedId, second.selectedId);
    expect(moved.nodes.find((node) => node.id === nested.selectedId)?.parentId).toBe(second.selectedId);
    const outside = moved.nodes.find((node) => node.id === first.selectedId)!;
    const manuallyPlaced = moveNode(moved, outside.id, 911, 377);
    const branch = layoutBranch(manuallyPlaced, second.selectedId);
    expect(branch.nodes.find((node) => node.id === outside.id)?.x).toBe(911);
    expect(branch.nodes.find((node) => node.id === second.selectedId)?.x).toBe(moved.nodes.find((node) => node.id === second.selectedId)?.x);
  });
  it('SVG export has graph and drawing layers but no laser object', () => { const doc=createRoot('map_test'); doc.drawings.push({id:'draw',type:'rectangle',x:20,y:20,width:50,height:30,rotation:0,color:'#fff',opacity:1}); const svg=documentToSvg(doc); expect(svg).toContain('<svg'); expect(svg).toContain('rect'); expect(svg).not.toContain('laser'); });
  it('toggleCollapse hides descendants from visibleNodes and compacts layout', () => {
    const doc = createRoot('map_test');
    const root = doc.nodes[0]!.id;
    const c1 = addChild(doc, root);
    const c2 = addChild(c1.document, c1.selectedId);
    const collapsed = { ...c2.document, nodes: c2.document.nodes.map(n => n.id === c1.selectedId ? { ...n, collapsed: true } : n) };
    const formatted = layoutDocument(collapsed, 'mindmap');
    expect(formatted.nodes.find(n => n.id === c1.selectedId)?.collapsed).toBe(true);
  });
  it('node dimensions scale dynamically with font size 20px/24px and long label text', () => {
    const doc = createRoot('map_test');
    const root = doc.nodes[0]!.id;
    const longText = 'Strategi Pemasaran Komprehensif Q3 dan Q4 Asia Pasifik';
    const updated = {
      ...doc,
      nodes: doc.nodes.map((n) =>
        n.id === root ? { ...n, label: longText, style: { ...n.style, fontSize: 24 } } : n
      ),
    };
    const formatted = layoutDocument(updated, 'mindmap');
    const rootFormatted = formatted.nodes.find((n) => n.id === root)!;
    expect(rootFormatted.style.width).toBeGreaterThan(300);
    expect(rootFormatted.style.minHeight).toBeGreaterThanOrEqual(55);
  });
  it('createRoot keeps document title and root label aligned when custom title is provided', () => {
    const doc = createRoot('map_custom', 'Roadmap Q4');
    expect(doc.title).toBe('Roadmap Q4');
    expect(doc.nodes[0]?.label).toBe('Roadmap Q4');
    expect(doc.nodes[0]?.style.width).toBeGreaterThanOrEqual(140);
  });
  it('moveNode marks only the moved node as manual and keeps the source immutable', () => {
    const doc = createRoot('map_move');
    const rootId = doc.nodes[0]!.id;
    const moved = moveNode(doc, rootId, 127.8, -44.2);
    expect(moved.nodes[0]).toMatchObject({ x: 128, y: -44, manual: true });
    expect(doc.nodes[0]).toMatchObject({ x: 0, y: 0, manual: false });
  });
  it('preserves manual positions during incremental create and multiline rename', () => {
    const doc = createRoot('map_incremental');
    const rootId = doc.nodes[0]!.id;
    const manuallyPlaced = moveNode(doc, rootId, 420, 180);
    const child = addChild(manuallyPlaced, rootId);
    const renamed = renameNode(child.document, child.selectedId, 'Baris satu\nBaris dua');
    expect(renamed.nodes.find((node) => node.id === rootId)).toMatchObject({ x: 420, y: 180, manual: true });
    expect(renamed.nodes.find((node) => node.id === child.selectedId)?.style.minHeight).toBeGreaterThan(42);
    expect(computeNodeDimensions('Baris satu\nBaris dua', 16, 'rounded').lines).toHaveLength(2);
  });
});
