/**
 * Manifest reader for the Kobo RAG Knowledge Retrieval component (Phase 1).
 *
 * The Ingestion_Script reads a CSV (or YAML) Manifest with one row per ingested
 * file. Each row carries the file's `folder`, `sector`, `type`, and `source`.
 * The reader parses either format into the same `ManifestRow[]` and exposes a
 * lookup so the Ingestion_Script can:
 *   (a) resolve folder/sector/type/source per file, and
 *   (b) determine which files are listed, so unlisted files (including
 *       `INDEX.md`) can be skipped.
 *
 * Mirrors the Components and Interfaces > Manifest and Data Models >
 * ManifestRow sections of the design doc. Implements Requirement 6.2.
 */

import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { load as loadYaml } from 'js-yaml';
import type { ManifestRow } from '../types';

/** The Manifest columns, in the canonical order. */
const MANIFEST_COLUMNS = [
  'file', 'folder', 'sector', 'type', 'source',
  'setting', 'programme', 'topics', 'year',
] as const;

/** Allowed values for the `folder` column. */
const FOLDER_VALUES: ReadonlyArray<ManifestRow['folder']> = ['system', 'sector'];

/** Allowed values for the `type` column. */
const TYPE_VALUES: ReadonlyArray<ManifestRow['type']> = [
  'questionnaire',
  'guidance',
  'standards',
  'reference',
  'inspection',
];

/**
 * A parsed Manifest with per-file lookups.
 *
 * Instances are built from `readManifest` (format-detecting) or from an
 * already-parsed `ManifestRow[]` via the constructor. Lookups are keyed by the
 * `file` column.
 */
export class Manifest {
  private readonly byFile: Map<string, ManifestRow>;
  private readonly orderedRows: ManifestRow[];

  constructor(rows: ManifestRow[]) {
    this.orderedRows = [...rows];
    this.byFile = new Map();
    for (const row of this.orderedRows) {
      if (this.byFile.has(row.file)) {
        throw new Error(
          `Manifest lists file "${row.file}" more than once; each file must ` +
            `appear in at most one row.`,
        );
      }
      this.byFile.set(row.file, row);
    }
  }

  /** All rows, in Manifest order. */
  rows(): ManifestRow[] {
    return [...this.orderedRows];
  }

  /** The set of file names listed in the Manifest, in Manifest order. */
  files(): string[] {
    return this.orderedRows.map((row) => row.file);
  }

  /**
   * Whether `file` is listed in the Manifest. Files that are absent (for
   * example `INDEX.md`) return `false` and are skipped by the Ingestion_Script.
   */
  isListed(file: string): boolean {
    return this.byFile.has(file);
  }

  /**
   * Resolve the Manifest row for `file` (folder/sector/type/source), or
   * `undefined` when the file is not listed.
   */
  get(file: string): ManifestRow | undefined {
    return this.byFile.get(file);
  }
}

/**
 * Read a Manifest file into a {@link Manifest}, detecting the format from the
 * file extension: `.yaml`/`.yml` is parsed as YAML, anything else as CSV.
 *
 * Both formats parse to the same `ManifestRow[]`.
 *
 * @param manifestPath path to the Manifest CSV or YAML file.
 */
export function readManifest(manifestPath: string): Manifest {
  const content = readFileSync(manifestPath, 'utf8');
  const rows = parseManifestContent(content, manifestPath);
  return new Manifest(rows);
}

/**
 * Parse raw Manifest text into `ManifestRow[]`. The format is chosen from the
 * extension of `sourcePath` (`.yaml`/`.yml` => YAML, otherwise CSV). Exposed
 * separately from {@link readManifest} so content can be parsed without a file
 * on disk (for example in tests).
 */
export function parseManifestContent(
  content: string,
  sourcePath: string,
): ManifestRow[] {
  const ext = extname(sourcePath).toLowerCase();
  const raw =
    ext === '.yaml' || ext === '.yml'
      ? parseYamlRows(content)
      : parseCsvRows(content);
  return raw.map((record, index) => normalizeRow(record, index));
}

/** Parse CSV content into an array of column-keyed records. */
function parseCsvRows(content: string): Array<Record<string, unknown>> {
  return parseCsvSync(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  });
}

/**
 * Parse YAML content into an array of column-keyed records. The YAML document
 * must be a sequence (list) of mappings, each mapping being one Manifest row.
 */
function parseYamlRows(content: string): Array<Record<string, unknown>> {
  const doc = loadYaml(content);
  if (doc === null || doc === undefined) {
    return [];
  }
  if (!Array.isArray(doc)) {
    throw new Error(
      'Manifest YAML must be a list (sequence) of rows, one mapping per file.',
    );
  }
  return doc.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(
        `Manifest YAML row ${index + 1} must be a mapping of columns to ` +
          `values.`,
      );
    }
    return entry as Record<string, unknown>;
  });
}

/**
 * Validate and normalize a single raw record into a `ManifestRow`, trimming
 * values and checking the `folder` and `type` enums. `rowIndex` is zero-based
 * and used only for error messages.
 */
function normalizeRow(
  record: Record<string, unknown>,
  rowIndex: number,
): ManifestRow {
  const rowLabel = `row ${rowIndex + 1}`;

  const values: Record<(typeof MANIFEST_COLUMNS)[number], string> = {
    file: '',
    folder: '',
    sector: '',
    type: '',
    source: '',
    setting: '',
    programme: '',
    topics: '',
    year: '',
  };

  for (const column of MANIFEST_COLUMNS) {
    values[column] = readColumn(record, column);
  }

  if (values.file === '') {
    throw new Error(`Manifest ${rowLabel} is missing a "file" value.`);
  }

  if (!isFolder(values.folder)) {
    throw new Error(
      `Manifest ${rowLabel} (file "${values.file}") has an invalid "folder" ` +
        `value "${values.folder}"; expected one of ${quoteList(FOLDER_VALUES)}.`,
    );
  }

  if (!isType(values.type)) {
    throw new Error(
      `Manifest ${rowLabel} (file "${values.file}") has an invalid "type" ` +
        `value "${values.type}"; expected one of ${quoteList(TYPE_VALUES)}.`,
    );
  }

  return {
    file: values.file,
    folder: values.folder,
    sector: values.sector,
    type: values.type,
    source: values.source,
    setting: values.setting,
    programme: values.programme,
    topics: values.topics,
    year: values.year,
  };
}

/**
 * Read a single column from a raw record as a trimmed string. Missing or
 * null/undefined values become the empty string; other scalars are coerced via
 * `String(...)`.
 */
function readColumn(record: Record<string, unknown>, column: string): string {
  const value = record[column];
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

function isFolder(value: string): value is ManifestRow['folder'] {
  return (FOLDER_VALUES as readonly string[]).includes(value);
}

function isType(value: string): value is ManifestRow['type'] {
  return (TYPE_VALUES as readonly string[]).includes(value);
}

function quoteList(values: readonly string[]): string {
  return values.map((value) => `"${value}"`).join(', ');
}
