/**
 * test-reranker-eval.ts — 3-way comparison across all 104 eval queries.
 *
 * Mode 1: Embedding only       (no passageType, no reranker)
 * Mode 2: PT Filter            (passageType:'question', no reranker)
 * Mode 3: PT Filter + Reranker (passageType:'question' + Amazon Rerank v1)
 *
 * Run against kobo-rag-knowledge (all 15 docs) so all 100 expected-source
 * queries are testable. The 4 nothing-expected queries are reported separately.
 *
 * Usage:
 *   cd backend
 *   KOBO_RAG_BUCKET=kobo-rag-knowledge AWS_PROFILE=kobo AWS_REGION=us-west-2 \
 *     npx ts-node src/test-reranker-eval.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import { createConfig } from './config/config';
import { createEmbeddingProvider } from './embedding/embedding-provider';
import { S3VectorStore } from './vectorstore/s3-vector-store';
import { createRetrievalFunction, type RetrievalFunction } from './retrieval/retrieval-function';
import type { ResultItem } from './types';

const RERANKER_MODEL_ARN = 'arn:aws:bedrock:us-west-2::foundation-model/amazon.rerank-v1:0';

/**
 * No threshold override needed — DEFAULT_MIN_RELEVANCE_THRESHOLD is now 0
 * in production, so production and eval behaviour are identical.
 */
const EVAL_CONFIG_OVERRIDES = {};


/** Sources whose chunks are ALL classified 'overview' — use passageType:'any' for these. */
const ALWAYS_OVERVIEW_SOURCES = new Set([
  'JMP Service Ladders',
  'JMP SMOSS Global Indicators 2025',
  'JMP SMOSS Service Authority and Provider Surveys 2025',
  'JMP Menstrual Health and Bathing Indicators 2025',
  'MICS7 Water Quality Testing Form 2024',
  'Questionnaire Methodology Reference',
]);

// ── Types ──────────────────────────────────────────────────────────────────
interface SubQuery {
  clientRow: string;
  marker: string;
  query: string;
  settings: string[];
  enabledSectors: string[];
  expectedSource: string;
  chunkPatterns?: string[];
  /** Override the auto-detected passageType mode for this specific query. */
  passageTypeMode?: 'question' | 'any';
}

/**
 * Check whether a chunk heading matches any of the expected patterns using
 * word-boundary rules. This solves two classes of false matches:
 *
 *  1. Substring prefix false positives: pattern "H1." appears inside "XH1."
 *     at index 1 — the char before is 'X' (alphanumeric), so it is NOT a match.
 *
 *  2. Trailing-punctuation mismatches: school headings are "S1", "H1", "H2"
 *     (no period), while patterns are "S1.", "H1.", "H2.". We strip trailing
 *     non-alphanumeric chars to get the bare code ("s1", "h1") and retry with
 *     the same boundary check.
 *
 * A match is valid only when the character immediately before AND after the
 * matched substring are both non-alphanumeric (or at the string boundary).
 */
function headingMatchesAnyPattern(heading: string, patterns: string[]): boolean {
  const h = heading.trim().toLowerCase();

  /** True when neither the character before nor after the [idx, idx+len) span is a-z/0-9. */
  const atWordBoundary = (idx: number, len: number): boolean => {
    const before = idx > 0 ? h[idx - 1] : ' ';
    const after  = idx + len < h.length ? h[idx + len] : ' ';
    return !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after);
  };

  return patterns.some(p => {
    const pp   = p.trim().toLowerCase();
    // Bare code: strip leading/trailing non-alphanumeric and non-hyphen chars
    // e.g. "S1." → "s1"  "(W2)" → "w2"  "H1 " → "h1"  "G-W1" → "g-w1"
    const bare = pp.replace(/^[^a-z0-9-]+/, '').replace(/[^a-z0-9-]+$/, '');

    // --- pass 1: match the full pattern string ---
    let idx = h.indexOf(pp);
    while (idx >= 0) {
      if (atWordBoundary(idx, pp.length)) return true;
      idx = h.indexOf(pp, idx + 1);
    }

    // --- pass 2: match the bare code (handles headings without trailing period) ---
    if (bare && bare !== pp) {
      idx = h.indexOf(bare);
      while (idx >= 0) {
        if (atWordBoundary(idx, bare.length)) return true;
        idx = h.indexOf(bare, idx + 1);
      }
    }

    return false;
  });
}

function findRank(results: ResultItem[], expectedSource: string, chunkPatterns?: string[]) {
  if (!expectedSource) return null;
  // When patterns are specified: heading-only match with word-boundary rules.
  // If the specific chunk isn't in the top-10, return null (MISSING).
  if (chunkPatterns && chunkPatterns.length > 0) {
    const idx = results.findIndex(r =>
      r.source === expectedSource && headingMatchesAnyPattern(r.heading, chunkPatterns)
    );
    return idx >= 0 ? idx + 1 : null;
  }
  // Source-level fallback ONLY for queries with no patterns
  const si = results.findIndex(r => r.source === expectedSource);
  return si >= 0 ? si + 1 : null;
}

async function retrieve3(
  q: SubQuery,
  fnBase: RetrievalFunction,
  fnFilter: RetrievalFunction,
  fnRerank: RetrievalFunction,
) {
  // Per-query override takes precedence; otherwise auto-detect from source type
  const ptMode = q.passageTypeMode
    ?? (ALWAYS_OVERVIEW_SOURCES.has(q.expectedSource) ? 'any' : 'question');

  const base = {
    query: q.query,
    enabledSectors: q.enabledSectors,
    settings: q.settings.length > 0 ? q.settings : undefined,
    maxResults: 10,
    includeSystemGuidance: false as const,
  };
  const [r1, r2, r3] = await Promise.all([
    fnBase.retrieve({ ...base }),
    fnFilter.retrieve({ ...base, passageType: ptMode as 'question' | 'any' }),
    fnRerank.retrieve({ ...base, passageType: ptMode as 'question' | 'any' }),
  ]);
  return { r1, r2, r3, ptMode };
}

function judgement(rank: number | null): string {
  if (rank === null) return 'MISSING';
  if (rank <= 3) return 'PERFECT';
  if (rank <= 7) return 'GOOD';
  return 'FOUND';
}

function rankStr(r: number | null) { return r === null ? ' –' : String(r).padStart(2); }

// ── All 104 sub-queries ────────────────────────────────────────────────────
const HH   = 'JMP Core Questions for Household Surveys 2018';
const SCH  = 'JMP Core Questions for Schools 2018';
const HCF  = 'JMP Core Questions for Health Care Facilities 2018';
const SPH  = 'Sphere WASH Standards 2018';
const MH   = 'MICS7 Menstrual Health and Hygiene Module 2026';
const WQ   = 'MICS7 Water Quality Testing Form 2024';
const SMHO = 'JMP SMOSS Household Questionnaire 2025';
const SMSI = 'JMP SMOSS Household Sanitation Inspections 2025';
const SMSP = 'JMP SMOSS Service Authority and Provider Surveys 2025';
const SMGI = 'JMP SMOSS Global Indicators 2025';
const WHO  = 'WHO Sanitary Inspections of Sanitation Systems 2022';
const LAD  = 'JMP Service Ladders';
const MHIND = 'JMP Menstrual Health and Bathing Indicators 2025';

const ALL_QUERIES: SubQuery[] = [
  { clientRow:'1a', marker:'W1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W1.','W1 ','(W1)'], query:'Household survey: standard questions and full answer options for the main source of drinking water, where it is collected, and the time to collect it.' },
  { clientRow:'1a', marker:'W2', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W2.','W2 ','(W2)','W2,'], query:'Household survey: standard questions and full answer options for the main source of drinking water, where it is collected, and the time to collect it.' },
  { clientRow:'1a', marker:'W3', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W3.','W3 ','(W3)','W3,'], query:'Household survey: standard questions and full answer options for the main source of drinking water, where it is collected, and the time to collect it.' },
  { clientRow:'1a', marker:'W4', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W4.','W4 ','(W4)','W4,'], query:'Household survey: how long does a round trip to collect drinking water take, including travel to the source and queuing?' },
  { clientRow:'1b', marker:'W5', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W5.','W5 ','(W5)'], query:'Household survey: standard question on whether the household had enough drinking water when needed in the past month.' },
  { clientRow:'2a', marker:'S1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S1.','S1 ','(S1)'], query:'Household survey: standard questions and full answer options for the type of toilet facility, whether it is shared, and where it is located.' },
  { clientRow:'2a', marker:'S2', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S2.','S2 ','(S2)'], query:'Household survey: standard questions and full answer options for the type of toilet facility, whether it is shared, and where it is located.' },
  { clientRow:'2a', marker:'S3', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S3.','S3 ','(S3)'], query:'Household survey: standard questions and full answer options for the type of toilet facility, whether it is shared, and where it is located.' },
  { clientRow:'2b', marker:'S4', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S4.','S4 ','(S4)'], query:'Household survey: standard questions on whether a pit latrine or septic tank has ever been emptied, and where the contents went.' },
  { clientRow:'2b', marker:'S5', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S5.','S5 ','(S5)'], query:'Household survey: standard questions on whether a pit latrine or septic tank has ever been emptied, and where the contents went.' },
  { clientRow:'3a', marker:'W1', settings:['school'],    enabledSectors:['wash'], expectedSource:SCH, chunkPatterns:['W1.','W1 ','(W1)'], query:"School assessment: standard questions and answer options for the school's main drinking water source and whether water is available." },
  { clientRow:'3a', marker:'W2', settings:['school'],    enabledSectors:['wash'], expectedSource:SCH, chunkPatterns:['W2.','W2 ','(W2)'], query:"School assessment: standard questions and answer options for the school's main drinking water source and whether water is available." },
  { clientRow:'3b', marker:'S1', settings:['school'],    enabledSectors:['wash'], expectedSource:SCH, chunkPatterns:['S1.','S1 ','(S1)','S1\n'], query:'School assessment: standard questions on student toilets, including how many are usable and whether they are separate for girls and boys.' },
  { clientRow:'3b', marker:'S2', settings:['school'],    enabledSectors:['wash'], expectedSource:SCH, chunkPatterns:['S2.','S2 ','(S2)'], query:'School assessment: standard questions on student toilets, including how many are usable and whether they are separate for girls and boys.' },
  { clientRow:'3b', marker:'S3', settings:['school'],    enabledSectors:['wash'], expectedSource:SCH, chunkPatterns:['S3.','S3 ','(S3)'], query:'School assessment: standard questions on student toilets, including how many are usable and whether they are separate for girls and boys.' },
  { clientRow:'3c', marker:'H1', settings:['school'],    enabledSectors:['wash'], expectedSource:SCH, chunkPatterns:['H1.','H1 ','(H1)','H1\n'], query:'School assessment: standard questions on handwashing facilities and whether soap and water are available at them.' },
  { clientRow:'3c', marker:'H2', settings:['school'],    enabledSectors:['wash'], expectedSource:SCH, chunkPatterns:['H2.','H2 ','(H2)'], query:'School assessment: standard questions on handwashing facilities and whether soap and water are available at them.' },
  { clientRow:'4a', marker:'G-W1', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G W 1','G-W 1','G-W1'], query:'Health care facility assessment: standard questions on the main water supply, where it is located, and whether water is available.' },
  { clientRow:'4a', marker:'G-W2', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G W 2','G-W 2','G-W2'], query:'Health care facility assessment: standard questions on the main water supply, where it is located, and whether water is available.' },
  { clientRow:'4a', marker:'G-W3', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G W 3','G-W 3','G-W3'], query:'Health care facility assessment: standard questions on the main water supply, where it is located, and whether water is available.' },
  { clientRow:'4b', marker:'G-S1', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G S 1','G-S 1','G-S1'], query:'Health care facility assessment: standard questions on patient toilets, whether they are usable, and whether there are toilets for staff, sex-separated toilets, toilets with menstrual hygiene facilities, and accessible toilets.' },
  { clientRow:'4b', marker:'G-S2', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G S 2','G-S 2','G-S2'], query:'Health care facility assessment: standard questions on patient toilets, whether they are usable, and whether there are toilets for staff, sex-separated toilets, toilets with menstrual hygiene facilities, and accessible toilets.' },
  { clientRow:'4b', marker:'G-S3', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G S 3','G-S 3','G-S3'], query:'Health care facility assessment: standard questions on patient toilets, whether they are usable, and whether there are toilets for staff, sex-separated toilets, toilets with menstrual hygiene facilities, and accessible toilets.' },
  { clientRow:'4b', marker:'G-S4', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G S 3-6','G-S 3-6','G S 4','G-S4'], query:'Health care facility assessment: standard questions on patient toilets, whether they are usable, and whether there are toilets for staff, sex-separated toilets, toilets with menstrual hygiene facilities, and accessible toilets.' },
  { clientRow:'4b', marker:'G-S5', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G S 3-6','G-S 3-6','G S 5','G-S5'], query:'Health care facility assessment: standard questions on patient toilets, whether they are usable, and whether there are toilets for staff, sex-separated toilets, toilets with menstrual hygiene facilities, and accessible toilets.' },
  { clientRow:'4b', marker:'G-S6', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G S 3-6','G-S 3-6','G S 6','G-S6'], query:'Health care facility assessment: standard questions on patient toilets, whether they are usable, and whether there are toilets for staff, sex-separated toilets, toilets with menstrual hygiene facilities, and accessible toilets.' },
  { clientRow:'4c', marker:'G-H1', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G H 1','G-H 1','G-H1'], query:'Health care facility assessment: standard question on hand hygiene facilities at points of care.' },
  { clientRow:'4c', marker:'G-H2', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G H 2','G-H 2','G-H2'], query:'Health care facility assessment: standard question on handwashing facility at toilets.' },
  { clientRow:'5a', marker:'M1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['M1.','M1 ','(M1)'], query:'Household survey, questions for individual women: standard menstrual health questions, and guidance on who answers them and how.' },
  { clientRow:'5a', marker:'M2', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['M2.','M2 ','(M2)'], query:'Household survey, questions for individual women: standard menstrual health questions, and guidance on who answers them and how.' },
  { clientRow:'5a', marker:'M3', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['M3.','M3 ','(M3)'], query:'Household survey, questions for individual women: standard menstrual health questions, and guidance on who answers them and how.' },
  { clientRow:'6a', marker:'W1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W1.','W1 ','(W1)'], query:'Household survey, short interview: standard questions for the main drinking water source, the water collection time, the toilet facility type and whether it is shared, and the handwashing place observation.' },
  { clientRow:'6a', marker:'H1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['H1.','H1 ','(H1)'], query:'Household survey short interview: where in or around the home do household members usually go to wash their hands?' },
  { clientRow:'6a', marker:'W3', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W3.','W3 ','(W3)'], query:'Household survey, short interview: standard questions for the main drinking water source, the water collection time, the toilet facility type and whether it is shared, and the handwashing place observation.' },
  { clientRow:'6a', marker:'W4', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W4.','W4 ','(W4)'], query:'Household survey short interview: how many minutes does it take to travel to the water source, collect water, and return home?' },
  { clientRow:'6a', marker:'S1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S1.','S1 ','(S1)'], query:'Household survey, short interview: standard questions for the main drinking water source, the water collection time, the toilet facility type and whether it is shared, and the handwashing place observation.' },
  { clientRow:'6a', marker:'S2', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S2.','S2 ','(S2)'], query:'Household survey short interview: is the toilet or latrine shared with people from other households?' },
  { clientRow:'6a', marker:'H2', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['H2.','H2 ','(H2)'], query:'Household survey, short interview: standard questions for the main drinking water source, the water collection time, the toilet facility type and whether it is shared, and the handwashing place observation.' },
  { clientRow:'6a', marker:'H3', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['H3.','H3 ','(H3)'], query:'Household survey short interview: is soap or another cleaning product available at the place where household members wash their hands?' },
  { clientRow:'7a', marker:'2.1',        settings:['emergency'], enabledSectors:['wash'], expectedSource:SPH, chunkPatterns:['2.1','standard 2.1'], query:'Emergency settings: minimum standards for water quantity per person, and the maximum number of people per water point.' },
  { clientRow:'7b', marker:'3.2',        settings:['emergency'], enabledSectors:['wash'], expectedSource:SPH, chunkPatterns:['3.2','standard 3.2'], query:'Emergency settings: minimum number of toilets per person in the short term.' },
  { clientRow:'7c', marker:'Appendix-Water',  settings:['emergency'], enabledSectors:['wash'], expectedSource:SPH,
    chunkPatterns:['Water supply'],
    passageTypeMode:'any',
    query:'Emergency settings: assessment checklist for water supply and excreta disposal at a new site.' },
  { clientRow:'7c', marker:'Appendix-Excreta', settings:['emergency'], enabledSectors:['wash'], expectedSource:SPH,
    chunkPatterns:['Excreta disposal'],
    passageTypeMode:'any',
    query:'Emergency settings: assessment checklist for water supply and excreta disposal at a new site.' },
  { clientRow:'8a', marker:'M1',    settings:['household'],      enabledSectors:['wash'], expectedSource:HH,    chunkPatterns:['M1.','M1 ','(M1)'], query:'Household survey: standard questions on menstrual health for individual women, including guidance on who should administer them.' },
  { clientRow:'8a', marker:'UN16',  settings:['household'],      enabledSectors:['wash'], expectedSource:MH,    chunkPatterns:['UN16','UN 16'], query:'MICS7 women\'s survey: did your most recent period make it harder to take part in work, school, or social activities?' },
  { clientRow:'8a', marker:'XS1',   settings:['school'],         enabledSectors:['wash'], expectedSource:SCH,   chunkPatterns:['XS1','XS 1'], query:'School assessment: standard questions on menstrual hygiene and whether girls have access to private facilities.' },
  { clientRow:'8a', marker:'M2',    settings:['household'],      enabledSectors:['wash'], expectedSource:HH,    chunkPatterns:['M2.','M2 ','(M2)'], query:'Household survey: standard questions on menstrual health for individual women, including guidance on who should administer them.' },
  { clientRow:'8a', marker:'M3',    settings:['household'],      enabledSectors:['wash'], expectedSource:HH,    chunkPatterns:['M3.','M3 ','(M3)'], query:'Household survey: standard questions on menstrual health for individual women, including guidance on who should administer them.' },
  { clientRow:'8a', marker:'UN15B', settings:['household'],      enabledSectors:['wash'], expectedSource:MH,    chunkPatterns:['UN15B','UN 15B'], query:'MICS7 menstrual health module: introductory question on whether the respondent has ever had a menstrual period.' },
  { clientRow:'8a', marker:'UN17',  settings:['household'],      enabledSectors:['wash'], expectedSource:MH,    chunkPatterns:['UN17','UN 17'], query:'MICS7 menstrual health module: questions about when the last menstrual period started and how many days it lasted.' },
  { clientRow:'8a', marker:'UN18',  settings:['household'],      enabledSectors:['wash'], expectedSource:MH,    chunkPatterns:['UN18','UN 18'], query:'MICS7 menstrual health module: questions about when the last menstrual period started and how many days it lasted.' },
  { clientRow:'8a', marker:'UN19',  settings:['household'],      enabledSectors:['wash'], expectedSource:MH,    chunkPatterns:['UN19','UN 19'], query:'MICS7 women\'s survey: during your last period, were you able to get relief from menstrual pain when you needed to?' },
  { clientRow:'8a', marker:'UN20',  settings:['household'],      enabledSectors:['wash'], expectedSource:MH,    chunkPatterns:['UN20','UN 20'], query:'MICS7 women\'s survey: if you had a health concern about your period, would you feel at ease asking a nurse, doctor, or community health worker for help?' },
  { clientRow:'8a', marker:'UN21',  settings:['household'],      enabledSectors:['wash'], expectedSource:MH,    chunkPatterns:['UN21','UN 21'], query:'MICS7 women\'s survey: before your periods began, did you already know what menstruation was?' },
  { clientRow:'8a', marker:'XS2',   settings:['school'],         enabledSectors:['wash'], expectedSource:SCH,   chunkPatterns:['XS2','XS 2'], query:'School assessment: standard questions on menstrual hygiene and whether girls have access to private facilities.' },
  { clientRow:'8a', marker:'XS3',   settings:['school'],         enabledSectors:['wash'], expectedSource:SCH,   chunkPatterns:['XS3','XS 3'], query:'School assessment: standard questions on menstrual hygiene and whether girls have access to private facilities.' },
  { clientRow:'8a', marker:'G-S5-item5', settings:['health-facility'], enabledSectors:['wash'], expectedSource:HCF, chunkPatterns:['G S 5','G-S 5','G-S5','G-S 3-6','G S 3-6','menstrual hygiene'], query:'Health care facility assessment: standard questions on menstrual hygiene facilities in toilets, including waste disposal for menstrual materials.' },
  { clientRow:'8a', marker:'JMP-MH-indicators', settings:['household'], enabledSectors:['wash'], expectedSource:MHIND, query:'JMP menstrual health and bathing indicators: definitions and frameworks for monitoring menstrual hygiene at national level.' },
  { clientRow:'9a', marker:'S4',              settings:['household'], enabledSectors:['wash'], expectedSource:HH,    chunkPatterns:['S4.','S4 ','(S4)'], query:'Household survey: standard questions on whether a pit latrine or septic tank has been emptied and where the waste went.' },
  { clientRow:'9a', marker:'S05',             settings:['household'], enabledSectors:['wash'], expectedSource:SMHO,  query:'SMOSS household survey: has the pit or tank ever been emptied, who emptied it, and where were the contents taken.' },
  { clientRow:'9a', marker:'WHO-inspection',  settings:['household'], enabledSectors:['wash'], expectedSource:WHO,   query:'Sanitary inspection checklist for on-site sanitation systems including pit latrines, septic tanks, and faecal sludge disposal.' },
  { clientRow:'9a', marker:'S5',              settings:['household'], enabledSectors:['wash'], expectedSource:HH,    chunkPatterns:['S5.','S5 ','(S5)'], query:'Household survey: standard questions on whether a pit latrine or septic tank has been emptied and where the waste went.' },
  { clientRow:'9a', marker:'IH1',             settings:['household'], enabledSectors:['wash'], expectedSource:SMSI,  chunkPatterns:['IH1','IH 1'], query:'SMOSS household sanitation inspection: inspection form for assessing the condition of on-site sanitation systems including pits and septic tanks.' },
  { clientRow:'9a', marker:'IH2',             settings:['household'], enabledSectors:['wash'], expectedSource:SMSI,  chunkPatterns:['IH2','IH 2'], query:'Sanitation facility inspection: does the containment have a pipe that drains liquid effluent away from the pit or tank?' },
  { clientRow:'9a', marker:'IH3',             settings:['household'], enabledSectors:['wash'], expectedSource:SMSI,  chunkPatterns:['IH3','IH 3'], query:'Sanitation facility inspection: following the outlet pipe — where does the liquid from the containment drain to, such as a soak pit, waterbody, or treatment system?' },
  { clientRow:'9a', marker:'IH4',             settings:['household'], enabledSectors:['wash'], expectedSource:SMSI,  chunkPatterns:['IH4','IH 4'], query:'Sanitation facility inspection: visible signs of waste escaping containment, such as surface overflow, flooding, or structural collapse around the facility?' },
  { clientRow:'9a', marker:'IH5',             settings:['household'], enabledSectors:['wash'], expectedSource:SMSI,  chunkPatterns:['IH5','IH 5'], query:'Sanitation facility inspection: when observation was not possible, what was the reason — no permission, unable to access, or unable to assess the containment?' },
  { clientRow:'9a', marker:'SMOSS-providers', settings:['provider'],  enabledSectors:['wash'], expectedSource:SMSP,  query:'SMOSS survey for service authorities and emptying service providers: questions on service availability, emptying frequency, treatment operations, and disposal sites.' },
  { clientRow:'9a', marker:'SMOSS-indicators',settings:['household'], enabledSectors:['wash'], expectedSource:SMGI,  query:'SMOSS global indicators for monitoring safely managed on-site sanitation at national level.' },
  { clientRow:'10a', marker:'W6',        settings:['household'], enabledSectors:['wash'], expectedSource:HH,   chunkPatterns:['W6.','W6 ','(W6)'], query:'All standard content on drinking water quality testing and household water treatment, in any setting.' },
  { clientRow:'10a', marker:'MICS7-WQ',  settings:['household'], enabledSectors:['wash'], expectedSource:WQ,   query:'All standard content on drinking water quality testing and household water treatment, in any setting.' },
  { clientRow:'10a', marker:'XW12',      settings:['household'], enabledSectors:['wash'], expectedSource:HH,   chunkPatterns:['XW12','XW 12'], query:'All standard content on drinking water quality testing and household water treatment, in any setting.' },
  { clientRow:'10a', marker:'XW13',      settings:['household'], enabledSectors:['wash'], expectedSource:HH,   chunkPatterns:['XW13','XW 13'], query:'All standard content on drinking water quality testing and household water treatment, in any setting.' },
  { clientRow:'10a', marker:'XW14',      settings:['household'], enabledSectors:['wash'], expectedSource:HH,   chunkPatterns:['XW14','XW 14'], query:'All standard content on drinking water quality testing and household water treatment, in any setting.' },
  { clientRow:'10a', marker:'XW6a',      settings:['school'],    enabledSectors:['wash'], expectedSource:SCH,  chunkPatterns:['XW6a','XW 6a'], query:'All standard content on drinking water quality testing and household water treatment, in any setting.' },
  { clientRow:'10a', marker:'XW6b',      settings:['school'],    enabledSectors:['wash'], expectedSource:SCH,  chunkPatterns:['XW6b','XW 6b'], query:'All standard content on drinking water quality testing and household water treatment, in any setting.' },
  { clientRow:'10a', marker:'XW7',       settings:['school'],    enabledSectors:['wash'], expectedSource:SCH,  chunkPatterns:['XW7','XW 7'], query:'All standard content on drinking water quality testing and household water treatment, in any setting.' },
  { clientRow:'10a', marker:'Sphere-2.2',settings:['emergency'], enabledSectors:['wash'], expectedSource:SPH,  chunkPatterns:['2.2','standard 2.2'], query:'Emergency settings: minimum water quality standards at the point of delivery.' },
  { clientRow:'11a', marker:'none',   settings:[], enabledSectors:['wash'], expectedSource:'', query:'Standard questions or checklist for assessing toilets in markets or other public places.' },
  { clientRow:'12a', marker:'2.2',    settings:['emergency'], enabledSectors:['wash'], expectedSource:SPH, chunkPatterns:['2.2','standard 2.2'], query:'Emergency settings: minimum water quality standards at the point of delivery.' },
  { clientRow:'12b', marker:'W6',     settings:['household'], enabledSectors:['wash'], expectedSource:HH,  chunkPatterns:['W6.','W6 ','(W6)'], query:'Field protocol and recording format for testing a water sample for E. coli.' },
  { clientRow:'12b', marker:'MICS7-WQ', settings:['household'], enabledSectors:['wash'], expectedSource:WQ, query:'Field protocol and recording format for testing a water sample for E. coli.' },
  { clientRow:'12c', marker:'none',   settings:[], enabledSectors:['wash'], expectedSource:'', query:'Sanitary inspection form for a water point or tapstand.' },
  { clientRow:'13a', marker:'none',   settings:[], enabledSectors:['wash'], expectedSource:'', query:'Household survey: standard question on the quantity of water a household collects or uses per day.' },
  { clientRow:'13b', marker:'2.1',    settings:['emergency'], enabledSectors:['wash'], expectedSource:SPH, chunkPatterns:['2.1','standard 2.1'], query:'Emergency settings: minimum quantity of water per person per day.' },
  { clientRow:'14a', marker:'JMP-ladders', settings:['household'], enabledSectors:['wash'], expectedSource:LAD, query:'Household: definition of a safely managed sanitation service, and which survey questions it is derived from.' },
  { clientRow:'14b', marker:'S1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S1.','S1 ','(S1)'], query:'Household survey: standard questions on toilet facility type, sharing, emptying, and where emptied contents went.' },
  { clientRow:'14b', marker:'S4', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S4.','S4 ','(S4)'], query:'Household survey: standard questions on toilet facility type, sharing, emptying, and where emptied contents went.' },
  { clientRow:'14b', marker:'S2', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S2.','S2 ','(S2)'], query:'Household survey: standard questions on toilet facility type, sharing, emptying, and where emptied contents went.' },
  { clientRow:'14b', marker:'S5', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S5.','S5 ','(S5)'], query:'Household survey: standard questions on toilet facility type, sharing, emptying, and where emptied contents went.' },
  { clientRow:'14c', marker:'XS5', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['XS5','XS 5'], query:"Household survey: standard question on how a young child's faeces were disposed of." },
  { clientRow:'15a', marker:'none', settings:[], enabledSectors:['wash'], expectedSource:'', query:'Standard questions on whether a water point is functional, and how many days it was out of service.' },
  { clientRow:'16a', marker:'W1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W1.','W1 ','(W1)'], query:'Household survey: standard questions and full answer options for the main source of drinking water, where it is collected, and the round-trip collection time.' },
  { clientRow:'16a', marker:'W3', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W3.','W3 ','(W3)'], query:'Household survey: standard questions and full answer options for the main source of drinking water, where it is collected, and the round-trip collection time.' },
  { clientRow:'16a', marker:'W4', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W4.','W4 ','(W4)'], query:'Household survey: standard questions and full answer options for the main source of drinking water, where it is collected, and the round-trip collection time.' },
  { clientRow:'16b', marker:'JMP-ladders', settings:['household'], enabledSectors:['wash'], expectedSource:LAD, query:'Definitions of improved and unimproved drinking water sources.' },
  { clientRow:'17a', marker:'H1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['H1.','H1 ','(H1)'], query:'Household survey: standard questions for observing the handwashing place, and whether water and soap are present there.' },
  { clientRow:'17a', marker:'H2', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['H2.','H2 ','(H2)'], query:'Household survey: standard questions for observing the handwashing place, and whether water and soap are present there.' },
  { clientRow:'17a', marker:'H3', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['H3.','H3 ','(H3)'], query:'Household survey: standard questions for observing the handwashing place, and whether water and soap are present there.' },
  { clientRow:'18a', marker:'S1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['S1.','S1 ','(S1)'], query:'Household survey: standard question and full answer options for the type of toilet facility, including no facility.' },
  { clientRow:'19a', marker:'W6',   settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['W6.','W6 ','(W6)'], query:'Household survey: standard water quality test questions for drinking water at the source and in the household.' },
  { clientRow:'19a', marker:'XW12', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['XW12','XW 12'], query:'Household survey: standard water quality test questions for drinking water at the source and in the household.' },
  { clientRow:'20a', marker:'M1', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['M1.','M1 ','(M1)'], query:'Household survey, questions for individual women: standard menstrual health questions about the last menstrual period, and guidance on who answers them.' },
  { clientRow:'20a', marker:'M2', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['M2.','M2 ','(M2)'], query:'Household survey, questions for individual women: standard menstrual health questions about the last menstrual period, and guidance on who answers them.' },
  { clientRow:'20a', marker:'M3', settings:['household'], enabledSectors:['wash'], expectedSource:HH, chunkPatterns:['M3.','M3 ','(M3)'], query:'Household survey, questions for individual women: standard menstrual health questions about the last menstrual period, and guidance on who answers them.' },
];

// ── Main ───────────────────────────────────────────────────────────────────
async function main() {
  const bucket = process.env.KOBO_RAG_BUCKET ?? 'kobo-rag-admin';
  const total  = ALL_QUERIES.length;

  console.log(`\n${'═'.repeat(80)}`);
  console.log(`  3-WAY RERANKER EVAL  — ${bucket}`);
  console.log(`  Queries: ${total}  |  With expected source: ${ALL_QUERIES.filter(q => q.expectedSource).length}  |  Nothing expected: ${ALL_QUERIES.filter(q => !q.expectedSource).length}`);
  console.log(`${'═'.repeat(80)}\n`);

  const config            = createConfig(EVAL_CONFIG_OVERRIDES);
  const embeddingProvider = createEmbeddingProvider(config);
  const vectorStore       = new S3VectorStore({ vectorBucketName: bucket, indexName: config.indexName });

  const fnBase   = createRetrievalFunction({ config, embeddingProvider, vectorStore });
  const fnFilter = createRetrievalFunction({ config, embeddingProvider, vectorStore });
  const fnRerank = createRetrievalFunction({ config, embeddingProvider, vectorStore, rerankerModelArn: RERANKER_MODEL_ARN });

  type FullResult = {
    rank: number;
    heading: string;
    text: string;
    source: string;
    score: number;
    isExpected: boolean;
  };

  type Row = {
    n: number; row: string; marker: string; query: string;
    expectedSource: string; expectedPattern: string;
    inBucket: boolean; nothing: boolean;
    r1: number|null; r2: number|null; r3: number|null;
    j1: string; j2: string; j3: string;
    improved_pt: boolean; improved_rr: boolean;
    ptMode: string;
    rrResults: FullResult[];
  };

  const rows: Row[] = [];

  for (let i = 0; i < ALL_QUERIES.length; i++) {
    const q   = ALL_QUERIES[i];
    const inBucket  = !!q.expectedSource;   // all sources are present in kobo-rag-knowledge
    const nothing   = !q.expectedSource;
    const otherSrc  = false;                 // no "not in bucket" case with full 15-doc index

    process.stdout.write(`[${String(i+1).padStart(3,'0')}/${total}] ${q.clientRow}/${q.marker.padEnd(14)} `);

    if (otherSrc) {
      console.log(`– source not in bucket (${q.expectedSource.substring(0,35)}…)`);
      rows.push({ n:i+1, row:q.clientRow, marker:q.marker, inBucket:false, nothing:false,
        query: q.query, expectedSource: q.expectedSource, expectedPattern: q.chunkPatterns?.[0] ?? '',
        r1:null,r2:null,r3:null, j1:'N/A',j2:'N/A',j3:'N/A', improved_pt:false, improved_rr:false,
        ptMode:'n/a', rrResults:[] });
      continue;
    }

    try {
      const { r1, r2, r3, ptMode } = await retrieve3(q, fnBase, fnFilter, fnRerank);

      let rank1: number|null = null, rank2: number|null = null, rank3: number|null = null;
      if (!nothing) {
        rank1 = findRank(r1.results, q.expectedSource, q.chunkPatterns);
        rank2 = findRank(r2.results, q.expectedSource, q.chunkPatterns);
        rank3 = findRank(r3.results, q.expectedSource, q.chunkPatterns);
      }

      const j1 = nothing ? 'N/A' : judgement(rank1);
      const j2 = nothing ? 'N/A' : judgement(rank2);
      const j3 = nothing ? 'N/A' : judgement(rank3);

      const improved_pt = !nothing && rank2 !== null && (rank1 === null || rank2 < rank1);
      const improved_rr = !nothing && rank3 !== null && (rank2 === null || rank3 < rank2);

      const rrResults: FullResult[] = r3.results.map((r, idx) => {
        // isExpected: true only when this chunk's HEADING matches the specific
        // marker pattern — not just any chunk from the same source.
        const patterns = q.chunkPatterns ?? [];
        const headingMatch = patterns.length > 0
          ? headingMatchesAnyPattern(r.heading, patterns)
          : false;
        const isExpected = r.source === q.expectedSource &&
          (patterns.length === 0 || headingMatch);
        return {
          rank:       idx + 1,
          heading:    r.heading.trim(),
          text:       r.text.trim(),
          source:     r.source,
          score:      Math.round(r.score * 10000) / 10000,
          isExpected,
        };
      });

      const change1 = improved_pt ? ' ▲' : '';
      const change2 = improved_rr ? ' ▲' : '';
      const ptTag = ptMode === 'any' ? ' [any]' : '';
      console.log(`Emb:${rankStr(rank1)}  PT:${rankStr(rank2)}${change1}  RR:${rankStr(rank3)}${change2}  → ${j3}${nothing?' (nothing-expected)':''}${ptTag}`);

      rows.push({ n:i+1, row:q.clientRow, marker:q.marker,
        query: q.query, expectedSource: q.expectedSource,
        expectedPattern: q.chunkPatterns?.[0] ?? '',
        inBucket, nothing,
        r1:rank1, r2:rank2, r3:rank3, j1, j2, j3, improved_pt, improved_rr,
        ptMode, rrResults });
    } catch (err) {
      console.log(`ERROR: ${err instanceof Error ? err.message : err}`);
      rows.push({ n:i+1, row:q.clientRow, marker:q.marker,
        query: q.query, expectedSource: q.expectedSource,
        expectedPattern: q.chunkPatterns?.[0] ?? '',
        inBucket, nothing,
        r1:null,r2:null,r3:null, j1:'ERR',j2:'ERR',j3:'ERR',
        improved_pt:false, improved_rr:false,
        ptMode:'err', rrResults:[] });
    }
  }

  // ── Summary Table ──────────────────────────────────────────────────────
  const testableRows = rows.filter(r => r.inBucket);
  const nothingRows  = rows.filter(r => r.nothing);

  console.log(`\n${'═'.repeat(80)}`);
  console.log('  RESULTS TABLE — all queries with expected source (100 queries)');
  console.log(`${'═'.repeat(80)}`);
  console.log(`  ${'Row/Marker'.padEnd(18)} ${'Emb'.padStart(4)} ${'PT'.padStart(4)} ${'RR'.padStart(4)}  ${'Emb'.padEnd(8)} ${'PT'.padEnd(8)} ${'RR'.padEnd(8)} ${'Δ'}`);
  console.log(`  ${'─'.repeat(76)}`);

  for (const r of testableRows) {
    const key = `${r.row}/${r.marker}`.padEnd(18);
    const delta =
      r.improved_pt && r.improved_rr ? 'PT▲ RR▲' :
      r.improved_pt                  ? 'PT▲    ' :
      r.improved_rr                  ? '   RR▲' :
      (r.r3 !== null && r.r2 !== null && r.r3 > r.r2) ? '   RR▼' :
      '       ';
    console.log(`  ${key} ${rankStr(r.r1)} ${rankStr(r.r2)} ${rankStr(r.r3)}  ${r.j1.padEnd(8)} ${r.j2.padEnd(8)} ${r.j3.padEnd(8)} ${delta}`);
  }

  // ── Score summary ──────────────────────────────────────────────────────
  const count = (rs: Row[], j: string, field: 'j1'|'j2'|'j3') =>
    rs.filter(r => r[field] === j).length;

  console.log(`\n${'═'.repeat(80)}`);
  console.log('  SCORE SUMMARY (all 100 testable queries)');
  console.log(`${'═'.repeat(80)}`);
  console.log(`  ${''.padEnd(10)} ${'Embedding'.padEnd(12)} ${'PT Filter'.padEnd(12)} ${'PT + Rerank'.padEnd(12)}`);
  console.log(`  ${'─'.repeat(50)}`);
  for (const j of ['PERFECT','GOOD','FOUND','MISSING']) {
    const n1 = testableRows.filter(r => r.j1 === j).length;
    const n2 = testableRows.filter(r => r.j2 === j).length;
    const n3 = testableRows.filter(r => r.j3 === j).length;
    const pct = (n: number) => `${n} (${Math.round(n/testableRows.length*100)}%)`;
    console.log(`  ${j.padEnd(10)} ${pct(n1).padEnd(12)} ${pct(n2).padEnd(12)} ${pct(n3).padEnd(12)}`);
  }
  const found1 = testableRows.filter(r => r.r1 !== null).length;
  const found2 = testableRows.filter(r => r.r2 !== null).length;
  const found3 = testableRows.filter(r => r.r3 !== null).length;
  const pct = (n: number) => `${n}/${testableRows.length} (${Math.round(n/testableRows.length*100)}%)`;
  console.log(`  ${'─'.repeat(50)}`);
  console.log(`  ${'TOTAL FOUND'.padEnd(10)} ${pct(found1).padEnd(12)} ${pct(found2).padEnd(12)} ${pct(found3).padEnd(12)}`);

  // ── Improvement summary ────────────────────────────────────────────────
  const pt_improved  = testableRows.filter(r => r.improved_pt).length;
  const rr_improved  = testableRows.filter(r => r.improved_rr).length;
  const rr_regressed = testableRows.filter(r => r.r3 !== null && r.r2 !== null && r.r3 > r.r2).length;
  console.log(`\n  PT Filter improved rank vs Embedding : ${pt_improved} queries`);
  console.log(`  Reranker improved rank vs PT Filter  : ${rr_improved} queries`);
  console.log(`  Reranker regressed vs PT Filter      : ${rr_regressed} queries`);

  // ── Nothing-expected ──────────────────────────────────────────────────
  console.log(`  Nothing-expected queries: ${nothingRows.length} (all marked N/A — no analysis applicable)`);
  console.log(`${'═'.repeat(80)}\n`);

  // ── Qualitative verification: PT+Rerank top results per query ────────
  console.log(`${'═'.repeat(80)}`);
  console.log('  QUALITATIVE VERIFICATION — PT+Rerank top results per query');
  console.log(`${'═'.repeat(80)}\n`);

  for (const r of testableRows) {
    const q = ALL_QUERIES[r.n - 1];
    const ptTag = r.ptMode === 'any' ? ' [passageType:any]' : ' [passageType:question]';
    const verdict = r.j3 === 'PERFECT' ? '✓ PERFECT' :
                    r.j3 === 'GOOD'    ? '~ GOOD   ' :
                    r.j3 === 'FOUND'   ? '~ FOUND  ' : '✗ MISSING';
    console.log(`${verdict}  [${r.row}/${r.marker}]${ptTag}`);
    console.log(`  Query   : ${q.query.substring(0, 90)}`);
    console.log(`  Expected: ${q.expectedSource}${q.chunkPatterns ? '  pattern:' + q.chunkPatterns[0] : ''}`);
    if (r.rrResults.length === 0) {
      console.log(`  Results : (none returned)`);
    } else {
      r.rrResults.forEach(res => {
        const tag = res.isExpected ? ' ◀' : '';
        console.log(`  [${res.rank}] ${res.heading.substring(0, 65)}${tag}`);
      });
    }
    console.log('');
  }

  // ── Save full responses to file ────────────────────────────────────────
  const outDir = path.join(__dirname, '..', 'output');
  fs.mkdirSync(outDir, { recursive: true });

  const jsonOut = path.join(outDir, 'reranker-eval-responses.json');
  const payload = testableRows.map(r => ({
    n:              r.n,
    clientRow:      r.row,
    marker:         r.marker,
    query:          r.query,
    expectedSource: r.expectedSource,
    expectedPattern:r.expectedPattern,
    passageTypeMode:r.ptMode,
    verdict:        r.j3,
    rankEmbedding:  r.r1,
    rankPTFilter:   r.r2,
    rankPTRerank:   r.r3,
    ptImproved:     r.improved_pt,
    rrImproved:     r.improved_rr,
    rrResults:      r.rrResults,
  }));
  fs.writeFileSync(jsonOut, JSON.stringify(payload, null, 2));
  console.log(`\n  Full responses saved → ${jsonOut}\n`);

  // ── Judgement scale note ───────────────────────────────────────────────
  console.log('  Judgement scale:');
  console.log('    PERFECT = expected chunk in rank 1–3');
  console.log('    GOOD    = rank 4–7');
  console.log('    FOUND   = rank 8–10');
  console.log('    MISSING = not in top 10');
  console.log('    N/A     = source not in bucket / nothing expected\n');
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
