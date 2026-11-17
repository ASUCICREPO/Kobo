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

      {/* Right side: user info */}
      <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '16px' }}>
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
