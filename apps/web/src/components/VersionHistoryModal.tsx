import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock3, Loader2, RotateCcw, Save, X } from 'lucide-react';
import type { MapDocument } from '@peta/document-schema';
import {
  createMapVersion,
  fetchMapVersion,
  fetchMapVersions,
  restoreMapVersion,
  type MapVersionEntry,
  type MapVersionSummary,
} from '../lib/api';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { ConfirmDialog } from './ConfirmDialog';
import type { ToastTone } from './Toast';

interface VersionHistoryModalProps {
  doc: MapDocument;
  readOnly: boolean;
  onClose: () => void;
  onRestore: (document: MapDocument) => void;
  onShowToast: (message: string, tone?: ToastTone) => void;
}

function formatVersionDate(value: string) {
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function VersionHistoryModal({ doc, readOnly, onClose, onRestore, onShowToast }: VersionHistoryModalProps) {
  const [versions, setVersions] = useState<MapVersionSummary[]>([]);
  const [selected, setSelected] = useState<MapVersionEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(onClose);
  const requestGenerationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
    requestGenerationRef.current += 1;
  }, []);

  const loadVersions = useCallback(async () => {
    const requestId = requestGenerationRef.current + 1;
    requestGenerationRef.current = requestId;
    setLoading(true);
    setError('');
    try {
      const payload = await fetchMapVersions(doc.mapId);
      if (!mountedRef.current || requestGenerationRef.current !== requestId) return;
      setVersions(payload.versions);
      if (payload.versions[0]) {
        setSelectedLoading(true);
        const detail = await fetchMapVersion(doc.mapId, payload.versions[0].id);
        if (!mountedRef.current || requestGenerationRef.current !== requestId) return;
        setSelected(detail.version);
      } else {
        setSelected(null);
      }
    } catch (cause) {
      if (!mountedRef.current || requestGenerationRef.current !== requestId) return;
      setError(cause instanceof Error ? cause.message : 'Riwayat versi gagal dimuat.');
    } finally {
      if (mountedRef.current && requestGenerationRef.current === requestId) {
        setSelectedLoading(false);
        setLoading(false);
      }
    }
  }, [doc.mapId]);

  useEffect(() => {
    void loadVersions();
  }, [loadVersions]);

  const selectVersion = async (versionId: string) => {
    const requestId = requestGenerationRef.current + 1;
    requestGenerationRef.current = requestId;
    setError('');
    setSelectedLoading(true);
    try {
      const payload = await fetchMapVersion(doc.mapId, versionId);
      if (!mountedRef.current || requestGenerationRef.current !== requestId) return;
      setSelected(payload.version);
    } catch (cause) {
      if (!mountedRef.current || requestGenerationRef.current !== requestId) return;
      setError(cause instanceof Error ? cause.message : 'Detail versi gagal dimuat.');
    } finally {
      if (mountedRef.current && requestGenerationRef.current === requestId) setSelectedLoading(false);
    }
  };

  const saveNamedVersion = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      await createMapVersion(doc.mapId, { name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}) });
      setName('');
      setDescription('');
      onShowToast('Versi bernama berhasil disimpan', 'success');
      await loadVersions();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Versi gagal disimpan.');
    } finally {
      setSaving(false);
    }
  };

  const restoreSelected = async () => {
    if (!selected || restoring) return;
    setConfirmRestore(false);
    setRestoring(true);
    setError('');
    try {
      const payload = await restoreMapVersion(doc.mapId, selected.id);
      onRestore(payload.map);
      onShowToast('Versi berhasil dipulihkan. Titik aman sebelum restore juga dibuat.', 'success');
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Versi gagal dipulihkan.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" onMouseDown={onClose}>
        <div ref={dialogRef} className="modal-card version-history-dialog" role="dialog" aria-modal="true" aria-labelledby="version-history-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="modal-header">
            <div>
              <p className="eyebrow">REVISI PETA</p>
              <h3 id="version-history-title">Riwayat versi</h3>
            </div>
            <button className="icon-btn" onClick={onClose} aria-label="Tutup riwayat versi"><X size={17} /></button>
          </div>

          <div className="version-history-body">
            <aside className="version-list" aria-label="Daftar versi">
              {!readOnly && (
                <div className="version-save-form">
                  <label>Nama versi<input data-autofocus value={name} maxLength={80} placeholder="Contoh: Draft presentasi" onChange={(event) => setName(event.target.value)} /></label>
                  <label>Catatan opsional<textarea value={description} maxLength={240} rows={2} placeholder="Apa yang penting dari versi ini?" onChange={(event) => setDescription(event.target.value)} /></label>
                  <button className="btn primary" disabled={!name.trim() || saving} onClick={saveNamedVersion}>
                    {saving ? <Loader2 className="spin" size={15} /> : <Save size={15} />} {saving ? 'Menyimpan...' : 'Simpan versi'}
                  </button>
                </div>
              )}

              {loading ? <div className="version-state"><Loader2 className="spin" size={18} /> Memuat riwayat...</div> : null}
              {!loading && versions.length === 0 ? <div className="version-state">Belum ada versi tersimpan.</div> : null}
              {!loading && versions.map((version) => (
                <button key={version.id} className={`version-list-item ${selected?.id === version.id ? 'active' : ''}`} aria-current={selected?.id === version.id ? 'true' : undefined} aria-busy={selectedLoading && selected?.id === version.id} onClick={() => void selectVersion(version.id)}>
                  <span className="version-list-title">{version.name || 'Snapshot otomatis'}</span>
                  <span>{formatVersionDate(version.createdAt)}</span>
                  <small>{version.nodeCount} node · {version.summary}</small>
                </button>
              ))}
            </aside>

            <section className="version-preview" aria-live="polite" aria-busy={selectedLoading}>
              {error ? <div className="version-error"><p>{error}</p><button className="btn" onClick={() => void loadVersions()}>Coba lagi</button></div> : null}
              {!error && selectedLoading ? <div className="version-state"><Loader2 className="spin" size={18} /> Memuat detail versi…</div> : null}
              {!error && !selectedLoading && selected ? (
                <>
                  <div className="version-preview-heading"><Clock3 size={18} /><div><span>Pratinjau versi</span><strong>{selected.name || 'Snapshot otomatis'}</strong></div></div>
                  <dl className="version-meta">
                    <div><dt>Dibuat</dt><dd>{formatVersionDate(selected.createdAt)}</dd></div>
                    <div><dt>Isi</dt><dd>{selected.document.nodes.length} node, {selected.document.drawings.length} coretan</dd></div>
                    <div><dt>Judul peta</dt><dd>{selected.document.title}</dd></div>
                  </dl>
                  <div className="version-node-preview">
                    <span>Node utama</span>
                    <strong>{selected.document.nodes.find((node) => node.parentId === null)?.label || selected.document.title}</strong>
                    <p>{selected.description || selected.summary}</p>
                  </div>
                  {!readOnly && <button className="btn version-restore-btn" disabled={restoring} onClick={() => setConfirmRestore(true)}><RotateCcw size={15} />{restoring ? 'Memulihkan...' : 'Pulihkan versi ini'}</button>}
                </>
              ) : null}
            </section>
          </div>
        </div>
      </div>
      {confirmRestore && selected ? (
        <ConfirmDialog
          title="Pulihkan versi ini?"
          description={`Peta akan kembali ke “${selected.name || 'snapshot otomatis'}”. Kondisi sekarang tetap disimpan sebagai titik aman.`}
          confirmLabel="Pulihkan versi"
          onClose={() => setConfirmRestore(false)}
          onConfirm={() => void restoreSelected()}
        />
      ) : null}
    </>
  );
}
