'use client';

import { useAppearance } from '../../../context/AppearanceContext';
import SettingsNav from '../SettingsNav';

/* ── Theme preview thumbnails ── */
function LightThumbNail() {
  return (
    <div style={{ width: '108px', height: '73px', background: '#F5F5F5', display: 'flex', overflow: 'hidden' }}>
      <div style={{ width: '22px', background: '#E8E8EA', flexShrink: 0 }} />
      <div style={{ flex: 1, padding: '5px 5px 5px 7px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
        <div style={{ height: '4px', background: '#D0D0D0', width: '55%', borderRadius: 2 }} />
        <div style={{ height: '3px', background: '#D0D0D0', width: '80%', borderRadius: 2 }} />
        <div style={{ height: '3px', background: '#D0D0D0', width: '68%', borderRadius: 2 }} />
        <div style={{ height: '11px', background: 'var(--c-bg-card)', borderRadius: 2, marginTop: 3 }} />
        <div style={{ height: '11px', background: 'var(--c-bg-card)', borderRadius: 2 }} />
      </div>
      <div style={{ position: 'absolute', left: 0, top: 0, width: '25%', height: '100%', background: '#3B82F6', opacity: 0.15 }} />
    </div>
  );
}

function DarkThumbNail() {
  return (
    <div style={{ width: '108px', height: '73px', background: '#1F2028', display: 'flex', overflow: 'hidden' }}>
      <div style={{ width: '22px', background: '#16171E', flexShrink: 0 }} />
      <div style={{ flex: 1, padding: '5px 5px 5px 7px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
        <div style={{ height: '4px', background: '#3A3B44', width: '55%', borderRadius: 2 }} />
        <div style={{ height: '3px', background: '#3A3B44', width: '80%', borderRadius: 2 }} />
        <div style={{ height: '3px', background: '#3A3B44', width: '68%', borderRadius: 2 }} />
        <div style={{ height: '11px', background: '#2A2B34', borderRadius: 2, marginTop: 3 }} />
        <div style={{ height: '11px', background: '#2A2B34', borderRadius: 2 }} />
      </div>
    </div>
  );
}

/* ── Setting row ── */
function SettingRow({
  label, desc, last = false, children,
}: {
  label: string; desc: string; last?: boolean; children: React.ReactNode;
}) {
  return (
    <div style={{
      boxSizing: 'border-box',
      display: 'flex', flexDirection: 'row',
      justifyContent: 'space-between', alignItems: 'flex-start',
      padding: '20px 0px', gap: '32px',
      borderBottom: last ? 'none' : '1px solid #F3F4F6',
    }}>
      {/* Description */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', maxWidth: '320px', flexShrink: 0 }}>
        <span style={{ fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.875rem', lineHeight: '20px', color: 'var(--c-text-heading)' }}>
          {label}
        </span>
        <span style={{ fontFamily: 'Inter, sans-serif', fontWeight: 400, fontSize: '0.875rem', lineHeight: '20px', color: 'var(--c-text-muted)' }}>
          {desc}
        </span>
      </div>
      {/* Controls */}
      {children}
    </div>
  );
}

export default function AppearancePage() {
  const { theme, textSize, setTheme, setTextSize } = useAppearance();

  return (
    /* main-content: padding 32px, gap 24px */
    <div style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* page-header */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <h1 style={{ fontFamily: 'Inter', fontWeight: 700, fontSize: '1.5rem', lineHeight: '29px', color: 'var(--c-text-1)', margin: 0 }}>
          Settings
        </h1>
        <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.9375rem', lineHeight: '18px', color: 'var(--c-text-3)', margin: 0 }}>
          Manage your workspace appearance, language, and accessibility preferences.
        </p>
      </div>

      {/* settings-content: subnav + card, flex row, gap 24px */}
      <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'flex-start', gap: '24px' }}>
        <SettingsNav />

        {/* Appearance card: flex 1, padding 24px, bg #FFFFFF, border #E5E7EB, radius 16px */}
        <div style={{
          flex: 1,
          boxSizing: 'border-box',
          display: 'flex', flexDirection: 'column',
          padding: '24px', gap: '0px',
          background: 'var(--c-bg-card)',
          border: '1px solid var(--c-border-1)',
          borderRadius: '16px',
        }}>
          {/* Inner container: 0 32px horizontal padding */}
          <div style={{ padding: '0px 32px' }}>

            {/* Card header */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', paddingBottom: '20px' }}>
              <h2 style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '1.125rem', lineHeight: '24px', color: 'var(--c-text-heading)', margin: 0 }}>
                Appearance
              </h2>
              <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.875rem', lineHeight: '20px', color: 'var(--c-text-sub)', margin: 0 }}>
                Customize your workspace theme and text size.
              </p>
            </div>

            {/* ── Interface theme row ── */}
            <SettingRow label="Interface theme" desc="Select or customize your UI theme.">
              <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'flex-start', gap: '12px' }}>
                {(['light', 'dark'] as const).map(t => {
                  const active = theme === t;
                  return (
                    <button
                      key={t}
                      onClick={() => setTheme(t)}
                      style={{
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px',
                        background: 'none', border: 'none', cursor: 'pointer', padding: 0,
                      }}
                    >
                      {/* Thumbnail container: 112×77px, border on selected */}
                      <div style={{
                        width: '112px', height: '77px',
                        border: `2px solid ${active ? 'var(--c-active-text)' : 'var(--c-border-1)'}`,
                        borderRadius: '10px',
                        overflow: 'hidden',
                        position: 'relative',
                      }}>
                        {t === 'light' ? <LightThumbNail /> : <DarkThumbNail />}
                      </div>
                      {/* Radio + label */}
                      <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '4px' }}>
                        <div style={{
                          width: '14px', height: '14px', borderRadius: '50%',
                          border: `2px solid ${active ? '#2B7FFF' : '#D1D5DC'}`,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          background: 'var(--c-bg-card)',
                        }}>
                          {active && (
                            <div style={{ width: '6px', height: '6px', background: '#2B7FFF', borderRadius: '50%' }} />
                          )}
                        </div>
                        <span style={{
                          fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.75rem',
                          lineHeight: '16px', color: 'var(--c-text-sub)', textTransform: 'capitalize',
                        }}>
                          {t}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </SettingRow>

            {/* ── Text size row ── */}
            <SettingRow label="Text size" desc="Adjust the size of text across the interface." last>
              <div style={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
                {([
                  { size: 'small'  as const, label: 'Small',  aaFs: '0.75rem'  },
                  { size: 'medium' as const, label: 'Medium', aaFs: '0.875rem' },
                  { size: 'large'  as const, label: 'Large',  aaFs: '1rem'     },
                ]).map(({ size, label, aaFs }) => {
                  const active = textSize === size;
                  return (
                    <button
                      key={size}
                      onClick={() => setTextSize(size)}
                      style={{
                        boxSizing: 'border-box',
                        display: 'flex', flexDirection: 'column',
                        justifyContent: 'center', alignItems: 'center',
                        gap: '4px',
                        width: '80px', height: '64px',
                        background: active ? 'var(--c-active-bg)' : 'var(--c-bg-card)',
                        border: `2px solid ${active ? 'var(--c-active-text)' : 'var(--c-border-1)'}`,
                        borderRadius: '14px',
                        cursor: 'pointer', padding: 0,
                      }}
                    >
                      <span style={{
                        fontFamily: 'Inter, sans-serif', fontWeight: 600,
                        fontSize: aaFs,
                        color: active ? 'var(--c-active-text)' : 'var(--c-text-sub)',
                      }}>Aa</span>
                      <span style={{
                        fontFamily: 'Inter, sans-serif', fontWeight: 500,
                        fontSize: '0.625rem', lineHeight: '15px',
                        color: active ? 'var(--c-active-text)' : 'var(--c-text-muted)',
                      }}>{label}</span>
                    </button>
                  );
                })}
              </div>
            </SettingRow>
          </div>
        </div>
      </div>
    </div>
  );
}
