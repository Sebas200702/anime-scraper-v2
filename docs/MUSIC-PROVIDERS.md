# Music source providers

On-demand resolution of playable sources (audio/video URLs) for one OP/ED
track. Mirrors the episode `VideoSourceProvider` registry: a provider is an
in-process TypeScript module listed in an array; there is no dynamic loading.

## Interface (`src/libs/music-providers/types.ts`)

```ts
interface MusicSourceProvider {
  readonly id: string
  resolveMusic(lookup: MusicLookup): Promise<NormalizedMusicSource[]>
}
```

- `MusicLookup`: `{ musicId, animeMalId, title, type: 'OP' | 'ED', sequence?, artists }`.
  The scraper loads it from its DB by music id (anime MAL id through
  `anime_music`, artists through `music_artist`).
- `NormalizedMusicSource`: `{ provider, kind: 'full' | 'clip', audioUrl?, videoUrl?,
  resolution?, songId?, startMs?, endMs?, durationMs? }`, plus `versionId` /
  `version` (AnimeThemes entry id / number) used to persist. `clip` is reserved
  for a future episode-clip provider.
- Return `[]` when the provider has nothing; throw only on failure.

## Registry (`registry.ts`)

`MusicProviderRegistry(providers, store, { providerDeadlineMs })` runs every
provider concurrently with a per-provider deadline (default 12 s). A provider
that throws or times out is logged (`scope: music-providers`) and contributes
nothing; the others still answer. Results are merged in provider order and
de-duplicated. Hits are persisted through the injected `MusicStore`
(`createMusicDbStore()` in production), which reuses
`animeThemesRepository.saveAnimeThemes` (the AnimeThemes ingestion upsert) for
`music_version` / `music_resolution`. `music_resolution` is unique on
`(song_id, resolution)`; a version owned by another track, or a
`(song_id, resolution)` stored under another version, is never reassigned
(`persist-plan.ts`). A persistence failure is logged and does not drop the
sources from the response.

## AnimeThemes provider (`animethemes-provider.ts`)

Queries by MAL anime id: REST `api.animethemes.moe` first, falling back to
`graphql.animethemes.moe` (`findAnimeByExternalSite`) on any REST failure
(REST answered 503 on 2026-12-11). Outbound requests use the provider-proxy
aware fetch (`PROVIDER_PROXY_URL`). Matching: same type and equal normalized
title (case, punctuation and bracketed text ignored). The MAL `sequence` never
matches on its own because it drifts; it only picks between themes whose titles
already agree.

## Adding a provider

1. Create `src/libs/music-providers/<name>-provider.ts` exporting a class that
   implements `MusicSourceProvider` (inject `fetch` for tests).
2. Add an instance to the array passed to `MusicProviderRegistry` in
   `src/server.ts`.
3. Test it with fakes (see `tests/music-providers/`). Only `kind: 'full'`
   sources that carry `songId`, `versionId` and `resolution` are persisted.

## Endpoint: `POST /v1/resolve-music`

Served by the provider server next to `/v1/resolve`; same
`Authorization: Bearer <PROVIDER_SERVICE_SECRET>` check.

Request: `{ "musicId": <positive integer> }`.

| Status | Body |
|---|---|
| 200 | `{ "sources": NormalizedMusicSource[] }` (`[]` when nothing is found, or when the track exists but is not an OP/ED or has no anime link) |
| 400 | `{ "error": "<reason>" }` invalid JSON or `musicId` |
| 401 | `{ "error": "Unauthorized" }` |
| 404 | `{ "error": "NotFound" }` only when the music row does not exist |
| 500 | `{ "error": "<message>" }` |

Concurrent requests for the same `musicId` share one resolve (in-flight
de-dup). Unlike `/v1/resolve` there is no negative cache.
