import type { ReactNode } from 'react';
import { DialogShell } from './DialogShell';

interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  busyLabel?: string;
  busy?: boolean;
  error?: string | null;
  children?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({ title, description, confirmLabel, busyLabel = 'Memproses…', busy = false, error, children, onConfirm, onClose }: ConfirmDialogProps) {
  return (
    <DialogShell
      title={title}
      className="confirm-dialog"
      role="alertdialog"
      descriptionId="confirm-description"
      busy={busy}
      closeLabel="Tutup konfirmasi"
      onClose={onClose}
      footer={(
        <>
          <button className="btn" data-autofocus disabled={busy} onClick={onClose}>Batal</button>
          <button className="btn danger-btn" disabled={busy} onClick={onConfirm}>
            {busy ? busyLabel : error ? 'Coba Lagi' : confirmLabel}
          </button>
        </>
      )}
    >
      <div className="modal-body">
        <p id="confirm-description">{description}</p>
        {children}
        {error ? <p className="dialog-error" role="alert">{error}</p> : null}
      </div>
    </DialogShell>
  );
}
