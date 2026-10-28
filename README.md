# Kobo: knowledge retrieval for the AI form builder (Phase 1)

A retrieval component for KoboToolbox's AI form-builder agent. Given a query text, it returns the most relevant passages from a knowledge base of WASH questionnaires and guidance, plus always-on question-design rules, as JSON. Built on Amazon S3 Vectors with Amazon Titan embeddings (Bedrock).

Phase 1 runs as local TypeScript scripts with AWS SSO credentials. There is no API, admin UI or authentication yet (Phase 2). See `docs/phase1-retrieval.md` for the design.

## What the knowledge base contains

- **System folder:** the Questionnaire Methodology Reference. It is always searched, and the top 2 passages are always returned.
- **Sector folder (`wash`):** JMP, MICS7, Sphere, WHO and related WASH questionnaires and guidance.

The source documents belong to Kobo and are **not in this repository**. The knowledge base already exists in the Kobo sandbox account, so you do not need them to run queries.

## Input and output

**Input** (one request):

| Field | Meaning |
|---|---|
| `query` | The question or topic text. Must not be empty. |
| `enabledSectors` | Optional. Omitted means all sectors. An empty list means system guidance only. A list such as `["wash"]` means just those sectors. |
| `maxResults` | Optional. Default 6, hard cap 30. |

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
      "score": 0.61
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
| `docType` | `questionnaire` or `guidance`. |
| `source` | Readable title of the source document. |
| `heading` | The section the passage comes from. |
| `score` | Similarity to the query, from 0 to 1. Higher is better. |

## How results are ranked

1. **Chunking (at ingestion).** Each document is split at markdown headings. Pieces over 2,000 characters are split at natural boundaries (blank line, line break, sentence end) with 200 characters of overlap, and pieces under 200 characters are merged into a neighbour. A heading is never stored alone.
2. **Embedding.** The query is turned into a 1,024-number vector with Amazon Titan Text Embeddings V2. The passages were embedded the same way at ingestion.
3. **Two searches.** One over the system folder (always on), and one over the enabled sectors (skipped if none are enabled). The vector store returns the closest passages by cosine distance.
4. **Score.** Similarity = 1 − cosine distance.
5. **System floor.** The 2 best system passages are always returned, even when they score low. They carry the question-design rules.
6. **Threshold.** All other passages scoring below 0.3 are dropped. The threshold is provisional and will be tuned.
7. **Sort and cap.** Everything is merged and sorted by score, highest first, with ties broken by `id`. If there are more than `maxResults` passages, the lowest-ranked are dropped first, and the 2 system passages are kept.

Because the ranking is purely by embedding similarity, a bare keyword or a paraphrase can rank the right passage lower than expected. A reranker or keyword matching would improve this and is not part of Phase 1.

## Prerequisites

- Node.js 18 or later and npm
- AWS CLI v2 with SSO access to the Kobo sandbox account (ask Advait for the account details)
- Bedrock access to `amazon.titan-embed-text-v2:0` and read access to S3 Vectors in `us-west-2`

## Setup

```powershell
git clone https://github.com/ASUCICREPO/Kobo.git
cd Kobo\backend
npm install
aws configure sso --profile kobo
aws sso login --profile kobo
```

Set these in every new terminal (they are per terminal):

```powershell
$env:AWS_PROFILE = "kobo"
$env:AWS_REGION = "us-west-2"
$env:KOBO_RAG_BUCKET = "<bucket-name>"   # ask Advait
```

## Ask a question

```powershell
npx ts-node src/query.ts "how do I ask about the main source of drinking water"
```

Options: `--sectors wash` (only that sector), `--sectors none` or `--system-only` (system guidance only), `--max N` (default 6, maximum 30).

Each result has the fields described above. Query text is never logged.

To see just the ranking:

```powershell
(npx ts-node src/query.ts "your question" 2>$null | Out-String | ConvertFrom-Json).results | Select-Object score, source, heading | Format-Table -AutoSize
```

## Run a batch of questions (review step)

1. Make a CSV with this header (only `query` is required; leave the rest blank):
   `query,enabledSectors,expectedSource,marker,type,maxResults`
   - `enabledSectors`: blank = all sectors, `wash` = that sector only
   - `expectedSource` and `marker`: optional, used to score whether the expected document and question ID came back
   - `maxResults`: blank uses the default of 6
2. Run:

```powershell
$env:KOBO_RAG_EVAL_INPUT = "$PWD\my-questions.csv"
npx ts-node src/review.ts
```

3. Open `backend\output\evaluation-output.csv` in Excel (summary) and `evaluation-output.json` (complete results). Each run overwrites these two files, so rename them first if you want to keep them.

## Rebuilding the knowledge base (only if you have Kobo's files)

Needs the source markdown in `data/` and a `backend/manifest.csv` with columns `file,folder,sector,type,source`. Both are gitignored. Then:

```powershell
npx ts-node src/ingest.ts
```

Re-running overwrites records by ID. Use a different `KOBO_RAG_BUCKET` so you do not touch the shared knowledge base.

## Troubleshooting

- **"AWS_REGION must be set":** set the environment variables above in this terminal.
- **Expired token or access denied:** run `aws sso login --profile kobo` again.
- **Edits to a `.ts` file seem ignored:** delete stray compiled files with `Get-ChildItem src -Recurse -Include *.js,*.d.ts | Remove-Item`.
- **Odd characters (`ΓÇö`) in the console:** a PowerShell display issue. The files themselves are UTF-8.

## Not in this repository

Kobo's source documents (`data/`), the manifest, evaluation inputs and outputs, and the tests. Ask Advait for access.