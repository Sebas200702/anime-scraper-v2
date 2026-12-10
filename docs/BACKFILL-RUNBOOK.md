# Coverage backfill - production runbook

Command sequence the maintainer runs against the production scraper/DB.
Proven locally on a copy of the catalog (anidev, Postgres in Docker). Nothing
here connects to production on its own: set `DATABASE_URL` explicitly for every
command and double-check host and database before each write.

Only data that is truly missing is enqueued. Do NOT run `mal-details-refresh`
(it re-fetches the whole catalog; it was cancelled during the local run).

## Environment (names only)

- `DATABASE_URL` - target Postgres (app catalog DB)
- `MAL_CLIENT_ID` - MAL API v2 client id (anime details)
- `SCRAPER_MODE=backfill` - raises in-flight workers for proxied sources
- `proxies.json` in the repo root (gitignored; one `user:pass@host:port` per
  entry). Never commit, log or paste it.

## 1. Backup

```bash
pg_dump -Fc -d "$DATABASE_URL" -f anidev-pre-backfill-$(date +%Y%m%d).dump
```

Local size was ~72 MB (took seconds).

## 2. Audit before

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -F, -f scripts/db/audit/audit.sql > audit-before.csv
```

(`audit.sql` lives in the anidev app repo.) Extra counts the audit lacks:
`SELECT count(*) FROM anime WHERE rating IS NULL`.

## 3. Ingest schema (only if `ingest.task` is missing)

```bash
bun run db:ingest-schema
```

Idempotent. Creates only `ingest.task`, `ingest.task_policy`, `ingest.run` and
the scraper-owned `miruro_*` staging tables. No catalog DDL.

## 4. Proxy check

Probe each proxy once against `https://myanimelist.net/robots.txt` (timeout 15 s,
concurrency 10). Locally 100/100 answered 200. Under load the provider answers
`429 Too Many Requests` on the CONNECT tunnel for some requests; the transport
retries them, so throughput is lower than the per-IP maths predicts (see timings).

## 5. Enqueue (missing rows only)

```bash
export DATABASE_URL=...
for t in anilist-id-conflicts mal-details-missing staff-about-missing \
         character-about-missing animethemes-music-conflicts; do
  bun run backfill:missing --target "$t"
done
```

Local result: anilist-id-conflicts 16, mal-details-missing 15,957,
staff-about-missing 66,355, character-about-missing 139,298,
animethemes-music-conflicts matched 0 (needs AnimeThemes slugs; the slug list
endpoint was unavailable, 181 unresolved).

## 6. Drain (one process per host group; each source has its own lock)

```bash
export SCRAPER_MODE=backfill MAL_CLIENT_ID=...
# group A: AniList + MAL API (different hosts)
bun src/scripts/incremental.ts --drain --sources=anilist --budget=100 --deadline=3600
bun src/scripts/incremental.ts --drain --sources=mal --budget=40000 --deadline=86400
# group B: MAL HTML through the proxies, one source at a time
bun src/scripts/incremental.ts --drain --sources=malPeople --budget=70000 --deadline=86400
bun src/scripts/incremental.ts --drain --sources=malCharacterPage --budget=140000 --deadline=86400
```

Run groups A and B in parallel with `nohup ... > log 2>&1 &`. Resume is safe:
re-running the same command continues from `ingest.task` (pending rows only).
Progress:

```sql
SELECT source, status, count(*) FROM ingest.task GROUP BY 1,2 ORDER BY 1,2;
```

## 7. Episode titles (ani.zip only)

```bash
bun run enrich:episodes:anizip -- --limit 30000 --concurrency 3 --delay-ms 400
```

Picks anime with `Episode N` placeholder titles or empty synopsis, most popular
first. Where ani.zip has no title the placeholder stays.

Without `--force` the run is fill-only: real titles are never overwritten
(only empty or `Episode N` ones), and `aired` is set only when NULL/blank or
when the stored date is more than 31 days outside the anime's
`aired_from`..`aired_to` range (a Jan 1 `aired_to` counts as the end of that
year; NULL `aired_to` has no upper bound). `--force` overwrites any differing
value.

## 8. Audit after

Re-run step 2 into `audit-after.csv` and diff the two.

## Timings observed locally

See the "Observed" section appended below by the local run.
