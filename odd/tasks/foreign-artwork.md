# Foreign artwork: images that belong to another title

Objective: find every anime whose TVDB/TMDB artwork belongs to another title, remove it, and stop it from being stored again.
Branch `fix/foreign-artwork` (from `origin/main` 36ee3b7). Delivery: `ask-on-risk`. Tests: `bun test`. The app repo (`anidev-v2`) owns the DB schema: no schema change here.

## Specs

- **S1 (audit)**: "revisa la base de datos audita todos los casos similares". A read-only audit covers every anime with artwork from sources `tvdb`, `tmdb` and `anizip`, and every stored `tvdb_id` / `tmdb_id`. For each (anime, provider title that owns the stored images) it gives a verdict with its evidence. Known case that must be reported as foreign: MAL 32281 (Kimi no Na wa. / Your Name.), `tvdb_id` 341.
- **S2 (diagnosis)**: "dignostica el porque paso". Each foreign case is attributed to a cause, with counts per cause.
- **S3 (prevention)**: "evita que vuelva a ocurrir". No path stores artwork of a title that was not confirmed to be the anime (or the series that contains it as a season), and an id is never looked up in the wrong namespace (series vs movie).
- **S4 (cleanup)**: foreign artwork rows and the wrong ids that produced them are removed, legitimate art stays, and the removed rows are kept in a backup table so the cleanup can be undone. The default is a dry run.
- **S5 (assumption)**: season entries that share the TVDB/TMDB series of their franchise are legitimate, not foreign.

Facts established before the audit:

- `src/scripts/seedTvdbIds.ts` `matches()` accepts a candidate when one normalized name contains the other, with year +-1: `callmebyyourname` contains `yourname`, 2017 is within 1 of 2016.
- `pick()` breaks ties between several valid candidates (lowest id) although the header says ambiguous matches are discarded.
- TVDB and TMDB number series and movies separately; the same number is a different title in each. `anime_external_ids` does not store the kind.
- `src/services/tmdb.ts` `fetchTmdbSeries` tries `/tv/{id}` then `/movie/{id}`; `src/scripts/images/tmdbArt.ts` falls back to the other kind on 404; `seedTmdbIds.ts` asks `/series/{tvdb_id}` for movies too; `ani.zip` ids are filled without a kind.
- `isTvdbAnimated` (added 2026-12-13) runs only on new writes. The TVDB art was stored on 2026-12-12 and only TMDB got an audit (`tmdbLiveActionAudit.ts`).
- Local DB is today's production backup: 1,488 movies hold a `tvdb_id` and none is confirmed by `ingest.anime_mapping_reference`; 293 `tvdb_id` and 303 `tmdb_id` are shared by movies and non-movies.

## Tasks

- [x] T1 (S1, S2) read-only audit script and report. Route: delegated writer. Commit: `feat(images): audit artwork that belongs to another title`.
- [x] T2 (S3) strict matching and kind-safe fetch, identity check before storing. Route: delegated writer. Commit: `fix(images): store provider artwork only for confirmed titles`.
- [x] T2b (S3, S5) gate the ani.zip art, ids and episodes; check the gate against the real audit verdicts. Route: delegated writer. Commits: dec0e04, 022b729.
- [x] T3 (S4, S5) cleanup with backup and undo, dry run by default; applied locally (24,264 rows). Route: delegated writer. Commit: `feat(images): remove artwork of other titles with backup and undo`.
- [x] T4 (S1-S5) independent verification of 50f57ae (high risk: deletes stored data).
- [x] T6 (S1, S3, S4) correction batch for the T4 blockers, corrected v2 SQL, then one recheck. Route: delegated writer.
- [x] T5 (S3, S5, L2) refill correct art with the fixed code, local DB first, with SQL for production. Route: delegated writer.

## Log

- L1 (2026-12-26, user, verbatim): "Papi tenemos un problema y es que e hay imagenes que no corresponden a el anime que estan enlazado ejemplo yourname revisa la base de datos audita todos los casos similares y dignostica el porque paso i vita que vuelva a ocurrir"
- L2 (2026-12-26, user, verbatim): "dale busca ma imagenes con las correciones"
- L3 (2026-12-26) T4 on 50f57ae failed: 11 legitimate rows removed (TVDB reused the id in the image URL), foreign TMDB banners left as unattributed, live-action art left in `review`, and owners without genres pass the gate. One correction batch covers all of them (T6); T5 writes are paused until it lands. cleanup.sql v1 must not run on production.
- L4 (2026-12-26) T6 done: 1b5c6bb, aaddd69 (a reference id never proves animation), f945c22 (titles judged by eye). T4 recheck passed on `v2/cleanup.sql`; `final/cleanup.sql` differs from it only by MAL 1570, 2214, 2841, 8285, 26085 and the replacement id of 12355. 25,065 rows deleted, 60 last posters kept.
- L5 (2026-12-26) T5 done on the local DB: 8,566 rows on 2,116 anime, 872 TVDB and 2,898 TMDB ids; 0 foreign in the audit, 0 wrong in 80 images viewed, 0 removed rows added back. Anime with a background 9,293 -> 8,368 -> 10,050, clearlogo 7,368 -> 6,708 -> 7,544, banner 13,261 -> 12,473 -> 12,538. 41 TVDB lookups failed and can be retried. T5 has no independent verification.
- L6 Production, by the maintainer only: deploy the fixed scraper, then `final/cleanup.sql`, then `v2/refill.sql`. Undo in the reverse order: `v2/refill-undo.sql`, `final/undo.sql`. App caches may keep old images until they expire: not examined.
