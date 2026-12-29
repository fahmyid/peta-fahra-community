import { describe, expect, it } from 'vitest';
import { createRoot } from '@peta/document-schema';
import { createSharePresentation, reconcileShareExpansion } from './shareViewState';

function documentWithBranches() {
  const doc = createRoot('map-reader', 'Reader');
  const root = doc.nodes[0]!;
  doc.nodes.push({ ...structuredClone(root), id: 'branch', parentId: root.id, collapsed: true });
  doc.nodes.push({ ...structuredClone(root), id: 'leaf', parentId: 'branch' });
  return doc;
}

describe('share presentation state', () => {
  it('retains reader expansion and collapse across revisions, pruning deleted branches', () => {
    const previous = documentWithBranches();
    const next = structuredClone(previous);
    next.documentRevision = 2;
    next.nodes[0]!.label = 'Updated elsewhere';
    const expanded = reconcileShareExpansion(new Set(['branch', 'deleted']), previous, next);
    expect([...expanded]).toEqual(['branch']);
    const before = JSON.stringify(next);
    const view = createSharePresentation(next, expanded);
    expect(view.nodes[0]!.collapsed).toBe(true);
    expect(view.nodes[1]!.collapsed).toBe(false);
    expect(JSON.stringify(next)).toBe(before);
  });

  it('uses owner defaults for a new branch and resets for another map', () => {
    const previous = documentWithBranches();
    const next = structuredClone(previous);
    next.nodes.push({ ...structuredClone(next.nodes[2]!), id: 'new-leaf', parentId: 'leaf' });
    expect(reconcileShareExpansion(new Set(['branch']), previous, next).has('leaf')).toBe(true);
    next.mapId = 'another-map';
    const expanded = reconcileShareExpansion(new Set(['branch']), previous, next);
    expect(expanded.has('branch')).toBe(false);
    expect(expanded.has(next.nodes[0]!.id)).toBe(true);
  });
});
