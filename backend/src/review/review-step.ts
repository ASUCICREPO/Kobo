/**
 * Review_Step — the Phase 1 evaluation step (design doc, Components and
 * Interfaces > Review Step; Requirement 7).
 *
 * The Review_Step reads an Evaluation_Input CSV of test queries, runs each
 * query exactly once through the {@link RetrievalFunction}, and writes TWO
 * Evaluation_Output files for Kobo to confirm output format and quality:
 *
 *   1. A spreadsheet-friendly CSV (Excel-safe) summarising each row. Because an
 *      Excel cell is capped at 32,767 characters and 30 chunks of up to 2,000
 *      characters each would blow past that, the CSV never stores the full
 *      result JSON — it stores a truncated preview (`resultsJsonTruncated`)
 *      plus summary columns (`resultCount`, `topSources`). The CSV is written
 *      as UTF-8 WITH a BOM so Excel renders non-ASCII characters correctly.
 *   2. A pretty-printed JSON sidecar with the SAME base name (e.g.
 *      `evaluation-output.json` next to `evaluation-output.csv`). The JSON is
 *      the COMPLETE deliverable: an array with one object per input row holding
 *      the full, untruncated `results` array exactly as the Retrieval_Function
 *      returned it. The JSON is written as UTF-8 WITHOUT a BOM.
 *
 * The Evaluation_Input reader tolerates a leading BOM (`bom: true`), so a CSV
 * saved from Excel can be fed straight back in.
 *
 * Match semantics (exactly, per Requirement 7.4):
 *   - expectedSource only, NO marker: a row is matched iff some returned chunk's
 *     `source` equals `expectedSource`; the rank is the 1-based position of the
 *     first such chunk.
 *   - marker only, NO expectedSource: NEVER matched. A marker has no source to
 *     anchor to, so `matched` is false and `matchRank` is undefined.
 *   - BOTH expectedSource and marker: a chunk must satisfy BOTH — `source`
 *     equals `expectedSource` AND the marker appears as a whole token in the
 *     `heading` first, or only if absent there, in the `text`. The rank is the
 *     1-based position of the first chunk satisfying both.
 *
 * Resilience (per-row error isolation): if a single query throws, the run does
 * NOT abort. That row is recorded with an empty `matched` and an `error`
 * message (message only — never the query text) and the run continues. `run`
 * resolves with a summary `{ rowCount, failedCount }`; a CLI caller translates
 * `failedCount > 0` into a non-zero exit. `run` never calls `process.exit`
 * itself, so tests can drive it directly.
 *
 * Input CSV columns (header row required): `query`, `enabledSectors`,
 * `expectedSource`, `marker`, `maxResults`. `enabledSectors` is a comma- (or
 * `;`/`|`) separated list of sector names; an omitted/blank cell leaves
 * `enabledSectors` as an empty list. `expectedSource` and `marker` are optional.
 * `maxResults` is an optional positive integer that overrides the per-query
 * maximum for that row; a blank/absent cell falls back to the configured
 * default (`config.maxResultsDefault`).
 *
 * Privacy rule (Requirement 3.9): the query text is only passed into
 * `retrieve` and written to the output files the reviewer requested; it is
 * never logged, and it is never placed in an `error` message.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { stringify as stringifyCsvSync } from 'csv-stringify/sync';
import type { ResultItem, RetrievalInput } from '../types';
import type { RetrievalFunction } from '../retrieval/retrieval-function';

/**
 * One row of the Evaluation_Input: a query, its enabled sectors, and an
 * optional expected result (source file name plus an optional marker string).
 */
export interface EvaluationInputRow {
  query: string;
  enabledSectors: string[];
  /** Optional expected result: a source file name. */
  expectedSource?: string;
  /** Optional marker; whole-token match in heading then text (e.g. "W1"). */
  marker?: string;
  /**
   * Optional per-row override of the maximum number of results for this
   * query. A positive integer; when omitted the row falls back to the
   * configured default (`config.maxResultsDefault`).
   */
  maxResults?: number;
  /**
   * Optional setting filter(s). A single entry scopes to that setting.
   * Multiple entries trigger multi-pass retrieval across all listed settings.
   */
  settings?: string[];
}

/**
 * The outcome of processing one input row: either the returned results, or an
 * error message when the query threw. `error` is the message only (never the
 * query text).
 */
export interface EvaluationRowOutcome {
  input: EvaluationInputRow;
  /** The returned `.results`; empty on error. */
  results: ResultItem[];
  /** The first matching chunk's 1-based rank, when matched. */
  matchRank?: number;
  /** True if a matching chunk was returned; `undefined` when the row errored. */
  matched?: boolean;
  /** Error message (message only, never the query text) when the row failed. */
  error?: string;
}

/**
 * One object of the JSON sidecar — the COMPLETE deliverable for a row. Holds
 * the full, untruncated `results` array exactly as returned.
 */
export interface EvaluationJsonRow {
  query: string;
  enabledSectors: string[];
  expectedSource?: string;
  marker?: string;
  /** `null` when the row errored (no reliable match determination). */
  matched: boolean | null;
  matchRank?: number;
  /** The full `.results`, exactly as the Retrieval_Function returned it. */
  results: ResultItem[];
  /** Present only when the row errored; message only, never the query text. */
  error?: string;
}

/**
 * Summary of a {@link ReviewStep.run}. `failedCount > 0` means a CLI caller
 * should exit non-zero.
 */
export interface ReviewRunSummary {
  rowCount: number;
  failedCount: number;
}

/**
 * The Review_Step contract (design doc). Reads the Evaluation_Input, runs each
 * query once, and writes the Evaluation_Output as CSV + JSON. Resolves with a
 * summary so a CLI caller can set the exit code.
 */
export interface ReviewStep {
  run(opts: { inputCsvPath: string; outputPath: string }): Promise<ReviewRunSummary>;
}

/** The Evaluation_Output CSV columns, in canonical order. */
const OUTPUT_COLUMNS = [
  'query',
  'enabledSectors',
  'expectedSource',
  'marker',
  'resultCount',
  'topSources',
  'matched',
  'matchRank',
  'resultsJsonTruncated',
  'error',
] as const;

/**
 * Excel's hard per-cell limit is 32,767 characters. We cut the preview JSON at
 * this many characters and append {@link TRUNCATION_SUFFIX}, keeping the whole
 * cell comfortably under Excel's limit while pointing Kobo at the JSON sidecar.
 */
const CSV_JSON_MAX_CHARS = 30000;
const TRUNCATION_SUFFIX = ' ...[truncated, see JSON file]';

/**
 * UTF-8 byte-order mark (bytes EF BB BF once encoded). Prepended to the
 * Evaluation_Output CSV only, so Excel opens it as UTF-8. The JSON sidecar is
 * never given a BOM.
 */
export const UTF8_BOM = '\uFEFF';

/** Number of result sources summarised into the `topSources` CSV column. */
const TOP_SOURCES_COUNT = 5;

/**
 * Concrete Review_Step. Construct it with an assembled
 * {@link RetrievalFunction}, then call `run`.
 */
export class DefaultReviewStep implements ReviewStep {
  private readonly retrieval: RetrievalFunction;

  constructor(retrieval: RetrievalFunction) {
    this.retrieval = retrieval;
  }

  /**
   * Read the Evaluation_Input CSV, run each query once through the
   * Retrieval_Function, and write BOTH the Evaluation_Output CSV and the JSON
   * sidecar. A single failing query is isolated to its own row; the run
   * continues and reports `failedCount` so a CLI caller can exit non-zero.
   */
  async run(opts: { inputCsvPath: string; outputPath: string }): Promise<ReviewRunSummary> {
    const content = readFileSync(opts.inputCsvPath, 'utf8');
    const inputRows = parseEvaluationInput(content);

    const outcomes: EvaluationRowOutcome[] = [];
    let failedCount = 0;
    for (const row of inputRows) {
      // Run the query EXACTLY once per row (Requirement 7.2). Isolate failures:
      // a single throwing query must NOT abort the whole run.
      const input: RetrievalInput = { query: row.query, enabledSectors: row.enabledSectors };
      if (row.maxResults !== undefined) {
        input.maxResults = row.maxResults;
      }
      if (row.settings && row.settings.length > 0) {
        input.settings = row.settings;
      }
      try {
        const { results } = await this.retrieval.retrieve(input);
        const match = findMatch(row, results);
        outcomes.push({
          input: row,
          results,
          matched: match !== undefined,
          matchRank: match?.rank,
        });
      } catch (err) {
        failedCount += 1;
        // Message ONLY — never the query text (Requirement 3.9).
        outcomes.push({ input: row, results: [], error: toErrorMessage(err) });
      }
    }

    // Ensure the ignored output/ directory exists for BOTH files.
    mkdirSync(dirname(opts.outputPath), { recursive: true });

    // CSV: Excel-safe summary with a truncated preview (Requirement 7.3).
    // Written as UTF-8 WITH a BOM so Excel detects the encoding and renders
    // curly quotes, dashes, and other non-ASCII characters correctly.
    const csv = serializeEvaluationOutput(outcomes.map(buildCsvRow));
    writeFileSync(opts.outputPath, UTF8_BOM + csv, 'utf8');

    // JSON sidecar: the COMPLETE deliverable with full results. Written as
    // UTF-8 WITHOUT a BOM (a BOM breaks strict JSON parsers such as JSON.parse).
    const jsonPath = jsonSidecarPath(opts.outputPath);
    const jsonRows = outcomes.map(buildJsonRow);
    writeFileSync(jsonPath, JSON.stringify(jsonRows, null, 2), 'utf8');

    return { rowCount: inputRows.length, failedCount };
  }
}

/**
 * Factory mirroring the constructor, returning the assembled Review_Step typed
 * as the {@link ReviewStep} interface.
 */
export function createReviewStep(retrieval: RetrievalFunction): ReviewStep {
  return new DefaultReviewStep(retrieval);
}

/**
 * Derive the JSON sidecar path from the CSV output path: same directory, same
 * base name, `.json` extension (e.g. `output/evaluation-output.csv` =>
 * `output/evaluation-output.json`). A path with no extension gets `.json`
 * appended to its base name.
 */
export function jsonSidecarPath(outputPath: string): string {
  const dir = dirname(outputPath);
  const base = outputPath.slice(dir.length).replace(/^[\\/]/, '');
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return join(dir, stem + '.json');
}

/**
 * Parse Evaluation_Input CSV content into {@link EvaluationInputRow}[]. The CSV
 * must have a header row with at least a `query` column. `enabledSectors` is a
 * delimited list (comma, semicolon, or pipe); blank leaves it empty.
 * `expectedSource` and `marker` are optional and omitted when blank.
 */
export function parseEvaluationInput(content: string): EvaluationInputRow[] {
  const records = parseCsvSync(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  }) as Array<Record<string, unknown>>;

  return records.map((record, index) => normalizeInputRow(record, index));
}

/**
 * Serialize Evaluation_Output rows into CSV text with the fixed header. Each
 * input object is already a plain string-keyed record in {@link OUTPUT_COLUMNS}
 * order.
 */
export function serializeEvaluationOutput(
  rows: Array<Record<(typeof OUTPUT_COLUMNS)[number], string>>,
): string {
  return stringifyCsvSync(rows, {
    header: true,
    columns: [...OUTPUT_COLUMNS],
  });
}

/**
 * Build the Excel-safe CSV record for one row outcome. Summarises results into
 * `resultCount`/`topSources`, truncates the preview JSON to Excel's limit, and
 * leaves `matched` blank for an errored row.
 */
export function buildCsvRow(
  outcome: EvaluationRowOutcome,
): Record<(typeof OUTPUT_COLUMNS)[number], string> {
  const { input, results } = outcome;
  const fullJson = JSON.stringify(results, null, 2);
  return {
    query: input.query,
    enabledSectors: input.enabledSectors.join(';'),
    expectedSource: input.expectedSource ?? '',
    marker: input.marker ?? '',
    resultCount: String(results.length),
    topSources: results
      .slice(0, TOP_SOURCES_COUNT)
      .map((item) => item.source)
      .join(' | '),
    matched: outcome.error !== undefined ? '' : String(outcome.matched === true),
    matchRank: outcome.matchRank === undefined ? '' : String(outcome.matchRank),
    resultsJsonTruncated: outcome.error !== undefined ? '' : truncateForCsv(fullJson),
    error: outcome.error ?? '',
  };
}

/**
 * Build the JSON-sidecar object for one row outcome — the COMPLETE deliverable
 * with the full `results` array. On error, `matched` is `null`, `results` is
 * empty, and `error` carries the message (never the query text).
 */
export function buildJsonRow(outcome: EvaluationRowOutcome): EvaluationJsonRow {
  const { input } = outcome;
  const row: EvaluationJsonRow = {
    query: input.query,
    enabledSectors: input.enabledSectors,
    expectedSource: input.expectedSource,
    marker: input.marker,
    matched: outcome.error !== undefined ? null : outcome.matched === true,
    matchRank: outcome.matchRank,
    results: outcome.results,
  };
  if (outcome.error !== undefined) {
    row.error = outcome.error;
  }
  return row;
}

/**
 * Cut a JSON string to Excel's per-cell budget: if it exceeds
 * {@link CSV_JSON_MAX_CHARS}, keep the first {@link CSV_JSON_MAX_CHARS}
 * characters and append {@link TRUNCATION_SUFFIX}. The result always stays
 * under Excel's 32,767-character limit.
 */
export function truncateForCsv(json: string): string {
  if (json.length <= CSV_JSON_MAX_CHARS) {
    return json;
  }
  return json.slice(0, CSV_JSON_MAX_CHARS) + TRUNCATION_SUFFIX;
}

/**
 * Find the first matching chunk and its 1-based rank, or `undefined` when there
 * is no expected source or no match.
 *
 * A chunk matches when its `source` equals `expectedSource` and, when a
 * `marker` is given, the marker appears as a WHOLE TOKEN (word boundary) in the
 * chunk `heading` first, and only if absent there, in the chunk `text`
 * (Requirement 7.4). A marker with NO expected source never matches.
 */
export function findMatch(
  input: EvaluationInputRow,
  results: ResultItem[],
): { rank: number } | undefined {
  // No expected source => nothing to match against. A lone marker has no source
  // to anchor to and therefore never matches.
  if (input.expectedSource === undefined || input.expectedSource === '') {
    return undefined;
  }

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    if (item.source !== input.expectedSource) {
      continue;
    }
    // Source matches. If no marker is required, this is a match.
    if (input.marker === undefined || input.marker === '') {
      return { rank: i + 1 };
    }
    // Marker required: whole-token match in heading FIRST, then only if absent
    // there, in text.
    if (
      containsWholeToken(item.heading, input.marker) ||
      containsWholeToken(item.text, input.marker)
    ) {
      return { rank: i + 1 };
    }
  }

  return undefined;
}

/**
 * Whether `marker` appears as a WHOLE TOKEN (word-boundary match) in `haystack`.
 * `W1` matches `W1` but not `W12` or `XW1` (Requirement 7.4).
 */
function containsWholeToken(haystack: string, marker: string): boolean {
  if (marker === '') {
    return false;
  }
  const escaped = escapeRegExp(marker);
  const pattern = new RegExp('(?<![\\w])' + escaped + '(?![\\w])');
  return pattern.test(haystack);
}

/** Escape regex metacharacters so a marker is matched literally. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Coerce an unknown thrown value into a safe error MESSAGE. Never includes the
 * query text (Requirement 3.9).
 */
function toErrorMessage(err: unknown): string {
  if (err instanceof Error && typeof err.message === 'string' && err.message !== '') {
    return err.message;
  }
  if (typeof err === 'string' && err !== '') {
    return err;
  }
  return 'Unknown error';
}

/**
 * Validate and normalize a single raw CSV record into an
 * {@link EvaluationInputRow}. The query text is NEVER included in error
 * messages (Requirement 3.9).
 */
function normalizeInputRow(
  record: Record<string, unknown>,
  rowIndex: number,
): EvaluationInputRow {
  const rowLabel = 'row ' + (rowIndex + 1);

  const query = readColumn(record, 'query');
  if (query === '') {
    throw new Error('Evaluation_Input ' + rowLabel + ' is missing a "query" value.');
  }

  const enabledSectors = parseSectorList(readColumn(record, 'enabledSectors'));
  const expectedSource = emptyToUndefined(readColumn(record, 'expectedSource'));
  const marker = emptyToUndefined(readColumn(record, 'marker'));
  const maxResults = parseMaxResults(readColumn(record, 'maxResults'), rowLabel);
  const settingsRaw = readColumn(record, 'settings');
  const settings = settingsRaw
    ? settingsRaw.split(/[,;|]/).map(s => s.trim()).filter(s => s.length > 0)
    : undefined;

  return { query, enabledSectors, expectedSource, marker, maxResults, settings };
}

/**
 * Parse an optional `maxResults` cell into a positive integer, or `undefined`
 * when the cell is blank/absent. A present-but-invalid value (non-numeric,
 * non-integer, or <= 0) is rejected. The query text is NEVER included in the
 * error message (Requirement 3.9) — only the row label.
 */
function parseMaxResults(value: string, rowLabel: string): number | undefined {
  if (value === '') {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(
      'Evaluation_Input ' + rowLabel + ' has an invalid "maxResults" value.',
    );
  }
  return parsed;
}

/**
 * Parse an `enabledSectors` cell into a sector list. Accepts comma, semicolon,
 * or pipe as delimiters; trims each entry and drops empties. A blank cell
 * yields an empty list (system-only retrieval).
 */
function parseSectorList(value: string): string[] {
  if (value === '') {
    return [];
  }
  return value
    .split(/[,;|]/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

/** Read a single column from a raw record as a trimmed string. */
function readColumn(record: Record<string, unknown>, column: string): string {
  const value = record[column];
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

/** Map an empty string to `undefined`, leaving non-empty strings intact. */
function emptyToUndefined(value: string): string | undefined {
  return value === '' ? undefined : value;
}