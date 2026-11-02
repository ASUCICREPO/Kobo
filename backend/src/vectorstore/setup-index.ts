/**
 * Phase 1 idempotent index-creation setup step.
 *
 * In Phase 1 the S3 Vectors index is created programmatically via the
 * {@link VectorStore} code path, run as an idempotent setup step before
 * ingestion. This mirrors the design's "Phase 1 Index Creation (Single Chosen
 * Method)" section: the index name, dimension, distance metric, and
 * non-filterable metadata keys are all derived from Config and tied to the
 * embedding model, so creating the index in code keeps the local Phase 1 run
 * self-contained with no CDK deploy required.
 *
 * Because an S3 Vectors index's dimension, distance metric, and non-filterable
 * keys are immutable after creation, this step does NOT silently reuse an
 * index that merely shares the derived name. Before creating, it calls
 * {@link VectorStore.getIndex}: if an index already exists, it verifies the
 * existing `dimension` and `distanceMetric` match Config and fails with a
 * clear, actionable error (naming the index, the expected vs actual values,
 * and the remedy) when either differs. Only a fully matching index is treated
 * as a safe no-op. This prevents the subtle failure mode where an index left
 * over from a different embedding model or metric would be reused and silently
 * produce wrong-dimension or wrong-metric results.
 *
 * The whole step is idempotent and safe to run repeatedly: the bucket is
 * created only if absent, a matching index is reused as a no-op, and a missing
 * index is created.
 *
 * Implements Requirement 6.1.
 */

import type { Config } from '../config/config';
import type { VectorStore } from './vector-store';
import { NON_FILTERABLE_METADATA_KEYS } from './s3-vector-store';

/**
 * Ensure the S3 Vectors bucket and index exist for the current Config.
 *
 * Steps:
 * 1. Create the vector bucket if absent (idempotent).
 * 2. Look up any existing index with the Config-derived name.
 *    - If it exists and both `dimension` and `distanceMetric` match Config,
 *      treat it as a safe no-op (do not create again).
 *    - If it exists but either attribute differs, throw a clear, actionable
 *      error — the index must be deleted and recreated.
 *    - If it does not exist, create it with the dimension, distance metric,
 *      and non-filterable metadata keys derived from Config.
 *
 * Safe to run repeatedly.
 *
 * @param vectorStore the vector store to set up.
 * @param config the active configuration; supplies `indexName`,
 *   `embeddingDimension`, and `distanceMetric`.
 */
export async function setupIndex(
  vectorStore: VectorStore,
  config: Config,
): Promise<void> {
  // 1. Bucket first — idempotent; creates the S3 Vectors bucket only if absent.
  await vectorStore.createBucketIfNotExists();

  // Derive the index identity from Config.
  const indexName = config.indexName;
  const dimension = config.embeddingDimension;
  const distanceMetric = config.distanceMetric;
  // Spread into a mutable string[] (the exported constant is readonly).
  const nonFilterableMetadataKeys: string[] = [...NON_FILTERABLE_METADATA_KEYS];

  // 2. Verify any existing index before (re)creating it.
  const existing = await vectorStore.getIndex(indexName);
  if (existing !== null) {
    const dimensionMismatch = existing.dimension !== dimension;
    const metricMismatch = existing.distanceMetric !== distanceMetric;

    if (dimensionMismatch || metricMismatch) {
      const mismatches: string[] = [];
      if (dimensionMismatch) {
        mismatches.push(
          `dimension (expected ${dimension}, actual ${existing.dimension})`,
        );
      }
      if (metricMismatch) {
        mismatches.push(
          `distance metric (expected "${distanceMetric}", actual ` +
            `"${existing.distanceMetric}")`,
        );
      }
      throw new Error(
        `Existing S3 Vectors index "${indexName}" does not match the current ` +
          `configuration: ${mismatches.join('; ')}. An index's dimension and ` +
          `distance metric are immutable after creation, so this index cannot ` +
          `be reused. Delete the index "${indexName}" and re-run this setup ` +
          `step to recreate it with the current configuration.`,
      );
    }

    // Both match — the existing index is a safe no-op; nothing to create.
    return;
  }

  // 3. No index yet — create it with the Config-derived identity.
  await vectorStore.createIndex({
    indexName,
    dimension,
    distanceMetric,
    nonFilterableMetadataKeys,
  });
}
