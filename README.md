# anime-scraper-v2

Ingesta del catálogo de **anidev-v2** (Track D).

- Plan de ejecución (Fase 0–3, hallazgos, PRs): [`ROADMAP.md`](./ROADMAP.md)
- Estrategia de fill/refresh (solo faltantes, Modo A/B):
  [`docs/fill-and-refresh-strategy.md`](./docs/fill-and-refresh-strategy.md)

## Requisitos

- [Bun](https://bun.com) ≥ 1.4
- **Postgres local** (misma versión que prod: `postgres:16`). El stack de
  anidev-v2 ya lo levanta (`docker compose up -d`); la DB de ingesta por defecto
  es `scraper_local`.
- Un `.env` (copia `.env.example`) con `DATABASE_URL` (opcional: hay default
  local) y `TVDB_API_KEY`.

## Base de datos de ingesta

La cola (`ingest.*`) y el catálogo viven en **Postgres local**: el mismo motor
que prod, así que el DDL y las queries no cambian al promover.

```bash
# crear la DB y aplicar migraciones (una vez)
createdb -h 127.0.0.1 -U anidev scraper_local
psql -h 127.0.0.1 -U anidev -d scraper_local -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm'
bun run db:migrate

# el esquema del catálogo es un ESPEJO del de anidev-v2 (dueño del DDL)
bun run schema:mirror          # regenera src/schemas/*.ts desde ../anidev-v2
bun run schema:check           # falla si quedó desactualizado (drift check)
```

La cola da lo que la versión Turso no tenía: **claim atómico**
(`FOR UPDATE SKIP LOCKED`), **lease + reaper**, `attempts → dead_letter` y
`refresh_after` para re-armar lo vencido sin duplicar filas.

## Uso

```bash
bun install
bun run dev jikanRelations   # sin build: Bun ejecuta el TS directamente
bun run build                # tsc + tsc-alias → dist/ (typecheck/CI)
bun run start jikanRelations # sobre dist/
```

`bun run dev <source>` corre el inicializador de tareas y luego la ingesta del
source. Sources disponibles: `jikan`, `jikanRelations`, `animeThemes`,
`animeMapping`, `animeEpisodes`, `tvdbSeriesArtworks`, `anilist`.

## Banners y variantes de media

Cada asset vive en la tabla de su entidad (`anime_media`, `character_media`, …)
con dos columnas que permiten **tener varias variantes del mismo tipo y elegir
una**:

- `source` — de dónde vino (`anilist`, `tvdb`, `jikan`, `animethemes`).
- `priority` — **menor = se prefiere** (mapa en `MEDIA_SOURCE_PRIORITY`:
  AniList 10, Jikan 20, TVDB 30, AnimeThemes 40).

Los **logos de productora** (`producer_media`, `media_type = 'logo'`) vienen de
la ficha HTML de MAL (`/anime/producer/{id}`, fuente `malProducer`, prioridad 25)
y, cuando Jikan está disponible, de `/producers` (prioridad 20). La API v2 de MAL
no expone el logo y AniList no lo tiene.

AniList es la fuente **primaria de banners** (se consulta por `idMal`, su cuota
real es 30 req/min por IP). La variante preferida se obtiene con:

```sql
SELECT source, src FROM anime_media
WHERE anime_id = $1 AND media_type = 'Banner'
ORDER BY priority ASC, id ASC
LIMIT 1;  -- AniList primero, TVDB después
```

Los banners de AniList y de TVDB **coexisten** (variantes); no se pisa ninguna.
Si cambia la prioridad de una fuente, las filas ya guardadas se reconcilian en
la siguiente corrida.

## Tests

```bash
bun test                 # unit (sin DB)
bun run test:integration # cola ingest.* contra Postgres local (RUN_DB_TESTS=1)
```

## Arquitectura de ingesta

Un solo proceso: el **padre** fetchea y mapea, con una **IP por tarea** y la
cuota aplicada por `(host, IP de salida)` (`core/rateGate.ts` +
`core/taskDispatcher.ts`). No hay `worker_threads`.

- El pool se alimenta con el resultado real de cada request: éxito limpia el
  proxy, y solo se penaliza cuando `FetchError.proxyFault` lo justifica (un 404,
  un 429 o credenciales inválidas no castigan la IP).
- Un `Retry-After` pausa esa `(host, IP)` concreta, no todas.
- Cuotas por IP en `SOURCE_HOSTS`: Jikan 3/s y 60/min, Kitsu 60/min,
  AnimeThemes 2/s, TVDB 1/s y 30/min **en una sola IP** (su cuota es por API
  key, así que repartirla entre proxies no multiplica nada).

## Proxies

El transporte acepta la **URL** del proxy: enruta bajo Bun con
`fetch(url, { proxy })` y bajo Node con el `undici` real. El `ProxyAgent` de
undici **no funciona bajo Bun** (su shim lo ignora, hallazgo H-17), así que el
worker pasa la URL, no un agent.

Formatos aceptados en `proxies.json` (array de strings; ver
`proxies.example.json`):

- `ip:port`
- `user:pass@ip:port`
- `http://host:port`, `https://host:port`

**SOCKS no está soportado**: Bun solo enruta proxies HTTP/HTTPS en
`fetch(url, { proxy })` (un `socks5://` se ignoraría en silencio), así que el
transporte lo **rechaza con un mensaje explícito**. Si tu proveedor solo ofrece
SOCKS, usa su endpoint HTTP/HTTPS, puentea con `gost`/`microsocks`, o corre bajo
Node (undici `Socks5ProxyAgent`).

Ojo también con `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` en el entorno: **Bun las
lee automáticamente** y toda request saldría por ahí (ignora valores `socks`).

`proxies.json` está **fuera del control de versiones** porque puede llevar
credenciales.

### Modos

| Modo | Cómo | Para qué |
|---|---|---|
| **incremental** (default) | `bun run dev <source>` | prod: una IP, ~3 min/día |
| **backfill** | `SCRAPER_MODE=backfill bun run dev <source>` | barrido de una vez: **30 tareas en vuelo**, una IP por tarea |

En modo backfill el pool usa hasta `min(30, tamaño del pool)` proxies (si hay
menos, arrancan menos en vez de abortar). `SCRAPER_MAX_WORKERS` acota ese número.

Credenciales globales para proxies que no las traen: `PROXY_USER` / `PROXY_PASS`.

Verificar candidatos (descarga listas públicas, mide liveness, IP de egreso y
una request real; escribe `proxies.verified.json`):

```bash
# solo tu lista de proveedor (sin listas públicas ni proxies.json)
bun run proxies:probe --only ~/Downloads/mi-proveedor.txt --concurrency 10

# mezcla: listas públicas + tu archivo + proxies.json actual
bun run proxies:probe --limit 200 --concurrency 40
bun run proxies:probe --from ./proxies.txt --check-url https://kitsu.io/api/edge/anime/1
```

`--only <archivo>` es el modo para validar un proveedor (mide exactamente esa
lista); `--check-url <url>` cambia el objetivo de la etapa 2 (por defecto Jikan;
usa Kitsu si tu red no alcanza `api.jikan.moe`); `--stage1-only` omite la etapa
2; `--out <archivo>` cambia la salida.

> ⚠️ Las listas públicas son de operadores desconocidos: úsalas solo contra
> fuentes **sin credenciales** (Jikan, Kitsu, AnimeThemes). Nunca mandes el token
> de TVDB por un proxy libre, y valida el payload antes de escribirlo al catálogo
> (pueden inyectar datos).
>
> Medición 2026-10-15: de 200 candidatos de 5 listas auto-verificadas, 26 vivos
> (13%) y **0** pasaron una request JSON real; 11 de ellos devolvieron un body
> modificado. Los proxies libres no son una base viable para este catálogo.

**La cuota es por IP**: el `RateGate` la aplica por `(host, IP de salida)` con
los límites de `SOURCE_HOSTS`, y cada tarea usa una IP distinta del pool. TVDB es
la excepción (cuota por API key): va sin proxy y con una sola tarea en vuelo.

## Salida de los proveedores (WARP)

Todos los proveedores on demand (video, manga y música) salen por Cloudflare
WARP: oculta la IP del VPS y evita el `403` que Miruro y JKAnime devuelven a las
IPs de datacenter. El servidor levanta `wireproxy` (WireGuard en espacio de
usuario, sin privilegios) en `127.0.0.1:1081`:

1. Genera las credenciales una vez: `wgcf register --accept-tos && wgcf generate`.
2. En Dokploy → aplicación del scraper → Environment:
   `WARP_WIREGUARD_CONF_B64=<base64 -w0 wgcf-profile.conf>` (es un secreto).
3. Redespliega.

**Nunca sale directo con el túnel caído.** El servidor prueba el túnel con una
petición real cada 30 s y cada vez que falla un proveedor. Si no responde:

- las peticiones fallan (`egress tunnel down`) sin usar la IP del VPS y sin
  pausar la fuente 30 min;
- `/v1/resolve*` responde **503** si no encontró nada, en vez de "sin fuentes",
  y no lo guarda en la caché negativa;
- reinicia `wireproxy`, primero con el mismo endpoint y luego con los demás
  puertos UDP de WARP (2408, 500, 1701, 4500), hasta recuperarlo.

`GET /health` muestra el estado en `egress` (`up`, `endpoint`, `restarts`,
`since`) y `egressDown`; los logs registran `"scope":"egress"`. Si el túnel
lleva caído de forma continua más de 10 minutos (`EGRESS_UNHEALTHY_AFTER_SECONDS`,
entero positivo; otro valor usa el default de 600), `egressDown` pasa a `true` y
se registra un `[egress] tunnel down ...` una vez por caída. Si el túnel había
funcionado en ese contenedor, `/health` responde además **503** y el HEALTHCHECK
de Swarm lo reemplaza. Si nunca llegó a funcionar (cuenta revocada, UDP filtrado,
perfil ausente), sigue en 200: otro contenedor fallaría igual y el bucle de
reinicios cortaría la ingesta. Vigila `egressDown` desde fuera. Si queda en `still_down`,
genera credenciales nuevas o revisa que el VPS permita UDP saliente. El detalle de
`wireproxy` está en `/tmp/wireproxy.log`.

**Salida de respaldo (Webshare).** Con `EGRESS_FALLBACK_PROXIES` (uno o varios
`http://usuario:clave@host:puerto`, separados por coma o espacio; es un secreto)
los proveedores salen por esos proxies mientras WARP está caído, y vuelven a WARP
en cuanto se recupera. Si un proxy falla se pasa al siguiente. Cubre lo que
reiniciar `wireproxy` no arregla: cuenta revocada o UDP bloqueado. `/health`
indica la línea en uso en `egress.via` (`primary`, `fallback` o `null`) y el
estado de cada una; vigila `via: "fallback"` porque WARP sigue roto y se gasta
tráfico de pago. `egressDown` solo se activa si caen las dos. Algunas fuentes
bloquean IPs de datacenter, así que con el respaldo puede haber menos resultados.
Los scripts por `docker exec` no usan el respaldo.

También puedes definir `PROVIDER_PROXY_URL` con cualquier proxy `http(s)://` (no
se aceptan `socks`: el `fetch` de Bun los ignoraría en silencio). Tiene prioridad
sobre WARP y se vigila igual, pero no se reinicia. Sin ninguna de las dos
variables, con `NODE_ENV=production` (la imagen Docker) los proveedores quedan
bloqueados; solo en desarrollo local salen directo. Los scripts por `docker exec`
que usan proveedores (`miruroSeed`, `miruroCanary`) salen por el mismo túnel.

**Ruta de salida por proveedor.** Cada proveedor de video sale por una de tres
rutas: `warp` (por defecto, el comportamiento de arriba, sin salida directa),
`direct` (IP real del VPS, solo para los proveedores mapeados) o `webshare`
(proxies residenciales rotativos de `EGRESS_FALLBACK_PROXIES` o, si no está,
de `proxies.json`; ante 403/407/429, página de desafío de Cloudflare o error de
red reintenta con otro proxy, hasta 3 intentos; sin lista falla cerrado, nunca
sale directo). Mapa inicial: `webshare` para `jkanime`, `animegratis` y
`animegratis-es`; `direct` para `latanime` y `latanime-es`; el resto `warp`.
Se cambia sin reconstruir con `PROVIDER_EGRESS_ROUTES`, por ejemplo
`PROVIDER_EGRESS_ROUTES="latanime=warp,tioanime=webshare"` (`id=ruta` separados
por coma o espacio; un valor desconocido se ignora con un aviso). La ruta solo aplica a las peticiones al sitio del propio proveedor: las de los
hosts de embed (`resolveEmbed`, vía `embedFetchImpl`) salen directas desde la IP
del servidor para todos los proveedores, como antes. `tatakai` solo se registra
si `TOKO_API_URL` está definida.

## Fuentes de video en español

AnimeAV1, TioAnime, Latanime, Henaojara y AnimeGratis (sub, latino y
castellano) están registradas junto a Miruro, JKAnime y Tatakai. Fuentes,
prioridades, mapeo de audio y límites conocidos en
[`docs/spanish-stream-sources.md`](docs/spanish-stream-sources.md).

## Actualizaciones incrementales (Modo B)

En prod **no se re-barre el catálogo**. El listado y los datos terminados quedan
con `refresh_after = NULL` (nunca); solo se refresca lo que puede cambiar:

- **hot set** (`src/repositories/tasks.ts → hotAnimeIds`): `status = 'Currently
  Airing'`, `Not yet aired` con estreno en ≤30 d, y `aired_to` en los últimos
  7 d (ventana de cierre: la pasada final cuando termina la temporada).
- **Por tarea**: `anime_details_hydration` y `anime_episodes_hydration` cada
  24 h en airing; el catálogo terminado, nunca. El resto de tipos usan su
  cadencia cold (bulks 7–30 d, personas/mapping 180 d, etc.).
- **La ficha `/full` actualiza la fila `anime`** (`status`, `episodes`, `score`,
  `aired_*`, `broadcast_*`, stats, tráiler). Antes solo escribía junctions y el
  `status` solo cambiaba re-barriendo el listado.
- **Descubrimiento sin Jikan**: `malDiscovery` (MAL API v2) lista la temporada
  actual y la siguiente y los rankings `upcoming`/`airing`; los ids nuevos entran
  como fila mínima de `anime` y reciben sus tareas derivadas en la misma corrida
  (ver [Descubrimiento de anime nuevos](#descubrimiento-de-anime-nuevos-sin-jikan)).
- **Resiliencia**: el dispatcher corta una fuente tras 10 fallos transitorios
  seguidos (circuit breaker) y devuelve a `pending` lo claimado sin ejecutar; el
  discovery diario re-encola las `dead_letter` por timeout/red/bloqueo.
- **Fallback de ficha**: `anime_mal_details_hydration` (MAL API v2) actualiza
  `status`, `episodes`, `score`, `broadcast`, `aired_*` y stats cada 24 h en
  airing. Es la red de seguridad cuando Jikan no está disponible (su API se cayó
  globalmente el 2026-10-24) y también la fuente de stats de MAL.

```bash
bun run incremental:hot        # cada 15 min en prod (presupuesto 150/fuente)
bun run incremental:slow       # cada 6 h (manga, personas, temas…)
bun run incremental:manga      # cada 6 h (metadatos de capítulos de manga, 1.400 por corrida)
bun run incremental:discover   # diario: malDiscovery (anime nuevos) + derivados
bun run incremental:normalize  # one-off tras cambiar la política (o en el seed)
```

Todas respetan `--budget=N` (por fuente), `--deadline=SEGUNDOS` y un
advisory lock **por fuente** (dos ticks de la misma fuente no compiten; un
relleno de personas puede correr en paralelo al hot). Cada corrida queda en
`ingest.run`.

### Descubrimiento de anime nuevos (sin Jikan)

Jikan está retirado (`RETIRED_SOURCES`): sus tareas quedan como historial. Los
anime nuevos los descubre `malDiscovery` (MAL API v2, `api.myanimelist.net`,
misma cuota y ruteo de IP que `mal`), con 4 tareas de anime que se refrescan
cada 3 h desde el grupo hot. Son ~15 requests que traen estado, episodios y
fechas de todo lo que está en emisión o por estrenarse, así que los estados se
actualizan en bloque varias veces al día (el discover diario siembra además las
tareas derivadas de los títulos nuevos):

| Tarea | Endpoint |
|---|---|
| `mal_discovery_season_current` | `anime/season/{año}/{temporada}` actual |
| `mal_discovery_season_next` | la siguiente (fall Y → winter Y+1) |
| `mal_discovery_ranking_upcoming` | `anime/ranking?ranking_type=upcoming` |
| `mal_discovery_ranking_airing` | `anime/ranking?ranking_type=airing` |

Todas piden `limit=500`, los campos del ranking y `nsfw=true`, y paginan hasta
una página corta. La temporada se calcula al hacer el fetch (winter = ene–mar),
así las viejas no se siguen refrescando.

`bun run incremental:discover` siembra y drena `malDiscovery` **antes** de los
derivados: cada id desconocido con título entra como fila mínima de `anime`
(`mal_id`, `title`, `type`, `status`, `episodes`, `year`, `season`, con
`ON CONFLICT DO NOTHING`: un título existente nunca se pisa) y recibe el parche
de MAL y sus tareas derivadas en la misma corrida. Los rankings de `mal` (bulk
semanal) usan el mismo camino.

Sin `MAL_CLIENT_ID` el discover imprime un aviso explícito y deja constancia en
`ingest.run` (`notes.warnings`, solo historial); `incremental:report` lo muestra
arriba (vista F: cola de `malDiscovery`) y `/stats` lo expone en `warnings`,
ambos calculados del env (`MAL_CLIENT_ID`). Las tareas siguen
quedando `skipped` (`missing:MAL_CLIENT_ID`) y se re-arman solas.

**Al pasar de 20 h a 3 h** (cambio de política): `db:seed-policy` no pisa filas
existentes de `ingest.task_policy`, y la política de la DB manda sobre la del
código. En una DB que ya tenía las filas de 20 h, actualizalas una vez:

```sql
UPDATE ingest.task_policy
SET refresh_interval_seconds = 10800, refresh_interval_airing_seconds = 10800
WHERE task_type IN ('anime_mal_discovery_season_hydration',
                    'anime_mal_discovery_ranking_hydration');
```

**Primera carga (Modo A, local)**: corré el discover contra la base local y
después promové. La primera corrida es una **ráfaga**: todos los ids que faltan
entran juntos y siembran sus derivados (ficha MAL, episodios, AniList,
personajes…), así que el primer drenado tarda más que los diarios.

```bash
bun run db:seed-policy           # política de los nuevos task types
bun run incremental:discover     # contra la base local
bun run promote --only=anime,genre,theme,demographic,producer,anime_genre,anime_theme,anime_demographic,anime_producer,anime_media --insert-only --dry-run
bun run promote --only=anime,genre,theme,demographic,producer,anime_genre,anime_theme,anime_demographic,anime_producer,anime_media --insert-only
```

Esas son las tablas que toca una fila mínima con su parche de MAL (fila
`anime`, taxonomía y studios con sus junctions, póster). Va con `--insert-only`:
la base local es más vieja que prod y el upsert por defecto pisaría valores más
nuevos del destino; así solo entran las filas que faltan. El resto de tablas
las llenan los derivados en las corridas siguientes y se promueven como siempre.

Ojo: tras el deploy, los rankings semanales de `mal` (`all`, `bypopularity`,
`favorite`, además de `airing`/`upcoming`) también insertan directamente en producción los ids que el
catálogo no tenga (mismo camino de fila mínima), sin pasar por la promoción.

### Descubrimiento de manga nuevos (sin Jikan)

`malDiscovery` también descubre manga con una quinta tarea,
`mal_discovery_manga_ranking_bypopularity`
(`manga_mal_discovery_ranking_hydration`):
`manga/ranking?ranking_type=bypopularity` con `limit=500`, `nsfw=true` y la
ficha que MAL acepta en listas (portada, títulos alternativos, fechas,
sinopsis, géneros, score, popularidad y miembros; `MANGA_DISCOVERY_FIELDS` en
`src/services/malDiscovery.ts`).
El ranking de manga no tiene `upcoming`/`publishing`, así que se recorre
entero; `bypopularity` ordena por miembros (no por nota), por eso un título
nuevo sin score entra igual. Son ~150 requests (estimado), así que se refresca
**semanal** (7 d − 4 h, para que el discover diario lo encuentre
vencido al séptimo día).

El barrido es **reanudable**: cada página se guarda al llegar y el cursor
(siguiente offset) queda en el payload de la tarea (`offset`). Un
timeout/5xx/error de red reintenta esa página (3 intentos, backoff 2 s y 4 s);
si aun así falla, la tarea falla con lo ya guardado y el cursor intactos y el
reintento sigue desde ahí. Cada intento procesa como mucho 40 páginas o 180 s
(lo primero que llegue; `MANGA_SWEEP_LIMITS` en `src/config/malDiscovery.ts`),
muy por debajo del deadline del discover (600 s) y del lease (900 s); si no
terminó, la tarea vuelve a `pending` sin gastar intento y la misma corrida (o
la siguiente) continúa. Al llegar a la página corta el cursor vuelve a 0 y la
tarea se completa con el refresco semanal, sin re-armarse antes.

Cada id desconocido con título entra como fila mínima de `manga` (`mal_id`,
`title`, `type` = `media_type` o `manga`, `status`, `chapters`, `volumes`,
`year`) con `ON CONFLICT (mal_id) DO NOTHING`. A los recién insertados (los que
devuelve el `RETURNING`) se les aplica la ficha del ranking con `saveMalManga`,
así llegan completos.

El mismo barrido **refresca el catálogo existente**: el catálogo entero de MAL
son ~150 páginas de 500, así que en ~150 requests semanales cada manga que ya
existía recibe la ficha del ranking con este límite: *los campos que cambian
solo se pisan con un valor de MAL no vacío; el resto solo se completa donde
está vacío; títulos, background y relaciones no se tocan.* En concreto:
`title_english`, `title_japanese`, `synopsis`, `year`, `published_from` y
`published_to` solo se rellenan donde están en NULL; `status`, `chapters`,
`volumes`, `score`, `scored_by`, `members` y `popularity_rank` se actualizan
solo con un valor no nulo de MAL (un `0` de capítulos o volúmenes, que MAL usa
en series en curso, no pisa el valor guardado); `title`, `type`, `background`, `source`,
`serialization`, `ranking`, `favorites`, relaciones y enlaces externos no se
tocan. Portada, géneros y sinónimos solo se añaden si el manga no tiene
ninguno de ese tipo; nunca se borra nada. Es SQL por conjuntos (cinco
sentencias por página, `src/repositories/mal/mangaRefreshSql.ts`) e
idempotente: una página sin cambios no reescribe filas. El conteo del barrido
sigue siendo solo de manga nuevos. `malManga` sigue añadiendo después
`background`, relaciones y serialización, que el endpoint de listas no publica. La API v2
no tiene `members`: `members`/`scored_by` salen de
`num_list_users`/`num_scoring_users` (también en la ficha de `malManga`).
En la misma corrida los derivados
`malManga`, `malMangaCharacters` y `malMangaPage` siembran sus tareas para los
nuevos. Primera carga en Modo A: discover local y después
`bun run promote --only=manga,genre,manga_genre,manga_media,manga_title_synonym,manga_external_ids --insert-only`
(la ficha del ranking ya escribe esas tablas; el resto lo llenan los derivados y
se promueven como siempre).

### Enlace AniList de manga

Los manga que entran por MAL no traen `manga_external_ids.anilist_id`, y sin él
`anilistMedia` (reparto y staff de AniList) nunca los alcanza. La fuente
`anilist` tiene una tarea única, `anilist_manga_link`
(`manga_anilist_link_hydration`), que recorre por `mal_id` los manga sin id de
AniList (NULL o sin fila externa) y pide 50 por request:
`Page(perPage: 50) { media(idMal_in: […], type: MANGA) { id idMal countryOfOrigin bannerImage } }`.
Comparte el gate de `graphql.anilist.co`: cada página extra del tramo paga su
cupo en la misma clave (host + IP) que `anilist` y `anilistMedia`.

Solo rellena: `anilist_id` donde es NULL (si otro manga ya usa ese id, se salta
ese manga y el lote sigue), `country_of_origin` si falta y el banner de AniList
en `manga_media` (`source = anilist`, `priority = 10`) si el manga no tiene
ningún banner. No toca estado, géneros, títulos ni nada que mande MAL.

Es reanudable como el barrido de manga: el cursor (`afterMalId`) queda en el
payload tras cada página escrita; un id que AniList no conoce se pasa y no se
vuelve a preguntar hasta la próxima pasada. Un error GraphQL (aunque sea
parcial) o HTTP falla la tarea sin mover el cursor. Cada intento procesa 40
páginas o 180 s (`ANILIST_MANGA_LINK_LIMITS` en
`src/config/anilistMangaLink.ts`) y, si no terminó, vuelve a `pending` sin
gastar intento. Al no quedar pendientes el cursor vuelve a 0 y la tarea se
completa con refresco de 20 h. Se siembra con el inicializador de `anilist`
(discover) y corre en el grupo hot. Los ids nuevos llegan a `anilistMedia` en
el siguiente `--discover` (su inicializador corre en cada discover). Primera
carga: ~16k manga = ~320 requests, unos 13 min de cuota con una IP.
`bun run db:seed-policy` añade su fila en `task_policy` (sin ella rige la del
código).

### Pase profundo de AniList por lotes (`anilistMedia`)

`anilistMedia` hidrata **25 medios por request** (`fetchBatchSize: 25` en
`src/config/sources.ts`) con
`Page(perPage: N) { media(id_in: $ids, type: $type) { … } }`, la misma selección
que el camino de un medio y la página 1 de reparto y staff. El dispatcher agrupa
hasta 25 tareas reclamadas del mismo `taskType` **y el mismo tipo de medio**
(ANIME o MANGA), paga **un** cupo del gate por grupo y luego cada tarea sigue su
camino de siempre (lease, reintentos y `dead_letter`, `skipped`, refresco por
política, processor y guardado). Cada medio vuelve a su tarea por su id de
AniList.

Medido contra AniList (2026-11-23), por qué `Page` y no alias
(`m0: Media(id:) …`):

- 10 alias se rechazan: HTTP 400 "Max query complexity should be 500 but got
  590". `Page` con N = 8, 16 y 25 pasa sin error de complejidad.
- Cada alias cuenta contra el límite de 30 req/min (`x-ratelimit-remaining`
  baja 8 con 8 alias): no ahorran cuota. Un `Page` cuenta **1**.
- Un id inexistente en alias da HTTP 404 con todos los alias en `null`; en
  `Page` ese id solo falta de `media` y el resto llega.
- Dentro de `Page` el reparto y el staff anidados vuelven **topados a 25** por
  medio (no 50).

Reglas:

- Id ausente de `media` → `skipped` (`anilist:not_found`), solo esa tarea (en
  el camino de un medio, un id borrado daba 404 y dead_letter; ahora se re-arma
  como cualquier `skipped`).
- Error GraphQL con ruta `Page.media.<i>`: solo ese medio. Error sin datos o sin
  ruta, o HTTP 5xx/429: falla el grupo y cada tarea pasa por su `onError` (un
  429 cuenta **un** fallo para el circuit breaker: es un request).
- HTTP 404/400 del `Page` entero no dice qué medio lo causó: cada tarea vuelve
  al camino de un medio (con su cupo en el gate) en vez de ir a dead_letter.
- Medio con 25 o más personajes o staff (o `hasNextPage`): se re-pide entero
  por el camino de un medio (50 por página desde la 1, más la página vacía que
  corta), cada request por el gate. Así sus filas son exactamente las de ese
  camino, sin saltos ni duplicados.

Rendimiento esperado: el gate de `anilistMedia` es 22 req/min por IP, así que
~22 × 25 ≈ **550 medios/min por IP** (antes ~22), menos los re-pedidos de los
medios con reparto o staff de 25 o más (este techo es un cálculo, no una
medición en producción). `--budget` sigue contando **tareas**
(medios procesados), no requests: un lote de 25 cuenta 25. Las fuentes sin
`fetchBatchSize` no cambian (una tarea por request).

### Seed de una DB ya ingerida

```bash
bun run db:ingest-schema        # crea ingest.* (idempotente)
bun run db:seed-policy          # política en la DB (no pisa ediciones)
bun run db:seed-task-history    # reconstruye tareas jikanRelations ya hechas
bun run db:seed-producer-pages  # páginas de /producers (logos + about/established)
bun run incremental:normalize   # refresh_after + prioridad según la política
```

`seed-task-history` marca `completed` los anime que **ya tienen datos** (géneros,
reparto, staff) y deja `pending` solo los huecos reales: sin él, el primer
discovery crearía 91k tareas y volvería a bajar todo el catálogo.

Para una DB de destino con esquema parcial (tablas nuevas o columnas añadidas),
la promoción se puede acotar:

```bash
bun run promote --only=manga,manga_staff,music_stream   # diff-upsert de un subconjunto
```

Si el origen es más viejo que el destino (p. ej. una carga en Modo A sobre un
clon de hace días), `--insert-only` inserta solo las filas que faltan y nunca
actualiza las existentes (funciona con cualquier clave, tenga o no columna `id`,
y una fila que el destino reciba en paralelo se omite en vez de chocar):

```bash
bun run promote --only=anime,anime_character,character --insert-only --dry-run
```

El copy inicial de la cola entre dos Postgres es un `pg_dump --data-only -t
ingest.task -t ingest.task_policy` + `psql` (incluye el `setval` de la
secuencia): conserva los ~594k estados de tarea y evita re-ingestar.


### Reparto de manga (MAL)

`malMangaCharacters` (`manga_mal_characters_hydration`) trae el reparto de cada
manga desde `/manga/{id}/_/characters` (ids reales de MAL; solo inserta, no toca
los vínculos de AniList). Va en el grupo slow (150/6 h); refresco cada 180 d.
Carga inicial one-off (~20 h a 1 req/s con una IP; con proxies y
`SCRAPER_MODE=backfill`, la cuota se reparte por IP de salida):

```bash
bun run malMangaCharacters:seed-tasks
bun run db:seed-policy
bun src/scripts/incremental.ts --drain --sources=malMangaCharacters --budget=80000 --deadline=86400
```

Con un pool de proxies grande, `MAL_MANGA_CHARACTERS_MAX_WORKERS=90` y
`--max-in-flight=90` (con `SCRAPER_MODE=backfill`) suben las tareas en vuelo; la
cuota sigue siendo 1 req/s por IP. Medido 2026-11-23 con 100 proxies: ~1.500
mangas/min, 70k en ~45 min.

Durante la carga, pausá el cron `incremental:slow`: el límite de 1 req/s es por
proceso, y otro proceso que consulte `myanimelist.net` desde la misma IP lo
duplicaría. Si una persona ya existe como personaje solo de AniList en ese
manga, la carga agrega también al personaje de MAL (no se busca por nombre):
antes de promover, unificá esos duplicados en la base local.

## Noticias (`news`)

Lee feeds, guarda por item el enlace, el titular, la fecha, el tipo de historia
y hechos sueltos (`news_signal.facts`: el hecho del titular en `events`,
`eventWork`, `eventSeason`, `eventPart`, `eventRelation`, `eventMedium`,
`eventName`, `announcedBy`, y las fechas en `dated`
como `rol|valor|sujeto`, solo de frases que dicen qué fechan; sin año queda
`--04`; también `songs` como `artista|canción|tipo` y `eventAliases`. Una fecha de estreno exige que el verbo sea del anime en la
misma cláusula; una entrega o un proyecto no es una temporada), agrupa los del mismo hecho
(`news_story`) y enlaza el catálogo (`news_story_entity`). Nunca guarda el texto
de una fuente y no escribe artículos. Las tablas son de la app (migración
`news_*`); `drizzle/` solo las repite para la base local y la de CI. Orden de
despliegue: **primero la migración de la app, después el scraper**. Sin la
tabla `news_signal` la fuente no siembra ni falla tareas; `NEWS=off` la apaga
entera.

**Novedad de cada hecho.** `labelled: true` marca los hechos leídos así: bajo su
clave (`cast`, `staff`, `studio`, `songs`, `streaming`, `dated`, `trailerUrl`)
queda solo lo que el artículo anuncia; lo ya sabido va a `background` y lo que no
está claro a `unknown`, como `tipo|valor`. Lo deciden la frase o la línea que
introduce la lista (`novelty.ts`) y el titular (`label.ts`), nunca un modelo. Al
releer una noticia vale entera la última página leída: no se mezclan etiquetas.
`tests/newsClaims.json` es el conjunto etiquetado, con frases inventadas.

Corre en `incremental:hot` (cada feed, cada 2 h); `bun run dev news` hace una
pasada suelta.

| Feed | Interruptor | Por defecto |
|------|-------------|-------------|
| Anime News Network | `NEWS_FEED_ANN` | on |
| MyAnimeList | `NEWS_FEED_MAL` | on |
| Anime Corner | `NEWS_FEED_ANIMECORNER` | on |
| Anime Hunch | `NEWS_FEED_ANIMEHUNCH` | off (rechaza al lector: 415 o página de desafío) |
| Anmo Sugoi | `NEWS_FEED_ANMOSUGOI` | on |
| Anime UK News | `NEWS_FEED_ANIMEUK` | off (`ai-train=no`) |
| Ramen Para Dos | `NEWS_FEED_RAMENPARADOS` | off (`ai-train=no`) |

Cada variable acepta `on` u `off`. Como lector: User-Agent `AnimeNewsReader`,
sin proxies, `ETag`/`Last-Modified`, robots.txt (cacheado 24 h en la tarea) y
`Retry-After`; ante un bloqueo o challenge la tarea queda `skipped`, y con un
`Crawl-delay` de más de 30 s la fuente se salta.

**Página del artículo** (`NEWS_PAGES=off` la apaga): solo para historias nuevas,
de a una cada 3 s, máximo 1,5 MB, sin redirigir a otro host ni ir a una
dirección privada. Se sacan hechos con las mismas reglas y el texto se descarta.
Un bloqueo o challenge deja la fuente en su feed.

| Fuente | Página | Qué lo decide |
|--------|--------|---------------|
| Anime News Network | sí | robots sin `Disallow` en `/news/`, `Crawl-delay: 2` |
| Anime Corner | sí | robots solo niega `/wp/wp-admin/`; sin términos publicados |
| Anmo Sugoi | sí | robots solo niega búsquedas; solo política de privacidad |
| MyAnimeList | no | Términos 4(E) prohíben bots en sus páginas |

Una hora 24:00–29:59 cuenta como la madrugada del día siguiente.

Sin página de MAL no hay ids de catálogo: sus noticias enlazan por título.

## Character facts from `about`

`bun run enrich:about-facts [--dry] [--limit N] [--allow-remote]` reads the
labelled lines of `character.about` (`Age:`, `Height:`, `Weight:`,
`Blood type:`) and fills only empty columns. No network. Several different,
approximate, qualified or spoiler-only values are skipped and counted, and so is a
height of 100 to 250 whole metres (`160m` is most likely 160 cm).
`date_of_birth` is never written.

It also fills `character.birthday` (`YYYY-MM-DD`, `YYYY-MM`, `YYYY` or
`--MM-DD`). `--years FILE` reads a `mal_id,year,...` CSV of saved birth years
and joins them with the day of the biography. Ambiguous (`04/05`), impossible
or contradictory dates are skipped and counted.

## Artist, staff and studio facts from Wikidata

`bun run enrich:wikidata-facts --only artist,staff,producer [--dry]` also
fills artist kind, country, birthday and formation date, staff birthplace,
blood type and height, studio website and country, and their
`*_external_link` rows. Exact ids only, empty columns only, resumable. No
images. Producer ids shared with a magazine are left alone, and a profile URL
that several people claim is not stored. Needs the app's migration `0053`;
`--dry` works without it.

## Song metadata from Apple

`bun run enrich:music-store [--dry] [--limit N] [--skip ID,ID]
[--allow-remote]` fills the
empty `album`, `duration` and `release_date` of songs that have an Apple id,
asking the store of the song's own link (without one: `jp`, then `us`). It
stays under 20 requests a minute and accepts only the requested track id.
Songs Apple does not return are dated under `.cache/music-store/` and skipped
for 180 days; they are not marked as `source='store'`. The matches of each run
are written there for review; `--skip` leaves
out song ids whose Apple link points to another track.

## Enriquecimiento programado (`enrich:refresh`)

Un comando que completa lo que les falta a las entidades nuevas o incompletas:
biografías, hechos de Wikidata, hechos de entidades, datos de canciones (Apple)
imágenes de artistas, estudios y revistas, y la foto de perfil de X de los
autores sin imagen.

```bash
bun dist/src/scripts/enrichRefresh.js --dry --allow-remote   # solo cuenta
bun dist/src/scripts/enrichRefresh.js --allow-remote         # schedule de Dokploy
```

| Opción | Efecto |
|---|---|
| `--dry` | Cuenta lo pendiente; no llama a proveedores ni escribe |
| `--allow-remote` | Obligatorio si la base no es local |
| `--deadline S` | No empieza lotes ni reintentos pasado ese tiempo (por defecto 14400) |
| `--limit N` | Máximo de ids por paso, para la primera corrida |
| `--only a,b` | Solo esos pasos |
| `--rate N` | Autores: peticiones por segundo (2; máximo 8). Un 429 vuelve a 2 |
| `--daily-cap N` | Autores: peticiones a FxEmbed por día (3000) |
| `--drain` | Autores: pasadas sobre todo lo pendiente hasta que una halle menos del 2% |
| `--passes N` | Autores: como mucho N pasadas sobre todo lo pendiente |
| `--min-yield P` | Autores: otra pasada solo si la anterior halló más del P% |
| `--gap M` | Autores: minutos entre dos peticiones del mismo usuario (5) |

- Solo rellena huecos. Correcciones, fusiones de artistas y borrados siguen
  siendo manuales (`correct:entity-facts`, `artists:merge`).
- No enlaza artista con persona (`artist.mal_id`). Lo que pide ser único
  (perfiles, compañía de un estudio) se juzga contra todo el catálogo.
- La memoria está en `ingest.task` (`source = 'enrichRefresh'`, un paso por
  `task_type`): primero lo nunca intentado, después lo más antiguo pasado el
  intervalo. Una fila de `ingest.task_policy` cambia el intervalo de un paso.
- Un paso que falla no frena al resto; sale con código 1 y vuelve a intentar.
- Dos corridas del mismo paso a la vez no: la segunda lo dice y sale con
  código 3 sin hacer nada. Los dos pasos de autores comparten un candado.
  Con `--only` y pasos distintos sí pueden ir juntas.
- Logos de revistas: solo los revisados a ojo (`reviewed.ts`).
- Studios usa `TMDB_API_KEY`.
- Autores (`images:authors`): foto del perfil de X que ya está enlazado, por la
  API de FxEmbed (nunca x.com), con `source = 'x'` y por detrás de cualquier
  otra fuente. No guarda de qué enlace salió (haría falta una migración).
  FxEmbed responde 404 a menudo en la primera petición: en la misma corrida se
  reintenta hasta dos veces, con 5 minutos entre peticiones del mismo usuario;
  lo que siga faltando vuelve a los 3 días y después cada 30. Máximo 3000
  peticiones al día (reintentos incluidos, también tras un 429 o 503), 2 por
  segundo. Un 429 se espera lo que diga `Retry-After` (mínimo 10 minutos) y
  sigue a la mitad de velocidad; un 403, o un segundo rechazo, detiene el paso.
  Cada rechazo queda en el log con su estado.
- `manga:volumes`: tomo de cada capítulo según las listas de Wikipedia, cada 30
  días por obra. Usa `proxies.json` si existe; con una sola IP Wikipedia
  responde 429. Ver `docs/MANGA-CHAPTER-METADATA.md`.
- `images:authors:check`: retira o reemplaza una foto solo si su URL da 404/410
  en dos días distintos (al menos 20 horas), y para retirar además el perfil debe responder sin
  foto, o no existir en dos días distintos. El valor anterior queda en
  `ingest.task.payload`.

## Despliegue (Dokploy)

- `Dockerfile`: Bun 1.4.2, build (`tsc` + `tsc-alias`) y runtime de producción.
  El contenedor corre `src/server.ts` (health/stats) y los schedules de Dokploy
  lanzan el incremental por `docker exec`.
- `GET /health` → 503 si la DB no responde o no hay corrida en 8 h.
  `GET /stats` → cola por fuente/tipo/estado, vencidas, hot set y últimas
  corridas (protegido con `STATUS_TOKEN` si se define).
- Schedules (zona UTC): `*/15 * * * *` hot, `0 */6 * * *` slow,
  `30 */6 * * *` manga (`bun run incremental:manga`, hasta 5 h por corrida),
  `0 3 * * *` discovery y dos de relleno one-off que corren en paralelo (cada
  uno usa su host): `fill-api` (`0,30 * * * *`, `malPerson,malCharacters`) y
  `fill-web` (`1,31 * * * *`, `malPeople,malMangaPage`). Cuando el `pending` de
  esas fuentes llegue a 0 se desactivan sin tocar nada más.
- El scraper escribe **directo en la Postgres de anidev** (`DATABASE_URL`). El
  esquema `ingest.*` lo crea el contenedor al arrancar; el catálogo (DDL de
  anidev) no se toca.

