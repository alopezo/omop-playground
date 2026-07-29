#!/usr/bin/env bash
# Rebuild canonico del CDM siguiendo el camino oficial de OHDSI:
#   1. Schemas cdm/vocab/results desde cero
#   2. Tablas CDM con el DDL oficial (tipos/PKs/indices correctos)
#   3. Vocabulario Athena via COPY
#   4. Datos clinicos Eunomia (append en tablas tipadas)
#   5. PKs + indices
#   6. Tablas de results generadas por WebAPI (DDLService)
#   7. Achilles
#   8. concept_hierarchy (workaround SNOMED, ver build_concept_hierarchy.sql)
#
# Requisitos: stack arriba (docker compose up -d) y CSVs de Athena en el
# contenedor en /tmp/athena_vocab (ver SETUP paso 8).
#
# Uso (desde la raiz del repo): bash scripts/rebuild.sh
set -euo pipefail

DB=omop-db
NET=omop-playground_default
PSQL="docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=1"

echo "### 0. Chequeos previos"
docker exec $DB test -f /tmp/athena_vocab/CONCEPT.csv \
  || { echo "FALTAN los CSVs de Athena en $DB:/tmp/athena_vocab (ver SETUP paso 8)"; exit 1; }

echo "### 1. Recrear schemas cdm/vocab/results (NO toca el schema ohdsi de WebAPI)"
$PSQL <<'SQL'
DROP SCHEMA IF EXISTS cdm CASCADE;
DROP SCHEMA IF EXISTS vocab CASCADE;
DROP SCHEMA IF EXISTS results CASCADE;
CREATE SCHEMA cdm;
CREATE SCHEMA vocab;
CREATE SCHEMA results;
SQL

echo "### 2. DDL oficial OMOP CDM 5.3 (tablas)"
$PSQL < config/ddl/omop_cdm_5.3_tables.sql

echo "### 3. Vocabulario Athena (COPY, en paralelo)"
COPY_OPTS="WITH (FORMAT csv, HEADER true, DELIMITER E'\t', QUOTE E'\b')"
$PSQL -c "COPY vocab.domain        FROM '/tmp/athena_vocab/DOMAIN.csv' $COPY_OPTS;" \
      -c "COPY vocab.concept_class FROM '/tmp/athena_vocab/CONCEPT_CLASS.csv' $COPY_OPTS;" \
      -c "COPY vocab.vocabulary    FROM '/tmp/athena_vocab/VOCABULARY.csv' $COPY_OPTS;" \
      -c "COPY vocab.relationship  FROM '/tmp/athena_vocab/RELATIONSHIP.csv' $COPY_OPTS;" \
      -c "COPY vocab.concept       FROM '/tmp/athena_vocab/CONCEPT.csv' $COPY_OPTS;" \
      -c "COPY vocab.drug_strength FROM '/tmp/athena_vocab/DRUG_STRENGTH.csv' $COPY_OPTS;"
$PSQL -c "COPY vocab.concept_relationship FROM '/tmp/athena_vocab/CONCEPT_RELATIONSHIP.csv' $COPY_OPTS;" &
$PSQL -c "COPY vocab.concept_ancestor     FROM '/tmp/athena_vocab/CONCEPT_ANCESTOR.csv' $COPY_OPTS;" &
$PSQL -c "COPY vocab.concept_synonym      FROM '/tmp/athena_vocab/CONCEPT_SYNONYM.csv' $COPY_OPTS;" &
wait

echo "### 3b. Vistas de vocabulario en cdm (las necesita FeatureExtraction)"
$PSQL < config/cdm_vocab_views.sql
$PSQL < config/death_occurrence_view.sql

echo "### 3c. Indice de busqueda de conceptos (multi-prefix, ver webapp/api /api/concepts)"
$PSQL < config/search_indices.sql

echo "### 4. Datos clinicos Eunomia (append en tablas tipadas)"
docker build -q -t omop-eunomia-loader ./eunomia/ >/dev/null
docker run --rm --network $NET \
  -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
  omop-eunomia-loader

echo "### 5a. Primary keys (best-effort; Eunomia tiene IDs duplicados)"
docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=0 < config/ddl/omop_cdm_5.3_pks.sql

echo "### 5b. Indices (requeridos por Achilles/WebAPI)"
$PSQL < config/ddl/omop_cdm_5.3_indices.sql

echo "### 6. Tablas de results (DDL generado por WebAPI)"
$PSQL < config/ddl/results/webapi_results.sql

# Pasos 7-8 = CARACTERIZACION descriptiva para la seccion Data Sources de Atlas
# (dashboards de poblacion/prevalencia + treemaps). Es OPTATIVA: el CDM queda
# 100% usable sin esto (cohortes, concept sets, Characterization/IR en vivo,
# HADES). Achilles ademas es lento en Apple Silicon (imagen amd64 emulada).
# Para saltearla: SKIP_CHARACTERIZATION=1 bash scripts/rebuild.sh
if [ -n "${SKIP_CHARACTERIZATION:-}" ]; then
  echo "### 7-8. Caracterizacion (Achilles + concept_hierarchy) OMITIDA (SKIP_CHARACTERIZATION)"
else
  echo "### 7. Achilles"
  docker build -q --platform=linux/amd64 -t omop-achilles ./achilles/ >/dev/null
  docker run --rm --network $NET \
    -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
    omop-achilles

  echo "### 8. concept_hierarchy (jerarquia SNOMED)"
  $PSQL < config/build_concept_hierarchy.sql
fi

echo "### 9. Limpiar cache de WebAPI y refrescar la fuente"
# WebAPI cachea los reports de Data Sources en ohdsi.achilles_cache (en la DB, no
# en memoria): sin esto, tras un rebuild Atlas sigue mostrando datos viejos.
$PSQL -c "TRUNCATE ohdsi.achilles_cache, ohdsi.cdm_cache;" || true
curl -s "http://localhost:8080/WebAPI/source/refresh" >/dev/null || true

echo "### LISTO. Rebuild canonico completo."
