/**
 * BedrockEmbeddingProvider â€” the default EmbeddingProvider for Phase 1.
 *
 * Calls Amazon Bedrock Titan Text Embeddings (v2) via the Bedrock Runtime
 * `InvokeModel` API. The Titan embeddings request body is `{ inputText }` and
 * the response body is `{ embedding: number[] }`.
 *
 * Retry/backoff (why it exists): ingestion makes several hundred embedding
 * calls, and Bedrock occasionally returns a transient error ("The system
 * encountered an unexpected error during processing. Try your request again.")
 * for a call that worked moments earlier. To tolerate that, each `InvokeModel`
 * call is retried with exponential backoff and full jitter â€” up to 5 attempts,
 * a base delay of ~500 ms doubling each attempt, capped at ~8 s â€” but ONLY for
 * transient errors (see {@link isTransientError}). Deterministic client errors
 * (validation, access denied) are NOT retried and fail immediately with the
 * existing clear message, so a bad request is not retried five times.
 *
 * Standards honored:
 * - The Bedrock Runtime client is constructed once at instance level (AWS
 *   clients at module/instance level, per backend standards).
 * - Region comes from the environment (`AWS_REGION`); it is never hardcoded.
 * - The input text is NEVER logged (privacy rule â€” Requirement 3.9) â€” not on
 *   success, not on a retry, and not in any error message.
 * - Embedding failures reject with a clear, descriptive error wrapping the
 *   underlying cause (Requirement 2.4); after retries are exhausted the error
 *   states how many attempts were made.
 */

import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import type { InvokeModelCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import type { EmbeddingProvider } from './embedding-provider';

/** Shape of the Titan Text Embeddings InvokeModel request body. */
interface TitanEmbeddingRequestBody {
  inputText: string;
  dimensions: number;
  normalize: boolean;
}

/** Shape of the Titan Text Embeddings InvokeModel response body. */
interface TitanEmbeddingResponseBody {
  embedding: number[];
}

/**
 * Default retry policy for transient Bedrock errors. Up to 5 attempts (1
 * initial + 4 retries), a 500 ms base delay doubling each attempt, capped at
 * 8 s. Full jitter is applied to the capped delay to avoid thundering-herd
 * retries when many ingestion calls fail at once.
 */
export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BASE_DELAY_MS = 500;
export const DEFAULT_MAX_DELAY_MS = 8000;

/** Construction options. `modelId` and `dimension` are derived from Config. */
export interface BedrockEmbeddingProviderOptions {
  /** Titan embeddings model id, e.g. `amazon.titan-embed-text-v2:0`. */
  modelId: string;
  /** Expected embedding dimension (from Config), e.g. 1024. */
  dimension: number;
  /**
   * Optional pre-constructed client, primarily for testing. When omitted a
   * client is constructed at instance level with the region taken from the
   * `AWS_REGION` environment variable.
   */
  client?: BedrockRuntimeClient;
  /**
   * Max number of attempts for a single embed call (1 initial + retries).
   * Defaults to {@link DEFAULT_MAX_ATTEMPTS} (5). Must be >= 1.
   */
  maxAttempts?: number;
  /** Base backoff delay in ms. Defaults to {@link DEFAULT_BASE_DELAY_MS}. */
  baseDelayMs?: number;
  /** Backoff cap in ms. Defaults to {@link DEFAULT_MAX_DELAY_MS}. */
  maxDelayMs?: number;
  /**
   * Injectable sleep, primarily for testing so retries do not actually wait.
   * Defaults to a real `setTimeout`-based delay.
   */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Injectable uniform random source in [0, 1), primarily for deterministic
   * tests of the jitter. Defaults to `Math.random`.
   */
  random?: () => number;
}

export class BedrockEmbeddingProvider implements EmbeddingProvider {
  public readonly modelId: string;
  public readonly dimension: number;

  private readonly client: BedrockRuntimeClient;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(options: BedrockEmbeddingProviderOptions) {
    this.modelId = options.modelId;
    this.dimension = options.dimension;
    // Region is read from the environment by the SDK default provider chain
    // (AWS_REGION); do not hardcode a region here.
    this.client =
      options.client ??
      new BedrockRuntimeClient(
        process.env.AWS_REGION ? { region: process.env.AWS_REGION } : {},
      );
    this.maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    this.baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
    this.maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
  }

  /**
   * Embed `text` via Bedrock Titan. Never logs `text`. Retries transient
   * Bedrock errors with exponential backoff + jitter (up to `maxAttempts`),
   * and rejects immediately on deterministic client errors (validation,
   * access denied). Rejects with a clear error prefixed `Bedrock embedding
   * failed:` when the underlying call fails or the response is malformed.
   */
  async embed(text: string): Promise<number[]> {
    const body: TitanEmbeddingRequestBody = {
      inputText: text,
      dimensions: this.dimension,
      normalize: true,
    };

    const response = await this.invokeWithRetry(body);

    let parsed: TitanEmbeddingResponseBody;
    try {
      const raw = new TextDecoder().decode(response.body);
      parsed = JSON.parse(raw) as TitanEmbeddingResponseBody;
    } catch (cause) {
      throw new Error(
        `Bedrock embedding failed: could not parse response from model ` +
          `"${this.modelId}": ${messageOf(cause)}`,
        cause instanceof Error ? { cause } : undefined,
      );
    }

    if (!Array.isArray(parsed.embedding) || parsed.embedding.length === 0) {
      throw new Error(
        `Bedrock embedding failed: model "${this.modelId}" returned no ` +
          `embedding vector.`,
      );
    }

    return parsed.embedding;
  }

  /**
   * Send the `InvokeModel` command, retrying transient failures with
   * exponential backoff and full jitter. Never logs the input text. On a
   * non-transient error it rethrows immediately with the clear message. When
   * all attempts are exhausted on transient errors the thrown message states
   * how many attempts were made.
   */
  private async invokeWithRetry(
    body: TitanEmbeddingRequestBody,
  ): Promise<InvokeModelCommandOutput> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        return await this.client.send(
          new InvokeModelCommand({
            modelId: this.modelId,
            contentType: 'application/json',
            accept: 'application/json',
            body: JSON.stringify(body),
          }),
        );
      } catch (cause) {
        lastError = cause;

        const transient = isTransientError(cause);
        const attemptsLeft = attempt < this.maxAttempts;

        // Non-transient (e.g. ValidationException, AccessDeniedException) fails
        // immediately with the existing clear message â€” never retried.
        if (!transient) {
          throw this.invokeError(cause);
        }

        // Transient but out of attempts â€” fall through to the exhausted error.
        if (!attemptsLeft) {
          break;
        }

        // Transient and attempts remain â€” back off, then retry.
        await this.sleep(this.backoffDelayMs(attempt));
      }
    }

    // All attempts exhausted on transient errors. State the attempt count.
    throw new Error(
      `Bedrock embedding failed: InvokeModel call to model "${this.modelId}" ` +
        `failed after ${this.maxAttempts} attempt` +
        `${this.maxAttempts === 1 ? '' : 's'}: ${messageOf(lastError)}`,
      lastError instanceof Error ? { cause: lastError } : undefined,
    );
  }

  /**
   * Build the immediate-failure error for a non-transient cause. Deliberately
   * does NOT include the input text in the message.
   */
  private invokeError(cause: unknown): Error {
    return new Error(
      `Bedrock embedding failed: InvokeModel call to model "${this.modelId}" ` +
        `failed: ${messageOf(cause)}`,
      cause instanceof Error ? { cause } : undefined,
    );
  }

  /**
   * Exponential backoff with full jitter for a given 1-based attempt number.
   * The uncapped delay is `baseDelayMs * 2^(attempt - 1)`, capped at
   * `maxDelayMs`, then multiplied by a uniform random factor in [0, 1) (full
   * jitter). For example with the defaults: attempt 1 draws from [0, 500) ms,
   * attempt 2 from [0, 1000), attempt 3 from [0, 2000), attempt 4 from
   * [0, 4000), all capped at 8000.
   */
  private backoffDelayMs(attempt: number): number {
    const uncapped = this.baseDelayMs * Math.pow(2, attempt - 1);
    const capped = Math.min(uncapped, this.maxDelayMs);
    return Math.floor(this.random() * capped);
  }
}

/**
 * The Bedrock Runtime exception `name` values that are transient and worth
 * retrying. Verified against the installed `@aws-sdk/client-bedrock-runtime`
 * error model (`models/errors.d.ts`):
 * - `InternalServerException` (server fault) â€” "unexpected error during
 *   processing. Try your request again."
 * - `ThrottlingException` â€” account quota / rate limiting.
 * - `ServiceUnavailableException` (server fault) â€” service not available.
 * - `ModelTimeoutException` â€” processing exceeded the model timeout.
 * - `ModelNotReadyException` â€” model not ready to serve inference yet.
 *
 * Deliberately NOT included (deterministic client errors â€” fail immediately):
 * `ValidationException`, `AccessDeniedException`, `ResourceNotFoundException`,
 * `ConflictException`, `ServiceQuotaExceededException`.
 */
export const TRANSIENT_BEDROCK_ERROR_NAMES: ReadonlySet<string> = new Set([
  'InternalServerException',
  'ThrottlingException',
  'ServiceUnavailableException',
  'ModelTimeoutException',
  'ModelNotReadyException',
]);

/**
 * Lower-cased network-level error names/codes that indicate a transient
 * connection problem (timeouts, resets) worth retrying. These are not modeled
 * Bedrock exceptions â€” they surface from the underlying HTTP/socket layer.
 */
const TRANSIENT_NETWORK_ERROR_NAMES: ReadonlySet<string> = new Set([
  'timeouterror',
  'requesttimeout',
  'requesttimeouterror',
  'requestabortederror',
  'etimedout',
  'econnreset',
  'econnrefused',
  'epipe',
  'enotfound',
  'eai_again',
]);

/**
 * Decide whether an error thrown by `InvokeModel` is transient and should be
 * retried. Transient when ANY of:
 * - the error `name` is a known transient Bedrock exception
 *   ({@link TRANSIENT_BEDROCK_ERROR_NAMES});
 * - the SDK marks it `$retryable` (e.g. `ModelNotReadyException`);
 * - the HTTP status code (from `$metadata.httpStatusCode` or a `statusCode` /
 *   `$response.statusCode` field) is a 5xx, or 429 (Too Many Requests);
 * - the error `name`/`code` is a known network timeout/reset.
 *
 * Validation and access-denied errors do not match any of these and are
 * therefore treated as non-transient (fail immediately).
 */
export function isTransientError(cause: unknown): boolean {
  if (typeof cause !== 'object' || cause === null) {
    return false;
  }

  const err = cause as {
    name?: unknown;
    code?: unknown;
    $retryable?: unknown;
    $metadata?: { httpStatusCode?: unknown };
    statusCode?: unknown;
    $response?: { statusCode?: unknown };
  };

  // 1. Modeled transient Bedrock exceptions (by name).
  if (typeof err.name === 'string' && TRANSIENT_BEDROCK_ERROR_NAMES.has(err.name)) {
    return true;
  }

  // 2. SDK-declared retryable shapes (e.g. ModelNotReadyException sets
  //    $retryable). Presence of the property is the SDK's own signal.
  if (err.$retryable !== undefined && err.$retryable !== null) {
    return true;
  }

  // 3. HTTP status: retry 5xx (server) and 429 (throttling).
  const status =
    toStatusCode(err.$metadata?.httpStatusCode) ??
    toStatusCode(err.statusCode) ??
    toStatusCode(err.$response?.statusCode);
  if (status !== undefined && (status === 429 || (status >= 500 && status <= 599))) {
    return true;
  }

  // 4. Network-level timeout / reset errors (by name or code).
  const name = typeof err.name === 'string' ? err.name.toLowerCase() : '';
  const code = typeof err.code === 'string' ? err.code.toLowerCase() : '';
  if (
    TRANSIENT_NETWORK_ERROR_NAMES.has(name) ||
    TRANSIENT_NETWORK_ERROR_NAMES.has(code)
  ) {
    return true;
  }

  return false;
}

/** Coerce a possibly-unknown status code value to a number, or undefined. */
function toStatusCode(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Default sleep backed by `setTimeout`. */
function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Extract a human-readable message from an unknown thrown value. */
function messageOf(cause: unknown): string {
  if (cause instanceof Error) {
    return cause.message;
  }
  return String(cause);
}