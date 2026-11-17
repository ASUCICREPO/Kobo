'use client';

import { useState, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { EyeIcon, EyeSlashIcon } from '../components/icons';
import { signIn } from '../lib/auth';
import { useUser } from '../context/UserContext';

export default function LoginPage() {
  const router = useRouter();
  const { refreshUser } = useUser();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await signIn(email, password);
      refreshUser(); // header reads the user from context, which survives navigation
      router.push('/documents');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed. Check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    /* Page: 1440×999 bg #F7F7F7 */
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--c-bg-page)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {/* Frame 14: 446px wide, col flex, gap 25px — logo + heading section + card */}
      <div
        style={{
          width: '446px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '25px',
        }}
      >
        {/* Image 1: logo 251×36px */}
        <Image
          src="/kobo-logo.png"
          alt="KoboToolbox"
          width={251}
          height={36}
          priority
          style={{ width: '251px', height: '36px', display: 'block' }}
        />

        {/* Group 13 / Frame 9: heading + card, 446px wide */}
        <div style={{ width: '446px' }}>

          {/* Heading section — OUTSIDE the card, gap: 6px between title and subtitle */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: '6px',
              marginBottom: '32px',
            }}
          >
            {/* "Login" — Inter 600, 24px, #18181B, centered */}
            <h1
              style={{
                width: '446px',
                fontFamily: 'Inter, sans-serif',
                fontWeight: 600,
                fontSize: '24px',
                lineHeight: '36px',
                letterSpacing: '0.0703125px',
                color: 'var(--c-text-1)',
                textAlign: 'center',
                margin: 0,
              }}
            >
              Login
            </h1>
            {/* Subtitle — Inter 400, 16px, #52525C, centered */}
            <p
              style={{
                width: '446px',
                fontFamily: 'Inter, sans-serif',
                fontWeight: 400,
                fontSize: '16px',
                lineHeight: '24px',
                letterSpacing: '-0.3125px',
                color: 'var(--c-text-3)',
                textAlign: 'center',
                margin: 0,
              }}
            >
              Enter your details to get started.
            </p>
          </div>

          {/* White card — 446×372px, border #E4E4E7, radius 10px */}
          <div
            style={{
              width: '446px',
              background: 'var(--c-bg-card)',
              border: '1px solid var(--c-border-1)',
              borderRadius: '10px',
              boxSizing: 'border-box',
              paddingTop: '32px',
              paddingBottom: '32px',
            }}
          >
            {/* Error message */}
            {error && (
              <div
                style={{
                  margin: '0 33px 16px',
                  padding: '10px 14px',
                  background: 'var(--c-status-red-bg)',
                  border: '1px solid #fecaca',
                  borderRadius: '8px',
                  fontFamily: 'Inter, sans-serif',
                  fontSize: '14px',
                  lineHeight: '20px',
                  color: 'var(--c-status-red)',
                }}
              >
                {error}
              </div>
            )}

            {/* Frame 16: form fields — left 33px, col flex, gap 20px */}
            <form
              onSubmit={handleSubmit}
              style={{ display: 'flex', flexDirection: 'column', padding: '0 33px', gap: '20px' }}
            >
              {/* Email group — col flex, gap 8px */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {/* Label */}
                <label htmlFor="login-email"
                  style={{
                    fontFamily: 'Inter, sans-serif',
                    fontWeight: 500,
                    fontSize: '14px',
                    lineHeight: '24px',
                    letterSpacing: '-0.3125px',
                    color: 'var(--c-text-1)',
                  }}
                >
                  Email <span style={{ color: '#EF4444' }}>*</span>
                </label>
                {/* Email input: 382×50px, padding 12 16 12 40 */}
                <div style={{ position: 'relative', width: '380px', height: '50px' }}>
                  {/* Mail icon 20×20 at left:12, top:15 */}
                  <svg
                    style={{ position: 'absolute', left: 12, top: 15, width: 20, height: 20, pointerEvents: 'none' }}
                    fill="none" viewBox="0 0 24 24" stroke="#9F9FA9" strokeWidth={1.667}
                  >
                    <rect x="2" y="4" width="20" height="16" rx="2" stroke="#9F9FA9" strokeWidth="1.667" />
                    <path d="M2 7l10 7 10-7" stroke="#9F9FA9" strokeWidth="1.667" />
                  </svg>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="Username@gmail.com"
                    style={{
                      width: '380px',
                      height: '50px',
                      boxSizing: 'border-box',
                      padding: '12px 16px 12px 40px',
                      background: 'var(--c-bg-card)',
                      border: '1px solid var(--c-border-2)',
                      borderRadius: '10px',
                      fontFamily: 'Inter, sans-serif',
                      fontWeight: 400,
                      fontSize: '16px',
                      lineHeight: '19px',
                      letterSpacing: '-0.3125px',
                      color: 'var(--c-text-1)',
                      outline: 'none',
                    }}
                    onFocus={e => { e.target.style.borderColor = '#4893EC'; e.target.style.boxShadow = '0 0 0 2px rgba(72,147,236,0.15)'; }}
                    onBlur={e => { e.target.style.borderColor = 'var(--c-border-2)'; e.target.style.boxShadow = 'none'; }}
                  />
                </div>
              </div>

              {/* Password group — col flex, gap 8px */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {/* Label */}
                <label htmlFor="login-password"
                  style={{
                    fontFamily: 'Inter, sans-serif',
                    fontWeight: 500,
                    fontSize: '14px',
                    lineHeight: '24px',
                    letterSpacing: '-0.3125px',
                    color: 'var(--c-text-1)',
                  }}
                >
                  Password <span style={{ color: '#EF4444' }}>*</span>
                </label>
                {/* Password input: 382×50px */}
                <div style={{ position: 'relative', width: '380px', height: '50px' }}>
                  {/* Lock icon 20×20 at left:12, top:15 */}
                  <svg
                    style={{ position: 'absolute', left: 12, top: 15, width: 20, height: 20, pointerEvents: 'none' }}
                    fill="none" viewBox="0 0 24 24" stroke="#9F9FA9" strokeWidth={1.667}
                  >
                    <path d="M7 11V7a5 5 0 0110 0v4" stroke="#9F9FA9" strokeWidth="1.667" strokeLinecap="round" />
                    <rect x="3" y="11" width="18" height="11" rx="2" stroke="#9F9FA9" strokeWidth="1.667" />
                  </svg>
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    style={{
                      width: '380px',
                      height: '50px',
                      boxSizing: 'border-box',
                      padding: '12px 40px 12px 40px',
                      background: 'var(--c-bg-card)',
                      border: '1px solid var(--c-border-2)',
                      borderRadius: '10px',
                      fontFamily: 'Inter, sans-serif',
                      fontWeight: 400,
                      fontSize: '16px',
                      lineHeight: '19px',
                      letterSpacing: '-0.3125px',
                      color: 'var(--c-text-1)',
                      outline: 'none',
                    }}
                    onFocus={e => { e.target.style.borderColor = '#4893EC'; e.target.style.boxShadow = '0 0 0 2px rgba(72,147,236,0.15)'; }}
                    onBlur={e => { e.target.style.borderColor = 'var(--c-border-2)'; e.target.style.boxShadow = 'none'; }}
                  />
                  {/* Eye toggle — mdi-light:eye 24×24 */}
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    style={{
                      position: 'absolute',
                      right: 10,
                      top: 13,
                      width: 24,
                      height: 24,
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: 0,
                      color: '#9F9FA9',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword
                      ? <EyeSlashIcon className="w-5 h-5" />
                      : <EyeIcon className="w-5 h-5" />}
                  </button>
                </div>

                {/* Forgot password? — Inter 400 14px #2563EB */}
                <Link
                  href="/forgot-password"
                  style={{
                    fontFamily: 'Inter, sans-serif',
                    fontWeight: 400,
                    fontSize: '14px',
                    lineHeight: '24px',
                    letterSpacing: '-0.3125px',
                    color: '#2563EB',
                    textDecoration: 'none',
                    width: '114px',
                  }}
                >
                  Forgot password?
                </Link>
              </div>

              {/* Login button — 380×48px, #4893EC, radius 10px, Inter 500 16px */}
              <button
                type="submit"
                disabled={loading}
                style={{
                  width: '380px',
                  height: '48px',
                  background: loading ? '#a0c4f1' : '#4893EC',
                  borderRadius: '10px',
                  border: 'none',
                  cursor: loading ? 'not-allowed' : 'pointer',
                  fontFamily: 'Inter, sans-serif',
                  fontWeight: 500,
                  fontSize: '16px',
                  lineHeight: '24px',
                  letterSpacing: '-0.3125px',
                  color: '#FFFFFF',
                  textAlign: 'center',
                  transition: 'background 0.15s',
                  marginTop: '4px',
                }}
                onMouseEnter={e => { if (!loading) (e.currentTarget).style.background = '#3a82d4'; }}
                onMouseLeave={e => { if (!loading) (e.currentTarget).style.background = '#4893EC'; }}
              >
                {loading ? 'Signing in...' : 'Login'}
              </button>
            </form>
          </div>

        </div>
      </div>
    </div>
  );
}
