// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavigationTabs, type NavigationTabItem } from './NavigationTabs';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type TestTab = 'dashboard' | 'favorites' | 'share' | 'user' | 'setting';

const items: NavigationTabItem<TestTab>[] = [
  { id: 'dashboard', label: 'Dashboard', href: '/app/dashboard' },
  { id: 'favorites', label: 'Favorit', href: '/app/favorites' },
  { id: 'share', label: 'Share', href: '/app/share' },
  { id: 'user', label: 'User', href: '/app/user' },
  { id: 'setting', label: 'Setting', href: '/app/setting' },
];

describe('NavigationTabs', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('renders one horizontal row with native destinations and URL-driven active state', async () => {
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <NavigationTabs
          items={items}
          activeId="favorites"
          onSelect={onSelect}
          ariaLabel="Navigasi utama"
        />,
      );
    });

    const links = [...host.querySelectorAll<HTMLAnchorElement>('a.navigation-tab')];
    expect(links).toHaveLength(5);
    expect(host.querySelector('.navigation-tabs-horizontal')).not.toBeNull();
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Favorit');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/app/dashboard',
      '/app/favorites',
      '/app/share',
      '/app/user',
      '/app/setting',
    ]);

    await act(async () => links[4]!.click());
    expect(onSelect).toHaveBeenCalledWith('setting');
  });

  it('exposes a real disabled state for button-based workspace tabs', async () => {
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <NavigationTabs
          items={[
            { id: 'dashboard', label: 'Semua Peta' },
            { id: 'favorites', label: 'Terbaru', disabled: true },
          ]}
          activeId="dashboard"
          onSelect={onSelect}
          ariaLabel="Navigasi workspace"
          orientation="vertical"
        />,
      );
    });

    const disabled = host.querySelector<HTMLButtonElement>('button:disabled')!;
    expect(disabled.textContent).toContain('Terbaru');
    await act(async () => disabled.click());
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('scrolls a newly active mobile item into the tab viewport', async () => {
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <NavigationTabs
          items={items}
          activeId="dashboard"
          onSelect={onSelect}
          ariaLabel="Navigasi utama"
        />,
      );
    });

    const nav = host.querySelector<HTMLElement>('nav')!;
    const setting = host.querySelector<HTMLAnchorElement>('a[href="/app/setting"]')!;
    const scrollTo = vi.fn();
    Object.defineProperties(nav, {
      clientWidth: { configurable: true, value: 220 },
      scrollWidth: { configurable: true, value: 520 },
      scrollLeft: { configurable: true, value: 0 },
      scrollTo: { configurable: true, value: scrollTo },
    });
    Object.defineProperties(setting, {
      offsetLeft: { configurable: true, value: 430 },
      offsetWidth: { configurable: true, value: 90 },
    });

    await act(async () => {
      root.render(
        <NavigationTabs
          items={items}
          activeId="setting"
          onSelect={onSelect}
          ariaLabel="Navigasi utama"
        />,
      );
    });

    expect(scrollTo).toHaveBeenCalledWith({ left: 300, behavior: 'auto' });
  });
});
