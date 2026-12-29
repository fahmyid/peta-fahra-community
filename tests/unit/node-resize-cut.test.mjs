import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoot, normalizeMapDocument, computeNodeSizing, computeNodeRenderDimensions, computeNodeTextLayout, measureNodeTextWidth, VISUAL_RECIPES } from '../../packages/document-schema/src/index.ts';
import { addChild, addSibling, resizeNode, resetNodeSize, renameNode, applyNodeStyle, applyVisualRecipe, copySubtrees, pasteSubtrees, moveSubtrees, addConnector } from '../../packages/editor-core/src/index.ts';
import { layoutDocument, layoutAfterNodeGeometryChanges } from '../../packages/layout-engine/src/index.ts';
import { documentToSvg } from '../../packages/drawing-engine/src/index.ts';

function fixture() {
  let doc = createRoot('manual-size', 'Root');
  const root = doc.nodes[0].id;
  const add = (parent, name) => {
    const result = addChild(doc, parent);
    doc = renameNode(result.document, result.selectedId, name);
    return result.selectedId;
  };
  const a = add(root, 'A');
  const b = add(root, 'B');
  const a1 = add(a, 'A1');
  const a2 = add(a, 'A2');
  const b1 = add(b, 'B1');
  return { doc, root, a, b, a1, a2, b1 };
}
const byId = (doc, id) => doc.nodes.find((node) => node.id === id);

test('manual size is optional, strict, durable, and reset restores automatic sizing', () => {
  const { doc, a } = fixture();
  assert.equal('sizeMode' in byId(normalizeMapDocument(doc), a).style, false);
  const resized = resizeNode(doc, a, 400, 180);
  const restored = normalizeMapDocument(JSON.parse(JSON.stringify(resized)));
  assert.equal(byId(restored, a).style.sizeMode, 'manual');
  assert.equal(byId(restored, a).style.width, 400);
  assert.equal(byId(doc, a).style.sizeMode, undefined);
  const reset = resetNodeSize(restored, a);
  assert.equal(byId(reset, a).style.sizeMode, undefined);
  assert.ok(byId(reset, a).style.width < 400);
  const invalid = structuredClone(resized);
  byId(invalid, a).style.sizeMode = 'unknown';
  assert.throws(() => normalizeMapDocument(invalid, { mode: 'strict' }));
});

test('resize rejects invalid numbers, unsupported bounds and unknown node without mutating input', () => {
  const { doc, a } = fixture();
  const snapshot = structuredClone(doc);
  for (const [w, h] of [[NaN, 80], [Infinity, 80], [79, 80], [2001, 80], [100, 41], [100, 2001]]) assert.throws(() => resizeNode(doc, a, w, h));
  assert.throws(() => resizeNode(doc, 'missing', 400, 100));
  assert.throws(() => resetNodeSize(doc, 'missing'));
  assert.deepEqual(doc, snapshot);
});

test('rename, shape/font, recipes and global layouts preserve user dimensions', () => {
  const { doc, a } = fixture();
  let next = resizeNode(doc, a, 400, 180);
  next = renameNode(next, a, 'A much longer replacement label');
  next = applyNodeStyle(next, [a], { fontSize: 24, shape: 'diamond' });
  // Recipe IDs are exercised through the public catalog below.
  for (const recipe of VISUAL_RECIPES) next = applyVisualRecipe(next, recipe.id, [a]);
  for (const layout of ['mindmap', 'org_chart', 'list']) {
    const laid = layoutDocument(next, layout);
    assert.deepEqual([byId(laid, a).style.width, byId(laid, a).style.minHeight, byId(laid, a).style.sizeMode], [400, 180, 'manual']);
  }
});

for (const shape of ['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud']) {
  test(`manual ${shape} wraps long multilingual text without shrinking or truncation`, () => {
    const { doc, a } = fixture();
    let next = resizeNode(doc, a, 80, 42);
    next = applyNodeStyle(next, [a], { shape, fontSize: 24 });
    next = renameNode(next, a, 'Long words WWWWWWWW\nالعربية 中文 日本語 😀 and another long line '.repeat(5));
    const item = byId(next, a);
    const dims = computeNodeSizing(item);
    const text = computeNodeTextLayout(item);
    assert.ok(dims.minHeight > 42);
    assert.equal(text.fontSize, 24);
    assert.equal(text.truncated, false);
    assert.equal(item.style.minHeight, 42);
    assert.equal(item.style.width, 80);
    assert.equal(computeNodeRenderDimensions(item).baseHeight, dims.minHeight);
  });
}

test('manual media bounds, copy and SVG use shared effective dimensions', () => {
  const { doc, a, b } = fixture();
  let next = resizeNode(doc, a, 400, 180);
  byId(next, a).links = [{ id: 'link-a', url: 'https://example.com/' }];
  const dims = computeNodeRenderDimensions(byId(next, a));
  assert.equal(dims.width, 400);
  assert.equal(dims.height, 312);
  const pasted = pasteSubtrees(next, copySubtrees(next, [a]), b);
  assert.deepEqual(byId(pasted.document, pasted.selectedId).style, byId(next, a).style);
  const svg = documentToSvg(next);
  assert.ok(svg.includes('width="400"'));
});

test('manual geometry reflow preserves another branch manually pinned in place', () => {
  const { doc, root, a, b } = fixture();
  const laid = layoutDocument(doc, 'mindmap');
  const pinned = byId(laid, b);
  pinned.manual = true;
  const before = { x: pinned.x, y: pinned.y };
  const resized = resizeNode(laid, root, 800, 300);
  const reflowed = layoutAfterNodeGeometryChanges(resized, [root]);
  assert.deepEqual({ x: byId(reflowed, b).x, y: byId(reflowed, b).y }, before);
  assert.equal(byId(reflowed, a).parentId, root);
});

test('atomic move preserves IDs, descendants, metadata and boundary connectors while opening destination', () => {
  const { doc, a, a1, b, b1 } = fixture();
  let next = resizeNode(doc, a, 400, 180);
  next = addConnector(next, a1, b1);
  byId(next, a).notes = 'Keep notes';
  byId(next, b).collapsed = true;
  const before = structuredClone(next);
  const moved = moveSubtrees(next, [a, a1], b);
  assert.equal(moved.moved, true);
  assert.deepEqual(moved.selectedIds, [a]);
  assert.equal(byId(moved.document, a).parentId, b);
  assert.equal(byId(moved.document, a1).parentId, a);
  assert.equal(byId(moved.document, a).notes, 'Keep notes');
  assert.deepEqual(byId(moved.document, a).style, byId(next, a).style);
  assert.deepEqual(moved.document.connectors, next.connectors);
  assert.equal(byId(moved.document, b).collapsed, false);
  assert.deepEqual(moved.document.nodes.map((n) => n.id), next.nodes.map((n) => n.id));
  assert.deepEqual(next, before);
});

test('multi-root move validates all sources before mutation and rejects root/self/descendant', () => {
  const { doc, root, a, b, a1 } = fixture();
  const before = structuredClone(doc);
  for (const [ids, target] of [[[a, b], a1], [[a], a], [[root, a], b], [[a, 'missing'], b], [[a], 'missing'], [[], b]]) assert.throws(() => moveSubtrees(doc, ids, target));
  assert.deepEqual(doc, before);
});

test('same-parent no-op returns unchanged document; mixed moves append stably and close old order gaps', () => {
  const { doc, a, b, a1, a2, b1 } = fixture();
  const noop = moveSubtrees(doc, [a1, a2], a);
  assert.equal(noop.moved, false);
  assert.equal(noop.document, doc);
  byId(doc, b1).order = 500;
  const result = moveSubtrees(doc, [b1, a2, a1], b);
  const kids = result.document.nodes.filter((n) => n.parentId === b).sort((x, y) => x.order - y.order);
  assert.deepEqual(kids.map((n) => n.id), [b1, a2, a1]);
  assert.deepEqual(kids.map((n) => n.order), [0, 1, 2]);
});

test('copy paste into a collapsed target opens it and regenerates all copied graph IDs', () => {
  const { doc, a, b, a1, a2 } = fixture();
  const next = addConnector(doc, a1, a2);
  byId(next, b).collapsed = true;
  const pasted = pasteSubtrees(next, copySubtrees(next, [a]), b);
  assert.equal(byId(pasted.document, b).collapsed, false);
  assert.notEqual(pasted.selectedId, a);
  const oldIds = new Set(next.nodes.map((n) => n.id));
  const newNodes = pasted.document.nodes.filter((n) => !oldIds.has(n.id));
  assert.equal(newNodes.length, 3);
  const relation = pasted.document.connectors.at(-1);
  assert.ok(newNodes.some((n) => n.id === relation.sourceId));
  assert.ok(newNodes.some((n) => n.id === relation.targetId));
});


test('fresh children and siblings do not inherit the source manual-sizing marker', () => {
  const { doc, a } = fixture();
  const manual = resizeNode(doc, a, 400, 180);
  for (const create of [addChild, addSibling]) {
    const result = create(manual, a);
    assert.equal(byId(result.document, result.selectedId).style.sizeMode, undefined);
    assert.equal(byId(result.document, a).style.sizeMode, 'manual');
  }
});


test('high-font manual sizing keeps even the widest glyph inside all shape content boxes', () => {
  const { doc, a } = fixture();
  for (const shape of ['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud']) {
    let next = resizeNode(doc, a, 80, 42);
    next = applyNodeStyle(next, [a], { shape, fontSize: 256 });
    next = renameNode(next, a, '😀中文WWW');
    const text = computeNodeTextLayout(byId(next, a));
    assert.equal(text.fontSize, 256, shape);
    assert.equal(text.truncated, false, shape);
    for (const line of text.lines) assert.ok(measureNodeTextWidth(line, text.fontSize) <= text.contentBox.width, shape);
  }
});
