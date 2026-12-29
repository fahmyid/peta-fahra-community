// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type VisualRecipeId } from '@peta/document-schema';
import { VisualRecipePicker } from './VisualRecipePicker';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('VisualRecipePicker', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    document.documentElement.dataset.colorMode = 'light';
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    delete document.documentElement.dataset.colorMode;
  });

  function ControlledPicker() {
    const [value, setValue] = useState<VisualRecipeId | null>(null);
    return <VisualRecipePicker value={value} onChange={setValue} />;
  }

  const radio = (recipe: string) => host.querySelector<HTMLButtonElement>(`[role="radio"][data-visual-recipe="${recipe}"]`)!;
  async function key(recipe: string, key: string) {
    await act(async () => radio(recipe).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  }

  it('shows ten distinguishable shape and line compositions using actual nodes', async () => {
    await act(async () => root.render(<ControlledPicker />));
    const cards = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(cards).toHaveLength(10);
    const signatures = cards.map((card) => JSON.stringify({
      nodes: [...card.querySelectorAll('[data-preview-node]')].map((node) => {
        const shape = node.querySelector('[data-render-surface] > *')!;
        const text = node.querySelector(':scope > text')!;
        return [shape.getAttribute('data-node-shape'), shape.getAttribute('fill'), shape.getAttribute('stroke-width'), text.getAttribute('font-size')];
      }),
      lines: [...card.querySelectorAll('[data-hierarchy-line]')].map((line) => [line.getAttribute('d'), line.getAttribute('stroke-width'), line.getAttribute('stroke-dasharray'), line.hasAttribute('marker-end')]),
    }));
    expect(new Set(signatures).size).toBe(10);
    for (const card of cards) {
      expect(card.querySelectorAll('[data-preview-node]')).toHaveLength(4);
      expect(card.querySelectorAll('[data-hierarchy-line]')).toHaveLength(3);
      expect(card.getAttribute('aria-checked')).toBe('false');
    }
    expect(cards.filter((card) => card.tabIndex === 0)).toEqual([radio('editorial')]);
  });

  it('navigates and activates with arrows/Home/End while keeping one Tab entry', async () => {
    await act(async () => root.render(<ControlledPicker />));
    radio('editorial').focus();
    await key('editorial', 'ArrowRight');
    expect(document.activeElement).toBe(radio('technical'));
    expect(radio('technical').getAttribute('aria-checked')).toBe('true');
    await key('technical', 'End');
    expect(document.activeElement).toBe(radio('capsule'));
    await key('capsule', 'ArrowDown');
    expect(document.activeElement).toBe(radio('editorial'));
    await key('editorial', 'ArrowLeft');
    expect(document.activeElement).toBe(radio('capsule'));
    await key('capsule', 'Home');
    expect(radio('editorial').tabIndex).toBe(0);
    expect([...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((card) => card.tabIndex === 0)).toHaveLength(1);
  });

  it('does not change selection on focus or propagate navigation to the editor', async () => {
    const parentKey = vi.fn();
    await act(async () => root.render(<div onKeyDown={parentKey}><ControlledPicker /></div>));
    radio('cloud').focus();
    expect(host.querySelector('[aria-checked="true"]')).toBeNull();
    await key('cloud', 'ArrowRight');
    expect(parentKey).not.toHaveBeenCalled();
    expect(radio('flow').getAttribute('aria-checked')).toBe('true');
  });

  it('prevents disabled choices from changing state or entering the Tab order', async () => {
    const onChange = vi.fn();
    await act(async () => root.render(<VisualRecipePicker value="technical" onChange={onChange} disabled />));
    await act(async () => radio('cloud').click());
    await key('technical', 'End');
    expect(onChange).not.toHaveBeenCalled();
    expect([...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].every((card) => card.disabled && card.tabIndex === -1)).toBe(true);
  });

  it('uses the selected color theme independently of recipe silhouettes', async () => {
    await act(async () => root.render(<VisualRecipePicker value="technical" onChange={vi.fn()} theme="ocean" colorMode="light" />));
    const firstFill = radio('technical').querySelector('[data-preview-canvas]')?.getAttribute('fill');
    const shape = () => radio('technical').querySelector('[data-preview-node="root"] [data-render-surface] > *')?.getAttribute('data-node-shape');
    expect(shape()).toBe('rectangle');
    await act(async () => root.render(<VisualRecipePicker value="technical" onChange={vi.fn()} theme="paper" colorMode="dark" />));
    expect(shape()).toBe('rectangle');
    expect(radio('technical').querySelector('[data-preview-canvas]')?.getAttribute('fill')).not.toBe(firstFill);
    expect(radio('technical').getAttribute('aria-checked')).toBe('true');
  });
});
