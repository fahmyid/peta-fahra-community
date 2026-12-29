// @vitest-environment jsdom

import { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type MapDocument, type MapNode } from '@peta/document-schema';
import { ApiRequestError, type AttachmentPayload } from '../lib/api';
import { ShareViewer } from './ShareViewer';

const apiMocks = vi.hoisted(() => ({
  fetchShareMap: vi.fn(),
  fetchShareStatus: vi.fn(),
  fetchSharedAttachment: vi.fn(),
}));

vi.mock('../lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/api')>(),
  fetchShareMap: apiMocks.fetchShareMap,
  fetchShareStatus: apiMocks.fetchShareStatus,
  fetchSharedAttachment: apiMocks.fetchSharedAttachment,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function sharePayload(doc: MapDocument, attachments: AttachmentPayload[] = []) {
  return {
    ok: true,
    token: 'share-token',
    role: 'viewer' as const,
    accessMode: 'read-only' as const,
    capabilities: { mapRead: true as const, mapWrite: false as const, commentWrite: false as const },
    documentRevision: doc.documentRevision,
    updatedAt: doc.updatedAt,
    doc,
    attachments,
  };
}

function shareStatusPayload(doc: MapDocument) {
  return {
    mapId: doc.mapId,
    role: 'viewer' as const,
    accessMode: 'read-only' as const,
    capabilities: { mapRead: true as const, mapWrite: false as const, commentWrite: false as const },
    documentRevision: doc.documentRevision,
    updatedAt: doc.updatedAt,
  };
}

function documentWithChild(): MapDocument {
  const doc = createRoot('map_shared_view', 'Rencana Peluncuran');
  const root = doc.nodes[0]!;
  root.notes = 'Catatan lengkap untuk pemilik konteks.';
  root.links = [{ id: 'link_1', title: 'Dokumen acuan', url: 'https://example.com/acuan' }];
  const child: MapNode = {
    ...structuredClone(root),
    id: 'node_child',
    parentId: root.id,
    label: 'Persiapan tim',
    notes: 'Pastikan peran sudah jelas.',
    links: [],
    order: 0,
    x: 320,
    y: 80,
    style: { ...root.style, fontSize: 16 },
  };
  doc.nodes.push(child);
  return doc;
}

describe('ShareViewer public read-only workspace', () => {
  let host: HTMLDivElement;
  let reactRoot: ReturnType<typeof createReactRoot>;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    apiMocks.fetchShareMap.mockReset();
    apiMocks.fetchShareStatus.mockReset();
    apiMocks.fetchSharedAttachment.mockReset().mockRejectedValue(new Error('Fixture image unavailable'));
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }));
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createReactRoot(host);
  });

  afterEach(async () => {
    await act(async () => reactRoot.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('makes the full read-only canvas the primary workspace', async () => {
    const doc = documentWithChild();
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc));

    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });

    expect(apiMocks.fetchShareMap).toHaveBeenCalledWith('share-token', undefined);
    expect(host.querySelector('.share-workspace')).not.toBeNull();
    expect(host.querySelector('.share-map-identity h1')?.textContent).toBe('Rencana Peluncuran');
    expect(host.textContent).toContain('Hanya-baca');
    expect(host.querySelector('.readonly-map-svg')).not.toBeNull();
    expect(host.querySelectorAll('.readonly-map-node')).toHaveLength(2);
    expect(host.querySelector('.share-presence-panel')).toBeNull();
    expect(host.querySelector('.share-cursor-toggle')).toBeNull();
  });

  it('applies the document theme to the complete shared canvas background', async () => {
    const doc = { ...documentWithChild(), theme: 'ocean' as const };
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc));

    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });

    expect(host.querySelector('.share-canvas-shell')?.classList.contains('map-theme-ocean')).toBe(true);
    expect(host.querySelector('.readonly-map-svg')?.classList.contains('map-theme-ocean')).toBe(true);
  });

  it('keeps the password gate actionable with coded error semantics', async () => {
    apiMocks.fetchShareMap.mockRejectedValueOnce(new ApiRequestError('Link ini dilindungi password.', 'http', 401, 'SHARE_PASSWORD_REQUIRED'));

    await act(async () => {
      reactRoot.render(<ShareViewer token="locked-token" />);
      await Promise.resolve();
    });

    expect(host.querySelector('#share-error-title')?.textContent).toContain('password');
    expect(host.querySelector('#share-gate-message')?.getAttribute('role')).toBe('alert');
    expect(host.querySelector('label[for="share-password"]')).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>('#share-password')?.getAttribute('aria-describedby')).toBe('share-gate-message');
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  });

  it('provides a searchable semantic outline and node-context detail', async () => {
    const doc = documentWithChild();
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc));

    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });

    const outlineTrigger = Array.from(host.querySelectorAll<HTMLButtonElement>('.share-topbar-button'))
      .find((button) => button.textContent?.includes('Outline'))!;
    await act(async () => outlineTrigger.click());
    expect(host.querySelector('[role="tree"]')).not.toBeNull();
    expect(host.querySelectorAll('[role="treeitem"]')).toHaveLength(2);

    const query = host.querySelector<HTMLInputElement>('#share-outline-query')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(query, 'Persiapan');
      query.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('[role="treeitem"]')).toHaveLength(1);

    await act(async () => host.querySelector<HTMLButtonElement>('[role="treeitem"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('.share-panel-primary')!.click());
    expect(host.querySelector('#share-panel-title')?.textContent).toBe('Detail node');
    expect(host.textContent).toContain('Pastikan peran sudah jelas.');
  });

  it.each([false, true])('moves focus into a newly mobile modal with filtered return node: %s', async (filteredReturnNode) => {
    const media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal('matchMedia', vi.fn((query: string) => query === '(max-width: 760px)' ? media : {
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(documentWithChild()));
    await act(async () => reactRoot.render(<ShareViewer token="share-token" />));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-expanded="false"].share-topbar-button')!.click());
    if (filteredReturnNode) {
      await act(async () => host.querySelector<HTMLButtonElement>('[role="treeitem"]')!.click());
      const query = host.querySelector<HTMLInputElement>('#share-outline-query')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(query, 'Persiapan');
        query.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(host.querySelectorAll('[role="treeitem"]')).toHaveLength(1);
    }
    const frame = host.querySelector<HTMLElement>('.readonly-map-frame')!;
    frame.focus();
    expect(document.activeElement).toBe(frame);
    expect(host.querySelector('.share-panel')?.getAttribute('role')).toBe('region');
    await act(async () => {
      media.matches = true;
      for (const [, callback] of media.addEventListener.mock.calls) (callback as () => void)();
    });
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)); });
    const panel = host.querySelector<HTMLElement>('.share-panel')!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(host.querySelector<HTMLAnchorElement>('.share-skip-link')?.tabIndex).toBe(-1);
    const close = host.querySelector<HTMLButtonElement>('.share-panel-close')!;
    close.focus();
    await act(async () => close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })));
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(close);
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(close);
    await act(async () => {
      media.matches = false;
      for (const [, callback] of media.addEventListener.mock.calls) (callback as () => void)();
    });
    expect(panel.getAttribute('role')).toBe('region');
    expect(host.querySelector('.share-canvas-shell')?.hasAttribute('inert')).toBe(false);
    frame.focus();
    expect(document.activeElement).toBe(frame);
  });

  it('moves a hidden descendant selection to its parent when the outline is collapsed by keyboard', async () => {
    const doc = documentWithChild();
    const canonical = JSON.stringify(doc);
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc));
    await act(async () => reactRoot.render(<ShareViewer token="share-token" />));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-expanded="false"].share-topbar-button')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-outline-node-id="node_child"]')!.click());
    const rootItem = host.querySelector<HTMLButtonElement>('[role="treeitem"]')!;
    await act(async () => rootItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })));
    expect(host.querySelector('[data-node-id="node_child"]')).toBeNull();
    expect(rootItem.getAttribute('aria-selected')).toBe('true');
    expect(rootItem.getAttribute('aria-expanded')).toBe('false');
    expect(JSON.stringify(doc)).toBe(canonical);
  });

  it('ignores a late response from the previous token', async () => {
    let resolveFirst!: (payload: ReturnType<typeof sharePayload>) => void;
    const first = new Promise<ReturnType<typeof sharePayload>>((resolve) => { resolveFirst = resolve; });
    const secondDoc = createRoot('map_second', 'Peta Token Kedua');
    apiMocks.fetchShareMap.mockImplementation((activeToken: string) => activeToken === 'token-one' ? first : Promise.resolve(sharePayload(secondDoc)));

    await act(async () => {
      reactRoot.render(<ShareViewer token="token-one" />);
      await Promise.resolve();
      reactRoot.render(<ShareViewer token="token-two" />);
      await Promise.resolve();
    });
    expect(host.textContent).toContain('Peta Token Kedua');

    await act(async () => {
      resolveFirst(sharePayload(createRoot('map_first', 'Respons Lama')));
      await first;
    });
    expect(host.textContent).toContain('Peta Token Kedua');
    expect(host.textContent).not.toContain('Respons Lama');
  });

  it('shows a specific expired-link recovery state', async () => {
    apiMocks.fetchShareMap.mockRejectedValueOnce(new ApiRequestError('Link sudah kedaluwarsa.', 'http', 410, 'SHARE_EXPIRED'));

    await act(async () => {
      reactRoot.render(<ShareViewer token="expired-token" />);
      await Promise.resolve();
    });

    expect(host.querySelector('#share-error-title')?.textContent).toBe('Link sudah kedaluwarsa');
    expect(host.textContent).toContain('membuat link baru');
  });

  it('shows a Retry-After countdown and disables the recovery action', async () => {
    apiMocks.fetchShareMap.mockRejectedValueOnce(new ApiRequestError('Terlalu banyak permintaan.', 'http', 429, 'SHARE_RATE_LIMITED', 12));

    await act(async () => {
      reactRoot.render(<ShareViewer token="rate-limited-token" />);
      await Promise.resolve();
    });

    expect(host.textContent).toContain('Coba lagi dalam 12 detik.');
    expect(host.querySelector<HTMLButtonElement>('button:not([type="submit"])')?.disabled).toBe(true);
  });

  it('preserves the canvas viewport when a refresh returns the same revision', async () => {
    const doc = documentWithChild();
    doc.documentRevision = 7;
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc));
    apiMocks.fetchShareStatus.mockResolvedValue(shareStatusPayload(doc));
    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });

    const zoomIn = host.querySelector<HTMLButtonElement>('[aria-label="Perbesar peta"]')!;
    await act(async () => zoomIn.click());
    const zoomBefore = host.querySelector('.readonly-map-zoom')?.textContent;

    const menu = host.querySelector<HTMLButtonElement>('.share-info-trigger')!;
    await act(async () => menu.click());
    const refresh = Array.from(host.querySelectorAll<HTMLButtonElement>('.share-info-actions button'))
      .find((button) => button.textContent?.includes('Periksa pembaruan'))!;
    await act(async () => {
      refresh.click();
      await Promise.resolve();
    });

    expect(apiMocks.fetchShareStatus).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.readonly-map-zoom')?.textContent).toBe(zoomBefore);
  });

  it('stops showing a stale snapshot when access expires after initial load', async () => {
    const doc = documentWithChild();
    apiMocks.fetchShareMap
      .mockResolvedValueOnce(sharePayload(doc));
    apiMocks.fetchShareStatus.mockRejectedValueOnce(new ApiRequestError('Link sudah kedaluwarsa.', 'http', 410, 'SHARE_EXPIRED'));
    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });

    await act(async () => host.querySelector<HTMLButtonElement>('.share-info-trigger')!.click());
    const refresh = Array.from(host.querySelectorAll<HTMLButtonElement>('.share-info-actions button'))
      .find((button) => button.textContent?.includes('Periksa pembaruan'))!;
    await act(async () => {
      refresh.click();
      await Promise.resolve();
    });

    expect(host.querySelector('.share-workspace')).toBeNull();
    expect(host.querySelector('#share-error-title')?.textContent).toBe('Link sudah kedaluwarsa');
  });

  it('keeps the last readable snapshot when a refresh has a transient server failure', async () => {
    const doc = documentWithChild();
    doc.documentRevision = 9;
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc));
    apiMocks.fetchShareStatus.mockRejectedValueOnce(new ApiRequestError('Server sibuk.', 'http', 503));

    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });
    await act(async () => host.querySelector<HTMLButtonElement>('.share-info-trigger')!.click());
    const refresh = Array.from(host.querySelectorAll<HTMLButtonElement>('.share-info-actions button'))
      .find((button) => button.textContent?.includes('Periksa pembaruan'))!;
    await act(async () => {
      refresh.click();
      await Promise.resolve();
    });

    expect(host.querySelector('.share-workspace')).not.toBeNull();
    expect(host.textContent).toContain('Koneksi terputus, menampilkan versi terakhir');
    expect(host.textContent).toContain('Peta bersama belum dapat dibuka. Coba muat ulang sebentar lagi.');
  });

  it('reveals a collapsed search result with its full breadcrumb', async () => {
    const doc = documentWithChild();
    doc.nodes[0]!.collapsed = true;
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc));

    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });
    await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('.share-topbar-button'))
      .find((button) => button.textContent?.includes('Outline'))!.click());
    const query = host.querySelector<HTMLInputElement>('#share-outline-query')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(query, 'Persiapan');
      query.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(host.querySelector('.share-outline-breadcrumb')?.textContent).toBe('Rencana Peluncuran › Persiapan tim');
    expect(host.textContent).toContain('termasuk cabang yang sedang dilipat');
    await act(async () => host.querySelector<HTMLButtonElement>('[role="treeitem"]')!.click());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(query, '');
      query.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('[role="treeitem"]')).toHaveLength(2);
  });

  it('keeps a reader-opened branch and camera across a new revision without changing the source document', async () => {
    const doc = documentWithChild();
    doc.nodes[0]!.collapsed = true;
    doc.documentRevision = 1;
    const original = JSON.stringify(doc);
    apiMocks.fetchShareMap.mockResolvedValueOnce(sharePayload(doc));
    await act(async () => reactRoot.render(<ShareViewer token="share-token" />));
    expect(host.querySelector('[data-node-id="node_child"]')).toBeNull();
    await act(async () => host.querySelector<SVGGElement>('.readonly-map-disclosure')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(host.querySelector('[data-node-id="node_child"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Perbesar peta"]')!.click());
    const camera = host.querySelector('.readonly-map-svg')!.getAttribute('viewBox');
    const revised = structuredClone(doc);
    revised.documentRevision = 2;
    revised.nodes[1]!.notes = 'Updated content';
    apiMocks.fetchShareStatus.mockResolvedValue(shareStatusPayload(revised));
    apiMocks.fetchShareMap.mockResolvedValueOnce(sharePayload(revised));
    await act(async () => host.querySelector<HTMLButtonElement>('.share-info-trigger')!.click());
    await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('.share-info-actions button'))
      .find((button) => button.textContent?.includes('Periksa pembaruan'))!.click());
    expect(host.querySelector('[data-node-id="node_child"]')).not.toBeNull();
    expect(host.querySelector('.readonly-map-svg')!.getAttribute('viewBox')).toBe(camera);
    expect(host.querySelector('.readonly-map-disclosure')!.getAttribute('aria-expanded')).toBe('true');
    expect(JSON.stringify(doc)).toBe(original);
    expect(revised.nodes[0]!.collapsed).toBe(true);
  });

  it('makes mobile panels modal and returns focus on Escape, while ordinary taps only select', async () => {
    vi.mocked(window.matchMedia).mockImplementation((query) => ({ matches: query.includes('max-width'), addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList));
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(documentWithChild()));
    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });

    const outlineTrigger = Array.from(host.querySelectorAll<HTMLButtonElement>('.share-topbar-button'))
      .find((button) => button.textContent?.includes('Outline'))!;
    outlineTrigger.focus();
    await act(async () => outlineTrigger.click());
    expect(host.querySelector('.share-topbar')?.hasAttribute('inert')).toBe(true);
    expect(host.querySelector('.share-canvas-shell')?.getAttribute('aria-hidden')).toBe('true');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    expect(host.querySelector('.share-panel')).toBeNull();
    expect(document.activeElement).toBe(outlineTrigger);

    const node = host.querySelector<SVGGElement>('.readonly-map-node')!;
    const frame = host.querySelector<HTMLDivElement>('.readonly-map-frame')!;
    await act(async () => node.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(host.querySelector('.share-panel')).toBeNull();
    await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('.readonly-map-node-actions button')).find((button) => button.textContent?.includes('Detail node'))!.click());
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.share-panel-close')!.click();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    expect(document.activeElement === node || document.activeElement === frame).toBe(true);
  });

  it('implements roving focus and keyboard navigation for the outline tree', async () => {
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(documentWithChild()));
    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });
    await act(async () => host.querySelector<HTMLButtonElement>('.share-topbar-button')!.click());
    const items = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="treeitem"]'));
    expect(items[0]?.tabIndex).toBe(0);
    expect(items[0]?.getAttribute('aria-expanded')).toBe('true');
    await act(async () => items[0]?.focus());

    await act(async () => items[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(document.activeElement).toBe(items[1]);
    expect(items[1]?.tabIndex).toBe(0);

    await act(async () => items[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })));
    expect(document.activeElement).toBe(items[0]);
    await act(async () => items[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(document.activeElement).toBe(items[1]);
    await act(async () => items[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(host.querySelector('#share-panel-title')?.textContent).toBe('Outline');
    expect(host.querySelector('[data-outline-node-id="node_child"]')?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.share-canvas-shell')?.hasAttribute('inert')).toBe(false);
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.share-panel-close')!.click();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    expect(document.activeElement).toBe(host.querySelector('.readonly-map-frame'));
  });

  it('shows attachment metadata and a deduplicated legacy node link', async () => {
    const doc = documentWithChild();
    const root = doc.nodes[0]!;
    root.link = 'https://example.com/legacy';
    root.attachments = [{ id: 'ref_image', attachmentId: 'attachment_image', kind: 'image', order: 0 }];
    const attachment: AttachmentPayload = {
      id: 'attachment_image', refId: 'ref_image', mapId: doc.mapId, nodeId: root.id, kind: 'image',
      originalName: 'diagram.png', mimeType: 'image/png', sizeBytes: 1536, caption: 'Diagram keputusan',
      altText: 'Alur keputusan dari kiri ke kanan', decorative: false, displayMode: 'thumbnail', status: 'ready', createdAt: doc.updatedAt,
    };
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc, [attachment]));
    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });
    await act(async () => host.querySelector<SVGGElement>('.readonly-map-node')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('.readonly-map-node-actions button')).find((button) => button.textContent?.includes('Detail node'))!.click());

    expect(host.textContent).toContain('image/png · 1,5 KB');
    expect(host.textContent).toContain('Diagram keputusan');
    expect(host.textContent).toContain('Teks alternatif: Alur keputusan dari kiri ke kanan');
    const links = Array.from(host.querySelectorAll<HTMLAnchorElement>('.share-resource-item'));
    expect(links.filter((link) => link.href === 'https://example.com/legacy')).toHaveLength(1);
    expect(links.filter((link) => link.href === 'https://example.com/acuan')).toHaveLength(1);
  });

  it('separates image preview from explicit download', async () => {
    const doc = documentWithChild();
    const root = doc.nodes[0]!;
    root.attachments = [{ id: 'ref_image', attachmentId: 'attachment_image', kind: 'image', order: 0 }];
    const attachment: AttachmentPayload = {
      id: 'attachment_image', refId: 'ref_image', mapId: doc.mapId, nodeId: root.id, kind: 'image',
      originalName: 'diagram.png', mimeType: 'image/png', sizeBytes: 1536, caption: 'Diagram keputusan',
      altText: 'Alur keputusan dari kiri ke kanan', decorative: false, displayMode: 'thumbnail', status: 'ready', createdAt: doc.updatedAt,
    };
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc, [attachment]));
    apiMocks.fetchSharedAttachment.mockResolvedValue({ blob: new Blob(['image'], { type: 'image/png' }), fileName: 'diagram.png' });
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURL = vi.fn().mockReturnValue('blob:share-preview');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });

    try {
      await act(async () => {
        reactRoot.render(<ShareViewer token="share-token" />);
        await Promise.resolve();
      });
      await act(async () => host.querySelector<SVGGElement>('.readonly-map-node')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('.readonly-map-node-actions button')).find((button) => button.textContent?.includes('Detail node'))!.click());
      const previewButton = Array.from(host.querySelectorAll<HTMLButtonElement>('.share-resource-action'))
        .find((button) => button.textContent?.includes('Pratinjau'))!;
      expect(previewButton).not.toBeNull();
      expect(Array.from(host.querySelectorAll<HTMLButtonElement>('.share-resource-action')).some((button) => button.textContent?.includes('Unduh'))).toBe(true);
      await act(async () => {
        previewButton.click();
        await Promise.resolve();
      });
      expect(host.querySelector('.share-attachment-preview img')?.getAttribute('alt')).toBe('Alur keputusan dari kiri ke kanan');
      expect(apiMocks.fetchSharedAttachment).toHaveBeenCalledWith('share-token', 'attachment_image', undefined);
    } finally {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectURL });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectURL });
    }
  });

  it.each([
    ['Pratinjau', 'success', 'token'], ['Pratinjau', 'failure', 'token'],
    ['Unduh', 'success', 'token'], ['Unduh', 'failure', 'token'],
    ['Pratinjau', 'success', 'revoked'], ['Unduh', 'success', 'revoked'],
    ['Pratinjau', 'success', 'refresh'], ['Unduh', 'success', 'refresh'],
  ])('scopes delayed %s %s to access lifetime after %s', async (action, outcome, transition) => {
    const doc = documentWithChild();
    doc.documentRevision = 1;
    doc.nodes[0]!.attachments = [{ id: 'ref_pdf', attachmentId: 'attachment_pdf', kind: 'file', order: 0 }];
    const attachment: AttachmentPayload = {
      id: 'attachment_pdf', refId: 'ref_pdf', mapId: doc.mapId, nodeId: doc.nodes[0]!.id, kind: 'file',
      originalName: 'rencana.pdf', mimeType: 'application/pdf', sizeBytes: 128, status: 'ready', createdAt: doc.updatedAt,
      decorative: false, displayMode: 'list',
    };
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc, [attachment]));
    let resolveOld!: (value: { blob: Blob; fileName: string }) => void;
    let rejectOld!: (error: Error) => void;
    const oldRequest = new Promise<{ blob: Blob; fileName: string }>((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
    apiMocks.fetchSharedAttachment.mockReturnValueOnce(oldRequest).mockReturnValue(new Promise(() => {}));
    const createUrl = vi.fn().mockReturnValue('blob:scoped-preview');
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createUrl;
      static revokeObjectURL = vi.fn();
    });
    const downloadClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const openDetail = async () => {
      await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('.readonly-map-node-actions button'))
        .find((button) => button.textContent?.includes('Detail node'))!.click());
    };
    const start = async () => {
      await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('.share-resource-action'))
        .find((button) => button.textContent === action)!.click());
    };
    try {
      await act(async () => reactRoot.render(<ShareViewer token="old-token" />));
      await openDetail();
      await start();
      if (transition === 'token') {
        await act(async () => reactRoot.render(<ShareViewer token="new-token" />));
        await openDetail();
        await start();
      } else {
        if (transition === 'revoked') apiMocks.fetchShareStatus.mockRejectedValue(new ApiRequestError('Revoked', 'http', 404, 'SHARE_UNAVAILABLE'));
        else apiMocks.fetchShareStatus.mockResolvedValue(shareStatusPayload(doc));
        await act(async () => host.querySelector<HTMLButtonElement>('.share-info-trigger')!.click());
        await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('.share-info-actions button'))
          .find((button) => button.textContent?.includes('Periksa pembaruan'))!.click());
      }
      await act(async () => {
        if (outcome === 'success') resolveOld({ blob: new Blob(['pdf'], { type: 'application/pdf' }), fileName: 'old.pdf' });
        else rejectOld(new Error('Obsolete attachment error'));
        await oldRequest.catch(() => {});
      });
      expect(createUrl).toHaveBeenCalledTimes(transition === 'refresh' ? 1 : 0);
      expect(downloadClick).toHaveBeenCalledTimes(transition === 'refresh' && action === 'Unduh' ? 1 : 0);
      expect(host.textContent).not.toContain('Obsolete attachment error');
      if (transition === 'token') {
        expect(host.textContent).toContain(action === 'Pratinjau' ? 'Menyiapkan...' : 'Mengunduh...');
        expect(host.querySelector('.share-attachment-preview')).toBeNull();
      } else if (transition === 'revoked') {
        expect(host.querySelector('.share-workspace')).toBeNull();
      } else if (action === 'Pratinjau') {
        await openDetail();
        expect(host.querySelector('.share-attachment-preview iframe')?.getAttribute('src')).toBe('blob:scoped-preview');
      }
    } finally {
      downloadClick.mockRestore();
    }
  });

  it('exposes connector, annotation, and attachment meaning to assistive technology', async () => {
    const doc = documentWithChild();
    doc.connectors = [{ id: 'connector_1', sourceId: doc.nodes[0]!.id, targetId: doc.nodes[1]!.id, label: 'bergantung pada', color: '#57b8f4', dashed: false, arrow: true }];
    doc.drawings = [{ id: 'drawing_1', type: 'text', x: 20, y: 20, width: 180, height: 40, rotation: 0, color: '#fff', opacity: 1, text: 'Catatan visual' }];
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(doc));

    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });

    const summary = host.querySelector('.readonly-map-semantic-summary');
    expect(summary?.textContent).toContain('Relasi: Rencana Peluncuran ke Persiapan tim (bergantung pada).');
    expect(summary?.textContent).toContain('Anotasi: Catatan visual.');
    expect(host.querySelector('.share-readonly-canvas')?.getAttribute('aria-describedby')).toBe(summary?.id);
  });

  it('shows clipboard failure guidance and keeps an ultra-narrow structural contract', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    apiMocks.fetchShareMap.mockResolvedValue(sharePayload(documentWithChild()));
    await act(async () => {
      reactRoot.render(<ShareViewer token="share-token" />);
      await Promise.resolve();
    });
    await act(async () => host.querySelector<HTMLButtonElement>('.share-info-trigger')!.click());
    const copy = Array.from(host.querySelectorAll<HTMLButtonElement>('.share-info-actions button'))
      .find((button) => button.textContent?.includes('Salin link ini'))!;
    await act(async () => {
      copy.click();
      await Promise.resolve();
    });
    expect(host.querySelector('.share-copy-status')?.textContent).toContain('bilah browser');

    const css = readFileSync('src/styles.css', 'utf8');
    expect(css).toContain('@media (max-width: 360px)');
    expect(css).toMatch(/\.share-brand \{ display: none; \}/);
    expect(css).toMatch(/\.share-readonly-canvas \.readonly-map-toolbar[\s\S]*overflow-x: auto/);
    expect(css).not.toMatch(/readonly-map-toolbar button:nth-last-child/);
  });
});
