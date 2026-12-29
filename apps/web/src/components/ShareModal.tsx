import { useEffect, useRef, useState } from 'react';
import { Copy, Globe, ShieldCheck } from 'lucide-react';
import type { MapDocument } from '@peta/document-schema';
import { createShareToken, resolveShareUrl, revokeShareToken } from '../lib/api';
import { DialogShell } from './DialogShell';
import type { ToastTone } from './Toast';

interface ShareModalProps {
  doc: MapDocument;
  onClose: () => void;
  onShowToast: (msg: string, tone?: ToastTone) => void;
  onLinksChanged?: () => void;
}

export function ShareModal({ doc, onClose, onShowToast, onLinksChanged }: ShareModalProps) {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'create' | 'revoke' | 'copy' | null>(null);
  const [link, setLink] = useState<{ url: string; expiresAt?: string; protected: boolean }>();
  const [needsRevocation, setNeedsRevocation] = useState(false);
  const [expiresAt, setExpiresAt] = useState('');
  const [password, setPassword] = useState('');
  const token = useRef<string | null>(null);
  const revision = useRef(0);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const revoke = async (issuedToken: string) => {
    setBusy('revoke');
    try {
      const response = await revokeShareToken(issuedToken);
      if (!response.ok) throw new Error('Revocation was not confirmed');
      token.current = null;
      setNeedsRevocation(false);
      setStatus('Tautan sebelumnya sudah dicabut.');
      onLinksChanged?.();
    } catch {
      setNeedsRevocation(true);
      setError('Tautan sebelumnya mungkin masih aktif. Coba cabut lagi atau kelola tautan di panel Berbagi.');
      onLinksChanged?.();
    }
  };

  const revokePrevious = async () => {
    if (pending.current || !token.current) return;
    pending.current = true;
    setError('');
    try {
      await revoke(token.current);
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  const changeOption = (update: (value: string) => void, value: string) => {
    revision.current += 1;
    update(value);
    setLink(undefined);
    setStatus('');
    setError('');
    void revokePrevious();
  };

  const publish = async () => {
    if (pending.current || token.current) return;
    const date = expiresAt ? new Date(expiresAt) : null;
    const trimmed = password.trim();
    if (date && !(date.getTime() > Date.now())) {
      setError('Pilih masa berlaku di masa depan.');
      return;
    }
    if (trimmed && (trimmed.length < 8 || trimmed.length > 256)) {
      setError('Gunakan kata sandi 8 sampai 256 karakter.');
      return;
    }

    const requestRevision = revision.current;
    const expiry = date?.toISOString();
    pending.current = true;
    setError('');
    setStatus('');
    setBusy('create');
    try {
      const response = await createShareToken(doc.mapId, 'viewer', {
        ...(expiry ? { expiresAt: expiry } : {}),
        ...(trimmed ? { password: trimmed } : {}),
      });
      if (!response.ok || !response.token) throw new Error('Unconfirmed share response');
      token.current = response.token;
      let url: URL | undefined;
      try {
        url = new URL(resolveShareUrl(response.shareUrl ?? response.sharePath, response.token));
      } catch {
        // A malformed response can still contain a token that needs revocation.
      }
      const matches = response.role === 'viewer' && response.accessMode === 'read-only'
        && response.passwordProtected === Boolean(trimmed) && response.expiresAt === expiry
        && url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
        && url.pathname === `/share/${encodeURIComponent(response.token)}`;
      if (!mounted.current || requestRevision !== revision.current || !matches || !url) {
        await revoke(response.token);
        if (mounted.current && requestRevision === revision.current && !matches && !token.current) {
          setError('Opsi dari server berbeda. Tautan itu sudah dicabut. Buat tautan lagi.');
        }
        return;
      }
      setLink({ url: url.href, ...(expiry ? { expiresAt: expiry } : {}), protected: Boolean(trimmed) });
      setStatus('Tautan siap disalin.');
      onLinksChanged?.();
    } catch {
      if (mounted.current) setError('Penerbitan belum terkonfirmasi. Periksa daftar tautan di panel Berbagi sebelum mencoba lagi.');
      onLinksChanged?.();
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!link || pending.current || !token.current) return;
    if (link.expiresAt && Date.parse(link.expiresAt) <= Date.now()) {
      setLink(undefined);
      setStatus('');
      setError('Tautan sudah kedaluwarsa. Ubah masa berlaku untuk membuat pengganti.');
      return;
    }
    pending.current = true;
    setBusy('copy');
    setError('');
    try {
      await navigator.clipboard.writeText(link.url);
      setStatus('Tautan tersalin.');
      onShowToast('Tautan bagikan berhasil disalin', 'success');
    } catch {
      setError('Tautan belum dapat disalin. Pilih kolom tautan lalu salin secara manual.');
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  return (
    <DialogShell
      title="Bagikan peta"
      descriptionId="share-dialog-description"
      busy={busy !== null}
      closeLabel="Tutup bagikan peta"
      onClose={onClose}
      footer={<button className="btn" data-autofocus disabled={busy !== null} onClick={onClose}>Tutup</button>}
    >
      <div className="modal-body">
        <p id="share-dialog-description" className="modal-description">Bagikan <strong>{doc.title}</strong> sebagai peta hanya-baca.</p>
        <div className="share-access-contract" role="note" aria-label="Izin tautan">
          <ShieldCheck size={17} aria-hidden="true" />
          <span><strong>Siapa pun yang memiliki tautan</strong><small>Penerima dapat membaca dan menyalin isi peta, catatan, referensi, serta lampiran. Jika Anda mengatur kata sandi, penerima juga memerlukannya.</small></span>
        </div>
        <div className="panel-group">
          <label htmlFor="share-expiry">Masa berlaku (opsional)</label>
          <input id="share-expiry" className="form-select" type="datetime-local" value={expiresAt}
            aria-describedby="share-expiry-hint" onChange={(event) => changeOption(setExpiresAt, event.target.value)} disabled={busy === 'copy'} />
          <small className="form-hint" id="share-expiry-hint">Jika kosong, tautan berlaku sampai dicabut.</small>
          <label htmlFor="share-password">Kata sandi tautan (opsional)</label>
          <input id="share-password" className="form-select" type="password" value={password}
            maxLength={256} autoComplete="new-password" aria-describedby="share-password-hint"
            onChange={(event) => changeOption(setPassword, event.target.value)} disabled={busy === 'copy'} />
          <small className="form-hint" id="share-password-hint">Gunakan 8 sampai 256 karakter. Mengubah opsi akan mencabut tautan yang dibuat di dialog ini.</small>
          {link ? (
            <>
              <label htmlFor="share-public-url">Tautan berbagi</label>
              <div className="copy-bar">
                <Globe size={15} color="var(--text-muted)" aria-hidden="true" />
                <input id="share-public-url" readOnly value={link.url} onFocus={(event) => event.currentTarget.select()} />
                <button className="btn primary" onClick={copy} disabled={busy !== null}><Copy size={14} aria-hidden="true" /> Salin</button>
              </div>
              <small className="form-hint">
                {link.protected ? 'Dengan kata sandi' : 'Tanpa kata sandi'} · {link.expiresAt ? `Berakhir ${new Date(link.expiresAt).toLocaleString('id-ID')}` : 'Berlaku sampai dicabut'}
              </small>
            </>
          ) : (
            <div className="panel-action-row">
              {needsRevocation ? (
                <button className="btn primary" onClick={revokePrevious} disabled={busy !== null}>Coba cabut lagi</button>
              ) : (
                <button className="btn primary" onClick={publish} disabled={busy !== null}>Buat tautan</button>
              )}
            </div>
          )}
          {error && <p className="dialog-error" role="alert">{error}</p>}
          <small className="form-hint" role="status">{busy === 'create' ? 'Membuat tautan…' : busy === 'revoke' ? 'Mencabut tautan sebelumnya…' : busy === 'copy' ? 'Menyalin tautan…' : status}</small>
        </div>
      </div>
    </DialogShell>
  );
}
