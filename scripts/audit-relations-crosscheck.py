"""Cross-check DB vs MAL vs AniList anime->anime relations.

Usage: python3 -I scripts/audit-relations-crosscheck.py <anime.md> <anime_relation.md> <mal.ndjson> <anilist.ndjson> <out_dir>
"""
import csv, json, re, sys
from collections import Counter, defaultdict

anime_md, rel_md, mal_p, al_p, out = sys.argv[1:6]
ids = set()
for l in open(anime_md, encoding="utf-8"):
    m = re.match(r"^\|\s*(\d+)\s*\|", l)
    if m: ids.add(int(m.group(1)))

db = defaultdict(lambda: defaultdict(set))
for l in open(rel_md, encoding="utf-8"):
    m = re.match(r"^\|\s*(\d+)\s*\|\s*(.+?)\s*\|\s*(\d+)\s*\|", l)
    if m: db[int(m.group(1))][int(m.group(3))].add(m.group(2).lower())

def load(path, norm):
    data, bad = {}, set()
    for l in open(path, encoding="utf-8"):
        if not l.strip(): continue
        try: r = json.loads(l)
        except json.JSONDecodeError: continue
        if "relations" in r:
            d = defaultdict(set)
            for x in r["relations"]: d[x["id"]].add(norm(x["type"]))
            data[r["id"]] = d
    return data

AL = {"sequel":"sequel","prequel":"prequel","parent":"parent story","side_story":"side story",
      "character":"character","summary":"summary","alternative":"alternative*","spin_off":"spin-off",
      "adaptation":"adaptation","compilation":"summary","contains":"other","other":"other","source":"other"}
mal = load(mal_p, str.lower)
al = load(al_p, lambda t: AL.get(t.lower(), t.lower()))
both = set(mal) & set(al)

def alt(s): return {"alternative setting","alternative version"} if "alternative*" in s else s
def agree(a, b):
    return bool(alt(a) & alt(b)) if (a and b) else False

rows = {"missing_confirmed_by_anilist":[], "missing_mal_only":[], "extra_supported_by_anilist":[],
        "extra_unsupported":[], "type_mismatch_anilist_sides_mal":[], "type_mismatch_anilist_sides_db":[],
        "type_mismatch_anilist_neither":[], "anilist_only_pairs":[]}
for a in both:
    d, m, l = db.get(a, {}), mal[a], al[a]
    for r in set(d) | set(m) | set(l):
        D, M, L = d.get(r, set()), m.get(r, set()), l.get(r, set())
        if r not in ids and not D: continue
        if M and not D:
            k = "missing_confirmed_by_anilist" if L else "missing_mal_only"
            rows[k].append((a, r, ";".join(sorted(M)), ";".join(sorted(L))))
        elif D and not M:
            k = "extra_supported_by_anilist" if L else "extra_unsupported"
            rows[k].append((a, r, ";".join(sorted(D)), ";".join(sorted(L))))
        elif D and M and D != M:
            if agree(L, M) and not agree(L, D): k = "type_mismatch_anilist_sides_mal"
            elif agree(L, D) and not agree(L, M): k = "type_mismatch_anilist_sides_db"
            else: k = "type_mismatch_anilist_neither"
            rows[k].append((a, r, ";".join(sorted(D)), ";".join(sorted(M)), ";".join(sorted(L))))
        elif L and not D and not M:
            rows["anilist_only_pairs"].append((a, r, ";".join(sorted(L))))

hdr = {"extra_unsupported": ["anime_id","related_id","db_type","anilist_type"]}
for name, rs in rows.items():
    with open(f"{out}/x_{name}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(hdr.get(name, ["anime_id","related_id","db_or_mal_type","..."]))
        w.writerows(rs)
lines = [f"anime compared (MAL+AniList both present): {len(both)} | AniList-absent: {len(set(mal)-set(al))}"]
lines += [f"{k}: {len(v)}" for k, v in rows.items()]
lines.append("extra_unsupported by db type: " + json.dumps(Counter(r[2] for r in rows['extra_unsupported']).most_common(8)))
lines.append("missing_mal_only by type: " + json.dumps(Counter(r[2] for r in rows['missing_mal_only']).most_common(8)))
lines.append("missing_confirmed by type: " + json.dumps(Counter(r[2] for r in rows['missing_confirmed_by_anilist']).most_common(8)))
open(f"{out}/x_summary.txt","w").write("\n".join(lines)+"\n"); print("\n".join(lines))
