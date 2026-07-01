# OMOP Playground — Plan de Exploración

## Objetivo
Explorar el ecosistema OHDSI/OMOP localmente con Docker:
levantar Atlas, cargar datos de prueba (Eunomia), y luego
conectar datos simulados propios para análisis.

## Stack tecnológico
- **PostgreSQL** — base de datos con schema OMOP CDM v5.4
- **WebAPI** (OHDSI) — backend REST que Atlas consume
- **Atlas** (OHDSI) — interfaz web para definición de cohortes y análisis
- **Eunomia** — dataset sintético estándar OHDSI (~2,700 pacientes)

---

## Fases del plan

### Fase 1 — Base OMOP con datos de prueba ✅ en progreso
- [x] Crear docker-compose con PostgreSQL + WebAPI + Atlas
- [ ] Bajar y cargar vocabularios mínimos (Athena)
- [ ] Cargar dataset Eunomia en el CDM
- [ ] Verificar que Atlas ve los datos

### Fase 2 — Explorar Atlas
- [ ] Definir cohortes con datos Eunomia
- [ ] Probar Characterization e Incidence Rates
- [ ] Entender el flujo Atlas → WebAPI → CDM

### Fase 3 — Datos simulados propios
- [ ] Adaptar algoritmos existentes para generar pacientes en formato OMOP CDM
- [ ] Insertar en PostgreSQL (schema separado o nuevo CDM)
- [ ] Registrar nueva fuente en WebAPI y verla en Atlas

### Fase 4 — Análisis avanzados con HADES
- [ ] Conectar paquetes R de OHDSI (HADES) al CDM
- [ ] Ejecutar Feature Extraction, CohortMethod
- [ ] Caracterización de cohortes simuladas

---

## Estructura del proyecto

```
omop-playground/
├── CLAUDE.md                  # este archivo — plan y contexto
├── docker-compose.yml         # stack completo: PG + WebAPI + Atlas
├── config/
│   ├── webapi-datasource.env  # configuración de WebAPI
│   └── cdm-init/             # scripts SQL de inicialización del CDM
├── vocabularies/              # vocabularios descargados de Athena (gitignored)
├── eunomia/                   # scripts de carga de datos Eunomia
└── synthetic-data/            # generación de datos simulados propios (Fase 3)
```

---

## Notas operativas
- Puerto Atlas: http://localhost:8080/atlas
- Puerto WebAPI: http://localhost:8080/WebAPI
- PostgreSQL: localhost:5432, db=omop, user=omop, pass=omop
- Los vocabularios NO van en git (son muy grandes)
- Eunomia ya incluye un subconjunto de vocabularios suficiente para pruebas básicas
