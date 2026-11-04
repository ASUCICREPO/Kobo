'use client';

import Image from 'next/image';
import { useUser } from '../context/UserContext';

export default function Header() {
  const { displayName, email } = useUser();

  return (
    /* top-nav: 1440×72px, bg #FFFFFF, shadow */
    <header
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        height: '72px',
        background: 'var(--c-bg-card)',
        boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.05)',
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '0 32px',
        zIndex: 20,
        boxSizing: 'border-box',
      }}
    >
      {/* Logo: 196×28px */}
      <Image
        src="/kobo-logo.png"
        alt="KoboToolbox"
        width={196}
        height={28}
        priority
        style={{ width: '196px', height: '28px' }}
      />

      {/* Right side: search + bell + user info */}
      <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '16px' }}>
        {/* Search button: 40×40 circle bg #F3F4F6 */}
        <button
          style={{
            width: '40px', height: '40px',
            background: 'var(--c-bg-subtle)', borderRadius: '20px',
            border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
          aria-label="Search"
        >
          <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="#6B7280" strokeWidth={2}>
            <circle cx="11" cy="11" r="7" />
            <path strokeLinecap="round" d="M21 21l-4.35-4.35" />
          </svg>
        </button>

        {/* Bell button: 40×40 circle bg #F3F4F6 */}
        <button
          style={{
            width: '40px', height: '40px',
            background: 'var(--c-bg-subtle)', borderRadius: '20px',
            border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
          aria-label="Notifications"
        >
          <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="#6B7280" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6 6 0 00-9.33-5.002A6 6 0 006 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
          </svg>
        </button>

        {/* User info: name + email, gap 2px */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px' }}>
          <span style={{
            fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: '0.875rem',
            lineHeight: '17px', color: 'var(--c-text-1)', whiteSpace: 'nowrap',
          }}>
            {displayName || 'Admin User'}
          </span>
          <span style={{
            fontFamily: 'Inter, sans-serif', fontWeight: 400, fontSize: '0.875rem',
            lineHeight: '20px', color: 'var(--c-text-3)', whiteSpace: 'nowrap',
          }}>
            {email || 'Administrator'}
          </span>
        </div>
      </div>
    </header>
  );
}
