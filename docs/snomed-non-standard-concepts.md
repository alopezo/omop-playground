# Non-standard SNOMED concepts: the OMOP import problem

Notes on a real difficulty we hit importing clinical data into OMOP: source records coded with
perfectly valid, active SNOMED CT concepts that OMOP nonetheless flags as **non-standard**, and
therefore cannot be used directly in the CDM's `*_concept_id` fields. This matters for anyone
coding natively in SNOMED today — the modern recommendation — because some of the concepts a
clinician legitimately picks are non-standard in OMOP, and when a finding *is* non-standard it's
roughly a coin flip whether OMOP can even redirect it to a standard one.

All numbers below are from the SNOMED vocabulary loaded in this instance:

> **SNOMED version:** 2025-02-01 SNOMED CT International Edition; 2025-03-01 US Edition;
> 2025-04-09 UK Edition (Athena builds one merged vocabulary from all three editions).

**Scope note.** The right universe for "codes clinicians use to record diagnoses/findings" is the
**Clinical finding hierarchy** (subtypes of `404684003 | Clinical finding`), *not* all of SNOMED.
Across all SNOMED, 15% of concepts are non-standard — but that's dominated by Substance / Drug
classes that are non-standard *by design* (OMOP standardizes drugs on RxNorm). Narrowing to
clinical findings gives the honest picture, and it's the picture below.

Note OMOP's `concept_ancestor` table is **standard-only**, so it can't be used to enumerate
non-standard descendants; the finding counts here come from walking `Is a` relationships (which
non-standard concepts do have), see the appendix.

---

## The index case: `1240581000000104 | SARS-CoV-2 detected`

This is the concept that surfaced the problem while building the hospital dataset (COVID-19
scenario). A source record like:

```json
{ "system": "SNOMED-CT", "code": 1240581000000104, "display": "COVID-19 detected" }
```

In our OMOP vocabulary that concept is:

| field | value |
|---|---|
| concept_id | 37310282 |
| concept_name | SARS-CoV-2 detected |
| vocabulary_id | SNOMED |
| concept_class_id | Clinical Finding |
| **standard_concept** | **NULL (non-standard)** |
| invalid_reason | NULL (valid / active) |
| valid_start_date | 2020-02-04 |

It carries **two** `Has Module` relationships:

- `40642539` — **SNOMED CT core** (International)
- `44812389` — SNOMED CT United Kingdom clinical extension module

The nuance: this SCTID was authored in the UK (its namespace is embedded in the id) but was
**promoted to the International Edition in 2020**. Post-promotion it is published under the
International core module, and in RF2 the International version becomes the authoritative one.
Our data even reflects the promotion — the concept sits in the core module too — yet OMOP still
flags it non-standard.

And it has **no `Maps to`** — the only mapping is `Maps to value → 4126681 | Detected` (the
result value, not the finding) and `Is a → 441840 | Clinical finding` (the useless root). So it
is a genuine dead-end: a valid, active, now-International concept that OMOP can neither accept as
standard nor redirect to one. We had to **manually** substitute a standard concept
(`398447004 | Severe acute respiratory syndrome`, concept_id 320651) — not scalable, and a
judgment call we shouldn't have to make.

### The clean contrast

Two COVID concepts, both valid, both in the International core module, same era — one standard,
one not:

| SCTID | name | module(s) | standard |
|---|---|---|---|
| `840539006` | COVID-19 | core only | **S** |
| `1240581000000104` | SARS-CoV-2 detected | core **+** UK extension | **NULL** |

The natively-International concept is standard; the UK-authored-then-promoted one is not. The
only difference is provenance — and the edition merge didn't honor the promotion when it
computed the `standard_concept` flag.

---

## Why concepts are non-standard in OMOP (the general logic)

OMOP CDM requires **standard** concepts in the `*_concept_id` fields. OMOP's standardization is
editorial, not a property of SNOMED itself:

1. **One standard concept per clinical idea.** OMOP picks a single standard concept and demotes
   redundant / near-synonym concepts to non-standard, ideally giving each a `Maps to` pointing at
   the chosen standard. An ETL is expected to follow that `Maps to` and store the standard id in
   `*_concept_id`, keeping the original in `*_source_concept_id`.
2. **SNOMED is not the standard vocabulary for every domain.** For drugs, OMOP standardizes on
   **RxNorm / RxNorm Extension**, so SNOMED substances, products, and clinical-drug concepts are
   non-standard *by design* (this is why the all-SNOMED non-standard rate is a misleading 15%).
3. **Merge artifacts** like the index case: promoted concepts whose standard flag wasn't
   recomputed as International.

The problem for an importer is any non-standard concept with **no `Maps to`** — a code a
clinician uses today that OMOP will neither accept nor translate. The ETL is then forced to drop
the event (data loss), set `concept_id = 0` (loses meaning), or hand-map it.

---

## The numbers — Clinical finding hierarchy

Subtypes of `404684003 | Clinical finding` (via `Is a`, including non-standard):

| | count | share |
|---|---:|---:|
| Standard | 133,178 | 98.0% |
| **Non-standard** | **2,721** | **2.0%** |
| Total | 135,899 | |

So the non-standard problem for diagnoses/findings is **small in proportion (2%)** — much smaller
than the raw all-SNOMED 15%. But when a finding *is* non-standard, resolution is a coin flip:

| of the 2,721 non-standard findings | count | share |
|---|---:|---:|
| Has `Maps to` (resolvable) | 1,366 | 50.2% |
| **No `Maps to` (dead-end)** | **1,355** | **49.8%** |

That's **1,355 valid, active clinical findings** a source system could use to record a diagnosis,
with no path to any standard concept.

**Where do the non-standard findings come from? Not promotions.**

| module signature | count | share |
|---|---:|---:|
| core only (plain International) | 2,377 | 87.4% |
| extension only (pure UK / US) | 325 | 11.9% |
| **core + extension (promoted, like the index case)** | **19** | **0.7%** |

The bulk (2,377) are **plain International core findings** OMOP down-ranks for its own editorial
reasons. Only 19 are the promotion artifact. The index case is one of those 19 — and one of the
1,355 dead-ends.

### For context: all SNOMED (why we narrowed)

412,033 active concepts; 349,211 standard; **62,822 (15.2%) non-standard**. But the non-standard
set is dominated by drug-domain classes that are non-standard by design (map out to RxNorm):
Substance 15,857 · Pharma/Biol Product 9,717 · Clinical Drug 8,349 · Clinical Drug Form 7,257 —
~41k of the 63k. That's why the all-SNOMED rate overstates the problem for clinical findings.

---

## Two distinct problems (don't conflate them)

1. **Editorial non-standardization (the large one).** Within clinical findings, 2,721 active
   concepts are non-standard and **1,355 are dead-ends** — no `Maps to`, no path to a standard
   concept. Overwhelmingly (2,377) plain International concepts, not extensions. These are valid
   diagnoses a clinician can code today that OMOP can neither accept nor translate.
2. **Promotion merge artifact (the small, fixable one).** 19 non-standard findings (the index
   case among them) were promoted from a national edition to International but kept flagged
   non-standard. The `standard_concept` flag wasn't recomputed to reflect the promotion, even
   though the concept now carries the International core module and the loaded release (2025) is
   years after the promotion (2020).

---

## Open questions for OMOP

- **Promotions:** when a national-extension concept is promoted to International, should the
  Athena SNOMED build recompute its `standard_concept` as International rather than leaving it
  flagged by origin namespace? (Small, tractable; the index case is the poster child.)
- **Dead-ends:** what is the recommended ETL behavior for a *valid, active* SNOMED finding a
  source system used, that is non-standard with no `Maps to`? Drop? `concept_id = 0` +
  `source_concept_id`? A review flag? Today each site improvises. This is ~half of all
  non-standard findings, not an edge case.
- **Native-SNOMED coding:** the standard-concept + `Maps to` model works well when the source
  uses vocabularies OMOP curates as source (ICD-10, local codes). It is weakest exactly for
  primary SNOMED coding — the direction the community is pushing.

---

## Appendix — reproducing the numbers

`concept_ancestor` is standard-only, so the clinical-finding universe is enumerated by walking
`Is a` (which non-standard concepts also carry). Modules: core=40642539, UK ext=44812389,
US NLM=764868.

```sql
-- Clinical finding hierarchy: standard vs non-standard
WITH RECURSIVE tree AS (
  SELECT 441840::bigint AS cid                       -- 441840 = |Clinical finding|
  UNION
  SELECT cr.concept_id_1 FROM vocab.concept_relationship cr
  JOIN tree t ON cr.concept_id_2 = t.cid
  WHERE cr.relationship_id='Is a' AND cr.invalid_reason IS NULL
)
SELECT c.standard_concept, count(*)
FROM tree JOIN vocab.concept c ON c.concept_id=tree.cid
WHERE c.vocabulary_id='SNOMED' AND c.invalid_reason IS NULL
GROUP BY c.standard_concept;

-- non-standard findings: Maps-to coverage + module signature (append to the same CTE)
--   ns   = tree ∩ (standard_concept IS NULL, active)
--   mods = per-concept bool_or over Has Module rows for core / extension module ids
-- (see repo history for the full query used to produce the tables above)

-- the index case
SELECT concept_id, concept_code, concept_name, standard_concept, invalid_reason
FROM vocab.concept WHERE concept_code='1240581000000104';
```
