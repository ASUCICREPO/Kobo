# RAG Knowledge Retrieval

A short, self-contained note on the knowledge-retrieval component for KoboToolbox's
AI form builder. This does not depend on the internal spec documents.

## What the retrieval component does

The same retrieval code serves the deployed `POST /retrieve` API and a set of command-line scripts that run locally with AWS credentials. The API, the admin web app and the infrastructure are described in the README; this note covers the retrieval code and the scripts. It has
three parts:

- **Retrieval function** — given a query, optional enabled sectors, and an optional max
  result count, returns relevant knowledge chunks as JSON.
- **Ingestion script** — loads the knowledge documents listed in a manifest into the vector
  store (one-time / re-runnable setup).
- **Review step** — runs a set of test queries once each and writes a CSV for Kobo to review
  output format and quality.

Question generation and survey assembly are done by Kobo's AI form builder agent, not here.

## Knowledge base structure

Documents are organized into tiers:

- **System folder** — ethical / question-design guidance. Searched only when a request
  sets `includeSystemGuidance: true`. Its content is the Questionnaire Methodology Reference
  (`questionnaire-methodology-reference.md`), the only document in this folder.
- **Sector folders** — optional, sector-specific knowledge (e.g. WASH). Enabled by default,
  can be disabled per query.

Each document has a type, set in the manifest and stored with each chunk as `docType`. The allowed values are `questionnaire`, `guidance`, `standards`, `reference` and `inspection`.

Each document can also carry optional tags from the manifest: `setting` (the survey setting, for example household, school, health-facility, emergency, provider or any), `programme` (for example JMP, MICS7, Sphere, WHO or SMOSS), `topics` and `year`.

The type decides which subfolder a document belongs to; it does not change how the document is
chunked.

## Chunking rule

Every document is chunked the same way regardless of type:

1. Split at markdown headings.
2. Merge pieces smaller than the minimum chunk size into adjacent pieces.
3. Split any piece larger than the maximum chunk size at paragraph boundaries, with a small
   overlap between consecutive chunks.

Each chunk is stored with a stable ID of the form `fileId:zero-padded-index`.

Each chunk is also tagged with a `passageType`: `question` when its heading starts with a known
question code (for example `W1`, `G-S3`, `IH2` or `WS5`), otherwise `overview`. Six documents
with no question-level headings, including the Questionnaire Methodology Reference, are
`overview` throughout. The rules are in `backend/src/ingestion/passage-classifier.ts`.

## Retrieval flow

1. Validate the query (reject an empty query).
2. Embed the query with the configured embedding model (the same model used for ingestion).
3. Run the vector searches:
   - one restricted to the **enabled sectors** (skipped if no sectors are enabled) and, if settings are given, to those settings plus documents tagged `any`. With `passageType: 'question'` it is also restricted to question passages and fetches 30 candidates; if that finds nothing, it runs again without the passage type filter and the result sets `fallbackUsed: true`.
   - one restricted to the **system** folder, only when `includeSystemGuidance` is `true`.
4. Convert the vector-store distance to a similarity score (higher is better).
5. With `passageType: 'question'` (and no fallback), rerank the sector candidates with Amazon
   Rerank and keep the best max-results of them. If the rerank call fails, keep the candidates
   with the highest similarity instead.
6. When system passages were returned, reserve a guaranteed minimum number of them (the
   "system floor"), exempt from the relevance threshold. The floor counts toward the max results.
   If the system folder has fewer passages than the floor size, only those are reserved.
7. Drop remaining results below the minimum relevance threshold (0).
8. Merge, then stable-sort by similarity (descending), breaking ties by chunk ID (ascending).
9. Cap to the effective max results, always preserving the system floor.

Enabled-sectors semantics: omitted = all sectors; empty list = no sector search; a list = just
those sectors.

Settings semantics: omitted = no setting filter; one entry = that setting; several entries = one sector search per setting, merged (a chunk found more than once keeps its best score). Documents tagged `any` are always included. The system search is not filtered by setting.

## Request and response format

Request: a query string, a sector and a list of settings (all required), an optional max result count (default: 10, hard cap: 30; both are configurable, see Configuration below), an optional `passageType` (`question` or `any`, default `any`) and an optional `includeSystemGuidance` (default `false`). The local scripts call the retrieval function directly, which also accepts a list of enabled sectors in place of one sector, and treats settings as optional. The README has the full input table.

Response: an object `{ "results": [ ... ] }`, plus `"fallbackUsed": true` when the question-only search found nothing, where each result has a uniform shape:

```json
{
  "id": "jmp-core-questions-household-surveys-2018:0007",
  "text": "the chunk text (question wording, options, skip logic, etc.)",
  "folder": "system | sector",
  "sector": "wash",
  "docType": "questionnaire | guidance | standards | reference | inspection",
  "source": "document name",
  "heading": "section heading or location",
  "score": 0.72,
  "setting": "household",
  "programme": "JMP",
  "topics": "water,sanitation",
  "year": "2018"
}
```

Response options, codes, and skip logic live inside `text`; there are no separate fields for
them. The query text is never written to logs.

## Configuration

Settings (with their starting values):

- Embedding model/provider — default Amazon Bedrock Titan; overridable (open-weight preferred
  long-term). The same model must be used for ingestion and retrieval.
- Embedding dimension and distance metric (cosine or euclidean).
- Index name — derived from the embedding model + dimension. Changing the model means a new
  index and a re-run of ingestion.
- Chunking — min 200 chars, max 2000 chars, overlap 200 chars.
- Results — default 10, hard cap 30. Configurable: change `DEFAULT_MAX_RESULTS` and `DEFAULT_MAX_RESULTS_HARD_CAP` in `backend/src/config/config.ts`, or pass `maxResultsDefault` / `maxResultsHardCap` to `createConfig()`. A request can also set its own `maxResults` up to the hard cap. The `POST /retrieve` route applies its own default of 10, set in `backend/src/lambda-retrieve.ts`.
- System floor — minimum 2 system results, when system guidance is requested.
- System search top-K — 10.
- Minimum relevance threshold — 0. The passage type filter and the reranker act as the quality gates.
- Reranker — enabled by default (`DEFAULT_RERANKER_ENABLED`), with 30 sector candidates (`DEFAULT_RERANKER_CANDIDATES`). The model is Amazon Rerank v1 (`amazon.rerank-v1:0`), passed to the retrieval function as a model ARN (the `RERANKER_MODEL_ARN` environment variable on the retrieve Lambda).

## AWS setup

- **Region** - set `AWS_REGION` (for example `us-west-2`).
- **Credentials** - standard AWS credentials (an SSO profile through `AWS_PROFILE`, or environment variables) with access to Bedrock (embeddings and Amazon Rerank) and S3 Vectors.
- **Vector bucket** - set `KOBO_RAG_BUCKET` to your S3 Vectors bucket. It is optional: if it is not set, the scripts use the default bucket name defined as `DEFAULT_BUCKET_NAME` in `backend/src/entrypoint-support.ts`. The default is `kobo-rag-knowledge`, while the deployed admin system and its `POST /retrieve` route use `kobo-rag-admin`. Set `KOBO_RAG_BUCKET=kobo-rag-admin` to work on the deployed knowledge base. The setup step creates the bucket and index if they do not exist.

Other optional environment variables:

| Variable | Used by | Meaning |
|---|---|---|
| `KOBO_RAG_DATA_DIR` | ingest | Folder with the source documents (default: `data/` at the repository root) |
| `KOBO_RAG_MANIFEST` | ingest | Manifest CSV (default: `backend/manifest.csv`) |
| `KOBO_RAG_EVAL_INPUT` | review | Evaluation input CSV (default: `evaluation-input.csv` in `backend/`) |
| `KOBO_RAG_EVAL_OUTPUT` | review | Evaluation output CSV (default: `backend/output/evaluation-output.csv`) |

## How to run

Run these from the `backend/` folder after `npm install`. There are no npm scripts for them; use `npx ts-node`.

- **Ingest** - load the manifest's documents into the vector store:
  `npx ts-node src/ingest.ts`
- **Review** - run the test queries and write the Evaluation_Output CSV, plus a JSON file with the full results:
  `npx ts-node src/review.ts`
- **Query** - run one ad-hoc query and print the result JSON:
  `npx ts-node src/query.ts "<text>" [--sectors a,b | --sectors none | --system-only] [--max N]`
- **Compare retrieval modes** - run the 104 evaluation queries in three modes (embedding only, passage type filter, and passage type filter with the reranker) and compare how many find the expected passage:
  `npx ts-node src/test-reranker-eval.ts`
  Its usage comment sets `KOBO_RAG_BUCKET=kobo-rag-knowledge`, a bucket loaded with all the evaluation documents.

The README has the full setup steps.

## Sample data

The sample knowledge base comes from **Kobo** and is **not committed** to this repository. Place
the provided documents locally under `data/` (the folder is git-ignored). A manifest classifies
each file by folder, sector, and type.

## Limitations and what is not included

- There is no MCP adapter in this repository.
- The scripts call the retrieval function directly, not the API. The README and the [API Documentation](./APIDoc.md) describe the `POST /retrieve` route.
- The local ingestion script replaces records by ID. It does not delete old chunks when a changed file produces fewer chunks, so those stale chunks stay until the index is recreated and the documents are re-ingested.
- There is no keyword matching. The search is by embedding similarity, with reranking for question passages.
