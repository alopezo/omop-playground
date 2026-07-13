-- Vista adaptadora para poder usar "Death" como un dominio más en el motor de reportes
-- (DOMAIN_TABLE en webapp/api/src/cohorts.ts), sin tocar el código genérico de EXISTS/
-- ventana temporal que ya consulta {table}.{conceptCol}/{dateCol} para Condition, Drug,
-- Procedure, Measurement y Observation (report.ts, treatment-effect.ts, longitudinal.ts).
--
-- La tabla `death` real de OMOP no tiene una columna de concept_id de evento (solo
-- cause_concept_id, opcional y semánticamente distinto — es la CAUSA, no "el hecho de
-- morir"). Esta vista le agrega una constante (434489 |Dead|, el mismo concepto que ya usa
-- el concept set "Death") para que calce con esa forma sin duplicar el dato en otra tabla.
--
-- Aplicar por schema (reemplazando "cdm." según corresponda), igual que cdm_vocab_views.sql:
--   sed -E 's/cdm\./{schema}./g' config/death_occurrence_view.sql | psql ...
CREATE OR REPLACE VIEW cdm.death_occurrence AS
SELECT
  person_id,
  434489 AS death_concept_id,
  death_date,
  death_type_concept_id
FROM cdm.death;
