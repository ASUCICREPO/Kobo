# Kobo RAG — Baseline Evaluation Findings & Improvement Plan

**Date:** November 2026  
**Evaluated by:** Kobo CIC Team  
**Scope:** Phase 1 retrieval pipeline — WASH knowledge base, 17 documents, 647 vectors

---

## 1. Current Setup

### What Is in Place

The retrieval system is fully operational. Documents have been ingested, embeddings generated, and vectors indexed in Amazon S3 Vectors.

| Component | Detail |
|---|---|
| Vector store | S3 Vectors bucket `kobo-rag-knowledge`, index `kobo-rag-bedrock-titan-1024` |
| Embedding model | Amazon Bedrock Titan Text Embeddings V2 — 1024-dimensional float32 vectors, cosine distance |
| Documents ingested | 17 WASH documents — 15 official question/standards files + WASH sector guide + methodology reference |
| Total vectors | 647 chunks across all 17 documents |
| Chunking | Custom markdown-heading algorithm: min 200 chars, max 2000 chars, 200-char overlap |
| Metadata per vector | `folder`, `sector`, `docType`, `source`, `id`, `heading`, `text` |

### How Retrieval Works

Each query goes through three stages:

1. **Input resolution** — validate query, resolve sector scope, cap result count
2. **Two searches** — system tier search (always, top 10) + sector search (filtered by sector, top N)
3. **Merge** — reserve top-2 system results as a floor (exempt from threshold), apply 0.3 similarity threshold, sort by score descending, cap at maxResults

The system tier (WASH sector guide + methodology reference) always contributes its top 2 results regardless of relevance score. All other results must score ≥ 0.3.

---

## 2. Evaluation Methodology

A 60-row evaluation CSV was built from the client-provided WASH retrieval test set (`wash-retrieval.md`), covering all 20 prompts across the four query types: build, available, measure, review.

Each row tests one required item using two signals:
- **expectedSource** — the document that must be returned
- **marker** — a specific question ID (e.g. `W1`, `G-S1`, `M3`) that must appear as a whole token in the returned chunk's heading or text

4 rows test "nothing" cases — queries where no document in the library is a correct match.

The eval was run with `maxResults=10` to capture results beyond the production default of 6.

---

## 3. Baseline Results

| Metric | Value |
|---|---|
| Real test rows | 56 |
| Matched | **48 / 56 (85%)** |
| Failed | 8 / 56 (14%) |
| Nothing rows (expect no match) | 4 / 4 correct ✅ |

### Rank Distribution of Matches

```
Rank 1:  10 matches  ██████████
Rank 2:  11 matches  ███████████
Rank 3:   4 matches  ████
Rank 4:   8 matches  ████████
Rank 5:   1 match    █
Rank 6:   4 matches  ████
─────────────────────────────── default maxResults=6 cutoff
Rank 7:   7 matches  ███████  ← invisible at default settings
Rank 8:   3 matches  ███      ← invisible at default settings
```

**10 correct matches are invisible at the production default of maxResults=6.** They exist in the index and rank correctly — the system just cuts them off before they're returned.

---

## 4. Findings

### Finding 1 — Setting Confusion Is the Root Cause of Most Problems

**What is happening:** The JMP household, school, and health facility files all contain questions with identical IDs (W1, S1, H1) on the same topics (water source, toilet type, handwashing). Without a `setting` field in the metadata, all three sets compete in the same search. The household files' core questions (W1–W4, S1–S3) are pushed to rank 7 by results from other settings that have similar embeddings.

**Evidence:** For the query *"Household survey: standard questions for the main source of drinking water"*, the top 5 results returned are the **WASH Sector Guide** and the **MICS7 Water Quality Testing Form** — not the JMP household core water questions. The household W1–W4 chunks are found but only at rank 7.

**Impact:** 10 correct matches buried at ranks 7–8, invisible at default maxResults=6.

---

### Finding 2 — Draft Document Contaminating Health Facility Results

**What is happening:** The delivery rooms 2019 draft (`jmp-core-questions-delivery-rooms-2019-draft.md`) is a health facility adjacent document. For health facility queries, the draft is scoring among the top results and displacing the actual health facility questions.

**Evidence:**
- Query *"Health care facility assessment: standard questions on patient toilets"* — the top result is **JMP Core Questions for Delivery Rooms 2019 (draft)**, not the health facility file
- Query *"Health care facility assessment: standard questions on hand hygiene"* — 2 of the top 5 results are from the draft
- Direct consequence: G-S1 and G-H2 are not found in the top 10 because the draft is consuming slots

**Impact:** 3 outright failures (G-S1, G-H2, and indirectly G-S2 pushed to rank 8).

---

### Finding 3 — System Tier Floor Displacing Sector Content

**What is happening:** The system tier floor reserves 2 result slots unconditionally for the WASH sector guide, regardless of how relevant it is to the query. For specific technical queries, these slots are better used for sector documents.

**Evidence:** The WASH sector guide appears in the top 5 for the majority of queries — including very specific ones like *"standard questions on whether a pit latrine has been emptied"* and *"household menstrual health questions"* — where the sector guide adds no useful content.

**Impact:** 2 result slots are consumed by the sector guide on almost every query, reducing effective capacity for the question-level content the formbuilder actually needs.

---

### Finding 4 — Broad "All Topics" Queries Are Too Diluted

**What is happening:** Queries that ask for content across multiple settings or documents (prompts 8a, 9a) return a mix of sources but not the full set required. With maxResults=10 and many relevant documents, no single required item can consistently appear in the top 10.

**Evidence:**
- *"All standard questions on menstrual health, in any setting"* — M1 from JMP household is at rank 1 in the source list but the specific M1 chunk is not within top 10; MICS7 MH UN16 and JMP school XS1 are also not found
- *"All standard content on emptying pits and faecal sludge management"* — SMOSS provider surveys score higher than SMOSS household S01; WHO Sanitary Inspections does not appear at all

**Impact:** 5 failures on broad queries (8a ×3, 9a ×2).

---

### Finding 5 — SMOSS Provider vs Household Ranking Inversion

**What is happening:** For pit emptying and faecal sludge queries, the SMOSS Service Authority and Provider Surveys scores higher than the SMOSS Household Questionnaire. The provider survey describes what service trucks do during emptying — its language closely matches queries about pit emptying even though the household questionnaire is the correct instrument for a household survey context.

**Evidence:** For *"All standard content on emptying pits"*, the top 5 shows SMOSS Provider Surveys twice but SMOSS Household S01 not at all.

**Impact:** 1 failure (9a S01).

---

## 5. The Improvement Plan

### Fix 1 — Add `setting` as a Filterable Metadata Field

**What to do:** Re-ingest all 17 documents with a `setting` field on each chunk:

| File | Setting |
|---|---|
| JMP household, MICS7 household, SMOSS household | `household` |
| JMP school | `school` |
| JMP health facility, delivery rooms draft | `health-facility` |
| Sphere WASH standards | `emergency` |
| SMOSS provider surveys | `provider` |
| JMP service ladders, indicators, WHO inspection, sector guide | `any` |

**How the retrieval query changes:** The formbuilder includes `setting` in the query (e.g. `setting=household`). The S3 Vectors filter becomes `{ folder: 'sector', sector: 'wash', setting: 'household' }`. Household W1–W4 no longer compete against school W1 and health facility G-W1.

**Expected impact:**
- Household W1–W4 rise from rank 7 → top 3
- Household S1–S3 rise from rank 7 → top 3
- School H2 rises from rank 8 → top 5
- SMOSS S4 rises from rank 8 → top 5
- **Projected gain: ~10 additional matches at default maxResults=6**

---

### Fix 2 — Flag the Delivery Rooms Draft

**What to do:** Add an `isDraft: true` metadata field to the delivery rooms 2019 draft. The retrieval query filters out draft documents by default (`isDraft: false`) unless explicitly requested.

**Alternative:** Move the draft to `folder: system` so it only surfaces when no sector results are found, rather than competing directly with production health facility documents.

**Expected impact:** G-S1, G-H2 failures resolved. Health facility queries stop returning draft content.

---

### Fix 3 — Add `programme` Metadata for Programme-Level Filtering

**What to do:** Add `programme` (JMP, MICS7, Sphere, WHO, SMOSS) as a filterable field. The formbuilder can then request `programme=JMP` when it knows the user needs JMP standard questions specifically.

**Expected impact:** Broad queries (8a, 9a) become more precise when the formbuilder knows which programme to search. SMOSS provider surveys can be filtered out when the query is for household instruments.

---

### Fix 4 — Increase Default `maxResults`

**What to do:** Raise `maxResultsDefault` from 6 to 10 in `config.ts`. The evaluation ran at 10 and achieved 85%; at 6 it would be significantly lower. Most of the rank 7–8 matches are correct results that just need the window widened.

**Expected impact:** 10 additional currently-invisible matches become visible immediately, without any re-ingestion.

---

### Fix 5 — Re-evaluate the System Floor Mechanism

**What to do:** Consider making the system floor conditional — only apply the 2-slot guarantee when the sector search returns fewer than `minSystemResults` relevant results, rather than unconditionally. Alternatively, raise the similarity threshold for system results from exempt-from-threshold to a higher bar (e.g. 0.5).

**Expected impact:** Frees up result slots for sector-level question content on specific queries where the sector guide adds no value.

---

## 6. Summary of Expected Improvement

| Issue | Current | After Fix |
|---|---|---|
| Household W1–W4 rank | 7 (invisible at maxResults=6) | 1–3 |
| Household S1–S3 rank | 7 (invisible at maxResults=6) | 1–3 |
| Health facility G-S1 | Not found | Found |
| Health facility G-H2 | Not found | Found |
| Draft contamination in health facility | 3 failures | 0 failures |
| Broad queries (8a, 9a) | 5 failures | 2–3 failures (partial, needs programme filter) |
| Nothing rows | 4/4 correct ✅ | 4/4 correct ✅ |
| **Overall match rate** | **85% (48/56)** | **~96% (54/56)** |

The two remaining gaps after all fixes — broad cross-source queries (8a, 9a) and the SMOSS provider/household ranking inversion — are best addressed in Phase 2 through multi-source retrieval logic or query decomposition at the formbuilder layer, rather than changes to the retrieval pipeline itself.

---

## 7. Recommended Next Steps

1. **Immediate (no re-ingestion):** Raise `maxResultsDefault` to 10 in `config.ts` — frees 10 matches at zero cost
2. **Re-ingestion required:** Add `setting`, `programme`, `topics`, `year`, `isDraft` to all 17 document manifests and re-ingest
3. **Retrieval code update:** Add `setting` and `isDraft` to the `VectorQueryFilter` interface and pass them from the query input
4. **Re-run evaluation:** Use the same 60-row CSV to measure improvement against this baseline
5. **Tune threshold:** After re-ingestion, review the 0.3 similarity threshold — with setting filtering reducing noise, a higher threshold (0.4–0.5) may improve precision further
