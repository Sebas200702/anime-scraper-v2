# Scheduled enrichment: the new sources keep themselves up to date

Objective: one scheduled command that fills what new or incomplete entities lack, from every source already approved, so no load by hand is needed.
Branch `feat/scheduled-enrichment` (scraper, on top of `fix/tvdb-title-null`). Delivery: one PR. Runner: `bun test`, `bunx tsc --noEmit`, Biome on touched files.

## Specs

- **S1 — Purpose.** User: "no solo en esto sino que las tareas automaticas que hay alguna que actualice todas las nuevas fuentes de informacion que estamoas añadiendo correja ese error de los episodios todo".
- **S2 — One command.** `enrich:refresh` runs the approved steps in a fixed order and works from `dist/` in the production container. A failed step is reported and the others go on; the exit code tells. A lock stops two runs at once; a deadline ends it cleanly and the next run resumes.
- **S3 — Steps.** Character facts from the biography, Wikidata facts, entity facts, song data by store, and images of artists, studios and magazines. A new source (MusicBrainz) joins by adding one entry to the list.
- **S4 — Only what is needed.** Each run takes entities never tried by a step, then those whose last try is older than that step's interval. It never sweeps the whole catalogue again. The memory of what was tried lives in the database, not in a container file, since a deploy erases files.
- **S5 — Safe without a person.** Fill only, through the existing writers, value checks and sensitive filter. Merging artists, corrections, clean-ups and any delete stay manual and are not steps.
- **S6 — Polite.** Existing limits per host stay, one step at a time, no proxies for these sources, 429 and Retry-After honoured.
- **S7 — Visible.** Each run prints, per step: tried, filled, skipped, failed, left for later.
- **S8 — Dead pictures.** User: "lo de los autores debe detectar que imagenes ya no existen". A linked author picture is checked on a schedule. Gone (404 or 410): ask the source again; a new picture replaces it, and with no answer it is retired and the page falls back. A timeout, a 429 or a 5xx is not proof and changes nothing; retiring needs two failed checks on different days. Nothing else of the author is touched.

## Tasks

- **T3** [S8] Author pictures as a step: fetch, check, replace, retire — after the user accepts the sample of 60

- **T1** [S2-S7] Command, steps, state and tests — delegated (writer, sonnet)
- **T2** [S1] Production: schedule in Dokploy, first run watched — parent, after merge

## Log

- **L3** (2026-12-27, user): "lo de los autores debe detectar que imagenes ya no existen". Added S8 and T3.
- **L1** (2026-12-27, user): "no solo en esto sino que las tareas automaticas que hay alguna que actualice todas las nuevas fuentes de informacion que estamoas añadiendo correja ese error de los episodios todo".
- **L2** (2026-12-27): today only the sources in `src/config/incremental.ts` run on their own (hot, slow, manga, discover). The commands `enrich:*` and `images:*` ran once, by hand, so entities added later stay incomplete. The episode title error is fixed on `fix/tvdb-title-null` (b34b047, 677af97).
