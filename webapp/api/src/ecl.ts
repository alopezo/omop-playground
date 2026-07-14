import { q } from "./db.js";

// Proxy a una instancia de SnowstormLite (FHIR ValueSet/$expand) para materializar una
// expresión ECL como concept set OMOP. El browser no llama directo: (a) CORS del demo público,
// (b) el mapeo SNOMED code -> OMOP concept_id necesita vocab.concept (solo backend).
const SNOWSTORM_EXPAND =
  process.env.SNOWSTORM_ECL_URL ??
  "https://implementation-demo.snomedtools.org/snowstorm-lite/fhir/ValueSet/$expand";
// Edición Internacional. La membresía la define solo la ECL (sin filter de texto).
const SNOMED_EDITION = "http://snomed.info/sct/900000000000207008";
// Límite duro: si la ECL resuelve a >= 1000 miembros no se permite crear el set.
export const ECL_MAX_MEMBERS = 1000;

interface FhirContains {
  system?: string;
  code: string;
  display?: string;
}

async function fhirExpand(ecl: string, count: number): Promise<{ total: number; contains: FhirContains[] }> {
  const params = new URLSearchParams({
    url: `${SNOMED_EDITION}?fhir_vs=ecl/${ecl}`,
    count: String(count),
    offset: "0",
    language: "en",
  });
  // Node/undici manda Accept-Language: * por defecto, que SnowstormLite rechaza — lo fijamos.
  const res = await fetch(`${SNOWSTORM_EXPAND}?${params.toString()}`, { headers: { "Accept-Language": "en" } });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // SnowstormLite devuelve un OperationOutcome con el error de sintaxis ECL en diagnostics.
    const diag = body?.issue?.[0]?.diagnostics;
    throw new Error(diag ?? `SnowstormLite ${res.status}`);
  }
  return { total: body?.expansion?.total ?? 0, contains: body?.expansion?.contains ?? [] };
}

export async function expandEcl(ecl: string) {
  const trimmed = (ecl ?? "").trim();
  if (!trimmed) throw new Error("ECL vacía");

  // 1. Chequeo barato del total (count=0 no trae miembros).
  const { total } = await fhirExpand(trimmed, 0);
  if (total >= ECL_MAX_MEMBERS) {
    return { total, tooMany: true, limit: ECL_MAX_MEMBERS, concepts: [], mappedCount: 0, unmappedCount: 0 };
  }

  // 2. Traer todos los miembros y mapear código SNOMED -> concept_id OMOP en nuestro vocab.
  //    Los que no existen en nuestra descarga de Athena se saltean (se reportan como unmapped).
  const { contains } = await fhirExpand(trimmed, ECL_MAX_MEMBERS);
  const codes = contains.map((c) => c.code);
  const concepts = codes.length
    ? await q<any>(
        `SELECT DISTINCT ON (concept_code) concept_id, concept_name, concept_code
         FROM vocab.concept
         WHERE vocabulary_id = 'SNOMED' AND concept_code = ANY($1::text[])
         ORDER BY concept_code, (standard_concept = 'S') DESC, (invalid_reason IS NULL) DESC`,
        [codes]
      )
    : [];
  const mapped = concepts.map((c) => ({
    conceptId: Number(c.concept_id),
    conceptName: c.concept_name,
    conceptCode: c.concept_code,
  }));
  return {
    total,
    tooMany: false,
    limit: ECL_MAX_MEMBERS,
    concepts: mapped,
    mappedCount: mapped.length,
    unmappedCount: total - mapped.length,
  };
}
