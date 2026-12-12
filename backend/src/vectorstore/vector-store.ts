/**
 * VectorStore abstraction for the Kobo RAG Knowledge Retrieval component
 * (Phase 1).
 *
 * The VectorStore wraps the S3 Vectors store and is shared by both the
 * ingestion path and the retrieval path so the two stay aligned. It exposes an
 * idempotent bucket/index setup, an upsert that replaces records by id, and a
 * metadata-filtered similarity query — all asynchronous (they return Promises).
 *
 * Mirrors the Architecture > Shared Abstractions and Components and Interfaces
 * > Vector Store sections of the design doc. Domain types (`KnowledgeRecord`,
 * `KnowledgeRecordMetadata`) are reused from `../types`; they are NOT
 * re-declared here.
 */

import type { KnowledgeRecord, KnowledgeRecordMetadata } from '../types';

/**
 * A query-time metadata filter. Built only from filterable keys.
 * - system search:   `{ folder: 'system' }`
 * - sector search:   `{ folder: 'sector', sector: { $in: [...] } }`
 * - with setting:    `{ folder: 'sector', sector: { $in: [...] }, setting: { $in: ['household', 'any'] } }`
 *
 * `setting` always includes `'any'` alongside the requested value so documents
 * applicable to all settings (service ladders, indicators, standards) are
 * never filtered out when a specific setting is requested.
 */
export interface VectorQueryFilter {
  folder?: 'system' | 'sector';
  sector?: { $in: string[] };
  /** When set, restrict sector results to documents for this setting plus 'any'. */
  setting?: { $in: string[] };
  /** When set, restrict results to chunks of this passage type. */
  passageType?: 'question' | 'overview';
}

/** A single vector returned from {@link VectorStore.query}. */
export interface VectorQueryResult {
  id: string;
  /** Raw distance from S3 Vectors (NOT a similarity); converted upstream. */
  distance: number;
  metadata: KnowledgeRecordMetadata;
}

/** Options for {@link VectorStore.createIndex}. */
export interface CreateIndexOptions {
  indexName: string;
  dimension: number;
  distanceMetric: 'cosine' | 'euclidean';
  /** Keys declared non-filterable at index creation, e.g. `['text', 'heading']`. */
  nonFilterableMetadataKeys: string[];
}

/**
 * The immutable identity of an existing vector index, as returned by
 * {@link VectorStore.getIndex}. Only the attributes the Phase 1 setup step
 * must verify against Config are surfaced here: the vector `dimension` and the
 * `distanceMetric`. Both are immutable once an index is created, so a mismatch
 * against Config means the index was built for a different embedding model or
 * metric and must be deleted and recreated rather than silently reused.
 */
export interface ExistingIndex {
  dimension: number;
  distanceMetric: 'cosine' | 'euclidean';
}

/** Options for {@link VectorStore.query}. */
export interface VectorQueryOptions {
  vector: number[];
  filter: VectorQueryFilter;
  topK: number;
}

/**
 * Wraps the S3 Vectors store. Every operation is asynchronous.
 *
 * The setup operations (`createBucketIfNotExists`, `createIndex`) are
 * idempotent so the Phase 1 setup step can be run repeatedly as a safe no-op.
 */
export interface VectorStore {
  /**
   * Create the backing vector bucket only if it does not already exist.
   * Idempotent: repeat calls are safe no-ops (an already-exists/conflict is
   * swallowed).
   */
  createBucketIfNotExists(): Promise<void>;

  /**
   * Create the vector index only if it does not already exist. Idempotent: a
   * conflict/already-exists is swallowed so repeat calls are safe no-ops. The
   * index's name, dimension, distance metric, and non-filterable metadata keys
   * are immutable after creation.
   */
  createIndex(opts: CreateIndexOptions): Promise<void>;

  /**
   * Look up an existing index by name and return its immutable identity
   * ({@link ExistingIndex} — `dimension` and `distanceMetric`), or `null` when
   * no index with that name exists.
   *
   * The Phase 1 setup step (`setupIndex`) calls this before creating an index:
   * because an S3 Vectors index's dimension, distance metric, and
   * non-filterable keys are immutable after creation, a name collision with a
   * mismatched index must fail loudly instead of silently reusing it. A `null`
   * result means it is safe to create the index fresh.
   */
  getIndex(indexName: string): Promise<ExistingIndex | null>;

  /**
   * Insert or replace records. A record whose `id` already exists is replaced
   * in place (PutVectors semantics — the same key overwrites), so re-running
   * ingestion over unchanged files is safe (Requirement 6.10).
   */
  upsert(records: KnowledgeRecord[]): Promise<void>;

  /**
   * Approximate nearest-neighbour search constrained by the metadata filter.
   * Returns at most `topK` vectors, each with its raw `distance` and full
   * `metadata`.
   */
  query(opts: VectorQueryOptions): Promise<VectorQueryResult[]>;
}
