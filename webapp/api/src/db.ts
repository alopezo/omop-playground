import pg from "pg";

// Pool a la misma Postgres del CDM. Override por env si hace falta.
export const pool = new pg.Pool({
  host: process.env.PGHOST ?? "localhost",
  port: Number(process.env.PGPORT ?? 5432),
  database: process.env.PGDATABASE ?? "omop",
  user: process.env.PGUSER ?? "omop",
  password: process.env.PGPASSWORD ?? "omop",
  max: 10,
});

export async function q<T = any>(text: string, params: any[] = []): Promise<T[]> {
  const res = await pool.query(text, params);
  return res.rows as T[];
}

// Schemas CDM disponibles como "datasets". El vocab es compartido.
export const DATASETS: Record<string, { label: string; cdmSchema: string; vocabSchema: string }> = {
  cdm: { label: "Eunomia (GiBleed)", cdmSchema: "cdm", vocabSchema: "vocab" },
  cdm_hospital: { label: "IHTSDO Hospital Scenario", cdmSchema: "cdm_hospital", vocabSchema: "vocab" },
  cdm_danish: { label: "Danish National Statistics (Synthetic)", cdmSchema: "cdm_danish", vocabSchema: "vocab" },
};

// Lista blanca de schemas para evitar inyección al interpolar nombres de schema.
export function resolveDataset(key: string) {
  const ds = DATASETS[key];
  if (!ds) throw new Error(`Unknown dataset: ${key}`);
  return ds;
}
