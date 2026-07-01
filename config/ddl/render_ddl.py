#!/usr/bin/env python3
"""
Renderiza el DDL oficial de OMOP CDM 5.3 (OHDSI/CommonDataModel) reemplazando
el placeholder @cdmDatabaseSchema por nuestros schemas reales: las tablas de
vocabulario van a 'vocab' y el resto (clinicas) a 'cdm'.

Genera tres archivos a partir de los DDL oficiales descargados en config/ddl/cdm/:
  - omop_cdm_5.3_tables.sql   (estructura de tablas)
  - omop_cdm_5.3_pks.sql      (primary keys; best-effort: Eunomia GiBleed tiene
                               IDs duplicados en drug_exposure/measurement/observation)
  - omop_cdm_5.3_indices.sql  (indices; los que Achilles/WebAPI necesitan)

Uso: python3 config/ddl/render_ddl.py
"""
import re
import pathlib

HERE = pathlib.Path(__file__).parent
SRC = HERE / "cdm"

# Tablas que pertenecen al schema de vocabulario en nuestra separacion cdm/vocab.
VOCAB_TABLES = {
    "concept", "vocabulary", "domain", "concept_class", "concept_relationship",
    "relationship", "concept_synonym", "concept_ancestor", "source_to_concept_map",
    "drug_strength",
}

PLACEHOLDER = re.compile(r"@cdmDatabaseSchema\.(\w+)", re.IGNORECASE)


def render(sql: str) -> str:
    def repl(m):
        table = m.group(1).lower()
        schema = "vocab" if table in VOCAB_TABLES else "cdm"
        return f"{schema}.{table}"
    return PLACEHOLDER.sub(repl, sql)


def main():
    tables = render((SRC / "OMOPCDM_postgresql_5.3_ddl.sql").read_text())
    pks = render((SRC / "OMOPCDM_postgresql_5.3_primary_keys.sql").read_text())
    idx = render((SRC / "OMOPCDM_postgresql_5.3_indices.sql").read_text())

    (HERE / "omop_cdm_5.3_tables.sql").write_text(
        "-- GENERADO por render_ddl.py desde el DDL oficial OMOP CDM 5.3.\n"
        "-- No editar a mano; correr el renderer.\n\n" + tables
    )
    (HERE / "omop_cdm_5.3_pks.sql").write_text(
        "-- GENERADO por render_ddl.py: primary keys.\n"
        "-- Best-effort: aplicar con ON_ERROR_STOP=0. Eunomia GiBleed tiene IDs\n"
        "-- duplicados en drug_exposure/measurement/observation y esos PKs fallan.\n\n"
        + pks
    )
    (HERE / "omop_cdm_5.3_indices.sql").write_text(
        "-- GENERADO por render_ddl.py: indices (requeridos por Achilles/WebAPI).\n"
        "-- Aplicar DESPUES de cargar los datos.\n\n" + idx
    )
    print("Renderizado: omop_cdm_5.3_tables.sql, omop_cdm_5.3_pks.sql, omop_cdm_5.3_indices.sql")


if __name__ == "__main__":
    main()
