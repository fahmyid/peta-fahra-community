import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDocumentSceneBounds, createRoot } from '../../packages/document-schema/src/index.ts';

test('scene bounds include render dimensions, drawings, and connectors', () => {
  const document = createRoot('map_scene_bounds', 'Rencana');
  const root = document.nodes[0];
  root.x = 40;
  root.y = 60;
  document.drawings.push({
    id: 'drawing_far',
    type: 'rectangle',
    x: 640,
    y: -120,
    width: 80,
    height: 40,
    rotation: 0,
    color: '#ffffff',
    fill: 'transparent',
    opacity: 1,
  });

  const bounds = computeDocumentSceneBounds(document, { padding: 10 });
  assert.ok(bounds.minX < root.x);
  assert.ok(bounds.maxX >= 720 + 10);
  assert.ok(bounds.minY <= -130);
  assert.equal(bounds.width, bounds.maxX - bounds.minX);
});

test('visible scene bounds omit collapsed descendants', () => {
  const document = createRoot('map_scene_collapsed', 'Rencana');
  const root = document.nodes[0];
  document.nodes.push({
    id: 'hidden_child',
    parentId: root.id,
    order: 0,
    label: 'Jauh',
    x: 5000,
    y: 5000,
    collapsed: false,
    manual: false,
    style: { ...root.style, fontSize: 16 },
  });
  root.collapsed = true;
  const visible = computeDocumentSceneBounds(document, { visibleOnly: true });
  const all = computeDocumentSceneBounds(document, { visibleOnly: false });
  assert.ok(all.width > visible.width);
  assert.ok(all.height > visible.height);
});
