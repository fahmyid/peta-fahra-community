// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveToastTone, ToastContainer } from './Toast';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('ToastContainer semantics', () => {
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

  it('announces errors assertively and other updates politely', async () => {
    await act(async () => {
      root.render(
        <ToastContainer
          toasts={[
            { id: 'success', text: 'Peta tersimpan', tone: 'success' },
            { id: 'info', text: 'Peta dipindahkan', tone: 'info' },
            { id: 'error', text: 'Peta gagal disimpan', tone: 'error' },
          ]}
        />,
      );
    });

    expect(host.querySelectorAll('[role="status"]')).toHaveLength(2);
    const error = host.querySelector<HTMLElement>('[role="alert"]')!;
    expect(error.textContent).toContain('gagal');
    expect(error.getAttribute('aria-live')).toBe('assertive');
    expect(error.classList.contains('error')).toBe(true);
  });

  it('uses an explicit tone and defaults untyped updates to neutral information', () => {
    expect(resolveToastTone('Peta berhasil disimpan', 'success')).toBe('success');
    expect(resolveToastTone('Gagal menyimpan peta', 'error')).toBe('error');
    expect(resolveToastTone('Teks tidak dipakai untuk menebak hasil')).toBe('info');
  });
});
