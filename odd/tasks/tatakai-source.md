# Tatakai (Toko) video provider — scraper side

Agregar el provider de video `tatakai` al scraper, alimentado por la API
self-hosteada de **Toko** (`Snozxyx/Toko`, la extensión oficial de Tatakai).
Plan canónico (specs S1–S7 completas): `odd/tasks/tatakai-source.md` en el
repo anidev-v2 (worktree handfish). Branch: `feat/tatakai-source` desde
`main@910b6b6` · Estrategia: `ask-on-risk` · Runner: `bun test` (DB tests
gated con `RUN_DB_TESTS=1`) · Biome para format/lint.

## Specs (copia scraper-side del plan canónico)

- **S2** — Extracción vía Toko API self-hosteada:
  `GET {TOKO_API_URL}/api/v3/toko/sources?anilistId={id}&episode={n}&stream=0`
  → JSON `SourceResult[]` con `url`, `quality`, `headers`,
  `refererCandidates`, `subtitles`, `audioLanguage`, `sourceType`, `server`,
  `providerPriority`. tatakai.me no expone API pública de video. Persistir
  URL cruda + headers, nunca URLs del proxy del sitio (tokens expirables).
  Verificar la forma EXACTA del JSON contra el source de Toko
  (`api/src/server.js` + tipos del SDK) antes de codear el mapeo.
- **S3** — `src/libs/video-providers/tatakai-provider.ts` implementa
  `VideoSourceProvider` (`types.ts`): `id = 'tatakai'`,
  `resolveEpisode(lookup)` → `{ sources, subtitles }`. Patrón jkanime:
  promoción directa vía `ProviderRegistry.resolveAndPromote` (sin staging),
  constructor `{ origin?, fetchImpl?, timeoutMs? }`, `createProviderFetch()`
  en prod, NUNCA throw — `EMPTY_RESULT` ante error/timeout/vacío. Registro en
  `src/server.ts` + env `TOKO_API_URL` en `src/config/config.ts` (default
  `http://127.0.0.1:8099`; ausente/inalcanzable → vacío, nunca crash).
- **S4** — Mapeo determinístico: solo `sourceType` hls/mp4; audio ja→`sub`,
  otro→`dub`; una fila por `(episode_id, 'tatakai', audio)`; entre candidatos
  del mismo audio preferir es > en > otros, desempate `providerPriority` ASC
  luego calidad; `priority = 5`; `serverName = '<Provider> (<LANG>)'`;
  headers solo Referer/Origin/User-Agent (+ `refererCandidates` si el
  contrato lo soporta); subtítulos → `NormalizedSubtitleTrack`.
- **S6** — `toko-sidecar/`: servicio Docker autocontenido (build desde
  release/tag pineado de Snozxyx/Toko, puerto 8099, healthcheck
  `/api/v3/health`), compose propio + runbook `docs/tatakai-source.md`.
- **S7** — Tests offline con mock fetch (patrón
  `tests/jkanimeProvider.test.ts`); CI nunca pega a la red. Live probe =
  tarea manual del parent (T4 del plan canónico).

## Tasks

- **T1** [S2,S3,S4] `tatakai-provider.ts` + registro (server.ts, config.ts)
  + `tests/tatakaiProvider.test.ts` — delegated (writer A) — pending
- **T2** [S6] `toko-sidecar/` Docker + compose + `docs/tatakai-source.md` —
  delegated (writer B, paralelo) — pending

## Log

- **L1** (2026-12-09, owner): "Vamos a colocar una fuente importante para el
  player vamos a usar tatakai.me" — modo elegido: "Scraper → episode_source
  (Recommended)". Prioridad alta sobre miruro/jkanime (asunción sin objeción).
- **L2** (2026-12-09): hallazgos de explorers y decisiones de diseño en el
  log L3/L4 del doc canónico de anidev.