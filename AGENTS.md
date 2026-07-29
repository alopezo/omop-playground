# OMOP Playground — context & onboarding runbook

> **This file is the guide an AI assistant (Claude Code, Codex, …) should follow to help a
> user go from a fresh `git clone` to a working stack.** It is kept identical to `AGENTS.md`.
> For depth, link out to `README.md`, `SETUP.md`, and `webapp/README.md` — don't duplicate them.

## What this project is (current state, not a plan)

A local playground for the **OHDSI/OMOP CDM v5.3** ecosystem, plus a custom analytics webapp
(**Snolytical**). Everything runs via `docker compose`:

- **Standard OHDSI stack**: PostgreSQL 15 (`cdm` / `vocab` / `results` schemas + `ohdsi` for
  WebAPI), WebAPI, Atlas, and Achilles (descriptive characterization).
- **Three datasets**, sharing one `vocab` schema:
  | Dataset | Schema | Patients | How it's built |
  |---|---|---|---|
  | Eunomia (GiBleed) | `cdm` | ~2,700 | Loaded by `scripts/rebuild.sh` |
  | IHTSDO Hospital Scenario (BRCA + COVID) | `cdm_hospital` | 300,000 | `scripts/build_brca_source.sh` + `scripts/add_covid_scenario.sh` (synthetic, generated in code) |
  | Danish National Statistics | `cdm_danish` | 1,000,000 | `scripts/build_danish_source.sh` (from a committed NDJSON asset) |
- **Snolytical webapp**: Node/Express API (`:3001`) + Angular UI (`:4300`), both in Docker.
- **HADES / CohortMethod**: a manual propensity-score job (not a service).

## How to help a user after a fresh clone

Do the steps in order. **REQUIRED** steps are needed for any working CDM; **OPTIONAL** steps
add datasets or analyses the user may not want. Two things need a human — call them out:
downloading the Athena vocabulary (login + license), and, on Apple Silicon, enabling Rosetta.

### Step 0 — Prerequisites (verify, ask if missing)
- Docker Desktop with Compose v2 (`docker compose version`).
- `python3` on the host (used to render DDL / small scripts).
- Apple Silicon **only if** the user will run the Docker HADES/Achilles path: Docker Desktop →
  Settings → General → "Use Rosetta for x86_64/amd64 emulation" (those images are amd64-only).

### Step 1 — Start the stack · REQUIRED
```bash
docker compose up -d
```
Bringing it up loads **no data**. Wait ~2 min until WebAPI is healthy (Flyway runs migrations
that create the `ohdsi` schema): `docker inspect -f '{{.State.Health.Status}}' omop-webapi`.

### Step 2 — Athena vocabulary · REQUIRED · **ASK THE USER (manual)**
The assistant **cannot** do this — it needs an OHDSI account and license acceptance. Ask the
user to:
1. Download a vocabulary bundle from **https://athena.ohdsi.org/** selecting at least
   **SNOMED, ATC, RxNorm, RxNorm Extension, CVX, UCUM** (RxNorm/RxNorm Extension/CVX are what
   make the Drug treemaps and drug analyses work — don't skip them).
2. Tell you where the `vocabulary_download_*.zip` landed.

Then load the CSVs into the DB container:
```bash
unzip vocabulary_download_*.zip -d /tmp/athena_vocab/
docker cp /tmp/athena_vocab/. omop-db:/tmp/athena_vocab/
```
`rebuild.sh` checks for `omop-db:/tmp/athena_vocab/CONCEPT.csv` and aborts if it's missing.

### Step 3 — One-time WebAPI wiring · REQUIRED
Register the Eunomia source + daimons, add a `trust` rule to `pg_hba.conf` (WebAPI doesn't send
SCRAM credentials), and grant all permissions to the `public` role. **Exact commands: `SETUP.md`
§4.** Skipping this → Atlas shows "no sources" / "you do not have access". Do it once; the extra
datasets reuse the same wiring.

### Step 4 — Build the base CDM (vocab + Eunomia) · REQUIRED
```bash
bash scripts/rebuild.sh
```
Loads the Athena vocabulary, Eunomia clinical data, PKs/indices, and the `results` tables. Its
last steps (Achilles + `concept_hierarchy`) are the OPTIONAL characterization (Step 6) — to skip
them here, run `SKIP_CHARACTERIZATION=1 bash scripts/rebuild.sh` (recommended on Apple Silicon,
where Achilles is slow under emulation). Verify: `docker exec omop-db psql -U omop -d omop -c
"SELECT COUNT(*) FROM cdm.person;"` → 2694.

### Step 5 — Extra datasets · OPTIONAL
Each registers itself as a new WebAPI source (reuses Step 3 wiring, shares `vocab`). Run only
what the user wants:
```bash
bash scripts/build_brca_source.sh && bash scripts/add_covid_scenario.sh   # 300k synthetic
bash scripts/build_danish_source.sh                                       # 1M, auto-extracts the committed asset
```
The Danish NDJSON ships as `danish/generated-patients-longitudinal.ndjson.zip` (~4.7 MB,
committed); the script auto-extracts it, so no separate download is needed. These scripts do
**not** run Achilles, so the extra sources have no Atlas Data Sources dashboards unless you run
characterization on their schemas separately.

### Step 6 — Characterization for Atlas "Data Sources" · OPTIONAL (R/Achilles)
Populates the descriptive dashboards + treemaps in Atlas. **Not needed** for cohorts, concept
sets, live Characterization/Incidence Rates, or HADES. Included by default in `rebuild.sh`
(Step 4) for Eunomia; skip with `SKIP_CHARACTERIZATION=1`. Slow on Apple Silicon (amd64 Achilles
image under Rosetta).

### Step 7 — Propensity-score example (celecoxib vs diclofenac) · OPTIONAL
The classic OHDSI GiBleed comparative-safety study on Eunomia (new users of celecoxib vs
diclofenac → GI-bleed, adjusted HR via PS matching + Cox).
```bash
curl -X POST http://localhost:3001/api/hades/prepare-cohorts   # populate cohorts 9001/9002/9003 from real Eunomia data
# then run CohortMethod — pick ONE:
bash scripts/run_hades_native.sh                                # native R (fast; needs scripts/setup_hades_native.sh once) — see SETUP §11
docker compose --profile hades run --rm hades Rscript hades/run_cohortmethod.R   # Docker (slow on Apple Silicon: hours)
```
Result → `hades/output/cohortmethod-result.json`, shown in the webapp's Treatment Effect view.
On Apple Silicon prefer the native path (`scripts/setup_hades_native.sh` compiles the HADES
packages once; the run is ~1.5 min vs ~2 h emulated). `hades/run_cohortmethod.R` is
version-aware (works with both the old Docker CohortMethod and native 6.x).

## Ports & credentials
| Service | URL |
|---|---|
| Snolytical webapp | http://localhost:4300 |
| Atlas | http://localhost:8080/atlas/ |
| WebAPI | http://localhost:8080/WebAPI/info |
| Snolytical API | http://localhost:3001/api/health |
| PostgreSQL | `localhost:5432` · db `omop` · user/pass `omop`/`omop` |

## Repo map
```
docker-compose.yml   full stack (PG + WebAPI + Atlas + proxy + webapp + hades profile)
config/              official OMOP CDM 5.3 DDL, init SQL, vocab views, search indices
scripts/             rebuild.sh + build_{brca,danish}_source.sh + add_covid_scenario.sh
                     + setup_hades_native.sh + run_hades_native.sh
eunomia/ achilles/   Dockerfiles + loaders for the OHDSI stack
brca/ danish/        synthetic dataset generators (danish also holds the committed .ndjson.zip)
hades/               run_cohortmethod.R (version-aware) + install_hades.R + output/
webapp/api  webapp/ui   Snolytical (Node/Express, Angular)
docs/                references (celecoxib/GI-bleed, importing clinical data, SNOMED notes)
README.md SETUP.md   overview / canonical install guide (SETUP §4 wiring, §8 treemaps, §11 native HADES)
```

## Key facts & gotchas
- **Vocabulary is shared** across the three datasets (one `vocab` schema); clinical data is per
  schema (`cdm`, `cdm_hospital`, `cdm_danish`). Athena downloads are **not** in git (too large).
- Datasets are **additive** — building BRCA/Danish never touches Eunomia. `rebuild.sh` recreates
  only `cdm`/`vocab`/`results` (never `ohdsi`).
- Source clinical codes are SNOMED (native SCTIDs); loaders resolve them to **standard** OMOP
  concepts via `Maps to` — see `danish/generate_danish_omop.py` and
  `docs/importing-clinical-data.md`.
- Atlas caches Data Sources reports in `ohdsi.achilles_cache` (in the DB) — `rebuild.sh` clears
  it. If Atlas shows stale data after a rebuild, that's why.
- More gotchas (SCRAM/`pg_hba`, treemap/MedDRA, Rosetta) are tabulated in `SETUP.md` §9.
