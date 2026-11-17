'use client';

import { useState, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { forgotPassword } from '../lib/auth';

/* ── Shared card style (matches verify.png Figma) ── */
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

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [email, setEmail]     = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await forgotPassword(email.trim());
    } catch {
      // Swallow all errors — with PREVENT_USER_EXISTENCE_ERRORS enabled on the
      // Cognito client, Cognito returns a generic success for unknown emails too.
      // We navigate forward regardless so we never reveal whether the email exists.
    }
    // Always navigate to verify — if the email isn't registered, no code arrives
    // but the user cannot tell from the UI (prevents user enumeration).
    router.push(`/verify?email=${encodeURIComponent(email.trim())}&mode=reset`);
    setLoading(false);
  };

  return (
    <div style={{
      minHeight: '100vh', background: 'var(--c-bg-page)',
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      gap: '25px',
    }}>
      {/* Logo */}
      <Image src="/kobo-logo.png" alt="KoboToolbox" width={251} height={36} priority />

      {/* Card */}
      <div style={CARD}>
        {/* Header */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <h1 style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '24px', lineHeight: '36px', color: 'var(--c-text-1)', margin: 0 }}>
            Forgot password?
          </h1>
          <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '15px', lineHeight: '24px', color: 'var(--c-text-3)', margin: 0 }}>
            Enter your email address to receive a verification code.
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {error && (
            <div style={{
              padding: '12px 14px', borderRadius: '10px',
              background: 'var(--c-status-red-bg)', border: '1px solid #FECACA',
              fontFamily: 'Inter', fontSize: '14px', color: 'var(--c-status-red)',
            }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label htmlFor="forgot-email" style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '14px', lineHeight: '24px', color: 'var(--c-text-1)' }}>
              Email address
            </label>
            <input
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="Enter your email address"
              style={INPUT}
              onFocus={e => (e.currentTarget.style.borderColor = '#4893EC')}
              onBlur={e => (e.currentTarget.style.borderColor = 'var(--c-border-2)')}
            />
          </div>

          <button
            type="submit"
            disabled={loading || !email.trim()}
            style={{
              width: '100%', height: '50px',
              background: loading || !email.trim() ? '#A5C8F5' : '#4893EC',
              border: 'none', borderRadius: '10px',
              fontFamily: 'Inter', fontWeight: 600, fontSize: '16px', lineHeight: '24px',
              color: '#FFFFFF',
              cursor: loading || !email.trim() ? 'not-allowed' : 'pointer',
            }}
          >
            {loading ? 'Sending…' : 'Send verification code'}
          </button>
        </form>

        {/* Footer */}
        <div style={{ textAlign: 'center' }}>
          <Link href="/login" style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '14px', lineHeight: '24px', color: '#2563EB', textDecoration: 'none' }}>
            Back to login
          </Link>
        </div>
      </div>
    </div>
  );
}
