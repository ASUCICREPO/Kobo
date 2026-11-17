'use client';

import { useState, useEffect, useCallback } from 'react';
import SettingsNav from '../SettingsNav';
import { apiRequest } from '../../../lib/apiClient';
import { ENDPOINTS } from '../../../config/api';
import { useUser } from '../../../context/UserContext';

interface Settings { fullName: string; email: string; organization: string; role: string; }

/* ── Shared field style tokens ── */
const LABEL: React.CSSProperties = {
  fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.875rem',
  lineHeight: '20px', color: 'var(--c-text-heading)',
};
const INPUT: React.CSSProperties = {
  boxSizing: 'border-box', width: '100%', height: '40px',
  padding: '10px 12px', border: '1px solid var(--c-border-1)', borderRadius: '10px',
  fontFamily: 'Inter, sans-serif', fontWeight: 400, fontSize: '0.875rem',
  lineHeight: '20px', color: 'var(--c-text-heading)', background: 'var(--c-bg-card)', outline: 'none',
};
const INPUT_READONLY: React.CSSProperties = {
  ...INPUT,
  background: 'var(--c-bg-alt)', border: '1px solid #F3F4F6',
  color: 'var(--c-text-sub)', cursor: 'not-allowed',
};

function FormField({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    /* field: flex column, gap 6px, height 66px */
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <label htmlFor={htmlFor} style={LABEL}>{label}</label>
      {children}
    </div>
  );
}

export default function ProfilePage() {
  const { setDisplayName } = useUser();
  const [form, setForm] = useState<Settings>({ fullName: '', email: '', organization: '', role: 'Administrator' });
  const [savedForm, setSavedForm] = useState<Settings>({ fullName: '', email: '', organization: '', role: 'Administrator' });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ show: boolean; ok: boolean; msg: string }>({ show: false, ok: true, msg: '' });

  // Dirty check — only show save bar when something changed from last-saved state
  const isDirty = !loading && !loadError && (
    form.fullName    !== savedForm.fullName    ||
    form.organization !== savedForm.organization
  );

  const showToast = (ok: boolean, msg: string) => {
    setToast({ show: true, ok, msg });
    setTimeout(() => setToast(t => ({ ...t, show: false })), 4000);
  };

  const loadProfile = useCallback(() => {
    setLoading(true);
    setLoadError('');
    apiRequest<{ settings: Settings }>(ENDPOINTS.settings)
      .then(d => {
        const loaded = { ...d.settings, role: d.settings.role ?? 'Administrator' };
        setForm(loaded);
        setSavedForm(loaded); // capture baseline — no unsaved changes on load
      })
      // The form stays hidden on failure so blank fields can never be saved over real data.
      .catch(err => setLoadError(err instanceof Error ? err.message : 'Failed to load profile.'))
      .finally(() => setLoading(false));
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load on mount
  useEffect(() => { loadProfile(); }, [loadProfile]);

  const handleSave = async () => {
    if (!form.fullName.trim()) { showToast(false, 'Full name is required.'); return; }
    setSaving(true);
    try {
      await apiRequest(ENDPOINTS.settings, {
        method: 'PUT',
        body: { fullName: form.fullName, email: form.email, organization: form.organization },
      });
      setDisplayName(form.fullName);
      setSavedForm({ ...form }); // mark current as saved baseline
      showToast(true, 'Profile updated successfully.');
    } catch (err) {
      showToast(false, err instanceof Error ? err.message : 'Failed to save profile.');
    } finally { setSaving(false); }
  };

  const handleClear = () => setForm({ ...savedForm }); // revert to last saved

  return (
    /* main-content: padding 32px, gap 24px */
    <div style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* Toast notification */}
      {toast.show && (
        <div style={{
          position: 'fixed', top: '85px', right: '24px', zIndex: 50,
          display: 'flex', alignItems: 'center', gap: '10px',
          padding: '12px 16px', borderRadius: '12px',
          background: 'var(--c-bg-card)', border: `1px solid ${toast.ok ? '#BBF7D0' : '#FECACA'}`,
          boxShadow: '0 4px 16px rgba(0,0,0,0.08)',
          fontFamily: 'Inter, sans-serif', fontSize: '0.875rem', color: 'var(--c-text-heading)',
          maxWidth: '360px',
        }}>
          <div style={{
            width: '28px', height: '28px', borderRadius: '50%', flexShrink: 0,
            background: toast.ok ? '#DCFCE7' : '#FEF2F2',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {toast.ok ? (
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="#16A34A" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
              </svg>
            ) : (
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="#DC2626" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            )}
          </div>
          {toast.msg}
        </div>
      )}

      {/* page-header */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <h1 style={{ fontFamily: 'Inter', fontWeight: 700, fontSize: '1.5rem', lineHeight: '29px', color: 'var(--c-text-1)', margin: 0 }}>
          Settings
        </h1>
        <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.9375rem', lineHeight: '18px', color: 'var(--c-text-3)', margin: 0 }}>
          Manage your workspace appearance, language, and accessibility preferences.
        </p>
      </div>

      {/* settings-content: subnav + edit profile card */}
      <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'flex-start', gap: '24px' }}>
        <SettingsNav />

        {/* Edit Profile card: flex 1, padding 24px, gap 24px */}
        <div style={{
          flex: 1,
          boxSizing: 'border-box',
          display: 'flex', flexDirection: 'column',
          padding: '24px', gap: '24px',
          background: 'var(--c-bg-card)',
          border: '1px solid var(--c-border-1)',
          borderRadius: '16px',
        }}>
          {/* Card header */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <h2 style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '1.125rem', lineHeight: '24px', color: 'var(--c-text-heading)', margin: 0 }}>
              Edit Profile
            </h2>
            <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.875rem', lineHeight: '20px', color: 'var(--c-text-sub)', margin: 0 }}>
              Update your administrator profile details and organization information.
            </p>
          </div>

          {/* ProfileForm: fields gap 16px */}
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {[1, 2, 3, 4].map(i => (
                <div key={i} style={{ height: '40px', background: 'var(--c-bg-subtle)', borderRadius: '10px', animation: 'pulse 2s infinite' }} />
              ))}
            </div>
          ) : loadError ? (
            <div role="alert" style={{
              padding: '12px 16px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '10px',
              fontFamily: 'Inter, sans-serif', fontSize: '0.875rem', color: '#DC2626',
              display: 'flex', alignItems: 'center', gap: '8px',
            }}>
              {loadError}
              <button onClick={loadProfile} style={{ background: 'none', border: 'none', color: '#2563EB', cursor: 'pointer', fontFamily: 'Inter, sans-serif', fontSize: '0.875rem', textDecoration: 'underline' }}>Retry</button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <FormField label="Full name" htmlFor="profile-name">
                <input
                  id="profile-name"
                  type="text"
                  value={form.fullName}
                  onChange={e => setForm(f => ({ ...f, fullName: e.target.value }))}
                  placeholder="Enter your full name"
                  style={INPUT}
                  onFocus={e => (e.currentTarget.style.borderColor = '#4893EC')}
                  onBlur={e => (e.currentTarget.style.borderColor = getComputedStyle(document.documentElement).getPropertyValue('--c-border-1').trim())}
                />
              </FormField>

              {/* Read-only: this value is stored in DynamoDB only. It does not change the Cognito login email. */}
              <FormField label="Email" htmlFor="profile-email">
                <input
                  id="profile-email"
                  type="email"
                  value={form.email}
                  readOnly
                  placeholder="Your email address"
                  style={INPUT_READONLY}
                />
              </FormField>

              <FormField label="Organization" htmlFor="profile-org">
                <input
                  id="profile-org"
                  type="text"
                  value={form.organization}
                  onChange={e => setForm(f => ({ ...f, organization: e.target.value }))}
                  placeholder="Your organization name"
                  style={INPUT}
                  onFocus={e => (e.currentTarget.style.borderColor = '#4893EC')}
                  onBlur={e => (e.currentTarget.style.borderColor = getComputedStyle(document.documentElement).getPropertyValue('--c-border-1').trim())}
                />
              </FormField>

              {/* Role: read-only, bg #F9FAFB, border #F3F4F6, color #6A7282 */}
              <FormField label="Role" htmlFor="profile-role">
                <input
                  id="profile-role"
                  type="text"
                  value={form.role}
                  disabled
                  style={INPUT_READONLY}
                />
              </FormField>
            </div>
          )}
        </div>
      </div>

      {/* save-settings row — only shown when there are unsaved changes */}
      {isDirty && (
      <div style={{
        position: 'sticky', bottom: 0,
        background: 'var(--c-bg-page)',
        paddingTop: '8px', paddingBottom: '16px',
        display: 'flex', flexDirection: 'row',
        alignItems: 'center', gap: '25px',
      }}>
        {/* clock + timing text */}
        <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', flex: 1 }}>
          <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="var(--c-text-muted2)" strokeWidth={1.7}>
            <circle cx="12" cy="12" r="9" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 7v5l3 3" />
          </svg>
          <span style={{ fontFamily: 'Inter, sans-serif', fontWeight: 400, fontSize: '0.75rem', lineHeight: '18px', color: 'var(--c-text-muted2)' }}>
            Changes reach the assistant within a minute of saving.
          </span>
        </div>
        {/* Clear + Save changes */}
        <div style={{ display: 'flex', flexDirection: 'row', gap: '10px' }}>
          <button
            onClick={handleClear}
            style={{
              boxSizing: 'border-box',
              display: 'flex', justifyContent: 'center', alignItems: 'center',
              padding: '0px 16px', width: '65px', height: '42px',
              background: 'var(--c-bg-card)', border: '1px solid var(--c-border-clear)', borderRadius: '8px',
              cursor: 'pointer',
              fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.875rem',
              lineHeight: '17px', color: 'var(--c-text-dark)',
            }}
          >
            Clear
          </button>
          <button
            onClick={handleSave}
            disabled={saving || loading}
            style={{
              boxSizing: 'border-box',
              display: 'flex', justifyContent: 'center', alignItems: 'center',
              padding: '0 20px', height: '42px', whiteSpace: 'nowrap' as const,
              background: saving || loading ? '#A5C8F5' : '#4893EC',
              border: '1px solid #4893EC', borderRadius: '8px',
              cursor: saving || loading ? 'not-allowed' : 'pointer',
              fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.875rem',
              lineHeight: '17px', color: '#FFFFFF',
            }}
          >
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
      )}

    </div>
  );
}
