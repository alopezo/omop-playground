import express from "express";
import cors from "cors";
import { q, DATASETS, resolveDataset } from "./db.js";
import { resolveExpression } from "./resolve.js";
import { runCohort } from "./cohorts.js";
import { runGroupComparison } from "./report.js";
import { runTreatmentEffect } from "./treatment-effect.js";
import { runLongitudinal, datasetDateRange, datasetSummary } from "./longitudinal.js";
import { getHadesResult, prepareGibleedHadesCohorts } from "./hades.js";
import { expandEcl } from "./ecl.js";
import * as webapi from "./webapi.js";

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT ?? 3001);

app.get("/api/health", async (_req, res) => {
  try {
    await q("SELECT 1");
    res.json({ ok: true });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Datasets = schemas CDM, con conteo de personas (real). Solo se devuelven los
// que existen de verdad en esta instalación: si el schema (o su tabla person)
// no está, se omite ese dataset en vez de romper toda la lista. Así la app se
// adapta a instalaciones con distintos datasets cargados.
app.get("/api/datasets", async (_req, res) => {
  try {
    const out = [];
    for (const [key, ds] of Object.entries(DATASETS)) {
      try {
        const rows = await q<{ n: string }>(`SELECT COUNT(*)::text AS n FROM ${ds.cdmSchema}.person`);
        out.push({ key, label: ds.label, cdmSchema: ds.cdmSchema, persons: Number(rows[0].n) });
      } catch {
        // schema ausente o sin tabla person en esta instalación → no está disponible
      }
    }
    res.json(out);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Búsqueda de conceptos en el vocabulario (reemplaza Snowstorm).
// q = texto (nombre o código), opcional: domain, vocabulary, standardOnly.
//
// Multi-prefix (como Snowstorm/SNOMED): cada palabra escrita debe ser PREFIJO de alguna palabra
// del texto, en cualquier orden — "detected sars" o "diabet typ 2" encuentran
// "SARS-CoV-2 detected" / "Diabetes mellitus type 2" igual que un substring exacto en orden.
// También matchea contra CONCEPT_SYNONYM (como Snowstorm con sus description/synonym), pero
// siempre se muestra el concept_name del concepto "dueño" del sinónimo, nunca el texto del
// sinónimo. Se ordena por longitud del texto que matcheó (nombre o sinónimo) más corto primero,
// como hace Snowstorm: un match corto y directo es mejor resultado que uno largo que solo
// contiene el término buscado.
// Requiere los índices GIN de config/search_indices.sql (si no, hace seq scan sobre millones de filas).
app.get("/api/concepts", async (req, res) => {
  try {
    const term = String(req.query.q ?? "").trim();
    if (term.length < 2) return res.json([]);
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const domain = req.query.domain ? String(req.query.domain) : null;
    const vocabulary = req.query.vocabulary ? String(req.query.vocabulary) : null;
    const standardOnly = String(req.query.standardOnly ?? "false") === "true";

    const tsQuery = term
      .split(/\s+/)
      .map((w) => w.replace(/[^\p{L}\p{N}-]/gu, ""))
      .filter(Boolean)
      .map((w) => `${w}:*`)
      .join(" & ");

    const rows = await q(
      `WITH matches AS (
         SELECT concept_id, length(concept_name) AS match_len
         FROM vocab.concept
         WHERE to_tsvector('simple', concept_name) @@ to_tsquery('simple', $1)
         UNION ALL
         SELECT concept_id, length(concept_synonym_name) AS match_len
         FROM vocab.concept_synonym
         WHERE to_tsvector('simple', concept_synonym_name) @@ to_tsquery('simple', $1)
         UNION ALL
         SELECT concept_id, 0 AS match_len FROM vocab.concept WHERE concept_code = $5
       ),
       best AS (
         SELECT concept_id, MIN(match_len) AS match_len FROM matches GROUP BY concept_id
       )
       SELECT c.concept_id, c.concept_name, c.concept_code, c.domain_id, c.vocabulary_id,
              c.concept_class_id, c.standard_concept, c.invalid_reason
       FROM vocab.concept c
       JOIN best b ON b.concept_id = c.concept_id
       WHERE c.invalid_reason IS NULL
         AND ($2::text IS NULL OR c.domain_id = $2)
         AND ($3::text IS NULL OR c.vocabulary_id = $3)
         AND ($4 = false OR c.standard_concept = 'S')
       ORDER BY (c.concept_code = $5) DESC, (c.standard_concept = 'S') DESC, b.match_len, c.concept_name
       LIMIT ${limit}`,
      [tsQuery, domain, vocabulary, standardOnly, term]
    );
    res.json(rows);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Detalle de un concepto.
app.get("/api/concepts/:id", async (req, res) => {
  try {
    const rows = await q(
      `SELECT concept_id, concept_name, concept_code, domain_id, vocabulary_id,
              concept_class_id, standard_concept, invalid_reason
       FROM vocab.concept WHERE concept_id = $1`,
      [Number(req.params.id)]
    );
    if (!rows.length) return res.status(404).json({ error: "not found" });
    res.json(rows[0]);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Descendientes de un concepto (subsunción vía concept_ancestor) — reemplaza ECL.
app.get("/api/concepts/:id/descendants", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const standardOnly = String(req.query.standardOnly ?? "true") === "true";
    const limit = Math.min(Number(req.query.limit ?? 200), 1000);
    const rows = await q(
      `SELECT c.concept_id, c.concept_name, c.concept_code, c.domain_id, c.vocabulary_id,
              c.concept_class_id, c.standard_concept,
              COUNT(*) OVER () AS total
       FROM vocab.concept_ancestor ca
       JOIN vocab.concept c ON c.concept_id = ca.descendant_concept_id
       WHERE ca.ancestor_concept_id = $1 AND ca.min_levels_of_separation >= 1
         AND c.invalid_reason IS NULL
         AND ($2 = false OR c.standard_concept = 'S')
       ORDER BY length(c.concept_name), c.concept_name
       LIMIT ${limit}`,
      [id, standardOnly]
    );
    const total = rows.length ? Number((rows[0] as any).total) : 0;
    res.json({ total, concepts: rows.map(({ total: _t, ...c }: any) => c) });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Resolver una expresión de concept set (preview en vivo, sin guardar).
app.post("/api/conceptsets/resolve", async (req, res) => {
  try {
    const items = req.body?.items ?? [];
    res.json(await resolveExpression(items));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Concept sets (fuente de verdad = WebAPI, compartida con Atlas).
app.get("/api/conceptsets", async (_req, res) => {
  try {
    const sets = await webapi.listConceptSets();
    // Dominio predominante de cada set (según sus conceptos) para auto-completar el UI.
    const domains = await q<{ id: number; domain: string }>(
      `SELECT concept_set_id AS id, domain_id AS domain FROM (
         SELECT csi.concept_set_id, c.domain_id,
                ROW_NUMBER() OVER (PARTITION BY csi.concept_set_id ORDER BY COUNT(*) DESC) rn
         FROM ohdsi.concept_set_item csi
         JOIN vocab.concept c ON c.concept_id = csi.concept_id
         WHERE csi.is_excluded = 0
         GROUP BY csi.concept_set_id, c.domain_id
       ) t WHERE rn = 1`
    );
    const dmap = new Map(domains.map((d) => [d.id, d.domain]));
    res.json(sets.map((s) => ({ ...s, domain: dmap.get(s.id) ?? null })));
  } catch (e: any) {
    res.status(502).json({ error: e.message });
  }
});

app.post("/api/conceptsets/ensure", async (req, res) => {
  try {
    const sets = req.body?.sets ?? [];
    res.json(await webapi.ensureConceptSets(sets));
  } catch (e: any) {
    res.status(502).json({ error: e.message });
  }
});

app.get("/api/conceptsets/:id", async (req, res) => {
  try {
    res.json(await webapi.getConceptSet(Number(req.params.id)));
  } catch (e: any) {
    res.status(502).json({ error: e.message });
  }
});

app.post("/api/conceptsets", async (req, res) => {
  try {
    const { name, items } = req.body ?? {};
    if (!name) return res.status(400).json({ error: "name requerido" });
    res.json(await webapi.createConceptSet(name, items ?? []));
  } catch (e: any) {
    res.status(502).json({ error: e.message });
  }
});

app.put("/api/conceptsets/:id", async (req, res) => {
  try {
    await webapi.updateConceptSet(Number(req.params.id), req.body?.name, req.body?.items ?? []);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(502).json({ error: e.message });
  }
});

app.delete("/api/conceptsets/:id", async (req, res) => {
  try {
    await webapi.deleteConceptSet(Number(req.params.id));
    res.json({ ok: true });
  } catch (e: any) {
    res.status(502).json({ error: e.message });
  }
});

// Materializa una ECL vía SnowstormLite -> conceptos OMOP (para crear un concept set enumerado).
app.post("/api/ecl/expand", async (req, res) => {
  try {
    res.json(await expandEcl(req.body?.ecl ?? ""));
  } catch (e: any) {
    res.status(400).json({ error: e.message });
  }
});

// Cohort select: criterios de evento (concept set guardado o inline) + demografía → conteo + demografía.
app.post("/api/cohorts/select", async (req, res) => {
  try {
    res.json(await runCohort(req.body));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Group Comparison: cohorte base → grupos → outcomes medidos por grupo.
app.post("/api/report/group-comparison", async (req, res) => {
  try {
    res.json(await runGroupComparison(req.body));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Treatment Effect: cohorte base con fecha índice → tratamientos → outcomes subsecuentes a esa fecha.
app.post("/api/report/treatment-effect", async (req, res) => {
  try {
    res.json(await runTreatmentEffect(req.body));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Prepare deterministic OHDSI-style cohort rows for the HADES/CohortMethod demo.
app.post("/api/hades/prepare-cohorts", async (_req, res) => {
  try {
    res.json(await prepareGibleedHadesCohorts());
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/hades/result", async (_req, res) => {
  try {
    res.json(await getHadesResult());
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Rango de fechas real del dataset (para defaultear el time period de Longitudinal con datos).
app.get("/api/datasets/:key/date-range", async (req, res) => {
  try {
    res.json(await datasetDateRange(req.params.key));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Dashboard descriptivo del dataset: conteos por dominio + distribución de eventos por paciente
// (para la vista de Datasets).
app.get("/api/datasets/:key/summary", async (req, res) => {
  try {
    res.json(await datasetSummary(req.params.key));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Longitudinal: cohorte base → incidencia/prevalencia de cada evento trackeado, por bucket de tiempo.
app.post("/api/report/longitudinal", async (req, res) => {
  try {
    res.json(await runLongitudinal(req.body));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`[snolytical-cdm-api] escuchando en http://localhost:${PORT}`);
  console.log(`  datasets: ${Object.keys(DATASETS).join(", ")}`);
});
