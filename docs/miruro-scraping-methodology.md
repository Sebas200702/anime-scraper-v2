# Metodología de scraping para Miruro (plan, pendiente de ejecución)

Fecha: 2026-12-08 · Estado: **plan aprobado, sin ejecutar** · Fuente de decisiones:
contraste entre [Scrapling](https://github.com/D4Vinci/Scrapling) (Python) y este
repo (Bun/TS). Este documento define el plan; la implementación se trackea en
`odd/tasks/` cuando arranque.

## Lo que se midió (no supuesto)

| Medición | Resultado |
|---|---|
| `curl -sI https://miruro.tv/` | **HTTP/2 403**, `server: cloudflare`, HTML "Sorry, you have been blocked" → request plano desde datacenter/IP muere |
| Transporte distinto (browser-like) | Sí pasa; el home sirve hero con imagen de TMDB |
| Rutas observadas | `/trending`, `/discover`, `/search`, `/schedule`, `/history`, `/community`, `/profile`, `/watch/<token>/<slug>`, `/info/<token>/<slug>` |
| Tokens | `<token>` es opaco (28 chars, aleatorio) → se extraen, **no se sintetizan** |
| Imágenes | TMDB (`image.tmdb.org`) → las portadas ya existen en otra fuente; solo enlaces |
| Dominio | Rotación activa: `miruro.moe` redirige, lista de dominios en `miruro.com/#domains`, status en `status.miruro.com` |
| Stack del sitio | SPA renderizada en cliente (Next.js-like), anti-bot Cloudflare en borde |

## Contraste: Scrapling vs este repo

| Capacidad | Scrapling | Repo actual | Veredicto |
|---|---|---|---|
| Bypass TLS/UA fingerprint | ✅ `Fetcher` con `impersonate='chrome'` (HTTP/3) | ❌ `fetch` de Bun = fingerprint obvio | **gap real** |
| Cloudflare Turnstile/interstitial | ✅ `StealthyFetcher.fetch(..., solve_cloudflare=True)` | ❌ | **gap real** |
| Sesión persistente (cookie `cf_clearance`) | ✅ `FetcherSession` / `StealthySession` | parcial (solo proxies) | gap |
| Selectores que sobreviven a redesign | ✅ auto-healing | ❌ CSS fijo | gap medio |
| Rate limit / retry / circuit breaker | ✅ AutoThrottle | ✅ `rateGate` (clave `host\|proxy`) + breaker, **mejor** para este repo | no tocar |
| Cola, DB, normalización, backfill, FK filter | exporta CSV/JSON | ✅ Drizzle + discover/refresh/normalize | no tocar |
| Rotación de dominio | ❌ | configurable | resolver en nuestra capa |

**Conclusión:** Scrapling entra solo como capa de obtención (fetch tier), no como
framework. Adoptarlo completo implicaría reescribir en Python cola, dispatcher,
DB y normalización para ganar una sola cosa.

## Resolución de identidad: el token no se invierte (2026-12-08)

Los identificadores nuevos (`/info/o8FU9Se7l1zWPEIo28kel7S1tthb6ldF/one-piece`)
son opacos, pero **no hay que invertirlos**: el mapeo viene servido por la
propia página. Evidencia medida:

| Fuente | Qué muestra |
|---|---|
| Página SSR `/info/<token>/one-piece` | bloque "External links" con **AniList 21, MAL 21, AniDB 69, Kitsu 12, Anime-Planet, TVDB 81797, TMDB 37854, IMDB, aniSearch, LiveChart** + cover `bx21-...` (el id de AniList está en la ruta de imagen) |
| [MALSync](https://github.com/MALSync/MALSync) PR `fix-miruro-not-working` | integración de Miruro con dominios `miruro.to/.tv/.online` → la comunidad ya resuelve identidad vía la página/API, no invirtiendo el hash |
| Userscript "Anime Sync" | antes Miruro exponía `?id=<anilistId>&ep=` en la URL — el token es ofuscación posterior, la identidad sigue siendo AniList |
| Extensiones que imitan la API interna ("pipe") | el JSON del pipe lleva **`anilistId` embebido** (y el proxy se elige con FNV-1a de `episodeId\|anilistId`) |
| Ecosistema (kunai providers.md) | "Miruro — anilist. Discovery ids stay numeric AniList ids" |

**Regla del scraper:** identidad = `anilist_id` (columna que ya existe). El
token es un alias de ruteo: se extrae, se guarda en `miruro_title.token` para
armar URLs, nunca se sintetiza ni se invierte. Crossmatch directo por id →
cero matching difuso.

**Fallback si el SSR cambia:** slug (`one-piece`) contra el mapa título→id que
ya tenemos (kitsu:crossmap, anilist:seed-ids) + mappings de MALSync como fuente
secundaria.

**Pregunta F0 abierta:** estabilidad del token — ¿determinista por título o
rotativo? Test barato: refetch del mismo título en dos momentos distintos.

## Resolución de episodios (2026-12-08)

Evidencia medida — la página `/watch/<token>/<slug>?ep=1179&audio=sub` también
es SSR:

| Señal SSR | Lectura |
|---|---|
| "Episode 1179" (heading) | **`ep` es el número de episodio literal**, numeración absoluta estilo AniList — no un id opaco |
| "Fall 1999 **1180** 1162" | conteos Sub/Dub servidos en la misma página (igual que `/info`) |
| "Loading sources" | lo único client-side son las fuentes de streaming (fuera de alcance por ToS) |

**Implicancia:** la URL de episodio es **mintable** — no se scrapea por
episodio. Template: `/watch/{token}/{slug}?ep={n}&audio={sub|dub}`.

Pipeline:
1. `/info` → `miruro_title { token, slug, anilist_id, sub_count, dub_count }`.
2. Disponibilidad derivada de conteos: `n <= sub_count` → sub; `n <= dub_count` → dub.
3. Título/fecha de cada episodio: de AniList (ya se ingesta en este repo).
   Miruro aporta solo enlace + disponibilidad.

Preguntas F0 abiertas:
- **Numeración trampa:** verificar que `ep` sigue la numeración de AniList en
  split cours (Re:Zero), specials (Monogatari) y remakes. Si diverge por título,
  se anota la excepción en `miruro_title`.
- **Dub gaps:** verificar si el dub es contiguo (1..dub_count) o con huecos
  (doblaje atrasado con saltos). Si hay huecos → tabla `miruro_episode` con
  disponibilidad observada; si no, derivar de conteos alcanza.

## Metadatos de episodio: títulos, descripciones e imágenes (2026-12-08)

Estado del esquema (verificado en `drizzle/0000_brainy_darwin.sql`):
- `episode { title, synopsis, duration, aired, number }` — ya se llena desde MAL
  (`fillEpisodesFromMal`). Descripciones MAL suelen venir vacías.
- No existe columna de imagen de episodio. Gap real.
- `episode_source` / `episode_subtitle` ya existen (slot de streaming, ver abajo).

**Regla: los metadatos de episodio NO se scrapean de Miruro** — las fuentes
oficiales los sirven mejor y son las mismas que usa el ecosistema:

| Dato | Fuente | Nota |
|---|---|---|
| Título de episodio | AniList API (ya se ingesta) + MAL (`fillEpisodesFromMal`) | romaji/inglés |
| Descripción (overview) | TMDB `tv/{id}/season/{s}/episode/{e}` → `overview` | backfill donde MAL dejó null; TMDB es oficial y autorizado |
| Imagen (still) | TMDB mismo endpoint → `still_path` | requiere columna nueva en `episode` |
| Duración | TMDB `runtime` (complementa MAL) | opcional |

Evidencia de que Miruro tampoco "tiene" estos datos propios: su home/hero usa
`image.tmdb.org`, la página watch muestra "Loading sources" y el bloque
"Episode synopsis" va colapsado/client-side. Es un agregador: AniList covers +
TMDB stills + pipe para streaming.

## URLs de video: EN alcance (decisión owner, 2026-12-08)

Decisión del owner: *"todo quiero que los capítulos se puedan ver desde
anidev"*. Riesgo ToS/legal aceptado. El slot de storage ya existe
(`episode_source`, `episode_subtitle`).

Fases adicionales (V = video):

### V0 · Recon del player (junto con F0)
Con `StealthyFetcher`/CDP: reproducir 2-3 episodios y capturar TODO el tráfico
(requests, headers, payloads cifrados). Mapa esperado según lo ya revertido por
terceros: bootstrap/registro, session key derivada de constantes del bundle,
request de episodios con sealed token, payload JSON con `anilistId`/`episodeId`
embebido. Output: contrato del pipe documentado con evidencia de la captura.

### V1 · Cliente del pipe en el sidecar
Handshake mínimo en Python (apoyado en el trabajo público existente), validado
así: mismo request que el browser → mismo payload descifrado (diff byte a
byte). Al validar, el sidecar obtiene URLs de video sin browser.

### V2 · Resiliencia del pipe
- Canario de bundle: hash del JS de Miruro; cambio de hash → alerta de
  re-reversa y se abre el breaker de video **antes** de romper.
- Fallback: ruta CDP (el browser hace el handshake y captura el resultado)
  cuando la reversa estática queda atrás. Nunca se reverta en runtime.

### V3 · Storage y entrega
- `episode_source`: hoy solo `src` → evaluar columnas `formato` (hls/mp4) y
  `proveedor` (el pipe puede exponer múltiples servers por episodio).
- `episode_subtitle { language, src }` cuando el pipe los exponga.
- **Entrega a anidev:** la URL cruda de M3U8 casi siempre requiere proxy propio
  (CORS, hotlink, geo) + player `hls.js` en el frontend. Patrón público:
  "signed HLS proxy". Es la parte más costosa en infraestructura del proyecto —
  presupuestarla desde el inicio.

## F0/V0 recon — resultados medidos (2026-12-08)

Captura real con Chromium patchright + curl_cffi (artefactos en
`/tmp/opencode/miruro-recon/`: `events.json`, `home.html`, `watch.html`,
`info.html`).

| Medición | Resultado |
|---|---|
| Stack | **SvelteKit** (`id="svelte-announcer"`); datos inline vía chunks devalue `__sveltekit_jjd15k.resolve(N, ...)` en `<script>` |
| **Crawl de metadata SIN browser** | ✅ `curl_cffi impersonate='chrome'` → 200, 1.69 MB, chunks completos. Validado end-to-end vía sidecar `/fetch` (FetcherSession) |
| Identidad en data | `anime:{id:<token>, external_ids:{anilist, mal, kitsu, tvdb, imdb, anidb, simkl, wikidata, anisearch, livechart, animethemes, anime_planet, animeschedule, animecountdown, animefillerlist, animefillerguide, animenewsnetwork}, title{romaji,english,native}, episode_counts:{raw,sub,dub}, format, status, season, scores, ...}` |
| Episodios en SSR | array completo por título: `episode_number, absolute_number, aired_season_number, kind, canon_type, title, synopsis, thumbnail_url (TMDB), aired_on, duration_seconds, finale_type, skip_times` |
| Estabilidad del token | ✅ mismo token en 4 transportes/tiempos (browser del user, webfetch ~13:40, patchright ~15:00, curl_cffi ~15:10) → los tokens de URL son estables y NO dependen del fingerprint |
| Capa de identidad aparte | workers `h1_...` + `POST /api/v1/identities` + `/health` con `identity_version` — anti-fraude/tracking, separada de los tokens de URL |
| Endpoint de canary | `GET https://miruro.tv/health` → `{status:"ok", identity_version:"<64hex>"}` — hook natural para T9 |
| Video/pipe | NO capturado aún: "Loading sources" requiere interacción en el player; V0 sigue con captura CDP en replay |

Implicancias:
- El crawl de `/info` = **HTTP puro (rung 1)**. Browser solo para bootstrap/refresh
  de sesión CF y captura de streaming. La escalera F2 queda validada en su base.
- T8 parser: extraer los chunks devalue del SSR → objetos tipados. El fixture
  commiteado será el chunk extraído (no el HTML crudo de 2 MB).
- Preguntas F0 restantes: dub gaps por episodio (el chunk trae
  `episode_counts.dub` global; huecos sin verificar) y tokens de títulos trampa
  (split cours) → se resuelven con el parser T8 + crawl de catálogo.

## T4 · Contrato del pipe — captura con playback (2026-12-08)

Captura v2 con interacción real (`requests_play.json`, `frames.txt`,
`events_play.json`): el player arranca solo, sin click (los overlays de ads
bloquean el click; playback igual).

| Capa | Medición |
|---|---|
| Player | iframe `https://strm.cx/?embed=1` (subframe único del player; `chrome-error` = iframe de ad roto) |
| sourcesData en SSR | chunk `defer(5)` del watch page: `providers:[{name:"sun"/"bee"/"hop", ...}]`, por provider `servers:[{server:"icarus-2-1"/"Vidstream-1"/"Vid", headers:{Origin/Referer:"https://mega.../krussdomi..."}}]`, `subtitles` (tracks `ssub`, `file:"<blob sellado>"`, `format:"vtt"`), `thumbnails` (vtt sprite), `downloads`, y `anilistId:21, externalIds:{mal:["21"],...}` embebidos |
| Blobs sellados | ~93 strings opacas en el watch SSR (blobs largos base64url terminados en id corto, ej. `...bEw-1z` + `xDNeDrGD2GsZ6x9N2Kf-X95-zRWbKX-jBL6XEs4`) — el desello ocurre **dentro del bundle JS** (sin XHR visible de resolución), consistente con lo documentado por terceros (sealed token + constants del bundle) |
| Playback final | HLS en `echomeadow.glowmoon.top/m/<opaque>`: master (`BANDWIDTH=5500000, RESOLUTION=1920x1080`) → media playlist → segments; referer requerido `https://strm.cx/`; playback via MSE (`blob:https://strm.cx/...`) |
| Subtítulos | WEBVTT servidos como `.jpeg` disfrazado en `echomeadow.glowmoon.top/a/<sha256>.jpeg` (+ sprite de thumbnails vtt) |

**Lectura para T5:** el input del unseal ya está en el SSR (blobs sellados por
server/provider). Falta extraer la derivación de clave del bundle JS
(`_app/immutable/chunks/*`, 122 chunks identificados en la captura) para
reproducir el unseal en HTTP puro. Ruta alternativa (fallback V2): dejar que el
browser haga el unseal y capturar la URL final de HLS por (provider, server).

## T5 · Unseal del pipe portado a Python (2026-12-08)

Resultado (`sidecar/app/unseal.py` + `sidecar/tests/test_unseal.py`, commit
`73b0e7c`): el sello **no es AES ni sesión** — es XOR de clave repetida +
base64url sin padding, con clave estática servida en el SSR
(`PUBLIC_PROXY_OBF_KEY = a54d389c18527d9fd3e7f0643e27edbe`, 16 bytes, en
`__sveltekit_jjd15k.env`). Fuente: bundle `nodes/20.De5sJIaw.js` (@22944 `zn`,
@25596 seal, @25786 unseal, @26040 build_proxy_url). Validación byte a byte
tres veces: goldens ejecutando el bundle real con bun, proxy en vivo
(`seal('https://strm.cx/') == 'zTlM7GtoUrCgk4IJEESVkQ'`), y el par capturado
blob→URL de la sesión CDP. 44 tests offline, suite sidecar: 56 pass.

**Corrección a la hipótesis T4:** el SSR `sourcesData` ya trae las URLs de
stream **resueltas** (`echomeadow`/`calmgrove`/`vault-6`/... y las URLs de subs
aparecen verbatim — el player consumió las URLs del SSR tal cual, 0 requests al
proxy en la captura). Los ~93 blobs opacas del watch SSR son tokens del lado
del provider, NO el sello. El sello importa solo para **modo proxy** (los
proxies públicos propios: `s1/s2.keeply.top`).

Hechos de wiring para V3 (medidos):
- Tokens `/m/` de providers → **403 directo** por curl_cffi (cualquier
  impersonation/headers) → la ruta HTTP-pura es el **proxy con URL sellada**
  (`build_proxy_url`) con fallback `s1` → `s2`.
- Subs `/a/` → directo con header `Origin: https://strm.cx`.
- Referers que el proxy acepta: `ultracloud.cc/` y `strm.cx/` (`miruro.tv/` → 500).
- La clave del SSR puede rotar en deploys de ellos → el canario V3 debe
  vigilar `__sveltekit_jjd15k.env` además del hash del bundle.

## Metodología — 7 fases

### F0 · Recon (antes de código)
Con `StealthyFetcher` + captura de tráfico CDP: determinar si el contenido viene
de HTML SSR, `__NEXT_DATA__` o API XHR interna (lo más probable: API). Meta del
recon: ~10 requests que mapeen endpoints + headers + límites, no un scraper.
Resultado esperado: listado de endpoints, esquemas de respuesta y decisión
F1 con evidencia. Además: revisar robots.txt y ToS de Miruro.

### F1 · Estrategia de fuente (orden estricto)
API (barata) > HTML SSR > render JS. El crawler nunca toca `/watch` si la API
devuelve lo mismo. `/watch` solo cuando el objetivo sea el enlace de streaming.

### F2 · Escalera de fetch (3 peldaños, sube solo si falla)
1. `Fetcher(impersonate='chrome')` + proxy → si 200, fin.
2. `FetcherSession` persistente (cookie `cf_clearance`) → reuse entre corridas.
3. `StealthyFetcher(solve_cloudflare=True)` → **solo** renovar credenciales de
   sesión; devuelve cookie al peldaño 1 y cierra.

Regla de coste: el peldaño 3 nunca corre en el loop principal (browser 10–100x
más caro que HTTP).

### F3 · Parsing
API/JSON → schema validado (zod). HTML → selectores adaptativos de Scrapling +
fixtures grabadas. Tokens de `/watch` se tratan como opacos.

### F4 · Orquestación
Miruro es **otra fuente** de `taskDispatcher`: usa `rateGate` existente
(`host|proxy`), no AutoThrottle. La puerta sidecar/TS nativo se define abajo.

### F5 · Almacenamiento
Tablas `miruro_title` / `miruro_episode` (staging de fuente) → pipeline normal
hacia `anime`/`episode` reusando `batchResults` + FK filter. No crear un modelo
de datos paralelo: Miruro aporta enlaces y tokens, no metadatos autoritativos.

### F6 · Resiliencia
- Canary diario: 1 request a home + 1 a catálogo. Caída → circuit breaker de
  Miruro completo + aviso.
- Health check de selectores: 0 items en página que debería tener items →
  alerta de redesign (nunca "0 silencioso").
- Rotación de dominio configurada (lista de dominios, no `miruro.tv` hardcodeado).

### F7 · Verificación
- Tests con fixtures grabadas (HTML/JSON → golden JSON). Ningún test de CI pega
  a Miruro; solo el canary.
- Cada comando nuevo con test que demuestre su comportamiento previo intacto
  (differential check contra la base).

## Arquitectura

**Recomendada (sidecar Python + Scrapling):**
```
[scheduler/queue TS] ──HTTP──> [sidecar Python: Scrapling]
                                    ├─ FetcherSession (impersonate + cookies)
                                    ├─ StealthyFetcher (solo refresh de sesión)
                                    └─ devuelve HTML/JSON limpio
         │
         └──> [zod parse] -> [rateGate/breaker TS] -> [Drizzle]
```
Scrapling expone CLI y MCP server, así que el sidecar es ~100 líneas.

**Alternativa (TS nativo):** `curl-impersonate` binario o Playwright en TS.
Tradeoff: un solo runtime, pero perdemos el auto-healing de selectores, el
solver de Cloudflare maduro y el mantenimiento del fingerprint queda en nosotros.

**Decisión abierta:** sidecar (recomendado) vs TS nativo. El plan asume sidecar;
si se cambia, solo cambian F2/F4, el resto vale igual.

## Alcance y límites

- Objetivo: catálogo, fichas, episodios y **enlaces** (tokens de página). Las
  URLs de streaming están protegidas/obfuscadas y extraerlas suele violar el
  ToS de Miruro — queda fuera del alcance salvo decisión explícita.
- Al límite anti-bot: proxy pool existente + rotación; nunca hammering desde
  una sola IP.

## Checklist para arrancar

- [ ] Decidir sidecar vs TS nativo (bloquea F2/F4)
- [ ] F0: recon con `StealthyFetcher` + CDP → mapear API interna
- [ ] F0: verificar estabilidad del token (2 fetches del mismo título separados en el tiempo)
- [ ] F0: verificar dub contiguo vs gaps (título con dub atrasado, ej. One Piece)
- [ ] F0: verificar numeración `ep` en 3 títulos trampa (normal, split cours, specials)
- [ ] F0: validar TMDB episode stills + overview en 3 títulos (normal, split cours, specials)
- [ ] V0: captura CDP de 2-3 episodios → mapear endpoints del pipe + capa cripto
- [ ] V1: prototipo cliente pipe (sidecar Python) validado byte a byte contra la captura CDP
- [ ] V3: decidir infra de proxy HLS firmado para anidev + player
- [ ] Crear `odd/tasks/miruro-source.md` con S# de este plan (al iniciar implementación)
- [ ] F2: probar escalera de fetch manual (1 sesión, 1 cookie `cf_clearance` reutilizada)
- [ ] F5: schema Drizzle de staging
- [ ] F7: fixture inicial (1 home + 1 catálogo grabados)
