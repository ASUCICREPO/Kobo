'use client';

import { useState } from 'react';
import { apiRequest } from '../../lib/apiClient';
import { ENDPOINTS } from '../../config/api';
import { SECTORS, SectorOption } from '../../config/sectors';

/* ── Types ────────────────────────────────────────────────────────────── */
interface ResultItem {
  id: string;
  text: string;
  heading: string;
  score: number;
  folder: 'system' | 'sector';
  sector: string;
  docType: string;
  source: string;
  setting: string;
  programme: string;
  topics: string;
  year: string;
}

/* ── Constants ─────────────────────────────────────────────────────────── */
const SETTINGS = ['household', 'school', 'health-facility', 'emergency', 'provider'];
// Matches the backend cap on /retrieve maxResults.
const MAX_RESULTS_LIMIT = 30;

/* ── Helpers ───────────────────────────────────────────────────────────── */
function scorePct(score: number): number {
  return Math.round(Math.min(score, 1) * 100);
}

function scoreColor(score: number): string {
  const pct = scorePct(score);
  if (pct >= 75) return '#15803D';
  if (pct >= 50) return '#D97706';
  return '#DC2626';
}

function scoreBg(score: number): string {
  const pct = scorePct(score);
  if (pct >= 75) return '#F0FDF4';
  if (pct >= 50) return '#FFF7ED';
  return '#FEF2F2';
}

/* ── SelectField shared component ─────────────────────────────────────── */
const SELECT_STYLE: React.CSSProperties = {
  boxSizing: 'border-box', width: '100%', height: '41px',
  padding: '0 36px 0 12px', border: '1px solid var(--c-border-1)',
  borderRadius: '10px',
  fontFamily: 'Inter, sans-serif', fontWeight: 400, fontSize: '0.875rem',
  lineHeight: '20px', color: 'var(--c-text-1)',
  background: 'var(--c-bg-card)', outline: 'none', cursor: 'pointer',
  appearance: 'none' as const, WebkitAppearance: 'none' as const,
};

function SelectField({ id, label, required, value, onChange, options, placeholder }: {
  id: string; label: string; required?: boolean; value: string;
  onChange: (v: string) => void; options: (string | SectorOption)[]; placeholder: string;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <label htmlFor={id} style={{ fontFamily: 'Inter, sans-serif', fontWeight: 500, fontSize: '0.875rem', color: 'var(--c-text-heading)' }}>
        {label} {required && <span style={{ color: '#EF4444' }}>*</span>}
      </label>
      <div style={{ position: 'relative' }}>
        <select id={id} value={value} onChange={e => onChange(e.target.value)} style={SELECT_STYLE}>
          <option value="">{placeholder}</option>
          {options.map(o => {
            const opt = typeof o === 'string' ? { value: o, label: o } : o;
            return <option key={opt.value} value={opt.value} style={{ textTransform: 'capitalize' }}>{opt.label}</option>;
          })}
        </select>
        <div style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>
          <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="var(--c-text-3)" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
          </svg>
        </div>
      </div>
    </div>
  );
}

/* ── Result card ──────────────────────────────────────────────────────── */
function ResultCard({ item, rank }: { item: ResultItem; rank: number }) {
  const [expanded, setExpanded] = useState(false);
  const pct = scorePct(item.score);
  const truncated = item.text.length > 300 && !expanded;
  const displayText = truncated ? item.text.slice(0, 300) + '…' : item.text;

  return (
    <div style={{
      boxSizing: 'border-box',
      background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)',
      borderRadius: '12px', padding: '20px',
      display: 'flex', flexDirection: 'column', gap: '12px',
    }}>
      {/* Top row: rank + heading + score + folder badge */}
      <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'flex-start', gap: '12px' }}>
        {/* Rank circle */}
        <div style={{
          width: '28px', height: '28px', borderRadius: '50%',
          background: 'var(--c-bg-subtle)', flexShrink: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'Inter', fontWeight: 600, fontSize: '0.75rem', color: 'var(--c-text-3)',
        }}>
          {rank}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          {/* Heading */}
          <p style={{ margin: 0, fontFamily: 'Inter', fontWeight: 600, fontSize: '0.875rem', color: 'var(--c-text-1)', lineHeight: '20px' }}>
            {item.heading || '(no heading)'}
          </p>
          {/* Source + docType */}
          <p style={{ margin: '2px 0 0', fontFamily: 'Inter', fontWeight: 400, fontSize: '0.75rem', color: 'var(--c-text-3)' }}>
            {item.source}{item.programme && item.programme !== item.source ? ` · ${item.programme}` : ''}{item.year ? ` · ${item.year}` : ''}
          </p>
        </div>

        {/* Score badge */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: '5px',
          padding: '4px 10px', borderRadius: '8px',
          background: scoreBg(item.score), flexShrink: 0,
        }}>
          <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke={scoreColor(item.score)} strokeWidth={1.7}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '0.75rem', color: scoreColor(item.score) }}>
            {pct}%
          </span>
        </div>

        {/* Folder badge */}
        <span style={{
          padding: '3px 8px', borderRadius: '6px', flexShrink: 0,
          background: item.folder === 'system' ? '#F3F4F6' : '#EFF6FF',
          color: item.folder === 'system' ? 'var(--c-text-3)' : '#4994EC',
          fontFamily: 'Inter', fontWeight: 500, fontSize: '0.6875rem', letterSpacing: '0.03em',
          textTransform: 'uppercase' as const,
        }}>
          {item.folder}
        </span>
      </div>

      {/* Chunk text */}
      <div style={{
        background: 'var(--c-bg-alt)', borderRadius: '8px', padding: '12px 14px',
        fontFamily: 'Inter, sans-serif', fontWeight: 400, fontSize: '0.8125rem',
        lineHeight: '20px', color: 'var(--c-text-2)', whiteSpace: 'pre-wrap',
      }}>
        {displayText}
        {item.text.length > 300 && (
          <button
            onClick={() => setExpanded(e => !e)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#4893EC', fontFamily: 'Inter', fontWeight: 500, fontSize: '0.8125rem', padding: '0 0 0 4px' }}
          >
            {expanded ? 'Show less' : 'Show more'}
          </button>
        )}
      </div>

      {/* Metadata chips */}
      <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: '6px' }}>
        {[
          { label: item.setting,  color: '#374151' },
          { label: item.sector,   color: '#374151' },
          { label: item.docType,  color: '#374151' },
          ...(item.topics ? item.topics.split(',').map(t => ({ label: t.trim(), color: '#374151' })) : []),
        ].filter(t => t.label).map((tag, i) => (
          <span key={i} style={{
            padding: '3px 8px', borderRadius: '999px',
            background: 'var(--c-bg-subtle)',
            fontFamily: 'Inter', fontWeight: 500, fontSize: '0.6875rem', color: 'var(--c-text-2)',
            textTransform: 'capitalize' as const,
          }}>
            {tag.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ── Main page ─────────────────────────────────────────────────────────── */
export default function SearchPage() {
  const [query, setQuery]       = useState('');
  const [setting, setSetting]   = useState('');
  const [sector, setSector]     = useState('');
  const [maxResults, setMaxResults] = useState(10);
  const [loading, setLoading]   = useState(false);
  const [results, setResults]   = useState<ResultItem[] | null>(null);
  const [error, setError]       = useState('');
  const [lastQuery, setLastQuery] = useState('');

  const canSearch = query.trim().length > 0 && setting !== '' && sector !== '';

  const handleSearch = async () => {
    if (!canSearch) return;
    setLoading(true);
    setError('');
    setResults(null);
    setLastQuery(query.trim());

    try {
      const body: Record<string, unknown> = {
        query:      query.trim(),
        sector,
        settings:   [setting],
        maxResults,
      };

      const data = await apiRequest<{ results: ResultItem[] }>(
        ENDPOINTS.retrieve,
        { method: 'POST', body },
      );
      setResults(data.results ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retrieval failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* Page header */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <h1 style={{ fontFamily: 'Inter', fontWeight: 700, fontSize: '1.5rem', lineHeight: '29px', color: 'var(--c-text-1)', margin: 0 }}>
          Search Knowledge
        </h1>
        <p style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.9375rem', lineHeight: '18px', color: 'var(--c-text-3)', margin: 0 }}>
          Test the retrieval pipeline against the knowledge base. Setting is required to scope results to the correct deployment context.
        </p>
      </div>

      {/* Query + filters card */}
      <div style={{
        background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)',
        borderRadius: '16px', padding: '24px',
        display: 'flex', flexDirection: 'column', gap: '20px',
      }}>
        {/* Query textarea */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <label htmlFor="search-query" style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '0.875rem', color: 'var(--c-text-heading)' }}>
            Query <span style={{ color: '#EF4444' }}>*</span>
          </label>
          <textarea
            id="search-query"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handleSearch(); }}
            placeholder="e.g. What are the indicators for assessing drinking water access in households?"
            rows={3}
            style={{
              boxSizing: 'border-box', width: '100%',
              padding: '12px', border: '1px solid var(--c-border-1)',
              borderRadius: '10px', resize: 'vertical' as const,
              fontFamily: 'Inter, sans-serif', fontWeight: 400, fontSize: '0.875rem',
              lineHeight: '20px', color: 'var(--c-text-1)',
              background: 'var(--c-bg-card)', outline: 'none',
            }}
            onFocus={e => (e.currentTarget.style.borderColor = '#4893EC')}
            onBlur={e => (e.currentTarget.style.borderColor = 'var(--c-border-1)')}
          />
          <span style={{ fontFamily: 'Inter', fontSize: '0.75rem', color: 'var(--c-text-3)' }}>
            Tip: Cmd+Enter to search
          </span>
        </div>

        {/* Filters row */}
        <div style={{ display: 'flex', flexDirection: 'row', gap: '16px' }}>
          {/* Setting — required */}
          <div style={{ flex: 1 }}>
            <SelectField
              id="search-setting" label="Setting" required
              value={setting}
              onChange={setSetting}
              options={SETTINGS}
              placeholder="Select a setting…"
            />
          </div>

          {/* Sector — required */}
          <div style={{ flex: 1 }}>
            <SelectField
              id="search-sector" label="Sector" required
              value={sector}
              onChange={setSector}
              options={SECTORS}
              placeholder="Select a sector…"
            />
          </div>

          {/* Max results */}
          <div style={{ width: '120px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label htmlFor="search-max" style={{ fontFamily: 'Inter', fontWeight: 500, fontSize: '0.875rem', color: 'var(--c-text-heading)' }}>
              Max results
            </label>
            <input
              id="search-max"
              type="number"
              min={1} max={MAX_RESULTS_LIMIT}
              value={maxResults}
              onChange={e => setMaxResults(Math.min(MAX_RESULTS_LIMIT, Math.max(1, Number(e.target.value) || 1)))}
              style={{
                boxSizing: 'border-box', width: '100%', height: '41px',
                padding: '0 12px', border: '1px solid var(--c-border-1)',
                borderRadius: '10px',
                fontFamily: 'Inter', fontWeight: 400, fontSize: '0.875rem',
                color: 'var(--c-text-1)', background: 'var(--c-bg-card)', outline: 'none',
              }}
              onFocus={e => (e.currentTarget.style.borderColor = '#4893EC')}
              onBlur={e => (e.currentTarget.style.borderColor = 'var(--c-border-1)')}
            />
          </div>
        </div>

        {/* Action buttons row */}
        <div style={{ display: 'flex', flexDirection: 'row', justifyContent: 'flex-end', gap: '10px' }}>
          {/* Clear — only visible once there's something to clear */}
          {(query || setting || sector || results !== null) && (
            <button
              onClick={() => {
                setQuery('');
                setSetting('');
                setSector('');
                setMaxResults(10);
                setResults(null);
                setError('');
                setLastQuery('');
              }}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                padding: '0 18px', height: '42px',
                background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)',
                borderRadius: '10px', cursor: 'pointer',
                fontFamily: 'Inter', fontWeight: 500, fontSize: '0.875rem',
                color: 'var(--c-text-2)', whiteSpace: 'nowrap',
              }}
              onMouseEnter={e => (e.currentTarget.style.background = 'var(--c-bg-subtle)')}
              onMouseLeave={e => (e.currentTarget.style.background = 'var(--c-bg-card)')}
            >
              Clear
            </button>
          )}

          <button
            onClick={handleSearch}
            disabled={!canSearch || loading}
            style={{
              display: 'flex', alignItems: 'center', gap: '8px',
              padding: '0 24px', height: '42px',
              background: !canSearch || loading ? '#A5C8F5' : '#4893EC',
              border: 'none', borderRadius: '10px',
              cursor: !canSearch || loading ? 'not-allowed' : 'pointer',
              fontFamily: 'Inter', fontWeight: 600, fontSize: '0.875rem',
              color: '#FFFFFF', whiteSpace: 'nowrap',
            }}
          >
            {loading ? 'Searching…' : 'Search'}
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div style={{
          padding: '12px 16px', background: '#FEF2F2', border: '1px solid #FECACA',
          borderRadius: '10px', fontFamily: 'Inter', fontSize: '0.875rem', color: '#DC2626',
        }}>
          {error}
        </div>
      )}

      {/* Results */}
      {results !== null && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Results header */}
          <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontFamily: 'Inter', fontWeight: 600, fontSize: '1.125rem', color: 'var(--c-text-1)' }}>
              {results.length === 0 ? 'No results' : `${results.length} result${results.length !== 1 ? 's' : ''}`}
            </span>
            {results.length > 0 && (
              <span style={{ fontFamily: 'Inter', fontWeight: 400, fontSize: '0.875rem', color: 'var(--c-text-3)' }}>
                for "{lastQuery}" · {setting}
                {sector ? ` · ${sector}` : ''}
              </span>
            )}
          </div>

          {results.length === 0 ? (
            <div style={{
              background: 'var(--c-bg-card)', border: '1px solid var(--c-border-1)',
              borderRadius: '12px', padding: '40px',
              textAlign: 'center', fontFamily: 'Inter', fontSize: '0.875rem', color: 'var(--c-text-3)',
            }}>
              No chunks matched. Try a different query or setting.
            </div>
          ) : (
            results.map((item, i) => (
              <ResultCard key={item.id} item={item} rank={i + 1} />
            ))
          )}
        </div>
      )}

      {/* Spin keyframe */}
      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
