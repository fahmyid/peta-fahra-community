// @vitest-environment jsdom

import { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from '@peta/document-schema';
import { ShareModal } from './ShareModal';

const { createShareToken, revokeShareToken } = vi.hoisted(() => ({
  createShareToken: vi.fn(),
  revokeShareToken: vi.fn(),
}));

vi.mock('../lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/api')>(),
  createShareToken,
  revokeShareToken,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function issued(token: string, passwordProtected = false, expiresAt?: string) {
  return { ok: true, token, sharePath: `/share/${token}`, role: 'viewer', accessMode: 'read-only', passwordProtected, expiresAt };
}

describe('ShareModal privacy options', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createReactRoot>;
  let writeText: ReturnType<typeof vi.fn>;

  const button = (name: string) => [...host.querySelectorAll('button')].find((element) => element.textContent?.trim() === name);
  const input = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`);
  const url = () => input('share-public-url')?.value;
  const click = (name: string) => act(async () => {
    const target = button(name);
    expect(target).toBeDefined();
    target!.click();
  });
  const change = (id: string, value: string) => act(async () => {
    const target = input(id)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });

  beforeEach(async () => {
    createShareToken.mockReset();
    revokeShareToken.mockReset().mockResolvedValue({ ok: true });
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createReactRoot(host);
    await act(async () => root.render(<ShareModal doc={createRoot('map_fixture', 'Peta Uji')} onClose={vi.fn()} onShowToast={vi.fn()} />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('publishes only after confirmation and copies a link for the current password and expiry', async () => {
    createShareToken.mockResolvedValueOnce(issued('fixture_public'));
    await click('Buat tautan');
    expect(url()).toContain('/share/fixture_public');
    expect(writeText).not.toHaveBeenCalled();

    await change('share-password', 'sandi-fiktif');
    expect(revokeShareToken).toHaveBeenCalledWith('fixture_public');
    expect(url()).toBeUndefined();
    expect(button('Salin')).toBeUndefined();

    const expiry = '2099-08-17T13:12';
    const iso = new Date(expiry).toISOString();
    await change('share-expiry', expiry);
    createShareToken.mockResolvedValueOnce(issued('fixture_protected', true, iso));
    await click('Buat tautan');
    expect(createShareToken).toHaveBeenLastCalledWith('map_fixture', 'viewer', { password: 'sandi-fiktif', expiresAt: iso });
    await click('Salin');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(`${window.location.origin}/share/fixture_protected`);
  });

  it('revokes a response that arrives after options have changed and never displays or copies it', async () => {
    let deliver!: (response: ReturnType<typeof issued>) => void;
    createShareToken.mockImplementationOnce(() => new Promise((resolve) => { deliver = resolve; }));
    await click('Buat tautan');
    await change('share-password', 'sandi-baru');
    expect(button('Buat tautan')?.disabled).toBe(true);
    await act(async () => deliver(issued('fixture_late')));
    expect(revokeShareToken).toHaveBeenCalledExactlyOnceWith('fixture_late');
    expect(url()).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
    createShareToken.mockResolvedValueOnce(issued('fixture_new', true));
    await click('Buat tautan');
    await click('Salin');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(`${window.location.origin}/share/fixture_new`);
  });

  it('blocks replacement on revocation failure and offers a retry', async () => {
    createShareToken.mockResolvedValueOnce(issued('fixture_old'));
    revokeShareToken.mockRejectedValueOnce(new Error('offline'));
    await click('Buat tautan');
    await change('share-password', 'sandi-baru');
    expect(button('Buat tautan')).toBeUndefined();
    expect(button('Salin')).toBeUndefined();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('mungkin masih aktif');
    await click('Coba cabut lagi');
    expect(revokeShareToken).toHaveBeenCalledTimes(2);
    expect(button('Buat tautan')?.disabled).toBe(false);
  });

  it('keeps stale or failed issuance out of the clipboard, including a mismatched response policy', async () => {
    createShareToken.mockRejectedValueOnce(new Error('offline'));
    await click('Buat tautan');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('belum terkonfirmasi');
    await change('share-password', 'sandi-baru');
    createShareToken.mockResolvedValueOnce(issued('fixture_unprotected'));
    await click('Buat tautan');
    expect(revokeShareToken).toHaveBeenCalledWith('fixture_unprotected');
    expect(url()).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('leaves a confirmed URL for manual copy if clipboard fails', async () => {
    createShareToken.mockResolvedValueOnce(issued('fixture_manual'));
    writeText.mockRejectedValueOnce(new Error('clipboard blocked'));
    await click('Buat tautan');
    await click('Salin');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('salin secara manual');
    expect(url()).toContain('/share/fixture_manual');
  });
});
