// @vitest-environment jsdom

import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot as createMapRoot } from '@peta/document-schema';
import { Library } from './Library';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const trash = ['A', 'B', 'C'].map((title, index) => createMapRoot(`map_trash_${index}`, `Peta ${title}`));

describe('Library trash bulk actions', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  async function renderLibrary(onPermanentDelete: (ids: string[]) => Promise<void>) {
    await act(async () => {
      root.render(
        <Library
          docs={[]}
          archivedDocs={[]}
          trash={trash}
          favorites={[]}
          pinnedMapIds={[]}
          onOpen={vi.fn()}
          onCreate={vi.fn()}
          onDelete={vi.fn()}
          onRestore={vi.fn()}
          onPermanentDelete={onPermanentDelete}
          onDuplicate={vi.fn()}
          onRename={vi.fn()}
          onImport={vi.fn()}
          onExportAll={vi.fn()}
          onShowToast={vi.fn()}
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
    const trashTab = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Sampah'))!;
    await act(async () => trashTab.click());
  }

  it('selects all trash, exposes partial state, and submits the exact ids after confirmation', async () => {
    const onPermanentDelete = vi.fn().mockResolvedValue(undefined);
    await renderLibrary(onPermanentDelete);

    const selectAll = host.querySelector<HTMLInputElement>('.trash-select-all input')!;
    await act(async () => selectAll.click());
    expect(selectAll.checked).toBe(true);
    expect(host.textContent).toContain('3 dipilih');

    const itemCheckboxes = [...host.querySelectorAll<HTMLInputElement>('.trash-card-select input')];
    expect(itemCheckboxes).toHaveLength(3);
    expect(itemCheckboxes.every((input) => input.checked)).toBe(true);

    await act(async () => itemCheckboxes[0]!.click());
    expect(selectAll.checked).toBe(false);
    expect(selectAll.indeterminate).toBe(true);
    expect(host.textContent).toContain('2 dipilih');

    await act(async () => selectAll.click());
    const bulkButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Hapus permanen')!;
    await act(async () => bulkButton.click());
    expect(host.textContent).toContain('Kosongkan Sampah?');
    expect(host.textContent).toContain('3 peta akan dihapus permanen');

    const confirmButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Hapus semua 3 peta'))!;
    await act(async () => {
      confirmButton.click();
      await Promise.resolve();
    });
    expect(onPermanentDelete).toHaveBeenCalledWith(trash.map((item) => item.mapId));
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  }, 10000);

  it('keeps the confirmation and offers retry when server purge fails', async () => {
    const onPermanentDelete = vi.fn().mockRejectedValue(new Error('offline'));
    await renderLibrary(onPermanentDelete);

    const firstItem = host.querySelector<HTMLInputElement>('.trash-card-select input')!;
    await act(async () => firstItem.click());
    const bulkButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Hapus permanen')!;
    await act(async () => bulkButton.click());
    const confirmButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Hapus 1 peta'))!;
    await act(async () => {
      confirmButton.click();
      await Promise.resolve();
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Data tetap berada di Sampah');
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Coba Lagi')).toBe(true);
    expect(firstItem.checked).toBe(true);
  }, 10000);
});
