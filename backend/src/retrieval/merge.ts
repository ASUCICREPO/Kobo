/**
 * Merge, threshold, order, and cap stage of the Retrieval Path (Phase 1).
 *
 * This module is the THIRD stage of the Retrieval Path (see the design doc,
 * Retrieval Path > "Ordering of Threshold, Merge, and Cap"). It consumes the
 * two scored pools produced by the two-search stage ({@link SearchResults} from
 * `./search`) and produces the final {@link RetrievalResult} envelope.
 *
 * The ordering of operations is fixed so the output is fully deterministic
 * (Requirement 4). Given the already-scored system and sector pools and the
 * resolved effective `maxResults`, this stage:
 *
 *  1. Reserves the SYSTEM FLOOR — the top `minSystemResults` system chunks
 *     (by score desc, ties by id asc). The floor is EXEMPT from the relevance
 *     threshold, so the guaranteed ethical system results are never dropped
 *     for scoring low (Requirements 3.8, 5.4). The floor confers two
 *     protections only — exemption from the threshold, and survival of the cap
 *     — NOT a position in the output: floor chunks are ordered purely by their
 *     score like every other chunk (see step 4).
 *  2. Applies the `Min_Relevance_Threshold` to everything NOT in the floor:
 *     every sector result, and every system result beyond the reserved floor,
 *     whose score is below the threshold is dropped (Requirements 3.6, 3.7).
 *  3. Merges the reserved floor with the thresholded pool, de-duplicating by
 *     id so a chunk that appears in both (the floor wins) is not counted
 *     twice.
 *  4. Performs ONE global stable sort of the entire merged list by score
 *     descending, ties broken by `id` ascending, so identical inputs always
 *     produce identical ordered output (Requirement 4.2). Floor chunks are
 *     sorted together with everything else — they are not kept as a prefix.
 *  5. Applies the `Max_Results` cap by RETAINING the floor and dropping the
 *     lowest-ranked NON-FLOOR chunks first, so the guaranteed system floor is
 *     never dropped in favor of sector results. When the cap is smaller than
 *     the floor itself, the top `cap` floor chunks (by the global sort order)
 *     fill every slot and no non-floor chunk appears. Survivors keep the
 *     global sort order from step 4 (Requirements 4.1, 4.3, 5.1, 5.3).
 *  6. Maps each surviving {@link ScoredChunk} to a uniform {@link ResultItem}.
 *
 * Privacy rule (Requirement 3.9): this stage has no access to the query text
 * and never logs anything, so there is nothing sensitive to leak here.
 */

import type { Config } from '../config/config';
import type { ResultItem, RetrievalResult } from '../types';
import type { ScoredChunk, SearchResults } from './search';

/**
 * The subset of {@link Config} this stage reads. Accepting a narrow shape (and
 * a full `Config` satisfies it) keeps the dependency explicit: the merge stage
 * only cares about the system floor size and the relevance threshold.
 */
export type MergeConfig = Pick<Config, 'minSystemResults' | 'minRelevanceThreshold'>;

/**
 * Merge the two search pools into the final {@link RetrievalResult}.
 *
 * @param searchResults      The scored system and sector pools from the
 *                           two-search stage. Scores are similarities (higher
 *                           is better), already converted from raw distances.
 * @param effectiveMaxResults The resolved cap (`min(requested or default, 30)`)
 *                           from the input-resolution stage. Passed in rather
 *                           than re-resolved here (Requirements 4.1, 4.3).
 * @param config             Supplies `minSystemResults` (the floor size) and
 *                           `minRelevanceThreshold`.
 * @returns The `{ results }` envelope with uniformly shaped items, globally
 *          ordered by score desc / id asc and capped, with the system floor
 *          retained under the cap ahead of any non-floor chunk.
 */
export function mergeResults(
  searchResults: SearchResults,
  effectiveMaxResults: number,
  config: MergeConfig,
): RetrievalResult {  // 1. Reserve the system floor: the top `minSystemResults` system chunks by
  //    the deterministic order (score desc, ties by id asc). Fewer than
  //    `minSystemResults` system chunks => reserve whatever exists. The floor
  //    is exempt from the threshold and is retained under the cap, but it is
  //    NOT positioned first — floor chunks are ordered by score like any other
  //    chunk (Requirements 3.8, 5.4).
  const orderedSystem = [...searchResults.system].sort(compareScoredChunks);
  const floorSize = Math.max(0, Math.floor(config.minSystemResults));
  const floor = orderedSystem.slice(0, floorSize);
  const systemBeyondFloor = orderedSystem.slice(floorSize);

  // Ids already claimed by the floor — the floor wins over any duplicate that
  // might otherwise reappear in the thresholded pool (step 3 dedupe) and marks
  // which chunks are protected from cap eviction (step 5).
  const floorIds = new Set(floor.map((chunk) => chunk.id));

  // 2. Apply the threshold to everything NOT in the floor: all sector results
  //    and all system results beyond the reserved floor. Drop any whose score
  //    is below `minRelevanceThreshold` (Requirements 3.6, 3.7).
  const threshold = config.minRelevanceThreshold;
  const thresholdedPool = [...systemBeyondFloor, ...searchResults.sector].filter(
    (chunk) => chunk.score >= threshold,
  );

  // 3. Merge the floor with the thresholded pool, de-duplicating by id so a
  //    chunk present in both is counted once (the floor copy wins). A chunk
  //    can appear twice only if the same id surfaced in both search pools.
  const remainder = thresholdedPool.filter((chunk) => !floorIds.has(chunk.id));
  const merged = [...floor, ...remainder];

  // 4. ONE global stable sort of the ENTIRE merged list by score desc, ties by
  //    id asc, so identical inputs produce identical ordered output and the
  //    floor is positioned purely by score (Requirement 4.2).
  const ordered = [...merged].sort(compareScoredChunks);

  // 5. Apply the cap by retaining the floor and dropping the lowest-ranked
  //    non-floor chunks first (Requirements 4.1, 5.1, 5.3). Compute the set of
  //    ids to KEEP, then filter the globally-sorted list to that set so the
  //    survivors stay in global sort order:
  //      - cap >= floorSize: keep every floor id plus the top (cap - floorSize)
  //        non-floor ids by the sorted order.
  //      - cap <  floorSize: keep only the top `cap` floor ids by the sorted
  //        order (no non-floor chunk survives).
  //    A non-positive cap yields an empty result set.
  const cap = Math.max(0, Math.floor(effectiveMaxResults));
  const keep = new Set<string>();
  if (cap < floorIds.size) {
    // Cap is below the floor size: fill every slot with the top-ranked floor
    // chunks, in global sort order. No non-floor chunk is admitted.
    for (const chunk of ordered) {
      if (keep.size >= cap) break;
      if (floorIds.has(chunk.id)) keep.add(chunk.id);
    }
  } else {
    // Keep all floor chunks, then fill the remaining capacity from the
    // highest-ranked non-floor chunks in global sort order.
    for (const id of floorIds) keep.add(id);
    const nonFloorBudget = cap - floorIds.size;
    let admitted = 0;
    for (const chunk of ordered) {
      if (admitted >= nonFloorBudget) break;
      if (!floorIds.has(chunk.id)) {
        keep.add(chunk.id);
        admitted++;
      }
    }
  }
  const capped = ordered.filter((chunk) => keep.has(chunk.id));

  // 6. Map each surviving scored chunk to the uniform result item shape.
  return {
    results: capped.map(toResultItem),
    ...(searchResults.fallbackUsed ? { fallbackUsed: true } : {}),
  };
}

/**
 * Deterministic comparator for {@link ScoredChunk}: score descending, with
 * ties broken by `id` ascending (Requirement 4.2). Used both to order the
 * system pool when reserving the floor and for the single global sort of the
 * merged list.
 *
 * `id` comparison uses the default lexicographic order; chunk ids follow the
 * stable Chunk ID Rule (`fileId:zero-padded-index`), so the tie-break is
 * well-defined and reproducible.
 */
function compareScoredChunks(a: ScoredChunk, b: ScoredChunk): number {
  if (a.score !== b.score) {
    return b.score - a.score; // higher score first
  }
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * Map a {@link ScoredChunk} to the uniform {@link ResultItem} shape: `id`,
 * `folder`, and `score` come from the chunk; `text`, `sector`, `docType`,
 * `source`, and `heading` are pulled from the chunk metadata. The shape is
 * identical for every result regardless of `docType` (Requirement 1.6).
 */
function toResultItem(chunk: ScoredChunk): ResultItem {
  const { metadata } = chunk;
  return {
    id: chunk.id,
    text: metadata.text,
    folder: chunk.folder,
    sector: metadata.sector,
    docType: metadata.docType,
    source: metadata.source,
    heading: metadata.heading,
    score: chunk.score,
    setting: metadata.setting,
    programme: metadata.programme,
    topics: metadata.topics,
    year: metadata.year,
  };
}