import { q, resolveDataset } from "./db.js";
import { resolveToIds } from "./resolve.js";
import { getConceptSet, type CsItem } from "./webapi.js";

// Dominio -> tabla CDM + columnas (whitelist). dateCol = fecha del evento (para edad al índice).
// "Death" no es una tabla OMOP con concept_id de evento (la tabla death real solo tiene
// cause_concept_id, opcional) — apunta a la vista adaptadora death_occurrence
// (config/death_occurrence_view.sql), que expone un concept_id constante (DEATH_CONCEPT_ID)
// para que encaje con la misma forma EXISTS/temporal que usan report.ts/treatment-effect.ts/
// longitudinal.ts para los demás dominios, sin necesitar cambios ahí.
export const DOMAIN_TABLE: Record<string, { table: string; conceptCol: string; typeCol: string; dateCol: string }> = {
  Condition: { table: "condition_occurrence", conceptCol: "condition_concept_id", typeCol: "condition_type_concept_id", dateCol: "condition_start_date" },
  Drug: { table: "drug_exposure", conceptCol: "drug_concept_id", typeCol: "drug_type_concept_id", dateCol: "drug_exposure_start_date" },
  Procedure: { table: "procedure_occurrence", conceptCol: "procedure_concept_id", typeCol: "procedure_type_concept_id", dateCol: "procedure_date" },
  Measurement: { table: "measurement", conceptCol: "measurement_concept_id", typeCol: "measurement_type_concept_id", dateCol: "measurement_date" },
  Observation: { table: "observation", conceptCol: "observation_concept_id", typeCol: "observation_type_concept_id", dateCol: "observation_date" },
  Death: { table: "death_occurrence", conceptCol: "death_concept_id", typeCol: "death_type_concept_id", dateCol: "death_date" },
};

// 434489 = "Dead" (SNOMED 419099009) — mismo concepto que emite death_occurrence y que ya
// usa el concept set "Death" preexistente.
export const DEATH_CONCEPT_ID = 434489;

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
  // "Death" no usa concept set — es un criterio especial, siempre el mismo sentinel.
  if (c.domain === "Death") return [DEATH_CONCEPT_ID];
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

  const cohortCte = `WITH ${entryCte},
    cohort AS (
      SELECT p.person_id, p.gender_concept_id, ${ageExpr} AS age
      FROM ${schema}.person p
      JOIN entry en ON en.person_id = p.person_id
      ${where}
    )`;

  const sql = `
    ${cohortCte}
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

  // Caracterización: top 10 códigos por dominio entre TODOS los eventos de los pacientes de la
  // cohorte (no solo los criterios usados para definirla) — igual patrón que el dashboard de
  // Datasets, para ver qué más tienen en común estos pacientes.
  const topCodes: Record<string, { conceptId: number; conceptName: string; vocabularyId: string; conceptCode: string; count: number }[]> = {};
  if (total > 0) {
    for (const [domain, dt] of Object.entries(DOMAIN_TABLE)) {
      const codeRows = await q<any>(
        `${cohortCte}
        SELECT e.${dt.conceptCol} AS concept_id, c.concept_name, c.vocabulary_id, c.concept_code, COUNT(*) AS n
        FROM ${schema}.${dt.table} e
        JOIN cohort ON cohort.person_id = e.person_id
        JOIN vocab.concept c ON c.concept_id = e.${dt.conceptCol}
        GROUP BY e.${dt.conceptCol}, c.concept_name, c.vocabulary_id, c.concept_code
        ORDER BY n DESC
        LIMIT 10`,
        params
      );
      topCodes[domain] = codeRows.map((r) => ({
        conceptId: Number(r.concept_id),
        conceptName: r.concept_name,
        vocabularyId: r.vocabulary_id,
        conceptCode: r.concept_code,
        count: Number(r.n),
      }));
    }
  } else {
    for (const domain of Object.keys(DOMAIN_TABLE)) topCodes[domain] = [];
  }

  // Códigos ya inactivos que "pegan" en alguno de los CRITERIOS DE INCLUSIÓN usados para
  // definir la cohorte (entry event + calificadores) — no en exclusiones: los miembros de la
  // cohorte por definición no tienen eventos que matcheen una exclusión (ni en su forma activa
  // ni en la inactiva, es un NOT EXISTS), así que ahí siempre daría cero.
  // resolveToIds ya expande vía concept_ancestor SIN filtrar standard/invalid (así matchea Atlas),
  // así que la lista de ids de un criterio puede incluir concept_ids hoy retirados — esto muestra
  // cuáles, cuántos eventos reales los usan, y el reemplazo vigente (relación histórica
  // same_as/was_a/poss_eq/replaced_by) cuando existe.
  interface InactiveCriterionHit {
    criterionName: string;
    domain: string;
    conceptId: number;
    conceptName: string;
    vocabularyId: string;
    conceptCode: string;
    invalidReason: string;
    count: number;
    replacementConceptId: number | null;
    replacementConceptName: string | null;
  }
  const inactiveCodes: InactiveCriterionHit[] = [];
  let inactivePatientCount = 0;
  if (total > 0) {
    const affectedByCriterion: { dt: (typeof DOMAIN_TABLE)[string]; inactiveIds: number[] }[] = [];

    for (const c of inclusion) {
      const dt = DOMAIN_TABLE[c.domain];
      if (!dt) continue;
      const ids = await criterionConceptIds(c);
      if (!ids.length) continue;

      const invalidRows = await q<{ concept_id: number }>(
        `SELECT concept_id FROM vocab.concept WHERE concept_id = ANY($1::bigint[]) AND invalid_reason IS NOT NULL`,
        [ids]
      );
      const inactiveIds = invalidRows.map((r) => Number(r.concept_id));
      if (!inactiveIds.length) continue;

      const hitParams = [...params, inactiveIds];
      const hitRows = await q<any>(
        `${cohortCte}
        SELECT e.${dt.conceptCol} AS concept_id, c.concept_name, c.vocabulary_id, c.concept_code, c.invalid_reason,
               COUNT(*) AS n, repl.concept_id AS replacement_id, repl.concept_name AS replacement_name
        FROM ${schema}.${dt.table} e
        JOIN cohort ON cohort.person_id = e.person_id
        JOIN vocab.concept c ON c.concept_id = e.${dt.conceptCol}
        LEFT JOIN LATERAL (
          SELECT c2.concept_id, c2.concept_name
          FROM vocab.concept_relationship cr
          JOIN vocab.concept c2 ON c2.concept_id = cr.concept_id_2
          WHERE cr.concept_id_1 = c.concept_id
            AND cr.relationship_id IN ('Concept replaced by', 'Concept same_as to', 'Concept was_a to', 'Concept poss_eq to')
            AND cr.invalid_reason IS NULL
          LIMIT 1
        ) repl ON true
        WHERE e.${dt.conceptCol} = ANY($${hitParams.length}::bigint[])
        GROUP BY e.${dt.conceptCol}, c.concept_name, c.vocabulary_id, c.concept_code, c.invalid_reason, repl.concept_id, repl.concept_name
        ORDER BY n DESC`,
        hitParams
      );
      const criterionName = c.conceptSetName ?? c.domain;
      for (const r of hitRows) {
        inactiveCodes.push({
          criterionName,
          domain: c.domain,
          conceptId: Number(r.concept_id),
          conceptName: r.concept_name,
          vocabularyId: r.vocabulary_id,
          conceptCode: r.concept_code,
          invalidReason: r.invalid_reason,
          count: Number(r.n),
          replacementConceptId: r.replacement_id != null ? Number(r.replacement_id) : null,
          replacementConceptName: r.replacement_name ?? null,
        });
      }
      affectedByCriterion.push({ dt, inactiveIds });
    }

    if (affectedByCriterion.length) {
      const affParams: any[] = [...params];
      const affPush = (v: any) => `$${affParams.push(v)}`;
      const affectedParts = affectedByCriterion.map(
        ({ dt, inactiveIds }) =>
          `SELECT e.person_id FROM ${schema}.${dt.table} e
           JOIN cohort ON cohort.person_id = e.person_id
           WHERE e.${dt.conceptCol} = ANY(${affPush(inactiveIds)}::bigint[])`
      );
      const affectedRow = (
        await q<any>(`${cohortCte} SELECT COUNT(DISTINCT person_id) AS n FROM (${affectedParts.join(" UNION ALL ")}) affected`, affParams)
      )[0];
      inactivePatientCount = Number(affectedRow.n);
    }
    inactiveCodes.sort((a, b) => b.count - a.count);
  }

  return { total, byGender, byDecade, topCodes, inactiveCodes, inactivePatientCount };
}
