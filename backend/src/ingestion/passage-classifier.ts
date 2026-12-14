/**
 * Passage type classifier.
 *
 * Deterministically classifies each chunk as 'question' (the actual question
 * wording + response options) or 'overview' (index tables, section headers,
 * monitoring definitions, methodology rules, etc.).
 *
 * Classification happens at ingest time and is stored as filterable metadata
 * so the retrieval layer can filter to 'question' only when the formbuilder AI
 * Agent requests it.
 *
 * Rules — applied in order:
 *
 *  1. Source-level overrides: some documents contain no question-level headings
 *     at all. Every chunk from these sources is 'overview' regardless of heading.
 *
 *  2. Heading pattern matching: for all other sources, the heading is matched
 *     against known question-identifier patterns derived from the actual source
 *     files. Any match → 'question'.
 *
 *  3. Fallback: anything not caught by rule 1 or 2 → 'overview'.
 *
 * See docs/passage-type-classification.md for the full design rationale.
 */

/** The two passage types stored as filterable metadata. */
export type PassageType = 'question' | 'overview';

// ── Rule 1: source-level overrides ────────────────────────────────────────────
// These documents have no question-level headings. Classifying them all as
// 'overview' at the source level avoids false positives from heading patterns
// (e.g. the Questionnaire Methodology Reference has B1., C1., D2. headings that
// look like question IDs but are methodology rules, not questions).
const OVERVIEW_ONLY_SOURCES: ReadonlySet<string> = new Set([
  'Questionnaire Methodology Reference',
  'JMP Service Ladders',
  'JMP Menstrual Health and Bathing Indicators 2025',
  'MICS7 Water Quality Testing Form 2024',
  'JMP SMOSS Global Indicators 2025',
  'JMP SMOSS Service Authority and Provider Surveys 2025',
]);

// ── Rule 2: question-heading patterns ─────────────────────────────────────────
// Each regex is anchored to the start of the heading string. Patterns are
// ordered from most specific to least specific.
const QUESTION_PATTERNS: ReadonlyArray<RegExp> = [
  // JMP Health Care Facilities: G-W1, G-S2, G-S 3-6, G-H1, G-WM1, G-C1
  /^G-/,

  // JMP Household expanded: XW12, XS1, XH2, XM1, XHB1
  /^X[WSHM]B?\d/,

  // JMP Household core: W1., W2., S1., H3., M1. (also bare W1, W2 from schools)
  // Must come after X[WSHM] check to avoid matching XW as W.
  /^[WSHM]\d/,

  // SMOSS Household Questionnaire: S01a, S02, S03b, S05, S06d, S07d
  // These start with S + two digits, distinct from school/household S1–S5.
  /^S\d{2}/,

  // SMOSS Household Sanitation Inspections: IH1, IH2, IH3, IH4, IH5
  /^IH\d/,

  // MICS7 Household WASH: WS1–WS17, HW1–HW5A
  /^(WS|HW)\d/,

  // MICS7 Menstrual Health: UN15A, UN15B, UN16–UN21
  /^UN\d/,

  // Sphere WASH Standards — named standards (not appendix sections)
  /^Water supply standard \d/i,
  /^Excreta management standard \d/i,
  /^Hygiene promotion standard \d/i,

  // WHO Sanitary Inspections: C1. Observe..., and numbered items 1a., 2a., 3b.
  /^C\d\./,
  /^\d+[a-z]\./,
];

/**
 * Classify a single chunk as 'question' or 'overview'.
 *
 * @param source  The document source name (must match manifest `source` field).
 * @param heading The heading extracted from the chunk during chunking.
 */
export function classifyPassageType(source: string, heading: string): PassageType {
  // Rule 1: source-level override
  if (OVERVIEW_ONLY_SOURCES.has(source)) {
    return 'overview';
  }

  // Rule 2: heading pattern matching
  const h = heading.trim();
  for (const pattern of QUESTION_PATTERNS) {
    if (pattern.test(h)) {
      return 'question';
    }
  }

  // Rule 3: conservative fallback
  return 'overview';
}
