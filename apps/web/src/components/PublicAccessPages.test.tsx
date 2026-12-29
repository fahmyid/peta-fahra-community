// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginPage } from './LoginPage';
import { PortfolioLanding } from './PortfolioLanding';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const scrollIntoView = vi.fn();
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  configurable: true,
  value: scrollIntoView,
});

describe('Public landing and login pages', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    scrollIntoView.mockClear();
    window.localStorage.clear();
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockReturnValue({ matches: false }) });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  async function setInput(input: HTMLInputElement, value: string) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('keeps every landing action connected to login or a real section', async () => {
    const onOpenLogin = vi.fn();
    await act(async () => root.render(<PortfolioLanding onOpenLogin={onOpenLogin} />));

    expect(host.querySelector('#portfolio-feature')).not.toBeNull();
    const featureLinks = [...host.querySelectorAll<HTMLAnchorElement>('a[href="#portfolio-feature"]')];
    expect(featureLinks).toHaveLength(2);
    await act(async () => featureLinks[0]!.click());
    expect(scrollIntoView).toHaveBeenCalled();

    const loginButtons = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .filter((button) => button.textContent?.toLowerCase().includes('masuk'));
    expect(loginButtons.length).toBeGreaterThanOrEqual(2);
    await act(async () => loginButtons[0]!.click());
    expect(onOpenLogin).toHaveBeenCalledTimes(1);
  });

  it('validates required credentials at the relevant fields', async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: true });
    await act(async () => root.render(<LoginPage onSubmit={onSubmit} isLoading={false} onBackHome={vi.fn()} />));

    const form = host.querySelector<HTMLFormElement>('form')!;
    await act(async () => form.requestSubmit());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Masukkan email Anda');
    expect(host.textContent).toContain('Masukkan kata sandi Anda');
    expect(host.querySelector<HTMLInputElement>('input[type="email"]')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('changes actual example geometry locally while preserving the example content', async () => {
    const persist = vi.spyOn(Storage.prototype, 'setItem');
    await act(async () => root.render(<PortfolioLanding onOpenLogin={vi.fn()} colorMode="light" />));
    const example = host.querySelector('.public-example')!;
    const initialLabels = [...example.querySelectorAll('text')].map((text) => text.textContent);
    const snapshots: string[] = [];
    for (const [label, theme, shape] of [['Clean', 'minimal', 'pill'], ['Paper', 'paper', 'underline'], ['Blueprint', 'blueprint', 'rectangle']]) {
      const button = example.querySelector<HTMLButtonElement>(`button[aria-label="Gaya ${label}"]`)!;
      await act(async () => button.click());
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(example.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(1);
      expect(example.querySelector('svg.mini-preview')?.getAttribute('data-preview-theme')).toBe(theme);
      expect(example.querySelector(`[data-preview-node="research"] [data-node-shape="${shape}"]`)).not.toBeNull();
      expect([...example.querySelectorAll('text')].map((text) => text.textContent)).toEqual(initialLabels);
      snapshots.push(example.querySelector('[data-hierarchy-node-id="research"]')?.getAttribute('d') ?? '');
    }
    expect(new Set(snapshots).size).toBe(3);
    expect(persist).not.toHaveBeenCalled();
  });

  it('delegates public appearance to the application and updates the canonical preview', async () => {
    const onColorModeChange = vi.fn();
    const onOpenLogin = vi.fn();
    await act(async () => root.render(<PortfolioLanding onOpenLogin={onOpenLogin} colorMode="light" onColorModeChange={onColorModeChange} />));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Gunakan mode gelap"]')!.click());
    expect(onColorModeChange).toHaveBeenCalledWith('dark');
    await act(async () => root.render(<PortfolioLanding onOpenLogin={onOpenLogin} colorMode="dark" onColorModeChange={onColorModeChange} />));
    expect(host.querySelector('svg.mini-preview')?.getAttribute('data-color-mode')).toBe('dark');
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Gunakan mode terang"]')!.click());
    expect(onColorModeChange).toHaveBeenLastCalledWith('light');
    expect(onOpenLogin).not.toHaveBeenCalled();
  });

  it('uses a connected compact map on mobile and preserves readable geometry across its styles', async () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockReturnValue({ matches: true }) });
    await act(async () => root.render(<PortfolioLanding onOpenLogin={vi.fn()} colorMode="light" />));
    const example = host.querySelector('.public-example')!;
    expect(example.querySelectorAll('[data-preview-node]')).toHaveLength(4);
    expect(example.querySelector('[data-preview-node="plan"] text')?.textContent).toBe('Rencana');
    expect(example.querySelectorAll('[data-hierarchy-node-id]')).toHaveLength(3);
    for (const label of ['Clean', 'Paper', 'Blueprint']) {
      await act(async () => example.querySelector<HTMLButtonElement>(`button[aria-label="Gaya ${label}"]`)!.click());
      const svg = example.querySelector<SVGSVGElement>('svg.mini-preview')!;
      const dimensions = svg.getAttribute('viewBox')!.split(' ').map(Number);
      const canvas = example.querySelector<HTMLElement>('.public-example-canvas')!;
      const minimumScale = Math.min(parseFloat(canvas.style.minWidth) / dimensions[2]!, parseFloat(canvas.style.minHeight) / dimensions[3]!);
      const fonts = [...svg.querySelectorAll('text')].map((text) => Number(text.getAttribute('font-size')));
      expect(Math.min(...fonts) * minimumScale).toBeGreaterThanOrEqual(12);
      expect(parseFloat(canvas.style.minWidth)).toBeLessThan(350);
    }
  });

  it('uses a real section without animated scrolling when reduced motion is requested', async () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockReturnValue({ matches: true }) });
    await act(async () => root.render(<PortfolioLanding onOpenLogin={vi.fn()} />));
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="#portfolio-feature"]')!.click());
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
  });

  it('shows a complete connected sample inside a narrow desktop column', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('public-example-scroll')
        ? { width: 620, height: 390, x: 0, y: 0, top: 0, left: 0, right: 620, bottom: 390, toJSON: () => ({}) }
        : { width: 0, height: 0, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
    });
    await act(async () => root.render(<PortfolioLanding onOpenLogin={vi.fn()} />));
    const example = host.querySelector('.public-example')!;
    expect(example.querySelectorAll('[data-preview-node]')).toHaveLength(4);
    expect(example.querySelectorAll('[data-hierarchy-node-id]')).toHaveLength(3);
    for (const label of ['Clean', 'Paper', 'Blueprint']) {
      await act(async () => example.querySelector<HTMLButtonElement>(`button[aria-label="Gaya ${label}"]`)!.click());
      expect(example.querySelectorAll('[data-preview-node]')).toHaveLength(4);
      expect(parseFloat(example.querySelector<HTMLElement>('.public-example-canvas')!.style.minWidth)).toBeLessThan(350);
    }
  });

  it('keeps one primary form heading and stable field names after validation', async () => {
    await act(async () => root.render(<LoginPage onSubmit={vi.fn()} isLoading={false} onBackHome={vi.fn()} />));
    expect(host.querySelectorAll('h1')).toHaveLength(1);
    expect(host.querySelector('h1')?.textContent).toBe('Masuk ke akun Anda');
    expect(host.querySelector('.access-form-region')!.compareDocumentPosition(host.querySelector('.access-context')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => {
      host.querySelector<HTMLFormElement>('form')!.requestSubmit();
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    });
    for (const [autocomplete, label] of [['username', 'Email'], ['current-password', 'Password']]) {
      const input = host.querySelector<HTMLInputElement>(`input[autocomplete="${autocomplete}"]`)!;
      expect(input.labels).toHaveLength(1);
      expect(input.labels![0]!.textContent).toBe(label);
      expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('Masukkan');
    }
    expect(document.activeElement).toBe(host.querySelector('input[autocomplete="username"]'));
  });

  it('reveals the password, trims email, and submits the existing auth contract', async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: true });
    await act(async () => root.render(<LoginPage onSubmit={onSubmit} isLoading={false} onBackHome={vi.fn()} />));

    const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
    const password = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    await setInput(email, '  owner@example.com  ');
    await setInput(password, 'password-kuat');

    const reveal = host.querySelector<HTMLButtonElement>('button[aria-label="Tampilkan password"]')!;
    await act(async () => reveal.click());
    expect(host.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')?.type).toBe('text');
    expect(host.querySelector('button[aria-label="Sembunyikan password"]')).not.toBeNull();

    await act(async () => {
      host.querySelector<HTMLFormElement>('form')!.requestSubmit();
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledWith('owner@example.com', 'password-kuat');
  });

  it('keeps focusable controls stable and exposes progress while login is running', async () => {
    const onSubmit = vi.fn();
    await act(async () => root.render(<LoginPage onSubmit={onSubmit} isLoading onBackHome={vi.fn()} />));

    expect(host.querySelector<HTMLButtonElement>('.login-submit')?.getAttribute('aria-disabled')).toBe('true');
    expect(host.querySelector('.login-submit')?.getAttribute('aria-busy')).toBe('true');
    expect(host.textContent).toContain('Menyiapkan workspace');
    expect([...host.querySelectorAll<HTMLInputElement>('input')].every((input) => input.readOnly)).toBe(true);
    await act(async () => {
      host.querySelector<HTMLFormElement>('form')!.requestSubmit();
      host.querySelector<HTMLButtonElement>('button[aria-label="Tampilkan password"]')!.click();
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')?.type).toBe('password');
  });

  it('keeps login navigation independent from credential submission', async () => {
    const onBackHome = vi.fn();
    const onSubmit = vi.fn();
    await act(async () => root.render(<LoginPage onSubmit={onSubmit} isLoading={false} onBackHome={onBackHome} />));
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Kembali ke halaman utama Peta Community"]')!.click();
      host.querySelector<HTMLButtonElement>('.access-back')!.click();
    });
    expect(onBackHome).toHaveBeenCalledTimes(2);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('pauses the login illustration during credential entry and submission', async () => {
    const onSubmit = vi.fn();
    const onBackHome = vi.fn();
    await act(async () => root.render(<LoginPage onSubmit={onSubmit} isLoading={false} onBackHome={onBackHome} />));
    const demo = host.querySelector<HTMLElement>('.idea-workflow-demo')!;
    const email = host.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    const password = host.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;
    await act(async () => email.focus());
    expect(demo.dataset.paused).toBe('true');
    await act(async () => password.focus());
    expect(demo.dataset.paused).toBe('true');
    await act(async () => demo.querySelector<HTMLButtonElement>('button')!.focus());
    expect(demo.dataset.paused).toBe('false');
    await act(async () => demo.querySelector<HTMLButtonElement>('button')!.click());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onBackHome).not.toHaveBeenCalled();
    await act(async () => root.render(<LoginPage onSubmit={onSubmit} isLoading onBackHome={onBackHome} />));
    expect(demo.dataset.paused).toBe('true');
  });

  it('shows the login response message without mislabeling it as an owner-only account', async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: false, message: 'Server tidak dapat dijangkau. Periksa koneksi Anda, lalu coba kembali.' });
    await act(async () => root.render(<LoginPage onSubmit={onSubmit} isLoading={false} onBackHome={vi.fn()} />));

    await setInput(host.querySelector<HTMLInputElement>('input[type="email"]')!, 'user@example.com');
    await setInput(host.querySelector<HTMLInputElement>('input[type="password"]')!, 'kata-sandi-kuat');
    await act(async () => {
      host.querySelector<HTMLFormElement>('form')!.requestSubmit();
      await Promise.resolve();
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Server tidak dapat dijangkau');
    expect(host.textContent?.toLowerCase()).not.toContain('password owner');
  });

  it('keeps a focused mobile credential field visible after the keyboard opens', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });
    await act(async () => root.render(<LoginPage onSubmit={vi.fn()} isLoading={false} onBackHome={vi.fn()} />));

    await act(async () => {
      host.querySelector<HTMLInputElement>('input[type="email"]')!.focus();
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    });

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' });
  });
});
