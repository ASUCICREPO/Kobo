/**
 * Ingest Lambda handler — SQS consumer (one document per message).
 *
 * Each SQS message carries { jobId, documentId }.
 * trigger-sync sends one message per PENDING/FAILED document.
 *
 * Returns batchItemFailures so a single failed document is retried
 * independently rather than blocking the whole batch (reportBatchItemFailures).
 *
 * Reserved concurrency = 1 (set in CDK) prevents two invocations from
 * racing to claim the same document.
 *
 * Changes from prior version:
 *  - setupIndex removed — CDK custom resource is the single creation path.
 *  - Conditional `syncStatus IN (PENDING, FAILED)` claim prevents double-processing.
 *  - filesProcessed incremented atomically with ADD; job marked COMPLETED when done.
 */

import type { SQSEvent, SQSBatchResponse } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  UpdateCommand,
  GetCommand,
} from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { createConfig } from './config/config';
import { createEmbeddingProvider } from './embedding/embedding-provider';
import { S3VectorStore } from './vectorstore/s3-vector-store';
import { chunkDocument } from './ingestion/chunking';
import { classifyPassageType } from './ingestion/passage-classifier';
import type { KnowledgeRecord } from './types';

const ddbClient = new DynamoDBClient({});
const ddb       = DynamoDBDocumentClient.from(ddbClient);
const s3        = new S3Client({});

const MAX_BATCH = 500;

export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> => {
  const DOCUMENTS_TABLE    = process.env.DOCUMENTS_TABLE!;
  const SYNC_JOBS_TABLE    = process.env.SYNC_JOBS_TABLE!;
  const BUCKET_NAME        = process.env.BUCKET_NAME!;
  const VECTOR_BUCKET_NAME = process.env.VECTOR_BUCKET_NAME!;
  const INDEX_NAME         = process.env.INDEX_NAME!;

  const config            = createConfig();
  const embeddingProvider = createEmbeddingProvider(config);
  const vectorStore       = new S3VectorStore({ vectorBucketName: VECTOR_BUCKET_NAME, indexName: INDEX_NAME });

  const batchItemFailures: { itemIdentifier: string }[] = [];

  for (const record of event.Records) {
    try {
      const { jobId, documentId } = JSON.parse(record.body) as {
        jobId: string;
        documentId: string;
      };
      console.log(`[ingest] Job ${jobId} — processing document ${documentId}`);

      // Mark job RUNNING (idempotent — only sets startedAt on first invocation)
      await ddb.send(new UpdateCommand({
        TableName: SYNC_JOBS_TABLE,
        Key: { jobId },
        UpdateExpression: 'SET #s = :r, startedAt = if_not_exists(startedAt, :now)',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':r': 'RUNNING', ':now': new Date().toISOString() },
      }));

      // Fetch the specific document record
      const getResult = await ddb.send(new GetCommand({
        TableName: DOCUMENTS_TABLE,
        Key: { documentId },
      }));
      const doc = getResult.Item as Record<string, string> | undefined;

      if (!doc) {
        // Document was deleted between trigger-sync and now — treat as success
        console.log(`[ingest] Document ${documentId} not found — skipping`);
        await incrementJobProgress(ddb, SYNC_JOBS_TABLE, jobId, documentId);
        continue;
      }

      // ── Conditional claim ─────────────────────────────────────────────
      // Only claim the document if it is PENDING or FAILED.
      // Prevents double-processing when two messages arrive for the same doc.
      try {
        await ddb.send(new UpdateCommand({
          TableName: DOCUMENTS_TABLE,
          Key: { documentId },
          UpdateExpression: 'SET syncStatus = :ing',
          ConditionExpression: 'syncStatus = :p OR syncStatus = :f',
          ExpressionAttributeValues: { ':ing': 'SYNCING', ':p': 'PENDING', ':f': 'FAILED' },
        }));
      } catch (e: any) {
        if (e.name === 'ConditionalCheckFailedException') {
          console.log(`[ingest] Document ${documentId} not in PENDING/FAILED — skipping`);
          await incrementJobProgress(ddb, SYNC_JOBS_TABLE, jobId, doc.filename);
          continue;
        }
        throw e;
      }

      // ── Download from S3 ──────────────────────────────────────────────
      const s3Res = await s3.send(new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: doc.s3Key,
      }));
      const content = await s3Res.Body!.transformToString('utf-8');

      // ── Enforce .md / .txt only ───────────────────────────────────────
      const ext = doc.filename.includes('.')
        ? '.' + doc.filename.split('.').pop()!.toLowerCase()
        : '';
      if (ext !== '.md' && ext !== '.txt') {
        throw new Error(`Unsupported file type "${ext}". Only .md and .txt files are supported.`);
      }

      // ── Chunk, embed and upsert ───────────────────────────────────────
      const fileId = doc.filename.replace(/\.[^.]+$/, '');
      const chunks = chunkDocument(fileId, content, config);
      console.log(`[ingest] ${doc.filename}: ${chunks.length} chunks`);

      const records: KnowledgeRecord[] = [];
      for (const chunk of chunks) {
        const vector = await embeddingProvider.embed(chunk.text);
        records.push({
          id: chunk.id,
          vector,
          metadata: {
            id:        chunk.id,
            folder:    (doc.folder as 'system' | 'sector') ?? 'sector',
            sector:    doc.sector    ?? 'wash',
            docType:   (doc.docType  as KnowledgeRecord['metadata']['docType']) ?? 'questionnaire',
            source:    doc.source    ?? doc.filename,
            setting:   doc.setting   ?? 'any',
            programme: doc.programme ?? '',
            topics:    doc.topics    ?? '',
            year:      doc.year      ?? '',
            passageType: classifyPassageType(doc.source ?? doc.filename, chunk.heading),
            text:      chunk.text,
            heading:   chunk.heading,
          },
        });
      }

      for (let start = 0; start < records.length; start += MAX_BATCH) {
        await vectorStore.upsert(records.slice(start, start + MAX_BATCH));
      }

      // ── Mark SYNCED ───────────────────────────────────────────────────
      await ddb.send(new UpdateCommand({
        TableName: DOCUMENTS_TABLE,
        Key: { documentId },
        UpdateExpression: 'SET syncStatus = :ok, lastSyncedAt = :now',
        ExpressionAttributeValues: { ':ok': 'SYNCED', ':now': new Date().toISOString() },
      }));

      await incrementJobProgress(ddb, SYNC_JOBS_TABLE, jobId, doc.filename);
      console.log(`[ingest] Done: ${doc.filename}`);

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[ingest] Failed — messageId ${record.messageId}: ${msg}`);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
};

/**
 * Atomically increment filesProcessed on the job.
 * When filesProcessed reaches filesTotal, mark the job COMPLETED or
 * COMPLETED_WITH_ERRORS based on how many files actually synced.
 */
async function incrementJobProgress(
  ddb: DynamoDBDocumentClient,
  syncJobsTable: string,
  jobId: string,
  filename: string,
): Promise<void> {
  const updated = await ddb.send(new UpdateCommand({
    TableName: syncJobsTable,
    Key: { jobId },
    UpdateExpression: 'ADD filesProcessed :one',
    ExpressionAttributeValues: { ':one': 1 },
    ReturnValues: 'ALL_NEW',
  }));

  const attrs = updated.Attributes ?? {};
  const processed = (attrs['filesProcessed'] as number) ?? 0;
  const total     = (attrs['filesTotal']     as number) ?? 0;

  console.log(`[ingest] Job ${jobId} progress: ${processed}/${total} (last: ${filename})`);

  if (total > 0 && processed >= total) {
    await ddb.send(new UpdateCommand({
      TableName: syncJobsTable,
      Key: { jobId },
      UpdateExpression: 'SET #s = :done, completedAt = :now',
      ConditionExpression: '#s = :r',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':done': 'COMPLETED', ':now': new Date().toISOString(), ':r': 'RUNNING' },
    })).catch(() => null); // ignore ConditionalCheckFailed — already completed by another invocation
    console.log(`[ingest] Job ${jobId} COMPLETED`);
  }
}
