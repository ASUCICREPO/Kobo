# Kobo: knowledge retrieval for the AI form builder (Phase 1)

A retrieval component for KoboToolbox's AI form-builder agent. Given a query text, it returns the most relevant passages from a knowledge base of WASH questionnaires and guidance, plus always-on question-design rules, as JSON. Built on Amazon S3 Vectors with Amazon Titan embeddings (Bedrock).

The retrieval pipeline runs as local TypeScript scripts with AWS SSO credentials (see the sections below). The repository also contains an admin web app and the AWS infrastructure behind it; see "What else is in this repository". See `docs/phase1-retrieval.md` for the retrieval design.

## What the knowledge base contains

- **System folder:** the Questionnaire Methodology Reference. It is always searched, and the top 2 passages are always returned.
- **Sector folder (`wash`):** JMP, MICS7, Sphere, WHO and related WASH questionnaires and guidance.

The source documents belong to Kobo and are **not in this repository**. Queries need a populated knowledge base: either one that already exists in your AWS account, or one you build yourself with the ingestion steps in "Rebuilding the knowledge base" below, which require the documents.

## Input and output

**Input** (one request):

| Field | Meaning |
|---|---|
| `query` | Required. The question or topic text. Must not be empty. |
| `sector` | Required. One sector name, for example `wash`. |
| `settings` | Required. A non-empty list of survey settings, for example `["household"]`, `["school"]` or `["health-facility"]`. Documents tagged `any` are always included. One entry runs one filtered search. Several entries run one search per setting and merge the results, which suits broad questions that span settings. The always-on system guidance is not filtered by setting. |
| `maxResults` | Optional. Default 10, hard cap 30. Both are configurable (see "Changing the default result count"). |

The local `query` command and the review step call the retrieval function directly. It takes a list `enabledSectors` instead of `sector` (omitted means all sectors, an empty list means system guidance only), and `settings` is optional there.

**Output:** an object with a `results` array, sorted from most to least relevant:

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
| `folder` | `system` (always-on guidance) or `sector`. |
| `sector` | `system` or the sector name, for example `wash`. |
| `docType` | `questionnaire`, `guidance`, `standards`, `reference` or `inspection`. |
| `source` | Readable title of the source document. |
| `heading` | The section the passage comes from. |
| `score` | Similarity to the query, from 0 to 1. Higher is better. |
| `setting` | The survey setting the document applies to, for example `household`, `school`, `health-facility`, `emergency`, `provider` or `any`. Empty if the manifest did not set it. |
| `programme` | The programme or standard-setting body, for example JMP, MICS7, Sphere, WHO or SMOSS. Empty if not set. |
| `topics` | Comma-separated subject topics, for example `water,sanitation,hygiene`. Empty if not set. |
| `year` | Publication year, for example `2018`. Empty for undated documents. |

## How results are ranked

1. **Chunking (at ingestion).** Each document is split at markdown headings. Pieces over 2,000 characters are split at natural boundaries (blank line, line break, sentence end) with 200 characters of overlap, and pieces under 200 characters are merged into a neighbour. A heading is never stored alone.
2. **Embedding.** The query is turned into a 1,024-number vector with Amazon Titan Text Embeddings V2. The passages were embedded the same way at ingestion.
3. **Two searches.** One over the system folder (always on), and one over the enabled sectors (skipped if none are enabled). The vector store returns the closest passages by cosine distance. If `settings` is given, the sector search is limited to those settings plus documents tagged `any`. With several settings, one sector search runs per setting and the results are merged; a passage found more than once keeps its best score.
4. **Score.** Similarity = 1 − cosine distance.
5. **System floor.** The 2 best system passages are always returned, even when they score low. They carry the question-design rules.
6. **Threshold.** All other passages scoring below 0.3 are dropped. The threshold is provisional and will be tuned.
7. **Sort and cap.** Everything is merged and sorted by score, highest first, with ties broken by `id`. If there are more than `maxResults` passages, the lowest-ranked are dropped first, and the 2 system passages are kept.

Because the ranking is purely by embedding similarity, a bare keyword or a paraphrase can rank the right passage lower than expected. A reranker or keyword matching would improve this and is not part of Phase 1.

## Prerequisites

- Node.js 20 or later (the web app in `frontend/` needs 20.9 or later) and npm
- AWS CLI v2 with SSO access to your AWS account
- Bedrock access to `amazon.titan-embed-text-v2:0` and read access to S3 Vectors in `us-west-2`

## Setup

```powershell
git clone <repository-url>
cd <repository-folder>\backend
npm install
aws configure sso --profile <your-profile>
aws sso login --profile <your-profile>
```

Set these in every new terminal (they are per terminal). `KOBO_RAG_BUCKET` is optional: if it is not set, the scripts use the default bucket name defined as `DEFAULT_BUCKET_NAME` in `backend/src/entrypoint-support.ts`. Set it to use your own S3 Vectors bucket.

```powershell
$env:AWS_PROFILE = "<your-profile>"
$env:AWS_REGION = "us-west-2"
$env:KOBO_RAG_BUCKET = "<your-vector-bucket>"
```

## Ask a question

```powershell
npx ts-node src/query.ts "how do I ask about the main source of drinking water"
```

Options: `--sectors wash` (only that sector), `--sectors none` or `--system-only` (system guidance only), `--max N` (default 10, maximum 30). There is no option for `settings` in this command; to try it, use the review CSV below or call the API.

Each result has the fields described above. Query text is never logged.

### Changing the default result count

The default of 10 is a setting, not a fixed rule. A single request can ask for a different number with `maxResults` (or `--max N`), up to the hard cap. To change the defaults for everyone, edit `DEFAULT_MAX_RESULTS` (default) and `DEFAULT_MAX_RESULTS_HARD_CAP` (upper limit) in `backend/src/config/config.ts`, or pass `maxResultsDefault` / `maxResultsHardCap` to `createConfig()`. More results means more text for the form-builder agent to read, so a higher number raises the model cost per request.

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

## What else is in this repository

The sections above cover the retrieval pipeline. The repository also contains the following. Deployment steps for these are not written up yet (`docs/deploymentGuide.md` is still a template).

- **Admin infrastructure (`backend/lib/kobo-admin-stack.ts`, stack `KoboAdminStack`).** An AWS CDK stack with Cognito sign-in, DynamoDB tables for documents, settings and sync jobs, an SQS queue for sync jobs, an S3 vector bucket and index, an ingest Lambda and a retrieve Lambda (`backend/src/lambda-ingest.ts`, `backend/src/lambda-retrieve.ts`), nine Python Lambdas in `backend/lambda/`, and an API Gateway REST API. API paths: `/documents`, `/documents/upload-url`, `/documents/{id}`, `/sync`, `/sync/status`, `/retrieve` and `/settings`. The stack creates its own S3 vector bucket and index, separate from the bucket the local scripts use by default; the resource names are defined in the stack file. The retrieve route (`POST /retrieve`) takes the input fields described above and returns the JSON described above.
- **Admin web app (`frontend/`).** A Next.js app with sign-in and password-reset pages, and signed-in pages for the document list, upload, search and settings.
- **Evaluation notes (`docs/evaluation/`).** Results and findings from testing retrieval quality.
- **`.kiro/`.** Agent definitions and steering files from the CIC project template.

## Not in this repository

Kobo's source documents (`data/`), the manifest, evaluation inputs and outputs, and the unit tests. They are kept out of the repository and are handed over separately.
