/**
 * `ingest.ts` — the Phase 1 local ingestion entry point (Task 17.1).
 *
 * Loads the documents under `data/` into the S3 Vectors store, reading the
 * Phase 1 Manifest (`backend/manifest.csv`) as the source of truth for what to
 * ingest. This is a LOCAL-RUN tool: it uses AWS credentials from the standard
 * SDK provider chain (there is no HTTP API or auth in Phase 1).
 *
 * It wires the REAL collaborators exactly as the live ingestion smoke test
 * does (Requirements 6.1, 6.2, 6.3):
 *   1. Build the Phase 1 {@link Config}.
 *   2. Construct the REAL `BedrockEmbeddingProvider` and `S3VectorStore`.
 *   3. Run `setupIndex` — create the S3 Vectors bucket and index idempotently.
 *   4. Run the Ingestion_Script over `data/` using the Manifest, which skips
 *      every file not listed in the Manifest (including `INDEX.md`).
 *
 * Privacy rule (Requirement 3.9): this entry point never logs any query text —
 * ingestion has no query, and only operational metadata and per-file chunk
 * counts are printed.
 *
 * Run it with:
 *   cd backend
 *   AWS_REGION=us-east-1 npx ts-node src/ingest.ts
 *
 * Optional environment overrides (see `entrypoint-support.ts`):
 *   KOBO_RAG_BUCKET     S3 Vectors bucket name  (default: kobo-rag-knowledge)
 *   KOBO_RAG_DATA_DIR   path to the data/ dir    (default: repo-root data/)
 *   KOBO_RAG_MANIFEST   path to the Manifest      (default: backend/manifest.csv)
 *
 * Exit code 0 means ingestion completed; non-zero means it failed.
 */

import { setupIndex } from './vectorstore/setup-index';
import {
  createIngestionScript,
  type IngestionSummary,
} from './ingestion/ingestion-script';
import {
  buildCollaborators,
  resolveDataDir,
  resolveManifestPath,
} from './entrypoint-support';

/**
 * Run the full Phase 1 ingestion: build the real collaborators, ensure the
 * bucket + index exist, and ingest every Manifest-listed file under `data/`.
 *
 * @returns the {@link IngestionSummary} with per-file chunk counts and the
 *   total record count.
 */
export async function runIngest(
  env: NodeJS.ProcessEnv = process.env,
): Promise<IngestionSummary> {
  const region = env.AWS_REGION;
  if (!region || region.trim() === '') {
    throw new Error(
      'AWS_REGION must be set (ingest.ts calls real Bedrock + S3 Vectors).',
    );
  }

  const { config, embeddingProvider, vectorStore, bucketName } =
    buildCollaborators(env);
  const dataDir = resolveDataDir(env);
  const manifestPath = resolveManifestPath(env);

  // Operational metadata only — never any document content or query text.
  console.log('[ingest] region          :', region);
  console.log('[ingest] vector bucket   :', bucketName);
  console.log('[ingest] index name      :', config.indexName);
  console.log('[ingest] embedding model :', embeddingProvider.modelId);
  console.log('[ingest] dimension       :', embeddingProvider.dimension);
  console.log('[ingest] data dir        :', dataDir);
  console.log('[ingest] manifest        :', manifestPath);

  // Idempotent setup: create the bucket + index if absent (Requirement 6.1).
  console.log('[ingest] running setupIndex (create bucket + index if absent)...');
  await setupIndex(vectorStore, config);
  console.log('[ingest] setupIndex OK');

  // Ingest only Manifest-listed files; INDEX.md and anything unlisted is
  // skipped (Requirements 6.2, 6.3).
  console.log('[ingest] running Ingestion_Script over the Manifest...');
  const ingestion = createIngestionScript({
    config,
    embeddingProvider,
    vectorStore,
  });
  const summary = await ingestion.run({ dataDir, manifestPath });

  const fileCount = Object.keys(summary.perFileChunkCounts).length;
  console.log(
    `[ingest] done — ${fileCount} file(s), ${summary.totalRecords} record(s).`,
  );
  return summary;
}

// Execute only when run directly (not when imported, e.g. by a test).
if (require.main === module) {
  runIngest().catch((error: unknown) => {
    // Never log a query; ingestion surfaces only operational errors.
    console.error(
      '\n[ingest] FAILED:',
      error instanceof Error ? error.message : error,
    );
    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }
    process.exitCode = 1;
  });
}
