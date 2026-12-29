import { useCallback } from 'react';
import { AlertTriangle, FileJson2, FileText, LoaderCircle, X } from 'lucide-react';
import type { ImportPreview } from '../lib/markdownImport';
import { previewOutline } from '../lib/markdownImport';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';

export type ImportDialogState =
  | { status: 'reading'; fileName: string }
  | { status: 'error'; fileName: string; error: string }
  | { status: 'ready'; preview: ImportPreview }
  | { status: 'saving'; preview: ImportPreview }
  | { status: 'save-error'; preview: ImportPreview; error: string };

interface ImportPreviewDialogProps {
  state: ImportDialogState;
  onClose: () => void;
  onPickAnother: () => void;
  onConfirm: (preview: ImportPreview) => Promise<void>;
}

export function ImportPreviewDialog({ state, onClose, onPickAnother, onConfirm }: ImportPreviewDialogProps) {
  const saving = state.status === 'saving';
  const closeDialog = useCallback(() => {
    if (!saving) onClose();
  }, [onClose, saving]);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(closeDialog);
  const preview = state.status === 'ready' || state.status === 'saving' || state.status === 'save-error'
    ? state.preview
    : null;
  const outline = preview ? previewOutline(preview.document) : [];
  const remainingNodes = preview ? Math.max(0, preview.stats.nodes - outline.length) : 0;
  const fileName = state.status === 'reading' || state.status === 'error'
    ? state.fileName
    : state.preview.fileName;

  return (
    <div className="modal-backdrop" onMouseDown={closeDialog}>
      <div
        ref={dialogRef}
        className="modal-card import-preview-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-preview-title"
        aria-describedby="import-preview-description"
        aria-busy={state.status === 'reading' || saving}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div className="import-dialog-heading">
            {preview?.format === 'json' ? <FileJson2 size={18} /> : <FileText size={18} />}
            <div>
              <h3 id="import-preview-title">Periksa workflow sebelum diimpor</h3>
              <p>{fileName}</p>
            </div>
          </div>
          <button className="icon-btn" onClick={closeDialog} aria-label="Tutup preview import" disabled={saving}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body import-preview-body">
          <p id="import-preview-description" className="import-local-note">
            File dibaca di perangkat ini. Peta baru disimpan hanya setelah Anda menekan Impor peta.
          </p>

          {state.status === 'reading' ? (
            <div className="import-reading" role="status" aria-live="polite">
              <LoaderCircle size={22} aria-hidden="true" />
              <div>
                <strong>Membaca struktur file</strong>
                <span>Memeriksa heading, daftar, catatan, dan tautan.</span>
              </div>
            </div>
          ) : null}

          {state.status === 'error' ? (
            <div className="import-error" role="alert">
              <AlertTriangle size={20} aria-hidden="true" />
              <div>
                <strong>File belum dapat diimpor</strong>
                <p>{state.error}</p>
              </div>
            </div>
          ) : null}

          {state.status === 'saving' ? (
            <div className="import-reading" role="status" aria-live="polite">
              <LoaderCircle size={22} aria-hidden="true" />
              <div>
                <strong>Menyimpan peta</strong>
                <span>Menunggu konfirmasi server sebelum menutup preview.</span>
              </div>
            </div>
          ) : null}

          {state.status === 'save-error' ? (
            <div className="import-error" role="alert">
              <AlertTriangle size={20} aria-hidden="true" />
              <div>
                <strong>Peta belum tersimpan</strong>
                <p>{state.error} Preview tetap tersedia, jadi Anda dapat mencoba lagi.</p>
              </div>
            </div>
          ) : null}

          {preview ? (
            <>
              <div className="import-summary" aria-label="Ringkasan hasil baca">
                <div><span>Judul peta</span><strong>{preview.document.title}</strong></div>
                <div><span>Node</span><strong>{preview.stats.nodes.toLocaleString('id-ID')}</strong></div>
                <div><span>Kedalaman</span><strong>{preview.stats.maxDepth}</strong></div>
                <div><span>Catatan</span><strong>{preview.stats.notes.toLocaleString('id-ID')}</strong></div>
                <div><span>Tautan</span><strong>{preview.stats.links.toLocaleString('id-ID')}</strong></div>
                <div><span>Format</span><strong>{preview.format === 'markdown' ? 'Markdown' : 'JSON Peta'}</strong></div>
              </div>

              {preview.warnings.length > 0 ? (
                <div className="import-warnings" role="status">
                  <strong>Perlu diperhatikan</strong>
                  <ul>{preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
                </div>
              ) : null}

              <section className="import-outline" aria-labelledby="import-outline-title">
                <div className="import-outline-header">
                  <strong id="import-outline-title">Preview hierarki</strong>
                  <span>Urutan awal</span>
                </div>
                <ol>
                  {outline.map((item) => (
                    <li key={item.id} style={{ paddingInlineStart: `${12 + Math.min(item.depth, 8) * 18}px` }}>
                      <span aria-hidden="true">{item.depth === 0 ? '●' : '└'}</span>
                      <span>{item.label}</span>
                    </li>
                  ))}
                </ol>
                {remainingNodes > 0 ? <p>+ {remainingNodes.toLocaleString('id-ID')} node lain setelah preview ini</p> : null}
              </section>
            </>
          ) : null}
        </div>

        <div className="modal-footer">
          {state.status === 'error' ? (
            <>
              <button className="btn" data-autofocus onClick={onClose}>Tutup</button>
              <button className="btn primary" onClick={onPickAnother}>Pilih file lain</button>
            </>
          ) : state.status === 'save-error' ? (
            <>
              <button className="btn" data-autofocus onClick={onClose}>Batal</button>
              <button className="btn primary" onClick={() => void onConfirm(state.preview)}>Coba simpan lagi</button>
            </>
          ) : state.status === 'ready' ? (
            <>
              <button className="btn" data-autofocus onClick={onClose}>Batal</button>
              <button className="btn primary" onClick={() => void onConfirm(state.preview)}>Impor peta</button>
            </>
          ) : state.status === 'saving' ? (
            <button className="btn primary" disabled>Menyimpan...</button>
          ) : (
            <button className="btn" data-autofocus onClick={onClose}>Batal</button>
          )}
        </div>
      </div>
    </div>
  );
}
