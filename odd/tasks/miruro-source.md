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
  Cero scraping de Miruro para metadatos.
- **S5** — Video: V0 captura CDP del player → contrato del pipe documentado;
  V1 cliente del pipe en sidecar Python validado byte a byte contra la captura;
  V2 canario de hash del bundle + fallback CDP; V3 `episode_source`
  (formato/proveedor) + subtítulos + proxy HLS firmado + `hls.js` en anidev.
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

- **T1** [S2,S6] Schema staging `miruro_title` scraper-local + migración + tests — delegated (writer A, paralelo) — in_progress
- **T2** [S6] Sidecar Python Scrapling (`/health`, `/fetch`, `/session/refresh`) + Dockerfile + tests con mocks — delegated (writer B, paralelo) — in_progress
- **T3** [S2,S3] F0 recon: estabilidad del token, numeración `ep` en títulos trampa, dub contiguo vs gaps, validación TMDB stills — pending (requiere T2)
- **T4** [S5] V0 recon del pipe: captura CDP → contrato documentado — pending (requiere T2)
- **T5** [S1,S5] V1 cliente del pipe validado byte a byte contra captura CDP — pending
- **T6** [S4] Enrichment TMDB de episodios + columna `episode.image` (espejo anidev-v2: coordinar con el otro repo) — pending
- **T7** [S5] V3 storage `episode_source` formato/proveedor (columnas en anidev-v2) + subtítulos — pending
- **T8** [S2,S3,S8] Parser `/info` + fixtures golden + minteo de URLs — pending
- **T9** [S7] Canario + breaker de video + rotación de dominio — pending
- **T10** [S1] Proxy HLS firmado + player `hls.js` en anidev — pending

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
- **L7** (2026-12-08): "Lito utiliza multi agentes par empezar a implementar" —
  arranque: branch `feat/miruro-source` desde `origin/main`, writers paralelos
  T1 (schema) y T2 (sidecar). Recon F0/V0 (T3/T4) después, sobre el sidecar.
- **L8** (2026-12-08): Nota de arquitectura verificada: los schemas de catálogo
  en `src/schemas/*.ts` son espejo de anidev-v2 (`schema:mirror --check` los
  regenera). Toda tabla staging de Miruro va en archivo scraper-local (patrón
  `ingest.ts`), nunca en un espejado. El barrel `src/schemas/index.ts` es
  manual.
- **L9** (2026-12-08): Espejo Engram PENDIENTE (transport degradado,
  `session registration was not acknowledged`). El archivo es la fuente de
  verdad; resincronizar cuando Engram vuelva.
