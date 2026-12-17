"""Generate reviewable SQL from the relations audit. Never executes anything.

Usage: python3 -I scripts/audit-relations-gen-sql.py <anime_relation.md> <mal.ndjson> <x_extra_unsupported.csv> <out_dir>
"""
import csv, json, re, sys
from collections import defaultdict

rel_md, mal_p, unsupported_csv, out = sys.argv[1:5]
CANON = {"sequel":"Sequel","prequel":"Prequel","side story":"Side Story","alternative setting":"Alternative Setting",
         "alternative version":"Alternative Version","parent story":"Parent Story","full story":"Full Story",
         "spin-off":"Spin-off","summary":"Summary","character":"Character","adaptation":"Adaptation","other":"Other"}

db = defaultdict(lambda: defaultdict(set))
for l in open(rel_md, encoding="utf-8"):
    m = re.match(r"^\|\s*(\d+)\s*\|\s*(.+?)\s*\|\s*(\d+)\s*\|", l)
    if m: db[int(m.group(1))][int(m.group(3))].add(m.group(2))

ins, dele, unknown = [], [], set()
for l in open(mal_p, encoding="utf-8"):
    if not l.strip(): continue
    r = json.loads(l)
    if "relations" not in r: continue
    a = r["id"]
    mal = defaultdict(set)
    for x in r["relations"]:
        t = CANON.get(x["type"].lower())
        if t is None: unknown.add(x["type"]); continue
        if x["id"] != a: mal[x["id"]].add(t)
    for rid, mt in mal.items():
        dt = db[a].get(rid, set())
        for t in sorted(mt - dt): ins.append((a, rid, t))
        for t in sorted(dt - mt): dele.append((a, rid, t))

unsup = []
for row in list(csv.reader(open(unsupported_csv, encoding="utf-8")))[1:]:
    a, rid = int(row[0]), int(row[1])
    for t in row[2].split(";"): unsup.append((a, rid, t.title() if t.title() in CANON.values() else CANON.get(t, t)))

def values(rows): return ",\n".join(f"  ({a},{r},'{t}')" for a, r, t in rows)
def block(name, rows, cols="(anime_id,related_anime_id,relation_type)"):
    return f"CREATE TEMP TABLE {name} (anime_id int, related_anime_id int, relation_type text) ON COMMIT DROP;\nINSERT INTO {name} VALUES\n{values(rows)};\n"

f1 = f"""-- anime_relation fix: align with MAL (source of truth) — generated {__import__('datetime').date.today()} from the audit in relations-audit/.
-- Snapshot compared: anime_relation export of 2026-12-12 07:43. Re-runnable: inserts are ON CONFLICT DO NOTHING,
-- deletes match exact (anime_id, related_anime_id, relation_type) tuples, and rows whose anime no longer exists are skipped.
-- Expected: {len(ins)} rows to insert (missing + corrected types), {len(dele)} rows to delete (wrong types for pairs MAL lists).
BEGIN;

{block('fix_insert', ins)}
{block('fix_delete', dele)}
WITH ins AS (
  INSERT INTO anime_relation (anime_id, related_anime_id, relation_type)
  SELECT f.anime_id, f.related_anime_id, f.relation_type FROM fix_insert f
  WHERE f.anime_id <> f.related_anime_id
    AND EXISTS (SELECT 1 FROM anime a WHERE a.mal_id = f.anime_id)
    AND EXISTS (SELECT 1 FROM anime a WHERE a.mal_id = f.related_anime_id)
  ON CONFLICT DO NOTHING RETURNING 1
), del AS (
  DELETE FROM anime_relation r USING fix_delete d
  WHERE r.anime_id = d.anime_id AND r.related_anime_id = d.related_anime_id AND r.relation_type = d.relation_type
  RETURNING 1
)
SELECT (SELECT count(*) FROM ins) AS inserted, (SELECT count(*) FROM del) AS deleted;

-- Review the counts above against the expected numbers, then COMMIT; (or ROLLBACK;).
COMMIT;
"""
f2 = f"""-- OPTIONAL: remove {len(unsup)} anime_relation rows that neither MAL nor AniList list (anime that AniList links to MAL only).
-- Destructive: review x_extra_unsupported.csv first. Exact-tuple match; safe to re-run.
BEGIN;

{block('unsupported', unsup)}
WITH del AS (
  DELETE FROM anime_relation r USING unsupported u
  WHERE r.anime_id = u.anime_id AND r.related_anime_id = u.related_anime_id AND r.relation_type = u.relation_type
  RETURNING 1
)
SELECT count(*) AS deleted FROM del;

-- Expected: up to {len(unsup)}. Then COMMIT; (or ROLLBACK;).
COMMIT;
"""
open(f"{out}/01-anime-relation-fix.sql", "w").write(f1)
open(f"{out}/02-anime-relation-delete-unsupported.sql", "w").write(f2)
print(f"insert={len(ins)} delete={len(dele)} unsupported_delete={len(unsup)} unknown_types={unknown}")
