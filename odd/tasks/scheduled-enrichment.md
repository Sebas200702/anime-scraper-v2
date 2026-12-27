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
- **S9 — Author pictures.** User, on the sample of 60 profile pictures resolved with FxEmbed from the X link we hold: "yo no veo nada dudoso ahi, yo cargaria todos y una composicion con las iniciales de respaldo". Every author without a picture and with an X link gets the profile picture of that account (`avatar_url` from `api.fxtwitter.com/2/profile/{handle}`, never a request to x.com). A real photo or a picture from another source wins over it. The page links to the X profile. Without a picture, the page shows a composition with the person's initials (app side), not the cover of a work.
- **S10 — FxEmbed's 404 is unreliable.** Measured: 27 of 31 misses resolved on a second try, and even a well-known account got one. It often comes on a cold first request and clears shortly after, so a first miss says almost nothing: a run asks the misses again in up to two more passes, each at least 5 minutes after that handle's previous request. Retries count in the daily cap and stop at the run's deadline; an unfinished handle is left for the next run. What still misses waits 3 days, then the normal interval. A miss never retires a picture by itself: S8 needs the picture's own URL gone on two different days (at least 20 hours apart), plus an answer of 200 without a picture or misses on two different days; otherwise the picture stays. No column of `staff_media` can hold which X link a picture came from without a migration, so it is not recorded there.

## Tasks

- **T3** [S8-S10] Author pictures as a step: fetch, check, replace, retire — accepted (L4), after T1's corrections
- **T4** [S9] App: composition with initials wherever a person has no picture — app branch, after `fix/media-url-version`

- **T1** [S2-S7] Command, steps, state and tests — delegated (writer, sonnet)
- **T2** [S1] Production: schedule in Dokploy, first run watched — parent, after merge

## Log

- **L6** (2026-12-27, independent review): a refusal sticks for the run; `source = 'x'` counts as no picture to the other fillers and has priority 1000; retries after 429/503 count in the cap and stop at the deadline; "two days" is 20 hours; both author steps share one lock and a skipped run exits 3.
- **L5** (2026-12-27, coordinator check): the same 20 handles asked ten minutes later, 0.6 s apart, answered 200 in 18 of 20 (15 of 15 known-good). S10 rewritten: retries within the run; T3 reopened for it.
- **L4** (2026-12-27, user): "yo no veo nada dudoso ahi, yo cargaria todos y una composicion con las iniciales de respaldo". Sample: 60 usernames, 56 profiles found, 55 pictures, 54 agree with our author, 2 unclear, 0 wrong; 34 of 40 viewed are drawings or mascots, none explicit. Added S9, S10, T4. The cover as fallback is dropped.
- **L3** (2026-12-27, user): "lo de los autores debe detectar que imagenes ya no existen". Added S8 and T3.
- **L1** (2026-12-27, user): "no solo en esto sino que las tareas automaticas que hay alguna que actualice todas las nuevas fuentes de informacion que estamoas añadiendo correja ese error de los episodios todo".
- **L2** (2026-12-27): today only the sources in `src/config/incremental.ts` run on their own (hot, slow, manga, discover). The commands `enrich:*` and `images:*` ran once, by hand, so entities added later stay incomplete. The episode title error is fixed on `fix/tvdb-title-null` (b34b047, 677af97).
