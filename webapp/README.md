# Snolytical · OMOP CDM

A replica of the SNOMED analytics demo (IHTSDO/health-data-analytics) running on our OMOP
CDM, **with no terminology server**: subsumption comes from `vocab.concept_ancestor`.

## Architecture (hybrid)

| Layer | Backend | Notes |
|---|---|---|
| Concept sets (CRUD + resolution) | **WebAPI REST** (`:8080`) | single source of truth, shared with Atlas (P1+) |
| Cohorts + stats | **Direct SQL** to the CDM (`:5432`) | counts, 2×2, relative risk |
| Concept search | Direct SQL to `vocab.concept` | replaces Snowstorm |

```
webapp/
├── api/   Node + Express + TS + pg   → http://localhost:3001
└── ui/    Angular 19                  → http://localhost:4300  (proxy /api → :3001)
```

## Requirements
- Node 20+ (tested on 20.19)
- The OMOP stack up: `docker compose up -d` (db + webapi + atlas + proxy)

## How to run (dev)

```bash
# 1. API
cd webapp/api
npm install
PORT=3001 npm run start          # http://localhost:3001

# 2. UI (another terminal)
cd webapp/ui
npm install
npx ng serve --port 4300 --proxy-config proxy.conf.json   # http://localhost:4300
```

Open **http://localhost:4300**.

> The `/api` → `:3001` proxy is already set in `proxy.conf.json` and referenced from
> `angular.json`, so plain `ng serve` (no flags) also works as long as port 4200 is free.

## How to run (Docker demo)

```bash
docker compose up -d db webapi atlas proxy webapp-api webapp-ui
```

- Snolytical webapp: **http://localhost:4300**
- Atlas/WebAPI proxy: **http://localhost:8080**
- Direct API: **http://localhost:3001/api/health**

## HADES / CohortMethod (manual job)

Prepare the persistent cohorts for the GiBleed example:

```bash
curl -X POST http://localhost:3001/api/hades/prepare-cohorts
```

This only replaces the reserved cohort IDs `9001`, `9002`, `9003` in `results.cohort`.

Run CohortMethod:

```bash
docker compose --profile hades run --rm hades Rscript hades/run_cohortmethod.R
```

The adjusted result is printed to the console and saved to
`hades/output/cohortmethod-result.json`.

## Status by phase
- **P0 ✅** — scaffold, DB connection, `/api/datasets`, concept search
- **P1 ✅** — subsumption (`concept_ancestor`) + concept set builder via WebAPI (aligned and interoperable with Atlas)
- **P2 ✅** — cohort select (SQL over the CDM): event criteria (concept set + domain, include/exclude) + gender/age → count + demographics (gender, age decade)
- **P3** — statistical correlation report (exposure → outcome)

> Cohort semantics (P2): "person with ≥1 event matching the resolved concept set" + demographics − exclusions. Atlas also factors in observation period / first-occurrence; that's a future refinement.

## API endpoints
P0:
- `GET /api/health`
- `GET /api/datasets` → CDM schemas + person count
- `GET /api/concepts?q=&domain=&vocabulary=&standardOnly=&limit=`
- `GET /api/concepts/:id`

P1 (concept sets — source of truth = WebAPI, shared with Atlas):
- `GET /api/concepts/:id/descendants` — subsumption via `concept_ancestor`
- `POST /api/conceptsets/resolve` — resolves an expression `{items:[{conceptId,isExcluded,includeDescendants,includeMapped}]}` → concept_ids
- `GET /api/conceptsets` · `GET /api/conceptsets/:id`
- `POST /api/conceptsets` (create) · `PUT /api/conceptsets/:id` (update items)
- `POST /api/hades/prepare-cohorts` — prepares cohorts `9001/9002/9003` for HADES/CohortMethod
