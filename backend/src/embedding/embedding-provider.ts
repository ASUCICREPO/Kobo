/**
 * EmbeddingProvider abstraction for the Kobo RAG Knowledge Retrieval component
 * (Phase 1).
 *
 * The EmbeddingProvider wraps the configured embedding model behind a single
 * `embed(text) -> number[]` call. The SAME configured provider is used by both
 * the ingestion path and the retrieval path so the two stay aligned
 * (Requirement 2.3). The default is Amazon Bedrock Titan (Requirement 2.2),
 * overridable with an open-weight model.
 *
 * Mirrors the Architecture > Shared Abstractions and Components and Interfaces
 * > Embedding Provider sections of the design doc.
 */

import type { Config } from '../config/config';

/**
 * Wraps the configured embedding model and exposes a single `embed` call.
 * `modelId` and `dimension` describe the resolved model so the rest of the
 * system (index identity, record vectors) can stay tied to it.
 */
export interface EmbeddingProvider {
  /**
   * Convert text into an embedding vector. Rejects with a clear, descriptive
   * error when embedding fails (Requirement 2.4). Implementations MUST NOT log
   * the input text (privacy rule — Requirement 3.9).
   */
  embed(text: string): Promise<number[]>;
  /** The resolved embedding model identifier. */
  readonly modelId: string;
  /** The embedding vector dimension produced by the model. */
  readonly dimension: number;
}

/**
 * The configured provider key whose default is Amazon Bedrock Titan. Maps to
 * the Titan v2 text-embeddings model id used by `BedrockEmbeddingProvider`.
 */
export const BEDROCK_TITAN_PROVIDER = 'bedrock-titan';

/**
 * The Amazon Bedrock Titan Text Embeddings V2 model id. This is the single
 * hardcoded default mapped from the `'bedrock-titan'` provider key; all other
 * model identity flows from Config.
 */
export const BEDROCK_TITAN_MODEL_ID = 'amazon.titan-embed-text-v2:0';

/**
 * Resolve the configured EmbeddingProvider.
 *
 * Phase 1 behavior:
 * - `config.embeddingProvider === 'bedrock-titan'` (the default) resolves to a
 *   `BedrockEmbeddingProvider` using the Titan v2 embeddings model.
 * - Any other value is an unknown provider for Phase 1 and throws a clear
 *   error. Open-weight model support is a documented extension point: add a
 *   new branch here that returns an `EmbeddingProvider` for the open-weight
 *   model. It MUST NOT silently fall back to Bedrock.
 *
 * The factory returns the single provider instance used by both ingestion and
 * retrieval (Requirement 2.3).
 */
export function createEmbeddingProvider(config: Config): EmbeddingProvider {
  switch (config.embeddingProvider) {
    case BEDROCK_TITAN_PROVIDER: {
      // Imported lazily so that consumers wanting only the interface/stub do
      // not transitively load the AWS SDK.
      const { BedrockEmbeddingProvider } = require('./bedrock-embedding-provider') as typeof import('./bedrock-embedding-provider');
      return new BedrockEmbeddingProvider({
        modelId: BEDROCK_TITAN_MODEL_ID,
        dimension: config.embeddingDimension,
      });
    }
    default:
      throw new Error(
        `Unknown embeddingProvider "${config.embeddingProvider}". ` +
          `Phase 1 supports "${BEDROCK_TITAN_PROVIDER}". Open-weight model ` +
          `support is an extension point in createEmbeddingProvider; it must ` +
          `be added explicitly and must not silently fall back to Bedrock.`,
      );
  }
}
