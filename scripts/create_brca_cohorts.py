#!/usr/bin/env python3
"""
Crea las cohortes del escenario BRCA1/Tamoxifeno para la fuente OMOP 'BRCA':
  - Target:     BRCA1+ CON tamoxifeno
  - Comparator: BRCA1+ SIN tamoxifeno
  - Outcome:    Cáncer de mama
Ambos brazos entran por la medición BRCA1+ (mismo index date), y se separan por
una regla de inclusión sobre exposición a tamoxifeno (>=1 vs 0), en toda la ventana.

Uso: python3 scripts/create_brca_cohorts.py
"""
import json, urllib.request

WEBAPI = "http://localhost:8080/WebAPI"

def concept(cid, name, code, domain, vocab, cclass):
    return {"CONCEPT_ID": cid, "CONCEPT_NAME": name, "STANDARD_CONCEPT": "S",
            "STANDARD_CONCEPT_CAPTION": "Standard", "INVALID_REASON": "V",
            "INVALID_REASON_CAPTION": "Valid", "CONCEPT_CODE": code,
            "DOMAIN_ID": domain, "VOCABULARY_ID": vocab, "CONCEPT_CLASS_ID": cclass}

BRCA1   = concept(4135410, "BRCA1 gene mutation detected", "412734009", "Measurement", "SNOMED", "Clinical Finding")
TAMOX   = concept(1436678, "tamoxifen", "10324", "Drug", "RxNorm", "Ingredient")
BREASTCA = concept(4112853, "Malignant tumor of breast", "254837009", "Condition", "SNOMED", "Disorder")

def cset(cid, name, c):
    return {"id": cid, "name": name,
            "expression": {"items": [{"concept": c, "isExcluded": False,
                                       "includeDescendants": True, "includeMapped": False}]}}

def tamoxifen_rule(at_least):
    # Ventana abierta alrededor del index (toda la historia). Occurrence:
    #   at_least=True  -> Type 2 (al menos), Count 1
    #   at_least=False -> Type 0 (exactamente), Count 0
    return {
        "name": "Tamoxifen exposure" if at_least else "No tamoxifen exposure",
        "expression": {
            "Type": "ALL", "DemographicCriteriaList": [], "Groups": [],
            "CriteriaList": [{
                "Criteria": {"DrugExposure": {"CodesetId": 1}},
                "StartWindow": {"Start": {"Coeff": -1}, "End": {"Coeff": 1},
                                "UseIndexEnd": False, "UseEventEnd": False},
                "RestrictVisit": False, "IgnoreObservationPeriod": True,
                "Occurrence": {"Type": 2 if at_least else 0, "Count": 1 if at_least else 0,
                               "IsDistinct": False}
            }]
        }
    }

def brca_arm_expr(with_tamoxifen):
    return {
        "cdmVersionRange": ">=5.0.0",
        "ConceptSets": [cset(0, "BRCA1+", BRCA1), cset(1, "tamoxifen", TAMOX)],
        "PrimaryCriteria": {
            "CriteriaList": [{"Measurement": {"CodesetId": 0}}],
            "ObservationWindow": {"PriorDays": 0, "PostDays": 0},
            "PrimaryCriteriaLimit": {"Type": "First"},
        },
        "QualifiedLimit": {"Type": "First"}, "ExpressionLimit": {"Type": "First"},
        "InclusionRules": [tamoxifen_rule(with_tamoxifen)],
        "CensoringCriteria": [], "CollapseSettings": {"CollapseType": "ERA", "EraPad": 0},
        "CensorWindow": {},
    }

def breast_cancer_expr():
    return {
        "cdmVersionRange": ">=5.0.0",
        "ConceptSets": [cset(0, "breast cancer", BREASTCA)],
        "PrimaryCriteria": {
            "CriteriaList": [{"ConditionOccurrence": {"CodesetId": 0}}],
            "ObservationWindow": {"PriorDays": 0, "PostDays": 0},
            "PrimaryCriteriaLimit": {"Type": "First"},
        },
        "QualifiedLimit": {"Type": "First"}, "ExpressionLimit": {"Type": "First"},
        "InclusionRules": [], "CensoringCriteria": [],
        "CollapseSettings": {"CollapseType": "ERA", "EraPad": 0}, "CensorWindow": {},
    }

COHORTS = [
    ("[BRCA] BRCA1+ on tamoxifen", "BRCA1+ con al menos una exposición a tamoxifeno (target)", brca_arm_expr(True)),
    ("[BRCA] BRCA1+ no tamoxifen", "BRCA1+ sin exposición a tamoxifeno (comparator)", brca_arm_expr(False)),
    ("[BRCA] Breast cancer", "Primer cáncer de mama (outcome)", breast_cancer_expr()),
]

def post(path, body):
    req = urllib.request.Request(WEBAPI + path, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req) as r:
        return json.load(r)

def main():
    for name, desc, expr in COHORTS:
        res = post("/cohortdefinition/", {"name": name, "description": desc,
                                          "expressionType": "SIMPLE_EXPRESSION", "expression": expr})
        print(f"  creada id={res['id']}  '{res['name']}'")

if __name__ == "__main__":
    main()
