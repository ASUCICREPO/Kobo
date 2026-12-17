![ASU AI CIC Logo](./media/project-closure/ASU-AI-CIC-logo.png)

**Project Completion Documentation**

# Kobo Knowledge Retrieval and Admin System

![Powered by AWS](./media/project-closure/powered-by-aws.png)

**Authors:** ASU AI Cloud Innovation Center, powered by AWS

**Project Closure Date:** To be added by the delivery team when the project is closed out.

---

**Table of Contents**

- [1. Executive Summary](#1-executive-summary)
- [2. Project Overview](#2-project-overview)
  - [2.1 AWS Leads](#21-aws-leads)
  - [2.2 ASU Build Team](#22-asu-build-team)
  - [2.3 Project Timeline](#23-project-timeline)
  - [2.4 Project Timeline and Sprints](#24-project-timeline-and-sprints)
- [3. Project Performance](#3-project-performance)
  - [3.1 Problem Statement](#31-problem-statement)
  - [3.2 Project Scope](#32-project-scope)
  - [3.3 Deliverables](#33-deliverables)
- [4. Development](#4-development)
  - [4.1 UI/UX](#41-uiux)
  - [4.2 System Architecture](#42-system-architecture)
  - [4.3 Technology Stack](#43-technology-stack)
  - [4.4 Key Features Implementation](#44-key-features-implementation)
  - [4.5 Deployment](#45-deployment)
- [5. Challenges](#5-challenges)
- [6. Future Scope](#6-future-scope)
- [7. Appendix](#7-appendix)

---

## 1. Executive Summary

KoboToolbox is a nonprofit organization that gives humanitarian, human rights, environmental protection and public health organizations an open-source platform for collecting, understanding and using data. According to the discovery readout, more than 35,000 organizations in over 220 countries use it, with about 225,000 monthly active users and over a billion surveys collected. Most users are on free plans.

Kobo is building an AI-enabled form builder that helps people create better surveys. General-purpose language models can write survey questions that look reasonable to an outsider but do not meet the standards of domain experts. In humanitarian settings the wording of a question affects data quality, participant dignity and program outcomes. The expert knowledge about how to ask questions in areas such as water and sanitation, nutrition and health is spread across many organizations and documents, and no machine-readable collection of it exists.

The ASU AI Cloud Innovation Center, powered by AWS, built a configurable, open-source knowledge retrieval component for that form builder. Given a query, it returns the most relevant passages from a curated knowledge base, including question wording, response options and guidance, together with the source of each passage. Kobo's AI form builder agent uses these passages to draft questions. The component does not generate questions or assemble surveys itself.

The solution delivers:

- A retrieval API (`POST /retrieve`) and command-line scripts, built on Amazon Bedrock embeddings and Amazon S3 Vectors
- A two-tier knowledge base: question-design guidance that callers can include, and sector knowledge that callers choose per request, with filters by sector, by survey setting and by passage type
- Reranking of question passages with Amazon Rerank. With the passage type filter, this raised the share of test cases whose expected passage appears in the top 10 from 66% to 100%
- An admin web app, hosted on AWS Amplify, where Kobo administrators upload, list and delete documents and try searches
- A review step that runs a batch of test queries and writes the results to a CSV, and notes from ten evaluation runs of retrieval quality
- Infrastructure defined with the AWS CDK, and a documentation set

The component is designed so that less experienced survey designers can draw on expert wording without manual coaching for every interaction, and so that other organizations can adopt it with their own documents.

---

## 2. Project Overview

### 2.1 AWS Leads

The names and roles of the AWS team are not listed in this public document. See the [Handoff Note](#handoff-note).

### 2.2 ASU Build Team

The names and roles of the ASU build team are not listed in this public document. See the [Handoff Note](#handoff-note).

### 2.3 Project Timeline

Planned from September 2026 to 16 November 2026, as set out in the discovery readout. The actual completion date is to be added by the delivery team.

### 2.4 Project Timeline and Sprints

This is the plan from the discovery readout. It is not a record of actual dates.

| Item # | Iterations | Deliverables | Date planned |
| :---- | :---- | :---- | :---- |
| **1** | **Pre POC** | Requirements review, prototype evaluation, and knowledge base planning | **Sep 2026** |
| **2** | **Pre POC** | Discovery readout sign-off and architecture design | **Sep 2026** |
| **3** | **Weeks 1-2** | Knowledge base architecture and vector storage build | **19-30 Oct 2026** |
| **4** | **Weeks 3-4** | RAG pipeline, API build and testing, and handoff | **2-16 Nov 2026** |

---

## 3. Project Performance

### 3.1 Problem Statement

The KoboToolbox form builder offers two ways to create surveys: a drag-and-drop editor and an Excel-based form tool. Both have limits that the discovery readout describes:

- **Accessibility barrier.** The tools suit advanced users who already understand survey design patterns, question logic and humanitarian data collection standards. Less experienced users struggle to build high-quality surveys.
- **Quality gap.** General-purpose language models can produce questions that are disrespectful in a crisis context, miss critical indicators or use inappropriate response structures.
- **Fragmented expertise.** Knowledge about how to ask questions in each sector is scattered across organizations, guidelines and standards.
- **Scale versus quality.** As the platform grows, organizations need tools that help less experienced designers produce expert-quality surveys without coaching for every interaction.

### 3.2 Project Scope

#### In Scope

- A retrieval pipeline delivered as an API that returns questions, response options and sector guidance to Kobo's AI form builder
- A multi-tier knowledge base: mandatory ethical question-design guidance that cannot be turned off, and optional sector knowledge
- Vector storage for sector-specific humanitarian knowledge
- Document upload for knowledge documents. Website links are not supported.
- A configurable maximum number of results per request
- An admin interface for the knowledge base
- Evaluation of retrieval quality
- Open-source release and technical documentation

#### Out of Scope

The discovery readout excluded:

- Full integration into the production KoboToolbox platform
- The existing drag-and-drop form builder and the XLS form tool
- Question generation and survey assembly, which Kobo's AI form builder agent performs
- Predefined survey template selection
- The Django application infrastructure and server management
- Native mobile application development
- Production CRM or billing infrastructure
- Data collection workflows
- Comprehensive multilingual optimization of the AI component
- Authentication, authorization and permission management in Kobo's own platform

The admin web app and the API use their own Amazon Cognito sign-in.

### 3.3 Deliverables

- **Retrieval component:** the `POST /retrieve` API and command-line scripts (`backend/src/`)
- **Multi-tier knowledge base:** the system and sector tiers, with filters by sector and setting
- **Ingestion:** upload and sync through the admin app, and a command-line ingestion script that uses a manifest file
- **Admin web app:** sign-in, password reset, document list, upload, delete, search and user settings (`frontend/`)
- **AWS infrastructure as code:** the CDK stack (`backend/lib/kobo-admin-stack.ts`)
- **Evaluation:** a review step that writes query results to a CSV, and evaluation notes in `docs/evaluation/`
- **Documentation:** the [User Guide](./userGuide.md), [Deployment Guide](./deploymentGuide.md), [Development Guide](./developmentGuide.md), [Modification Guide](./modificationGuide.md), [API Documentation](./APIDoc.md) and [Architecture Deep Dive](./architectureDeepDive.md)
- **Source code** under the MIT License

---

## 4. Development

### 4.1 UI/UX

#### Who are the users of this application?

- **Kobo team administrators** use the admin web app to manage the knowledge base.
- **Kobo's AI form builder agent** calls the retrieval API on behalf of survey designers, who create and deploy surveys, and project owners, who manage data collection projects. This is the discovery readout's description of the primary end users.

#### Why are the users using this application?

Administrators keep the knowledge base accurate: they add trusted documents, remove outdated ones, and check what a query returns. Survey designers benefit indirectly. The form builder draws on expert question wording and guidance when it helps them write questions.

#### What is the customer opportunity statement?

Help less experienced survey designers produce expert-quality surveys without requiring extensive manual coaching for every interaction, by giving Kobo's AI form builder access to validated sector knowledge.

#### User Interface

The interface designs were prepared in Figma. The Figma files are not linked in this public document (see the [Handoff Note](#handoff-note)). The web app has these pages:

- **Sign in, forgot password and verify:** email and password sign-in, and a password reset that sends a code by email
- **Documents:** the list of uploaded documents with their status (Pending, Processing, Ready or Failed), and delete
- **Upload knowledge:** choose a file and describe it with its sector, source, survey setting, document type, year and topics. The upload then starts a sync.
- **Search knowledge:** try a query against the knowledge base by sector and survey setting
- **Settings:** a profile page, and an appearance page with a light or dark theme and three text sizes

### 4.2 System Architecture

Kobo's form builder or AI agent calls an Amazon API Gateway API, which is protected by Amazon Cognito. Lambda functions embed queries with Amazon Bedrock and search Amazon S3 Vectors. Administrators upload documents through a web app on AWS Amplify, and an ingestion Lambda turns the documents into searchable passages.

##### Architecture Diagram

![Kobo architecture diagram](./media/kobo_architecture.png)

The items in yellow are outside this repository and are managed by Kobo.

##### Workflow Description

Retrieval:

1. **Request:** the caller sends a query, a sector and one or more survey settings to `POST /retrieve` with a Cognito token.
2. **Embed:** the query is embedded with Amazon Titan Text Embeddings V2.
3. **Search:** one search covers the requested sector and settings, optionally limited to question passages. A second search covers the system tier when the caller asks for system guidance.
4. **Rerank:** for question searches, 30 candidates are reranked with Amazon Rerank and the best are kept.
5. **Rank:** when system guidance was requested, its two best passages are always kept. The rest are sorted by score, cut to the requested count, and returned as JSON.

Ingestion:

1. **Upload:** an administrator uploads a file in the admin app. The file goes straight to Amazon S3, and its details are saved in Amazon DynamoDB.
2. **Sync:** a sync job is queued in Amazon SQS.
3. **Process:** the ingestion Lambda splits each pending document into chunks, embeds them, and stores the vectors in S3 Vectors.

The [Architecture Deep Dive](./architectureDeepDive.md) describes each flow in detail.

### 4.3 Technology Stack

##### Frontend

- **Next.js 16 and React 19** with TypeScript and Tailwind CSS 4
- **Hosting:** AWS Amplify, built from the `main` branch

##### Backend Services

- **Amazon API Gateway:** a REST API with a Cognito authorizer on every route
- **AWS Lambda:** Python 3.12 functions for the admin API, and Node.js 22 functions for ingestion and retrieval
- **Amazon SQS:** the sync queue, with a dead-letter queue
- **Amazon Cognito:** administrator sign-in

##### Data Storage

- **Amazon S3:** uploaded documents
- **Amazon DynamoDB:** document records, sync jobs and user settings
- **Amazon S3 Vectors:** the vector index, with the passage text stored as metadata

##### AI/ML Services

- **Amazon Bedrock:** Titan Text Embeddings V2 (1,024 dimensions). The embedding model is a configuration setting, because Kobo prefers open-weight models in the longer term.
- **Amazon Bedrock Rerank:** Amazon Rerank v1, used to reorder question passages

##### Infrastructure

- **AWS CDK:** infrastructure as code for deployment, with cdk-nag security checks

### 4.4 Key Features Implementation

##### Feature 1: Two-tier retrieval

The system tier holds question-design guidance, taken from the Questionnaire Methodology Reference. The form builder can request it with `includeSystemGuidance: true`, and then the two best system passages are always returned, even when they score low. They take two of the requested result slots. The sector tier holds sector knowledge and is searched only for the sector the caller names. The results are sorted by score, with ties broken by passage ID, so the same query returns the same results from an unchanged knowledge base.

##### Feature 2: Filters by sector and survey setting

Each document is saved with a sector, a survey setting (for example household, school or health facility), a programme, a document type, topics and a year. Retrieval filters by sector and by setting, and documents tagged `any` are always included. A request with several settings runs one search per setting and merges the results. This work followed the first evaluation, which found that queries often returned passages for the wrong setting.

##### Feature 2a: Question passages and reranking

At ingestion, each chunk is classified as a `question` (question wording and response options) or an `overview` (index tables, definitions, introductions and methodology rules), using fixed rules based on question codes in the headings. A request with `passageType: "question"` searches only question passages, fetches 30 candidates and reranks them with Amazon Rerank before keeping the best. If no question passage matches, it falls back to all passages and reports `fallbackUsed: true`. This stops overview chunks from ranking above the actual question. With these two quality gates in place, the minimum relevance score was set to 0.

The improvement was measured on 105 test queries against a knowledge base of 15 documents and 581 passages. Four queries expect no result, which leaves 101 test cases. Each case is checked for whether its expected passage appears in the top 10 results, matched by the question code in the passage heading. The relevance threshold was 0 for all three runs.

| Retrieval mode | Rank 1–2 | Rank 3–5 | Rank 6–10 | Not in top 10 | Found in top 10 |
|---|---|---|---|---|---|
| Embedding search only | 41 | 15 | 11 | 34 | 67 (66%) |
| With the passage type filter | 58 | 23 | 12 | 8 | 93 (92%) |
| With the filter and the reranker | 64 | 28 | 9 | 0 | 101 (100%) |

With the filter and the reranker, 45 expected passages ranked first and 92 ranked in the top 5. All three runs used the same queries. Some of those queries were reworded during tuning, so the results show how the modes compare rather than how the system performs on new queries.

##### Feature 3: Document ingestion

Every document is split the same way: at markdown headings, with very small pieces merged into a neighbour and very large pieces split with overlap. Each chunk is embedded and stored with an ID built from the file name and the chunk position, so re-running the command-line script replaces a document's passages. The admin app gives each upload a new document ID, so uploading a file twice creates two documents, but their passages still share the file-name-based IDs. The ingestion step accepts only Markdown and plain text files; the upload page enforces the same rule. A command-line script can also load a set of documents from a manifest file.

##### Feature 4: Admin web app

Administrators sign in, upload documents with their tags, see each document's status, delete one or several documents (which removes their passages), and try searches. Only users in the `kobo-admin` Cognito group can use the admin pages. Theme and text size are stored in the browser, so each browser keeps its own choice. The profile (full name and organization) is stored per user on the server.

##### Feature 5: Evaluation review step

A command-line step reads a CSV of test queries with optional expected sources and markers, runs each once, and writes a CSV and a JSON file with the returned passages and whether the expected one was found and at what rank. The evaluation notes in `docs/evaluation/` record ten evaluation runs. A second script, `backend/src/test-reranker-eval.ts`, runs the 104 evaluation queries in three modes (embedding only, passage type filter, and passage type filter with the reranker) to compare them.

### 4.5 Deployment

The backend is deployed with the AWS CDK, and the web app is built by AWS Amplify from the `main` branch. The [Deployment Guide](./deploymentGuide.md) has the full procedure.

##### Prerequisites

- An AWS account in a region where Amazon Bedrock Titan Text Embeddings V2 and Amazon S3 Vectors are available
- AWS CLI v2, Node.js 20 or newer, and Git
- Permission to create the stack's resources, and to create an Amplify app

##### Deployment Steps

1. Bootstrap the CDK in the account and region, then run `npx cdk deploy KoboAdminStack` from `backend/`.
2. Create the first administrator in Amazon Cognito and set a permanent password.
3. Create the Amplify app from the repository's `main` branch, set `AMPLIFY_MONOREPO_APP_ROOT` to `frontend`, and add the three `NEXT_PUBLIC_` variables from the stack outputs.
4. Verify the API and the web app.

---

## 5. Challenges

- **Challenge: queries returned passages for the wrong survey setting.**
  - **Solution:** the first evaluation traced most poor results to confusion between settings such as household, school and health facility. Documents now carry a setting tag, retrieval filters on it, and a request can span several settings.
- **Challenge: S3 Vectors limits how much filterable metadata a vector can hold.**
  - **Solution:** only short identifying values are filterable. The passage text and heading are stored as non-filterable metadata, which has a much higher size limit.
- **Challenge: an S3 Vectors index cannot change its dimension, distance metric or non-filterable keys after it is created.**
  - **Solution:** the index name is built from the embedding provider and dimension. Changing the model means creating a new index and ingesting the documents again.
- **Challenge: ethical question-design guidance had to reach every request.**
  - **Solution:** the system tier is searched separately, and its best passages are reserved before sector results are considered.

---

## 6. Future Scope

The discovery readout lists these items for later phases:

- Full production integration into the KoboToolbox platform
- Expansion to additional sectors, which needs no code change in retrieval
- Advanced analytics on survey design patterns and quality metrics
- Integration with additional data collection platforms
- CRM integration for organizational knowledge management
- AI-assisted analysis and reporting on collected survey data
- Automated quality scoring of user-created surveys

Other improvements the project notes point to:

- Converting PDF, Word, Excel and PowerPoint files to text during ingestion
- Keyword matching to improve ranking for short or paraphrased queries, such as a bare question code
- Security hardening that the stack records as deferred: multi-factor authentication, a web application firewall, API Gateway request validators, and access logging on the documents bucket
- A CloudWatch dashboard. Alarms for the dead-letter queue, ingest errors and API 5XX responses are in place.
- Using the document ID, not the file name, as the passage ID prefix, so files with the same name never share passages
- Support for an open-weight embedding model

### Decisions to confirm before production use

- Who owns the service, the knowledge-base content and the security of the deployment
- The approved set of source documents, and how often they are updated
- Data retention for uploaded documents
- Sign-in requirements for administrators, such as multi-factor authentication or single sign-on
- How the retrieval API will be called by Kobo's systems, since callers currently sign in as Cognito users

---

## 7. Appendix

**Repository** - the repository that contains this document

**Documentation set**

- [README](../README.md)
- [User Guide](./userGuide.md)
- [Deployment Guide](./deploymentGuide.md)
- [Development Guide](./developmentGuide.md)
- [Modification Guide](./modificationGuide.md)
- [API Documentation](./APIDoc.md)
- [Architecture Deep Dive](./architectureDeepDive.md)
- [Retrieval note](./retrieval.md)
- Evaluation notes in `docs/evaluation/`

### Handoff Note

Names and contact details of the AWS and ASU teams, Figma files, demo recordings and internal drive links are intentionally not included in this public-source document. Store them in a private handoff system approved by the client, and refer to them from the operating procedures.