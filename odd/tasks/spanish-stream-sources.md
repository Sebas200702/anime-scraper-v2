# Spanish stream sources

Objective: add Spanish-language streaming providers to `/v1/resolve`, modeled on the sources of https://github.com/Pigamer37/animeflv-stremio-addon. Branch `feat/spanish-stream-sources` (worktree `~/Projects/anime-scraper-v2-es-sources`, base `origin/main` 5520c5b). Delivery: `ask-on-risk`. Tests: `bun test` (offline, URL-keyed mock fetch), `bun run build`.

## Specs

- **S1 — New sources.** User: "https://github.com/Pigamer37/animeflv-stremio-addon esto que es" → "ok pero no te pregunte crea oro worktree e implementa las nuevas fuentes". Implement the addon's working general-purpose sources as `VideoSourceProvider`s: AnimeAV1, TioAnime, Latanime, Henaojara, AnimeGratis. Out of scope (recorded, not built): Apotoxin (Detective Conan only), PorygonSubs (Livewire cookie + CSRF, low value), AnimeFLV / JKAnime-via-addon / AnimeJara (disabled in the addon; JKAnime already exists here).
- **S2 — Contract.** Follow the existing provider rules (`src/libs/video-providers/types.ts`, `jkanime-provider.ts`, `odd/tasks/tatakai-source.md`): never throw (return `EMPTY_RESULT`), honor `preferredAudio`, only `hls | mp4 | webm` sources with the headers the player needs (whitelist Referer / Origin / User-Agent), use `createProviderFetch()` (proxy / WARP aware), injectable `fetchImpl` and `timeoutMs` (default ≤ 8 s per provider), in-memory slug cache keyed `anilist:` / `mal:` / title like jkanime. Persist raw URLs plus headers, never site-proxy URLs.
- **S3 — Embed resolvers (shared).** One module `src/libs/video-providers/embed-resolvers.ts` turning embed-host URLs into playable sources: YourUpload, MP4Upload, Uqload first (the three the addon resolves; others are IP-bound). Port from the addon's `lib/streamParsing.js`. Signature: `resolveEmbed(url: string, opts: { fetchImpl; timeoutMs; referer? }): Promise<ResolvedEmbed | null>` with `ResolvedEmbed = { src; format: 'hls' | 'mp4'; headers: Record<string,string>; host: string }`. Unknown host → `null`. Providers try their embeds in reliability order and keep the first that resolves.
- **S4 — Title matching (shared).** One module `src/libs/video-providers/spanish-slug-match.ts`: `normalizeTitle` (reuse jkanime's logic), `pickSeries(candidates: { slug; title; year? }[], lookup: { title?; synonyms?; year? }): string | null` — exact normalized title or synonym first, then word-set match (addon PorygonSubs style) with season/special guards (addon `sameSeason`, `notSpecial`); ambiguous → `null`. Wrong hits are worse than misses.
- **S5 — Audio and language.** Schema allows `sub | dub` only, one row per `(episode, provider, audio)`. Japanese-with-Spanish-subs → `sub`; Latin American dub → `dub`; Castilian dub → its own provider id `<name>-es` with `audio: 'dub'` (so Latino and Castilian both persist). `serverName` carries the language tag, e.g. `AnimeAV1 (SUB ES)`, `Latanime (LAT)`, `Henaojara (CAST)`.
- **S6 — Registration.** Each provider is added once to the `ProviderRegistry` array in `src/server.ts` with a priority after tatakai (5) and before or near jkanime (30); `/health` lists them. Docs: `docs/spanish-stream-sources.md` (sources, matching, audio mapping, known limits).
- **S7 — Tests offline.** Per provider: HTML / JSON fixtures under `tests/fixtures/<name>/` captured from the addon's documented shapes (synthetic, no live calls in CI): search → slug, episode page → embeds, embed → source, `preferredAudio`, 404 / network failure → empty, ambiguous title → empty. Live probes are a manual parent step at the end.

## Tasks

- **T1** [S3, S4] Shared `embed-resolvers.ts` + `spanish-slug-match.ts` with tests — delegated (writer) — done `8edc0c5`
- **T2** [S1, S2, S5, S7] AnimeAV1 provider (`AnimeAv1Provider`, id `animeav1`, priority 20) — delegated (writer, parallel after T1) — done `00c0117`
- **T3** [S1, S2, S5, S7] TioAnime provider (`TioAnimeProvider`, id `tioanime`, priority 22) — delegated (writer, parallel) — done `9b2988c`
- **T4** [S1, S2, S5, S7] Latanime providers (`LatanimeProvider` id `latanime` 24, `LatanimeEsProvider` id `latanime-es` 25) — delegated (writer, parallel) — done `baed00f`
- **T5** [S1, S2, S5, S7] Henaojara providers (`HenaojaraSubLatProvider` id `henaojara` 26, `HenaojaraEsProvider` id `henaojara-es` 27) — delegated (writer, parallel) — done (see Log L3)
- **T6** [S1, S2, S5, S7] AnimeGratis providers (`AnimeGratisProvider` id `animegratis` 28, `AnimeGratisEsProvider` id `animegratis-es` 29) — delegated (writer, parallel) — done `730fc8d`
- **T7** [S6] Registration in `src/server.ts` + docs + full suite + build — delegated (writer, after T2–T6) — pending
- **T8** [S1] Live probe: one popular anime per provider through `/v1/resolve` locally — parent — pending

## Log

- **L1** (2026-12-09, user): "https://github.com/Pigamer37/animeflv-stremio-addon esto que es" → "ok pero no te pregunte crea oro worktree e implementa las nuevas fuentes".
- **L2** (2026-12-09, map): provider contract `types.ts:10-51`; registry keeps one source per `provider\0audio` (`registry.ts:135-139`), upsert on `(episodeId, provider, audio)`; jkanime model `jkanime-provider.ts` (exact-title match, in-memory slug cache, direct m3u8); no embed resolvers exist in the scraper; addon resolves only YourUpload / MP4Upload / Uqload (`lib/streamParsing.js:32`), others browser-only. Addon clone (read-only reference): `/tmp/claude-1000/s/938442631614/scratchpad/animes-addon`.
- **L3** (2026-12-09, progress): T1–T6 done, all offline-tested; full `bun test` 619 pass / 97 skip / 0 fail, `bun run build` clean. `EMPTY_RESULT` is not exported from `types.ts`; every provider defines it locally. None of the providers is registered yet. User is moving to another PC. Next: T7 (register all 8 provider classes in `src/server.ts` `ProviderRegistry` array, write `docs/spanish-stream-sources.md`, full suite + build), then T8 live probe; push / PR stays the user's decision.
