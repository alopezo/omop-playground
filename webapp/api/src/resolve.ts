import { q } from "./db.js";
import type { CsItem } from "./webapi.js";

// Resuelve una expresión de concept set (ítems con flags) a la lista plana de
// concept_ids, replicando la semántica de Atlas con SQL sobre el vocabulario:
//   incluidos = concepto + descendientes(concept_ancestor) + mapeados('Maps to')
//   resueltos = incluidos − excluidos
// concept_ancestor incluye al propio concepto (separación 0), así que
// "ancestor_concept_id = ANY(ids)" da concepto + descendientes.
//
// IMPORTANTE (paridad con Atlas): includeMapped se aplica sobre la forma YA
// resuelta del ítem (concepto + descendientes si includeDescendants), no sobre
// el concept_id literal. Es decir, se mapean de vuelta a códigos fuente todos
// los descendientes, no solo la raíz. Esto es lo que hace Atlas y evita que el
// set quede corto (p.ej. Depression: 176 → set completo).

// Construye los 8 parámetros del query a partir de los ítems.
// Por lado (incluidos/excluidos): [desc, literal, mappedDesc, mappedLiteral].
function buildParams(items: CsItem[]) {
  const inc = items.filter((i) => !i.isExcluded);
  const exc = items.filter((i) => i.isExcluded);
  const side = (arr: CsItem[]) => [
    arr.filter((i) => i.includeDescendants).map((i) => i.conceptId), // self+descendientes
    arr.filter((i) => !i.includeDescendants).map((i) => i.conceptId), // solo el concepto
    arr.filter((i) => i.includeMapped && i.includeDescendants).map((i) => i.conceptId), // mapear self+desc
    arr.filter((i) => i.includeMapped && !i.includeDescendants).map((i) => i.conceptId), // mapear solo el concepto
  ];
  return [...side(inc), ...side(exc)];
}

// CTEs inc/exc/resolved compartidas. La subconsulta `m` de cada lado es la forma
// resuelta (con descendientes) de los ítems includeMapped, sobre la que se hace
// el reverse-map 'Maps to' → código fuente (concept_id_1).
const CTES = `
    WITH inc AS (
      SELECT descendant_concept_id AS cid FROM vocab.concept_ancestor WHERE ancestor_concept_id = ANY($1::bigint[])
      UNION SELECT unnest($2::bigint[])
      UNION SELECT cr.concept_id_1 FROM vocab.concept_relationship cr
            JOIN (
              SELECT descendant_concept_id AS cid FROM vocab.concept_ancestor WHERE ancestor_concept_id = ANY($3::bigint[])
              UNION SELECT unnest($4::bigint[])
            ) m ON cr.concept_id_2 = m.cid
            WHERE cr.relationship_id = 'Maps to' AND cr.invalid_reason IS NULL
    ),
    exc AS (
      SELECT descendant_concept_id AS cid FROM vocab.concept_ancestor WHERE ancestor_concept_id = ANY($5::bigint[])
      UNION SELECT unnest($6::bigint[])
      UNION SELECT cr.concept_id_1 FROM vocab.concept_relationship cr
            JOIN (
              SELECT descendant_concept_id AS cid FROM vocab.concept_ancestor WHERE ancestor_concept_id = ANY($7::bigint[])
              UNION SELECT unnest($8::bigint[])
            ) m ON cr.concept_id_2 = m.cid
            WHERE cr.relationship_id = 'Maps to' AND cr.invalid_reason IS NULL
    ),
    resolved AS (SELECT cid FROM inc EXCEPT SELECT cid FROM exc)`;

export async function resolveExpression(items: CsItem[], previewLimit = 500) {
  const params = buildParams(items);
  const sql = `${CTES}
    SELECT
      (SELECT COUNT(*) FROM resolved) AS total,
      c.concept_id, c.concept_name, c.concept_code, c.domain_id, c.vocabulary_id,
      c.concept_class_id, c.standard_concept, c.invalid_reason
    FROM resolved r JOIN vocab.concept c ON c.concept_id = r.cid
    ORDER BY (c.invalid_reason IS NULL) DESC, (c.standard_concept = 'S') DESC NULLS LAST, c.concept_name
    LIMIT ${previewLimit}`;

  const rows = await q<any>(sql, params);
  const total = rows.length ? Number(rows[0].total) : 0;
  const concepts = rows.map(({ total: _t, ...c }) => c);
  return { total, concepts, truncated: total > previewLimit };
}

// Igual que resolveExpression pero devuelve TODOS los concept_id (sin cap),
// para usar en cohortes.
export async function resolveToIds(items: CsItem[]): Promise<number[]> {
  const params = buildParams(items);
  const rows = await q<{ cid: number }>(`${CTES}\n     SELECT cid FROM resolved`, params);
  return rows.map((r) => r.cid);
}
