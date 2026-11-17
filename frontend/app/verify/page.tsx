'use client';

import { useState, useRef, KeyboardEvent, ClipboardEvent, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { confirmForgotPassword, forgotPassword } from '../lib/auth';

/* ── Card style matching verify.png Figma ── */
const CARD: React.CSSProperties = {
  boxSizing: 'border-box',
  width: '446px',
  background: 'var(--c-bg-card)',
  border: '1px solid var(--c-border-2)',
  borderRadius: '16px',
  padding: '32px',
  display: 'flex',
  flexDirection: 'column',
  gap: '24px',
};

const INPUT: React.CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  height: '48px',
  padding: '0 14px',
  border: '1px solid var(--c-border-2)',
  borderRadius: '10px',
  fontFamily: 'Inter, sans-serif',
  fontWeight: 400,
  fontSize: '15px',
  lineHeight: '24px',
  color: 'var(--c-text-1)',
  background: 'var(--c-bg-alt)',
  outline: 'none',
};

/* ── OTP box component ── */
function OtpBoxes({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const handleKeyDown = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (value[i]) {
        const next = [...value];
        next[i] = '';
        onChange(next);
      } else if (i > 0) {
        refs.current[i - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && i > 0) {
      refs.current[i - 1]?.focus();
    } else if (e.key === 'ArrowRight' && i < 5) {
      refs.current[i + 1]?.focus();
    }
  };

  const handleChange = (i: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const char = e.target.value.replace(/\D/g, '').slice(-1);
    const next = [...value];
    next[i] = char;
    onChange(next);
    if (char && i < 5) refs.current[i + 1]?.focus();
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const digits = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!digits) return;
    const next = Array(6).fill('');
    digits.split('').forEach((d, idx) => { next[idx] = d; });
    onChange(next);
    const lastFilled = Math.min(digits.length, 5);
    refs.current[lastFilled]?.focus();
  };

  return (
    /* Code boxes: 56×56px each, 9px gap, border #D4D4D8, radius 10px */
    <div role="group" aria-labelledby="otp-label" style={{ display: 'flex', flexDirection: 'row', gap: '9px' }}>
      {value.map((digit, i) => (
        <input
          key={i}
          ref={el => { refs.current[i] = el; }}
          type="text"
          inputMode="numeric"
          aria-label={`Digit ${i + 1}`}
          maxLength={1}
          value={digit}
          onChange={handleChange(i)}
          onKeyDown={handleKeyDown(i)}
          onPaste={handlePaste}
          style={{
            boxSizing: 'border-box',
            width: '56px', height: '56px',
            border: `1px solid ${digit ? '#4893EC' : 'var(--c-border-2)'}`,
            borderRadius: '10px',
            background: 'var(--c-bg-card)',
            fontFamily: 'Inter, sans-serif', fontWeight: 600,
            fontSize: '24px', lineHeight: '32px',
            color: 'var(--c-text-1)',
            textAlign: 'center',
            outline: 'none',
          }}
          onFocus={e => (e.currentTarget.style.borderColor = '#4893EC')}
          onBlur={e => (e.currentTarget.style.borderColor = digit ? '#4893EC' : 'var(--c-border-2)')}
        />
      ))}
    </div>
  );
}

/* ── Page ── */
function VerifyForm() {
  const router       = useRouter();
  const params       = useSearchParams();
  const email        = params.get('email') ?? '';
  const isReset      = params.get('mode') === 'reset';

  const [code, setCode]           = useState(Array(6).fill(''));
  const [newPassword, setNewPw]   = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [loading, setLoading]     = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError]         = useState('');
  const [success, setSuccess]     = useState(false);

  const codeStr   = code.join('');
  const codeReady = codeStr.length === 6;
  const canSubmit = isReset
    ? codeReady && newPassword.length >= 8 && newPassword === confirmPw
    : codeReady;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setError('');
    setLoading(true);
    try {
      if (isReset) {
        await confirmForgotPassword(email, codeStr, newPassword);
        setSuccess(true);
        setTimeout(() => router.push('/login'), 2000);
      } else {
        // Future: handle signup email verification here
        router.push('/documents');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (!email || resending) return;
    setResending(true);
    setError('');
    try {
      await forgotPassword(email);
      setCode(Array(6).fill(''));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resend code');
    } finally {
      setResending(false);
    }
  };

  /* Success state */
  if (success) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--c-bg-page)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '25px' }}>
        <Image src="/kobo-logo.png" alt="KoboToolbox" width={251} height={36} priority />
        <div style={{ ...CARD, alignItems: 'center', textAlign: 'center' }}>
          <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: 'var(--c-status-green-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="28" height="28" fill="none" viewBox="0 0 24 24" stroke="var(--c-status-green)" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <h1 style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '24px', lineHeight: '36px', color: 'var(--c-text-1)', margin: 0 }}>
              Password reset
            </h1>
            <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '15px', lineHeight: '24px', color: 'var(--c-text-3)', margin: 0 }}>
              Your password has been reset. Redirecting to login…
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{
      minHeight: '100vh', background: 'var(--c-bg-page)',
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      gap: '25px',
    }}>
      {/* Logo: 251×36px */}
      <Image src="/kobo-logo.png" alt="KoboToolbox" width={251} height={36} priority />

      {/* Verification code card: 446×auto, padding 32px, gap 24px */}
      <div style={CARD}>

        {/* Header */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <h1 style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '24px', lineHeight: '36px', color: 'var(--c-text-1)', margin: 0 }}>
            {isReset ? 'Reset your password' : 'Verify your email'}
          </h1>
          <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '15px', lineHeight: '24px', color: 'var(--c-text-3)', margin: 0 }}>
            Enter the 6-digit code sent to your email.
          </p>
        </div>

        {/* Error */}
        {error && (
          <div style={{
            padding: '12px 14px', borderRadius: '10px',
            background: 'var(--c-status-red-bg)', border: '1px solid #FECACA',
            fontFamily: 'Inter', fontSize: '14px', color: 'var(--c-status-red)',
          }}>
            {error}
          </div>
        )}

        {/* Code entry */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <span id="otp-label" style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '14px', lineHeight: '24px', color: 'var(--c-text-1)' }}>
            Verification code
          </span>
          <OtpBoxes value={code} onChange={setCode} />
        </div>

        {/* New password fields — only shown in reset mode */}
        {isReset && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label htmlFor="verify-new-password" style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '14px', lineHeight: '24px', color: 'var(--c-text-1)' }}>
                New password
              </label>
              <input
                id="verify-new-password"
                type="password"
                value={newPassword}
                onChange={e => setNewPw(e.target.value)}
                placeholder="At least 8 characters"
                style={INPUT}
                onFocus={e => (e.currentTarget.style.borderColor = '#4893EC')}
                onBlur={e => (e.currentTarget.style.borderColor = 'var(--c-border-2)')}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label htmlFor="verify-confirm-password" style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '14px', lineHeight: '24px', color: 'var(--c-text-1)' }}>
                Confirm new password
              </label>
              <input
                id="verify-confirm-password"
                type="password"
                value={confirmPw}
                onChange={e => setConfirmPw(e.target.value)}
                placeholder="Re-enter your new password"
                style={{
                  ...INPUT,
                  borderColor: confirmPw && confirmPw !== newPassword ? '#DC2626' : 'var(--c-border-2)',
                }}
                onFocus={e => (e.currentTarget.style.borderColor = confirmPw !== newPassword ? '#DC2626' : '#4893EC')}
                onBlur={e => (e.currentTarget.style.borderColor = confirmPw && confirmPw !== newPassword ? '#DC2626' : 'var(--c-border-2)')}
              />
              {confirmPw && confirmPw !== newPassword && (
                <span style={{ fontFamily: 'Inter', fontSize: '13px', color: 'var(--c-status-red)' }}>
                  Passwords do not match
                </span>
              )}
            </div>
          </div>
        )}

        {/* Actions: verify button + resend + back to login */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Verify / Reset button: 382×50px, bg #4893EC, radius 10px */}
          <button
            onClick={handleSubmit}
            disabled={!canSubmit || loading}
            style={{
              width: '100%', height: '50px',
              background: !canSubmit || loading ? '#A5C8F5' : '#4893EC',
              border: 'none', borderRadius: '10px',
              fontFamily: 'Inter', fontWeight: 600, fontSize: '16px', lineHeight: '24px',
              color: '#FFFFFF',
              cursor: !canSubmit || loading ? 'not-allowed' : 'pointer',
            }}
          >
            {loading ? 'Please wait…' : isReset ? 'Reset password' : 'Verify code'}
          </button>

          {/* Resend code: Inter 500 14px #2563EB, centered */}
          <div style={{ textAlign: 'center' }}>
            <button
              onClick={handleResend}
              disabled={resending}
              style={{
                background: 'none', border: 'none', cursor: resending ? 'default' : 'pointer',
                fontFamily: 'Inter', fontWeight: 500, fontSize: '14px', lineHeight: '24px',
                color: '#2563EB', textDecoration: resending ? 'none' : 'underline',
                opacity: resending ? 0.6 : 1,
              }}
            >
              {resending ? 'Sending…' : "Didn't receive a code? Resend code"}
            </button>
          </div>

          {/* Back to login: Inter 500 14px #2563EB, centered */}
          <div style={{ textAlign: 'center' }}>
            <Link href="/login" style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '14px', lineHeight: '24px', color: '#2563EB', textDecoration: 'none' }}>
              Back to login
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

/* useSearchParams() must sit under a Suspense boundary for static prerendering. */
export default function VerifyPage() {
  return (
    <Suspense fallback={null}>
      <VerifyForm />
    </Suspense>
  );
}
