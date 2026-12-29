import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NODE_COLOR_SWATCHES, THEME_CATALOG, createRoot, normalizeMapDocument,
  resolveMapVisualTokens, resolveNodeVisualStyle, resolveThemeNodeStyle, contrastRatio,
} from '../../packages/document-schema/src/index.ts';
import {
  AUTOMATIC_NODE_COLORS, addChild, addSibling, applyNodeStyle, applyVisualRecipe,
  setChildColorInheritance, resetNodeColors, resetNodeStylesToTheme, copySubtrees, pasteSubtrees,
} from '../../packages/editor-core/src/index.ts';
import { documentToSvg } from '../../packages/drawing-engine/src/index.ts';

const swatch = (id) => NODE_COLOR_SWATCHES.find((item) => item.id === id);
const colors = (node) => ({ color: node.style.color, textColor: node.style.textColor });
const selected = (result) => result.document.nodes.find((node) => node.id === result.selectedId);
function fixture(theme = 'minimal') {
  let doc = createRoot('map_node_colors', 'Root', theme);
  const branch = addChild(doc, doc.nodes[0].id);
  const leaf = addChild(branch.document, branch.selectedId);
  doc = leaf.document;
  return { doc, rootId: doc.nodes[0].id, branchId: branch.selectedId, leafId: leaf.selectedId };
}
function withoutColors(doc) {
  const copy = structuredClone(doc);
  delete copy.updatedAt;
  for (const node of copy.nodes) { delete node.style.color; delete node.style.textColor; }
  return copy;
}

test('shared eleven swatches retain existing manual identities and exact legacy automatic sequence', () => {
  assert.equal(NODE_COLOR_SWATCHES.length, 11);
  assert.equal(new Set(NODE_COLOR_SWATCHES.map((item) => item.id)).size, 11);
  assert.equal(new Set(NODE_COLOR_SWATCHES.map((item) => item.color)).size, 11);
  assert.deepEqual(NODE_COLOR_SWATCHES.slice(0, 8).map((item) => item.label), ['Teal', 'Gold', 'Sky', 'Mint', 'Coral', 'Lavender', 'Ruby', 'Slate']);
  assert.deepEqual(AUTOMATIC_NODE_COLORS.map((item) => item.color), ['#00b8a9', '#ffd166', '#8aa1f1', '#7ee787', '#c084fc', '#f6ad55', '#ff6b6b', '#334155']);
  for (const value of AUTOMATIC_NODE_COLORS) assert.deepEqual(colors({ style: NODE_COLOR_SWATCHES.find((item) => item.color === value.color) }), value);
});

test('optional child-color policy roundtrips true and false while missing legacy fields stay absent', () => {
  const { doc, branchId } = fixture();
  assert.deepEqual(normalizeMapDocument(doc), doc);
  assert.ok(doc.nodes.every((node) => !Object.hasOwn(node, 'inheritChildColor')));
  for (const enabled of [true, false]) {
    const changed = setChildColorInheritance(doc, [branchId], enabled);
    for (const mode of ['strict', 'legacy']) {
      const normalized = normalizeMapDocument(JSON.parse(JSON.stringify(changed)), { mode });
      assert.equal(normalized.nodes.find((node) => node.id === branchId).inheritChildColor, enabled);
      assert.deepEqual(normalizeMapDocument(normalized), normalized);
    }
  }
});

test('strict writes reject nonboolean inheritance and legacy repairs it without executable or coerced data', () => {
  for (const value of ['true', 1, null, {}, [], '<svg onload=evil>']) {
    const { doc } = fixture();
    doc.nodes[1].inheritChildColor = value;
    assert.throws(() => normalizeMapDocument(doc), /inheritChildColor/);
    const repaired = normalizeMapDocument(doc, { mode: 'legacy' });
    assert.equal(repaired.nodes[1].inheritChildColor, false);
    assert.deepEqual(repaired.nodes[1].style, doc.nodes[1].style);
  }
  assert.throws(() => setChildColorInheritance(fixture().doc, [], 'true'), /boolean/);
});

test('the scoped policy transaction preserves every existing node color and all other document values', () => {
  const { doc, branchId } = fixture();
  const before = structuredClone(doc);
  const next = setChildColorInheritance(doc, [branchId, 'missing-id'], true);
  const expected = structuredClone(before);
  expected.updatedAt = next.updatedAt;
  expected.nodes.find((node) => node.id === branchId).inheritChildColor = true;
  assert.deepEqual(next, expected);
  assert.deepEqual(doc, before);
});

test('missing or false policy preserves legacy automatic colors and new-theme defaults', () => {
  for (const enabled of [undefined, false]) for (const theme of ['minimal', 'paper']) {
    let doc = createRoot(`map_default_${theme}`, 'Root', theme);
    if (enabled !== undefined) doc = setChildColorInheritance(doc, [doc.nodes[0].id], enabled);
    doc = applyNodeStyle(doc, [doc.nodes[0].id], { color: '#ef4444', textColor: '#ffffff' });
    const child = selected(addChild(doc, doc.nodes[0].id));
    assert.equal(child.inheritChildColor, undefined);
    assert.equal(child.style.color, theme === 'minimal' ? '#ffd166' : resolveThemeNodeStyle(theme, 'branch').color);
  }
});

test('opted-in children copy actual parent colors, propagate policy, and leave existing descendants unchanged', () => {
  const { doc, rootId, branchId } = fixture();
  const before = structuredClone(doc);
  const recolored = applyNodeStyle(setChildColorInheritance(doc, [branchId], true), [branchId], { color: '#ef4444', textColor: '#ffffff' });
  const child = addChild(recolored, branchId);
  const grandchild = addChild(child.document, child.selectedId);
  for (const result of [child, grandchild]) {
    assert.deepEqual(colors(selected(result)), { color: '#ef4444', textColor: '#ffffff' });
    assert.equal(selected(result).inheritChildColor, true);
  }
  assert.deepEqual(grandchild.document.nodes.find((node) => node.id === rootId), before.nodes[0]);
  assert.deepEqual(grandchild.document.nodes[2], before.nodes[2]);
  assert.deepEqual(doc, before);
});

test('new siblings consult their actual parent rather than the selected sibling color or policy', () => {
  let { doc, rootId, branchId } = fixture();
  doc = setChildColorInheritance(doc, [rootId], true);
  doc = applyNodeStyle(doc, [rootId], { color: '#57b8f4', textColor: '#071014' });
  doc = applyNodeStyle(setChildColorInheritance(doc, [branchId], false), [branchId], { color: '#ef4444', textColor: '#ffffff' });
  const sibling = selected(addSibling(doc, branchId, 'Sibling'));
  assert.deepEqual(colors(sibling), colors(doc.nodes[0]));
  assert.equal(sibling.inheritChildColor, true);
  const optedOutParent = setChildColorInheritance(doc, [rootId], false);
  const optedInSibling = setChildColorInheritance(optedOutParent, [branchId], true);
  assert.equal(selected(addSibling(optedInSibling, branchId)).inheritChildColor, undefined);
});

test('an explicit parent opt-out stops inherited colors below a recipe without losing its visual design', () => {
  let doc = createRoot('map_recipe_color', 'Root', 'paper');
  doc = applyVisualRecipe(doc, 'decision', doc.nodes.map((node) => node.id), { setAsDefault: true });
  doc = setChildColorInheritance(doc, [doc.nodes[0].id], true);
  doc = applyNodeStyle(doc, [doc.nodes[0].id], { color: '#ef4444', textColor: '#ffffff' });
  const branch = addChild(doc, doc.nodes[0].id);
  assert.deepEqual(colors(selected(branch)), colors(doc.nodes[0]));
  assert.equal(selected(branch).style.shape, 'hexagon');
  const optedOut = setChildColorInheritance(branch.document, [branch.selectedId], false);
  const leaf = selected(addChild(optedOut, branch.selectedId));
  assert.equal(leaf.inheritChildColor, undefined);
  assert.equal(leaf.style.color, resolveThemeNodeStyle('paper', 'leaf').color);
  assert.equal(leaf.visualRecipe, 'decision');
  assert.equal(leaf.style.shape, 'rounded');
  assert.equal(leaf.hierarchyLine.arrow, true);
});

test('color-only reset preserves geometry, presets, recipe, lines, inheritance, content, and nonselected nodes', () => {
  const { doc: base, branchId } = fixture('paper');
  let doc = applyVisualRecipe(base, 'decision', base.nodes.map((node) => node.id), { setAsDefault: true });
  doc = setChildColorInheritance(doc, [branchId], true);
  doc = applyNodeStyle(doc, [branchId], { color: '#ef4444', textColor: '#ffffff', preset: 'text', shape: 'cloud', fontSize: 24 });
  const branch = doc.nodes.find((node) => node.id === branchId);
  Object.assign(branch, { x: 822, y: -180, manual: true, notes: 'Keep notes', links: [{ id: 'link', url: 'https://example.invalid', title: 'Keep link' }] });
  const before = structuredClone(doc);
  const reset = resetNodeColors(doc, [branchId]);
  assert.deepEqual(withoutColors(reset), withoutColors(before));
  assert.deepEqual(colors(reset.nodes.find((node) => node.id === branchId)), colors({ style: resolveThemeNodeStyle('paper', 'branch') }));
  assert.deepEqual(reset.nodes.filter((node) => node.id !== branchId), before.nodes.filter((node) => node.id !== branchId));
  assert.deepEqual(doc, before);
});

test('full style reset clears only scoped child-color policies, and a full-map reset clears every policy', () => {
  const { doc: base, branchId } = fixture('paper');
  const doc = setChildColorInheritance(base, base.nodes.map((node) => node.id), true);
  const scoped = resetNodeStylesToTheme(doc, [branchId]);
  assert.equal(scoped.nodes[0].inheritChildColor, true);
  assert.equal(scoped.nodes[1].inheritChildColor, undefined);
  assert.equal(scoped.nodes[2].inheritChildColor, true);
  const nextChild = selected(addChild(scoped, branchId));
  assert.equal(nextChild.inheritChildColor, undefined);
  assert.equal(nextChild.style.color, resolveThemeNodeStyle('paper', 'leaf').color);
  assert.ok(resetNodeStylesToTheme(doc, doc.nodes.map((node) => node.id)).nodes.every((node) => !Object.hasOwn(node, 'inheritChildColor')));
});

test('copy/paste and document JSON import retain policy and materialized colors without applying parent colors retroactively', () => {
  const { doc: base, branchId, rootId } = fixture();
  let doc = setChildColorInheritance(base, [branchId], true);
  doc = applyNodeStyle(doc, [branchId], { color: '#ef4444', textColor: '#ffffff' });
  const clipboard = copySubtrees(doc, [branchId]);
  const pasted = pasteSubtrees(doc, clipboard, rootId);
  const imported = normalizeMapDocument(JSON.parse(JSON.stringify(pasted.document)));
  const branch = imported.nodes.find((node) => node.id === pasted.selectedId);
  assert.equal(branch.inheritChildColor, true);
  assert.deepEqual(colors(branch), colors(doc.nodes[1]));
  const child = selected(addChild(imported, branch.id));
  assert.deepEqual(colors(child), colors(branch));
  assert.equal(child.inheritChildColor, true);
});

test('Text renders selected hues distinctly and every shared swatch stays readable in all themes, modes, and shapes', () => {
  const shapes = ['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud'];
  for (const theme of THEME_CATALOG) for (const mode of ['light', 'dark']) {
    const tokens = resolveMapVisualTokens(theme.id, mode);
    const resolved = [];
    for (const color of NODE_COLOR_SWATCHES) for (const shape of shapes) {
      const node = createRoot('map_text', 'Colored label', theme.id).nodes[0];
      node.style = { ...node.style, color: color.color, textColor: color.textColor, preset: 'text', shape };
      const visual = resolveNodeVisualStyle(node, tokens);
      assert.equal(visual.surfaceColor, 'transparent');
      assert.equal(visual.strokeWidth, 0);
      assert.ok(contrastRatio(visual.textColor, tokens.canvas) >= 4.5, `${theme.id}/${mode}/${color.id}/${shape}`);
      if (shape === 'rounded') resolved.push(visual.textColor);
    }
    assert.notEqual(resolved[0], resolved[1], `${theme.id}/${mode} Teal differs from Gold`);
  }
});

test('SVG shares colored Text resolution in both modes while retaining source colors and safe export attributes', () => {
  for (const mode of ['light', 'dark']) for (const color of [swatch('teal'), swatch('gold')]) {
    const doc = createRoot('map_export_color', 'Colored label');
    doc.nodes[0].style = { ...doc.nodes[0].style, color: color.color, textColor: color.textColor, preset: 'text' };
    doc.nodes[0].inheritChildColor = true;
    const before = structuredClone(doc);
    const expected = resolveNodeVisualStyle(doc.nodes[0], resolveMapVisualTokens(doc.theme, mode));
    const svg = documentToSvg(doc, { colorMode: mode });
    const nodeMarkup = svg.slice(svg.indexOf(`<g data-node-id="${doc.nodes[0].id}">`));
    assert.ok(nodeMarkup.includes(`fill="${expected.textColor}"`));
    assert.deepEqual(doc, before);
    assert.equal(svg.includes('inheritChildColor'), false);
  }
});
