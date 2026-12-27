/**
 * News sources, each with a switch. `animeHunch` rejects the
 * reader; `animeUk` and
 * `ramenParaDos` nacen apagadas: publican `ai-train=no` y varios de nuestros
 * proveedores de IA entrenan con lo que reciben.
 */
import type { NewsFeed } from '../../types/news.js'

const FEEDS: NewsFeed[] = [
  {
    id: 'ann',
    name: 'Anime News Network',
    url: 'https://www.animenewsnetwork.com/news/rss.xml',
    language: 'en',
    enabled: true,
    articlePages: true,
  },
  {
    id: 'mal',
    name: 'MyAnimeList',
    url: 'https://myanimelist.net/rss/news.xml',
    language: 'en',
    enabled: true,
    // Terms of use, section 4(E), forbid bots on its pages (2026-12-27).
  },
  {
    id: 'animeCorner',
    name: 'Anime Corner',
    url: 'https://animecorner.me/feed/',
    language: 'en',
    enabled: true,
    articlePages: true,
  },
  {
    id: 'animeHunch',
    name: 'Anime Hunch',
    url: 'https://animehunch.com/feed/',
    language: 'en',
    // Answers 415 to a feed reader and, with `Accept: */*`, a challenge
    // page (2026-12-27). Not bypassed.
    enabled: false,
  },
  {
    id: 'anmoSugoi',
    name: 'Anmo Sugoi',
    url: 'https://anmosugoi.com/feed/',
    language: 'es',
    enabled: true,
    articlePages: true,
  },
  {
    id: 'animeUk',
    name: 'Anime UK News',
    url: 'https://animeuknews.net/feed/',
    language: 'en',
    enabled: false,
  },
  {
    id: 'ramenParaDos',
    name: 'Ramen Para Dos',
    url: 'https://ramenparados.com/feed/',
    language: 'es',
    enabled: false,
  },
]

const override = (id: string): boolean | undefined => {
  const value = process.env[`NEWS_FEED_${id.toUpperCase()}`]?.toLowerCase()
  return value === 'on' ? true : value === 'off' ? false : undefined
}

export const newsFeeds = (): NewsFeed[] =>
  FEEDS.map((f) => ({ ...f, enabled: override(f.id) ?? f.enabled }))

export const newsFeed = (id: string): NewsFeed | undefined =>
  newsFeeds().find((f) => f.id === id)
