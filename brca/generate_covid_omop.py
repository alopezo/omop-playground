"""
Reproduce el escenario "COVID-19 Risk Groups" del generador de referencia IHTSDO
health-data-analytics (rama ui-prototyping, generator/README.md#covid-19-risk-groups),
AGREGADO sobre la MISMA población que ya generó generate_brca_omop.py en cdm_hospital
(no crea personas nuevas, no toca observation_period/BRCA1/tamoxifeno existentes).

Modelo (ground truth):
  40% de los pacientes (>15 años; en esta población ya son todos >30, así que el filtro de
  edad no descarta a nadie) entran al escenario. Cada uno cae en UNO de 10 grupos A-J con
  igual probabilidad (10% del universo elegible = ~4% del total cada uno):
    A: COVID-19 detected solamente
    B: COVID-19 detected + disease -> 2% neumonía -> 10% de esos muere
    C: Obesidad + COVID-19 detected + disease -> 20% neumonía -> 20% muere
    D: Diabetes + COVID-19 detected + disease -> 25% neumonía -> 25% muere
    E: Hipertensión + COVID-19 detected + disease (sin neumonía/muerte)
    F: COVID-19 pneumonia SOLAMENTE (sin detected/disease aparte) -> 18% muere
    G: Obesidad + diabetes + COVID-19 detected + disease -> 32% neumonía -> 32% muere
    H: Obesidad + hipertensión + COVID-19 detected + disease -> 28% neumonía -> 28% muere
    I: Diabetes + hipertensión + COVID-19 detected + disease -> 25% neumonía -> 25% muere
    J: Obesidad + diabetes + hipertensión + COVID-19 detected + disease -> 48% neumonía -> 48% muere

Mapeo SNOMED -> OMOP (vocab ya cargado, verificado antes de escribir esto):
  - COVID-19 detected  : Condition, 398447004 "Severe acute respiratory syndrome (disorder)"
                         (concept_id 320651, standard). El concepto que pide el generador de
                         referencia (1240581000000104, extensión UK) no es standard_concept en
                         nuestro vocab y no tiene "Maps to" — se reemplaza por este, que además
                         fue el código que se usó de facto para COVID-19 antes de que existiera
                         el concepto dedicado 840539006. Por ser Condition (no Observation), va
                         a condition_occurrence igual que "disease".
  - COVID-19 disease   : Condition, 840539006 "COVID-19" (concept_id 37311061, standard)
  - COVID-19 pneumonia : Condition, 882784691000119100 "Pneumonia caused by SARS-CoV-2"
                         (concept_id 3661408, standard)
  - Obesity            : Condition, 414916001 (concept_id 433736, standard) + descendientes
  - Diabetes mellitus  : Condition, 73211009 (concept_id 201820, standard) + descendientes
  - Hypertension       : Condition, 38341003 "Hypertensive disorder" (concept_id 316866, standard) + descendientes
  - Death              : tabla death de OMOP (no como Observation) — es lo correcto en CDM,
                         a diferencia del generador de referencia que usa el concepto
                         419099009 |Dead| como finding.

Uso (dentro de la imagen omop-eunomia-loader, que tiene psycopg2):
  docker run --rm --network omop-playground_default \
    -e DB_HOST=db -e DB_PORT=5432 -e DB_NAME=omop -e DB_USER=omop -e DB_PASS=omop \
    -e CDM_SCHEMA=cdm_hospital \
    -v $PWD/brca/generate_covid_omop.py:/gen.py omop-eunomia-loader python /gen.py
"""
import os, random
from datetime import date, timedelta
import psycopg2
from psycopg2.extras import execute_values

DB = dict(host=os.environ["DB_HOST"], port=os.environ["DB_PORT"], dbname=os.environ["DB_NAME"],
          user=os.environ["DB_USER"], password=os.environ["DB_PASS"])
SCHEMA = os.environ.get("CDM_SCHEMA", "cdm_hospital")
random.seed(43)  # distinto del seed de BRCA (42) para no correlacionar artificialmente los dos escenarios

# Conceptos ancla (OMOP concept_id) — todos Condition
COVID_DETECTED = 320651     # 398447004 "Severe acute respiratory syndrome"
COVID_DISEASE = 37311061    # Condition
COVID_PNEUMONIA = 3661408   # Condition
OBESITY = 433736            # Condition
DIABETES = 201820           # Condition
HYPERTENSION = 316866       # Condition

T_EHR = 32817  # type_concept_id genérico "EHR", mismo que usa generate_brca_omop.py

# Mismo período de observación fijo que generate_brca_omop.py (4 años hasta la misma fecha
# "hoy" sintética) — así los eventos COVID caen dentro del observation_period ya insertado.
TODAY = date(2026, 6, 26)
OP_START = TODAY - timedelta(days=4 * 365)

COMORBIDITIES = {
    "C": ["obesity"], "D": ["diabetes"], "E": ["hypertension"],
    "G": ["obesity", "diabetes"], "H": ["obesity", "hypertension"],
    "I": ["diabetes", "hypertension"], "J": ["obesity", "diabetes", "hypertension"],
}
# grupo -> (% que desarrolla neumonía, % de esos que muere)
PNEUMONIA = {
    "B": (2, 10), "C": (20, 20), "D": (25, 25),
    "G": (32, 32), "H": (28, 28), "I": (25, 25), "J": (48, 48),
}
GROUPS = "ABCDEFGHIJ"


def fetch_descendants(cur, ancestor, domain):
    """Descendientes standard (del dominio dado) + el propio concepto (fallback)."""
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

    pools = {
        "detected": fetch_descendants(cur, COVID_DETECTED, "Condition"),
        "disease": fetch_descendants(cur, COVID_DISEASE, "Condition"),
        "pneumonia": fetch_descendants(cur, COVID_PNEUMONIA, "Condition"),
        "obesity": fetch_descendants(cur, OBESITY, "Condition"),
        "diabetes": fetch_descendants(cur, DIABETES, "Condition"),
        "hypertension": fetch_descendants(cur, HYPERTENSION, "Condition"),
    }
    for k, v in pools.items():
        print(f"  pool {k}: {len(v)} concepto(s)")

    cur.execute(f"SELECT person_id FROM {SCHEMA}.person")
    person_ids = [r[0] for r in cur.fetchall()]

    cur.execute(f"SELECT COALESCE(MAX(condition_occurrence_id), 0) FROM {SCHEMA}.condition_occurrence")
    cid = cur.fetchone()[0]

    conditions, deaths = [], []
    group_counts = {g: 0 for g in GROUPS}
    pneumonia_count = death_count = 0

    for pid in person_ids:
        if not chance(40):
            continue
        group = random.choice(GROUPS)
        group_counts[group] += 1

        # Comorbilidades pre-existentes (fecha antes del episodio COVID).
        comorbid_date = OP_START + timedelta(days=random.randint(0, 3 * 365))
        for comorbidity in COMORBIDITIES.get(group, []):
            cid += 1
            conditions.append((cid, pid, random.choice(pools[comorbidity]), comorbid_date, T_EHR))

        covid_date = OP_START + timedelta(days=random.randint(3 * 365, 4 * 365 - 30))

        if group == "A":
            cid += 1
            conditions.append((cid, pid, random.choice(pools["detected"]), covid_date, T_EHR))
            continue

        if group == "F":
            # "COVID-19 pneumonia only": va directo a neumonía, sin detected/disease.
            cid += 1
            conditions.append((cid, pid, random.choice(pools["pneumonia"]), covid_date, T_EHR))
            pneumonia_count += 1
            if chance(18):
                death_count += 1
                deaths.append((pid, covid_date + timedelta(days=random.randint(1, 14)), T_EHR))
            continue

        # B, C, D, E, G, H, I, J: detected + disease siempre.
        cid += 1
        conditions.append((cid, pid, random.choice(pools["detected"]), covid_date, T_EHR))
        cid += 1
        conditions.append((cid, pid, random.choice(pools["disease"]), covid_date, T_EHR))

        pneumonia_pct, death_pct = PNEUMONIA.get(group, (0, 0))
        if pneumonia_pct and chance(pneumonia_pct):
            pneumonia_count += 1
            pneumonia_date = covid_date + timedelta(days=random.randint(3, 21))
            cid += 1
            conditions.append((cid, pid, random.choice(pools["pneumonia"]), pneumonia_date, T_EHR))
            if chance(death_pct):
                death_count += 1
                deaths.append((pid, pneumonia_date + timedelta(days=random.randint(1, 14)), T_EHR))

    total_in_scenario = sum(group_counts.values())
    print(f"Población total: {len(person_ids)} | entran al escenario COVID: {total_in_scenario} "
          f"({total_in_scenario / len(person_ids) * 100:.1f}%)")
    for g in GROUPS:
        print(f"  grupo {g}: {group_counts[g]}")
    print(f"Neumonía: {pneumonia_count} | muertes: {death_count}")

    print("Cargando en", SCHEMA, "...")
    if conditions:
        execute_values(cur, f"""INSERT INTO {SCHEMA}.condition_occurrence
            (condition_occurrence_id, person_id, condition_concept_id, condition_start_date,
             condition_type_concept_id) VALUES %s""", conditions, page_size=10000)
    if deaths:
        execute_values(cur, f"""INSERT INTO {SCHEMA}.death
            (person_id, death_date, death_type_concept_id) VALUES %s""", deaths, page_size=10000)
    conn.commit()
    print("Listo.")


if __name__ == "__main__":
    main()
