# Deployment Guide

This guide explains how to deploy the Kobo knowledge retrieval and admin system into an AWS account: the AWS infrastructure (a CDK stack), the admin web app (AWS Amplify) and the first admin user. It does not authorize a deployment. Deploy only into the account and region you intend, and only after review.

---

## Table of Contents

- [What gets deployed](#what-gets-deployed)
- [Requirements](#requirements)
- [Pre-Deployment](#pre-deployment)
  - [AWS Account Setup](#aws-account-setup)
  - [Install Dependencies](#install-dependencies)
  - [Environment Configuration](#environment-configuration)
- [Deployment](#deployment)
  - [Option 1: One-command deploy (recommended)](#option-1-one-command-deploy-recommended)
  - [Backend Deployment](#backend-deployment)
  - [Create the First Admin User](#create-the-first-admin-user)
  - [Frontend Deployment](#frontend-deployment)
- [Post-Deployment Verification](#post-deployment-verification)
- [Updating a Deployment](#updating-a-deployment)
- [Troubleshooting](#troubleshooting)
- [Cleanup](#cleanup)
- [Next Steps](#next-steps)

---

## What gets deployed

The CDK stack `KoboAdminStack` (in `backend/lib/kobo-admin-stack.ts`) creates:

- An Amazon Cognito user pool and app client. Self-sign-up is off, and admins sign in with their email address.
- An API Gateway REST API (stage `prod`) with a Cognito authorizer on every route: `/documents`, `/documents/upload-url`, `/documents/{id}`, `/sync`, `/sync/status`, `/retrieve` and `/settings`.
- Eight Python 3.12 Lambdas for the admin API, and two Node.js 22 Lambdas: the ingestion Lambda (started from the sync queue) and the retrieve Lambda.
- DynamoDB tables for documents, settings and sync jobs.
- An SQS queue for sync jobs, with a dead-letter queue.
- An S3 bucket for uploaded documents.
- An S3 Vectors bucket and index, created by a custom resource.
- A CloudWatch log group for API access logs, and the account-level API Gateway logging role.

These are not part of the stack, and you set them up separately:

- The admin web app on AWS Amplify (see [Frontend Deployment](#frontend-deployment)).
- The first admin user (see [Create the First Admin User](#create-the-first-admin-user)).
- Kobo's source documents. They are handed over separately and are uploaded through the admin app.

Three things to know before you start:

- **One copy per account and region.** The stack gives fixed names to the DynamoDB tables, the SQS queues, the Cognito user pool, the API, the log group and the vector bucket and index. A second copy in the same account and region will collide with the first. To run a second copy, change those names in `backend/lib/kobo-admin-stack.ts` first.
- **API Gateway logging role.** The stack sets the API Gateway CloudWatch logging role, which is an account-level setting for the region. If other APIs in the account use a different role, review this before deploying.
- **Some resources are kept when the stack is deleted.** See [Cleanup](#cleanup).

---

## Requirements

Before you deploy, you need the following.

### Accounts

- [ ] **AWS account** in the region you will use. The project uses `us-west-2`.
- [ ] **Access to the Git repository** that holds this code, so that Amplify can connect to it.

### CLI Tools

- [ ] **AWS CLI** v2 - [Install the AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
- [ ] **Node.js** 20 or newer - [Install Node.js](https://nodejs.org/)
- [ ] **npm** (included with Node.js)

You do not need to install the AWS CDK globally. The backend includes it, and the commands below use `npx cdk`. You do not need Docker, because the Node.js Lambdas are bundled with esbuild, which `npm ci` installs.

### Access Permissions

The identity you deploy with must be allowed to create and manage:

- CloudFormation stacks, and the CDK bootstrap resources
- IAM roles and policies
- Lambda, API Gateway and Cognito
- DynamoDB, S3, SQS and Amazon S3 Vectors
- CloudWatch Logs

To set up the web app, the same or another identity needs permission to create and configure an Amplify app and to connect it to the repository.

At run time, the stack gives the ingestion and retrieve Lambdas permission to invoke the Amazon Titan Text Embeddings V2 model in the stack's region. It also gives the retrieve Lambda permission to use Amazon Rerank v1 (`amazon.rerank-v1:0`) through the Bedrock Rerank API.

### Software Dependencies

- [ ] Git - [Install Git](https://git-scm.com/downloads)

---

## Pre-Deployment

### AWS Account Setup

1. **Sign in with the AWS CLI** and choose the account and region. The commands in this guide read them from two environment variables, which apply only to the current terminal:

   ```powershell
   aws configure sso --profile <your-profile>
   aws sso login --profile <your-profile>
   $env:AWS_PROFILE = "<your-profile>"
   $env:AWS_REGION = "<region>"
   ```

   If no region is configured at all, the CDK app falls back to `us-west-2`.

2. **Confirm which account you are using** before you change anything:

   ```powershell
   aws sts get-caller-identity
   ```

3. **Check that the embedding model is available** in the region. The command prints the model ID if it is available:

   ```powershell
   aws bedrock list-foundation-models --query "modelSummaries[?modelId=='amazon.titan-embed-text-v2:0' || modelId=='amazon.rerank-v1:0'].modelId"
   ```

   It should print both `amazon.titan-embed-text-v2:0` and `amazon.rerank-v1:0`. If either is missing, choose a region where Amazon Titan Text Embeddings V2, Amazon Rerank and Amazon S3 Vectors are all available. Without the rerank model, question searches still work but use the embedding ranking. If the Lambdas later report that the model cannot be invoked, check your account's access to the model in the Amazon Bedrock console.

4. **Bootstrap the CDK** once for each account and region (see [Install Dependencies](#install-dependencies) first):

   ```powershell
   cd backend
   npx cdk bootstrap aws://<account-id>/<region>
   ```

### Install Dependencies

```powershell
cd backend
npm ci
```

The web app is built by Amplify, so you only need to install it locally if you want to run it on your own machine (see the [Development Guide](./developmentGuide.md)).

### Environment Configuration

The backend needs no environment file. The account and region come from your AWS CLI profile.

The web app needs four variables, which you set in Amplify after the backend is deployed:

| Variable | Value | Where the value comes from |
|----------|-------|----------------------------|
| `AMPLIFY_MONOREPO_APP_ROOT` | `frontend` | Fixed. It points Amplify at the web app's folder in this repository. |
| `NEXT_PUBLIC_API_URL` | The API URL, without the trailing slash | Stack output `ApiUrl` |
| `NEXT_PUBLIC_COGNITO_USER_POOL_ID` | The full user pool ID | Stack output `UserPoolId` |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID` | The app client ID | Stack output `UserPoolClientId` |

> **Important**: The `ApiUrl` output ends with a slash. Remove it. The web app adds `/documents`, `/sync` and the other paths itself, so a trailing slash produces a double slash and the requests fail.

---

## Deployment

### Option 1: One-command deploy (recommended)

The `deploy.sh` script at the repository root deploys the whole system in one run. It is a Bash script, so run it from Git Bash, WSL, macOS, Linux or AWS CloudShell. It is not a PowerShell script.

1. **Preview the changes first** (optional). A dry run checks your tools and credentials, shows the `cdk diff`, and changes nothing:

   ```bash
   AWS_PROFILE=<your-profile> AWS_REGION=us-west-2 ./deploy.sh --dry-run
   ```

2. **Deploy:**

   ```bash
   chmod +x deploy.sh
   AWS_PROFILE=<your-profile> AWS_REGION=us-west-2 ./deploy.sh
   ```

   If `AWS_REGION` is not set, the script uses your profile's region, or `us-west-2` if the profile has none. Add `--yes` to skip the account confirmation prompt.

The script runs these steps in order:

1. **Pre-flight checks.** Confirms AWS CLI v2, Node.js 20 or newer, npm and curl, prints the account, region and identity, checks that `amazon.titan-embed-text-v2:0` is available, and stops if `KoboAdminStack` is busy or failed. It then asks you to confirm the account and region.
2. **Backend dependencies and CDK bootstrap.** Runs `npm ci` in `backend/` and bootstraps the CDK if the account and region are not bootstrapped yet.
3. **Amplify app.** Finds the Amplify app (default name `Kobo`) for this repository, or creates it from `amplify.yml` and connects the `main` branch with automatic builds on. Creating the app needs a GitHub personal access token. Set `GITHUB_TOKEN`, or the script asks for it with a hidden prompt.
4. **Backend stack.** Deploys `KoboAdminStack` with `-c frontendUrl=https://main.<amplify-app-id>.amplifyapp.com`, so CORS is set to the Amplify URL in a single deploy.
5. **Web app variables and build.** Sets `AMPLIFY_MONOREPO_APP_ROOT` and the three `NEXT_PUBLIC_` variables from the stack outputs, then starts an Amplify build and waits for it to finish.
6. **Admin user and alarm email** (optional). Creates the admin user with a permanent password, which it asks for with a hidden prompt, and adds the user to the `kobo-admin` group. If `ALARM_EMAIL` is set, it subscribes that address to the alarm topic.
7. **System-tier seed** (optional). If `backend/manifest.csv` and `data/` are present, it loads only the manifest rows with `folder=system` into the vector bucket. If they are missing, it skips this step. Upload the Questionnaire Methodology Reference from the Upload page with **Document Tier** set to **System guidance** instead.
8. **Smoke test and summary.** Checks that `POST /retrieve` returns `401` without a token and that the web app's `/login` page returns `200`, then prints the web app URL, API URL, user pool ID and account.

Optional settings, all passed as environment variables:

| Variable | Default | Meaning |
|----------|---------|---------|
| `AWS_PROFILE` | The CLI default | AWS CLI profile to deploy with |
| `AWS_REGION` | The profile's region, else `us-west-2` | Region to deploy to |
| `AMPLIFY_APP_ID` | Looked up by name | Use this existing Amplify app |
| `AMPLIFY_APP_NAME` | `Kobo` | Amplify app name to find or create |
| `AMPLIFY_BRANCH` | `main` | Git branch that Amplify builds |
| `GITHUB_REPO_URL` | This repository's `origin` remote | Repository that Amplify connects to |
| `GITHUB_TOKEN` | Asked for if needed | GitHub personal access token. Needed only when the Amplify app does not exist yet. |
| `ADMIN_EMAIL` | Asked for, Enter skips | Admin user to create and add to `kobo-admin` |
| `ALARM_EMAIL` | None | Email address to subscribe to the alarm topic |
| `SEED_SYSTEM_TIER` | Asked for | `yes` loads the system tier, `no` skips it |
| `CDK_REQUIRE_APPROVAL` | `never` | Passed to `cdk deploy --require-approval` |

The GitHub token and the admin password are read from hidden prompts or the environment. The script never writes them to disk or prints them.

The script is safe to re-run. Each step creates what is missing and updates what exists, so you can also use it to update a deployment. When it finishes, continue with [Post-Deployment Verification](#post-deployment-verification). If you subscribed an alarm email, confirm the subscription from the email that SNS sends.

The sections below do the same thing by hand.

### Backend Deployment

1. **Go to the backend folder.**

   ```powershell
   cd backend
   ```

2. **Synthesize the template** to review it. This also runs the cdk-nag security checks. Review any new finding before you continue.

   ```powershell
   npx cdk synth KoboAdminStack
   ```

3. **Deploy the stack.** Pass your Amplify frontend URL so CORS is locked to that origin.

   ```powershell
   npx cdk deploy KoboAdminStack -c frontendUrl=https://main.<amplify-app-id>.amplifyapp.com
   ```

   > **If you don't have the Amplify URL yet**, omit the context variable on the first deploy and add it after the Amplify app is created. Re-run `cdk deploy` with the `-c frontendUrl=...` flag to lock CORS.

   When prompted, review the IAM changes and type `y` to confirm.

4. **Note the outputs.** After the deployment finishes, read them again at any time with:

   ```powershell
   aws cloudformation describe-stacks --stack-name KoboAdminStack --query "Stacks[0].Outputs" --output table
   ```

   | Output | Meaning |
   |--------|---------|
   | `ApiUrl` | The API base URL |
   | `UserPoolId` | The Cognito user pool ID |
   | `UserPoolClientId` | The Cognito app client ID |
   | `DocumentsBucketName` | The S3 bucket for uploaded documents |
   | `VectorBucketName` | The S3 Vectors bucket |

   > **Important**: Save these values. You need the first three for the web app, and you need the bucket names for [Cleanup](#cleanup).

### Create the First Admin User

Self-sign-up is off, so an administrator creates each user. After creating a user, add them to the `kobo-admin` group so they can access the admin routes. The web app cannot handle Cognito's temporary-password challenge, so set a permanent password in the same step:

```powershell
aws cognito-idp admin-create-user --user-pool-id <user-pool-id> --username <admin-email> --user-attributes Name=email,Value=<admin-email> Name=email_verified,Value=true --message-action SUPPRESS

aws cognito-idp admin-set-user-password --user-pool-id <user-pool-id> --username <admin-email> --password '<strong-password>' --permanent

aws cognito-idp admin-add-user-to-group --user-pool-id <user-pool-id> --username <admin-email> --group-name kobo-admin
```

- The password must be at least 8 characters and include an uppercase letter, a lowercase letter, a digit and a symbol. Use single quotes around it in PowerShell.
- Marking the email as verified matters. The "Forgot password" page sends its reset code to that address.
- Do not commit or log the password. Share it through a secure channel.

### Frontend Deployment

The admin web app is hosted on AWS Amplify, in the same region as the backend. Amplify builds it from the `main` branch of this repository.

1. **Create the app.** In the AWS Amplify console, create a new app, connect the Git repository, and select the `main` branch. The project is a standard Next.js app and does not use static export, so create it as a Next.js app.

2. **Mark it as a monorepo.** Set `AMPLIFY_MONOREPO_APP_ROOT` to `frontend`, as shown in the [variables table](#environment-configuration).

3. **Set the environment variables.** In the app's **Environment variables**, add the three `NEXT_PUBLIC_` variables from the table, using the stack outputs from the backend deployment.

4. **Build.** Start a build. The `NEXT_PUBLIC_` values are read when the app is built, so any later change to them takes effect only after a new build. The repository has no `amplify.yml`. The web app's scripts are `npm run build` and `npm run start`, and it needs Node.js 20.9 or newer, so check the build log if the build fails.

5. **Automatic builds.** With automatic builds on, every push or merge to `main` starts a new build and deployment of the web app.

Do not put the Amplify domain or any other deployment-specific URL into the repository.

---

## Post-Deployment Verification

### Seed the system-tier knowledge base

The system tier (question-design guidance) is empty after a fresh deployment. It is returned only to requests that set `includeSystemGuidance: true`, and until you add the Questionnaire Methodology Reference, those requests return only sector passages. Add it once after the first deployment, and again whenever the document is updated. There are two ways:

- **From the admin app:** sign in, open **Upload knowledge**, set **Document Tier** to **System guidance**, and upload the document. The app fixes the sector to `general` and the setting to `any`.
- **From the command line**, if you have `backend/manifest.csv` and the source files in `data/`:

  ```powershell
  cd backend
  KOBO_RAG_BUCKET=kobo-rag-admin AWS_PROFILE=<your-profile> AWS_REGION=<region> npx ts-node src/ingest.ts
  ```

  This reads `backend/manifest.csv` and ingests the system-tier document (`questionnaire-methodology-reference.md`) with `folder: system`.

### Subscribe to alarms

The stack creates an SNS topic (`kobo-admin-alarms`) with three alarms: DLQ depth, ingest Lambda errors, and API 5XX errors. Subscribe an email address to receive notifications:

```powershell
aws sns subscribe --topic-arn <AlarmTopicArn> --protocol email --notification-endpoint <your-email>
```

Confirm the subscription from the email Cognito sends.

### Verify the Backend

1. **Check the stack status.** The expected value is `CREATE_COMPLETE` or `UPDATE_COMPLETE`:

   ```powershell
   aws cloudformation describe-stacks --stack-name KoboAdminStack --query "Stacks[0].StackStatus"
   ```

2. **Check that the API rejects requests without a token.** Here `<api-url>` is the `ApiUrl` output without the trailing slash. On Windows PowerShell use `curl.exe`, because `curl` is an alias for a different command.

   ```powershell
   curl.exe -i -X POST "<api-url>/retrieve"
   ```

   The expected response is `401 Unauthorized`.

3. **Check a signed-in request.** Get an ID token for the admin user and call `/retrieve`. If the password contains a comma, check this through the web app instead, because the shorthand below splits on commas.

   ```powershell
   $auth = aws cognito-idp initiate-auth --auth-flow USER_PASSWORD_AUTH --client-id <client-id> --auth-parameters "USERNAME=<admin-email>,PASSWORD=<password>" | ConvertFrom-Json
   $token = $auth.AuthenticationResult.IdToken

   $body = @{ query = "how do I ask about the main source of drinking water"; sector = "wash"; settings = @("household") } | ConvertTo-Json
   Invoke-RestMethod -Method Post -Uri "<api-url>/retrieve" -Headers @{ Authorization = "Bearer $token" } -ContentType "application/json" -Body $body
   ```

   The expected response is HTTP 200 with a `results` list. The list is empty until documents have been ingested.

### Verify the Web App

1. **Open the Amplify domain** for the app. The root page redirects to `/login`.
2. **Check the sign-in:**
   - [ ] The admin user from [Create the First Admin User](#create-the-first-admin-user) can sign in.
   - [ ] The Documents page loads.
3. **Check the document flow** with a small sample document:
   - [ ] The upload completes, and the document appears in the Documents list.
   - [ ] The upload starts a sync automatically. After you reload the Documents page, the document changes from Pending or Processing to Ready (or Failed).
   - [ ] The Search page returns results that relate to the document.
4. **Check that sign-out works** and that a signed-out visit to a page redirects to `/login`.

---

## Updating a Deployment

- **Backend changes:** run `npx cdk diff KoboAdminStack` to see what will change, then `npx cdk deploy KoboAdminStack`.
- **Web app changes:** merge to `main`. Amplify builds and deploys it.
- **A new API URL, user pool or app client:** update the matching variables in Amplify, then start a new build.
- **A different embedding model, dimension or distance metric:** this needs a new vector index and a fresh ingestion of the documents. See the [Modification Guide](./modificationGuide.md).
- **Updating from a version without passage types:** passages ingested before passage types were added have no `passageType` tag, so `passageType: "question"` requests do not match them and fall back to all passages. After deploying, ingest the existing documents again: upload each one again through the admin app, or run `backend/src/ingest.ts` for documents loaded from the command line. The same applies after changing the passage type rules.

---

## Troubleshooting

### Common Issues

#### Issue: CDK Bootstrap Error
**Symptoms**: The deploy reports that the environment is not bootstrapped.

**Solution**:
```powershell
cd backend
npx cdk bootstrap aws://<account-id>/<region>
```

#### Issue: Permission Denied
**Symptoms**: Access denied errors during deployment.

**Solution**:
- Check that your AWS profile is signed in (`aws sso login --profile <your-profile>`).
- Run `aws sts get-caller-identity` to confirm you are in the intended account.
- Check that you are deploying to the intended region.
- Check that your identity has the permissions listed under [Access Permissions](#access-permissions).

#### Issue: Resource Already Exists
**Symptoms**: CloudFormation fails because a DynamoDB table, SQS queue or other resource already exists.

**Solution**: The stack uses fixed names, so only one copy can exist per account and region. Delete the earlier copy, or rename the resources in `backend/lib/kobo-admin-stack.ts` before deploying again. The vector bucket and index are shared by name instead: if they already exist, the stack reuses them without an error.

#### Issue: Lambda Bundling Fails
**Symptoms**: `cdk synth` or `cdk deploy` fails while bundling the ingestion or retrieve Lambda.

**Solution**: Run `npm ci` in `backend/` again, check that Node.js is version 20 or newer, and read the first error in the output.

#### Issue: Sign-In Fails With "Unexpected authentication response"
**Symptoms**: The email and password are correct, but the web app will not sign in.

**Solution**: The user still has a temporary password. Set a permanent one with `admin-set-user-password --permanent`, as shown in [Create the First Admin User](#create-the-first-admin-user).

#### Issue: The Web App Cannot Reach the API
**Symptoms**: Pages show errors after sign-in, or requests go to the wrong address.

**Solution**:
- Check the three `NEXT_PUBLIC_` variables in Amplify, and check that `NEXT_PUBLIC_API_URL` has no trailing slash.
- Variables are read at build time. After changing one, start a new build.
- Open the browser's network panel and look at the status of the failing request.

#### Issue: The API Returns 401 or 403
**Symptoms**: Requests are rejected after sign-in.

**Solution**: The API only accepts a valid Cognito token from this stack's user pool. Sign out and sign in again, and check that the Amplify variables point to this stack's user pool and app client.

#### Issue: `/retrieve` Returns 400
**Symptoms**: The response says a field is required.

**Solution**: `query`, `sector` and `settings` are all required, and `settings` must be a non-empty list, for example `["household"]`.

#### Issue: `/retrieve` Returns No Results
**Symptoms**: A 200 response with an empty `results` list.

**Solution**: Check that documents have been uploaded and synced. If they have, check that the setting you ask for matches the setting the documents are tagged with. The README explains how settings filter results.

#### Issue: A Document Stays Pending
**Symptoms**: A sync does not finish, or a document never leaves the pending state.

**Solution**:
- Reload the Documents page and check the document's status (Pending, Processing, Ready or Failed). The Upload page shows when the last sync completed.
- Open the ingestion Lambda's log group in CloudWatch Logs and look for the error.
- A sync message that fails three times is moved to the dead-letter queue. Check that queue for messages.
- If the error mentions embedding, check that Amazon Titan Text Embeddings V2 is available to your account in the stack's region.

#### Issue: No Password Reset Email Arrives
**Symptoms**: The "Forgot password" page sends no code.

**Solution**: The user pool uses Cognito's default email sender, which has a limited daily quota and can land in spam. Check the spam folder, and check that the user's email is marked as verified.

---

## Cleanup

To remove the stack:

1. **Save the resource names first.** The stack outputs disappear with the stack. Write down `DocumentsBucketName` and `VectorBucketName`.

2. **Delete the stack:**

   ```powershell
   cd backend
   npx cdk destroy KoboAdminStack
   ```

   This deletes the Cognito user pool (and its users), the settings and sync-job tables, the queues, the Lambdas, the API and its log group.

3. **Delete what is kept on purpose.** The stack keeps your data when it is deleted. Remove these only if you are sure you no longer need them. Deleting them is permanent.

   ```powershell
   # Documents bucket
   aws s3 rm s3://<documents-bucket-name> --recursive
   aws s3 rb s3://<documents-bucket-name>

   # Documents table (its name is set in backend/lib/kobo-admin-stack.ts)
   aws dynamodb delete-table --table-name <documents-table-name>

   # Vector index first, then the vector bucket
   # (the index name is set as vectorIndexName in backend/lib/kobo-admin-stack.ts)
   aws s3vectors delete-index --vector-bucket-name <vector-bucket-name> --index-name <index-name>
   aws s3vectors delete-vector-bucket --vector-bucket-name <vector-bucket-name>
   ```

4. **Delete the Amplify app** in the Amplify console.

> **Warning**: Take a backup of anything you need before you delete the documents bucket, the documents table or the vector store.

---

## Next Steps

After a successful deployment:

1. Read the [User Guide](./userGuide.md) to learn how to use the admin app.
2. See the [API Documentation](./APIDoc.md) for the API routes.
3. See the [Modification Guide](./modificationGuide.md) for customization options.
4. See the [Development Guide](./developmentGuide.md) for working on the code.