# MAL picture galleries

Script: `bun src/scripts/images/malGalleries.ts --entity anime|characters|people|all [--dry] [--limit N] [--concurrency N] [--per-proxy N] [--gap-ms N] [--all-characters]`
(proposed `package.json` line: `"images:mal-galleries": "bun src/scripts/images/malGalleries.ts"`).

| Entity | Page | Table | Scope (in order) |
|---|---|---|---|
| anime | `/anime/{id}/_/pics` | `anime_media` poster | anime without any poster, then all |
| characters | `/character/{id}/_/pictures` | `character_media` poster | Main/Supporting (no portrait first); the rest only with `--all-characters` |
| people | `/people/{id}/_/pictures` | `staff_media` poster | staff in `anime_staff` or `character_voice_actor` (no portrait first) |

Only `a.js-picture-gallery` anchors are read (the character page also shows
unrelated related-anime thumbnails). URLs are normalised like the MAL parsers
(`/r/WxH` and `?s=` stripped; anime `...t.jpg` becomes `...l.jpg`). Placeholders
are dropped with the S1 detector and counted.

## Rules

- MAL only through the proxy pool; no request is ever sent without a proxy
  (an empty or fully retired pool fails the page, it never goes direct). Never Jikan.
- Up to `--per-proxy N` requests in flight per proxy (default 3), request
  starts on one proxy at least `--gap-ms` apart (default 1000). Default worker
  count is pool size x per-proxy; `--concurrency N` overrides it. The earlier
  1-in-flight / 2 s setup was latency-bound (~10 s per page, ~5 requests per
  proxy per minute against 30 allowed); an older MAL run with 2.5 in flight
  per proxy had zero bans.
  429/403/407 retire a proxy (5 / 15 min, for the run after 3 strikes in a row);
  timeouts cool it 30 s (request timeout 15 s total, then the page is retried on
  another proxy). A streak of 100 bans with no success stops the run.
- Insertion only through `saveMedia`, source `mal`, priority
  `GALLERY_PRIORITY = 26` (current MAL main images are 25 / 20, tvdb 30), so the
  main image keeps winning. Images the entity already has (compared ignoring
  size suffix, `?s=` and `/r/WxH`) are filtered before `saveMedia`, because
  `saveMedia` would otherwise rewrite the main image's priority to 26.
  Nothing is overwritten or deleted. Gallery order is insertion order (ids).
- Cache: `.cache/images/mal-galleries/{anime,character,people}/{id}.html`
  and `{id}.404` markers; reruns are free and resumable.
  `404-report.json` in that folder lists the ids MAL answered 404 for; they are skipped.
- Local database only (`DATABASE_URL` host is checked unless `--dry`).

## Measured

- Real pages: empty galleries are common (the 100 anime without a poster had 1
  gallery image in total), so expect small gains for the missing set and most
  value from alternatives.
- Throughput (dry, 3,000 characters, 600 proxies, concurrency 600): 59.7 pages/s
  (about 3,580/min), no bans. Full run projection (anime 31,330 + Main/Supporting
  characters 182,603 + people 71,567 = 285.5k pages): about 80 min; with
  `--all-characters` (+101,710 pages) about 108 min.
