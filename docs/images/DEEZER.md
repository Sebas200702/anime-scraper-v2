# Deezer + Spotify oEmbed music covers (S2, T13)

Fills `music_media` covers for tracks without any cover, from two keyless sources.

```
bun src/scripts/images/deezer.ts [--dry] [--limit N] [--concurrency N]
```

`--limit` defaults to every track without a cover (not 500). Resumable: handled
tracks are kept in `.cache/images/deezer/processed.json` (dry runs never write it).

## Sources
- Deezer search `https://api.deezer.com/search`, `album.cover_xl` (1000x1000). Per track,
  in order: fielded `track:"t" artist:"a"`, plain `t a`, then title only (artist filtered
  locally). Title variants: as stored, without brackets/feat./dash suffix, and
  original-script text found in brackets. Artist names get the same variants.
  The fielded syntax is often empty for romanized titles; the plain query is what finds most hits.
- Spotify oEmbed `https://open.spotify.com/oembed?url=<track url>` for tracks with a
  `music_stream` Spotify link that Deezer did not match; `thumbnail_url` upscaled to 640 px.

## Rules
- Strict filter shared with `libs/images/music/similarity.ts`: normalized title AND artist >= 0.85;
  passing hits by different artists are ambiguous and skipped.
- Deezer's empty cover (md5 of "") is dropped. Inserts go through `insertFresh` -> `saveMedia`
  (S1 placeholder detector) with `media_type` `cover`; a `src` the track already has is skipped.
- Priorities: deezer 45, spotify 40.
- Every request goes through the proxy pool (one in flight per proxy, 2/s and 100/min per proxy);
  an empty pool aborts, never direct. Deezer blocks about 1 in 5 Webshare proxies with HTTP 403;
  those are retried on other proxies, and only 200 consecutive failed tracks stop the run.
- Quota answers (HTTP 200 with `error.code` 4) are retried with backoff.
