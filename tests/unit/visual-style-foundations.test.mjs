import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_CATALOG, NODE_STYLE_PRESETS, contrastRatio, createRoot, normalizeMapDocument,
  computeNodeDimensions, computeNodeTextLayout, computeNodeRenderDimensions,
  measureNodeTextWidth, nodeShapeOutline, resolveFreeConnectorGeometry,
  resolveMapVisualTokens, resolveNodeVisualStyle, resolveThemeNodeStyle, resolveThemeName,
} from '../../packages/document-schema/src/index.ts';
import {
  addChild, addSibling, applyNodeStyle, applyMapTheme, resetNodeStylesToTheme,
  addConnector, updateConnector, deleteConnector,
} from '../../packages/editor-core/src/index.ts';
import { layoutDocument, layoutAfterNodeGeometryChanges } from '../../packages/layout-engine/src/index.ts';
import { documentToSvg } from '../../packages/drawing-engine/src/index.ts';

const shapes = ['rounded', 'rectangle', 'pill', 'diamond', 'circle', 'hexagon', 'underline', 'cloud'];
const label = 'Keputusan anggaran dan persetujuan tim';
const namedNode = (shape, fontSize, text = label) => {
  const node = createRoot('map_geometry', text).nodes[0];
  const dimensions = computeNodeDimensions(text, fontSize, shape);
  node.style = { ...node.style, shape, fontSize, width: dimensions.width, minHeight: dimensions.minHeight };
  return node;
};
const inside = (point, polygon) => {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
};

test('optional presets roundtrip strictly while missing legacy presets remain absent', () => {
  const legacy = createRoot('map_legacy', 'Legacy');
  const baseline = structuredClone(legacy);
  assert.deepEqual(normalizeMapDocument(legacy), baseline);
  assert.equal(Object.hasOwn(normalizeMapDocument(legacy).nodes[0].style, 'preset'), false);
  for (const preset of NODE_STYLE_PRESETS) {
    const document = applyNodeStyle(legacy, [legacy.nodes[0].id], { preset: preset.id });
    assert.equal(normalizeMapDocument(document).nodes[0].style.preset, preset.id);
    assert.deepEqual(normalizeMapDocument(normalizeMapDocument(document)), normalizeMapDocument(document));
  }
  assert.deepEqual(legacy, baseline);
});

test('strict normalization rejects unsafe preset/color values and legacy mode uses a bounded fallback', () => {
  const document = createRoot('map_invalid_preset', 'Invalid');
  document.nodes[0].style.preset = '<script>alert(1)</script>';
  assert.throws(() => normalizeMapDocument(document), /style.preset/);
  assert.equal(normalizeMapDocument(document, { mode: 'legacy' }).nodes[0].style.preset, 'solid');
  const badColor = createRoot('map_bad_color', 'Bad');
  assert.throws(() => applyNodeStyle(badColor, [badColor.nodes[0].id], { color: 'url(javascript:alert(1))' }), /color/);
});

test('unknown theme IDs survive normalization with a consistent Minimal presentation fallback', () => {
  const document = createRoot('map_unknown_theme', 'Unknown');
  document.theme = 'future-theme';
  assert.equal(normalizeMapDocument(document).theme, 'future-theme');
  assert.equal(resolveThemeName(document.theme), 'minimal');
  assert.deepEqual(resolveMapVisualTokens(document.theme, 'light'), resolveMapVisualTokens('minimal', 'light'));
  assert.throws(() => applyMapTheme(document, '__proto__'), /Tema tidak dikenal/);
});

test('nine themes and all presets maintain readable text, outline, and focus contrast in both modes', () => {
  assert.equal(THEME_CATALOG.length, 9);
  assert.equal(new Set(THEME_CATALOG.map((theme) => theme.id)).size, 9);
  for (const theme of THEME_CATALOG) for (const mode of ['light', 'dark']) {
    const tokens = resolveMapVisualTokens(theme.id, mode);
    assert.ok(contrastRatio(tokens.text, tokens.canvas) >= 4.5, `${theme.id}/${mode} map text`);
    assert.ok(contrastRatio(tokens.focusRing, tokens.canvas) >= 3, `${theme.id}/${mode} focus`);
    for (const hierarchy of ['root', 'branch', 'leaf']) for (const preset of NODE_STYLE_PRESETS) for (const shape of shapes) {
      const node = namedNode('rounded', 16);
      node.parentId = hierarchy === 'root' ? null : 'parent';
      node.style = { ...node.style, ...resolveThemeNodeStyle(theme.id, hierarchy), preset: preset.id };
      node.style.shape = shape;
      const visual = resolveNodeVisualStyle(node, tokens);
      const background = preset.id === 'text' || shape === 'underline' ? tokens.canvas : visual.surfaceColor;
      assert.ok(contrastRatio(visual.textColor, background) >= 4.5, `${theme.id}/${mode}/${hierarchy}/${preset.id} text`);
      if (preset.id === 'outline') assert.ok(contrastRatio(visual.borderColor, tokens.canvas) >= 3);
    }
  }
});

test('theme changes preserve all stored overrides and explicit scoped resets preserve graph, content, and manual positions', () => {
  let document = createRoot('map_scope', 'Scope');
  document = addChild(document, document.nodes[0].id).document;
  const child = document.nodes[1];
  child.manual = true;
  child.x = 940;
  child.y = -280;
  child.notes = 'Keep notes';
  child.style.color = '#ef4444';
  const original = structuredClone(document);
  const themed = applyMapTheme(document, 'paper');
  assert.deepEqual(themed.nodes, original.nodes);
  const reset = resetNodeStylesToTheme(themed, [child.id]);
  assert.deepEqual(reset.nodes[0], original.nodes[0]);
  assert.equal(reset.nodes[1].style.preset, 'outline');
  assert.equal(reset.nodes[1].manual, true);
  assert.equal(reset.nodes[1].x, 940);
  assert.equal(reset.nodes[1].y, -280);
  assert.equal(reset.nodes[1].notes, 'Keep notes');
  assert.equal(reset.nodes[1].parentId, child.parentId);
  assert.deepEqual(document, original);
});

test('new themes create distinct root, branch, and leaf defaults without inheriting root Solid onto every node', () => {
  for (const theme of THEME_CATALOG.filter((item) => !item.legacy)) {
    let document = createRoot(`map_${theme.id}`, 'Theme', theme.id);
    const rootId = document.nodes[0].id;
    document = addChild(document, rootId).document;
    const branchId = document.nodes[1].id;
    document = addChild(document, branchId).document;
    document = addSibling(document, branchId, 'Sibling').document;
    assert.equal(document.nodes[0].style.preset, 'solid');
    assert.equal(document.nodes[1].style.preset, theme.nodeDefaults.branch.preset);
    assert.equal(document.nodes[2].style.preset, theme.nodeDefaults.leaf.preset);
    assert.equal(document.nodes[3].style.preset, theme.nodeDefaults.branch.preset);
    assert.ok(document.nodes[0].style.fontSize > document.nodes[1].style.fontSize);
    assert.ok(document.nodes[1].style.fontSize > document.nodes[2].style.fontSize);
  }
});

test('all eight shapes contain their safe text box and fresh labels at requested font sizes', () => {
  for (const shape of shapes) for (const fontSize of [8, 14, 16, 20, 24, 48, 256]) for (const text of [label, '短いラベルと日本語の説明', 'Satu\nDua\nTiga', 'Antidisestablishmentarianism', 'Ide 💡 dan perjalanan 🚀']) {
    const node = namedNode(shape, fontSize, text);
    const layout = computeNodeTextLayout(node);
    assert.equal(layout.fontSize, fontSize, `${shape}/${fontSize}/${text}`);
    assert.equal(layout.truncated, false, `${shape}/${fontSize} complete label`);
    const box = layout.contentBox;
    const outline = nodeShapeOutline(shape, node.style.width, node.style.minHeight);
    for (const x of [box.x + 0.01, box.x + box.width - 0.01]) for (const y of [box.y + 0.01, box.y + box.height - 0.01]) {
      assert.ok(inside({ x, y }, outline), `${shape}/${fontSize} safe content corner (${x},${y})`);
    }
    assert.ok(layout.lines.every((line) => measureNodeTextWidth(line, fontSize) <= box.width + 0.01));
    assert.ok(layout.lines.length * layout.lineHeight <= box.height + 0.01);
  }
});

test('undersized legacy bounds fit/truncate presentation without mutating label, dimensions, or position', () => {
  const node = namedNode('diamond', 24, label.repeat(4));
  node.style.width = 160;
  node.style.minHeight = 52;
  const before = structuredClone(node);
  const layout = computeNodeTextLayout(node);
  assert.ok(layout.fontSize < node.style.fontSize);
  assert.equal(layout.truncated, true);
  assert.ok(layout.lines.at(-1).endsWith('…'));
  assert.deepEqual(node, before);
  assert.equal(computeNodeRenderDimensions(node).width, 160);
  assert.equal(computeNodeRenderDimensions(node).baseHeight, 52);
});

test('wide glyph estimates cover measured Jakarta bold widths and mixed-script labels remain complete', () => {
  // Chromium: 18 glyphs at 24px, Plus Jakarta Sans weight 600/700.
  for (const [glyph, minimum] of [['W', 441], ['M', 386], ['@', 401], ['m', 400], ['%', 452], ['O', 380]]) {
    assert.ok(measureNodeTextWidth(glyph.repeat(18), 24) >= minimum, `${glyph}: native width ${minimum}px`);
  }
  for (const shape of shapes) for (const text of ['WWWWWWWWWWWWWWWWWWWWWWWW', 'MMMM @@@@ mmmm WWWW', 'WWW 漢字 💡 ελληνικά']) {
    const node = namedNode(shape, 24, text);
    const layout = computeNodeTextLayout(node);
    assert.equal(layout.fontSize, 24);
    assert.equal(layout.truncated, false);
    assert.ok(layout.lines.every((line) => measureNodeTextWidth(line, 24) <= layout.contentBox.width));
  }
  const bounded = computeNodeDimensions('Node ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 untuk cek wrapping', 18, 'rounded');
  assert.ok(bounded.width <= 275, 'wide tokens wrap within the existing rounded card budget');
  assert.ok(bounded.lines.every((line) => measureNodeTextWidth(line, 18) <= 22 * 18 * 0.6));
});

test('geometry style changes reflow sibling branches, color changes do not, and disabled layout preserves positions', () => {
  let document = createRoot('map_reflow', 'Layout');
  for (let index = 0; index < 3; index += 1) document = addChild(document, document.nodes[0].id).document;
  document.nodes[2].label = label;
  document = layoutDocument(document, 'mindmap');
  const changedId = document.nodes[2].id;
  const styled = applyNodeStyle(document, [changedId], { shape: 'diamond', fontSize: 24 });
  const reflowed = layoutAfterNodeGeometryChanges(styled, [changedId]);
  assert.deepEqual(layoutAfterNodeGeometryChanges(styled, [changedId]).nodes, reflowed.nodes);
  const siblings = reflowed.nodes.slice(1).sort((a, b) => a.y - b.y);
  for (let index = 1; index < siblings.length; index += 1) {
    const previous = siblings[index - 1];
    const current = siblings[index];
    assert.ok(current.y - current.style.minHeight / 2 - (previous.y + previous.style.minHeight / 2) >= 27);
  }
  const colored = applyNodeStyle(document, [changedId], { color: '#ff0000' });
  assert.deepEqual(colored.nodes.map(({ x, y }) => [x, y]), document.nodes.map(({ x, y }) => [x, y]));
  styled.editorPreferences.autoLayoutOnCreate = false;
  assert.deepEqual(layoutAfterNodeGeometryChanges(styled, [changedId]).nodes, styled.nodes);
});

test('resized root reflows children while existing manual branches remain fixed', () => {
  let document = createRoot('map_root_geometry', 'Root');
  document = addChild(document, document.nodes[0].id).document;
  document = addChild(document, document.nodes[0].id).document;
  document = layoutDocument(document, 'mindmap');
  const manual = document.nodes[2];
  manual.manual = true;
  const before = structuredClone(manual);
  const changed = applyNodeStyle(document, [document.nodes[0].id], { fontSize: 48, shape: 'diamond' });
  const reflowed = layoutAfterNodeGeometryChanges(changed, [document.nodes[0].id]);
  assert.deepEqual(reflowed.nodes[2], before);
  assert.ok(reflowed.nodes[1].x > document.nodes[1].x);
});

test('free relation endpoints are on shape boundaries and commands do not rewrite hierarchy', () => {
  for (const shape of shapes) {
    const source = namedNode(shape, 24);
    const target = namedNode(shape, 24, 'Target');
    target.x = 900;
    target.y = 140;
    const geometry = resolveFreeConnectorGeometry(source, target);
    assert.ok(geometry.source.x > source.x);
    assert.ok(geometry.target.x < target.x);
    assert.ok(geometry.source.x < geometry.target.x);
    assert.ok(geometry.path.startsWith('M '));
  }
  let document = createRoot('map_relation', 'Relation');
  document = addChild(document, document.nodes[0].id).document;
  document = addConnector(document, document.nodes[0].id, document.nodes[1].id);
  const connectorId = document.connectors[0].id;
  const nodes = structuredClone(document.nodes);
  const changed = updateConnector(document, connectorId, { label: 'Dependency', dashed: false, arrow: false, color: '#ff0000' });
  assert.deepEqual(changed.nodes, nodes);
  assert.equal(changed.connectors[0].label, 'Dependency');
  assert.equal(changed.connectors[0].dashed, false);
  assert.equal(deleteConnector(changed, connectorId).connectors.length, 0);
  assert.deepEqual(deleteConnector(changed, connectorId).nodes, nodes);
  assert.throws(() => updateConnector(document, connectorId, { color: 'url(javascript:alert(1))' }), /color/);
});

test('SVG exports preserve default dark mode and use chosen light palette, preset style, safe text, and escaped labels', () => {
  const document = createRoot('map_export', '<script>Title</script>', 'paper');
  document.nodes[0] = namedNode('cloud', 24, '<script>alert(1)</script> & label');
  document.nodes[0].style.preset = 'outline';
  const before = structuredClone(document);
  const dark = documentToSvg(document);
  const light = documentToSvg(document, { colorMode: 'light' });
  assert.ok(dark.includes(`fill="${resolveMapVisualTokens('paper', 'dark').canvas}"`));
  assert.ok(light.includes(`fill="${resolveMapVisualTokens('paper', 'light').canvas}"`));
  assert.ok(light.includes('stroke-width="2"'));
  assert.ok(light.includes('&lt;script&gt;'));
  assert.ok(!light.includes('<script>'));
  assert.ok(light.includes('data-node-shape="cloud"'));
  assert.deepEqual(document, before);
});
