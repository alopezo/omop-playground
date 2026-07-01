#!/usr/bin/env bash
# Fase 3: crea una 2da fuente OMOP "BRCA" con datos sintéticos que reproducen
# el escenario BRCA1/Tamoxifeno de Snolytical (IHTSDO health-data-analytics).
#
# Schema cdm_brca (clínico) + results_brca (cohortes/análisis), vocab COMPARTIDO.
# Reusa los DDL oficiales rendereados, reapuntados con sed a los schemas nuevos.
#
# Uso (desde la raíz del repo): bash scripts/build_brca_source.sh [POP_SIZE]
set -euo pipefail

DB=omop-db
NET=omop-playground_default
POP="${1:-300000}"
PSQL="docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=1"

echo "### 1. Recrear schemas cdm_brca / results_brca"
$PSQL <<'SQL'
DROP SCHEMA IF EXISTS cdm_brca CASCADE;
DROP SCHEMA IF EXISTS results_brca CASCADE;
CREATE SCHEMA cdm_brca;
CREATE SCHEMA results_brca;
SQL

echo "### 2. Tablas CDM (DDL oficial reapuntado a cdm_brca; vocab.* ya existe -> IF NOT EXISTS)"
sed -E 's/CREATE TABLE /CREATE TABLE IF NOT EXISTS /; s/cdm\./cdm_brca./g' config/ddl/omop_cdm_5.3_tables.sql | $PSQL

echo "### 3. Vistas de vocabulario en cdm_brca (para FeatureExtraction/CohortMethod)"
sed -E 's/cdm\./cdm_brca./g' config/cdm_vocab_views.sql | $PSQL

echo "### 4. Tablas de results (DDL de WebAPI reapuntado a results_brca)"
sed -E 's/results\./results_brca./g' config/ddl/results/webapi_results.sql | $PSQL

echo "### 5. Generar datos del escenario BRCA1/Tamoxifeno (POP=$POP)"
docker build -q -t omop-eunomia-loader ./eunomia/ >/dev/null
docker run --rm --network $NET \
  -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
  -e POP_SIZE="$POP" -e CDM_SCHEMA=cdm_brca \
  -v "$PWD/brca/generate_brca_omop.py:/gen.py" \
  omop-eunomia-loader python /gen.py

echo "### 6. Primary keys + índices (best-effort)"
sed -E 's/cdm\./cdm_brca./g' config/ddl/omop_cdm_5.3_pks.sql \
  | docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=0
sed -E 's/CREATE INDEX /CREATE INDEX IF NOT EXISTS /; s/cdm\./cdm_brca./g' config/ddl/omop_cdm_5.3_indices.sql \
  | docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=0

echo "### 7. Registrar la 2da fuente 'BRCA' en WebAPI"
$PSQL <<'SQL'
DELETE FROM ohdsi.source_daimon WHERE source_id = 2;
DELETE FROM ohdsi.source WHERE source_id = 2;
INSERT INTO ohdsi.source (source_id, source_name, source_key, source_connection, source_dialect, is_cache_enabled, username, password)
VALUES (2, 'IHTSDO BRCA scenario', 'BRCA', 'jdbc:postgresql://db:5432/omop', 'postgresql', false, 'omop', 'omop');
INSERT INTO ohdsi.source_daimon (source_daimon_id, source_id, daimon_type, table_qualifier, priority)
VALUES (4, 2, 0, 'cdm_brca', 1), (5, 2, 1, 'vocab', 1), (6, 2, 2, 'results_brca', 1);
SQL

echo "### 8. Refrescar fuentes en WebAPI"
curl -s "http://localhost:8080/WebAPI/source/refresh" >/dev/null || true

echo "### LISTO. Fuente BRCA creada. Conteos:"
$PSQL <<'SQL'
SELECT 'person' t, COUNT(*) FROM cdm_brca.person
UNION ALL SELECT 'BRCA1+ (measurement)', COUNT(*) FROM cdm_brca.measurement WHERE measurement_concept_id=4135410
UNION ALL SELECT 'tamoxifeno (drug_exposure)', COUNT(DISTINCT person_id) FROM cdm_brca.drug_exposure
UNION ALL SELECT 'cáncer mama (condition)', COUNT(DISTINCT person_id) FROM cdm_brca.condition_occurrence;
SQL
