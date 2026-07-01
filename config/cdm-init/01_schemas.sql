-- Schemas necesarios para OMOP CDM + WebAPI
CREATE SCHEMA IF NOT EXISTS cdm;       -- datos clínicos (CDM v5.4)
CREATE SCHEMA IF NOT EXISTS vocab;     -- vocabularios OMOP
CREATE SCHEMA IF NOT EXISTS results;   -- resultados de análisis (Achilles, etc.)
CREATE SCHEMA IF NOT EXISTS ohdsi;     -- tablas internas de WebAPI/Atlas (nombre requerido por WebAPI)
