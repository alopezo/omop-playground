# Non-standard concepts management

A learning exercise, on synthetic/test data, exploring how OMOP handles SNOMED CT concepts that
are valid and active in SNOMED but marked **non-standard** in the OMOP vocabulary. When a source
system codes natively in SNOMED, some of the concepts a clinician picks are non-standard in OMOP,
so they can't go directly into the CDM's `*_concept_id` fields — the ETL has to resolve them to a
standard concept first. These notes look at how often that happens for clinical findings and how
those concepts are handled.

All numbers below are from the SNOMED vocabulary loaded in this instance:

> **SNOMED version:** 2025-02-01 SNOMED CT International Edition; 2025-03-01 US Edition;
> 2025-04-09 UK Edition (Athena builds one merged vocabulary from all three editions).

**Scope note.** The relevant universe for "codes clinicians use to record diagnoses/findings" is
the **Clinical finding hierarchy** (subtypes of `404684003 | Clinical finding`), not all of
SNOMED. Across all SNOMED, 15% of concepts are non-standard, but that figure is dominated by
Substance / Drug classes that are non-standard by design (OMOP standardizes drugs on RxNorm).
Narrowing to clinical findings gives the representative picture used below.

Note OMOP's `concept_ancestor` table is **standard-only**, so it can't enumerate non-standard
descendants; the finding counts here come from walking `Is a` relationships (which non-standard
concepts also carry) — see the appendix.

---

## Worked example: `1240581000000104 | SARS-CoV-2 detected`

This is the concept that surfaced the topic while building the hospital dataset (COVID-19
scenario). A source record like:

```json
{ "system": "SNOMED-CT", "code": 1240581000000104, "display": "COVID-19 detected" }
```

In the OMOP vocabulary that concept is:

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

- `40642539` — SNOMED CT core (International)
- `44812389` — SNOMED CT United Kingdom clinical extension module

The detail worth noting: this SCTID was authored in the UK (its namespace is embedded in the id)
and was later **promoted to the International Edition in 2020**. Post-promotion it is published
under the International core module, and in RF2 the International version is the authoritative one.
The vocabulary reflects the promotion — the concept sits in the core module too — and it is still
flagged non-standard.

It has no `Maps to` — the only mappings are `Maps to value → 4126681 | Detected` (the result
value, not the finding) and `Is a → 441840 | Clinical finding` (the hierarchy root). So there is
no automated route to a standard concept, and for this exercise we substituted a standard concept
by hand (`398447004 | Severe acute respiratory syndrome`, concept_id 320651).

### Contrast

Two COVID concepts, both valid, both in the International core module, same era — one standard,
one not:

| SCTID | name | module(s) | standard |
|---|---|---|---|
| `840539006` | COVID-19 | core only | **S** |
| `1240581000000104` | SARS-CoV-2 detected | core **+** UK extension | **NULL** |

The natively-International concept is standard; the UK-authored-then-promoted one is not. The
difference is provenance, and the standard flag was not recomputed to reflect the promotion.

---

## How OMOP assigns the standard flag

OMOP CDM uses **standard** concepts in the `*_concept_id` fields. The standard designation is an
OMOP editorial decision, not a property of SNOMED itself:

1. **One standard concept per clinical idea.** OMOP designates a single standard concept and marks
   redundant / near-synonym concepts non-standard, generally giving each a `Maps to` toward the
   chosen standard. An ETL follows that `Maps to` and stores the standard id in `*_concept_id`,
   keeping the original in `*_source_concept_id`.
2. **SNOMED is not the standard vocabulary for every domain.** For drugs, OMOP standardizes on
   RxNorm / RxNorm Extension, so SNOMED substances, products, and clinical-drug concepts are
   non-standard by design (this is why the all-SNOMED non-standard rate reads as 15%).
3. **Edition merge.** A promoted concept can retain a non-standard flag if it isn't recomputed as
   International after promotion, as in the worked example.

When a non-standard concept has no `Maps to`, there is no automated target, and the ETL handles it
explicitly (skip and record, map to `concept_id = 0` while keeping `source_concept_id`, or map by
hand).

---

## Clinical finding hierarchy — the numbers

Subtypes of `404684003 | Clinical finding` (via `Is a`, including non-standard):

| | count | share |
|---|---:|---:|
| Standard | 133,178 | 98.0% |
| Non-standard | 2,721 | 2.0% |
| Total | 135,899 | |

So within diagnoses/findings, non-standard concepts are a small proportion (2%), well below the
all-SNOMED 15%. Of those non-standard findings, about half have a mapping and about half do not:

| of the 2,721 non-standard findings | count | share |
|---|---:|---:|
| Has `Maps to` (resolvable) | 1,366 | 50.2% |
| No `Maps to` | 1,355 | 49.8% |

**Origin of the non-standard findings:**

| module signature | count | share |
|---|---:|---:|
| core only (plain International) | 2,377 | 87.4% |
| extension only (pure UK / US) | 325 | 11.9% |
| core + extension (promoted, like the worked example) | 19 | 0.7% |

Most (2,377) are plain International core findings marked non-standard through OMOP's editorial
process; 19 are promoted concepts. The worked example is one of those 19, and one of the 1,355
without a `Maps to`.

### For context: all SNOMED (why we narrowed)

412,033 active concepts; 349,211 standard; 62,822 (15.2%) non-standard. The non-standard set is
dominated by drug-domain classes that are non-standard by design (mapping out to RxNorm):
Substance 15,857 · Pharma/Biol Product 9,717 · Clinical Drug 8,349 · Clinical Drug Form 7,257 —
about 41k of the 63k. That is why the all-SNOMED rate is not representative of clinical findings.

---

## Two distinct cases

1. **Editorial non-standardization.** Within clinical findings, 2,721 active concepts are
   non-standard and 1,355 have no `Maps to`. These are mostly (2,377) plain International concepts.
2. **Edition merge.** 19 non-standard findings (the worked example among them) were promoted from
   a national edition to International but retain a non-standard flag; the loaded release (2025) is
   later than the promotion (2020), so it's not a version cutoff.

---

## Points to explore

- Whether the Athena SNOMED build recomputes `standard_concept` as International when a
  national-extension concept is promoted.
- Recommended ETL handling for a valid, active SNOMED finding that is non-standard with no
  `Maps to` (skip / `concept_id = 0` + `source_concept_id` / review flag).
- How the standard-concept + `Maps to` model behaves for primary SNOMED coding versus source
  vocabularies OMOP curates (ICD-10, local codes).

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

-- the worked example
SELECT concept_id, concept_code, concept_name, standard_concept, invalid_reason
FROM vocab.concept WHERE concept_code='1240581000000104';
```
