# Coverage backfill (Track D)

Objective: fill the catalog gaps left after the data reconciliation (anidev `odd/tasks/data-reconciliation.md`, Track D) with the scraper's existing sources, through the task queue. Branch `feat/coverage-backfill` (worktree `~/Projects/anime-scraper-v2-backfill`, stacked on `feat/data-reconciliation`). Delivery: `ask-on-risk` → chain decided when the forecast passes 400 lines. Tests: `bun test` (unit), `RUN_DB_TESTS=1 bun test tests/*.integration.test.ts` (Postgres).

## Specs

- **S1 — Queue + "missing field" initializers.** User: "Cola + initializers (Recommended)". Gaps are filled through `ingest.task` (leases, resume, `pg_try_advisory_lock`), with new initializers that enqueue only rows missing the field, not full crawls. Reusable: proven locally, then the maintainer runs the same commands on the production scraper.
- **S2 — Local first.** Runs target the local app DB (`postgres://anidev:anidev@127.0.0.1:5432/anidev`, container `anidev-v2-postgres-30k`) directly, like production writes to anidev's Postgres. Agents never connect to production. Before/after evidence with anidev `scripts/db/audit/audit.sql`.
- **S3 — Anime sheet fields from MAL, refreshed.** User: "Refrescar desde MAL". Studio (12,086 missing), score (10,055), rating (1,895), broadcast day for airing (222) come from MAL details (`anime_mal_details_hydration`); score and rating are also refreshed for rows that already have them. Nulls never overwrite values (existing sparse patch).
- **S4 — Staff `about`, all of it, as fast as possible.** User: "No se puede mejorar o maximisar la velocidad sin perder datos" → "usa las proxies de descargas que acabo de descargar para maximisar la velocidad". All 66,355 staff without `about`. Jikan is dead (L3): sources are MAL HTML (`malPerson`) and AniList. Speed levers: MAL HTML fanned out over the proxies, AniList batches (`id_in`, 50 per request) for staff with an AniList mapping, relevance ordering (staff of the most popular anime first), and the user's proxies (S7). No data dropped to gain speed.
- **S5 — Character `about`.** 173,092 characters without `about`: AniList batches for characters with `anilist_id`, MAL HTML (`malCharacters`) over the proxies for the rest; no Jikan (L3).
- **S6 — Episode titles: ani.zip only.** User: "Solo ani.zip". Fill placeholder `Episode N` titles with `enrich:episodes:anizip` for the anime that hold them; where ani.zip has no title the placeholder stays. Episodes whose air date is outside the anime's airing range (7,567) are reported by the audit, not changed.
- **S7 — Proxies.** The user's file `~/Downloads/proxyscrape_premium_http_proxies.txt` (100 authenticated HTTP proxies, `user:pass@ip:port`) becomes the worktree's `proxies.json` (gitignored; credentials are never committed, logged or copied into docs/tests). Each proxy keeps the scraper's existing per-host rate window (the gate is keyed `host|proxy`); dead proxies are dropped by the existing health logic. Sources the scraper already runs without a proxy (TVDB, MAL API client-id) stay as they are.
- **S8 — Leftovers from the reconciliation.** From anidev L16: re-resolve the 8 anime sharing one `anilist_id` via AniList (null when ambiguous); AnimeThemes hydration for the anime in the 230 `anime_music_sequence_collisions` and 30 `music_same_title_type_in_anime` groups so sequences and songs come from source; producer stray `Default` alias titles stay report-only.

## Tasks

Forecast: ~900 authored lines.

- **T1** [S7] Install `proxies.json` from the user's file; verify the proxy manager loads 100 and its health check keeps the working ones; no credential in git, logs, or output — delegated (writer, small) — **done**: `proxies.json` (mode 600, gitignored, 100 entries, not in `git status`); probe 1 req/proxy to MAL robots.txt: 49 OK / 51 generic fetch error / 0 blocked (cause unknown; re-probe before pruning). Findings for T3/T4: gate `host|proxy` per IP (`rateGate.ts:126`); `malHtml` `maxWorkers` 8 caps fan-out (`sources.ts:333`); `malPerson`/`malCharacters` hit API v2 (`api.myanimelist.net`), not HTML — confirm `about` is returned; eviction only after 10 net proxy faults, no startup health check
- **T2** [S1, S3] "Missing field" initializer mechanism + MAL details initializer (studio/score/rating/broadcast, plus score/rating refresh) — delegated (writer) — pending
- **T3** [S1, S4] Staff `about`: missing-field initializers for MAL HTML (proxied) + AniList batch, relevance ordering, parallel sources — delegated (writer, after T2, parallel with T4/T5) — pending
- **T4** [S1, S5] Character `about`: AniList batch + MAL HTML (proxied) fallback initializers — delegated (writer, after T2, parallel) — pending
- **T5** [S1, S8] AnimeThemes for collision/duplicate-group anime + `anilist_id` re-resolution for the 8 — delegated (writer, after T2, parallel) — pending
- **T6** [S2, S6] Local runs: audit before → T2–T5 queues + `enrich:episodes:anizip` → audit after; production runbook — delegated (worker) — pending

## Log

- **L1** (2026-12-09, user): "vamos con el backfill". Decisions (AskUserQuestion): execution "Cola + initializers (Recommended)"; staff about "No se puede mejorar o maximisar la velocidad sin perder datos"; episodes "Solo ani.zip"; conflicts "Refrescar desde MAL". Then: "usa las proxies de descargas que acabo de descargar para maximisar la velocidad".
- **L2** (2026-12-09, map): scraper sources/limits in `src/config/sources.ts` (Jikan 60/min, MAL API 60/min, malHtml 40/min, AniList 25/min, AnimeThemes 120/min, Kitsu 60/min); gate `src/core/rateGate.ts` keyed `host|proxy`; queue `ingest.task` seeded by `src/scripts/initialize*Tasks.ts`, drained by `bun src/scripts/incremental.ts`; MAL details `src/processors/mal.ts:110-141` (sparse patch `src/repositories/mal.ts:30-60`); staff `src/scripts/initializeMalPersonTasks.ts`; characters `src/repositories/anilistMedia/characters.ts:51`; episodes `src/scripts/enrichEpisodesAniZip.ts`; default DB `scraper_local` (`src/config/config.ts:34`).
- **L3** (2026-12-09, user): "Jikan esta muerto". Jikan is excluded as a source for every task; MAL HTML over the proxies and AniList batches replace it.
