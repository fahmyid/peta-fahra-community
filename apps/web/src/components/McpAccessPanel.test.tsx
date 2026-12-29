// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpAccessPanel } from './McpAccessPanel';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const endpoint = 'https://mcp.peta.example/mcp';
const issued = {
  id: 'test-token-id',
  label: 'Codex laptop',
  createdAt: '2026-11-19T00:00:00.000Z',
  token: 'test-only-mcp-secret',
};

describe('MCP access settings', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let fetchMock: ReturnType<typeof vi.fn>;
  let writeText: ReturnType<typeof vi.fn>;

  function button(label: string, container: ParentNode = host) {
    return [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!;
  }

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ endpoint, tokens: [] }));
    vi.stubGlobal('fetch', fetchMock);
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    document.cookie = 'peta_csrf=test-csrf; path=/';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.cookie = 'peta_csrf=; Max-Age=0; path=/';
    vi.unstubAllGlobals();
  });

  it('issues and revokes a token with the browser session and displays the secret only until dismissed', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(issued, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    await act(async () => root.render(<McpAccessPanel />));

    const label = host.querySelector<HTMLInputElement>('#mcp-token-label')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(label, ' Codex laptop ');
      label.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Buat token').click());

    expect(host.querySelector<HTMLInputElement>('#mcp-issued-token')?.value).toBe(issued.token);
    await act(async () => button('Salin token').click());
    expect(writeText).toHaveBeenLastCalledWith(issued.token);

    const client = host.querySelector<HTMLSelectElement>('#mcp-client')!;
    await act(async () => {
      client.value = 'Antigravity';
      client.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => button('Salin konfigurasi').click());
    expect(JSON.parse(writeText.mock.lastCall![0])).toEqual({
      mcpServers: { peta: { serverUrl: endpoint, headers: { Authorization: `Bearer ${issued.token}` } } },
    });

    await act(async () => button('Tutup token').click());
    expect(host.querySelector('#mcp-issued-token')).toBeNull();
    expect(host.querySelector('textarea')?.value).not.toContain(issued.token);

    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Cabut akses Codex laptop"]')!.click());
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Codex laptop');
    await act(async () => button('Cabut akses', dialog).click());
    expect(host.textContent).toContain('Belum ada token aktif');

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/api\/v1\/account\/mcp-tokens$/);
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1].body)).toEqual({ label: issued.label });
    expect(String(fetchMock.mock.calls[2]?.[0])).toMatch(/\/api\/v1\/account\/mcp-tokens\/test-token-id$/);
    for (const [call, method] of [[1, 'POST'], [2, 'DELETE']] as const) {
      const init = fetchMock.mock.calls[call]?.[1] as RequestInit;
      expect(init.method).toBe(method);
      expect(init.credentials).toBe('include');
      expect(new Headers(init.headers).get('X-CSRF-Token')).toBe('test-csrf');
    }
  });

  it('copies the right endpoint and auth syntax for every supported client', async () => {
    await act(async () => root.render(<McpAccessPanel />));
    const select = host.querySelector<HTMLSelectElement>('#mcp-client')!;
    const clients = [
      ['Codex', 'bearer_token_env_var = "PETA_MCP_TOKEN"'],
      ['OpenClaw', '"transport": "streamable-http"'],
      ['Hermes', 'mcp_servers:'],
      ['Claude Code', '"type": "http"'],
      ['Antigravity', '"serverUrl":'],
    ] as const;

    for (const [client, configKey] of clients) {
      await act(async () => {
        select.value = client;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => button('Salin konfigurasi').click());
      expect(writeText.mock.lastCall?.[0]).toContain(endpoint);
      expect(writeText.mock.lastCall?.[0]).toContain(configKey);
      expect(writeText.mock.lastCall?.[0]).toContain(client === 'Antigravity' ? 'TEMPEL_TOKEN_PETA' : 'PETA_MCP_TOKEN');
    }
  });
});
