// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppNavigationSidebar } from './AppNavigationSidebar';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('AppNavigationSidebar', () => {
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

  it('renders all application destinations vertically in the left-sidebar component', async () => {
    const onNavigate = vi.fn();
    await act(async () => {
      root.render(<AppNavigationSidebar activeTab="share" onNavigate={onNavigate} />);
    });

    const sidebar = host.querySelector('.app-primary-sidebar');
    const links = [...host.querySelectorAll<HTMLAnchorElement>('a.navigation-tab')];
    expect(sidebar?.querySelector('.navigation-tabs-vertical')).not.toBeNull();
    expect(sidebar?.querySelector('.navigation-tabs-horizontal')).toBeNull();
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      'Peta Saya',
      'Favorit',
      'Bagikan',
      'Pengguna',
      'Pengaturan',
    ]);
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Bagikan');

    await act(async () => links[4]!.click());
    expect(onNavigate).toHaveBeenCalledWith('/app/setting');
  });
});
