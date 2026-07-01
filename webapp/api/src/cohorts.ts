import { q, resolveDataset } from "./db.js";
import { resolveToIds } from "./resolve.js";
import { getConceptSet, type CsItem } from "./webapi.js";

// Dominio -> tabla CDM + columnas (whitelist). dateCol = fecha del evento (para edad al índice).
export const DOMAIN_TABLE: Record<string, { table: string; conceptCol: string; typeCol: string; dateCol: string }> = {
  Condition: { table: "condition_occurrence", conceptCol: "condition_concept_id", typeCol: "condition_type_concept_id", dateCol: "condition_start_date" },
  Drug: { table: "drug_exposure", conceptCol: "drug_concept_id", typeCol: "drug_type_concept_id", dateCol: "drug_exposure_start_date" },
  Procedure: { table: "procedure_occurrence", conceptCol: "procedure_concept_id", typeCol: "procedure_type_concept_id", dateCol: "procedure_date" },
  Measurement: { table: "measurement", conceptCol: "measurement_concept_id", typeCol: "measurement_type_concept_id", dateCol: "measurement_date" },
  Observation: { table: "observation", conceptCol: "observation_concept_id", typeCol: "observation_type_concept_id", dateCol: "observation_date" },
};

export const GENDER: Record<string, number> = { F: 8532, M: 8507 };

export interface EventCriterion {
  domain: keyof typeof DOMAIN_TABLE | string;
  savedConceptSetId?: number; // concept set guardado (WebAPI)
  items?: CsItem[]; // o expresión inline
  typeConceptIds?: number[]; // atributo: tipo (match exacto)
}

export interface CohortCriteria {
  dataset: string;
  gender?: "M" | "F" | "";
  minAge?: number;
  maxAge?: number;
  inclusion: EventCriterion[];
  exclusion?: EventCriterion[];
}

export async function criterionConceptIds(c: EventCriterion): Promise<number[]> {
  if (c.savedConceptSetId != null) {
    const cs = await getConceptSet(c.savedConceptSetId);
    return resolveToIds(cs.items);
  }
  return resolveToIds(c.items ?? []);
}

export async function runCohort(criteria: CohortCriteria) {
  const ds = resolveDataset(criteria.dataset);
  const schema = ds.cdmSchema;

  const inclusion = criteria.inclusion ?? [];

  const params: any[] = [];
  const push = (v: any) => `$${params.push(v)}`;

  // Criterio primario/de entrada = inclusion[0]. Define el evento índice (primera fecha).
  // Sin criterios de inclusión, la "cohorte base" es todo el dataset — no hay evento índice,
  // así que age (minAge/maxAge) no aplica en ese caso (los callers sin inclusion no lo mandan).
  let entryCte: string;
  let qualifiers: EventCriterion[];
  if (inclusion.length) {
    const primary = inclusion[0];
    const pdt = DOMAIN_TABLE[primary.domain];
    if (!pdt) throw new Error(`Dominio inválido: ${primary.domain}`);
    const primaryIds = await criterionConceptIds(primary);
    if (!primaryIds.length) throw new Error("El concept set del criterio de entrada resolvió vacío");
    let entryCond = `e.${pdt.conceptCol} = ANY(${push(primaryIds)}::bigint[])`;
    if (primary.typeConceptIds?.length) entryCond += ` AND e.${pdt.typeCol} = ANY(${push(primary.typeConceptIds)}::bigint[])`;
    entryCte = `entry AS (
      SELECT e.person_id, MIN(e.${pdt.dateCol}) AS index_date
      FROM ${schema}.${pdt.table} e WHERE ${entryCond} GROUP BY e.person_id
    )`;
    qualifiers = inclusion.slice(1);
  } else {
    entryCte = `entry AS (SELECT person_id, NULL::date AS index_date FROM ${schema}.person)`;
    qualifiers = [];
  }

  // edad AL EVENTO ÍNDICE (no "hoy"): year(index_date) - year_of_birth.
  const ageExpr = `(EXTRACT(YEAR FROM en.index_date) - p.year_of_birth)`;
  const clauses: string[] = [];
  if (criteria.gender && GENDER[criteria.gender]) clauses.push(`p.gender_concept_id = ${push(GENDER[criteria.gender])}`);
  if (criteria.minAge != null) clauses.push(`${ageExpr} >= ${push(criteria.minAge)}`);
  if (criteria.maxAge != null) clauses.push(`${ageExpr} <= ${push(criteria.maxAge)}`);

  const buildExists = async (c: EventCriterion, negate: boolean) => {
    const dt = DOMAIN_TABLE[c.domain];
    if (!dt) throw new Error(`Dominio inválido: ${c.domain}`);
    const ids = await criterionConceptIds(c);
    if (!ids.length) return negate ? "TRUE" : "FALSE";
    let cond = `e.${dt.conceptCol} = ANY(${push(ids)}::bigint[])`;
    if (c.typeConceptIds?.length) cond += ` AND e.${dt.typeCol} = ANY(${push(c.typeConceptIds)}::bigint[])`;
    return `${negate ? "NOT " : ""}EXISTS (SELECT 1 FROM ${schema}.${dt.table} e WHERE e.person_id = p.person_id AND ${cond})`;
  };

  // criterios de inclusión adicionales (calificadores) + exclusiones
  for (const c of qualifiers) clauses.push(await buildExists(c, false));
  for (const c of criteria.exclusion ?? []) clauses.push(await buildExists(c, true));

  const where = clauses.length ? `WHERE ${clauses.join("\n  AND ")}` : "";

  const sql = `
    WITH ${entryCte},
    cohort AS (
      SELECT p.person_id, p.gender_concept_id, ${ageExpr} AS age
      FROM ${schema}.person p
      JOIN entry en ON en.person_id = p.person_id
      ${where}
    )
    SELECT
      (SELECT COUNT(*) FROM cohort) AS total,
      gender_concept_id,
      (FLOOR(age / 10) * 10)::int AS decade,
      COUNT(*) AS n
    FROM cohort
    GROUP BY GROUPING SETS ((gender_concept_id), (FLOOR(age/10)*10))`;

  const rows = await q<any>(sql, params);
  const total = rows.length ? Number(rows[0].total) : 0;

  const byGender = rows
    .filter((r) => r.gender_concept_id != null)
    .map((r) => ({
      gender: r.gender_concept_id == 8532 ? "Female" : r.gender_concept_id == 8507 ? "Male" : "Other",
      n: Number(r.n),
    }));
  const byDecade = rows
    .filter((r) => r.gender_concept_id == null && r.decade != null)
    .map((r) => ({ decade: Number(r.decade), n: Number(r.n) }))
    .sort((a, b) => a.decade - b.decade);

  return { total, byGender, byDecade };
}
