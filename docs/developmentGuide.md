# Development Guide

This guide covers local setup, the repository structure, the contribution workflow and safe handling of AWS for developers working on this project. It does not authorize a deployment. Use the [Deployment Guide](./deploymentGuide.md) for that, and only after review and approval.

## How the system fits together

- **Search.** Kobo's form builder or AI agent sends `POST /retrieve` to the API. The retrieval Lambda embeds the query with Amazon Bedrock (Titan Text Embeddings V2) and runs a filtered search in Amazon S3 Vectors. For question searches it also reranks the candidates with Amazon Rerank.
- **Admin.** Kobo team admins use the admin web app, hosted on AWS Amplify, to upload, view and delete documents, change their settings and try queries on the Search page. Each upload starts a sync. Users sign in with Amazon Cognito. The app calls the API through Amazon API Gateway, which protects the routes with a Cognito authorizer. The admin Lambdas handle documents, sync and settings, and keep their data in Amazon DynamoDB.
- **Upload.** The browser uploads files straight to the S3 documents bucket with a presigned URL.
- **Ingestion.** Each upload starts a sync, which puts a job on an Amazon SQS queue. The ingestion Lambda reads the files from S3, splits them into chunks, embeds the chunks with Bedrock, stores the vectors in S3 Vectors and writes the sync status to DynamoDB.
- The form builder or AI agent and the Kobo team admins are outside this repository and are managed by Kobo.

## Technology baseline

| Area | Technology |
| --- | --- |
| Infrastructure | AWS CDK 2.215.0 in TypeScript, with cdk-nag security checks |
| Retrieval and ingestion code | TypeScript, run locally with ts-node and deployed as Node.js 22 Lambdas |
| Admin API handlers | Python 3.12 Lambdas |
| Embeddings | Amazon Bedrock, Titan Text Embeddings V2 by default (`amazon.titan-embed-text-v2:0`, 1,024 dimensions). The model is a configuration setting. |
| Reranking | Amazon Bedrock Rerank API with Amazon Rerank v1 (`amazon.rerank-v1:0`), called through `@aws-sdk/client-bedrock-agent-runtime` |
| Vector store | Amazon S3 Vectors |
| Data and queues | Amazon DynamoDB, Amazon S3, Amazon SQS |
| Sign-in | Amazon Cognito user pool, with an API Gateway Cognito authorizer |
| Admin web app | Next.js 16, React 19, TypeScript, Tailwind CSS 4, hosted on AWS Amplify |

## Prerequisites

- Git
- Node.js 20 or newer and npm (the AWS SDK packages need Node 20, and the web app needs 20.9 or newer)
- AWS CLI v2 and valid AWS credentials, only for live operations: CDK commands against an account, ingestion, and queries

Check your toolchain:

```bash
node --version
npm --version
aws --version
```

## Clone and install

```bash
git clone <repository-url>
cd <repository-folder>
cd backend
npm ci
cd ../frontend
npm ci
```

Use `npm install` only when you intentionally change dependencies, and commit the updated lock file with the change.

## Repository structure

```text
backend/
  bin/backend.ts                 CDK app entry point (creates both stacks)
  lib/kobo-admin-stack.ts        The admin system: Cognito, API Gateway, DynamoDB, SQS, S3, S3 Vectors, Lambdas
  lib/backend-stack.ts           Empty skeleton stack from the project template
  lambda/<name>/index.py         Python handlers for the admin API, one folder per handler
  src/
    config/                      Default settings and createConfig()
    embedding/                   Embedding provider interface, Bedrock implementation, in-memory stand-in
    vectorstore/                 Vector store interface, S3 Vectors implementation, index setup
    ingestion/                   Manifest reader, chunking, passage type classifier, ingestion script
    retrieval/                   Input resolution, search, reranker, merge and ranking, retrieval function
    review/                      Review step (runs a batch of queries and writes a CSV)
    ingest.ts, query.ts, review.ts           Command-line entry points
    test-reranker-eval.ts                    Compares retrieval modes on the 104 evaluation queries
    lambda-ingest.ts, lambda-retrieve.ts     Lambda entry points
frontend/
  app/(authenticated)/           Signed-in pages: documents, upload, search, settings
  app/login, forgot-password, verify         Sign-in pages
  app/components, context, config, lib       Shared UI, state, API settings and clients
docs/                            Project documentation
```

Some files are kept out of git on purpose: Kobo's source documents (`data/`), the manifest (`backend/manifest.csv`), the evaluation input CSVs, and the evaluation output (`backend/output/`). They are handed over separately and must never be committed.

## Frontend configuration

The web app reads three values at build time. For local development, create `frontend/.env.local` (it is git-ignored; never commit it):

```dotenv
NEXT_PUBLIC_API_URL=https://example.execute-api.us-west-2.amazonaws.com/prod
NEXT_PUBLIC_COGNITO_USER_POOL_ID=us-west-2_example
NEXT_PUBLIC_COGNITO_CLIENT_ID=exampleclientid
```

After a deployment, the values come from the stack outputs `ApiUrl`, `UserPoolId` and `UserPoolClientId`.

- Next.js reads `NEXT_PUBLIC_` variables when it starts or builds, so restart `npm run dev` after changing them. In the hosted app, the same three variables are set in Amplify, and a change takes effect only after the next build.
- If `NEXT_PUBLIC_API_URL` is missing, the app falls back to `http://localhost:3001`. Nothing in this repository listens there.
- Use the full user pool ID, including its region prefix. The app reads the region from it.

### Hosting

The hosted admin app is an AWS Amplify app in `us-west-2`. It builds from the `main` branch with automatic builds on, so every push or merge to `main` starts a new build and deployment. Because this is a monorepo, the Amplify environment variable `AMPLIFY_MONOREPO_APP_ROOT` is set to `frontend`. The three `NEXT_PUBLIC_` variables above are set in the app's Environment variables. The Amplify app is not defined in this repository or in the CDK stack; see the [Deployment Guide](./deploymentGuide.md).

## Run locally

### Admin web app

```bash
cd frontend
npm run dev
```

Open `http://localhost:3000`. The root page redirects to `/login`. The other pages are `/forgot-password` and `/verify`, and after sign-in `/documents`, `/upload`, `/search` and `/settings` (with `/settings/profile` and `/settings/appearance`).

This repository has no local copy of the API. Signing in and loading data need a deployed backend and the `.env.local` values above.

### Retrieval pipeline

Set up your AWS profile, region and optional bucket as described in the [README](../README.md), then run from `backend/`:

```bash
cd backend
npx ts-node src/query.ts "how do I ask about the main source of drinking water"
npx ts-node src/review.ts
npx ts-node src/ingest.ts
```

- `query.ts` runs one query and prints the result JSON.
- `review.ts` runs a batch of queries from a CSV and writes the results to a CSV and a JSON file.
- `ingest.ts` loads the documents listed in the manifest into the vector store. It changes AWS resources; see [Working with AWS safely](#working-with-aws-safely).
- `test-reranker-eval.ts` runs the 104 evaluation queries in three modes (embedding only, passage type filter, and passage type filter with the reranker) and reports how many find the expected passage in each. It reads only, but every query calls Bedrock.

The [README](../README.md) and [Retrieval note](./retrieval.md) list the options and environment variables.

### Infrastructure

`backend/cdk.json` runs `bin/backend.ts` with ts-node. That file defines two stacks: `KoboAdminStack`, which is the system, and `BackendStack`, an empty skeleton from the template. Always name the stack in CDK commands:

```bash
cd backend
npx cdk synth KoboAdminStack
```

Synthesis also runs the cdk-nag checks.

## Branch and review workflow

1. Update your local `main` without rewriting history (`git pull --ff-only`).
2. Create a focused branch such as `feat/...`, `fix/...` or `docs/...`.
3. Make scoped changes and run the checks below for the layer you changed.
4. Review `git diff` for credentials, environment files, Kobo documents and unrelated changes.
5. Stage explicit paths. Do not use `git add .`.
6. Commit coherent units of work, push the branch and open a pull request into `main`.
7. Do not deploy from a branch that has not been reviewed, unless the environment owner explicitly allows it. Merging into `main` deploys the web app, because Amplify builds `main` automatically.

```bash
git switch main
git pull --ff-only
git switch -c fix/descriptive-name
```

## Development conventions

### Web app

- Put signed-in pages in `frontend/app/(authenticated)/`. The group name does not appear in the URL.
- Build API URLs from `ENDPOINTS` in `app/config/api.ts`, and make calls through the shared client in `app/lib/apiClient.ts`.
- Only `NEXT_PUBLIC_` variables reach the browser, and anyone using the app can read them. Never put secrets in them.
- Theme and text-size preferences are handled in `app/context/AppearanceContext.tsx`.

### Infrastructure

- Define admin resources in `backend/lib/kobo-admin-stack.ts`.
- Pass resource names to Lambdas through environment variables set in the stack. Do not hard-code them in handler code.
- Scope IAM permissions to specific resources. Where a wildcard cannot be avoided, add a cdk-nag suppression with a reason in the form used by the existing ones: `ADR: <title> | Rationale: <why> | Alternative: <rejected>`.

### Lambda handlers

- Python handlers live in `backend/lambda/<name>/index.py`, expose `lambda_handler`, and read their settings with `os.environ.get`. A new handler also needs a function and a route in the stack.
- The two TypeScript Lambdas are `src/lambda-ingest.ts` and `src/lambda-retrieve.ts`. CDK bundles them.

### Retrieval code

- One retrieval function serves the command-line scripts and the retrieve Lambda. A change to its input or output changes both, and the API.
- Default settings are in `backend/src/config/config.ts`.
- These changes need the knowledge base to be ingested again: a different embedding model, dimension or distance metric (the index name is derived from them, so you get a new index), and different chunk sizes.
- Chunk IDs are the file ID plus a position. If a changed file now produces fewer chunks, the old extra chunks stay in the index. To clear them, recreate the index and ingest again.

## Checks before a pull request

Backend:

```bash
cd backend
npx tsc --noEmit
npx cdk synth KoboAdminStack
```

Use `--noEmit`. A plain `npm run build` writes compiled `.js` and `.d.ts` files next to the sources. They are git-ignored, but they can hide your edits (see Debugging). Review every new cdk-nag finding, and add a suppression only with a concrete reason.

Web app:

```bash
cd frontend
npm run lint
npm run build
```

For changes to the web app, also check in a browser at desktop and mobile widths:

- Sign-in, sign-out and password reset work.
- The document list loads, an upload completes, and a delete removes the document.
- After an upload, reloading the Documents page shows the document change from Pending or Processing to Ready (or Failed).
- The Search page returns results for a query.
- Theme and text-size changes persist after a reload.

## Working with AWS safely

These commands change AWS resources or cost money. Run them only against the intended account, region and bucket, and only when authorized:

- `npx cdk deploy` and `npx cdk destroy`
- `npx ts-node src/ingest.ts`, which creates the vector bucket and index if they are missing and writes vectors
- Uploading or deleting documents in the admin app (an upload also starts a sync), which writes to S3, DynamoDB and the vector store
- Any `aws s3` command that writes or deletes
- `query.ts`, `review.ts` and `test-reranker-eval.ts` only read from the vector store, but each query calls Bedrock, which is billed per request

`npx cdk synth` and `aws sts get-caller-identity` read only. `npx cdk diff` reads the deployed stack and changes nothing.

Before any live operation, confirm who and where you are:

```bash
aws sts get-caller-identity
aws configure get region
```

For experiments, set `KOBO_RAG_BUCKET` to your own vector bucket so you do not overwrite an existing knowledge base.

## Debugging

### "AWS_REGION must be set"

Set `AWS_PROFILE`, `AWS_REGION` and, if you use your own bucket, `KOBO_RAG_BUCKET` in the current terminal. The variables apply per terminal. See the README.

### Expired token or access denied

```bash
aws sso login --profile <your-profile>
```

### Edits to a `.ts` file seem to be ignored

Compiled `.js` or `.d.ts` files next to the sources can take priority over your edit. Delete them from `backend/`.

PowerShell:

```powershell
Get-ChildItem src -Recurse -Include *.js,*.d.ts | Remove-Item
```

Bash:

```bash
find src \( -name '*.js' -o -name '*.d.ts' \) -delete
```

### The web app cannot reach the API

1. Check `frontend/.env.local` for typos and a trailing slash.
2. Restart `npm run dev` after any change to it.
3. Open the browser network panel and look at the status of the failing request.
4. If `NEXT_PUBLIC_API_URL` is not set, the app calls `http://localhost:3001`.

### The API returns 401 or 403

The API rejects requests without a valid Cognito token. Sign out, sign in again and retry. Also confirm that `.env.local` points to the user pool you signed in with.

### CDK synthesis fails

- Run `npm ci` in `backend/`.
- Check your Node.js version.
- Read the first CDK or cdk-nag error, not only the last line of the stack trace.

## Pull request checklist

- [ ] Changes are on a branch, not on `main`.
- [ ] No credentials, tokens, `.env.local`, Kobo documents, manifest, evaluation CSVs or output files are staged.
- [ ] `npx tsc --noEmit` is clean when backend code changed.
- [ ] `npx cdk synth KoboAdminStack` shows no new cdk-nag findings when infrastructure changed.
- [ ] `npm run lint` and `npm run build` pass when the web app changed.
- [ ] README and docs are updated when inputs, outputs, settings or routes changed. Examples use placeholders, not real URLs, account IDs or resource names.
- [ ] The pull request says whether a deployment is needed. It does not deploy without approval.

## Related documentation

- [README](../README.md)
- [Modification Guide](./modificationGuide.md)
- [Deployment Guide](./deploymentGuide.md)
- [API Documentation](./APIDoc.md)
- [Architecture Deep Dive](./architectureDeepDive.md)