/**
 * Two-search + scoring stage of the Retrieval Path (Phase 1).
 *
 * This module is the second stage of the Retrieval Path (see the design doc,
 * Retrieval Path > "Two Searches" and "Score (Distance -> Similarity)"
 * sections). It consumes the already-resolved input produced by
 * {@link ResolvedRetrievalInput} (query, sector scope, effective maxResults)
 * and performs the vector searches, returning intermediate scored chunks for
 * the downstream merge/threshold/order/cap stage (task 13) to consume.
 *
 * What it does:
 *
 *  1. Embeds the query once via the configured {@link EmbeddingProvider}. The
 *     SAME configured provider is used by ingestion and retrieval
 *     (Requirement 2.3). A failure surfaces as a clear error (Requirement
 *     2.4). The query text is NEVER logged or embedded in any error message
 *     (privacy rule — Requirement 3.9).
 *  2. Runs the SYSTEM search, filtered to `folder = system`, with
 *     `topK = systemSearchTopK` (never below `minSystemResults`). It runs
 *     unconditionally and independently of the sector search, so the
 *     System_Tier is always searched (Requirements 3.1, 3.2, 3.3).
 *  3. Runs the SECTOR search, filtered to `folder = sector` (plus
 *     `sector IN enabledSectors` when the scope is `restricted`), with
 *     `topK = effectiveMaxResults`. It is SKIPPED when the enabled sectors
 *     resolve to empty (the `system-only` scope), yielding a system-only
 *     result set (Requirements 3.3, 3.4, 3.5).
 *  4. Converts each returned raw distance to a similarity so that higher
 *     always means more relevant, before any comparison downstream: cosine =>
 *     `1 - distance`; euclidean => a monotonically decreasing transform
 *     (`1 / (1 + distance)`) (Score section of the design doc).
 *
 * Each returned {@link ScoredChunk} preserves whether it came from the system
 * or the sector search (via `folder`) so the merge stage can reserve the
 * system floor (`minSystemResults`) before applying the threshold and cap.
 */

import type { Config } from '../config/config';
import type { EmbeddingProvider } from '../embedding/embedding-provider';
import type {
  VectorStore,
  VectorQueryFilter,
  VectorQueryResult,
} from '../vectorstore/vector-store';
import type { KnowledgeRecordMetadata } from '../types';
import type { ResolvedRetrievalInput } from './input-resolution';

/**
 * An intermediate scored chunk produced by the two-search stage, carrying the
 * similarity `score` (higher is better — already converted from the raw
 * distance) and the full record metadata. `folder` distinguishes a chunk from
 * the system search (`'system'`) from one from the sector search (`'sector'`)
 * so the downstream merge/floor stage can reserve the System_Tier floor before
 * thresholding and capping.
 */
export interface ScoredChunk {
  /** The chunk id. */
  id: string;
  /** Similarity (higher is better), converted from the raw distance. */
  score: number;
  /**
   * Which search produced this chunk: `'system'` from the system search,
   * `'sector'` from the sector search. Mirrors `metadata.folder`, surfaced at
   * the top level so the merge stage does not have to reach into metadata.
   */
  folder: 'system' | 'sector';
  /** The full record metadata returned by the vector store. */
  metadata: KnowledgeRecordMetadata;
}

/** The two result pools returned by {@link runSearches}. */
export interface SearchResults {
  /**
   * Chunks from the SYSTEM search (`folder = system`). Always populated by a
   * search that runs independently of the sector search.
   */
  system: ScoredChunk[];
  /**
   * Chunks from the SECTOR search (`folder = sector`). Empty when the sector
   * search was skipped (the `system-only` scope).
   */
  sector: ScoredChunk[];
  /**
   * Set to true when `passageType: 'question'` was requested but the filtered
   * sector search returned zero results, triggering an automatic fallback to
   * the unfiltered sector search.
   */
  fallbackUsed?: boolean;
}

/**
 * Run the two searches and score their results.
 *
 * Embeds the query once (clear error on failure, query text never logged),
 * runs the system search unconditionally, runs the sector search unless the
 * scope is `system-only`, and converts every raw distance to a similarity.
 *
 * The caller is expected to pass the already-resolved input (from
 * {@link resolveRetrievalInput}); this stage never re-resolves or re-validates.
 */
export async function runSearches(
  resolved: ResolvedRetrievalInput,
  embeddingProvider: EmbeddingProvider,
  vectorStore: VectorStore,
  config: Config,
): Promise<SearchResults> {
  // 1. Embed the query once. Any failure surfaces as a clear error whose
  //    message never contains the query text (Requirements 2.4, 3.9).
  const vector = await embedQuery(resolved.query, embeddingProvider);

  // 2. System search: runs only when includeSystemGuidance is true.
  //    When false (the default) the system pool is empty, the floor is 0,
  //    and no QMR chunks appear in results unless explicitly requested.
  const systemTopK = Math.max(config.systemSearchTopK, config.minSystemResults);
  const systemRaw = resolved.includeSystemGuidance
    ? await vectorStore.query({ vector, filter: { folder: 'system' }, topK: systemTopK })
    : [];

  // 3. Sector search: single-pass or multi-pass, with optional passageType filter.
  //    When reranking is enabled and passageType='question', fetch a larger
  //    candidate pool (rerankerCandidates = 30) so the reranker has more to
  //    work with. Otherwise use effectiveMaxResults.
  const sectorTopK =
    resolved.passageType === 'question' && config.rerankerEnabled
      ? config.rerankerCandidates
      : resolved.effectiveMaxResults;

  const sectorRaw = await runSectorSearch(resolved, vector, vectorStore, sectorTopK);

  // 4. Convert each raw distance to a similarity so higher means more relevant.
  //    If passageType:'question' was requested but the filtered sector results
  //    are empty, fall back to unfiltered and set fallbackUsed:true.
  const sectorScored = sectorRaw.map((r) => toScoredChunk(r, 'sector', config.distanceMetric));

  if (resolved.passageType === 'question' && sectorScored.length === 0) {
    // Fallback: re-run the sector search without the passageType filter
    const fallbackResolved = { ...resolved, passageType: 'any' as const };
    const fallbackResults = await runSectorSearch(
      fallbackResolved, vector, vectorStore, sectorTopK,
    );
    return {
      system: systemRaw.map((r) => toScoredChunk(r, 'system', config.distanceMetric)),
      sector: fallbackResults.map((r) => toScoredChunk(r, 'sector', config.distanceMetric)),
      fallbackUsed: true,
    };
  }

  return {
    system: systemRaw.map((r) => toScoredChunk(r, 'system', config.distanceMetric)),
    sector: sectorScored,
    fallbackUsed: false,
  };
}

/**
 * Embed the query via the configured provider. Wraps any embedding failure in
 * a clear, descriptive error. The error message deliberately omits the query
 * text so the sensitive query never leaks into logs or error output
 * (Requirements 2.4, 3.9).
 */
async function embedQuery(
  query: string,
  embeddingProvider: EmbeddingProvider,
): Promise<number[]> {
  try {
    return await embeddingProvider.embed(query);
  } catch (cause) {
    // Never include `query` in the message — honor the privacy rule.
    throw new Error(
      `Failed to embed the retrieval query with embedding model ` +
        `"${embeddingProvider.modelId}". The query could not be converted to ` +
        `a vector, so no search was performed.`,
      { cause },
    );
  }
}

/**
 * Build the sector-search filter for single-pass retrieval.
 * Uses the first entry in `resolved.settings` (if any) as the setting filter.
 */
function buildSectorFilter(resolved: ResolvedRetrievalInput): VectorQueryFilter | null {
  const scope = resolved.sectorScope;
  const firstSetting = resolved.settings?.[0];
  const settingFilter = firstSetting ? { $in: [firstSetting, 'any'] } : undefined;
  const passageFilter: Partial<VectorQueryFilter> = resolved.passageType === 'question'
    ? { passageType: 'question' }
    : {};

  switch (scope.kind) {
    case 'system-only':
      return null;
    case 'all':
      return settingFilter
        ? { folder: 'sector', setting: settingFilter, ...passageFilter }
        : { folder: 'sector', ...passageFilter };
    case 'restricted':
      return settingFilter
        ? { folder: 'sector', sector: { $in: scope.sectors }, setting: settingFilter, ...passageFilter }
        : { folder: 'sector', sector: { $in: scope.sectors }, ...passageFilter };
  }
}

/**
 * Build the sector-search filter for one pass in multi-pass retrieval,
 * always including `'any'`-setting documents alongside the target setting.
 */
function buildSectorFilterForSetting(
  resolved: ResolvedRetrievalInput,
  setting: string,
): VectorQueryFilter | null {
  const scope = resolved.sectorScope;
  const settingFilter = { $in: [setting, 'any'] };
  const passageFilter: Partial<VectorQueryFilter> = resolved.passageType === 'question'
    ? { passageType: 'question' }
    : {};

  switch (scope.kind) {
    case 'system-only':
      return null;
    case 'all':
      return { folder: 'sector', setting: settingFilter, ...passageFilter };
    case 'restricted':
      return { folder: 'sector', sector: { $in: scope.sectors }, setting: settingFilter, ...passageFilter };
  }
}

/**
 * Run sector searches (single- or multi-pass) for a given resolved input,
 * returning raw VectorQueryResults. Used by the fallback path.
 *
 * @param topK  Number of candidates to request from the vector store.
 *              Callers pass either effectiveMaxResults or rerankerCandidates.
 */
async function runSectorSearch(
  resolved: ResolvedRetrievalInput,
  vector: number[],
  vectorStore: VectorStore,
  topK: number,
): Promise<VectorQueryResult[]> {
  const settings = resolved.settings;
  if (settings && settings.length > 1) {
    const passes = await Promise.all(
      settings.map((setting) => {
        const filter = buildSectorFilterForSetting(resolved, setting);
        if (filter === null) return Promise.resolve<VectorQueryResult[]>([]);
        return vectorStore.query({ vector, filter, topK });
      }),
    );
    const byId = new Map<string, VectorQueryResult>();
    for (const pass of passes) {
      for (const r of pass) {
        const existing = byId.get(r.id);
        if (!existing || r.distance < existing.distance) byId.set(r.id, r);
      }
    }
    return Array.from(byId.values());
  } else {
    const sectorFilter = buildSectorFilter(resolved);
    return sectorFilter === null
      ? []
      : vectorStore.query({ vector, filter: sectorFilter, topK });
  }
}

/**
 * Convert a raw {@link VectorQueryResult} into a {@link ScoredChunk}, turning
 * the store's distance into a similarity via {@link distanceToSimilarity}.
 */
function toScoredChunk(
  result: VectorQueryResult,
  folder: 'system' | 'sector',
  distanceMetric: Config['distanceMetric'],
): ScoredChunk {
  return {
    id: result.id,
    score: distanceToSimilarity(result.distance, distanceMetric),
    folder,
    metadata: result.metadata,
  };
}

/**
 * Convert a raw distance from the vector store into a similarity where higher
 * always means more relevant, so results can be thresholded and ordered
 * consistently downstream:
 *
 * - `cosine`:    `similarity = 1 - distance` (cosine distance in `[0, 2]` maps
 *                to similarity in `[-1, 1]`, higher = more similar).
 * - `euclidean`: `similarity = 1 / (1 + distance)`, a monotonically decreasing
 *                transform of a non-negative distance (distance `0` => `1`,
 *                larger distances => smaller positive similarities), chosen so
 *                higher always means more relevant.
 */
export function distanceToSimilarity(
  distance: number,
  distanceMetric: Config['distanceMetric'],
): number {
  if (distanceMetric === 'euclidean') {
    return 1 / (1 + distance);
  }
  // cosine
  return 1 - distance;
}
