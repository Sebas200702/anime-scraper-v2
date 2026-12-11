import { InferInsertModel, InferSelectModel } from 'drizzle-orm'
import { anime, animeTitleSynonym } from '../schemas/anime.js'
import { animeExternalIds } from '../schemas/animeExternal.js'
import {
  animeCharacter,
  animeDemographic,
  animeGenre,
  animeMusic,
  animeProducer,
  animeRelatedAnime,
  animeStaff,
  animeTheme,
} from '../schemas/animeRelations.js'
import { demographic, genre, theme } from '../schemas/animeTaxonomy.js'
import { artist } from '../schemas/artist.js'
import { character, characterNickname } from '../schemas/character.js'
import { characterVoiceActor } from '../schemas/characterRelations.js'
import { episode, episodeSource, episodeSubtitle } from '../schemas/episode.js'
import { ingestTask } from '../schemas/ingest.js'
import { music, musicResolution, musicVersion } from '../schemas/music.js'
import { musicArtist } from '../schemas/musicRelations.js'
import { producer, producerTitle } from '../schemas/producer.js'
import { staff, staffAlternativeName } from '../schemas/staff.js'

export type Anime = InferSelectModel<typeof anime>
export type NewAnime = InferInsertModel<typeof anime>
export type AnimeTitleSynonym = InferSelectModel<typeof animeTitleSynonym>
export type NewAnimeTitleSynonym = InferInsertModel<typeof animeTitleSynonym>
export type Producer = InferSelectModel<typeof producer>
export type NewProducer = InferInsertModel<typeof producer>
export type ProducerTitle = InferSelectModel<typeof producerTitle>
export type NewProducerTitle = InferInsertModel<typeof producerTitle>
export type Character = InferSelectModel<typeof character>
export type NewCharacter = InferInsertModel<typeof character>
export type CharacterNickname = InferSelectModel<typeof characterNickname>
export type NewCharacterNickname = InferInsertModel<typeof characterNickname>
export type Staff = InferSelectModel<typeof staff>
export type NewStaff = InferInsertModel<typeof staff>
export type StaffAlternativeName = InferSelectModel<typeof staffAlternativeName>
export type NewStaffAlternativeName = InferInsertModel<
  typeof staffAlternativeName
>
export type Artist = InferSelectModel<typeof artist>
export type NewArtist = InferInsertModel<typeof artist>
export type Music = InferSelectModel<typeof music>
export type NewMusic = InferInsertModel<typeof music>
export type MusicResolution = InferSelectModel<typeof musicResolution>
export type NewMusicResolution = InferInsertModel<typeof musicResolution>
export type MusicVersion = InferSelectModel<typeof musicVersion>
export type NewMusicVersion = InferInsertModel<typeof musicVersion>
export type Episode = InferSelectModel<typeof episode>
export type NewEpisode = InferInsertModel<typeof episode>
export type EpisodeSource = InferSelectModel<typeof episodeSource>
export type NewEpisodeSource = InferInsertModel<typeof episodeSource>
export type EpisodeSubtitle = InferSelectModel<typeof episodeSubtitle>
export type NewEpisodeSubtitle = InferInsertModel<typeof episodeSubtitle>
export type BbScrapingTask = InferSelectModel<typeof ingestTask>
export type NewBbScrapingTask = InferInsertModel<typeof ingestTask>
export type Genre = InferSelectModel<typeof genre>
export type NewGenre = InferInsertModel<typeof genre>
export type Demographic = InferSelectModel<typeof demographic>
export type NewDemographic = InferInsertModel<typeof demographic>
export type Theme = InferSelectModel<typeof theme>
export type NewTheme = InferInsertModel<typeof theme>
export type CharacterVoiceActor = InferSelectModel<typeof characterVoiceActor>
export type NewCharacterVoiceActor = InferInsertModel<
  typeof characterVoiceActor
>
export type MusicArtist = InferSelectModel<typeof musicArtist>
export type NewMusicArtist = InferInsertModel<typeof musicArtist>
export type AnimeGenre = InferSelectModel<typeof animeGenre>
export type NewAnimeGenre = InferInsertModel<typeof animeGenre>
export type AnimeDemographic = InferSelectModel<typeof animeDemographic>
export type NewAnimeDemographic = InferInsertModel<typeof animeDemographic>
export type AnimeTheme = InferSelectModel<typeof animeTheme>
export type NewAnimeTheme = InferInsertModel<typeof animeTheme>
export type AnimeStaff = InferSelectModel<typeof animeStaff>
export type NewAnimeStaff = InferInsertModel<typeof animeStaff>
export type AnimeMusic = InferSelectModel<typeof animeMusic>
export type NewAnimeMusic = InferInsertModel<typeof animeMusic>
export type AnimeCharacter = InferSelectModel<typeof animeCharacter>
export type NewAnimeCharacter = InferInsertModel<typeof animeCharacter>
export type AnimeExternalIds = InferSelectModel<typeof animeExternalIds>
export type NewAnimeExternalIds = InferInsertModel<typeof animeExternalIds>
export type AnimeRelatedAnime = InferSelectModel<typeof animeRelatedAnime>
export type NewAnimeRelatedAnime = InferInsertModel<typeof animeRelatedAnime>
export type AnimeProducer = InferSelectModel<typeof animeProducer>
export type NewAnimeProducer = InferInsertModel<typeof animeProducer>
/**
 * Media en el catálogo de anidev, que la normaliza **por entidad** (una tabla
 * por tipo): `entityType` decide a qué tabla enruta `mediaRepository.saveMedia`.
 */
export interface Media {
  id: number
  entityType:
    | 'anime'
    | 'character'
    | 'staff'
    | 'producer'
    | 'episode'
    | 'music'
    /** Sin tabla en el DDL de anidev: el router lo avisa y lo descarta. */
    | 'artist'
  entityId: number
  mediaType: string
  src: string
  size: string | null
  /** Origen del asset (`anilist`, `tvdb`, `jikan`…). */
  source: string | null
  /** Menor = se prefiere al elegir una variante del mismo `mediaType`. */
  priority: number
  /** ISO 639-2 del arte (`eng`, `jpn`…); solo `anime_media` la guarda. */
  language?: string | null
}
export type NewMedia = Omit<Media, 'id' | 'source' | 'priority'> & {
  id?: number
  source?: string | null
  priority?: number
}
export interface SourceConfig {
  name: string
  maxWorkers: number
  /** Number of concurrent tasks per worker thread (default: 1) */
  concurrencyPerWorker?: number
  /** Max tasks to load per batch iteration (default: 2000) */
  taskBatchSize?: number
  pageBatch: number
  /**
   * Tareas del mismo taskType por request (T11). Requiere
   * `fetch{Entity}Batch` en el servicio. Sin valor: una tarea por request.
   */
  fetchBatchSize?: number
  rateLimit: { perSecond?: number; perMinute: number }
  deduplicateBy?: string | null
  tasks: {
    [key: string]: {
      entity: string
      useEntityIdDirectly?: boolean
      needsPayload?: boolean
      extractPage?: boolean
    }
  }
}
export type ProcessorResult =
  | AnimeProcessorResult
  | CharacterProcessorResult
  | StaffProcessorResult
  | ProducerProcessorResult
  | AnimeRelationsProcessorResult
  | AnimeCharactersProcessorResult
  | AnimeStaffProcessorResult
  | ArtworksProcessorResult
  | AnimeMusicProcessorResult
  | AnimeArtistProcessorResult
  | AnimeExternalIdsProcessorResult
  | EpisodeProcessorResult

export interface BufferedTask {
  taskId: number
  taskType: string
  data: ProcessorResult | ProcessorResult[]
  /**
   * Intervalo de refresh calculado al terminar la tarea (airing vs. cold).
   * `null` = nunca. Se calcula con la tarea en mano porque depende de si su
   * anime está en emisión.
   */
  refreshSeconds?: number | null
}

export interface SourceRepository {
  [key: `save${string}`]: (
    items: ProcessorResult[]
  ) => Promise<number | undefined>
}

/** Tarea de la cola `ingest.task` (una fila por unidad de trabajo). */
export type ScrapingTask = InferSelectModel<typeof ingestTask>
export type NewScrapingTask = InferInsertModel<typeof ingestTask>

export interface ProxyState {
  url: string
  failures: number
  lastUsed: number
  cooldownUntil: number
  totalRequests: number
}

export interface AnimeProcessorResult {
  anime: NewAnime
  titleSynonyms: NewAnimeTitleSynonym[]
  genres: NewGenre[]
  demographics: NewDemographic[]
  themes: NewTheme[]
  animeMedias: NewMedia[]
}

export interface CharacterProcessorResult {
  character: NewCharacter
  nicknames: NewCharacterNickname[]
  characterMedia: NewMedia[]
}
export interface StaffProcessorResult {
  staff: NewStaff
  alternativeNames: NewStaffAlternativeName[]
  /** Retrato del listado de Jikan (`/people`). */
  staffMedia?: NewMedia[]
}
export interface ProducerProcessorResult {
  producer: NewProducer
  producerMedia: NewMedia[]
  titles: NewProducerTitle[]
}

export interface AnimeRelationsProcessorResult {
  /**
   * Fila `anime` de la ficha completa (`/anime/{id}/full`). El Modo B la
   * refresca con `ON CONFLICT DO UPDATE`: es lo que mantiene al día `status`,
   * `episodes`, `score`, fechas y stats sin re-barrido del listado.
   */
  anime?: NewAnime
  animeGenres: NewAnimeGenre[]
  animeDemographics: NewAnimeDemographic[]
  animeThemes: NewAnimeTheme[]
  animeRelatedAnime: NewAnimeRelatedAnime[]
  animeProducers: NewAnimeProducer[]
}

export interface AnimeCharactersProcessorResult {
  animeCharacters: NewAnimeCharacter[]
  characterVoiceActors: NewCharacterVoiceActor[]
}

export interface AnimeStaffProcessorResult {
  animeStaffs: NewAnimeStaff[]
  staffMedia: NewMedia[]
}

/** Resultado del processor de banners (AniList). */
export interface AnimeBannersProcessorResult {
  animeMedias: NewMedia[]
  /**
   * Parche disperso para la fila `anime`: solo trae las columnas que AniList
   * conoce (tráiler, origen, fechas de emisión). Lo ausente se omite, nunca
   * se escribe como null.
   */
  animePatch?: AnimePatch
  /** Relations tipadas hacia otros anime (solo nodos ANIME con idMal). */
  animeRelations?: NewAnimeRelatedAnime[]
}

/** Resultado de la fuente `mal` (API oficial v2). */
export interface AnimeMalDetailsProcessorResult {
  /** Fila `anime` con stats/descriptivos (MAL es la fuente canónica). */
  animeStats?: {
    malId: number
    /** Título de MAL: solo para insertar ids desconocidos; el parche no lo toca. */
    title?: string
    titleEnglish?: string
    titleJapanese?: string
    type?: string
    status?: string
    episodes?: number
    score?: number
    scoredBy?: number
    popularityRank?: number
    rating?: string
    year?: number
    season?: string
    synopsis?: string
    background?: string
    airedFrom?: string
    airedTo?: string
    duration?: string
    source?: string
    rank?: number
    members?: number
    broadcastDay?: string
    broadcastTime?: string
    broadcastTimezone?: string
  }
  genres: { malId: number; name: string }[]
  demographics: { malId: number; name: string }[]
  themes: { malId: number; name: string }[]
  /** Compañías de animación (`producer` solo tiene `mal_id`). */
  producers: { malId: number }[]
  animeGenres: { animeId: number; genreId: number }[]
  animeDemographics: { animeId: number; demographicId: number }[]
  /** Poster de MAL (`main_picture`), como variante de menor prioridad. */
  animeMedia: NewMedia[]
  animeThemes: { animeId: number; themeId: number }[]
  animeProducers: {
    animeId: number
    producerId: number
    role: 'studio' | 'licensor' | 'producer'
  }[]
}

/**
 * Subconjunto escribible de `anime` desde AniList. `malId` es la clave;
 * el resto son opcionales y el repositorio solo actualiza los presentes.
 */
export interface AnimePatch {
  malId: number
  trailerYoutubeId?: string
  trailerEmbedUrl?: string
  source?: string
  /** Fecha ISO `YYYY-MM-DD` (el repo la convierte a timestamptz). */
  airedFrom?: string
  airedTo?: string
  /** Sinopsis en texto plano (el processor pela el HTML de AniList). */
  synopsis?: string
  /** Día de emisión estilo Jikan ("Mondays") derivado del próximo episodio. */
  broadcastDay?: string
  broadcastTime?: string
  broadcastTimezone?: string
}

/** Resultado de la fuente `malHtml` (ficha HTML: personajes/staff/seiyuus). */
export interface MalCharactersProcessorResult {
  characters: { malId: number; name: string }[]
  staff: { malId: number; name: string }[]
  animeCharacters: { animeId: number; characterId: number; role: string }[]
  animeStaff: { animeId: number; staffId: number; role: string }[]
  characterVoiceActors: {
    characterId: number
    staffId: number
    language: string
  }[]
  /** Seiyuus que deben existir como `staff` antes de la junction de VAs. */
  voiceActorStaff: { malId: number; name: string }[]
  characterMedia: { entityId: number; src: string; mediaType: string }[]
  staffMedia: { entityId: number; src: string; mediaType: string }[]
  /** Favoritos (miembros) del anime: solo en la ficha HTML. */
  animeFavorites: { animeId: number; favorites: number }[]
  /** Taxonomía exacta de MAL: géneros, temas y demográficas con id nativo. */
  animeTaxonomy: {
    genres: { animeId: number; genreId: number; name: string }[]
    themes: { animeId: number; themeId: number; name: string }[]
    demographics: { animeId: number; demographicId: number; name: string }[]
  }
  /** Relaciones tipo MAL ("Prequel", "Sequel", …): solo en la ficha HTML. */
  animeRelations: {
    animeId: number
    relationType: string
    relatedAnimeId: number
  }[]
  /** Compañías con rol (productora/licenciadora/estudio): solo en el HTML. */
  animeCompanies: {
    animeId: number
    producerId: number
    role: string
    name: string
  }[]
  /**
   * Temas OP/ED de la ficha de MAL: la fuente de canciones con más cobertura.
   * Trae el nº de tema, el rango de episodios y los enlaces/ids de tienda
   * (Spotify/Apple/Amazon) que después permiten localizar el audio completo.
   */
  themes: MalThemeRow[]
}

/** Un OP/ED tal cual lo publica MAL, listo para persistir. */
export interface MalThemeRow {
  animeId: number
  kind: 'OP' | 'ED'
  sequence: number | null
  title: string
  artist: string | null
  malSongId: number | null
  episodes: string | null
  streams: {
    provider: string
    url: string
    externalId: string | null
    country: string | null
  }[]
}

/** Resultado de la fuente `tmdb` (banner y miniaturas de episodio de TMDB). */
export interface TmdbProcessorResult {
  animeId: number
  backdrops: { src: string; lang: string | null }[]
  stills: { number: number; src: string }[]
  /** Episodios con su título y fecha (rellenan los "Episode NN"). */
  episodes: { number: number; title: string | null; aired: string | null }[]
  seriesName: string | null
}

/** Resultado de la fuente `tvdbEpisodes` (miniaturas de episodio de TVDB). */
export interface TvdbEpisodesProcessorResult {
  animeId: number
  episodes: {
    number: number | null
    absoluteNumber: number | null
    aired: string | null
    name: string | null
    image: string
  }[]
}

/** Resultado de la fuente `ann` (OP/ED de la enciclopedia de ANN). */
export interface AnnProcessorResult {
  themes: {
    annId: number
    animeId: number
    kind: 'OP' | 'ED'
    sequence: number | null
    title: string
    artist: string | null
    variant: string | null
    episodes: string | null
  }[]
  /** La ficha declarada otro anime: se descarta. */
  mismatched: boolean
}

/** Resultado de la fuente `malPeople` (retrato y biografía de una persona de MAL). */
export interface MalPeopleProcessorResult {
  staffMedia: { entityId: number; src: string; mediaType: string }[]
  /** Solo cuando la ficha trae biografía. */
  staffAbout?: { staffId: number; about: string }[]
}

/** Resultado del catálogo en bulk (una página = 50 anime). */
export interface AnimeCatalogProcessorResult {
  results: AnimeBannersProcessorResult[]
}

export interface ArtworksProcessorResult {
  artworks: NewMedia[]
}

export interface AnimeMusicProcessorResult {
  musics: NewMusic[]
  musicResolutions: NewMusicResolution[]
  musicVersions: NewMusicVersion[]
  animeMusics: NewAnimeMusic[]
  musicArtists: { musicId: number; artistName: string }[]
}

export interface AnimeArtistProcessorResult {
  artist: NewArtist
  artistMedias: {
    entityType: string
    artistName: string
    mediaType: string
    src: string
    id?: number | undefined
    size?: string | null | undefined
  }[]
}

export interface AnimeExternalIdsProcessorResult {
  animeExternalIds: NewAnimeExternalIds
}

export interface EpisodeProcessorResult {
  episodes: NewEpisode[]
  /**
   * Miniaturas de episodio. No se pueden insertar con el episodio (su fila
   * `episode_media` necesita el `id` surrogate que asigna la DB), así que van
   * aparte y el repositorio las resuelve por `(anime_id, number)`.
   */
  episodeMedia?: { animeId: number; number: number; src: string }[]
}
