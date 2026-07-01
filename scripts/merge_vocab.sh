#!/usr/bin/env bash
# Mergea un segundo download de Athena (ej. RxNorm + CVX) dentro del vocab ya
# cargado (ej. SNOMED + ATC), sin recargar lo existente.
#
# Por que: Athena entrega un snapshot por cada seleccion de vocabularios. Si
# bajaste SNOMED+ATC y aparte RxNorm+CVX, son dos ZIPs disjuntos. Este script
# carga el segundo en tablas staging y luego inserta solo las filas nuevas
# (dedup por clave), evitando recargar los 8M de SNOMED.
#
# Lo ideal a futuro es UN solo download de Athena con todos los vocabularios;
# este script es para cuando ya tenes descargas parciales.
#
# Uso: bash scripts/merge_vocab.sh /ruta/host/al/segundo_vocab_extraido
set -euo pipefail

SRC_HOST="${1:?Pasa la ruta del segundo vocab extraido (host)}"
DB=omop-db
PSQL="docker exec -i $DB psql -U omop -d omop -v ON_ERROR_STOP=1"
COPY_OPTS="WITH (FORMAT csv, HEADER true, DELIMITER E'\t', QUOTE E'\b')"

echo "### Copiando CSVs al contenedor (/tmp/vocab_merge)"
docker exec $DB rm -rf /tmp/vocab_merge
docker exec $DB mkdir -p /tmp/vocab_merge
docker cp "$SRC_HOST/." $DB:/tmp/vocab_merge/

echo "### Staging + COPY del segundo vocab"
$PSQL <<'SQL'
DROP SCHEMA IF EXISTS stg CASCADE;
CREATE SCHEMA stg;
CREATE TABLE stg.concept              (LIKE vocab.concept);
CREATE TABLE stg.vocabulary           (LIKE vocab.vocabulary);
CREATE TABLE stg.domain               (LIKE vocab.domain);
CREATE TABLE stg.concept_class        (LIKE vocab.concept_class);
CREATE TABLE stg.relationship         (LIKE vocab.relationship);
CREATE TABLE stg.concept_relationship (LIKE vocab.concept_relationship);
CREATE TABLE stg.concept_ancestor     (LIKE vocab.concept_ancestor);
CREATE TABLE stg.concept_synonym      (LIKE vocab.concept_synonym);
CREATE TABLE stg.drug_strength        (LIKE vocab.drug_strength);
SQL

$PSQL -c "COPY stg.domain               FROM '/tmp/vocab_merge/DOMAIN.csv' $COPY_OPTS;" \
      -c "COPY stg.concept_class        FROM '/tmp/vocab_merge/CONCEPT_CLASS.csv' $COPY_OPTS;" \
      -c "COPY stg.vocabulary           FROM '/tmp/vocab_merge/VOCABULARY.csv' $COPY_OPTS;" \
      -c "COPY stg.relationship         FROM '/tmp/vocab_merge/RELATIONSHIP.csv' $COPY_OPTS;" \
      -c "COPY stg.concept              FROM '/tmp/vocab_merge/CONCEPT.csv' $COPY_OPTS;" \
      -c "COPY stg.drug_strength        FROM '/tmp/vocab_merge/DRUG_STRENGTH.csv' $COPY_OPTS;"
$PSQL -c "COPY stg.concept_relationship FROM '/tmp/vocab_merge/CONCEPT_RELATIONSHIP.csv' $COPY_OPTS;" &
$PSQL -c "COPY stg.concept_ancestor     FROM '/tmp/vocab_merge/CONCEPT_ANCESTOR.csv' $COPY_OPTS;" &
$PSQL -c "COPY stg.concept_synonym      FROM '/tmp/vocab_merge/CONCEPT_SYNONYM.csv' $COPY_OPTS;" &
wait

echo "### Insert dedup (solo filas nuevas) en vocab"
$PSQL <<'SQL'
INSERT INTO vocab.vocabulary    SELECT s.* FROM stg.vocabulary s    WHERE NOT EXISTS (SELECT 1 FROM vocab.vocabulary v    WHERE v.vocabulary_id=s.vocabulary_id);
INSERT INTO vocab.domain        SELECT s.* FROM stg.domain s        WHERE NOT EXISTS (SELECT 1 FROM vocab.domain v        WHERE v.domain_id=s.domain_id);
INSERT INTO vocab.concept_class SELECT s.* FROM stg.concept_class s WHERE NOT EXISTS (SELECT 1 FROM vocab.concept_class v WHERE v.concept_class_id=s.concept_class_id);
INSERT INTO vocab.relationship  SELECT s.* FROM stg.relationship s  WHERE NOT EXISTS (SELECT 1 FROM vocab.relationship v  WHERE v.relationship_id=s.relationship_id);

INSERT INTO vocab.concept       SELECT s.* FROM stg.concept s       WHERE NOT EXISTS (SELECT 1 FROM vocab.concept v       WHERE v.concept_id=s.concept_id);
INSERT INTO vocab.drug_strength SELECT s.* FROM stg.drug_strength s WHERE NOT EXISTS (SELECT 1 FROM vocab.drug_strength v WHERE v.drug_concept_id=s.drug_concept_id AND v.ingredient_concept_id=s.ingredient_concept_id);

INSERT INTO vocab.concept_ancestor SELECT s.* FROM stg.concept_ancestor s
  WHERE NOT EXISTS (SELECT 1 FROM vocab.concept_ancestor v
    WHERE v.ancestor_concept_id=s.ancestor_concept_id AND v.descendant_concept_id=s.descendant_concept_id);

INSERT INTO vocab.concept_relationship SELECT s.* FROM stg.concept_relationship s
  WHERE NOT EXISTS (SELECT 1 FROM vocab.concept_relationship v
    WHERE v.concept_id_1=s.concept_id_1 AND v.concept_id_2=s.concept_id_2 AND v.relationship_id=s.relationship_id);

INSERT INTO vocab.concept_synonym SELECT s.* FROM stg.concept_synonym s
  WHERE NOT EXISTS (SELECT 1 FROM vocab.concept_synonym v
    WHERE v.concept_id=s.concept_id AND v.concept_synonym_name=s.concept_synonym_name AND v.language_concept_id=s.language_concept_id);

DROP SCHEMA stg CASCADE;
SQL

echo "### LISTO. Vocabularios despues del merge:"
$PSQL -c "SELECT vocabulary_id, COUNT(*) FROM vocab.concept GROUP BY 1 ORDER BY 2 DESC LIMIT 12;"
