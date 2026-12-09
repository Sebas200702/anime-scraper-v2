# Miruro source — enlaces, episodios y video para anidev

Integrar Miruro como fuente: identidad por `anilist_id` (token opaco, nunca se
invierte), URLs de episodio minteables, disponibilidad Sub/Dub por conteos,
metadatos de episodio de fuentes oficiales (AniList/MAL/TMDB) y URLs de video
vía pipe (owner decidió alcance completo). Plan completo:
`docs/miruro-scraping-methodology.md`.

Branch: `feat/miruro-source` · Estrategia: `ask-on-risk` · Runner: `bun test`
(DB tests gated con `RUN_DB_TESTS=1`) + `pytest` (sidecar, mocks sin red).

## Specs

- **S1** — "todo quiero que los capitulos se puedan ver desde anidev" (owner,
  2026-12-08): URLs de video EN alcance, riesgo ToS aceptado.
- **S2** — "https://miruro.tv/info/o8FU9Se7l1zWPEIo28kel7S1tthb6ldF/one-piece":
  identidad por SSR de `/info` → bloque External links (AniList/MAL/Kitsu/TVDB/
  TMDB). El token es alias de ruteo: se guarda en `miruro_title.token`, nunca se
  invierte ni sintetiza. Join por `anilist_id`.
- **S3** — "https://miruro.tv/watch/o8FU9Se7l1zWPEIo28kel7S1tthb6ldF/one-piece?ep=1179&audio=sub":
  `ep` es el número de episodio literal (numeración absoluta AniList). URL
  minteable: `/watch/{token}/{slug}?ep={n}&audio={sub|dub}`. Disponibilidad:
  sub si `n <= sub_count`, dub si `n <= dub_count`.
- **S4** — "Y las imagenes , descripciones y titulos de los capitulos ademas de
  las url de video": títulos/synopsis/aired de AniList/MAL; imágenes + overview
  de TMDB oficial (`tv/{id}/season/{s}/episode/{e}` → `still_path`, `overview`).
  Cero scraping de Miruro para metadatos. **Actualizado (plan conjunto
  aprobado, L19)**: los stills aterrizan como filas `episode_media`
  (`mediaType='thumbnail'`, `source='tmdb'`) en anidev-v2 — la "columna
  episode.image" ya no es requerimiento; el contrato de storage/delivery de
  anidev ya cubría el caso.
- **S5** — Video: V0 captura CDP del player → contrato del pipe documentado;
  V1 cliente del pipe en sidecar Python validado byte a byte contra la captura;
  V2 canario de hash del bundle + fallback CDP (hecho en T9); V3
  `episode_source` (formato/proveedor) + subtítulos + proxy HLS firmado +
  `hls.js` en anidev. **Actualizado (plan conjunto aprobado, L19)**:
  `episode_source.src` guarda el token sellado (clave estática, no
  session-bound); índice único `(episodeId, provider, audio)` para refresh
  idempotente; proxy `GET /api/stream/{sourceId}/{expiry}/{hmac}` (HMAC, DB
  lookup, unseal/reseal TS, reescritura de URIs del m3u8, s1→s2 en serve,
  `Referer: strm.cx` por allow-list, VTT normalizado a `text/vtt`);
  `STREAM_SIGNING_SECRET` opcional all-or-none (`404 STREAM_NOT_CONFIGURED`);
  buckets de rate manifest/segmentos separados; playback público v1; player
  island `episode-player` (hls.js + fallback nativo, sub/dub como selector).
- **S6** — Escalera de fetch: `Fetcher(impersonate='chrome')` + proxy →
  `FetcherSession` persistente (cookie `cf_clearance`) → `StealthyFetcher`
  (`solve_cloudflare=True`) solo para refrescar sesión. Browser nunca en el
  loop principal.
- **S7** — Resiliencia: `rateGate` (`host|proxy`) y circuit breaker existentes,
  canario diario (home + catálogo), dominio configurable por rotación, health
  check de selectores (0 items en página con items → alerta, nunca 0 silencioso).
- **S8** — Verificación: fixtures grabadas (HTML/JSON → golden). Ningún test de
  CI pega a Miruro (solo el canary). Differential check para cualquier comando
  existente que se toque.

## Tasks

- **T1** [S2] Schema staging `miruro_title` scraper-local + migración + tests — delegated (writer A, paralelo) — **done** @ `2a4392c` — RED (module not found) → GREEN: unit 9 pass/4 skip; `RUN_DB_TESTS=1` 13 pass/0 fail (Postgres 18.7 real, DB desechable `miruro_schema_test`); `bun run build` exit 0. Ratificación parent: los writes `drizzle/meta/_journal.json` + `drizzle/meta/0011_snapshot.json` (side effect mecánico del `db:generate` autorizado) **se retienen** — sin ellos `migrate()` no aplica 0011. Nota honesta del writer: S2 cubierto solo a nivel schema; el llenado de la tabla es T8.
- **T2** [S6] Sidecar Python Scrapling (`/health`, `/fetch`, `/session/refresh`) + Dockerfile + tests con mocks — delegated (writer B, paralelo) — **done** @ `8a5946c` — RED (ImportError) → GREEN: 12 passed (pytest 0.21s, mocks de `app.fetchers`, sin red/sin browser; seam probado con `scrapling` ausente). Rung 2 (persistencia de `cf_clearance` en TS) queda para el wiring con T8/T9. `sidecar/.gitignore` corregido por el parent (+`*.egg-info/`). Chromium/playwright NO instalados todavía (TODO en Dockerfile; el browser real se valida en T3/T4).
- **Suite completa** (parent, una vez): `bun test` → 333 pass / 91 skip / 0 fail (424 tests, 67 archivos).
- **T3** [S2,S3] F0 recon: estabilidad del token, numeración `ep`, dub gaps, TMDB stills — **done salvo dub-gaps** — token estable en 4 transportes/tiempos ✅; `ep` = ordinal confirmado con `episode_number` + `absolute_number` en SSR ✅; TMDB stills confirmadas (`thumbnail_url` por episodio) ✅; tokens de trampa descubiertos en el seed real → **resuelto en T8-ext** (taxonomía real: dos transportes × dos codificaciones, ver L17) ✅; dub gaps aún sin verificar (requiere comparar disponibilidad por episodio, no solo conteos) ⚠️
- **T4** [S5] V0 recon del pipe: captura CDP → contrato documentado — **done (contrato medido; unseal pendiente = T5)** — player = iframe `strm.cx/?embed=1`; sourcesData en SSR con providers/servers/headers/subs selladas; blobs sellados en SSR (~93 opacas), desello dentro del bundle JS sin XHR visible; playback final = HLS `echomeadow.glowmoon.top` (1080p, referer `https://strm.cx/`) + subs WEBVTT disfrazados de `.jpeg`. Ver `docs/miruro-scraping-methodology.md` § T4.
- **T8** [S2,S3,S8] Parser `/info` + fixtures golden + minteo de URLs — delegated (writer) — **done (parser y fixture; minteo de URLs queda para wiring)** @ `49925ab` — RED (module not found) → GREEN: 19 pass/0 fail (50 expect, fixture HxH 2011, 374 KB, sin red en CI); `bun run build` exit 0. Hallazgos del writer que corrigen el recon: el objeto canónico vive en el chunk "show" (`data:[...]`), los chunks `{anime:{...}}` son cards de recomendados; el orden/ids de chunks varía por página → parser identifica por contenido; slug del URL == `external_ids.animeschedule[0]` (verificado en 2 títulos); conversor de literal estricto (NUNCA eval — sonda anti-eval en tests). Sub/dub `null`→0 documentado. Nota de alcance (upgrade): los chunks traen synopsis/thumbnails/aired por episodio → el parser alimenta también el cross-check de S4.
- **T8-ext** [S2,S3,S8] Parser para las variantes SSR faltantes (inline, parent) — **done** @ `e9a3272` — RED observado (exports ausentes + 3 cards-tests de discover en rojo) → GREEN: suite 482 tests / 0 fail (era 452), build exit 0, biome limpio en los 7 archivos de la unidad. Cobre: `miruro-literal` gana modo hydratación (forma uneval de devalue@4.3.x `(function(params){stmts;return expr}(args))`, `Array(n)`, `void 0`, `Infinity`/`NaN`, huecos de array y marcadores `__sveltekit_jjd15k.defer(N)` — intérprete estricto sin eval, sonda anti-eval en la forma uneval); `extractChunks` despacha literal/uneval por prefijo; nuevo `extractMiruroInlinePayloads` (entradas inline de `kit.start`, sentinel `{defer:N}`); `parseAnimeInfo` une chunks+inline con preferencia `detail` (campos idénticos a cluster verificado en HxH/tanuki/frieren/fafner); `parseEpisodes` sobre la unión (1 candidato en toda fixture real); `asCard` acepta `externalIds` camelCase (spotlights de /discover). Fixtures nuevas: `discover.html`, `tanuki-to-kitsune-tv-info.html`, `wanmei-shijie-7-info.html`, `demvamps-info.html`. E2E real (`--dry`, sidecar local): `listas 2/2 · cards 134 · únicas 134 · /info 40/40` — los 4 títulos que el seed anterior no parseaba (doupo movie, tanuki uneval, wanmei ONA, demvamps NOT_YET) ahora parsean; los 23 fallos restantes son `no_slug` por diseño (reportados, nunca silencio). `Risk: none` (módulos miruro-only, sin shared code fuera del feature; comportamiento previo pinnéado por la suite completa).
- **T5** [S1,S5] V1 cliente del pipe validado byte a byte contra captura CDP — **done** @ `73b0e7c` — sello = XOR clave repetida + base64url, clave estática del SSR (`a54d389c...`, fuente `nodes/20.De5sJIaw.js`); 44 tests offline (goldens del bundle real via bun) + validación en vivo del proxy byte a byte; suite sidecar 56 pass. Corrección: el SSR ya trae URLs resueltas — el sello solo aplica en modo proxy (`s1/s2.keeply.top`). Ruta HTTP-pura para video: SSR → URLs resueltas → fetch por proxy sellado (con fallback s1→s2). `Risk: none` (módulo aislado, sin shared code).
- **T6** [S4] Enrichment TMDB de episodios + stills — **re-scoped (plan conjunto, L19)**: sin columna nueva; el scraper llena `episode_media` (thumbnail) + `episode.synopsis` vía su pipeline TMDB existente — **pending (verificar qué cubre hoy `anime_episodes_hydration`/`tmdb_images_hydration` en el scraper y extender lo que falte hacia `episode_media`)**; espejo: sin cambio de schema.
- **T7** [S5] V3 storage `episode_source` formato/proveedor + subtítulos — **done** @ anidev `d817834` + espejo scraper `d9adfec`.
- **T9** [S7] Canario + breaker de video + rotación de dominio — delegated (worker) — **done** @ `d4dac48` — RED (module not found) → GREEN: 17 pass/0 fail; suite completa 499 tests / 0 fail (era 482); build exit 0; biome limpio. `miruro-canary.ts` módulo puro con 6 checks tipados: home/catálogo cards>0 vía `extractMiruroCards` (0 cards = alerta, nunca silencio), `/health` identidad 64-hex, acuerdo 3-vías de `identityVersion` (inline == `/health` == baseline de config), clave de sello presente en el SSR home (guarda de la ruta proxy — prioridad del owner), filename del chunk unseal vía cadena de 2 pasos (home HTML → `entry/app.<hash>.js` → `nodes/20.*.js`). Rotación de dominios desde `MIRURO_ORIGINS` (rota solo ante fallo de transporte del home; el drift de contenido alerta sobre el origen elegido — un redesign afecta a todos los dominios). `miruroCanary.ts` script diario por sidecar, reporte tipado, exit 1 ante fallo. Corrección medida del writer: el HTML de página NO trae `nodes/20.*.js` (vive dentro del entry JS) — la cadena de 2 pasos es la única ruta honesta. Vivado: `bun src/scripts/miruroCanary.ts` → 6/6 ok (home 9 cards, catálogo 122, identidad 3a11831a… coincide en las tres vías). No cubre: wiring del breaker de F6 al run-loop (lo mantiene el `TaskDispatcher` existente; no se duplica). `Risk: none` (config aditiva +36 líneas, módulos nuevos miruro-only).
- **T10** [S1] Proxy HLS firmado + API de episodios + player `hls.js` en anidev — **done** en anidev-v2 (`feat/miruro-playback`): S-A `ba9e210` (proxy `/api/stream`), S-B `d817834` (migración 0018), S-C `426e498` (Episode API con `playback` firmado por-request + subtítulos VTT firmados, sin cachear firmas), S-D `b9806bc` (React island `episode-player` con `hls.js` + fallback nativo, ABR, subtítulos, sub/dub, `watch-progress`). Seam check anidev: `check:types` 0 errores, `bun run test` 1614 pass / 0 fail (239 archivos), `bun run build` OK, `bun run audit` limpio con `hls.js`. Doc del lado anidev: `odd/tasks/miruro-playback.md`.
- **T11** [S3,S5] Parser del SSR `/watch` → staging `miruro_episode` (tokens sellados por provider/server/audio + subs) + wiring del seed de episodios — delegated (writer C) — **done** @ `581be0c` — RED (module not found) → GREEN: 61 pass/4 skip offline; con `RUN_DB_TESTS=1` 65 pass/0 fail (Postgres desechable, cadena 0012); suite completa 564 tests/0 fail; build/biome OK. `miruro-watch.ts` parser estricto del `sourcesData` (identificación por contenido, `MiruroParseError` ante sourcesData ausente / 0 servers / blob faltante); staging `miruro_episode` + `miruro_episode_subtitle` (0012, upsert idempotente `(token, episodeNumber, audio, provider, serverName)`; subs con `provider` en la clave — medido: difieren por provider); seed `miruroEpisodeSeed.ts` (`--limit/--max-episodes/--token/--slug/--ep/--audio/--dry/--sidecar-url`, pacing 2s). **Corrección medida del writer (ratificada)**: los blobs de path de los stream URLs del SSR NO vienen sellados con la clave estática (unseal → basura); el artefacto durable que el proxy de anidev puede desellar es `seal(resolvedUrl)` — `sealedSrc` guarda exactamente eso (golden `seal('https://strm.cx/') === 'zTlM7GtoUrCgk4IJEESVkQ'` pineado). Servers embed-only (iframe) se tipan pero no se staguean; colisiones cross-track conservan la primera aparición del SSR y reportan drops. Live `--dry` One Piece ep 1179: `watch 1/1 · rows 13 · subs 26 · failures 0`. `Risk: none` (módulos miruro-only + tabla staging scraper-local).
- **T11-promote** [S2,S3,S5] Pipeline de promoción `miruro_episode` + `miruro_episode_subtitle` → `episode_source` + `episode_subtitle` — delegated (writer) — **done** @ `68fc0e4` — RED → GREEN: 16 unit pass + 1 Postgres integration (`RUN_DB_TESTS=1` 17 pass / 0 fail, 62 expect); suite completa 484 pass / 97 skip / 0 fail; `bun run build` exit 0; biome limpio. Resuelve título por `miruro_title.anilist_id = anime_external_ids.anilist_id` (fallback `mal_id`), colapsa servidores determinísticamente por `(episodeId, provider, audio)` (priority ASC → non-null serverName → fetchedAt DESC → id ASC), upsert idempotente en `episode_source` con `sealedSrc` verbatim + `episode_subtitle` (`onConflictDoNothing`), CLI `src/scripts/miruroPromote.ts` (`--dry/--limit/--token/--anilist-id/--create-missing-episodes`). `Risk: none`.
- **T12** [S5,S7] Recon de medida: TTL de tokens sellados/resueltos, firmas de fallo por provider, forma de URLs de segmentos vía keeply (abs/rel) — pending

## Log

- **L1** (2026-12-08): "Ayudame a diseñar una metodologia de screapin para
  miruro contrastando este repo con el que te pase" — diseño en
  `docs/miruro-scraping-methodology.md`.
- **L2** (2026-12-08): "Deja el plan constataado para empesar a ejecutar luego"
  — plan documentado (sin ejecutar).
- **L3** (2026-12-08): "Hay que ver como resolvemos los animes ellos ahora
  hasean los identificadores" — medido: el token NO se invierte; SSR de `/info`
  sirve los external ids (One Piece = AniList 21).
- **L4** (2026-12-08): "Listo y para los episodios
  .../one-piece?ep=1179&audio=sub" — medido: watch SSR muestra "Episode 1179" y
  conteos 1180/1162 → `ep` ordinal literal, URLs minteables.
- **L5** (2026-12-08): "Y las imagenes , descripciones y titulos de los
  capitulos ademas de las url de video" — metadatos de fuentes oficiales;
  video requería decisión de alcance.
- **L6** (2026-12-08): owner: "todo quiero que los capitulos se puedan ver
  desde anidev" — video EN alcance, riesgo ToS aceptado.
- **L10** (2026-12-08): Incidente T2-verificado: `scrapling install` falló
  (`patchright install chromium` exit 1) porque la base wheel de scrapling
  0.5.3 no trae fetchers (`Requires: cssselect, lxml, orjson, tld...`). Fix:
  `pip install "scrapling[fetchers]"` (instala patchright 1.64.4 + curl_cffi,
  el TLS impersonation del Fetcher) y `sidecar/pyproject.toml` ahora declara
  `scrapling[fetchers]` para que una instalación fresca no repita el fallo.
  Chromium instalado y validado (launch OK sin install-deps — las libs de
  sistema ya existen; ese paso pide sudo y acá no hace falta).
- **L14** (2026-12-08): T4 ejecutado (captura con playback, 2 scripts de
  recon). Contrato del pipe documentado en `docs/miruro-scraping-methodology.md`
  §T4: iframe `strm.cx/?embed=1`, blobs sellados en el SSR del watch (el unseal
  es client-side en el bundle), HLS final en `echomeadow.glowmoon.top` con
  referer `https://strm.cx/`, subs WEBVTT disfrazados. T5 (extracción de la
  derivación de clave del bundle) queda como siguiente unidad.
- **L15** (2026-12-08): T5 crackeado por el writer (`73b0e7c`): sello = XOR +
  base64url con clave estática del SSR; nada session-bound. El SSR trae URLs
  resueltas (el sello solo aplica en modo proxy con keeply). Video HTTP-puro
  demostrado en vivo: m3u8 1080p 200 por proxy sellado, VTT byte-idéntico.
  Rutas de scratch del writer limpiadas por el parent.
- **L16** (2026-12-08): Seed E2E entregado (`68a1664`): `miruro-cards.ts`
  (extracción de cards de list pages — formato hydration flat, no el
  `{anime:{...}}` anidado), `miruro-store.ts` (upsert idempotente por token,
  conflict solo counts/domain/fetchedAt), `src/scripts/miruroSeed.ts`
  (`--limit/--dry/--sidecar-url`, pacing 2s, fallos tipados por título).
  Run real: 12/15 upserts (`/info 12/15`, 18 fallos tipados: 14 cards sin
  slug, 3 parse errors por variantes SSR). `scraper_local` creada fresh por el
  writer (CREATE DATABASE + pg_trgm + migrate — anidev real no tocada).
  `/discover` usa reducers uneval → fallo tipado hasta que el parser lo
  soporte (decisión T8). Slug: el `/info` SSR manda (card puede diferir,
  ej. `…-season-4` vs `…-4th-season`). Fixture `/trending` (122 cards, 99 con
  slug) commiteada.

- **L17** (2026-12-08, T8-ext): Taxonomía real de variantes SSR medida con
  capturas frescas (sidecar local, HTTP puro): dos TRANSPORTES (chunks
  `__sveltekit_jjd15k.resolve` + entradas inline de `kit.start`) × dos
  CODIFICACIONES (literal estricto / forma uneval de devalue@4.3.x). La
  identidad del título puede venir en el cluster del chunk O en el
  `detail` inline de la página — mismos campos (verificado en HxH, tanuki,
  frieren-NY, fafner); las páginas de películas/ONA/NOT_YET suelen traer los
  chunks vacíos y la identidad SOLO inline. El formato uneval se validó
  contra el oráculo devalue@4.3.2 (sintetiza byte a byte la familia
  observada). `/discover` y `/search` traen su payload como entrada uneval
  con cards camelCase (`spotlights` con `externalIds`); el marcador
  `__sveltekit_jjd15k.defer(N)` referencia los chunks `.resolve`. Slot de
  params uneval = args por posición 1:1 (devalue emite un arg por param).
  Implementación inline (una sola unidad de comportamiento, ~1000 líneas
  autoradas contando tests y fixtures — excede la heurística de ~400 por
  necesidad coherente: dividirla dejaba el parser medio roto).

- **L18** (2026-12-08, T9): Canary entregado por writer (`d4dac48`). Baseline
  elegido: config defaults + overrides por env (sin archivo JSON ni
  `--update-baseline` — sigue el patrón CONFIG del repo; tras un cambio
  deliberado del upstream, actualizar env/config default). Semántica de
  rotación: solo fallo de transporte del home dispara rotación; fallos de
  contenido son alertas tipadas sobre el origen elegido. Identidad 3-vías:
  inline == /health == baseline. Cadena del chunk unseal: 2 pasos (el HTML
  solo expone `entry/app.<hash>.js`). Assess post-commit de la rama
  (origin/main → HEAD, untracked de sesión excluidos con inventario
  declarado): risk **medium** (`executable_change` en `drizzle/0011_…sql`
  de T1), `review_due: false` (`under_budget`) — la porción pendiente
  sigue acumulándose; ningún review ahora, boundary no avanzado.

- **L19** (2026-12-08): owner: "Vamos con todo implementa y dile al agente
  que anidev que tambien comience tenemos que dejar eso listo" — aprueba el
  plan conjunto del debate (obs 21, topic
  `integration/miruro-playback-plan`) con las 5 recomendaciones: (1) índice
  único `(episodeId, provider, audio)`; (2) `STREAM_SIGNING_SECRET` opcional
  all-or-none con `404 STREAM_NOT_CONFIGURED`; (3) rate split
  manifest/segmentos; (4) playback público v1; (5) runbook de rotación:
  canary avisa → mantenidor actualiza env de anidev. Consecuencia: T6
  re-scoped a `episode_media` (sin columna), T7/T10 nacen en anidev-v2
  (worktree `~/Projects/anidev-v2-miruro`, rama `feat/miruro-playback` desde
  `master` @81238ff) y el scraper arranca T11 (parser del SSR `/watch` →
  staging `miruro_episode`). Orden de integración: migración anidev →
  espejo scraper → pipeline → API/player.

- **L20** (2026-12-08): Ola de implementación paralela (owner: "tenemos que
  dejar eso listo"). anidev-v2 worktree `~/Projects/anidev-v2-miruro` rama
  `feat/miruro-playback`: **B** `d817834` (T7: columnas + índice único
  migrado, migración 0018 validada contra Postgres desechable — 10/10 gated
  con el fixture de media corregido por el parent) y **A** `ba9e210`
  (streaming backend: unseal/reseal TS port validado contra goldens del
  sidecar, firma HMAC con secret opcional all-or-none, ruta `/api/stream`
  con reescritura de playlist obligatoria + Range + VTT normalizado,
  buckets manifest 60/min / segmentos 600/min, mapper 401/404 adjudicado
  por el parent — opción 1, alias `@streaming` declinado por cosmético).
  Seam check anidev: suite 1577/0, build verde, tipos limpios. scraper-v2:
  **C** `581be0c` (T11: parser del watch SSR + staging miruro_episode +
  seed de episodios, corrección medida ratificada: `sealedSrc =
  seal(resolvedUrl)` — el SSR no trae blobs pre-sellados). Siguiente: S-C
  (API de episodios con playbackUrls firmados), S-D (island del player),
  T12 recon, y el pipeline miruro_episode → episode_source tras el espejo
  `schema:mirror`.

- **L11** (2026-12-08): F0/V0 recon ejecutado con Chromium patchright + curl_cffi
  (artefactos en `/tmp/opencode/miruro-recon/`). Hallazgos clave: SvelteKit con
  chunks devalue inline; crawl de metadata = HTTP puro sin browser (rung 1
  validado end-to-end por el sidecar `/fetch`); token estable en 4 transportes;
  capa de identidad `h1_` separada de los tokens de URL; `/health` con
  `identity_version` = hook de canary. Pendiente T4: el pipe no se capturó
  (el player requiere interacción).
- **L12** (2026-12-08): T8 parser implementado (writer). Correcciones al recon:
  chunks `{anime:{...}}` = cards de recomendados (el canónico va en el chunk
  "show"); orden de chunks varía por página; slug == `external_ids.animeschedule[0]`.
  Conversor de literal estricto sin eval con sonda anti-eval. Fixture golden
  commiteable (HxH 2011, 374 KB). Suite completa tras la unidad: 352 pass / 0 fail.
- **L7** (2026-12-08): "Lito utiliza multi agentes par empezar a implementar" —
  arranque: branch `feat/miruro-source` desde `origin/main`, writers paralelos
  T1 (schema) y T2 (sidecar). Recon F0/V0 (T3/T4) después, sobre el sidecar.
- **L8** (2026-12-08): Nota de arquitectura verificada: los schemas de catálogo
  en `src/schemas/*.ts` son espejo de anidev-v2 (`schema:mirror --check` los
  regenera). Toda tabla staging de Miruro va en archivo scraper-local (patrón
  `ingest.ts`), nunca en un espejado. El barrel `src/schemas/index.ts` es
  manual.
- **L9** (2026-12-08): Espejo Engram PENDIENTE durante T1/T2 (transport
  degradado, `session registration was not acknowledged`). El archivo es la
  fuente de verdad. **Resuelto** (2026-12-08, tras el seed E2E): espejo
  sincronizado (obs 9, topic `odd/miruro-source/tasks`).
