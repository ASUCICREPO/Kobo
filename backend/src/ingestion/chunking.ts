/**
 * Uniform, type-independent chunking for the Kobo RAG Knowledge Retrieval
 * component (Phase 1).
 *
 * Every document is chunked **uniformly regardless of its type**. There are
 * **no per-format question parsers**: the Manifest `type`
 * (`questionnaire` | `guidance`) decides only the sector subfolder and is
 * stored as `docType` metadata; it does **not** change how a document is
 * chunked. The same algorithm therefore produces an identical chunk set for a
 * `questionnaire` file and a `guidance` file with the same text.
 *
 * The chunking algorithm (Requirement 6.4):
 *   1. Split the document at markdown headings into sections.
 *   2. Merge sections smaller than `minChunkChars` into adjacent sections.
 *   3. Split any section longer than `maxChunkChars` on a CLEAN boundary,
 *      choosing the split point by priority within the allowed window:
 *      a blank line, then a single newline, then a sentence end, then
 *      whitespace. A split never falls inside a word; only a single unbroken
 *      token longer than `maxChunkChars` may be hard-cut. The carried-over
 *      overlap also begins on a clean boundary (start of a line or word).
 *   4. Merge any post-split chunk whose BODY (its text minus the leading
 *      heading line) is below `minChunkChars` into a neighbour, preferring the
 *      following chunk of the same section, so a heading never stands alone and
 *      no chunk (other than a lone short document) is left below the floor.
 *
 * The three sizing values (`minChunkChars`, `maxChunkChars`,
 * `chunkOverlapChars`) are read from {@link Config} (Requirement 6.5).
 *
 * Each resulting chunk carries the section `heading` it belongs to and a chunk
 * ID assigned per the Chunk ID Rule (Requirement 6.7): the file identifier, a
 * colon, then a zero-padded chunk index (for example `jmp-core-hh-2018:0007`).
 * IDs are assigned LAST, after all merging and splitting, so they are dense and
 * ordered. The algorithm is pure (output depends only on the file id, the text,
 * and the Config sizing values), so re-chunking the same input yields the same
 * ordered chunks and therefore the same IDs.
 *
 * Mirrors the Chunking Approach section of the design doc. Implements
 * Requirements 6.4, 6.5, 6.7.
 */

import type { Config } from '../config/config';

/**
 * One chunk produced by {@link chunkDocument}: the Chunk ID Rule id, the chunk
 * text, and the section heading the chunk belongs to. The Ingestion_Script
 * turns each of these into one Knowledge_Record (adding folder/sector/docType/
 * source from the Manifest and the embedding vector of `text`).
 */
export interface Chunk {
  /** Chunk ID = `fileId` + ':' + zero-padded chunk index (Requirement 6.7). */
  id: string;
  /** The chunk text. */
  text: string;
  /**
   * The section heading this chunk belongs to. Empty string for content that
   * appears before the first markdown heading in the document.
   */
  heading: string;
}

/** The chunk-sizing values this module needs from {@link Config}. */
export type ChunkingConfig = Pick<
  Config,
  'minChunkChars' | 'maxChunkChars' | 'chunkOverlapChars'
>;

/**
 * Minimum width of the zero-padded chunk index in a chunk ID. A width of 4
 * matches the design's examples (for example `jmp-core-hh-2018:0007`). Indices
 * that need more than four digits are not truncated; they simply use their full
 * width, so uniqueness is always preserved.
 */
const CHUNK_INDEX_PAD_WIDTH = 4;

/**
 * A piece of the document on its way to becoming a chunk: the section heading
 * it belongs to (empty for a preamble) and its text (which includes the
 * heading line itself when the piece opens a section).
 */
interface Piece {
  heading: string;
  text: string;
}

/**
 * Split `content` into uniform chunks for one file.
 *
 * The algorithm is independent of the document's `type`: callers pass only the
 * file identifier, the raw text, and the Config sizing values. The returned
 * chunks are in document order, each tagged with its section `heading` and a
 * stable, unique chunk ID.
 *
 * @param fileId the file identifier used as the chunk ID prefix (for example
 *   `jmp-core-hh-2018`). It is used verbatim as the part before the colon.
 * @param content the full document text.
 * @param config the chunk-sizing values (`minChunkChars`, `maxChunkChars`,
 *   `chunkOverlapChars`) read from {@link Config}.
 * @returns the ordered list of chunks; empty when the document has no
 *   non-whitespace content.
 */
export function chunkDocument(
  fileId: string,
  content: string,
  config: ChunkingConfig,
): Chunk[] {
  const { minChunkChars, maxChunkChars, chunkOverlapChars } =
    normalizeConfig(config);

  // Step 1: split the document at markdown headings into sections.
  const sections = splitAtHeadings(content);

  // Step 2: merge sections whose text is smaller than `minChunkChars` into an
  // adjacent section. The heading of the first piece in a merged run is kept.
  const merged = mergeSmallSections(sections, minChunkChars);

  // Step 3: split any merged piece longer than `maxChunkChars` on a clean
  // boundary, with `chunkOverlapChars` overlap between consecutive pieces.
  const split: Piece[] = [];
  for (const section of merged) {
    const parts = splitLargePiece(section.text, maxChunkChars, chunkOverlapChars);
    for (const part of parts) {
      split.push({ heading: section.heading, text: part });
    }
  }

  // Step 4: merge any chunk whose BODY (text minus its heading line) is below
  // the floor into a neighbour so a heading never stands alone and no chunk is
  // left below the floor (except a single lone short document).
  const pieces = mergeSmallBodies(
    split,
    minChunkChars,
    maxChunkChars,
    chunkOverlapChars,
  );

  // Assign chunk IDs LAST, per the Chunk ID Rule (Requirement 6.7). IDs depend
  // only on the file id and the chunk position/count, never on the heading.
  // The heading is the deepest of the headings that open the chunk text (so a
  // text-less parent such as `## Sanitation` directly above `### W13. ...`
  // yields `W13. ...`); a chunk with no heading at its top keeps its section
  // heading.
  return pieces.map((piece, index) => {
    const text = piece.text.trim();
    return {
      id: makeChunkId(fileId, index, pieces.length),
      text,
      heading: deepestLeadingHeading(text) ?? piece.heading,
    };
  });
}

/**
 * Build a chunk ID per the Chunk ID Rule: `fileId` + ':' + zero-padded index.
 *
 * The pad width is at least {@link CHUNK_INDEX_PAD_WIDTH}, but widens to fit the
 * largest index in the file so every index in a single ingestion is padded to
 * the same width and ordering is lexicographically consistent. Because the
 * width depends only on the chunk count, re-chunking an unchanged file (same
 * count) produces identical IDs (stability).
 */
function makeChunkId(fileId: string, index: number, total: number): string {
  const maxIndex = Math.max(total - 1, 0);
  const width = Math.max(
    CHUNK_INDEX_PAD_WIDTH,
    String(maxIndex).length,
  );
  return `${fileId}:${String(index).padStart(width, '0')}`;
}

/**
 * Normalize the Config sizing values into sane, self-consistent bounds so the
 * algorithm can never loop or produce zero-width windows:
 *   - `minChunkChars` and `maxChunkChars` are clamped to be non-negative.
 *   - `maxChunkChars` is at least 1 (a piece must be able to hold a character).
 *   - `chunkOverlapChars` is clamped to `[0, maxChunkChars - 1]` so each
 *     large-piece split always advances by at least one character.
 */
function normalizeConfig(config: ChunkingConfig): {
  minChunkChars: number;
  maxChunkChars: number;
  chunkOverlapChars: number;
} {
  const minChunkChars = Math.max(0, Math.floor(config.minChunkChars));
  const maxChunkChars = Math.max(1, Math.floor(config.maxChunkChars));
  const overlapUpperBound = Math.max(0, maxChunkChars - 1);
  const chunkOverlapChars = Math.min(
    Math.max(0, Math.floor(config.chunkOverlapChars)),
    overlapUpperBound,
  );
  return { minChunkChars, maxChunkChars, chunkOverlapChars };
}

/**
 * Matches an ATX markdown heading line (`#`..`######` followed by a space and
 * the heading text). Anchored to the start of a line via the `m` flag at the
 * call site.
 */
const HEADING_LINE = /^(#{1,6})\s+(.*\S)\s*$/;

/**
 * The heading text of the LAST heading in the run of consecutive heading lines
 * that opens `text` (blank lines between them are skipped; the run ends at the
 * first non-blank, non-heading line). Returns `undefined` when `text` does not
 * open with a heading, e.g. a continuation piece produced by a split.
 */
function deepestLeadingHeading(text: string): string | undefined {
  let deepest: string | undefined;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    const match = HEADING_LINE.exec(line);
    if (!match) {
      break;
    }
    deepest = match[2].trim();
  }
  return deepest;
}

/** Whether a single line is an ATX markdown heading line. */
function isHeadingLine(line: string): boolean {
  return HEADING_LINE.test(line);
}

/**
 * A document section: the heading text (empty for a preamble before the first
 * heading) and the body that belongs under it. Produced by splitting the
 * document at markdown headings (step 1) before merging/splitting.
 */
interface Section {
  heading: string;
  /** The section body, including the heading line itself when present. */
  text: string;
}

/**
 * Step 1 — split `content` at markdown headings into {@link Section}s.
 *
 * A heading line opens a new section whose `heading` is the heading text
 * (without the leading `#`s) and whose `text` includes the heading line and all
 * following lines up to (but not including) the next heading. Content that
 * appears before the first heading becomes a leading section with an empty
 * heading. Sections whose body is entirely whitespace are dropped.
 */
function splitAtHeadings(content: string): Section[] {
  const lines = content.split(/\r\n|\r|\n/);
  const sections: Section[] = [];

  let currentHeading = '';
  let currentLines: string[] = [];

  const flush = (): void => {
    if (currentLines.length === 0) {
      return;
    }
    const text = currentLines.join('\n');
    if (text.trim().length > 0) {
      sections.push({ heading: currentHeading, text });
    }
    currentLines = [];
  };

  for (const line of lines) {
    const match = HEADING_LINE.exec(line);
    if (match) {
      // A heading opens a new section: close the previous one first.
      flush();
      currentHeading = match[2].trim();
      currentLines = [line];
    } else {
      currentLines.push(line);
    }
  }
  flush();

  return sections;
}

/**
 * Step 2 — merge sections whose text is shorter than `minChunkChars` into an
 * adjacent section so no chunk (other than an unavoidable single remaining
 * piece) is left below the floor.
 *
 * A short section is merged into the piece being accumulated; a long enough
 * section starts a fresh accumulated piece. When the final accumulated piece is
 * still below the floor, it is appended to the previous piece so the tail is
 * never left stranded. The heading kept for a merged run is the heading of its
 * first section (the run's opening context).
 *
 * `minChunkChars` of 0 disables merging (every section is already "large
 * enough").
 */
function mergeSmallSections(
  sections: Section[],
  minChunkChars: number,
): Section[] {
  if (sections.length === 0) {
    return [];
  }

  const merged: Section[] = [];
  let current: Section | null = null;

  for (const section of sections) {
    if (current === null) {
      current = { heading: section.heading, text: section.text };
      continue;
    }

    if (current.text.length < minChunkChars) {
      // The accumulated piece is still too small: absorb this section into it,
      // keeping the accumulated piece's (earlier) heading.
      current = {
        heading: current.heading,
        text: joinPieces(current.text, section.text),
      };
    } else {
      // The accumulated piece is large enough: emit it and start a new one.
      merged.push(current);
      current = { heading: section.heading, text: section.text };
    }
  }

  if (current !== null) {
    if (current.text.length < minChunkChars && merged.length > 0) {
      // Final piece is below the floor: fold it into the previous piece rather
      // than leaving a stranded sub-minimum tail chunk.
      const previous = merged.pop() as Section;
      merged.push({
        heading: previous.heading,
        text: joinPieces(previous.text, current.text),
      });
    } else {
      merged.push(current);
    }
  }

  return merged;
}

/** Join two section bodies with a blank line between them. */
function joinPieces(a: string, b: string): string {
  return `${a}\n\n${b}`;
}

/**
 * The body of a piece is its text with a leading heading line removed. Used by
 * the floor checks so a heading line does not, on its own, satisfy the minimum
 * (a heading-only chunk has an empty body).
 */
function pieceBody(text: string): string {
  const newline = text.indexOf('\n');
  const firstLine = newline === -1 ? text : text.slice(0, newline);
  if (isHeadingLine(firstLine)) {
    return newline === -1 ? '' : text.slice(newline + 1);
  }
  return text;
}

/**
 * Step 3 — split a single piece longer than `maxChunkChars` on a CLEAN
 * boundary, producing consecutive windows that overlap by at most
 * `chunkOverlapChars`.
 *
 * Starting from the window start, the split point is chosen within the window
 * `[start, start + maxChunkChars]` by priority: a blank line (paragraph break),
 * then a single newline, then a sentence end, then any whitespace. The split
 * never falls inside a word. Only when a single unbroken token is itself longer
 * than `maxChunkChars` (no boundary anywhere in the window) is the window
 * hard-cut at `maxChunkChars`. The overlap carried into the next window begins
 * on a clean boundary (start of a line or word), never mid-word.
 *
 * A piece at or below `maxChunkChars` is returned unchanged as a single part.
 */
function splitLargePiece(
  text: string,
  maxChunkChars: number,
  chunkOverlapChars: number,
): string[] {
  if (text.length <= maxChunkChars) {
    return [text];
  }

  const parts: string[] = [];
  let cursor = 0;
  let overlapPrefix = '';

  while (cursor < text.length) {
    const prefix = overlapPrefix;
    // The body is sized against maxChunkChars; the clean-boundary overlap
    // prefix (<= chunkOverlapChars) is prepended as additive context, keeping
    // the whole window within the allowed maxChunkChars + overlap bound. This
    // ensures a token that fits within maxChunkChars is never hard-cut just
    // because the overlap prefix consumed part of the budget.
    const budget = maxChunkChars;
    const remaining = text.length - cursor;

    let end: number;
    if (remaining <= budget) {
      end = text.length;
    } else {
      end = findSplitPoint(text, cursor, cursor + budget);
    }

    const body = text.slice(cursor, end).replace(/\s+$/, '');
    const window = prefix.length > 0 ? `${prefix}\n${body}` : body;
    parts.push(window);

    if (end >= text.length) {
      break;
    }

    // Advance the cursor past any whitespace at the boundary so the next window
    // begins on a clean word/line boundary.
    let next = end;
    while (next < text.length && /\s/.test(text[next])) {
      next += 1;
    }
    // Guarantee forward progress.
    if (next <= cursor) {
      next = cursor + 1;
    }
    cursor = next;

    overlapPrefix =
      chunkOverlapChars > 0 ? cleanOverlap(body, chunkOverlapChars) : '';
  }

  return parts;
}

/**
 * Find a clean split index in `text` within `[windowStart, windowEnd]`,
 * choosing by priority: the last blank-line boundary, else the last single
 * newline, else the last sentence end, else the last whitespace run. When the
 * window contains a single unbroken token (no boundary at all), returns
 * `windowEnd` so an over-long token is hard-cut — the only case a split may
 * land inside a token.
 */
function findSplitPoint(
  text: string,
  windowStart: number,
  windowEnd: number,
): number {
  const limit = Math.min(windowEnd, text.length);
  const slice = text.slice(windowStart, limit);

  // 1) Blank line (paragraph boundary): a newline followed by optional
  //    whitespace then another newline. Split AFTER the blank-line run.
  const blank = lastMatchEnd(slice, /\n[ \t]*\n+/g);
  if (blank !== -1) {
    return windowStart + blank;
  }

  // 2) Single newline: split AFTER it.
  const nl = slice.lastIndexOf('\n');
  if (nl !== -1) {
    return windowStart + nl + 1;
  }

  // 3) Sentence end: `.`, `!`, or `?` followed by whitespace. Split AFTER the
  //    punctuation+trailing whitespace.
  const sentence = lastMatchEnd(slice, /[.!?]+[ \t]+/g);
  if (sentence !== -1) {
    return windowStart + sentence;
  }

  // 4) Any whitespace run: split AFTER it.
  const ws = lastMatchEnd(slice, /[ \t]+/g);
  if (ws !== -1) {
    return windowStart + ws;
  }

  // 5) No boundary anywhere: a single token longer than the window. Hard-cut.
  return limit;
}

/**
 * Return the end index (within `slice`) of the LAST match of `re`, or -1 when
 * there is no match. `re` must be a global regex.
 */
function lastMatchEnd(slice: string, re: RegExp): number {
  let lastEnd = -1;
  let m: RegExpExecArray | null;
  re.lastIndex = 0;
  while ((m = re.exec(slice)) !== null) {
    lastEnd = m.index + m[0].length;
    if (m.index === re.lastIndex) {
      re.lastIndex += 1; // avoid zero-width infinite loop
    }
  }
  return lastEnd;
}

/**
 * Build the overlap prefix from the tail of `body`, trimmed to begin on a clean
 * boundary (the start of a line or a word) so the overlap never starts
 * mid-word. Takes at most `chunkOverlapChars` characters from the end of the
 * body, then advances the start forward to the next line or word boundary.
 */
function cleanOverlap(body: string, chunkOverlapChars: number): string {
  if (body.length === 0 || chunkOverlapChars <= 0) {
    return '';
  }
  let start = Math.max(0, body.length - chunkOverlapChars);
  if (start === 0) {
    return body;
  }
  // If we are in the middle of a word (previous char is a non-space and the
  // char at start is a non-space), advance to the next whitespace, then past
  // it, so the overlap begins at a clean word start.
  const inWord = !/\s/.test(body[start - 1]) && !/\s/.test(body[start]);
  if (inWord) {
    while (start < body.length && !/\s/.test(body[start])) {
      start += 1;
    }
  }
  while (start < body.length && /\s/.test(body[start])) {
    start += 1;
  }
  return body.slice(start);
}

/**
 * Step 4 — merge any chunk whose BODY (text minus a leading heading line) is
 * below `minChunkChars` into a neighbour.
 *
 * A heading-only chunk (empty body) or a chunk whose body is under the floor is
 * folded into the FOLLOWING chunk when that chunk belongs to the same section
 * (same heading) — this keeps a heading with the text that follows it. When
 * there is no suitable following chunk of the same section, it is folded into
 * the PREVIOUS chunk instead. The merged chunk keeps the earlier heading. A
 * single lone chunk that is the whole (short) document is left as-is.
 *
 * A heading-only chunk (empty body) is ALWAYS merged when a neighbour exists,
 * independent of `minChunkChars`, so a heading never stands alone. With
 * `minChunkChars` of 0 only the sub-floor merging is disabled; heading-only
 * merging still runs.
 */
function mergeSmallBodies(
  pieces: Piece[],
  minChunkChars: number,
  maxChunkChars: number,
  chunkOverlapChars: number,
): Piece[] {
  if (pieces.length <= 1) {
    return pieces;
  }

  // A merge may not push a chunk past this ceiling, EXCEPT to rescue a
  // heading-only chunk (which must never stand alone). The `+ 2` covers the
  // blank-line joiner inserted between merged pieces.
  const ceiling = maxChunkChars + chunkOverlapChars + 2;

  // Iterate to a fixed point: a merge can create a new neighbour that still
  // needs checking. Each pass strictly reduces the count, so this terminates.
  let work = pieces.slice();
  let changed = true;
  while (changed && work.length > 1) {
    changed = false;
    for (let i = 0; i < work.length; i += 1) {
      const bodyLen = pieceBody(work[i].text).trim().length;
      // Merge when heading-only (empty body) OR the body is below the floor. A
      // heading-only chunk is always merged, even when minChunkChars is 0.
      if (bodyLen > 0 && bodyLen >= minChunkChars) {
        continue;
      }
      const firstLine = work[i].text.split('\n', 1)[0];
      const headingOnly = bodyLen === 0 && isHeadingLine(firstLine);
      const thisLen = work[i].text.length;

      // Candidate neighbours in priority order: the FOLLOWING chunk of the same
      // section first (keeps a heading with the text after it), then the
      // PREVIOUS chunk, then the following chunk of any section.
      const next = i + 1;
      const sameSectionNext =
        next < work.length && work[next].heading === work[i].heading;
      const fits = (otherLen: number): boolean =>
        headingOnly || thisLen + 2 + otherLen <= ceiling;

      if (sameSectionNext && fits(work[next].text.length)) {
        work[i] = {
          heading: work[i].heading,
          text: joinPieces(work[i].text, work[next].text),
        };
        work.splice(next, 1);
      } else if (i > 0 && fits(work[i - 1].text.length)) {
        work[i - 1] = {
          heading: work[i - 1].heading,
          text: joinPieces(work[i - 1].text, work[i].text),
        };
        work.splice(i, 1);
      } else if (next < work.length && fits(work[next].text.length)) {
        work[i] = {
          heading: work[i].heading,
          text: joinPieces(work[i].text, work[next].text),
        };
        work.splice(next, 1);
      } else if (headingOnly && next < work.length) {
        // A heading-only chunk MUST not stand alone: merge forward even if it
        // slightly exceeds the ceiling (the lesser of two evils).
        work[i] = {
          heading: work[i].heading,
          text: joinPieces(work[i].text, work[next].text),
        };
        work.splice(next, 1);
      } else if (headingOnly && i > 0) {
        work[i - 1] = {
          heading: work[i - 1].heading,
          text: joinPieces(work[i - 1].text, work[i].text),
        };
        work.splice(i, 1);
      } else {
        // Below-floor body but no neighbour it can merge into WITHOUT breaching
        // the size ceiling: leave this (unavoidable) short remainder as-is. It
        // still carries its heading, so it is never heading-only.
        continue;
      }
      changed = true;
      break;
    }
  }

  return work;
}