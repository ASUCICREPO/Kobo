/**
 * Shared wiring for the Phase 1 local-run entry points (`ingest.ts`,
 * `review.ts`, and the `query.ts` CLI added in task 17.4).
 *
 * These entry points are LOCAL-RUN tools (Phase 1): they run on a developer /
 * operator machine using AWS credentials from the standard AWS SDK provider
 * chain (environment, shared config, SSO, instance role, ...). There is no HTTP
 * API, no Admin UI, and no request authentication in Phase 1 — those are
 * deferred to Phase 2.
 *
 * This module centralises how the REAL collaborators are constructed so every
 * entry point builds them identically, mirroring the live ingestion smoke test
 * (`test/live/ingestion-smoke.live.ts`):
 *   1. Build the Phase 1 {@link Config} via `createConfig()`.
 *   2. Construct the REAL {@link BedrockEmbeddingProvider} via
 *      `createEmbeddingProvider(config)`.
 *   3. Construct the REAL {@link S3VectorStore} bound to the Config-derived
 *      `indexName` and the resolved vector bucket name.
 *
 * Privacy rule (Requirement 3.9): nothing here logs query text. The entry
 * points that import this helper only ever print operational metadata
 * (bucket/index/model names, counts) and the structured result JSON a caller
 * explicitly asked for — never the free-text query.
 */

import { resolve } from 'node:path';
import { createConfig, type Config } from './config/config';
import {
  createEmbeddingProvider,
  type EmbeddingProvider,
} from './embedding/embedding-provider';
import { S3VectorStore } from './vectorstore/s3-vector-store';
import type { VectorStore } from './vectorstore/vector-store';

/**
 * Environment variable holding the S3 Vectors bucket name the local entry
 * points read and write. Kept consistent with the live smoke test's
 * `KOBO_SMOKE_BUCKET` override but with its own name so the full local run and
 * the smoke subset can target different buckets if desired.
 */
export const BUCKET_ENV_VAR = 'KOBO_RAG_BUCKET';

/**
 * Default S3 Vectors bucket name used when {@link BUCKET_ENV_VAR} is not set.
 */
export const DEFAULT_BUCKET_NAME = 'kobo-rag-knowledge';

/** Environment variable pointing at the `data/` source document directory. */
export const DATA_DIR_ENV_VAR = 'KOBO_RAG_DATA_DIR';

/** Environment variable pointing at the Manifest CSV/YAML file. */
export const MANIFEST_ENV_VAR = 'KOBO_RAG_MANIFEST';

/**
 * The assembled real collaborators shared by the entry points.
 */
export interface Collaborators {
  config: Config;
  embeddingProvider: EmbeddingProvider;
  vectorStore: VectorStore;
  /** The resolved S3 Vectors bucket name (for operational logging). */
  bucketName: string;
}

/**
 * Resolve the S3 Vectors bucket name from {@link BUCKET_ENV_VAR}, falling back
 * to {@link DEFAULT_BUCKET_NAME}. A blank value falls back to the default.
 */
export function resolveBucketName(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[BUCKET_ENV_VAR];
  return value && value.trim() !== '' ? value.trim() : DEFAULT_BUCKET_NAME;
}

/**
 * Resolve the `data/` source directory. Uses {@link DATA_DIR_ENV_VAR} when set,
 * otherwise the repo-root `data/` directory (two levels up from `backend/`).
 */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[DATA_DIR_ENV_VAR];
  if (value && value.trim() !== '') {
    return resolve(value.trim());
  }
  // This module compiles to backend/src/entrypoint-support.js; the repo-root
  // data/ directory sits two levels above backend/.
  return resolve(__dirname, '..', '..', 'data');
}

/**
 * Resolve the Manifest path. Uses {@link MANIFEST_ENV_VAR} when set, otherwise
 * the Phase 1 manifest committed at `backend/manifest.csv`.
 */
export function resolveManifestPath(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[MANIFEST_ENV_VAR];
  if (value && value.trim() !== '') {
    return resolve(value.trim());
  }
  // backend/src/entrypoint-support.js -> backend/manifest.csv is one level up.
  return resolve(__dirname, '..', 'manifest.csv');
}

/**
 * Build the Phase 1 Config and the REAL {@link BedrockEmbeddingProvider} and
 * {@link S3VectorStore}, bound to the resolved bucket and the Config-derived
 * index name. Matches the construction in the live ingestion smoke test so the
 * local entry points and the smoke test stay aligned.
 */
export function buildCollaborators(
  env: NodeJS.ProcessEnv = process.env,
): Collaborators {
  const config = createConfig();
  const embeddingProvider = createEmbeddingProvider(config);
  const bucketName = resolveBucketName(env);
  const vectorStore: VectorStore = new S3VectorStore({
    vectorBucketName: bucketName,
    indexName: config.indexName,
  });
  return { config, embeddingProvider, vectorStore, bucketName };
}
