"""Compare the production anime_relation export against MAL relations.

Usage: python3 -I scripts/audit-relations-compare.py <anime.md> <anime_relation.md> <mal.ndjson> <out_dir>
Read-only: writes CSV + summary into <out_dir>.
"""
import csv
import json
import re
import sys
from collections import Counter, defaultdict

anime_md, relation_md, mal_path, out_dir = sys.argv[1:5]

anime_ids = set()
for line in open(anime_md, encoding="utf-8"):
    m = re.match(r"^\|\s*(\d+)\s*\|", line)
    if m:
        anime_ids.add(int(m.group(1)))

db = defaultdict(set)  # anime_id -> {(related_id, type_lower)}
db_type_name = {}
for line in open(relation_md, encoding="utf-8"):
    m = re.match(r"^\|\s*(\d+)\s*\|\s*(.+?)\s*\|\s*(\d+)\s*\|", line)
    if m:
        a, t, r = int(m.group(1)), m.group(2), int(m.group(3))
        db[a].add((r, t.lower()))
        db_type_name[t.lower()] = t

mal = {}
gone = set()
errors = set()
for line in open(mal_path, encoding="utf-8"):
    if not line.strip():
        continue
    try:
        row = json.loads(line)
    except json.JSONDecodeError:
        continue
    if row.get("gone"):
        gone.add(row["id"])
    elif row.get("error"):
        errors.add(row["id"])
    else:
        errors.discard(row["id"])
        mal[row["id"]] = {(r["id"], r["type"].lower()) for r in row["relations"]}
errors -= set(mal) | gone

missing, extra, mismatch, dangling = [], [], [], []
for a, src in mal.items():
    cur = db.get(a, set())
    src_pairs = defaultdict(set)
    cur_pairs = defaultdict(set)
    for r, t in src:
        src_pairs[r].add(t)
    for r, t in cur:
        cur_pairs[r].add(t)
    for r in set(src_pairs) | set(cur_pairs):
        s, c = src_pairs.get(r, set()), cur_pairs.get(r, set())
        if s == c:
            continue
        if not c:
            for t in sorted(s):
                (missing if r in anime_ids else dangling).append((a, t, r))
        elif not s:
            for t in sorted(c):
                extra.append((a, t, r))
        else:
            mismatch.append((a, ";".join(sorted(c)), ";".join(sorted(s)), r))

def write(name, header, rows):
    with open(f"{out_dir}/{name}", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)

write("missing.csv", ["anime_id", "mal_type", "related_id"], missing)
write("dangling_target_not_in_db.csv", ["anime_id", "mal_type", "related_id"], dangling)
write("extra.csv", ["anime_id", "db_type", "related_id"], extra)
write("type_mismatch.csv", ["anime_id", "db_type", "mal_type", "related_id"], mismatch)
write("gone_in_mal.csv", ["anime_id", "db_relation_rows"], [(i, len(db.get(i, ()))) for i in sorted(gone)])
write("fetch_errors.csv", ["anime_id"], [(i,) for i in sorted(errors)])

affected = {r[0] for r in missing + extra + mismatch}
summary = [
    f"anime in export: {len(anime_ids)}",
    f"fetched ok from MAL: {len(mal)} | gone (404): {len(gone)} | fetch errors: {len(errors)}",
    f"db relation rows (all): {sum(len(v) for v in db.values())}",
    f"MAL relation rows (fetched anime): {sum(len(v) for v in mal.values())}",
    f"missing in DB (target exists): {len(missing)}",
    f"missing in DB (target not in anime table): {len(dangling)}",
    f"extra in DB (not on MAL): {len(extra)}",
    f"type mismatch (same pair): {len(mismatch)}",
    f"anime with any discrepancy: {len(affected)}",
    "",
    "missing by MAL type: " + json.dumps(Counter(t for _, t, _ in missing).most_common(12)),
    "extra by DB type: " + json.dumps(Counter(t for _, t, _ in extra).most_common(12)),
    "type mismatch pairs: " + json.dumps(Counter((d, m) for _, d, m, _ in mismatch).most_common(15)),
]
open(f"{out_dir}/summary.txt", "w").write("\n".join(summary) + "\n")
print("\n".join(summary))
