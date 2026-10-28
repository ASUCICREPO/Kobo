/**
 * StubVectorStore — an in-memory {@link VectorStore} for tests.
 *
 * Lets the retrieval and ingestion logic run fully offline (no AWS). It mirrors
 * the real store's observable contract:
 * - `createBucketIfNotExists` / `createIndex` are idempotent no-ops on repeat.
 * - `createIndex` records the `{ dimension, distanceMetric }` config per index
 *   name so `getIndex` can report an existing index's identity (or `null`).
 * - `upsert` replaces by `id` (a Map keyed by id — no duplicates on matching id).
 * - `query` applies the folder/sector filter and returns records with a
 *   controllable distance, honoring `topK`.
 *
 * Distance control: because a real vector search computes distances from the
 * query vector, tests need a way to make the stub deterministic. Two
 * mechanisms are provided, checked in order:
 *   1. `setDistance(id, distance)` — a per-record distance override map.
 *   2. `setDistanceFn(fn)` — a function `(record, vector) => distance`.
 * When neither is set, every matching record gets `defaultDistance` (0),
 * preserving a stable, caller-controlled order.
 *
 * Domain types (`KnowledgeRecord`, `KnowledgeRecordMetadata`) are reused from
 * `../types`.
 */

import type { KnowledgeRecord } from '../types';
import type {
  VectorStore,
  VectorQueryFilter,
  CreateIndexOptions,
  ExistingIndex,
  VectorQueryOptions,
  VectorQueryResult,
} from './vector-store';

/** A test-controlled distance function: lower means more similar. */
export type StubDistanceFn = (
  record: KnowledgeRecord,
  vector: number[],
) => number;

/** Construction options for {@link StubVectorStore}. */
export interface StubVectorStoreOptions {
  /** Distance used when no per-id override or distance function applies. */
  defaultDistance?: number;
}

export class StubVectorStore implements VectorStore {
  /** Records keyed by id — replacing a matching id overwrites, no duplicates. */
  private readonly records = new Map<string, KnowledgeRecord>();

  /** Per-id distance overrides, highest priority. */
  private readonly distanceById = new Map<string, number>();

  /** Optional distance function, used when no per-id override exists. */
  private distanceFn?: StubDistanceFn;

  /** Fallback distance when nothing else applies. */
  private readonly defaultDistance: number;

  /** Whether the bucket has been "created". */
  private bucketCreated = false;

  /**
   * Created indexes, keyed by name, recording the immutable `{ dimension,
   * distanceMetric }` config each was created with. This lets `getIndex`
   * return the recorded config (or `null` when absent) and preserves the
   * idempotent-create semantics (a repeat create with the same name is a
   * no-op).
   */
  private readonly indexes = new Map<string, ExistingIndex>();

  // --- test introspection counters ----------------------------------------

  /** Number of times `createBucketIfNotExists` actually created the bucket. */
  public bucketCreateCount = 0;

  /** Number of times `createIndex` actually created a (new) index. */
  public indexCreateCount = 0;

  constructor(options: StubVectorStoreOptions = {}) {
    this.defaultDistance = options.defaultDistance ?? 0;
  }

  // --- VectorStore ---------------------------------------------------------

  async createBucketIfNotExists(): Promise<void> {
    if (this.bucketCreated) {
      // Idempotent no-op on repeat.
      return;
    }
    this.bucketCreated = true;
    this.bucketCreateCount += 1;
  }

  async createIndex(opts: CreateIndexOptions): Promise<void> {
    if (this.indexes.has(opts.indexName)) {
      // Idempotent no-op: a second call with the same name is safe.
      return;
    }
    // Record the config this index was created with so `getIndex` can report
    // its immutable identity.
    this.indexes.set(opts.indexName, {
      dimension: opts.dimension,
      distanceMetric: opts.distanceMetric,
    });
    this.indexCreateCount += 1;
  }

  async getIndex(indexName: string): Promise<ExistingIndex | null> {
    const existing = this.indexes.get(indexName);
    if (existing === undefined) {
      return null;
    }
    // Return a copy so callers cannot mutate the recorded config.
    return { dimension: existing.dimension, distanceMetric: existing.distanceMetric };
  }

  async upsert(records: KnowledgeRecord[]): Promise<void> {
    for (const record of records) {
      // Map keyed by id → a matching id replaces in place, never duplicates.
      this.records.set(record.id, record);
    }
  }

  async query(opts: VectorQueryOptions): Promise<VectorQueryResult[]> {
    const matches: VectorQueryResult[] = [];
    for (const record of this.records.values()) {
      if (!matchesFilter(record, opts.filter)) {
        continue;
      }
      matches.push({
        id: record.id,
        distance: this.distanceFor(record, opts.vector),
        metadata: record.metadata,
      });
    }

    // Order by ascending distance (nearest first), ties broken by id for a
    // deterministic order, then honor topK.
    matches.sort((a, b) => {
      if (a.distance !== b.distance) {
        return a.distance - b.distance;
      }
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    return matches.slice(0, Math.max(0, opts.topK));
  }

  // --- test control --------------------------------------------------------

  /** Set an exact distance for a record id (highest-priority override). */
  setDistance(id: string, distance: number): void {
    this.distanceById.set(id, distance);
  }

  /** Set a distance function used when no per-id override exists. */
  setDistanceFn(fn: StubDistanceFn): void {
    this.distanceFn = fn;
  }

  /** Clear all distance overrides and any distance function. */
  clearDistances(): void {
    this.distanceById.clear();
    this.distanceFn = undefined;
  }

  /**
   * Seed a pre-existing index with a specific `{ dimension, distanceMetric }`
   * config WITHOUT going through `createIndex` (so `indexCreateCount` is not
   * incremented). Lets tests simulate an index left over from a different
   * embedding model or metric, to exercise `setupIndex`'s mismatch guard.
   */
  seedIndex(indexName: string, index: ExistingIndex): void {
    this.indexes.set(indexName, { ...index });
  }

  /** All stored records (insertion order), for assertions. */
  allRecords(): KnowledgeRecord[] {
    return [...this.records.values()];
  }

  /** Number of stored records. */
  get size(): number {
    return this.records.size;
  }

  // --- internals -----------------------------------------------------------

  private distanceFor(record: KnowledgeRecord, vector: number[]): number {
    const override = this.distanceById.get(record.id);
    if (override !== undefined) {
      return override;
    }
    if (this.distanceFn) {
      return this.distanceFn(record, vector);
    }
    return this.defaultDistance;
  }
}

/**
 * Apply a {@link VectorQueryFilter} to a record. `folder` is an exact match and
 * `sector` an `$in` membership test, combined with AND — matching the S3
 * Vectors filter the real store uses.
 */
function matchesFilter(
  record: KnowledgeRecord,
  filter: VectorQueryFilter,
): boolean {
  if (filter.folder !== undefined && record.metadata.folder !== filter.folder) {
    return false;
  }
  if (filter.sector !== undefined && !filter.sector.$in.includes(record.metadata.sector)) {
    return false;
  }
  return true;
}
