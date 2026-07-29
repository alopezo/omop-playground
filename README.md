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

To run HADES/CohortMethod (an **optional** manual job, not a long-running service):

```bash
curl -X POST http://localhost:3001/api/hades/prepare-cohorts   # prepares cohorts 9001/9002/9003
# then pick ONE runner:
bash scripts/run_hades_native.sh                                            # native R — fast; setup once (SETUP §11)
docker compose --profile hades run --rm hades Rscript hades/run_cohortmethod.R   # Docker — slow on Apple Silicon (hours)
```

The adjusted result lands in `hades/output/cohortmethod-result.json` (gitignored — regenerated
on every run), and the webapp reads it to display it in Treatment Effect. On Apple Silicon
prefer the native runner (`ohdsi/broadsea-hades` is amd64-only → emulated). See SETUP.md §11.

---

## First run / rebuilding the CDM

Bringing the stack up doesn't load any data by itself. See **[SETUP.md](SETUP.md)** for the
full guide, and **[CLAUDE.md](CLAUDE.md)** for a step-by-step onboarding runbook (also usable by
an AI assistant). Ordered summary — **required** unless marked optional:

```bash
# 1. REQUIRED — start the stack; wait ~2 min for WebAPI to be healthy (Flyway migrations)
docker compose up -d

# 2. REQUIRED — Athena vocabulary (MANUAL: download from https://athena.ohdsi.org/ with an
#    account, choosing SNOMED + ATC + RxNorm + RxNorm Extension + CVX + UCUM), then:
unzip vocabulary_download_*.zip -d /tmp/athena_vocab/
docker cp /tmp/athena_vocab/. omop-db:/tmp/athena_vocab/

# 3. REQUIRED — one-time WebAPI wiring (source + pg_hba trust + permissions): see SETUP.md §4

# 4. REQUIRED — build the base CDM: official DDL + vocabulary + Eunomia + PKs/indices + results
#    (its last steps, Achilles + hierarchy, are the OPTIONAL characterization — see below)
bash scripts/rebuild.sh
#    …or skip the slow characterization (recommended on Apple Silicon):
SKIP_CHARACTERIZATION=1 bash scripts/rebuild.sh
```

**Optional — extra datasets** (each registers itself as a new WebAPI source, shares `vocab`):

```bash
bash scripts/build_brca_source.sh && bash scripts/add_covid_scenario.sh   # 300k synthetic
bash scripts/build_danish_source.sh                                       # 1M, auto-extracts the committed asset
bash scripts/build_danish_source.sh /path/to/dataset.ndjson               # or your own NDJSON
```

The Danish dataset ships as a committed asset (`danish/generated-patients-longitudinal.ndjson.zip`,
~4.7 MB), so its build script auto-extracts it — no separate download needed.

**Optional — characterization for Atlas Data Sources** (descriptive dashboards + treemaps): run
by default inside `scripts/rebuild.sh` (Achilles); not needed for cohorts, concept sets, live
Characterization/Incidence Rates, or HADES. Skip with `SKIP_CHARACTERIZATION=1`.

**Optional — propensity-score example** (celecoxib vs diclofenac on Eunomia): see the HADES
section below.

### HADES / CohortMethod natively (Apple Silicon)

The official `ohdsi/broadsea-hades` image is `linux/amd64`-only, so on Apple Silicon it runs
emulated under Rosetta and FeatureExtraction takes hours. R and the HADES packages run fine
natively on arm64, so `scripts/setup_hades_native.sh` installs them on the host (once) and
`scripts/run_hades_native.sh` runs the same `hades/run_cohortmethod.R` against the container's
Postgres — minutes instead of hours. See [SETUP.md](SETUP.md) §11.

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
└── CLAUDE.md / AGENTS.md       # onboarding runbook + context for AI assistants (kept identical)
```

---

## Notes
- Athena vocabularies **don't go in git** (they're very large) — `vocabularies/` is gitignored.
- The vocabulary is shared across all three datasets; clinical data lives in separate schemas
  (`cdm`, `cdm_hospital`, `cdm_danish`).
- `webapp-api`/`webapp-ui` in Docker expose the same ports (`3001`/`4300`) a host dev server
  would — if you need to run a separate `ng serve` for debugging, use a different port (`4300`
  is already taken by the container).
