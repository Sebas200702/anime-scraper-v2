# MusicBrainz artists: identity and facts for artists we know only by name

Objective: confirm who an artist is from the artist and one of their songs together, then fill the page from MusicBrainz and the Wikidata item it names.
Branch `feat/musicbrainz-artists` (scraper, from main). Delivery: one PR. Runner: `bun test`, `bunx tsc --noEmit`, Biome on touched files.

## Specs

- **S1 — Purpose.** User: "https://anidev.app/artist/10043/freddie-mercury porque este artista tiene poca info si es el mismisimo freddie mercury". Baseline in production, 2026-12-27: 13,812 visible artists, 10,503 with no external id, no `mal_id` and no fact.
- **S2 — Approved sequence.** Proposed: "Empezaría por Freddie Mercury y una muestra de 200, y te muestro el resultado antes de cargar nada en producción". User: "si porfa". Nothing is loaded into production, and the full run does not start, before the user sees that result.
- **S3 — Identity.** An artist is confirmed only when a MusicBrainz recording carries the same title as one of our songs of that artist AND credits an artist whose name or alias equals ours, after the project's existing normalisation. Two different MusicBrainz artists that both pass is a doubt. A name alone never confirms. Doubts are reported, not stored.
- **S4 — Fill only.** Never change or delete a stored value. Reuse the writers, value checks and sensitive filter of `src/libs/entity-facts`. Never collect sensitive facts about real people, death cause or place, birth or maiden names.
- **S5 — Source terms.** Core data only (CC0). At most one request per second, one at a time, honour 503 and Retry-After, cache every answer on disk, resumable. The User-Agent names a generic client and no person, email address or project.
- **S6 — Data.** Artist kind, country, begin and end dates in the stored partial formats, aliases, members and groups between artists we hold, official links, MusicBrainz id, and the Wikidata id, through which the existing Wikidata step adds its facts.

## Tasks

- **T1** [S3-S6] Search, match and dry-run report, run on artist 10043 and a sample of 200 — delegated (writer, sonnet)
- **T2** [S2, S4] Full local run and production file with undo — after the user sees T1

## Log

- **L1** (2026-12-27, user): "https://anidev.app/artist/10043/freddie-mercury porque este artista tiene poca info si es el mismisimo freddie mercury". Then, to the MusicBrainz proposal: "si porfa".
