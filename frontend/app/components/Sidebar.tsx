'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from '../lib/auth';

interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
}

// Icon components matching Figma spec (18-20px, stroke #4994EC active / #6B7280 inactive)
function DocIcon({ color }: { color: string }) {
  return (
    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke={color} strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M14 2v6h6M16 13H8M16 17H8M10 9H8" />
    </svg>
  );
}
function UploadIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke={color} strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
    </svg>
  );
}
function SettingsIcon({ color }: { color: string }) {
  return (
    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke={color} strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}
function SearchIcon({ color }: { color: string }) {
  return (
    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke={color} strokeWidth={2}>
      <circle cx="11" cy="11" r="7" />
      <path strokeLinecap="round" d="M21 21l-4.35-4.35" />
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="#EF4444" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
    </svg>
  );
}

const navItems: NavItem[] = [
  { label: 'Documents',          href: '/documents', icon: null },
  { label: 'Upload knowledge',   href: '/upload',    icon: null },
  { label: 'Search knowledge',   href: '/search',    icon: null },
  { label: 'Settings',           href: '/settings',  icon: null },
];

export default function Sidebar() {
  const pathname = usePathname();

  const isActive = (href: string) => {
    if (href === '/settings') return pathname.startsWith('/settings');
    return pathname === href;
  };

  const getIcon = (label: string, active: boolean) => {
    const color = active ? '#4994EC' : 'var(--c-text-3)';
    if (label === 'Documents')        return <DocIcon color={color} />;
    if (label === 'Upload knowledge') return <UploadIcon color={color} />;
    if (label === 'Search knowledge') return <SearchIcon color={color} />;
    if (label === 'Settings')         return <SettingsIcon color={color} />;
    return null;
  };

  return (
    /* sidebar: 265×926px, fixed, bg #FFFFFF, border-right #E5E7EB, padding 24px, gap 24px */
    <aside
      style={{
        position: 'fixed',
        left: 0,
        top: '73px',
        width: '265px',
        height: 'calc(100vh - 73px)',
        background: 'var(--c-bg-card)',
        borderRight: '1px solid var(--c-border-1)',
        display: 'flex',
        flexDirection: 'column',
        padding: '24px',
        gap: '24px',
        boxSizing: 'border-box',
        zIndex: 10,
      }}
    >
      {/* Navigation section */}
      <nav style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '8px' }}>
        {/* MAIN MENU label: Inter 600 12px #6B7280 */}
        <span style={{
          fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: '0.75rem',
          lineHeight: '15px', color: 'var(--c-text-3)', marginBottom: '0px',
        }}>
          MAIN MENU
        </span>

        {navItems.map(item => {
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              style={{
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                padding: '12px',
                gap: '12px',
                width: '217px',
                height: '56px',
                background: active ? 'var(--c-active-bg)' : 'transparent',
                borderRadius: '12px',
                textDecoration: 'none',
                boxSizing: 'border-box',
              }}
            >
              {/* Icon circle: 32×32, active bg #DBEAFE, inactive bg #F3F4F6 */}
              <div style={{
                width: '32px', height: '32px',
                background: active ? 'var(--c-active-icon)' : 'var(--c-bg-subtle)',
                borderRadius: '16px',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexShrink: 0,
              }}>
                {getIcon(item.label, active)}
              </div>

              {/* Label: Inter 500 14px, active #4994EC, inactive #374151 */}
              <span style={{
                fontFamily: 'Inter, sans-serif',
                fontWeight: 500,
                fontSize: '0.875rem',
                lineHeight: '17px',
                color: active ? '#4994EC' : 'var(--c-text-2)',
              }}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </nav>

      {/* Spacer — pushes logout to bottom */}
      <div style={{ flex: 1 }} />

      {/* Log out: Inter 500 14px #EF4444 */}
      <button
        onClick={signOut}
        style={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          padding: '12px',
          gap: '12px',
          width: '217px',
          height: '56px',
          background: 'transparent',
          borderRadius: '12px',
          border: 'none',
          cursor: 'pointer',
          boxSizing: 'border-box',
        }}
        onMouseEnter={e => (e.currentTarget.style.background = '#FEF2F2')}
        onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
      >
        {/* Icon: bare (no circle), matching Figma */}
        <div style={{
          width: '32px', height: '32px',
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <LogoutIcon />
        </div>
        <span style={{
          fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.875rem',
          lineHeight: '17px', color: '#EF4444',
        }}>
          Log out
        </span>
      </button>
    </aside>
  );
}
