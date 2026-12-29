// @vitest-environment jsdom

import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot as createMapRoot } from '@peta/document-schema';
import { Library } from './Library';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const pinned = createMapRoot('map_pinned', 'Peta Disematkan');
const regular = createMapRoot('map_regular', 'Peta Reguler');
const archived = createMapRoot('map_archived', 'Peta Arsip');
pinned.updatedAt = '2026-08-15T00:00:00.000Z';
regular.updatedAt = '2026-08-17T00:00:00.000Z';

describe('Library pin and archive actions', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  const onTogglePin = vi.fn().mockResolvedValue(undefined);
  const onArchive = vi.fn().mockResolvedValue(undefined);
  const onRestoreArchive = vi.fn().mockResolvedValue(undefined);

  beforeEach(async () => {
    vi.clearAllMocks();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
    await act(async () => {
      root.render(
        <Library
          docs={[regular, pinned]}
          archivedDocs={[archived]}
          trash={[]}
          favorites={[]}
          pinnedMapIds={[pinned.mapId]}
          onOpen={vi.fn()}
          onCreate={vi.fn()}
          onDelete={vi.fn()}
          onRestore={vi.fn()}
          onPermanentDelete={vi.fn().mockResolvedValue(undefined)}
          onDuplicate={vi.fn()}
          onRename={vi.fn()}
          onImport={vi.fn()}
          onExportAll={vi.fn()}
          onShowToast={vi.fn()}
          onToggleFavorite={vi.fn()}
          onTogglePin={onTogglePin}
          onArchive={onArchive}
          onRestoreArchive={onRestoreArchive}
          serverConnected
          readOnly={false}
          canPurge
          embedded
        />,
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('orders pinned maps first and exposes a textual pinned state', () => {
    const titles = [...host.querySelectorAll<HTMLElement>('.card-title')].map((item) => item.textContent);
    expect(titles).toEqual(['Peta Disematkan', 'Peta Reguler']);
    expect(host.querySelector('.map-pin-status')?.textContent).toContain('Disematkan');
  });

  it('runs pin and archive actions from keyboard-accessible buttons', async () => {
    const cards = [...host.querySelectorAll<HTMLElement>('article.map-card')];
    const pinnedCard = cards.find((card) => card.textContent?.includes('Peta Disematkan'))!;
    const regularCard = cards.find((card) => card.textContent?.includes('Peta Reguler'))!;
    await act(async () => pinnedCard.querySelector<HTMLElement>('summary')!.click());
    await act(async () => regularCard.querySelector<HTMLElement>('summary')!.click());
    const unpin = pinnedCard.querySelector<HTMLButtonElement>('[aria-label="Lepas pin Peta Disematkan"]')!;
    const archiveButton = regularCard.querySelector<HTMLButtonElement>('[aria-label="Arsipkan Peta Reguler"]')!;

    await act(async () => {
      unpin.click();
      await Promise.resolve();
    });
    expect(onTogglePin).toHaveBeenCalledWith(pinned.mapId);

    await act(async () => {
      archiveButton.click();
      await Promise.resolve();
    });
    expect(onArchive).toHaveBeenCalledWith(regular.mapId);
  });

  it('shows archived maps separately and restores them without opening the editor', async () => {
    const archiveTab = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Arsip'))!;
    await act(async () => archiveTab.click());

    expect(host.textContent).toContain('Peta Arsip');
    expect(host.querySelector('.map-card')?.getAttribute('role')).toBeNull();
    await act(async () => host.querySelector<HTMLElement>('article.map-card summary')!.click());
    const restore = host.querySelector<HTMLButtonElement>('[aria-label="Pulihkan Peta Arsip dari Arsip"]')!;
    await act(async () => {
      restore.click();
      await Promise.resolve();
    });
    expect(onRestoreArchive).toHaveBeenCalledWith(archived.mapId);
  });
});
