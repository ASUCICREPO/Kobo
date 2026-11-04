'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const items = [
  { label: 'Edit Profile', href: '/settings/profile',     external: false },
  { label: 'Appearance',   href: '/settings/appearance',  external: false },
  { label: 'Help',         href: '#',                     external: true  },
  { label: 'About us',     href: '#',                     external: true  },
];

function ExternalIcon() {
  return (
    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="var(--c-text-muted)" strokeWidth={1.5} style={{ flexShrink: 0 }}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
    </svg>
  );
}

export default function SettingsNav() {
  const pathname = usePathname();

  return (
    /* settings-subnav: 240×254px, padding 16px, gap 8px, bg #FFFFFF, border #E5E7EB, radius 16px */
    <div style={{
      boxSizing: 'border-box',
      width: '240px',
      flexShrink: 0,
      display: 'flex', flexDirection: 'column',
      alignItems: 'flex-start',
      padding: '16px', gap: '8px',
      background: 'var(--c-bg-card)',
      border: '1px solid var(--c-border-1)',
      borderRadius: '16px',
    }}>
      {items.map(item => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.label}
            href={item.href}
            style={{
              boxSizing: 'border-box',
              display: 'flex', flexDirection: 'row',
              alignItems: 'center', justifyContent: 'space-between',
              padding: '16px', gap: '12px',
              width: '208px', minHeight: '49px',
              background: active ? 'var(--c-active-bg)' : 'transparent',
              borderRadius: '10px',
              textDecoration: 'none',
            }}
          >
            <span style={{
              fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.875rem',
              lineHeight: '17px',
              color: active ? 'var(--c-active-text)' : 'var(--c-text-2)',
              flex: 1,
            }}>
              {item.label}
            </span>
            {item.external && <ExternalIcon />}
          </Link>
        );
      })}
    </div>
  );
}
