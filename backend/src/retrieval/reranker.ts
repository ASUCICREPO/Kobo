/**
 * Reranker stage — wraps the Amazon Bedrock Rerank API
 * (`bedrock-agent-runtime` service endpoint).
 *
 * Called by retrieval-function.ts when `passageType='question'` and a
 * reranker model ARN is configured. Receives the full sector candidate pool
 * (up to `rerankerCandidates` = 30 chunks) and returns the top `topN` chunks
 * reordered by the model's relevance scores so the downstream merge/cap stage
 * uses the reranker's ordering rather than the raw embedding distance.
 *
 * System floor chunks bypass this stage — they are exempt from reranking and
 * handled by merge.ts.
 *
 * Privacy rule (Requirement 3.9): the query text is passed to the Bedrock
 * Rerank API but is never logged here.
 *
 * Error handling: if the Rerank API call fails (transient error, model
 * unavailable, etc.) the function logs the error and falls back to the
 * embedding-scored ordering so the retrieval request still succeeds.
 */

import {
  BedrockAgentRuntimeClient,
  RerankCommand,
} from '@aws-sdk/client-bedrock-agent-runtime';
import type { ScoredChunk } from './search';

/** Module-level client — reused across warm Lambda invocations. */
const bedrockAgentClient = new BedrockAgentRuntimeClient({
  region: process.env.AWS_REGION ?? 'us-west-2',
});

/**
 * Rerank `chunks` against `query` using the Amazon Rerank model, returning
 * up to `topN` chunks ordered by relevance score (highest first).
 *
 * Each returned chunk has its `score` replaced with the model's
 * `relevanceScore` so the merge/cap stage uses reranker ordering.
 *
 * @param query     The user query. Never logged.
 * @param chunks    Sector candidates to rerank (up to rerankerCandidates).
 * @param modelArn  Full ARN of the Amazon Rerank foundation model.
 * @param topN      How many reranked results to return (= effectiveMaxResults).
 * @returns         Top `topN` chunks by reranker relevance, or the original
 *                  chunks sorted by embedding score on error.
 */
export async function rerankChunks(
  query: string,
  chunks: ScoredChunk[],
  modelArn: string,
  topN: number,
): Promise<ScoredChunk[]> {
  if (chunks.length === 0) return [];

  try {
    const command = new RerankCommand({
      queries: [{ type: 'TEXT', textQuery: { text: query } }],
      sources: chunks.map((chunk) => ({
        type: 'INLINE',
        inlineDocumentSource: {
          type: 'TEXT',
          textDocument: { text: chunk.metadata.text },
        },
      })),
      rerankingConfiguration: {
        type: 'BEDROCK_RERANKING_MODEL',
        bedrockRerankingConfiguration: {
          modelConfiguration: { modelArn },
          numberOfResults: Math.min(topN, chunks.length),
        },
      },
    });

    const response = await bedrockAgentClient.send(command);

    if (!response.results || response.results.length === 0) {
      console.error('[reranker] Empty results from Rerank API, falling back to embedding scores');
      return [...chunks].sort((a, b) => b.score - a.score).slice(0, topN);
    }

    // Reorder the original chunks by the reranker's ranking, preserving each
    // chunk's original embedding score. The reranker determines the ORDER;
    // the embedding similarity score remains the value that the downstream
    // merge/threshold stage filters against (the threshold is calibrated for
    // cosine similarity, not for the reranker's relevance score scale).
    return response.results
      .filter((r) => r.index !== undefined && r.relevanceScore !== undefined)
      .map((r) => chunks[r.index!]);
  } catch (err) {
    // Graceful degradation: log the error but return embedding-scored results
    // so the retrieval request still succeeds.
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `[reranker] Rerank API call failed, falling back to embedding scores: ${message}`,
    );
    return [...chunks].sort((a, b) => b.score - a.score).slice(0, topN);
  }
}
