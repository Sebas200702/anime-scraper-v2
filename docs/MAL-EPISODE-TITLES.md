# Real episode titles (MAL episode list + AniList fallback)

Fills `episode.title` (and `episode.aired` when NULL) for episodes that only
have a placeholder. **Fill-only**: it updates existing `episode` rows, never
inserts, never overwrites a real title.

Placeholder = empty/blank, `Episode N`, `Complete Movie`, `Untitled`, `TBA`,
`OVA`, `OAD`, `#N`, `Act N` (one pattern, `PLACEHOLDER_TITLE_PATTERN` in
`src/libs/mal/episodeList.ts`, used by the parser, the writer and the preset).
Title preference: English > romaji > Japanese.

## Source `malEpisodeTitles` (MAL HTML, proxy pool)

- Task: `episode_titles_hydration`, one per anime, `entity_id = episode_titles_<malId>`,
  payload `{ animeId }`.
- Fetches `https://myanimelist.net/anime/{id}/_/episode` and follows
  `?offset=100`, `200`, … (100 per page) until a page has fewer than 100 rows
  (1 s pause between pages of the same task, `MAX_PAGES` = 200).
- Same host gate as the other MAL HTML sources (`myanimelist.net`, 40/min per
  exit IP). Never run it without the proxy pool: MAL bans unproxied IPs.
- Worker env: `MAL_EPISODE_TITLES_MAX_WORKERS` (default 8; backfill ceiling
  100), `MAL_EPISODE_TITLES_TASK_BATCH_SIZE` (200; backfill 2000).

Preset (anime with members >= 1000 that have >= 1 placeholder/empty episode,
members desc):

```bash
bun src/scripts/initializeMissingTasks.ts --list
bun src/scripts/initializeMissingTasks.ts --target episode-titles-mal --dry
bun src/scripts/initializeMissingTasks.ts --target episode-titles-mal [--limit N]
SCRAPER_MODE=backfill bun src/scripts/incremental.ts --drain --sources=malEpisodeTitles --budget=70000 --deadline=86400
```

Expect ~9,400 pages for the >= 1000 members set.

Wider preset `episode-titles-mal-all`: same SQL without the members >= 1000
filter, but it skips anime whose type is Movie/OVA/Special/Music/PV/CM (MAL
answers 404 on their episode list) and anime that already have a completed or
skipped `malEpisodeTitles` task, so it only queues what the first preset did not
cover:

```bash
bun src/scripts/initializeMissingTasks.ts --target episode-titles-mal-all --dry
bun src/scripts/initializeMissingTasks.ts --target episode-titles-mal-all [--limit N]
```

## AniList fallback (last resort)

```bash
bun run episodes:titles-anilist -- --dry --limit 100
bun run episodes:titles-anilist -- --mal-id 1
bun run episodes:titles-anilist
```

Batches 50 MAL ids per request (`Page { media(idMal_in: […]) { idMal
streamingEpisodes { title } } }`), at most 1 request/s, parses
`Episode N - Title` and applies the same fill-only rules. Run it after the MAL
source: it only touches what is still a placeholder.

## Tests

`tests/malEpisodeTitles.test.ts`, `tests/episodeTitlesAnilist.test.ts`
(offline fixtures in `tests/fixtures/mal-episode-titles/`; the fixtures
mirror the MAL markup from memory, no live request was made).
