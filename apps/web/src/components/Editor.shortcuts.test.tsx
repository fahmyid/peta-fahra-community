// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeNodeRenderDimensions, createRoot as createMapRoot, resolveNodeVisualStyle } from '@peta/document-schema';
import type { MapDocument } from '@peta/document-schema';
import { addChild, renameNode } from '@peta/editor-core';
import { calculateTouchGesture, Editor, getClipboardAttachmentFile } from './Editor';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Harness({ onDocument, onDocumentChange }: { onDocument: (doc: MapDocument) => void; onDocumentChange?: (doc: MapDocument) => void }) {
  const [doc, setDoc] = useState(() => createMapRoot('map_shortcut_test', 'Peta Uji'));

  onDocument(doc);

  return (
    <Editor
      doc={doc}
      onBack={() => undefined}
      onChange={(nextDocument) => {
        onDocumentChange?.(nextDocument);
        setDoc(nextDocument);
      }}
      onShowToast={() => undefined}
      serverConnected={true}
    />
  );
}

function typeIntoInlineEditor(editor: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(editor, value);
  editor.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Editor keyboard and property panel regression', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  let latestDocument: MapDocument;
  let onDocumentChange: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    window.localStorage.clear();
    window.localStorage.setItem('peta-editor-guide-seen', '1');
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
    onDocumentChange = vi.fn();

    await act(async () => {
      root.render(<Harness onDocument={(doc) => { latestDocument = doc; }} onDocumentChange={onDocumentChange} />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  it('continues quick creation with Tab while the new node label is being edited', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport');
    expect(canvas).not.toBeNull();

    canvas!.focus();
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });

    expect(latestDocument.nodes).toHaveLength(2);
    const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input');
    expect(editor).not.toBeNull();

    await act(async () => {
      editor!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });

    expect(latestDocument.nodes).toHaveLength(3);
    const firstChild = latestDocument.nodes.find((node) => node.parentId === latestDocument.nodes[0]?.id);
    const grandchild = latestDocument.nodes.find((node) => node.parentId === firstChild?.id);
    expect(firstChild).toBeDefined();
    expect(grandchild).toBeDefined();
  });

  it('lets Escape pause canvas shortcuts so Tab can leave without changing the map', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => canvas.dispatchEvent(escape));
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    await act(async () => canvas.dispatchEvent(tab));

    expect(escape.defaultPrevented).toBe(true);
    expect(tab.defaultPrevented).toBe(false);
    expect(latestDocument.nodes).toHaveLength(1);
    expect(host.querySelector('#canvas-keyboard-help')?.textContent).toContain('Escape lalu Tab');
  });

  it('continues quick creation with Enter as a neatly spaced sibling', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    const rootId = latestDocument.nodes.find((node) => node.parentId === null)!.id;
    const siblings = latestDocument.nodes
      .filter((node) => node.parentId === rootId)
      .sort((a, b) => a.order - b.order);
    expect(siblings).toHaveLength(2);
    const firstRender = computeNodeRenderDimensions(siblings[0]!);
    const secondRender = computeNodeRenderDimensions(siblings[1]!);
    expect(siblings[1]!.y - secondRender.height / 2).toBeGreaterThanOrEqual(siblings[0]!.y + firstRender.height / 2 + 28);
    expect(host.querySelector('.node-inline-input')).not.toBeNull();
  });

  it('continues a numbered sibling sequence and places the caret after the prefix', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });

    const firstEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(firstEditor, '1. Tujuan utama');
      firstEditor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    vi.mocked(requestAnimationFrame).mockImplementationOnce((callback) => {
      callback(0);
      return 1;
    });
    await act(async () => {
      firstEditor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    const rootId = latestDocument.nodes.find((node) => node.parentId === null)!.id;
    const siblings = latestDocument.nodes
      .filter((node) => node.parentId === rootId)
      .sort((a, b) => a.order - b.order);
    expect(siblings.map((node) => node.label)).toEqual(['1. Tujuan utama', '2.']);
    const nextEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    expect(nextEditor.value).toBe('2. ');
    expect(nextEditor.selectionStart).toBe(3);
    expect(nextEditor.selectionEnd).toBe(3);
  });

  it('reflows a resized node before placing the next quick-created sibling', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });

    const firstEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(firstEditor, 'Node panjang live ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 cek nyaman');
      firstEditor.dispatchEvent(new Event('input', { bubbles: true }));
      firstEditor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    const rootId = latestDocument.nodes.find((node) => node.parentId === null)!.id;
    const siblings = latestDocument.nodes
      .filter((node) => node.parentId === rootId)
      .sort((a, b) => a.order - b.order);
    expect(siblings).toHaveLength(2);
    const firstRender = computeNodeRenderDimensions(siblings[0]!);
    const secondRender = computeNodeRenderDimensions(siblings[1]!);
    expect(siblings[1]!.y - secondRender.height / 2).toBeGreaterThanOrEqual(siblings[0]!.y + firstRender.height / 2 + 28);
  });

  it('keeps a Tab-created child unnumbered even when its parent starts with a number', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    const parentEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(parentEditor, '1. Bagian');
      parentEditor.dispatchEvent(new Event('input', { bubbles: true }));
      parentEditor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });

    const childEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    expect(childEditor.value).toBe('');
    expect(latestDocument.nodes.find((node) => node.id !== latestDocument.nodes[0]?.id && node.parentId !== latestDocument.nodes[0]?.id)?.label).toBe('');
  });

  it('does not hijack Tab from property panel controls', () => {
    const panelButton = host.querySelector<HTMLButtonElement>('.property-panel button');
    expect(panelButton).not.toBeNull();

    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    panelButton!.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(latestDocument.nodes).toHaveLength(1);

    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    panelButton!.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(false);

    const arrowEvent = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    panelButton!.dispatchEvent(arrowEvent);
    expect(arrowEvent.defaultPrevented).toBe(false);
  });

  it('toggles an inert property panel with P while canvas focus remains in the editor', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport');
    const panel = host.querySelector<HTMLElement>('#node-properties-panel');
    expect(canvas).not.toBeNull();
    expect(panel).not.toBeNull();

    canvas!.focus();
    vi.mocked(requestAnimationFrame).mockImplementationOnce((callback) => {
      callback(0);
      return 1;
    });
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
    });

    expect(panel!.getAttribute('aria-hidden')).toBe('false');
    expect(panel!.hasAttribute('inert')).toBe(false);
    expect(panel!.querySelector('.panel-close-btn')).toBe(document.activeElement);

    const closeButton = panel!.querySelector<HTMLButtonElement>('.panel-close-btn');
    expect(closeButton).not.toBeNull();

    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
    });

    expect(panel!.getAttribute('aria-hidden')).toBe('true');
    expect(panel!.hasAttribute('inert')).toBe(true);
    expect([canvas, closeButton]).toContain(document.activeElement);
  });

  it('moves keyboard focus into the property panel after opening', async () => {
    const topbarToggle = host.querySelector<HTMLButtonElement>('button[aria-controls="node-properties-panel"]');
    const panel = host.querySelector<HTMLElement>('#node-properties-panel');
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport');
    expect(topbarToggle).not.toBeNull();
    expect(canvas).not.toBeNull();
    expect(panel).not.toBeNull();

    await act(async () => {
      vi.mocked(requestAnimationFrame).mockImplementationOnce((callback) => {
        callback(0);
        return 1;
      });
      topbarToggle!.click();
    });

    const floatingClose = host.querySelector<HTMLButtonElement>('.panel-close-btn');
    expect(floatingClose).not.toBeNull();
    expect(document.activeElement).toBe(floatingClose);

    await act(async () => {
      floatingClose!.focus();
      floatingClose!.click();
    });

    expect(panel!.hasAttribute('inert')).toBe(true);
    expect(panel!.getAttribute('aria-hidden')).toBe('true');
    expect(topbarToggle!.getAttribute('aria-expanded')).toBe('false');
    expect(topbarToggle!.getAttribute('aria-label')).toBe('Tampilkan panel properti');
  });

  it('ignores repeated Tab keydown events to avoid duplicate commands', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport');
    expect(canvas).not.toBeNull();

    canvas!.focus();
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', repeat: true, bubbles: true }));
    });

    expect(latestDocument.nodes).toHaveLength(1);
  });

  it('restores a valid selection after Undo removes the previously selected node', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport');
    expect(canvas).not.toBeNull();

    canvas!.focus();
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    expect(latestDocument.nodes).toHaveLength(2);

    const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input');
    expect(editor).not.toBeNull();
    await act(async () => {
      editor!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    const undoButton = host.querySelector<HTMLButtonElement>('button[aria-label="Urungkan tindakan"]');
    expect(undoButton).not.toBeNull();
    await act(async () => {
      undoButton!.click();
    });
    expect(latestDocument.nodes).toHaveLength(1);

    canvas!.focus();
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });

    expect(latestDocument.nodes).toHaveLength(2);
    expect(latestDocument.nodes[1]?.parentId).toBe(latestDocument.nodes[0]?.id);
  });

  it('creates and lays out a sibling as one Undo transaction', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    let editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      typeIntoInlineEditor(editor, 'Anak pertama');
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    const firstChildId = latestDocument.nodes.find((node) => node.parentId !== null)!.id;
    const yBeforeSibling = latestDocument.nodes.find((node) => node.id === firstChildId)!.y;

    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(latestDocument.nodes).toHaveLength(3);
    expect(latestDocument.nodes.find((node) => node.id === firstChildId)!.y).not.toBe(yBeforeSibling);

    editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      typeIntoInlineEditor(editor, 'Anak kedua');
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      host.querySelector<HTMLButtonElement>('button[aria-label="Urungkan tindakan"]')!.click();
    });
    expect(latestDocument.nodes).toHaveLength(2);
    expect(latestDocument.nodes.find((node) => node.id === firstChildId)!.y).toBe(yBeforeSibling);
  });

  it('commits final layout once, preserves 90% zoom, and centers the latest rapidly created node', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    const svg = host.querySelector<SVGSVGElement>('.canvas-svg')!;
    const viewportRect = {
      x: 0, y: 60, left: 0, top: 60, right: 1000, bottom: 760,
      width: 1000, height: 700, toJSON: () => ({}),
    } as DOMRect;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(viewportRect);
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(viewportRect);
    vi.mocked(matchMedia).mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const animationFrames: FrameRequestCallback[] = [];
    vi.mocked(requestAnimationFrame).mockImplementation((callback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    const flushFrames = async () => {
      await act(async () => {
        while (animationFrames.length > 0) animationFrames.shift()!(performance.now());
      });
    };

    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    await flushFrames();
    expect(onDocumentChange).toHaveBeenCalledTimes(1);

    const firstEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      firstEditor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    await flushFrames();

    expect(onDocumentChange).toHaveBeenCalledTimes(2);
    const latestNode = latestDocument.nodes.at(-1)!;
    expect(host.querySelector<SVGGElement>(`.node-group[data-node-id="${latestNode.id}"]`)?.classList.contains('selected')).toBe(true);
    const [, , viewBoxWidth, viewBoxHeight] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    const [viewBoxX, viewBoxY] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    expect(viewBoxX! + viewBoxWidth! / 2).toBeCloseTo(latestNode.x, 6);
    expect(viewBoxY! + viewBoxHeight! / 2).toBeCloseTo(latestNode.y, 6);
    expect(host.querySelector('.zoom-level')?.textContent).toBe('90%');
    expect(host.querySelector('.node-inline-input')).not.toBeNull();
  });

  it('re-centers a newly created node after a long multiline label changes its bounds', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    const svg = host.querySelector<SVGSVGElement>('.canvas-svg')!;
    const viewportRect = {
      x: 0, y: 60, left: 0, top: 60, right: 1000, bottom: 760,
      width: 1000, height: 700, toJSON: () => ({}),
    } as DOMRect;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(viewportRect);
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(viewportRect);
    vi.mocked(matchMedia).mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const animationFrames: FrameRequestCallback[] = [];
    vi.mocked(requestAnimationFrame).mockImplementation((callback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    const flushFrames = async () => {
      await act(async () => {
        while (animationFrames.length > 0) animationFrames.shift()!(performance.now());
      });
    };

    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    await flushFrames();

    const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      typeIntoInlineEditor(editor, 'Baris pertama yang cukup panjang agar ukuran node berubah\nBaris kedua');
    });
    await act(async () => {
      editor.blur();
    });
    await flushFrames();
    await flushFrames();

    const createdNode = latestDocument.nodes.find((node) => node.parentId !== null)!;
    const viewBox = svg.getAttribute('viewBox')!.split(' ').map(Number);
    expect(viewBox[0]! + viewBox[2]! / 2).toBeCloseTo(createdNode.x, 6);
    expect(viewBox[1]! + viewBox[3]! / 2).toBeCloseTo(createdNode.y, 6);
    expect(createdNode.label).toBe('Baris pertama yang cukup panjang agar ukuran node berubah\nBaris kedua');
  });

  it('stores the per-map automatic layout preference with an accessible native checkbox', async () => {
    const mapTab = [...host.querySelectorAll<HTMLButtonElement>('.property-tabs button')]
      .find((button) => button.textContent === 'Peta')!;
    await act(async () => mapTab.click());
    const checkbox = host.querySelector<HTMLInputElement>('.editor-preference-row input[type="checkbox"]')!;
    expect(checkbox.checked).toBe(true);
    expect(checkbox.closest('label')?.textContent).toContain('Rapikan setelah node berubah');

    await act(async () => checkbox.click());
    expect(latestDocument.editorPreferences?.autoLayoutOnCreate).toBe(false);
  });

  it('stores and applies the mind map branch direction from the map settings', async () => {
    const mapTab = [...host.querySelectorAll<HTMLButtonElement>('.property-tabs button')]
      .find((button) => button.textContent === 'Peta')!;
    await act(async () => mapTab.click());
    const direction = host.querySelector<HTMLSelectElement>('#mindmap-direction')!;
    expect(direction.value).toBe('right');

    await act(async () => {
      direction.value = 'split';
      direction.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(latestDocument.mindmapDirection).toBe('split');
  });

  it('renders the minimap as an HTML overlay instead of an invalid SVG child', () => {
    const minimap = host.querySelector<HTMLElement>('.minimap-hud');
    expect(minimap).not.toBeNull();
    expect(minimap!.namespaceURI).toBe('http://www.w3.org/1999/xhtml');
    expect(minimap!.parentElement?.classList.contains('canvas-viewport')).toBe(true);
  });

  it('renders empty branch nodes with calm surfaces, placeholder text, and a 44px collapse hit area', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    expect(editor.value).toBe('');
    expect(editor.placeholder).toBe('Tulis di sini');
    expect(editor.getAttribute('data-empty')).toBe('true');
    const rootNode = latestDocument.nodes.find((node) => node.parentId === null)!;
    const childNode = latestDocument.nodes.find((node) => node.parentId === rootNode.id)!;
    const childGroup = host.querySelector<SVGGElement>(`.node-group[data-node-id="${childNode.id}"]`)!;
    const childVisual = resolveNodeVisualStyle(childNode);
    expect(childGroup.classList.contains('is-branch')).toBe(true);
    expect(childGroup.classList.contains('is-empty')).toBe(true);
    expect(childGroup.querySelector('.node-rect')?.getAttribute('fill')).toBe(childNode.style.color);
    expect(childGroup.querySelector('.node-accent-strip')).toBeNull();
    expect(childGroup.querySelector('.node-accent-rail')).toBeNull();
    expect(childGroup.querySelector('.node-port-halo')).toBeNull();
    expect(childGroup.querySelector('.node-port-in .node-port-dot')?.getAttribute('r')).toBe('4.5');
    expect(host.querySelector('.mindmap-edge-line')).not.toBeNull();
    expect(host.querySelector('.mindmap-edge-halo')).not.toBeNull();
    expect(editor.placeholder).toContain('Tulis di sini');
    const placeholderColorProbe = document.createElement('span');
    placeholderColorProbe.style.color = childVisual.placeholderTextColor;
    expect(editor.style.color).toBe(placeholderColorProbe.style.color);
    expect(editor.style.fontStyle).toBe('italic');
    expect(childGroup.querySelector('.node-selection-ring')?.getAttribute('stroke')).toBe('#00b8a9');

    const rootGroup = host.querySelector<SVGGElement>(`.node-group[data-node-id="${rootNode.id}"]`)!;
    expect(rootGroup.querySelector('.node-accent-rail')).toBeNull();
    const collapseHit = rootGroup.querySelector<SVGCircleElement>('.node-collapse-btn circle[fill="transparent"]')!;
    expect(collapseHit.getAttribute('r')).toBe('22');

    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(latestDocument.nodes).toHaveLength(1);
  });

  it('opens searchable node navigation with Ctrl+K', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport');
    canvas!.focus();
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    expect(host.querySelector('[role="dialog"][aria-labelledby="command-palette-title"]')).not.toBeNull();
    expect(host.querySelector('[role="listbox"][aria-label="Hasil pencarian"]')).not.toBeNull();
  });

  it('runs auto-layout with Cmd/Ctrl+J from the focused canvas', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();

    const ctrlEvent = new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => canvas.dispatchEvent(ctrlEvent));
    expect(ctrlEvent.defaultPrevented).toBe(true);
    expect(onDocumentChange).toHaveBeenCalledTimes(1);

    onDocumentChange.mockClear();
    const cmdEvent = new KeyboardEvent('keydown', { key: 'J', metaKey: true, bubbles: true, cancelable: true });
    await act(async () => canvas.dispatchEvent(cmdEvent));
    expect(cmdEvent.defaultPrevented).toBe(true);
    expect(onDocumentChange).toHaveBeenCalledTimes(1);
  });

  it('keeps browser Find and focus-mode shortcuts available to text fields', async () => {
    const titleInput = host.querySelector<HTMLInputElement>('.title-input')!;
    titleInput.focus();

    const findEvent = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true });
    titleInput.dispatchEvent(findEvent);
    expect(findEvent.defaultPrevented).toBe(false);
    expect(host.querySelector('[role="dialog"][aria-labelledby="command-palette-title"]')).toBeNull();

    const focusModeEvent = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
    titleInput.dispatchEvent(focusModeEvent);
    expect(focusModeEvent.defaultPrevented).toBe(false);
    expect(host.querySelector('.editor-shell')?.classList.contains('focus-mode')).toBe(false);
  });

  it('opens the command palette from a non-editable topbar control but not text fields', async () => {
    const panelToggle = host.querySelector<HTMLButtonElement>('button[aria-controls="node-properties-panel"]')!;
    panelToggle.focus();
    const openFromButton = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => panelToggle.dispatchEvent(openFromButton));
    expect(openFromButton.defaultPrevented).toBe(true);
    expect(host.querySelector('[role="dialog"][aria-labelledby="command-palette-title"]')).not.toBeNull();

    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    const titleInput = host.querySelector<HTMLInputElement>('.title-input')!;
    titleInput.focus();
    const fromTextField = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
    titleInput.dispatchEvent(fromTextField);
    expect(fromTextField.defaultPrevented).toBe(false);
    expect(host.querySelector('[role="dialog"][aria-labelledby="command-palette-title"]')).toBeNull();
  });

  it('returns to canvas after inline Escape and closes a focused property panel with Escape', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true })));
    const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    vi.mocked(requestAnimationFrame).mockImplementationOnce((callback) => {
      callback(0);
      return 1;
    });
    await act(async () => editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.activeElement).toBe(canvas);

    const panelToggle = host.querySelector<HTMLButtonElement>('button[aria-controls="node-properties-panel"]')!;
    await act(async () => panelToggle.click());
    const panel = host.querySelector<HTMLElement>('#node-properties-panel')!;
    const panelClose = panel.querySelector<HTMLButtonElement>('.panel-close-btn')!;
    panelClose.focus();
    const panelEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => panelClose.dispatchEvent(panelEscape));
    expect(panelEscape.defaultPrevented).toBe(true);
    expect(panel.getAttribute('aria-hidden')).toBe('true');
  });

  it('collapses and expands the selected branch with bracket shortcuts', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    const childEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      childEditor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    await act(async () => {
      const grandchildEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
      typeIntoInlineEditor(grandchildEditor, 'Cucu');
      grandchildEditor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await act(async () => {
      canvas.focus();
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });

    const collapseEvent = new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true });
    await act(async () => canvas.dispatchEvent(collapseEvent));
    expect(collapseEvent.defaultPrevented).toBe(true);
    expect(latestDocument.nodes[0]?.collapsed).toBe(true);
    expect(host.querySelectorAll('.node-group')).toHaveLength(1);

    const expandEvent = new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true });
    await act(async () => canvas.dispatchEvent(expandEvent));
    expect(expandEvent.defaultPrevented).toBe(true);
    expect(latestDocument.nodes[0]?.collapsed).toBe(false);
    expect(host.querySelectorAll('.node-group')).toHaveLength(3);

    const sketchButton = [...host.querySelectorAll<HTMLButtonElement>('.canvas-floating-left button')]
      .find((button) => button.textContent?.includes('Sketsa'))!;
    await act(async () => sketchButton.click());
    canvas.focus();
    const sketchBracket = new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true });
    canvas.dispatchEvent(sketchBracket);
    expect(sketchBracket.defaultPrevented).toBe(false);
    expect(latestDocument.nodes[0]?.collapsed).toBe(false);

    const mapButton = [...host.querySelectorAll<HTMLButtonElement>('.canvas-floating-left button')]
      .find((button) => button.textContent?.includes('Peta'))!;
    await act(async () => mapButton.click());
    canvas.focus();
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true })));
    const multiSelectBracket = new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true });
    canvas.dispatchEvent(multiSelectBracket);
    expect(multiSelectBracket.defaultPrevented).toBe(false);
    expect(latestDocument.nodes[0]?.collapsed).toBe(false);
  });

  it('uses 1 and 2 for Sketch tools without taking 0 from the browser', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    const sketchButton = [...host.querySelectorAll<HTMLButtonElement>('.canvas-floating-left button')]
      .find((button) => button.textContent?.includes('Sketsa'))!;
    await act(async () => sketchButton.click());
    canvas.focus();

    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true })));
    expect(host.querySelector('[aria-keyshortcuts="2"]')?.classList.contains('active')).toBe(true);

    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })));
    expect(host.querySelector('[aria-keyshortcuts="1"]')?.classList.contains('active')).toBe(true);

    const zeroEvent = new KeyboardEvent('keydown', { key: '0', bubbles: true, cancelable: true });
    canvas.dispatchEvent(zeroEvent);
    expect(zeroEvent.defaultPrevented).toBe(false);
  });

  it('groups the shortcut helper and lets the command palette run matching commands', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })));
    const shortcutDialog = host.querySelector('[role="dialog"][aria-labelledby="shortcuts-dialog-title"]')!;
    expect(shortcutDialog.textContent).toContain('Membuat struktur');
    expect(shortcutDialog.textContent).toContain('Mode Sketsa');
    expect(shortcutDialog.textContent).toContain('ketika kanvas fokus');

    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    canvas.focus();
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })));
    const palette = host.querySelector('[role="dialog"][aria-labelledby="command-palette-title"]')!;
    const addChild = [...palette.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Tambah node anak'))!;
    await act(async () => addChild.click());
    expect(latestDocument.nodes).toHaveLength(2);
    const inlineEditor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    expect(inlineEditor).not.toBeNull();
    expect(document.activeElement).toBe(inlineEditor);
  });

  it('moves a branch without drag and offers a safe parent picker', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    await act(async () => {
      const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
      typeIntoInlineEditor(editor, 'Cabang A');
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    canvas.focus();
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await act(async () => {
      const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
      typeIntoInlineEditor(editor, 'Cabang B');
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    const rootId = latestDocument.nodes.find((node) => node.parentId === null)!.id;
    const siblings = latestDocument.nodes
      .filter((node) => node.parentId === rootId)
      .sort((left, right) => left.order - right.order);
    const firstSiblingId = siblings[0]!.id;
    const movingId = siblings[1]!.id;

    canvas.focus();
    const indent = new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true });
    await act(async () => canvas.dispatchEvent(indent));
    expect(indent.defaultPrevented).toBe(true);
    expect(latestDocument.nodes.find((node) => node.id === movingId)?.parentId).toBe(firstSiblingId);

    canvas.focus();
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })));
    const palette = host.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="command-palette-title"]')!;
    const moveTo = [...palette.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Pindahkan ke node'))!;
    expect(moveTo.disabled).toBe(false);
    await act(async () => moveTo.click());

    const moveDialog = host.querySelector<HTMLElement>('.move-node-dialog')!;
    expect(moveDialog.textContent).toContain('Pindahkan cabang');
    const rootCandidate = moveDialog.querySelector<HTMLButtonElement>('.move-node-results button')!;
    await act(async () => rootCandidate.click());
    expect(latestDocument.nodes.find((node) => node.id === movingId)?.parentId).toBe(rootId);
    expect(host.querySelector('.move-node-dialog')).toBeNull();
  });

  it('keeps multiline labels and commits them with Enter', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport');
    canvas!.focus();
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    });
    const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input');
    expect(editor).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(editor, 'Baris satu\nBaris dua');
      editor!.dispatchEvent(new Event('input', { bubbles: true }));
      editor!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    });
    expect(latestDocument.nodes[0]?.label).toBe('Peta Uji');
    await act(async () => {
      editor!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(latestDocument.nodes[0]?.label).toBe('Baris satu\nBaris dua');
  });

  it('asks for confirmation before deleting a branch', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport');
    canvas!.focus();
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    let editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input');
    await act(async () => {
      editor!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input');
    await act(async () => {
      typeIntoInlineEditor(editor!, 'Sub-cabang');
      editor!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await act(async () => {
      canvas!.focus();
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    await act(async () => {
      canvas!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(latestDocument.nodes).toHaveLength(3);
  });

  it('copies, pastes, and duplicates a branch with canvas shortcuts', async () => {
    const clipboardValues = new Map<string, string>();
    const clipboardData = { files: [], items: [], getData: (type: string) => clipboardValues.get(type) ?? '', setData: (type: string, value: string) => clipboardValues.set(type, value) };
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    const editor = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    await act(async () => {
      typeIntoInlineEditor(editor, 'Cabang salinan');
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      canvas.focus();
    });
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', metaKey: true, bubbles: true }));
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(copyEvent, 'clipboardData', { value: clipboardData });
      canvas.dispatchEvent(copyEvent);
    });
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    await act(async () => {
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, 'clipboardData', { value: clipboardData });
      canvas.dispatchEvent(pasteEvent);
    });
    expect(latestDocument.nodes).toHaveLength(3);
    await act(async () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', metaKey: true, bubbles: true }));
    });
    expect(latestDocument.nodes).toHaveLength(4);
  });

  it('does not suppress the browser paste event on Cmd+V', () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    const event = new KeyboardEvent('keydown', { key: 'v', metaKey: true, bubbles: true, cancelable: true });
    canvas.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('Editor mobile touch and focus regression', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  let latestDocument: MapDocument;

  beforeEach(async () => {
    window.localStorage.clear();
    window.localStorage.setItem('peta-editor-guide-seen', '1');
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('max-width: 860px'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      callback(performance.now());
      return 1;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
    await act(async () => {
      root.render(<Harness onDocument={(doc) => { latestDocument = doc; }} />);
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('keeps save state and Undo visible while offering one-tap node actions', async () => {
    expect(host.querySelector('.mobile-save-indicator')?.textContent).toContain('Online');
    const undo = host.querySelector<HTMLButtonElement>('.editor-undo-action')!;
    expect(undo).not.toBeNull();
    expect(undo.disabled).toBe(true);

    const actions = host.querySelector<HTMLElement>('.mobile-node-actions')!;
    const addChildButton = [...actions.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Anak'))!;
    await act(async () => addChildButton.click());
    expect(latestDocument.nodes).toHaveLength(2);
    expect(undo.disabled).toBe(false);

    expect(host.querySelector<HTMLButtonElement>('.editor-undo-action')?.disabled).toBe(false);
  });

  it('has one canvas tab stop instead of a tab stop on every SVG node', async () => {
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    canvas.focus();
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    await act(async () => host.querySelector<HTMLTextAreaElement>('.node-inline-input')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(host.querySelectorAll('.node-group[tabindex], .node-collapse-btn[tabindex]')).toHaveLength(0);
    expect(canvas.tabIndex).toBe(0);
  });

  it('makes the canvas inert and traps semantics inside a full property sheet', async () => {
    const toggle = host.querySelector<HTMLButtonElement>('.editor-topbar button[aria-controls="node-properties-panel"]')!;
    await act(async () => toggle.click());
    expect(host.querySelector('.minimap-hud')).toBeNull();
    const fullSnap = host.querySelector<HTMLButtonElement>('button[aria-label="Panel penuh"]')!;
    await act(async () => fullSnap.click());

    const panel = host.querySelector<HTMLElement>('#node-properties-panel')!;
    const canvas = host.querySelector<HTMLElement>('.canvas-viewport')!;
    const topbar = host.querySelector<HTMLElement>('.editor-topbar')!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(canvas.hasAttribute('inert')).toBe(true);
    expect(topbar.hasAttribute('inert')).toBe(true);
  });
});

describe('Editor clipboard attachment routing', () => {
  it('prefers an image supplied through clipboard items', () => {
    const screenshot = new File(['image'], 'Screenshot.png', { type: 'image/png' });
    const result = getClipboardAttachmentFile({
      files: [] as unknown as FileList,
      items: [{ kind: 'file', getAsFile: () => screenshot }] as unknown as DataTransferItemList,
    });
    expect(result).toBe(screenshot);
  });

  it('falls back to clipboard files for browsers without item support', () => {
    const documentFile = new File(['notes'], 'catatan.txt', { type: 'text/plain' });
    const result = getClipboardAttachmentFile({
      files: [documentFile] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
    });
    expect(result).toBe(documentFile);
  });
});

describe('Editor touch gesture math', () => {
  it('zooms around the two-finger midpoint and applies two-finger pan', () => {
    const result = calculateTouchGesture(
      { center: { x: 200, y: 200 }, distance: 100, zoom: 1, pan: { x: 0, y: 0 } },
      { x: 220, y: 210 },
      200,
      { left: 0, top: 0, width: 400, height: 400 },
    );
    expect(result.zoom).toBe(2);
    expect(result.pan.x).toBeCloseTo(-10);
    expect(result.pan.y).toBeCloseTo(-5);
  });
});

describe('Editor read-only node selection', () => {
  it('lets a viewer select a node with a pointer without mutating the map', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const host = document.createElement('div');
    document.body.appendChild(host);
    const reactRoot = createReactRoot(host);
    const rootDocument = createMapRoot('map_viewer_select', 'Peta Viewer');
    const childResult = addChild(rootDocument, rootDocument.nodes[0]!.id);
    const mapDocument = renameNode(childResult.document, childResult.selectedId, 'Cabang Viewer');
    const onChange = vi.fn();

    await act(async () => {
      reactRoot.render(
        <Editor
          doc={mapDocument}
          onBack={() => undefined}
          onChange={onChange}
          onShowToast={() => undefined}
          serverConnected
          readOnly
          viewportOwnerId="viewer-test"
        />,
      );
    });
    const childGroup = host.querySelectorAll<SVGGElement>('[data-node-id]')[1]!;
    await act(async () => {
      childGroup.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });

    expect(host.querySelector('[aria-live="polite"]')?.textContent).toContain('Node terpilih: Cabang Viewer');
    expect(onChange).not.toHaveBeenCalled();

    await act(async () => reactRoot.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
});
