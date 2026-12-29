import { describe, expect, it } from 'vitest';
import { createRoot } from '@peta/document-schema';
import { addChild, copySubtrees } from '@peta/editor-core';
import { NODE_CLIPBOARD_PREFIX, NODE_CLIPBOARD_TYPE, readNodeClipboard, writeNodeClipboard, type NodeClipboardPayload } from './nodeClipboard';

const payload = (): NodeClipboardPayload => {
  const doc = createRoot('map_clipboard');
  const child = addChild(doc, doc.nodes[0]!.id);
  return { version: 1, operation: 'copy', sourceMapId: doc.mapId, token: 'copy-test', subtree: copySubtrees(child.document, [child.selectedId]) };
};
const data = () => {
  const values = new Map<string, string>();
  return { getData: (key: string) => values.get(key) ?? '', setData: (key: string, value: string) => values.set(key, value) };
};
describe('node clipboard boundary', () => {
  it('round-trips nodes through custom MIME and marked text fallback', () => {
    const transfer = data(); const source = payload();
    writeNodeClipboard(transfer, source);
    expect(readNodeClipboard(transfer)).toEqual(source);
    transfer.setData(NODE_CLIPBOARD_TYPE, '');
    expect(readNodeClipboard(transfer)).toEqual(source);
  });
  it('does not treat arbitrary text or JSON as nodes', () => {
    const transfer = data();
    for (const value of ['https://example.com', 'plain text', JSON.stringify(payload())]) {
      transfer.setData('text/plain', value); expect(readNodeClipboard(transfer)).toBeNull();
    }
  });
  it.each(['version', 'cycle', 'duplicate', 'connector', 'oversize'])('rejects %s without producing a partial tree', (kind) => {
    const source = payload();
    if (kind === 'version') Object.assign(source, { version: 7 });
    if (kind === 'cycle') source.subtree.nodes[0]!.parentId = source.subtree.nodes[0]!.id;
    if (kind === 'duplicate') source.subtree.nodes.push(source.subtree.nodes[0]!);
    if (kind === 'connector') source.subtree.connectors.push({ id: 'bad', sourceId: 'missing', targetId: source.subtree.nodes[0]!.id, color: '#ffffff', dashed: false, arrow: false });
    const transfer = data();
    transfer.setData('text/plain', NODE_CLIPBOARD_PREFIX + (kind === 'oversize' ? 'x'.repeat(2_000_001) : JSON.stringify(source)));
    expect(() => readNodeClipboard(transfer)).toThrow();
  });
  it('detects a failed native write before a cut can be marked pending', () => {
    expect(() => writeNodeClipboard({ setData: () => undefined, getData: () => '' }, payload())).toThrow();
  });
});
