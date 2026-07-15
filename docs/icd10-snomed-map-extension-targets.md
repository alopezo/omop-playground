# ICD-10 → SNOMED map: extension targets

A learning exercise, on reference data, validating the SNOMED targets of an ICD-10 → SNOMED
mapping against a SNOMED CT **International** RF2 release. The mapping is the set of OMOP
ICD-10 → SNOMED "Maps to" relationships exported to `exports/icd10_snomed_map.csv`; its targets
are OMOP standard concepts. Validating them against the plain International release shows which
targets are active there, which are inactive (and whether they have a historical successor), and
which are absent — the last group being national-extension concepts that International doesn't
contain.

Produced by `scripts/validate_map_vs_release.py` (reads the RF2 Concept, Description, and
Association Snapshot files). Data files: `exports/icd10_snomed_map.csv`,
`exports/icd10_snomed_target_issues.csv`.

---

## The breakdown

```
18,741  ICD-10 → SNOMED mappings
 8,765  distinct SNOMED targets
        ├─ 8,653  active in the International release
        └─   112  targets with issues
                  ├─ 74  inactive in International
                  │      ├─ 73  historical replacement found
                  │      └─  1  no successor
                  └─ 38  absent from International  ·  all national-extension concepts
```

| | count |
|---|---:|
| ICD-10 → SNOMED mappings | 18,741 |
| Distinct SNOMED targets | 8,765 |
| — active in International release | 8,653 |
| — inactive in International | 74 |
| &nbsp;&nbsp;&nbsp;&nbsp;· with historical replacement | 73 |
| &nbsp;&nbsp;&nbsp;&nbsp;· no successor | 1 |
| — absent from International (extension) | 38 |

---

## The 38 absent targets are extension concepts — standard in OMOP

The 38 targets absent from the International release are all **national-extension** SNOMED
concepts (by SCTID namespace): 32 UK, 6 US. They are absent from SNOMED International simply
because they live in national editions, not International.

Two facts worth noting together:

- In the OMOP vocabulary loaded here (Athena, merged International + US + UK editions), **all 38
  are present and flagged `standard_concept = 'S'`** (valid, active). That's why they appear as
  targets of standard OMOP ICD-10 → SNOMED mappings in the first place.
- Against a plain **International** RF2 release, those same 38 concepts do not exist.

So an ICD-10 → SNOMED mapping built from OMOP's standard targets carries 38 targets that resolve
inside OMOP but would not resolve for a consumer using International SNOMED only. This is the
mirror image of the finding in `non-standard-concepts-management.md`: there, extension/promoted
concepts were non-standard in OMOP; here, extension concepts are standard in OMOP but absent from
International.

Edition of the 38 (by SCTID namespace):

| Edition | count |
|---|---:|
| UK | 32 |
| US | 6 |

---

## The 38 absent extension targets

Sorted by number of ICD-10 codes mapping to each.

| SNOMED code | Concept | Edition | ICD-10 maps | ICD-10 codes |
|---|---|---|---:|---|
| 434471000124100 | Secondary kyphosis | US | 12 | M40.1;M40.10;M40.11;M40.12;M40.13;M40.14;M40.15;M40.16;M40.17;M40.18;M40.19;M40.2 |
| 987891000000105 | Problem related to lifestyle | UK | 4 | Y98;Z72;Z72.8;Z72.9 |
| 935461000000101 | Disorder of muscle tone of newborn | UK | 3 | P94;P94.8;P94.9 |
| 943121000000104 | Psychoactive substance-induced psychosis | UK | 2 | F19.5;F19.7 |
| 314341000119101 | Neuromuscular scoliosis of cervical spine | US | 2 | M41.41;M41.42 |
| 943041000000105 | HIV disease resulting in haematological and immunological abnormalities | UK | 1 | B23.2 |
| 1090821000000101 | Malignant neoplasm of bone and articular cartilage | UK | 1 | C40.9 |
| 820601000000103 | Refractory anaemia with multilineage dysplasia | UK | 1 | D46.5 |
| 943111000000105 | Acute stimulant intoxication | UK | 1 | F19.0 |
| 1089681000000108 | Mania with psychotic features | UK | 1 | F30.2 |
| 813921000000104 | Spastic hemiplegic cerebral palsy | UK | 1 | G80.2 |
| 509381000000104 | Dysthyroid exophthalmos | UK | 1 | H06.2 |
| 813871000000108 | Severe binocular visual impairment | UK | 1 | H54.1 |
| 813891000000107 | Moderate binocular visual impairment | UK | 1 | H54.2 |
| 815051000000106 | Mild binocular visual impairment | UK | 1 | H54.3 |
| 813881000000105 | Severe monocular visual impairment | UK | 1 | H54.5 |
| 813901000000108 | Moderate monocular visual impairment | UK | 1 | H54.6 |
| 21290001000004104 | Stenosis of middle cerebral artery | UK | 1 | I66.0 |
| 811431000000107 | Biliary acute pancreatitis | UK | 1 | K85.1 |
| 450111000124109 | Somatic dysfunction of chest wall | US | 1 | M99.08 |
| 749781000000109 | Incomplete termination of pregnancy | UK | 1 | O04.3 |
| 944051000000105 | Skull injury due to birth trauma | UK | 1 | P13.1 |
| 935471000000108 | Complication of intrauterine procedure | UK | 1 | P96.5 |
| 823051000000104 | Systemic inflammatory response syndrome of non-infectious origin with organ failure | UK | 1 | R65.3 |
| 935641000000104 | Endocrine function test abnormal | UK | 1 | R94.7 |
| 1047421000000107 | Sudden infant death syndrome with mention of autopsy | UK | 1 | R95.0 |
| 1047441000000100 | Sudden infant death syndrome without mention of autopsy | UK | 1 | R95.9 |
| 822401000000100 | Infection resistant to multiple antibiotics | UK | 1 | U83.7 |
| 1034561000000105 | Infection resistant to multiple antimicrobial drugs | UK | 1 | U84.7 |
| 821431000000102 | Hypodermic needle injury | UK | 1 | W46 |
| 243671000000109 | Injury caused by actions of other person | UK | 1 | W50 |
| 824091000000105 | Attention to sutures | UK | 1 | Z48.0 |
| 15929301000119104 | Problem related to living in residential institution | US | 1 | Z59.3 |
| 288431000119102 | Inadequate parental supervision and control | US | 1 | Z62.0 |
| 620991000124103 | Family member absent | US | 1 | Z63.3 |
| 293161000000103 | Family history of alcohol misuse | UK | 1 | Z81.1 |
| 227331000000107 | Insertion of dental prosthesis | UK | 1 | Z97.2 |
| 762351000000104 | Uses visual aid | UK | 1 | Z97.3 |

---

## The 1 inactive target with no successor

Of the 74 targets inactive in International, 73 carry a historical association (SAME AS,
REPLACED BY, POSSIBLY EQUIVALENT TO, …) pointing at an active concept, so an automated
re-composition is possible. One does not:

| SNOMED code | Concept | Status in International | ICD-10 maps | ICD-10 codes | Historical successor |
|---|---|---|---:|---|---|
| 183930009 | Awaiting admission elsewhere | inactive | 1 | Z75.1 | none |

There is no historical-association target to redirect it to, so re-composition would need a manual
decision. In the OMOP vocabulary loaded here it is still present as `concept_id = 4082087`,
`standard_concept = 'S'`, valid — i.e. OMOP keeps treating it as an active standard target even
though International retired it without a successor.

---

## Points to explore

- Whether OMOP's ICD-10 → SNOMED standard targets should prefer an International concept when the
  chosen standard is a national-extension concept absent from International.
- How a downstream consumer on International-only SNOMED should handle these 38 targets (they
  resolve in OMOP but not in International).
- How to handle `183930009 | Awaiting admission elsewhere` — inactive in International with no
  successor, still standard in OMOP.
- The 73 inactive targets that do have historical replacements (see
  `exports/icd10_snomed_target_issues.csv` for the association type and target of each).
