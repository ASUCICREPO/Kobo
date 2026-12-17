# Kobo: knowledge retrieval for the AI form builder

A retrieval component for KoboToolbox's AI form-builder agent. Given a query text, it returns the most relevant passages from a knowledge base of WASH questionnaires and guidance, plus question-design rules on request, as JSON. Built on Amazon S3 Vectors with Amazon Titan embeddings (Bedrock).

The primary interface is `POST /retrieve` — a deployed API backed by AWS Lambda and S3 Vectors. The repository also includes an admin web app for managing documents, the AWS infrastructure as code, and command-line scripts for local testing. See the [Retrieval note](./docs/retrieval.md) for the retrieval design.

## Architecture

![Kobo architecture diagram](./docs/media/kobo_architecture.png)

Kobo's form builder or AI agent sends a query to `POST /retrieve`. The retrieve Lambda embeds the query with Amazon Titan Text Embeddings V2 and searches Amazon S3 Vectors. Admins upload documents through a web app hosted on AWS Amplify. Each upload starts a sync that splits the documents into chunks, embeds them and stores the vectors. See the [Architecture Deep Dive](./docs/architectureDeepDive.md) for the components, flows and data model.

## Features

- A retrieval API that returns the most relevant passages for a query as JSON, with source, heading and score
- A two-tier knowledge base: question-design guidance (system tier) that callers can include, plus sector knowledge that callers choose per request
- Filters by sector, by survey setting and by passage type (question passages only, or all passages)
- Reranking of question passages with Amazon Rerank
- Deterministic ordering, so the same query against an unchanged knowledge base returns the same results
- An admin web app with sign-in, document upload (sector or system tier), list, single and bulk delete, a search page and user settings
- System-tier documents can be uploaded via the admin UI by selecting **Document Tier → System guidance** on the Upload page
- Command-line scripts to ingest documents, run one query, and run a batch of queries into a review CSV
- Configurable embedding model, chunk sizes, result limits, relevance threshold and reranker settings
- Infrastructure defined as code with the AWS CDK, checked with cdk-nag
## What the knowledge base contains

- **System tier:** the Questionnaire Methodology Reference. It is searched only when a request sets `includeSystemGuidance: true`. Then the top 2 system passages are always returned. System-tier documents can be uploaded two ways:
  - **Via the admin UI:** on the Upload page, set **Document Tier** to **System guidance**. Sector and setting are fixed to `general` / `any` automatically.
  - **Via the command-line:** run `ingest.ts` with a `manifest.csv` row that has `folder=system`.
- **Sector tier (`wash`):** JMP, MICS7, Sphere, WHO and related WASH questionnaires and guidance. Upload these through the admin web app using the default **Sector document** tier, or via `POST /documents`.

The source documents belong to Kobo and are **not in this repository**.

## Input and output

**Input** (one request):

| Field | Meaning |
|---|---|
| `query` | Required. The question or topic text. Must not be empty. Maximum 2,000 characters. |
| `sector` | Required. One sector name, for example `wash`. Normalised to lowercase. |
| `settings` | Required. A non-empty list of survey settings, for example `["household"]`, `["school"]` or `["health-facility"]`. Maximum 5 entries, all must be strings, normalised to lowercase. Documents tagged `any` are always included. One entry runs one filtered search. Several entries run one search per setting and merge the results, which suits broad questions that span settings. System guidance is not filtered by setting. |
| `maxResults` | Optional. Default 10, hard cap 30. Both are configurable (see "Changing the default result count"). |
| `passageType` | Optional. `question` searches only question passages (question wording and response options) and reranks them. Any other value, or omitting it, searches all passages. See "How results are ranked". |
| `includeSystemGuidance` | Optional. `true` also searches the system tier and returns its 2 best passages. Default `false`: only sector passages are returned. |

The local `query` command and the review step call the retrieval function directly. It takes a list `enabledSectors` instead of `sector` (omitted means all sectors, an empty list means no sector search), and `settings` is optional there.

**Output:** an object with a `results` array, sorted from most to least relevant. When `passageType` is `question` and no question passage matches, the search is repeated over all passages and the object also has `"fallbackUsed": true`:

```json
{
  "results": [
    {
      "id": "jmp-core-questions-household-surveys-2018:0004",
      "text": "### W1. Main drinking water source ... (the full passage, with question wording, response options and skip logic)",
      "folder": "sector",
      "sector": "wash",
      "docType": "questionnaire",
      "source": "JMP Core Questions for Household Surveys 2018",
      "heading": "W1. Main drinking water source",
      "score": 0.61,
      "setting": "household",
      "programme": "JMP",
      "topics": "water,sanitation",
      "year": "2018"
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | Stable passage ID: file ID plus a zero-padded position, for example `jmp-service-ladders:0015`. |
| `text` | The passage itself. Response options, codes and skip logic stay inside it as a markdown table. |
| `folder` | `system` (question-design guidance, taken from the Questionnaire Methodology Reference) or `sector`. |
| `sector` | `system` or the sector name, for example `wash`. |
| `docType` | `questionnaire`, `guidance`, `standards`, `reference` or `inspection`. |
| `source` | Readable title of the source document. |
| `heading` | The section the passage comes from. |
| `score` | Similarity to the query: 1 minus the cosine distance. The range is -1 to 1, and in practice it is usually between 0 and 1. Higher is better. |
| `setting` | The survey setting the document applies to, for example `household`, `school`, `health-facility`, `emergency`, `provider` or `any`. Empty if the manifest did not set it. |
| `programme` | The programme or standard-setting body, for example JMP, MICS7, Sphere, WHO or SMOSS. Empty if not set. |
| `topics` | Comma-separated subject topics, for example `water,sanitation,hygiene`. Empty if not set. |
| `year` | Publication year, for example `2018`. Empty for undated documents. |

## How results are ranked

1. **Chunking (at ingestion).** Each document is split at markdown headings. Pieces over 2,000 characters are split at natural boundaries (blank line, line break, sentence end) with 200 characters of overlap, and pieces under 200 characters are merged into a neighbour. A heading is never stored alone.
2. **Passage type (at ingestion).** Each chunk is tagged `question` or `overview`. A chunk is a `question` when its heading starts with a question code, such as `W1`, `G-S3`, `IH2`, `WS5` or a named Sphere standard. Everything else is `overview`, for example index tables, definitions and methodology rules. Six documents that contain no question-level headings are tagged `overview` throughout: the Questionnaire Methodology Reference, JMP Service Ladders, JMP Menstrual Health and Bathing Indicators 2025, MICS7 Water Quality Testing Form 2024, JMP SMOSS Global Indicators 2025 and JMP SMOSS Service Authority and Provider Surveys 2025.
3. **Embedding.** The query is turned into a 1,024-number vector with Amazon Titan Text Embeddings V2. The passages were embedded the same way at ingestion.
4. **Searches.** The sector search covers the requested sector. If `settings` is given, it is limited to those settings plus documents tagged `any`. With several settings, one sector search runs per setting and the results are merged; a passage found more than once keeps its best score. With `passageType: "question"`, the sector search is limited to question passages and fetches 30 candidates; if none match, it runs again over all passages and the response sets `fallbackUsed: true`. A second search over the system folder runs only when `includeSystemGuidance` is `true`.
5. **Score.** Similarity = 1 − cosine distance.
6. **Rerank.** With `passageType: "question"`, the 30 sector candidates are scored against the query by Amazon Rerank (`amazon.rerank-v1:0`), and the best `maxResults` are kept. If the rerank call fails, the candidates with the highest similarity are kept instead. Reranking does not run without `passageType: "question"`, or when the fallback search was used.
7. **System floor.** When `includeSystemGuidance` is `true`, the 2 best system passages are always returned. They carry the question-design rules. They take 2 of the `maxResults` slots, not 2 extra. If the system tier has fewer than 2 passages, only those are reserved.
8. **Threshold.** Passages scoring below the minimum relevance threshold are dropped. The threshold is 0, so in practice nothing is dropped. The passage type filter and the reranker do the quality filtering instead.
9. **Sort and cap.** Everything is merged and sorted by score, highest first, with ties broken by `id`. If there are more than `maxResults` passages, the lowest-ranked are dropped first, and any reserved system passages are kept.

The search is by embedding similarity only, so a bare keyword or a paraphrase can rank the right passage lower than expected. Keyword matching would improve this and is not included.

## Prerequisites

- Node.js 20 or later (the web app in `frontend/` needs 20.9 or later) and npm
- AWS CLI v2 
- Bedrock access to `amazon.titan-embed-text-v2:0` and `amazon.rerank-v1:0`, and read access to S3 Vectors, in `us-west-2`

## Setup

```powershell
git clone <repository-url>
cd <repository-folder>\backend
npm install
aws configure sso --profile <your-profile>
aws sso login --profile <your-profile>
```

Set these in every new terminal (they are per terminal). `KOBO_RAG_BUCKET` is optional: if it is not set, the scripts use the default bucket name defined as `DEFAULT_BUCKET_NAME` in `backend/src/entrypoint-support.ts`. Set it to use your own S3 Vectors bucket.

The default bucket is `kobo-rag-knowledge`. The deployed admin system (the API and the web app) uses a different bucket, `kobo-rag-admin`. Documents loaded with these scripts into the default bucket are therefore not visible to `POST /retrieve`. Set `KOBO_RAG_BUCKET` to `kobo-rag-admin` to read or write the deployed knowledge base, and take care not to overwrite it by accident.

```powershell
$env:AWS_PROFILE = "<your-profile>"
$env:AWS_REGION = "us-west-2"
$env:KOBO_RAG_BUCKET = "<your-vector-bucket>"
```

## Ask a question

```powershell
npx ts-node src/query.ts "how do I ask about the main source of drinking water"
```

Options: `--sectors wash` (only that sector), `--sectors none` or `--system-only` (no sector search), `--max N` (default 10, maximum 30). There is no option for `settings` in this command; to try it, use the review CSV below or call the API.

Each result has the fields described above. Query text is never logged.

### Changing the default result count

The default of 10 is a setting, not a fixed rule. A single request can ask for a different number with `maxResults` (or `--max N`), up to the hard cap. To change the defaults for everyone, edit `DEFAULT_MAX_RESULTS` (default) and `DEFAULT_MAX_RESULTS_HARD_CAP` (upper limit) in `backend/src/config/config.ts`, or pass `maxResultsDefault` / `maxResultsHardCap` to `createConfig()`. The `POST /retrieve` route applies its own default of 10 when a caller sends no `maxResults`. That number is set in `backend/src/lambda-retrieve.ts`, so change it there as well to change the API default. More results means more text for the form-builder agent to read, so a higher number raises the model cost per request.

To see just the ranking:

```powershell
(npx ts-node src/query.ts "your question" 2>$null | Out-String | ConvertFrom-Json).results | Select-Object score, source, heading | Format-Table -AutoSize
```

## Run a batch of questions (review step)

1. Make a CSV with this header (only `query` is required; leave the rest blank):
   `query,enabledSectors,expectedSource,marker,maxResults,settings`
   - `enabledSectors`: blank = all sectors, `wash` = that sector only
   - `expectedSource` and `marker`: optional, used to score whether the expected document and question ID came back
   - `maxResults`: blank uses the default of 10
   - `settings`: optional, blank = no setting filter. For several, separate them with `;` or `|`, for example `household;school`
2. Run:

```powershell
$env:KOBO_RAG_EVAL_INPUT = "$PWD\my-questions.csv"
npx ts-node src/review.ts
```

3. Open `backend\output\evaluation-output.csv` in Excel (summary) and `evaluation-output.json` (complete results). Each run overwrites these two files, so rename them first if you want to keep them.

## Rebuilding the knowledge base (only if you have Kobo's files)

Needs the source markdown in `data/` and a `backend/manifest.csv` with the columns `file,folder,sector,type,source` and, optionally, `setting,programme,topics,year`. `type` must be one of `questionnaire`, `guidance`, `standards`, `reference` or `inspection`. Without `setting` values, a request that uses `settings` will not find those documents. Both files are gitignored. Then:

```powershell
npx ts-node src/ingest.ts
```

Re-running overwrites records by ID. Set `KOBO_RAG_BUCKET` to your own bucket so you do not overwrite an existing knowledge base.

## Troubleshooting

- **"AWS_REGION must be set":** set the environment variables above in this terminal.
- **Expired token or access denied:** run `aws sso login --profile <your-profile>` again.
- **Edits to a `.ts` file seem ignored:** delete stray compiled files with `Get-ChildItem src -Recurse -Include *.js,*.d.ts | Remove-Item`.
- **Odd characters (`ΓÇö`) in the console:** a PowerShell display issue. The files themselves are UTF-8.

## Repository Layout

```text
deploy.sh                        One-shot deployment script (Amplify + CDK + admin user)
amplify.yml                      Amplify build spec for the Next.js frontend
backend/
  bin/backend.ts               CDK app entry point
  lib/kobo-admin-stack.ts      The AWS stack: Cognito, API Gateway, DynamoDB, SQS, S3, S3 Vectors and the Lambdas
  lambda/<name>/index.py       Python Lambdas for the admin API, one folder per handler
  src/                         Retrieval and ingestion code, the command-line scripts and the two Node.js Lambdas
frontend/                      The admin web app (Next.js)
docs/                          Documentation and the architecture diagram
```

The API paths are `/documents`, `/documents/upload-url`, `/documents/{id}`, `/sync`, `/sync/status`, `/retrieve` and `/settings`. See the [API Documentation](./docs/APIDoc.md).

## Deployment

The recommended way to deploy is the one-shot script at the repository root:

```bash
AWS_REGION=us-west-2 ./deploy.sh
```

This handles CDK bootstrap, stack deploy, Amplify app creation, environment variables, the first admin user and an optional system-tier seed — all in one run. See the [Deployment Guide](./docs/deploymentGuide.md) for prerequisites, verification and cleanup.

For updates after the initial deploy, re-run `./deploy.sh` or deploy only the backend stack:

```bash
cd backend
npx cdk deploy KoboAdminStack \
  -c frontendUrl=https://main.<amplify-app-id>.amplifyapp.com
```

The admin web app is built by AWS Amplify from the `main` branch — merging to `main` triggers an automatic rebuild and deploy of the frontend.

## Documentation

| Document | Audience | Purpose |
| --- | --- | --- |
| [User Guide](./docs/userGuide.md) | Administrators | Sign in, add and manage documents, search and settings |
| [Deployment Guide](./docs/deploymentGuide.md) | Operators | Deploy, verify, troubleshoot and clean up |
| [Development Guide](./docs/developmentGuide.md) | Developers | Local setup, workflow, conventions and checks |
| [Modification Guide](./docs/modificationGuide.md) | Maintainers | Change the web app, API, retrieval settings and embedding model |
| [API Documentation](./docs/APIDoc.md) | Integrators | Routes, requests, responses and errors |
| [Architecture Deep Dive](./docs/architectureDeepDive.md) | Engineers | Components, flows, data model, security and decisions |
| [Retrieval note](./docs/retrieval.md) | Engineers | The retrieval pipeline, chunking and settings in short form |
| [Project Closure](./docs/projectClosure.md) | Delivery teams | Scope, deliverables and handoff summary |
## Not in this repository

Kobo's source documents (`data/`), the manifest, and evaluation inputs and outputs. They are kept out of the repository. Only some unit tests are included, in `backend/test/`.

## Safety and Privacy

The retrieval function never writes the query text to logs. The system returns passages from the documents you upload and does not generate answers. Uploaded documents are stored in Amazon S3, and their passages are stored in the vector index, so upload only documents you are allowed to store. Admins sign in through Amazon Cognito, and every API route requires a valid token. The admin routes (documents, sync and settings) also require the user to be in the `kobo-admin` Cognito group.

## Disclaimer

This solution was built to meet KoboToolbox's requirements for its AI form builder, and it was tested with Kobo's WASH documents. It is provided as is, under the MIT License, with no warranty. Before you use it for your own use case, review the following:

- **Your own content.** Kobo's source documents are not in this repository. You need your own documents, and the right to store them. Only Markdown (`.md`) and plain text (`.txt`) files are accepted, so convert other formats first.
- **Kobo-specific choices.** The sectors, sources, settings, document types and topics on the Upload page are written for Kobo's humanitarian surveys (see the [Modification Guide](./docs/modificationGuide.md)). The system tier assumes one set of question-design guidance. The passage type classifier recognises the question codes and document names in Kobo's WASH documents (see `backend/src/ingestion/passage-classifier.ts`), so other documents may need new patterns.
- **Retrieval quality.** The relevance threshold (0), the reranker settings, chunk sizes and result counts were set for Kobo's documents. There is no keyword matching. Test with your own queries, for example with the review step, and tune the settings in `backend/src/config/config.ts`.
- **Region and model.** The system uses Amazon Titan Text Embeddings V2, Amazon Rerank and Amazon S3 Vectors in `us-west-2`. Check that all three are available in your region. Changing the embedding model needs a new vector index and a fresh ingestion.
- **One copy per account and region.** The stack uses fixed resource names, and it sets the account-level API Gateway logging role for the region. See the [Deployment Guide](./docs/deploymentGuide.md).
- **Data retention.** The documents bucket, the documents table and the vector store are kept when the stack is deleted. Plan how long to keep uploaded documents and how to delete them.
- **Cost.** Every query and every ingested passage calls Amazon Bedrock, which is billed per request, and the other services are billed by use.
- **No generated answers.** The system only retrieves and returns passages. Guardrails, prompt-injection protection and any generated responses are the responsibility of the application that calls it.

## Credits

This application was developed by:

- Harsh Tita – AI Cloud Developer
- Advait Kankati – AI Cloud Developer
- Arti Javkar – UI/UX Designer

## License

This project is released under the MIT License. See [LICENSE](./LICENSE).