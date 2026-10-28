# Phase 1 — RAG Knowledge Retrieval

A short, self-contained note on the Phase 1 knowledge-retrieval component for KoboToolbox's
AI form builder. This does not depend on the internal spec documents.

## What Phase 1 does

Phase 1 is a local-run component (no HTTP API, admin UI, or auth — those are Phase 2). It has
three parts:

- **Retrieval function** — given a query, optional enabled sectors, and an optional max
  result count, returns relevant knowledge chunks as JSON.
- **Ingestion script** — loads the knowledge documents listed in a manifest into the vector
  store (one-time / re-runnable setup).
- **Review step** — runs a set of test queries once each and writes a CSV for Kobo to review
  output format and quality. This CSV is the Phase 1 deliverable.

Question generation and survey assembly are done by Kobo's AI form builder agent, not here.

## Knowledge base structure

Documents are organized into tiers:

- **System folder** — mandatory ethical / question-design guidance. Always searched, cannot
  be disabled.
- **Sector folders** — optional, sector-specific knowledge (e.g. WASH). Enabled by default,
  can be disabled per query.

Each document has a type:

- **questionnaire** — survey/question instruments and inspection forms.
- **guidance** — standards, definitions, indicators, methodology references.

The type decides which subfolder a document belongs to; it does not change how the document is
chunked.

## Chunking rule

Every document is chunked the same way regardless of type:

1. Split at markdown headings.
2. Merge pieces smaller than the minimum chunk size into adjacent pieces.
3. Split any piece larger than the maximum chunk size at paragraph boundaries, with a small
   overlap between consecutive chunks.

Each chunk is stored with a stable ID of the form `fileId:zero-padded-index`.

## Retrieval flow (two searches)

1. Validate the query (reject an empty query).
2. Embed the query with the configured embedding model (the same model used for ingestion).
3. Run **two** vector searches:
   - one restricted to the **system** folder (so the system floor is always available),
   - one restricted to the **enabled sectors** (skipped if no sectors are enabled).
4. Convert the vector-store distance to a similarity score (higher is better).
5. Reserve a guaranteed minimum number of system results (the "system floor"), exempt from the
   relevance threshold.
6. Drop remaining results below the minimum relevance threshold.
7. Merge, then stable-sort by similarity (descending), breaking ties by chunk ID (ascending).
8. Cap to the effective max results, always preserving the system floor.

Enabled-sectors semantics: omitted = all sectors; empty list = system only; a list = just
those sectors.

## Request and response format

Request: a query string, an optional list of enabled sectors, an optional max result count
(default: 6, hard cap: 30).

Response: an object `{ "results": [ ... ] }` where each result has a uniform shape:

```json
{
  "id": "jmp-core-questions-household-surveys-2018:0007",
  "text": "the chunk text (question wording, options, skip logic, etc.)",
  "folder": "system | sector",
  "sector": "wash",
  "docType": "questionnaire | guidance",
  "source": "document name",
  "heading": "section heading or location",
  "score": 0.72
}
```

Response options, codes, and skip logic live inside `text`; there are no separate fields for
them. The query text is never written to logs.

## Configuration

Settings (with Phase 1 starting values):

- Embedding model/provider — default Amazon Bedrock Titan; overridable (open-weight preferred
  long-term). The same model must be used for ingestion and retrieval.
- Embedding dimension and distance metric (cosine or euclidean).
- Index name — derived from the embedding model + dimension. Changing the model means a new
  index and a re-run of ingestion.
- Chunking — min 200 chars, max 2000 chars, overlap 200 chars.
- Results — default 6, hard cap 30.
- System floor — minimum 2 system results.
- System search top-K — 10.
- Minimum relevance threshold — provisional 0.3, to be tuned after the first review output.

## AWS setup

- **Region** — set the AWS region (e.g. `AWS_REGION=us-east-1`).
- **Credentials** — provide standard AWS credentials (environment variables or a profile) with
  access to Bedrock (embeddings) and S3 Vectors.
- **Vector bucket** — set the S3 Vectors bucket via an environment variable (e.g.
  `KOBO_VECTOR_BUCKET=<your-bucket>`). The setup step creates the bucket and index if they do
  not exist.

(Exact env var names are confirmed when the entry points are built — see "planned" below.)

## How to run (planned — confirm when entry points are built)

These commands are planned and will be finalized when the local entry points exist:

- **Ingest** — load the manifest's documents into the vector store:
  `npm run ingest` _(planned)_
- **Review** — run the test queries and write the Evaluation_Output CSV:
  `npm run review` _(planned)_
- **Query** — run one ad-hoc query and print the result JSON:
  `npm run query -- "<text>" [--sectors a,b] [--max N]` _(planned)_

## Sample data

The sample knowledge base comes from **Kobo** and is **not committed** to this repository. Place
the provided documents locally under `data/` (the folder is git-ignored). A manifest classifies
each file by folder, sector, and type.

## Deferred to Phase 2

- HTTP API (API Gateway / Function URL) and the optional MCP adapter.
- Admin UI for uploading, viewing, deleting, and editing documents.
- Ingestion status tracking and document classification UI.
- Request authentication / authorization and multi-tenant isolation.
- Incremental update/delete of changed documents (Phase 1 re-ingests by recreating the index).
- Repeated-run consistency testing and embedding-model comparison.
