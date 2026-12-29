// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogShell } from './DialogShell';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function DialogHarness() {
  const [firstOpen, setFirstOpen] = useState(false);
  const [secondOpen, setSecondOpen] = useState(false);

  return (
    <>
      <button id="open-first" onClick={() => setFirstOpen(true)}>Buka dialog pertama</button>
      {firstOpen ? (
        <DialogShell
          title="Dialog pertama"
          className="first-dialog"
          onClose={() => setFirstOpen(false)}
        >
          <div className="modal-body">
            <button data-autofocus onClick={() => setSecondOpen(true)}>Buka dialog kedua</button>
          </div>
        </DialogShell>
      ) : null}
      {secondOpen ? (
        <DialogShell
          title="Dialog kedua"
          className="second-dialog"
          onClose={() => setSecondOpen(false)}
        >
          <div className="modal-body"><button data-autofocus>Selesai</button></div>
        </DialogShell>
      ) : null}
    </>
  );
}

describe('DialogShell layering', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('lets Escape close only the top dialog and restores the previous layer', async () => {
    await act(async () => root.render(<DialogHarness />));
    const opener = host.querySelector<HTMLButtonElement>('#open-first')!;
    opener.focus();
    await act(async () => opener.click());
    expect(opener.inert).toBe(true);
    expect(opener.getAttribute('aria-hidden')).toBe('true');
    const openSecond = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Buka dialog kedua')!;
    await act(async () => openSecond.click());

    const firstDialog = host.querySelector<HTMLElement>('.first-dialog')!;
    expect(firstDialog.inert).toBe(true);
    expect(firstDialog.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('.second-dialog')).not.toBeNull();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('.second-dialog')).toBeNull();
    expect(host.querySelector('.first-dialog')).not.toBeNull();
    expect(firstDialog.inert).toBe(false);
    expect(document.activeElement).toBe(openSecond);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('.first-dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(opener.inert).toBe(false);
    expect(opener.getAttribute('aria-hidden')).toBeNull();
  });
});
