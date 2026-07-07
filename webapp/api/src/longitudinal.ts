import { q, resolveDataset } from "./db.js";
import { DOMAIN_TABLE, GENDER, criterionConceptIds, type EventCriterion } from "./cohorts.js";

// "Longitudinal": cohorte base (género + requirements) → incidencia o prevalencia de cada evento
// trackeado, bucketeada en el tiempo. Reproduce el módulo "Longitudinal" de Snolytical.

export type Granularity = "year" | "month" | "day";

export interface NamedCriterion extends EventCriterion {
  name: string;
}

// Rango de fechas real del dataset (min/max entre todas las tablas de dominio) — para que el UI
// pueda arrancar el período con datos en vez de un rango fijo que puede no pisar ningún evento.
export async function datasetDateRange(datasetKey: string): Promise<{ minDate: string | null; maxDate: string | null }> {
  const ds = resolveDataset(datasetKey);
  const schema = ds.cdmSchema;
  const parts = Object.values(DOMAIN_TABLE).map((dt) => `SELECT ${dt.dateCol} AS d FROM ${schema}.${dt.table}`);
  const rows = await q<any>(`SELECT MIN(d)::text AS min_date, MAX(d)::text AS max_date FROM (${parts.join(" UNION ALL ")}) t`);
  return { minDate: rows[0]?.min_date ?? null, maxDate: rows[0]?.max_date ?? null };
}

export interface DatasetSummary {
  personCount: number;
  dateRange: { minDate: string | null; maxDate: string | null };
  domainCounts: Record<string, number>;
  genderCounts: { gender: string; n: number }[];
  ageBuckets: { decade: number; n: number }[];
  ageRefYear: number;
  topCodes: Record<string, { conceptId: number; conceptName: string; vocabularyId: string; conceptCode: string; count: number }[]>;
  longitudinal: {
    zeroEventPatients: number;
    singleEventPatients: number;
    multiEventPatients: number;
    avgEventsPerActivePatient: number;
    maxEventsForOnePatient: number;
  };
}

// Dashboard descriptivo de un dataset: conteos por dominio + cuántos pacientes tienen 0/1/2+
// eventos clínicos en total (esto último para saber si el dataset es realmente "longitudinal"
// por paciente o son mayormente eventos puntuales — ver el caso del dataset Danish, donde
// ningún paciente tiene más de un evento).
export async function datasetSummary(datasetKey: string): Promise<DatasetSummary> {
  const ds = resolveDataset(datasetKey);
  const schema = ds.cdmSchema;

  const personCount = Number((await q<any>(`SELECT COUNT(*) n FROM ${schema}.person`))[0].n);

  const domainCounts: Record<string, number> = {};
  for (const [domain, dt] of Object.entries(DOMAIN_TABLE)) {
    domainCounts[domain] = Number((await q<any>(`SELECT COUNT(*) n FROM ${schema}.${dt.table}`))[0].n);
  }

  const dateRange = await datasetDateRange(datasetKey);

  // Género y edad no tienen "evento índice" acá (es todo el dataset, no una cohorte) — se usa
  // como referencia el año del dato más reciente del dataset, igual de arbitrario que "hoy" pero
  // estable y consistente con dateRange ya mostrado arriba en el dashboard.
  const ageRefYear = dateRange.maxDate ? new Date(dateRange.maxDate).getUTCFullYear() : new Date().getUTCFullYear();
  const demoRows = await q<any>(`
    SELECT gender_concept_id, (FLOOR((${ageRefYear} - year_of_birth) / 10) * 10)::int AS decade, COUNT(*) AS n
    FROM ${schema}.person
    GROUP BY GROUPING SETS ((gender_concept_id), (FLOOR((${ageRefYear} - year_of_birth) / 10) * 10))
  `);
  const genderCounts = demoRows
    .filter((r) => r.gender_concept_id != null)
    .map((r) => ({ gender: r.gender_concept_id == 8532 ? "Female" : r.gender_concept_id == 8507 ? "Male" : "Other", n: Number(r.n) }));
  const ageBuckets = demoRows
    .filter((r) => r.gender_concept_id == null && r.decade != null)
    .map((r) => ({ decade: Number(r.decade), n: Number(r.n) }))
    .sort((a, b) => a.decade - b.decade);

  const topCodes: DatasetSummary["topCodes"] = {};
  for (const [domain, dt] of Object.entries(DOMAIN_TABLE)) {
    const rows = await q<any>(`
      SELECT e.${dt.conceptCol} AS concept_id, c.concept_name, c.vocabulary_id, c.concept_code, COUNT(*) AS n
      FROM ${schema}.${dt.table} e
      JOIN vocab.concept c ON c.concept_id = e.${dt.conceptCol}
      GROUP BY e.${dt.conceptCol}, c.concept_name, c.vocabulary_id, c.concept_code
      ORDER BY n DESC
      LIMIT 10
    `);
    topCodes[domain] = rows.map((r) => ({
      conceptId: Number(r.concept_id),
      conceptName: r.concept_name,
      vocabularyId: r.vocabulary_id,
      conceptCode: r.concept_code,
      count: Number(r.n),
    }));
  }

  const perTableCounts = Object.values(DOMAIN_TABLE).map(
    (dt) => `SELECT person_id, COUNT(*) AS n FROM ${schema}.${dt.table} GROUP BY person_id`
  );
  const row = (
    await q<any>(`
      WITH counts AS (${perTableCounts.join(" UNION ALL ")}),
      per_person AS (SELECT person_id, SUM(n) AS total FROM counts GROUP BY person_id)
      SELECT
        COUNT(*) FILTER (WHERE total = 1) AS single_event,
        COUNT(*) FILTER (WHERE total >= 2) AS multi_event,
        COALESCE(AVG(total), 0) AS avg_events,
        COALESCE(MAX(total), 0) AS max_events
      FROM per_person
    `)
  )[0];
  const singleEventPatients = Number(row.single_event);
  const multiEventPatients = Number(row.multi_event);

  return {
    personCount,
    dateRange,
    domainCounts,
    genderCounts,
    ageBuckets,
    ageRefYear,
    topCodes,
    longitudinal: {
      zeroEventPatients: personCount - singleEventPatients - multiEventPatients,
      singleEventPatients,
      multiEventPatients,
      avgEventsPerActivePatient: Math.round(Number(row.avg_events) * 100) / 100,
      maxEventsForOnePatient: Number(row.max_events),
    },
  };
}

export interface LongitudinalReq {
  dataset: string;
  gender?: "M" | "F" | "";
  baseInclusion?: EventCriterion[];
  startDate: string; // 'YYYY-MM-DD'
  endDate: string;
  granularity: Granularity;
  measure: "incidence" | "prevalence";
  events: NamedCriterion[];
}

function truncToBucket(d: Date, granularity: Granularity): Date {
  const t = new Date(d);
  if (granularity === "year") t.setUTCMonth(0, 1);
  else if (granularity === "month") t.setUTCDate(1);
  t.setUTCHours(0, 0, 0, 0);
  return t;
}

// Grilla de buckets [startDate, endDate] en UTC (evita líos de DST), alineada a los límites de
// date_trunc de Postgres — así el gráfico muestra ceros explícitos en períodos sin eventos.
function bucketGrid(start: string, end: string, granularity: Granularity): string[] {
  const startD = truncToBucket(new Date(`${start}T00:00:00Z`), granularity);
  const endD = new Date(`${end}T00:00:00Z`);
  const buckets: string[] = [];
  const cur = new Date(startD);
  while (cur <= endD) {
    buckets.push(cur.toISOString().slice(0, 10));
    if (granularity === "year") cur.setUTCFullYear(cur.getUTCFullYear() + 1);
    else if (granularity === "month") cur.setUTCMonth(cur.getUTCMonth() + 1);
    else cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return buckets;
}

export async function runLongitudinal(req: LongitudinalReq) {
  const ds = resolveDataset(req.dataset);
  const schema = ds.cdmSchema;
  const granularity = req.granularity;
  const buckets = bucketGrid(req.startDate, req.endDate, granularity);

  const baseParams: any[] = [];
  const basePush = (v: any) => `$${baseParams.push(v)}`;
  const baseClauses: string[] = [];
  if (req.gender && GENDER[req.gender]) baseClauses.push(`p.gender_concept_id = ${basePush(GENDER[req.gender])}`);
  for (const c of req.baseInclusion ?? []) {
    const dt = DOMAIN_TABLE[c.domain];
    if (!dt) throw new Error(`Dominio inválido: ${c.domain}`);
    const ids = await criterionConceptIds(c);
    baseClauses.push(
      ids.length
        ? `EXISTS (SELECT 1 FROM ${schema}.${dt.table} e WHERE e.person_id = p.person_id AND e.${dt.conceptCol} = ANY(${basePush(ids)}::bigint[]))`
        : "FALSE"
    );
  }
  const baseWhere = baseClauses.length ? `WHERE ${baseClauses.join(" AND ")}` : "";
  const baseCohortCte = `base_cohort AS (SELECT p.person_id FROM ${schema}.person p ${baseWhere})`;

  const basePatientCount = Number((await q<any>(`SELECT COUNT(*) n FROM ${schema}.person p ${baseWhere}`, baseParams))[0].n);

  const series = [];
  for (const ev of req.events) {
    const dt = DOMAIN_TABLE[ev.domain];
    if (!dt) throw new Error(`Dominio inválido: ${ev.domain}`);
    const ids = await criterionConceptIds(ev);
    const counts = new Map<string, number>();

    if (ids.length) {
      const params: any[] = [...baseParams];
      const push = (v: any) => `$${params.push(v)}`;
      const idsPh = push(ids);
      const startPh = push(req.startDate);
      const endPh = push(req.endDate);

      const sql =
        req.measure === "incidence"
          ? `
            WITH ${baseCohortCte},
            first_occ AS (
              SELECT e.person_id, MIN(e.${dt.dateCol}) AS d
              FROM ${schema}.${dt.table} e
              JOIN base_cohort bc ON bc.person_id = e.person_id
              WHERE e.${dt.conceptCol} = ANY(${idsPh}::bigint[])
              GROUP BY e.person_id
            )
            SELECT date_trunc('${granularity}', d)::date AS bucket, COUNT(*) AS n
            FROM first_occ
            WHERE d BETWEEN ${startPh} AND ${endPh}
            GROUP BY bucket`
          : `
            WITH ${baseCohortCte}
            SELECT date_trunc('${granularity}', e.${dt.dateCol})::date AS bucket, COUNT(DISTINCT e.person_id) AS n
            FROM ${schema}.${dt.table} e
            JOIN base_cohort bc ON bc.person_id = e.person_id
            WHERE e.${dt.conceptCol} = ANY(${idsPh}::bigint[]) AND e.${dt.dateCol} BETWEEN ${startPh} AND ${endPh}
            GROUP BY bucket`;

      const rows = await q<any>(sql, params);
      for (const r of rows) counts.set(new Date(r.bucket).toISOString().slice(0, 10), Number(r.n));
    }

    // Sin redondear acá: con cohortes base grandes (ej. 300k) y eventos raros por bucket, redondear a
    // 1 decimal colapsa todo a 0.0% — se manda el float completo y el frontend decide cuántos
    // decimales mostrar según la escala real de los datos.
    series.push({
      name: ev.name,
      counts: buckets.map((b) => counts.get(b) ?? 0),
      pct: buckets.map((b) => {
        const c = counts.get(b) ?? 0;
        return basePatientCount ? (c / basePatientCount) * 100 : 0;
      }),
    });
  }

  return { basePatientCount, granularity, buckets, series };
}
