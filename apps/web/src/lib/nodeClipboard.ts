import { createRoot, normalizeMapDocument } from '@peta/document-schema';
import type { SubtreeClipboard } from '@peta/editor-core';

export const NODE_CLIPBOARD_TYPE = 'application/x-peta-nodes+json';
export const NODE_CLIPBOARD_PREFIX = 'PETA-NODES/1\n';
export const NODE_CLIPBOARD_MAX_LENGTH = 2_000_000;
export interface NodeClipboardPayload {
  version: 1;
  operation: 'copy' | 'cut';
  sourceMapId: string;
  token: string;
  subtree: SubtreeClipboard;
}

export function serializeNodeClipboard(payload: NodeClipboardPayload): string {
  const value = JSON.stringify(payload);
  if (value.length > NODE_CLIPBOARD_MAX_LENGTH) throw new Error('Cabang terlalu besar untuk clipboard. Pilih cabang yang lebih kecil.');
  return value;
}

/** Native events need no asynchronous clipboard permission. Text fallback survives browsers that strip custom MIME. */
export function writeNodeClipboard(data: Pick<DataTransfer, 'setData' | 'getData'>, payload: NodeClipboardPayload): void {
  const value = serializeNodeClipboard(payload);
  readNodeClipboard({ getData: (type) => type === NODE_CLIPBOARD_TYPE ? value : '' });
  data.setData('text/plain', NODE_CLIPBOARD_PREFIX + value);
  if (data.getData('text/plain') !== NODE_CLIPBOARD_PREFIX + value) throw new Error('Clipboard tidak dapat diisi. Node tetap berada di tempatnya.');
  try { data.setData(NODE_CLIPBOARD_TYPE, value); } catch { /* The marked text is a complete fallback. */ }
}

export function readNodeClipboard(data: Pick<DataTransfer, 'getData'>): NodeClipboardPayload | null {
  const custom = data.getData(NODE_CLIPBOARD_TYPE);
  const plain = data.getData('text/plain');
  const value = custom || (plain.startsWith(NODE_CLIPBOARD_PREFIX) ? plain.slice(NODE_CLIPBOARD_PREFIX.length) : '');
  if (!value) return null;
  if (value.length > NODE_CLIPBOARD_MAX_LENGTH) throw new Error('Clipboard node terlalu besar.');
  const raw = JSON.parse(value) as Partial<NodeClipboardPayload>;
  if (!raw || raw.version !== 1 || !['copy', 'cut'].includes(raw.operation ?? '') || typeof raw.sourceMapId !== 'string' || !raw.sourceMapId || raw.sourceMapId.length > 256 || typeof raw.token !== 'string' || !raw.token || raw.token.length > 256) throw new Error('Format clipboard node tidak didukung.');
  const tree = raw.subtree;
  if (!tree || !Array.isArray(tree.nodes) || !tree.nodes.length || tree.nodes.length > 1000 || !Array.isArray(tree.rootIds) || !tree.rootIds.length || tree.rootIds.length > tree.nodes.length || !Array.isArray(tree.connectors) || tree.connectors.length > 3000) throw new Error('Isi clipboard node tidak valid atau terlalu besar.');
  const roots = new Set(tree.rootIds);
  const ids = new Set(tree.nodes.map((node) => node?.id));
  if (roots.size !== tree.rootIds.length || ids.size !== tree.nodes.length || [...roots].some((id) => typeof id !== 'string' || !ids.has(id))) throw new Error('ID clipboard node tidak valid.');
  for (const node of tree.nodes) {
    if (!node || typeof node.id !== 'string' || (roots.has(node.id) ? node.parentId !== null && ids.has(node.parentId) : !node.parentId || !ids.has(node.parentId))) throw new Error('Struktur cabang clipboard tidak valid.');
  }
  if (tree.connectors.some((edge) => !edge || !ids.has(edge.sourceId) || !ids.has(edge.targetId))) throw new Error('Relasi clipboard tidak valid.');
  const shell = createRoot(raw.sourceMapId, 'Clipboard');
  const root = shell.nodes[0]!;
  while (ids.has(root.id)) root.id += '_';
  const normalized = normalizeMapDocument({ ...shell, nodes: [root, ...tree.nodes.map((node) => ({ ...node, parentId: roots.has(node.id) ? root.id : node.parentId }))], connectors: tree.connectors });
  const originalParents = new Map(tree.nodes.map((node) => [node.id, node.parentId]));
  return {
    version: 1, operation: raw.operation as 'copy' | 'cut', sourceMapId: raw.sourceMapId, token: raw.token,
    subtree: { rootIds: [...tree.rootIds], nodes: normalized.nodes.slice(1).map((node) => ({ ...node, parentId: originalParents.get(node.id)! })), connectors: normalized.connectors },
  };
}

/** Compare normalized untrusted payload with the original trusted pending intent. */
export function sameNodeClipboardPayload(first: NodeClipboardPayload, second: NodeClipboardPayload): boolean {
  const canonical = (payload: NodeClipboardPayload) => readNodeClipboard({ getData: (type) => type === NODE_CLIPBOARD_TYPE ? serializeNodeClipboard(payload) : '' });
  return JSON.stringify(canonical(first)) === JSON.stringify(canonical(second));
}
