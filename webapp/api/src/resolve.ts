import { q } from "./db.js";
import type { CsItem } from "./webapi.js";

// Resuelve una expresión de concept set (ítems con flags) a la lista plana de
// concept_ids, replicando la semántica de Atlas con SQL sobre el vocabulario:
//   incluidos = concepto + descendientes(concept_ancestor) + mapeados('Maps to')
//   resueltos = incluidos − excluidos
// concept_ancestor incluye al propio concepto (separación 0), así que
// "ancestor_concept_id = ANY(ids)" da concepto + descendientes.
export async function resolveExpression(items: CsItem[], previewLimit = 500) {
  const inc = items.filter((i) => !i.isExcluded);
  const exc = items.filter((i) => i.isExcluded);

  const pick = (arr: CsItem[], flag: keyof CsItem, val: boolean) =>
    arr.filter((i) => !!i[flag] === val).map((i) => i.conceptId);

  const params = [
    pick(inc, "includeDescendants", true), // $1 incluidos con descendientes (self+desc)
    pick(inc, "includeDescendants", false), // $2 incluidos solo el concepto
    inc.filter((i) => i.includeMapped).map((i) => i.conceptId), // $3 incluidos mapped
    pick(exc, "includeDescendants", true), // $4
    pick(exc, "includeDescendants", false), // $5
    exc.filter((i) => i.includeMapped).map((i) => i.conceptId), // $6
  ];

  const sql = `
    WITH inc AS (
      SELECT descendant_concept_id AS cid FROM vocab.concept_ancestor WHERE ancestor_concept_id = ANY($1::bigint[])
      UNION SELECT unnest($2::bigint[])
      UNION SELECT cr.concept_id_1 FROM vocab.concept_relationship cr
            WHERE cr.concept_id_2 = ANY($3::bigint[]) AND cr.relationship_id = 'Maps to' AND cr.invalid_reason IS NULL
    ),
    exc AS (
      SELECT descendant_concept_id AS cid FROM vocab.concept_ancestor WHERE ancestor_concept_id = ANY($4::bigint[])
      UNION SELECT unnest($5::bigint[])
      UNION SELECT cr.concept_id_1 FROM vocab.concept_relationship cr
            WHERE cr.concept_id_2 = ANY($6::bigint[]) AND cr.relationship_id = 'Maps to' AND cr.invalid_reason IS NULL
    ),
    resolved AS (SELECT cid FROM inc EXCEPT SELECT cid FROM exc)
    SELECT
      (SELECT COUNT(*) FROM resolved) AS total,
      c.concept_id, c.concept_name, c.concept_code, c.domain_id, c.vocabulary_id,
      c.concept_class_id, c.standard_concept
    FROM resolved r JOIN vocab.concept c ON c.concept_id = r.cid
    ORDER BY (c.standard_concept = 'S') DESC, c.concept_name
    LIMIT ${previewLimit}`;

  const rows = await q<any>(sql, params);
  const total = rows.length ? Number(rows[0].total) : 0;
  const concepts = rows.map(({ total: _t, ...c }) => c);
  return { total, concepts, truncated: total > previewLimit };
}

// Igual que resolveExpression pero devuelve TODOS los concept_id (sin cap),
// para usar en cohortes.
export async function resolveToIds(items: CsItem[]): Promise<number[]> {
  const inc = items.filter((i) => !i.isExcluded);
  const exc = items.filter((i) => i.isExcluded);
  const pick = (arr: CsItem[], flag: keyof CsItem, val: boolean) =>
    arr.filter((i) => !!i[flag] === val).map((i) => i.conceptId);
  const params = [
    pick(inc, "includeDescendants", true),
    pick(inc, "includeDescendants", false),
    inc.filter((i) => i.includeMapped).map((i) => i.conceptId),
    pick(exc, "includeDescendants", true),
    pick(exc, "includeDescendants", false),
    exc.filter((i) => i.includeMapped).map((i) => i.conceptId),
  ];
  const rows = await q<{ cid: number }>(
    `WITH inc AS (
       SELECT descendant_concept_id AS cid FROM vocab.concept_ancestor WHERE ancestor_concept_id = ANY($1::bigint[])
       UNION SELECT unnest($2::bigint[])
       UNION SELECT cr.concept_id_1 FROM vocab.concept_relationship cr
             WHERE cr.concept_id_2 = ANY($3::bigint[]) AND cr.relationship_id = 'Maps to' AND cr.invalid_reason IS NULL
     ),
     exc AS (
       SELECT descendant_concept_id AS cid FROM vocab.concept_ancestor WHERE ancestor_concept_id = ANY($4::bigint[])
       UNION SELECT unnest($5::bigint[])
       UNION SELECT cr.concept_id_1 FROM vocab.concept_relationship cr
             WHERE cr.concept_id_2 = ANY($6::bigint[]) AND cr.relationship_id = 'Maps to' AND cr.invalid_reason IS NULL
     )
     SELECT cid FROM inc EXCEPT SELECT cid FROM exc`,
    params
  );
  return rows.map((r) => r.cid);
}
