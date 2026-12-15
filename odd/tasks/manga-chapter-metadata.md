# Manga chapter metadata (batch catalog)

Scraper side of anidev `odd/tasks/manga-chapter-metadata.md` (specs S1-S5 and the log live there). Chapter metadata stops being resolved on demand: source `mangaMetadata` ingests it in batch from MangaBaka (crosswalk), MangaUpdates (release dates, publication facts) and MangaDex (numbers, volumes, titles). Metadata only, no reading links. Runbook: `docs/MANGA-CHAPTER-METADATA.md`.

## Tasks

- T2: mirror (`manga_chapter_info`, `manga_publication_info`, new `manga_external_ids` columns); `libs/manga-metadata` (parsers, pure merge, transport); `services|processors|repositories/mangaMetadata.ts`.
- T2b (S6): `manga_volume_info` mirror + `libs/manga-metadata/mangadex-covers.ts` (one cover per volume) written by the same task.
- T3: `initializeMangaMetadataTasks` + `mangaMetadata:seed-tasks`; `REFRESH_POLICY.manga_metadata_hydration` (hot 3 d = `currently_publishing`, cold 180 d) with the manga-aware branch in `genericManager.refreshSecondsForTask`; `slow` group; backfill runbook.

## Log

- L1 (2026-12-15): the schema mirror also picked up earlier anidev drift (`is_adult`, `is_safe`, `popularity`, media `width`/`height`, list indexes) that `schema:check` was already flagging.
- L2 (2026-12-15): live run on a scratch copy of the local DB: 4 manga, 2,056 chapter rows, idempotent second run (see runbook).
