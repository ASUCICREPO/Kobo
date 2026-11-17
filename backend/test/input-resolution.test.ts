import { resolveRetrievalInput, resolveSectorScope, resolveMaxResults } from '../src/retrieval/input-resolution';
import { defaultConfig } from '../src/config/config';

describe('resolveSectorScope', () => {
  it('returns all when enabledSectors is undefined', () => {
    expect(resolveSectorScope(undefined)).toEqual({ kind: 'all' });
  });

  it('returns system-only when enabledSectors is empty', () => {
    expect(resolveSectorScope([])).toEqual({ kind: 'system-only' });
  });

  it('returns restricted with normalised sectors', () => {
    const result = resolveSectorScope(['WASH', ' Food-Security ']);
    expect(result).toEqual({ kind: 'restricted', sectors: ['wash', 'food-security'] });
  });

  it('deduplicates sectors', () => {
    const result = resolveSectorScope(['wash', 'wash', 'food']);
    expect(result).toEqual({ kind: 'restricted', sectors: ['wash', 'food'] });
  });

  it('returns system-only when all entries are blank', () => {
    expect(resolveSectorScope(['', '  '])).toEqual({ kind: 'system-only' });
  });
});

describe('resolveMaxResults', () => {
  it('returns default when undefined', () => {
    expect(resolveMaxResults(undefined, defaultConfig)).toBe(defaultConfig.maxResultsDefault);
  });

  it('clamps to hard cap', () => {
    expect(resolveMaxResults(999, defaultConfig)).toBe(defaultConfig.maxResultsHardCap);
  });

  it('returns default for non-positive input', () => {
    expect(resolveMaxResults(0, defaultConfig)).toBe(defaultConfig.maxResultsDefault);
    expect(resolveMaxResults(-5, defaultConfig)).toBe(defaultConfig.maxResultsDefault);
  });

  it('returns exact value within range', () => {
    expect(resolveMaxResults(7, defaultConfig)).toBe(7);
  });
});

describe('resolveRetrievalInput', () => {
  const validInput = {
    query: 'standard water questions',
    enabledSectors: ['wash'],
    settings: ['household'],
    maxResults: 5,
  };

  it('returns ok for valid input', () => {
    const result = resolveRetrievalInput(validInput, defaultConfig);
    expect(result.ok).toBe(true);
  });

  it('returns error for missing query', () => {
    const result = resolveRetrievalInput({ ...validInput, query: '' }, defaultConfig);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.field).toBe('query');
  });

  it('returns error for whitespace-only query', () => {
    const result = resolveRetrievalInput({ ...validInput, query: '   ' }, defaultConfig);
    expect(result.ok).toBe(false);
  });

  it('lowercases settings', () => {
    const result = resolveRetrievalInput({ ...validInput, settings: ['Household', 'SCHOOL'] }, defaultConfig);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.resolved.settings).toEqual(['household', 'school']);
  });
});
