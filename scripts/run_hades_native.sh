#!/usr/bin/env bash
# Corre el CohortMethod (propensity score) de HADES en R NATIVO contra la Postgres
# del contenedor (localhost:5432), sin emulacion. Es el equivalente nativo de:
#   docker compose --profile hades run --rm hades Rscript hades/run_cohortmethod.R
# pero minutos en vez de horas en Apple Silicon. Reusa el MISMO hades/run_cohortmethod.R.
#
# Prerequisito: bash scripts/setup_hades_native.sh (una sola vez).
# Prerequisito de datos: las cohortes target/comparator/outcome ya pobladas en el
#   results schema de la fuente. Para Eunomia se preparan con:
#     curl -X POST http://localhost:3001/api/hades/prepare-cohorts   (IDs 9001/9002/9003)
#
# Uso:
#   bash scripts/run_hades_native.sh                 # Eunomia (default)
#   CDM_SCHEMA=cdm_hospital RESULTS_SCHEMA=results_hospital \
#     TARGET_ID=.. COMPARATOR_ID=.. OUTCOME_ID=.. bash scripts/run_hades_native.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# Conexion a la DB del contenedor, expuesta en el host
export DB_HOST="${DB_HOST:-localhost}"
export DB_PORT="${DB_PORT:-5432}"
export DB_NAME="${DB_NAME:-omop}"
export DB_USER="${DB_USER:-omop}"
export DB_PASS="${DB_PASS:-omop}"

# Estudio (defaults = GiBleed sobre Eunomia, mismos que el servicio hades del compose)
export CDM_SCHEMA="${CDM_SCHEMA:-cdm}"
export RESULTS_SCHEMA="${RESULTS_SCHEMA:-results}"
export TARGET_ID="${TARGET_ID:-9001}"
export COMPARATOR_ID="${COMPARATOR_ID:-9002}"
export OUTCOME_ID="${OUTCOME_ID:-9003}"
export RISK_END="${RISK_END:-1095}"
export RISK_END_ANCHOR="${RISK_END_ANCHOR:-cohort start}"
export HADES_OUTPUT="${HADES_OUTPUT:-hades/output/cohortmethod-result.json}"

# Driver JDBC (misma carpeta que uso el setup)
export DATABASECONNECTOR_JAR_FOLDER="${DATABASECONNECTOR_JAR_FOLDER:-$PWD/hades/jdbc}"
[ -x /usr/libexec/java_home ] && export JAVA_HOME="${JAVA_HOME:-$(/usr/libexec/java_home 2>/dev/null || true)}"

command -v Rscript >/dev/null 2>&1 || { echo "Falta R. Corre: bash scripts/setup_hades_native.sh"; exit 1; }

echo ">> CohortMethod NATIVO  cdm=$CDM_SCHEMA results=$RESULTS_SCHEMA  T/C/O=$TARGET_ID/$COMPARATOR_ID/$OUTCOME_ID"
time Rscript hades/run_cohortmethod.R
echo ">> Resultado en: $HADES_OUTPUT"
