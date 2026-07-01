-- Reconstruye results.concept_hierarchy navegando el arbol is-a de SNOMED
-- via vocab.concept_ancestor, en lugar de la estructura plana
-- (domain/class/vocab/name).
--
-- El treemap estandar de Atlas/Achilles usa MedDRA (SOC->HLGT->HLT->PT),
-- pero MedDRA es de licencia restringida y no esta cargado. Como alternativa
-- usamos la jerarquia propia de SNOMED, que da niveles intermedios reales.
--
-- ESQUEMA QUE ESPERA WebAPI (cdmresults/.../report/<dominio>/treemap.sql):
--   - columna `treemap` (no `treemap_type`) con el dominio capitalizado
--     ('Condition', 'Procedure', 'Measurement', 'Observation', 'Drug', ...)
--   - el path del treemap se arma de mas AMPLIO a mas especifico usando los
--     niveles altos primero y `concept_name` como hoja. Distintos dominios
--     leen distintas columnas, pero todos quedan cubiertos con:
--        level4 = level3 = ancestro AMPLIO
--        level2 = level1 = ancestro CERCANO (padre)
--        concept_name    = el concepto (hoja)
--     => arbol: Amplio > Padre > Concepto
--
-- Solo se construye para los conceptos que aparecen en los datos
-- (achilles_results), que es lo unico que WebAPI necesita para el join.
--
-- Requiere: vocabulario SNOMED completo (Athena) + Achilles ya ejecutado.
-- Uso: docker exec -i omop-db psql -U omop -d omop < config/build_concept_hierarchy.sql

-- 1. Asegurar el esquema correcto (la tabla pudo haberse armado a mano con
--    el nombre de columna equivocado en una sesion previa).
DO $schema$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                 WHERE table_schema='results' AND table_name='concept_hierarchy') THEN
    CREATE TABLE results.concept_hierarchy (
      concept_id             bigint,
      concept_name           varchar(400),
      treemap                varchar(20),
      concept_hierarchy_type varchar(20),
      level1_concept_name    varchar(255),
      level2_concept_name    varchar(255),
      level3_concept_name    varchar(255),
      level4_concept_name    varchar(255)
    );
  END IF;

  -- Migrar esquema viejo: la tabla pudo haberse armado con 'treemap_type'
  -- y sin la columna 'concept_hierarchy_type'.
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema='results' AND table_name='concept_hierarchy'
               AND column_name='treemap_type') THEN
    ALTER TABLE results.concept_hierarchy RENAME COLUMN treemap_type TO treemap;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema='results' AND table_name='concept_hierarchy'
                   AND column_name='concept_hierarchy_type') THEN
    ALTER TABLE results.concept_hierarchy ADD COLUMN concept_hierarchy_type varchar(20);
  END IF;

  -- Capitalizar valores existentes (gender->Gender, drug->Drug, etc.)
  UPDATE results.concept_hierarchy
     SET treemap = initcap(treemap)
   WHERE treemap IS NOT NULL AND treemap <> initcap(treemap);
END $schema$;

-- 2. Reconstruir los treemaps basados en SNOMED.
DO $build$
DECLARE
  item    text;
  parts   text[];
  domains text[] := ARRAY[
    '400|Condition',
    '600|Procedure',
    '1800|Measurement',
    '800|Observation',
    '700|Drug'
  ];
BEGIN
  DELETE FROM results.concept_hierarchy
   WHERE treemap IN ('Condition','Procedure','Measurement','Observation','Drug');

  FOREACH item IN ARRAY domains LOOP
    parts := string_to_array(item, '|');  -- parts[1]=analysis_id, parts[2]=Treemap

    EXECUTE format($q$
      INSERT INTO results.concept_hierarchy
        (concept_id, concept_name, treemap, concept_hierarchy_type,
         level1_concept_name, level2_concept_name, level3_concept_name, level4_concept_name)
      WITH used AS (
        SELECT DISTINCT CAST(stratum_1 AS bigint) AS leaf_id
        FROM results.achilles_results
        WHERE analysis_id = %1$s
      ),
      anc AS (  -- ancestros standard de cada concepto usado
        SELECT u.leaf_id,
               ca.min_levels_of_separation AS lvl,
               a.concept_id   AS anc_id,
               a.concept_name AS anc_name
        FROM used u
        JOIN vocab.concept_ancestor ca
          ON ca.descendant_concept_id = u.leaf_id
         AND ca.ancestor_concept_id  <> ca.descendant_concept_id
         AND ca.min_levels_of_separation >= 1
        JOIN vocab.concept a
          ON a.concept_id = ca.ancestor_concept_id
         AND a.standard_concept IN ('S','C')
      ),
      near AS (  -- padre standard mas proximo
        SELECT DISTINCT ON (leaf_id) leaf_id, anc_name
        FROM anc
        ORDER BY leaf_id, lvl ASC, anc_id DESC
      ),
      far AS (   -- ancestro amplio (mayor separacion dentro de 2-5)
        SELECT DISTINCT ON (leaf_id) leaf_id, anc_name
        FROM anc
        WHERE lvl BETWEEN 2 AND 5
        ORDER BY leaf_id, lvl DESC, anc_id DESC
      )
      SELECT c.concept_id,
             LEFT(c.concept_name, 400),
             %2$L,
             NULL,                                                -- concept_hierarchy_type
             LEFT(COALESCE(near.anc_name, c.concept_name), 255),  -- level1 = padre
             LEFT(COALESCE(near.anc_name, c.concept_name), 255),  -- level2 = padre
             LEFT(COALESCE(far.anc_name, near.anc_name, c.concept_name), 255),  -- level3 = amplio
             LEFT(COALESCE(far.anc_name, near.anc_name, c.concept_name), 255)   -- level4 = amplio
      FROM used u
      JOIN vocab.concept c ON c.concept_id = u.leaf_id
      LEFT JOIN near ON near.leaf_id = u.leaf_id
      LEFT JOIN far  ON far.leaf_id  = u.leaf_id
    $q$, parts[1], parts[2]);

    RAISE NOTICE 'Treemap % reconstruido', parts[2];
  END LOOP;
END $build$;
