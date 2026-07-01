import { q, resolveDataset } from "./db.js";
import { DOMAIN_TABLE, GENDER, criterionConceptIds, type EventCriterion } from "./cohorts.js";

// "Group Comparison" (reproduce el "Patient Groups" de Snolytical):
// - cohorte base: género + requirements (criterios de evento)
// - grupos: cada grupo = base ∩ criterio; opción "all other patients" (complemento)
// - outcomes: medidos por grupo (count + %)

export interface NamedCriterion extends EventCriterion {
  name: string;
}

export interface GroupComparisonReq {
  dataset: string;
  gender?: "M" | "F" | "";
  baseInclusion?: EventCriterion[];
  groups: NamedCriterion[];
  includeOthers?: boolean;
  outcomes?: NamedCriterion[];
}

type Resolved = { name?: string; dt: (typeof DOMAIN_TABLE)[string]; ids: number[] };

export async function runGroupComparison(req: GroupComparisonReq) {
  const ds = resolveDataset(req.dataset);
  const schema = ds.cdmSchema;

  const resolveCrit = async (c: EventCriterion): Promise<Resolved> => {
    const dt = DOMAIN_TABLE[c.domain];
    if (!dt) throw new Error(`Dominio inválido: ${c.domain}`);
    return { dt, ids: await criterionConceptIds(c) };
  };

  const baseIncl = await Promise.all((req.baseInclusion ?? []).map(resolveCrit));
  const groups: Resolved[] = await Promise.all(
    (req.groups ?? []).map(async (g) => ({ name: g.name, ...(await resolveCrit(g)) }))
  );
  const outcomes: Resolved[] = await Promise.all(
    (req.outcomes ?? []).map(async (o) => ({ name: o.name, ...(await resolveCrit(o)) }))
  );

  const existsSql = (r: Resolved, personRef: string, push: (v: any) => string, negate = false) => {
    if (!r.ids.length) return negate ? "TRUE" : "FALSE";
    return `${negate ? "NOT " : ""}EXISTS (SELECT 1 FROM ${schema}.${r.dt.table} e WHERE e.person_id = ${personRef} AND e.${r.dt.conceptCol} = ANY(${push(r.ids)}::bigint[]))`;
  };

  const baseClauses = (push: (v: any) => string) => {
    const cl: string[] = [];
    if (req.gender && GENDER[req.gender]) cl.push(`p.gender_concept_id = ${push(GENDER[req.gender])}`);
    for (const b of baseIncl) cl.push(existsSql(b, "p.person_id", push));
    return cl;
  };

  // conteo de la cohorte base
  {
    const params: any[] = [];
    const push = (v: any) => `$${params.push(v)}`;
    const cl = baseClauses(push);
    const where = cl.length ? `WHERE ${cl.join(" AND ")}` : "";
    var baseCount = Number((await q<any>(`SELECT COUNT(*) n FROM ${schema}.person p ${where}`, params))[0].n);
  }

  // por cada grupo (y opcional "others"): tamaño + conteo por outcome
  const groupDefs: { name: string; membership: (push: (v: any) => string) => string }[] = groups.map((g) => ({
    name: g.name!,
    membership: (push) => existsSql(g, "p.person_id", push),
  }));
  if (req.includeOthers && groups.length) {
    groupDefs.push({
      name: "All other patients",
      membership: (push) => groups.map((g) => existsSql(g, "p.person_id", push, true)).join(" AND "),
    });
  }

  const resultGroups = [];
  for (const gd of groupDefs) {
    const params: any[] = [];
    const push = (v: any) => `$${params.push(v)}`;
    const where = [...baseClauses(push), gd.membership(push)].filter(Boolean).join("\n      AND ");
    const outCols = outcomes.map((o, i) => `(SELECT COUNT(*) FROM grp WHERE ${existsSql(o, "grp.person_id", push)}) AS o${i}`);
    const sql = `
      WITH grp AS (SELECT p.person_id FROM ${schema}.person p WHERE ${where})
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
