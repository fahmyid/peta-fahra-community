import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoot } from '../../packages/document-schema/src/index.ts';
import { addChild } from '../../packages/editor-core/src/index.ts';
import { layoutDocument } from '../../packages/layout-engine/src/index.ts';

test('new mind maps layout first-level branches to the right', () => {
  let document = createRoot('map_layout_sides', 'Rencana');
  const rootId = document.nodes[0].id;
  for (let index = 0; index < 4; index += 1) document = addChild(document, rootId).document;

  const laidOut = layoutDocument(document, 'mindmap');
  const root = laidOut.nodes.find((node) => node.id === rootId);
  const children = laidOut.nodes.filter((node) => node.parentId === rootId);
  assert.ok(root);
  assert.ok(children.every((node) => node.x > root.x));
  assert.deepEqual(children.map((node) => node.manual), [false, false, false, false]);
});

test('legacy mind maps keep split branches and descendants stay on their first-level side', () => {
  let document = createRoot('map_layout_nested', 'Rencana');
  const rootId = document.nodes[0].id;
  const first = addChild(document, rootId);
  document = first.document;
  const firstChildId = first.selectedId;
  const second = addChild(document, rootId);
  document = second.document;
  const secondChildId = second.selectedId;
  document = addChild(document, firstChildId).document;
  document = addChild(document, secondChildId).document;
  delete document.mindmapDirection;

  const laidOut = layoutDocument(document, 'mindmap');
  const root = laidOut.nodes.find((node) => node.id === rootId);
  const firstBranch = laidOut.nodes.find((node) => node.id === firstChildId);
  const secondBranch = laidOut.nodes.find((node) => node.id === secondChildId);
  const firstGrandchild = laidOut.nodes.find((node) => node.parentId === firstChildId);
  const secondGrandchild = laidOut.nodes.find((node) => node.parentId === secondChildId);
  assert.ok(root && firstBranch && secondBranch && firstGrandchild && secondGrandchild);
  assert.equal(Math.sign(firstGrandchild.x - root.x), Math.sign(firstBranch.x - root.x));
  assert.equal(Math.sign(secondGrandchild.x - root.x), Math.sign(secondBranch.x - root.x));
  assert.notEqual(Math.sign(firstBranch.x - root.x), Math.sign(secondBranch.x - root.x));
});
