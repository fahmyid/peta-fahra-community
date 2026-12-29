import { useCallback, useId, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';

interface DialogShellProps {
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  className?: string;
  descriptionId?: string;
  role?: 'dialog' | 'alertdialog';
  busy?: boolean;
  closeLabel?: string;
}

export function DialogShell({
  title,
  children,
  footer,
  onClose,
  className = '',
  descriptionId,
  role = 'dialog',
  busy = false,
  closeLabel = 'Tutup dialog',
}: DialogShellProps) {
  const generatedTitleId = useId();
  const closeIfIdle = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(closeIfIdle);

  return (
    <div className="modal-backdrop" onMouseDown={closeIfIdle}>
      <div
        ref={dialogRef}
        className={`modal-card ${className}`.trim()}
        role={role}
        aria-modal="true"
        aria-labelledby={generatedTitleId}
        aria-describedby={descriptionId}
        aria-busy={busy || undefined}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h3 id={generatedTitleId}>{title}</h3>
          <button
            type="button"
            className="icon-btn"
            disabled={busy}
            onClick={closeIfIdle}
            aria-label={closeLabel}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {children}
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}
