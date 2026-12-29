import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'info';

export function resolveToastTone(_text: string, requestedTone?: ToastTone): ToastTone {
  return requestedTone ?? 'info';
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: ToastTone;
}

interface ToastContainerProps {
  toasts: ToastMessage[];
}

export function ToastContainer({ toasts }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-container" aria-label="Pemberitahuan">
      {toasts.map((toast) => {
        const Icon = toast.tone === 'error' ? AlertCircle : toast.tone === 'info' ? Info : CheckCircle2;
        return (
          <div
            key={toast.id}
            className={`toast ${toast.tone}`}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
            aria-atomic="true"
          >
            <Icon size={16} aria-hidden="true" />
            <span>{toast.text}</span>
          </div>
        );
      })}
    </div>
  );
}
