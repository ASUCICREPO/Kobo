/**
 * `query.ts` — the Phase 1 local `query` CLI entry point (Task 17.4).
 *
 * Runs a SINGLE query through the assembled Retrieval_Function against the real
 * S3 Vectors index and prints the resulting `{ results }` JSON to stdout. This
 * is a LOCAL-RUN tool: it uses AWS credentials from the standard SDK provider
 * chain (there is no HTTP API or auth in Phase 1).
 *
 * It wires the REAL collaborators the same way `ingest.ts` and `review.ts` do
 * (Requirements 1.1, 1.3, 1.4, 1.5):
 *   1. Build the Phase 1 {@link Config}.
 *   2. Construct the REAL `BedrockEmbeddingProvider` and `S3VectorStore`.
 *   3. Run `setupIndex` so the index exists (idempotent; a no-op when ingestion
 *      already created it), consistent with `review.ts`.
 *   4. Assemble the Retrieval_Function and run ONE `retrieve` call.
 *
 * Usage:
 *   cd backend
 *   AWS_REGION=us-east-1 npx ts-node src/query.ts "<text>" [--sectors a,b] [--max N]
 *
 * Argument semantics:
 *   - The positional query text is REQUIRED; missing/blank fails with a clear
 *     error (and the query is never echoed).
 *   - `--sectors` omitted        => `enabledSectors` undefined (all sectors).
 *   - `--sectors ""` / `--sectors=` (empty value) => `enabledSectors = []`
 *     (system-only).
 *   - `--sectors none` or the valueless `--system-only` flag => `[]`
 *     (system-only). These exist because PowerShell silently drops an
 *     empty-string argument, so `--sectors ""` cannot be passed from PowerShell.
 *   - `--sectors a,b`            => `['a','b']` (entries trimmed, blanks dropped).
 *   - `--max N`                  => `maxResults = N`; omitted => undefined.
 *   Both `--flag value` and `--flag=value` forms are supported.
 *
 * Optional environment overrides (see `entrypoint-support.ts`):
 *   KOBO_RAG_BUCKET   S3 Vectors bucket name (default: kobo-rag-knowledge)
 *
 * Privacy rule (Requirement 3.9): the query text is NEVER logged. Only
 * operational metadata (bucket/index/model names) is printed to stderr, and the
 * final `{ results }` JSON is printed to stdout. The query is never echoed in
 * any error message either.
 *
 * Exit code 0 means the query ran and its result JSON was printed; non-zero
 * means it failed.
 */

import { setupIndex } from './vectorstore/setup-index';
import { createRetrievalFunction } from './retrieval/retrieval-function';
import { buildCollaborators } from './entrypoint-support';
import type { RetrievalInput, RetrievalResult } from './types';

/**
 * The parsed CLI arguments for a single `query` invocation. Mirrors the
 * {@link RetrievalInput} shape the Retrieval_Function expects:
 * `enabledSectors`/`maxResults` are omitted (undefined) when the corresponding
 * flag is absent.
 */
export interface ParsedQueryArgs {
  query: string;
  enabledSectors?: string[];
  maxResults?: number;
}

/**
 * Raised when the CLI arguments are invalid (for example, a missing query or a
 * non-numeric `--max`). The message NEVER contains the query text
 * (Requirement 3.9).
 */
export class QueryArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueryArgsError';
  }
}

/**
 * Parse the `query` CLI arguments from a raw argv list (the arguments AFTER the
 * node/script entries, i.e. `process.argv.slice(2)`).
 *
 * Supports both `--flag value` and `--flag=value` forms. The first non-flag
 * token is the positional query text.
 *
 * @throws {QueryArgsError} when the query is missing/blank, a flag is unknown,
 *   a flag is missing its value, or `--max` is not a positive number. The query
 *   text is never included in any thrown message.
 */
export function parseQueryArgs(argv: string[]): ParsedQueryArgs {
  let query: string | undefined;
  let enabledSectors: string[] | undefined;
  let maxResults: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    // `--system-only` is a valueless flag meaning system-only retrieval. It
    // exists because PowerShell silently drops an empty-string argument, so
    // `--sectors ""` cannot be passed from PowerShell; `--system-only` (and
    // `--sectors none`) give a shell-safe way to express the same intent.
    if (token === '--system-only') {
      enabledSectors = [];
      continue;
    }

    if (token === '--sectors' || token.startsWith('--sectors=')) {
      const raw = readFlagValue(argv, i, token, '--sectors');
      if (raw.consumedNext) {
        i += 1;
      }
      const trimmed = raw.value.trim();
      // Empty value => [] (system-only). The literal `none` is treated the same
      // way, because PowerShell drops an empty-string argument so `--sectors ""`
      // cannot reach us from PowerShell. Otherwise split, trim, drop blanks.
      enabledSectors =
        trimmed === '' || trimmed.toLowerCase() === 'none'
          ? []
          : raw.value
              .split(',')
              .map((entry) => entry.trim())
              .filter((entry) => entry !== '');
      continue;
    }

    if (token === '--max' || token.startsWith('--max=')) {
      const raw = readFlagValue(argv, i, token, '--max');
      if (raw.consumedNext) {
        i += 1;
      }
      const parsed = Number(raw.value.trim());
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
        throw new QueryArgsError('--max must be a positive integer.');
      }
      maxResults = parsed;
      continue;
    }

    if (token.startsWith('--')) {
      throw new QueryArgsError(`Unknown flag: ${token.split('=')[0]}`);
    }

    // First non-flag token is the positional query text.
    if (query === undefined) {
      query = token;
      continue;
    }

    throw new QueryArgsError(
      'Unexpected extra positional argument; wrap the query in quotes.',
    );
  }

  if (query === undefined || query.trim() === '') {
    throw new QueryArgsError(
      'A query is required: query "<text>" [--sectors a,b] [--max N]',
    );
  }

  const parsed: ParsedQueryArgs = { query };
  if (enabledSectors !== undefined) {
    parsed.enabledSectors = enabledSectors;
  }
  if (maxResults !== undefined) {
    parsed.maxResults = maxResults;
  }
  return parsed;
}

/**
 * Read a flag's value supporting both `--flag=value` and `--flag value`. For
 * the space-separated form, the next argv token is consumed as the value.
 */
function readFlagValue(
  argv: string[],
  index: number,
  token: string,
  flag: string,
): { value: string; consumedNext: boolean } {
  const eq = token.indexOf('=');
  if (eq !== -1) {
    // `--flag=value` (value may be empty, e.g. `--sectors=`).
    return { value: token.slice(eq + 1), consumedNext: false };
  }
  // `--flag value`: the next token is the value. It may be an empty string
  // (e.g. `--sectors ""`), which is meaningful for --sectors.
  if (index + 1 >= argv.length) {
    throw new QueryArgsError(`${flag} requires a value.`);
  }
  return { value: argv[index + 1], consumedNext: true };
}

/**
 * Run a single `query`: parse the args, build the real collaborators, ensure
 * the index exists, assemble the Retrieval_Function, and run ONE `retrieve`
 * call. Prints only operational metadata (to stderr) and the final
 * `{ results }` JSON (to stdout).
 *
 * @returns the {@link RetrievalResult} envelope (also printed to stdout).
 */
export async function runQuery(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<RetrievalResult> {
  const region = env.AWS_REGION;
  if (!region || region.trim() === '') {
    throw new Error(
      'AWS_REGION must be set (query.ts calls real Bedrock + S3 Vectors).',
    );
  }

  // Parse first; a missing/blank query fails without touching AWS and without
  // ever echoing the query text (Requirement 3.9).
  const args = parseQueryArgs(argv);

  const { config, embeddingProvider, vectorStore, bucketName } =
    buildCollaborators(env);

  // Operational metadata only — never the query text. Printed to stderr so the
  // `{ results }` JSON on stdout stays clean for piping.
  console.error('[query] region          :', region);
  console.error('[query] vector bucket   :', bucketName);
  console.error('[query] index name      :', config.indexName);
  console.error('[query] embedding model :', embeddingProvider.modelId);
  if (args.enabledSectors === undefined) {
    console.error('[query] sectors         : (all)');
  } else {
    console.error('[query] sectors         :', args.enabledSectors.length);
  }
  if (args.maxResults !== undefined) {
    console.error('[query] max results     :', args.maxResults);
  }

  // Idempotent: a no-op when ingestion already created the index.
  await setupIndex(vectorStore, config);

  const retrieval = createRetrievalFunction({
    config,
    embeddingProvider,
    vectorStore,
  });

  const input: RetrievalInput = { query: args.query };
  if (args.enabledSectors !== undefined) {
    input.enabledSectors = args.enabledSectors;
  }
  if (args.maxResults !== undefined) {
    input.maxResults = args.maxResults;
  }

  const result = await retrieval.retrieve(input);

  // Only the structured result JSON is printed to stdout.
  console.log(JSON.stringify(result, null, 2));
  return result;
}

// Execute only when run directly (not when imported, e.g. by a test).
if (require.main === module) {
  runQuery(process.argv.slice(2)).catch((error: unknown) => {
    // Never log the query; surface only operational / validation errors.
    console.error(
      '\n[query] FAILED:',
      error instanceof Error ? error.message : error,
    );
    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }
    process.exitCode = 1;
  });
}
