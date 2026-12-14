/**
 * S3VectorStore â€” the Phase 1 {@link VectorStore} backed by Amazon S3 Vectors.
 *
 * Wraps the `@aws-sdk/client-s3vectors` SDK. The command names and request /
 * response shapes used here were verified against the installed SDK
 * (`@aws-sdk/client-s3vectors` 3.x):
 *
 * - `CreateVectorBucketCommand` â€” `{ vectorBucketName }`; throws
 *   `ConflictException` if the bucket already exists.
 * - `CreateIndexCommand` â€” `{ vectorBucketName, indexName, dataType: 'float32',
 *   dimension, distanceMetric, metadataConfiguration:
 *   { nonFilterableMetadataKeys } }`; throws `ConflictException` if the index
 *   already exists.
 * - `GetIndexCommand` â€” `{ vectorBucketName, indexName }` =>
 *   `{ index: { dimension, distanceMetric: 'euclidean' | 'cosine', ... } }`;
 *   throws `NotFoundException` when the index does not exist.
 * - `PutVectorsCommand` â€” `{ vectorBucketName, indexName, vectors:
 *   [{ key, data: { float32: number[] }, metadata }] }`; the same `key`
 *   replaces an existing vector (upsert semantics).
 * - `QueryVectorsCommand` â€” `{ vectorBucketName, indexName, topK,
 *   queryVector: { float32 }, filter, returnMetadata: true, returnDistance:
 *   true }` => `{ vectors: [{ key, distance, metadata }] }`.
 *
 * Standards honored (CIC backend):
 * - The S3 Vectors client is constructed once at instance level.
 * - Region comes from the environment (`AWS_REGION`); it is never hardcoded.
 * - No secrets are hardcoded; credentials flow through the SDK default chain.
 */

import {
  S3VectorsClient,
  CreateVectorBucketCommand,
  CreateIndexCommand,
  GetIndexCommand,
  PutVectorsCommand,
  QueryVectorsCommand,
} from '@aws-sdk/client-s3vectors';
import type { DocumentType } from '@smithy/types';
import type {
  KnowledgeRecord,
  KnowledgeRecordMetadata,
} from '../types';
import type {
  VectorStore,
  VectorQueryFilter,
  CreateIndexOptions,
  ExistingIndex,
  VectorQueryOptions,
  VectorQueryResult,
} from './vector-store';

/**
 * Filterable metadata keys for this component. By default every metadata key
 * is filterable in S3 Vectors; these are the ones the query filter uses
 * (`folder`, `sector`) plus the remaining short identifiers kept filterable
 * for future queries. They stay well under the 2 KB filterable budget.
 */
export const FILTERABLE_METADATA_KEYS = [
  'folder',
  'sector',
  'docType',
  'id',
  'source',
  'setting',
  'programme',
  'topics',
  'year',
] as const;

/**
 * Non-filterable metadata keys declared at index creation. These carry the
 * large chunk `text` and the `heading`, returned with results but never used
 * in filters. S3 Vectors allows up to 10 non-filterable keys per index.
 */
export const NON_FILTERABLE_METADATA_KEYS = ['text', 'heading'] as const;

/** Construction options for {@link S3VectorStore}. */
export interface S3VectorStoreOptions {
  /** The S3 Vectors vector bucket name that holds the index. */
  vectorBucketName: string;
  /**
   * The vector index name this store reads and writes. In Phase 1 this is the
   * Config-derived `indexName`, kept identical across ingestion and retrieval
   * so both operate on the same index.
   */
  indexName: string;
  /**
   * Optional pre-constructed client, primarily for testing. When omitted a
   * client is constructed at instance level with the region taken from the
   * `AWS_REGION` environment variable.
   */
  client?: S3VectorsClient;
}

export class S3VectorStore implements VectorStore {
  private readonly vectorBucketName: string;
  private readonly indexName: string;
  private readonly client: S3VectorsClient;

  constructor(options: S3VectorStoreOptions) {
    this.vectorBucketName = options.vectorBucketName;
    this.indexName = options.indexName;
    // Region is read from the environment by the SDK default provider chain
    // (AWS_REGION); do not hardcode a region here.
    this.client =
      options.client ??
      new S3VectorsClient(
        process.env.AWS_REGION ? { region: process.env.AWS_REGION } : {},
      );
  }

  /**
   * Create the vector bucket only if it does not already exist. A
   * `ConflictException` (bucket already exists) is swallowed so repeat calls
   * are safe no-ops.
   */
  async createBucketIfNotExists(): Promise<void> {
    try {
      await this.client.send(
        new CreateVectorBucketCommand({
          vectorBucketName: this.vectorBucketName,
        }),
      );
    } catch (cause) {
      if (isAlreadyExistsError(cause)) {
        // Bucket already exists â€” idempotent no-op.
        return;
      }
      throw new Error(
        `S3 Vectors createBucketIfNotExists failed for bucket ` +
          `"${this.vectorBucketName}": ${messageOf(cause)}`,
        cause instanceof Error ? { cause } : undefined,
      );
    }
  }

  /**
   * Create the vector index only if it does not already exist. A
   * `ConflictException` (index already exists) is swallowed so repeat calls
   * are safe no-ops. The non-filterable metadata keys come from `opts`.
   */
  async createIndex(opts: CreateIndexOptions): Promise<void> {
    try {
      await this.client.send(
        new CreateIndexCommand({
          vectorBucketName: this.vectorBucketName,
          indexName: opts.indexName,
          dataType: 'float32',
          dimension: opts.dimension,
          distanceMetric: opts.distanceMetric,
          metadataConfiguration: {
            nonFilterableMetadataKeys: [...opts.nonFilterableMetadataKeys],
          },
        }),
      );
    } catch (cause) {
      if (isAlreadyExistsError(cause)) {
        // Index already exists â€” idempotent no-op.
        return;
      }
      throw new Error(
        `S3 Vectors createIndex failed for index "${opts.indexName}" in ` +
          `bucket "${this.vectorBucketName}": ${messageOf(cause)}`,
        cause instanceof Error ? { cause } : undefined,
      );
    }
  }

  /**
   * Look up an existing index by name via `GetIndexCommand`. Returns the
   * index's immutable `{ dimension, distanceMetric }` identity, or `null` when
   * the index does not exist (`NotFoundException`, or any equivalent
   * not-found error name). The distance metric from S3 Vectors is normalized
   * to the lowercase `'cosine' | 'euclidean'` union the component uses.
   */
  async getIndex(indexName: string): Promise<ExistingIndex | null> {
    let response;
    try {
      response = await this.client.send(
        new GetIndexCommand({
          vectorBucketName: this.vectorBucketName,
          indexName,
        }),
      );
    } catch (cause) {
      if (isNotFoundError(cause)) {
        // No index with that name â€” safe to create fresh.
        return null;
      }
      throw new Error(
        `S3 Vectors getIndex failed for index "${indexName}" in bucket ` +
          `"${this.vectorBucketName}": ${messageOf(cause)}`,
        cause instanceof Error ? { cause } : undefined,
      );
    }

    const index = response.index;
    if (index === undefined || index.dimension === undefined) {
      // Defensive: a successful response with no index payload (or no
      // dimension) is treated as "not found" rather than crashing.
      return null;
    }

    return {
      dimension: index.dimension,
      distanceMetric: normalizeDistanceMetric(index.distanceMetric),
    };
  }

  /**
   * Insert or replace records. PutVectors replaces a vector whose `key`
   * already exists, so records with matching IDs are replaced in place rather
   * than duplicated (Requirement 6.10). No-op on an empty input.
   */
  async upsert(records: KnowledgeRecord[]): Promise<void> {
    if (records.length === 0) {
      return;
    }

    const vectors = records.map((record) => ({
      key: record.id,
      data: { float32: record.vector },
      // Metadata is a free-form document; store the full record metadata so
      // both filterable and non-filterable keys round-trip on query.
      metadata: record.metadata as unknown as DocumentType,
    }));

    try {
      await this.client.send(
        new PutVectorsCommand({
          vectorBucketName: this.vectorBucketName,
          indexName: this.indexName,
          vectors,
        }),
      );
    } catch (cause) {
      throw new Error(
        `S3 Vectors upsert failed for ${records.length} record(s) in bucket ` +
          `"${this.vectorBucketName}": ${messageOf(cause)}`,
        cause instanceof Error ? { cause } : undefined,
      );
    }
  }

  /**
   * Approximate nearest-neighbour search constrained by the metadata filter.
   * Requests metadata and distance back, and maps each returned vector to
   * `{ id, distance, metadata }`.
   */
  async query(opts: VectorQueryOptions): Promise<VectorQueryResult[]> {
    let response;
    try {
      response = await this.client.send(
        new QueryVectorsCommand({
          vectorBucketName: this.vectorBucketName,
          indexName: this.indexName,
          topK: opts.topK,
          queryVector: { float32: opts.vector },
          filter: toS3VectorsFilter(opts.filter) as unknown as DocumentType,
          returnMetadata: true,
          returnDistance: true,
        }),
      );
    } catch (cause) {
      throw new Error(
        `S3 Vectors query failed for index "${this.indexName}" in bucket ` +
          `"${this.vectorBucketName}": ${messageOf(cause)}`,
        cause instanceof Error ? { cause } : undefined,
      );
    }

    const vectors = response.vectors ?? [];
    return vectors.map((vector) => ({
      // `key` is always present on a returned vector; coalesce only to satisfy
      // the SDK's `string | undefined` typing.
      id: vector.key ?? '',
      // `returnDistance: true` is requested, so distance should be present;
      // default to 0 only to satisfy the type when the service omits it.
      distance: vector.distance ?? 0,
      metadata: (vector.metadata ?? {}) as unknown as KnowledgeRecordMetadata,
    }));
  }
}

/**
 * Translate the component's {@link VectorQueryFilter} into the S3 Vectors
 * filter document.
 *
 * S3 Vectors does NOT accept multiple conditions flattened into one top-level
 * object; combining `folder` and `sector` that way is rejected with an
 * `Invalid filter` ValidationException. Each condition must be its own
 * single-key object, and multiple conditions must be combined explicitly with
 * the `$and` logical operator (a non-empty array of single-condition filters).
 *
 * Per the S3 Vectors metadata-filtering operators
 * (https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-metadata-filtering.html):
 * - `folder` uses `$eq` (exact match for a single value):
 *   `{ folder: { $eq: "sector" } }`.
 * - `sector` uses `$in` (match any value in a non-empty array):
 *   `{ sector: { $in: ["wash"] } }`.
 *
 * Building rules:
 * - No conditions -> `{}` (unfiltered query).
 * - Exactly one condition -> that single-condition object on its own.
 * - More than one condition -> `{ $and: [ <single-condition objects> ] }`,
 *   e.g. `{ $and: [ { folder: { $eq: "sector" } },
 *   { sector: { $in: ["wash"] } } ] }`.
 */
export function toS3VectorsFilter(
  filter: VectorQueryFilter,
): Record<string, unknown> {
  const conditions: Array<Record<string, unknown>> = [];
  if (filter.folder !== undefined) {
    conditions.push({ folder: { $eq: filter.folder } });
  }
  if (filter.sector !== undefined) {
    conditions.push({ sector: { $in: filter.sector.$in } });
  }
  if (filter.setting !== undefined) {
    conditions.push({ setting: { $in: filter.setting.$in } });
  }
  if (filter.passageType !== undefined) {
    conditions.push({ passageType: { $eq: filter.passageType } });
  }

  if (conditions.length === 0) {
    return {};
  }
  if (conditions.length === 1) {
    // A single condition stays as one object; no $and wrapper needed.
    return conditions[0];
  }
  // Multiple conditions must be combined with an explicit $and array.
  return { $and: conditions };
}

/**
 * True when the error represents an already-exists / conflict condition that
 * makes bucket or index creation a safe idempotent no-op.
 */
function isAlreadyExistsError(cause: unknown): boolean {
  if (typeof cause !== 'object' || cause === null) {
    return false;
  }
  const name = (cause as { name?: unknown }).name;
  return name === 'ConflictException';
}

/**
 * True when the error represents a not-found condition, so `getIndex` can map
 * a missing index to `null`. Matches `NotFoundException` and any equivalent
 * not-found error name defensively.
 */
function isNotFoundError(cause: unknown): boolean {
  if (typeof cause !== 'object' || cause === null) {
    return false;
  }
  const name = (cause as { name?: unknown }).name;
  return (
    name === 'NotFoundException' ||
    name === 'ResourceNotFoundException' ||
    name === 'NoSuchIndex'
  );
}

/**
 * Normalize the distance metric returned by S3 Vectors (which may be upper- or
 * mixed-case, e.g. `COSINE`/`EUCLIDEAN`) to the lowercase `'cosine' |
 * 'euclidean'` union used throughout the component. Unknown values fall back
 * to `'cosine'`, matching the Config default.
 */
function normalizeDistanceMetric(
  metric: string | undefined,
): 'cosine' | 'euclidean' {
  return String(metric ?? '').toLowerCase() === 'euclidean'
    ? 'euclidean'
    : 'cosine';
}

/** Extract a human-readable message from an unknown thrown value. */
function messageOf(cause: unknown): string {
  if (cause instanceof Error) {
    return cause.message;
  }
  return String(cause);
}
