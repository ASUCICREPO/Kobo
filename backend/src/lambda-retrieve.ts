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
import { setupIndex } from './vectorstore/setup-index';
import { createRetrievalFunction, type RetrievalFunction } from './retrieval/retrieval-function';
import type { RetrievalInput } from './types';

// Cached across warm invocations
let retrievalFn: RetrievalFunction | null = null;

async function getRetrievalFunction(): Promise<RetrievalFunction> {
  if (retrievalFn) return retrievalFn;

  const config           = createConfig();
  const embeddingProvider = createEmbeddingProvider(config);
  const vectorStore      = new S3VectorStore({
    vectorBucketName: process.env.VECTOR_BUCKET_NAME!,
    indexName:        process.env.INDEX_NAME!,
  });

  await setupIndex(vectorStore, config);
  retrievalFn = createRetrievalFunction({ config, embeddingProvider, vectorStore });
  return retrievalFn;
}

const respond = (statusCode: number, body: unknown): APIGatewayProxyResult => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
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
    };

    const { query, sector, settings, maxResults } = body;

    if (!query || typeof query !== 'string' || query.trim() === '') {
      return respond(400, { error: 'query is required and must be a non-empty string' });
    }

    // settings is required — scopes results to the correct deployment context.
    if (!settings || !Array.isArray(settings) || settings.length === 0) {
      return respond(400, {
        error: 'settings is required and must be a non-empty array, e.g. ["household"]',
      });
    }

    // sector is required — scopes the sector search to the correct knowledge domain.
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
    };

    const fn = await getRetrievalFunction();
    const result = await fn.retrieve(input);

    return respond(200, result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Retrieval failed';
    console.error('[retrieve]', message);
    return respond(500, { error: message });
  }
};
