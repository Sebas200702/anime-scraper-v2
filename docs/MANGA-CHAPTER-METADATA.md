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
  any MangaDex row, then MangaUpdates. Volumes never go down as chapters go up:
  the sequence with the most volumes is kept and a volume that breaks it is a
  mislabel and is dropped.
- Chapters no source places (`libs/manga-metadata/volumes`) take a volume only
  on evidence: a special (`53.6`) goes with its whole chapter, a gap between
  two chapters of one volume is that volume, and a gap between two volumes is
  filled when the sizes of the work's complete volumes leave one possible
  split. Those rows carry `volume-inferred` in `sources`: they are worked out
  again on every save, never count as evidence, and a reported volume replaces
  them. MyAnimeList totals of finished works close the end: everything in a
  work of one volume, and what follows the last known chapter when that is
  already in the last volume. The uncollected tail stays without a volume.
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

## Volumes from Wikipedia (`libs/manga-wiki-volumes`)

`enrich:refresh` step `manga:volumes` (every 30 days per work, English
Wikipedia) reads the `Graphic novel list` templates of the works that lack
volumes or chapters. The article comes from Wikidata (P4087, the MyAnimeList
manga id), its own or the one of its franchise or original, never from a
search by name; its `List of ... chapters` pages are followed.

- A list must run from each volume into the next, and agree with the volumes
  other sources report (75% equal, 90% within one volume). Otherwise the
  article must be about this work only and match the MyAnimeList totals: both,
  or one when there is nothing to compare. The list of a running work
  must end near its newest chapter. An article of several works needs
  three volumes in agreement, and a list longer than the finished work is
  refused. Berserk, whose first volumes are
  numbered apart, is refused.
- Accepted chapters carry `wikipedia` in `sources`. Their volume beats the
  label of a release, and chapters no other source has are added without a
  date. Only numbers are stored, no text.

Wikipedia answers `429` to one address after a few pages. With a
`proxies.json` the step reads through the pool (20 calls at once, 10 a minute
per address); without one it goes direct, slows down and waits `Retry-After`.

Run it alone with `bun run enrich:refresh --only manga:volumes` (`--dry`
counts the works due).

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

## False dates and titles

After every save `repositories/mangaCorrections.ts` takes out what cannot be
true (`libs/manga-metadata/corrections`). An empty value is better than a false
one:

- **Dates.** A date later than that of three later chapters (by more than 45
  days) is of a new upload, not of the release. So is a lone one out of order,
  or one before the work started. An official date counts only when it is at
  most 90 days after the first release: MANGA Plus republishes old chapters.
- **Titles.** `Chapter 53`, `[END]`, `v2 :`, scan credits and bare numbers are
  uploader notes. The note goes, the title stays.
- **Chapters of another work** (`repositories/mangaForeignChapters.ts`).
  MangaUpdates has one entry for a series and its pilot or sequel: of the works
  that share it, the one MangaDex confirms keeps the chapters. A finished
  one-shot never holds a series.

## Volume backfill

`bun run mangaMetadata:backfill-volumes` counts what would change in the stored
volumes; `--apply` writes it (no requests, about 10 s, safe to repeat). Add
`--requeue` once to read again the works that may have lost volumes to one
wrong label (`v70` on chapter 1 dropped volumes 1 to 69), then drain as in
step 5.

Dry run on 2027-01-01 (production dump of 2026-12-28): 30,115 works with
volumes, 9,350 chapters filled, 58 wrong labels corrected or removed, 574 works
to read again. Hiding known volumes, specials came back right in 98% of the
cases and chapters in gaps in 98% to 99%.

## Full backfill result (2026-12-15, local DB from the production dump)

87,120 works, 0 dead letters, 500 proxies, 600 in flight,
`MANGA_METADATA_ROTATE_UA=1`: about 2,000-2,900 works a minute. Result:
39,431 works with chapters, 1,095,047 chapters (81% dated, 171,752 official,
60% with volume, 18,926 titled), 139,721 volume covers for 31,984 works,
85,321 publication rows. Chapter titles are the gap: MangaUpdates has none and
MangaDex few.
