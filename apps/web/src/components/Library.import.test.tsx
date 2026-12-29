// @vitest-environment jsdom

import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from './Library';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('Library Markdown import preview', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  const onImport = vi.fn();
  const onShowToast = vi.fn();

  beforeEach(async () => {
    vi.clearAllMocks();
    onImport.mockImplementation(async (document) => ({ ...document, mapId: 'map_saved_by_server' }));
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
    await act(async () => {
      root.render(
        <Library
          docs={[]}
          archivedDocs={[]}
          trash={[]}
          favorites={[]}
          pinnedMapIds={[]}
          onOpen={vi.fn()}
          onCreate={vi.fn()}
          onDelete={vi.fn()}
          onRestore={vi.fn()}
          onPermanentDelete={vi.fn().mockResolvedValue(undefined)}
          onDuplicate={vi.fn()}
          onRename={vi.fn()}
          onImport={onImport}
          onExportAll={vi.fn()}
          onShowToast={onShowToast}
          onToggleFavorite={vi.fn()}
          onTogglePin={vi.fn().mockResolvedValue(undefined)}
          onArchive={vi.fn().mockResolvedValue(undefined)}
          onRestoreArchive={vi.fn().mockResolvedValue(undefined)}
          serverConnected={true}
          readOnly={false}
          canPurge={true}
          embedded
        />,
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  async function chooseFile(file: File) {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    });
  }

  it('previews Markdown without mutation, then imports only after confirmation', async () => {
    await chooseFile(new File(['# Workflow\n- Riset\n  - Wawancara\n- Eksekusi'], 'workflow.md', { type: 'text/markdown' }));

    expect(onImport).not.toHaveBeenCalled();
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Periksa workflow sebelum diimpor');
    expect(dialog.textContent).toContain('Workflow');
    expect(dialog.textContent).toContain('Wawancara');
    expect(document.activeElement?.textContent).toBe('Batal');

    const importButton = [...dialog.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Impor peta')!;
    await act(async () => importButton.click());
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport.mock.calls[0]?.[0].nodes).toHaveLength(4);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(onShowToast).toHaveBeenCalledWith('Draft hasil impor "Workflow" ditambahkan', 'success');
  });

  it('keeps the preview open while saving and offers retry after a server failure', async () => {
    let resolveImport: ((document: Parameters<typeof onImport>[0]) => void) | undefined;
    onImport.mockImplementationOnce((document) => new Promise((resolve) => {
      resolveImport = () => resolve({ ...document, mapId: 'map_saved_after_wait' });
    }));
    await chooseFile(new File(['# Workflow\n- Riset'], 'workflow.md', { type: 'text/markdown' }));

    const importButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Impor peta')!;
    await act(async () => importButton.click());
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Menyimpan peta');
    expect(onShowToast).not.toHaveBeenCalled();

    await act(async () => resolveImport?.(onImport.mock.calls[0]![0]));
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(onShowToast).toHaveBeenCalledWith('Draft hasil impor "Workflow" ditambahkan', 'success');

    onShowToast.mockClear();
    onImport.mockRejectedValueOnce(new Error('Database sedang sibuk'));
    await chooseFile(new File(['# Workflow gagal\n- Riset'], 'gagal.md', { type: 'text/markdown' }));
    const retryImportButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Impor peta')!;
    await act(async () => retryImportButton.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Peta belum tersimpan');
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Coba simpan lagi');
    expect(onShowToast).not.toHaveBeenCalled();

    await act(async () => {
      const retryButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent === 'Coba simpan lagi')!;
      retryButton.click();
    });
    expect(onImport).toHaveBeenCalledTimes(3);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows an actionable error and closes with Escape without importing', async () => {
    await chooseFile(new File(['# Peta\n- [Bahaya](javascript:alert(1))'], 'rusak.md', { type: 'text/markdown' }));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Tautan tidak aman');
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Pilih file lain')).toBe(true);

    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(onImport).not.toHaveBeenCalled();
  });
});
