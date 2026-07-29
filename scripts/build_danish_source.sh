#!/usr/bin/env bash
# Crea una 3ra fuente OMOP "Danish National Statistics (Synthetic)" a partir del
# dataset NDJSON del generador nativo de IHTSDO health-data-analytics (formato
# propio roleId/dob/events, NO FHIR -- ver danish/generate_danish_omop.py).
#
# Schema cdm_danish (clínico) + results_danish (cohortes/análisis), vocab COMPARTIDO.
# Reusa los DDL oficiales rendereados, reapuntados con sed a los schemas nuevos
# (mismo patrón que scripts/build_brca_source.sh).
#
# El dataset viene comiteado como asset (danish/generated-patients-longitudinal.ndjson.zip,
# ~4.7MB). Sin argumento, el script lo auto-extrae -> cualquiera que clone el repo puede
# reconstruir la fuente Danish sin conseguir el ndjson aparte. Se puede pasar una ruta
# explicita para usar otro archivo.
#
# Uso (desde la raíz del repo):
#   bash scripts/build_danish_source.sh                         # usa el asset comiteado
#   bash scripts/build_danish_source.sh /ruta/al/dataset.ndjson # usa un ndjson propio
set -euo pipefail
cd "$(dirname "$0")/.."

ASSET_ZIP="danish/generated-patients-longitudinal.ndjson.zip"
DEFAULT_NDJSON="danish/generated-patients-longitudinal.ndjson"

if [ $# -ge 1 ]; then
  DATA_FILE_HOST="$1"
  [ -f "$DATA_FILE_HOST" ] || { echo "No existe: $DATA_FILE_HOST"; exit 1; }
else
  # Sin ruta: extraer el asset comiteado (cachea el ndjson; no re-extrae si ya esta)
  if [ ! -f "$DEFAULT_NDJSON" ]; then
    [ -f "$ASSET_ZIP" ] || { echo "No se paso ruta y falta el asset $ASSET_ZIP"; exit 1; }
    echo "### 0. Extrayendo dataset del asset $ASSET_ZIP"
    unzip -o -q "$ASSET_ZIP" generated-patients-longitudinal.ndjson -d danish/
  fi
  DATA_FILE_HOST="$DEFAULT_NDJSON"
fi
# docker -v exige ruta absoluta
DATA_FILE_HOST="$(cd "$(dirname "$DATA_FILE_HOST")" && pwd)/$(basename "$DATA_FILE_HOST")"
echo "### Dataset: $DATA_FILE_HOST"

DB=omop-db
NET=omop-playground_default
PSQL="docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=1"

echo "### 1. Recrear schemas cdm_danish / results_danish"
$PSQL <<'SQL'
DROP SCHEMA IF EXISTS cdm_danish CASCADE;
DROP SCHEMA IF EXISTS results_danish CASCADE;
CREATE SCHEMA cdm_danish;
CREATE SCHEMA results_danish;
SQL

echo "### 2. Tablas CDM (DDL oficial reapuntado a cdm_danish; vocab.* ya existe -> IF NOT EXISTS)"
sed -E 's/CREATE TABLE /CREATE TABLE IF NOT EXISTS /; s/cdm\./cdm_danish./g' config/ddl/omop_cdm_5.3_tables.sql | $PSQL

echo "### 3. Vistas de vocabulario en cdm_danish (para FeatureExtraction/CohortMethod)"
sed -E 's/cdm\./cdm_danish./g' config/cdm_vocab_views.sql | $PSQL
sed -E 's/cdm\./cdm_danish./g' config/death_occurrence_view.sql | $PSQL

echo "### 4. Tablas de results (DDL de WebAPI reapuntado a results_danish)"
sed -E 's/results\./results_danish./g' config/ddl/results/webapi_results.sql | $PSQL

echo "### 5. Convertir e insertar el dataset (1M pacientes, ~254k eventos)"
docker build -q -t omop-eunomia-loader ./eunomia/ >/dev/null
docker run --rm --network $NET \
  -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
  -e CDM_SCHEMA=cdm_danish \
  -v "$PWD/danish/generate_danish_omop.py:/gen.py" \
  -v "$DATA_FILE_HOST:/data/danish.ndjson:ro" \
  omop-eunomia-loader python /gen.py

echo "### 6. Primary keys + índices (best-effort)"
sed -E 's/cdm\./cdm_danish./g' config/ddl/omop_cdm_5.3_pks.sql \
  | docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=0
sed -E 's/CREATE INDEX /CREATE INDEX IF NOT EXISTS /; s/cdm\./cdm_danish./g' config/ddl/omop_cdm_5.3_indices.sql \
  | docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=0

echo "### 7. Registrar la 3ra fuente 'Danish' en WebAPI"
$PSQL <<'SQL'
DELETE FROM ohdsi.source_daimon WHERE source_id = 3;
DELETE FROM ohdsi.source WHERE source_id = 3;
INSERT INTO ohdsi.source (source_id, source_name, source_key, source_connection, source_dialect, is_cache_enabled, username, password)
VALUES (3, 'Danish National Statistics (Synthetic)', 'DANISH', 'jdbc:postgresql://db:5432/omop', 'postgresql', false, 'omop', 'omop');
INSERT INTO ohdsi.source_daimon (source_daimon_id, source_id, daimon_type, table_qualifier, priority)
VALUES (7, 3, 0, 'cdm_danish', 1), (8, 3, 1, 'vocab', 1), (9, 3, 2, 'results_danish', 1);
SQL

echo "### 8. Refrescar fuentes en WebAPI"
curl -s "http://localhost:8080/WebAPI/source/refresh" >/dev/null || true

echo "### LISTO. Fuente Danish creada. Conteos:"
$PSQL <<'SQL'
SELECT 'person' t, COUNT(*) FROM cdm_danish.person
UNION ALL SELECT 'condition_occurrence', COUNT(*) FROM cdm_danish.condition_occurrence
UNION ALL SELECT 'observation', COUNT(*) FROM cdm_danish.observation
UNION ALL SELECT 'observation_period', COUNT(*) FROM cdm_danish.observation_period;
SQL
