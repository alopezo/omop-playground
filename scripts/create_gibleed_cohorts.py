#!/usr/bin/env python3
"""
Crea en WebAPI las 3 cohortes del estudio clasico de Eunomia/GiBleed:
  - Target:     nuevos usuarios de celecoxib (COX-2 selectivo)
  - Comparator: nuevos usuarios de diclofenac (AINE no selectivo)
  - Outcome:    primer sangrado gastrointestinal (GI bleed)

"Nuevo usuario" = primera exposicion al fármaco con 365 días de observación previa.
Usa concept sets con includeDescendants para capturar todos los productos del ingrediente.

Uso: python3 scripts/create_gibleed_cohorts.py
"""
import json, urllib.request

WEBAPI = "http://localhost:8080/WebAPI"

def concept(cid, name, code, domain, vocab, cclass):
    return {
        "CONCEPT_ID": cid, "CONCEPT_NAME": name,
        "STANDARD_CONCEPT": "S", "STANDARD_CONCEPT_CAPTION": "Standard",
        "INVALID_REASON": "V", "INVALID_REASON_CAPTION": "Valid",
        "CONCEPT_CODE": code, "DOMAIN_ID": domain,
        "VOCABULARY_ID": vocab, "CONCEPT_CLASS_ID": cclass,
    }

CELECOXIB  = concept(1118084, "celecoxib", "140587", "Drug", "RxNorm", "Ingredient")
DICLOFENAC = concept(1124300, "diclofenac", "3355", "Drug", "RxNorm", "Ingredient")
GIBLEED    = concept(192671, "Gastrointestinal hemorrhage", "74474003", "Condition", "SNOMED", "Disorder")

def concept_set(name, c):
    return {"id": 0, "name": name, "expression": {"items": [
        {"concept": c, "isExcluded": False, "includeDescendants": True, "includeMapped": False}
    ]}}

def drug_new_user_expr(name, c, prior_days=365):
    return {
        "cdmVersionRange": ">=5.0.0",
        "ConceptSets": [concept_set(name, c)],
        "PrimaryCriteria": {
            "CriteriaList": [{"DrugExposure": {"CodesetId": 0}}],
            "ObservationWindow": {"PriorDays": prior_days, "PostDays": 0},
            "PrimaryCriteriaLimit": {"Type": "First"},
        },
        "QualifiedLimit": {"Type": "First"},
        "ExpressionLimit": {"Type": "First"},
        "InclusionRules": [],
        "CensoringCriteria": [],
        "CollapseSettings": {"CollapseType": "ERA", "EraPad": 0},
        "CensorWindow": {},
    }

def condition_expr(name, c):
    return {
        "cdmVersionRange": ">=5.0.0",
        "ConceptSets": [concept_set(name, c)],
        "PrimaryCriteria": {
            "CriteriaList": [{"ConditionOccurrence": {"CodesetId": 0}}],
            "ObservationWindow": {"PriorDays": 0, "PostDays": 0},
            "PrimaryCriteriaLimit": {"Type": "First"},
        },
        "QualifiedLimit": {"Type": "First"},
        "ExpressionLimit": {"Type": "First"},
        "InclusionRules": [],
        "CensoringCriteria": [],
        "CollapseSettings": {"CollapseType": "ERA", "EraPad": 0},
        "CensorWindow": {},
    }

COHORTS = [
    ("[GiBleed] New users of celecoxib",
     "Primera exposición a celecoxib con 365d de observación previa (target)",
     drug_new_user_expr("celecoxib", CELECOXIB)),
    ("[GiBleed] New users of diclofenac",
     "Primera exposición a diclofenac con 365d de observación previa (comparator)",
     drug_new_user_expr("diclofenac", DICLOFENAC)),
    ("[GiBleed] Gastrointestinal hemorrhage",
     "Primer sangrado gastrointestinal (outcome)",
     condition_expr("GI bleed", GIBLEED)),
]

def post(path, body):
    req = urllib.request.Request(
        WEBAPI + path,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req) as r:
        return json.load(r)

def main():
    for name, desc, expr in COHORTS:
        dto = {
            "name": name,
            "description": desc,
            "expressionType": "SIMPLE_EXPRESSION",
            "expression": expr,
        }
        res = post("/cohortdefinition/", dto)
        print(f"  creada id={res['id']}  '{res['name']}'")

if __name__ == "__main__":
    main()
