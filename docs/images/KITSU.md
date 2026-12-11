# Kitsu image backfill

Script: `bun src/scripts/images/kitsu.ts --entity anime|manga|people|characters|all [--dry] [--limit N] [--concurrency N] [--max-pages N]`
(package.json line to add: `"images:kitsu": "bun src/scripts/images/kitsu.ts"`).

API: `https://kitsu.app/api/edge` (JSON:API, `User-Agent` sent). Raw responses are cached in
`.cache/images/kitsu/<kind>/<sha1>.json`, so a run is resumable.

| Entity | Request (batched, 20 ids) | Stored as |
|---|---|---|
| anime (`anime_external_ids.kitsu_id`, unique per anime) | `/anime?filter[id]=...&fields[anime]=posterImage,coverImage` | `anime_media` `poster` (original) + `banner` (cover `large`, 3360x800) |
| manga (all, no-cover first) | `/mappings?filter[externalSite]=myanimelist/manga&filter[externalId]=...&include=item` | `manga_media` `cover` + `banner`; fills `manga_external_ids.kitsu_id` when NULL |
| people (staff without image and used first) | `/mappings?filter[externalSite]=myanimelist/people&...&include=item` | `staff_media` `poster` |
| characters (alternatives) | `/anime/{kitsu_id}/characters?include=character` (<= `--max-pages`, default 6) | `character_media` `poster`, only existing `character.mal_id` |

Writes: `mediaRepository.saveMedia(items, 'kitsu')` (S1 URL rule, never overwrites, priority 15).
`saveMedia` has no `manga` route, so manga rows go through `saveMangaMedia` in `sink.ts`
(same rules: S1 URL filter, `ON CONFLICT DO NOTHING`).

Placeholder: Kitsu serves the same "no poster" bytes under many URLs. Each poster/cover is checked with
HEAD (`content-length` 30,953 = placeholder size) and, on a match or unknown size, downloaded and hashed
with `isProviderPlaceholderBytes`. If bytes cannot be checked the image is not stored (`unverified`).

Throughput: the whole `proxies.json` pool, one request in flight per proxy, never direct
(no proxies = abort). Pacing per `host|proxy` via `RateGate` (API 1/s, CDN 4/s). 403/407/429 cool the proxy
down; 3 in a row retire it. Default `--concurrency` = pool size.
