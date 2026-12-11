# AniDB character images

`bun src/scripts/images/anidb.ts [--dry] [--limit N] [--from-cache-only] [--max-requests N]`

- Anime mapping MAL to AniDB: `.cache/anime-offline-database-minified.json`.
- Data: cached XML in `.cache/anidb/` first; uncached anime via the AniDB HTTP API
  (`ANIDB_CLIENT`, `ANIDB_CLIENTVER`), at most 1 request / 2.5 s, no proxy rotation.
  The run stops on a ban, API error 500/555 (or any other API error except
  "not found") and on any non-200 HTTP status. Responses are cached, so it resumes.
- Match: our cast of the MAL anime against `<characters><character>` of that
  anime, by order-insensitive romaji name (strict tokens, then long-vowel tolerant).
  A pair is accepted only when its key is unique on both sides. Characters without
  `<picture>` are skipped.
- Writes: `character_media` poster, source `anidb`, priority 35 (below MAL 25 and
  AniList 10), URL `https://cdn.anidb.net/images/main/{picture}`, through
  `saveMedia` (placeholder detector applies). `character_external.anidb_id` is set
  only when NULL and unused by another character. Nothing is overwritten or deleted.
- Local DB by default: the script refuses to write when `DATABASE_URL` is not
  local. Pass `--allow-remote` to opt in (e.g. production through a Tailscale TCP
  forward, `DATABASE_URL=postgres://...@anidev-db:5432/...`); the target host
  (never the password) is printed at start. `--dry` never writes and needs no flag.
