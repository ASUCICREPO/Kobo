/**
 * Retrieval_Function — the Phase 1 entry point of the Retrieval Path.
 *
 * This module assembles the three already-implemented retrieval stages into a
 * single callable that mirrors the `RetrievalFunction` interface from the
 * design doc (Components and Interfaces > Retrieval Function). The interface is
 * deliberately identical to the one a future API wrapper would expose
 * (Requirement 1.7): a single `retrieve(input): Promise<RetrievalResult>` that
 * returns the `{ results: ResultItem[] }` envelope with uniformly shaped items.
 *
 * The pipeline (design doc, Retrieval Path):
 *
 *   1. {@link resolveRetrievalInput} — validate the input and resolve defaults
 *      (query required; `enabledSectors` omitted => all / `[]` => system only;
 *      effective `maxResults` = `min(requested or default, hardCap)`). A
 *      missing/blank query short-circuits with a validation error and NO search
 *      is performed (Requirement 1.2).
 *   2. {@link runSearches} — embed the query once, run the independent system
 *      search and the (conditional) sector search, and convert each distance to
 *      a similarity.
 *   3. {@link mergeResults} — reserve the system floor, apply the relevance
 *      threshold, merge, deterministically order, and apply the cap, producing
 *      the final `{ results }` envelope with uniform-shaped items (`id`, `text`,
 *      `folder`, `sector`, `docType`, `source`, `heading`, `score`)
 *      (Requirements 1.1, 1.6, 1.7).
 *
 * Dependency injection: `Config`, the {@link EmbeddingProvider}, and the
 * {@link VectorStore} are injected (constructor / factory), matching how
 * `search.ts` consumes them. This keeps the function testable with in-memory
 * stubs and lets a future API wrapper reuse the exact same assembled instance.
 *
 * Privacy rule (Requirement 3.9): the query text is NEVER logged here. The
 * stages this function composes already honor that rule; this module adds no
 * logging of its own and never echoes the query in any error.
 */

import type { Config } from '../config/config';
import type { EmbeddingProvider } from '../embedding/embedding-provider';
import type { VectorStore } from '../vectorstore/vector-store';
import type { RetrievalInput, RetrievalResult } from '../types';
import { resolveRetrievalInput } from './input-resolution';
import { runSearches } from './search';
import { mergeResults } from './merge';
import { rerankChunks } from './reranker';

/**
 * The Retrieval_Function contract. Identical to the interface a future API
 * wrapper would expose (Requirement 1.7): one async `retrieve` returning the
 * `{ results }` envelope.
 */
export interface RetrievalFunction {
  /**
   * Retrieve structured knowledge for a query. Returns the `{ results }`
   * envelope with uniformly shaped items regardless of `docType`
   * (Requirements 1.1, 1.6).
   */
  retrieve(input: RetrievalInput): Promise<RetrievalResult>;
}

/**
 * The injected dependencies the Retrieval_Function composes. Matches the shape
 * consumed by the underlying stages (`runSearches` takes the embedding
 * provider, vector store, and config).
 */
export interface RetrievalFunctionDependencies {
  config: Config;
  embeddingProvider: EmbeddingProvider;
  vectorStore: VectorStore;
  /**
   * Optional ARN of the Amazon Rerank foundation model. When set and
   * `passageType='question'`, the reranker is applied to sector candidates
   * before merging. Sourced from the `RERANKER_MODEL_ARN` Lambda env var.
   */
  rerankerModelArn?: string;
}

/**
 * Raised when the retrieval input fails validation (for example, a missing or
 * blank query). It carries the offending `field` and a message that never
 * contains the query text (Requirement 3.9). Thrown rather than returned so
 * the `retrieve` signature stays identical to a future API wrapper's.
 */
export class RetrievalValidationError extends Error {
  /** The input field that failed validation. */
  readonly field: 'query';

  constructor(field: 'query', message: string) {
    super(message);
    this.name = 'RetrievalValidationError';
    this.field = field;
  }
}

/**
 * Concrete Retrieval_Function. Construct it with the injected `Config`,
 * `EmbeddingProvider`, and `VectorStore`, then call `retrieve`.
 */
export class DefaultRetrievalFunction implements RetrievalFunction {
  private readonly config: Config;
  private readonly embeddingProvider: EmbeddingProvider;
  private readonly vectorStore: VectorStore;
  private readonly rerankerModelArn: string | undefined;

  constructor(deps: RetrievalFunctionDependencies) {
    this.config = deps.config;
    this.embeddingProvider = deps.embeddingProvider;
    this.vectorStore = deps.vectorStore;
    this.rerankerModelArn = deps.rerankerModelArn;
  }

  /**
   * Run the full retrieval pipeline for a single input.
   *
   * @throws {RetrievalValidationError} when the input has no usable query; no
   *         search is performed in that case (Requirement 1.2).
   */
  async retrieve(input: RetrievalInput): Promise<RetrievalResult> {
    // 1. Validate + resolve. A missing/blank query short-circuits here and no
    //    search is performed (Requirement 1.2).
    const resolution = resolveRetrievalInput(input, this.config);
    if (!resolution.ok) {
      throw new RetrievalValidationError(resolution.error.field, resolution.error.message);
    }
    const resolved = resolution.resolved;

    // 2. Two-search + scoring: embed once (query never logged), run the system
    //    search independently, run the sector search unless system-only, and
    //    convert each distance to a similarity.
    const searchResults = await runSearches(
      resolved,
      this.embeddingProvider,
      this.vectorStore,
      this.config,
    );

    // 2a. Optional reranking: when passageType='question' and a reranker model
    //     ARN is configured, rerank the sector candidate pool before merging.
    //     Skip when fallback was used (pool is unfiltered overview content —
    //     reranking general content adds cost without targeted benefit).
    //     System floor chunks bypass reranking entirely.
    let finalSearchResults = searchResults;
    if (
      resolved.passageType === 'question' &&
      this.config.rerankerEnabled &&
      this.rerankerModelArn &&
      !searchResults.fallbackUsed &&
      searchResults.sector.length > 0
    ) {
      const rerankedSector = await rerankChunks(
        resolved.query,
        searchResults.sector,
        this.rerankerModelArn,
        resolved.effectiveMaxResults,
      );
      finalSearchResults = { ...searchResults, sector: rerankedSector };
    }

    // 3. Merge / threshold / order / cap into the uniform `{ results }`
    //    envelope (Requirements 1.1, 1.6, 1.7).
    return mergeResults(finalSearchResults, resolved.effectiveMaxResults, this.config);
  }
}

/**
 * Factory mirroring the constructor. Returns the assembled Retrieval_Function
 * typed as the {@link RetrievalFunction} interface so callers (and a future API
 * wrapper) depend only on the contract, not the concrete class.
 */
export function createRetrievalFunction(
  deps: RetrievalFunctionDependencies,
): RetrievalFunction {
  return new DefaultRetrievalFunction(deps);
}
