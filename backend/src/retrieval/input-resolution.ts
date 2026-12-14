/**
 * Retrieval input validation and resolution (Phase 1).
 *
 * This module is the first stage of the Retrieval Path (see the design doc,
 * Retrieval Path > "Resolve defaults" node). It:
 *
 *  1. Validates the {@link RetrievalInput}: when the query is absent or blank
 *     it returns a validation error identifying the missing query, and no
 *     search is performed (Requirement 1.2).
 *  2. Resolves `enabledSectors` into an explicit sentinel: omitted => all
 *     sectors; `[]` => system only (no sector search); non-empty => restrict
 *     sector results to those sectors (Requirements 1.3, 1.4).
 *  3. Resolves the effective `maxResults`: omitted => the configured default
 *     (10); any value greater than the hard cap is clamped down to the cap
 *     (30) (Requirements 1.5, 4.3).
 *
 * Privacy rule (Requirement 3.9): the query text is NEVER logged or embedded
 * in any error or diagnostic output produced here. The validation error for a
 * missing query names only the missing field, never a query value.
 */

import type { Config } from '../config/config';
import type { RetrievalInput } from '../types';

/**
 * How the `enabledSectors` input was resolved.
 *
 * - `'all'`     — `enabledSectors` was omitted; search the System_Tier plus
 *                 every Sector_Tier (Requirements 1.3, 3.2).
 * - `'system-only'` — `enabledSectors` was an empty list; search the
 *                 System_Tier only, with no sector search (Requirements 1.4,
 *                 3.3).
 * - `'restricted'` — `enabledSectors` was non-empty; restrict Sector_Tier
 *                 results to the listed sectors (Requirements 3.4, 3.5).
 */
export type SectorScopeKind = 'all' | 'system-only' | 'restricted';

/**
 * The resolved sector scope. For the `'restricted'` kind the `sectors` field
 * carries the explicit, de-duplicated list of enabled sectors; for the other
 * kinds it is absent.
 */
export type SectorScope =
  | { kind: 'all' }
  | { kind: 'system-only' }
  | { kind: 'restricted'; sectors: string[] };

/**
 * A successfully validated and resolved retrieval input. The downstream
 * search stage consumes these resolved values rather than the raw input.
 */
export interface ResolvedRetrievalInput {
  /** The non-blank query text. Treated as sensitive — never log this. */
  query: string;
  /** The resolved sector scope (all / system-only / restricted). */
  sectorScope: SectorScope;
  /**
   * Effective maximum number of results: `min(requested or default, hardCap)`.
   */
  effectiveMaxResults: number;
  /**
   * Optional setting filter(s). A single entry triggers a filtered single-pass
   * sector search. Multiple entries trigger multi-pass retrieval — one search
   * per setting, results merged. Each pass always includes 'any'-setting docs.
   */
  settings?: string[];
  /**
   * Passage type filter. 'question' restricts the sector search to question
   * passages only. 'any' (default) returns all passage types.
   */
  passageType: 'question' | 'any';
  /**
   * Whether to run the system search and include system-tier (QMR) chunks.
   * Defaults to false — the system search is skipped unless explicitly requested.
   */
  includeSystemGuidance: boolean;
}

/** A validation error describing why an input could not be resolved. */
export interface RetrievalValidationError {
  /** The input field that failed validation. */
  field: 'query';
  /** A human-readable message that never contains the query text. */
  message: string;
}

/**
 * Discriminated result of {@link resolveRetrievalInput}: either a validated,
 * resolved input (`ok: true`) or a validation error (`ok: false`). Returning
 * the error rather than throwing lets the caller short-circuit without any
 * search being performed (Requirement 1.2).
 */
export type InputResolutionResult =
  | { ok: true; resolved: ResolvedRetrievalInput }
  | { ok: false; error: RetrievalValidationError };

/**
 * Validate and resolve a {@link RetrievalInput} against {@link Config}.
 *
 * Returns a validation error (no search performed) when the query is missing,
 * not a string, or blank (whitespace only). Otherwise returns the resolved
 * query, sector scope, and effective `maxResults`.
 *
 * Never logs or echoes the query text (Requirement 3.9).
 */
export function resolveRetrievalInput(
  input: RetrievalInput,
  config: Config,
): InputResolutionResult {
  // 1. Validate the query. Absent, non-string, or blank => validation error.
  //    The message names only the missing field, never a query value.
  if (typeof input.query !== 'string' || input.query.trim().length === 0) {
    return {
      ok: false,
      error: {
        field: 'query',
        message: 'Retrieval input is missing a query: `query` is required and must be a non-blank string.',
      },
    };
  }

  return {
    ok: true,
    resolved: {
      query: input.query,
      sectorScope: resolveSectorScope(input.enabledSectors),
      effectiveMaxResults: resolveMaxResults(input.maxResults, config),
      settings: input.settings && input.settings.length > 0
        ? input.settings
            .map(s => s.trim().toLowerCase())
            .filter(s => s.length > 0)
        : undefined,
      passageType: input.passageType === 'question' ? 'question' : 'any',
      includeSystemGuidance: input.includeSystemGuidance === true,
    },
  };
}

/**
 * Resolve the `enabledSectors` field into an explicit {@link SectorScope}:
 *
 * - omitted (`undefined`) => `{ kind: 'all' }` — all sectors (Requirement 1.3).
 * - `[]`                  => `{ kind: 'system-only' }` — System_Tier only
 *                            (Requirement 1.4).
 * - non-empty             => `{ kind: 'restricted', sectors }` with the list
 *                            trimmed of blanks and de-duplicated (order
 *                            preserved) (Requirements 3.4, 3.5).
 *
 * A non-empty list that contains only blank entries resolves to
 * `system-only`, since there is no concrete sector left to search.
 */
export function resolveSectorScope(enabledSectors: string[] | undefined): SectorScope {
  if (enabledSectors === undefined) {
    return { kind: 'all' };
  }

  if (enabledSectors.length === 0) {
    return { kind: 'system-only' };
  }

  // Normalize: drop blank entries and de-duplicate while preserving order.
  const seen = new Set<string>();
  const sectors: string[] = [];
  for (const raw of enabledSectors) {
    if (typeof raw !== 'string') {
      continue;
    }
    const sector = raw.trim().toLowerCase();
    if (sector.length === 0 || seen.has(sector)) {
      continue;
    }
    seen.add(sector);
    sectors.push(sector);
  }

  if (sectors.length === 0) {
    return { kind: 'system-only' };
  }

  return { kind: 'restricted', sectors };
}

/**
 * Resolve the effective `maxResults`:
 *
 * - omitted (`undefined`) => `config.maxResultsDefault` (10) (Requirement 1.5).
 * - any value greater than `config.maxResultsHardCap` (30) is clamped down to
 *   the cap (Requirement 4.3).
 *
 * A requested value at or below the cap is used as-is; a non-finite or
 * non-positive request falls back to the configured default so retrieval
 * always has a sensible positive cap.
 */
export function resolveMaxResults(
  maxResults: number | undefined,
  config: Config,
): number {
  if (maxResults === undefined || !Number.isFinite(maxResults) || maxResults <= 0) {
    return config.maxResultsDefault;
  }
  return Math.min(Math.floor(maxResults), config.maxResultsHardCap);
}
