'use client';

import { useEffect, useRef } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Styled replacement for window.confirm(). Escape or a backdrop click cancels. */
export default function ConfirmDialog({
  open, title, message, confirmLabel = 'Confirm', destructive = false, busy = false, onConfirm, onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const confirmBg = destructive ? '#DC2626' : '#4893EC';

  return (
    <div
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onCancel(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 200,
        background: 'rgba(0, 0, 0, 0.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        style={{
          boxSizing: 'border-box', width: '100%', maxWidth: '420px',
          background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)', borderRadius: '16px',
          padding: '24px', display: 'flex', flexDirection: 'column', gap: '12px',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.2)',
        }}
      >
        <h2 id="confirm-dialog-title" style={{ margin: 0, fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: '1.125rem', color: 'var(--c-text-1)' }}>
          {title}
        </h2>
        <div style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.875rem', lineHeight: '20px', color: 'var(--c-text-2)' }}>
          {message}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '8px' }}>
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={busy}
            style={{
              height: '40px', padding: '0 16px', borderRadius: '10px',
              background: 'var(--c-bg-card)', border: '1px solid var(--c-border-2)',
              cursor: busy ? 'not-allowed' : 'pointer',
              fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: '0.875rem', color: 'var(--c-text-2)',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            style={{
              height: '40px', padding: '0 16px', borderRadius: '10px', border: 'none',
              background: busy ? '#9CA3AF' : confirmBg,
              cursor: busy ? 'not-allowed' : 'pointer',
              fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: '0.875rem', color: '#FFFFFF',
            }}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
