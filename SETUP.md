# OMOP Playground — Guía de instalación

Stack: PostgreSQL 15 + OHDSI WebAPI 2.15 + Atlas + datos Eunomia (GiBleed, ~2700 pacientes
sintéticos) + vocabulario Athena (SNOMED/ATC) + Achilles.

Este setup sigue el **camino canónico de OHDSI**: las tablas del CDM se crean con el DDL
oficial (`OHDSI/CommonDataModel`) y las del schema `results` con el DDL que genera el propio
WebAPI. No se infieren tipos ni se parchean tablas a mano.

**Requisitos:**
- Docker Desktop con Docker Compose v2.
- Mac M-chip: habilitar Rosetta (Settings → General → "Use Rosetta for x86_64/amd64
  emulation"). Lo necesita la imagen de Achilles (`ohdsi/broadsea-hades`, solo amd64).
- `python3` en el host (para renderizar el DDL).

---

## 1. Estructura del proyecto

```
omop-playground/
├── docker-compose.yml
├── config/
│   ├── nginx.conf
│   ├── build_concept_hierarchy.sql      # jerarquía de treemaps (workaround SNOMED)
│   ├── cdm_vocab_views.sql               # vistas vocab en cdm (para FeatureExtraction)
│   ├── cdm-init/
│   │   └── 01_schemas.sql                # crea schemas cdm/vocab/results/ohdsi
│   └── ddl/
│       ├── render_ddl.py                 # renderiza el DDL oficial a schemas cdm/vocab
│       ├── cdm/                           # DDL oficial OMOP CDM 5.3 (descargado)
│       ├── omop_cdm_5.3_tables.sql        # (generado) tablas
│       ├── omop_cdm_5.3_pks.sql           # (generado) primary keys
│       ├── omop_cdm_5.3_indices.sql       # (generado) índices
│       └── results/
│           └── webapi_results.sql         # DDL de results generado por WebAPI
├── eunomia/
│   ├── Dockerfile
│   └── load_eunomia.py                    # carga solo datos clínicos (append)
├── achilles/
│   ├── Dockerfile
│   └── run_achilles.R
└── scripts/
    └── rebuild.sh                         # rebuild canónico end-to-end
```

---

## 2. Archivos de configuración

### `config/cdm-init/01_schemas.sql`
Se ejecuta automáticamente al iniciar PostgreSQL por primera vez.
```sql
CREATE SCHEMA IF NOT EXISTS cdm;
CREATE SCHEMA IF NOT EXISTS vocab;
CREATE SCHEMA IF NOT EXISTS results;
CREATE SCHEMA IF NOT EXISTS ohdsi;
```
> El schema debe llamarse `ohdsi` (no `webapi`) — es el que espera la migración de WebAPI.

### `config/nginx.conf`
Proxy reverso que unifica Atlas y WebAPI en el mismo origen (evita CORS).
```nginx
server {
    listen 80;
    location / { proxy_pass http://atlas:8080/; proxy_set_header Host $host; }
    location /WebAPI/ {
        proxy_pass http://webapi:8080/WebAPI/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

### `docker-compose.yml`
Servicios: `db` (postgres:15), `webapi` (ohdsi/webapi, schema `ohdsi`,
`SECURITY_PROVIDER=DisabledSecurity`), `atlas` (ohdsi/atlas), `proxy` (nginx en `:8080`).
Ver el archivo para el detalle completo de variables de entorno.

---

## 3. Levantar el stack

```bash
docker compose up -d
```
WebAPI tarda ~2 min (Flyway corre migraciones). Verificar: `curl http://localhost:8080/WebAPI/info`

---

## 4. Registrar la fuente y configurar acceso (una sola vez)

```bash
# Fuente Eunomia + daimons (cdm / vocab / results)
docker exec omop-db psql -U omop -d omop -c "
INSERT INTO ohdsi.source (source_id, source_name, source_key, source_connection, source_dialect, is_cache_enabled, username, password)
VALUES (1, 'Eunomia', 'EUNOMIA', 'jdbc:postgresql://db:5432/omop', 'postgresql', false, 'omop', 'omop');
INSERT INTO ohdsi.source_daimon (source_daimon_id, source_id, daimon_type, table_qualifier, priority)
VALUES (1, 1, 0, 'cdm', 1), (2, 1, 1, 'vocab', 1), (3, 1, 2, 'results', 1);"

# WebAPI no pasa credenciales SCRAM: trust desde la red Docker
docker exec omop-db bash -c "
sed -i 's/host all all all scram-sha-256/host all all 172.16.0.0\/12 trust\nhost all all all scram-sha-256/' \
  /var/lib/postgresql/data/pg_hba.conf"
docker exec omop-db psql -U omop -d omop -c "SELECT pg_reload_conf();"

# Todos los permisos al rol public (desarrollo local sin auth)
docker exec omop-db psql -U omop -d omop -c "
INSERT INTO ohdsi.sec_role_permission (role_id, permission_id)
SELECT 1, id FROM ohdsi.sec_permission
WHERE id NOT IN (SELECT permission_id FROM ohdsi.sec_role_permission WHERE role_id = 1);"
```

---

## 5. Vocabulario Athena (prerequisito del rebuild)

Descargar de https://athena.ohdsi.org/ (mínimo SNOMED + ATC; para los treemaps de **drug**
hace falta además **RxNorm + CVX**, ver nota en §8). Extraer el ZIP y copiarlo al contenedor:

```bash
unzip vocabulary_download_*.zip -d /tmp/athena_vocab/
docker cp /tmp/athena_vocab/. omop-db:/tmp/athena_vocab/
```

---

## 6. Rebuild canónico (un comando)

Con el stack arriba, la fuente registrada y los CSVs de Athena en el contenedor:

```bash
bash scripts/rebuild.sh
```

Hace, en orden:
1. Recrea schemas `cdm`/`vocab`/`results` (no toca `ohdsi`).
2. **DDL oficial OMOP CDM 5.3** → tablas con tipos correctos (`config/ddl/omop_cdm_5.3_tables.sql`).
3. Vocabulario Athena vía `COPY` (paralelo).
4. Datos clínicos de Eunomia (append en las tablas ya tipadas).
5. Primary keys (**best-effort**) + índices.
6. Tablas de `results` con el **DDL que genera WebAPI** (`config/ddl/results/webapi_results.sql`).
7. Achilles (194 análisis) + sync a `heracles_results`.
8. `concept_hierarchy` (jerarquía SNOMED, §8).
9. Limpia el caché de WebAPI (`ohdsi.achilles_cache`) y refresca la fuente.

> Para regenerar el DDL del CDM desde el oficial: `python3 config/ddl/render_ddl.py`
> (el renderer rutea las 10 tablas de vocabulario al schema `vocab` y el resto a `cdm`).

---

## 7. Verificar

```bash
docker exec omop-db psql -U omop -d omop -c "SELECT COUNT(*) FROM cdm.person;"   # → 2694

# Reports de Data Sources (computados en vivo desde achilles_results + concept_hierarchy)
curl -s "http://localhost:8080/WebAPI/cdmresults/EUNOMIA/condition" | head -c 200
# → conceptPath con jerarquía: "Disorder of body system||...||Viral sinusitis"
```
Atlas: **http://localhost:8080/atlas/** → Data Sources → Eunomia.

---

## 8. Jerarquía de los treemaps (Condition, Procedure, Drug, ...)

El treemap estándar de Atlas/WebAPI espera la tabla `results.concept_hierarchy` (columnas
`concept_id, concept_name, treemap, concept_hierarchy_type, level1..4_concept_name`). El
`init_concept_hierarchy.sql` oficial la puebla con **MedDRA** (SOC→HLGT→HLT→PT), que es de
licencia restringida y no viene en una descarga libre de Athena.

Como alternativa, `config/build_concept_hierarchy.sql` la reconstruye navegando el árbol
`is-a` de **SNOMED** (vía `concept_ancestor`), dando niveles intermedios reales:
`Condition → Disorder of body system → Sinusitis → Viral sinusitis`. WebAPI arma el path de
más amplio (`level4`) a más específico (`concept_name`); el script llena los niveles en ese
orden y usa el dominio capitalizado como valor de `treemap` (`'Condition'`, `'Procedure'`...).

Cobertura por dominio:
- **Condition, Procedure**: jerarquía SNOMED completa ✅
- **Measurement, Observation**: parcial (pocos conceptos o ya altos en el árbol)
- **Drug, Device**: requieren sus vocabularios (**RxNorm/RxNorm Extension/CVX/NDC**), que no
  están en una descarga SNOMED+ATC. Sin ellos los conceptos de droga de Eunomia no resuelven
  y el treemap de Drug queda vacío. Solución: re-descargar de Athena incluyendo esos
  vocabularios y volver a correr el rebuild.

---

## 9. Gotchas documentados

| Problema | Causa | Solución |
|----------|-------|----------|
| WebAPI falla con `schema "ohdsi" does not exist` | Script SQL usaba `webapi` | Crear schema `ohdsi` en `01_schemas.sql` |
| Atlas muestra página default de nginx | nginx sirve Atlas en `/atlas/` | Abrir `http://localhost:8080/atlas/` |
| Atlas: "Unable to connect to WebAPI" | CORS | Proxy nginx que unifica ambos en `:8080` |
| Atlas: "no sources defined" | Fuente no registrada | Insertar fuente + refresh (§4) |
| WebAPI: "no password was provided" | PostgreSQL exige SCRAM, WebAPI no lo pasa | Regla `trust` en `pg_hba.conf` (§4) |
| Atlas Search: "You do not have access" | Rol `public` con permisos mínimos | Insertar todos los permisos (§4) |
| `ohdsi/broadsea-hades` falla en Mac M-chip | Solo imagen `linux/amd64` | `--platform linux/amd64` + Rosetta |
| PK falla: `key (drug_exposure_id) is duplicated` | Eunomia GiBleed tiene IDs duplicados | PKs **best-effort** (`ON_ERROR_STOP=0`); los índices sí se aplican |
| Treemap falla: `column concept_hierarchy.treemap does not exist` | WebAPI espera columna `treemap` (no `treemap_type`), capitalizada | `build_concept_hierarchy.sql` genera el esquema canónico |
| Treemap plano (todo bajo "Clinical Finding") | El treemap estándar usa MedDRA (no cargado) | Reconstruir con jerarquía SNOMED (§8) |
| **Atlas muestra datos viejos tras un rebuild** | WebAPI cachea los reports en `ohdsi.achilles_cache` (en la DB, sobrevive al restart) | `TRUNCATE ohdsi.achilles_cache, ohdsi.cdm_cache` (lo hace `rebuild.sh`) |
| Treemap de Drug vacío | Faltan vocabularios RxNorm/CVX | Descargar esos vocabularios de Athena (§8) |
| Characterization/IR falla: `relation "cdm.concept_ancestor" does not exist` | FeatureExtraction busca el vocabulario en el schema del CDM, ignora el daimon `vocab` | Vistas de vocab en `cdm` (`config/cdm_vocab_views.sql`, lo aplica `rebuild.sh`) |

---

## 10. URLs

| Servicio | URL |
|----------|-----|
| Atlas | http://localhost:8080/atlas/ |
| WebAPI | http://localhost:8080/WebAPI/info |
| PostgreSQL | localhost:5432 / db=omop / user=omop / pass=omop |
