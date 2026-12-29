import type { MapDocument } from '@peta/document-schema';

export function reconcileShareExpansion(
  expanded: ReadonlySet<string>,
  previous: MapDocument | null,
  next: MapDocument,
): Set<string> {
  const previousParents = new Set(previous?.nodes.flatMap((node) => node.parentId ? [node.parentId] : []));
  const nextParents = new Set(next.nodes.flatMap((node) => node.parentId ? [node.parentId] : []));
  const sameMap = previous?.mapId === next.mapId;
  return new Set(next.nodes.filter((node) => nextParents.has(node.id)
    && (sameMap && previousParents.has(node.id) ? expanded.has(node.id) : !node.collapsed))
    .map((node) => node.id));
}

export function createSharePresentation(doc: MapDocument, expanded: ReadonlySet<string>): MapDocument {
  const parents = new Set(doc.nodes.flatMap((node) => node.parentId ? [node.parentId] : []));
  return {
    ...doc,
    nodes: doc.nodes.map((node) => {
      const collapsed = parents.has(node.id) && !expanded.has(node.id);
      return node.collapsed === collapsed ? node : { ...node, collapsed };
    }),
  };
}
