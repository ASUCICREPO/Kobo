/**
 * Ingestion_Script for the Kobo RAG Knowledge Retrieval component (Phase 1).
 *
 * The Ingestion_Script loads the files under `data/` into the Vector_Store
 * using the Manifest as the source of truth for what to ingest. It is the
 * write side of the component; the Retrieval_Function is the read side. Both
 * share the same {@link Config}, {@link EmbeddingProvider}, and
 * {@link VectorStore} so ingestion and retrieval stay aligned.
 *
 * Ingestion path (mirrors the design's "Ingestion Path"):
 *   1. Ensure the index exists by running the idempotent {@link setupIndex}
 *      step once, before any ingestion (Requirement 6.1).
 *   2. Read the Manifest (Requirement 6.2). Enumerate the files in `data/` and
 *      process ONLY those listed in the Manifest; everything else Ã¢â‚¬â€ including
 *      `INDEX.md` Ã¢â‚¬â€ is skipped (Requirement 6.3).
 *   3. Chunk each file **uniformly** via the chunking module. The Manifest
 *      `type` does NOT change chunking (Requirement 6.4/6.5): a
 *      `questionnaire` and a `guidance` file with the same text produce the
 *      same chunk set. The `type` is a logical placement only Ã¢â‚¬â€ see the
 *      "Subfolder by type" note below (Requirement 6.8).
 *   4. For each chunk, build one {@link KnowledgeRecord} tagged with the
 *      metadata derived from the Manifest row (`folder`, `sector`,
 *      `docType` = Manifest `type`, `source`) plus the chunk's own `id`,
 *      `heading`, and `text`, and the embedding vector of its `text`
 *      (Requirement 6.6).
 *   5. Embed each chunk via the configured {@link EmbeddingProvider} and
 *      `upsert` into the {@link VectorStore}; upsert replaces any record with a
 *      matching `id`, so re-running over an unchanged file is idempotent and
 *      creates no duplicates (Requirement 6.10).
 *   6. Print the chunk count after finishing each file and return an
 *      {@link IngestionSummary} (Requirement 6.9).
 *
 * Subfolder by type (Requirement 6.8): the Manifest `type`
 * (`questionnaire` | `guidance`) selects the questionnaire/guidelines
 * **logical** subfolder a document belongs to. In Phase 1 that placement is
 * expressed purely as the `docType` metadata on every record the file
 * produces (`docType === row.type`); it is a tag used later to filter/label
 * results. It deliberately does NOT alter the chunking algorithm or the chunk
 * set Ã¢â‚¬â€ the same text yields the same chunks regardless of `type` Ã¢â‚¬â€ so the
 * "subfolder" is a metadata classification, not a different parse.
 *
 * Collaborators are injected via the constructor so the script can be unit
 * tested with the in-memory stub provider/store, matching the dependency
 * injection style of `setupIndex` and the Manifest reader.
 *
 * Implements Requirements 6.1, 6.2, 6.3, 6.6, 6.8, 6.9, 6.10.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import type { Config } from '../config/config';
import type { EmbeddingProvider } from '../embedding/embedding-provider';
import type { VectorStore } from '../vectorstore/vector-store';
import { setupIndex } from '../vectorstore/setup-index';
import { chunkDocument } from './chunking';
import { readManifest } from './manifest';
import { classifyPassageType } from './passage-classifier';
import type { KnowledgeRecord, ManifestRow } from '../types';

/**
 * Maximum number of vectors allowed in a single S3 Vectors PutVectors API
 * call. S3 Vectors documents a hard limit of 500 vectors per PutVectors
 * request (see the S3 Vectors "Limitations and restrictions": "Vectors per
 * PutVectors API call: Up to 500"). The Ingestion_Script therefore splits each
 * file's records into batches of at most this many before calling
 * {@link VectorStore.upsert}, so a large file that chunks into more than 500
 * records cannot fail on batch size. Upsert is idempotent per id, so batching
 * does not change the result â€” it only bounds each request.
 */
export const MAX_UPSERT_BATCH_SIZE = 500;

/**
 * The outcome of an ingestion run.
 *
 * `perFileChunkCounts` records, per ingested file name, how many chunks (and
 * therefore how many {@link KnowledgeRecord}s) were produced Ã¢â‚¬â€ the same value
 * printed after each file finishes (Requirement 6.9). `totalRecords` is the
 * sum across all ingested files.
 */
export interface IngestionSummary {
  /** Chunk count per ingested file name (printed after each file, 6.9). */
  perFileChunkCounts: Record<string, number>;
  /** Total number of records upserted across all ingested files. */
  totalRecords: number;
}

/** Options for {@link IngestionScript.run}. */
export interface IngestionRunOptions {
  /** Directory holding the source `.md` files (the `data/` folder). */
  dataDir: string;
  /** Path to the Manifest CSV or YAML file. */
  manifestPath: string;
}

/**
 * Collaborators injected into {@link IngestionScript}. Supplying these via the
 * constructor (rather than constructing them internally) is what lets the
 * script be unit tested with the stub {@link EmbeddingProvider} and stub
 * {@link VectorStore}.
 */
export interface IngestionScriptDependencies {
  config: Config;
  embeddingProvider: EmbeddingProvider;
  vectorStore: VectorStore;
}

/**
 * A minimal sink for the per-file chunk-count output (Requirement 6.9).
 * Defaults to `console.log`. Injectable so tests can capture the printed lines
 * without touching global console state.
 *
 * Only chunk counts and file names are ever passed here Ã¢â‚¬â€ never document
 * content Ã¢â‚¬â€ keeping logging minimal and content-free.
 */
export type IngestionLogger = (message: string) => void;

/**
 * Loads `data/` into the Vector_Store using the Manifest.
 *
 * Construct it with a {@link Config}, an {@link EmbeddingProvider}, and a
 * {@link VectorStore} (see {@link createIngestionScript} for the production
 * wiring), then call {@link run}.
 */
export class IngestionScript {
  private readonly config: Config;
  private readonly embeddingProvider: EmbeddingProvider;
  private readonly vectorStore: VectorStore;
  private readonly log: IngestionLogger;

  /**
   * @param deps the injected collaborators (Config, EmbeddingProvider,
   *   VectorStore).
   * @param logger optional sink for per-file chunk-count lines; defaults to
   *   `console.log`. This is a CLI-oriented script, so printing to stdout is
   *   the expected behavior.
   */
  constructor(
    deps: IngestionScriptDependencies,
    logger: IngestionLogger = (message) => console.log(message),
  ) {
    this.config = deps.config;
    this.embeddingProvider = deps.embeddingProvider;
    this.vectorStore = deps.vectorStore;
    this.log = logger;
  }

  /**
   * Run ingestion: ensure the index exists, then ingest every Manifest-listed
   * file found under `dataDir`, skipping unlisted files (including
   * `INDEX.md`).
   *
   * @param opts the data directory and Manifest path.
   * @returns the {@link IngestionSummary} with per-file chunk counts and the
   *   total record count.
   */
  async run(opts: IngestionRunOptions): Promise<IngestionSummary> {
    // 1. Ensure the bucket + index exist before any ingestion (Requirement
    //    6.1). setupIndex is idempotent and safe to run on every ingestion.
    await setupIndex(this.vectorStore, this.config);

    // 2. Read the Manifest Ã¢â‚¬â€ the source of truth for what to ingest
    //    (Requirement 6.2).
    const manifest = readManifest(opts.manifestPath);

    // Enumerate the files actually present in data/. We iterate the directory
    // (the design's "for each file in data/") and keep only those the Manifest
    // lists; unlisted files such as INDEX.md are skipped (Requirement 6.3).
    const filesOnDisk = this.listMarkdownFiles(opts.dataDir);

    const perFileChunkCounts: Record<string, number> = {};
    let totalRecords = 0;

    for (const file of filesOnDisk) {
      if (!manifest.isListed(file)) {
        // Not in the Manifest (e.g. INDEX.md) Ã¢â‚¬â€ skip it entirely.
        continue;
      }

      // A listed file always resolves to a row; `get` is defined here.
      const row = manifest.get(file) as ManifestRow;
      const count = await this.ingestFile(opts.dataDir, file, row);

      perFileChunkCounts[file] = count;
      totalRecords += count;

      // 6. Print the chunk count after finishing the file (Requirement 6.9).
      this.log(`${file}: ${count} chunk${count === 1 ? '' : 's'}`);
    }

    return { perFileChunkCounts, totalRecords };
  }

  /**
   * Ingest a single Manifest-listed file: chunk it uniformly, build one record
   * per chunk, embed each chunk, and upsert the records.
   *
   * @returns the number of chunks (records) produced for the file.
   */
  private async ingestFile(
    dataDir: string,
    file: string,
    row: ManifestRow,
  ): Promise<number> {
    const content = readFileSync(join(dataDir, file), 'utf8');

    // The chunk ID prefix is the file name without its `.md` extension, so the
    // chunk IDs match the Chunk ID Rule examples (e.g. `jmp-core-hh-2018:0007`)
    // and stay consistent with how the chunking module expects `fileId`.
    const fileId = fileIdFromName(file);

    // 3. Uniform chunking Ã¢â‚¬â€ the `type` is NOT passed here and does not affect
    //    the chunk set (Requirements 6.4/6.5/6.8).
    const chunks = chunkDocument(fileId, content, this.config);

    // 4 + 5. Build one record per chunk (metadata from the Manifest row;
    //    docType = row.type for the logical subfolder placement, Requirement
    //    6.8) and embed each chunk's text (Requirement 6.6).
    const records: KnowledgeRecord[] = [];
    for (const chunk of chunks) {
      const vector = await this.embeddingProvider.embed(chunk.text);
      records.push({
        id: chunk.id,
        vector,
        metadata: {
          id: chunk.id,
          folder: row.folder,
          sector: row.sector,
          // docType IS the Manifest `type` Ã¢â‚¬â€ the questionnaire/guidelines
          // subfolder placement, carried as metadata only (Requirement 6.8).
          docType: row.type,
          source: row.source,
          setting: row.setting,
          programme: row.programme,
          topics: row.topics,
          year: row.year,
          passageType: classifyPassageType(row.source, chunk.heading),
          text: chunk.text,
          heading: chunk.heading,
        },
      });
    }

    // Upsert replaces any record with a matching id, so re-ingesting an
    // unchanged file creates no duplicates (Requirement 6.10). Send the
    // records in batches no larger than the S3 Vectors PutVectors per-call
    // limit (MAX_UPSERT_BATCH_SIZE) so a large file cannot fail on batch size.
    // A file producing no chunks makes no upsert call at all.
    for (let start = 0; start < records.length; start += MAX_UPSERT_BATCH_SIZE) {
      const batch = records.slice(start, start + MAX_UPSERT_BATCH_SIZE);
      await this.vectorStore.upsert(batch);
    }

    return records.length;
  }

  /**
   * List the `.md` file names directly inside `dataDir` (non-recursive, Phase 1
   * `data/` is flat). Only the base file names are returned, so they can be
   * matched against the Manifest's `file` column.
   */
  private listMarkdownFiles(dataDir: string): string[] {
    return readdirSync(dataDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
      .map((entry) => entry.name)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
}

/**
 * Derive the `fileId` (chunk ID prefix) from a file name by stripping a
 * trailing `.md` extension. For example `jmp-core-hh-2018.md` =>
 * `jmp-core-hh-2018`. Any directory component is dropped first via
 * {@link basename} so only the stem is used.
 */
export function fileIdFromName(file: string): string {
  const base = basename(file);
  return base.toLowerCase().endsWith('.md') ? base.slice(0, -'.md'.length) : base;
}

/**
 * Build an {@link IngestionScript} wired with the given collaborators.
 *
 * A thin factory kept for symmetry with the other modules' factories
 * (`createEmbeddingProvider`, `createConfig`) and to give callers a single
 * entry point that does not depend on the class constructor shape.
 *
 * @param deps the Config, EmbeddingProvider, and VectorStore to inject.
 * @param logger optional per-file chunk-count sink (defaults to `console.log`).
 */
export function createIngestionScript(
  deps: IngestionScriptDependencies,
  logger?: IngestionLogger,
): IngestionScript {
  return new IngestionScript(deps, logger);
}
