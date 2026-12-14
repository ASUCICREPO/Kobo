/**
 * Config module for the Kobo RAG Knowledge Retrieval component (Phase 1).
 *
 * A single configuration object read by both the ingestion path and the
 * retrieval path so the two stay aligned. It holds the embedding model
 * identity and dimension, the distance metric, the derived index name,
 * chunking sizes, result caps, the system-results floor, the per-search topK
 * values, and the relevance threshold.
 *
 * Mirrors the Components and Interfaces > Config section of the design doc.
 */

/**
 * The embedding model identifier used by the default Bedrock Titan provider.
 * The `indexName` is derived from this id and the dimension, so switching the
 * embedding model implies a new index (S3 Vectors index identity is immutable).
 */
export const DEFAULT_EMBEDDING_PROVIDER = 'bedrock-titan';

/**
 * Bedrock Titan Text Embeddings V2 default output dimension. The dimension
 * must match the configured embedding model.
 */
export const DEFAULT_EMBEDDING_DIMENSION = 1024;

/** Chunking defaults (characters). */
export const DEFAULT_MIN_CHUNK_CHARS = 200;
export const DEFAULT_MAX_CHUNK_CHARS = 2000;
export const DEFAULT_CHUNK_OVERLAP_CHARS = 200;

/** Result caps and guardrails. */
export const DEFAULT_MAX_RESULTS = 10;
export const DEFAULT_MAX_RESULTS_HARD_CAP = 30;
export const DEFAULT_MIN_SYSTEM_RESULTS = 2;
export const DEFAULT_SYSTEM_SEARCH_TOP_K = 10;

/**
 * Minimum relevance threshold. Set to 0 — the passageType filter and
 * Amazon Rerank model already act as quality gates; an additional cosine
 * similarity cutoff would drop reranker-ranked chunks and return sparse
 * results for specific queries.
 */
export const DEFAULT_MIN_RELEVANCE_THRESHOLD = 0;

/** Reranker defaults. */
export const DEFAULT_RERANKER_ENABLED = true;
/**
 * Number of sector candidates to fetch from the vector store before reranking.
 * A larger pool gives the reranker more signal to work with.
 */
export const DEFAULT_RERANKER_CANDIDATES = 30;

/**
 * Single configuration object shared by ingestion and retrieval.
 */
export interface Config {
  // Embedding
  /** Default `'bedrock-titan'`; overridable with an open-weight model. */
  embeddingProvider: string;
  /** Vector dimension (1..4096), must match the model. */
  embeddingDimension: number;
  distanceMetric: 'cosine' | 'euclidean';

  // Index identity (tied to the embedding model)
  /** Derived from the embedding model id + dimension. */
  indexName: string;

  // Chunking
  /** Starting value 200 — pieces smaller than this are merged into neighbours. */
  minChunkChars: number;
  /** Starting value 2000. */
  maxChunkChars: number;
  /** Starting value 200. */
  chunkOverlapChars: number;

  // Results
  /** 10. */
  maxResultsDefault: number;
  /** 30. */
  maxResultsHardCap: number;
  /** 2. */
  minSystemResults: number;
  /** Starting value 10 — topK for the system search; never below minSystemResults. */
  systemSearchTopK: number;
  /** Provisional 0.3 — to be tuned after the first Evaluation_Output. */
  minRelevanceThreshold: number;

  // Reranking
  /**
   * When true and passageType='question', the Amazon Rerank model is applied to
   * the sector candidate pool before merge. Default true.
   */
  rerankerEnabled: boolean;
  /**
   * Number of sector candidates to fetch from the vector store when reranking.
   * Larger pools give the reranker more to work with. Default 30.
   */
  rerankerCandidates: number;
}

/**
 * Derive the S3 Vectors index name from the embedding model id and dimension,
 * so the index is tied to the embedding model. Because an index's name,
 * dimension, distance metric, and non-filterable keys are immutable after
 * creation, changing the model id or dimension yields a different index name
 * and therefore a new index.
 *
 * The result is sanitized to a lowercase, hyphen-separated, filesystem/-API
 * safe token (only `[a-z0-9-]`).
 */
export function deriveIndexName(embeddingProvider: string, embeddingDimension: number): string {
  const slug = embeddingProvider
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `kobo-rag-${slug}-${embeddingDimension}`;
}

/**
 * The default Phase 1 configuration. `indexName` is derived from
 * `embeddingProvider` + `embeddingDimension` so it stays tied to the model.
 */
export const defaultConfig: Config = {
  embeddingProvider: DEFAULT_EMBEDDING_PROVIDER,
  embeddingDimension: DEFAULT_EMBEDDING_DIMENSION,
  distanceMetric: 'cosine',

  indexName: deriveIndexName(DEFAULT_EMBEDDING_PROVIDER, DEFAULT_EMBEDDING_DIMENSION),

  minChunkChars: DEFAULT_MIN_CHUNK_CHARS,
  maxChunkChars: DEFAULT_MAX_CHUNK_CHARS,
  chunkOverlapChars: DEFAULT_CHUNK_OVERLAP_CHARS,

  maxResultsDefault: DEFAULT_MAX_RESULTS,
  maxResultsHardCap: DEFAULT_MAX_RESULTS_HARD_CAP,
  minSystemResults: DEFAULT_MIN_SYSTEM_RESULTS,
  systemSearchTopK: DEFAULT_SYSTEM_SEARCH_TOP_K,
  minRelevanceThreshold: DEFAULT_MIN_RELEVANCE_THRESHOLD,

  rerankerEnabled: DEFAULT_RERANKER_ENABLED,
  rerankerCandidates: DEFAULT_RERANKER_CANDIDATES,
};

/**
 * Build a Config from the defaults with optional overrides. When
 * `embeddingProvider` or `embeddingDimension` is overridden, `indexName` is
 * re-derived (unless an explicit `indexName` override is supplied) so the
 * index stays tied to the embedding model.
 */
export function createConfig(overrides: Partial<Config> = {}): Config {
  const embeddingProvider = overrides.embeddingProvider ?? defaultConfig.embeddingProvider;
  const embeddingDimension = overrides.embeddingDimension ?? defaultConfig.embeddingDimension;
  const indexName =
    overrides.indexName ?? deriveIndexName(embeddingProvider, embeddingDimension);

  return {
    ...defaultConfig,
    ...overrides,
    embeddingProvider,
    embeddingDimension,
    indexName,
  };
}
