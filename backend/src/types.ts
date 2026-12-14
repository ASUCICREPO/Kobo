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
  /**
   * Optional setting filter(s). A single entry (e.g. `['school']`) runs one
   * filtered sector search. Multiple entries (e.g. `['household', 'school',
   * 'health-facility', 'any']`) trigger multi-pass retrieval — one sector
   * search per setting, results merged — for broad "available" queries that
   * span all settings. Each pass always also includes `'any'`-setting documents.
   * Omit to search across all settings without a setting filter.
   */
  settings?: string[];
  /**
   * When `true`, the system-tier document (Questionnaire Methodology Reference)
   * is included in results via the system floor. When `false` (default), the
   * system search is skipped and only sector content is returned.
   *
   * Pass `true` only when the caller explicitly needs form-design methodology
   * guidance. For standard question retrieval, leave this unset.
   */
  includeSystemGuidance?: boolean;
  /**
   * Optional passage type filter. When set to `'question'`, the sector search
   * is restricted to chunks classified as actual question content (question
   * wording + response options). Set by the formbuilder AI Agent to avoid
   * overview/index chunks ranking above the actual questions.
   *
   * - `'question'` — sector search filtered to question passages only.
   *   Falls back to unfiltered if no question passages are found, with
   *   `fallbackUsed: true` in the result.
   * - `'any'` (default) — no passage type filter, all chunk types returned.
   */
  passageType?: 'question' | 'any';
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
  docType: 'questionnaire' | 'guidance' | 'standards' | 'reference' | 'inspection';
  source: string;
  heading: string;
  score: number;
  setting: string;
  programme: string;
  topics: string;
  year: string;
}

/**
 * Envelope carrying the uniformly shaped result list under `results`, so a
 * future API wrapper can add sibling fields without changing the item shape.
 */
export interface RetrievalResult {
  results: ResultItem[];
  /**
   * Set to `true` when `passageType: 'question'` was requested but the
   * filtered sector search returned zero results, causing an automatic fallback
   * to unfiltered results. The caller (e.g. the formbuilder AI Agent) can use
   * this flag to know it received general content rather than targeted questions.
   */
  fallbackUsed?: boolean;
}

/**
 * Filterable metadata — the only keys usable in query filters. Must stay well
 * under the S3 Vectors 2 KB filterable budget.
 */
export interface KnowledgeRecordFilterableMetadata {
  id: string;
  folder: 'system' | 'sector';
  sector: string;
  docType: 'questionnaire' | 'guidance' | 'standards' | 'reference' | 'inspection';
  source: string;
  /** The survey setting this document applies to (e.g. household, school, health-facility, emergency, provider, any). */
  setting: string;
  /** The programme or standard-setting body (e.g. JMP, MICS7, Sphere, WHO, SMOSS). */
  programme: string;
  /** Comma-separated subject topics covered (e.g. water,sanitation,hygiene). */
  topics: string;
  /** Publication year of the document (e.g. 2018, 2025). Empty for undated documents. */
  year: string;
  /**
   * Whether this chunk is a question passage ('question') or an overview/index
   * passage ('overview'). Used by the formbuilder AI Agent to filter results to
   * actual question content only. Classified deterministically at ingest time
   * by passage-classifier.ts.
   */
  passageType: 'question' | 'overview';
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
  type: 'questionnaire' | 'guidance' | 'standards' | 'reference' | 'inspection';
  source: string;
  setting: string;
  programme: string;
  topics: string;
  year: string;
}
