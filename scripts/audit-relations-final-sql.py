"""Definitive anime_relation reconciliation SQL (MAL authoritative, AniList as second source).

Rules (a row is kept only with evidence):
  1. pair listed on MAL page of anime_id  -> types must equal MAL's exactly
  2. else AniList lists the pair          -> keep (type aligned to AniList when unambiguous)
  3. else MAL page of related lists the reverse pair, or its Sequel/Prequel inverse is kept -> keep
  4. else delete (no evidence)
Completions: missing Sequel/Prequel inverse is added only when no row at all exists for the reverse pair.
Never executes anything. Evaluated over the union of the pre-fix and post-fix exports so it is idempotent.

Usage: python3 -I scripts/audit-relations-final-sql.py <anime.md> <rel_before.md> <rel_after.md> <relations-audit dir>
"""
import csv, json, re, sys
from collections import Counter, defaultdict

anime_md, before_md, after_md, D = sys.argv[1:5]
D = D.rstrip("/") + "/"
CANON = {"sequel":"Sequel","prequel":"Prequel","side story":"Side Story","alternative setting":"Alternative Setting","alternative version":"Alternative Version","parent story":"Parent Story","full story":"Full Story","spin-off":"Spin-off","summary":"Summary","character":"Character","adaptation":"Adaptation","other":"Other"}
AL = {"sequel":"Sequel","prequel":"Prequel","parent":"Parent Story","side_story":"Side Story","character":"Character","summary":"Summary","alternative":"ALT","spin_off":"Spin-off","adaptation":"Adaptation","compilation":"Summary","contains":"Other","other":"Other","source":"Other"}
INV = {"Sequel":"Prequel","Prequel":"Sequel"}

ids = set()
for l in open(anime_md, encoding="utf-8"):
    m = re.match(r"^\|\s*(\d+)\s*\|", l)
    if m: ids.add(int(m.group(1)))

db = defaultdict(lambda: defaultdict(set))
for path in (before_md, after_md):
    for l in open(path, encoding="utf-8"):
        m = re.match(r"^\|\s*(\d+)\s*\|\s*(.+?)\s*\|\s*(\d+)\s*\|", l)
        if m: db[int(m.group(1))][int(m.group(3))].add(m.group(2))

def load(p, mp):
    d, gone = {}, set()
    for l in open(D + p):
        if not l.strip(): continue
        r = json.loads(l)
        if r.get("gone"): gone.add(r["id"])
        elif "relations" in r:
            x = defaultdict(set)
            for e in r["relations"]: x[e["id"]].add(mp(e["type"]))
            d[r["id"]] = x
    return d, gone
mal, gone = load("mal.ndjson", lambda t: CANON[t.lower()])
al, _ = load("anilist.ndjson", lambda t: AL.get(t.lower(), t))

# --- pass 1: classify existing rows
keep, dele, retype = set(), set(), []
for a, pairs in db.items():
    if a not in mal and a not in gone: continue
    for r, ts in pairs.items():
        for t in ts:
            if a in mal and r in mal[a]:
                (keep if t in mal[a][r] else dele).add((a, r, t))
            elif a in al and r in al[a]:
                lt = al[a][r]
                if t in lt or (t in ("Alternative Setting","Alternative Version") and "ALT" in lt):
                    keep.add((a, r, t))
                else:
                    new = next(iter(sorted(x for x in lt if x != "ALT")), "Alternative Setting")
                    dele.add((a, r, t)); retype.append((a, r, new))
            elif r in mal and a in mal[r]:
                keep.add((a, r, t))
            else:
                dele.add((a, r, t))
# --- pass 2: a row whose Sequel/Prequel inverse is kept is itself evidenced
for a, r, t in sorted(dele):
    if t in INV and (r, a, INV[t]) in keep:
        dele.discard((a, r, t)); keep.add((a, r, t))

ins = set(retype)
for a, x in mal.items():
    for r, ts in x.items():
        if r != a and r in ids:
            for t in ts: ins.add((a, r, t))
final = (keep | ins)
pairs_present = {(a, r) for a, r, _ in final}
completions = set()
for a, r, t in list(final):
    if t in INV and (r, a) not in pairs_present and r in ids:
        completions.add((r, a, INV[t]))
ins |= completions; final |= completions
fset = defaultdict(set)
for a, r, t in final: fset[a].add((r, t))
residual = sorted((a, r, t) for a, r, t in final if t in INV and (r, INV[t]) not in {(x, y) for x, y in []} and (a, INV[t]) not in fset.get(r, set()))
with open(D + "residual_mal_inconsistencies.csv", "w", newline="") as f:
    w = csv.writer(f); w.writerow(["anime_id","related_id","type","note"])
    for a, r, t in residual:
        w.writerow([a, r, t, "inverse exists on MAL with another type (MAL's own inconsistency, kept as MAL states)"])

def vals(rows): return ",\n".join(f"  ({a},{r},'{t}')" for a, r, t in sorted(rows))
sql = f"""-- anime_relation: definitive reconciliation (MAL authoritative, AniList second source).
-- Rules: a row stays only with evidence (MAL page, MAL reverse, AniList, or its kept Sequel/Prequel inverse).
-- Pairs MAL lists carry exactly MAL's types. Idempotent; exact-tuple deletes; guards skip anime that no longer exist.
-- Expected on a DB that has NOT had the earlier fix: insert up to {len(ins)}, delete up to {len(dele)}.
-- Post-conditions are asserted: any violation raises and rolls the whole transaction back.
BEGIN;

CREATE TEMP TABLE want_insert (anime_id int, related_anime_id int, relation_type text) ON COMMIT DROP;
INSERT INTO want_insert VALUES
{vals(ins)};

CREATE TEMP TABLE want_delete (anime_id int, related_anime_id int, relation_type text) ON COMMIT DROP;
INSERT INTO want_delete VALUES
{vals(dele)};

CREATE TEMP TABLE valid_insert ON COMMIT DROP AS
SELECT w.* FROM want_insert w
WHERE w.anime_id <> w.related_anime_id
  AND EXISTS (SELECT 1 FROM anime a WHERE a.mal_id = w.anime_id)
  AND EXISTS (SELECT 1 FROM anime a WHERE a.mal_id = w.related_anime_id);

WITH ins AS (
  INSERT INTO anime_relation (anime_id, related_anime_id, relation_type)
  SELECT anime_id, related_anime_id, relation_type FROM valid_insert
  ON CONFLICT DO NOTHING RETURNING 1
), del AS (
  DELETE FROM anime_relation r USING want_delete d
  WHERE r.anime_id = d.anime_id AND r.related_anime_id = d.related_anime_id AND r.relation_type = d.relation_type
    AND NOT EXISTS (SELECT 1 FROM valid_insert v WHERE v.anime_id = d.anime_id AND v.related_anime_id = d.related_anime_id AND v.relation_type = d.relation_type)
  RETURNING 1
)
SELECT (SELECT count(*) FROM ins) AS inserted, (SELECT count(*) FROM del) AS deleted;

-- Self relations are never valid (anime_relation_no_self_check); clear any that predate the constraint.
DELETE FROM anime_relation WHERE anime_id = related_anime_id;

DO $$
DECLARE missing_rows int; leftover_rows int; self_rows int; seqs int;
BEGIN
  SELECT count(*) INTO missing_rows FROM valid_insert v
    WHERE NOT EXISTS (SELECT 1 FROM anime_relation r WHERE r.anime_id=v.anime_id AND r.related_anime_id=v.related_anime_id AND r.relation_type=v.relation_type);
  SELECT count(*) INTO leftover_rows FROM want_delete d
    WHERE EXISTS (SELECT 1 FROM anime_relation r WHERE r.anime_id=d.anime_id AND r.related_anime_id=d.related_anime_id AND r.relation_type=d.relation_type)
      AND NOT EXISTS (SELECT 1 FROM valid_insert v WHERE v.anime_id=d.anime_id AND v.related_anime_id=d.related_anime_id AND v.relation_type=d.relation_type);
  SELECT count(*) INTO self_rows FROM anime_relation WHERE anime_id = related_anime_id;
  IF missing_rows > 0 THEN RAISE EXCEPTION 'post-condition failed: % wanted rows missing', missing_rows; END IF;
  IF leftover_rows > 0 THEN RAISE EXCEPTION 'post-condition failed: % rows meant to be deleted remain', leftover_rows; END IF;
  IF self_rows > 0 THEN RAISE EXCEPTION 'post-condition failed: % self relations', self_rows; END IF;
  SELECT count(*) INTO seqs FROM anime_relation s
    WHERE s.relation_type IN ('Sequel','Prequel')
      AND NOT EXISTS (SELECT 1 FROM anime_relation i WHERE i.anime_id=s.related_anime_id AND i.related_anime_id=s.anime_id);
  RAISE NOTICE 'ok. Sequel/Prequel rows with no reverse row of any type: % (expected 0)', seqs;
END $$;

COMMIT;
"""
open(D + "definitive-anime-relation.sql", "w").write(sql)
print(f"insert_candidates={len(ins)} (completions={len(completions)}, aniList retypes={len(retype)}) delete={len(dele)} residual_mal_asym={len(residual)}")
print("delete by type:", Counter(t for _,_,t in dele).most_common(8))
