/**
 * Shared domain types for the Kobo RAG Knowledge Retrieval component (Phase 1).
 *
 * These shapes are read by both the ingestion path and the retrieval path, and
 * mirror the Components and Interfaces + Data Models sections of the design doc.
 */

/**
 * Input to the Retrieval_Function.
 *
 * - `enabledSectors` omitted => all sectors; `[]` => system only.
 * - `maxResults` omitted => default 30; capped at 30.
 */
export interface RetrievalInput {
  query: string;
  enabledSectors?: string[];
  maxResults?: number;
}

/**
 * A single, uniform result item. The shape is identical for every result
 * regardless of `docType`. `score` is a similarity (higher is better), not a
 * raw distance.
 */
export interface ResultItem {
  id: string;
  text: string;
  folder: 'system' | 'sector';
  sector: string;
  docType: 'questionnaire' | 'guidance';
  source: string;
  heading: string;
  score: number;
}

/**
 * Envelope carrying the uniformly shaped result list under `results`, so a
 * future API wrapper can add sibling fields without changing the item shape.
 */
export interface RetrievalResult {
  results: ResultItem[];
}

/**
 * Filterable metadata — the only keys usable in query filters. Must stay well
 * under the S3 Vectors 2 KB filterable budget.
 */
export interface KnowledgeRecordFilterableMetadata {
  id: string;
  folder: 'system' | 'sector';
  sector: string;
  docType: 'questionnaire' | 'guidance';
  source: string;
}

/**
 * Non-filterable metadata — declared at index creation, returned with results
 * but never used in filters.
 */
export interface KnowledgeRecordNonFilterableMetadata {
  text: string;
  heading: string;
}

/** Combined metadata stored alongside each vector. */
export type KnowledgeRecordMetadata = KnowledgeRecordFilterableMetadata &
  KnowledgeRecordNonFilterableMetadata;

/**
 * A Knowledge_Record is a chunk. Its `id` follows the Chunk ID Rule:
 * `fileId` + ':' + zero-padded chunk index. IDs are unique within an ingestion
 * and stable across re-ingestion of an unchanged file.
 */
export interface KnowledgeRecord {
  id: string;
  vector: number[];
  metadata: KnowledgeRecordMetadata;
}

/**
 * One row of the Manifest, one per ingested file within `data/`.
 *
 * `type` is stored as `docType` and also chooses the questionnaire/guidelines
 * subfolder; it does not change how a document is chunked.
 */
export interface ManifestRow {
  file: string;
  folder: 'system' | 'sector';
  sector: string;
  type: 'questionnaire' | 'guidance';
  source: string;
}
