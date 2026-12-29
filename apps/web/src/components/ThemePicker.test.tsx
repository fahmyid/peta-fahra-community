// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveMapVisualTokens, type ThemeName } from '@peta/document-schema';
import { ThemePicker } from './ThemePicker';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('ThemePicker', () => {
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
    const [value, setValue] = useState<ThemeName>('ocean');
    return <ThemePicker value={value} onChange={setValue} label="Tema contoh" />;
  }

  const radio = (theme: string) => host.querySelector<HTMLButtonElement>(`[role="radio"][data-theme="${theme}"]`)!;

  async function key(theme: string, key: string) {
    await act(async () => radio(theme).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  }

  it('shows nine real graph examples with one radio in the Tab order', async () => {
    await act(async () => root.render(<ControlledPicker />));
    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(9);
    expect(host.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Tema contoh');
    expect([...host.querySelectorAll('[role="radio"]')].filter((button) => button.getAttribute('tabindex') === '0')).toEqual([radio('ocean')]);
    for (const button of host.querySelectorAll('[role="radio"]')) {
      expect(button.querySelectorAll('[data-preview-node]')).toHaveLength(4);
      expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('selects and focuses adjacent themes with arrows, wrapping at both ends', async () => {
    await act(async () => root.render(<ControlledPicker />));
    radio('ocean').focus();
    await key('ocean', 'ArrowRight');
    expect(document.activeElement).toBe(radio('sunset'));
    expect(radio('sunset').getAttribute('aria-checked')).toBe('true');
    await key('sunset', 'End');
    expect(document.activeElement).toBe(radio('mono'));
    await key('mono', 'ArrowDown');
    expect(document.activeElement).toBe(radio('minimal'));
    await key('minimal', 'ArrowUp');
    expect(document.activeElement).toBe(radio('mono'));
    await key('mono', 'Home');
    expect(document.activeElement).toBe(radio('minimal'));
    expect(radio('minimal').tabIndex).toBe(0);
    expect(radio('ocean').tabIndex).toBe(-1);
  });

  it('keeps programmatic focus distinct from the selected theme until activation', async () => {
    await act(async () => root.render(<ControlledPicker />));
    radio('paper').focus();
    expect(radio('ocean').getAttribute('aria-checked')).toBe('true');
    expect(radio('paper').getAttribute('aria-checked')).toBe('false');
    await act(async () => radio('paper').click());
    expect(radio('paper').getAttribute('aria-checked')).toBe('true');
    expect(radio('paper').tabIndex).toBe(0);
  });

  it('does not propagate navigation into a surrounding canvas', async () => {
    const parentKey = vi.fn();
    await act(async () => root.render(<div onKeyDown={parentKey}><ControlledPicker /></div>));
    await key('ocean', 'ArrowLeft');
    expect(parentKey).not.toHaveBeenCalled();
    expect(radio('forest').getAttribute('aria-checked')).toBe('true');
  });

  it('prevents changing disabled themes and removes them from Tab order', async () => {
    const onChange = vi.fn();
    await act(async () => root.render(<ThemePicker value="ocean" onChange={onChange} disabled />));
    await act(async () => radio('paper').click());
    await key('ocean', 'End');
    expect(onChange).not.toHaveBeenCalled();
    expect([...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].every((button) => button.disabled && button.tabIndex === -1)).toBe(true);
  });

  it('updates graph colors when app appearance changes without remounting', async () => {
    await act(async () => root.render(<ControlledPicker />));
    const canvas = () => radio('paper').querySelector('[data-preview-canvas]')!;
    expect(canvas().getAttribute('fill')).toBe(resolveMapVisualTokens('paper', 'light').canvas);
    await act(async () => {
      document.documentElement.dataset.colorMode = 'dark';
      await Promise.resolve();
    });
    expect(canvas().getAttribute('fill')).toBe(resolveMapVisualTokens('paper', 'dark').canvas);
    expect(radio('ocean').getAttribute('aria-checked')).toBe('true');
  });
});
