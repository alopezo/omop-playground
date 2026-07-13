#!/usr/bin/env bash
# Agrega el escenario "COVID-19 Risk Groups" (generator/README.md#covid-19-risk-groups de
# IHTSDO/health-data-analytics) sobre la MISMA población de cdm_hospital ya generada por
# build_brca_source.sh — no recrea schemas ni borra los datos de BRCA1/tamoxifeno existentes.
#
# Además renombra la fuente WebAPI/Atlas de "IHTSDO BRCA scenario" a "IHTSDO Hospital Scenario"
# (mismo source_id=2, mismo schema cdm_hospital — solo cambia el label visible).
#
# Uso (desde la raíz del repo): bash scripts/add_covid_scenario.sh
set -euo pipefail

DB=omop-db
NET=omop-playground_default
PSQL="docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=1"

echo "### 1. Generar datos del escenario COVID-19 Risk Groups (aditivo sobre cdm_hospital)"
docker build -q -t omop-eunomia-loader ./eunomia/ >/dev/null
docker run --rm --network $NET \
  -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
  -e CDM_SCHEMA=cdm_hospital \
  -v "$PWD/brca/generate_covid_omop.py:/gen.py" \
  omop-eunomia-loader python /gen.py

echo "### 2. Renombrar la fuente en WebAPI (source_id=2)"
$PSQL -c "UPDATE ohdsi.source SET source_name = 'IHTSDO Hospital Scenario' WHERE source_id = 2;"

echo "### 3. Refrescar fuentes en WebAPI"
curl -s "http://localhost:8080/WebAPI/source/refresh" >/dev/null || true

echo "### LISTO. Conteos del escenario COVID:"
$PSQL <<'SQL'
SELECT 'COVID-19 detected/disease/pneumonia (condition)' t, COUNT(*) FROM cdm_hospital.condition_occurrence
  WHERE condition_concept_id IN (SELECT descendant_concept_id FROM vocab.concept_ancestor WHERE ancestor_concept_id IN (320651, 37311061, 3661408))
UNION ALL SELECT 'muertes', COUNT(*) FROM cdm_hospital.death;
SQL
