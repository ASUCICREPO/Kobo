/**
 * StubEmbeddingProvider — a deterministic, in-memory EmbeddingProvider for
 * tests (subtask 3.2).
 *
 * The same input text always yields the same vector of length `dimension`
 * (deterministic), so ingestion and retrieval logic can be exercised without
 * calling AWS. A simple deterministic hashing scheme fills the vector. An
 * optional fail-on-demand switch lets error-path tests force `embed` to reject
 * with a clear error (Requirement 2.4).
 *
 * Mirrors the Shared Abstractions > EmbeddingProvider design: default is
 * Bedrock Titan in production (Requirement 2.2), while this stub satisfies the
 * same interface so the same configured provider contract is used by both
 * ingestion and retrieval in tests (Requirement 2.3).
 */

import {
  DEFAULT_EMBEDDING_DIMENSION,
  DEFAULT_EMBEDDING_PROVIDER,
} from '../config/config';
import type { EmbeddingProvider } from './embedding-provider';

/** Construction options for the stub. All default from Config-style values. */
export interface StubEmbeddingProviderOptions {
  /** Model id reported by the stub. Defaults to the provider key. */
  modelId?: string;
  /** Vector dimension produced by the stub. Defaults to 1024. */
  dimension?: number;
  /**
   * When true, every `embed` call rejects with a clear error, letting tests
   * exercise the embedding-failure path (Requirement 2.4). Can also be toggled
   * at runtime via {@link setFailOnEmbed}.
   */
  failOnEmbed?: boolean;
}

export class StubEmbeddingProvider implements EmbeddingProvider {
  public readonly modelId: string;
  public readonly dimension: number;

  private failOnEmbed: boolean;

  constructor(options: StubEmbeddingProviderOptions = {}) {
    this.modelId = options.modelId ?? DEFAULT_EMBEDDING_PROVIDER;
    this.dimension = options.dimension ?? DEFAULT_EMBEDDING_DIMENSION;
    this.failOnEmbed = options.failOnEmbed ?? false;
  }

  /** Toggle the fail-on-demand switch at runtime. */
  setFailOnEmbed(fail: boolean): void {
    this.failOnEmbed = fail;
  }

  /**
   * Deterministically embed `text`. Identical text always produces an
   * identical vector of length `dimension`. When the fail-on-demand switch is
   * set, rejects with a clear error instead.
   */
  async embed(text: string): Promise<number[]> {
    if (this.failOnEmbed) {
      // Does not include `text`, honoring the privacy rule.
      throw new Error('Stub embedding failed: fail-on-demand switch is enabled.');
    }

    const vector = new Array<number>(this.dimension);
    for (let i = 0; i < this.dimension; i++) {
      // Deterministic per (text, index): a stable hash mapped to [-1, 1).
      const h = hash32(`${text}#${i}`);
      vector[i] = (h / 0xffffffff) * 2 - 1;
    }
    return vector;
  }
}

/**
 * Deterministic 32-bit FNV-1a hash of a string, returned as an unsigned
 * integer. Pure and stable across runs, which is what makes the stub's
 * embeddings reproducible.
 */
function hash32(input: string): number {
  let h = 0x811c9dc5; // FNV offset basis
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    // 32-bit FNV prime multiply via shifts, kept in uint32 range.
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
