"""
Reproduce el escenario BRCA1/Tamoxifeno de Snolytical (IHTSDO health-data-analytics,
DemoPatientDataGenerator.scenarioBrcaTamoxifen) directamente como filas OMOP CDM,
en el schema cdm_hospital.

Modelo embebido (ground truth):
  - Mujeres >30: 0.2% son BRCA1 mutation positive
      - 60% reciben Tamoxifeno  -> 29% desarrollan cáncer de mama
      - 40% sin Tamoxifeno      -> 72% desarrollan cáncer de mama
  => Tamoxifeno protector: 29% vs 72%.

Mapeo SNOMED -> OMOP (vocab ya cargado):
  - BRCA1+         : Measurement, concept 4135410 (SNOMED 412734009)
  - Tamoxifeno     : Drug, RxNorm ingrediente 1436678 (+ descendientes = productos)
  - Cáncer de mama : Condition, concept 4112853 (SNOMED 254837009, + descendientes = subtipos)

Como el generador Java, "selectRandomDescendantOf" elige un descendiente standard al azar
(demostrando subsunción SNOMED). Acá usamos vocab.concept_ancestor para lo mismo.

Uso (dentro de la imagen omop-eunomia-loader, que tiene psycopg2):
  docker run --rm --network omop-playground_default \
    -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
    -e POP_SIZE=300000 -v $PWD/brca/generate_brca_omop.py:/gen.py omop-eunomia-loader python /gen.py
"""
import os, random
from datetime import date, timedelta
import psycopg2
from psycopg2.extras import execute_values

DB = dict(host=os.environ["DB_HOST"], port=os.environ["DB_PORT"], dbname=os.environ["DB_NAME"],
          user=os.environ["DB_USER"], password=os.environ["DB_PASS"])
POP = int(os.environ.get("POP_SIZE", "300000"))
SCHEMA = os.environ.get("CDM_SCHEMA", "cdm_hospital")
random.seed(42)  # reproducible

# Conceptos ancla (OMOP concept_id)
BRCA1_MEAS   = 4135410
TAMOXIFEN_ING = 1436678
BREAST_CA    = 4112853

# Type concepts (OMOP)
GENDER_F, GENDER_M = 8532, 8507
T_EHR = 32817          # type_concept_id genérico "EHR"
RACE0 = ETH0 = 0       # No matching concept

TODAY = date(2026, 6, 26)


def fetch_descendants(cur, ancestor, domain):
    """Descendientes standard (del dominio dado) + el propio concepto."""
    cur.execute("""
        SELECT ca.descendant_concept_id
        FROM vocab.concept_ancestor ca
        JOIN vocab.concept d ON d.concept_id = ca.descendant_concept_id
         AND d.standard_concept = 'S' AND d.domain_id = %s
        WHERE ca.ancestor_concept_id = %s
    """, (domain, ancestor))
    ids = [r[0] for r in cur.fetchall()]
    return ids or [ancestor]


def chance(pct):
    return random.random() * 100.0 < pct


def main():
    conn = psycopg2.connect(**DB)
    conn.autocommit = False
    cur = conn.cursor()

    tamoxifen_products = fetch_descendants(cur, TAMOXIFEN_ING, "Drug")
    breast_ca_subtypes = fetch_descendants(cur, BREAST_CA, "Condition")
    print(f"Tamoxifeno: {len(tamoxifen_products)} productos | Cáncer mama: {len(breast_ca_subtypes)} subtipos")

    persons, obs_periods = [], []
    measurements, drugs, conditions = [], [], []
    mid = did = cid = 0
    brca_pos = on_tam = ca_count = 0

    for pid in range(1, POP + 1):
        female = chance(50)
        age = random.randint(30, 84)
        yob = TODAY.year - age
        dob = date(yob, random.randint(1, 12), random.randint(1, 28))
        persons.append((pid, GENDER_F if female else GENDER_M, yob, dob.month, dob.day, dob,
                        RACE0, ETH0))
        # Periodo de observación: 4 años hasta hoy
        op_start = TODAY - timedelta(days=4 * 365)
        obs_periods.append((pid, pid, op_start, TODAY, 44814724))

        # Escenario BRCA1/Tamoxifeno (solo este, como pidió el usuario)
        if female and age > 30 and chance(0.2):
            brca_pos += 1
            idx = op_start + timedelta(days=random.randint(30, 6 * 30))  # fecha índice BRCA1+
            mid += 1
            measurements.append((mid, pid, BRCA1_MEAS, idx, T_EHR))

            if chance(60):  # recibe tamoxifeno
                on_tam += 1
                did += 1
                drug = random.choice(tamoxifen_products)
                drugs.append((did, pid, drug, idx, idx + timedelta(days=180), T_EHR))
                ca_date = idx + timedelta(days=random.randint(30, 6 * 30))
                if chance(29):
                    cid += 1; ca_count += 1
                    conditions.append((cid, pid, random.choice(breast_ca_subtypes), ca_date, T_EHR))
            else:           # sin tamoxifeno
                ca_date = idx + timedelta(days=random.randint(30, 6 * 30))
                if chance(72):
                    cid += 1; ca_count += 1
                    conditions.append((cid, pid, random.choice(breast_ca_subtypes), ca_date, T_EHR))

    print(f"Generados: {POP} personas | BRCA1+={brca_pos} | con tamoxifeno={on_tam} | cáncer mama={ca_count}")

    print("Cargando en", SCHEMA, "...")
    execute_values(cur, f"""INSERT INTO {SCHEMA}.person
        (person_id, gender_concept_id, year_of_birth, month_of_birth, day_of_birth, birth_datetime,
         race_concept_id, ethnicity_concept_id) VALUES %s""", persons, page_size=10000)
    execute_values(cur, f"""INSERT INTO {SCHEMA}.observation_period
        (observation_period_id, person_id, observation_period_start_date, observation_period_end_date,
         period_type_concept_id) VALUES %s""", obs_periods, page_size=10000)
    execute_values(cur, f"""INSERT INTO {SCHEMA}.measurement
        (measurement_id, person_id, measurement_concept_id, measurement_date, measurement_type_concept_id)
        VALUES %s""", measurements, page_size=10000)
    execute_values(cur, f"""INSERT INTO {SCHEMA}.drug_exposure
        (drug_exposure_id, person_id, drug_concept_id, drug_exposure_start_date, drug_exposure_end_date,
         drug_type_concept_id) VALUES %s""", drugs, page_size=10000)
    execute_values(cur, f"""INSERT INTO {SCHEMA}.condition_occurrence
        (condition_occurrence_id, person_id, condition_concept_id, condition_start_date,
         condition_type_concept_id) VALUES %s""", conditions, page_size=10000)
    conn.commit()
    print("Listo.")


if __name__ == "__main__":
    main()
