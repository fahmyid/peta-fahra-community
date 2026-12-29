import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import type { MapDocument } from '@peta/document-schema';

export interface LocalPersistenceProps {
  localPersistenceError?: string | null;
  onRetryLocalPersistence?: () => void;
  onDownloadDraft?: (document?: MapDocument) => void;
}

export function LocalPersistenceNotice({ localPersistenceError, onRetryLocalPersistence, onDownloadDraft }: LocalPersistenceProps) {
  if (!localPersistenceError) return null;
  return (
    <section className="local-persistence-notice" role="alert" aria-label="Penyimpanan perangkat gagal">
      <AlertTriangle size={20} aria-hidden="true" />
      <div className="local-persistence-copy"><strong>Penyimpanan perangkat gagal</strong><p>{localPersistenceError}</p></div>
      <div className="local-persistence-actions">
        {onRetryLocalPersistence && <button type="button" className="btn" onClick={onRetryLocalPersistence}><RefreshCw size={16} aria-hidden="true" />Coba simpan lagi</button>}
        {onDownloadDraft && <button type="button" className="btn" onClick={() => onDownloadDraft()}><Download size={16} aria-hidden="true" />Unduh draft</button>}
      </div>
    </section>
  );
}
