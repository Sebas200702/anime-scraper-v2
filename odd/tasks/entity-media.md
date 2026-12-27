# Entity media: images for artists, characters, staff, voice actors and studios

Objective: give the entities with no image or a single one more correct images. Scraper branch `feat/entity-media`, based on `fix/foreign-artwork` (worktree `anime-scraper-v2-entity-media`). App changes (artist images) go on their own app branch. Delivery: `ask-on-risk`. Tests: `bun test`; gate `bun run build`.
Data writes target the LOCAL database only. Production is a manual step of the maintainer.

## Specs

- **S1 — Purpose.** User: "Vamos a crear y obtener media de las entidades que tiene muy poco o ninguna me refiero a artistas , personajes , staff , voice actors y demas estos solo tienen una sola imagen o niguna podriamos nutrirlos mejor".
- **S2 — The image must be of that entity.** Match by external id, or by name only inside the same work (cast, credits, songs) with a unique match. Never a global search by name alone. Doubtful matches are reported, not stored. (Rule carried over from `odd/tasks/image-coverage.md` S2, and from the foreign artwork incident.)
- **S3 — Additive.** Never overwrite, delete or demote a stored image. Write through `saveMedia` and its placeholder detector, with `source` and `priority`. Every run has `--dry` and `--limit`, a cache and a rate limit, and can be resumed.
- **S4 — No duplicates.** The same picture from two providers or in two sizes does not count as a second image.
- **S5 — Artists have no image table.** `artist` only reaches images through `artist.mal_id` -> `staff_media`. It needs its own table in the app (DDL plus readers), then the schema mirror here.
- **S6 — Source terms.** Read a provider's terms before bulk use. No new mass collection from AniList (`entity-enrichment` S5).
- **S7 — Order.** Artists first. User: "los artistas tambien amplialos, ahi dice solo staff, no es conveniente, hay que ampliarlo ya que es el hueco principal". They need images of their own from several sources; the linked staff image is only the fallback. Then main characters, voice actors and studios with many anime.

- **S8 — Every entity page has a Media section.** User: "la idea de esta espacion es que en todas las entidades haya un apartado de media  asi como en manga y anime". Characters, staff (voice actors included), artists, studios and magazines get the `media` tab that anime and manga have, built with the same gallery and viewer. Assumption: as in anime, an entity with no image shows no tab.

Assumption: "crear" means building the records and collecting existing images, not generating pictures of people or characters with AI.

## Tasks

- **T1** [S2, S4, S6, S7] Measure each candidate source on samples: coverage, extra images, match correctness, terms — delegated, read-only — in progress
- **T2** [S5] App: artist image table, migration, readers, `/media` route — blocked by T1; high risk item 3
- **T3** [S2-S4] Scraper: source scripts chosen from T1 — blocked by T1
- **T4** [S3, S7] Local run, visual check of a random sample, coverage before and after — blocked by T2, T3
- **T6** [S8] App: `media` tab for characters and staff, with the images already stored — delegated, app branch `feat/entity-media` (worktree `~/Projects/anidev-v2-wt/entity-media`, based on `feat/entity-enrichment`) — in progress
- **T7** [S5, S8] App: `media` tab for artists, studios and magazines — after T2 and T6; magazines after the producer split
- **T8** [S3, S4] Mark the same picture from different providers (perceptual hash, best version kept visible, nothing deleted), for stored images and for new ones — with the T2 migration
- **T5** Production SQL with undo, for the maintainer — blocked by T4

## Baseline (local database, 2026-12-26)

| Entity | Total | No image | One | More |
|---|---|---|---|---|
| Main characters | 35,252 | 1,754 | 3,456 | 30,042 |
| Other characters | 257,893 | 33,984 | 110,429 | 113,480 |
| Voice actors | 25,136 | 3,311 | 6,394 | 15,431 |
| Anime crew (not voice) | 12,924 | 5,664 | 2,325 | 4,935 |
| Other staff (manga and uncredited) | 34,459 | 31,389 | 1,625 | 1,445 |
| Artists | 15,066 | 13,286 | 118 | 1,662 |
| Studios and producers | 3,024 | 1,219 | 1,802 | 3 |

537 artists with five or more songs and 287 producers with five or more anime have no image. Counts are distinct URLs, so S4 may lower "More".

## Log

- **L1** (2026-12-26, user): "Vamos a crear y obtener media de las entidades que tiene muy poco o ninguna me refiero a artistas , personajes , staff , voice actors y demas estos solo tienen una sola imagen o niguna podriamos nutrirlos mejor"
- **L2** (2026-12-26): `image-coverage` already ran AniList, Kitsu and the MAL galleries in full, so the gaps left are mostly entities those sources do not cover. `entity-enrichment` (another session) owns text facts and listed artist images in its S6 and S8; coordinate the artist table with it before T2.
- **L3** (2026-12-26, user): "comunicate con el otro agente para cordinarse". Agreed with the `entity-enrichment` session: images belong here, including artist images; facts, bio, links and the magazine split belong there. `artist_media` and a shared `artist_external_ids` go in this feature's app migration; whoever merges second regenerates its migration number (0053 and 0054 are taken on unmerged branches). Artist pages will show the matched staff image as the fallback, `artist_media` first. No edits to the app's artist, staff, character or producer schema files while its writer runs.
- **L4** (2026-12-26): hold image writes for the 1,281 producer ids shared with magazines and for magazine-only ids until the split is done. AnimeThemes: robots.txt blocks agents, terms unread. Reported by the other session, to be checked in T1: Deezer's terms forbid building a separate database; Apple ties artwork to promoting its store. MusicBrainz needs a contact address the user has not chosen.
- **L5** (2026-12-26, user): "porque anilist no si ya la usabamos y animethemss tambien la seguimos usando en las musicas, usando su api, y sientoq que para imagenes y metadatos se podrian ampliar las fuentes , cordinence entre ustedes dos para ampliar las fuentes y solucionar anime themes y anilist"
- **L6** (2026-12-26): sources read. AnimeThemes: corrects L4; robots.txt allows `*` and blocks only named AI crawlers; the API is open to third parties at 90 requests/min; commercial or competitive use needs their approval. Back in T1. AniList (`AniList/docs`, terms-of-use.md): "Hoarding or mass collection" is "strictly prohibited", and so is use in competing list or tracker services; limit now 30 requests/min. 19,031 characters without an image have an AniList id, and the full run of 2026-12-11 already met 18,501 placeholders, so a new run would add little. No new AniList work until the user decides.
- **L7** (2026-12-26, user): "y los artistas tambien amplialos, ahi dice solo staff, no es conveniente, hay que ampliarlo ya que es el hueco principal". S7 rewritten, T1 widened to AnimeThemes, ids from song links, Wikidata by those ids, TMDB singers, TheAudioDB, fanart.tv and others.
- **L8** (2026-12-26): agreed with `entity-enrichment`: one AnimeThemes run from here, raw JSON kept for its text facts; the full run waits for the user's answer on the "competitive or commercial" clause. It also reports that `character_nickname` holds voice actors' aliases (a person id used as a character id); check images for the same mix-up.
- **L9** (2026-12-26, user), asked whether to write to AniList and AnimeThemes for permission: "ya les escribi no hay problema". Both sources are open for this feature. How we use them: published limits (AniList 30/min, AnimeThemes 90/min), one address with no proxy pool, our own User-Agent, only entities with a gap. This replaces the hold in L6 and L8.
- **L10** (2026-12-26, user): "la idea de esta espacion es que en todas las entidades haya un apartado de media  asi como en manga y anime". New S8, T6 and T7. Permission from AniList and AnimeThemes: the user told the `entity-enrichment` session "ya dijieron que si".
- **L11** (2026-12-26, user): "no existe pagina de detalles de canciones". `/music/:id/:slug` is the player page and has no tabs, so songs are out of S8 and T7.
- **L12** (2026-12-26): T6 seen in the browser (localhost:4345): tab, viewer, single image and overview preview work for characters and staff. Defect: the same picture shows once per provider (Spike Spiegel: AniList, MAL and Kitsu; Kana Hanazawa: two). 122,752 characters and 20,710 staff have images from two or more providers, so S4 needs image hashes: new T8.
- **L13** (2026-12-27): T6 committed in the app (eca3ee0c); suite 12,631 passed; phone width not seen. T1 done. Artists: no-request staff links proven by a shared anime +1,317, AnimeThemes +619 (2,852 artists downloaded, 1,589 with an image), so artists with an image go from 12% to 25% and song credits covered from 40% to 54%; credited members of composite names would reach 62% of credits. Rejected by terms: Deezer, Spotify, Last.fm, Discogs, ANN; Apple leans reject. AniList: 0 real images for 3,158 staff and 2 for the first 1,000 characters. TMDB people and TVDB people add little (samples of 40). TMDB logos: about 100 of the 687 studios with none. Perceptual hash samples (MAL and Kitsu only): about half of the entities with "more than one" image hold a single picture, so T8 matters more than new sources for characters and staff. TMDB terms: no caching beyond 6 months, attribution, no use with an AI application.
- **L14** (2026-12-27): schema for T2. `artist_media` as `staff_media`, FK `artist.id`; `artist_external_ids` (artist_id PK; animethemes_id, animethemes_slug, mal_person_id, anilist_id, anidb_id, ann_id int; spotify_id, musicbrainz_id text; timestamps); nullable `duplicate_of` (self reference, set null on delete) on character_media, staff_media and artist_media for T8.
- **L15** (2026-12-27, user), about TMDB's six-month cache limit and AI clause: "no  entiendo solo son metadatos y no va a pasar por ninguna ia , que los traiga tambien". TMDB data is in: metadata by the `entity-enrichment` session, refreshed before six months, never sent to an AI provider. The app credits TMDB and AnimeThemes (missing until now).
- **L16** (2026-12-27): app migration 0054 (additive) applied to local `anidev`. Production needs it before the app deploy.
- **L17** (2026-12-27): local `anidev` has 2,174 artist images, 3,174 artist id rows and 498 new `artist.mal_id`; artists with an image went from 12% to 21%, song credits from 40% to 50%. 601 links were skipped because a duplicate artist row already holds the MAL id. App: artist Media tab and credits committed on `feat/entity-media`; seen at 390 px and 1440 px; `bun run test` 12,648 passed; no build, no E2E.
- **L18** (2026-12-27): `images:duplicates` calibrated on 241 pairs seen by eye: 0 wrong of 172 accepted, about 9 of 10 copies found. The hero always stays and absorbs its copies, larger ones included. Full run estimated at 21 h and 29 GB (main characters 7 h, voice actors 8 h); not started, waits for the user.
- **L19** (2026-12-27, user), on running the duplicate detection: "Que tiene de malo imagenes duplicadas los animes y mangas los tienes yo lo dejaria asi". Decision: repeated pictures stay visible. `images:duplicates` is not run; `duplicate_of` stays NULL everywhere. The script and columns remain, unused.
- **L20** (2026-12-27): the `entity-facts` session merges duplicate artists (it reports the user's approval: "si hazlo y busca la manera de unir los que faltan"). No row is deleted; 0056 adds `artist.merged_into`. Production order: 0054, our artist load, 0055/0056, facts, merge. Undo in reverse.
- **L21** (2026-12-27): T4 and T5 done for artists. 140 cases checked by eye: 1 wrong picture (3509 Ichiko, another singer in AnimeThemes: excluded), 0 wrong of 40 new links, 0 wrong of 40 only-picture artists. Doubtful links kept: 8225 nao, 8940 MAO, 3340 HANA (one-word names that may cover several people). Production SQL in `.cache/images/artists/production/` (git-ignored): load.sql c98ef7c4..., undo.sql 283c68ca...; proven on a copy: load, reload, undo. After the local merge: delete the Ichiko picture from `anidev`. Unrelated finding: staff 45612 (Shinsei Kamattechan) has an AniList picture of another band.
- **L22** (2026-12-27): artist merge done by `entity-facts` (460 groups, 580 hidden rows). Our follow step and re-import ran on `anidev`: 0 pictures, 0 ids, 1 link (18223 Ryoko Aoyagi). Coverage now: 2,698 of 14,486 visible artists have a picture (18.6%); before the merge duplicates were counted twice. Production adds a last step after the merge: follow-merge.sql e3dde7c3... (undo bbeb60b4...).
- **L23** (2026-12-27): second artist merge by `entity-facts` (642 groups, 674 rows; 1,254 hidden rows in total). Follow step: nothing to copy. Import: 55 new links, all read by eye, run `.cache/images/artists/2026-12-27T15-47-34-898Z` (undo-links.sql). Coverage: 2,703 of 13,812 visible artists (19.6%), 51% of song credits; 307 artists with 5+ songs still have no picture. Undo order: our second step, second merge, our first step, first merge.
- **L24** (2026-12-27): wrong pictures of characters and staff. Of 199 suspect characters: 192 right, 2 wrong, 4 cannot tell, 1 placeholder. Real cause found in staff: 124 AniList ids are stored on two staff rows each, and the second one shows the first one's photo. 4 character and 83 staff pictures removed from local `anidev`; removed rows kept in `wrong_picture_removed`. SQL and undo (git-ignored) in `.cache/images/wrong-character-pictures/` (remove-wrong.sql ddc49a37...). The wrong `staff.anilist_id` values belong to `entity-facts`/`entity-enrichment`: told that session. Staff 46910 is wrong but has no other picture: kept, listed.
