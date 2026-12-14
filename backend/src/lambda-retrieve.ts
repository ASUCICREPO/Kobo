/**
 * Retrieve Lambda handler — REST endpoint (POST /retrieve).
 *
 * Accepts a retrieval request, runs the full 3-stage pipeline
 * (input-resolution → two-search → merge), and returns ResultItem[].
 *
 * The retrieval function is initialised once outside the handler
 * so it is reused across warm invocations (Lambda warm start).
 */

import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { createConfig } from './config/config';
import { createEmbeddingProvider } from './embedding/embedding-provider';
import { S3VectorStore } from './vectorstore/s3-vector-store';
import { createRetrievalFunction, type RetrievalFunction } from './retrieval/retrieval-function';
import type { RetrievalInput } from './types';

// Cached across warm invocations
let retrievalFn: RetrievalFunction | null = null;

async function getRetrievalFunction(): Promise<RetrievalFunction> {
  if (retrievalFn) return retrievalFn;

  const config            = createConfig();
  const embeddingProvider = createEmbeddingProvider(config);
  const vectorStore       = new S3VectorStore({
    vectorBucketName: process.env.VECTOR_BUCKET_NAME!,
    indexName:        process.env.INDEX_NAME!,
  });
  const rerankerModelArn  = process.env.RERANKER_MODEL_ARN;

  retrievalFn = createRetrievalFunction({ config, embeddingProvider, vectorStore, rerankerModelArn });
  return retrievalFn;
}

const respond = (statusCode: number, body: unknown): APIGatewayProxyResult => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': process.env.FRONTEND_URL ?? 'http://localhost:3000',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
  },
  body: JSON.stringify(body),
});

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> => {
  try {
    const body = JSON.parse(event.body ?? '{}') as {
      query?: string;
      sector?: string;
      settings?: string[];
      maxResults?: number;
      passageType?: string;
      includeSystemGuidance?: boolean;
    };

    const { query, sector, settings, maxResults, passageType, includeSystemGuidance } = body;

    if (!query || typeof query !== 'string' || query.trim() === '') {
      return respond(400, { error: 'query is required and must be a non-empty string' });
    }
    if (query.trim().length > 2000) {
      return respond(400, { error: 'query exceeds maximum length of 2000 characters' });
    }

    if (!settings || !Array.isArray(settings) || settings.length === 0) {
      return respond(400, {
        error: 'settings is required and must be a non-empty array, e.g. ["household"]',
      });
    }
    if (settings.length > 5) {
      return respond(400, { error: 'settings array must not exceed 5 entries' });
    }
    if (!settings.every(s => typeof s === 'string')) {
      return respond(400, { error: 'all entries in settings must be strings' });
    }

    if (!sector || typeof sector !== 'string' || sector.trim() === '') {
      return respond(400, {
        error: 'sector is required and must be a non-empty string, e.g. "wash"',
      });
    }

    const input: RetrievalInput = {
      query: query.trim(),
      enabledSectors: [sector.trim()],
      settings,
      maxResults: typeof maxResults === 'number' ? maxResults : 10,
      passageType: passageType === 'question' ? 'question' : 'any',
      includeSystemGuidance: includeSystemGuidance === true,
    };

    const fn = await getRetrievalFunction();
    const result = await fn.retrieve(input);

    return respond(200, result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Retrieval failed';
    console.error('[retrieve]', message);
    return respond(500, { error: 'Internal server error' });
  }
};
