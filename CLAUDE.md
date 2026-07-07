# OMOP Playground — Exploration Plan

## Goal
Explore the OHDSI/OMOP ecosystem locally with Docker: bring up Atlas, load test
data (Eunomia), and then connect custom simulated data for analysis.

## Tech stack
- **PostgreSQL** — database with OMOP CDM v5.4 schema
- **WebAPI** (OHDSI) — REST backend consumed by Atlas
- **Atlas** (OHDSI) — web UI for cohort definition and analysis
- **Eunomia** — OHDSI's standard synthetic dataset (~2,700 patients)

---

## Plan phases

### Phase 1 — OMOP base with test data ✅ in progress
- [x] Create docker-compose with PostgreSQL + WebAPI + Atlas
- [ ] Download and load the minimum vocabularies (Athena)
- [ ] Load the Eunomia dataset into the CDM
- [ ] Verify that Atlas sees the data

### Phase 2 — Explore Atlas
- [ ] Define cohorts with Eunomia data
- [ ] Try Characterization and Incidence Rates
- [ ] Understand the Atlas → WebAPI → CDM flow

### Phase 3 — Custom simulated data
- [ ] Adapt existing algorithms to generate patients in OMOP CDM format
- [ ] Insert into PostgreSQL (separate schema or new CDM)
- [ ] Register the new source in WebAPI and see it in Atlas

### Phase 4 — Advanced analysis with HADES
- [ ] Connect OHDSI's R packages (HADES) to the CDM
- [ ] Run Feature Extraction, CohortMethod
- [ ] Characterization of simulated cohorts

---

## Project structure

```
omop-playground/
├── CLAUDE.md                  # this file — plan and context
├── docker-compose.yml         # full stack: PG + WebAPI + Atlas
├── config/
│   ├── webapi-datasource.env  # WebAPI configuration
│   └── cdm-init/             # CDM initialization SQL scripts
├── vocabularies/              # vocabularies downloaded from Athena (gitignored)
├── eunomia/                   # Eunomia data loading scripts
└── synthetic-data/            # custom simulated data generation (Phase 3)
```

---

## Operational notes
- Atlas port: http://localhost:8080/atlas
- WebAPI port: http://localhost:8080/WebAPI
- PostgreSQL: localhost:5432, db=omop, user=omop, pass=omop
- Vocabularies do NOT go in git (they're very large)
- Eunomia already includes a subset of vocabularies sufficient for basic tests
