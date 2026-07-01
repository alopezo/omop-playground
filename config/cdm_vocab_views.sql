-- Vistas de vocabulario en el schema cdm.
--
-- Por que: separamos cdm y vocab en schemas distintos. Los reports de Data
-- Sources respetan el daimon `vocab`, pero FeatureExtraction (que alimenta la
-- Cohort Characterization, Incidence Rates, Pathways, etc.) genera SQL que
-- referencia el vocabulario en el schema del CDM (@cdm_database_schema.concept_*),
-- ignorando el daimon vocab. Sin estas vistas falla con:
--   ERROR: relation "cdm.concept_ancestor" does not exist
--
-- Las vistas exponen las tablas reales de `vocab` bajo el schema `cdm`, sin
-- duplicar datos. Solo se leen, asi que las vistas alcanzan.

CREATE OR REPLACE VIEW cdm.concept              AS SELECT * FROM vocab.concept;
CREATE OR REPLACE VIEW cdm.vocabulary           AS SELECT * FROM vocab.vocabulary;
CREATE OR REPLACE VIEW cdm.domain               AS SELECT * FROM vocab.domain;
CREATE OR REPLACE VIEW cdm.concept_class         AS SELECT * FROM vocab.concept_class;
CREATE OR REPLACE VIEW cdm.concept_relationship  AS SELECT * FROM vocab.concept_relationship;
CREATE OR REPLACE VIEW cdm.relationship          AS SELECT * FROM vocab.relationship;
CREATE OR REPLACE VIEW cdm.concept_synonym       AS SELECT * FROM vocab.concept_synonym;
CREATE OR REPLACE VIEW cdm.concept_ancestor      AS SELECT * FROM vocab.concept_ancestor;
CREATE OR REPLACE VIEW cdm.source_to_concept_map AS SELECT * FROM vocab.source_to_concept_map;
CREATE OR REPLACE VIEW cdm.drug_strength         AS SELECT * FROM vocab.drug_strength;
