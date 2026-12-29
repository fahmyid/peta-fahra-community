import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canMoveNodeInOutline,
  canReparent,
  descendantIds,
  moveNodeInOutline,
  reparent,
} from '../../packages/editor-core/src/index.ts';

const style = {
  color: '#00b8a9',
  textColor: '#000000',
  shape: 'rounded',
  fontSize: 16,
  width: 100,
  minHeight: 40,
};

const makeNode = (id, parentId, order) => ({
  id,
  parentId,
  order,
  label: id,
  x: order * 100,
  y: 0,
  collapsed: false,
  manual: false,
  style: { ...style },
});

function createOutlineFixture() {
  return {
    schemaVersion: 1,
    mapId: 'map_outline_commands',
    title: 'Outline commands',
    layout: 'mindmap',
    theme: 'minimal',
    updatedAt: '2024-01-01T00:00:00.000Z',
    drawings: [],
    connectors: [{
      id: 'connector_a1_b',
      sourceId: 'a1',
      targetId: 'b',
      label: 'related',
      color: '#57b8f4',
      dashed: true,
      arrow: true,
    }],
    nodes: [
      makeNode('root', null, 0),
      makeNode('a', 'root', 0),
      makeNode('a1', 'a', 0),
      makeNode('a1x', 'a1', 0),
      makeNode('a2', 'a', 1),
      makeNode('b', 'root', 1),
      makeNode('b1', 'b', 0),
      makeNode('c', 'root', 2),
    ],
  };
}

const orderedChildIds = (document, parentId) => document.nodes
  .filter((node) => node.parentId === parentId)
  .sort((left, right) => (left.order - right.order) || left.id.localeCompare(right.id))
  .map((node) => node.id);

const assertNormalizedOrders = (document, parentId) => {
  const orders = document.nodes
    .filter((node) => node.parentId === parentId)
    .sort((left, right) => left.order - right.order)
    .map((node) => node.order);
  assert.deepEqual(orders, orders.map((_, index) => index));
};

test('document fixture retains one root', () => {
  const document = createOutlineFixture();
  assert.equal(document.nodes.filter((node) => !node.parentId).length, 1);
});

test('indent makes the selected node the last child of its previous sibling', () => {
  const document = createOutlineFixture();
  assert.equal(canMoveNodeInOutline(document, 'b', 'indent'), true);

  const result = moveNodeInOutline(document, 'b', 'indent');

  assert.equal(result.moved, true);
  assert.equal(result.selectedId, 'b');
  assert.equal(result.layoutRootId, 'root');
  assert.notEqual(result.document.updatedAt, document.updatedAt);
  assert.deepEqual(orderedChildIds(result.document, 'root'), ['a', 'c']);
  assert.deepEqual(orderedChildIds(result.document, 'a'), ['a1', 'a2', 'b']);
  assertNormalizedOrders(result.document, 'root');
  assertNormalizedOrders(result.document, 'a');
  assert.equal(result.document.nodes.find((node) => node.id === 'b1').parentId, 'b');
  assert.deepEqual(result.document.connectors, document.connectors);
  assert.equal(document.nodes.find((node) => node.id === 'b').parentId, 'root');
});

test('indent expands a collapsed target so the moved branch remains visible', () => {
  const document = createOutlineFixture();
  document.nodes.find((node) => node.id === 'a').collapsed = true;

  const result = moveNodeInOutline(document, 'b', 'indent');

  assert.equal(result.moved, true);
  assert.equal(result.document.nodes.find((node) => node.id === 'a').collapsed, false);
  assert.deepEqual(orderedChildIds(result.document, 'a'), ['a1', 'a2', 'b']);
  assert.equal(result.document.nodes.find((node) => node.id === 'b1').parentId, 'b');
  assert.deepEqual(result.document.connectors, document.connectors);
  assert.equal(document.nodes.find((node) => node.id === 'a').collapsed, true);
});

test('outdent makes the selected branch a sibling immediately after its parent', () => {
  const document = createOutlineFixture();
  assert.equal(canMoveNodeInOutline(document, 'a1', 'outdent'), true);

  const result = moveNodeInOutline(document, 'a1', 'outdent');

  assert.equal(result.moved, true);
  assert.equal(result.layoutRootId, 'root');
  assert.deepEqual(orderedChildIds(result.document, 'root'), ['a', 'a1', 'b', 'c']);
  assert.deepEqual(orderedChildIds(result.document, 'a'), ['a2']);
  assertNormalizedOrders(result.document, 'root');
  assertNormalizedOrders(result.document, 'a');
  assert.equal(result.document.nodes.find((node) => node.id === 'a1x').parentId, 'a1');
  assert.deepEqual(result.document.connectors, document.connectors);
});

test('reparent expands a changed collapsed target while preserving the moved subtree and connectors', () => {
  const document = createOutlineFixture();
  document.nodes.find((node) => node.id === 'b').collapsed = true;

  const result = reparent(document, 'a1', 'b');

  assert.equal(result.nodes.find((node) => node.id === 'b').collapsed, false);
  assert.deepEqual(orderedChildIds(result, 'b'), ['b1', 'a1']);
  assert.deepEqual(orderedChildIds(result, 'a'), ['a2']);
  assert.equal(result.nodes.find((node) => node.id === 'a1x').parentId, 'a1');
  assert.deepEqual(result.connectors, document.connectors);
  assert.equal(document.nodes.find((node) => node.id === 'b').collapsed, true);
  assert.equal(document.nodes.find((node) => node.id === 'a1').parentId, 'a');
});

test('reparent to the current parent retains existing no-op collapse behavior', () => {
  const document = createOutlineFixture();
  document.nodes.find((node) => node.id === 'a').collapsed = true;

  const result = reparent(document, 'a1', 'a');

  assert.equal(canReparent(document, 'a1', 'a'), false);
  assert.equal(result.nodes.find((node) => node.id === 'a').collapsed, true);
  assert.equal(result.nodes.find((node) => node.id === 'a1').parentId, 'a');
  assert.equal(result.updatedAt, document.updatedAt);
  assert.notEqual(result, document);
});

test('duplicate sibling orders are resolved deterministically by node id', () => {
  const first = createOutlineFixture();
  first.nodes.find((node) => node.id === 'a').order = 0;
  first.nodes.find((node) => node.id === 'b').order = 0;
  const second = structuredClone(first);
  second.nodes = [...second.nodes].reverse();

  const firstResult = moveNodeInOutline(first, 'b', 'before');
  const secondResult = moveNodeInOutline(second, 'b', 'before');

  assert.deepEqual(orderedChildIds(firstResult.document, 'root'), orderedChildIds(secondResult.document, 'root'));
  assert.deepEqual(orderedChildIds(firstResult.document, 'root'), ['b', 'a', 'c']);
});

test('descendant traversal terminates safely if corrupt input contains a cycle', () => {
  const document = createOutlineFixture();
  document.nodes.find((node) => node.id === 'a').parentId = 'a1x';

  assert.deepEqual(descendantIds(document, 'a'), ['a1', 'a1x', 'a2']);
});

test('before swaps the selected branch with its preceding sibling', () => {
  const document = createOutlineFixture();
  assert.equal(canMoveNodeInOutline(document, 'b', 'before'), true);

  const result = moveNodeInOutline(document, 'b', 'before');

  assert.equal(result.moved, true);
  assert.equal(result.layoutRootId, 'root');
  assert.deepEqual(orderedChildIds(result.document, 'root'), ['b', 'a', 'c']);
  assertNormalizedOrders(result.document, 'root');
  assert.equal(result.document.nodes.find((node) => node.id === 'b1').parentId, 'b');
  assert.deepEqual(result.document.connectors, document.connectors);
});

test('after swaps the selected branch with its following sibling', () => {
  const document = createOutlineFixture();
  assert.equal(canMoveNodeInOutline(document, 'b', 'after'), true);

  const result = moveNodeInOutline(document, 'b', 'after');

  assert.equal(result.moved, true);
  assert.equal(result.layoutRootId, 'root');
  assert.deepEqual(orderedChildIds(result.document, 'root'), ['a', 'c', 'b']);
  assertNormalizedOrders(result.document, 'root');
  assert.equal(result.document.nodes.find((node) => node.id === 'b1').parentId, 'b');
  assert.deepEqual(result.document.connectors, document.connectors);
});

test('outline moves normalize pre-existing sibling order gaps', () => {
  const document = createOutlineFixture();
  document.nodes.find((node) => node.id === 'a').order = 10;
  document.nodes.find((node) => node.id === 'b').order = 30;
  document.nodes.find((node) => node.id === 'c').order = 90;

  const result = moveNodeInOutline(document, 'c', 'before');

  assert.equal(result.moved, true);
  assert.deepEqual(orderedChildIds(result.document, 'root'), ['a', 'c', 'b']);
  assertNormalizedOrders(result.document, 'root');
});

test('invalid outline moves are safe no-ops and retain updatedAt', () => {
  const cases = [
    ['root cannot indent', 'root', 'indent'],
    ['root cannot outdent', 'root', 'outdent'],
    ['first sibling cannot move before', 'a', 'before'],
    ['last sibling cannot move after', 'c', 'after'],
    ['first sibling cannot indent', 'a', 'indent'],
    ['child of root cannot outdent', 'a', 'outdent'],
    ['missing node cannot move', 'missing', 'after'],
    ['unknown runtime command cannot move', 'a1', 'sideways'],
  ];

  for (const [label, id, kind] of cases) {
    const document = createOutlineFixture();
    assert.equal(canMoveNodeInOutline(document, id, kind), false, label);
    const result = moveNodeInOutline(document, id, kind);
    assert.equal(result.moved, false, label);
    assert.equal(result.selectedId, id, label);
    assert.equal(result.layoutRootId, null, label);
    assert.equal(result.document.updatedAt, document.updatedAt, label);
    assert.deepEqual(result.document, document, label);
    assert.notEqual(result.document, document, `${label}: result remains immutable`);
  }
});
