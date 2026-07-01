"""
Carga los datos CLINICOS de GiBleed (Eunomia) en las tablas del schema `cdm`,
que ya deben existir creadas por el DDL oficial de OMOP CDM 5.3
(config/ddl/omop_cdm_5.3_tables.sql).

A diferencia de la version vieja, este loader NO infiere tipos ni crea tablas:
inserta (append) en tablas pre-tipadas. Por eso desaparecen todos los parches
de tipos (fechas, source_value, invalid_reason) y los stubs de tablas vacias.

El vocabulario NO se carga aca: viene del download de Athena (COPY) por separado.
"""
import os, io, zipfile, urllib.request
import pandas as pd
from sqlalchemy import create_engine, text

DB_HOST = os.environ["DB_HOST"]
DB_PORT = os.environ["DB_PORT"]
DB_NAME = os.environ["DB_NAME"]
DB_USER = os.environ["DB_USER"]
DB_PASS = os.environ["DB_PASS"]

EUNOMIA_URL = "https://raw.githubusercontent.com/OHDSI/EunomiaDatasets/main/datasets/GiBleed/GiBleed_5.3.zip"

# Tablas de vocabulario: las provee Athena, no Eunomia. Se ignoran del ZIP.
VOCAB_TABLES = {"concept", "vocabulary", "domain", "concept_class",
                "concept_relationship", "relationship", "concept_synonym",
                "concept_ancestor", "drug_strength", "source_to_concept_map"}


def main():
    pg_url = f"postgresql+psycopg2://{DB_USER}:{DB_PASS}@{DB_HOST}:{DB_PORT}/{DB_NAME}"
    engine = create_engine(pg_url)

    # Columnas reales de cada tabla del schema cdm (creadas por el DDL oficial)
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT table_name, column_name
            FROM information_schema.columns
            WHERE table_schema = 'cdm'
        """)).fetchall()
    cdm_columns = {}
    for tbl, col in rows:
        cdm_columns.setdefault(tbl, set()).add(col)

    if not cdm_columns:
        raise SystemExit("El schema cdm no tiene tablas. Aplicar primero "
                         "config/ddl/omop_cdm_5.3_tables.sql")

    print(f"Descargando {EUNOMIA_URL}...")
    with urllib.request.urlopen(EUNOMIA_URL) as r:
        data = r.read()

    with zipfile.ZipFile(io.BytesIO(data)) as z:
        csv_files = [f for f in z.namelist() if f.endswith(".csv") and not f.startswith("__")]
        print(f"{len(csv_files)} archivos CSV encontrados\n")

        for path in csv_files:
            table = os.path.basename(path).replace(".csv", "").lower()

            if table in VOCAB_TABLES:
                print(f"  {table}: vocab (lo provee Athena), skip")
                continue
            if table not in cdm_columns:
                print(f"  {table}: no existe en schema cdm, skip")
                continue

            df = pd.read_csv(z.open(path), low_memory=False)
            if df.empty:
                print(f"  {table}: vacia, skip")
                continue

            df.columns = [c.lower() for c in df.columns]
            # Insertar solo columnas que existen en la tabla destino
            keep = [c for c in df.columns if c in cdm_columns[table]]
            dropped = set(df.columns) - set(keep)
            df = df[keep]

            df.to_sql(table, engine, schema="cdm", if_exists="append",
                      index=False, chunksize=1000)
            extra = f"  (ignoradas: {', '.join(sorted(dropped))})" if dropped else ""
            print(f"  [cdm] {table}: {len(df):,} filas{extra}")

    print("\nEunomia (clinico) cargado en tablas tipadas por el DDL oficial.")


if __name__ == "__main__":
    main()
