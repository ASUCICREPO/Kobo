# Kobo Knowledge Retrieval and Admin APIs

This document describes the REST API of the Kobo knowledge retrieval and admin system. It covers the retrieval route that Kobo's form builder calls, and the routes the admin web app uses to manage documents, syncs and settings.

---

## Overview

The API is an Amazon API Gateway REST API with one stage, `prod`. All routes accept and return JSON.

| Group | Routes | Purpose |
|-------|--------|---------|
| Retrieval | `POST /retrieve` | Find the most relevant passages for a query |
| Documents | `GET /documents`, `POST /documents`, `POST /documents/upload-url`, `DELETE /documents/{id}` | Upload, list and delete knowledge documents |
| Sync | `POST /sync`, `GET /sync/status` | Turn uploaded documents into searchable passages |
| Settings | `GET /settings`, `PUT /settings` | Read and update the signed-in user's preferences |

The architecture behind these routes is described in the [Architecture Deep Dive](./architectureDeepDive.md).

---

## Base URL

```
https://<api-id>.execute-api.<region>.amazonaws.com/prod
```

The stack prints the address as the `ApiUrl` output after deployment. The output ends with a slash. In this document `<api-url>` means that value **without** the trailing slash, so a route is written as `<api-url>/retrieve`.

**Example (placeholder):**
```
https://example.execute-api.us-west-2.amazonaws.com/prod
```

---

## Authentication

Every route requires a valid Amazon Cognito token. API Gateway checks it with a Cognito authorizer before the request reaches any code.

1. Sign in to the Cognito user pool with the app client ID, using the `USER_PASSWORD_AUTH` flow. The response contains an ID token, an access token and a refresh token.
2. Send the **ID token** as a bearer token in the `Authorization` header.

There are no roles or groups for `/retrieve`. Admin routes (`/documents`, `/sync`, `/settings`) require the caller to be a member of the `kobo-admin` Cognito group. Any user in the pool can call `/retrieve`, so Kobo's form builder or AI agent does not need to be in the admin group.

The stack does not set token lifetimes, so Cognito's defaults apply. When a token expires, use the refresh token to get a new one, or sign in again.

### Headers Required

| Header | Description | Required |
|--------|-------------|----------|
| `Authorization` | `Bearer <id-token>` | Yes |
| `Content-Type` | `application/json` | Yes, for requests with a body |

---

## 1) Retrieval

### POST /retrieve - Find relevant passages

Embeds the query, searches the requested sector, and returns the best passages. Optionally, it limits the search to question passages and reranks them, and it also searches the system tier. The pipeline is described in the Architecture Deep Dive.

**Request body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `query` | string | Yes | The question or topic text. Must not be empty. |
| `sector` | string | Yes | One sector name, for example `wash`. |
| `settings` | string[] | Yes | A non-empty list of survey settings, for example `["household"]`. Documents tagged `any` are always included. One entry runs one search. Several entries run one search per setting and merge the results. |
| `maxResults` | number | No | How many passages to return. Default 10. The most the API will return is 30. |
| `passageType` | string | No | `question` searches only question passages (question wording and response options), fetches 30 candidates and reranks them with Amazon Rerank. Any other value, or omitting it, searches all passages without reranking. |
| `includeSystemGuidance` | boolean | No | `true` also searches the system tier (the Questionnaire Methodology Reference) and returns its two best passages. Default `false`: only sector passages are returned. |

**Example request**
```json
{
  "query": "how do I ask about the main source of drinking water",
  "sector": "wash",
  "settings": ["household"],
  "maxResults": 10,
  "passageType": "question"
}
```

**Success response: `200`**
```json
{
  "results": [
    {
      "id": "jmp-core-questions-household-surveys-2018:0004",
      "text": "### W1. Main drinking water source ...",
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

| Result field | Description |
|--------------|-------------|
| `id` | Stable passage ID: the file name without its extension, a colon, and a zero-padded position |
| `text` | The passage itself. Response options, codes and skip logic stay inside the text. |
| `folder` | `system` for question-design guidance (passages from the Questionnaire Methodology Reference), or `sector` |
| `sector` | `system` or the sector name |
| `docType` | `questionnaire`, `guidance`, `standards`, `reference` or `inspection` |
| `source` | The title of the source document |
| `heading` | The section the passage comes from |
| `score` | Similarity to the query: 1 minus the cosine distance. Cosine similarity ranges from −1 to 1, and higher is better. The minimum relevance threshold is 0, so passages with a negative score are left out. |
| `setting`, `programme`, `topics`, `year` | Tags saved with the document. Any of them can be empty. |

| Top-level field | Description |
|-----------------|-------------|
| `results` | The passages, as described above |
| `fallbackUsed` | Present and `true` only when `passageType` was `question` but no question passage matched. The search was then repeated over all passages, without reranking, so the results are general content rather than specific questions. |

Results are sorted from highest to lowest score, with ties broken by `id`. When `includeSystemGuidance` is `true`, the two best system passages are always included and count toward `maxResults`. If the system tier has fewer passages, only those are included. The list can be shorter than `maxResults` or empty.

**Errors**

| Status | Message |
|--------|---------|
| `400` | `query is required and must be a non-empty string` |
| `400` | `settings is required and must be a non-empty array, e.g. ["household"]` |
| `400` | `sector is required and must be a non-empty string, e.g. "wash"` |
| `500` | The retrieval failed. If the query could not be embedded, the message says so. |

**Errors:** `400` with `query exceeds maximum length of 2000 characters`, `query is required and must be a non-empty string`, `settings is required and must be a non-empty array, e.g. ["household"]`, `settings array must not exceed 5 entries`, `all entries in settings must be strings`, `sector is required and must be a non-empty string, e.g. "wash"`, or `500` with `Internal server error`.

The query text is never written to logs.

---

## 2) Documents

### GET /documents - List documents

Returns every document record, newest first.

**Success response: `200`**
```json
{
  "documents": [
    {
      "documentId": "my-file.md",
      "filename": "my-file.md",
      "sector": "wash",
      "setting": "household",
      "programme": "JMP",
      "docType": "questionnaire",
      "topics": "water,sanitation",
      "year": "2018",
      "source": "JMP",
      "s3Key": "documents/<uuid>-my-file.md",
      "fileSize": 12345,
      "uploadedBy": "admin@example.com",
      "uploadedAt": "2026-01-01T12:00:00+00:00",
      "syncStatus": "SYNCED",
      "lastSyncedAt": "2026-01-01T12:05:00.000Z"
    }
  ],
  "count": 1
}
```

`syncStatus` is `PENDING`, `SYNCING`, `SYNCED` or `FAILED`. A failed document also has an `errorMessage`.

### POST /documents/upload-url - Get an upload URL

Returns a presigned URL for uploading one file straight to S3. The URL is valid for five minutes.

**Request body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `filename` | string | Yes | The file name, up to 255 characters. Path parts are removed. |
| `contentType` | string | No | The file's content type. Default `application/octet-stream`. |

The file type must be `.md` or `.txt`.

**Success response: `200`**
```json
{
  "uploadUrl": "https://<bucket>.s3.<region>.amazonaws.com/documents/<uuid>-my-file.md",
  "fields": {
    "Content-Type": "text/markdown",
    "key": "documents/<uuid>-my-file.md",
    "Policy": "...",
    "X-Amz-Signature": "..."
  },
  "s3Key": "documents/<uuid>-my-file.md"
}
```

**Errors:** `400` with `filename is required`, `Invalid filename`, `Filename too long`, or `File type not allowed. Supported: .md, .txt`.

Upload the file with an HTTP **POST** (multipart/form-data) to `uploadUrl`, including every key/value pair from `fields` as form fields, with the file content as the last field named `file`. Then register the document with `POST /documents`. The maximum file size enforced server-side is 50 MB.

### POST /documents - Save document details

Registers an uploaded file. The new record starts with `syncStatus` set to `PENDING`.

**Request body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `filename` | string | Yes | The file name |
| `folder` | string | No | The knowledge tier: `sector` (default) or `system` |
| `sector` | string | Yes | The sector, for example `wash`. Stored as sent. The admin app sends `general` for system documents. |
| `setting` | string | Yes | The survey setting, for example `household` |
| `programme` | string | Yes | The programme or document name |
| `docType` | string | Yes | One of `questionnaire`, `guidance`, `standards`, `reference` or `inspection` |
| `topics` | string | Yes | Comma-separated topics, for example `water,sanitation` |
| `year` | string | Yes | The publication year |
| `source` | string | Yes | The source name shown in results |
| `s3Key` | string | Yes | The `s3Key` returned by the upload URL route |
| `fileSize` | number | No | The file size in bytes |

> **Note:** `documentId` is generated server-side. Any `documentId` sent in the request body is ignored. The generated UUID is returned in the response and must be stored by the caller for future delete requests.

**Success response: `201`**
```json
{ "document": { "documentId": "<server-generated-uuid>", "syncStatus": "PENDING", "uploadedBy": "admin@example.com", "uploadedAt": "2026-01-01T12:00:00+00:00" } }
```

The response contains the whole saved record. `uploadedBy` is taken from the token's email claim.

The `folder` value is copied to every passage at ingestion. Omit it, or send `sector`, for sector knowledge. Send `system` for question-design guidance, such as the Questionnaire Methodology Reference. System documents are searched when a `/retrieve` request sets `includeSystemGuidance: true`, whatever the sector or setting. The admin app sends `system` when **Document Tier** is set to **System guidance**, together with `sector: "general"` and `setting: "any"`. System guidance can also be loaded with the command-line ingestion script (`backend/src/ingest.ts`), using `KOBO_RAG_BUCKET=kobo-rag-admin` to target the deployed knowledge base.

**Errors:** `400` with `Missing required fields: [...]` or `Invalid folder. Must be one of: ['sector', 'system']`.

### DELETE /documents/{id} - Delete a document

Deletes the document's vectors, its file in S3 and its record, in that order. Use the URL-encoded `documentId` as `{id}`.

**Success response: `200`**
```json
{ "deleted": "my-file.md" }
```

**Errors:** `400` if the ID is missing, `404` with `Document <id> not found`, and `500` with `Internal server error`.

> **Note:** The error detail is intentionally generic. The real reason is logged in CloudWatch.

---

## 3) Sync

### POST /sync - Start a sync

Creates a sync job and queues it. The ingestion function then processes every document that is `PENDING`. The request has no body. The web app calls this after each upload.

**Success response: `202`**
```json
{ "jobId": "<uuid>", "status": "PENDING", "filesTotal": 3 }
```

### GET /sync/status - Check a sync

| Query parameter | Type | Required | Description |
|-----------------|------|----------|-------------|
| `jobId` | string | No | A job ID returned by `POST /sync` |

With `jobId`, the route returns that job:

```json
{
  "jobId": "<uuid>",
  "status": "COMPLETED",
  "filesTotal": 3,
  "filesProcessed": 3,
  "createdAt": "2026-01-01T12:00:00+00:00",
  "completedAt": "2026-01-01T12:05:00.000Z",
  "errorMessage": null
}
```

`status` is `PENDING`, `RUNNING`, `COMPLETED`, or `COMPLETED_WITH_ERRORS`. If the job does not exist, the route returns `404`.

Without `jobId`, the route returns the most recent completed sync, or `{ "lastSync": null }` if none has completed:

```json
{ "lastSync": { "jobId": "<uuid>", "completedAt": "2026-01-01T12:05:00.000Z", "filesTotal": 3, "filesProcessed": 3 } }
```

Sync job records are removed automatically after 7 days.

---

## 4) Settings

Each user has one settings record, keyed by their Cognito user ID.

### GET /settings - Read settings

**Success response: `200`**
```json
{
  "settings": {
    "theme": "light",
    "textSize": "medium",
    "fullName": "",
    "email": "",
    "organization": "",
    "role": "Administrator"
  }
}
```

These are the defaults, returned until the user saves something. `role` is a fixed label and does not change what the user can do.

### PUT /settings - Update settings

**Request body:** any of `theme`, `textSize`, `fullName`, `email` and `organization`. Other fields are ignored.

```json
{ "theme": "dark", "fullName": "Example Admin" }
```

**Success response: `200`**
```json
{ "updated": ["theme", "fullName"] }
```

**Errors:** `400` with `No valid fields to update`.

---

## Response Format

Successful responses return the JSON shown for each route. There is no wrapper object.

### Error Response

Errors from the Lambdas return a JSON object with an `error` message:

```json
{ "error": "query is required and must be a non-empty string" }
```

Authorization failures are returned by API Gateway before any code runs, so they carry no message from this system.

---

## Error Codes

| Code | Name | Description |
|------|------|-------------|
| `400` | Bad Request | A required field is missing or a value is not accepted |
| `401` | Unauthorized | The token is missing, invalid or expired |
| `403` | Forbidden | The authorizer denied the request |
| `404` | Not Found | The document or sync job does not exist |
| `429` | Too Many Requests | API Gateway's request limits were exceeded |
| `500` | Internal Server Error | The request failed inside the system. For `/retrieve`, this includes a failure to embed the query. |

---

## Rate Limiting

The stack does not configure throttling, usage plans or API keys. API Gateway's default limits for the AWS account and region apply. Retrieval and ingestion also call Amazon Bedrock, which has its own request quotas.

---

## SDK / Client Examples

### JavaScript/TypeScript

```typescript
// 1. Sign in to Cognito and get an ID token
const signIn = await fetch('https://cognito-idp.<region>.amazonaws.com/', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-amz-json-1.1',
    'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
  },
  body: JSON.stringify({
    AuthFlow: 'USER_PASSWORD_AUTH',
    ClientId: '<client-id>',
    AuthParameters: { USERNAME: '<admin-email>', PASSWORD: '<password>' },
  }),
});
const idToken = (await signIn.json()).AuthenticationResult.IdToken;

// 2. Retrieve passages
const response = await fetch('<api-url>/retrieve', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  },
  body: JSON.stringify({
    query: 'how do I ask about the main source of drinking water',
    sector: 'wash',
    settings: ['household'],
  }),
});

const data = await response.json();
console.log(data.results);
```

### Python

```python
import boto3
import requests

# 1. Sign in to Cognito and get an ID token
cognito = boto3.client('cognito-idp', region_name='<region>')
auth = cognito.initiate_auth(
    AuthFlow='USER_PASSWORD_AUTH',
    ClientId='<client-id>',
    AuthParameters={'USERNAME': '<admin-email>', 'PASSWORD': '<password>'},
)
id_token = auth['AuthenticationResult']['IdToken']

# 2. Retrieve passages
response = requests.post(
    '<api-url>/retrieve',
    headers={'Authorization': f'Bearer {id_token}'},
    json={
        'query': 'how do I ask about the main source of drinking water',
        'sector': 'wash',
        'settings': ['household'],
    },
)

print(response.json()['results'])
```

### cURL

```bash
curl -X POST '<api-url>/retrieve' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <id-token>' \
  -d '{
    "query": "how do I ask about the main source of drinking water",
    "sector": "wash",
    "settings": ["household"]
  }'
```

On Windows PowerShell, use `curl.exe`, because `curl` is an alias for a different command.

### Upload a document

Uploading takes four calls, in this order:

1. `POST /documents/upload-url` to get `uploadUrl` and `s3Key`.
2. `PUT` the file to `uploadUrl`.
3. `POST /documents` with the document's details and the `s3Key`.
4. `POST /sync` to start processing.

---

## Support

For deployment problems, see the Troubleshooting section of the [Deployment Guide](./deploymentGuide.md). For working on the code, see the [Development Guide](./developmentGuide.md).

---

## Changelog

### Breaking changes (review before updating)

| Change | Detail |
|--------|--------|
| `documentId` is now server-generated | `POST /documents` no longer accepts a `documentId` in the body. The server generates a UUID and returns it in the response. Store it — you need it for `DELETE /documents/{id}`. |
| Upload uses `POST` not `PUT` | `POST /documents/upload-url` now returns `{ uploadUrl, fields, s3Key }`. Upload using a multipart/form-data `POST` including all `fields`, not a bare `PUT`. |
| `.md` and `.txt` only | Only Markdown and plain-text files are accepted. `.pdf`, `.docx`, `.xlsx` and `.pptx` are rejected with a 400. |
| Sector and settings are lowercased | The API normalises `sector` and each entry in `settings` to lowercase. `"WASH"` and `"wash"` are treated identically. |
| Admin routes require `kobo-admin` group | Calls to `/documents`, `/sync` and `/settings` now return 403 if the caller is not in the `kobo-admin` Cognito group. Add all human admins to the group. `/retrieve` is unaffected. |
| Sync sends one message per document | trigger-sync sends one SQS message per document instead of one message for all. This changes nothing for callers, but document processing is now independent — one failure does not block others. |
| System guidance is opt-in | `POST /retrieve` no longer searches the system tier by default. Send `includeSystemGuidance: true` to get the two best system passages, as before. |
| Relevance threshold lowered to 0 | Passages are no longer dropped for scoring below 0.3. Expect fuller result lists, and use `passageType: "question"` to get question passages only. |

### Added

| Change | Detail |
|--------|--------|
| `passageType` request field | `"question"` limits the sector search to question passages and reranks 30 candidates with Amazon Rerank. If no question passage matches, the response falls back to all passages and sets `fallbackUsed: true`. |
| `fallbackUsed` response field | Returned only when the question-only search found nothing and the fallback was used. |
