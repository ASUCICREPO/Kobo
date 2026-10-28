/**
 * `review.ts` — the Phase 1 local Review_Step entry point (Task 17.1).
 *
 * Runs the Review_Step: reads an Evaluation_Input CSV of test queries, runs
 * each query exactly once through the assembled Retrieval_Function against the
 * real S3 Vectors index, and writes the Evaluation_Output (CSV summary + a JSON
 * sidecar holding the full results). This is a LOCAL-RUN tool: it uses AWS
 * credentials from the standard SDK provider chain (no HTTP API or auth in
 * Phase 1).
 *
 * It wires the REAL collaborators the same way `ingest.ts` and the live smoke
 * test do (Requirements 7.1, 7.5):
 *   1. Build the Phase 1 {@link Config}.
 *   2. Construct the REAL `BedrockEmbeddingProvider` and `S3VectorStore`.
 *   3. Run `setupIndex` so the index exists (idempotent; a no-op when ingestion
 *      already created it).
 *   4. Assemble the Retrieval_Function and hand it to the Review_Step.
 *
 * The Evaluation_Input CSV itself is authored in Task 17.2; this entry point
 * only wires the Review_Step and defaults to `evaluation-input.csv` in the repo
 * root, writing `evaluation-output.csv` (+ `.json`) under `backend/output/`.
 * Both paths are overridable via environment variables.
 *
 * Privacy rule (Requirement 3.9): this entry point never logs query text. The
 * Review_Step writes the query into the output files the reviewer requested but
 * never to logs; here only row/match counts and file paths are printed.
 *
 * Run it with:
 *   cd backend
 *   AWS_REGION=us-east-1 npx ts-node src/review.ts
 *
 * Optional environment overrides:
 *   KOBO_RAG_BUCKET          S3 Vectors bucket name (default: kobo-rag-knowledge)
 *   KOBO_RAG_EVAL_INPUT      Evaluation_Input CSV   (default: ../evaluation-input.csv)
 *   KOBO_RAG_EVAL_OUTPUT     Evaluation_Output CSV  (default: output/evaluation-output.csv)
 *
 * Exit code 0 means every query ran; non-zero means at least one query failed.
 */

import { resolve } from 'node:path';
import { setupIndex } from './vectorstore/setup-index';
import { createRetrievalFunction } from './retrieval/retrieval-function';
import {
  createReviewStep,
  type ReviewRunSummary,
} from './review/review-step';
import { buildCollaborators } from './entrypoint-support';

/** Environment variable pointing at the Evaluation_Input CSV. */
export const EVAL_INPUT_ENV_VAR = 'KOBO_RAG_EVAL_INPUT';

/** Environment variable pointing at the Evaluation_Output CSV path. */
export const EVAL_OUTPUT_ENV_VAR = 'KOBO_RAG_EVAL_OUTPUT';

/**
 * Resolve the Evaluation_Input CSV path. Uses {@link EVAL_INPUT_ENV_VAR} when
 * set, otherwise `evaluation-input.csv` in the repo root (one level above
 * `backend/`). The file itself is authored in Task 17.2.
 */
export function resolveEvalInputPath(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[EVAL_INPUT_ENV_VAR];
  if (value && value.trim() !== '') {
    return resolve(value.trim());
  }
  // backend/src/review.js -> repo-root evaluation-input.csv is two levels up.
  return resolve(__dirname, '..', 'evaluation-input.csv');
}

/**
 * Resolve the Evaluation_Output CSV path. Uses {@link EVAL_OUTPUT_ENV_VAR} when
 * set, otherwise `backend/output/evaluation-output.csv`. The Review_Step
 * creates the parent directory and writes a `.json` sidecar alongside it.
 */
export function resolveEvalOutputPath(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[EVAL_OUTPUT_ENV_VAR];
  if (value && value.trim() !== '') {
    return resolve(value.trim());
  }
  // backend/src/review.js -> backend/output/evaluation-output.csv.
  return resolve(__dirname, '..', 'output', 'evaluation-output.csv');
}

/**
 * Run the Review_Step: build the real collaborators, ensure the index exists,
 * assemble the Retrieval_Function, and run every Evaluation_Input query once,
 * writing the Evaluation_Output.
 *
 * @returns the {@link ReviewRunSummary}; `failedCount > 0` maps to a non-zero
 *   exit code for the CLI.
 */
export async function runReview(
  env: NodeJS.ProcessEnv = process.env,
): Promise<ReviewRunSummary> {
  const region = env.AWS_REGION;
  if (!region || region.trim() === '') {
    throw new Error(
      'AWS_REGION must be set (review.ts calls real Bedrock + S3 Vectors).',
    );
  }

  const { config, embeddingProvider, vectorStore, bucketName } =
    buildCollaborators(env);
  const inputCsvPath = resolveEvalInputPath(env);
  const outputPath = resolveEvalOutputPath(env);

  // Operational metadata only — never any query text.
  console.log('[review] region        :', region);
  console.log('[review] vector bucket :', bucketName);
  console.log('[review] index name    :', config.indexName);
  console.log('[review] input CSV     :', inputCsvPath);
  console.log('[review] output CSV    :', outputPath);

  // Idempotent: a no-op when ingestion already created the index.
  await setupIndex(vectorStore, config);

  const retrieval = createRetrievalFunction({
    config,
    embeddingProvider,
    vectorStore,
  });
  const reviewStep = createReviewStep(retrieval);

  const summary = await reviewStep.run({ inputCsvPath, outputPath });
  console.log(
    `[review] done — ${summary.rowCount} row(s), ${summary.failedCount} ` +
      `failed.`,
  );
  return summary;
}

// Execute only when run directly (not when imported, e.g. by a test).
if (require.main === module) {
  runReview()
    .then((summary) => {
      // A failed query (isolated per row by the Review_Step) maps to a
      // non-zero exit so a CI/CLI caller can detect it.
      if (summary.failedCount > 0) {
        process.exitCode = 1;
      }
    })
    .catch((error: unknown) => {
      // Never log a query; surface only operational errors.
      console.error(
        '\n[review] FAILED:',
        error instanceof Error ? error.message : error,
      );
      if (error instanceof Error && error.stack) {
        console.error(error.stack);
      }
      process.exitCode = 1;
    });
}
