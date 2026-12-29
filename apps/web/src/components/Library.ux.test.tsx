// @vitest-environment jsdom

import { act, type ComponentProps } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { createRoot as createMapRoot } from '@peta/document-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from './Library';
import { addChild } from '@peta/editor-core';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('Library main flow', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  const onCreate = vi.fn();
  const onOpen = vi.fn();
  const onRename = vi.fn();
  const documentFixture = createMapRoot('map_library_ux', 'Rencana Peluncuran');

  async function renderLibrary(docs = [documentFixture], readOnly = false, extra: Partial<ComponentProps<typeof Library>> = {}) {
    await act(async () => {
      root.render(
        <Library
          docs={docs}
          archivedDocs={[]}
          trash={[]}
          favorites={[]}
          pinnedMapIds={[]}
          onOpen={onOpen}
          onCreate={onCreate}
          onDelete={vi.fn()}
          onRestore={vi.fn()}
          onPermanentDelete={vi.fn().mockResolvedValue(undefined)}
          onDuplicate={vi.fn()}
          onRename={onRename}
          onImport={vi.fn()}
          onExportAll={vi.fn()}
          onShowToast={vi.fn()}
          onToggleFavorite={vi.fn()}
          onTogglePin={vi.fn().mockResolvedValue(undefined)}
          onArchive={vi.fn().mockResolvedValue(undefined)}
          onRestoreArchive={vi.fn().mockResolvedValue(undefined)}
          serverConnected
          readOnly={readOnly}
          canPurge
          embedded
          {...extra}
        />,
      );
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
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

  it('creates a truly blank map from the primary action', async () => {
    await renderLibrary();
    const createButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Peta kosong')!;

    await act(async () => createButton.click());

    expect(onCreate).toHaveBeenCalledTimes(1);
    const created = onCreate.mock.calls[0]![0];
    expect(created.title).toBe('Peta Baru');
    expect(created.nodes).toHaveLength(1);
    expect(created.nodes[0]?.parentId).toBeNull();
  });

  it('resumes the actual last opened map regardless of pins or search', async () => {
    const recent = createMapRoot('map_recent', 'Terakhir dibaca');
    const pinned = createMapRoot('map_pinned', 'Disematkan');
    await renderLibrary([pinned, recent], false, { pinnedMapIds: [pinned.mapId], lastOpenedMapId: recent.mapId });
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Cari peta"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Disematkan');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const resume = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Lanjut terakhir'))!;
    expect(resume.textContent).toContain(recent.title);
    await act(async () => resume.click());
    expect(onOpen).toHaveBeenCalledWith(recent.mapId);
  });

  it('uses an honest fallback when the remembered map is inaccessible', async () => {
    await renderLibrary([documentFixture], false, { lastOpenedMapId: 'map_removed' });
    expect(host.textContent).not.toContain('Lanjut terakhir');
    const resume = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Buka peta terbaru'))!;
    await act(async () => resume.click());
    expect(onOpen).toHaveBeenCalledWith(documentFixture.mapId);
  });

  it.each(['archivedDocs', 'trash'] as const)('does not resume an inactive map retained as a recoverable draft in %s', async (inactiveCollection) => {
    const inactive = createMapRoot('map_inactive_draft', 'Draft dengan konflik');
    await renderLibrary([inactive, documentFixture], false, { lastOpenedMapId: inactive.mapId, [inactiveCollection]: [inactive] });
    expect(host.textContent).not.toContain('Lanjut terakhir');
    const resume = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Buka peta terbaru'))!;
    expect(resume.textContent).toContain(documentFixture.title);
    await act(async () => resume.click());
    expect(onOpen).toHaveBeenCalledWith(documentFixture.mapId);
  });

  it('opens the exact node matching notes, including matches beyond the first three', async () => {
    let doc = structuredClone(documentFixture);
    let lastId = '';
    for (let index = 0; index < 4; index += 1) {
      const child = addChild(doc, doc.nodes[0]!.id);
      doc = child.document;
      lastId = child.selectedId;
      const node = doc.nodes.find((item) => item.id === lastId)!;
      node.label = `Riset ${index}`;
      node.notes = `Wawancara pelanggan ${index}`;
    }
    await renderLibrary([doc]);
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Cari peta"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'wawancara');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('button.map-search-match')).toHaveLength(4);
    expect(host.textContent).toContain('Catatan: Wawancara pelanggan');
    const extra = host.querySelector<HTMLDetailsElement>('.map-search-additional')!;
    await act(async () => extra.querySelector('summary')!.click());
    expect(extra.open).toBe(true);
    await act(async () => extra.querySelector<HTMLButtonElement>('button')!.click());
    expect(onOpen).toHaveBeenCalledWith(doc.mapId, lastId);
  });

  it('separates template selection and shows visual usage details before creation', async () => {
    await renderLibrary();
    const templateButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Dari template')!;

    await act(async () => templateButton.click());

    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Pilih workflow awal');
    expect(dialog.textContent).toContain('Tata letak');
    expect(dialog.textContent).toContain('Isi awal');
    expect(dialog.querySelectorAll('.template-gallery-preview').length).toBeGreaterThan(3);

    const useMindMap = [...dialog.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Gunakan Peta Ide')!;
    await act(async () => useMindMap.click());

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate.mock.calls[0]![0].title).toBe('Mind Map');
    expect(onCreate.mock.calls[0]![0].nodes.length).toBeGreaterThan(1);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('routes quick-start templates through the preview gallery', async () => {
    await renderLibrary([]);
    const quickStart = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Peta Ide')!;

    await act(async () => quickStart.click());

    expect(onCreate).not.toHaveBeenCalled();
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Pilih workflow awal');
    const preferredAction = [...dialog.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Gunakan Peta Ide')!;
    expect(document.activeElement).toBe(preferredAction);
  });

  it('does not expose the creation gallery shortcut to read-only viewers', async () => {
    await renderLibrary([documentFixture], true);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }));
    });

    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('uses a non-interactive article with explicit open and overflow actions', async () => {
    await renderLibrary();
    const card = host.querySelector<HTMLElement>('article.map-card')!;
    expect(card).not.toBeNull();
    expect(card.getAttribute('role')).toBeNull();
    expect(card.getAttribute('tabindex')).toBeNull();

    const openButton = [...card.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Buka peta')!;
    await act(async () => openButton.click());
    expect(onOpen).toHaveBeenCalledWith(documentFixture.mapId);

    const menu = card.querySelector<HTMLDetailsElement>('details.card-more-menu')!;
    const summary = menu.querySelector<HTMLElement>('summary')!;
    await act(async () => summary.click());
    expect(menu.open).toBe(true);
    expect(menu.querySelector('.card-menu-popover')).not.toBeNull();
    expect(menu.querySelector('[role="menu"]')).toBeNull();
  });

  it('traps rename dialog focus, closes with Escape, and restores focus', async () => {
    await renderLibrary();
    const menu = host.querySelector<HTMLDetailsElement>('details.card-more-menu')!;
    await act(async () => menu.querySelector<HTMLElement>('summary')!.click());
    const renameButton = [...menu.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Ubah nama'))!;

    renameButton.focus();
    await act(async () => renameButton.click());
    const input = host.querySelector<HTMLInputElement>('#rename-map-title')!;
    const libraryRoot = host.querySelector<HTMLElement>('.library-embedded-root')!;
    expect(document.activeElement).toBe(input);
    expect(libraryRoot.hasAttribute('inert')).toBe(true);
    expect(libraryRoot.getAttribute('aria-hidden')).toBe('true');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('#rename-map-title')).toBeNull();
    expect(document.activeElement).toBe(renameButton);
    expect(libraryRoot.hasAttribute('inert')).toBe(false);
    expect(libraryRoot.getAttribute('aria-hidden')).toBeNull();
  });
});
