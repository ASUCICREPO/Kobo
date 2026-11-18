'use client';

import { useState, useRef, DragEvent, ChangeEvent, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiRequest } from '../../lib/apiClient';
import { ENDPOINTS } from '../../config/api';
import { SECTORS, SectorOption } from '../../config/sectors';

const ALLOWED_EXTENSIONS = ['.md', '.txt'];
const MAX_FILE_SIZE_BYTES = 52_428_800; // matches the server-side 50 MB limit
const SOURCES   = ['UNICEF', 'WHO', 'WFP', 'OCHA', 'IFRC', 'Sphere', 'JMP', 'MICS7', 'SMOSS', 'Other'];
const SETTINGS  = ['household', 'school', 'health-facility', 'emergency', 'provider', 'any'];
const DOC_TYPES = ['Questionnaire', 'Guidance', 'Standards', 'Reference', 'Inspection'];
const YEARS     = Array.from({ length: 2026 - 2010 + 1 }, (_, i) => String(2026 - i));
const ALL_TOPICS = ['water', 'sanitation', 'hygiene', 'menstrual-health', 'water-quality', 'faecal-sludge', 'general'];

interface UploadedFile { name: string; size: string; rawFile: File; }

/* ── Shared style tokens ── */
const LABEL: React.CSSProperties = {
  display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '4px',
  fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: '0.875rem',
  lineHeight: '17px', color: 'var(--c-text-1)',
};
const INPUT: React.CSSProperties = {
  boxSizing: 'border-box', width: '100%', height: '41px',
  padding: '0 12px', border: '1px solid var(--c-border-2)', borderRadius: '10px',
  fontFamily: 'Inter, sans-serif', fontWeight: 400, fontSize: '0.875rem',
  lineHeight: '41px', color: 'var(--c-text-1)', outline: 'none',
};
const SELECT_BASE: React.CSSProperties = {
  ...INPUT,
  background: 'var(--c-bg-card)',
  appearance: 'none' as const,
  WebkitAppearance: 'none' as const,
  paddingRight: '36px',
  cursor: 'pointer',
};
const SELECT_LOCKED: React.CSSProperties = {
  ...SELECT_BASE,
  background: 'var(--c-bg-alt)',
  color: 'var(--c-text-3)',
  cursor: 'not-allowed',
  opacity: 0.7,
};

function SelectField({ id, value, onChange, options, locked }: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  options: (string | SectorOption)[];
  locked?: boolean;
}) {
  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <select
        id={id}
        value={value}
        onChange={e => !locked && onChange(e.target.value)}
        style={locked ? SELECT_LOCKED : SELECT_BASE}
        disabled={locked}
      >
        {options.map(o => {
          const opt = typeof o === 'string' ? { value: o, label: o } : o;
          return <option key={opt.value} value={opt.value}>{opt.label}</option>;
        })}
      </select>
      <div style={{
        position: 'absolute', right: '12px', top: '50%',
        transform: 'translateY(-50%)', pointerEvents: 'none',
        display: 'flex', alignItems: 'center',
      }}>
        <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke={locked ? '#9CA3AF' : '#6B7280'} strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </div>
    </div>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'row', gap: '16px', alignSelf: 'stretch' }}>
      {children}
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 }}>
      <label htmlFor={htmlFor} style={LABEL}>{label} <span style={{ color: '#EF4444' }}>*</span></label>
      {children}
    </div>
  );
}

export default function UploadPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging]           = useState(false);
  const [file, setFile]                   = useState<UploadedFile | null>(null);
  const [topics, setTopics]               = useState<string[]>(['water', 'sanitation']);
  const [topicInput, setTopicInput]       = useState('');
  const [showTopicDrop, setShowTopicDrop] = useState(false);
  const [uploading, setUploading]         = useState(false);
  const [lastSynced, setLastSynced]       = useState('');
  const [error, setError]                 = useState('');
  const [form, setForm] = useState({
    name: '', folder: 'sector', sector: SECTORS[0].value, source: 'UNICEF',
    setting: 'household', docType: 'Reference', year: '2026',
  });

  const isSystem = form.folder === 'system';

  // When folder changes, lock sector/setting/docType for system tier
  const handleFolderChange = (v: string) => {
    if (v === 'system') {
      setForm(f => ({ ...f, folder: 'system', sector: 'general', setting: 'any', docType: 'Guidance' }));
      if (!topics.includes('general')) setTopics(['general']);
    } else {
      setForm(f => ({ ...f, folder: 'sector', sector: SECTORS[0].value, setting: 'household', docType: 'Reference' }));
      setTopics(['water', 'sanitation']);
    }
  };

  useEffect(() => {
    apiRequest<{ lastSync: { completedAt?: string; filesProcessed?: number } | null }>(ENDPOINTS.syncStatus)
      .then(d => {
        if (d.lastSync?.completedAt) {
          const dt = new Date(d.lastSync.completedAt);
          const label = dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
            + ' at ' + dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          setLastSynced(`${label}${d.lastSync.filesProcessed != null ? ` · ${d.lastSync.filesProcessed} file(s) synced` : ''}`);
        }
      })
      .catch(() => {});
  }, []);

  const pickFile = (f: File) => {
    const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      setError(`Unsupported file type. Please upload a ${ALLOWED_EXTENSIONS.join(' or ')} file.`);
      return;
    }
    if (f.size > MAX_FILE_SIZE_BYTES) {
      setError('File is too large. The limit is 50 MB.');
      return;
    }
    setError('');
    const kb = f.size / 1024;
    setFile({ name: f.name, size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`, rawFile: f });
    if (!form.name) setForm(p => ({ ...p, name: f.name.replace(/\.[^.]+$/, '') }));
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault(); setDragging(false);
    const f = e.dataTransfer.files[0]; if (f) pickFile(f);
  };
  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (f) pickFile(f);
  };

  const removeTopic = (t: string) => setTopics(p => p.filter(x => x !== t));
  const addTopic    = (t: string) => { if (!topics.includes(t)) setTopics(p => [...p, t]); setShowTopicDrop(false); setTopicInput(''); };
  const availTopics = ALL_TOPICS.filter(t => !topics.includes(t) && t.includes(topicInput.toLowerCase()));

  const handleSync = async () => {
    if (!file)               { setError('Please select a file first'); return; }
    if (!form.name.trim())   { setError('Document name is required'); return; }
    if (topics.length === 0) { setError('Select at least one topic'); return; }
    setUploading(true); setError('');
    let step = 'Preparing upload';
    try {
      step = 'Getting upload URL';
      const { uploadUrl, fields, s3Key } = await apiRequest<{
        uploadUrl: string; fields: Record<string, string>; s3Key: string;
      }>(
        ENDPOINTS.uploadUrl,
        { method: 'POST', body: { filename: file.name } },
      );
      step = 'Uploading file';
      const formData = new FormData();
      Object.entries(fields).forEach(([k, v]) => formData.append(k, v));
      formData.append('file', file.rawFile);
      const up = await fetch(uploadUrl, { method: 'POST', body: formData });
      if (!up.ok) throw new Error(`File upload to S3 failed (${up.status})`);
      step = 'Saving document details';
      await apiRequest(ENDPOINTS.documents, {
        method: 'POST',
        body: {
          filename: file.name,
          folder: form.folder,
          sector: form.sector, setting: form.setting,
          source: form.name.trim(), programme: form.source,
          docType: form.docType.toLowerCase(),
          topics: topics.join(','), year: form.year,
          s3Key, fileSize: file.rawFile.size,
        },
      });
      step = 'Starting sync';
      await apiRequest(ENDPOINTS.sync, { method: 'POST' });
      router.push('/documents');
    } catch (err) {
      setError(`${step} failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally { setUploading(false); }
  };

  return (
    <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>

      {/* page-header */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <h1 style={{ fontFamily: 'Inter', fontWeight: 700, fontSize: '1.5rem', lineHeight: '29px', color: 'var(--c-text-1)', margin: 0 }}>
          Upload knowledge
        </h1>
        <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.9375rem', lineHeight: '18px', color: 'var(--c-text-3)', margin: 0 }}>
          Add trusted documents and resources to your AI knowledge base.
        </p>
      </div>

      {error && (
        <div style={{ padding: '12px 16px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '10px', fontFamily: 'Inter', fontSize: '0.875rem', color: '#DC2626' }}>
          {error}
        </div>
      )}

      {/* knowledge-details-card */}
      <div style={{
        boxSizing: 'border-box',
        display: 'flex', flexDirection: 'column', alignItems: 'stretch',
        padding: '24px', gap: '20px',
        background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)', borderRadius: '16px',
      }}>

        {/* knowledge-details-header */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignSelf: 'stretch' }}>
          <h2 style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '1.125rem', lineHeight: '22px', color: 'var(--c-text-1)', margin: 0 }}>
            Knowledge Details
          </h2>
          <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.875rem', lineHeight: '17px', color: 'var(--c-text-3)', margin: 0 }}>
            Organize the document so it can be indexed correctly by the AI retrieval system.
          </p>
        </div>

        {/* Document Tier (full width) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <label htmlFor="doc-folder" style={LABEL}>
            Document Tier <span style={{ color: '#EF4444' }}>*</span>
          </label>
          <SelectField
            id="doc-folder"
            value={form.folder}
            onChange={handleFolderChange}
            options={[
              { value: 'sector', label: 'Sector document (appears for matching sector queries only)' },
              { value: 'system', label: 'System guidance (appears in every retrieval result)' },
            ]}
          />
          {isSystem && (
            <div style={{
              display: 'flex', alignItems: 'flex-start', gap: '8px',
              padding: '10px 14px',
              background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '10px',
            }}>
              <svg style={{ flexShrink: 0, marginTop: '1px' }} width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#4994EC" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
              </svg>
              <p style={{ margin: 0, fontFamily: 'Inter', fontWeight: 400, fontSize: '0.8125rem', lineHeight: '1.5', color: '#1E40AF' }}>
                System guidance is included in <strong>every</strong> retrieval result regardless of sector — it forms the always-on floor of the knowledge base. Use this only for universal methodology guidance (e.g. the Questionnaire Methodology Reference). Sector and setting are fixed to <em>general / any</em>.
              </p>
            </div>
          )}
        </div>

        {/* Row 1: Document Name + Sector */}
        <Row>
          <Field label="Document Name" htmlFor="doc-name">
            <input
              id="doc-name"
              type="text"
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder="Nutrition Assessment Guidelines"
              style={{ ...INPUT, background: 'var(--c-bg-alt)', color: 'var(--c-text-3)' }}
            />
          </Field>
          <Field label="Sector" htmlFor="doc-sector">
            <SelectField
              id="doc-sector"
              value={form.sector}
              onChange={v => setForm(f => ({ ...f, sector: v }))}
              options={isSystem
                ? [{ value: 'general', label: 'general' }]
                : SECTORS}
              locked={isSystem}
            />
          </Field>
        </Row>

        {/* Row 2: Source / Organization + Setting */}
        <Row>
          <Field label="Source / Organization" htmlFor="doc-source">
            <SelectField id="doc-source" value={form.source} onChange={v => setForm(f => ({ ...f, source: v }))} options={SOURCES} />
          </Field>
          <Field label="Setting" htmlFor="doc-setting">
            <SelectField
              id="doc-setting"
              value={form.setting}
              onChange={v => setForm(f => ({ ...f, setting: v }))}
              options={isSystem
                ? [{ value: 'any', label: 'any' }]
                : SETTINGS}
              locked={isSystem}
            />
          </Field>
        </Row>

        {/* Row 3: Document Type + Publication Year */}
        <Row>
          <Field label="Document Type" htmlFor="doc-type">
            <SelectField id="doc-type" value={form.docType} onChange={v => setForm(f => ({ ...f, docType: v }))} options={DOC_TYPES} />
          </Field>
          <Field label="Publication Year" htmlFor="doc-year">
            <SelectField id="doc-year" value={form.year} onChange={v => setForm(f => ({ ...f, year: v }))} options={YEARS} />
          </Field>
        </Row>

        {/* Row 4: Topics Covered (full width) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', alignSelf: 'stretch' }}>
          <label style={LABEL}>Topics Covered <span style={{ color: '#EF4444' }}>*</span></label>
          <div style={{
            boxSizing: 'border-box',
            display: 'flex', flexDirection: 'row', flexWrap: 'wrap',
            alignItems: 'center', alignContent: 'center',
            padding: '12px', gap: '8px', minHeight: '48px',
            background: 'var(--c-bg-card)', border: '1px solid var(--c-border-2)', borderRadius: '10px',
            position: 'relative',
          }}>
            {topics.map(t => (
              <span key={t} style={{
                boxSizing: 'border-box',
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                padding: '4px 8px',
                background: 'var(--c-active-bg)', border: '1px solid var(--c-chip-border)', borderRadius: '999px',
              }}>
                <span style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '0.8125rem', lineHeight: '16px', color: '#4994EC' }}>{t}</span>
                <button
                  onClick={() => removeTopic(t)} aria-label={`Remove ${t}`}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#4994EC" strokeWidth={2}>
                    <circle cx="12" cy="12" r="10" />
                    <path strokeLinecap="round" d="M15 9l-6 6M9 9l6 6" />
                  </svg>
                </button>
              </span>
            ))}

            <div style={{ position: 'relative' }}>
              <button
                type="button"
                onClick={() => setShowTopicDrop(v => !v)}
                style={{
                  boxSizing: 'border-box',
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  padding: '4px 8px',
                  background: 'var(--c-bg-alt)', border: '1px solid var(--c-border-2)', borderRadius: '999px',
                  cursor: 'pointer',
                  fontFamily: 'Inter', fontWeight: 500, fontSize: '0.8125rem', lineHeight: '16px', color: 'var(--c-text-3)',
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#6B7280" strokeWidth={2}>
                  <path strokeLinecap="round" d="M12 5v14M5 12h14" />
                </svg>
                Add topics…
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6B7280" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                </svg>
              </button>
              {showTopicDrop && (
                <div style={{
                  position: 'absolute', top: 'calc(100% + 4px)', left: 0, zIndex: 50,
                  background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)', borderRadius: '10px',
                  boxShadow: '0 4px 16px rgba(0,0,0,0.10)',
                  minWidth: '160px', padding: '4px',
                }}>
                  <input
                    autoFocus type="text" placeholder="Search…"
                    value={topicInput} onChange={e => setTopicInput(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', border: 'none', borderBottom: '1px solid var(--c-border-row)', background: 'transparent', fontFamily: 'Inter', fontSize: '0.8125rem', color: 'var(--c-text-2)', outline: 'none', boxSizing: 'border-box' }}
                  />
                  {availTopics.map(t => (
                    <button key={t} onClick={() => addTopic(t)}
                      style={{ width: '100%', padding: '8px 12px', border: 'none', borderRadius: '7px', background: 'transparent', cursor: 'pointer', textAlign: 'left', fontFamily: 'Inter', fontSize: '0.8125rem', color: 'var(--c-text-2)' }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--c-bg-alt)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >{t}</button>
                  ))}
                  {availTopics.length === 0 && (
                    <p style={{ padding: '8px 12px', fontFamily: 'Inter', fontSize: '0.8125rem', color: 'var(--c-text-4)', margin: 0 }}>No topics available</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ── Upload File section ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <h2 style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '1.125rem', lineHeight: '22px', color: 'var(--c-text-1)', margin: 0 }}>
              Upload File
            </h2>
            <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.875rem', lineHeight: '17px', color: 'var(--c-text-3)', margin: 0 }}>
              Upload a trusted humanitarian document to begin processing.
            </p>
          </div>

          <div
            onDragOver={e => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            style={{
              boxSizing: 'border-box',
              display: 'flex', flexDirection: 'column',
              justifyContent: 'center', alignItems: 'center',
              padding: '20px 24px', gap: '8px',
              width: '100%', height: '185px',
              background: dragging ? 'var(--c-active-bg)' : 'var(--c-bg-alt)',
              border: `1px dashed ${dragging ? '#4994EC' : '#D1D5DB'}`,
              borderRadius: '16px',
              cursor: 'pointer',
            }}
          >
            <input ref={fileInputRef} type="file" accept={ALLOWED_EXTENSIONS.join(',')} style={{ display: 'none' }} onChange={handleChange} />

            <div style={{
              display: 'flex', justifyContent: 'center', alignItems: 'center',
              width: '56px', height: '56px',
              background: 'var(--c-active-bg)', borderRadius: '28px',
            }}>
              <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="#4994EC" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
              </svg>
            </div>

            <p style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '1rem', lineHeight: '19px', color: 'var(--c-text-1)', margin: 0 }}>
              Drag &amp; drop your file here
            </p>
            <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.875rem', lineHeight: '17px', color: 'var(--c-text-3)', margin: 0 }}>
              or
            </p>

            <button
              type="button"
              onClick={e => { e.stopPropagation(); fileInputRef.current?.click(); }}
              style={{
                boxSizing: 'border-box',
                display: 'flex', justifyContent: 'center', alignItems: 'center',
                padding: '10px 16px', width: '118px', height: '37px',
                background: 'var(--c-bg-card)', border: '1px solid var(--c-border-2)', borderRadius: '10px',
                cursor: 'pointer',
                fontFamily: 'Inter', fontWeight: 600, fontSize: '0.875rem', lineHeight: '17px', color: 'var(--c-text-2)',
              }}
            >
              Browse Files
            </button>

            <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.8125rem', lineHeight: '16px', color: 'var(--c-text-3)', margin: 0, textAlign: 'center' }}>
              Supported formats: MD, TXT
            </p>
          </div>

          {file && (
            <div style={{
              boxSizing: 'border-box',
              display: 'flex', flexDirection: 'row', alignItems: 'center',
              padding: '16px', gap: '12px',
              width: '100%', height: '69px',
              background: 'var(--c-bg-alt)', border: '1px solid var(--c-border-1)', borderRadius: '12px',
            }}>
              <div style={{
                display: 'flex', justifyContent: 'center', alignItems: 'center',
                width: '28px', height: '34px',
                background: 'var(--c-bg-subtle)', borderRadius: '4px', flexShrink: 0,
              }}>
                <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="#6B7280" strokeWidth={1.7}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14 2v6h6" />
                </svg>
              </div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
                <span style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '0.875rem', lineHeight: '17px', color: 'var(--c-text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {file.name}
                </span>
                <span style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.8125rem', lineHeight: '16px', color: 'var(--c-text-3)' }}>
                  {file.size}
                </span>
              </div>
              <button
                onClick={() => setFile(null)} aria-label="Remove file"
                style={{
                  boxSizing: 'border-box',
                  display: 'flex', justifyContent: 'center', alignItems: 'center',
                  padding: '8px', width: '34px', height: '34px',
                  background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)', borderRadius: '10px',
                  cursor: 'pointer', flexShrink: 0,
                }}
              >
                <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="#DC2626" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* actions row */}
      <div style={{
        position: 'sticky', bottom: 0,
        background: 'var(--c-bg-page)',
        paddingTop: '8px', paddingBottom: '16px',
        display: 'flex', flexDirection: 'row',
        justifyContent: 'flex-end', alignItems: 'center',
        gap: '12px',
      }}>
        <span style={{ flex: 1, fontFamily: 'Inter', fontWeight: 400, fontSize: '0.8125rem', lineHeight: '16px', color: 'var(--c-text-3)' }}>
          {lastSynced ? `Knowledge base last synced ${lastSynced}` : 'Knowledge base has not been synced yet'}
        </span>
        <button
          onClick={() => router.push('/documents')}
          style={{
            boxSizing: 'border-box',
            display: 'flex', justifyContent: 'center', alignItems: 'center',
            padding: '12px 18px', height: '41px',
            background: 'var(--c-bg-card)', border: '1px solid var(--c-border-2)', borderRadius: '10px',
            cursor: 'pointer',
            fontFamily: 'Inter', fontWeight: 600, fontSize: '0.875rem', lineHeight: '17px', color: 'var(--c-text-2)',
          }}
        >
          Cancel
        </button>
        <button
          onClick={handleSync}
          disabled={uploading || !file}
          style={{
            display: 'flex', justifyContent: 'center', alignItems: 'center',
            padding: '12px 18px', height: '41px',
            background: uploading || !file ? '#A5C8F5' : '#4893EC',
            border: 'none', borderRadius: '10px',
            cursor: uploading || !file ? 'not-allowed' : 'pointer',
            fontFamily: 'Inter', fontWeight: 600, fontSize: '0.875rem', lineHeight: '17px', color: '#FFFFFF',
          }}
        >
          {uploading ? 'Uploading…' : 'Sync Now'}
        </button>
      </div>

    </div>
  );
}
