import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VISUAL_RECIPES, DEFAULT_HIERARCHY_LINE, HIERARCHY_ARROW_MARKER,
  createRoot, normalizeMapDocument, computeNodeTextLayout, computeNodeRenderDimensions,
  computeDocumentSceneBounds,
  resolveMapVisualTokens, resolveNodeVisualStyle, resolveNodeConnectorGeometry,
  resolveHierarchyConnectorGeometry, resolveHierarchyLineStyle, hierarchyLineDasharray,
  hierarchyLineHaloWidth, resolveNodeBoundaryPoint,
} from '../../packages/document-schema/src/index.ts';
import {
  addChild, addSibling, renameNode, applyVisualRecipe, applyHierarchyLineStyle,
  resetNodeStylesToTheme, applyMapTheme, copySubtrees, pasteSubtrees,
} from '../../packages/editor-core/src/index.ts';
import { layoutDocument, layoutAfterNodeGeometryChanges } from '../../packages/layout-engine/src/index.ts';
import { documentToSvg, nodeShapeToSvgElement } from '../../packages/drawing-engine/src/index.ts';

function fixture() {
  let doc = createRoot('map_recipe_fixture', 'Strategi peluncuran');
  const root = doc.nodes[0].id;
  const branch = addChild(doc, root);
  doc = renameNode(branch.document, branch.selectedId, 'Keputusan anggaran dan persetujuan tim');
  const leaf = addChild(doc, branch.selectedId);
  doc = renameNode(leaf.document, leaf.selectedId, 'WWWW @@@ 漢字 💡');
  const other = addChild(doc, root);
  doc = renameNode(other.document, other.selectedId, 'Cabang manual');
  doc = layoutDocument(doc, 'mindmap');
  doc.nodes[3].manual = true;
  doc.nodes[3].x = 1040;
  doc.nodes[3].y = -480;
  doc.nodes[1].notes = 'Catatan yang tetap disimpan';
  doc.nodes[2].links = [{ id: 'link_keep', url: 'https://example.invalid/resource', title: 'Resource' }];
  doc.nodes[2].attachments = [{ id: 'ref_keep', attachmentId: 'file_keep', kind: 'file', order: 0, originalName: 'Rencana.pdf' }];
  return doc;
}

const content = (doc) => doc.nodes.map(({ style, hierarchyLine, visualRecipe, ...rest }) => rest);
const paths = ['curved', 'straight', 'elbow', 'rounded'];

test('ten distinct recipes cover existing shapes, hierarchy paths, patterns, and arrows without imposing colors', () => {
  assert.equal(VISUAL_RECIPES.length, 10);
  assert.equal(new Set(VISUAL_RECIPES.map((recipe) => JSON.stringify([recipe.styles, recipe.lines]))).size, 10);
  assert.deepEqual(new Set(VISUAL_RECIPES.flatMap((recipe) => Object.values(recipe.styles).map((style) => style.shape))), new Set(['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud']));
  assert.deepEqual(new Set(VISUAL_RECIPES.flatMap((recipe) => Object.values(recipe.lines).map((line) => line.path))), new Set(paths));
  assert.deepEqual(new Set(VISUAL_RECIPES.flatMap((recipe) => Object.values(recipe.lines).map((line) => line.pattern))), new Set(['solid', 'dashed', 'dotted']));
  for (const recipe of VISUAL_RECIPES) for (const style of Object.values(recipe.styles)) {
    assert.equal(Object.hasOwn(style, 'color'), false);
    assert.equal(Object.hasOwn(style, 'textColor'), false);
  }
});

test('legacy documents keep absent metadata and every curved non-arrow geometry exactly unchanged', () => {
  const doc = fixture();
  assert.deepEqual(normalizeMapDocument(doc), doc);
  for (const layout of ['mindmap', 'list', 'org_chart']) for (const [x, y] of [[380, 180], [-380, 180], [0, 320], [0, -320], [0, 0], [30, -25]]) {
    const parent = structuredClone(doc.nodes[0]);
    const child = { ...structuredClone(doc.nodes[1]), x, y };
    const line = resolveHierarchyLineStyle(doc, child);
    assert.deepEqual(line, DEFAULT_HIERARCHY_LINE);
    assert.deepEqual(resolveHierarchyConnectorGeometry(parent, child, layout, line), resolveNodeConnectorGeometry(parent, child, layout));
  }
});

test('strict normalization rejects unsafe line enums, booleans, finite bounds, and unknown recipe IDs', () => {
  const base = fixture();
  for (const patch of [{ path: 'url(javascript:evil)' }, { pattern: '1,100' }, { width: 0 }, { width: 6.1 }, { width: NaN }, { width: Infinity }, { arrow: 'yes' }]) {
    const doc = structuredClone(base);
    doc.nodes[1].hierarchyLine = { ...DEFAULT_HIERARCHY_LINE, ...patch };
    assert.throws(() => normalizeMapDocument(doc), /hierarchyLine/);
  }
  const doc = structuredClone(base);
  doc.nodes[1].visualRecipe = '__proto__';
  assert.throws(() => normalizeMapDocument(doc), /visualRecipe/);
  delete doc.nodes[1].visualRecipe;
  doc.editorPreferences.visualRecipe = '<svg onload=evil>';
  assert.throws(() => normalizeMapDocument(doc), /visualRecipe/);
  assert.throws(() => applyVisualRecipe(base, 'foreign-recipe', base.nodes.map((node) => node.id)), /tidak dikenal/);
});

test('legacy unknown preferences are omitted while materialized styles, safe lines, and null opt-outs survive', () => {
  const doc = fixture();
  doc.nodes[1].visualRecipe = 'future-recipe';
  doc.nodes[1].hierarchyLine = { path: 'future-path', pattern: 'future-pattern', width: Infinity, arrow: 'bad' };
  doc.nodes[2].visualRecipe = null;
  doc.editorPreferences.visualRecipe = 'future-recipe';
  const repaired = normalizeMapDocument(doc, { mode: 'legacy' });
  assert.equal(repaired.nodes[1].visualRecipe, undefined);
  assert.equal(repaired.editorPreferences.visualRecipe, undefined);
  assert.equal(repaired.nodes[2].visualRecipe, null);
  assert.deepEqual(repaired.nodes[1].hierarchyLine, DEFAULT_HIERARCHY_LINE);
  assert.deepEqual(repaired.nodes.map((node) => node.style), doc.nodes.map((node) => node.style));
});

test('effective incoming edge style cascades node override, document default, then canonical legacy default', () => {
  const doc = fixture();
  doc.hierarchyLine = { path: 'elbow', pattern: 'dashed', width: 3 };
  assert.deepEqual(resolveHierarchyLineStyle(doc, doc.nodes[1]), { ...doc.hierarchyLine, arrow: false });
  doc.nodes[1].hierarchyLine = { path: 'straight', pattern: 'dotted', width: 1, arrow: true };
  assert.deepEqual(resolveHierarchyLineStyle(doc, doc.nodes[1]), doc.nodes[1].hierarchyLine);
  assert.equal(hierarchyLineDasharray({ ...DEFAULT_HIERARCHY_LINE, pattern: 'dashed', width: 2 }), '6,4');
  assert.equal(hierarchyLineDasharray({ ...DEFAULT_HIERARCHY_LINE, pattern: 'dotted', width: 2 }), '0,5.2');
  assert.equal(hierarchyLineDasharray(DEFAULT_HIERARCHY_LINE), undefined);
  assert.equal(hierarchyLineHaloWidth(DEFAULT_HIERARCHY_LINE), 7);
});

test('recipes materialize shapes and incoming lines while preserving themes, colors, graph, content, and manual coordinates', () => {
  const original = fixture();
  const snapshot = structuredClone(original);
  for (const recipe of VISUAL_RECIPES) {
    const applied = applyVisualRecipe(original, recipe.id, original.nodes.map((node) => node.id), { setAsDefault: true });
    assert.deepEqual(content(applied), content(original));
    assert.equal(applied.theme, original.theme);
    assert.deepEqual(applied.nodes.map(({ style }) => [style.color, style.textColor]), original.nodes.map(({ style }) => [style.color, style.textColor]));
    assert.equal(applied.editorPreferences.visualRecipe, recipe.id);
    for (const [index, role] of [[0, 'root'], [1, 'branch'], [2, 'leaf'], [3, 'branch']]) {
      const node = applied.nodes[index];
      assert.equal(node.style.shape, recipe.styles[role].shape);
      assert.equal(node.style.preset, recipe.styles[role].preset);
      assert.equal(node.visualRecipe, recipe.id);
      if (role !== 'root') assert.deepEqual(node.hierarchyLine, recipe.lines[role]);
      const layout = computeNodeTextLayout(node);
      assert.equal(layout.fontSize, node.style.fontSize);
      assert.equal(layout.truncated, false);
    }
    assert.deepEqual(normalizeMapDocument(normalizeMapDocument(applied)), applied);
    assert.deepEqual(original, snapshot);
  }
});

test('scoped recipe and manual line commands never expand scope or replace global default accidentally', () => {
  const original = fixture();
  const full = applyVisualRecipe(original, 'technical', original.nodes.map((node) => node.id), { setAsDefault: true });
  const selectedId = full.nodes[2].id;
  const scoped = applyVisualRecipe(full, 'orbit', [selectedId]);
  assert.equal(scoped.editorPreferences.visualRecipe, 'technical');
  assert.deepEqual(scoped.nodes.filter((node) => node.id !== selectedId), full.nodes.filter((node) => node.id !== selectedId));
  assert.throws(() => applyVisualRecipe(full, 'flow', [selectedId], { setAsDefault: true }), /seluruh peta/);
  const manual = applyHierarchyLineStyle(scoped, [selectedId, scoped.nodes[0].id], { path: 'rounded', pattern: 'dotted', width: 4, arrow: true });
  assert.deepEqual(manual.nodes[0], scoped.nodes[0]);
  assert.deepEqual(manual.nodes.filter((node) => node.id !== selectedId), scoped.nodes.filter((node) => node.id !== selectedId));
  assert.deepEqual(manual.nodes[2].hierarchyLine, { path: 'rounded', pattern: 'dotted', width: 4, arrow: true });
  assert.deepEqual(content(manual), content(full));
});

test('new child, sibling, and deeper descendants inherit the chosen recipe using their actual global role', () => {
  for (const recipe of VISUAL_RECIPES) {
    let doc = createRoot(`map_inherit_${recipe.id}`, 'Root');
    doc = applyVisualRecipe(doc, recipe.id, doc.nodes.map((node) => node.id), { setAsDefault: true });
    const branch = addChild(doc, doc.nodes[0].id);
    const leaf = addChild(branch.document, branch.selectedId);
    const sibling = addSibling(leaf.document, branch.selectedId, 'Sibling');
    assert.equal(sibling.document.nodes[1].style.shape, recipe.styles.branch.shape);
    assert.equal(sibling.document.nodes[2].style.shape, recipe.styles.leaf.shape);
    assert.equal(sibling.document.nodes[3].style.shape, recipe.styles.branch.shape);
    for (const node of sibling.document.nodes.slice(1)) assert.equal(node.visualRecipe, recipe.id);
    assert.deepEqual(sibling.document.nodes[2].hierarchyLine, recipe.lines.leaf);
  }
});

test('partial reset stops inherited recipes for future children/siblings without changing other branches or defaults', () => {
  let doc = fixture();
  doc = applyVisualRecipe(doc, 'flow', doc.nodes.map((node) => node.id), { setAsDefault: true });
  doc.hierarchyLine = { path: 'straight', pattern: 'dotted', width: 1 };
  const before = structuredClone(doc);
  const reset = resetNodeStylesToTheme(doc, [doc.nodes[1].id]);
  assert.equal(reset.nodes[1].visualRecipe, null);
  assert.equal(reset.nodes[1].hierarchyLine, undefined);
  assert.equal(reset.editorPreferences.visualRecipe, 'flow');
  assert.deepEqual(reset.nodes[3], before.nodes[3]);
  const child = addChild(reset, reset.nodes[1].id).document.nodes.at(-1);
  assert.equal(child.visualRecipe, null);
  assert.equal(child.hierarchyLine, undefined);
  assert.deepEqual(resolveHierarchyLineStyle(reset, child), { ...doc.hierarchyLine, arrow: false });
  const sibling = addSibling(reset, reset.nodes[2].id, 'After reset').document.nodes.at(-1);
  assert.equal(sibling.visualRecipe, 'flow');
  const all = resetNodeStylesToTheme(doc, doc.nodes.map((node) => node.id));
  assert.equal(all.editorPreferences.visualRecipe, undefined);
  assert.ok(all.nodes.every((node) => node.visualRecipe === undefined && node.hierarchyLine === undefined));
});

test('reset opt-outs propagate through repeated siblings, descendants, and pasted opt-out branches', () => {
  let doc = createRoot('map_reset_chain', 'Root');
  doc = applyVisualRecipe(doc, 'decision', doc.nodes.map((node) => node.id), { setAsDefault: true });
  const branch = addChild(doc, doc.nodes[0].id);
  doc = resetNodeStylesToTheme(branch.document, [branch.selectedId]);
  const first = addSibling(doc, branch.selectedId, 'Theme sibling 1');
  const second = addSibling(first.document, first.selectedId, 'Theme sibling 2');
  const child = addChild(second.document, first.selectedId);
  const grandchild = addChild(child.document, child.selectedId);
  for (const id of [first.selectedId, second.selectedId, child.selectedId, grandchild.selectedId]) {
    const node = grandchild.document.nodes.find((item) => item.id === id);
    assert.equal(node.visualRecipe, null);
    assert.equal(node.style.shape, 'rounded');
    assert.equal(node.hierarchyLine, undefined);
  }
  assert.equal(grandchild.document.editorPreferences.visualRecipe, 'decision');
  const pasted = pasteSubtrees(grandchild.document, copySubtrees(grandchild.document, [first.selectedId]), grandchild.document.nodes[0].id);
  const pastedRoot = pasted.document.nodes.find((node) => node.id === pasted.selectedId);
  assert.equal(pastedRoot.visualRecipe, null);
  const next = addSibling(pasted.document, pastedRoot.id, 'Theme sibling after paste');
  const below = addChild(next.document, next.selectedId);
  assert.equal(below.document.nodes.find((node) => node.id === next.selectedId).visualRecipe, null);
  assert.equal(below.document.nodes.find((node) => node.id === below.selectedId).visualRecipe, null);
  assert.equal(below.document.nodes.find((node) => node.id === below.selectedId).style.shape, 'rounded');
});

test('an explicit nested recipe wins over an ancestor opt-out for new siblings and descendants', () => {
  let doc = fixture();
  doc = applyVisualRecipe(doc, 'flow', doc.nodes.map((node) => node.id), { setAsDefault: true });
  const parentId = doc.nodes[1].id;
  const currentId = doc.nodes[2].id;
  doc = resetNodeStylesToTheme(doc, [parentId]);
  doc = applyVisualRecipe(doc, 'decision', [currentId]);
  const sibling = addSibling(doc, currentId, 'Explicit Decision sibling');
  const below = addChild(sibling.document, sibling.selectedId);
  for (const id of [sibling.selectedId, below.selectedId]) {
    assert.equal(below.document.nodes.find((node) => node.id === id).visualRecipe, 'decision');
  }
  assert.equal(below.document.nodes.find((node) => node.id === parentId).visualRecipe, null);
  assert.equal(below.document.editorPreferences.visualRecipe, 'flow');
});

test('copy/paste preserves materialized recipe and incoming line metadata through parent/id changes', () => {
  const doc = fixture();
  const applied = applyVisualRecipe(doc, 'decision', doc.nodes.map((node) => node.id));
  const clipboard = copySubtrees(applied, [applied.nodes[1].id]);
  const pasted = pasteSubtrees(applied, clipboard, applied.nodes[3].id);
  const original = clipboard.nodes;
  const added = pasted.document.nodes.slice(applied.nodes.length);
  assert.deepEqual(added.map((node) => node.style), original.map((node) => node.style));
  assert.deepEqual(added.map((node) => node.hierarchyLine), original.map((node) => node.hierarchyLine));
  assert.deepEqual(added.map((node) => node.visualRecipe), original.map((node) => node.visualRecipe));
  assert.notEqual(added[0].id, original[0].id);
  assert.equal(added[0].parentId, applied.nodes[3].id);
  assert.deepEqual(normalizeMapDocument(pasted.document).nodes, pasted.document.nodes);
});

test('hierarchy paths stay finite and new path controls fit scene bounds in every direction and overlap case', () => {
  const doc = fixture();
  for (const path of paths) for (const layout of ['mindmap', 'org_chart', 'list']) for (const [x, y] of [[420, 170], [-420, -170], [180, 420], [-180, -420], [0, 0], [20, -15]]) for (const arrow of [false, true]) {
    const parent = { ...doc.nodes[0], x: 0, y: 0 };
    const target = { ...doc.nodes[1], x, y };
    const style = { path, pattern: 'solid', width: 2, arrow };
    const geometry = resolveHierarchyConnectorGeometry(parent, target, layout, style);
    assert.ok(!/NaN|Infinity|undefined/.test(geometry.path));
    assert.ok([geometry.source.x, geometry.source.y, geometry.target.x, geometry.target.y].every(Number.isFinite));
    assert.ok(geometry.path.startsWith(`M ${geometry.source.x} ${geometry.source.y}`));
    if (path !== 'curved' || arrow) {
      const bounds = computeDocumentSceneBounds({ ...doc, nodes: [parent, target] }, { padding: 0, includeConnectors: false, includeDrawings: false });
      const numbers = geometry.path.match(/-?\d+(?:\.\d+)?/g).map(Number);
      for (let index = 0; index < numbers.length; index += 2) {
        assert.ok(numbers[index] >= bounds.minX - 0.02 && numbers[index] <= bounds.maxX + 0.02, `${path}/${layout} x within fit bounds`);
        assert.ok(numbers[index + 1] >= bounds.minY - 0.02 && numbers[index + 1] <= bounds.maxY + 0.02, `${path}/${layout} y within fit bounds`);
      }
    }
    if (arrow) {
      const rendered = computeNodeRenderDimensions(target);
      const centerY = target.y + rendered.labelCenterOffsetY;
      const side = layout === 'org_chart' ? target.y >= parent.y ? 1 : -1 : target.x >= parent.x ? 1 : -1;
      const expected = resolveNodeBoundaryPoint(target, layout === 'org_chart'
        ? { x: target.x, y: centerY - side * (rendered.baseHeight + 1) }
        : { x: target.x - side * (rendered.width + 1), y: centerY });
      assert.ok(Math.abs(expected.x - geometry.target.x) <= 0.01);
      assert.ok(Math.abs(expected.y - geometry.target.y) <= 0.01);
    }
  }
});

test('recipe geometry reflows automatic corridors but preserves manual branches and disabled layout', () => {
  const doc = fixture();
  const applied = applyVisualRecipe(doc, 'decision', doc.nodes.map((node) => node.id));
  const reflowed = layoutAfterNodeGeometryChanges(applied, applied.nodes.map((node) => node.id));
  assert.deepEqual(reflowed.nodes[3], applied.nodes[3]);
  assert.deepEqual(layoutAfterNodeGeometryChanges(applied, applied.nodes.map((node) => node.id)).nodes, reflowed.nodes);
  applied.editorPreferences.autoLayoutOnCreate = false;
  assert.deepEqual(layoutAfterNodeGeometryChanges(applied, applied.nodes.map((node) => node.id)).nodes, applied.nodes);
});

test('catalogue underline shapes have a visible rendered stroke in both modes', () => {
  for (const recipe of VISUAL_RECIPES) for (const role of ['root', 'branch', 'leaf']) {
    if (recipe.styles[role].shape !== 'underline') continue;
    for (const mode of ['light', 'dark']) {
      const node = fixture().nodes[role === 'root' ? 0 : role === 'branch' ? 1 : 2];
      node.style = { ...node.style, ...recipe.styles[role] };
      const visual = resolveNodeVisualStyle(node, resolveMapVisualTokens('minimal', mode));
      const rendered = nodeShapeToSvgElement({ shape: 'underline', x: 0, y: 0, width: node.style.width, height: node.style.minHeight, fill: visual.surfaceColor, stroke: visual.borderColor, strokeWidth: visual.strokeWidth });
      assert.notEqual(rendered.attributes.stroke, 'transparent');
      assert.notEqual(rendered.attributes.stroke, 'none');
      assert.ok(Number(rendered.attributes['stroke-width']) > 0);
    }
  }
});

test('SVG uses the shared per-child path, dash, width, canonical arrow marker, and mode-independent materialized recipes', () => {
  for (const recipe of VISUAL_RECIPES) {
    const doc = fixture();
    const applied = applyVisualRecipe(doc, recipe.id, doc.nodes.map((node) => node.id));
    const unrelatedTheme = applyMapTheme(applied, 'ocean');
    assert.deepEqual(unrelatedTheme.nodes, applied.nodes);
    for (const mode of ['light', 'dark']) {
      const svg = documentToSvg(applied, { colorMode: mode });
      assert.ok(svg.includes(`markerWidth="${HIERARCHY_ARROW_MARKER.width}"`));
      assert.ok(svg.includes(`refX="${HIERARCHY_ARROW_MARKER.refX}"`));
      for (const child of applied.nodes.filter((node) => node.parentId)) {
        const parent = applied.nodes.find((node) => node.id === child.parentId);
        const line = resolveHierarchyLineStyle(applied, child);
        const geometry = resolveHierarchyConnectorGeometry(parent, child, applied.layout, line);
        const path = svg.match(new RegExp(`<path data-hierarchy-node-id="${child.id}"[^>]*>`))[0];
        assert.ok(path.includes(`d="${geometry.path}"`));
        assert.ok(path.includes(`stroke-width="${line.width}"`));
        if (hierarchyLineDasharray(line)) assert.ok(path.includes(`stroke-dasharray="${hierarchyLineDasharray(line)}"`));
        assert.equal(path.includes('marker-end='), line.arrow);
      }
      const noProvenance = structuredClone(applied);
      delete noProvenance.editorPreferences.visualRecipe;
      noProvenance.nodes.forEach((node) => delete node.visualRecipe);
      assert.equal(documentToSvg(noProvenance, { colorMode: mode }), svg);
    }
  }
});
