import { pool } from "./db.js";
import type { PoolClient } from "pg";
import { readFile } from "node:fs/promises";

const CDM_SCHEMA = "cdm";
const RESULTS_SCHEMA = "results";

const TARGET_ID = 9001;
const COMPARATOR_ID = 9002;
const OUTCOME_ID = 9003;

const CELECOXIB_ID = 1118084;
const DICLOFENAC_ID = 1124300;
const GI_BLEED_ID = 192671;

const WASHOUT_DAYS = 365;
const PRIOR_OBSERVATION_DAYS = 365;
const RISK_WINDOW_END_DAYS = 1095;
const HADES_OUTPUT = process.env.HADES_OUTPUT ?? "../../hades/output/cohortmethod-result.json";

interface CohortCount {
  cohortDefinitionId: number;
  name: string;
  count: number;
}

export async function prepareGibleedHadesCohorts(): Promise<{ cohorts: CohortCount[] }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM ${RESULTS_SCHEMA}.cohort
       WHERE cohort_definition_id = ANY($1::int[])`,
      [[TARGET_ID, COMPARATOR_ID, OUTCOME_ID]]
    );

    await insertDrugNewUserCohort(client, TARGET_ID, CELECOXIB_ID);
    await insertDrugNewUserCohort(client, COMPARATOR_ID, DICLOFENAC_ID);
    await insertOutcomeCohort(client);

    const rows = (
      await client.query<{ cohort_definition_id: number; n: string }>(
      `SELECT cohort_definition_id, COUNT(*)::text AS n
       FROM ${RESULTS_SCHEMA}.cohort
       WHERE cohort_definition_id = ANY($1::int[])
       GROUP BY cohort_definition_id
       ORDER BY cohort_definition_id`,
      [[TARGET_ID, COMPARATOR_ID, OUTCOME_ID]]
      )
    ).rows;
    await client.query("COMMIT");

    const names = new Map([
      [TARGET_ID, "Celecoxib new users"],
      [COMPARATOR_ID, "Diclofenac new users"],
      [OUTCOME_ID, "GI bleed"],
    ]);
    const counts = new Map(rows.map((r) => [Number(r.cohort_definition_id), Number(r.n)]));
    return {
      cohorts: [TARGET_ID, COMPARATOR_ID, OUTCOME_ID].map((id) => ({
        cohortDefinitionId: id,
        name: names.get(id)!,
        count: counts.get(id) ?? 0,
      })),
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function getHadesResult(): Promise<{ available: boolean; result?: any; path: string }> {
  try {
    const raw = await readFile(HADES_OUTPUT, "utf8");
    return { available: true, result: JSON.parse(raw), path: HADES_OUTPUT };
  } catch (e: any) {
    if (e?.code === "ENOENT") return { available: false, path: HADES_OUTPUT };
    throw e;
  }
}

async function insertDrugNewUserCohort(client: PoolClient, cohortDefinitionId: number, ingredientConceptId: number): Promise<void> {
  await client.query(
    `INSERT INTO ${RESULTS_SCHEMA}.cohort
       (cohort_definition_id, subject_id, cohort_start_date, cohort_end_date)
     WITH entry AS (
       SELECT de.person_id, MIN(de.drug_exposure_start_date) AS index_date
       FROM ${CDM_SCHEMA}.drug_exposure de
       JOIN vocab.concept_ancestor ca
         ON ca.descendant_concept_id = de.drug_concept_id
       WHERE ca.ancestor_concept_id = $1
       GROUP BY de.person_id
     ),
     eligible AS (
       SELECT
         entry.person_id,
         entry.index_date,
         LEAST(
           entry.index_date + ($2::int * INTERVAL '1 day'),
           MAX(op.observation_period_end_date)
         )::date AS cohort_end_date
       FROM entry
       JOIN ${CDM_SCHEMA}.person p
         ON p.person_id = entry.person_id
       JOIN ${CDM_SCHEMA}.observation_period op
         ON op.person_id = entry.person_id
        AND op.observation_period_start_date <= entry.index_date - ($3::int * INTERVAL '1 day')
        AND op.observation_period_end_date >= entry.index_date
       WHERE NOT EXISTS (
         SELECT 1
         FROM ${CDM_SCHEMA}.drug_exposure prior
         JOIN vocab.concept_ancestor pca
           ON pca.descendant_concept_id = prior.drug_concept_id
         WHERE prior.person_id = entry.person_id
           AND pca.ancestor_concept_id = ANY($4::bigint[])
           AND prior.drug_exposure_start_date < entry.index_date
           AND prior.drug_exposure_start_date >= entry.index_date - ($5::int * INTERVAL '1 day')
       )
       AND NOT EXISTS (
         SELECT 1
         FROM ${CDM_SCHEMA}.condition_occurrence prior_outcome
         JOIN vocab.concept_ancestor oca
           ON oca.descendant_concept_id = prior_outcome.condition_concept_id
         WHERE prior_outcome.person_id = entry.person_id
           AND oca.ancestor_concept_id = $6
           AND prior_outcome.condition_start_date < entry.index_date
       )
       GROUP BY entry.person_id, entry.index_date
     )
     SELECT $7, person_id, index_date, cohort_end_date
     FROM eligible
     WHERE cohort_end_date >= index_date`,
    [
      ingredientConceptId,
      RISK_WINDOW_END_DAYS,
      PRIOR_OBSERVATION_DAYS,
      [CELECOXIB_ID, DICLOFENAC_ID],
      WASHOUT_DAYS,
      GI_BLEED_ID,
      cohortDefinitionId,
    ]
  );
}

async function insertOutcomeCohort(client: PoolClient): Promise<void> {
  await client.query(
    `INSERT INTO ${RESULTS_SCHEMA}.cohort
       (cohort_definition_id, subject_id, cohort_start_date, cohort_end_date)
     SELECT $1, person_id, outcome_date, outcome_date
     FROM (
       SELECT co.person_id, MIN(co.condition_start_date) AS outcome_date
       FROM ${CDM_SCHEMA}.condition_occurrence co
       JOIN vocab.concept_ancestor ca
         ON ca.descendant_concept_id = co.condition_concept_id
       WHERE ca.ancestor_concept_id = $2
       GROUP BY co.person_id
     ) outcome`,
    [OUTCOME_ID, GI_BLEED_ID]
  );
}
