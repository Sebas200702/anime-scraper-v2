# Entity enrichment: characters, staff, artists, studios, magazines

Objective: complete the data of every entity that is not anime or manga, from sources that match by exact id. Scraper branch `feat/entity-enrichment` from `main` (worktree `anime-scraper-v2-enrichment`); app changes (DDL, pages) go on their own app branch. Delivery: `ask-on-risk`. Tests: `bun test`; gate `bun run build`.
Data writes target the LOCAL database only. Production is a manual step of the maintainer.

## Specs

- **S1 — Purpose.** User: "tenemos varias falencias con personajes ,musica , actores , staff, artistas , estudios , revistas"; "evalua de manera integral de donde podemos extraer esa informacion para complementar la que ya tenemos".
- **S2 — Only what is missing.** Writes fill NULL or empty fields and never overwrite a value. Every run has `--dry` and `--limit`, reports found / filled / skipped / ambiguous per field, and can be resumed.
- **S3 — Match by id only.** Wikidata: people P4084 (MAL) or P11227 (AniList), characters P4085 (MAL) or P11736 (AniList), companies P11490, magazines P11300. If MAL and AniList ids point to different items, or one id maps to several items, skip and report. Never match by name alone.
- **S4 — Wikidata facts into existing columns.** `staff`: gender, date_of_birth, birthday. `character`: gender, date_of_birth, blood_type, height. `producer`: established (companies only). Dates keep their precision: a date known only to the year or month never becomes a full date.
- **S5 — AniList staff facts are fetched and dropped.** `services/anilistMedia/selection.ts` asks for them and `processors/anilistMedia.ts` maps them, but `repositories/anilistMedia.ts` writes only links. Persist them, fill-only. No new mass collection from AniList: its terms prohibit it.
- **S6 — New data needs app DDL.** Staff birthplace, blood type, height and links; artist image, bio and links; studio parent, website and links; magazine publisher, founding, website, demographic.
- **S7 — Studios and magazines share one id space by mistake.** MAL numbers companies and magazines separately, but both live in `producer`: 1,281 ids are used by both (id 1 is Studio Pierrot and Big Comic Original). Magazines need their own table before any magazine field is filled or shown.
- **S8 — Artists.** AnimeThemes GraphQL matches 2,720 of 15,066 artists (image for 1,560, links for most). Its licence must be read first.
- **S9 — Characters.** Wikidata covers about 3.5%. The larger source is the `about` text we already hold: parse age, height, weight, birthday and blood type from its labelled lines, with rules.

## Tasks

- **T1** [S2-S4] Wikidata facts for staff, characters and companies, into existing columns; local dry run — delegated — in progress
- **T2** [S2, S5] Persist AniList staff facts — delegated, same writer — in progress
- **T3** [S2, S9] Character facts from `about` — done, ceb8ddf; loaded in the local database (L5)
- **T4** [S7] App: magazine table, migration, move of the magazine rows, readers updated — blocked by a map of the readers; high risk items 1 and 3
- **T5** [S6] App DDL for staff, artist and studio fields, then schema mirror — after T4
- **T6** [S3, S6] Wikidata extra fields and links for staff, studios and magazines — blocked by T4, T5
- **T7** [S8] Artists from AnimeThemes — blocked by T5 and the licence check
- **T8** [S6] App pages show the new fields; character nicknames, already stored and never shown — blocked by T5

## Log

- **L1** (2026-12-26, user): "Bueno vamsoa evolucionar y mejorrar la informacion que muestar nuestra plataforma , ya tenemos una gran covertura con animes y mangas , pero tenemos varias falencias con personajes ,musica , actores , staff, artistas , estudios , revistas y tambien queremos añadir noticias a la plataforma , evalua de manera integral de donde podemos extraer esa informacion para complementar la que ya tenemos e implementar el nuevo panel de noticias"
- **L2** (2026-12-26, user): "Buenos has los dos cambios en paralelo el modulo de ia y la informacion faltante"
- **L3** (2026-12-26, measured on the local copy of production): characters 293,145 (gender 95,240, date_of_birth 1,830, blood 7,309, height 0, age 19,683). Staff 72,519 (gender, date_of_birth, favorites 0; birthday 21,172). Producers 3,024 (established 1,896). Wikidata matches 13,692 staff (new: gender 12,997, birth date 858 over `birthday`, birthplace 10,622, blood type 4,369, height 1,603) and 10,296 characters (new: gender 2,920, height 751, birth date 235, blood type 191); 430 companies (new: inception 27); 360 magazines. The query service was limited to about 1 request per minute because of an outage.
- **L4** (2026-12-26): music fields (album, duration, date on 20% of songs) have no task yet; the existing music providers must be measured first.
- **L7** (2026-12-26): T9 done ("feat(music): look songs up in their own Apple store") and run locally: album, duration and date from 5,326 to 6,567 songs, 1,239 new covers, no existing value changed (`.cache/backup-2026-12-26-music`). Six songs whose Apple link points to another song were skipped: 4293, 3654, 4140, 7586, 1000056889, 1000062989. Open: the regular task pipeline has no title check and can exceed 20 Apple requests a minute; 1,621 songs keep an old `source='store'` mark without an album; Apple's docs tie artwork to promoting its store, as with the covers stored before this feature.
- **L6** (2026-12-26): music and artists measured. Songs: 26,779, with album, duration and date on 5,326. The Apple lookup (`src/services/musicMeta.ts:88`) sends no `country`, so Japanese ids are not found: of 104 songs with an Apple id and no album, the Japan store had 47 and the US store 1; about 900 to 1,400 songs could be filled. It also marks `source='store'` when Apple returned nothing. 18,546 songs have no store link and no permitted route reaches them. Artists: 15,066, of which 1,834 carry a MAL person id; `staff` already holds an image for 1,780 of those, a biography for 1,711 and a birthday for 1,515, so the artist page can show them with no new data (T8). Wikidata by id covers 1,202 artists (links, country, dates). Not usable now: Deezer's terms forbid building a separate database, AnimeThemes' robots.txt blocks our agents and its terms are unread, MusicBrainz asks for a contact in the User-Agent (user's decision). New task T9: Apple lookup with the store's country.
- **L5** (2026-12-26): local runs, no existing value changed in either (compared with `.cache/backup-2026-12-26` and `.cache/backup-2026-12-26-about`). Wikidata: staff gender 12,854 and birth date 9,647 (both from 0 before this feature), birthday 21,767; characters gender 98,112, height 732, blood type 7,488; producers established 1,916. Biographies: height 10,715, weight 1,685, age 21,941, blood type 8,264. Agreement with stored values: height 92.9%, blood type 98.9%, age 89.6%. Character 284339 ("Height: 160m", age 14) cleared by hand: a new run fills it again until metres are treated as doubtful for a human age. Follow-ups: 2,687 birthdays without a year need a column (T5); about 2,050 older ages are stored in AniList formats such as "17-", which the page should print cleanly (T8). Waiting for the user: the 1,830 false birth dates.
