import { q, resolveDataset } from "./db.js";
import { DOMAIN_TABLE, GENDER, criterionConceptIds, type EventCriterion } from "./cohorts.js";

// "Treatment Effect": cohorte base (con fecha índice, igual que Cohorts) → tratamientos (exposición)
// → outcomes medidos SOLO si ocurren después de la fecha índice. A diferencia de Group Comparison
// (atemporal, "≥1 evento que matchea"), acá el orden temporal exposición→outcome sí importa — y, a
// diferencia del "Subsequent Outcomes" original de Snolytical (que en la práctica no exige nada por
// falta de cota inferior, y deja sin fecha índice a "all other patients"), acá se usa LA MISMA fecha
// índice para todos los grupos: la entrada a la cohorte base (primer requirement).

export interface NamedCriterion extends EventCriterion {
  name: string;
}

export interface TreatmentEffectReq {
  dataset: string;
  gender?: "M" | "F" | "";
  baseInclusion: EventCriterion[];
  treatments: NamedCriterion[];
  includeOthers?: boolean;
  outcomes: NamedCriterion[];
  design?: TreatmentEffectDesign;
}

type Resolved = { name?: string; dt: (typeof DOMAIN_TABLE)[string]; ids: number[] };

export interface TreatmentEffectDesign {
  type: "base-index" | "new-user-active-comparator";
  enabled: boolean;
  washoutDays?: number;
  priorObservationDays?: number;
  riskWindowStartDays?: number;
  riskWindowEndDays?: number;
  excludePriorOutcome?: boolean;
}

export async function runTreatmentEffect(req: TreatmentEffectReq) {
  const ds = resolveDataset(req.dataset);
  const schema = ds.cdmSchema;

  const resolveCrit = async (c: EventCriterion): Promise<Resolved> => {
    const dt = DOMAIN_TABLE[c.domain];
    if (!dt) throw new Error(`Dominio inválido: ${c.domain}`);
    return { dt, ids: await criterionConceptIds(c) };
  };

  const treatments: Resolved[] = await Promise.all(
    (req.treatments ?? []).map(async (t) => ({ name: t.name, ...(await resolveCrit(t)) }))
  );
  const outcomes: Resolved[] = await Promise.all(
    (req.outcomes ?? []).map(async (o) => ({ name: o.name, ...(await resolveCrit(o)) }))
  );

  if (req.design?.enabled && req.design.type === "new-user-active-comparator") {
    return runNewUserActiveComparator(req, schema, treatments, outcomes, resolveCrit);
  }

  const baseInclusion = req.baseInclusion ?? [];
  if (!baseInclusion.length) {
    throw new Error("Treatment Effect requiere al menos un requirement en la cohorte base (define la fecha índice).");
  }

  // Fecha índice = primera ocurrencia del PRIMER requirement de la cohorte base (mismo criterio de
  // "entry event" que ya usa runCohort en cohorts.ts). El resto de los requirements son calificadores
  // atemporales (EXISTS), igual que ahí.
  const primary = await resolveCrit(baseInclusion[0]);
  if (!primary.ids.length) throw new Error("El concept set del requirement de entrada resolvió vacío");
  const qualifiers = await Promise.all(baseInclusion.slice(1).map(resolveCrit));

  const existsSql = (r: Resolved, personRef: string, push: (v: any) => string, negate = false) => {
    if (!r.ids.length) return negate ? "TRUE" : "FALSE";
    return `${negate ? "NOT " : ""}EXISTS (SELECT 1 FROM ${schema}.${r.dt.table} e WHERE e.person_id = ${personRef} AND e.${r.dt.conceptCol} = ANY(${push(r.ids)}::bigint[]))`;
  };

  // Outcome "subsecuente": solo cuenta si su fecha es POSTERIOR a la fecha índice de esa persona.
  const existsSqlAfterIndex = (r: Resolved, personRef: string, indexRef: string, push: (v: any) => string) => {
    if (!r.ids.length) return "FALSE";
    return `EXISTS (SELECT 1 FROM ${schema}.${r.dt.table} e WHERE e.person_id = ${personRef} AND e.${r.dt.conceptCol} = ANY(${push(r.ids)}::bigint[]) AND e.${r.dt.dateCol} > ${indexRef})`;
  };

  const buildEntryCte = (push: (v: any) => string) => `entry AS (
      SELECT e.person_id, MIN(e.${primary.dt.dateCol}) AS index_date
      FROM ${schema}.${primary.dt.table} e
      WHERE e.${primary.dt.conceptCol} = ANY(${push(primary.ids)}::bigint[])
      GROUP BY e.person_id
    )`;

  const baseClauses = (push: (v: any) => string) => {
    const cl: string[] = [];
    if (req.gender && GENDER[req.gender]) cl.push(`p.gender_concept_id = ${push(GENDER[req.gender])}`);
    for (const qual of qualifiers) cl.push(existsSql(qual, "p.person_id", push));
    return cl;
  };

  // conteo de la cohorte base (personas con la fecha índice + calificadores + género)
  {
    const params: any[] = [];
    const push = (v: any) => `$${params.push(v)}`;
    const where = baseClauses(push);
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    var baseCount = Number(
      (
        await q<any>(
          `WITH ${buildEntryCte(push)}
           SELECT COUNT(*) n FROM ${schema}.person p JOIN entry en ON en.person_id = p.person_id ${whereSql}`,
          params
        )
      )[0].n
    );
  }

  // por cada tratamiento (y opcional "others"): tamaño + outcomes subsecuentes a la fecha índice
  const groupDefs: { name: string; membership: (push: (v: any) => string) => string }[] = treatments.map((t) => ({
    name: t.name!,
    membership: (push) => existsSql(t, "p.person_id", push),
  }));
  if (req.includeOthers && treatments.length) {
    groupDefs.push({
      name: "All other patients",
      membership: (push) => treatments.map((t) => existsSql(t, "p.person_id", push, true)).join(" AND "),
    });
  }

  const resultGroups = [];
  for (const gd of groupDefs) {
    const params: any[] = [];
    const push = (v: any) => `$${params.push(v)}`;
    const where = [...baseClauses(push), gd.membership(push)].filter(Boolean).join("\n        AND ");
    const outCols = outcomes.map(
      (o, i) => `(SELECT COUNT(*) FROM grp WHERE ${existsSqlAfterIndex(o, "grp.person_id", "grp.index_date", push)}) AS o${i}`
    );
    const sql = `
      WITH ${buildEntryCte(push)},
      grp AS (
        SELECT p.person_id, en.index_date
        FROM ${schema}.person p JOIN entry en ON en.person_id = p.person_id
        WHERE ${where}
      )
      SELECT (SELECT COUNT(*) FROM grp) AS n${outCols.length ? ", " + outCols.join(", ") : ""}`;
    const row = (await q<any>(sql, params))[0];
    const n = Number(row.n);
    resultGroups.push({
      name: gd.name,
      patientCount: n,
      outcomeCounts: outcomes.map((o, i) => {
        const c = Number(row[`o${i}`]);
        return { name: o.name!, count: c, pct: n ? Math.round((c / n) * 1000) / 10 : 0 };
      }),
    });
  }

  return {
    basePatientCount: baseCount,
    outcomes: outcomes.map((o) => o.name!),
    groups: resultGroups,
  };
}

async function runNewUserActiveComparator(
  req: TreatmentEffectReq,
  schema: string,
  treatments: Resolved[],
  outcomes: Resolved[],
  resolveCrit: (c: EventCriterion) => Promise<Resolved>
) {
  if (!treatments.length) throw new Error("New-user active-comparator design requiere tratamientos.");
  if (!outcomes.length) throw new Error("New-user active-comparator design requiere outcomes.");
  if (req.includeOthers) throw new Error("New-user active-comparator design no usa grupo 'All other patients'.");
  const treatmentTable = treatments[0].dt.table;
  const treatmentConceptCol = treatments[0].dt.conceptCol;
  const treatmentDateCol = treatments[0].dt.dateCol;
  if (!treatments.every((t) => t.dt.table === treatmentTable && t.dt.conceptCol === treatmentConceptCol && t.dt.dateCol === treatmentDateCol)) {
    throw new Error("New-user active-comparator design requiere tratamientos del mismo dominio.");
  }

  const design = req.design ?? { type: "new-user-active-comparator", enabled: true };
  const washoutDays = Math.max(0, Number(design.washoutDays ?? 365));
  const priorObservationDays = Math.max(0, Number(design.priorObservationDays ?? 365));
  const riskWindowStartDays = Math.max(0, Number(design.riskWindowStartDays ?? 0));
  const riskWindowEndDays = Math.max(riskWindowStartDays, Number(design.riskWindowEndDays ?? 1095));
  const allTreatmentIds = [...new Set(treatments.flatMap((t) => t.ids))];
  const baseQualifiers = await Promise.all((req.baseInclusion ?? []).map(resolveCrit));

  const pushParams = () => {
    const params: any[] = [];
    const push = (v: any) => `$${params.push(v)}`;
    return { params, push };
  };

  const existsSql = (r: Resolved, personRef: string, push: (v: any) => string) => {
    if (!r.ids.length) return "FALSE";
    return `EXISTS (SELECT 1 FROM ${schema}.${r.dt.table} e WHERE e.person_id = ${personRef} AND e.${r.dt.conceptCol} = ANY(${push(r.ids)}::bigint[]))`;
  };

  const designClauses = (push: (v: any) => string) => {
    const clauses: string[] = [];
    if (req.gender && GENDER[req.gender]) clauses.push(`p.gender_concept_id = ${push(GENDER[req.gender])}`);
    for (const qual of baseQualifiers) clauses.push(existsSql(qual, "p.person_id", push));
    if (priorObservationDays > 0) {
      clauses.push(`EXISTS (
        SELECT 1 FROM ${schema}.observation_period op
        WHERE op.person_id = p.person_id
          AND op.observation_period_start_date <= entry.index_date - (${push(priorObservationDays)}::int * INTERVAL '1 day')
          AND op.observation_period_end_date >= entry.index_date
      )`);
    }
    if (washoutDays > 0) {
      clauses.push(`NOT EXISTS (
        SELECT 1 FROM ${schema}.${treatmentTable} prior
        WHERE prior.person_id = p.person_id
          AND prior.${treatmentConceptCol} = ANY(${push(allTreatmentIds)}::bigint[])
          AND prior.${treatmentDateCol} < entry.index_date
          AND prior.${treatmentDateCol} >= entry.index_date - (${push(washoutDays)}::int * INTERVAL '1 day')
      )`);
    }
    if (design.excludePriorOutcome !== false) {
      for (const outcome of outcomes) {
        clauses.push(`NOT EXISTS (
          SELECT 1 FROM ${schema}.${outcome.dt.table} prior_outcome
          WHERE prior_outcome.person_id = p.person_id
            AND prior_outcome.${outcome.dt.conceptCol} = ANY(${push(outcome.ids)}::bigint[])
            AND prior_outcome.${outcome.dt.dateCol} < entry.index_date
        )`);
      }
    }
    return clauses;
  };

  const outcomeSql = (o: Resolved, personRef: string, indexRef: string, push: (v: any) => string) => {
    if (!o.ids.length) return "FALSE";
    return `EXISTS (
      SELECT 1 FROM ${schema}.${o.dt.table} e
      WHERE e.person_id = ${personRef}
        AND e.${o.dt.conceptCol} = ANY(${push(o.ids)}::bigint[])
        AND e.${o.dt.dateCol} >= ${indexRef} + (${push(riskWindowStartDays)}::int * INTERVAL '1 day')
        AND e.${o.dt.dateCol} <= ${indexRef} + (${push(riskWindowEndDays)}::int * INTERVAL '1 day')
    )`;
  };

  const resultGroups = [];
  const baseUnionParts: string[] = [];
  const baseParams: any[] = [];
  const basePush = (v: any) => `$${baseParams.push(v)}`;

  for (const t of treatments) {
    const { params, push } = pushParams();
    const clauses = designClauses(push);
    const where = clauses.length ? `AND ${clauses.join("\n          AND ")}` : "";
    const outCols = outcomes.map(
      (o, i) => `(SELECT COUNT(*) FROM grp WHERE ${outcomeSql(o, "grp.person_id", "grp.index_date", push)}) AS o${i}`
    );
    const sql = `
      WITH entry AS (
        SELECT e.person_id, MIN(e.${t.dt.dateCol}) AS index_date
        FROM ${schema}.${t.dt.table} e
        WHERE e.${t.dt.conceptCol} = ANY(${push(t.ids)}::bigint[])
        GROUP BY e.person_id
      ),
      grp AS (
        SELECT p.person_id, entry.index_date
        FROM ${schema}.person p
        JOIN entry ON entry.person_id = p.person_id
        WHERE TRUE
          ${where}
      )
      SELECT (SELECT COUNT(*) FROM grp) AS n${outCols.length ? ", " + outCols.join(", ") : ""}`;
    const row = (await q<any>(sql, params))[0];
    const n = Number(row.n);
    resultGroups.push({
      name: t.name!,
      patientCount: n,
      outcomeCounts: outcomes.map((o, i) => {
        const c = Number(row[`o${i}`]);
        return { name: o.name!, count: c, pct: n ? Math.round((c / n) * 1000) / 10 : 0 };
      }),
    });

    const baseClauses = designClauses(basePush);
    baseUnionParts.push(`
      SELECT p.person_id
      FROM (
        SELECT e.person_id, MIN(e.${t.dt.dateCol}) AS index_date
        FROM ${schema}.${t.dt.table} e
        WHERE e.${t.dt.conceptCol} = ANY(${basePush(t.ids)}::bigint[])
        GROUP BY e.person_id
      ) entry
      JOIN ${schema}.person p ON p.person_id = entry.person_id
      WHERE TRUE ${baseClauses.length ? `AND ${baseClauses.join(" AND ")}` : ""}
    `);
  }

  const baseCount = Number(
    (
      await q<any>(
        `WITH eligible AS (${baseUnionParts.join("\nUNION\n")})
         SELECT COUNT(DISTINCT person_id) AS n FROM eligible`,
        baseParams
      )
    )[0].n
  );

  return {
    basePatientCount: baseCount,
    outcomes: outcomes.map((o) => o.name!),
    groups: resultGroups,
  };
}
