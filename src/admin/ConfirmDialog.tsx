import { useRef } from 'react';
import { useDialog } from '../components/useDialog';

interface ConfirmDialogProps {
  title: string;
  text: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A confirmation before an action that cannot be undone (A11Y-2: never `window.confirm`). Focus starts on Cancel. */
export function ConfirmDialog({ title, text, confirmLabel, cancelLabel, onConfirm, onCancel }: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useDialog(dialogRef, cancelRef, onCancel);
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div className="settings-modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text" ref={dialogRef}>
        <header className="settings-modal-header">
          <h2 id="confirm-title">{title}</h2>
        </header>
        <div className="settings-scroll-region">
          <p id="confirm-text">{text}</p>
          <div className="admin-toolbar">
            <button ref={cancelRef} className="button button-secondary" type="button" onClick={onCancel}>{cancelLabel}</button>
            <button className="button danger" type="button" onClick={onConfirm}>{confirmLabel}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
