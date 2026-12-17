# Manga chapter metadata: ingest and backfill

Source `mangaMetadata` (task `manga_metadata_hydration`, one per manga) fills
the chapter catalog and the per-work publication facts in batch. It replaces
the on-demand resolution of chapter metadata; the reader's page sources
(`manga_chapter*`, `POST /v1/resolve-manga*`) stay on demand and untouched.

Metadata only: no reading link, provider `ref` or page URL is stored.

## Sources

| Source | Endpoint | Gives |
| --- | --- | --- |
| MangaBaka | `GET /v1/source/my-anime-list/{malId}` | crosswalk MAL → MangaUpdates (base-36 id) / MangaDex; final volume, total chapters, licensed, publishers |
| MangaUpdates | `GET /v1/series/{id}`, `POST /v1/releases/search` | latest chapter, licensed, scanlation completed, anime adaptation range, publishers, magazines; per-chapter release date + group |
| MangaDex | `GET /manga?title=` (exact `links.mal` only), `/manga/{id}/aggregate`, `/manga/{id}/feed` (en, ja), `/cover?manga[]=` | every chapter number + volume (aggregate); titles, native titles, upload date, official groups (feed); one cover per volume (covers) |

Ids already stored in `manga_external_ids` skip the lookups.

## Merge rules (`libs/manga-metadata/merge.ts`)

- One `manga_chapter_info` row per `(manga_id, number)`.
- Title / native title / volume / page count: official MangaDex release, then
  any MangaDex row, then MangaUpdates. A volume lower than one already seen on
  an earlier chapter is a mislabel and is dropped.
- Date: earliest **official** release (MANGA Plus, Viz, English publishers of
  the series), then the first MangaUpdates release, then the MangaDex upload
  date. `published_official` / `published_by` say which.
- Volume covers (`manga_volume_info`): one per volume, original `ja` edition
  first, then `en`, then any locale; alternate covers (`1.1` next to `1`)
  are skipped. A chapter's thumbnail is its volume's cover; chapters not yet
  collected in a volume fall back to the manga cover (anidev side).
- Publication: MangaUpdates beats MangaBaka per field; the latest chapter also
  considers the merged rows.
- Upserts never regress: a value the new run lacks keeps the stored one.
- False chapters are left out, and deleted when already stored (`purge`). A
  chapter that is only missing from a run is never deleted: MangaDex takedowns
  remove real ones.
  - Decimals whose every MangaDex entry is an external link. Manga UP! sells
    each chapter in parts (`1.1`, `1.2`), and `/aggregate` lists them. Whole
    numbers are kept.
  - A year as a chapter number (`2019` after `72`), reported by MangaUpdates
    alone.
  - Releases of other works: for a series missing from its search index,
    MangaUpdates answers with the releases of the whole site. Every release is
    checked against the series id (`include_metadata`).
- Dates before 1900 are placeholders (`1111-11-11`) and are ignored.

MangaDex `includeExternalUrl=1` returns external chapters **only**; leave it
out to get all of them.

Known coverage limit: licensed series have few English titles on MangaDex
(their chapters were removed there). Dates and volumes stay complete through
MangaUpdates; official titles for those series need another source (planned:
Wikipedia chapter lists).

## Refresh policy

`manga_metadata_hydration`: `hot` 3 days for `manga.status =
'currently_publishing'`, `cold` 180 days otherwise.

It runs in its own group, `bun run incremental:manga` (budget 1,400, deadline
5 h), scheduled every 6 h (`30 */6 * * *`). About 13.4k ongoing works every 3
days plus 73.7k others every 180 days is roughly 4,900 tasks a day; the run
allows 5,600. The shared `slow` run (150 per source, 10 minutes for every
source) would do about 600.
Measured on one IP without proxies (2026-12-15): about 11 works a minute, no
failures, so a full run takes about 2 h.

## Rate limits

Per (host, egress IP), on top of the RateGate (which guards MangaUpdates):

| Host | Default | Env |
| --- | --- | --- |
| api.mangaupdates.com | 1/s, 20/min | `MANGA_METADATA_MANGAUPDATES_PER_SECOND` / `_PER_MINUTE` |
| api.mangadex.org | 3/s, 150/min | `MANGA_METADATA_MANGADEX_PER_SECOND` / `_PER_MINUTE` |
| api.mangabaka.org | 2/s, 60/min | `MANGA_METADATA_MANGABAKA_PER_SECOND` / `_PER_MINUTE` |

MangaUpdates throttles by User-Agent across every IP (measured 2026-12-15:
429s follow the UA, not the proxy). Its requests therefore
use a browser UA fixed per proxy, in backfills and in the regular refresh
(maintainer decision, accepting the risk of a block). Per-IP limits and
`retry_after` cooldowns still apply, and the other hosts keep
`anidev-metadata/1.0`. If MangaUpdates blocks us, set
`MANGA_METADATA_ROTATE_UA=0` to go back to the identifying name.

Tasks in flight: `MANGA_METADATA_MAX_WORKERS` (default 4) together with
`INCREMENTAL_MAX_IN_FLIGHT`; claimed batch: `MANGA_METADATA_TASK_BATCH`
(default 50, which fits the 15 min lease on one IP). The manager drains a whole batch before claiming the next,
so a proxied backfill wants a large batch, e.g. 600 in flight, batch 10000,
`TASK_LEASE_SECONDS=3600` (so the reaper never recycles live tasks).

## Backfill

One command runs the migration, seed, drain, spread and verify steps below (resumable; rerun to continue):
`DATABASE_URL=... SCRAPER_DIR=<this repo> bash scripts/db/manga-metadata-backfill.sh`
from anidev (`--restore-dump <prod.sql.gz>` first refreshes a local DB from a
production dump, keeping the old DB renamed).

Order matters: the schema first (anidev owns the DDL), then the scraper.

1. **Migration (anidev).** Deploy anidev with migration
   `0037_manga_chapter_metadata` and run `bun run db:migrate`, or apply it by
   hand with anidev's `odd/tasks/manga-chapter-metadata-prod.sql` (the same
   SQL plus the drizzle ledger row, so `db:migrate` skips it later; a second
   run aborts on its guard). Additive: three new tables, three nullable columns.
2. **Deploy the scraper** with this source (the mirror already has the new
   tables: `bun run schema:check`).
3. **Persist the policy** (optional; `REFRESH_POLICY` is the fallback):
   `bun run db:seed-policy`.
4. **Seed one task per manga**, most-read first:
   `bun run mangaMetadata:seed-tasks`
5. **Drain** (resumable; rerun until the queue is empty):

   ```bash
   bun src/scripts/incremental.ts --drain --sources=mangaMetadata --budget=100000 --deadline=172800
   ```

   With the proxy pool (`SCRAPER_MODE=backfill`), raise
   `MANGA_METADATA_MAX_WORKERS` (e.g. 40): every budget above is per IP.

6. **Spread the refresh dates**, once: `bun run mangaMetadata:spread-refresh`.
   A bulk backfill completes every work on the same day, so the finished ones
   would all fall due together 180 days later.

7. **Schedule** `bun run incremental:manga` (see Refresh policy).

8. **Verify**:

   ```sql
   select count(*) mangas, sum(n) chapters, sum(dated) dated, sum(official) official, sum(titled) titled
   from (select manga_id, count(*) n, count(published_at) dated,
                count(*) filter (where published_official) official, count(title) titled
         from manga_chapter_info group by 1) t;
   select count(*) from manga_publication_info;
   select status, count(*) from ingest.task where source = 'mangaMetadata' group by 1;
   ```

Measured locally (single IP, 2026-12-15, covers included): Chainsaw Man 5.4 s (247 chapters,
232 dated, all official), One Piece 25 s (1,202 chapters, 1,202 dated, 526
official), Berserk 3.7 s (406 chapters), Solo Leveling 5.0 s (201 chapters);
a second run wrote the same 2,056 rows (idempotent). Chapters with a volume cover: One Piece 1,060/1,202, Chainsaw Man 201/247, Berserk 381/406, Solo Leveling 155/201. Most of the 87k catalog
is short series (2-4 requests). The long tail is MangaUpdates paging, about
1 s per 100 releases on one IP.

After the backfill the `incremental:manga` run keeps it current; the page
visit is no longer what triggers chapter metadata.

## Repair after the false-chapter fix

Once, after deploying it: `bun run mangaMetadata:repair` clears the stored
placeholder dates and queues every manga with chapters again. Then drain as in
step 5 and run `bun run mangaMetadata:spread-refresh`.

Use the proxy pool with `MANGA_METADATA_MAX_WORKERS=30` and
`INCREMENTAL_MAX_IN_FLIGHT=30`. Measured 2026-12-16: 30 in flight gives about
250 works a minute with no failures (under 3 h for the 39,431 works); 600 in
flight made MangaUpdates answer `503 The server is overloaded` and the drain
stop. Run the drain directly: `manga-metadata-backfill.sh` retries failed
rounds at once, which keeps the load on.

## Full backfill result (2026-12-15, local DB from the production dump)

87,120 works, 0 dead letters, 500 proxies, 600 in flight,
`MANGA_METADATA_ROTATE_UA=1`: about 2,000-2,900 works a minute. Result:
39,431 works with chapters, 1,095,047 chapters (81% dated, 171,752 official,
60% with volume, 18,926 titled), 139,721 volume covers for 31,984 works,
85,321 publication rows. Chapter titles are the gap: MangaUpdates has none and
MangaDex few.
