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

- **T1** [S3, S4] Shared `embed-resolvers.ts` + `spanish-slug-match.ts` with tests — delegated (writer) — pending
- **T2** [S1, S2, S5, S7] AnimeAV1 provider (`/catalogo?search=`, `/media/<slug>/<n>`, SvelteKit `embeds:{SUB,DUB}`) — delegated (writer, parallel after T1) — pending
- **T3** [S1, S2, S5, S7] TioAnime provider (`/directorio?q=` + required params, `var videos`) — delegated (writer, parallel) — pending
- **T4** [S1, S2, S5, S7] Latanime provider (`/buscar?q=`, `/ver/<slug>-episodio-<n>`, base64 `data-player`, LAT / CAST) — delegated (writer, parallel) — pending
- **T5** [S1, S2, S5, S7] Henaojara provider (`/animes?buscar=`, `/ver/<slug>-<n>`, POST `/hj` hex-decoded embeds, sub / LAT / CAST) — delegated (writer, parallel) — pending
- **T6** [S1, S2, S5, S7] AnimeGratis provider (JSON `/api/animes/directory?q=`, `.server-btn[data-url]`, large headers) — delegated (writer, parallel) — pending
- **T7** [S6] Registration in `src/server.ts` + docs + full suite + build — delegated (writer, after T2–T6) — pending
- **T8** [S1] Live probe: one popular anime per provider through `/v1/resolve` locally — parent — pending

## Log

- **L1** (2026-12-09, user): "https://github.com/Pigamer37/animeflv-stremio-addon esto que es" → "ok pero no te pregunte crea oro worktree e implementa las nuevas fuentes".
- **L2** (2026-12-09, map): provider contract `types.ts:10-51`; registry keeps one source per `provider\0audio` (`registry.ts:135-139`), upsert on `(episodeId, provider, audio)`; jkanime model `jkanime-provider.ts` (exact-title match, in-memory slug cache, direct m3u8); no embed resolvers exist in the scraper; addon resolves only YourUpload / MP4Upload / Uqload (`lib/streamParsing.js:32`), others browser-only. Addon clone (read-only reference): `/tmp/claude-1000/s/938442631614/scratchpad/animes-addon`.
