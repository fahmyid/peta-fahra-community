// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot as createMap, resolveMapVisualTokens, type MapDocument } from '@peta/document-schema';
import { Library } from './Library';
import { MiniPreview } from './MiniPreview';
import { addChild } from '@peta/editor-core';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('Library theme preview and creation', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const onCreate = vi.fn();
  const existing = createMap('existing-theme-map', 'Peta manual');

  beforeEach(() => {
    vi.clearAllMocks();
    document.documentElement.dataset.colorMode = 'light';
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { callback(0); return 1; }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    delete document.documentElement.dataset.colorMode;
    vi.unstubAllGlobals();
  });

  async function openGallery() {
    await act(async () => root.render(
      <Library docs={[existing]} archivedDocs={[]} trash={[]} favorites={[]} pinnedMapIds={[]}
        onOpen={vi.fn()} onCreate={onCreate} onDelete={vi.fn()} onRestore={vi.fn()}
        onPermanentDelete={vi.fn().mockResolvedValue(undefined)} onDuplicate={vi.fn()} onRename={vi.fn()}
        onImport={vi.fn()} onExportAll={vi.fn()} onShowToast={vi.fn()} onToggleFavorite={vi.fn()}
        onTogglePin={vi.fn().mockResolvedValue(undefined)} onArchive={vi.fn().mockResolvedValue(undefined)}
        onRestoreArchive={vi.fn().mockResolvedValue(undefined)} serverConnected readOnly={false} canPurge embedded />,
    ));
    await click('Dari template');
  }

  async function click(label: string) {
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent?.trim() === label)!;
    expect(button, label).toBeDefined();
    await act(async () => button.click());
  }

  async function selectTheme(theme: string) {
    const disclosure = host.querySelector<HTMLDetailsElement>('.workflow-theme-disclosure')!;
    if (!disclosure.open) await act(async () => disclosure.querySelector<HTMLElement>('summary')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(`[role="radio"][data-theme="${theme}"]`)!.click());
  }

  async function selectRecipe(recipe: string) {
    await act(async () => host.querySelector<HTMLButtonElement>(`[role="radio"][data-visual-recipe="${recipe}"]`)!.click());
  }

  it('updates every template canvas and retains Ocean when starting without a template', async () => {
    await openGallery();
    await selectTheme('ocean');
    const previews = [...host.querySelectorAll('.template-gallery-preview svg')];
    expect(previews).toHaveLength(8);
    for (const preview of previews) {
      expect(preview.getAttribute('data-preview-theme')).toBe('ocean');
      expect(preview.querySelector('[data-preview-canvas]')?.getAttribute('fill')).toBe(resolveMapVisualTokens('ocean', 'light').canvas);
    }
    await click('Mulai tanpa template');
    const created: MapDocument = onCreate.mock.calls[0]![0];
    expect(created.theme).toBe('ocean');
    expect(created.nodes).toHaveLength(1);
    expect(created.nodes[0]!.style.color).toBe('#00b8a9');
  });

  it('creates the selected template with the same new-theme hierarchy shown in its preview', async () => {
    await openGallery();
    const original = structuredClone(existing);
    await selectTheme('paper');
    const card = [...host.querySelectorAll('.template-gallery-card')].find((candidate) => candidate.querySelector('h4')?.textContent === 'Peta Ide')!;
    const previewRoot = card.querySelector('[data-preview-node]')!;
    const previewRootFill = previewRoot.querySelector('[data-render-surface] > *')?.getAttribute('fill');
    await click('Gunakan Peta Ide');
    const created: MapDocument = onCreate.mock.calls[0]![0];
    expect(created.theme).toBe('paper');
    expect(created.nodes[0]!.style.preset).toBe('solid');
    expect(created.nodes[0]!.style.color).toBe(previewRootFill);
    const byId = new Map(created.nodes.map((node) => [node.id, node]));
    expect(created.nodes.filter((node) => node.parentId && byId.get(node.parentId)?.parentId === null).every((node) => node.style.preset === 'outline')).toBe(true);
    expect(created.nodes.filter((node) => node.parentId && byId.get(node.parentId)?.parentId !== null).every((node) => node.style.preset === 'text')).toBe(true);
    expect(created.nodes[0]!.style.fontSize).toBe(20);
    expect(existing).toEqual(original);
  });

  it('retains the new theme and preset on a blank map as well as populated templates', async () => {
    await openGallery();
    await selectTheme('studio');
    await click('Mulai tanpa template');
    const created: MapDocument = onCreate.mock.calls[0]![0];
    expect(created.theme).toBe('studio');
    expect(created.nodes[0]!.style.preset).toBe('solid');
    expect(created.nodes[0]!.style.color).toBe('#a67bd2');
  });

  it('focuses the visual recipe choices when opening the gallery without a preferred workflow', async () => {
    await openGallery();
    expect(document.activeElement).toBe(host.querySelector('[data-visual-recipe="editorial"]'));
    expect(host.querySelector<HTMLDetailsElement>('.workflow-theme-disclosure')!.open).toBe(false);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('creates blank Technical maps with the chosen theme and defaults for future children', async () => {
    await openGallery();
    await selectRecipe('technical');
    await selectTheme('ocean');
    expect(host.querySelector('[data-visual-recipe="technical"]')?.getAttribute('aria-checked')).toBe('true');
    await click('Mulai tanpa template');
    const created: MapDocument = onCreate.mock.calls[0]![0];
    expect(created.theme).toBe('ocean');
    expect(created.editorPreferences?.visualRecipe).toBe('technical');
    expect(created.nodes[0]!.style.shape).toBe('rectangle');
    expect(created.nodes[0]!.style.color).toBe('#00b8a9');
    const child = addChild(created, created.nodes[0]!.id).document.nodes[1]!;
    expect(child.style.shape).toBe('rectangle');
    expect(child.style.preset).toBe('outline');
    expect(child.hierarchyLine?.path).toBe('elbow');
  });

  it('renders the same node silhouettes and hierarchy lines in the selected template preview and created map', async () => {
    await openGallery();
    const original = structuredClone(existing);
    await selectTheme('ocean');
    await selectRecipe('decision');
    const card = [...host.querySelectorAll('.template-gallery-card')].find((candidate) => candidate.querySelector('h4')?.textContent === 'Peta Ide')!;
    const signature = (parent: Element) => ({
      shapes: [...parent.querySelectorAll('[data-preview-node] [data-node-shape]')].map((node) => [node.getAttribute('data-node-shape'), node.getAttribute('fill')]),
      lines: [...parent.querySelectorAll('[data-hierarchy-line]')].map((line) => [line.getAttribute('d'), line.getAttribute('stroke-width'), line.getAttribute('stroke-dasharray'), line.hasAttribute('marker-end')]),
    });
    const preview = signature(card);
    expect(preview.lines.every((line) => line[3] === true)).toBe(true);
    await click('Gunakan Peta Ide');
    const created: MapDocument = onCreate.mock.calls[0]![0];
    expect(created.theme).toBe('ocean');
    expect(created.nodes[0]!.style.shape).toBe('diamond');
    expect(created.nodes[0]!.style.color).toBe('#00b8a9');
    await act(async () => root.render(<MiniPreview doc={created} />));
    expect(signature(host)).toEqual(preview);
    expect(existing).toEqual(original);
  });

  it('allows returning to theme defaults without persisting a stale recipe', async () => {
    await openGallery();
    await selectTheme('paper');
    await selectRecipe('cloud');
    await click('Gunakan gaya bawaan tema');
    expect(host.querySelector('[data-visual-recipe][aria-checked="true"]')).toBeNull();
    await click('Mulai tanpa template');
    const created: MapDocument = onCreate.mock.calls[0]![0];
    expect(created.theme).toBe('paper');
    expect(created.editorPreferences?.visualRecipe).toBeUndefined();
    expect(created.nodes[0]!.visualRecipe).toBeUndefined();
    expect(created.nodes[0]!.style.shape).toBe('rounded');
  });
});
