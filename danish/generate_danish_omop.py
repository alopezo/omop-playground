"""
Convierte el dataset "Danish National Statistics (Synthetic)" (generado por el
Basic Synthetic Patient Data Generator de IHTSDO health-data-analytics, formato
NDJSON propio: una linea por paciente con roleId/dob/events) a filas OMOP CDM,
en el schema cdm_danish.

Formato de entrada (una linea = un paciente):
  {"roleId":"1","dob":"1987-11-06","numEvents":1,
   "events":[{"conceptId":203448006,"date":"2016-01-01T12:00:00UTC"}]}

conceptId es un codigo SNOMED (SCTID), NO un concept_id de OMOP -- se resuelve
via vocab.concept.concept_code. Los no-standard se resuelven ademas por "Maps to"
(fallback: el propio concepto si no tiene mapeo), para que las tablas clinicas
usen concept_id standard como el resto del CDM (ver config/search_indices.sql /
memoria del proyecto sobre por que esto importa).

No hay genero en el archivo fuente: se asigna al azar 50/50 (seed reproducible),
mismo criterio que ya usa brca/generate_brca_omop.py para su poblacion.

Uso (dentro de la imagen omop-eunomia-loader, que tiene psycopg2):
  docker run --rm --network omop-playground_default \
    -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
    -v $PWD/danish/generate_danish_omop.py:/gen.py \
    -v "$HOME/Downloads/generated-patients-longitudinal.ndjson":/data/danish.ndjson:ro \
    omop-eunomia-loader python /gen.py
"""
import os, json, random
from datetime import date
import psycopg2
from psycopg2.extras import execute_values

DB = dict(host=os.environ["DB_HOST"], port=os.environ["DB_PORT"], dbname=os.environ["DB_NAME"],
          user=os.environ["DB_USER"], password=os.environ["DB_PASS"])
SCHEMA = os.environ.get("CDM_SCHEMA", "cdm_danish")
DATA_FILE = os.environ.get("DATA_FILE", "/data/danish.ndjson")
random.seed(42)  # reproducible

GENDER_F, GENDER_M = 8532, 8507
T_EHR = 32817          # type_concept_id generico "EHR"
RACE0 = ETH0 = 0       # No matching concept
PERIOD_TYPE = 44814724  # "Period covering healthcare encounters"

# Rango real de fechas del archivo fuente (ver analisis previo): 2000-01-01 .. 2020-01-01.
# Se usa una ventana fija para todos los pacientes, igual de simple que el criterio de BRCA.
OBS_START = date(2000, 1, 1)
OBS_END = date(2020, 12, 31)


def chance(pct):
    return random.random() * 100.0 < pct


def build_concept_map(cur, sctids):
    """SCTID (str) -> (concept_id OMOP, domain_id), resolviendo no-standard via Maps to
    (fallback: el propio concepto si no tiene mapeo)."""
    cur.execute("""
        SELECT src.concept_code,
               COALESCE(std.concept_id, src.concept_id) AS resolved_id,
               COALESCE(std.domain_id, src.domain_id) AS resolved_domain
        FROM vocab.concept src
        LEFT JOIN vocab.concept_relationship cr
               ON cr.concept_id_1 = src.concept_id AND cr.relationship_id = 'Maps to'
              AND cr.invalid_reason IS NULL AND src.standard_concept IS NULL
        LEFT JOIN vocab.concept std ON std.concept_id = cr.concept_id_2
        WHERE src.vocabulary_id = 'SNOMED' AND src.concept_code = ANY(%s)
    """, (sctids,))
    return {code: (concept_id, domain) for code, concept_id, domain in cur.fetchall()}


def main():
    conn = psycopg2.connect(**DB)
    conn.autocommit = False
    cur = conn.cursor()

    print(f"Leyendo {DATA_FILE} (pasada 1/2: codigos SNOMED distintos)...")
    sctids = set()
    with open(DATA_FILE) as f:
        for line in f:
            d = json.loads(line)
            for e in d.get("events", []):
                sctids.add(str(e["conceptId"]))
    print(f"  {len(sctids)} codigos SNOMED distintos")

    concept_map = build_concept_map(cur, list(sctids))
    missing = sctids - set(concept_map)
    if missing:
        print(f"  AVISO: {len(missing)} codigos no encontrados en vocab.concept, se van a saltear: {sorted(missing)[:10]}...")

    print("Leyendo (pasada 2/2: generando filas OMOP)...")
    persons, obs_periods, conditions, observations = [], [], [], []
    cid = oid = 0
    skipped_domain = 0

    with open(DATA_FILE) as f:
        for line in f:
            d = json.loads(line)
            pid = int(d["roleId"])
            y, m, day = (int(x) for x in d["dob"].split("-"))
            dob = date(y, m, day)
            gender = GENDER_F if chance(50) else GENDER_M
            persons.append((pid, gender, y, m, day, dob, RACE0, ETH0))
            obs_periods.append((pid, pid, OBS_START, OBS_END, PERIOD_TYPE))

            for e in d.get("events", []):
                sctid = str(e["conceptId"])
                resolved = concept_map.get(sctid)
                if not resolved:
                    continue
                concept_id, domain = resolved
                event_date = date.fromisoformat(e["date"][:10])
                if domain == "Condition":
                    cid += 1
                    conditions.append((cid, pid, concept_id, event_date, T_EHR))
                elif domain == "Observation":
                    oid += 1
                    observations.append((oid, pid, concept_id, event_date, T_EHR))
                else:
                    skipped_domain += 1

    print(f"Generados: {len(persons):,} personas | {len(conditions):,} condiciones | "
          f"{len(observations):,} observaciones" +
          (f" | {skipped_domain} eventos de dominio no soportado saltados" if skipped_domain else ""))

    print("Cargando en", SCHEMA, "...")
    execute_values(cur, f"""INSERT INTO {SCHEMA}.person
        (person_id, gender_concept_id, year_of_birth, month_of_birth, day_of_birth, birth_datetime,
         race_concept_id, ethnicity_concept_id) VALUES %s""", persons, page_size=10000)
    execute_values(cur, f"""INSERT INTO {SCHEMA}.observation_period
        (observation_period_id, person_id, observation_period_start_date, observation_period_end_date,
         period_type_concept_id) VALUES %s""", obs_periods, page_size=10000)
    execute_values(cur, f"""INSERT INTO {SCHEMA}.condition_occurrence
        (condition_occurrence_id, person_id, condition_concept_id, condition_start_date,
         condition_type_concept_id) VALUES %s""", conditions, page_size=10000)
    execute_values(cur, f"""INSERT INTO {SCHEMA}.observation
        (observation_id, person_id, observation_concept_id, observation_date,
         observation_type_concept_id) VALUES %s""", observations, page_size=10000)
    conn.commit()
    print("Listo.")


if __name__ == "__main__":
    main()
