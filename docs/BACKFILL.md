# BACKFILL — corrida inicial del catálogo (Modo A, una vez)

> Cómo llenar el catálogo completo con este repo y promocionarlo, sin quemar
> los proxies y pudiendo cortar/reanudar en cualquier momento. Estrategia de
> fondo: `docs/fill-and-refresh-strategy.md`. Branch de trabajo:
> `fix/fetcher-resilience` (todo lo de este runbook vive ahí).

## 0. Estado: listo para el backfill

| Requisito | Estado |
|---|---|
| Cola `ingest.*` (claim/lease/reaper/dead-letter/refresh/`skipped`) | ✅ 10 tests integración |
| Dispatcher 1 IP por tarea, `maxInFlight` 30 en backfill, cuota por (host, IP) | ✅ testeado |
| Fuentes (7): jikan, jikanRelations, animeMapping, animeEpisodes, tvdbSeriesArtworks, animeThemes, anilist | ✅ inicializador + servicio + processor + repo + contrato |
| AniList primaria de banners (`source`/`priority`, AniList 10 primero) + orden por `priority` en la app | ✅ verificado en vivo (8/8) + 146 tests en anidev |
| Vocabulario `media_type` normalizado al enum de la app | ✅ verificado en vivo |
| `task_policy` sembrada por script (`bun run db:seed-policy`) | ✅ |
| Re-arme de vencidos al arrancar (`rearmDueTasks`) | ✅ |
| Promoción diff-upsert FK-safe + `--dry-run` + rollback (nulls del origen jamás pisan valores del destino) | ✅ 5 tests herméticos |
| Espejo de DDL al día (`bun run schema:check`) | ✅ 19 fuentes |
| Seed offline del catálogo: 30.561 animes + 216.728 sinónimos + 18.858 `anilist_id` + 19.700 `kitsu_id` (cuota 0) | ✅ verificado en local |
| AniList extendido: banner + poster + tráiler/origen/fechas en 1 request; 30.553 tareas pre-sembradas | ✅ humo en vivo OK |
| CI: typecheck + build + unit + integración (Postgres real) + drift | ✅ |
| Gates locales | ✅ 120+ unit, 15 integración |

## 1. Pre-requisitos

- Postgres local con `scraper_local` migrada: `bun run db:migrate`.
- `.env` desde `.env.example`: `DATABASE_URL`, `TVDB_API_KEY`,
  `PROXY_USER`/`PROXY_PASS` si tus proxies exigen auth.
- `proxies.json` activo (100 ProxyScrape verificados 100/100, gitignored).
- **Correr desde tu red, no desde el sandbox**: Jikan no es alcanzable desde
  el sandbox (`TCP timeout` a `135.181.39.91:443`). Todo lo demás sí se
  verificó desde ahí.

## 2. Pre-check de red (obligatorio, ~3 requests, cuota despreciable)

```bash
# 1. Al menos 1 proxy llega a Jikan con JSON real
bun run proxies:probe --check-url https://api.jikan.moe/v4/anime/1 --stage1-only
# 2. Jikan directo también vale como control (si tu IP no está rate-limitada)
curl -s https://api.jikan.moe/v4/anime/1 | head -c 200
```

Si el probe falla en masa: no arranques el backfill (quemarías intentos).
Revisa `PROXY_USER`/`PROXY_PASS` (los ProxyScrape responden `407` sin auth).

## 3. Proxies y concurrencia (trial: 10 conexiones, 10 GB, 7 días)

- El código soporta **30 tareas en vuelo** (`SCRAPER_MODE=backfill`), pero el
  **trial solo permite 10 concurrentes**: corre el one-shot con tope 10.

```bash
export SCRAPER_MODE=backfill
export SCRAPER_MAX_WORKERS=10   # trial; 30 cuando el pool no tenga tope
```

- **Solo coste 0**: el one-shot se hace con el trial o con IP directa y
  rate-limit honesto. Las listas libres están descartadas con medición
  (4/150 pasan, 2.7%, varias con `self signed certificate`). No se recomienda
  nada de pago en este runbook.
- TVDB va **sin proxy y 1 en vuelo** (cuota por API key, `SINGLE_IP_SOURCES`):
  no consume trial.
- Presupuesto orientativo (JSON de KBs, muy por debajo de 10 GB): listing de
  Jikan (miles de páginas) → `details/characters/staff` (3×N) → mapping (N
  búsquedas Kitsu) → episodios (N×páginas, la cola larga) → TVDB (solo los que
  tengan `tvdbId`) → AniList (N) → AnimeThemes (~7.7k). La primera oleada manda:
  mira salud de proxies (`📡 Proxies — healthy/cooldown/dead`) y GB del trial
  antes de seguir. Todo es **reanudable** (leases + reaper): cortar no pierde nada.

## 4. Siembra de política (una vez, solo DB, sin red)

```bash
bun run db:seed-policy
```

## 5. Oleadas (orden FK-safe; cada comando = sembrar faltantes + drenar)

```bash
# Oleada 0 — seed offline (ya corrida en local, cuota 0, idempotente):
# 30.561 animes + sinónimos + anilist_id/kitsu_id desde anime-offline-database
DUMP_FILE=/tmp/opencode/offline.jsonl bun run db:seed-dump
# Descarga del dump (una vez, 6 MB):
#   curl -sL -o /tmp/opencode/offline.jsonl.zst https://github.com/manami-project/anime-offline-database/releases/download/2026-27/anime-offline-database.jsonl.zst
#   zstd -d -c /tmp/opencode/offline.jsonl.zst > /tmp/opencode/offline.jsonl
# (la URL `weekly` está muerta: usar el tag de la release)

# Oleada 1 — padres
# ⚠️ jikan/jikanRelations NECESITAN Jikan (caído desde 2026-10-15): bloqueados
# hasta que `proxies:probe --check-url https://api.jikan.moe/v4/anime/1` dé ≥1.
# Sin Jikan el orden que sí corre:
SCRAPER_MODE=backfill SCRAPER_MAX_WORKERS=10 bun run dev animeThemes  # independiente
SCRAPER_MODE=backfill SCRAPER_MAX_WORKERS=10 bun run dev anilist      # 30.553 tareas ya sembradas; banner+poster+tráiler/origen/fechas en 1 req
# Cuando Jikan vuelva:
SCRAPER_MODE=backfill SCRAPER_MAX_WORKERS=10 bun run dev jikan
SCRAPER_MODE=backfill SCRAPER_MAX_WORKERS=10 bun run dev jikanRelations
SCRAPER_MODE=backfill SCRAPER_MAX_WORKERS=10 bun run dev animeMapping  # Kitsu por título; confirma kitsu_id y resuelve tvdb_id

# Oleada 2 — derivadas (necesitan lo de la oleada 1)
#  episodios: necesita kitsuId del mapping · tvdb: necesita tvdbId + type · anilist: necesita mal_id
SCRAPER_MODE=backfill SCRAPER_MAX_WORKERS=10 bun run dev animeEpisodes
SCRAPER_MODE=backfill SCRAPER_MAX_WORKERS=10 bun run dev tvdbSeriesArtworks
# anilist ya drena en oleada 1 (solo necesita mal_id del seed offline)
```

### Marcadores de episodios desde MAL (`fillEpisodesFromMal`)

```bash
bun run episodes:fill-from-mal                                  # todos los animes con lista incompleta
bun run episodes:fill-from-mal --mal-id 1,5,20                  # solo esos ids MAL
bun run episodes:fill-from-mal --from-table backfill.my_ids     # solo los `anime_id` de esa tabla
```

Sin filtro conserva el comportamiento global. Con `--mal-id` y/o `--from-table`
(se combinan con AND) tanto los marcadores `Episode N` como la normalización de
títulos vacíos/`Episode %` se limitan a esos animes; los demás no se reescriben.
Un valor inválido aborta con el texto de uso.

## 5b. Qué sale sin Jikan y qué queda bloqueado de verdad

- **Fluye sin Jikan**: seed offline → AniList **en bulk** (1 request = 50 anime, ~500 en total) → mapping Kitsu/TVDB (1 request/anime vía `kitsu_id` del dump) → episodios → **MAL API oficial en bulk** (1 request = 500 anime, ~60 en total) → artworks TVDB → themes/música.
- **Bulk descubierto midiendo**: los dos endpoints de listado devuelven los mismos campos que el detalle:
  - AniList `Page(perYear, perPage:50)` → banner, poster, sinopsis, tráiler, source, aired, broadcast, relations.
  - MAL `/anime/ranking?limit=500` → stats (mean/rank/popularity/members), géneros (ids MAL), studios (ids MAL), broadcast, duración, sinopsis.
  Eso convierte backfills de ~30.000 requests en ~600, y evita el límite por IP de MAL (que en detalle se saturaba y colgaba lotes).
- **Rutas**: fuentes con cuota **por IP** (Kitsu, AniList, AnimeThemes, MAL) van por proxy, cada una con su **shard de 10 IPs** y presupuesto propio; fuentes con cuota **por API key** (TVDB) van directas. FilterByExistingFk sostiene las FK.
- **Bloqueado de verdad hasta Jikan**: personajes/staff/VAs (+ su media), junctions de licenciadores (solo studios viene de MAL) y sinopsis de lo sin ficha ni en AniList ni en MAL.
- `relatedAnime` del dump no trae tipos → relations salen de AniList (tipadas).


### Fuentes de MAL (sin Jikan)
| Fuente | Qué aporta | Coste |
|---|---|---|
| `mal` | API v2: stats, studios (rol), taxonomía con ids MAL, broadcast, duración, sinopsis, aired, **poster** | bulk: `/anime/ranking` = 500/request |
| `malHtml` | Ficha HTML: personajes, seiyuus y staff con retratos | ~40 KB gzip/ficha |
| `malPeople` | Ficha de persona: retrato de cada staff que la ficha del anime no lista (solo los que faltan) | 1 ficha/persona |

**Clasificación de taxonomía**: la API v2 colapsa géneros+temas+demográficas en `genres`. El mapa autoritativo se lee de la barra lateral (`Genres:`/`Theme:`/`Demographic:`) con `bun run taxonomy:build` y se guarda en `shared/malTaxonomy.ts`; `bun run taxonomy:reclassify` corrige lo ya guardado sin refetch.


### Música: metadatos de MAL + archivos de AnimeThemes
| Capa | Fuente | Qué aporta | Cobertura |
|---|---|---|---|
| Índice | `malHtml` (la ficha HTML que ya se descarga) | OP/ED: nº de tema, título, artista, rango de episodios y enlaces/ids de Spotify/Apple/Amazon | todo el catálogo |
| Metadatos | `animeThemes` | nº de versión, vídeos por resolución | 5.013 anime |
| Archivos | `animeThemes` (`v.`/`a.animethemes.moe`) | **webm y ogg completos**, reproducibles por el proxy de `/media/music/{id}/{video\|audio}` | los que AnimeThemes tiene |

**Reglas**
- **MAL manda en el índice, AnimeThemes en el archivo.** Si el anime ya tiene la canción (mismo tipo y título normalizado), los metadatos de MAL se **anexan** a esa fila y se conserva su vídeo/audio; si no, se crea la fila con id reservado de MAL y queda **sin media** (hueco a cubrir con otra fuente).
- Normalización de títulos (`shared/malMusicIds.ts`): sin grupos entre paréntesis (el título japonés de MAL), sin espacios ni puntuación y en minúsculas. Sin esto, `Nagare Boshi ~Shooting Star~ (流れ星〜…)` (MAL) y `Nagareboshi ~Shooting Star~` (AnimeThemes) se contaban como canciones distintas y se duplicaban.
- Tramos de ids reservados (`MAL_MUSIC_ID_BASE` 1e9, `MAL_VERSION_ID_BASE` 1.1e9, `MAL_SONG_ID_BASE` 1.2e9): `music.id`, `music_version.version_id` y `music_resolution.song_id` son enteros y las fuentes los usan con espacios distintos; sin separarlos, una canción de MAL pisaría una fila de AnimeThemes.
- **Reproducción**: la app proxya bytes (`/media/music/{id}/video|audio`) con allowlist de MIME y `Range`; solo puede servir **archivos directos**. Las URLs de animeThemes son `https://v.animethemes.moe/{video.webm}` y `https://a.animethemes.moe/{audio.ogg}` (antes apuntaban a `animethemes.moe/{audio,video}/…` y el audio daba **404 en todas las filas**).
- `music_stream` guarda los enlaces de tienda por canción (provider, url, external_id, country): es la llave para localizar el audio completo cuando haya otra fuente.


### Banners y miniaturas de episodio: TVDB y TMDB
| Fuente | Qué da | Requiere |
|---|---|---|
| **TVDB** (arteworks) | banner, clearlogo, clearart, icon, background, poster de la serie | `TVDB_API_KEY` (la tenemos) |
| **TVDB** (episodios) | **miniatura de cada episodio** (`/banners/episodes/...`) | mapeo **por fecha de emisión** (TVDB reinicia la numeración en cada bloque de "aired order") |
| **TMDB** | **backdrop** (el banner más completo) y **stills** por episodio con `episode_number` (numeración estándar = la de MAL) | `TMDB_API_KEY` (gratis, [registro](https://www.themoviedb.org/settings/api)) |

- El mapeo **MAL → TMDB** sale **gratis** de los `remote_ids` de TVDB (tipo 12,
  "TheMovieDB.com"): `bun run tmdb:seed-ids` (la parte de TVDB no necesita la
  key de TMDB). Para el resto del catálogo, la búsqueda de TMDB por título
  (**verificada**: título normalizado idéntico y año ±1) necesita la key.
- Sin `TMDB_API_KEY` la fuente `tmdb` **no se siembra** (queda documentada pero
  inactiva) y los scripts lo dicen por log.
- Prioridad de media: `MEDIA_SOURCE_PRIORITY` deja AniList (10) como banner
  principal y TVDB/TMDB como variantes de respaldo.


### Banners y miniaturas: TVDB, TMDB y el cruce de ids
| Herramienta | Qué hace |
|---|---|
| `bun run tvdb:seed-ids` | Busca la serie en TVDB por título+año+tipo y guarda el id (nombre o alias **igual** a `title`/`title_english`/`title_japanese`, mismo tipo y año conocido a ±1; varios ids válidos se descartan) |
| `bun run tvdb:fix-duplicates` | Un id de TVDB compartido por varios animes es un falso positivo del buscador: se conserva solo en el anime cuyo título coincide con el nombre (o alias) de la serie, y se borra la media de la serie equivocada |
| `bun run tmdb:seed-ids` | Mapea MAL → TMDB: primero con los `remote_ids` de TVDB (ficha `/movies` para películas y `/series` para el resto, sin key) y después con la búsqueda de TMDB (verificada por nombre traducido **y** original, año ±1 y tipo) |
| `bun run anilist:seed-ids` | Amplía el enlace a AniList: el bulk por año solo cruzaba por `idMal`; ahora se empareja por **año + título normalizado** (los cortos sin `idMal` en AniList quedan enlazados) |
| `bun run artists:match-staff` | Relaciona los artistas de música con su persona de MAL por nombre normalizado (los homónimos se descartan) |
| `bun run artists:merge-duplicates` | Fusiona los artistas que solo difieren en mayúsculas |

**Compuerta de identidad** (`src/libs/artworkGate`)
- TVDB y TMDB numeran series y películas por separado. Antes de guardar arte,
  títulos, fechas o stills (tareas `tvdbSeriesArtworks`, `tvdbEpisodes`, `tmdb`
  y los scripts `images/tvdbArtworks.ts` e `images/tmdbArt.ts`) se lee el título
  dueño del id: primero en el tipo que implica el anime, y en el otro solo vale
  si la misma comprobación lo confirma.
- Se acepta si es el anime o la serie de su franquicia. Si no, no se guarda, se
  registra `artwork rejected: {...}` y la tarea queda `skipped` con
  `identity:<provider>:<kind>:<id>:<motivo>`.
- Cuesta una consulta extra al proveedor por título.
- Las imágenes de ani.zip aún no pasan por la compuerta.

**Fuentes y su estado**
- **TVDB** (`TVDB_API_KEY`): artworks de serie (banner, clearlogo, clearart, icon,
  background) y **miniatura de cada episodio** (`/banners/episodes/...`). El
  mapeo a nuestra numeración se hace **por fecha de emisión**: TVDB reinicia la
  numeración en cada bloque de "aired order", así que su `number` no es el de MAL.
- **TMDB** (`TMDB_API_KEY`): **backdrop** (el banner más completo) y **stills**
  de cada episodio (`/season/{n}/episode/{m}/images`, 1 request por capítulo).
  Además da el **título y la fecha** de cada episodio, que rellenan los que
  Kitsu dejó como "Episode NN". Va **directo** (sin proxies: no llegan a
  `api.themoviedb.org`) y con la cuota de la key (`KEY_SCOPED_HOSTS`).
- **AniList**: banners, relaciones y etiquetas; su límite es 30 req/min por IP.

### Notas de operación (lo que costó sangre)
- **El trial no corta a 10 conexiones**: medido 30→100% ok, 60→92%, 100→86-95%. Pero **varias instancias del backfill a la vez sí lo tumban** (cada una abre su propio cupo): correr siempre **una** instancia.
- Correr bajo **systemd user** (`anime-backfill.service`), no en el shell del agente: el shell mata los procesos hijos al terminar y los leases quedan vivos.
- `lease expirado` en `dead_letter` = reinicio/reaper, no fallo real: re-encolar con `status='pending', attempts=0`.
- Timeout de un fetch **debe ser corto** (8s): con 30s y reintentos, una fuente throttled deja miles de filas con lease vivo y todas las fuentes muestran `Processed: 0`.
- **Índices únicos de media**: al convivir variantes, la unicidad natural es `(entidad, media_type, src)`. Si se quita sin reemplazo, `ON CONFLICT DO NOTHING` pasa a ser un error (y los inserts idempotentes se pierden).
- **Bulks que traen más anime del que tenemos**: AniList y el ranking de MAL devuelven entradas que no están en el seed; sus junctions rompen la FK de `anime_*` y **tumban el lote entero** (así se perdieron los géneros de ~22k animes, One Piece incluido). Los dos repos filtran contra `anime` antes de escribir.
- **Caché de la app**: el endpoint de detalle cachea en Redis (`anime:details:{id}`, `anime:full:{id}`); tras promover hay que invalidar esas claves o la API sigue sirviendo `genres: []`.
- **Secuencias tras promover**: copiar filas con `id` explícito deja la secuencia atrás (`anime_media`: max 48762 vs secuencia 73) y **todo insert nuevo choca con el PK**; con `ON CONFLICT DO NOTHING` se descarta en silencio. `promote` ahora ejecuta `setval` en las 15 tablas serial al terminar.

- Re-correr el mismo comando es seguro (idempotente: solo crea lo que falta y
  drena lo `pending`; al arrancar re-arma leases vencidos, `skipped` y
  vencidos por política).
- `dead_letter` con `not_found` = la fuente no tiene ese id (hueco real, no
  reintentable). `dead_letter` con `rate_limit/blocked` = revisar proxies.
- Las 4 `dead_letter` de TVDB del humo (`series/5720` y cía) son del seed de
  prueba (filas sin `type` real): en el backfill el `type` viene de Jikan y se
  siembran bien.

## 6. Salud de la cola (sin correr nada)

```sql
-- Estado por fuente y tipo
SELECT source, task_type, status, count(*)
FROM ingest.task GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;
-- `pending` ≈ 0 por tipo (salvo lo vencido por política) = oleada drenada.
-- dead_letter: distinguir not_found (ok) de rate_limit/blocked (proxies).

-- Banner default de un anime (lo que ve la app: primero por prioridad)
SELECT source, priority, left(src, 60)
FROM anime_media WHERE anime_id = 1 AND media_type = 'banner'
ORDER BY priority, id LIMIT 3;
-- Esperado: anilist/10 primero, tvdb/30 después.
```

## 7. Promoción a la DB de la app (local)

```bash
PROMOTE_TO_URL=postgres://anidev:anidev@127.0.0.1:5432/anidev bun run promote --dry-run
# revisa el reporte (inserts por tabla, 0 errores FK), luego sin --dry-run
PROMOTE_TO_URL=postgres://anidev:anidev@127.0.0.1:5432/anidev bun run promote
```

## 8. Después del backfill (no bloquea el one-shot)

- **P1 cobertura** (studios/licensors/broadcast/trailer/stats + `anilist_id`):
  necesita el DDL `catalog-coverage-fields` en anidev (dueño) + release; luego
  es **un task_type nuevo barrido una vez** (`30k ÷ 3 req/s ≈ 2.8 h`), no un
  refill. El mapper ya recibe esos campos del `/full` y los descarta porque
  las columnas no existen.
- **P2 descubrimiento Modo B** (seasons/schedules/delta + refresh airing-aware
  + Dokploy Schedules): incremental, post-backfill.
- **Prod**: aplicar en anidev el DDL `ingest.*` y la migración `0003`
  (`source`/`priority` en media). En local ya están.
- **Embeddings D.3** (`pgvector` en `anime`): sin dueño todavía; change propio
  pendiente en anidev.

## 9. Missing-field backfill (rellenar huecos del catálogo por la cola)

Mecanismo reutilizable sobre `ingest.task`: dado un preset (`--target`) con un
predicado SQL sobre el catálogo, encola **solo** las filas a las que les falta
el campo, en orden de relevancia, sin recorrer el catálogo completo.

```bash
bun run backfill:missing -- --list                       # presets disponibles
bun run backfill:missing -- --target mal-details-missing --dry   # solo cuenta
bun run backfill:missing -- --target mal-details-missing --limit 500
bun run backfill:missing -- --target mal-details-refresh # refresco score/rating
bun run incremental                                       # drena la cola (como siempre)
```

- **Idempotente**: crea las tareas que faltan con `createManyTasks`
  (`ON CONFLICT (source, task_type, entity_id) DO NOTHING`, mismo shape que los
  initializers) y **re-arma** las existentes (`completed`/`failed`/`dead_letter`/
  `skipped`/`pending` → `pending`, `attempts = 0`, sin `skip_reason`). Nunca toca
  una tarea `in_progress` (lease vigente): la termina su worker. Una segunda
  corrida no crea filas nuevas.
- **Orden**: `ORDER BY` del preset (anime: `members DESC`); `--limit N` toma los N
  más relevantes. `scheduled_at` se escalona 1 ms por posición para que el claim
  (`priority DESC, scheduled_at`) respete ese orden.
- **`--dry`**: imprime `matched/created/rearmed` sin escribir (solo lee el catálogo).
- Apunta a `DATABASE_URL` (por defecto la DB local; en prod lo corre el mantenedor).
- Código: `src/libs/missingTasks/` (presets, SQL puro, args),
  `src/repositories/missingTasks.ts`, `src/scripts/initializeMissingTasks.ts`.

| Target | Qué encola | Tarea |
|---|---|---|
| `mal-details-missing` | anime sin estudio, sin score, sin rating, o en emisión sin día de emisión | `mal` / `anime_mal_details_hydration` (`mal_details_<id>`, prioridad 15) |
| `mal-details-refresh` | todos los anime (refresca score/rating desde MAL) | ídem |
| `staff-about-missing` | staff con `about` nulo/vacío, el del anime con más `members` primero (66.355 en local) | `malPeople` / `staff_image_hydration` (`staff_image_<id>`, prioridad 20): la misma ficha HTML `/people/{id}` que ya traía el retrato, ahora también guarda `about` |
| `character-about-missing` | personajes de MAL (`mal_id < 1e9`) con `about` nulo/vacío, más relevantes primero (139.298 en local) | `malCharacterPage` / `character_about_hydration` (`character_about_<id>`, prioridad 20): ficha HTML `/character/{id}` |

El processor de detalles MAL (`src/processors/mal.ts`) emite `score`, `rating`,
`broadcastDay`, estudios etc. solo cuando MAL los devuelve no nulos y el patch
(`src/repositories/mal.ts`, `patchFrom`) los escribe con `UPDATE ... SET`
(sin "solo rellenar nulos"): un refresh **sobrescribe** score/rating con el valor
de MAL y un null de MAL nunca borra el valor existente.

Añadir un target: una entrada en `MISSING_TARGETS`
(`src/libs/missingTasks/targets.ts`) con `fromSql`, `idSql`, `whereSql`,
`orderBySql` y la identidad de tarea (`entityId`/`payload` idénticos a los del
initializer existente de esa fuente).

### 9.1 `about` de staff y personajes (S4, S5, S7)

Fuentes verificadas en código (Jikan no se usa, L3):

- `malPerson` llama a `api.myanimelist.net/v2/people/{id}` con client id y lee
  `biography` (`src/services/malPerson.ts`); la API v2 no documenta ese endpoint
  y sirve solo staff, así que **no** es la vía. Las fichas HTML sí traen el texto.
- Staff: `div.people-informantion-more` ("More:") de `myanimelist.net/people/{id}`
  (la ficha pesa ~1 MB). Lo parsea `processMalPeople` y lo escribe
  `malPeopleRepository.saveMalPeople`.
- Personajes: texto suelto entre el `<h2 class="normal_header">` y el primer
  `<div>` de `myanimelist.net/character/{id}` (~65 KB). Fuente nueva
  `malCharacterPage`. Parsers en `src/libs/mal/aboutText.ts`.
- Escritura **solo-rellenar**: `UPDATE ... WHERE about IS NULL OR about = ''`;
  un `about` existente nunca se pisa y una ficha sin biografía no escribe.

Correr (cola sembrada con `backfill:missing`; una fuente a la vez, 1 req/s y
40/min **por IP**; el gate sigue siendo `host|proxy`):

```bash
bun run backfill:missing -- --target staff-about-missing
SCRAPER_MODE=backfill bun src/scripts/incremental.ts --drain --sources=malPeople --budget=70000 --deadline=86400
bun run backfill:missing -- --target character-about-missing
SCRAPER_MODE=backfill bun src/scripts/incremental.ts --drain --sources=malCharacterPage --budget=140000 --deadline=86400
```

Fan-out: en backfill `malPeople` y `malCharacterPage` van con 100 tareas en
vuelo y lotes de 2.000 (`MAL_PEOPLE_MAX_WORKERS`, `MAL_CHARACTER_PAGE_MAX_WORKERS`,
`MAL_PEOPLE_TASK_BATCH_SIZE`, `MAL_CHARACTER_PAGE_TASK_BATCH_SIZE`; con >100
proxies sanos súbelos a ~1,5× el pool; `SCRAPER_MAX_WORKERS` sigue siendo el
tope duro). Con N proxies sanos el rendimiento es ~40·N fichas/min:
staff 66.355 ≈ 28 h / N (N=50: ~33 min; N=100: ~17 min); personajes 139.298 ≈
58 h / N (N=50: ~70 min). Las cuotas de `malHtml`, `malPeople` y
`malCharacterPage` están unificadas en 40/min por IP.

**AniList (lote `id_in`) diferido**: el staff no tiene ningún `anilist_id` en el
catálogo (0 de 66.355) y no hay tabla de mapeo; los personajes con `anilist_id`
son 33.794 solo-AniList (su `about` ya salió de AniList al crearlos, así que
volver a pedirlo rinde casi nada) y un legado de MAL donde 28.942 de 71.519
tienen `anilist_id = mal_id`, un mapeo no confiable. Un lote AniList exigiría
además un guard de coincidencia por nombre antes de escribir. Se reconsidera si
se puebla un mapeo fiable id MAL ↔ id AniList.

## 10. Referencia de mappings MAL → Kitsu/TVDB (`ingest.anime_mapping_reference`)

El mapping por título guardaba el primer hit de `filter[text]` sin verificarlo
(miles de `kitsu_id`/`tvdb_id` ajenos). La fuente de verdad ahora es una tabla
de referencia keyed por MAL id, cargada **sin búsqueda de título** y sin
proxies (Kitsu no es MAL):

```bash
bun run mapping:load-reference -- --dry        # cuenta, no crea ni escribe
bun run mapping:load-reference                 # carga (upsert idempotente)
# opciones: --limit N (tope de MAL ids al cruce inverso), --skip-tvdb,
#           --file ruta.json (dump local), --refresh (re-descarga el dump)
```

Fuentes, en orden: (1) dump `anime-offline-database-minified.json` (manami,
cacheado en `.cache/`); (2) cruce inverso de Kitsu
(`/mappings?filter[externalSite]=myanimelist/anime&filter[externalId]=…`, 20 MAL
ids por request, ≤ 3 req/s) para los MAL ids propios sin kitsu en el dump;
(3) `tvdb_id` solo desde los mappings `thetvdb/series` de Kitsu del kitsu id
verificado. Imprime filas del dump / de la API / con kitsu / con tvdb / con
anilist.

**Regla de verificación** (`src/libs/mappingReference/resolve.ts`): el
mapping resuelve en orden referencia → `kitsu_id` del payload solo si sus
mappings de Kitsu apuntan al mismo MAL id → cruce inverso por MAL id → búsqueda
por título donde **cada hit se acepta solo si sus mappings de Kitsu vuelven al
mismo MAL id**. El fallback TVDB exige que el candidato declare ese MAL id en
sus `remote_ids`. Sin confirmación, `null`. `tvdb:seed-ids` solo rellena
huecos (`COALESCE`): nunca pisa un `tvdb_id` ya guardado con un match por título.

## Wikidata facts (staff, characters, anime companies)

Fills empty columns from Wikidata, matched by exact id only (staff
P4084/P11227, characters P4085/P11736, companies P11490):

| Table | Columns |
|---|---|
| `staff` | `gender`, `date_of_birth`, `birthday` |
| `character` | `gender`, `date_of_birth`, `blood_type`, `height` (cm) |
| `producer` | `established` (only ids present in `anime_producer`) |

```bash
bun run enrich:wikidata-facts --dry --limit 200   # report, writes nothing
bun run enrich:wikidata-facts                     # full run, resumable
```

| Option | Effect |
|---|---|
| `--dry` | Count what would be filled; no writes, no resume marks |
| `--limit N` | First N rows per kind by id (repeating it does not advance) |
| `--only staff,character,producer` | Restrict the kinds |
| `--fresh` | Ignore resume marks (writes stay fill-only); use it after restoring a database |
| `--gap-ms N` | Minimum pause between queries (default 1000) |
| `--allow-remote` | Required for a `DATABASE_URL` that is not on this machine |

- Values already stored are never overwritten (the `UPDATE` itself checks).
- A year or month never becomes a full date: `date_of_birth` needs day
  precision; `birthday` and `established` keep the precision they get.
- `date_of_birth` is written only when it agrees with the stored birthday
  (`staff.birthday`, or every birth line of `character.about`); an unreadable
  one also skips. Counted as `conflict`.
- A skipped chunk (`failedChunks`) makes the command exit 1; run it again.
- MAL and AniList ids pointing to different items, or one id on several
  items, are skipped and listed in the report (`conflicts`, `ambiguousIds`).
- Query answers and resume marks live in
  `.cache/wikidata-facts/<host>_<port>_<database>/`. A restored database keeps
  that key: pass `--fresh`. Delete the directory to ask Wikidata again.

## 11. Removing artwork of another title

`src/scripts/images/foreignArtworkAudit.ts` writes the report;
`src/scripts/images/foreignArtworkCleanup.ts` turns it into three SQL files in
`.cache/images/foreign-artwork/` (`--report` and `--out` change the input and
output directories):

```bash
bun src/scripts/images/foreignArtworkCleanup.ts            # dry run: files and counts
bun src/scripts/images/foreignArtworkCleanup.ts --apply    # local DB only
# --mal-id 1,2 limits it and writes cleanup-1-2.sql / undo-1-2.sql

# any other database, with the same files:
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f cleanup.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f undo.sql       # restores
```

`cleanup.sql` is one transaction and safe to run twice. It matches rows by
natural key, changes an id or title only while it still holds the audited
value, and first copies what it touches into `ingest.*_foreign_removed_20261226`
tables, which `undo.sql` reads. `local-fix.sql` is for a database an earlier
plan already cleaned: in one transaction it restores from those tables, drops
the restored backup entries and cleans with the new plan. It deletes only `foreign` art, never the last
poster of an anime, and leaves episode air dates alone (the dry run lists
them). Tasks of a removed id are re-armed with the replacement or marked
`skipped` without the id.

A URL id proves the owner of a row only while that record still lists at least
one of the images; otherwise the row is `unattributed`, because TVDB reuses
record numbers. A title match without genres needs other proof of animation.
`review` entries settled by looking at the images are recorded in
`src/libs/images/foreignArtwork/judged.json`, which the audit reads.

## 12. Refilling artwork after the cleanup

Local database only; `refill.sql` carries the result elsewhere with no fetching.
Outputs go to `.cache/images/foreign-artwork/v2/`. The provider quota may be
shared: the scripts default to 2 TVDB and 4 TMDB requests in flight.

```bash
R=src/scripts/images/artworkRefill.ts; V=.cache/images/foreign-artwork/v2
bun $R baseline                 # once, before any write
bun $R targets                  # ids-affected, ids-missing, ids-seed
bun src/scripts/seedTvdbIds.ts --ids-file $V/ids-seed.txt
bun src/scripts/seedTmdbIds.ts --ids-file $V/ids-seed.txt
# own art first on every provider, then what a movie may borrow
for phase in --own-only ''; do
  for s in tvdbArtworks tmdbArt; do
    bun src/scripts/images/$s.ts --ids-file $V/ids-affected.txt --all $phase
    bun src/scripts/images/$s.ts --ids-file $V/ids-missing.txt --gaps $phase
  done
done
bun $R audit && bun $R coverage
bun $R sql <cleanup dir>        # refill.sql and refill-undo.sql
```

- `--dry` writes nothing to the database. Seeds then take `--out ids.json`, the
  art scripts `--overlay ids.json` and `--out offered.json`.
- A movie confirmed only as part of a franchise series gets the types it has
  none of, and never that series' posters. The queue tasks follow the same rule.
- Seeds store only ids the identity gate confirms and never one the cleanup
  removed. They remember what they searched in `.cache/images/seed-tvdb` and
  `seed-tmdb`; `--minutes N` stops them early, and the same command resumes.
- `<cleanup dir>` holds the `report.json` of the `cleanup.sql` that runs first.

## 13. Artistas e imágenes repetidas

- `bun run images:artists`: imágenes, ids externos y enlace con staff de los
  artistas (`docs/images/ARTISTS.md`).
- `bun run images:duplicates`: marca `duplicate_of` en fotos repetidas; corrida
  completa de unas 21 horas, reanudable (`docs/images/DUPLICATES.md`).

Ambos aceptan `--dry` y `--limit`, dejan archivo de undo y solo escriben en una
base local salvo `--allow-remote`.
