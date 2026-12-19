import React, { useEffect, useRef } from 'react';
import { PhoneCall } from 'lucide-react';

export default function TestCallDialog({ maskedNumber, busy, errorText, onCancel, onConfirm }) {
  const cancelRef = useRef(null);
  const confirmRef = useRef(null);
  const busyRef = useRef(busy);
  const onCancelRef = useRef(onCancel);

  useEffect(() => {
    busyRef.current = busy;
    onCancelRef.current = onCancel;
  }, [busy, onCancel]);

  useEffect(() => {
    // Start on the safe choice: this dialog leads to a real phone call.
    cancelRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busyRef.current) {
        e.preventDefault();
        onCancelRef.current();
        return;
      }
      if (e.key === 'Tab') {
        const items = [cancelRef.current, confirmRef.current].filter((el) => el && !el.disabled);
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="scrim">
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="test-call-title"
        aria-describedby="test-call-desc"
      >
        <span className="sheet-handle" aria-hidden="true" />
        <span className="dialog-icon" aria-hidden="true">
          <PhoneCall size={28} />
        </span>
        <h2 id="test-call-title">Place a real test call?</h2>
        <p id="test-call-desc">
          This will call <strong>{maskedNumber}</strong> from this phone, using your SIM. They will get a real
          call, and normal call charges may apply.
        </p>
        {errorText && (
          <p className="notice danger" role="alert">
            <span>{errorText}</span>
          </p>
        )}
        <div className="dialog-actions">
          <button ref={cancelRef} type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button ref={confirmRef} type="button" className="btn btn-danger" disabled={busy} onClick={onConfirm}>
            {busy ? 'Calling\u2026' : 'Place test call'}
          </button>
        </div>
      </div>
    </div>
  );
}
