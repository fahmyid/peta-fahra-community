import type { MapDocument, MapNode } from '@peta/document-schema';

export interface NodeSearchMatch {
  nodeId: string;
  label: string;
  path: string;
  excerpt: string;
  field: 'label' | 'notes' | 'attachment';
}

function ancestorsFromIndex(byId: ReadonlyMap<string, MapNode>, nodeId: string): string[] {
  const visited = new Set([nodeId]);
  const ancestors: string[] = [];
  let parentId = byId.get(nodeId)?.parentId;
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    ancestors.unshift(parent.id);
    parentId = parent.parentId;
  }
  return ancestors;
}

export function nodeAncestorIds(doc: MapDocument, nodeId: string): string[] {
  return ancestorsFromIndex(new Map(doc.nodes.map((node) => [node.id, node])), nodeId);
}

export function normalizeSearchText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim().toLocaleLowerCase('id-ID');
}

function excerptAroundMatch(value: string, query: string): string {
  const text = value.replace(/\s+/gu, ' ').trim();
  const at = text.toLocaleLowerCase('id-ID').indexOf(query);
  const start = Math.max(0, at - 42);
  const end = Math.min(text.length, Math.max(start + 150, at + query.length));
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function matchingField(node: MapNode, query: string): { field: NodeSearchMatch['field']; text: string } | null {
  if (normalizeSearchText(node.label).includes(query)) return { field: 'label', text: node.label };
  if (node.notes && normalizeSearchText(node.notes).includes(query)) return { field: 'notes', text: node.notes };
  const attachment = node.attachments?.find((item) => normalizeSearchText(item.originalName ?? '').includes(query));
  return attachment ? { field: 'attachment', text: attachment.originalName! } : null;
}

export function searchDocumentNodes(doc: MapDocument, value: string): NodeSearchMatch[] {
  const query = normalizeSearchText(value);
  if (!query) return [];
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  return doc.nodes.flatMap((node) => {
    const match = matchingField(node, query);
    if (!match) return [];
    return [{
      nodeId: node.id,
      label: node.label || 'Node tanpa judul',
      path: ancestorsFromIndex(byId, node.id).map((id) => byId.get(id)!.label || 'Node tanpa judul').join(' › ') || doc.title,
      excerpt: excerptAroundMatch(match.text, query),
      field: match.field,
    }];
  });
}
