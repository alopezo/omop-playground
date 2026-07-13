#!/usr/bin/env bash
# Fase 3: crea una 2da fuente OMOP "BRCA" con datos sintéticos que reproducen
# el escenario BRCA1/Tamoxifeno de Snolytical (IHTSDO health-data-analytics).
#
# Schema cdm_hospital (clínico) + results_hospital (cohortes/análisis), vocab COMPARTIDO.
# Reusa los DDL oficiales rendereados, reapuntados con sed a los schemas nuevos.
#
# Después de este script correr también scripts/add_covid_scenario.sh, que agrega el
# escenario COVID-19 Risk Groups sobre esta misma población y renombra la fuente a
# "IHTSDO Hospital Scenario" (source_id=2 sigue siendo el mismo).
#
# Uso (desde la raíz del repo): bash scripts/build_brca_source.sh [POP_SIZE]
set -euo pipefail

DB=omop-db
NET=omop-playground_default
POP="${1:-300000}"
PSQL="docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=1"

echo "### 1. Recrear schemas cdm_hospital / results_hospital"
$PSQL <<'SQL'
DROP SCHEMA IF EXISTS cdm_hospital CASCADE;
DROP SCHEMA IF EXISTS results_hospital CASCADE;
CREATE SCHEMA cdm_hospital;
CREATE SCHEMA results_hospital;
SQL

echo "### 2. Tablas CDM (DDL oficial reapuntado a cdm_hospital; vocab.* ya existe -> IF NOT EXISTS)"
sed -E 's/CREATE TABLE /CREATE TABLE IF NOT EXISTS /; s/cdm\./cdm_hospital./g' config/ddl/omop_cdm_5.3_tables.sql | $PSQL

echo "### 3. Vistas de vocabulario en cdm_hospital (para FeatureExtraction/CohortMethod)"
sed -E 's/cdm\./cdm_hospital./g' config/cdm_vocab_views.sql | $PSQL
sed -E 's/cdm\./cdm_hospital./g' config/death_occurrence_view.sql | $PSQL

echo "### 4. Tablas de results (DDL de WebAPI reapuntado a results_hospital)"
sed -E 's/results\./results_hospital./g' config/ddl/results/webapi_results.sql | $PSQL

echo "### 5. Generar datos del escenario BRCA1/Tamoxifeno (POP=$POP)"
docker build -q -t omop-eunomia-loader ./eunomia/ >/dev/null
docker run --rm --network $NET \
  -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
  -e POP_SIZE="$POP" -e CDM_SCHEMA=cdm_hospital \
  -v "$PWD/brca/generate_brca_omop.py:/gen.py" \
  omop-eunomia-loader python /gen.py

echo "### 6. Primary keys + índices (best-effort)"
sed -E 's/cdm\./cdm_hospital./g' config/ddl/omop_cdm_5.3_pks.sql \
  | docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=0
sed -E 's/CREATE INDEX /CREATE INDEX IF NOT EXISTS /; s/cdm\./cdm_hospital./g' config/ddl/omop_cdm_5.3_indices.sql \
  | docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=0

echo "### 7. Registrar la 2da fuente 'BRCA' en WebAPI"
$PSQL <<'SQL'
DELETE FROM ohdsi.source_daimon WHERE source_id = 2;
DELETE FROM ohdsi.source WHERE source_id = 2;
INSERT INTO ohdsi.source (source_id, source_name, source_key, source_connection, source_dialect, is_cache_enabled, username, password)
VALUES (2, 'IHTSDO Hospital Scenario', 'BRCA', 'jdbc:postgresql://db:5432/omop', 'postgresql', false, 'omop', 'omop');
INSERT INTO ohdsi.source_daimon (source_daimon_id, source_id, daimon_type, table_qualifier, priority)
VALUES (4, 2, 0, 'cdm_hospital', 1), (5, 2, 1, 'vocab', 1), (6, 2, 2, 'results_hospital', 1);
SQL

echo "### 8. Refrescar fuentes en WebAPI"
curl -s "http://localhost:8080/WebAPI/source/refresh" >/dev/null || true

echo "### LISTO. Fuente BRCA creada. Conteos:"
$PSQL <<'SQL'
SELECT 'person' t, COUNT(*) FROM cdm_hospital.person
UNION ALL SELECT 'BRCA1+ (measurement)', COUNT(*) FROM cdm_hospital.measurement WHERE measurement_concept_id=4135410
UNION ALL SELECT 'tamoxifeno (drug_exposure)', COUNT(DISTINCT person_id) FROM cdm_hospital.drug_exposure
UNION ALL SELECT 'cáncer mama (condition)', COUNT(DISTINCT person_id) FROM cdm_hospital.condition_occurrence;
SQL
