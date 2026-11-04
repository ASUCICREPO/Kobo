/**
 * Ingest Lambda handler — SQS consumer.
 *
 * Triggered by the sync queue. For each job:
 *  1. Scans DynamoDB for PENDING documents
 *  2. Downloads each file from S3
 *  3. Chunks the content using the existing chunkDocument() algorithm
 *  4. Embeds each chunk via Bedrock Titan V2
 *  5. Upserts vectors to S3 Vectors (kobo-rag-admin)
 *  6. Updates document syncStatus and job progress in DynamoDB
 */

import type { SQSEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { createConfig } from './config/config';
import { createEmbeddingProvider } from './embedding/embedding-provider';
import { S3VectorStore } from './vectorstore/s3-vector-store';
import { setupIndex } from './vectorstore/setup-index';
import { chunkDocument } from './ingestion/chunking';
import type { KnowledgeRecord } from './types';

const ddbClient = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(ddbClient);
const s3  = new S3Client({});

const MAX_BATCH = 500;

export const handler = async (event: SQSEvent): Promise<void> => {
  const DOCUMENTS_TABLE   = process.env.DOCUMENTS_TABLE!;
  const SYNC_JOBS_TABLE   = process.env.SYNC_JOBS_TABLE!;
  const BUCKET_NAME       = process.env.BUCKET_NAME!;
  const VECTOR_BUCKET_NAME = process.env.VECTOR_BUCKET_NAME!;
  const INDEX_NAME        = process.env.INDEX_NAME!;

  const config           = createConfig();
  const embeddingProvider = createEmbeddingProvider(config);
  const vectorStore      = new S3VectorStore({ vectorBucketName: VECTOR_BUCKET_NAME, indexName: INDEX_NAME });

  // Ensure the vector bucket + index exist (idempotent)
  await setupIndex(vectorStore, config);

  for (const record of event.Records) {
    const { jobId } = JSON.parse(record.body) as { jobId: string };
    console.log(`[ingest] Starting job ${jobId}`);

    // Mark job as RUNNING
    await ddb.send(new UpdateCommand({
      TableName: SYNC_JOBS_TABLE,
      Key: { jobId },
      UpdateExpression: 'SET #s = :r, startedAt = :now',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':r': 'RUNNING', ':now': new Date().toISOString() },
    }));

    // Fetch all PENDING documents
    const scan = await ddb.send(new ScanCommand({
      TableName: DOCUMENTS_TABLE,
      FilterExpression: 'syncStatus = :p',
      ExpressionAttributeValues: { ':p': 'PENDING' },
    }));

    const docs = (scan.Items ?? []) as Array<Record<string, string>>;
    console.log(`[ingest] ${docs.length} PENDING document(s) to process`);

    await ddb.send(new UpdateCommand({
      TableName: SYNC_JOBS_TABLE,
      Key: { jobId },
      UpdateExpression: 'SET filesTotal = :t',
      ExpressionAttributeValues: { ':t': docs.length },
    }));

    let processed = 0;

    for (const doc of docs) {
      const documentId = doc.documentId;
      try {
        console.log(`[ingest] Processing: ${doc.filename}`);

        // Mark document SYNCING
        await ddb.send(new UpdateCommand({
          TableName: DOCUMENTS_TABLE,
          Key: { documentId },
          UpdateExpression: 'SET syncStatus = :ing',
          ExpressionAttributeValues: { ':ing': 'SYNCING' },
        }));

        // Download from S3
        const s3Res = await s3.send(new GetObjectCommand({
          Bucket: BUCKET_NAME,
          Key: doc.s3Key,
        }));
        const content = await s3Res.Body!.transformToString('utf-8');

        // fileId = filename without extension (e.g. "jmp-core-questions-schools-2018")
        const fileId = doc.filename.replace(/\.[^.]+$/, '');

        // Chunk the document using the markdown-heading algorithm
        const chunks = chunkDocument(fileId, content, config);
        console.log(`[ingest] ${doc.filename}: ${chunks.length} chunks`);

        // Embed each chunk and build KnowledgeRecord[]
        const records: KnowledgeRecord[] = [];
        for (const chunk of chunks) {
          const vector = await embeddingProvider.embed(chunk.text);
          records.push({
            id: chunk.id,
            vector,
            metadata: {
              id:        chunk.id,
              folder:    (doc.folder as 'system' | 'sector') ?? 'sector',
              sector:    doc.sector   ?? 'wash',
              docType:   (doc.docType as KnowledgeRecord['metadata']['docType']) ?? 'questionnaire',
              source:    doc.source   ?? doc.filename,
              setting:   doc.setting  ?? 'any',
              programme: doc.programme ?? '',
              topics:    doc.topics   ?? '',
              year:      doc.year     ?? '',
              text:      chunk.text,
              heading:   chunk.heading,
            },
          });
        }

        // Upsert vectors in batches of 500 (S3 Vectors API limit)
        for (let start = 0; start < records.length; start += MAX_BATCH) {
          await vectorStore.upsert(records.slice(start, start + MAX_BATCH));
        }

        // Mark document SYNCED
        processed++;
        await ddb.send(new UpdateCommand({
          TableName: DOCUMENTS_TABLE,
          Key: { documentId },
          UpdateExpression: 'SET syncStatus = :ok, lastSyncedAt = :now',
          ExpressionAttributeValues: { ':ok': 'SYNCED', ':now': new Date().toISOString() },
        }));

        // Update job progress counter
        await ddb.send(new UpdateCommand({
          TableName: SYNC_JOBS_TABLE,
          Key: { jobId },
          UpdateExpression: 'SET filesProcessed = :n',
          ExpressionAttributeValues: { ':n': processed },
        }));

      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown error';
        console.error(`[ingest] Failed: ${doc.filename}: ${msg}`);
        await ddb.send(new UpdateCommand({
          TableName: DOCUMENTS_TABLE,
          Key: { documentId },
          UpdateExpression: 'SET syncStatus = :fail, errorMessage = :err',
          ExpressionAttributeValues: { ':fail': 'FAILED', ':err': msg },
        }));
      }
    }

    // Mark job COMPLETED
    await ddb.send(new UpdateCommand({
      TableName: SYNC_JOBS_TABLE,
      Key: { jobId },
      UpdateExpression: 'SET #s = :done, completedAt = :now',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':done': 'COMPLETED', ':now': new Date().toISOString() },
    }));

    console.log(`[ingest] Job ${jobId} done — ${processed}/${docs.length} files synced`);
  }
};
