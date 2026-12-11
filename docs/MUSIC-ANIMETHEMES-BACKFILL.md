# AnimeThemes backfill for tracks without a playable resolution

`bun src/scripts/music/animethemesBackfill.ts [--dry] [--limit N] [--offset N] [--concurrency N] [--batch N] [--source auto|rest|graphql] [--force]`

Gives existing `music` tracks that have no playable `music_resolution` their
`music_version` + `music_resolution` rows (`.ogg` audio, `.webm` video) from
AnimeThemes. It never creates `music` rows and only inserts
(`ON CONFLICT DO NOTHING`), so a rerun inserts 0 and the later music dedupe
(`docs/MUSIC-DEDUPE.md`) can still merge duplicates.

## Flow

1. `loadTracksByAnime`: every track of every anime that has at least one
   unplayable track (playable = some resolution with a non-empty
   `audio_url`/`video_url`). Anime are processed most-gaps first.
2. Fetch by MAL id, `--batch` ids per request (default 25), cached per anime
   under `.cache/music-animethemes/anime-<malId>.json` (not-found is cached too).
   - REST `api.animethemes.moe/anime?filter[has]=resources&filter[site]=MyAnimeList&filter[external_id]=<ids>&include=...,resources`
     with a comma list of ids. `resources` is added to the include so a batch
     can be split per MAL id.
   - `--source auto` (default) switches for the rest of the run to
     `graphql.animethemes.moe` (`findAnimeByExternalSite(site: MAL, id: [...])`)
     when REST answers 5xx. On 2026-12-11 the REST API answered `503` (nginx,
     origin) for every proxy while GraphQL worked, so all measured runs used
     GraphQL. Both transports feed the same parser.
   - Always through the proxy pool (`pool.ts`, copied from the ani.zip pool):
     one request in flight per proxy, paced per proxy IP at 1/s and 60/min,
     a proxy is retired after 3 answers of 403/407/429, never direct.
   - 10 failed batches in a row stop the run.
3. Match per anime and per type (OP/ED), unique both ways, never reassigning:
   1. same type and same sequence when exactly one theme and one track hold it
      and their titles agree;
   2. same type and equal normalized title (`dedupe/normalize.ts` `titleKey`);
   3. same type and equal title without bracketed text ("Song (日本語)").
   A sequence match whose titles differ is rejected on purpose:
   `anime_music.sequence` comes from MAL numbering and drifts from AnimeThemes
   (One Piece "Shinjidai" sat on the sequence of an unrelated theme).
4. Insert `music_version` (entry id as `version_id`) and `music_resolution`
   (video id as `song_id`) for the existing track id. An entry already owned by
   another track is reported as a conflict and left alone.

## Report

`.cache/music-animethemes/report.json`: counters plus `unmatchedThemes`,
`ambiguous` (theme with its candidate tracks) and `unmatchedTracks`. Console
counters: anime queried / found / not found, themes found, tracks matched,
tracks newly playable, unmatched, ambiguous, conflicts, `matchedNoInsert`
(matched, but the video id is already bound to another version: a duplicate
track the music dedupe will merge into the playable survivor).

Real runs write the local `anidev` database only (the script refuses otherwise)
and record handled anime in `.cache/music-animethemes/processed.json`;
`--force` ignores it.
