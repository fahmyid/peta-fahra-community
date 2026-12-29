// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { computeNodeRenderDimensions, createRoot as createMapRoot, type MapDocument } from '@peta/document-schema';
import { addChild, addConnector, deleteSubtree, renameNode } from '@peta/editor-core';
import { Editor } from './Editor';
import { NODE_CLIPBOARD_TYPE } from '../lib/nodeClipboard';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('native clipboard and node sizing', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let current: MapDocument;
  let changes: ReturnType<typeof vi.fn>;
  let toast: ReturnType<typeof vi.fn>;
  let replace: (doc: MapDocument) => void;
  let source: string;
  let target: string;
  function Harness({ initial, readOnly = false }: { initial: MapDocument; readOnly?: boolean }) {
    const [doc, setDoc] = useState(initial); current = doc; replace = setDoc;
    return <Editor doc={doc} onBack={() => undefined} onChange={(next) => { changes(next); setDoc(next); }} onShowToast={toast} serverConnected readOnly={readOnly} />;
  }
  beforeEach(() => {
    localStorage.clear(); localStorage.setItem('peta-editor-guide-seen', '1');
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1)); vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, toJSON: () => ({}) });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host); changes = vi.fn(); toast = vi.fn();
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  async function mount(readOnly = false) {
    const initial = createMapRoot('clipboard-map', 'Root');
    const first = addChild(initial, initial.nodes[0]!.id); source = first.selectedId;
    const second = addChild(renameNode(first.document, source, 'Move me'), initial.nodes[0]!.id); target = second.selectedId;
    const doc = addConnector(renameNode(second.document, target, 'Target'), source, target);
    await act(async () => root.render(<Harness initial={doc} readOnly={readOnly} />));
  }
  const canvas = () => host.querySelector<HTMLElement>('.canvas-viewport')!;
  async function select(id: string) { await act(async () => host.querySelector(`[data-node-id="${id}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))); }
  async function key(key: string, modifier: 'ctrlKey' | 'metaKey' = 'ctrlKey') {
    const event = new KeyboardEvent('keydown', { key, [modifier]: true, bubbles: true, cancelable: true });
    await act(async () => { canvas().focus(); canvas().dispatchEvent(event); }); return event;
  }
  async function plainKey(value: string, options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...options });
    await act(async () => { canvas().focus(); canvas().dispatchEvent(event); }); return event;
  }
  function transfer(plain = '') {
    const values = new Map<string, string>([['text/plain', plain]]);
    return { files: [], items: [], getData: (type: string) => values.get(type) ?? '', setData: (type: string, value: string) => values.set(type, value) };
  }
  async function clipboard(type: 'copy' | 'cut' | 'paste', data: ReturnType<typeof transfer>, element: Element = canvas()) {
    const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(event, 'clipboardData', { value: data });
    await act(async () => element.dispatchEvent(event)); return event;
  }
  async function pointer(element: Element, type: string, x: number, y: number) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
    await act(async () => element.dispatchEvent(event));
  }
  it.each(['ctrlKey', 'metaKey'] as const)('%s lets native copy replace a previous URL and paste fresh nodes', async (modifier) => {
    await mount(); await select(source); const data = transfer('https://old.example');
    expect((await key('C', modifier)).defaultPrevented).toBe(false);
    await clipboard('copy', data); expect(data.getData(NODE_CLIPBOARD_TYPE)).toContain(source);
    await select(target); expect((await key('v', modifier)).defaultPrevented).toBe(false);
    await clipboard('paste', data); expect(current.nodes).toHaveLength(4);
    expect(current.nodes.at(-1)!.parentId).toBe(target); expect(current.nodes.at(-1)!.id).not.toBe(source);
    await key('z', modifier); expect(current.nodes).toHaveLength(3);
  });
  it.each(['ctrlKey', 'metaKey'] as const)('%s cut moves once, preserves connectors/IDs, and undoes atomically', async (modifier) => {
    await mount(); await select(source); const before = structuredClone(current); const data = transfer();
    expect((await key('x', modifier)).defaultPrevented).toBe(false); await clipboard('cut', data);
    expect(changes).not.toHaveBeenCalled(); expect(host.querySelector('.is-pending-cut')).not.toBeNull();
    await select(target); await clipboard('paste', data);
    expect(current.nodes).toHaveLength(3); expect(current.nodes.find((node) => node.id === source)!.parentId).toBe(target);
    expect(current.connectors).toEqual(before.connectors); expect(changes).toHaveBeenCalledTimes(1);
    await clipboard('paste', data); expect(changes).toHaveBeenCalledTimes(1);
    await key('z', modifier); expect(current.nodes.find((node) => node.id === source)!.parentId).toBe(before.nodes[0]!.id);
  });
  it('ignores external plain text after node copy and cancels pending cut on external paste', async () => {
    await mount(); await select(source); await clipboard('copy', transfer());
    expect((await clipboard('paste', transfer('outside text'))).defaultPrevented).toBe(false);
    expect(changes).not.toHaveBeenCalled(); await clipboard('cut', transfer());
    await clipboard('paste', transfer('different text')); expect(host.querySelector('.is-pending-cut')).toBeNull();
  });
  it('rejects root cut and read-only cut', async () => {
    await mount(); await clipboard('cut', transfer()); expect(changes).not.toHaveBeenCalled(); expect(toast).toHaveBeenCalledWith(expect.stringContaining('utama'), 'error');
    await act(async () => root.render(<Harness initial={current} readOnly />)); await select(source); await clipboard('cut', transfer());
    expect(host.querySelector('.is-pending-cut')).toBeNull(); expect(changes).not.toHaveBeenCalled();
  });
  it('cancels pending cut when source changes and rejects stale paste', async () => {
    await mount(); await select(source); const data = transfer(); await clipboard('cut', data);
    await act(async () => replace(renameNode(current, source, 'Changed remotely'))); await select(target); await clipboard('paste', data);
    expect(changes).not.toHaveBeenCalled(); expect(host.querySelector('.is-pending-cut')).toBeNull();
  });
  it('rejects a cross-map cut without deleting its source and allows cross-map copy', async () => {
    await mount(); await select(source); const cut = transfer(); await clipboard('cut', cut); const copy = transfer(); await clipboard('copy', copy);
    const other = createMapRoot('other-map', 'Other'); await act(async () => replace(other));
    await clipboard('paste', cut); expect(current.nodes).toHaveLength(1); expect(changes).not.toHaveBeenCalled();
    await clipboard('paste', copy); expect(current.nodes).toHaveLength(2); expect(current.nodes[1]!.label).toBe('Move me');
  });
  it('resizes with transient preview and one undo; pointercancel discards preview', async () => {
    await mount(); await select(source); const before = current.nodes.find((node) => node.id === source)!.style.width;
    let handle = host.querySelector('[data-node-resize]')!; const svg = host.querySelector('.canvas-viewport > svg') ?? host.querySelector('svg.map-canvas') ?? handle.closest('svg')!;
    await pointer(handle, 'pointerdown', 500, 350); await pointer(svg, 'pointermove', 550, 380);
    expect(changes).not.toHaveBeenCalled(); await pointer(svg, 'pointerup', 550, 380);
    expect(changes).toHaveBeenCalledTimes(1); expect(current.nodes.find((node) => node.id === source)!.style.width).toBeGreaterThan(before);
    expect(current.nodes.find((node) => node.id === source)!.style.sizeMode).toBe('manual');
    await key('z'); expect(current.nodes.find((node) => node.id === source)!.style.width).toBe(before);
    changes.mockClear(); handle = host.querySelector('[data-node-resize]')!;
    await pointer(handle, 'pointerdown', 500, 350); await pointer(svg, 'pointermove', 600, 380); await pointer(svg, 'pointercancel', 600, 380);
    expect(changes).not.toHaveBeenCalled(); expect(current.nodes.find((node) => node.id === source)!.style.width).toBe(before);
  });
  it('keeps text-field copy/cut native and ignores prevented clipboard events', async () => {
    await mount(); await select(source); await plainKey('F2');
    const input = host.querySelector('.node-inline-input')!;
    expect(input).not.toBeNull();
    expect((await clipboard('cut', transfer(), input)).defaultPrevented).toBe(false);
    expect(changes).not.toHaveBeenCalled();
    const event = new Event('copy', { bubbles: true, cancelable: true }); event.preventDefault();
    const data = transfer(); Object.defineProperty(event, 'clipboardData', { value: data });
    await act(async () => canvas().dispatchEvent(event)); expect(data.getData(NODE_CLIPBOARD_TYPE)).toBe('');
  });
  it('rejects a modified cut payload and leaves source untouched', async () => {
    await mount(); await select(source); const data = transfer(); await clipboard('cut', data);
    const altered = JSON.parse(data.getData(NODE_CLIPBOARD_TYPE)); altered.subtree.nodes[0].label = 'Forged';
    data.setData(NODE_CLIPBOARD_TYPE, JSON.stringify(altered)); await select(target); await clipboard('paste', data);
    expect(changes).not.toHaveBeenCalled(); expect(current.nodes.find((node) => node.id === source)!.label).toBe('Move me');
    expect(host.querySelector('.is-pending-cut')).toBeNull();
  });
  it('cancels resize safely when its node is removed remotely', async () => {
    await mount(); await select(source); const handle = host.querySelector('[data-node-resize]')!; const svg = handle.closest('svg')!;
    await pointer(handle, 'pointerdown', 500, 350); await pointer(svg, 'pointermove', 550, 380);
    const next = { ...current, nodes: current.nodes.filter((node) => node.id !== source), connectors: [] };
    await act(async () => replace(next)); await pointer(svg, 'pointerup', 550, 380);
    expect(changes).not.toHaveBeenCalled(); expect(current.nodes).toHaveLength(2);
  });
  it('provides keyboard size controls, rejects invalid values, and resets automatic sizing', async () => {
    await mount(); await select(source);
    await act(async () => host.querySelector<HTMLButtonElement>('.editor-topbar button[aria-controls="node-properties-panel"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('#property-tab-style')!.click());
    const width = host.querySelector<HTMLInputElement>('[aria-label="Lebar node"]')!;
    await act(async () => { width.focus(); width.value = '410'; width.blur(); });
    expect(current.nodes.find((node) => node.id === source)!.style.width).toBe(410);
    expect(changes).toHaveBeenCalledTimes(1);
    const height = host.querySelector<HTMLInputElement>('[aria-label="Tinggi minimum node"]')!;
    await act(async () => { height.focus(); height.value = '20'; height.blur(); });
    expect(changes).toHaveBeenCalledTimes(1); expect(toast).toHaveBeenCalledWith(expect.stringContaining('Tinggi minimum'), 'info');
    const reset = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Ukuran otomatis')!;
    await act(async () => reset.click()); expect(current.nodes.find((node) => node.id === source)!.style.sizeMode).toBeUndefined();
  });

  it('does not mutate the stored width when focusing and blurring a larger media rendering', async () => {
    await mount(); await select(source);
    const next = structuredClone(current); const node = next.nodes.find((item) => item.id === source)!;
    node.style = { ...node.style, width: 80, minHeight: 52, sizeMode: 'manual' }; node.links = [{ id: 'link-test', url: 'https://example.com' }];
    await act(async () => replace(next));
    await act(async () => host.querySelector<HTMLButtonElement>('.editor-topbar button[aria-controls="node-properties-panel"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('#property-tab-style')!.click());
    const width = host.querySelector<HTMLInputElement>('[aria-label="Lebar node"]')!;
    expect(width.valueAsNumber).toBe(260);
    const group = host.querySelector(`[data-node-id="${source}"]`)!;
    const media = group.querySelector('.node-media-foreign-object')!;
    const handle = group.querySelector('[data-node-resize]')!;
    expect(media.compareDocumentPosition(handle) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    const mark = handle.querySelectorAll('rect')[1]!;
    expect(Number(mark.getAttribute('y')) + Number(mark.getAttribute('height')) / 2).toBeCloseTo(computeNodeRenderDimensions(node).height);
    await act(async () => { width.focus(); width.blur(); });
    expect(changes).not.toHaveBeenCalled(); expect(current.nodes.find((item) => item.id === source)!.style.width).toBe(80);
  });
  it('preserves positions when auto layout is off during resize', async () => {
    await mount(); await select(source);
    await act(async () => replace({ ...current, editorPreferences: { ...current.editorPreferences, autoLayoutOnCreate: false } }));
    const positions = current.nodes.map(({ id, x, y }) => ({ id, x, y }));
    const handle = host.querySelector('[data-node-resize]')!; const svg = handle.closest('svg')!;
    await pointer(handle, 'pointerdown', 500, 350); await pointer(svg, 'pointermove', 550, 380); await pointer(svg, 'pointerup', 550, 380);
    expect(changes).toHaveBeenCalledTimes(1); expect(current.nodes.map(({ id, x, y }) => ({ id, x, y }))).toEqual(positions);
  });

  it.each(['ctrlKey', 'metaKey'] as const)('%s restores canvas shortcuts after clicking toolbar Undo and Redo', async (modifier) => {
    await mount(); await select(source); await key('d', modifier);
    const undo = host.querySelector<HTMLButtonElement>('[aria-label="Urungkan tindakan"]')!;
    await act(async () => { undo.focus(); undo.click(); });
    expect(document.activeElement).toBe(canvas());
    const data = transfer();
    expect((await key('c', modifier)).defaultPrevented).toBe(false);
    await clipboard('copy', data, document.activeElement!);
    expect(data.getData(NODE_CLIPBOARD_TYPE)).not.toBe('');
    const redo = host.querySelector<HTMLButtonElement>('[aria-label="Ulangi tindakan"]')!;
    await act(async () => { redo.focus(); redo.click(); });
    expect(document.activeElement).toBe(canvas());
  });
  it('unblocks clipboard when a branch disappears while its delete confirmation is open', async () => {
    await mount(); const withChild = addChild(current, source).document;
    await act(async () => replace(withChild)); await select(source); await plainKey('Delete');
    expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();
    await act(async () => replace(deleteSubtree(current, source)));
    expect(host.querySelector('[role="alertdialog"]')).toBeNull(); await select(target);
    const data = transfer(); await clipboard('copy', data);
    expect(data.getData(NODE_CLIPBOARD_TYPE)).not.toBe('');
  });
  it('counts a selected parent and child once in the bulk delete confirmation', async () => {
    await mount(); const added = addChild(current, source);
    await act(async () => replace(added.document)); await select(source);
    await act(async () => host.querySelector(`[data-node-id="${added.selectedId}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0, shiftKey: true })));
    await plainKey('Delete'); const dialog = host.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Hapus 1 cabang');
  });

  it.each([
    { deleteKey: 'Delete', modifier: 'ctrlKey' as const }, { deleteKey: 'Backspace', modifier: 'ctrlKey' as const },
    { deleteKey: 'Delete', modifier: 'metaKey' as const }, { deleteKey: 'Backspace', modifier: 'metaKey' as const },
  ])('$modifier does not repeat $deleteKey into the newly selected parent after deleting a leaf', async ({ deleteKey, modifier }) => {
    await mount(); const child = addChild(current, source);
    await act(async () => replace(child.document)); await select(child.selectedId);
    await plainKey(deleteKey);
    expect(current.nodes.find((node) => node.id === source)).toBeDefined();
    await act(async () => canvas().dispatchEvent(new KeyboardEvent('keydown', { key: deleteKey, repeat: true, bubbles: true, cancelable: true })));
    expect(current.nodes.find((node) => node.id === source)).toBeDefined();
    expect(current.nodes).toHaveLength(3);
    await key('z', modifier); expect(current.nodes.some((node) => node.id === child.selectedId)).toBe(true);
  });

  it.each(['ctrlKey', 'metaKey'] as const)('%s Cut → Delete → Undo cannot replay the canceled move', async (modifier) => {
    await mount(); await select(source); const data = transfer(); await key('x', modifier); await clipboard('cut', data);
    await plainKey('Delete'); expect(current.nodes.some((node) => node.id === source)).toBe(false);
    await key('z', modifier); expect(current.nodes.some((node) => node.id === source)).toBe(true);
    expect(host.querySelector('.is-pending-cut')).toBeNull(); await select(target); await clipboard('paste', data);
    expect(current.nodes).toHaveLength(3); expect(current.nodes.find((node) => node.id === source)!.parentId).toBe(current.nodes[0]!.id);
    expect(changes).toHaveBeenCalledTimes(2);
  });
  it.each(['ctrlKey', 'metaKey'] as const)('%s copies repeatedly to an explicitly selected destination with fresh IDs and undo/redo', async (modifier) => {
    await mount(); await select(source); const data = transfer(); await key('c', modifier); await clipboard('copy', data);
    for (let count = 0; count < 2; count++) { await select(target); await clipboard('paste', data); }
    expect(current.nodes.filter((node) => node.parentId === target)).toHaveLength(2);
    expect(new Set(current.nodes.map((node) => node.id)).size).toBe(5);
    await key('z', modifier); expect(current.nodes).toHaveLength(4);
    await key('y', modifier); expect(current.nodes).toHaveLength(5);
  });
  it('keeps the root and unrelated branch when deleting a mixed root, parent and descendant selection', async () => {
    await mount(); const child = addChild(current, source); await act(async () => replace(child.document));
    await select(current.nodes[0]!.id);
    for (const id of [source, child.selectedId]) await act(async () => host.querySelector(`[data-node-id="${id}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0, shiftKey: true })));
    await plainKey('Delete'); const dialog = host.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Hapus 1 cabang');
    await act(async () => dialog.querySelector<HTMLButtonElement>('.danger-btn')!.click());
    expect(current.nodes.map((node) => node.id)).toEqual([child.document.nodes[0]!.id, target]);
    await key('z'); expect(current.nodes).toHaveLength(4);
  });
  it('closes a stale bulk deletion confirmation without applying a partial delete', async () => {
    await mount(); await select(source);
    await act(async () => host.querySelector(`[data-node-id="${target}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0, shiftKey: true })));
    await plainKey('Delete'); expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();
    await act(async () => replace(deleteSubtree(current, source)));
    expect(host.querySelector('[role="alertdialog"]')).toBeNull(); expect(changes).not.toHaveBeenCalled();
    await select(target); const data = transfer(); await clipboard('copy', data); expect(data.getData(NODE_CLIPBOARD_TYPE)).not.toBe('');
  });
  it('lets Escape exit text editing before canceling a pending cut', async () => {
    await mount(); await select(source); await clipboard('cut', transfer()); await plainKey('F2');
    const input = host.querySelector('.node-inline-input')!;
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(host.querySelector('.node-inline-input')).toBeNull(); expect(host.querySelector('.is-pending-cut')).not.toBeNull();
    await act(async () => canvas().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(host.querySelector('.is-pending-cut')).toBeNull(); expect(changes).not.toHaveBeenCalled();
  });

  it.each(['ctrlKey', 'metaKey'] as const)('%s routes native Copy/Cut/Paste through the receiver despite stale DOM selection', async (modifier) => {
    await mount(); await select(source);
    const stale = host.querySelector('.minimap-title')!; const range = document.createRange(); range.selectNodeContents(stale);
    window.getSelection()!.addRange(range);
    const data = transfer(); const copyKey = await key('c', modifier);
    const receiver = host.querySelector<HTMLTextAreaElement>('.canvas-clipboard-receiver')!;
    expect(copyKey.defaultPrevented).toBe(false); expect(document.activeElement).toBe(receiver); expect(receiver.value).toBe(' ');
    await clipboard('copy', data, receiver); expect(data.getData(NODE_CLIPBOARD_TYPE)).not.toBe('');
    expect(receiver.value).toBe(''); expect(document.activeElement).toBe(canvas());
    await select(target); expect((await key('v', modifier)).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(receiver); await clipboard('paste', data, receiver);
    expect(current.nodes).toHaveLength(4); expect(document.activeElement).toBe(canvas()); expect(receiver.value).toBe('');
    await select(source); await key('x', modifier); const cut = transfer(); await clipboard('cut', cut, receiver);
    expect(host.querySelector('.is-pending-cut')).not.toBeNull(); expect(document.activeElement).toBe(canvas());
  });
  it('keeps ordinary input Paste native and releases the receiver on Escape or a new focus intent', async () => {
    await mount(); await select(source); await plainKey('F2');
    const input = host.querySelector<HTMLTextAreaElement>('.node-inline-input')!;
    const pasteKey = new KeyboardEvent('keydown', { key: 'v', metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { input.focus(); input.dispatchEvent(pasteKey); });
    expect(pasteKey.defaultPrevented).toBe(false); expect(document.activeElement).toBe(input);
    expect((await clipboard('paste', transfer('ordinary text'), input)).defaultPrevented).toBe(false);
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    await key('v', 'metaKey'); const receiver = host.querySelector<HTMLTextAreaElement>('.canvas-clipboard-receiver')!;
    expect(document.activeElement).toBe(receiver);
    await act(async () => receiver.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(canvas()); expect(receiver.value).toBe('');
    await key('v', 'metaKey');
    const other = host.querySelector<HTMLButtonElement>('[aria-label="Cari node dan perintah"]')!;
    await act(async () => other.focus()); expect(document.activeElement).toBe(other); expect(receiver.value).toBe('');
  });
  it.each(['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const)('does not delete graph nodes or focused connectors with modified %s Backspace', async (modifier) => {
    await mount(); await select(source);
    await plainKey('Backspace', { [modifier]: true }); expect(changes).not.toHaveBeenCalled();
    const connector = host.querySelector('.custom-connector')!;
    await act(async () => connector.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', [modifier]: true, bubbles: true, cancelable: true })));
    expect(changes).not.toHaveBeenCalled(); expect(current.connectors).toHaveLength(1);
  });
  it('returns focus to the canvas after Fit and zoom without stealing property-input focus', async () => {
    await mount(); await select(source);
    for (const title of ['Sesuaikan dengan layar (Fit)', 'Perbesar (Zoom In: +)', 'Perkecil (Zoom Out: -)']) {
      const button = [...host.querySelectorAll<HTMLButtonElement>('button[title]')].find((item) => item.title === title);
      expect(button, title).not.toBeNull();
      await act(async () => { button!.focus(); button!.click(); }); expect(document.activeElement).toBe(canvas());
    }
  });

  it('never copies a receiver placeholder after its clipboard intent was canceled', async () => {
    await mount(); await select(source); await key('c', 'metaKey');
    const receiver = host.querySelector<HTMLTextAreaElement>('.canvas-clipboard-receiver')!;
    expect(receiver.value).toBe(' ');
    await act(async () => receiver.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    const data = transfer(); const event = await clipboard('copy', data, receiver);
    expect(event.defaultPrevented).toBe(true); expect(data.getData('text/plain')).toBe(''); expect(receiver.value).toBe('');
    expect(document.activeElement).toBe(canvas()); expect(changes).not.toHaveBeenCalled();
  });

});
