// Cliente liviano a la WebAPI de OHDSI (única fuente de verdad de concept sets,
// compartida con Atlas). Usa fetch nativo de Node 20.
const WEBAPI = process.env.WEBAPI_URL ?? "http://localhost:8080/WebAPI";

async function wapi(path: string, init?: RequestInit) {
  const res = await fetch(`${WEBAPI}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`WebAPI ${path} -> ${res.status} ${await res.text()}`);
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}

export interface CsItem {
  conceptId: number;
  isExcluded: boolean;
  includeDescendants: boolean;
  includeMapped: boolean;
}

export interface ConceptSetSeed {
  name: string;
  domain?: string;
  items: CsItem[];
}

interface ConceptSetSummary {
  id: number;
  name: string;
  modifiedDate?: number;
  domain?: string | null;
}

export async function listConceptSets(): Promise<ConceptSetSummary[]> {
  const rows = await wapi(`/conceptset/`);
  return (rows as any[]).map((r) => ({ id: r.id, name: r.name, modifiedDate: r.modifiedDate }));
}

export async function getConceptSet(id: number) {
  const [meta, expr] = await Promise.all([wapi(`/conceptset/${id}`), wapi(`/conceptset/${id}/expression`)]);
  const items: CsItem[] = (expr.items ?? []).map((it: any) => ({
    conceptId: it.concept.CONCEPT_ID,
    conceptName: it.concept.CONCEPT_NAME,
    domainId: it.concept.DOMAIN_ID,
    vocabularyId: it.concept.VOCABULARY_ID,
    // WebAPI codifica "válido" como el string "V" (nunca null) — a diferencia de nuestro propio
    // vocab.concept.invalid_reason (NULL = válido). Se deja tal cual viene, el frontend decide
    // "invalid_reason !== 'V'" para pintar en rojo, como Atlas.
    invalidReason: it.concept.INVALID_REASON,
    isExcluded: !!it.isExcluded,
    includeDescendants: !!it.includeDescendants,
    includeMapped: !!it.includeMapped,
  }));
  return { id: meta.id, name: meta.name, items };
}

export async function createConceptSet(name: string, items: CsItem[]) {
  const created = await wapi(`/conceptset/`, { method: "POST", body: JSON.stringify({ name }) });
  await saveItems(created.id, items);
  return { id: created.id, name: created.name };
}

export async function updateConceptSet(id: number, name: string | undefined, items: CsItem[]) {
  if (name?.trim()) {
    await wapi(`/conceptset/${id}`, { method: "PUT", body: JSON.stringify({ id, name: name.trim() }) });
  }
  await saveItems(id, items);
}

export async function ensureConceptSets(seeds: ConceptSetSeed[]) {
  const existing = await listConceptSets();
  const byName = new Map<string, ConceptSetSummary>(existing.map((set) => [set.name, set]));
  const ensured: ConceptSetSummary[] = [];

  for (const seed of seeds) {
    const current = byName.get(seed.name);
    if (current) {
      ensured.push({ ...current, domain: seed.domain ?? null });
      continue;
    }

    const created = await createConceptSet(seed.name, seed.items ?? []);
    const summary = { ...created, domain: seed.domain ?? null };
    byName.set(seed.name, summary);
    ensured.push(summary);
  }

  return ensured;
}

export async function saveItems(id: number, items: CsItem[]) {
  const payload = items.map((it) => ({
    conceptId: it.conceptId,
    isExcluded: it.isExcluded ? 1 : 0,
    includeDescendants: it.includeDescendants ? 1 : 0,
    includeMapped: it.includeMapped ? 1 : 0,
  }));
  await wapi(`/conceptset/${id}/items`, { method: "PUT", body: JSON.stringify(payload) });
}

export async function deleteConceptSet(id: number) {
  await wapi(`/conceptset/${id}`, { method: "DELETE" });
}
