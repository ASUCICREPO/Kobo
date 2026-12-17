# Architecture Deep Dive

This document explains how the Kobo knowledge retrieval and admin system is built: the components, how requests flow through them, how data is stored, and how the system is secured and scaled. It describes what the code in this repository does. For deployment steps see the [Deployment Guide](./deploymentGuide.md), and for the API routes see the [API Documentation](./APIDoc.md).

## Architecture Diagram

![Kobo architecture diagram showing the retrieval path and the admin and ingestion path](./media/kobo_architecture.png)

The items in yellow, the form builder or AI agent and the Kobo team admin, are outside this repository and are managed by Kobo.

---

## System Boundaries

The system has three parts.

- **Retrieval.** Kobo's form builder or AI agent sends a query to `POST /retrieve` and receives the most relevant passages from the knowledge base as JSON. The form builder and the AI agent are outside this repository and are managed by Kobo. This system only retrieves and returns knowledge. It does not generate questions or assemble surveys.
- **Admin.** Kobo team admins use a web app to upload, view and delete documents, change their own settings, and try queries on the Search page. Each upload starts a sync. The app is hosted on AWS Amplify.
- **Ingestion.** A sync turns the uploaded documents into searchable passages: it splits each document into chunks, embeds them and stores the vectors.

The knowledge base has two tiers. Records in the **system** tier hold question-design guidance and are searched only when a request sets `includeSystemGuidance: true`. They come from one document, the Questionnaire Methodology Reference. Records in a **sector** tier (for example `wash`) hold sector knowledge and are searched only for the sector the caller names.

---

## Request Flows

### Sign-in

1. The browser sends the email and password directly to Amazon Cognito (the `USER_PASSWORD_AUTH` flow) using the app client ID.
2. Cognito returns an ID token, an access token and a refresh token. The web app keeps all three in the browser's local storage.
3. Every call to the API carries the ID token as a bearer token. API Gateway checks it with a Cognito authorizer before any Lambda runs.
4. When a token has expired, the client refreshes it with the refresh token and retries the request.
5. Password reset uses Cognito's forgot-password flow. Cognito emails a code, and the user sets a new password on the `/verify` page.

### Upload and sync

1. On the Upload page, the admin picks a file, chooses the document tier (sector document or system guidance), and fills in the sector, setting, programme name, document type, year, source and topics. For system guidance the app fixes the sector to `general` and the setting to `any`.
2. The browser calls `POST /documents/upload-url`. The Lambda checks the file name and extension and returns a presigned S3 upload URL that is valid for five minutes. The object key is `documents/` plus a random UUID plus the file name.
3. The browser uploads the file straight to the S3 documents bucket with that URL.
4. The browser calls `POST /documents` to save the document's metadata. The record starts with the status `PENDING`. The document ID is the file name.
5. The browser calls `POST /sync`. The trigger-sync Lambda counts the pending documents, writes a sync job record and puts the job ID on the SQS queue.
6. SQS starts the ingestion Lambda (one message at a time). It marks the job `RUNNING`, finds every document that is `PENDING`, and processes them one after another:
   - set the document to `SYNCING`
   - read the file from S3 as UTF-8 text
   - split it into chunks
   - tag each chunk's passage type (`question` or `overview`)
   - embed each chunk with Amazon Bedrock
   - store the vectors in S3 Vectors, in batches of up to 500
   - set the document to `SYNCED`, or to `FAILED` with an error message
7. The job ends as `COMPLETED`. The admin app does not poll for progress. The Documents page shows each document's status when it loads (Pending, Processing, Ready or Failed), and the Upload page shows when the last sync completed and how many files it processed (`GET /sync/status` without a job ID).

### Retrieval

1. The caller sends `POST /retrieve` with `query`, `sector` and `settings`, and optionally `maxResults`, `passageType` and `includeSystemGuidance`, plus a Cognito token.
2. API Gateway authorizes the request and invokes the retrieve Lambda, which checks that the three required fields are present.
3. The Lambda runs the retrieval pipeline described below and returns `{ "results": [...] }`, plus `"fallbackUsed": true` when the question-only search found nothing.

The Search page in the admin app calls this same route, without `passageType` or `includeSystemGuidance`, so it shows sector passages of every type.

### Delete a document

The delete Lambda works in this order, so that a failure leaves the record visible and the delete can be retried:

1. Read the document record.
2. Find and delete the document's vectors in S3 Vectors (paginated, using the filename-derived `fileId:` prefix to target only this document's vectors).
3. Delete the file from the S3 documents bucket.
4. Delete the document record.

If vector deletion fails, the Lambda returns a 500 and the document record is preserved, so the admin can retry. The S3 file and DynamoDB record are only removed after the vectors are confirmed deleted.

### Settings

Each user has a settings record keyed by their Cognito user ID. `GET /settings` and `PUT /settings` read and update it. Only the theme, text size, full name, email and organization can be changed.

---

## Retrieval Pipeline in Detail

The retrieval code is TypeScript in `backend/src/retrieval/`. The same code serves the retrieve Lambda and the command-line scripts.

1. **Resolve the input.** A missing or blank query is rejected. `maxResults` defaults to 10 and is capped at 30. For the command-line scripts, an omitted sector list means all sectors, and an empty list means no sector search. The retrieve Lambda always passes exactly the one sector the caller named. `passageType` is `question` only when the caller sends exactly that value, otherwise `any`. `includeSystemGuidance` is `true` only when the caller sends `true`.
2. **Embed the query once** with Amazon Titan Text Embeddings V2 (1,024 dimensions). If the embedding fails, the caller gets a clear error. The query text is never logged.
3. **Search the system tier (optional).** Only when `includeSystemGuidance` is `true`: one search filtered to the system folder, returning up to 10 results. Otherwise the system pool is empty.
4. **Search the sector tier.** The search is filtered to the sector and to the requested settings plus documents tagged `any`. If several settings are given, one search runs per setting in parallel, and a passage found more than once keeps its best score.
   - With `passageType: "question"`, the filter also requires `passageType = question`, and the search fetches 30 candidates (`rerankerCandidates`) so the reranker has a larger pool.
   - Otherwise it fetches up to the effective `maxResults`.
   - **Fallback.** If the question-only search returns nothing, the sector search runs again without the passage type filter, and the response sets `fallbackUsed: true`.
5. **Convert distance to similarity.** S3 Vectors returns a distance. With the cosine metric, the similarity is 1 minus the distance. Everything after this point uses the similarity, where higher is better.
6. **Rerank (question passages only).** When `passageType` is `question`, reranking is enabled, a reranker model is configured, the fallback was not used and there are sector candidates, the candidates are sent to the Amazon Bedrock Rerank API with Amazon Rerank (`amazon.rerank-v1:0`). The best effective `maxResults` candidates are kept, each with its original similarity score. If the Rerank call fails, the candidates with the highest similarity are kept instead, so the request still succeeds. System passages are never reranked.
7. **Reserve the system floor.** When system passages were returned, the two best are always kept, even if they score low. With fewer than two system passages, only those are kept. Floor passages count toward `maxResults`, and they are sorted by score with the rest rather than placed first.
8. **Apply the relevance threshold.** Every other passage that scores below the threshold is dropped. The threshold is 0, because the passage type filter and the reranker act as the quality gates, and a higher similarity cutoff would remove passages the reranker chose.
9. **Merge, sort and cap.** The results are merged without duplicates, sorted once by score from high to low with ties broken by passage ID, and cut to the effective `maxResults`. The floor passages are kept and the lowest-ranked others are dropped first.
10. **Return** each result with `id`, `text`, `folder`, `sector`, `docType`, `source`, `heading`, `score`, `setting`, `programme`, `topics` and `year`, plus `fallbackUsed: true` at the top level when the fallback was used.

The defaults are in `backend/src/config/config.ts`:

| Setting | Default |
|---------|---------|
| Default results per request | 10 |
| Maximum results per request | 30 |
| System passages always returned (when `includeSystemGuidance` is `true`) | 2 |
| Top results fetched by the system search | 10 |
| Minimum relevance score | 0 |
| Reranker enabled (`DEFAULT_RERANKER_ENABLED`) | `true` |
| Sector candidates fetched for reranking (`DEFAULT_RERANKER_CANDIDATES`) | 30 |
| Embedding model | Titan Text Embeddings V2, 1,024 dimensions, cosine distance |
| Reranker model | Amazon Rerank v1 (`amazon.rerank-v1:0`), set by the `RERANKER_MODEL_ARN` environment variable on the retrieve Lambda |

---

## Ingestion Pipeline in Detail

The ingestion code is in `backend/src/ingestion/` and runs inside the ingestion Lambda. The command-line script `backend/src/ingest.ts` uses the same chunking code with a manifest file instead of the admin app.

- **Chunking.** Every document is chunked the same way, whatever its type. The text is split at markdown headings. Pieces under 200 characters are merged into a neighbour. Pieces over 2,000 characters are split at natural boundaries (a blank line, a line break or the end of a sentence) with 200 characters of overlap. A heading is never stored on its own.
- **Passage IDs.** An ID is the file name without its extension, a colon, and a zero-padded position, for example `my-file:0007`. IDs are stable for an unchanged file, and storing a record with an existing ID replaces it.
- **Passage type.** Each chunk is classified as `question` or `overview` by `backend/src/ingestion/passage-classifier.ts`, using fixed rules and no model call. The rules are applied in order:
  1. Every chunk from six documents with no question-level headings is `overview`: the Questionnaire Methodology Reference, JMP Service Ladders, JMP Menstrual Health and Bathing Indicators 2025, MICS7 Water Quality Testing Form 2024, JMP SMOSS Global Indicators 2025 and JMP SMOSS Service Authority and Provider Surveys 2025. These are matched by the document's source name.
  2. For other documents, a chunk is `question` when its heading starts with a known question code, for example `W1`, `XW12`, `G-S3`, `S01a`, `IH2`, `WS5`, `HW1`, `UN15A`, `C1.`, `1a.` or a named Sphere standard such as "Water supply standard 2".
  3. Everything else is `overview`.

  Both the ingestion Lambda and the command-line ingestion script store the result as `passageType`.
- **Embedding.** Each chunk is embedded with the same model that is used for queries. The Lambda requests one embedding at a time.
- **Stored record.** Each vector is stored with the metadata described under [Data Model](#data-model).

---

## Cloud Services and Technology Stack

### Frontend

- **Next.js 16 and React 19** (App Router, TypeScript, Tailwind CSS 4) in `frontend/`.
- **AWS Amplify** builds the app from the `main` branch and hosts it. The Amplify app is set up outside this repository.
- The browser talks to Cognito for sign-in and to API Gateway for everything else.

### Backend

- **AWS CDK** (TypeScript) defines the infrastructure in `backend/lib/kobo-admin-stack.ts`.
- **Amazon API Gateway** exposes a REST API (stage `prod`). Every route uses the Cognito authorizer.
- **AWS Lambda:**
  - Eight Python 3.12 functions handle the admin routes: list, upload URL, save metadata, delete, trigger sync, sync status, get settings and update settings.
  - Two Node.js 22 functions run the TypeScript code: the **ingestion** function (started from SQS, up to 15 minutes, 512 MB) and the **retrieve** function (up to 30 seconds, 256 MB).
- **Amazon SQS** carries sync jobs, with a dead-letter queue that receives a message after three failed attempts.
- **Amazon Cognito** holds the admin users.

### AI and search

- **Amazon Bedrock** provides Titan Text Embeddings V2 for embeddings, and Amazon Rerank v1 for reranking question passages through the Bedrock Rerank API. The embedding model is a configuration setting, and the reranker model is set by the `RERANKER_MODEL_ARN` environment variable.
- **Amazon S3 Vectors** stores and searches the vectors.

### Data storage

- **Amazon S3** stores the uploaded documents.
- **Amazon DynamoDB** stores document records, sync jobs and user settings, with on-demand billing.

---

## Data Model

### DynamoDB

| Table | Key | Main attributes |
|-------|-----|-----------------|
| Documents | `documentId` (the file name) | `filename`, `sector`, `setting`, `programme`, `docType`, `topics` (comma-separated), `year`, `source`, `s3Key`, `fileSize`, `uploadedBy` (the uploader's email), `uploadedAt` (UTC), `syncStatus`, `lastSyncedAt`, `errorMessage` |
| Settings | `userId` (the Cognito user ID) | `theme`, `textSize`, `fullName`, `email`, `organization` |
| Sync jobs | `jobId` | `status`, `createdAt`, `startedAt`, `completedAt`, `filesTotal`, `filesProcessed`, and a `ttl` that removes the record after 7 days |

A document's `syncStatus` is `PENDING`, `SYNCING`, `SYNCED`, `FAILED`, or `COMPLETED_WITH_ERRORS`. A sync job's `status` is `PENDING`, `RUNNING`, `COMPLETED`, or `COMPLETED_WITH_ERRORS`. The documents table has a secondary index on `sector` and `uploadedAt`, and point-in-time recovery is on.

### S3 documents bucket

Objects are stored under `documents/<uuid>-<file name>`. The bucket blocks all public access and requires TLS.

### Vector index

The index uses 32-bit float vectors with 1,024 dimensions and the cosine metric. A record's key is the passage ID.

| Metadata | Type | Content |
|----------|------|---------|
| `id`, `folder`, `sector`, `docType`, `source`, `setting`, `programme`, `topics`, `year`, `passageType` | Filterable | Short values used to scope searches. `passageType` is `question` or `overview`. |
| `text`, `heading` | Not filterable | The passage text and its section heading |

The two non-filterable keys are declared when the index is created and cannot be changed afterwards. See the S3 Vectors [limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html) for the metadata size limits.

---

## Infrastructure as Code

The CDK app (`backend/bin/backend.ts`) defines one stack: `KoboAdminStack`.

```text
backend/
  bin/backend.ts               CDK app entry point
  lib/kobo-admin-stack.ts      The admin system
  lambda/<name>/index.py       Python handlers
  src/                         TypeScript retrieval and ingestion code
```

Notes on how the stack is built:

- **One stack, one file.** `kobo-admin-stack.ts` creates the user pool, tables, queues, buckets, Lambdas, API and outputs. The Lambdas get their resource names from environment variables the stack sets.
- **Bundling.** The two Node.js Lambdas are bundled with esbuild. The Python Lambdas are packaged from their folders.
- **Vector bucket and index.** A CDK custom resource creates them at deployment. The stack does not delete them when it is destroyed. The ingest Lambda does not recreate the index — CDK is the single source of truth for index creation.
- **Lambda architecture.** All Lambdas run on `arm64` for consistent performance and cost.
- **Admin group.** A Cognito group named `kobo-admin` is created by the stack. Every human admin must be added to this group. The `/retrieve` route is open to any user in the pool (for Kobo's integration).
- **Security checks.** The stack runs the cdk-nag AWS Solutions checks on every synthesis.
- **Deployment automation.** The repository has no deployment pipeline. The backend is deployed by running `cdk deploy`, and the web app is built by Amplify when `main` changes.

---

## Security Model

### Implemented controls

- **Sign-in.** Self-sign-up is off. Users sign in with an email address and a password of at least 8 characters with upper-case, lower-case, a digit and a symbol. Cognito returns the same response whether or not an email is registered, so the user list cannot be probed.
- **API.** Every route requires a valid Cognito token. The Lambdas read the caller's identity from the token's claims: the email for the uploader, and the user ID for settings. Admin routes check that the caller belongs to the `kobo-admin` Cognito group. The `/retrieve` route is open to any user in the pool, so Kobo's form builder or AI agent can call it without joining the admin group.
- **Callers of `/retrieve`.** A caller signs in as a Cognito user. The stack has no API key and no machine-to-machine client.
- **Uploads.** The presigned POST expires after five minutes. The upload Lambda strips path components from the file name, limits its length, and accepts only `.md` and `.txt` files. A random UUID in the object key stops two uploads from overwriting each other in S3. The presigned POST enforces a maximum file size of 50 MB server-side.
- **Storage.** DynamoDB tables use AWS-managed encryption. SQS queues use managed server-side encryption. The queues and the documents bucket require TLS. The documents bucket blocks public access, and S3 encrypts new objects by default.
- **Least privilege.** Each function has its own IAM role. The retrieve Lambda can only read from the vector store. Only the ingestion and delete functions can write or delete vectors. Permission to invoke Bedrock models is limited to the embedding model and the Amazon Rerank model. Two permissions use a wildcard, and the stack records both as accepted exceptions: the vector store permissions on the bucket's index ARNs, and `bedrock:Rerank` on the retrieve Lambda, because AWS does not support resource-level permissions for that action.
- **Privacy.** The retrieval code never logs the query text.
- **Browser sessions.** The web app keeps the ID, access and refresh tokens in local storage.

### Controls the stack records as deferred

The stack documents each cdk-nag finding it accepts. The deferred items, with the reason the stack gives, are:

| Control | Reason recorded in the stack |
|---------|------------------------------|
| Multi-factor authentication | An internal admin tool for one organization |
| Cognito advanced security (Plus tier) | Extra cost for a pool with very few users |
| Web application firewall | Described as an internal admin UI behind Cognito |
| API Gateway request validators | Input is validated inside each Lambda handler |
| S3 access logs on the documents bucket | Document access is tracked through the documents table |
| KMS key for the SQS queues | The queues hold only job IDs |
| Point-in-time recovery on the settings and sync-job tables | They hold only preferences and short-lived job state |

---

## Scalability and Performance

- **Compute.** Lambda scales with demand. DynamoDB uses on-demand capacity, and SQS buffers sync jobs.
- **Retrieval.** One request makes one embedding call and one search per requested setting for the sector tier. It adds one search for the system tier when `includeSystemGuidance` is `true`, one Rerank call when `passageType` is `question`, and a second round of sector searches when the question-only search falls back. The retrieve Lambda has a 30-second limit.
- **Ingestion.** trigger-sync sends one SQS message per PENDING or FAILED document. The ingest Lambda processes one document per invocation (reserved concurrency = 1). `reportBatchItemFailures` is on, so a failed document is retried independently without blocking others. A sync that starts with 10 pending documents sends 10 messages; each one is retried up to three times before moving to the dead-letter queue. A stale-SYNCING sweep in trigger-sync resets documents stuck in SYNCING for more than 30 minutes to FAILED so they are retried on the next sync.
- **Table scans.** Listing documents, finding pending documents and finding the last completed sync all scan their tables. This is fine for a modest number of documents. The documents table has a secondary index on `sector` and `uploadedAt` that the list does not use.
- **Vector store limits.** S3 Vectors limits the size of the metadata on each vector and the number of vectors per request. The chunk size and batch size in the code are chosen to stay within them.

---

## Operational Observability

- API Gateway writes JSON access logs to a CloudWatch log group, with one month of retention. Execution logging is at the error level, and API metrics are on. API throttling is set to 100 requests per second (burst 200).
- Each Lambda writes to its own CloudWatch log group.
- The sync dead-letter queue keeps messages for 14 days.
- Three CloudWatch alarms notify an SNS topic (`kobo-admin-alarms`): DLQ depth (any message in the DLQ), ingest Lambda errors, and API 5XX errors. Subscribe an email address to the SNS topic after deployment to receive notifications.

---

## Architectural Decisions

These decisions are recorded in the stack, the project requirements or the design notes.

### Reuse the TypeScript retrieval code in Node.js Lambdas

**Decision:** The ingestion and retrieve functions run the existing TypeScript retrieval and ingestion code on Node.js 22.

**Rationale:** The stack records that this code already existed, and that rewriting it in Python would be a full rewrite.

**Tradeoff:** The admin API handlers are Python, so the backend uses two languages.

### A Cognito authorizer on every route

**Decision:** API Gateway validates the Cognito token on every route.

**Rationale:** The stack records that this is enough, and that a custom Lambda authorizer would add complexity without benefit.

**Tradeoff:** Every signed-in user has the same access. There are no roles.

### Validation inside the Lambda handlers

**Decision:** Each Lambda validates its own input, and API Gateway request validators are not used.

**Rationale:** The stack records this as a choice to defer the validators.

### Separate system and sector searches

**Decision:** When system guidance is requested, the system tier is searched on its own, and its best passages are reserved before sector results are considered.

**Rationale:** Requested system guidance must appear however the sector passages score. A single combined search could let sector passages crowd it out.

**Tradeoff:** A request with `includeSystemGuidance: true` makes an extra vector search.

### System guidance is opt-in

**Decision:** The system search runs only when a request sets `includeSystemGuidance: true`. By default, only sector passages are returned.

**Rationale:** Most form-builder requests ask for specific questions, and the system passages are general methodology rules that take two of the result slots. The code reserves them for callers that explicitly need form-design guidance.

**Tradeoff:** Callers must opt in to receive the question-design guidance.

### Passage type filter and reranking

**Decision:** Each chunk is classified at ingestion as `question` or `overview` with fixed rules based on heading patterns and source names. A request with `passageType: "question"` searches only question passages, fetches 30 candidates, and reranks them with Amazon Rerank before the results are capped. If no question passage matches, the search falls back to all passages and reports `fallbackUsed: true`.

**Rationale:** Overview chunks, such as index tables, indicator definitions and section introductions, are similar in wording to the questions they describe, so they often ranked above the actual question. Filtering them out and reranking a larger pool puts question passages first. In the evaluation of 101 test cases, the expected passage was in the top 10 for 66% of cases with embedding search alone, 92% with the passage type filter, and 100% with the filter and the reranker (see [Project Closure](./projectClosure.md#feature-2a-question-passages-and-reranking)). Rule-based classification is deterministic, free and easy to inspect.

**Alternatives considered:** Keeping only the embedding ranking, and classifying chunks with a language model at ingestion.

**Tradeoff:** The classification rules cover the question codes and document names in Kobo's WASH documents, so new documents may need new patterns. Reranking adds one Bedrock call to each question request. The relevance threshold was lowered to 0 so it does not remove passages the reranker chose.

### System passages are exempt from the relevance threshold

**Decision:** The two reserved system passages are returned even if they score below the minimum.

**Rationale:** System passages are general question-design guidance, so they may score low for a specific query.

### Deterministic ordering

**Decision:** Results are sorted by score, with ties broken by passage ID.

**Rationale:** The same query against an unchanged knowledge base must return the same results in the same order.

### One chunking rule for every document

**Decision:** Every document is split at headings, small pieces are merged, and large pieces are split with overlap, whatever the document type.

**Rationale:** One rule means there are no per-format parsers to maintain.

**Tradeoff:** Question codes, response options and skip logic stay inside the passage text instead of being separate fields.

### Chunk text is stored as non-filterable metadata

**Decision:** The passage text and heading are non-filterable metadata. Only short identifying values are filterable.

**Rationale:** S3 Vectors allows far less filterable metadata per vector than non-filterable metadata. Keeping the text non-filterable lets full passages be stored and returned.

### The index name follows the embedding model

**Decision:** The index name is built from the embedding provider and the vector dimension.

**Rationale:** An S3 Vectors index cannot change its dimension, distance metric or non-filterable keys after it is created. A different embedding model therefore needs a new index and a fresh ingestion.

### Several settings run as several searches

**Decision:** A request with more than one setting runs one sector search per setting and merges the results.

**Rationale:** Broad questions can span several settings. Each search also includes documents tagged `any`.

---

### System-tier documents can be added from the admin app or the command line

**Decision:** The system-tier document (the Questionnaire Methodology Reference) can be added in two ways:

- From the admin app: on the Upload page, set **Document Tier** to **System guidance**. The app sends `folder: "system"` to `POST /documents`.
- From the command line: run `backend/src/ingest.ts` with a manifest row that has `folder=system`. `deploy.sh` offers this as an optional step.

**Rationale:** Admins can maintain the question-design guidance without developer help, and the command-line path still supports a scripted first deployment.

**How to seed from the command line:** `KOBO_RAG_BUCKET=kobo-rag-admin AWS_PROFILE=<profile> npx ts-node src/ingest.ts` using the manifest at `backend/manifest.csv`.

**Tradeoff:** Any admin can change the system tier, and its best passages are returned on every request that sets `includeSystemGuidance: true`, so a wrong upload affects all of those results. A fresh deployment has no system passages, so those requests return only sector passages until a system document is added.

---

### Custom RAG pipeline vs Bedrock Knowledge Base

**Decision:** The retrieval pipeline is custom TypeScript code using S3 Vectors directly, rather than Amazon Bedrock Knowledge Base.

**Rationale:** The two-tier search (optional system floor + sector), per-setting multi-pass retrieval, the passage type filter with its fallback, and the deterministic ordering are all bespoke requirements that Bedrock KB does not expose as configurable knobs. Building the pipeline directly against S3 Vectors gave full control over chunking, scoring, merging and the system-floor guarantee without wrapping a managed abstraction.

**Tradeoff:** More code to own. Prompt-injection protection, guardrails, and any generative response layer are the responsibility of the consumer (Kobo's AI Agent) — this system only retrieves and returns passages, it does not generate answers.

**Future:** If the retrieval logic stabilises and Bedrock KB gains the required features, migrating to Bedrock KB would reduce operational surface area. Any migration requires a fresh ingestion into a Bedrock-managed store.

---

## Related Documentation

- [Deployment Guide](./deploymentGuide.md)
- [Development Guide](./developmentGuide.md)
- [API Documentation](./APIDoc.md)
- [Modification Guide](./modificationGuide.md)
- [User Guide](./userGuide.md)