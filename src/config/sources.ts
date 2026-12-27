import type { SourceConfig } from 'types/index.js'

/**
 * Configuración de fuentes.
 *
 * La cuota efectiva ya **no** se calcula por worker: el `RateGate` la aplica
 * por `(host, IP de salida)` con los límites de `SOURCE_HOSTS` (una IP por
 * tarea, ver `core/taskDispatcher.ts`). `rateLimit` queda como presupuesto por
 * defecto de la fuente (fallback si la fuente no tiene host declarado).
 */
/** Entero positivo de una variable de entorno, o `fallback`. */
const envPositiveInt = (name: string, fallback: number): number => {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value > 0 ? value : fallback
}

/**
 * Fuentes de MAL HTML que se reparten entre todos los proxies sanos: la
 * variable de entorno fija las tareas en vuelo (Modo B y backfill) y el lote
 * (`*_TASK_BATCH_SIZE`). La cuota sigue siendo 40/min por IP (`SOURCE_HOSTS`).
 */
const MAL_HTML_FANOUT_ENV: Record<string, string> = {
  malPeople: 'MAL_PEOPLE_MAX_WORKERS',
  malCharacterPage: 'MAL_CHARACTER_PAGE_MAX_WORKERS',
  malEpisodeTitles: 'MAL_EPISODE_TITLES_MAX_WORKERS',
  // MAL API v2 anime details: the default profile (20) is sized for a single
  // client id; a proxied backfill can raise it.
  mal: 'MAL_API_MAX_WORKERS',
}

export const SOURCES: SourceConfig[] = [
  {
    name: 'jikan',
    maxWorkers: 1,
    pageBatch: 40,
    // 1 worker × 50/min = 50/min < 60/min reales de Jikan (headroom).
    rateLimit: { perSecond: 1, perMinute: 50 },
    deduplicateBy: 'mal_id',
    tasks: {
      anime_page_hydration: { entity: 'anime', extractPage: true },
      character_page_hydration: { entity: 'character', extractPage: true },
      staff_page_hydration: { entity: 'staff', extractPage: true },
      producer_page_hydration: { entity: 'producer', extractPage: true },
    },
  },
  {
    name: 'jikanRelations',
    // 2 workers × 1/s = 2/s y 2 × 28/min = 56/min < 3/s-60/min de Jikan.
    maxWorkers: 2,
    pageBatch: 40,
    rateLimit: { perSecond: 1, perMinute: 28 },
    tasks: {
      anime_details_hydration: { entity: 'animeDetails' },
      anime_characters_hydration: { entity: 'animeCharacters' },
      anime_staff_hydration: { entity: 'animeStaff' },
    },
  },
  {
    name: 'animeThemes',
    // JSON estático (CDN); 2 workers × 40/min = 80/min es prudente.
    maxWorkers: 2,
    pageBatch: 500,
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      anime_themes_hydration: {
        entity: 'animeThemes',
        useEntityIdDirectly: true,
        needsPayload: true,
      },
      artist_hydration: { entity: 'artist', useEntityIdDirectly: true },
    },
  },
  {
    name: 'animeMapping',
    // Busca en Kitsu (60/min) y TVDB: 1 worker; los limiters de módulo de
    // `services/animeMapping.ts` bajan a 1/s + 50/min por target.
    maxWorkers: 1,
    pageBatch: 2000,
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      anime_mapping_hydration: { entity: 'animeMapping', needsPayload: true },
    },
  },
  {
    name: 'animeEpisodes',
    // El limiter del worker gobierna inicios de tarea; el gate real por página
    // vive en `services/animeEpisodes.ts` (Kitsu 60/min).
    maxWorkers: 1,
    pageBatch: 80,
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      anime_episodes_hydration: { entity: 'animeEpisodes', extractPage: true },
    },
  },
  {
    name: 'tvdbSeriesArtworks',
    // Cuota por API key; además el token TVDB se cachea por worker.
    maxWorkers: 1,
    pageBatch: 100,
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      tvdb_series_artworks: {
        entity: 'tvdbSeriesArtworks',
        useEntityIdDirectly: true,
      },
    },
  },
  {
    name: 'anilist',
    // Cuota real de AniList: 30 req/min por IP (x-ratelimit-limit), con headroom.
    // Es la fuente PRIMARIA de banners (priority 10 en MEDIA_SOURCE_PRIORITY).
    maxWorkers: 20,
    pageBatch: 200,
    rateLimit: { perSecond: 1, perMinute: 25 },
    tasks: {
      anime_banner_hydration: { entity: 'animeBanners', needsPayload: true },
      // Backfill en bulk: 1 tarea por año, la fuente pagina (50/request).
      anilist_year_hydration: { entity: 'anilistCatalog', needsPayload: true },
      // Enlace de manga (S6, L14): tarea única, 50 `idMal` por request.
      manga_anilist_link_hydration: {
        entity: 'anilistMangaLink',
        needsPayload: true,
      },
    },
  },
  {
    name: 'mal',
    // MAL API oficial v2: su throttle es **por IP**, así que va por proxies
    // (verificado: en directo se satura y por proxy responde en <1s).
    // `pageBatch`/`taskBatchSize` chicos: un lote grande de tareas que hacen
    // timeout deja miles de filas con lease vivo (se vio con 10k colgadas).
    maxWorkers: 8,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      anime_mal_details_hydration: {
        entity: 'animeMalDetails',
        needsPayload: true,
      },
      // Bulk: 1 tarea por tipo de ranking, la fuente pagina (500/request).
      anime_mal_ranking_hydration: {
        entity: 'malRanking',
        needsPayload: true,
      },
    },
  },
  {
    name: 'malDiscovery',
    // Descubrimiento sin Jikan: temporada actual/siguiente y rankings
    // `upcoming`/`airing` de la MAL API v2 (500 por request). 4 tareas al día;
    // los ids desconocidos entran como filas mínimas de `anime` (S1). Más el
    // ranking de manga semanal, que inserta filas mínimas de `manga` (S6).
    maxWorkers: 4,
    pageBatch: 50,
    taskBatchSize: 50,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      anime_mal_discovery_season_hydration: {
        entity: 'malDiscoverySeason',
        needsPayload: true,
      },
      anime_mal_discovery_ranking_hydration: {
        entity: 'malDiscoveryRanking',
        needsPayload: true,
      },
      // Manga nuevos (S6): ranking `bypopularity` de manga, semanal.
      manga_mal_discovery_ranking_hydration: {
        entity: 'malDiscoveryMangaRanking',
        needsPayload: true,
      },
    },
  },
  {
    name: 'malManga',
    // Ficha completa de las obras impresas (manga, novela, one-shot) en la API
    // v2 de MAL: sinopsis, capítulos, serialización, editorial y relaciones.
    maxWorkers: 200,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      manga_mal_details_hydration: { entity: 'malManga', needsPayload: true },
    },
  },
  {
    name: 'malMangaPage',
    // Página de la obra impresa: el equipo (autores, ilustradores, editores)
    // con el id de persona de MAL. La API v2 no lo da y AniList lo da con
    // nombres que no se pueden cruzar.
    maxWorkers: 100,
    pageBatch: 50,
    taskBatchSize: 2_000,
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      manga_page_hydration: { entity: 'malMangaPage', needsPayload: true },
    },
  },
  {
    name: 'malCharacters',
    // Reparto **completo** por anime. La ficha HTML de MAL solo lista los
    // primeros 10 personajes; `/v2/anime/{id}/characters` devuelve la lista
    // entera paginada (hasta 100 por página).
    maxWorkers: 30,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      anime_mal_characters_hydration: {
        entity: 'malCharacters',
        needsPayload: true,
      },
    },
  },
  {
    name: 'malMangaCharacters',
    // Reparto por manga desde la página de personajes de MAL
    // (`/manga/{id}/_/characters`): mismo camino HTML, cuota y lotes que
    // `malCharacters`. Fuente propia para poder drenarla sola
    // (`--sources=malMangaCharacters`) en la carga inicial.
    // Carga inicial con muchos proxies: `MAL_MANGA_CHARACTERS_MAX_WORKERS` sube
    // las tareas en vuelo; la cuota sigue siendo 1 req/s por IP (RateGate).
    maxWorkers: Number(process.env.MAL_MANGA_CHARACTERS_MAX_WORKERS) || 30,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      manga_mal_characters_hydration: {
        entity: 'malMangaCharacters',
        needsPayload: true,
      },
    },
  },
  {
    name: 'mangaMetadata',
    // Catálogo de metadatos de capítulos y de publicación (MangaBaka cruza
    // MAL → MangaUpdates/MangaDex; MangaUpdates da fechas, MangaDex títulos y
    // volúmenes). Solo metadatos, nunca links de lectura. Tres hosts por
    // tarea: el RateGate cuida MangaUpdates (el más estricto) y
    // `libs/manga-metadata/transport.ts` limita cada host por proceso.
    maxWorkers: Number(process.env.MANGA_METADATA_MAX_WORKERS) || 4,
    pageBatch: 20,
    // The manager drains a whole claimed batch before claiming the next, so a
    // proxied backfill raises it (e.g. 10000) to keep hundreds of tasks busy
    // instead of waiting on the slowest long series of each 200.
    // The default fits one IP: 50 tasks finish well inside the 15 min lease.
    taskBatchSize: Number(process.env.MANGA_METADATA_TASK_BATCH) || 50,
    rateLimit: { perSecond: 1, perMinute: 50 },
    tasks: {
      manga_metadata_hydration: {
        entity: 'mangaMetadata',
        needsPayload: true,
      },
    },
  },
  {
    name: 'malPerson',
    // Ficha de persona de la API v2 (`/v2/people/{id}`): sirve para el staff
    // **y** para los personajes (en MAL ambos son personas) y trae nombre,
    // biografía, alias y retrato.
    maxWorkers: 100,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      person_mal_details_hydration: { entity: 'malPerson', needsPayload: true },
    },
  },
  {
    name: 'anilistMedia',
    // Pase profundo por medio: reparto completo con voz, créditos de staff,
    // relaciones y enlaces externos. AniList es la única fuente que da el
    // reparto entero de las series largas.
    //
    // Lotes grandes: el cuello era el *lote más lento* (un solo timeout
    // alargaba los 200 tasks del lote), no la red.
    maxWorkers: 400,
    pageBatch: 50,
    taskBatchSize: 400,
    // T11 (L19, L21): 25 medios por request con `Page { media(id_in:) }`.
    // Medido en AniList: cuenta 1 contra el límite de 30/min (los alias
    // contaban 1 cada uno y 10 alias pasaban la complejidad máxima de 500);
    // N = 8/16/25 pasan sin error de complejidad. Dentro de `Page` el reparto
    // y el staff vuelven topados a 25: los medios con más se re-piden por el
    // camino de un medio (50/página, cada request por el gate). Con el gate de
    // 22 req/min por IP: ~22 × 25 ≈ 550 medios/min por IP, menos esos
    // re-pedidos. `--budget` sigue contando tareas (medios), no requests.
    fetchBatchSize: 25,
    rateLimit: { perSecond: 1, perMinute: 20 },
    tasks: {
      media_anilist_details_hydration: {
        entity: 'anilistMedia',
        needsPayload: true,
      },
    },
  },
  {
    name: 'musicMeta',
    // Metadatos de las canciones en las tiendas: Spotify (oEmbed, sin
    // credenciales) da el título exacto y la carátura; iTunes (lookup) da
    // álbum, duración y fecha.
    maxWorkers: 30,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      music_meta_hydration: { entity: 'musicMeta', needsPayload: true },
    },
  },
  {
    name: 'tmdb',
    // Backdrops (banner) y stills (miniatura de episodio con `episode_number`).
    // Requiere TMDB_API_KEY; sin key no se siembra nada.
    maxWorkers: 20,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 10, perMinute: 600 },
    tasks: {
      tmdb_images_hydration: { entity: 'tmdbImages', needsPayload: true },
    },
  },
  {
    name: 'tvdbEpisodes',
    // Imágenes de cada episodio: TVDB las publica y Kitsu no. El mapeo a
    // nuestra numeración se verifica (recuento + fecha + título).
    maxWorkers: 10,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 2, perMinute: 120 },
    tasks: {
      tvdb_episodes_hydration: { entity: 'tvdbEpisodes', needsPayload: true },
    },
  },
  {
    name: 'ann',
    // Enciclopedia de Anime News Network: OP/ED con nº de tema, artista y rango
    // de episodios (dato que ni MAL ni AnimeThemes dan completos). El id de
    // ANN llega del dump offline, así que el emparejamiento es exacto.
    maxWorkers: 20,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      ann_themes_hydration: { entity: 'annThemes', needsPayload: true },
    },
  },
  {
    name: 'malProducer',
    // Logo, fundación y descripción de productoras/estudios desde la ficha
    // HTML de MAL (`/anime/producer/{id}`). La API v2 no expone el logo.
    maxWorkers: 8,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      producer_logo_hydration: { entity: 'malProducer', needsPayload: true },
    },
  },
  {
    name: 'malPeople',
    // Fichas de persona (HTML): retrato y `about` del staff. Re-armar
    // `staff_image_<id>` (preset `staff-about-missing`) las vuelve a bajar.
    maxWorkers: envPositiveInt('MAL_PEOPLE_MAX_WORKERS', 8),
    pageBatch: 50,
    taskBatchSize: envPositiveInt('MAL_PEOPLE_TASK_BATCH_SIZE', 200),
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      staff_image_hydration: { entity: 'malPeople', needsPayload: true },
    },
  },
  {
    name: 'malCharacterPage',
    // Ficha HTML de personaje (`/character/{id}`): su biografía (`about`).
    // Mismo camino, cuota y fan-out que `malPeople`.
    maxWorkers: envPositiveInt('MAL_CHARACTER_PAGE_MAX_WORKERS', 8),
    pageBatch: 50,
    taskBatchSize: envPositiveInt('MAL_CHARACTER_PAGE_TASK_BATCH_SIZE', 200),
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      character_about_hydration: {
        entity: 'malCharacterPage',
        needsPayload: true,
      },
    },
  },
  {
    name: 'malEpisodeTitles',
    // Lista de episodios de MAL (`/anime/{id}/_/episode`, 100 por página):
    // títulos reales (EN > romaji > JP). Preset `episode-titles-mal`.
    maxWorkers: envPositiveInt('MAL_EPISODE_TITLES_MAX_WORKERS', 8),
    pageBatch: 50,
    taskBatchSize: envPositiveInt('MAL_EPISODE_TITLES_TASK_BATCH_SIZE', 200),
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      episode_titles_hydration: {
        entity: 'malEpisodeTitles',
        needsPayload: true,
      },
    },
  },
  {
    name: 'malCharacterBios',
    // Biografías de todos los personajes de un anime en un request de la API
    // v2 (`/anime/{id}/characters?fields=biography`): ~100x menos requests que
    // la ficha HTML por personaje. Cuota de la API por IP.
    maxWorkers: envPositiveInt('MAL_CHARACTER_BIOS_MAX_WORKERS', 50),
    pageBatch: 50,
    taskBatchSize: 500,
    rateLimit: { perSecond: 1, perMinute: 60 },
    tasks: {
      anime_character_bios_hydration: {
        entity: 'malCharacterBios',
        needsPayload: true,
      },
    },
  },
  {
    name: 'malHtml',
    // Web de MAL (HTML): ~35-48 KB gzip por ficha, ~1.1 GB para todo el
    // catálogo (cabe en el trial). Su throttle es por IP y agresivo.
    maxWorkers: 8,
    pageBatch: 50,
    taskBatchSize: 200,
    rateLimit: { perSecond: 1, perMinute: 40 },
    tasks: {
      anime_mal_html_hydration: {
        entity: 'malCharacters',
        needsPayload: true,
      },
    },
  },
  {
    name: 'news',
    // Feeds de noticias: una tarea por feed, en serie y con un guardado por
    // tarea para persistir sus validadores (ETag) junto a sus items.
    maxWorkers: 1,
    pageBatch: 1,
    taskBatchSize: 10,
    rateLimit: { perSecond: 1, perMinute: 20 },
    tasks: {
      news_feed_hydration: { entity: 'newsFeed', needsPayload: true },
    },
  },
]

export { capitalize } from '../shared/parsers.js'

/**
 * Modo A (backfill, entorno aislado): un proxy por worker, así que la tasa
 * efectiva se multiplica por IP y cada worker puede usar su cuota completa.
 * Modo B (prod) mantiene los valores conservadores de la Fase 0.
 *
 * Se activa con `SCRAPER_MODE=backfill` y `SCRAPER_MAX_WORKERS` lo acota.
 */
const BACKFILL_PROFILES: Record<
  string,
  {
    maxWorkers: number
    rateLimit: { perSecond: number; perMinute: number }
    taskBatchSize?: number
  }
> = {
  jikan: { maxWorkers: 30, rateLimit: { perSecond: 1, perMinute: 40 } },
  jikanRelations: {
    maxWorkers: 30,
    rateLimit: { perSecond: 1, perMinute: 40 },
  },
  animeThemes: { maxWorkers: 30, rateLimit: { perSecond: 1, perMinute: 60 } },
  animeMapping: { maxWorkers: 30, rateLimit: { perSecond: 1, perMinute: 50 } },
  animeEpisodes: { maxWorkers: 30, rateLimit: { perSecond: 1, perMinute: 50 } },
  tvdbSeriesArtworks: {
    maxWorkers: 10,
    // La clave aguanta ~16 req/s (medido: 60 búsquedas en 3,7 s sin un 429),
    // así que el tope conservative de 40/min dejaba los 3.000 artworks nuevos
    // en 75 min.
    rateLimit: { perSecond: 2, perMinute: 120 },
  },
  anilist: { maxWorkers: 30, rateLimit: { perSecond: 1, perMinute: 25 } },
  // 20 en vuelo: la cuota de MAL es por IP y hay 30 proxies.
  mal: { maxWorkers: 20, rateLimit: { perSecond: 2, perMinute: 120 } },
  // 30 en vuelo: el presupuesto de conexiones por fuente es 30 y la
  // latencia (no el ancho de banda) es lo que manda en estas fichas.
  malHtml: { maxWorkers: 30, rateLimit: { perSecond: 1, perMinute: 40 } },
  // Fan-out sobre ~100 proxies: 40/min por IP, 100 en vuelo (la ficha de
  // persona pesa ~1 MB, así que la latencia manda, no la cuota).
  malPeople: {
    maxWorkers: 100,
    rateLimit: { perSecond: 1, perMinute: 40 },
    taskBatchSize: envPositiveInt('MAL_PEOPLE_TASK_BATCH_SIZE', 2_000),
  },
  malCharacterBios: {
    maxWorkers: envPositiveInt('MAL_CHARACTER_BIOS_MAX_WORKERS', 50),
    rateLimit: { perSecond: 1, perMinute: 60 },
    taskBatchSize: 500,
  },
  malCharacterPage: {
    maxWorkers: 100,
    rateLimit: { perSecond: 1, perMinute: 40 },
    taskBatchSize: envPositiveInt('MAL_CHARACTER_PAGE_TASK_BATCH_SIZE', 2_000),
  },
  malEpisodeTitles: {
    maxWorkers: 100,
    rateLimit: { perSecond: 1, perMinute: 40 },
    taskBatchSize: envPositiveInt('MAL_EPISODE_TITLES_TASK_BATCH_SIZE', 2_000),
  },
  // Las fichas de MAL son pequeñas (~1 KB): 30 en vuelo por 100 IPs.
  malManga: { maxWorkers: 200, rateLimit: { perSecond: 2, perMinute: 120 } },
  malCharacters: {
    maxWorkers: 30,
    rateLimit: { perSecond: 2, perMinute: 120 },
  },
  malMangaCharacters: {
    maxWorkers: 30,
    rateLimit: { perSecond: 2, perMinute: 120 },
  },
  malPerson: { maxWorkers: 200, rateLimit: { perSecond: 2, perMinute: 120 } },
  anilistMedia: {
    maxWorkers: 200,
    rateLimit: { perSecond: 1, perMinute: 22 },
    taskBatchSize: 5_000,
  },
  musicMeta: { maxWorkers: 60, rateLimit: { perSecond: 2, perMinute: 120 } },
  ann: { maxWorkers: 20, rateLimit: { perSecond: 1, perMinute: 40 } },
  tvdbEpisodes: { maxWorkers: 10, rateLimit: { perSecond: 2, perMinute: 120 } },
  tmdb: { maxWorkers: 10, rateLimit: { perSecond: 2, perMinute: 120 } },
}

/**
 * Política de refresco por taskType (Modo B). Es **dato editable** (se siembra
 * en `ingest.task_policy`), no código: cambiar la cadencia es un UPDATE.
 *
 * - `cold`: anime/normal terminado. `null` = **nunca** se re-arma (sin
 *   re-ingesta del catálogo ya completo).
 * - `hot`: anime en emisión (o recién terminado, ventana de 7 días). `null` =
 *   el tipo no es sensible a emisión.
 *
 * El listado (`anime_page_hydration`) queda en `null`/`null` a propósito: el
 * descubrimiento es delta por páginas nuevas, nunca un re-barrido diario.
 */
export interface RefreshPolicy {
  cold: number | null
  hot: number | null
}

export const REFRESH_POLICY: Record<string, RefreshPolicy> = {
  // Jikan listado: solo páginas nuevas (discovery), nunca refresh.
  anime_page_hydration: { cold: null, hot: null },
  character_page_hydration: { cold: 365 * 86400, hot: null },
  staff_page_hydration: { cold: 365 * 86400, hot: null },
  producer_page_hydration: { cold: 365 * 86400, hot: null },

  // Jikan ficha completa: RETIRADA (api.jikan.moe caída). Sin cadencia hot para
  // que estos taskTypes dejen de venir `due` e inertes (no hay fuente que los
  // drene). La cobertura la dan los taskTypes MAL: `anime_mal_details_hydration`
  // (ficha/status/score, 24 h), `anime_mal_html_hydration` + `anime_mal_characters_hydration`
  // (personajes) y `person_mal_details_hydration` (staff).
  anime_details_hydration: { cold: null, hot: null },
  anime_characters_hydration: { cold: null, hot: null },
  anime_staff_hydration: { cold: null, hot: null },

  // Episodios: la novedad es el capítulo que acaba de salir.
  anime_episodes_hydration: { cold: null, hot: 24 * 3600 },
  tvdb_episodes_hydration: { cold: null, hot: 24 * 3600 },

  // Imágenes/arte: estables; solo se refrescan mientras el anime es hot.
  anime_themes_hydration: { cold: null, hot: null },
  anime_banner_hydration: { cold: null, hot: 90 * 86400 },
  tvdb_series_artworks: { cold: null, hot: 180 * 86400 },
  tmdb_images_hydration: { cold: null, hot: 30 * 86400 },
  ann_themes_hydration: { cold: null, hot: 90 * 86400 },

  // Mapping y stats.
  anime_mapping_hydration: { cold: null, hot: 180 * 86400 },
  // Fallback de ficha mientras Jikan no esté disponible: MAL da status,
  // episodios, score, broadcast y aired. 24 h para que una temporada cierre a tiempo.
  anime_mal_details_hydration: { cold: null, hot: 24 * 3600 },
  anime_mal_html_hydration: { cold: null, hot: 90 * 86400 },
  // Bulks: una tarea por ranking/año, baratas de repetir.
  anime_mal_ranking_hydration: { cold: 7 * 86400, hot: 7 * 86400 },
  anilist_year_hydration: { cold: 30 * 86400, hot: 30 * 86400 },
  // Enlace AniList de manga (S6, L14): corre en el grupo hot (`anilist`) y
  // retoma su cursor en cada tick. 20 h y no 24 h por el mismo margen que el
  // descubrimiento: un tick diario siempre lo encuentra vencido. Barato en
  // régimen (solo los manga sin id: ~nuevos de la semana).
  manga_anilist_link_hydration: { cold: 20 * 3600, hot: 20 * 3600 },
  // Descubrimiento (malDiscovery): también corre en el grupo hot, así que las
  // tareas de anime vencen cada 3 h; el discover diario las sigue drenando.
  // Cada 3 h desde el grupo hot: ~15 requests traen estado/episodios/fechas de
  // todo lo que está en emisión o por estrenarse (refresco masivo, no por ficha).
  anime_mal_discovery_season_hydration: { cold: 3 * 3600, hot: 3 * 3600 },
  anime_mal_discovery_ranking_hydration: { cold: 3 * 3600, hot: 3 * 3600 },
  // Manga nuevos (S6): aparecen despacio y el barrido es completo (~150
  // requests), así que semanal. 7 d − 4 h por la misma razón que las 20 h:
  // con 7 d justos el discover diario lo encontraría vencido al octavo día.
  manga_mal_discovery_ranking_hydration: {
    cold: (7 * 24 - 4) * 3600,
    hot: (7 * 24 - 4) * 3600,
  },

  // Reparto profundo, música, manga y personas: no sensibles a emisión.
  media_anilist_details_hydration: { cold: 365 * 86400, hot: null },
  music_meta_hydration: { cold: null, hot: 180 * 86400 },
  artist_hydration: { cold: null, hot: 180 * 86400 },
  anime_mal_characters_hydration: { cold: null, hot: 180 * 86400 },
  // Reparto de manga (MAL): el manga no "emite", así que el hot de anime no
  // aplica; cold 180 d para que el reparto de los manga en curso crezca.
  manga_mal_characters_hydration: { cold: 180 * 86400, hot: null },
  // Catálogo de capítulos (S1): `hot` = manga en publicación (capítulo nuevo
  // cada semana), `cold` = terminado/en pausa: casi inmutable.
  manga_metadata_hydration: { cold: 180 * 86400, hot: 3 * 86400 },
  manga_mal_details_hydration: { cold: null, hot: null },
  manga_page_hydration: { cold: null, hot: null },
  person_mal_details_hydration: { cold: null, hot: null },
  staff_image_hydration: { cold: 365 * 86400, hot: null },
  // Biografía de personaje: se rellena una vez (preset `character-about-missing`).
  character_about_hydration: { cold: null, hot: null },
  // Feeds de noticias: petición condicional, casi siempre un 304.
  news_feed_hydration: { cold: 2 * 3600, hot: 2 * 3600 },
  // Logo de estudio: inmutable; solo se rellena una vez.
  producer_logo_hydration: { cold: null, hot: null },
}

/**
 * Prioridad de media por fuente (menor = se prefiere al elegir una variante del
 * mismo `media_type`). AniList es la fuente **primaria** de banners.
 */
export const MEDIA_SOURCE_PRIORITY: Record<string, number> = {
  anilist: 10,
  kitsu: 15,
  jikan: 20,
  mal: 25,
  tvdb: 30,
  animethemes: 40,
}

const MAX_WORKERS_ENV = () => Number(process.env.SCRAPER_MAX_WORKERS)

/**
 * Host y cuota por IP de cada fuente. La cuota la aplica el `RateGate` por
 * (host, IP de salida), porque Jikan/Kitsu la imponen por IP.
 */
export const SOURCE_HOSTS: Record<
  string,
  { host: string; limits: { perSecond: number; perMinute: number } }
> = {
  jikan: { host: 'api.jikan.moe', limits: { perSecond: 3, perMinute: 60 } },
  jikanRelations: {
    host: 'api.jikan.moe',
    limits: { perSecond: 3, perMinute: 60 },
  },
  animeThemes: {
    host: 'animethemes.moe',
    limits: { perSecond: 2, perMinute: 120 },
  },
  animeMapping: { host: 'kitsu.io', limits: { perSecond: 1, perMinute: 60 } },
  animeEpisodes: { host: 'kitsu.io', limits: { perSecond: 1, perMinute: 60 } },
  tvdbSeriesArtworks: {
    host: 'api4.thetvdb.com',
    limits: { perSecond: 3, perMinute: 150 },
  },
  anilist: {
    host: 'graphql.anilist.co',
    limits: { perSecond: 1, perMinute: 25 },
  },
  mal: {
    // Una sola IP en Modo B: 1/s (60/min) es el techo prudente de la API v2.
    // En backfill con proxies la cuota real se multiplica por IP.
    host: 'api.myanimelist.net',
    limits: { perSecond: 1, perMinute: 60 },
  },
  malDiscovery: {
    // Misma API y cuota que `mal` (y el mismo ruteo de IP).
    host: 'api.myanimelist.net',
    limits: { perSecond: 1, perMinute: 60 },
  },
  malHtml: {
    host: 'myanimelist.net',
    limits: { perSecond: 1, perMinute: 40 },
  },
  ann: {
    host: 'www.animenewsnetwork.com',
    limits: { perSecond: 1, perMinute: 40 },
  },
  tvdbEpisodes: {
    host: 'api4.thetvdb.com',
    limits: { perSecond: 3, perMinute: 150 },
  },
  tmdb: {
    // TMDB aguanta ~40 req/s con la key; con 10/s las 7.100 series (3
    // peticiones cada una) entran en ~40 min.
    host: 'api.themoviedb.org',
    limits: { perSecond: 10, perMinute: 600 },
  },
  malPeople: {
    // 40/min por IP (1/s): el techo conservador del HTML de MAL. El fan-out se
    // consigue con más IPs (proxies), no con más cuota por IP.
    host: 'myanimelist.net',
    limits: { perSecond: 1, perMinute: 40 },
  },
  malCharacterBios: {
    host: 'api.myanimelist.net',
    limits: { perSecond: 1, perMinute: 60 },
  },
  malCharacterPage: {
    host: 'myanimelist.net',
    limits: { perSecond: 1, perMinute: 40 },
  },
  malEpisodeTitles: {
    host: 'myanimelist.net',
    limits: { perSecond: 1, perMinute: 40 },
  },
  malProducer: {
    host: 'myanimelist.net',
    limits: { perSecond: 1, perMinute: 60 },
  },
  malManga: {
    host: 'api.myanimelist.net',
    limits: { perSecond: 2, perMinute: 120 },
  },
  malCharacters: {
    host: 'api.myanimelist.net',
    limits: { perSecond: 1, perMinute: 60 },
  },
  malMangaCharacters: {
    // Web de MAL (la de anime declara la API pero también baja HTML): mismo
    // techo de 1 req/s por IP que `malCharacters`.
    host: 'myanimelist.net',
    limits: { perSecond: 1, perMinute: 60 },
  },
  mangaMetadata: {
    // Host más estricto de la tarea; MangaDex y MangaBaka llevan su limiter
    // propio en `libs/manga-metadata/transport.ts`.
    host: 'api.mangaupdates.com',
    limits: { perSecond: 1, perMinute: 50 },
  },
  malMangaPage: {
    host: 'myanimelist.net',
    limits: { perSecond: 1, perMinute: 60 },
  },
  malPerson: {
    // Sostener 2/s con una sola IP provoca timeouts intermitentes de MAL; a
    // 1/s (60/min) el relleno avanza de forma estable (~50/min efectivos).
    host: 'api.myanimelist.net',
    limits: { perSecond: 1, perMinute: 60 },
  },
  anilistMedia: {
    host: 'graphql.anilist.co',
    // AniList: 30 req/min por IP (cabecera `x-ratelimit-limit`). El 429
    // manda `Retry-After: 60`, pero con el lote de 5.000 tasks su coste se
    // amortiza: 28/min por IP con ~60 IPs son ~1.600 req/min.
    limits: { perSecond: 1, perMinute: 22 },
  },
  musicMeta: {
    host: 'open.spotify.com',
    limits: { perSecond: 2, perMinute: 120 },
  },
  // Un host por feed; la clave común solo los serializa.
  news: { host: 'news-feeds', limits: { perSecond: 1, perMinute: 20 } },
}

/**
 * Fuentes que NO se reparten entre proxies. TVDB no va aquí: su token es de una
 * API key y repartir entre IPs no multiplica cuota, pero **tampoco la rompe**
 * (la cuota es por key, no por IP) y con 1 en vuelo era el cuello del backfill
 * (6k+ series × ~2 llamadas a 40/min = horas). Se paraleliza con el cupo normal
 * y el `RateGate` conserva el límite por host.
 */
/**
 * Fuentes que van **directo** (sin proxy) porque su cuota es **por credencial**
 * (API key), no por IP: TVDB. Repartirla entre proxies no multiplica nada.
 *
 * MAL **no** va aquí: su throttle es por IP (verificado: se satura en directo y
 * responde bien por proxy), así que se reparte entre IPs como Kitsu/AniList.
 */
export const SINGLE_IP_SOURCES = new Set([
  'tvdbSeriesArtworks',
  // TMDB: la cuota es de la API key, no de la IP, y los proxies no llegan a
  // api.themoviedb.org (fallan con error de red). Va directo.
  'tmdb',
  // Lector de feeds: sale con su IP y su nombre, nunca por proxies.
  'news',
])

/**
 * Hosts cuya cuota es **por API key**: el gate los trata como una sola clave
 * global (ignora la IP de salida). Paralelizar entre proxies no multiplica la
 * cuota y sí la rompería; el límite real es del host, no de la IP.
 */
/**
 * Hosts cuya cuota es por **credencial**, no por IP: el gate se cuenta global.
 *
 * `api.myanimelist.net` **no** va aquí: medido con el mismo client-id, 60
 * requests concurrentes repartidos por 30 IPs dieron 0 respuestas 429 (su
 * límite es por IP). Contarlo como global limitaba la fuente a 2 req/s
 * (30.561 fichas = 4,2 h) cuando con los proxies da ~20 req/s (~25 min).
 */
export const KEY_SCOPED_HOSTS = new Set([
  'api4.thetvdb.com',
  // La cuota de TMDB es de la API key: el gate la cuenta como una sola clave.
  'api.themoviedb.org',
])

export function getSourceConfig(sourceName: string) {
  const config = SOURCES.find((s) => s.name === sourceName)
  if (!config) throw new Error(`Unknown source: ${sourceName}`)

  const resolved = { ...config }
  const profile = BACKFILL_PROFILES[resolved.name]

  if (profile && process.env.SCRAPER_MODE === 'backfill') {
    // Se lee en el momento (no al importar): así el modo también funciona si el
    // entorno se define después de cargar el módulo.
    const requested = MAX_WORKERS_ENV()
    // El fan-out de MAL HTML se sube con su propia variable (p. ej. 150 con más
    // de 100 proxies) sin tocar el tope del resto de fuentes.
    const fanoutEnv = MAL_HTML_FANOUT_ENV[resolved.name]
    const ceiling = fanoutEnv
      ? envPositiveInt(fanoutEnv, profile.maxWorkers)
      : profile.maxWorkers
    const cap =
      Number.isInteger(requested) && requested > 0 ? requested : ceiling

    resolved.maxWorkers = Math.min(cap, ceiling)
    resolved.rateLimit = { ...profile.rateLimit }
    // El perfil de backfill también fija el tamaño de lote: sin copiarlo, el
    // `taskBatchSize` del source (200) manda y el lote se queda corto (el
    // manager drena el lote entero antes de pedir el siguiente: un lote
    // pequeño paga el "barrero" —esperar al task más lento— cada vez).
    if (profile.taskBatchSize) resolved.taskBatchSize = profile.taskBatchSize
    console.log(
      `⚙️  Modo backfill: ${resolved.name} con ${resolved.maxWorkers} tareas en vuelo (una IP por tarea)`
    )
  }

  return resolved
}
