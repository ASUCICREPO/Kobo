# Project Modification Guide

This guide explains how to change the Kobo knowledge retrieval and admin system safely: the web app, the API and Lambdas, the retrieval settings, the embedding model and the data tables. For setup and workflow see the [Development Guide](./developmentGuide.md), for deployment see the [Deployment Guide](./deploymentGuide.md), and for how the pieces fit together see the [Architecture Deep Dive](./architectureDeepDive.md).

---

## Table of Contents

- [Change Map](#change-map)
- [Frontend Modifications](#frontend-modifications)
- [Backend Modifications](#backend-modifications)
- [Retrieval Settings](#retrieval-settings)
  - [Changing the reranker model](#changing-the-reranker-model)
  - [Changing the passage type rules](#changing-the-passage-type-rules)
- [Adding a Document Tag](#adding-a-document-tag)
- [Changing the Embedding Model](#changing-the-embedding-model)
- [Database Modifications](#database-modifications)
- [Best Practices](#best-practices)
- [Checking Your Changes](#checking-your-changes)

---

## Change Map

| I want to change... | Go to | Then |
|---------------------|-------|------|
| Colors, light and dark theme | `frontend/app/globals.css` | Rebuild the web app |
| The choices on the upload or search forms | `frontend/app/(authenticated)/upload/page.tsx` and `search/page.tsx` | Rebuild the web app |
| The pages in the app, or the side menu | `frontend/app/(authenticated)/` and `frontend/app/components/Sidebar.tsx` | Rebuild the web app |
| How many results come back, or how strict the search is | `backend/src/config/config.ts`, and `backend/src/lambda-retrieve.ts` for the API's default count | Deploy the backend |
| Chunk sizes | `backend/src/config/config.ts` | Deploy, then ingest the documents again |
| Reranker settings or model | `backend/src/config/config.ts` and `RERANKER_MODEL_ARN` in `backend/lib/kobo-admin-stack.ts` | Deploy the backend |
| Which chunks count as question passages | `backend/src/ingestion/passage-classifier.ts` | Deploy, then ingest the documents again |
| Which files can be uploaded | `backend/lambda/get-upload-url/index.py` and the upload page | Deploy the backend, rebuild the web app |
| The tags stored with each document | Several files, see [Adding a Document Tag](#adding-a-document-tag) | Deploy, then ingest again |
| The embedding model | See [Changing the Embedding Model](#changing-the-embedding-model) | Deploy, then ingest again |
| An API route or Lambda | `backend/lib/kobo-admin-stack.ts` and `backend/lambda/` | Deploy the backend |

---

## Frontend Modifications

The web app is in `frontend/`. Amplify builds it from `main`, so a merged change goes live after the next build. See the [Development Guide](./developmentGuide.md) for running it locally.

### Changing the UI Theme

**Location**: `frontend/app/globals.css`

All colors are CSS custom properties whose names start with `--c-`, for example `--c-bg-page`, `--c-text-heading` and `--c-status-green`. The light values are in `:root`. The dark values are in `html.dark`, and `AppearanceContext` switches the theme by adding or removing the `dark` class on the page. Change a color by editing its value in both blocks.

Text size works the same way. `AppearanceContext` sets one of the classes `text-size-small`, `text-size-medium` and `text-size-large` on the page, and the matching rules in `globals.css` set the base font size.

### Adding New Pages

**Location**: `frontend/app/`

1. Create a folder under `frontend/app/(authenticated)/`, for example `reports/`, with a `page.tsx`. The `(authenticated)` group does not appear in the URL, so this page is served at `/reports`.
2. Add a menu entry to the list in `frontend/app/components/Sidebar.tsx` with a label and an `href`. The list currently holds Documents, Upload knowledge, Search knowledge and Settings.
3. Call the API through the shared client in `frontend/app/lib/apiClient.ts`, and take the route address from `ENDPOINTS` in `frontend/app/config/api.ts`.

### Changing the Choices on the Upload and Search Forms

The lists of sectors, sources, settings, document types, years and topics are written directly in the page files:

- `frontend/app/(authenticated)/upload/page.tsx` has `SECTORS`, `SOURCES`, `SETTINGS`, `DOC_TYPES`, `YEARS` and `ALL_TOPICS`.
- `frontend/app/(authenticated)/search/page.tsx` has `SETTINGS` and `SECTORS`.

A sector or setting is only a value saved on each document and used as a filter, so a new one needs no change in the backend. Add it to the lists in both pages.

Keep the two pages consistent. The upload page saves the sector as the lower-case version of the label you pick, and the search page sends its own value as written. The two values must be identical for a search to find the documents. For a label with a space, such as `Food Security`, the upload page would save `food security`, so check that the search page uses exactly that value.

The year list is generated from a fixed range in `upload/page.tsx`. Change the range there when you need newer years.

### Modifying Components

**Location**: `frontend/app/components/`

The shared components are `Header`, `Sidebar`, `KoboLogo`, `OtpInput` and the icons file. Change a component there and every page that uses it picks up the change.

---

## Backend Modifications

### Adding New Lambda Functions

**Location**: `backend/lambda/<name>/index.py` for Python, or `backend/src/` for the TypeScript functions.

1. Create `backend/lambda/<name>/index.py` with a `lambda_handler(event, context)` function. Read table and bucket names from environment variables with `os.environ.get`, and return a JSON body with a status code.
2. In `backend/lib/kobo-admin-stack.ts`, create the function with the `pythonLambda(...)` helper, giving it a timeout and its environment variables.
3. Grant it only the access it needs, for example `documentsTable.grantReadData(myLambda)`.

### Adding New API Endpoints

1. Add a resource and method to the API in `kobo-admin-stack.ts`, and pass `authOpts` so the route requires a Cognito token:

   ```typescript
   const reportsResource = api.root.addResource('reports');
   reportsResource.addMethod('GET', new apigateway.LambdaIntegration(myLambda), authOpts);
   ```

2. Add the route to `ENDPOINTS` in `frontend/app/config/api.ts`.
3. Describe the route in the [API Documentation](./APIDoc.md).

### Modifying the CDK Stack

**Location**: `backend/lib/kobo-admin-stack.ts`

The whole admin system is defined in this one file. See the [Deployment Guide](./deploymentGuide.md) before you deploy a change. Keep these points in mind:

- Several resources have fixed names. CloudFormation cannot replace a resource that has a custom name, so a change that needs a replacement fails until you give the new resource a different name.
- The vector bucket and index are created by a custom resource and are not deleted with the stack.
- The stack runs the cdk-nag checks. If a new finding is accepted on purpose, add a suppression whose reason follows the existing pattern: `ADR: <title> | Rationale: <why> | Alternative: <rejected>`.

### Changing Which Files Can Be Uploaded

The accepted extensions are listed twice, and the two lists should match:

- `ALLOWED_EXTENSIONS` in `backend/lambda/get-upload-url/index.py`, which the API enforces.
- The `accept` attribute of the file input in `frontend/app/(authenticated)/upload/page.tsx`.

The ingestion Lambda reads each file as UTF-8 text in `backend/src/lambda-ingest.ts`. Allowing a new extension only changes what can be uploaded. To turn a binary format such as PDF into text, add a conversion step at the place where the Lambda reads the file.

---

## Retrieval Settings

**Location**: `backend/src/config/config.ts`

The retrieval behavior is controlled by constants at the top of this file. Both the retrieve Lambda and the ingestion Lambda call `createConfig()` without overrides, so they use these values.

| Constant | Default | Effect | Needs ingestion again? |
|----------|---------|--------|------------------------|
| `DEFAULT_MAX_RESULTS` | 10 | Passages returned by the command-line scripts when a request does not say (the API has its own default, see below) | No |
| `DEFAULT_MAX_RESULTS_HARD_CAP` | 30 | The most a request can ask for | No |
| `DEFAULT_MIN_SYSTEM_RESULTS` | 2 | System passages that are always returned when a request sets `includeSystemGuidance: true`. They count toward `maxResults`. | No |
| `DEFAULT_SYSTEM_SEARCH_TOP_K` | 10 | How many system passages are fetched before the floor is chosen | No |
| `DEFAULT_MIN_RELEVANCE_THRESHOLD` | 0 | The minimum score for other passages | No |
| `DEFAULT_RERANKER_ENABLED` | `true` | Whether requests with `passageType: "question"` are reranked with Amazon Rerank | No |
| `DEFAULT_RERANKER_CANDIDATES` | 30 | How many sector candidates are fetched for reranking | No |
| `DEFAULT_MIN_CHUNK_CHARS` | 200 | Pieces smaller than this are merged into a neighbour | Yes |
| `DEFAULT_MAX_CHUNK_CHARS` | 2000 | Pieces larger than this are split | Yes |
| `DEFAULT_CHUNK_OVERLAP_CHARS` | 200 | Overlap between split pieces | Yes |

Edit the constant, then deploy the backend. The command-line scripts read the same file. The relevance threshold is 0 because the passage type filter and the reranker act as the quality gates. If you raise it, check the effect with the evaluation scripts first, because a cutoff on embedding similarity can remove passages the reranker chose.

There are no prompts to edit. The system does not call a text-generating model. It embeds text, searches and reranks.

### Changing the reranker model

The reranker model is passed to the retrieve Lambda as the `RERANKER_MODEL_ARN` environment variable, set in `backend/lib/kobo-admin-stack.ts`. To use another Bedrock rerank model, change that ARN and the matching model ARN in the `bedrockPolicy` statement, then deploy. Check that the model is available in your region first. To turn reranking off, set `DEFAULT_RERANKER_ENABLED` to `false`. Requests with `passageType: "question"` then keep the filter but use the embedding ranking.

### Changing the passage type rules

Passage types are set at ingestion in `backend/src/ingestion/passage-classifier.ts`:

- `OVERVIEW_ONLY_SOURCES` lists documents whose chunks are all `overview`, by their source name.
- `QUESTION_PATTERNS` lists the heading patterns that mark a `question` chunk, such as `^G-` or `^(WS|HW)\d`.

When you add a document with a new question-code style, add a pattern for it. Without one, its chunks are `overview` and are skipped by `passageType: "question"` requests. After changing the rules, ingest the affected documents again, because the type is stored with each passage.

**Ingesting again.** After a change to the chunk sizes, the stored passages no longer match the new settings. Upload each document again under the same file name. That resets it to pending and starts a sync, which replaces its passages. If a document now produces fewer chunks than before, the extra old passages stay in the index until you delete the document. For documents loaded with the command-line script, run `backend/src/ingest.ts` again.

---

## Adding a Document Tag

Each document carries tags such as `setting`, `programme`, `topics` and `year`. To add another tag, change every step the value passes through:

1. **Upload form:** add the field to `frontend/app/(authenticated)/upload/page.tsx`, and include it in the body of the `POST /documents` call.
2. **Saving:** in `backend/lambda/save-document-metadata/index.py`, add it to `REQUIRED_FIELDS` if it must be present, and add it to the saved item.
3. **Ingestion:** in `backend/src/lambda-ingest.ts`, add it to the metadata written with each vector.
4. **Types:** in `backend/src/types.ts`, add it to the record metadata and to `ResultItem`.
5. **Results:** in `backend/src/retrieval/merge.ts`, add it to `toResultItem` so it is returned.
6. **Command-line ingestion (optional):** in `backend/src/ingestion/manifest.ts`, add a manifest column, and in the ingestion script copy it into the record.
7. **Documentation:** update the [API Documentation](./APIDoc.md) and the README.

Vector metadata is filterable by default, so a new tag can be used in a filter. Filterable metadata is limited to 2 KB per vector, so keep tag values short. Deploy, then ingest the documents again so that existing passages gain the new tag.

To add a new document type, also update the `docType` list in `types.ts`, the allowed values in `manifest.ts`, and `DOC_TYPES` in the upload page.

---

## Changing the Embedding Model

The embedding model must be the same for ingestion and for queries, and an S3 Vectors index cannot change its dimension or distance metric after it is created. Switching the model therefore means a new index and a fresh ingestion.

1. **Provider code.** `createEmbeddingProvider` in `backend/src/embedding/embedding-provider.ts` supports only `bedrock-titan` today. Add a branch there that returns a provider for the new model. The Titan provider in `bedrock-embedding-provider.ts` shows what a provider must do. A different model may need a different request body.
2. **Settings.** In `backend/src/config/config.ts`, set `DEFAULT_EMBEDDING_PROVIDER` and `DEFAULT_EMBEDDING_DIMENSION`. The index name is built from these two values.
3. **Stack.** In `backend/lib/kobo-admin-stack.ts`:
   - change `vectorIndexName` and the `dimension` of the index custom resource, and the distance metric if needed;
   - change the embedding model in the `bedrockPolicy` statement so the Lambdas may invoke the new model. Keep the Amazon Rerank entry in the same statement.
4. **Deploy** the backend. The new index is created. The old one is kept.
5. **Ingest again.** Upload the documents again, or run the command-line ingestion, so that every passage is embedded with the new model.
6. **Clean up** the old index when you no longer need it (see the Cleanup section of the [Deployment Guide](./deploymentGuide.md)).

---

## Database Modifications

### Adding New Tables

Define the table in `kobo-admin-stack.ts`, with the billing mode and encryption used by the existing tables, and pass its name to the Lambdas that need it through an environment variable. Use the CDK grant methods, for example `grantReadWriteData`.

### Modifying Schema

DynamoDB does not enforce a schema, so a new attribute needs no table change. Add it in the Lambda that writes the item, and read it in the Lambdas that need it.

A table's key cannot be changed after it is created. To change a key, create a new table under a different name, move the data, and update the Lambdas. The documents table has a secondary index on `sector` and `uploadedAt`, which `GET /documents` does not currently use.

User preferences are stored in the settings table. To allow a new preference, add its name to `ALLOWED_FIELDS` in `backend/lambda/update-settings/index.py`, and add a default in `backend/lambda/get-settings/index.py`.

---

## Best Practices

- Make one kind of change at a time, and deploy it before starting the next.
- Keep examples, logs and documentation free of real URLs, account IDs and resource names.
- Pass resource names to Lambdas through environment variables, and scope each function's IAM permissions to what it needs.
- Never commit credentials, `.env.local`, Kobo documents or evaluation output.
- Update the documentation in the same change as the code.
- Remember that merging to `main` builds and deploys the web app automatically.

---

## Checking Your Changes

Before you open a pull request:

```powershell
# Backend: type-check and synthesize (this also runs the cdk-nag checks)
cd backend
npx tsc --noEmit
npx cdk synth KoboAdminStack

# Web app: lint and build
cd ../frontend
npm run lint
npm run build
```

Then deploy the backend and check the web app against it, following the verification steps in the [Deployment Guide](./deploymentGuide.md). The full list of checks is in the [Development Guide](./developmentGuide.md).

---

## Conclusion

Most changes touch one of four places: the web app in `frontend/`, the stack and Lambdas in `backend/`, the settings in `backend/src/config/config.ts`, or the documents themselves. If a change alters what is stored with each passage, plan to ingest the documents again.