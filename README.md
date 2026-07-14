# OMOP Playground

A playground for exploring the **OHDSI/OMOP CDM** ecosystem locally with Docker, plus a
custom clinical analytics webapp (**Snolytical**) built on top of that CDM.

It bundles the standard OHDSI stack (PostgreSQL + WebAPI + Atlas + Achilles), three datasets
(one real synthetic dataset — Eunomia — and two custom-generated ones), and an Angular/Node
webapp that replicates and extends IHTSDO's analytics demo (health-data-analytics) directly
on top of CDM SQL, with no terminology server.

---

## What's in here

### 1. Standard OHDSI stack
- **PostgreSQL 15** — `cdm` / `vocab` / `results` schemas (OMOP CDM v5.3) + `ohdsi` (WebAPI).
- **WebAPI** — OHDSI's official REST backend; source of truth for concept sets (shared with
  Atlas).
- **Atlas** — OHDSI's official UI for cohorts, characterization, incidence rates.
- **Achilles** — descriptive characterization of the CDM (feeds the Data Sources reports in
  Atlas).
- **HADES / CohortMethod** — propensity-score matching to estimate treatment effect (a manual
  job via a Docker Compose profile, not an always-on service).

### 2. Datasets
| Dataset | Schema | Patients | Source |
|---|---|---|---|
| Eunomia (GiBleed) | `cdm` | ~2,700 | OHDSI's standard synthetic dataset |
| IHTSDO Hospital Scenario | `cdm_hospital` | 300,000 | Custom-generated (`brca/generate_brca_omop.py` + `brca/generate_covid_omop.py`) — BRCA1 mutation → prevention → breast cancer, plus COVID-19 risk groups (comorbidities → pneumonia → death) on the same population |
| Danish National Statistics (Synthetic) | `cdm_danish` | 1,000,000 | Custom-generated (`danish/generate_danish_omop.py`) — chronic conditions 2000–2020 |

The vocabulary (Athena: SNOMED, ATC, RxNorm, RxNorm Extension, CVX) is **shared** across all
three — it lives in the `vocab` schema and isn't duplicated per dataset.

### 3. Custom webapp — **Snolytical**
A replica (and extension) of IHTSDO's SNOMED analytics demo on top of the OMOP CDM, with no
terminology server: subsumption comes from `vocab.concept_ancestor`, and concept search
matches both `concept.concept_name` **and** `concept_synonym.concept_synonym_name`
(Snowstorm-style, multi-prefix, results ranked by shortest matched text first).

```
webapp/
├── api/   Node + Express + TS + pg          → :3001
└── ui/    Angular 19 (standalone components) → :4300  (proxy /api → :3001)
```

UI modules:
- **Datasets** — per-dataset overview: counts by domain, gender/age distribution (pie chart +
  bars), top-10 codes per domain.
- **Examples** — a catalog of pre-built scenarios (one click sets the dataset + concept sets +
  criteria; creates the concept sets in WebAPI if they don't exist yet).
- **Concept Sets** — search + builder (with descendants, mapped concepts, exclusions), kept in
  sync with WebAPI/Atlas.
- **Cohorts** — selection by inclusion/exclusion criteria (concept set + domain) + demographics
  + top-10 codes among the cohort's patients.
- **Group Comparison** — compares outcomes across groups, with no temporal constraint.
- **Treatment Effect** — like Group Comparison but with temporal semantics: outcomes must occur
  after the index/treatment date. Supports a *new-user active-comparator* design (washout,
  prior observation, risk window) and, for the GiBleed example, shows the actual adjusted
  result from a HADES CohortMethod run.
- **Longitudinal** — incidence/prevalence of tracked events over time, bucketed by
  year/month/day.

---

## Running everything

```bash
docker compose up -d
```

Services and ports:

| Service | URL |
|---|---|
| Snolytical webapp | http://localhost:4300 |
| Atlas | http://localhost:8080/atlas/ |
| WebAPI | http://localhost:8080/WebAPI/info |
| Snolytical API (direct) | http://localhost:3001/api/health |
| PostgreSQL | `localhost:5432` · db `omop` · user/pass `omop`/`omop` |

`webapp-api` and `webapp-ui` run **inside Docker** (each with its own Dockerfile) — no need to
run `npm run start` / `ng serve` by hand. After changing code:

```bash
docker compose build webapp-api webapp-ui && docker compose up -d webapp-api webapp-ui
```

To run HADES/CohortMethod (a manual job, not a long-running service):

```bash
curl -X POST http://localhost:3001/api/hades/prepare-cohorts   # prepares cohorts 9001/9002/9003
docker compose --profile hades run --rm hades Rscript hades/run_cohortmethod.R
```

The adjusted result lands in `hades/output/cohortmethod-result.json` (gitignored — regenerated
on every run), and the webapp reads it to display it in Treatment Effect.

---

## First run / rebuilding the CDM

Bringing the stack up doesn't load any data by itself — you need the Athena vocabulary and to
run the canonical rebuild once. See **[SETUP.md](SETUP.md)** for the full guide (requirements,
registering the source in WebAPI, downloading vocabularies, `scripts/rebuild.sh`, and a table
of documented gotchas). Summary:

```bash
# 1. Athena vocabulary (SNOMED + ATC + RxNorm + RxNorm Extension + CVX) into the container
unzip vocabulary_download_*.zip -d /tmp/athena_vocab/
docker cp /tmp/athena_vocab/. omop-db:/tmp/athena_vocab/

# 2. Canonical rebuild: official DDL + vocabulary + Eunomia + PKs/indices + Achilles + hierarchy
bash scripts/rebuild.sh
```

For the synthetic datasets (BRCA, Danish), see `scripts/build_brca_source.sh` and
`scripts/build_danish_source.sh`.

To load your own clinical data as a new dataset (the import/ETL path — mapping your source
codes to OMOP standard concepts), see **[docs/importing-clinical-data.md](docs/importing-clinical-data.md)**.

Webapp development details (running without Docker, API endpoints) are in
**[webapp/README.md](webapp/README.md)**.

---

## Project structure

```
omop-playground/
├── docker-compose.yml          # full stack: PG + WebAPI + Atlas + proxy + webapp + HADES
├── config/                     # official OMOP CDM DDL, init scripts, search indices
├── scripts/                    # rebuild.sh + synthetic dataset generation
├── eunomia/, achilles/         # Dockerfiles + loaders for the OHDSI stack
├── brca/, danish/              # generators for the two custom synthetic datasets
├── hades/                      # CohortMethod R script + output (gitignored)
├── webapp/
│   ├── api/                    # Node + Express + TS
│   └── ui/                     # Angular 19
├── docs/                       # references (e.g. the OHDSI celecoxib/GI-bleed example)
├── SETUP.md                    # canonical OHDSI stack installation guide
└── CLAUDE.md                   # project context/plan for assistance with Claude Code
```

---

## Notes
- Athena vocabularies **don't go in git** (they're very large) — `vocabularies/` is gitignored.
- The vocabulary is shared across all three datasets; clinical data lives in separate schemas
  (`cdm`, `cdm_hospital`, `cdm_danish`).
- `webapp-api`/`webapp-ui` in Docker expose the same ports (`3001`/`4300`) a host dev server
  would — if you need to run a separate `ng serve` for debugging, use a different port (`4300`
  is already taken by the container).
