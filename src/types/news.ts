/** Tipos de la fuente `news` (señales de noticias de feeds). */
import type { newsStory } from '../schemas/newsStory.js'

export type NewsStoryType = (typeof newsStory.$inferSelect)['type']
export type NewsEntityType = 'anime' | 'manga'

/** What happened. Contract of `news_signal.facts.events` in the app. */
export type NewsEvent =
  | 'death'
  | 'new-season'
  | 'new-title'
  | 'new-anime'
  | 'film'
  | 'new-manga'
  | 'ending'
  | 'delay'
  | 'premiere'
  | 'stream'
  | 'trailer'
  | 'music'
  | 'cast'
  | 'staff'
  | 'license'
  | 'business'

/** What a date is, in `facts.dated` (`role|value|subject`). */
export type NewsDateRole =
  | 'premiere'
  | 'broadcast'
  | 'film'
  | 'stream'
  | 'event'
  | 'release'
  | 'announcement'

/**
 * Is a fact the news, known before, or not clear? Only news stays under its own
 * key; the others go to `background` and `unknown` as `kind|value`.
 */
export type NewsNovelty = 'new' | 'background' | 'unknown'

/** Contrato de `news_signal.facts` (`newsFactsSchema` en la app). */
export type NewsFacts = Record<
  string,
  string | number | boolean | null | (string | number | boolean | null)[]
>

export interface NewsFeed {
  id: string
  name: string
  url: string
  language: 'en' | 'es'
  /** Interruptor de la fuente (`NEWS_FEED_<ID>=on|off` lo pisa). */
  enabled: boolean
  /** Its robots.txt and terms let us read each new article's page once. */
  articlePages?: boolean
}

export interface FeedEntry {
  url: string
  title: string
  publishedAt: Date | null
  /** Texto del feed, solo en memoria para extraer hechos. Nunca se guarda. */
  html: string
}

export interface MalRef {
  type: NewsEntityType
  id: number
}

export interface NewsItem {
  url: string
  title: string
  publishedAt: Date | null
  type: NewsStoryType
  facts: NewsFacts
  /** Ids de MAL declarados por la propia fuente. */
  refs: MalRef[]
  /** La página del artículo se leyó en esta corrida. */
  enriched: boolean
}

export interface FeedState {
  etag?: string
  lastModified?: string
  robots?: { fetchedAt: number; body: string }
  /** Rules that read the feed last: others need its text again. */
  reader?: number
}

export interface NewsFeedResult {
  taskId: number
  feed: string
  items: NewsItem[]
  /** Se guarda en la tarea **después** de persistir los items. */
  state: FeedState
}
