// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type MapDocument } from '@peta/document-schema';
import { Editor } from './Editor';

const apiMocks = vi.hoisted(() => ({
  fetchMapVersions: vi.fn(),
  fetchMapVersion: vi.fn(),
  restoreMapVersion: vi.fn(),
}));

vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  fetchMapVersions: apiMocks.fetchMapVersions,
  fetchMapVersion: apiMocks.fetchMapVersion,
  restoreMapVersion: apiMocks.restoreMapVersion,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Harness({ initialDocument }: { initialDocument: MapDocument }) {
  const [document, setDocument] = useState(initialDocument);
  return (
    <Editor
      doc={document}
      onBack={() => undefined}
      onChange={setDocument}
      onShowToast={() => undefined}
      serverConnected
      viewportOwnerId="dialog-test"
    />
  );
}

describe('Editor nested dialog keyboard behavior', () => {
  let host: HTMLDivElement;
  let reactRoot: ReturnType<typeof createReactRoot>;

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('peta-editor-guide-seen', '1');
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    apiMocks.fetchMapVersions.mockReset();
    apiMocks.fetchMapVersion.mockReset();
    apiMocks.restoreMapVersion.mockReset();
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createReactRoot(host);
  });

  afterEach(async () => {
    await act(async () => reactRoot.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('closes only the restore confirmation on the first Escape', async () => {
    const mapDocument = createRoot('map_version_dialog', 'Peta Versi');
    const version = {
      id: 'version_1',
      mapId: mapDocument.mapId,
      name: 'Titik aman',
      description: 'Sebelum perubahan',
      summary: '1 node',
      actorType: 'user' as const,
      pinned: false,
      createdAt: '2026-08-30T10:00:00.000Z',
      nodeCount: 1,
      document: mapDocument,
    };
    apiMocks.fetchMapVersions.mockResolvedValue({ ok: true, versions: [version] });
    apiMocks.fetchMapVersion.mockResolvedValue({ ok: true, version });

    await act(async () => reactRoot.render(<Harness initialDocument={mapDocument} />));
    const more = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Lainnya'))!;
    await act(async () => more.click());
    const history = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Riwayat versi'))!;
    await act(async () => {
      history.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const restore = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Pulihkan versi ini'))!;
    expect(restore).toBeDefined();
    await act(async () => restore.click());

    expect(host.querySelectorAll('[role="dialog"], [role="alertdialog"]')).toHaveLength(2);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }));
    });

    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(host.querySelector('[role="dialog"] h3')?.textContent).toBe('Riwayat versi');
  });

  it('restores the editor after a dialog is closed', async () => {
    const mapDocument = createRoot('map_dialog_restore', 'Peta Dialog');
    await act(async () => reactRoot.render(<Harness initialDocument={mapDocument} />));

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: '?',
        bubbles: true,
        cancelable: true,
      }));
    });

    const topbar = host.querySelector<HTMLElement>('.editor-topbar')!;
    const editorBody = host.querySelector<HTMLElement>('.editor-body')!;
    expect(topbar.inert).toBe(true);
    expect(editorBody.inert).toBe(true);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }));
    });

    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(topbar.inert).toBe(false);
    expect(editorBody.inert).toBe(false);
    expect(topbar.getAttribute('aria-hidden')).toBeNull();
    expect(editorBody.getAttribute('aria-hidden')).toBeNull();
  });
});
