'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { apiRequest } from '../../lib/apiClient';
import { ENDPOINTS } from '../../config/api';
import ConfirmDialog from '../../components/ConfirmDialog';
import { TrashIcon, CheckCircleIcon } from '../../components/icons';

const PAGE_SIZE = 10;

interface Document {
  documentId: string;
  filename: string;
  fileSize?: number;
  docType?: string;
  sector?: string;
  source?: string;     // readable document title
  programme?: string;  // publishing organisation, shown as Source / Org.
  uploadedAt?: string;
  syncStatus?: string;
}

function fmtSize(bytes?: number): string {
  if (!bytes) return '—';
  if (bytes > 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fileExt(name: string) {
  return (name.split('.').pop() ?? '').toUpperCase();
}

// Checkbox component
function Checkbox({ checked, indeterminate, onChange, label }: { checked: boolean; indeterminate?: boolean; onChange: () => void; label?: string }) {
  return (
    // A real <button> gives keyboard focus and Space/Enter activation for free.
    <button
      type="button"
      onClick={onChange}
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={label}
      style={{
        padding: 0,
        width: '16px', height: '16px',
        background: (checked || indeterminate) ? '#2563EB' : 'var(--c-bg-card)',
        border: `1px solid ${(checked || indeterminate) ? '#2563EB' : 'var(--c-border-2)'}`,
        borderRadius: '4px',
        cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      {indeterminate && (
        <svg width="10" height="2" viewBox="0 0 10 2" fill="none">
          <line x1="1" y1="1" x2="9" y2="1" stroke="white" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      )}
      {checked && !indeterminate && (
        <svg width="10" height="8" viewBox="0 0 10 8" fill="none">
          <path d="M1 4L3.5 6.5L9 1" stroke="white" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}

const PAGE_BUTTON: React.CSSProperties = {
  padding: '8px 12px', height: '32px', borderRadius: '8px',
  fontFamily: 'Inter', fontWeight: 500, fontSize: '0.8125rem', lineHeight: '16px',
  display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box',
};

const COL_STYLE: React.CSSProperties = {
  fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.75rem',
  lineHeight: '15px', color: 'var(--c-text-3)',
};

// Map raw DB status → display label + colour (CSS variables → work in both light and dark)
function statusDisplay(raw?: string): { label: string; color: string; bg: string } {
  switch ((raw ?? '').toUpperCase()) {
    case 'SYNCED':  return { label: 'Ready',      color: 'var(--c-status-green)',     bg: 'var(--c-status-green-bg)' };
    case 'FAILED':  return { label: 'Failed',     color: 'var(--c-status-red)',       bg: 'var(--c-status-red-bg)' };
    case 'SYNCING': return { label: 'Processing', color: 'var(--c-status-amber)',     bg: 'var(--c-status-amber-bg)' };
    default:        return { label: 'Pending',    color: 'var(--c-status-amber)',     bg: 'var(--c-status-amber-bg)' };
  }
}

// Three-dot actions menu
function RowMenu({ onDelete, disabled }: { onDelete: () => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div ref={ref} style={{ position: 'relative', width: '28px', height: '28px', flexShrink: 0 }}>
      <button
        onClick={() => setOpen(o => !o)}
        disabled={disabled}
        aria-label="More options"
        style={{
          width: '28px', height: '28px', borderRadius: '8px',
          border: 'none', background: open ? 'var(--c-bg-subtle)' : 'transparent',
          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
        onMouseEnter={e => { if (!open) e.currentTarget.style.background = 'var(--c-bg-subtle)'; }}
        onMouseLeave={e => { if (!open) e.currentTarget.style.background = 'transparent'; }}
      >
        {/* three vertical dots */}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="#6B7280">
          <circle cx="12" cy="5"  r="1.5" />
          <circle cx="12" cy="12" r="1.5" />
          <circle cx="12" cy="19" r="1.5" />
        </svg>
      </button>
      {open && (
        <div style={{
          position: 'absolute', right: 0, top: '32px', zIndex: 50,
          background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)', borderRadius: '10px',
          boxShadow: '0px 4px 16px rgba(0,0,0,0.10)',
          minWidth: '130px', padding: '4px',
        }}>
          <button
            onClick={() => { setOpen(false); onDelete(); }}
            style={{
              width: '100%', padding: '8px 12px', border: 'none', borderRadius: '7px',
              background: 'transparent', cursor: 'pointer', textAlign: 'left',
              display: 'flex', alignItems: 'center', gap: '8px',
              fontFamily: 'Inter', fontWeight: 500, fontSize: '0.8125rem', color: '#DC2626',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = '#FEF2F2')}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
          >
            <TrashIcon className="w-3.5 h-3.5" />
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

/* ── Filter dropdown ── */
function unique<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

function FilterDropdown({
  prefix, value, options, onChange,
}: { prefix: string; value: string; options: string[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const isActive = value !== 'All';

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          height: '40px', border: `1px solid ${isActive ? '#4893EC' : '#D1D5DB'}`,
          borderRadius: '10px',
          display: 'flex', flexDirection: 'row', alignItems: 'center',
          padding: '0 12px', gap: '8px',
          background: isActive ? 'var(--c-active-bg)' : 'var(--c-bg-card)', cursor: 'pointer',
          fontFamily: 'Inter', fontWeight: 400, fontSize: '0.8125rem',
          color: isActive ? '#4893EC' : 'var(--c-text-2)', whiteSpace: 'nowrap',
        }}
      >
        {prefix}: <strong style={{ fontWeight: 500 }}>{value}</strong>
        <svg width="14" height="14" fill="none" viewBox="0 0 24 24"
          stroke={isActive ? '#4893EC' : 'var(--c-text-3)'} strokeWidth={1.7}
          style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </button>

      {open && (
        <div style={{
          position: 'absolute', top: '44px', left: 0, zIndex: 100,
          background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)', borderRadius: '10px',
          boxShadow: '0px 4px 16px rgba(0,0,0,0.10)',
          minWidth: '160px', padding: '4px',
        }}>
          {options.map(opt => {
            const selected = opt === value;
            return (
              <button
                key={opt}
                onClick={() => { onChange(opt); setOpen(false); }}
                style={{
                  width: '100%', padding: '8px 12px', border: 'none',
                  borderRadius: '7px', cursor: 'pointer',
                  background: selected ? 'var(--c-active-bg)' : 'transparent',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
                  fontFamily: 'Inter', fontWeight: selected ? 500 : 400,
                  fontSize: '0.8125rem', color: selected ? '#4893EC' : 'var(--c-text-2)',
                  textAlign: 'left',
                }}
                onMouseEnter={e => { if (!selected) e.currentTarget.style.background = 'var(--c-bg-alt)'; }}
                onMouseLeave={e => { if (!selected) e.currentTarget.style.background = 'transparent'; }}
              >
                <span style={{ textTransform: 'capitalize' }}>{opt}</span>
                {selected && (
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="#4893EC" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function DocumentsPage() {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [filterType, setFilterType]     = useState('All');
  const [filterSource, setFilterSource] = useState('All');
  const [filterTag, setFilterTag]       = useState('All');
  const [page, setPage] = useState(1);
  // IDs waiting for delete confirmation (one for the row menu, many for bulk delete)
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteErrors, setDeleteErrors] = useState<string[]>([]);

  const fetchDocuments = useCallback(() => {
    setLoading(true);
    apiRequest<{ documents: Document[] }>(ENDPOINTS.documents)
      .then(data => setDocuments(data.documents ?? []))
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { fetchDocuments(); }, [fetchDocuments]);

  // Derive filter options from loaded documents
  const typeOptions   = ['All', ...unique(documents.map(d => fileExt(d.filename)).filter(Boolean))];
  const sourceOptions = ['All', ...unique(documents.map(d => d.programme ?? '').filter(Boolean).map(s => s.trim()))];
  const tagOptions    = ['All', ...unique(documents.map(d => d.sector ?? '').filter(Boolean).map(t => t.trim()))];

  // Apply search + all three filters
  const filtered = documents.filter(d => {
    const q = search.toLowerCase();
    const matchSearch = !q
      || d.filename?.toLowerCase().includes(q)
      || d.source?.toLowerCase().includes(q)
      || d.programme?.toLowerCase().includes(q)
      || d.sector?.toLowerCase().includes(q);
    const matchType   = filterType   === 'All' || fileExt(d.filename) === filterType;
    const matchSource = filterSource === 'All' || (d.programme ?? '').trim() === filterSource;
    const matchTag    = filterTag    === 'All' || (d.sector ?? '').trim() === filterTag;
    return matchSearch && matchType && matchSource && matchTag;
  });

  // Pagination is client-side: the API returns the full list.
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageRows = filtered.slice(pageStart, pageStart + PAGE_SIZE);

  // "Select all" applies to the rows visible on the current page.
  const pageSelectedCount = pageRows.filter(d => selected.has(d.documentId)).length;
  const allSelected = pageRows.length > 0 && pageSelectedCount === pageRows.length;
  const someSelected = pageSelectedCount > 0 && !allSelected;

  const toggleAll = () => {
    const n = new Set(selected);
    if (allSelected) pageRows.forEach(d => n.delete(d.documentId));
    else pageRows.forEach(d => n.add(d.documentId));
    setSelected(n);
  };
  const toggleOne = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id); else n.add(id);
    setSelected(n);
  };

  const nameFor = (id: string) => documents.find(d => d.documentId === id)?.filename ?? id;

  // Deletes sequentially so one failure does not block the rest, then reports each failure.
  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteErrors([]);
    const failures: string[] = [];
    const removed = new Set<string>();
    for (const id of pendingDelete) {
      try {
        await apiRequest(ENDPOINTS.document(id), { method: 'DELETE' });
        removed.add(id);
      } catch (err) {
        failures.push(`${nameFor(id)}: ${err instanceof Error ? err.message : 'Delete failed'}`);
      }
    }
    setDocuments(prev => prev.filter(d => !removed.has(d.documentId)));
    setSelected(prev => { const n = new Set(prev); removed.forEach(id => n.delete(id)); return n; });
    setDeleteErrors(failures);
    setPendingDelete(null);
    setDeleting(false);
  };

  const pendingNames = (pendingDelete ?? []).map(nameFor);

  // Page numbers to render: current page plus up to two neighbours on each side.
  const pageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1)
    .filter(p => Math.abs(p - currentPage) <= 2);
  const rangeStart = filtered.length === 0 ? 0 : pageStart + 1;
  const rangeEnd = Math.min(pageStart + PAGE_SIZE, filtered.length);

  return (
    /* Main content: padding 32px, gap 24px */
    <div style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* Page header: title + Upload Knowledge button */}
      <div style={{ display: 'flex', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <h1 style={{ fontFamily: 'Inter', fontWeight: 700, fontSize: '1.5rem', lineHeight: '29px', color: 'var(--c-text-1)', margin: 0 }}>
            Documents
          </h1>
          <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.9375rem', lineHeight: '18px', color: 'var(--c-text-3)', margin: 0 }}>
            Manage uploaded documents and keep your files organized with tags.
          </p>
        </div>
        {/* Upload button: 184×42px, bg #4893EC, radius 10px */}
        <Link
          href="/upload"
          style={{
            display: 'flex', flexDirection: 'row', alignItems: 'center',
            justifyContent: 'center', padding: '0 20px', gap: '8px',
            height: '42px',
            background: '#4893EC', border: '1px solid #4893EC',
            borderRadius: '10px', textDecoration: 'none', whiteSpace: 'nowrap',
          }}
        >
          <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#FFFFFF" strokeWidth={1.7}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
          </svg>
          <span style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '0.875rem', lineHeight: '17px', color: '#FFFFFF', whiteSpace: 'nowrap' }}>
            Upload Knowledge
          </span>
        </Link>
      </div>

      {/* Error */}
      {error && (
        <div style={{
          padding: '12px 16px', background: '#fef2f2', border: '1px solid #fecaca',
          borderRadius: '10px', fontFamily: 'Inter', fontSize: '0.875rem', color: '#dc2626',
          display: 'flex', alignItems: 'center', gap: '8px',
        }}>
          {error}
          <button onClick={fetchDocuments} style={{ background: 'none', border: 'none', color: '#2563EB', cursor: 'pointer', fontFamily: 'Inter', fontSize: '0.875rem', textDecoration: 'underline' }}>Retry</button>
        </div>
      )}

      {/* Delete failures */}
      {deleteErrors.length > 0 && (
        <div role="alert" style={{
          padding: '12px 16px', background: '#fef2f2', border: '1px solid #fecaca',
          borderRadius: '10px', fontFamily: 'Inter', fontSize: '0.875rem', color: '#dc2626',
          display: 'flex', flexDirection: 'column', gap: '4px',
        }}>
          <strong style={{ fontWeight: 600 }}>
            {deleteErrors.length === 1 ? 'Could not delete 1 file:' : `Could not delete ${deleteErrors.length} files:`}
          </strong>
          {deleteErrors.map((msg, i) => <span key={i}>{msg}</span>)}
          <button onClick={() => setDeleteErrors([])} style={{ alignSelf: 'flex-start', background: 'none', border: 'none', color: '#2563EB', cursor: 'pointer', fontFamily: 'Inter', fontSize: '0.875rem', textDecoration: 'underline', padding: 0 }}>Dismiss</button>
        </div>
      )}

      {/* All files card: bg #FFFFFF, border #E5E7EB, radius 16px */}
      <div style={{
        background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)',
        borderRadius: '16px', overflow: 'hidden',
        display: 'flex', flexDirection: 'column',
      }}>
        {/* File controls: padding 20px, gap 16px */}
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Context row */}
          <div style={{ display: 'flex', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
              <svg width="19" height="19" fill="none" viewBox="0 0 24 24" stroke="var(--c-text-2)" strokeWidth={1.7}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              <span style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '1.125rem', lineHeight: '22px', color: 'var(--c-text-1)' }}>
                All files
              </span>
              <div style={{
                padding: '3px 8px', background: 'var(--c-bg-subtle)', borderRadius: '8px',
                fontFamily: 'Inter', fontWeight: 500, fontSize: '0.75rem', lineHeight: '15px', color: 'var(--c-text-3)',
              }}>
                {documents.length}
              </div>
            </div>
            <span style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.75rem', lineHeight: '15px', color: 'var(--c-text-3)' }}>
              Newest uploads first
            </span>
          </div>

          {/* Search and filters row */}
          <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '10px' }}>
            {/* Search: flex-grow 1, height 40px */}
            <div style={{
              flex: 1, height: '40px', border: '1px solid var(--c-border-2)', borderRadius: '10px',
              display: 'flex', flexDirection: 'row', alignItems: 'center', padding: '0 12px', gap: '8px',
              background: 'var(--c-bg-card)', boxSizing: 'border-box',
            }}>
              <svg width="17" height="17" fill="none" viewBox="0 0 24 24" stroke="var(--c-text-3)" strokeWidth={1.7}>
                <circle cx="11" cy="11" r="7" /><path strokeLinecap="round" d="M21 21l-4.35-4.35" />
              </svg>
              <input
                type="text"
                placeholder="Search names and descriptions"
                value={search}
                aria-label="Search documents"
                onChange={e => { setSearch(e.target.value); setPage(1); }}
                style={{
                  flex: 1, border: 'none', outline: 'none', background: 'transparent',
                  fontFamily: 'Inter', fontWeight: 400, fontSize: '0.8125rem', lineHeight: '16px', color: 'var(--c-text-2)',
                }}
              />
            </div>
            {/* Filter dropdowns — options derived from loaded documents */}
            <FilterDropdown prefix="File type" value={filterType}   options={typeOptions}   onChange={v => { setFilterType(v);   setSelected(new Set()); setPage(1); }} />
            <FilterDropdown prefix="Source"    value={filterSource} options={sourceOptions} onChange={v => { setFilterSource(v); setSelected(new Set()); setPage(1); }} />
            <FilterDropdown prefix="Tag"       value={filterTag}    options={tagOptions}    onChange={v => { setFilterTag(v);    setSelected(new Set()); setPage(1); }} />
          </div>
        </div>

        {/* Bulk actions bar — visible when items selected */}
        {selected.size > 0 && (
          <div style={{
            padding: '0 20px', height: '48px',
            background: 'var(--c-active-bg)',
            borderTop: '1px solid var(--c-active-icon)', borderBottom: '1px solid var(--c-active-icon)',
            display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '16px',
          }}>
            <span style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '0.8125rem', color: '#2563EB' }}>
              {selected.size} file{selected.size !== 1 ? 's' : ''} selected
            </span>
            <div style={{ width: '1px', height: '18px', background: 'var(--c-active-icon)' }} />
            {/* ADR: no bulk Download | the API has no download endpoint yet */}
            <button
              onClick={() => setPendingDelete(Array.from(selected))}
              disabled={deleting}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'Inter', fontWeight: 500, fontSize: '0.75rem', color: '#DC2626' }}
            >
              <TrashIcon className="w-4 h-4" />
              Delete
            </button>
            <div style={{ flex: 1 }} />
            <button onClick={() => setSelected(new Set())} style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'Inter', fontWeight: 500, fontSize: '0.75rem', color: '#2563EB' }}>
              Clear selection
            </button>
          </div>
        )}

        {/* Table headings: bg #F9FAFB, border-bottom #E5E7EB, height 42px, padding 0 16px */}
        <div style={{
          background: 'var(--c-bg-alt)', borderBottom: '1px solid var(--c-border-1)',
          height: '42px', padding: '0 16px', gap: '12px',
          display: 'flex', flexDirection: 'row', alignItems: 'center',
          boxSizing: 'border-box',
        }}>
          <Checkbox checked={allSelected} indeterminate={someSelected} onChange={toggleAll} label="Select all" />
          <span style={{ ...COL_STYLE, flex: 1 }}>Filename</span>
          <span style={{ ...COL_STYLE, width: '45px' }}>Type</span>
          <span style={{ ...COL_STYLE, width: '136px' }}>Tags</span>
          <span style={{ ...COL_STYLE, width: '78px' }}>Source / Org.</span>
          <span style={{ ...COL_STYLE, width: '87px' }}>Uploaded ↓</span>
          <span style={{ ...COL_STYLE, width: '112px' }}>Status</span>
          <div style={{ width: '28px' }} />
        </div>

        {/* Table body */}
        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', fontFamily: 'Inter', fontSize: '0.875rem', color: 'var(--c-text-3)' }}>
            Loading documents...
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', fontFamily: 'Inter', fontSize: '0.875rem', color: 'var(--c-text-3)' }}>
            {documents.length === 0 ? 'No documents yet. Upload your first document.' : 'No documents match your search.'}
          </div>
        ) : (
          pageRows.map(doc => {
            const isSel = selected.has(doc.documentId);
            return (
              /* Document row: height 60px, padding 0 16px, gap 12px, border-bottom #E5E7EB */
              <div
                key={doc.documentId}
                style={{
                  height: '60px', padding: '0 16px', gap: '12px',
                  background: isSel ? 'var(--c-selected-row)' : 'var(--c-bg-card)',
                  borderBottom: '1px solid var(--c-border-1)',
                  display: 'flex', flexDirection: 'row', alignItems: 'center',
                  boxSizing: 'border-box',
                }}
              >
                <Checkbox checked={isSel} onChange={() => toggleOne(doc.documentId)} label={`Select ${doc.filename}`} />

                {/* File: flex-grow 1 */}
                <div style={{ flex: 1, display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  {/* File symbol: 28×34px, bg #F3F4F6, radius 4px */}
                  <div style={{
                    width: '28px', height: '34px', background: 'var(--c-bg-subtle)', borderRadius: '4px',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="var(--c-text-3)" strokeWidth={1.7}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M14 2v6h6" />
                    </svg>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
                    <span style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '0.8125rem', lineHeight: '16px', color: 'var(--c-text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {doc.filename}
                    </span>
                    <span style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.6875rem', lineHeight: '13px', color: 'var(--c-text-3)' }}>
                      {fmtSize(doc.fileSize)}
                    </span>
                  </div>
                </div>

                {/* Type: Inter 400 12px #6B7280 */}
                <span style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.75rem', lineHeight: '15px', color: 'var(--c-text-3)', width: '45px', flexShrink: 0 }}>
                  {fileExt(doc.filename)}
                </span>

                {/* Tag chip: bg #F3F4F6, radius 999px, padding 4px 8px */}
                <div style={{ width: '136px', flexShrink: 0 }}>
                  {doc.sector && (
                    <span style={{
                      display: 'inline-block', padding: '4px 8px',
                      background: 'var(--c-bg-subtle)', borderRadius: '999px',
                      fontFamily: 'Inter', fontWeight: 500, fontSize: '0.6875rem', lineHeight: '13px', color: 'var(--c-text-2)',
                      textTransform: 'capitalize',
                    }}>
                      {doc.sector}
                    </span>
                  )}
                </div>

                {/* Source: Inter 400 12px #374151 */}
                <span style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.75rem', lineHeight: '15px', color: 'var(--c-text-2)', width: '78px', flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {doc.programme || '—'}
                </span>

                {/* Date: Inter 400 12px #6B7280 */}
                <span style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.75rem', lineHeight: '15px', color: 'var(--c-text-3)', width: '87px', flexShrink: 0 }}>
                  {fmtDate(doc.uploadedAt)}
                </span>

                {/* Status badge: bg #F0FDF4, radius 8px, padding 5px 8px */}
                <div style={{ width: '112px', flexShrink: 0 }}>
                  {(() => {
                    const s = statusDisplay(doc.syncStatus);
                    return (
                      <div style={{
                        display: 'inline-flex', flexDirection: 'row', alignItems: 'center',
                        padding: '5px 8px', gap: '5px',
                        background: s.bg, borderRadius: '8px',
                      }}>
                        <span style={{ display: 'flex', color: s.color }}>
                          <CheckCircleIcon className="w-[13px] h-[13px]" />
                        </span>
                        <span style={{
                          fontFamily: 'Inter', fontWeight: 500, fontSize: '0.75rem', lineHeight: '15px',
                          color: s.color,
                        }}>
                          {s.label}
                        </span>
                      </div>
                    );
                  })()}
                </div>

                {/* Three-dot actions menu */}
                <RowMenu
                  disabled={deleting}
                  onDelete={() => setPendingDelete([doc.documentId])}
                />
              </div>
            );
          })
        )}

        {/* Pagination: padding 16px 20px, height 64px */}
        <div style={{
          padding: '16px 20px', display: 'flex', flexDirection: 'row',
          justifyContent: 'space-between', alignItems: 'center', height: '64px', boxSizing: 'border-box',
        }}>
          <span style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.75rem', lineHeight: '15px', color: 'var(--c-text-3)' }}>
            Showing {rangeStart}–{rangeEnd} of {filtered.length} files
          </span>
          {totalPages > 1 && (
            <nav aria-label="Pagination" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
              <button
                onClick={() => setPage(currentPage - 1)}
                disabled={currentPage === 1}
                style={{
                  ...PAGE_BUTTON,
                  background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)',
                  color: 'var(--c-text-2)', cursor: currentPage === 1 ? 'not-allowed' : 'pointer',
                  opacity: currentPage === 1 ? 0.5 : 1,
                }}
              >
                Previous
              </button>
              {pageNumbers.map(p => (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  aria-current={p === currentPage ? 'page' : undefined}
                  style={{
                    ...PAGE_BUTTON,
                    background: p === currentPage ? '#4893EC' : 'var(--c-bg-card)',
                    border: p === currentPage ? 'none' : '1px solid var(--c-border-1)',
                    cursor: 'pointer',
                    fontWeight: p === currentPage ? 600 : 500,
                    color: p === currentPage ? '#FFFFFF' : 'var(--c-text-2)',
                  }}
                >
                  {p}
                </button>
              ))}
              <button
                onClick={() => setPage(currentPage + 1)}
                disabled={currentPage === totalPages}
                style={{
                  ...PAGE_BUTTON,
                  background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)',
                  color: 'var(--c-text-2)', cursor: currentPage === totalPages ? 'not-allowed' : 'pointer',
                  opacity: currentPage === totalPages ? 0.5 : 1,
                }}
              >
                Next
              </button>
            </nav>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={pendingDelete && pendingDelete.length > 1 ? `Delete ${pendingDelete.length} files?` : 'Delete file?'}
        message={
          <>
            <p style={{ margin: '0 0 8px' }}>
              This permanently removes {pendingDelete && pendingDelete.length > 1 ? 'these files' : 'this file'} and
              their search data. This cannot be undone.
            </p>
            <ul style={{ margin: 0, paddingLeft: '18px', maxHeight: '120px', overflowY: 'auto' }}>
              {pendingNames.map((n, i) => <li key={i} style={{ wordBreak: 'break-all' }}>{n}</li>)}
            </ul>
          </>
        }
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
