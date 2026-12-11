# AniList image backfill

`bun src/scripts/images/anilist.ts --entity character|staff|manga|all [--dry] [--limit N] [--concurrency N] [--include-stored]`

- Proxy pool only (`proxies.json` via `proxyManager`); never direct. One worker per proxy by default, one request in flight per proxy, each proxy gated by `RateGate` key `graphql.anilist.co|<proxy>` (1/s, 28/min). A 429 pauses that proxy for `Retry-After`; proxies with 3 consecutive 403/407/429 (or 6 failures) are retired. An empty or fully retired pool aborts the run; rerun resumes from the cache.
- Raw responses are cached in `.cache/images/anilist/<kind>/<sha1>.json`.
- Characters: `Page.characters(id_in)` 50 per call -> `character_media` poster rows (source `anilist`) via `saveMedia`. Characters that already have an AniList row are skipped unless `--include-stored`.
- Staff: voice route (aliased `Character(id)` ~10 per call, paired by character + language: exact normalized name incl. `staff_alternative_name`, or the unique candidate for that language when we also have a single staff for it) and anime-staff route (`Media.staff`, unique same-work name match). Confident matches set `staff.anilist_id` (only where NULL) and insert `staff_media` posters. Conflicts and ambiguities go to `.cache/images/anilist/reports/staff-ambiguous.json` (accepted: `staff-accepted.json`), never to the DB.
- Manga: `coverImage.extraLarge|large` -> cover, `bannerImage` -> banner in `manga_media` (`saveMedia` has no manga table, so the S1 placeholder filter is applied directly and rows are `ON CONFLICT DO NOTHING`).
- `--limit` counts work units per entity (character/manga batches' rows; for staff the characters of the voice route and the anime of the staff route).
- Package script wanted: `"images:anilist": "bun src/scripts/images/anilist.ts"`.
