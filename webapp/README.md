# Snolytical · OMOP CDM

Réplica de la demo de analítica SNOMED (IHTSDO/health-data-analytics) corriendo sobre
nuestro OMOP CDM, **sin terminology server**: la subsunción sale de `vocab.concept_ancestor`.

## Arquitectura (híbrida)

| Capa | Backend | Notas |
|---|---|---|
| Concept sets (CRUD + resolución) | **WebAPI REST** (`:8080`) | única fuente de verdad, compartida con Atlas (P1+) |
| Cohortes + stats | **SQL directo** al CDM (`:5432`) | conteos, 2×2, riesgo relativo |
| Búsqueda de conceptos | SQL directo a `vocab.concept` | reemplaza Snowstorm |

```
webapp/
├── api/   # Node + Express + TS + pg   → http://localhost:3001
└── ui/    # Angular 19                  → http://localhost:4300  (proxy /api → :3001)
```

## Requisitos
- Node 20+ (probado en 20.19)
- El stack OMOP arriba: `docker compose up -d` (db + webapi + atlas + proxy)

## Cómo correr (dev)

```bash
# 1. API
cd webapp/api
npm install
PORT=3001 npm run start          # http://localhost:3001

# 2. UI (otra terminal)
cd webapp/ui
npm install
npx ng serve --port 4300 --proxy-config proxy.conf.json   # http://localhost:4300
```

Abrir **http://localhost:4300**.

> El proxy `/api` → `:3001` ya está en `proxy.conf.json` y referenciado en `angular.json`,
> así que `ng serve` solo (sin flags) también funciona si el puerto 4200 está libre.

## Cómo correr (Docker demo)

```bash
docker compose up -d db webapi atlas proxy webapp-api webapp-ui
```

- Snolytical webapp: **http://localhost:4300**
- Atlas/WebAPI proxy: **http://localhost:8080**
- API directa: **http://localhost:3001/api/health**

## HADES / CohortMethod (manual job)

Preparar las cohortes persistentes para el ejemplo GiBleed:

```bash
curl -X POST http://localhost:3001/api/hades/prepare-cohorts
```

Esto reemplaza solo los cohort IDs reservados `9001`, `9002`, `9003` en `results.cohort`.

Ejecutar CohortMethod:

```bash
docker compose --profile hades run --rm hades Rscript hades/run_cohortmethod.R
```

El resultado ajustado se imprime en consola y se guarda en `hades/output/cohortmethod-result.json`.

## Estado por fases
- **P0 ✅** — scaffold, conexión a la base, `/api/datasets`, búsqueda de conceptos
- **P1 ✅** — subsunción (`concept_ancestor`) + builder de concept sets vía WebAPI (alineado e interoperable con Atlas)
- **P2 ✅** — cohort select (SQL sobre el CDM): criterios de evento (concept set + dominio, incluir/excluir) + género/edad → conteo + demografía (género, década de edad)
- **P3** — reporte de correlación estadística (exposición → outcome)

> Semántica de cohorte (P2): "persona con ≥1 evento que matchea el concept set resuelto" + demografía − exclusiones. Atlas agrega observation-period / primera-ocurrencia; eso es refinamiento futuro.

## Endpoints API
P0:
- `GET /api/health`
- `GET /api/datasets` → schemas CDM + conteo de personas
- `GET /api/concepts?q=&domain=&vocabulary=&standardOnly=&limit=`
- `GET /api/concepts/:id`

P1 (concept sets — fuente de verdad = WebAPI, compartida con Atlas):
- `GET /api/concepts/:id/descendants` — subsunción vía `concept_ancestor`
- `POST /api/conceptsets/resolve` — resuelve una expresión `{items:[{conceptId,isExcluded,includeDescendants,includeMapped}]}` → concept_ids
- `GET /api/conceptsets` · `GET /api/conceptsets/:id`
- `POST /api/conceptsets` (crear) · `PUT /api/conceptsets/:id` (actualizar ítems)
- `POST /api/hades/prepare-cohorts` — prepara cohorts `9001/9002/9003` para HADES/CohortMethod
