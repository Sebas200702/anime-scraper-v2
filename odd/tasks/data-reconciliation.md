# data-reconciliation (scraper side, T7)

Scraper half of anidev-v2 `odd/tasks/data-reconciliation.md` (S5, S6, S8): write
canonical vocabularies and reconcile AniList entities against MAL before
inserting. Branch `feat/data-reconciliation`. Runner: `bun test`; typecheck
`tsc --noEmit -p tsconfig.test.json`; build `bun run build`.

## Specs

Quoted from the anidev feature document:

- **S5 — Canonical vocabularies.** One spelling per concept, applied to anime and manga alike:
  - character role (`anime_character.role`, `manga_character.role`): `Main` | `Supporting` | `Background`;
  - relation type (`anime_relation`, `manga_relation`): MAL title style (`Sequel`, `Prequel`, `Side Story`, `Alternative Setting`, `Alternative Version`, `Parent Story`, `Full Story`, `Spin-off`, `Summary`, `Character`, `Adaptation`, `Other`);
  - `manga.status`: the existing majority lowercase values;
  - `music.type`: `OP` | `ED`.
  Self-relations are deleted.
- **S6 — Reconcile AniList-synthetic twins.** Rows with synthetic ids (`>= 1_000_000_000`) that share an external id with a real MAL row are merged into the MAL row. Applies to characters (by `anilist_id`) and music (same anime + normalized title + type). Synthetic rows with no MAL twin stay.
- **S8 — Keep it from coming back.** ... the scraper writes canonical vocabularies and reconciles AniList entities against MAL by external id before inserting.

Assumption (not verified against a DB): the majority `manga.status` vocabulary is
the MAL API one (`finished`, `currently_publishing`, `on_hiatus`,
`not_yet_published`, `discontinued`).

## Tasks

- **T7.1** [S5] `src/shared/vocabulary/` (constants + one normalizer per vocabulary) and every writer routed through it: Jikan relations/roles, MAL HTML relations, MAL manga status/relations, AniList banner relations, AniList deep pass roles/relations, `enumerateAnilist` manga status, AnimeThemes `music.type` — worker
- **T7.2** [S6] Character reconcile-before-insert by `anilist_id` (`reconcileAnilistCharacter`, `findCharactersByAnilistId`) — worker
- **T7.3** [S6] Music twin link on AnimeThemes writes (`planMusicTwins`, `reconcileMusicTwins`) — worker

## Log

- **L1** — Request: scraper writes canonical vocabularies and stops creating synthetic twins (anidev T7).
- **L2** — Mapped writers (path:line before the change): role `processors/anilistMedia.ts:58`, `processors/jikanRelations.ts:64`, `shared/malCharactersHtml.ts:68,135` (MAL html/manga); relations `processors/anilist.ts:164`, `processors/anilistMedia.ts:87`, `processors/jikanRelations.ts:47`, `processors/malHtml.ts:97`, `processors/malManga.ts:105`; manga status `processors/malManga.ts:70`, `scripts/enumerateAnilist.ts:486` (AniList enums RELEASING/FINISHED/CANCELLED); music type `processors/animeThemes.ts:112` (MAL/ANN already pass `OP`/`ED`); synthetic characters `repositories/anilistMedia/cast.ts` (`1e9 + anilistId`), synthetic music `repositories/malHtml.ts` / `repositories/ann.ts` (MAL/ANN merge with existing rows by anime+type+title; the twin appeared when AnimeThemes wrote after MAL/ANN).
- **L3** — Decisions: unknown/empty cast role → `Supporting`; unknown relation → `Other` (AniList banner pass still skips unrecognised types, as before); AnimeThemes themes whose type is not OP/ED (insert songs) are no longer stored; unknown manga status is kept lowercase. Existing synthetic rows already in the DB are cleaned by the anidev scripts, not here.
- **L4** — Evidence: RED against HEAD (new tests copied to a clean archive): 8 failing + 2 missing-module errors; GREEN: `bun test` 610 pass / 0 fail, `tsc --noEmit -p tsconfig.test.json` clean, `bun run build` OK. DB-backed integration (`test:integration`) not run (no scratch DB used); `tests/castHydration.integration.test.ts` expectation updated to `Side Story`.
