// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot as createDocument, type MapDocument } from '@peta/document-schema';
import type { AttachmentPayload } from '../lib/api';
import { Editor } from './Editor';

const api = vi.hoisted(() => ({ uploadNodeAttachment: vi.fn(), updateNodeAttachment: vi.fn(), deleteNodeAttachment: vi.fn(), createNodeLink: vi.fn(), deleteNodeLink: vi.fn(), fetchNodeAttachments: vi.fn() }));
vi.mock('../lib/api', async original => ({ ...await original<typeof import('../lib/api')>(), ...api }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('Editor resource responses preserve concurrent server changes', () => {
  let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
  let client: MapDocument, server: MapDocument, attachment: AttachmentPayload;
  let replaceClient: (doc: MapDocument) => void;
  let changed: ReturnType<typeof vi.fn>, toast: ReturnType<typeof vi.fn>;

  function Harness() {
    const [doc, setDoc] = useState(client);
    client = doc;
    replaceClient = setDoc;
    return <Editor doc={doc} serverConnected syncState="saved" onBack={() => undefined} onShowToast={toast} onChange={next => {
      changed(next);
      // A server CAS accepts a newer stamped revision even if its fields came from an older draft.
      if (next.documentRevision === server.documentRevision) server = { ...structuredClone(next), documentRevision: server.documentRevision! + 1 };
      setDoc(next);
    }} />;
  }

  function commitResource(kind: 'upload' | 'patch' | 'delete' | 'link' | 'unlink') {
    server = structuredClone(server);
    server.documentRevision = server.documentRevision! + 1;
    server.updatedAt = '2026-10-30T15:00:00.000Z';
    const node = server.nodes.find(item => item.id === attachment.nodeId)!;
    if (kind === 'upload') node.attachments = [{ id: attachment.refId, attachmentId: attachment.id, kind: 'file', order: 0, originalName: attachment.originalName }];
    if (kind === 'patch') node.attachments = (node.attachments ?? []).map(ref => ({ ...ref, caption: 'New caption' }));
    if (kind === 'delete') node.attachments = [];
    if (kind === 'link') node.links = [{ id: 'link-resource', url: 'https://example.invalid/reference', title: 'Referensi' }];
    if (kind === 'unlink') node.links = [];
    return { ok: true, map: structuredClone(server), attachment: { ...attachment, ...(kind === 'patch' ? { caption: 'New caption' } : {}) } };
  }

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('peta-editor-guide-seen', '1');
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    server = { ...createDocument('map-resource-revision', 'Client label'), documentRevision: 7 };
    client = structuredClone(server);
    attachment = { id: 'asset-resource', refId: 'ref-resource', mapId: server.mapId, nodeId: server.nodes[0]!.id, kind: 'file', originalName: 'sample.txt', mimeType: 'text/plain', sizeBytes: 7, decorative: false, displayMode: 'list', status: 'ready', createdAt: server.updatedAt };
    for (const mock of Object.values(api)) mock.mockReset();
    api.fetchNodeAttachments.mockImplementation(async (_mapId: string, nodeId: string) => ({ ok: true, attachments: server.nodes.find(node => node.id === nodeId)?.attachments?.length ? [attachment] : [] }));
    api.uploadNodeAttachment.mockImplementation(async () => commitResource('upload'));
    api.updateNodeAttachment.mockImplementation(async () => commitResource('patch'));
    api.deleteNodeAttachment.mockImplementation(async () => commitResource('delete'));
    api.createNodeLink.mockImplementation(async () => commitResource('link'));
    api.deleteNodeLink.mockImplementation(async () => commitResource('unlink'));
    changed = vi.fn(); toast = vi.fn();
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount()); host.remove();
    vi.restoreAllMocks(); vi.unstubAllGlobals(); window.localStorage.clear();
  });

  async function open() {
    await act(async () => root.render(<Harness />));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Buka lampiran"]')!.click());
  }

  async function upload() {
    const input = host.querySelector<HTMLInputElement>('.attachment-panel input[type="file"][accept*=".txt"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['example'], 'sample.txt', { type: 'text/plain' })] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  }

  async function createLink() {
    const input = host.querySelector<HTMLInputElement>('.node-link-form input[type="url"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'https://example.invalid/reference');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector('form.node-link-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  }

  it.each(['upload', 'patch', 'delete', 'link', 'unlink'] as const)('blocks a %s partial merge after client7, external label8 and own resource9', async kind => {
    if (kind === 'patch' || kind === 'delete') server.nodes[0]!.attachments = [{ id: attachment.refId, attachmentId: attachment.id, kind: 'file', order: 0 }];
    if (kind === 'unlink') server.nodes[0]!.links = [{ id: 'link-resource', url: 'https://example.invalid/reference', title: 'Referensi' }];
    client = structuredClone(server);
    await open();
    server.nodes[0]!.label = 'Other tab label'; server.documentRevision = 8;
    if (kind === 'upload') await upload();
    if (kind === 'link') await createLink();
    if (kind === 'delete') await act(async () => host.querySelector<HTMLButtonElement>('.attachment-delete')!.click());
    if (kind === 'unlink') await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Hapus tautan Referensi"]')!.click());
    if (kind === 'patch') await act(async () => host.querySelector('input[placeholder="Keterangan singkat"]')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(server.documentRevision).toBe(9);
    expect(server.nodes[0]!.label).toBe('Other tab label');
    expect(client.documentRevision).toBe(7);
    expect(changed).not.toHaveBeenCalled();
    const alert = host.querySelector('.attachment-error[role="alert"]');
    expect(alert?.textContent).toContain('Muat ulang peta');
    expect(alert?.textContent).toContain('mungkin sudah tersimpan');
    expect(alert?.querySelector('button')).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it.each(['upload', 'link'] as const)('accepts a normal7→8 %s and allows the following CAS save', async kind => {
    await open();
    if (kind === 'upload') await upload(); else await createLink();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls[0]![0].documentRevision).toBe(8);
    expect(server.documentRevision).toBe(9);
    expect(server.nodes[0]!.label).toBe('Client label');
    expect(kind === 'upload' ? server.nodes[0]!.attachments : server.nodes[0]!.links).toHaveLength(1);
    expect(host.querySelector('.attachment-error')).toBeNull();
  });

  it('checks the latest document when an older upload response resolves after a newer document arrives', async () => {
    let complete!: (value: ReturnType<typeof commitResource>) => void;
    api.uploadNodeAttachment.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    await open(); await upload();
    const oldResponse = commitResource('upload');
    server = { ...server, documentRevision: 9, nodes: server.nodes.map(node => ({ ...node, label: 'Latest server label' })) };
    await act(async () => replaceClient(structuredClone(server)));
    await act(async () => complete(oldResponse));
    expect(changed).not.toHaveBeenCalled();
    expect(client.nodes[0]!.label).toBe('Latest server label');
    expect(client.documentRevision).toBe(9);
    expect(host.querySelector('.attachment-error')?.textContent).toContain('Muat ulang peta');
  });

  it('accepts the same revision when the upload response base has already reached the client', async () => {
    let complete!: (value: ReturnType<typeof commitResource>) => void;
    api.uploadNodeAttachment.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    await open(); await upload();
    const response = commitResource('upload');
    await act(async () => replaceClient({ ...structuredClone(server), nodes: server.nodes.map(node => ({ ...node, label: 'Draft while upload completes' })) }));
    await act(async () => complete(response));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(client.documentRevision).toBe(8);
    expect(server.nodes[0]!.label).toBe('Draft while upload completes');
    expect(server.nodes[0]!.attachments).toHaveLength(1);
    expect(host.querySelector('.attachment-error')).toBeNull();
  });

  it('keeps an unsaved node deletion instead of resurrecting the upload target from the response', async () => {
    const child = { ...structuredClone(server.nodes[0]!), id: 'child-deleted', parentId: server.nodes[0]!.id, label: 'Upload target', x: 320 };
    server.nodes.push(child); client = structuredClone(server); attachment.nodeId = child.id;
    let complete!: (value: ReturnType<typeof commitResource>) => void;
    api.uploadNodeAttachment.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    await open();
    await act(async () => host.querySelector('[data-node-id="child-deleted"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })));
    await upload();
    const response = commitResource('upload');
    await act(async () => replaceClient({ ...client, nodes: client.nodes.filter(node => node.id !== child.id) }));
    await act(async () => complete(response));
    expect(changed).not.toHaveBeenCalled();
    expect(client.nodes.map(node => node.id)).not.toContain(child.id);
    expect(client.documentRevision).toBe(7);
    expect(host.querySelector('.attachment-error')?.textContent).toContain('Muat ulang peta');
  });

  it('does not merge a late response into a different map with a coincidentally contiguous revision', async () => {
    let complete!: (value: ReturnType<typeof commitResource>) => void;
    api.uploadNodeAttachment.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    await open(); await upload();
    const response = commitResource('upload');
    const differentMap = { ...createDocument('map-next', 'Different map'), documentRevision: 7 };
    await act(async () => replaceClient(differentMap));
    await act(async () => complete(response));
    expect(changed).not.toHaveBeenCalled();
    expect(client.mapId).toBe('map-next');
    expect(client.nodes[0]!.label).toBe('Different map');
  });

  it('keeps ordinary network upload failures retryable', async () => {
    api.uploadNodeAttachment.mockRejectedValueOnce(new Error('Network unavailable'));
    await open(); await upload();
    expect(host.querySelector('.attachment-error')?.textContent).toContain('Network unavailable');
    await act(async () => host.querySelector<HTMLButtonElement>('.attachment-error button')!.click());
    expect(api.uploadNodeAttachment).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.attachment-error')).toBeNull();
  });
});
