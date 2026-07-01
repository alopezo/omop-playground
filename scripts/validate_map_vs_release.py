#!/usr/bin/env python3
"""
Valida los targets SNOMED de un mapeo contra un release RF2 International:
marca activos / inactivos / ausentes, y para los inactivos busca el reemplazo
via los historical association refsets. Escribe un reporte de issues.

Uso:
  REL=/ruta/al/SnomedCT_..._RF2 python3 scripts/validate_map_vs_release.py \
      <map_csv> <source_code_col> <out_csv>
Ej:
  REL=... python3 scripts/validate_map_vs_release.py \
      exports/atc_snomed_map.csv atc_code exports/atc_snomed_target_issues.csv

El map_csv debe tener columnas: <source_code_col>, snomed_code, snomed_name.
"""
import csv, os, sys, collections, glob

REL = os.environ["REL"]
MAP_CSV, SRC_COL, OUT_CSV = sys.argv[1], sys.argv[2], sys.argv[3]
SNAP = f"{REL}/Snapshot"

def find(pat):
    m = glob.glob(f"{SNAP}/**/{pat}", recursive=True)
    if not m: raise SystemExit(f"No se encontro {pat} en {SNAP}")
    return m[0]

conc  = find("sct2_Concept_Snapshot*.txt")
assoc = find("der2_cRefset_AssociationSnapshot*.txt")
desc  = find("sct2_Description_Snapshot-en*.txt")

ASSOC_TYPE = {'900000000000527005':'SAME AS','900000000000526001':'REPLACED BY',
 '900000000000523009':'POSSIBLY EQUIVALENT TO','900000000000528000':'WAS A',
 '900000000000530003':'ALTERNATIVE','900000000000524003':'MOVED TO',
 '1186924009':'POSSIBLY REPLACED BY','900000000000525002':'MAY BE A',
 '1186921001':'PARTIALLY EQUIVALENT TO'}

# 1. estado de conceptos en el release
status = {}
with open(conc) as f:
    next(f)
    for ln in f:
        p = ln.split('\t'); status[p[0]] = p[2]

# 2. associations activas: concepto_inactivo -> [(tipo, target)]
amap = collections.defaultdict(list)
with open(assoc) as f:
    next(f)
    for ln in f:
        p = ln.rstrip('\n').split('\t')
        if p[2] != '1': continue
        amap[p[5]].append((ASSOC_TYPE.get(p[4], p[4]), p[6]))

# 3. targets del mapeo (distintos) + codigos fuente que los referencian
tname, src_for = {}, collections.defaultdict(list)
with open(MAP_CSV) as f:
    for r in csv.DictReader(f):
        sid = r["snomed_code"]
        tname[sid] = r["snomed_name"]
        src_for[sid].append(r[SRC_COL])

# 4. nombres FSN de los targets de reemplazo
need = {t for sid in tname for _, t in amap.get(sid, [])}
fsn = {}
with open(desc) as f:
    next(f)
    for ln in f:
        p = ln.split('\t')
        if p[2] == '1' and p[6] == '900000000000003001' and p[4] in need:
            fsn[p[4]] = p[7]

# 5. clasificar + armar reemplazos
rows = []
counts = collections.Counter()
for sid, name in tname.items():
    st = status.get(sid)
    klass = 'ACTIVO' if st == '1' else ('INACTIVO' if st == '0' else 'AUSENTE')
    counts[klass] += 1
    if klass == 'ACTIVO':
        continue
    reps = amap.get(sid, [])
    parts = []
    for rt, tgt in reps:
        ts = status.get(tgt); lbl = 'active' if ts == '1' else ('inactive' if ts == '0' else 'absent')
        parts.append(f"{rt}: {tgt} {fsn.get(tgt,'?')} [{lbl}]")
    rows.append({"snomed_code": sid, "snomed_name": name, "status_in_release": klass,
                 "num_source_mappings": len(set(src_for[sid])), "replacement_count": len(reps),
                 "replacements": " | ".join(parts),
                 "source_codes": ";".join(sorted(set(src_for[sid])))})

fields = ["snomed_code","snomed_name","status_in_release","num_source_mappings",
          "replacement_count","replacements","source_codes"]
with open(OUT_CSV, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=fields); w.writeheader()
    for r in sorted(rows, key=lambda x: -x["num_source_mappings"]): w.writerow(r)

with_rep = sum(1 for r in rows if r["replacement_count"])
print(f"targets SNOMED distintos: {len(tname)}")
print(f"  activos   : {counts['ACTIVO']}")
print(f"  INACTIVOS : {counts['INACTIVO']}")
print(f"  AUSENTES  : {counts['AUSENTE']}")
print(f"  -> con problema: {len(rows)} | con reemplazo: {with_rep} | sin: {len(rows)-with_rep}")
print(f"reporte -> {OUT_CSV}")
