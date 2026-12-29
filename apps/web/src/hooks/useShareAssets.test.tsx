// @vitest-environment jsdom
import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type MapDocument } from '@peta/document-schema';
import { useShareAssets } from './useShareAssets';

const fetchAttachment = vi.hoisted(() => vi.fn());
vi.mock('../lib/api', () => ({ fetchSharedAttachment: fetchAttachment }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
type AssetResponse = { blob: Blob; fileName: string };
function deferred() {
  let resolve!: (value: AssetResponse) => void;
  const promise = new Promise<AssetResponse>((done) => { resolve = done; });
  return { resolve, promise };
}
const imageResponse = () => ({ blob: new Blob(['image'], { type: 'image/png' }), fileName: 'image.png' });
function imageDocument(count = 1) {
  const doc = createRoot('asset-map', 'Assets');
  doc.nodes[0]!.attachments = Array.from({ length: count }, (_, index) => ({ id: `ref-${index}`, attachmentId: `img-${index}`, kind: 'image' as const, order: index }));
  return doc;
}

describe('share asset lifetime', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  let state: ReturnType<typeof useShareAssets>;
  let objectUrl: typeof URL.createObjectURL;
  let revokeUrl: typeof URL.revokeObjectURL;
  function Harness({ doc, token = 'share-a', password = '' }: { doc: MapDocument | null; token?: string; password?: string }) {
    state = useShareAssets(doc, token, password);
    return null;
  }
  beforeEach(() => {
    fetchAttachment.mockReset();
    objectUrl = URL.createObjectURL;
    revokeUrl = URL.revokeObjectURL;
    let id = 0;
    URL.createObjectURL = vi.fn(() => `blob:authorized-${++id}`);
    URL.revokeObjectURL = vi.fn();
    host = document.createElement('div');
    root = createReactRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    URL.createObjectURL = objectUrl;
    URL.revokeObjectURL = revokeUrl;
  });

  it('retains a pending asset while the viewport changes and caches it across revisions', async () => {
    const request = deferred();
    fetchAttachment.mockReturnValue(request.promise);
    const doc = imageDocument();
    await act(async () => root.render(<Harness doc={doc} />));
    await act(async () => state.onVisibleIds([]));
    await act(async () => request.resolve(imageResponse()));
    expect(state.urls['img-0']).toBe('blob:authorized-1');
    await act(async () => root.render(<Harness doc={{ ...doc, documentRevision: 2 }} />));
    expect(fetchAttachment).toHaveBeenCalledTimes(1);
    expect(state.urls['img-0']).toBe('blob:authorized-1');
  });

  it('ignores a late response for a prior link and revokes images when access disappears', async () => {
    const oldRequest = deferred();
    fetchAttachment.mockReturnValueOnce(oldRequest.promise).mockResolvedValue(imageResponse());
    const doc = imageDocument();
    await act(async () => root.render(<Harness doc={doc} token="old" />));
    await act(async () => root.render(<Harness doc={doc} token="new" password="viewer-password" />));
    expect(fetchAttachment).toHaveBeenLastCalledWith('new', 'img-0', 'viewer-password');
    const activeUrl = state.urls['img-0'];
    await act(async () => oldRequest.resolve(imageResponse()));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(state.urls['img-0']).toBe(activeUrl);
    await act(async () => root.render(<Harness doc={null} token="new" />));
    expect(state.urls).toEqual({});
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(activeUrl);
  });

  it('bounds concurrent fetches and does not fetch unrelated visible IDs', async () => {
    const requests = Array.from({ length: 7 }, deferred);
    let index = 0;
    fetchAttachment.mockImplementation(() => requests[index++]!.promise);
    await act(async () => root.render(<Harness doc={imageDocument(7)} />));
    await act(async () => state.onVisibleIds(['img-0', 'img-1', 'img-2', 'img-3', 'img-4', 'img-5', 'img-6', 'private-owner-image']));
    expect(fetchAttachment).toHaveBeenCalledTimes(6);
    await act(async () => requests[0]!.resolve(imageResponse()));
    expect(fetchAttachment).toHaveBeenCalledTimes(7);
    expect(fetchAttachment.mock.calls.some(([, id]) => id === 'private-owner-image')).toBe(false);
  });

  it('shows a failed image once, retries explicitly, and removes stale references', async () => {
    fetchAttachment.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(imageResponse());
    const doc = imageDocument();
    await act(async () => root.render(<Harness doc={doc} />));
    expect(state.failures).toEqual(['img-0']);
    expect(fetchAttachment).toHaveBeenCalledTimes(1);
    await act(async () => state.retry());
    expect(state.failures).toEqual([]);
    const url = state.urls['img-0'];
    await act(async () => root.render(<Harness doc={{ ...doc, nodes: doc.nodes.map((node) => ({ ...node, attachments: [] })) }} />));
    expect(state.urls).toEqual({});
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
  });
});
