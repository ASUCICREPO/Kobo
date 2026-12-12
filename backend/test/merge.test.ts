import { mergeResults } from '../src/retrieval/merge';
import type { SearchResults } from '../src/retrieval/search';

const mockConfig = { minSystemResults: 2, minRelevanceThreshold: 0.3 };

function makeChunk(id: string, score: number, folder: 'system' | 'sector') {
  return {
    id,
    score,
    folder,
    metadata: { id, text: 'text', heading: 'h', folder, sector: 'wash', docType: 'questionnaire' as const, source: 'src', setting: 'any', programme: '', topics: '', year: '', passageType: 'question' as const },
  };
}

describe('mergeResults', () => {
  it('always includes system floor regardless of score', () => {
    const results: SearchResults = {
      system: [makeChunk('sys:0', 0.1, 'system'), makeChunk('sys:1', 0.05, 'system')],
      sector: [makeChunk('sec:0', 0.9, 'sector'), makeChunk('sec:1', 0.8, 'sector')],
    };
    const { results: items } = mergeResults(results, 10, mockConfig);
    const ids = items.map(r => r.id);
    expect(ids).toContain('sys:0');
    expect(ids).toContain('sys:1');
  });

  it('drops sector results below threshold', () => {
    const results: SearchResults = {
      system: [makeChunk('sys:0', 0.5, 'system'), makeChunk('sys:1', 0.4, 'system')],
      sector: [makeChunk('sec:low', 0.1, 'sector')],
    };
    const { results: items } = mergeResults(results, 10, mockConfig);
    expect(items.map(r => r.id)).not.toContain('sec:low');
  });

  it('sorts by score descending', () => {
    const results: SearchResults = {
      system: [makeChunk('sys:0', 0.6, 'system'), makeChunk('sys:1', 0.4, 'system')],
      sector: [makeChunk('sec:0', 0.95, 'sector'), makeChunk('sec:1', 0.75, 'sector')],
    };
    const { results: items } = mergeResults(results, 10, mockConfig);
    const scores = items.map(r => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('respects the cap', () => {
    const system = Array.from({ length: 3 }, (_, i) => makeChunk(`sys:${i}`, 0.9 - i * 0.1, 'system'));
    const sector = Array.from({ length: 5 }, (_, i) => makeChunk(`sec:${i}`, 0.85 - i * 0.1, 'sector'));
    const { results: items } = mergeResults({ system, sector }, 4, mockConfig);
    expect(items.length).toBe(4);
  });

  it('deduplicates when same id in both pools', () => {
    const results: SearchResults = {
      system: [makeChunk('shared:0', 0.8, 'system'), makeChunk('sys:1', 0.5, 'system')],
      sector: [makeChunk('shared:0', 0.7, 'sector')],
    };
    const { results: items } = mergeResults(results, 10, mockConfig);
    const ids = items.map(r => r.id);
    expect(ids.filter(id => id === 'shared:0').length).toBe(1);
  });
});
