import { useEffect, useState, type FormEvent } from 'react';
import { Copy, Plug, Plus } from 'lucide-react';
import {
  createMcpToken,
  listMcpTokens,
  revokeMcpToken,
  type IssuedMcpToken,
  type McpTokenList,
  type McpTokenSummary,
} from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';

const clientGuides = {
  Codex: {
    instructions: 'Tambahkan blok ini ke config.toml Codex. Siapkan PETA_MCP_TOKEN di environment proses Codex, lalu buka ulang Codex.',
    docs: 'https://developers.openai.com/codex/mcp',
    snippet: (url: string) => [
      '[mcp_servers.peta]',
      `url = ${JSON.stringify(url)}`,
      'bearer_token_env_var = "PETA_MCP_TOKEN"',
    ].join('\n'),
  },
  OpenClaw: {
    instructions: 'Gabungkan entri peta ke mcp.servers di openclaw.json. Siapkan PETA_MCP_TOKEN di environment Gateway atau ~/.openclaw/.env.',
    docs: 'https://docs.openclaw.ai/tools/mcp',
    snippet: (url: string) => JSON.stringify({
      mcp: { servers: { peta: { url, transport: 'streamable-http', headers: { Authorization: 'Bearer ${PETA_MCP_TOKEN}' } } } },
    }, null, 2),
  },
  Hermes: {
    instructions: 'Tambahkan entri peta ke mcp_servers di ~/.hermes/config.yaml, lalu simpan PETA_MCP_TOKEN di ~/.hermes/.env dan buka ulang Hermes.',
    docs: 'https://hermes-agent.nousresearch.com/docs/reference/mcp-config-reference',
    snippet: (url: string) => [
      'mcp_servers:',
      '  peta:',
      `    url: ${JSON.stringify(url)}`,
      '    skip_preflight: true',
      '    headers:',
      '      Authorization: "Bearer ${PETA_MCP_TOKEN}"',
    ].join('\n'),
  },
  'Claude Code': {
    instructions: 'Gabungkan entri peta ke mcpServers di .mcp.json proyek. Siapkan PETA_MCP_TOKEN di environment proses Claude Code, lalu jalankan /mcp di Claude Code.',
    docs: 'https://code.claude.com/docs/en/mcp',
    snippet: (url: string) => JSON.stringify({
      mcpServers: { peta: { type: 'http', url, headers: { Authorization: 'Bearer ${PETA_MCP_TOKEN}' } } },
    }, null, 2),
  },
  Antigravity: {
    instructions: 'Gabungkan entri peta ke mcpServers di mcp_config.json lokal Anda. Simpan file ini secara privat karena berisi token.',
    docs: 'https://antigravity.google/docs/mcp',
    snippet: (url: string, token?: string) => JSON.stringify({
      mcpServers: { peta: { serverUrl: url, headers: { Authorization: `Bearer ${token ?? 'TEMPEL_TOKEN_PETA'}` } } },
    }, null, 2),
  },
};

type McpClient = keyof typeof clientGuides;

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function McpAccessPanel() {
  const [access, setAccess] = useState<McpTokenList | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [label, setLabel] = useState('');
  const [client, setClient] = useState<McpClient>('Codex');
  const [newToken, setNewToken] = useState<IssuedMcpToken | null>(null);
  const [creating, setCreating] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<McpTokenSummary | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let current = true;

    void listMcpTokens().then(
      (result) => {
        if (!current) return;
        setAccess(result);
        setLoading(false);
      },
      (failure) => {
        if (!current) return;
        setError(message(failure, 'Gagal memuat akses MCP.'));
        setLoading(false);
      },
    );

    return () => { current = false; };
  }, [reload]);

  function refresh() {
    setError('');
    setFeedback('');
    setLoading(true);
    setReload((value) => value + 1);
  }

  async function issueToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!access?.endpoint || loading || creating || !label.trim()) return;
    setCreating(true);
    setError('');
    setFeedback('');
    try {
      const issued = await createMcpToken(label.trim());
      const { id, label: issuedLabel, createdAt } = issued;
      setAccess((current) => current && ({
        ...current,
        tokens: [{ id, label: issuedLabel, createdAt }, ...current.tokens],
      }));
      setNewToken(issued);
      setLabel('');
    } catch (failure) {
      setError(message(failure, 'Gagal membuat token MCP.'));
    } finally {
      setCreating(false);
    }
  }

  async function revokeToken() {
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    setRevokeError('');
    try {
      await revokeMcpToken(revokeTarget.id);
      setAccess((current) => current && ({
        ...current,
        tokens: current.tokens.filter((item) => item.id !== revokeTarget.id),
      }));
      setNewToken((current) => current?.id === revokeTarget.id ? null : current);
      setRevokeTarget(null);
      setFeedback(`Akses ${revokeTarget.label} dicabut.`);
    } catch (failure) {
      setRevokeError(message(failure, 'Gagal mencabut akses MCP.'));
    } finally {
      setRevoking(false);
    }
  }

  async function copy(value: string, success: string) {
    setFeedback('');
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(success);
    } catch {
      setFeedback('Gagal menyalin ke clipboard. Pilih dan salin teks secara manual.');
    }
  }

  const guide = clientGuides[client];
  const snippet = access?.endpoint ? guide.snippet(access.endpoint, newToken?.token) : null;
  const busy = loading || creating || revoking;

  return (
    <article className="surface-panel mcp-access" aria-labelledby="mcp-access-title">
      <div className="surface-panel-header">
        <div>
          <h3 id="mcp-access-title">Akses MCP</h3>
          <p className="permission-intro">Izinkan agen membaca, membuat, mengubah, dan memindahkan mind map workspace Anda ke Sampah.</p>
        </div>
        <Plug size={16} aria-hidden="true" />
      </div>

      {loading ? <p className="panel-note" role="status">Memuat akses MCP…</p> : null}
      {error ? <p className="dialog-error" role="alert">{error}</p> : null}
      {access && !access.endpoint ? <p className="panel-note">Endpoint MCP belum tersedia pada instalasi ini.</p> : null}
      {feedback ? <p className="panel-note" role="status">{feedback}</p> : null}

      <div className="mcp-access-columns">
        <div className="panel-group">
          {access?.endpoint ? (
            <form className="panel-group" onSubmit={(event) => void issueToken(event)}>
              <label htmlFor="mcp-token-label">Nama token</label>
              <div className="mcp-access-actions">
                <input
                  id="mcp-token-label"
                  className="form-select"
                  autoComplete="off"
                  maxLength={80}
                  placeholder="Contoh: Codex laptop"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  disabled={busy}
                  required
                />
                <button className="btn" type="submit" disabled={busy || !label.trim()}>
                  <Plus size={14} aria-hidden="true" /> {creating ? 'Membuat…' : 'Buat token'}
                </button>
              </div>
            </form>
          ) : null}

          {newToken ? (
            <div className="panel-group mcp-issued-token">
              <label htmlFor="mcp-issued-token">Token baru</label>
              <p className="panel-note">Salin dan simpan token ini sekarang. Token hanya ditampilkan sekali.</p>
              <div className="mcp-access-actions">
                <input
                  id="mcp-issued-token"
                  className="form-select"
                  value={newToken.token}
                  readOnly
                  autoComplete="off"
                  spellCheck={false}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button className="btn" type="button" onClick={() => void copy(newToken.token, 'Token disalin.')}>
                  <Copy size={14} aria-hidden="true" /> Salin token
                </button>
              </div>
              <button className="btn" type="button" onClick={() => setNewToken(null)}>Tutup token</button>
            </div>
          ) : null}

          {access ? (
            <>
              <span className="panel-group-label">Token aktif</span>
              {access.tokens.length ? (
                <ul className="stack-list mcp-token-list">
                  {access.tokens.map((item) => (
                    <li className="stack-list-row" key={item.id}>
                      <div>
                        <strong>{item.label}</strong>
                        <p>Dibuat {new Date(item.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</p>
                      </div>
                      <button
                        className="btn"
                        type="button"
                        aria-label={`Cabut akses ${item.label}`}
                        disabled={busy}
                        onClick={() => { setRevokeError(''); setRevokeTarget(item); }}
                      >
                        Cabut
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="panel-note">Belum ada token aktif.</p>}
            </>
          ) : null}
          {error || access ? (
            <div className="mcp-access-actions">
              <button className="btn" type="button" disabled={busy} onClick={refresh}>
                Muat ulang token
              </button>
            </div>
          ) : null}
        </div>

        {snippet ? (
          <div className="panel-group">
            <label htmlFor="mcp-client">Klien agen</label>
            <select
              id="mcp-client"
              className="form-select"
              value={client}
              onChange={(event) => setClient(event.target.value as McpClient)}
            >
              {Object.keys(clientGuides).map((name) => <option key={name}>{name}</option>)}
            </select>
            <p className="panel-note">
              {guide.instructions}{' '}
              <a href={guide.docs} target="_blank" rel="noreferrer">Panduan {client}</a>
            </p>
            <textarea
              className="form-textarea mcp-config"
              aria-label={`Konfigurasi ${client}`}
              value={snippet}
              rows={snippet.split('\n').length}
              readOnly
              spellCheck={false}
              onFocus={(event) => event.currentTarget.select()}
            />
            {client === 'Antigravity' && !newToken ? (
              <p className="panel-note">Ganti TEMPEL_TOKEN_PETA dengan token Anda.</p>
            ) : null}
            <div className="mcp-access-actions">
              <button className="btn" type="button" onClick={() => void copy(snippet, `Konfigurasi ${client} disalin.`)}>
                <Copy size={14} aria-hidden="true" /> Salin konfigurasi
              </button>
              <button className="btn" type="button" onClick={() => void copy(access?.endpoint ?? '', 'Endpoint disalin.')}>
                <Copy size={14} aria-hidden="true" /> Salin endpoint
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {revokeTarget ? (
        <ConfirmDialog
          title="Cabut akses MCP?"
          description={`Agen yang menggunakan token “${revokeTarget.label}” akan kehilangan akses ke mind map Anda.`}
          confirmLabel="Cabut akses"
          busy={revoking}
          error={revokeError}
          onConfirm={() => void revokeToken()}
          onClose={() => setRevokeTarget(null)}
        />
      ) : null}
    </article>
  );
}
