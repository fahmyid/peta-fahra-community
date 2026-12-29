// @vitest-environment jsdom

import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addChild, moveNodeInOutline } from '@peta/editor-core';
import { createRoot } from '@peta/document-schema';
import { CommandPalette } from './CommandPalette';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function callbacks() {
  return {
    onClose: vi.fn(),
    onSelectNode: vi.fn(),
    onFit: vi.fn(),
    onActualSize: vi.fn(),
    onZoomSelection: vi.fn(),
    onAddChild: vi.fn(),
    onAddSibling: vi.fn(),
    onEditNode: vi.fn(),
    onToggleProperties: vi.fn(),
    onToggleCollapse: vi.fn(),
    onAutoLayout: vi.fn(),
    onMoveOutline: vi.fn(),
    onOpenMoveNode: vi.fn(),
    canMoveOutline: vi.fn().mockReturnValue(false),
    canMoveToNode: false,
  };
}

describe('CommandPalette keyboard navigation', () => {
  let host: HTMLDivElement;
  let reactRoot: ReturnType<typeof createReactRoot>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createReactRoot(host);
  });

  afterEach(async () => {
    await act(async () => reactRoot.unmount());
    host.remove();
  });

  it('connects the combobox to one listbox and runs the active option with Enter', async () => {
    const handlers = callbacks();
    const mapDocument = createRoot('map_palette', 'Rencana');
    await act(async () => {
      reactRoot.render(
        <CommandPalette
          {...handlers}
          doc={mapDocument}
          selectedId={mapDocument.nodes[0]!.id}
          isReadOnly={false}
          canToggleCollapse={false}
        />,
      );
    });

    const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!;
    const listbox = host.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(input.getAttribute('aria-controls')).toBe(listbox.id);
    expect(listbox.querySelectorAll('[role="option"]').length).toBeGreaterThan(5);
    const initialActiveId = input.getAttribute('aria-activedescendant');
    expect(globalThis.document.getElementById(initialActiveId!)?.textContent).toContain('Tambah node anak');

    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    const nextActiveId = input.getAttribute('aria-activedescendant');
    expect(nextActiveId).not.toBe(initialActiveId);
    expect(globalThis.document.getElementById(nextActiveId!)?.textContent).toContain('Tambah node saudara');

    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(handlers.onAddSibling).toHaveBeenCalledTimes(1);
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it('skips disabled editing commands in read-only mode', async () => {
    const handlers = callbacks();
    const mapDocument = createRoot('map_palette_readonly', 'Rencana');
    await act(async () => {
      reactRoot.render(
        <CommandPalette
          {...handlers}
          doc={mapDocument}
          selectedId={mapDocument.nodes[0]!.id}
          isReadOnly
          canToggleCollapse={false}
        />,
      );
    });

    const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!;
    const active = globalThis.document.getElementById(input.getAttribute('aria-activedescendant')!);
    expect(active?.textContent).toContain('Buka atau tutup properti');
    expect(active?.getAttribute('aria-disabled')).toBeNull();
  });

  it('keeps node search in the same keyboard-selectable result model', async () => {
    const handlers = callbacks();
    const base = createRoot('map_palette_search', 'Rencana');
    const child = addChild(base, base.nodes[0]!.id);
    child.document.nodes.find((node) => node.id === child.selectedId)!.label = 'Riset pengguna';
    await act(async () => {
      reactRoot.render(
        <CommandPalette
          {...handlers}
          doc={child.document}
          selectedId={base.nodes[0]!.id}
          isReadOnly={false}
          canToggleCollapse
        />,
      );
    });

    const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'Riset pengguna');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain('Riset pengguna');
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(handlers.onSelectNode).toHaveBeenCalledWith(child.selectedId);
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps text-input Home native and exposes an honest empty-result state', async () => {
    const handlers = callbacks();
    const mapDocument = createRoot('map_palette_empty', 'Rencana');
    await act(async () => {
      reactRoot.render(
        <CommandPalette
          {...handlers}
          doc={mapDocument}
          selectedId={mapDocument.nodes[0]!.id}
          isReadOnly={false}
          canToggleCollapse={false}
        />,
      );
    });

    const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'hasil yang tidak ada');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const home = new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true });
    input.dispatchEvent(home);

    expect(home.defaultPrevented).toBe(false);
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Tidak ada');
  });

  it('renders nodes in canonical outline order after a sibling move', async () => {
    const handlers = callbacks();
    const rootDocument = createRoot('map_palette_order', 'Rencana');
    const rootId = rootDocument.nodes[0]!.id;
    const first = addChild(rootDocument, rootId);
    first.document.nodes.find((node) => node.id === first.selectedId)!.label = 'Pertama';
    const second = addChild(first.document, rootId);
    second.document.nodes.find((node) => node.id === second.selectedId)!.label = 'Kedua';
    const moved = moveNodeInOutline(second.document, second.selectedId, 'before');

    await act(async () => {
      reactRoot.render(
        <CommandPalette
          {...handlers}
          doc={moved.document}
          selectedId={second.selectedId}
          isReadOnly={false}
          canToggleCollapse={false}
        />,
      );
    });

    const labels = [...host.querySelectorAll<HTMLElement>('.command-node-result')]
      .map((item) => item.textContent ?? '');
    expect(labels[1]).toContain('Kedua');
    expect(labels[2]).toContain('Pertama');
  });
});
